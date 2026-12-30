import { THREAD_PROTOCOL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  ActorId,
  AggregateId,
  AggregateVersion,
  MAX_CHECKOUT_CONVERSATION_PAGE_SIZE,
  MAX_CHECKOUT_CONVERSATION_ASSISTANT_PARTS,
  MAX_CHECKOUT_CONVERSATION_TURN_STEPS,
  MAX_CHECKOUT_TURN_STEPS_READ,
  MAX_CODE_FORK_MERGE_BACKS_PER_TURN,
  CorrelationId,
  EventActor,
  EventId,
  UtcTimestamp,
  decodeCodeConversationPage,
  decodeCodeConversationWindow,
  decodeCheckoutConversationTurnSteps,
  decodeCheckoutConversationTurnStepsRequest,
  decodeCodeConversationWindowRequest,
  decodeCodeOperationId,
  decodeThreadId,
  type ThreadId,
  type CheckoutAttachmentReference,
  type CodeCheckoutId,
  type CodeCheckpoint,
  type CodeOperationEvent,
  type EventEnvelope,
  type CheckoutConversationPage,
  type CheckoutConversationTurnUsage,
  type CheckoutConversationUsageTotals,
  type CheckoutConversationWindow,
  type CheckoutConversationTurnSteps,
  type CheckoutConversationTurnStepsRequest,
  type CheckoutConversationWindowRequest,
  type CheckoutConversationStep,
  type CheckoutConversationTurn,
  type CheckoutConversationTurnHandoff,
  type CodeForkMergeBack,
  type CodeProviderLimit,
  type CodeOperationId,
  type CheckoutTurnReviewCapture,
  type CheckoutThreadActivity,
  type ProviderContextBreakdown,
  type ProviderInstanceId,
  type ProviderResumeCursor,
  type ProviderSessionId,
} from "@octant/contracts";
import {
  CodeOperationEventFrame,
  decodeCodeOperationEventFrame,
} from "@octant/contracts/code-operation-events";
import type {
  AgentResultSteered,
  HelperQuestionSteered,
  ThreadMessageSteered,
} from "@octant/contracts";
import {
  helperQuestionsSteeredInto,
  readHelperQuestionsSteered,
} from "../agentRun/helperQuestionSteeredRecord";
import {
  agentResultsSteeredInto,
  readAgentResultsSteered,
} from "../agentRun/agentResultSteeredRecord";
import {
  readNewestThreadMessagesSteered,
  readThreadMessagesSteered,
  threadMessagesSteeredInto,
} from "../messageQueue/threadMessageSteeredRecord";
import { activityOnlyAddedTextSince } from "../persistence/keptRows";
import { foldCheckoutTurnUsage } from "@octant/domain";
import { codeOperationEventIsTurnActivity } from "@octant/domain/checkout-thread-activity-policy";
import { Schema } from "effect";
import type { Journal } from "../persistence/journal";
import {
  restorePointBelongsTo,
  sameCheckpoint,
  threadOnlyRanOn,
  type RecordedRestorePoint,
} from "./codeRestorePoint";

export const CODE_OPERATION_EVENT_RECORDED = "thread.checkout.operation-event-recorded@1";
export const MAX_CODE_OPERATION_REPLAY_LIMIT = 256;

const JOURNAL_REPLAY_BATCH_SIZE = 1_000;
/**
 * Ceiling on envelopes decoded for one read, counting only the requested
 * stream's own events (the thread's, or the operation's). It exists so a
 * hostile or corrupt journal cannot pin the CPU, not to ration honest history:
 * an earlier global bound counted every envelope in the journal, and a real
 * dogfooding host at ~22k events — 94% of them code-checkout observations —
 * failed every thread's history read without touching a conversation event.
 * 100k own events is far past any observed thread while still bounding a
 * hostile stream's decode work.
 */
const MAX_STREAM_SCAN_EVENTS = 100_000;
const MAX_REMEMBERED_REVIEW_SOURCES = 32;
/**
 * How many decoded frames, across threads, the stores on one journal keep
 * between whole-history reads. The board, the sidebar's pull-request join, and
 * child observations read every few seconds while a window is open; they read
 * the compact summary below, so whole histories are read only by commands. A
 * remembered frame measured about 425 bytes, so this holds about 8.5 MB; past
 * it the least recently read threads are decoded afresh on their next read.
 */
const MAX_REMEMBERED_HISTORY_FRAMES = 20_000;
/**
 * How many summary frames, across threads, stay remembered. Decoding a
 * 2,000-turn thread's 28,000 frames for every periodic read held the event
 * loop for 0.7 to 1.6 s on a loaded machine, and remembering whole histories
 * to avoid that held up to 45 MB. A summary keeps a few frames per child, pull
 * request, and kind, so this bound covers thousands of threads.
 */
const MAX_REMEMBERED_SUMMARY_FRAMES = 20_000;
const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

type JournalPort = Pick<
  Journal,
  | "append"
  | "replayAggregate"
  | "replayAggregateTypeForThread"
  | "latestAggregateTypeForThread"
  | "aggregateTypeThreadHead"
  | "aggregateTypeThreadHeads"
  | "replayThreadAnchoredRows"
  | "latestThreadEvents"
  | "latestThreadResults"
  | "latestThreadEventPerAggregate"
  | "firstAggregateEvent"
> &
  Partial<Pick<Journal, "hasUncommittedAppends">>;

export class CodeOperationEventStoreError extends Error {
  override readonly name = "CodeOperationEventStoreError";
  readonly category: "invalid" | "journal-mismatch";

  constructor(category: CodeOperationEventStoreError["category"], message: string) {
    super(message);
    this.category = category;
  }
}

export interface CodeOperationEventStoreOptions {
  readonly journal: JournalPort;
  readonly uuid: () => string;
  readonly clock: () => string;
  readonly actor: typeof EventActor.Type;
}

/**
 * Who an event names when it is not simply its operation's own: `host` for
 * what the host does by itself, or the actor a request resolved to.
 */
export type CodeOperationEventAuthor = "host" | { readonly actor: typeof EventActor.Type };

/** Who gave a Stop command: the person, or an agent or the host itself. */
export type CodeStopRequester = "person" | "another";

export interface AppendCodeOperationEventInput {
  readonly threadId: ThreadId;
  readonly operationId: CodeOperationId;
  readonly expectedCursor: number;
  readonly event: CodeOperationEvent;
  /**
   * `host` journals the event as the host's own doing (the store's actor)
   * whoever started the operation: what the host settles by itself after a
   * restart has no person behind it. An actor names the person whose request
   * put this event on an operation other than the request's own (a Stop's
   * marker, an approval's answer on the turn that asked): `actingFor` binds
   * only the request's own operation, so without it the event would name
   * whoever started the turn.
   */
  readonly journaledAs?: CodeOperationEventAuthor;
}

/**
 * How many operations' starters the store keeps at hand. A miss only costs
 * reading the operation's first journaled event again, so the bound trades
 * memory for that read, never correctness.
 */
const REMEMBERED_OPERATION_STARTERS = 512;

export interface ReplayCodeOperationEventsInput {
  readonly threadId: ThreadId;
  readonly operationId: CodeOperationId;
  readonly afterCursor: number;
  readonly limit: number;
}

/** One read's worth of fork merges; a thread with more is refused, not truncated. */
const MAX_FORK_CONTEXT_MERGE_RECORDS = 1_000;
/** One read's worth of session records; a thread with more is refused, not truncated. */
const MAX_SESSION_READY_RECORDS = 1_000;
/** A native anchor is looked for this far back in a thread, then given up on. */
const ANCHOR_PAGE_SIZE = 500;
const MAX_ANCHOR_PAGES = 20;

export interface ReadCheckoutConversationInput {
  readonly threadId: ThreadId;
  readonly afterCursor: number;
  readonly limit: number;
  /**
   * The provider the thread is bound to now, supplied by the caller that can
   * read the thread projection. Only limits this provider reported are current;
   * without it the page falls back to the newest turn's provider, which is all
   * a replay-only caller can know.
   */
  readonly providerInstanceId?: ProviderInstanceId;
  /**
   * The checkout the thread is bound to now, supplied as the provider is. Only
   * a restore that ran on it offers its way back; without it the newest
   * restore's is reported wherever it ran, which is all a replay-only caller
   * can know, and none of them offers Undo restore.
   */
  readonly checkoutId?: CodeCheckoutId;
  /**
   * Keep turns a rewind removed. Only readers that place files or a copied
   * provider session by the order turns really ran in ask for them; the
   * thread's conversation, and everything that reaches a model, leaves them
   * out.
   */
  readonly includeRewound?: boolean;
}

export interface ReadCheckoutConversationWindowInput {
  readonly threadId: ThreadId;
  readonly limit: number;
  readonly before?: CodeOperationId;
  readonly through?: CodeOperationId;
  /** As on the forward page: the provider the thread is bound to now. */
  readonly providerInstanceId?: ProviderInstanceId;
  /** As on the forward page: the checkout the thread is bound to now. */
  readonly checkoutId?: CodeCheckoutId;
}

export interface ReadCheckoutTurnStepsInput {
  readonly threadId: ThreadId;
  readonly operationId: CodeOperationId;
  /** The count of steps the caller already holds. */
  readonly after: number;
  readonly limit: number;
  /**
   * The person's tool-step setting for the level the turn ran at; `undefined`
   * or 0 is off, which still stops at the read's own ceiling.
   */
  readonly toolStepLimit: (fullAccess: boolean) => number | undefined;
}

/** A page of a turn's steps, or the refusal of an operation that is not a turn of this thread. */
export type CheckoutTurnStepsRead =
  | { readonly status: "ok"; readonly steps: CheckoutConversationTurnSteps }
  | { readonly status: "not-found" };

/** A window, or the refusal of an anchor that is not a turn of this thread. */
export type CheckoutConversationWindowRead =
  | { readonly status: "ok"; readonly window: CheckoutConversationWindow }
  | { readonly status: "anchor-not-found" };

/**
 * How many bytes of encoded turns one window may carry before it stops adding
 * turns. A turn carries references rather than text, but up to 256 reply parts
 * and 64 summarized steps, so a full page of 100 could otherwise near the
 * 8 MiB a paired device's response is cut at.
 */
export const CHECKOUT_CONVERSATION_WINDOW_BYTES = 2 * 1024 * 1024;
/** The newest usage-limit reports the newest window reads for the current provider's limits. */
const MAX_WINDOW_LIMIT_REPORTS = 256;
/** Restore results read per batch while looking for the newest one that ran. */
const MAX_RESTORE_RESULTS_PER_READ = 64;
/** Rewind results, and newer turn starts, read per batch. */
const MAX_REWIND_RESULTS_PER_READ = 64;

export type CodeOperationEventReplay =
  | {
      readonly status: "ok";
      readonly frames: ReadonlyArray<typeof CodeOperationEventFrame.Type>;
      readonly nextCursor: number;
    }
  | {
      readonly status: "snapshot-required";
      readonly reason:
        | "gap"
        | "identity-mismatch"
        | "invalid-frame"
        | "cursor-ahead"
        | "scan-limit";
    };

/** A thread's decoded history as of its newest row, and how many rows it read. */
interface RememberedHistory {
  readonly lastSequence: number;
  readonly eventCount: number;
  readonly withoutChildOrIssueEvents?: boolean;
  readonly withoutPullRequestResults?: boolean;
  readonly frames: ReadonlyArray<typeof CodeOperationEventFrame.Type>;
}

/**
 * The remembered histories of one journal, shared by every store built on it:
 * the host builds one store for the board and another inside the Code runtime,
 * and each keeping its own copy would double the frame bound. Least recently
 * read first.
 */
interface RememberedHistories {
  readonly byThread: Map<string, RememberedHistory>;
  frames: number;
}
const rememberedHistoriesByJournal = new WeakMap<JournalPort, RememberedHistories>();
const rememberedSummariesByJournal = new WeakMap<JournalPort, RememberedHistories>();

function rememberedHistoriesFor(
  journal: JournalPort,
  byJournal = rememberedHistoriesByJournal,
): RememberedHistories {
  let remembered = byJournal.get(journal);
  if (remembered === undefined) {
    remembered = { byThread: new Map(), frames: 0 };
    byJournal.set(journal, remembered);
  }
  return remembered;
}

type HistoryFrame = typeof CodeOperationEventFrame.Type;

/** A thread's summarized history, or the refusal a whole-history read gives. */
export type ThreadSummaryRead =
  | { readonly status: "ok"; readonly frames: ReadonlyArray<HistoryFrame> }
  | { readonly status: "rebuild-required" };

/**
 * The frames of a thread's history that the board metadata, the sidebar's
 * pull-request join and child observations read their whole answer from, in
 * journal order. Each of those readers folds "latest wins" facts, so a frame a
 * later frame supersedes for every reader is dropped:
 *
 * - the frame with the newest `occurredAt`, and the newest of the frames
 *   that are a turn moving (last activity);
 * - per child, its last `child-activity` frame, the last of those with the
 *   newest `occurredAt` (latest summary), and every frame carrying a provider
 *   child observation, which observation history folds whole;
 * - the last pull-request review, the last pull-request state, and per pull
 *   request number the first recorded opener and the last frame that identifies it;
 * - every `tool-activity` frame carrying a page the call published;
 * - every `tool-activity` frame carrying the pull requests and issues the
 *   call wrote to, which link the thread;
 * - the first `git-observed` result with a commit OID (for HEAD movement) and
 *   the last `git-observed` result, plus the last completed `commit`
 *   `git-mutation-state` result;
 * - the last `repository-test-state` result, which the Tests surface reads;
 * - provider-turn evidence: once a completed provider turn is proven, only the
 *   frames that prove it; until then every turn start, provider turn result
 *   and completed operation, since a later completion may pair with any.
 *
 * The rule is a pure function of the frames, and summarizing a summary
 * followed by newer frames gives the summary of the whole history, so it is
 * extended from the rows after it and rebuilt from the journal at any time.
 */
export function summarizeThreadHistory(
  frames: ReadonlyArray<HistoryFrame>,
): ReadonlyArray<HistoryFrame> {
  const keep = new Set<number>();
  let newestActivity: number | undefined;
  let newestTurnActivity: number | undefined;
  let newestChildSummary: number | undefined;
  const lastPerChild = new Map<string, number>();
  let lastReview: number | undefined;
  let lastState: number | undefined;
  const lastPerPullRequest = new Map<number, number>();
  const recordedOpeners = new Set<number>();
  let firstGitObservedWithOid: number | undefined;
  let lastGitObserved: number | undefined;
  let lastCompletedCommit: number | undefined;
  let lastRepositoryTest: number | undefined;
  const providerEvidence: Array<number> = [];
  const providerTurnMarker = new Map<string, number>();
  const completedOperations = new Map<string, number>();
  let providerWitness: ReadonlyArray<number> | undefined;

  frames.forEach((frame, index) => {
    const newest = newestActivity === undefined ? undefined : frames[newestActivity];
    if (newest === undefined || frame.occurredAt >= newest.occurredAt) newestActivity = index;
    const event = frame.event;
    if (codeOperationEventIsTurnActivity(event)) {
      const turn = newestTurnActivity === undefined ? undefined : frames[newestTurnActivity];
      if (turn === undefined || frame.occurredAt >= turn.occurredAt) newestTurnActivity = index;
    }
    if (event.kind === "child-activity") {
      lastPerChild.set(event.childId, index);
      const summary = newestChildSummary === undefined ? undefined : frames[newestChildSummary];
      if (summary === undefined || frame.occurredAt >= summary.occurredAt) {
        newestChildSummary = index;
      }
      if (event.observation !== undefined) keep.add(index);
      return;
    }
    // Every page a tool call published stays: the Artifacts library lists a
    // thread's Claude pages from its summary, each publish a version.
    if (event.kind === "tool-activity" && event.published !== undefined) {
      keep.add(index);
      return;
    }
    // Every pull request and issue a call wrote to stays: they link the
    // thread, and a compacted history must link it the same way.
    if (event.kind === "tool-activity" && event.forgeReferences !== undefined) {
      keep.add(index);
      return;
    }
    if (event.kind === "operation-result") {
      const result = event.result;
      if (result.kind === "pull-request-review") {
        lastReview = index;
        if (result.state === "observed") lastPerPullRequest.set(result.number, index);
      } else if (result.kind === "pull-request-state") {
        lastState = index;
        if (
          result.state === "created" &&
          result.openedBy !== undefined &&
          result.forge === undefined &&
          !recordedOpeners.has(result.number)
        ) {
          recordedOpeners.add(result.number);
          keep.add(index);
        }
        if (result.state === "created" || result.state === "existing" || result.state === "merged")
          lastPerPullRequest.set(result.number, index);
      } else if (result.kind === "git-observed") {
        if (firstGitObservedWithOid === undefined && result.head.kind !== "unborn") {
          firstGitObservedWithOid = index;
        }
        lastGitObserved = index;
      } else if (
        result.kind === "git-mutation-state" &&
        result.mutation === "commit" &&
        result.state === "completed"
      ) {
        lastCompletedCommit = index;
      } else if (result.kind === "repository-test-state") {
        lastRepositoryTest = index;
      } else if (result.kind === "provider-turn-state" && providerWitness === undefined) {
        providerEvidence.push(index);
        if (result.state === "completed") providerWitness = [index];
        else {
          const operationId = String(result.operationId);
          if (!providerTurnMarker.has(operationId)) providerTurnMarker.set(operationId, index);
          const completed = completedOperations.get(operationId);
          if (completed !== undefined) providerWitness = [completed, index];
        }
      }
      return;
    }
    if (providerWitness !== undefined) return;
    if (event.kind === "conversation-turn-started") {
      providerEvidence.push(index);
      const operationId = String(frame.operationId);
      if (!providerTurnMarker.has(operationId)) providerTurnMarker.set(operationId, index);
      const completed = completedOperations.get(operationId);
      if (completed !== undefined) providerWitness = [completed, index];
    } else if (event.kind === "operation-state" && event.state === "completed") {
      providerEvidence.push(index);
      const operationId = String(frame.operationId);
      if (!completedOperations.has(operationId)) completedOperations.set(operationId, index);
      const marker = providerTurnMarker.get(operationId);
      if (marker !== undefined) providerWitness = [marker, index];
    }
  });

  for (const index of [
    newestActivity,
    newestTurnActivity,
    newestChildSummary,
    lastReview,
    lastState,
    firstGitObservedWithOid,
    lastGitObserved,
    lastCompletedCommit,
    lastRepositoryTest,
    ...lastPerChild.values(),
    ...lastPerPullRequest.values(),
    ...(providerWitness ?? providerEvidence),
  ]) {
    if (index !== undefined) keep.add(index);
  }
  return frames.filter((_frame, index) => keep.has(index));
}

function rememberBounded(
  histories: RememberedHistories,
  key: string,
  history: RememberedHistory,
  maximumFrames: number,
): void {
  forgetRemembered(histories, key);
  histories.byThread.set(key, history);
  histories.frames += history.frames.length;
  for (const [oldestKey, oldest] of histories.byThread) {
    if (histories.frames <= maximumFrames || oldestKey === key) break;
    histories.byThread.delete(oldestKey);
    histories.frames -= oldest.frames.length;
  }
}

function forgetRemembered(histories: RememberedHistories, key: string): void {
  const remembered = histories.byThread.get(key);
  if (remembered === undefined) return;
  histories.byThread.delete(key);
  histories.frames -= remembered.frames.length;
}

export class CodeOperationEventStore {
  readonly #journal: JournalPort;
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #actor: typeof EventActor.Type;
  /** Who each in-flight request acts as, for the operation it names. */
  readonly #requests = new Map<string, { readonly actor: typeof EventActor.Type }>();
  /** Who started an operation, as its first journaled event names them. */
  readonly #starters = new Map<string, typeof EventActor.Type>();
  /** Reads waiting for each operation's next frame; each removes itself when it ends. */
  readonly #frameWaiters = new Map<string, Set<() => void>>();
  readonly #histories: RememberedHistories;
  readonly #summaries: RememberedHistories;
  #navigationRead: { summaries?: ReadonlyMap<string, ThreadSummaryRead> } | undefined;
  readonly #removedTurns = new Map<
    ThreadId,
    { readonly sequence: number; readonly ids: ReadonlySet<string> }
  >();
  /** Compact metadata for a few open turn comparisons, never their streamed text. */
  readonly #reviewSources = new Map<
    string,
    {
      startSequence: number;
      cursor: number;
      source: Pick<
        CheckoutConversationTurn,
        "operationId" | "checkoutId" | "checkpoint" | "status" | "reviewPreview"
      >;
    }
  >();

  constructor(options: CodeOperationEventStoreOptions) {
    this.#journal = options.journal;
    this.#histories = rememberedHistoriesFor(options.journal);
    this.#summaries = rememberedHistoriesFor(options.journal, rememberedSummariesByJournal);
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    try {
      this.#actor = decodeActor(options.actor);
      decodeActorId(this.#actor.actorId);
    } catch {
      throw new CodeOperationEventStoreError("invalid", "Code operation event actor is invalid.");
    }
  }

  /**
   * While a request runs, what it journals for its operation names `actor`:
   * the window or paired device the route resolved, or the host when a
   * request carries none (a routine, a host recovery). Once the request has
   * answered, the operation's later events (a turn's streamed output, a
   * terminal's) name whoever its first journaled event names, so a turn a
   * device started stays the device's to the end. Returns the release.
   */
  actingFor(operationId: CodeOperationId, actor: typeof EventActor.Type | undefined): () => void {
    const request = { actor: actor ?? this.#actor };
    const key = String(operationId);
    this.#requests.set(key, request);
    return () => {
      if (this.#requests.get(key) === request) this.#requests.delete(key);
    };
  }

  #actorFor(input: AppendCodeOperationEventInput): typeof EventActor.Type {
    if (input.journaledAs === "host") return this.#actor;
    if (input.journaledAs !== undefined) return input.journaledAs.actor;
    const key = String(input.operationId);
    const requested = this.#requests.get(key)?.actor;
    if (requested !== undefined) return requested;
    const remembered = this.#starters.get(key);
    if (remembered !== undefined) return remembered;
    if (input.expectedCursor === 0) return this.#actor;
    const first = this.#journal.replayAggregate({
      aggregateType: THREAD_PROTOCOL.checkoutOperation,
      aggregateId: key,
      afterVersion: 0,
      limit: 1,
    })[0];
    const starter = first?.actor ?? this.#actor;
    this.#rememberStarter(key, starter);
    return starter;
  }

  #rememberStarter(key: string, starter: typeof EventActor.Type): void {
    this.#starters.delete(key);
    this.#starters.set(key, starter);
    if (this.#starters.size <= REMEMBERED_OPERATION_STARTERS) return;
    const oldest = this.#starters.keys().next();
    if (oldest.done !== true) this.#starters.delete(oldest.value);
  }

  append(input: AppendCodeOperationEventInput): typeof CodeOperationEventFrame.Type {
    if (
      input.event.kind === "conversation-turn-review-preview" &&
      input.event.preview.capture !== undefined
    ) {
      const capture = input.event.preview.capture;
      const source = this.reviewSource(input.threadId, input.operationId);
      if (
        source === undefined ||
        source.checkoutId !== capture.checkoutId ||
        source.checkpoint?.worktree !== capture.baseline ||
        capture.cursor !== input.expectedCursor + 1 ||
        capture.version !== (source.reviewPreview?.capture?.version ?? 0) + 1
      )
        throw new CodeOperationEventStoreError(
          "invalid",
          "Turn capture does not match its recorded starting identity.",
        );
    }
    let frame: typeof CodeOperationEventFrame.Type;
    let aggregateId: typeof AggregateId.Type;
    let expectedVersion: typeof AggregateVersion.Type;
    let eventId: typeof EventId.Type;
    let correlationId: typeof CorrelationId.Type;
    try {
      const operationId = decodeCodeOperationId(input.operationId);
      const threadId = decodeThreadId(input.threadId);
      expectedVersion = decodeAggregateVersion(input.expectedCursor);
      aggregateId = decodeAggregateId(operationId);
      eventId = decodeEventId(this.#uuid());
      correlationId = decodeCorrelationId(this.#uuid());
      frame = decodeCodeOperationEventFrame({
        threadId,
        operationId,
        cursor: input.expectedCursor + 1,
        occurredAt: decodeTimestamp(this.#clock()),
        event: input.event,
      });
    } catch {
      throw new CodeOperationEventStoreError("invalid", "Code operation event append is invalid.");
    }

    const actor = this.#actorFor(input);
    const committed = this.#journal.append({
      aggregate: { aggregateType: THREAD_PROTOCOL.checkoutOperation, aggregateId },
      expectedVersion,
      events: [
        {
          eventId,
          eventName: CODE_OPERATION_EVENT_RECORDED,
          eventVersion: 1,
          correlationId,
          actor,
          occurredAt: frame.occurredAt,
          payload: frame,
        },
      ],
    });
    const envelope = committed.events[0];
    if (
      committed.events.length !== 1 ||
      envelope === undefined ||
      envelope.aggregateType !== THREAD_PROTOCOL.checkoutOperation ||
      envelope.aggregateId !== aggregateId ||
      envelope.aggregateVersion !== frame.cursor ||
      envelope.eventName !== CODE_OPERATION_EVENT_RECORDED ||
      envelope.eventVersion !== 1 ||
      !sameFrame(envelope.payload, frame)
    ) {
      throw new CodeOperationEventStoreError(
        "journal-mismatch",
        "Committed Code operation event does not match its append.",
      );
    }
    if (input.expectedCursor === 0) this.#rememberStarter(String(input.operationId), actor);
    const waiters = this.#frameWaiters.get(String(input.operationId));
    // Each wake removes itself, which a Set's iteration allows.
    if (waiters !== undefined) for (const wake of waiters) wake();
    return frame;
  }

  /**
   * Resolves when this operation journals its next frame, when `signal`
   * aborts, or after `withinMs`, whichever comes first. A read waits here
   * instead of having its client read again on a timer, which put about 60 ms
   * between a reply's first text being journaled and a window seeing it.
   */
  waitForFrame(operationId: CodeOperationId, signal: AbortSignal, withinMs: number): Promise<void> {
    if (signal.aborted) return Promise.resolve();
    const key = String(operationId);
    return new Promise<void>((resolve) => {
      const waiters = this.#frameWaiters.get(key) ?? new Set<() => void>();
      this.#frameWaiters.set(key, waiters);
      // Every way out goes through here, so no waiter outlives its read.
      const end = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", end);
        waiters.delete(end);
        if (waiters.size === 0 && this.#frameWaiters.get(key) === waiters) {
          this.#frameWaiters.delete(key);
        }
        resolve();
      };
      const timer = setTimeout(end, withinMs);
      waiters.add(end);
      signal.addEventListener("abort", end, { once: true });
    });
  }

  replay(input: ReplayCodeOperationEventsInput): CodeOperationEventReplay {
    let threadId: ThreadId;
    let operationId: CodeOperationId;
    try {
      threadId = decodeThreadId(input.threadId);
      operationId = decodeCodeOperationId(input.operationId);
      if (
        !Number.isSafeInteger(input.afterCursor) ||
        input.afterCursor < 0 ||
        !Number.isSafeInteger(input.limit) ||
        input.limit < 1 ||
        input.limit > MAX_CODE_OPERATION_REPLAY_LIMIT
      ) {
        throw new Error("invalid cursor");
      }
    } catch {
      throw new CodeOperationEventStoreError("invalid", "Code operation event replay is invalid.");
    }

    const frames: Array<typeof CodeOperationEventFrame.Type> = [];
    // Seek directly to the anchor cursor when resuming mid-stream instead of
    // re-decoding every prior event in the operation. Reading from
    // `afterCursor - 1` still validates the anchor row's identity, schema, and
    // cursor continuity while keeping tail polls O(1 + returned frames).
    let expectedCursor = Math.max(1, input.afterCursor);
    let afterVersion = Math.max(0, input.afterCursor - 1);
    let scannedEvents = 0;

    while (frames.length < input.limit) {
      const anchorPending = expectedCursor <= input.afterCursor ? 1 : 0;
      const batchLimit = Math.min(
        JOURNAL_REPLAY_BATCH_SIZE,
        input.limit - frames.length + anchorPending,
      );
      const batch = this.#journal.replayAggregate({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        aggregateId: String(operationId),
        afterVersion,
        limit: batchLimit,
      });
      if (batch.length === 0) break;

      for (const envelope of batch) {
        afterVersion = envelope.aggregateVersion;
        scannedEvents += 1;
        if (scannedEvents > MAX_STREAM_SCAN_EVENTS) {
          return { status: "snapshot-required", reason: "scan-limit" };
        }
        if (envelope.eventName !== CODE_OPERATION_EVENT_RECORDED || envelope.eventVersion !== 1) {
          return { status: "snapshot-required", reason: "invalid-frame" };
        }

        let frame: typeof CodeOperationEventFrame.Type;
        try {
          frame = decodeCodeOperationEventFrame(envelope.payload);
        } catch {
          return { status: "snapshot-required", reason: "invalid-frame" };
        }
        if (frame.operationId !== operationId || frame.threadId !== threadId) {
          return { status: "snapshot-required", reason: "identity-mismatch" };
        }
        if (frame.cursor !== expectedCursor || envelope.aggregateVersion !== frame.cursor) {
          return { status: "snapshot-required", reason: "gap" };
        }
        expectedCursor += 1;
        if (frame.cursor > input.afterCursor) frames.push(frame);
        if (frames.length === input.limit) break;
      }

      if (batch.length < batchLimit) break;
    }

    if (input.afterCursor >= expectedCursor) {
      return { status: "snapshot-required", reason: "cursor-ahead" };
    }
    return {
      status: "ok",
      frames,
      nextCursor: frames.at(-1)?.cursor ?? input.afterCursor,
    };
  }

  /**
   * Every frame of one operation, in journal order, read by its id alone: a
   * host caller that owns the operation may no longer know, or trust, which
   * thread holds it. Any row that does not decode, belong to one thread or
   * follow its predecessor's cursor makes the whole read `read-failed`, so a
   * partial record is never read as the operation's whole history.
   */
  replayOperation(
    operationId: CodeOperationId,
  ):
    | { readonly status: "ok"; readonly frames: ReadonlyArray<typeof CodeOperationEventFrame.Type> }
    | { readonly status: "read-failed" } {
    try {
      const frames: Array<typeof CodeOperationEventFrame.Type> = [];
      let afterVersion = 0;
      for (;;) {
        const batch = this.#journal.replayAggregate({
          aggregateType: THREAD_PROTOCOL.checkoutOperation,
          aggregateId: String(operationId),
          afterVersion,
          limit: JOURNAL_REPLAY_BATCH_SIZE,
        });
        for (const envelope of batch) {
          if (
            envelope.eventName !== CODE_OPERATION_EVENT_RECORDED ||
            envelope.eventVersion !== 1 ||
            frames.length >= MAX_STREAM_SCAN_EVENTS
          )
            return { status: "read-failed" };
          const frame = decodeCodeOperationEventFrame(envelope.payload);
          const first = frames[0];
          if (
            String(frame.operationId) !== String(operationId) ||
            (first !== undefined && String(frame.threadId) !== String(first.threadId)) ||
            frame.cursor !== frames.length + 1 ||
            envelope.aggregateVersion !== frame.cursor
          )
            return { status: "read-failed" };
          frames.push(frame);
          afterVersion = envelope.aggregateVersion;
        }
        if (batch.length < JOURNAL_REPLAY_BATCH_SIZE) break;
      }
      return { status: "ok", frames };
    } catch {
      return { status: "read-failed" };
    }
  }

  /** Indexed journal reads decode at most eleven frames, regardless of transcript size. */
  /**
   * The provider conversation each turn of a thread ran on, by operation: the
   * resume cursor value its `provider-session-ready` recorded. A turn the
   * provider never acquired a session for is absent. Undefined when the
   * thread holds more of those records than one read returns, or a record
   * does not decode, because a partial map would place a turn wrongly.
   */
  providerConversationsOfTurns(threadId: ThreadId): ReadonlyMap<string, string> | undefined {
    try {
      const envelopes = this.#journal.latestThreadEvents({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        kind: "provider-session-ready",
        limit: MAX_SESSION_READY_RECORDS,
      });
      if (envelopes.length >= MAX_SESSION_READY_RECORDS) return undefined;
      const conversations = new Map<string, string>();
      for (const envelope of envelopes) {
        if (envelope.eventName !== CODE_OPERATION_EVENT_RECORDED || envelope.eventVersion !== 1)
          return undefined;
        const frame = decodeCodeOperationEventFrame(envelope.payload);
        if (String(frame.threadId) !== String(threadId)) return undefined;
        if (frame.event.kind !== "provider-session-ready") continue;
        const cursor = frame.event.resumeCursor;
        if (cursor !== undefined) conversations.set(String(frame.operationId), cursor.value);
      }
      return conversations;
    } catch {
      return undefined;
    }
  }

  /**
   * Where one completed turn ends in its runtime's own session: the session
   * its `provider-session-ready` recorded and the anchor its provider
   * completion carried. Undefined for a turn that recorded either one
   * nothing (older turns, a runtime that names no anchor, a turn that did not
   * complete), or when the records do not decode, so a fork or rewind goes
   * back with a text handoff instead.
   */
  nativeTurnAnchor(
    threadId: ThreadId,
    operationId: CodeOperationId,
  ):
    | {
        readonly providerInstanceId: ProviderInstanceId;
        readonly resumeCursor: ProviderResumeCursor;
        readonly anchor: string;
      }
    | undefined {
    try {
      const find = (kind: string, matches: (event: CodeOperationEvent) => boolean) => {
        let before: number | undefined;
        for (let page = 0; page < MAX_ANCHOR_PAGES; page += 1) {
          const envelopes = this.#journal.latestThreadEvents({
            aggregateType: THREAD_PROTOCOL.checkoutOperation,
            threadId: String(threadId),
            kind,
            limit: ANCHOR_PAGE_SIZE,
            ...(before === undefined ? {} : { beforeSequence: before }),
          });
          for (const envelope of envelopes) {
            before = envelope.globalSequence;
            if (envelope.eventName !== CODE_OPERATION_EVENT_RECORDED || envelope.eventVersion !== 1)
              continue;
            const frame = decodeCodeOperationEventFrame(envelope.payload);
            if (
              String(frame.threadId) === String(threadId) &&
              String(frame.operationId) === String(operationId) &&
              matches(frame.event)
            )
              return frame.event;
          }
          if (envelopes.length < ANCHOR_PAGE_SIZE) return undefined;
        }
        return undefined;
      };
      const completed = find(
        "operation-state",
        (event) =>
          event.kind === "operation-state" &&
          event.state === "completed" &&
          event.nativeAnchor !== undefined,
      );
      const ready = find(
        "provider-session-ready",
        (event) => event.kind === "provider-session-ready",
      );
      if (
        completed?.kind !== "operation-state" ||
        completed.nativeAnchor === undefined ||
        ready?.kind !== "provider-session-ready" ||
        ready.resumeCursor === undefined
      )
        return undefined;
      return {
        providerInstanceId: ready.providerInstanceId,
        resumeCursor: ready.resumeCursor,
        anchor: completed.nativeAnchor,
      };
    } catch {
      return undefined;
    }
  }

  /**
   * The session begun outside Octant that the thread was started from, as
   * its adoption journaled it. Undefined for any other thread, or when the
   * record does not decode.
   */
  adoptedNativeSession(
    threadId: ThreadId,
  ): Extract<CodeOperationEvent, { readonly kind: "native-session-adopted" }> | undefined {
    try {
      const envelope = this.#journal.latestThreadEvents({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        kind: "native-session-adopted",
        limit: 1,
      })[0];
      if (
        envelope === undefined ||
        envelope.eventName !== CODE_OPERATION_EVENT_RECORDED ||
        envelope.eventVersion !== 1
      )
        return undefined;
      const frame = decodeCodeOperationEventFrame(envelope.payload);
      return String(frame.threadId) === String(threadId) &&
        frame.event.kind === "native-session-adopted"
        ? frame.event
        : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * The provider session the thread's newest turn ran on, as its
   * `provider-session-ready` recorded it. A running turn records it before its
   * first message is sent. Undefined when none was recorded or the record does
   * not decode.
   */
  latestProviderSession(
    threadId: ThreadId,
  ): Extract<CodeOperationEvent, { readonly kind: "provider-session-ready" }> | undefined {
    try {
      const envelope = this.#journal.latestThreadEvents({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        kind: "provider-session-ready",
        limit: 1,
      })[0];
      if (
        envelope === undefined ||
        envelope.eventName !== CODE_OPERATION_EVENT_RECORDED ||
        envelope.eventVersion !== 1
      )
        return undefined;
      const frame = decodeCodeOperationEventFrame(envelope.payload);
      return String(frame.threadId) === String(threadId) &&
        frame.event.kind === "provider-session-ready"
        ? frame.event
        : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * How full a provider session's window was at the thread's latest usage
   * report: the occupancy the provider reported, or else the input its last
   * request carried, which is what the window held then. Undefined when that
   * report came from a turn on another session (a switch, or a fresh session
   * whose turns reported nothing yet), when no turn reported usage, or when a
   * record does not decode.
   */
  latestWindowOccupancy(
    threadId: ThreadId,
    sessionId: ProviderSessionId,
  ):
    | { readonly tokens: number; readonly observedAt: string; readonly contextWindow?: number }
    | undefined {
    try {
      const envelope = this.#journal.latestThreadEvents({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        kind: "usage",
        limit: 1,
      })[0];
      if (
        envelope === undefined ||
        envelope.eventName !== CODE_OPERATION_EVENT_RECORDED ||
        envelope.eventVersion !== 1
      )
        return undefined;
      const frame = decodeCodeOperationEventFrame(envelope.payload);
      if (String(frame.threadId) !== String(threadId) || frame.event.kind !== "usage")
        return undefined;
      const sessionReady = this.#journal
        .latestThreadEvents({
          aggregateType: THREAD_PROTOCOL.checkoutOperation,
          threadId: String(threadId),
          kind: "provider-session-ready",
          limit: MAX_SESSION_READY_RECORDS,
        })
        .map((ready) => decodeCodeOperationEventFrame(ready.payload))
        .find((ready) => String(ready.operationId) === String(frame.operationId));
      if (
        sessionReady?.event.kind !== "provider-session-ready" ||
        String(sessionReady.event.sessionId) !== String(sessionId)
      )
        return undefined;
      return {
        tokens: frame.event.contextTokens ?? frame.event.inputTokens,
        observedAt: frame.occurredAt,
        ...(frame.event.contextWindow === undefined
          ? {}
          : { contextWindow: frame.event.contextWindow }),
      };
    } catch {
      return undefined;
    }
  }

  /**
   * The newest fork conversations merged back into a thread, oldest first, and
   * the merge its turns last carried. Merges are carried in the order they were
   * made, so every merge after that one is still waiting for a turn. The read
   * covers the newest merges only; `complete` says whether it holds them all.
   * Undefined when a record does not decode or the waiting merges are not all
   * within the read, because a partial list would deliver a merge twice or
   * never. A merge is refused while too many wait, so the waiting ones always
   * fit.
   */
  forkContextMerges(threadId: ThreadId):
    | {
        readonly merges: ReadonlyArray<{
          readonly operationId: CodeOperationId;
          readonly event: Extract<CodeOperationEvent, { readonly kind: "fork-context-merged" }>;
        }>;
        readonly lastDeliveredOperationId?: CodeOperationId;
        readonly complete: boolean;
      }
    | undefined {
    try {
      const read = (kind: string, limit: number) =>
        this.#journal
          .latestThreadEvents({
            aggregateType: THREAD_PROTOCOL.checkoutOperation,
            threadId: String(threadId),
            kind,
            limit,
          })
          .map((envelope) => {
            if (envelope.eventName !== CODE_OPERATION_EVENT_RECORDED || envelope.eventVersion !== 1)
              throw new Error("unknown record");
            const frame = decodeCodeOperationEventFrame(envelope.payload);
            if (
              String(frame.threadId) !== String(threadId) ||
              String(frame.operationId) !== String(envelope.aggregateId)
            )
              throw new Error("foreign record");
            return frame;
          });
      const merged = read("fork-context-merged", MAX_FORK_CONTEXT_MERGE_RECORDS);
      const complete = merged.length < MAX_FORK_CONTEXT_MERGE_RECORDS;
      const merges = merged
        .flatMap((frame) =>
          frame.event.kind === "fork-context-merged"
            ? [{ operationId: frame.operationId, event: frame.event }]
            : [],
        )
        .reverse();
      const delivered = read("fork-context-delivered", 1)[0]?.event;
      if (delivered?.kind !== "fork-context-delivered")
        return complete ? { merges, complete } : undefined;
      if (!merges.some((merge) => String(merge.operationId) === String(delivered.mergeOperationId)))
        return undefined;
      return { merges, lastDeliveredOperationId: delivered.mergeOperationId, complete };
    } catch {
      return undefined;
    }
  }

  /**
   * One image a recent turn of this thread sent, by its attachment id, as
   * the turn's start recorded it. Undefined for an id no recent turn of this
   * thread names, so another thread's image is never reached by id.
   */
  turnAttachmentOfThread(
    threadId: ThreadId,
    attachmentId: string,
  ): CheckoutAttachmentReference | undefined {
    try {
      for (const envelope of this.#journal.latestThreadEvents({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        kind: "conversation-turn-started",
        limit: 256,
      })) {
        if (envelope.eventName !== CODE_OPERATION_EVENT_RECORDED || envelope.eventVersion !== 1)
          continue;
        const frame = decodeCodeOperationEventFrame(envelope.payload);
        if (String(frame.threadId) !== String(threadId)) continue;
        if (frame.event.kind !== "conversation-turn-started") continue;
        const found = frame.event.attachments?.find(
          (attachment) => String(attachment.attachmentId) === attachmentId,
        );
        if (found !== undefined) return found;
      }
    } catch {
      return undefined;
    }
    return undefined;
  }

  latestPersonTurnAttachments(threadId: ThreadId): ReadonlyArray<CheckoutAttachmentReference> {
    try {
      for (const envelope of this.#journal.latestThreadEvents({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        kind: "conversation-turn-started",
        limit: MAX_CODE_OPERATION_REPLAY_LIMIT,
      })) {
        if (envelope.eventName !== CODE_OPERATION_EVENT_RECORDED || envelope.eventVersion !== 1)
          continue;
        const frame = decodeCodeOperationEventFrame(envelope.payload);
        if (
          frame.threadId === threadId &&
          frame.event.kind === "conversation-turn-started" &&
          frame.event.delivery === undefined
        )
          return frame.event.attachments ?? [];
      }
    } catch {
      return [];
    }
    return [];
  }

  /**
   * The prompts of the thread's latest turns, oldest first, at most `limit`:
   * what the person wrote, never what the agent read. A turn the host started
   * to deliver a subagent's result is not the person's message and is left
   * out. Empty when the journal cannot be read.
   */
  personPromptsForThread(
    threadId: ThreadId,
    limit: number,
  ): ReadonlyArray<
    Extract<CodeOperationEvent, { readonly kind: "conversation-turn-started" }>["prompt"]
  > {
    try {
      return this.#journal
        .latestThreadEvents({
          aggregateType: THREAD_PROTOCOL.checkoutOperation,
          threadId: String(threadId),
          kind: "conversation-turn-started",
          limit: limit * 2,
        })
        .flatMap((envelope) => {
          if (envelope.eventName !== CODE_OPERATION_EVENT_RECORDED || envelope.eventVersion !== 1)
            return [];
          const frame = decodeCodeOperationEventFrame(envelope.payload);
          if (String(frame.threadId) !== String(threadId)) return [];
          const event = frame.event;
          return event.kind === "conversation-turn-started" && event.delivery === undefined
            ? [event.prompt]
            : [];
        })
        .slice(0, limit)
        .reverse();
    } catch {
      return [];
    }
  }

  /**
   * Like `personPromptsForThread`, with each turn's operation id and the time
   * it began, oldest first, so the reader can tell which turns the person typed.
   */
  personPromptTurnsForThread(
    threadId: ThreadId,
    limit: number,
  ): ReadonlyArray<{
    readonly operationId: string;
    readonly began: string;
    readonly prompt: Extract<
      CodeOperationEvent,
      { readonly kind: "conversation-turn-started" }
    >["prompt"];
  }> {
    try {
      return this.#journal
        .latestThreadEvents({
          aggregateType: THREAD_PROTOCOL.checkoutOperation,
          threadId: String(threadId),
          kind: "conversation-turn-started",
          limit,
        })
        .flatMap((envelope) => {
          if (envelope.eventName !== CODE_OPERATION_EVENT_RECORDED || envelope.eventVersion !== 1)
            return [];
          const frame = decodeCodeOperationEventFrame(envelope.payload);
          if (String(frame.threadId) !== String(threadId)) return [];
          const event = frame.event;
          return event.kind === "conversation-turn-started" && event.delivery === undefined
            ? [
                {
                  operationId: String(frame.operationId),
                  began: String(envelope.occurredAt),
                  prompt: event.prompt,
                },
              ]
            : [];
        })
        .reverse();
    } catch {
      return [];
    }
  }

  /**
   * The newest `limit` messages the person steered into this thread's running
   * turns, oldest first among them, each under the id its typed mark uses. Empty when the journal cannot
   * be read.
   */
  steeredPersonMessagesForThread(
    threadId: ThreadId,
    limit: number,
  ): ReadonlyArray<{ readonly messageId: string; readonly at: string; readonly body: string }> {
    try {
      return readNewestThreadMessagesSteered(this.#journal, String(threadId), limit)
        .filter((record) => record.mode === THREAD_ROUTE.checkout)
        .map((record) => ({
          messageId: String(record.messageId),
          at: String(record.steeredAt),
          body: record.body,
        }));
    } catch {
      return [];
    }
  }

  /**
   * The messages of one turn: the prompt that started it, and each message the
   * person steered into it, under the id its typed mark uses (the operation id,
   * and the steered message's id). A turn the host started to deliver a
   * subagent's result has none. Empty when the journal cannot be read.
   */
  turnPersonMessages(
    threadId: ThreadId,
    operationId: string,
  ): ReadonlyArray<{
    readonly markId: string;
    readonly prompt?: Extract<
      CodeOperationEvent,
      { readonly kind: "conversation-turn-started" }
    >["prompt"];
    readonly body?: string;
  }> {
    try {
      const started = this.#journal
        .latestThreadEvents({
          aggregateType: THREAD_PROTOCOL.checkoutOperation,
          threadId: String(threadId),
          kind: "conversation-turn-started",
          limit: MAX_CODE_OPERATION_REPLAY_LIMIT,
        })
        .flatMap((envelope) => {
          if (envelope.eventName !== CODE_OPERATION_EVENT_RECORDED || envelope.eventVersion !== 1)
            return [];
          const frame = decodeCodeOperationEventFrame(envelope.payload);
          const event = frame.event;
          return String(frame.threadId) === String(threadId) &&
            String(frame.operationId) === String(operationId) &&
            event.kind === "conversation-turn-started" &&
            event.delivery === undefined
            ? [event.prompt]
            : [];
        })[0];
      if (started === undefined) return [];
      const steered = threadMessagesSteeredInto(
        readThreadMessagesSteered(this.#journal, threadId).filter(
          (record) => record.mode === THREAD_ROUTE.checkout,
        ),
        String(operationId),
      );
      return [
        { markId: String(operationId), prompt: started },
        ...steered.map((message) => ({
          markId: String(message.messageId),
          body: message.body,
        })),
      ];
    } catch {
      return [];
    }
  }

  providerSessionForThread(
    threadId: ThreadId,
    operationId: CodeOperationId,
  ):
    | {
        readonly status: "ok";
        readonly priorTurn: boolean;
        readonly priorTurnSettled: boolean;
        readonly session?: Extract<CodeOperationEvent, { readonly kind: "provider-session-ready" }>;
        /** The turn whose launch recorded `session`; each turn records its own. */
        readonly sessionOperationId?: CodeOperationId;
        /**
         * What fills the window, from the last usage report of the prior turn.
         * Absent when that turn reported none or the report said nothing of it.
         */
        readonly priorTurnBreakdown?: ProviderContextBreakdown;
        /**
         * Where that report sits in the journal; present with the breakdown.
         * A compaction journaled after it is ordered by this, not by clocks.
         */
        readonly priorTurnReportSequence?: number;
        /**
         * The newest rewind of the conversation journaled after `session`
         * was recorded. That session still holds the removed turns, so it is
         * never simply resumed.
         */
        readonly rewoundAfterSession?: { readonly fromOperationId: CodeOperationId };
      }
    | { readonly status: "rebuild-required" } {
    try {
      const recorded = (kind: string, limit: number) =>
        this.#journal
          .latestThreadEvents({
            aggregateType: THREAD_PROTOCOL.checkoutOperation,
            threadId: String(threadId),
            kind,
            limit,
          })
          .map((envelope) => {
            if (envelope.eventName !== CODE_OPERATION_EVENT_RECORDED || envelope.eventVersion !== 1)
              throw new CodeOperationEventStoreError(
                "journal-mismatch",
                "Session event schema is unavailable.",
              );
            const frame = decodeCodeOperationEventFrame(envelope.payload);
            if (
              String(frame.threadId) !== String(threadId) ||
              String(frame.operationId) !== String(envelope.aggregateId)
            )
              throw new CodeOperationEventStoreError(
                "journal-mismatch",
                "Session event ownership differs.",
              );
            return { frame, globalSequence: envelope.globalSequence };
          });
      const read = (kind: string, limit: number) =>
        recorded(kind, limit).map((entry) => entry.frame);
      const sessionRecord = recorded("provider-session-ready", 1)[0];
      const session = sessionRecord?.frame.event;
      const rewind = this.#rewinds(threadId, 1)[0];
      const rewoundAfterSession =
        rewind !== undefined &&
        (sessionRecord === undefined || rewind.sequence > sessionRecord.globalSequence)
          ? { fromOperationId: rewind.fromOperationId }
          : undefined;
      const priorStart = read("conversation-turn-started", 2).find(
        (frame) => String(frame.operationId) !== String(operationId),
      );
      // A prior turn counts as settled once its own operation-result left a
      // terminal state; a `running` (or absent) record means it never reached
      // its provider launch, so a different operation cannot start fresh
      // without losing that turn's journaled prompt.
      const priorTurnSettled =
        priorStart !== undefined &&
        read("operation-result", 8).some(
          (frame) =>
            String(frame.operationId) === String(priorStart.operationId) &&
            frame.event.kind === "operation-result" &&
            (frame.event.result.kind !== "provider-turn-state" ||
              (frame.event.result.state !== "running" && frame.event.result.state !== "waiting")),
        );
      const priorUsageRecord = recorded("usage", 1)[0];
      const priorUsage = priorUsageRecord?.frame;
      const priorTurnBreakdown =
        priorStart !== undefined &&
        priorUsage !== undefined &&
        String(priorUsage.operationId) === String(priorStart.operationId) &&
        priorUsage.event.kind === "usage"
          ? priorUsage.event.contextBreakdown
          : undefined;
      return {
        status: "ok",
        priorTurn: priorStart !== undefined,
        priorTurnSettled,
        ...(session?.kind === "provider-session-ready" && sessionRecord !== undefined
          ? { session, sessionOperationId: sessionRecord.frame.operationId }
          : {}),
        ...(priorTurnBreakdown === undefined || priorUsageRecord === undefined
          ? {}
          : { priorTurnBreakdown, priorTurnReportSequence: priorUsageRecord.globalSequence }),
        ...(rewoundAfterSession === undefined ? {} : { rewoundAfterSession }),
      };
    } catch {
      return { status: "rebuild-required" };
    }
  }

  /**
   * The operation of the thread's newest turn, read from its newest
   * `conversation-turn-started` row alone, so a thread too long for
   * {@link historyForThread} still finds the turn a restart cut off.
   */
  latestTurnOperation(threadIdInput: ThreadId): CodeOperationId | undefined {
    try {
      const threadId = decodeThreadId(threadIdInput);
      const [envelope] = this.#journal.latestThreadEvents({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        kind: "conversation-turn-started",
        limit: 1,
      });
      if (
        envelope === undefined ||
        envelope.eventName !== CODE_OPERATION_EVENT_RECORDED ||
        envelope.eventVersion !== 1
      ) {
        return undefined;
      }
      const frame = decodeCodeOperationEventFrame(envelope.payload);
      return String(frame.threadId) === String(threadId) ? frame.operationId : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Collect every Code operation event frame for one thread in journal order.
   * Used by the checkout thread Board metadata projection (#12B/#12C). A scan-limit
   * or invalid frame forces `rebuild-required` so the board never fabricates a
   * Done status from a truncated history.
   */
  historyForThread(threadIdInput: ThreadId):
    | {
        readonly status: "ok";
        readonly frames: ReadonlyArray<typeof CodeOperationEventFrame.Type>;
      }
    | {
        readonly status: "rebuild-required";
      } {
    let threadId: ThreadId;
    try {
      threadId = decodeThreadId(threadIdInput);
    } catch {
      return { status: "rebuild-required" };
    }

    // A thread's rows are only ever appended, until a purge removes them. So
    // a remembered history is current while the slice's size and newest row
    // match it, is extended by reading only the rows after it while it is
    // still a whole prefix of the slice, and is read afresh otherwise.
    const key = String(threadId);
    const head = this.#journal.aggregateTypeThreadHead({
      aggregateType: THREAD_PROTOCOL.checkoutOperation,
      threadId: key,
    });
    if (head.eventCount > MAX_STREAM_SCAN_EVENTS) {
      this.#forget(key);
      return { status: "rebuild-required" };
    }
    const remembered = this.#histories.byThread.get(key);
    if (
      remembered !== undefined &&
      remembered.lastSequence === head.lastSequence &&
      remembered.eventCount === head.eventCount
    ) {
      this.#remember(key, remembered);
      return { status: "ok", frames: remembered.frames };
    }
    let read =
      remembered !== undefined && remembered.lastSequence < head.lastSequence
        ? this.#readHistory(threadId, remembered)
        : undefined;
    if (read === undefined || (read.status === "ok" && read.eventCount !== head.eventCount)) {
      read = this.#readHistory(threadId, undefined);
    }
    if (read.status !== "ok") {
      this.#forget(key);
      return read;
    }
    this.#remember(key, read);
    return { status: "ok", frames: read.frames };
  }

  /**
   * The thread's history reduced by {@link summarizeThreadHistory}, for the
   * readers that poll it or read only a latest fact. It is remembered per thread and extended from only
   * the rows after it, so a periodic read decodes what the thread did since the
   * last one, and it is refused exactly where {@link historyForThread} is.
   */
  summaryForThread(threadIdInput: ThreadId): ThreadSummaryRead {
    let threadId: ThreadId;
    try {
      threadId = decodeThreadId(threadIdInput);
    } catch {
      return { status: "rebuild-required" };
    }
    return this.#summaryAt(
      threadId,
      this.#journal.aggregateTypeThreadHead({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
      }),
    );
  }

  /**
   * Every operation advances the activity row. A summary at that sequence
   * retains every child report and forge reference, so it can prove both
   * absent. A purge could remove an older frame without changing the last
   * sequence, but cannot add one. Recheck positive or unknown histories
   * against their full heads, sharing them only within this synchronous read.
   */
  withNavigationSummaries<T>(
    read: (withoutChildOrIssueEvents: ReadonlySet<ThreadId>) => T,
    activity: ReadonlyArray<CheckoutThreadActivity> = [],
  ): T {
    const withoutChildOrIssueEvents = new Set<ThreadId>();
    for (const row of activity) {
      const summary = this.#summaries.byThread.get(String(row.threadId));
      if (
        summary?.withoutChildOrIssueEvents &&
        activityOnlyAddedTextSince(row, summary.lastSequence)
      ) {
        withoutChildOrIssueEvents.add(row.threadId);
      }
    }
    const previous = this.#navigationRead;
    this.#navigationRead = {};
    try {
      return read(withoutChildOrIssueEvents);
    } finally {
      this.#navigationRead = previous;
    }
  }

  /**
   * The phone's board fields only consult operation results for pull request
   * state and review. Streaming text cannot add either. Never use this subset
   * to derive a delivery status, turn evidence or activity for the full board.
   */
  threadListPullRequestHistories(
    threadIds: ReadonlyArray<ThreadId>,
    activity: ReadonlyArray<CheckoutThreadActivity>,
  ): ReadonlyMap<string, ThreadSummaryRead> {
    const histories = new Map<string, ThreadSummaryRead>();
    const empty: ThreadSummaryRead = { status: "ok", frames: [] };
    const wanted = new Set(threadIds);
    for (const row of activity) {
      if (!wanted.has(row.threadId)) continue;
      const summary = this.#summaries.byThread.get(row.threadId);
      if (
        summary?.withoutPullRequestResults &&
        activityOnlyAddedTextSince(row, summary.lastSequence)
      ) {
        histories.set(row.threadId, empty);
        wanted.delete(row.threadId);
      }
    }
    if (wanted.size > 0) {
      for (const [id, summary] of this.summariesForThreads([...wanted])) histories.set(id, summary);
    }
    return histories;
  }

  /**
   * {@link summaryForThread} for every thread of a list, keyed by thread id.
   * The heads of all of them are read in one statement, so a list read pays a
   * statement only for the threads whose history changed since the last read.
   */
  summariesForThreads(threadIds: ReadonlyArray<ThreadId>): ReadonlyMap<string, ThreadSummaryRead> {
    const shared = this.#navigationRead?.summaries;
    if (shared !== undefined && shared.size === threadIds.length) {
      const keys = shared.keys();
      if (threadIds.every((id) => id === keys.next().value)) return shared;
    }
    const summaries = new Map<string, ThreadSummaryRead>();
    const decoded: ThreadId[] = [];
    for (const threadIdInput of threadIds) {
      try {
        decoded.push(decodeThreadId(threadIdInput));
      } catch {
        summaries.set(String(threadIdInput), { status: "rebuild-required" });
      }
    }
    const heads = this.#journal.aggregateTypeThreadHeads({
      aggregateType: THREAD_PROTOCOL.checkoutOperation,
      threadIds: decoded.map(String),
    });
    for (const threadId of decoded) {
      const head = heads.get(String(threadId)) ?? { eventCount: 0, lastSequence: 0 };
      summaries.set(String(threadId), this.#summaryAt(threadId, head));
    }
    if (this.#navigationRead) this.#navigationRead.summaries = summaries;
    return summaries;
  }

  #summaryAt(
    threadId: ThreadId,
    head: { readonly eventCount: number; readonly lastSequence: number },
  ): ThreadSummaryRead {
    const key = String(threadId);
    const summaries = this.#summaries;
    const forget = () => forgetRemembered(summaries, key);
    if (head.eventCount > MAX_STREAM_SCAN_EVENTS) {
      forget();
      return { status: "rebuild-required" };
    }
    const remembered = summaries.byThread.get(key);
    if (
      remembered !== undefined &&
      remembered.lastSequence === head.lastSequence &&
      remembered.eventCount === head.eventCount
    ) {
      rememberBounded(summaries, key, remembered, MAX_REMEMBERED_SUMMARY_FRAMES);
      return { status: "ok", frames: remembered.frames };
    }
    let read =
      remembered !== undefined && remembered.lastSequence < head.lastSequence
        ? this.#readHistory(threadId, remembered)
        : undefined;
    if (read === undefined || (read.status === "ok" && read.eventCount !== head.eventCount)) {
      read = this.#readHistory(threadId, undefined);
    }
    if (read.status !== "ok") {
      forget();
      return read;
    }
    const frames = summarizeThreadHistory(read.frames);
    const summary: RememberedHistory = {
      lastSequence: read.lastSequence,
      eventCount: read.eventCount,
      frames,
      withoutPullRequestResults: !frames.some(
        ({ event }) =>
          event.kind === "operation-result" &&
          (event.result.kind === "pull-request-review" ||
            event.result.kind === "pull-request-state"),
      ),
      withoutChildOrIssueEvents: !frames.some(
        ({ event }) =>
          (event.kind === "child-activity" && event.observation !== undefined) ||
          (event.kind === "tool-activity" && event.forgeReferences !== undefined),
      ),
    };
    if (!this.#journal.hasUncommittedAppends)
      rememberBounded(summaries, key, summary, MAX_REMEMBERED_SUMMARY_FRAMES);
    return { status: "ok", frames: summary.frames };
  }

  #readHistory(
    threadId: ThreadId,
    from: RememberedHistory | undefined,
  ): ({ readonly status: "ok" } & RememberedHistory) | { readonly status: "rebuild-required" } {
    const frames: Array<typeof CodeOperationEventFrame.Type> = [...(from?.frames ?? [])];
    let afterSequence = from?.lastSequence ?? 0;
    let scannedEvents = from?.eventCount ?? 0;

    for (;;) {
      const batch = this.#journal.replayAggregateTypeForThread({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        afterSequence,
        limit: JOURNAL_REPLAY_BATCH_SIZE,
      });
      if (batch.length === 0) break;
      for (const envelope of batch) {
        afterSequence = envelope.globalSequence;
        scannedEvents += 1;
        if (scannedEvents > MAX_STREAM_SCAN_EVENTS) {
          return { status: "rebuild-required" };
        }
        if (envelope.eventName !== CODE_OPERATION_EVENT_RECORDED || envelope.eventVersion !== 1) {
          continue;
        }
        let frame: typeof CodeOperationEventFrame.Type;
        try {
          frame = decodeCodeOperationEventFrame(envelope.payload);
        } catch {
          return { status: "rebuild-required" };
        }
        if (
          String(frame.operationId) !== String(envelope.aggregateId) ||
          frame.cursor !== envelope.aggregateVersion
        ) {
          return { status: "rebuild-required" };
        }
        if (frame.threadId === threadId) {
          frames.push(frame);
        }
      }
      if (batch.length < JOURNAL_REPLAY_BATCH_SIZE) break;
    }

    return { status: "ok", lastSequence: afterSequence, eventCount: scannedEvents, frames };
  }

  #remember(key: string, history: RememberedHistory): void {
    if (!this.#journal.hasUncommittedAppends)
      rememberBounded(this.#histories, key, history, MAX_REMEMBERED_HISTORY_FRAMES);
  }

  #forget(key: string): void {
    forgetRemembered(this.#histories, key);
  }

  /**
   * The thread's rewinds that took back conversation, newest first, at most
   * `limit` of them. Each is the rewind's own completed result, which is the
   * record that removed turns; a refused rewind journals no such result.
   */
  #rewinds(
    threadId: ThreadId,
    limit: number,
  ): ReadonlyArray<{ readonly sequence: number; readonly fromOperationId: CodeOperationId }> {
    const rewinds: Array<{ readonly sequence: number; readonly fromOperationId: CodeOperationId }> =
      [];
    let beforeSequence: number | undefined;
    for (;;) {
      const batch = this.#journal.latestThreadResults({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        resultKind: "thread-rewound",
        limit: MAX_REWIND_RESULTS_PER_READ,
        ...(beforeSequence === undefined ? {} : { beforeSequence }),
      });
      for (const envelope of batch) {
        beforeSequence = envelope.globalSequence;
        const frame = ownFrame(envelope, threadId);
        if (
          frame?.event.kind !== "operation-result" ||
          frame.event.result.kind !== "thread-rewound" ||
          frame.event.result.scope === "files"
        )
          continue;
        rewinds.push({
          sequence: envelope.globalSequence,
          fromOperationId: frame.event.result.fromOperationId,
        });
        if (rewinds.length >= limit) return rewinds;
      }
      if (batch.length < MAX_REWIND_RESULTS_PER_READ) return rewinds;
    }
  }

  /**
   * Whether the newest rewind of the conversation was journaled after the
   * thread's latest provider session was recorded, as a turn's start reads
   * it: that session still holds the removed turns, so the next turn neither
   * resumes it nor copies it to another account.
   */
  #rewoundAfterSession(threadId: ThreadId): boolean {
    const rewind = this.#rewinds(threadId, 1)[0];
    if (rewind === undefined) return false;
    const session = this.#journal.latestThreadEvents({
      aggregateType: THREAD_PROTOCOL.checkoutOperation,
      threadId: String(threadId),
      kind: "provider-session-ready",
      limit: 1,
    })[0];
    return session === undefined || rewind.sequence > session.globalSequence;
  }

  /**
   * Whether a turn that started at a journal position was removed by a
   * rewind: it started at or after a rewind's first removed turn and before
   * that rewind was journaled. Turns sent after a rewind are the thread's own
   * again, so a later rewind is the only thing that removes them.
   */
  #rewoundTurns(threadId: ThreadId): (startSequence: number) => boolean {
    const ranges = this.#rewinds(threadId, Number.MAX_SAFE_INTEGER).flatMap((rewind) => {
      const start = this.#journal.firstAggregateEvent({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        aggregateId: String(rewind.fromOperationId),
        kind: "conversation-turn-started",
      });
      return start === undefined ? [] : [{ from: start.globalSequence, to: rewind.sequence }];
    });
    if (ranges.length === 0) return () => false;
    return (startSequence) =>
      ranges.some((range) => startSequence >= range.from && startSequence < range.to);
  }

  /**
   * Runtime work outlives a conversation rewind. Match the same turn starts
   * as the transcript, without loading replies. A later turn cannot be in the
   * removed set until another conversation rewind commits.
   */
  rewoundTurnIds(threadId: ThreadId): ReadonlySet<string> {
    const latest = this.#rewinds(threadId, 1)[0];
    if (latest === undefined) return new Set();
    const cached = this.#removedTurns.get(threadId);
    if (cached?.sequence === latest.sequence) return cached.ids;
    const removed = this.#rewoundTurns(threadId);
    const ids = new Set<string>();
    let beforeSequence = latest.sequence;
    for (;;) {
      const starts = this.#journal.latestThreadEvents({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        kind: "conversation-turn-started",
        beforeSequence,
        limit: JOURNAL_REPLAY_BATCH_SIZE,
      });
      for (const start of starts) {
        beforeSequence = start.globalSequence;
        if (removed(start.globalSequence)) ids.add(String(start.aggregateId));
      }
      if (starts.length < JOURNAL_REPLAY_BATCH_SIZE) break;
    }
    this.#removedTurns.set(threadId, { sequence: latest.sequence, ids });
    return ids;
  }

  conversation(input: ReadCheckoutConversationInput): CheckoutConversationPage {
    let threadId: ThreadId;
    try {
      threadId = decodeThreadId(input.threadId);
      if (
        !Number.isSafeInteger(input.afterCursor) ||
        input.afterCursor < 0 ||
        !Number.isSafeInteger(input.limit) ||
        input.limit < 1 ||
        input.limit > MAX_CHECKOUT_CONVERSATION_PAGE_SIZE
      ) {
        throw new Error("invalid cursor");
      }
    } catch {
      throw new CodeOperationEventStoreError("invalid", "Conversation request is invalid.");
    }

    const rewound = input.includeRewound === true ? () => false : this.#rewoundTurns(threadId);
    const turns: Array<CheckoutConversationBuilder> = [];
    const byOperation = new Map<string, CheckoutConversationBuilder>();
    const limits = new Map<
      string,
      { readonly providerInstanceId: string; readonly limit: CodeProviderLimit }
    >();
    let afterSequence = 0;
    let scannedEvents = 0;
    let hasMore = false;
    // The thread's last restore that ran. A restore is its own operation with
    // no conversation turn of its own, so it is read straight from the journal
    // rather than folded into a turn.
    let lastRestore: { readonly checkoutId?: CodeCheckoutId; readonly undo?: CodeCheckpoint } = {};
    // Where every turn ran, rewound and earlier ones included: a restore that
    // recorded no checkout is trusted only when they all name the current one.
    const turnCheckouts: Array<CodeCheckoutId | undefined> = [];

    for (;;) {
      // The page folds only turn operations and restores, so SQL hands back
      // just those: every event of an operation that started a turn (any of
      // them moves the turn's `updatedAt`) and every restore result. Terminal
      // attaches, test runs, and other operations never reach the decoder. The
      // scan bound below therefore counts decoded rows, as it always meant to:
      // it guards decode work, and rows SQL leaves out cost none, so counting
      // them would fail an honest thread's read on traffic it never uses.
      const batch = this.#journal.replayThreadAnchoredRows({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        anchorKind: "conversation-turn-started",
        resultKind: "git-mutation-state",
        afterSequence,
        limit: JOURNAL_REPLAY_BATCH_SIZE,
      });
      if (batch.length === 0) break;
      for (const envelope of batch) {
        afterSequence = envelope.globalSequence;
        scannedEvents += 1;
        if (scannedEvents > MAX_STREAM_SCAN_EVENTS) {
          throw new CodeOperationEventStoreError(
            "invalid",
            "Conversation exceeds the bounded replay window.",
          );
        }
        if (envelope.eventName !== CODE_OPERATION_EVENT_RECORDED || envelope.eventVersion !== 1) {
          continue;
        }
        let frame: typeof CodeOperationEventFrame.Type;
        try {
          frame = decodeCodeOperationEventFrame(envelope.payload);
        } catch {
          continue;
        }
        if (
          String(frame.operationId) !== String(envelope.aggregateId) ||
          frame.cursor !== envelope.aggregateVersion
        ) {
          continue;
        }
        const key = String(frame.operationId);
        if (frame.threadId === threadId && frame.event.kind === "conversation-turn-started")
          turnCheckouts.push(frame.event.checkoutId);
        if (
          frame.threadId === threadId &&
          frame.event.kind === "conversation-turn-started" &&
          envelope.globalSequence > input.afterCursor
        ) {
          if (rewound(envelope.globalSequence)) continue;
          if (turns.length === input.limit) {
            hasMore = true;
            continue;
          }
          const builder = startTurn(envelope.globalSequence, {
            ...frame,
            event: frame.event,
          });
          turns.push(builder);
          byOperation.set(key, builder);
          continue;
        }
        if (
          frame.threadId === threadId &&
          frame.event.kind === "operation-result" &&
          frame.event.result.kind === "git-mutation-state" &&
          frame.event.result.mutation === "restore-checkpoint"
        ) {
          // Only the newest restore is undoable: undoing is itself a restore,
          // and its own undo point is what one more step back means. A restore
          // that replaced nothing carries none, which retracts the offer rather
          // than leaving an older one pointing at a state that has since moved.
          // A rejected restore is refused before the checkout is touched, so
          // the way back from the last restore that did run is still valid and
          // still points at a state the checkout actually left. Only a restore
          // that ran replaces it — completed, or failed after it may already
          // have moved files.
          if (frame.event.result.state !== "rejected") {
            const { checkoutId, undo } = frame.event.result;
            lastRestore = {
              ...(checkoutId === undefined ? {} : { checkoutId }),
              ...(undo === undefined ? {} : { undo }),
            };
          }
        }
        const builder = byOperation.get(key);
        if (builder === undefined || frame.threadId !== threadId) continue;
        const limit = foldTurnFrame(builder, frame, envelope.actor);
        if (limit !== undefined) {
          // Window names are the provider's own, so two providers routinely
          // report the same one. Keying by name alone lets a thread that
          // changed providers show the previous account's remaining quota as
          // the current one's, decided by nothing but journal order.
          limits.set(`${limit.providerInstanceId}\n${limit.limit.window}`, limit);
        }
      }
      if (batch.length < JOURNAL_REPLAY_BATCH_SIZE) break;
    }

    // Only the provider the thread is on now can speak for the account the page
    // reports. A limit an earlier provider left behind is history, not a
    // remaining quota, so it is dropped rather than relabelled. The thread's
    // selection decides that, not the newest turn: a thread whose provider was
    // just changed has not run a turn on the new one yet, and following the
    // turn would report the account the user already left.
    const currentProviderInstanceId = String(
      input.providerInstanceId ?? turns.at(-1)?.providerInstanceId ?? "",
    );
    const currentLimits = [...limits.values()]
      .filter((entry) => entry.providerInstanceId === currentProviderInstanceId)
      .map((entry) => entry.limit);

    // Two worktrees share Git objects, so a way back from the checkout the
    // thread moved off would apply here and overwrite work it never saw.
    const restoreUndo =
      input.checkoutId === undefined ||
      restorePointBelongsTo(
        lastRestore,
        input.checkoutId,
        threadOnlyRanOn(turnCheckouts, input.checkoutId),
      )
        ? lastRestore.undo
        : undefined;

    const steered = turns.length === 0 ? [] : readAgentResultsSteered(this.#journal, threadId);
    const messages = turns.length === 0 ? [] : readThreadMessagesSteered(this.#journal, threadId);
    const questions = turns.length === 0 ? [] : readHelperQuestionsSteered(this.#journal, threadId);
    return decodeCodeConversationPage({
      version: 3,
      threadId,
      turns: turns.map((builder) =>
        withSteeredResults(finishTurn(builder), steered, messages, questions),
      ),
      nextCursor: turns.at(-1)?.startCursor ?? input.afterCursor,
      hasMore,
      ...(currentLimits.length === 0 ? {} : { limits: currentLimits.slice(0, 8) }),
      ...(restoreUndo === undefined ? {} : { restoreUndo }),
      ...(this.#rewoundAfterSession(threadId) ? { rewoundAfterSession: true } : {}),
    });
  }

  /** The final captures of turns the conversation can still reveal, in turn order. */
  finalReviewCaptures(threadId: ThreadId, checkoutId: CodeCheckoutId) {
    const history = this.historyForThread(threadId);
    if (history.status !== "ok") return [];
    const turns = new Map<
      CodeOperationId,
      {
        readonly start: Extract<CodeOperationEvent, { kind: "conversation-turn-started" }>;
        readonly at: UtcTimestamp;
        readonly reviewed: Set<string>;
        cursor: number;
        capture?: CheckoutTurnReviewCapture;
      }
    >();
    for (const { operationId, event, occurredAt, cursor } of history.frames) {
      const existing = turns.get(operationId);
      if (existing) existing.cursor = cursor;
      if (event.kind === "conversation-turn-file-reviewed") {
        existing?.reviewed.add(event.path);
      } else if (event.kind === "conversation-turn-started") {
        turns.set(operationId, { start: event, at: occurredAt, cursor, reviewed: new Set() });
      } else if (
        event.kind === "conversation-turn-review-preview" &&
        event.preview.capture?.final === true
      ) {
        const turn = turns.get(operationId);
        if (turn !== undefined && event.preview.capture.checkoutId === checkoutId)
          turn.capture = event.preview.capture;
      } else if (
        event.kind === "operation-result" &&
        event.result.kind === "thread-rewound" &&
        event.result.scope !== "files"
      ) {
        let removed = false;
        for (const id of turns.keys()) {
          if (id === event.result.fromOperationId) removed = true;
          if (removed) turns.delete(id);
        }
      }
    }
    return Array.from(turns, ([operationId, { start, at, capture, reviewed, cursor }]) =>
      capture === undefined || start.checkoutId !== checkoutId
        ? []
        : [{ operationId, start, at, capture, reviewed, cursor }],
    ).flat();
  }

  /** Incremental capture/status metadata; passive refresh does not repeatedly decode a long turn. */
  reviewSource(
    threadId: ThreadId,
    operationId: CodeOperationId,
  ):
    | Pick<
        CheckoutConversationTurn,
        "operationId" | "checkoutId" | "checkpoint" | "status" | "reviewPreview"
      >
    | undefined {
    const key = `${threadId}:${operationId}`;
    const envelope = this.#journal.firstAggregateEvent({
      aggregateType: THREAD_PROTOCOL.checkoutOperation,
      aggregateId: String(operationId),
      kind: "conversation-turn-started",
    });
    const start = envelope === undefined ? undefined : ownFrame(envelope, threadId);
    if (
      envelope === undefined ||
      start?.event.kind !== "conversation-turn-started" ||
      this.#rewoundTurns(threadId)(envelope.globalSequence)
    ) {
      this.#reviewSources.delete(key);
      return undefined;
    }
    let remembered = this.#reviewSources.get(key);
    if (remembered === undefined || remembered.startSequence !== envelope.globalSequence) {
      remembered = {
        startSequence: envelope.globalSequence,
        cursor: start.cursor,
        source: {
          operationId,
          checkoutId: start.event.checkoutId,
          checkpoint: start.event.checkpoint,
          status: "incomplete",
        },
      };
    }
    let scanned = 0;
    for (;;) {
      const rows = this.#journal.replayAggregate({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        aggregateId: String(operationId),
        afterVersion: remembered.cursor,
        limit: JOURNAL_REPLAY_BATCH_SIZE,
      });
      scanned += rows.length;
      if (scanned > MAX_STREAM_SCAN_EVENTS) {
        this.#reviewSources.delete(key);
        return undefined;
      }
      for (const row of rows) {
        const frame = ownFrame(row, threadId);
        if (frame === undefined || frame.operationId !== operationId) {
          this.#reviewSources.delete(key);
          return undefined;
        }
        remembered.cursor = frame.cursor;
        const event = frame.event;
        if (event.kind === "conversation-turn-started")
          remembered.source = {
            operationId,
            checkoutId: event.checkoutId,
            checkpoint: event.checkpoint,
            status: "incomplete",
          };
        else if (event.kind === "conversation-turn-review-preview") {
          const before = remembered.source.reviewPreview?.capture;
          const next = event.preview.capture;
          if (
            next !== undefined &&
            (next.cursor !== frame.cursor ||
              next.checkoutId !== remembered.source.checkoutId ||
              next.baseline !== remembered.source.checkpoint?.worktree ||
              next.version !== (before?.version ?? 0) + 1)
          ) {
            this.#reviewSources.delete(key);
            return undefined;
          }
          const capture = next ?? before;
          remembered.source = {
            ...remembered.source,
            reviewPreview: { ...event.preview, ...(capture === undefined ? {} : { capture }) },
          };
        } else if (event.kind === "operation-state")
          remembered.source = { ...remembered.source, status: conversationStatus(event.state) };
        else if (event.kind === "operation-result" && event.result.kind === "provider-turn-state")
          remembered.source = {
            ...remembered.source,
            status: conversationStatus(event.result.state),
          };
      }
      if (rows.length < JOURNAL_REPLAY_BATCH_SIZE) break;
    }
    this.#reviewSources.delete(key);
    this.#reviewSources.set(key, remembered);
    // Each entry holds one bounded path list and references; evict older views, not journal evidence.
    while (this.#reviewSources.size > MAX_REMEMBERED_REVIEW_SOURCES) {
      const oldest = this.#reviewSources.keys().next().value;
      if (oldest === undefined) break;
      this.#reviewSources.delete(oldest);
    }
    return remembered.source;
  }

  /**
   * One page of a thread's own turns for a client that opens on its newest
   * turns: the newest `limit`, or those just `before` a turn, or the page that
   * ends `through` one. It never scans the thread from its start. The turn
   * starts are read newest first from the thread-kind index, each page turn's
   * own frames are read through its operation's index, and the usage of every
   * older turn is folded from one read of each turn's last report. That read
   * walks every usage report of the thread through the thread-kind index and
   * decodes one per older turn that reported any, so a page costs its own
   * turns plus that walk and those decodes. The
   * newest page adds the current provider's limits from the thread's newest
   * limit reports and the way back from its newest restore that ran.
   */
  /**
   * The kept steps of one turn, a page at a time. The conversation page stops
   * at a fixed 64 so reopening a thread stays cheap; this read replays the
   * same frames through the same fold, up to the person's tool-step setting
   * (at most 4,096), and returns the page the caller asked for. The earliest
   * steps are the ones kept, as at the live turn.
   */
  turnSteps(input: ReadCheckoutTurnStepsInput): CheckoutTurnStepsRead {
    let threadId: ThreadId;
    let operationId: CodeOperationId;
    let request: CheckoutConversationTurnStepsRequest;
    try {
      threadId = decodeThreadId(input.threadId);
      operationId = decodeCodeOperationId(input.operationId);
      request = decodeCheckoutConversationTurnStepsRequest({
        after: input.after,
        limit: input.limit,
      });
    } catch {
      throw new CodeOperationEventStoreError("invalid", "Turn steps request is invalid.");
    }
    const decode = this.#boundedDecode(threadId);
    const start = this.#journal.firstAggregateEvent({
      aggregateType: THREAD_PROTOCOL.checkoutOperation,
      aggregateId: String(operationId),
      kind: "conversation-turn-started",
    });
    const frame = start === undefined ? undefined : decode(start);
    if (
      start === undefined ||
      frame?.event.kind !== "conversation-turn-started" ||
      this.#rewoundTurns(threadId)(start.globalSequence)
    ) {
      return { status: "not-found" };
    }
    const builder = startTurn(start.globalSequence, { ...frame, event: frame.event });
    const configured = input.toolStepLimit(frame.event.executionPolicy === "full-access");
    builder.stepLimit = Math.min(
      configured === undefined || configured === 0 ? MAX_CHECKOUT_TURN_STEPS_READ : configured,
      MAX_CHECKOUT_TURN_STEPS_READ,
    );
    this.#foldTurn(start, builder, decode);
    const end = request.after + request.limit;
    return {
      status: "ok",
      steps: decodeCheckoutConversationTurnSteps({
        steps: builder.steps.slice(request.after, end),
        ...(builder.steps.length > end ? { nextCursor: end } : {}),
        truncated: builder.stepsTruncated,
      }),
    };
  }

  conversationWindow(input: ReadCheckoutConversationWindowInput): CheckoutConversationWindowRead {
    let threadId: ThreadId;
    let request: CheckoutConversationWindowRequest;
    try {
      threadId = decodeThreadId(input.threadId);
      request = decodeCodeConversationWindowRequest({
        limit: input.limit,
        ...(input.before === undefined ? {} : { before: input.before }),
        ...(input.through === undefined ? {} : { through: input.through }),
      });
    } catch {
      throw new CodeOperationEventStoreError("invalid", "Conversation request is invalid.");
    }
    const decode = this.#boundedDecode(threadId);

    const rewound = this.#rewoundTurns(threadId);
    const anchorId = request.before ?? request.through;
    let below: number | undefined;
    let anchorSequence: number | undefined;
    if (anchorId !== undefined) {
      const anchor = this.#journal.firstAggregateEvent({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        aggregateId: String(anchorId),
        kind: "conversation-turn-started",
      });
      const frame = anchor === undefined ? undefined : decode(anchor);
      if (
        anchor === undefined ||
        frame?.event.kind !== "conversation-turn-started" ||
        rewound(anchor.globalSequence)
      ) {
        return { status: "anchor-not-found" };
      }
      anchorSequence = anchor.globalSequence;
      below = request.before !== undefined ? anchorSequence : anchorSequence + 1;
    }

    // Newest first, one more than the page so the read knows whether the
    // thread holds a turn before it.
    const starts: Array<{
      readonly envelope: EventEnvelope;
      readonly builder: CheckoutConversationBuilder;
    }> = [];
    let cursor = below;
    for (;;) {
      const wanted = request.limit + 1 - starts.length;
      if (wanted <= 0) break;
      const batch = this.#journal.latestThreadEvents({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        kind: "conversation-turn-started",
        limit: wanted,
        ...(cursor === undefined ? {} : { beforeSequence: cursor }),
      });
      for (const envelope of batch) {
        cursor = envelope.globalSequence;
        if (rewound(envelope.globalSequence)) continue;
        const frame = decode(envelope);
        if (frame?.event.kind !== "conversation-turn-started") continue;
        starts.push({
          envelope,
          builder: startTurn(envelope.globalSequence, { ...frame, event: frame.event }),
        });
      }
      if (batch.length < wanted) break;
    }

    // A page stops short of its limit rather than pass the byte budget, but
    // always holds the newest turn it reached.
    const turns: Array<CheckoutConversationTurn> = [];
    let bytes = 0;
    let included = 0;
    const steered = starts.length === 0 ? [] : readAgentResultsSteered(this.#journal, threadId);
    const messages = starts.length === 0 ? [] : readThreadMessagesSteered(this.#journal, threadId);
    const questions =
      starts.length === 0 ? [] : readHelperQuestionsSteered(this.#journal, threadId);
    for (const { envelope, builder } of starts.slice(0, request.limit)) {
      this.#foldTurn(envelope, builder, decode);
      const turn = withSteeredResults(finishTurn(builder), steered, messages, questions);
      const size = Buffer.byteLength(JSON.stringify(turn), "utf8");
      if (included > 0 && bytes + size > CHECKOUT_CONVERSATION_WINDOW_BYTES) break;
      bytes += size;
      included += 1;
      turns.unshift(turn);
    }
    const hasEarlier = starts.length > included;
    const firstStart = starts[included - 1]?.envelope.globalSequence;

    let hasLater = false;
    if (request.before !== undefined) hasLater = true;
    else if (anchorSequence !== undefined) {
      // Only a turn the thread still shows counts as later.
      const newer = this.#journal.latestThreadEvents({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        kind: "conversation-turn-started",
        limit: MAX_REWIND_RESULTS_PER_READ,
      });
      hasLater = newer.some(
        (envelope) => envelope.globalSequence > anchorSequence && !rewound(envelope.globalSequence),
      );
    }

    const earlierUsage =
      hasEarlier && firstStart !== undefined
        ? this.#earlierUsage(threadId, firstStart, decode)
        : undefined;

    let limits: ReadonlyArray<CodeProviderLimit> = [];
    let restoreUndo: CheckoutConversationPage["restoreUndo"];
    if (anchorId === undefined) {
      // As on the forward page, the thread's selection decides whose limits
      // are current; without it, the newest turn's provider.
      const current = String(input.providerInstanceId ?? turns.at(-1)?.providerInstanceId ?? "");
      limits = this.#currentLimits(threadId, current, starts, decode);
      restoreUndo = this.#newestRestoreUndo(threadId, decode, input.checkoutId);
    }

    return {
      status: "ok",
      window: decodeCodeConversationWindow({
        version: 1,
        threadId,
        turns,
        hasEarlier,
        hasLater,
        ...(earlierUsage === undefined ? {} : { earlierUsage }),
        ...(limits.length === 0 ? {} : { limits: limits.slice(0, 8) }),
        ...(restoreUndo === undefined ? {} : { restoreUndo }),
        ...(anchorId === undefined && this.#rewoundAfterSession(threadId)
          ? { rewoundAfterSession: true }
          : {}),
      }),
    };
  }

  /**
   * Fold a turn's own frames after its start, read through its operation's
   * index. A second start in the same operation ends the turn, because the
   * forward page gives every later frame to that newer start.
   */
  #foldTurn(
    start: EventEnvelope,
    builder: CheckoutConversationBuilder,
    decode: (envelope: EventEnvelope) => typeof CodeOperationEventFrame.Type | undefined,
  ): void {
    let afterVersion = start.aggregateVersion;
    for (;;) {
      const batch = this.#journal.replayAggregate({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        aggregateId: start.aggregateId,
        afterVersion,
        limit: JOURNAL_REPLAY_BATCH_SIZE,
      });
      for (const envelope of batch) {
        afterVersion = envelope.aggregateVersion;
        const frame = decode(envelope);
        if (frame === undefined) continue;
        if (frame.event.kind === "conversation-turn-started") return;
        // Limits are thread state the newest page reads on its own.
        foldTurnFrame(builder, frame, envelope.actor);
      }
      if (batch.length < JOURNAL_REPLAY_BATCH_SIZE) return;
    }
  }

  /**
   * The usage of every turn that started before `firstStart`, folded as the
   * client totals it: each turn's last report once, in the order the turns
   * started.
   */
  #earlierUsage(
    threadId: ThreadId,
    firstStart: number,
    decode: (envelope: EventEnvelope) => typeof CodeOperationEventFrame.Type | undefined,
  ): CheckoutConversationUsageTotals | undefined {
    const usages: Array<CheckoutConversationTurnUsage> = [];
    let afterAnchorSequence = 0;
    for (;;) {
      // In turn order, so the window figures are the newest older turn's
      // even when its report landed before an older turn's last one.
      const batch = this.#journal.latestThreadEventPerAggregate({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        kind: "usage",
        anchorKind: "conversation-turn-started",
        anchorBeforeSequence: firstStart,
        afterAnchorSequence,
        limit: JOURNAL_REPLAY_BATCH_SIZE,
      });
      for (const { anchorSequence, event } of batch) {
        afterAnchorSequence = anchorSequence;
        const frame = decode(event);
        if (frame?.event.kind !== "usage") continue;
        usages.push(turnUsage(frame.event));
      }
      if (batch.length < JOURNAL_REPLAY_BATCH_SIZE) break;
    }
    return foldCheckoutTurnUsage(undefined, usages);
  }

  /**
   * The newest report per usage window from the thread's newest limit
   * reports, kept only where the turn that reported it ran on the current
   * provider, in the order the windows were first reported. A turn the page
   * already folded names its provider; any other is read from its start.
   */
  #currentLimits(
    threadId: ThreadId,
    currentProviderInstanceId: string,
    starts: ReadonlyArray<{ readonly builder: CheckoutConversationBuilder }>,
    decode: (envelope: EventEnvelope) => typeof CodeOperationEventFrame.Type | undefined,
  ): ReadonlyArray<CodeProviderLimit> {
    const providerOf = new Map<string, string>(
      starts.map(({ builder }) => [
        String(builder.operationId),
        String(builder.providerInstanceId),
      ]),
    );
    const reports = this.#journal
      .latestThreadEvents({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        kind: "provider-limit",
        limit: MAX_WINDOW_LIMIT_REPORTS,
      })
      .toReversed();
    const limits = new Map<string, CodeProviderLimit>();
    for (const envelope of reports) {
      const frame = decode(envelope);
      if (frame?.event.kind !== "provider-limit") continue;
      const operation = String(frame.operationId);
      let provider = providerOf.get(operation);
      if (provider === undefined) {
        const start = this.#journal.firstAggregateEvent({
          aggregateType: THREAD_PROTOCOL.checkoutOperation,
          aggregateId: operation,
          kind: "conversation-turn-started",
        });
        const started = start === undefined ? undefined : decode(start);
        // A report from an operation that never started a turn of this
        // thread belongs to no turn, and the forward page never shows it.
        provider =
          started?.event.kind === "conversation-turn-started" &&
          start !== undefined &&
          start.globalSequence < envelope.globalSequence
            ? String(started.event.providerInstanceId)
            : "";
        providerOf.set(operation, provider);
      }
      if (provider !== currentProviderInstanceId || provider === "") continue;
      limits.set(frame.event.window, {
        window: frame.event.window,
        status: frame.event.status,
        ...(frame.event.utilization === undefined ? {} : { utilization: frame.event.utilization }),
        ...(frame.event.resetsAt === undefined ? {} : { resetsAt: frame.event.resetsAt }),
      });
    }
    return [...limits.values()];
  }

  /**
   * The way back from the thread's newest restore that ran. A rejected
   * restore never touched the checkout, so the read walks past it to the one
   * before; a restore that ran and carried no way back retracts the offer.
   * Only restore results are read, so a thread full of commits and pushes and
   * no restore costs an index walk, not a decode of each of them. Given the
   * thread's checkout, a restore that ran elsewhere offers nothing, as on the
   * forward page.
   */
  #newestRestoreUndo(
    threadId: ThreadId,
    decode: (envelope: EventEnvelope) => typeof CodeOperationEventFrame.Type | undefined,
    checkoutId: CodeCheckoutId | undefined,
  ): CheckoutConversationPage["restoreUndo"] {
    let beforeSequence: number | undefined;
    for (;;) {
      const batch = this.#journal.latestThreadResults({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        resultKind: "git-mutation-state",
        mutation: "restore-checkpoint",
        limit: MAX_RESTORE_RESULTS_PER_READ,
        ...(beforeSequence === undefined ? {} : { beforeSequence }),
      });
      for (const envelope of batch) {
        beforeSequence = envelope.globalSequence;
        const frame = decode(envelope);
        if (
          frame?.event.kind === "operation-result" &&
          frame.event.result.kind === "git-mutation-state" &&
          frame.event.result.mutation === "restore-checkpoint" &&
          frame.event.result.state !== "rejected"
        ) {
          const restore = frame.event.result;
          if (checkoutId === undefined) return restore.undo;
          const onlyRanOn =
            restore.checkoutId === undefined &&
            threadOnlyRanOn(this.#turnCheckouts(threadId, decode), checkoutId);
          return restorePointBelongsTo(restore, checkoutId, onlyRanOn) ? restore.undo : undefined;
        }
      }
      if (batch.length < MAX_RESTORE_RESULTS_PER_READ) return undefined;
    }
  }

  /**
   * Whether the thread recorded `checkpoint` on `checkoutId`: as the checkout
   * stood before one of its turns there, or as one of its restores that ran
   * there replaced it. This is what an in-place restore may write back; a point
   * from another checkout is refused before anything is touched. Rewound turns
   * count, since their checkpoints are still where they ran.
   */
  restorePointRecorded(
    threadId: ThreadId,
    checkoutId: CodeCheckoutId,
    checkpoint: CodeCheckpoint,
  ): boolean {
    const decode = this.#boundedDecode(threadId);
    const points: Array<RecordedRestorePoint> = [];
    const turnCheckouts: Array<CodeCheckoutId | undefined> = [];
    let beforeSequence: number | undefined;
    for (;;) {
      const batch = this.#journal.latestThreadEvents({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        kind: "conversation-turn-started",
        limit: JOURNAL_REPLAY_BATCH_SIZE,
        ...(beforeSequence === undefined ? {} : { beforeSequence }),
      });
      for (const envelope of batch) {
        beforeSequence = envelope.globalSequence;
        const frame = decode(envelope);
        if (frame?.event.kind !== "conversation-turn-started") continue;
        const turn = frame.event;
        turnCheckouts.push(turn.checkoutId);
        if (turn.checkpoint !== undefined)
          points.push({
            checkpoint: turn.checkpoint,
            ...(turn.checkoutId === undefined ? {} : { checkoutId: turn.checkoutId }),
          });
      }
      if (batch.length < JOURNAL_REPLAY_BATCH_SIZE) break;
    }
    beforeSequence = undefined;
    for (;;) {
      const batch = this.#journal.latestThreadResults({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        resultKind: "git-mutation-state",
        mutation: "restore-checkpoint",
        limit: JOURNAL_REPLAY_BATCH_SIZE,
        ...(beforeSequence === undefined ? {} : { beforeSequence }),
      });
      for (const envelope of batch) {
        beforeSequence = envelope.globalSequence;
        const frame = decode(envelope);
        if (
          frame?.event.kind !== "operation-result" ||
          frame.event.result.kind !== "git-mutation-state" ||
          frame.event.result.mutation !== "restore-checkpoint" ||
          frame.event.result.state === "rejected" ||
          frame.event.result.undo === undefined
        )
          continue;
        const { checkoutId: ranOn, undo } = frame.event.result;
        points.push({ checkpoint: undo, ...(ranOn === undefined ? {} : { checkoutId: ranOn }) });
      }
      if (batch.length < JOURNAL_REPLAY_BATCH_SIZE) break;
    }
    const onlyRanOn = threadOnlyRanOn(turnCheckouts, checkoutId);
    return points.some(
      (point) =>
        sameCheckpoint(point.checkpoint, checkpoint) &&
        restorePointBelongsTo(point, checkoutId, onlyRanOn),
    );
  }

  /** A decoder of the thread's own frames that refuses past the scan bound. */
  #boundedDecode(
    threadId: ThreadId,
  ): (envelope: EventEnvelope) => typeof CodeOperationEventFrame.Type | undefined {
    let decoded = 0;
    return (envelope) => {
      decoded += 1;
      if (decoded > MAX_STREAM_SCAN_EVENTS) {
        throw new CodeOperationEventStoreError(
          "invalid",
          "Conversation exceeds the bounded replay window.",
        );
      }
      return ownFrame(envelope, threadId);
    };
  }

  /** Where each of the thread's turns ran, rewound ones included, newest first. */
  #turnCheckouts(
    threadId: ThreadId,
    decode: (envelope: EventEnvelope) => typeof CodeOperationEventFrame.Type | undefined,
  ): ReadonlyArray<CodeCheckoutId | undefined> {
    const checkouts: Array<CodeCheckoutId | undefined> = [];
    let beforeSequence: number | undefined;
    for (;;) {
      const batch = this.#journal.latestThreadEvents({
        aggregateType: THREAD_PROTOCOL.checkoutOperation,
        threadId: String(threadId),
        kind: "conversation-turn-started",
        limit: JOURNAL_REPLAY_BATCH_SIZE,
        ...(beforeSequence === undefined ? {} : { beforeSequence }),
      });
      for (const envelope of batch) {
        beforeSequence = envelope.globalSequence;
        const frame = decode(envelope);
        if (frame?.event.kind === "conversation-turn-started")
          checkouts.push(frame.event.checkoutId);
      }
      if (batch.length < JOURNAL_REPLAY_BATCH_SIZE) return checkouts;
    }
  }
}

/** Who can have pressed Stop: a person at this host, or at a device of theirs. */
const PERSON_ACTORS: ReadonlySet<EventEnvelope["actor"]["kind"]> = new Set([
  "local-user",
  "remote-device",
  "owner-unlock",
]);

/** A usage window a turn reported, under the provider the turn ran on. */
interface TurnProviderLimit {
  readonly providerInstanceId: string;
  readonly limit: CodeProviderLimit;
}

/**
 * Fold one of a turn's own frames, after its start, into the turn. The
 * forward page and the window both fold through here, which is what keeps a
 * turn the same whichever read returns it. A usage-window report is account
 * state rather than turn state, so it is handed back to the caller instead.
 */
function foldTurnFrame(
  builder: CheckoutConversationBuilder,
  frame: typeof CodeOperationEventFrame.Type,
  actor: EventEnvelope["actor"],
): TurnProviderLimit | undefined {
  builder.updatedAt = frame.occurredAt;
  if (frame.event.kind === "provider-content" && frame.event.channel === "message") {
    if (builder.assistant.length < MAX_CHECKOUT_CONVERSATION_ASSISTANT_PARTS) {
      builder.assistant.push(frame.event.content);
      builder.replyBytes += frame.event.content.byteLength;
    } else {
      // A reply cut here would otherwise read as whole.
      builder.assistantTruncated = true;
    }
  } else if (frame.event.kind === "provider-content") {
    appendStep(builder, { kind: "reasoning", content: frame.event.content });
  } else if (frame.event.kind === "tool-activity") {
    // One row per tool call: a later state for the same call replaces the
    // earlier one instead of adding a step, exactly as the live
    // transcript folds it.
    const toolCallId = String(frame.event.toolCallId);
    const existing = builder.steps.findIndex(
      (step) => step.kind === "tool" && String(step.toolCallId) === toolCallId,
    );
    const previous = existing === -1 ? undefined : builder.steps[existing];
    // A duplicate terminal frame carries no timing of its own: the first
    // bounded measurement the call recorded stands rather than being
    // cleared by a restatement that cannot measure it.
    const timing = frame.event.timing ?? (previous?.kind === "tool" ? previous.timing : undefined);
    // The host's completion carries the preview receipt; a runtime that then
    // restates the same call (Claude Code's tool result) carries none, and
    // replacing the step dropped the miniature from a reopened thread.
    const canvasPreview =
      frame.event.canvasPreview ?? (previous?.kind === "tool" ? previous.canvasPreview : undefined);
    const connectorApp =
      frame.event.connectorApp ?? (previous?.kind === "tool" ? previous.connectorApp : undefined);
    const sentMessages =
      frame.event.sentMessages ?? (previous?.kind === "tool" ? previous.sentMessages : undefined);
    // Only the start names what the call was asked to do; its progress and
    // completion keep it, so a reopened thread's approval can still show it.
    const argument =
      frame.event.argument ?? (previous?.kind === "tool" ? previous.argument : undefined);
    const step = {
      kind: "tool" as const,
      toolCallId: frame.event.toolCallId,
      toolName: frame.event.toolName,
      state: frame.event.state,
      ...(frame.event.summary === undefined ? {} : { summary: frame.event.summary }),
      ...(argument === undefined ? {} : { argument }),
      ...(frame.event.published === undefined ? {} : { published: frame.event.published }),
      ...(frame.event.outsideContent === undefined
        ? {}
        : { outsideContent: frame.event.outsideContent }),
      ...(frame.event.routine === undefined ? {} : { routine: frame.event.routine }),
      ...(sentMessages === undefined ? {} : { sentMessages }),
      ...(canvasPreview === undefined ? {} : { canvasPreview }),
      ...(connectorApp === undefined ? {} : { connectorApp }),
      ...(timing === undefined ? {} : { timing }),
      // The call keeps the place it began at, however late it ends.
      ...(previous?.kind === "tool"
        ? previous.replyBytes === undefined
          ? {}
          : { replyBytes: previous.replyBytes }
        : placeInReply(builder)),
    };
    if (existing === -1) appendStep(builder, step);
    else builder.steps[existing] = step;
  } else if (frame.event.kind === "reasoning-time") {
    // The frame carries the latest cumulative total, so replay assigns it
    // rather than adding: re-reading the stream can never double-count.
    builder.reasoningMs = frame.event.reasoningMs;
  } else if (frame.event.kind === "approval-reviewed") {
    appendStep(builder, {
      kind: "review",
      summary: frame.event.summary,
      decision: frame.event.decision,
      ...placeInReply(builder),
    });
  } else if (frame.event.kind === "usage") {
    // A provider may report usage more than once in a turn; the last
    // report is the turn's own figure, not a running sum to add to.
    builder.usage = turnUsage(frame.event);
  } else if (frame.event.kind === "provider-limit") {
    return {
      providerInstanceId: String(builder.providerInstanceId),
      limit: {
        window: frame.event.window,
        status: frame.event.status,
        ...(frame.event.utilization === undefined ? {} : { utilization: frame.event.utilization }),
        ...(frame.event.resetsAt === undefined ? {} : { resetsAt: frame.event.resetsAt }),
      },
    };
  } else if (frame.event.kind === "context-handoff-attached") {
    builder.handoff = conversationHandoff(frame.event);
  } else if (frame.event.kind === "provider-session-ready") {
    if (frame.event.strictKept === undefined) delete builder.strictKept;
    else builder.strictKept = frame.event.strictKept;
  } else if (frame.event.kind === "turn-loop-noticed" || frame.event.kind === "turn-loop-stopped") {
    builder.loopNotice = {
      kind: frame.event.kind,
      toolName: frame.event.toolName,
      count: frame.event.count,
      occurredAt: frame.occurredAt,
    };
  } else if (frame.event.kind === "turn-stall-noticed") {
    builder.stallNotice = {
      kind: "turn-stall-noticed",
      idleMs: frame.event.idleMs,
      occurredAt: frame.occurredAt,
    };
  } else if (frame.event.kind === "fork-context-delivered") {
    const { kind: _kind, mergeOperationId: _merge, ...mergeBack } = frame.event;
    if (builder.forkMergeBacks.length < MAX_CODE_FORK_MERGE_BACKS_PER_TURN)
      builder.forkMergeBacks.push(mergeBack);
  } else if (frame.event.kind === "conversation-turn-changed-files") {
    builder.changedFiles = frame.event.changedFiles;
  } else if (frame.event.kind === "conversation-turn-review-preview") {
    const previous = builder.reviewPreview?.capture;
    const capture = frame.event.preview.capture ?? previous;
    builder.reviewPreview = {
      ...frame.event.preview,
      ...(capture === undefined ? {} : { capture }),
    };
  } else if (frame.event.kind === "conversation-turn-stop-requested") {
    // An agent's Stop, or the host's for it, is not the person's.
    if (PERSON_ACTORS.has(actor.kind)) builder.stopRequested = true;
  } else if (frame.event.kind === "operation-state") {
    builder.status = conversationStatus(frame.event.state);
    if (frame.event.failure !== undefined) builder.failure = frame.event.failure;
  } else if (frame.event.kind === "operation-result") {
    if (frame.event.result.kind === "provider-turn-state") {
      builder.status = conversationStatus(frame.event.result.state);
      // A turn the provider stopped at a usage limit waits with the limit on
      // this result; no operation-state frame carries it, so a reader of the
      // conversation alone (the phone) could not tell the turn may resume.
      if (frame.event.result.failure !== undefined) builder.failure = frame.event.result.failure;
    } else if (frame.event.result.kind === "operation-failed") {
      builder.status = "failed";
      builder.failure = frame.event.result.failure;
    }
  }
  return undefined;
}

/** A usage report as the turn's own figure. */
function turnUsage(
  event: Extract<CodeOperationEvent, { readonly kind: "usage" }>,
): CheckoutConversationTurnUsage {
  return {
    inputTokens: event.inputTokens,
    outputTokens: event.outputTokens,
    ...(event.costUsd === undefined ? {} : { costUsd: event.costUsd }),
    ...(event.cacheReadInputTokens === undefined
      ? {}
      : { cacheReadInputTokens: event.cacheReadInputTokens }),
    ...(event.cacheWriteInputTokens === undefined
      ? {}
      : { cacheWriteInputTokens: event.cacheWriteInputTokens }),
    ...(event.contextWindow === undefined ? {} : { contextWindow: event.contextWindow }),
    ...(event.contextTokens === undefined ? {} : { contextTokens: event.contextTokens }),
    ...(event.autoCompactThreshold === undefined
      ? {}
      : { autoCompactThreshold: event.autoCompactThreshold }),
    ...(event.contextBreakdown === undefined ? {} : { contextBreakdown: event.contextBreakdown }),
  };
}

/** A turn's builder from its start frame, before any of its later frames. */
function startTurn(
  startSequence: number,
  frame: typeof CodeOperationEventFrame.Type & {
    readonly event: Extract<CodeOperationEvent, { readonly kind: "conversation-turn-started" }>;
  },
): CheckoutConversationBuilder {
  return {
    startCursor: startSequence,
    operationId: frame.operationId,
    providerInstanceId: frame.event.providerInstanceId,
    modelId: frame.event.modelId,
    sessionId: frame.event.sessionId,
    prompt: frame.event.prompt,
    ...(frame.event.checkoutId === undefined ? {} : { checkoutId: frame.event.checkoutId }),
    ...(frame.event.reviewFindingReferences === undefined
      ? {}
      : { reviewFindingReferences: frame.event.reviewFindingReferences }),
    ...(frame.event.threadMentionIds === undefined
      ? {}
      : { threadMentionIds: frame.event.threadMentionIds }),
    ...(frame.event.trackerMentions === undefined
      ? {}
      : { trackerMentions: frame.event.trackerMentions }),
    ...(frame.event.checkpoint === undefined ? {} : { checkpoint: frame.event.checkpoint }),
    ...(frame.event.executionPolicy === undefined
      ? {}
      : { executionPolicy: frame.event.executionPolicy }),
    ...(frame.event.delivery === undefined ? {} : { delivery: frame.event.delivery }),
    ...(frame.event.sender === undefined ? {} : { sender: frame.event.sender }),
    // Who described each image is shown; the words stay in the content store.
    ...(frame.event.describedImages === undefined
      ? {}
      : {
          describedImages: frame.event.describedImages.map((image) => ({
            attachmentId: String(image.attachmentId),
            name: image.name,
            describedBy: image.describedBy,
          })),
        }),
    assistant: [],
    forkMergeBacks: [],
    replyBytes: 0,
    steps: [],
    stepsTruncated: false,
    status: "incomplete",
    startedAt: frame.occurredAt,
    updatedAt: frame.occurredAt,
  };
}

/**
 * The turn with the children's results, their questions, and the person's
 * messages the runtime took into it while it ran. Those records are journaled apart from the turn's
 * own operation, so its writers never contend with them, and are read beside
 * the turn.
 */
function withSteeredResults(
  turn: CheckoutConversationTurn,
  records: ReadonlyArray<AgentResultSteered>,
  messages: ReadonlyArray<ThreadMessageSteered>,
  questions: ReadonlyArray<HelperQuestionSteered>,
): CheckoutConversationTurn {
  const steeredResults = agentResultsSteeredInto(records, String(turn.operationId));
  const steeredQuestions = helperQuestionsSteeredInto(questions, String(turn.operationId));
  const steeredMessages = threadMessagesSteeredInto(
    messages.filter((record) => record.mode === THREAD_ROUTE.checkout),
    String(turn.operationId),
  );
  if (steeredResults.length === 0 && steeredMessages.length === 0 && steeredQuestions.length === 0)
    return turn;
  return {
    ...turn,
    ...(steeredResults.length === 0 ? {} : { steeredResults }),
    ...(steeredQuestions.length === 0 ? {} : { steeredQuestions }),
    ...(steeredMessages.length === 0 ? {} : { steeredMessages }),
  };
}

/** The turn as a page or a window carries it. */
function finishTurn({
  startCursor: _startCursor,
  steps,
  stepsTruncated,
  stepLimit: _stepLimit,
  replyBytes: _replyBytes,
  forkMergeBacks,
  ...turn
}: CheckoutConversationBuilder): CheckoutConversationTurn {
  return {
    ...turn,
    ...(forkMergeBacks.length === 0 ? {} : { forkMergeBacks }),
    ...(steps.length === 0 ? {} : { steps }),
    ...(stepsTruncated ? { stepsTruncated: true } : {}),
  };
}

/**
 * The Code operation frame a journal row holds, when it is one this thread's
 * reads may fold: a known record whose frame names the row's own operation
 * and version and this thread. Any other row is left out, as the forward page
 * has always left it out.
 */
function ownFrame(
  envelope: EventEnvelope,
  threadId: ThreadId,
): typeof CodeOperationEventFrame.Type | undefined {
  if (envelope.eventName !== CODE_OPERATION_EVENT_RECORDED || envelope.eventVersion !== 1) {
    return undefined;
  }
  let frame: typeof CodeOperationEventFrame.Type;
  try {
    frame = decodeCodeOperationEventFrame(envelope.payload);
  } catch {
    return undefined;
  }
  if (
    String(frame.operationId) !== String(envelope.aggregateId) ||
    frame.cursor !== envelope.aggregateVersion ||
    frame.threadId !== threadId
  ) {
    return undefined;
  }
  return frame;
}

/** The part of a journaled handoff the conversation page shows; the text stays in the content store. */
function conversationHandoff(
  event: Extract<CodeOperationEvent, { readonly kind: "context-handoff-attached" }>,
): CheckoutConversationTurnHandoff {
  switch (event.reason) {
    case "provider-switch":
    case "rewind":
      return {
        reason: event.reason,
        previousProviderInstanceId: event.previousProviderInstanceId,
        previousModelId: event.previousModelId,
        messages: event.messages,
        omissions: event.omissions,
        ...(event.inputReceipt === undefined ? {} : { inputReceipt: event.inputReceipt }),
        externalContentIngested: event.externalContentIngested,
        ...(event.inherited === undefined ? {} : { inherited: event.inherited }),
        ...(event.handoverSummary === undefined ? {} : { handoverSummary: event.handoverSummary }),
        ...(event.accountMoveTextCause === undefined
          ? {}
          : { accountMoveTextCause: event.accountMoveTextCause }),
      };
    case "fork":
      return {
        reason: event.reason,
        forkedFrom: event.forkedFrom,
        messages: event.messages,
        omissions: event.omissions,
        ...(event.inputReceipt === undefined ? {} : { inputReceipt: event.inputReceipt }),
        externalContentIngested: event.externalContentIngested,
      };
    case "fork-native-session":
      return { reason: event.reason, forkedFrom: event.forkedFrom };
    case "rewind-native-session":
      return {
        reason: event.reason,
        previousSessionId: event.previousSessionId,
        throughOperationId: event.throughOperationId,
      };
    case "account-move-native-session":
      return {
        reason: event.reason,
        previousProviderInstanceId: event.previousProviderInstanceId,
        previousModelId: event.previousModelId,
        previousSessionId: event.previousSessionId,
      };
  }
}

type CheckoutConversationBuilder = {
  startCursor: number;
  operationId: CheckoutConversationTurn["operationId"];
  providerInstanceId: CheckoutConversationTurn["providerInstanceId"];
  modelId: CheckoutConversationTurn["modelId"];
  sessionId: CheckoutConversationTurn["sessionId"];
  prompt: CheckoutConversationTurn["prompt"];
  checkoutId?: CheckoutConversationTurn["checkoutId"];
  reviewFindingReferences?: CheckoutConversationTurn["reviewFindingReferences"];
  threadMentionIds?: CheckoutConversationTurn["threadMentionIds"];
  trackerMentions?: CheckoutConversationTurn["trackerMentions"];
  checkpoint?: CheckoutConversationTurn["checkpoint"];
  executionPolicy?: CheckoutConversationTurn["executionPolicy"];
  describedImages?: CheckoutConversationTurn["describedImages"];
  usage?: CheckoutConversationTurn["usage"];
  handoff?: CheckoutConversationTurn["handoff"];
  strictKept?: CheckoutConversationTurn["strictKept"];
  loopNotice?: CheckoutConversationTurn["loopNotice"];
  stallNotice?: CheckoutConversationTurn["stallNotice"];
  forkMergeBacks: Array<CodeForkMergeBack>;
  assistant: Array<CheckoutConversationTurn["assistant"][number]>;
  /** The size of the reply folded so far, which each new step is placed by. */
  replyBytes: number;
  steps: Array<CheckoutConversationStep>;
  stepsTruncated: boolean;
  assistantTruncated?: true;
  /** Steps this fold keeps; absent keeps the conversation page's summary of 64. */
  stepLimit?: number;
  reasoningMs?: number;
  status: CheckoutConversationTurn["status"];
  stopRequested?: true;
  failure?: CheckoutConversationTurn["failure"];
  changedFiles?: CheckoutConversationTurn["changedFiles"];
  reviewPreview?: CheckoutConversationTurn["reviewPreview"];
  delivery?: CheckoutConversationTurn["delivery"];
  sender?: CheckoutConversationTurn["sender"];
  startedAt: CheckoutConversationTurn["startedAt"];
  updatedAt: CheckoutConversationTurn["updatedAt"];
};

/** Where a step that begins now stands in the reply; nothing while none is written. */
function placeInReply(builder: CheckoutConversationBuilder): { readonly replyBytes?: number } {
  return builder.replyBytes === 0 ? {} : { replyBytes: builder.replyBytes };
}

function appendStep(builder: CheckoutConversationBuilder, step: CheckoutConversationStep): void {
  if (builder.steps.length >= (builder.stepLimit ?? MAX_CHECKOUT_CONVERSATION_TURN_STEPS)) {
    builder.stepsTruncated = true;
    return;
  }
  builder.steps.push(step);
}

function conversationStatus(
  state: "running" | "waiting" | "completed" | "interrupted" | "failed",
): CheckoutConversationTurn["status"] {
  return state === "running" ? "incomplete" : state;
}

function sameFrame(left: unknown, right: typeof CodeOperationEventFrame.Type): boolean {
  try {
    return JSON.stringify(decodeCodeOperationEventFrame(left)) === JSON.stringify(right);
  } catch {
    return false;
  }
}

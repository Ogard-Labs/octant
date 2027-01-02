import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import {
  decodeProviderFailure,
  decodeProviderSessionId,
  FOLLOW_UP_BLOCK_LANGUAGE,
  MAX_FOLLOW_UP_NEXT_MESSAGE_LENGTH,
  NativeHarnessTodoWriteArguments,
  OUTSIDE_CONTENT_RESULT_MAX_CHARACTERS,
  WEB_SEARCH_TOOL_DEFINITION,
  type CorrelationId,
  type NativeHarnessTranscriptToolCall,
  type NativeHarnessTranscriptToolResult,
  type ThreadRoute,
  type ProviderContextBlock,
  type ProviderDriverKind,
  type ProviderFailure,
  type ProviderInstanceId,
  type ProviderModelId,
  type ProviderModelPrice,
  type ProviderResumeCursor,
  type ProviderRuntimeEvent,
  type ProviderSessionId,
  type ProviderToolAnswer,
  type ProviderToolDefinition,
  type ProviderTurnInput,
  type UtcTimestamp,
} from "@octant/contracts";
import type {
  ProviderCompactionPoint,
  ProviderConnection,
  ProviderSessionCompaction,
} from "@octant/provider-sdk/driver";
import { withheldHarnessTools } from "@octant/domain";
import { preparesInBackground } from "@octant/domain/context-compaction";
import { estimateTurnCostUsd } from "@octant/domain/turn-metrics-display";
import {
  renderProviderContextSections,
  renderProviderTurnPrompt,
} from "@octant/provider-sdk/thread-conformance";
import { Effect, Option, PubSub, Schema, Stream, type Scope } from "effect";
import { PREDICT_NEXT_MESSAGE } from "../followUps/nativePromptPrediction";
import { isContextOverflowFailure } from "../providers/contextOverflowRefusal";
import { isEndpointRetriesExhausted } from "../providers/endpointRetry";
import type { ObservedRateLimitBucket } from "../providers/rateLimitHeaders";
import { nativeHarnessToolGuide } from "./nativeHarnessInstructions";
import {
  MemoryNativeHarnessTranscriptStore,
  type NativeHarnessTranscript,
  type NativeHarnessTranscriptCompaction,
  type NativeHarnessTranscriptStore,
} from "./nativeHarnessTranscriptStore";
import { isRepositoryInstructionText } from "./repositoryInstructionFiles";
import type {
  NativeHarnessLeadFallback,
  NativeHarnessLeadFallbackOutcome,
  NativeHarnessLeadTarget,
  NativeHarnessMessage,
  NativeHarnessProviderSearchDecisions,
  NativeHarnessRequest,
  NativeHarnessResponse,
  NativeHarnessSendContext,
  NativeHarnessStreamEvent,
  NativeHarnessTransport,
  NativeHarnessTransportSession,
  NativeHarnessUsage,
} from "./nativeHarnessTransport";
import { addNativeHarnessUsage } from "./nativeHarnessTransport";
import { toolEffectClass } from "../toolEffects/toolEffectClass";

/** The provider's own search as its runtime events name it; a plain name the outside-content record keeps. */
const PROVIDER_WEB_SEARCH_TOOL_NAME = "web_search";

const OMITTED_RESULT_JSON = JSON.stringify({
  omitted: true,
  note: "An older tool result was removed to fit the context window. Call the tool again if you still need it.",
});
const NOT_RUN_RESULT_JSON = JSON.stringify({
  notRun: true,
  note: "This call was not run: the turn stopped after repeated malformed tool calls.",
});
const OMITTED_HISTORY_NOTE =
  "Earlier messages of this session were left out to fit the context window.";

/**
 * What still carries the work a summary or a cut took out of view. A Chat
 * session has no folder, so its lead is pointed at its task list only:
 * naming files on disk would send it after something it cannot reach.
 */
function workStillReflected(mode: ThreadRoute | undefined): string {
  return mode === THREAD_ROUTE.text || mode === undefined
    ? "Your task list still reflects that work."
    : "Your task list and the files on disk still reflect that work.";
}

/**
 * The note in front of a cut. It names message numbers only when the lead is
 * offered `journal-lookup` and every number it names is already journaled, so
 * the model is never handed a handle it cannot fetch. A text thread has no
 * folder, so its note does not point the lead at files it cannot reach.
 */
function omittedHistoryNote(
  mode: ThreadRoute | undefined,
  journaledBefore: number | undefined,
): string {
  const note = `${OMITTED_HISTORY_NOTE} ${workStillReflected(mode)}`;
  return journaledBefore === undefined || journaledBefore < 1
    ? note
    : `${note} Messages 0 to ${journaledBefore - 1} are kept in the journal: call journal-lookup with one of those numbers as from to re-read them.`;
}

/**
 * The compaction request asks for continuation material, not a reply: what a
 * later request needs to carry on the same work without the turns it replaces.
 * A Chat session has no folder, so its summary is asked for no files or
 * changes: naming them would send the lead after something it cannot reach.
 */
function compactionInstruction(mode: ThreadRoute): string {
  const preserve =
    mode === THREAD_ROUTE.text
      ? [
          "Summarize the conversation excerpts below so the conversation can",
          "continue without them. Preserve the request and goal, decisions, the",
          "facts and identifiers involved, what was answered, and what is still",
          "open.",
        ]
      : [
          `Summarize the ${mode === THREAD_ROUTE.checkout ? "coding" : "work"} session excerpts below so the session can continue`,
          "without them. Preserve the task and goal, decisions, the files and",
          "identifiers involved, what was changed, what was verified, and what is",
          "still open.",
        ];
  return [
    ...preserve,
    "Do not answer anything, do not add commentary, and do not",
    "invent detail that is not present.",
  ].join(" ");
}
/**
 * The lead keeps its task list only through `todo-write` calls in the
 * conversation, so a summary that replaced the latest call would leave it
 * without one. The list is carried verbatim after the summary rather than
 * trusting the model to restate it.
 */
const TASK_LIST_LEAD = "Your task list as you last wrote it with todo-write in those turns:";
/** How much of one message's text or one tool payload a compaction request carries. */
const COMPACTION_ITEM_CHARACTERS = 4_000;
/** At most one liveness event per interval while a mid-turn summary streams. */
const SUMMARY_LIVENESS_INTERVAL_MS = 5_000;

/**
 * How many steps in one turn may come back with a malformed tool call before
 * the turn is failed. Each such step costs a round trip; a model that keeps
 * asking for a tool that does not exist, reusing a call id, or sending
 * arguments that are not JSON would otherwise loop forever.
 */
const MAX_SELF_CORRECTION_ROUNDS = 3;
/**
 * Steps in a row that may ask for nothing but blocked tools. None of them
 * reaches the runner, so no one watching the turn would see it go in circles.
 */
const MAX_BLOCKED_TOOL_ROUNDS = 3;

export interface NativeHarnessConnectionOptions {
  readonly instanceId: ProviderInstanceId;
  /** The driver the session's resume cursor names, so only that driver resumes it. */
  readonly driverKind: ProviderDriverKind;
  readonly projectRoot: string;
  readonly mode: ThreadRoute;
  readonly transport: NativeHarnessTransport;
  readonly transcripts: NativeHarnessTranscriptStore;
  /** The endpoint's verdict on a turn's input; a failure refuses the turn before anything is recorded. */
  readonly admitTurn: (
    input: ProviderTurnInput,
    modelId: ProviderModelId,
  ) => ProviderFailure | undefined;
  /**
   * Where a turn continues when the lead's own model keeps failing. Without
   * it the turn simply fails once the endpoint's retries are spent.
   */
  readonly leadFallback?: NativeHarnessLeadFallback;
  /**
   * Whether a model the lead falls back to runs the provider's own search,
   * as its endpoint's origin says. The compatible endpoints send their own
   * search only on their own origin, so a fallback without one is offered
   * Octant's `web-search` instead. Absent, only the lead's own instance is
   * taken to run it.
   */
  readonly ownSearchOn?: (target: NativeHarnessLeadTarget) => boolean;
  /**
   * The running turn's provider-search grant as the host decides it now,
   * asked before each request: a level lowered or a thread marked mid-turn
   * withdraws the provider's own search for the rest of the turn. Absent, the
   * grant the turn was sent with stands.
   */
  readonly providerSearch?: NativeHarnessProviderSearchDecisions;
  /**
   * The model's window as the request-fitting rules settle on it, read when a
   * request is sent; undefined when nothing names one. It gives the lead its
   * window fill when no compaction point carries a window.
   */
  readonly contextWindow?: (modelId: ProviderModelId) => number | undefined;
  /**
   * The price a person typed for a model on its account, or undefined where
   * none is set and Octant's own list decides. It prices only what an endpoint
   * reported no cost for. Read once per model and turn, so a price changed
   * while a turn runs counts from the next one.
   */
  readonly modelPrice?: (target: NativeHarnessLeadTarget) => ProviderModelPrice | undefined;
  /**
   * Whether the person turned background compaction on, read at every step
   * boundary. Absent reads as off: a step that passes the compaction point
   * then summarizes earlier turns first, as before.
   */
  readonly backgroundCompaction?: (providerInstanceId: ProviderInstanceId) => boolean;
  /**
   * Which conversations' background summaries went unused since their latest
   * compaction. The driver keeps one for all its connections, since a session
   * stops at turn end; absent, each connection keeps its own.
   */
  readonly unusedBackgroundSummaries?: UnusedBackgroundSummaries;
  readonly onSessionCountChange?: (delta: 1 | -1) => void;
  readonly onReleased?: () => void;
  readonly clock: () => string;
  readonly correlationId: () => string;
}

/**
 * Remembers, past the session that wrote it, that a conversation's background
 * summary went unused since its latest compaction. An Octant Harness session
 * reports no background work, so the host stops it at turn end; a memory kept
 * in the session would let every short turn between 65% of the point and the
 * point pay for a summary it then throws away. In memory only: a restart
 * forgets it, which costs at most one more unused summary.
 */
export class UnusedBackgroundSummaries {
  /** Enough for every thread a host runs at once; the oldest is forgotten first. */
  static readonly #limit = 1_024;
  /** By conversation, the compaction it was latest at when one went unused. */
  readonly #since = new Map<string, string>();

  record(transcriptId: ProviderSessionId, compaction: string): void {
    const key = String(transcriptId);
    this.#since.delete(key);
    this.#since.set(key, compaction);
    if (this.#since.size > UnusedBackgroundSummaries.#limit) {
      const oldest = this.#since.keys().next();
      if (oldest.done !== true) this.#since.delete(oldest.value);
    }
  }

  /** Whether one went unused while `compaction` was the conversation's latest. */
  since(transcriptId: ProviderSessionId, compaction: string): boolean {
    return this.#since.get(String(transcriptId)) === compaction;
  }
}

/** Names the conversation's latest compaction, so a later one reads as different. */
function latestCompactionMark(compaction: NativeHarnessTranscriptCompaction | undefined): string {
  return compaction === undefined ? "none" : `${compaction.turns}:${compaction.afterTurns}`;
}

/**
 * A summary of earlier turns being written beside the running steps. It
 * records exactly what it covers, so a later step boundary can tell whether
 * those turns are unchanged before swapping it in.
 */
interface BackgroundSummary {
  readonly controller: AbortController;
  /** The conversation's latest compaction when it was asked for. */
  readonly compactionMark: string;
  /** How many of the visible turns it summarizes. */
  readonly turns: number;
  /** The earlier summary it builds on and the messages it replaces, as they were. */
  readonly covered: string;
  outcome:
    | {
        readonly kind: "written";
        readonly summary: string;
        readonly usage: NativeHarnessUsage | undefined;
        readonly retried: boolean;
      }
    | {
        readonly kind: "failed";
        readonly usage: NativeHarnessUsage | undefined;
        readonly retried: boolean;
      }
    | undefined;
}

interface PendingStep {
  readonly calls: ReadonlyArray<NativeHarnessTranscriptToolCall>;
  readonly answers: Map<string, ProviderToolAnswer>;
  /** Answers with transient files, journaled once the step knows whether they fit. */
  readonly unsettled: Set<string>;
}

/** A step's results as one message, in the order the model asked for them. */
function resultsMessage(pending: PendingStep): NativeHarnessMessage {
  return {
    role: "assistant",
    text: "",
    toolResults: pending.calls.flatMap((call) => {
      const answer = pending.answers.get(call.toolCallId);
      return answer === undefined
        ? []
        : [
            {
              toolCallId: answer.requestId,
              // Only the live lead receives file contents. The transcript, tool records and
              // restored sessions keep the ordinary result and its host-issued receipts.
              resultJson:
                call.toolName === "ask-user" && answer.questionFiles?.length
                  ? JSON.stringify({
                      ...(JSON.parse(answer.resultJson) as object),
                      files: answer.questionFiles,
                    })
                  : answer.resultJson,
              isError: answer.isError,
              ...(answer.images === undefined ? {} : { images: answer.images }),
            },
          ];
    }),
  };
}

/**
 * One built-in search as its reports have described it so far. Its research
 * and citations are journaled once, when the request that ran it settles:
 * `persistCitation` keeps every citation event as a new row, so a page first
 * cited by a later report, or first reported without a title, could not be
 * corrected after an earlier emission.
 */
interface ProviderSearchRecord {
  readonly toolCallId: string;
  query: string | undefined;
  /** The lines the Watcher has already read. */
  readonly watched: Set<string>;
  /** Each page by its address, with the first title any report gave it. */
  readonly sources: Map<string, string | undefined>;
  journaled: boolean;
}

/** What a turn can give up of its system prompt when a request is too large for a model. */
interface RepositoryText {
  /** The system prompt without the instruction files' text. It still names every file. */
  readonly systemWithout: string | undefined;
  /** Whether the host cut the text to a share of this model's window, which it must know for that. */
  readonly sized: boolean;
}

interface SessionState {
  readonly predictionsEnabled: boolean;
  /** Present only after a successful lead reply. A new turn invalidates an outstanding read. */
  prediction?: "ready" | AbortController;
  readonly sessionId: ProviderSessionId;
  /** The journal aggregate this session appends to; a resumed session keeps its original one. */
  readonly transcriptId: ProviderSessionId;
  /**
   * Where the conversation is kept: the connection's journal, or for a
   * single-use session a store that ends with it, since no thread records a
   * single-use session and a purge could never find its journaled transcript.
   */
  readonly transcripts: NativeHarnessTranscriptStore;
  readonly modelId: ProviderModelId;
  readonly correlationId: CorrelationId;
  readonly endpoint: NativeHarnessTransportSession;
  readonly messages: NativeHarnessMessage[];
  readonly steering: Array<{
    readonly text: string;
    readonly resolve: (outcome: "steered" | "unsupported") => void;
  }>;
  acceptingSteering: boolean;
  system: string | undefined;
  /** Present while the turn carries the text of the folder's own instruction files. */
  repositoryText: RepositoryText | undefined;
  /** The harness tools the person blocked, by name. */
  readonly blockedTools: ReadonlyArray<string>;
  /**
   * Those, and the ones that go with them. They are left out of what the model
   * is offered and refused if it asks anyway.
   */
  readonly withheldTools: ReadonlySet<string>;
  tools: ReadonlyArray<ProviderToolDefinition>;
  /** The provider's own web search the host let this turn offer, if any. */
  providerWebSearch: ProviderTurnInput["providerWebSearch"];
  /**
   * The provider's own search is left out of the rest of the turn: below Full
   * access, once the turn searched or answered a tool call, the conversation
   * may hold outside content a built-in query could carry out unseen; and
   * once the host's grant for the turn no longer offers it.
   */
  providerWebSearchWithdrawn: boolean;
  /** Whether this turn has searched or answered a tool call yet. */
  searchedOrAnswered: boolean;
  /**
   * Each built-in search the turn's requests reported, by its id. The
   * endpoint reports a search as soon as its results arrive and again with
   * what the reply cited, so a later report adds only what is new.
   */
  readonly providerSearches: Map<string, ProviderSearchRecord>;
  pending: PendingStep | undefined;
  /** Every call answered in this turn, so a retried answer after its step moved on is ignored. */
  readonly answered: Set<string>;
  /**
   * The task id of each place in the lead's task list. `todo-write` restates
   * the whole list with no ids of its own, so a row keeps its id by its place
   * and the Tasks panel updates it in place instead of adding a new row.
   */
  readonly todoTaskIds: Map<number, string>;
  /** The turn in flight, kept so a fallback model can be asked whether it accepts it. */
  turn: ProviderTurnInput | undefined;
  /**
   * The message that opened the turn in flight. A compaction during the turn
   * stops before it: steering notes are turn boundaries too, but the running
   * turn's own prompt and steps are never summarized away under it.
   */
  turnMessage: NativeHarnessMessage | undefined;
  /** The model the lead moved to this turn once its own failed, until the turn ends. */
  fallback:
    | {
        readonly target: NativeHarnessLeadTarget;
        readonly endpoint: NativeHarnessTransportSession;
        /** Whether the fallback's endpoint runs the provider's own search. */
        readonly ownSearch: boolean;
      }
    | undefined;
  /** Models this turn already ran on and gave up on. */
  attempted: NativeHarnessLeadTarget[];
  nextSequence: number;
  inFlight: Promise<void> | undefined;
  abortController: AbortController | undefined;
  stopped: boolean;
  steps: number;
  /** Steps this turn whose tool calls arrived malformed; a model that will not correct itself is cut off. */
  selfCorrections: number;
  /** Steps in a row, up to now, whose every call was for a withheld tool. */
  blockedRounds: number;
  /**
   * Where the agent's own text stands in this turn, once it has written any:
   * whether the request that wrote it has ended, and whether it ends in a line
   * break.
   */
  agentText: { messageEnded: boolean; endsWithNewline: boolean } | undefined;
  /** Whether this turn sent a request to summarize earlier turns; what it cost is in `usage`. */
  compactedThisTurn: boolean;
  /** The person's compaction point for this session; earlier turns are summarized once a step passes it. */
  compactionPoint: ProviderCompactionPoint | undefined;
  /** At most one summary written in the background; never journaled until swapped in. */
  background: BackgroundSummary | undefined;
  /** What the latest request put in the window: its input, cached input included. */
  contextTokens: number | undefined;
  /** Everything this turn's requests have cost so far; a figure no request reported stays absent. */
  usage: NativeHarnessUsage;
  latestReportedUsage: NativeHarnessUsage | undefined;
  estimatedCostUsd: number | null;
  pricingBoundariesKnown: boolean;
  /** The person's price for each model this turn ran on, or undefined where there is none. */
  readonly turnPrices: Map<string, ProviderModelPrice | undefined>;
  requestEstimateUsd: number | null | undefined;
  /** When the request now in flight was sent, which dates the usage it reports. */
  requestStartedAt: string | undefined;
  /**
   * The compaction the conversation carries, if any: `messages` then begins
   * with its summary, which stands for the transcript's first `turns` turns
   * and is not a turn of its own.
   */
  compaction: NativeHarnessTranscriptCompaction | undefined;
  /**
   * The journal's number for the first message of `messages` it holds (the
   * one after a compaction summary), so a cut note can name the numbers
   * `journal-lookup` reads back.
   */
  journalOffset: number;
}

/**
 * The native harness's agent loop over one direct endpoint.
 *
 * The loop owns the conversation. Every step is journaled as it happens: the
 * user message once the request is known to fit, each assistant reply, and
 * each tool call the moment it settles. A session therefore survives the
 * process: `resume` rebuilds it from the journal, and a call that was asked
 * for but never settled is closed with an honest interrupted result instead
 * of being silently replayed.
 *
 * Tool execution stays with the server. A step's calls go out as
 * `tool-request` events; the turn runner executes each through its tool set
 * (and so through the authority service) and answers with `answerTool`. Once
 * every call of the step is answered the results return in one message, in
 * the order the model asked for them, and the next request starts.
 */
export function createNativeHarnessConnection(
  options: NativeHarnessConnectionOptions,
): Effect.Effect<ProviderConnection, never, Scope.Scope> {
  return Effect.gen(function* () {
    const events = yield* PubSub.unbounded<ProviderRuntimeEvent>();
    const sessions = new Map<string, SessionState>();
    const unusedSummaries = options.unusedBackgroundSummaries ?? new UnusedBackgroundSummaries();
    let closed = false;
    const offer = (event: ProviderRuntimeEvent) => {
      Effect.runFork(PubSub.publish(events, event));
    };
    const emit = (state: SessionState, body: Record<string, unknown>) =>
      offer({
        ...body,
        instanceId: options.instanceId,
        sessionId: state.sessionId,
        sequence: state.nextSequence++,
        correlationId: state.correlationId,
        occurredAt: options.clock() as UtcTimestamp,
      } as ProviderRuntimeEvent);
    /**
     * A built-in search the provider ran: the thread is marked as having read
     * outside content before the model's next step, whatever the Watcher
     * finds. The Watcher reads the titles, addresses, and cited text only:
     * the provider never returns page text Octant can read. The search is
     * journaled as research by `journalProviderSearches` once its request
     * settles, since a later report can still add pages and titles.
     */
    const reportProviderWebSearch = (
      state: SessionState,
      search: Extract<NativeHarnessStreamEvent, { readonly kind: "provider-web-search" }>,
    ) => {
      state.searchedOrAnswered = true;
      const query = search.query?.trim().slice(0, 1_024);
      const reported = query === undefined || query.length === 0 ? undefined : query;
      const known = state.providerSearches.get(search.searchId);
      const record: ProviderSearchRecord = known ?? {
        toolCallId: `provider-web-search-${search.searchId}`.slice(0, 120),
        query: reported,
        watched: new Set(),
        sources: new Map(),
        journaled: false,
      };
      if (known === undefined) {
        state.providerSearches.set(search.searchId, record);
        emit(state, {
          kind: "outside-content-read",
          toolCallId: record.toolCallId,
          toolName: PROVIDER_WEB_SEARCH_TOOL_NAME,
          source: "web-search",
          ...(reported === undefined ? {} : { target: reported }),
        });
      }
      record.query ??= reported;
      for (const source of search.sources) {
        if (record.sources.get(source.url) === undefined) {
          record.sources.set(source.url, source.title);
        }
      }
      const added = [
        ...search.sources.map((source) =>
          source.title === undefined ? source.url : `${source.title} ${source.url}`,
        ),
        ...search.citedText,
      ].filter((line) => !record.watched.has(line));
      for (const line of added) record.watched.add(line);
      const text = added.join("\n").slice(0, OUTSIDE_CONTENT_RESULT_MAX_CHARACTERS);
      if (text.trim().length > 0) {
        emit(state, {
          kind: "outside-content-result",
          toolCallId: record.toolCallId,
          toolName: PROVIDER_WEB_SEARCH_TOOL_NAME,
          source: "web-search",
          text,
        });
      }
    };
    /**
     * Journals each search a request reported as research with the provider
     * as its backend, one citation per page under its best title, once the
     * request settles, before its tool calls, completion, or failure: a
     * search the request ran before it failed or was cancelled is still kept.
     * The endpoint reports a search only within the request that ran it, so
     * a report after that adds to what the Watcher reads, not to citations.
     */
    const journalProviderSearches = (state: SessionState) => {
      for (const record of state.providerSearches.values()) {
        if (record.journaled) continue;
        record.journaled = true;
        emit(state, {
          kind: "research-started",
          researchId: record.toolCallId,
          query: record.query ?? "(query not reported)",
          backend: "provider-native",
        });
        for (const [index, [url, title]] of [...record.sources].entries()) {
          emit(state, {
            kind: "citation",
            citationId: `${record.toolCallId.slice(0, 116)}-${index}`,
            sourceTitle: (title ?? url).slice(0, 512),
            sourceUrl: url.slice(0, 2_048),
          });
        }
        emit(state, {
          kind: "research-completed",
          researchId: record.toolCallId,
          sourceCount: record.sources.size,
        });
      }
    };
    const cursorFor = (state: SessionState): ProviderResumeCursor => ({
      driverKind: options.driverKind,
      value: String(state.transcriptId),
    });

    const retirePrediction = (state: SessionState) => {
      if (state.prediction instanceof AbortController) state.prediction.abort();
      delete state.prediction;
    };

    // Frees the live session only; its conversation stays in the journal for a resume.
    const release = (state: SessionState) => {
      if (state.stopped) return;
      state.stopped = true;
      retirePrediction(state);
      // A stop in the middle of a turn ends its background summary, and the
      // turn still reports what it cost; nothing of it was journaled.
      if (endBackgroundSummary(state)) reportTurnUsage(state);
      state.acceptingSteering = false;
      for (const note of state.steering.splice(0)) note.resolve("unsupported");
      state.fallback?.endpoint.release();
      state.fallback = undefined;
      options.providerSearch?.release(state.sessionId);
      state.turn = undefined;
      state.messages.length = 0;
      state.pending = undefined;
      state.abortController = undefined;
      state.inFlight = undefined;
      state.endpoint.release();
      if (sessions.get(String(state.sessionId)) === state) {
        sessions.delete(String(state.sessionId));
        options.onSessionCountChange?.(-1);
      }
    };

    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        closed = true;
        for (const state of sessions.values()) state.abortController?.abort();
        await Promise.allSettled(
          [...sessions.values()].flatMap((state) =>
            state.inFlight === undefined ? [] : [state.inFlight],
          ),
        );
        for (const state of sessions.values()) release(state);
        await Effect.runPromise(PubSub.shutdown(events));
        options.onReleased?.();
      }),
    );

    const stateFor = (sessionId: ProviderSessionId): SessionState => {
      const state = sessions.get(String(sessionId));
      if (state === undefined) throw failure("protocol", "Provider session is not active.");
      return state;
    };

    const admit = (state: SessionState) => {
      sessions.set(String(state.sessionId), state);
      options.onSessionCountChange?.(1);
    };

    const newState = (input: {
      readonly predictionsEnabled: boolean;
      readonly sessionId: ProviderSessionId;
      readonly transcriptId: ProviderSessionId;
      readonly transcripts: NativeHarnessTranscriptStore;
      readonly modelId: ProviderModelId;
      readonly endpoint: NativeHarnessTransportSession;
      readonly messages: NativeHarnessMessage[];
      readonly tools?: ReadonlyArray<ProviderToolDefinition> | undefined;
      readonly blockedTools?: ReadonlyArray<string> | undefined;
      readonly compaction?: NativeHarnessTranscriptCompaction | undefined;
      readonly journalOffset?: number;
      readonly compactionPoint?: ProviderCompactionPoint | undefined;
    }): SessionState => {
      const blockedTools = input.blockedTools ?? [];
      const withheldTools = withheldHarnessTools(blockedTools);
      return {
        predictionsEnabled: input.predictionsEnabled,
        sessionId: input.sessionId,
        transcriptId: input.transcriptId,
        transcripts: input.transcripts,
        modelId: input.modelId,
        correlationId: options.correlationId() as CorrelationId,
        endpoint: input.endpoint,
        messages: input.messages,
        steering: [],
        acceptingSteering: false,
        system: undefined,
        repositoryText: undefined,
        blockedTools,
        withheldTools,
        tools: withoutWithheld(input.tools ?? [], withheldTools),
        providerWebSearch: undefined,
        providerWebSearchWithdrawn: false,
        searchedOrAnswered: false,
        providerSearches: new Map(),
        pending: undefined,
        answered: new Set(),
        todoTaskIds: new Map(),
        turn: undefined,
        turnMessage: undefined,
        fallback: undefined,
        attempted: [],
        nextSequence: 1,
        inFlight: undefined,
        abortController: undefined,
        stopped: false,
        steps: 0,
        selfCorrections: 0,
        blockedRounds: 0,
        agentText: undefined,
        compactedThisTurn: false,
        compactionPoint: input.compactionPoint,
        background: undefined,
        contextTokens: undefined,
        usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
        latestReportedUsage: undefined,
        estimatedCostUsd: 0,
        pricingBoundariesKnown: true,
        turnPrices: new Map(),
        requestEstimateUsd: undefined,
        requestStartedAt: undefined,
        compaction: input.compaction,
        journalOffset: input.journalOffset ?? 0,
      };
    };

    /**
     * The journal's number for a message of the session's conversation. One
     * not journaled yet (the message a send or a steering note is adding) is
     * numbered as the next, which every message before it precedes.
     */
    const journalNumberIn =
      (state: SessionState) =>
      (message: NativeHarnessMessage): number | undefined => {
        const summary = state.compaction === undefined ? 0 : 1;
        const index = state.messages.indexOf(message);
        if (index >= 0 && index < summary) return undefined;
        return state.journalOffset - summary + (index < 0 ? state.messages.length : index);
      };

    // A note is acknowledged only after it is durable and its next request
    // fits. Inserting it between a tool call and its results would break the
    // provider's conversation, so it waits for that step's complete boundary.
    const takeSteeringRequest = (state: SessionState): NativeHarnessRequest | undefined => {
      const notes = state.steering.splice(0);
      if (notes.length === 0) return undefined;
      const messages: NativeHarnessMessage[] = notes.map((note) => ({
        role: "user",
        text: note.text,
      }));
      const request = requestFor(state, [...state.messages, ...messages]);
      if (request === undefined) {
        for (const note of notes) note.resolve("unsupported");
        return undefined;
      }
      // Fitting can omit earlier queued notes. Object identity also keeps
      // distinct notes with identical text from acknowledging one another.
      const retained = notes.flatMap((note, index) => {
        const message = messages[index];
        if (message === undefined || !request.history.includes(message)) {
          note.resolve("unsupported");
          return [];
        }
        return [{ note, message }];
      });
      try {
        for (const { message } of retained) {
          state.transcripts.append(state.transcriptId, message);
          state.messages.push(message);
        }
      } catch (error) {
        for (const { note } of retained) note.resolve("unsupported");
        throw error;
      }
      for (const { note } of retained) note.resolve("steered");
      return request;
    };

    /** Runs one request and settles what it returned; never rejects. */
    const runStep = (state: SessionState, request: NativeHarnessRequest): Promise<void> => {
      const controller = new AbortController();
      state.abortController = controller;
      state.steps += 1;
      state.requestEstimateUsd = undefined;
      const step = sendOnLead(state, request, controller.signal)
        // Journaled in both settlements rather than in a `finally`, which
        // would delay the step's tool requests by a tick.
        .then((response) => {
          journalProviderSearches(state);
          return settleResponse(state, response);
        })
        .catch((error: unknown) => {
          journalProviderSearches(state);
          // The turn ends here, so its background summary ends with it, counted.
          endBackgroundSummary(state);
          if (state.latestReportedUsage !== undefined) {
            // Replace the partial request reports so an unfinished retry cannot
            // leave a whole-turn estimate, without adding the known tokens twice.
            const estimatedCostUsd =
              state.pricingBoundariesKnown &&
              state.estimatedCostUsd !== null &&
              typeof state.requestEstimateUsd === "number"
                ? state.estimatedCostUsd + state.requestEstimateUsd
                : null;
            emit(state, { kind: "usage", ...state.latestReportedUsage, estimatedCostUsd });
          }
          state.pending = undefined;
          state.acceptingSteering = false;
          for (const note of state.steering.splice(0)) note.resolve("unsupported");
          const failed = controller.signal.aborted
            ? failure("interrupted", "The provider request was cancelled.")
            : sanitizeFailure(error);
          if (state.inFlight === step) {
            state.inFlight = undefined;
            state.abortController = undefined;
          }
          emit(
            state,
            failed.category === "interrupted"
              ? { kind: "interrupted", message: "The provider request was cancelled." }
              : { kind: "failed", failure: failed },
          );
        })
        .finally(() => {
          // A step waiting on tool answers keeps the turn in flight so
          // interrupt and stop still reach it during the tool phase.
          if (state.pending !== undefined || state.inFlight !== step) return;
          state.inFlight = undefined;
          state.abortController = undefined;
        });
      state.inFlight = step;
      return step;
    };

    const leadTarget = (state: SessionState): NativeHarnessLeadTarget =>
      state.fallback?.target ?? { providerInstanceId: options.instanceId, modelId: state.modelId };

    /** What a request's tokens cost on the model it ran on, where the endpoint named no cost. */
    const estimateOnLead = (state: SessionState, usage: NativeHarnessUsage): number | undefined => {
      const target = leadTarget(state);
      const key = `${String(target.providerInstanceId)}\u0000${String(target.modelId)}`;
      if (!state.turnPrices.has(key)) state.turnPrices.set(key, options.modelPrice?.(target));
      return estimateTurnCostUsd(String(target.modelId), usage, state.turnPrices.get(key));
    };

    /**
     * Sends a request on the lead's model, and on its fallback when the
     * endpoint's own retries ran out without anything streaming. Each model
     * is asked at most once per turn; once the router has nothing left the
     * turn fails with the endpoint's own failure and the reason none was found.
     */
    /**
     * A request refitted for the model the turn moved to, which the endpoint
     * sizes by its own model id; the request itself when the turn has not
     * moved.
     */
    const fitOnFallback = (
      state: SessionState,
      request: NativeHarnessRequest,
    ): NativeHarnessRequest | undefined =>
      state.fallback === undefined
        ? request
        : fitRequest(
            state.fallback.endpoint,
            { ...request, modelId: state.fallback.target.modelId },
            fittingFor(state, "fallback"),
          );

    const sendOnLead = async (
      state: SessionState,
      request: NativeHarnessRequest,
      signal: AbortSignal,
    ): Promise<NativeHarnessResponse> => {
      const stream: NativeHarnessSendContext = {
        signal,
        liveSessionId: state.sessionId,
        // A request's own usage says when that request was sent, which is what
        // lets its timing leave out the tool time between requests.
        onEvent: (event: NativeHarnessStreamEvent) => {
          if (event.kind === "provider-web-search") {
            reportProviderWebSearch(state, event);
            return;
          }
          if (event.kind === "retrying") state.pricingBoundariesKnown = false;
          if (event.kind === "usage") {
            state.contextTokens = requestContextTokens(event);
            state.latestReportedUsage = addNativeHarnessUsage(state.usage, event);
            state.requestEstimateUsd = state.pricingBoundariesKnown
              ? (estimateOnLead(state, event) ?? null)
              : null;
          }
          emit(
            state,
            event.kind === "usage"
              ? {
                  ...event,
                  contextTokens: requestContextTokens(event),
                  ...(state.requestStartedAt === undefined
                    ? {}
                    : { requestStartedAt: state.requestStartedAt }),
                  estimatedCostUsd: state.requestEstimateUsd,
                }
              : event.kind === "text-delta"
                ? { ...event, text: withMessageBreak(state, event.text) }
                : { ...event },
          );
        },
      };
      let current = request;
      if (state.fallback !== undefined) {
        const refit = fitOnFallback(state, request);
        if (refit === undefined) {
          throw failure(
            "invalid-configuration",
            "The provider request exceeded the configured size limit.",
          );
        }
        current = refit;
      }
      // Summarizing earlier turns is tried at most once per request, before
      // anything is cut: when fitting already left whole exchanges out, when
      // the request passes the compaction point the person set, and when the
      // endpoint refuses the request as too large.
      let compactionTried = false;
      // A summary written in the background is swapped in at a step boundary
      // when it is ready and still covers the same turns; a request on its way
      // to the point starts one. No step ever waits for it.
      if (options.backgroundCompaction?.(options.instanceId) === true) {
        current = swapBackgroundSummary(state) ?? current;
        if (
          state.background === undefined &&
          state.fallback === undefined &&
          !state.compactedThisTurn &&
          state.compactionPoint !== undefined &&
          !passesCompactionPoint(state.compactionPoint, current) &&
          preparesInBackground({
            requestTokens: requestTokenEstimate(current),
            pointTokens: state.compactionPoint.tokens,
            unusedSinceCompaction: unusedSummaries.since(
              state.transcriptId,
              latestCompactionMark(state.compaction),
            ),
          })
        ) {
          prepareInBackground(state);
        }
      } else {
        dropBackgroundSummary(state);
      }
      if (leftOutHistory(current) || passesCompactionPoint(state.compactionPoint, current)) {
        compactionTried = true;
        // The point came before the background summary was ready: today's
        // in-turn summary runs, and the background one would only cover turns
        // that summary replaces.
        dropBackgroundSummary(state);
        current = (await compactToFit(state, signal)) ?? current;
      }
      // The endpoint accepted the request's size estimate yet still refused it
      // as too large. A summary of earlier turns goes first; failing that, or
      // if the summarized request is refused too, one ladder step is forced
      // and the request sent once more before the failure is allowed to stand.
      // The text of instruction files goes before all of that where it was not
      // cut to this model, and after it where it was. Once out it stays out for
      // the turn, whose later requests would be refused for it again.
      let recoveredFromOverflow = false;
      for (;;) {
        try {
          state.requestStartedAt = options.clock();
          return await (state.fallback?.endpoint ?? state.endpoint).send(
            state.fallback === undefined ? withFitWindowFill(state, current) : current,
            stream,
          );
        } catch (error) {
          if (!signal.aborted && isContextOverflowFailure(sanitizeFailure(error))) {
            const fitting = fittingFor(state, state.fallback === undefined ? "lead" : "fallback");
            const unsized =
              fitting.repositoryText?.sized === false
                ? withoutRepositoryText(current, fitting.repositoryText)
                : undefined;
            if (unsized !== undefined) {
              state.pricingBoundariesKnown = false;
              state.system = unsized.system;
              current = unsized;
              continue;
            }
            const compacted = compactionTried ? undefined : await compactToFit(state, signal);
            compactionTried = true;
            if (compacted !== undefined) {
              state.pricingBoundariesKnown = false;
              current = compacted;
              continue;
            }
            const refit = recoveredFromOverflow
              ? withoutRepositoryText(current, fitting.repositoryText)
              : fitRequest(state.fallback?.endpoint ?? state.endpoint, current, {
                  ...fitting,
                  reduceOnce: true,
                });
            if (refit !== undefined) {
              state.pricingBoundariesKnown = false;
              recoveredFromOverflow = true;
              state.system = refit.system;
              current = refit;
              continue;
            }
          }
          if (
            options.leadFallback === undefined ||
            state.turn === undefined ||
            signal.aborted ||
            !isEndpointRetriesExhausted(error)
          ) {
            throw error;
          }
          const failed = leadTarget(state);
          state.attempted.push(failed);
          const spent = sanitizeFailure(error);
          // A router that cannot answer leaves the endpoint's own failure standing.
          const outcome: NativeHarnessLeadFallbackOutcome = await options.leadFallback
            .next({
              failed,
              attempted: [...state.attempted],
              failure: spent,
              turn: state.turn,
            })
            .catch(() => ({ status: "none", reason: "not-routed" }) as const);
          if (outcome.status === "none") throw withoutFallback(spent, outcome.reason);
          if (signal.aborted || state.stopped) {
            outcome.endpoint.release();
            throw error;
          }
          // The search offer follows the endpoint the request now goes to:
          // the provider's own where that endpoint runs one, `web-search`
          // otherwise, so a fallback is never left with neither.
          const ownSearch = runsOwnSearch(outcome.target);
          const { tools: _tools, providerWebSearch: _offered, ...unsearched } = current;
          const moved = fitRequest(
            outcome.endpoint,
            {
              ...unsearched,
              modelId: outcome.target.modelId,
              ...searchOffer(state, { target: outcome.target, ownSearch }),
            },
            fittingFor(state, "fallback"),
          );
          if (moved === undefined) {
            outcome.endpoint.release();
            throw failure(
              "invalid-configuration",
              "The provider request exceeded the configured size limit.",
            );
          }
          state.fallback?.endpoint.release();
          state.pricingBoundariesKnown = false;
          state.fallback = { target: outcome.target, endpoint: outcome.endpoint, ownSearch };
          current = moved;
        }
      }
    };

    /**
     * Sends a settled step's results back as the next request. A steering note
     * queued during the step is offered first, so a person's redirect is
     * answered before the model continues on its own plan; when nothing fits,
     * or the latest message alone does not, the turn fails honestly.
     */
    const advanceAfterResults = (state: SessionState): void => {
      const pending = state.pending;
      if (pending === undefined) return;
      state.messages.push(resultsMessage(pending));
      state.pending = undefined;
      // A tool's result may be outside content the host is only now
      // recording; below Full access the provider's own search, whose query
      // Octant never sees first, is not offered on what follows it.
      state.searchedOrAnswered = true;
      const request = takeSteeringRequest(state) ?? requestFor(state, [...state.messages]);
      if (request === undefined) {
        if (endBackgroundSummary(state)) reportTurnUsage(state);
        emit(state, {
          kind: "failed",
          failure: failure(
            "invalid-configuration",
            "The provider request exceeded the configured size limit.",
          ),
        });
        state.inFlight = undefined;
        state.abortController = undefined;
        state.acceptingSteering = false;
        return;
      }
      void runStep(state, request);
    };

    /**
     * Closes the tool step a cancel caught so the conversation stays valid for
     * the next send: every call the runner never answered gets the same
     * interrupted result a resume would have journaled, and the results message
     * joins the conversation.
     */
    const closePendingStep = (state: SessionState): void => {
      const pending = state.pending;
      if (pending === undefined) return;
      settleFileAnswers(state, pending);
      const unanswered = pending.calls.filter((call) => !pending.answers.has(call.toolCallId));
      for (const result of interruptedResults(unanswered)) {
        state.transcripts.settle(state.transcriptId, result);
        pending.answers.set(result.toolCallId, {
          sessionId: state.sessionId,
          requestId: result.toolCallId,
          resultJson: result.resultJson,
          isError: true,
        });
      }
      state.messages.push({
        role: "assistant",
        text: "",
        toolResults: pending.calls.flatMap((call) => {
          const answer = pending.answers.get(call.toolCallId);
          return answer === undefined
            ? []
            : [
                {
                  toolCallId: answer.requestId,
                  resultJson: answer.resultJson,
                  isError: answer.isError,
                },
              ];
        }),
      });
      state.pending = undefined;
    };

    /**
     * Ends the running turn without ending the session. The conversation the
     * journal already holds stays live, so a cancel is followed by a plain send
     * that continues it rather than a rebuild from the journal.
     */
    const settleTurnWithoutStopping = (state: SessionState) => {
      state.acceptingSteering = false;
      for (const note of state.steering.splice(0)) note.resolve("unsupported");
      state.fallback?.endpoint.release();
      state.fallback = undefined;
      state.turn = undefined;
      state.pending = undefined;
      state.abortController = undefined;
      state.inFlight = undefined;
    };

    /** Adds one settled request of this turn to the turn's usage and estimated cost. */
    const chargeRequest = (state: SessionState, usage: NativeHarnessUsage | undefined) => {
      if (usage !== undefined) state.contextTokens = requestContextTokens(usage);
      const requestCost =
        usage === undefined || !state.pricingBoundariesKnown
          ? undefined
          : estimateOnLead(state, usage);
      state.estimatedCostUsd =
        state.estimatedCostUsd === null || requestCost === undefined
          ? null
          : state.estimatedCostUsd + requestCost;
      if (usage !== undefined) {
        state.usage = addNativeHarnessUsage(state.usage, usage);
        state.latestReportedUsage = state.usage;
      } else if (state.usage.costUsd !== undefined) {
        // A request that reported nothing may still have been charged, so the
        // turn no longer has a whole cost.
        const { costUsd: _unknown, ...withoutCost } = state.usage;
        state.usage = withoutCost;
        if (state.latestReportedUsage !== undefined) state.latestReportedUsage = state.usage;
      }
    };

    const settleResponse = (state: SessionState, response: NativeHarnessResponse) => {
      // Header buckets describe the account after this response; they go
      // first so a consumer that stops at the terminal still sees them.
      for (const bucket of response.rateLimitBuckets ?? []) emitBucket(state, bucket);
      // This request is now included in the settled total even if journaling fails below.
      chargeRequest(state, response.usage);
      state.requestEstimateUsd = 0;
      if (state.agentText !== undefined) state.agentText.messageEnded = true;
      if (response.toolCalls.length > 0) {
        const calls = response.toolCalls;
        // The model's own call is journaled either way: a malformed call is
        // answered with what was wrong so the model can correct itself, and it
        // must be able to read the call it is correcting.
        const message: NativeHarnessMessage = {
          role: "assistant",
          text: response.text,
          toolCalls: calls,
        };
        state.transcripts.append(state.transcriptId, message);
        state.messages.push(message);
        const answers = new Map<string, ProviderToolAnswer>();
        const malformed = new Set<string>();
        const idCounts = new Map<string, number>();
        for (const call of calls) {
          idCounts.set(call.toolCallId, (idCounts.get(call.toolCallId) ?? 0) + 1);
        }
        for (const call of calls) {
          const problem = toolCallProblem(state, call, idCounts);
          if (problem === undefined) continue;
          // A blocked tool is refused like any other refusal: the model reads
          // why and goes on, and it is not a mistake in the call's form.
          if (problem.kind === "malformed") malformed.add(call.toolCallId);
          answers.set(call.toolCallId, {
            sessionId: state.sessionId,
            requestId: call.toolCallId,
            resultJson: problem.resultJson,
            isError: true,
          });
          state.transcripts.settle(state.transcriptId, {
            toolCallId: call.toolCallId,
            resultJson: problem.resultJson,
            isError: true,
          });
        }
        state.pending = { calls, answers, unsettled: new Set() };
        if (malformed.size > 0) state.selfCorrections += 1;
        else if (calls.every((call) => answers.has(call.toolCallId))) state.blockedRounds += 1;
        else state.blockedRounds = 0;
        const hopeless =
          state.selfCorrections > MAX_SELF_CORRECTION_ROUNDS
            ? "The provider repeatedly returned tool calls the harness could not run."
            : state.blockedRounds > MAX_BLOCKED_TOOL_ROUNDS
              ? "The model kept asking for tools you blocked for Octant Harness, so the turn was stopped."
              : undefined;
        if (hopeless !== undefined) {
          // The well-formed calls of this step will never run. Each gets a
          // result that says so and the step is closed, so the journal and
          // the next send do not carry calls without results.
          for (const call of calls) {
            if (answers.has(call.toolCallId)) continue;
            state.transcripts.settle(state.transcriptId, {
              toolCallId: call.toolCallId,
              resultJson: NOT_RUN_RESULT_JSON,
              isError: true,
            });
            answers.set(call.toolCallId, {
              sessionId: state.sessionId,
              requestId: call.toolCallId,
              resultJson: NOT_RUN_RESULT_JSON,
              isError: true,
            });
          }
          closePendingStep(state);
          // This branch returns normally, so the step's catch does not run.
          // A note queued during the step would otherwise stay pending.
          state.acceptingSteering = false;
          for (const note of state.steering.splice(0)) note.resolve("unsupported");
          if (endBackgroundSummary(state)) reportTurnUsage(state);
          emit(state, { kind: "failed", failure: failure("protocol", hopeless) });
          return;
        }
        for (const call of calls) {
          if (answers.has(call.toolCallId)) continue;
          emit(state, {
            kind: "tool-request",
            requestId: call.toolCallId,
            toolName: call.toolName,
            inputJson: call.argumentsJson,
          });
        }
        // A step with nothing left for the runner to do continues at once,
        // carrying the error results back to the model.
        if (calls.every((call) => answers.has(call.toolCallId))) advanceAfterResults(state);
        return;
      }
      const message: NativeHarnessMessage = { role: "assistant", text: response.text };
      state.transcripts.append(state.transcriptId, message);
      state.messages.push(message);
      const steered = takeSteeringRequest(state);
      if (steered !== undefined) {
        void runStep(state, steered);
        return;
      }
      const backgroundCharged = settleBackgroundAtTurnEnd(state, true);
      // A turn that took several requests (a summary request counts) reports
      // its whole cost once more before it ends; consumers keep the latest
      // usage they saw. The turn's total is what it cost; what the window
      // holds is the last request's input, which a rule reads to judge the fill.
      if (
        backgroundCharged ||
        ((state.steps > 1 || state.compactedThisTurn) &&
          (state.usage.inputTokens > 0 || state.usage.outputTokens > 0))
      ) {
        reportTurnUsage(state);
      }
      state.acceptingSteering = false;
      state.inFlight = undefined;
      state.abortController = undefined;
      // Never send the backup model's answer to the original account.
      if (
        state.predictionsEnabled &&
        state.fallback === undefined &&
        response.outputStopReason === undefined
      )
        state.prediction = "ready";
      emit(state, {
        kind: "completed",
        resumeCursor: cursorFor(state),
        ...(response.outputStopReason === undefined
          ? {}
          : { stopReason: response.outputStopReason }),
      });
    };

    /**
     * The lead's task list, as the same `task-progress` and `task-list` events
     * a runtime's own checklist produces, so Chat, Work, and Code show it in
     * their Tasks panel. Only a call the runner answered without error counts:
     * a refused `todo-write` never replaced the session's list.
     */
    const emitTaskList = (state: SessionState, call: NativeHarnessTranscriptToolCall) => {
      const written = decodeTodoWrite(call.argumentsJson);
      if (written === undefined) return;
      const taskIds = written.items.map((item, position) => {
        let taskId = state.todoTaskIds.get(position);
        if (taskId === undefined) {
          taskId = randomUUID();
          state.todoTaskIds.set(position, taskId);
        }
        emit(state, {
          kind: "task-progress",
          taskId,
          status: TODO_TASK_STATUS[item.status],
          summary: item.title,
        });
        return taskId;
      });
      emit(state, { kind: "task-list", taskIds });
    };

    const emitBucket = (state: SessionState, bucket: ObservedRateLimitBucket) =>
      emit(state, { kind: "rate-limit-bucket", ...bucket });

    /**
     * The request that summarizes as many of the oldest turns before
     * `keepFrom` (or before the latest turn) as fit one request.
     */
    const chooseSummaryRequest = (
      state: SessionState,
      keepFrom: NativeHarnessMessage | undefined,
    ):
      | { readonly turns: number; readonly request: NativeHarnessRequest }
      | "nothing-to-compact"
      | undefined => {
      const body = state.compaction === undefined ? state.messages : state.messages.slice(1);
      const starts = turnStarts(body);
      const latest =
        keepFrom === undefined
          ? starts.length - 1
          : starts.findIndex((start) => body[start] === keepFrom);
      if (latest < 1) return "nothing-to-compact";
      for (let turns = latest; turns >= 1; turns -= 1) {
        const request: NativeHarnessRequest = {
          sessionId: state.transcriptId,
          modelId: state.modelId,
          system: compactionInstruction(options.mode),
          history: [
            {
              role: "user",
              text: compactionMaterial(state.compaction, body.slice(0, starts[turns])),
            },
          ],
          tools: [],
        };
        if (state.endpoint.fits(request)) return { turns, request };
      }
      return undefined;
    };

    /**
     * Summarizes the turns before the latest with the session's own endpoint
     * and journals the summary in their place. As many of the oldest turns are
     * summarized as fit one request; the rest stay as they were. Nothing is
     * journaled unless the summary came back, so a failure leaves the session
     * exactly as it was. The summary request's own usage is handed back so a
     * turn that compacted part-way can count what it cost.
     */
    const summarizeEarlierTurns = async (
      state: SessionState,
      signal: AbortSignal,
      /** The running turn's opening message; only turns before it are summarized. */
      keepFrom?: NativeHarnessMessage,
    ): Promise<{
      readonly result: ProviderSessionCompaction;
      /**
       * Present once the summary request went out, with the usage it reported
       * and whether the endpoint retried it, which leaves one request's price
       * tiers unknown for that usage.
       */
      readonly sent?: { readonly usage: NativeHarnessUsage | undefined; readonly retried: boolean };
    }> => {
      const body = state.compaction === undefined ? state.messages : state.messages.slice(1);
      if (body.length === 0 && state.compaction === undefined) {
        return { result: { kind: "refused", reason: "no-session" } };
      }
      const unchanged = (message: string) =>
        ({ kind: "failed", message, sessionMayHaveChanged: false }) as const;
      const chosen = chooseSummaryRequest(state, keepFrom);
      if (chosen === "nothing-to-compact") {
        return { result: { kind: "refused", reason: "nothing-to-compact" } };
      }
      if (chosen === undefined) {
        return { result: unchanged("Not even the oldest turn fits one compaction request.") };
      }
      let response: NativeHarnessResponse;
      let retried = false;
      let livenessAt: number | undefined;
      try {
        // The summary is not a reply: none of its text or reasoning reaches the
        // session's events. Mid-turn, though, the turn runner interrupts a turn
        // that goes quiet for its inactivity window, and a summary over a long
        // session can stream for longer than that, so its activity is forwarded
        // as content-free liveness, at most once per interval like an adapter's.
        response = await state.endpoint.send(chosen.request, {
          signal,
          onEvent: (event) => {
            if (event.kind === "retrying") retried = true;
            if (keepFrom === undefined) return;
            const now = Date.parse(options.clock());
            if (livenessAt !== undefined && now - livenessAt < SUMMARY_LIVENESS_INTERVAL_MS) {
              return;
            }
            livenessAt = now;
            emit(state, { kind: "liveness" });
          },
        });
      } catch {
        return {
          result: unchanged(
            signal.aborted
              ? "The compaction request was cancelled."
              : "The endpoint could not summarize the session.",
          ),
          // A failed request may still have been charged.
          sent: { usage: undefined, retried },
        };
      }
      const usage = response.usage;
      const summarized = response.text.trim();
      if (summarized.length === 0 || state.stopped || signal.aborted) {
        return { result: unchanged("The endpoint returned no summary."), sent: { usage, retried } };
      }
      const applied = applySummary(state, summarized, chosen.turns, keepFrom);
      if (applied !== undefined) return { result: applied, sent: { usage, retried } };
      return { result: { kind: "compacted" }, sent: { usage, retried } };
    };

    /**
     * Journals a summary of the first `turns` visible turns in their place and
     * rebuilds the session's messages from it. Undefined once it is recorded;
     * a failure leaves the session exactly as it was.
     */
    const applySummary = (
      state: SessionState,
      summarized: string,
      turns: number,
      /** The running turn's opening message, when a turn reads the summary itself. */
      keepFrom: NativeHarnessMessage | undefined,
    ): ProviderSessionCompaction | undefined => {
      const body = state.compaction === undefined ? state.messages : state.messages.slice(1);
      const starts = turnStarts(body);
      const latest =
        keepFrom === undefined
          ? starts.length - 1
          : starts.findIndex((start) => body[start] === keepFrom);
      const replaced = body.slice(0, starts[turns]);
      const taskList = carriedTaskList(state.compaction, replaced);
      const hidden = state.compaction?.turns ?? 0;
      const compaction = {
        summary:
          taskList === undefined ? summarized : `${summarized}\n\n${TASK_LIST_LEAD}\n${taskList}`,
        turns: hidden + turns,
        // The turns run before the first one that reads the summary: every
        // visible turn for a requested compaction, which the next turn reads,
        // but not the running turn when it compacts mid-turn, since that turn
        // reads the summary itself. A fork through the running turn then
        // carries the summary that turn actually read.
        afterTurns: hidden + (keepFrom === undefined ? starts.length : latest),
      };
      try {
        state.transcripts.compact(state.transcriptId, compaction);
      } catch {
        // The marker never reached the journal, so the session still reads
        // the turns it would have replaced.
        return {
          kind: "failed",
          message: "The compaction could not be recorded.",
          sessionMayHaveChanged: false,
        };
      }
      const kept = starts[turns] ?? 0;
      state.messages.splice(
        0,
        state.messages.length,
        compactionSummaryMessage(compaction, options.mode),
        ...body.slice(kept),
      );
      // Every message the summary replaced was journaled before it, so the
      // journal's numbering moves on by exactly that many, whether a person
      // asked for the compaction or the running turn needed the room.
      state.journalOffset += kept;
      state.compaction = compaction;
      return undefined;
    };

    /** What a background summary covers, compared again before it is swapped in. */
    const coveredBy = (state: SessionState, turns: number): string | undefined => {
      const body = state.compaction === undefined ? state.messages : state.messages.slice(1);
      const end = turnStarts(body)[turns];
      if (end === undefined) return undefined;
      // A new turn copies the earlier messages, so they are compared by value.
      return JSON.stringify({
        compaction: state.compaction ?? null,
        replaced: body.slice(0, end).map(({ attachments: _sent, ...message }) => message),
      });
    };

    /**
     * Starts summarizing the turns before the running one beside the step,
     * with the same tool-less request the in-turn summary sends. Only on the
     * lead's own model, as that summary is.
     */
    const prepareInBackground = (state: SessionState) => {
      if (state.turnMessage === undefined) return;
      const chosen = chooseSummaryRequest(state, state.turnMessage);
      if (chosen === undefined || chosen === "nothing-to-compact") return;
      const covered = coveredBy(state, chosen.turns);
      if (covered === undefined) return;
      const controller = new AbortController();
      const background: BackgroundSummary = {
        controller,
        compactionMark: latestCompactionMark(state.compaction),
        turns: chosen.turns,
        covered,
        outcome: undefined,
      };
      state.background = background;
      let retried = false;
      state.endpoint
        .send(chosen.request, {
          signal: controller.signal,
          onEvent: (event) => {
            if (event.kind === "retrying") retried = true;
          },
        })
        .then(
          (response) => {
            const summary = response.text.trim();
            background.outcome =
              summary.length === 0
                ? { kind: "failed", usage: response.usage, retried }
                : { kind: "written", summary, usage: response.usage, retried };
          },
          () => {
            background.outcome = { kind: "failed", usage: undefined, retried };
          },
        );
    };

    /**
     * Adds a background summary's request to the running turn, whether or not
     * it is used. One still being written when its turn ends never reported
     * usage, so the turn's cost becomes unknown rather than understated, and
     * the turn reports that even if no other request reported anything.
     */
    const chargeBackgroundSummary = (state: SessionState, background: BackgroundSummary) => {
      if (background.outcome?.retried === true) state.pricingBoundariesKnown = false;
      // The summary request read only the earlier turns, so its input says
      // nothing about how full the window is.
      const { contextTokens } = state;
      chargeRequest(state, background.outcome?.usage);
      state.contextTokens = contextTokens;
      state.latestReportedUsage = state.usage;
    };

    /**
     * Ends a background summary that will not be used; the turn pays for what
     * it sent, and none is prepared again until the conversation compacts.
     */
    const dropBackgroundSummary = (state: SessionState) => {
      const background = state.background;
      if (background === undefined) return;
      state.background = undefined;
      background.controller.abort();
      chargeBackgroundSummary(state, background);
      unusedSummaries.record(state.transcriptId, background.compactionMark);
    };

    /**
     * Commits a background summary that is ready and still covers the same
     * turns, and says whether it did. A summary that is ready but no longer
     * covers them (a requested compaction, a rewind, a new session) is
     * discarded; one still being written is left alone. `keepFrom` is the
     * running turn's opening message at a step boundary, where that turn reads
     * the summary itself, and undefined at turn end, where the next turn does.
     */
    const commitBackgroundSummary = (
      state: SessionState,
      keepFrom: NativeHarnessMessage | undefined,
    ): boolean => {
      const background = state.background;
      if (background?.outcome === undefined) return false;
      state.background = undefined;
      const { outcome } = background;
      // The summary request went out whether or not it is used; the turn pays for it.
      chargeBackgroundSummary(state, background);
      const applied =
        outcome.kind === "written" &&
        !state.compactedThisTurn &&
        state.fallback === undefined &&
        coveredBy(state, background.turns) === background.covered &&
        applySummary(state, outcome.summary, background.turns, keepFrom) === undefined;
      if (!applied) {
        unusedSummaries.record(state.transcriptId, background.compactionMark);
        return false;
      }
      state.compactedThisTurn = true;
      emit(state, { kind: "context-compacted", trigger: "automatic", background: true });
      return true;
    };

    /** The step's request rebuilt from a background summary committed at this step boundary, or undefined. */
    const swapBackgroundSummary = (state: SessionState): NativeHarnessRequest | undefined => {
      if (state.turnMessage === undefined) return undefined;
      return commitBackgroundSummary(state, state.turnMessage)
        ? requestFor(state, [...state.messages])
        : undefined;
    };

    /**
     * Settles the turn's background summary as the turn ends, and says whether
     * the turn now owes a usage report for it. Octant Harness reports no
     * background work, so the host stops its session at turn end, and a
     * summary left to the stop would be thrown away uncounted. Between turns
     * nothing waits, so one that is ready is committed for the next turn, if
     * the person's switch is still on, as at a step boundary; one still being
     * written is ended and counted as cost unknown.
     */
    const settleBackgroundAtTurnEnd = (state: SessionState, commit: boolean): boolean => {
      if (state.background === undefined) return false;
      if (
        commit &&
        options.backgroundCompaction?.(options.instanceId) === true &&
        commitBackgroundSummary(state, undefined)
      )
        return true;
      dropBackgroundSummary(state);
      return true;
    };

    /** Ends the turn's background summary unused; true when there was one to count. */
    const endBackgroundSummary = (state: SessionState): boolean =>
      settleBackgroundAtTurnEnd(state, false);

    /** The turn's whole cost so far, as the last report a ledger keeps. */
    const reportTurnUsage = (state: SessionState) => {
      emit(state, {
        kind: "usage",
        ...state.usage,
        estimatedCostUsd: state.estimatedCostUsd,
        ...(state.contextTokens === undefined ? {} : { contextTokens: state.contextTokens }),
      });
    };

    const compactSession = async (state: SessionState): Promise<ProviderSessionCompaction> => {
      if (state.stopped) throw failure("protocol", "Provider session is not active.");
      if (state.inFlight !== undefined) return { kind: "refused", reason: "turn-running" };
      const controller = new AbortController();
      state.abortController = controller;
      const run = summarizeEarlierTurns(state, controller.signal).then(({ result }) => {
        if (result.kind === "compacted") {
          emit(state, { kind: "context-compacted", trigger: "requested" });
        }
        return result;
      });
      const settled = run.then(() => undefined);
      state.inFlight = settled;
      try {
        return await run;
      } finally {
        if (state.inFlight === settled) {
          state.inFlight = undefined;
          state.abortController = undefined;
        }
      }
    };

    /**
     * The turn's request rebuilt after summarizing earlier turns in place,
     * or undefined when nothing was summarized. Every mode's session keeps
     * its transcript in the journal and continues it turn after turn, so
     * Chat and Work summarize exactly as Code does, with the same tool-less
     * request to the session's own endpoint. A fresh Chat or Work session
     * carries the host's planned, already compacted history inside its first
     * message; that is the running turn, which is never summarized, so only
     * turns the session itself ran before it are. Only on the lead's own
     * model: the summary is sized for its window, and a fallback model's
     * window may differ. The compaction is the runtime's own as far as the
     * turn runner can tell, so it is reported `automatic` and marks the
     * turn's usage compacted.
     */
    const compactToFit = async (
      state: SessionState,
      signal: AbortSignal,
    ): Promise<NativeHarnessRequest | undefined> => {
      if (state.fallback !== undefined) return undefined;
      // One summary request per turn: after a success nothing before the
      // running turn is left to summarize, and after a failure every later
      // step would pay for the same large request again only to fall back to
      // the ladder anyway.
      if (state.turnMessage === undefined || state.compactedThisTurn) return undefined;
      const { result, sent } = await summarizeEarlierTurns(state, signal, state.turnMessage);
      if (sent !== undefined) {
        // The summary request went out whether or not it came back; the turn pays for it.
        state.compactedThisTurn = true;
        if (sent.retried) state.pricingBoundariesKnown = false;
        chargeRequest(state, sent.usage);
      }
      if (result.kind !== "compacted") return undefined;
      emit(state, { kind: "context-compacted", trigger: "automatic" });
      return requestFor(state, [...state.messages]);
    };

    const refuseCancelledOpening = (
      signal: AbortSignal,
      endpoint?: NativeHarnessTransportSession,
    ) => {
      // Transport opening can finish after Effect interruption or scope cleanup.
      // A late endpoint must never resurrect the session or write its transcript.
      if (closed || signal.aborted) {
        endpoint?.release();
        throw failure("interrupted", "Provider session opening was cancelled.");
      }
    };

    /**
     * A step's results are the latest message, which fitting never trims, so
     * files too large for the endpoint could fail the whole turn
     * ("The provider request exceeded the configured size limit"). Once every
     * result is in, the request they would go in is checked on every endpoint
     * the turn may send it to. Omit the largest files first. A written answer
     * still reaches the lead with an explicit note if its files did not fit.
     */
    const refuseFilesThatDoNotFit = (state: SessionState, pending: PendingStep): void => {
      // The same fitting the results go through: `requestFor` when they
      // advance, then the fallback's refit when `sendOnLead` sends them.
      const fits = () => {
        const request = requestFor(state, [...state.messages, resultsMessage(pending)]);
        return request !== undefined && fitOnFallback(state, request) !== undefined;
      };
      const imageCharacters = (answer: ProviderToolAnswer) =>
        (answer.images ?? []).reduce((total, image) => total + image.data.length, 0);
      const fileCharacters = (answer: ProviderToolAnswer) =>
        imageCharacters(answer) +
        (answer.questionFiles ?? []).reduce((size, file) => size + file.text.length, 0);
      const largestFirst = [...pending.answers.values()]
        .filter((answer) => fileCharacters(answer) > 0)
        .sort((left, right) => fileCharacters(right) - fileCharacters(left));
      for (const answer of largestFirst) {
        if (fits()) return;
        if (
          pending.calls.some(
            (call) => call.toolCallId === answer.requestId && call.toolName === "ask-user",
          )
        ) {
          emit(state, {
            kind: "tool-progress",
            toolCallId: answer.requestId,
            message:
              "Only the written answer fits this model’s request limit. The attached files were left out.",
          });
          pending.answers.set(answer.requestId, {
            sessionId: answer.sessionId,
            requestId: answer.requestId,
            resultJson: JSON.stringify({
              ...(JSON.parse(answer.resultJson) as object),
              attachmentsOmitted:
                "The files exceed the endpoint request limit. Ask for smaller files if needed.",
            }),
            isError: answer.isError,
          });
          continue;
        }
        pending.answers.set(answer.requestId, {
          sessionId: answer.sessionId,
          requestId: answer.requestId,
          resultJson: JSON.stringify({
            error: "image-too-large-for-endpoint",
            message: `The image is ${imageCharacters(answer)} base64 characters, and a request carrying it is over this endpoint's request size limit, so it was left out. Use a smaller image.`,
          }),
          isError: true,
        });
      }
    };

    /**
     * Settle after fitting so the transcript records any omission without the bytes.
     */
    const settleFileAnswers = (state: SessionState, pending: PendingStep): void => {
      for (const answer of pending.answers.values()) {
        if (!pending.unsettled.has(answer.requestId)) continue;
        state.transcripts.settle(state.transcriptId, {
          toolCallId: answer.requestId,
          resultJson: answer.resultJson,
          isError: answer.isError,
          ...(answer.images === undefined || answer.images.length === 0
            ? {}
            : { imagesOmitted: answer.images.length }),
        });
      }
      pending.unsettled.clear();
    };

    /**
     * The request with its window note, when the note still fits. Fitting
     * measured the request without it, and an endpoint refuses a body over its
     * limit as a configuration failure that is neither retried nor compacted,
     * so a request at the very edge goes without the note rather than fail.
     */
    const withFitWindowFill = (
      state: SessionState,
      request: NativeHarnessRequest,
    ): NativeHarnessRequest => {
      const noted = withWindowFill(
        state.compactionPoint?.contextWindow ?? options.contextWindow?.(state.modelId),
        state.compactionPoint,
        request,
      );
      return noted === request || state.endpoint.fits(noted) ? noted : request;
    };

    /** Whether a model the lead falls back to runs the provider's own search. */
    const runsOwnSearch = (target: NativeHarnessLeadTarget): boolean =>
      String(target.providerInstanceId) === String(options.instanceId) ||
      options.ownSearchOn?.(target) === true;

    /**
     * The provider's own search a request may offer, if any. The host's grant
     * is asked again before each request, for the endpoint the request goes
     * to: a level lowered or a thread marked mid-turn withdraws it for the
     * rest of the turn, and a fallback endpoint is judged by its own origin
     * under the thread's same routing, taint, and level, so a fallback that
     * runs its own search is offered it even when the lead's endpoint was not.
     * On the lead's endpoint a grant asked again never offers what the turn
     * was not sent with. Either grant ends the offer at the turn's first
     * search or tool answer when it says so. Without the host's answer the
     * grant the turn was sent with stands, on the lead and on a fallback that
     * runs its own search.
     */
    const offeredProviderSearch = (
      state: SessionState,
      endpoint:
        | { readonly target: NativeHarnessLeadTarget; readonly ownSearch: boolean }
        | undefined,
    ): boolean => {
      // Blocking the harness's search blocks the provider's own with it, on a
      // fallback endpoint too: the person asked for no search, not for another.
      if (state.withheldTools.has(WEB_SEARCH_TOOL_DEFINITION.name)) return false;
      if (state.providerWebSearchWithdrawn) return false;
      const sent = state.providerWebSearch;
      const asked = options.providerSearch?.now(
        state.sessionId,
        endpoint?.target.providerInstanceId ?? options.instanceId,
      );
      const now =
        asked === undefined || asked.status === "untracked"
          ? endpoint === undefined || endpoint.ownSearch
            ? sent
            : undefined
          : endpoint === undefined && sent === undefined
            ? undefined
            : asked.grant;
      if (now === undefined) {
        // Withdrawn once it was offered: a revocation is not undone later in
        // the turn. A turn never offered it has nothing to withdraw, so a
        // fallback that runs its own search can still be offered it.
        if (sent !== undefined) state.providerWebSearchWithdrawn = true;
        return false;
      }
      if (
        (sent?.withdrawAfterFirstStep === true || now.withdrawAfterFirstStep) &&
        state.searchedOrAnswered
      ) {
        state.providerWebSearchWithdrawn = true;
        return false;
      }
      return true;
    };

    /**
     * A request offers one search: the provider's own while it is offered
     * (`offeredProviderSearch`), Octant's `web-search` otherwise, never both.
     */
    const searchOffer = (
      state: SessionState,
      endpoint:
        | { readonly target: NativeHarnessLeadTarget; readonly ownSearch: boolean }
        | undefined,
    ): Pick<NativeHarnessRequest, "tools" | "providerWebSearch"> =>
      offeredProviderSearch(state, endpoint)
        ? {
            tools: sortToolDefinitionsByName(
              state.tools.filter((tool) => tool.name !== WEB_SEARCH_TOOL_DEFINITION.name),
            ),
            providerWebSearch: true,
          }
        : { tools: sortToolDefinitionsByName(state.tools) };

    const requestFor = (state: SessionState, history: ReadonlyArray<NativeHarnessMessage>) =>
      fitRequest(
        state.endpoint,
        {
          sessionId: state.transcriptId,
          modelId: state.modelId,
          system: state.system,
          history,
          ...searchOffer(state, state.fallback),
        },
        fittingFor(state, "lead"),
      );

    /**
     * What fitting a request to a model may leave out. The host cut the
     * instruction files to the lead's window only, so on a fallback they may
     * be most of what it can hold.
     */
    const fittingFor = (state: SessionState, model: "lead" | "fallback"): RequestFitting => ({
      journalNumberOf: journalNumberIn(state),
      mode: options.mode,
      ...(state.repositoryText === undefined
        ? {}
        : {
            repositoryText: {
              ...state.repositoryText,
              sized: model === "lead" && state.repositoryText.sized,
            },
          }),
    });

    return {
      subscribe: Effect.map(PubSub.subscribe(events), Stream.fromSubscription),
      predictNextMessage: async (sessionId, signal, onUsage) => {
        const state = sessions.get(String(sessionId));
        if (state?.prediction !== "ready" || signal.aborted) return;
        const lifetime = new AbortController();
        state.prediction = lifetime;
        const current = AbortSignal.any([signal, lifetime.signal]);
        let outstanding = false;
        let usage: NativeHarnessUsage | undefined;
        // An endpoint can finish late or ignore abort. Count the request once,
        // with the latest available usage, even when the host times out.
        const report = () => {
          if (!outstanding) return;
          outstanding = false;
          if (usage === undefined || state === undefined) onUsage?.(usage);
          else onUsage?.({ ...usage, estimatedCostUsd: estimateOnLead(state, usage) ?? null });
        };
        try {
          const last = state.messages.at(-1);
          if (last?.role !== "assistant" || !state.turn) return;
          // Only the latest exchange. Never resend attachments, tool results, system
          // instructions or a previous prediction. Only usage is journaled.
          const reply = last.text.split("```" + FOLLOW_UP_BLOCK_LANGUAGE, 1)[0]?.trim();
          if (!reply) return;
          const text = JSON.stringify({
            message: state.turn.prompt.slice(-2048),
            reply: reply.slice(-4096),
          });
          const request: NativeHarnessRequest = {
            sessionId: state.transcriptId,
            modelId: state.modelId,
            system: PREDICT_NEXT_MESSAGE,
            history: [{ role: "user", text }],
            tools: [],
            maxOutputTokens: 96,
          };
          if (!state.endpoint.fits(request)) return;
          let length = 0;
          const stream: NativeHarnessSendContext = {
            signal: current,
            prediction: true,
            onEvent: (event) => {
              if (event.kind === "usage") {
                const { kind: _kind, ...reported } = event;
                usage = reported;
              }
              if (event.kind === "text-delta") length += event.text.length;
              if (
                event.kind === "provider-web-search" ||
                length > MAX_FOLLOW_UP_NEXT_MESSAGE_LENGTH
              )
                lifetime.abort();
            },
          };
          current.addEventListener("abort", report, { once: true });
          outstanding = true;
          const response = await state.endpoint.send(request, stream);
          usage = response.usage ?? usage;
          if (
            current.aborted ||
            response.toolCalls.length ||
            response.outputStopReason !== undefined ||
            response.text.length > MAX_FOLLOW_UP_NEXT_MESSAGE_LENGTH
          )
            return;
          return response.text;
        } catch {
          return undefined;
        } finally {
          current.removeEventListener("abort", report);
          if (state.prediction === lifetime) retirePrediction(state);
          report();
        }
      },
      start: (input) =>
        Effect.tryPromise({
          try: async (signal) => {
            if (sessions.has(String(input.sessionId))) {
              throw failure("protocol", "Provider session is already active.");
            }
            refuseCancelledOpening(signal);
            const endpoint = await options.transport.open(input.modelId);
            refuseCancelledOpening(signal, endpoint);
            const transcripts =
              input.singleUse === true
                ? new MemoryNativeHarnessTranscriptStore()
                : options.transcripts;
            try {
              transcripts.open(input.sessionId, {
                instanceId: options.instanceId,
                modelId: input.modelId,
                projectRoot: options.projectRoot,
                mode: options.mode,
              });
            } catch (error) {
              endpoint.release();
              throw error;
            }
            const state = newState({
              predictionsEnabled:
                input.nativePromptPrediction === true &&
                input.executionPolicy !== "plan" &&
                input.singleUse !== true,
              sessionId: input.sessionId,
              transcriptId: input.sessionId,
              transcripts,
              modelId: input.modelId,
              endpoint,
              messages: [],
              tools: input.tools,
              blockedTools: input.blockedTools,
              ...(input.singleUse === true ? {} : { compactionPoint: input.compactionPoint }),
            });
            admit(state);
            return input.singleUse === true
              ? { sessionId: input.sessionId }
              : { sessionId: input.sessionId, resumeCursor: cursorFor(state) };
          },
          catch: sanitizeFailure,
        }),
      resume: (input) =>
        Effect.tryPromise({
          try: async (signal) => {
            if (input.resumeCursor.driverKind !== options.driverKind) {
              throw failure(
                "stale-resume",
                "The harness session belongs to another endpoint kind.",
              );
            }
            const transcriptId = transcriptIdOf(input.resumeCursor);
            const transcript =
              transcriptId === undefined ? undefined : options.transcripts.load(transcriptId);
            if (
              transcriptId === undefined ||
              transcript === undefined ||
              String(transcript.binding.instanceId) !== String(options.instanceId) ||
              transcript.binding.projectRoot !== options.projectRoot ||
              transcript.binding.mode !== options.mode
            ) {
              throw failure(
                "stale-resume",
                "The harness session does not belong to this endpoint, folder, and mode.",
              );
            }
            if (sessions.has(String(input.sessionId))) {
              throw failure("protocol", "Provider session is already active.");
            }
            refuseCancelledOpening(signal);
            const endpoint = await options.transport.open(transcript.binding.modelId);
            refuseCancelledOpening(signal, endpoint);
            // A call the process stopped in the middle of is closed before
            // anything else: the model must read what happened to it, and a
            // results message must follow its call for the request to be valid.
            let messages: NativeHarnessMessage[];
            try {
              messages = closeOpenStep(transcriptId, transcript, options.transcripts);
            } catch (error) {
              endpoint.release();
              throw error;
            }
            const compacted = afterCompaction(
              messages,
              transcript.compactions.at(-1),
              options.mode,
            );
            const state = newState({
              predictionsEnabled:
                input.nativePromptPrediction === true && input.executionPolicy !== "plan",
              sessionId: input.sessionId,
              transcriptId,
              transcripts: options.transcripts,
              modelId: transcript.binding.modelId,
              endpoint,
              messages: compacted.messages,
              tools: input.tools,
              blockedTools: input.blockedTools,
              compaction: compacted.compaction,
              journalOffset: compacted.journalOffset,
              compactionPoint: input.compactionPoint,
            });
            admit(state);
            return { sessionId: input.sessionId, resumeCursor: cursorFor(state) };
          },
          catch: sanitizeFailure,
        }),
      send: (input) =>
        Effect.tryPromise({
          try: async () => {
            const state = stateFor(input.sessionId);
            if (state.stopped) throw failure("protocol", "Provider session is not active.");
            if (state.inFlight !== undefined) {
              throw failure("protocol", "Provider session already has an in-flight turn.");
            }
            retirePrediction(state);
            const rejected = options.admitTurn(input, state.modelId);
            if (rejected !== undefined) throw rejected;
            const context = input.context ?? [];
            const { system, rest } = splitInstructions(context);
            const offered = withoutWithheld(input.tools, state.withheldTools);
            state.system = composeSystem(system, offered);
            const withoutText = context.filter((block) => !isRepositoryInstructionText(block));
            state.repositoryText =
              withoutText.length === context.length
                ? undefined
                : {
                    systemWithout: composeSystem(splitInstructions(withoutText).system, offered),
                    sized: options.contextWindow?.(state.modelId) !== undefined,
                  };
            state.tools = offered;
            state.providerWebSearch = input.providerWebSearch;
            state.providerWebSearchWithdrawn = false;
            state.searchedOrAnswered = false;
            // Each turn starts on the lead's own model again, so its first
            // request is built for the lead's search, not the last fallback's.
            state.fallback?.endpoint.release();
            state.fallback = undefined;
            const user: NativeHarnessMessage = {
              role: "user",
              text: renderProviderTurnPrompt({ prompt: input.prompt, context: rest }),
            };
            const live: NativeHarnessMessage =
              input.attachments.length === 0 ? user : { ...user, attachments: input.attachments };
            // An earlier turn's attachments were sent with that turn only.
            const earlier = state.messages.map(({ attachments: _sent, ...message }) => message);
            // Nothing is recorded for a request that cannot be sent: the user
            // message joins the conversation only once it provably fits.
            const request = requestFor(state, [...earlier, live]);
            if (request === undefined) {
              throw failure(
                "invalid-configuration",
                "The provider request exceeded the configured size limit.",
              );
            }
            state.transcripts.append(state.transcriptId, user);
            state.messages.splice(0, state.messages.length, ...earlier, live);
            state.pending = undefined;
            state.answered.clear();
            state.attempted = [];
            state.turn = input;
            // Must point at the exact message object placed in `state.messages`
            // so mid-turn automatic compaction finds the current turn boundary
            // even when attachments are present.
            state.turnMessage = live;
            state.steps = 0;
            state.selfCorrections = 0;
            state.blockedRounds = 0;
            state.agentText = undefined;
            state.compactedThisTurn = false;
            state.usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
            state.latestReportedUsage = undefined;
            state.estimatedCostUsd = 0;
            state.pricingBoundariesKnown = true;
            state.turnPrices.clear();
            state.acceptingSteering = true;
            void runStep(state, request);
          },
          catch: sanitizeFailure,
        }),
      steer: ({ sessionId, message }) =>
        Effect.promise(async () => {
          const state = sessions.get(String(sessionId));
          if (
            state === undefined ||
            state.stopped ||
            !state.acceptingSteering ||
            state.abortController?.signal.aborted ||
            state.steering.length >= 16 ||
            message.trim().length === 0 ||
            message.length > 4096
          )
            return "unsupported" as const;
          return await new Promise<"steered" | "unsupported">((resolve) =>
            state.steering.push({ text: message, resolve }),
          );
        }),
      ...(options.mode === THREAD_ROUTE.checkout
        ? {
            compact: ({ sessionId }) =>
              Effect.tryPromise({
                try: () => compactSession(stateFor(sessionId)),
                catch: sanitizeFailure,
              }),
          }
        : {}),
      interrupt: (sessionId) =>
        Effect.tryPromise({
          try: async () => {
            const state = stateFor(sessionId);
            if (state.inFlight === undefined || state.abortController === undefined) {
              throw failure("protocol", "Provider session has no in-flight turn.");
            }
            state.abortController.abort();
            await state.inFlight;
            // During the tool phase the request already settled, so nothing
            // else reports the cancellation; the calls the runner never
            // answered are closed here so the conversation stays valid.
            if (state.pending !== undefined) {
              // A journal write that fails here must drop the live session.
              // Clearing the turn in memory would discard the open step without
              // a durable results message, and leaving it in flight rejects
              // every later send. Resume rebuilds that step from the journal.
              try {
                closePendingStep(state);
              } catch (error) {
                release(state);
                throw error;
              }
              // The last report was the last request's alone. A turn of several
              // requests reports its whole cost once more, as completion does,
              // so a reader that keeps the latest report (the Code ledger)
              // records every request; one that sums per-request reports lets
              // this whole-turn report replace them, so nothing counts twice.
              const backgroundCharged = endBackgroundSummary(state);
              if (
                state.latestReportedUsage !== undefined &&
                (backgroundCharged ||
                  state.estimatedCostUsd === null ||
                  state.steps > 1 ||
                  state.compactedThisTurn)
              ) {
                emit(state, {
                  kind: "usage",
                  ...state.latestReportedUsage,
                  estimatedCostUsd: state.estimatedCostUsd,
                  ...(state.contextTokens === undefined
                    ? {}
                    : { contextTokens: state.contextTokens }),
                });
              }
              emit(state, { kind: "interrupted", message: "The provider request was cancelled." });
            }
            // The session and its conversation stay live, so the next send
            // continues this session instead of rebuilding it from the journal.
            settleTurnWithoutStopping(state);
          },
          catch: sanitizeFailure,
        }),
      stop: (sessionId) =>
        Effect.tryPromise({
          try: async () => {
            const state = sessions.get(String(sessionId));
            if (state === undefined) return;
            state.abortController?.abort();
            if (state.inFlight !== undefined) await state.inFlight;
            release(state);
          },
          catch: sanitizeFailure,
        }),
      answerApproval: () =>
        Effect.fail(failure("unsupported", "This provider does not support approval requests.")),
      answerUserInput: () =>
        Effect.fail(failure("unsupported", "This provider does not support user questions.")),
      answerTool: (input) =>
        Effect.try({
          try: () => {
            const state = stateFor(input.sessionId);
            const pending = state.pending;
            // A retried answer must not start a second continuation or send
            // the same result twice, even after its step has moved on.
            if (state.answered.has(input.requestId)) return undefined;
            if (state.tools.length === 0 && pending === undefined) {
              throw failure("unsupported", "This provider does not support app-managed tools.");
            }
            if (
              pending === undefined ||
              !pending.calls.some((call) => call.toolCallId === input.requestId)
            ) {
              throw failure("protocol", "The tool request is unknown.");
            }
            const call = pending.calls.find(
              (candidate) => candidate.toolCallId === input.requestId,
            );
            if (input.images?.length || input.questionFiles?.length) {
              pending.unsettled.add(input.requestId);
            } else {
              // Persist the settled tool result before mutating in-memory
              // answer tracking so a transient journal failure remains retryable.
              state.transcripts.settle(state.transcriptId, {
                toolCallId: input.requestId,
                resultJson: input.resultJson,
                isError: input.isError,
              });
            }
            pending.answers.set(input.requestId, input);
            state.answered.add(input.requestId);
            if (call?.toolName === "todo-write" && !input.isError) emitTaskList(state, call);
            if (!pending.calls.every((call) => pending.answers.has(call.toolCallId))) {
              return undefined;
            }
            refuseFilesThatDoNotFit(state, pending);
            settleFileAnswers(state, pending);
            advanceAfterResults(state);
            return undefined;
          },
          catch: sanitizeFailure,
        }).pipe(Effect.asVoid),
    };
  });
}

/**
 * A repository's own instruction files. They join the system prompt after
 * every other instruction, so the same files stay in the same place from turn
 * to turn, and keep a tag that says what they are: text from a checkout must
 * not read as Octant's or the person's own.
 */
function fromRepository(block: ProviderContextBlock): boolean {
  return block.kind === "repository-instructions";
}

/**
 * Instructions blocks, Octant's and skills', become the system prompt, joined
 * in the order they came so the prefix stays byte-stable from turn to turn;
 * every other block, including one-turn instructions, rides in the user message
 * as before.
 */
function inSystemPrompt(block: ProviderContextBlock): boolean {
  return block.kind === "instructions" || block.kind === "skill-instructions";
}

/**
 * The instructions the person wrote for Octant, then the review flows Octant
 * writes from the person's settings. They join the system prompt after
 * Octant's own instructions, in the order they came, so the harness, whose
 * endpoint models bring no prompt of their own, reads them as standing rules
 * rather than a message.
 */
function personWrittenInstructions(block: ProviderContextBlock): boolean {
  return (
    block.kind === "person-instructions" ||
    block.kind === "project-instructions" ||
    block.kind === "orchestration-instructions" ||
    block.kind === "harness-instructions" ||
    block.kind === "review-flows"
  );
}

export function splitInstructions(context: ReadonlyArray<ProviderContextBlock> | undefined): {
  readonly system: ReadonlyArray<string>;
  readonly rest: ReadonlyArray<ProviderContextBlock>;
} {
  const blocks = context ?? [];
  const repository = blocks.filter(fromRepository);
  return {
    system: [
      ...[...blocks.filter(inSystemPrompt), ...blocks.filter(personWrittenInstructions)].map(
        (block) => block.text,
      ),
      ...(repository.length === 0 ? [] : [renderProviderContextSections(repository)]),
    ],
    rest: blocks.filter(
      (block) =>
        !inSystemPrompt(block) && !personWrittenInstructions(block) && !fromRepository(block),
    ),
  };
}

export function composeSystem(
  instructions: ReadonlyArray<string>,
  tools: ReadonlyArray<ProviderToolDefinition>,
): string | undefined {
  // Chat, Work, Code, and child runs already send each offered tool's line as
  // an instruction; the guide adds only what they did not, so no tool is
  // described twice.
  const guide = nativeHarnessToolGuide(tools, instructions);
  const parts = [...instructions, ...(guide === undefined ? [] : [guide])];
  return parts.length === 0 ? undefined : parts.join("\n\n");
}

/** The tools a turn offers without those the person's blocked tools withhold. */
function withoutWithheld(
  tools: ReadonlyArray<ProviderToolDefinition>,
  withheld: ReadonlySet<string>,
): ReadonlyArray<ProviderToolDefinition> {
  return withheld.size === 0 ? tools : tools.filter((tool) => !withheld.has(tool.name));
}

/**
 * What the model reads when it asks for a tool the person blocked. One they
 * did not name went with `bash`, because it runs commands of its own, so it
 * names what was blocked rather than claim the person blocked it.
 */
function blockedToolResult(toolName: string, blockedTools: ReadonlyArray<string>): string {
  const blocked = blockedTools.includes(toolName)
    ? `${toolName} is blocked`
    : `${toolName} runs commands, and commands are blocked`;
  return JSON.stringify({
    error: "tool-blocked",
    message: `${blocked} for Octant Harness in Octant Settings › Permissions › Blocked tools. Do not call it again. Go on without it, or tell the person what you need it for.`,
  });
}

/**
 * Why a tool call the model made cannot be run, as the error result that goes
 * back to the model, or undefined when the call is well formed. A call whose
 * id repeats would let one answer satisfy several calls, a tool the turn never
 * offered has no authority behind it, and arguments that are not JSON cannot
 * be decoded; each goes back as an error the model can correct. Arguments are
 * never replaced by an empty object — the exact bytes the model sent are what
 * is refused.
 */
function toolCallProblem(
  turn: Pick<SessionState, "tools" | "blockedTools" | "withheldTools">,
  call: NativeHarnessTranscriptToolCall,
  idCounts: ReadonlyMap<string, number>,
): { readonly kind: "malformed" | "blocked"; readonly resultJson: string } | undefined {
  const malformed = (problem: Readonly<Record<string, unknown>>) =>
    ({ kind: "malformed", resultJson: JSON.stringify(problem) }) as const;
  if ((idCounts.get(call.toolCallId) ?? 0) > 1) {
    // One answer could satisfy several calls, so no call in a step that
    // reuses an id can run; every one of them goes back as an error.
    return malformed({
      error: "The tool call id was reused within this step.",
      toolCallId: call.toolCallId,
    });
  }
  if (turn.withheldTools.has(call.toolName)) {
    return { kind: "blocked", resultJson: blockedToolResult(call.toolName, turn.blockedTools) };
  }
  if (!turn.tools.some((tool) => tool.name === call.toolName)) {
    return malformed({
      error: `No tool named "${call.toolName}" was offered.`,
      tool: call.toolName,
    });
  }
  try {
    JSON.parse(call.argumentsJson);
  } catch {
    return malformed({
      error: "arguments were not valid JSON",
      arguments: call.argumentsJson.slice(0, 512),
    });
  }
  return undefined;
}

/**
 * The conversation a resume continues from. A step the process stopped in
 * the middle of is closed first: each call that never settled gets an honest
 * interrupted result, journaled like any other, so the model reads what
 * happened and every call is followed by its result as both protocols require.
 */
function closeOpenStep(
  transcriptId: ProviderSessionId,
  transcript: NativeHarnessTranscript,
  transcripts: NativeHarnessTranscriptStore,
): NativeHarnessMessage[] {
  const messages: NativeHarnessMessage[] = [...transcript.messages];
  const open = transcript.openStep;
  if (open === undefined) return messages;
  const settled = new Map(open.settled.map((result) => [result.toolCallId, result]));
  for (const result of interruptedResults(
    open.calls.filter((call) => !settled.has(call.toolCallId)),
  )) {
    transcripts.settle(transcriptId, result);
    settled.set(result.toolCallId, result);
  }
  messages.push({
    role: "assistant",
    text: "",
    toolResults: open.calls.flatMap((call) => {
      const result = settled.get(call.toolCallId);
      return result === undefined ? [] : [result];
    }),
  });
  return messages;
}

/** Where each turn of a conversation begins: the plain user message `send` journals for it. */
function turnStarts(messages: ReadonlyArray<NativeHarnessMessage>): ReadonlyArray<number> {
  return messages.flatMap((message, index) => (isPlainUserMessage(message) ? [index] : []));
}

/**
 * The summary as the model reads it. It says how much of the session it
 * stands for, so the lead knows those turns are out of view rather than
 * taking the summary for everything that happened.
 */
function compactionSummaryMessage(
  compaction: NativeHarnessTranscriptCompaction,
  mode: ThreadRoute,
): NativeHarnessMessage {
  const replaced =
    compaction.turns === 1
      ? "The first turn of this session was summarized and is"
      : `The first ${compaction.turns} turns of this session were summarized and are`;
  return {
    role: "user",
    text: `${replaced} no longer shown in full. ${workStillReflected(mode)} Summary:\n\n${compaction.summary}`,
  };
}

const TODO_TASK_STATUS = {
  pending: "pending",
  "in-progress": "in-progress",
  done: "completed",
} as const;

function decodeTodoWrite(argumentsJson: string): NativeHarnessTodoWriteArguments | undefined {
  try {
    return Option.getOrUndefined(
      Schema.decodeUnknownOption(NativeHarnessTodoWriteArguments)(JSON.parse(argumentsJson)),
    );
  } catch {
    return undefined;
  }
}

/**
 * The task list a compaction carries: the arguments of the latest
 * `todo-write` that did not fail in the turns being summarized, or else the
 * list the earlier summary already carried. Undefined when there is none.
 */
function carriedTaskList(
  earlier: NativeHarnessTranscriptCompaction | undefined,
  messages: ReadonlyArray<NativeHarnessMessage>,
): string | undefined {
  const failed = new Set(
    messages.flatMap((message) =>
      (message.toolResults ?? []).flatMap((result) => (result.isError ? [result.toolCallId] : [])),
    ),
  );
  const written = messages
    .flatMap((message) => message.toolCalls ?? [])
    .findLast((call) => call.toolName === "todo-write" && !failed.has(call.toolCallId));
  if (written !== undefined) return clipCompactionItem(written.argumentsJson);
  if (earlier === undefined) return undefined;
  const at = earlier.summary.lastIndexOf(TASK_LIST_LEAD);
  return at === -1 ? undefined : earlier.summary.slice(at + TASK_LIST_LEAD.length).trim();
}

/**
 * One item of a compaction request, at most `COMPACTION_ITEM_CHARACTERS` long.
 * A longer item keeps its opening and its end around a marker saying how much
 * was left out: a fresh Chat or Work session's first message carries the
 * host's planned history with the person's request at its end, and keeping
 * only the opening would summarize the session without that request.
 */
function clipCompactionItem(value: string): string {
  if (value.length <= COMPACTION_ITEM_CHARACTERS) return value;
  const marker = (omitted: number) => `\n[… ${omitted} characters omitted …]\n`;
  // The omitted count is below the whole length, so this marker is never shorter.
  const kept = COMPACTION_ITEM_CHARACTERS - marker(value.length).length;
  const head = Math.ceil(kept / 2);
  const tail = kept - head;
  return `${value.slice(0, head)}${marker(value.length - kept)}${value.slice(value.length - tail)}`;
}

/**
 * The conversation a request is built from once the transcript was compacted:
 * the summary in place of the turns it covers, then every later message. A
 * marker that cannot be placed on this transcript's turns is not applied, so
 * the conversation is sent whole rather than cut at a guess.
 */
function afterCompaction(
  messages: NativeHarnessMessage[],
  compaction: NativeHarnessTranscriptCompaction | undefined,
  mode: ThreadRoute,
): {
  readonly messages: NativeHarnessMessage[];
  readonly compaction: NativeHarnessTranscriptCompaction | undefined;
  /** The journal's number for the first message kept after the summary. */
  readonly journalOffset: number;
} {
  if (compaction === undefined) return { messages, compaction, journalOffset: 0 };
  const start = turnStarts(messages)[compaction.turns];
  if (start === undefined) return { messages, compaction: undefined, journalOffset: 0 };
  return {
    messages: [compactionSummaryMessage(compaction, mode), ...messages.slice(start)],
    compaction,
    journalOffset: start,
  };
}

/** The turns a compaction summarizes, as one text the summary request carries. */
function compactionMaterial(
  earlier: NativeHarnessTranscriptCompaction | undefined,
  messages: ReadonlyArray<NativeHarnessMessage>,
): string {
  const clip = clipCompactionItem;
  const lines: string[] = [];
  if (earlier !== undefined) lines.push(`Earlier summary: ${clip(earlier.summary)}`);
  for (const message of messages) {
    if (message.text.length > 0) {
      lines.push(`${message.role === "user" ? "User" : "Assistant"}: ${clip(message.text)}`);
    }
    for (const call of message.toolCalls ?? []) {
      lines.push(`Assistant called ${call.toolName}: ${clip(call.argumentsJson)}`);
    }
    for (const result of message.toolResults ?? []) {
      lines.push(
        `${result.isError ? "Tool error" : "Tool result"} for ${result.toolCallId}: ${clip(result.resultJson)}`,
      );
    }
  }
  return lines.join("\n\n");
}

function transcriptIdOf(cursor: ProviderResumeCursor): ProviderSessionId | undefined {
  try {
    return decodeProviderSessionId(cursor.value);
  } catch {
    return undefined;
  }
}

function interruptedResults(
  calls: ReadonlyArray<NativeHarnessTranscriptToolCall>,
): ReadonlyArray<NativeHarnessTranscriptToolResult> {
  return calls.map((call) => ({
    toolCallId: call.toolCallId,
    isError: true,
    resultJson: JSON.stringify(
      // A call that only reads can be made again with no harm; every
      // other tool may already have changed something, so the model is told
      // to check before it repeats one.
      toolEffectClass(call.toolName) === "read-only"
        ? {
            interrupted: true,
            replay: "safe",
            note: "This call was interrupted before it returned. It only reads, so you can call it again.",
          }
        : {
            interrupted: true,
            replay: "unsafe",
            note: "This call was interrupted before it returned. It may or may not have taken effect. Check the current state before you repeat it.",
          },
    ),
  }));
}

/**
 * The agent's text as it is delivered. Each request is one agent message, a
 * model puts no break at a message's edges, and a turn's deltas are joined
 * into one transcript, so an agent's note before a tool step and its text
 * after it read as one sentence ("I will list the files now.I saw 3 files.",
 * from a live turn). The first text of a later request in the turn therefore
 * opens a new paragraph, unless a line break is already there. The model's
 * own history keeps each message as it was sent.
 */
function withMessageBreak(state: SessionState, text: string): string {
  if (text.length === 0) return text;
  const previous = state.agentText;
  const separator =
    previous?.messageEnded === true && !previous.endsWithNewline && !text.startsWith("\n")
      ? "\n\n"
      : "";
  state.agentText = { messageEnded: false, endsWithNewline: text.endsWith("\n") };
  return `${separator}${text}`;
}

/**
 * The tool definitions in one fixed order, by name. The order a provider sees
 * is part of the request prefix its cache keys on, so the order a turn happens
 * to compose tools in (the harness set plus whatever else it offers) must
 * never reach the wire: two turns that offer the same tools then send the same
 * bytes, and a step reads the earlier steps from cache.
 */
export function sortToolDefinitionsByName(
  tools: ReadonlyArray<ProviderToolDefinition>,
): ReadonlyArray<ProviderToolDefinition> {
  return [...tools].sort((left, right) => {
    const leftName = String(left.name);
    const rightName = String(right.name);
    return leftName < rightName ? -1 : leftName > rightName ? 1 : 0;
  });
}

interface RequestFitting {
  readonly reduceOnce?: boolean | undefined;
  readonly journalNumberOf?: ((message: NativeHarnessMessage) => number | undefined) | undefined;
  /** The session's mode; absent, the note points at no folder. */
  readonly mode?: ThreadRoute | undefined;
  readonly repositoryText?: RepositoryText | undefined;
}

/**
 * Shrinks the request until the endpoint accepts its size, without touching
 * the conversation itself: first older tool results are
 * replaced by a marker, oldest first, then whole earlier exchanges are left
 * out behind a note. The latest message is never cut. Undefined means even
 * that does not fit.
 *
 * The text of a repository's instruction files goes too, and the prompt still
 * names them: once the conversation has nothing left to give where the text
 * was cut to this model's window, and before any of the conversation where it
 * was not.
 *
 * `reduceOnce` forces at least one step of the ladder even when the endpoint's
 * own size estimate says the request fits. It is used after the endpoint has
 * refused a request as too large: the estimate was wrong, so the request must
 * actually shrink before it is sent again. A step that would leave the request
 * as it was (a result already omitted, a note already in front) is skipped,
 * since the refused request may itself have been reduced already; resending
 * the same bytes would only be refused again.
 *
 * `journalNumberOf` gives a message's number in the journal. When the request
 * offers `journal-lookup`, the note names the journaled messages before the
 * first one kept, which is every message a cut can have left out. `mode` is
 * the session's; without it the note claims no files on disk.
 */
export function fitRequest(
  endpoint: Pick<NativeHarnessTransportSession, "fits">,
  request: NativeHarnessRequest,
  options?: RequestFitting,
): NativeHarnessRequest | undefined {
  if (options?.reduceOnce !== true && endpoint.fits(request)) return request;
  const without = withoutRepositoryText(request, options?.repositoryText);
  if (without === undefined || options?.repositoryText?.sized === true) {
    const shortened = shortenHistory(endpoint, request, options);
    if (shortened !== undefined || without === undefined) return shortened;
  }
  return endpoint.fits(without) ? without : shortenHistory(endpoint, without, options);
}

/** The request without the instruction files' text, or undefined when it carries none. */
function withoutRepositoryText(
  request: NativeHarnessRequest,
  text: RepositoryText | undefined,
): NativeHarnessRequest | undefined {
  return text === undefined || request.system === text.systemWithout
    ? undefined
    : { ...request, system: text.systemWithout };
}

/** The ladder over the conversation alone, which takes at least one step. */
function shortenHistory(
  endpoint: Pick<NativeHarnessTransportSession, "fits">,
  request: NativeHarnessRequest,
  options: RequestFitting | undefined,
): NativeHarnessRequest | undefined {
  const history = [...request.history];
  const fits = (candidate: ReadonlyArray<NativeHarnessMessage>) =>
    endpoint.fits({ ...request, history: candidate });
  for (let index = 0; index < history.length - 1; index += 1) {
    const message = history[index];
    if (message?.toolResults === undefined) continue;
    if (message.toolResults.every((result) => result.resultJson === OMITTED_RESULT_JSON)) continue;
    history[index] = {
      ...message,
      toolResults: message.toolResults.map((result) => ({
        toolCallId: result.toolCallId,
        resultJson: OMITTED_RESULT_JSON,
        isError: result.isError,
      })),
    };
    if (fits(history)) return { ...request, history };
  }
  // Leave out whole exchanges from the front. A cut only lands on a plain
  // user message so no tool result is separated from its call.
  const lookupOffered = request.tools.some((tool) => String(tool.name) === "journal-lookup");
  let start = 0;
  for (;;) {
    let next = start + 1;
    while (next < history.length - 1 && !isPlainUserMessage(history[next])) next += 1;
    if (next >= history.length - 1 && !isPlainUserMessage(history[next])) return undefined;
    start = next;
    const kept = history[start];
    const note = omittedHistoryNote(
      options?.mode,
      lookupOffered && kept !== undefined ? options?.journalNumberOf?.(kept) : undefined,
    );
    // Cutting only an earlier note and putting the same note back changes nothing.
    const unchanged = start === 1 && history[0]?.text === note;
    const candidate = [{ role: "user" as const, text: note }, ...history.slice(start)];
    if (!unchanged && fits(candidate)) return { ...request, history: candidate };
    if (start >= history.length - 1) return undefined;
  }
}

/** Whether fitting left whole earlier exchanges out of this request behind the note. */
function leftOutHistory(request: NativeHarnessRequest): boolean {
  const first = request.history[0];
  // The note may go on to name the journal numbers a lookup can read back.
  return isPlainUserMessage(first) && first?.text.startsWith(OMITTED_HISTORY_NOTE) === true;
}

function isPlainUserMessage(message: NativeHarnessMessage | undefined): boolean {
  return message?.role === "user" && message.toolResults === undefined;
}

/** The endpoint's own failure, saying why the turn found no other model to continue on. */
function withoutFallback(
  spent: ProviderFailure,
  reason: Extract<NativeHarnessLeadFallbackOutcome, { status: "none" }>["reason"],
): ProviderFailure {
  return { ...spent, message: `${spent.message} ${FALLBACK_REFUSAL_TEXT[reason]}` };
}

const FALLBACK_REFUSAL_TEXT = {
  "slot-empty": "No fallback model is configured.",
  "no-eligible-candidate": "No fallback model is ready.",
  "circuit-open": "Fallback is paused after repeated failures.",
  "approval-required": "Continuing on this role requires approval first.",
  "fallback-disabled": "Continuing on a fallback model is turned off for this role.",
  "no-other-model": "No other model is configured to continue on.",
  "not-routed": "No fallback model was available.",
  refused: "The fallback model cannot take this turn.",
} as const;

function sanitizeFailure(error: unknown): ProviderFailure {
  try {
    const decoded = decodeProviderFailure(error);
    return {
      category: decoded.category,
      message: decoded.message,
      ...(decoded.retryAfterMs === undefined ? {} : { retryAfterMs: decoded.retryAfterMs }),
    };
  } catch {
    return failure("provider-failed", "The provider request failed.");
  }
}

function failure(category: ProviderFailure["category"], message: string): ProviderFailure {
  return { category, message };
}

/**
 * Whether a step's request passes the person's compaction point, estimated as
 * the endpoints estimate fit: four characters of the request to a token.
 */
export function passesCompactionPoint(
  point: ProviderCompactionPoint | undefined,
  request: NativeHarnessRequest,
): boolean {
  if (point === undefined) return false;
  return requestTokenEstimate(request) >= point.tokens;
}

/**
 * The request as sent, ending with a note from Octant on how full the window
 * is, so the lead can checkpoint before a compaction without calling
 * `context-remaining` first. The note goes last, in its own user message,
 * because endpoints drop text beside tool results, and it is never kept in
 * the conversation, so the next request's prefix still matches this one and
 * its cache. The figure is the estimate the compaction point is judged by,
 * so "fills 80%" and "summarizes at 85%" mean the same arithmetic. With the
 * rule off the loop still summarizes a request that no longer fits, and the
 * note says that instead. A window nothing names gets no figure, as
 * `context-remaining` refuses one it cannot stand behind.
 */
function withWindowFill(
  contextWindow: number | undefined,
  point: ProviderCompactionPoint | undefined,
  request: NativeHarnessRequest,
): NativeHarnessRequest {
  if (contextWindow === undefined || contextWindow <= 0) return request;
  const filled = Math.min(100, Math.round((requestTokenEstimate(request) * 100) / contextWindow));
  const summarizes =
    point === undefined
      ? "Octant summarizes earlier turns only when a request no longer fits."
      : `Octant summarizes earlier turns once a request passes ${String(Math.round((point.tokens * 100) / point.contextWindow))}%.`;
  const note: NativeHarnessMessage = {
    role: "user",
    text: `[Note from Octant, not the user: this request fills about ${String(filled)}% of the model's ${windowSize(contextWindow)}-token window. ${summarizes}]`,
  };
  return { ...request, history: [...request.history, note] };
}

/** Four characters a token, as the endpoints estimate fit. */
function requestTokenEstimate(request: NativeHarnessRequest): number {
  return Math.ceil(JSON.stringify(request).length / 4);
}

function windowSize(tokens: number): string {
  if (tokens >= 1_000_000) return `${String(Math.round(tokens / 100_000) / 10)}M`;
  return `${String(Math.round(tokens / 1_000))}K`;
}

/** How much of the window one request filled: its input, cached reads and writes included. */
function requestContextTokens(usage: {
  readonly inputTokens: number;
  readonly cacheReadInputTokens?: number | undefined;
  readonly cacheWriteInputTokens?: number | undefined;
}): number {
  return usage.inputTokens + (usage.cacheReadInputTokens ?? 0) + (usage.cacheWriteInputTokens ?? 0);
}

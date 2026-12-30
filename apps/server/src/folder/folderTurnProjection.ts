import { THREAD_PROTOCOL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeAggregateVersion,
  decodeFolderThreadRewound,
  decodeFolderTurnAccepted,
  decodeFolderTurnLoopNoticed,
  decodeFolderTurnLoopStopped,
  decodeFolderTurnRequestId,
  decodeFolderTurnStallNoticed,
  decodeFolderTurnState,
  decodeFolderTurnUpdated,
  type ThreadId,
  type FolderThreadRewound,
  type FolderTurnAccepted,
  type FolderTurnLoopNoticed,
  type FolderTurnLoopStopped,
  type FolderTurnRequestId,
  type FolderTurnStallNoticed,
  type FolderTurnState,
  type FolderTurnUpdated,
  type ProjectId,
} from "@octant/contracts";
import {
  FOLDER_TURN_CAPABILITIES,
  decodeAgentResultSteered,
  decodeThreadMessageSteered,
} from "@octant/contracts";
import type {
  AgentResultSteered,
  HelperQuestionSteered,
  ThreadMessageSteered,
} from "@octant/contracts";
import { readableMessageSender } from "@octant/domain/message-sender-policy";
import {
  HELPER_QUESTION_STEERING_AGGREGATE_TYPE,
  helperQuestionSteeredFrom,
  withHelperQuestionSteered,
} from "../agentRun/helperQuestionSteeredRecord";
import {
  AGENT_RESULT_STEERED,
  AGENT_RESULT_STEERING_AGGREGATE_TYPE,
  withAgentResultSteered,
} from "../agentRun/agentResultSteeredRecord";
import {
  THREAD_MESSAGE_STEERED,
  THREAD_MESSAGE_STEERING_AGGREGATE_TYPE,
  withThreadMessageSteered,
} from "../messageQueue/threadMessageSteeredRecord";
import {
  hydrateJournalProjection,
  JOURNAL_HYDRATION_MAX_SCAN,
  type JournalHydrationEnvelope,
} from "../persistence/journalHydration";

/** Isolate the new receipt from event and caller object aliases; legacy rows retain their shape. */
function snapshotExternalInput(turn: FolderTurnState): FolderTurnState {
  return turn.externalInput === undefined
    ? turn
    : {
        ...turn,
        externalInput: Object.freeze({ ...turn.externalInput }),
      };
}

type FolderTurnEvent =
  | FolderTurnAccepted
  | FolderTurnUpdated
  | FolderTurnLoopNoticed
  | FolderTurnLoopStopped
  | FolderTurnStallNoticed
  | FolderThreadRewound;

/**
 * Rebuildable in-memory folder turn projection. Journaled turn-accepted and
 * turn-updated events rebuild durable transcript state after reconnect or
 * restart without a separate store.
 */
export class FolderTurnProjection {
  readonly #byRequest = new Map<FolderTurnRequestId, FolderTurnState>();
  readonly #byThread = new Map<string, FolderTurnRequestId[]>();
  // Accept, rewind and restore replace the order. Only an update can add
  // child observations without changing which turns belong to the thread.
  readonly #withoutChildren = new WeakSet<FolderTurnRequestId[]>();
  /** Every journaled rewind, by its id, so a retried rewind answers from it. */
  readonly #rewinds = new Map<string, FolderThreadRewound>();
  /**
   * Threads rewound since their last kept turn was accepted. The next turn
   * must not take up the session that turn ran on, which still holds the
   * removed turns; accepting a new turn ends it.
   */
  readonly #rewoundSinceLatest = new Set<string>();
  /**
   * The journal position of each thread's latest turn event. A thread's own
   * aggregate does not move when a turn runs, so this, not its version, is the
   * number a read cursor can be compared with. Rebuilt with the rest.
   */
  readonly #lastSequence = new Map<string, number>();
  /** Latest journal position observed for each individual turn request. */
  readonly #turnLastSequence = new Map<string, number>();
  /** Turns `applyJournaled` changed that `verifyJournaled` has not checked yet. */
  readonly #unverified = new Set<FolderTurnRequestId>();
  /**
   * Set once a live event that the journal already holds failed to apply, so
   * memory may now lack it. Such a projection is never saved as a snapshot: a
   * later start would read the gap as the journal's state.
   */
  #diverged = false;

  /** Notes a committed turn event of `threadId` at `sequence`; positions only move forward. */
  noteActivity(threadId: string, sequence: number, requestId?: string): void {
    if (sequence > (this.#lastSequence.get(threadId) ?? 0))
      this.#lastSequence.set(threadId, sequence);
    if (requestId !== undefined && sequence > (this.#turnLastSequence.get(requestId) ?? 0))
      this.#turnLastSequence.set(requestId, sequence);
  }

  lastSequenceOf(threadId: ThreadId): number | undefined {
    return this.#lastSequence.get(String(threadId));
  }

  turnLastSequenceOf(requestId: FolderTurnRequestId): number | undefined {
    return this.#turnLastSequence.get(String(requestId));
  }

  clear(): void {
    this.#lastSequence.clear();
    this.#turnLastSequence.clear();
    this.#byRequest.clear();
    this.#byThread.clear();
    this.#rewinds.clear();
    this.#rewoundSinceLatest.clear();
    this.#unverified.clear();
  }

  /** Whether memory still holds every live event applied to it; see `#diverged`. */
  get diverged(): boolean {
    return this.#diverged;
  }

  apply(
    event: FolderTurnEvent,
    options?: { readonly aggregateVersion?: number | undefined },
  ): void {
    this.#live(() => this.#apply(event, options?.aggregateVersion, false));
  }

  #live(change: () => void): void {
    try {
      change();
    } catch (error) {
      this.#diverged = true;
      throw error;
    }
  }

  /**
   * The whole projection as plain data for the folder turn snapshot. Each turn
   * is the checked turn memory holds; nothing here is copied deeply, so the
   * caller serializes it before memory moves on.
   */
  snapshotState(): FolderTurnProjectionState {
    return {
      turns: [...this.#byRequest.values()],
      threads: [...this.#byThread].map(([threadId, requestIds]) => [threadId, [...requestIds]]),
      rewinds: [...this.#rewinds.values()],
      rewoundSinceLatest: [...this.#rewoundSinceLatest],
      lastSequences: [...this.#lastSequence],
      turnLastSequences: [...this.#turnLastSequence],
    };
  }

  /**
   * Replaces the projection with a snapshot's state. Each turn and rewind is
   * decoded once, as `verifyJournaled` decodes each rebuilt turn, so a
   * restored turn is held to the same schema as a rebuilt one. Throws, leaving
   * the projection empty, when the state is not one `snapshotState` wrote.
   */
  restore(state: unknown): void {
    this.clear();
    try {
      const snapshot = readProjectionState(state);
      for (const turn of snapshot.turns) {
        const decoded = decodeFolderTurnState(turn);
        this.#byRequest.set(decoded.requestId, decoded);
      }
      for (const [threadId, requestIds] of snapshot.threads) {
        this.#byThread.set(
          threadId,
          requestIds.map((requestId) => decodeFolderTurnRequestId(requestId)),
        );
      }
      for (const rewind of snapshot.rewinds) {
        const decoded = decodeFolderThreadRewound(rewind);
        this.#rewinds.set(String(decoded.rewindId), decoded);
      }
      for (const threadId of snapshot.rewoundSinceLatest) this.#rewoundSinceLatest.add(threadId);
      for (const [threadId, sequence] of snapshot.lastSequences) {
        this.#lastSequence.set(threadId, sequence);
      }
      for (const [requestId, sequence] of snapshot.turnLastSequences) {
        this.#turnLastSequence.set(requestId, sequence);
      }
      if (this.#lastSequence.size > 0) {
        for (const [requestId, turn] of this.#byRequest) {
          if (
            this.#lastSequence.has(String(turn.threadId)) &&
            !this.#turnLastSequence.has(String(requestId))
          ) {
            throw new Error(
              "The folder turn snapshot is missing per-request sequence positions for stored turns.",
            );
          }
        }
      }
    } catch (error) {
      this.clear();
      throw error;
    }
  }

  /**
   * A full rebuild folds steered records into turns only after every turn
   * event, so a turn a rewind took out of its thread's order carries none of
   * them. A snapshot followed by a replay can hold one shown before the rewind
   * was journaled; this drops it so both paths read the same.
   */
  dropSteeredFromRewoundTurns(): void {
    const ordered = new Set<string>();
    for (const requestIds of this.#byThread.values()) {
      for (const requestId of requestIds) ordered.add(String(requestId));
    }
    for (const [requestId, turn] of this.#byRequest) {
      if (ordered.has(String(requestId))) continue;
      if (
        turn.steeredResults === undefined &&
        turn.steeredQuestions === undefined &&
        turn.steeredMessages === undefined
      )
        continue;
      const {
        steeredResults: _results,
        steeredQuestions: _questions,
        steeredMessages: _messages,
        ...kept
      } = turn;
      this.#byRequest.set(requestId, kept);
    }
  }

  /**
   * Applies an event that start-up replay read from the journal. The journal
   * has already decoded it with the schema registered for its name, so it is
   * not decoded again, and the turn is not checked after every event: call
   * `verifyJournaled` when the replay ends. With 6,000 threads, decoding each
   * event twice and checking the turn after each one was about a quarter of
   * the start-up work that grows with the store.
   */
  applyJournaled(event: FolderTurnEvent, aggregateVersion: number | undefined): void {
    this.#apply(event, aggregateVersion, true);
  }

  /**
   * Checks every turn rebuilt by `applyJournaled` against the turn schema and
   * keeps the checked copy, so the projection holds the same turns `apply`
   * would have built. Throws on the first turn the schema refuses, as `apply`
   * does.
   */
  verifyJournaled(): void {
    for (const requestId of this.#unverified) {
      const turn = this.#byRequest.get(requestId);
      if (turn !== undefined) this.#byRequest.set(requestId, decodeFolderTurnState(turn));
    }
    this.#unverified.clear();
  }

  #apply(event: FolderTurnEvent, aggregateVersion: number | undefined, journaled: boolean): void {
    // A live event's turn is checked as it is built; a replayed one once the replay ends.
    const checked: (turn: FolderTurnState) => FolderTurnState = journaled
      ? (turn) => {
          this.#unverified.add(turn.requestId);
          return turn;
        }
      : decodeFolderTurnState;
    if (event.kind === "turn-loop-noticed" || event.kind === "turn-loop-stopped") {
      const recorded = journaled
        ? event
        : event.kind === "turn-loop-noticed"
          ? decodeFolderTurnLoopNoticed(event)
          : decodeFolderTurnLoopStopped(event);
      const current = this.#byRequest.get(recorded.requestId);
      if (current === undefined) return;
      if (
        String(current.threadId) !== String(recorded.threadId) ||
        String(current.turnId) !== String(recorded.turnId)
      ) {
        return;
      }
      if (aggregateVersion !== undefined && current.version >= aggregateVersion) return;
      if (
        aggregateVersion === undefined &&
        current.loopNotice?.kind === recorded.kind &&
        current.loopNotice.toolName === recorded.toolName &&
        current.loopNotice.count === recorded.count &&
        current.loopNotice.occurredAt === recorded.occurredAt
      ) {
        return;
      }
      this.#byRequest.set(
        recorded.requestId,
        checked({
          ...current,
          loopNotice: {
            kind: recorded.kind,
            toolName: recorded.toolName,
            count: recorded.count,
            occurredAt: recorded.occurredAt,
          },
          version: decodeAggregateVersion(aggregateVersion ?? current.version + 1),
          updatedAt: recorded.occurredAt,
        }),
      );
      return;
    }
    if (event.kind === "turn-stall-noticed") {
      const recorded = journaled ? event : decodeFolderTurnStallNoticed(event);
      const current = this.#byRequest.get(recorded.requestId);
      if (current === undefined) return;
      if (
        String(current.threadId) !== String(recorded.threadId) ||
        String(current.turnId) !== String(recorded.turnId)
      ) {
        return;
      }
      if (aggregateVersion !== undefined && current.version >= aggregateVersion) return;
      if (
        aggregateVersion === undefined &&
        current.stallNotice?.idleMs === recorded.idleMs &&
        current.stallNotice.occurredAt === recorded.occurredAt
      ) {
        return;
      }
      this.#byRequest.set(
        recorded.requestId,
        checked({
          ...current,
          stallNotice: {
            kind: "turn-stall-noticed",
            idleMs: recorded.idleMs,
            occurredAt: recorded.occurredAt,
          },
          version: decodeAggregateVersion(aggregateVersion ?? current.version + 1),
          updatedAt: recorded.occurredAt,
        }),
      );
      return;
    }
    if (event.kind === "thread-rewound") {
      const rewound = journaled ? event : decodeFolderThreadRewound(event);
      if (this.#rewinds.has(String(rewound.rewindId))) return;
      this.#rewinds.set(String(rewound.rewindId), rewound);
      const threadKey = String(rewound.threadId);
      const removed = new Set(rewound.removedRequestIds.map(String));
      // The removed turns leave the thread's order only; their own records
      // stay readable by request, so a retried send of one answers as before.
      this.#byThread.set(
        threadKey,
        (this.#byThread.get(threadKey) ?? []).filter(
          (requestId) => !removed.has(String(requestId)),
        ),
      );
      this.#rewoundSinceLatest.add(threadKey);
      return;
    }
    if (event.kind === "turn-accepted") {
      const accepted = journaled ? event : decodeFolderTurnAccepted(event);
      const existing = this.#byRequest.get(accepted.requestId);
      const acceptedVersion = aggregateVersion ?? 1;
      if (existing !== undefined && existing.version >= acceptedVersion) return;
      const turn = checked({
        ...(accepted.toolCatalogHandoff === undefined
          ? {}
          : { toolCatalogHandoff: accepted.toolCatalogHandoff }),
        ...(accepted.freshContext === true ? { freshContext: true } : {}),
        requestId: accepted.requestId,
        threadId: accepted.threadId,
        turnId: accepted.turnId,
        projectId: accepted.projectId,
        authority: accepted.authority,
        providerSessionId: accepted.providerSessionId,
        ...(accepted.resumeCursor === undefined ? {} : { resumeCursor: accepted.resumeCursor }),
        ...(accepted.handoff === undefined ? {} : { handoff: accepted.handoff }),
        ...(accepted.externalInput === undefined ? {} : { externalInput: accepted.externalInput }),
        ...(accepted.carriedFrom === undefined ? {} : { carriedFrom: accepted.carriedFrom }),
        status: "accepted",
        prompt: accepted.prompt,
        ...(accepted.sideChatReturns === undefined
          ? {}
          : { sideChatReturns: accepted.sideChatReturns }),
        ...(accepted.threadMentionIds === undefined
          ? {}
          : { threadMentionIds: accepted.threadMentionIds }),
        ...(accepted.trackerMentions === undefined
          ? {}
          : { trackerMentions: accepted.trackerMentions }),
        transcript: [{ role: "user", text: accepted.prompt }],
        ...(accepted.attachments === undefined || accepted.attachments.length === 0
          ? {}
          : { attachments: accepted.attachments }),
        ...(accepted.describedImages === undefined
          ? {}
          : { describedImages: accepted.describedImages }),
        ...(accepted.inputReceipt === undefined ? {} : { inputReceipt: accepted.inputReceipt }),
        ...(accepted.extensionSelections === undefined || accepted.extensionSelections.length === 0
          ? {}
          : { extensionSelections: accepted.extensionSelections }),
        capabilities: accepted.capabilities,
        ...(accepted.delivery === undefined ? {} : { delivery: accepted.delivery }),
        ...(accepted.sender === undefined
          ? {}
          : { sender: readableMessageSender(accepted.sender, accepted.prompt) }),
        version: decodeAggregateVersion(acceptedVersion),
        acceptedAt: accepted.acceptedAt,
        updatedAt: accepted.acceptedAt,
      });
      this.#byRequest.set(accepted.requestId, snapshotExternalInput(turn));
      const threadKey = String(accepted.threadId);
      this.#rewoundSinceLatest.delete(threadKey);
      const order = this.#byThread.get(threadKey) ?? [];
      if (!order.includes(accepted.requestId)) {
        this.#byThread.set(threadKey, [...order, accepted.requestId]);
      }
      return;
    }

    const updated = journaled ? event : decodeFolderTurnUpdated(event);
    const current = this.#byRequest.get(updated.requestId);
    if (current === undefined) return;
    if (
      String(current.threadId) !== String(updated.threadId) ||
      String(current.turnId) !== String(updated.turnId)
    ) {
      return;
    }
    if (aggregateVersion !== undefined && current.version >= aggregateVersion) return;
    const transcript =
      updated.transcript ??
      ([
        { role: "user", text: current.prompt },
        ...(updated.response === undefined
          ? []
          : [
              {
                role: "assistant" as const,
                text: updated.response,
                status: updated.status,
              },
            ]),
      ] as FolderTurnState["transcript"]);
    const next = checked({
      ...current,
      ...(updated.resumeCursor === undefined ? {} : { resumeCursor: updated.resumeCursor }),
      status: updated.status,
      ...(updated.response === undefined ? {} : { response: updated.response }),
      transcript,
      ...(updated.wroteFiles === undefined ? {} : { wroteFiles: updated.wroteFiles }),
      ...(updated.tasks === undefined ? {} : { tasks: updated.tasks }),
      ...(updated.toolSteps === undefined ? {} : { toolSteps: updated.toolSteps }),
      ...(updated.toolStepsTruncated === undefined
        ? {}
        : { toolStepsTruncated: updated.toolStepsTruncated }),
      ...(updated.toolStepsSkipped === undefined
        ? {}
        : { toolStepsSkipped: updated.toolStepsSkipped }),
      ...(updated.reasoningMs === undefined ? {} : { reasoningMs: updated.reasoningMs }),
      ...(updated.strictKept === undefined ? {} : { strictKept: updated.strictKept }),
      ...(updated.childObservations === undefined
        ? {}
        : { childObservations: updated.childObservations }),
      ...(updated.failure === undefined ? { failure: undefined } : { failure: updated.failure }),
      version: decodeAggregateVersion(aggregateVersion ?? current.version + 1),
      updatedAt: updated.updatedAt,
    });
    this.#byRequest.set(updated.requestId, next);
    if (next.childObservations !== undefined) {
      const order = this.#byThread.get(updated.threadId);
      if (order !== undefined) this.#withoutChildren.delete(order);
    }
  }

  /**
   * A finished child's result steered into one of this thread's turns while
   * it ran. It leaves the turn's version alone: the steering record is its
   * own aggregate, and the turn's writers check the turn's version. A record
   * for a turn of another thread, or one already shown, changes nothing.
   */
  applySteered(record: AgentResultSteered): void {
    this.#live(() => {
      const requestId = this.#byThread
        .get(String(record.threadId))
        ?.find((candidate) => String(candidate) === record.turnKey);
      const current = requestId === undefined ? undefined : this.#byRequest.get(requestId);
      if (current === undefined) return;
      const steeredResults = withAgentResultSteered(current.steeredResults, record);
      if (steeredResults === current.steeredResults) return;
      this.#byRequest.set(current.requestId, decodeFolderTurnState({ ...current, steeredResults }));
    });
  }

  /** A helper's question steered into one of this thread's turns; see `applySteered`. */
  applySteeredQuestion(record: HelperQuestionSteered): void {
    this.#live(() => {
      const requestId = this.#byThread
        .get(String(record.threadId))
        ?.find((candidate) => String(candidate) === record.turnKey);
      const current = requestId === undefined ? undefined : this.#byRequest.get(requestId);
      if (current === undefined) return;
      const steeredQuestions = withHelperQuestionSteered(current.steeredQuestions, record);
      if (steeredQuestions === current.steeredQuestions) return;
      this.#byRequest.set(
        current.requestId,
        decodeFolderTurnState({ ...current, steeredQuestions }),
      );
    });
  }

  /**
   * A message the person sent while one of this thread's turns ran, which the
   * runtime took into it. Like a steered result, it leaves the turn's version
   * alone, and a record already shown changes nothing.
   */
  applySteeredMessage(record: ThreadMessageSteered): void {
    this.#live(() => {
      const requestId = this.#byThread
        .get(String(record.threadId))
        ?.find((candidate) => String(candidate) === record.turnKey);
      const current = requestId === undefined ? undefined : this.#byRequest.get(requestId);
      if (current === undefined) return;
      const steeredMessages = withThreadMessageSteered(current.steeredMessages, record);
      if (steeredMessages === current.steeredMessages) return;
      this.#byRequest.set(
        current.requestId,
        decodeFolderTurnState({ ...current, steeredMessages }),
      );
    });
  }

  lookup(requestId: FolderTurnRequestId): FolderTurnState | undefined {
    const turn = this.#byRequest.get(decodeFolderTurnRequestId(requestId));
    return turn === undefined ? undefined : snapshotExternalInput(turn);
  }

  /** Whether the thread was rewound since its last kept turn was accepted. */
  rewoundSinceLatest(threadId: ThreadId): boolean {
    return this.#rewoundSinceLatest.has(String(threadId));
  }

  /** A journaled rewind, by its id. */
  rewind(rewindId: string): FolderThreadRewound | undefined {
    return this.#rewinds.get(rewindId);
  }

  latestForThread(threadId: ThreadId): FolderTurnState | undefined {
    const requestId = this.#byThread.get(String(threadId))?.at(-1);
    const turn = requestId === undefined ? undefined : this.#byRequest.get(requestId);
    return turn === undefined ? undefined : snapshotExternalInput(turn);
  }

  /** Check the live projection without copying every turn for every sidebar row. */
  hasChildObservations(threadId: ThreadId): boolean {
    const order = this.#byThread.get(threadId);
    if (order === undefined || this.#withoutChildren.has(order)) return false;
    if (order.some((requestId) => this.#byRequest.get(requestId)?.childObservations !== undefined))
      return true;
    this.#withoutChildren.add(order);
    return false;
  }

  listForThread(threadId: ThreadId): ReadonlyArray<FolderTurnState> {
    const order = this.#byThread.get(String(threadId)) ?? [];
    return order
      .map((requestId) => this.lookup(requestId))
      .filter((turn): turn is FolderTurnState => turn !== undefined);
  }

  listForProject(projectId: ProjectId): ReadonlyArray<FolderTurnState> {
    return [...this.#byRequest.values()]
      .filter((turn) => String(turn.projectId) === String(projectId))
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .map(snapshotExternalInput);
  }

  /**
   * A host restart ends every turn the journal still reads as running: nothing
   * is left that could finish it. Such a turn settles as interrupted, as a Code
   * turn does, so the thread takes its next message instead of waiting on a
   * runtime that is gone. A turn already `waiting` on a provider usage limit
   * waits on the reset, not on a runtime, so the restart leaves it alone.
   * Settling a settled turn changes nothing, so a rebuild reads the same.
   *
   * Returns the turns this restart cut off, each with the settlement to
   * journal: once journaled, a later start reads the turn as settled and does
   * not count it as cut off again.
   */
  /**
   * Computes the restart settlements for every turn the journal still reads as
   * running without mutating in-memory state, so callers can journal each
   * settlement before advancing memory.
   */
  pendingRestartSettlements(
    updatedAt: string,
    ownedByWorkflowRun: (turn: FolderTurnState) => boolean = () => false,
  ): ReadonlyArray<FolderTurnCutOffByRestart> {
    const cutOff: FolderTurnCutOffByRestart[] = [];
    for (const [requestId, turn] of this.#byRequest) {
      if (turn.status !== "accepted" && turn.status !== "running" && turn.status !== "waiting") {
        continue;
      }
      if (turn.status === "waiting" && turn.failure?.usageLimit !== undefined) continue;
      const reachedRuntime = turn.status !== "accepted";
      const failure = {
        category: "interrupted" as const,
        message: ownedByWorkflowRun(turn)
          ? WORKFLOW_RESTART_INTERRUPTED_MESSAGE
          : RESTART_INTERRUPTED_MESSAGE,
        cause: reachedRuntime ? ("restart" as const) : ("restart-before-provider" as const),
      };
      const transcript = [
        { role: "user" as const, text: turn.prompt },
        { role: "assistant" as const, text: turn.response ?? "", status: "interrupted" as const },
      ];
      cutOff.push({
        threadId: turn.threadId,
        requestId,
        reachedRuntime,
        journaledVersion: turn.version,
        settlement: decodeFolderTurnUpdated({
          kind: "turn-updated",
          requestId,
          threadId: turn.threadId,
          turnId: turn.turnId,
          status: "failed",
          failure,
          transcript,
          updatedAt,
        }),
      });
    }
    return cutOff;
  }

  markInterruptedOnRestart(updatedAt: string): ReadonlyArray<FolderTurnCutOffByRestart> {
    const cutOff = this.pendingRestartSettlements(updatedAt);
    for (const item of cutOff) {
      const turn = this.#byRequest.get(item.requestId);
      if (turn === undefined) continue;
      this.#byRequest.set(
        item.requestId,
        decodeFolderTurnState({
          ...turn,
          status: "failed",
          failure: item.settlement.failure,
          transcript: item.settlement.transcript ?? turn.transcript,
          version: item.journaledVersion + 1,
          updatedAt,
          capabilities: turn.capabilities ?? FOLDER_TURN_CAPABILITIES,
        }),
      );
    }
    return cutOff;
  }
}

/** The folder turn projection's whole state, as `snapshotState` gives it. */
export interface FolderTurnProjectionState {
  readonly turns: ReadonlyArray<FolderTurnState>;
  readonly threads: ReadonlyArray<readonly [string, ReadonlyArray<FolderTurnRequestId>]>;
  readonly rewinds: ReadonlyArray<FolderThreadRewound>;
  readonly rewoundSinceLatest: ReadonlyArray<string>;
  readonly lastSequences: ReadonlyArray<readonly [string, number]>;
  readonly turnLastSequences: ReadonlyArray<readonly [string, number]>;
}

/**
 * The shape of a saved state, checked by hand: the turns and rewinds in it are
 * decoded by their own schemas in `restore`, and the rest is ids and numbers.
 */
function readProjectionState(state: unknown): {
  readonly turns: ReadonlyArray<unknown>;
  readonly threads: ReadonlyArray<readonly [string, ReadonlyArray<string>]>;
  readonly rewinds: ReadonlyArray<unknown>;
  readonly rewoundSinceLatest: ReadonlyArray<string>;
  readonly lastSequences: ReadonlyArray<readonly [string, number]>;
  readonly turnLastSequences: ReadonlyArray<readonly [string, number]>;
} {
  const refused = () => new Error("The folder turn snapshot does not hold a projection state.");
  if (typeof state !== "object" || state === null) throw refused();
  const record = state as Readonly<Record<string, unknown>>;
  const { turns, threads, rewinds, rewoundSinceLatest, lastSequences, turnLastSequences } = record;
  const isString = (value: unknown): value is string => typeof value === "string";
  if (
    !Array.isArray(turns) ||
    !Array.isArray(rewinds) ||
    !Array.isArray(rewoundSinceLatest) ||
    !rewoundSinceLatest.every(isString) ||
    !Array.isArray(threads) ||
    !Array.isArray(lastSequences) ||
    !Array.isArray(turnLastSequences)
  )
    throw refused();
  const threadOrders: Array<readonly [string, ReadonlyArray<string>]> = [];
  for (const entry of threads as ReadonlyArray<unknown>) {
    if (!Array.isArray(entry) || entry.length !== 2) throw refused();
    const [threadId, requestIds] = entry as ReadonlyArray<unknown>;
    if (!isString(threadId) || !Array.isArray(requestIds) || !requestIds.every(isString))
      throw refused();
    threadOrders.push([threadId, requestIds]);
  }
  const sequences: Array<readonly [string, number]> = [];
  for (const entry of lastSequences as ReadonlyArray<unknown>) {
    if (!Array.isArray(entry) || entry.length !== 2) throw refused();
    const [threadId, sequence] = entry as ReadonlyArray<unknown>;
    if (!isString(threadId) || typeof sequence !== "number" || !Number.isSafeInteger(sequence))
      throw refused();
    sequences.push([threadId, sequence]);
  }
  const turnSequences: Array<readonly [string, number]> = [];
  for (const entry of turnLastSequences as ReadonlyArray<unknown>) {
    if (!Array.isArray(entry) || entry.length !== 2) throw refused();
    const [requestId, sequence] = entry as ReadonlyArray<unknown>;
    if (!isString(requestId) || typeof sequence !== "number" || !Number.isSafeInteger(sequence))
      throw refused();
    turnSequences.push([requestId, sequence]);
  }
  return {
    turns,
    threads: threadOrders,
    rewinds,
    rewoundSinceLatest,
    lastSequences: sequences,
    turnLastSequences: turnSequences,
  };
}

/**
 * A folder turn the previous host was running when it stopped. `reachedRuntime`
 * is false for a turn still only accepted: its provider was never started, so
 * nothing of it ever reached the provider.
 */
export interface FolderTurnCutOffByRestart {
  readonly threadId: ThreadId;
  readonly requestId: FolderTurnRequestId;
  readonly reachedRuntime: boolean;
  /** The turn's aggregate version before the settlement. */
  readonly journaledVersion: number;
  readonly settlement: FolderTurnUpdated;
}

/**
 * Journals each restart settlement before applying it to the in-memory
 * projection, so a failed or conflicted append never leaves memory ahead of
 * the journal stream. Returns only the turns whose settlement committed.
 */
export function settleFolderTurnsCutOffByRestart(input: {
  readonly projection: FolderTurnProjection;
  readonly journal: { readonly append: (request: unknown) => { readonly lastSequence: number } };
  readonly settledAt: string;
  readonly uuid: () => string;
  readonly actorId: string;
  /** Whether a workflow run owns the turn, so the person goes on from the run. */
  readonly ownedByWorkflowRun?: (turn: FolderTurnState) => boolean;
}): ReadonlyArray<FolderTurnCutOffByRestart> {
  const candidates = input.projection.pendingRestartSettlements(
    input.settledAt,
    input.ownedByWorkflowRun,
  );
  const settled: FolderTurnCutOffByRestart[] = [];
  for (const turn of candidates) {
    try {
      const committed = input.journal.append({
        aggregate: {
          aggregateType: THREAD_PROTOCOL.folderTurn,
          aggregateId: String(turn.requestId),
        },
        expectedVersion: turn.journaledVersion,
        events: [
          {
            eventId: input.uuid(),
            eventName: "thread.folder.turn-updated@1",
            eventVersion: 1,
            correlationId: input.uuid(),
            actor: { kind: "system", actorId: input.actorId },
            occurredAt: input.settledAt,
            payload: turn.settlement,
          },
        ],
      });
      input.projection.apply(turn.settlement, { aggregateVersion: turn.journaledVersion + 1 });
      // The listener that notes later turn events subscribes after this start
      // settles, so the settlement notes its own position, as a rebuild would.
      // Left at the turn's earlier row, a snapshot saved after it kept that
      // stale position at every later start.
      input.projection.noteActivity(
        String(turn.threadId),
        committed.lastSequence,
        String(turn.requestId),
      );
      settled.push(turn);
    } catch {
      // Left unjournaled, memory stays at the journaled state so the stream
      // version never diverges and a later start can settle it cleanly.
    }
  }
  return settled;
}

/**
 * Journals the settlement of each turn a restart cut off, as the system, so a
 * later start reads the turn as settled. A turn whose stream moved on since
 * the read keeps that stream as it is; the next start settles it then.
 */
export function journalFolderTurnRestartSettlements(
  journal: { readonly append: (input: unknown) => unknown },
  cutOff: ReadonlyArray<FolderTurnCutOffByRestart>,
  input: { readonly settledAt: string; readonly uuid: () => string; readonly actorId: string },
): void {
  for (const turn of cutOff) {
    try {
      journal.append({
        aggregate: {
          aggregateType: THREAD_PROTOCOL.folderTurn,
          aggregateId: String(turn.requestId),
        },
        expectedVersion: turn.journaledVersion,
        events: [
          {
            eventId: input.uuid(),
            eventName: "thread.folder.turn-updated@1",
            eventVersion: 1,
            correlationId: input.uuid(),
            actor: { kind: "system", actorId: input.actorId },
            occurredAt: input.settledAt,
            payload: turn.settlement,
          },
        ],
      });
    } catch {
      // Left unjournaled, the turn reads as cut off again at the next start,
      // which is what it read as before restarts were continued.
    }
  }
}

const RESTART_INTERRUPTED_MESSAGE =
  "Octant restarted while this turn was running, so it did not finish. Send a new message to continue.";

const WORKFLOW_RESTART_INTERRUPTED_MESSAGE =
  "Octant restarted while this turn was running, so it did not finish. Continue it from its workflow run.";

function applyFolderTurnEnvelope(
  projection: FolderTurnProjection,
  event: JournalHydrationEnvelope,
) {
  if (
    (event.aggregateType !== undefined && event.aggregateType !== THREAD_PROTOCOL.folderTurn) ||
    event.eventVersion !== 1
  ) {
    return;
  }
  const aggregateVersion =
    "aggregateVersion" in event && typeof event.aggregateVersion === "number"
      ? event.aggregateVersion
      : undefined;
  const payload = event.payload as { readonly threadId?: unknown; readonly requestId?: unknown };
  if (typeof payload.threadId === "string") {
    projection.noteActivity(
      payload.threadId,
      event.globalSequence,
      typeof payload.requestId === "string" ? payload.requestId : undefined,
    );
  }
  if (event.eventName === "thread.folder.turn-accepted@1") {
    projection.applyJournaled(event.payload as FolderTurnAccepted, aggregateVersion);
  } else if (event.eventName === "thread.folder.turn-updated@1") {
    projection.applyJournaled(event.payload as FolderTurnUpdated, aggregateVersion);
  } else if (event.eventName === "thread.folder.turn-loop-noticed@1") {
    projection.applyJournaled(event.payload as FolderTurnLoopNoticed, aggregateVersion);
  } else if (event.eventName === "thread.folder.turn-loop-stopped@1") {
    projection.applyJournaled(event.payload as FolderTurnLoopStopped, aggregateVersion);
  } else if (event.eventName === "thread.folder.turn-stall-noticed@1") {
    projection.applyJournaled(event.payload as FolderTurnStallNoticed, aggregateVersion);
  } else if (event.eventName === "thread.folder-rewound@1") {
    projection.applyJournaled(event.payload as FolderThreadRewound, aggregateVersion);
  }
}

export interface ScannedFolderTurns {
  readonly projection: FolderTurnProjection;
  readonly throughSequence: number;
  readonly count: number;
}

/**
 * Fold the folder turn stream during a full compatibility scan. Keep only the
 * projection, never a second copy of the journal. A failed fold must not
 * change compatibility or skip recovery. Fall back to ordinary replay, which
 * enforces the same scan bound and reports the original error.
 */
export function scanFolderTurns(maxScan = JOURNAL_HYDRATION_MAX_SCAN) {
  let projection: FolderTurnProjection | undefined = new FolderTurnProjection();
  let scanned = 0;
  let throughSequence = 0;
  return {
    accept(event: JournalHydrationEnvelope) {
      throughSequence = event.globalSequence;
      if (event.aggregateType !== THREAD_PROTOCOL.folderTurn || projection === undefined) return;
      if (++scanned > maxScan) {
        projection = undefined;
        return;
      }
      try {
        applyFolderTurnEnvelope(projection, event);
      } catch {
        projection = undefined;
      }
    },
    take(): ScannedFolderTurns | undefined {
      if (projection === undefined) return undefined;
      const result = { projection, throughSequence, count: scanned };
      projection = undefined;
      return result;
    },
  };
}

/**
 * Rebuilds the projection from the journal. `replay` returns the journal's
 * own rows, whose payloads the journal has decoded with the schema
 * registered for each event name, so the turn events are applied without
 * decoding them again and each rebuilt turn is checked once at the end.
 *
 * Given a snapshot the caller found valid for this journal, the projection
 * starts from its state and replays only the rows after its sequence. A state
 * that does not restore is set aside and the whole journal is replayed.
 */
export function hydrateFolderTurnProjectionFromJournal(input: {
  readonly replay: (cursor: {
    afterSequence: number;
    limit: number;
    aggregateType?: string;
  }) => ReadonlyArray<{
    readonly globalSequence: number;
    readonly aggregateType?: string;
    readonly aggregateVersion?: number;
    readonly eventName: string;
    readonly eventVersion: number;
    readonly payload: unknown;
  }>;
  readonly projection: FolderTurnProjection;
  readonly maxScan?: number;
  readonly snapshot?: { readonly throughSequence: number; readonly state: unknown };
  /** Every verified folder turn in the scanned prefix, before any steering. */
  readonly scannedTurns?: ScannedFolderTurns;
}): "ok" | "snapshot-required" {
  // A valid snapshot also covers earlier steering. An unrelated deletion
  // can clear the journal watermark without invalidating that snapshot.
  const scan =
    input.snapshot === undefined && input.scannedTurns?.projection === input.projection
      ? input.scannedTurns
      : undefined;
  if (!scan) input.projection.clear();
  let afterSequence = 0;
  let restored = false;
  if (input.snapshot !== undefined) {
    try {
      input.projection.restore(input.snapshot.state);
      afterSequence = input.snapshot.throughSequence;
      restored = true;
    } catch {
      // `restore` leaves the projection empty, so the journal rebuilds it whole.
    }
  }
  try {
    // Restart reconciliation can append after the compatibility scan. Only
    // the turn stream has a head start. Steering still replays from the start.
    const remaining = (input.maxScan ?? JOURNAL_HYDRATION_MAX_SCAN) - (scan?.count ?? 0);
    const turns =
      remaining < 0
        ? "snapshot-required"
        : hydrateJournalProjection({
            replay: input.replay,
            aggregateType: THREAD_PROTOCOL.folderTurn,
            maxScan: remaining,
            afterSequence: scan?.throughSequence ?? afterSequence,
            apply: (event) => applyFolderTurnEnvelope(input.projection, event),
          });
    if (turns !== "ok") {
      input.projection.clear();
      return turns;
    }
    input.projection.verifyJournaled();
    // Steered messages and results name turns the first pass already rebuilt.
    const messages = hydrateJournalProjection({
      replay: input.replay,
      aggregateType: THREAD_MESSAGE_STEERING_AGGREGATE_TYPE,
      ...(input.maxScan === undefined ? {} : { maxScan: input.maxScan }),
      afterSequence,
      apply: (event) => {
        if (
          (event.aggregateType !== undefined &&
            event.aggregateType !== THREAD_MESSAGE_STEERING_AGGREGATE_TYPE) ||
          event.eventName !== THREAD_MESSAGE_STEERED ||
          event.eventVersion !== 1
        ) {
          return;
        }
        const record = decodeThreadMessageSteered(event.payload);
        if (record.mode === THREAD_ROUTE.folder) input.projection.applySteeredMessage(record);
      },
    });
    if (messages !== "ok") {
      input.projection.clear();
      return messages;
    }
    const steeredResults = hydrateJournalProjection({
      replay: input.replay,
      aggregateType: AGENT_RESULT_STEERING_AGGREGATE_TYPE,
      ...(input.maxScan === undefined ? {} : { maxScan: input.maxScan }),
      afterSequence,
      apply: (event) => {
        if (
          (event.aggregateType !== undefined &&
            event.aggregateType !== AGENT_RESULT_STEERING_AGGREGATE_TYPE) ||
          event.eventName !== AGENT_RESULT_STEERED ||
          event.eventVersion !== 1
        ) {
          return;
        }
        const record = decodeAgentResultSteered(event.payload);
        input.projection.applySteered(record);
      },
    });
    if (steeredResults !== "ok") {
      input.projection.clear();
      return steeredResults;
    }
    const steeredQuestions = hydrateJournalProjection({
      replay: input.replay,
      aggregateType: HELPER_QUESTION_STEERING_AGGREGATE_TYPE,
      ...(input.maxScan === undefined ? {} : { maxScan: input.maxScan }),
      afterSequence,
      apply: (event) => {
        if (
          event.aggregateType !== undefined &&
          event.aggregateType !== HELPER_QUESTION_STEERING_AGGREGATE_TYPE
        )
          return;
        const record = helperQuestionSteeredFrom(event);
        if (record !== undefined) input.projection.applySteeredQuestion(record);
      },
    });
    if (steeredQuestions !== "ok") {
      input.projection.clear();
      return steeredQuestions;
    }
    if (restored) input.projection.dropSteeredFromRewoundTurns();
    return "ok";
  } catch (error) {
    input.projection.clear();
    throw error;
  }
}

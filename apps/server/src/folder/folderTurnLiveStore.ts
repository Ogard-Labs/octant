import {
  decodeFolderTurnStreamFrame,
  type ContextCompactionSettledRecord,
  type ThreadTaskProgressList,
  type ThreadToolStep,
  type TurnLoopNotice,
  type TurnStallNotice,
  type ThreadId,
  type FolderTurnRequestId,
  type FolderTurnState,
  type FolderTurnStreamFrame,
} from "@octant/contracts";

interface ThreadFrames {
  nextSequence: number;
  frames: FolderTurnStreamFrame[];
  /** Requests whose announced retry no frame has cleared yet. */
  readonly retrying: Set<string>;
  /** Releases a settled thread's replay frames once nobody has read them for a while. */
  release: ReturnType<typeof setTimeout> | undefined;
}

interface Subscriber {
  readonly queue: FolderTurnStreamFrame[];
  readonly signal: AbortSignal;
  readonly onAbort: () => void;
  resolve: (() => void) | undefined;
  closed: boolean;
}

const DEFAULT_MAX_FRAMES_PER_THREAD = 256;
const MAX_SUBSCRIBERS_PER_THREAD = 8;
/**
 * How many frames wait for one reader. As many as the feed itself keeps: a
 * phone reads the transcript and then asks for what followed it, so it starts
 * a whole round trip behind. At 32, a reply written quickly had already left
 * it that far behind, and every answer sent it back to read the transcript
 * again.
 */
const MAX_PENDING_SUBSCRIBER_FRAMES = DEFAULT_MAX_FRAMES_PER_THREAD;
/**
 * How long a settled turn's frames stay for a view that reconnects after the
 * turn ended. Settled threads kept up to 256 frames each for the life of the
 * process. Only the frames go: the thread's sequence stays, so a view that
 * asks from an older position is sent back to the transcript snapshot rather
 * than misreading a restarted sequence as continuous.
 */
export const SETTLED_REPLAY_RETENTION_MS = 60_000;

/**
 * Bounded process-local Work response feed.
 *
 * Durable transcript state remains in the journal projection. This feed only
 * removes the polling delay while a host process is alive; a gap or restart
 * explicitly sends the client back through the transcript snapshot.
 */
export class FolderTurnLiveStore {
  readonly #threads = new Map<ThreadId, ThreadFrames>();
  readonly #subscribers = new Map<ThreadId, Set<Subscriber>>();
  readonly #maxFramesPerThread: number;
  #closed = false;

  constructor(options: { readonly maxFramesPerThread?: number } = {}) {
    const maxFramesPerThread = options.maxFramesPerThread ?? DEFAULT_MAX_FRAMES_PER_THREAD;
    if (!Number.isSafeInteger(maxFramesPerThread) || maxFramesPerThread < 1) {
      throw new Error("Folder turn replay frame bound must be a positive safe integer.");
    }
    this.#maxFramesPerThread = maxFramesPerThread;
  }

  head(threadId: ThreadId): number {
    return (this.#threads.get(threadId)?.nextSequence ?? 1) - 1;
  }

  appendResponse(threadId: ThreadId, requestId: FolderTurnRequestId, text: string): void {
    if (this.#closed || text.length === 0) return;
    const state = this.#state(threadId);
    this.#publish(
      threadId,
      decodeFolderTurnStreamFrame({
        kind: "response-delta",
        sequence: state.nextSequence,
        threadId,
        requestId,
        text,
      }),
    );
  }

  appendRetry(
    threadId: ThreadId,
    requestId: FolderTurnRequestId,
    notice: {
      readonly attempt: number;
      readonly maxAttempts: number;
      readonly delayMs: number;
      readonly reason: "rate-limited" | "unavailable" | "stream-interrupted" | "empty-completion";
      readonly announcedAt: string;
    },
  ): void {
    if (this.#closed) return;
    const state = this.#state(threadId);
    state.retrying.add(String(requestId));
    this.#publish(
      threadId,
      decodeFolderTurnStreamFrame({
        kind: "provider-retry",
        sequence: state.nextSequence,
        threadId,
        requestId,
        attempt: notice.attempt,
        maxAttempts: notice.maxAttempts,
        delayMs: notice.delayMs,
        reason: notice.reason,
        announcedAt: notice.announcedAt,
      }),
    );
  }

  /** Says once that a retried request was answered; every later call is a no-op. */
  clearRetry(threadId: ThreadId, requestId: FolderTurnRequestId): void {
    if (this.#closed) return;
    const state = this.#state(threadId);
    if (!state.retrying.delete(String(requestId))) return;
    this.#publish(
      threadId,
      decodeFolderTurnStreamFrame({
        kind: "provider-retry-cleared",
        sequence: state.nextSequence,
        threadId,
        requestId,
      }),
    );
  }

  /** Publishes the provider's restated task list whole, so a late subscriber reads current state. */
  appendTasks(
    threadId: ThreadId,
    requestId: FolderTurnRequestId,
    tasks: ThreadTaskProgressList,
  ): void {
    if (this.#closed || tasks.length === 0) return;
    const state = this.#state(threadId);
    this.#publish(
      threadId,
      decodeFolderTurnStreamFrame({
        kind: "turn-tasks",
        sequence: state.nextSequence,
        threadId,
        requestId,
        tasks,
      }),
    );
  }

  /**
   * Publishes the one tool step that changed, or that the turn's list became
   * truncated. A subscriber that joins late, or falls behind the feed, reads
   * the whole list from the transcript snapshot it is sent back to.
   */
  appendToolStep(
    threadId: ThreadId,
    requestId: FolderTurnRequestId,
    change: {
      readonly step?: ThreadToolStep;
      readonly truncated: boolean;
      readonly skipped?: number;
      readonly reasoningMs?: number;
    },
  ): void {
    if (this.#closed) return;
    const state = this.#state(threadId);
    this.#publish(
      threadId,
      decodeFolderTurnStreamFrame({
        kind: "turn-tool-step",
        sequence: state.nextSequence,
        threadId,
        requestId,
        ...(change.step === undefined ? {} : { toolStep: change.step }),
        toolStepsTruncated: change.truncated,
        ...(change.skipped === undefined ? {} : { toolStepsSkipped: change.skipped }),
        ...(change.reasoningMs === undefined ? {} : { reasoningMs: change.reasoningMs }),
      }),
    );
  }

  appendLoopNotice(
    threadId: ThreadId,
    requestId: FolderTurnRequestId,
    notice: TurnLoopNotice,
  ): void {
    if (this.#closed) return;
    const state = this.#state(threadId);
    this.#publish(
      threadId,
      decodeFolderTurnStreamFrame({
        kind: notice.kind,
        sequence: state.nextSequence,
        threadId,
        requestId,
        notice,
      }),
    );
  }

  appendStallNotice(
    threadId: ThreadId,
    requestId: FolderTurnRequestId,
    notice: TurnStallNotice,
  ): void {
    if (this.#closed) return;
    const state = this.#state(threadId);
    this.#publish(
      threadId,
      decodeFolderTurnStreamFrame({
        kind: "turn-stall-noticed",
        sequence: state.nextSequence,
        threadId,
        requestId,
        notice,
      }),
    );
  }

  settle(threadId: ThreadId, turn: FolderTurnState): void {
    if (this.#closed) return;
    const state = this.#state(threadId);
    state.retrying.delete(String(turn.requestId));
    this.#publish(
      threadId,
      decodeFolderTurnStreamFrame({
        kind: "turn-settled",
        sequence: state.nextSequence,
        threadId,
        turn,
      }),
    );
    this.#scheduleRelease(threadId);
  }

  /** A compaction of the thread's session ended; its receipt or failure rides the feed. */
  settleCompaction(threadId: ThreadId, compaction: ContextCompactionSettledRecord): void {
    if (this.#closed) return;
    const state = this.#state(threadId);
    this.#publish(
      threadId,
      decodeFolderTurnStreamFrame({
        kind: "compaction-settled",
        sequence: state.nextSequence,
        threadId,
        compaction,
      }),
    );
  }

  /**
   * The thread's journaled transcript changed under every open view (a rewind
   * removed turns, or a running turn took a message the person steered into
   * it), so each subscriber reads it again. The frame takes a sequence of its
   * own, so a view that reconnects from before it replays it. Unlike a feed
   * that lost its place, the subscription stays open: no frame is missing, and
   * a host reader waiting for the running turn to settle still has to see it.
   */
  invalidate(threadId: ThreadId): void {
    if (this.#closed) return;
    const state = this.#state(threadId);
    this.#publish(
      threadId,
      decodeFolderTurnStreamFrame({
        kind: "snapshot-required",
        sequence: state.nextSequence,
        threadId,
      }),
    );
  }

  async *subscribe(input: {
    readonly threadId: ThreadId;
    readonly afterSequence: number;
    readonly signal: AbortSignal;
  }): AsyncGenerator<FolderTurnStreamFrame> {
    if (this.#closed || input.signal.aborted) return;
    const state = this.#state(input.threadId);
    const earliest = state.frames[0]?.sequence ?? state.nextSequence;
    if (input.afterSequence < earliest - 1 || input.afterSequence > this.head(input.threadId)) {
      yield this.#snapshotRequired(input.threadId);
      return;
    }
    const subscribers = this.#subscribers.get(input.threadId) ?? new Set();
    if (subscribers.size >= MAX_SUBSCRIBERS_PER_THREAD) {
      yield this.#snapshotRequired(input.threadId);
      return;
    }
    const replay = state.frames.filter((frame) => frame.sequence > input.afterSequence);
    if (replay.length > MAX_PENDING_SUBSCRIBER_FRAMES) {
      yield this.#snapshotRequired(input.threadId);
      return;
    }
    const subscriber: Subscriber = {
      queue: replay,
      signal: input.signal,
      onAbort: () => {
        subscriber.closed = true;
        subscriber.resolve?.();
      },
      resolve: undefined,
      closed: false,
    };
    subscribers.add(subscriber);
    this.#subscribers.set(input.threadId, subscribers);
    input.signal.addEventListener("abort", subscriber.onAbort, { once: true });
    try {
      for (;;) {
        if ((subscriber.closed && subscriber.queue.length === 0) || input.signal.aborted) return;
        const next = subscriber.queue.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }
        await new Promise<void>((resolve) => {
          subscriber.resolve = resolve;
        });
        subscriber.resolve = undefined;
      }
    } finally {
      input.signal.removeEventListener("abort", subscriber.onAbort);
      subscriber.closed = true;
      subscribers.delete(subscriber);
      if (subscribers.size === 0) {
        this.#subscribers.delete(input.threadId);
        this.#scheduleRelease(input.threadId);
      }
    }
  }

  close(): void {
    this.#closed = true;
    for (const state of this.#threads.values()) {
      if (state.release !== undefined) clearTimeout(state.release);
      state.release = undefined;
    }
    for (const [threadId, subscribers] of this.#subscribers) {
      for (const subscriber of subscribers) {
        subscriber.queue.length = 0;
        subscriber.queue.push(this.#snapshotRequired(threadId));
        subscriber.closed = true;
        subscriber.resolve?.();
      }
    }
  }

  #state(threadId: ThreadId): ThreadFrames {
    const existing = this.#threads.get(threadId);
    if (existing !== undefined) return existing;
    const created: ThreadFrames = {
      nextSequence: 1,
      frames: [],
      retrying: new Set(),
      release: undefined,
    };
    this.#threads.set(threadId, created);
    return created;
  }

  #publish(threadId: ThreadId, frame: FolderTurnStreamFrame): void {
    const state = this.#state(threadId);
    if (state.release !== undefined) {
      clearTimeout(state.release);
      state.release = undefined;
    }
    state.nextSequence = frame.sequence + 1;
    state.frames.push(frame);
    while (state.frames.length > this.#maxFramesPerThread) state.frames.shift();
    const subscribers = this.#subscribers.get(threadId);
    if (subscribers === undefined) return;
    for (const subscriber of subscribers) {
      if (subscriber.closed) continue;
      if (subscriber.queue.length >= MAX_PENDING_SUBSCRIBER_FRAMES) {
        subscriber.queue.length = 0;
        subscriber.queue.push(this.#snapshotRequired(threadId));
        subscriber.closed = true;
      } else {
        subscriber.queue.push(frame);
      }
      subscriber.resolve?.();
    }
  }

  #scheduleRelease(threadId: ThreadId): void {
    const state = this.#threads.get(threadId);
    if (
      this.#closed ||
      state === undefined ||
      state.release !== undefined ||
      state.frames.at(-1)?.kind !== "turn-settled" ||
      (this.#subscribers.get(threadId)?.size ?? 0) > 0
    )
      return;
    state.release = setTimeout(() => {
      state.release = undefined;
      if ((this.#subscribers.get(threadId)?.size ?? 0) > 0) return;
      if (state.frames.at(-1)?.kind !== "turn-settled") return;
      state.frames = [];
      state.retrying.clear();
    }, SETTLED_REPLAY_RETENTION_MS);
    state.release.unref?.();
  }

  #snapshotRequired(threadId: ThreadId): FolderTurnStreamFrame {
    return decodeFolderTurnStreamFrame({
      kind: "snapshot-required",
      sequence: this.head(threadId),
      threadId,
    });
  }
}

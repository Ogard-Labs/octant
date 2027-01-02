/**
 * Circulation for continuous goal loops.
 *
 * The loop service refuses to drive itself (see scheduleNextRound): a loop
 * that re-entered its own round would decide its own pacing, and a host that
 * wants work to stop would have nowhere to say so. This scheduler is that
 * host-side voice. It queues exactly one follow-up per thread and runs it on
 * the macrotask queue, so a round that schedules its successor cannot recurse
 * into it and a pause recorded between rounds is always observed.
 */
export class GoalLoopScheduler {
  readonly #advance: (threadId: string) => Promise<unknown>;
  readonly #queued = new Set<string>();
  /** The one round per thread that waits before it is tried. */
  readonly #waiting = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: { readonly advance: (threadId: string) => Promise<unknown> }) {
    this.#advance = options.advance;
  }

  /**
   * Queues the thread's next round, after `afterMs` when it is to wait. The
   * newest call counts: a loop a person resumes does not sit out an old wait.
   */
  schedule(threadId: string, afterMs = 0): void {
    this.dropWait(threadId);
    if (afterMs > 0) {
      const timer = setTimeout(() => {
        this.#waiting.delete(threadId);
        this.#take(threadId);
      }, afterMs);
      // A wait never keeps a host that is stopping alive.
      timer.unref();
      this.#waiting.set(threadId, timer);
      return;
    }
    if (this.#queued.has(threadId)) return;
    this.#queued.add(threadId);
    queueMicrotask(() => {
      this.#queued.delete(threadId);
      this.#take(threadId);
    });
  }

  /** Forgets a round that waits. One already queued is still taken. */
  dropWait(threadId: string): void {
    clearTimeout(this.#waiting.get(threadId));
    this.#waiting.delete(threadId);
  }

  #take(threadId: string): void {
    try {
      void this.#advance(threadId).catch(() => undefined);
    } catch {
      // An advance that throws synchronously still consumed its slot; a
      // later schedule() call is what resumes circulation, exactly as a
      // rejected round does.
    }
  }
}

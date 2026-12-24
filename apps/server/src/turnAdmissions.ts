/**
 * One per mode. Count queued and preparing starts before their first await
 * so a compaction, move or session change can see them. Concurrent checks
 * and retries are allowed. The mode still owns acceptance and running turns.
 */
export class TurnAdmissions<ThreadId extends string> {
  readonly #pending = new Map<string, number>();

  has(threadId: string): boolean {
    return this.#pending.has(threadId);
  }

  hold(threadId: ThreadId): () => void {
    this.#pending.set(threadId, (this.#pending.get(threadId) ?? 0) + 1);
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      const count = this.#pending.get(threadId);
      if (count === undefined || count === 1) this.#pending.delete(threadId);
      else this.#pending.set(threadId, count - 1);
    };
  }

  async track<Result>(threadId: ThreadId, prepare: () => Promise<Result>): Promise<Result> {
    const release = this.hold(threadId);
    try {
      return await prepare();
    } finally {
      release();
    }
  }
}

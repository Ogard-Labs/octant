import type { FolderTurnRequestId } from "@octant/contracts";

/**
 * Process-local token accounting for in-flight folder turns.
 *
 * The provider reports usage as a runtime event; the durable turn record is a
 * transcript contract and does not carry tokens. This store keeps the last
 * reported figures per request id long enough for a caller that is waiting on
 * the turn — the goal loop — to read what the provider actually reported.
 * It is deliberately not a database: a restart loses it, and a loop that cannot
 * see spend falls back to time and turn budgets, which are the ceilings
 * the goal loop already requires.
 */
export class FolderTurnUsageStore {
  readonly #byRequest = new Map<
    string,
    { readonly inputTokens: number; readonly outputTokens: number }
  >();
  readonly #capacity: number;

  constructor(options: { readonly capacity?: number } = {}) {
    this.#capacity = options.capacity ?? 1_024;
  }

  record(
    requestId: FolderTurnRequestId,
    usage: {
      readonly inputTokens: number;
      readonly outputTokens: number;
    },
  ): void {
    if (this.#byRequest.size >= this.#capacity) {
      const oldest = this.#byRequest.keys().next();
      if (!oldest.done) this.#byRequest.delete(oldest.value);
    }
    this.#byRequest.set(String(requestId), usage);
  }

  /** The figures last reported for a request, left in place for the reader that takes them. */
  peek(
    requestId: FolderTurnRequestId,
  ): { readonly inputTokens: number; readonly outputTokens: number } | undefined {
    return this.#byRequest.get(String(requestId));
  }

  take(
    requestId: FolderTurnRequestId,
  ): { readonly inputTokens: number; readonly outputTokens: number } | undefined {
    const key = String(requestId);
    const usage = this.#byRequest.get(key);
    this.#byRequest.delete(key);
    return usage;
  }
}

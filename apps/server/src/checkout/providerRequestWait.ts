import { Effect } from "effect";

/**
 * The approvals and questions of a turn's provider that wait for the person.
 * The runtime opens one as it is shown and settles it as it is answered; the
 * turn runner pauses its silence clock while any is open.
 */
export class ProviderRequestWait {
  /** Each open request, with the tool call it asks about when the provider named one. */
  readonly #open = new Map<string, string | undefined>();
  readonly #listeners = new Set<() => void>();

  open(requestId: string, toolCallId?: string): void {
    this.#open.set(requestId, toolCallId);
    this.#changed();
  }

  /** Answers how to open the request again, for an answer the provider could not take. */
  settle(requestId: string): () => void {
    const toolCallId = this.#open.get(requestId);
    if (this.#open.delete(requestId)) this.#changed();
    return () => this.open(requestId, toolCallId);
  }

  /**
   * A call that ended no longer waits for its approval: the provider settled
   * it by itself, by a rule it remembered or by withdrawing the request.
   */
  callEnded(toolCallId: string): void {
    for (const [requestId, asking] of this.#open) {
      if (asking === toolCallId) this.settle(requestId);
    }
  }

  /** Resolves while a request is open. */
  readonly begun: Effect.Effect<void> = this.#when(() => this.#open.size > 0);
  /** Resolves while none is open. */
  readonly ended: Effect.Effect<void> = this.#when(() => this.#open.size === 0);

  #when(holds: () => boolean): Effect.Effect<void> {
    return Effect.callback<void>((resume) => {
      if (holds()) return resume(Effect.void);
      const check = () => {
        if (!holds()) return;
        this.#listeners.delete(check);
        resume(Effect.void);
      };
      this.#listeners.add(check);
      return Effect.sync(() => this.#listeners.delete(check));
    });
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }
}

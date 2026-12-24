import { TurnAdmissions } from "./turnAdmissions";

/**
 * Host-side lifetime of a turn, scoped to its mode. Several callers can
 * prepare a send, but only one execution can own the thread. Stop and late
 * cleanup must refer to that execution, even after a retry or replacement.
 * The journal and the mode decide whether a start may be accepted.
 */
export class TurnOwnership<
  ThreadId extends string,
  ExecutionId extends string,
  Turn = AbortController,
> {
  readonly admissions = new TurnAdmissions<ThreadId>();
  readonly #active: Map<string, Turn>;
  readonly #executions = new Map<string, Turn>();

  constructor(shared?: {
    readonly active: Map<string, Turn>;
    readonly executionId: (turn: Turn) => ExecutionId;
  }) {
    // Code's authority checks read this same map throughout the handoff.
    this.#active = shared?.active ?? new Map();
    if (shared !== undefined)
      for (const turn of shared.active.values())
        this.#executions.set(shared.executionId(turn), turn);
  }

  get active(): ReadonlyMap<string, Turn> {
    return this.#active;
  }

  get executions(): ReadonlyMap<string, Turn> {
    return this.#executions;
  }

  turnUnderWay(threadId: string): boolean {
    return this.admissions.has(threadId) || this.#active.has(threadId);
  }

  current(threadId: string, executionId: string): Turn | undefined {
    const turn = this.#active.get(threadId);
    return turn === this.#executions.get(executionId) ? turn : undefined;
  }

  accept(threadId: ThreadId, executionId: ExecutionId, turn: Turn): void {
    // Modes handle competing requests before journal acceptance. Overwriting
    // either key afterwards would let a Stop reach the wrong provider.
    if (this.#active.has(threadId) || this.#executions.has(executionId))
      throw new Error("A live turn already owns this thread or execution.");
    this.#active.set(threadId, turn);
    this.#executions.set(executionId, turn);
  }

  release(threadId: ThreadId, executionId: ExecutionId, turn: Turn): void {
    if (this.current(threadId, executionId) !== turn) return;
    this.#active.delete(threadId);
    this.#executions.delete(executionId);
  }

  detachAll(): ReadonlyArray<Turn> {
    const active = [...this.#active.values()];
    this.#active.clear();
    this.#executions.clear();
    return active;
  }
}

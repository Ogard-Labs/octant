// One thing at a time with what this computer keeps for an account on Octant
// Connect: reading what is new there, and whatever a person asks for.

/** Somebody waits for it, so what goes on already must not keep them. */
const PATIENCE_MS = 30_000;

export class ConnectTurns<Failed extends string> {
  readonly #failed: () => Failed;
  readonly #patienceMs: number;
  #last: Promise<unknown> = Promise.resolve();
  #taken = 0;

  constructor({
    failed,
    patienceMs = PATIENCE_MS,
  }: {
    /**
     * Something went wrong on this computer itself, and what is in memory may
     * be ahead of the disk now. Answers what whoever asked for it is told.
     */
    readonly failed: () => Failed;
    /** Only tests shorten it. */
    readonly patienceMs?: number | undefined;
  }) {
    this.#failed = failed;
    this.#patienceMs = patienceMs;
  }

  /** The turn that was asked for last. */
  get last(): Promise<unknown> {
    return this.#last;
  }

  /** Whether something waits for what goes on now. */
  get isWaitedFor(): boolean {
    return this.#taken > 1;
  }

  take<A>(run: () => Promise<A>): Promise<A | Failed> {
    this.#taken += 1;
    const result = this.#last.then(async () => {
      try {
        return await run();
      } catch {
        return this.#failed();
      } finally {
        this.#taken -= 1;
      }
    });
    this.#last = result;
    return result;
  }

  /**
   * What a person waits for. It does not begin any more once `late` was the
   * answer. `before` is what goes first in any case.
   */
  async inTime<A, B>(
    late: B,
    run: () => Promise<A>,
    before: () => Promise<void> = async () => undefined,
  ): Promise<A | B | Failed> {
    let begun = false;
    let isLate = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<B>((resolve) => {
      timer = setTimeout(() => {
        if (begun) return;
        isLate = true;
        resolve(late);
      }, this.#patienceMs);
    });
    const done = this.take(async () => {
      await before();
      if (isLate) return late;
      begun = true;
      return await run();
    });
    try {
      return await Promise.race([done, waited]);
    } finally {
      clearTimeout(timer);
    }
  }
}

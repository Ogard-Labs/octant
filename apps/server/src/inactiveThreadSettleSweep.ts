import type { ThreadRoute } from "@octant/contracts";
import {
  inactiveSettleDue,
  type RestingThreadLifecycle,
  type ThreadSnoozeLike,
} from "@octant/domain/thread-completion-policy";
import { ConcurrencyConflict } from "./persistence/journalErrors";

/** Once an hour is plenty for a window measured in days. */
export const INACTIVE_THREAD_SETTLE_SWEEP_INTERVAL_MS = 60 * 60 * 1_000;

/**
 * Threads one batch of a pass settles before it hands the event loop back.
 * Every settle is a synchronous journal write on the host's one thread, as in
 * the archive sweep, so a first pass over thousands of quiet threads would
 * otherwise hold Stop and approval answers until it finished.
 */
export const INACTIVE_THREAD_SETTLE_SWEEP_BATCH = 50;

/** What a mode lends the sweep to decide cheaply, from its projections alone. */
export interface InactiveSettleCandidate {
  readonly id: string;
  readonly lifecycle: RestingThreadLifecycle;
  readonly completedAt?: string | undefined;
  readonly snooze?: ThreadSnoozeLike | undefined;
  readonly pinned?: boolean | undefined;
  readonly autoSettle?: "never" | undefined;
  readonly unsettledAt?: string | undefined;
  readonly coordinator?: boolean | undefined;
  /** The activity of a thread that never ran a turn or sent a message. */
  readonly createdAt: string;
}

export interface InactiveSettleInput {
  readonly afterDays: number;
  readonly now: string;
  /**
   * The thread's latest turn or message, read again when called. The service
   * calls it where it decides, with no wait before its write: the pass yields
   * between batches and awaits settles, so a turn can run after the pass read
   * the mode's activity.
   */
  readonly readLastActivityAt: () => string;
}

export type InactiveSettleOutcome =
  | { readonly status: "settled" }
  | { readonly status: "skipped"; readonly reason: string };

export interface InactiveThreadSettleSource {
  readonly mode: ThreadRoute;
  readonly threads: () => ReadonlyArray<InactiveSettleCandidate>;
  /**
   * The latest turn or message time of every thread of this mode, in one read.
   * A statement per thread would make the pass cost grow with the thread count.
   */
  readonly lastActivity: () => ReadonlyMap<string, string>;
  /** One thread's latest turn or message now, for the service's own check. */
  readonly lastActivityOf: (threadId: string) => string | undefined;
  /**
   * Holds the service cannot see: a queued message, a waiting wake-up, a
   * routine aimed at the thread, an open pull request the person keeps it for.
   */
  readonly held?: (threadId: string) => boolean;
  /** Re-decides against the authoritative record and the runtime, as the host. */
  readonly settle: (
    threadId: string,
    input: InactiveSettleInput,
  ) => InactiveSettleOutcome | Promise<InactiveSettleOutcome>;
}

export interface InactiveThreadSettleSweepOptions {
  readonly sources: ReadonlyArray<InactiveThreadSettleSource>;
  /** The person's choice, or `null` when the rule is off. */
  readonly afterDays: () => number | null;
  /** Epoch milliseconds. */
  readonly clock?: () => number;
  readonly intervalMs?: number;
  readonly batchSize?: number;
}

export interface InactiveThreadSettleSweepSummary {
  readonly settled: ReadonlyArray<{ readonly mode: ThreadRoute; readonly threadId: string }>;
  readonly skipped: ReadonlyArray<{
    readonly mode: ThreadRoute;
    readonly threadId: string;
    readonly reason: string;
  }>;
}

/**
 * The host's own timer for quiet threads: every pass settles the Chat, Work
 * and checkout threads that have had no turn or message for the number of days
 * Settings names. It runs on the host, so it runs while no window is open
 * (when Octant stays running in the background) and, as the first pass starts
 * with the host, catches up after a restart. Passes never overlap, a pass that
 * throws is dropped so the timer outlives it, and one thread's failure does
 * not end the pass.
 *
 * Only threads that pass the projections' cheap filter reach the activity read
 * or the service, so the runtime check never runs for a thread that is
 * settled, snoozed, pinned, set to Never, a coordinator or recently active.
 */
export class InactiveThreadSettleSweep {
  readonly #sources: ReadonlyArray<InactiveThreadSettleSource>;
  readonly #afterDays: InactiveThreadSettleSweepOptions["afterDays"];
  readonly #clock: () => number;
  readonly #intervalMs: number;
  readonly #batchSize: number;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running = false;
  #stopped = false;

  constructor(options: InactiveThreadSettleSweepOptions) {
    this.#sources = options.sources;
    this.#afterDays = options.afterDays;
    this.#clock = options.clock ?? (() => Date.now());
    this.#intervalMs = Math.max(
      options.intervalMs ?? INACTIVE_THREAD_SETTLE_SWEEP_INTERVAL_MS,
      1_000,
    );
    this.#batchSize = Math.max(options.batchSize ?? INACTIVE_THREAD_SETTLE_SWEEP_BATCH, 1);
  }

  /** Runs one pass now, then one per interval. Idempotent. */
  start(): void {
    if (this.#stopped || this.#timer !== undefined || this.#running) return;
    void this.#runPassThenSchedule();
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  /** One sweep over every mode's threads. Exposed so a test can drive it without the timer. */
  async pass(): Promise<InactiveThreadSettleSweepSummary> {
    const settled: Array<{ mode: ThreadRoute; threadId: string }> = [];
    const skipped: Array<{ mode: ThreadRoute; threadId: string; reason: string }> = [];
    const afterDays = this.#afterDays();
    if (afterDays === null) return { settled, skipped };
    const now = new Date(this.#clock()).toISOString();
    let examined = 0;
    for (const source of this.#sources) {
      const candidates = source
        .threads()
        .filter(
          (thread) =>
            thread.lifecycle === "active" &&
            thread.completedAt === undefined &&
            thread.snooze === undefined &&
            thread.pinned !== true &&
            thread.autoSettle !== "never" &&
            thread.coordinator !== true,
        );
      if (candidates.length === 0) continue;
      const activity = source.lastActivity();
      for (const thread of candidates) {
        const lastActivityAt = activity.get(thread.id) ?? thread.createdAt;
        if (
          !inactiveSettleDue({
            lifecycle: thread.lifecycle,
            completedAt: thread.completedAt,
            snooze: thread.snooze,
            pinned: thread.pinned === true,
            autoSettle: thread.autoSettle,
            lastActivityAt,
            unsettledAt: thread.unsettledAt,
            afterDays,
            now,
          })
        ) {
          continue;
        }
        if (examined > 0 && examined % this.#batchSize === 0) {
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
        examined += 1;
        if (this.#stopped) return { settled, skipped };
        if (source.held?.(thread.id) === true) {
          skipped.push({ mode: source.mode, threadId: thread.id, reason: "held" });
          continue;
        }
        let outcome: InactiveSettleOutcome;
        try {
          outcome = await source.settle(thread.id, {
            afterDays,
            now,
            readLastActivityAt: () => source.lastActivityOf(thread.id) ?? thread.createdAt,
          });
        } catch (error) {
          skipped.push({
            mode: source.mode,
            threadId: thread.id,
            reason: error instanceof ConcurrencyConflict ? "changed" : "failed",
          });
          continue;
        }
        if (outcome.status === "settled") settled.push({ mode: source.mode, threadId: thread.id });
        else skipped.push({ mode: source.mode, threadId: thread.id, reason: outcome.reason });
      }
    }
    return { settled, skipped };
  }

  async #runPassThenSchedule(): Promise<void> {
    this.#running = true;
    try {
      await this.pass();
    } catch {
      // One unreadable pass must not end the timer; the next interval retries.
    } finally {
      this.#running = false;
    }
    if (this.#stopped) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.#runPassThenSchedule();
    }, this.#intervalMs);
  }
}

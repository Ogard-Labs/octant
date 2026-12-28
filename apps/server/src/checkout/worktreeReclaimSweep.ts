import type {
  CodeCheckoutId,
  CodeCheckoutIdentity,
  ThreadWithCheckout,
  ThreadId,
  ProjectId,
} from "@octant/contracts";
import type { CodeWorktreeIgnoredFilesPolicy } from "@octant/contracts/checkout-threads";
import {
  hasAutomaticWorktreeCleanup,
  worktreeReclaimTriggers,
  type WorktreeCleanupChoices,
  type WorktreeReclaimTrigger,
} from "@octant/domain/code-worktree-cleanup-policy";
import type { ManagedWorktreeReceipt } from "./managedWorktreeReceiptStore";
import type { ManagedWorktreeReclaimResult } from "./managedWorktreeReclaim";

/** Once an hour is plenty for a window measured in days. */
export const WORKTREE_RECLAIM_SWEEP_INTERVAL_MS = 60 * 60 * 1_000;
/** Threads one batch looks at before it hands the event loop back. */
const BATCH = 10;

export interface WorktreeReclaimSweepOptions {
  /** The person's cleanup choices for a Project (or global when omitted); absent or empty means the sweep removes nothing. */
  readonly cleanup: (projectId?: ProjectId) => WorktreeCleanupChoices | undefined;
  /** Optional quick check across every Project override when global cleanup is off. */
  readonly hasAnyCleanup?: () => boolean;
  readonly threads: () => ReadonlyArray<ThreadWithCheckout>;
  readonly readCheckout: (checkoutId: CodeCheckoutId) => CodeCheckoutIdentity | undefined;
  readonly loadReceipt: (receiptId: string) => Promise<ManagedWorktreeReceipt | undefined>;
  /** Identifies threads owning a multi-repository worktree set, which automatic cleanup refuses. */
  readonly isWorktreeSetThread?: (threadId: ThreadId) => Promise<boolean>;
  /** Epoch milliseconds of the thread's latest journaled activity, when it has any. */
  readonly lastActivityAt: (threadId: ThreadId) => number | undefined;
  /**
   * Anything the host tracks may still be working in the thread's folder: a
   * turn, a child run, a debug session, a Project shell, a queued message or a
   * wake-up. Read again after the cleanup begins.
   */
  readonly threadHasWork: (threadId: ThreadId) => boolean;
  readonly reclaim: (
    input: Readonly<{
      receiptId: string;
      trigger: WorktreeReclaimTrigger;
      triggers?: ReadonlyArray<WorktreeReclaimTrigger> | undefined;
      ignoredFiles?: CodeWorktreeIgnoredFilesPolicy | undefined;
      isIdle: () => boolean;
    }>,
    signal: AbortSignal,
  ) => Promise<ManagedWorktreeReclaimResult>;
  readonly abandon: (
    receiptId: string,
    signal: AbortSignal,
  ) => Promise<ManagedWorktreeReclaimResult>;
  readonly clock?: () => number;
  readonly intervalMs?: number;
}

export type WorktreeReclaimSkipReason = "working" | "refused" | "failed" | "waiting";

export interface WorktreeReclaimSweepSummary {
  readonly reclaimed: ReadonlyArray<ThreadId>;
  /** Interrupted cleanups the person's choices no longer ask for, returned to working checkouts. */
  readonly abandoned: ReadonlyArray<ThreadId>;
  readonly skipped: ReadonlyArray<{
    readonly threadId: ThreadId;
    readonly reason: WorktreeReclaimSkipReason;
  }>;
}

/**
 * The host's timer for restorable worktree cleanup. A pass looks at every
 * managed worktree, removes the ones the person's choices qualify, and settles
 * a cleanup a restart interrupted. The cleanup service decides everything
 * about each folder; this only picks candidates, so a default install, where
 * no choice is on, removes nothing. Passes never overlap, and one thread's
 * failure leaves the rest of the pass running.
 */
export class WorktreeReclaimSweep {
  readonly #options: WorktreeReclaimSweepOptions;
  readonly #clock: () => number;
  readonly #intervalMs: number;
  readonly #abort = new AbortController();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #activePass: Promise<WorktreeReclaimSweepSummary> | undefined;
  #running = false;
  #stopped = false;
  /**
   * Whether a cleanup may be pending. True until one pass has looked, since a
   * restart can leave one, and again whenever a cleanup this pass touched was
   * not settled. Only this timer begins a cleanup, so with no choice on and
   * nothing pending a pass has nothing to find.
   */
  #mayHavePending = true;

  constructor(options: WorktreeReclaimSweepOptions) {
    this.#options = options;
    this.#clock = options.clock ?? (() => Date.now());
    this.#intervalMs = Math.max(options.intervalMs ?? WORKTREE_RECLAIM_SWEEP_INTERVAL_MS, 1_000);
  }

  /** Runs one pass now, then one per interval. Idempotent. */
  start(): void {
    if (this.#stopped || this.#timer !== undefined || this.#running) return;
    void this.#runThenSchedule();
  }

  stop(): void {
    this.#stopped = true;
    this.#abort.abort();
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  /**
   * Runs one cleanup pass on demand (for Settings › Worktrees › Run cleanup
   * now). Never overlaps with the periodic sweep: if a pass is already running,
   * awaits that pass and returns its summary.
   */
  async runNow(): Promise<WorktreeReclaimSweepSummary> {
    if (this.#stopped) return { reclaimed: [], abandoned: [], skipped: [] };
    if (this.#activePass !== undefined) return this.#activePass;
    this.#running = true;
    const active = this.pass().finally(() => {
      this.#running = false;
      this.#activePass = undefined;
    });
    this.#activePass = active;
    return active;
  }

  /** One pass. Exposed so a test can drive it without the timer. */
  async pass(): Promise<WorktreeReclaimSweepSummary> {
    const reclaimed: ThreadId[] = [];
    const abandoned: ThreadId[] = [];
    const skipped: Array<{ threadId: ThreadId; reason: WorktreeReclaimSkipReason }> = [];
    if (this.#stopped) return { reclaimed, abandoned, skipped };
    if (!this.#chosen() && !this.#mayHavePending) return { reclaimed, abandoned, skipped };
    let unsettled = false;
    let looked = 0;
    for (const thread of this.#options.threads()) {
      if (this.#stopped) break;
      if (looked > 0 && looked % BATCH === 0) await new Promise((resolve) => setImmediate(resolve));
      looked += 1;
      let readable = false;
      try {
        const checkout = this.#options.readCheckout(thread.checkoutId);
        if (checkout?.kind !== "managed-worktree") continue;
        // Restorable / automatic cleanup refuses multi-repository worktree sets.
        if (
          (thread.linkedCheckouts !== undefined && thread.linkedCheckouts.length > 0) ||
          (this.#options.isWorktreeSetThread !== undefined &&
            (await this.#options.isWorktreeSetThread(thread.id)))
        ) {
          skipped.push({ threadId: thread.id, reason: "refused" });
          continue;
        }
        const receipt = await this.#options.loadReceipt(String(checkout.ownershipReceiptId));
        readable = true;
        const resuming = receipt?.state === "cleanup-pending" && receipt.reclaim !== undefined;
        if (receipt === undefined || (receipt.state !== "ready" && !resuming)) continue;
        // The choices are read for each thread, not once for the pass: one turned
        // off while an earlier folder was being removed stops the rest.
        const triggers = this.#triggersNow(thread, receipt);
        const trigger = triggers[0];
        if (trigger === undefined) {
          if (!resuming) continue;
          // A cleanup was under way, and the person has since turned it off or
          // the thread has been used: the folder goes back to being the thread's.
          const settled = await this.#options.abandon(receipt.receiptId, this.#abort.signal);
          if (settled.status === "restored") abandoned.push(thread.id);
          else if (settled.status === "reclaimed") reclaimed.push(thread.id);
          else {
            unsettled = true;
            skipped.push({ threadId: thread.id, reason: "waiting" });
          }
          continue;
        }
        if (this.#options.threadHasWork(thread.id)) {
          unsettled ||= resuming;
          skipped.push({ threadId: thread.id, reason: "working" });
          continue;
        }
        const ignoredFiles = this.#options.cleanup(thread.projectId)?.ignoredFiles ?? "keep";
        const result = await this.#options.reclaim(
          {
            receiptId: receipt.receiptId,
            trigger,
            triggers,
            ignoredFiles,
            // Asked again right before the removal begins: quiet, and the
            // choice and ignored-files policy that qualified the folder still hold.
            isIdle: () =>
              !this.#options.threadHasWork(thread.id) &&
              this.#triggersNow(thread, receipt).includes(trigger) &&
              (this.#options.cleanup(thread.projectId)?.ignoredFiles ?? "keep") === ignoredFiles,
          },
          this.#abort.signal,
        );
        if (result.status === "reclaimed") reclaimed.push(thread.id);
        else {
          // A cleanup still pending, refused or not, is handed back by a later
          // pass when its choice no longer stands.
          if (resuming || result.status === "waiting" || result.status === "interrupted") {
            unsettled = true;
          }
          skipped.push({
            threadId: thread.id,
            reason:
              result.status === "refused"
                ? result.reason === "working"
                  ? "working"
                  : "refused"
                : "waiting",
          });
        }
      } catch {
        // A receipt that cannot be read says nothing about a pending cleanup.
        if (readable) unsettled = true;
        skipped.push({ threadId: thread.id, reason: "failed" });
      }
    }
    // A pass cut short by a stop has not looked at everything.
    this.#mayHavePending = unsettled || this.#stopped;
    return { reclaimed, abandoned, skipped };
  }

  /** Whether any cleanup choice is on (globally or on a Project override), read now. */
  #chosen(): boolean {
    if (this.#options.hasAnyCleanup !== undefined) return this.#options.hasAnyCleanup();
    return hasAutomaticWorktreeCleanup(this.#options.cleanup());
  }

  /** What qualifies the thread's folder under the choices as they stand now, if anything. */
  #triggersNow(
    thread: ThreadWithCheckout,
    receipt: ManagedWorktreeReceipt,
  ): ReadonlyArray<WorktreeReclaimTrigger> {
    const choices = this.#options.cleanup(thread.projectId);
    // With no choice on for this thread, its activity is not worth reading.
    if (!hasAutomaticWorktreeCleanup(choices)) return [];
    const settledAt = thread.completedAt === undefined ? undefined : Date.parse(thread.completedAt);
    return worktreeReclaimTriggers({
      choices,
      lastActivityAt: this.#lastActivityAt(thread, receipt),
      ...(settledAt !== undefined && Number.isFinite(settledAt) ? { settledAt } : {}),
      now: this.#clock(),
    });
  }

  /**
   * A restore and an abandoned cleanup write neither the thread's record nor
   * its journal, so the receipt's own "ready again" time counts too; without
   * it a worktree a person just restored would be removed on the next pass.
   */
  #lastActivityAt(thread: ThreadWithCheckout, receipt: ManagedWorktreeReceipt): number {
    const changed = Date.parse(thread.updatedAt);
    const journaled = this.#options.lastActivityAt(thread.id);
    const handedBack = receipt.readyAgainAt === undefined ? 0 : Date.parse(receipt.readyAgainAt);
    return Math.max(
      Number.isFinite(changed) ? changed : 0,
      journaled ?? 0,
      Number.isFinite(handedBack) ? handedBack : 0,
    );
  }

  async #runThenSchedule(): Promise<void> {
    try {
      await this.runNow();
    } catch {
      // A pass that throws is dropped so the timer outlives one bad read.
    }
    if (this.#stopped) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.#runThenSchedule();
    }, this.#intervalMs);
    this.#timer.unref?.();
  }
}

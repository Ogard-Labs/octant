import { inboxThreadKey, type ThreadAttentionSignal } from "./threadAttention";

/**
 * A thread whose row reads Failed, which the jump visits after the threads that
 * ask the person something. It is a standing state read from the row, not a
 * one-shot signal, so it never counts toward the badge or the Inbox.
 */
export type FailedWaitingThread = Pick<
  ThreadAttentionSignal,
  "threadId" | "title" | "source" | "projectId"
>;

export interface PairedWaitingRow {
  readonly hostId: string;
  readonly computer: string;
  readonly threadId: string;
  readonly title: string;
  readonly awaitingKind?: "approval" | "user-input";
}

export interface PairedWaitingThread {
  readonly hostId: string;
  readonly threadId: string;
  readonly source: "code";
  readonly reason: "approval-required" | "question-asked" | "needs-input";
}

export type WaitingThreadTarget =
  | PairedWaitingThread
  | ThreadAttentionSignal
  | (FailedWaitingThread & { readonly reason: "turn-failed" });

export function waitingThreadKey(
  target: Pick<ThreadAttentionSignal, "source" | "threadId"> & { readonly hostId?: string },
) {
  const key = inboxThreadKey(target);
  return target.hostId === undefined ? key : target.hostId + ":" + key;
}

/**
 * Approvals and questions stop an agent cold, so they come first, then a turn
 * that failed (maintainer decision, 2026-12-13: Mod+Shift+J visits failed
 * threads after the threads with questions), then a finished turn nobody has
 * looked at. A usage-limited turn is not here: it is a wait for a reset, not
 * something the person can act on now. A due follow-up is a reminder, not a
 * thread that is waiting.
 */
const WAITING_PRIORITY: Partial<Record<WaitingThreadTarget["reason"], number>> = {
  "approval-required": 0,
  "question-asked": 1,
  "needs-input": 1,
  "turn-failed": 2,
  "turn-finished": 3,
};

/**
 * The thread to jump to after `currentThreadKey`: every waiting thread once, at
 * its strongest reason, strongest first and in list order within a reason,
 * wrapping at the end. When the open thread is not waiting, the jump starts at
 * the first. Nothing waits: `undefined`.
 */
export function nextWaitingThread(
  signals: ReadonlyArray<ThreadAttentionSignal>,
  currentThreadKey: string | undefined,
  failed: ReadonlyArray<FailedWaitingThread> = [],
  paired: ReadonlyArray<PairedWaitingThread> = [],
): WaitingThreadTarget | undefined {
  const strongest = new Map<string, WaitingThreadTarget>();
  const consider = (target: WaitingThreadTarget): void => {
    const rank = WAITING_PRIORITY[target.reason];
    if (rank === undefined) return;
    const key = waitingThreadKey(target);
    const held = strongest.get(key);
    if (held === undefined || rank < (WAITING_PRIORITY[held.reason] ?? Infinity)) {
      strongest.set(key, target);
    }
  };
  for (const signal of signals) consider(signal);
  for (const target of paired) consider(target);
  for (const thread of failed) consider({ ...thread, reason: "turn-failed" });
  const ordered = [...strongest.values()].toSorted(
    (left, right) =>
      (WAITING_PRIORITY[left.reason] ?? Infinity) - (WAITING_PRIORITY[right.reason] ?? Infinity),
  );
  if (ordered.length === 0) return undefined;
  const at = ordered.findIndex((signal) => waitingThreadKey(signal) === currentThreadKey);
  return ordered[(at + 1) % ordered.length];
}

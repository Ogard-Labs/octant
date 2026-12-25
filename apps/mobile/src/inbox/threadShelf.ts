import type { MobileInboxRow } from "@octant/client-runtime";
import {
  threadShelf,
  threadWoke,
  type ThreadRestSignals,
  type ThreadShelf,
} from "@octant/domain/thread-completion-policy";

function restSignals(row: MobileInboxRow, now: Date): ThreadRestSignals & { readonly now: string } {
  return {
    executing: row.live === "working",
    awaitingInput: row.live === "needs-input" || row.waitingAsk !== undefined,
    now: now.toISOString(),
  };
}

/** Where the desktop sidebar would file the row now, from the same policy. */
export function mobileThreadShelf(row: MobileInboxRow, now: Date): ThreadShelf {
  if (row.snooze === undefined) return row.completedAt === undefined ? "active" : "completed";
  return threadShelf(row, restSignals(row, now));
}

/** Its snooze has ended and nobody has opened it since, from the same policy. */
export function mobileThreadWoke(row: MobileInboxRow, now: Date): boolean {
  return row.snooze !== undefined && threadWoke(row, restSignals(row, now));
}

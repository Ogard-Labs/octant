import type { CheckoutThreadNavigationItem } from "../checkout/useCheckoutThreadController";
import { threadRowRestState } from "../projects/threadRowRest";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import type { SettleListed } from "../threadBoard/SettleThread";
import { runRestChange, type ThreadRestShellActions } from "./threadRestRowActions";

type ListedRow = Pick<
  ThreadNavigationItem,
  "completedAt" | "markedDone" | "workDone" | "coordinator" | "coordinatorThreadId"
>;

/** At rest, on its own and not settled: what the sidebar's Settle asks, and that nothing runs. */
function mayBeSettled(row: ListedRow, live: boolean): boolean {
  return (
    !live &&
    !threadRowRestState(row).closed &&
    row.coordinator !== true &&
    row.coordinatorThreadId === undefined
  );
}

/**
 * Settle for the pages that list finished threads: the sidebar row's own
 * action, with its command, its refusal and its Undo. It is there only for a
 * thread this window's sidebar lists and would offer it on, so a paired
 * computer's thread has none. The window's rows can be newer than a page's
 * last read, so a thread that has since started or asked something has none
 * either. A coordinator is never settled from a list, and a worker is its
 * coordinator's to take in.
 */
export function listedThreadSettle(
  actions: ThreadRestShellActions,
  codeRows: ReadonlyArray<CheckoutThreadNavigationItem>,
  workRows: ReadonlyArray<ThreadNavigationItem>,
): SettleListed {
  const offered = {
    code: new Set(
      codeRows
        .filter((row) => mayBeSettled(row, row.executing === true || row.awaitingInput === true))
        .map((row) => String(row.threadId)),
    ),
    work: new Set(
      workRows
        .filter((row) =>
          mayBeSettled(row, row.activity === "working" || row.activity === "attention"),
        )
        .map((row) => row.threadId),
    ),
  };
  return ({ mode, threadId }) =>
    offered[mode].has(threadId)
      ? (onUndone) =>
          runRestChange(actions, mode, threadId, { kind: "settle" }, undefined, onUndone).then(
            (outcome) => outcome?.status === "ok",
          )
      : undefined;
}

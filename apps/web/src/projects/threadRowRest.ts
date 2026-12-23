import type { ThreadRowActions } from "./ThreadRowMenu";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";

/**
 * What a thread's rest and pin choices read from its row. The row menu and the
 * command palette both ask here, so neither can offer a state the other denies.
 *
 * One action undoes either way a thread closed: settled, or marked Done. It
 * says Un-settle when the thread settled, and Reopen for a Code thread marked
 * Done while Settle threads automatically, or its When you mark it Done rule, is off.
 */
export function threadRowRestState(
  thread: Pick<ChatThreadNavigationItem, "pinned" | "completedAt" | "markedDone" | "shelf">,
): {
  readonly pinned: boolean;
  readonly closed: boolean;
  readonly reopenLabel: "Reopen" | "Un-settle";
  readonly snoozed: boolean;
} {
  return {
    pinned: thread.pinned === true,
    closed: thread.completedAt !== undefined || thread.markedDone === true,
    reopenLabel: thread.completedAt === undefined ? "Reopen" : "Un-settle",
    // The host keeps an ended snooze until the person opens the returned row.
    snoozed: thread.shelf === "snoozed",
  };
}

export function snoozeRow(
  thread: Pick<ChatThreadNavigationItem, "threadId" | "navigationId" | "codeVersion">,
  actions: Pick<ThreadRowActions, "onSnoozeThread">,
  until: string,
) {
  const id = thread.navigationId ?? thread.threadId;
  if (thread.codeVersion === undefined) actions.onSnoozeThread?.(id, until);
  else actions.onSnoozeThread?.(id, until, thread.codeVersion);
}

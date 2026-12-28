import type { ThreadRowActions } from "./ThreadRowMenu";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";

/**
 * What a thread's rest and pin choices read from its row. The row menu and the
 * command palette both ask here, so neither can offer a state the other denies.
 *
 * Older Code and Work threads can carry a Done mark without a settlement.
 * Reopen clears the mark. A settled thread uses Un-settle.
 */
export function threadRowRestState(
  thread: Pick<
    ChatThreadNavigationItem,
    "pinned" | "completedAt" | "markedDone" | "workDone" | "shelf" | "archived"
  >,
): {
  readonly pinned: boolean;
  readonly closed: boolean;
  readonly reopenLabel: "Reopen" | "Restore" | "Un-settle";
  readonly snoozed: boolean;
} {
  return {
    pinned: thread.pinned === true,
    closed:
      thread.completedAt !== undefined ||
      thread.markedDone === true ||
      thread.workDone === true ||
      thread.archived === true,
    reopenLabel:
      thread.archived === true
        ? "Restore"
        : thread.completedAt === undefined
          ? "Reopen"
          : "Un-settle",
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

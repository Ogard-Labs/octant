import type { OctantMode } from "@octant/contracts/modes";
import type { ThreadRowActions } from "../projects/ThreadRowMenu";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";
import type { ShellActions } from "./shellActions";
import { decodeWorkThreadId } from "@octant/contracts";
import { decodeChatThreadId } from "@octant/contracts/chat";
import { decodeCodeThreadId } from "@octant/contracts/code";
import { couldNotDo, couldNotLoadNotice } from "../shell/windowNotice";

export type ThreadRestRowActions = Pick<
  ThreadRowActions,
  | "onCompleteThread"
  | "onReopenThread"
  | "onSnoozeThread"
  | "onWakeThread"
  | "onPinThread"
  | "onMarkThreadDone"
  | "onSetAutoSettle"
>;

/** A sidebar state change, as the person asked for it or as its Undo sends it. */
export type ThreadRestChange =
  | { readonly kind: "pin" | "unpin" | "settle" | "mark-done" | "reopen" | "wake" }
  | { readonly kind: "snooze"; readonly until: string };

/** The row a change was made from, read before the change is sent. */
export type ThreadRestRow = Pick<
  ChatThreadNavigationItem,
  "title" | "markedDone" | "workDone" | "completedAt" | "snooze" | "pinned"
>;

/** A five-second offer to take back the change the host just accepted. */
export interface ThreadRestUndoNotice {
  /**
   * When the change was asked for, in the order the person made them. Replies
   * can arrive out of that order, so a notice older than one already shown is
   * dropped rather than replacing the newer change's Undo.
   */
  readonly sequence: number;
  readonly title: string;
  readonly detail: string;
  readonly undo: () => void;
}

let lastRestChange = 0;

/** The number of the newest sidebar change asked for in this window. */
export function latestThreadRestChange(): number {
  return lastRestChange;
}

/** One thread's change, gathered while the sidebar sends a selection's commands. */
export interface ThreadRestBatchItem {
  readonly actions: ThreadRestShellActions;
  readonly mode: OctantMode;
  readonly threadId: string;
  readonly change: ThreadRestChange;
  readonly before: ThreadRestRow | undefined;
}

let gathering: Array<ThreadRestBatchItem> | undefined;

/**
 * Runs `send`, which calls a sidebar row's ordinary handlers once per selected
 * thread, and reports what the host did with all of them in one notice with
 * one Undo. Each thread still gets its own command with its own version, so
 * the host's authority and refusals stay per thread.
 */
export function runAsOneThreadRestBatch(send: () => void): void {
  const items: Array<ThreadRestBatchItem> = [];
  gathering = items;
  try {
    send();
  } finally {
    gathering = undefined;
  }
  const first = items[0];
  if (first === undefined) return;
  lastRestChange += 1;
  const sequence = lastRestChange;
  void import("./threadRestRun").then(
    ({ runThreadRestBatch }) => runThreadRestBatch({ items, sequence }),
    () => first.actions.setWindowNotice(couldNotLoadNotice("this change to the threads")),
  );
}

export type ThreadRestShellActions = Pick<
  ShellActions,
  | "completeChatThread"
  | "reopenChatThread"
  | "snoozeChatThread"
  | "wakeChatThread"
  | "completeCodeThread"
  | "reopenCodeThread"
  | "snoozeCodeThread"
  | "wakeCodeThread"
  | "setCodeThreadPin"
  | "setChatThreadPin"
  | "setCodeThreadAutoSettle"
  | "setChatThreadAutoSettle"
  | "markCodeThreadDone"
  | "tryWorkRestCommand"
  | "setWindowNotice"
  | "threadRestRow"
>;

/**
 * Settle, reopen, snooze, wake, pin and Mark done for each mode's threads. The
 * sidebar row menu, a row dragged within the sidebar and the command palette
 * all use these same handlers, so a host refusal reaches the person the same
 * way from each: none has anywhere of its own to report one, so it reads where
 * thread notices already appear. Every change the host accepts offers Undo,
 * which sends the inverse command as a new request; the host may refuse that
 * too, and its sentence shows.
 *
 * Each change is numbered and its row read as it is made; sending it, and the
 * Undo, load with the first change (`threadRestRun`), so the window's first
 * load does not carry them. Every mode has the list pin; Mark done from a
 * row is Code-only.
 */
export function threadRestRowActions(
  actions: ThreadRestShellActions,
): Record<OctantMode, ThreadRestRowActions> {
  const run = (mode: OctantMode, threadId: string, change: ThreadRestChange): void => {
    if (gathering !== undefined) {
      gathering.push({
        actions,
        mode,
        threadId,
        change,
        before: actions.threadRestRow(mode, threadId),
      });
      return;
    }
    lastRestChange += 1;
    const sequence = lastRestChange;
    const before = actions.threadRestRow(mode, threadId);
    void import("./threadRestRun").then(
      ({ runThreadRestChange }) =>
        runThreadRestChange({ actions, mode, threadId, change, sequence, before }),
      () => actions.setWindowNotice(couldNotLoadNotice("this change to the thread")),
    );
  };
  // Never is a standing choice, not a state change, so it offers no Undo: the
  // same menu item takes it back.
  const setAutoSettle = (mode: OctantMode, threadId: string, autoSettle: "default" | "never") => {
    const sent =
      mode === "code"
        ? actions.setCodeThreadAutoSettle(decodeCodeThreadId(threadId), autoSettle)
        : mode === "chat"
          ? actions.setChatThreadAutoSettle(decodeChatThreadId(threadId), autoSettle)
          : actions.tryWorkRestCommand(threadId, (expectedVersion) => ({
              kind: "set-work-thread-auto-settle",
              threadId: decodeWorkThreadId(threadId),
              expectedVersion,
              autoSettle,
            }));
    void sent.then((outcome) => {
      if (outcome.status === "refused") actions.setWindowNotice(couldNotDo(outcome.message));
    });
  };
  const rowActions = (mode: OctantMode): ThreadRestRowActions => ({
    onPinThread: (threadId, pinned) => run(mode, threadId, { kind: pinned ? "pin" : "unpin" }),
    onSetAutoSettle: (threadId, autoSettle) => setAutoSettle(mode, threadId, autoSettle),
    onCompleteThread: (threadId) => run(mode, threadId, { kind: "settle" }),
    onReopenThread: (threadId) => run(mode, threadId, { kind: "reopen" }),
    onSnoozeThread: (threadId, until) => run(mode, threadId, { kind: "snooze", until }),
    onWakeThread: (threadId) => run(mode, threadId, { kind: "wake" }),
  });
  return {
    code: {
      ...rowActions("code"),
      onMarkThreadDone: (threadId) => run("code", threadId, { kind: "mark-done" }),
    },
    chat: rowActions("chat"),
    work: rowActions("work"),
  };
}

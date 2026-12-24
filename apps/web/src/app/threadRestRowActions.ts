import type { OctantMode } from "@octant/contracts/modes";
import type { ThreadRowActions } from "../projects/ThreadRowMenu";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";
import type { ShellActions } from "./shellActions";
import { decodeWorkThreadId, type AggregateVersion } from "@octant/contracts";
import { decodeChatThreadId } from "@octant/contracts/chat";
import { decodeCodeThreadId, type CodeCheckTarget } from "@octant/contracts/code";
import { couldNot, couldNotLoadNotice } from "../shell/windowNotice";

export type ThreadRestRowActions = Pick<
  ThreadRowActions,
  | "onCompleteThread"
  | "onReopenThread"
  | "checkChoicesFor"
  | "onSnoozeThread"
  | "onWakeThread"
  | "onPinThread"
  | "onMarkThreadDone"
  | "onSetAutoSettle"
  | "onArchiveThread"
>;

/** A sidebar state change, as the person asked for it or as its Undo sends it. */
export type ThreadRestChange =
  | {
      readonly kind: "pin" | "unpin" | "settle" | "mark-done" | "wake" | "archive" | "restore";
    }
  /** `undoesSettle`: this reopen is the Undo of a Settle, which leaves the row's age alone. */
  | { readonly kind: "reopen"; readonly undoesSettle?: true }
  | {
      readonly kind: "snooze";
      readonly until: string;
      readonly expectedVersion?: AggregateVersion | undefined;
    }
  | {
      readonly kind: "snooze-checks";
      readonly target: CodeCheckTarget;
      readonly expectedVersion?: AggregateVersion;
    };

/** What the host did with one change: accepted it, or refused it in its own words. */
export type ThreadRestOutcome =
  | {
      readonly status: "ok";
      /** A thread update answers at this version, even when the list has moved on. */
      readonly version?: AggregateVersion;
      readonly wasPinned?: boolean;
      /** Some ways of marking Done leave the pin in place. */
      readonly pinned?: true;
    }
  | { readonly status: "refused"; readonly message: string };

/** The row a change was made from, read before the change is sent. */
export type ThreadRestRow = Pick<
  ChatThreadNavigationItem,
  | "title"
  | "markedDone"
  | "workDone"
  | "completedAt"
  | "snooze"
  | "checkWait"
  | "checkWaitSupported"
  | "codeVersion"
  | "pinned"
  | "shelf"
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

/** Counts one more of the person's changes, and gives it its number. */
export function nextThreadRestChange(): number {
  lastRestChange += 1;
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
  const sequence = nextThreadRestChange();
  void import("./threadRestRun").then(
    ({ runThreadRestBatch }) => runThreadRestBatch({ items, sequence }),
    () => first.actions.setWindowNotice(couldNotLoadNotice("this change to the threads")),
  );
}

export type ThreadRestShellActions = Pick<
  ShellActions,
  | "archiveChatThread"
  | "archiveCodeThread"
  | "restoreChatThread"
  | "restoreCodeThread"
  | "completeChatThread"
  | "reopenChatThread"
  | "snoozeChatThread"
  | "wakeChatThread"
  | "completeCodeThread"
  | "reopenCodeThread"
  | "loadPendingChecks"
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
 * Sends one change, numbered as it is asked for, with Undo once the host
 * accepts it. `before` is the row as it stood; an archived thread has no row,
 * so its Restore names what it knows of the thread itself. Inside a selection
 * the change is gathered for the batch instead, which answers for it.
 */
function runRestChange(
  actions: ThreadRestShellActions,
  mode: OctantMode,
  threadId: string,
  change: ThreadRestChange,
  before: ThreadRestRow | undefined = actions.threadRestRow(mode, threadId),
  onUndone?: () => void,
): Promise<ThreadRestOutcome | undefined> {
  if (gathering !== undefined) {
    gathering.push({ actions, mode, threadId, change, before });
    return Promise.resolve(undefined);
  }
  const sequence = nextThreadRestChange();
  return import("./threadRestRun").then(
    ({ runThreadRestChange }) =>
      runThreadRestChange({
        actions,
        mode,
        threadId,
        change,
        sequence,
        before,
        ...(onUndone === undefined ? {} : { onUndone }),
      }),
    () => {
      actions.setWindowNotice(couldNotLoadNotice("this change to the thread"));
      return undefined;
    },
  );
}

/**
 * Restore for an archived thread, from the Archive page or the notice above
 * its composer. It offers Undo as every row change does, and says whether the
 * host accepted it, so the page can drop the row, and `onUndone` once its Undo
 * archived the thread again, so the page can show the row again; a refusal
 * reads where thread notices appear. The thread has no row while archived, so
 * the caller names it.
 */
export function restoreArchivedThread(
  actions: ThreadRestShellActions,
  thread: {
    readonly mode: OctantMode;
    readonly threadId: string;
    readonly title: string;
    /** A Work task marked Done, which Restore un-marks and its Undo marks again. */
    readonly workDone?: boolean;
  },
  onUndone?: () => void,
): Promise<boolean> {
  return runRestChange(
    actions,
    thread.mode,
    thread.threadId,
    { kind: "restore" },
    {
      title: thread.title,
      ...(thread.workDone === true ? { workDone: true } : {}),
    },
    onUndone,
  ).then((outcome) => outcome?.status === "ok");
}

/**
 * Mark done for a finished thread outside its row: a Board card, an Active work
 * row or the Inbox's Finished list. It offers Undo as every row change does,
 * and says whether the host accepted it, so the list can drop the thread, and
 * `onUndone` once its Undo took the mark back. Chat has no Mark done.
 */
export function markThreadDone(
  actions: ThreadRestShellActions,
  thread: { readonly mode: "code" | "work"; readonly threadId: string },
  onUndone: () => void,
): Promise<boolean> {
  return runRestChange(
    actions,
    thread.mode,
    thread.threadId,
    { kind: "mark-done" },
    undefined,
    onUndone,
  ).then((outcome) => outcome?.status === "ok");
}

/** What a refused "Never settle automatically" says it could not do, from every menu that has it. */
export const AUTO_SETTLE_ACT = "change automatic settling";

/**
 * Settle, reopen, snooze, wake, pin, Mark done and Archive for each mode's
 * threads. The sidebar row menu, a row dragged within the sidebar and the
 * command palette all use these same handlers, so a host refusal reaches the
 * person the same way from each: none has anywhere of its own to report one,
 * so it reads where thread notices already appear. Every change the host
 * accepts offers Undo, which sends the inverse command as a new request; the
 * host may refuse that too, and its sentence shows.
 *
 * Each change is numbered and its row read as it is made; sending it, and the
 * Undo, load with the first change (`threadRestRun`), so the window's first
 * load does not carry them. Every mode has the list pin and Archive; Mark done
 * from a row is Code-only.
 */
export function threadRestRowActions(
  actions: ThreadRestShellActions,
): Record<OctantMode, ThreadRestRowActions> {
  const run = (mode: OctantMode, threadId: string, change: ThreadRestChange): void => {
    void runRestChange(actions, mode, threadId, change);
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
      if (outcome.status === "refused") {
        actions.setWindowNotice(couldNot(AUTO_SETTLE_ACT, outcome.message));
      }
    });
  };
  const rowActions = (mode: OctantMode): ThreadRestRowActions => ({
    onPinThread: (threadId, pinned) => run(mode, threadId, { kind: pinned ? "pin" : "unpin" }),
    onSetAutoSettle: (threadId, autoSettle) => setAutoSettle(mode, threadId, autoSettle),
    onCompleteThread: (threadId) => run(mode, threadId, { kind: "settle" }),
    onReopenThread: (threadId) => run(mode, threadId, { kind: "reopen" }),
    onSnoozeThread: (threadId, until, expectedVersion) =>
      run(mode, threadId, { kind: "snooze", until, expectedVersion }),
    onWakeThread: (threadId) => run(mode, threadId, { kind: "wake" }),
    onArchiveThread: (threadId) => run(mode, threadId, { kind: "archive" }),
  });
  return {
    code: {
      ...rowActions("code"),
      checkChoicesFor: (threadId) => {
        const load = actions.loadPendingChecks;
        const row = actions.threadRestRow("code", threadId);
        if (!load || row?.checkWaitSupported !== true) return undefined;
        return {
          threadId,
          load,
          // Custom → Back reloads the request. Keep the version that opened
          // the chooser even if another window has since replaced the snooze.
          choose: (id, choice) =>
            run("code", id, {
              kind: "snooze-checks",
              target: choice.target,
              expectedVersion: row.codeVersion ?? choice.expectedVersion,
            }),
        };
      },
      onMarkThreadDone: (threadId) => run("code", threadId, { kind: "mark-done" }),
    },
    chat: rowActions("chat"),
    work: rowActions("work"),
  };
}

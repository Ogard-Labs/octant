import { decodeUtcTimestamp, decodeWorkThreadId } from "@octant/contracts";
import { decodeChatThreadId } from "@octant/contracts/chat";
import { decodeCodeThreadId } from "@octant/contracts/code";
import type { OctantMode } from "@octant/contracts/modes";
import { couldNotDo } from "../shell/windowNotice";
import type {
  ThreadRestBatchItem,
  ThreadRestChange,
  ThreadRestOutcome as RestOutcome,
  ThreadRestRow,
  ThreadRestShellActions,
} from "./threadRestRowActions";
import { threadRestUndoStore } from "./threadRestUndoStore";

const DONE_TITLES: Readonly<Record<ThreadRestChange["kind"], string>> = {
  pin: "Pinned",
  unpin: "Unpinned",
  settle: "Settled",
  "mark-done": "Marked done",
  reopen: "Reopened",
  snooze: "Snoozed",
  wake: "Woken",
  archive: "Archived",
  restore: "Restored",
};

/**
 * The changes that take another back, sent in order. They read the row as it
 * was before the change: a reopened thread marked Done is marked Done again
 * rather than only settled, and a woken thread goes back to sleep until its
 * old wake time. A wake time already past leaves the thread awake, so nothing
 * is sent. Reopen is the host's only way to clear a Code thread's Done mark
 * and it clears the settlement too, so Mark done on a thread that was already
 * settled is undone by reopening and then settling it again. Settle also
 * drops a list pin, which a settled row may carry, so a pin it had is put back.
 * Archive keeps the pin and is taken back by Restore, and Restore by Archive;
 * the host clears a Work task's Done mark when it is restored, so a task that
 * was marked Done is marked Done again on the way back, before it is archived
 * again on the way out.
 */
export function inverseThreadRestChange(
  change: ThreadRestChange,
  before: ThreadRestRow | undefined,
  now: Date,
): ReadonlyArray<ThreadRestChange> | { readonly kind: "none"; readonly reason: string } {
  switch (change.kind) {
    case "pin":
      return [{ kind: "unpin" }];
    case "unpin":
      return [{ kind: "pin" }];
    case "settle": {
      // The host leaves the row's place and age as they were before the Settle.
      const reopen = { kind: "reopen", undoesSettle: true } as const;
      return before?.pinned === true ? [reopen, { kind: "pin" }] : [reopen];
    }
    case "mark-done":
      if (before?.completedAt === undefined) return [{ kind: "reopen" }];
      return before.pinned === true
        ? [{ kind: "reopen" }, { kind: "settle" }, { kind: "pin" }]
        : [{ kind: "reopen" }, { kind: "settle" }];
    case "reopen":
      return before?.markedDone === true || before?.workDone === true
        ? [{ kind: "mark-done" }]
        : [{ kind: "settle" }];
    case "snooze":
      return [{ kind: "wake" }];
    case "wake": {
      const until = before?.snooze?.until;
      if (until === undefined || Date.parse(until) <= now.getTime()) {
        return { kind: "none", reason: "Its snooze has already ended, so it stays awake." };
      }
      return [{ kind: "snooze", until }];
    }
    case "archive":
      return before?.workDone === true
        ? [{ kind: "restore" }, { kind: "mark-done" }]
        : [{ kind: "restore" }];
    case "restore":
      return before?.workDone === true
        ? [{ kind: "mark-done" }, { kind: "archive" }]
        : [{ kind: "archive" }];
  }
}

function senders(actions: ThreadRestShellActions) {
  const sendCode = async (threadId: string, change: ThreadRestChange): Promise<RestOutcome> => {
    const id = decodeCodeThreadId(threadId);
    switch (change.kind) {
      case "pin":
      case "unpin":
        return actions.setCodeThreadPin(id, change.kind === "pin");
      case "settle":
        return actions.completeCodeThread(id);
      case "mark-done":
        return actions.markCodeThreadDone(id);
      case "reopen":
        return change.undoesSettle === true
          ? actions.reopenCodeThread(id, { undoesSettle: true })
          : actions.reopenCodeThread(id);
      case "snooze":
        return actions.snoozeCodeThread(id, change.until);
      case "wake":
        return actions.wakeCodeThread(id);
      case "archive":
        return actions.archiveCodeThread(id);
      case "restore":
        return actions.restoreCodeThread(id);
    }
  };
  const sendChat = async (threadId: string, change: ThreadRestChange): Promise<RestOutcome> => {
    const id = decodeChatThreadId(threadId);
    switch (change.kind) {
      case "pin":
      case "unpin":
        return actions.setChatThreadPin(id, change.kind === "pin");
      case "settle":
        return actions.completeChatThread(id);
      case "reopen":
        return change.undoesSettle === true
          ? actions.reopenChatThread(id, { undoesSettle: true })
          : actions.reopenChatThread(id);
      case "snooze":
        return actions.snoozeChatThread(id, change.until);
      case "wake":
        return actions.wakeChatThread(id);
      case "archive":
        return actions.archiveChatThread(id);
      case "restore":
        return actions.restoreChatThread(id);
      // No Chat row offers Mark done, so nothing sends this; it is refused
      // here rather than sent as some other command.
      case "mark-done":
        return { status: "refused", message: "A Chat thread has no Done mark." };
    }
  };
  // Work has no controller of its own for thread metadata: a rest command
  // goes straight to the client with the version the sidebar last saw.
  // Each change names its own command.
  const sendWork = async (threadId: string, change: ThreadRestChange): Promise<RestOutcome> => {
    const workThreadId = decodeWorkThreadId(threadId);
    switch (change.kind) {
      case "pin":
      case "unpin":
        return actions.tryWorkRestCommand(threadId, (expectedVersion) => ({
          kind: "pin-work-thread",
          threadId: workThreadId,
          expectedVersion,
          pinned: change.kind === "pin",
        }));
      case "settle":
        return actions.tryWorkRestCommand(threadId, (expectedVersion) => ({
          kind: "complete-work-thread",
          threadId: workThreadId,
          expectedVersion,
        }));
      case "reopen":
        return actions.tryWorkRestCommand(threadId, (expectedVersion) => ({
          kind: "reopen-work-thread",
          threadId: workThreadId,
          expectedVersion,
          ...undoesSettle(change),
        }));
      // Marks Done again the way the Done banner does, naming the thread as
      // its delivery target; the host checks that against its own record.
      case "mark-done":
        return actions.tryWorkRestCommand(threadId, (expectedVersion, thread) => ({
          kind: "confirm-work-thread-completion",
          threadId: workThreadId,
          expectedVersion,
          deliveryTarget: thread.title,
        }));
      case "snooze":
        return actions.tryWorkRestCommand(threadId, (expectedVersion) => ({
          kind: "snooze-work-thread",
          threadId: workThreadId,
          expectedVersion,
          until: decodeUtcTimestamp(change.until),
        }));
      case "wake":
        return actions.tryWorkRestCommand(threadId, (expectedVersion) => ({
          kind: "wake-work-thread",
          threadId: workThreadId,
          expectedVersion,
        }));
      case "archive":
      case "restore":
        return actions.tryWorkRestCommand(threadId, (expectedVersion) => ({
          kind: "change-work-thread-lifecycle",
          threadId: workThreadId,
          expectedVersion,
          lifecycle: change.kind === "archive" ? "archived" : "active",
        }));
    }
  };
  type Send = (threadId: string, change: ThreadRestChange) => Promise<RestOutcome>;
  // A host that predates `undoesSettle` refuses a reopen that carries it, so
  // the Undo then sends the plain reopen: the thread still comes back, as
  // activity. A refusal for any other reason is refused again in its words.
  const withPlainReopen =
    (sendOnce: Send): Send =>
    async (threadId, change) => {
      const outcome = await sendOnce(threadId, change);
      return outcome.status === "refused" && change.kind === "reopen" && change.undoesSettle
        ? sendOnce(threadId, { kind: "reopen" })
        : outcome;
    };
  const send: Record<OctantMode, Send> = {
    code: withPlainReopen(sendCode),
    chat: withPlainReopen(sendChat),
    work: withPlainReopen(sendWork),
  };
  return send;
}

/** The marker a reopen carries when it undoes a Settle, as the commands spell it. */
function undoesSettle(change: ThreadRestChange): { readonly undoesSettle?: true } {
  return change.kind === "reopen" && change.undoesSettle === true ? { undoesSettle: true } : {};
}

/**
 * Sends one sidebar change through its mode's own command and, once the host
 * accepts it, offers Undo: the inverse change, sent as a new request.
 */
export function runThreadRestChange(input: {
  readonly actions: ThreadRestShellActions;
  readonly mode: OctantMode;
  readonly threadId: string;
  readonly change: ThreadRestChange;
  readonly sequence: number;
  readonly before: ThreadRestRow | undefined;
  /** Told once the host accepted this change's Undo. */
  readonly onUndone?: () => void;
}): Promise<RestOutcome> {
  const { actions, mode, threadId, change, before } = input;
  const send = senders(actions)[mode];
  const noteRefusal = (outcome: RestOutcome): void => {
    if (outcome.status === "refused") actions.setWindowNotice(couldNotDo(outcome.message));
  };
  return send(threadId, change).then((outcome) => {
    noteRefusal(outcome);
    if (outcome.status !== "ok") return outcome;
    threadRestUndoStore.offer({
      sequence: input.sequence,
      title: DONE_TITLES[change.kind],
      detail: before?.title ?? "The thread",
      undo: () => {
        const inverse = inverseThreadRestChange(change, before, new Date());
        if ("kind" in inverse) {
          actions.setWindowNotice({
            title: "Couldn't undo",
            detail: inverse.reason,
            tone: "warning",
          });
          return;
        }
        // Each step waits for the one before, and a refusal stops the rest.
        void inverse
          .reduce<Promise<RestOutcome>>(
            (previous, step) =>
              previous.then((outcome) =>
                outcome.status === "ok" ? send(threadId, step) : outcome,
              ),
            Promise.resolve({ status: "ok" }),
          )
          .then((undone) => {
            noteRefusal(undone);
            if (undone.status === "ok") input.onUndone?.();
          });
      },
    });
    return outcome;
  });
}

/**
 * Sends one change to each selected thread, one after another, each through its
 * own mode's command, and reports once: what was done, and which threads the
 * host refused with its reason. One Undo then sends the inverse to the threads
 * the host accepted, in the order they were chosen, so pins return in order.
 */
export async function runThreadRestBatch(input: {
  readonly items: ReadonlyArray<ThreadRestBatchItem>;
  readonly sequence: number;
}): Promise<void> {
  const accepted: Array<ThreadRestBatchItem> = [];
  const refused: Array<{ readonly title: string; readonly message: string }> = [];
  for (const item of input.items) {
    const outcome = await senders(item.actions)[item.mode](item.threadId, item.change);
    if (outcome.status === "ok") accepted.push(item);
    else refused.push({ title: item.before?.title ?? "A thread", message: outcome.message });
  }
  const first = input.items[0];
  if (first === undefined) return;
  const notes = refused.map((entry) => `${entry.title}: ${entry.message}`);
  if (accepted.length === 0) {
    first.actions.setWindowNotice(couldNotDo(notes.join(" ")));
    return;
  }
  const change = first.change;
  const sendInverse = (item: ThreadRestBatchItem): Promise<RestOutcome> => {
    const inverse = inverseThreadRestChange(item.change, item.before, new Date());
    if ("kind" in inverse) return Promise.resolve({ status: "ok" });
    return inverse.reduce<Promise<RestOutcome>>(
      (previous, step) =>
        previous.then((outcome) =>
          outcome.status === "ok" ? senders(item.actions)[item.mode](item.threadId, step) : outcome,
        ),
      Promise.resolve({ status: "ok" }),
    );
  };
  threadRestUndoStore.offer({
    sequence: input.sequence,
    title: `${DONE_TITLES[change.kind]} ${String(accepted.length)}${
      refused.length === 0 ? "" : ` · ${String(refused.length)} refused`
    }`,
    detail: notes.length === 0 ? `${String(accepted.length)} threads` : notes.join(" "),
    undo: () => {
      void (async () => {
        const undoRefused: Array<string> = [];
        for (const item of accepted) {
          const outcome = await sendInverse(item);
          if (outcome.status === "refused") {
            undoRefused.push(`${item.before?.title ?? "A thread"}: ${outcome.message}`);
          }
        }
        if (undoRefused.length > 0)
          first.actions.setWindowNotice(couldNotDo(undoRefused.join(" ")));
      })();
    },
  });
}

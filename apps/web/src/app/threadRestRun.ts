import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { decodeUtcTimestamp, decodeThreadId, type AggregateVersion } from "@octant/contracts";
import { reopenMayMarkSettleUndo } from "@octant/domain/thread-completion-policy";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { couldNot } from "../shell/windowNotice";
import type {
  ThreadRestBatchItem,
  ThreadRestChange,
  ThreadRestOutcome as RestOutcome,
  ThreadRestRow,
  ThreadRestShellActions,
} from "./threadRestRowActions";
import { threadRestUndoStore } from "./threadRestUndoStore";

// Only Undo can reinstate a Done mark recorded by an older client.
type RestStep = ThreadRestChange | { readonly kind: "restore-done" };

const DONE_TITLES: Readonly<Record<RestStep["kind"], string>> = {
  pin: "Pinned",
  unpin: "Unpinned",
  settle: "Settled",
  "restore-done": "Done mark restored",
  reopen: "Reopened",
  snooze: "Snoozed",
  "snooze-checks": "Snoozed until checks finish",
  wake: "Woken",
  archive: "Archived",
  restore: "Restored",
};

/** One change as the act a refusal names: "settle the thread", "archive 3 threads". */
function restAct(kind: ThreadRestChange["kind"], what = "the thread"): string {
  if (kind === "snooze-checks") return `snooze ${what} until checks finish`;
  return `${kind} ${what}`;
}

/** The act of an Undo, by the title of the notice it was pressed on. */
function undoAct(kind: ThreadRestChange["kind"]): string {
  return `undo “${DONE_TITLES[kind]}”`;
}

/**
 * The changes that take another back, sent in order. They read the row as it
 * was before the change: a reopened thread marked Done is marked Done again
 * rather than only settled, and a woken thread goes back to sleep until its
 * old wake time. A wake time already past leaves the thread awake, so nothing
 * is sent. Settle also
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
): ReadonlyArray<RestStep> | { readonly kind: "none"; readonly reason: string } {
  const preservingPin = (...steps: RestStep[]): ReadonlyArray<RestStep> =>
    before?.pinned === true ? [...steps, { kind: "pin" }] : steps;
  switch (change.kind) {
    case "pin":
      return [{ kind: "unpin" }];
    case "unpin":
      return [{ kind: "pin" }];
    case "settle": {
      // The host leaves the row's place and age as they were before the Settle.
      return preservingPin({ kind: "reopen", undoesSettle: true });
    }
    case "reopen":
      return preservingPin(
        before?.markedDone === true || before?.workDone === true
          ? { kind: "restore-done" }
          : { kind: "settle" },
      );
    case "snooze":
    case "snooze-checks":
      return [{ kind: "wake" }];
    case "wake": {
      const until = before?.snooze?.until;
      if (until === undefined || Date.parse(until) <= now.getTime()) {
        return { kind: "none", reason: "Its snooze has already ended, so it stays awake." };
      }
      // Revalidate the same request and head. Restoring just the sentinel
      // would leave the thread hidden forever with nothing to wake it.
      const generation = before?.snooze?.checkWaitGeneration;
      if (generation !== undefined && before?.checkWait?.generation === generation) {
        return before.checkWait.outcome === "waiting"
          ? [{ kind: "snooze-checks", target: before.checkWait.target }]
          : { kind: "none", reason: "The wait for checks has already ended." };
      }
      if (generation !== undefined) {
        return {
          kind: "none",
          reason: "The linked request is unavailable. Choose another snooze.",
        };
      }
      return [{ kind: "snooze", until }];
    }
    case "archive":
      return before?.workDone === true
        ? [{ kind: "restore" }, { kind: "restore-done" }]
        : [{ kind: "restore" }];
    case "restore":
      return before?.workDone === true
        ? [{ kind: "restore-done" }, { kind: "archive" }]
        : [{ kind: "archive" }];
  }
}

// A window can replace a snooze while a chooser is open, or while the
// first item in a selection is still awaiting its reply.
function openingVersion(change: ThreadRestChange, before: ThreadRestRow | undefined) {
  if (change.kind === "snooze") return change.expectedVersion ?? before?.codeVersion;
  if (change.kind === "wake") return before?.codeVersion;
  return undefined;
}

function senders(actions: ThreadRestShellActions) {
  const sendCode = async (
    threadId: string,
    change: RestStep,
    version?: AggregateVersion,
  ): Promise<RestOutcome> => {
    const id = decodeThreadId(threadId);
    switch (change.kind) {
      case "pin":
      case "unpin":
        return version === undefined
          ? actions.setCheckoutThreadPin(id, change.kind === "pin")
          : actions.setCheckoutThreadPin(id, change.kind === "pin", version);
      case "settle":
        return version === undefined
          ? actions.completeCheckoutThread(id)
          : actions.completeCheckoutThread(id, version);
      case "restore-done":
        return version === undefined
          ? actions.restoreCheckoutThreadDoneMark(id)
          : actions.restoreCheckoutThreadDoneMark(id, version);
      case "reopen":
        return version === undefined
          ? actions.reopenCheckoutThread(id)
          : actions.reopenCheckoutThread(id, {
              expectedVersion: version,
              ...(change.undoesSettle === true ? { undoesSettle: true } : {}),
            });
      case "snooze":
        return version === undefined
          ? actions.snoozeCheckoutThread(id, change.until)
          : actions.snoozeCheckoutThread(id, change.until, version);
      case "snooze-checks": {
        const expectedVersion = version ?? change.expectedVersion;
        return expectedVersion === undefined
          ? { status: "refused", message: "Reopen Snooze to check the current request." }
          : actions.snoozeCheckoutThread(id, change.target, expectedVersion);
      }
      case "wake":
        return version === undefined
          ? actions.wakeCheckoutThread(id)
          : actions.wakeCheckoutThread(id, version);
      case "archive":
        return actions.archiveCheckoutThread(id);
      case "restore":
        return actions.restoreCheckoutThread(id);
    }
  };
  const sendFolderlessTurn = async (
    threadId: string,
    change: RestStep,
    version?: AggregateVersion,
  ): Promise<RestOutcome> => {
    const id = decodeThreadId(threadId);
    switch (change.kind) {
      case "pin":
      case "unpin":
        return version === undefined
          ? actions.setFolderlessThreadPin(id, change.kind === "pin")
          : actions.setFolderlessThreadPin(id, change.kind === "pin", version);
      case "settle":
        return version === undefined
          ? actions.completeFolderlessThread(id)
          : actions.completeFolderlessThread(id, version);
      case "reopen":
        return version === undefined
          ? actions.reopenFolderlessThread(id)
          : actions.reopenFolderlessThread(id, {
              expectedVersion: version,
              ...(change.undoesSettle === true ? { undoesSettle: true } : {}),
            });
      case "snooze-checks":
        return { status: "refused", message: "Link a thread to wait for checks." };
      case "snooze":
        return actions.snoozeFolderlessThread(id, change.until);
      case "wake":
        return actions.wakeFolderlessThread(id);
      case "archive":
        return actions.archiveFolderlessThread(id);
      case "restore":
        return actions.restoreFolderlessThread(id);
      case "restore-done":
        return { status: "refused", message: "Text conversations can’t be marked Done." };
    }
  };
  // Work has no controller of its own for thread metadata: a rest command
  // goes straight to the client with the version the sidebar last saw.
  // Each change names its own command.
  const sendWork = async (
    threadId: string,
    change: RestStep,
    version?: AggregateVersion,
  ): Promise<RestOutcome> => {
    const folderThreadId = decodeThreadId(threadId);
    switch (change.kind) {
      case "pin":
      case "unpin":
        return actions.tryWorkRestCommand(threadId, (expectedVersion) => ({
          kind: THREAD_COMMAND.folder.pin,
          threadId: folderThreadId,
          expectedVersion: version ?? expectedVersion,
          pinned: change.kind === "pin",
        }));
      case "settle":
        return actions.tryWorkRestCommand(threadId, (expectedVersion) => ({
          kind: THREAD_COMMAND.folder.complete,
          threadId: folderThreadId,
          expectedVersion: version ?? expectedVersion,
        }));
      case "reopen":
        return actions.tryWorkRestCommand(threadId, (expectedVersion, thread) => ({
          kind: THREAD_COMMAND.folder.reopen,
          threadId: folderThreadId,
          expectedVersion: version ?? expectedVersion,
          ...(change.undoesSettle === true && reopenMayMarkSettleUndo(thread)
            ? { undoesSettle: true as const }
            : {}),
        }));
      // Undo restores a legacy Work mark using the host's original title check.
      case "restore-done":
        return actions.tryWorkRestCommand(threadId, (expectedVersion, thread) => ({
          kind: THREAD_COMMAND.folder.confirmCompletion,
          threadId: folderThreadId,
          expectedVersion: version ?? expectedVersion,
          deliveryTarget: thread.title,
        }));
      case "snooze-checks":
        return { status: "refused", message: "Link a thread to wait for checks." };
      case "snooze":
        return actions.tryWorkRestCommand(threadId, (expectedVersion) => ({
          kind: THREAD_COMMAND.folder.snooze,
          threadId: folderThreadId,
          expectedVersion,
          until: decodeUtcTimestamp(change.until),
        }));
      case "wake":
        return actions.tryWorkRestCommand(threadId, (expectedVersion) => ({
          kind: THREAD_COMMAND.folder.wake,
          threadId: folderThreadId,
          expectedVersion,
        }));
      case "archive":
      case "restore":
        return actions.tryWorkRestCommand(threadId, (expectedVersion) => ({
          kind: THREAD_COMMAND.folder.changeLifecycle,
          threadId: folderThreadId,
          expectedVersion,
          lifecycle: change.kind === "archive" ? "archived" : "active",
        }));
    }
  };
  const send: Record<
    ThreadRoute,
    (threadId: string, change: RestStep, version?: AggregateVersion) => Promise<RestOutcome>
  > = {
    [THREAD_ROUTE.checkout]: sendCode,
    [THREAD_ROUTE.text]: sendFolderlessTurn,
    [THREAD_ROUTE.folder]: sendWork,
  };
  return send;
}

type Accepted = Extract<RestOutcome, { status: "ok" }>;

function pinUnchanged(change: ThreadRestChange, outcome: Accepted): boolean {
  return (
    (change.kind === "pin" || change.kind === "unpin") &&
    outcome.wasPinned === (change.kind === "pin")
  );
}

// Use the record the host accepted, even if the list changed between the click
// and dispatch. In particular, a Chat row reads its version just before sending.
async function undoChange(
  item: ThreadRestBatchItem,
  accepted: Accepted,
  sequence: number,
): Promise<RestOutcome | undefined> {
  const { actions, mode, threadId, change, before } = item;
  const inverse = inverseThreadRestChange(
    change,
    accepted.wasPinned === undefined
      ? before
      : { ...before, title: before?.title ?? "The thread", pinned: accepted.wasPinned },
    new Date(),
  );
  if ("kind" in inverse) return { status: "refused", message: inverse.reason };
  const send = senders(actions)[mode];
  let previous = accepted;
  let lastStep: RestStep | undefined;
  for (const step of inverse) {
    if (threadRestUndoStore.retired(sequence)) return undefined;
    if (step.kind === "pin" && previous.pinned === true) continue;
    if (
      previous.version === undefined &&
      (change.kind === "pin" ||
        change.kind === "unpin" ||
        change.kind === "settle" ||
        change.kind === "reopen" ||
        (mode === THREAD_ROUTE.checkout &&
          (change.kind === "snooze" || change.kind === "wake" || change.kind === "snooze-checks")))
    ) {
      return {
        status: "refused",
        message: "The computer didn’t confirm the thread version. Check the list.",
      };
    }
    const outcome = await send(threadId, step, previous.version);
    if (outcome.status === "refused") {
      return lastStep !== undefined && step.kind === "pin"
        ? {
            status: "refused",
            message: `${DONE_TITLES[lastStep.kind]}, but could not pin. ${outcome.message}`,
          }
        : outcome;
    }
    previous = outcome;
    lastStep = step;
  }
  return { status: "ok" };
}

/**
 * Sends one sidebar change through its mode's own command and, once the host
 * accepts it, offers Undo: the inverse change, sent as a new request.
 */
export function runThreadRestChange(input: {
  readonly actions: ThreadRestShellActions;
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly change: ThreadRestChange;
  readonly sequence: number;
  readonly before: ThreadRestRow | undefined;
  /** Told once the host accepted this change's Undo. */
  readonly onUndone?: () => void;
}): Promise<RestOutcome> {
  const { actions, mode, threadId, change, before } = input;
  const send = senders(actions)[mode];
  const noteRefusal = (act: string, outcome: RestOutcome): void => {
    if (outcome.status === "refused") actions.setWindowNotice(couldNot(act, outcome.message));
  };
  if (threadRestUndoStore.retired(input.sequence))
    return Promise.resolve({ status: "refused", message: "The window changed computers." });
  return send(threadId, change, openingVersion(change, before)).then((outcome) => {
    if (threadRestUndoStore.retired(input.sequence)) return outcome;
    noteRefusal(restAct(change.kind), outcome);
    if (outcome.status !== "ok" || pinUnchanged(change, outcome)) return outcome;
    // In front, the archived thread's own composer says so and offers Restore.
    if (change.kind === "archive" && actions.threadInFront() === threadId) return outcome;
    threadRestUndoStore.offer({
      sequence: input.sequence,
      title: DONE_TITLES[change.kind],
      detail:
        change.kind === "pin"
          ? "This thread won’t settle from inactivity."
          : change.kind === "archive" && before?.awaitingKind !== undefined
            ? `${before.title} was waiting for your answer. ${
                before.askEndsOnArchive === true
                  ? "Its question was withdrawn."
                  : "Restore it to answer."
              }`
            : (before?.title ?? "The thread"),
      undo: () => {
        void undoChange(input, outcome, input.sequence).then((undone) => {
          if (undone === undefined || threadRestUndoStore.retired(input.sequence)) return;
          noteRefusal(undoAct(change.kind), undone);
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
  const accepted: Array<{ item: ThreadRestBatchItem; outcome: Accepted }> = [];
  const refused: Array<{ readonly title: string; readonly message: string }> = [];
  for (const item of input.items) {
    if (threadRestUndoStore.retired(input.sequence)) return;
    const outcome = await senders(item.actions)[item.mode](
      item.threadId,
      item.change,
      openingVersion(item.change, item.before),
    );
    if (outcome.status === "ok") {
      if (!pinUnchanged(item.change, outcome)) accepted.push({ item, outcome });
    } else refused.push({ title: item.before?.title ?? "A thread", message: outcome.message });
  }
  const first = input.items[0];
  if (first === undefined || threadRestUndoStore.retired(input.sequence)) return;
  const notes = refused.map((entry) => `${entry.title}: ${entry.message}`);
  const change = first.change;
  if (accepted.length === 0) {
    if (notes.length > 0)
      first.actions.setWindowNotice(
        couldNot(
          restAct(change.kind, `${String(notes.length)} thread${notes.length === 1 ? "" : "s"}`),
          notes.join(" "),
        ),
      );
    return;
  }
  if (change.kind === "pin") notes.push("Pinned threads won’t settle from inactivity.");
  if (change.kind === "archive") {
    const asking = accepted.filter(({ item }) => item.before?.awaitingKind !== undefined);
    const withdrawn = asking.filter(({ item }) => item.before?.askEndsOnArchive === true).length;
    const answerable = asking.length - withdrawn;
    if (answerable > 0)
      notes.push(
        answerable === 1
          ? "One was waiting for your answer. Restore it to answer."
          : `${String(answerable)} were waiting for your answer. Restore them to answer.`,
      );
    if (withdrawn > 0)
      notes.push(
        withdrawn === 1
          ? "One had a question for you, which was withdrawn."
          : `${String(withdrawn)} had questions for you, which were withdrawn.`,
      );
  }
  threadRestUndoStore.offer({
    sequence: input.sequence,
    title: `${DONE_TITLES[change.kind]} ${String(accepted.length)}${
      refused.length === 0 ? "" : ` · ${String(refused.length)} refused`
    }`,
    detail: notes.length === 0 ? `${String(accepted.length)} threads` : notes.join(" "),
    undo: () => {
      void (async () => {
        const undoRefused: Array<string> = [];
        for (const { item, outcome: original } of accepted) {
          const outcome = await undoChange(item, original, input.sequence);
          if (outcome === undefined || threadRestUndoStore.retired(input.sequence)) return;
          if (outcome.status === "refused") {
            undoRefused.push(`${item.before?.title ?? "A thread"}: ${outcome.message}`);
          }
        }
        if (undoRefused.length > 0)
          first.actions.setWindowNotice(couldNot(undoAct(change.kind), undoRefused.join(" ")));
      })();
    },
  });
}

import { decodeAggregateVersion, type UtcTimestamp } from "@octant/contracts/events";
import { decodeThread, type Thread } from "@octant/contracts/thread";
import {
  settleUndoActivityTime,
  threadActivityTime,
  threadSettledFrom,
  withThreadPin,
  withoutThreadPin,
} from "./threadCompletionPolicy";
import { hasThreadCheckout } from "./threadPolicy";

/** The host resolves the model and any folder or checkout grants before creation. */
export function createThread(input: Omit<Thread, "lifecycle" | "version" | "updatedAt">): Thread {
  const { modelOptionValues, helperModel, ...fields } = input;
  return decodeThread({
    ...fields,
    // With no explicit choice the provider and the helper use their defaults.
    ...(modelOptionValues === undefined ? {} : { modelOptionValues }),
    ...(helperModel === undefined ? {} : { helperModel }),
    lifecycle: "active",
    version: 1,
    updatedAt: input.createdAt,
  });
}

/** Row edits still advance the journal version. Their activity stamp keeps the
 * conversation in place until another change gives it a new update time. */
export function nextThreadRevision(
  current: Thread,
  updatedAt: UtcTimestamp,
  activity: "advance" | "preserve" = "advance",
): Pick<Thread, "version" | "updatedAt" | "quietUpdate"> {
  return {
    version: decodeAggregateVersion(current.version + 1),
    updatedAt,
    ...(activity === "preserve"
      ? { quietUpdate: { at: updatedAt, activityAt: threadActivityTime(current) } }
      : {}),
  };
}

/** The choices a caller may apply after the host checks the current thread, version and live work. */
export type ThreadLifecycleEdit =
  | { readonly kind: "pin"; readonly pinned: boolean }
  | { readonly kind: "rename"; readonly title: string }
  | { readonly kind: "archive" | "restore" }
  | { readonly kind: "auto-settle"; readonly choice: "default" | "never" }
  | { readonly kind: "settle"; readonly by: NonNullable<Thread["settledBy"]> }
  | { readonly kind: "snooze"; readonly snooze: Omit<NonNullable<Thread["snooze"]>, "at"> }
  | { readonly kind: "reopen"; readonly undoesSettle?: true | undefined }
  | { readonly kind: "wake" };

/** A resumed conversation leaves its rest behind. Never is a standing preference. */
export function withoutThreadRest<T extends Thread>(thread: T) {
  const {
    completedAt: _completedAt,
    snooze: _snooze,
    settledBy: _settledBy,
    settledFrom: _settledFrom,
    ...rest
  } = thread;
  return rest;
}

function withoutDoneMark(thread: Thread): Thread {
  const {
    completionConfirmed: _confirmed,
    completionEvidence: _evidence,
    completionReceiptId: _receipt,
    markedDoneAt: _marked,
    ...unmarked
  } = thread;
  return unmarked;
}

/** Every ordinary edit produces one immutable snapshot for the thread's next journal version.
 * This function never takes a replacement grant, Project, provider or identity from an edit.
 */
export function editThread(
  current: Thread,
  edit: ThreadLifecycleEdit,
  updatedAt: UtcTimestamp,
): Thread {
  const quiet = edit.kind === "pin" || edit.kind === "rename" || edit.kind === "snooze";
  const next = {
    ...current,
    ...nextThreadRevision(current, updatedAt, quiet ? "preserve" : "advance"),
  };
  switch (edit.kind) {
    case "pin":
      return withThreadPin(next, edit.pinned);
    case "rename":
      return { ...next, title: edit.title };
    case "snooze":
      return { ...withoutThreadRest(next), snooze: { ...edit.snooze, at: updatedAt } };
    case "archive":
    case "restore": {
      // A check wait follows one active checkout. An ordinary timer survives archiving.
      const lifecycle = edit.kind === "archive" ? "archived" : "active";
      const { snooze, ...rest } = next;
      if (hasThreadCheckout(current) && snooze?.checkWaitGeneration) return { ...rest, lifecycle };
      // Restoring a folder's completed document reopens it. A checkout's separate
      // Done mark remains until the person explicitly chooses Reopen.
      if (
        current.access !== undefined &&
        current.lifecycle === "archived" &&
        lifecycle === "active"
      ) {
        return { ...withoutDoneMark(next), lifecycle };
      }
      return { ...next, lifecycle };
    }
    case "auto-settle": {
      const { autoSettle: _old, ...rest } = next;
      return edit.choice === "never" ? { ...rest, autoSettle: "never" } : rest;
    }
    case "settle":
      return {
        ...withoutThreadPin(withoutThreadRest(next)),
        completedAt: updatedAt,
        settledBy: edit.by,
        ...(edit.by === "person" || edit.by === "agent"
          ? { settledFrom: threadSettledFrom(current, updatedAt) }
          : {}),
      };
    case "wake":
    case "reopen": {
      // Waking a snooze leaves Done intact. Only a genuine Undo restores activity.
      const activityAt = settleUndoActivityTime(current, {
        undoesSettle: edit.kind === "reopen" && edit.undoesSettle === true,
      });
      return {
        ...withoutThreadRest(edit.kind === "reopen" ? withoutDoneMark(next) : next),
        unsettledAt: updatedAt,
        ...(activityAt === undefined ? {} : { quietUpdate: { at: updatedAt, activityAt } }),
      };
    }
  }
}

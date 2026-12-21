import {
  ChatCommandResult,
  CodeCommandResult,
  WorkThreadCommandResult,
  decodeHostAnswer,
} from "@octant/contracts";
import {
  MobileInboxFailure,
  readMobileThreadPage,
  type MobileInboxRow,
  type MobileRemoteTransport,
} from "./mobileInboxClient";
import { reopenMayMarkSettleUndo } from "@octant/domain/thread-completion-policy";

/**
 * What the phone may do to a thread's place in the list, through the same
 * commands a desktop row menu sends: snooze it until a time, wake it, put it
 * away or reopen it, and pin or unpin it, each through its own mode's command
 * (a host older than the Chat and Work pin refuses those, and its sentence
 * shows). It may also rename, archive or restore a thread, and mark a Code
 * thread done. A Work thread's Done needs its delivery target, which a
 * row does not carry, so it is refused here and left to Settle. The host checks
 * authority and the thread's version.
 */
export type MobileThreadRestAction =
  | { readonly kind: "snooze"; readonly until: string }
  | { readonly kind: "wake" }
  | { readonly kind: "put-away" }
  /** `undoesSettle`: the Undo of a Settle, which leaves the row's place and age alone. */
  | { readonly kind: "reopen"; readonly undoesSettle?: true }
  | { readonly kind: "pin"; readonly pinned: boolean }
  | { readonly kind: "auto-settle"; readonly autoSettle: "default" | "never" }
  | { readonly kind: "rename"; readonly title: string }
  | { readonly kind: "archive" }
  | { readonly kind: "unarchive" }
  | { readonly kind: "mark-done" };

export type MobileThreadRestResult =
  | {
      readonly status: "done";
      /** The thread's version after the command, when the host's answer names it. */
      readonly version?: number;
      /** A Settle may put the thread beyond the next bounded list read. */
      readonly settledFrom?: NonNullable<MobileInboxRow["settledFrom"]>;
    }
  | { readonly status: "refused"; readonly message: string };

const PATHS: Readonly<Record<MobileInboxRow["mode"], string>> = {
  chat: "/api/chat/commands",
  work: "/api/work/threads/commands",
  code: "/api/code/commands",
};

function commandKind(
  action: MobileThreadRestAction,
  mode: MobileInboxRow["mode"],
): string | undefined {
  if (action.kind === "pin") return `pin-${mode}-thread`;
  if (action.kind === "auto-settle") return `set-${mode}-thread-auto-settle`;
  if (action.kind === "mark-done") return mode === "code" ? "mark-code-thread-done" : undefined;
  if (action.kind === "rename") return `rename-${mode}-thread`;
  if (action.kind === "archive" || action.kind === "unarchive")
    return `change-${mode}-thread-lifecycle`;
  const verb =
    action.kind === "put-away"
      ? "complete"
      : action.kind === "snooze"
        ? "snooze"
        : action.kind === "wake"
          ? "wake"
          : "reopen";
  return `${verb}-${mode}-thread`;
}

export async function setMobileThreadRest(input: {
  readonly transport: MobileRemoteTransport;
  readonly row: Pick<MobileInboxRow, "mode" | "threadId" | "version" | "settledFrom">;
  readonly action: MobileThreadRestAction;
}): Promise<MobileThreadRestResult> {
  const kind = commandKind(input.action, input.row.mode);
  if (kind === undefined) {
    return {
      status: "refused",
      message: "Only a Code thread can be marked done from the phone. Settle this one instead.",
    };
  }
  // Marked only where the computer recorded the Settle: one that predates the
  // mark records none and refuses a field it does not know.
  const undoesSettle =
    input.action.kind === "reopen" &&
    input.action.undoesSettle === true &&
    reopenMayMarkSettleUndo(input.row);
  return postThreadCommand(input.transport, input.row, {
    kind,
    ...(undoesSettle ? { undoesSettle: true } : {}),
    ...(input.action.kind === "snooze" ? { until: input.action.until } : {}),
    ...(input.action.kind === "pin" ? { pinned: input.action.pinned } : {}),
    ...(input.action.kind === "auto-settle" ? { autoSettle: input.action.autoSettle } : {}),
    ...(input.action.kind === "rename" ? { title: input.action.title } : {}),
    ...(input.action.kind === "archive" ? { lifecycle: "archived" } : {}),
    ...(input.action.kind === "unarchive" ? { lifecycle: "active" } : {}),
  });
}

/**
 * The way back from an archive. An archived thread has left the phone's list
 * and its version moved on. When the archive's own answer named the new version
 * the row carries it, and the thread is restored with it: the computer's thread
 * list read is refused to a session that does not act as the host's person, and
 * an older host has none, while the archive command itself works there. Without
 * it the computer's archive is read for the thread as it stands now.
 */
export async function restoreArchivedMobileThread(input: {
  readonly transport: MobileRemoteTransport;
  readonly row: Pick<MobileInboxRow, "mode" | "threadId" | "version">;
  readonly readArchive?: typeof readMobileThreadPage;
}): Promise<MobileThreadRestResult> {
  if (input.row.version !== undefined) {
    return setMobileThreadRest({
      transport: input.transport,
      row: input.row,
      action: { kind: "unarchive" },
    });
  }
  const read = input.readArchive ?? readMobileThreadPage;
  const page = await read(input.transport, { shelf: "archived" });
  const held = page.rows.find(
    (entry) =>
      entry.mode === input.row.mode && String(entry.threadId) === String(input.row.threadId),
  );
  if (held === undefined) {
    return { status: "refused", message: "This thread is no longer in the archive." };
  }
  return setMobileThreadRest({
    transport: input.transport,
    row: held,
    action: { kind: "unarchive" },
  });
}

/**
 * Opt a usage-limited Chat, Work, or Code turn into resuming when the
 * provider's limit resets, or withdraw that opt-in, as the desktop's
 * usage-limit notice does. The host binds the opt-in to the stopped turn and
 * fires it at the reset.
 */
export function setMobileUsageResume(input: {
  readonly transport: MobileRemoteTransport;
  readonly row: Pick<MobileInboxRow, "mode" | "threadId" | "version">;
  readonly action:
    | { readonly kind: "schedule"; readonly turnId: string; readonly attemptId?: string }
    | { readonly kind: "cancel" };
}): Promise<MobileThreadRestResult> {
  const mode = input.row.mode;
  if (input.action.kind === "cancel") {
    return postThreadCommand(input.transport, input.row, { kind: `cancel-${mode}-usage-resume` });
  }
  if (mode === "chat") {
    if (input.action.attemptId === undefined) {
      return Promise.resolve({
        status: "refused",
        message: "Refresh the thread and try again.",
      });
    }
    return postThreadCommand(input.transport, input.row, {
      kind: "schedule-chat-usage-resume",
      turnId: input.action.turnId,
      attemptId: input.action.attemptId,
    });
  }
  return postThreadCommand(input.transport, input.row, {
    kind: `schedule-${mode}-usage-resume`,
    ...(mode === "work" ? { turnId: input.action.turnId } : { operationId: input.action.turnId }),
  });
}

/**
 * Sets whether the host may continue an interrupted turn automatically after
 * restart for this thread (host-person Full devices only; host enforces).
 */
export function setMobileThreadRestartContinuation(input: {
  readonly transport: MobileRemoteTransport;
  readonly row: Pick<MobileInboxRow, "mode" | "threadId" | "version">;
  readonly continueAfterRestart: boolean;
}): Promise<MobileThreadRestResult> {
  const kind =
    input.row.mode === "chat"
      ? "set-chat-thread-restart-continuation"
      : input.row.mode === "work"
        ? "set-work-thread-restart-continuation"
        : "set-code-thread-restart-continuation";
  return postThreadCommand(input.transport, input.row, {
    kind,
    continueAfterRestart: input.continueAfterRestart,
  });
}

async function postThreadCommand(
  transport: MobileRemoteTransport,
  row: Pick<MobileInboxRow, "mode" | "threadId" | "version">,
  fields: Record<string, unknown>,
): Promise<MobileThreadRestResult> {
  if (row.version === undefined) {
    return { status: "refused", message: "Refresh the list and try again." };
  }
  const response = await transport.authenticatedFetch({
    method: "POST",
    path: PATHS[row.mode],
    contentType: "application/json",
    body: JSON.stringify({ ...fields, threadId: row.threadId, expectedVersion: row.version }),
  });
  if (response.status === 409) {
    return { status: "refused", message: "The thread changed on the host. Refresh and try again." };
  }
  if (response.status === 403) {
    return { status: "refused", message: "This host does not let this device change that." };
  }
  if (!response.ok) {
    return { status: "refused", message: await refusalMessage(response) };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new MobileInboxFailure("unavailable", "The host returned an invalid response.");
  }
  const version = answeredVersion(body);
  const result =
    row.mode === "work"
      ? decodeHostAnswer(WorkThreadCommandResult)(body)
      : row.mode === "chat"
        ? decodeHostAnswer(ChatCommandResult)(body)
        : decodeHostAnswer(CodeCommandResult)(body);
  if (!("kind" in result)) return { status: "refused", message: result.message };
  const settledFrom = result.kind === "thread-updated" ? result.thread.settledFrom : undefined;
  return {
    status: "done",
    ...(version === undefined ? {} : { version }),
    ...(settledFrom === undefined ? {} : { settledFrom }),
  };
}

/**
 * The thread's version after a command, from the answer the host decoded: a
 * lifecycle change names it, and a thread update carries the thread. Absent
 * when the answer says neither, so a caller never trusts a stale one.
 */
function answeredVersion(body: unknown): number | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  if ("version" in body && typeof body.version === "number") return body.version;
  if ("thread" in body && typeof body.thread === "object" && body.thread !== null) {
    if ("version" in body.thread && typeof body.thread.version === "number") {
      return body.thread.version;
    }
  }
  return undefined;
}

async function refusalMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { readonly message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // An unreadable refusal falls back to the generic sentence below.
  }
  return "The host refused the change. Nothing changed.";
}

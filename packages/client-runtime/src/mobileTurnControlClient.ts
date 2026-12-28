import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  THREAD_COMMAND_PATH,
  serializeThreadCommand,
  THREAD_ROUTE,
  THREAD_COMMAND,
} from "@octant/contracts/thread-protocol";
import {
  type CanvasContextSelection,
  type CodeOperationCommand,
  type SideChatDraftReturnReference,
  decodeCancelFolderTurnCommand,
  decodeHostAnswer,
  decodeThreadMessageQueueCommand,
  decodeThreadMessageQueuePayload,
  decodeThreadMessageQueueScope,
  type ThreadMessageQueueCommand,
  ThreadMessageQueueReadResult,
  type ThreadMessageQueueRefusalReason,
  ThreadMessageQueueResult,
  type ThreadMessageQueueSnapshot,
  FolderTurnCancelResult,
} from "@octant/contracts";
import { executeMobileCodeOperation } from "./mobileCodeOperationsClient";
import { MobileInboxFailure, type MobileRemoteTransport } from "./mobileInboxClient";
import { queueOrderAfterMove } from "./threadQueueRules";
import { postWithTypedClaim } from "./typedClaim";

/*
 * Acting on a running turn from the phone: the person's own Stop, and the
 * thread's message queue. Both are the computer's. The queue lives there, so
 * the phone keeps nothing to send later.
 */

export type MobileStopResult =
  | { readonly status: "stopped" }
  | { readonly status: "refused"; readonly message: string };

const STOP_FAILED = "The turn could not be stopped. Nothing changed.";
const QUEUE_FAILED = "The message queue is unavailable. Your draft stays here.";
const QUEUE_CHANGE_FAILED = "The message queue did not answer. Check it before you try again.";
const QUEUE_CHANGED = "The queue changed. Check it and try again.";
const QUEUE_NEEDS_UPDATE = "Octant on that computer needs an update before you can do this here.";

async function refusalMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (typeof body === "object" && body !== null && "message" in body) {
      const { message } = body;
      if (typeof message === "string" && message.trim().length > 0) return message;
    }
  } catch {
    // The status alone says it was refused.
  }
  return fallback;
}

/** Stops the folder turn the person saw running; a turn that already ended is stopped. */
export async function stopMobileFolderTurn(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly turnId: string;
  readonly requestId: string;
}): Promise<MobileStopResult> {
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: THREAD_COMMAND_PATH.cancelFolderTurn,
    body: serializeThreadCommand(
      decodeCancelFolderTurnCommand({
        kind: THREAD_COMMAND.folder.cancelTurn,
        requestId: input.requestId,
        threadId: input.threadId,
        turnId: input.turnId,
      }),
    ),
  });
  if (!response.ok)
    return { status: "refused", message: await refusalMessage(response, STOP_FAILED) };
  try {
    const result = decodeHostAnswer(FolderTurnCancelResult)(await response.json());
    return String(result.turnId) === input.turnId
      ? { status: "stopped" }
      : { status: "refused", message: STOP_FAILED };
  } catch {
    return { status: "refused", message: STOP_FAILED };
  }
}

/** Stops the checkout turn the person saw running, and no turn that replaced it. */
export async function stopMobileCheckoutTurn(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly checkoutId: string;
  readonly turnOperationId: string;
}): Promise<MobileStopResult> {
  type Cancel = Extract<CodeOperationCommand, { readonly kind: "cancel-provider-turn" }>;
  const result = await executeMobileCodeOperation(input.transport, {
    kind: "cancel-provider-turn",
    operationId: globalThis.crypto.randomUUID() as Cancel["operationId"],
    threadId: input.threadId as Cancel["threadId"],
    checkoutId: input.checkoutId as Cancel["checkoutId"],
    turnOperationId: input.turnOperationId as NonNullable<Cancel["turnOperationId"]>,
  });
  // A stop that came too late answers as that turn's state, which is no stop.
  if (result.kind === "provider-turn-state" && result.state === "failed")
    return { status: "refused", message: result.failure?.message ?? STOP_FAILED };
  return result.kind === "operation-failed"
    ? { status: "refused", message: result.failure.message }
    : { status: "stopped" };
}

export interface MobileQueueScope {
  readonly mode: ThreadRoute;
  readonly threadId: string;
}

export type MobileQueueResult =
  | { readonly status: "queued"; readonly snapshot: ThreadMessageQueueSnapshot }
  | {
      readonly status: "refused";
      readonly message: string;
      /** The computer's own reason, where it gave one. */
      readonly reason?: ThreadMessageQueueRefusalReason;
    };

/**
 * What came of changing the queue. `changed`: someone else changed it first in
 * a way this change does not fit, so nothing was done, and this is the queue as
 * the computer now holds it.
 */
export type MobileQueueChangeResult =
  | MobileQueueResult
  | {
      readonly status: "changed";
      readonly message: string;
      readonly snapshot: ThreadMessageQueueSnapshot;
    };

/**
 * A send also ends with no answer at all, which says nothing of the message, or
 * withdrawn by the person before it left.
 */
export type MobileSendResult =
  | MobileQueueResult
  | { readonly status: "unreachable" }
  | { readonly status: "withdrawn" };

const REFUSAL: Readonly<Partial<Record<ThreadMessageQueueRefusalReason, string>>> = {
  unauthorized: "This phone may not queue messages here.",
  "authority-revoked": "This phone may not queue messages here.",
  "queue-full": "The queue is full.",
  "invalid-payload": "This message cannot be queued.",
  "not-found": "That message is no longer queued.",
  "not-editable": "That message is already being sent.",
  "thread-unavailable": "This thread is unavailable.",
  "storage-unavailable": "The computer could not store the message.",
  "content-unavailable": "The computer no longer has this message's files.",
  paused: "The queue is paused. Resume it first.",
  "invalid-order": QUEUE_CHANGED,
};

function heldFor(
  snapshot: ThreadMessageQueueSnapshot,
  scope: MobileQueueScope,
): ThreadMessageQueueSnapshot {
  if (
    snapshot.scope.mode !== scope.mode ||
    String(snapshot.scope.threadId) !== String(scope.threadId)
  )
    throw new MobileInboxFailure("unavailable", "The host returned a different thread's queue.");
  return snapshot;
}

/** What waits in the thread's queue; undefined where this phone may not read one. */
export async function loadMobileMessageQueue(
  transport: MobileRemoteTransport,
  scope: MobileQueueScope,
): Promise<ThreadMessageQueueSnapshot | undefined> {
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: "/api/thread-message-queue",
    query: `?${new URLSearchParams({ mode: scope.mode, threadId: scope.threadId })}`,
  });
  // An older computer has no queue, and some sessions may not read one. Any
  // other failure says nothing about the queue.
  if (response.status === 401 || response.status === 403 || response.status === 404)
    return undefined;
  if (!response.ok)
    throw new MobileInboxFailure("unavailable", "The message queue could not be read.");
  const result = decodeHostAnswer(ThreadMessageQueueReadResult)(await response.json());
  return result.status === "refused" ? undefined : heldFor(result.snapshot, scope);
}

/** The commands an older host does not know, and so refuses as invalid. */
const NEWER_COMMANDS: ReadonlySet<ThreadMessageQueueCommand["kind"]> = new Set([
  "send-now",
  "reorder",
  "pause",
  "resume",
]);

async function send(
  transport: MobileRemoteTransport,
  command: ThreadMessageQueueCommand,
): Promise<ThreadMessageQueueResult | string> {
  // A host that predates the typed claim refuses it as invalid, so the same
  // command goes once more without it.
  const post = (body: object) =>
    postWithTypedClaim(body, (sent) =>
      transport.authenticatedFetch({
        method: "POST",
        path: "/api/thread-message-queue/commands",
        body: JSON.stringify(sent),
      }),
    );
  let response = await post(command);
  if (response.status === 400 && command.kind === "enqueue" && command.timing !== undefined) {
    // So does one that predates keeping a message for the next turn. It never
    // steers a paired device's message either, so without the field the message
    // still waits, as was asked.
    const { timing: _timing, ...untimed } = command;
    response = await post(untimed);
  }
  if (response.status >= 500)
    throw new MobileInboxFailure("unavailable", "The message queue did not answer.");
  if (response.status === 400 && NEWER_COMMANDS.has(command.kind)) return QUEUE_NEEDS_UPDATE;
  if (!response.ok) return refusalMessage(response, QUEUE_FAILED);
  const result = decodeHostAnswer(ThreadMessageQueueResult)(await response.json());
  if (result.requestId !== command.requestId) return QUEUE_FAILED;
  if (result.status !== "refused")
    heldFor(result.snapshot, {
      mode: command.scope.mode,
      threadId: String(command.scope.threadId),
    });
  return result;
}

type QueueCommandFields = Readonly<Record<string, unknown>>;

/**
 * Sends a command on the version read. When that moved, it is made again for
 * the queue the computer now holds and sent once more; one that no longer fits
 * is not sent, and the person sees the queue as it is.
 */
async function change(
  transport: MobileRemoteTransport,
  snapshot: ThreadMessageQueueSnapshot,
  fieldsFor: (held: ThreadMessageQueueSnapshot) => QueueCommandFields | undefined,
  stillWanted?: () => boolean,
): Promise<MobileQueueChangeResult | { readonly status: "withdrawn" }> {
  let held = snapshot;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (stillWanted?.() === false) return { status: "withdrawn" };
    const fields = fieldsFor(held);
    if (fields === undefined) break;
    const result = await send(
      transport,
      decodeThreadMessageQueueCommand({
        ...fields,
        scope: decodeThreadMessageQueueScope(held.scope),
        requestId: globalThis.crypto.randomUUID(),
        expectedVersion: held.version,
      }),
    );
    if (typeof result === "string") return { status: "refused", message: result };
    if (result.status === "refused")
      return {
        status: "refused",
        reason: result.reason,
        // The host names the artifact a bare `/deck` and its kin open, which
        // a phone cannot open from its queue. It sends a phone that refusal
        // as `invalid-payload`, the reason every app decodes, with the name.
        message:
          (result.reason === "artifact-command" || result.reason === "invalid-payload") &&
          result.message !== undefined
            ? result.message
            : (REFUSAL[result.reason] ?? QUEUE_FAILED),
      };
    if (result.status !== "conflict") return { status: "queued", snapshot: result.snapshot };
    held = result.snapshot;
  }
  return { status: "changed", message: QUEUE_CHANGED, snapshot: held };
}

/** One change to what waits; a lost answer is a refusal, since the next read shows what it did. */
async function changeQueue(
  transport: MobileRemoteTransport,
  snapshot: ThreadMessageQueueSnapshot,
  fieldsFor: (held: ThreadMessageQueueSnapshot) => QueueCommandFields | undefined,
): Promise<MobileQueueChangeResult> {
  try {
    const result = await change(transport, snapshot, fieldsFor);
    return result.status === "withdrawn"
      ? { status: "refused", message: QUEUE_CHANGE_FAILED }
      : result;
  } catch {
    return { status: "refused", message: QUEUE_CHANGE_FAILED };
  }
}

/**
 * Sends a message through the thread's queue. While a turn runs the computer
 * offers it to that turn where it can take it, unless `timing` keeps it for the
 * next one. An idle thread starts on it at once. The answer is the queue, never
 * a promise that the turn took the message: the queue says what became of it.
 *
 * The computer keeps the id of every message it accepted, also once the message
 * has left the queue, and answers a second send of it without taking it again.
 * So a lost answer is asked for with the same id, now or by a later call: never
 * by looking for the message in the queue, which it may already have left.
 */
export async function queueMobileMessage(input: {
  readonly transport: MobileRemoteTransport;
  readonly scope: MobileQueueScope;
  /** The same for every attempt to send one message. */
  readonly messageId: string;
  readonly prompt: string;
  readonly attachmentIds?: ReadonlyArray<string>;
  readonly fileMentionPaths?: ReadonlyArray<string>;
  /** Side Chat replies in this draft; the host checks each again before it sends. */
  readonly sideChatReturns?: ReadonlyArray<SideChatDraftReturnReference>;
  readonly canvasSelections?: ReadonlyArray<CanvasContextSelection>;
  /** Keeps the message out of the turn that runs. */
  readonly timing?: "next-turn" | undefined;
  /** The person typed these words on this phone. */
  readonly typedByPerson?: boolean;
  /** Asked each time just before the message leaves. */
  readonly stillWanted?: () => boolean;
}): Promise<MobileSendResult> {
  const payload = {
    mode: input.scope.mode,
    prompt: input.prompt,
    ...(input.attachmentIds === undefined || input.attachmentIds.length === 0
      ? {}
      : { attachmentIds: input.attachmentIds }),
    ...((input.scope.mode === THREAD_ROUTE.folder || input.scope.mode === THREAD_ROUTE.checkout) &&
    input.fileMentionPaths !== undefined &&
    input.fileMentionPaths.length > 0
      ? { fileMentionPaths: [...input.fileMentionPaths] }
      : {}),
    ...(input.sideChatReturns === undefined || input.sideChatReturns.length === 0
      ? {}
      : { sideChatReturns: [...input.sideChatReturns] }),
    ...(input.canvasSelections !== undefined && input.canvasSelections.length > 0
      ? { canvasSelections: [...input.canvasSelections] }
      : {}),
    ...(input.typedByPerson === true ? { typedByPerson: true } : {}),
  };
  try {
    decodeThreadMessageQueuePayload(payload);
  } catch {
    // A message the contract does not take will not be taken later either.
    return { status: "refused", message: "This message cannot be queued." };
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const snapshot = await loadMobileMessageQueue(input.transport, input.scope);
      if (input.stillWanted?.() === false) return { status: "withdrawn" };
      if (snapshot === undefined)
        return {
          status: "refused",
          message: "This computer takes no message from this phone here.",
        };
      const sent = await change(
        input.transport,
        snapshot,
        () => ({
          kind: "enqueue",
          messageId: input.messageId,
          payload,
          ...(input.timing === undefined ? {} : { timing: input.timing }),
        }),
        input.stillWanted,
      );
      return sent.status === "changed" ? { status: "refused", message: sent.message } : sent;
    } catch {
      // Lost, or an answer this build cannot read: asked again, then left open.
    }
  }
  return { status: "unreachable" };
}

interface QueueChange {
  readonly transport: MobileRemoteTransport;
  readonly snapshot: ThreadMessageQueueSnapshot;
}
interface QueuedMessageChange extends QueueChange {
  readonly messageId: string;
}

export function removeMobileQueuedMessage(
  input: QueuedMessageChange,
): Promise<MobileQueueChangeResult> {
  return changeQueue(input.transport, input.snapshot, () => ({
    kind: "remove",
    messageId: input.messageId,
  }));
}

/**
 * Changes a waiting message's words, while it still waits. Words someone else
 * has changed since are not written over.
 */
export function editMobileQueuedMessage(
  input: QueuedMessageChange & {
    readonly prompt: string;
    readonly typedByPerson?: boolean;
  },
): Promise<MobileQueueChangeResult> {
  const revisionIn = (queue: ThreadMessageQueueSnapshot) =>
    queue.items.find((item) => String(item.messageId) === input.messageId)?.revision;
  const revision = revisionIn(input.snapshot);
  return changeQueue(input.transport, input.snapshot, (held) =>
    revisionIn(held) !== revision
      ? undefined
      : {
          kind: "edit",
          messageId: input.messageId,
          prompt: input.prompt.trim(),
          ...(input.typedByPerson === true ? { typedByPerson: true } : {}),
        },
  );
}

/**
 * Moves a waiting message to the front of the queue. The computer then offers
 * it to the running turn where this phone may steer it, and otherwise the
 * message starts the next turn.
 */
export function sendMobileQueuedMessageNow(
  input: QueuedMessageChange,
): Promise<MobileQueueChangeResult> {
  return changeQueue(input.transport, input.snapshot, () => ({
    kind: "send-now",
    messageId: input.messageId,
  }));
}

/**
 * Moves a waiting message one step. The person moved it in the order they saw,
 * so an order that changed since is shown again instead of moved in.
 */
export function moveMobileQueuedMessage(
  input: QueuedMessageChange & { readonly step: -1 | 1 },
): Promise<MobileQueueChangeResult> {
  const order = (queue: ThreadMessageQueueSnapshot) =>
    queue.items.map((item) => String(item.messageId)).join();
  const seen = order(input.snapshot);
  return changeQueue(input.transport, input.snapshot, (held) => {
    const messageIds =
      order(held) === seen
        ? queueOrderAfterMove(held.items, input.messageId, input.step)
        : undefined;
    return messageIds === undefined ? undefined : { kind: "reorder", messageIds };
  });
}

/** Holds the queue after the running turn, until someone resumes it. */
export function pauseMobileMessageQueue(input: QueueChange): Promise<MobileQueueChangeResult> {
  return changeQueue(input.transport, input.snapshot, () => ({ kind: "pause" }));
}

/**
 * Lets a held queue continue. Resuming says the person has looked at what
 * waits, so messages that came in since are shown to them first.
 */
export function resumeMobileMessageQueue(input: QueueChange): Promise<MobileQueueChangeResult> {
  const seen = new Set(input.snapshot.items.map((item) => `${item.messageId}:${item.revision}`));
  return changeQueue(input.transport, input.snapshot, (held) =>
    held.items.every((item) => seen.has(`${item.messageId}:${item.revision}`))
      ? { kind: "resume" }
      : undefined,
  );
}

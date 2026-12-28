import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  holdMobileThreadAttachment,
  loadMobileFolderlessThread,
  MobileInboxFailure,
  openMobileWaitingThread,
  queueMobileMessage,
  type MobileInboxRow,
  type MobileRemoteTransport,
  type RemoteSessionStanding,
} from "@octant/client-runtime";
import { MAX_THREAD_MESSAGE_QUEUE_PROMPT_CHARACTERS } from "@octant/contracts/thread-message-queue";
import { MOBILE_COPY } from "../copy";
import { uploadStagedThreadAttachments } from "../inbox/thread/uploadThreadAttachment";
import type { MobileHostHealth } from "../session/MobileHostSessionHub";
import { evaluateShareHost } from "./shareDestinations";
import type { ShareDelivery } from "./shareDrafts";
import type { ValidatedStagedAttachment } from "./shareValidation";
import { spokenLocale, t } from "../language/translate";

export type SendSharedNewThreadResult =
  | { readonly status: "sent"; readonly row: MobileInboxRow }
  | { readonly status: "refused"; readonly message: string };

function titleForSharedThread(
  prompt: string,
  attachments: ReadonlyArray<ValidatedStagedAttachment>,
): string {
  const firstLine = prompt.trim().split(/\r?\n/, 1)[0]?.trim();
  if (firstLine !== undefined && firstLine.length > 0) {
    return firstLine.length <= 72 ? firstLine : `${firstLine.slice(0, 71).trimEnd()}…`;
  }
  const firstAttachment = attachments[0]?.displayName.trim();
  if (firstAttachment !== undefined && firstAttachment.length > 0) {
    return firstAttachment.length <= 72
      ? firstAttachment
      : `${firstAttachment.slice(0, 71).trimEnd()}…`;
  }
  // The computer keeps this title, so it stays as the computer writes its own.
  return "New thread";
}

/**
 * Executes New thread from the "Send to…" sheet when the person taps Send.
 * The thread is created only on Send (so discarding never leaves an empty
 * thread), uploads and the first message use stable ids across retries, and
 * unmodified shared text is never marked `typedByPerson`.
 *
 * Refuses stale, unreachable, or restricted computers without sending anything
 * or touching the offline outbox.
 */
export async function sendSharedNewThread(input: {
  readonly hostId: string;
  readonly hostLabel: string;
  readonly health: MobileHostHealth | undefined;
  readonly transport: MobileRemoteTransport | undefined;
  readonly standing: RemoteSessionStanding | undefined;
  readonly prompt: string;
  readonly typedByPerson?: true;
  readonly attachments: ReadonlyArray<ValidatedStagedAttachment>;
  readonly delivery: ShareDelivery;
  /** Save each reservation before sending anything the user might retry. */
  readonly remember: (delivery: ShareDelivery) => Promise<void>;
  readonly stillWanted: () => boolean;
  readonly onCleanupStaged: () => Promise<void>;
}): Promise<SendSharedNewThreadResult> {
  const eligibility = evaluateShareHost({
    host: { hostId: input.hostId, label: input.hostLabel },
    health: input.health,
    transport: input.transport,
    standing: input.standing,
  });
  if (!eligibility.enabled || input.transport?.hostId !== input.hostId) {
    return {
      status: "refused",
      message: eligibility.disabledReason ?? MOBILE_COPY.shareComputerUnreachable,
    };
  }
  const trimmedPrompt = input.prompt.trim();
  if (trimmedPrompt.length === 0) {
    return { status: "refused", message: t("Add a message before sending.") };
  }

  // Reject local input before creating a thread or freezing an uncertain send.
  if (trimmedPrompt.length > MAX_THREAD_MESSAGE_QUEUE_PROMPT_CHARACTERS) {
    const limit = MAX_THREAD_MESSAGE_QUEUE_PROMPT_CHARACTERS.toLocaleString(spokenLocale());
    return { status: "refused", message: t`Shorten your message to ${limit} characters or fewer.` };
  }
  const { delivery, stillWanted } = input;
  const original = input.transport;
  // An attachment picker, sheet lock, or removal of this pairing can occur
  // between the thread lookup and creation, or between automatic retries.
  const transport: MobileRemoteTransport = {
    hostId: original.hostId,
    authenticatedFetch: async (request) => {
      if (!stillWanted())
        throw new MobileInboxFailure("unavailable", MOBILE_COPY.shareComputerUnreachable);
      return original.authenticatedFetch(request);
    },
  };
  const { threadId, messageId, attachmentIds } = delivery;
  const unavailable = { status: "refused", message: MOBILE_COPY.shareComputerUnreachable } as const;
  if (!stillWanted() || attachmentIds.length !== input.attachments.length) return unavailable;
  const attempted = delivery.attempted
    ? delivery
    : { ...delivery, attempted: true, typedByPerson: input.typedByPerson === true };
  const enqueue = () =>
    queueMobileMessage({
      transport,
      scope: { mode: THREAD_ROUTE.text, threadId },
      messageId,
      prompt: trimmedPrompt,
      attachmentIds,
      typedByPerson: attempted.typedByPerson,
      timing: "next-turn",
      stillWanted,
    });
  try {
    await input.remember(delivery);
    if (!stillWanted()) return unavailable;
    // After an unanswered send the computer may have consumed the files.
    // Ask for the same message first. Only upload again if it needs them.
    let result = delivery.attempted ? await enqueue() : undefined;
    if (
      result === undefined ||
      (result.status === "refused" && result.reason === "content-unavailable")
    ) {
      if (!delivery.attempted) {
        const opened = await openMobileWaitingThread({
          transport,
          thread: { mode: THREAD_ROUTE.text, threadId },
          prompt: trimmedPrompt,
        });
        if (opened.status !== "open") return opened.status === "refused" ? opened : unavailable;
      }
      for (const [index, attachment] of input.attachments.entries()) {
        const attachmentId = attachmentIds[index];
        if (!stillWanted() || attachmentId === undefined) return unavailable;
        const upload = await holdMobileThreadAttachment(THREAD_ROUTE.text, {
          transport,
          threadId,
          attachmentId,
          displayName: attachment.displayName,
          mediaType: attachment.mediaType,
          bytes: attachment.bytes,
        });
        if (upload.status === "refused") return upload;
        if (upload.status === "unreachable")
          return { status: "refused", message: MOBILE_COPY.attachFailed };
      }
      if (!stillWanted()) return unavailable;
      await input.remember(attempted);
      if (!stillWanted()) return unavailable;
      result = await enqueue();
    }
    if (result.status !== "queued") return result.status === "refused" ? result : unavailable;
    await input.onCleanupStaged().catch(() => undefined);
    let row: MobileInboxRow = {
      hostId: input.transport.hostId,
      mode: THREAD_ROUTE.text,
      threadId,
      title: titleForSharedThread(trimmedPrompt, input.attachments),
      status: "active",
      freshness: new Date().toISOString(),
    };
    try {
      const view = await loadMobileFolderlessThread(input.transport, threadId);
      const updated = view.thread;
      row = {
        hostId: input.transport.hostId,
        mode: THREAD_ROUTE.text,
        threadId: String(updated.id),
        title: updated.title,
        status: "active",
        freshness: updated.updatedAt,
        version: updated.version,
        providerInstanceId: String(updated.providerInstanceId),
      };
    } catch {
      // The host already accepted the turn; preserve send success with the
      // created thread identity so a reload failure cannot trigger a duplicate send.
    }
    return { status: "sent", row };
  } catch (cause) {
    return {
      status: "refused",
      message:
        cause instanceof MobileInboxFailure
          ? cause.message
          : t("Could not send the shared items to this computer."),
    };
  }
}

/**
 * Prepares shared items for an existing thread by checking the computer and
 * uploading any staged attachments through that mode's attachment route.
 * Never sends a turn — the caller populates the thread's composer for the
 * person to review and tap Send.
 */
export async function prepareShareForThread(input: {
  readonly hostLabel: string;
  readonly health: MobileHostHealth | undefined;
  readonly transport: MobileRemoteTransport | undefined;
  readonly standing: RemoteSessionStanding | undefined;
  readonly row: MobileInboxRow;
  readonly attachments: ReadonlyArray<ValidatedStagedAttachment>;
}): Promise<
  | {
      readonly status: "ready";
      readonly uploaded: ReadonlyArray<{ readonly id: string; readonly displayName: string }>;
    }
  | { readonly status: "refused"; readonly message: string }
> {
  const eligibility = evaluateShareHost({
    host: { hostId: input.row.hostId, label: input.hostLabel },
    health: input.health,
    transport: input.transport,
    standing: input.standing,
  });
  if (!eligibility.enabled || input.transport === undefined) {
    return {
      status: "refused",
      message: eligibility.disabledReason ?? MOBILE_COPY.shareComputerUnreachable,
    };
  }
  if (input.row.toolsOff) return { status: "refused", message: MOBILE_COPY.toolsOffReadOnly };
  if (input.attachments.length === 0) {
    return { status: "ready", uploaded: [] };
  }
  const result = await uploadStagedThreadAttachments({
    mode: input.row.mode,
    transport: input.transport,
    threadId: input.row.threadId,
    items: input.attachments,
  });
  if (result.status === "failed") {
    return { status: "refused", message: result.message };
  }
  return { status: "ready", uploaded: result.uploaded };
}

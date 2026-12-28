import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  MobileInboxFailure,
  uploadMobileFolderlessAttachment,
  uploadMobileCheckoutAttachment,
  uploadMobileFolderAttachment,
  type MobileAttachmentMode,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  MAX_FOLDERLESS_TURN_ATTACHMENTS,
  MAX_CHECKOUT_TURN_ATTACHMENTS,
  MAX_FOLDER_TURN_ATTACHMENTS,
} from "@octant/contracts";
import { MOBILE_COPY } from "../../copy";
import { defaultAttachmentName } from "./imageBytes";
import type { PendingAttachment } from "./pendingAttachments";

export const TURN_ATTACHMENT_LIMITS: Readonly<Record<MobileAttachmentMode, number>> = {
  [THREAD_ROUTE.text]: MAX_FOLDERLESS_TURN_ATTACHMENTS,
  [THREAD_ROUTE.folder]: MAX_FOLDER_TURN_ATTACHMENTS,
  [THREAD_ROUTE.checkout]: MAX_CHECKOUT_TURN_ATTACHMENTS,
};

export interface StagedThreadAttachmentUpload {
  readonly displayName: string;
  readonly mediaType: string;
  readonly bytes: Uint8Array;
}

/**
 * Uploads one already-validated attachment (from a picker or the OS share
 * staging folder) through the thread's own attachment route.
 */
export async function uploadStagedThreadAttachment(
  mode: MobileAttachmentMode,
  transport: MobileRemoteTransport,
  threadId: string,
  item: StagedThreadAttachmentUpload,
): Promise<PendingAttachment> {
  const attachmentId = globalThis.crypto.randomUUID();
  const upload = {
    transport,
    threadId,
    attachmentId,
    displayName: item.displayName || defaultAttachmentName(item.mediaType, attachmentId),
    mediaType: item.mediaType,
    bytes: item.bytes,
  };
  if (mode === THREAD_ROUTE.text) {
    const attachment = await uploadMobileFolderlessAttachment(upload);
    return { id: String(attachment.id), displayName: attachment.displayName };
  }
  const reference =
    mode === THREAD_ROUTE.folder
      ? await uploadMobileFolderAttachment(upload)
      : await uploadMobileCheckoutAttachment(upload);
  return { id: String(reference.attachmentId), displayName: reference.displayName };
}

export type StagedBatchUploadResult =
  | { readonly status: "ok"; readonly uploaded: ReadonlyArray<PendingAttachment> }
  | {
      readonly status: "failed";
      readonly message: string;
      readonly rejected: boolean;
      /** A later refusal leaves earlier uploads staged on the host. */
      readonly uploaded?: ReadonlyArray<PendingAttachment>;
    };

/**
 * Uploads a batch of validated share attachments to a thread, respecting the
 * mode's turn attachment limit and surfacing host refusals cleanly.
 */
export async function uploadStagedThreadAttachments(input: {
  readonly mode: MobileAttachmentMode;
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly items: ReadonlyArray<StagedThreadAttachmentUpload>;
  readonly existingCount?: number;
  readonly onProgress?: (index: number, state: "uploading" | "uploaded" | "failed") => void;
}): Promise<StagedBatchUploadResult> {
  const limit = TURN_ATTACHMENT_LIMITS[input.mode];
  if (input.items.length + (input.existingCount ?? 0) > limit) {
    return { status: "failed", message: MOBILE_COPY.attachLimit(limit), rejected: true };
  }
  const uploaded: PendingAttachment[] = [];
  for (const [index, item] of input.items.entries()) {
    input.onProgress?.(index, "uploading");
    try {
      uploaded.push(
        await uploadStagedThreadAttachment(input.mode, input.transport, input.threadId, item),
      );
    } catch (cause) {
      input.onProgress?.(index, "failed");
      return {
        status: "failed",
        message: cause instanceof MobileInboxFailure ? cause.message : MOBILE_COPY.attachFailed,
        rejected: cause instanceof MobileInboxFailure && cause.category === "rejected",
        ...(uploaded.length === 0 ? {} : { uploaded }),
      };
    }
    input.onProgress?.(index, "uploaded");
  }
  return { status: "ok", uploaded };
}

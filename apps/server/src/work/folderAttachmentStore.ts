import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { THREAD_SCOPE_DIRECTORIES } from "../attachments/threadAttachmentPaths";
import {
  MAX_FOLDER_ATTACHMENT_BYTES,
  MAX_FOLDER_ATTACHMENT_DISPLAY_NAME_LENGTH,
  MAX_FOLDER_TURN_ATTACHMENTS,
  decodeFolderAttachmentId,
  decodeThreadId,
  type ThreadId,
  type FolderAttachmentId,
  type FolderAttachmentMediaType,
  type FolderAttachmentReference,
} from "@octant/contracts";
import {
  TurnAttachmentStore,
  type TurnQueuedAttachments,
} from "../attachments/turnAttachmentStore";

export type WorkQueuedAttachments = TurnQueuedAttachments<FolderAttachmentReference>;

export { MAX_FOLDER_ATTACHMENT_BYTES, MAX_FOLDER_ATTACHMENT_DISPLAY_NAME_LENGTH };

export class FolderAttachmentTooLarge extends Error {
  readonly category = "invalid" as const;

  constructor(readonly byteLength: number) {
    super(
      `Attachment is too large (${byteLength} bytes). The maximum size is ${MAX_FOLDER_ATTACHMENT_BYTES} bytes.`,
    );
    this.name = "FolderAttachmentTooLarge";
  }
}

export class FolderAttachmentInvalid extends Error {
  readonly category = "invalid" as const;

  constructor(message: string) {
    super(message);
    this.name = "FolderAttachmentInvalid";
  }
}

/**
 * Staged and sent images share the thread ID. Keep the folder attachment
 * limits, reference format and on-disk directory.
 */
export class FolderAttachmentStore extends TurnAttachmentStore<
  ThreadId,
  FolderAttachmentId,
  FolderAttachmentMediaType,
  FolderAttachmentReference
> {
  constructor(dataDirectory: string) {
    super(dataDirectory, {
      scopesDirectory: THREAD_SCOPE_DIRECTORIES[THREAD_ROUTE.folder],
      maxBytes: MAX_FOLDER_ATTACHMENT_BYTES,
      maxTurnAttachments: MAX_FOLDER_TURN_ATTACHMENTS,
      decodeThreadId,
      decodeAttachmentId: (value) => decodeFolderAttachmentId(value),
      tooLarge: (byteLength) => new FolderAttachmentTooLarge(byteLength),
      invalid: (message) => new FolderAttachmentInvalid(message),
      buildReference: (parts) => ({
        attachmentId: parts.attachmentId,
        displayName: parts.displayName,
        mediaType: parts.mediaType,
        byteLength: parts.byteLength,
        digest: parts.digest,
      }),
    });
  }
}

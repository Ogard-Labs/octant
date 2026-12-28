import { THREAD_SCOPE_DIRECTORIES } from "../attachments/threadAttachmentPaths";
import {
  MAX_CODE_ATTACHMENT_BYTES,
  MAX_CODE_ATTACHMENT_DISPLAY_NAME_LENGTH,
  MAX_CODE_TURN_ATTACHMENTS,
  decodeCodeAttachmentId,
  decodeThreadId,
  type ThreadId,
  type CodeAttachmentId,
  type CodeAttachmentMediaType,
  type CodeAttachmentReference,
} from "@octant/contracts";
import {
  TurnAttachmentStore,
  type TurnQueuedAttachments,
} from "../attachments/turnAttachmentStore";

export type CodeQueuedAttachments = TurnQueuedAttachments<CodeAttachmentReference>;

export { MAX_CODE_ATTACHMENT_BYTES, MAX_CODE_ATTACHMENT_DISPLAY_NAME_LENGTH };

export class CodeAttachmentTooLarge extends Error {
  readonly category = "invalid" as const;

  constructor(readonly byteLength: number) {
    super(
      `Attachment is too large (${byteLength} bytes). The maximum size is ${MAX_CODE_ATTACHMENT_BYTES} bytes.`,
    );
    this.name = "CodeAttachmentTooLarge";
  }
}

export class CodeAttachmentInvalid extends Error {
  readonly category = "invalid" as const;

  constructor(message: string) {
    super(message);
    this.name = "CodeAttachmentInvalid";
  }
}

/**
 * Staged and sent images share the thread ID. Keep the checkout attachment
 * limits, reference format and on-disk directory.
 */
export class CodeAttachmentStore extends TurnAttachmentStore<
  ThreadId,
  CodeAttachmentId,
  CodeAttachmentMediaType,
  CodeAttachmentReference
> {
  constructor(dataDirectory: string) {
    super(dataDirectory, {
      scopesDirectory: THREAD_SCOPE_DIRECTORIES.code,
      maxBytes: MAX_CODE_ATTACHMENT_BYTES,
      maxTurnAttachments: MAX_CODE_TURN_ATTACHMENTS,
      decodeThreadId,
      decodeAttachmentId: (value) => decodeCodeAttachmentId(value),
      tooLarge: (byteLength) => new CodeAttachmentTooLarge(byteLength),
      invalid: (message) => new CodeAttachmentInvalid(message),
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

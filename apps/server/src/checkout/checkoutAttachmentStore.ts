import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { THREAD_SCOPE_DIRECTORIES } from "../attachments/threadAttachmentPaths";
import {
  MAX_CHECKOUT_ATTACHMENT_BYTES,
  MAX_CHECKOUT_ATTACHMENT_DISPLAY_NAME_LENGTH,
  MAX_CHECKOUT_TURN_ATTACHMENTS,
  decodeCheckoutAttachmentId,
  decodeThreadId,
  type ThreadId,
  type CheckoutAttachmentId,
  type CheckoutAttachmentMediaType,
  type CheckoutAttachmentReference,
} from "@octant/contracts";
import {
  TurnAttachmentStore,
  type TurnQueuedAttachments,
} from "../attachments/turnAttachmentStore";

export type CodeQueuedAttachments = TurnQueuedAttachments<CheckoutAttachmentReference>;

export { MAX_CHECKOUT_ATTACHMENT_BYTES, MAX_CHECKOUT_ATTACHMENT_DISPLAY_NAME_LENGTH };

export class CheckoutAttachmentTooLarge extends Error {
  readonly category = "invalid" as const;

  constructor(readonly byteLength: number) {
    super(
      `Attachment is too large (${byteLength} bytes). The maximum size is ${MAX_CHECKOUT_ATTACHMENT_BYTES} bytes.`,
    );
    this.name = "CheckoutAttachmentTooLarge";
  }
}

export class CheckoutAttachmentInvalid extends Error {
  readonly category = "invalid" as const;

  constructor(message: string) {
    super(message);
    this.name = "CheckoutAttachmentInvalid";
  }
}

/**
 * Staged and sent images share the thread ID. Keep the checkout attachment
 * limits, reference format and on-disk directory.
 */
export class CheckoutAttachmentStore extends TurnAttachmentStore<
  ThreadId,
  CheckoutAttachmentId,
  CheckoutAttachmentMediaType,
  CheckoutAttachmentReference
> {
  constructor(dataDirectory: string) {
    super(dataDirectory, {
      scopesDirectory: THREAD_SCOPE_DIRECTORIES[THREAD_ROUTE.checkout],
      maxBytes: MAX_CHECKOUT_ATTACHMENT_BYTES,
      maxTurnAttachments: MAX_CHECKOUT_TURN_ATTACHMENTS,
      decodeThreadId,
      decodeAttachmentId: (value) => decodeCheckoutAttachmentId(value),
      tooLarge: (byteLength) => new CheckoutAttachmentTooLarge(byteLength),
      invalid: (message) => new CheckoutAttachmentInvalid(message),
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

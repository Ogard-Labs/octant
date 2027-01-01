import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  FolderlessAttachmentId,
  ThreadId,
  decodeThreadId,
  decodeFolderlessAttachmentId,
  decodeCheckoutAttachmentId,
  decodeFolderAttachmentId,
  CheckoutAttachmentReference,
  MAX_FOLDERLESS_TURN_ATTACHMENTS,
  MAX_CHECKOUT_TURN_ATTACHMENTS,
  MAX_FOLDER_TURN_ATTACHMENTS,
  ThreadQueueMessageId,
  UtcTimestamp,
  FolderAttachmentReference,
  type FolderlessAttachment,
} from "@octant/contracts";
import { Schema } from "effect";
import {
  MAX_FOLDERLESS_ATTACHMENT_BYTES,
  MAX_FOLDERLESS_ATTACHMENT_DISPLAY_NAME_LENGTH,
  type FolderlessAttachmentStore,
} from "../folderless/folderlessAttachmentStore";
import type { CheckoutAttachmentStore } from "../checkout/checkoutAttachmentStore";
import type { FolderAttachmentStore } from "../folder/folderAttachmentStore";
import type {
  ManagedAttachmentQueueResult,
  QueuedAttachmentRelease,
} from "../attachments/managedAttachmentStore";
import {
  MAX_THREAD_MESSAGE_QUEUE_PRIVATE_CONTEXT_BYTES,
  type ThreadMessageQueueModePort,
  type ThreadMessageQueueResource,
} from "./threadMessageQueuePort";

const folderlessThreadReference = Schema.Struct({
  folderlessThreadId: ThreadId,
  folderlessAttachmentId: FolderlessAttachmentId,
  displayName: Schema.String.pipe(
    Schema.check(Schema.isMinLength(1)),
    Schema.check(Schema.isMaxLength(MAX_FOLDERLESS_ATTACHMENT_DISPLAY_NAME_LENGTH)),
  ),
  size: Schema.Int.pipe(
    Schema.check(Schema.isGreaterThan(0)),
    Schema.check(Schema.isLessThanOrEqualTo(MAX_FOLDERLESS_ATTACHMENT_BYTES)),
  ),
  hash: Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-f0-9]{64}$/))),
  finalizedAt: UtcTimestamp,
});
const privateContext = Schema.Union([
  Schema.Struct({
    mode: Schema.Literal(THREAD_ROUTE.text),
    threadId: ThreadId,
    messageId: ThreadQueueMessageId,
    attachments: Schema.Array(folderlessThreadReference).pipe(
      Schema.check(Schema.isMaxLength(MAX_FOLDERLESS_TURN_ATTACHMENTS)),
    ),
  }),
  Schema.Struct({
    mode: Schema.Literal(THREAD_ROUTE.checkout),
    threadId: ThreadId,
    messageId: ThreadQueueMessageId,
    attachments: Schema.Array(CheckoutAttachmentReference).pipe(
      Schema.check(Schema.isMaxLength(MAX_CHECKOUT_TURN_ATTACHMENTS)),
    ),
  }),
  Schema.Struct({
    mode: Schema.Literal(THREAD_ROUTE.folder),
    threadId: ThreadId,
    messageId: ThreadQueueMessageId,
    attachments: Schema.Array(FolderAttachmentReference).pipe(
      Schema.check(Schema.isMaxLength(MAX_FOLDER_TURN_ATTACHMENTS)),
    ),
  }),
]);
type PrivateContext = typeof privateContext.Type;
const decodePrivateContext = Schema.decodeUnknownSync(privateContext, {
  onExcessProperty: "error",
});

export interface ThreadMessageQueueAttachmentOptions {
  readonly folderlessThreadStore: FolderlessAttachmentStore;
  readonly codeStore: CheckoutAttachmentStore;
  readonly workStore: FolderAttachmentStore;
  readonly readFolderlessAttachment: (
    threadId: typeof ThreadId.Type,
    attachmentId: typeof FolderlessAttachmentId.Type,
  ) => FolderlessAttachment | undefined;
  /** Rechecks turn and queue ownership under Chat admission before journaling and deleting bytes. */
  readonly discardFolderlessAttachment?: (
    threadId: typeof ThreadId.Type,
    attachmentId: typeof FolderlessAttachmentId.Type,
  ) => Promise<void>;
  readonly releaseQueuedLinks?: (
    threadId: string,
    attachmentIds: ReadonlyArray<string>,
    isOwned: (attachmentId: string) => boolean,
  ) => Promise<void>;
  readonly isTurnOwned: (
    mode: ThreadMessageQueueResource["scope"]["mode"],
    threadId: ThreadMessageQueueResource["scope"]["threadId"],
    attachmentId: string,
  ) => boolean;
}

export interface ThreadMessageQueueAttachments extends Pick<
  ThreadMessageQueueModePort,
  "retain" | "commit" | "release"
> {
  readonly prepare: (input: ThreadMessageQueueResource) => Promise<boolean>;
}

function matches(input: ThreadMessageQueueResource, context: PrivateContext): boolean {
  if (
    input.scope.mode !== input.payload.mode ||
    context.mode !== input.scope.mode ||
    String(context.threadId) !== String(input.scope.threadId) ||
    String(context.messageId) !== String(input.messageId)
  )
    return false;
  const ids =
    context.mode === THREAD_ROUTE.text
      ? context.attachments.map((ref) => String(ref.folderlessAttachmentId))
      : context.attachments.map((ref) => String(ref.attachmentId));
  const expected = input.payload.attachmentIds?.map(String) ?? [];
  return (
    new Set(ids).size === ids.length &&
    ids.length === expected.length &&
    ids.every((id, index) => id === expected[index]) &&
    (context.mode !== THREAD_ROUTE.text ||
      context.attachments.every(
        (ref) => String(ref.folderlessThreadId) === String(context.threadId),
      ))
  );
}

function parse(input: ThreadMessageQueueResource): PrivateContext | undefined {
  if (
    input.privateContextJson === undefined ||
    new TextEncoder().encode(input.privateContextJson).byteLength >
      MAX_THREAD_MESSAGE_QUEUE_PRIVATE_CONTEXT_BYTES
  )
    return undefined;
  try {
    const context = decodePrivateContext(JSON.parse(input.privateContextJson));
    return matches(input, context) ? context : undefined;
  } catch {
    return undefined;
  }
}

/** Attachment ownership is host-local; the queue persists only these trusted references. */
export function createThreadMessageQueueAttachments(
  options: ThreadMessageQueueAttachmentOptions,
): ThreadMessageQueueAttachments {
  function capture(input: ThreadMessageQueueResource): PrivateContext | undefined {
    const messageId = input.messageId;
    switch (input.payload.mode) {
      case THREAD_ROUTE.text: {
        const threadId = decodeThreadId(input.scope.threadId);
        const attachments: Array<typeof folderlessThreadReference.Type> = [];
        for (const id of input.payload.attachmentIds ?? []) {
          const ref = options.readFolderlessAttachment(threadId, id);
          if (
            ref === undefined ||
            ref.status !== "finalized" ||
            String(ref.threadId) !== String(threadId) ||
            String(ref.id) !== String(id)
          )
            return undefined;
          attachments.push({
            folderlessThreadId: threadId,
            folderlessAttachmentId: id,
            displayName: ref.displayName,
            size: ref.byteLength,
            hash: ref.digest,
            finalizedAt: ref.createdAt,
          });
        }
        return { mode: THREAD_ROUTE.text, threadId, messageId, attachments };
      }
      case THREAD_ROUTE.checkout: {
        const threadId = decodeThreadId(input.scope.threadId);
        const found = options.codeStore.peek(threadId, input.payload.attachmentIds ?? []);
        return found.status === "ok"
          ? { mode: THREAD_ROUTE.checkout, threadId, messageId, attachments: found.attachments }
          : undefined;
      }
      case THREAD_ROUTE.folder: {
        const threadId = decodeThreadId(input.scope.threadId);
        const found = options.workStore.peek(threadId, input.payload.attachmentIds ?? []);
        return found.status === "ok"
          ? { mode: THREAD_ROUTE.folder, threadId, messageId, attachments: found.attachments }
          : undefined;
      }
    }
  }

  function pin(
    context: PrivateContext,
    reason: "enqueue" | "restore",
  ): ManagedAttachmentQueueResult {
    const owner = String(context.messageId);
    switch (context.mode) {
      case THREAD_ROUTE.text:
        return reason === "enqueue"
          ? options.folderlessThreadStore.claimQueued(context.threadId, owner, context.attachments)
          : options.folderlessThreadStore.restoreQueuedOwnership(
              context.threadId,
              owner,
              context.attachments,
            );
      case THREAD_ROUTE.checkout:
        return reason === "enqueue"
          ? options.codeStore.claimQueued(
              context.threadId,
              owner,
              context.attachments.map((ref) => ref.attachmentId),
            )
          : options.codeStore.restoreQueuedOwnership(context.threadId, owner, context.attachments);
      case THREAD_ROUTE.folder:
        return reason === "enqueue"
          ? options.workStore.claimQueued(
              context.threadId,
              owner,
              context.attachments.map((ref) => ref.attachmentId),
            )
          : options.workStore.restoreQueuedOwnership(context.threadId, owner, context.attachments);
    }
  }

  const retain: ThreadMessageQueueModePort["retain"] = (input) => {
    if (input.scope.mode !== input.payload.mode)
      return { status: "refused", reason: "invalid-payload" };
    // Validate and bound everything before pinning: a refused synchronous retain owns nothing.
    const context = input.reason === "restore" ? parse(input) : capture(input);
    if (context === undefined) return { status: "refused", reason: "content-unavailable" };
    const privateContextJson = JSON.stringify(context);
    if (parse({ ...input, privateContextJson }) === undefined)
      return { status: "refused", reason: "content-unavailable" };
    const result = pin(context, input.reason);
    return result.status === "ok"
      ? { status: "retained", privateContextJson }
      : { status: "refused", reason: "content-unavailable" };
  };

  const commit: ThreadMessageQueueModePort["commit"] = (input) => {
    const context = parse(input);
    if (context === undefined)
      throw new Error("A committed queue message must have retained attachment metadata.");
    const result =
      context.mode === THREAD_ROUTE.checkout
        ? options.codeStore.commitQueued(context.threadId, String(input.messageId))
        : context.mode === THREAD_ROUTE.folder
          ? options.workStore.commitQueued(context.threadId, String(input.messageId))
          : { status: "ok" };
    if (result.status !== "ok")
      throw new Error("A committed queue message must retain its attachment ownership.");
  };

  const release: ThreadMessageQueueModePort["release"] = async (input) => {
    const context = parse(input);
    if (context === undefined) return { status: "refused" };
    const discardFolderlessAttachment =
      context.mode === THREAD_ROUTE.text && input.reason === "removed"
        ? options.discardFolderlessAttachment
        : undefined;
    const disposition: QueuedAttachmentRelease<string> =
      input.reason === "accepted"
        ? { disposition: "turn" }
        : input.reason === "rollback" || discardFolderlessAttachment !== undefined
          ? { disposition: "draft" }
          : {
              disposition: "removed",
              isTurnOwned: (id) => options.isTurnOwned(context.mode, input.scope.threadId, id),
            };
    const owner = String(input.messageId);
    const result =
      context.mode === THREAD_ROUTE.text
        ? await options.folderlessThreadStore.releaseQueued(context.threadId, owner, disposition)
        : context.mode === THREAD_ROUTE.checkout
          ? await options.codeStore.releaseQueued(context.threadId, owner, disposition)
          : await options.workStore.releaseQueued(context.threadId, owner, disposition);
    if (result.status !== "ok") return { status: "refused" };
    if (context.mode === THREAD_ROUTE.text && discardFolderlessAttachment !== undefined) {
      // The service owns Chat's journal and bytes. Keep bytes until it can recheck admission.
      try {
        for (const ref of context.attachments) {
          const attachment = options.readFolderlessAttachment(
            context.threadId,
            ref.folderlessAttachmentId,
          );
          if (
            attachment === undefined ||
            attachment.status === "purged" ||
            attachment.turnId !== undefined ||
            options.folderlessThreadStore.isQueued(context.threadId, ref.folderlessAttachmentId) ||
            options.isTurnOwned(THREAD_ROUTE.text, input.scope.threadId, ref.folderlessAttachmentId)
          )
            continue;
          await discardFolderlessAttachment(context.threadId, ref.folderlessAttachmentId);
        }
      } catch {
        // The queue keeps private context until metadata cleanup can be retried.
        return { status: "refused" };
      }
    }
    if (input.reason === "removed" && options.releaseQueuedLinks && context.attachments.length) {
      // Cleanup can be retried after another message took ownership. Check
      // both the queue and the transcript immediately before retiring a link.
      const { mode, threadId } = context;
      const owned = (id: string) => {
        if (options.isTurnOwned(mode, input.scope.threadId, id)) return true;
        if (mode === THREAD_ROUTE.text) {
          const attachmentId = decodeFolderlessAttachmentId(id);
          return (
            options.folderlessThreadStore.isQueued(threadId, attachmentId) ||
            options.readFolderlessAttachment(threadId, attachmentId)?.turnId !== undefined
          );
        }
        return mode === THREAD_ROUTE.checkout
          ? options.codeStore.isQueued(threadId, decodeCheckoutAttachmentId(id))
          : options.workStore.isQueued(threadId, decodeFolderAttachmentId(id));
      };
      try {
        await options.releaseQueuedLinks(threadId, input.payload.attachmentIds ?? [], owned);
      } catch {
        return { status: "refused" };
      }
    }
    return { status: "released" };
  };

  return {
    retain,
    commit,
    release,
    prepare: async (input) => {
      const context = parse(input);
      if (context === undefined) return false;
      const owner = String(input.messageId);
      const result =
        context.mode === THREAD_ROUTE.text
          ? await options.folderlessThreadStore.prepareQueued(context.threadId, owner)
          : context.mode === THREAD_ROUTE.checkout
            ? await options.codeStore.prepareQueued(context.threadId, owner)
            : await options.workStore.prepareQueued(context.threadId, owner);
      return result.status === "ok";
    },
  };
}

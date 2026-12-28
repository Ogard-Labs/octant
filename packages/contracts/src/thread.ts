import { Schema } from "effect";
import { ThreadWithoutFolder, ThreadConversationFields } from "./folderlessThreads";
import { ThreadWithCheckout, CheckoutForkOrigin, ThreadCheckoutFields } from "./checkoutThreads";
import { BindingRevisionId, ProjectId } from "./projects";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ThreadFields, ThreadLifecycle, ThreadWorkspaceFields } from "./threadFields";
import {
  ThreadDocumentFields,
  FolderThreadAccess,
  ThreadWithFolderGrant,
  FolderForkOrigin,
} from "./folderThreads";

export { ThreadLifecycle } from "./threadFields";
export { decodeThreadId, ThreadId } from "./threadId";

// A Project can supply memory without a filesystem. A folder can be bound
// without a repository. Only a full checkout receipt can identify a checkout.
// The old wire formats require different subsets of these same fields.
const ThreadRecord = Schema.Struct({
  ...ThreadFields,
  lifecycle: ThreadLifecycle,
  projectId: Schema.optional(ProjectId),
  ...ThreadConversationFields,
  researchEnabled: Schema.optional(ThreadConversationFields.researchEnabled),
  researchRouting: Schema.optional(ThreadConversationFields.researchRouting),
  personalityInstructions: Schema.optional(ThreadConversationFields.personalityInstructions),
  ...ThreadWorkspaceFields,
  bindingRevisionId: Schema.optional(BindingRevisionId),
  forkedFrom: Schema.optional(Schema.Union([FolderForkOrigin, CheckoutForkOrigin])),
  ...ThreadDocumentFields,
  // A default from an old folder API must never add access to another snapshot.
  access: Schema.optional(FolderThreadAccess),
  ...ThreadCheckoutFields,
  repositoryId: Schema.optional(ThreadCheckoutFields.repositoryId),
  checkoutId: Schema.optional(ThreadCheckoutFields.checkoutId),
  executionPolicy: Schema.optional(ThreadCheckoutFields.executionPolicy),
  permissionPersistence: Schema.optional(ThreadCheckoutFields.permissionPersistence),
  deliveryTarget: Schema.optional(ThreadCheckoutFields.deliveryTarget),
});

const text = Schema.is(ThreadWithoutFolder);
const folder = Schema.is(ThreadWithFolderGrant);
const checkout = Schema.is(ThreadWithCheckout);

/** A single stored record. Refuse incomplete or mixed grants, including
 * a checkout on a folder-only snapshot or tools on a restricted endpoint. */
export const Thread = ThreadRecord.check(
  Schema.makeFilter((record) => {
    const keys = Object.keys(record);
    if (record.checkoutId !== undefined)
      return keys.every((key) => Object.hasOwn(ThreadWithCheckout.fields, key)) && checkout(record);
    if (record.access !== undefined)
      return (
        keys.every((key) => Object.hasOwn(ThreadWithFolderGrant.fields, key)) && folder(record)
      );
    return keys.every((key) => Object.hasOwn(ThreadWithoutFolder.fields, key)) && text(record);
  }),
);
export type Thread = typeof Thread.Type;
export const decodeThread = Schema.decodeUnknownSync(Thread, STRICT_DECODE_OPTIONS);

/** Creation and replacement use the same record across every binding. */
export const ThreadCreated = Schema.Struct({
  kind: Schema.Literal("thread-created"),
  thread: Thread,
});
export const ThreadUpdated = Schema.Struct({
  kind: Schema.Literal("thread-updated"),
  thread: Thread,
});
export const decodeThreadCreated = Schema.decodeUnknownSync(ThreadCreated, STRICT_DECODE_OPTIONS);
export const decodeThreadUpdated = Schema.decodeUnknownSync(ThreadUpdated, STRICT_DECODE_OPTIONS);

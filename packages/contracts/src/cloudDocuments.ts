import { THREAD_ROUTE } from "./threadProtocol";
import { Schema } from "effect";
import { ThreadId } from "./threadId";
import { CodeCheckoutId } from "./checkoutThreads";
import { ProjectId } from "./projects";
import { GuidString, NonEmptyTrimmedString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

// The caller names the visible thread. Account, access, grant generation and
// provider identity must all come from the host, including for a copy.
export const CloudDocumentContext = Schema.Union([
  Schema.Struct({
    mode: Schema.Literal(THREAD_ROUTE.folder),
    projectId: ProjectId,
    threadId: ThreadId,
  }),
  Schema.Struct({
    mode: Schema.Literal(THREAD_ROUTE.checkout),
    projectId: ProjectId,
    threadId: ThreadId,
    checkoutId: CodeCheckoutId,
  }),
]);
export type CloudDocumentContext = typeof CloudDocumentContext.Type;

const Ref = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,256}$/));
const Anchor = Schema.NonEmptyString.check(Schema.isMaxLength(256));
const Text = Schema.String.check(Schema.isMaxLength(65_536));
const Format = Schema.Literals(["docs", "sheets", "slides", "docx", "xlsx", "pptx"]);
const NativeEdit = Schema.Struct({
  kind: Schema.Literals(["paragraph", "formula", "shape"]),
  anchor: Anchor,
  text: Text,
});

export const CLOUD_DOCUMENT_MAX_BYTES = 8 * 1024 * 1024;
const Bytes = Schema.Struct({
  kind: Schema.Literal("bytes"),
  base64: Schema.String.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(Math.ceil(CLOUD_DOCUMENT_MAX_BYTES / 3) * 4),
    Schema.isPattern(/^[A-Za-z0-9+/]+={0,2}$/),
    Schema.makeFilter(
      (value) =>
        value.length % 4 === 0 &&
        (value.length / 4) * 3 - (value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0) <=
          CLOUD_DOCUMENT_MAX_BYTES,
    ),
  ),
});
export const CloudDocumentEdit = Schema.Union([NativeEdit, Bytes]);
export type CloudDocumentEdit = typeof CloudDocumentEdit.Type;
export const CloudDocumentContent = Schema.Union([
  NativeEdit,
  Bytes,
  Schema.Struct({ kind: Schema.Literal("message"), text: Text }),
]);
export type CloudDocumentContent = typeof CloudDocumentContent.Type;

const Operation = { operationId: GuidString, edit: CloudDocumentEdit };
export const CloudDocumentSave = Schema.Struct({
  ...Operation,
  opaqueRef: Ref,
  revision: GuidString,
});
export type CloudDocumentSave = typeof CloudDocumentSave.Type;
export const CloudDocumentDestination = Schema.Struct({
  destinationRef: Ref,
  name: NonEmptyTrimmedString.check(Schema.isMaxLength(255)),
  format: Format,
});
export type CloudDocumentDestination = typeof CloudDocumentDestination.Type;

export const CloudDocumentEntry = Schema.Struct({
  opaqueRef: Ref,
  title: Schema.NonEmptyString.check(Schema.isMaxLength(1024)),
  kind: Schema.Literals(["folder", "document", "message", "attachment", "reference"]),
});
export type CloudDocumentEntry = typeof CloudDocumentEntry.Type;

const Rejected = Schema.Struct({ outcome: Schema.Literal("refused") });
const NotSaved = Schema.Literals(["conflict", "copy-only", "refused", "unconfirmed"]);
export const CloudDocumentResult = Schema.Union([
  Schema.Struct({ outcome: Schema.Literal("saved"), opaqueRef: Ref, revision: GuidString }),
  Schema.Struct({ outcome: NotSaved }),
]);
export type CloudDocumentResult = typeof CloudDocumentResult.Type;
const CheckedOperation = Schema.Literals(["replace", "copy", "create"]);
export const CloudDocumentReconciliation = Schema.Union([
  CloudDocumentResult,
  Schema.Struct({ outcome: Schema.Literal("confirmed"), operation: CheckedOperation }),
  // A refused check gives no evidence about whether the original write went through.
  Schema.Struct({ outcome: Schema.Literal("write-refused"), operation: CheckedOperation }),
]);
export type CloudDocumentReconciliation = typeof CloudDocumentReconciliation.Type;

/**
 * One piece of an opened document's text, read-only. A piece with an anchor can
 * be opened as a selection of its own; one without it holds something a text
 * edit would lose.
 */
export const CloudDocumentPassage = Schema.Struct({
  anchor: Schema.optional(Anchor),
  text: Text,
  style: Schema.optional(Schema.Literals(["title", "heading", "subheading", "bullet"])),
  slide: Schema.optional(Schema.Int),
});
export type CloudDocumentPassage = typeof CloudDocumentPassage.Type;
export const CLOUD_DOCUMENT_MAX_PASSAGES = 2_000;

export const CloudDocumentOpenResult = Schema.Union([
  Rejected,
  Schema.Struct({
    outcome: Schema.Literal("opened"),
    revision: GuidString,
    content: CloudDocumentContent,
    canSave: Schema.Boolean,
    canCopy: Schema.Boolean,
    copyFormat: Schema.optional(Format),
    copyDestinationRef: Schema.optional(Ref),
    /** The whole text in order, or absent where the service has none or it is too long. */
    passages: Schema.optional(
      Schema.Array(CloudDocumentPassage).check(Schema.isMaxLength(CLOUD_DOCUMENT_MAX_PASSAGES)),
    ),
    pendingOperationId: Schema.optional(GuidString),
    draft: Schema.optional(
      Schema.Struct({
        ...Operation,
        revision: GuidString,
        outcome: NotSaved,
        sourceChanged: Schema.optional(Schema.Boolean),
      }),
    ),
  }),
]);
export type CloudDocumentOpenResult = typeof CloudDocumentOpenResult.Type;
export const CloudDocumentBrowseResult = Schema.Union([
  Rejected,
  Schema.Struct({
    outcome: Schema.Literal("listed"),
    items: Schema.Array(CloudDocumentEntry).check(Schema.isMaxLength(100)),
    cursor: Schema.optional(GuidString),
  }),
]);
export type CloudDocumentBrowseResult = typeof CloudDocumentBrowseResult.Type;
export const CloudDocumentLinkResult = Schema.Union([
  Rejected,
  Schema.Struct({ outcome: Schema.Literal("resolved"), item: CloudDocumentEntry }),
]);
export type CloudDocumentLinkResult = typeof CloudDocumentLinkResult.Type;

const Label = NonEmptyTrimmedString.check(Schema.isMaxLength(256));
const Permission = Schema.Literals(["read-only", "read-write"]);
const Place = { opaqueRef: Ref, account: Label, label: Label };
export const CloudDocumentRoots = Schema.Struct({
  roots: Schema.Array(
    Schema.Struct({
      ...Place,
      service: Schema.Literals(["files", "mail"]),
      canOpenLink: Schema.optional(Schema.Boolean),
      route: Label,
      access: Permission,
    }),
  ),
  destinations: Schema.Array(
    Schema.Struct({
      ...Place,
      formats: Schema.Array(Format),
      pendingCreationId: Schema.optional(GuidString),
    }),
  ),
});
export type CloudDocumentRoots = typeof CloudDocumentRoots.Type;

const Configuration = {
  route: Schema.Literals(["personal", "microsoft"]),
  service: Schema.Literals(["drive", "docs", "sheets", "slides", "onedrive", "outlook"]),
  permission: Permission,
  picker: Schema.Boolean,
  offline: Schema.Boolean,
  tenant: Schema.optional(Label),
  libraryId: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_!-]{1,256}$/))),
};
export const CloudDocumentConnect = Schema.Struct({
  ...Configuration,
  clientId: Label,
  replaces: Schema.optional(GuidString),
});
export type CloudDocumentConnect = typeof CloudDocumentConnect.Type;
export const CloudDocumentConnection = Schema.Struct({
  ...Configuration,
  account: Label,
  connectionId: GuidString,
});
export type CloudDocumentConnection = typeof CloudDocumentConnection.Type;
export const CloudDocumentConnections = Schema.Array(CloudDocumentConnection);
export const CloudDocumentAuthorization = Schema.Struct({
  attemptId: GuidString,
  authorizationUrl: Schema.String.check(
    Schema.isMaxLength(4096),
    Schema.isPattern(/^https:\/\/(?:accounts\.google\.com|login\.microsoftonline\.com)\//),
  ),
});
export type CloudDocumentAuthorization = typeof CloudDocumentAuthorization.Type;
export const CloudDocumentStatus = Schema.Struct({
  status: Schema.Literals(["connected", "pending", "cancelled", "refused"]),
});
export type CloudDocumentStatus = typeof CloudDocumentStatus.Type;
export const CloudDocumentDisconnected = Schema.Struct({ disconnected: Schema.Boolean });

const Command = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("roots") }),
  Schema.Struct({ kind: Schema.Literal("list") }),
  Schema.Struct({ kind: Schema.Literal("connect"), ...CloudDocumentConnect.fields }),
  Schema.Struct({ kind: Schema.Literal("status"), attemptId: GuidString }),
  Schema.Struct({ kind: Schema.Literal("cancel"), attemptId: GuidString }),
  Schema.Struct({ kind: Schema.Literal("disconnect"), connectionId: GuidString }),
  Schema.Struct({
    kind: Schema.Literal("open"),
    opaqueRef: Ref,
    anchor: Schema.optional(Anchor),
    // A refused check can outlive the original Office format. This ID grants no access.
    checkCopyId: Schema.optional(GuidString),
  }),
  Schema.Struct({
    kind: Schema.Literal("browse"),
    opaqueRef: Ref,
    query: Schema.optional(Schema.String.check(Schema.isMaxLength(256))),
    cursor: Schema.optional(GuidString),
  }),
  Schema.Struct({
    kind: Schema.Literal("open-link"),
    opaqueRef: Ref,
    link: NonEmptyTrimmedString.check(Schema.isMaxLength(2048)),
  }),
  Schema.Struct({ kind: Schema.Literal("save"), ...CloudDocumentSave.fields }),
  Schema.Struct({
    kind: Schema.Literal("save-copy"),
    ...CloudDocumentSave.fields,
    ...CloudDocumentDestination.fields,
  }),
  Schema.Struct({
    kind: Schema.Literal("create"),
    ...Operation,
    ...CloudDocumentDestination.fields,
  }),
  Schema.Struct({ kind: Schema.Literal("reconcile"), opaqueRef: Ref, operationId: GuidString }),
]);

export const CloudDocumentRequest = Schema.Struct({
  context: CloudDocumentContext,
  command: Command,
});
export type CloudDocumentRequest = typeof CloudDocumentRequest.Type;
export const decodeCloudDocumentRequest = Schema.decodeUnknownSync(
  CloudDocumentRequest,
  STRICT_DECODE_OPTIONS,
);

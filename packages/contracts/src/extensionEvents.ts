import { Schema } from "effect";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { EventVersion } from "./events";
import {
  ExtensionComponentId,
  ExtensionContentDigest,
  ExtensionDiagnostic,
  ExtensionPackageId,
  ExtensionPackageManifest,
  ExtensionPackageVersion,
  ExtensionPublisherKeyFingerprint,
} from "./extensions";
import { ProjectId } from "./projects";
import { ToolExtensionId } from "./toolActions";
import { ProviderInstanceId } from "./providers";

const versionedPackage = {
  packageId: ExtensionPackageId,
  version: ExtensionPackageVersion,
  digest: ExtensionContentDigest,
};
export const ExtensionTransactionId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("ExtensionTransactionId"),
);
export type ExtensionTransactionId = typeof ExtensionTransactionId.Type;
const transaction = { transactionId: ExtensionTransactionId };
const preparedPackage = { ...transaction, ...versionedPackage, manifest: ExtensionPackageManifest };
const packageOnly = { packageId: ExtensionPackageId };
const waitingPackage = { ...packageOnly, reason: ExtensionDiagnostic };

export const ExtensionLifecycleEventPayload = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("package-inspected"), ...versionedPackage }),
  Schema.Struct({ kind: Schema.Literal("install-requested"), ...versionedPackage }),
  Schema.Struct({ kind: Schema.Literal("update-requested"), ...versionedPackage }),
  Schema.Struct({ kind: Schema.Literal("rollback-requested"), ...versionedPackage }),
  Schema.Struct({ kind: Schema.Literal("install-prepared"), ...preparedPackage }),
  Schema.Struct({ kind: Schema.Literal("install-committed"), ...preparedPackage }),
  Schema.Struct({ kind: Schema.Literal("update-prepared"), ...preparedPackage }),
  Schema.Struct({ kind: Schema.Literal("update-committed"), ...preparedPackage }),
  Schema.Struct({
    kind: Schema.Literal("update-kept-from-source"),
    ...versionedPackage,
    previousVersion: ExtensionPackageVersion,
    previousDigest: ExtensionContentDigest,
  }),
  Schema.Struct({
    kind: Schema.Literal("rollback-selected"),
    ...versionedPackage,
    manifest: ExtensionPackageManifest,
  }),
  Schema.Struct({ kind: Schema.Literal("disable-requested"), ...packageOnly }),
  Schema.Struct({ kind: Schema.Literal("package-disabled"), ...packageOnly }),
  Schema.Struct({ kind: Schema.Literal("disable-waiting"), ...waitingPackage }),
  Schema.Struct({
    kind: Schema.Literal("uninstall-requested"),
    ...packageOnly,
  }),
  Schema.Struct({ kind: Schema.Literal("uninstall-waiting"), ...waitingPackage }),
  Schema.Struct({ kind: Schema.Literal("package-uninstalled"), ...packageOnly }),
  Schema.Struct({
    kind: Schema.Literal("transaction-interrupted"),
    operation: Schema.Literals(["install", "update"]),
    ...transaction,
    ...versionedPackage,
    reason: ExtensionDiagnostic,
  }),
  Schema.Struct({
    kind: Schema.Literal("source-trust-changed"),
    trusted: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("publisher-pinned"),
    ...packageOnly,
    publisherKey: ExtensionPublisherKeyFingerprint,
  }),
  Schema.Struct({
    kind: Schema.Literal("publisher-replaced"),
    ...packageOnly,
    previousPublisherKey: ExtensionPublisherKeyFingerprint,
    publisherKey: ExtensionPublisherKeyFingerprint,
  }),
  Schema.Struct({
    kind: Schema.Literal("publisher-forgotten"),
    ...packageOnly,
    publisherKey: ExtensionPublisherKeyFingerprint,
  }),
  Schema.Struct({
    kind: Schema.Literal("plugin-desired-state-changed"),
    desired: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("component-desired-state-changed"),
    componentId: ExtensionComponentId,
    desired: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("package-quarantined"),
    ...versionedPackage,
    reason: ExtensionDiagnostic,
  }),
  Schema.Struct({
    kind: Schema.Literal("runtime-state-observed"),
    ...packageOnly,
    componentId: ExtensionComponentId,
    state: Schema.Literals([
      "starting",
      "ready",
      "stopping",
      "stopped",
      "disable-pending",
      "crashed",
      "quarantined",
      "draining",
      "effective",
      "broken",
      "unavailable",
      "interrupted",
      "waiting",
    ]),
    reason: Schema.optional(ExtensionDiagnostic),
  }),
  /** A person asked for one more try after a server failed to start; it lifts nothing else. */
  Schema.Struct({ kind: Schema.Literal("failed-start-cleared"), ...packageOnly }),
]);
export type ExtensionLifecycleEventPayload = typeof ExtensionLifecycleEventPayload.Type;

export const ExtensionLifecycleEvent = Schema.Struct({
  eventVersion: EventVersion.check(Schema.makeFilter((version) => version === 1)),
  extensionId: ToolExtensionId,
  payload: ExtensionLifecycleEventPayload,
}).check(
  Schema.makeFilter((event) => {
    const payload = event.payload;
    if (!("manifest" in payload)) return true;
    return (
      payload.manifest.extensionId === event.extensionId &&
      payload.manifest.packageId === payload.packageId &&
      payload.manifest.version === payload.version &&
      payload.manifest.digest === payload.digest
    );
  }),
);
export type ExtensionLifecycleEvent = typeof ExtensionLifecycleEvent.Type;

export const decodeExtensionLifecycleEvent = Schema.decodeUnknownSync(
  ExtensionLifecycleEvent,
  STRICT_DECODE_OPTIONS,
);

/**
 * Per-Project automatic offer mode for an installed connector or plugin:
 * - `inherit`: use each thread's original captured offer (`thread.offeredExtensionIds`).
 * - `pin`: always offer automatically on eligible Work and Code turns in this Project.
 * - `suppress`: turn off automatic inclusion in this Project; explicit `@` still works.
 */
export const ExtensionProjectOfferMode = Schema.Literals(["inherit", "pin", "suppress"]);
export type ExtensionProjectOfferMode = typeof ExtensionProjectOfferMode.Type;

/**
 * A plugin pinned to or overridden in a Project: one aggregate per Project,
 * like grants. `extension.project-pin-changed@1` is frozen for historical
 * replay (`pinned: true -> pin`, `pinned: false -> inherit`).
 */
export const EXTENSION_PROJECT_PIN_AGGREGATE = "extension-project-pin";
export const EXTENSION_PROJECT_PIN_EVENT_NAMES = {
  changed: "extension.project-pin-changed@1",
  offerChanged: "extension.project-offer-changed@1",
} as const;
export const ExtensionProjectPinChanged = Schema.Struct({
  projectId: ProjectId,
  extensionId: ToolExtensionId,
  pinned: Schema.Boolean,
});
export type ExtensionProjectPinChanged = typeof ExtensionProjectPinChanged.Type;
export const decodeExtensionProjectPinChanged = Schema.decodeUnknownSync(
  ExtensionProjectPinChanged,
  STRICT_DECODE_OPTIONS,
);

export const ExtensionProjectOfferChanged = Schema.Struct({
  projectId: ProjectId,
  extensionId: ToolExtensionId,
  mode: ExtensionProjectOfferMode,
});
export type ExtensionProjectOfferChanged = typeof ExtensionProjectOfferChanged.Type;
export const decodeExtensionProjectOfferChanged = Schema.decodeUnknownSync(
  ExtensionProjectOfferChanged,
  STRICT_DECODE_OPTIONS,
);

/**
 * A person marked a connector to be offered in every new Chat, Work and Code
 * thread, or took the mark away. One aggregate per connector, by its
 * extension id. A thread captures the marks when it is created, so a change
 * reaches only threads started after it; a mark grants nothing.
 */
export const EXTENSION_NEW_THREAD_OFFER_AGGREGATE = "extension-new-thread-offer";
export const EXTENSION_NEW_THREAD_OFFER_EVENT_NAMES = {
  changed: "extension.new-thread-offer-changed@1",
} as const;
export const ExtensionNewThreadOfferChanged = Schema.Struct({
  extensionId: ToolExtensionId,
  offered: Schema.Boolean,
});
export type ExtensionNewThreadOfferChanged = typeof ExtensionNewThreadOfferChanged.Type;
export const decodeExtensionNewThreadOfferChanged = Schema.decodeUnknownSync(
  ExtensionNewThreadOfferChanged,
  STRICT_DECODE_OPTIONS,
);

/**
 * A person switched a plugin built into Octant on or off. One aggregate per
 * bundled plugin, by its extension id. Nothing is installed or removed: the
 * plugin's code ships with the app, and switching it off keeps its data.
 */
export const BUNDLED_PLUGIN_SWITCH_AGGREGATE = "extension-bundled-plugin-switch";
export const BUNDLED_PLUGIN_SWITCH_EVENT_NAMES = {
  switched: "extension.bundled-plugin-switched@1",
} as const;
export const BundledPluginSwitched = Schema.Struct({
  extensionId: ToolExtensionId,
  desired: Schema.Boolean,
});
export type BundledPluginSwitched = typeof BundledPluginSwitched.Type;
export const decodeBundledPluginSwitched = Schema.decodeUnknownSync(
  BundledPluginSwitched,
  STRICT_DECODE_OPTIONS,
);

export const EXTENSION_TOOL_GRANT_AGGREGATE = "extension-tool-grant";
/**
 * The aggregate that holds grants remembered for the account, which a Chat
 * thread outside a Project records and uses. A Project's grants live on the
 * aggregate with that Project's id.
 */
export const EXTENSION_TOOL_GRANT_ACCOUNT_AGGREGATE_ID = "e7700000-0000-4000-8000-000000000001";
export const EXTENSION_TOOL_GRANT_EVENT_NAMES = {
  recorded: "extension.tool-grant-recorded@1",
  revoked: "extension.tool-grant-revoked@1",
} as const;

const sha256Digest = Schema.String.check(Schema.isPattern(/^sha256:[a-f0-9]{64}$/));
export const ConnectorAccessBinding = sha256Digest;
export const ConnectorAccessMode = Schema.Literals(["allow", "ask", "off"]);
export type ConnectorAccessMode = typeof ConnectorAccessMode.Type;
export const CONNECTOR_ACCESS_AGGREGATE = "connector-access";
export const CONNECTOR_ACCESS_CHANGED = "extension.connector-access-changed@1";
export const ConnectorAccessChanged = Schema.Struct({
  extensionId: ToolExtensionId,
  componentId: ExtensionComponentId,
  mode: Schema.optional(ConnectorAccessMode),
  binding: Schema.optional(ConnectorAccessBinding),
  providerDestinations: Schema.optional(
    Schema.Array(ProviderInstanceId).check(Schema.isMaxLength(128)),
  ),
  providerAskDestinations: Schema.optional(
    Schema.Array(ProviderInstanceId).check(Schema.isMaxLength(128)),
  ),
});
export type ConnectorAccessChanged = typeof ConnectorAccessChanged.Type;

export const ExtensionToolGrantId = sha256Digest.pipe(Schema.brand("ExtensionToolGrantId"));
export type ExtensionToolGrantId = typeof ExtensionToolGrantId.Type;
/** SHA-256 of one MCP tool's name, description, and input schema as its server listed them. */
export const ExtensionToolDefinitionDigest = sha256Digest.pipe(
  Schema.brand("ExtensionToolDefinitionDigest"),
);
export type ExtensionToolDefinitionDigest = typeof ExtensionToolDefinitionDigest.Type;
export const ExtensionMcpToolName = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(256),
);

/**
 * One MCP tool, or every tool of one MCP server, in one Project or for the
 * account. `projectId` is absent on a grant for the account, which a Chat
 * thread outside a Project records. `mcpToolName` is absent on a grant for
 * the whole server. The provider-facing tool name is left out on purpose: it
 * embeds the thread, and a grant holds across threads.
 *
 * `threadId` is present only on the answer a person gave a server's prompt on
 * a thread that had taken in outside content. That answer covers the server
 * on that thread alone, so it names no tool, and it is journaled here so it
 * ends with the package's grants and outlives a host restart.
 */
const toolGrantSubject = {
  projectId: Schema.optional(ProjectId),
  threadId: Schema.optional(GuidString),
  extensionId: ToolExtensionId,
  packageId: ExtensionPackageId,
  componentId: ExtensionComponentId,
  mcpToolName: Schema.optional(ExtensionMcpToolName),
};
/**
 * What the person saw when they answered: any difference asks again. A grant
 * for the whole server has no `definitionDigest`, because it covers tools
 * whose listings the person never saw; it binds the package alone.
 */
const toolGrantBinding = {
  version: ExtensionPackageVersion,
  digest: ExtensionContentDigest,
  definitionDigest: Schema.optional(ExtensionToolDefinitionDigest),
};

/** The fields of a recorded grant, for a schema that lists grants. */
export const extensionToolGrantRecordedFields = {
  grantId: ExtensionToolGrantId,
  ...toolGrantSubject,
  ...toolGrantBinding,
};

/** Identifiers and digests only: never the arguments or result of a call. */
export const ExtensionToolGrantRecorded = Schema.Struct(extensionToolGrantRecordedFields).pipe(
  // A tool's grant names the tool and its listing; a server's names neither.
  Schema.check(
    Schema.makeFilter(
      (grant) =>
        (grant.mcpToolName === undefined) === (grant.definitionDigest === undefined) &&
        (grant.threadId === undefined || grant.mcpToolName === undefined),
    ),
  ),
);
export type ExtensionToolGrantRecorded = typeof ExtensionToolGrantRecorded.Type;

export const ExtensionToolGrantRevocationReason = Schema.Literals([
  "person",
  "plugin-uninstalled",
  "trust-revoked",
  "rolled-back",
]);
export type ExtensionToolGrantRevocationReason = typeof ExtensionToolGrantRevocationReason.Type;

export const ExtensionToolGrantRevoked = Schema.Struct({
  grantId: ExtensionToolGrantId,
  /** Absent for a grant remembered for the account. */
  projectId: Schema.optional(ProjectId),
  reason: ExtensionToolGrantRevocationReason,
});
export type ExtensionToolGrantRevoked = typeof ExtensionToolGrantRevoked.Type;

export const decodeExtensionToolGrantRecorded = Schema.decodeUnknownSync(
  ExtensionToolGrantRecorded,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionToolGrantRevoked = Schema.decodeUnknownSync(
  ExtensionToolGrantRevoked,
  STRICT_DECODE_OPTIONS,
);

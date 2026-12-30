import { GithubMcpPermissionProfile, McpOAuthClientRegistration } from "./hostOAuth";
import { GuidString, NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ApprovalOutsideContent } from "./contentProvenance";
import { SkillFolderPath } from "./shell";
import { personDecides } from "./hostAnswer";
import { Schema } from "effect";
import { AggregateVersion, EventVersion, GlobalSequence, UtcTimestamp } from "./events";
import {
  ExtensionActivationScope,
  ExtensionCapability,
  ExtensionCatalogEpoch,
  ExtensionComponentId,
  ExtensionComponentKind,
  ExtensionCompatibility,
  ExtensionContentDigest,
  ExtensionDiagnostic,
  ExtensionEffectivePackageState,
  ExtensionLanguageServerDeclaration,
  ExtensionDebugAdapterDeclaration,
  ExtensionLicense,
  ExtensionPackageId,
  ExtensionPackageState,
  ExtensionPackageVersion,
  ExtensionSlug,
  ExtensionSkillCollision,
  ExtensionSource,
  ExtensionProvenance,
  ExtensionSelection,
  ExtensionPublisherKeyFingerprint,
  SourceQualifiedSkillId,
  StandaloneSkillRecord,
} from "./extensions";
import {
  ConnectorAccessBinding,
  ConnectorAccessMode,
  ExtensionProjectOfferMode,
  ExtensionToolGrantId,
  extensionToolGrantRecordedFields,
} from "./extensionEvents";
import { ToolExtensionId } from "./toolActions";
import { OfferedExtensionIds } from "./extensionIdentity";
import { FolderBoundRoute, ThreadRoute } from "./threadRoute";
import { ProjectId } from "./projects";
import { ProviderInstanceId } from "./providers";
import { SecretStoreItemReference, SecretStoreKind } from "./secretStores";

const boundedText = (maximumLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maximumLength));
const packageTarget = {
  extensionId: ToolExtensionId,
  packageId: ExtensionPackageId,
};
const versionedTarget = {
  ...packageTarget,
  version: ExtensionPackageVersion,
  digest: ExtensionContentDigest,
};
const stateCommandVersion = EventVersion.check(Schema.makeFilter((version) => version === 1));
const desiredStateMutation = {
  commandVersion: stateCommandVersion,
  extensionId: ToolExtensionId,
  expectedStateVersion: AggregateVersion,
};

export const ExtensionEffectiveStateQuery = Schema.Struct({
  scope: ExtensionActivationScope,
  expectedCatalogEpoch: Schema.optional(ExtensionCatalogEpoch),
});
export type ExtensionEffectiveStateQuery = typeof ExtensionEffectiveStateQuery.Type;

export const GoogleToolApprovalChoice = Schema.Literals([
  "ALLOW_ONCE",
  "DENY_ONCE",
  "ALLOW_TOOL_ALWAYS",
  "ALLOW_RESOURCE_ALWAYS",
  "ALLOW_AUDIENCE_ALWAYS",
  "ALLOW_OWNER_ALWAYS",
]);
export type GoogleToolApprovalChoice = typeof GoogleToolApprovalChoice.Type;
export const decodeGoogleToolApprovalChoice = Schema.decodeUnknownSync(GoogleToolApprovalChoice);
export const GoogleToolApproval = Schema.Struct({
  title: boundedText(1024),
  message: boundedText(8192),
  choices: Schema.Array(
    Schema.Struct({ choice: GoogleToolApprovalChoice, label: boundedText(256) }),
  ).check(Schema.isMinLength(2), Schema.isMaxLength(6)),
});
export type GoogleToolApproval = typeof GoogleToolApproval.Type;

export const ExtensionToolApproval = Schema.Struct({
  approvalId: GuidString,
  threadId: GuidString,
  projectId: Schema.optional(GuidString),
  extensionId: ToolExtensionId,
  packageId: ExtensionPackageId,
  componentId: ExtensionComponentId,
  /** The MCP server's own name, as its package configuration declares it. */
  serverName: boundedText(128),
  providerToolName: boundedText(256),
  mcpToolName: boundedText(256),
  inputJson: Schema.String.check(Schema.isMaxLength(64 * 1024)),
  requestedAt: UtcTimestamp,
  /**
   * Whether an approval is kept for the Project, or for the account on a
   * thread with no `projectId`, so `remember` may also narrow it to this tool.
   * False on a Plan turn, on a turn the host started as itself or a paired
   * device sent, and for a network tool on a thread that took in outside
   * content.
   */
  rememberable: Schema.Boolean,
  /**
   * What approving lets run afterwards: every tool of the tool's server
   * (`server`, the same as `rememberable`), every tool of that server for the
   * rest of this thread (`server-on-thread`), or this call alone (`call`).
   * Absent from a host that predates it, where an approval covers this call.
   */
  answerCovers: Schema.optional(Schema.Literals(["call", "server", "server-on-thread"])),
  /** Present when the thread has taken in outside content; see `ApprovalOutsideContent`. */
  outsideContent: Schema.optional(ApprovalOutsideContent),
  googleApproval: Schema.optional(GoogleToolApproval),
  /**
   * A connector app's page asked for this call, not the model. Its answer
   * covers this call alone: allow once or decline.
   */
  askedByApp: Schema.optional(Schema.Literal(true)),
  /**
   * With `askedByApp`: the app asks to send `inputJson` as the person's
   * message, or to save the files it names, one name per line, rather than
   * to run a tool.
   */
  appAsks: Schema.optional(Schema.Literals(["message", "save-files"])),
}).annotate(personDecides);
export type ExtensionToolApproval = typeof ExtensionToolApproval.Type;

export const ExtensionToolApprovalList = Schema.Array(ExtensionToolApproval);
export type ExtensionToolApprovalList = typeof ExtensionToolApprovalList.Type;

export const ConnectorHistoryApproval = Schema.Struct({
  kind: Schema.Literal("connector-history"),
  approvalId: GuidString,
  threadId: GuidString,
  projectId: Schema.optional(GuidString),
  providerLabel: boundedText(256),
  requestedAt: UtcTimestamp,
}).annotate(personDecides);
export type ConnectorHistoryApproval = typeof ConnectorHistoryApproval.Type;
export const decodeConnectorHistoryApproval = Schema.decodeUnknownSync(
  ConnectorHistoryApproval,
  STRICT_DECODE_OPTIONS,
);

export const ExtensionApproval = Schema.Union([ExtensionToolApproval, ConnectorHistoryApproval]);
export type ExtensionApproval = typeof ExtensionApproval.Type;
export const ExtensionApprovalList = Schema.Array(ExtensionApproval);
export type ExtensionApprovalList = typeof ExtensionApprovalList.Type;

export const ExtensionToolApprovalDecision = Schema.Struct({
  approvalId: GuidString,
  decision: Schema.Literals(["approved", "denied"]),
  googleChoice: Schema.optional(GoogleToolApprovalChoice),
  /**
   * Names what the approval is kept for, where the prompt is `rememberable`.
   * Left out, an approval there is kept for every tool of the server. Only
   * an approval can be remembered.
   */
  remember: Schema.optional(Schema.Boolean),
  /**
   * What `remember` covers: this tool alone, or every tool of its server.
   * Absent means this tool, which is all an older client can ask for.
   */
  rememberScope: Schema.optional(Schema.Literals(["tool", "server"])),
}).check(
  Schema.makeFilter(
    (answer) =>
      (answer.remember !== true || answer.decision === "approved") &&
      (answer.googleChoice === undefined ||
        (answer.remember !== true &&
          (answer.googleChoice === "DENY_ONCE") === (answer.decision === "denied"))) &&
      (answer.rememberScope === undefined || answer.remember === true),
  ),
);
export type ExtensionToolApprovalDecision = typeof ExtensionToolApprovalDecision.Type;

/**
 * A remembered approval as Settings lists it: one MCP tool or a whole server,
 * in one Project or for the account.
 */
export const ExtensionToolGrant = Schema.Struct({
  ...extensionToolGrantRecordedFields,
  grantedAt: UtcTimestamp,
}).annotate(personDecides);
export type ExtensionToolGrant = typeof ExtensionToolGrant.Type;

export const ExtensionToolGrantList = Schema.Array(ExtensionToolGrant).check(
  Schema.isMaxLength(4096),
);
export type ExtensionToolGrantList = typeof ExtensionToolGrantList.Type;

/**
 * What a local window may ask of remembered approvals: read them, or take one
 * away. Nothing here creates one; that happens only by answering a prompt.
 */
export const ExtensionToolGrantRequest = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("list") }),
  Schema.Struct({ kind: Schema.Literal("revoke"), grantId: ExtensionToolGrantId }),
]);
export type ExtensionToolGrantRequest = typeof ExtensionToolGrantRequest.Type;

/**
 * An MCP server the person adds by hand: a command to start, or an address to
 * connect to. A value marked secret is kept in the host credential broker and
 * never written into the package; the package carries a reference instead.
 */
const userAddedSecretValue = Schema.Struct({
  name: boundedText(128).check(Schema.isPattern(/^[A-Za-z_][A-Za-z0-9_-]*$/)),
  value: Schema.String.check(Schema.isMaxLength(8192)),
  secret: Schema.Boolean,
  /**
   * A secret that comes from a linked secret store: the host keeps this item
   * reference instead of a value and fetches the value when the server is
   * launched. `value` is empty and `secret` is true.
   */
  linked: Schema.optional(
    Schema.Struct({ store: SecretStoreKind, reference: SecretStoreItemReference }),
  ),
});
export const UserAddedMcpServerRequest = Schema.Struct({
  name: boundedText(64),
  /**
   * Adds the server without trusting it or turning it on, leaving both as
   * the person's own steps. Left out, the one confirmation of adding it
   * installs, trusts and turns it on.
   */
  installOnly: Schema.optional(Schema.Boolean),
  /**
   * The catalog connector this server is, when it was added from Connectors.
   * The host checks it against the bundled catalog and names the package after
   * it, so the package stays recognizable whatever its display name is.
   */
  connectorId: Schema.optional(boundedText(64)),
  /** A bundled local setup; never a hosted OAuth connector. */
  localSetupId: Schema.optional(Schema.Literal("paper")),
  server: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("stdio"),
      command: boundedText(1024),
      args: Schema.Array(Schema.String.check(Schema.isMaxLength(1024))).check(
        Schema.isMaxLength(64),
      ),
      env: Schema.Array(userAddedSecretValue).check(Schema.isMaxLength(64)),
      /**
       * Opt-in outbound network access for a hand-added stdio server outside
       * Strict. Ignored under Strict, where the server stays confined offline.
       */
      allowNetwork: Schema.optional(Schema.Boolean),
    }),
    Schema.Struct({
      type: Schema.Literal("streamable-http"),
      url: boundedText(2048),
      headers: Schema.Array(userAddedSecretValue).check(Schema.isMaxLength(32)),
    }),
  ]),
});
export type UserAddedMcpServerRequest = typeof UserAddedMcpServerRequest.Type;
export const decodeUserAddedMcpServerRequest = Schema.decodeUnknownSync(
  UserAddedMcpServerRequest,
  STRICT_DECODE_OPTIONS,
);

/**
 * MCP servers another agent tool on this computer already knows,
 * listed for the person to add. The listing carries no path and no value:
 * an opaque id names each item, and the host keeps what it points at.
 */
export const DiscoveredAgentToolingOrigin = Schema.Literals([
  "project-mcp-json",
  "claude-code",
  "codex",
  "opencode",
  "grok",
  "gemini",
  "antigravity",
  "kiro",
  "mistral-vibe",
  "copilot",
  "devin",
  "qwen",
  "kilo",
  "kimi-code",
  "cline",
  "pi",
]);
export type DiscoveredAgentToolingOrigin = typeof DiscoveredAgentToolingOrigin.Type;
const discoveredId = boundedText(128).check(Schema.isPattern(/^[a-z]+-[a-f0-9]{32}$/));
const discoveredSource = Schema.Struct({
  origin: DiscoveredAgentToolingOrigin,
  /** Where that tool keeps it: for the person, or for one Project's folder. */
  scope: Schema.Literals(["user", "project"]),
});
export const DiscoveredMcpServer = Schema.Struct({
  id: discoveredId,
  origin: DiscoveredAgentToolingOrigin,
  /** Where the other tool keeps it: for the person, or for one Project's folder. */
  scope: Schema.Literals(["user", "project"]),
  /** Name of the local Project whose `.mcp.json` declared this server, when known. */
  projectName: Schema.optional(boundedText(128)),
  /**
   * Other tools that already know this same server. `origin` and `scope` are
   * the first source; this list never repeats it.
   */
  alsoFound: Schema.Array(discoveredSource).check(Schema.isMaxLength(16)),
  name: boundedText(128),
  transport: Schema.Literals(["stdio", "streamable-http"]),
  /** The command line or the address, for the row; never a secret. */
  summary: boundedText(512),
  /** Variables the other tool reads from its environment that this host could not find. */
  needsValues: Schema.Array(boundedText(128)).check(Schema.isMaxLength(32)),
  /**
   * Variables the other tool expands inside the command, its arguments or the
   * address. Octant never copies a host value into those fields, so a server
   * that has any cannot be added from here.
   */
  unsupportedPlaceholders: Schema.Array(boundedText(128)).check(Schema.isMaxLength(32)),
  /** Values that will be kept in the credential store rather than the package. */
  secretNames: Schema.Array(boundedText(128)).check(Schema.isMaxLength(32)),
});
export type DiscoveredMcpServer = typeof DiscoveredMcpServer.Type;
export const DiscoveredAgentToolingListing = Schema.Struct({
  servers: Schema.Array(DiscoveredMcpServer).check(Schema.isMaxLength(256)),
  /** Earlier clients expect this array when listing configured MCP servers. */
  plugins: Schema.Array(Schema.Never),
  /** What was found but cannot be offered, in plain words. */
  notes: Schema.Array(boundedText(256)).check(Schema.isMaxLength(64)),
  /** The tools' files that are there and could not be read, so their servers are not known. */
  unread: Schema.optional(
    Schema.Array(
      Schema.Struct({ origin: DiscoveredAgentToolingOrigin, file: boundedText(512) }),
    ).check(Schema.isMaxLength(64)),
  ),
});
export type DiscoveredAgentToolingListing = typeof DiscoveredAgentToolingListing.Type;
export const decodeDiscoveredAgentToolingListing = Schema.decodeUnknownSync(
  DiscoveredAgentToolingListing,
  STRICT_DECODE_OPTIONS,
);
/**
 * Signing in to a hosted MCP server a person added. The view never carries a
 * token; the host keeps the grant in the credential broker and attaches the
 * bearer when it connects.
 */
const signInTarget = {
  extensionId: ToolExtensionId,
  componentId: ExtensionComponentId,
};

export const ConnectorAccessRequest = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("read"), ...signInTarget }),
  Schema.Struct({
    kind: Schema.Literal("set"),
    ...signInTarget,
    revision: NonNegativeInt,
    binding: Schema.optional(ConnectorAccessBinding),
    mode: ConnectorAccessMode,
  }),
  Schema.Struct({
    kind: Schema.Literal("set-provider-destination"),
    ...signInTarget,
    revision: NonNegativeInt,
    binding: ConnectorAccessBinding,
    providerInstanceId: ProviderInstanceId,
    mode: ConnectorAccessMode,
  }),
  /** Offer this connector in every text, folder and checkout thread started from now on. */
  Schema.Struct({
    kind: Schema.Literal("set-new-thread-offer"),
    ...signInTarget,
    offered: Schema.Boolean,
  }),
]);
export type ConnectorAccessRequest = typeof ConnectorAccessRequest.Type;
export const decodeConnectorAccessRequest = Schema.decodeUnknownSync(
  ConnectorAccessRequest,
  STRICT_DECODE_OPTIONS,
);
export const ConnectorAccessView = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("access"),
    mode: Schema.optional(ConnectorAccessMode),
    binding: Schema.optional(ConnectorAccessBinding),
    revision: NonNegativeInt,
    needsConfirmation: Schema.Boolean,
    /** Threads started from now on begin with this connector, without @. */
    offeredInNewThreads: Schema.optional(Schema.Boolean),
    destinations: Schema.optional(
      Schema.Array(
        Schema.Struct({
          id: ProviderInstanceId,
          label: boundedText(256),
          mode: ConnectorAccessMode,
        }),
      ).check(Schema.isMaxLength(128)),
    ),
  }),
  Schema.Struct({ kind: Schema.Literal("refused"), message: boundedText(1024) }),
]);
export type ConnectorAccessView = typeof ConnectorAccessView.Type;
/** A linked store item address, never the secret value or a caller-created broker id. */
export const McpClientSetupInput = Schema.Struct({
  binding: Schema.Struct({
    resource: boundedText(2048),
    issuer: boundedText(2048),
    tokenEndpoint: boundedText(2048),
    callback: boundedText(256),
    mcpPermissionProfile: Schema.optional(GithubMcpPermissionProfile),
  }),
  kind: Schema.Literals(["registered", "metadata-document"]),
  clientId: boundedText(2048),
  authentication: Schema.Literals(["none", "client_secret_post", "client_secret_basic"]),
  secret: Schema.optional(
    Schema.Struct({ store: SecretStoreKind, reference: SecretStoreItemReference }),
  ),
});
export type McpClientSetupInput = typeof McpClientSetupInput.Type;

export const McpServerSignInRequest = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("prepare-client"), ...signInTarget }),
  Schema.Struct({
    kind: Schema.Literal("save-client"),
    ...signInTarget,
    setup: McpClientSetupInput,
  }),
  Schema.Struct({
    kind: Schema.Literal("configure-client"),
    ...signInTarget,
    registration: McpOAuthClientRegistration,
  }),
  Schema.Struct({ kind: Schema.Literal("status"), ...signInTarget }),
  Schema.Struct({
    kind: Schema.Literal("begin"),
    ...signInTarget,
    googleAccess: Schema.optional(Schema.Literals(["read-only", "read-write"])),
  }),
  Schema.Struct({
    kind: Schema.Literal("poll"),
    ...signInTarget,
    attemptId: GuidString,
  }),
  Schema.Struct({ kind: Schema.Literal("sign-out"), ...signInTarget }),
]);
export type McpServerSignInRequest = typeof McpServerSignInRequest.Type;
export const decodeMcpServerSignInRequest = Schema.decodeUnknownSync(
  McpServerSignInRequest,
  STRICT_DECODE_OPTIONS,
);
/** Optional last-reported account facts; never token/JWT fields or inferred names. */
export const McpReportedAccount = Schema.Struct({
  workspaceId: Schema.optional(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9]{1,128}$/))),
  userId: Schema.optional(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9]{1,128}$/))),
  grantedScopes: Schema.optional(
    Schema.Array(
      Schema.String.check(Schema.isMaxLength(128), Schema.isPattern(/^[\x21\x23-\x5B\x5D-\x7E]+$/)),
    ).check(Schema.isMaxLength(64)),
  ),
});
export type McpReportedAccount = typeof McpReportedAccount.Type;
export const decodeMcpReportedAccount = Schema.decodeUnknownSync(
  McpReportedAccount,
  STRICT_DECODE_OPTIONS,
);

export const McpServerSignInView = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("client-configured") }),
  Schema.Struct({
    kind: Schema.Literal("client-setup"),
    mcpPermissionProfile: Schema.optional(GithubMcpPermissionProfile),
    resource: boundedText(2048),
    issuer: boundedText(2048),
    tokenEndpoint: boundedText(2048),
    callback: boundedText(256),
    metadataClientSupported: Schema.Boolean,
    authenticationMethods: Schema.Array(
      Schema.Literals(["none", "client_secret_post", "client_secret_basic"]),
    ),
    secretStoreAvailable: Schema.Boolean,
    registration: Schema.optional(McpOAuthClientRegistration),
    suggestedGoogleClientId: Schema.optional(
      Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,200}\.apps\.googleusercontent\.com$/)),
    ),
  }),
  Schema.Struct({ kind: Schema.Literal("not-applicable") }),
  Schema.Struct({ kind: Schema.Literal("signed-out") }),
  Schema.Struct({
    kind: Schema.Literal("client-setup-required"),
    message: boundedText(512),
  }),
  Schema.Struct({ kind: Schema.Literal("cancel-pending"), message: boundedText(512) }),
  Schema.Struct({
    kind: Schema.Literal("sign-out-pending"),
    message: boundedText(512),
  }),
  Schema.Struct({
    kind: Schema.Literal("status-unavailable"),
    message: boundedText(512),
  }),
  Schema.Struct({
    kind: Schema.Literal("awaiting-consent"),
    attemptId: GuidString,
    flow: Schema.optional(Schema.Literals(["authorization-code-pkce", "relay"])),
    relayable: Schema.optional(Schema.Boolean),
    authorizationUrl: boundedText(4096),
    expiresAt: UtcTimestamp,
  }),
  Schema.Struct({
    kind: Schema.Literal("awaiting-device-code"),
    attemptId: GuidString,
    issuerHost: boundedText(256),
    verificationUri: boundedText(2048),
    verificationUriComplete: Schema.optional(boundedText(2048)),
    userCode: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9-]{1,64}$/)),
    expiresAt: UtcTimestamp,
  }),
  Schema.Struct({
    kind: Schema.Literal("signed-in"),
    /** The authorization server that issued the grant, for the row. */
    issuer: boundedText(256),
    account: Schema.optional(McpReportedAccount),
    googleAccess: Schema.optional(Schema.Literals(["read-only", "read-write"])),
  }),
  Schema.Struct({
    kind: Schema.Literal("sign-in-again"),
    reason: Schema.Literals([
      "revoked",
      "expired",
      "refresh-reused",
      "account-changed",
      "permission-missing",
      "permission-mismatch",
      "identity-unavailable",
    ]),
  }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    reason: Schema.Literals([
      "no-sign-in-offered",
      "client-registration-unavailable",
      "issuer-unsupported",
      "denied",
      "timeout",
      "unavailable",
      "local-host-required",
      "sign-in-settled",
      "invalid",
    ]),
    message: boundedText(512),
  }),
]);
export type McpServerSignInView = typeof McpServerSignInView.Type;
export const decodeMcpServerSignInView = Schema.decodeUnknownSync(
  McpServerSignInView,
  STRICT_DECODE_OPTIONS,
);

/**
 * One-time callback relay sent by the paired device that began a PKCE attempt.
 * The callback address travels once inside the signed session and is never
 * logged, journaled, or returned.
 */
export const McpServerSignInRelayRequest = Schema.Struct({
  attemptId: GuidString,
  callbackUrl: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4352)),
});
export type McpServerSignInRelayRequest = typeof McpServerSignInRelayRequest.Type;
export const decodeMcpServerSignInRelayRequest = Schema.decodeUnknownSync(
  McpServerSignInRelayRequest,
  STRICT_DECODE_OPTIONS,
);

export const McpServerSignInRelayResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("signed-in"),
    issuer: boundedText(256),
    account: Schema.optional(McpReportedAccount),
  }),
  Schema.Struct({
    kind: Schema.Literal("sign-in-again"),
    reason: Schema.Literals([
      "revoked",
      "expired",
      "refresh-reused",
      "account-changed",
      "permission-missing",
      "permission-mismatch",
      "identity-unavailable",
    ]),
  }),
  Schema.Struct({
    kind: Schema.Literal("retry"),
    remainingAttempts: Schema.Literals([1, 2]),
    message: boundedText(512),
  }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    reason: Schema.Literals([
      "sign-in-settled",
      "denied",
      "timeout",
      "unavailable",
      "local-host-required",
      "invalid",
    ]),
    message: boundedText(512),
  }),
]);
export type McpServerSignInRelayResult = typeof McpServerSignInRelayResult.Type;
export const decodeMcpServerSignInRelayResult = Schema.decodeUnknownSync(
  McpServerSignInRelayResult,
  STRICT_DECODE_OPTIONS,
);

/**
 * How each installed MCP server is connecting, as the host last saw it. The
 * listing is built from retained facts only: the package's switches, the
 * stored sign-in record, and what the last connection attempt reported.
 * Reading it never connects, signs in, or asks a server for its tools.
 */
export const McpServerConnectionState = Schema.Literals([
  "connected",
  "connecting",
  "ready",
  "needs-sign-in",
  "failed",
  "off",
  "blocked",
]);
export type McpServerConnectionState = typeof McpServerConnectionState.Type;
export const McpServerConnection = Schema.Struct({
  extensionId: ToolExtensionId,
  packageId: ExtensionPackageId,
  componentId: ExtensionComponentId,
  /** The package's name, then the server's own name inside it. */
  packageName: boundedText(256),
  serverName: boundedText(256),
  transport: Schema.Literals(["stdio", "streamable-http", "unknown"]),
  /**
   * The command line this host runs or the address it contacts, never a value
   * kept in the credential store. Only the host's own person is told it.
   */
  summary: Schema.optional(boundedText(512)),
  /** The tools an open connection lists; absent while none is open. */
  tools: Schema.optional(Schema.Array(boundedText(256)).check(Schema.isMaxLength(256))),
  state: McpServerConnectionState,
  /** The host owns the catalog package and its saved address needs replacement. */
  catalogSetupChanged: Schema.optional(Schema.Literal(true)),
  /** One plain sentence on why the server is not connected; absent when nothing is wrong. */
  reason: Schema.optional(boundedText(512)),
  /** When the host last saw a connection open or fail. */
  checkedAt: Schema.optional(UtcTimestamp),
  /**
   * In a `thread-sign-in` answer, the request's own `references` that name
   * this server, so the composer resolves only those again once it is signed in.
   */
  references: Schema.optional(Schema.Array(boundedText(256)).check(Schema.isMaxLength(32))),
});
export type McpServerConnection = typeof McpServerConnection.Type;
export const McpServerConnectionListing = Schema.Struct({
  servers: Schema.Array(McpServerConnection).check(Schema.isMaxLength(512)),
});
export type McpServerConnectionListing = typeof McpServerConnectionListing.Type;
export const decodeMcpServerConnectionListing = Schema.decodeUnknownSync(
  McpServerConnectionListing,
  STRICT_DECODE_OPTIONS,
);
/**
 * Reading the listing, or asking the host to drop a server's connection and
 * its failure so the next task connects fresh. Reconnect is a person's act
 * in a local window; it never replays a call that failed. `thread-sign-in`
 * answers with only the servers one thread's next turn would get and cannot
 * use until someone signs in. `selections` are the ones that turn would carry,
 * and `references` the `@` names in its draft the composer could not select.
 */
export const McpServerConnectionRequest = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("list") }),
  Schema.Struct({ kind: Schema.Literal("reconnect"), ...signInTarget }),
  Schema.Struct({
    kind: Schema.Literal("thread-sign-in"),
    mode: ThreadRoute,
    threadId: GuidString,
    selections: Schema.Array(ExtensionSelection).check(Schema.isMaxLength(32)),
    references: Schema.Array(boundedText(256)).check(Schema.isMaxLength(32)),
  }),
]);
export type McpServerConnectionRequest = typeof McpServerConnectionRequest.Type;
export const decodeMcpServerConnectionRequest = Schema.decodeUnknownSync(
  McpServerConnectionRequest,
  STRICT_DECODE_OPTIONS,
);
export const McpServerReconnectResult = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("reconnecting") }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    reason: Schema.Literals(["not-found", "local-host-required"]),
    message: boundedText(512),
  }),
]);
export type McpServerReconnectResult = typeof McpServerReconnectResult.Type;
export const decodeMcpServerReconnectResult = Schema.decodeUnknownSync(
  McpServerReconnectResult,
  STRICT_DECODE_OPTIONS,
);

/**
 * Plugins pinned to or overridden in Projects: a pin offers the plugin on every
 * Work or Code turn in that Project without a per-send selection, while
 * `suppress` turns off automatic offers from `thread.offeredExtensionIds` while
 * keeping explicit `@` selection working under normal permission checks.
 */
export const ExtensionProjectPin = Schema.Struct({
  projectId: ProjectId,
  extensionId: ToolExtensionId,
});
export type ExtensionProjectPin = typeof ExtensionProjectPin.Type;
export const ExtensionProjectOfferOverride = Schema.Struct({
  projectId: ProjectId,
  extensionId: ToolExtensionId,
  mode: Schema.Literals(["pin", "suppress"]),
});
export type ExtensionProjectOfferOverride = typeof ExtensionProjectOfferOverride.Type;
export const ExtensionProjectPinListing = Schema.Struct({
  projects: Schema.Array(
    Schema.Struct({
      projectId: ProjectId,
      name: boundedText(256),
      type: FolderBoundRoute,
    }),
  ).check(Schema.isMaxLength(512)),
  pins: Schema.Array(ExtensionProjectPin).check(Schema.isMaxLength(4096)),
  /**
   * Non-default Project offer overrides (`pin` or `suppress`). Absent from
   * older hosts that only support binary pinning.
   */
  overrides: Schema.optional(
    Schema.Array(ExtensionProjectOfferOverride).check(Schema.isMaxLength(4096)),
  ),
});
export type ExtensionProjectPinListing = typeof ExtensionProjectPinListing.Type;
export const decodeExtensionProjectPinListing = Schema.decodeUnknownSync(
  ExtensionProjectPinListing,
  STRICT_DECODE_OPTIONS,
);
export const ExtensionProjectPinRequest = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("list") }),
  Schema.Struct({
    kind: Schema.Literal("set"),
    projectId: ProjectId,
    extensionId: ToolExtensionId,
    pinned: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("set-offer"),
    projectId: ProjectId,
    extensionId: ToolExtensionId,
    mode: ExtensionProjectOfferMode,
  }),
]);
export type ExtensionProjectPinRequest = typeof ExtensionProjectPinRequest.Type;
export const decodeExtensionProjectPinRequest = Schema.decodeUnknownSync(
  ExtensionProjectPinRequest,
  STRICT_DECODE_OPTIONS,
);

/**
 * Closed set of host-authored reasons explaining why a connector is or is not
 * offered on a thread's next turn. Never carries raw errors, stderr, commands,
 * paths, URLs, or secrets.
 */
export const ThreadConnectorReasonCode = Schema.Literals([
  "attached",
  "eligible",
  "eligible-cold-cache",
  "project-suppressed",
  "reinstalled-since-thread-created",
  "needs-sign-in",
  "client-setup-required",
  "agent-access-off",
  "model-incompatible",
  "server-project-stdio-unsupported",
  "windows-strict",
  "tools-off",
  "plugin-disabled",
  "component-disabled",
  "untrusted",
  "review-required",
  "incompatible",
  "quarantined",
  "broken",
  "unavailable",
  "host-prohibited",
  "scope-prohibited",
  "connection-failed",
  "catalog-setup-changed",
  "not-installed",
]);
export type ThreadConnectorReasonCode = typeof ThreadConnectorReasonCode.Type;

export const ThreadConnectorOfferSource = Schema.Literals([
  "explicit",
  "project-pin",
  "inherited",
  "project-suppressed",
]);
export type ThreadConnectorOfferSource = typeof ThreadConnectorOfferSource.Type;

export const ThreadConnectorRuntimeState = Schema.Literals([
  "live-connected",
  "connecting",
  "cached-deferred",
  "cold",
  "failed",
  "off",
  "blocked",
  "needs-sign-in",
]);
export type ThreadConnectorRuntimeState = typeof ThreadConnectorRuntimeState.Type;

export const ThreadActiveTurnConnector = Schema.Struct({
  extensionId: ToolExtensionId,
  packageId: ExtensionPackageId,
  componentId: ExtensionComponentId,
  packageName: boundedText(256),
  serverName: boundedText(256),
  source: Schema.Literals(["explicit", "project-pin", "inherited"]),
  runtimeAtStart: Schema.Literals(["live-connected", "cached-deferred"]),
  currentRuntimeState: ThreadConnectorRuntimeState,
  toolNames: Schema.Array(boundedText(256)).check(Schema.isMaxLength(256)),
});
export type ThreadActiveTurnConnector = typeof ThreadActiveTurnConnector.Type;

export const ThreadNextTurnConnector = Schema.Struct({
  extensionId: ToolExtensionId,
  packageId: ExtensionPackageId,
  componentId: ExtensionComponentId,
  packageName: boundedText(256),
  serverName: boundedText(256),
  transport: Schema.Literals(["stdio", "streamable-http", "unknown"]),
  source: ThreadConnectorOfferSource,
  projectOverride: ExtensionProjectOfferMode,
  offeredInThisThread: Schema.Boolean,
  eligible: Schema.Boolean,
  reasonCode: ThreadConnectorReasonCode,
  reason: boundedText(256),
  runtimeState: ThreadConnectorRuntimeState,
  toolsKnown: Schema.Boolean,
  toolNames: Schema.Array(boundedText(256)).check(Schema.isMaxLength(256)),
  toolsSource: Schema.Literals(["live", "cached", "unknown"]),
  needsSignIn: Schema.Boolean,
  checkedAt: Schema.optional(UtcTimestamp),
  /**
   * Underlying activation/access flag independent of person-facing
   * `project-suppressed` reason: true when the installation is disabled,
   * untrusted, uninstalled, or has Agent access Off, so agent inspection
   * omits uncaptured hidden installations.
   */
  hiddenFromAgent: Schema.optional(Schema.Boolean),
});
export type ThreadNextTurnConnector = typeof ThreadNextTurnConnector.Type;

export const ThreadMcpDiagnosticsRequest = Schema.Struct({
  mode: ThreadRoute,
  threadId: GuidString,
  selections: Schema.optional(Schema.Array(ExtensionSelection).check(Schema.isMaxLength(32))),
  references: Schema.optional(Schema.Array(boundedText(256)).check(Schema.isMaxLength(32))),
});
export type ThreadMcpDiagnosticsRequest = typeof ThreadMcpDiagnosticsRequest.Type;
export const decodeThreadMcpDiagnosticsRequest = Schema.decodeUnknownSync(
  ThreadMcpDiagnosticsRequest,
  STRICT_DECODE_OPTIONS,
);

export const ThreadMcpDiagnosticsView = Schema.Struct({
  mode: ThreadRoute,
  threadId: GuidString,
  projectId: Schema.NullOr(ProjectId),
  projectName: Schema.optional(boundedText(256)),
  canEditProjectOverride: Schema.Boolean,
  canSignIn: Schema.Boolean,
  providerCarriesTools: Schema.Literals(["supported", "unsupported", "unknown"]),
  fixedToolContinuation: Schema.Literals([
    "continue",
    "handoff-required",
    "not-applicable",
    "unknown",
  ]),
  activeTurn: Schema.optional(
    Schema.Struct({
      turnStartedAt: UtcTimestamp,
      servers: Schema.Array(ThreadActiveTurnConnector).check(Schema.isMaxLength(128)),
    }),
  ),
  nextTurn: Schema.Array(ThreadNextTurnConnector).check(Schema.isMaxLength(128)),
});
export type ThreadMcpDiagnosticsView = typeof ThreadMcpDiagnosticsView.Type;
export const decodeThreadMcpDiagnosticsView = Schema.decodeUnknownSync(
  ThreadMcpDiagnosticsView,
  STRICT_DECODE_OPTIONS,
);

/**
 * One connector override change inside an agent-suggested Project connector
 * proposal. A proposal contains either 1 change or a strict 1-for-1
 * substitution (1 removal/suppress/inherit + 1 addition/pin).
 */
export const ConnectorOfferProposalChange = Schema.Struct({
  extensionId: ToolExtensionId,
  label: boundedText(256),
  fromMode: ExtensionProjectOfferMode,
  toMode: ExtensionProjectOfferMode,
});
export type ConnectorOfferProposalChange = typeof ConnectorOfferProposalChange.Type;

export const ConnectorOfferProposal = Schema.Struct({
  proposalId: GuidString,
  threadId: GuidString,
  projectId: ProjectId,
  projectName: boundedText(256),
  summary: boundedText(300),
  reason: boundedText(500),
  changes: Schema.Array(ConnectorOfferProposalChange).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(2),
  ),
  requestedAt: UtcTimestamp,
  expiresAt: UtcTimestamp,
}).annotate(personDecides);
export type ConnectorOfferProposal = typeof ConnectorOfferProposal.Type;

export const ConnectorOfferProposalList = Schema.Array(ConnectorOfferProposal).check(
  Schema.isMaxLength(32),
);
export type ConnectorOfferProposalList = typeof ConnectorOfferProposalList.Type;
export const decodeConnectorOfferProposalList = Schema.decodeUnknownSync(
  ConnectorOfferProposalList,
  STRICT_DECODE_OPTIONS,
);

export const ConnectorOfferProposalRequest = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("list"),
    threadId: Schema.optional(GuidString),
  }),
  Schema.Struct({
    kind: Schema.Literal("decide"),
    proposalId: GuidString,
    decision: Schema.Literals(["confirm", "decline"]),
  }),
]);
export type ConnectorOfferProposalRequest = typeof ConnectorOfferProposalRequest.Type;
export const decodeConnectorOfferProposalRequest = Schema.decodeUnknownSync(
  ConnectorOfferProposalRequest,
  STRICT_DECODE_OPTIONS,
);

export const ConnectorOfferProposalDecisionResult = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("applied"), proposalId: GuidString }),
  Schema.Struct({ kind: Schema.Literal("declined"), proposalId: GuidString }),
  Schema.Struct({
    kind: Schema.Literal("stale"),
    proposalId: GuidString,
    message: boundedText(512),
  }),
  Schema.Struct({
    kind: Schema.Literal("not-found"),
    proposalId: GuidString,
    message: boundedText(512),
  }),
  Schema.Struct({
    kind: Schema.Literal("unauthorized"),
    message: boundedText(512),
  }),
]);
export type ConnectorOfferProposalDecisionResult = typeof ConnectorOfferProposalDecisionResult.Type;
export const decodeConnectorOfferProposalDecisionResult = Schema.decodeUnknownSync(
  ConnectorOfferProposalDecisionResult,
  STRICT_DECODE_OPTIONS,
);

/**
 * What one Claude Code settings folder says about compacting. A value the
 * files do not set is absent, which means the runtime's own default.
 */
const claudeCompactionSettings = {
  /** `false` when `autoCompactEnabled` is off, or `DISABLE_AUTO_COMPACT` is set in its settings. */
  autoCompact: Schema.Boolean,
  /** The environment's window in its settings when it names one, else `autoCompactWindow`. */
  autoCompactWindow: Schema.optional(PositiveInt),
  /** Windows saved for single models, each replacing `autoCompactWindow` for its model. */
  modelWindows: Schema.optional(
    Schema.Array(
      Schema.Struct({
        model: boundedText(256),
        window: Schema.Union([PositiveInt, Schema.Literal("auto")]),
      }),
    ).check(Schema.isMaxLength(64)),
  ),
  /** Whether Claude Code prepares its summary in the background. */
  backgroundSummary: Schema.optional(Schema.Boolean),
  /** Whether Claude Code compacts a session while it is idle. */
  idleCompaction: Schema.optional(Schema.Boolean),
};
export const ClaudeCompactionSettings = Schema.Struct(claudeCompactionSettings);
export type ClaudeCompactionSettings = typeof ClaudeCompactionSettings.Type;

/**
 * What the person's own Claude Code and Codex files say about compacting, read
 * from those files and never written. `claude` is the person's own sign-in;
 * `claudeAccounts` is each Claude account from the folder it runs with.
 */
export const RuntimeCompactionDefaults = Schema.Struct({
  claude: ClaudeCompactionSettings,
  claudeAccounts: Schema.optional(
    Schema.Array(
      Schema.Struct({
        providerInstanceId: ProviderInstanceId,
        name: boundedText(256),
        ...claudeCompactionSettings,
      }),
    ).check(Schema.isMaxLength(64)),
  ),
  codex: Schema.Struct({
    autoCompactTokenLimit: Schema.optional(PositiveInt),
  }),
});
export type RuntimeCompactionDefaults = typeof RuntimeCompactionDefaults.Type;

export const DiscoveredAgentToolingRequest = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("list") }),
  Schema.Struct({ kind: Schema.Literal("compaction-defaults") }),
  Schema.Struct({ kind: Schema.Literal("add-server"), id: discoveredId }),
]);
export type DiscoveredAgentToolingRequest = typeof DiscoveredAgentToolingRequest.Type;
export const decodeDiscoveredAgentToolingRequest = Schema.decodeUnknownSync(
  DiscoveredAgentToolingRequest,
  STRICT_DECODE_OPTIONS,
);

const RegisteredPackageSource = ExtensionSource.check(
  Schema.makeFilter((source) => source.kind === "local-folder" || source.kind === "user-added"),
);

export const ExtensionCommand = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("preview-package"), source: RegisteredPackageSource }),
  Schema.Struct({
    kind: Schema.Literal("inspect-package"),
    source: RegisteredPackageSource,
    expectedDigest: Schema.optional(ExtensionContentDigest),
  }),
  Schema.Struct({
    kind: Schema.Literal("install-package"),
    ...versionedTarget,
    trust: Schema.optional(Schema.Boolean),
    enable: Schema.optional(Schema.Boolean),
  }).check(Schema.makeFilter((install) => install.enable !== true || install.trust === true)),
  Schema.Struct({ kind: Schema.Literal("update-package"), ...versionedTarget }),
  Schema.Struct({
    kind: Schema.Literal("rollback-package"),
    ...versionedTarget,
    restoreTrust: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({ kind: Schema.Literal("uninstall-package"), ...packageTarget }),
  Schema.Struct({ kind: Schema.Literal("reconcile-skills") }),
  Schema.Struct({
    kind: Schema.Literal("review-skill"),
    qualifiedId: boundedText(1024),
    digest: ExtensionContentDigest,
  }),
  Schema.Struct({
    kind: Schema.Literal("trust-skill-source"),
    qualifiedId: boundedText(1024),
    digest: ExtensionContentDigest,
    trusted: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("set-skill-desired"),
    qualifiedId: boundedText(1024),
    digest: ExtensionContentDigest,
    desired: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("select-skill-collision"),
    name: boundedText(64),
    qualifiedId: boundedText(1024),
  }),
  Schema.Struct({
    kind: Schema.Literal("set-source-trust"),
    ...desiredStateMutation,
    trusted: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("trust-new-publisher"),
    ...desiredStateMutation,
    publisherKey: ExtensionPublisherKeyFingerprint,
  }),
  Schema.Struct({
    kind: Schema.Literal("forget-publisher"),
    ...desiredStateMutation,
    publisherKey: ExtensionPublisherKeyFingerprint,
  }),
  Schema.Struct({
    kind: Schema.Literal("set-plugin-desired"),
    ...desiredStateMutation,
    desired: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("set-component-desired"),
    ...desiredStateMutation,
    componentId: ExtensionComponentId,
    desired: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("query-effective-state"),
    commandVersion: stateCommandVersion,
    ...ExtensionEffectiveStateQuery.fields,
  }),
]);
export type ExtensionCommand = typeof ExtensionCommand.Type;

/** Host diagnostics for explicitly enabled provider/added skill roots; never a path or grant. */
export const SkillRootStatus = Schema.Struct({
  sourceRef: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(256),
    Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
  ),
  displayName: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  status: Schema.Literals(["ready", "missing", "unreadable", "symlink", "not-directory"]),
  skillCount: NonNegativeInt,
  watching: Schema.Boolean,
});
export type SkillRootStatus = typeof SkillRootStatus.Type;
export const SkillFolderSelection = Schema.Struct({ folderPath: SkillFolderPath });
export type SkillFolderSelection = typeof SkillFolderSelection.Type;

/**
 * Two same-named skills were both on where one thread would see both, and the
 * host kept the Project's copy and turned the other off.
 */
export const ProjectSkillInUse = Schema.Struct({
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64)),
  used: SourceQualifiedSkillId,
  gaveWay: SourceQualifiedSkillId,
});
export type ProjectSkillInUse = typeof ProjectSkillInUse.Type;

export const BundledFeatureSwitchState = Schema.Struct({
  extensionId: ToolExtensionId,
  slug: ExtensionSlug,
  displayName: boundedText(128),
  componentId: ExtensionComponentId,
  desired: Schema.Boolean,
  stateVersion: AggregateVersion,
});
export type BundledFeatureSwitchState = typeof BundledFeatureSwitchState.Type;

export const ExtensionSnapshot = Schema.Struct({
  sequence: GlobalSequence,
  snapshotAt: UtcTimestamp,
  packages: Schema.Array(ExtensionPackageState).check(Schema.isMaxLength(4096)),
  /**
   * Host-owned switches for built-in Octant features (GitHub, GitLab, Board,
   * Zen, PR review, Boat.dev, Git branch delivery). Backed by the existing
   * `extension.bundled-plugin-switched@1` journal events rather than synthetic
   * rows in `packages`.
   */
  bundledFeatureSwitches: Schema.optional(
    Schema.Array(BundledFeatureSwitchState).check(Schema.isMaxLength(64)),
  ),
  skills: Schema.optional(Schema.Array(StandaloneSkillRecord).check(Schema.isMaxLength(4096))),
  skillRoots: Schema.optional(Schema.Array(SkillRootStatus).check(Schema.isMaxLength(34))),
  collisions: Schema.Array(ExtensionSkillCollision).check(Schema.isMaxLength(4096)),
  /** Absent when the host chose no Project copy over another skill. */
  projectSkillsInUse: Schema.optional(
    Schema.Array(ProjectSkillInUse).check(Schema.isMaxLength(4096)),
  ),
  /**
   * Connectors marked to be offered in every new thread, so a device that
   * cannot change the mark can still show it. Absent from a host that sends none.
   */
  newThreadOffers: Schema.optional(OfferedExtensionIds),
});
export type ExtensionSnapshot = typeof ExtensionSnapshot.Type;

export const ExtensionEffectiveSnapshot = Schema.Struct({
  sequence: GlobalSequence,
  snapshotAt: UtcTimestamp,
  scope: ExtensionActivationScope,
  catalogEpoch: ExtensionCatalogEpoch,
  catalogStatus: Schema.Literals(["available", "offline"]),
  stale: Schema.Boolean,
  packages: Schema.Array(ExtensionEffectivePackageState).check(Schema.isMaxLength(4096)),
  collisions: Schema.Array(ExtensionSkillCollision).check(Schema.isMaxLength(4096)),
});
export type ExtensionEffectiveSnapshot = typeof ExtensionEffectiveSnapshot.Type;

export const ExtensionCatalogEntry = Schema.Struct({
  extensionId: ToolExtensionId,
  packageId: ExtensionPackageId,
  slug: ExtensionSlug,
  displayName: boundedText(128),
  version: ExtensionPackageVersion,
  digest: ExtensionContentDigest,
  source: ExtensionSource,
});
export type ExtensionCatalogEntry = typeof ExtensionCatalogEntry.Type;

/**
 * A file inside the package, named by its package-relative path: never an
 * absolute path, a `.` or `..` segment, or a backslash, so the review names
 * what the package holds and nothing about where this host keeps it.
 */
const PackageRelativePath = Schema.String.check(
  Schema.isMaxLength(1024),
  Schema.makeFilter(
    (path) =>
      path.length > 0 &&
      !path.startsWith("/") &&
      !path.includes("\\") &&
      !path.includes("\0") &&
      path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== ".."),
  ),
);

/**
 * What a person reviews before a language server can run: the binary the host
 * will start, that file's own digest, the languages it serves, and its launch
 * class, which decides its confinement.
 */
export const ExtensionPackageReviewLanguageServer = Schema.Struct({
  ...ExtensionLanguageServerDeclaration.fields,
  binary: PackageRelativePath,
  binaryDigest: ExtensionContentDigest,
});
export type ExtensionPackageReviewLanguageServer = typeof ExtensionPackageReviewLanguageServer.Type;
export const decodeExtensionPackageReviewLanguageServer = Schema.decodeUnknownSync(
  ExtensionPackageReviewLanguageServer,
  STRICT_DECODE_OPTIONS,
);

/**
 * What a person reviews before a debug adapter can run: the binary the host
 * will start, that file's own digest, the runtimes it labels, the `launch`
 * body it sends with its placeholders, whether it takes a debug port, whether
 * it also debugs the child processes of the program it starts, and any `attach`
 * bodies it declares for running processes.
 */
export const ExtensionPackageReviewDebugAdapter = Schema.Struct({
  runtimes: ExtensionDebugAdapterDeclaration.fields.runtimes,
  launchArguments: ExtensionDebugAdapterDeclaration.fields.launchArguments,
  importTypes: ExtensionDebugAdapterDeclaration.fields.importTypes,
  debugPorts: ExtensionDebugAdapterDeclaration.fields.debugPorts,
  childSessions: ExtensionDebugAdapterDeclaration.fields.childSessions,
  childAnnouncement: ExtensionDebugAdapterDeclaration.fields.childAnnouncement,
  attach: ExtensionDebugAdapterDeclaration.fields.attach,
  binary: PackageRelativePath,
  binaryDigest: ExtensionContentDigest,
});
export type ExtensionPackageReviewDebugAdapter = typeof ExtensionPackageReviewDebugAdapter.Type;
export const decodeExtensionPackageReviewDebugAdapter = Schema.decodeUnknownSync(
  ExtensionPackageReviewDebugAdapter,
  STRICT_DECODE_OPTIONS,
);

export const ExtensionPackageReviewComponent = Schema.Struct({
  id: ExtensionComponentId,
  kind: ExtensionComponentKind,
  displayName: boundedText(128),
  declaredCapabilities: Schema.Array(ExtensionCapability).check(Schema.isMaxLength(32)),
  languageServer: Schema.optional(ExtensionPackageReviewLanguageServer),
  debugAdapter: Schema.optional(ExtensionPackageReviewDebugAdapter),
});
export type ExtensionPackageReviewComponent = typeof ExtensionPackageReviewComponent.Type;

export const ExtensionPackageReview = Schema.Struct({
  description: Schema.optional(boundedText(4096)),
  provenance: ExtensionProvenance,
  license: ExtensionLicense,
  compatibility: ExtensionCompatibility,
  declaredCapabilities: Schema.Array(ExtensionCapability).check(Schema.isMaxLength(32)),
  components: Schema.Array(ExtensionPackageReviewComponent).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(256),
  ),
});
export type ExtensionPackageReview = typeof ExtensionPackageReview.Type;

export const ExtensionPackagePreview = Schema.Struct({
  entry: ExtensionCatalogEntry,
  review: ExtensionPackageReview,
  diagnostics: Schema.Array(ExtensionDiagnostic).check(Schema.isMaxLength(128)),
});
export type ExtensionPackagePreview = typeof ExtensionPackagePreview.Type;

export const ExtensionCommandFailure = Schema.Struct({
  category: Schema.Literals([
    "invalid",
    "unauthorized",
    "blocked",
    "stale",
    "unavailable",
    "interrupted",
    "waiting",
    "failed",
  ]),
  message: boundedText(1024).check(
    Schema.makeFilter(
      (message) => !message.includes("/") && !message.includes("\\") && !message.includes("\0"),
    ),
  ),
});
export type ExtensionCommandFailure = typeof ExtensionCommandFailure.Type;

export const ExtensionCommandResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("package-preview"),
    preview: ExtensionPackagePreview,
  }),
  Schema.Struct({
    kind: Schema.Literal("package-inspected"),
    preview: ExtensionPackagePreview,
  }),
  Schema.Struct({
    kind: Schema.Literal("extension-state-updated"),
    snapshot: ExtensionSnapshot,
    /**
     * Set only when the one install-trust-enable flow stopped early: the step
     * the host refused. The steps before it stand, as the snapshot shows.
     */
    stoppedAt: Schema.optional(Schema.Literals(["trust", "enable"])),
    /** Set only when the update was a user-added server: the package that add created. */
    addedPackage: Schema.optional(
      Schema.Struct({
        extensionId: ToolExtensionId,
        componentId: Schema.optional(ExtensionComponentId),
      }),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("extension-effective-state"),
    snapshot: ExtensionEffectiveSnapshot,
  }),
  Schema.Struct({
    kind: Schema.Literal("extension-command-failed"),
    failure: ExtensionCommandFailure,
  }),
]);
export type ExtensionCommandResult = typeof ExtensionCommandResult.Type;

export const decodeExtensionCommand = Schema.decodeUnknownSync(
  ExtensionCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionSnapshot = Schema.decodeUnknownSync(
  ExtensionSnapshot,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionEffectiveStateQuery = Schema.decodeUnknownSync(
  ExtensionEffectiveStateQuery,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionEffectiveSnapshot = Schema.decodeUnknownSync(
  ExtensionEffectiveSnapshot,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionCommandResult = Schema.decodeUnknownSync(
  ExtensionCommandResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionCommandFailure = Schema.decodeUnknownSync(
  ExtensionCommandFailure,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionToolApproval = Schema.decodeUnknownSync(
  ExtensionToolApproval,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionToolApprovalList = Schema.decodeUnknownSync(
  ExtensionToolApprovalList,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionToolApprovalDecision = Schema.decodeUnknownSync(
  ExtensionToolApprovalDecision,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionToolGrant = Schema.decodeUnknownSync(
  ExtensionToolGrant,
  STRICT_DECODE_OPTIONS,
);
export const decodeExtensionToolGrantList = Schema.decodeUnknownSync(
  ExtensionToolGrantList,
  STRICT_DECODE_OPTIONS,
);
/** Where an in-app created `SKILL.md` is written on this host. */
export const CreateSkillTarget = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("personal") }),
  Schema.Struct({ kind: Schema.Literal("project"), projectId: ProjectId }),
]);
export type CreateSkillTarget = typeof CreateSkillTarget.Type;

export const CreateSkillRequest = Schema.Struct({
  name: boundedText(64).check(Schema.isPattern(/^[a-z][a-z0-9-]{0,63}$/)),
  description: boundedText(512),
  instructions: boundedText(64 * 1024),
  target: CreateSkillTarget,
});
export type CreateSkillRequest = typeof CreateSkillRequest.Type;
export const decodeCreateSkillRequest = Schema.decodeUnknownSync(
  CreateSkillRequest,
  STRICT_DECODE_OPTIONS,
);

export const CreateSkillResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("skill-created"),
    skillName: boundedText(64),
    snapshot: ExtensionSnapshot,
  }),
  Schema.Struct({
    kind: Schema.Literal("extension-command-failed"),
    failure: ExtensionCommandFailure,
  }),
]);
export type CreateSkillResult = typeof CreateSkillResult.Type;
export const decodeCreateSkillResult = Schema.decodeUnknownSync(
  CreateSkillResult,
  STRICT_DECODE_OPTIONS,
);

export const decodeExtensionToolGrantRequest = Schema.decodeUnknownSync(
  ExtensionToolGrantRequest,
  STRICT_DECODE_OPTIONS,
);

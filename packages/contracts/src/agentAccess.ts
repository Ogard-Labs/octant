import { THREAD_ROUTES } from "./threadProtocol";
import { ThreadRoute } from "./threadRoute";
import { Schema } from "effect";
import {
  GuidString,
  NonEmptyTrimmedString,
  NonNegativeInt,
  PositiveInt,
  STRICT_DECODE_OPTIONS,
} from "./schemaPrimitives";
import { UtcTimestamp } from "./events";
import { ProjectId } from "./projects";

const uuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.String.pipe(Schema.check(Schema.isGUID()), Schema.brand<B>(brand));
const fingerprint = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const base64Url = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isPattern(/^[A-Za-z0-9_-]+$/));
const publicKey = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(4_096),
  Schema.makeFilter((value) => !value.includes("PRIVATE KEY")),
);
const label = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(64),
  Schema.makeFilter((value) => !/[/\\\n\r]/.test(value)),
);

/**
 * Agent access: an agent on another machine on the person's own network
 * starting and following work in Octant under a grant the person made.
 * See docs/design/agent-access.md.
 */
export const AgentGrantId = uuid("AgentGrantId");
export type AgentGrantId = typeof AgentGrantId.Type;

/**
 * The service scope an agent's requests run under. Product routes see the
 * agent as a paired-device principal whose device id is this value, so every
 * device clamp applies; no device ever holds it.
 */
export const AgentScopeId = uuid("AgentScopeId");
export type AgentScopeId = typeof AgentScopeId.Type;

export const AgentTicketId = uuid("AgentTicketId");
export type AgentTicketId = typeof AgentTicketId.Type;

export const AGENT_GRANT_MODES = THREAD_ROUTES;
export const AgentGrantMode = ThreadRoute;
export type AgentGrantMode = typeof AgentGrantMode.Type;

/**
 * The highest level a grant's agent may run a thread at. Full access is a
 * grant's only when the person chose it for that grant (maintainer decision,
 * 2026-11-12); the agent's prompts stay marked as outside content at every level.
 */
export const AGENT_GRANT_LEVELS = [
  "ask-first",
  "accept-edits",
  "auto",
  "plan",
  "full-access",
] as const;
export const AgentGrantLevel = Schema.Literals(AGENT_GRANT_LEVELS);
export type AgentGrantLevel = typeof AgentGrantLevel.Type;

export const AGENT_GRANT_TOOLS = [
  "start_work",
  "send_message",
  "read_thread",
  "answer_question",
  "stop_turn",
  "list_projects",
  "list_threads",
  "list_waiting",
  "archive_thread",
  "set_thread_model",
] as const;
export const AgentGrantTool = Schema.Literals(AGENT_GRANT_TOOLS);
export type AgentGrantTool = typeof AgentGrantTool.Type;

/**
 * Tools a new grant leaves out until the person ticks them. Existing grants
 * keep the tools they have: a grant's tool list is stored, never recomputed.
 */
export const AGENT_GRANT_OPT_IN_TOOLS = [
  "answer_question",
  "archive_thread",
  "set_thread_model",
] as const satisfies ReadonlyArray<AgentGrantTool>;

/**
 * Closed set of stable error categories shared by local stdio and private HTTP
 * agent MCP tool responses (`structuredContent.error.category`).
 */
export const AGENT_MCP_ERROR_CATEGORIES = [
  "invalid-argument",
  "forbidden",
  "not-found",
  "conflict",
  "rate-limited",
  "unconfirmed",
  "unavailable",
  "failed",
] as const;
export const AgentMcpErrorCategory = Schema.Literals(AGENT_MCP_ERROR_CATEGORIES);
export type AgentMcpErrorCategory = typeof AgentMcpErrorCategory.Type;

/**
 * Current state reported on `list_threads` summary rows. Aligns with
 * `read_thread`'s four live states plus `"unknown"` when the host summary
 * cannot determine live runtime status honestly.
 */
export const AGENT_THREAD_SUMMARY_STATUSES = [
  "running",
  "waiting-for-answer",
  "waiting-for-person",
  "idle",
  "unknown",
] as const;
export const AgentThreadSummaryStatus = Schema.Literals(AGENT_THREAD_SUMMARY_STATUSES);
export type AgentThreadSummaryStatus = typeof AgentThreadSummaryStatus.Type;

/** Structured error payload returned alongside readable text on failed MCP tool calls. */
export const AgentMcpToolError = Schema.Struct({
  category: AgentMcpErrorCategory,
  message: NonEmptyTrimmedString,
  threadId: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128))),
});
export type AgentMcpToolError = typeof AgentMcpToolError.Type;

export const MAX_AGENT_THREAD_LIST_CURSOR_LENGTH = 512;

export const AGENT_IDEMPOTENCY_KEY_MIN_LENGTH = 8;
export const AGENT_IDEMPOTENCY_KEY_MAX_LENGTH = 128;
/** Printable ASCII without whitespace or control characters (0x21..0x7e). */
export const AGENT_IDEMPOTENCY_KEY_PATTERN = /^[!-~]{8,128}$/;
export const AgentIdempotencyKey = Schema.String.check(
  Schema.isPattern(AGENT_IDEMPOTENCY_KEY_PATTERN),
);
export type AgentIdempotencyKey = typeof AgentIdempotencyKey.Type;

export const AGENT_LOCAL_CLI_CALLER_ID = "local-cli";
export const AgentMutationCallerId = Schema.String.check(
  Schema.isPattern(
    /^(?:local-cli|grant:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
  ),
);
export type AgentMutationCallerId = typeof AgentMutationCallerId.Type;

export const AGENT_MUTATION_TOOLS = ["start_work", "send_message"] as const;
export const AgentMutationTool = Schema.Literals(AGENT_MUTATION_TOOLS);
export type AgentMutationTool = typeof AgentMutationTool.Type;

export const AGENT_MUTATION_OUTCOMES = ["accepted", "rejected", "unconfirmed"] as const;
export const AgentMutationOutcome = Schema.Literals(AGENT_MUTATION_OUTCOMES);
export type AgentMutationOutcome = typeof AgentMutationOutcome.Type;

export const AGENT_MUTATION_RECEIPT_STATES = [
  "pending",
  "accepted",
  "rejected",
  "unconfirmed",
] as const;
export const AgentMutationReceiptState = Schema.Literals(AGENT_MUTATION_RECEIPT_STATES);
export type AgentMutationReceiptState = typeof AgentMutationReceiptState.Type;

/**
 * Closed set of bounded refusal codes stored on durable mutation receipts.
 * Human-readable replay error messages are rendered strictly from
 * `{ errorCategory, refusalCode }` templates so raw provider payloads,
 * prompts, file paths, or secrets never enter durable receipts.
 */
export const AGENT_MUTATION_REFUSAL_CODES = [
  "invalid-argument",
  "idempotency-key-expired",
  "idempotency-key-conflict",
  "idempotency-capacity-exhausted",
  "forbidden",
  "grant-ceiling",
  "outside-agent-refused",
  "not-found",
  "project-unavailable",
  "thread-unavailable",
  "model-unavailable",
  "checkout-preparation-failed",
  "checkout-branch-required",
  "thread-creation-failed",
  "thread-busy",
  "stale-version",
  "turn-budget-exceeded",
  "running-turns-limit",
  "outside-content-mark-failed",
  "interrupted-before-create",
  "dispatch-unconfirmed",
  "dispatch-refused",
] as const;
export const AgentMutationRefusalCode = Schema.Literals(AGENT_MUTATION_REFUSAL_CODES);
export type AgentMutationRefusalCode = typeof AgentMutationRefusalCode.Type;

export const AGENT_MUTATION_RECEIPT_CAP_PER_CALLER = 512;
export const AGENT_LOCAL_MUTATION_RECEIPTS_ROUTE = "/api/desktop/agent-access/mutation-receipts";

const sha256Hex = fingerprint;
const utcDay = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/));

export const AGENT_MUTATION_RECEIPT_AGGREGATE = "agent-mutation-receipt";
export const AGENT_MUTATION_RECEIPT_EVENT_NAMES = {
  claimed: "agent-access.mutation-claimed@1",
  settled: "agent-access.mutation-settled@1",
} as const;

export const AgentMutationClaimedV1 = Schema.Struct({
  callerId: AgentMutationCallerId,
  toolName: AgentMutationTool,
  keyDigest: sha256Hex,
  payloadDigest: sha256Hex,
  threadId: GuidString,
  plannedTurnId: GuidString,
  mode: AgentGrantMode,
  projectId: Schema.optional(ProjectId),
  canonicalFolderRootDigest: Schema.optional(sha256Hex),
  plannedProjectId: Schema.optional(ProjectId),
  budgetChargedDay: Schema.optional(utcDay),
  claimedAt: UtcTimestamp,
  expiresAt: UtcTimestamp,
});
export type AgentMutationClaimedV1 = typeof AgentMutationClaimedV1.Type;

export const AgentMutationSettledV1 = Schema.Struct({
  callerId: AgentMutationCallerId,
  toolName: AgentMutationTool,
  keyDigest: sha256Hex,
  outcome: AgentMutationOutcome,
  threadId: GuidString,
  mode: AgentGrantMode,
  turnId: Schema.optional(GuidString),
  createdProjectId: Schema.optional(ProjectId),
  errorCategory: Schema.optional(AgentMcpErrorCategory),
  refusalCode: Schema.optional(AgentMutationRefusalCode),
  budgetRefunded: Schema.optional(Schema.Literal(true)),
  settledAt: UtcTimestamp,
});
export type AgentMutationSettledV1 = typeof AgentMutationSettledV1.Type;

export const AgentMutationReceipt = Schema.Struct({
  callerId: AgentMutationCallerId,
  toolName: AgentMutationTool,
  keyDigest: sha256Hex,
  payloadDigest: sha256Hex,
  outcome: AgentMutationReceiptState,
  threadId: GuidString,
  plannedTurnId: GuidString,
  turnId: Schema.optional(GuidString),
  mode: AgentGrantMode,
  projectId: Schema.optional(ProjectId),
  canonicalFolderRootDigest: Schema.optional(sha256Hex),
  plannedProjectId: Schema.optional(ProjectId),
  createdProjectId: Schema.optional(ProjectId),
  errorCategory: Schema.optional(AgentMcpErrorCategory),
  refusalCode: Schema.optional(AgentMutationRefusalCode),
  budgetChargedDay: Schema.optional(utcDay),
  budgetRefunded: Schema.Boolean,
  claimedAt: UtcTimestamp,
  expiresAt: UtcTimestamp,
  tombstoneExpiresAt: UtcTimestamp,
  settledAt: Schema.optional(UtcTimestamp),
});
export type AgentMutationReceipt = typeof AgentMutationReceipt.Type;

/**
 * Loopback-only commands used by local `octant agent mcp` (no grant, bridge
 * secret path). The server binds every command strictly to `local-cli` and
 * never accepts a caller-supplied caller identity.
 */
export const AgentLocalMutationReceiptCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("claim"),
    toolName: AgentMutationTool,
    keyDigest: sha256Hex,
    payloadDigest: sha256Hex,
    threadId: GuidString,
    plannedTurnId: GuidString,
    mode: AgentGrantMode,
    projectId: Schema.optional(ProjectId),
    canonicalFolderRootDigest: Schema.optional(sha256Hex),
    plannedProjectId: Schema.optional(ProjectId),
  }),
  Schema.Struct({
    kind: Schema.Literal("settle"),
    toolName: AgentMutationTool,
    keyDigest: sha256Hex,
    outcome: AgentMutationOutcome,
    threadId: GuidString,
    mode: AgentGrantMode,
    turnId: Schema.optional(GuidString),
    createdProjectId: Schema.optional(ProjectId),
    errorCategory: Schema.optional(AgentMcpErrorCategory),
    refusalCode: Schema.optional(AgentMutationRefusalCode),
    budgetRefunded: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({
    kind: Schema.Literal("resolve-pending"),
    toolName: AgentMutationTool,
    keyDigest: sha256Hex,
  }),
]);
export type AgentLocalMutationReceiptCommand = typeof AgentLocalMutationReceiptCommand.Type;

export const AgentLocalMutationReceiptResult = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("claimed"), receipt: AgentMutationReceipt }),
  Schema.Struct({ kind: Schema.Literal("existing"), receipt: AgentMutationReceipt }),
  Schema.Struct({
    kind: Schema.Literal("settled"),
    receipt: Schema.optional(AgentMutationReceipt),
  }),
  Schema.Struct({
    kind: Schema.Literal("resolved"),
    receipt: Schema.optional(AgentMutationReceipt),
  }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    category: AgentMcpErrorCategory,
    refusalCode: AgentMutationRefusalCode,
  }),
]);
export type AgentLocalMutationReceiptResult = typeof AgentLocalMutationReceiptResult.Type;

export const MAX_AGENT_GRANT_PROJECTS = 32;
export const MAX_AGENT_GRANT_MODELS = 16;
export const MAX_AGENT_GRANT_KEYS = 4;
export const MAX_AGENT_GRANTS = 32;
/** A paired device's own idle and absolute limits. */
export const AGENT_GRANT_IDLE_DAYS = 30;
export const AGENT_GRANT_MAX_DAYS = 90;
export const AGENT_TICKET_TTL_MS = 5 * 60 * 1_000;
export const AGENT_PROOF_HEADER = "x-octant-agent-proof";
export const AGENT_CONNECTION_CODE_PREFIX = "octant-agent-1.";
/**
 * A sign-in code: twelve characters in groups of four from an alphabet with
 * no look-alikes (no 0, 1, I or O), 32 symbols, so about 60 bits.
 */
export const AGENT_SIGN_IN_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const AGENT_SIGN_IN_CODE_PATTERN = /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/;
export const AGENT_SIGN_IN_CODE_TTL_MS = 5 * 60 * 1_000;
/** An OAuth sign-in lasts this long, and never past its grant's expiry. */
export const AGENT_OAUTH_TOKEN_DAYS = 30;
export const AGENT_OAUTH_SCOPE = "agent";
export const AGENT_OAUTH_TOKEN_PATTERN = /^oat_([0-9a-f]{32})_([A-Za-z0-9_-]{43})$/;

export const AgentGrantLimits = Schema.Struct({
  runningTurns: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 })),
  turnsPerDay: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000 })),
  requestsPerMinute: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 600 })),
});
export type AgentGrantLimits = typeof AgentGrantLimits.Type;

export const DEFAULT_AGENT_GRANT_LIMITS: AgentGrantLimits = {
  runningTurns: 2,
  turnsPerDay: 50,
  requestsPerMinute: 60,
};

const unique = <A>(values: ReadonlyArray<A>) => new Set(values).size === values.length;

/** What one agent may do. Every field narrows; none widens a paired device. */
export const AgentGrantScope = Schema.Struct({
  projects: Schema.Array(ProjectId).check(
    Schema.isMaxLength(MAX_AGENT_GRANT_PROJECTS),
    Schema.makeFilter(unique, { message: "Projects must be listed once each." }),
  ),
  modes: Schema.Array(AgentGrantMode).check(
    Schema.isMinLength(1),
    Schema.makeFilter(unique, { message: "Modes must be listed once each." }),
  ),
  highestLevel: AgentGrantLevel,
  /** `own`: only threads this agent started; `project`: every thread in its Projects. */
  threads: Schema.Literals(["own", "project"]),
  tools: Schema.Array(AgentGrantTool).check(
    Schema.isMinLength(1),
    Schema.makeFilter(unique, { message: "Tools must be listed once each." }),
  ),
  /** Absent: any model the host offers. */
  models: Schema.optional(
    Schema.Array(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256))).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_AGENT_GRANT_MODELS),
    ),
  ),
  limits: AgentGrantLimits,
  /** Whether a bearer key may be used beside enrolled bridge keys. */
  direct: Schema.Boolean,
});
export type AgentGrantScope = typeof AgentGrantScope.Type;

export const AgentEnrolledKey = Schema.Struct({
  fingerprint,
  publicKey,
  label,
  enrolledAt: UtcTimestamp,
});
export type AgentEnrolledKey = typeof AgentEnrolledKey.Type;

export const AgentGrantState = Schema.Literals(["active", "revoked"]);
export type AgentGrantState = typeof AgentGrantState.Type;

/** The grant as the host keeps it. No key or key hash is part of it. */
export const AgentGrant = Schema.Struct({
  grantId: AgentGrantId,
  scopeId: AgentScopeId,
  name: label,
  scope: AgentGrantScope,
  state: AgentGrantState,
  /** Raised by every change that voids credentials or sessions. */
  generation: PositiveInt,
  keys: Schema.Array(AgentEnrolledKey).check(Schema.isMaxLength(MAX_AGENT_GRANT_KEYS)),
  createdAt: UtcTimestamp,
  expiresAt: UtcTimestamp,
  revokedAt: Schema.optional(UtcTimestamp),
});
export type AgentGrant = typeof AgentGrant.Type;

// ── Journal ──────────────────────────────────────────────────────────────────

export const AGENT_ACCESS_AGGREGATE = "agent-access-grant";
export const AGENT_ACCESS_EVENT_NAMES = {
  grantCreated: "agent-access.grant-created@1",
  grantChanged: "agent-access.grant-changed@1",
  keyEnrolled: "agent-access.key-enrolled@1",
  keyRemoved: "agent-access.key-removed@1",
  directKeyRotated: "agent-access.direct-key-rotated@1",
  grantRevoked: "agent-access.grant-revoked@1",
  threadStarted: "agent-access.thread-started@1",
  turnSent: "agent-access.turn-sent@1",
  oauthConnected: "agent-access.oauth-connected@1",
  oauthDisconnected: "agent-access.oauth-disconnected@1",
} as const;

export const AgentGrantCreatedV1 = Schema.Struct({
  grantId: AgentGrantId,
  scopeId: AgentScopeId,
  name: label,
  scope: AgentGrantScope,
  createdAt: UtcTimestamp,
  expiresAt: UtcTimestamp,
});
export type AgentGrantCreatedV1 = typeof AgentGrantCreatedV1.Type;

export const AgentGrantChangedV1 = Schema.Struct({
  grantId: AgentGrantId,
  name: label,
  scope: AgentGrantScope,
  generation: PositiveInt,
  changedAt: UtcTimestamp,
});
export type AgentGrantChangedV1 = typeof AgentGrantChangedV1.Type;

export const AgentKeyEnrolledV1 = Schema.Struct({
  grantId: AgentGrantId,
  key: AgentEnrolledKey,
});
export type AgentKeyEnrolledV1 = typeof AgentKeyEnrolledV1.Type;

export const AgentKeyRemovedV1 = Schema.Struct({
  grantId: AgentGrantId,
  fingerprint,
  generation: PositiveInt,
  removedAt: UtcTimestamp,
});
export type AgentKeyRemovedV1 = typeof AgentKeyRemovedV1.Type;

/** A new bearer key replaced the old; the hash lives outside the journal. */
export const AgentDirectKeyRotatedV1 = Schema.Struct({
  grantId: AgentGrantId,
  generation: PositiveInt,
  rotatedAt: UtcTimestamp,
});
export type AgentDirectKeyRotatedV1 = typeof AgentDirectKeyRotatedV1.Type;

export const AgentGrantRevokeReason = Schema.Literals(["person", "expired", "idle"]);
export type AgentGrantRevokeReason = typeof AgentGrantRevokeReason.Type;

export const AgentGrantRevokedV1 = Schema.Struct({
  grantId: AgentGrantId,
  reason: AgentGrantRevokeReason,
  generation: PositiveInt,
  revokedAt: UtcTimestamp,
});
export type AgentGrantRevokedV1 = typeof AgentGrantRevokedV1.Type;

export const AgentThreadStartedV1 = Schema.Struct({
  grantId: AgentGrantId,
  threadId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  mode: AgentGrantMode,
  projectId: Schema.optional(ProjectId),
  startedAt: UtcTimestamp,
});
export type AgentThreadStartedV1 = typeof AgentThreadStartedV1.Type;

/**
 * A prompt an outside agent sent a thread, keyed by the id its turn record
 * keeps: a checkout turn's operation id, a folderless turn's submission id, a Work
 * turn's id. The id is chosen by the sender before the send, so the host can
 * name the turn without waiting for it to exist.
 */
export const AgentTurnSentV1 = Schema.Struct({
  grantId: AgentGrantId,
  threadId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  mode: AgentGrantMode,
  turnKey: GuidString,
  sentAt: UtcTimestamp,
});
export type AgentTurnSentV1 = typeof AgentTurnSentV1.Type;

/**
 * One app's OAuth sign-in under a grant: the connection id is the public
 * half of its `oat_` token, and the secret half is never journaled.
 */
export const AgentOAuthConnectionId = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[0-9a-f]{32}$/)),
  Schema.brand("AgentOAuthConnectionId"),
);
export type AgentOAuthConnectionId = typeof AgentOAuthConnectionId.Type;

/** The name an app gives itself at registration, shown only as "calls itself …". */
export const AgentOAuthClientName = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(80),
  Schema.makeFilter((value) => !/[\p{Cc}\p{Cf}]/u.test(value)),
);

/** This computer's loopback server, or the listener's Tailscale name. */
export const AgentOAuthOriginKind = Schema.Literals(["this-computer", "tailscale"]);
export type AgentOAuthOriginKind = typeof AgentOAuthOriginKind.Type;

/** A one-time sign-in code made in Octant, or the person's paired browser at Full. */
export const AgentOAuthApproval = Schema.Literals(["sign-in-code", "paired-browser"]);
export type AgentOAuthApproval = typeof AgentOAuthApproval.Type;

/**
 * An app finished signing in. The event's actor is the person who made the
 * sign-in code or approved from a paired browser.
 */
export const AgentOAuthConnectedV1 = Schema.Struct({
  grantId: AgentGrantId,
  connectionId: AgentOAuthConnectionId,
  clientName: AgentOAuthClientName,
  /** The return address's host alone: never its path, query, or code. */
  returnHost: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255)),
  originKind: AgentOAuthOriginKind,
  approval: AgentOAuthApproval,
  connectedAt: UtcTimestamp,
});
export type AgentOAuthConnectedV1 = typeof AgentOAuthConnectedV1.Type;

export const AgentOAuthDisconnectReason = Schema.Literals([
  "signed-out",
  "revoked-by-app",
  "expired",
  "grant-ended",
]);
export type AgentOAuthDisconnectReason = typeof AgentOAuthDisconnectReason.Type;

/** A sign-in ended. The actor is the person when they signed it out. */
export const AgentOAuthDisconnectedV1 = Schema.Struct({
  grantId: AgentGrantId,
  connectionId: AgentOAuthConnectionId,
  reason: AgentOAuthDisconnectReason,
  disconnectedAt: UtcTimestamp,
});
export type AgentOAuthDisconnectedV1 = typeof AgentOAuthDisconnectedV1.Type;

// ── Enrollment ───────────────────────────────────────────────────────────────

/** What the connection code carries, base64url JSON after its prefix. */
export const AgentConnectionCode = Schema.Struct({
  origin: Schema.String.check(
    Schema.makeFilter((value) => {
      try {
        const parsed = new URL(value);
        return parsed.protocol === "https:" && parsed.username === "" && parsed.password === "";
      } catch {
        return false;
      }
    }),
  ),
  hostId: GuidString,
  grantId: AgentGrantId,
  ticketId: AgentTicketId,
  ticketProof: base64Url,
  /**
   * `sha256-<base64url SPKI hash>`, the self-made listener certificate's pin.
   * Absent when the person serves their own certificate (a Tailscale one, for
   * example); the bridge then checks it against the system's authorities.
   */
  pin: Schema.optional(Schema.String.check(Schema.isPattern(/^sha256-[A-Za-z0-9_-]{43}$/))),
});
export type AgentConnectionCode = typeof AgentConnectionCode.Type;

export const AgentClaimRequest = Schema.Struct({
  ticketId: AgentTicketId,
  ticketProof: base64Url,
  publicKey,
  fingerprint,
  label,
});
export type AgentClaimRequest = typeof AgentClaimRequest.Type;

/** What the agent's machine keeps after joining; written owner-only. */
export const AgentConnectionFile = Schema.Struct({
  version: Schema.Literal(1),
  origin: AgentConnectionCode.fields.origin,
  hostId: GuidString,
  grantId: AgentGrantId,
  pin: AgentConnectionCode.fields.pin,
  fingerprint,
  publicKey,
  privateKey: Schema.String.check(Schema.makeFilter((value) => value.includes("PRIVATE KEY"))),
});
export type AgentConnectionFile = typeof AgentConnectionFile.Type;

// ── Administration (local window or loopback CLI only) ──────────────────────

export const AgentGrantDraft = Schema.Struct({
  name: label,
  scope: AgentGrantScope,
  /** Days until the grant ends, at most the absolute limit. */
  days: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: AGENT_GRANT_MAX_DAYS })),
});
export type AgentGrantDraft = typeof AgentGrantDraft.Type;

export const AgentAccessCommand = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("create"), draft: AgentGrantDraft }),
  Schema.Struct({
    kind: Schema.Literal("change"),
    grantId: AgentGrantId,
    expectedGeneration: PositiveInt,
    name: label,
    scope: AgentGrantScope,
  }),
  Schema.Struct({
    kind: Schema.Literal("revoke"),
    grantId: AgentGrantId,
    stopRunningTurns: Schema.Boolean,
  }),
  Schema.Struct({ kind: Schema.Literal("issue-ticket"), grantId: AgentGrantId }),
  Schema.Struct({
    kind: Schema.Literal("confirm-key"),
    grantId: AgentGrantId,
    fingerprint,
  }),
  Schema.Struct({
    kind: Schema.Literal("remove-key"),
    grantId: AgentGrantId,
    fingerprint,
  }),
  Schema.Struct({ kind: Schema.Literal("rotate-direct-key"), grantId: AgentGrantId }),
  /** A one-time code an app's sign-in page takes for this grant. */
  Schema.Struct({ kind: Schema.Literal("issue-sign-in-code"), grantId: AgentGrantId }),
  Schema.Struct({
    kind: Schema.Literal("sign-out-app"),
    grantId: AgentGrantId,
    connectionId: AgentOAuthConnectionId,
  }),
]);
export type AgentAccessCommand = typeof AgentAccessCommand.Type;

/** A claimed key the person has not confirmed yet. Held in host memory only. */
export const AgentPendingClaim = Schema.Struct({
  grantId: AgentGrantId,
  fingerprint,
  label,
  claimedAt: UtcTimestamp,
});
export type AgentPendingClaim = typeof AgentPendingClaim.Type;

/** An app signed in to a grant with OAuth, as Agent access lists it. */
export const AgentOAuthSignIn = Schema.Struct({
  connectionId: AgentOAuthConnectionId,
  clientName: AgentOAuthClientName,
  returnHost: AgentOAuthConnectedV1.fields.returnHost,
  originKind: AgentOAuthOriginKind,
  signedInAt: UtcTimestamp,
  expiresAt: UtcTimestamp,
  lastUsedAt: Schema.optional(UtcTimestamp),
  lastSourceClass: Schema.optional(Schema.Literals(["loopback", "lan-private", "tailscale"])),
});
export type AgentOAuthSignIn = typeof AgentOAuthSignIn.Type;

export const AgentGrantView = Schema.Struct({
  grant: AgentGrant,
  pendingClaims: Schema.Array(AgentPendingClaim),
  directKey: Schema.Boolean,
  lastUsedAt: Schema.optional(UtcTimestamp),
  lastSourceClass: Schema.optional(Schema.Literals(["loopback", "lan-private", "tailscale"])),
  threadsStarted: NonNegativeInt,
  turnsToday: NonNegativeInt,
  /** Absent from a host that predates OAuth sign-in. */
  signIns: Schema.optional(Schema.Array(AgentOAuthSignIn)),
});
export type AgentGrantView = typeof AgentGrantView.Type;

export const AgentAccessResult = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("grants"), grants: Schema.Array(AgentGrantView) }),
  Schema.Struct({ kind: Schema.Literal("grant"), grant: AgentGrantView }),
  Schema.Struct({
    kind: Schema.Literal("ticket"),
    connectionCode: Schema.String.check(Schema.isStartingWith(AGENT_CONNECTION_CODE_PREFIX)),
    expiresAt: UtcTimestamp,
  }),
  Schema.Struct({
    kind: Schema.Literal("direct-key"),
    /** Shown once; the host keeps only a salted hash. */
    key: Schema.String.check(Schema.isPattern(/^oak_[0-9a-f]{32}_[A-Za-z0-9_-]{43}$/)),
    endpoint: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("sign-in-code"),
    grantId: AgentGrantId,
    /** Shown once; the host keeps only its hash until it is used or expires. */
    code: Schema.String.check(Schema.isPattern(AGENT_SIGN_IN_CODE_PATTERN)),
    expiresAt: UtcTimestamp,
  }),
  Schema.Struct({ kind: Schema.Literal("done") }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    reason: Schema.Literals([
      "not-found",
      "stale",
      "invalid",
      "listener-off",
      "too-many",
      "not-pending",
      "revoked",
    ]),
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
]);
export type AgentAccessResult = typeof AgentAccessResult.Type;

/**
 * Product routes a local window and a paired device both reach: the grant list,
 * revoking one, and which threads each agent started, for "Started by" labels.
 * Administration beyond revoking stays on the window-only desktop routes.
 */
export const AGENT_GRANT_ROUTES = {
  grants: "/api/agent-grants",
  revoke: "/api/agent-grants/revoke",
  threads: "/api/agent-grants/threads",
  /**
   * Every grant command (make, change, revoke, connection codes, keys) from a
   * device the host's own person paired; a local window sends them through
   * the desktop bridge instead.
   */
  commands: "/api/agent-grants/commands",
  /**
   * A pending OAuth sign-in, answered from a paired browser: any device the
   * host's own person paired reads it and may deny it; only one at Full
   * approves it for a grant.
   */
  signInRead: "/api/agent-grants/sign-in-requests/read",
  signInDeny: "/api/agent-grants/sign-in-requests/deny",
  signInApprove: "/api/agent-grants/sign-in-requests/approve",
} as const;

/**
 * OAuth 2.1 sign-in for the agent endpoint. Every path is relative to the
 * address the request came in on; only the loopback server and the
 * listener's Tailscale name answer them.
 */
export const AGENT_OAUTH_ROUTES = {
  protectedResource: "/.well-known/oauth-protected-resource/api/agent-access/mcp",
  protectedResourceRoot: "/.well-known/oauth-protected-resource",
  authorizationServer: "/.well-known/oauth-authorization-server",
  register: "/oauth/agent-access/register",
  authorize: "/oauth/agent-access/authorize",
  token: "/oauth/agent-access/token",
  revoke: "/oauth/agent-access/revoke",
} as const;

/**
 * The query parameter on the web app's root address that opens its approval
 * screen for a sign-in, carrying only the request id, never the page's
 * secret. The link stays at the root because the packaged web app loads its
 * scripts relative to the page: from a deeper path they are not found, and
 * the screen never opens.
 */
export const AGENT_OAUTH_WEB_APPROVAL_PARAM = "appSignIn";

export const AgentOAuthRequestId = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[A-Za-z0-9_-]{22}$/)),
  Schema.brand("AgentOAuthRequestId"),
);
export type AgentOAuthRequestId = typeof AgentOAuthRequestId.Type;

export const AgentOAuthSignInRequestRef = Schema.Struct({ requestId: AgentOAuthRequestId });
export type AgentOAuthSignInRequestRef = typeof AgentOAuthSignInRequestRef.Type;

export const AgentOAuthSignInApproveRequest = Schema.Struct({
  requestId: AgentOAuthRequestId,
  grantId: AgentGrantId,
});
export type AgentOAuthSignInApproveRequest = typeof AgentOAuthSignInApproveRequest.Type;

/** What a paired browser is shown before it approves or denies a sign-in. */
export const AgentOAuthSignInRequestView = Schema.Struct({
  requestId: AgentOAuthRequestId,
  clientName: AgentOAuthClientName,
  returnAddress: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(2_048)),
  /** False for an `https` return address, which the screen marks clearly. */
  returnsToThisComputer: Schema.Boolean,
  origin: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  originKind: AgentOAuthOriginKind,
  expiresAt: UtcTimestamp,
});
export type AgentOAuthSignInRequestView = typeof AgentOAuthSignInRequestView.Type;

export const AgentOAuthSignInAnswer = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("request"), request: AgentOAuthSignInRequestView }),
  /** The browser follows this to finish (or end) the sign-in in the app. */
  Schema.Struct({
    kind: Schema.Literal("redirect"),
    url: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(4_096)),
  }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    reason: Schema.Literals(["not-found", "revoked", "listener-off", "invalid"]),
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
]);
export type AgentOAuthSignInAnswer = typeof AgentOAuthSignInAnswer.Type;

export const AgentGrantRevokeRequest = Schema.Struct({
  grantId: AgentGrantId,
  stopRunningTurns: Schema.Boolean,
});
export type AgentGrantRevokeRequest = typeof AgentGrantRevokeRequest.Type;

/**
 * A thread an outside agent started, with the name its grant had when read.
 * A thread an agent on another of the person's hub computers started holds no
 * grant here: it has no `grantId` or `mode`, and its name says which computer.
 */
export const AgentThreadAttribution = Schema.Struct({
  threadId: NonEmptyTrimmedString,
  grantId: Schema.optional(AgentGrantId),
  agentName: label,
  mode: Schema.optional(AgentGrantMode),
});
export type AgentThreadAttribution = typeof AgentThreadAttribution.Type;

/** A turn an outside agent sent, by the id the thread's turn record keeps. */
export const AgentTurnAttribution = Schema.Struct({
  threadId: NonEmptyTrimmedString,
  turnKey: GuidString,
  agentName: label,
});
export type AgentTurnAttribution = typeof AgentTurnAttribution.Type;

/** The newest turns outside agents sent, at most this many in one read. */
export const MAX_AGENT_TURN_ATTRIBUTIONS = 2_000;

export const AgentThreadAttributions = Schema.Struct({
  threads: Schema.Array(AgentThreadAttribution),
  /** Absent from a host that predates per-turn attribution. */
  turns: Schema.optional(
    Schema.Array(AgentTurnAttribution).check(Schema.isMaxLength(MAX_AGENT_TURN_ATTRIBUTIONS)),
  ),
});
export type AgentThreadAttributions = typeof AgentThreadAttributions.Type;

export const decodeAgentGrant = Schema.decodeUnknownSync(AgentGrant, STRICT_DECODE_OPTIONS);
export const decodeAgentGrantScope = Schema.decodeUnknownSync(
  AgentGrantScope,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentAccessCommand = Schema.decodeUnknownSync(
  AgentAccessCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentAccessResult = Schema.decodeUnknownSync(
  AgentAccessResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentConnectionCode = Schema.decodeUnknownSync(
  AgentConnectionCode,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentClaimRequest = Schema.decodeUnknownSync(
  AgentClaimRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentConnectionFile = Schema.decodeUnknownSync(
  AgentConnectionFile,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentGrantRevokeRequest = Schema.decodeUnknownSync(
  AgentGrantRevokeRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentOAuthSignInRequestRef = Schema.decodeUnknownSync(
  AgentOAuthSignInRequestRef,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentOAuthSignInApproveRequest = Schema.decodeUnknownSync(
  AgentOAuthSignInApproveRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentOAuthSignInAnswer = Schema.decodeUnknownSync(
  AgentOAuthSignInAnswer,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentThreadAttributions = Schema.decodeUnknownSync(
  AgentThreadAttributions,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentIdempotencyKey = Schema.decodeUnknownSync(
  AgentIdempotencyKey,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentMutationCallerId = Schema.decodeUnknownSync(
  AgentMutationCallerId,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentMutationClaimedV1 = Schema.decodeUnknownSync(
  AgentMutationClaimedV1,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentMutationSettledV1 = Schema.decodeUnknownSync(
  AgentMutationSettledV1,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentMutationReceipt = Schema.decodeUnknownSync(
  AgentMutationReceipt,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentLocalMutationReceiptCommand = Schema.decodeUnknownSync(
  AgentLocalMutationReceiptCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentLocalMutationReceiptResult = Schema.decodeUnknownSync(
  AgentLocalMutationReceiptResult,
  STRICT_DECODE_OPTIONS,
);

/** The bearer key's grant id is the grant UUID without dashes. */
export function bearerGrantToken(grantId: string): string {
  return grantId.replaceAll("-", "");
}

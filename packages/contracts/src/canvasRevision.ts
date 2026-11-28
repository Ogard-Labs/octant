import { Schema } from "effect";
import { AgentRunAuthority } from "./agentRun";
import {
  CanvasActor,
  CanvasBlockId,
  CanvasDesignFrameId,
  CanvasId,
  CanvasSchemaVersion,
  CanvasVersionCheckpoint,
  CanvasVersionId,
} from "./canvas";
import {
  CANVAS_CREATE_PROMPT_MAX_CHARS,
  CanvasCardSchemaVersion,
  CanvasOriginThreadId,
  CanvasWorkspaceScope,
} from "./canvasCards";
import { UtcTimestamp } from "./events";
import { HostId } from "./host";
import { OctantMode } from "./modes";
import { ProviderInstanceId, ProviderModelId } from "./providers";

const strict = { parseOptions: { onExcessProperty: "error" as const } };
const brandedUuid = <B extends string>(brand: B) => Schema.UUID.pipe(Schema.brand(brand));
const boundedNonEmptyText = (maxLength: number) =>
  Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(maxLength));
const boundedText = (maxLength: number) => Schema.String.pipe(Schema.maxLength(maxLength));

export const CANVAS_REVISION_PROMPT_MAX_CHARS = CANVAS_CREATE_PROMPT_MAX_CHARS;
export const CANVAS_MAX_VERSION_HISTORY = 128;

export const CanvasReviseRequestId = brandedUuid("CanvasReviseRequestId");
export type CanvasReviseRequestId = typeof CanvasReviseRequestId.Type;
export const CanvasReviseReceiptId = brandedUuid("CanvasReviseReceiptId");
export type CanvasReviseReceiptId = typeof CanvasReviseReceiptId.Type;

function modeMatchesWorkspace(
  mode: OctantMode,
  workspaceKind: "chat-virtual" | "work-root" | "code-worktree",
): boolean {
  if (mode === "chat") return workspaceKind === "chat-virtual";
  if (mode === "work") return workspaceKind === "work-root";
  return workspaceKind === "code-worktree";
}

export const CanvasReviseDenialCode = Schema.Literal(
  "mode-mismatch",
  "origin-thread-mismatch",
  "scope-mismatch",
  "chat-implicit-authority",
  "work-implicit-authority",
  "code-worktree-unverified",
  "authority-widening",
  "invalid-prompt",
  "malformed-request",
  "stale-version",
  "unauthorized",
  "unavailable",
);
export type CanvasReviseDenialCode = typeof CanvasReviseDenialCode.Type;

export const CanvasReviseRequest = Schema.Struct({
  schemaVersion: CanvasCardSchemaVersion,
  kind: Schema.Literal("canvas-revise"),
  requestId: CanvasReviseRequestId,
  canvasId: CanvasId,
  expectedSequence: Schema.Int.pipe(Schema.positive()),
  prompt: boundedNonEmptyText(CANVAS_REVISION_PROMPT_MAX_CHARS),
  hostId: HostId,
  mode: OctantMode,
  workspace: CanvasWorkspaceScope,
  originThreadId: CanvasOriginThreadId,
  actor: CanvasActor,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId.pipe(Schema.maxLength(200)),
  requestedAuthority: AgentRunAuthority,
})
  .annotations(strict)
  .pipe(Schema.filter((request) => modeMatchesWorkspace(request.mode, request.workspace.kind)));
export type CanvasReviseRequest = typeof CanvasReviseRequest.Type;

export const CanvasReviseOutcome = Schema.Literal("ready", "limited", "failed");
export type CanvasReviseOutcome = typeof CanvasReviseOutcome.Type;

export const CanvasReviseReceipt = Schema.Struct({
  schemaVersion: CanvasCardSchemaVersion,
  kind: Schema.Literal("canvas-revise-receipt"),
  receiptId: CanvasReviseReceiptId,
  requestId: CanvasReviseRequestId,
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  sequence: Schema.Int.pipe(Schema.positive()),
  outcome: CanvasReviseOutcome,
  createdAt: UtcTimestamp,
  recoveryReason: Schema.optional(boundedText(1_024)),
}).annotations(strict);
export type CanvasReviseReceipt = typeof CanvasReviseReceipt.Type;

export const CanvasReviseResult = Schema.Union(
  Schema.Struct({ kind: Schema.Literal("accepted"), receipt: CanvasReviseReceipt }).annotations(
    strict,
  ),
  Schema.Struct({
    kind: Schema.Literal("denied"),
    denialCode: CanvasReviseDenialCode,
    message: boundedNonEmptyText(1_024),
  }).annotations(strict),
);
export type CanvasReviseResult = typeof CanvasReviseResult.Type;

/**
 * Opaque version-history row. Carries identity, provenance metadata, and a
 * bounded prompt summary — never definition bodies, source manifests, or secrets.
 */
export const CanvasVersionHistoryEntry = Schema.Struct({
  versionId: CanvasVersionId,
  sequence: Schema.Int.pipe(Schema.positive()),
  schemaVersion: CanvasSchemaVersion,
  title: boundedNonEmptyText(256),
  createdAt: UtcTimestamp,
  createdBy: CanvasActor,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId.pipe(Schema.maxLength(200)),
  promptSummary: Schema.optional(boundedText(512)),
  checkpoint: Schema.optional(CanvasVersionCheckpoint),
}).annotations(strict);
export type CanvasVersionHistoryEntry = typeof CanvasVersionHistoryEntry.Type;

export const CanvasVersionHistory = Schema.Struct({
  canvasId: CanvasId,
  currentVersionId: CanvasVersionId,
  entries: Schema.Array(CanvasVersionHistoryEntry).pipe(
    Schema.maxItems(CANVAS_MAX_VERSION_HISTORY),
  ),
  totalVersionCount: Schema.optional(Schema.Int.pipe(Schema.positive())),
  truncated: Schema.optional(Schema.Boolean),
}).annotations(strict);
export type CanvasVersionHistory = typeof CanvasVersionHistory.Type;

// ── Version & agent-turn restore points ──────────────────────────────────────

const BoundedToken = Schema.NonEmptyTrimmedString.pipe(
  Schema.maxLength(128),
  Schema.pattern(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
);

export const CanvasRestoreScope = Schema.Union(
  Schema.Struct({ kind: Schema.Literal("whole-version") }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("agent-turn"),
    turnId: BoundedToken,
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("blocks"),
    blockIds: Schema.Array(CanvasBlockId).pipe(Schema.minItems(1), Schema.maxItems(128)),
    frameIds: Schema.optional(
      Schema.Array(
        Schema.Struct({
          blockId: CanvasBlockId,
          frameId: CanvasDesignFrameId,
        }).annotations(strict),
      ).pipe(Schema.maxItems(128)),
    ),
  }).annotations(strict),
);
export type CanvasRestoreScope = typeof CanvasRestoreScope.Type;

export const CanvasRestoreConflict = Schema.Struct({
  blockId: CanvasBlockId,
  frameId: Schema.optional(CanvasDesignFrameId),
  modifiedAtSequence: Schema.Int.pipe(Schema.positive()),
  modifiedBy: Schema.Literal("manual-edit", "agent-turn", "restore-point", "unknown"),
  reason: boundedNonEmptyText(512),
}).annotations(strict);
export type CanvasRestoreConflict = typeof CanvasRestoreConflict.Type;

export const CanvasVersionRestoreDenialCode = Schema.Literal(
  "malformed-request",
  "stale-version",
  "unauthorized",
  "unavailable",
  "unknown-version",
  "restore-conflicts",
  "invalid-restore-result",
);
export type CanvasVersionRestoreDenialCode = typeof CanvasVersionRestoreDenialCode.Type;

export const CanvasVersionRestoreCommand = Schema.Struct({
  kind: Schema.Literal("canvas-version-restore"),
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  targetVersionId: CanvasVersionId,
  scope: CanvasRestoreScope,
  expectedSequence: Schema.Int.pipe(Schema.positive()),
  acknowledgeConflicts: Schema.Boolean,
  actor: CanvasActor,
  issuedAt: UtcTimestamp,
}).annotations(strict);
export type CanvasVersionRestoreCommand = typeof CanvasVersionRestoreCommand.Type;

export const CanvasVersionRestoreResult = Schema.Union(
  Schema.Struct({
    kind: Schema.Literal("accepted"),
    canvasId: CanvasId,
    versionId: CanvasVersionId,
    sequence: Schema.Int.pipe(Schema.positive()),
    restoredFromVersionId: CanvasVersionId,
    restoredFromSequence: Schema.Int.pipe(Schema.positive()),
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("denied"),
    denialCode: CanvasVersionRestoreDenialCode,
    message: boundedNonEmptyText(1_024),
    conflicts: Schema.optional(Schema.Array(CanvasRestoreConflict).pipe(Schema.maxItems(128))),
  }).annotations(strict),
);
export type CanvasVersionRestoreResult = typeof CanvasVersionRestoreResult.Type;

export const CanvasHistoryOutcome = Schema.Union(
  Schema.Struct({ kind: Schema.Literal("ready"), history: CanvasVersionHistory }).annotations(
    strict,
  ),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    canvasId: CanvasId,
    reason: boundedNonEmptyText(1_024),
  }).annotations(strict),
  Schema.Struct({ kind: Schema.Literal("unauthorized"), canvasId: CanvasId }).annotations(strict),
);
export type CanvasHistoryOutcome = typeof CanvasHistoryOutcome.Type;

export const decodeCanvasReviseRequestId = Schema.decodeUnknownSync(CanvasReviseRequestId);
export const decodeCanvasReviseReceiptId = Schema.decodeUnknownSync(CanvasReviseReceiptId);
export const decodeCanvasReviseDenialCode = Schema.decodeUnknownSync(CanvasReviseDenialCode);
export const decodeCanvasReviseRequest = Schema.decodeUnknownSync(CanvasReviseRequest);
export const decodeCanvasReviseReceipt = Schema.decodeUnknownSync(CanvasReviseReceipt);
export const decodeCanvasReviseResult = Schema.decodeUnknownSync(CanvasReviseResult);
export const decodeCanvasVersionHistoryEntry = Schema.decodeUnknownSync(CanvasVersionHistoryEntry);
export const decodeCanvasVersionHistory = Schema.decodeUnknownSync(CanvasVersionHistory);
export const decodeCanvasHistoryOutcome = Schema.decodeUnknownSync(CanvasHistoryOutcome);
export const decodeCanvasRestoreScope = Schema.decodeUnknownSync(CanvasRestoreScope);
export const decodeCanvasVersionRestoreCommand = Schema.decodeUnknownSync(
  CanvasVersionRestoreCommand,
);
export const decodeCanvasVersionRestoreResult = Schema.decodeUnknownSync(
  CanvasVersionRestoreResult,
);

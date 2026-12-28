import { THREAD_ROUTE } from "./threadProtocol";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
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
import { CanvasReviseSuggested } from "./canvasSuggestion";
import { UtcTimestamp } from "./events";
import { HostId } from "./host";
import { ThreadRoute } from "./threadRoute";
import { ProviderInstanceId, ProviderModelId } from "./providers";

const strict = { parseOptions: { onExcessProperty: "error" as const } };
const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  GuidString.pipe(Schema.brand<B>(brand));
const boundedNonEmptyText = (maxLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));
const boundedText = (maxLength: number) => Schema.String.check(Schema.isMaxLength(maxLength));

export const CANVAS_REVISION_PROMPT_MAX_CHARS = CANVAS_CREATE_PROMPT_MAX_CHARS;
export const CANVAS_MAX_VERSION_HISTORY = 128;

export const CanvasReviseRequestId = brandedUuid("CanvasReviseRequestId");
export type CanvasReviseRequestId = typeof CanvasReviseRequestId.Type;
export const CanvasReviseReceiptId = brandedUuid("CanvasReviseReceiptId");
export type CanvasReviseReceiptId = typeof CanvasReviseReceiptId.Type;

function modeMatchesWorkspace(
  mode: ThreadRoute,
  workspaceKind: "chat-virtual" | "work-root" | "code-worktree",
): boolean {
  if (mode === THREAD_ROUTE.text) return workspaceKind === "chat-virtual";
  if (mode === THREAD_ROUTE.folder) return workspaceKind === "work-root";
  return workspaceKind === "code-worktree";
}

export const CanvasReviseDenialCode = Schema.Literals([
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
]);
export type CanvasReviseDenialCode = typeof CanvasReviseDenialCode.Type;

const BoundedToken = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(128),
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
);

export const CanvasReviseRequest = Schema.Struct({
  schemaVersion: CanvasCardSchemaVersion,
  kind: Schema.Literal("canvas-revise"),
  requestId: CanvasReviseRequestId,
  canvasId: CanvasId,
  expectedSequence: Schema.Int.check(Schema.isGreaterThan(0)),
  prompt: boundedNonEmptyText(CANVAS_REVISION_PROMPT_MAX_CHARS),
  hostId: HostId,
  mode: ThreadRoute,
  workspace: CanvasWorkspaceScope,
  originThreadId: CanvasOriginThreadId,
  actor: CanvasActor,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId.check(Schema.isMaxLength(200)),
  requestedAuthority: AgentRunAuthority,
  /** Stable identifier grouping multiple revisions written during one agent turn. */
  turnId: Schema.optional(BoundedToken),
})

  .check(
    Schema.makeFilter((request) => modeMatchesWorkspace(request.mode, request.workspace.kind)),
  );
export type CanvasReviseRequest = typeof CanvasReviseRequest.Type;

export const CanvasReviseOutcome = Schema.Literals(["ready", "limited", "failed"]);
export type CanvasReviseOutcome = typeof CanvasReviseOutcome.Type;

export const CanvasReviseReceipt = Schema.Struct({
  schemaVersion: CanvasCardSchemaVersion,
  kind: Schema.Literal("canvas-revise-receipt"),
  receiptId: CanvasReviseReceiptId,
  requestId: CanvasReviseRequestId,
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  sequence: Schema.Int.check(Schema.isGreaterThan(0)),
  outcome: CanvasReviseOutcome,
  createdAt: UtcTimestamp,
  recoveryReason: Schema.optional(boundedText(1_024)),
});
export type CanvasReviseReceipt = typeof CanvasReviseReceipt.Type;

export const CanvasReviseResult = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("accepted"), receipt: CanvasReviseReceipt }),
  // The Canvas has its agent suggest: the revision is held for the person,
  // and the Canvas is unchanged.
  Schema.Struct({ kind: Schema.Literal("suggested"), suggestion: CanvasReviseSuggested }),
  Schema.Struct({
    kind: Schema.Literal("denied"),
    denialCode: CanvasReviseDenialCode,
    message: boundedNonEmptyText(1_024),
  }),
]);
export type CanvasReviseResult = typeof CanvasReviseResult.Type;

/**
 * Opaque version-history row. Carries identity, provenance metadata, and a
 * bounded prompt summary — never definition bodies, source manifests, or secrets.
 */
export const CanvasVersionHistoryEntry = Schema.Struct({
  versionId: CanvasVersionId,
  sequence: Schema.Int.check(Schema.isGreaterThan(0)),
  schemaVersion: CanvasSchemaVersion,
  title: boundedNonEmptyText(256),
  createdAt: UtcTimestamp,
  createdBy: CanvasActor,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId.check(Schema.isMaxLength(200)),
  promptSummary: Schema.optional(boundedText(512)),
  checkpoint: Schema.optional(CanvasVersionCheckpoint),
});
export type CanvasVersionHistoryEntry = typeof CanvasVersionHistoryEntry.Type;

export const CanvasVersionHistory = Schema.Struct({
  canvasId: CanvasId,
  currentVersionId: CanvasVersionId,
  entries: Schema.Array(CanvasVersionHistoryEntry).check(
    Schema.isMaxLength(CANVAS_MAX_VERSION_HISTORY),
  ),
  totalVersionCount: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  truncated: Schema.optional(Schema.Boolean),
});
export type CanvasVersionHistory = typeof CanvasVersionHistory.Type;

// ── Version & agent-turn restore points ──────────────────────────────────────

export const CanvasRestoreScope = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("whole-version") }),
  Schema.Struct({
    kind: Schema.Literal("agent-turn"),
    turnId: BoundedToken,
  }),
  Schema.Struct({
    kind: Schema.Literal("blocks"),
    blockIds: Schema.Array(CanvasBlockId).check(Schema.isMinLength(1), Schema.isMaxLength(128)),
    frameIds: Schema.optional(
      Schema.Array(
        Schema.Struct({
          blockId: CanvasBlockId,
          frameId: CanvasDesignFrameId,
        }),
      ).check(Schema.isMaxLength(128)),
    ),
  }),
]);
export type CanvasRestoreScope = typeof CanvasRestoreScope.Type;

export const CanvasRestoreConflict = Schema.Struct({
  blockId: CanvasBlockId,
  frameId: Schema.optional(CanvasDesignFrameId),
  modifiedAtSequence: Schema.Int.check(Schema.isGreaterThan(0)),
  modifiedBy: Schema.Literals(["manual-edit", "agent-turn", "restore-point", "unknown"]),
  reason: boundedNonEmptyText(512),
});
export type CanvasRestoreConflict = typeof CanvasRestoreConflict.Type;

export const CanvasVersionRestoreDenialCode = Schema.Literals([
  "malformed-request",
  "stale-version",
  "unauthorized",
  "unavailable",
  "unknown-version",
  "restore-conflicts",
  "invalid-restore-result",
]);
export type CanvasVersionRestoreDenialCode = typeof CanvasVersionRestoreDenialCode.Type;

export const CanvasVersionRestoreCommand = Schema.Struct({
  kind: Schema.Literal("canvas-version-restore"),
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  targetVersionId: CanvasVersionId,
  scope: CanvasRestoreScope,
  expectedSequence: Schema.Int.check(Schema.isGreaterThan(0)),
  acknowledgeConflicts: Schema.Boolean,
  actor: CanvasActor,
  issuedAt: UtcTimestamp,
});
export type CanvasVersionRestoreCommand = typeof CanvasVersionRestoreCommand.Type;

export const CanvasVersionRestoreResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("accepted"),
    canvasId: CanvasId,
    versionId: CanvasVersionId,
    sequence: Schema.Int.check(Schema.isGreaterThan(0)),
    restoredFromVersionId: CanvasVersionId,
    restoredFromSequence: Schema.Int.check(Schema.isGreaterThan(0)),
  }),
  Schema.Struct({
    kind: Schema.Literal("denied"),
    denialCode: CanvasVersionRestoreDenialCode,
    message: boundedNonEmptyText(1_024),
    conflicts: Schema.optional(Schema.Array(CanvasRestoreConflict).check(Schema.isMaxLength(128))),
  }),
]);
export type CanvasVersionRestoreResult = typeof CanvasVersionRestoreResult.Type;

export const CanvasHistoryOutcome = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("ready"), history: CanvasVersionHistory }),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    canvasId: CanvasId,
    reason: boundedNonEmptyText(1_024),
  }),
  Schema.Struct({ kind: Schema.Literal("unauthorized"), canvasId: CanvasId }),
]);
export type CanvasHistoryOutcome = typeof CanvasHistoryOutcome.Type;

export const decodeCanvasReviseRequestId = Schema.decodeUnknownSync(
  CanvasReviseRequestId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasReviseReceiptId = Schema.decodeUnknownSync(
  CanvasReviseReceiptId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasReviseDenialCode = Schema.decodeUnknownSync(
  CanvasReviseDenialCode,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasReviseRequest = Schema.decodeUnknownSync(
  CanvasReviseRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasReviseReceipt = Schema.decodeUnknownSync(
  CanvasReviseReceipt,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasReviseResult = Schema.decodeUnknownSync(
  CanvasReviseResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasVersionHistoryEntry = Schema.decodeUnknownSync(
  CanvasVersionHistoryEntry,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasVersionHistory = Schema.decodeUnknownSync(
  CanvasVersionHistory,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasHistoryOutcome = Schema.decodeUnknownSync(
  CanvasHistoryOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasRestoreScope = Schema.decodeUnknownSync(
  CanvasRestoreScope,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasVersionRestoreCommand = Schema.decodeUnknownSync(
  CanvasVersionRestoreCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasVersionRestoreResult = Schema.decodeUnknownSync(
  CanvasVersionRestoreResult,
  STRICT_DECODE_OPTIONS,
);

import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { Schema } from "effect";
import {
  CanvasActor,
  CanvasBlockId,
  CanvasId,
  CanvasSchemaVersion,
  CanvasVersionId,
} from "./canvasIdentity";
import {
  CANVAS_MAX_DIRECTIONS,
  CanvasBlock,
  CanvasDirection,
  CanvasDocumentSetup,
  CanvasPlanTaskId,
  CanvasPlanTaskStatus,
} from "./canvas";
import { UtcTimestamp } from "./events";

/**
 * Board commands that carry Canvas blocks or plan values: a plan task's
 * status, a document's direct revision and one block edit.
 *
 * These live apart from `canvasBoard.ts` because they reach the block catalog
 * in `canvas.ts`, while the comment schemas there load with the window: a
 * replica entry carries comment changes. The bundler keeps a module whole, so
 * one module holding both would load every Canvas block schema at start-up.
 * `canvasBoard.ts` re-exports everything here, so existing importers are
 * unaffected.
 */

const boundedNonEmptyText = (maxLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));

// ── Plan task revision ───────────────────────────────────────────────────────

export const CanvasPlanTaskReviseCommand = Schema.Struct({
  kind: Schema.Literal("canvas-plan-task-revise"),
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  blockId: CanvasBlockId,
  taskId: CanvasPlanTaskId,
  status: CanvasPlanTaskStatus,
  actor: CanvasActor,
  expectedSequence: Schema.Int.check(Schema.isGreaterThan(0)),
  schemaVersion: CanvasSchemaVersion,
  issuedAt: UtcTimestamp,
});
export type CanvasPlanTaskReviseCommand = typeof CanvasPlanTaskReviseCommand.Type;

// ── Document & structured block direct revision ──────────────────────────────

export const CanvasDocumentReviseCommand = Schema.Struct({
  kind: Schema.Literal("canvas-document-revise"),
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  title: Schema.optional(boundedNonEmptyText(256)),
  blocks: Schema.Array(CanvasBlock).check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  directions: Schema.optional(
    Schema.Array(CanvasDirection).check(Schema.isMaxLength(CANVAS_MAX_DIRECTIONS)),
  ),
  /**
   * The document's header and page setup as the person left them. Absent keeps
   * the current setup, so a client that edits only blocks (the phone) never
   * clears it; an empty setup takes it away.
   */
  document: Schema.optional(CanvasDocumentSetup),
  actor: CanvasActor,
  expectedSequence: Schema.Int.check(Schema.isGreaterThan(0)),
  schemaVersion: CanvasSchemaVersion,
  issuedAt: UtcTimestamp,
});
export type CanvasDocumentReviseCommand = typeof CanvasDocumentReviseCommand.Type;

export const CanvasBlockEdit = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("replace"),
    blockId: CanvasBlockId,
    block: CanvasBlock,
  }),
  Schema.Struct({
    op: Schema.Literal("insert-after"),
    afterBlockId: Schema.optional(CanvasBlockId),
    block: CanvasBlock,
  }),
  Schema.Struct({
    op: Schema.Literal("delete"),
    blockId: CanvasBlockId,
  }),
  Schema.Struct({
    op: Schema.Literal("move"),
    blockId: CanvasBlockId,
    afterBlockId: Schema.optional(CanvasBlockId),
  }),
]);
export type CanvasBlockEdit = typeof CanvasBlockEdit.Type;

// ── Decoders ─────────────────────────────────────────────────────────────────

export const decodeCanvasPlanTaskReviseCommand = Schema.decodeUnknownSync(
  CanvasPlanTaskReviseCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasDocumentReviseCommand = Schema.decodeUnknownSync(
  CanvasDocumentReviseCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasBlockEdit = Schema.decodeUnknownSync(
  CanvasBlockEdit,
  STRICT_DECODE_OPTIONS,
);

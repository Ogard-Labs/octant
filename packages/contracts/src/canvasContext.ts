import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { Schema } from "effect";
import { CanvasBlockId, CanvasDesignFrameId, CanvasNodeId } from "./canvasIdentity";

const strict = { parseOptions: { onExcessProperty: "error" as const } };
const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  GuidString.pipe(Schema.brand<B>(brand));

const CanvasId = brandedUuid("CanvasId");
const CanvasVersionId = brandedUuid("CanvasVersionId");
const CanvasDisplayName = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(256),
  Schema.makeFilter((value) => !/[\\/]/.test(value), {
    message: "Artifact display names must not contain path separators.",
  }),
);
const BoundedToken = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(128),
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
);

export const MAX_FOLDERLESS_TURN_CANVAS_SELECTIONS = 16;

export const CanvasContextSelectionId = brandedUuid("CanvasContextSelectionId");
export type CanvasContextSelectionId = typeof CanvasContextSelectionId.Type;

/**
 * Opaque target inside a specific artifact version: one block, one design frame
 * (or named `data-octant-id` element inside a static frame), or one mockup node.
 */
export const CanvasContextElementTarget = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("block"),
    blockId: CanvasBlockId,
    label: CanvasDisplayName,
  }),
  Schema.Struct({
    kind: Schema.Literal("frame"),
    blockId: CanvasBlockId,
    frameId: CanvasDesignFrameId,
    elementId: Schema.optional(BoundedToken),
    label: CanvasDisplayName,
  }),
  Schema.Struct({
    kind: Schema.Literal("node"),
    blockId: CanvasBlockId,
    nodeId: CanvasNodeId,
    label: CanvasDisplayName,
  }),
]);
export type CanvasContextElementTarget = typeof CanvasContextElementTarget.Type;

const selectionBaseFields = {
  id: CanvasContextSelectionId,
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  sequence: Schema.Int.check(Schema.isGreaterThan(0)),
  displayName: CanvasDisplayName,
  /** Optional named direction inside the artifact when continuing from a direction. */
  directionId: Schema.optional(BoundedToken),
} as const;

/**
 * A bounded, versioned artifact selection attached to the composer as explicit
 * agent context across Chat, Work, and Code. Carries only opaque canvas,
 * version, and element identity; the host reauthorizes the artifact and
 * rechecks the version under the thread's own authority at send time.
 */
export const CanvasContextSelection = Schema.Union([
  Schema.Struct({
    ...selectionBaseFields,
    scope: Schema.Literal("whole-canvas"),
  }),
  Schema.Struct({
    ...selectionBaseFields,
    scope: Schema.Literal("element"),
    target: CanvasContextElementTarget,
  }),
]);
export type CanvasContextSelection = typeof CanvasContextSelection.Type;

export const decodeCanvasContextSelectionId = Schema.decodeUnknownSync(
  CanvasContextSelectionId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasContextSelection = Schema.decodeUnknownSync(
  CanvasContextSelection,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasContextElementTarget = Schema.decodeUnknownSync(
  CanvasContextElementTarget,
  STRICT_DECODE_OPTIONS,
);

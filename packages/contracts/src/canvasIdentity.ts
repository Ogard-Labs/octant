import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { Schema } from "effect";
import { ActorId } from "./events";

/**
 * Canvas identity and versioning primitives.
 *
 * These live apart from `canvas.ts` so the typed-action contract can reuse them
 * without a module cycle: `canvas.ts` folds `CanvasActionBlock` into the block
 * union, and `canvasActions.ts` needs the same identifiers. Effect schemas are
 * initialized at module load, so a cycle between those two would leave one side
 * reading an uninitialized binding. `canvas.ts` re-exports everything here, so
 * existing importers are unaffected.
 */

const strict = { parseOptions: { onExcessProperty: "error" as const } };

// Canvas wire contracts are deliberately versioned independently from event
// envelopes. A decoder must reject a future version until its renderer and
// policy have been reviewed together. Version 2 adds the board surface
// (diagram v2 layout fields and journaled comments). Version 3 adds the
// mockup block, version 4 the thread presentation, version 5 the treemap
// block, version 6 the heatmap block, version 7 the ranked bar list block,
// version 8 the entity-relationship, swimlane, and mind map diagram kinds,
// version 9 the design block, version 10 the comparison matrix, version 11
// the math block, version 12 the mockup catalog, version 13 the stable
// table row id a comment anchors to, version 14 the funnel, radar, and
// sankey chart types, version 15 the dashboard layout block, version 16 the
// design document size and workspace theme, version 17 the design's declared
// image assets, version 18 the design that runs script, version 19 the
// tabs and columns layout groups, version 20 a Chat Canvas that belongs
// to its thread and to no Project, version 21 the design frame notes,
// brand tokens, and captured-page assets with the richer diagram node and
// group fields, version 22 a chart's title, subtitle, and point callouts,
// and version 23 the flow block, which places mockup and design screens on
// a board. A version-gated
// kind or hint is only valid inside a document declaring the version that
// introduced it, so a rolled-back older
// runtime refuses it as a declared future version instead of reading it as
// corrupt. Each gated block kind is admitted from the version that introduced
// it: every earlier document (including mockup-carrying v3, presentation v4,
// treemap-carrying v5, heatmap-carrying v6, bar-list-carrying v7,
// diagram-kind-carrying v8, design-carrying v9, matrix-carrying v10,
// math-carrying v11, catalog-carrying v12, row-id-carrying v13,
// flow-chart-carrying v14, dashboard-carrying v15,
// design-document-carrying v16, design-asset-carrying v17,
// running-design-carrying v18, layout-group-carrying v19, thread-owned v20,
// design-field-carrying v21, and chart-callout-carrying v22, flow-carrying v23, library-carrying v24, deck-carrying v25, and flow-callout-carrying v26, decision-form-carrying v29, generated-image-block-carrying v30, design-studio-carrying v32, review-readings-carrying v33, map-carrying v34, look-carrying v35, choice-candidate-carrying v36, deck-kit-carrying v37, running-kit-carrying v38, finished-document-carrying v39, inline-reference-carrying v40, sheet-tool-carrying v41, dashboard-tool-carrying v42, component-carrying v43, React-prototype-carrying v44, whiteboard-carrying v45, motion-carrying v46, data-reading v47, change-chart-carrying v48, story-carrying v49, sheet-summary-carrying v50, board-picture-carrying v51, running-slide-carrying v52, slideshow-kit-carrying v53, v54 (held for a flow's transition), cell-format-carrying v55, sheet-reading v56, file-reference-carrying v57, and suggestion-setting v58 documents)
// remains decodable so a host does not lose its history at the bump. The
// literal set names each earlier version explicitly and ends at the current
// one, so a future bump cannot silently drop an intermediate version from the
// set that decodes.
export const CANVAS_SCHEMA_VERSION = 58 as const;
export const CanvasSchemaVersion = Schema.Literals([
  1,
  2,
  3,
  4,
  5,
  6,
  7,
  8,
  9,
  10,
  11,
  12,
  13,
  14,
  15,
  16,
  17,
  18,
  19,
  20,
  21,
  22,
  23,
  24,
  25,
  26,
  27,
  28,
  29,
  30,
  31,
  32,
  33,
  34,
  35,
  36,
  37,
  38,
  39,
  40,
  41,
  42,
  43,
  44,
  45,
  46,
  47,
  48,
  49,
  50,
  51,
  52,
  53,
  54,
  55,
  56,
  57,
  CANVAS_SCHEMA_VERSION,
]);
export type CanvasSchemaVersion = typeof CanvasSchemaVersion.Type;
export const CanvasBlockSchemaVersion = CanvasSchemaVersion;
export type CanvasBlockSchemaVersion = CanvasSchemaVersion;

const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  GuidString.pipe(Schema.brand<B>(brand));
const boundedToken = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.Trimmed.pipe(
    Schema.check(
      Schema.isNonEmpty(),
      Schema.isMaxLength(128),
      Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
    ),
    Schema.brand<B>(brand),
  );

export const CanvasId = brandedUuid("CanvasId");
export type CanvasId = typeof CanvasId.Type;
export const decodeCanvasId = Schema.decodeUnknownSync(CanvasId, STRICT_DECODE_OPTIONS);
export const CanvasVersionId = brandedUuid("CanvasVersionId");
export type CanvasVersionId = typeof CanvasVersionId.Type;
/** A Canvas the person saved to the host's library as a starting point. */
export const CanvasLibraryTemplateId = brandedUuid("CanvasLibraryTemplateId");
export type CanvasLibraryTemplateId = typeof CanvasLibraryTemplateId.Type;
export const CanvasSourceId = brandedUuid("CanvasSourceId");
export type CanvasSourceId = typeof CanvasSourceId.Type;
export const CanvasBlockId = boundedToken("CanvasBlockId");
export type CanvasBlockId = typeof CanvasBlockId.Type;
export const CanvasNodeId = boundedToken("CanvasNodeId");
export type CanvasNodeId = typeof CanvasNodeId.Type;
export const CanvasEdgeId = boundedToken("CanvasEdgeId");
export type CanvasEdgeId = typeof CanvasEdgeId.Type;
// A table row's identity, written by the author so it survives a re-sort, a
// filter, and a revision that inserts or removes rows; an index would not.
export const CanvasTableRowId = boundedToken("CanvasTableRowId");
export type CanvasTableRowId = typeof CanvasTableRowId.Type;
export const CanvasDesignFrameId = boundedToken("CanvasDesignFrameId");
export type CanvasDesignFrameId = typeof CanvasDesignFrameId.Type;
// A design component's name in markup: an instance names it in its
// `data-octant-component` attribute.
export const CanvasDesignComponentId = boundedToken("CanvasDesignComponentId");
export type CanvasDesignComponentId = typeof CanvasDesignComponentId.Type;

export const CanvasVersionCheckpointKind = Schema.Literals([
  "manual-edit",
  "agent-turn",
  "restore-point",
]);
export type CanvasVersionCheckpointKind = typeof CanvasVersionCheckpointKind.Type;

/**
 * Server-stamped provenance metadata for a journaled Canvas version.
 *
 * Groups edits from one agent turn, marks clean user checkpoints from local
 * editing buffers, and links restore points back to the version they restored.
 * Always optional so historical versions lacking it replay unchanged.
 */
export const CanvasVersionCheckpoint = Schema.Struct({
  kind: CanvasVersionCheckpointKind,
  turnId: Schema.optional(
    Schema.Trimmed.check(
      Schema.isNonEmpty(),
      Schema.isMaxLength(128),
      Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
    ),
  ),
  touchedBlockIds: Schema.optional(Schema.Array(CanvasBlockId).check(Schema.isMaxLength(128))),
  touchedFrameIds: Schema.optional(
    Schema.Array(
      Schema.Struct({
        blockId: CanvasBlockId,
        frameId: CanvasDesignFrameId,
      }),
    ).check(Schema.isMaxLength(128)),
  ),
  restoredFromVersionId: Schema.optional(CanvasVersionId),
  restoredFromSequence: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
});
export type CanvasVersionCheckpoint = typeof CanvasVersionCheckpoint.Type;

// A Canvas actor is either the system, a local user, or an agent operating on
// the user's behalf. The agent kind is admitted for board actions such as
// layout revisions and comment threading that may originate from a provider
// turn or an explicit user gesture.
export const CanvasActor = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("system"), actorId: ActorId }),
  Schema.Struct({ kind: Schema.Literal("local-user"), actorId: ActorId }),
  Schema.Struct({ kind: Schema.Literal("agent"), actorId: ActorId }),
]);
export type CanvasActor = typeof CanvasActor.Type;

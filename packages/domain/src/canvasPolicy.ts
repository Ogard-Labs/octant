import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { CanvasFlowScreen } from "@octant/contracts/canvas";
import {
  resolveCanvasMetricFromSpreadsheet,
  resolveCanvasTableFromSpreadsheet,
} from "./canvasSheetReadings";
import {
  evaluateCanvasSpreadsheet,
  resolveCanvasChartFromSpreadsheet,
} from "./canvasSpreadsheetFormula";
import {
  canvasCarriesNoLaterFloor,
  canvasDesignMarkupHasJsx,
  CANVAS_FINISHED_DOCUMENT_SCHEMA_VERSION,
  CANVAS_INLINE_REFERENCES_SCHEMA_VERSION,
  CANVAS_FILE_REFERENCES_SCHEMA_VERSION,
  CANVAS_SHEET_TOOLS_SCHEMA_VERSION,
  CANVAS_DASHBOARD_TOOLS_SCHEMA_VERSION,
  CanvasSchemaVersion,
  CANVAS_MAX_BLOCKS,
  CANVAS_MAX_BAR_LIST_ROWS,
  CANVAS_MAX_DIAGRAM_EDGES,
  CANVAS_MAX_DIAGRAM_NODES,
  CANVAS_MAX_DEPTH,
  CANVAS_MAX_ER_ATTRIBUTES_PER_ENTITY,
  CANVAS_MAX_HEATMAP_CELLS,
  CANVAS_MAX_HEATMAP_COLUMNS,
  CANVAS_MAX_HEATMAP_DAYS,
  CANVAS_MAX_HEATMAP_NOTE_LENGTH,
  CANVAS_MAX_HEATMAP_ROWS,
  CANVAS_MAX_MAP_LATITUDE,
  CANVAS_MAX_MAP_MARKERS,
  CANVAS_MAX_MAP_ROUTE_POINTS,
  CANVAS_MAX_MAP_ROUTES,
  CANVAS_MAX_WHITEBOARD_CONNECTORS,
  CANVAS_MAX_WHITEBOARD_ITEMS,
  CANVAS_MAX_DESIGN_FRAMES,
  CANVAS_MAX_DESIGN_MARKUP_LENGTH,
  CANVAS_MAX_IMAGES,
  CANVAS_MAX_VIDEOS,
  CANVAS_MAX_MATRIX_CELLS,
  CANVAS_MAX_MATRIX_CRITERIA,
  CANVAS_MAX_MATRIX_OPTIONS,
  CANVAS_MAX_MATH_PARAGRAPH_LENGTH,
  CANVAS_MAX_MATH_RUNS,
  CANVAS_MAX_MATH_SOURCE_LENGTH,
  CANVAS_MAX_METRIC_SPARKLINE_POINTS,
  CANVAS_MAX_MINDMAP_NOTE_LENGTH,
  CANVAS_MAX_MOCKUP_DEPTH,
  CANVAS_MAX_MOCKUP_NOTE_LENGTH,
  CANVAS_MOCKUP_CATALOG_SCHEMA_VERSION,
  CANVAS_MOCKUP_LEGACY_MAX_DEPTH,
  CANVAS_MOCKUP_LEGACY_MAX_NODES,
  CANVAS_MAX_MOCKUP_NODES,
  CANVAS_MAX_MOCKUP_DEFINITIONS,
  CANVAS_MAX_MOCKUP_DEFINITION_NODES,
  CANVAS_MAX_DECK_SLIDES,
  CANVAS_DECK_SLIDE_KINDS,
  CANVAS_MAX_FLOW_ANNOTATIONS,
  CANVAS_MAX_FLOW_ANNOTATION_LENGTH,
  CANVAS_MAX_MOCKUP_TEXT_LENGTH,
  CANVAS_MAX_PAYLOAD_BYTES,
  CANVAS_MAX_SERIES,
  CANVAS_MAX_SWIMLANE_LANES,
  CANVAS_MAX_TABLE_ROWS,
  CANVAS_MAX_TEXT_BYTES,
  CANVAS_MAX_TREEMAP_DEPTH,
  CANVAS_MAX_TREEMAP_LEAVES,
  CANVAS_DIAGRAM_STYLES_SCHEMA_VERSION,
  CANVAS_MAX_FLOW_EDGES,
  CANVAS_MAX_FLOW_SCREENS,
  CANVAS_FLOW_HOTSPOT_COMPONENTS,
  CANVAS_MAX_DIAGRAM_GROUP_DEPTH,
  isCanvasDiagramNodeRole,
  canvasLayoutGroupChildIds,
  isCanvasLayoutGroup,
  CANVAS_MAX_DASHBOARD_CELLS,
  CANVAS_MAX_CHART_CATEGORY_LABEL_LENGTH,
  CANVAS_MAX_FUNNEL_STAGES,
  CANVAS_MAX_BULLET_ROWS,
  CANVAS_MAX_SLOPE_SERIES,
  CANVAS_MAX_WATERFALL_STEPS,
  CANVAS_MAX_RADAR_AXES,
  CANVAS_MAX_SANKEY_LINKS,
  CANVAS_MAX_SANKEY_NODES,
  CANVAS_MIN_RADAR_AXES,
  CanvasBlock,
  CanvasDefinition,
  type CanvasMockupComponent,
  type CanvasMockupNode,
  CanvasVersion,
  canvasImageBlockDrawsPicture,
  canvasTableRowCells,
  canvasTableRowId,
  decodeCanvasDefinition,
  decodeCanvasVersion,
  type CanvasSourceId,
} from "@octant/contracts/canvas";
import {
  designComponentRefusal,
  designInstancesRefusal,
  designInstancesSizeRefusal,
  redrawDesignComponentInstances,
} from "./canvasDesignComponents";
import { canvasDesignMarkupRefusal, canvasDesignStylesheetRefusal } from "./canvasDesignPolicy";
import { canvasDeckBuildAnchors } from "./canvasDeckKit";
import { designBrandTokenRefusal, designDeclaredFamilies } from "./canvasDesignFrameKit";
import { canvasMathSourceRefusal } from "./canvasMathPolicy";
import { canvasDashboardSheets } from "./canvasDashboardFilters";
import { canvasWaterfallTotalMatches } from "./canvasWaterfallLayout";
import {
  canvasDashboardColumns,
  isCanvasDashboardCellKind,
  isCanvasDeckSlideKind,
} from "./canvasDashboardLayout";
import { canonicalizeWorkRelativePath, WorkConfinementRejected } from "./workConfinementPolicy";
import {
  CANVAS_DOCUMENT_MAX_FOOTNOTE_LENGTH,
  CANVAS_DOCUMENT_MAX_FOOTNOTES,
  canvasBlockProse,
  canvasDocumentProse,
  canvasMalformedInlineReferences,
  canvasPlainReading,
  canvasUnknownCrossReferences,
} from "./canvasDocumentPolicy";

const encoder = new TextEncoder();

// Versions this runtime decodes: every historical version plus the current
// one. A document declaring anything else is refused as a future version,
// before its blocks are read, so a newer contract never reaches a renderer.
// Every version the contract decodes, from its own literal list, so a bump
// cannot leave the policy refusing a version the decoder admits.
const SUPPORTED_CANVAS_SCHEMA_VERSIONS: readonly number[] = CanvasSchemaVersion.literals;

export type CanvasPolicyRejectionCode =
  | "invalid-schema"
  | "unsupported-schema-version"
  | "unsafe-payload"
  | "depth-budget-exceeded"
  | "block-budget-exceeded"
  | "text-budget-exceeded"
  | "rows-budget-exceeded"
  | "series-budget-exceeded"
  | "node-budget-exceeded"
  | "edge-budget-exceeded"
  | "image-budget-exceeded"
  | "video-budget-exceeded"
  | "payload-budget-exceeded"
  | "duplicate-block-id"
  | "duplicate-source-id"
  | "missing-source"
  | "table-row-shape"
  | "duplicate-table-row-id"
  | "duplicate-series-id"
  | "duplicate-node-id"
  | "duplicate-edge-id"
  | "dangling-edge"
  | "duplicate-group-id"
  | "dangling-group-member"
  | "overlapping-groups"
  | "duplicate-plan-phase-id"
  | "duplicate-plan-task-id"
  | "unknown-plan-phase"
  | "dangling-plan-dependency"
  | "plan-dependency-cycle"
  | "dangling-diagram-ref"
  | "state-nesting-cycle"
  | "mockup-depth-exceeded"
  | "mockup-node-budget-exceeded"
  | "mockup-text-budget-exceeded"
  | "dangling-mockup-parent"
  | "mockup-nesting-cycle"
  | "mockup-field-refused"
  | "mockup-table-shape"
  | "mockup-size-mismatch"
  | "unknown-mockup-variant"
  | "duplicate-mockup-variant"
  | "dangling-mockup-annotation"
  | "duplicate-mockup-annotation"
  | "duplicate-measure-id"
  | "unknown-treemap-measure"
  | "treemap-roots"
  | "treemap-nesting-cycle"
  | "dangling-treemap-parent"
  | "treemap-value-placement"
  | "treemap-negative-value"
  | "duplicate-heatmap-row-id"
  | "duplicate-heatmap-column-id"
  | "unknown-heatmap-row"
  | "unknown-heatmap-column"
  | "duplicate-heatmap-cell"
  | "duplicate-heatmap-date"
  | "heatmap-rows-budget-exceeded"
  | "heatmap-columns-budget-exceeded"
  | "heatmap-cells-budget-exceeded"
  | "heatmap-days-budget-exceeded"
  | "heatmap-note-budget-exceeded"
  | "design-frame-budget-exceeded"
  | "design-markup-budget-exceeded"
  | "duplicate-design-frame-id"
  | "design-markup-refused"
  | "design-asset-refused"
  | "image-source-refused"
  | "design-run-refused"
  | "bar-list-rows-budget-exceeded"
  | "duplicate-bar-list-label"
  | "bar-list-negative-value"
  | "metric-sparkline-budget-exceeded"
  | "duplicate-er-attribute-id"
  | "er-attribute-budget-exceeded"
  | "unknown-swimlane-lane"
  | "duplicate-swimlane-lane-id"
  | "swimlane-lanes-budget-exceeded"
  | "mindmap-roots"
  | "dangling-mindmap-parent"
  | "mindmap-nesting-cycle"
  | "mindmap-note-budget-exceeded"
  | "matrix-options-budget-exceeded"
  | "matrix-criteria-budget-exceeded"
  | "matrix-cells-budget-exceeded"
  | "duplicate-matrix-id"
  | "unknown-matrix-option"
  | "unknown-matrix-criterion"
  | "duplicate-matrix-cell"
  | "matrix-score-out-of-range"
  | "math-command-refused"
  | "math-source-budget-exceeded"
  | "math-runs-budget-exceeded"
  | "math-paragraph-budget-exceeded"
  | "chart-label-budget-exceeded"
  | "chart-log-scale-refused"
  | "spreadsheet-range-rule-refused"
  | "spreadsheet-tools-version-refused"
  | "finished-document-version-refused"
  | "funnel-stages-budget-exceeded"
  | "funnel-negative-value"
  | "funnel-not-narrowing"
  | "radar-axis-count"
  | "radar-negative-value"
  | "sankey-nodes-budget-exceeded"
  | "sankey-links-budget-exceeded"
  | "sankey-flow-not-positive"
  | "duplicate-sankey-link"
  | "sankey-cycle"
  | "waterfall-steps-budget-exceeded"
  | "waterfall-total-mismatch"
  | "bullet-rows-budget-exceeded"
  | "bullet-negative-value"
  | "bullet-bands-not-ascending"
  | "slope-series-budget-exceeded"
  | "dashboard-cells-budget-exceeded"
  | "dangling-dashboard-cell"
  | "dashboard-cell-kind-refused"
  | "duplicate-dashboard-cell"
  | "dashboard-span-exceeds-columns"
  | "dashboard-filter-refused"
  | "dashboard-tools-version-refused"
  | "dangling-layout-child"
  | "repeated-layout-child"
  | "nested-layout-group"
  | "unknown-diagram-role"
  | "unknown-diagram-parent-group"
  | "diagram-group-nesting-cycle"
  | "diagram-group-depth-exceeded"
  | "design-brand-refused"
  | "design-library-refused"
  | "design-data-refused"
  | "flow-screens-budget-exceeded"
  | "flow-edges-budget-exceeded"
  | "duplicate-flow-screen"
  | "dangling-flow-screen"
  | "flow-screen-kind-refused"
  | "flow-screen-variant-missing"
  | "flow-screen-frame-missing"
  | "flow-screen-design-refused"
  | "duplicate-flow-edge"
  | "dangling-flow-edge"
  | "flow-edge-self"
  | "flow-hotspot-refused"
  | "flow-annotations-budget-exceeded"
  | "dangling-flow-annotation"
  | "duplicate-flow-annotation"
  | "mockup-definitions-budget-exceeded"
  | "duplicate-mockup-definition"
  | "dangling-mockup-definition"
  | "mockup-definition-nested"
  | "mockup-definition-shape"
  | "deck-slides-budget-exceeded"
  | "dangling-deck-slide"
  | "deck-slide-kind-refused"
  | "duplicate-deck-slide"
  | "deck-slide-frame-missing"
  | "deck-slide-variant-missing"
  | "deck-build-running-slide"
  | "deck-slide-layout-refused"
  | "deck-build-anchor-missing"
  | "duplicate-deck-build"
  | "block-placed-twice"
  | "map-empty"
  | "map-markers-budget-exceeded"
  | "map-routes-budget-exceeded"
  | "map-route-points-budget-exceeded"
  | "duplicate-map-marker-id"
  | "duplicate-map-route-id"
  | "dangling-map-route-marker"
  | "map-route-points-insufficient"
  | "duplicate-whiteboard-section-id"
  | "whiteboard-self-connector"
  | "whiteboard-image-refused"
  | "unknown-cross-reference"
  | "malformed-inline-reference"
  | "footnote-empty"
  | "footnote-too-long"
  | "footnotes-budget-exceeded";

export class CanvasPolicyRejected extends Error {
  override readonly name = "CanvasPolicyRejected";

  constructor(
    readonly code: CanvasPolicyRejectionCode,
    message: string,
  ) {
    super(message);
  }
}

function reject(code: CanvasPolicyRejectionCode, message: string): never {
  throw new CanvasPolicyRejected(code, message);
}

interface CanvasBudgetInspection {
  readonly maxDepth: number;
  readonly textBytes: number;
  readonly payloadBytes: number;
}

/**
 * Walks a payload for anything that is not plain JSON and measures it. Depth
 * is how deeply objects and arrays nest; a value sits at its container's depth,
 * so a sheet's formula cell, an object in a row's cells, is as deep as any
 * other container the limit admits.
 */
function inspectSafeValue(
  value: unknown,
  depth = 0,
  active = new Set<object>(),
  result: { maxDepth: number; textBytes: number } = { maxDepth: 0, textBytes: 0 },
): CanvasBudgetInspection {
  try {
    if (value === null || typeof value === "boolean") {
      return { ...result, payloadBytes: 0 };
    }
    if (typeof value === "string") {
      result.textBytes += encoder.encode(value).byteLength;
      return { ...result, payloadBytes: 0 };
    }
    if (typeof value === "number") {
      if (!Number.isFinite(value)) reject("unsafe-payload", "Artifact numbers must be finite.");
      return { ...result, payloadBytes: 0 };
    }
    if (
      value === undefined ||
      typeof value === "function" ||
      typeof value === "symbol" ||
      typeof value === "bigint"
    ) {
      reject("unsafe-payload", "Artifact payload contains a non-JSON value.");
    }
    if (depth > CANVAS_MAX_DEPTH) {
      reject("depth-budget-exceeded", `Artifact payload exceeds depth ${CANVAS_MAX_DEPTH}.`);
    }
    if (active.has(value)) reject("unsafe-payload", "Artifact payload contains a cycle.");

    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null && !Array.isArray(value)) {
      reject("unsafe-payload", "Artifact payload contains a non-plain object.");
    }
    active.add(value);
    result.maxDepth = Math.max(result.maxDepth, depth);
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string")
        reject("unsafe-payload", "Artifact payload contains a symbol key.");
      if (key === "__proto__" || key === "prototype" || key === "constructor") {
        reject("unsafe-payload", "Artifact payload contains a prototype-pollution key.");
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor === undefined || !("value" in descriptor)) {
        reject("unsafe-payload", "Artifact payload contains an accessor property.");
      }
      inspectSafeValue(descriptor.value, depth + 1, active, result);
    }
    active.delete(value);
    return { ...result, payloadBytes: 0 };
  } catch (error) {
    if (error instanceof CanvasPolicyRejected) throw error;
    reject("unsafe-payload", "Artifact payload could not be inspected safely.");
  }
}

function payloadBytes(value: unknown): number {
  try {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) reject("unsafe-payload", "Artifact payload is not JSON encodable.");
    return encoder.encode(encoded).byteLength;
  } catch (error) {
    if (error instanceof CanvasPolicyRejected) throw error;
    reject("unsafe-payload", "Artifact payload could not be encoded safely.");
  }
}

function inspectCanvasPayload(value: unknown, depth = 0): CanvasBudgetInspection {
  const inspection = inspectSafeValue(value, depth);
  return { ...inspection, payloadBytes: payloadBytes(value) };
}

/** The manifest sources a block names; each must be in its definition's manifest. */
export function sourceIdsForBlock(block: CanvasBlock): ReadonlyArray<CanvasSourceId> {
  switch (block.kind) {
    case "citation":
    case "code-excerpt":
    case "diff":
    case "source-reference":
    case "artifact-reference":
    case "file-reference":
    case "preview-reference":
    case "browser-reference":
    case "evidence-reference":
    case "image":
      return "sourceId" in block && block.sourceId !== undefined ? [block.sourceId] : [];
    case "plan":
      return block.tasks.flatMap((task) => task.sourceIds ?? []);
    case "treemap":
      return block.nodes.flatMap((node) => (node.sourceId === undefined ? [] : [node.sourceId]));
    case "bar-list":
      return block.rows.flatMap((row) => (row.sourceId === undefined ? [] : [row.sourceId]));
    default:
      return [];
  }
}

export interface CanvasBudgetUsage {
  readonly maxDepth: number;
  readonly blockCount: number;
  readonly textBytes: number;
  readonly tableRows: number;
  readonly chartSeries: number;
  readonly diagramNodes: number;
  readonly diagramEdges: number;
  readonly imageCount: number;
  readonly videoCount: number;
  readonly payloadBytes: number;
}

function calculateBudgetUsage(
  definition: CanvasDefinition,
  inspection: CanvasBudgetInspection,
): CanvasBudgetUsage {
  let tableRows = 0;
  let chartSeries = 0;
  let diagramNodes = 0;
  let diagramEdges = 0;
  let imageCount = 0;
  let videoCount = 0;

  for (const block of definition.blocks) {
    switch (block.kind) {
      case "table":
        tableRows += block.rows.length;
        break;
      case "chart":
        chartSeries += block.series.length;
        break;
      case "diagram":
        diagramNodes += block.nodes.length;
        diagramEdges += block.edges.length;
        break;
      case "sequence":
        diagramNodes += block.participants.length;
        diagramEdges += block.messages.length;
        break;
      case "state":
        diagramNodes += block.states.length;
        diagramEdges += block.transitions.length;
        break;
      case "er":
        diagramNodes += block.entities.length;
        diagramEdges += block.relationships.length;
        break;
      case "swimlane":
        diagramNodes += block.steps.length;
        diagramEdges += block.connections.length;
        break;
      case "mindmap":
        diagramNodes += block.nodes.length;
        break;
      case "whiteboard":
        diagramNodes += block.items.length;
        diagramEdges += block.connectors?.length ?? 0;
        break;
      case "image":
        imageCount += 1;
        break;
      case "video":
        videoCount += 1;
        break;
      default:
        break;
    }
  }

  return {
    maxDepth: inspection.maxDepth,
    blockCount: definition.blocks.length,
    textBytes: inspection.textBytes,
    tableRows,
    chartSeries,
    diagramNodes,
    diagramEdges,
    imageCount,
    videoCount,
    payloadBytes: inspection.payloadBytes,
  };
}

/**
 * A document a newer runtime declared with a version this runtime has never
 * seen — either a future schema version or a version-gated kind or field
 * inside a document that declares an older version — must fail closed as an
 * unsupported schema version, before any content is read, rather than
 * collapsing into a generic "corrupt" decode failure. The gated kinds and
 * fields are the contract's one version-gate table, read loosely so a
 * document that did not decode is asked the same question. Works on both a
 * definition (`blocks` at the top level) and a version envelope (blocks under
 * `definition`).
 */
function declaredSchemaRejection(input: unknown): CanvasPolicyRejectionCode | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const envelope = input as {
    schemaVersion?: unknown;
    blocks?: unknown;
    presentation?: unknown;
    provenance?: unknown;
    definition?: { blocks?: unknown; presentation?: unknown; provenance?: unknown };
  };
  const declared = envelope.schemaVersion;
  if (typeof declared !== "number") return undefined;
  if (!SUPPORTED_CANVAS_SCHEMA_VERSIONS.includes(declared)) return "unsupported-schema-version";
  const presentation = envelope.presentation ?? envelope.definition?.presentation;
  const provenance = envelope.provenance ?? envelope.definition?.provenance;
  const blocks = Array.isArray(envelope.blocks)
    ? envelope.blocks
    : Array.isArray(envelope.definition?.blocks)
      ? envelope.definition?.blocks
      : undefined;
  const carries = canvasCarriesNoLaterFloor({
    schemaVersion: declared,
    presentation,
    provenance,
    blocks: (blocks ?? []).filter(
      (block): block is Record<string, unknown> => typeof block === "object" && block !== null,
    ),
  });
  return carries ? undefined : "unsupported-schema-version";
}

function decodeDefinitionOrReject(input: unknown): CanvasDefinition {
  try {
    const definition = decodeCanvasDefinition(input);
    if (!SUPPORTED_CANVAS_SCHEMA_VERSIONS.includes(definition.schemaVersion)) {
      return reject(
        "unsupported-schema-version",
        `Artifact schema version ${String(definition.schemaVersion)} is unsupported.`,
      );
    }
    return definition;
  } catch (error) {
    if (error instanceof CanvasPolicyRejected) throw error;
    const schemaRejection = declaredSchemaRejection(input);
    if (schemaRejection !== undefined) {
      return reject(schemaRejection, "Artifact schema version is unsupported.");
    }
    const structuralBudget = inferStructuralBudgetCode(input);
    if (structuralBudget !== undefined) {
      return reject(structuralBudget, "Artifact structural budget is exceeded.");
    }
    return reject("invalid-schema", "Artifact definition failed strict schema validation.");
  }
}

function inferStructuralBudgetCode(input: unknown): CanvasPolicyRejectionCode | undefined {
  if (
    typeof input !== "object" ||
    input === null ||
    !Array.isArray((input as { blocks?: unknown }).blocks)
  ) {
    return undefined;
  }
  const blocks = (input as { blocks: ReadonlyArray<unknown> }).blocks;
  if (blocks.length > CANVAS_MAX_BLOCKS) return "block-budget-exceeded";
  let imageCount = 0;
  let videoCount = 0;
  for (const candidate of blocks) {
    if (typeof candidate !== "object" || candidate === null) continue;
    const block = candidate as {
      kind?: unknown;
      rows?: unknown;
      series?: unknown;
      nodes?: unknown;
      edges?: unknown;
      participants?: unknown;
      messages?: unknown;
      states?: unknown;
      transitions?: unknown;
      entities?: unknown;
      relationships?: unknown;
      lanes?: unknown;
      steps?: unknown;
      connections?: unknown;
      screens?: unknown;
      title?: unknown;
      columns?: unknown;
      cells?: unknown;
      days?: unknown;
      frames?: unknown;
      styles?: unknown;
      sparkline?: unknown;
      options?: unknown;
      criteria?: unknown;
      source?: unknown;
      runs?: unknown;
      chartType?: unknown;
      links?: unknown;
      markers?: unknown;
      routes?: unknown;
      items?: unknown;
      connectors?: unknown;
    };
    if (block.kind === "image") imageCount += 1;
    if (block.kind === "video") videoCount += 1;
    if (
      block.kind === "table" &&
      Array.isArray(block.rows) &&
      block.rows.length > CANVAS_MAX_TABLE_ROWS
    ) {
      return "rows-budget-exceeded";
    }
    if (
      block.kind === "chart" &&
      Array.isArray(block.series) &&
      block.series.length > CANVAS_MAX_SERIES
    ) {
      return "series-budget-exceeded";
    }
    if (block.kind === "chart") {
      const flowBudget = flowChartBudgetCode(block.chartType, block.series, block.links);
      if (flowBudget !== undefined) return flowBudget;
    }
    if (block.kind === "diagram") {
      if (Array.isArray(block.nodes) && block.nodes.length > CANVAS_MAX_DIAGRAM_NODES) {
        return "node-budget-exceeded";
      }
      if (Array.isArray(block.edges) && block.edges.length > CANVAS_MAX_DIAGRAM_EDGES) {
        return "edge-budget-exceeded";
      }
    }
    if (block.kind === "sequence" || block.kind === "state") {
      const nodes = block.kind === "sequence" ? block.participants : block.states;
      const edges = block.kind === "sequence" ? block.messages : block.transitions;
      if (Array.isArray(nodes) && nodes.length > CANVAS_MAX_DIAGRAM_NODES) {
        return "node-budget-exceeded";
      }
      if (Array.isArray(edges) && edges.length > CANVAS_MAX_DIAGRAM_EDGES) {
        return "edge-budget-exceeded";
      }
    }
    if (block.kind === "design") {
      if (Array.isArray(block.frames) && block.frames.length > CANVAS_MAX_DESIGN_FRAMES) {
        return "design-frame-budget-exceeded";
      }
      if (
        typeof block.styles === "string" &&
        block.styles.length > CANVAS_MAX_DESIGN_MARKUP_LENGTH
      ) {
        return "design-markup-budget-exceeded";
      }
      if (Array.isArray(block.frames)) {
        for (const frame of block.frames) {
          if (typeof frame !== "object" || frame === null) continue;
          const html = (frame as { html?: unknown }).html;
          if (typeof html === "string" && html.length > CANVAS_MAX_DESIGN_MARKUP_LENGTH) {
            return "design-markup-budget-exceeded";
          }
        }
      }
    }
    if (block.kind === "map") {
      if (Array.isArray(block.markers) && block.markers.length > CANVAS_MAX_MAP_MARKERS) {
        return "map-markers-budget-exceeded";
      }
      if (Array.isArray(block.routes) && block.routes.length > CANVAS_MAX_MAP_ROUTES) {
        return "map-routes-budget-exceeded";
      }
      if (Array.isArray(block.routes)) {
        for (const route of block.routes) {
          if (typeof route !== "object" || route === null) continue;
          const points = (route as { points?: unknown }).points;
          if (Array.isArray(points) && points.length > CANVAS_MAX_MAP_ROUTE_POINTS) {
            return "map-route-points-budget-exceeded";
          }
        }
      }
    }
    if (block.kind === "whiteboard") {
      if (Array.isArray(block.items) && block.items.length > CANVAS_MAX_WHITEBOARD_ITEMS) {
        return "node-budget-exceeded";
      }
      if (
        Array.isArray(block.connectors) &&
        block.connectors.length > CANVAS_MAX_WHITEBOARD_CONNECTORS
      ) {
        return "edge-budget-exceeded";
      }
    }
    if (block.kind === "er") {
      if (Array.isArray(block.entities) && block.entities.length > CANVAS_MAX_DIAGRAM_NODES) {
        return "node-budget-exceeded";
      }
      if (
        Array.isArray(block.relationships) &&
        block.relationships.length > CANVAS_MAX_DIAGRAM_EDGES
      ) {
        return "edge-budget-exceeded";
      }
      if (Array.isArray(block.entities)) {
        for (const entity of block.entities) {
          if (typeof entity !== "object" || entity === null) continue;
          const attributes = (entity as { attributes?: unknown }).attributes;
          if (
            Array.isArray(attributes) &&
            attributes.length > CANVAS_MAX_ER_ATTRIBUTES_PER_ENTITY
          ) {
            return "er-attribute-budget-exceeded";
          }
        }
      }
    }
    if (block.kind === "swimlane") {
      if (Array.isArray(block.steps) && block.steps.length > CANVAS_MAX_DIAGRAM_NODES) {
        return "node-budget-exceeded";
      }
      if (Array.isArray(block.connections) && block.connections.length > CANVAS_MAX_DIAGRAM_EDGES) {
        return "edge-budget-exceeded";
      }
      if (Array.isArray(block.lanes) && block.lanes.length > CANVAS_MAX_SWIMLANE_LANES) {
        return "swimlane-lanes-budget-exceeded";
      }
    }
    if (block.kind === "mindmap") {
      if (Array.isArray(block.nodes) && block.nodes.length > CANVAS_MAX_DIAGRAM_NODES) {
        return "node-budget-exceeded";
      }
      if (Array.isArray(block.nodes)) {
        for (const node of block.nodes) {
          if (typeof node !== "object" || node === null) continue;
          const note = (node as { note?: unknown }).note;
          if (typeof note === "string" && note.length > CANVAS_MAX_MINDMAP_NOTE_LENGTH) {
            return "mindmap-note-budget-exceeded";
          }
        }
      }
    }
    if (block.kind === "mockup") {
      if (typeof block.title === "string" && block.title.length > CANVAS_MAX_MOCKUP_TEXT_LENGTH) {
        return "mockup-text-budget-exceeded";
      }
      if (Array.isArray(block.nodes) && block.nodes.length > CANVAS_MAX_MOCKUP_NODES) {
        return "mockup-node-budget-exceeded";
      }
      if (Array.isArray(block.nodes)) {
        for (const node of block.nodes) {
          if (typeof node !== "object" || node === null) continue;
          const { label, value } = node as { label?: unknown; value?: unknown };
          if (
            (typeof label === "string" && label.length > CANVAS_MAX_MOCKUP_TEXT_LENGTH) ||
            (typeof value === "string" && value.length > CANVAS_MAX_MOCKUP_TEXT_LENGTH)
          ) {
            return "mockup-text-budget-exceeded";
          }
        }
      }
      const annotations = (block as { annotations?: unknown }).annotations;
      if (Array.isArray(annotations)) {
        for (const annotation of annotations) {
          if (typeof annotation !== "object" || annotation === null) continue;
          const note = (annotation as { note?: unknown }).note;
          if (typeof note === "string" && note.length > CANVAS_MAX_MOCKUP_NOTE_LENGTH) {
            return "mockup-text-budget-exceeded";
          }
        }
      }
    }
    if (
      block.kind === "treemap" &&
      Array.isArray(block.nodes) &&
      block.nodes.length > CANVAS_MAX_TREEMAP_LEAVES
    ) {
      return "node-budget-exceeded";
    }
    if (block.kind === "heatmap") {
      if (Array.isArray(block.rows) && block.rows.length > CANVAS_MAX_HEATMAP_ROWS) {
        return "heatmap-rows-budget-exceeded";
      }
      if (Array.isArray(block.columns) && block.columns.length > CANVAS_MAX_HEATMAP_COLUMNS) {
        return "heatmap-columns-budget-exceeded";
      }
      if (Array.isArray(block.cells) && block.cells.length > CANVAS_MAX_HEATMAP_CELLS) {
        return "heatmap-cells-budget-exceeded";
      }
      if (Array.isArray(block.days) && block.days.length > CANVAS_MAX_HEATMAP_DAYS) {
        return "heatmap-days-budget-exceeded";
      }
      const noted = [
        ...(Array.isArray(block.cells) ? block.cells : []),
        ...(Array.isArray(block.days) ? block.days : []),
      ];
      for (const entry of noted) {
        if (typeof entry !== "object" || entry === null) continue;
        const note = (entry as { note?: unknown }).note;
        if (typeof note === "string" && note.length > CANVAS_MAX_HEATMAP_NOTE_LENGTH) {
          return "heatmap-note-budget-exceeded";
        }
      }
    }
    if (
      block.kind === "bar-list" &&
      Array.isArray(block.rows) &&
      block.rows.length > CANVAS_MAX_BAR_LIST_ROWS
    ) {
      return "bar-list-rows-budget-exceeded";
    }
    if (block.kind === "comparison-matrix") {
      if (Array.isArray(block.options) && block.options.length > CANVAS_MAX_MATRIX_OPTIONS) {
        return "matrix-options-budget-exceeded";
      }
      if (Array.isArray(block.criteria) && block.criteria.length > CANVAS_MAX_MATRIX_CRITERIA) {
        return "matrix-criteria-budget-exceeded";
      }
      if (Array.isArray(block.cells) && block.cells.length > CANVAS_MAX_MATRIX_CELLS) {
        return "matrix-cells-budget-exceeded";
      }
    }
    if (block.kind === "math") {
      if (typeof block.source === "string" && block.source.length > CANVAS_MAX_MATH_SOURCE_LENGTH) {
        return "math-source-budget-exceeded";
      }
      if (Array.isArray(block.runs)) {
        if (block.runs.length > CANVAS_MAX_MATH_RUNS) return "math-runs-budget-exceeded";
        if (
          block.runs.some(
            (run: unknown) =>
              typeof run === "object" &&
              run !== null &&
              typeof (run as { math?: unknown }).math === "string" &&
              (run as { math: string }).math.length > CANVAS_MAX_MATH_SOURCE_LENGTH,
          )
        ) {
          return "math-source-budget-exceeded";
        }
      }
    }
    if (
      block.kind === "metric" &&
      Array.isArray(block.sparkline) &&
      block.sparkline.length > CANVAS_MAX_METRIC_SPARKLINE_POINTS
    ) {
      return "metric-sparkline-budget-exceeded";
    }
    if (
      block.kind === "dashboard" &&
      Array.isArray(block.cells) &&
      block.cells.length > CANVAS_MAX_DASHBOARD_CELLS
    ) {
      return "dashboard-cells-budget-exceeded";
    }
    if (block.kind === "flow") {
      if (Array.isArray(block.screens) && block.screens.length > CANVAS_MAX_FLOW_SCREENS) {
        return "flow-screens-budget-exceeded";
      }
      if (Array.isArray(block.edges) && block.edges.length > CANVAS_MAX_FLOW_EDGES) {
        return "flow-edges-budget-exceeded";
      }
    }
  }
  if (imageCount > CANVAS_MAX_IMAGES) return "image-budget-exceeded";
  if (videoCount > CANVAS_MAX_VIDEOS) return "video-budget-exceeded";
  return undefined;
}

/**
 * The budget a funnel, radar, sankey, waterfall, bullet, or slope chart
 * exceeds, read from the raw input.
 *
 * The contract refuses these shapes at decode; naming which bound was crossed
 * here lets an author fix the right thing instead of reading "invalid schema".
 */
function flowChartBudgetCode(
  chartType: unknown,
  series: unknown,
  links: unknown,
): CanvasPolicyRejectionCode | undefined {
  const tooLong = (label: unknown) =>
    typeof label === "string" && label.length > CANVAS_MAX_CHART_CATEGORY_LABEL_LENGTH;
  if (chartType === "sankey" && Array.isArray(links)) {
    if (links.length > CANVAS_MAX_SANKEY_LINKS) return "sankey-links-budget-exceeded";
    const nodes = new Set<unknown>();
    for (const link of links) {
      if (typeof link !== "object" || link === null) continue;
      const { source, target } = link as { source?: unknown; target?: unknown };
      if (tooLong(source) || tooLong(target)) return "chart-label-budget-exceeded";
      nodes.add(source);
      nodes.add(target);
    }
    if (nodes.size > CANVAS_MAX_SANKEY_NODES) return "sankey-nodes-budget-exceeded";
    return undefined;
  }
  if (chartType === "slope" && Array.isArray(series) && series.length > CANVAS_MAX_SLOPE_SERIES) {
    return "slope-series-budget-exceeded";
  }
  if (
    (chartType !== "funnel" &&
      chartType !== "radar" &&
      chartType !== "waterfall" &&
      chartType !== "bullet") ||
    !Array.isArray(series)
  ) {
    return undefined;
  }
  for (const item of series) {
    if (typeof item !== "object" || item === null) continue;
    const points = (item as { points?: unknown }).points;
    if (!Array.isArray(points)) continue;
    if (chartType === "funnel" && points.length > CANVAS_MAX_FUNNEL_STAGES) {
      return "funnel-stages-budget-exceeded";
    }
    if (chartType === "waterfall" && points.length > CANVAS_MAX_WATERFALL_STEPS) {
      return "waterfall-steps-budget-exceeded";
    }
    if (chartType === "bullet" && points.length > CANVAS_MAX_BULLET_ROWS) {
      return "bullet-rows-budget-exceeded";
    }
    if (
      chartType === "radar" &&
      (points.length < CANVAS_MIN_RADAR_AXES || points.length > CANVAS_MAX_RADAR_AXES)
    ) {
      return "radar-axis-count";
    }
    if (
      points.some(
        (point: unknown) =>
          typeof point === "object" && point !== null && tooLong((point as { x?: unknown }).x),
      )
    ) {
      return "chart-label-budget-exceeded";
    }
  }
  return undefined;
}

/**
 * What a funnel, radar, or sankey must hold to be drawn honestly.
 *
 * A funnel shows what is lost between stages, so a stage larger than the one
 * before it is not a funnel (a bar chart compares stages that can grow). A
 * radar's radius starts at zero, so a negative reading has nowhere to sit. A
 * sankey's bands are flows of a positive quantity laid out left to right: a
 * flow back to a node it left has no column to return to, a zero flow has no
 * width, and a flow listed twice would draw two bands for one movement.
 */
function validateFlowChart(block: Extract<CanvasBlock, { readonly kind: "chart" }>): void {
  if (block.chartType === "funnel") {
    let previous = Number.POSITIVE_INFINITY;
    for (const point of block.series[0]?.points ?? []) {
      if (point.y < 0) {
        reject("funnel-negative-value", `Artifact funnel ${block.blockId} has a negative stage.`);
      }
      if (point.y > previous) {
        reject(
          "funnel-not-narrowing",
          `Artifact funnel ${block.blockId} has a stage larger than the one before it.`,
        );
      }
      previous = point.y;
    }
  }
  if (block.chartType === "radar") {
    if (block.series.some((item) => item.points.some((point) => point.y < 0))) {
      reject("radar-negative-value", `Artifact radar ${block.blockId} has a negative reading.`);
    }
  }
  if (block.chartType === "sankey") validateSankey(block.blockId, block.links ?? []);
  if (block.chartType === "waterfall") validateWaterfall(block);
  if (block.chartType === "bullet") validateBullet(block);
}

/**
 * A waterfall's total step is drawn from zero to the running total, so its
 * reading must be that total: one that is not would draw a bar the table
 * contradicts. The first step may be a total, the opening figure the changes
 * start from. Readings that add up to the total in a different order of
 * rounding still match.
 */
function validateWaterfall(block: Extract<CanvasBlock, { readonly kind: "chart" }>): void {
  let running = 0;
  for (const [index, point] of (block.series[0]?.points ?? []).entries()) {
    if (point.total === true) {
      if (index > 0 && !canvasWaterfallTotalMatches(point.y, running)) {
        reject(
          "waterfall-total-mismatch",
          `Artifact waterfall ${block.blockId} has a total step "${String(point.x)}" of ${String(point.y)}, but the steps before it add up to ${String(running)}.`,
        );
      }
      running = point.y;
    } else {
      running += point.y;
    }
  }
}

/**
 * A bullet row reads from zero, as its bands do: a negative reading, target,
 * or band has nowhere to sit, and a band lower than the one before it would
 * hide it.
 */
function validateBullet(block: Extract<CanvasBlock, { readonly kind: "chart" }>): void {
  for (const point of block.series[0]?.points ?? []) {
    const bands = point.bands ?? [];
    if (point.y < 0 || (point.target ?? 0) < 0 || bands.some((band) => band < 0)) {
      reject(
        "bullet-negative-value",
        `Artifact bullet chart ${block.blockId} has a negative reading, target, or band on "${String(point.x)}".`,
      );
    }
    if (bands.some((band, index) => index > 0 && band <= (bands[index - 1] ?? 0))) {
      reject(
        "bullet-bands-not-ascending",
        `Artifact bullet chart ${block.blockId} lists the bands of "${String(point.x)}" out of order; each band is higher than the one before.`,
      );
    }
  }
}

function validateSankey(
  blockId: string,
  links: ReadonlyArray<{
    readonly source: string;
    readonly target: string;
    readonly value: number;
  }>,
): void {
  const pairs = new Set<string>();
  const outgoing = new Map<string, string[]>();
  for (const link of links) {
    if (!(link.value > 0)) {
      reject(
        "sankey-flow-not-positive",
        `Artifact sankey ${blockId} has a flow that is not positive.`,
      );
    }
    const pair = JSON.stringify([link.source, link.target]);
    if (pairs.has(pair)) {
      reject("duplicate-sankey-link", `Artifact sankey ${blockId} lists one flow twice.`);
    }
    pairs.add(pair);
    outgoing.set(link.source, [...(outgoing.get(link.source) ?? []), link.target]);
  }
  // Depth-first search with an explicit stack: a node reached again while it is
  // still on the current path closes a cycle, a self-flow included.
  const state = new Map<string, "visiting" | "done">();
  for (const start of outgoing.keys()) {
    if (state.has(start)) continue;
    const stack: Array<{ readonly node: string; next: number }> = [{ node: start, next: 0 }];
    state.set(start, "visiting");
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      if (frame === undefined) break;
      const targets = outgoing.get(frame.node) ?? [];
      const target = targets[frame.next];
      if (target === undefined) {
        state.set(frame.node, "done");
        stack.pop();
        continue;
      }
      frame.next += 1;
      const seen = state.get(target);
      if (seen === "visiting") {
        reject(
          "sankey-cycle",
          `Artifact sankey ${blockId} has flows that return to a node they left.`,
        );
      }
      if (seen === undefined) {
        state.set(target, "visiting");
        stack.push({ node: target, next: 0 });
      }
    }
  }
}

function validateCrossReferences(definition: CanvasDefinition): void {
  const sources = new Set<string>();
  for (const entry of definition.sourceManifest) {
    if (sources.has(entry.sourceId)) {
      reject("duplicate-source-id", `Artifact source ${entry.sourceId} is duplicated.`);
    }
    sources.add(entry.sourceId);
  }

  const blocks = new Set<string>();
  for (const block of definition.blocks) {
    if (blocks.has(block.blockId)) {
      reject("duplicate-block-id", `Artifact block ${block.blockId} is duplicated.`);
    }
    blocks.add(block.blockId);

    for (const sourceId of sourceIdsForBlock(block)) {
      if (!sources.has(sourceId)) {
        reject("missing-source", `Artifact block ${block.blockId} references a missing source.`);
      }
    }

    if (block.kind === "table") {
      // A row id is what a comment anchors to, so one id may name only one row.
      const rowIds = new Set<string>();
      for (const row of block.rows) {
        if (canvasTableRowCells(row).length !== block.columns.length) {
          reject(
            "table-row-shape",
            `Artifact table ${block.blockId} has a row with the wrong width.`,
          );
        }
        const rowId = canvasTableRowId(row);
        if (rowId === undefined) continue;
        if (rowIds.has(rowId)) {
          reject(
            "duplicate-table-row-id",
            `Artifact table ${block.blockId} has duplicate row ids.`,
          );
        }
        rowIds.add(rowId);
      }
    }

    if (block.kind === "chart") {
      const series = new Set<string>();
      for (const item of block.series) {
        if (series.has(item.seriesId)) {
          reject("duplicate-series-id", `Artifact chart ${block.blockId} has duplicate series.`);
        }
        series.add(item.seriesId);
      }
      validateFlowChart(block);
    }

    if (block.kind === "plan") validateCanvasPlanGraph(block);

    if (block.kind === "diagram") {
      const nodes = new Set<string>();
      for (const node of block.nodes) {
        if (nodes.has(node.nodeId)) {
          reject("duplicate-node-id", `Artifact diagram ${block.blockId} has duplicate nodes.`);
        }
        nodes.add(node.nodeId);
        // A role was free text before the layout drew roles as shapes. A block
        // written since may only name a shape the layout draws; an older block
        // keeps its text and draws as the plain box.
        if (
          node.role !== undefined &&
          block.schemaVersion >= CANVAS_DIAGRAM_STYLES_SCHEMA_VERSION &&
          !isCanvasDiagramNodeRole(node.role)
        ) {
          reject(
            "unknown-diagram-role",
            `Artifact diagram ${block.blockId} gives node ${node.nodeId} the role ${node.role}; a node role is process, decision, or terminator.`,
          );
        }
      }
      const edges = new Set<string>();
      for (const edge of block.edges) {
        if (edges.has(edge.edgeId)) {
          reject("duplicate-edge-id", `Artifact diagram ${block.blockId} has duplicate edges.`);
        }
        if (!nodes.has(edge.source) || !nodes.has(edge.target)) {
          reject(
            "dangling-edge",
            `Artifact diagram ${block.blockId} has an edge to a missing node.`,
          );
        }
        edges.add(edge.edgeId);
      }
      const groups = new Set<string>();
      const grouped = new Set<string>();
      for (const group of block.groups ?? []) {
        if (groups.has(group.groupId)) {
          reject("duplicate-group-id", `Artifact diagram ${block.blockId} has duplicate groups.`);
        }
        groups.add(group.groupId);
        for (const nodeId of group.nodeIds) {
          if (!nodes.has(nodeId)) {
            reject(
              "dangling-group-member",
              `Artifact diagram ${block.blockId} groups a node it does not hold.`,
            );
          }
          // One boundary per node, so the grouping a reader sees is the one the
          // author meant rather than whichever frame happened to be drawn last.
          if (grouped.has(nodeId)) {
            reject(
              "overlapping-groups",
              `Artifact diagram ${block.blockId} puts one node in more than one group.`,
            );
          }
          grouped.add(nodeId);
        }
      }
      validateDiagramGroupNesting(block, groups);
    }

    if (block.kind === "sequence") validateSequence(block);
    if (block.kind === "state") validateState(block);
    if (block.kind === "er") validateEr(block);
    if (block.kind === "swimlane") validateSwimlane(block);
    if (block.kind === "mindmap") validateMindmap(block);
    if (block.kind === "mockup") validateMockup(block, definition.schemaVersion);
    if (block.kind === "design") {
      validateDesign(block, definition.provenance.mode);
      validateDesignData(block, definition.blocks);
    }
    if (block.kind === "image") validateImageSource(block, definition.provenance.mode);
    if (block.kind === "flow") validateFlow(block, definition.blocks);
    if (block.kind === "deck") validateDeck(block, definition.blocks);
    if (block.kind === "treemap") validateTreemap(block);
    if (block.kind === "heatmap") validateHeatmap(block);
    if (block.kind === "bar-list") validateBarList(block);
    if (block.kind === "comparison-matrix") validateComparisonMatrix(block);
    if (block.kind === "math") validateMath(block);
    if (block.kind === "metric") validateMetric(block);
    if (block.kind === "map") validateMap(block);
    if (block.kind === "whiteboard") validateWhiteboard(block, definition.blocks);
  }
  validateDashboards(definition);
  validateLayoutGroups(definition);
  validatePlacedOnce(definition);
}

/**
 * A dashboard places blocks the document already holds, so every cell must
 * name one, of a kind a dashboard draws at a glance. A dashboard is not one
 * of those kinds, so a grid never nests. A block sits in one cell of one
 * dashboard: drawn twice it would carry two comment markers for one thread
 * and read twice in the export.
 */
function validateDashboards(definition: CanvasDefinition): void {
  const kinds = new Map<string, string>();
  for (const block of definition.blocks) kinds.set(String(block.blockId), block.kind);
  const placed = new Set<string>();
  for (const block of definition.blocks) {
    if (block.kind !== "dashboard") continue;
    if (block.cells.length > CANVAS_MAX_DASHBOARD_CELLS) {
      reject(
        "dashboard-cells-budget-exceeded",
        `Artifact dashboard ${block.blockId} places more than ${String(CANVAS_MAX_DASHBOARD_CELLS)} blocks.`,
      );
    }
    const columns = canvasDashboardColumns(block);
    for (const cell of block.cells) {
      const id = String(cell.blockId);
      const kind = kinds.get(id);
      if (kind === undefined) {
        reject(
          "dangling-dashboard-cell",
          `Artifact dashboard ${block.blockId} places block ${id}, which the artifact does not hold.`,
        );
      }
      if (kind === "tabs" || kind === "columns") {
        reject(
          "nested-layout-group",
          `Artifact dashboard ${block.blockId} cannot place ${kind} ${id}; tabs and columns may hold a dashboard, never the reverse.`,
        );
      }
      if (!isCanvasDashboardCellKind(kind)) {
        reject(
          "dashboard-cell-kind-refused",
          `Artifact dashboard ${block.blockId} cannot place a ${kind} block; it places metric, progress, status, chart, and table blocks.`,
        );
      }
      if (placed.has(id)) {
        reject(
          "duplicate-dashboard-cell",
          `Artifact block ${id} is placed in more than one dashboard cell.`,
        );
      }
      placed.add(id);
      if (cell.span !== undefined && cell.span > columns) {
        reject(
          "dashboard-span-exceeds-columns",
          `Artifact dashboard ${block.blockId} spans ${String(cell.span)} columns on a grid of ${String(columns)}.`,
        );
      }
    }
    if (block.filters !== undefined) validateDashboardFilters(block, definition);
  }
}

/**
 * A dashboard's filters are columns of the one sheet its charts draw from, so
 * a reader's pick means the same rows in every chart it reaches. Charts drawn
 * from no sheet, or from two, leave a filter nothing to agree on, and a column
 * the sheet does not hold, or one named twice, filters nothing.
 */
function validateDashboardFilters(
  block: Extract<CanvasDefinition["blocks"][number], { readonly kind: "dashboard" }>,
  definition: CanvasDefinition,
): void {
  const sheets = canvasDashboardSheets(block, definition.blocks);
  const [ref] = sheets;
  if (ref === undefined || sheets.length > 1) {
    reject(
      "dashboard-filter-refused",
      `Artifact dashboard ${block.blockId} has filters, so its charts must draw from one sheet; they draw from ${String(sheets.length)}.`,
    );
  }
  const sheet = definition.blocks
    .flatMap((candidate) =>
      candidate.kind === "spreadsheet" && String(candidate.blockId) === ref.blockId
        ? candidate.sheets
        : [],
    )
    .find((candidate) => String(candidate.sheetId) === ref.sheetId);
  const named = new Set<string>();
  for (const columnId of block.filters ?? []) {
    const id = String(columnId);
    if (sheet?.columns.some((column) => String(column.id) === id) !== true || named.has(id)) {
      reject(
        "dashboard-filter-refused",
        `Artifact dashboard ${block.blockId} filters by column ${id}, which its sheet does not hold or which it names twice.`,
      );
    }
    named.add(id);
  }
}

/**
 * Tabs and columns arrange blocks the document already holds. A child that
 * names no block would draw an empty pane; a child named twice would draw one
 * block in two places, so a comment on it would have two homes; and a group
 * inside a group would hide a pane behind a pane, which no reader can
 * navigate. A pane or track may hold a dashboard, which a dashboard refuses
 * in return, so nesting stops at tabs or columns, then a dashboard, then its
 * tiles. Each fails closed with its reason.
 */
function validateLayoutGroups(definition: CanvasDefinition): void {
  const kinds = new Map(definition.blocks.map((block) => [String(block.blockId), block]));
  const placed = new Set<string>();
  for (const block of definition.blocks) {
    if (block.kind !== "tabs" && block.kind !== "columns") continue;
    for (const childId of canvasLayoutGroupChildIds(block)) {
      const child = kinds.get(String(childId));
      if (child === undefined) {
        reject(
          "dangling-layout-child",
          `Artifact ${block.kind} ${block.blockId} names block ${childId}, which the document does not hold.`,
        );
      }
      if (isCanvasLayoutGroup(child) || child.kind === "action") {
        reject(
          "nested-layout-group",
          `Artifact ${block.kind} ${block.blockId} holds ${child.kind} ${childId}; tabs and columns never hold tabs, columns, or an action.`,
        );
      }
      if (placed.has(String(childId))) {
        reject(
          "repeated-layout-child",
          `Artifact block ${childId} is placed in more than one tab, track, or group.`,
        );
      }
      placed.add(String(childId));
    }
  }
}

/**
 * Dashboards, tabs, and columns all place blocks by id, and each refuses a
 * block it places twice. Across them the rule is the same: a block is drawn
 * in one place, so its comment marker has one home and an export reads it
 * once. The refusal names the block and both blocks that place it.
 */
function validatePlacedOnce(definition: CanvasDefinition): void {
  const placedBy = new Map<string, CanvasBlock>();
  for (const block of definition.blocks) {
    const childIds =
      block.kind === "dashboard"
        ? block.cells.map((cell) => cell.blockId)
        : block.kind === "tabs" || block.kind === "columns"
          ? canvasLayoutGroupChildIds(block)
          : block.kind === "flow"
            ? block.screens.map((screen) => screen.blockId)
            : block.kind === "deck"
              ? block.slides.map((slide) => slide.blockId)
              : block.kind === "whiteboard"
                ? block.items.flatMap((item) => (item.type === "image" ? [item.imageBlockId] : []))
                : [];
    for (const childId of childIds) {
      const id = String(childId);
      const first = placedBy.get(id);
      // One placer naming a block again is a second frame or variant of the
      // same screen (a flow from Home to About of one design); placed once
      // means one placer, so only a second placer is refused.
      if (first !== undefined && first !== block) {
        reject(
          "block-placed-twice",
          `Artifact block ${id} is placed by both ${first.kind} ${first.blockId} and ${block.kind} ${block.blockId}; a block is placed once.`,
        );
      }
      placedBy.set(id, block);
    }
  }
}

/**
 * A brand is chosen with `theme: "brand"` and holds only values that may be
 * written into a frame's stylesheet. Either half without the other would draw
 * as something the author did not write, so each is refused alone. A running
 * design takes its brand too: the host writes the same checked tokens into
 * the page it serves, ahead of the author's stylesheet.
 */
function validateDesignBrand(block: Extract<CanvasBlock, { readonly kind: "design" }>): void {
  if (block.brand === undefined) {
    if (block.theme === "brand") {
      reject(
        "design-brand-refused",
        `Artifact design ${block.blockId} chooses the brand theme but declares no brand tokens.`,
      );
    }
    return;
  }
  if (block.theme !== "brand") {
    reject(
      "design-brand-refused",
      `Artifact design ${block.blockId} declares brand tokens; choose theme "brand" to draw with them.`,
    );
  }
  // A brand may name a face the design declares, which travels with it.
  const declared = designDeclaredFamilies(block.fonts);
  for (const [name, value] of Object.entries(block.brand)) {
    const refusal = designBrandTokenRefusal(name, value, declared);
    if (refusal !== undefined) {
      reject("design-brand-refused", `Artifact design ${block.blockId} brand ${refusal}.`);
    }
  }
}

/**
 * The kit libraries are written into a page only ahead of its own script, so
 * a design that runs none has nothing to give them, and each is written once.
 */
function validateDesignLibraries(block: Extract<CanvasBlock, { readonly kind: "design" }>): void {
  const libraries = block.libraries ?? [];
  // JSX turns into calls to React, so a design written in it names React.
  if (
    block.frames.some((frame) => canvasDesignMarkupHasJsx(frame.html)) &&
    (block.runsScript !== true || !libraries.includes("react"))
  ) {
    reject(
      "design-library-refused",
      `Artifact design ${block.blockId} has a script written as JSX; set runsScript and name "react" in libraries to run it.`,
    );
  }
  if (libraries.length === 0) return;
  if (block.runsScript !== true) {
    reject(
      "design-library-refused",
      `Artifact design ${block.blockId} names kit libraries but runs no script; set runsScript to use them.`,
    );
  }
  if (new Set(libraries).size !== libraries.length) {
    reject(
      "design-library-refused",
      `Artifact design ${block.blockId} names a kit library twice; name each once.`,
    );
  }
}

/**
 * A group may sit inside another so a region can hold its zones. The parent
 * must be a group of the same diagram, the chain must end at a top-level group
 * rather than loop back on itself, and it may not run deeper than the
 * contract's limit: past that the boundaries stop reading as zones.
 */
function validateDiagramGroupNesting(
  block: Extract<CanvasBlock, { readonly kind: "diagram" }>,
  groupIds: ReadonlySet<string>,
): void {
  const groups = block.groups ?? [];
  const parents = new Map<string, string>();
  for (const group of groups) {
    if (group.parentGroupId === undefined) continue;
    const parent = String(group.parentGroupId);
    if (!groupIds.has(parent)) {
      reject(
        "unknown-diagram-parent-group",
        `Artifact diagram ${block.blockId} nests group ${group.groupId} inside a group it does not hold.`,
      );
    }
    parents.set(String(group.groupId), parent);
  }
  for (const group of groups) {
    const seen = new Set([String(group.groupId)]);
    let depth = 1;
    for (let cursor = parents.get(String(group.groupId)); cursor !== undefined;) {
      if (seen.has(cursor)) {
        reject(
          "diagram-group-nesting-cycle",
          `Artifact diagram ${block.blockId} nests group ${group.groupId} inside itself.`,
        );
      }
      seen.add(cursor);
      depth += 1;
      cursor = parents.get(cursor);
    }
    if (depth > CANVAS_MAX_DIAGRAM_GROUP_DEPTH) {
      reject(
        "diagram-group-depth-exceeded",
        `Artifact diagram ${block.blockId} nests group ${group.groupId} ${String(depth)} levels deep; the limit is ${String(CANVAS_MAX_DIAGRAM_GROUP_DEPTH)}.`,
      );
    }
  }
}

/**
 * Frames are linked by id, so two frames sharing one would make a link land
 * on whichever came first. Markup a sandboxed frame could not draw as written
 * is refused with the reason, so the author can fix it rather than ship a
 * broken screen. Declared assets are checked for what the definition alone
 * can show: a unique id, and a Project file only where the mode has a folder
 * and only as a path that stays inside it. The host still resolves every
 * asset under the thread's authority when the design is drawn; this only
 * tells the author early. A running design is served as the author's own page,
 * so it cannot take the workspace theme, which the reader's renderer writes.
 */
function validateDesign(
  block: Extract<CanvasBlock, { readonly kind: "design" }>,
  mode: CanvasDefinition["provenance"]["mode"],
): void {
  const runsScript = block.runsScript === true;
  if (runsScript && block.theme === "workspace" && block.size !== "document") {
    reject(
      "design-run-refused",
      `Artifact design ${block.blockId} runs script at a device size; leave out theme "workspace" and style it in the design.`,
    );
  }
  // Motion is how long a recording of the running page lasts, so a design
  // that runs nothing has nothing to record.
  if (block.motion !== undefined && !runsScript) {
    reject(
      "design-run-refused",
      `Artifact design ${block.blockId} sets motion but runs no script; set runsScript to animate it.`,
    );
  }
  validateDesignBrand(block);
  validateDesignLibraries(block);
  const assetIds = new Set<string>();
  for (const asset of block.assets ?? []) {
    const id = String(asset.assetId);
    if (assetIds.has(id)) {
      reject(
        "design-asset-refused",
        `Artifact design ${block.blockId} declares the asset ${id} twice.`,
      );
    }
    assetIds.add(id);
    if (asset.source.kind === "generated-image") continue;
    // An inline reply freezes its screenshots when published. Ordinary
    // designs keep their live file references.
    if (asset.source.kind === "kept-image") {
      if (
        mode !== THREAD_ROUTE.text &&
        block.blockId === "inline-visual" &&
        block.size === "document"
      )
        continue;
      reject(
        "design-asset-refused",
        `Artifact design ${block.blockId} asset ${id} names a kept copy; a design names a Project file, a capture, or a generated image.`,
      );
    }
    if (mode === THREAD_ROUTE.text) {
      reject(
        "design-asset-refused",
        asset.source.kind === "project-file"
          ? `Artifact design ${block.blockId} asset ${id} names a Project file. This Project has no folder. Use a generated image.`
          : `Artifact design ${block.blockId} asset ${id} names a captured page. This thread keeps no captures. Use a generated image.`,
      );
    }
    if (asset.source.kind === "browser-capture") continue;
    try {
      canonicalizeWorkRelativePath(asset.source.path);
    } catch (error) {
      if (!(error instanceof WorkConfinementRejected)) throw error;
      reject(
        "design-asset-refused",
        `Artifact design ${block.blockId} asset ${id} path must be relative to the thread's folder and stay inside it.`,
      );
    }
  }
  if (block.styles !== undefined) {
    const refusal = canvasDesignStylesheetRefusal(block.styles, assetIds);
    if (refusal !== undefined) {
      reject("design-markup-refused", `Artifact design ${block.blockId} stylesheet ${refusal}`);
    }
  }
  const frameIds = new Set<string>();
  for (const frame of block.frames) {
    const id = String(frame.frameId);
    if (frameIds.has(id)) {
      reject(
        "duplicate-design-frame-id",
        `Artifact design ${block.blockId} has two frames with the id ${id}.`,
      );
    }
    frameIds.add(id);
    // Drawing a frame's component instances can lengthen it past what was
    // written, so the drawn frame is measured again.
    if (frame.html.length > CANVAS_MAX_DESIGN_MARKUP_LENGTH) {
      reject(
        "design-markup-refused",
        `Artifact design ${block.blockId} frame ${id} draws its component instances past ${String(CANVAS_MAX_DESIGN_MARKUP_LENGTH)} characters; place them fewer times or make them smaller.`,
      );
    }
    const refusal = canvasDesignMarkupRefusal(frame.html, assetIds, runsScript);
    if (refusal !== undefined) {
      reject("design-markup-refused", `Artifact design ${block.blockId} frame ${id} ${refusal}`);
    }
  }
  validateDesignComponents(block, assetIds);
}

/**
 * A running design may read the Canvas's own tables and sheets, each under a
 * name its script asks for. The host writes their values into the page when
 * it is drawn, so each source must be a table or a sheet in this same
 * Canvas, named once, and only a page that runs a script can read them.
 */
function validateDesignData(
  block: Extract<CanvasBlock, { readonly kind: "design" }>,
  blocks: ReadonlyArray<CanvasBlock>,
): void {
  const sources = block.data ?? [];
  if (sources.length === 0) return;
  if (block.runsScript !== true) {
    reject(
      "design-data-refused",
      `Artifact design ${block.blockId} reads tables or sheets but runs no script; set runsScript to read them.`,
    );
  }
  const names = new Set<string>();
  for (const source of sources) {
    if (names.has(source.name)) {
      reject(
        "design-data-refused",
        `Artifact design ${block.blockId} names the data source ${source.name} twice.`,
      );
    }
    names.add(source.name);
    const target = blocks.find((candidate) => candidate.blockId === source.blockId);
    if (target === undefined || (target.kind !== "table" && target.kind !== "spreadsheet")) {
      reject(
        "design-data-refused",
        `Artifact design ${block.blockId} data source ${source.name} must name a table or a sheet in this artifact.`,
      );
    }
  }
}

/**
 * A design's components are static markup with one root and named slots, and
 * every instance in its frames names one of them, never inside another.
 */
function validateDesignComponents(
  block: Extract<CanvasBlock, { readonly kind: "design" }>,
  assetIds: ReadonlySet<string>,
): void {
  const componentIds = new Set<string>();
  for (const component of block.components ?? []) {
    const id = String(component.componentId);
    if (componentIds.has(id)) {
      reject(
        "design-markup-refused",
        `Artifact design ${block.blockId} defines the component ${id} twice.`,
      );
    }
    componentIds.add(id);
    const refusal = designComponentRefusal(component, assetIds);
    if (refusal !== undefined) {
      reject(
        "design-markup-refused",
        `Artifact design ${block.blockId} component ${id} ${refusal}`,
      );
    }
  }
  for (const frame of block.frames) {
    const refusal = designInstancesRefusal(frame.html, componentIds);
    if (refusal !== undefined) {
      reject(
        "design-markup-refused",
        `Artifact design ${block.blockId} frame ${String(frame.frameId)} ${refusal}`,
      );
    }
  }
}

/**
 * An image block's kept copy or Browser capture reaches no further than a
 * design's assets do: a kept copy comes from a folder and Chat has none, and
 * Chat keeps no captures. The host still resolves the picture under the
 * thread's authority each time it is drawn; this only tells the author early.
 */
function validateImageSource(
  block: Extract<CanvasBlock, { readonly kind: "image" }>,
  mode: CanvasDefinition["provenance"]["mode"],
): void {
  if (mode !== THREAD_ROUTE.text) return;
  if (block.keptImage !== undefined) {
    reject(
      "image-source-refused",
      `Artifact image ${block.blockId} names a picture kept from a folder. This Project has no folder. Use a generated image.`,
    );
  }
  if (block.browserCaptureId !== undefined) {
    reject(
      "image-source-refused",
      `Artifact image ${block.blockId} names a captured page. This thread keeps no captures. Use a generated image.`,
    );
  }
}

const FLOW_HOTSPOT_COMPONENTS: ReadonlySet<string> = new Set(CANVAS_FLOW_HOTSPOT_COMPONENTS);

/**
 * A flow places screens the document already holds, so every screen must name
 * a block of a kind it can draw — a mockup, at a variant it declares when it
 * declares any, or one frame of a design that runs no script — and every edge
 * must land on two screens the flow holds. A hotspot names the control a
 * person taps, so it must be a node of the from-screen's mockup from the
 * interactive list: a design screen has no hotspots, and an inert part of a
 * mockup is not a link.
 */
/**
 * A deck presents the document's own blocks, in the order the author chose.
 * Every slide names a block the document holds, of a kind a deck can show;
 * a design slide names its frame, a mockup slide its variant when there are
 * variants. A block is placed once, exactly as a dashboard or flow places
 * its own, so a slide keeps one definition and one comment home.
 */
function validateDeck(
  block: Extract<CanvasBlock, { readonly kind: "deck" }>,
  blocks: ReadonlyArray<CanvasBlock>,
): void {
  const name = `Artifact deck ${block.blockId}`;
  if (block.slides.length > CANVAS_MAX_DECK_SLIDES) {
    reject(
      "deck-slides-budget-exceeded",
      `${name} holds more than ${String(CANVAS_MAX_DECK_SLIDES)} slides.`,
    );
  }
  const kinds = new Map(blocks.map((candidate) => [String(candidate.blockId), candidate.kind]));
  const slideIds = new Set<string>();
  const shown = new Set<string>();
  for (const slide of block.slides) {
    const slideId = String(slide.slideId);
    if (slideIds.has(slideId)) {
      reject("duplicate-deck-slide", `${name} has two slides with the id ${slideId}.`);
    }
    slideIds.add(slideId);
    // Several frames of one design, or variants of one mockup, are several
    // slides; the same view twice is one slide written twice.
    const view = JSON.stringify([
      String(slide.blockId),
      slide.frameId === undefined ? null : String(slide.frameId),
      slide.variantId === undefined ? null : String(slide.variantId),
    ]);
    if (shown.has(view)) {
      reject(
        "duplicate-deck-slide",
        `${name} shows block ${String(slide.blockId)} at the same frame or variant twice.`,
      );
    }
    shown.add(view);
    const kind = kinds.get(String(slide.blockId));
    if (kind === undefined) {
      reject(
        "dangling-deck-slide",
        `${name} shows block ${String(slide.blockId)}, which the artifact does not hold.`,
      );
    }
    if (kind !== undefined && !isCanvasDeckSlideKind(kind)) {
      reject(
        "deck-slide-kind-refused",
        `${name} cannot show a ${kind} block; a slide is a ${CANVAS_DECK_SLIDE_KINDS.join(", ")} block.`,
      );
    }
    const placed = blocks.find((candidate) => String(candidate.blockId) === String(slide.blockId));
    if (placed?.kind === "design") {
      // A design that runs script may be a slide from Canvas version 52, an
      // interactive slide: Present runs it only after the presenter chooses
      // Run, and everywhere else it is its still. Its page is opaque to the
      // host, which cannot set a build's step in it, so it takes no builds.
      if (placed.runsScript === true && slide.builds !== undefined) {
        reject(
          "deck-build-running-slide",
          `${name} builds slide ${String(slide.slideId)}, which shows design ${String(slide.blockId)}; a design that runs script steps through itself, so its slide takes no builds.`,
        );
      }
      if (slide.frameId === undefined) {
        reject(
          "deck-slide-frame-missing",
          `${name} shows design ${String(slide.blockId)} without naming one of its frames.`,
        );
      }
      if (
        slide.frameId !== undefined &&
        !placed.frames.some((frame) => String(frame.frameId) === String(slide.frameId))
      ) {
        reject(
          "deck-slide-frame-missing",
          `${name} shows frame ${String(slide.frameId)}, which design ${String(slide.blockId)} does not hold.`,
        );
      }
    }
    if (placed !== undefined) validateDeckSlideDress(name, slide, placed);
    if (placed?.kind === "mockup") {
      if (placed.variants !== undefined && slide.variantId === undefined) {
        reject(
          "deck-slide-variant-missing",
          `${name} shows mockup ${String(slide.blockId)} without naming one of its variants.`,
        );
      }
      if (
        slide.variantId !== undefined &&
        !placed.variants?.some((variant) => String(variant.variantId) === String(slide.variantId))
      ) {
        reject(
          "deck-slide-variant-missing",
          `${name} shows variant ${String(slide.variantId)}, which mockup ${String(slide.blockId)} does not declare.`,
        );
      }
    }
  }
}

/**
 * A slide's layout, takeaway, and builds fit what it shows. A design slide
 * lays itself out with the kit's classes and states its own takeaway, so it
 * takes neither a layout nor a takeaway; a big number is a metric's value.
 * Every build names an anchor the slide draws, once: a `data-octant-id` in
 * the design's frame, or a node, edge, group, series, or row of a typed
 * block. A build that named nothing would be a step that shows nothing.
 */
function validateDeckSlideDress(
  name: string,
  slide: Extract<CanvasBlock, { readonly kind: "deck" }>["slides"][number],
  placed: CanvasBlock,
): void {
  if (placed.kind === "design" && slide.layout !== undefined) {
    reject(
      "deck-slide-layout-refused",
      `${name} gives design slide ${String(slide.slideId)} a layout; a design slide lays itself out with the slide kit's classes.`,
    );
  }
  if (placed.kind === "design" && slide.takeaway !== undefined) {
    reject(
      "deck-slide-layout-refused",
      `${name} gives design slide ${String(slide.slideId)} a takeaway; write it on the slide itself.`,
    );
  }
  if (slide.layout === "big-number" && placed.kind !== "metric") {
    reject(
      "deck-slide-layout-refused",
      `${name} draws slide ${String(slide.slideId)} as a big number, which shows a metric's value; it shows a ${placed.kind} block.`,
    );
  }
  if (slide.builds === undefined) return;
  const frame =
    placed.kind === "design"
      ? placed.frames.find((candidate) => String(candidate.frameId) === String(slide.frameId))
      : undefined;
  const anchors = canvasDeckBuildAnchors(placed, frame?.html);
  const seen = new Set<string>();
  for (const build of slide.builds) {
    if (seen.has(build.anchor)) {
      reject(
        "duplicate-deck-build",
        `${name} reveals ${build.anchor} twice on slide ${String(slide.slideId)}.`,
      );
    }
    seen.add(build.anchor);
    if (!anchors.has(build.anchor)) {
      reject(
        "deck-build-anchor-missing",
        anchors.size === 0
          ? `${name} builds slide ${String(slide.slideId)}, but a ${placed.kind} slide has nothing to reveal step by step.`
          : `${name} builds ${build.anchor} on slide ${String(slide.slideId)}, which the slide does not draw.`,
      );
    }
  }
}

/**
 * Whether a design frame's markup holds an anchor with this id that links to
 * the screen: `<a id="go" href="#octant-flow:results">`. Attributes are read
 * whole, in either quote style, so `data-id="go"` or the text `id="go"` in a
 * paragraph is not mistaken for the anchor.
 */
function designFrameLinksTo(html: string, id: string, screenId: string): boolean {
  for (const tag of html.matchAll(/<a\b[^>]*>/gi)) {
    const attributes = new Map<string, string>();
    for (const attribute of tag[0].matchAll(
      /([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g,
    )) {
      const name = attribute[1]?.toLowerCase();
      if (name !== undefined)
        attributes.set(name, attribute[2] ?? attribute[3] ?? attribute[4] ?? "");
    }
    if (attributes.get("id") === id && attributes.get("href") === `#octant-flow:${screenId}`) {
      return true;
    }
  }
  return false;
}

function validateFlow(
  block: Extract<CanvasBlock, { readonly kind: "flow" }>,
  blocks: ReadonlyArray<CanvasBlock>,
): void {
  if (block.screens.length > CANVAS_MAX_FLOW_SCREENS) {
    reject(
      "flow-screens-budget-exceeded",
      `Artifact flow ${block.blockId} places more than ${String(CANVAS_MAX_FLOW_SCREENS)} screens.`,
    );
  }
  if (block.edges.length > CANVAS_MAX_FLOW_EDGES) {
    reject(
      "flow-edges-budget-exceeded",
      `Artifact flow ${block.blockId} holds more than ${String(CANVAS_MAX_FLOW_EDGES)} edges.`,
    );
  }
  const byId = new Map(blocks.map((candidate) => [String(candidate.blockId), candidate]));
  const screenIds = new Set<string>();
  const mockupByScreenId = new Map<string, Extract<CanvasBlock, { readonly kind: "mockup" }>>();
  const screensById = new Map<
    string,
    { screen: CanvasFlowScreen; design?: Extract<CanvasBlock, { readonly kind: "design" }> }
  >();
  for (const screen of block.screens) {
    const screenId = String(screen.screenId);
    if (screenIds.has(screenId)) {
      reject(
        "duplicate-flow-screen",
        `Artifact flow ${block.blockId} has two screens with the id ${screenId}.`,
      );
    }
    screenIds.add(screenId);
    const placed = byId.get(String(screen.blockId));
    if (placed === undefined) {
      reject(
        "dangling-flow-screen",
        `Artifact flow ${block.blockId} places block ${String(screen.blockId)}, which the artifact does not hold.`,
      );
    }
    if (placed.kind !== "mockup" && placed.kind !== "design") {
      reject(
        "flow-screen-kind-refused",
        `Artifact flow ${block.blockId} cannot place a ${placed.kind} block; a screen is a mockup or a design.`,
      );
    }
    screensById.set(screenId, {
      screen,
      ...(placed.kind === "design" ? { design: placed } : {}),
    });
    if (placed.kind === "mockup") {
      mockupByScreenId.set(screenId, placed);
      if (placed.variants !== undefined && screen.variantId === undefined) {
        reject(
          "flow-screen-variant-missing",
          `Artifact flow ${block.blockId} places mockup ${String(screen.blockId)} without naming one of its variants.`,
        );
      }
      if (
        screen.variantId !== undefined &&
        !placed.variants?.some((variant) => String(variant.variantId) === String(screen.variantId))
      ) {
        reject(
          "flow-screen-variant-missing",
          `Artifact flow ${block.blockId} places variant ${String(screen.variantId)}, which mockup ${String(screen.blockId)} does not declare.`,
        );
      }
      continue;
    }
    if (placed.runsScript === true) {
      reject(
        "flow-screen-design-refused",
        `Artifact flow ${block.blockId} places design ${String(screen.blockId)}, which runs script; a flow screen is a static frame.`,
      );
    }
    if (screen.frameId === undefined) {
      reject(
        "flow-screen-frame-missing",
        `Artifact flow ${block.blockId} places design ${String(screen.blockId)} without naming one of its frames.`,
      );
    }
    if (
      screen.frameId !== undefined &&
      !placed.frames.some((frame) => String(frame.frameId) === String(screen.frameId))
    ) {
      reject(
        "flow-screen-frame-missing",
        `Artifact flow ${block.blockId} places frame ${String(screen.frameId)}, which design ${String(screen.blockId)} does not hold.`,
      );
    }
  }
  const edgeIds = new Set<string>();
  for (const edge of block.edges) {
    const edgeId = String(edge.edgeId);
    if (edgeIds.has(edgeId)) {
      reject(
        "duplicate-flow-edge",
        `Artifact flow ${block.blockId} has two edges with the id ${edgeId}.`,
      );
    }
    edgeIds.add(edgeId);
    if (!screenIds.has(String(edge.fromScreenId)) || !screenIds.has(String(edge.toScreenId))) {
      reject(
        "dangling-flow-edge",
        `Artifact flow ${block.blockId} has an edge to a screen it does not hold.`,
      );
    }
    if (String(edge.fromScreenId) === String(edge.toScreenId)) {
      reject(
        "flow-edge-self",
        `Artifact flow ${block.blockId} has an edge from a screen to itself.`,
      );
    }
    if (edge.fromNodeId === undefined) continue;
    const fromScreen = screensById.get(String(edge.fromScreenId));
    const mockup = mockupByScreenId.get(String(edge.fromScreenId));
    if (fromScreen === undefined) continue;
    if (mockup !== undefined) {
      const hotspot = mockup.nodes.find((node) => String(node.nodeId) === String(edge.fromNodeId));
      if (hotspot === undefined || !FLOW_HOTSPOT_COMPONENTS.has(hotspot.component)) {
        reject(
          "flow-hotspot-refused",
          `Artifact flow ${block.blockId} edge ${edgeId} names a hotspot the screen's mockup does not offer; a hotspot is a button, list row, navigation item, tab, select, checkbox, or toggle.`,
        );
      }
      continue;
    }
    // A design screen's hotspot is an anchor in its frame's own markup: the
    // author writes <a id="<fromNodeId>" href="#octant-flow:<toScreenId>">, so
    // a finished screen participates in the click-through and the edge stays
    // the authority on where the anchor goes. A rolled-back runtime refuses
    // this edge whole (fail closed), so no schema bump is needed for the
    // widening.
    const design = fromScreen?.design;
    if (design === undefined) {
      reject(
        "flow-hotspot-refused",
        `Artifact flow ${block.blockId} edge ${edgeId} names a hotspot on a screen that is neither a mockup nor a design.`,
      );
    }
    const frame =
      design?.frames.find(
        (authored) => String(authored.frameId) === String(fromScreen.screen.frameId),
      ) ?? undefined;
    if (
      frame === undefined ||
      !designFrameLinksTo(frame.html, String(edge.fromNodeId), String(edge.toScreenId))
    ) {
      reject(
        "flow-hotspot-refused",
        `Artifact flow ${block.blockId} edge ${edgeId} names the anchor ${String(edge.fromNodeId)}, which the screen's design frame does not hold as a link to ${String(edge.toScreenId)}; write <a id="${String(edge.fromNodeId)}" href="#octant-flow:${String(edge.toScreenId)}"> on the element the person taps.`,
      );
    }
  }
  // Callouts pin to a flow's screens: the marker draws on the board node and
  // a comment on it anchors to the screen's node.
  if ((block.annotations ?? []).length > CANVAS_MAX_FLOW_ANNOTATIONS) {
    reject(
      "flow-annotations-budget-exceeded",
      `Artifact flow ${block.blockId} pins more than ${String(CANVAS_MAX_FLOW_ANNOTATIONS)} callouts.`,
    );
  }
  const annotated = new Set<string>();
  for (const annotation of block.annotations ?? []) {
    const id = String(annotation.nodeId);
    if (!screenIds.has(id)) {
      reject(
        "dangling-flow-annotation",
        `Artifact flow ${block.blockId} pins a callout to ${id}, which it does not hold.`,
      );
    }
    if (annotated.has(id)) {
      reject(
        "duplicate-flow-annotation",
        `Artifact flow ${block.blockId} pins two callouts to ${id}.`,
      );
    }
    annotated.add(id);
    if (annotation.note.length > CANVAS_MAX_FLOW_ANNOTATION_LENGTH) {
      reject(
        "mockup-text-budget-exceeded",
        `Artifact flow ${block.blockId} has a callout longer than ${String(CANVAS_MAX_FLOW_ANNOTATION_LENGTH)} characters.`,
      );
    }
  }
}

/**
 * A sequence's messages, activations, and notes name participants and messages
 * by id. A reference that does not resolve, or an activation that runs backward
 * through the message order, would draw a lifeline the author did not write.
 */
function validateSequence(block: Extract<CanvasBlock, { readonly kind: "sequence" }>): void {
  const participants = new Set<string>();
  for (const participant of block.participants) {
    const id = String(participant.participantId);
    if (participants.has(id)) {
      reject("duplicate-node-id", `Artifact sequence ${block.blockId} has duplicate participants.`);
    }
    participants.add(id);
  }
  const messages = new Map<string, number>();
  for (const [index, message] of block.messages.entries()) {
    const id = String(message.messageId);
    if (messages.has(id)) {
      reject("duplicate-edge-id", `Artifact sequence ${block.blockId} has duplicate messages.`);
    }
    if (!participants.has(String(message.from)) || !participants.has(String(message.to))) {
      reject(
        "dangling-edge",
        `Artifact sequence ${block.blockId} has a message to a missing participant.`,
      );
    }
    messages.set(id, index);
  }
  const activations = new Set<string>();
  for (const activation of block.activations ?? []) {
    const id = String(activation.activationId);
    if (activations.has(id)) {
      reject("duplicate-group-id", `Artifact sequence ${block.blockId} has duplicate activations.`);
    }
    activations.add(id);
    if (!participants.has(String(activation.participantId))) {
      reject(
        "dangling-diagram-ref",
        `Artifact sequence ${block.blockId} activates a missing participant.`,
      );
    }
    const start = messages.get(String(activation.startMessageId));
    const end = messages.get(String(activation.endMessageId));
    if (start === undefined || end === undefined || start > end) {
      reject(
        "dangling-diagram-ref",
        `Artifact sequence ${block.blockId} has an activation that does not span its messages in order.`,
      );
    }
  }
  const notes = new Set<string>();
  for (const note of block.notes ?? []) {
    const id = String(note.noteId);
    if (notes.has(id)) {
      reject("duplicate-group-id", `Artifact sequence ${block.blockId} has duplicate notes.`);
    }
    notes.add(id);
    if (note.participantId !== undefined && !participants.has(String(note.participantId))) {
      reject(
        "dangling-diagram-ref",
        `Artifact sequence ${block.blockId} notes a missing participant.`,
      );
    }
    if (note.afterMessageId !== undefined && !messages.has(String(note.afterMessageId))) {
      reject("dangling-diagram-ref", `Artifact sequence ${block.blockId} notes a missing message.`);
    }
  }
}

/**
 * A state's parent and a transition's ends must be states in the same block.
 * Nesting is a parent chain, so a cycle or a chain past the depth budget would
 * draw a box inside itself.
 */
function validateState(block: Extract<CanvasBlock, { readonly kind: "state" }>): void {
  const states = new Map<
    string,
    { readonly role?: "initial" | "final"; readonly parentId?: string }
  >();
  for (const state of block.states) {
    const id = String(state.stateId);
    if (states.has(id)) {
      reject("duplicate-node-id", `Artifact state diagram ${block.blockId} has duplicate states.`);
    }
    states.set(id, {
      ...(state.role === undefined ? {} : { role: state.role }),
      ...(state.parentId === undefined ? {} : { parentId: String(state.parentId) }),
    });
  }
  for (const [id, state] of states) {
    if (state.parentId === undefined) continue;
    const parent = states.get(state.parentId);
    if (parent === undefined) {
      reject(
        "dangling-diagram-ref",
        `Artifact state diagram ${block.blockId} nests a state it does not hold.`,
      );
    }
    if (parent.role === "initial" || parent.role === "final") {
      reject(
        "dangling-diagram-ref",
        `Artifact state diagram ${block.blockId} nests a state inside an initial or final state.`,
      );
    }
    const seen = new Set<string>([id]);
    let current: string | undefined = state.parentId;
    let depth = 1;
    while (current !== undefined) {
      if (seen.has(current)) {
        reject(
          "state-nesting-cycle",
          `Artifact state diagram ${block.blockId} nests a state inside itself.`,
        );
      }
      seen.add(current);
      depth += 1;
      if (depth > CANVAS_MAX_DEPTH) {
        reject(
          "depth-budget-exceeded",
          `Artifact state diagram ${block.blockId} nests states deeper than ${CANVAS_MAX_DEPTH}.`,
        );
      }
      current = states.get(current)?.parentId;
    }
  }
  const transitions = new Set<string>();
  for (const transition of block.transitions) {
    const id = String(transition.transitionId);
    if (transitions.has(id)) {
      reject(
        "duplicate-edge-id",
        `Artifact state diagram ${block.blockId} has duplicate transitions.`,
      );
    }
    transitions.add(id);
    if (!states.has(String(transition.source)) || !states.has(String(transition.target))) {
      reject(
        "dangling-edge",
        `Artifact state diagram ${block.blockId} has a transition to a missing state.`,
      );
    }
  }
}

/**
 * An entity-relationship block names each entity by id, and every relationship
 * must land on two entities the block holds. An attribute id repeats only
 * within its own entity, and the per-entity attribute list is bounded, so a
 * schema that exceeds either would draw a table the picture cannot carry.
 */
function validateEr(block: Extract<CanvasBlock, { readonly kind: "er" }>): void {
  const entities = new Set<string>();
  for (const entity of block.entities) {
    const id = String(entity.entityId);
    if (entities.has(id)) {
      reject(
        "duplicate-node-id",
        `Artifact entity relationship ${block.blockId} has duplicate entities.`,
      );
    }
    entities.add(id);
    if (entity.attributes.length > CANVAS_MAX_ER_ATTRIBUTES_PER_ENTITY) {
      reject(
        "er-attribute-budget-exceeded",
        `Artifact entity relationship ${block.blockId} has an entity with more than ${String(CANVAS_MAX_ER_ATTRIBUTES_PER_ENTITY)} attributes.`,
      );
    }
    const attributes = new Set<string>();
    for (const attribute of entity.attributes) {
      const attributeId = String(attribute.attributeId);
      if (attributes.has(attributeId)) {
        reject(
          "duplicate-er-attribute-id",
          `Artifact entity relationship ${block.blockId} repeats an attribute.`,
        );
      }
      attributes.add(attributeId);
    }
  }
  const relationships = new Set<string>();
  for (const relationship of block.relationships) {
    const id = String(relationship.relationshipId);
    if (relationships.has(id)) {
      reject(
        "duplicate-edge-id",
        `Artifact entity relationship ${block.blockId} has duplicate relationships.`,
      );
    }
    relationships.add(id);
    if (!entities.has(String(relationship.source)) || !entities.has(String(relationship.target))) {
      reject(
        "dangling-edge",
        `Artifact entity relationship ${block.blockId} has a relationship to a missing entity.`,
      );
    }
  }
}

/**
 * A swimlane's steps name the lane they sit in, and every connection must land
 * on two steps the block holds. A lane order past the lane budget or a step on
 * a lane the block does not declare would draw a band nobody ordered.
 */
function validateSwimlane(block: Extract<CanvasBlock, { readonly kind: "swimlane" }>): void {
  if (block.lanes.length > CANVAS_MAX_SWIMLANE_LANES) {
    reject(
      "swimlane-lanes-budget-exceeded",
      `Artifact swimlane ${block.blockId} has more than ${String(CANVAS_MAX_SWIMLANE_LANES)} lanes.`,
    );
  }
  const lanes = new Set<string>();
  for (const lane of block.lanes) {
    const id = String(lane.laneId);
    if (lanes.has(id)) {
      reject("duplicate-swimlane-lane-id", `Artifact swimlane ${block.blockId} repeats a lane.`);
    }
    lanes.add(id);
  }
  const steps = new Set<string>();
  for (const step of block.steps) {
    const id = String(step.stepId);
    if (steps.has(id)) {
      reject("duplicate-node-id", `Artifact swimlane ${block.blockId} has duplicate steps.`);
    }
    if (!lanes.has(String(step.laneId))) {
      reject(
        "unknown-swimlane-lane",
        `Artifact swimlane ${block.blockId} places a step in a lane it does not hold.`,
      );
    }
    steps.add(id);
  }
  const connections = new Set<string>();
  for (const connection of block.connections) {
    const id = String(connection.connectionId);
    if (connections.has(id)) {
      reject("duplicate-edge-id", `Artifact swimlane ${block.blockId} has duplicate connections.`);
    }
    connections.add(id);
    if (!steps.has(String(connection.source)) || !steps.has(String(connection.target))) {
      reject(
        "dangling-edge",
        `Artifact swimlane ${block.blockId} has a connection to a missing step.`,
      );
    }
  }
}

/**
 * A mind map is one root over topics that name their parent. A second root, a
 * parent the block does not hold, a cycle, a chain past the depth budget, or a
 * note past its length would each draw a map the data does not support.
 */
function validateMindmap(block: Extract<CanvasBlock, { readonly kind: "mindmap" }>): void {
  const parents = new Map<string, string | undefined>();
  for (const node of block.nodes) {
    const id = String(node.nodeId);
    if (parents.has(id)) {
      reject("duplicate-node-id", `Artifact mind map ${block.blockId} has duplicate topics.`);
    }
    if (node.note !== undefined && node.note.length > CANVAS_MAX_MINDMAP_NOTE_LENGTH) {
      reject(
        "mindmap-note-budget-exceeded",
        `Artifact mind map ${block.blockId} has a note longer than ${String(CANVAS_MAX_MINDMAP_NOTE_LENGTH)} characters.`,
      );
    }
    parents.set(id, node.parentId === undefined ? undefined : String(node.parentId));
  }
  let roots = 0;
  for (const [_id, parentId] of parents) {
    if (parentId === undefined) {
      roots += 1;
      continue;
    }
    if (!parents.has(parentId)) {
      reject(
        "dangling-mindmap-parent",
        `Artifact mind map ${block.blockId} nests a topic it does not hold.`,
      );
    }
  }
  // One root: a forest is not a map a reader can follow from a single topic.
  if (parents.size > 0 && roots !== 1) {
    reject("mindmap-roots", `Artifact mind map ${block.blockId} does not have exactly one root.`);
  }
  for (const [id, parentId] of parents) {
    const seen = new Set<string>([id]);
    let current = parentId;
    let depth = 1;
    while (current !== undefined) {
      if (seen.has(current)) {
        reject(
          "mindmap-nesting-cycle",
          `Artifact mind map ${block.blockId} nests a topic inside itself.`,
        );
      }
      seen.add(current);
      depth += 1;
      if (depth > CANVAS_MAX_DEPTH) {
        reject(
          "depth-budget-exceeded",
          `Artifact mind map ${block.blockId} nests topics deeper than ${CANVAS_MAX_DEPTH}.`,
        );
      }
      current = parents.get(current);
    }
  }
}

// Which components draw each optional node field. A field on any other
// component would be stored but never drawn, so the author is told instead.
const MOCKUP_FIELD_COMPONENTS: ReadonlyArray<{
  readonly field: keyof CanvasMockupNode;
  readonly components: ReadonlyArray<CanvasMockupComponent>;
}> = [
  { field: "on", components: ["toggle", "checkbox", "list-row"] },
  { field: "value", components: ["form-field", "select", "search", "hero"] },
  { field: "tone", components: ["button", "badge", "toast"] },
  { field: "icon", components: ["icon", "button", "list-row"] },
  { field: "columns", components: ["table"] },
  { field: "rows", components: ["table"] },
  { field: "gridColumns", components: ["grid"] },
];

/**
 * What the mockup library added: a field belongs to the components that read
 * it (a progress reading to progress, slider, and stepper; a defId to an
 * instance), and a reusable definition is a small fixed subtree placed by
 * instances. A definition is unique and within its budgets, its nodes count
 * against the block's own node budget, it has exactly one top-level node (the
 * one an instance places), every parent it names is its own node, and it
 * never holds an instance, so a placed tree is acyclic by construction. Node
 * ids are unique across the screen and every definition, so a callout, a
 * comment, or a flow hotspot names exactly one node. An instance draws its
 * definition and nothing else, so it names one and holds no children.
 */
function validateMockupLibrary(block: Extract<CanvasBlock, { readonly kind: "mockup" }>): void {
  const name = `Artifact mockup ${block.blockId}`;
  const progressComponents = new Set(["progress", "slider", "stepper"]);
  const checkFields = (node: CanvasMockupNode, where: string): void => {
    const id = String(node.nodeId);
    if (node.progress !== undefined && !progressComponents.has(node.component)) {
      reject(
        "mockup-field-refused",
        `${where} gives ${node.component} ${id} a progress reading; only progress, slider, and stepper take one.`,
      );
    }
    if (node.defId !== undefined && node.component !== "instance") {
      reject(
        "mockup-field-refused",
        `${where} gives ${node.component} ${id} a definition reference; only an instance takes one.`,
      );
    }
  };
  for (const node of block.nodes) checkFields(node, name);

  const defIds = new Set<string>();
  const nodeIds = new Set(block.nodes.map((node) => String(node.nodeId)));
  let definitionNodes = 0;
  const definitions = block.definitions ?? [];
  if (definitions.length > CANVAS_MAX_MOCKUP_DEFINITIONS) {
    reject(
      "mockup-definitions-budget-exceeded",
      `${name} declares more than ${String(CANVAS_MAX_MOCKUP_DEFINITIONS)} reusable components.`,
    );
  }
  for (const definition of definitions) {
    const defId = String(definition.defId);
    const where = `${name} component ${defId}`;
    if (defIds.has(defId)) {
      reject("duplicate-mockup-definition", `${name} declares component ${defId} twice.`);
    }
    defIds.add(defId);
    if (definition.nodes.length > CANVAS_MAX_MOCKUP_DEFINITION_NODES) {
      reject(
        "mockup-definitions-budget-exceeded",
        `${where} holds more than ${String(CANVAS_MAX_MOCKUP_DEFINITION_NODES)} nodes.`,
      );
    }
    definitionNodes += definition.nodes.length;
    const parents = new Map<string, string | undefined>();
    for (const node of definition.nodes) {
      const id = String(node.nodeId);
      if (nodeIds.has(id)) {
        reject(
          "duplicate-node-id",
          `${where} reuses node id ${id}; every node of a mockup, on its screen or in a component, has its own id.`,
        );
      }
      nodeIds.add(id);
      parents.set(id, node.parentId === undefined ? undefined : String(node.parentId));
      if (node.component === "instance") {
        reject(
          "mockup-definition-nested",
          `${where} places an instance; a reusable component holds a plain subtree.`,
        );
      }
      if (node.variantId !== undefined) {
        reject(
          "mockup-field-refused",
          `${where} gives ${id} a variant; a component follows the variant of the screen that places it.`,
        );
      }
      if (
        node.label.length > CANVAS_MAX_MOCKUP_TEXT_LENGTH ||
        (node.value !== undefined && node.value.length > CANVAS_MAX_MOCKUP_TEXT_LENGTH)
      ) {
        reject(
          "mockup-text-budget-exceeded",
          `${where} has text longer than ${CANVAS_MAX_MOCKUP_TEXT_LENGTH} characters.`,
        );
      }
      for (const rule of MOCKUP_FIELD_COMPONENTS) {
        if (node[rule.field] !== undefined && !rule.components.includes(node.component)) {
          reject(
            "mockup-field-refused",
            `${where} gives ${node.component} ${id} the ${rule.field} field; only ${rule.components.join(", ")} draw it.`,
          );
        }
      }
      checkFields(node, where);
    }
    if ([...parents.values()].filter((parent) => parent === undefined).length !== 1) {
      reject(
        "mockup-definition-shape",
        `${where} needs exactly one top-level node: the one an instance places.`,
      );
    }
    for (const [id, parentId] of parents) {
      if (parentId !== undefined && !parents.has(parentId)) {
        reject(
          "dangling-mockup-parent",
          `${where} nests ${id} under a node the component does not hold.`,
        );
      }
      const seen = new Set<string>([id]);
      for (let current = parentId; current !== undefined; current = parents.get(current)) {
        if (seen.has(current)) {
          reject("mockup-nesting-cycle", `${where} nests a node inside itself.`);
        }
        seen.add(current);
      }
    }
  }
  if (block.nodes.length + definitionNodes > CANVAS_MAX_MOCKUP_NODES) {
    reject(
      "mockup-node-budget-exceeded",
      `${name} holds more than ${String(CANVAS_MAX_MOCKUP_NODES)} nodes across its screen and its components.`,
    );
  }
  for (const node of block.nodes) {
    if (node.component !== "instance") continue;
    const id = String(node.nodeId);
    if (node.defId === undefined || !defIds.has(String(node.defId))) {
      reject(
        "dangling-mockup-definition",
        node.defId === undefined
          ? `${name} instance ${id} names no component to place.`
          : `${name} places component ${String(node.defId)}, which the block does not define.`,
      );
    }
    if (block.nodes.some((child) => String(child.parentId) === id)) {
      reject(
        "mockup-definition-shape",
        `${name} instance ${id} holds children; an instance draws its component and nothing else.`,
      );
    }
  }
}

/**
 * A mockup's nodes name their parent. A chain longer than the depth limit, a
 * parent the block does not hold, or a cycle would draw a screen inside itself.
 * A document declaring a version before the catalog keeps the version-3
 * bounds, so a runtime rolled back to it still reads every screen it accepted.
 * Variants, callouts, and node fields must name what the block holds and what
 * its components draw.
 */
function validateMockup(
  block: Extract<CanvasBlock, { readonly kind: "mockup" }>,
  declared: number,
): void {
  const catalog = declared >= CANVAS_MOCKUP_CATALOG_SCHEMA_VERSION;
  validateMockupLibrary(block);
  const maxDepth = catalog ? CANVAS_MAX_MOCKUP_DEPTH : CANVAS_MOCKUP_LEGACY_MAX_DEPTH;
  const maxNodes = catalog ? CANVAS_MAX_MOCKUP_NODES : CANVAS_MOCKUP_LEGACY_MAX_NODES;
  const name = `Artifact mockup ${block.blockId}`;
  if (block.title.length > CANVAS_MAX_MOCKUP_TEXT_LENGTH) {
    reject(
      "mockup-text-budget-exceeded",
      `${name} has a title longer than ${CANVAS_MAX_MOCKUP_TEXT_LENGTH} characters.`,
    );
  }
  if (block.nodes.length > maxNodes) {
    reject("mockup-node-budget-exceeded", `${name} has more than ${maxNodes} nodes.`);
  }
  if ((block.device === "custom") !== (block.size !== undefined)) {
    reject(
      "mockup-size-mismatch",
      block.device === "custom"
        ? `${name} uses a custom device without a size.`
        : `${name} gives the ${block.device} preset a size; only a custom device takes one.`,
    );
  }
  const variantIds = new Set<string>();
  for (const variant of block.variants ?? []) {
    if (variantIds.has(String(variant.variantId))) {
      reject("duplicate-mockup-variant", `${name} declares variant ${variant.variantId} twice.`);
    }
    variantIds.add(String(variant.variantId));
  }
  const nodes = new Map<string, string | undefined>();
  for (const node of block.nodes) {
    const id = String(node.nodeId);
    if (nodes.has(id)) {
      reject("duplicate-node-id", `${name} has duplicate nodes.`);
    }
    if (
      node.label.length > CANVAS_MAX_MOCKUP_TEXT_LENGTH ||
      (node.value !== undefined && node.value.length > CANVAS_MAX_MOCKUP_TEXT_LENGTH)
    ) {
      reject(
        "mockup-text-budget-exceeded",
        `${name} has text longer than ${CANVAS_MAX_MOCKUP_TEXT_LENGTH} characters.`,
      );
    }
    // Version 3 admitted `on` on any node, and a stored screen must stay
    // revisable, so the component rules bind only catalog documents.
    for (const rule of catalog ? MOCKUP_FIELD_COMPONENTS : []) {
      if (node[rule.field] !== undefined && !rule.components.includes(node.component)) {
        reject(
          "mockup-field-refused",
          `${name} gives ${node.component} ${id} the ${rule.field} field; only ${rule.components.join(", ")} draw it.`,
        );
      }
    }
    if (node.component === "table") {
      const width = node.columns?.length ?? 0;
      if (width === 0 || (node.rows ?? []).some((row) => row.length !== width)) {
        reject(
          "mockup-table-shape",
          `${name} table ${id} needs columns, and one cell per column in every row.`,
        );
      }
    }
    if (node.variantId !== undefined) {
      if (node.parentId !== undefined) {
        reject(
          "mockup-field-refused",
          `${name} gives nested node ${id} a variant; only a top-level node names one, and its children follow it.`,
        );
      }
      if (!variantIds.has(String(node.variantId))) {
        reject("unknown-mockup-variant", `${name} draws ${id} in a variant it does not declare.`);
      }
    } else if (node.parentId === undefined && variantIds.size > 0) {
      reject(
        "unknown-mockup-variant",
        `${name} declares variants, so top-level node ${id} must name one.`,
      );
    }
    nodes.set(id, node.parentId === undefined ? undefined : String(node.parentId));
  }
  for (const [id, parentId] of nodes) {
    if (parentId !== undefined && !nodes.has(parentId)) {
      reject("dangling-mockup-parent", `${name} nests a node it does not hold.`);
    }
    const seen = new Set<string>([id]);
    let current = parentId;
    let depth = 1;
    while (current !== undefined) {
      if (seen.has(current)) {
        reject("mockup-nesting-cycle", `${name} nests a node inside itself.`);
      }
      seen.add(current);
      depth += 1;
      if (depth > maxDepth) {
        reject("mockup-depth-exceeded", `${name} nests nodes deeper than ${maxDepth}.`);
      }
      current = nodes.get(current);
    }
  }
  const annotated = new Set<string>();
  for (const annotation of block.annotations ?? []) {
    const id = String(annotation.nodeId);
    if (!nodes.has(id)) {
      reject(
        "dangling-mockup-annotation",
        `${name} pins a callout to ${id}, which it does not hold.`,
      );
    }
    if (annotated.has(id)) {
      reject("duplicate-mockup-annotation", `${name} pins two callouts to ${id}.`);
    }
    annotated.add(id);
    if (annotation.note.length > CANVAS_MAX_MOCKUP_NOTE_LENGTH) {
      reject(
        "mockup-text-budget-exceeded",
        `${name} has a callout longer than ${CANVAS_MAX_MOCKUP_NOTE_LENGTH} characters.`,
      );
    }
  }
}

/**
 * A plan's phases and tasks are referenced by id: tasks name their phase and
 * the tasks they wait on. Every reference must resolve inside the block, and
 * dependencies must not loop, or the checklist, the kanban, and the
 * dependency view would each draw a different, impossible plan.
 */
export function validateCanvasPlanGraph(
  block: Extract<CanvasBlock, { readonly kind: "plan" }>,
): void {
  const phases = new Set<string>();
  for (const phase of block.phases) {
    if (phases.has(phase.phaseId)) {
      reject("duplicate-plan-phase-id", `Artifact plan ${block.blockId} has duplicate phases.`);
    }
    phases.add(phase.phaseId);
  }
  const tasks = new Map<string, ReadonlyArray<string>>();
  for (const task of block.tasks) {
    if (tasks.has(task.taskId)) {
      reject("duplicate-plan-task-id", `Artifact plan ${block.blockId} has duplicate tasks.`);
    }
    if (!phases.has(task.phaseId)) {
      reject("unknown-plan-phase", `Artifact plan ${block.blockId} has a task in a missing phase.`);
    }
    tasks.set(task.taskId, task.dependsOn ?? []);
  }
  for (const [taskId, dependsOn] of tasks) {
    for (const dependency of dependsOn) {
      if (dependency === taskId || !tasks.has(dependency)) {
        reject(
          "dangling-plan-dependency",
          `Artifact plan ${block.blockId} has a task waiting on a task it does not hold.`,
        );
      }
    }
  }
  // Depth-first walk with an on-path set: meeting a task already on the
  // current path means the dependencies loop.
  const settled = new Set<string>();
  const onPath = new Set<string>();
  const visit = (taskId: string): void => {
    if (settled.has(taskId)) return;
    if (onPath.has(taskId)) {
      reject("plan-dependency-cycle", `Artifact plan ${block.blockId} has circular dependencies.`);
    }
    onPath.add(taskId);
    for (const dependency of tasks.get(taskId) ?? []) visit(dependency);
    onPath.delete(taskId);
    settled.add(taskId);
  };
  for (const taskId of tasks.keys()) visit(taskId);
}

/**
 * A treemap is one root over leaves that carry every declared measure. A
 * group's reading is the sum of its children, so a group carrying its own
 * value, a leaf missing one, a dangling parent, a cycle, or a chain past the
 * depth budget would each draw a picture the data does not support. Sizes are
 * areas, so every value must be finite and not negative.
 */
function validateTreemap(block: Extract<CanvasBlock, { readonly kind: "treemap" }>): void {
  if (block.nodes.length > CANVAS_MAX_TREEMAP_LEAVES) {
    reject(
      "node-budget-exceeded",
      `Artifact treemap ${block.blockId} has more than ${String(CANVAS_MAX_TREEMAP_LEAVES)} nodes.`,
    );
  }
  const measures = new Set<string>();
  for (const measure of block.measures) {
    const id = String(measure.measureId);
    if (measures.has(id)) {
      reject("duplicate-measure-id", `Artifact treemap ${block.blockId} has duplicate measures.`);
    }
    measures.add(id);
  }
  if (!measures.has(String(block.sizeBy))) {
    reject(
      "unknown-treemap-measure",
      `Artifact treemap ${block.blockId} sizes by a measure it does not declare.`,
    );
  }
  if (!measures.has(String(block.colorBy))) {
    reject(
      "unknown-treemap-measure",
      `Artifact treemap ${block.blockId} colours by a measure it does not declare.`,
    );
  }

  const parents = new Map<string, string | undefined>();
  const valued = new Set<string>();
  for (const node of block.nodes) {
    const id = String(node.nodeId);
    if (parents.has(id)) {
      reject("duplicate-node-id", `Artifact treemap ${block.blockId} has duplicate nodes.`);
    }
    if (node.values !== undefined) valued.add(id);
    parents.set(id, node.parentId === undefined ? undefined : String(node.parentId));
  }

  const childrenOf = new Map<string, string[]>();
  let roots = 0;
  for (const [id, parentId] of parents) {
    if (parentId === undefined) {
      roots += 1;
      continue;
    }
    if (!parents.has(parentId)) {
      reject(
        "dangling-treemap-parent",
        `Artifact treemap ${block.blockId} nests a node it does not hold.`,
      );
    }
    const siblings = childrenOf.get(parentId) ?? [];
    siblings.push(id);
    childrenOf.set(parentId, siblings);
  }
  // One root: a forest draws no single whole to read.
  if (roots !== 1) {
    reject("treemap-roots", `Artifact treemap ${block.blockId} does not have exactly one root.`);
  }

  for (const [id, parentId] of parents) {
    const seen = new Set<string>([id]);
    let current = parentId;
    let depth = 1;
    while (current !== undefined) {
      if (seen.has(current)) {
        reject(
          "treemap-nesting-cycle",
          `Artifact treemap ${block.blockId} nests a node inside itself.`,
        );
      }
      seen.add(current);
      depth += 1;
      if (depth > CANVAS_MAX_TREEMAP_DEPTH) {
        reject(
          "depth-budget-exceeded",
          `Artifact treemap ${block.blockId} nests deeper than ${String(CANVAS_MAX_TREEMAP_DEPTH)}.`,
        );
      }
      current = parents.get(current);
    }
  }

  // Values sit on leaves; a group sums its children, so it carries none.
  for (const id of parents.keys()) {
    const isLeaf = (childrenOf.get(id)?.length ?? 0) === 0;
    const carriesValues = valued.has(id);
    if (isLeaf && !carriesValues) {
      reject(
        "treemap-value-placement",
        `Artifact treemap ${block.blockId} has a leaf with no value.`,
      );
    }
    if (!isLeaf && carriesValues) {
      reject(
        "treemap-value-placement",
        `Artifact treemap ${block.blockId} puts a value on a group it sums instead.`,
      );
    }
  }

  for (const node of block.nodes) {
    const values = node.values;
    if (values === undefined) continue;
    for (const [key, value] of Object.entries(values)) {
      if (!measures.has(key)) {
        reject(
          "unknown-treemap-measure",
          `Artifact treemap ${block.blockId} carries a value for a measure it does not declare.`,
        );
      }
      if (!Number.isFinite(value) || value < 0) {
        reject(
          "treemap-negative-value",
          `Artifact treemap ${block.blockId} has a value that is negative or not finite.`,
        );
      }
    }
    for (const measure of measures) {
      if (!Object.prototype.hasOwnProperty.call(values, measure)) {
        reject(
          "treemap-value-placement",
          `Artifact treemap ${block.blockId} has a leaf missing a declared measure.`,
        );
      }
    }
  }
}

/**
 * A heatmap's cells name their row and column by id, and a calendar lists one
 * reading per date. A cell on a missing axis, a coordinate listed twice, a
 * repeated date, a note past its length, or a grid past its row, column, cell,
 * or day budget would each draw a picture the data does not support.
 */
function validateHeatmap(block: Extract<CanvasBlock, { readonly kind: "heatmap" }>): void {
  if (block.layout === "matrix") {
    if (block.rows.length > CANVAS_MAX_HEATMAP_ROWS) {
      reject(
        "heatmap-rows-budget-exceeded",
        `Artifact heatmap ${block.blockId} has more than ${String(CANVAS_MAX_HEATMAP_ROWS)} rows.`,
      );
    }
    if (block.columns.length > CANVAS_MAX_HEATMAP_COLUMNS) {
      reject(
        "heatmap-columns-budget-exceeded",
        `Artifact heatmap ${block.blockId} has more than ${String(CANVAS_MAX_HEATMAP_COLUMNS)} columns.`,
      );
    }
    if (block.cells.length > CANVAS_MAX_HEATMAP_CELLS) {
      reject(
        "heatmap-cells-budget-exceeded",
        `Artifact heatmap ${block.blockId} has more than ${String(CANVAS_MAX_HEATMAP_CELLS)} cells.`,
      );
    }
    const rows = new Set<string>();
    for (const row of block.rows) {
      const id = String(row.rowId);
      if (rows.has(id)) {
        reject("duplicate-heatmap-row-id", `Artifact heatmap ${block.blockId} repeats a row.`);
      }
      rows.add(id);
    }
    const columns = new Set<string>();
    for (const column of block.columns) {
      const id = String(column.columnId);
      if (columns.has(id)) {
        reject(
          "duplicate-heatmap-column-id",
          `Artifact heatmap ${block.blockId} repeats a column.`,
        );
      }
      columns.add(id);
    }
    const coordinates = new Set<string>();
    for (const cell of block.cells) {
      if (!rows.has(String(cell.rowId))) {
        reject(
          "unknown-heatmap-row",
          `Artifact heatmap ${block.blockId} has a cell on a row it does not hold.`,
        );
      }
      if (!columns.has(String(cell.columnId))) {
        reject(
          "unknown-heatmap-column",
          `Artifact heatmap ${block.blockId} has a cell on a column it does not hold.`,
        );
      }
      const coordinate = `${String(cell.rowId)}\u0000${String(cell.columnId)}`;
      if (coordinates.has(coordinate)) {
        reject(
          "duplicate-heatmap-cell",
          `Artifact heatmap ${block.blockId} lists one coordinate more than once.`,
        );
      }
      coordinates.add(coordinate);
      if (cell.note !== undefined && cell.note.length > CANVAS_MAX_HEATMAP_NOTE_LENGTH) {
        reject(
          "heatmap-note-budget-exceeded",
          `Artifact heatmap ${block.blockId} has a note longer than ${String(CANVAS_MAX_HEATMAP_NOTE_LENGTH)} characters.`,
        );
      }
    }
    return;
  }

  if (block.days.length > CANVAS_MAX_HEATMAP_DAYS) {
    reject(
      "heatmap-days-budget-exceeded",
      `Artifact heatmap ${block.blockId} has more than ${String(CANVAS_MAX_HEATMAP_DAYS)} days.`,
    );
  }
  const orderedDates = block.days.map((day) => day.date).sort();
  const firstDate = orderedDates[0];
  const lastDate = orderedDates[orderedDates.length - 1];
  if (firstDate !== undefined && lastDate !== undefined) {
    // The picture fills the days between the first and last reading, so a span
    // past the day budget would draw more days than the block may declare.
    const span =
      (Date.parse(`${lastDate}T00:00:00.000Z`) - Date.parse(`${firstDate}T00:00:00.000Z`)) /
        86_400_000 +
      1;
    if (span > CANVAS_MAX_HEATMAP_DAYS) {
      reject(
        "heatmap-days-budget-exceeded",
        `Artifact heatmap ${block.blockId} spans more than ${String(CANVAS_MAX_HEATMAP_DAYS)} days.`,
      );
    }
  }
  const dates = new Set<string>();
  for (const day of block.days) {
    if (dates.has(day.date)) {
      reject("duplicate-heatmap-date", `Artifact heatmap ${block.blockId} repeats a date.`);
    }
    dates.add(day.date);
    if (day.note !== undefined && day.note.length > CANVAS_MAX_HEATMAP_NOTE_LENGTH) {
      reject(
        "heatmap-note-budget-exceeded",
        `Artifact heatmap ${block.blockId} has a note longer than ${String(CANVAS_MAX_HEATMAP_NOTE_LENGTH)} characters.`,
      );
    }
  }
}

/**
 * A bar list is a ranking of magnitudes. A repeated label would draw one entry
 * twice, a row past the row budget would draw a list longer than the block may
 * declare, and a negative value has no bar length, so each is refused. The
 * sort order is not validated: largest-first is the default the renderer
 * applies, and the person may reverse it as view state.
 */
function validateBarList(block: Extract<CanvasBlock, { readonly kind: "bar-list" }>): void {
  if (block.rows.length > CANVAS_MAX_BAR_LIST_ROWS) {
    reject(
      "bar-list-rows-budget-exceeded",
      `Artifact bar list ${block.blockId} has more than ${String(CANVAS_MAX_BAR_LIST_ROWS)} rows.`,
    );
  }
  const labels = new Set<string>();
  for (const row of block.rows) {
    if (labels.has(row.label)) {
      reject(
        "duplicate-bar-list-label",
        `Artifact bar list ${block.blockId} lists one label more than once.`,
      );
    }
    labels.add(row.label);
    if (!Number.isFinite(row.value) || row.value < 0) {
      reject(
        "bar-list-negative-value",
        `Artifact bar list ${block.blockId} has a value that is negative or not finite.`,
      );
    }
    if (
      row.secondaryValue !== undefined &&
      (!Number.isFinite(row.secondaryValue) || row.secondaryValue < 0)
    ) {
      reject(
        "bar-list-negative-value",
        `Artifact bar list ${block.blockId} has a second value that is negative or not finite.`,
      );
    }
  }
}

/**
 * A comparison matrix names its options and criteria by id. Both share the
 * node anchor a comment lands on, so one id may name only one row or column. A
 * cell on a missing option or criterion, a coordinate listed twice, a
 * recommendation of an option the matrix does not hold, and a score outside a
 * declared range would each draw a decision the data does not support. The
 * weighted score is not checked against the recommendation: the author may
 * recommend an option the arithmetic does not favour, and the screen shows both.
 */
function validateComparisonMatrix(
  block: Extract<CanvasBlock, { readonly kind: "comparison-matrix" }>,
): void {
  if (block.options.length > CANVAS_MAX_MATRIX_OPTIONS) {
    reject(
      "matrix-options-budget-exceeded",
      `Artifact comparison matrix ${block.blockId} has more than ${String(CANVAS_MAX_MATRIX_OPTIONS)} options.`,
    );
  }
  if (block.criteria.length > CANVAS_MAX_MATRIX_CRITERIA) {
    reject(
      "matrix-criteria-budget-exceeded",
      `Artifact comparison matrix ${block.blockId} has more than ${String(CANVAS_MAX_MATRIX_CRITERIA)} criteria.`,
    );
  }
  if (block.cells.length > CANVAS_MAX_MATRIX_CELLS) {
    reject(
      "matrix-cells-budget-exceeded",
      `Artifact comparison matrix ${block.blockId} has more than ${String(CANVAS_MAX_MATRIX_CELLS)} cells.`,
    );
  }
  const ids = new Set<string>();
  const options = new Set<string>();
  const criteria = new Set<string>();
  for (const option of block.options) {
    const id = String(option.optionId);
    if (ids.has(id)) {
      reject("duplicate-matrix-id", `Artifact comparison matrix ${block.blockId} repeats ${id}.`);
    }
    ids.add(id);
    options.add(id);
  }
  for (const criterion of block.criteria) {
    const id = String(criterion.criterionId);
    if (ids.has(id)) {
      reject("duplicate-matrix-id", `Artifact comparison matrix ${block.blockId} repeats ${id}.`);
    }
    ids.add(id);
    criteria.add(id);
  }
  if (block.recommendedOptionId !== undefined && !options.has(String(block.recommendedOptionId))) {
    reject(
      "unknown-matrix-option",
      `Artifact comparison matrix ${block.blockId} recommends an option it does not hold.`,
    );
  }
  const coordinates = new Set<string>();
  for (const cell of block.cells) {
    if (!options.has(String(cell.optionId))) {
      reject(
        "unknown-matrix-option",
        `Artifact comparison matrix ${block.blockId} has a cell on an option it does not hold.`,
      );
    }
    if (!criteria.has(String(cell.criterionId))) {
      reject(
        "unknown-matrix-criterion",
        `Artifact comparison matrix ${block.blockId} has a cell on a criterion it does not hold.`,
      );
    }
    const coordinate = `${String(cell.criterionId)}\u0000${String(cell.optionId)}`;
    if (coordinates.has(coordinate)) {
      reject(
        "duplicate-matrix-cell",
        `Artifact comparison matrix ${block.blockId} lists one cell more than once.`,
      );
    }
    coordinates.add(coordinate);
    if (
      "score" in cell &&
      block.scoreRange !== undefined &&
      (cell.score < block.scoreRange.min || cell.score > block.scoreRange.max)
    ) {
      reject(
        "matrix-score-out-of-range",
        `Artifact comparison matrix ${block.blockId} has a score outside ${String(block.scoreRange.min)} to ${String(block.scoreRange.max)}.`,
      );
    }
  }
}

/**
 * A formula is drawn by a typesetter with trust off, so nothing in it runs.
 * The command scan refuses markup that would define a macro, link, embed, or
 * recolour, naming the command so an agent can rewrite it. A paragraph's runs
 * are each bounded by the contract; together they are one paragraph of prose,
 * so their combined length has one budget.
 */
function validateMath(block: Extract<CanvasBlock, { readonly kind: "math" }>): void {
  const sources =
    block.layout === "display"
      ? [block.source]
      : block.runs.flatMap((run) => ("math" in run ? [run.math] : []));
  for (const source of sources) {
    if (source.length > CANVAS_MAX_MATH_SOURCE_LENGTH) {
      reject(
        "math-source-budget-exceeded",
        `Artifact math ${block.blockId} has a formula longer than ${String(CANVAS_MAX_MATH_SOURCE_LENGTH)} characters.`,
      );
    }
    const refusal = canvasMathSourceRefusal(source);
    if (refusal !== undefined) {
      reject("math-command-refused", `Artifact math ${block.blockId} ${refusal}`);
    }
  }
  if (block.layout === "inline") {
    if (block.runs.length > CANVAS_MAX_MATH_RUNS) {
      reject(
        "math-runs-budget-exceeded",
        `Artifact math ${block.blockId} has more than ${String(CANVAS_MAX_MATH_RUNS)} runs.`,
      );
    }
    const length = block.runs.reduce(
      (total, run) => total + ("math" in run ? run.math.length : run.text.length),
      0,
    );
    if (length > CANVAS_MAX_MATH_PARAGRAPH_LENGTH) {
      reject(
        "math-paragraph-budget-exceeded",
        `Artifact math ${block.blockId} is longer than ${String(CANVAS_MAX_MATH_PARAGRAPH_LENGTH)} characters.`,
      );
    }
  }
}

/**
 * A metric's sparkline is a bounded glance. The contract caps it, so this
 * re-check only fires for a caller that bypassed the decoder; the block stays
 * otherwise unconstrained because an absent direction simply means neutral.
 */
function validateMetric(block: Extract<CanvasBlock, { readonly kind: "metric" }>): void {
  if (
    block.sparkline !== undefined &&
    block.sparkline.length > CANVAS_MAX_METRIC_SPARKLINE_POINTS
  ) {
    reject(
      "metric-sparkline-budget-exceeded",
      `Artifact metric ${block.blockId} has a sparkline longer than ${String(CANVAS_MAX_METRIC_SPARKLINE_POINTS)} points.`,
    );
  }
}

/**
 * A whiteboard names each item, connector, and section once, and a connector
 * joins two different items the board holds: a line to nothing, or from an
 * item to itself, draws as a stray mark rather than a relation. A picture
 * names an image block the Canvas holds, once: the board draws that block in
 * place of the list, so a name that holds no image would draw nothing, and a
 * second item naming it would draw one picture twice. The board draws only
 * the picture and reads it as its alt text, so it places no image block that
 * carries a figure, caption, or badge, which it would drop without a word,
 * and none that draws no picture, which would leave an empty frame.
 */
function validateWhiteboard(
  block: Extract<CanvasBlock, { readonly kind: "whiteboard" }>,
  blocks: ReadonlyArray<CanvasBlock>,
): void {
  const items = new Set<string>();
  const pictures = new Set<string>();
  for (const item of block.items) {
    const id = String(item.itemId);
    if (items.has(id)) {
      reject("duplicate-node-id", `Artifact whiteboard ${block.blockId} repeats item ${id}.`);
    }
    items.add(id);
    if (item.type !== "image") continue;
    const imageId = String(item.imageBlockId);
    const target = blocks.find((candidate) => String(candidate.blockId) === imageId);
    if (target?.kind !== "image") {
      reject(
        "whiteboard-image-refused",
        `Artifact whiteboard ${block.blockId} places ${imageId}, which is not an image block this artifact holds.`,
      );
    }
    if (pictures.has(imageId)) {
      reject(
        "whiteboard-image-refused",
        `Artifact whiteboard ${block.blockId} places image ${imageId} twice; a picture is placed once.`,
      );
    }
    const carried = [
      target.figure === undefined ? undefined : "figure",
      target.caption === undefined ? undefined : "caption",
      target.badge === undefined ? undefined : "badge",
    ].filter((name) => name !== undefined);
    if (carried.length > 0) {
      reject(
        "whiteboard-image-refused",
        `Artifact whiteboard ${block.blockId} places image ${imageId}, which carries a ${carried.join(" and a ")} the board cannot show: remove it from the image block, or keep the image in the document instead of on the board.`,
      );
    }
    if (!canvasImageBlockDrawsPicture(target)) {
      reject(
        "whiteboard-image-refused",
        `Artifact whiteboard ${block.blockId} places image ${imageId}, which draws no picture: a board places a generated, kept, or captured image, so keep this one in the document.`,
      );
    }
    pictures.add(imageId);
  }
  const connectors = new Set<string>();
  for (const connector of block.connectors ?? []) {
    const id = String(connector.connectorId);
    if (connectors.has(id)) {
      reject("duplicate-edge-id", `Artifact whiteboard ${block.blockId} repeats connector ${id}.`);
    }
    connectors.add(id);
    if (!items.has(String(connector.from)) || !items.has(String(connector.to))) {
      reject(
        "dangling-edge",
        `Artifact whiteboard ${block.blockId} connects an item it does not hold.`,
      );
    }
    if (connector.from === connector.to) {
      reject(
        "whiteboard-self-connector",
        `Artifact whiteboard ${block.blockId} connects an item to itself.`,
      );
    }
  }
  const sections = new Set<string>();
  for (const section of block.sections ?? []) {
    const id = String(section.sectionId);
    if (sections.has(id)) {
      reject(
        "duplicate-whiteboard-section-id",
        `Artifact whiteboard ${block.blockId} repeats section ${id}.`,
      );
    }
    sections.add(id);
  }
}

/**
 * A map names geographic markers and routes. Marker and route ids must be
 * unique within the block, every route must resolve to at least two points
 * (either explicit coordinates or markers the block declares), and a map with
 * no markers, routes, or center is refused so it never draws an empty ocean.
 */
function validateMap(block: Extract<CanvasBlock, { readonly kind: "map" }>): void {
  const routes = block.routes ?? [];
  if (block.markers.length === 0 && routes.length === 0 && block.center === undefined) {
    reject(
      "map-empty",
      `Artifact map ${block.blockId} needs at least one marker, route, or explicit center.`,
    );
  }
  if (block.markers.length > CANVAS_MAX_MAP_MARKERS) {
    reject(
      "map-markers-budget-exceeded",
      `Artifact map ${block.blockId} has more than ${String(CANVAS_MAX_MAP_MARKERS)} markers.`,
    );
  }
  if (routes.length > CANVAS_MAX_MAP_ROUTES) {
    reject(
      "map-routes-budget-exceeded",
      `Artifact map ${block.blockId} has more than ${String(CANVAS_MAX_MAP_ROUTES)} routes.`,
    );
  }
  const markerIds = new Set<string>();
  for (const marker of block.markers) {
    const id = String(marker.markerId);
    if (markerIds.has(id)) {
      reject("duplicate-map-marker-id", `Artifact map ${block.blockId} repeats marker ${id}.`);
    }
    markerIds.add(id);
    if (
      !Number.isFinite(marker.lat) ||
      marker.lat < -CANVAS_MAX_MAP_LATITUDE ||
      marker.lat > CANVAS_MAX_MAP_LATITUDE ||
      !Number.isFinite(marker.lng) ||
      marker.lng < -180 ||
      marker.lng > 180
    ) {
      reject(
        "unsafe-payload",
        `Artifact map ${block.blockId} marker ${id} has invalid coordinates.`,
      );
    }
  }
  const routeIds = new Set<string>();
  for (const route of routes) {
    const id = String(route.routeId);
    if (routeIds.has(id)) {
      reject("duplicate-map-route-id", `Artifact map ${block.blockId} repeats route ${id}.`);
    }
    routeIds.add(id);
    if (route.points !== undefined && route.points.length > CANVAS_MAX_MAP_ROUTE_POINTS) {
      reject(
        "map-route-points-budget-exceeded",
        `Artifact map ${block.blockId} route ${id} has more than ${String(CANVAS_MAX_MAP_ROUTE_POINTS)} points.`,
      );
    }
    if (route.markerIds !== undefined) {
      for (const refId of route.markerIds) {
        if (!markerIds.has(String(refId))) {
          reject(
            "dangling-map-route-marker",
            `Artifact map ${block.blockId} route ${id} references unknown marker ${String(refId)}.`,
          );
        }
      }
    }
    const resolvedPointCount = route.points?.length ?? route.markerIds?.length ?? 0;
    if (resolvedPointCount < 2) {
      reject(
        "map-route-points-insufficient",
        `Artifact map ${block.blockId} route ${id} needs at least two points or markerIds.`,
      );
    }
  }
}

function enforceBudgets(usage: CanvasBudgetUsage): void {
  if (usage.maxDepth > CANVAS_MAX_DEPTH) {
    reject(
      "depth-budget-exceeded",
      `Artifact depth ${usage.maxDepth} exceeds ${CANVAS_MAX_DEPTH}.`,
    );
  }
  if (usage.blockCount > CANVAS_MAX_BLOCKS) {
    reject("block-budget-exceeded", `Artifact block count exceeds ${CANVAS_MAX_BLOCKS}.`);
  }
  if (usage.textBytes > CANVAS_MAX_TEXT_BYTES) {
    reject("text-budget-exceeded", `Artifact text exceeds ${CANVAS_MAX_TEXT_BYTES} bytes.`);
  }
  if (usage.tableRows > CANVAS_MAX_TABLE_ROWS) {
    reject("rows-budget-exceeded", `Artifact table rows exceed ${CANVAS_MAX_TABLE_ROWS}.`);
  }
  if (usage.chartSeries > CANVAS_MAX_SERIES) {
    reject("series-budget-exceeded", `Artifact series exceed ${CANVAS_MAX_SERIES}.`);
  }
  if (usage.diagramNodes > CANVAS_MAX_DIAGRAM_NODES) {
    reject("node-budget-exceeded", `Artifact diagram nodes exceed ${CANVAS_MAX_DIAGRAM_NODES}.`);
  }
  if (usage.diagramEdges > CANVAS_MAX_DIAGRAM_EDGES) {
    reject("edge-budget-exceeded", `Artifact diagram edges exceed ${CANVAS_MAX_DIAGRAM_EDGES}.`);
  }
  if (usage.imageCount > CANVAS_MAX_IMAGES) {
    reject("image-budget-exceeded", `Artifact images exceed ${CANVAS_MAX_IMAGES}.`);
  }
  if (usage.videoCount > CANVAS_MAX_VIDEOS) {
    reject("video-budget-exceeded", `Artifact videos exceed ${CANVAS_MAX_VIDEOS}.`);
  }
  if (usage.payloadBytes > CANVAS_MAX_PAYLOAD_BYTES) {
    reject(
      "payload-budget-exceeded",
      `Artifact payload exceeds ${CANVAS_MAX_PAYLOAD_BYTES} bytes.`,
    );
  }
}

/**
 * Decode and validate a Canvas definition before any renderer, persistence,
 * or authority service consumes it. The raw value is inspected first so
 * cycles, accessors, prototype pollution, and hostile depth fail closed even
 * when a caller has bypassed TypeScript types.
 */
/**
 * A sheet's tools (a column's validation or total, banding, and data bars)
 * need Canvas schema version 41, and a column's range rule names a minimum, a
 * maximum, or both, with its minimum not above its maximum. The policy checks
 * both rather than the decode, because every Canvas contract loads with the
 * app and a check here costs the start-up nothing; the host refuses such a
 * sheet before it is written.
 */
function validateSpreadsheetSheetTools(definition: CanvasDefinition): void {
  const older = definition.schemaVersion < CANVAS_SHEET_TOOLS_SCHEMA_VERSION;
  for (const block of definition.blocks) {
    if (block.kind !== "spreadsheet") continue;
    for (const sheet of block.sheets) {
      if (
        older &&
        (sheet.banded !== undefined ||
          sheet.dataBars !== undefined ||
          sheet.columns.some(
            (column) => column.validation !== undefined || column.total !== undefined,
          ))
      ) {
        reject(
          "spreadsheet-tools-version-refused",
          `Artifact spreadsheet ${block.blockId}: sheet validation, totals, banding, and data bars require artifact schema version ${String(CANVAS_SHEET_TOOLS_SCHEMA_VERSION)}.`,
        );
      }
      for (const column of sheet.columns) {
        const rule = column.validation;
        if (rule?.kind !== "range") continue;
        const { minimum, maximum } = rule;
        if (
          (minimum === undefined && maximum === undefined) ||
          (minimum !== undefined && maximum !== undefined && minimum > maximum)
        ) {
          reject(
            "spreadsheet-range-rule-refused",
            `Artifact spreadsheet ${block.blockId}: column ${column.label} on sheet ${sheet.name} has a range rule with no bound or a minimum above its maximum.`,
          );
        }
      }
    }
  }
}

/**
 * A document setup and a figure caption need Canvas schema version 39. The
 * policy refuses them under an older declared version, as it does a sheet's
 * tools, so the contracts the window loads at start-up do not grow.
 */
function validateFinishedDocumentVersion(definition: CanvasDefinition): void {
  if (definition.schemaVersion >= CANVAS_FINISHED_DOCUMENT_SCHEMA_VERSION) return;
  const block = definition.blocks.find(
    (candidate) => "figure" in candidate && candidate.figure !== undefined,
  );
  if (definition.document === undefined && block === undefined) return;
  const what =
    block === undefined
      ? "Artifact document setup"
      : `Artifact block ${block.blockId}: a figure caption`;
  reject(
    "finished-document-version-refused",
    `${what} requires artifact schema version ${String(CANVAS_FINISHED_DOCUMENT_SCHEMA_VERSION)}.`,
  );
}

/**
 * A dashboard's filters and a chart's small multiples need Canvas schema
 * version 42. The policy refuses them under an older declared version, as it
 * does a sheet's tools, so the contracts the window loads at start-up do not
 * grow.
 */
function validateDashboardToolsVersion(definition: CanvasDefinition): void {
  if (definition.schemaVersion >= CANVAS_DASHBOARD_TOOLS_SCHEMA_VERSION) return;
  const block = definition.blocks.find(
    (candidate) =>
      (candidate.kind === "dashboard" && candidate.filters !== undefined) ||
      (candidate.kind === "chart" && candidate.smallMultiples !== undefined),
  );
  if (block !== undefined) {
    reject(
      "dashboard-tools-version-refused",
      `Artifact block ${block.blockId}: dashboard filters and small multiples require artifact schema version ${String(CANVAS_DASHBOARD_TOOLS_SCHEMA_VERSION)}.`,
    );
  }
}

export function validateCanvasDefinition(input: unknown): CanvasDefinition {
  const rawInspection = inspectCanvasPayload(input);
  if (rawInspection.maxDepth > CANVAS_MAX_DEPTH) {
    reject("depth-budget-exceeded", `Artifact depth exceeds ${CANVAS_MAX_DEPTH}.`);
  }
  if (rawInspection.textBytes > CANVAS_MAX_TEXT_BYTES) {
    reject("text-budget-exceeded", `Artifact text exceeds ${CANVAS_MAX_TEXT_BYTES} bytes.`);
  }
  if (rawInspection.payloadBytes > CANVAS_MAX_PAYLOAD_BYTES) {
    reject(
      "payload-budget-exceeded",
      `Artifact payload exceeds ${CANVAS_MAX_PAYLOAD_BYTES} bytes.`,
    );
  }

  const decoded = decodeDefinitionOrReject(input);
  // A design's instances are stored as drawn from its components, so an edit
  // to a component reaches every instance whoever made it. What they would
  // draw is measured first, so a component placed many times is refused
  // before it is drawn.
  for (const block of decoded.blocks) {
    if (block.kind !== "design" || block.components === undefined) continue;
    for (const frame of block.frames) {
      const refusal = designInstancesSizeRefusal(frame.html, block.components);
      if (refusal !== undefined) {
        reject(
          "design-markup-refused",
          `Artifact design ${block.blockId} frame ${String(frame.frameId)} ${refusal}`,
        );
      }
    }
  }
  const definition = decoded.blocks.some(
    (block) => block.kind === "design" && block.components !== undefined,
  )
    ? {
        ...decoded,
        blocks: decoded.blocks.map((block) =>
          block.kind === "design" ? redrawDesignComponentInstances(block) : block,
        ),
      }
    : decoded;
  validateFinishedDocumentVersion(definition);
  validateSpreadsheetSheetTools(definition);
  validateDashboardToolsVersion(definition);
  const hasSpreadsheet = definition.blocks.some((block) => block.kind === "spreadsheet");
  const normalizedBlocks = hasSpreadsheet
    ? definition.blocks.map((block) =>
        block.kind === "spreadsheet" ? evaluateCanvasSpreadsheet(block) : block,
      )
    : definition.blocks;
  const resolvedBlocks = hasSpreadsheet
    ? normalizedBlocks.map((block) => {
        // A chart, metric, or table drawn from a sheet stores what the sheet
        // reads now, so every reader, export, and share sees the same values.
        if (block.kind === "chart" && block.sourceSheet !== undefined)
          return resolveCanvasChartFromSpreadsheet(block, normalizedBlocks);
        if (block.kind === "metric" && block.sourceSheet !== undefined)
          return resolveCanvasMetricFromSpreadsheet(block, normalizedBlocks);
        if (block.kind === "table" && block.sourceSheet !== undefined)
          return resolveCanvasTableFromSpreadsheet(block, normalizedBlocks);
        return block;
      })
    : normalizedBlocks;
  // A sheet-bound chart's readings exist only now, so the log scale's
  // positive-reading rule the decode skipped is applied to what the sheet
  // gave: a blank cell reads as zero, which a log axis cannot place.
  for (const block of resolvedBlocks) {
    if (block.kind !== "chart" || block.sourceSheet === undefined || block.scale !== "log")
      continue;
    const readings = [
      ...block.series.flatMap((series) => series.points.map((point) => point.y)),
      ...(block.referenceLines ?? []).map((line) => line.value),
    ];
    if (readings.some((value) => !(value > 0))) {
      reject(
        "chart-log-scale-refused",
        `Artifact chart ${block.blockId} reads its sheet on a log scale, which places only positive values; a blank, zero, or negative cell in its ranges is not one.`,
      );
    }
  }
  const normalizedDefinition: CanvasDefinition = hasSpreadsheet
    ? { ...definition, blocks: resolvedBlocks }
    : definition;
  const decodedInspection = inspectCanvasPayload(normalizedDefinition);
  const usage = calculateBudgetUsage(normalizedDefinition, decodedInspection);
  validateCrossReferences(normalizedDefinition);
  validateDocumentReferences(normalizedDefinition);
  enforceBudgets(usage);
  return normalizedDefinition;
}

/**
 * From the finished-document version on, text that links to a block by
 * `#block-<blockId>` must name a block of the document, so a reference never
 * points at nothing. From the inline-reference version on, an `octant:`
 * address must be an inline link naming a Canvas or a thread. Each block is
 * held to the version it declares, as a diagram's roles are: a revision
 * re-declares an older document at the current version, and the blocks it
 * leaves as they were keep their links as they were written.
 */
function validateDocumentReferences(definition: CanvasDefinition): void {
  if (definition.schemaVersion < CANVAS_FINISHED_DOCUMENT_SCHEMA_VERSION) return;
  const declared = new Map(
    definition.blocks.map((block) => [String(block.blockId), block.schemaVersion]),
  );
  const since = (blockId: string, version: number) => (declared.get(blockId) ?? 0) >= version;
  const unknown = canvasUnknownCrossReferences(definition.blocks).find((reference) =>
    since(reference.blockId, CANVAS_FINISHED_DOCUMENT_SCHEMA_VERSION),
  );
  if (unknown !== undefined) {
    reject(
      "unknown-cross-reference",
      `Artifact block ${unknown.blockId} links to #block-${unknown.target}, which this document does not hold.`,
    );
  }
  validateFootnotes(definition, (blockId) =>
    since(blockId, CANVAS_FINISHED_DOCUMENT_SCHEMA_VERSION),
  );
  if (definition.schemaVersion < CANVAS_INLINE_REFERENCES_SCHEMA_VERSION) return;
  const malformed = canvasMalformedInlineReferences(definition.blocks, (blockId) =>
    since(blockId, CANVAS_FILE_REFERENCES_SCHEMA_VERSION),
  ).find((reference) => since(reference.blockId, CANVAS_INLINE_REFERENCES_SCHEMA_VERSION));
  if (malformed !== undefined) {
    reject(
      "malformed-inline-reference",
      `Artifact block ${malformed.blockId} writes ${malformed.href}; name an artifact or a thread inline as [its name](octant:canvas/<canvasId>) or [its name](octant:thread/<threadId>), and from artifact schema version ${String(CANVAS_FILE_REFERENCES_SCHEMA_VERSION)} a file of the artifact's Project as [its name](octant:file/<path>), the path relative to the Project's folder with each segment percent-encoded.`,
    );
  }
}

/**
 * A note the share reads as plain text must say something and stay within
 * the share's bounds, and the document holds no more notes than the share
 * carries. Only notes in blocks written since the finished-document version
 * count, as their links do.
 */
function validateFootnotes(
  definition: CanvasDefinition,
  checked: (blockId: string) => boolean,
): void {
  if (!definition.blocks.some((block) => canvasBlockProse(block)?.includes("[^") === true)) return;
  const prose = canvasDocumentProse(definition.blocks);
  let held = 0;
  for (const note of prose.footnotes.notes) {
    if (!checked(note.blockId)) continue;
    held += 1;
    if (held > CANVAS_DOCUMENT_MAX_FOOTNOTES) {
      reject(
        "footnotes-budget-exceeded",
        `Artifact holds more than ${String(CANVAS_DOCUMENT_MAX_FOOTNOTES)} footnotes.`,
      );
    }
    const text = canvasPlainReading(note.text, prose).trim();
    if (text.length === 0) {
      reject(
        "footnote-empty",
        `Artifact block ${note.blockId} defines footnote [^${note.label}] with nothing to read.`,
      );
    }
    if (text.length > CANVAS_DOCUMENT_MAX_FOOTNOTE_LENGTH) {
      reject(
        "footnote-too-long",
        `Artifact block ${note.blockId} writes footnote [^${note.label}] longer than ${String(CANVAS_DOCUMENT_MAX_FOOTNOTE_LENGTH)} characters.`,
      );
    }
  }
}

export function measureCanvasBudget(input: CanvasDefinition): CanvasBudgetUsage {
  const definition = validateCanvasDefinition(input);
  return calculateBudgetUsage(definition, inspectCanvasPayload(definition));
}

export function validateCanvasVersion(input: unknown): CanvasVersion {
  // The envelope holds the definition one level in, so it is measured with
  // the definition at depth 0: a definition the policy admits alone is
  // admitted in its version, and a sheet's cells are not refused for the
  // envelope around them.
  const rawInspection = inspectCanvasPayload(input, -1);
  if (
    rawInspection.maxDepth > CANVAS_MAX_DEPTH ||
    rawInspection.payloadBytes > CANVAS_MAX_PAYLOAD_BYTES
  ) {
    reject("payload-budget-exceeded", "Artifact version envelope exceeds the safe payload budget.");
  }
  let version: CanvasVersion;
  try {
    version = decodeCanvasVersion(input);
  } catch (error) {
    if (error instanceof CanvasPolicyRejected) throw error;
    const schemaRejection = declaredSchemaRejection(input);
    if (schemaRejection !== undefined) {
      return reject(schemaRejection, "Artifact schema version is unsupported.");
    }
    return reject("invalid-schema", "Artifact version failed strict schema validation.");
  }
  if (version.schemaVersion !== version.definition.schemaVersion) {
    reject("invalid-schema", "Artifact version and definition schema versions differ.");
  }
  validateCanvasDefinition(version.definition);
  return version;
}

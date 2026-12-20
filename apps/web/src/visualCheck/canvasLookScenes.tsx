import {
  CANVAS_BRAND_SCHEMES,
  CANVAS_LOOK_IDS,
  CANVAS_SCHEMA_VERSION,
  decodeCanvasDefinition,
  type CanvasBrandScheme,
  type CanvasDefinition,
  type CanvasLookId,
} from "@octant/contracts/canvas";
import { canvasLookDesignSystem } from "@octant/domain/canvas-looks";
import { CanvasDocument } from "../canvas/CanvasDocument";
import { chatProvenance } from "../canvas/test-fixtures";
import { CANVAS_LOOK_BOARDS_SCENE, CANVAS_LOOK_PLANS_SCENE } from "./canvasLookSceneList";
import { drawn } from "./surfaceScenes";

/**
 * Each look drawn on one short document in its light and dark schemes, side
 * by side: the heading ladder, running text and a list, a callout, a metric,
 * progress and status, a chart, and a table, so every role a look sets is in
 * the picture whatever the window's own theme. Two more scenes draw the
 * figures that paint their own pictures in a light look beside a dark one.
 */

const base = { schemaVersion: CANVAS_SCHEMA_VERSION } as const;

function lookDocument(
  look: CanvasLookId,
  scheme: CanvasBrandScheme,
  blocks: ReadonlyArray<unknown>,
): CanvasDefinition {
  const designSystem = canvasLookDesignSystem(look, scheme);
  return decodeCanvasDefinition({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: `${designSystem?.name ?? look}, ${scheme}`,
    provenance: chatProvenance,
    sourceManifest: [],
    ...(designSystem === undefined ? {} : { designSystem }),
    blocks,
  });
}

const TYPED_BLOCKS: ReadonlyArray<unknown> = [
  {
    ...base,
    blockId: "summary",
    kind: "rich-text",
    text: "Volumes grew for the third quarter running, and the new region carried most of it.\n\n## What changed\n\n- Two carriers joined in August.\n- Returns fell below target.",
  },
  {
    ...base,
    blockId: "note",
    kind: "callout",
    tone: "warning",
    title: "Preliminary",
    text: "September closes on the 4th.",
  },
  { ...base, blockId: "volume", kind: "metric", label: "Volume", value: 421, unit: "k" },
  { ...base, blockId: "done", kind: "progress", label: "Rollout", value: 0.75 },
  {
    ...base,
    blockId: "state",
    kind: "status",
    label: "Region",
    value: "On track",
    tone: "success",
  },
  {
    ...base,
    blockId: "trend",
    kind: "chart",
    chartType: "line",
    series: ["North", "South", "West"].map((label, index) => ({
      seriesId: label.toLowerCase(),
      label,
      points: [1, 2, 3, 4].map((x) => ({ x, y: 4 + ((x * (index + 2)) % 5) })),
    })),
  },
  {
    ...base,
    blockId: "regions",
    kind: "table",
    columns: [
      { id: "region", label: "Region", type: "text" },
      { id: "volume", label: "Volume", type: "number" },
    ],
    rows: [
      ["North", 182],
      ["South", 239],
    ],
  },
];

/** A diagram's group and edge tones, and a map on its offline projection. */
const BOARD_BLOCKS: ReadonlyArray<unknown> = [
  {
    ...base,
    blockId: "flow",
    kind: "diagram",
    nodes: [
      { nodeId: "app", label: "App", icon: "client" },
      { nodeId: "api", label: "API", icon: "server" },
      { nodeId: "store", label: "Store", icon: "database" },
    ],
    edges: [
      { edgeId: "app-api", source: "app", target: "api", style: "arrow", tone: "accent" },
      { edgeId: "api-store", source: "api", target: "store", style: "dashed", tone: "warning" },
    ],
    groups: [
      { groupId: "edge", label: "Device", nodeIds: ["app"], tone: "accent" },
      { groupId: "core", label: "Service", nodeIds: ["api", "store"], tone: "success" },
    ],
  },
  {
    ...base,
    blockId: "depots",
    kind: "map",
    title: "Depots",
    height: 180,
    markers: [
      {
        markerId: "north",
        label: "North depot",
        lat: 59.95,
        lng: 10.75,
        order: 1,
        tone: "success",
      },
      { markerId: "south", label: "South depot", lat: 58.15, lng: 8.0, order: 2, tone: "info" },
    ],
    routes: [{ routeId: "trunk", label: "Trunk", markerIds: ["north", "south"], style: "solid" }],
  },
];

/** A plan's Gantt bars and links, and display math. */
const PLAN_BLOCKS: ReadonlyArray<unknown> = [
  {
    ...base,
    blockId: "rollout",
    kind: "plan",
    title: "Rollout",
    view: "gantt",
    phases: [{ phaseId: "ship", title: "Ship" }],
    tasks: [
      {
        taskId: "pilot",
        phaseId: "ship",
        title: "Pilot",
        status: "done",
        startAt: "2026-06-01T09:00:00.000Z",
        dueAt: "2026-06-05T17:00:00.000Z",
      },
      {
        taskId: "regions",
        phaseId: "ship",
        title: "Regions",
        status: "doing",
        startAt: "2026-06-08T09:00:00.000Z",
        dueAt: "2026-06-19T17:00:00.000Z",
        dependsOn: ["pilot"],
      },
      {
        taskId: "returns",
        phaseId: "ship",
        title: "Returns",
        status: "blocked",
        startAt: "2026-06-10T09:00:00.000Z",
        dueAt: "2026-06-24T17:00:00.000Z",
        dependsOn: ["pilot"],
      },
    ],
  },
  {
    ...base,
    blockId: "growth",
    kind: "math",
    layout: "display",
    source: "g = \\frac{V_{t} - V_{t-1}}{V_{t-1}}",
    caption: "Quarterly growth",
  },
];

function CanvasLookPair(props: {
  readonly pair: ReadonlyArray<readonly [CanvasLookId, CanvasBrandScheme]>;
  readonly blocks: ReadonlyArray<unknown>;
}) {
  return (
    <div aria-label="Canvas look" className="visual-check__looks" role="group">
      {props.pair.map(([look, scheme]) => (
        <div className="visual-check__look" key={`${look}-${scheme}`}>
          <CanvasDocument definition={lookDocument(look, scheme, props.blocks)} />
        </div>
      ))}
    </div>
  );
}

/** The figures are drawn in a light look beside a dark one with other faces. */
const FIGURE_PAIR: ReadonlyArray<readonly [CanvasLookId, CanvasBrandScheme]> = [
  ["technical", "light"],
  ["editorial", "dark"],
];

/** The look's faces load on first use; a picture waits for them. */
async function facesLoaded() {
  await document.fonts.ready;
}

export const CANVAS_LOOK_RENDERERS = [
  ...CANVAS_LOOK_IDS.map((look) => ({
    id: `canvas-look-${look}`,
    render: () => (
      <CanvasLookPair
        blocks={TYPED_BLOCKS}
        pair={CANVAS_BRAND_SCHEMES.map((scheme) => [look, scheme] as const)}
      />
    ),
    settled: async () => {
      await drawn('.canvas-view[data-look="dark"] [data-block-kind="chart"] svg')();
      await facesLoaded();
    },
  })),
  {
    id: CANVAS_LOOK_BOARDS_SCENE,
    render: () => <CanvasLookPair blocks={BOARD_BLOCKS} pair={FIGURE_PAIR} />,
    settled: async () => {
      await drawn('.canvas-view[data-look="dark"] [data-block-kind="diagram"] svg')();
      await drawn('.canvas-view[data-look="dark"] [data-block-kind="map"] svg')();
      await facesLoaded();
    },
  },
  {
    id: CANVAS_LOOK_PLANS_SCENE,
    render: () => <CanvasLookPair blocks={PLAN_BLOCKS} pair={FIGURE_PAIR} />,
    settled: async () => {
      await drawn('.canvas-view[data-look="dark"] .canvas-plan__gantt-svg')();
      await drawn('.canvas-view[data-look="dark"] .canvas-block__math-display')();
      await facesLoaded();
    },
  },
];

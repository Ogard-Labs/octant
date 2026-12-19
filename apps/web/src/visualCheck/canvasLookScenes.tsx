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
import { drawn } from "./surfaceScenes";

/**
 * Each look drawn on one short document in its light and dark schemes, side
 * by side: the heading ladder, running text and a list, a callout, a metric,
 * progress and status, a chart, and a table, so every role a look sets is in
 * the picture whatever the window's own theme.
 */

const base = { schemaVersion: CANVAS_SCHEMA_VERSION } as const;

function lookDocument(look: CanvasLookId, scheme: CanvasBrandScheme): CanvasDefinition {
  const designSystem = canvasLookDesignSystem(look, scheme);
  return decodeCanvasDefinition({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: `${designSystem?.name ?? look}, ${scheme}`,
    provenance: chatProvenance,
    sourceManifest: [],
    ...(designSystem === undefined ? {} : { designSystem }),
    blocks: [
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
    ],
  });
}

function CanvasLookScene(props: { readonly look: CanvasLookId }) {
  return (
    <div aria-label="Canvas look" className="visual-check__looks" role="group">
      {CANVAS_BRAND_SCHEMES.map((scheme) => (
        <div className="visual-check__look" key={scheme}>
          <CanvasDocument definition={lookDocument(props.look, scheme)} />
        </div>
      ))}
    </div>
  );
}

export const CANVAS_LOOK_RENDERERS = CANVAS_LOOK_IDS.map((look) => ({
  id: `canvas-look-${look}`,
  render: () => <CanvasLookScene look={look} />,
  settled: async () => {
    await drawn('.canvas-view[data-look="dark"] [data-block-kind="chart"] svg')();
    // The look's faces load on first use; the picture waits for them.
    await document.fonts.ready;
  },
}));

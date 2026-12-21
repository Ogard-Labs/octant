import { CANVAS_SCHEMA_VERSION, decodeCanvasDefinition } from "@octant/contracts/canvas";
import { chartExampleBlocks } from "@octant/domain";
import { CanvasDocument } from "../canvas/CanvasDocument";
import { chatProvenance } from "../canvas/test-fixtures";
import { CANVAS_CHANGE_CHARTS_SCENE, CANVAS_DATA_STORY_SCENE } from "./canvasChartSceneList";
import { drawn } from "./surfaceScenes";

/**
 * The worked waterfall, bullet, and slope charts on one Canvas: a profit
 * bridge with its opening and closing totals, regions against their targets
 * over their bands, and survey scores between two seasons.
 */

const changeCharts = decodeCanvasDefinition({
  schemaVersion: CANVAS_SCHEMA_VERSION,
  title: "Quarter in review",
  provenance: chatProvenance,
  sourceManifest: [],
  blocks: chartExampleBlocks().filter(
    (block) =>
      block.chartType === "waterfall" ||
      block.chartType === "bullet" ||
      block.chartType === "slope",
  ),
});

/**
 * The worked data story: a paragraph before it, the chart pinned beside its
 * three steps with the first one current, and a paragraph after it.
 */
const dataStory = decodeCanvasDefinition({
  schemaVersion: CANVAS_SCHEMA_VERSION,
  title: "Plans in 2026",
  provenance: chatProvenance,
  sourceManifest: [],
  blocks: [
    {
      blockId: "intro",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "rich-text",
      text: "How the paying accounts moved between plans over the year.",
    },
    ...chartExampleBlocks().filter((block) => String(block.blockId) === "plan-mix-story"),
    {
      blockId: "outro",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "rich-text",
      text: "Next quarter we price Team for larger groups.",
    },
  ],
});

export const CANVAS_CHART_RENDERERS = [
  {
    id: CANVAS_CHANGE_CHARTS_SCENE,
    render: () => <CanvasDocument definition={changeCharts} />,
    settled: drawn('.canvas-block__chart--slope svg[role="img"]'),
  },
  {
    id: CANVAS_DATA_STORY_SCENE,
    render: () => <CanvasDocument definition={dataStory} />,
    settled: drawn('.canvas-story .canvas-block__chart--line svg[role="img"]'),
  },
];

import { CANVAS_SCHEMA_VERSION, decodeCanvasDefinition } from "@octant/contracts/canvas";
import { chartExampleBlocks } from "@octant/domain";
import { CanvasDocument } from "../canvas/CanvasDocument";
import { chatProvenance } from "../canvas/test-fixtures";
import { CANVAS_CHANGE_CHARTS_SCENE } from "./canvasChartSceneList";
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

export const CANVAS_CHART_RENDERERS = [
  {
    id: CANVAS_CHANGE_CHARTS_SCENE,
    render: () => <CanvasDocument definition={changeCharts} />,
    settled: drawn('.canvas-block__chart--slope svg[role="img"]'),
  },
];

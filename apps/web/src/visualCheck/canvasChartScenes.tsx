import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { CANVAS_SCHEMA_VERSION, decodeCanvasDefinition } from "@octant/contracts/canvas";
import {
  CANVAS_SHARE_SCHEMA_VERSION,
  decodeCanvasStaticExportDocument,
} from "@octant/contracts/canvas-share";
import { chartExampleBlocks } from "@octant/domain";
import { CanvasDocument } from "../canvas/CanvasDocument";
import { SharedSnapshotView } from "../canvas/CanvasSharePanel";
import { folderlessProvenance } from "../canvas/test-fixtures";
import {
  CANVAS_CHANGE_CHARTS_SCENE,
  CANVAS_DATA_STORY_SCENE,
  CANVAS_SHARED_FILTERS_SCENE,
} from "./canvasChartSceneList";
import { drawn } from "./surfaceScenes";

/**
 * The worked waterfall, bullet, and slope charts on one Canvas: a profit
 * bridge with its opening and closing totals, regions against their targets
 * over their bands, and survey scores between two seasons.
 */

const changeCharts = decodeCanvasDefinition({
  schemaVersion: CANVAS_SCHEMA_VERSION,
  title: "Quarter in review",
  provenance: folderlessProvenance,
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
  provenance: folderlessProvenance,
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

/**
 * A shared snapshot holding a dashboard whose filters the host worked out
 * when it shared it: a Region and a Channel picker above the grid, a chart
 * they reach and a tile they do not. The scene opens the first picker. It is
 * decoded when the scene draws, so a fixture the share contract refuses fails
 * this scene alone rather than the page every scene loads in.
 */
const sharedDashboard = () =>
  decodeCanvasStaticExportDocument({
    schemaVersion: CANVAS_SHARE_SCHEMA_VERSION,
    kind: "canvas-static-export-document",
    exportId: "5e5e5e5e-5e5e-4e5e-8e5e-5e5e5e5e5e5e",
    canvasId: "11111111-1111-4111-8111-111111111111",
    versionId: "22222222-2222-4222-8222-222222222222",
    sequence: 1,
    exportedAt: "2026-12-01T09:00:00.000Z",
    title: "Quarter orders",
    channel: "authenticated-snapshot",
    sharingEnabled: true,
    provenance: {
      hostId: "local",
      projectId: "66666666-6666-4666-8666-666666666666",
      mode: THREAD_ROUTE.text,
      threadId: "13131313-1313-4313-8313-131313131313",
      createdAt: "2026-12-01T08:00:00.000Z",
      providerLabel: "Test Provider",
      modelLabel: "octant-test-model",
      actorKind: "local-user",
    },
    sourceManifest: [],
    blocks: [
      {
        blockId: "by-month",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "chart",
        chartType: "bar",
        series: [
          {
            seriesId: "amount",
            label: "Amount",
            points: [
              { x: "Oct", y: 120 },
              { x: "Nov", y: 260 },
              { x: "Dec", y: 180 },
              { x: "Jan", y: 140 },
            ],
          },
        ],
      },
      {
        blockId: "open",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "metric",
        label: "Open orders",
        value: 42,
      },
      {
        blockId: "board",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "dashboard",
        title: "Quarter orders",
        columns: 2,
        cells: [{ blockId: "by-month" }, { blockId: "open" }],
        filters: {
          filters: [
            { label: "Region", values: ["North", "South"] },
            { label: "Channel", values: ["Online", "Shop"] },
          ],
          charts: [
            {
              blockId: "by-month",
              points: [
                [0, 0],
                [1, 0],
                [0, 1],
                [1, 1],
              ],
            },
          ],
        },
      },
    ],
    threatModelId: "canvas-share-authenticated-snapshot-v1",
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
  {
    id: CANVAS_SHARED_FILTERS_SCENE,
    render: () => (
      <div className="visual-check__pane visual-check__pane--padded">
        <SharedSnapshotView document={sharedDashboard()} onClose={() => undefined} />
      </div>
    ),
    settled: drawn('.canvas-block__chart--bar svg[role="img"]'),
  },
];

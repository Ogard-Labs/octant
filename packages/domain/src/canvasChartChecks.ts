import type { CanvasBlock, CanvasChartBlock } from "@octant/contracts/canvas";
import { resolveCanvasChartFromSpreadsheet } from "./canvasSpreadsheetFormula";

/** Past this many series, a chart's colours and legend stop telling them apart. */
export const CANVAS_CHART_CHECK_MAX_SERIES = 6;

/** Past this many slices, a pie's small parts stop reading as parts of a whole. */
export const CANVAS_CHART_CHECK_MAX_SLICES = 6;

/**
 * What a reader of a chart would trip over, for `preview` to report beside the
 * measured warnings (a clipped label, a legend past its frame, contrast):
 * more series than a reader can follow, a pie or donut with more slices than
 * read as parts, and a chart with no title to state its finding. Warnings,
 * never refusals.
 */
export type CanvasChartCheck =
  | {
      readonly kind: "chart-many-series";
      readonly blockId: string;
      readonly seriesCount: number;
      readonly limit: number;
    }
  | {
      readonly kind: "chart-many-slices";
      readonly blockId: string;
      readonly sliceCount: number;
      readonly limit: number;
    }
  | {
      readonly kind: "chart-without-title";
      readonly blockId: string;
    };

/**
 * Chart types whose series are not lines or bars to tell apart: a pie, a
 * donut, a funnel, a waterfall, and a bullet chart draw one series's points as
 * their parts, and a sankey draws flows.
 */
const ONE_SERIES_TYPES: ReadonlySet<CanvasChartBlock["chartType"]> = new Set([
  "pie",
  "donut",
  "funnel",
  "sankey",
  "waterfall",
  "bullet",
]);

function chartChecks(chart: CanvasChartBlock): ReadonlyArray<CanvasChartCheck> {
  const checks: CanvasChartCheck[] = [];
  const blockId = String(chart.blockId);
  if (
    !ONE_SERIES_TYPES.has(chart.chartType) &&
    chart.series.length > CANVAS_CHART_CHECK_MAX_SERIES
  ) {
    checks.push({
      kind: "chart-many-series",
      blockId,
      seriesCount: chart.series.length,
      limit: CANVAS_CHART_CHECK_MAX_SERIES,
    });
  }
  if (chart.chartType === "pie" || chart.chartType === "donut") {
    const sliceCount = chart.series[0]?.points.length ?? 0;
    if (sliceCount > CANVAS_CHART_CHECK_MAX_SLICES) {
      checks.push({
        kind: "chart-many-slices",
        blockId,
        sliceCount,
        limit: CANVAS_CHART_CHECK_MAX_SLICES,
      });
    }
  }
  if (chart.title === undefined) checks.push({ kind: "chart-without-title", blockId });
  return checks;
}

/**
 * The chart checks for every chart in a document, in block order. A chart
 * bound to a sheet is read as it draws, with its series from the sheet.
 */
export function canvasChartChecks(
  blocks: ReadonlyArray<CanvasBlock>,
): ReadonlyArray<CanvasChartCheck> {
  return blocks.flatMap((block) =>
    block.kind === "chart" ? chartChecks(resolveCanvasChartFromSpreadsheet(block, blocks)) : [],
  );
}

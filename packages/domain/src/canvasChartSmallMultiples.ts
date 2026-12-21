import type { CanvasChartBlock } from "@octant/contracts/canvas";

/**
 * Small multiples: a line, area, or bar chart drawn as one small chart per
 * series, in a grid whose charts share their axes, so a reader compares
 * shapes rather than untangling lines. The screen and the export lay the grid
 * out here, so both draw the same one.
 */

/** The narrowest a small chart is drawn; past it the grid takes fewer columns. */
export const CANVAS_SMALL_MULTIPLE_MIN_WIDTH = 180;
/** The most small charts a row holds, however wide the frame. */
export const CANVAS_SMALL_MULTIPLES_MAX_COLUMNS = 4;
/** The space between two small charts, across and down. */
export const CANVAS_SMALL_MULTIPLES_GAP = 16;

/** The chart types a grid of small charts draws. */
export const CANVAS_SMALL_MULTIPLE_CHART_TYPES: ReadonlyArray<CanvasChartBlock["chartType"]> = [
  "line",
  "area",
  "bar",
];

/** Whether a chart is drawn as small multiples: it asks to, by a type that can, with two or more series. */
export function canvasChartDrawsSmallMultiples(chart: CanvasChartBlock): boolean {
  return (
    chart.smallMultiples === true &&
    CANVAS_SMALL_MULTIPLE_CHART_TYPES.includes(chart.chartType) &&
    chart.orientation !== "horizontal" &&
    chart.series.length > 1
  );
}

export interface CanvasSmallMultipleCell {
  /** The series this small chart draws, as an index into the chart's series. */
  readonly seriesIndex: number;
  readonly column: number;
  readonly row: number;
  /** The cell's left edge, from the grid's. */
  readonly x: number;
}

export interface CanvasSmallMultiplesLayout {
  readonly columns: number;
  readonly rows: number;
  readonly cellWidth: number;
  readonly gap: number;
  readonly cells: ReadonlyArray<CanvasSmallMultipleCell>;
}

/**
 * Lays `count` small charts out across `width`: as many columns as keep each
 * chart at its narrowest or wider, up to four and never more than there are
 * charts, filled row by row in series order.
 */
export function layoutCanvasSmallMultiples(input: {
  readonly count: number;
  readonly width: number;
}): CanvasSmallMultiplesLayout {
  const count = Math.max(0, Math.floor(input.count));
  const gap = CANVAS_SMALL_MULTIPLES_GAP;
  const fits = Math.floor(
    (Math.max(0, input.width) + gap) / (CANVAS_SMALL_MULTIPLE_MIN_WIDTH + gap),
  );
  const columns = Math.max(1, Math.min(fits, CANVAS_SMALL_MULTIPLES_MAX_COLUMNS, count));
  const cellWidth = Math.max(0, (input.width - gap * (columns - 1)) / columns);
  const cells = Array.from({ length: count }, (_unused, seriesIndex) => {
    const column = seriesIndex % columns;
    return {
      seriesIndex,
      column,
      row: Math.floor(seriesIndex / columns),
      x: column * (cellWidth + gap),
    };
  });
  return { columns, rows: Math.ceil(count / columns), cellWidth, gap, cells };
}

import type { CanvasNumberFormat } from "@octant/contracts/canvas";
import {
  canvasChartAxisShare,
  canvasChartReadingDecimals,
  canvasChartValueAxis,
  type CanvasChartValueAxis,
} from "./canvasChartReadings";

/**
 * How a slope chart draws change between two points, worked out from the
 * series alone so the window, the exports, and a share's readings agree.
 *
 * Each series is one line from its reading at the first category, on the left
 * axis, to its reading at the second, on the right. Both axes share one scale
 * that need not start at zero, since the slope is the subject. Each end is
 * named beside it; where two ends would overlap, their labels are pushed apart
 * the least distance that lets each read, and a thin leader joins a moved
 * label to its end.
 */

/** The fields of a chart series a slope reads, so a shared series reads the same way. */
export interface CanvasSlopeSeries {
  readonly seriesId: string;
  readonly label: string;
  readonly points: ReadonlyArray<{ readonly x: number | string; readonly y: number }>;
}

export interface CanvasSlopeReading {
  readonly seriesIndex: number;
  readonly seriesId: string;
  readonly label: string;
  readonly start: number;
  readonly end: number;
  readonly change: number;
  /** The change as a share of the start, or undefined when the start is zero. */
  readonly ratio: number | undefined;
}

/**
 * How a slope chart writes its readings: its format and unit, with every
 * plain reading to the places the chart's readings share, so both ends of
 * every line, and the change between them, read alike ("8.0" beside "7.5").
 * Every series counts, shown or hidden, so hiding one never rewrites the rest.
 */
export function canvasSlopeReadingFormat(block: {
  readonly format?: CanvasNumberFormat | undefined;
  readonly unit?: string | undefined;
  readonly series: ReadonlyArray<CanvasSlopeSeries>;
}): {
  readonly format?: CanvasNumberFormat | undefined;
  readonly unit?: string | undefined;
  readonly decimals: number;
} {
  return {
    format: block.format,
    unit: block.unit,
    decimals: canvasChartReadingDecimals(
      block.series.flatMap((item) => item.points.slice(0, 2).map((point) => point.y)),
    ),
  };
}

/** Each series' start, end, and change, in series order. */
export function canvasSlopeReadings(
  series: ReadonlyArray<CanvasSlopeSeries>,
): ReadonlyArray<CanvasSlopeReading> {
  return series.map((item, seriesIndex) => {
    const start = item.points[0]?.y ?? 0;
    const end = item.points[1]?.y ?? start;
    return {
      seriesIndex,
      seriesId: String(item.seriesId),
      label: item.label,
      start,
      end,
      change: end - start,
      ratio: start === 0 ? undefined : (end - start) / Math.abs(start),
    };
  });
}

/**
 * Where labels wanted at `wanted` sit so that no two are closer than
 * `spacing`, kept between `top` and `bottom` while they fit. Each moves the
 * least it can: labels are pushed down from the highest, then pulled back up
 * from the bottom edge. Returned in the order they were asked for.
 */
export function spreadCanvasLabels(
  wanted: ReadonlyArray<number>,
  spacing: number,
  top: number,
  bottom: number,
): ReadonlyArray<number> {
  const order = wanted
    .map((y, index) => ({ y, index }))
    .sort((a, b) => a.y - b.y || a.index - b.index);
  const placed = order.map((item) => item.y);
  for (let position = 1; position < placed.length; position += 1) {
    placed[position] = Math.max(placed[position] ?? 0, (placed[position - 1] ?? 0) + spacing);
  }
  const last = placed.length - 1;
  if (last >= 0 && (placed[last] ?? 0) > bottom) {
    placed[last] = bottom;
    for (let position = last - 1; position >= 0; position -= 1) {
      placed[position] = Math.min(placed[position] ?? 0, (placed[position + 1] ?? 0) - spacing);
    }
  }
  // More labels than the height holds overlap at the top rather than leave it.
  for (let position = 0; position < placed.length; position += 1) {
    placed[position] = Math.max(top, placed[position] ?? top);
  }
  const result = Array.from({ length: wanted.length }, () => 0);
  order.forEach((item, position) => {
    result[item.index] = placed[position] ?? item.y;
  });
  return result;
}

export interface CanvasSlopeLine extends CanvasSlopeReading {
  readonly y1: number;
  readonly y2: number;
  /** Where each end's label sits down, after labels are pushed apart. */
  readonly startLabelY: number;
  readonly endLabelY: number;
}

export interface CanvasSlopeLayout {
  readonly width: number;
  readonly height: number;
  /** The left and right axes across. */
  readonly x1: number;
  readonly x2: number;
  readonly top: number;
  readonly bottom: number;
  readonly axis: CanvasChartValueAxis;
  /** The two categories, as the first series lists them. */
  readonly categories: readonly [number | string, number | string];
  readonly lines: ReadonlyArray<CanvasSlopeLine>;
}

// A label line at the extra-small size, with a little air between neighbours.
const LABEL_SPACING = 14;

/**
 * Lines between two axes `gutter` in from either edge, so each end's label
 * reads beside it, with the category names above the plot in `top`.
 */
export function layoutCanvasSlope(input: {
  readonly series: ReadonlyArray<CanvasSlopeSeries>;
  readonly width: number;
  readonly height: number;
  readonly gutter: number;
  readonly top?: number;
  readonly bottom?: number;
  readonly labelSpacing?: number;
}): CanvasSlopeLayout {
  const readings = canvasSlopeReadings(input.series);
  const axis = canvasChartValueAxis({
    values: readings.flatMap((reading) => [reading.start, reading.end]),
    includeZero: false,
  });
  const top = input.top ?? 28;
  const bottom = Math.max(top + 40, input.height - (input.bottom ?? 12));
  const x1 = input.gutter;
  const x2 = Math.max(x1 + 40, input.width - input.gutter);
  const yAt = (value: number) => bottom - canvasChartAxisShare(axis, value) * (bottom - top);
  const spacing = input.labelSpacing ?? LABEL_SPACING;
  const starts = spreadCanvasLabels(
    readings.map((reading) => yAt(reading.start)),
    spacing,
    top,
    bottom,
  );
  const ends = spreadCanvasLabels(
    readings.map((reading) => yAt(reading.end)),
    spacing,
    top,
    bottom,
  );
  const first = input.series[0]?.points;
  return {
    width: input.width,
    height: input.height,
    x1,
    x2,
    top,
    bottom,
    axis,
    categories: [first?.[0]?.x ?? "", first?.[1]?.x ?? ""],
    lines: readings.map((reading, index) => ({
      ...reading,
      y1: yAt(reading.start),
      y2: yAt(reading.end),
      startLabelY: starts[index] ?? yAt(reading.start),
      endLabelY: ends[index] ?? yAt(reading.end),
    })),
  };
}

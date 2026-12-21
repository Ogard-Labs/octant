import type { CanvasChartPoint } from "@octant/contracts/canvas";
import {
  canvasChartAxisShare,
  canvasChartValueAxis,
  type CanvasChartValueAxis,
} from "./canvasChartReadings";

/**
 * How a waterfall builds a total from its steps, worked out from the points
 * alone so the window, the exports, and a share's readings agree.
 *
 * Steps are read in order from zero. A step is a change: its bar runs from the
 * running total before it to the running total after it, rising or falling. A
 * step marked `total` stands on zero: as the first step it is the opening
 * figure the changes start from, and later it is the running total itself, a
 * subtotal or the closing figure, which the domain policy holds its reading
 * to. A thin connector carries each bar's end level across
 * to the next bar, so the eye follows the running total from step to step.
 */

export type CanvasWaterfallStepKind = "rise" | "fall" | "total";

export interface CanvasWaterfallStep {
  /** The step's place in the series. */
  readonly index: number;
  readonly x: number | string;
  readonly kind: CanvasWaterfallStepKind;
  /** The step's change; a total moves the running total by none when it matches. */
  readonly change: number;
  /** The running total before the step. */
  readonly before: number;
  /** The running total after the step. */
  readonly after: number;
  /** Where the bar starts and ends along the value axis. */
  readonly from: number;
  readonly to: number;
}

// Readings that add up to the total in a different order of rounding still match.
const TOTAL_TOLERANCE = 1e-9;

/** Whether a total step's reading is the running total, allowing for rounding in the sum. */
export function canvasWaterfallTotalMatches(reading: number, running: number): boolean {
  const scale = Math.max(1, Math.abs(reading), Math.abs(running));
  return Math.abs(reading - running) <= TOTAL_TOLERANCE * scale;
}

/** Each step with the running total before and after it, in the order the series lists them. */
export function canvasWaterfallSteps(
  points: ReadonlyArray<Pick<CanvasChartPoint, "x" | "y" | "total">>,
): ReadonlyArray<CanvasWaterfallStep> {
  let running = 0;
  return points.map((point, index): CanvasWaterfallStep => {
    const before = running;
    if (point.total === true) {
      running = point.y;
      return {
        index,
        x: point.x,
        kind: "total",
        change: point.y - before,
        before,
        after: point.y,
        from: 0,
        to: point.y,
      };
    }
    running = before + point.y;
    return {
      index,
      x: point.x,
      kind: point.y < 0 ? "fall" : "rise",
      change: point.y,
      before,
      after: running,
      from: before,
      to: running,
    };
  });
}

export interface CanvasWaterfallBar extends CanvasWaterfallStep {
  readonly left: number;
  readonly width: number;
  readonly top: number;
  readonly height: number;
  /** The bar's centre across, where its category label sits. */
  readonly center: number;
}

export interface CanvasWaterfallLayout {
  readonly width: number;
  readonly height: number;
  readonly plot: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  };
  readonly axis: CanvasChartValueAxis;
  readonly ticks: ReadonlyArray<{ readonly value: number; readonly y: number }>;
  /** Where zero sits down the plot. */
  readonly baseline: number;
  readonly bars: ReadonlyArray<CanvasWaterfallBar>;
  /** The running total carried from one bar's end to the next bar. */
  readonly connectors: ReadonlyArray<{
    readonly x1: number;
    readonly x2: number;
    readonly y: number;
  }>;
}

// A bar takes this share of its slot, as a single bar series does.
const BAR_SHARE = 0.64;
const MAX_BAR_WIDTH = 48;

/**
 * Bars left to right in step order, on one value axis that keeps zero and
 * every running total in view. The plot leaves `gutter` on the left for the
 * gridline labels and `bottom` below for the step labels.
 */
export function layoutCanvasWaterfall(input: {
  readonly points: ReadonlyArray<Pick<CanvasChartPoint, "x" | "y" | "total">>;
  readonly width: number;
  readonly height: number;
  readonly gutter?: number;
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
}): CanvasWaterfallLayout {
  const steps = canvasWaterfallSteps(input.points);
  const axis = canvasChartValueAxis({
    values: steps.flatMap((step) => [step.from, step.to]),
    includeZero: true,
  });
  const plot = {
    left: input.gutter ?? 52,
    right: Math.max((input.gutter ?? 52) + 40, input.width - (input.right ?? 12)),
    top: input.top ?? 12,
    bottom: Math.max((input.top ?? 12) + 40, input.height - (input.bottom ?? 28)),
  };
  const yAt = (value: number) =>
    plot.bottom - canvasChartAxisShare(axis, value) * (plot.bottom - plot.top);
  const slot = steps.length > 0 ? (plot.right - plot.left) / steps.length : 0;
  const barWidth = Math.max(2, Math.min(slot * BAR_SHARE, MAX_BAR_WIDTH));
  const bars = steps.map((step) => {
    const center = plot.left + slot * (step.index + 0.5);
    const y0 = yAt(step.from);
    const y1 = yAt(step.to);
    return {
      ...step,
      left: center - barWidth / 2,
      width: barWidth,
      top: Math.min(y0, y1),
      height: Math.max(1, Math.abs(y0 - y1)),
      center,
    };
  });
  const connectors = bars.slice(1).flatMap((bar, offset) => {
    const previous = bars[offset];
    if (previous === undefined) return [];
    return [{ x1: previous.left + previous.width, x2: bar.left, y: yAt(previous.after) }];
  });
  return {
    width: input.width,
    height: input.height,
    plot,
    axis,
    ticks: axis.ticks.map((value) => ({ value, y: yAt(value) })),
    baseline: yAt(0),
    bars,
    connectors,
  };
}

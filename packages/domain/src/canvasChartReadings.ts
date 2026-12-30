import type {
  CanvasChartBlock,
  CanvasChartPoint,
  CanvasMetricBlock,
  CanvasChartReferenceLine,
  CanvasChartScale,
  CanvasNumberFormat,
} from "@octant/contracts/canvas";
import { formatCanvasNumber, formatCanvasNumberFixed } from "./canvasNumberFormat";

/**
 * How a chart or a metric reads its values against a scale, a budget, and a
 * unit, worked out from the block alone so the screen renderer and the static
 * exports draw the same axis, the same flagged bars, the same horizontal rows,
 * and the same judgement of a metric against its target. Nothing here reads
 * view state: which series a reader hid is passed in.
 */

/**
 * Which side of its target a metric's value sits on, or undefined when the
 * metric names no target, its value is not a number, or its direction does
 * not say which side is good. A value exactly on the target meets it.
 */
export function canvasMetricTargetStanding(
  block: Pick<CanvasMetricBlock, "value" | "target" | "goodDirection">,
): "met" | "missed" | undefined {
  if (block.target === undefined || typeof block.value !== "number") return undefined;
  if (block.goodDirection === "down") return block.value <= block.target ? "met" : "missed";
  if (block.goodDirection === "up") return block.value >= block.target ? "met" : "missed";
  return undefined;
}

/**
 * A reading as the chart writes it: the shared number reading, then the unit.
 * With `decimals`, a plain number is written to that many places, so a chart
 * whose readings sit side by side writes them alike; a compact, percent,
 * byte, or duration format keeps its own places.
 */
export function formatCanvasChartReading(
  value: number,
  block: {
    readonly format?: CanvasNumberFormat | undefined;
    readonly unit?: string | undefined;
    readonly decimals?: number | undefined;
  },
  locale?: string,
): string {
  const reading =
    block.decimals !== undefined && (block.format === undefined || block.format === "number")
      ? formatCanvasNumberFixed(value, block.decimals, locale)
      : formatCanvasNumber(value, block.format, locale);
  return block.unit === undefined ? reading : `${reading} ${block.unit}`;
}

/**
 * The places a chart's readings share: the most any of them needs, up to the
 * three a plain number is written to, so "8" and "7.5" read "8.0" and "7.5".
 */
export function canvasChartReadingDecimals(values: ReadonlyArray<number>): number {
  let most = 0;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    const text = String(Math.round(Math.abs(value) * 1000) / 1000);
    const dot = text.indexOf(".");
    if (dot !== -1 && !text.includes("e")) most = Math.max(most, text.length - dot - 1);
  }
  return Math.min(3, most);
}

/**
 * A change as the chart writes it: signed, with a true minus sign, then the
 * unit, so a fall reads as one in words and never by colour alone.
 */
export function formatCanvasChartChange(
  value: number,
  block: {
    readonly format?: CanvasNumberFormat | undefined;
    readonly unit?: string | undefined;
    readonly decimals?: number | undefined;
  },
  locale?: string,
): string {
  const reading = formatCanvasChartReading(Math.abs(value), block, locale);
  if (value < 0) return `\u2212${reading}`;
  return value > 0 ? `+${reading}` : reading;
}

/** A ratio as a percentage to a tenth at most, such as "92.5%", signed when asked. */
export function formatCanvasChartPercent(ratio: number, signed = false): string {
  const value = Math.round(ratio * 1000) / 10;
  const magnitude = Math.abs(value);
  const text = `${Number.isInteger(magnitude) ? String(magnitude) : magnitude.toFixed(1)}%`;
  if (value < 0) return `\u2212${text}`;
  return signed && value > 0 ? `+${text}` : text;
}

export interface CanvasChartValueAxis {
  readonly scale: CanvasChartScale;
  readonly min: number;
  readonly max: number;
  /** Gridline values, lowest first. */
  readonly ticks: ReadonlyArray<number>;
  /** The distance between linear gridlines, which sets their labels' precision. */
  readonly step: number;
}

const UNIT_AXIS: CanvasChartValueAxis = { scale: "linear", min: 0, max: 1, ticks: [0, 1], step: 1 };

/**
 * A value axis a reader can scan. A linear axis puts about `target` gridlines
 * on round numbers (1, 2, 2.5, or 5 times a power of ten) that enclose every
 * value, keeping zero in view when bars measure from it. A log axis runs whole
 * powers of ten, with the 2 and 5 between them when it spans two decades or
 * fewer, so a 0.15 ms reading and a 190 ms one both keep a readable length.
 */
export function canvasChartValueAxis(input: {
  readonly values: ReadonlyArray<number>;
  readonly scale?: CanvasChartScale | undefined;
  readonly includeZero: boolean;
  readonly target?: number;
}): CanvasChartValueAxis {
  if (input.scale === "log") return logAxis(input.values);
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const value of input.values) {
    if (!Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  // A chart with nothing to read still draws a unit axis, so its block keeps
  // its height while the empty state says so.
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return linearAxis(0, 1, input.includeZero, input.target ?? 4);
  }
  // Counts are read on whole gridlines: no half a turn or two and a half files.
  const whole = input.values.every((value) => !Number.isFinite(value) || Number.isInteger(value));
  return linearAxis(min, max, input.includeZero, input.target ?? 4, whole);
}

function linearAxis(
  low: number,
  high: number,
  includeZero: boolean,
  target: number,
  whole = false,
): CanvasChartValueAxis {
  let min = includeZero ? Math.min(0, low) : low;
  let max = includeZero ? Math.max(0, high) : high;
  // Readings a few float steps apart are one value: the tolerance scales with
  // their size, or the step falls below what a float can add.
  const scale = Math.max(Math.abs(min), Math.abs(max));
  if (max - min <= Math.max(Number.EPSILON, scale * 1e-9)) {
    const pad = scale <= Number.EPSILON ? 1 : scale * 0.1;
    // Readings that are all nothing stand on zero: there is no less than none.
    min -= scale <= Number.EPSILON ? 0 : pad;
    max += pad;
  }
  const rough = (max - min) / Math.max(1, target);
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step =
    [1, 2, 2.5, 5, 10]
      .map((factor) => factor * magnitude)
      .find((value) => value >= rough && (!whole || Number.isInteger(value))) ??
    Math.max(whole ? 1 : 0, 10 * magnitude);
  if (!Number.isFinite(step) || step <= 0) return UNIT_AXIS;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  // Rounded through the step's own precision so 0.1 + 0.2 never labels a line
  // 0.30000000000000004, and counted by index so nothing accumulates.
  const decimals = Math.min(100, Math.max(0, -Math.floor(Math.log10(step)) + 1));
  const count = Math.round((end - start) / step);
  const ticks: number[] = [];
  for (let index = 0; index <= count; index += 1) {
    ticks.push(Number((start + index * step).toFixed(decimals)));
  }
  return { scale: "linear", min: start, max: end, ticks, step };
}

function logAxis(values: ReadonlyArray<number>): CanvasChartValueAxis {
  const positive = values.filter((value) => Number.isFinite(value) && value > 0);
  if (positive.length === 0) return { scale: "log", min: 1, max: 10, ticks: [1, 10], step: 1 };
  const low = Math.floor(Math.log10(Math.min(...positive)));
  let high = Math.ceil(Math.log10(Math.max(...positive)));
  if (high <= low) high = low + 1;
  const between = high - low <= 2 ? [2, 5] : [];
  const ticks: number[] = [];
  for (let exponent = low; exponent <= high; exponent += 1) {
    ticks.push(decade(1, exponent));
    if (exponent < high) for (const factor of between) ticks.push(decade(factor, exponent));
  }
  return { scale: "log", min: decade(1, low), max: decade(1, high), ticks, step: 1 };
}

function decade(factor: number, exponent: number): number {
  return Number((factor * 10 ** exponent).toPrecision(6));
}

/** Where a value sits along the axis: 0 at its minimum and 1 at its maximum. */
export function canvasChartAxisShare(axis: CanvasChartValueAxis, value: number): number {
  if (axis.scale === "log") {
    const low = Math.log10(axis.min);
    const span = Math.log10(axis.max) - low;
    if (!(value > 0) || span <= 0) return 0;
    return (Math.log10(value) - low) / span;
  }
  const span = axis.max - axis.min;
  return span <= 0 ? 0.5 : (value - axis.min) / span;
}

/**
 * Where a bar starts: zero on a linear axis (clamped into view), and the
 * axis's floor on a log axis, which has no zero.
 */
export function canvasChartBarBase(axis: CanvasChartValueAxis): number {
  return axis.scale === "log" ? axis.min : Math.max(axis.min, Math.min(axis.max, 0));
}

/**
 * The reference line a bar is judged past, or undefined. A bar is past an
 * `above` line when it is greater than the line's value and past a `below`
 * line when it is less; a bar exactly on the line is within it. When several
 * flagging lines judge the same bar, the last one listed decides, so an author
 * lists the stricter limit last.
 */
export function canvasChartFlaggingLine(
  lines: ReadonlyArray<CanvasChartReferenceLine> | undefined,
  value: number,
): CanvasChartReferenceLine | undefined {
  let flagging: CanvasChartReferenceLine | undefined;
  for (const line of lines ?? []) {
    if (line.flags === "above" && value > line.value) flagging = line;
    if (line.flags === "below" && value < line.value) flagging = line;
  }
  return flagging;
}

/** How a flagged bar's judgement reads aloud and in the data table. */
export function canvasChartFlagReading(line: CanvasChartReferenceLine): string {
  return `${line.flags === "below" ? "below" : "above"} ${line.label}`;
}

/** Every value the value axis must show: the readings and the reference lines. */
export function canvasChartAxisValues(
  block: Pick<CanvasChartBlock, "series" | "referenceLines">,
  hiddenSeriesIds: ReadonlySet<string> = new Set(),
): ReadonlyArray<number> {
  return [
    ...block.series
      .filter((series) => !hiddenSeriesIds.has(String(series.seriesId)))
      .flatMap((series) => series.points.map((point) => point.y)),
    ...(block.referenceLines ?? []).map((line) => line.value),
  ];
}

// The horizontal layout measures text by a mean advance at the 12px interface
// size, as the other deterministic layouts do; a label longer than its gutter
// is cut with an ellipsis and the data table carries it whole.
const CHARACTER_WIDTH = 6.5;
// A grouped bar is just taller than a written value, so two values in one
// category do not touch.
const SINGLE_BAR_THICKNESS = 14;
const GROUPED_BAR_THICKNESS = 12;
// The shared mark specification keeps a 2px gap between bars in one category.
const BAR_GAP = 2;
const CATEGORY_GAP = 12;
const AXIS_ROOM = 24;
const REFERENCE_LABEL_ROOM = 18;
const REFERENCE_ROW = 14;
const GUTTER_PAD = 12;
const MIN_GUTTER = 64;
const MIN_PLOT = 96;
const MIN_TICK_SPACING = 44;

export interface CanvasHorizontalBar {
  /** The series' index in the block, which picks its colour and dash. */
  readonly seriesIndex: number;
  readonly seriesId: string;
  readonly seriesLabel: string;
  readonly categoryIndex: number;
  readonly point: CanvasChartPoint;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** The reference line this bar is past, whose tone it takes. */
  readonly flag: CanvasChartReferenceLine | undefined;
  /** Another reading in its series is emphasized, so this one recedes. */
  readonly muted: boolean;
  /** The value as written at the bar's end and read aloud. */
  readonly reading: string;
  /** Where the written value and the point's note start. */
  readonly labelX: number;
}

export interface CanvasHorizontalBarsLayout {
  readonly width: number;
  readonly height: number;
  readonly plot: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  };
  readonly axis: CanvasChartValueAxis;
  readonly categories: ReadonlyArray<{
    readonly label: string;
    /** The label as it fits the gutter. */
    readonly text: string;
    readonly y: number;
  }>;
  readonly bars: ReadonlyArray<CanvasHorizontalBar>;
  readonly ticks: ReadonlyArray<{ readonly value: number; readonly x: number }>;
  readonly referenceLines: ReadonlyArray<{
    readonly line: CanvasChartReferenceLine;
    readonly x: number;
    readonly anchor: "start" | "middle" | "end";
    /** The label's baseline above the plot; a label that would overlap the one before it sits a row higher. */
    readonly labelY: number;
  }>;
}

/**
 * A bar or grouped bar chart laid on its side: categories down a left gutter
 * in the order the first series lists them, each category's bars stacked one
 * per visible series with the shared gap, the value axis along the bottom, and
 * room on the right for each bar's written value and note. The figure grows
 * taller with its categories rather than squeezing its bars.
 */
export function layoutCanvasHorizontalBars(input: {
  readonly block: CanvasChartBlock;
  readonly width: number;
  readonly hiddenSeriesIds?: ReadonlySet<string>;
  readonly locale?: string;
}): CanvasHorizontalBarsLayout {
  const { block, width } = input;
  const hidden = input.hiddenSeriesIds ?? new Set<string>();
  const visible = block.series
    .map((series, index) => ({ series, index }))
    .filter((item) => !hidden.has(String(item.series.seriesId)));
  const categoryLabels = (block.series[0]?.points ?? []).map((point) =>
    typeof point.x === "number" ? formatCanvasNumber(point.x, block.format, input.locale) : point.x,
  );
  const axis = canvasChartValueAxis({
    values: canvasChartAxisValues(block, hidden),
    scale: block.scale,
    includeZero: true,
  });
  const read = (value: number) => formatCanvasChartReading(value, block, input.locale);
  const longestLabel = Math.max(0, ...categoryLabels.map((label) => label.length));
  const gutter = Math.max(
    MIN_GUTTER,
    Math.min(width * 0.38, longestLabel * CHARACTER_WIDTH + GUTTER_PAD),
  );
  const tailText = (point: CanvasChartPoint) =>
    [block.valueLabels === true ? read(point.y) : undefined, point.note]
      .filter((part) => part !== undefined)
      .join("  ");
  const longestTail = Math.max(
    0,
    ...visible.flatMap((item) => item.series.points.map((point) => tailText(point).length)),
  );
  // The last tick's label is centred on the plot's edge, so half of it needs room.
  const tickRoom = (read(axis.max).length * CHARACTER_WIDTH) / 2;
  const tail = Math.min(
    width * 0.3,
    Math.max(tickRoom, longestTail === 0 ? 0 : longestTail * CHARACTER_WIDTH + 8),
  );
  const left = gutter;
  const right = Math.max(left + MIN_PLOT, width - tail);
  const xAt = (value: number) => left + canvasChartAxisShare(axis, value) * (right - left);
  const referenceLines = placeReferenceLabels(block.referenceLines ?? [], xAt, left, right);
  const labelRows = Math.max(0, ...referenceLines.map((placed) => placed.row + 1));
  const top = labelRows > 0 ? REFERENCE_LABEL_ROOM + (labelRows - 1) * REFERENCE_ROW : 4;
  const thickness = block.series.length > 1 ? GROUPED_BAR_THICKNESS : SINGLE_BAR_THICKNESS;
  const groupHeight =
    Math.max(1, visible.length) * thickness + Math.max(0, visible.length - 1) * BAR_GAP;
  const rowHeight = groupHeight + CATEGORY_GAP;
  const bottom = top + rowHeight * categoryLabels.length;
  const base = xAt(canvasChartBarBase(axis));
  const maxLabelChars = Math.max(2, Math.floor((gutter - GUTTER_PAD) / CHARACTER_WIDTH));

  const categories = categoryLabels.map((label, index) => ({
    label,
    text: fitText(label, maxLabelChars),
    y: top + rowHeight * index + rowHeight / 2,
  }));
  const bars: CanvasHorizontalBar[] = [];
  for (const [order, item] of visible.entries()) {
    const emphasized = item.series.points.some((point) => point.emphasis === true);
    for (const [categoryIndex, point] of item.series.points.entries()) {
      const end = xAt(point.y);
      const y = top + rowHeight * categoryIndex + CATEGORY_GAP / 2 + order * (thickness + BAR_GAP);
      const x = Math.min(base, end);
      bars.push({
        seriesIndex: item.index,
        seriesId: String(item.series.seriesId),
        seriesLabel: item.series.label,
        categoryIndex,
        point,
        x,
        y,
        width: Math.max(1, Math.abs(end - base)),
        height: thickness,
        flag: canvasChartFlaggingLine(block.referenceLines, point.y),
        muted: emphasized && point.emphasis !== true,
        reading: read(point.y),
        labelX: Math.max(base, end) + 6,
      });
    }
  }
  return {
    width,
    height: bottom + AXIS_ROOM,
    plot: { left, right, top, bottom },
    axis,
    categories,
    bars,
    ticks: thinTicks(
      axis,
      axis.ticks.map((value) => ({ value, x: xAt(value) })),
    ),
    referenceLines: referenceLines.map(({ line, x, anchor, row }) => ({
      line,
      x,
      anchor,
      // Row 0 sits just above the plot; each higher row one label height above it.
      labelY: top - 6 - row * REFERENCE_ROW,
    })),
  };
}

/**
 * Each reference label above its line, read inward near either edge. Walking
 * the lines left to right, a label that would overlap the last one placed in
 * a row moves up a row, so two budgets a few pixels apart keep both labels.
 */
function placeReferenceLabels(
  lines: ReadonlyArray<CanvasChartReferenceLine>,
  xAt: (value: number) => number,
  left: number,
  right: number,
): ReadonlyArray<{
  readonly line: CanvasChartReferenceLine;
  readonly x: number;
  readonly anchor: "start" | "middle" | "end";
  readonly row: number;
}> {
  const rowEnds: number[] = [];
  const placed = lines
    .map((line, index) => ({ line, index, x: xAt(line.value) }))
    .sort((a, b) => a.x - b.x || a.index - b.index)
    .map(({ line, index, x }) => {
      const anchor: "start" | "middle" | "end" =
        x > right - 40 ? "end" : x < left + 40 ? "start" : "middle";
      const extent = line.label.length * CHARACTER_WIDTH;
      const start = anchor === "start" ? x : anchor === "end" ? x - extent : x - extent / 2;
      let row = rowEnds.findIndex((end) => start >= end + 8);
      if (row === -1) row = rowEnds.length;
      rowEnds[row] = start + extent;
      return { line, index, x, anchor, row };
    });
  // Back in the author's order, so a renderer and a reader list them alike.
  return placed.sort((a, b) => a.index - b.index);
}

type AxisTick = { readonly value: number; readonly x: number };

/**
 * Gridlines a label apart. A tick closer than a label's width to the last one
 * kept is dropped, and the axis's last tick replaces the one before it so the
 * reader always sees where the axis ends. On a log axis the whole powers of
 * ten are placed first, since the reader counts decades by them, and a 2 or a
 * 5 between them only where it has room on both sides.
 */
function thinTicks(
  axis: CanvasChartValueAxis,
  ticks: ReadonlyArray<AxisTick>,
): ReadonlyArray<AxisTick> {
  const isDecade = (tick: AxisTick) => Number.isInteger(Math.log10(tick.value));
  const primary = axis.scale === "log" ? ticks.filter(isDecade) : ticks;
  const kept: AxisTick[] = [];
  for (const tick of primary) {
    const last = kept[kept.length - 1];
    if (last === undefined || tick.x - last.x >= MIN_TICK_SPACING) kept.push(tick);
  }
  const end = primary[primary.length - 1];
  if (end !== undefined && kept[kept.length - 1] !== end) {
    kept.splice(kept.length - 1, 1, end);
  }
  if (axis.scale !== "log") return kept;
  for (const tick of ticks) {
    if (isDecade(tick)) continue;
    if (kept.every((other) => Math.abs(other.x - tick.x) >= MIN_TICK_SPACING)) kept.push(tick);
  }
  return kept.sort((a, b) => a.x - b.x);
}

function fitText(value: string, characters: number): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  return collapsed.length <= characters ? collapsed : `${collapsed.slice(0, characters - 1)}…`;
}

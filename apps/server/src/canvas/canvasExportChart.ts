import type { CanvasBlock, CanvasStatusTone } from "@octant/contracts/canvas";
import {
  canvasBulletBandReading,
  canvasBulletRows,
  layoutCanvasBullet,
} from "@octant/domain/canvas-bullet-layout";
import {
  canvasChartAxisShare,
  canvasChartAxisValues,
  canvasChartBarBase,
  canvasChartFlaggingLine,
  canvasChartValueAxis,
  formatCanvasChartChange,
  formatCanvasChartPercent,
  formatCanvasChartReading,
  layoutCanvasHorizontalBars,
} from "@octant/domain/canvas-chart-readings";
import {
  canvasChartDrawsSmallMultiples,
  layoutCanvasSmallMultiples,
} from "@octant/domain/canvas-chart-small-multiples";
import { canvasDesignSystemSeries } from "@octant/domain/canvas-design-system-policy";
import { formatCanvasNumber } from "@octant/domain/canvas-number-format";
import { layoutCanvasSankey } from "@octant/domain/canvas-sankey-layout";
import {
  canvasSlopeReadingFormat,
  canvasSlopeReadings,
  layoutCanvasSlope,
} from "@octant/domain/canvas-slope-layout";
import {
  canvasWaterfallSteps,
  layoutCanvasWaterfall,
} from "@octant/domain/canvas-waterfall-layout";
import {
  CHART_BAR_GAP,
  CHART_BAR_RADIUS,
  CHART_DOT_RADIUS,
  CHART_GRID_LINE_COUNT,
  CHART_LINE_WIDTH,
  DEFAULT_LIGHT_TOKENS,
} from "@octant/theme";
import { escapeXml } from "./artifactRender";

/**
 * A Canvas chart as the HTML export draws it: plain SVG elements on the light
 * scheme, to the shared mark specifications, with no script, id, or reference
 * out. The thumbnail in `artifactRender` is a glance; this is the picture a
 * reader of an exported file reads instead of the screen, so it keeps the
 * axis, the gridlines, the readings a mark needs, and a legend. Every label a
 * chart carries passes `label`, which decides what text may leave the host.
 */
export interface CanvasExportDrawing {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly markup: string;
  /** Drawn under the picture as text, so it wraps on a narrow page. */
  readonly legend?: ReadonlyArray<CanvasExportLegendEntry>;
}

export interface CanvasExportLegendEntry {
  readonly label: string;
  readonly color: string;
  /** A line series' swatch is a stroke, dashed when its line is. */
  readonly line?: "solid" | "dashed";
}

type ChartBlock = Extract<CanvasBlock, { readonly kind: "chart" }>;
type Label = (value: string) => string;

const token = (id: string, fallback: string): string => DEFAULT_LIGHT_TOKENS[id] ?? fallback;

/**
 * The six series hues. The theme states that its palette follows the chart
 * series (yellow is series 1; teal, pink, purple, green, and blue follow), so
 * an export reads them from the theme rather than restating colours.
 */
export const EXPORT_SERIES_COLORS: ReadonlyArray<string> = [
  token("palette-yellow", "#8a6218"),
  token("palette-teal", "#0f6f68"),
  token("palette-pink", "#b3356e"),
  token("palette-purple", "#5b4bb0"),
  token("palette-green", "#41761c"),
  token("palette-blue", "#1e5fae"),
];
/** A line is also told apart by its dash, so colour is never the only difference. */
const SERIES_DASHES: ReadonlyArray<string | undefined> = [
  undefined,
  "6 3",
  "2 3",
  "9 3 2 3",
  "1 4",
  "12 4",
];
// An export takes the app's quiet inks (maintainer decision, 2026-12-04): text
// in the reading ink, small labels in the meta ink. A note on a node's fill takes
// the secondary ink, because the meta ink read 4.45:1 on a mind map's node.
export const EXPORT_INK = token("text-primary", "#4a4a4e");
export const EXPORT_MUTED = token("text-muted", "#6e6e72");
export const EXPORT_SECONDARY = token("text-secondary", "#58585c");
/**
 * The ground a chart sits on, which a note's halo is stroked in so the note
 * reads clear of a line or bar it sits over; a look's stylesheet redraws it
 * in the look's own ground.
 */
export const EXPORT_HALO = token("workspace", "#ffffff");
const AXIS = token("border-strong", "#bdbdbb");
const GRID = token("border", "#e0e0de");
/** The axis and grid inks, which a look's stylesheet redraws in its own lines. */
export const EXPORT_AXIS = AXIS;
export const EXPORT_GRID = GRID;
/** A reference line's tone and the bars it flags, as the light scheme's text roles. */
const TONE_INK: Readonly<Record<CanvasStatusTone, string>> = {
  neutral: EXPORT_SECONDARY,
  info: token("accent-text", "#8a6218"),
  success: token("success-text", "#0f6144"),
  warning: token("warning-text", "#8a5a00"),
  danger: token("danger-text", "#a8102f"),
};

function flagInk(block: ChartBlock, value: number): string | undefined {
  const flag = canvasChartFlaggingLine(block.referenceLines, value);
  return flag === undefined ? undefined : TONE_INK[flag.tone ?? "neutral"];
}

const WIDTH = 560;
const PLOT_HEIGHT = 220;
const GUTTER_LEFT = 52;
const GUTTER_RIGHT = 12;
const GUTTER_TOP = 10;
const GUTTER_BOTTOM = 26;
const FONT = 12;

/** The six series colours an export draws with, in series order. */
export type ExportPalette = ReadonlyArray<string>;

/**
 * The palette for a Canvas that follows a design system: each series colour
 * it names, and the theme's own where it names none, so a chart never draws a
 * series without a colour.
 */
export function exportSeriesPalette(
  designSystem: { readonly brand: Readonly<Record<string, string>> } | undefined,
): ExportPalette {
  if (designSystem === undefined) return EXPORT_SERIES_COLORS;
  return canvasDesignSystemSeries(designSystem.brand).map(
    (value, index) => value ?? EXPORT_SERIES_COLORS[index] ?? EXPORT_INK,
  );
}

export function seriesColor(index: number, palette: ExportPalette = EXPORT_SERIES_COLORS): string {
  return palette[index % palette.length] ?? EXPORT_INK;
}

/**
 * The palette a data story's step draws with: each highlighted series in its
 * own colour and the rest in the axis ink, which a look remaps as it does the
 * axis, so the step's series stand out on every scheme. One entry per series,
 * so a chart of more than six series keeps each one's place.
 */
export function canvasExportStoryPalette(
  series: ReadonlyArray<{ readonly seriesId: string }>,
  highlight: ReadonlySet<string> | undefined,
  palette: ExportPalette = EXPORT_SERIES_COLORS,
): ExportPalette {
  if (highlight === undefined) return palette;
  return series.map((item, index) =>
    highlight.has(String(item.seriesId)) ? seriesColor(index, palette) : AXIS,
  );
}

function seriesDash(index: number): string | undefined {
  return SERIES_DASHES[index % SERIES_DASHES.length];
}

export function round(value: number): string {
  return String(Math.round(value * 100) / 100);
}

export function svgText(
  x: number,
  y: number,
  value: string,
  options: {
    readonly anchor?: "start" | "middle" | "end";
    readonly fill?: string;
    readonly size?: number;
    readonly weight?: number;
    /** A ground stroked behind the letters, so the text reads clear of a mark under it. */
    readonly halo?: string;
  } = {},
): string {
  if (value.length === 0) return "";
  const anchor = options.anchor === undefined ? "" : ` text-anchor="${options.anchor}"`;
  const weight = options.weight === undefined ? "" : ` font-weight="${String(options.weight)}"`;
  const halo =
    options.halo === undefined
      ? ""
      : ` stroke="${options.halo}" stroke-width="5" stroke-linejoin="round" paint-order="stroke"`;
  return `<text x="${round(x)}" y="${round(y)}" font-size="${String(options.size ?? FONT)}" fill="${options.fill ?? EXPORT_MUTED}"${anchor}${weight}${halo}>${escapeXml(value)}</text>`;
}

/** A label cut to what its slot holds, with an ellipsis rather than a wrap. */
export function fit(value: string, characters: number): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  const room = Math.max(2, characters);
  return collapsed.length <= room ? collapsed : `${collapsed.slice(0, room - 1)}…`;
}

interface Axis {
  readonly min: number;
  readonly max: number;
  readonly ticks: ReadonlyArray<number>;
}

/** Round gridlines (1, 2, 2.5, or 5 times a power of ten) that enclose every reading. */
function niceAxis(min: number, max: number, includeZero: boolean): Axis {
  let low = includeZero ? Math.min(0, min) : min;
  let high = includeZero ? Math.max(0, max) : max;
  if (!Number.isFinite(low) || !Number.isFinite(high)) return { min: 0, max: 1, ticks: [0, 1] };
  const scale = Math.max(Math.abs(low), Math.abs(high));
  if (high - low <= Math.max(Number.EPSILON, scale * 1e-9)) {
    const pad = scale <= Number.EPSILON ? 1 : scale * 0.1;
    low -= pad;
    high += pad;
  }
  const rough = (high - low) / CHART_GRID_LINE_COUNT;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step =
    [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((value) => value >= rough) ??
    10 * magnitude;
  if (!Number.isFinite(step) || step <= 0) return { min: 0, max: 1, ticks: [0, 1] };
  const start = Math.floor(low / step) * step;
  const end = Math.ceil(high / step) * step;
  const decimals = Math.max(0, -Math.floor(Math.log10(step)) + 1);
  const count = Math.round((end - start) / step);
  const ticks: number[] = [];
  for (let index = 0; index <= count; index += 1) {
    ticks.push(Number((start + index * step).toFixed(decimals)));
  }
  return { min: start, max: end, ticks };
}

function categoryText(x: number | string, block: ChartBlock, label: Label): string {
  return typeof x === "number" ? formatCanvasNumber(x, block.format) : label(x);
}

/**
 * The chart's picture, or undefined when it has nothing to draw. The reading
 * the export writes beside it carries every value either way.
 */
export function drawCanvasExportChart(
  block: ChartBlock,
  label: Label,
  palette: ExportPalette = EXPORT_SERIES_COLORS,
): CanvasExportDrawing | undefined {
  switch (block.chartType) {
    case "pie":
    case "donut":
      return partToWhole(block, label, palette);
    case "funnel":
      return funnel(block, label, palette);
    case "radar":
      return radar(block, label, palette);
    case "sankey":
      return sankey(block, label, palette);
    case "waterfall":
      return waterfall(block, label, palette);
    case "bullet":
      return bullet(block, label, palette);
    case "slope":
      return slope(block, label, palette);
    case "line":
    case "area":
    case "bar":
    case "scatter":
    case "distribution":
    case "stacked-bar":
    case "grouped-bar":
    case "bar-line":
      if (canvasChartDrawsSmallMultiples(block)) return smallMultiples(block, label, palette);
      return block.orientation === "horizontal"
        ? horizontalBars(block, label, palette)
        : cartesian(block, label, palette);
    default: {
      const unhandled: never = block.chartType;
      return unhandled;
    }
  }
}

/**
 * Every reading of a waterfall, bullet, or slope chart as an export lists it
 * under the picture, in the words its readings table uses, or undefined for
 * any other chart type. `read` writes a value with its unit.
 */
export function canvasExportChangeChartReadings(
  block: ChartBlock,
  label: Label,
  read: (value: number) => string,
): ReadonlyArray<string> | undefined {
  const change = (value: number) => label(formatCanvasChartChange(value, block));
  switch (block.chartType) {
    case "waterfall":
      return canvasWaterfallSteps(block.series[0]?.points ?? []).map((step) => {
        const name = categoryText(step.x, block, label);
        return step.kind === "total"
          ? `${name}: total ${read(step.after)}`
          : `${name}: ${change(step.change)}, running total ${read(step.after)}`;
      });
    case "bullet":
      return canvasBulletRows(block.series[0]?.points ?? []).map((row) =>
        [
          `${categoryText(row.x, block, label)}: ${read(row.reading)}`,
          `goal ${read(row.target)}`,
          row.ofTarget === undefined
            ? undefined
            : `${formatCanvasChartPercent(row.ofTarget)} of goal`,
          row.band === undefined ? undefined : `band ${canvasBulletBandReading(row)}`,
        ]
          .filter((part) => part !== undefined)
          .join(", "),
      );
    case "slope": {
      const points = block.series[0]?.points;
      const from = categoryText(points?.[0]?.x ?? "", block, label);
      const to = categoryText(points?.[1]?.x ?? "", block, label);
      // Every reading of a slope shares the chart's decimals, as its picture does.
      const shared = canvasSlopeReadingFormat(block);
      const readShared = (value: number) => label(formatCanvasChartReading(value, shared));
      const changeShared = (value: number) => label(formatCanvasChartChange(value, shared));
      return canvasSlopeReadings(block.series).map(
        (reading) =>
          `${label(reading.label)}: ${readShared(reading.start)} at ${from}, ${readShared(reading.end)} at ${to}, ${changeShared(reading.change)}${
            reading.ratio === undefined ? "" : ` (${formatCanvasChartPercent(reading.ratio, true)})`
          }`,
      );
    }
    default:
      return undefined;
  }
}

/** A gridline's label; the unit is written once, on the largest gridline. */
function tickLabel(tick: number, last: boolean, block: ChartBlock): string {
  const reading = formatCanvasNumber(tick, block.format);
  return last && block.unit !== undefined ? `${reading} ${block.unit}` : reading;
}

function legendFor(
  block: ChartBlock,
  label: Label,
  palette: ExportPalette,
): ReadonlyArray<CanvasExportLegendEntry> {
  // A flagging line keys the tone its bars take, in words, as on screen.
  const flags = (block.referenceLines ?? [])
    .filter((line) => line.flags !== undefined)
    .map((line) => ({
      label: label(`${line.flags === "below" ? "Below" : "Above"} ${line.label}`),
      color: TONE_INK[line.tone ?? "neutral"],
    }));
  // One series is named by the Canvas around it, as on screen.
  if (block.series.length < 2) return flags;
  return [...seriesLegend(block, label, palette), ...flags];
}

function seriesLegend(
  block: ChartBlock,
  label: Label,
  palette: ExportPalette,
): ReadonlyArray<CanvasExportLegendEntry> {
  return block.series.map((series, index) => {
    const line =
      block.chartType === "line" ||
      block.chartType === "area" ||
      block.chartType === "radar" ||
      block.chartType === "slope" ||
      (block.chartType === "bar-line" && series.mark === "line");
    return {
      label: label(series.label),
      color: seriesColor(index, palette),
      ...(line ? { line: seriesDash(index) === undefined ? "solid" : "dashed" } : {}),
    };
  });
}

/** How tall a small chart's series name stands above it. */
const SMALL_MULTIPLE_TITLE = 18;

/**
 * A line, area, or bar chart drawn as one small chart per series, in the grid
 * the screen lays out, at the export's width: each in its series' colour,
 * under its series' name, on the value axis of the whole chart.
 */
function smallMultiples(
  block: ChartBlock,
  label: Label,
  palette: ExportPalette,
): CanvasExportDrawing | undefined {
  const layout = layoutCanvasSmallMultiples({ count: block.series.length, width: WIDTH });
  const axisValues = canvasChartAxisValues(block);
  const panels = layout.cells.flatMap((cell) => {
    const series = block.series[cell.seriesIndex];
    if (series === undefined) return [];
    const drawing = cartesian(
      { ...block, series: [series] },
      label,
      [seriesColor(cell.seriesIndex, palette)],
      { width: layout.cellWidth, axisValues },
    );
    return drawing === undefined ? [] : [{ cell, series, drawing }];
  });
  if (panels.length === 0) return undefined;
  const panelHeight = Math.max(...panels.map((panel) => panel.drawing.height));
  const rowHeight = SMALL_MULTIPLE_TITLE + panelHeight + layout.gap;
  const markup = panels.map(({ cell, series, drawing }) => {
    const top = cell.row * rowHeight;
    return `${svgText(cell.x + GUTTER_LEFT, top + 12, fit(label(series.label), Math.floor((layout.cellWidth - GUTTER_LEFT) / 7)), { fill: EXPORT_INK, weight: 600 })}<g transform="translate(${round(cell.x)},${round(top + SMALL_MULTIPLE_TITLE)})">${drawing.markup}</g>`;
  });
  const legend = legendFor(block, label, palette);
  return {
    label: chartLabel(block, label),
    width: WIDTH,
    height: layout.rows * rowHeight - layout.gap,
    markup: markup.join(""),
    ...(legend.length === 0 ? {} : { legend }),
  };
}

function cartesian(
  block: ChartBlock,
  label: Label,
  palette: ExportPalette,
  frame: {
    /** The picture's width, narrower than the export's for a small chart. */
    readonly width?: number;
    /** The readings the value axis spans, when small charts share it. */
    readonly axisValues?: ReadonlyArray<number>;
  } = {},
): CanvasExportDrawing | undefined {
  const frameWidth = frame.width ?? WIDTH;
  const first = block.series[0];
  if (first === undefined) return undefined;
  const stacked = block.chartType === "stacked-bar";
  const numericX =
    block.chartType === "scatter" &&
    block.series.every((s) => s.points.every((p) => typeof p.x === "number"));
  const count = Math.max(...block.series.map((series) => series.points.length));
  const values = block.series.flatMap((series) => series.points.map((point) => point.y));
  let low = Math.min(...values);
  let high = Math.max(...values);
  if (stacked) {
    const totals = first.points.map((_point, index) =>
      block.series.reduce((sum, series) => sum + Math.max(0, series.points[index]?.y ?? 0), 0),
    );
    low = 0;
    high = Math.max(...totals);
  }
  // Lines and areas run edge to edge; bars and categorical points sit in the
  // middle of their band. Bars and areas measure from zero. The value axis is
  // the one the screen reads, log or linear, and keeps every reference line
  // in view.
  const edgeToEdge = block.chartType === "line" || block.chartType === "area";
  const axis = stacked
    ? canvasChartValueAxis({
        values: [low, high],
        includeZero: true,
        target: CHART_GRID_LINE_COUNT,
      })
    : canvasChartValueAxis({
        values: frame.axisValues ?? canvasChartAxisValues(block),
        scale: block.scale,
        includeZero: block.chartType !== "line" && block.chartType !== "scatter",
        target: CHART_GRID_LINE_COUNT,
      });
  const references = block.referenceLines ?? [];
  const left = GUTTER_LEFT;
  const right = frameWidth - GUTTER_RIGHT;
  const top = GUTTER_TOP + (references.length > 0 || block.valueLabels === true ? 12 : 0);
  const bottom = top + PLOT_HEIGHT;
  const y = (value: number) => bottom - canvasChartAxisShare(axis, value) * (bottom - top);
  const xs = numericX ? block.series.flatMap((s) => s.points.map((p) => Number(p.x))) : [];
  const xAxis = numericX ? niceAxis(Math.min(...xs), Math.max(...xs), false) : undefined;
  const band = (right - left) / Math.max(1, count);
  const xAt = (index: number, raw: number | string): number => {
    if (xAxis !== undefined && typeof raw === "number") {
      return left + ((raw - xAxis.min) / (xAxis.max - xAxis.min || 1)) * (right - left);
    }
    if (edgeToEdge) {
      return count <= 1 ? (left + right) / 2 : left + (index / (count - 1)) * (right - left);
    }
    return left + band * (index + 0.5);
  };
  const parts: string[] = [];
  const floor = canvasChartBarBase(axis);
  for (const [index, tick] of axis.ticks.entries()) {
    const at = y(tick);
    parts.push(
      `<line x1="${round(left)}" x2="${round(right)}" y1="${round(at)}" y2="${round(at)}" stroke="${tick === floor ? AXIS : GRID}" stroke-width="1"/>`,
      svgText(left - 6, at + 4, tickLabel(tick, index === axis.ticks.length - 1, block), {
        anchor: "end",
      }),
    );
  }
  // Category labels along the bottom, thinned so neighbours never overlap.
  const labelEvery = Math.max(1, Math.ceil(count / Math.max(1, Math.floor((right - left) / 56))));
  if (xAxis === undefined) {
    first.points.forEach((point, index) => {
      if (index % labelEvery !== 0) return;
      parts.push(
        svgText(xAt(index, point.x), bottom + 16, fit(categoryText(point.x, block, label), 12), {
          anchor: "middle",
        }),
      );
    });
  } else {
    for (const tick of xAxis.ticks) {
      parts.push(
        svgText(xAt(0, tick), bottom + 16, formatCanvasNumber(tick, block.format), {
          anchor: "middle",
        }),
      );
    }
  }

  const bars = block.series
    .map((series, index) => ({ series, index }))
    .filter(({ series }) =>
      block.chartType === "bar-line"
        ? series.mark === "bar"
        : block.chartType === "bar" ||
          block.chartType === "distribution" ||
          block.chartType === "grouped-bar" ||
          block.chartType === "stacked-bar",
    );
  const lines = block.series
    .map((series, index) => ({ series, index }))
    .filter(({ series }) =>
      block.chartType === "bar-line"
        ? series.mark === "line"
        : block.chartType === "line" || block.chartType === "area",
    );

  // Where each single bar's end sits, so its value and callout follow it.
  const barEnds = new Map<string, { readonly x: number; readonly top: number }>();
  if (bars.length > 0) {
    // A distribution's bars touch because the density is the subject; every
    // other bar keeps the shared gap.
    const gap = block.chartType === "distribution" ? 0 : CHART_BAR_GAP;
    const inner = block.chartType === "distribution" ? band : band * 0.6;
    const groups = stacked ? 1 : bars.length;
    const width = Math.max(1, (inner - gap * (groups - 1)) / groups);
    const base = y(floor);
    for (let index = 0; index < count; index += 1) {
      let stackTop = base;
      bars.forEach(({ series, index: seriesIndex }, position) => {
        const value = series.points[index]?.y;
        if (value === undefined) return;
        const x =
          left + band * index + (band - inner) / 2 + (stacked ? 0 : position * (width + gap));
        let from: number;
        let to: number;
        if (stacked) {
          to = stackTop;
          from = stackTop - (base - y(Math.max(0, value)));
          stackTop = from;
        } else {
          from = Math.min(y(value), base);
          to = Math.max(y(value), base);
        }
        const height = Math.max(0, to - from);
        if (height <= 0) return;
        // As on screen, a series that emphasizes a reading leaves its other
        // bars in the muted ink.
        const muted =
          series.points.some((point) => point.emphasis === true) &&
          series.points[index]?.emphasis !== true;
        // A bar past a flagging reference line takes the line's tone.
        const fill = flagInk(block, value) ?? (muted ? AXIS : seriesColor(seriesIndex, palette));
        parts.push(
          `<rect x="${round(x)}" y="${round(from)}" width="${round(width)}" height="${round(height)}" rx="${String(Math.min(CHART_BAR_RADIUS, width / 2))}" fill="${fill}"/>`,
        );
        barEnds.set(`${String(seriesIndex)}:${String(index)}`, { x: x + width / 2, top: from });
        const written = formatCanvasChartReading(value, block);
        if (block.valueLabels === true && written.length * 6 <= band / groups) {
          // A bar below the baseline ends at its foot, so its value is written
          // under it, as the screen writes it.
          const downward = !stacked && y(value) > base;
          parts.push(
            svgText(x + width / 2, downward ? to + 12 : from - 4, label(written), {
              anchor: "middle",
              size: 11,
            }),
          );
        }
      });
    }
  }

  // Budgets and limits, dashed across the plot with the label at the right end.
  for (const line of references) {
    const at = y(line.value);
    const ink = TONE_INK[line.tone ?? "neutral"];
    parts.push(
      `<line x1="${round(left)}" x2="${round(right)}" y1="${round(at)}" y2="${round(at)}" stroke="${ink}" stroke-width="1" stroke-dasharray="4 3"/>`,
      svgText(right, at - 4, label(line.label), { anchor: "end", fill: ink, size: 11 }),
    );
  }

  for (const { series, index } of lines) {
    const points = series.points.map((point, position) => ({
      x: xAt(position, point.x),
      y: y(point.y),
    }));
    const path = points
      .map((point, position) => `${position === 0 ? "M" : "L"}${round(point.x)} ${round(point.y)}`)
      .join(" ");
    const color = seriesColor(index, palette);
    if (block.chartType === "area") {
      const baseline = y(Math.max(axis.min, 0));
      const last = points.at(-1);
      const firstPoint = points[0];
      if (last !== undefined && firstPoint !== undefined) {
        parts.push(
          `<path d="${path} L${round(last.x)} ${round(baseline)} L${round(firstPoint.x)} ${round(baseline)} Z" fill="${color}" fill-opacity="0.16"/>`,
        );
      }
    }
    const dash = seriesDash(index);
    parts.push(
      `<path d="${path}" fill="none" stroke="${color}" stroke-width="${String(CHART_LINE_WIDTH)}" stroke-linecap="round" stroke-linejoin="round"${dash === undefined ? "" : ` stroke-dasharray="${dash}"`}/>`,
    );
    for (const point of points) {
      parts.push(
        `<circle cx="${round(point.x)}" cy="${round(point.y)}" r="${String(CHART_DOT_RADIUS)}" fill="${color}"/>`,
      );
    }
  }

  if (block.chartType === "scatter") {
    block.series.forEach((series, index) => {
      series.points.forEach((point, position) => {
        parts.push(
          `<circle cx="${round(xAt(position, point.x))}" cy="${round(y(point.y))}" r="${String(CHART_DOT_RADIUS + 1)}" fill="${seriesColor(index, palette)}" fill-opacity="0.85"/>`,
        );
      });
    });
  }

  // The author's callouts, in the text ink just above the point or bar they
  // name, and above a bar's written value when it has one.
  if (
    block.chartType === "line" ||
    block.chartType === "area" ||
    block.chartType === "scatter" ||
    block.chartType === "bar" ||
    block.chartType === "distribution" ||
    block.chartType === "grouped-bar"
  ) {
    for (const [seriesIndex, series] of block.series.entries()) {
      series.points.forEach((point, position) => {
        if (point.note === undefined) return;
        const end = barEnds.get(`${String(seriesIndex)}:${String(position)}`);
        const x = end?.x ?? xAt(position, point.x);
        const anchor = x > right - 48 ? "end" : x < left + 48 ? "start" : "middle";
        const rise = end !== undefined && block.valueLabels === true ? 22 : 8;
        parts.push(
          svgText(x, Math.max(top + 10, (end?.top ?? y(point.y)) - rise), label(point.note), {
            anchor,
            fill: EXPORT_INK,
            weight: 600,
            halo: EXPORT_HALO,
          }),
        );
      });
    }
  }

  const legend = legendFor(block, label, palette);
  return {
    label: chartLabel(block, label),
    width: frameWidth,
    height: bottom + GUTTER_BOTTOM,
    markup: parts.join(""),
    ...(legend.length === 0 ? {} : { legend }),
  };
}

/**
 * A bar or grouped bar chart on its side, drawn from the same layout the
 * screen draws: category names in the gutter, the value axis along the
 * bottom, reference lines with their labels above the plot, and each bar's
 * value and note at its end.
 */
function horizontalBars(
  block: ChartBlock,
  label: Label,
  palette: ExportPalette,
): CanvasExportDrawing | undefined {
  if (block.series[0] === undefined) return undefined;
  const layout = layoutCanvasHorizontalBars({ block, width: WIDTH });
  const { plot } = layout;
  const parts: string[] = [];
  for (const [index, tick] of layout.ticks.entries()) {
    const last = index === layout.ticks.length - 1;
    parts.push(
      `<line x1="${round(tick.x)}" x2="${round(tick.x)}" y1="${round(plot.top)}" y2="${round(plot.bottom)}" stroke="${GRID}" stroke-width="1"/>`,
      svgText(
        last ? Math.min(tick.x + 12, WIDTH) : tick.x,
        plot.bottom + 16,
        tickLabel(tick.value, last, block),
        { anchor: last ? "end" : "middle" },
      ),
    );
  }
  const base =
    plot.left +
    canvasChartAxisShare(layout.axis, canvasChartBarBase(layout.axis)) * (plot.right - plot.left);
  parts.push(
    `<line x1="${round(base)}" x2="${round(base)}" y1="${round(plot.top)}" y2="${round(plot.bottom)}" stroke="${AXIS}" stroke-width="1"/>`,
  );
  for (const category of layout.categories) {
    parts.push(
      svgText(plot.left - 8, category.y + 4, label(category.text), {
        anchor: "end",
        fill: EXPORT_INK,
      }),
    );
  }
  for (const bar of layout.bars) {
    const fill =
      bar.flag !== undefined
        ? TONE_INK[bar.flag.tone ?? "neutral"]
        : bar.muted
          ? AXIS
          : seriesColor(bar.seriesIndex, palette);
    parts.push(
      `<rect x="${round(bar.x)}" y="${round(bar.y)}" width="${round(bar.width)}" height="${round(bar.height)}" rx="${String(Math.min(CHART_BAR_RADIUS, bar.height / 2))}" fill="${fill}"/>`,
    );
    const written = block.valueLabels === true ? label(bar.reading) : "";
    const note = bar.point.note === undefined ? "" : label(bar.point.note);
    const middle = bar.y + bar.height / 2 + 4;
    if (written !== "") parts.push(svgText(bar.labelX, middle, written, { size: 11 }));
    if (note !== "") {
      const after = written === "" ? 0 : (written.length + 2) * 6.5;
      parts.push(
        svgText(bar.labelX + after, middle, note, { fill: EXPORT_INK, size: 11, weight: 600 }),
      );
    }
  }
  for (const { line, x, anchor, labelY } of layout.referenceLines) {
    const ink = TONE_INK[line.tone ?? "neutral"];
    parts.push(
      `<line x1="${round(x)}" x2="${round(x)}" y1="${round(labelY + 4)}" y2="${round(plot.bottom)}" stroke="${ink}" stroke-width="1" stroke-dasharray="4 3"/>`,
      svgText(x, labelY, label(line.label), { anchor, fill: ink, size: 11 }),
    );
  }
  const legend = legendFor(block, label, palette);
  return {
    label: chartLabel(block, label),
    width: WIDTH,
    height: layout.height,
    markup: parts.join(""),
    ...(legend.length === 0 ? {} : { legend }),
  };
}

function chartLabel(block: ChartBlock, label: Label): string {
  const names = block.series.map((series) => label(series.label)).filter((name) => name !== "");
  const kind = block.chartType.replace("-", " ");
  return names.length === 0 ? `${kind} chart` : `${kind} chart of ${names.join(", ")}`;
}

function partToWhole(
  block: ChartBlock,
  label: Label,
  palette: ExportPalette,
): CanvasExportDrawing | undefined {
  const series = block.series[0];
  if (series === undefined) return undefined;
  const total = series.points.reduce((sum, point) => sum + Math.max(0, point.y), 0);
  const size = 220;
  const cx = size / 2;
  const cy = size / 2;
  const outer = 100;
  const inner = block.chartType === "donut" ? 62 : 0;
  const parts: string[] = [];
  let cursor = -Math.PI / 2;
  series.points.forEach((point, index) => {
    const fraction = total > 0 ? Math.max(0, point.y) / total : 0;
    const start = cursor;
    const end = cursor + fraction * Math.PI * 2;
    cursor = end;
    const path = ringPath(cx, cy, outer, inner, start, end);
    if (path !== "") {
      parts.push(
        `<path d="${path}" fill="${seriesColor(index, palette)}" stroke="#ffffff" stroke-width="1.5" fill-rule="evenodd"/>`,
      );
    }
  });
  return {
    label: chartLabel(block, label),
    width: size,
    height: size,
    markup: parts.join(""),
    legend: series.points.map((point, index) => ({
      label: `${categoryText(point.x, block, label)} ${formatCanvasNumber(point.y, block.format)}${total > 0 ? ` (${String(Math.round((Math.max(0, point.y) / total) * 100))}%)` : ""}`,
      color: seriesColor(index, palette),
    })),
  };
}

function ringPath(
  cx: number,
  cy: number,
  outer: number,
  inner: number,
  start: number,
  end: number,
): string {
  const span = end - start;
  if (span <= 1e-6) return "";
  if (span >= Math.PI * 2 - 1e-4) {
    const circle = (r: number, sweep: 0 | 1) =>
      `M${round(cx - r)} ${round(cy)} A${round(r)} ${round(r)} 0 1 ${String(sweep)} ${round(cx + r)} ${round(cy)} A${round(r)} ${round(r)} 0 1 ${String(sweep)} ${round(cx - r)} ${round(cy)}`;
    return inner <= 0 ? `${circle(outer, 1)} Z` : `${circle(outer, 1)} ${circle(inner, 0)} Z`;
  }
  const large = span > Math.PI ? 1 : 0;
  const at = (r: number, angle: number) =>
    `${round(cx + r * Math.cos(angle))} ${round(cy + r * Math.sin(angle))}`;
  if (inner <= 0) {
    return `M${round(cx)} ${round(cy)} L${at(outer, start)} A${round(outer)} ${round(outer)} 0 ${String(large)} 1 ${at(outer, end)} Z`;
  }
  return `M${at(outer, start)} A${round(outer)} ${round(outer)} 0 ${String(large)} 1 ${at(outer, end)} L${at(inner, end)} A${round(inner)} ${round(inner)} 0 ${String(large)} 0 ${at(inner, start)} Z`;
}

function funnel(
  block: ChartBlock,
  label: Label,
  palette: ExportPalette,
): CanvasExportDrawing | undefined {
  const series = block.series[0];
  if (series === undefined) return undefined;
  const top = Math.max(...series.points.map((point) => Math.max(0, point.y)), 0);
  const first = Math.max(0, series.points[0]?.y ?? 0);
  const row = 30;
  const labelWidth = 150;
  const valueWidth = 110;
  const barRoom = WIDTH - labelWidth - valueWidth;
  const parts: string[] = [];
  series.points.forEach((point, index) => {
    const value = Math.max(0, point.y);
    const width = top > 0 ? (value / top) * barRoom : 0;
    const y = index * row;
    parts.push(
      svgText(0, y + row / 2 + 4, fit(categoryText(point.x, block, label), 22), {
        fill: EXPORT_INK,
      }),
      `<rect x="${round(labelWidth + (barRoom - width) / 2)}" y="${round(y + 4)}" width="${round(Math.max(1, width))}" height="${String(row - 8)}" rx="${String(CHART_BAR_RADIUS)}" fill="${seriesColor(0, palette)}"/>`,
      svgText(
        WIDTH,
        y + row / 2 + 4,
        `${formatCanvasNumber(point.y, block.format)} ${first > 0 ? `${String(Math.round((value / first) * 100))}%` : ""}`.trim(),
        { anchor: "end" },
      ),
    );
  });
  return {
    label: chartLabel(block, label),
    width: WIDTH,
    height: Math.max(row, series.points.length * row),
    markup: parts.join(""),
  };
}

function radar(
  block: ChartBlock,
  label: Label,
  palette: ExportPalette,
): CanvasExportDrawing | undefined {
  const axes = block.series[0]?.points ?? [];
  if (axes.length < 3) return undefined;
  const width = 420;
  const height = 320;
  const cx = width / 2;
  const cy = height / 2;
  const radius = 115;
  const values = block.series.flatMap((series) => series.points.map((point) => point.y));
  const axis = niceAxis(Math.min(0, ...values), Math.max(...values), true);
  const angle = (index: number) => -Math.PI / 2 + (index / axes.length) * Math.PI * 2;
  const point = (index: number, value: number) => {
    const r = ((value - axis.min) / (axis.max - axis.min || 1)) * radius;
    return { x: cx + r * Math.cos(angle(index)), y: cy + r * Math.sin(angle(index)) };
  };
  const parts: string[] = [];
  for (const tick of axis.ticks) {
    if (tick === axis.min) continue;
    const ring = axes.map((_axis, index) => point(index, tick));
    parts.push(
      `<polygon points="${ring.map((p) => `${round(p.x)},${round(p.y)}`).join(" ")}" fill="none" stroke="${GRID}" stroke-width="1"/>`,
    );
  }
  axes.forEach((entry, index) => {
    const end = point(index, axis.max);
    const outside = {
      x: cx + (radius + 14) * Math.cos(angle(index)),
      y: cy + (radius + 14) * Math.sin(angle(index)),
    };
    const anchor = Math.abs(outside.x - cx) < 4 ? "middle" : outside.x > cx ? "start" : "end";
    parts.push(
      `<line x1="${round(cx)}" y1="${round(cy)}" x2="${round(end.x)}" y2="${round(end.y)}" stroke="${GRID}" stroke-width="1"/>`,
      svgText(outside.x, outside.y + 4, fit(categoryText(entry.x, block, label), 16), { anchor }),
    );
  });
  block.series.forEach((series, index) => {
    const shape = series.points.map((entry, position) => point(position, entry.y));
    const color = seriesColor(index, palette);
    const dash = seriesDash(index);
    parts.push(
      `<polygon points="${shape.map((p) => `${round(p.x)},${round(p.y)}`).join(" ")}" fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-width="${String(CHART_LINE_WIDTH)}" stroke-linejoin="round"${dash === undefined ? "" : ` stroke-dasharray="${dash}"`}/>`,
    );
  });
  const legend = legendFor(block, label, palette);
  return {
    label: chartLabel(block, label),
    width,
    height,
    markup: parts.join(""),
    ...(legend.length === 0 ? {} : { legend }),
  };
}

function sankey(
  block: ChartBlock,
  label: Label,
  palette: ExportPalette,
): CanvasExportDrawing | undefined {
  const links = block.links ?? [];
  if (links.length === 0) return undefined;
  const labelRoom = 96;
  const height = 260;
  const layout = layoutCanvasSankey(links, {
    width: WIDTH - labelRoom * 2,
    height,
  });
  const parts: string[] = [];
  for (const link of layout.links) {
    parts.push(
      `<path d="${link.path}" transform="translate(${String(labelRoom)} 0)" fill="${seriesColor(link.sourceIndex, palette)}" fill-opacity="0.3"/>`,
    );
  }
  for (const node of layout.nodes) {
    const x = labelRoom + node.x;
    parts.push(
      `<rect x="${round(x)}" y="${round(node.y)}" width="${round(node.width)}" height="${round(node.height)}" fill="${seriesColor(node.index, palette)}"/>`,
    );
    const atLeft = node.column === 0;
    const text = `${fit(label(node.label), 12)} ${formatCanvasNumber(Math.max(node.inflow, node.outflow), block.format)}`;
    parts.push(
      svgText(atLeft ? x - 6 : x + node.width + 6, node.y + node.height / 2 + 4, text, {
        anchor: atLeft ? "end" : "start",
        fill: EXPORT_INK,
      }),
    );
  }
  return {
    label: `sankey chart of ${String(layout.nodes.length)} nodes`,
    width: WIDTH,
    height,
    markup: parts.join(""),
  };
}

/**
 * A waterfall as the window draws it, from the same layout: rises in the
 * first series colour, falls in the second, totals in the muted ink, each
 * change written signed above or below its bar, and a dashed connector
 * carrying the running total from bar to bar.
 */
function waterfall(
  block: ChartBlock,
  label: Label,
  palette: ExportPalette,
): CanvasExportDrawing | undefined {
  const points = block.series[0]?.points ?? [];
  if (points.length === 0) return undefined;
  const height = GUTTER_TOP + 12 + PLOT_HEIGHT + GUTTER_BOTTOM;
  const layout = layoutCanvasWaterfall({
    points,
    width: WIDTH,
    height,
    gutter: GUTTER_LEFT,
    top: GUTTER_TOP + 12,
    right: GUTTER_RIGHT,
    bottom: GUTTER_BOTTOM,
  });
  const fillFor = (kind: "rise" | "fall" | "total") =>
    kind === "total" ? EXPORT_MUTED : seriesColor(kind === "fall" ? 1 : 0, palette);
  const parts: string[] = [];
  for (const [index, tick] of layout.ticks.entries()) {
    parts.push(
      `<line x1="${round(layout.plot.left)}" x2="${round(layout.plot.right)}" y1="${round(tick.y)}" y2="${round(tick.y)}" stroke="${tick.value === 0 ? AXIS : GRID}" stroke-width="1"/>`,
      svgText(
        layout.plot.left - 6,
        tick.y + 4,
        tickLabel(tick.value, index === layout.ticks.length - 1, block),
        { anchor: "end" },
      ),
    );
  }
  for (const connector of layout.connectors) {
    parts.push(
      `<line x1="${round(connector.x1)}" x2="${round(connector.x2)}" y1="${round(connector.y)}" y2="${round(connector.y)}" stroke="${AXIS}" stroke-width="1" stroke-dasharray="2 2"/>`,
    );
  }
  const slot = (layout.plot.right - layout.plot.left) / layout.bars.length;
  const labelEvery = Math.max(1, Math.ceil(56 / Math.max(1, slot)));
  for (const bar of layout.bars) {
    parts.push(
      `<rect x="${round(bar.left)}" y="${round(bar.top)}" width="${round(bar.width)}" height="${round(bar.height)}" rx="${String(CHART_BAR_RADIUS)}" fill="${fillFor(bar.kind)}"/>`,
    );
    if (slot >= 40) {
      const text =
        bar.kind === "total"
          ? formatCanvasChartReading(bar.after, block)
          : formatCanvasChartChange(bar.change, block);
      parts.push(
        svgText(bar.center, bar.kind === "fall" ? bar.top + bar.height + 13 : bar.top - 4, text, {
          anchor: "middle",
          fill: EXPORT_SECONDARY,
        }),
      );
    }
    if (bar.index % labelEvery === 0) {
      parts.push(
        svgText(
          bar.center,
          layout.plot.bottom + 16,
          fit(categoryText(bar.x, block, label), Math.floor((slot * labelEvery) / 7)),
          { anchor: "middle" },
        ),
      );
    }
  }
  const kinds = new Set(layout.bars.map((bar) => bar.kind));
  const legend = (["rise", "fall", "total"] as const)
    .filter((kind) => kinds.has(kind))
    .map((kind) => ({
      label: kind === "rise" ? "Rise" : kind === "fall" ? "Fall" : "Total",
      color: fillFor(kind),
    }));
  return {
    label: `waterfall chart of ${String(layout.bars.length)} steps`,
    width: WIDTH,
    height,
    markup: parts.join(""),
    legend,
  };
}

/**
 * A bullet chart as the window draws it, from the same layout: each row's
 * bands in the axis ink lightening as they rise, its reading as a narrow bar
 * in the first series colour, its target as a tick in the text ink, and its
 * reading written just after the row's marks.
 */
function bullet(
  block: ChartBlock,
  label: Label,
  palette: ExportPalette,
): CanvasExportDrawing | undefined {
  const points = block.series[0]?.points ?? [];
  if (points.length === 0) return undefined;
  const names = points.map((point) => categoryText(point.x, block, label));
  const labelWidth = 150;
  const valueWidth = 90;
  const layout = layoutCanvasBullet({
    points,
    width: WIDTH,
    gutter: labelWidth,
    tail: valueWidth,
  });
  const bandOpacity = [0.55, 0.35, 0.2];
  const parts: string[] = [];
  for (const [index, tick] of layout.ticks.entries()) {
    parts.push(
      svgText(
        tick.x,
        layout.plot.bottom + 16,
        tickLabel(tick.value, index === layout.ticks.length - 1, block),
        { anchor: "middle" },
      ),
    );
  }
  for (const row of layout.rows) {
    parts.push(
      svgText(0, row.middle + 4, fit(names[row.index] ?? "", 22), { fill: EXPORT_INK }),
      ...row.bandRects.map(
        (band) =>
          `<rect x="${round(band.x)}" y="${round(row.top)}" width="${round(band.width)}" height="${round(row.height)}" fill="${AXIS}" fill-opacity="${String(bandOpacity[band.level] ?? 0.2)}"/>`,
      ),
      `<rect x="${round(row.bar.x)}" y="${round(row.bar.y)}" width="${round(row.bar.width)}" height="${round(row.bar.height)}" fill="${seriesColor(0, palette)}"/>`,
      `<rect x="${round(row.targetX - 1)}" y="${round(row.top + 3)}" width="2" height="${round(row.height - 6)}" fill="${EXPORT_INK}"/>`,
      svgText(row.end + 8, row.middle + 4, formatCanvasChartReading(row.reading, block)),
    );
  }
  return {
    label: `bullet chart of ${String(layout.rows.length)} rows against their goals`,
    width: WIDTH,
    height: layout.height,
    markup: parts.join(""),
    legend: [
      { label: "Reading", color: seriesColor(0, palette) },
      { label: "Goal", color: EXPORT_INK, line: "solid" },
    ],
  };
}

/**
 * A slope chart as the window draws it, from the same layout: a line per
 * series between the two category axes, each end named beside it with its
 * reading, labels pushed apart where ends crowd.
 */
function slope(
  block: ChartBlock,
  label: Label,
  palette: ExportPalette,
): CanvasExportDrawing | undefined {
  if (block.series.length === 0) return undefined;
  const height = Math.max(240, block.series.length * 14 + 56);
  const layout = layoutCanvasSlope({
    series: block.series.map((series) => ({ ...series, label: label(series.label) })),
    width: WIDTH,
    height,
    gutter: 150,
  });
  const shared = canvasSlopeReadingFormat(block);
  const parts: string[] = [];
  for (const [index, x] of [layout.x1, layout.x2].entries()) {
    const category = layout.categories[index === 0 ? 0 : 1];
    parts.push(
      `<line x1="${round(x)}" x2="${round(x)}" y1="${round(layout.top)}" y2="${round(layout.bottom)}" stroke="${AXIS}" stroke-width="1"/>`,
      svgText(x, layout.top - 12, fit(categoryText(category, block, label), 24), {
        anchor: "middle",
        fill: EXPORT_INK,
        weight: 600,
      }),
    );
  }
  for (const line of layout.lines) {
    const color = seriesColor(line.seriesIndex, palette);
    const dash = seriesDash(line.seriesIndex);
    const start = formatCanvasChartReading(line.start, shared);
    const end = formatCanvasChartReading(line.end, shared);
    parts.push(
      `<line x1="${round(layout.x1)}" y1="${round(line.y1)}" x2="${round(layout.x2)}" y2="${round(line.y2)}" stroke="${color}" stroke-width="${String(CHART_LINE_WIDTH)}" stroke-linecap="round"${dash === undefined ? "" : ` stroke-dasharray="${dash}"`}/>`,
      `<circle cx="${round(layout.x1)}" cy="${round(line.y1)}" r="${String(CHART_DOT_RADIUS)}" fill="${color}"/>`,
      `<circle cx="${round(layout.x2)}" cy="${round(line.y2)}" r="${String(CHART_DOT_RADIUS)}" fill="${color}"/>`,
      svgText(layout.x1 - 10, line.startLabelY + 4, `${fit(line.label, 14)} ${start}`, {
        anchor: "end",
        fill: EXPORT_INK,
      }),
      svgText(layout.x2 + 10, line.endLabelY + 4, `${end} ${fit(line.label, 14)}`, {
        fill: EXPORT_INK,
      }),
    );
  }
  const legend = legendFor(block, label, palette);
  return {
    label: chartLabel(block, label),
    width: WIDTH,
    height,
    markup: parts.join(""),
    ...(legend.length === 0 ? {} : { legend }),
  };
}

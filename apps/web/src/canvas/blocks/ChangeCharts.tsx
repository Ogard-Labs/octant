import { useState, type SVGAttributes } from "react";
import type { CanvasChartBlock } from "@octant/contracts/canvas";
import {
  canvasBulletBandReading,
  canvasBulletRows,
  layoutCanvasBullet,
} from "@octant/domain/canvas-bullet-layout";
import {
  formatCanvasChartChange,
  formatCanvasChartPercent,
  formatCanvasChartReading,
} from "@octant/domain/canvas-chart-readings";
import {
  canvasSlopeReadingFormat,
  canvasSlopeReadings,
  layoutCanvasSlope,
} from "@octant/domain/canvas-slope-layout";
import {
  canvasWaterfallSteps,
  layoutCanvasWaterfall,
  type CanvasWaterfallStepKind,
} from "@octant/domain/canvas-waterfall-layout";
import { ChartTooltip, type ChartTooltipAnchor } from "../ChartTooltip";
import { formatTick } from "../chartGeometry";
import { formatCanvasValue } from "../canvasRuntime";
import { useCanvasStill } from "./canvasStill";

/**
 * Waterfall, bullet, and slope charts: how a total is built, a reading against
 * its target, and change between two points.
 *
 * Each draws at the figure's measured width from its pure layout in
 * `packages/domain`, the one the exports draw from, in the shared style: hue
 * only on the marks, labels in text ink, one tooltip placed from the mark, and
 * every reading in the disclosed table. A rise and a fall differ in hue and in
 * the sign written with them, and a bullet's target in shape, so colour never
 * carries a reading alone.
 */

const MAX_INTERACTIVE_MARKS = 24;
const CHARACTER_WIDTH = 7;

function seriesClass(index: number): string {
  return `ser-${String((index % 6) + 1)}`;
}

function seriesAttr(index: number): string {
  return String(index % 6);
}

/** A label cut to the characters its room holds, with an ellipsis when cut. */
function fitLabel(label: string, room: number): string {
  const chars = Math.max(3, Math.floor(room / CHARACTER_WIDTH));
  return label.length <= chars ? label : `${label.slice(0, chars - 1)}…`;
}

function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function readable(
  keyboard: boolean,
  label: string,
  show: () => void,
  hide: () => void,
): SVGAttributes<SVGElement> {
  return {
    ...(keyboard ? { tabIndex: 0, "aria-label": label } : {}),
    onPointerEnter: show,
    onPointerLeave: hide,
    onFocus: show,
    onBlur: hide,
  };
}

/** A category as the chart names it. */
function categoryName(x: number | string, block: CanvasChartBlock): string {
  return typeof x === "number" ? formatCanvasValue(x, block.format) : x;
}

/** The gridline labels, with the unit written once on the largest. */
function tickLabels(
  ticks: ReadonlyArray<{ readonly value: number }>,
  step: number,
  block: CanvasChartBlock,
): ReadonlyArray<string> {
  return ticks.map((tick, index) => {
    const label = formatTick(tick.value, step);
    return block.unit !== undefined && index === ticks.length - 1
      ? `${label} ${block.unit}`
      : label;
  });
}

export function isChangeChart(type: CanvasChartBlock["chartType"]): boolean {
  return type === "waterfall" || type === "bullet" || type === "slope";
}

export function ChangeChart({
  block,
  hidden,
  width,
  label,
}: {
  readonly block: CanvasChartBlock;
  readonly hidden: ReadonlySet<string>;
  readonly width: number;
  readonly label: string;
}) {
  switch (block.chartType) {
    case "waterfall":
      return <WaterfallChart block={block} label={label} width={width} />;
    case "bullet":
      return <BulletChart block={block} label={label} width={width} />;
    case "slope":
      return <SlopeChart block={block} hidden={hidden} label={label} width={width} />;
    default:
      return null;
  }
}

const WATERFALL_HEIGHT = 220;
/** The narrowest slot that still carries its change written above the bar. */
const WATERFALL_VALUE_SLOT = 40;

const STEP_NAME: Readonly<Record<CanvasWaterfallStepKind, string>> = {
  rise: "Rise",
  fall: "Fall",
  total: "Total",
};

/** A rise takes the first series hue, a fall the second, and a total the neutral ink. */
function stepClass(kind: CanvasWaterfallStepKind): string {
  return kind === "total" ? "canvas-chart__waterfall-total" : seriesClass(kind === "fall" ? 1 : 0);
}

/**
 * Steps left to right from zero, each bar from the running total before it to
 * the total after, with a connector carrying that total to the next bar. A
 * total step stands on zero. A slot wide enough carries its change, signed,
 * above a rise and below a fall.
 */
function WaterfallChart({
  block,
  width,
  label,
}: {
  readonly block: CanvasChartBlock;
  readonly width: number;
  readonly label: string;
}) {
  const still = useCanvasStill();
  const [hover, setHover] = useState<number | undefined>(undefined);
  const points = block.series[0]?.points ?? [];
  const probe = layoutCanvasWaterfall({ points, width, height: WATERFALL_HEIGHT });
  const labels = tickLabels(probe.ticks, probe.axis.step, block);
  const gutter = Math.min(
    72,
    Math.max(28, Math.max(...labels.map((text) => text.length)) * CHARACTER_WIDTH + 12),
  );
  const layout = layoutCanvasWaterfall({ points, width, height: WATERFALL_HEIGHT, gutter });
  const slot =
    layout.bars.length > 0 ? (layout.plot.right - layout.plot.left) / layout.bars.length : 0;
  const labelEvery = Math.max(1, Math.ceil(56 / Math.max(1, slot)));
  const keyboard = !still && layout.bars.length <= MAX_INTERACTIVE_MARKS;
  const read = (value: number) => formatCanvasChartReading(value, block);
  const reading = (index: number) => {
    const bar = layout.bars[index];
    if (bar === undefined) return "";
    return bar.kind === "total"
      ? `total ${read(bar.after)}`
      : `${formatCanvasChartChange(bar.change, block)}, running total ${read(bar.after)}`;
  };
  const hovered = hover === undefined ? undefined : layout.bars[hover];
  const anchor: ChartTooltipAnchor | undefined =
    hovered === undefined
      ? undefined
      : {
          caption: categoryName(hovered.x, block),
          readings:
            hovered.kind === "total"
              ? [{ seriesIndex: 0, seriesLabel: "Total", valueLabel: read(hovered.after) }]
              : [
                  {
                    seriesIndex: hovered.kind === "fall" ? 1 : 0,
                    seriesLabel: STEP_NAME[hovered.kind],
                    valueLabel: formatCanvasChartChange(hovered.change, block),
                  },
                  { seriesIndex: 0, seriesLabel: "Running total", valueLabel: read(hovered.after) },
                ],
          x: width > 0 ? clampUnit(hovered.center / width) : 0,
          y: clampUnit(hovered.top / WATERFALL_HEIGHT),
        };
  const kinds = new Set(layout.bars.map((bar) => bar.kind));

  return (
    <div className="canvas-chart">
      <div className="canvas-chart__plot">
        <svg
          aria-label={label}
          className="canvas-chart__svg"
          height={WATERFALL_HEIGHT}
          role="img"
          viewBox={`0 0 ${String(width)} ${String(WATERFALL_HEIGHT)}`}
          width={width}
        >
          <g aria-hidden="true">
            {layout.ticks.map((tick, index) => (
              <g key={`tick-${String(tick.value)}`}>
                <line
                  className="canvas-chart__grid"
                  x1={layout.plot.left}
                  x2={layout.plot.right}
                  y1={tick.y}
                  y2={tick.y}
                />
                <text
                  className="canvas-chart__tick"
                  dominantBaseline="middle"
                  textAnchor="end"
                  x={layout.plot.left - 6}
                  y={tick.y}
                >
                  {labels[index]}
                </text>
              </g>
            ))}
            <line
              className="canvas-chart__baseline"
              x1={layout.plot.left}
              x2={layout.plot.right}
              y1={layout.baseline}
              y2={layout.baseline}
            />
            {layout.connectors.map((connector, index) => (
              <line
                className="canvas-chart__waterfall-connector"
                key={`connector-${String(index)}`}
                x1={connector.x1}
                x2={connector.x2}
                y1={connector.y}
                y2={connector.y}
              />
            ))}
          </g>
          {layout.bars.map((bar) => (
            <g key={bar.index}>
              <rect
                className={`canvas-block__chart-mark canvas-chart__bar ${stepClass(bar.kind)}`}
                data-active={hover === bar.index ? "true" : undefined}
                data-step={bar.kind}
                height={bar.height}
                rx={2}
                width={bar.width}
                x={bar.left}
                y={bar.top}
                {...readable(
                  keyboard,
                  `${categoryName(bar.x, block)}: ${reading(bar.index)}`,
                  () => setHover(bar.index),
                  () => setHover(undefined),
                )}
              />
              {slot >= WATERFALL_VALUE_SLOT ? (
                <text
                  aria-hidden="true"
                  className="canvas-chart__value"
                  dominantBaseline={bar.kind === "fall" ? "hanging" : "auto"}
                  textAnchor="middle"
                  x={bar.center}
                  y={bar.kind === "fall" ? bar.top + bar.height + 4 : bar.top - 4}
                >
                  {bar.kind === "total"
                    ? read(bar.after)
                    : formatCanvasChartChange(bar.change, block)}
                </text>
              ) : null}
              {bar.index % labelEvery === 0 ? (
                <text
                  aria-hidden="true"
                  className="canvas-chart__category"
                  dominantBaseline="hanging"
                  textAnchor="middle"
                  x={bar.center}
                  y={layout.plot.bottom + 8}
                >
                  {fitLabel(categoryName(bar.x, block), slot * labelEvery - 4)}
                </text>
              ) : null}
            </g>
          ))}
        </svg>
        <ChartTooltip anchor={anchor} />
      </div>
      <ul className="chart-legend" aria-label="Key">
        {(["rise", "fall", "total"] as const)
          .filter((kind) => kinds.has(kind))
          .map((kind) => (
            <li key={kind}>
              <span aria-hidden="true" className={`chart-key is-block ${stepClass(kind)}`} />
              {STEP_NAME[kind]}
            </li>
          ))}
      </ul>
    </div>
  );
}

/**
 * Rows top to bottom on one value axis from zero: each row's bands behind it
 * in neutral fills, its reading as a narrow bar in the series hue, and its
 * target as a tick across the bar. The reading is written just after the
 * row's marks, so it stays beside its own row at any width.
 */
function BulletChart({
  block,
  width,
  label,
}: {
  readonly block: CanvasChartBlock;
  readonly width: number;
  readonly label: string;
}) {
  const still = useCanvasStill();
  const [hover, setHover] = useState<number | undefined>(undefined);
  const points = block.series[0]?.points ?? [];
  const read = (value: number) => formatCanvasChartReading(value, block);
  const names = points.map((point) => categoryName(point.x, block));
  const longestName = Math.max(0, ...names.map((name) => name.length));
  const longestReading = Math.max(0, ...points.map((point) => read(point.y).length));
  const gutter = Math.min(width * 0.38, Math.max(64, longestName * CHARACTER_WIDTH + 12));
  const tail = Math.min(width * 0.25, Math.max(48, longestReading * CHARACTER_WIDTH + 12));
  const layout = layoutCanvasBullet({ points, width, gutter, tail });
  const labels = tickLabels(layout.ticks, layout.axis.step, block);
  const keyboard = !still && layout.rows.length <= MAX_INTERACTIVE_MARKS;
  const standing = (index: number) => {
    const row = layout.rows[index];
    if (row === undefined) return "";
    const parts = [
      read(row.reading),
      `goal ${read(row.target)}`,
      row.ofTarget === undefined ? undefined : `${formatCanvasChartPercent(row.ofTarget)} of goal`,
      row.band === undefined ? undefined : `band ${canvasBulletBandReading(row)}`,
    ];
    return parts.filter((part) => part !== undefined).join(", ");
  };
  const hovered = hover === undefined ? undefined : layout.rows[hover];
  const anchor: ChartTooltipAnchor | undefined =
    hovered === undefined
      ? undefined
      : {
          caption: categoryName(hovered.x, block),
          readings: [
            { seriesIndex: 0, seriesLabel: "Reading", valueLabel: read(hovered.reading) },
            {
              seriesIndex: 0,
              seriesLabel: "Goal",
              valueLabel:
                hovered.ofTarget === undefined
                  ? read(hovered.target)
                  : `${read(hovered.target)} (${formatCanvasChartPercent(hovered.ofTarget)})`,
            },
            ...(hovered.band === undefined
              ? []
              : [
                  {
                    seriesIndex: 0,
                    seriesLabel: "Band",
                    valueLabel: canvasBulletBandReading(hovered),
                  },
                ]),
          ],
          x: width > 0 ? clampUnit((hovered.bar.x + hovered.bar.width) / width) : 0,
          y: clampUnit(hovered.top / layout.height),
        };

  return (
    <div className="canvas-chart">
      <div className="canvas-chart__plot">
        <svg
          aria-label={label}
          className="canvas-chart__svg"
          height={layout.height}
          role="img"
          viewBox={`0 0 ${String(width)} ${String(layout.height)}`}
          width={width}
        >
          <g aria-hidden="true">
            {layout.ticks.map((tick, index) => (
              <text
                className="canvas-chart__tick"
                dominantBaseline="hanging"
                key={`tick-${String(tick.value)}`}
                textAnchor="middle"
                x={tick.x}
                y={layout.plot.bottom + 8}
              >
                {labels[index]}
              </text>
            ))}
          </g>
          {layout.rows.map((row) => (
            <g key={row.index}>
              <text
                aria-hidden="true"
                className="canvas-chart__category"
                dominantBaseline="middle"
                x={0}
                y={row.middle}
              >
                {fitLabel(names[row.index] ?? "", gutter - 8)}
              </text>
              {row.bandRects.map((band) => (
                <rect
                  aria-hidden="true"
                  className="canvas-chart__bullet-band"
                  data-level={String(band.level)}
                  height={row.height}
                  key={`band-${String(band.level)}`}
                  width={band.width}
                  x={band.x}
                  y={row.top}
                />
              ))}
              <rect
                className={`canvas-block__chart-mark canvas-chart__bar ${seriesClass(0)}`}
                data-active={hover === row.index ? "true" : undefined}
                data-series={seriesAttr(0)}
                height={row.bar.height}
                width={row.bar.width}
                x={row.bar.x}
                y={row.bar.y}
                {...readable(
                  keyboard,
                  `${names[row.index] ?? ""}: ${standing(row.index)}`,
                  () => setHover(row.index),
                  () => setHover(undefined),
                )}
              />
              <line
                aria-hidden="true"
                className="canvas-chart__bullet-target"
                x1={row.targetX}
                x2={row.targetX}
                y1={row.top + 3}
                y2={row.top + row.height - 3}
              />
              <text
                aria-hidden="true"
                className="canvas-chart__reading"
                dominantBaseline="middle"
                x={row.end + 8}
                y={row.middle}
              >
                {read(row.reading)}
              </text>
            </g>
          ))}
        </svg>
        <ChartTooltip anchor={anchor} />
      </div>
      <ul className="chart-legend" aria-label="Key">
        <li>
          <span aria-hidden="true" className={`chart-key is-block ${seriesClass(0)}`} />
          Reading
        </li>
        <li>
          <span aria-hidden="true" className="chart-key canvas-chart__target-key" />
          Goal
        </li>
      </ul>
    </div>
  );
}

const SLOPE_MIN_HEIGHT = 220;
const SLOPE_LABEL_SPACING = 14;
// Between its two axes a slope reads as a slope only so wide: past this the
// lines flatten and the labels drift from each other across a wide window.
const SLOPE_MAX_SPAN = 520;

/**
 * One line per series from its reading at the first category, on the left
 * axis, to its reading at the second, on the right, each end named beside it.
 * Ends too close to read apart have their labels pushed apart, with a short
 * leader back to the end. The span between the axes stops at
 * `SLOPE_MAX_SPAN`, and every reading shares the chart's decimals.
 */
function SlopeChart({
  block,
  hidden,
  width,
  label,
}: {
  readonly block: CanvasChartBlock;
  readonly hidden: ReadonlySet<string>;
  readonly width: number;
  readonly label: string;
}) {
  const still = useCanvasStill();
  const [hover, setHover] = useState<number | undefined>(undefined);
  const visible = block.series
    .map((series, index) => ({ series, index }))
    .filter((item) => !hidden.has(item.series.seriesId));
  const shared = canvasSlopeReadingFormat(block);
  const read = (value: number) => formatCanvasChartReading(value, shared);
  const longest = Math.max(
    0,
    ...visible.flatMap((item) =>
      item.series.points.map((point) => item.series.label.length + read(point.y).length + 1),
    ),
  );
  const gutter = Math.min(width * 0.34, Math.max(72, longest * 6.5 + 16));
  const height = Math.max(SLOPE_MIN_HEIGHT, visible.length * SLOPE_LABEL_SPACING + 48);
  const drawnWidth = Math.min(width, gutter * 2 + SLOPE_MAX_SPAN);
  const layout = layoutCanvasSlope({
    series: visible.map((item) => item.series),
    width: drawnWidth,
    height,
    gutter,
  });
  const keyboard = !still && visible.length <= MAX_INTERACTIVE_MARKS;
  const [from, to] = layout.categories;
  const fromName = categoryName(from, block);
  const toName = categoryName(to, block);
  const change = (lineIndex: number) => {
    const line = layout.lines[lineIndex];
    if (line === undefined) return "";
    const share =
      line.ratio === undefined ? "" : ` (${formatCanvasChartPercent(line.ratio, true)})`;
    return `${formatCanvasChartChange(line.change, shared)}${share}`;
  };
  const hovered = hover === undefined ? undefined : layout.lines[hover];
  const hoveredIndex = hover === undefined ? 0 : (visible[hover]?.index ?? 0);
  const anchor: ChartTooltipAnchor | undefined =
    hovered === undefined || hover === undefined
      ? undefined
      : {
          caption: hovered.label,
          readings: [
            { seriesIndex: hoveredIndex, seriesLabel: fromName, valueLabel: read(hovered.start) },
            { seriesIndex: hoveredIndex, seriesLabel: toName, valueLabel: read(hovered.end) },
            { seriesIndex: hoveredIndex, seriesLabel: "Change", valueLabel: change(hover) },
          ],
          // The tip is placed from the plot's full width; the chart may stop short of it.
          x: width > 0 ? clampUnit(drawnWidth / 2 / width) : 0.5,
          y: clampUnit(Math.min(hovered.y1, hovered.y2) / height),
        };
  const labelRoom = gutter - 12;

  return (
    <div className="canvas-chart">
      <div className="canvas-chart__plot">
        <svg
          aria-label={label}
          className="canvas-chart__svg"
          height={height}
          role="img"
          viewBox={`0 0 ${String(drawnWidth)} ${String(height)}`}
          width={drawnWidth}
        >
          <g aria-hidden="true">
            {[
              { x: layout.x1, name: fromName },
              { x: layout.x2, name: toName },
            ].map((edge) => (
              <g key={edge.x}>
                <line
                  className="canvas-chart__guide"
                  x1={edge.x}
                  x2={edge.x}
                  y1={layout.top}
                  y2={layout.bottom}
                />
                <text
                  className="canvas-chart__category"
                  textAnchor="middle"
                  x={edge.x}
                  y={layout.top - 12}
                >
                  {fitLabel(edge.name, gutter * 1.6)}
                </text>
              </g>
            ))}
          </g>
          {layout.lines.map((line, lineIndex) => {
            const index = visible[lineIndex]?.index ?? lineIndex;
            const active = hover === lineIndex;
            return (
              <g
                className={seriesClass(index)}
                data-active={active ? "true" : undefined}
                data-series={seriesAttr(index)}
                key={line.seriesId}
              >
                <line
                  className={`canvas-block__chart-mark is-line ${seriesClass(index)}`}
                  data-series={seriesAttr(index)}
                  x1={layout.x1}
                  x2={layout.x2}
                  y1={line.y1}
                  y2={line.y2}
                  {...readable(
                    keyboard,
                    `${line.label}: ${read(line.start)} at ${fromName}, ${read(line.end)} at ${toName}, ${change(lineIndex)}`,
                    () => setHover(lineIndex),
                    () => setHover(undefined),
                  )}
                />
                <circle
                  aria-hidden="true"
                  className={`canvas-chart__dot ${seriesClass(index)}`}
                  cx={layout.x1}
                  cy={line.y1}
                  r={active ? 4 : 3}
                />
                <circle
                  aria-hidden="true"
                  className={`canvas-chart__dot ${seriesClass(index)}`}
                  cx={layout.x2}
                  cy={line.y2}
                  r={active ? 4 : 3}
                />
                {Math.abs(line.startLabelY - line.y1) > 1 ? (
                  <line
                    aria-hidden="true"
                    className="canvas-chart__leader"
                    x1={layout.x1 - 4}
                    x2={layout.x1 - 8}
                    y1={line.y1}
                    y2={line.startLabelY}
                  />
                ) : null}
                {Math.abs(line.endLabelY - line.y2) > 1 ? (
                  <line
                    aria-hidden="true"
                    className="canvas-chart__leader"
                    x1={layout.x2 + 4}
                    x2={layout.x2 + 8}
                    y1={line.y2}
                    y2={line.endLabelY}
                  />
                ) : null}
                <text
                  aria-hidden="true"
                  className="canvas-chart__category"
                  dominantBaseline="middle"
                  textAnchor="end"
                  x={layout.x1 - 10}
                  y={line.startLabelY}
                >
                  {fitLabel(line.label, labelRoom - read(line.start).length * CHARACTER_WIDTH)}
                  <tspan className="canvas-chart__reading-share">{` ${read(line.start)}`}</tspan>
                </text>
                <text
                  aria-hidden="true"
                  className="canvas-chart__category"
                  dominantBaseline="middle"
                  x={layout.x2 + 10}
                  y={line.endLabelY}
                >
                  <tspan className="canvas-chart__reading-share">{`${read(line.end)} `}</tspan>
                  {fitLabel(line.label, labelRoom - read(line.end).length * CHARACTER_WIDTH)}
                </text>
              </g>
            );
          })}
        </svg>
        <ChartTooltip anchor={anchor} />
      </div>
    </div>
  );
}

/** Every step, its change, and the running total after it. */
export function WaterfallTable({ block }: { readonly block: CanvasChartBlock }) {
  const steps = canvasWaterfallSteps(block.series[0]?.points ?? []);
  const read = (value: number) => formatCanvasChartReading(value, block);
  return (
    <table aria-label="Chart readings" className="ds-table">
      <thead>
        <tr>
          <th scope="col">Step</th>
          <th scope="col">Change</th>
          <th scope="col">Running total</th>
        </tr>
      </thead>
      <tbody>
        {steps.map((step) => (
          <tr key={step.index}>
            <th scope="row">{categoryName(step.x, block)}</th>
            <td>{step.kind === "total" ? "Total" : formatCanvasChartChange(step.change, block)}</td>
            <td>{read(step.after)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Every row's reading against its target, and the band it falls in. */
export function BulletTable({ block }: { readonly block: CanvasChartBlock }) {
  const rows = canvasBulletRows(block.series[0]?.points ?? []);
  const read = (value: number) => formatCanvasChartReading(value, block);
  return (
    <table aria-label="Chart readings" className="ds-table">
      <thead>
        <tr>
          <th scope="col">Row</th>
          <th scope="col">Reading</th>
          <th scope="col">Goal</th>
          <th scope="col">Of goal</th>
          <th scope="col">Band</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.index}>
            <th scope="row">{categoryName(row.x, block)}</th>
            <td>{read(row.reading)}</td>
            <td>{read(row.target)}</td>
            <td>{row.ofTarget === undefined ? "—" : formatCanvasChartPercent(row.ofTarget)}</td>
            <td>{canvasBulletBandReading(row)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Every series' two readings, and the change between them. */
export function SlopeTable({ block }: { readonly block: CanvasChartBlock }) {
  const readings = canvasSlopeReadings(block.series);
  const points = block.series[0]?.points;
  const shared = canvasSlopeReadingFormat(block);
  const read = (value: number) => formatCanvasChartReading(value, shared);
  return (
    <table aria-label="Chart readings" className="ds-table">
      <thead>
        <tr>
          <th scope="col">Series</th>
          <th scope="col">{categoryName(points?.[0]?.x ?? "", block)}</th>
          <th scope="col">{categoryName(points?.[1]?.x ?? "", block)}</th>
          <th scope="col">Change</th>
          <th scope="col">Change %</th>
        </tr>
      </thead>
      <tbody>
        {readings.map((reading) => (
          <tr key={reading.seriesId}>
            <th scope="row">{reading.label}</th>
            <td>{read(reading.start)}</td>
            <td>{read(reading.end)}</td>
            <td>{formatCanvasChartChange(reading.change, shared)}</td>
            <td>
              {reading.ratio === undefined ? "—" : formatCanvasChartPercent(reading.ratio, true)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

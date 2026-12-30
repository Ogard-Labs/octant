import "../../styles/canvas-inline.css";
import { ArrowDown, ArrowUp, Minus } from "../../ui/icons";
import { useId, useLayoutEffect, useRef, useState, type SVGAttributes } from "react";
import type {
  CanvasChartBlock,
  CanvasChartPoint,
  CanvasChartReferenceLine,
  CanvasChartSeries,
  CanvasChartType,
  CanvasNumberFormat,
} from "@octant/contracts/canvas";
import { OctantButton } from "../../ui/base/OctantButton";
import { CHART_BAR_GAP, CHART_BAR_RADIUS, CHART_DOT_RADIUS } from "@octant/theme";
import { ChartTooltip, type ChartTooltipAnchor } from "../ChartTooltip";
import { formatTick, pieWedges, smoothPath, ringPath, type YDomain } from "../chartGeometry";
import { formatCanvasValue } from "../canvasRuntime";
import {
  canvasChartAxisShare,
  canvasChartAxisValues,
  canvasChartBarBase,
  canvasChartFlagReading,
  canvasChartFlaggingLine,
  canvasChartValueAxis,
  formatCanvasChartReading,
  layoutCanvasHorizontalBars,
  type CanvasChartValueAxis,
} from "@octant/domain/canvas-chart-readings";
import { sankeyNodeLabels } from "@octant/domain/canvas-sankey-layout";
import {
  canvasChartDrawsSmallMultiples,
  layoutCanvasSmallMultiples,
} from "@octant/domain/canvas-chart-small-multiples";
import { FlowChart, FlowTable, StageTable, isFlowChart, sankeyNodeId } from "./FlowCharts";
import {
  BulletTable,
  ChangeChart,
  SlopeTable,
  WaterfallTable,
  isChangeChart,
} from "./ChangeCharts";
import { OctantCollapsible } from "../../ui/base/OctantCollapsible";
import { ChartStory } from "./ChartStory";
import { CopyDataButton, CopyPictureButton } from "./CanvasCopyButtons";
import { useCanvasStill } from "./canvasStill";

const PLOT_WIDTH = 320;
const PLOT_HEIGHT = 168;
const MAX_INTERACTIVE_LEGEND_ITEMS = 24;
/** Above this many marks a chart is read through its disclosed data table, so
 * the keyboard does not walk a thousand tab stops. Matches the legend cap. */
const MAX_INTERACTIVE_MARKS = 24;

type ChartCategory = {
  readonly key: string;
  readonly label: string;
};

/** What each mark reads out on hover and on keyboard focus. */
interface MarkInteraction {
  readonly enabled: boolean;
  readonly format: CanvasNumberFormat | undefined;
  readonly onAnchor: (anchor: ChartTooltipAnchor) => void;
  readonly onLeave: () => void;
  /** Opens the rows behind a mark's category; given only for a chart drawn from a sheet. */
  readonly onDrill?: (categoryIndex: number) => void;
}

function anchorFor(
  x: number,
  y: number,
  seriesLabel: string,
  value: number,
  format: CanvasNumberFormat | undefined,
  seriesIndex: number,
): ChartTooltipAnchor {
  return {
    readings: [{ seriesIndex, seriesLabel, valueLabel: formatCanvasValue(value, format) }],
    // Clamped: a mark at the edge of the plot still keeps its tip on the surface.
    x: Math.min(1, Math.max(0, x / PLOT_WIDTH)),
    y: Math.min(1, Math.max(0, y / PLOT_HEIGHT)),
  };
}

/**
 * A mark that opens the rows behind its category, by its place along the
 * axis: a click on it, or Enter or Space while it has focus.
 */
function drillProps(
  onDrill: ((categoryIndex: number) => void) | undefined,
  categoryIndex: number,
): SVGAttributes<SVGElement> {
  if (onDrill === undefined) return {};
  return {
    onClick: (event) => {
      // The plot under a cartesian mark opens the same category on its own.
      event.stopPropagation();
      onDrill(categoryIndex);
    },
    onKeyDown: (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      onDrill(categoryIndex);
    },
  };
}

function markInteraction(
  interaction: MarkInteraction,
  anchor: () => ChartTooltipAnchor,
  label: string,
): SVGAttributes<SVGElement> {
  if (!interaction.enabled) return {};
  return {
    tabIndex: 0,
    "aria-label": label,
    onPointerEnter: () => interaction.onAnchor(anchor()),
    onPointerLeave: interaction.onLeave,
    onFocus: () => interaction.onAnchor(anchor()),
    onBlur: interaction.onLeave,
  };
}

export function ChartBlock({
  block,
  onDrill,
}: {
  readonly block: CanvasChartBlock;
  /**
   * Opens the rows behind a category, by its place along the axis. Given only
   * for a chart drawn from a sheet; a click on a category or Enter on one of
   * its marks asks for it.
   */
  readonly onDrill?: (categoryIndex: number) => void;
}) {
  // A chart that tells a data story holds its own readings, so it has no
  // rows to open; the story draws the chart in each step's state.
  if (block.story !== undefined) {
    return (
      <ChartStory
        block={block}
        data={(still) => <ChartData block={block} still={still} />}
        figure={(chart, highlight, heading) => (
          <ChartFigure
            block={chart}
            data={false}
            dimmed={dimmedSeries(chart, highlight)}
            heading={heading}
          />
        )}
      />
    );
  }
  return <ChartFigure block={block} {...(onDrill === undefined ? {} : { onDrill })} />;
}

/** The series a story step leaves out of its highlight, which draw in the muted ink. */
function dimmedSeries(
  block: CanvasChartBlock,
  highlight: ReadonlySet<string> | undefined,
): ReadonlySet<string> | undefined {
  if (highlight === undefined) return undefined;
  return new Set(
    block.series
      .map((series) => String(series.seriesId))
      .filter((seriesId) => !highlight.has(seriesId)),
  );
}

function ChartFigure({
  block,
  onDrill: drill,
  dimmed,
  heading = true,
  data = true,
}: {
  readonly block: CanvasChartBlock;
  readonly onDrill?: (categoryIndex: number) => void;
  /** Series drawn in the muted ink, so the rest keep their hue. */
  readonly dimmed?: ReadonlySet<string> | undefined;
  /** Whether the chart's title and subtitle head it. */
  readonly heading?: boolean;
  /** Whether the readings follow it; a story writes them once under every step. */
  readonly data?: boolean;
}) {
  // A still chart (a slide) draws every series with a plain key: no mark
  // takes focus, no key hides a series, no category opens its rows, and its
  // data table is read to a screen reader rather than disclosed.
  const still = useCanvasStill();
  const onDrill = still ? undefined : drill;
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [anchor, setAnchor] = useState<ChartTooltipAnchor | undefined>(undefined);
  const toggle = (id: string) => {
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const interaction: MarkInteraction = {
    enabled: !still && markCount(block) <= MAX_INTERACTIVE_MARKS,
    format: block.format,
    onAnchor: setAnchor,
    onLeave: () => {
      setAnchor(undefined);
    },
    ...(onDrill === undefined ? {} : { onDrill }),
  };

  const [figureRef, width] = useMeasuredWidth();

  return (
    <figure
      className={`canvas-block__chart canvas-block__chart--${block.chartType}`}
      data-drill={onDrill === undefined ? undefined : "true"}
      ref={figureRef}
    >
      {heading ? <ChartHeading block={block} /> : null}
      {canvasChartDrawsSmallMultiples(block) ? (
        <SmallMultiples
          block={block}
          hidden={hidden}
          width={width}
          {...(onDrill === undefined ? {} : { onDrill })}
        />
      ) : block.orientation === "horizontal" ? (
        <HorizontalBarChart
          block={block}
          dimmed={dimmed}
          hidden={hidden}
          width={width}
          {...(onDrill === undefined ? {} : { onDrill })}
        />
      ) : isCartesian(block.chartType) ? (
        <CartesianChart
          block={block}
          dimmed={dimmed}
          hidden={hidden}
          width={width}
          {...(onDrill === undefined ? {} : { onDrill })}
        />
      ) : block.chartType === "stacked-bar" || block.chartType === "bar-line" ? (
        <StackedChart
          block={block}
          hidden={hidden}
          width={width}
          {...(onDrill === undefined ? {} : { onDrill })}
        />
      ) : isFlowChart(block.chartType) ? (
        <FlowChart block={block} hidden={hidden} label={chartLabel(block, still)} width={width} />
      ) : isChangeChart(block.chartType) ? (
        <ChangeChart block={block} hidden={hidden} label={chartLabel(block, still)} width={width} />
      ) : (
        <div className="canvas-block__chart-plot">
          <svg
            aria-label={chartLabel(block, still)}
            className="canvas-block__chart-svg"
            role="img"
            viewBox={`0 0 ${PLOT_WIDTH} ${PLOT_HEIGHT}`}
          >
            <ChartMarks block={block} hidden={hidden} interaction={interaction} />
          </svg>
          <ChartTooltip anchor={anchor} />
        </div>
      )}
      {/* One series is named by the Canvas around it; a legend that can only
          hide the whole chart is noise. A funnel is always one series, and a
          waterfall and a bullet chart key their marks themselves. A
          flagging reference line still keys its tone, so a lone bar chart
          says what its coloured bars mean. */}
      <ChartLegend
        block={block}
        dimmed={dimmed}
        hidden={hidden}
        onToggle={toggle}
        still={still}
        seriesToggles={
          !(
            ((isCartesian(block.chartType) ||
              block.chartType === "radar" ||
              block.chartType === "slope") &&
              block.series.length === 1) ||
            block.chartType === "funnel" ||
            block.chartType === "waterfall" ||
            block.chartType === "bullet"
          )
        }
      />
      {data ? <ChartData block={block} still={still} /> : null}
    </figure>
  );
}

/**
 * The finding the chart shows and what it measures. The title states the
 * reading a person should take away; the subtitle says what was counted and
 * over which span, so the axis does not have to.
 */
function ChartHeading({ block }: { readonly block: CanvasChartBlock }) {
  if (block.title === undefined && block.subtitle === undefined) return null;
  return (
    <figcaption className="canvas-chart__heading">
      {block.title === undefined ? null : (
        <span className="canvas-chart__title">{block.title}</span>
      )}
      {block.subtitle === undefined ? null : (
        <span className="canvas-chart__subtitle">{block.subtitle}</span>
      )}
    </figcaption>
  );
}

/**
 * What a mark reads out: its value with the chart's unit, then the author's
 * callout and emphasis, then the reference line it is past.
 */
function pointReading(
  seriesLabel: string,
  point: CanvasChartPoint,
  block: CanvasChartBlock,
): string {
  const parts = [`${seriesLabel}: ${formatCanvasChartReading(point.y, block)}`];
  if (point.note !== undefined) parts.push(point.note);
  if (point.emphasis === true) parts.push("highlighted");
  const flag = canvasChartFlaggingLine(block.referenceLines, point.y);
  if (flag !== undefined) parts.push(canvasChartFlagReading(flag));
  return parts.join(", ");
}

/** A reading as the tooltip lists it: the value, and the line it is past. */
function tooltipReading(value: number, block: CanvasChartBlock): string {
  const flag = canvasChartFlaggingLine(block.referenceLines, value);
  const reading = formatCanvasChartReading(value, block);
  return flag === undefined ? reading : `${reading} · ${canvasChartFlagReading(flag)}`;
}

/** The tone a flagged bar takes, as a data attribute the stylesheet reads. */
function flagTone(block: CanvasChartBlock, value: number): string | undefined {
  const flag = canvasChartFlaggingLine(block.referenceLines, value);
  return flag === undefined ? undefined : (flag.tone ?? "neutral");
}

/**
 * A gridline's label. A log axis reads its decades through the same reading
 * as the values it measures, so "0,1" sits beside "1,17 ms" in a locale that
 * writes a decimal comma; a linear axis keeps the step's own precision.
 */
function axisTickLabels(
  axis: CanvasChartValueAxis,
  block: Pick<CanvasChartBlock, "format" | "unit">,
): ReadonlyArray<string> {
  const unit = block.unit;
  return axis.ticks.map((tick, index) => {
    const label =
      axis.scale === "log" ? formatCanvasValue(tick, block.format) : formatTick(tick, axis.step);
    // The unit is written once, on the largest gridline, so the gutter stays narrow.
    return unit !== undefined && index === axis.ticks.length - 1 ? `${label} ${unit}` : label;
  });
}

function markCount(block: CanvasChartBlock): number {
  return block.series.reduce((count, series) => count + series.points.length, 0);
}

/** Width a chart draws at before the figure has been measured, and in tests. */
const FALLBACK_CHART_WIDTH = 480;

/**
 * The figure's own width, so a line or bar chart draws in real pixels: its
 * labels stay at the interface size instead of growing and shrinking with the
 * column the way a stretched fixed-size drawing does.
 */
function useMeasuredWidth() {
  const ref = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(FALLBACK_CHART_WIDTH);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    // The layout width, not the painted one: a scaled-down preview of the
    // Canvas must still draw the chart at its own size and let the scale shrink it.
    const measure = () => {
      const next = element.clientWidth;
      if (next > 0) setWidth(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

function isCartesian(type: CanvasChartType): boolean {
  return (
    type === "line" ||
    type === "area" ||
    type === "scatter" ||
    type === "bar" ||
    type === "distribution" ||
    type === "grouped-bar"
  );
}

const CARTESIAN_HEIGHT = 200;
const CARTESIAN_PAD = { top: 12, right: 12, bottom: 28 } as const;

interface CartesianFrame {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly domain: YDomain;
}

/**
 * Line, area, scatter, bar, grouped bar, and distribution charts on one value
 * axis, linear or log: round gridlines labelled in a left gutter, the first
 * series' x values along the bottom (thinned to what fits), the author's
 * reference lines across the plot, and a hover readout that names the
 * readings under the pointer. The data table stays the complete, accessible
 * record.
 */
/**
 * A line, area, or bar chart drawn as one small chart per series, in the grid
 * the domain lays out for the width it has. Every small chart reads the value
 * axis of the whole chart, so their heights compare, and draws its series in
 * the series' own colour, so the legend still keys them; hiding a series
 * there drops its small chart.
 */
function SmallMultiples({
  block,
  hidden,
  width,
  onDrill,
}: {
  readonly block: CanvasChartBlock;
  readonly hidden: ReadonlySet<string>;
  readonly width: number;
  readonly onDrill?: (categoryIndex: number) => void;
}) {
  const still = useCanvasStill();
  const shown = visibleSeries(block, hidden);
  const layout = layoutCanvasSmallMultiples({ count: shown.length, width });
  const axisValues = canvasChartAxisValues(block, hidden);
  const ids = block.series.map((series) => String(series.seriesId));
  return (
    <div className="canvas-chart__multiples" data-columns={String(layout.columns)}>
      {shown.map(({ series }) => (
        <div className="canvas-chart__multiple" key={series.seriesId}>
          <p aria-hidden="true" className="canvas-chart__multiple-title">
            {series.label}
          </p>
          <CartesianChart
            axisValues={axisValues}
            block={block}
            hidden={new Set(ids.filter((id) => id !== String(series.seriesId)))}
            name={`${chartLabel(block, still)}: ${series.label}`}
            width={layout.cellWidth}
            {...(onDrill === undefined ? {} : { onDrill })}
          />
        </div>
      ))}
    </div>
  );
}

function CartesianChart({
  block,
  hidden,
  dimmed,
  width,
  onDrill,
  axisValues,
  name,
}: {
  readonly block: CanvasChartBlock;
  readonly hidden: ReadonlySet<string>;
  /** Series a story step leaves out of its highlight. */
  readonly dimmed?: ReadonlySet<string> | undefined;
  readonly width: number;
  readonly onDrill?: (categoryIndex: number) => void;
  /** The readings the value axis spans, when it is shared with other small charts. */
  readonly axisValues?: ReadonlyArray<number>;
  /** What the picture is named, when it is one of several small charts. */
  readonly name?: string;
}) {
  const still = useCanvasStill();
  const [hover, setHover] = useState<number | undefined>(undefined);
  // useId yields characters a url(#…) reference cannot carry.
  const gradientId = `chart-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const visible = visibleSeries(block, hidden);
  const barLike =
    block.chartType === "bar" ||
    block.chartType === "distribution" ||
    block.chartType === "grouped-bar";
  const axis = canvasChartValueAxis({
    values: axisValues ?? canvasChartAxisValues(block, hidden),
    scale: block.scale,
    includeZero: barLike || block.chartType === "area",
  });
  const tickLabels = axisTickLabels(axis, block);
  const gutter = Math.min(
    64,
    Math.max(28, Math.max(...tickLabels.map((label) => label.length)) * 7 + 12),
  );
  const references = block.referenceLines ?? [];
  const frame: CartesianFrame = {
    left: gutter,
    right: Math.max(gutter + 40, width - CARTESIAN_PAD.right),
    // A reference line's label sits above it, so the top line keeps room for one.
    top: CARTESIAN_PAD.top + (references.length > 0 ? 8 : 0),
    bottom: CARTESIAN_HEIGHT - CARTESIAN_PAD.bottom,
    domain: { min: axis.min, max: axis.max },
  };
  const count = Math.max(0, ...visible.map((item) => item.series.points.length));
  const xAt = (index: number) => pointX(frame, index, count, barLike);
  const yAt = (value: number) =>
    frame.bottom - canvasChartAxisShare(axis, value) * (frame.bottom - frame.top);
  const labelSource = visible[0]?.series.points ?? block.series[0]?.points ?? [];
  const labelEvery = Math.max(
    1,
    Math.ceil(count / Math.max(1, Math.floor((frame.right - frame.left) / 56))),
  );
  const slot = count > 0 ? (frame.right - frame.left) / count : 0;
  // Above the cap the keyboard would walk a tab stop per mark, so the readings
  // are read from the disclosed table and only the pointer names a position.
  const keyboardReadable = !still && markCount(block) <= MAX_INTERACTIVE_MARKS;
  const markProps = (index: number, label: string): SVGAttributes<SVGElement> => ({
    ...(keyboardReadable ? { tabIndex: 0, "aria-label": label } : {}),
    onPointerEnter: () => setHover(index),
    onPointerLeave: () => setHover(undefined),
    onFocus: () => setHover(index),
    onBlur: () => setHover(undefined),
    ...drillProps(onDrill, index),
  });
  // Every visible series at the focused position, so a multi-series chart reads
  // through the same tooltip component as a single slice.
  const anchorAt = (index: number): ChartTooltipAnchor => {
    const readings = visible.flatMap((item) => {
      const point = item.series.points[index];
      return point === undefined
        ? []
        : [
            {
              seriesIndex: item.index,
              seriesLabel: item.series.label,
              valueLabel: tooltipReading(point.y, block),
            },
          ];
    });
    const tops = visible.flatMap((item) => {
      const point = item.series.points[index];
      return point === undefined ? [] : [yAt(point.y)];
    });
    const top = tops.length > 0 ? Math.min(...tops) : frame.top;
    return {
      caption: String(labelSource[index]?.x ?? ""),
      readings,
      // Clamped: a mark at the edge of the plot still keeps its tip on the surface.
      x: width > 0 ? Math.min(1, Math.max(0, xAt(index) / width)) : 0,
      y: Math.min(1, Math.max(0, top / CARTESIAN_HEIGHT)),
    };
  };
  const anchor = hover === undefined ? undefined : anchorAt(hover);

  const nearestIndex = (clientX: number, rect: DOMRect): number | undefined => {
    if (count === 0 || rect.width <= 0) return undefined;
    const x = ((clientX - rect.left) / rect.width) * width;
    let nearest = 0;
    for (let index = 1; index < count; index += 1) {
      if (Math.abs(xAt(index) - x) < Math.abs(xAt(nearest) - x)) nearest = index;
    }
    return nearest;
  };
  const pick = (clientX: number, rect: DOMRect) => {
    const nearest = nearestIndex(clientX, rect);
    if (nearest !== undefined) setHover(nearest);
  };

  // Bars in one category stand side by side with the shared gap; a
  // distribution's bars touch because its density is the subject.
  const base = yAt(canvasChartBarBase(axis));
  const barGap = visible.length > 1 && block.chartType !== "distribution" ? CHART_BAR_GAP : 0;
  const groupWidth =
    block.chartType === "grouped-bar"
      ? Math.min(slot * 0.78, 24 * visible.length + barGap * (visible.length - 1))
      : Math.min(slot * 0.64, 48);
  const barWidth = Math.max(
    2,
    (groupWidth - barGap * Math.max(0, visible.length - 1)) / Math.max(1, visible.length),
  );
  const barX = (order: number, index: number) =>
    xAt(index) - groupWidth / 2 + order * (barWidth + barGap);
  // A bar's written value may use its share of the category's slot, so a
  // value too wide for it is left to the tooltip and the table.
  const valueRoom = slot / Math.max(1, visible.length);
  const barLabels = barLike
    ? visible.flatMap((item, order) =>
        item.series.points.map((point, index) => {
          const end = yAt(point.y);
          const downward = end > base;
          const text = formatCanvasChartReading(point.y, block);
          const shown = block.valueLabels === true && text.length * 6 <= valueRoom;
          return {
            key: `${String(item.series.seriesId)}:${String(index)}`,
            x: barX(order, index) + barWidth / 2,
            top: Math.min(base, end),
            bottom: Math.max(base, end),
            downward,
            text: shown ? text : undefined,
            note: point.note,
          };
        }),
      )
    : [];

  return (
    <div className="canvas-chart">
      <TrendHeadline block={block} />
      <div className="canvas-chart__plot">
        <svg
          aria-label={name ?? chartLabel(block, still)}
          className="canvas-chart__svg"
          height={CARTESIAN_HEIGHT}
          // A click anywhere in a category's column opens the rows behind it,
          // as the pointer already names that column.
          onClick={
            onDrill === undefined
              ? undefined
              : (event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  const index = nearestIndex(event.clientX, rect);
                  if (index !== undefined) onDrill(index);
                }
          }
          onPointerLeave={() => setHover(undefined)}
          onPointerMove={(event) =>
            pick(event.clientX, event.currentTarget.getBoundingClientRect())
          }
          role="img"
          viewBox={`0 0 ${String(width)} ${String(CARTESIAN_HEIGHT)}`}
          width={width}
        >
          <g aria-hidden="true">
            {axis.ticks.map((tick, index) => (
              <g key={tick}>
                <line
                  className={
                    tick === 0 || (axis.scale === "log" && tick === axis.min)
                      ? "canvas-chart__baseline"
                      : "canvas-chart__grid"
                  }
                  x1={frame.left}
                  x2={frame.right}
                  y1={yAt(tick)}
                  y2={yAt(tick)}
                />
                <text
                  className="canvas-chart__tick"
                  dominantBaseline="middle"
                  textAnchor="end"
                  x={frame.left - 8}
                  y={yAt(tick)}
                >
                  {tickLabels[index]}
                </text>
              </g>
            ))}
            {labelSource.map((point, index) =>
              index % labelEvery === 0 ? (
                <text
                  className="canvas-block__chart-label"
                  key={index}
                  textAnchor="middle"
                  x={xAt(index)}
                  y={CARTESIAN_HEIGHT - 8}
                >
                  {shortLabel(String(point.x), labelRoom(xAt(index), slot * labelEvery, width))}
                </text>
              ) : null,
            )}
          </g>
          {hover === undefined ? null : (
            <line
              aria-hidden="true"
              className="canvas-chart__guide"
              x1={xAt(hover)}
              x2={xAt(hover)}
              y1={frame.top}
              y2={frame.bottom}
            />
          )}
          {visible.map((item, order) => {
            const coords = item.series.points.map((point, index) => ({
              x: xAt(index),
              y: yAt(point.y),
              value: point.y,
              point,
            }));
            const mark = `canvas-block__chart-mark ${seriesClass(item.index)}`;
            const series = String(item.index % 6);
            // Once a series emphasizes a reading, its other bars fall to the
            // neutral ink so the one the chart is about keeps the hue.
            const emphasized = item.series.points.some((point) => point.emphasis === true);
            if (barLike) {
              return (
                <g
                  className={mark}
                  data-dimmed={dimmed?.has(item.series.seriesId) === true ? "true" : undefined}
                  data-series={series}
                  data-series-id={item.series.seriesId}
                  key={item.series.seriesId}
                >
                  {coords.map((coord, index) => (
                    <rect
                      className="canvas-block__chart-mark canvas-chart__bar"
                      data-active={hover === index ? "true" : undefined}
                      data-muted={emphasized && coord.point.emphasis !== true ? "true" : undefined}
                      data-tone={flagTone(block, coord.value)}
                      height={Math.max(1, Math.abs(base - coord.y))}
                      key={index}
                      rx={CHART_BAR_RADIUS}
                      width={barWidth}
                      x={barX(order, index)}
                      y={Math.min(base, coord.y)}
                      {...markProps(index, pointReading(item.series.label, coord.point, block))}
                    />
                  ))}
                </g>
              );
            }
            const curve = smoothPath(coords);
            const first = coords[0];
            const last = coords[coords.length - 1];
            const fillId = `${gradientId}-${String(item.index)}`;
            // A lone line or area fades a wash of its own colour to the floor,
            // which reads as volume; several overlapping washes would muddy.
            const washed = block.chartType === "area" || visible.length === 1;
            return (
              <g
                className={seriesClass(item.index)}
                data-dimmed={dimmed?.has(item.series.seriesId) === true ? "true" : undefined}
                data-series={series}
                data-series-id={item.series.seriesId}
                key={item.series.seriesId}
              >
                {washed &&
                block.chartType !== "scatter" &&
                first !== undefined &&
                last !== undefined ? (
                  <>
                    <defs>
                      <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
                        <stop
                          className="canvas-chart__wash-top"
                          data-kind={block.chartType}
                          offset="0"
                        />
                        <stop className="canvas-chart__wash-floor" offset="1" />
                      </linearGradient>
                    </defs>
                    <path
                      className="canvas-chart__wash"
                      d={`${curve} L ${String(last.x)} ${String(frame.bottom)} L ${String(first.x)} ${String(frame.bottom)} Z`}
                      data-kind={block.chartType}
                      fill={`url(#${fillId})`}
                    />
                  </>
                ) : null}
                {block.chartType === "scatter" ? null : (
                  <path className={`${mark} is-line`} d={curve} data-series={series} fill="none" />
                )}
                {coords.map((coord, index) =>
                  block.chartType === "scatter" ||
                  hover === index ||
                  index === coords.length - 1 ||
                  item.series.points[index]?.note !== undefined ||
                  item.series.points[index]?.emphasis === true ? (
                    <circle
                      className={`canvas-chart__dot ${seriesClass(item.index)}`}
                      cx={coord.x}
                      cy={coord.y}
                      data-active={hover === index ? "true" : undefined}
                      data-series={series}
                      key={index}
                      r={block.chartType === "scatter" ? 3 : 4}
                      {...markProps(index, pointReading(item.series.label, coord.point, block))}
                    />
                  ) : null,
                )}
              </g>
            );
          })}
          <ReferenceLines
            lines={references.map((line) => ({ line, y: yAt(line.value) }))}
            frame={frame}
          />
          {/* A bar's value is written just past its end, so a downward bar
              writes it below; the marks already read it aloud. */}
          <g aria-hidden="true">
            {barLabels.map((label) =>
              label.text === undefined ? null : (
                <text
                  className="canvas-chart__value"
                  key={label.key}
                  textAnchor="middle"
                  x={label.x}
                  y={label.downward ? label.bottom + 12 : label.top - 4}
                >
                  {label.text}
                </text>
              ),
            )}
          </g>
          <ChartNotes
            notes={
              barLike
                ? barLabels.flatMap((label) =>
                    label.note === undefined
                      ? []
                      : [
                          {
                            key: label.key,
                            x: label.x,
                            // Above the written value when there is one.
                            y: label.top - (label.text === undefined ? 0 : 14),
                            text: label.note,
                          },
                        ],
                  )
                : visible.flatMap((item) =>
                    item.series.points.flatMap((point, index) =>
                      point.note === undefined
                        ? []
                        : [
                            {
                              key: `${String(item.series.seriesId)}:${String(index)}`,
                              x: xAt(index),
                              y: yAt(point.y),
                              text: point.note,
                            },
                          ],
                    ),
                  )
            }
            frame={frame}
          />
        </svg>
        <ChartTooltip anchor={anchor} />
      </div>
    </div>
  );
}

/**
 * A bar or grouped bar chart on its side, drawn from the shared layout the
 * static export also draws: category names read whole down the left, the
 * value axis runs along the bottom, the author's reference lines cross the
 * plot with their labels above it, and each bar's value and note follow its
 * end. A bar past a flagging line takes that line's tone and says so aloud.
 */
function HorizontalBarChart({
  block,
  hidden,
  dimmed,
  width,
  onDrill,
}: {
  readonly block: CanvasChartBlock;
  readonly hidden: ReadonlySet<string>;
  /** Series a story step leaves out of its highlight. */
  readonly dimmed?: ReadonlySet<string> | undefined;
  readonly width: number;
  readonly onDrill?: (categoryIndex: number) => void;
}) {
  const still = useCanvasStill();
  const [hover, setHover] = useState<number | undefined>(undefined);
  const layout = layoutCanvasHorizontalBars({ block, width, hiddenSeriesIds: hidden });
  const { plot } = layout;
  const tickLabels = axisTickLabels(
    { ...layout.axis, ticks: layout.ticks.map((tick) => tick.value) },
    block,
  );
  const keyboardReadable = !still && markCount(block) <= MAX_INTERACTIVE_MARKS;
  const anchorAt = (categoryIndex: number): ChartTooltipAnchor => {
    const row = layout.bars.filter((bar) => bar.categoryIndex === categoryIndex);
    const ends = row.map((bar) => bar.x + bar.width);
    const category = layout.categories[categoryIndex];
    return {
      caption: category?.label ?? "",
      readings: row.map((bar) => ({
        seriesIndex: bar.seriesIndex,
        seriesLabel: bar.seriesLabel,
        valueLabel: tooltipReading(bar.point.y, block),
      })),
      x: width > 0 ? Math.min(1, Math.max(0, Math.max(plot.left, ...ends) / width)) : 0,
      y: layout.height > 0 ? Math.min(1, Math.max(0, (row[0]?.y ?? plot.top) / layout.height)) : 0,
    };
  };
  const anchor = hover === undefined ? undefined : anchorAt(hover);
  const base =
    plot.left +
    canvasChartAxisShare(layout.axis, canvasChartBarBase(layout.axis)) * (plot.right - plot.left);
  return (
    <div className="canvas-chart">
      <div className="canvas-chart__plot">
        <svg
          aria-label={chartLabel(block, still)}
          className="canvas-chart__svg"
          height={layout.height}
          onPointerLeave={() => setHover(undefined)}
          role="img"
          viewBox={`0 0 ${String(width)} ${String(layout.height)}`}
          width={width}
        >
          <g aria-hidden="true">
            {layout.ticks.map((tick, index) => (
              <g key={tick.value}>
                <line
                  className="canvas-chart__grid"
                  x1={tick.x}
                  x2={tick.x}
                  y1={plot.top}
                  y2={plot.bottom}
                />
                <text
                  className="canvas-chart__tick"
                  textAnchor={index === layout.ticks.length - 1 ? "end" : "middle"}
                  x={index === layout.ticks.length - 1 ? Math.min(tick.x + 12, width) : tick.x}
                  y={plot.bottom + 16}
                >
                  {tickLabels[index]}
                </text>
              </g>
            ))}
            <line
              className="canvas-chart__baseline"
              x1={base}
              x2={base}
              y1={plot.top}
              y2={plot.bottom}
            />
            {layout.categories.map((category, index) => (
              <text
                className="canvas-chart__category"
                dominantBaseline="middle"
                key={index}
                textAnchor="end"
                x={plot.left - 8}
                y={category.y}
              >
                {category.text}
              </text>
            ))}
          </g>
          {layout.bars.map((bar) => {
            return (
              <rect
                className={`canvas-block__chart-mark canvas-chart__bar ${seriesClass(bar.seriesIndex)}`}
                data-active={hover === bar.categoryIndex ? "true" : undefined}
                data-dimmed={dimmed?.has(bar.seriesId) === true ? "true" : undefined}
                data-muted={bar.muted ? "true" : undefined}
                data-series={String(bar.seriesIndex % 6)}
                data-series-id={bar.seriesId}
                data-tone={bar.flag === undefined ? undefined : (bar.flag.tone ?? "neutral")}
                height={bar.height}
                key={`${bar.seriesId}:${String(bar.categoryIndex)}`}
                rx={CHART_BAR_RADIUS}
                width={bar.width}
                x={bar.x}
                y={bar.y}
                {...(keyboardReadable
                  ? {
                      tabIndex: 0,
                      "aria-label": pointReading(bar.seriesLabel, bar.point, block),
                    }
                  : {})}
                onBlur={() => setHover(undefined)}
                onFocus={() => setHover(bar.categoryIndex)}
                onPointerEnter={() => setHover(bar.categoryIndex)}
                onPointerLeave={() => setHover(undefined)}
                {...drillProps(onDrill, bar.categoryIndex)}
              />
            );
          })}
          <g aria-hidden="true">
            {layout.referenceLines.map(({ line, x, anchor: textAnchor, labelY }, index) => (
              <g className="canvas-chart__reference" data-tone={line.tone ?? "neutral"} key={index}>
                <line
                  className="canvas-chart__reference-line"
                  x1={x}
                  x2={x}
                  y1={labelY + 4}
                  y2={plot.bottom}
                />
                <text
                  className="canvas-chart__reference-label"
                  textAnchor={textAnchor}
                  x={x}
                  y={labelY}
                >
                  {line.label}
                </text>
              </g>
            ))}
            {layout.bars.map((bar) => {
              const written = block.valueLabels === true ? bar.reading : undefined;
              if (written === undefined && bar.point.note === undefined) return null;
              return (
                <text
                  className="canvas-chart__value"
                  dominantBaseline="middle"
                  key={`${bar.seriesId}:${String(bar.categoryIndex)}`}
                  x={bar.labelX}
                  y={bar.y + bar.height / 2}
                >
                  {written}
                  {bar.point.note === undefined ? null : (
                    <tspan className="canvas-chart__value-note">
                      {written === undefined ? bar.point.note : `  ${bar.point.note}`}
                    </tspan>
                  )}
                </text>
              );
            })}
          </g>
        </svg>
        <ChartTooltip anchor={anchor} />
      </div>
    </div>
  );
}

/**
 * The author's budgets and limits, dashed across the plot in their tone with
 * the label just above the line at the right edge. A label that would sit on
 * the one before it moves to the left edge. The data table lists every line,
 * so the drawing is hidden from assistive technology.
 */
function ReferenceLines({
  lines,
  frame,
}: {
  readonly lines: ReadonlyArray<{ readonly line: CanvasChartReferenceLine; readonly y: number }>;
  readonly frame: CartesianFrame;
}) {
  if (lines.length === 0) return null;
  const sorted = [...lines].sort((a, b) => a.y - b.y);
  return (
    <g aria-hidden="true">
      {sorted.map(({ line, y }, index) => {
        const previous = sorted[index - 1];
        const crowded = previous !== undefined && y - previous.y < 14 && index % 2 === 1;
        return (
          <g className="canvas-chart__reference" data-tone={line.tone ?? "neutral"} key={index}>
            <line
              className="canvas-chart__reference-line"
              x1={frame.left}
              x2={frame.right}
              y1={y}
              y2={y}
            />
            <text
              className="canvas-chart__reference-label"
              textAnchor={crowded ? "start" : "end"}
              x={crowded ? frame.left + 4 : frame.right}
              y={y - 4}
            >
              {line.label}
            </text>
          </g>
        );
      })}
    </g>
  );
}

/** Room a callout keeps above its point, past the dot's ring. */
const NOTE_RISE = 10;

/**
 * The author's callouts, set just above the point they name in the text ink,
 * never the series hue. They sit inside the plot's width so a note on the last
 * point reads toward the line rather than past the edge. The marks already
 * read the note aloud, so the drawn text is hidden from assistive technology.
 */
function ChartNotes({
  notes,
  frame,
}: {
  readonly notes: ReadonlyArray<{
    readonly key: string;
    readonly x: number;
    readonly y: number;
    readonly text: string;
  }>;
  readonly frame: CartesianFrame;
}) {
  if (notes.length === 0) return null;
  return (
    <g aria-hidden="true">
      {notes.map((note) => {
        const nearRight = note.x > frame.right - 48;
        const nearLeft = note.x < frame.left + 48;
        return (
          <text
            className="canvas-chart__note"
            key={note.key}
            textAnchor={nearRight ? "end" : nearLeft ? "start" : "middle"}
            x={note.x}
            y={Math.max(frame.top + 8, note.y - NOTE_RISE)}
          >
            {note.text}
          </text>
        );
      })}
    </g>
  );
}

/**
 * A lone line or area over time leads with where it ended and how far it
 * moved from where it began, which is what a reader looks for first. It quotes
 * the first and last readings only; with several series, or a first reading
 * of zero, there is no single honest change to state, so it says nothing.
 */
function TrendHeadline({ block }: { readonly block: CanvasChartBlock }) {
  if (block.chartType !== "line" && block.chartType !== "area") return null;
  const points = block.series.length === 1 ? (block.series[0]?.points ?? []) : [];
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined || points.length < 2) return null;
  const change = first.y === 0 ? undefined : ((last.y - first.y) / Math.abs(first.y)) * 100;
  const Arrow = change === undefined || change === 0 ? Minus : change > 0 ? ArrowUp : ArrowDown;
  return (
    <div className="canvas-chart__headline">
      <span className="canvas-chart__headline-value">
        {formatCanvasValue(last.y, block.format)}
      </span>
      <span className="canvas-chart__headline-at">{String(last.x)}</span>
      {change === undefined ? null : (
        <span className="canvas-chart__headline-change">
          <Arrow aria-hidden="true" size={12} />
          {`${change > 0 ? "+" : ""}${formatTick(Math.round(change))}% since ${String(first.x)}`}
        </span>
      )}
    </div>
  );
}

/** Room between the gutter and a line's first point, so it never sits on a label. */
const LINE_INSET = 12;

function pointX(frame: CartesianFrame, index: number, count: number, slotted: boolean): number {
  const span = frame.right - frame.left;
  if (slotted)
    return count <= 0 ? frame.left + span / 2 : frame.left + (span / count) * (index + 0.5);
  if (count <= 1) return frame.left + span / 2;
  return frame.left + LINE_INSET + (index / (count - 1)) * (span - LINE_INSET * 2);
}

function ChartMarks({
  block,
  hidden,
  interaction,
}: {
  readonly block: CanvasChartBlock;
  readonly hidden: ReadonlySet<string>;
  readonly interaction: MarkInteraction;
}) {
  switch (block.chartType) {
    case "pie":
      return <PieMarks block={block} hidden={hidden} hole={false} interaction={interaction} />;
    case "donut":
      return <PieMarks block={block} hidden={hidden} hole interaction={interaction} />;
    case "stacked-bar":
    case "bar-line":
    case "line":
    case "area":
    case "scatter":
    case "bar":
    case "grouped-bar":
    case "distribution":
    case "funnel":
    case "radar":
    case "sankey":
    case "waterfall":
    case "bullet":
    case "slope":
      // Drawn at the figure's measured width by CartesianChart, StackedChart,
      // FlowChart, or ChangeChart.
      return null;
    default: {
      const exhaustive: never = block.chartType;
      return exhaustive;
    }
  }
}

function PieMarks({
  block,
  hidden,
  hole,
  interaction,
}: {
  readonly block: CanvasChartBlock;
  readonly hidden: ReadonlySet<string>;
  readonly hole: boolean;
  readonly interaction: MarkInteraction;
}) {
  const series = block.series[0];
  if (series === undefined) return null;
  const visible = series.points
    .map((point, index) => ({ point, index }))
    .filter((item) => !hidden.has(sliceId(String(item.point.x))));
  const wedges = pieWedges(visible.map((item) => item.point.y));
  const cx = PLOT_WIDTH / 2;
  const cy = 78;
  const outer = 62;
  const inner = hole ? 36 : 0;
  return (
    <g>
      {visible.map((item, wedgeIndex) => {
        const wedge = wedges[wedgeIndex];
        if (wedge === undefined) return null;
        const path = ringPath(cx, cy, outer, inner, wedge.start, wedge.end);
        if (path === "") return null;
        const label = String(item.point.x);
        const value = formatCanvasValue(item.point.y, interaction.format);
        return (
          <path
            key={item.index}
            className={`canvas-block__chart-mark canvas-block__chart-slice ${seriesClass(item.index)}`}
            d={path}
            data-series={String(item.index % 6)}
            data-slice={label}
            {...markInteraction(
              interaction,
              () => {
                const mid = (wedge.start + wedge.end) / 2;
                const radius = hole ? (outer + inner) / 2 : outer * 0.62;
                return anchorFor(
                  cx + radius * Math.cos(mid),
                  cy + radius * Math.sin(mid),
                  label,
                  item.point.y,
                  interaction.format,
                  item.index,
                );
              },
              `${label}: ${value}`,
            )}
            {...drillProps(interaction.onDrill, item.index)}
          />
        );
      })}
    </g>
  );
}

/**
 * Stacked bars, and bars with a line, drawn at the figure's measured width as
 * the other bar charts are: one value axis from zero with round gridlines
 * labelled in a left gutter, the categories along the bottom in the label
 * face at the interface size, and one tooltip per mark. A stack's axis runs
 * to its tallest total; bars with a line share one axis with the line.
 */
function StackedChart({
  block,
  hidden,
  width,
  onDrill,
}: {
  readonly block: CanvasChartBlock;
  readonly hidden: ReadonlySet<string>;
  readonly width: number;
  readonly onDrill?: (categoryIndex: number) => void;
}) {
  const still = useCanvasStill();
  const [anchor, setAnchor] = useState<ChartTooltipAnchor | undefined>(undefined);
  const stacked = block.chartType === "stacked-bar";
  const visible = visibleSeries(block, hidden);
  const categories = categoryLabels(block.series, block.format);
  const bars: typeof visible = stacked
    ? visible
    : visible.filter((item) => item.series.mark !== "line");
  const lines: typeof visible = stacked
    ? []
    : visible.filter((item) => item.series.mark === "line");
  const offsets: ReadonlyArray<ReadonlyArray<number>> = stacked
    ? stackOffsets(visible.map((item) => item.series.points.map((point) => point.y)))
    : [];
  const axis = canvasChartValueAxis({
    values: stacked
      ? categories.map((_, category) =>
          visible.reduce((sum, item) => sum + (item.series.points[category]?.y ?? 0), 0),
        )
      : visible.flatMap((item) => item.series.points.map((point) => point.y)),
    includeZero: true,
  });
  const tickLabels = axisTickLabels(axis, block);
  const gutter = Math.min(
    64,
    Math.max(28, Math.max(...tickLabels.map((label) => label.length)) * 7 + 12),
  );
  const frame = {
    left: gutter,
    right: Math.max(gutter + 40, width - CARTESIAN_PAD.right),
    top: CARTESIAN_PAD.top,
    bottom: CARTESIAN_HEIGHT - CARTESIAN_PAD.bottom,
  };
  const yAt = (value: number) =>
    frame.bottom - canvasChartAxisShare(axis, value) * (frame.bottom - frame.top);
  const count = categories.length;
  const slot = count > 0 ? (frame.right - frame.left) / count : 0;
  const xAt = (index: number) => frame.left + slot * (index + 0.5);
  const labelEvery = Math.max(
    1,
    Math.ceil(count / Math.max(1, Math.floor((frame.right - frame.left) / 56))),
  );
  // A stack is one bar a category; bars beside a line stand side by side
  // with the shared gap, as a grouped bar chart's do.
  const groupWidth = stacked
    ? Math.min(slot * 0.64, 48)
    : Math.min(slot * 0.78, 24 * bars.length + CHART_BAR_GAP * Math.max(0, bars.length - 1));
  const barWidth = stacked
    ? groupWidth
    : Math.max(
        2,
        (groupWidth - CHART_BAR_GAP * Math.max(0, bars.length - 1)) / Math.max(1, bars.length),
      );
  const base = yAt(0);
  const interaction: MarkInteraction = {
    enabled: !still && markCount(block) <= MAX_INTERACTIVE_MARKS,
    format: block.format,
    onAnchor: setAnchor,
    onLeave: () => setAnchor(undefined),
  };
  const anchorAt = (
    x: number,
    y: number,
    seriesLabel: string,
    value: number,
    seriesIndex: number,
  ): ChartTooltipAnchor => ({
    readings: [{ seriesIndex, seriesLabel, valueLabel: tooltipReading(value, block) }],
    // Clamped: a mark at the edge of the plot still keeps its tip on the surface.
    x: width > 0 ? Math.min(1, Math.max(0, x / width)) : 0,
    y: Math.min(1, Math.max(0, y / CARTESIAN_HEIGHT)),
  });

  return (
    <div className="canvas-chart">
      <div className="canvas-chart__plot">
        <svg
          aria-label={chartLabel(block, still)}
          className="canvas-chart__svg"
          height={CARTESIAN_HEIGHT}
          role="img"
          viewBox={`0 0 ${String(width)} ${String(CARTESIAN_HEIGHT)}`}
          width={width}
        >
          <g aria-hidden="true">
            {axis.ticks.map((tick, index) => (
              <g key={tick}>
                <line
                  className={tick === 0 ? "canvas-chart__baseline" : "canvas-chart__grid"}
                  x1={frame.left}
                  x2={frame.right}
                  y1={yAt(tick)}
                  y2={yAt(tick)}
                />
                <text
                  className="canvas-chart__tick"
                  dominantBaseline="middle"
                  textAnchor="end"
                  x={frame.left - 8}
                  y={yAt(tick)}
                >
                  {tickLabels[index]}
                </text>
              </g>
            ))}
            {categories.map((category, index) =>
              index % labelEvery === 0 ? (
                <text
                  className="canvas-block__chart-label"
                  key={category.key}
                  textAnchor="middle"
                  x={xAt(index)}
                  y={CARTESIAN_HEIGHT - 8}
                >
                  {shortLabel(category.label, labelRoom(xAt(index), slot * labelEvery, width))}
                </text>
              ) : null,
            )}
          </g>
          {bars.map((item, order) =>
            categories.map((category, index) => {
              const point = item.series.points[index];
              const value = point?.y ?? 0;
              // An empty segment of a stack draws nothing: held to the 1px
              // floor, a band of zero would top the bar with a hairline.
              if (stacked && value === 0) return null;
              const from = stacked ? (offsets[order]?.[index] ?? 0) : 0;
              const start = stacked ? yAt(from) : base;
              const end = yAt(from + value);
              const top = Math.min(start, end);
              const used = barWidth * bars.length + CHART_BAR_GAP * Math.max(0, bars.length - 1);
              const x = stacked
                ? xAt(index) - barWidth / 2
                : xAt(index) - used / 2 + order * (barWidth + CHART_BAR_GAP);
              return (
                <rect
                  className={`canvas-block__chart-mark canvas-chart__bar ${seriesClass(item.index)}`}
                  data-series={String(item.index % 6)}
                  height={Math.max(1, Math.abs(start - end))}
                  key={`${item.series.seriesId}-${category.key}`}
                  rx={CHART_BAR_RADIUS}
                  width={barWidth}
                  x={x}
                  y={top}
                  {...markInteraction(
                    interaction,
                    () => anchorAt(x + barWidth / 2, top, item.series.label, value, item.index),
                    `${item.series.label}: ${formatCanvasValue(value, block.format)}`,
                  )}
                  {...drillProps(onDrill, index)}
                />
              );
            }),
          )}
          {lines.map((item) => (
            <LineMark
              anchorAt={anchorAt}
              coords={item.series.points.map((point, index) => ({
                x: xAt(index),
                y: yAt(point.y),
                value: point.y,
              }))}
              interaction={interaction}
              key={item.series.seriesId}
              label={item.series.label}
              seriesAttr={String(item.index % 6)}
              seriesIndex={item.index}
            />
          ))}
        </svg>
        <ChartTooltip anchor={anchor} />
      </div>
    </div>
  );
}

function LineMark({
  anchorAt,
  coords,
  interaction,
  label,
  seriesAttr,
  seriesIndex,
}: {
  readonly anchorAt: (
    x: number,
    y: number,
    seriesLabel: string,
    value: number,
    seriesIndex: number,
  ) => ChartTooltipAnchor;
  readonly coords: ReadonlyArray<{
    readonly x: number;
    readonly y: number;
    readonly value: number;
  }>;
  readonly interaction: MarkInteraction;
  readonly label: string;
  readonly seriesAttr: string;
  readonly seriesIndex: number;
}) {
  const points = coords.map((coord) => `${String(coord.x)},${String(coord.y)}`).join(" ");
  return (
    <g data-series={seriesAttr}>
      <polyline
        className={`canvas-block__chart-mark is-line ${seriesClass(seriesIndex)}`}
        data-series={seriesAttr}
        fill="none"
        points={points}
      />
      {coords.map((coord, index) => (
        <circle
          key={index}
          className={`canvas-block__chart-mark canvas-block__chart-dot ${seriesClass(seriesIndex)}`}
          cx={coord.x}
          cy={coord.y}
          data-series={seriesAttr}
          r={CHART_DOT_RADIUS}
          {...markInteraction(
            interaction,
            () => anchorAt(coord.x, coord.y, label, coord.value, seriesIndex),
            `${label}: ${formatCanvasValue(coord.value, interaction.format)}`,
          )}
        />
      ))}
    </g>
  );
}

function ChartLegend({
  block,
  dimmed,
  hidden,
  onToggle,
  seriesToggles,
  still,
}: {
  readonly block: CanvasChartBlock;
  /** Series a story step leaves out of its highlight, keyed in the muted ink too. */
  readonly dimmed?: ReadonlySet<string> | undefined;
  readonly hidden: ReadonlySet<string>;
  readonly onToggle: (id: string) => void;
  readonly seriesToggles: boolean;
  /** Keys each series as text, with no toggle. */
  readonly still: boolean;
}) {
  const items = seriesToggles ? legendItems(block) : [];
  // A flagging line keys the tone its bars take beside the series, as text,
  // so the tone is never the only thing that says a bar is past it.
  const flags = (block.referenceLines ?? []).filter((line) => line.flags !== undefined);
  if (items.length === 0 && flags.length === 0) return null;
  return (
    <ul className="chart-legend">
      {items.map((item) => (
        <li data-dimmed={dimmed?.has(item.id) === true ? "true" : undefined} key={item.id}>
          {still ? (
            <span className="canvas-block__chart-legend-item">
              <span aria-hidden="true" className={item.keyClass} data-series={item.seriesAttr} />
              {item.label}
            </span>
          ) : (
            <OctantButton
              aria-pressed={!hidden.has(item.id)}
              className="canvas-block__chart-legend-item"
              onClick={() => onToggle(item.id)}
              type="button"
              variant="bare"
            >
              <span aria-hidden="true" className={item.keyClass} data-series={item.seriesAttr} />
              {item.label}
            </OctantButton>
          )}
        </li>
      ))}
      {flags.map((line, index) => (
        <li className="canvas-chart__flag-key" key={`flag-${String(index)}`}>
          <span
            aria-hidden="true"
            className="chart-key is-block canvas-chart__flag-swatch"
            data-tone={line.tone ?? "neutral"}
          />
          {`${line.flags === "below" ? "Below" : "Above"} ${line.label}`}
        </li>
      ))}
    </ul>
  );
}

/**
 * The chart's values as tables, behind a disclosure, with buttons that copy
 * them and the picture. A still chart (a slide) has no disclosure to open, so
 * the tables are there for a screen reader only, and take no focus.
 */
function ChartData({
  block,
  still,
}: {
  readonly block: CanvasChartBlock;
  readonly still: boolean;
}) {
  const readings = useRef<HTMLDivElement>(null);
  // The picture the chart is: one drawing; small multiples are several, so
  // they copy as data only.
  const picture = () => {
    const pictures = readings.current?.closest("figure")?.querySelectorAll("svg[role='img']");
    const only = pictures?.length === 1 ? pictures[0] : undefined;
    return only instanceof SVGSVGElement ? only : null;
  };
  const tables = (
    <>
      {block.chartType === "pie" || block.chartType === "donut" ? (
        <SliceTable block={block} />
      ) : block.chartType === "funnel" ? (
        <StageTable block={block} />
      ) : block.chartType === "sankey" ? (
        <FlowTable block={block} />
      ) : block.chartType === "waterfall" ? (
        <WaterfallTable block={block} />
      ) : block.chartType === "bullet" ? (
        <BulletTable block={block} />
      ) : block.chartType === "slope" ? (
        <SlopeTable block={block} />
      ) : (
        <SeriesTable block={block} />
      )}
      <ReferenceLineTable block={block} />
    </>
  );
  if (still) return <div className="sr-only">{tables}</div>;
  return (
    <OctantCollapsible
      className="canvas-block__chart-data canvas-block__tools"
      summary="View chart data"
    >
      <div className="canvas-block__chart-copy">
        <CopyDataButton source={() => readings.current} />
        {canvasChartDrawsSmallMultiples(block) ? null : <CopyPictureButton picture={picture} />}
      </div>
      <div
        aria-label="Chart data"
        className="canvas-block__chart-table"
        ref={readings}
        role="region"
        tabIndex={0}
      >
        {tables}
      </div>
    </OctantCollapsible>
  );
}

/** The budgets and limits drawn across the plot, as the reader's record of them. */
function ReferenceLineTable({ block }: { readonly block: CanvasChartBlock }) {
  const lines = block.referenceLines ?? [];
  if (lines.length === 0) return null;
  return (
    <table aria-label="Reference lines" className="ds-table">
      <thead>
        <tr>
          <th scope="col">Reference line</th>
          <th scope="col">Value</th>
          <th scope="col">Flags</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((line, index) => (
          <tr key={index}>
            <th scope="row">{line.label}</th>
            <td>{formatCanvasChartReading(line.value, block)}</td>
            <td>
              {line.flags === undefined
                ? "—"
                : `Bars ${line.flags === "below" ? "below" : "above"} it`}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A reading's cell: the value, then its callout, emphasis, and the line it is past. */
function readingCell(point: CanvasChartPoint, block: CanvasChartBlock): string {
  const flag = canvasChartFlaggingLine(block.referenceLines, point.y);
  return [
    formatCanvasChartReading(point.y, block),
    point.note,
    point.emphasis === true ? "Highlighted" : undefined,
    flag === undefined ? undefined : canvasChartFlagReading(flag),
  ]
    .filter((part) => part !== undefined)
    .join(" · ");
}

function SliceTable({ block }: { readonly block: CanvasChartBlock }) {
  const points = block.series[0]?.points ?? [];
  const total = points.reduce((sum, point) => sum + point.y, 0);
  return (
    <table aria-label="Chart readings" className="ds-table">
      <thead>
        <tr>
          <th scope="col">Slice</th>
          <th scope="col">Value</th>
          <th scope="col">Share</th>
        </tr>
      </thead>
      <tbody>
        {points.map((point, index) => (
          <tr key={index}>
            <th scope="row">{String(point.x)}</th>
            <td>{formatCanvasValue(point.y, block.format)}</td>
            <td>{formatShare(point.y, total)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SeriesTable({ block }: { readonly block: CanvasChartBlock }) {
  const categories = categoryLabels(block.series, block.format);
  const aligned =
    block.chartType === "stacked-bar" ||
    block.chartType === "grouped-bar" ||
    block.chartType === "bar-line" ||
    block.chartType === "radar";
  const repeats = block.series.some(
    (series) =>
      new Set(series.points.map((point) => categoryKey(point.x))).size !== series.points.length,
  );
  if (aligned && !repeats) {
    return (
      <table aria-label="Chart readings" className="ds-table">
        <thead>
          <tr>
            <th scope="col">{block.chartType === "radar" ? "Axis" : "Category"}</th>
            {block.series.map((series) => (
              <th key={series.seriesId} scope="col">
                {series.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {categories.map((category) => (
            <tr key={category.key}>
              <th scope="row">{category.label}</th>
              {block.series.map((series) => {
                const point = pointAt(series, category.key);
                return (
                  <td key={series.seriesId}>
                    {point === undefined
                      ? formatCanvasValue(undefined, block.format)
                      : readingCell(point, block)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  // Scatter, line, area, bar, and distribution can repeat or skip categories,
  // so the disclosed table lists every reading instead of a matrix that would
  // collapse duplicates to their first y.
  const noteOf = (point: CanvasChartPoint) => {
    const flag = canvasChartFlaggingLine(block.referenceLines, point.y);
    return [
      point.note,
      point.emphasis === true ? "Highlighted" : undefined,
      flag === undefined ? undefined : canvasChartFlagReading(flag),
    ]
      .filter((part) => part !== undefined)
      .join(" · ");
  };
  const called = block.series.some((series) => series.points.some((point) => noteOf(point) !== ""));
  return (
    <table aria-label="Chart readings" className="ds-table">
      <thead>
        <tr>
          <th scope="col">Series</th>
          <th scope="col">X</th>
          <th scope="col">Y</th>
          {called ? <th scope="col">Note</th> : null}
        </tr>
      </thead>
      <tbody>
        {block.series.flatMap((series) =>
          series.points.map((point, index) => (
            <tr key={`${String(series.seriesId)}:${String(index)}`}>
              <th scope="row">{series.label}</th>
              <td>{formatCanvasValue(point.x, block.format)}</td>
              <td>{formatCanvasChartReading(point.y, block)}</td>
              {called ? <td>{noteOf(point)}</td> : null}
            </tr>
          )),
        )}
      </tbody>
    </table>
  );
}

function legendItems(block: CanvasChartBlock): ReadonlyArray<{
  readonly id: string;
  readonly label: string;
  readonly keyClass: string;
  readonly seriesAttr: string;
}> {
  if (block.chartType === "pie" || block.chartType === "donut") {
    return (block.series[0]?.points ?? [])
      .slice(0, MAX_INTERACTIVE_LEGEND_ITEMS)
      .map((point, index) => ({
        id: sliceId(String(point.x)),
        label: String(point.x),
        keyClass: `chart-key is-block ${seriesClass(index)}`,
        seriesAttr: String(index % 6),
      }));
  }
  if (block.chartType === "sankey") {
    // Each node toggles every flow that touches it; past the cap the rest stay
    // in the picture and the table, as a pie's slices do.
    return sankeyNodeLabels(block.links ?? [])
      .slice(0, MAX_INTERACTIVE_LEGEND_ITEMS)
      .map((label, index) => ({
        id: sankeyNodeId(label),
        label,
        keyClass: `chart-key is-block ${seriesClass(index)}`,
        seriesAttr: String(index % 6),
      }));
  }
  return block.series.map((series, index) => ({
    id: series.seriesId,
    label: series.label,
    keyClass: keyClass(block.chartType, series.mark, index),
    seriesAttr: String(index % 6),
  }));
}

function keyClass(
  chartType: CanvasChartType,
  mark: CanvasChartSeries["mark"],
  index: number,
): string {
  const line =
    chartType === "line" || chartType === "radar" || chartType === "slope" || mark === "line";
  return line ? `chart-key ${seriesClass(index)}` : `chart-key is-block ${seriesClass(index)}`;
}

function visibleSeries(block: CanvasChartBlock, hidden: ReadonlySet<string>) {
  return block.series
    .map((series, index) => ({ series, index }))
    .filter((item) => !hidden.has(item.series.seriesId));
}

function categoryKey(x: number | string): string {
  return typeof x === "number" ? `n:${String(x)}` : `s:${x}`;
}

function categoryLabels(
  series: ReadonlyArray<CanvasChartSeries>,
  format: CanvasNumberFormat | undefined,
): ReadonlyArray<ChartCategory> {
  const seen = new Set<string>();
  const labels: ChartCategory[] = [];
  for (const item of series) {
    for (const point of item.points) {
      const key = categoryKey(point.x);
      if (seen.has(key)) continue;
      seen.add(key);
      labels.push({ key, label: formatCanvasValue(point.x, format) });
    }
  }
  return labels;
}

function pointAt(series: CanvasChartSeries, key: string): CanvasChartPoint | undefined {
  return series.points.find((point) => categoryKey(point.x) === key);
}

function seriesClass(index: number): string {
  return `ser-${String((index % 6) + 1)}`;
}

function sliceId(label: string): string {
  return `slice:${label}`;
}

function stackOffsets(
  columns: ReadonlyArray<ReadonlyArray<number>>,
): ReadonlyArray<ReadonlyArray<number>> {
  const count = columns[0]?.length ?? 0;
  const cursor = Array.from({ length: count }, () => 0);
  return columns.map((series) =>
    series.map((value, category) => {
      const y0 = cursor[category] ?? 0;
      cursor[category] = y0 + value;
      return y0;
    }),
  );
}

/** The width a centred axis label has before it meets the next one or the chart's edge. */
function labelRoom(x: number, step: number, width: number): number {
  return Math.min(step - 8, 2 * Math.min(x, width - x));
}

function shortLabel(label: string, room: number): string {
  const fits = Math.max(8, Math.floor(room / 7));
  return label.length <= fits ? label : `${label.slice(0, fits - 1).trimEnd()}…`;
}

function formatShare(value: number, total: number): string {
  if (total <= 0) return "0%";
  const percent = Math.round((value / total) * 1000) / 10;
  return Number.isInteger(percent) ? `${String(percent)}%` : `${percent.toFixed(1)}%`;
}

/**
 * The chart's name for a screen reader. A still chart (a slide) has no data
 * disclosure to open: its table follows the chart.
 */
function chartLabel(block: CanvasChartBlock, still: boolean): string {
  const shape = chartShape(block);
  return `${shape} ${still ? "Its values follow." : "Open chart data for the values."}`;
}

function chartShape(block: CanvasChartBlock): string {
  const name = chartTypeName(block.chartType);
  if (block.chartType === "pie" || block.chartType === "donut") {
    const slices = block.series[0]?.points.length ?? 0;
    return `${name} chart with ${String(slices)} slices.`;
  }
  if (block.chartType === "funnel") {
    const stages = block.series[0]?.points.length ?? 0;
    return `${name} chart with ${String(stages)} stages.`;
  }
  if (block.chartType === "radar") {
    const axes = block.series[0]?.points.length ?? 0;
    return `${name} chart with ${String(block.series.length)} series on ${String(axes)} axes.`;
  }
  if (block.chartType === "sankey") {
    const links = block.links ?? [];
    return `${name} chart with ${String(links.length)} flows between ${String(sankeyNodeLabels(links).length)} nodes.`;
  }
  if (block.chartType === "waterfall") {
    const steps = block.series[0]?.points.length ?? 0;
    return `${name} chart with ${String(steps)} steps.`;
  }
  if (block.chartType === "bullet") {
    const rows = block.series[0]?.points.length ?? 0;
    return `${name} chart with ${String(rows)} rows against their goals.`;
  }
  if (block.chartType === "slope") {
    const points = block.series[0]?.points;
    return `${name} chart with ${String(block.series.length)} series from ${String(points?.[0]?.x ?? "")} to ${String(points?.[1]?.x ?? "")}.`;
  }
  return `${name} chart with ${String(block.series.length)} series.`;
}

function chartTypeName(type: CanvasChartType): string {
  switch (type) {
    case "stacked-bar":
      return "stacked bar";
    case "grouped-bar":
      return "grouped bar";
    case "bar-line":
      return "bar and line";
    case "line":
    case "bar":
    case "area":
    case "scatter":
    case "distribution":
    case "pie":
    case "donut":
    case "funnel":
    case "radar":
    case "sankey":
    case "waterfall":
    case "bullet":
    case "slope":
      return type;
    default: {
      const exhaustive: never = type;
      return exhaustive;
    }
  }
}

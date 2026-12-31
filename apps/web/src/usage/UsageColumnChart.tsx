import { useRef } from "react";
import { usageChartTicks } from "@octant/domain/usage-history-presentation";
import { useElementWidth } from "../lib/useElementWidth";
import { dotBarPath, dotRows } from "../ui/dotBar";
import {
  USAGE_DATE_ROOM,
  USAGE_PLOT_HEIGHT,
  usageBarLeft,
  usageDatePlace,
  usagePlot,
} from "./usageChartPlot";
import { compactTokens } from "./usageHistoryPresentation";
import { UsageScale } from "./UsageScale";
import "../styles/usage.css";

export interface UsageColumnPart {
  readonly key: string;
  readonly value: number;
  /** What the part means, where it is not the ordinary reading. */
  readonly tone?: "quiet" | "danger" | "wait";
}

export interface UsageColumn {
  /** The start of the day, week or hour the column stands for. */
  readonly at: number;
  /** What it is made of, from the baseline up. */
  readonly parts: ReadonlyArray<UsageColumnPart>;
}

/** The room over the plot for the figure of its highest step. */
const TOP = 8;
const BASELINE = TOP + USAGE_PLOT_HEIGHT;
const MOST_DOTS_ACROSS = 27;
/** Up to this many columns each have their value and date under them. */
export const LABELLED_COLUMNS = 7;

/** How many days, weeks or hours a chart of these columns spans. */
export function usageColumnSlots(columns: ReadonlyArray<UsageColumn>, interval: number): number {
  const first = columns[0];
  const last = columns.at(-1);
  return first === undefined || last === undefined
    ? 0
    : Math.round((last.at - first.at) / interval) + 1;
}

export function usageColumnTotal(column: UsageColumn): number {
  return column.parts.reduce((sum, part) => sum + part.value, 0);
}

/**
 * Readings over time as columns of dots, over the table that gives the same
 * figures. Up to a week's worth is labelled column by column; past that the
 * axis names the ends and the middle, and whoever holds the chart says what the
 * pointer is at.
 */
export function UsageColumnChart(props: {
  readonly columns: ReadonlyArray<UsageColumn>;
  /** From one column's start to the next, in milliseconds. */
  readonly interval: number;
  /** What stands under a place that has no column. */
  readonly missing: string;
  readonly date: (at: number) => string;
  /** The column being read, by its start. */
  readonly read: number | undefined;
  readonly onRead: (at: number | undefined) => void;
}) {
  const { columns, interval, onRead } = props;
  const chart = useRef<HTMLDivElement>(null);
  const width = useElementWidth(chart) ?? 700;
  const first = columns[0];
  if (first === undefined) return null;
  const steps = usageChartTicks(Math.max(...columns.map(usageColumnTotal)));
  const top = steps.at(-1) ?? 1;
  // Columns stand by date, without a place kept for each one a long, sparse
  // history leaves out.
  const slot = (at: number) => Math.round((at - first.at) / interval);
  const count = usageColumnSlots(columns, interval);
  const plot = usagePlot(width, count, MOST_DOTS_ACROSS);
  const dense = count > LABELLED_COLUMNS || plot.band < USAGE_DATE_ROOM;
  const dated = dense
    ? [...new Set([0, Math.floor(count / 2), count - 1])]
    : Array.from({ length: count }, (_, index) => index);
  const bySlot = new Map(columns.map((column) => [slot(column.at), column]));
  const read = columns.find((column) => column.at === props.read);

  return (
    <div
      ref={chart}
      aria-hidden="true"
      className="usage-activity-chart"
      onPointerLeave={() => onRead(undefined)}
    >
      <svg
        className="usage-activity-chart__plot"
        height={BASELINE + (dense ? 28 : 46)}
        width={width}
      >
        <UsageScale baseline={BASELINE} figure={compactTokens} plot={plot} steps={steps} />
        {columns.map((column) => {
          const left = usageBarLeft(plot, slot(column.at));
          let sum = 0;
          let foot = 0;
          return (
            <g
              className="usage-activity-chart__bar"
              data-quiet={(read !== undefined && column !== read) || undefined}
              key={column.at}
            >
              {/* A reported zero is a reading, so it stands as a line; a day
                  nobody reported has nothing. */}
              {usageColumnTotal(column) === 0 ? (
                <rect
                  className="usage-activity-chart__zero"
                  height={2}
                  width={plot.bar}
                  x={left}
                  y={BASELINE - 2}
                />
              ) : (
                column.parts.map((part) => {
                  if (part.value === 0) return null;
                  sum += part.value;
                  // A part that was counted has a row, however small it is.
                  const rows = Math.max(1, dotRows(sum / top, plot.rows) - foot);
                  const from = foot;
                  foot += rows;
                  return (
                    <path
                      d={dotBarPath(plot.grid, rows, plot.columns)}
                      data-tone={part.tone}
                      key={part.key}
                      transform={`translate(${String(left)} ${String(BASELINE - from * plot.grid.pitch)})`}
                    />
                  );
                })
              )}
            </g>
          );
        })}
        {/* A column's place is as tall as the plot, so a low one is as easy to point at. */}
        {columns.map((column) => (
          <rect
            className="usage-activity-chart__day"
            height={USAGE_PLOT_HEIGHT}
            key={column.at}
            onPointerEnter={() => onRead(column.at)}
            width={plot.band}
            x={plot.start + slot(column.at) * plot.band}
            y={TOP}
          />
        ))}
        {dated.map((index) => {
          const column = bySlot.get(index);
          const place = usageDatePlace(plot, index, count - 1);
          return (
            <g key={index}>
              {dense ? null : (
                <text
                  className="usage-activity-chart__value"
                  data-missing={column === undefined || undefined}
                  y={BASELINE + 24}
                  {...place}
                >
                  {column === undefined ? props.missing : compactTokens(usageColumnTotal(column))}
                </text>
              )}
              <text y={BASELINE + (dense ? 24 : 42)} {...place}>
                {props.date(first.at + index * interval)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

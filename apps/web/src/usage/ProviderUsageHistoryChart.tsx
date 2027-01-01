import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { LocalUsageHistoryDay, LocalUsageHistoryResponse } from "@octant/contracts";
import { useSettingsDisplay } from "../privacy/displayMask";
import {
  axisValue,
  historyProviderName,
  historySeries,
  historySeriesHue,
  HISTORY_SERIES_ORDER,
  dollars,
  formatDay,
  type HistoryMetric,
  type HistoryCostBasis,
  type HistorySeries,
} from "./usageHistoryPresentation";
import {
  usageCalendarDays as calendarDays,
  usageChartTicks as roundTicks,
} from "@octant/domain/usage-history-presentation";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { DOT_GRID, DOT_OPEN_END_ROWS, dotBarPath, dotOpenEndPath } from "../ui/dotBar";
import { USAGE_PLOT_HEIGHT, usageBarLeft, usageDatePlace, usagePlot } from "./usageChartPlot";
import { UsageScale } from "./UsageScale";

const BASELINE = 204;
const PLOT_TOP = BASELINE - USAGE_PLOT_HEIGHT;
const MAX_COLUMNS = 9;
const OPEN_WORDS = "Some costs unknown";

/** A part's own hue, for the stylesheet to draw as the theme's style asks. */
function seriesStyle(part: HistorySeries): CSSProperties {
  return { "--usage-series-hue": historySeriesHue(part) } as CSSProperties;
}

/** What names a part of the chart, in the colour and the texture it is drawn in. */
export function HistorySwatch(props: { readonly part: HistorySeries }) {
  return (
    <span
      className="provider-history__swatch dot-mark"
      data-series={props.part}
      style={seriesStyle(props.part)}
      aria-hidden="true"
    />
  );
}

/**
 * What stands for a cost the chosen source has no figure for. One that the
 * other source has is not unknown, so it says which kind it is.
 */
function missingCost(cost: LocalUsageHistoryDay["cost"], basis: HistoryCostBasis): string {
  const estimate = basis === "apiEstimateUsd";
  return (estimate ? cost.providerRecordedUsd : cost.apiEstimateUsd) === undefined
    ? "Unavailable"
    : estimate
      ? "Recorded cost only"
      : "Estimate only";
}

/** The day table carries the same readings for people who cannot use the chart. */
export function ProviderUsageHistoryChart(props: {
  readonly data: LocalUsageHistoryResponse | undefined;
  readonly metric: HistoryMetric;
  readonly basis: HistoryCostBasis;
  readonly loading: boolean;
}) {
  const display = useSettingsDisplay();
  // useId yields characters a url(#…) reference cannot carry.
  const checkId = `usage-check-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const chart = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(700);
  /** The day being read, by pointer or keyboard. */
  const [reading, setReading] = useState<string>();
  /** The day that holds the plot's one tab stop once the keys have moved it. */
  const [stop, setStop] = useState<string>();
  useEffect(() => {
    const element = chart.current;
    if (element === null) return;
    const measure = () => {
      const next = element.getBoundingClientRect().width;
      if (next > 0) setWidth(next);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // Omit the whole plot, including point positions, ticks and the hidden day table.
  if (display.enabled && props.metric === "cost") {
    return (
      <figure ref={chart} className="provider-history__chart">
        <figcaption className="sr-only">Daily cost</figcaption>
        <div className="provider-history__chart-empty">Costs hidden</div>
      </figure>
    );
  }
  const rows = props.data?.days ?? [];
  const days = props.data === undefined ? [] : calendarDays(props.data);
  const reported = new Set(rows.map((row) => row.day));
  const firstReport = days.find((day) => reported.has(day));
  const lastReport = days.findLast((day) => reported.has(day));
  const valueOf = (row: LocalUsageHistoryDay) =>
    props.metric === "tokens" ? row.totals.totalTokens : row.cost[props.basis];
  const series = (props.data?.providers ?? []).map((provider) => {
    const own = new Map(
      rows.filter((row) => row.providerKey === provider.key).map((row) => [row.day, row]),
    );
    return {
      key: provider.key,
      name: display.label(historyProviderName(provider.key, provider.label)),
      part: historySeries(provider.key),
      // No record and a record with no figure both leave a gap. Only the latter
      // has a report for this provider when the person inspects the day.
      reports: days.map((day) => own.get(day)),
    };
  });
  const known = series.some((row) =>
    row.reports.some((report) => report !== undefined && valueOf(report) !== undefined),
  );
  /** Each day's bar from the baseline up; undefined where nobody reported. */
  const bars = days.map((_day, index) => {
    const reports = series.flatMap(({ part, reports }) => {
      const report = reports[index];
      return report === undefined
        ? []
        : [{ part, value: valueOf(report), unpriced: report.cost.unpricedRecordCount }];
    });
    return reports.length === 0
      ? undefined
      : {
          parts: HISTORY_SERIES_ORDER.map((part) => ({
            part,
            value: reports.reduce(
              (sum, each) => (each.part === part ? sum + (each.value ?? 0) : sum),
              0,
            ),
          })).filter(({ value }) => value > 0),
          // A request without a price leaves the day's sum short, also where its
          // provider has a figure for the others.
          open: props.metric === "cost" && reports.some(({ unpriced }) => unpriced > 0),
          zero: reports.every(({ value }) => value === 0),
        };
  });
  const others = series.filter((row) => row.part === "other");
  const hasGap = days.length > reported.size;
  const hasOpenDay = bars.some((day) => day?.open === true);
  const ticks = roundTicks(
    Math.max(
      0,
      ...bars.map((day) => (day?.parts ?? []).reduce((sum, { value }) => sum + value, 0)),
    ),
  );
  const top = ticks[ticks.length - 1] ?? 1;
  const gaps = missingRuns(days, reported);
  const plot = usagePlot(width, days.length, MAX_COLUMNS);
  const { band, bar, columns, grid, start: plotStart } = plot;
  const lastDay = days.length - 1;
  /** The days whose date is written under the plot. */
  const dated = [
    0,
    ...(days.length < 5 || plot.end < 220 ? [] : [Math.floor(lastDay / 2)]),
    lastDay,
  ];
  const label = (value: number) =>
    props.metric === "tokens" ? `${value.toLocaleString("en")} tokens` : dollars(value);
  const readings = (index: number) =>
    !reported.has(days[index] ?? "")
      ? "No report"
      : [
          ...series.map((row) => {
            const report = row.reports[index];
            const value = report === undefined ? undefined : valueOf(report);
            return `${row.name} ${report === undefined ? "No report" : value === undefined ? missingCost(report.cost, props.basis) : label(value)}`;
          }),
          ...(bars[index]?.open === true ? [OPEN_WORDS] : []),
        ].join(" · ");
  const readIndex = reading === undefined ? -1 : days.indexOf(reading);
  const stopDay = stop !== undefined && days.includes(stop) ? stop : lastReport;
  const moveTo = (event: KeyboardEvent<SVGRectElement>, index: number) => {
    if (event.key === "Escape") {
      if (reading === undefined) return;
      // Escape also leaves Settings and Usage; the first press closes the readout.
      event.stopPropagation();
      setReading(undefined);
      return;
    }
    const next =
      event.key === "ArrowLeft"
        ? index - 1
        : event.key === "ArrowRight"
          ? index + 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? days.length - 1
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    event.currentTarget.parentElement
      ?.querySelectorAll<SVGRectElement>("rect")
      [Math.max(0, Math.min(days.length - 1, next))]?.focus();
  };
  return (
    <figure ref={chart} className="provider-history__chart">
      {/* The section over the chart names it for sight. */}
      <figcaption data-quiet={readIndex >= 0 || undefined}>
        <span className="sr-only">
          {props.metric === "tokens" ? "Daily processed tokens" : "Daily cost"}
        </span>
        {firstReport === undefined || lastReport === undefined ? null : (
          <span>
            {reported.size === 1
              ? `1 day reported · ${formatDay(firstReport)}`
              : `${reported.size} days reported · ${formatDay(firstReport)} – ${formatDay(lastReport)}`}
          </span>
        )}
      </figcaption>
      {!known ? (
        <div className="provider-history__chart-empty">
          {props.data === undefined
            ? props.loading
              ? "Loading activity…"
              : "History unavailable"
            : props.metric === "cost"
              ? "No priced activity in this period"
              : "No recorded activity in this period"}
        </div>
      ) : (
        <>
          {/* Each day's mark names its own readings, so this line is for sight. It
              stands in the caption's place while a day is read. */}
          <p className="provider-history__readout" aria-hidden="true">
            {readIndex < 0 ? null : `${formatDay(days[readIndex] ?? "")} · ${readings(readIndex)}`}
          </p>
          <svg
            viewBox={`0 0 ${width} 240`}
            role="group"
            aria-label={`${props.metric === "tokens" ? "Token usage" : "Cost"} by provider and day. Arrow keys move between days.`}
          >
            <defs>
              {HISTORY_SERIES_ORDER.filter((part) => series.some((row) => row.part === part)).map(
                (part) => (
                  <pattern
                    key={part}
                    id={`${checkId}-${part}`}
                    className="provider-history__check"
                    data-series={part}
                    style={seriesStyle(part)}
                    patternUnits="userSpaceOnUse"
                    width={2 * grid.pitch}
                    height={2 * grid.pitch}
                  >
                    <path
                      d={`M0 ${grid.pitch}h${grid.square}v${grid.square}h-${grid.square}zM${grid.pitch} 0h${grid.square}v${grid.square}h-${grid.square}z`}
                    />
                  </pattern>
                ),
              )}
            </defs>
            <UsageScale
              plot={plot}
              baseline={BASELINE}
              steps={ticks}
              figure={(step) => axisValue(step, props.metric)}
            />
            {/* A gap is a dotted stretch of the baseline: filled to the plot's
                height it was the heaviest shape in the chart. */}
            {gaps.map((gap) => (
              <line
                key={gap.from}
                aria-hidden="true"
                className="provider-history__gap"
                x1={plotStart + gap.from * band}
                x2={plotStart + (gap.to + 1) * band}
                y1={BASELINE + 0.5}
                y2={BASELINE + 0.5}
              />
            ))}
            {readIndex < 0 ? null : (
              <rect
                className="provider-history__reading"
                x={plotStart + readIndex * band}
                y={PLOT_TOP}
                width={band}
                height={USAGE_PLOT_HEIGHT}
              />
            )}
            {bars.map((day, index) => {
              if (day === undefined) return null;
              const left = usageBarLeft(plot, index);
              const segments = stackSegments(day.parts, top, plot.rows);
              const summit = segments[segments.length - 1];
              const at = (row: number) => `translate(${left} ${BASELINE - row * grid.pitch})`;
              return (
                <g
                  key={days[index]}
                  className="provider-history__bar"
                  data-quiet={(readIndex >= 0 && readIndex !== index) || undefined}
                  aria-hidden="true"
                >
                  {segments.map((segment) => (
                    <path
                      key={segment.part}
                      className="provider-history__segment"
                      data-series={segment.part}
                      data-rows={`${segment.foot}+${segment.rows}`}
                      style={
                        {
                          ...seriesStyle(segment.part),
                          "--usage-series-check": `url(#${checkId}-${segment.part})`,
                        } as CSSProperties
                      }
                      d={dotBarPath(grid, segment.rows, columns)}
                      transform={at(segment.foot)}
                    />
                  ))}
                  {day.zero && !day.open ? (
                    <rect
                      className="provider-history__zero"
                      x={left}
                      y={BASELINE - 2}
                      width={bar}
                      height={2}
                    />
                  ) : null}
                  {day.open ? (
                    <path
                      className="provider-history__open-end"
                      d={dotOpenEndPath(grid, columns)}
                      transform={at(summit === undefined ? 0 : summit.foot + summit.rows)}
                    />
                  ) : null}
                </g>
              );
            })}
            <g onPointerLeave={() => setReading(undefined)}>
              {days.map((day, index) => (
                <rect
                  key={day}
                  className="provider-history__day"
                  data-missing={!reported.has(day)}
                  role="img"
                  aria-label={`${formatDay(day)}: ${readings(index)}`}
                  tabIndex={day === stopDay ? 0 : -1}
                  x={plotStart + index * band}
                  y={PLOT_TOP}
                  width={band}
                  height={USAGE_PLOT_HEIGHT}
                  onPointerEnter={() => setReading(day)}
                  onFocus={() => {
                    setStop(day);
                    setReading(day);
                  }}
                  onBlur={() => setReading(undefined)}
                  onKeyDown={(event) => moveTo(event, index)}
                />
              ))}
            </g>
            {[...new Set(dated)].map((index) => (
              <text key={index} y={232} {...usageDatePlace(plot, index, lastDay)}>
                {formatDay(days[index] ?? "")}
              </text>
            ))}
          </svg>
          {hasGap || hasOpenDay || others.length > 1 ? (
            <p className="provider-history__legend">
              {hasGap ? <span className="provider-history__missing">No report</span> : null}
              {hasOpenDay ? (
                <span className="provider-history__open">
                  <svg
                    width={4 * DOT_GRID.pitch - 1}
                    height={DOT_OPEN_END_ROWS * DOT_GRID.pitch - 1}
                    aria-hidden="true"
                  >
                    <path
                      className="provider-history__open-end"
                      d={dotOpenEndPath(DOT_GRID, 4)}
                      transform={`translate(0 ${DOT_OPEN_END_ROWS * DOT_GRID.pitch})`}
                    />
                  </svg>
                  {OPEN_WORDS}
                </span>
              ) : null}
              {others.length < 2 ? null : (
                <span>
                  <HistorySwatch part="other" /> Other: {others.map((row) => row.name).join(", ")}
                </span>
              )}
            </p>
          ) : null}
        </>
      )}
      {props.data === undefined || props.data.days.length === 0 ? null : (
        <OctantCollapsible className="provider-history__chart-data" summary="View chart data">
          <div
            className="provider-history__chart-table"
            tabIndex={0}
            role="region"
            aria-label="Chart readings"
          >
            <table aria-label="Daily provider usage">
              <thead>
                <tr>
                  <th scope="col">Day</th>
                  <th scope="col">Provider</th>
                  <th scope="col">Tokens</th>
                  {display.enabled ? null : <th scope="col">Cost (USD)</th>}
                </tr>
              </thead>
              <tbody>
                {props.data.days.map((row) => {
                  const cost = display.enabled ? undefined : row.cost[props.basis];
                  return (
                    <tr key={`${row.day}/${row.providerKey}`}>
                      <th scope="row">{formatDay(row.day)}</th>
                      <td>
                        {series.find((provider) => provider.key === row.providerKey)?.name ??
                          display.label(historyProviderName(row.providerKey))}
                      </td>
                      <td>{row.totals.totalTokens.toLocaleString("en")}</td>
                      {display.enabled ? null : (
                        <td>
                          {cost === undefined ? missingCost(row.cost, props.basis) : dollars(cost)}
                          {row.cost.unpricedRecordCount > 0 && row.cost.pricedRecordCount > 0 ? (
                            <small>{OPEN_WORDS}</small>
                          ) : null}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </OctantCollapsible>
      )}
    </figure>
  );
}

/** Each unbroken stretch of days with no report, as first and last index. */
function missingRuns(
  days: ReadonlyArray<string>,
  reported: ReadonlySet<string>,
): ReadonlyArray<{ readonly from: number; readonly to: number }> {
  const runs: Array<{ from: number; to: number }> = [];
  days.forEach((day, index) => {
    if (reported.has(day)) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.to === index - 1) last.to = index;
    else runs.push({ from: index, to: index });
  });
  return runs;
}

/**
 * The rows of dots each part of a day's bar has, from the baseline up. The day's
 * sum decides where a part ends, so the bar is as tall as its day.
 */
function stackSegments(
  parts: ReadonlyArray<{ readonly part: HistorySeries; readonly value: number }>,
  top: number,
  plotRows: number,
): ReadonlyArray<{ readonly part: HistorySeries; readonly foot: number; readonly rows: number }> {
  let sum = 0;
  let foot = 0;
  return parts.map(({ part, value }) => {
    sum += value;
    // A part that was reported has a row, however small it is.
    const rows = Math.max(1, Math.round((sum / top) * plotRows) - foot);
    const segment = { part, foot, rows };
    foot += rows;
    return segment;
  });
}

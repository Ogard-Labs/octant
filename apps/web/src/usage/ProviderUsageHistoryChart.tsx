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

const PLOT_START = 64;
const PLOT_TOP = 36;
const BASELINE = 204;
const MAX_BAR = 34;
/** The page's ground between two parts of a day's bar. */
const BAR_GAP = 2;
/** How far the open end of a bar reaches over what is known of the day. */
const OPEN_END = 9;
const OPEN_WORDS = "Some costs unknown";
const barRound = (width: number) => Math.min(4, width / 4);

/** A part's own hue, for the stylesheet to draw as the theme's style asks. */
function seriesStyle(part: HistorySeries): CSSProperties {
  return { "--usage-series-hue": historySeriesHue(part) } as CSSProperties;
}

/** The dot that names a part of the chart, in the colour and the texture it is drawn in. */
export function HistorySwatch(props: { readonly part: HistorySeries }) {
  return (
    <span
      className="provider-history__swatch"
      data-series={props.part}
      style={seriesStyle(props.part)}
      aria-hidden="true"
    />
  );
}

/**
 * The end of a bar whose day has a cost nobody can give: the dashed outline of
 * one more part, with no bottom edge. It says there is more, not how much.
 */
function OpenEnd(props: {
  readonly left: number;
  readonly bottom: number;
  readonly width: number;
}) {
  const { left, bottom, width } = props;
  const round = Math.max(0, barRound(width) - 0.5);
  const side = OPEN_END - 0.5 - round;
  const across = width - 1 - 2 * round;
  const length = 2 * side + across + Math.PI * round;
  return (
    <path
      className="provider-history__open-end"
      d={`M${left + 0.5} ${bottom}v${-side}a${round} ${round} 0 0 1 ${round} ${-round}h${across}a${round} ${round} 0 0 1 ${round} ${round}v${side}`}
      // An odd number of pieces, so the dashes start and end alike on both sides.
      pathLength={2 * Math.round(length / 5) + 1}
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
  const hatchId = `usage-hatch-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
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
        <figcaption>Daily cost</figcaption>
        <div className="provider-history__chart-empty">Costs hidden</div>
      </figure>
    );
  }
  const plotEnd = Math.max(PLOT_START + 1, width - 36);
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
  const band = (plotEnd - PLOT_START) / Math.max(days.length, 1);
  // Whole pixels, so a narrow bar and the ground beside it stay sharp.
  const bar = Math.max(1, Math.round(Math.min(MAX_BAR, band * 0.7)));
  const x = (index: number) => PLOT_START + (index + 0.5) * band;
  const y = (value: number) => BASELINE - (value / top) * (BASELINE - PLOT_TOP);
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
      <figcaption>
        {props.metric === "tokens" ? "Daily processed tokens" : "Daily cost"}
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
              is empty until a day is read, and keeps its height. */}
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
                    id={`${hatchId}-${part}`}
                    className="provider-history__hatch"
                    data-series={part}
                    style={seriesStyle(part)}
                    patternUnits="userSpaceOnUse"
                    width={4}
                    height={4}
                  >
                    <path d="M-1 1l2-2M0 4l4-4M3 5l2-2" />
                  </pattern>
                ),
              )}
            </defs>
            {ticks.map((tick) => (
              <g key={tick}>
                <line
                  className="provider-history__grid-line"
                  x1={PLOT_START}
                  x2={plotEnd}
                  y1={y(tick)}
                  y2={y(tick)}
                />
                <text
                  className="provider-history__tick"
                  x={PLOT_START - 10}
                  y={y(tick) + 4}
                  textAnchor="end"
                >
                  {axisValue(tick, props.metric)}
                </text>
              </g>
            ))}
            {/* A gap is a dotted stretch of the baseline: filled to the plot's
                height it was the heaviest shape in the chart. */}
            {gaps.map((gap) => (
              <line
                key={gap.from}
                aria-hidden="true"
                className="provider-history__gap"
                x1={PLOT_START + gap.from * band}
                x2={PLOT_START + (gap.to + 1) * band}
                y1={BASELINE}
                y2={BASELINE}
              />
            ))}
            {readIndex < 0 ? null : (
              <rect
                className="provider-history__reading"
                x={PLOT_START + readIndex * band}
                y={PLOT_TOP}
                width={band}
                height={BASELINE - PLOT_TOP}
              />
            )}
            {bars.map((day, index) => {
              if (day === undefined) return null;
              const left = Math.round(x(index) - bar / 2);
              const segments = stackSegments(day.parts, top);
              const summit = segments[segments.length - 1]?.y;
              return (
                <g
                  key={days[index]}
                  className="provider-history__bar"
                  data-quiet={(readIndex >= 0 && readIndex !== index) || undefined}
                  aria-hidden="true"
                >
                  <g
                    className="provider-history__parts"
                    style={
                      { "--usage-bar-round": `${day.open ? 0 : barRound(bar)}px` } as CSSProperties
                    }
                  >
                    {segments.map((segment) => (
                      <rect
                        key={segment.part}
                        className="provider-history__segment"
                        data-series={segment.part}
                        style={
                          {
                            ...seriesStyle(segment.part),
                            "--usage-series-hatch": `url(#${hatchId}-${segment.part})`,
                          } as CSSProperties
                        }
                        x={left}
                        y={segment.y}
                        width={bar}
                        height={segment.height}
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
                  </g>
                  {day.open ? (
                    <OpenEnd
                      left={left}
                      bottom={summit === undefined ? BASELINE : summit - BAR_GAP}
                      width={bar}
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
                  x={PLOT_START + index * band}
                  y={PLOT_TOP}
                  width={band}
                  height={BASELINE - PLOT_TOP}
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
            {days.length === 0 ? null : (
              <text x={x(0)} y={232} textAnchor="middle">
                {formatDay(days[0] ?? "")}
              </text>
            )}
            {days.length < 5 || plotEnd - PLOT_START < 220 ? null : (
              <text x={x(Math.floor((days.length - 1) / 2))} y={232} textAnchor="middle">
                {formatDay(days[Math.floor((days.length - 1) / 2)] ?? "")}
              </text>
            )}
            {days.length < 2 ? null : (
              <text x={x(days.length - 1)} y={232} textAnchor="middle">
                {formatDay(days[days.length - 1] ?? "")}
              </text>
            )}
          </svg>
          {hasGap || hasOpenDay || others.length > 1 ? (
            <p className="provider-history__legend">
              {hasGap ? <span className="provider-history__missing">No report</span> : null}
              {hasOpenDay ? (
                <span className="provider-history__open">
                  <svg width={12} height={OPEN_END} aria-hidden="true">
                    <OpenEnd left={0} bottom={OPEN_END} width={12} />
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
 * Where each part of a day's bar stands, from the baseline up. The ground
 * between two parts is cut from the upper one, or from the one under it when
 * the upper is too thin to give it, so the bar keeps its own height.
 */
function stackSegments(
  parts: ReadonlyArray<{ readonly part: HistorySeries; readonly value: number }>,
  top: number,
): ReadonlyArray<{ readonly part: HistorySeries; readonly y: number; readonly height: number }> {
  const segments: Array<{ part: HistorySeries; y: number; height: number }> = [];
  let sum = 0;
  let below = BASELINE;
  for (const { part, value } of parts) {
    sum += value;
    // A part that was reported is never thinner than a line.
    const y = Math.min(below - 1, Math.round(BASELINE - (sum / top) * (BASELINE - PLOT_TOP)));
    const segment = { part, y, height: below - y };
    const under = segments[segments.length - 1];
    if (under !== undefined) {
      if (segment.height > BAR_GAP) segment.height -= BAR_GAP;
      else if (under.height > BAR_GAP) {
        under.y += BAR_GAP;
        under.height -= BAR_GAP;
      }
    }
    segments.push(segment);
    below = y;
  }
  return segments;
}

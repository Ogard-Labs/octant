import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { LocalUsageHistoryResponse } from "@octant/contracts";
import { useSettingsDisplay } from "../privacy/displayMask";
import {
  axisValue,
  historyProviderColor,
  historyProviderName,
  dollars,
  formatDay,
  type HistoryMetric,
  type HistoryCostBasis,
} from "./usageHistoryPresentation";
import {
  usageCalendarDays as calendarDays,
  usageChartTicks as roundTicks,
} from "@octant/domain/usage-history-presentation";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";

const PLOT_START = 64;
const PLOT_TOP = 36;
const BASELINE = 204;

/** The day table carries the same readings for people who cannot use the chart. */
export function ProviderUsageHistoryChart(props: {
  readonly data: LocalUsageHistoryResponse | undefined;
  readonly metric: HistoryMetric;
  readonly basis: HistoryCostBasis;
  readonly loading: boolean;
}) {
  const display = useSettingsDisplay();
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
  const valueOf = (row: (typeof rows)[number]) =>
    props.metric === "tokens" ? row.totals.totalTokens : row.cost[props.basis];
  const series = (props.data?.providers ?? []).map((provider, index) => {
    const own = new Map(
      rows.filter((row) => row.providerKey === provider.key).map((row) => [row.day, row]),
    );
    return {
      key: provider.key,
      name: display.label(historyProviderName(provider.key, provider.label)),
      index,
      // No record and a record with no price both leave a gap. Only the latter
      // has a report for this provider when the person inspects the day.
      values: days.map((day) => {
        const row = own.get(day);
        return row === undefined ? null : valueOf(row);
      }),
    };
  });
  const known = series.flatMap((row) => row.values.filter((value) => typeof value === "number"));
  const ticks = roundTicks(Math.max(0, ...known));
  const top = ticks[ticks.length - 1] ?? 1;
  const gaps = missingRuns(days, reported);
  const band = (plotEnd - PLOT_START) / Math.max(days.length, 1);
  const pointSize = Math.min(8, Math.max(2, band * 0.85));
  const x = (index: number) => PLOT_START + (index + 0.5) * band;
  const y = (value: number) => BASELINE - (value / top) * (BASELINE - PLOT_TOP);
  const label = (value: number) =>
    props.metric === "tokens" ? `${value.toLocaleString("en")} tokens` : dollars(value);
  const readings = (index: number) =>
    !reported.has(days[index] ?? "")
      ? "No report"
      : series
          .map((row) => {
            const value = row.values[index];
            return `${row.name} ${value === null ? "No report" : value === undefined ? "Unavailable" : label(value)}`;
          })
          .join(" · ");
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
        {known.length > 0 && days.length > reported.size ? (
          <span className="provider-history__missing">No report</span>
        ) : null}
      </figcaption>
      {known.length === 0 ? (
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
          {/* Each day's mark names its own readings, so this line is for sight. */}
          <p className="provider-history__readout" aria-hidden="true">
            {readIndex < 0
              ? "Point at a day, or use the arrow keys, for its readings"
              : `${formatDay(days[readIndex] ?? "")} · ${readings(readIndex)}`}
          </p>
          <svg
            viewBox={`0 0 ${width} 240`}
            role="group"
            aria-label={`${props.metric === "tokens" ? "Token usage" : "Cost"} by provider and day. Arrow keys move between days.`}
          >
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
            {series.map((row) => (
              <g
                key={row.key}
                className="provider-history__series"
                data-series={row.index % 6}
                style={seriesStyle(row.key)}
                aria-hidden="true"
              >
                {row.values.map((value, index) =>
                  typeof value === "number" ? (
                    <rect
                      key={days[index]}
                      className="provider-history__point"
                      x={x(index) - pointSize / 2}
                      y={y(value) - pointSize / 2}
                      width={pointSize}
                      height={pointSize}
                    />
                  ) : null,
                )}
              </g>
            ))}
            {readIndex < 0 ? null : (
              <line
                className="provider-history__guide"
                x1={x(readIndex)}
                x2={x(readIndex)}
                y1={PLOT_TOP}
                y2={BASELINE}
              />
            )}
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
                        <td>{cost === undefined ? "Unavailable" : dollars(cost)}</td>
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

function seriesStyle(providerKey: string): CSSProperties | undefined {
  const color = historyProviderColor(providerKey);
  return color === undefined ? undefined : ({ "--usage-provider-color": color } as CSSProperties);
}

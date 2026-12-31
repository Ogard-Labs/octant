import type { TurnDiagnosticsReport } from "@octant/contracts";
import type { CanvasBarListBlock, CanvasMetricBlock } from "@octant/contracts/canvas";
import { useState } from "react";
import { MetricDelta } from "../canvas/blocks/DataBlocks";
import { formatCanvasValue } from "../canvas/canvasRuntime";
import { useSettingsDisplay } from "../privacy/displayMask";
import { SurfaceSection } from "../surface/SurfaceHeader";
import { SettingsFold } from "../settings/primitives";
import { DotColumns } from "../ui/DotColumns";
import { DotMeter } from "../ui/DotMeter";
import { diagnosticsDashboard, type DiagnosticsTrendPoint } from "./diagnosticsDashboard";
import { UsageColumnChart } from "./UsageColumnChart";
import { UsageFigure, UsageFigures } from "./UsageFigures";
import { formatDay } from "./usageHistoryPresentation";
import { UsageTrendStrip } from "./UsageTrendStrip";

/** The small trend beside a figure: a glance at its shape. The chart's table has the readings. */
const TREND_ROWS = 5;
const TREND_WIDTH = 119;

/** How far a figure moved since the span before, and which span that is. */
function MetricChange({ block }: { readonly block: CanvasMetricBlock }) {
  if (block.delta === undefined) return null;
  return block.delta === 0 ? (
    <span className="oct-meta">No change {block.caption}</span>
  ) : (
    <span className="oct-meta diagnostics-dashboard__change">
      <MetricDelta delta={block.delta} direction={block.goodDirection} format={block.format} />{" "}
      {block.caption}
    </span>
  );
}

/**
 * The top of Turn health: the headline figures with their change since the
 * span before, how turns ended over time, how fast they went, the models beside
 * each other and what fails most. Every chart stands over or beside its words.
 */
export function DiagnosticsDashboardView(props: {
  readonly report: TurnDiagnosticsReport;
  readonly previous: TurnDiagnosticsReport | undefined;
  readonly previousLabel: string | undefined;
}) {
  const display = useSettingsDisplay();
  const dashboard = diagnosticsDashboard(
    props.report,
    props.previous,
    props.previousLabel,
    display,
  );
  return (
    <>
      <div>
        <UsageFigures label="Headline figures">
          {dashboard.headline.map((block) => (
            <UsageFigure
              key={block.blockId}
              label={block.label}
              value={
                <>
                  {formatCanvasValue(block.value, block.format)}
                  {block.unit === undefined ? null : (
                    <span className="usage-figure__unit">{block.unit}</span>
                  )}
                </>
              }
            >
              <MetricChange block={block} />
            </UsageFigure>
          ))}
        </UsageFigures>
        <SettingsFold className="turn-diagnostics__fold" title="More turn metrics">
          <ul className="diagnostics-dashboard__more">
            {dashboard.more.map((block) => (
              <li key={block.blockId}>
                <span className="oct-row-label">{block.label}</span>
                {block.sparkline === undefined ? null : (
                  <DotColumns
                    className="diagnostics-dashboard__trend"
                    max={Math.max(...block.sparkline, Number.MIN_VALUE)}
                    rows={TREND_ROWS}
                    values={block.sparkline}
                    width={TREND_WIDTH}
                  />
                )}
                <span className="diagnostics-dashboard__value">
                  {formatCanvasValue(block.value, block.format)}
                  {block.unit === undefined ? null : ` ${block.unit}`}
                </span>
                <MetricChange block={block} />
              </li>
            ))}
          </ul>
        </SettingsFold>
      </div>

      <TurnsOverTime report={props.report} trend={dashboard.trend} />

      {dashboard.firstTokenByModel === undefined && dashboard.speedByModel === undefined ? null : (
        <SurfaceSection label="Model comparison">
          <div className="diagnostics-dashboard__pair">
            <RankedList
              block={dashboard.firstTokenByModel}
              label="Seconds to the first token, by model"
              name="First token"
            />
            <RankedList
              block={dashboard.speedByModel}
              label="Tokens per second, by model"
              name="Speed"
            />
          </div>
        </SurfaceSection>
      )}

      {dashboard.failureCauses === undefined && dashboard.toolFailures === undefined ? null : (
        <SurfaceSection label="What fails most">
          <div className="diagnostics-dashboard__pair">
            <RankedList
              block={dashboard.failureCauses}
              label="Failed turns by cause"
              name="Failed turns"
            />
            <RankedList
              block={dashboard.toolFailures}
              label="Share of tool calls that failed"
              name="Failed tool calls"
            />
          </div>
        </SurfaceSection>
      )}
    </>
  );
}

const PART_WORDS: Readonly<Record<string, string>> = {
  finished: "finished",
  stopped: "stopped",
  failed: "failed",
  waiting: "still waiting",
};

/** How the range's turns ended day by day, then what one figure at a time did. */
function TurnsOverTime(props: {
  readonly report: TurnDiagnosticsReport;
  readonly trend: ReadonlyArray<DiagnosticsTrendPoint>;
}) {
  const { report, trend } = props;
  const [readAt, setReadAt] = useState<number>();
  if (trend.length === 0) return null;
  const hourly = report.bucket === "hour";
  const span = hourly ? "hour" : "day";
  // Two days a year apart would read alike, so a range over a new year says the year.
  const spansYears =
    new Date(trend[0]?.at ?? 0).getUTCFullYear() !==
    new Date(trend.at(-1)?.at ?? 0).getUTCFullYear();
  const date = (at: number) => {
    const iso = new Date(at).toISOString();
    const day = iso.slice(0, 10);
    return `${formatDay(day)}${spansYears ? ` ${day.slice(0, 4)}` : ""}${hourly ? ` ${iso.slice(11, 13)}h` : ""}`;
  };
  const read = trend.find((point) => point.at === readAt);
  const parts = (trend[0]?.parts ?? []).filter(({ key }) =>
    trend.some((point) => point.parts.some((part) => part.key === key && part.value > 0)),
  );
  const strip = (value: (point: DiagnosticsTrendPoint) => number | undefined) =>
    trend.flatMap((point) => {
      const reading = value(point);
      return reading === undefined ? [] : [{ when: date(point.at), value: reading }];
    });
  const firstToken = strip((point) => point.firstTokenSeconds);
  const speed = strip((point) => point.tokensPerSecond);
  const troubled = strip((point) => point.troubledShare);
  return (
    <>
      <SurfaceSection
        actions={
          // The legend, or what the pointer is at in its place, so reading the
          // chart moves nothing.
          read !== undefined ? (
            <span aria-hidden="true" className="oct-meta">
              {[
                date(read.at),
                ...read.parts
                  .filter(({ value }) => value > 0)
                  .map(
                    ({ key, value }) => `${value.toLocaleString("en")} ${PART_WORDS[key] ?? ""}`,
                  ),
              ].join(" · ")}
            </span>
          ) : (
            <ul className="oct-meta diagnostics-dashboard__legend">
              {parts.map(({ key, tone }) => (
                <li key={key}>
                  <span aria-hidden="true" className="dot-mark" data-tone={tone} />
                  {PART_WORDS[key]}
                </li>
              ))}
            </ul>
          )
        }
        label={hourly ? "Turns an hour" : "Turns a day"}
      >
        <UsageColumnChart
          columns={trend}
          date={date}
          interval={hourly ? 3_600_000 : 86_400_000}
          missing="No turns"
          onRead={setReadAt}
          read={readAt}
        />
      </SurfaceSection>
      <SurfaceSection label={hourly ? "Hour by hour" : "Day by day"}>
        <div className="usage-strips">
          {firstToken.length === 0 ? null : (
            <UsageTrendStrip
              label="First token, typical"
              readings={firstToken}
              words={(value) => `${value.toFixed(value < 10 ? 2 : 1)} s`}
            />
          )}
          {speed.length === 0 ? null : (
            <UsageTrendStrip
              label="Speed, typical"
              readings={speed}
              words={(value) => `${value.toLocaleString("en")} tok/s`}
            />
          )}
          {/* With nothing failed or stopped there is no share to draw. */}
          {troubled.every(({ value }) => value === 0) ? null : (
            <UsageTrendStrip
              label="Failed or stopped"
              readings={troubled}
              words={(value) => `${String(Math.round(value * 100))}%`}
            />
          )}
        </div>
      </SurfaceSection>
    </>
  );
}

/** A ranked list as a table: the name, its size beside the largest, and the figures. */
function RankedList(props: {
  readonly block: CanvasBarListBlock | undefined;
  readonly label: string;
  /** The column head over the names. */
  readonly name: string;
}) {
  const { block } = props;
  if (block === undefined) return null;
  const rows = [...block.rows].sort((left, right) => right.value - left.value);
  const largest = rows[0]?.value ?? 0;
  return (
    <table
      aria-label={props.label}
      className="usage-dashboard__table diagnostics-dashboard__ranked"
    >
      <thead>
        <tr>
          <th scope="col">{props.name}</th>
          <td />
          <th scope="col">{block.valueLabel}</th>
          {block.secondaryLabel === undefined ? null : <th scope="col">{block.secondaryLabel}</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={`${row.label}:${String(index)}`}>
            <th scope="row" title={row.label}>
              {row.label}
            </th>
            <td>
              <DotMeter share={largest === 0 ? 0 : row.value / largest} />
            </td>
            <td>{formatCanvasValue(row.value, block.format)}</td>
            {block.secondaryLabel === undefined ? null : (
              <td>
                {row.secondaryValue === undefined
                  ? "–"
                  : formatCanvasValue(row.secondaryValue, block.secondaryFormat ?? block.format)}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

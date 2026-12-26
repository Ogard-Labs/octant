import { OctantEmpty } from "../ui/base/OctantEmpty";
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowLeft, RefreshCw } from "../ui/icons";
import {
  decodeLocalUsageHistoryRequest,
  type LocalUsageHistoryResponse,
  type LocalUsageHistoryGroup,
} from "@octant/contracts";
import type { LocalUsageHistoryClient } from "@octant/client-runtime/provider-usage-history-client";
import { useSettingsDisplay } from "../privacy/displayMask";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import { readableModelId } from "../providers/providerModelLabel";
import { ProviderUsageHistoryChart } from "./ProviderUsageHistoryChart";
import { UsageInfoMark } from "./UsageInfoMark";
import { UsageTokenBar } from "./UsageTokenBar";
import { SettingsEmptyRow, SettingsSection } from "../settings/primitives";
import "./providerUsageHistory.css";
import "./usageWorkspace.css";

type Range = "24h" | "7d" | "30d" | "90d";
import {
  compactTokens,
  historyProviderColor,
  historyProviderDriverKind,
  historyProviderName,
  dollars,
  formatDay,
  type HistoryMetric,
  type HistoryCostBasis,
} from "./usageHistoryPresentation";

type HistoryView = HistoryMetric | "limits";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { absoluteTimeFormatter } from "../lib/relativeTime";
const ranges: ReadonlyArray<{ readonly value: Range; readonly label: string }> = [
  { value: "24h", label: "Last 24 hours" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
];
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export function ProviderUsageHistoryWorkspace(props: {
  readonly client: LocalUsageHistoryClient;
  readonly onBack?: () => void;
  readonly sourceControl?: ReactNode;
  readonly limits?: ReactNode;
  /**
   * Rendered inside a page that already has a title, so this view contributes
   * its controls and its readings but not a second "Usage" heading.
   */
  readonly embedded?: boolean;
  /** Settings: where a provider is switched on, from a page with no source. */
  readonly onOpenProviders?: () => void;
}) {
  const display = useSettingsDisplay();
  const [range, setRange] = useState<Range>("30d");
  // Cost first: it is the question a person opens this page with, and it is
  // the one the Octant ledger structurally cannot answer, which is why that
  // view led for so long. Tokens and Limits stay one control away.
  const [view, setView] = useState<HistoryView>("cost");
  const activeView: HistoryView = view === "limits" && props.limits === undefined ? "cost" : view;
  const metric: HistoryMetric = activeView === "tokens" ? "tokens" : "cost";
  const hideCostMeasure = display.enabled && metric === "cost";
  const [basis, setBasis] = useState<HistoryCostBasis>("apiEstimateUsd");
  const [breakdown, setBreakdown] = useState<"model" | "day">("model");
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{
    readonly client: LocalUsageHistoryClient;
    readonly range: Range;
    readonly data?: LocalUsageHistoryResponse;
    readonly busy: boolean;
    readonly failed: boolean;
    readonly paused?: boolean;
  }>();
  useEffect(() => {
    const abort = new AbortController();
    const to = Date.now();
    const duration = range === "24h" ? 1 : range === "7d" ? 7 : range === "30d" ? 30 : 90;
    const request = decodeLocalUsageHistoryRequest({
      from: new Date(to - duration * 86400000).toISOString(),
      to: new Date(to).toISOString(),
      timeZone,
    });
    setResult((previous) => ({
      client: props.client,
      range,
      busy: true,
      failed: false,
      ...(previous?.client === props.client &&
      previous.range === range &&
      previous.data !== undefined
        ? { data: previous.data }
        : {}),
    }));
    const read = async () => {
      try {
        for (let batch = 0; batch < 512 && !abort.signal.aborted; batch += 1) {
          // The first read of an opening asks for the host's last completed
          // reading of this view, so an unchanged provider history paints at
          // once instead of climbing through a fresh import's subtotals.
          const data = await props.client.load(
            batch === 0 ? { ...request, preferLastRead: true } : request,
            abort.signal,
          );
          if (abort.signal.aborted) return;
          const scanning = data.coverage.some((source) => source.hasMore === true);
          const more = scanning || data.fromLastRead === true;
          const paused = scanning && batch === 511;
          setResult((previous) => ({
            client: props.client,
            range,
            // A last reading is a total from an earlier opening; an unfinished
            // scan of this one is not, so the earlier total stays on screen
            // until this read completes instead of being replaced by a subtotal.
            data:
              previous?.client === props.client &&
              previous.range === range &&
              previous.data?.fromLastRead === true &&
              data.fromLastRead !== true &&
              scanning
                ? previous.data
                : data,
            busy: more && !paused,
            failed: false,
            paused,
          }));
          if (!more || paused) return;
          await pauseImport(abort.signal);
        }
      } catch {
        if (!abort.signal.aborted)
          setResult((previous) => ({
            ...previous,
            client: props.client,
            range,
            busy: false,
            failed: true,
          }));
      }
    };
    void read();
    return () => abort.abort();
  }, [props.client, range, revision]);
  const current = result?.client === props.client && result.range === range ? result : undefined;
  const data = current?.data;
  const busy = current === undefined || current.busy;
  const cost = display.enabled ? undefined : data?.cost;
  const costBasis =
    cost?.[basis] === undefined &&
    cost?.[basis === "apiEstimateUsd" ? "providerRecordedUsd" : "apiEstimateUsd"] !== undefined
      ? basis === "apiEstimateUsd"
        ? "providerRecordedUsd"
        : "apiEstimateUsd"
      : basis;
  const visibleBasis = display.enabled ? undefined : costBasis;
  const hasHistorySource =
    data !== undefined &&
    (data.totals.requestCount > 0 ||
      data.coverage.some((source) => source.status === "ready" || source.status === "partial"));
  const tokenTotals = data?.totals;
  const cacheReadCoverage = tokenTotals?.componentCoverage.cacheRead;
  const inputCacheHitRate =
    tokenTotals !== undefined &&
    tokenTotals.requestCount > 0 &&
    tokenTotals.inputTokens > 0 &&
    tokenTotals.cacheReadInputTokens !== undefined &&
    tokenTotals.cacheReadInputTokens <= tokenTotals.inputTokens &&
    cacheReadCoverage?.measured === tokenTotals.requestCount &&
    cacheReadCoverage.total === tokenTotals.requestCount
      ? tokenTotals.cacheReadInputTokens / tokenTotals.inputTokens
      : undefined;
  // A period with nothing in it says so once. It led with a 36px
  // "Unavailable", a row of zero totals and an empty table under it.
  const nothingRecorded = data !== undefined && !busy && data.totals.requestCount === 0;
  const noHistorySource = data?.coverage.length === 0;
  const emptyPeriodDetail = noHistorySource
    ? "Usage shows here once a provider keeps a local history on this computer."
    : "Try a longer period, or check the source coverage below.";
  // A read that failed with nothing to show says so once, in a notice where
  // the Overview would be: a hero "Unavailable", six "Unavailable" tiles and an
  // empty table under a loose grey line repeated the one fact seven times.
  const failedEmpty = current?.failed === true && data === undefined;
  const primary =
    data === undefined || !hasHistorySource
      ? undefined
      : metric === "tokens"
        ? data.totals.totalTokens
        : cost?.[costBasis];
  const selectedPricedCount =
    cost?.[
      costBasis === "apiEstimateUsd" ? "apiEstimateRecordCount" : "providerRecordedRecordCount"
    ];
  // A ranking by hidden spend would still disclose which models cost the most.
  const sortMetric = display.enabled ? "tokens" : metric;
  const modelRows = useMemo(
    () =>
      data === undefined
        ? []
        : [...data.models].sort(
            (a, b) =>
              (metricValue(b, sortMetric, costBasis) ?? -1) -
                (metricValue(a, sortMetric, costBasis) ?? -1) || a.key.localeCompare(b.key),
          ),
    [data, sortMetric, costBasis],
  );
  const breakdownToggle = (
    <OctantToggleGroup<"model" | "day">
      aria-label="Breakdown by"
      value={[breakdown]}
      onValueChange={(values) => {
        const next = values[0];
        if (next !== undefined) setBreakdown(next);
      }}
    >
      <OctantToggleGroupItem value="model">Model</OctantToggleGroupItem>
      <OctantToggleGroupItem value="day">Day</OctantToggleGroupItem>
    </OctantToggleGroup>
  );
  return (
    <section className="provider-history" aria-label="Local provider usage history">
      <header
        className="provider-history__header"
        {...(props.embedded === true ? { "data-embedded": "true" } : {})}
      >
        <div className="provider-history__heading">
          {props.embedded === true ? null : props.onBack === undefined ? null : (
            <OctantButton
              onClick={props.onBack}
              variant="ghost"
              size="icon"
              aria-label="Back to app"
            >
              <ArrowLeft aria-hidden="true" size={16} />
            </OctantButton>
          )}
          {props.embedded === true ? null : <h2>Usage</h2>}
          {props.sourceControl}
          {/* The period and the measure are selects at the toolbar's end, as
              the filters of Turn health are: as a second row of segmented
              controls they read as more tabs under the tabs. */}
          <div className="usage-toolbar__end">
            {activeView === "limits" ? null : (
              <OctantSelectField
                aria-label="Usage period"
                className="provider-history__select"
                onValueChange={(value) => {
                  const next = ranges.find((item) => item.value === value);
                  if (next !== undefined) setRange(next.value);
                }}
                options={ranges.map((item) => ({ id: item.value, label: item.label }))}
                value={range}
              />
            )}
            <OctantSelectField
              aria-label="Usage measure"
              className="provider-history__select"
              onValueChange={(value) => {
                if (value === "cost" || value === "tokens" || value === "limits") setView(value);
              }}
              options={[
                { id: "cost", label: "Cost" },
                { id: "tokens", label: "Tokens" },
                ...(props.limits === undefined ? [] : [{ id: "limits", label: "Limits" }]),
              ]}
              value={activeView}
            />
            {activeView === "limits" ? null : (
              <>
                <UsageInfoMark label="About this history">
                  {`Local provider history · this computer. Activity recorded by provider tools on this computer can include Octant sessions. It is not added to Octant’s own ledger.`}
                </UsageInfoMark>
                <OctantButton
                  aria-label="Refresh provider history"
                  disabled={busy}
                  variant="ghost"
                  size="icon"
                  onClick={() => setRevision((value) => value + 1)}
                >
                  <RefreshCw aria-hidden="true" size={16} />
                </OctantButton>
              </>
            )}
          </div>
        </div>
      </header>
      {activeView === "limits" ? (
        <div className="provider-history__content provider-history__content--limits">
          {props.limits}
        </div>
      ) : (
        <div className="provider-history__content">
          <p className="provider-history__status" role="status">
            {current?.failed
              ? data === undefined
                ? ""
                : data.coverage.some(
                      (source) => source.status !== "ready" || source.hasMore === true,
                    )
                  ? "Import failed. Partial readings are shown; see source coverage."
                  : "Refresh failed. Last successful readings are shown."
              : current?.paused
                ? "Import paused. Refresh to continue reading history."
                : busy
                  ? data?.fromLastRead === true
                    ? "Reading local provider history… The last reading is shown."
                    : "Reading local provider history…"
                  : data?.coverage.some((source) => source.status !== "ready")
                    ? "Some sources are incomplete or unavailable. See source coverage."
                    : ""}
          </p>
          {failedEmpty ? (
            // The notice carries its own way back, so nobody has to find the
            // refresh mark at the toolbar's end.
            <OctantAlert
              action={
                <OctantButton
                  disabled={busy}
                  onClick={() => setRevision((value) => value + 1)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Try again
                </OctantButton>
              }
              tone="danger"
            >
              <p>History could not be read.</p>
            </OctantAlert>
          ) : null}
          {failedEmpty ? null : nothingRecorded && props.embedded === true ? (
            // In Settings an empty period is the one grey line of every empty
            // Settings group, where the Overview's figures would be.
            <SettingsSection ariaLabel="Usage overview" title="Overview">
              <SettingsEmptyRow
                {...(noHistorySource && props.onOpenProviders !== undefined
                  ? {
                      action: (
                        <OctantButton
                          onClick={props.onOpenProviders}
                          type="button"
                          variant="secondary"
                        >
                          Open Providers & Models
                        </OctantButton>
                      ),
                    }
                  : {})}
              >
                No usage in this period. {emptyPeriodDetail}
              </SettingsEmptyRow>
            </SettingsSection>
          ) : (
            <HistoryBlock
              ariaLabel="Usage overview"
              busy={busy}
              className={
                nothingRecorded
                  ? "provider-history__overview provider-history__overview--empty"
                  : "provider-history__overview"
              }
              embedded={props.embedded === true}
              title="Overview"
            >
              {nothingRecorded ? (
                <OctantEmpty
                  layout="line"
                  detail={emptyPeriodDetail}
                  title="No usage in this period"
                  tone="page"
                />
              ) : (
                <div className="provider-history__summary">
                  {/* A period with no price has no total to lead with: the word
                      "Unavailable" at the total's size outweighed the sessions
                      that were counted. */}
                  {data !== undefined && primary === undefined ? null : (
                    <h3>
                      {primary === undefined
                        ? "—"
                        : metric === "tokens"
                          ? compactTokens(primary)
                          : dollars(primary)}
                    </h3>
                  )}
                  <p>
                    {data === undefined
                      ? "Collecting usage"
                      : busy && data.fromLastRead !== true
                        ? `${data.totals.sessionCount.toLocaleString("en")} sessions so far`
                        : `${data.totals.sessionCount.toLocaleString("en")} sessions`}
                    {hideCostMeasure ? null : (
                      <span className="provider-history__basis">
                        {metric === "cost"
                          ? ` · ${costBasis === "apiEstimateUsd" ? "API-equivalent estimate" : "Provider-recorded cost"}`
                          : " · processed tokens"}
                        {metric === "cost" && data !== undefined ? (
                          <UsageInfoMark label="About these costs">
                            {`${
                              selectedPricedCount === undefined
                                ? ""
                                : `${selectedPricedCount.toLocaleString("en")} of ${data.totals.requestCount.toLocaleString("en")} requests priced in this view. `
                            }Costs are in USD and reflect the selected source, not a subscription invoice.`}
                          </UsageInfoMark>
                        ) : null}
                      </span>
                    )}
                  </p>
                  <ul className="provider-history__providers" aria-label="Usage by provider">
                    {data?.providers.map((provider, index) => {
                      const name = display.label(historyProviderName(provider.key, provider.label));
                      return (
                        <li key={provider.key}>
                          <span className="provider-history__provider-label">
                            <span
                              className="provider-history__swatch"
                              data-series={index % 6}
                              style={swatchStyle(provider.key)}
                              aria-hidden="true"
                            />
                            <ProviderGlyph
                              driverKind={display.label(historyProviderDriverKind(provider.key))}
                              displayName={name}
                              size={14}
                            />
                            <span className="provider-history__provider-name">{name}</span>
                          </span>
                          <span className="provider-history__provider-value">
                            {hideCostMeasure
                              ? `${compactTokens(provider.totals.totalTokens)} tokens`
                              : displayValue(metricValue(provider, metric, costBasis), metric)}
                          </span>
                          <small>
                            {provider.totals.sessionCount.toLocaleString("en")}{" "}
                            {provider.totals.sessionCount === 1 ? "session" : "sessions"}
                          </small>
                          {hideCostMeasure ? null : (
                            <small>{providerShare(provider, metric, visibleBasis, primary)}</small>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {metric === "cost" && cost !== undefined ? (
                    <div className="provider-history__cost-note">
                      {cost.apiEstimateUsd !== undefined &&
                      cost.providerRecordedUsd !== undefined ? (
                        <OctantToggleGroup<HistoryCostBasis>
                          aria-label="Cost source"
                          value={[costBasis]}
                          onValueChange={(values) => {
                            const next = values[0];
                            if (next !== undefined) setBasis(next);
                          }}
                        >
                          <OctantToggleGroupItem value="apiEstimateUsd">
                            API estimate
                          </OctantToggleGroupItem>
                          <OctantToggleGroupItem value="providerRecordedUsd">
                            Recorded cost
                          </OctantToggleGroupItem>
                        </OctantToggleGroup>
                      ) : null}
                      {cost.unpricedRecordCount > 0 ? (
                        <p>
                          {`${cost.unpricedRecordCount.toLocaleString("en")} ${cost.unpricedRecordCount === 1 ? "request without pricing" : "requests without pricing"}.`}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )}
              {nothingRecorded ? null : (
                <ProviderUsageHistoryChart
                  data={data}
                  metric={metric}
                  basis={costBasis}
                  loading={busy}
                />
              )}
            </HistoryBlock>
          )}
          {nothingRecorded || failedEmpty ? null : (
            <>
              <HistoryBlock
                ariaLabel="Token totals"
                className="provider-history__totals"
                embedded={props.embedded === true}
                title="Totals"
              >
                <Metric
                  label="Processed tokens"
                  value={hasHistorySource ? data?.totals.totalTokens : undefined}
                  loading={busy && data === undefined}
                />
                <Metric
                  label="Cached input"
                  value={hasHistorySource ? data?.totals.cacheReadInputTokens : undefined}
                  coverage={data?.totals.componentCoverage.cacheRead}
                  loading={busy && data === undefined}
                />
                <Metric
                  label="Uncached input"
                  value={hasHistorySource ? data?.totals.uncachedInputTokens : undefined}
                  coverage={data?.totals.componentCoverage.uncachedInput}
                  loading={busy && data === undefined}
                />
                <Metric
                  label="Output"
                  value={hasHistorySource ? data?.totals.outputTokens : undefined}
                  loading={busy && data === undefined}
                />
                <Metric
                  label="Input cache hit rate"
                  value={hasHistorySource ? inputCacheHitRate : undefined}
                  format="percent"
                  detail="Cache reads / total input"
                  loading={busy && data === undefined}
                />
                {display.enabled ? null : (
                  <Metric
                    label="Cache savings"
                    value={cost?.cacheSavingsUsd}
                    format="money"
                    detail="Estimate"
                    coverage={
                      data === undefined
                        ? undefined
                        : {
                            measured: data.cost.cacheSavingsRecordCount ?? 0,
                            total: data.totals.requestCount,
                          }
                    }
                    loading={busy && data === undefined}
                  />
                )}
                {data === undefined || !hasHistorySource ? null : (
                  <UsageTokenBar totals={data.totals} />
                )}
              </HistoryBlock>
              <HistoryBlock
                actions={breakdownToggle}
                ariaLabel="Usage breakdown"
                className="provider-history__breakdown"
                embedded={props.embedded === true}
                title="Breakdown"
              >
                {props.embedded === true ? null : (
                  <div className="provider-history__section-heading">
                    <h3>Breakdown</h3>
                    {breakdownToggle}
                  </div>
                )}
                <div
                  className="provider-history__table-scroll"
                  tabIndex={0}
                  role="region"
                  aria-label="Usage breakdown rows"
                >
                  <table aria-label={`Usage by ${breakdown}`}>
                    <thead>
                      <tr>
                        <th scope="col">{breakdown === "model" ? "Model" : "Day"}</th>
                        {display.enabled ? null : <th scope="col">Cost</th>}
                        {hideCostMeasure ? null : <th scope="col">Share</th>}
                        <th scope="col">Tokens</th>
                      </tr>
                    </thead>
                    <tbody>
                      {breakdown === "model"
                        ? modelRows.map((row) => (
                            <HistoryRow
                              key={row.key}
                              label={display.label(readableModelId(display.label(row.label)))}
                              {...(display.enabled ? {} : { id: row.label })}
                              providerKey={display.label(row.providerKey)}
                              tokens={row.totals.totalTokens}
                              cost={visibleBasis === undefined ? "hidden" : row.cost[visibleBasis]}
                              metric={metric}
                              total={primary}
                            />
                          ))
                        : data?.dailyTotals.map((row) => (
                            <HistoryRow
                              key={row.day}
                              label={formatDay(row.day)}
                              tokens={row.totals.totalTokens}
                              cost={visibleBasis === undefined ? "hidden" : row.cost[visibleBasis]}
                              metric={metric}
                              total={primary}
                            />
                          ))}
                    </tbody>
                  </table>
                </div>
              </HistoryBlock>
            </>
          )}
          {data === undefined ? null : props.embedded === true ? (
            // In Settings the fold is a folded section like every other: a
            // grey row naming what it holds, not loose text under the cards.
            <SettingsSection
              collapse={{
                summary: `${String(data.coverage.length)} ${
                  data.coverage.length === 1 ? "source" : "sources"
                }`,
              }}
              title="Source coverage"
            >
              <div className="settings-panel__body provider-history__coverage">
                <SourceCoverage data={data} />
              </div>
            </SettingsSection>
          ) : (
            <OctantCollapsible className="provider-history__coverage" summary="Source coverage">
              <SourceCoverage data={data} />
            </OctantCollapsible>
          )}
        </div>
      )}
    </section>
  );
}

/** One total. A figure nobody measured is left out, not named as missing. */
function Metric(props: {
  readonly label: string;
  readonly value: number | undefined;
  readonly coverage?: { readonly measured: number; readonly total: number } | undefined;
  readonly loading?: boolean;
  readonly format?: "money" | "percent";
  readonly detail?: string;
}) {
  if (props.value === undefined && props.loading !== true) return null;
  const partial = props.coverage !== undefined && props.coverage.measured < props.coverage.total;
  return (
    <div>
      <span>{props.label}</span>
      <strong>
        {props.value === undefined
          ? "—"
          : props.format === "money"
            ? dollars(props.value)
            : props.format === "percent"
              ? new Intl.NumberFormat("en", {
                  style: "percent",
                  maximumFractionDigits: 1,
                }).format(props.value)
              : compactTokens(props.value)}
      </strong>
      {props.detail === undefined ? null : <small>{props.detail}</small>}
      {partial && props.value !== undefined ? (
        <small>
          {props.coverage?.measured.toLocaleString("en")} of{" "}
          {props.coverage?.total.toLocaleString("en")} requests measured
        </small>
      ) : null}
    </div>
  );
}
function HistoryRow(props: {
  readonly label: string;
  /** The raw id a name in words stands for, kept in the tooltip. */
  readonly id?: string;
  readonly providerKey?: string;
  readonly tokens: number;
  readonly cost: number | "hidden" | undefined;
  readonly metric: HistoryMetric;
  readonly total: number | undefined;
}) {
  const share =
    props.metric === "tokens"
      ? shareOf(props.tokens, props.total)
      : props.cost === "hidden"
        ? "hidden"
        : shareOf(props.cost, props.total);
  // A model's share is its Share figure alone: a rank before the name and a
  // bar under it said the same thing twice, and a provider's colour can be too
  // dark to see on the dark ground.
  return (
    <tr>
      <th scope="row">
        <span
          className="provider-history__model-label"
          {...(props.id === undefined || props.id === props.label ? {} : { title: props.id })}
        >
          {props.providerKey === undefined ? null : (
            <span title={props.providerKey}>
              <ProviderGlyph
                driverKind={historyProviderDriverKind(props.providerKey)}
                displayName={props.providerKey}
                size={14}
              />
              <span className="sr-only">{props.providerKey}: </span>
            </span>
          )}
          {props.label}
        </span>
      </th>
      {props.cost === "hidden" ? null : (
        <td>{props.cost === undefined ? "—" : dollars(props.cost)}</td>
      )}
      {share === "hidden" ? null : (
        <td>
          {share === undefined
            ? "—"
            : new Intl.NumberFormat("en", {
                style: "percent",
                maximumFractionDigits: 1,
                minimumFractionDigits: 1,
              }).format(share)}
        </td>
      )}
      <td>{compactTokens(props.tokens)}</td>
    </tr>
  );
}
function shareOf(value: number | undefined, total: number | undefined): number | undefined {
  return value === undefined || total === undefined || total === 0 ? undefined : value / total;
}
/** "63% of cost · 5.17B tokens": the row's share, then the measure it does not lead with. */
function providerShare(
  row: LocalUsageHistoryGroup,
  metric: HistoryMetric,
  basis: HistoryCostBasis | undefined,
  total: number | undefined,
): string {
  const share = shareOf(metricValue(row, metric, basis), total);
  const lead =
    share === undefined
      ? "Share unavailable"
      : `${Math.round(share * 100)}% of ${metric === "cost" ? "cost" : "tokens"}`;
  if (basis === undefined) return lead;
  const cost = row.cost[basis];
  const other =
    metric === "cost"
      ? `${compactTokens(row.totals.totalTokens)} tokens`
      : cost === undefined
        ? "cost unavailable"
        : dollars(cost);
  return `${lead} · ${other}`;
}
function swatchStyle(providerKey: string): CSSProperties | undefined {
  const color = historyProviderColor(providerKey);
  return color === undefined ? undefined : ({ "--usage-provider-color": color } as CSSProperties);
}
function metricValue(
  row: LocalUsageHistoryGroup,
  metric: HistoryMetric,
  basis: HistoryCostBasis | undefined,
): number | undefined {
  return metric === "tokens"
    ? row.totals.totalTokens
    : basis === undefined
      ? undefined
      : row.cost[basis];
}
function displayValue(value: number | undefined, metric: HistoryMetric): string {
  return value === undefined ? "—" : metric === "tokens" ? compactTokens(value) : dollars(value);
}

function pauseImport(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, 250);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
  });
}

/** Where the period's numbers come from, and the rates behind its estimates. */
function SourceCoverage(props: { readonly data: LocalUsageHistoryResponse }) {
  const data = props.data;
  const display = useSettingsDisplay();
  return (
    <>
      <ul>
        {data.coverage.map((source) => (
          <li key={`${historyProviderName(source.sourceKind)}/${source.sourceInstallationId}`}>
            <strong>{display.label(historyProviderName(source.sourceKind))}</strong>
            <span>
              {source.status}
              {display.enabled ? null : ` · ${source.detail}`}
            </span>
          </li>
        ))}
      </ul>
      {display.enabled || (data.cost.pricingReferences?.length ?? 0) === 0 ? null : (
        <ul>
          {data.cost.pricingReferences?.map((reference) => (
            <li key={`${reference.source}/${reference.revision}`}>
              <a href={reference.source} target="_blank" rel="noreferrer">
                {reference.source.replace(/^https:\/\//, "").split("/")[0]} · rates{" "}
                {reference.revision}
              </a>
            </li>
          ))}
        </ul>
      )}
      {display.enabled ? null : (
        <p>
          API estimates use the recorded standard rates. Cache savings compare priced input with the
          same input uncached; negative savings mean cache-write overhead.
        </p>
      )}
      <p>Read {absoluteTimeFormatter.format(new Date(data.queryAt))}.</p>
    </>
  );
}

/**
 * One block of the history. Inside Settings it is a kit section (a label over
 * one card) so the page's only title is the Settings header; on the standalone
 * Usage page it is the plain labelled section it always was.
 */
function HistoryBlock(props: {
  readonly ariaLabel: string;
  readonly className: string;
  readonly embedded: boolean;
  readonly title: string;
  readonly busy?: boolean;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) {
  if (!props.embedded) {
    return (
      <section
        aria-label={props.ariaLabel}
        {...(props.busy === undefined ? {} : { "aria-busy": props.busy })}
        className={props.className}
      >
        {props.children}
      </section>
    );
  }
  return (
    <SettingsSection
      {...(props.actions === undefined ? {} : { actions: props.actions })}
      ariaLabel={props.ariaLabel}
      title={props.title}
    >
      <div
        {...(props.busy === undefined ? {} : { "aria-busy": props.busy })}
        className={`settings-panel__body ${props.className}`}
      >
        {props.children}
      </div>
    </SettingsSection>
  );
}

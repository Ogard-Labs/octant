import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { UsageName } from "./UsageName";
import { readableModelId } from "../providers/providerModelLabel";
import { UsageQualityLine } from "./UsageQualityLine";
import { formatCacheHit } from "@octant/domain";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type {
  UsageAttributionDimension,
  UsageBreakdownGroup,
  UsageCacheStats,
  UsageDashboardResponse,
  UsageDetailRow,
  UsageDimensionSource,
  UsageHostCoverage,
  UsageQuality,
  UsageQueryFilter,
  ProviderInstance,
} from "@octant/contracts";
import type { UsageDashboardClient } from "@octant/client-runtime";
import type { BenchmarksClient, ChatClient } from "@octant/client-runtime";
import type { UsageClient } from "@octant/client-runtime/usage-client";
import type { ProviderRegistrySnapshot } from "@octant/contracts/providers";
import type { TurnMetricsSummary } from "@octant/contracts";
import type { ProviderUsageLimitsClient } from "@octant/client-runtime/provider-usage-limits-client";
import type { LocalUsageHistoryClient } from "@octant/client-runtime/provider-usage-history-client";
import { ProviderUsageHistoryWorkspace } from "./ProviderUsageHistoryWorkspace";
import { TurnDiagnosticsWorkspace } from "./TurnDiagnosticsWorkspace";
import { BenchmarksWorkspace } from "./benchmarks/BenchmarksWorkspace";
import type { CodeProjectChoice } from "./benchmarks/BenchmarkSuiteEditor";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { ProviderUsageLimitsPanel } from "./ProviderUsageLimitsPanel";
import { RefreshCw } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import {
  THREAD_LABEL,
  THREAD_TYPE_FILTER_OPTIONS,
  THREAD_TYPE_OPTIONS,
} from "../shell/threadTypeLabels";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { Surface, SurfaceHeader, SurfaceSection } from "../surface/SurfaceHeader";
import { UsageActivityHeatmap } from "./UsageActivityHeatmap";
import { UsageThreadMetrics } from "./UsageThreadMetrics";
import { LatencyStatsSection } from "./LatencyStatsSection";
import { useUsageDashboardController } from "./useUsageDashboardController";
import "./usageWorkspace.css";
import { OctantAlert } from "../ui/base/OctantAlert";

export interface UsageWorkspaceProps {
  readonly client: UsageDashboardClient | undefined;
  /**
   * The same usage query the composer reads. Thread figures come from its
   * `turnMetrics`; the ledger projection is not asked to grow a second copy.
   */
  readonly usageQuery?: Pick<UsageClient, "query">;
  /** Reads how turns went; without it the Diagnostics view is not offered. */
  readonly diagnosticsClient?: Pick<UsageClient, "diagnostics"> &
    Partial<Pick<UsageClient, "hostHealth">>;
  /** Runs and reads model benchmarks; without it the Benchmarks view is not offered. */
  readonly benchmarksClient?: BenchmarksClient;
  /** Reads each benchmark answer from its cell's thread. */
  readonly chatClient?: Pick<ChatClient, "thread">;
  /** The accounts and models a benchmark can pick from. */
  readonly providerSnapshot?: ProviderRegistrySnapshot | undefined;
  /** The Code Projects a Code case may name. */
  readonly codeProjects?: ReadonlyArray<CodeProjectChoice>;
  readonly providerLimitsClient?: ProviderUsageLimitsClient;
  readonly historyClient?: LocalUsageHistoryClient;
  readonly providers?: ReadonlyArray<ProviderInstance>;
  /** Pre-applied filter, used when the surface is opened from a thread. */
  readonly initialFilter?: UsageQueryFilter;
  readonly isNarrow?: boolean;
  /** Opens the subject the row attributes usage to, without embedding its text. */
  readonly onOpenSubject?: (subjectType: string, subjectId: string) => void;
  /**
   * Returns to the surface this dashboard replaced. Without it the standalone
   * mount has no way back, so hosts that swap their whole chrome for this
   * surface must supply it.
   */
  readonly onBack?: () => void;
}

type RangePreset = "7d" | "30d" | "90d" | "all";

const VIEWING_TIME_ZONE = resolveTimeZone();

const RANGE_PRESETS: ReadonlyArray<{ readonly value: RangePreset; readonly label: string }> = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "all", label: "All recorded usage" },
];

const QUALITY_WORDS: Readonly<Record<UsageQuality, string>> = {
  exact: "Exact",
  estimated: "Estimated",
  reconciled: "Reconciled",
  stale: "Stale",
  unavailable: "Unavailable",
};

const DIMENSION_WORDS: Readonly<Record<UsageAttributionDimension, string>> = {
  provider: "Provider instance",
  model: "Model",
  host: "Host",
  mode: "Thread type",
  project: "Project",
  thread: "Thread",
  "request-shape": "Request shape",
  "context-category": "Context category",
  component: "Skill, plugin, tool, and MCP component",
  cost: "Monetary cost",
};

const SOURCE_STATUS_WORDS = {
  recorded: "Recorded",
  partial: "Partly recorded",
  unavailable: "Not recorded",
} as const;

/**
 * The shared global Usage destination.
 *
 * The surface is analytical only: it reads one host-built projection and shows
 * what that host can attribute, while retention, export, and reset stay in
 * Settings so a reading task cannot become a destructive one by mis-click. Every
 * total, bucket, and breakdown row arrives finished from the host — the renderer
 * neither sums nor estimates — and a dimension the host cannot source is stated
 * as unavailable rather than shown as zero.
 */
export function UsageWorkspace(props: UsageWorkspaceProps) {
  const [source, setSource] = useState<"provider" | "octant" | "diagnostics" | "benchmarks">(
    props.initialFilter === undefined && props.historyClient !== undefined ? "provider" : "octant",
  );
  const sourceControl =
    props.historyClient === undefined &&
    props.diagnosticsClient === undefined &&
    props.benchmarksClient === undefined ? undefined : (
      <OctantToggleGroup<"provider" | "octant" | "diagnostics" | "benchmarks">
        aria-label="Usage source"
        className="usage-source"
        value={[source]}
        onValueChange={(values) => {
          const next = values[0];
          if (next !== undefined) setSource(next);
        }}
      >
        {props.historyClient === undefined ? null : (
          <OctantToggleGroupItem value="provider">Spending</OctantToggleGroupItem>
        )}
        <OctantToggleGroupItem value="octant">Requests</OctantToggleGroupItem>
        {props.diagnosticsClient === undefined ? null : (
          <OctantToggleGroupItem value="diagnostics">Turn health</OctantToggleGroupItem>
        )}
        {props.benchmarksClient === undefined ? null : (
          <OctantToggleGroupItem value="benchmarks">Benchmarks</OctantToggleGroupItem>
        )}
      </OctantToggleGroup>
    );
  if (source === "diagnostics" && props.diagnosticsClient !== undefined) {
    return (
      <TurnDiagnosticsWorkspace
        client={props.diagnosticsClient}
        sourceControl={sourceControl}
        {...(props.providers === undefined ? {} : { providers: props.providers })}
        {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
        {...(props.onOpenSubject === undefined ? {} : { onOpenSubject: props.onOpenSubject })}
      />
    );
  }
  if (source === "benchmarks" && props.benchmarksClient !== undefined) {
    return (
      <BenchmarksWorkspace
        client={props.benchmarksClient}
        sourceControl={sourceControl}
        {...(props.diagnosticsClient === undefined
          ? {}
          : { diagnosticsClient: props.diagnosticsClient })}
        {...(props.chatClient === undefined ? {} : { chatClient: props.chatClient })}
        {...(props.providers === undefined ? {} : { providers: props.providers })}
        {...(props.providerSnapshot === undefined
          ? {}
          : { providerSnapshot: props.providerSnapshot })}
        {...(props.codeProjects === undefined ? {} : { codeProjects: props.codeProjects })}
        {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
        {...(props.onOpenSubject === undefined ? {} : { onOpenSubject: props.onOpenSubject })}
      />
    );
  }
  if (source === "provider" && props.historyClient !== undefined) {
    return (
      <ProviderUsageHistoryWorkspace
        client={props.historyClient}
        sourceControl={sourceControl}
        {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
        {...(props.providerLimitsClient === undefined
          ? {}
          : {
              limits: (
                <ProviderUsageLimitsPanel
                  client={props.providerLimitsClient}
                  instances={props.providers ?? []}
                />
              ),
            })}
      />
    );
  }
  return <RecordedUsageWorkspace {...props} sourceControl={sourceControl} />;
}

function RecordedUsageWorkspace(
  props: UsageWorkspaceProps & { readonly sourceControl: ReactNode },
) {
  const [preset, setPreset] = useState<RangePreset>("30d");
  const [filter, setFilter] = useState<UsageQueryFilter>(props.initialFilter ?? {});

  const request = useMemo(() => {
    const range = rangeFor(preset);
    const merged: Record<string, unknown> = { ...filter, ...range };
    // A pre-applied filter may already end before the preset window begins; the
    // host rejects an inverted range, so the caller's explicit end date wins.
    if (
      typeof merged.from === "string" &&
      typeof merged.to === "string" &&
      merged.from > merged.to
    ) {
      delete merged.from;
    }
    return {
      filter: merged as UsageQueryFilter,
      timeZone: VIEWING_TIME_ZONE,
    };
  }, [filter, preset]);

  const controller = useUsageDashboardController({ client: props.client, request });
  const dashboard = controller.dashboard;
  const turnMetrics = useUsageTurnMetrics(props.usageQuery, request.filter);

  return (
    <Surface ariaLabel="Usage">
      <div className="usage-workspace">
        <SurfaceHeader
          actions={
            <>
              {props.sourceControl}
              <OctantButton
                aria-label="Refresh usage"
                onClick={controller.reload}
                size="icon"
                type="button"
                variant="ghost"
              >
                <RefreshCw aria-hidden="true" size={16} />
              </OctantButton>
            </>
          }
          {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
          detail={`Times in ${VIEWING_TIME_ZONE}`}
          title="Usage"
        />

        {props.providerLimitsClient === undefined ? null : (
          <ProviderUsageLimitsPanel
            client={props.providerLimitsClient}
            instances={props.providers ?? []}
          />
        )}

        <UsageWorkspaceFilters
          narrow={props.isNarrow ?? false}
          filter={filter}
          onFilterChange={setFilter}
          onPresetChange={setPreset}
          preset={preset}
        />

        <p aria-live="polite" className="usage-workspace__status" role="status">
          {statusMessage(controller.status, controller.stale)}
        </p>

        {controller.status === "unauthorized" ||
        controller.status === "unavailable" ||
        controller.status === "failure" ? (
          <OctantAlert tone="warning">
            <p>{controller.errorMessage ?? "The usage dashboard could not be loaded."}</p>
            <OctantButton onClick={controller.reload} type="button">
              Retry
            </OctantButton>
          </OctantAlert>
        ) : null}

        <UsageThreadMetrics
          isNarrow={props.isNarrow ?? false}
          scopedToThread={request.filter.subjectAggregateId !== undefined}
          summary={turnMetrics}
        />

        {dashboard === undefined ? null : (
          <>
            {controller.stale ? (
              <p aria-label="Stale usage" className="usage-workspace__stale" role="note">
                These figures are this computer's last successful read of the same query, at{" "}
                {new Date(dashboard.queryAt).toLocaleString()}. The latest read failed, so newer
                usage may be missing.
              </p>
            ) : null}
            <SummarySection dashboard={dashboard} />
            <UsageActivityHeatmap
              cells={dashboard.activity}
              timeZone={dashboard.timeZone}
              truncated={dashboard.activityTruncated}
            />
            {dashboard.summary.totals.totalRequests === 0 ? (
              <EmptySection scanTruncated={dashboard.scanTruncated} />
            ) : (
              <>
                <BreakdownSection groups={dashboard.breakdown} isNarrow={props.isNarrow ?? false} />
                <DetailSection
                  rows={dashboard.detail}
                  truncated={dashboard.detailTruncated}
                  {...(props.onOpenSubject === undefined
                    ? {}
                    : { onOpenSubject: props.onOpenSubject })}
                />
              </>
            )}
            <CacheSection stats={dashboard.cacheStats} />
            <HostSection hosts={dashboard.hosts} />
            <AttributionSourceSection sources={dashboard.dimensionSources} />
            <LatencyStatsSection
              className="usage-workspace__section"
              connectionLatencyMs={controller.connectionLatencyMs}
              latencyStats={dashboard.latencyStats}
            />
            <p className="usage-workspace__footer">
              Read from this computer at {new Date(dashboard.queryAt).toLocaleString()}. Retention,
              export, and reset live in Settings under Usage and data.
            </p>
          </>
        )}
      </div>
    </Surface>
  );
}

function statusMessage(
  status: ReturnType<typeof useUsageDashboardController>["status"],
  stale: boolean,
): string {
  // A failed refresh of the same query has not made usage unreadable; saying so
  // beside the figures it left on screen would contradict them.
  if (stale) return "Could not refresh usage. Showing the last result.";
  switch (status) {
    case "loading":
      return "Loading usage…";
    case "refreshing":
      return "Refreshing usage…";
    case "ready":
      return "Usage is up to date.";
    case "unauthorized":
      return "Usage is not authorized in this window.";
    case "unavailable":
      return "This computer is unreachable, so no usage can be read.";
    case "failure":
      return "Usage could not be loaded.";
    default:
      return "Usage is unavailable in this window.";
  }
}

interface UsageWorkspaceFiltersProps {
  readonly narrow: boolean;
  readonly filter: UsageQueryFilter;
  readonly onFilterChange: (filter: UsageQueryFilter) => void;
  readonly onPresetChange: (preset: RangePreset) => void;
  readonly preset: RangePreset;
}

function UsageWorkspaceFilters(props: UsageWorkspaceFiltersProps) {
  const update = (key: "providerInstanceId" | "modelId" | "hostId" | "mode", value: string) => {
    const next = { ...props.filter } as Record<string, unknown>;
    if (value === "") delete next[key];
    else next[key] = value;
    props.onFilterChange(next as UsageQueryFilter);
  };

  const { providerInstanceId, modelId, hostId } = props.filter;
  const activeCount = [providerInstanceId, modelId, hostId].filter(Boolean).length;
  const [expanded, setExpanded] = useState(activeCount > 0);
  const identifiers = (
    <>
      <label className="usage-workspace__field">
        <span>Provider</span>
        <OctantInput
          aria-label="Filter usage by provider instance id"
          onChange={(event) => update("providerInstanceId", event.currentTarget.value.trim())}
          placeholder="Instance ID"
          type="search"
          value={props.filter.providerInstanceId ?? ""}
        />
      </label>
      <label className="usage-workspace__field">
        <span>Model</span>
        <OctantInput
          aria-label="Filter usage by model id"
          onChange={(event) => update("modelId", event.currentTarget.value.trim())}
          placeholder="Model ID"
          type="search"
          value={props.filter.modelId ?? ""}
        />
      </label>
      <label className="usage-workspace__field">
        <span>Computer</span>
        <OctantInput
          aria-label="Filter usage by computer ID"
          onChange={(event) => update("hostId", event.currentTarget.value.trim())}
          placeholder="Computer ID"
          type="search"
          value={props.filter.hostId ?? ""}
        />
      </label>
    </>
  );
  return (
    <div aria-label="Usage filters" className="usage-workspace__filters" role="group">
      <label className="usage-workspace__field">
        <span>Range</span>
        <OctantSelectField
          aria-label="Usage range"
          onValueChange={(value) => props.onPresetChange(value as RangePreset)}
          options={RANGE_PRESETS.map((option) => ({
            id: option.value,
            label: option.label,
          }))}
          value={props.preset}
        />
      </label>
      <label className="usage-workspace__field">
        <span>Thread type</span>
        <OctantSelectField
          aria-label="Filter usage by thread type"
          onValueChange={(value) => update("mode", value)}
          options={THREAD_TYPE_FILTER_OPTIONS}
          value={props.filter.mode ?? ""}
        />
      </label>
      {props.narrow ? (
        <OctantCollapsible
          className="usage-workspace__more"
          open={expanded}
          onToggle={(event) => setExpanded(event.currentTarget.open)}
          summary={activeCount === 0 ? "More filters" : `More filters (${activeCount})`}
        >
          <div className="usage-workspace__filters">{identifiers}</div>
        </OctantCollapsible>
      ) : (
        identifiers
      )}
    </div>
  );
}

function SummarySection({ dashboard }: { readonly dashboard: UsageDashboardResponse }) {
  const { summary } = dashboard;
  return (
    <SurfaceSection label="Summary">
      {dashboard.scanTruncated ? (
        <p className="usage-workspace__truncated" role="note">
          This range has more records than could be read. Every total below is a minimum, not a
          complete figure. Narrow the range or the filters to read the rest.
        </p>
      ) : null}
      <dl className="usage-workspace__totals">
        <TotalItem label="Requests" value={summary.totals.totalRequests} />
        <TotalItem label="Input tokens" value={summary.totals.totalInputTokens} />
        <TotalItem label="Output tokens" value={summary.totals.totalOutputTokens} />
        <TotalItem label="Reasoning tokens" value={summary.totals.totalReasoningTokens} />
        <TotalItem label="Cache read tokens" value={summary.totals.totalCacheReadInputTokens} />
        <TotalItem label="Cache write tokens" value={summary.totals.totalCacheWriteInputTokens} />
        <TotalItem
          label="Provider execution time"
          suffix=" ms"
          value={summary.totals.totalProviderExecutionDurationMs}
        />
        <TotalItem
          label="Requests without reported usage"
          value={summary.requestsWithUnavailableUsage}
        />
      </dl>

      <UsageQualityLine
        counts={summary.coverage.map((slice) => [slice.requestCount, slice.quality])}
      />
      {summary.requestsWithUnavailableUsage > 0 ? (
        <p className="usage-workspace__note">
          Unavailable usage is excluded from token totals and never counted as zero.
        </p>
      ) : null}

      <ul className="usage-workspace__highlights">
        <li>
          Highest-usage day:{" "}
          {summary.peakDay === undefined
            ? "Unavailable"
            : `${summary.peakDay.date} · ${summary.peakDay.totalTokens.toLocaleString("en")} tokens across ${summary.peakDay.requestCount} request${summary.peakDay.requestCount === 1 ? "" : "s"}`}
        </li>
        <li>
          Highest-usage model:{" "}
          {summary.peakModel === undefined ? (
            "Unavailable"
          ) : (
            <>
              <span title={summary.peakModel.modelId}>
                {readableModelId(summary.peakModel.modelId)}
              </span>{" "}
              on <UsageName kind="provider" id={summary.peakModel.providerInstanceId} /> ·{" "}
              {summary.peakModel.totalTokens.toLocaleString("en")} tokens
            </>
          )}
        </li>
        <li>Cost: unavailable. No pricing is set.</li>
      </ul>

      {summary.excludedRecordCount > 0 ? (
        <p className="usage-workspace__excluded" role="note">
          {summary.excludedRecordCount} durable record
          {summary.excludedRecordCount === 1 ? " was" : "s were"} excluded from these totals because
          this computer could not read them as consistent measurements.
        </p>
      ) : null}
    </SurfaceSection>
  );
}

/**
 * Cache efficiency for this host.
 *
 * Rates are drawn as meters as well as written out, because a ratio is easier
 * to compare at a glance than to read, and a reader who cannot see the meter
 * still gets the same numbers. Freshness and pacing sit beside the rates: a
 * high hit rate on contents nobody could refresh is not efficiency.
 */
function CacheSection({ stats }: { readonly stats: UsageCacheStats }) {
  if (stats.caches.length === 0 && stats.providerTokenCaches.length === 0) return null;
  const now = Date.now();
  return (
    <SurfaceSection label="Cache efficiency">
      {stats.caches.length === 0 ? null : (
        <div className="usage-table-scroll">
          <table aria-label="Cache hit and miss rates on this computer" className="usage-table">
            <thead>
              <tr>
                <th scope="col">Cache</th>
                <th scope="col">Hits</th>
                <th scope="col">Misses</th>
                <th scope="col">Hit rate</th>
                <th scope="col">Miss rate</th>
                <th scope="col">Last refresh</th>
                <th scope="col">Refresh pacing</th>
              </tr>
            </thead>
            <tbody>
              {stats.caches.map((cache) => (
                <tr key={cache.key}>
                  <th scope="row">{cache.label}</th>
                  <td>{cache.hitCount.toLocaleString("en")}</td>
                  <td>{cache.missCount.toLocaleString("en")}</td>
                  <td>
                    <RateMeter label={`${cache.label} hit rate`} ratio={cache.hitRatio} />
                  </td>
                  <td>
                    <RateMeter
                      label={`${cache.label} miss rate`}
                      ratio={cache.hitRatio === undefined ? undefined : 1 - cache.hitRatio}
                    />
                  </td>
                  <td>{freshnessWords(cache.lastRefreshAt, cache.stalenessMs)}</td>
                  <td>{pacingWords(cache.failureStreak, cache.retryAt, now)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h3 className="usage-workspace__subheading">Provider prompt cache</h3>
      {stats.providerTokenCaches.length === 0 ? (
        <p className="usage-workspace__note">
          No provider reported prompt-cache tokens in this range, so reuse is unavailable rather
          than zero.
        </p>
      ) : (
        <>
          <p className="usage-workspace__note">
            Reads as a share of reported cache traffic:{" "}
            <RateMeter label="Cache traffic read share" ratio={stats.tokenCacheHitRatio} />
          </p>
          <p className="usage-workspace__note">
            Read share divides reads by reads plus writes. The input cache hit rate divides reads by
            all input, including uncached tokens. Missing counts stay unknown.
          </p>
          <div className="usage-table-scroll">
            <table aria-label="Provider prompt cache reuse" className="usage-table">
              <thead>
                <tr>
                  <th scope="col">Provider instance</th>
                  <th scope="col">Requests</th>
                  <th scope="col">Cache read tokens</th>
                  <th scope="col">Cache write tokens</th>
                  <th scope="col">Read share</th>
                </tr>
              </thead>
              <tbody>
                {stats.providerTokenCaches.map((provider) => (
                  <tr key={provider.providerInstanceId}>
                    <th scope="row">
                      <UsageName kind="provider" id={provider.providerInstanceId} />
                    </th>
                    <td>{provider.requestCount.toLocaleString("en")}</td>
                    <td>{provider.cacheReadInputTokens?.toLocaleString("en") ?? "Unknown"}</td>
                    <td>{provider.cacheWriteInputTokens?.toLocaleString("en") ?? "Unknown"}</td>
                    <td>
                      <RateMeter
                        label={`${provider.providerInstanceId} cache traffic read share`}
                        ratio={provider.hitRatio}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="usage-workspace__note">
        Hit and miss counts are what this computer has observed since it started, so they begin
        again after a restart. Prompt-cache tokens come from the requests in the selected range.
      </p>
    </SurfaceSection>
  );
}

function RateMeter(props: { readonly label: string; readonly ratio: number | undefined }) {
  if (props.ratio === undefined) return <span data-unavailable="true">Unavailable</span>;
  const percent = formatCacheHit(props.ratio);
  return (
    <>
      <meter aria-label={props.label} max={1} min={0} value={props.ratio} /> <span>{percent}</span>
    </>
  );
}

function freshnessWords(
  lastRefreshAt: string | undefined,
  stalenessMs: number | undefined,
): string {
  if (lastRefreshAt === undefined) return "Never refreshed";
  const age =
    stalenessMs === undefined
      ? ""
      : ` · ${Math.round(stalenessMs / 1000).toLocaleString("en")}s old`;
  return `${new Date(lastRefreshAt).toLocaleString()}${age}`;
}

function pacingWords(failureStreak: number, retryAt: string | undefined, now: number): string {
  if (failureStreak === 0) return "Not paced";
  const streak = `${failureStreak} failure${failureStreak === 1 ? "" : "s"} in a row`;
  if (retryAt === undefined) return `${streak} · next read may retry`;
  const seconds = Math.max(0, Math.round((new Date(retryAt).getTime() - now) / 1000));
  return `${streak} · automatic retry in ${seconds.toLocaleString("en")}s; refresh still works`;
}

function TotalItem(props: {
  readonly label: string;
  readonly value: number | undefined;
  readonly suffix?: string;
}) {
  return (
    <div className="usage-workspace__total">
      <dt>{props.label}</dt>
      <dd data-unavailable={props.value === undefined ? "true" : "false"}>
        {props.value === undefined
          ? "Unavailable"
          : `${props.value.toLocaleString("en")}${props.suffix ?? ""}`}
      </dd>
    </div>
  );
}

function EmptySection({ scanTruncated }: { readonly scanTruncated: boolean }) {
  // A capped scan that surfaced nothing readable is not the same as an empty
  // range, and saying so would be a confident false claim about the host's
  // records.
  if (scanTruncated) {
    return (
      <SurfaceSection label="Usage unread">
        <OctantEmpty
          layout="line"
          detail="This range holds more records than one read returns, and none of the records read carried usage that could be shown. Narrow the range or the filters to read the rest — this is not a report that the range is empty."
          title="Range not fully read"
        />
      </SurfaceSection>
    );
  }
  return (
    <SurfaceSection label="No usage">
      <OctantEmpty
        layout="line"
        detail="No usage has been recorded for this range. Providers that report token facts populate this view after their first reconciled request; a runtime that reports no token details still appears here as request activity with usage marked unavailable."
        title="No usage in this range"
      />
    </SurfaceSection>
  );
}

function BreakdownSection(props: {
  readonly groups: ReadonlyArray<UsageBreakdownGroup>;
  readonly isNarrow: boolean;
}) {
  if (props.groups.length === 0) return null;
  return (
    <SurfaceSection label="Breakdown">
      {props.groups.map((group) => (
        <div className="usage-workspace__breakdown" key={group.dimension}>
          <h3 className="usage-workspace__subheading">{DIMENSION_WORDS[group.dimension]}</h3>
          <div className="usage-table-scroll">
            <table
              className={`usage-table${props.isNarrow ? " usage-table--narrow" : ""}`}
              aria-label={`Usage by ${DIMENSION_WORDS[group.dimension].toLowerCase()}`}
            >
              <thead>
                <tr>
                  <th scope="col">{DIMENSION_WORDS[group.dimension]}</th>
                  <th scope="col">Requests</th>
                  <th scope="col">Input tokens</th>
                  <th scope="col">Output tokens</th>
                  {group.dimension === "context-category" ? (
                    <th scope="col">Planned tokens</th>
                  ) : null}
                  <th scope="col">Without reported usage</th>
                </tr>
              </thead>
              <tbody>
                {group.rows.map((row) => (
                  <tr data-availability={row.availability} key={`${group.dimension}-${row.key}`}>
                    <th scope="row">
                      {row.availability === "recorded" &&
                      ["provider", "project", "thread"].includes(group.dimension) ? (
                        <UsageName kind={group.dimension} id={row.key} />
                      ) : group.dimension === "mode" ? (
                        (THREAD_TYPE_OPTIONS.find((option) => option.id === row.key)?.label ??
                        row.label)
                      ) : (
                        row.label
                      )}
                    </th>
                    <td>{row.requestCount}</td>
                    <td>{row.inputTokens.toLocaleString("en")}</td>
                    <td>{row.outputTokens.toLocaleString("en")}</td>
                    {group.dimension === "context-category" ? (
                      <td>{(row.plannedTokens ?? 0).toLocaleString("en")}</td>
                    ) : null}
                    <td>{row.unavailableRequestCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {group.truncated ? (
            <p className="usage-workspace__note">
              Showing the highest-usage rows. Narrow the filters to see more.
            </p>
          ) : null}
        </div>
      ))}
      <p className="usage-workspace__note">
        Context category totals describe the planned composition of each request, not
        provider-reported per-category actuals.
      </p>
    </SurfaceSection>
  );
}

function DetailSection(props: {
  readonly rows: ReadonlyArray<UsageDetailRow>;
  readonly truncated: boolean;
  readonly onOpenSubject?: (subjectType: string, subjectId: string) => void;
}) {
  if (props.rows.length === 0) return null;
  return (
    <SurfaceSection label="Request detail">
      <div className="usage-table-scroll">
        <table aria-label="Usage request detail" className="usage-table">
          <thead>
            <tr>
              <th scope="col">Observed</th>
              <th scope="col">Computer</th>
              <th scope="col">Provider</th>
              <th scope="col">Model</th>
              <th scope="col">Thread type</th>
              <th scope="col">Project</th>
              <th scope="col">Thread</th>
              <th scope="col">Request shape</th>
              <th scope="col">Measurement</th>
              <th scope="col">Planned input</th>
              <th scope="col">Actual input</th>
              <th scope="col">Output</th>
              <th scope="col">Variance</th>
              <th scope="col">Categories</th>
            </tr>
          </thead>
          <tbody>
            {props.rows.map((row) => (
              <tr key={row.reconciliationId}>
                <th scope="row">{row.observedAt}</th>
                <td>{row.hostId}</td>
                <td>
                  <UsageName kind="provider" id={row.providerInstanceId} />
                </td>
                <td title={row.modelId}>{readableModelId(row.modelId)}</td>
                <td>{row.mode === undefined ? "Unavailable" : THREAD_LABEL[row.mode]}</td>
                <td>
                  {row.projectId === undefined ? (
                    "Unavailable"
                  ) : (
                    <UsageName kind="project" id={row.projectId} />
                  )}
                </td>
                <td>
                  {(() => {
                    const subjectId = row.subjectId;
                    // Only a thread opens from here; a Project's own spend names its Project.
                    if (
                      props.onOpenSubject === undefined ||
                      subjectId === null ||
                      !row.subjectType.endsWith("-thread")
                    ) {
                      return <UsageName kind={row.subjectType} id={subjectId} />;
                    }
                    return (
                      <OctantButton
                        onClick={() => props.onOpenSubject?.(row.subjectType, subjectId)}
                        type="button"
                        variant="ghost"
                      >
                        <UsageName kind={row.subjectType} id={subjectId} />
                      </OctantButton>
                    );
                  })()}
                </td>
                <td>{row.requestShape}</td>
                <td>{QUALITY_WORDS[row.quality]}</td>
                <td>{row.plannedInputTokens?.toLocaleString("en") ?? "Unavailable"}</td>
                <td>{row.inputTokens.toLocaleString("en")}</td>
                <td>{row.outputTokens.toLocaleString("en")}</td>
                <td>{row.varianceTokens?.toLocaleString("en") ?? "Unavailable"}</td>
                <td>
                  {row.attribution.map((entry) => entry.category).join(", ") || "Unavailable"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {props.truncated ? (
        <p className="usage-workspace__note">
          Showing the latest requests. Narrow the range or filters to see older ones.
        </p>
      ) : null}
    </SurfaceSection>
  );
}

function HostSection({ hosts }: { readonly hosts: ReadonlyArray<UsageHostCoverage> }) {
  return (
    <SurfaceSection label="Contributing computers">
      {hosts.length === 0 ? (
        <p className="usage-workspace__note" role="note">
          No computer contributed usage in this range.
        </p>
      ) : (
        <ul className="usage-workspace__hosts">
          {hosts.map((host) => (
            <li data-status={host.status} key={host.hostId}>
              <span className="usage-workspace__host-id">{host.hostId}</span>
              <span>
                {host.requestCount} request{host.requestCount === 1 ? "" : "s"}
              </span>
              <span>
                {host.status === "stale"
                  ? "Stale · last synchronized "
                  : "Contributing · last seen "}
                {host.lastObservedAt}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="usage-workspace__note">
        This computer reports only its own usage. Other computers are left out until multi-computer
        composition is authorized, so an absent computer is not a computer with zero usage.
      </p>
    </SurfaceSection>
  );
}

function AttributionSourceSection({
  sources,
}: {
  readonly sources: ReadonlyArray<UsageDimensionSource>;
}) {
  return (
    <SurfaceSection label="What this computer can attribute">
      <dl className="usage-workspace__sources">
        {sources.map((source) => (
          <div data-status={source.status} key={source.dimension}>
            <dt>
              {DIMENSION_WORDS[source.dimension]}
              <span className="usage-workspace__source-status">
                {SOURCE_STATUS_WORDS[source.status]}
              </span>
            </dt>
            <dd>{source.detail}</dd>
          </div>
        ))}
      </dl>
    </SurfaceSection>
  );
}

function rangeFor(preset: RangePreset): Record<string, string> {
  if (preset === "all") return {};
  const days = preset === "7d" ? 7 : preset === "30d" ? 30 : 90;
  const from = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return { from: from.toISOString() };
}

function resolveTimeZone(): string {
  const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return resolved === undefined || resolved.trim() === "" ? "UTC" : resolved;
}

/**
 * Thread figures from the usage query the composer already uses. A failed
 * read leaves the last answer for the same filter, so a dropped request does
 * not blank a table that was already honest.
 */
function useUsageTurnMetrics(
  client: Pick<UsageClient, "query"> | undefined,
  filter: UsageQueryFilter,
): TurnMetricsSummary | undefined {
  const [summary, setSummary] = useState<TurnMetricsSummary | undefined>(undefined);
  const [forFilter, setForFilter] = useState<string | undefined>(undefined);
  const key = usageFilterKey(filter);
  useEffect(() => {
    if (client === undefined) return;
    let cancelled = false;
    void client
      .query({ filter, limit: 1 })
      .then((response) => {
        if (cancelled) return;
        setSummary(response.turnMetrics);
        setForFilter(key);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [client, filter, key]);
  if (client === undefined || forFilter !== key) return undefined;
  return summary;
}

function usageFilterKey(filter: UsageQueryFilter): string {
  return [
    filter.providerInstanceId,
    filter.modelId,
    filter.subjectAggregateType,
    filter.subjectAggregateId,
    filter.mode,
    filter.projectId,
    filter.requestShape,
    filter.category,
    filter.hostId,
    filter.quality,
    filter.from,
    filter.to,
  ].join("\u0000");
}

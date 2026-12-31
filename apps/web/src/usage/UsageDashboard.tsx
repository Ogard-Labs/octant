import { OctantEmpty } from "../ui/base/OctantEmpty";
import {
  UsageName,
  usageKindLabel,
  useUsageModelFilter,
  useFilterableUsageNames,
} from "./UsageName";
import { useSettingsDisplay } from "../privacy/displayMask";
import type {
  UsageExportFormat,
  UsageQueryFilter,
  UsageQueryResponse,
  UsageTopConsumer,
} from "@octant/contracts/usage-rpc";
import { UsageQualityLine, TOKEN_COUNT_WORDS } from "./UsageQualityLine";
import type { ContextEntryCategory } from "@octant/contracts/context";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts/providers";
import type { UsageClient } from "@octant/client-runtime/usage-client";
import { ChevronDown, ChevronUp, Download, Filter, RefreshCw, Trash2 } from "../ui/icons";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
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
import { UsageScale } from "./UsageScale";
import { SurfaceHeader, SurfaceSection } from "../surface/SurfaceHeader";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { OctantInput } from "../ui/base/OctantInput";
import { THREAD_SCOPE_FILTER_OPTIONS } from "../shell/threadScopeLabels";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { SettingsEmptyRow, SettingsFold } from "../settings/primitives";
import "../styles/usage.css";
import { LatencyStatsSection } from "./LatencyStatsSection";
import { UsageThreadMetrics } from "./UsageThreadMetrics";
import { absoluteTimeFormatter, relativeTimeLabel } from "../lib/relativeTime";
import { displayModelName } from "../providers/providerModelLabel";
import { compactTokens, formatDay } from "./usageHistoryPresentation";
import { OctantAlert } from "../ui/base/OctantAlert";

export interface UsageDashboardProps {
  readonly client: UsageClient;
  readonly showHeading?: boolean;
  readonly sourceControl?: ReactNode;
  /** Which Projects the numbers cover, when they do not cover them all. */
  readonly scope?: string | undefined;
}

type DashboardStatus = "loading" | "ready" | "error";
type ActivityView = "daily" | "weekly" | "cumulative";

const VIEWING_TIME_ZONE =
  Intl.DateTimeFormat().resolvedOptions().timeZone.trim() === ""
    ? "UTC"
    : Intl.DateTimeFormat().resolvedOptions().timeZone;

const QUALITY_OPTIONS: ReadonlyArray<{ readonly value: string; readonly label: string }> = [
  { value: "", label: "Any" },
  ...Object.entries(TOKEN_COUNT_WORDS).map(([value, label]) => ({ value, label })),
];

const CATEGORY_OPTIONS: ReadonlyArray<{
  readonly value: ContextEntryCategory;
  readonly label: string;
}> = [
  { value: "provider-framing", label: "Provider framing" },
  { value: "octant-policy", label: "Octant policy" },
  { value: "user-instructions", label: "User instructions" },
  { value: "person-instructions", label: "Your instructions" },
  { value: "project-instructions", label: "Project instructions" },
  { value: "orchestration-instructions", label: "Orchestration" },
  { value: "review-flows", label: "Review flows" },
  { value: "person-memory", label: "Person memory" },
  { value: "project-memory", label: "Project memory" },
  { value: "conversation", label: "Conversation" },
  { value: "current-request", label: "Current request" },
  { value: "workspace-context", label: "Workspace context" },
  { value: "extension-instructions", label: "Extension instructions" },
  { value: "octant-tools", label: "Octant tools" },
  { value: "mcp", label: "MCP" },
  { value: "tool-results", label: "Tool results" },
  { value: "subagent-results", label: "Agent results" },
  { value: "reserves", label: "Reserves" },
];

const FILTER_KEYS: ReadonlyArray<keyof UsageQueryFilter> = [
  "providerInstanceId",
  "modelId",
  "hostId",
  "mode",
  "projectId",
  "subjectAggregateId",
  "requestShape",
  "quality",
  "category",
  "from",
  "to",
];

export function UsageDashboard(props: UsageDashboardProps) {
  const display = useSettingsDisplay();
  const [status, setStatus] = useState<DashboardStatus>("loading");
  const [data, setData] = useState<UsageQueryResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>();
  const [filter, setFilter] = useState<UsageQueryFilter>({});
  // Clearing the filters mounts their fields anew, so text no filter held goes too.
  const [cleared, setCleared] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [activityView, setActivityView] = useState<ActivityView>("daily");
  const [confirmAction, setConfirmAction] = useState<
    | { readonly kind: "export"; readonly format: UsageExportFormat }
    | { readonly kind: "reset" }
    | { readonly kind: "retain" }
    | null
  >(null);
  const [actionMessage, setActionMessage] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const [connectionLatencyMs, setConnectionLatencyMs] = useState<number>();
  const mounted = useRef(false);
  const dataRef = useRef<UsageQueryResponse | null>(null);
  const requestSequence = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++requestSequence.current;
    const hasPriorData = dataRef.current !== null;
    if (hasPriorData) setRefreshing(true);
    else setStatus("loading");
    setErrorMessage(undefined);
    const startedAt = performance.now();
    try {
      const result = await props.client.query({
        filter,
        ...(filter.from === undefined && filter.to === undefined
          ? {}
          : { timeZone: VIEWING_TIME_ZONE }),
      });
      if (!mounted.current || requestId !== requestSequence.current) return;
      dataRef.current = result;
      setData(result);
      setConnectionLatencyMs(Math.max(0, performance.now() - startedAt));
      setRefreshing(false);
      setStatus("ready");
    } catch (error) {
      if (!mounted.current || requestId !== requestSequence.current) return;
      setErrorMessage(error instanceof Error ? error.message : "Cannot load usage data.");
      setRefreshing(false);
      setStatus(hasPriorData ? "ready" : "error");
    }
  }, [props.client, filter]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const unavailablePresent = data?.totals.unavailableCount ?? 0;
  const hasUnavailableUsage = unavailablePresent > 0;

  const runExport = useCallback(
    async (format: UsageExportFormat) => {
      try {
        const result = await props.client.export({ format, confirm: true, filter });
        const blob = new Blob([result.body], {
          type: format === "csv" ? "text/csv" : "application/json",
        });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `octant-usage.${format}`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
        setActionMessage(`Exported ${format.toUpperCase()} usage data.`);
      } catch (error) {
        setActionMessage(error instanceof Error ? error.message : "Export failed.");
      }
    },
    [props.client, filter],
  );

  const runReset = useCallback(async () => {
    try {
      const result = await props.client.reset({ confirm: true });
      setActionMessage(`Deleted all usage data: ${recordCount(result.purgedCount)}.`);
      await load();
    } catch (error) {
      setActionMessage(error instanceof Error ? error.message : "Usage data could not be deleted.");
    }
  }, [props.client, load]);

  const runRetain = useCallback(async () => {
    const olderThan = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    try {
      const result = await props.client.retain({ olderThan: olderThan as never, confirm: true });
      setActionMessage(`Deleted ${recordCount(result.purgedCount)} older than 30 days.`);
      await load();
    } catch (error) {
      setActionMessage(error instanceof Error ? error.message : "Usage data could not be deleted.");
    }
  }, [props.client, load]);

  if (status === "loading") {
    return (
      <section aria-label="Usage dashboard" aria-busy="true" className="usage-dashboard">
        {props.sourceControl === undefined ? null : (
          <div className="surface-toolbar">{props.sourceControl}</div>
        )}
        <p className="oct-row-detail usage-dashboard__status" role="status">
          Loading usage data…
        </p>
      </section>
    );
  }

  if (status === "error") {
    return (
      <section aria-label="Usage dashboard" className="usage-dashboard">
        {props.sourceControl === undefined ? null : (
          <div className="surface-toolbar">{props.sourceControl}</div>
        )}
        <OctantAlert onRetry={() => void load()} tone="danger">
          <p>{errorMessage === undefined ? null : display.label(errorMessage)}</p>
        </OctantAlert>
      </section>
    );
  }

  if (data === null) return null;

  const isEmpty = data.records.length === 0;
  const hasFilter = Object.keys(filter).length > 0;
  const activeFilterCount = FILTER_KEYS.filter(
    (key) => filter[key] !== undefined && filter[key] !== "",
  ).length;
  const activitySeries = activitySeriesFor(data, activityView);

  return (
    <section aria-busy={refreshing} aria-label="Usage dashboard" className="usage-dashboard">
      {props.showHeading === false ? null : <SurfaceHeader title="Usage" />}

      <div className="surface-toolbar">
        {props.sourceControl}
        <OctantButton
          aria-controls="usage-dashboard-filters"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen((current) => !current)}
          type="button"
          variant="ghost"
        >
          <Filter aria-hidden="true" size={16} />
          <span>Filters</span>
          {activeFilterCount === 0 ? null : (
            <span className="oct-meta usage-dashboard__filter-count">{activeFilterCount}</span>
          )}
          {filtersOpen ? (
            <ChevronUp aria-hidden="true" size={16} />
          ) : (
            <ChevronDown aria-hidden="true" size={16} />
          )}
        </OctantButton>
        <div className="usage-toolbar__end">
          {/* When it was read and how to take it away share the tabs' one
              toolbar; as a section and a footer line they sat loose between
              the tables and the delete group. */}
          <span className="oct-meta usage-dashboard__queried" title={queriedAtLabel(data.queryAt)}>
            Updated {relativeTimeLabel(data.queryAt)}
            {data.hasMore ? " · More data available" : ""}
          </span>
          <OctantMenu
            align="end"
            items={[
              { label: "Export CSV", value: "csv" },
              { label: "Export JSON", value: "json" },
            ]}
            onValueChange={(value) =>
              setConfirmAction({ kind: "export", format: value === "json" ? "json" : "csv" })
            }
            selectionMode="action"
            trigger={
              <>
                <Download aria-hidden="true" size={16} />
                <span>Export</span>
              </>
            }
            triggerClassName={octantButtonClassName({ variant: "ghost" })}
            triggerLabel="Export usage"
            value=""
          />
          <OctantButton
            aria-label="Refresh usage data"
            onClick={() => void load()}
            size="icon"
            type="button"
            variant="ghost"
          >
            <RefreshCw aria-hidden="true" size={16} />
          </OctantButton>
        </div>
      </div>

      <p className="usage-workspace__note">
        What Octant recorded for the requests it sent. Spending counts other work too.
      </p>
      {props.scope === undefined ? null : <p className="usage-workspace__note">{props.scope}</p>}

      <UsageFilters
        key={cleared}
        filter={filter}
        onChange={setFilter}
        open={filtersOpen}
        records={data?.records ?? []}
      />

      {actionMessage === undefined ? null : (
        <p className="oct-meta usage-dashboard__action-message" role="status">
          {display.label(actionMessage)}
        </p>
      )}
      {refreshing ? (
        <p className="oct-row-detail usage-dashboard__status" role="status">
          Refreshing usage data…
        </p>
      ) : null}
      {status === "ready" && errorMessage !== undefined ? (
        <OctantAlert onRetry={() => void load()} tone="danger">
          <p>{display.label(errorMessage)}</p>
        </OctantAlert>
      ) : null}

      {hasUnavailableUsage ? (
        <p className="usage-dashboard__unavailable-note" role="status">
          Some usage is unavailable or estimated.
          {display.enabled ? null : " It is labelled as such, never shown as zero cost."}
        </p>
      ) : null}

      <div className="usage-totals" role="group" aria-label="Summary totals">
        {/* How exact the requests are rides under the count it qualifies; on a
            line of its own it read as a stray note under all three totals. */}
        <UsageTotal label="Total requests" value={data.totals.totalRequests}>
          <UsageQualityLine
            counts={[
              [data.totals.exactCount, "exact"],
              [data.totals.estimatedCount, "estimated"],
              [data.totals.reconciledCount, "reconciled"],
              [data.totals.staleCount, "stale"],
              [data.totals.unavailableCount, "unavailable"],
            ]}
          />
        </UsageTotal>
        <UsageTotal label="Input tokens" value={data.totals.totalInputTokens} />
        <UsageTotal label="Output tokens" value={data.totals.totalOutputTokens} />
      </div>

      {data.turnMetrics === undefined || data.turnMetrics.turns.length === 0 ? null : (
        <UsageThreadMetrics
          scopedToThread={filter.subjectAggregateId !== undefined}
          summary={data.turnMetrics}
        />
      )}

      {isEmpty ? (
        data.turnMetrics === undefined || data.turnMetrics.turns.length === 0 ? (
          hasFilter ? (
            // Filters with no match keep the filters where they stand and say
            // so as every no-match in Settings does: one grey line as a
            // one-row group, the one way back as the link in it.
            <div className="settings-card-section settings-card-section--open">
              <SettingsEmptyRow>
                No usage matches.{" "}
                <OctantButton
                  onClick={() => {
                    setFilter({});
                    setCleared((count) => count + 1);
                  }}
                  type="button"
                  variant="link"
                >
                  Clear filters
                </OctantButton>
              </SettingsEmptyRow>
            </div>
          ) : props.showHeading === false ? (
            <div className="settings-card-section settings-card-section--open">
              <SettingsEmptyRow>
                {props.scope === undefined
                  ? "No usage recorded yet. It appears after an agent completes a provider request."
                  : "No usage from the Projects open in this window."}
              </SettingsEmptyRow>
            </div>
          ) : (
            <OctantEmpty
              layout="line"
              detail="Usage appears after an agent completes a provider request."
              title="No usage recorded yet"
            />
          )
        ) : null
      ) : (
        <>
          <ActivitySection
            view={activityView}
            onViewChange={setActivityView}
            series={activitySeries}
          />

          {data.topConsumers.length > 0 ? (
            <TopConsumersSection consumers={data.topConsumers} />
          ) : null}

          {data.byProvider.length > 0 ? (
            <SurfaceSection className="usage-dashboard__section" label="By provider">
              <div className="usage-dashboard__table-card">
                <table
                  className="usage-dashboard__table usage-dashboard__table--two-labels"
                  aria-label="Usage by provider"
                >
                  <thead>
                    <tr>
                      <th scope="col">Provider</th>
                      <th scope="col">Model</th>
                      <th scope="col">Requests</th>
                      <th scope="col">Input tokens</th>
                      <th scope="col">Output tokens</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byProvider.map((row) => (
                      <tr key={`${row.providerInstanceId}/${row.modelId}`}>
                        <td>
                          <UsageName kind="provider" id={row.providerInstanceId} />
                        </td>
                        <td className="usage-dashboard__subject" title={display.label(row.modelId)}>
                          {displayModelName(row.modelId, display.label)}
                        </td>
                        <td>{row.requestCount}</td>
                        <td>{formatNumber(row.totalInputTokens)}</td>
                        <td>{formatNumber(row.totalOutputTokens)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SurfaceSection>
          ) : null}

          {data.byCategory.length > 0 ? (
            <SurfaceSection className="usage-dashboard__section" label="By category">
              <div className="usage-dashboard__table-card">
                <table className="usage-dashboard__table" aria-label="Usage by category">
                  <thead>
                    <tr>
                      <th scope="col">Category</th>
                      <th scope="col">Planned tokens</th>
                      <th scope="col">Entries</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byCategory.map((row) => (
                      <tr key={row.category}>
                        <td>{row.category}</td>
                        <td>{formatNumber(row.plannedTokens)}</td>
                        <td>{row.entryCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SurfaceSection>
          ) : null}
        </>
      )}

      <SettingsFold className="usage-dashboard__operational-details" title="Operational details">
        <div
          aria-label="Operational metrics"
          className="usage-dashboard__operational-metrics"
          role="group"
        >
          <OperationalMetric label="Reasoning tokens" value={data.totals.totalReasoningTokens} />
          <OperationalMetric
            label="Cache read tokens"
            value={data.totals.totalCacheReadInputTokens}
          />
          <OperationalMetric
            label="Cache write tokens"
            value={data.totals.totalCacheWriteInputTokens}
          />
          <OperationalMetric
            label="Provider execution time"
            suffix=" ms"
            value={data.totals.totalProviderExecutionDurationMs}
          />
        </div>
        <LatencyStatsSection
          className="usage-dashboard__section"
          connectionLatencyMs={connectionLatencyMs}
          latencyStats={data.latencyStats}
        />
      </SettingsFold>

      <UsageControls
        onReset={() => setConfirmAction({ kind: "reset" })}
        onRetain={() => setConfirmAction({ kind: "retain" })}
      />

      <OctantDialogPresence>
        {confirmAction !== null ? (
          <ConfirmDialog
            action={confirmAction}
            onCancel={() => setConfirmAction(null)}
            onConfirm={async () => {
              const action = confirmAction;
              setConfirmAction(null);
              if (action.kind === "export") {
                await runExport(action.format);
              } else if (action.kind === "reset") {
                await runReset();
              } else {
                await runRetain();
              }
            }}
          />
        ) : null}
      </OctantDialogPresence>
    </section>
  );
}

function activitySeriesFor(
  data: UsageQueryResponse,
  view: ActivityView,
): ReadonlyArray<{
  readonly label: string;
  readonly input: number;
  readonly output: number;
  readonly requests: number;
}> {
  if (view === "daily") {
    return data.byDay.map((bucket) => ({
      label: shortDate(bucket.bucketStart),
      input: bucket.inputTokens,
      output: bucket.outputTokens,
      requests: bucket.requestCount,
    }));
  }
  if (view === "weekly") {
    return data.byWeek.map((bucket) => ({
      label: shortDate(bucket.bucketStart),
      input: bucket.inputTokens,
      output: bucket.outputTokens,
      requests: bucket.requestCount,
    }));
  }
  return data.cumulative.map((point) => ({
    label: shortDate(point.bucketStart),
    input: point.cumulativeInputTokens,
    output: point.cumulativeOutputTokens,
    requests: point.cumulativeRequests,
  }));
}

function shortDate(timestamp: string): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

/** Every stamp on the Usage page is in the app's one date style. */
function queriedAtLabel(timestamp: string): string {
  return absoluteTimeFormatter.format(new Date(timestamp));
}

interface UsageFiltersProps {
  readonly filter: UsageQueryFilter;
  readonly onChange: (filter: UsageQueryFilter) => void;
  readonly open: boolean;
  readonly records: UsageQueryResponse["records"];
}

function UsageFilters({ filter, onChange, open, records }: UsageFiltersProps) {
  const names = useFilterableUsageNames();
  const display = useSettingsDisplay();
  // What the fields offer: everything this window has a name for and may read,
  // and the models and kinds of request in the records on screen.
  const providers = namedChoices(names, /^provider\//, display.label);
  const projects = namedChoices(names, /^project\//, display.label);
  const threads = namedChoices(names, /^thread\.[a-z]+\//, display.label);
  const models = plainChoices(
    records.map((record) => record.modelId),
    display.label,
  );
  const requestKinds = plainChoices(
    records.map((record) => record.requestShape),
    (kind) => display.label(usageKindLabel(kind)),
  );
  const model = useUsageModelFilter(filter.modelId);
  const [rangeError, setRangeError] = useState<string>();
  const [nameError, setNameError] = useState<string>();
  const update = <K extends keyof UsageQueryFilter>(
    key: K,
    value: UsageQueryFilter[K] | undefined,
  ) => {
    const next = { ...filter };
    if (value === undefined || value === "") delete next[key];
    else next[key] = value;
    onChange(next);
  };
  const clear = (...keys: ReadonlyArray<keyof UsageQueryFilter>) => {
    const next = { ...filter };
    for (const key of keys) delete next[key];
    onChange(next);
  };
  const updateDate = (key: "from" | "to", value: string) => {
    const next = { ...filter };
    const encoded = value === "" ? undefined : dateInputToUtc(value, key === "to");
    if (value !== "" && encoded === undefined) {
      setRangeError("Enter a valid calendar date.");
      return;
    }
    if (encoded === undefined) delete next[key];
    else next[key] = encoded as UsageQueryFilter[typeof key];
    if (next.from !== undefined && next.to !== undefined && next.from > next.to) {
      setRangeError("From date must be on or before the to date.");
      return;
    }
    setRangeError(undefined);
    onChange(next);
  };
  return (
    <div
      aria-label="Usage filters"
      className="usage-dashboard__filters"
      hidden={!open}
      id="usage-dashboard-filters"
      role="group"
    >
      <label className="usage-dashboard__field">
        <span>From date</span>
        <OctantInput
          aria-label="Usage from date"
          className="usage-dashboard__text-input window-no-drag"
          onChange={(event) => updateDate("from", event.currentTarget.value)}
          type="date"
          value={dateInputValue(filter.from)}
        />
      </label>
      <label className="usage-dashboard__field">
        <span>To date</span>
        <OctantInput
          aria-label="Usage to date"
          className="usage-dashboard__text-input window-no-drag"
          onChange={(event) => updateDate("to", event.currentTarget.value)}
          type="date"
          value={dateInputValue(filter.to)}
        />
      </label>
      <label className="usage-dashboard__field">
        <span>Provider</span>
        <NamedFilterInput
          ariaLabel="Filter by provider instance id"
          choices={providers}
          onChange={(value) =>
            update("providerInstanceId", value as ProviderInstanceId | undefined)
          }
          onProblem={setNameError}
          thing="provider"
          placeholder="Any provider"
          value={filter.providerInstanceId}
        />
      </label>
      <label className="usage-dashboard__field">
        <span>Model</span>
        <OctantInput
          aria-label="Filter by model id"
          className="usage-dashboard__text-input window-no-drag"
          onChange={
            model.readOnly
              ? undefined
              : (event) =>
                  update(
                    "modelId",
                    event.currentTarget.value.trim() === ""
                      ? undefined
                      : (event.currentTarget.value.trim() as ProviderModelId),
                  )
          }
          list="usage-filter-models"
          placeholder="Any model"
          type="search"
          {...model}
        />
        <datalist id="usage-filter-models">
          {models.map((choice) => (
            <option key={choice.id} value={choice.id} />
          ))}
        </datalist>
      </label>
      <label className="usage-dashboard__field">
        <span>Thread scope</span>
        <OctantSelectField
          aria-label="Filter by thread scope"
          className="usage-dashboard__select window-no-drag"
          onValueChange={(value) =>
            update("mode", value === "" ? undefined : (value as UsageQueryFilter["mode"]))
          }
          options={THREAD_SCOPE_FILTER_OPTIONS}
          value={filter.mode ?? ""}
        />
      </label>
      <label className="usage-dashboard__field">
        <span>Project</span>
        <NamedFilterInput
          ariaLabel="Filter by project id"
          choices={projects}
          knownOnly
          onChange={(value) => update("projectId", value)}
          onProblem={setNameError}
          thing="Project"
          placeholder="Any Project"
          value={filter.projectId}
        />
      </label>
      <label className="usage-dashboard__field">
        <span>Thread</span>
        <NamedFilterInput
          ariaLabel="Filter by thread id"
          choices={threads}
          onChange={(value) => {
            if (value === undefined) {
              clear("subjectAggregateType", "subjectAggregateId");
              return;
            }
            onChange({ ...filter, subjectAggregateId: value });
          }}
          onProblem={setNameError}
          thing="thread"
          placeholder="Any thread"
          value={filter.subjectAggregateId}
        />
      </label>
      <label className="usage-dashboard__field">
        <span>Kind of request</span>
        <NamedFilterInput
          ariaLabel="Filter by request shape"
          choices={requestKinds}
          onChange={(value) => update("requestShape", value)}
          onProblem={setNameError}
          thing="kind of request"
          placeholder="Any kind"
          value={filter.requestShape}
        />
      </label>
      <label className="usage-dashboard__field">
        <span>Token count</span>
        <OctantSelectField
          aria-label="Filter by measurement quality"
          className="usage-dashboard__select window-no-drag"
          onValueChange={(value) =>
            update("quality", value === "" ? undefined : (value as UsageQueryFilter["quality"]))
          }
          options={QUALITY_OPTIONS.map((option) => ({
            id: option.value,
            label: option.label,
          }))}
          value={filter.quality ?? ""}
        />
      </label>
      <label className="usage-dashboard__field">
        <span>Category</span>
        <OctantSelectField
          aria-label="Filter by context category"
          className="usage-dashboard__select window-no-drag"
          onValueChange={(value) =>
            update("category", value === "" ? undefined : (value as ContextEntryCategory))
          }
          options={[
            { id: "", label: "All categories" },
            ...CATEGORY_OPTIONS.map((option) => ({
              id: option.value,
              label: option.label,
            })),
          ]}
          value={filter.category ?? ""}
        />
      </label>
      {[rangeError, nameError].map((problem) =>
        problem === undefined ? null : (
          /* ui-boundary-exception: inline-field-error */
          <p className="usage-dashboard__filter-error" key={problem} role="alert">
            {problem}
          </p>
        ),
      )}
    </div>
  );
}

interface FilterChoice {
  readonly id: string;
  readonly name: string;
}

/** The named things of one kind; `prefix` is what stands before the id in their keys. */
function namedChoices(
  names: ReadonlyMap<string, string>,
  prefix: RegExp,
  label: (text: string) => string,
): ReadonlyArray<FilterChoice> {
  const found = [...names]
    .filter(([key]) => prefix.test(key))
    .map(([key, name]) => ({ id: key.replace(prefix, ""), name: label(name) }));
  // Two things of one name are told apart, or choosing by name would pick one.
  return found.map((choice) =>
    found.some((other) => other.id !== choice.id && other.name === choice.name)
      ? { id: choice.id, name: `${choice.name} (${choice.id.slice(0, 8)})` }
      : choice,
  );
}

function plainChoices(
  values: ReadonlyArray<string>,
  label: (text: string) => string,
): ReadonlyArray<FilterChoice> {
  return [...new Set(values)].toSorted().map((id) => ({ id, name: label(id) }));
}

/**
 * A field that offers what exists by name and still takes an ID typed whole.
 * A name is applied as soon as it is complete, which is also how a pick from
 * the list arrives; any other text waits for Enter or for the field to be left,
 * so a half-typed name is never asked for.
 */
function NamedFilterInput(props: {
  readonly ariaLabel: string;
  readonly choices: ReadonlyArray<FilterChoice>;
  /** Whether only what is offered may be asked for; the host refuses the rest. */
  readonly knownOnly?: boolean;
  readonly onChange: (value: string | undefined) => void;
  readonly onProblem: (problem: string | undefined) => void;
  readonly placeholder: string;
  /** What the field names, in the sentence that says none has the typed name. */
  readonly thing: string;
  readonly value: string | undefined;
}) {
  const listId = useId();
  const [typed, setTyped] = useState<string>();
  const [unknown, setUnknown] = useState(false);
  const report = (problem: boolean) => {
    setUnknown(problem);
    props.onProblem(problem ? `No ${props.thing} here has that name.` : undefined);
  };
  const choiceOf = (text: string) => {
    const wanted = text.trim().toLocaleLowerCase();
    return props.choices.find(
      (choice) => choice.name.toLocaleLowerCase() === wanted || choice.id === text.trim(),
    );
  };
  const commit = () => {
    if (typed === undefined) return;
    const text = typed.trim();
    const id = text === "" ? undefined : choiceOf(text)?.id;
    // An ID has no spaces in it, so other text is a name nothing here has.
    if (text !== "" && id === undefined && (props.knownOnly === true || /\s/.test(text))) {
      report(true);
      return;
    }
    setTyped(undefined);
    const next = text === "" ? undefined : (id ?? text);
    if (next !== props.value) props.onChange(next);
  };
  return (
    <>
      <OctantInput
        aria-invalid={unknown || undefined}
        aria-label={props.ariaLabel}
        className="usage-dashboard__text-input window-no-drag"
        list={listId}
        onBlur={commit}
        onChange={(event) => {
          const text = event.currentTarget.value;
          setTyped(text);
          if (unknown) report(false);
          const id = text.trim() === "" ? undefined : choiceOf(text)?.id;
          if ((text.trim() === "" || id !== undefined) && id !== props.value) props.onChange(id);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
        }}
        placeholder={props.placeholder}
        type="search"
        value={
          typed ??
          props.choices.find((choice) => choice.id === props.value)?.name ??
          props.value ??
          ""
        }
      />
      <datalist id={listId}>
        {props.choices.map((choice) => (
          <option key={choice.id} value={choice.name} />
        ))}
      </datalist>
    </>
  );
}

interface ActivitySectionProps {
  readonly view: ActivityView;
  readonly onViewChange: (view: ActivityView) => void;
  readonly series: ReadonlyArray<{
    readonly label: string;
    readonly input: number;
    readonly output: number;
    readonly requests: number;
  }>;
}

/** The room over the plot for the figure of its highest step. */
const ACTIVITY_TOP = 8;
const ACTIVITY_BASELINE = ACTIVITY_TOP + USAGE_PLOT_HEIGHT;
const ACTIVITY_COLUMNS = 27;

/**
 * Tokens for each day, week or running total, as bars of dots over the table
 * that gives the same figures. Up to a week's worth is labelled bar by bar;
 * past that the axis names the ends and the middle, and pointing at a bar
 * reads it out over the plot.
 */
function ActivityChart({
  series,
  view,
}: {
  readonly series: ActivitySectionProps["series"];
  readonly view: ActivityView;
}) {
  const chart = useRef<HTMLDivElement>(null);
  const width = useElementWidth(chart) ?? 700;
  const [readLabel, setReadLabel] = useState<string>();
  const first = series[0];
  const last = series.at(-1);
  if (first === undefined || last === undefined) return null;
  const steps = usageChartTicks(Math.max(...series.map((point) => point.input + point.output)));
  const top = steps.at(-1) ?? 1;
  // The ledger returns only populated UTC buckets. Position them by date
  // without allocating a row for every day in a long, sparse history.
  const start = Date.parse(first.label);
  const interval = (view === "weekly" ? 7 : 1) * 86_400_000;
  const slot = (day: string) => (Date.parse(day) - start) / interval;
  const count = slot(last.label) + 1;
  const plot = usagePlot(width, count, ACTIVITY_COLUMNS);
  const dense = count > 7 || plot.band < USAGE_DATE_ROOM;
  const dated = dense
    ? [0, Math.floor(count / 2), count - 1]
    : Array.from({ length: count }, (_, index) => index);
  const reports = new Map(series.map((point) => [point.label, point]));
  const missing = count - reports.size;
  const read = readLabel === undefined ? undefined : reports.get(readLabel);

  return (
    <div
      ref={chart}
      aria-hidden="true"
      className="usage-activity-chart"
      data-view={view}
      onPointerLeave={() => setReadLabel(undefined)}
    >
      <div className="usage-activity-chart__meta">
        <span>Total tokens</span>
        {read !== undefined ? (
          <span>
            {`${formatDay(read.label)} · ${formatNumber(read.input + read.output)} tokens · ${String(read.requests)} ${read.requests === 1 ? "request" : "requests"}`}
          </span>
        ) : dense && missing > 0 ? (
          <span>
            No report for {missing} {view === "weekly" ? "week" : "day"}
            {missing === 1 ? "" : "s"}
          </span>
        ) : null}
      </div>
      <svg
        className="usage-activity-chart__plot"
        height={ACTIVITY_BASELINE + (dense ? 28 : 46)}
        width={width}
      >
        <UsageScale
          baseline={ACTIVITY_BASELINE}
          figure={(step) => formatNumber(step)}
          plot={plot}
          steps={steps}
        />
        {series.map((point) => {
          const total = point.input + point.output;
          const left = usageBarLeft(plot, slot(point.label));
          return (
            <g
              className="usage-activity-chart__bar"
              data-quiet={(read !== undefined && point !== read) || undefined}
              key={point.label}
            >
              {/* A reported zero is a reading, so it stands as a line; a day
                  nobody reported has nothing. */}
              {total === 0 ? (
                <rect
                  className="usage-activity-chart__zero"
                  height={2}
                  width={plot.bar}
                  x={left}
                  y={ACTIVITY_BASELINE - 2}
                />
              ) : (
                <path
                  d={dotBarPath(plot.grid, dotRows(total / top, plot.rows), plot.columns)}
                  transform={`translate(${String(left)} ${String(ACTIVITY_BASELINE)})`}
                />
              )}
            </g>
          );
        })}
        {/* A day's place is as tall as the plot, so a low bar is as easy to point at. */}
        {series.map((point) => (
          <rect
            className="usage-activity-chart__day"
            height={USAGE_PLOT_HEIGHT}
            key={point.label}
            onPointerEnter={() => setReadLabel(point.label)}
            width={plot.band}
            x={plot.start + slot(point.label) * plot.band}
            y={ACTIVITY_TOP}
          />
        ))}
        {dated.map((index) => {
          const day = new Date(start + index * interval).toISOString().slice(0, 10);
          const point = reports.get(day);
          const place = usageDatePlace(plot, index, count - 1);
          return (
            <g key={day}>
              {dense ? null : (
                <text
                  className="usage-activity-chart__value"
                  data-missing={point === undefined || undefined}
                  y={ACTIVITY_BASELINE + 24}
                  {...place}
                >
                  {point === undefined ? "No report" : formatNumber(point.input + point.output)}
                </text>
              )}
              <text y={ACTIVITY_BASELINE + (dense ? 24 : 42)} {...place}>
                {formatDay(day)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function ActivitySection({ view, onViewChange, series }: ActivitySectionProps) {
  return (
    <section aria-label="Activity" className="surface-section usage-dashboard__section">
      <div className="usage-dashboard__section-header">
        <h2 className="oct-section-label">Activity</h2>
        <OctantToggleGroup<ActivityView>
          aria-label="Activity view"
          onValueChange={(value) => {
            const selected = value[0];
            if (selected !== undefined) onViewChange(selected);
          }}
          value={[view]}
        >
          <OctantToggleGroupItem value="daily">Daily</OctantToggleGroupItem>
          <OctantToggleGroupItem value="weekly">Weekly</OctantToggleGroupItem>
          <OctantToggleGroupItem value="cumulative">Cumulative</OctantToggleGroupItem>
        </OctantToggleGroup>
      </div>
      <div className="usage-dashboard__table-card">
        <ActivityChart series={series} view={view} />
        <table aria-label={`${view} activity`} className="usage-dashboard__table">
          <thead>
            <tr>
              <th scope="col">{view === "weekly" ? "Week of" : "Date"}</th>
              <th scope="col">Input tokens</th>
              <th scope="col">Output tokens</th>
              <th scope="col">Requests</th>
            </tr>
          </thead>
          <tbody>
            {series.map((point) => (
              <tr key={point.label}>
                <td>{formatDay(point.label)}</td>
                <td>{formatNumber(point.input)}</td>
                <td>{formatNumber(point.output)}</td>
                <td>{point.requests}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function TopConsumersSection({
  consumers,
}: {
  readonly consumers: ReadonlyArray<UsageTopConsumer>;
}) {
  return (
    <SurfaceSection
      className="usage-dashboard__section"
      label="Top consumers"
      note="Counted request by request, so a thread's figures can differ from those under Threads."
    >
      <div className="usage-dashboard__table-card">
        <table
          className="usage-dashboard__table usage-dashboard__table--two-labels usage-dashboard__table--consumers"
          aria-label="Top usage consumers"
        >
          <thead>
            <tr>
              <th scope="col">Kind</th>
              <th scope="col">Subject</th>
              <th scope="col">Requests</th>
              <th scope="col">Input tokens</th>
              <th scope="col">Output tokens</th>
            </tr>
          </thead>
          <tbody>
            {consumers.map((consumer) => (
              <tr key={`${consumer.subjectType}/${consumer.subjectId}`}>
                <td>{usageKindLabel(consumer.subjectType)}</td>
                <td className="usage-dashboard__subject">
                  <UsageName kind={consumer.subjectType} id={consumer.subjectId} />
                </td>
                <td>{consumer.requestCount}</td>
                <td>{formatNumber(consumer.inputTokens)}</td>
                <td>{formatNumber(consumer.outputTokens)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SurfaceSection>
  );
}

interface UsageControlsProps {
  readonly onReset: () => void;
  readonly onRetain: () => void;
}

/*
 * Erasure is its own group at the end of the page: two rows whose buttons
 * wear the one danger look, and the confirm they open says what is lost.
 * Export is in the page's toolbar, beside when the figures were read.
 */
function UsageControls(props: UsageControlsProps) {
  return (
    <div className="usage-dashboard__controls" role="group" aria-label="Usage data controls">
      <SurfaceSection className="usage-dashboard__section" label="Delete usage data">
        <ul className="surface-list">
          <li className="surface-row">
            <div className="surface-row__copy">
              <span className="oct-row-label">Older than 30 days</span>
              <span className="oct-row-detail">Keeps the last 30 days.</span>
            </div>
            <div className="surface-row__control">
              {/* These two delete records; they were styled exactly like the
                  Export buttons above them. */}
              <OctantButton onClick={props.onRetain} type="button" variant="destructive">
                <Trash2 aria-hidden="true" size={16} /> Delete older than 30 days
              </OctantButton>
            </div>
          </li>
          <li className="surface-row">
            <div className="surface-row__copy">
              <span className="oct-row-label">All usage data</span>
              <span className="oct-row-detail">
                Deletes every usage record. This cannot be undone.
              </span>
            </div>
            <div className="surface-row__control">
              <OctantButton onClick={props.onReset} type="button" variant="destructive">
                <Trash2 aria-hidden="true" size={16} /> Delete all usage data
              </OctantButton>
            </div>
          </li>
        </ul>
      </SurfaceSection>
    </div>
  );
}

interface ConfirmDialogProps {
  readonly action:
    | { readonly kind: "export"; readonly format: UsageExportFormat }
    | { readonly kind: "reset" }
    | { readonly kind: "retain" };
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

function ConfirmDialog({ action, onCancel, onConfirm }: ConfirmDialogProps) {
  const title =
    action.kind === "export"
      ? (`Export usage as ${action.format.toUpperCase()}?` as const)
      : action.kind === "reset"
        ? "Delete all usage data?"
        : "Delete usage data older than 30 days?";
  return (
    <OctantConfirmDialog
      title={title}
      confirmLabel={
        action.kind === "export"
          ? `Export ${action.format.toUpperCase()}`
          : action.kind === "reset"
            ? "Delete all usage data"
            : "Delete older than 30 days"
      }
      destructive={action.kind !== "export"}
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      {confirmMessageFor(action)}
    </OctantConfirmDialog>
  );
}

function confirmMessageFor(action: ConfirmDialogProps["action"]): string {
  if (action.kind === "export") {
    return `Includes no prompts, file contents, credentials, or account IDs.`;
  }
  if (action.kind === "reset") {
    return "Every usage record is deleted. This cannot be undone.";
  }
  return "Records older than 30 days are deleted. This cannot be undone.";
}

/** "1 record", "1,204 records". */
function recordCount(count: number): string {
  return `${formatNumber(count)} ${count === 1 ? "record" : "records"}`;
}

function UsageTotal(props: {
  readonly label: string;
  readonly value: number | undefined;
  readonly children?: ReactNode;
}) {
  return (
    <div className="usage-total">
      <span className="usage-total__value">
        {props.value === undefined ? "Unavailable" : formatNumber(props.value)}
      </span>
      <span className="oct-meta">{props.label}</span>
      {props.children}
    </div>
  );
}

function OperationalMetric(props: {
  readonly label: string;
  readonly value: number | undefined;
  readonly suffix?: string;
}) {
  return (
    <div className="surface-row usage-dashboard__operational-metric">
      <span className="oct-row-label">{props.label}</span>
      <span className="surface-row__control usage-dashboard__metric-value">
        {props.value === undefined
          ? "Unavailable"
          : `${formatNumber(props.value)}${props.suffix ?? ""}`}
      </span>
    </div>
  );
}

/** Every count on the Usage pages in one form: 950, 3.1K, 55.2K, 1.2M. */
function formatNumber(value: number): string {
  return compactTokens(value);
}

function dateInputValue(timestamp: string | undefined): string {
  if (timestamp === undefined) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: VIEWING_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(timestamp));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function dateInputToUtc(value: string, endOfDay: boolean): string | undefined {
  const parsed = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}`);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

export { formatNumber as formatUsageNumber };

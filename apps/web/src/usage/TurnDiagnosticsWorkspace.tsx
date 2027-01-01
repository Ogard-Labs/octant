import { toolDisplayName } from "@octant/domain/tool-kinds";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type {
  DiagnosticsPercentiles,
  ThreadRoute,
  ProviderInstance,
  TurnDiagnosticsBucketSize,
  TurnDiagnosticsReport,
  TurnFailureFacts,
  TurnStopReason,
  UsageQueryFilter,
} from "@octant/contracts";
import type { UsageClient } from "@octant/client-runtime/usage-client";
import { formatCacheHit } from "@octant/domain";
import { ChevronDown, ChevronUp, Copy, Filter, RefreshCw } from "../ui/icons";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { THREAD_SCOPE_FILTER_OPTIONS } from "../shell/threadScopeLabels";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { Surface, SurfaceHeader, SurfaceSection } from "../surface/SurfaceHeader";
import { DiagnosticsDashboardView } from "./DiagnosticsDashboardView";
import { HostHealthSection } from "./HostHealthSection";
import { UsageName } from "./UsageName";
import { useSettingsDisplay } from "../privacy/displayMask";
import { displayModelName } from "../providers/providerModelLabel";
import { formatDay } from "./usageHistoryPresentation";
import { absoluteTimeFormatter, relativeTimeLabel } from "../lib/relativeTime";
import { UsageBarTools } from "./UsageFigures";
import { UsageInfoMark } from "./UsageInfoMark";
import "./usageWorkspace.css";
import "./turnDiagnostics.css";
import { SettingsEmptyRow, SettingsFold } from "../settings/primitives";
import { formatDateTime } from "../theme/timestampFormat";

export interface TurnDiagnosticsWorkspaceProps {
  /** `hostHealth` adds the Host health section; without it the section is left out. */
  readonly client: Pick<UsageClient, "diagnostics"> & Partial<Pick<UsageClient, "hostHealth">>;
  readonly providers?: ReadonlyArray<ProviderInstance>;
  readonly sourceControl?: ReactNode;
  /** Which Projects the turns come from, when not from them all. */
  readonly scope?: string | undefined;
  readonly onBack?: () => void;
  /** Opens the thread a troubled turn belongs to. */
  readonly onOpenSubject?: (subjectType: string, subjectId: string) => void;
  /** Places day boundaries; defaults to the viewer's zone. */
  readonly timeZone?: string;
  /** Writes the report for offline analysis; defaults to the clipboard. */
  readonly copyText?: (text: string) => Promise<void>;
  readonly now?: () => number;
  /**
   * Inside another page (Settings): no page title or back button, and the
   * range, the filters, copy and refresh stand in that page's bar.
   */
  readonly embedded?: boolean;
}

/** The zone every time on the page is written in, the same one day buckets use. */
const TimeZoneContext = createContext("UTC");

function useWhen(): (timestamp: string) => string {
  const timeZone = useContext(TimeZoneContext);
  return (timestamp) => formatWhen(timestamp, timeZone);
}

/**
 * The same moment in a table cell, where the full style took three lines:
 * month, day and time, with the year only when it is not this year. The cell's
 * tooltip keeps the full style.
 */
function useShortWhen(): (timestamp: string) => string {
  const timeZone = useContext(TimeZoneContext);
  return (timestamp) => formatShortWhen(timestamp, timeZone, Date.now());
}

function formatShortWhen(timestamp: string, timeZone: string, now: number): string {
  const date = new Date(timestamp);
  try {
    const year = new Intl.DateTimeFormat("en", { year: "numeric", timeZone });
    return formatDateTime(date, {
      month: "short",
      day: "numeric",
      ...(year.format(date) === year.format(new Date(now)) ? {} : { year: "numeric" }),
      hour: "numeric",
      minute: "2-digit",
      timeZone,
    });
  } catch {
    return absoluteTimeFormatter.format(date);
  }
}

/**
 * When the report was read, which is a moment ago: the short style, whose year
 * shows only when it is not this year. In the full style the line carried a
 * year no reading on the page needed.
 */
function readAt(timestamp: string, timeZone: string): string {
  return formatShortWhen(timestamp, timeZone, Date.now());
}

/** The app's one date style (medium date, short time), in the page's zone. */
function formatWhen(timestamp: string, timeZone: string): string {
  try {
    return formatDateTime(timestamp, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    });
  } catch {
    return absoluteTimeFormatter.format(new Date(timestamp));
  }
}

type RangePreset = "24h" | "7d" | "30d" | "90d" | "all";

const RANGE_PRESETS: ReadonlyArray<{ readonly id: RangePreset; readonly label: string }> = [
  { id: "24h", label: "Last 24 hours" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "90d", label: "Last 90 days" },
  { id: "all", label: "All recorded turns" },
];

const PREVIOUS_WORDS: Readonly<Record<Exclude<RangePreset, "all">, string>> = {
  "24h": "24 hours before",
  "7d": "7 days before",
  "30d": "30 days before",
  "90d": "90 days before",
};

const RANGE_MS: Readonly<Record<Exclude<RangePreset, "all">, number>> = {
  "24h": 24 * 3_600_000,
  "7d": 7 * 86_400_000,
  "30d": 30 * 86_400_000,
  "90d": 90 * 86_400_000,
};

const STOP_WORDS: Readonly<Record<TurnStopReason, string>> = {
  "end-of-turn": "Finished",
  "max-tokens": "Cut at output limit",
  cancelled: "Stopped",
  failed: "Failed",
  waiting: "Left waiting",
};

const CATEGORY_WORDS: Readonly<Record<TurnFailureFacts["category"], string>> = {
  unavailable: "Provider unavailable",
  unauthenticated: "Not signed in",
  incompatible: "Incompatible runtime",
  unsupported: "Unsupported request",
  unauthorized: "Not authorized",
  interrupted: "Interrupted",
  "stale-resume": "Could not resume session",
  "invalid-configuration": "Invalid configuration",
  protocol: "Protocol error",
  "rate-limited": "Rate limited",
  "provider-failed": "Provider failed",
};

const PROCESS_WORDS: Readonly<Record<NonNullable<TurnFailureFacts["process"]>["kind"], string>> = {
  "spawn-failed": "could not start",
  exited: "exited",
  signaled: "was killed",
  "timed-out": "timed out",
  "version-mismatch": "wrong version",
  "confinement-denied": "blocked by the sandbox",
  "protocol-failed": "protocol broke",
  "authentication-failed": "sign-in failed",
  "cleanup-unconfirmed": "cleanup unconfirmed",
};

const RETRY_WORDS = {
  "rate-limited": "Rate limited",
  unavailable: "Endpoint unavailable",
  "stream-interrupted": "Stream broke off",
  "empty-completion": "Empty reply",
} as const;

const SUBJECT_TYPE: Readonly<Record<ThreadRoute, string>> = {
  [THREAD_ROUTE.text]: "thread.text",
  [THREAD_ROUTE.folder]: "thread.folder",
  [THREAD_ROUTE.checkout]: "thread.checkout",
};

type DiagnosticsRequest = Parameters<UsageClient["diagnostics"]>[0];

type LoadState =
  | { readonly status: "loading" }
  | {
      readonly status: "ready";
      readonly report: TurnDiagnosticsReport;
      // The request the report was read for, so a changed query can tell the
      // figures on screen belong to the previous one.
      readonly request: DiagnosticsRequest;
    }
  | { readonly status: "failure"; readonly message: string };

/**
 * How turns went across every provider and mode: what failed and why, which
 * tools break, where retries and rate limits cost time, which turns probably
 * missed the prompt cache, and how fast each model answers. The host builds
 * every figure; the window only words them. A figure no turn measured reads
 * as unavailable rather than zero.
 */
export function TurnDiagnosticsWorkspace(props: TurnDiagnosticsWorkspaceProps) {
  const display = useSettingsDisplay();
  const timeZone = props.timeZone ?? resolveTimeZone();
  const now = props.now ?? Date.now;
  const [preset, setPreset] = useState<RangePreset>("7d");
  const [bucket, setBucket] = useState<TurnDiagnosticsBucketSize>("day");
  const [filter, setFilter] = useState<{ mode?: ThreadRoute; providerInstanceId?: string }>({});
  // The moment a relative range is measured back from: set when the range is
  // chosen or the page is refreshed, so a re-render never moves the window.
  const [anchor, setAnchor] = useState(() => now());
  // Counts explicit refreshes, so Retry asks again even when the clock has not moved.
  const [reads, setReads] = useState(0);
  const [state, setState] = useState<LoadState>({ status: "loading" });
  // The same span just before this one, for each headline's change, kept with
  // the request it was read for so it is only ever shown beside that reading.
  const [previous, setPrevious] = useState<
    | {
        readonly forRequest: object;
        readonly report: TurnDiagnosticsReport;
        readonly label: string;
      }
    | undefined
  >(undefined);
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const [filtersOpen, setFiltersOpen] = useState(false);

  const request = useMemo(() => {
    // A bounded range ends at the anchor too, so it is exactly as long as the
    // span before it that its changes are measured against.
    const range =
      preset === "all"
        ? {}
        : {
            from: new Date(anchor - RANGE_MS[preset]).toISOString(),
            to: new Date(anchor).toISOString(),
          };
    return {
      filter: { ...filter, ...range } as UsageQueryFilter,
      bucket,
      timeZone,
    };
  }, [preset, bucket, filter, timeZone, anchor, reads]);
  const refresh = () => {
    setAnchor(now());
    setReads((count) => count + 1);
  };

  useEffect(() => {
    let current = true;
    setState((previous) => (previous.status === "ready" ? previous : { status: "loading" }));
    props.client.diagnostics(request).then(
      (report) => {
        if (current) setState({ status: "ready", report, request });
      },
      (error: unknown) => {
        if (current) {
          setState({
            status: "failure",
            message: error instanceof Error ? error.message : "Diagnostics could not be loaded.",
          });
        }
      },
    );
    return () => {
      current = false;
    };
  }, [props.client, request]);

  useEffect(() => {
    let current = true;
    setPrevious(undefined);
    if (preset === "all") return;
    const span = RANGE_MS[preset];
    const label = `vs ${PREVIOUS_WORDS[preset]}`;
    const previousRequest = {
      ...request,
      filter: {
        ...request.filter,
        from: new Date(anchor - 2 * span).toISOString(),
        to: new Date(anchor - span).toISOString(),
      } as UsageQueryFilter,
    };
    props.client.diagnostics(previousRequest).then(
      (report) => {
        if (current) setPrevious({ forRequest: request, report, label });
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [props.client, request, preset, anchor]);

  const report = state.status === "ready" ? state.report : undefined;
  // While a changed query loads, the previous report stays on screen so the page
  // does not jump, but it is marked as old and cannot be copied as the answer.
  const updating = state.status === "ready" && state.request !== request;
  // A copy result describes the report it copied; asking for another reading
  // replaces it, even when the host answers with the same figures.
  useEffect(() => setCopied("idle"), [request]);

  const copyReport = useCallback(async () => {
    if (report === undefined) return;
    const write =
      props.copyText ??
      ((text: string) =>
        navigator.clipboard === undefined
          ? Promise.reject(new Error("Clipboard unavailable"))
          : navigator.clipboard.writeText(text));
    try {
      await write(JSON.stringify(report, null, 2));
      setCopied("copied");
    } catch {
      setCopied("failed");
    }
  }, [props.copyText, report]);

  const filtered = filter.mode !== undefined || filter.providerInstanceId !== undefined;
  const tools = (
    <>
      <OctantButton
        aria-label="Copy diagnostics report as JSON"
        disabled={report === undefined || updating}
        onClick={() => void copyReport()}
        size="icon"
        type="button"
        variant="ghost"
      >
        <Copy aria-hidden="true" size={16} />
      </OctantButton>
      <OctantButton
        aria-label="Refresh diagnostics"
        onClick={refresh}
        size="icon"
        type="button"
        variant="ghost"
      >
        <RefreshCw aria-hidden="true" size={16} />
      </OctantButton>
    </>
  );
  // Only the hour-by-hour view counts in another zone, so only it says so.
  const zoneWords =
    bucket === "hour"
      ? `Days and times in ${timeZone}, hourly figures in UTC`
      : `Days and times in ${timeZone}`;
  const emptyLine = props.embedded ? (
    <EmptyLine>No turns in this range. Widen it or clear a filter.</EmptyLine>
  ) : (
    <OctantEmpty
      layout="line"
      detail="Turns are recorded when they end. Widen the range or clear a filter."
      title="No turns in this range"
    />
  );
  const range = (
    <OctantSelectField
      aria-label="Diagnostics range"
      className="turn-diagnostics__range"
      onValueChange={(value) => {
        setPreset(value as RangePreset);
        refresh();
      }}
      options={RANGE_PRESETS}
      value={preset}
    />
  );
  // Each select is named by its value; a label over each made a form of them.
  const filters = (
    <>
      <OctantSelectField
        aria-label="Filter diagnostics by thread scope"
        onValueChange={(value) =>
          setFilter((previous) => withField(previous, "mode", value as ThreadRoute | ""))
        }
        options={THREAD_SCOPE_FILTER_OPTIONS}
        value={filter.mode ?? ""}
      />
      <OctantSelectField
        aria-label="Filter diagnostics by provider"
        onValueChange={(value) =>
          setFilter((previous) => withField(previous, "providerInstanceId", value))
        }
        options={[
          { id: "", label: "All providers" },
          ...(props.providers ?? []).map((provider) => ({
            id: String(provider.id),
            label: display.label(provider.displayName),
          })),
        ]}
        value={filter.providerInstanceId ?? ""}
      />
      <OctantSelectField
        aria-label="Diagnostics trend bucket"
        onValueChange={(value) => setBucket(value as TurnDiagnosticsBucketSize)}
        options={[
          { id: "day", label: "By day" },
          { id: "hour", label: "By hour" },
        ]}
        value={bucket}
      />
    </>
  );
  const activeFilters = Object.keys(filter).length;
  const body = (
    <TimeZoneContext.Provider value={timeZone}>
      {props.embedded === true ? (
        <>
          <UsageBarTools>
            {state.status !== "ready" ? null : (
              <span
                className="oct-meta usage-dashboard__queried"
                title={`Read at ${readAt(state.report.generatedAt, timeZone)}`}
              >
                Updated {relativeTimeLabel(state.report.generatedAt)}
              </span>
            )}
            <UsageInfoMark label="About these figures">
              {`How Octant's turns ended, across every provider. ${zoneWords}.`}
            </UsageInfoMark>
            {range}
            <OctantButton
              aria-controls="turn-diagnostics-filters"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((open) => !open)}
              type="button"
              variant="ghost"
            >
              <Filter aria-hidden="true" size={16} />
              <span>Filters</span>
              {activeFilters === 0 ? null : <span className="oct-meta">{activeFilters}</span>}
              {filtersOpen ? (
                <ChevronUp aria-hidden="true" size={16} />
              ) : (
                <ChevronDown aria-hidden="true" size={16} />
              )}
            </OctantButton>
            {tools}
          </UsageBarTools>
          <div
            aria-label="Diagnostics filters"
            className="turn-diagnostics__filters"
            hidden={!filtersOpen}
            id="turn-diagnostics-filters"
            role="group"
          >
            {filters}
          </div>
        </>
      ) : (
        <>
          <SurfaceHeader
            actions={
              <>
                {props.sourceControl}
                {tools}
              </>
            }
            {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
            detail={
              filtered ? `Filtered · ${zoneWords}` : `All providers and threads · ${zoneWords}`
            }
            title="Turn health"
          />
          <div aria-label="Diagnostics filters" className="turn-diagnostics__filters" role="group">
            {range}
            {filters}
          </div>
        </>
      )}

      {props.scope === undefined ? null : <p className="usage-workspace__note">{props.scope}</p>}

      <p aria-live="polite" className="usage-workspace__status" role="status">
        {state.status === "loading"
          ? "Loading diagnostics…"
          : state.status === "failure"
            ? "Diagnostics could not be loaded."
            : updating
              ? "Updating… figures shown are for the previous filters."
              : copied === "copied"
                ? "Report copied as JSON."
                : copied === "failed"
                  ? "The report could not be copied."
                  : props.embedded === true
                    ? null
                    : `How Octant's turns ended. Read at ${readAt(state.report.generatedAt, timeZone)}.`}
      </p>

      {state.status === "failure" ? (
        <OctantAlert onRetry={refresh} tone="danger">
          <p>{display.label(state.message)}</p>
        </OctantAlert>
      ) : null}

      {report === undefined ? null : report.turns === 0 ? (
        props.embedded === true || props.client.hostHealth !== undefined ? (
          // Octant health follows, so the page is not empty: the line stands
          // where the turn figures would.
          emptyLine
        ) : (
          // The page's one empty box, under the title row, as on every page.
          <div className="surface-page-empty">{emptyLine}</div>
        )
      ) : (
        <ReportSections
          report={report}
          {...(previous !== undefined &&
          state.status === "ready" &&
          previous.forRequest === state.request
            ? { previous: previous.report, previousLabel: previous.label }
            : { previous: undefined, previousLabel: undefined })}
          stale={updating}
          {...(props.onOpenSubject === undefined ? {} : { onOpenSubject: props.onOpenSubject })}
        />
      )}
      {props.client.hostHealth === undefined ? null : (
        <HostHealthSection
          client={{ hostHealth: props.client.hostHealth.bind(props.client) }}
          from={request.filter.from}
          readKey={request}
          shortWhen={(timestamp) => formatShortWhen(timestamp, timeZone, Date.now())}
          when={(timestamp) => formatWhen(timestamp, timeZone)}
        />
      )}
    </TimeZoneContext.Provider>
  );
  return props.embedded === true ? (
    <section
      aria-label="Diagnostics"
      className="usage-workspace turn-diagnostics"
      data-embedded="true"
    >
      {body}
    </section>
  ) : (
    <Surface ariaLabel="Diagnostics">
      <div className="usage-workspace turn-diagnostics">{body}</div>
    </Surface>
  );
}

function ReportSections(props: {
  readonly report: TurnDiagnosticsReport;
  readonly previous: TurnDiagnosticsReport | undefined;
  readonly previousLabel: string | undefined;
  readonly stale?: boolean;
  readonly onOpenSubject?: (subjectType: string, subjectId: string) => void;
}) {
  const { report } = props;
  return (
    <div
      aria-busy={props.stale === true}
      className="turn-diagnostics__report"
      data-stale={props.stale === true ? "true" : undefined}
    >
      <DiagnosticsDashboardView
        previous={props.previous}
        previousLabel={props.previousLabel}
        report={report}
      />
      <TrendTable report={report} />
      <ModelSection report={report} />
      <FailureSection report={report} />
      <ToolSection report={report} />
      <PressureSection report={report} />
      <TroubledTurnSection
        report={report}
        {...(props.onOpenSubject === undefined ? {} : { onOpenSubject: props.onOpenSubject })}
      />
      <CacheMissSection report={report} />
      {report.diagnosedTurns < report.turns ? (
        <p className="usage-workspace__footer" role="note">
          {report.turns - report.diagnosedTurns} of {report.turns} turns were recorded before tool,
          retry, and failure counts existed. They count toward how turns ended and their speed, not
          toward tool or retry totals.
        </p>
      ) : null}
    </div>
  );
}

/** Every bucket's readings as text, including the ones the dashboard draws only as sparklines. */
function TrendTable({ report }: { readonly report: TurnDiagnosticsReport }) {
  if (report.trend.length === 0) return null;
  const label = report.bucket === "hour" ? "hour" : "day";
  return (
    <SettingsFold className="turn-diagnostics__fold" title={`Every ${label} in a table`}>
      <div className="usage-table-scroll">
        <table aria-label={`Turns by ${label}`} className="usage-table usage-table--figures">
          <thead>
            <tr>
              <th scope="col">{label === "hour" ? "Hour (UTC)" : "Day"}</th>
              <th scope="col">Turns</th>
              <th scope="col">Failed</th>
              <th scope="col">Stopped</th>
              <th scope="col">Tool failures</th>
              <th scope="col">Retries</th>
              <th scope="col">First token, typical</th>
              <th scope="col">Speed, typical</th>
            </tr>
          </thead>
          <tbody>
            {[...report.trend].reverse().map((bucket) => (
              <tr key={bucket.key}>
                <th scope="row">
                  {bucket.key.length > 10
                    ? `${formatDay(bucket.key.slice(0, 10))} ${bucket.key.slice(11, 16)}`
                    : formatDay(bucket.key)}
                </th>
                <td>{bucket.turns}</td>
                <td>{bucket.failed}</td>
                <td>{bucket.cancelled}</td>
                <td>{countAndShare(bucket.toolFailures, bucket.toolCalls, "calls")}</td>
                <td>{bucket.retries}</td>
                <td>{milliseconds(bucket.timeToFirstTokenP50Ms)}</td>
                <td>{rate(bucket.decodeTokensPerSecondP50)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SettingsFold>
  );
}

function ModelSection({ report }: { readonly report: TurnDiagnosticsReport }) {
  const display = useSettingsDisplay();
  return (
    <SurfaceSection label="Turn health by model">
      <p className="usage-workspace__note">
        Fast and slow are what 1 turn in 20 goes beyond. Speed leaves out the time in tools.
      </p>
      {/* Six columns fit the group at every width; the rarer five figures
          follow on a line under each model, the table's whole width, as
          label and value pairs, so no column is cut at the group's edge or
          scrolls sideways. */}
      <div className="usage-table-scroll">
        <table aria-label="Turn health by model" className="usage-table turn-diagnostics__models">
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col">Speed, typical / fast</th>
              <th scope="col">First token, typical / slow</th>
              <th scope="col">Turn, typical / slow</th>
              <th scope="col">Turns</th>
              <th scope="col">Failed</th>
            </tr>
          </thead>
          <tbody>
            {report.models.map((row) => {
              const key = `${String(row.providerInstanceId)}/${String(row.modelId)}`;
              const cacheHit =
                row.cache === undefined ||
                row.cache.inputTokens === 0 ||
                row.cache.readTokens > row.cache.inputTokens
                  ? "Not reported"
                  : formatCacheHit(row.cache.readTokens / row.cache.inputTokens);
              return (
                <Fragment key={key}>
                  <tr className="turn-diagnostics__model-row">
                    <th scope="row" title={display.label(row.modelId)}>
                      {displayModelName(row.modelId, display.label)}
                      <UsageName id={String(row.providerInstanceId)} kind="provider" />
                    </th>
                    <td>{pair(row.decodeTokensPerSecond, rate)}</td>
                    <td>{pair(row.timeToFirstTokenMs, milliseconds)}</td>
                    <td>{pair(row.wallMs, milliseconds)}</td>
                    <td>{row.turns}</td>
                    <td>{countAndShare(row.stopReasons.failed, row.turns)}</td>
                  </tr>
                  <tr className="turn-diagnostics__model-more">
                    <td colSpan={6}>
                      <dl>
                        <div>
                          <dt>Input cache hit</dt>
                          <dd>{cacheHit}</dd>
                        </div>
                        <div>
                          <dt>Tool failures</dt>
                          <dd>{countOf(row.toolFailures, row.toolCalls, "calls")}</dd>
                        </div>
                        <div>
                          <dt>Retries</dt>
                          <dd>{row.retries}</dd>
                        </div>
                        <div>
                          <dt>Likely misses</dt>
                          <dd>{row.likelyCacheMisses}</dd>
                        </div>
                        {display.enabled ? null : (
                          <div>
                            <dt>Cost</dt>
                            <dd>
                              {row.costUsd === undefined ? "Not reported" : dollars(row.costUsd)}
                            </dd>
                          </div>
                        )}
                      </dl>
                    </td>
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </SurfaceSection>
  );
}

function FailureSection({ report }: { readonly report: TurnDiagnosticsReport }) {
  const display = useSettingsDisplay();
  const when = useWhen();
  const unexplained =
    report.totals.stopReasons.failed -
    report.failureGroups.reduce((sum, group) => sum + group.count, 0);
  return (
    <SurfaceSection label="Failures by cause">
      {report.failureGroups.length === 0 ? (
        <EmptyLine>No provider reported a failure in this range.</EmptyLine>
      ) : (
        <div className="usage-table-scroll">
          <table aria-label="Failures by cause" className="usage-table">
            <thead>
              <tr>
                <th scope="col">Cause</th>
                <th scope="col">Turns</th>
                <th scope="col">First</th>
                <th scope="col">Latest</th>
                <th scope="col">Latest message</th>
              </tr>
            </thead>
            <tbody>
              {report.failureGroups.map((group) => (
                <tr key={`${group.category}/${group.processKind ?? ""}`}>
                  <th scope="row">
                    {CATEGORY_WORDS[group.category]}
                    {group.processKind === undefined
                      ? ""
                      : ` · process ${PROCESS_WORDS[group.processKind]}`}
                  </th>
                  <td>{group.count}</td>
                  <td>{when(group.firstAt)}</td>
                  <td>{when(group.lastAt)}</td>
                  <td className="turn-diagnostics__message">
                    {group.lastMessage === undefined
                      ? "No message kept"
                      : display.label(group.lastMessage)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {unexplained > 0 ? (
        <p className="usage-workspace__note">
          {unexplained} failed turn{unexplained === 1 ? "" : "s"} ended before the provider gave a
          reason, or were recorded before reasons were kept.
        </p>
      ) : null}
    </SurfaceSection>
  );
}

function ToolSection({ report }: { readonly report: TurnDiagnosticsReport }) {
  const display = useSettingsDisplay();
  if (report.tools.length === 0) return null;
  return (
    <SurfaceSection label="Tools">
      <p className="usage-workspace__note">
        Unfinished calls had no result when their turn ended. Times cover calls that finished.
      </p>
      {(report.totals.toolTalliesTruncatedTurns ?? 0) > 0 ? (
        <p className="usage-workspace__note" role="note">
          Tool figures are partial: {report.totals.toolTalliesTruncatedTurns} turn
          {report.totals.toolTalliesTruncatedTurns === 1 ? "" : "s"} ran more tools than were kept
          per turn, so the per-tool rows and unfinished calls leave out the least-called ones. Call
          and failure totals are complete.
        </p>
      ) : null}
      <div className="usage-table-scroll">
        <table aria-label="Tool reliability" className="usage-table usage-table--figures">
          <thead>
            <tr>
              <th scope="col">Tool</th>
              <th scope="col">Calls</th>
              <th scope="col">Failed</th>
              <th scope="col">Unfinished</th>
              <th scope="col">Non-zero exits</th>
              <th scope="col">Average</th>
              <th scope="col">Longest</th>
              <th scope="col">Turns</th>
            </tr>
          </thead>
          <tbody>
            {report.tools.map((tool) => {
              const finished = tool.calls - tool.unfinished;
              return (
                <tr key={tool.toolName}>
                  <th scope="row">{display.label(toolDisplayName(tool.toolName))}</th>
                  <td>{tool.calls.toLocaleString("en")}</td>
                  <td>{countAndShare(tool.failed, tool.calls)}</td>
                  <td>{tool.unfinished}</td>
                  <td>{tool.nonZeroExits}</td>
                  <td>{finished > 0 ? milliseconds(tool.totalMs / finished) : "Unavailable"}</td>
                  <td>{finished > 0 ? milliseconds(tool.maxMs) : "Unavailable"}</td>
                  <td>{tool.turns}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </SurfaceSection>
  );
}

function PressureSection({ report }: { readonly report: TurnDiagnosticsReport }) {
  const { totals } = report;
  return (
    <SurfaceSection label="Retries, limits, and waits">
      <dl className="turn-diagnostics__waits">
        {totals.retries.map((tally) => (
          <Figure
            key={tally.reason}
            label={`Retries · ${RETRY_WORDS[tally.reason]}`}
            value={`${tally.count.toLocaleString("en")} · waited ${milliseconds(tally.waitMs)}`}
          />
        ))}
        <Figure label="Rate-limit warnings" value={totals.rateLimitWarnings.toLocaleString("en")} />
        <Figure
          label="Out of allowance"
          value={totals.rateLimitExhaustedTurns.toLocaleString("en")}
        />
        <Figure label="Approval requests" value={totals.approvalRequests.toLocaleString("en")} />
        <Figure label="Questions asked" value={totals.inputRequests.toLocaleString("en")} />
        <Figure label="Runtime compactions" value={totals.compactions.toLocaleString("en")} />
        <Figure
          label="Content-filter stops"
          value={totals.contentFilterStops.toLocaleString("en")}
        />
        <Figure
          label="Tool calls left unfinished"
          value={totals.unfinishedToolCalls.toLocaleString("en")}
        />
      </dl>
    </SurfaceSection>
  );
}

function TroubledTurnSection(props: {
  readonly report: TurnDiagnosticsReport;
  readonly onOpenSubject?: (subjectType: string, subjectId: string) => void;
}) {
  const when = useWhen();
  const shortWhen = useShortWhen();
  const display = useSettingsDisplay();
  const turns = props.report.troubledTurns;
  if (turns.length === 0) return null;
  return (
    <SurfaceSection label="Turns to investigate">
      <p className="usage-workspace__note">
        The newest turns that failed, were stopped, were cut off, had a tool fail, or retried.
      </p>
      {/* One line a cell: the thread and the reason take what the other
          columns leave, and a long thread, model or reason ends in an ellipsis
          with the whole text in the tooltip. */}
      <div className="usage-table-scroll">
        <table aria-label="Turns to investigate" className="usage-table turn-diagnostics__troubled">
          <thead>
            <tr>
              <th scope="col">Ended</th>
              <th scope="col">Thread</th>
              <th scope="col">Model</th>
              <th scope="col">Outcome</th>
              <th scope="col">Reason</th>
              <th scope="col">
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {turns.map((turn, index) => {
              const subjectType = SUBJECT_TYPE[turn.mode];
              const reason = reasonWords(turn, display.label);
              return (
                <tr key={`${turn.threadId}/${turn.endedAt}/${index}`}>
                  <th scope="row">
                    <time dateTime={turn.endedAt} title={when(turn.endedAt)}>
                      {shortWhen(turn.endedAt)}
                    </time>
                  </th>
                  <td className="turn-diagnostics__thread">
                    <UsageName id={turn.threadId} kind={subjectType} />
                  </td>
                  <td className="turn-diagnostics__model" title={display.label(turn.modelId)}>
                    {displayModelName(turn.modelId, display.label)}
                  </td>
                  <td>{STOP_WORDS[turn.stopReason]}</td>
                  <td className="turn-diagnostics__reason" title={reason}>
                    {reason}
                  </td>
                  <td>
                    {props.onOpenSubject === undefined ? null : (
                      <OctantButton
                        aria-label={`Open the thread of the turn that ended ${when(turn.endedAt)}`}
                        onClick={() => props.onOpenSubject?.(subjectType, turn.threadId)}
                        type="button"
                        variant="ghost"
                      >
                        Open
                      </OctantButton>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </SurfaceSection>
  );
}

function CacheMissSection({ report }: { readonly report: TurnDiagnosticsReport }) {
  const display = useSettingsDisplay();
  const when = useWhen();
  if (report.cacheMisses.length === 0) return null;
  return (
    <SurfaceSection label="Likely prompt-cache misses">
      <p className="usage-workspace__note">
        A turn that followed a cached turn in the same thread within five minutes, sent a large
        prompt, and read nothing from the cache. This is a likelihood, not a provider report: a
        changed instruction or tool list also starts a new cache.
      </p>
      <div className="usage-table-scroll">
        <table aria-label="Likely prompt-cache misses" className="usage-table">
          <thead>
            <tr>
              <th scope="col">Ended</th>
              <th scope="col">Thread</th>
              <th scope="col">Model</th>
              <th scope="col">Input tokens</th>
              <th scope="col">Gap after previous turn</th>
            </tr>
          </thead>
          <tbody>
            {report.cacheMisses.map((miss, index) => (
              <tr key={`${miss.threadId}/${miss.endedAt}/${index}`}>
                <th scope="row">{when(miss.endedAt)}</th>
                <td>
                  <UsageName id={miss.threadId} kind="thread" />
                </td>
                <td title={display.label(miss.modelId)}>
                  {displayModelName(miss.modelId, display.label)}
                </td>
                <td>{miss.inputTokens.toLocaleString("en")}</td>
                <td>{milliseconds(miss.gapMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SurfaceSection>
  );
}

/**
 * A section with nothing to list says so as every empty Settings group does:
 * one grey line as a one-row group. A 13px note in a card of its own was a
 * second empty look on the page.
 */
function EmptyLine(props: { readonly children: ReactNode }) {
  return (
    <div className="settings-card-section settings-card-section--open">
      <SettingsEmptyRow>{props.children}</SettingsEmptyRow>
    </div>
  );
}

function Figure(props: { readonly label: string; readonly value: string }) {
  return (
    <div>
      <dt>{props.label}</dt>
      <dd>{props.value}</dd>
    </div>
  );
}

function withField<K extends "mode" | "providerInstanceId">(
  previous: { mode?: ThreadRoute; providerInstanceId?: string },
  key: K,
  value: string,
): { mode?: ThreadRoute; providerInstanceId?: string } {
  const next = { ...previous };
  if (value === "") delete next[key];
  else Object.assign(next, { [key]: value });
  return next;
}

/** Why a turn is listed: how it failed, then the tools that failed and the tries it took. */
function reasonWords(
  turn: TurnDiagnosticsReport["troubledTurns"][number],
  masked: (text: string) => string,
): string {
  const { failure, retries, toolFailures } = turn;
  const reasons = [
    ...(failure === undefined ? [] : [masked(failureWords(failure))]),
    ...(toolFailures === 0
      ? []
      : [
          `${toolFailures.toLocaleString("en")} tool ${toolFailures === 1 ? "failure" : "failures"}`,
        ]),
    ...(retries === 0
      ? []
      : [`${retries.toLocaleString("en")} ${retries === 1 ? "retry" : "retries"}`]),
  ];
  return reasons.length === 0 ? "—" : reasons.join(" · ");
}

function failureWords(failure: TurnFailureFacts): string {
  const process =
    failure.process === undefined
      ? ""
      : ` · process ${PROCESS_WORDS[failure.process.kind]}${
          failure.process.exitCode === undefined ? "" : ` (exit ${failure.process.exitCode})`
        }${failure.process.signal === undefined ? "" : ` (${failure.process.signal})`}`;
  const message = failure.message === undefined ? "" : ` · ${failure.message}`;
  return `${CATEGORY_WORDS[failure.category]}${process}${message}`;
}

function countAndShare(count: number, of: number, unit?: string): string {
  if (of === 0) return unit === undefined ? "0" : `0 of 0 ${unit}`;
  const share = percent(count / of);
  return unit === undefined
    ? `${count.toLocaleString("en")} · ${share}`
    : `${count.toLocaleString("en")} of ${of.toLocaleString("en")} ${unit} · ${share}`;
}

/** "3 of 40 calls (8%)": the share in brackets, on a line that parts its readings with " · ". */
function countOf(count: number, of: number, unit: string): string {
  if (of === 0) return `0 of 0 ${unit}`;
  return `${count.toLocaleString("en")} of ${of.toLocaleString("en")} ${unit} (${percent(count / of)})`;
}

function percent(ratio: number): string {
  if (ratio > 0 && ratio < 0.01) return "<1%";
  return `${Math.round(ratio * 100)}%`;
}

export function milliseconds(value: number | undefined): string {
  if (value === undefined) return "Unavailable";
  if (value < 1_000) return `${Math.round(value)} ms`;
  if (value < 60_000) return `${(value / 1_000).toFixed(1)} s`;
  const minutes = Math.floor(value / 60_000);
  const seconds = Math.round((value % 60_000) / 1_000);
  return `${minutes} min ${seconds} s`;
}

function rate(value: number | undefined): string {
  return value === undefined ? "Unavailable" : `${value.toLocaleString("en")} tok/s`;
}

function pair(
  value: DiagnosticsPercentiles | undefined,
  format: (value: number | undefined) => string,
): string {
  return value === undefined ? "Unavailable" : `${format(value.p50)} / ${format(value.p95)}`;
}

function dollars(value: number): string {
  return `$${value.toFixed(value < 1 ? 4 : 2)}`;
}

function resolveTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

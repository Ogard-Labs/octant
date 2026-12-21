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
  OctantMode,
  ProviderInstance,
  TurnDiagnosticsBucketSize,
  TurnDiagnosticsReport,
  TurnFailureFacts,
  TurnStopReason,
  UsageQueryFilter,
} from "@octant/contracts";
import type { UsageClient } from "@octant/client-runtime/usage-client";
import { formatCacheHit } from "@octant/domain";
import { Copy, RefreshCw } from "../ui/icons";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { Surface, SurfaceHeader, SurfaceSection } from "../surface/SurfaceHeader";
import { DiagnosticsDashboardView } from "./DiagnosticsDashboardView";
import { HostHealthSection } from "./HostHealthSection";
import { UsageName } from "./UsageName";
import { readableModelId } from "../providers/providerModelLabel";
import { formatDay } from "./usageHistoryPresentation";
import { absoluteTimeFormatter } from "../lib/relativeTime";
import "./usageWorkspace.css";
import "./turnDiagnostics.css";
import { SettingsEmptyRow, SettingsFold } from "../settings/primitives";

export interface TurnDiagnosticsWorkspaceProps {
  /** `hostHealth` adds the Host health section; without it the section is left out. */
  readonly client: Pick<UsageClient, "diagnostics"> & Partial<Pick<UsageClient, "hostHealth">>;
  readonly providers?: ReadonlyArray<ProviderInstance>;
  readonly sourceControl?: ReactNode;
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
   * source control, copy, and refresh sit in one row above the filters.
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
    return date.toLocaleString(undefined, {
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
    return new Date(timestamp).toLocaleString(undefined, {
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

const SUBJECT_TYPE: Readonly<Record<OctantMode, string>> = {
  chat: "chat-thread",
  work: "work-thread",
  code: "code-thread",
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
  const timeZone = props.timeZone ?? resolveTimeZone();
  const now = props.now ?? Date.now;
  const [preset, setPreset] = useState<RangePreset>("7d");
  const [bucket, setBucket] = useState<TurnDiagnosticsBucketSize>("day");
  const [filter, setFilter] = useState<{ mode?: OctantMode; providerInstanceId?: string }>({});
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
    const label = `vs the ${PREVIOUS_WORDS[preset]}`;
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
  const zoneWords = `Days and times in ${timeZone}, hours in UTC`;
  const emptyLine = (
    <OctantEmpty
      layout="line"
      detail="Turns are recorded when they end. Widen the range or clear a filter."
      title="No turns in this range"
    />
  );
  const body = (
    <TimeZoneContext.Provider value={timeZone}>
      {props.embedded === true ? (
        // Every Usage tab shares one toolbar: the tabs at the start, the
        // tab's own tools with refresh last at the end. The time zone rides
        // on the read line below the filters.
        <div className="surface-toolbar turn-diagnostics__toolbar">
          {props.sourceControl}
          <span className="surface-toolbar__spacer" />
          {tools}
        </div>
      ) : (
        <SurfaceHeader
          actions={
            <>
              {props.sourceControl}
              {tools}
            </>
          }
          {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
          detail={filtered ? `Filtered · ${zoneWords}` : `Every provider and mode · ${zoneWords}`}
          title="Turn health"
        />
      )}

      {/* One row of selects under the toolbar, each named by its value; labels
          above full-width selects made a form of four filters. */}
      <div
        aria-label="Diagnostics filters"
        className="usage-workspace__filters turn-diagnostics__filters"
        role="group"
      >
        <label className="usage-workspace__field">
          <span className="sr-only">Range</span>
          <OctantSelectField
            aria-label="Diagnostics range"
            onValueChange={(value) => {
              setPreset(value as RangePreset);
              refresh();
            }}
            options={RANGE_PRESETS}
            value={preset}
          />
        </label>
        <label className="usage-workspace__field">
          <span className="sr-only">Mode</span>
          <OctantSelectField
            aria-label="Filter diagnostics by mode"
            onValueChange={(value) =>
              setFilter((previous) => withField(previous, "mode", value as OctantMode | ""))
            }
            options={[
              { id: "", label: "All modes" },
              { id: "chat", label: "Chat" },
              { id: "work", label: "Work" },
              { id: "code", label: "Code" },
            ]}
            value={filter.mode ?? ""}
          />
        </label>
        <label className="usage-workspace__field">
          <span className="sr-only">Provider</span>
          <OctantSelectField
            aria-label="Filter diagnostics by provider"
            onValueChange={(value) =>
              setFilter((previous) => withField(previous, "providerInstanceId", value))
            }
            options={[
              { id: "", label: "All providers" },
              ...(props.providers ?? []).map((provider) => ({
                id: String(provider.id),
                label: provider.displayName,
              })),
            ]}
            value={filter.providerInstanceId ?? ""}
          />
        </label>
        <label className="usage-workspace__field">
          <span className="sr-only">Trend by</span>
          <OctantSelectField
            aria-label="Diagnostics trend bucket"
            onValueChange={(value) => setBucket(value as TurnDiagnosticsBucketSize)}
            options={[
              { id: "day", label: "By day" },
              { id: "hour", label: "By hour" },
            ]}
            value={bucket}
          />
        </label>
      </div>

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
                    ? `Read at ${readAt(state.report.generatedAt, timeZone)} · ${zoneWords}.`
                    : `Read at ${readAt(state.report.generatedAt, timeZone)}.`}
      </p>

      {state.status === "failure" ? (
        <OctantAlert tone="warning">
          <p>{state.message}</p>
          <OctantButton onClick={refresh} type="button">
            Retry
          </OctantButton>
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
      <SamePromptSection
        report={report}
        {...(props.onOpenSubject === undefined ? {} : { onOpenSubject: props.onOpenSubject })}
      />
      <ModelSection report={report} />
      <TrendTableSection report={report} />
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
function TrendTableSection({ report }: { readonly report: TurnDiagnosticsReport }) {
  if (report.trend.length === 0) return null;
  const label = report.bucket === "hour" ? "hour" : "day";
  return (
    <SurfaceSection label={`Turns by ${label}`}>
      <SettingsFold
        className="turn-diagnostics__card turn-diagnostics__fold"
        title={`Show every ${label}`}
      >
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
    </SurfaceSection>
  );
}

function ModelSection({ report }: { readonly report: TurnDiagnosticsReport }) {
  return (
    <SurfaceSection label="Benchmarks by model">
      <p className="usage-workspace__note">
        Each pair shows the median (p50) and 95th percentile (p95). Higher speed means faster
        output, excluding time in tools. Input cache hit is the share of input served from cache.
      </p>
      {/* Six columns fit the group at every width; the rarer five figures
          follow on a line under each model, the table's whole width, as
          label and value pairs, so no column is cut at the group's edge or
          scrolls sideways. */}
      <div className="usage-table-scroll">
        <table aria-label="Benchmarks by model" className="usage-table turn-diagnostics__models">
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col">Speed p50 / p95</th>
              <th scope="col">First token p50 / p95</th>
              <th scope="col">Turn p50 / p95</th>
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
                    <th scope="row" title={String(row.modelId)}>
                      {readableModelId(String(row.modelId))}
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
                        <div>
                          <dt>Cost</dt>
                          <dd>
                            {row.costUsd === undefined ? "Not reported" : dollars(row.costUsd)}
                          </dd>
                        </div>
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
                    {group.lastMessage ?? "No message kept"}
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
  if (report.tools.length === 0) return null;
  return (
    <SurfaceSection label="Tools">
      <p className="usage-workspace__note">
        Most failures first. Unfinished calls started and never reported a result before their turn
        ended. Times cover calls that finished.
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
                  <th scope="row">{tool.toolName}</th>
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
      <dl className="usage-workspace__totals turn-diagnostics__card">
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
  const turns = props.report.troubledTurns;
  if (turns.length === 0) return null;
  return (
    <SurfaceSection label="Turns to investigate">
      <p className="usage-workspace__note">
        The newest turns that failed, were stopped, were cut off, had a tool fail, or retried. Open
        one to read its transcript.
      </p>
      {/* One line a cell: the thread takes what the other columns leave, and
          a long thread, model or reason ends in an ellipsis with the whole
          text in the tooltip. A narrow window scrolls the table inside its
          group. */}
      <div className="usage-table-scroll">
        <table aria-label="Turns to investigate" className="usage-table turn-diagnostics__troubled">
          <thead>
            <tr>
              <th scope="col">Ended</th>
              <th scope="col">Thread</th>
              <th scope="col">Model</th>
              <th scope="col">Outcome</th>
              <th scope="col">Reason</th>
              <th scope="col">Tool failures</th>
              <th scope="col">Retries</th>
              <th scope="col">
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {turns.map((turn, index) => {
              const subjectType = SUBJECT_TYPE[turn.mode];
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
                  <td className="turn-diagnostics__model" title={String(turn.modelId)}>
                    {readableModelId(String(turn.modelId))}
                  </td>
                  <td>{STOP_WORDS[turn.stopReason]}</td>
                  <td className="turn-diagnostics__reason" title={failureWords(turn.failure)}>
                    {failureWords(turn.failure)}
                  </td>
                  <td>{turn.toolFailures}</td>
                  <td>{turn.retries}</td>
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

/**
 * Prompts that were sent to two or more models, each model's figures side by
 * side. The report holds a keyed digest, never the prompt, so a person reads
 * the prompt in the newest thread that sent it.
 */
function SamePromptSection(props: {
  readonly report: TurnDiagnosticsReport;
  readonly onOpenSubject?: (subjectType: string, subjectId: string) => void;
}) {
  const when = useWhen();
  const { samePrompt } = props.report;
  return (
    <SurfaceSection
      label="Same prompt"
      {...(samePrompt.length === 0
        ? {
            note: "When the same prompt runs on two models, their speed, tokens, and cost appear here side by side.",
          }
        : {})}
    >
      {samePrompt.length === 0 ? (
        <EmptyLine>No prompt in this range was sent to more than one model.</EmptyLine>
      ) : (
        <>
          <p className="usage-workspace__note">
            Prompts sent to two or more models, newest first. Open the thread to read the prompt.
            Speed and first token are the typical turn (p50).
          </p>
          {samePrompt.map((entry) => {
            const subjectType = SUBJECT_TYPE[entry.mode];
            return (
              <div className="turn-diagnostics__same-prompt" key={entry.promptDigest}>
                <div className="turn-diagnostics__same-prompt-head">
                  <span>Last sent {when(entry.lastSentAt)}</span>
                  {props.onOpenSubject === undefined ? null : (
                    <OctantButton
                      aria-label={`Open the thread that last sent the prompt of ${when(entry.lastSentAt)}`}
                      onClick={() => props.onOpenSubject?.(subjectType, entry.threadId)}
                      type="button"
                      variant="ghost"
                    >
                      Open thread
                    </OctantButton>
                  )}
                </div>
                <div className="usage-table-scroll">
                  <table
                    aria-label={`Models that were sent the prompt of ${when(entry.lastSentAt)}`}
                    className="usage-table"
                  >
                    <thead>
                      <tr>
                        <th scope="col">Model</th>
                        <th scope="col">Provider</th>
                        <th scope="col">Turns</th>
                        <th scope="col">Failed</th>
                        <th scope="col">First token</th>
                        <th scope="col">Speed</th>
                        <th scope="col">Tokens in / out</th>
                        <th scope="col">Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {entry.pairs.map((row) => (
                        <tr key={`${String(row.providerInstanceId)}/${String(row.modelId)}`}>
                          <th scope="row" title={String(row.modelId)}>
                            {readableModelId(String(row.modelId))}
                          </th>
                          <td>
                            <UsageName id={String(row.providerInstanceId)} kind="provider" />
                          </td>
                          <td>{row.turns}</td>
                          <td>{countAndShare(row.failedTurns, row.turns)}</td>
                          <td>{milliseconds(row.timeToFirstTokenP50Ms)}</td>
                          <td>{rate(row.decodeTokensPerSecondP50)}</td>
                          <td>
                            {row.inputTokens.toLocaleString("en")} /{" "}
                            {row.outputTokens.toLocaleString("en")}
                          </td>
                          <td>
                            {row.costUsd === undefined ? "Not reported" : dollars(row.costUsd)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </>
      )}
    </SurfaceSection>
  );
}

function CacheMissSection({ report }: { readonly report: TurnDiagnosticsReport }) {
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
                <td title={String(miss.modelId)}>{readableModelId(String(miss.modelId))}</td>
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
    <div className="usage-workspace__total">
      <dt>{props.label}</dt>
      <dd data-unavailable={props.value === "Unavailable" ? "true" : "false"}>{props.value}</dd>
    </div>
  );
}

function withField<K extends "mode" | "providerInstanceId">(
  previous: { mode?: OctantMode; providerInstanceId?: string },
  key: K,
  value: string,
): { mode?: OctantMode; providerInstanceId?: string } {
  const next = { ...previous };
  if (value === "") delete next[key];
  else Object.assign(next, { [key]: value });
  return next;
}

function failureWords(failure: TurnFailureFacts | undefined): string {
  if (failure === undefined) return "—";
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

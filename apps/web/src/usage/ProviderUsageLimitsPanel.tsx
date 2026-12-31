import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownRight, ArrowUpRight, RefreshCw } from "../ui/icons";
import type {
  ProviderLimitsCaptureStatus,
  ProviderUsageLimitsClient,
} from "@octant/client-runtime/provider-usage-limits-client";
import {
  ALL_ENVIRONMENTS,
  type EnvironmentSelection,
} from "@octant/client-runtime/environment-selection";
import {
  mergeProviderLimitAccounts,
  providerLimitAccounts,
  type ProviderLimitAccount,
} from "@octant/client-runtime/paired-provider-usage-limits";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type {
  ProviderInstance,
  ProviderServiceLimits,
  ProviderUsageLimitsEntry,
  ProviderUsageLimitsSnapshot,
  ServiceLimitBucket,
} from "@octant/contracts";
import { SurfaceSection } from "../surface/SurfaceHeader";
import {
  useDisplayNumbers,
  useHostNames,
  useNumberedNames,
  useSettingsDisplay,
} from "../privacy/displayMask";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { EnvironmentFilter } from "../shell/EnvironmentFilter";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import { driverLabel } from "../providers/providerSettingsPresentation";
import {
  poolProviderLimits,
  rateWindowShare,
  shownPercent,
  windowReadings,
  type PooledProvider,
  type PooledWindow,
} from "./pooledProviderLimits";
import { limitForecast, type LimitWindowReading } from "./limitPace";
import { formatLimitTime, LimitWindowRow } from "./LimitWindowRow";
import { UsageInfoMark } from "./UsageInfoMark";
import { usePairedProviderLimits } from "./usePairedProviderLimits";
import "../styles/usage.css";

const CAPTURE_POLL_INTERVAL_MS = 2_000;
const CAPTURE_POLL_DURATION_MS = 60_000;

// Keep host text separate from local status copy. The display scope can change
// while a request is pending or a notice is already on screen.
type CaptureNotice = string | { readonly message: string; readonly fallback: string };

function captureFailure(error: unknown, fallback: string): CaptureNotice {
  return error instanceof Error ? { message: error.message, fallback } : fallback;
}

function maskedCapture(capture: ProviderLimitsCaptureStatus): ProviderLimitsCaptureStatus {
  return {
    connected: capture.connected,
    summary: "Local limits capture",
    connectedHint: "Status line connected.",
    disconnectedHint: "Status line disconnected.",
    connectLabel: "Connect status line",
    ...(capture.refreshActionLabel === undefined
      ? {}
      : { refreshActionLabel: "Open terminal to refresh" }),
  };
}

function limitsFor(entry: ProviderUsageLimitsEntry): ProviderServiceLimits | undefined {
  if (entry.status === "available") return entry.limits;
  if (entry.status === "failed") return entry.staleLimits;
  return undefined;
}

function entryReadingTimestampMs(entry: ProviderUsageLimitsEntry | undefined): number | undefined {
  if (entry === undefined) return undefined;
  const iso =
    entry.status === "available"
      ? entry.limits.updatedAt
      : entry.status === "failed"
        ? (entry.lastSuccessfulAt ?? entry.observedAt)
        : undefined;
  if (iso === undefined) return undefined;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function ProviderUsageLimitsPanel(props: {
  readonly client: ProviderUsageLimitsClient;
  readonly instances: ReadonlyArray<ProviderInstance>;
  readonly compact?: boolean;
}) {
  const [reading, setReading] = useState<{
    readonly client: ProviderUsageLimitsClient;
    readonly snapshot?: ProviderUsageLimitsSnapshot;
    readonly message?: string;
    /** The snapshot is kept from before a refresh request that failed. */
    readonly refreshFailed?: boolean;
    readonly busy: boolean;
  }>();
  const sequence = useRef(0);
  const pollTimer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const current = reading?.client === props.client ? reading : undefined;
  const snapshot = current?.snapshot;
  const message = current?.message;
  const refreshFailed = current?.refreshFailed === true;
  const busy = current?.busy ?? true;
  const [now, setNow] = useState(Date.now);
  const [captures, setCaptures] = useState<Readonly<Record<string, ProviderLimitsCaptureStatus>>>(
    {},
  );
  const [captureBusyId, setCaptureBusyId] = useState<string>();
  const [captureNotices, setCaptureNotices] = useState<Readonly<Record<string, CaptureNotice>>>({});
  const paired = usePairedProviderLimits(props.compact !== true);
  const [selection, setSelection] = useState<EnvironmentSelection>(ALL_ENVIRONMENTS);
  const stopCapturePoll = useCallback(() => {
    if (pollTimer.current !== undefined) {
      clearInterval(pollTimer.current);
      pollTimer.current = undefined;
    }
  }, []);
  const loadCaptures = useCallback(async () => {
    if (props.client.listLimitsCaptures === undefined) return;
    try {
      const next = await props.client.listLimitsCaptures();
      setCaptures(next);
    } catch {
      // Optional capability; ignore if unavailable.
    }
  }, [props.client]);
  const load = useCallback(
    async (refresh: boolean): Promise<void> => {
      const request = ++sequence.current;
      setReading((previous) => ({
        client: props.client,
        busy: true,
        // Kept figures stay kept ones while the next read is still out.
        ...(refresh && previous?.client === props.client && previous.snapshot !== undefined
          ? { snapshot: previous.snapshot, refreshFailed: previous.refreshFailed === true }
          : {}),
      }));
      try {
        const next = await (refresh ? props.client.refresh() : props.client.list());
        if (request !== sequence.current) return;
        setNow(Date.now());
        setReading({ client: props.client, snapshot: next, busy: false });
        void loadCaptures();
      } catch {
        if (request !== sequence.current) return;
        setReading((previous) => ({
          client: props.client,
          busy: false,
          ...(refresh && previous?.client === props.client && previous.snapshot !== undefined
            ? { snapshot: previous.snapshot, refreshFailed: true }
            : {}),
          message: refresh
            ? "Provider limits could not be refreshed. Last successful values remain visible."
            : "Provider limits are unavailable.",
        }));
      }
    },
    [loadCaptures, props.client],
  );
  const startCapturePoll = useCallback(
    (instanceId: string, watermarkMs: number) => {
      stopCapturePoll();
      const deadline = Date.now() + CAPTURE_POLL_DURATION_MS;
      pollTimer.current = setInterval(() => {
        if (Date.now() >= deadline) {
          stopCapturePoll();
          setCaptureNotices((prev) => ({
            ...prev,
            [instanceId]: "No new reading arrived yet. Press Refresh after the CLI updates.",
          }));
          return;
        }
        const request = ++sequence.current;
        void props.client
          .list()
          .then((next) => {
            if (request !== sequence.current) return;
            setNow(Date.now());
            setReading({ client: props.client, snapshot: next, busy: false });
            void loadCaptures();
            const updatedEntry = next.entries.find(
              (entry) => String(entry.providerInstanceId) === instanceId,
            );
            const updatedMs = entryReadingTimestampMs(updatedEntry);
            if (
              updatedEntry?.status === "available" &&
              updatedMs !== undefined &&
              updatedMs >= watermarkMs
            ) {
              stopCapturePoll();
              setCaptureNotices((prev) => ({
                ...prev,
                [instanceId]: "Updated limits received.",
              }));
            }
          })
          .catch(() => undefined);
      }, CAPTURE_POLL_INTERVAL_MS);
    },
    [loadCaptures, props.client, stopCapturePoll],
  );
  const handleConnectCapture = useCallback(
    async (instanceId: string) => {
      if (props.client.connectLimitsCapture === undefined) return;
      stopCapturePoll();
      setCaptureBusyId(instanceId);
      setCaptureNotices((prev) => {
        const { [instanceId]: _removed, ...rest } = prev;
        return rest;
      });
      try {
        const status = await props.client.connectLimitsCapture(instanceId);
        setCaptures((prev) => ({ ...prev, [instanceId]: status }));
        setCaptureNotices((prev) => ({
          ...prev,
          [instanceId]: status.connected
            ? { message: status.connectedHint, fallback: "Status line connected." }
            : { message: status.disconnectedHint, fallback: "Status line disconnected." },
        }));
        await load(true);
      } catch (error) {
        setCaptureNotices((prev) => ({
          ...prev,
          [instanceId]: captureFailure(error, "Could not connect local limits capture."),
        }));
      } finally {
        setCaptureBusyId(undefined);
      }
    },
    [load, props.client, stopCapturePoll],
  );
  const handleDisconnectCapture = useCallback(
    async (instanceId: string) => {
      if (props.client.disconnectLimitsCapture === undefined) return;
      stopCapturePoll();
      setCaptureBusyId(instanceId);
      setCaptureNotices((prev) => {
        const { [instanceId]: _removed, ...rest } = prev;
        return rest;
      });
      try {
        const result = await props.client.disconnectLimitsCapture(instanceId);
        setCaptures((prev) => ({ ...prev, [instanceId]: result.status }));
        setCaptureNotices((prev) => ({
          ...prev,
          [instanceId]: result.restored
            ? "Status line disconnected and previous settings restored."
            : "Status line disconnected.",
        }));
        await load(true);
      } catch (error) {
        setCaptureNotices((prev) => ({
          ...prev,
          [instanceId]: captureFailure(error, "Could not disconnect local limits capture."),
        }));
      } finally {
        setCaptureBusyId(undefined);
      }
    },
    [load, props.client, stopCapturePoll],
  );
  const handleTriggerCaptureRefresh = useCallback(
    async (instanceId: string, entry: ProviderUsageLimitsEntry) => {
      if (props.client.triggerLimitsCaptureRefresh === undefined) return;
      setCaptureBusyId(instanceId);
      setCaptureNotices((prev) => {
        const { [instanceId]: _removed, ...rest } = prev;
        return rest;
      });
      try {
        const launchMs = Date.now();
        const baselineMs = entryReadingTimestampMs(entry);
        const watermarkMs =
          baselineMs === undefined ? launchMs : Math.max(launchMs, baselineMs + 1);
        const result = await props.client.triggerLimitsCaptureRefresh(instanceId);
        if (result.launched) {
          setCaptureNotices((prev) => ({
            ...prev,
            [instanceId]: "Opened interactive terminal. Waiting for fresh limits…",
          }));
          startCapturePoll(instanceId, watermarkMs);
        } else {
          const fallback = "Run the provider CLI interactively in a terminal to refresh.";
          setCaptureNotices((prev) => ({
            ...prev,
            [instanceId]:
              result.message === undefined ? fallback : { message: result.message, fallback },
          }));
        }
      } catch (error) {
        setCaptureNotices((prev) => ({
          ...prev,
          [instanceId]: captureFailure(error, "Could not launch interactive refresh."),
        }));
      } finally {
        setCaptureBusyId(undefined);
      }
    },
    [props.client, startCapturePoll],
  );
  useEffect(() => {
    void load(false);
    return () => {
      sequence.current += 1;
      stopCapturePoll();
    };
  }, [load, stopCapturePoll]);
  useEffect(() => {
    const entries = [
      ...(snapshot?.entries ?? []),
      ...paired.hosts.flatMap((host) => host.accounts.map((account) => account.entry)),
    ];
    const resets = entries
      .flatMap((entry) => {
        const limits = limitsFor(entry);
        if (limits === undefined) return [];
        return [
          limits.requests,
          limits.tokens,
          limits.concurrency,
          ...(limits.rateLimitWindows ?? []),
        ].flatMap((bucket) =>
          "resetsAt" in bucket && bucket.resetsAt !== undefined
            ? [Date.parse(bucket.resetsAt)]
            : [],
        );
      })
      .filter((reset) => reset > now);
    const delay = Math.max(1, Math.min(60_000, ...resets.map((reset) => reset - Date.now())));
    const timer = setTimeout(() => setNow(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [snapshot, paired.hosts, now]);

  const local = providerLimitAccounts(
    LOCAL_HOST_ID,
    snapshot,
    props.instances,
    paired.hosts.length === 0 ? undefined : "This computer",
  );
  const computerName = useHostNames(
    paired.hosts.map((host) => host.hostId),
    "Computer",
  );
  const hosts = paired.hosts.map((host) => ({
    ...host,
    hostDisplayName: computerName(host.hostId, host.hostDisplayName),
  }));
  const { localSelected, shownHosts, accounts } = mergeProviderLimitAccounts(
    local,
    hosts,
    selection,
  );
  const display = useWindowDisplay(accounts);
  // One instance ID can occur on several computers. Number the combined key
  // before pooling so the headline, segments and disclosure share a name.
  const accountName = useNumberedNames(
    accounts.map((account) => account.key),
    (number) => `Account ${number}`,
  );
  const visible = display.masked
    ? accounts.map((account) => {
        const name = accountName(account.key, account.displayName);
        const computer =
          account.hostId === LOCAL_HOST_ID ? "This computer" : computerName(account.hostId, "");
        return { ...account, displayName: hosts.length === 0 ? name : `${name} · ${computer}` };
      })
    : accounts;
  const captureFor = (account: ProviderLimitAccount): ProviderLimitsCaptureStatus | undefined =>
    String(account.hostId) === String(LOCAL_HOST_ID)
      ? captures[String(account.entry.providerInstanceId)]
      : undefined;
  // A provider with more than one account reads as one: a group per limit window
  // with a row per account. Its accounts' own readings fold into it.
  // A provider with no window to draw keeps its accounts on their own rows.
  const pooled = poolProviderLimits({ accounts: visible, now, refreshFailed }).filter(
    (provider) => provider.accounts.length > 1 && provider.windows.length > 0,
  );
  const pooledIds = new Set(
    pooled.flatMap((provider) => provider.accounts.map((account) => account.key)),
  );
  // Providers that cannot report limits collapse into one closing row instead
  // of a wall of identical cards; the runtime's reason still names each.
  // An account that has not reported yet sits in its provider's pool as No
  // reading, so it is not listed again here; one with a capture keeps its row.
  const unavailable = visible.flatMap((account) =>
    account.entry.status === "unavailable" &&
    captureFor(account) === undefined &&
    !pooledIds.has(account.key)
      ? [{ account, reason: account.entry.reason }]
      : [],
  );
  const staleOf = (account: ProviderLimitAccount) =>
    account.stale || (String(account.hostId) === String(LOCAL_HOST_ID) && refreshFailed);
  const body = (
    <>
      {paired.hosts.length === 0 ? null : (
        <>
          <p className="surface-section__note">
            An account signed in on two computers is counted twice.
          </p>
          {shownHosts.map((host) =>
            host.freshness === "ready" ? null : (
              <p className="surface-section__note" role="status" key={host.hostId}>
                {host.hostDisplayName} ·{" "}
                {host.freshness === "stale"
                  ? "Stale"
                  : host.freshness === "connecting"
                    ? "Connecting"
                    : host.freshness === "unauthorized"
                      ? host.through !== undefined
                        ? "Usage sharing off"
                        : "Access refused"
                      : "Unavailable"}
              </p>
            ),
          )}
          {!localSelected && shownHosts.length === 0 ? (
            <p className="surface-section__note" role="status">
              Select a computer to see its limits.
            </p>
          ) : null}
        </>
      )}
      {message === undefined || !localSelected ? null : (
        <p className="surface-section__note" role="status">
          {message}
        </p>
      )}
      {snapshot === undefined && message === undefined && localSelected ? (
        <p className="surface-section__note" role="status">
          Loading provider limits…
        </p>
      ) : null}
      {visible.length === 0 &&
      ((localSelected && snapshot !== undefined) ||
        shownHosts.some((host) => host.freshness === "ready")) ? (
        <p className="surface-section__note" role="status">
          No configured providers have reported limits.
        </p>
      ) : null}
      {visible.length === 0 ? null : (
        <ul className="provider-limits__list">
          {pooled.map((provider) => (
            <PooledProviderRow
              display={display}
              refreshFailed={refreshFailed}
              compact={props.compact === true}
              key={provider.driverKind}
              now={now}
              provider={provider}
            />
          ))}
          {visible.map((account) => {
            const { entry } = account;
            const instanceId = String(entry.providerInstanceId);
            const status = captureFor(account);
            const capture = display.masked && status !== undefined ? maskedCapture(status) : status;
            if (entry.status === "unavailable" && capture === undefined) return null;
            if (pooledIds.has(account.key)) return null;
            const scopeDetail =
              capture?.planTier !== undefined
                ? `${capture.planTier} · ${limitScope(entry)}`
                : limitScope(entry);
            const captureBusy = captureBusyId === instanceId;
            const captureNotice =
              String(account.hostId) === String(LOCAL_HOST_ID)
                ? captureNotices[instanceId]
                : undefined;
            return (
              <li className="provider-limits__row" key={account.key}>
                <div className="provider-limits__head">
                  <span className="provider-limits__identity">
                    <ProviderGlyph
                      displayName={account.displayName}
                      driverKind={account.driverKind}
                      size={16}
                    />
                    <span className="oct-row-label">{account.displayName}</span>
                  </span>
                  <span className="provider-limits__scope">
                    {entry.status === "unavailable" && capture !== undefined
                      ? capture.summary
                      : scopeDetail}
                  </span>
                  {props.compact === true ? null : (
                    <LimitHeadline
                      display={display}
                      now={now}
                      readings={entryReadings(entry, now, staleOf(account), account.stale)}
                    />
                  )}
                </div>
                <div>
                  <div className="provider-limits__details">
                    {entry.status === "unavailable" && capture !== undefined ? (
                      <p className="provider-limits__state">
                        {capture.connected ? capture.connectedHint : capture.disconnectedHint}
                      </p>
                    ) : (
                      <EntryDetails
                        display={display}
                        entry={entry}
                        now={now}
                        refreshFailed={staleOf(account)}
                        runtime={driverLabel(account.driverKind)}
                      />
                    )}
                    {capture === undefined ? null : (
                      <div className="provider-limits__actions">
                        {capture.connected ? (
                          <>
                            {capture.refreshActionLabel === undefined ||
                            props.client.triggerLimitsCaptureRefresh === undefined ? null : (
                              <OctantButton
                                disabled={captureBusy}
                                onClick={() => void handleTriggerCaptureRefresh(instanceId, entry)}
                                size="sm"
                                type="button"
                                variant="ghost"
                              >
                                {capture.refreshActionLabel}
                              </OctantButton>
                            )}
                            {props.client.disconnectLimitsCapture === undefined ? null : (
                              <OctantButton
                                disabled={captureBusy}
                                onClick={() => void handleDisconnectCapture(instanceId)}
                                size="sm"
                                type="button"
                                variant="ghost"
                              >
                                Disconnect
                              </OctantButton>
                            )}
                          </>
                        ) : props.client.connectLimitsCapture === undefined ? null : (
                          <OctantButton
                            disabled={captureBusy}
                            onClick={() => void handleConnectCapture(instanceId)}
                            size="sm"
                            type="button"
                            variant="ghost"
                          >
                            {capture.connectLabel}
                          </OctantButton>
                        )}
                      </div>
                    )}
                    {captureNotice === undefined ? null : (
                      <p className="provider-limits__updated" role="status">
                        {typeof captureNotice === "string"
                          ? captureNotice
                          : display.masked
                            ? captureNotice.fallback
                            : captureNotice.message}
                      </p>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
          {unavailable.length === 0 ? null : (
            <li className="provider-limits__row provider-limits__row--quiet">
              <div className="provider-limits__head">
                <span className="oct-row-label">Not reporting limits</span>
              </div>
              <ul className="provider-limits__quiet-list">
                {unavailable.map(({ account, reason }) => (
                  <li key={account.key}>
                    <ProviderGlyph
                      displayName={account.displayName}
                      driverKind={account.driverKind}
                      size={16}
                    />
                    {account.displayName} ·{" "}
                    {unavailableCopy(reason, driverLabel(account.driverKind), display.masked)}
                  </li>
                ))}
              </ul>
            </li>
          )}
        </ul>
      )}
    </>
  );
  if (props.compact === true) {
    return (
      <div className="provider-limits provider-limits--compact" data-account-usage="">
        {body}
      </div>
    );
  }
  return (
    <SurfaceSection
      actions={
        <>
          {paired.hosts.length === 0 ? null : (
            <EnvironmentFilter
              hostStates={[
                {
                  hostId: LOCAL_HOST_ID,
                  hostDisplayName: "This computer",
                  freshness: "ready",
                  itemCount: local.length,
                },
                ...hosts.map((host) => ({ ...host, itemCount: host.accounts.length })),
              ]}
              selection={selection}
              localHostId={String(LOCAL_HOST_ID)}
              onSelectionChange={setSelection}
            />
          )}
          <UsageInfoMark label="About provider limits">
            Provider-reported limits can include usage from other apps. An unreported window stays
            unknown; a reset requires a fresh reading. The line through the dots is where spending
            evenly over the window would be now, and a forecast assumes the pace so far.
          </UsageInfoMark>
          <OctantButton
            aria-label="Refresh provider limits"
            disabled={(localSelected && busy) || (!localSelected && shownHosts.length === 0)}
            onClick={() => {
              if (localSelected) void load(true);
              void paired.refresh();
            }}
            size="sm"
            type="button"
            variant="ghost"
          >
            <RefreshCw aria-hidden="true" size={16} />
            Refresh
          </OctantButton>
        </>
      }
      className="provider-limits"
      label="Provider limits"
    >
      {body}
    </SurfaceSection>
  );
}

/**
 * One provider's accounts pooled: each limit window has a row per account,
 * ordered by which refills first, never an averaged share, since Octant does
 * not know each account's plan size. Each account's full reading stays one
 * disclosure away.
 */
function PooledProviderRow(props: {
  readonly compact: boolean;
  readonly display: WindowDisplay;
  readonly provider: PooledProvider;
  readonly now: number;
  readonly refreshFailed: boolean;
}) {
  const first = props.provider.accounts[0];
  const runtime = driverLabel(props.provider.driverKind);
  return (
    <li className="provider-limits__row">
      <div className="provider-limits__head">
        <span className="provider-limits__identity">
          {first === undefined ? null : (
            <ProviderGlyph displayName={runtime} driverKind={first.driverKind} size={16} />
          )}
          <span className="oct-row-label">{runtime}</span>
        </span>
        <span className="provider-limits__scope">
          {props.provider.accounts.length} accounts · each account counted on its own
        </span>
        {props.compact ? null : (
          <LimitHeadline
            display={props.display}
            now={props.now}
            readings={pooledReadings(props.provider)}
          />
        )}
      </div>
      <div>
        <div className="provider-limits__details">
          {props.provider.windows.map((window) => (
            <PooledWindowRows
              display={props.display}
              key={window.window}
              now={props.now}
              window={window}
            />
          ))}
          <OctantCollapsible className="provider-limits__accounts" summary="Each account">
            {props.provider.accounts.map((account) => (
              <div className="provider-limits__account" key={account.key}>
                <p className="provider-limits__window-name">{account.displayName}</p>
                <EntryDetails
                  display={props.display}
                  entry={account.entry}
                  now={props.now}
                  refreshFailed={
                    account.stale ||
                    (String(account.hostId) === String(LOCAL_HOST_ID) && props.refreshFailed)
                  }
                  runtime={runtime}
                />
              </div>
            ))}
          </OctantCollapsible>
        </div>
      </div>
    </li>
  );
}

function PooledWindowRows(props: {
  readonly display: WindowDisplay;
  readonly window: PooledWindow;
  readonly now: number;
}) {
  const label = props.display.label(props.window.window);
  return (
    <div
      className="provider-limits__window"
      data-pooled-window={
        props.display.masked && !isPublicWindow(props.window.window) ? label : props.window.window
      }
    >
      <p className="provider-limits__window-name">{label}</p>
      {props.window.segments.map((segment) => (
        <LimitWindowRow
          account={segment.account}
          key={segment.accountKey}
          // Its name carries the warning the figure shows, since a screen
          // reader can reach the meter on its own.
          meterLabel={`${segment.account}, ${label} remaining${
            segment.kind === "missing"
              ? ""
              : `${segment.exhausted ? ", limit reached" : ""}${segment.disconnected ? ", stale" : ""}`
          }`}
          name={segment.account}
          now={props.now}
          reading={
            segment.kind === "missing" ? undefined : { ...segment, window: props.window.window }
          }
        />
      ))}
    </div>
  );
}

/**
 * A flat "Unavailable" said nothing about whether limits could ever appear.
 * The row carries one short value naming the actual state; the section note
 * explains once why an idle provider has not reported yet. A runtime with no
 * limits channel, a local model, or a silent endpoint says which it is.
 */
function unavailableCopy(
  reason: Extract<ProviderUsageLimitsEntry, { status: "unavailable" }>["reason"],
  runtime: string,
  masked: boolean,
): string {
  switch (reason) {
    case "unsupported":
      return "Not reported yet";
    case "not-configured":
      return "Provider off";
    case "not-ready":
      return "Waiting for the provider";
    case "runtime-does-not-report":
      return `Not reported by ${runtime}`;
    case "local-runtime":
      return "Runs locally, no account limits";
    case "endpoint-silent":
      return "No rate-limit headers on the last request";
    case "plan-limits-do-not-apply":
      return masked ? "No limits reported" : "Plan limits do not apply";
  }
}

function limitScope(entry: ProviderUsageLimitsEntry): string {
  switch (limitsFor(entry)?.scope) {
    case "account":
      return "Account limits · includes other apps";
    case "model":
      return "Model limits";
    case "provider-instance":
      return "Provider instance limits";
    default:
      return "Scope not reported";
  }
}

const QUOTA_WINDOW_LABELS: Readonly<Record<string, string>> = {
  five_hour: "5-hour window",
  seven_day: "7-day window",
  seven_day_opus: "7-day Opus window",
  seven_day_sonnet: "7-day Sonnet window",
  monthly: "Monthly window",
};

const WINDOW_LABELS: Readonly<Record<string, string>> = {
  ...QUOTA_WINDOW_LABELS,
  seven_day_overage_included: "7-day overage included",
  overage: "Overage",
};

const DURATION_UNITS: Readonly<Record<string, string>> = { m: "minute", h: "hour", d: "day" };

const SCOPE_LABELS: Readonly<Record<string, string>> = {
  gemini: "Gemini",
  claude_gpt: "Claude & GPT",
};

interface WindowDisplay {
  readonly masked: boolean;
  readonly label: (window: string) => string;
}

// A provider can put an account, plan or billing identifier anywhere in a
// window ID. Only fixed quota labels and standard durations are public.
function isPublicWindow(window: string): boolean {
  const separator = window.lastIndexOf(":");
  if (separator >= 0) {
    const scope = window.slice(0, separator);
    if (scope !== "account" && scope !== "codex" && !Object.hasOwn(SCOPE_LABELS, scope))
      return false;
  }
  const id = window.slice(separator + 1);
  return (
    Object.hasOwn(QUOTA_WINDOW_LABELS, id) ||
    ["requests", "tokens", "concurrent", "one_hour", "one_day", "weekly"].includes(id) ||
    /^(primary|secondary)(?:_\d{1,4}[mhd])?$/.test(id)
  );
}

function useWindowDisplay(accounts: ReadonlyArray<ProviderLimitAccount>): WindowDisplay {
  const { enabled: masked } = useSettingsDisplay();
  const numbers = useDisplayNumbers(
    masked
      ? accounts.flatMap(({ entry }) =>
          (limitsFor(entry)?.rateLimitWindows ?? []).flatMap(({ window }) =>
            isPublicWindow(window) ? [] : [window],
          ),
        )
      : [],
  );
  return {
    masked,
    label: (window) =>
      !masked || isPublicWindow(window)
        ? windowLabel(window)
        : `Window ${numbers?.get(window) ?? "••••"}`,
  };
}

/**
 * Codex names its windows by slot and length (`primary_5h`, `secondary_7d`);
 * the length is what a reader recognizes, so it leads the label.
 */
function windowLabel(window: string): string {
  const separator = window.lastIndexOf(":");
  if (separator >= 0) {
    const scope = window.slice(0, separator);
    const label = windowLabel(window.slice(separator + 1));
    if (scope === "account" || scope === "codex") return label;
    const scopeLabel = SCOPE_LABELS[scope] ?? scope.replaceAll("_", " ");
    return `${scopeLabel} · ${label}`;
  }
  const known = WINDOW_LABELS[window];
  if (known !== undefined) return known;
  const codex = /^(primary|secondary)(?:_(\d+)([mhd]))?$/.exec(window);
  if (codex === null) return window.replaceAll("_", " ");
  const [, slot, amount, unit] = codex;
  const length =
    amount === undefined || unit === undefined ? "" : `${amount}-${DURATION_UNITS[unit]} `;
  return `${length}window (${slot})`;
}

function EntryDetails({
  display,
  entry,
  runtime,
  now,
  refreshFailed,
}: {
  readonly display: WindowDisplay;
  readonly entry: ProviderUsageLimitsEntry;
  readonly runtime: string;
  readonly now: number;
  readonly refreshFailed: boolean;
}) {
  const timestampFormat = useTimestampFormat();
  if (entry.status === "unavailable") {
    return (
      <p className="provider-limits__state">
        {unavailableCopy(entry.reason, runtime, display.masked)}
      </p>
    );
  }
  const limits = limitsFor(entry);
  return (
    <div className="provider-limits__details">
      {entry.status === "failed" ? (
        <div className="provider-limits__failed">
          <p>{limits === undefined ? "Refresh failed" : "Stale · refresh failed"}</p>
          {entry.failure.retryAt === undefined ? null : (
            <p>Retry after {formatLimitTime(entry.failure.retryAt, timestampFormat)}</p>
          )}
          {entry.lastSuccessfulAt === undefined ? null : (
            <p>Last successful read {formatLimitTime(entry.lastSuccessfulAt, timestampFormat)}</p>
          )}
        </div>
      ) : null}
      {limits === undefined ? (
        <p>Unavailable</p>
      ) : (
        <LimitBuckets
          display={display}
          limits={limits}
          now={now}
          stale={entry.status === "failed" || refreshFailed}
        />
      )}
      <p className="provider-limits__updated">
        Last updated {formatLimitTime(limits?.updatedAt ?? entry.observedAt, timestampFormat)}
      </p>
    </div>
  );
}

function LimitBuckets({
  display,
  limits,
  now,
  stale,
}: {
  readonly display: WindowDisplay;
  readonly limits: ProviderServiceLimits;
  readonly now: number;
  readonly stale: boolean;
}) {
  const timestampFormat = useTimestampFormat();
  const buckets = [
    ["requests", limits.requests],
    ["tokens", limits.tokens],
    ["concurrent", limits.concurrency],
  ] as const;
  const hasBuckets = buckets.some(([, bucket]) => bucket.status === "available");
  return (
    <div className="provider-limits__window">
      {limits.quota === "exhausted" ? (
        <p className="provider-limits__warning">
          {limits.scope === "account" ? "Account limit reached" : "Provider limit reached"}
        </p>
      ) : null}
      {!hasBuckets && (limits.rateLimitWindows?.length ?? 0) === 0 ? (
        <p>No quota windows reported</p>
      ) : null}
      {buckets.map(([label, bucket]) => (
        <LimitBucket
          bucket={bucket}
          key={label}
          label={label}
          masked={display.masked}
          now={now}
          observedAt={limits.updatedAt}
          stale={stale}
        />
      ))}
      {limits.rateLimitWindows?.map((window) => (
        <LimitWindowRow
          key={window.window}
          meterLabel={`${display.label(window.window)} remaining`}
          name={display.label(window.window)}
          notes={
            display.masked || window.overage === undefined ? [] : [overageCopy(window.overage)]
          }
          now={now}
          reading={{
            window: window.window,
            observedAt: window.observedAt,
            stale,
            ...rateWindowShare(window),
            ...(window.resetsAt === undefined ? {} : { resetsAt: window.resetsAt }),
          }}
        />
      ))}
      {limits.retry.status === "active" ? (
        <p className="provider-limits__warning">
          Retry window until {formatLimitTime(limits.retry.until, timestampFormat)}
        </p>
      ) : null}
    </div>
  );
}

function LimitBucket(props: {
  readonly bucket: ServiceLimitBucket;
  readonly label: string;
  readonly masked: boolean;
  readonly now: number;
  readonly observedAt: string;
  readonly stale: boolean;
}) {
  if (props.bucket.status === "unavailable") return null;
  return (
    <LimitWindowRow
      meterLabel={`${capitalize(props.label)} remaining`}
      name={capitalize(props.label)}
      notes={
        props.masked
          ? []
          : [
              `${props.bucket.remaining.toLocaleString("en")} remaining of ${props.bucket.limit.toLocaleString("en")} ${props.label}`,
            ]
      }
      now={props.now}
      reading={{
        window: props.label,
        remainingPercent: (props.bucket.remaining / props.bucket.limit) * 100,
        observedAt: props.observedAt,
        exhausted: props.bucket.remaining <= 0,
        stale: props.stale,
        ...(props.bucket.resetsAt === undefined ? {} : { resetsAt: props.bucket.resetsAt }),
      }}
    />
  );
}

/** A reading a provider's headline can lead with. */
interface HeadlineReading extends LimitWindowReading {
  readonly account?: string;
  readonly disconnected?: boolean;
}

function entryReadings(
  entry: ProviderUsageLimitsEntry,
  now: number,
  refreshFailed: boolean,
  disconnected = false,
): ReadonlyArray<HeadlineReading> {
  const limits = limitsFor(entry);
  if (limits === undefined) return [];
  const stale = entry.status === "failed" || refreshFailed;
  return windowReadings(limits)
    .filter((reading) => reading.resetsAt === undefined || Date.parse(reading.resetsAt) > now)
    .map((reading) => ({ ...reading, stale, disconnected }));
}

function pooledReadings(provider: PooledProvider): ReadonlyArray<HeadlineReading> {
  return provider.windows.flatMap((window) =>
    window.segments.flatMap((segment) =>
      segment.kind === "missing" || segment.awaitingUpdate
        ? []
        : [{ ...segment, window: window.window }],
    ),
  );
}

/**
 * The reading closest to running out, large: the share left, whether spending is
 * ahead of or behind an even pace, and whose window it is. Pooled accounts are
 * never averaged, so the headline is one account's own figure and names it.
 */
function LimitHeadline(props: {
  readonly display: WindowDisplay;
  readonly readings: ReadonlyArray<HeadlineReading>;
  readonly now: number;
}) {
  // A stop leads. Codex flags every window of a stopped account, so among
  // stopped windows the one with the least left leads: the full one, if any is.
  const lead = [...props.readings]
    .filter((reading) => reading.exhausted || reading.remainingPercent !== undefined)
    .sort(
      (a, b) =>
        Number(a.disconnected === true) - Number(b.disconnected === true) ||
        Number(b.exhausted) - Number(a.exhausted) ||
        (a.remainingPercent ?? 0) - (b.remainingPercent ?? 0),
    )[0];
  if (lead === undefined) return null;
  const forecast = limitForecast(lead, props.now);
  // A stop with room in every window is the account's: naming one would blame it.
  const noneFull = lead.exhausted && shownPercent(lead.remainingPercent ?? 0) > 0;
  const detail = [
    ...(lead.account === undefined ? [] : [lead.account]),
    noneFull ? "No window reported full" : props.display.label(lead.window),
    ...(lead.stale
      ? [lead.disconnected ? "last reading, stale" : "last reading, refresh failed"]
      : []),
  ].join(" · ");
  return (
    <div className="provider-limits__headline">
      <div>
        <strong data-spent={lead.exhausted || undefined}>
          {lead.exhausted ? "Limit reached" : `${shownPercent(lead.remainingPercent ?? 0)}% left`}
        </strong>
        {forecast.trend === undefined || forecast.trend === "even" ? null : (
          <span className="provider-limits__trend" data-trend={forecast.trend}>
            {forecast.trend === "faster" ? (
              <ArrowDownRight aria-hidden="true" size={16} />
            ) : (
              <ArrowUpRight aria-hidden="true" size={16} />
            )}
            <span className="sr-only">Spending {forecast.trend} than an even pace</span>
          </span>
        )}
      </div>
      <span>{detail}</span>
    </div>
  );
}

function overageCopy(
  overage: NonNullable<ProviderServiceLimits["rateLimitWindows"]>[number]["overage"],
): string {
  if (overage === undefined) return "Overage available";
  if (overage.disabledReason !== undefined) {
    return overage.disabledReason.startsWith("Pay as you go")
      ? overage.disabledReason
      : `Overage: ${overage.disabledReason}`;
  }
  if (overage.inUse === true) return "Overage in use";
  if (overage.status === "exhausted") return "Overage exhausted";
  if (overage.status === "warning") return "Overage warning";
  return "Overage available";
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

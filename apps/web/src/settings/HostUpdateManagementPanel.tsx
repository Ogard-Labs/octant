import {
  createHostUpdateClient,
  HostUpdateClientError,
  type HostUpdateClientOptions,
  type HostUpdateClient,
} from "@octant/client-runtime/host-update-client";
import type { AggregateId } from "@octant/contracts";
import {
  HOST_UPDATE_POLICY_MODES,
  type HostUpdateManagementSnapshot,
  type HostUpdatePolicyMode,
  type HostUpdatePolicyPatch,
  type HostUpdateRing,
  type HostUpdateStatus,
} from "@octant/contracts/host-update";
import {
  channelNameForRing,
  classifyAuthenticatedHostUpdate,
  hostUpdateOfferRefusal,
  ringForChannelName,
  type HeadlessChannelName,
} from "@octant/domain";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { formatDateTime } from "../theme/timestampFormat";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { SettingRow, SettingsAddField, SettingsDisclosure } from "./primitives";
import "./app-update-settings.css";

const MODE_LABELS: Readonly<Record<HostUpdatePolicyMode, string>> = {
  manual: "Manual only",
  notify: "Check and notify",
  download: "Download automatically",
  "install-when-idle": "Install when idle",
  scheduled: "Install in window",
  pinned: "Pin version",
};

const CHANNEL_OPTIONS: ReadonlyArray<{
  readonly value: HeadlessChannelName;
  readonly label: string;
}> = [
  { value: "stable", label: "Stable" },
  { value: "preview", label: "Preview" },
  { value: "nightly", label: "Nightly" },
];

/** Who updates the installation, where it is not Octant itself. */
const OWNER_WORDS: Readonly<
  Partial<Record<HostUpdateManagementSnapshot["capabilities"]["owner"], string>>
> = {
  "self-built": "built from source",
  desktop: "updated by the Octant app",
  "package-manager": "updated by its package manager",
  container: "runs in a container",
  "temporary-ssh": "running for this connection only",
  "unknown-legacy": "set up by an earlier Octant",
};

const DEFAULT_PREPARE_POLL_MS = 500;
const MAX_PREPARE_POLLS = 240;

function accessGuidance(error: unknown): string | undefined {
  if (!(error instanceof HostUpdateClientError)) return undefined;
  if (error.statusCode === 401) return "Reconnect to the remote computer, then try again.";
  if (error.statusCode === 403)
    return "Retry to check the current session. If access is still denied, check Full access for this device’s pairing on the remote computer.";
  return undefined;
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export interface HostUpdateManagementPanelProps {
  /** The serving computer needs no paired name. */
  readonly hostLabel?: string;
  readonly maskedHostLabel?: string | undefined;
  readonly hostId?: string;
  readonly client: HostUpdateClient;
  readonly readOnlyReason?: string;
  readonly workIncompatible?: boolean;
  readonly pollIntervalMs?: number;
}

export function RemoteHostUpdates({ port }: { readonly port: HostUpdateClientOptions }) {
  const client = useMemo(() => createHostUpdateClient(port), [port]);
  return (
    <div className="setgroup">
      <HostUpdateManagementPanel client={client} />
    </div>
  );
}

export function HostUpdateManagementPanel(props: HostUpdateManagementPanelProps) {
  const display = useSettingsDisplay();
  const timestampFormat = useTimestampFormat();
  const maskedKey = useId();
  const { client, readOnlyReason, pollIntervalMs = DEFAULT_PREPARE_POLL_MS } = props;
  const hostLabel =
    props.hostLabel === undefined
      ? "The computer serving this page"
      : display.enabled
        ? (props.maskedHostLabel ?? "Paired computer")
        : props.hostLabel;
  const pollAbortRef = useRef<AbortController | null>(null);
  const refreshGenRef = useRef(0);
  const [snapshot, setSnapshot] = useState<HostUpdateManagementSnapshot>();
  const [status, setStatus] = useState<HostUpdateStatus>();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  // Keep the original detail for an unmasked render, even if a request
  // started under a different display scope.
  const [failure, setError] = useState<
    string | { readonly detail: string | undefined; readonly fallback: string }
  >();
  const error =
    typeof failure === "object"
      ? display.enabled
        ? failure.fallback
        : (failure.detail ?? failure.fallback)
      : failure;
  const [notice, setNotice] = useState<string>();
  const [manualCommand, setManualCommand] = useState<string>();
  const [requestId, setRequestId] = useState<AggregateId>();
  const [windowStart, setWindowStart] = useState("03:00");
  const [windowDuration, setWindowDuration] = useState("120");
  const [windowZone, setWindowZone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  );
  const [pinDraft, setPinDraft] = useState("");

  const syncDrafts = useCallback((next: HostUpdateManagementSnapshot) => {
    setSnapshot(next);
    setStatus(next.status);
    setPinDraft(next.policy.pinnedVersion ?? next.runningVersion);
    if (next.policy.maintenanceWindow !== undefined) {
      const w = next.policy.maintenanceWindow;
      setWindowStart(
        `${String(w.startHour).padStart(2, "0")}:${String(w.startMinute).padStart(2, "0")}`,
      );
      setWindowDuration(String(w.durationMinutes));
      setWindowZone(w.timeZone);
    }
  }, []);

  const refresh = useCallback(async () => {
    const gen = ++refreshGenRef.current;
    setLoading(true);
    setSnapshot(undefined);
    setError(undefined);
    setManualCommand(undefined);
    try {
      const next = await client.inspect();
      if (gen !== refreshGenRef.current) return;
      syncDrafts(next);
    } catch (caught) {
      if (gen !== refreshGenRef.current) return;
      if (
        caught instanceof HostUpdateClientError &&
        (caught.statusCode === 400 ||
          caught.statusCode === 404 ||
          caught.statusCode === 405 ||
          caught.statusCode === 501)
      ) {
        setError(
          "This computer is running an older version of Octant and cannot be updated from here yet.",
        );
        setManualCommand("octant update");
      } else {
        setError(
          accessGuidance(caught) ?? {
            detail: caught instanceof Error ? caught.message : undefined,
            fallback: "Could not read update status.",
          },
        );
      }
    } finally {
      if (gen === refreshGenRef.current) setLoading(false);
    }
  }, [client, syncDrafts]);

  useEffect(() => {
    setBusy(false);
    setStatus(undefined);
    setRequestId(undefined);
    setNotice(undefined);
    setError(undefined);
    return () => {
      pollAbortRef.current?.abort();
      pollAbortRef.current = null;
      refreshGenRef.current += 1;
    };
  }, [client, props.hostId, readOnlyReason, props.workIncompatible]);

  useEffect(() => {
    if (readOnlyReason !== undefined) {
      setLoading(false);
      return;
    }
    void refresh();
  }, [readOnlyReason, refresh, props.hostId, props.workIncompatible]);

  const showFailure = (caught: unknown, fallback: string) => {
    setStatus(undefined);
    setRequestId(undefined);
    const guidance = accessGuidance(caught);
    if (guidance !== undefined) setSnapshot(undefined);
    setError(
      guidance ?? { detail: caught instanceof Error ? caught.message : undefined, fallback },
    );
  };

  const changeSettings = async (
    change: () => Promise<HostUpdateManagementSnapshot>,
    fallback: string,
  ) => {
    const gen = refreshGenRef.current;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const next = await change();
      if (gen !== refreshGenRef.current) return;
      syncDrafts(next);
      setNotice("Update settings saved.");
    } catch (caught) {
      if (gen === refreshGenRef.current) showFailure(caught, fallback);
    } finally {
      if (gen === refreshGenRef.current) setBusy(false);
    }
  };

  const applyPolicy = (patch: HostUpdatePolicyPatch) =>
    changeSettings(() => client.setPolicy(patch), "Could not save update settings.");

  const checkForUpdate = async () => {
    if (snapshot === undefined) return;
    pollAbortRef.current?.abort();
    const controller = new AbortController();
    pollAbortRef.current = controller;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    const id = crypto.randomUUID() as AggregateId;
    setRequestId(id);
    setStatus(undefined);
    try {
      let next = await client.update({
        action: "prepare",
        requestId: id,
        expectedCurrentVersion: snapshot.runningVersion,
        ring: snapshot.policy.ring,
      });
      if (controller.signal.aborted) return;
      for (
        let attempt = 0;
        attempt < MAX_PREPARE_POLLS && next.state === "preparing";
        attempt += 1
      ) {
        setStatus(next);
        const waited = await sleepWithAbort(pollIntervalMs, controller.signal);
        if (!waited || controller.signal.aborted) return;
        next = await client.update({ action: "status", requestId: id });
        if (controller.signal.aborted) return;
      }
      if (next.state === "preparing") {
        setError("Checking for updates timed out. Try again shortly.");
      } else if (next.state === "up-to-date" || next.state === "update-available") {
        // A late inspection must never restore controls for a superseded offer.
        const fresh = await client.inspect({ forConfirmation: true });
        if (controller.signal.aborted) return;
        setSnapshot(fresh);
        if (fresh.status.state === "refused" || fresh.status.state === "failed") {
          setStatus(fresh.status);
          setError({ detail: fresh.status.message, fallback: "Could not check for updates." });
          return;
        }
        if (next.state === "up-to-date") setNotice("This computer is up to date.");
      } else if (next.state === "refused" || next.state === "failed") {
        setError({ detail: next.message, fallback: "Could not check for updates." });
      }
      setStatus(next);
    } catch (caught) {
      if (!controller.signal.aborted) showFailure(caught, "Could not check for updates.");
    } finally {
      if (pollAbortRef.current === controller) {
        pollAbortRef.current = null;
        setBusy(false);
      }
    }
  };

  const startUpdate = async (targetVersion: string) => {
    if (snapshot === undefined) return;
    const gen = refreshGenRef.current;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    const reviewedId = requestId ?? status?.requestId;
    try {
      const fresh = await client.inspect({ forConfirmation: true });
      if (gen !== refreshGenRef.current) return;
      const refusal = hostUpdateOfferRefusal(
        snapshot,
        fresh,
        targetVersion,
        reviewedId,
        props.workIncompatible,
      );
      if (refusal !== undefined) {
        setSnapshot(fresh);
        setStatus(undefined);
        setRequestId(undefined);
        setError(
          refusal === fresh.capabilities.skipReason
            ? { detail: refusal, fallback: "Could not start update." }
            : refusal,
        );
        return;
      }
      const id = reviewedId ?? (crypto.randomUUID() as AggregateId);
      setRequestId(id);
      const next = await client.update({
        action: "start",
        targetVersion,
        requestId: id,
        expectedCurrentVersion: snapshot.runningVersion,
        drain: { kind: "wait", minutes: 10 },
        ring: snapshot.policy.ring,
      });
      if (gen !== refreshGenRef.current) return;
      setStatus(next);
      if (next.state === "running") {
        setNotice(
          "Update started. The computer will wait up to 10 minutes for active work, then restart.",
        );
      } else if (next.state === "refused" || next.state === "failed") {
        setError({ detail: next.message, fallback: "Could not start update." });
      }
    } catch (caught) {
      if (gen === refreshGenRef.current) showFailure(caught, "Could not start update.");
    } finally {
      if (gen === refreshGenRef.current) setBusy(false);
    }
  };

  const startRollback = async (targetVersion: string) => {
    if (snapshot === undefined) return;
    const gen = refreshGenRef.current;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const next = await client.rollback({
        requestId: crypto.randomUUID() as AggregateId,
        expectedCurrentVersion: snapshot.runningVersion,
        targetVersion,
        drain: { kind: "wait", minutes: 10 },
      });
      if (gen !== refreshGenRef.current) return;
      setStatus(next);
      if (next.state === "running") {
        setNotice(`Switching back to ${targetVersion}.`);
      } else if (next.state === "refused" || next.state === "failed") {
        setError({ detail: next.message, fallback: "Could not switch back." });
      }
    } catch (caught) {
      if (gen === refreshGenRef.current) showFailure(caught, "Could not switch back.");
    } finally {
      if (gen === refreshGenRef.current) setBusy(false);
    }
  };

  const saveWindow = async () => {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(windowStart.trim());
    const duration = Number(windowDuration.trim());
    if (
      match?.[1] === undefined ||
      match[2] === undefined ||
      !Number.isSafeInteger(duration) ||
      duration < 15 ||
      duration > 720
    ) {
      setError("Enter a valid start time (HH:MM) and duration between 15 and 720 minutes.");
      return;
    }
    await applyPolicy({
      mode: "scheduled",
      maintenanceWindow: {
        startHour: Number(match[1]),
        startMinute: Number(match[2]),
        durationMinutes: duration,
        timeZone: windowZone.trim() || "UTC",
      },
    });
  };

  const hostKey = display.enabled ? maskedKey : (props.hostId ?? "local");
  if (readOnlyReason !== undefined) {
    return (
      <SettingRow
        description={
          display.enabled ? "Updates are unavailable for this computer." : readOnlyReason
        }
        label={hostLabel}
        scope="host"
        settingId={`host-updates-${hostKey}-readonly`}
      >
        <OctantButton disabled size="sm" type="button" variant="secondary">
          Check for updates
        </OctantButton>
      </SettingRow>
    );
  }

  if (loading && snapshot === undefined) {
    return (
      <SettingRow
        description="Loading update status…"
        label={hostLabel}
        scope="host"
        settingId={`host-updates-${hostKey}-loading`}
      >
        {null}
      </SettingRow>
    );
  }

  const compatibility =
    snapshot && classifyAuthenticatedHostUpdate(snapshot.capabilities, props.workIncompatible);
  if (
    snapshot === undefined ||
    compatibility === undefined ||
    (compatibility.kind !== "compatible" &&
      compatibility.kind !== "work-incompatible-management-supported")
  ) {
    return (
      <>
        <SettingRow
          description={
            compatibility && "message" in compatibility
              ? display.enabled && compatibility.message === snapshot?.capabilities.skipReason
                ? "Update status is unavailable."
                : compatibility.message
              : (error ?? "Update status is unavailable.")
          }
          label={hostLabel}
          scope="host"
          settingId={`host-updates-${hostKey}-error`}
        >
          <OctantButton onClick={() => void refresh()} size="sm" type="button" variant="secondary">
            Retry
          </OctantButton>
        </SettingRow>
        {manualCommand === undefined ? null : (
          <OctantAlert layout="row" tone="warning">
            Run <code>{manualCommand}</code> on that computer, then reconnect.
          </OctantAlert>
        )}
      </>
    );
  }

  const caps = snapshot.capabilities;
  const activeChannel = channelNameForRing(snapshot.policy.ring);
  const availableVersion =
    status?.state === "update-available"
      ? status.toVersion
      : status?.state === "idle"
        ? snapshot.availableVersion
        : undefined;
  // Nothing installed here can update itself, so the row says that and the
  // rows that set how it updates are not drawn.
  const notSetUp = caps.owner === "none";
  const whichComputer = props.hostLabel === undefined ? "this computer" : "that computer";
  const ownerWords = OWNER_WORDS[caps.owner];
  const formatDate = (value: string) =>
    formatDateTime(value, { dateStyle: "medium", timeStyle: "short" }, timestampFormat);
  const summaryParts = [
    `Octant ${snapshot.runningVersion}`,
    CHANNEL_OPTIONS.find((option) => option.value === activeChannel)?.label ?? activeChannel,
    ...(ownerWords === undefined ? [] : [ownerWords]),
    snapshot.workInFlightCount > 0 ? `${snapshot.workInFlightCount} running` : "nothing running",
    ...(snapshot.pendingApprovalCount > 0
      ? [`${snapshot.pendingApprovalCount} waiting for approval`]
      : []),
    ...(snapshot.lastCheckAt === undefined ? [] : [`checked ${formatDate(snapshot.lastCheckAt)}`]),
  ];

  return (
    <>
      <SettingRow
        description={
          notSetUp
            ? caps.canCheck
              ? `Check for new versions here, and install them on ${whichComputer} yourself.`
              : `Updates are not set up on ${whichComputer}.`
            : display.text(summaryParts.join(" · "))
        }
        label={hostLabel}
        more={
          notSetUp && caps.skipReason !== undefined
            ? display.text(caps.skipReason, "host")
            : undefined
        }
        scope="host"
        settingId={`host-updates-${hostKey}-summary`}
      >
        <div className="app-update__actions">
          {notSetUp && !caps.canCheck ? null : (
            <OctantButton
              disabled={busy || !caps.canCheck}
              onClick={() => void checkForUpdate()}
              size="sm"
              type="button"
              variant="secondary"
            >
              {status?.state === "preparing" ? "Checking…" : "Check for updates"}
            </OctantButton>
          )}
          {availableVersion !== undefined && availableVersion !== snapshot.runningVersion ? (
            <OctantButton
              disabled={
                busy || !caps.canCheck || !caps.canSelfUpdate || snapshot.policy.mode === "pinned"
              }
              onClick={() => void startUpdate(availableVersion)}
              size="sm"
              type="button"
              variant="solid"
            >
              Update to {display.text(availableVersion)}
            </OctantButton>
          ) : null}
        </div>
      </SettingRow>

      {compatibility.kind === "work-incompatible-management-supported" ? (
        <OctantAlert layout="row" tone="neutral">
          {compatibility.message}
        </OctantAlert>
      ) : null}
      {notSetUp || caps.skipReason === undefined ? null : (
        <OctantAlert layout="row" tone="neutral">
          {display.text(caps.skipReason, "host")}
        </OctantAlert>
      )}
      {error === undefined ? null : (
        <OctantAlert layout="row" tone="danger">
          {error}
        </OctantAlert>
      )}
      {notice === undefined ? null : (
        <OctantAlert layout="row" tone="neutral">
          {display.text(notice)}
        </OctantAlert>
      )}

      {snapshot.quarantinedVersions.length > 0 ? (
        <OctantAlert layout="row" tone="warning">
          Skipped after repeated failure: {display.text(snapshot.quarantinedVersions.join(", "))}.{" "}
          <OctantButton
            disabled={busy}
            onClick={() =>
              void changeSettings(
                () => client.clearQuarantine(),
                "Could not clear paused versions.",
              )
            }
            size="sm"
            type="button"
            variant="secondary"
          >
            Retry paused version
          </OctantButton>
        </OctantAlert>
      ) : null}

      {notSetUp ? null : (
        <>
          <SettingRow
            description="Choose when this computer looks for updates and when it installs them."
            label="Automatic updates"
            scope="host"
            settingId={`host-updates-${hostKey}-mode`}
          >
            <OctantSelectField
              aria-label="Automatic updates"
              disabled={busy || !caps.canChangePolicy}
              onValueChange={(nextMode) => {
                void applyPolicy({ mode: nextMode as HostUpdatePolicyMode });
              }}
              options={HOST_UPDATE_POLICY_MODES.map((mode) => ({
                id: mode,
                label: MODE_LABELS[mode],
              }))}
              value={snapshot.policy.mode}
            />
          </SettingRow>

          {snapshot.policy.mode === "scheduled" ? (
            <SettingRow
              description="When updates may be installed: start time, length in minutes, and time zone."
              label="Update window"
              scope="host"
              settingId={`host-updates-${hostKey}-window`}
            >
              <div className="app-update__actions">
                <OctantInput
                  aria-label="Window start time"
                  disabled={busy || !caps.canSchedule}
                  onChange={(event) => setWindowStart(event.target.value)}
                  value={windowStart}
                />
                <OctantInput
                  aria-label="Window duration minutes"
                  disabled={busy || !caps.canSchedule}
                  onChange={(event) => setWindowDuration(event.target.value)}
                  value={windowDuration}
                />
                <OctantInput
                  aria-label="Window time zone"
                  disabled={busy || !caps.canSchedule}
                  onChange={(event) => setWindowZone(event.target.value)}
                  value={windowZone}
                />
                <OctantButton
                  disabled={busy || !caps.canSchedule}
                  onClick={() => void saveWindow()}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Save window
                </OctantButton>
              </div>
            </SettingRow>
          ) : null}

          <SettingRow
            description="Which versions this computer gets, from finished releases to early ones."
            more="Going to a steadier channel waits for a newer release that fits."
            label="Release channel"
            scope="host"
            settingId={`host-updates-${hostKey}-channel`}
          >
            <OctantSelectField
              aria-label="Release channel"
              disabled={busy || !caps.canChangePolicy}
              onValueChange={(nextChannel) => {
                const ring: HostUpdateRing = ringForChannelName(nextChannel as HeadlessChannelName);
                void applyPolicy({ ring });
              }}
              options={CHANNEL_OPTIONS.map((opt) => ({ id: opt.value, label: opt.label }))}
              value={activeChannel}
            />
          </SettingRow>

          <SettingRow
            description="Keeps this computer on one exact version."
            label="Pinned version"
            scope="host"
            settingId={`host-updates-${hostKey}-pin`}
          >
            <SettingsAddField>
              <OctantInput
                aria-label="Pinned version"
                disabled={busy || !caps.canChangePolicy}
                onChange={(event) => setPinDraft(event.target.value)}
                value={pinDraft}
              />
              {snapshot.policy.pinnedVersion === undefined ? (
                <OctantButton
                  disabled={busy || !caps.canChangePolicy || pinDraft.trim().length === 0}
                  onClick={() =>
                    void applyPolicy({ mode: "pinned", pinnedVersion: pinDraft.trim() })
                  }
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Pin
                </OctantButton>
              ) : (
                <OctantButton
                  disabled={busy || !caps.canChangePolicy}
                  onClick={() => void applyPolicy({ mode: "manual", pinnedVersion: null })}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Unpin
                </OctantButton>
              )}
            </SettingsAddField>
          </SettingRow>
        </>
      )}

      {snapshot.rollbackCandidate === undefined ? null : (
        <SettingRow
          description={
            snapshot.rollbackCandidate.compatible
              ? `${display.text(snapshot.rollbackCandidate.version)} is kept so you can switch back to it.`
              : snapshot.rollbackCandidate.reason === undefined
                ? "Going back to it means restoring a backup."
                : display.text(snapshot.rollbackCandidate.reason, "host")
          }
          label="Previous version"
          scope="host"
          settingId={`host-updates-${hostKey}-rollback`}
        >
          <OctantButton
            disabled={
              busy ||
              compatibility.kind !== "compatible" ||
              !caps.canRollback ||
              !snapshot.rollbackCandidate.compatible
            }
            onClick={() => {
              const candidate = snapshot.rollbackCandidate;
              if (candidate !== undefined) void startRollback(candidate.version);
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            Switch back to {display.text(snapshot.rollbackCandidate.version)}
          </OctantButton>
        </SettingRow>
      )}

      {snapshot.history.length === 0 ? null : (
        <SettingsDisclosure title={`Recent update history (${snapshot.history.length})`}>
          <ul>
            {snapshot.history.map((entry, idx) => (
              <li key={`${String(entry.requestId)}-${idx}`}>
                {formatDate(entry.recordedAt)}: {display.text(entry.fromVersion)} →{" "}
                {display.text(entry.toVersion)} ({entry.outcome}
                {entry.failureReason === undefined ? "" : `, ${entry.failureReason}`})
              </li>
            ))}
          </ul>
        </SettingsDisclosure>
      )}
    </>
  );
}

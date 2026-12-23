import { Fragment, type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { Schema } from "effect";
import type { HostControlClient } from "@octant/client-runtime/host-control-client";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type {
  HostControlStatus,
  HostBackupOutcome,
  HostLifecycleAction,
  HostRestoreOutcome,
} from "@octant/contracts/host-control";
import type {
  PurgeThreadsOutcome,
  RetentionScope,
  RetentionWindow,
  SetThreadRetentionOutcome,
  ThreadPurgeReport,
  ThreadPurgeTombstone,
  ThreadRetentionDeletedScope,
  ThreadRetentionRetainedScope,
  ThreadRetentionState,
} from "@octant/contracts/thread-retention";
import { ProviderDriverKind } from "@octant/contracts/providers";
import {
  THREAD_PURGE_DELETED_SCOPES,
  THREAD_PURGE_DELINKED_SCOPES,
  THREAD_PURGE_RETAINED_SCOPES,
} from "@octant/domain";
import { purgeComposerThreadDrafts } from "../composer/composerThreadDraftStore";
import { useCodeDebugWindowStore } from "../debug/CodeDebugWindowProvider";
import { HostMemoryLimits } from "./HostMemoryLimits";
import {
  HostPrivacyExportOutcome,
  HostPrivacyExportRow,
  useHostPrivacyExport,
} from "./HostPrivacyExport";
import { driverLabel } from "../providers/providerSettingsPresentation";
import { THREAD_TYPE_LABELS, THREAD_TYPE_OPTIONS } from "../shell/threadTypeLabels";
import { OctantBadge } from "../ui/base/OctantBadge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import {
  SettingRow,
  SettingsAddField,
  SettingsFold,
  SettingsPanel,
  SettingsSection,
  SettingsState,
} from "../settings/primitives";
import {
  AutomationNotificationSettings,
  type AutomationNotificationSettingsProps,
} from "./AutomationNotificationSettings";
import { FederatedHostsLifecyclePanel } from "./FederatedHostsLifecyclePanel";
import type { HostFederationLifecycle } from "@octant/client-runtime/host-federation-lifecycle";
import type { HostDataMap } from "@octant/contracts/host-data-map";
import { HostDataMapView } from "./HostDataMap";
import { HostValueRows } from "./HostValueRows";
import { OctantAlert } from "../ui/base/OctantAlert";
import { formatMemoryEventTime, hostMemoryFact, hostReliefFact } from "./hostMemoryNotice";

/**
 * The Settings host card for one local or headless
 * host. An authorized local principal sees compact identity, owner mode,
 * service policy, versions, readiness, capabilities, and lifecycle,
 * backup, and recovery controls. Every state is honest: unreachable hosts,
 * refused transitions, and failed backups render as such — never as
 * fabricated success. All authority checks happen server-side; this
 * component only renders what the authenticated host control surface
 * returned.
 *
 * Post-preview B6 adds an optional federated-hosts panel for per-host
 * reconnect / revoke / remove without blocking healthy hosts.
 */

export interface HostSettingsSectionProps {
  readonly client: HostControlClient;
  readonly automationNotifications?: AutomationNotificationSettingsProps["client"];
  readonly hostFederationLifecycle?: HostFederationLifecycle;
  /**
   * Computer resources, which open the Host page: the limits and the pause a
   * person changes, ahead of the facts about the service they only read.
   */
  readonly resources?: ReactNode;
  /** Layout resets, which close the Host page. */
  readonly maintenance?: ReactNode;
  readonly focusedSetting?: string | undefined;
  /**
   * Which page the host's status serves. This computer says what the computer
   * is and does; Diagnostics holds the reports, ids, readiness counts and
   * capabilities a person reads only when something is wrong.
   */
  readonly view?: "computer" | "diagnostics";
  /** Diagnostics only: saving reports, opening the page. */
  readonly reports?: ReactNode;
  /** Diagnostics only: where each file lives, closing the page. */
  readonly dataMap?: ReactNode;
}

type StatusState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly status: HostControlStatus };

type DataMapState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly report: HostDataMap };

type LifecycleMessage =
  | { readonly kind: "accepted"; readonly text: string }
  | { readonly kind: "refused"; readonly text: string };

type BackupState =
  | { readonly kind: "idle" }
  | { readonly kind: "pending" }
  | { readonly kind: "done"; readonly outcome: HostBackupOutcome }
  | { readonly kind: "error"; readonly message: string };

const OWNER_MODE_LABELS: Readonly<Record<HostControlStatus["identity"]["serviceMode"], string>> = {
  desktop: "Desktop app",
  foreground: "Foreground run",
  web: "Web session",
  service: "Managed service",
};

const BACKUP_LABEL_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const isDriverKind = Schema.is(ProviderDriverKind);

const PLATFORM_CAPABILITY_LABELS: Readonly<Record<string, string>> = {
  "process-inspection": "Process inspection",
  "service-manager": "Service manager",
  "login-session": "Login session",
  "secret-store": "Secret store",
};

/** An id the renderer has no name for, in words: "systemd-user-units" reads "Systemd user units". */
function idWords(id: string): string {
  const words = id.replace(/[-_.]+/gu, " ").trim();
  return words === "" ? id : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/** A capability in words; its id stays in the row's tooltip for support. */
export function capabilityLabel(capability: string): string {
  if (capability === "local-loopback") return "Local loopback";
  if (capability === "private-listener") return "Private remote listener";
  if (capability.startsWith("provider:")) {
    const kind = capability.slice("provider:".length);
    return `Provider: ${isDriverKind(kind) ? driverLabel(kind) : idWords(kind)}`;
  }
  if (capability.startsWith("platform:")) {
    const name = capability.slice("platform:".length);
    return PLATFORM_CAPABILITY_LABELS[name] ?? idWords(name);
  }
  return idWords(capability.slice(capability.indexOf(":") + 1));
}

const policyUpdatedFormatter = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
});

/**
 * When the startup policy last changed, as a person would say it: the short
 * date the rest of the app writes ("Aug 11"). The row used to print the host's
 * ISO timestamp as it arrived ("2026-08-11T12:00:00.000Z"), then a long date
 * with the year and the minute. A value that is not a date is shown as it is
 * rather than hidden.
 */
function policyUpdatedLabel(updatedAt: string): string {
  const date = new Date(updatedAt);
  return Number.isNaN(date.getTime()) ? updatedAt : policyUpdatedFormatter.format(date);
}

export function HostSettingsSection({
  client,
  automationNotifications,
  hostFederationLifecycle,
  maintenance,
  resources,
  focusedSetting,
  view = "computer",
  reports,
  dataMap,
}: HostSettingsSectionProps) {
  const diagnostics = view === "diagnostics";
  const pageName = diagnostics ? "Diagnostics" : "This computer";
  const pageId = diagnostics ? "settings-diagnostics" : "settings-host";
  const [statusState, setStatusState] = useState<StatusState>({ kind: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [refreshMessage, setRefreshMessage] = useState<string>();
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [lifecycleMessage, setLifecycleMessage] = useState<LifecycleMessage>();
  const [confirmingStop, setConfirmingStop] = useState(false);
  const stopOpener = useRef<HTMLButtonElement>(null);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    setRefreshMessage(undefined);
    try {
      const status = await client.status();
      setStatusState({ kind: "ready", status });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Octant's background service is unreachable.";
      setStatusState((current) =>
        current.kind === "ready" ? current : { kind: "error", message },
      );
      setRefreshMessage(message);
    } finally {
      setRefreshing(false);
    }
  }, [client]);

  useEffect(() => {
    setStatusState({ kind: "loading" });
    void refresh();
  }, [refresh]);

  const runLifecycle = async (action: HostLifecycleAction) => {
    setLifecycleBusy(true);
    setLifecycleMessage(undefined);
    try {
      const outcome = await client.lifecycle(action);
      setLifecycleMessage(
        outcome.kind === "accepted"
          ? { kind: "accepted", text: outcome.message }
          : { kind: "refused", text: outcome.guidance },
      );
      // Policy changes leave the host up, so the card can show the new state
      // immediately. An accepted stop/restart drains this very host — an
      // immediate refetch would race the drain and replace the acceptance
      // message with a transport error, so the user refreshes when ready.
      if (action === "enable" || action === "disable") {
        await refresh();
      }
    } catch (error) {
      setLifecycleMessage({
        kind: "refused",
        text:
          error instanceof Error
            ? error.message
            : "Octant could not reach its background service. Try again, or restart Octant.",
      });
    } finally {
      setLifecycleBusy(false);
      setConfirmingStop(false);
    }
  };

  if (statusState.kind === "loading") {
    return (
      <section aria-label={pageName} className="host-settings" id={pageId}>
        <Fragment key="reports">{diagnostics ? reports : null}</Fragment>
        <Fragment key="resources">{diagnostics ? null : resources}</Fragment>
        <SettingsState kind="loading">Loading status…</SettingsState>
        {/* A status read that never settles is itself a sign of a host in
            trouble, when reset and diagnostics are most wanted. */}
        <Fragment key="maintenance">{diagnostics ? null : maintenance}</Fragment>
        <Fragment key="data-map">{diagnostics ? dataMap : null}</Fragment>
      </section>
    );
  }

  if (statusState.kind === "error") {
    return (
      <section aria-label={pageName} className="host-settings" id={pageId}>
        <Fragment key="reports">{diagnostics ? reports : null}</Fragment>
        <Fragment key="resources">{diagnostics ? null : resources}</Fragment>
        <SettingsState kind="error">{statusState.message}</SettingsState>
        <OctantButton
          onClick={() => {
            setStatusState({ kind: "loading" });
            void refresh();
          }}
          type="button"
          variant="secondary"
        >
          Retry
        </OctantButton>
        {/* Resetting a layout or exporting diagnostics is most wanted when the
            host is misbehaving, so an unreachable host must not hide them. */}
        <Fragment key="maintenance">{diagnostics ? null : maintenance}</Fragment>
        <Fragment key="data-map">{diagnostics ? dataMap : null}</Fragment>
      </section>
    );
  }

  const { status } = statusState;
  const policy = status.policy;
  const policyToggleAction: HostLifecycleAction =
    policy.kind === "known" && policy.enabled ? "disable" : "enable";
  const policyToggle = status.lifecycle[policyToggleAction];

  const refreshAction = (
    <OctantButton
      disabled={refreshing}
      onClick={() => void refresh()}
      size="sm"
      type="button"
      variant="ghost"
    >
      Refresh status
    </OctantButton>
  );
  const feedback = (
    <div className="settings-feedback-slot" aria-live="polite">
      {refreshMessage === undefined ? null : (
        <SettingsState kind="error">{refreshMessage}</SettingsState>
      )}
    </div>
  );

  if (diagnostics) {
    return (
      <section
        aria-label="Diagnostics"
        aria-busy={refreshing}
        className="host-settings"
        id="settings-diagnostics"
      >
        {feedback}
        <Fragment key="reports">{reports}</Fragment>
        <SettingsSection
          actions={refreshAction}
          description="What to quote when you report a problem."
          title="Versions and ids"
        >
          {/* Facts are the rows This computer draws: the label in the row
              label's ink at the start, the value at the row's end. */}
          <div className="setgroup">
            <HostValueRows
              rows={[
                {
                  label: "Octant version",
                  value: <Identifier>{status.versions.server}</Identifier>,
                },
                { label: "Wire version", value: <Identifier>{status.versions.wire}</Identifier> },
                { label: "Computer ID", value: <Identifier>{status.identity.hostId}</Identifier> },
                {
                  label: "Instance",
                  value: <Identifier>{status.identity.instanceId}</Identifier>,
                },
              ]}
            />
          </div>
        </SettingsSection>
        <SettingsSection
          description="How the store and the service are doing now."
          title="Readiness"
        >
          <div className="setgroup">
            <HostValueRows rows={readinessFacts(status)} />
          </div>
        </SettingsSection>
        <SettingsSection
          description="What Octant's service can use on this computer."
          title="Capabilities"
        >
          {status.capabilities.length === 0 ? (
            <SettingsState kind="empty">No platform capabilities reported.</SettingsState>
          ) : (
            // One row of tags in one card: as a row each, six names took six
            // 52px rows with nothing at their end.
            <div className="setgroup">
              <ul aria-label="Capabilities" className="host-settings__capability-tags">
                {status.capabilities.map((capability) => (
                  <li key={capability}>
                    <OctantBadge title={capability}>{capabilityLabel(capability)}</OctantBadge>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </SettingsSection>
        <Fragment key="data-map">{dataMap}</Fragment>
      </section>
    );
  }

  // A command to type waits behind More: in the row's sentence it was mono
  // inside running text.
  const lifecycleSentences = splitCommandSentences(lifecycleReasons(status.lifecycle));

  return (
    <section
      aria-label="This computer"
      aria-busy={refreshing}
      className="host-settings"
      id="settings-host"
    >
      {feedback}
      {/* Keyed, like the maintenance controls below, so a limit being typed is
          not remounted when the host's status arrives. After the feedback slot,
          which is placed as the page's first child. */}
      <Fragment key="resources">{resources}</Fragment>
      <SettingsSection
        actions={refreshAction}
        description="Octant's background service on this computer."
        title="Service"
      >
        <div className="setgroup">
          <HostValueRows
            rows={[
              { label: "Runs as", value: OWNER_MODE_LABELS[status.identity.serviceMode] },
              { label: "Octant version", value: status.versions.server },
              { label: "Uptime", value: formatUptime(status.readiness.uptimeSeconds) },
            ]}
          />
        </div>
      </SettingsSection>
      <SettingsSection title="Service policy">
        <div className="setgroup">
          <SettingRow
            description={
              policy.kind === "known" ? (
                `${policy.enabled ? "On" : "Off"} since ${policyUpdatedLabel(policy.updatedAt)}.`
              ) : (
                <>
                  Startup policy is unavailable. <CommandWords text={policy.reason} />
                </>
              )
            }
            label="Automatic startup"
            scope="host"
            settingId="host-automatic-startup"
          >
            {/* The button says only the action: the row's label already
                names what it acts on, and "Disable automatic startup" beside
                "Automatic startup" said it twice. The spoken name keeps it. */}
            <OctantButton
              aria-describedby="host-automatic-startup-description"
              aria-label={
                policyToggleAction === "disable"
                  ? "Disable automatic startup"
                  : "Enable automatic startup"
              }
              disabled={lifecycleBusy || policyToggle.kind === "unavailable"}
              onClick={() => void runLifecycle(policyToggleAction)}
              size="sm"
              type="button"
              variant="secondary"
            >
              {policyToggleAction === "disable" ? "Disable" : "Enable"}
            </OctantButton>
          </SettingRow>
        </div>
      </SettingsSection>

      {status.memory === undefined ? null : (
        <SettingsSection
          description="When Octant counts this computer as low on memory and frees idle work."
          title="Memory"
        >
          <HostMemoryLimits client={client} memory={status.memory} onSaved={() => void refresh()} />
        </SettingsSection>
      )}

      <SettingsSection title="Lifecycle">
        <div className="setgroup">
          <SettingRow
            description={
              <>
                Stop or restart Octant's background service on the chosen computer.
                {lifecycleSentences.plain.map((sentence) => (
                  <Fragment key={sentence}>
                    {" "}
                    <UnbrokenWords text={sentence} />
                  </Fragment>
                ))}
              </>
            }
            {...(lifecycleSentences.commands.length === 0
              ? {}
              : {
                  more: lifecycleSentences.commands.map((sentence) => (
                    <Fragment key={sentence}>
                      <CommandWords text={sentence} />{" "}
                    </Fragment>
                  )),
                })}
            label="Background service"
            scope="host"
            settingId="host-lifecycle"
          >
            <div className="host-settings__controls">
              {/* Restart brings the work back by itself, so only Stop asks. */}
              <OctantButton
                aria-expanded={confirmingStop}
                aria-haspopup="dialog"
                aria-label="Stop service"
                disabled={lifecycleBusy || status.lifecycle.stop.kind === "unavailable"}
                onClick={() => setConfirmingStop(true)}
                ref={stopOpener}
                size="sm"
                type="button"
                variant="destructive"
              >
                Stop
              </OctantButton>
              <OctantButton
                aria-label="Restart service"
                disabled={lifecycleBusy || status.lifecycle.restart.kind === "unavailable"}
                onClick={() => void runLifecycle("restart")}
                size="sm"
                type="button"
                variant="secondary"
              >
                Restart
              </OctantButton>
            </div>
          </SettingRow>
        </div>
        {lifecycleMessage === undefined ? null : lifecycleMessage.kind === "accepted" ? (
          <SettingsState kind="success">{lifecycleMessage.text}</SettingsState>
        ) : (
          <SettingsState kind="error">{lifecycleMessage.text}</SettingsState>
        )}
        {/* No count: the status holds open provider sessions, not running
            threads, and only as they were when the page was read. */}
        <OctantDialogPresence>
          {confirmingStop ? (
            <OctantConfirmDialog
              confirmLabel="Stop service"
              destructive
              onCancel={() => setConfirmingStop(false)}
              onConfirm={() => void runLifecycle("stop")}
              pending={lifecycleBusy}
              restoreFocus={stopOpener}
              title="Stop the background service?"
            >
              Running work is interrupted until Octant starts again, and this window loses its
              connection. Your threads and settings are kept.
            </OctantConfirmDialog>
          ) : null}
        </OctantDialogPresence>
      </SettingsSection>

      {automationNotifications === undefined ? null : (
        <AutomationNotificationSettings
          client={automationNotifications}
          focused={focusedSetting === "host-automation-notifications"}
        />
      )}

      {hostFederationLifecycle === undefined ? null : (
        <FederatedHostsLifecyclePanel lifecycle={hostFederationLifecycle} />
      )}

      {/* Keyed so the same controls survive the page moving between loading,
          error, and loaded: unkeyed, they sat at a different position in each
          and were remounted, so a click that landed as status arrived went to
          a button that was already gone. */}
      <Fragment key="maintenance">{maintenance}</Fragment>
    </section>
  );
}

/**
 * What this host keeps and how to get it back: snapshots, recovery, the data
 * inventory, and thread retention. Split from Host, whose page is about the
 * running process, because the two answer different questions and together
 * made one seventeen-section page.
 */
export function HostDataSettingsSection({
  client,
  dataFolder,
  dataFolderNotice,
  focusedSetting,
  threads = [],
}: {
  readonly client: HostControlClient;
  /** The data folder's rows, first in Your data; absent where it cannot be moved. */
  readonly dataFolder?: ReactNode;
  /** The data folder's notice and dialogs, after Your data's group. */
  readonly dataFolderNotice?: ReactNode;
  readonly focusedSetting?: string | undefined;
  readonly threads?: ReadonlyArray<PrivacyTarget>;
}) {
  const backupLabelId = useId();
  const retentionRef = useRef<HTMLDivElement>(null);

  // Search and moved links land on retention; its panel has no SettingRow to
  // focus itself, so the section reveals it and moves focus to its first
  // control, as a row does.
  useEffect(() => {
    if (focusedSetting !== "thread-retention" || retentionRef.current === null) return;
    const control = retentionRef.current.querySelector<HTMLElement>(
      ':is(button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])):not(:disabled)',
    );
    control?.focus();
    retentionRef.current.scrollIntoView?.({ block: "start" });
  }, [focusedSetting]);
  const [dataMapState, setDataMapState] = useState<DataMapState>({ kind: "loading" });
  const [backupLabel, setBackupLabel] = useState("");
  const [backupState, setBackupState] = useState<BackupState>({ kind: "idle" });
  const [restoreOutcome, setRestoreOutcome] = useState<HostRestoreOutcome>();
  const exporter = useHostPrivacyExport(() => client.exportHost());

  useEffect(() => {
    let current = true;
    setDataMapState({ kind: "loading" });
    client.readDataMap().then(
      (report) => {
        if (current) setDataMapState({ kind: "ready", report });
      },
      (error: unknown) => {
        if (current)
          setDataMapState({
            kind: "error",
            message:
              error instanceof Error ? error.message : "This computer's data map is unreachable.",
          });
      },
    );
    return () => {
      current = false;
    };
  }, [client]);

  const runBackup = async () => {
    setBackupState({ kind: "pending" });
    const label = backupLabel.trim();
    try {
      const outcome = await client.backup(label === "" ? undefined : label);
      setBackupState({ kind: "done", outcome });
    } catch (error) {
      setBackupState({
        kind: "error",
        message:
          error instanceof Error ? error.message : "The backup request could not be delivered.",
      });
    }
  };

  const runRestore = async () => {
    setRestoreOutcome(undefined);
    try {
      setRestoreOutcome(await client.restore());
    } catch {
      setRestoreOutcome({
        kind: "refused-online",
        guidance: "The restore request could not be delivered. Use the offline restore command.",
      });
    }
  };

  const trimmedBackupLabel = backupLabel.trim();
  const backupLabelValid =
    trimmedBackupLabel === "" || BACKUP_LABEL_PATTERN.test(trimmedBackupLabel);

  return (
    <section aria-label="Data & privacy" className="host-settings" id="settings-data">
      {/* Where the data is, a copy of it, putting a copy back and taking it
          away are four rows of one section: as four sections of one row each
          they cost a screen and named the export three ways. */}
      <SettingsSection
        description="Where Octant keeps your threads, their history, settings and caches, and copies of them."
        id="settings-your-data"
        title="Your data"
      >
        <div className="setgroup">
          {dataFolder}
          <SettingRow
            description="Create a named snapshot before risky changes."
            label="Backup"
            scope="host"
            settingId="host-backup"
          >
            <SettingsAddField
              error={
                backupLabelValid ? undefined : (
                  <OctantFieldError id={`${backupLabelId}-error`}>
                    Use lowercase letters and digits, with dots, dashes or underscores after the
                    first.
                  </OctantFieldError>
                )
              }
            >
              <OctantInput
                aria-label="Backup label"
                {...(backupLabelValid
                  ? {}
                  : { "aria-describedby": `${backupLabelId}-error`, "aria-invalid": true })}
                autoCapitalize="off"
                autoComplete="off"
                id={backupLabelId}
                maxLength={64}
                onChange={(event) => setBackupLabel(event.target.value)}
                // The placeholder shows the form a label takes; a word that is
                // not one is no misspelling to underline.
                placeholder="before-upgrade"
                spellCheck={false}
                value={backupLabel}
              />
              <OctantButton
                disabled={backupState.kind === "pending" || !backupLabelValid}
                onClick={() => void runBackup()}
                size="sm"
                type="button"
                variant="secondary"
              >
                {backupState.kind === "pending" ? "Creating backup…" : "Create backup"}
              </OctantButton>
            </SettingsAddField>
          </SettingRow>
          <SettingRow
            description="Restore replaces the live data and runs only while Octant is stopped."
            label="Restore"
            scope="host"
            settingId="host-restore"
          >
            <OctantButton
              onClick={() => void runRestore()}
              size="sm"
              type="button"
              variant="secondary"
            >
              Restore from backup
            </OctantButton>
          </SettingRow>
          <HostPrivacyExportRow exporter={exporter} />
        </div>
        {dataFolderNotice}
        {backupState.kind === "done" ? <BackupOutcomeView outcome={backupState.outcome} /> : null}
        {backupState.kind === "error" ? (
          <SettingsState kind="error">{backupState.message}</SettingsState>
        ) : null}
        {restoreOutcome === undefined ? null : (
          <SettingsState kind="loading">{restoreOutcome.guidance}</SettingsState>
        )}
        <HostPrivacyExportOutcome exporter={exporter} />
      </SettingsSection>

      {/* Purging history is the page's destructive group, so it sits last. */}
      <div ref={retentionRef}>
        <ThreadRetentionPanel
          client={client}
          projects={privacyProjects(dataMapState)}
          threads={threads}
        />
      </div>
    </section>
  );
}

/**
 * Where each of this computer's files lives, on Diagnostics: paths are what a
 * person reads out when something is wrong, and on Data & storage they made
 * the page a wall of folders above the backup and retention controls.
 */
export function HostDataMapSection({ client }: { readonly client: HostControlClient }) {
  const [state, setState] = useState<DataMapState>({ kind: "loading" });
  useEffect(() => {
    let current = true;
    client.readDataMap().then(
      (report) => {
        if (current) setState({ kind: "ready", report });
      },
      (error: unknown) => {
        if (current)
          setState({
            kind: "error",
            message:
              error instanceof Error ? error.message : "This computer's data map is unreachable.",
          });
      },
    );
    return () => {
      current = false;
    };
  }, [client]);
  return <DataMapPanel state={state} />;
}

function DataMapPanel({ state }: { readonly state: DataMapState }) {
  if (state.kind === "loading") {
    return (
      <SettingsPanel title="Data map" description="What this computer stores, and where.">
        <SettingsState kind="loading">Loading data map…</SettingsState>
      </SettingsPanel>
    );
  }
  if (state.kind === "error") {
    return (
      <SettingsPanel title="Data map" description="What this computer stores, and where.">
        <SettingsState kind="error">{state.message}</SettingsState>
      </SettingsPanel>
    );
  }
  return <HostDataMapView report={state.report} />;
}

function formatRetentionWindow(state: ThreadRetentionState | undefined): string {
  const host = state?.windows.find((entry) => entry.scope.kind === "host");
  if (host === undefined || host.window.kind === "forever") return "forever";
  return `${host.window.days} days`;
}

const WINDOW_OPTIONS: ReadonlyArray<{ readonly value: string; readonly window: RetentionWindow }> =
  [
    { value: "forever", window: { kind: "forever" } },
    { value: "7", window: { kind: "duration-days", days: 7 } },
    { value: "30", window: { kind: "duration-days", days: 30 } },
    { value: "90", window: { kind: "duration-days", days: 90 } },
    { value: "365", window: { kind: "duration-days", days: 365 } },
  ];

/** The select value that stands for a window, also one saved outside the listed lengths. */
function retentionWindowValue(window: RetentionWindow): string {
  return window.kind === "forever" ? "forever" : String(window.days);
}

/** Whether two scopes name the same computer, Project or thread. */
function sameRetentionScope(left: RetentionScope, right: RetentionScope): boolean {
  if (left.kind === "host") return right.kind === "host";
  if (left.kind === "project")
    return right.kind === "project" && left.projectId === right.projectId;
  return right.kind === "thread" && left.mode === right.mode && left.threadId === right.threadId;
}

export interface PrivacyTarget {
  readonly id: string;
  readonly title: string;
  readonly mode: "chat" | "work" | "code";
}

function privacyProjects(state: DataMapState): ReadonlyArray<PrivacyTarget> {
  if (state.kind !== "ready" || state.report.projects.kind !== "known") return [];
  return state.report.projects.projects.map((project) => ({
    id: project.projectId,
    title: project.name,
    mode: project.type,
  }));
}

function PrivacyTargetSearch({
  id,
  label,
  onSelect,
  query,
  setQuery,
  targets,
}: {
  readonly id: string;
  readonly label: string;
  readonly onSelect: (id: string) => void;
  readonly query: string;
  readonly setQuery: (value: string) => void;
  readonly targets: ReadonlyArray<PrivacyTarget>;
}) {
  const needle = query.trim().toLowerCase();
  const matches = targets.filter((target) => {
    if (needle === "") return true;
    return target.title.toLowerCase().includes(needle) || target.id.toLowerCase().includes(needle);
  });
  return (
    <div className="host-settings__field">
      <label htmlFor={id}>{label}</label>
      <OctantInput
        id={id}
        onChange={(event) => setQuery(event.currentTarget.value)}
        value={query}
      />
      <ul>
        {matches.map((target) => (
          <li key={target.id}>
            <OctantButton onClick={() => onSelect(target.id)} type="button" variant="secondary">
              {target.title} ({THREAD_TYPE_LABELS[target.mode]})
            </OctantButton>
          </li>
        ))}
      </ul>
      {matches.length === 0 ? <p className="host-settings__note">No matches.</p> : null}
    </div>
  );
}

function isRetentionScopeKind(value: string): value is RetentionScope["kind"] {
  return value === "host" || value === "project" || value === "thread";
}

function isThreadMode(value: string): value is "chat" | "work" | "code" {
  return value === "chat" || value === "work" || value === "code";
}

function ThreadRetentionPanel({
  client,
  projects,
  threads,
}: {
  readonly client: HostControlClient;
  readonly projects: ReadonlyArray<PrivacyTarget>;
  readonly threads: ReadonlyArray<PrivacyTarget>;
}) {
  const breakpointStore = useCodeDebugWindowStore();
  const [breakpointCleanup, setBreakpointCleanup] = useState<{
    readonly store: typeof breakpointStore;
    readonly threadIds: ReadonlyArray<string>;
  }>();
  const [state, setState] = useState<ThreadRetentionState | undefined>();
  const [scopeKind, setScopeKind] = useState<RetentionScope["kind"]>("host");
  const [mode, setMode] = useState<"chat" | "work" | "code">("chat");
  const [threadQuery, setThreadQuery] = useState("");
  const [threadId, setThreadId] = useState("");
  const [projectQuery, setProjectQuery] = useState("");
  const [projectId, setProjectId] = useState("");
  // The window being saved, shown for its scope until the answer arrives.
  const [savingWindow, setSavingWindow] = useState<{
    readonly scope: RetentionScope;
    readonly value: string;
  }>();
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<SetThreadRetentionOutcome | PurgeThreadsOutcome>();
  const [purgeFailure, setPurgeFailure] = useState<string>();

  const load = useCallback(async () => {
    setState(await client.readThreadRetention());
  }, [client]);

  /** Removes this client's drafts and breakpoints for threads the host erased. */
  const forgetHere = async (
    purged: ReadonlyArray<Pick<ThreadPurgeTombstone, "mode"> & { readonly threadId: string }>,
  ) => {
    purgeComposerThreadDrafts(purged.map((thread) => String(thread.threadId)));
    await import("../composer/composerStashStore")
      .then(({ removePurgedComposerDrafts }) => removePurgedComposerDrafts(LOCAL_HOST_ID, purged))
      .catch(() => undefined);
    const failedIds = purged
      .filter((thread) => thread.mode === "code")
      .map((thread) => String(thread.threadId))
      .filter((id) => !breakpointStore.purgeThread(id));
    setBreakpointCleanup({ store: breakpointStore, threadIds: failedIds });
  };

  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  const scope = (): RetentionScope | undefined => {
    if (scopeKind === "host") return { kind: "host" };
    if (scopeKind === "project") {
      const selected = projects.find((project) => project.id === projectId);
      return selected === undefined
        ? undefined
        : { kind: "project", projectId: selected.id as never };
    }
    const selected = threads.find((thread) => thread.id === threadId && thread.mode === mode);
    return selected === undefined
      ? undefined
      : { kind: "thread", mode, threadId: selected.id as never };
  };

  // The select shows the window saved for the chosen scope, so what it shows is
  // what is in force and any other choice is a change to save. Started at
  // "Keep forever" whatever was saved, it could not clear a saved window:
  // choosing the choice already shown changes nothing. This computer keeps
  // threads forever until a window is saved for it; a Project or thread with no
  // window of its own shows none.
  const selectedScope = scope();
  const savedWindow = (() => {
    if (state === undefined || selectedScope === undefined) return undefined;
    const entry = state.windows.find((candidate) =>
      sameRetentionScope(candidate.scope, selectedScope),
    );
    if (entry !== undefined) return retentionWindowValue(entry.window);
    return selectedScope.kind === "host" ? "forever" : undefined;
  })();
  const shownWindow =
    savingWindow !== undefined &&
    selectedScope !== undefined &&
    sameRetentionScope(savingWindow.scope, selectedScope)
      ? savingWindow.value
      : (savedWindow ?? "");
  const windowChoices = [
    { id: "forever", label: "Keep forever" },
    { id: "7", label: "7 days" },
    { id: "30", label: "30 days" },
    { id: "90", label: "90 days" },
    { id: "365", label: "365 days" },
  ];
  // A window saved at another length stays readable as the choice in force.
  if (savedWindow !== undefined && !windowChoices.some((choice) => choice.id === savedWindow))
    windowChoices.push({ id: savedWindow, label: `${savedWindow} days` });

  return (
    <SettingsSection
      title="Thread retention"
      description="Set how long history is kept, or permanently delete chosen thread history."
      tone="danger"
    >
      {/* Each choice is a row of its own, its words at the start and its
          control at the end; Purge stands last, in a group of its own. */}
      <div className="setgroup" id="settings-thread-retention">
        <SettingRow
          description="This computer, one Project or one thread."
          htmlFor="thread-retention-scope"
          label="Scope"
          scope="host"
          settingId="thread-retention-scope"
        >
          <OctantSelectField
            className="settings-view__select"
            id="thread-retention-scope"
            onValueChange={(value) => {
              if (isRetentionScopeKind(value)) setScopeKind(value);
            }}
            options={[
              { id: "host", label: "This computer" },
              { id: "project", label: "One Project" },
              { id: "thread", label: "One thread" },
            ]}
            value={scopeKind}
          />
        </SettingRow>
        {scopeKind === "project" ? (
          <PrivacyTargetSearch
            id="thread-retention-project"
            label="Find a Project"
            onSelect={(id) => {
              const selected = projects.find((project) => project.id === id);
              setProjectId(id);
              setProjectQuery(selected?.title ?? id);
            }}
            query={projectQuery}
            setQuery={(value) => {
              setProjectQuery(value);
              setProjectId("");
            }}
            targets={projects}
          />
        ) : null}
        {scopeKind === "thread" ? (
          <>
            <SettingRow
              description="Choose which threads to search."
              htmlFor="thread-retention-mode"
              label="Thread type"
              scope="host"
              settingId="thread-retention-mode"
            >
              <OctantSelectField
                className="settings-view__select"
                id="thread-retention-mode"
                onValueChange={(value) => {
                  if (isThreadMode(value)) {
                    setMode(value);
                    const selected = threads.find((thread) => thread.id === threadId);
                    if (selected !== undefined && selected.mode !== value) {
                      setThreadId("");
                      setThreadQuery("");
                    }
                  }
                }}
                options={THREAD_TYPE_OPTIONS}
                value={mode}
              />
            </SettingRow>
            <PrivacyTargetSearch
              id="thread-retention-thread"
              label="Find a thread"
              onSelect={(id) => {
                const selected = threads.find((thread) => thread.id === id);
                if (selected !== undefined) setMode(selected.mode);
                setThreadId(id);
                setThreadQuery(selected?.title ?? id);
              }}
              query={threadQuery}
              setQuery={(value) => {
                setThreadQuery(value);
                setThreadId("");
              }}
              targets={threads.filter((thread) => thread.mode === mode)}
            />
          </>
        ) : null}
        <SettingRow
          description={`Default for this computer: ${formatRetentionWindow(state)}; only a purge you confirm removes threads.`}
          htmlFor="thread-retention-window"
          label="Retention window"
          more="A confirmed purge removes the named thread, or expired threads in a Project or on this computer, from ordinary reads, including derived projections and that thread's own journal events. Unsent composer drafts for those threads are removed from this client. Other threads, Projects, usage, and credentials stay. The database may keep the bytes until its next rebuild."
          scope="host"
          settingId="thread-retention-window"
        >
          {/* Choosing a window sets it for the chosen scope at once, as every
              other select on the page does; a separate Set button stacked under
              the select pushed the row's sentence down. */}
          <OctantSelectField
            className="settings-view__select"
            disabled={busy || selectedScope === undefined}
            id="thread-retention-window"
            onValueChange={(value) => {
              const window = WINDOW_OPTIONS.find((option) => option.value === value)?.window;
              if (selectedScope === undefined || window === undefined) return;
              setSavingWindow({ scope: selectedScope, value });
              setBusy(true);
              void client
                .setThreadRetention({ scope: selectedScope, window })
                .then((result) => {
                  setOutcome(result);
                  setPurgeFailure(undefined);
                  // Success is the state snapshot; only a refusal carries `kind`.
                  if (!("kind" in result)) setState(result);
                })
                .finally(() => {
                  setSavingWindow(undefined);
                  setBusy(false);
                });
            }}
            options={windowChoices}
            placeholder={state !== undefined && selectedScope !== undefined ? "Not set" : ""}
            value={shownWindow}
          />
        </SettingRow>
      </div>
      <div className="setgroup">
        <SettingRow
          description={
            <>
              Permanently erases the chosen threads and their history.
              <label className="host-settings__purge-confirm">
                <OctantCheckbox
                  checked={confirmPurge}
                  onChange={(event) => setConfirmPurge(event.currentTarget.checked)}
                />
                I understand this permanently erases the selected thread history.
              </label>
            </>
          }
          label="Purge thread history"
          scope="host"
          settingId="thread-retention-purge"
        >
          <OctantButton
            disabled={busy || !confirmPurge || scope() === undefined}
            onClick={() => {
              const next = scope();
              if (next === undefined) return;
              const known = state;
              setBusy(true);
              setPurgeFailure(undefined);
              void client
                .purgeThreads({ scope: next, confirm: true })
                .then(
                  async (result) => {
                    setOutcome(result);
                    if (!("kind" in result)) {
                      await forgetHere([...result.purged, ...result.alreadyPurged]);
                    }
                    // A reload that fails leaves the report of the purge standing.
                    await load().catch(() => undefined);
                  },
                  async (error: unknown) => {
                    // Only the failure of the purge itself: the words of the host,
                    // what stopped it and what to do. (No apostrophes in this
                    // handler: the stylesheet check reads them as quotes.)
                    setOutcome(undefined);
                    setPurgeFailure(
                      error instanceof Error ? error.message : "The purge could not be completed.",
                    );
                    // A purge stopped part way has erased the threads before
                    // the stop: the tombstones new since the last read name
                    // them, so their drafts here go now rather than at the
                    // next purge. An older tombstone may name a thread that
                    // moved away and back, live again under the same id.
                    const retention = await client.readThreadRetention().catch(() => undefined);
                    if (retention === undefined) return;
                    setState(retention);
                    if (known === undefined) return;
                    const before = new Set(known.tombstones.map(tombstoneKey));
                    await forgetHere(
                      retention.tombstones.filter(
                        (tombstone) => !before.has(tombstoneKey(tombstone)),
                      ),
                    );
                  },
                )
                .finally(() => {
                  setBusy(false);
                  setConfirmPurge(false);
                });
            }}
            size="sm"
            type="button"
            variant="destructive"
          >
            Purge
          </OctantButton>
        </SettingRow>
        {/* What a purge deletes and keeps is the group's own grey fold row
            under the sentence the tick box agrees to: in view it ran to five
            lines, and as the row's More its chevron sat indented. It reads
            as a row's sentence does. */}
        <SettingsFold title="What a purge removes">
          <div className="setrow-hint">
            It deletes {purgeScopeList(THREAD_PURGE_DELETED_SCOPES)}, including any managed
            worktrees and initialized submodule commits inside them. It keeps{" "}
            {purgeScopeList(THREAD_PURGE_RETAINED_SCOPES)}. It keeps the totals in{" "}
            {purgeScopeList(THREAD_PURGE_DELINKED_SCOPES)} but removes the thread from them.
          </div>
        </SettingsFold>
      </div>
      {breakpointCleanup?.store === breakpointStore && breakpointCleanup.threadIds.length > 0 ? (
        <SettingsState kind="error">
          Thread history was deleted, but saved breakpoint settings could not be removed. Check this
          browser's device storage, then retry cleanup.
          <OctantButton
            type="button"
            variant="secondary"
            onClick={() => {
              const failedIds = breakpointCleanup.threadIds.filter(
                (id) => !breakpointCleanup.store.purgeThread(id),
              );
              setBreakpointCleanup({ store: breakpointCleanup.store, threadIds: failedIds });
            }}
          >
            Retry breakpoint cleanup
          </OctantButton>
        </SettingsState>
      ) : null}
      {purgeFailure === undefined ? null : (
        <SettingsState kind="error">{purgeFailure}</SettingsState>
      )}
      {outcome === undefined ? null : "kind" in outcome ? (
        <SettingsState kind="error">{outcome.guidance}</SettingsState>
      ) : "operation" in outcome ? (
        <SettingsState kind="success">
          Purged {outcome.purged.length} thread{outcome.purged.length === 1 ? "" : "s"}
          {outcome.alreadyPurged.length === 0
            ? ""
            : `, ${outcome.alreadyPurged.length} already purged`}
          . Deleted {outcome.deleted.length === 0 ? "nothing" : purgeScopeList(outcome.deleted)}.
          Kept {purgeScopeList(outcome.retained)}.{keptFilesSentence(outcome)}
        </SettingsState>
      ) : (
        <SettingsState kind="success">Retention window saved.</SettingsState>
      )}
    </SettingsSection>
  );
}

/**
 * What a purge deletes and keeps, in words. The scopes are the host's names
 * for its stores; printed as they are, the sentence before Purge read
 * "thread-journal, thread-projections, sqlite-free-pages".
 */
const PURGE_SCOPE_WORDS: Readonly<
  Record<ThreadRetentionDeletedScope | ThreadRetentionRetainedScope, string>
> = {
  "thread-journal": "the thread's history",
  "thread-projections": "its saved views",
  "thread-content": "its messages",
  "thread-attachments": "its attachments",
  "thread-canvases": "its canvases",
  "thread-sessions": "its provider sessions",
  "managed-worktrees": "its worktrees",
  "project-memory": "Project memory it wrote",
  "project-canvases": "Project canvases it made",
  "host-identity": "this computer's identity",
  "store-schema": "the database layout",
  "other-threads": "other threads",
  projects: "Projects",
  "usage-records": "usage records",
  "purge-tombstone": "a note that the thread was purged",
  credentials: "credentials",
  "external-repositories": "repositories outside Octant",
  "sqlite-free-pages": "space the database has not reused yet",
};

function purgeScopeList(
  scopes: ReadonlyArray<ThreadRetentionDeletedScope | ThreadRetentionRetainedScope>,
): string {
  const words = scopes.map((scope) => PURGE_SCOPE_WORDS[scope]);
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`;
}

function tombstoneKey(tombstone: Pick<ThreadPurgeTombstone, "mode" | "threadId">): string {
  return `${tombstone.mode}:${String(tombstone.threadId)}`;
}

/**
 * Names the files a purge did not delete because their folder now opens
 * through a link. Such a folder may lead into a folder of the person's that
 * holds the same names, so a file found there may be theirs and not the
 * mirror's: the sentence says it may still be there and asks them to check
 * before deleting anything, rather than telling them to delete it. A paired
 * device is sent the count without the paths.
 */
function keptFilesSentence(report: ThreadPurgeReport): string {
  const listed = report.keptFiles ?? [];
  const total = Math.max(report.keptFileCount ?? 0, listed.length);
  if (total === 0) return "";
  const one = total === 1;
  const names = listed.map((file) => `${file.folder}/${file.path}`);
  const more = total - listed.length;
  if (listed.length > 0 && more > 0) names.push(`and ${more} more`);
  const where = one
    ? `A file mirrored from a purged thread may still be ${names.length === 0 ? "on disk" : `at ${names.join(", ")}`}.`
    : `${total} files mirrored from purged threads may still be on disk${names.length === 0 ? "" : `: ${names.join(", ")}`}.`;
  const why = one
    ? "The folder it was mirrored to now opens through a link, so the purge did not delete through it. Check it before deleting anything: it may be a file of yours with the same name."
    : "The folder they were mirrored to now opens through a link, so the purge did not delete through it. Check them before deleting anything: they may be files of yours with the same names.";
  return ` ${where} ${why}`;
}

/**
 * The host's health in words: the store and the events it has replayed, who is
 * connected, and memory. "Replay (journal / projections)" named the mechanism.
 */
function readinessFacts(
  status: HostControlStatus,
): ReadonlyArray<{ readonly label: string; readonly value: ReactNode }> {
  return [
    {
      label: "Database",
      value: `${status.readiness.store.state === "current" ? "Up to date" : status.readiness.store.state}, integrity ${status.readiness.store.integrity}`,
    },
    {
      label: "Events read back",
      // Counts in words, in the card's one face; the code face is for ids.
      value: `${status.readiness.replay.journalHead} recorded, ${status.readiness.replay.projections} applied`,
    },
    { label: "Connected windows", value: status.readiness.clientsConnected },
    { label: "Uptime", value: formatUptime(status.readiness.uptimeSeconds) },
    {
      label: "Active work",
      // Reporting "0 (attention required)" reads as a contradiction, so the
      // qualifier only appears when there is live work to attend to.
      value: `${status.work.active}${status.work.attentionRequired && status.work.active > 0 ? " (attention required)" : ""}`,
    },
    ...(status.memory === undefined
      ? []
      : [
          { label: "Memory", value: hostMemoryFact(status.memory) },
          ...(status.memory.lastRelief === undefined
            ? []
            : [{ label: "Last memory relief", value: hostReliefFact(status.memory.lastRelief) }]),
          ...(status.memory.previousStop === undefined
            ? []
            : [
                {
                  label: "Last unexpected stop",
                  value: `${formatMemoryEventTime(status.memory.previousStop.lastSeenAt)}, Octant using ${status.memory.previousStop.processMegabytes} MB`,
                },
              ]),
        ]),
  ];
}

/**
 * Why Stop or Restart is held back, each reason once: on Windows both read
 * the same sentence. They stood as loose lines under the card, 2px from it.
 */
function lifecycleReasons(lifecycle: HostControlStatus["lifecycle"]): ReadonlyArray<string> {
  const reasons = [lifecycle.stop, lifecycle.restart].flatMap((action) =>
    action.kind === "unavailable" ? [action.reason] : [],
  );
  return [...new Set(reasons)];
}

/**
 * A host sentence that names a command between backticks: the command is
 * something to type, so it takes the code face, and the backticks go.
 */
function splitCommandSentences(reasons: ReadonlyArray<string>): {
  readonly plain: ReadonlyArray<string>;
  readonly commands: ReadonlyArray<string>;
} {
  const sentences = reasons.flatMap((reason) => reason.split(/(?<=\.)\s+/));
  return {
    plain: sentences.filter((sentence) => !sentence.includes("`")),
    commands: sentences.filter((sentence) => sentence.includes("`")),
  };
}

function CommandWords({ text }: { readonly text: string }) {
  return (
    <>
      {text
        .split("`")
        .map((part, index) =>
          index % 2 === 1 ? (
            <code key={index}>{part}</code>
          ) : (
            <Fragment key={index}>{part}</Fragment>
          ),
        )}
    </>
  );
}

/**
 * A host's sentence with each hyphenated word kept on one line: the row broke
 * "per-user" after its hyphen, leaving "user" to start the next line.
 */
function UnbrokenWords({ text }: { readonly text: string }) {
  return (
    <>
      {text.split(/(\S+-\S+)/).map((part, index) =>
        index % 2 === 1 ? (
          <span className="host-settings__word" key={index}>
            {part}
          </span>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </>
  );
}

/** An id or version: the mono identifier role at the row's control edge. */
function Identifier({ children }: { readonly children: string }) {
  return <span className="oct-meta--mono">{children}</span>;
}

function BackupOutcomeView({ outcome }: { readonly outcome: HostBackupOutcome }) {
  if (outcome.kind === "failed") {
    return (
      <OctantAlert className="settings-section-line" tone="warning">
        The backup was not created ({outcome.code}). Check the logs on this computer.
      </OctantAlert>
    );
  }
  return (
    <p aria-live="polite" className="settings-section-line">
      Backup {outcome.label} created — migration version {outcome.migrationVersion}, journal head{" "}
      {outcome.journalHead}, {outcome.byteLength.toLocaleString("en")} bytes.
    </p>
  );
}

function formatUptime(uptimeSeconds: number): string {
  const hours = Math.floor(uptimeSeconds / 3_600);
  const minutes = Math.floor((uptimeSeconds % 3_600) / 60);
  if (hours === 0 && minutes === 0) return `${uptimeSeconds}s`;
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
}

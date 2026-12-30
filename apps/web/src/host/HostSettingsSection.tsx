import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { isThreadRoute, type ThreadRoute } from "@octant/contracts/thread-route";
import { Fragment, type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { Schema } from "effect";
import type { HostControlClient } from "@octant/client-runtime/host-control-client";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type {
  HostControlStatus,
  HostBackupOutcome,
  HostLifecycleAction,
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
import { HostPrivacyExportRow, useHostPrivacyExport } from "./HostPrivacyExport";
import { driverLabel } from "../providers/providerSettingsPresentation";
import { useConnectShares } from "../connect/useConnectShares";
import { getInjectedHostBridge, hubAdministrationOf } from "../shell/hostBridge";
import { THREAD_SCOPE_LABELS, THREAD_SCOPE_OPTIONS } from "../shell/threadScopeLabels";
import { OctantBadge } from "../ui/base/OctantBadge";
import { OctantButton } from "../ui/base/OctantButton";
import { type ConfirmQuestion, OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantFieldError, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { formatBytes } from "../ui/formatBytes";
import {
  SettingGroup,
  SettingRow,
  SettingsAddField,
  SettingsFold,
  SettingsSection,
  SettingsState,
  SettingsStateWord,
} from "../settings/primitives";
import {
  AutomationNotificationSettings,
  type AutomationNotificationSettingsProps,
} from "./AutomationNotificationSettings";
import type { HostDataMap } from "@octant/contracts/host-data-map";
import { HostDataMapView } from "./HostDataMap";
import { HostValueRows } from "./HostValueRows";
import { RestoreBackupRow, type RestoreBackupBridge } from "./RestoreBackupRow";
import { formatMemoryEventTime, hostMemoryFact, hostReliefFact } from "./hostMemoryNotice";
import { copyToClipboard } from "./hubEntranceAction";
import { interfaceLocale } from "../theme/interfaceLocale";

/**
 * The Settings pages for one local or headless host: This computer holds the
 * background service, its memory and its resources, Diagnostics what is read
 * when something is wrong. Every state is honest: unreachable hosts,
 * refused transitions, and failed backups render as such — never as
 * fabricated success. All authority checks happen server-side; this
 * component only renders what the authenticated host control surface
 * returned.
 */

export interface HostSettingsSectionProps {
  readonly client: HostControlClient;
  readonly automationNotifications?: AutomationNotificationSettingsProps["client"];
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
  /** Diagnostics only: saving reports, under the health line. */
  readonly reports?: ReactNode;
  /** Diagnostics only: how much the journal grew, among the readings for support. */
  readonly journalGrowth?: ReactNode;
  /** Diagnostics only: where each file lives, last in the details for support. */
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
  foreground: "octant server run",
  web: "Web session",
  service: "Managed service",
};

/** The labels the host takes: the label becomes part of a file's name. */
const BACKUP_LABEL_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;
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
  if (capability === "private-listener") return "Remote access on a private network";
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

const policyUpdatedFormatter = new Intl.DateTimeFormat(interfaceLocale, {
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
  maintenance,
  resources,
  focusedSetting,
  view = "computer",
  reports,
  journalGrowth,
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

  if (statusState.kind !== "ready") {
    return (
      <section aria-label={pageName} className="host-settings" id={pageId}>
        <Fragment key="resources">{diagnostics ? null : resources}</Fragment>
        {statusState.kind === "loading" ? (
          <SettingsState kind="loading">Loading status…</SettingsState>
        ) : (
          <SettingsState kind="error">{statusState.message}</SettingsState>
        )}
        {statusState.kind === "loading" ? null : (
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
        )}
        {/* Resetting a layout, saving a report and finding a file are most
            wanted when the host is misbehaving, so a status that never settles
            or cannot be read hides none of them. */}
        <Fragment key="maintenance">{diagnostics ? null : maintenance}</Fragment>
        <Fragment key="reports">{diagnostics ? reports : null}</Fragment>
        <Fragment key="support">
          {diagnostics ? <SupportDetails dataMap={dataMap} journalGrowth={journalGrowth} /> : null}
        </Fragment>
      </section>
    );
  }

  const { status } = statusState;
  const policy = status.policy;
  const startsAutomatically = policy.kind === "known" && policy.enabled;
  const startupChange = status.lifecycle[startsAutomatically ? "disable" : "enable"];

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
    const health = hostHealth(status);
    return (
      <section
        aria-label="Diagnostics"
        aria-busy={refreshing}
        className="host-settings"
        id="settings-diagnostics"
      >
        {feedback}
        <SettingsSection actions={refreshAction} title="Health">
          <div className="setgroup">
            <SettingRow
              description={health.sentence}
              label="Octant on this computer"
              scope="host"
              settingId="host-health"
            >
              <SettingsStateWord tone={health.tone}>{health.word}</SettingsStateWord>
            </SettingRow>
          </div>
        </SettingsSection>
        {/* Keyed, so a report being saved and an open fold survive the status
            arriving. */}
        <Fragment key="reports">{reports}</Fragment>
        <Fragment key="support">
          <SupportDetails
            copyFocused={focusedSetting === "copy-support-details"}
            dataMap={dataMap}
            journalGrowth={journalGrowth}
            status={status}
          />
        </Fragment>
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
      {/* One thing, one group: whether it starts by itself, what runs now, and
          stopping it. */}
      <SettingsSection
        actions={refreshAction}
        description="Octant's own service on this computer. Windows, phones and automations connect to it."
        title="Background service"
      >
        <div className="setgroup">
          <SettingRow
            description={
              policy.kind === "known" ? (
                `Starts Octant when you sign in to this computer. ${policy.enabled ? "On" : "Off"} since ${policyUpdatedLabel(policy.updatedAt)}.`
              ) : (
                <>
                  Whether it starts by itself could not be read.{" "}
                  <CommandWords text={policy.reason} />
                </>
              )
            }
            {...(policy.kind === "known" && startupChange.kind === "unavailable"
              ? { more: <CommandWords text={startupChange.reason} /> }
              : {})}
            label="Automatic startup"
            scope="host"
            settingId="host-automatic-startup"
          >
            <OctantSwitch
              checked={startsAutomatically}
              describedBy="host-automatic-startup-description"
              disabled={lifecycleBusy || startupChange.kind === "unavailable"}
              label="Automatic startup"
              onCheckedChange={(checked) => void runLifecycle(checked ? "enable" : "disable")}
            />
          </SettingRow>
          <HostValueRows
            rows={[
              { label: "Runs as", value: OWNER_MODE_LABELS[status.identity.serviceMode] },
              { label: "Octant version", value: status.versions.server },
              { label: "Uptime", value: formatUptime(status.readiness.uptimeSeconds) },
            ]}
          />
          <SettingRow
            description={
              <>
                Restart brings it back by itself. Stop leaves it down until Octant starts again.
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
            label="Restart or stop"
            scope="host"
            settingId="host-lifecycle"
          >
            <div className="host-settings__controls">
              {/* Restart brings the work back by itself, so only Stop asks. */}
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
                Stop…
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

      {status.memory === undefined ? null : (
        <SettingsSection
          description="When Octant counts memory as low and frees idle work."
          title="Memory"
        >
          <HostMemoryLimits client={client} memory={status.memory} onSaved={() => void refresh()} />
        </SettingsSection>
      )}

      {automationNotifications === undefined ? null : (
        <AutomationNotificationSettings
          client={automationNotifications}
          focused={focusedSetting === "host-automation-notifications"}
        />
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
  children,
  dataFolder,
  dataFolderNotice,
  restoreBridge,
  focusedSetting,
  threads = [],
}: {
  readonly client: HostControlClient;
  /** The page's other sections, between Your data and retention, so Purge stays last. */
  readonly children?: ReactNode;
  /** The data folder's rows, first in Your data; absent where it cannot be moved. */
  readonly dataFolder?: ReactNode;
  /** The data folder's notice and dialogs, after Your data's group. */
  readonly dataFolderNotice?: ReactNode;
  /** The desktop app that runs this host, which alone can stop it to put a backup back. */
  readonly restoreBridge?: RestoreBackupBridge | undefined;
  readonly focusedSetting?: string | undefined;
  readonly threads?: ReadonlyArray<PrivacyTarget>;
}) {
  const backupLabelId = useId();
  const [dataMapState, setDataMapState] = useState<DataMapState>({ kind: "loading" });
  const [backupLabel, setBackupLabel] = useState("");
  const [backupState, setBackupState] = useState<BackupState>({ kind: "idle" });
  const [lastBackup, setLastBackup] = useState<HostControlStatus["lastBackup"]>();
  const exporter = useHostPrivacyExport(() => client.exportHost());

  const readLastBackup = useCallback(async () => {
    try {
      setLastBackup((await client.status()).lastBackup);
    } catch {
      // The row then says what a backup is, and nothing about the last one.
      setLastBackup(undefined);
    }
  }, [client]);
  useEffect(() => {
    void readLastBackup();
  }, [readLastBackup]);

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
      if (outcome.kind === "created") void readLastBackup();
    } catch (error) {
      setBackupState({
        kind: "error",
        message:
          error instanceof Error ? error.message : "The backup request could not be delivered.",
      });
    }
  };

  const trimmedBackupLabel = backupLabel.trim();
  const backupLabelValid =
    trimmedBackupLabel === "" || BACKUP_LABEL_PATTERN.test(trimmedBackupLabel);

  return (
    <section aria-label="Data & storage" className="host-settings" id="settings-data">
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
            {...backupAnswer(backupState)}
            description={
              lastBackup === undefined
                ? "A copy of Octant's database, to go back to."
                : `A copy of Octant's database, to go back to. Last one ${formatMemoryEventTime(lastBackup.at)}, ${formatBytes(lastBackup.byteLength)}.`
            }
            label="Backup"
            scope="host"
            settingId="host-backup"
          >
            <SettingsAddField
              addDisabled={backupState.kind === "pending" || !backupLabelValid}
              addLabel={backupState.kind === "pending" ? "Creating backup…" : "Create backup"}
              error={
                backupLabelValid ? undefined : (
                  <OctantFieldError id={`${backupLabelId}-error`}>
                    Use lowercase letters, digits and dashes, starting with a letter or digit.
                  </OctantFieldError>
                )
              }
              label={<OctantFieldLabel htmlFor={backupLabelId}>Name (optional)</OctantFieldLabel>}
              onAdd={() => void runBackup()}
            >
              <OctantInput
                {...(backupLabelValid
                  ? {}
                  : { "aria-describedby": `${backupLabelId}-error`, "aria-invalid": true })}
                autoCapitalize="off"
                autoComplete="off"
                id={backupLabelId}
                maxLength={32}
                onChange={(event) => setBackupLabel(event.target.value)}
                // The placeholder shows the form a name takes; a word that is
                // not one is no misspelling to underline.
                placeholder="before-upgrade"
                spellCheck={false}
                value={backupLabel}
              />
            </SettingsAddField>
          </SettingRow>
          <RestoreBackupRow bridge={restoreBridge} lastBackup={lastBackup} />
          <HostPrivacyExportRow exporter={exporter} />
        </div>
        {dataFolderNotice}
      </SettingsSection>

      {children}

      {/* Purging history is the page's destructive group, so it sits last. */}
      <ThreadRetention
        client={client}
        focusedSetting={focusedSetting}
        projects={privacyProjects(dataMapState)}
        threads={threads}
      />
    </section>
  );
}

/**
 * Where each of this computer's files lives, in Diagnostics' details for
 * support: paths are what a person reads out when something is wrong, and on
 * Data & storage they stood as a wall of folders above the backup row.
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
  if (state.kind === "ready") return <HostDataMapView report={state.report} />;
  return (
    <SettingGroup label="Data map">
      <SettingsState kind={state.kind}>
        {state.kind === "loading" ? "Loading data map…" : state.message}
      </SettingsState>
    </SettingGroup>
  );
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
  readonly mode: ThreadRoute;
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
              {target.title} ({THREAD_SCOPE_LABELS[target.mode]})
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

/**
 * How long threads are kept, then Purge in a group of its own, last on the
 * page. Both act on the scope chosen here, so the purge says which it is.
 */
function ThreadRetention({
  client,
  focusedSetting,
  projects,
  threads,
}: {
  readonly client: HostControlClient;
  readonly focusedSetting: string | undefined;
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
  const [mode, setMode] = useState<ThreadRoute>(THREAD_ROUTE.text);
  const [threadQuery, setThreadQuery] = useState("");
  const [threadId, setThreadId] = useState("");
  const [projectQuery, setProjectQuery] = useState("");
  const [projectId, setProjectId] = useState("");
  // The window being saved, shown for its scope until the answer arrives.
  const [savingWindow, setSavingWindow] = useState<{
    readonly scope: RetentionScope;
    readonly value: string;
  }>();
  const [confirmingPurge, setConfirmingPurge] = useState(false);
  const purgeOpener = useRef<HTMLButtonElement>(null);
  const retentionRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [windowOutcome, setWindowOutcome] = useState<SetThreadRetentionOutcome>();
  const [purgeOutcome, setPurgeOutcome] = useState<PurgeThreadsOutcome>();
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
      .filter((thread) => thread.mode === THREAD_ROUTE.checkout)
      .map((thread) => String(thread.threadId))
      .filter((id) => !breakpointStore.purgeThread(id));
    setBreakpointCleanup({ store: breakpointStore, threadIds: failedIds });
  };

  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  // Search and moved links land on retention; its section has no row of that
  // id, so it reveals itself and moves focus to its first control, as a row does.
  useEffect(() => {
    if (focusedSetting !== "thread-retention" || retentionRef.current === null) return;
    const control = retentionRef.current.querySelector<HTMLElement>(
      ':is(button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])):not(:disabled)',
    );
    control?.focus();
    retentionRef.current.scrollIntoView?.({ block: "start" });
  }, [focusedSetting]);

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

  const bridge = getInjectedHostBridge();
  const connectShares = useConnectShares(
    bridge?.managedInOctant === true ? undefined : hubAdministrationOf(bridge),
    { for: "notice" },
  );
  const allOwned = connectShares?.status?.own ?? [];
  const ownedWithPeople = allOwned.filter((item) => item.people > 0);
  const hasUnverifiedRemoteOwn =
    allOwned.some((item) => item.canvasId === undefined || item.standing.kind === "waits-for") ||
    (connectShares?.status?.strangers?.length ?? 0) > 0;
  const affectedSharedOwn = ownedWithPeople.filter((item) => {
    if (selectedScope === undefined) return false;
    if (selectedScope.kind === "host") return item.canvasId !== undefined;
    if (selectedScope.kind === "project") {
      return (
        item.projectId !== undefined && String(item.projectId) === String(selectedScope.projectId)
      );
    }
    return (
      item.threadId !== undefined &&
      String(item.threadId) === String(selectedScope.threadId) &&
      (item.threadMode === undefined || item.threadMode === selectedScope.mode)
    );
  });
  const sharedArtifactsCount = affectedSharedOwn.length;
  const allOwnedAffected =
    selectedScope?.kind === "host" &&
    !hasUnverifiedRemoteOwn &&
    sharedArtifactsCount === ownedWithPeople.length;
  const sharedPeopleUnique =
    sharedArtifactsCount === 1
      ? affectedSharedOwn[0]?.people
      : allOwnedAffected
        ? connectShares?.status?.people?.count
        : undefined;

  const purgeTarget =
    selectedScope === undefined
      ? undefined
      : purgeTargetWords(selectedScope, {
          project: projects.find((project) => project.id === projectId)?.title,
          thread: threads.find((thread) => thread.id === threadId && thread.mode === mode)?.title,
        });

  const purge = () => {
    if (selectedScope === undefined) return;
    const known = state;
    setBusy(true);
    setPurgeFailure(undefined);
    void client
      .purgeThreads({ scope: selectedScope, confirm: true })
      .then(
        async (result) => {
          setPurgeOutcome(result);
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
          setPurgeOutcome(undefined);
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
            retention.tombstones.filter((tombstone) => !before.has(tombstoneKey(tombstone))),
          );
        },
      )
      .finally(() => {
        setBusy(false);
        setConfirmingPurge(false);
      });
  };

  return (
    <>
      <div ref={retentionRef}>
        <SettingsSection
          title="Thread retention"
          description="How long history is kept before a purge may remove it."
        >
          {/* Each choice is a row of its own, its words at the start and its
          control at the end. */}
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
                  label="Thread scope"
                  scope="host"
                  settingId="thread-retention-mode"
                >
                  <OctantSelectField
                    className="settings-view__select"
                    id="thread-retention-mode"
                    onValueChange={(value) => {
                      if (isThreadRoute(value)) {
                        setMode(value);
                        const selected = threads.find((thread) => thread.id === threadId);
                        if (selected !== undefined && selected.mode !== value) {
                          setThreadId("");
                          setThreadQuery("");
                        }
                      }
                    }}
                    options={THREAD_SCOPE_OPTIONS}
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
              more="A thread past its window stays until you purge. A window for one Project or one thread goes before this computer's."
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
                      setWindowOutcome(result);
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
          {windowOutcome === undefined ? null : "kind" in windowOutcome ? (
            <SettingsState kind="error">{windowOutcome.guidance}</SettingsState>
          ) : (
            <SettingsState kind="success">Retention window saved.</SettingsState>
          )}
        </SettingsSection>
      </div>
      <SettingsSection id="settings-thread-purge" title="Purge thread history" tone="danger">
        <div className="setgroup">
          <SettingRow
            description={
              purgeTarget === undefined
                ? "Choose the Project or thread under Thread retention first."
                : purgeTarget.sentence
            }
            label={purgeTarget?.label ?? "Nothing chosen"}
            accessibleLabel="Purge thread history"
            scope="host"
            settingId="thread-retention-purge"
          >
            <OctantButton
              aria-expanded={confirmingPurge}
              aria-haspopup="dialog"
              aria-label="Purge thread history"
              disabled={busy || purgeTarget === undefined}
              onClick={() => setConfirmingPurge(true)}
              ref={purgeOpener}
              size="sm"
              type="button"
              variant="destructive"
            >
              Purge…
            </OctantButton>
          </SettingRow>
          <SettingsFold title="What a purge removes">
            <div className="setrow-hint">
              It deletes {purgeScopeList(THREAD_PURGE_DELETED_SCOPES)}, including any managed
              worktrees and initialized submodule commits inside them, and unsent drafts for those
              threads on this device. It keeps {purgeScopeList(THREAD_PURGE_RETAINED_SCOPES)}. It
              keeps the totals in {purgeScopeList(THREAD_PURGE_DELINKED_SCOPES)} but removes the
              thread from them.
            </div>
          </SettingsFold>
        </div>
        <OctantDialogPresence>
          {confirmingPurge && purgeTarget !== undefined ? (
            <OctantConfirmDialog
              confirmLabel="Purge"
              destructive
              onCancel={() => setConfirmingPurge(false)}
              onConfirm={purge}
              pending={busy}
              restoreFocus={purgeOpener}
              title={purgeTarget.question}
            >
              {purgeTarget.sentence} This cannot be undone. Backups made before it still hold the
              history.
              {sharedArtifactsCount > 0
                ? sharedPeopleUnique !== undefined && sharedPeopleUnique > 0
                  ? ` If any of your ${sharedArtifactsCount === 1 ? "1 shared artifact" : `${String(sharedArtifactsCount)} shared artifacts`} in this scope are deleted, ${sharedPeopleUnique === 1 ? "1 person" : `${String(sharedPeopleUnique)} people`} will lose access.`
                  : ` Deleting ${sharedArtifactsCount === 1 ? "1 shared artifact" : `${String(sharedArtifactsCount)} shared artifacts`} in this scope will end access for everyone ${sharedArtifactsCount === 1 ? "it is" : "they are"} shared with.`
                : ""}
            </OctantConfirmDialog>
          ) : null}
        </OctantDialogPresence>
        {breakpointCleanup?.store === breakpointStore && breakpointCleanup.threadIds.length > 0 ? (
          <SettingsState kind="error">
            Thread history was deleted, but saved breakpoint settings could not be removed. Check
            this browser's device storage, then retry cleanup.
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
        {purgeOutcome === undefined ? null : "kind" in purgeOutcome ? (
          <SettingsState kind="error">{purgeOutcome.guidance}</SettingsState>
        ) : (
          <SettingsState kind="success">
            Purged {purgeOutcome.purged.length} thread{purgeOutcome.purged.length === 1 ? "" : "s"}
            {purgeOutcome.alreadyPurged.length === 0
              ? ""
              : `, ${purgeOutcome.alreadyPurged.length} already purged`}
            . Deleted{" "}
            {purgeOutcome.deleted.length === 0 ? "nothing" : purgeScopeList(purgeOutcome.deleted)}.
            Kept {purgeScopeList(purgeOutcome.retained)}.{keptFilesSentence(purgeOutcome)}
          </SettingsState>
        )}
      </SettingsSection>
    </>
  );
}

/**
 * What a purge of the chosen scope erases, as the row and its dialog say it.
 * A computer or a Project loses only threads past their window; a Project also
 * loses its own memory and canvases, whatever its threads' windows are.
 */
function purgeTargetWords(
  scope: RetentionScope,
  names: { readonly project: string | undefined; readonly thread: string | undefined },
): { readonly label: string; readonly question: ConfirmQuestion; readonly sentence: string } {
  if (scope.kind === "host")
    return {
      label: "Expired threads on this computer",
      question: "Purge expired threads on this computer?",
      sentence: "Erases every thread that is past its retention window. Threads kept forever stay.",
    };
  if (scope.kind === "project") {
    const name = names.project ?? "this Project";
    return {
      label: name,
      question: `Purge ${name}?`,
      sentence: `Erases the Project's memory and artifacts, and its threads that are past their retention window. The Project itself stays.`,
    };
  }
  const name = names.thread ?? "this thread";
  return {
    label: name,
    question: `Purge ${name}?`,
    sentence: "Erases this thread and its history, whatever its retention window is.",
  };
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
  "thread-canvases": "its artifacts",
  "thread-sessions": "its provider sessions",
  "managed-worktrees": "its worktrees",
  "project-memory": "Project memory it wrote",
  "project-canvases": "Project artifacts it made",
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
 * How Octant is doing on this computer, in one word and one sentence, and only
 * what the host read: the check of its database at the start, the memory it
 * watches, and a run that ended without a clean stop. A count of open sessions
 * or of recorded events says nothing about health, so it is not read as one.
 */
export function hostHealth(status: HostControlStatus): {
  readonly tone: "ok" | "attention" | "failed";
  readonly word: string;
  readonly sentence: string;
} {
  const { store } = status.readiness;
  if (store.integrity !== "ok" || store.state !== "current") {
    return {
      tone: "failed",
      word: "Needs repair",
      sentence:
        "Octant found a problem in its database. Save diagnostics below before you restart, and send the file with your report.",
    };
  }
  const memory = status.memory;
  if (memory !== undefined && memory.pressure !== "normal") {
    return {
      tone: "attention",
      word: memory.pressure === "critical" ? "Memory very low" : "Memory low",
      sentence: `Octant uses ${memory.processMegabytes} MB. It frees idle work when memory runs short and leaves running turns alone.`,
    };
  }
  if (memory?.previousStop !== undefined) {
    return {
      tone: "attention",
      word: "Restarted",
      sentence: `Octant stopped unexpectedly ${formatMemoryEventTime(memory.previousStop.lastSeenAt)} and is running again.`,
    };
  }
  return {
    tone: "ok",
    word: "No problems found",
    sentence: `Its database opened without problems ${formatUptime(status.readiness.uptimeSeconds)} ago${memory === undefined ? "" : ", and memory is normal"}.`,
  };
}

interface SupportFact {
  readonly label: string;
  readonly value: string;
}

function versionFacts(status: HostControlStatus): ReadonlyArray<SupportFact> {
  return [
    { label: "Octant version", value: status.versions.server },
    { label: "Wire version", value: status.versions.wire },
    { label: "Computer ID", value: status.identity.hostId },
    { label: "Instance", value: status.identity.instanceId },
  ];
}

/**
 * The host's readings for support. The number of read models beside the number
 * of events read as events not yet applied ("110 recorded, 51 applied") on a
 * computer with nothing wrong, so only the events are counted.
 */
function readingFacts(status: HostControlStatus): ReadonlyArray<SupportFact> {
  const { readiness, memory } = status;
  return [
    {
      label: "Database",
      value: `${readiness.store.state === "current" ? "Up to date" : idWords(readiness.store.state)}, integrity ${readiness.store.integrity}`,
    },
    { label: "Events recorded", value: String(readiness.replay.journalHead) },
    // A window's access lasts a day past its last use, so this is not how many
    // are open now.
    { label: "Windows in the last 24 hours", value: String(readiness.clientsConnected) },
    { label: "Uptime", value: formatUptime(readiness.uptimeSeconds) },
    { label: "Open provider sessions", value: String(status.work.active) },
    ...(memory === undefined
      ? []
      : [
          { label: "Memory", value: hostMemoryFact(memory) },
          ...(memory.lastRelief === undefined
            ? []
            : [{ label: "Last memory relief", value: hostReliefFact(memory.lastRelief) }]),
          ...(memory.previousStop === undefined
            ? []
            : [
                {
                  label: "Last unexpected stop",
                  value: `${formatMemoryEventTime(memory.previousStop.lastSeenAt)}, Octant using ${memory.previousStop.processMegabytes} MB`,
                },
              ]),
        ]),
  ];
}

/** What Copy puts on the clipboard: the facts as they read, and no path or Project name. */
export function supportDetailsText(status: HostControlStatus): string {
  return [
    ...versionFacts(status),
    ...readingFacts(status),
    { label: "Capabilities", value: status.capabilities.map(capabilityLabel).join(", ") || "None" },
  ]
    .map((fact) => `${fact.label}: ${fact.value}`)
    .join("\n");
}

/**
 * What someone helping asks for: one Copy, and under it one fold, closed, with
 * everything it takes and where the files are. The files' places stay readable
 * while the status cannot be read.
 */
function SupportDetails({
  copyFocused = false,
  dataMap,
  journalGrowth,
  status,
}: {
  readonly copyFocused?: boolean;
  readonly dataMap: ReactNode;
  readonly journalGrowth: ReactNode;
  readonly status?: HostControlStatus;
}) {
  const [copied, setCopied] = useState<"copied" | "failed">();
  return (
    <SettingsSection id="settings-support-details" title="For support">
      <div className="setgroup">
        {status === undefined ? null : (
          <SettingRow
            description={
              copied === "failed"
                ? "The clipboard did not take it. Open the details and select them instead."
                : "Versions, ids and readings, never a path or a Project's name."
            }
            focused={copyFocused}
            label="Copy the details"
            scope="host"
            settingId="copy-support-details"
          >
            <OctantButton
              aria-label={copied === "copied" ? "Details copied" : "Copy details for support"}
              className="settings-view__action"
              onClick={() => {
                void copyToClipboard(supportDetailsText(status)).then((done) =>
                  setCopied(done ? "copied" : "failed"),
                );
              }}
              type="button"
              variant="secondary"
            >
              {copied === "copied" ? "Copied" : "Copy"}
            </OctantButton>
          </SettingRow>
        )}
        <SettingsFold
          title="Details for support"
          {...(status === undefined ? {} : { state: `Octant ${status.versions.server}` })}
        >
          {status === undefined ? null : (
            <>
              <SettingGroup label="Versions and ids">
                <HostValueRows
                  rows={versionFacts(status).map((fact) => ({
                    label: fact.label,
                    value: <Identifier>{fact.value}</Identifier>,
                  }))}
                />
              </SettingGroup>
              <SettingGroup label="Capabilities">
                {status.capabilities.length === 0 ? (
                  <SettingsState kind="empty">No platform capabilities reported.</SettingsState>
                ) : (
                  <ul aria-label="Capabilities" className="host-settings__capability-tags">
                    {status.capabilities.map((capability) => (
                      <li key={capability}>
                        <OctantBadge title={capability}>{capabilityLabel(capability)}</OctantBadge>
                      </li>
                    ))}
                  </ul>
                )}
              </SettingGroup>
            </>
          )}
          {status === undefined && journalGrowth === undefined ? null : (
            <SettingGroup label="Readings">
              {status === undefined ? null : <HostValueRows rows={readingFacts(status)} />}
              {journalGrowth}
            </SettingGroup>
          )}
          {dataMap}
        </SettingsFold>
      </div>
    </SettingsSection>
  );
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

/** What the last backup did, for the Backup row that asked for it. */
function backupAnswer(state: BackupState): { readonly problem?: string; readonly result?: string } {
  if (state.kind === "error") return { problem: state.message };
  if (state.kind !== "done") return {};
  if (state.outcome.kind === "failed") {
    return {
      problem: `The backup was not created (${state.outcome.code}). Check the logs on this computer.`,
    };
  }
  return {
    result: `Backup ${state.outcome.label} created, ${formatBytes(state.outcome.byteLength)}.`,
  };
}

function formatUptime(uptimeSeconds: number): string {
  const hours = Math.floor(uptimeSeconds / 3_600);
  const minutes = Math.floor((uptimeSeconds % 3_600) / 60);
  if (hours === 0 && minutes === 0) return `${uptimeSeconds}s`;
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
}

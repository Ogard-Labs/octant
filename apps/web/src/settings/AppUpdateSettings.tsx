import {
  incompatibleHostGuidance,
  maskedHostUpdateGuidance,
  pairedHostUpdateClient,
} from "./pairedHostUpdateClient";
import { type HostUpdateClient } from "@octant/client-runtime/host-update-client";
import type {
  FederatedHostLifecycleSnapshot,
  HostFederationLifecycle,
} from "@octant/client-runtime/host-federation-lifecycle";
import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import type { ProviderClient } from "@octant/client-runtime/provider-client";
import type { ShieldServersClient } from "@octant/client-runtime/shield-servers-client";
import type { ProviderInstanceId, ProviderRegistrySnapshot } from "@octant/contracts";
import type { AppUpdateChannel } from "@octant/contracts/shell";
import type {
  AppReleaseRing,
  AppUpdateState,
  NightlyDataChoice,
  NightlyDataState,
  NightlyInstallState,
} from "@octant/contracts/app-updates";
import {
  OCTANT_UPDATE_CHECK_DISCLOSURE,
  OCTANT_UPDATE_CHECK_INFERENCE,
} from "@octant/contracts/app-updates";
import { useEffect, useMemo, useRef, useState } from "react";
import { useDisplayNumbers, useSettingsDisplay } from "../privacy/displayMask";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import type {
  AppUpdateInstallOutcome,
  ClientUpdateBridge,
  BundledWhatsNew,
  OctantHostBridge,
} from "../shell/hostBridge";
import { FleetUpdateDialog } from "./FleetUpdateDialog";
import type { FleetUpdateSources } from "./fleetUpdateEngine";
import { HostUpdateManagementPanel } from "./HostUpdateManagementPanel";
import { NightlyOctantImportRow } from "./NightlyOctantImportRow";
import { SettingRow, SettingsDisclosure, SettingsFold, SettingsStateWord } from "./primitives";
import { acknowledgeWhatsNewOnce } from "./whatsNewAcknowledgement";
import { WhatsNewDialog } from "./WhatsNewDialog";
import "./app-update-settings.css";

export interface AppUpdateFleetProps {
  readonly localDisplayName: string;
  readonly localProviderClient?: Pick<ProviderClient, "bootstrap" | "execute"> | undefined;
  readonly localProviderSnapshot?: ProviderRegistrySnapshot | undefined;
  readonly localLatestVersions?: ReadonlyMap<ProviderInstanceId, string> | undefined;
  readonly hostFederationLifecycle?: Pick<HostFederationLifecycle, "list"> | undefined;
  readonly hostFederationTransports?:
    | Pick<HostFederationTransports, "get" | "remoteTransportFor">
    | undefined;
  readonly shieldServersClient?: Pick<ShieldServersClient, "read" | "memberInstall"> | undefined;
}

export interface AppUpdateSettingsProps {
  readonly hostBridge?: OctantHostBridge;
  readonly automaticChecks: boolean;
  readonly onAutomaticChecksChange: (enabled: boolean) => void;
  /** The channel chosen in Settings, when one has been stored. */
  readonly updateChannel?: AppUpdateChannel | undefined;
  /**
   * Stores the channel with the ring it follows. Preview and Nightly both
   * follow `candidate`; Octant itself never follows `preview`.
   */
  readonly onUpdateChannelChange: (channel: AppUpdateChannel, ring: AppReleaseRing) => void;
  /** A deep link landed on the Updates group. */
  readonly focused?: boolean;
  /** Connected computers and local providers for the unified fleet update confirmation. */
  readonly fleetUpdate?: AppUpdateFleetProps | undefined;
  /** Authenticated client for the headless host serving this browser window, when not in desktop. */
  readonly servingHostUpdateClient?: HostUpdateClient | undefined;
}

/**
 * Check for, download, and apply an update — and say what a check discloses.
 *
 * Updates group: the version with its check and What's new, the release ring,
 * and automatic checks. What a check sends is the group's last row, a fold,
 * rather than a policy document nobody opens: the person
 * deciding whether to leave automatic checks on is the person who should be
 * able to read it.
 */
export function AppUpdateSettings(
  input: AppUpdateSettingsProps | { readonly pairedClient: ClientUpdateBridge },
) {
  if (!("pairedClient" in input) && input.hostBridge?.worktreeFrontendReady !== undefined) {
    return (
      <SettingRow
        description="Choose View → Restore Bundled UI to manage updates in Octant Nightly."
        focused={input.focused ?? false}
        label="Worktree preview"
        scope="app"
        settingId="app-updates"
      >
        {null}
      </SettingRow>
    );
  }
  return <UpdateSettings {...input} />;
}

function UpdateSettings(
  input: AppUpdateSettingsProps | { readonly pairedClient: ClientUpdateBridge },
) {
  const display = useSettingsDisplay();
  const props = "pairedClient" in input ? undefined : input;
  const bridge = props?.hostBridge;
  const updater = "pairedClient" in input ? input.pairedClient : bridge;
  const localPreferences = bridge?.appUpdatePreferenceScope === "local";
  // Nightly's own host keeps its preferences on that host, but it is
  // still Nightly: it follows Nightly's ring and never offers to install itself.
  const nightly = localPreferences || bridge?.applicationIdentity?.flavor === "nightly";
  const productName = nightly ? "Octant Nightly" : "Octant";
  const [state, setState] = useState<AppUpdateState>();
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState<Extract<AppUpdateInstallOutcome, { kind: "wait" }>>();
  const [failure, setFailure] = useState<string>();
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [whatsNew, setWhatsNew] = useState<BundledWhatsNew>();
  const [chosenChannel, setChosenChannel] = useState<AppUpdateChannel>();
  const [fleetOpen, setFleetOpen] = useState(false);

  useEffect(() => {
    if (updater?.subscribeAppUpdateState === undefined) return;
    return updater.subscribeAppUpdateState(setState);
  }, [updater]);

  const check = updater?.checkForAppUpdate;
  const download = updater?.downloadAppUpdate;
  const subscribeAppUpdateState = updater?.subscribeAppUpdateState;
  const install = updater?.installAppUpdate;
  const setAutomatic = updater?.setAutomaticAppUpdateChecks;
  const setRing = updater?.setAppUpdateRing;
  const readWhatsNew = bridge?.readBundledWhatsNew;
  const acknowledgeWhatsNew = bridge?.acknowledgeWhatsNew;
  const fleet = props?.fleetUpdate;
  const servingClient = props?.servingHostUpdateClient;
  const fleetSources = useMemo<FleetUpdateSources | undefined>(
    () =>
      fleet === undefined
        ? undefined
        : {
            localApp: {
              displayName: fleet.localDisplayName,
              state,
              checkForAppUpdate: check,
              downloadAppUpdate: download,
              subscribeAppUpdateState,
              installAppUpdate: install,
            },
            servingHostUpdateClient: servingClient,
            localProviderClient: fleet.localProviderClient,
            localProviderSnapshot: fleet.localProviderSnapshot,
            localLatestVersions: fleet.localLatestVersions,
            hostFederationLifecycle: fleet.hostFederationLifecycle,
            hostFederationTransports: fleet.hostFederationTransports,
            shieldServersClient: fleet.shieldServersClient,
          },
    [fleet, servingClient, state, check, download, subscribeAppUpdateState, install],
  );
  const remoteHosts = useMemo(
    () => fleet?.hostFederationLifecycle?.list().filter((entry) => entry.kind === "remote") ?? [],
    [fleet],
  );
  // The fleet inventory can arrive in a different order from the picker.
  const pairedNumbers = useDisplayNumbers(remoteHosts.map((host) => host.hostId));
  function pairedAlias(id: string) {
    const number = pairedNumbers?.get(id);
    return number === undefined ? undefined : `Computer ${number}`;
  }
  const pairedUpdates = (
    <ConnectedHeadlessHostsUpdates
      fleet={fleet}
      remoteHosts={remoteHosts}
      pairedAlias={pairedAlias}
    />
  );
  const fleetDialog =
    fleetSources === undefined ? null : (
      <FleetUpdateDialog
        onClose={() => setFleetOpen(false)}
        open={fleetOpen}
        sources={fleetSources}
        pairedAlias={pairedAlias}
      />
    );
  if (check === undefined || download === undefined || install === undefined) {
    return (
      <>
        <SettingRow
          description={
            servingClient === undefined
              ? "This is not the desktop app, so it does not update itself."
              : "This browser does not update itself. Update the computer it is connected to below."
          }
          focused={props?.focused ?? false}
          label={servingClient === undefined ? "Version" : "This browser"}
          scope="app"
          settingId="app-updates"
        >
          {null}
        </SettingRow>
        {servingClient === undefined ? null : <HostUpdateManagementPanel client={servingClient} />}
        {pairedUpdates}
        {/* A row of its own: on the row that says this window updates nothing,
            the button read as updating this window after all. */}
        {fleetSources === undefined ? null : (
          <SettingRow
            description="Looks at every connected computer and asks once before updating them."
            label="All computers"
            scope="app"
            settingId="app-updates-all"
          >
            <OctantButton
              onClick={() => setFleetOpen(true)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Update all computers…
            </OctantButton>
          </SettingRow>
        )}
        {fleetDialog}
      </>
    );
  }

  async function run(action: () => Promise<AppUpdateState>): Promise<void> {
    setBusy(true);
    setWaiting(undefined);
    setFailure(undefined);
    try {
      setState(await action());
    } catch (error) {
      // The host refuses rather than guessing when it cannot use the endpoint
      // it was configured with. Saying so is the point; a rejected request that
      // left the button spinning would read as a broken app instead of a
      // setting to fix.
      setFailure(error instanceof Error ? error.message : "Octant could not check for updates.");
    } finally {
      setBusy(false);
    }
  }

  const status = state?.status ?? "idle";
  // Nightly follows its one ring and Octant chooses between Stable and
  // Preview. The switch waits for the host's first state: before it, a
  // packaged Octant would offer Nightly's ring and a click would store a ring
  // its host refuses on every launch. Only a development build, whose state
  // names no rings, offers all three.
  const allowedRings = state?.allowedRings;
  const offersRingChoice =
    state !== undefined && !nightly && (allowedRings === undefined || allowedRings.length > 1);
  const channel = effectiveChannel(chosenChannel ?? props?.updateChannel, state?.ring);
  const offeredNotes =
    status === "available" && state?.available?.notes !== undefined && state.available.notes !== ""
      ? state.available.notes
      : undefined;

  function openWhatsNew(): void {
    if (readWhatsNew === undefined) return;
    setWhatsNew(undefined);
    setWhatsNewOpen(true);
    void readWhatsNew()
      .then((document) => {
        setWhatsNew(document);
        acknowledgeWhatsNewOnce(document.version, () => acknowledgeWhatsNew?.());
      })
      .catch(() => {
        setWhatsNew({ kind: "empty", version: state?.currentVersion ?? "", showAfterApply: false });
      });
  }

  const notice =
    status === "downloading"
      ? `Downloading. ${productName} will not replace itself until you relaunch it.`
      : status === "ready"
        ? `An update is ready and applies the next time you relaunch ${productName}.`
        : undefined;
  const alert = waiting === undefined ? (failure ?? state?.message) : describeWaiting(waiting);
  return (
    <>
      <SettingRow
        description={
          <>
            {state === undefined
              ? productName
              : `${productName} ${display.text(state.currentVersion)}`}
            {nightly ? " · A new build every night" : null}
          </>
        }
        focused={props?.focused ?? false}
        label="Version"
        scope="app"
        settingId="app-updates"
      >
        <div className="app-update__actions">
          {status === "up-to-date" ? (
            <SettingsStateWord tone="ok">Up to date</SettingsStateWord>
          ) : null}
          {readWhatsNew === undefined ? null : (
            <OctantButton onClick={openWhatsNew} size="sm" type="button" variant="secondary">
              What's new
            </OctantButton>
          )}
          <OctantButton
            disabled={busy || status === "checking" || status === "downloading"}
            onClick={() => void run(check)}
            size="sm"
            type="button"
            variant="secondary"
          >
            {status === "checking" ? "Checking…" : "Check for updates"}
          </OctantButton>
          {fleetSources === undefined ? null : (
            <OctantButton
              disabled={busy}
              onClick={() => setFleetOpen(true)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Update all computers…
            </OctantButton>
          )}
          {status === "available" && state?.available !== undefined ? (
            <OctantButton
              disabled={busy}
              onClick={() => void run(download)}
              size="sm"
              type="button"
            >
              {`Download ${display.text(state.available.version)}`}
            </OctantButton>
          ) : null}
          {status === "ready" ? (
            <OctantButton
              disabled={busy}
              onClick={() => {
                setBusy(true);
                setFailure(undefined);
                void install()
                  .then((outcome) => {
                    // Never a countdown that expires: if work is running the app
                    // says what it is waiting for and stays where it is.
                    if (outcome.kind === "wait") setWaiting(outcome);
                  })
                  .catch((error: unknown) => {
                    setFailure(
                      error instanceof Error
                        ? error.message
                        : "Octant could not install the update.",
                    );
                  })
                  .finally(() => setBusy(false));
              }}
              size="sm"
              type="button"
            >
              Relaunch to update
            </OctantButton>
          ) : null}
        </div>
      </SettingRow>
      {notice === undefined ? null : (
        <OctantAlert layout="row" tone="neutral">
          {notice}
        </OctantAlert>
      )}
      {alert === undefined ? null : (
        <OctantAlert layout="row" tone={waiting === undefined ? "danger" : "warning"}>
          {display.enabled && waiting === undefined
            ? "Octant could not complete the update request."
            : alert}
        </OctantAlert>
      )}

      {offeredNotes === undefined ? null : (
        <p className="app-update__offer-notes" role="note">
          {display.text(offeredNotes)}
        </p>
      )}

      {offersRingChoice ? (
        <SettingRow
          description={
            allowedRings === undefined || allowedRings.includes("candidate")
              ? "Preview gives you the next release early. Stable waits until it is finished."
              : "Takes effect at the next check."
          }
          more={
            props && (allowedRings === undefined || allowedRings.includes("candidate"))
              ? "Going back to Stable waits for a newer stable version. Nightly adds Octant Nightly, a separate app with what is being built now. Switching takes effect at the next check."
              : undefined
          }
          label="Update channel"
          scope="app"
          settingId="app-update-ring"
        >
          <OctantToggleGroup<AppUpdateChannel>
            aria-label="Update channel"
            onValueChange={(value) => {
              const selected = value[0];
              if (selected === undefined) return;
              // Octant follows `candidate` for both Preview and Nightly; the
              // preview ring is read only by the Octant Nightly installer.
              const ring: AppReleaseRing = selected === "stable" ? "stable" : "candidate";
              setChosenChannel(selected);
              props?.onUpdateChannelChange(selected, ring);
              if (setRing !== undefined) void run(() => setRing(ring));
            }}
            value={[channel]}
          >
            {allowedRings?.includes("stable") !== false ? (
              <OctantToggleGroupItem value="stable">Stable</OctantToggleGroupItem>
            ) : null}
            {allowedRings?.includes("candidate") !== false ? (
              <OctantToggleGroupItem value="preview">Preview</OctantToggleGroupItem>
            ) : null}
            {props && allowedRings?.includes("candidate") !== false ? (
              <OctantToggleGroupItem value="nightly">Nightly</OctantToggleGroupItem>
            ) : null}
          </OctantToggleGroup>
        </SettingRow>
      ) : null}

      {nightly ? null : <NightlyInstallRow bridge={bridge} channel={channel} ring={state?.ring} />}

      <SettingRow
        description={`Lets ${productName} look for new versions by itself instead of waiting for you to ask.`}
        more="Off, it contacts the update service only when you check."
        label="Automatic checks"
        scope="app"
        settingId="app-update-automatic-checks"
      >
        <OctantSwitch
          checked={
            !props || localPreferences ? (state?.automaticChecks ?? false) : props.automaticChecks
          }
          label="Check for updates automatically"
          onCheckedChange={(checked) => {
            if (!localPreferences) props?.onAutomaticChecksChange(checked);
            if (setAutomatic !== undefined) void run(() => setAutomatic(checked));
          }}
        />
      </SettingRow>

      <NightlyDataFold bridge={bridge} />
      <SettingsFold className="app-update__fold" title="What a check sends">
        <div className="app-update__check-sends">
          <p>
            A check is a plain request for a file listing the latest version, and Octant compares it
            on this computer. It sends:
          </p>
          <ul>
            {OCTANT_UPDATE_CHECK_DISCLOSURE.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p>From that, whoever serves the update file learns:</p>
          <ul>
            {OCTANT_UPDATE_CHECK_INFERENCE.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p>Nothing else travels with it: no account, no Project, no thread, no usage.</p>
          <p>
            What's new for the build you are running is a file inside the app; opening it does not
            contact the update service.
          </p>
        </div>
      </SettingsFold>

      <WhatsNewDialog
        document={whatsNew}
        onClose={() => setWhatsNewOpen(false)}
        open={whatsNewOpen}
      />
      {fleetDialog}
      {pairedUpdates}
    </>
  );
}

/**
 * The channel the switch shows. A stored channel counts only while it agrees
 * with the ring the host follows (a hub's offer can move the ring without
 * naming a channel); otherwise it is derived from the ring.
 */
function effectiveChannel(
  stored: AppUpdateChannel | undefined,
  ring: AppReleaseRing | undefined,
): AppUpdateChannel {
  if (stored === "stable" && ring !== "candidate") return "stable";
  if ((stored === "preview" || stored === "nightly") && ring === "candidate") return stored;
  return ring === "candidate" ? "preview" : "stable";
}

function describeWaiting(work: Extract<AppUpdateInstallOutcome, { kind: "wait" }>): string {
  if (work.activeAgentCount > 0) {
    return `Octant will not relaunch while ${work.activeAgentCount} ${work.activeAgentCount === 1 ? "agent is" : "agents are"} still working. Let the work finish or checkpoint it, then relaunch.`;
  }
  return "Octant could not check what is running, so it did not relaunch. Try again in a moment.";
}

const NIGHTLY_IN_FLIGHT_READ_MS = 2_000;
const NIGHTLY_IN_FLIGHT_READS = 600;

/**
 * The Octant Nightly row below the ring switch.
 *
 * It shows on the Nightly channel, and on any channel while Octant Nightly is
 * installed; the host still refuses an install unless Octant follows
 * `candidate`. Octant Nightly itself has no such row. Read again whenever the ring changes, because the
 * answer depends on it.
 */
function NightlyInstallRow(props: {
  readonly bridge: OctantHostBridge | undefined;
  readonly channel: AppUpdateChannel;
  readonly ring: AppReleaseRing | undefined;
}) {
  const display = useSettingsDisplay();
  const read = props.bridge?.readNightlyInstall;
  const installNightly = props.bridge?.installNightly;
  const openNightly = props.bridge?.openNightly;
  const removeNightly = props.bridge?.removeNightly;
  const [nightly, setNightly] = useState<NightlyInstallState>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();

  useEffect(() => {
    if (read === undefined || props.ring === undefined) return;
    let active = true;
    void read().then(
      (next) => {
        if (active) setNightly(next);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [read, props.ring]);

  // A row mounted while main is installing or removing (Settings reopened
  // mid-install) has no pending request of its own to settle it, so it reads
  // again until main finishes. Bounded by the download deadline main applies,
  // plus room for extraction and the signature check.
  const inFlightReads = useRef(0);
  const inFlight = nightly?.status === "installing" || nightly?.status === "removing";
  useEffect(() => {
    if (!inFlight) {
      inFlightReads.current = 0;
      return;
    }
    if (busy || read === undefined || inFlightReads.current >= NIGHTLY_IN_FLIGHT_READS) return;
    let active = true;
    const timer = setTimeout(() => {
      inFlightReads.current += 1;
      void read().then(
        (next) => {
          if (active) setNightly(next);
        },
        () => undefined,
      );
    }, NIGHTLY_IN_FLIGHT_READ_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [nightly, inFlight, busy, read]);

  if (nightly === undefined || nightly.status === "unavailable") return null;
  // Visible on the Nightly channel, or whenever Octant Nightly is on disk so
  // it can still be opened or removed.
  if (props.channel !== "nightly" && nightly.status === "not-installed") return null;

  async function act(action: (() => Promise<NightlyInstallState>) | undefined): Promise<void> {
    if (action === undefined) return;
    setBusy(true);
    setFailure(undefined);
    try {
      setNightly(await action());
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Octant could not reach Octant Nightly.");
    } finally {
      setBusy(false);
    }
  }

  const installed = nightly.status === "installed" || nightly.status === "removing";
  const working = busy || nightly.status === "installing" || nightly.status === "removing";
  const alert = failure ?? nightly.message;
  return (
    <>
      <SettingRow
        description={
          installed
            ? "Installed beside Octant. Removing it moves the app to the Trash and keeps its data."
            : "A second app beside Octant, with a new version built every night from the latest work."
        }
        label="Octant Nightly"
        scope="app"
        settingId="app-update-nightly"
      >
        <div className="app-update__actions">
          {installed ? (
            <>
              <OctantButton
                disabled={working}
                onClick={() => void act(openNightly)}
                size="sm"
                type="button"
                variant="secondary"
              >
                Open Octant Nightly
              </OctantButton>
              <OctantButton
                disabled={working}
                onClick={() => void act(removeNightly)}
                size="sm"
                type="button"
                variant="secondary"
              >
                {nightly.status === "removing" ? "Removing…" : "Remove Octant Nightly"}
              </OctantButton>
            </>
          ) : (
            <OctantButton
              disabled={working}
              onClick={() => void act(installNightly)}
              size="sm"
              type="button"
              variant="secondary"
            >
              {working ? "Installing…" : "Install Octant Nightly"}
            </OctantButton>
          )}
        </div>
      </SettingRow>
      {alert === undefined ? null : (
        <OctantAlert layout="row" tone="danger">
          {display.enabled ? "Octant Nightly could not complete the update request." : alert}
        </OctantAlert>
      )}
    </>
  );
}

const NIGHTLY_DATA_LABELS: Readonly<Record<NightlyDataChoice, string>> = {
  "test-data": "Nightly's own data",
  octant: "Octant's data",
};

const NIGHTLY_DATA_REMOVAL_MESSAGES: Readonly<
  Record<NonNullable<NightlyDataState["removal"]>, string | undefined>
> = {
  removed: undefined,
  absent: undefined,
  "test-host-running":
    "Octant Nightly is running on its own data. Switch to Octant's data and relaunch before removing it.",
  "unsafe-folder": "Octant Nightly did not remove its data: the folder is not one it made.",
  "not-nightly": "Only Octant Nightly removes its own data.",
  failed: "Octant Nightly could not move its data to the Trash.",
};

/**
 * Which data Nightly runs on, behind one row that says so: a host of
 * Nightly's own on its own data (the default), or Octant's data through
 * Octant's host. A change applies on the next launch, so the fold says so and
 * offers the relaunch, and it opens by itself while one waits. Nightly's own
 * data can be moved to the Trash while Nightly is not running on it. Three
 * rows on one subject stood between the version and the checks before.
 */
function NightlyDataFold(props: { readonly bridge: OctantHostBridge | undefined }) {
  const display = useSettingsDisplay();
  const read = props.bridge?.readNightlyData;
  const choose = props.bridge?.chooseNightlyData;
  const remove = props.bridge?.removeNightlyTestData;
  const relaunch = props.bridge?.relaunchNightly;
  const [data, setData] = useState<NightlyDataState>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();

  useEffect(() => {
    if (read === undefined) return;
    let active = true;
    void read().then(
      (next) => {
        if (active) setData(next);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [read]);

  if (read === undefined || choose === undefined || data === undefined) return null;

  async function act(action: (() => Promise<NightlyDataState>) | undefined): Promise<void> {
    if (action === undefined) return;
    setBusy(true);
    setFailure(undefined);
    try {
      setData(await action());
    } catch (error) {
      setFailure(
        error instanceof Error ? error.message : "Octant Nightly could not change its data.",
      );
    } finally {
      setBusy(false);
    }
  }

  const pending = data.chosen !== data.running;
  const removalMessage =
    data.removal === undefined ? undefined : NIGHTLY_DATA_REMOVAL_MESSAGES[data.removal];
  return (
    <SettingsFold
      defaultOpen={pending}
      state={NIGHTLY_DATA_LABELS[data.running]}
      title="Nightly's data"
    >
      <SettingRow
        description="Choose whether Nightly keeps its own threads or works with Octant's."
        more="On its own data, nothing in Octant changes. Octant's data needs Octant running in a version that fits."
        label="Data in use"
        scope="app"
        settingId="app-nightly-data"
      >
        <OctantToggleGroup<NightlyDataChoice>
          aria-label="Data in use"
          disabled={busy}
          onValueChange={(value) => {
            const selected = value[0];
            if (selected === undefined || selected === data.chosen) return;
            void act(() => choose(selected));
          }}
          value={[data.chosen]}
        >
          <OctantToggleGroupItem value="test-data">
            {NIGHTLY_DATA_LABELS["test-data"]}
          </OctantToggleGroupItem>
          <OctantToggleGroupItem value="octant">{NIGHTLY_DATA_LABELS.octant}</OctantToggleGroupItem>
        </OctantToggleGroup>
      </SettingRow>
      {pending ? (
        <OctantAlert
          action={
            <OctantButton
              disabled={busy || relaunch === undefined}
              onClick={() => {
                if (relaunch === undefined) return;
                setBusy(true);
                void relaunch().then(
                  () => setBusy(false),
                  (error: unknown) => {
                    setBusy(false);
                    setFailure(
                      error instanceof Error ? error.message : "Octant Nightly could not relaunch.",
                    );
                  },
                );
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              Relaunch Octant Nightly
            </OctantButton>
          }
          layout="row"
          tone="neutral"
        >
          Octant Nightly uses {NIGHTLY_DATA_LABELS[data.chosen]} after it relaunches.
        </OctantAlert>
      ) : null}
      <NightlyOctantImportRow bridge={props.bridge} />
      {data.testDataPresent ? (
        <SettingRow
          description={
            data.running === "test-data"
              ? "In use. Switch to Octant's data and relaunch to remove it."
              : "Moves it to the Trash. Octant's data stays as it is."
          }
          label="Nightly's own data"
          scope="app"
          settingId="app-nightly-test-data"
        >
          <OctantButton
            disabled={busy || data.running === "test-data" || remove === undefined}
            onClick={() => void act(remove)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Move to Trash
          </OctantButton>
        </SettingRow>
      ) : null}
      {failure === undefined && removalMessage === undefined ? null : (
        <OctantAlert layout="row" tone="danger">
          {display.enabled && failure !== undefined
            ? "Octant Nightly could not change its data."
            : (failure ?? removalMessage)}
        </OctantAlert>
      )}
    </SettingsFold>
  );
}

function ConnectedHeadlessHostsUpdates(props: {
  readonly fleet?: AppUpdateFleetProps | undefined;
  readonly remoteHosts: ReadonlyArray<FederatedHostLifecycleSnapshot>;
  readonly pairedAlias: (id: string) => string | undefined;
}) {
  const display = useSettingsDisplay();
  const { fleet, remoteHosts, pairedAlias } = props;
  const [selectedHostId, setSelectedHostId] = useState<string>("");
  const selected = remoteHosts.find((entry) => String(entry.hostId) === selectedHostId);
  const selectedClient = useMemo(() => {
    if (selected === undefined || fleet?.hostFederationTransports === undefined) return undefined;
    return pairedHostUpdateClient(fleet, String(selected.hostId));
  }, [fleet, selected]);

  if (remoteHosts.length === 0) return null;
  // The select also writes its value to a hidden input. Keep the alias in
  // the DOM and resolve it back to the original host before changing selection.
  const optionId = (id: string) => pairedAlias(id) ?? id;
  return (
    <SettingsDisclosure title={`Paired computers (${remoteHosts.length})`}>
      <SettingRow label="Computer" scope="host" settingId="paired-host-updates-select">
        <OctantSelectField
          aria-label="Paired computer for updates"
          onValueChange={(value) =>
            setSelectedHostId(
              remoteHosts.find((host) => optionId(host.hostId) === value)?.hostId ?? "",
            )
          }
          options={[
            { id: "", label: "Choose a computer…" },
            ...remoteHosts.map((host) => ({
              id: optionId(host.hostId),
              label: `${pairedAlias(host.hostId) ?? host.displayName} (${host.state})`,
            })),
          ]}
          value={display.enabled && selected === undefined ? "" : optionId(selectedHostId)}
        />
      </SettingRow>
      {selected?.state === "incompatible" &&
      fleet?.hostFederationTransports?.remoteTransportFor(selected.hostId) === undefined ? (
        <OctantAlert layout="row" tone="warning">
          {display.enabled && selected.failedConnection === undefined
            ? maskedHostUpdateGuidance(incompatibleHostGuidance(selected))
            : incompatibleHostGuidance(selected)}
        </OctantAlert>
      ) : selected !== undefined && selectedClient !== undefined ? (
        <HostUpdateManagementPanel
          client={selectedClient}
          workIncompatible={selected.state === "incompatible"}
          hostId={String(selected.hostId)}
          hostLabel={selected.displayName}
          maskedHostLabel={pairedAlias(selectedHostId)}
          key={String(selected.hostId)}
          {...(selected.state === "ready" || selected.state === "incompatible"
            ? {}
            : { readOnlyReason: `This computer is currently ${selected.state}.` })}
        />
      ) : null}
    </SettingsDisclosure>
  );
}

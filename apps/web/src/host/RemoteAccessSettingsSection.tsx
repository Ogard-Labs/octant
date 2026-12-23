import { PhoneNotificationDevices } from "./PhoneNotificationSettings";
import type { NewDeviceAlertsClient } from "@octant/client-runtime/new-device-alerts-client";
import { NewDeviceAlerts } from "./NewDeviceAlerts";
import { AccessActivityList } from "./AccessActivityList";
import { ChangeNotices, type ChangeNoticeLocalActions } from "./ChangeNotices";
import {
  createAccessActivityClient,
  type AccessActivityPort,
} from "@octant/client-runtime/access-activity-client";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import {
  buildPairingCode,
  classifyRemoteListenerAddress,
  PAIRING_CODE_REFUSAL_COPY,
  refusePairingCodeListener,
  remoteListenerOrigin,
  SETTINGS_LISTENER_PORT,
} from "@octant/domain";
import {
  DEFAULT_DEVICE_ACCESS_LEVEL,
  DEVICE_ACCESS_LEVEL_LABELS,
  DEVICE_ACCESS_LEVELS,
  isDeviceAccessLevel,
  PAIRED_DEVICE_LIFETIMES,
  type DeviceAccessLevel,
  type PairedDeviceLifetime,
} from "@octant/contracts/remote-access";
import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { PrepareShutdownContext } from "../environment/threadMove/prepareShutdownContext";
import { failureMessage } from "../lib/failureMessage";
import {
  SettingRow,
  SettingsEmptyRow,
  SettingsFactList,
  SettingsSection,
  SettingsState,
} from "../settings/primitives";
import type {
  HubAdministrationBridge,
  OwnerUnlockBridge,
  PrivateListenerEnableRequest,
  PrivateListenerAddressStatus,
  PrivateListenerPublicStatus,
  RemoteAccessAdministrationBridge,
  RemoteDeviceInventoryEntry,
  RemoteMintedPairingTicket,
  RemotePairingTicketSourceClass,
  PairedComputersBridge,
  RemotePendingPairingRequest,
} from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantAlert } from "../ui/base/OctantAlert";
import { HubSettingsSection } from "./HubSettingsSection";
import { MachineConnectionsMap } from "./MachineConnectionsMap";
import { ThreadPlacementSettings } from "./ThreadPlacementSettings";
import { ThreadPlacementContext } from "./useThreadPlacement";
import { PairedComputersSettingsSection } from "./PairedComputersSettingsSection";
import { PairingCodeQr } from "./PairingCodeQr";
import { DeviceRow, DeviceRows, PairingRequestRow } from "../remote/DeviceRows";
import { relativeTimeLabel } from "../lib/relativeTime";

/**
 * Listener, pairing, and paired-device administration for the packaged host.
 * Every action goes preload → main → server over the loopback desktop bridge;
 * the server refuses the same routes for a remote principal, so this section
 * is only mounted when the bridge exposes them. Certificate and key material
 * pass through once to enable or retarget the listener and are never shown
 * back, logged, or kept in state after the request.
 */
export interface RemoteAccessSettingsSectionProps {
  readonly bridge: RemoteAccessAdministrationBridge;
  readonly focusedSetting?: string | undefined;
  /** Pairing this desktop app with another computer; absent outside the desktop app. */
  readonly pairedComputers?: PairedComputersBridge | undefined;
  /** The hub role and hub membership; absent unless this is a local window. */
  readonly hub?: HubAdministrationBridge | undefined;
  /** This Mac's unlock key, made when joining a hub as an owner; absent outside the desktop app. */
  readonly ownerUnlock?: OwnerUnlockBridge | undefined;
  /** This computer's Code and Work Projects by id, which the hub grant's Act item can name. */
  readonly projectNames?: ReadonlyMap<string, string>;
  /** Reads the clock so a test can freeze ticket expiry. */
  readonly now?: () => number;
  /** How long a paired device stays paired, a host setting; the row is absent without it. */
  readonly pairedDeviceLifetime?: PairedDeviceLifetime | undefined;
  readonly onPairedDeviceLifetimeChange?: ((lifetime: PairedDeviceLifetime) => void) | undefined;
  /** Alerts for devices that paired with this host, which every connected device is shown. */
  readonly newDeviceAlerts?: NewDeviceAlertsClient | undefined;
  readonly accessActivity?: AccessActivitySettings | undefined;
}

/** Settings' access activity and change notices, refreshed when the change feed moves. */
export interface AccessActivitySettings {
  readonly port: AccessActivityPort;
  readonly activityRevision: number;
  readonly noticesRevision: number;
  /** A desktop window's own controls for a notice's key Undo and revoke. */
  readonly localActions?: ChangeNoticeLocalActions;
}

const PAIRED_DEVICE_LIFETIME_LABELS: Readonly<Record<PairedDeviceLifetime, string>> = {
  "7-days": "7 days",
  "30-days": "30 days",
  "90-days": "90 days",
  "1-year": "1 year",
  never: "Never expires",
};

function isPairedDeviceLifetime(value: string): value is PairedDeviceLifetime {
  return (PAIRED_DEVICE_LIFETIMES as ReadonlyArray<string>).includes(value);
}

const ACCESS_LEVEL_OPTIONS = DEVICE_ACCESS_LEVELS.map((id) => ({
  id,
  label: DEVICE_ACCESS_LEVEL_LABELS[id],
}));

type ListenerState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly status: PrivateListenerPublicStatus };

type ListenerDraft = {
  readonly hostname: string;
  readonly port: string;
  /**
   * `self-made`: the host makes its own certificate, which apps pin through a
   * pairing code. Unset follows the running listener, so moving one that
   * serves a pasted certificate keeps asking for one: a self-made replacement
   * would cut off every browser paired with it.
   */
  readonly certificate: "self-made" | "pasted" | undefined;
  readonly certificatePem: string;
  readonly privateKeyPem: string;
};

const EMPTY_DRAFT: ListenerDraft = {
  hostname: "",
  port: String(SETTINGS_LISTENER_PORT),
  certificate: undefined,
  certificatePem: "",
  privateKeyPem: "",
};

const CERTIFICATE_OPTIONS = [
  { id: "self-made", label: "Made by Octant" },
  { id: "pasted", label: "My own certificate" },
] as const;

const SOURCE_CLASS_LABELS: Readonly<Record<RemotePairingTicketSourceClass, string>> = {
  loopback: "This computer only",
  "lan-private": "Private LAN",
  tailscale: "Tailscale",
};

const LISTENER_FAILURE_COPY: Readonly<Record<string, string>> = {
  "local-confirmation-required": "Enabling needs confirmation on this computer.",
  "invalid-bind": "Octant refuses to bind that address. Use a private LAN or Tailscale address.",
  "invalid-origin": "The origin must be HTTPS and match the address and port.",
  "invalid-tls": "The certificate or private key could not be read.",
  "tls-key-exposed":
    "The listener's certificate key can be read by other users on this computer, so Octant won't use it.",
  "occupied-port": "Another process is already using that port.",
  "interface-unavailable": "That network interface is not available right now.",
  "bind-failed": "Octant could not start listening on that address. Try another address or port.",
  "shutdown-failed":
    "Octant could not stop listening cleanly. Restart Octant if remote access still answers.",
  unavailable: "Remote access is unavailable right now. Restart Octant and try again.",
};

function pairingLink(origin: string, ticket: RemoteMintedPairingTicket): string {
  return `${origin}/#ticketId=${encodeURIComponent(ticket.ticketId)}&ticketProof=${encodeURIComponent(ticket.ticketProof)}`;
}

/**
 * The access activity list and change notices, on their own so a window
 * without the desktop bridge — a local browser Review opens — shows them too.
 * Without a bridge secret the notice's key Undo and revoke stay refused, which
 * the buttons say.
 */
export function AccessActivitySection({
  accessActivity,
}: {
  readonly accessActivity: AccessActivitySettings | undefined;
}) {
  const accessActivityPort = accessActivity?.port;
  const accessActivityClient = useMemo(
    () =>
      accessActivityPort === undefined ? undefined : createAccessActivityClient(accessActivityPort),
    [accessActivityPort],
  );
  if (accessActivityClient === undefined || accessActivity === undefined) return null;
  return (
    <SettingsSection
      description="Devices added, removed or given another level, newest first, and who did it. Changes a paired device or an agent made to a thread's level or a provider key are listed above it, with Undo."
      title="Access activity"
    >
      <div data-setting-id="access-activity">
        <ChangeNotices
          changeRevision={accessActivity.noticesRevision}
          client={accessActivityClient}
          {...(accessActivity.localActions === undefined
            ? {}
            : { localActions: accessActivity.localActions })}
        />
        <AccessActivityList
          changeRevision={accessActivity.activityRevision}
          client={accessActivityClient}
        />
      </div>
    </SettingsSection>
  );
}

export function RemoteAccessSettingsSection({
  bridge,
  focusedSetting,
  pairedComputers,
  hub,
  ownerUnlock,
  now,
  pairedDeviceLifetime,
  onPairedDeviceLifetimeChange,
  newDeviceAlerts,
  accessActivity,
  projectNames,
}: RemoteAccessSettingsSectionProps) {
  const prepareShutdown = useContext(PrepareShutdownContext);
  const placement = useContext(ThreadPlacementContext);
  const shutdownRow =
    prepareShutdown === undefined ? undefined : (
      <SettingRow
        description="Move idle threads to another computer before you turn this one off."
        label="Prepare to shut down"
        scope="host"
        settingId="prepare-shutdown"
      >
        <OctantButton onClick={prepareShutdown} size="sm" type="button" variant="secondary">
          Prepare…
        </OctantButton>
      </SettingRow>
    );
  const clock = now ?? (() => Date.now());
  const [listener, setListener] = useState<ListenerState>({ kind: "loading" });
  const [listenerMessage, setListenerMessage] = useState<string>();
  const [listenerBusy, setListenerBusy] = useState(false);
  const [draft, setDraft] = useState<ListenerDraft>(EMPTY_DRAFT);
  const [confirming, setConfirming] = useState<PrivateListenerEnableRequest>();
  const [confirmingDisable, setConfirmingDisable] = useState(false);
  const [pending, setPending] = useState<ReadonlyArray<RemotePendingPairingRequest>>([]);
  const [devices, setDevices] = useState<ReadonlyArray<RemoteDeviceInventoryEntry>>([]);
  const [inventoryMessage, setInventoryMessage] = useState<string>();
  const [ticket, setTicket] = useState<RemoteMintedPairingTicket>();
  // The app pairing code for a self-made listener, with the listener it names.
  // It is held only while its ticket is live and that listener is unchanged.
  const [mintedCode, setMintedCode] = useState<MintedPairingCode>();
  const [pairingCodeExpired, setPairingCodeExpired] = useState(false);
  const clockRef = useRef(clock);
  clockRef.current = clock;
  const [ticketSource, setTicketSource] = useState<RemotePairingTicketSourceClass>("lan-private");
  const [pairingMessage, setPairingMessage] = useState<string>();
  const [renameDraft, setRenameDraft] = useState<{ deviceId: string; label: string }>();
  const [revokingDevice, setRevokingDevice] = useState<RemoteDeviceInventoryEntry>();
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
  // The level picked for each waiting request, Full until the person picks another.
  const [approvalLevels, setApprovalLevels] = useState<ReadonlyMap<string, DeviceAccessLevel>>(
    new Map(),
  );
  const [paused, setPaused] = useState<boolean>();
  const [pairingPromptName, setPairingPromptName] = useState<string>();
  const [computerSearches, setComputerSearches] = useState(0);
  const [linkRevision, setLinkRevision] = useState(0);
  const [hubRevision, setHubRevision] = useState(0);
  const bumpHubRevision = useCallback(() => {
    setHubRevision((current) => current + 1);
  }, []);
  const listenerOpener = useRef<HTMLButtonElement>(null);
  const disableOpener = useRef<HTMLButtonElement>(null);
  const revokeAllOpener = useRef<HTMLButtonElement>(null);
  const hostnameId = useId();
  const [hostnameLeft, setHostnameLeft] = useState(false);
  const certificateId = useId();
  const certificateChoiceId = useId();
  const keyId = useId();
  const sourceId = useId();

  const refreshListener = useCallback(async () => {
    try {
      setListener({ kind: "ready", status: await bridge.getPrivateListenerStatus() });
    } catch (error) {
      setListener({
        kind: "error",
        message: failureMessage(error, "The remote listener status is unavailable."),
      });
    }
  }, [bridge]);

  // Only the latest read is shown: a refresh that started before an approval
  // would otherwise put the approved request back. A failure stays shown until
  // a read succeeds, so the refresh while a code is up does not make it blink.
  const inventoryRead = useRef(0);
  const refreshInventory = useCallback(async () => {
    const read = ++inventoryRead.current;
    try {
      const [requests, inventory] = await Promise.all([
        bridge.listRemotePairingRequests(),
        bridge.getRemoteDeviceInventory(),
      ]);
      if (read !== inventoryRead.current) return;
      setInventoryMessage(undefined);
      setPending(requests);
      setDevices(inventory);
      if (bridge.getRemoteAccessPaused !== undefined) {
        setPaused(await bridge.getRemoteAccessPaused());
      }
    } catch (error) {
      if (read !== inventoryRead.current) return;
      setInventoryMessage(failureMessage(error, "Paired devices could not be read."));
    }
  }, [bridge]);

  useEffect(() => {
    void refreshListener();
    void refreshInventory();
  }, [refreshListener, refreshInventory]);

  const status = listener.kind === "ready" ? listener.status : undefined;
  // Devices and the pause are read through the listener's gateway, which does
  // not exist while the listener is off; once it is up they are read again,
  // so enabling the listener shows them without reopening the page.
  const listenerReady = status?.state === "ready";
  const listenerNeverSet =
    status !== undefined &&
    status.state !== "ready" &&
    status.state !== "failed" &&
    status.hostname === null;
  useEffect(() => {
    if (listenerReady) void refreshInventory();
  }, [listenerReady, refreshInventory]);
  // With the listener off the host has no remote gateway to answer a device
  // inventory, so its refusal is the prerequisite this page already states
  // rather than a failure to report.
  const listenerNotEnabled = status !== undefined && status.enabled !== true;
  const draftPort = Number.parseInt(draft.port, 10);
  const draftOrigin =
    draft.hostname.trim() === "" || !Number.isSafeInteger(draftPort)
      ? undefined
      : remoteListenerOrigin(draft.hostname.trim(), draftPort);
  const draftExposure = classifyRemoteListenerAddress(draft.hostname);
  // What is wrong with a typed address is said under its field once the person
  // leaves it, and goes as soon as the address is one Octant listens on.
  const hostnameProblem =
    !hostnameLeft ||
    draft.hostname.trim() === "" ||
    draftExposure === "lan-private" ||
    draftExposure === "tailscale"
      ? undefined
      : draftExposure === "loopback"
        ? "A loopback address cannot be reached by another device."
        : draftExposure === "public"
          ? "Octant does not listen on public addresses."
          : "Enter a private LAN or Tailscale address.";
  const certificateChoice =
    draft.certificate ?? (status?.certificateSource === "pasted" ? "pasted" : "self-made");
  const draftComplete =
    draftOrigin !== undefined &&
    draftPort >= 1 &&
    draftPort <= 65_535 &&
    (certificateChoice === "self-made" ||
      (draft.certificatePem.trim() !== "" && draft.privateKeyPem.trim() !== "")) &&
    (draftExposure === "lan-private" || draftExposure === "tailscale");

  const stageEnable = () => {
    if (!draftComplete || draftOrigin === undefined) return;
    setListenerMessage(undefined);
    const endpoint = {
      hostname: draft.hostname.trim(),
      port: draftPort,
      origin: draftOrigin,
      localConfirmation: true,
    } as const;
    setConfirming(
      certificateChoice === "self-made"
        ? endpoint
        : {
            ...endpoint,
            certificatePem: draft.certificatePem,
            privateKeyPem: draft.privateKeyPem,
          },
    );
  };

  const applyListener = async (request: PrivateListenerEnableRequest) => {
    setListenerBusy(true);
    setListenerMessage(undefined);
    try {
      const next =
        status?.enabled === true
          ? await bridge.restartPrivateListener(request)
          : await bridge.enablePrivateListener(request);
      setListener({ kind: "ready", status: next });
      // A code names the listener's origin and key pin, so one minted before
      // the move would point the device at the old listener.
      setTicket(undefined);
      setMintedCode(undefined);
      if (next.state === "failed") {
        setListenerMessage(
          LISTENER_FAILURE_COPY[next.errorCode ?? ""] ?? "The remote listener could not start.",
        );
      } else {
        setDraft(EMPTY_DRAFT);
      }
    } catch (error) {
      setListenerMessage(failureMessage(error, "The remote listener could not be changed."));
    } finally {
      // Key material is single-use here: it went to the host once and is not
      // kept for a retry, which re-reads it from the form.
      setConfirming(undefined);
      setListenerBusy(false);
    }
  };

  const disableListener = async () => {
    setListenerBusy(true);
    setListenerMessage(undefined);
    try {
      setListener({ kind: "ready", status: await bridge.disablePrivateListener() });
      setTicket(undefined);
      setMintedCode(undefined);
    } catch (error) {
      setListenerMessage(failureMessage(error, "The remote listener could not be disabled."));
    } finally {
      setConfirmingDisable(false);
      setListenerBusy(false);
    }
  };

  const mintTicket = async () => {
    setPairingMessage(undefined);
    try {
      setTicket(await bridge.mintRemotePairingTicket(ticketSource));
      setMintedCode(undefined);
    } catch (error) {
      setPairingMessage(failureMessage(error, "Octant could not create a pairing link."));
    }
  };

  const mintPairingCode = async (listenerForCode: PairingCodeListener) => {
    setPairingMessage(undefined);
    setTicket(undefined);
    setMintedCode(undefined);
    setPairingCodeExpired(false);
    // A listener no code can name is refused before a ticket exists, so a
    // refusal never leaves a live, unshown ticket on the host.
    const refusal = refusePairingCodeListener(listenerForCode);
    if (refusal !== undefined) {
      setPairingMessage(PAIRING_CODE_REFUSAL_COPY[refusal]);
      return;
    }
    try {
      // The device claims the ticket over the listener itself, so the ticket
      // names the listener's own network rather than a network the person picks.
      const minted = await bridge.mintRemotePairingTicket(listenerForCode.exposureClass);
      const built = buildPairingCode({
        origin: listenerForCode.origin,
        ticketId: minted.ticketId,
        ticketProof: minted.ticketProof,
        pin: listenerForCode.pin,
      });
      if (built.status === "refused") {
        setPairingMessage(PAIRING_CODE_REFUSAL_COPY[built.reason]);
        return;
      }
      setMintedCode({
        code: built.code,
        expiresAt: minted.expiresAt,
        sourceClass: minted.sourceClass,
        origin: listenerForCode.origin,
        pin: listenerForCode.pin,
      });
    } catch (error) {
      setPairingMessage(failureMessage(error, "Octant could not create a pairing code."));
    }
  };

  const decide = async (request: RemotePendingPairingRequest, decision: "approve" | "deny") => {
    setPairingMessage(undefined);
    try {
      if (decision === "approve") {
        await bridge.approveRemotePairingRequest(
          request.ticketId,
          approvalLevels.get(request.ticketId) ?? DEFAULT_DEVICE_ACCESS_LEVEL,
        );
        setPairingMessage(`Approved ${request.deviceLabel}.`);
      } else {
        await bridge.denyRemotePairingRequest(request.ticketId, "user-denied");
        setPairingMessage(`Denied ${request.deviceLabel}.`);
      }
    } catch (error) {
      setPairingMessage(failureMessage(error, "The pairing decision was not applied."));
    }
    await refreshInventory();
  };

  const revoke = async (device: RemoteDeviceInventoryEntry) => {
    setInventoryMessage(undefined);
    try {
      await bridge.revokeRemoteDevice(device.deviceId);
    } catch (error) {
      setInventoryMessage(failureMessage(error, "The device was not revoked."));
    }
    await refreshInventory();
  };

  const changeLevel = async (device: RemoteDeviceInventoryEntry, level: DeviceAccessLevel) => {
    if (bridge.setRemoteDeviceAccessLevel === undefined) return;
    setInventoryMessage(undefined);
    try {
      await bridge.setRemoteDeviceAccessLevel(device.deviceId, level);
    } catch (error) {
      setInventoryMessage(failureMessage(error, "The device's access was not changed."));
    }
    await refreshInventory();
  };

  const changePause = async (next: boolean) => {
    if (bridge.setRemoteAccessPaused === undefined) return;
    setInventoryMessage(undefined);
    try {
      setPaused(await bridge.setRemoteAccessPaused(next));
    } catch (error) {
      setInventoryMessage(failureMessage(error, "Remote access was not changed."));
    }
  };

  const revokeAll = async () => {
    setConfirmRevokeAll(false);
    setInventoryMessage(undefined);
    try {
      await bridge.revokeAllRemoteDevices();
    } catch (error) {
      setInventoryMessage(failureMessage(error, "The devices were not revoked."));
    }
    await refreshInventory();
  };

  const rename = async () => {
    if (renameDraft === undefined) return;
    setInventoryMessage(undefined);
    try {
      await bridge.renameRemoteDevice(renameDraft.deviceId, renameDraft.label);
      setRenameDraft(undefined);
    } catch (error) {
      setInventoryMessage(failureMessage(error, "The device was not renamed."));
    }
    await refreshInventory();
  };

  const ticketLive = ticket !== undefined && ticket.expiresAt > clock();
  // A browser decides whether to trust the listener before any Octant page
  // loads, and it cannot check a certificate the host made itself, so a
  // browser pairing link is never offered for one.
  const browserCannotVerify = status?.certificateSource === "self-made";
  const codeListener = pairingCodeListenerOf(status);

  // An expired code is dropped from state, not merely hidden, so nothing keeps
  // a dead ticket's proof around.
  useEffect(() => {
    if (mintedCode === undefined) return;
    const expire = () => {
      setMintedCode(undefined);
      setPairingCodeExpired(true);
    };
    const remaining = mintedCode.expiresAt - clockRef.current();
    if (remaining <= 0) {
      expire();
      return;
    }
    const timer = setTimeout(expire, remaining);
    return () => clearTimeout(timer);
  }, [mintedCode]);

  // `octant listener` can move or turn off the listener behind this page, so
  // while a code is shown the status is re-read on focus and every few seconds.
  // A phone asks to pair only after it scans the code, so the requests are
  // re-read with it, and while one waits: reading them only on opening the page
  // left the request unseen until the person left Settings and came back.
  const codeShown = mintedCode !== undefined;
  const awaitingRequests = codeShown || pending.length > 0;
  useEffect(() => {
    if (!awaitingRequests) return;
    const refresh = () => {
      if (codeShown) void refreshListener();
      void refreshInventory();
    };
    window.addEventListener("focus", refresh);
    const stopRefresh = scheduleVisibleInterval(refresh, PAIRING_CODE_STATUS_REFRESH_MS);
    return () => {
      window.removeEventListener("focus", refresh);
      stopRefresh();
    };
  }, [awaitingRequests, codeShown, refreshListener, refreshInventory]);

  // A code names one origin and key pin; once the listener differs it would
  // send a device to the wrong place or fail its pin check, so it is dropped.
  useEffect(() => {
    if (mintedCode === undefined || listener.kind !== "ready") return;
    if (
      codeListener === undefined ||
      codeListener.origin !== mintedCode.origin ||
      codeListener.pin !== mintedCode.pin
    ) {
      setMintedCode(undefined);
      setPairingMessage(
        "The listener changed, so that pairing code was dropped. Create a new one.",
      );
    }
  }, [mintedCode, listener.kind, codeListener?.origin, codeListener?.pin]);
  const activeDevices = devices.filter((device) => device.state === "active");

  return (
    <section
      aria-label="Remote access"
      className="settings-section settings-section-stack"
      id="settings-remote-access"
    >
      {paused ? (
        <OctantAlert
          title="Remote access is paused"
          role="status"
          tone="warning"
          action={
            <OctantButton
              aria-label="Resume remote access"
              disabled={bridge.setRemoteAccessPaused === undefined}
              onClick={() => void changePause(false)}
              size="sm"
              type="button"
            >
              Resume
            </OctantButton>
          }
        >
          Devices stay paired, but they cannot connect until you resume access here.
        </OctantAlert>
      ) : null}
      <SettingsSection title="Remote listener">
        {listener.kind === "loading" ? (
          <SettingsState kind="loading">Reading the remote listener…</SettingsState>
        ) : listener.kind === "error" ? (
          <SettingsState kind="error">{listener.message}</SettingsState>
        ) : listenerNeverSet ? null : (
          <SettingsFactList
            facts={[
              {
                label: "State",
                value:
                  listener.status.state === "ready"
                    ? "Listening"
                    : listener.status.state === "failed"
                      ? "Failed"
                      : "Off",
              },
              {
                label: "Address",
                value:
                  listener.status.hostname === null
                    ? "—"
                    : `${listener.status.hostname}:${listener.status.port ?? ""}`,
              },
              { label: "Origin", value: listener.status.origin ?? "—" },
              ...(listener.status.state === "ready" &&
              otherAddresses(listener.status.addresses, listener.status.hostname).length > 0
                ? [
                    {
                      label: "Also on",
                      value: otherAddresses(listener.status.addresses, listener.status.hostname)
                        .map((each) => `${each.address} (${ADDRESS_SERVING_COPY[each.serving]})`)
                        .join(", "),
                    },
                  ]
                : []),
              {
                label: "Reach",
                value:
                  listener.status.exposureClass === "tailscale"
                    ? "Tailscale"
                    : listener.status.exposureClass === "lan-private"
                      ? "Private LAN"
                      : "—",
              },
              {
                label: "Certificate",
                value:
                  listener.status.certificateFingerprint === null ? (
                    "—"
                  ) : (
                    <span className="oct-meta--mono">{listener.status.certificateFingerprint}</span>
                  ),
              },
            ]}
          />
        )}
        {status?.state === "failed" && listenerMessage === undefined ? (
          <SettingsState kind="error">
            {LISTENER_FAILURE_COPY[status.errorCode ?? ""] ?? "The remote listener failed."}
          </SettingsState>
        ) : null}
        {/* The listener's fields are rows of one group, each control at the
            trailing edge like every other Settings row; labels over full-width
            fields read as a second form style (review, 2026-12-18). */}
        <div className="setgroup">
          {/* Off and never set up, every fact would be a dash: the group's
              first row says so instead, as every empty line in Settings does. */}
          {listenerNeverSet ? (
            <SettingsEmptyRow>
              The remote listener is off. Enable it below to give paired devices an address to
              connect to.
            </SettingsEmptyRow>
          ) : null}
          <SettingRow
            description="A private network or Tailscale name or address."
            // A link to the listener lands on its first field.
            focused={focusedSetting === "remote-listener"}
            htmlFor={hostnameId}
            label="Hostname"
            scope="host"
            settingId="remote-listener-hostname"
          >
            <OctantInput
              aria-invalid={hostnameProblem === undefined ? undefined : true}
              {...(hostnameProblem === undefined
                ? {}
                : { "aria-describedby": `${hostnameId}-error` })}
              autoComplete="off"
              className="settings-view__text-input"
              id={hostnameId}
              onBlur={() => {
                if (draft.hostname.trim() !== "") setHostnameLeft(true);
              }}
              onChange={(event) => setDraft({ ...draft, hostname: event.target.value })}
              placeholder="mac.tailnet.ts.net"
              value={draft.hostname}
            />
            {hostnameProblem === undefined ? null : (
              <OctantFieldError id={`${hostnameId}-error`}>{hostnameProblem}</OctantFieldError>
            )}
          </SettingRow>
          <SettingRow
            description="The port paired devices connect to."
            label="Port"
            scope="host"
            settingId="remote-listener-port"
          >
            {/* A port is a number, so it is the shared 88px number field on
                the content edge, not a text field a select's width. */}
            <OctantNumberStepper
              field
              label="Port"
              max={65_535}
              min={1}
              onChange={(port) => setDraft({ ...draft, port: String(port) })}
              value={Number.isSafeInteger(draftPort) ? draftPort : SETTINGS_LISTENER_PORT}
            />
          </SettingRow>
          <SettingRow
            description="Made by Octant on this computer, or your own that browsers trust."
            htmlFor={certificateChoiceId}
            label="Certificate"
            scope="host"
            settingId="remote-listener-certificate"
          >
            <OctantSelectField
              id={certificateChoiceId}
              onValueChange={(value) => {
                if (value === "self-made" || value === "pasted") {
                  setDraft({ ...draft, certificate: value });
                }
              }}
              options={CERTIFICATE_OPTIONS}
              value={certificateChoice}
            />
          </SettingRow>
          {certificateChoice === "self-made" ? null : (
            <>
              <SettingRow
                description="The certificate browsers trust, as PEM text."
                htmlFor={certificateId}
                label="Certificate (PEM)"
                scope="host"
                settingId="remote-listener-certificate-pem"
              >
                <OctantTextarea
                  autoComplete="off"
                  className="settings-view__text-input"
                  id={certificateId}
                  onChange={(event) => setDraft({ ...draft, certificatePem: event.target.value })}
                  placeholder="-----BEGIN CERTIFICATE-----"
                  rows={3}
                  spellCheck={false}
                  value={draft.certificatePem}
                />
              </SettingRow>
              <SettingRow
                description="Its private key, as PEM text."
                htmlFor={keyId}
                label="Private key (PEM)"
                scope="host"
                settingId="remote-listener-key-pem"
              >
                <OctantTextarea
                  autoComplete="off"
                  className="settings-view__text-input"
                  id={keyId}
                  onChange={(event) => setDraft({ ...draft, privateKeyPem: event.target.value })}
                  placeholder="-----BEGIN PRIVATE KEY-----"
                  rows={3}
                  spellCheck={false}
                  value={draft.privateKeyPem}
                />
              </SettingRow>
            </>
          )}
          <SettingRow
            description="The address paired devices connect to."
            more="Use a private network or Tailscale address. A certificate made by this computer pairs the Octant apps through a pairing code; to pair a browser, use your own certificate that browsers trust. Loopback and public addresses are refused."
            label={status?.enabled === true ? "Move the listener" : "Enable the listener"}
            scope="host"
            settingId="remote-listener"
          >
            <div className="host-settings__controls">
              <OctantButton
                aria-expanded={confirming !== undefined}
                aria-haspopup="dialog"
                disabled={listenerBusy || !draftComplete || confirming !== undefined}
                onClick={stageEnable}
                ref={listenerOpener}
                size="sm"
                type="button"
                variant={status?.enabled === true ? "secondary" : "default"}
              >
                {status?.enabled === true ? "Move listener…" : "Enable listener…"}
              </OctantButton>
              {status?.enabled === true ? (
                <OctantButton
                  aria-expanded={confirmingDisable}
                  aria-haspopup="dialog"
                  disabled={listenerBusy}
                  onClick={() => setConfirmingDisable(true)}
                  ref={disableOpener}
                  size="sm"
                  type="button"
                  variant="destructive"
                >
                  Disable listener
                </OctantButton>
              ) : null}
            </div>
          </SettingRow>
        </div>
        <OctantDialogPresence>
          {confirming === undefined ? null : (
            <OctantConfirmDialog
              confirmLabel={status?.enabled === true ? "Confirm move" : "Confirm enable"}
              destructive={false}
              details={
                <SettingsFactList
                  facts={[
                    { label: "Address", value: `${confirming.hostname}:${confirming.port}` },
                    { label: "Origin", value: confirming.origin },
                    {
                      label: "Also on",
                      value: [
                        ...otherAddresses(status?.addresses, confirming.hostname).map(
                          (each) => each.address,
                        ),
                        "any private address found later",
                      ].join(", "),
                    },
                    {
                      label: "Reach",
                      value:
                        classifyRemoteListenerAddress(confirming.hostname) === "tailscale"
                          ? "Tailscale"
                          : "Private LAN",
                    },
                    {
                      label: "Certificate",
                      value:
                        confirming.certificatePem === undefined
                          ? "Made by Octant; apps pair with a pairing code."
                          : "Provided; fingerprint shown once it loads.",
                    },
                  ]}
                />
              }
              onCancel={() => setConfirming(undefined)}
              onConfirm={() => void applyListener(confirming)}
              pending={listenerBusy}
              restoreFocus={listenerOpener}
              title={status?.enabled === true ? "Move remote listener?" : "Enable remote listener?"}
            >
              Other devices on this network will be able to reach this computer on each of its
              private addresses. Pairing still needs your approval here for every device.
            </OctantConfirmDialog>
          )}
        </OctantDialogPresence>
        <OctantDialogPresence>
          {confirmingDisable ? (
            <OctantConfirmDialog
              confirmLabel="Disable listener"
              destructive
              onCancel={() => setConfirmingDisable(false)}
              onConfirm={() => void disableListener()}
              pending={listenerBusy}
              restoreFocus={disableOpener}
              title="Disable remote listener?"
            >
              {disableListenerCost(activeDevices.length)} Work on this computer goes on.
            </OctantConfirmDialog>
          ) : null}
        </OctantDialogPresence>
        {listenerMessage === undefined ? null : (
          <SettingsState kind="error">{listenerMessage}</SettingsState>
        )}
      </SettingsSection>

      <SettingsSection title="Pair a device">
        {/* The way in, its network and how long a pairing lasts are rows of
            one group, each control on the content edge. The network was a
            select the card's width under the sentence, over an empty band. */}
        <div className="setgroup">
          {browserCannotVerify ? (
            <SettingRow
              description={
                status?.state === "ready"
                  ? "Enter this code on the other device, then approve the request below."
                  : "Enable the remote listener before pairing a device."
              }
              more="It works once, for five minutes, and lets the device confirm it reached this computer. A browser can't check this computer's own certificate, so there is no pairing link for it. To pair a browser, give the listener a Tailscale certificate or your own."
              label="Pairing code"
              scope="host"
              settingId="remote-pairing-code"
            >
              {codeListener === undefined ? null : (
                <OctantButton
                  onClick={() => void mintPairingCode(codeListener)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Create pairing code
                </OctantButton>
              )}
            </SettingRow>
          ) : (
            <>
              {status?.state !== "ready" ? null : (
                <SettingRow
                  description="The network the other device opens the link from."
                  htmlFor={sourceId}
                  label="Pairing network"
                  scope="host"
                  settingId="remote-pairing-network"
                >
                  <OctantSelectField
                    aria-label="Pairing network"
                    id={sourceId}
                    onValueChange={(value) => {
                      if (
                        value === "loopback" ||
                        value === "lan-private" ||
                        value === "tailscale"
                      ) {
                        setTicketSource(value);
                      }
                    }}
                    options={Object.entries(SOURCE_CLASS_LABELS).map(([id, label]) => ({
                      id,
                      label,
                    }))}
                    value={ticketSource}
                  />
                </SettingRow>
              )}
              <SettingRow
                description={
                  status?.state === "ready"
                    ? "Open the pairing link on the other device, then approve the request that appears below."
                    : "Enable the remote listener before pairing a device."
                }
                more="A pairing link is single-use and expires in five minutes."
                label="Pairing link"
                scope="host"
                settingId="remote-pairing"
              >
                {status?.state === "ready" ? (
                  <OctantButton
                    onClick={() => void mintTicket()}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Create pairing link
                  </OctantButton>
                ) : null}
              </SettingRow>
            </>
          )}
          {pairedDeviceLifetime === undefined ||
          onPairedDeviceLifetimeChange === undefined ? null : (
            <SettingRow
              description="How long a device stays paired; a shorter length can end some pairings now."
              more="It is counted from when the device was paired and applies to devices already paired. Never expires means only Revoke ends a pairing."
              focused={focusedSetting === "remote-paired-device-lifetime"}
              label="Keep devices paired for"
              scope="host"
              settingId="remote-paired-device-lifetime"
            >
              <OctantSelectField
                aria-label="Keep devices paired for"
                onValueChange={(value) => {
                  if (isPairedDeviceLifetime(value)) onPairedDeviceLifetimeChange(value);
                }}
                options={PAIRED_DEVICE_LIFETIMES.map((id) => ({
                  id,
                  label: PAIRED_DEVICE_LIFETIME_LABELS[id],
                }))}
                value={pairedDeviceLifetime}
              />
            </SettingRow>
          )}
        </div>
        {mintedCode !== undefined && browserCannotVerify ? (
          <div className="settings-panel__stack">
            <PairingCodeQr code={mintedCode.code} />
            <SettingsFactList
              facts={[
                {
                  label: "Code",
                  value: (
                    <code aria-label="Pairing code" className="oct-meta--mono remote-pairing-code">
                      {mintedCode.code}
                    </code>
                  ),
                },
                { label: "Network", value: SOURCE_CLASS_LABELS[mintedCode.sourceClass] },
                { label: "Expires", value: new Date(mintedCode.expiresAt).toLocaleTimeString() },
              ]}
            />
            <p className="settings-section-line">
              Paste this code into Octant's desktop app under Settings, Remote access, Other
              computers, or scan the QR code with the phone app.
            </p>
          </div>
        ) : pairingCodeExpired && browserCannotVerify ? (
          <SettingsState kind="empty">That pairing code expired. Create a new one.</SettingsState>
        ) : null}
        {ticket !== undefined &&
        !browserCannotVerify &&
        status?.origin !== null &&
        status?.origin !== undefined ? (
          ticketLive ? (
            <SettingsFactList
              facts={[
                {
                  label: "Link",
                  value: (
                    <code aria-label="Pairing link" className="oct-meta--mono">
                      {pairingLink(status.origin, ticket)}
                    </code>
                  ),
                },
                { label: "Network", value: SOURCE_CLASS_LABELS[ticket.sourceClass] },
                { label: "Expires", value: new Date(ticket.expiresAt).toLocaleTimeString() },
              ]}
            />
          ) : (
            <SettingsState kind="empty">That pairing link expired. Create a new one.</SettingsState>
          )
        ) : null}
        {pending.length === 0 ? null : (
          <>
            <p className="settings-section-line">
              Approve only if the comparison code matches the one shown on the device.
            </p>
            <DeviceRows label="Pairing requests">
              {pending.map((request) => (
                <PairingRequestRow key={request.ticketId} request={request}>
                  <OctantSelectField
                    aria-label={`Access for ${request.deviceLabel}`}
                    onValueChange={(value) => {
                      if (!isDeviceAccessLevel(value)) return;
                      setApprovalLevels(new Map(approvalLevels).set(request.ticketId, value));
                    }}
                    options={ACCESS_LEVEL_OPTIONS}
                    triggerClassName="device-row__level"
                    value={approvalLevels.get(request.ticketId) ?? DEFAULT_DEVICE_ACCESS_LEVEL}
                  />
                  <OctantButton
                    aria-label={`Deny ${request.deviceLabel}`}
                    onClick={() => void decide(request, "deny")}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Deny
                  </OctantButton>
                  <OctantButton
                    aria-label={`Approve ${request.deviceLabel}`}
                    onClick={() => void decide(request, "approve")}
                    size="sm"
                    type="button"
                    variant="default"
                  >
                    Approve
                  </OctantButton>
                </PairingRequestRow>
              ))}
            </DeviceRows>
          </>
        )}
        {pairingMessage === undefined ? null : (
          <SettingsState kind={/^(Approved|Denied)/.test(pairingMessage) ? "success" : "error"}>
            {pairingMessage}
          </SettingsState>
        )}
      </SettingsSection>

      <AccessActivitySection accessActivity={accessActivity} />

      {/* Revoking is this page's destructive group, so it sits last, and
          Revoke all is the section's own last group. */}
      <SettingsSection
        className="remote-devices-section"
        description="Revoking a device ends its sessions and streams now. It must pair again to return."
        title="Paired devices"
      >
        {newDeviceAlerts === undefined ? null : (
          <NewDeviceAlerts
            client={newDeviceAlerts}
            kinds={["paired-device"]}
            onRemoveDevice={async (deviceId) => {
              await bridge.revokeRemoteDevice(deviceId);
              await refreshInventory();
            }}
          />
        )}
        {paused === undefined ? null : (
          <div className="setgroup device-rows">
            <SettingRow
              description="Refuses every paired device until you turn it off here."
              more="Devices stay paired and keep their keys; this computer's own hub links are not affected."
              focused={focusedSetting === "remote-access-pause"}
              label="Pause remote access"
              scope="host"
              settingId="remote-access-pause"
            >
              <OctantSwitch
                checked={paused}
                disabled={bridge.setRemoteAccessPaused === undefined}
                label="Pause remote access"
                onCheckedChange={(checked) => void changePause(checked)}
              />
            </SettingRow>
          </div>
        )}
        {activeDevices.length === 0 ? (
          <SettingsState kind="empty">No devices are paired with this computer.</SettingsState>
        ) : (
          <DeviceRows label="Paired devices">
            {activeDevices.map((device) =>
              renameDraft?.deviceId === device.deviceId ? (
                <DeviceRow key={device.deviceId} name={device.deviceLabel}>
                  <OctantInput
                    aria-label={`New label for ${device.deviceLabel}`}
                    autoFocus
                    maxLength={128}
                    onChange={(event) =>
                      setRenameDraft({ deviceId: device.deviceId, label: event.target.value })
                    }
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.preventDefault();
                        setRenameDraft(undefined);
                      } else if (event.key === "Enter" && renameDraft.label.trim() !== "") {
                        event.preventDefault();
                        void rename();
                      }
                    }}
                    value={renameDraft.label}
                  />
                  <OctantButton
                    disabled={renameDraft.label.trim() === ""}
                    onClick={() => void rename()}
                    size="sm"
                    type="button"
                    variant="default"
                  >
                    Save
                  </OctantButton>
                  <OctantButton
                    onClick={() => setRenameDraft(undefined)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Cancel
                  </OctantButton>
                </DeviceRow>
              ) : (
                <DeviceRow
                  detail={`${device.origin} · Last seen ${relativeTimeLabel(device.lastSeenAt, clock())}`}
                  key={device.deviceId}
                  name={device.deviceLabel}
                >
                  {/* A device the hub introduced has no level of its own. */}
                  {device.accessLevel === undefined ? null : (
                    <OctantSelectField
                      aria-label={`Access for ${device.deviceLabel}`}
                      disabled={bridge.setRemoteDeviceAccessLevel === undefined}
                      onValueChange={(value) => {
                        if (isDeviceAccessLevel(value)) void changeLevel(device, value);
                      }}
                      options={ACCESS_LEVEL_OPTIONS}
                      triggerClassName="device-row__level"
                      value={device.accessLevel}
                    />
                  )}
                  <OctantButton
                    aria-label={`Rename ${device.deviceLabel}`}
                    onClick={() =>
                      setRenameDraft({ deviceId: device.deviceId, label: device.deviceLabel })
                    }
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Rename
                  </OctantButton>
                  <OctantButton
                    aria-label={`Revoke ${device.deviceLabel}`}
                    onClick={() => setRevokingDevice(device)}
                    size="sm"
                    type="button"
                    variant="destructive"
                  >
                    Revoke
                  </OctantButton>
                </DeviceRow>
              ),
            )}
          </DeviceRows>
        )}
        <OctantDialogPresence>
          {revokingDevice !== undefined ? (
            <OctantConfirmDialog
              cancelLabel="Keep device"
              confirmLabel="Revoke device"
              destructive
              onCancel={() => setRevokingDevice(undefined)}
              onConfirm={() => {
                const target = revokingDevice;
                setRevokingDevice(undefined);
                void revoke(target);
              }}
              title={`Revoke ${revokingDevice.deviceLabel}?`}
            >
              {revokingDevice.deviceLabel} will lose access to this computer immediately and will
              need to pair again to return.
            </OctantConfirmDialog>
          ) : null}
        </OctantDialogPresence>
        {activeDevices.length === 0 ? null : (
          <DeviceRows label="Every device">
            <DeviceRow
              detail="Every paired device loses access and must pair again."
              name="Revoke every device"
            >
              <OctantButton
                aria-expanded={confirmRevokeAll}
                aria-haspopup="dialog"
                onClick={() => setConfirmRevokeAll(true)}
                ref={revokeAllOpener}
                size="sm"
                type="button"
                variant="destructive"
              >
                Revoke all…
              </OctantButton>
            </DeviceRow>
          </DeviceRows>
        )}
        <OctantDialogPresence>
          {activeDevices.length !== 0 && confirmRevokeAll ? (
            <OctantConfirmDialog
              cancelLabel="Keep them"
              destructive
              confirmLabel="Revoke all devices"
              onCancel={() => setConfirmRevokeAll(false)}
              onConfirm={() => void revokeAll()}
              restoreFocus={revokeAllOpener}
              title="Revoke every paired device?"
            >
              Every paired device will lose access to this computer. You will need to pair each
              device again.
            </OctantConfirmDialog>
          ) : null}
        </OctantDialogPresence>
        {inventoryMessage === undefined || listenerNotEnabled ? null : (
          <SettingsState kind="error">{inventoryMessage}</SettingsState>
        )}
      </SettingsSection>
      <PhoneNotificationDevices hub={hub} />
      {hub === undefined && pairedComputers === undefined ? null : (
        <MachineConnectionsMap
          hub={hub}
          hubRevision={hubRevision}
          onLinksChanged={() => setLinkRevision((previous) => previous + 1)}
          listenerStatus={status}
          onStartDirectPairing={
            pairedComputers === undefined
              ? undefined
              : (node) => {
                  setPairingPromptName(node?.displayName);
                  if (node === undefined) setComputerSearches((previous) => previous + 1);
                  const target = document.querySelector<HTMLElement>(
                    '[data-setting-id="paired-computers-code"] input',
                  );
                  target?.focus();
                }
          }
        />
      )}
      {pairedComputers !== undefined && placement ? (
        <ThreadPlacementSettings extraRow={shutdownRow} />
      ) : shutdownRow === undefined ? null : (
        <SettingsSection title="Before you shut down">
          <div className="setgroup">{shutdownRow}</div>
        </SettingsSection>
      )}
      {hub === undefined ? null : (
        <HubSettingsSection
          linkRevision={linkRevision}
          hub={hub}
          pairing={bridge}
          onHubStatusChanged={bumpHubRevision}
          {...(ownerUnlock === undefined ? {} : { ownerUnlock })}
          {...(projectNames === undefined ? {} : { projectNames })}
        />
      )}
      {pairedComputers === undefined ? null : (
        <PairedComputersSettingsSection
          bridge={pairedComputers}
          searchRequests={computerSearches}
          {...(pairingPromptName === undefined ? {} : { pairingTargetName: pairingPromptName })}
        />
      )}
    </section>
  );
}

/**
 * What turning the listener off costs the devices that connect through it.
 * With none read yet, or none paired, the sentence names no number.
 */
function disableListenerCost(pairedDevices: number): string {
  if (pairedDevices === 1) {
    return "1 paired device stays paired but cannot reach this computer until you enable the listener again.";
  }
  const devices = pairedDevices === 0 ? "Paired devices" : `${pairedDevices} paired devices`;
  return `${devices} stay paired but cannot reach this computer until you enable the listener again.`;
}

/** How often a shown pairing code re-reads the listener it names. */
const PAIRING_CODE_STATUS_REFRESH_MS = 5_000;

interface MintedPairingCode {
  readonly code: string;
  /** Epoch milliseconds. */
  readonly expiresAt: number;
  readonly sourceClass: RemotePairingTicketSourceClass;
  readonly origin: string;
  readonly pin: string;
}

interface PairingCodeListener {
  readonly origin: string;
  readonly pin: string;
  readonly exposureClass: RemotePairingTicketSourceClass;
}

/** A listener a pairing code can name: up, serving its own certificate, with its pin known. */
function pairingCodeListenerOf(
  status: PrivateListenerPublicStatus | undefined,
): PairingCodeListener | undefined {
  if (
    status?.state !== "ready" ||
    status.certificateSource !== "self-made" ||
    status.origin === null ||
    status.tlsPin === null ||
    status.exposureClass === null
  ) {
    return undefined;
  }
  return { origin: status.origin, pin: status.tlsPin, exposureClass: status.exposureClass };
}

const ADDRESS_SERVING_COPY: Readonly<Record<PrivateListenerAddressStatus["serving"], string>> = {
  served: "served",
  "not-named": "not served: the certificate does not name it",
  "not-served": "not served yet",
};

/** This computer's private addresses other than the primary one. */
function otherAddresses(
  addresses: ReadonlyArray<PrivateListenerAddressStatus> | undefined,
  primary: string | null,
): ReadonlyArray<PrivateListenerAddressStatus> {
  const bare = primary?.replace(/^\[|\]$/g, "").toLowerCase();
  return (addresses ?? []).filter((each) => !each.primary && each.address !== bare);
}

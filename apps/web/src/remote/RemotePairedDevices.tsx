import type {
  PairedDeviceAdministrationAnswer,
  PairedDeviceAdministrationClient,
} from "@octant/client-runtime/paired-device-administration-client";
import type {
  RemoteDeviceInventoryEntry,
  RemoteDeviceState,
  RemoteMintedPairingTicket,
  RemotePairingTicketSourceClass,
  RemotePendingPairingRequest,
} from "@octant/contracts/desktop-bridge";
import {
  DEFAULT_DEVICE_ACCESS_LEVEL,
  DEVICE_ACCESS_LEVEL_LABELS,
  DEVICE_ACCESS_LEVELS,
  isDeviceAccessLevel,
  type DeviceAccessLevel,
} from "@octant/contracts/remote-access";
import { useCallback, useEffect, useState } from "react";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { onFirstPress } from "../ui/base/AskAnswer";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { relativeTimeLabel } from "../lib/relativeTime";
import { DeviceRow, DeviceRows, PairingRequestRow } from "./DeviceRows";

// The network a new device may claim its ticket over. "This machine only" is
// left out: a device pairing from the host itself is paired at the host.
const SOURCE_OPTIONS: ReadonlyArray<{
  readonly id: RemotePairingTicketSourceClass;
  readonly label: string;
}> = [
  { id: "lan-private", label: "Private LAN" },
  { id: "tailscale", label: "Tailscale" },
];

const ACCESS_LEVEL_OPTIONS = DEVICE_ACCESS_LEVELS.map((id) => ({
  id,
  label: DEVICE_ACCESS_LEVEL_LABELS[id],
}));

const DEVICE_STATE_WORDS: Readonly<Record<RemoteDeviceState, string>> = {
  active: "Active",
  revoked: "Revoked",
  expired: "Expired",
};

/** Often enough that a device waiting to be approved shows up while its code is still on screen. */
const REFRESH_MS = 5_000;

export interface RemotePairedDevicesProps {
  readonly client: PairedDeviceAdministrationClient;
  readonly currentDeviceId?: string | undefined;
  /** The host's address as this browser reached it; a pairing link starts with it. */
  readonly origin: string;
}

/**
 * The host's paired devices and waiting pairing requests, administered from a
 * browser the host's own person paired (maintainer decision, 2026-11-12). The
 * host Settings section that does this at a window also sets up the listener,
 * which the host keeps to its own computer, so this lists and changes devices
 * only. The host decides every request; a refusal, such as a device approving
 * its own pairing, is shown as the host worded it.
 */
export function RemotePairedDevices(props: RemotePairedDevicesProps) {
  const { client } = props;
  const [devices, setDevices] = useState<ReadonlyArray<RemoteDeviceInventoryEntry>>([]);
  const [requests, setRequests] = useState<ReadonlyArray<RemotePendingPairingRequest>>([]);
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<{ readonly deviceId: string; readonly label: string }>();
  const [revokingDevice, setRevokingDevice] = useState<RemoteDeviceInventoryEntry>();
  const [confirmingRevokeAll, setConfirmingRevokeAll] = useState(false);
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  const [confirmingPause, setConfirmingPause] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [approvalLevels, setApprovalLevels] = useState<ReadonlyMap<string, DeviceAccessLevel>>(
    new Map(),
  );
  const [source, setSource] = useState<RemotePairingTicketSourceClass>("lan-private");
  const [ticket, setTicket] = useState<RemoteMintedPairingTicket>();

  const refresh = useCallback(async () => {
    const [listed, pending] = await Promise.all([
      client.listDevices(),
      client.listPairingRequests(),
    ]);
    if (listed.status === "ok") setDevices(listed.value);
    if (pending.status === "ok") setRequests(pending.value);
    const refused = [listed, pending].find((answer) => answer.status === "refused");
    if (refused?.status === "refused") setMessage(refused.message);
  }, [client]);
  // A new device's request reaches the host after this panel's first read,
  // and nothing here would otherwise read again until one of its own changes,
  // so the lists are re-read while the panel is open and the page is in view.
  useEffect(
    () => scheduleVisibleInterval(() => void refresh(), REFRESH_MS, { runImmediately: true }),
    [refresh],
  );

  const change = async (act: () => Promise<PairedDeviceAdministrationAnswer>) => {
    setBusy(true);
    setMessage(undefined);
    const answer = await act();
    if (answer.status === "refused") setMessage(answer.message);
    await refresh();
    setBusy(false);
  };
  const pair = async () => {
    setBusy(true);
    setMessage(undefined);
    const answer = await client.createPairingTicket(source);
    if (answer.status === "ok") setTicket(answer.value);
    else setMessage(answer.message);
    setBusy(false);
  };

  const active = devices.filter((device) => device.state === "active");
  const otherCount = active.some((device) => device.deviceId === props.currentDeviceId)
    ? active.length - 1
    : undefined;
  const otherDevices =
    otherCount === undefined
      ? "All other devices"
      : `${otherCount} other ${otherCount === 1 ? "device" : "devices"}`;
  return (
    <div className="remote-paired-devices">
      {message === undefined ? null : <OctantAlert tone="warning">{message}</OctantAlert>}
      {requests.length === 0 ? null : (
        <DeviceRows label="Pairing requests">
          {requests.map((request) => (
            <PairingRequestRow key={request.ticketId} request={request}>
              <OctantSelectField
                aria-label={`Access for ${request.deviceLabel}`}
                disabled={busy}
                onValueChange={(next) => {
                  if (isDeviceAccessLevel(next)) {
                    setApprovalLevels(new Map(approvalLevels).set(request.ticketId, next));
                  }
                }}
                options={ACCESS_LEVEL_OPTIONS}
                triggerClassName="device-row__level"
                value={approvalLevels.get(request.ticketId) ?? DEFAULT_DEVICE_ACCESS_LEVEL}
              />
              <OctantButton
                aria-label={`Deny ${request.deviceLabel}`}
                disabled={busy}
                onClick={onFirstPress(
                  () => void change(() => client.denyPairingRequest(request.ticketId)),
                )}
                size="sm"
                type="button"
                variant="secondary"
              >
                Deny
              </OctantButton>
              <OctantButton
                aria-label={`Approve ${request.deviceLabel}`}
                disabled={busy}
                onClick={onFirstPress(
                  () =>
                    void change(() =>
                      client.approvePairingRequest(
                        request.ticketId,
                        approvalLevels.get(request.ticketId) ?? DEFAULT_DEVICE_ACCESS_LEVEL,
                      ),
                    ),
                )}
                size="sm"
                type="button"
              >
                Approve
              </OctantButton>
            </PairingRequestRow>
          ))}
        </DeviceRows>
      )}
      {devices.length === 0 ? null : (
        <DeviceRows label="Paired devices">
          {devices.map((device) =>
            renaming?.deviceId === device.deviceId ? (
              <DeviceRow key={device.deviceId} name={device.deviceLabel}>
                <OctantInput
                  aria-label={`Name for ${device.deviceLabel}`}
                  autoFocus
                  onChange={(event) =>
                    setRenaming({ deviceId: device.deviceId, label: event.target.value })
                  }
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setRenaming(undefined);
                    } else if (event.key === "Enter" && !busy && renaming.label.trim() !== "") {
                      event.preventDefault();
                      const label = renaming.label.trim();
                      setRenaming(undefined);
                      void change(() => client.renameDevice(device.deviceId, label));
                    }
                  }}
                  value={renaming.label}
                />
                <OctantButton
                  onClick={() => setRenaming(undefined)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Cancel
                </OctantButton>
                <OctantButton
                  disabled={busy || renaming.label.trim() === ""}
                  onClick={() => {
                    const label = renaming.label.trim();
                    setRenaming(undefined);
                    void change(() => client.renameDevice(device.deviceId, label));
                  }}
                  size="sm"
                  type="button"
                >
                  Save
                </OctantButton>
              </DeviceRow>
            ) : (
              <DeviceRow
                detail={`${device.origin} · Last seen ${relativeTimeLabel(device.lastSeenAt)} · ${DEVICE_STATE_WORDS[device.state]}${device.deviceId === props.currentDeviceId ? " · This browser" : ""}`}
                key={device.deviceId}
                name={device.deviceLabel}
              >
                {device.accessLevel === undefined || device.state !== "active" ? null : (
                  <span className="device-row__field">
                    <span aria-hidden="true">Access</span>
                    <OctantSelectField
                      aria-label={`Access for ${device.deviceLabel}`}
                      disabled={busy}
                      onValueChange={(next) => {
                        if (isDeviceAccessLevel(next)) {
                          void change(() => client.setDeviceAccessLevel(device.deviceId, next));
                        }
                      }}
                      options={ACCESS_LEVEL_OPTIONS}
                      triggerClassName="device-row__level"
                      value={device.accessLevel}
                    />
                  </span>
                )}
                <OctantButton
                  aria-label={`Rename ${device.deviceLabel}`}
                  disabled={busy}
                  onClick={() =>
                    setRenaming({ deviceId: device.deviceId, label: device.deviceLabel })
                  }
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Rename
                </OctantButton>
                {device.state === "active" ? (
                  <OctantButton
                    aria-label={`Revoke ${device.deviceLabel}`}
                    disabled={busy}
                    onClick={() => setRevokingDevice(device)}
                    size="sm"
                    type="button"
                    variant="destructive"
                  >
                    Revoke…
                  </OctantButton>
                ) : null}
              </DeviceRow>
            ),
          )}
        </DeviceRows>
      )}
      <DeviceRows label="New device">
        <DeviceRow
          detail="Choose the network it pairs over, then open the link on the new device."
          name="New device"
        >
          <OctantSelectField
            aria-label="Network the new device pairs over"
            disabled={busy}
            onValueChange={(next) => {
              const option = SOURCE_OPTIONS.find((candidate) => candidate.id === next);
              if (option !== undefined) setSource(option.id);
            }}
            options={SOURCE_OPTIONS}
            triggerClassName="device-row__level"
            value={source}
          />
          <OctantButton
            disabled={busy}
            onClick={() => void pair()}
            size="sm"
            type="button"
            variant="secondary"
          >
            Pair another device
          </OctantButton>
          <OctantButton
            disabled={busy}
            onClick={() => void refresh()}
            size="sm"
            type="button"
            variant="secondary"
          >
            Refresh
          </OctantButton>
        </DeviceRow>
      </DeviceRows>
      {/* What acts on every device at once is the last group, a row each: side
          by side under one sentence, the three read as one choice. */}
      <DeviceRows label="Every device">
        <DeviceRow
          detail="Other devices lose access and must pair again. This browser stays paired."
          name="Sign out other devices"
        >
          <OctantButton
            disabled={busy || devices.length === 0 || otherCount === 0}
            onClick={() => setConfirmingSignOut(true)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Sign out all other devices…
          </OctantButton>
        </DeviceRow>
        {/* Pausing refuses this browser too, and only the computer itself resumes it. */}
        <DeviceRow
          detail="No device can connect, this browser included, until the computer resumes it."
          name="Pause remote access"
        >
          <OctantButton
            disabled={busy}
            onClick={() => setConfirmingPause(true)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Pause remote access…
          </OctantButton>
        </DeviceRow>
        <DeviceRow
          detail="Every device, this browser included, loses access and must pair again."
          name="Revoke every device"
        >
          <OctantButton
            disabled={busy || devices.length === 0}
            onClick={() => setConfirmingRevokeAll(true)}
            size="sm"
            type="button"
            variant="destructive"
          >
            Revoke all…
          </OctantButton>
        </DeviceRow>
      </DeviceRows>
      <OctantDialogPresence>
        {revokingDevice !== undefined ? (
          <OctantConfirmDialog
            confirmLabel="Revoke device"
            destructive
            onCancel={() => setRevokingDevice(undefined)}
            onConfirm={() => {
              const target = revokingDevice;
              setRevokingDevice(undefined);
              void change(() => client.revokeDevice(target.deviceId));
            }}
            title={`Revoke ${revokingDevice.deviceLabel}?`}
          >
            {revokingDevice.deviceLabel} will lose access to this computer immediately and will need
            to pair again to reconnect.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {confirmingRevokeAll ? (
          <OctantConfirmDialog
            confirmLabel="Revoke all devices"
            destructive
            onCancel={() => setConfirmingRevokeAll(false)}
            onConfirm={() => {
              setConfirmingRevokeAll(false);
              void change(() => client.revokeAllDevices());
            }}
            title="Revoke every paired device?"
          >
            Every paired device, including this browser, will lose access and must pair again.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {confirmingSignOut ? (
          <OctantConfirmDialog
            confirmDisabled={otherCount === 0}
            confirmLabel="Sign out other devices"
            destructive
            onCancel={() => setConfirmingSignOut(false)}
            onConfirm={() => {
              setConfirmingSignOut(false);
              void change(() => client.signOutOtherDevices());
            }}
            title="Sign out all other devices?"
          >
            This browser stays paired. {otherDevices} will lose access immediately and must pair
            again.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {confirmingPause ? (
          <OctantConfirmDialog
            confirmLabel="Pause remote access"
            destructive
            onCancel={() => setConfirmingPause(false)}
            onConfirm={() => {
              setConfirmingPause(false);
              void change(() => client.pauseRemoteAccess());
            }}
            title="Pause remote access?"
          >
            Every paired device, including this browser, will be refused until you resume remote
            access directly on the computer.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
      {ticket === undefined ? null : (
        <div className="remote-paired-devices__ticket">
          <OctantInput
            aria-label="Pairing link"
            readOnly
            value={`${props.origin}/#ticketId=${encodeURIComponent(ticket.ticketId)}&ticketProof=${encodeURIComponent(ticket.ticketProof)}`}
          />
          <OctantButton
            onClick={() => {
              const link = `${props.origin}/#ticketId=${encodeURIComponent(ticket.ticketId)}&ticketProof=${encodeURIComponent(ticket.ticketProof)}`;
              void navigator.clipboard?.writeText(link).then(() => {
                setCopiedLink(true);
                window.setTimeout(() => setCopiedLink(false), 2000);
              });
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            {copiedLink ? "Copied" : "Copy link"}
          </OctantButton>
        </div>
      )}
    </div>
  );
}

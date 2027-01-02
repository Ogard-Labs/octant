import type { RemoteSessionBridge, RemoteSessionStanding } from "@octant/client-runtime";
import {
  fetchRemoteOwnDeviceMetadata,
  isRemoteDeviceSelfServiceFailure,
  remoteRevokeSelf,
  remoteRotateDeviceKey,
  remoteSignOut,
  RESTRICTED_REMOTE_SESSION,
} from "@octant/client-runtime";
import {
  DEVICE_ACCESS_LEVEL_LABELS,
  type DeviceAccessLevel,
} from "@octant/contracts/remote-access";
import { useEffect, useRef, useState, type RefObject } from "react";
import {
  SettingRow,
  SettingsFactList,
  SettingsPageScope,
  SettingsSection,
} from "../settings/primitives";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { formatDateTime, type TimestampFormatPreference } from "../theme/timestampFormat";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { useRemoteSession } from "./useRemoteSession";

export interface RemoteDeviceSelfPanelProps {
  readonly bridge: RemoteSessionBridge;
  /**
   * The session's standing as the shell last read it. A level can change while
   * the panel stays open, so the level shown is this one and never the panel's
   * own read of the device.
   */
  readonly standing: RemoteSessionStanding;
  /** Origin of that computer, used to resume directly with the new key after rotation. */
  readonly origin?: string;
  readonly onSignedOut: () => void;
  readonly onRevoked: (warning?: string) => void;
}

function formatTimestamp(
  value: string | undefined,
  timestampFormat?: TimestampFormatPreference,
): string {
  if (value === undefined) return "Unavailable";
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return "Unavailable";
  return formatDateTime(parsed, { dateStyle: "medium", timeStyle: "short" }, timestampFormat);
}

const ROTATE_LABEL = "Rotate this device's key";

/** Why a browser below Full is offered less; only a window or a Full device on the host changes it. */
const NARROWED_LEVEL_COPY: Readonly<Record<Exclude<DeviceAccessLevel, "full">, string>> = {
  "approve-and-steer":
    "This browser can send turns and answer approvals once, but cannot change settings, credentials, extensions or devices. The level can be changed in Settings on the computer.",
  "read-only":
    "This browser can read this computer but not change it. The level can be changed in Settings on the computer.",
};

/**
 * Rotation ends the current session by design, so the panel says what the user
 * must do next instead of implying the connection survived.
 */
const ROTATE_SUCCESS =
  "Device key rotated. This session ended — reconnect this browser to continue with the new key.";

export function RemoteDeviceSelfPanel(props: RemoteDeviceSelfPanelProps) {
  const state = useRemoteSession(props.bridge);
  const timestampFormat = useTimestampFormat();
  const alive = useRef(true);
  const focusReturnRef = useRef<HTMLButtonElement>(null);
  const rotateButtonRef = useRef<HTMLButtonElement>(null);
  const revokeButtonRef = useRef<HTMLButtonElement>(null);
  const [metadata, setMetadata] =
    useState<Awaited<ReturnType<typeof fetchRemoteOwnDeviceMetadata>>>();
  const [confirmingRotate, setConfirmingRotate] = useState(false);
  const [confirmingRevoke, setConfirmingRevoke] = useState(false);
  const [rotatedAwaitingReconnect, setRotatedAwaitingReconnect] = useState(false);
  const [status, setStatus] = useState("");
  const [statusAssertive, setStatusAssertive] = useState(false);
  const ready = state.kind === "ready";
  const reconnectOrigin =
    props.origin !== undefined && props.origin !== "" ? props.origin : undefined;
  const { accessLevel } = props.standing;
  // The restricted standing is what the shell assumes while the host has not
  // answered, so its level is not one the host gave this device.
  const confirmed = props.standing !== RESTRICTED_REMOTE_SESSION;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    setRotatedAwaitingReconnect(false);
    void fetchRemoteOwnDeviceMetadata({ bridge: props.bridge })
      .then((value) => {
        if (!alive.current) return;
        setMetadata(value);
      })
      .catch((error) => {
        if (!alive.current) return;
        setMetadata(undefined);
        if (isRemoteDeviceSelfServiceFailure(error)) {
          setStatusAssertive(true);
          setStatus(error.message);
        }
      });
  }, [props.bridge, ready, state.kind]);

  const runAction = async (
    label: string,
    action: () => Promise<unknown>,
    onComplete: (warning?: string) => void,
    successMessage?: string,
    focusOnFailure?: RefObject<HTMLButtonElement | null>,
  ): Promise<void> => {
    setStatusAssertive(false);
    setStatus("");
    try {
      const result = await action();
      const warning = warningFrom(result);
      onComplete(warning);
      if (!alive.current) return;
      // A warning means the host action committed but local cleanup did not.
      // Reporting it as plain success would misstate this browser's state.
      setStatusAssertive(warning !== undefined);
      setStatus(warning ?? successMessage ?? `${label} completed.`);
    } catch (error) {
      if (!alive.current) return;
      setStatusAssertive(true);
      if (isRemoteDeviceSelfServiceFailure(error)) {
        setStatus(error.message);
      } else {
        setStatus(`${label} failed.`);
      }
      (focusOnFailure ?? focusReturnRef).current?.focus();
    }
  };

  return (
    <div className="remote-shell__device-panel">
      <SettingsPageScope.Provider value="remote">
        <div className="settings-section-stack">
          <SettingsSection
            description="These actions affect only this browser. Other devices stay paired."
            title="This browser device"
          >
            {metadata === undefined ? (
              <p className="settings-section-note">
                {ready
                  ? "Loading device metadata…"
                  : "Device metadata refreshes when the session is ready."}
              </p>
            ) : (
              <SettingsFactList
                facts={[
                  { label: "Label", value: metadata.deviceLabel },
                  {
                    label: "Last seen",
                    value: formatTimestamp(metadata.lastSeenAt, timestampFormat),
                  },
                  {
                    label: "Device expires",
                    value: formatTimestamp(metadata.expiresAt, timestampFormat),
                  },
                  {
                    label: "Session idle",
                    value: formatTimestamp(metadata.sessionIdleExpiresAt, timestampFormat),
                  },
                  ...(accessLevel === undefined
                    ? []
                    : [
                        {
                          label: "Access",
                          value: confirmed
                            ? DEVICE_ACCESS_LEVEL_LABELS[accessLevel]
                            : "Not confirmed",
                        },
                      ]),
                ]}
              />
            )}
            {!confirmed || accessLevel === undefined || accessLevel === "full" ? null : (
              <p className="settings-section-note">{NARROWED_LEVEL_COPY[accessLevel]}</p>
            )}
            <div className="setgroup remote-shell__device-actions">
              <SettingRow
                description="Ends this session; the browser stays paired."
                label="Session"
                scope="host"
                settingId="remote-device-session"
              >
                <OctantButton
                  disabled={!ready}
                  onClick={() =>
                    void runAction(
                      "Sign out",
                      () => remoteSignOut({ bridge: props.bridge }),
                      props.onSignedOut,
                    )
                  }
                  ref={focusReturnRef}
                  type="button"
                  variant="secondary"
                >
                  Sign out
                </OctantButton>
              </SettingRow>
              <SettingRow
                description="Use this if the key may be compromised; the browser stays paired and must reconnect."
                label="Device key"
                scope="host"
                settingId="remote-device-key"
              >
                <OctantButton
                  aria-expanded={confirmingRotate}
                  aria-haspopup="dialog"
                  disabled={!ready}
                  onClick={() => setConfirmingRotate(true)}
                  ref={rotateButtonRef}
                  type="button"
                  variant="secondary"
                >
                  {ROTATE_LABEL}…
                </OctantButton>
                {rotatedAwaitingReconnect &&
                state.kind === "idle" &&
                reconnectOrigin !== undefined ? (
                  <OctantButton
                    onClick={() => {
                      setRotatedAwaitingReconnect(false);
                      props.bridge.resume(reconnectOrigin);
                    }}
                    type="button"
                    variant="default"
                  >
                    Reconnect with new key
                  </OctantButton>
                ) : null}
              </SettingRow>
              <SettingRow
                description="This browser loses access at once and needs a new pairing link."
                label="Pairing"
                scope="host"
                settingId="remote-device-pairing"
              >
                <OctantButton
                  disabled={!ready}
                  onClick={() => setConfirmingRevoke(true)}
                  ref={revokeButtonRef}
                  type="button"
                  variant="destructive"
                >
                  Revoke this device…
                </OctantButton>
              </SettingRow>
            </div>
          </SettingsSection>
        </div>
      </SettingsPageScope.Provider>
      <OctantDialogPresence>
        {confirmingRotate && ready ? (
          <OctantConfirmDialog
            confirmLabel="Rotate key"
            destructive
            onCancel={() => setConfirmingRotate(false)}
            onConfirm={() => {
              setConfirmingRotate(false);
              void runAction(
                ROTATE_LABEL,
                () => remoteRotateDeviceKey({ bridge: props.bridge }),
                (warning) => {
                  setMetadata(undefined);
                  setRotatedAwaitingReconnect(warning === undefined);
                },
                ROTATE_SUCCESS,
                rotateButtonRef,
              );
            }}
            restoreFocus={rotateButtonRef}
            title="Rotate this browser's device key?"
          >
            The current key stops working immediately and cannot be restored. Use this if the
            current key may be compromised. Only this browser is affected. It stays paired, but this
            session ends and you must reconnect.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {confirmingRevoke && ready ? (
          <OctantConfirmDialog
            confirmLabel="Revoke device"
            destructive
            onCancel={() => setConfirmingRevoke(false)}
            onConfirm={() => {
              setConfirmingRevoke(false);
              void runAction(
                "Revoke this device",
                () => remoteRevokeSelf({ bridge: props.bridge }),
                props.onRevoked,
                undefined,
                revokeButtonRef,
              );
            }}
            restoreFocus={revokeButtonRef}
            title="Revoke this device?"
          >
            This browser will lose access to this computer immediately and will need a new pairing
            link to reconnect.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
      {status === "" ? null : (
        <OctantAlert tone={statusAssertive ? "warning" : "success"}>{status}</OctantAlert>
      )}
    </div>
  );
}

/**
 * Revoke and rotate both report a non-fatal local-storage problem as `warning`
 * on an otherwise successful result, so one reader serves both.
 */
function warningFrom(result: unknown): string | undefined {
  if (
    typeof result === "object" &&
    result !== null &&
    "warning" in result &&
    typeof result.warning === "string"
  ) {
    return result.warning;
  }
  return undefined;
}

import { useEffect, useState } from "react";
import { View } from "react-native";
import {
  clearMobilePushToken,
  fetchRemoteOwnDeviceMetadata,
  isRemoteDeviceSelfServiceFailure,
  remoteRevokeSelf,
  remoteRotateDeviceKey,
  remoteSignOut,
  type MobileRemoteTransport,
  type RemoteRotateDeviceKeyResult,
  type RemoteSessionBridge,
} from "@octant/client-runtime";
import type { RemoteOwnDeviceMetadataV1 } from "@octant/contracts";
import { DEVICE_ACCESS_LEVEL_LABELS } from "@octant/contracts/remote-access";
import { messageTime } from "../ui/turnTime";
import {
  assertBiometricConfirmed,
  requireBiometricConfirmation,
  type BiometricAuthenticator,
} from "../security/BiometricGate";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { useTheme } from "../../design-system";
import { t, tShared } from "../language/translate";

export interface DeviceRevokePanelProps {
  readonly computer?: string;
  readonly bridge: RemoteSessionBridge;
  readonly authenticator: BiometricAuthenticator;
  /** When present, best-effort clear of this host’s push token before revoke. */
  readonly transport?: MobileRemoteTransport | undefined;
  readonly onRotated?: ((result: RemoteRotateDeviceKeyResult) => Promise<void> | void) | undefined;
  readonly onSignedOut?: (() => Promise<void> | void) | undefined;
  readonly onRevoked?: () => void;
}

export function DeviceRevokePanel(props: DeviceRevokePanelProps) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | undefined>();
  const [ownDevice, setOwnDevice] = useState<RemoteOwnDeviceMetadataV1 | undefined>();

  useEffect(() => {
    let active = true;
    setOwnDevice(undefined);
    void fetchRemoteOwnDeviceMetadata({ bridge: props.bridge })
      .then((metadata) => {
        if (active) setOwnDevice(metadata);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [props.bridge]);

  const rotateKey = async () => {
    setBusy(true);
    setMessage(undefined);
    try {
      const biometric = await requireBiometricConfirmation({
        authenticator: props.authenticator,
        reason: "approve",
      });
      assertBiometricConfirmed(biometric, t("Rotate device key"));
      const result = await remoteRotateDeviceKey({ bridge: props.bridge });
      await props.onRotated?.(result);
      setMessage(
        result.warning ??
          t`Device key rotated to generation ${String(result.credentialGeneration)}. Reconnecting…`,
      );
    } catch (cause) {
      setMessage(
        isRemoteDeviceSelfServiceFailure(cause)
          ? cause.message
          : cause instanceof Error
            ? cause.message
            : t("Key rotation failed."),
      );
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    setBusy(true);
    setMessage(undefined);
    try {
      await remoteSignOut({ bridge: props.bridge });
      setMessage(t("Signed out of the current session. This device remains paired."));
      await props.onSignedOut?.();
    } catch (cause) {
      setMessage(
        isRemoteDeviceSelfServiceFailure(cause)
          ? cause.message
          : cause instanceof Error
            ? cause.message
            : t("Sign-out failed."),
      );
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    setBusy(true);
    setMessage(undefined);
    try {
      const biometric = await requireBiometricConfirmation({
        authenticator: props.authenticator,
        reason: "revoke",
      });
      assertBiometricConfirmed(biometric, t("Revoke"));
      if (props.transport !== undefined) {
        try {
          await clearMobilePushToken(props.transport);
        } catch {
          // Best-effort: revoke must still proceed if push clear fails.
        }
      }
      const result = await remoteRevokeSelf({ bridge: props.bridge });
      setMessage(
        result.localCredentialRemoved
          ? t("This phone was revoked on the host. Re-pair to reconnect.")
          : (result.warning ?? t("Host revoked this device. Local cleanup needs attention.")),
      );
      props.onRevoked?.();
    } catch (cause) {
      setMessage(
        isRemoteDeviceSelfServiceFailure(cause)
          ? cause.message
          : cause instanceof Error
            ? cause.message
            : t("Revoke failed."),
      );
    } finally {
      setBusy(false);
    }
  };

  const state = ownDevice?.state;
  const access =
    state === "expired"
      ? t("Pairing expired")
      : state === "revoked"
        ? t("Access revoked")
        : ownDevice?.accessLevel === undefined
          ? t("Access level unavailable")
          : tShared(DEVICE_ACCESS_LEVEL_LABELS[ownDevice.accessLevel]);
  return (
    <View testID="mobile-device-revoke">
      <ListSection
        footer={t(
          "A new key replaces the one this phone signs in with. Signing out ends this session, and the phone can connect again.",
        )}
      >
        {ownDevice === undefined ? null : (
          <ListRow
            detail={[
              props.computer,
              access,
              state === "active"
                ? t`Pairing expires ${messageTime(ownDevice.expiresAt, new Date())}`
                : undefined,
              t`key gen ${String(ownDevice.credentialGeneration)} · ${String(ownDevice.deviceId).slice(0, 12)}`,
            ]
              .filter(Boolean)
              .join(" · ")}
            detailLines={4}
            label={ownDevice.deviceLabel}
            testID="mobile-device-self-metadata"
          />
        )}
        <ListRow
          accessory="none"
          disabled={busy}
          label={t("Rotate device key")}
          onPress={() => void rotateKey()}
          testID="mobile-device-rotate-key"
        />
        <ListRow
          accessory="none"
          disabled={busy}
          label={t("Sign out session")}
          last={message === undefined}
          onPress={() => void signOut()}
          testID="mobile-device-sign-out"
        />
        {message === undefined ? null : <ListNote last text={tShared(message)} />}
      </ListSection>
      <ListSection
        footer={t("The computer forgets this phone. To use it here again, pair it again.")}
      >
        <ListRow
          accessory="none"
          disabled={busy}
          label={t("Revoke with biometrics")}
          labelTone={colors.danger}
          last
          onPress={() => void revoke()}
          testID="mobile-device-revoke-confirm"
        />
      </ListSection>
    </View>
  );
}

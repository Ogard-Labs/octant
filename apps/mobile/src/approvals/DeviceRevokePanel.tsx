import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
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
import {
  assertBiometricConfirmed,
  requireBiometricConfirmation,
  type BiometricAuthenticator,
} from "../security/BiometricGate";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { radii, useTheme } from "../../design-system";

export interface DeviceRevokePanelProps {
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
      assertBiometricConfirmed(biometric, "Rotate device key");
      const result = await remoteRotateDeviceKey({ bridge: props.bridge });
      await props.onRotated?.(result);
      setMessage(
        result.warning ??
          `Device key rotated to generation ${String(result.credentialGeneration)}. Reconnecting…`,
      );
    } catch (cause) {
      setMessage(
        isRemoteDeviceSelfServiceFailure(cause)
          ? cause.message
          : cause instanceof Error
            ? cause.message
            : "Key rotation failed.",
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
      setMessage("Signed out of the current session. This device remains paired.");
      await props.onSignedOut?.();
    } catch (cause) {
      setMessage(
        isRemoteDeviceSelfServiceFailure(cause)
          ? cause.message
          : cause instanceof Error
            ? cause.message
            : "Sign-out failed.",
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
      assertBiometricConfirmed(biometric, "Revoke");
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
          ? "This phone was revoked on the host. Re-pair to reconnect."
          : (result.warning ?? "Host revoked this device. Local cleanup needs attention."),
      );
      props.onRevoked?.();
    } catch (cause) {
      setMessage(
        isRemoteDeviceSelfServiceFailure(cause)
          ? cause.message
          : cause instanceof Error
            ? cause.message
            : "Revoke failed.",
      );
    } finally {
      setBusy(false);
    }
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        panel: {
          marginTop: mobileSpacing.lg,
          gap: mobileSpacing.sm,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.border,
          paddingTop: mobileSpacing.md,
        },
        title: {
          ...mobileTypography.title,
          color: colors.textStrong,
        },
        help: {
          ...mobileTypography.body,
          color: colors.textSecondary,
        },
        meta: {
          ...mobileTypography.caption,
          color: colors.textSecondary,
        },
        secondaryButton: {
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          paddingVertical: mobileSpacing.sm,
          borderRadius: radii.sm,
          alignItems: "center",
        },
        secondaryLabel: {
          ...mobileTypography.body,
          color: colors.textPrimary,
          fontWeight: "500",
        },
        button: {
          backgroundColor: colors.danger,
          paddingVertical: mobileSpacing.md,
          borderRadius: radii.sm,
          alignItems: "center",
        },
        buttonDisabled: {
          opacity: 0.45,
        },
        buttonLabel: {
          ...mobileTypography.body,
          color: colors.statusForeground,
          fontWeight: "500",
        },
        message: {
          ...mobileTypography.body,
          color: colors.textPrimary,
        },
      }),
    [colors],
  );

  return (
    <View style={styles.panel} testID="mobile-device-revoke">
      <Text style={styles.title}>This device</Text>
      {ownDevice === undefined ? null : (
        <Text style={styles.meta} testID="mobile-device-self-metadata">
          {ownDevice.deviceLabel} · key gen {String(ownDevice.credentialGeneration)} ·{" "}
          {String(ownDevice.deviceId).slice(0, 12)}
        </Text>
      )}
      <Text style={styles.help}>
        Rotate this phone’s key if you want a fresh credential, sign out to end the active session,
        or revoke to remove this phone’s registration.
      </Text>
      <Pressable
        disabled={busy}
        onPress={() => void rotateKey()}
        style={[styles.secondaryButton, busy ? styles.buttonDisabled : null]}
        testID="mobile-device-rotate-key"
      >
        <Text style={styles.secondaryLabel}>Rotate device key</Text>
      </Pressable>
      <Pressable
        disabled={busy}
        onPress={() => void signOut()}
        style={[styles.secondaryButton, busy ? styles.buttonDisabled : null]}
        testID="mobile-device-sign-out"
      >
        <Text style={styles.secondaryLabel}>Sign out session</Text>
      </Pressable>
      <Pressable
        disabled={busy}
        onPress={() => void revoke()}
        style={[styles.button, busy ? styles.buttonDisabled : null]}
        testID="mobile-device-revoke-confirm"
      >
        {busy ? (
          <ActivityIndicator color={colors.statusForeground} />
        ) : (
          <Text style={styles.buttonLabel}>Revoke with biometrics</Text>
        )}
      </Pressable>
      {message !== undefined ? <Text style={styles.message}>{message}</Text> : null}
    </View>
  );
}

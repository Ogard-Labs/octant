import type { MobileRemoteTransport } from "@octant/client-runtime";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, AppState, Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { useTheme } from "../../design-system/theme";
import { fonts } from "../../design-system/tokens";
import { mobileRadii, mobileSpacing, mobileTypography } from "../theme/tokens";
import {
  dismissMobileNewDeviceAlert,
  readNewDevicesAcross,
  revokeMobilePairedDevice,
  type NewDeviceRow,
  type NewDevicesReading,
} from "./newDevices";
import { t, tShared } from "../language/translate";

const NEW_DEVICES_POLL_MS = 15_000;

export interface NewDevicesPanelProps {
  readonly hostIds: ReadonlyArray<string>;
  /** Changes each time a new-device notification opens this screen, so the list is read again. */
  readonly refreshKey: number;
  readonly transports: ReadonlyArray<MobileRemoteTransport>;
  readonly computerName: (hostId: string) => string;
}

/**
 * Every paired computer's new devices, which a new-device notification opens.
 * A phone paired at Full by the host's person can remove a directly paired
 * device or dismiss its alert here; restricted and hub-introduced sessions
 * stay read-only.
 */
export function NewDevicesPanel(props: NewDevicesPanelProps) {
  const { colors } = useTheme();
  const { hostIds, refreshKey, transports, computerName } = props;
  const [reading, setReading] = useState<NewDevicesReading>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{
    readonly tone: "info" | "problem";
    readonly message: string;
  }>();

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setBusy(true);
      try {
        const next = await readNewDevicesAcross({
          hostIds,
          transports,
          computerName,
          ...(signal === undefined ? {} : { signal }),
        });
        if (signal?.aborted !== true) setReading(next);
      } finally {
        if (signal?.aborted !== true) setBusy(false);
      }
    },
    [hostIds, transports, computerName],
  );

  useEffect(() => {
    let disposed = false;
    let controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const isActive = () =>
      AppState?.currentState === undefined || AppState.currentState === "active";
    const tick = async () => {
      if (disposed || !isActive()) return;
      clearTimeout(timer);
      timer = undefined;
      controller.abort();
      controller = new AbortController();
      await load(controller.signal);
      if (!disposed && isActive()) {
        timer = setTimeout(() => void tick(), NEW_DEVICES_POLL_MS);
      }
    };
    void tick();
    const subscription =
      typeof AppState?.addEventListener === "function"
        ? AppState.addEventListener("change", (next) => {
            clearTimeout(timer);
            timer = undefined;
            if (next === "active") void tick();
            else controller.abort();
          })
        : undefined;
    return () => {
      disposed = true;
      clearTimeout(timer);
      controller.abort();
      subscription?.remove();
    };
  }, [load, refreshKey]);

  const removeDevice = useCallback(
    async (row: NewDeviceRow) => {
      if (!row.removesHere || row.deviceId === undefined) return;
      const transport = transports.find((candidate) => candidate.hostId === row.hostId);
      if (transport === undefined) {
        setNotice({ tone: "problem", message: t("That computer is not reachable right now.") });
        return;
      }
      setBusy(true);
      setNotice(undefined);
      try {
        const result = await revokeMobilePairedDevice({ transport, deviceId: row.deviceId });
        if (result.status === "ok") {
          setNotice({ tone: "info", message: t`Removed from ${row.computer}.` });
          await load();
        } else {
          setNotice({ tone: "problem", message: result.message });
        }
      } finally {
        setBusy(false);
      }
    },
    [load, transports],
  );

  const dismissAlert = useCallback(
    async (row: NewDeviceRow) => {
      if (!row.removesHere) return;
      const transport = transports.find((candidate) => candidate.hostId === row.hostId);
      if (transport === undefined) {
        setNotice({ tone: "problem", message: t("That computer is not reachable right now.") });
        return;
      }
      setBusy(true);
      setNotice(undefined);
      try {
        const result = await dismissMobileNewDeviceAlert({ transport, alertId: row.alertId });
        if (result.status === "ok") {
          setNotice({ tone: "info", message: t("Dismissed.") });
          await load();
        } else {
          setNotice({ tone: "problem", message: result.message });
        }
      } finally {
        setBusy(false);
      }
    },
    [load, transports],
  );

  const styles = useMemo(
    () =>
      StyleSheet.create({
        panel: { gap: mobileSpacing.sm, marginTop: mobileSpacing.lg },
        title: {
          color: colors.textStrong,
          fontSize: mobileTypography.title.fontSize,
          fontWeight: mobileTypography.title.fontWeight,
        },
        help: { color: colors.textSecondary, fontSize: mobileTypography.caption.fontSize },
        problem: { color: colors.danger, fontSize: mobileTypography.caption.fontSize },
        box: {
          gap: mobileSpacing.sm,
          padding: mobileSpacing.md,
          backgroundColor: colors.surface,
          borderRadius: mobileRadii.md,
        },
        boxTitle: { color: colors.textPrimary, fontWeight: "500" },
        body: { color: colors.textSecondary },
        mono: {
          color: colors.textSecondary,
          fontFamily: fonts.mono,
          fontSize: mobileTypography.micro.fontSize,
        },
        actions: { flexDirection: "row", gap: mobileSpacing.sm, flexWrap: "wrap" },
        button: {
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.accent,
          paddingVertical: mobileSpacing.sm,
          paddingHorizontal: mobileSpacing.md,
          alignItems: "center",
          borderRadius: mobileRadii.pill,
        },
        removeButton: {
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.danger,
          paddingVertical: mobileSpacing.sm,
          paddingHorizontal: mobileSpacing.md,
          alignItems: "center",
          borderRadius: mobileRadii.pill,
        },
        buttonLabel: { color: colors.accent, fontWeight: "500" },
        removeLabel: { color: colors.danger, fontWeight: "500" },
      }),
    [colors],
  );

  // Shown for a new device, or for what just became of one. A computer that did
  // not answer already says so in its own row under Computers.
  if (hostIds.length === 0) return null;
  if ((reading === undefined || reading.rows.length === 0) && notice === undefined) return null;

  const canRemoveAny = reading?.rows.some((row) => row.removesHere) === true;

  return (
    <View style={styles.panel} testID="mobile-new-devices">
      <Text style={styles.title}>{t("New devices")}</Text>
      <Text style={styles.help}>
        {canRemoveAny
          ? t("If you did not add a device, remove it here or from a window on that computer.")
          : t(
              "If you did not add a device, remove it from a window on that computer or an owner device.",
            )}
      </Text>
      {busy ? <ActivityIndicator color={colors.accent} /> : null}
      {notice === undefined ? null : (
        <Text style={notice.tone === "problem" ? styles.problem : styles.help}>
          {tShared(notice.message)}
        </Text>
      )}
      {reading?.unanswered.length ? (
        <Text style={styles.help}>{t`No answer from ${reading.unanswered.join(", ")}.`}</Text>
      ) : null}
      {reading?.rows.map((row) => (
        <View key={row.key} style={styles.box} testID="mobile-new-device">
          <Text style={styles.boxTitle}>{row.title}</Text>
          {row.detail.length === 0 ? null : <Text style={styles.body}>{tShared(row.detail)}</Text>}
          <Text style={styles.help}>
            {row.kind === "paired-device"
              ? t("This alert doesn’t include access level or expiry.")
              : t("This alert doesn’t include an expiry.")}
          </Text>
          <Text style={styles.mono} selectable>
            {row.fingerprint}
          </Text>
          {row.removesHere && row.deviceId !== undefined ? (
            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void removeDevice(row)}
                style={styles.removeButton}
                testID={`mobile-new-device-remove-${row.deviceId}`}
              >
                <Text style={styles.removeLabel}>{t("Remove")}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void dismissAlert(row)}
                style={styles.button}
                testID={`mobile-new-device-dismiss-${row.alertId}`}
              >
                <Text style={styles.buttonLabel}>{t("Dismiss")}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ))}
    </View>
  );
}

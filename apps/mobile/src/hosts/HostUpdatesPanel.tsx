import { HOST_UPDATE_POLICY_MODES, type HostUpdatePolicyMode } from "@octant/contracts/host-update";
import { channelNameForRing } from "@octant/domain";
import { useEffect, useMemo } from "react";
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View } from "react-native";
import { useTheme } from "../../design-system";
import { mobileRadii, mobileSpacing, mobileTypography } from "../theme/tokens";
import { Text } from "../ui/Text";
import { useHostUpdates, type HostUpdateConnection } from "./useHostUpdates";

const MODE_LABELS: Readonly<Record<HostUpdatePolicyMode, string>> = {
  manual: "Manual",
  notify: "Notify",
  download: "Download",
  "install-when-idle": "When idle",
  scheduled: "Scheduled",
  pinned: "Pinned",
};

export interface HostUpdatesPanelProps extends HostUpdateConnection {
  readonly hostLabel: string;
}

export function HostUpdatesPanel(props: HostUpdatesPanelProps) {
  const { hostId, hostLabel } = props;
  const { colors } = useTheme();
  const {
    snapshot,
    message,
    error,
    target: availableVersion,
    check,
    apply,
    setMode,
    retry,
    retryStart,
  } = useHostUpdates(props);
  const checkDisabled = check === undefined;
  const updateDisabled = apply === undefined;
  const updateLabel = retryStart
    ? `Retry update to ${availableVersion}`
    : `Update to ${availableVersion}`;
  const announcement = error ?? message;
  useEffect(() => {
    if (
      Platform.OS === "ios" &&
      announcement &&
      announcement !== "Checking update status…" &&
      announcement !== "Confirming access…"
    ) {
      AccessibilityInfo.announceForAccessibility(`${hostLabel}. ${announcement}`);
    }
  }, [announcement, hostLabel]);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        card: {
          backgroundColor: colors.surface,
          borderRadius: mobileRadii.md,
          padding: mobileSpacing.md,
          gap: mobileSpacing.sm,
        },
        title: {
          ...mobileTypography.title,
          color: colors.textStrong,
        },
        meta: {
          ...mobileTypography.body,
          color: colors.textSecondary,
        },
        error: {
          ...mobileTypography.body,
          color: colors.danger,
        },
        row: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: mobileSpacing.xs,
        },
        button: {
          minHeight: 44,
          maxWidth: "100%",
          justifyContent: "center",
          paddingHorizontal: mobileSpacing.md,
          paddingVertical: mobileSpacing.sm,
          borderRadius: mobileRadii.sm,
          backgroundColor: colors.surfaceElevated ?? colors.background,
        },
        buttonDisabled: {
          opacity: 0.5,
        },
        buttonPrimary: {
          backgroundColor: colors.accent,
        },
        buttonText: {
          ...mobileTypography.body,
          color: colors.textPrimary,
          flexShrink: 1,
        },
        buttonPrimaryText: {
          color: colors.accentForeground,
        },
      }),
    [colors],
  );

  return (
    <View style={styles.card} testID={`mobile-host-updates-${hostId}`}>
      <Text
        accessibilityRole="header"
        accessibilityLabel={`Updates for ${hostLabel}`}
        style={styles.title}
      >
        Updates
      </Text>
      {message === undefined ? null : (
        <Text accessibilityLiveRegion="polite" style={styles.meta}>
          {message}
        </Text>
      )}
      {error === undefined ? null : (
        <Text accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {retry ? (
        <Pressable
          accessibilityLabel={`Retry status for ${hostLabel}`}
          accessibilityRole="button"
          onPress={retry}
          style={styles.button}
          testID={`mobile-host-updates-retry-${hostId}`}
        >
          <Text style={styles.buttonText}>Retry status</Text>
        </Pressable>
      ) : null}
      {snapshot !== undefined ? (
        <>
          <Text style={styles.meta}>
            Octant {snapshot.runningVersion} · {channelNameForRing(snapshot.policy.ring)} ·{" "}
            {snapshot.capabilities.owner}
            {snapshot.workInFlightCount > 0 ? ` · ${snapshot.workInFlightCount} active` : " · idle"}
          </Text>
          {snapshot.pendingApprovalCount > 0 ? (
            <Text style={styles.meta}>Pending approvals: {snapshot.pendingApprovalCount}</Text>
          ) : null}
          {snapshot.serviceState === undefined ? null : (
            <Text style={styles.meta}>Service: {snapshot.serviceState}</Text>
          )}
          {snapshot.bootReady === undefined ? null : (
            <Text style={styles.meta}>
              {snapshot.bootReady ? "Starts at boot" : "Start at boot not confirmed"}
            </Text>
          )}
          {snapshot.lastCheckAt === undefined ? null : (
            <Text style={styles.meta}>
              Last check: {new Date(snapshot.lastCheckAt).toLocaleString()}
            </Text>
          )}
          {apply && availableVersion ? (
            <Text style={styles.meta}>
              {retryStart
                ? "The original request is unconfirmed. Retry uses the same request. "
                : ""}
              {hostLabel} will wait up to 10 minutes for active work before restarting. Unfinished
              work may be interrupted.
            </Text>
          ) : null}
          <View style={styles.row}>
            <Pressable
              accessibilityLabel={`Check for updates on ${hostLabel}`}
              accessibilityRole="button"
              accessibilityState={{ disabled: checkDisabled }}
              disabled={checkDisabled}
              onPress={check}
              style={[styles.button, checkDisabled ? styles.buttonDisabled : null]}
              testID={`mobile-host-updates-check-${hostId}`}
            >
              <Text style={styles.buttonText}>Check for updates</Text>
            </Pressable>
            {availableVersion !== undefined && availableVersion !== snapshot.runningVersion ? (
              <Pressable
                accessibilityLabel={`${updateLabel} on ${hostLabel}`}
                accessibilityRole="button"
                accessibilityState={{ disabled: updateDisabled }}
                disabled={updateDisabled}
                onPress={apply}
                style={[
                  styles.button,
                  styles.buttonPrimary,
                  updateDisabled ? styles.buttonDisabled : null,
                ]}
                testID={`mobile-host-updates-apply-${hostId}`}
              >
                <Text style={[styles.buttonText, styles.buttonPrimaryText]}>{updateLabel}</Text>
              </Pressable>
            ) : null}
          </View>
          <Text style={styles.meta}>Automatic updates · {MODE_LABELS[snapshot.policy.mode]}</Text>
          {snapshot.capabilities.canChangePolicy &&
          (!snapshot.capabilities.canSchedule || !snapshot.policy.maintenanceWindow) ? (
            <Text style={styles.meta}>
              {snapshot.capabilities.canSchedule
                ? "Set a maintenance window on the computer to use Scheduled."
                : "Scheduling is unavailable on this computer."}
            </Text>
          ) : null}
          <View style={styles.row}>
            {HOST_UPDATE_POLICY_MODES.map((mode) => {
              const active = snapshot.policy.mode === mode;
              const disabled =
                active ||
                !setMode ||
                (mode === "scheduled" &&
                  (!snapshot.capabilities.canSchedule || !snapshot.policy.maintenanceWindow));
              return (
                <Pressable
                  accessibilityLabel={`Automatic updates ${MODE_LABELS[mode]}`}
                  accessibilityRole="button"
                  accessibilityState={{ disabled, selected: active }}
                  disabled={disabled}
                  key={mode}
                  onPress={disabled ? undefined : () => setMode(mode)}
                  style={[
                    styles.button,
                    active ? styles.buttonPrimary : null,
                    disabled ? styles.buttonDisabled : null,
                  ]}
                  testID={`mobile-host-updates-mode-${mode}`}
                >
                  <Text style={[styles.buttonText, active ? styles.buttonPrimaryText : null]}>
                    {MODE_LABELS[mode]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {snapshot.history.length > 0 ? (
            <>
              <Text accessibilityRole="header" style={styles.meta}>
                Recent updates
              </Text>
              {snapshot.history.slice(0, 3).map((entry) => (
                <Text
                  key={`${entry.requestId}-${entry.recordedAt}-${entry.step}`}
                  style={styles.meta}
                >
                  {entry.fromVersion} → {entry.toVersion} · {entry.step.replaceAll("-", " ")} ·{" "}
                  {entry.outcome.replaceAll("-", " ")}
                  {entry.storeRestored ? " · data restored" : ""}
                </Text>
              ))}
            </>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

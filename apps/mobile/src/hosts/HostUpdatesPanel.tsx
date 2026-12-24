import { HOST_UPDATE_POLICY_MODES, type HostUpdatePolicyMode } from "@octant/contracts/host-update";
import { channelNameForRing } from "@octant/domain";
import { useMemo } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { useTheme } from "../../design-system";
import { mobileRadii, mobileSpacing, mobileTypography } from "../theme/tokens";
import { Text } from "../ui/Text";
import { useUpdateAnnouncement, useHostUpdates, type HostUpdateConnection } from "./useHostUpdates";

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
    setChannel,
    retry,
    retryStart,
    stopTracking,
  } = useHostUpdates(props);
  const checkDisabled = check === undefined;
  const updateDisabled = apply === undefined;
  const updateLabel = retryStart
    ? `Retry update to ${availableVersion}`
    : `Update to ${availableVersion}`;
  useUpdateAnnouncement(hostLabel, error ?? message);
  // Android reads the live region itself. iOS queues the named announcement above.
  const liveLabel = (text: string) =>
    Platform.OS === "android" ? `${hostLabel}. ${text}` : undefined;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        card: {
          backgroundColor: colors.surface,
          borderRadius: mobileRadii.md,
          padding: mobileSpacing.md,
          gap: mobileSpacing.sm,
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

  function choice(group: string, key: string, label: string, active: boolean, select?: () => void) {
    const disabled = active || !select;
    return (
      <Pressable
        accessibilityLabel={`${group} ${label}`}
        accessibilityRole="button"
        accessibilityState={{ disabled, selected: active }}
        disabled={disabled}
        key={key}
        onPress={disabled ? undefined : select}
        style={[
          styles.button,
          active ? styles.buttonPrimary : null,
          disabled && !active ? styles.buttonDisabled : null,
        ]}
        testID={`mobile-host-updates-${key}`}
      >
        <Text style={[styles.buttonText, active ? styles.buttonPrimaryText : null]}>{label}</Text>
      </Pressable>
    );
  }

  return (
    <View
      accessibilityLabel={`Updates for ${hostLabel}`}
      style={styles.card}
      testID={`mobile-host-updates-${hostId}`}
    >
      {message === undefined ? null : (
        <Text
          accessibilityLabel={liveLabel(message)}
          accessibilityLiveRegion="polite"
          style={styles.meta}
        >
          {message}
        </Text>
      )}
      {error === undefined ? null : (
        <Text
          accessibilityLabel={liveLabel(error)}
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          style={styles.error}
        >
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
      {stopTracking ? (
        <>
          <Text style={styles.meta}>
            Stopping tracking only clears this phone’s reminder. It does not cancel or restart the
            update.
          </Text>
          <Pressable
            accessibilityLabel={`Stop tracking the update on ${hostLabel}`}
            accessibilityRole="button"
            style={styles.button}
            onPress={stopTracking}
            testID={`mobile-host-updates-stop-${hostId}`}
          >
            <Text style={styles.buttonText}>Stop tracking</Text>
          </Pressable>
        </>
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
              const canChoose =
                mode !== "scheduled" ||
                (snapshot.capabilities.canSchedule && snapshot.policy.maintenanceWindow);
              return choice(
                "Automatic updates",
                "mode-" + mode,
                MODE_LABELS[mode],
                snapshot.policy.mode === mode,
                canChoose && setMode ? () => setMode(mode) : undefined,
              );
            })}
          </View>
          {snapshot.capabilities.canChangePolicy &&
          snapshot.capabilities.supportedChannels.length > 1 ? (
            <>
              <Text style={styles.meta}>Update channel</Text>
              <View style={styles.row}>
                {snapshot.capabilities.supportedChannels.map((ring) => {
                  const label = channelNameForRing(ring);
                  return choice(
                    "Update channel",
                    "channel-" + label,
                    label,
                    snapshot.policy.ring === ring,
                    setChannel ? () => setChannel(ring) : undefined,
                  );
                })}
              </View>
            </>
          ) : null}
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

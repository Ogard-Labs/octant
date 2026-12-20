import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Switch, View } from "react-native";
import { Text } from "../ui/Text";
import {
  clearMobileLiveStatusToken,
  MobileInboxFailure,
  readMobilePushStatus,
  sendMobilePushTest,
  describePushTestResult,
  registerMobileLiveStatusToken,
  type MobilePushStatusResult,
  type MobilePushTestResult,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  followsLiveStatus,
  hostSendsLiveStatus,
  mobileLiveStatusPreferences,
  type HostLiveStatusPreference,
  type LiveStatusPreferencesStore,
} from "./liveStatusPreferences";
import { liveStatusStarts } from "./liveStatusStarts";
import type {
  MobileNotificationPermissionPort,
  NotificationPermissionStatus,
  PushUnavailableReason,
} from "./notificationPermissionPort";
import {
  enablePhoneNotifications,
  forgetPhoneNotificationsForHost,
  formatEnableRefusal,
  type EnablePhoneNotificationsRefusalReason,
} from "./enablePhoneNotifications";
import type { PushRegistrationBook } from "./pushRegistrationBook";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { radii, useTheme } from "../../design-system";

export interface PushNotificationsPanelProps {
  readonly transport: MobileRemoteTransport | undefined;
  readonly permission: MobileNotificationPermissionPort;
  /** The computer's display name for version-skew and status messages. */
  readonly hostLabel: string;
  /** Which computers this phone registered with, and under which token. */
  readonly book: PushRegistrationBook;
  /** Optional per-computer live-status and thread-name preference store. */
  readonly liveStatusPreferences?: LiveStatusPreferencesStore | undefined;
  /** The device id the computer knows this phone by, read from the pairing. */
  readonly resolveDeviceId: () => Promise<string | undefined>;
  readonly decisionsOnly?: boolean;
  readonly onRegistrationChange?: (() => void) | undefined;
  /** The computer page rechecks delivery on focus and on Refresh. */
  readonly healthRefreshKey?: string;
}

/** Each reason names what happened and the one thing the person can do about it. */
function unavailableCopy(reason: PushUnavailableReason | undefined): string {
  switch (reason) {
    case "built-without-push":
      return "This build was made without notifications. Install the current TestFlight build.";
    case "simulator":
      return "The Simulator cannot receive notifications. Use Octant on a phone.";
    case "no-firebase":
      return "This build was made without a Firebase project, so it cannot receive notifications. Install the current internal Android build.";
    default:
      return "Push notifications are unavailable in this build. Open Octant to check for updates from your paired hosts.";
  }
}

function hostDeliveryBlock(
  status: MobilePushStatusResult | undefined,
  platform: MobileNotificationPermissionPort["platform"],
): EnablePhoneNotificationsRefusalReason | undefined {
  if (status === undefined) return undefined;
  if (status.status === "rejected") return "host-rejected";
  if (status.status === "unavailable") return "host-unreachable";
  if (status.status === "update-host") return "update-host";
  if (status.push.status === "unavailable")
    return status.push.reason === "no-credentials" ? "host-no-credentials" : "host-push-off";
  if (status.push.platforms?.[platform] === false)
    return platform === "ios" ? "host-missing-ios-credential" : "host-missing-android-credential";
  return undefined;
}

export function PushNotificationsPanel(props: PushNotificationsPanelProps) {
  const { colors } = useTheme();
  const onComputerPage = props.healthRefreshKey !== undefined;
  const [expanded, setExpanded] = useState(false);
  const showSettings = !onComputerPage || expanded;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | undefined>();
  // Bumped to read the registration book again when no message changes with it.
  const [bookReads, setBookReads] = useState(0);
  const [hostStatus, setHostStatus] = useState<MobilePushStatusResult | undefined>();
  const [permission, setPermission] = useState<NotificationPermissionStatus>();
  const [test, setTest] = useState<MobilePushTestResult>();
  const [saved, setSaved] = useState<
    | {
        readonly newDevices: boolean;
        readonly threadTitles: boolean;
        readonly approvalNeeded: boolean;
        readonly waiting: boolean;
        readonly failure: boolean;
        readonly completion: boolean;
      }
    | undefined
  >();
  // A computer can stop this device while the phone still holds its record.
  // Older computers omit viewProfiles altogether, which says nothing about it.
  const removed =
    (hostStatus?.status === "ready" &&
      hostStatus.push.status === "available" &&
      hostStatus.push.viewProfiles === null) ||
    (test?.status === "sent" && test.result.outcome === "destination-gone");
  const registered = removed ? undefined : saved;
  const livePrefsStore = props.liveStatusPreferences ?? mobileLiveStatusPreferences();
  const [livePrefs, setLivePrefs] = useState<HostLiveStatusPreference>({
    hostId: props.transport?.hostId ?? "",
    threadTitles: false,
  });
  const hostId = props.transport?.hostId;
  // With no choice made, live status is on where this computer can send to
  // this phone and the phone may show it; the switch shows what is in effect.
  // Android shows its ongoing notification only with notifications allowed.
  const liveStatusOn =
    followsLiveStatus(
      livePrefs,
      props.permission.available &&
        (props.permission.platform === "ios" || permission === "granted") &&
        hostStatus !== undefined &&
        hostSendsLiveStatus(hostStatus, props.permission.platform) === true,
    ) === true;
  const [liveStatusStart, setLiveStatusStart] = useState(() =>
    hostId === undefined ? undefined : liveStatusStarts.get(hostId),
  );
  useEffect(() => {
    const read = () =>
      setLiveStatusStart(hostId === undefined ? undefined : liveStatusStarts.get(hostId));
    read();
    return liveStatusStarts.subscribe(read);
  }, [hostId]);

  useEffect(() => {
    let live = true;
    void props.book.list().then(async (records) => {
      const record = records.find((entry) => entry.hostId === hostId);
      const deviceId = record && (await props.resolveDeviceId().catch(() => undefined));
      if (!live) return;
      setSaved(
        record === undefined || record.deviceId !== deviceId || record.forgetPending === true
          ? undefined
          : {
              newDevices: record.newDevices !== false,
              threadTitles: record.threadTitles === true,
              approvalNeeded: record.approvalNeeded !== false,
              waiting: record.waiting !== false,
              failure: record.failure !== false,
              completion: record.completion !== false,
            },
      );
    });
    if (hostId !== undefined) {
      void livePrefsStore.get(hostId).then((entry) => {
        if (live) setLivePrefs(entry);
      });
    }
    return () => {
      live = false;
    };
  }, [
    props.book,
    props.transport,
    hostId,
    livePrefsStore,
    message,
    bookReads,
    props.healthRefreshKey,
  ]);

  useEffect(() => {
    const transport = props.transport;
    setHostStatus(undefined);
    setPermission(undefined);
    setTest(undefined);
    if (transport === undefined || !props.permission.available) return;
    let live = true;
    void props.permission.getStatus().then((status) => {
      if (live) setPermission(status);
    });
    void readMobilePushStatus(transport).then(async (status) => {
      if (!live) return;
      setHostStatus(status);
      if (status.status === "update-host") {
        await forgetPhoneNotificationsForHost({
          hostId: transport.hostId,
          permission: props.permission,
          book: props.book,
          transport,
          retryOnReconnect: false,
        }).catch(() => undefined);
        if (live) setSaved(undefined);
      }
    });
    return () => {
      live = false;
    };
  }, [props.transport, props.permission, props.book, props.healthRefreshKey, bookReads]);

  const updateThreadTitles = async (value: boolean) => {
    if (props.transport === undefined) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const updated = await livePrefsStore.set(props.transport.hostId, { threadTitles: value });
      setLivePrefs(updated);
      if (liveStatusOn && props.permission.available && props.permission.platform === "android") {
        const token = await props.permission.getDevicePushToken();
        if (token !== undefined) {
          await registerMobileLiveStatusToken({
            transport: props.transport,
            platform: "android",
            activityToken: token,
            threadTitles: value,
          });
        }
      }
      if (registered !== undefined && props.permission.available) {
        const result = await enablePhoneNotifications({
          transport: props.transport,
          deviceId: await props.resolveDeviceId(),
          permission: props.permission,
          book: props.book,
          threadTitles: value,
          decisionsOnly: props.decisionsOnly,
        });
        if (result.status === "registered") props.onRegistrationChange?.();
        setMessage(
          result.status === "registered"
            ? value
              ? "Lock screen notifications, Live Activity, and widgets will include thread and project names."
              : "Lock screen notifications, Live Activity, and widgets will show only status and computer name."
            : result.status === "cancelled"
              ? "Notifications were turned off for this computer."
              : formatEnableRefusal(result.reason, props.hostLabel),
        );
      } else {
        setMessage(
          value
            ? "Live status and widgets will include thread and project names."
            : "Live status and widgets will show only status and computer name.",
        );
      }
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Could not change the setting.");
    } finally {
      setBusy(false);
    }
  };

  const toggleLiveStatus = async (value: boolean) => {
    if (props.transport === undefined) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const updated = await livePrefsStore.set(props.transport.hostId, { liveStatus: value });
      setLivePrefs(updated);
      if (!value) {
        await props.permission.endLiveStatus?.(props.transport.hostId);
        await clearMobileLiveStatusToken(props.transport).catch(() => undefined);
        setMessage("Live status is off for this computer.");
      } else {
        if (props.permission.platform === "android" && props.permission.available) {
          const token = await props.permission.getDevicePushToken();
          if (token !== undefined) {
            await registerMobileLiveStatusToken({
              transport: props.transport,
              platform: "android",
              activityToken: token,
              threadTitles: updated.threadTitles,
            }).catch(() => undefined);
          }
        }
        setMessage(
          props.permission.platform === "ios"
            ? "Live status is on. A Live Activity will appear while agents work on this computer."
            : "Live status is on. An ongoing notification will show active agents on this computer.",
        );
      }
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Could not change live status.");
    } finally {
      setBusy(false);
    }
  };

  const updatePreference = async (
    patch: {
      readonly newDevices?: boolean;
      readonly threadTitles?: boolean;
      readonly approvalNeeded?: boolean;
      readonly waiting?: boolean;
      readonly failure?: boolean;
      readonly completion?: boolean;
    },
    onText: string,
    offText: string,
    enabledValue: boolean,
  ) => {
    if (props.transport === undefined) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await enablePhoneNotifications({
        transport: props.transport,
        deviceId: await props.resolveDeviceId(),
        permission: props.permission,
        book: props.book,
        decisionsOnly: props.decisionsOnly,
        ...patch,
      });
      if (result.status === "registered") props.onRegistrationChange?.();
      setMessage(
        result.status === "registered"
          ? enabledValue
            ? onText
            : offText
          : result.status === "cancelled"
            ? "Notifications were turned off for this computer."
            : formatEnableRefusal(result.reason, props.hostLabel),
      );
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Could not change the setting.");
    } finally {
      setBusy(false);
    }
  };

  const enable = async () => {
    if (!props.permission.available) return;
    if (props.transport === undefined) {
      setMessage("Connect to a computer before turning on notifications.");
      return;
    }
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await enablePhoneNotifications({
        transport: props.transport,
        deviceId: await props.resolveDeviceId(),
        permission: props.permission,
        book: props.book,
        decisionsOnly: props.decisionsOnly,
      });
      if (result.status === "registered") {
        props.onRegistrationChange?.();
        // Turning notifications off for this computer turned live status off
        // with them. Turning them on gives back only that off, so live status
        // is on again; an off chosen with the switch below stays.
        const current = await livePrefsStore.get(props.transport.hostId);
        if (current.liveStatus === false && current.offWithNotifications === true) {
          setLivePrefs(await livePrefsStore.set(props.transport.hostId, { liveStatus: null }));
        }
        // The panel's own "Notifications are on" line replaces Turn on; a
        // message saying it again read twice on the same screen.
        setBookReads((count) => count + 1);
      } else {
        setMessage(
          result.status === "cancelled"
            ? "Notifications were turned off for this computer."
            : formatEnableRefusal(result.reason, props.hostLabel),
        );
      }
    } catch (cause) {
      setMessage(
        cause instanceof MobileInboxFailure
          ? cause.message
          : cause instanceof Error
            ? cause.message
            : "Could not enable notifications.",
      );
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    if (props.transport === undefined) return;
    setBusy(true);
    setTest(undefined);
    setMessage(undefined);
    try {
      setTest(await sendMobilePushTest(props.transport));
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    if (props.transport === undefined) {
      setMessage("Connect to a computer before clearing notifications.");
      return;
    }
    setBusy(true);
    setTest(undefined);
    setMessage(undefined);
    try {
      const forgotten = await forgetPhoneNotificationsForHost({
        hostId: props.transport.hostId,
        permission: props.permission,
        book: props.book,
        liveStatusPreferences: livePrefsStore,
        liveStatusChoice: "off",
        transport: props.transport,
      });
      props.onRegistrationChange?.();
      setMessage(
        !forgotten.localCleared
          ? "Notifications are off, but this phone could not clear its local notification state. Octant will try again the next time it opens."
          : forgotten.clearedOnComputer
            ? "Notifications are off for this computer."
            : "Notifications are off on this phone. The computer could not be told, so it may still try to send them.",
      );
    } catch (cause) {
      setMessage(
        cause instanceof MobileInboxFailure
          ? cause.message
          : cause instanceof Error
            ? cause.message
            : "Could not clear notifications.",
      );
    } finally {
      setBusy(false);
    }
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        panel: {
          marginTop: onComputerPage ? 0 : mobileSpacing.lg,
          gap: mobileSpacing.sm,
          borderTopWidth: onComputerPage ? 0 : StyleSheet.hairlineWidth,
          borderTopColor: colors.border,
          paddingTop: onComputerPage ? 0 : mobileSpacing.md,
        },
        title: {
          ...mobileTypography.title,
          flex: 1,
          color: colors.textStrong,
        },
        help: {
          ...mobileTypography.body,
          color: colors.textSecondary,
        },
        button: {
          backgroundColor: colors.send,
          paddingVertical: mobileSpacing.md,
          borderRadius: radii.sm,
          alignItems: "center",
        },
        buttonDisabled: { opacity: 0.45 },
        buttonLabel: {
          ...mobileTypography.body,
          color: colors.sendLabel,
          fontWeight: "500",
        },
        // 44 points: the text actions measured 33 with padding alone.
        secondary: {
          alignItems: "center",
          justifyContent: "center",
          minHeight: 44,
          paddingVertical: mobileSpacing.sm,
        },
        secondaryLabel: { color: colors.accent, fontWeight: "500" },
        message: { ...mobileTypography.body, color: colors.textPrimary },
        row: { flexDirection: "row", alignItems: "center", gap: mobileSpacing.md },
        rowText: { flex: 1, gap: 2 },
        rowLabel: { ...mobileTypography.body, color: colors.textPrimary },
      }),
    [colors, onComputerPage],
  );

  // Android reports denied even before its first runtime permission prompt.
  // Keep Turn on available so only the person's tap can ask the system.
  const canAsk = props.permission.platform === "android" && registered === undefined;
  const blocked =
    hostDeliveryBlock(hostStatus, props.permission.platform) ??
    (permission === "denied" && !canAsk ? "permission-denied" : undefined);
  const checking =
    props.transport !== undefined && (hostStatus === undefined || permission === undefined);
  return (
    <View style={styles.panel} testID="mobile-push-panel">
      <View style={styles.row}>
        <Text accessibilityRole="header" style={styles.title}>
          Notifications
        </Text>
        {onComputerPage ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Notification settings"
            accessibilityState={{ expanded }}
            onPress={() => setExpanded((current) => !current)}
            style={styles.secondary}
            testID="mobile-push-settings"
          >
            <Text style={styles.secondaryLabel}>{expanded ? "Hide settings" : "Settings"}</Text>
          </Pressable>
        ) : null}
      </View>
      {props.permission.available ? (
        <>
          {!showSettings ? null : (
            <Text style={styles.help}>
              Hear when a thread on this computer finishes, fails, or waits for you. Notifications
              are sent directly from this computer and show the status and computer name unless you
              turn on Show thread names.
            </Text>
          )}
          {checking ? (
            <Text style={styles.help}>Checking notifications…</Text>
          ) : blocked !== undefined ? (
            <Text style={styles.help} testID="mobile-push-host-notice">
              {formatEnableRefusal(blocked, props.hostLabel)}
            </Text>
          ) : registered === undefined || (onComputerPage && permission !== "granted") ? (
            <Pressable
              disabled={busy}
              onPress={() => void enable()}
              style={[styles.button, busy ? styles.buttonDisabled : null]}
              testID="mobile-push-enable"
            >
              {busy ? (
                <ActivityIndicator color={colors.sendLabel} />
              ) : (
                <Text style={styles.buttonLabel}>Turn on for this computer</Text>
              )}
            </Pressable>
          ) : (
            <>
              <Text style={styles.rowLabel} testID="mobile-push-on">
                {`Notifications are on for ${props.hostLabel}.`}
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void sendTest()}
                style={styles.secondary}
                testID="mobile-push-test"
              >
                <Text style={styles.secondaryLabel}>Send a test notification</Text>
              </Pressable>
            </>
          )}
          {test === undefined ? null : (
            <Text accessibilityLiveRegion="polite" style={styles.message}>
              {test.status === "sent"
                ? describePushTestResult(test.result)
                : test.status === "update-host"
                  ? `Update Octant on ${props.hostLabel} to send a test notification.`
                  : "The test notification could not be sent. Check the connection to this computer."}
            </Text>
          )}
        </>
      ) : (
        <Text style={styles.help} testID="mobile-push-unavailable">
          {unavailableCopy(props.permission.unavailableReason)}
        </Text>
      )}
      {!showSettings || props.transport === undefined ? null : (
        <>
          <View style={styles.row} testID="mobile-push-live-status">
            <View style={styles.rowText}>
              <Text style={styles.rowLabel}>Live status</Text>
              <Text style={styles.help}>
                {props.permission.platform === "ios"
                  ? "Show active agents on the Lock Screen and Dynamic Island while a turn runs."
                  : "Show an ongoing notification (Live Update on Android 16+) while agents work."}
                {props.permission.platform !== "ios" || !liveStatusOn
                  ? null
                  : liveStatusStart === "starts"
                    ? " This computer starts it, with Octant open or closed."
                    : " It starts while Octant is open."}
              </Text>
            </View>
            <Switch
              accessibilityLabel="Live status"
              disabled={busy}
              onValueChange={(value) => void toggleLiveStatus(value)}
              value={liveStatusOn}
            />
          </View>
          <View style={styles.row} testID="mobile-push-thread-titles">
            <View style={styles.rowText}>
              <Text style={styles.rowLabel}>Show thread names</Text>
              <Text style={styles.help}>
                Include thread and project names in notifications, Live Activity, and widgets.
                Checked against secrets on this computer before sending.
              </Text>
            </View>
            <Switch
              accessibilityLabel="Show thread names"
              disabled={busy}
              onValueChange={(value) => void updateThreadTitles(value)}
              value={registered?.threadTitles ?? livePrefs.threadTitles}
            />
          </View>
        </>
      )}
      {!showSettings || registered === undefined || !props.permission.available ? null : (
        <>
          <View style={styles.row} testID="mobile-push-kind-approval">
            <View style={styles.rowText}>
              <Text style={styles.rowLabel}>Approval needed</Text>
              <Text style={styles.help}>
                Alert when an agent asks permission for a tool, browser, or terminal action.
              </Text>
            </View>
            <Switch
              accessibilityLabel="Approval needed"
              disabled={busy}
              onValueChange={(value) =>
                void updatePreference(
                  { approvalNeeded: value },
                  "Approval alerts are on for this computer.",
                  "Approval alerts are off for this computer.",
                  value,
                )
              }
              value={registered.approvalNeeded}
            />
          </View>
          <View style={styles.row} testID="mobile-push-kind-waiting">
            <View style={styles.rowText}>
              <Text style={styles.rowLabel}>Waiting for you</Text>
              <Text style={styles.help}>
                Alert when a thread asks a question or needs a secret to continue.
              </Text>
            </View>
            <Switch
              accessibilityLabel="Waiting for you"
              disabled={busy}
              onValueChange={(value) =>
                void updatePreference(
                  { waiting: value },
                  "Waiting alerts are on for this computer.",
                  "Waiting alerts are off for this computer.",
                  value,
                )
              }
              value={registered.waiting}
            />
          </View>
          {props.decisionsOnly ? (
            <Text style={styles.help}>
              Focus quiets failure and completion alerts. These switches set your usual alerts.
            </Text>
          ) : null}
          <View style={styles.row} testID="mobile-push-kind-failure">
            <View style={styles.rowText}>
              <Text style={styles.rowLabel}>Thread failed</Text>
              <Text style={styles.help}>Alert when a running turn fails or is interrupted.</Text>
            </View>
            <Switch
              accessibilityLabel="Thread failed"
              disabled={busy}
              onValueChange={(value) =>
                void updatePreference(
                  { failure: value },
                  props.decisionsOnly
                    ? "Failure alerts will resume with Usual alerts."
                    : "Failure alerts are on for this computer.",
                  "Failure alerts are off for this computer.",
                  value,
                )
              }
              value={registered.failure}
            />
          </View>
          <View style={styles.row} testID="mobile-push-kind-completion">
            <View style={styles.rowText}>
              <Text style={styles.rowLabel}>Thread completed</Text>
              <Text style={styles.help}>Alert when a background turn finishes.</Text>
            </View>
            <Switch
              accessibilityLabel="Thread completed"
              disabled={busy}
              onValueChange={(value) =>
                void updatePreference(
                  { completion: value },
                  props.decisionsOnly
                    ? "Completion alerts will resume with Usual alerts."
                    : "Completion alerts are on for this computer.",
                  "Completion alerts are off for this computer.",
                  value,
                )
              }
              value={registered.completion}
            />
          </View>
          <View style={styles.row} testID="mobile-push-new-devices">
            <View style={styles.rowText}>
              <Text style={styles.rowLabel}>New devices</Text>
              <Text style={styles.help}>
                Hear when a device joins this computer's hub or pairs with it, with its name.
              </Text>
            </View>
            <Switch
              accessibilityLabel="New devices"
              disabled={busy}
              onValueChange={(value) =>
                void updatePreference(
                  { newDevices: value },
                  "This phone will hear when a new device joins or pairs.",
                  "This phone will no longer hear about new devices from this computer.",
                  value,
                )
              }
              value={registered.newDevices}
            />
          </View>
        </>
      )}
      {showSettings && props.transport !== undefined ? (
        <Pressable
          disabled={busy}
          onPress={() => void disable()}
          style={styles.secondary}
          testID="mobile-push-clear"
        >
          <Text style={styles.secondaryLabel}>Turn off for this computer</Text>
        </Pressable>
      ) : null}
      {message !== undefined ? <Text style={styles.message}>{message}</Text> : null}
    </View>
  );
}

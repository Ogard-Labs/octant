import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, AppState, Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { ThemeSwitch } from "../ui/ThemeSwitch";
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
  liveStatusByDefault,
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
  allowAndroidLiveStatusHost,
  enablePhoneNotifications,
  forgetPhoneNotificationsForHost,
  formatEnableRefusal,
  hostDeliveryBlock,
  rollbackAndroidLiveStatusHost,
} from "./enablePhoneNotifications";
import type { MobileHostRegistry } from "../hosts/HostRegistry";
import { notificationServiceWords } from "./notificationServiceWords";
import type { PushRegistrationBook } from "./pushRegistrationBook";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { radii, useTheme } from "../../design-system";
import { t, tShared } from "../language/translate";

export interface PushNotificationsPanelProps {
  readonly transport: MobileRemoteTransport | undefined;
  readonly permission: MobileNotificationPermissionPort;
  /** The computer's display name for version-skew and status messages. */
  readonly hostLabel: string;
  /** Which computers this phone registered with, and under which token. */
  readonly book: PushRegistrationBook;
  /** Optional per-computer live-status and thread-name preference store. */
  readonly liveStatusPreferences?: LiveStatusPreferencesStore | undefined;
  /** Optional authoritative paired-computer store, checked before unblocking Android live status. */
  readonly registry?: Pick<MobileHostRegistry, "get"> | undefined;
  /** The device id the computer knows this phone by, read from the pairing. */
  readonly resolveDeviceId: () => Promise<string | undefined>;
  readonly decisionsOnly?: boolean;
  readonly onRegistrationChange?: (() => void) | undefined;
  /** The computer page rechecks delivery on focus and on Refresh. */
  readonly healthRefreshKey?: string;
}

/** Each reason names what happened and the one thing the person can do about it. */
export function unavailableCopy(reason: PushUnavailableReason | undefined): string {
  switch (reason) {
    case "built-without-push":
      return t("This build was made without notifications. Install the current TestFlight build.");
    case "simulator":
      return t("The Simulator cannot receive notifications. Use Octant on a phone.");
    case "no-firebase":
      return t(
        "This build was made without a Firebase project, so it cannot receive notifications. Install the current internal Android build.",
      );
    default:
      return t(
        "Push notifications are unavailable in this build. Open Octant to check for updates from your paired hosts.",
      );
  }
}

export function PushNotificationsPanel(props: PushNotificationsPanelProps) {
  const { colors } = useTheme();
  const onComputerPage = props.healthRefreshKey !== undefined;
  const mountedRef = useRef(true);
  const activeTransportRef = useRef(props.transport);
  activeTransportRef.current = props.transport;
  const liveOpSeqRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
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
  // With no choice made, live status is on where the phone may show it; the
  // switch shows what is in effect. Android shows its ongoing notification
  // only for a computer that can send, with notifications allowed.
  const liveStatusOn =
    followsLiveStatus(
      livePrefs,
      liveStatusByDefault(
        props.permission,
        (props.permission.platform === "ios" || permission === "granted") &&
          hostStatus !== undefined &&
          hostSendsLiveStatus(hostStatus, props.permission.platform) === true,
      ),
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
    let bookSeq = 0;
    let prefsSeq = 0;
    const readBook = () => {
      const seq = ++bookSeq;
      void props.book.list().then(async (records) => {
        const record = records.find((entry) => entry.hostId === hostId);
        const deviceId = record && (await props.resolveDeviceId().catch(() => undefined));
        if (!live || seq !== bookSeq) return;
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
    };
    const readPrefs = () => {
      if (hostId === undefined) return;
      const seq = ++prefsSeq;
      void livePrefsStore.get(hostId).then((entry) => {
        if (live && seq === prefsSeq) setLivePrefs(entry);
      });
    };
    readBook();
    readPrefs();
    const unsubscribeBook = props.book.subscribe?.(() => {
      readBook();
    });
    const unsubscribePrefs = livePrefsStore.subscribe?.(() => {
      readPrefs();
    });
    return () => {
      live = false;
      unsubscribeBook?.();
      unsubscribePrefs?.();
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
    const refreshPermission = () => {
      void props.permission
        .getStatus()
        .then((status) => {
          if (live) setPermission(status);
        })
        .catch(() => undefined);
    };
    refreshPermission();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refreshPermission();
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
      subscription?.remove();
    };
  }, [props.transport, props.permission, props.book, props.healthRefreshKey, bookReads]);

  const syncAndroidLiveStatus = async (input: {
    readonly transport: MobileRemoteTransport;
    readonly threadTitles: boolean;
    readonly opSeq: number;
    readonly lifecycleCancelled: () => boolean;
    readonly requireExplicitOn?: boolean;
  }): Promise<"registered" | "aborted" | "denied" | "failed"> => {
    const { transport, threadTitles, opSeq, lifecycleCancelled } = input;
    const targetHostId = transport.hostId;
    const hostGeneration = props.book.getHostGeneration?.(targetHostId);
    let expectedKeyId: string | undefined;
    const generationChanged = () =>
      hostGeneration !== undefined &&
      props.book.getHostGeneration !== undefined &&
      props.book.getHostGeneration(targetHostId) !== hostGeneration;
    const isAborted = () =>
      !mountedRef.current ||
      activeTransportRef.current !== transport ||
      liveOpSeqRef.current !== opSeq ||
      lifecycleCancelled() ||
      generationChanged();
    const isEligible = async (): Promise<boolean> => {
      if (isAborted()) return false;
      if (props.book.isHostRemoving?.(targetHostId) === true) return false;
      if (props.registry !== undefined) {
        const paired = await props.registry.get(targetHostId).catch(() => undefined);
        if (paired === undefined) return false;
        if (expectedKeyId === undefined) expectedKeyId = paired.keyId;
        else if (paired.keyId !== expectedKeyId) return false;
      }
      const pref = await livePrefsStore.get(targetHostId).catch(() => undefined);
      if (pref === undefined) return false;
      if (input.requireExplicitOn === true && pref.liveStatus !== true) return false;
      if (pref.liveStatus === false) return false;
      return !isAborted() && props.book.isHostRemoving?.(targetHostId) !== true;
    };

    if (isAborted()) return "aborted";
    if (!(await isEligible())) return "aborted";
    const statusBefore = await props.permission.getStatus().catch(() => "undetermined" as const);
    if (mountedRef.current && activeTransportRef.current === transport) {
      setPermission(statusBefore);
    }
    if (statusBefore !== "granted") return "denied";
    if (isAborted()) return "aborted";

    const token = await props.permission.getDevicePushToken();
    if (isAborted()) return "aborted";
    if (token === undefined) {
      const statusAfterMissingToken = await props.permission
        .getStatus()
        .catch(() => "undetermined" as const);
      if (mountedRef.current && activeTransportRef.current === transport) {
        setPermission(statusAfterMissingToken);
      }
      return statusAfterMissingToken !== "granted" ? "denied" : "failed";
    }
    if (!(await isEligible())) return "aborted";
    const statusAfterToken = await props.permission
      .getStatus()
      .catch(() => "undetermined" as const);
    if (mountedRef.current && activeTransportRef.current === transport) {
      setPermission(statusAfterToken);
    }
    if (statusAfterToken !== "granted") return "denied";
    if (isAborted()) return "aborted";

    const allowOutcome = await allowAndroidLiveStatusHost({
      hostId: targetHostId,
      permission: props.permission,
      book: props.book,
      registry: props.registry,
      isEligible,
      isAborted,
    });
    if (allowOutcome === "denied") return "denied";
    if (allowOutcome === "failed") return "failed";
    if (allowOutcome !== "allowed") return "aborted";

    if (isAborted()) return "aborted";
    // Run the final async eligibility lookup first, then recheck Android
    // notification permission immediately before registering so permission
    // revocation during the lookup cannot slip a PUT through or leave the host
    // unblocked.
    const eligibleBeforePut = await isEligible();
    const statusBeforePut = await props.permission.getStatus().catch(() => "undetermined" as const);
    if (mountedRef.current && activeTransportRef.current === transport) {
      setPermission(statusBeforePut);
    }
    if (statusBeforePut !== "granted") {
      await rollbackAndroidLiveStatusHost({
        hostId: targetHostId,
        permission: props.permission,
        book: props.book,
        generation: hostGeneration,
        registry: props.registry,
        expectedKeyId,
      });
      return "denied";
    }
    if (!eligibleBeforePut || isAborted() || props.book.isHostRemoving?.(targetHostId) === true) {
      return "aborted";
    }

    await registerMobileLiveStatusToken({
      transport,
      platform: "android",
      activityToken: token,
      threadTitles,
    });
    return "registered";
  };

  const updateThreadTitles = async (value: boolean) => {
    const transport = props.transport;
    if (transport === undefined) return;
    const opSeq = ++liveOpSeqRef.current;
    const lifecycleCancelled = props.book.lifecycle?.watch?.(transport.hostId) ?? (() => false);
    setBusy(true);
    setMessage(undefined);
    try {
      const updated = await livePrefsStore.set(transport.hostId, { threadTitles: value });
      if (!mountedRef.current || activeTransportRef.current !== transport) return;
      setLivePrefs(updated);
      if (props.permission.available && props.permission.platform === "android") {
        const status = await props.permission.getStatus().catch(() => "undetermined" as const);
        if (!mountedRef.current || activeTransportRef.current !== transport) return;
        setPermission(status);
        const liveActive =
          followsLiveStatus(
            updated,
            liveStatusByDefault(
              props.permission,
              status === "granted" &&
                hostStatus !== undefined &&
                hostSendsLiveStatus(hostStatus, "android") === true,
            ),
          ) === true;
        if (liveActive && status === "granted") {
          const syncOutcome = await syncAndroidLiveStatus({
            transport,
            threadTitles: value,
            opSeq,
            lifecycleCancelled,
          });
          if (!mountedRef.current || activeTransportRef.current !== transport) return;
          if (syncOutcome === "aborted") return;
          if (syncOutcome === "denied") {
            setMessage(formatEnableRefusal("permission-denied", props.hostLabel));
            return;
          }
          if (syncOutcome === "failed") {
            setMessage(t("Could not change the setting."));
            return;
          }
        }
      }
      if (
        !mountedRef.current ||
        activeTransportRef.current !== transport ||
        lifecycleCancelled() ||
        props.book.isHostRemoving?.(transport.hostId) === true
      ) {
        return;
      }
      const deviceId = await props.resolveDeviceId();
      if (
        !mountedRef.current ||
        activeTransportRef.current !== transport ||
        lifecycleCancelled() ||
        props.book.isHostRemoving?.(transport.hostId) === true
      ) {
        return;
      }
      const liveEntry =
        deviceId === undefined
          ? undefined
          : (await props.book.list()).find(
              (entry) =>
                entry.hostId === transport.hostId &&
                entry.deviceId === deviceId &&
                entry.forgetPending !== true,
            );
      if (!mountedRef.current || activeTransportRef.current !== transport) return;
      if (liveEntry === undefined) {
        setSaved(undefined);
      }
      if (liveEntry !== undefined && !removed && props.permission.available) {
        const result = await enablePhoneNotifications({
          transport,
          deviceId,
          permission: props.permission,
          book: props.book,
          threadTitles: value,
          decisionsOnly: props.decisionsOnly,
          requireExisting: true,
        });
        if (!mountedRef.current || activeTransportRef.current !== transport) return;
        if (result.status === "registered") props.onRegistrationChange?.();
        if (result.status === "not-registered") {
          setSaved(undefined);
          setMessage(
            value
              ? t("Live status and widgets will include thread and project names.")
              : t("Live status and widgets will show only status and computer name."),
          );
        } else {
          setMessage(
            result.status === "registered"
              ? value
                ? t(
                    "Lock screen notifications, Live Activity, and widgets will include thread and project names.",
                  )
                : t(
                    "Lock screen notifications, Live Activity, and widgets will show only status and computer name.",
                  )
              : result.status === "cancelled"
                ? t("Notifications were turned off for this computer.")
                : formatEnableRefusal(result.reason, props.hostLabel),
          );
        }
      } else {
        setMessage(
          value
            ? t("Live status and widgets will include thread and project names.")
            : t("Live status and widgets will show only status and computer name."),
        );
      }
    } catch (cause) {
      if (mountedRef.current) {
        setMessage(cause instanceof Error ? cause.message : t("Could not change the setting."));
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const toggleLiveStatus = async (value: boolean) => {
    const transport = props.transport;
    if (transport === undefined) return;
    const opSeq = ++liveOpSeqRef.current;
    const lifecycleCancelled = props.book.lifecycle?.watch?.(transport.hostId) ?? (() => false);
    setBusy(true);
    setMessage(undefined);
    try {
      if (value && props.permission.platform === "android") {
        const status = await props.permission.getStatus();
        if (!mountedRef.current || activeTransportRef.current !== transport) return;
        setPermission(status);
        if (status !== "granted") {
          setMessage(formatEnableRefusal("permission-denied", props.hostLabel));
          return;
        }
      }
      if (!mountedRef.current || activeTransportRef.current !== transport || lifecycleCancelled()) {
        return;
      }
      const updated = await livePrefsStore.set(transport.hostId, { liveStatus: value });
      if (!mountedRef.current || activeTransportRef.current !== transport) return;
      setLivePrefs(updated);
      if (!value) {
        await props.permission.endLiveStatus?.(transport.hostId);
        await clearMobileLiveStatusToken(transport).catch(() => undefined);
        if (mountedRef.current) setMessage(t("Live status is off for this computer."));
      } else {
        if (props.permission.platform === "android" && props.permission.available) {
          const syncOutcome = await syncAndroidLiveStatus({
            transport,
            threadTitles: updated.threadTitles,
            opSeq,
            lifecycleCancelled,
            requireExplicitOn: true,
          }).catch(() => "failed" as const);
          if (!mountedRef.current || activeTransportRef.current !== transport) return;
          if (syncOutcome === "denied") {
            setMessage(formatEnableRefusal("permission-denied", props.hostLabel));
            return;
          }
          if (syncOutcome === "failed") {
            setMessage(t("Could not change live status."));
            return;
          }
          if (syncOutcome === "aborted") return;
        }
        if (mountedRef.current) {
          setMessage(
            props.permission.platform === "ios"
              ? t(
                  "Live status is on. A Live Activity will appear while agents work on this computer.",
                )
              : t(
                  "Live status is on. An ongoing notification will show active agents on this computer.",
                ),
          );
        }
      }
    } catch (cause) {
      if (mountedRef.current) {
        setMessage(cause instanceof Error ? cause.message : t("Could not change live status."));
      }
    } finally {
      if (mountedRef.current) setBusy(false);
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
    const transport = props.transport;
    if (transport === undefined) return;
    const lifecycleCancelled = props.book.lifecycle?.watch?.(transport.hostId) ?? (() => false);
    const hostGeneration = props.book.getHostGeneration?.(transport.hostId);
    const stopped = () =>
      !mountedRef.current ||
      activeTransportRef.current !== transport ||
      lifecycleCancelled() ||
      props.book.isHostRemoving?.(transport.hostId) === true ||
      (hostGeneration !== undefined &&
        props.book.getHostGeneration !== undefined &&
        props.book.getHostGeneration(transport.hostId) !== hostGeneration);
    if (stopped()) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const deviceId = await props.resolveDeviceId();
      if (stopped()) return;
      const liveEntry =
        deviceId === undefined
          ? undefined
          : (await props.book.list()).find(
              (entry) =>
                entry.hostId === transport.hostId &&
                entry.deviceId === deviceId &&
                entry.forgetPending !== true,
            );
      if (stopped()) return;
      if (liveEntry === undefined) {
        setSaved(undefined);
        setMessage(t("Notifications are off for this computer."));
        return;
      }
      const result = await enablePhoneNotifications({
        transport,
        deviceId,
        permission: props.permission,
        book: props.book,
        decisionsOnly: props.decisionsOnly,
        requireExisting: true,
        ...patch,
      });
      if (!mountedRef.current || activeTransportRef.current !== transport) return;
      if (result.status === "registered") props.onRegistrationChange?.();
      if (result.status === "not-registered") {
        setSaved(undefined);
        setMessage(t("Notifications are off for this computer."));
        return;
      }
      setMessage(
        result.status === "registered"
          ? enabledValue
            ? onText
            : offText
          : result.status === "cancelled"
            ? t("Notifications were turned off for this computer.")
            : formatEnableRefusal(result.reason, props.hostLabel),
      );
    } catch (cause) {
      if (mountedRef.current) {
        setMessage(cause instanceof Error ? cause.message : t("Could not change the setting."));
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const enable = async () => {
    if (!props.permission.available) return;
    const transport = props.transport;
    if (transport === undefined) {
      setMessage(t("Connect to a computer before turning on notifications."));
      return;
    }
    const lifecycleCancelled = props.book.lifecycle?.watch?.(transport.hostId) ?? (() => false);
    const hostGeneration = props.book.getHostGeneration?.(transport.hostId);
    const stopped = () =>
      !mountedRef.current ||
      activeTransportRef.current !== transport ||
      lifecycleCancelled() ||
      props.book.isHostRemoving?.(transport.hostId) === true ||
      (hostGeneration !== undefined &&
        props.book.getHostGeneration !== undefined &&
        props.book.getHostGeneration(transport.hostId) !== hostGeneration);
    if (stopped()) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const deviceId = await props.resolveDeviceId();
      if (stopped()) return;
      if (props.registry !== undefined) {
        const paired = await props.registry.get(transport.hostId).catch(() => undefined);
        if (paired === undefined || stopped()) return;
      }
      const result = await enablePhoneNotifications({
        transport,
        deviceId,
        permission: props.permission,
        book: props.book,
        decisionsOnly: props.decisionsOnly,
      });
      if (!mountedRef.current || activeTransportRef.current !== transport) return;
      if (result.status === "registered") {
        props.onRegistrationChange?.();
        // Turning notifications off for this computer turned live status off
        // with them. Turning them on gives back only that off, so live status
        // is on again; an off chosen with the switch below stays.
        const current = await livePrefsStore.get(transport.hostId);
        if (!mountedRef.current || activeTransportRef.current !== transport) return;
        if (current.liveStatus === false && current.offWithNotifications === true) {
          setLivePrefs(await livePrefsStore.set(transport.hostId, { liveStatus: null }));
        }
        // The panel's own "Notifications are on" line replaces Turn on; a
        // message saying it again read twice on the same screen.
        setBookReads((count) => count + 1);
      } else {
        setMessage(
          result.status === "cancelled" || result.status === "not-registered"
            ? t("Notifications were turned off for this computer.")
            : formatEnableRefusal(result.reason, props.hostLabel),
        );
      }
    } catch (cause) {
      if (mountedRef.current) {
        setMessage(
          cause instanceof MobileInboxFailure
            ? cause.message
            : cause instanceof Error
              ? cause.message
              : t("Could not enable notifications."),
        );
      }
    } finally {
      if (mountedRef.current) setBusy(false);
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
      setMessage(t("Connect to a computer before clearing notifications."));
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
          ? t(
              "Notifications are off, but this phone could not clear its local notification state. Octant will try again the next time it opens.",
            )
          : forgotten.clearedOnComputer
            ? t("Notifications are off for this computer.")
            : t(
                "Notifications are off on this phone. The computer could not be told, so it may still try to send them.",
              ),
      );
    } catch (cause) {
      setMessage(
        cause instanceof MobileInboxFailure
          ? cause.message
          : cause instanceof Error
            ? cause.message
            : t("Could not clear notifications."),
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
          color: colors.textStrong,
        },
        help: {
          ...mobileTypography.detail,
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
        // On its own page each set of switches stands on a surface of its own.
        group: onComputerPage
          ? {
              backgroundColor: colors.surfaceElevatedSolid,
              borderColor: colors.hairline,
              borderRadius: radii.md,
              borderWidth: StyleSheet.hairlineWidth,
              gap: mobileSpacing.md,
              padding: mobileSpacing.md,
            }
          : { gap: mobileSpacing.sm },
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
  const threadTitles = registered?.threadTitles ?? livePrefs.threadTitles;
  // The notification service that carries this computer's notifications, when
  // it does not send them itself.
  const service =
    hostStatus?.status === "ready" && hostStatus.push.status === "available"
      ? hostStatus.push.service
      : undefined;
  // A service hears nothing about a phone, its live status neither, before the
  // person turns on notifications. An Android phone's comes only that way.
  const waitsForTurnOn = service !== undefined && registered === undefined;
  const liveStatusHere = !waitsForTurnOn || props.permission.platform === "ios";
  const checking =
    props.transport !== undefined && (hostStatus === undefined || permission === undefined);
  return (
    <View style={styles.panel} testID="mobile-push-panel">
      {onComputerPage ? null : (
        <Text accessibilityRole="header" style={styles.title}>
          {t("Notifications")}
        </Text>
      )}
      {props.permission.available ? (
        <>
          <Text style={styles.help}>
            {service === undefined
              ? t(
                  "Hear when a thread on this computer finishes, fails, or waits for you. Notifications are sent directly from this computer and show the status and computer name unless you turn on Show thread names.",
                )
              : t(
                  "Hear when a thread on this computer finishes, fails, or waits for you. Notifications show the status and computer name unless you turn on Show thread names.",
                )}
          </Text>
          {service === undefined ? null : (
            <Text style={styles.help} testID="mobile-push-service">
              {notificationServiceWords(service, props.permission)}
              {threadTitles ? t(" On the lock screen card it can read thread names.") : null}
            </Text>
          )}
          {checking ? (
            <Text style={styles.help}>{t("Checking notifications…")}</Text>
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
                <Text style={styles.buttonLabel}>{t("Turn on for this computer")}</Text>
              )}
            </Pressable>
          ) : (
            <>
              <Text style={styles.rowLabel} testID="mobile-push-on">
                {t`Notifications are on for ${props.hostLabel}.`}
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void sendTest()}
                style={styles.secondary}
                testID="mobile-push-test"
              >
                <Text style={styles.secondaryLabel}>{t("Send a test notification")}</Text>
              </Pressable>
            </>
          )}
          {test === undefined ? null : (
            <Text accessibilityLiveRegion="polite" style={styles.message}>
              {test.status === "sent"
                ? tShared(describePushTestResult(test.result))
                : test.status === "update-host"
                  ? t`Update Octant on ${props.hostLabel} to send a test notification.`
                  : t(
                      "The test notification could not be sent. Check the connection to this computer.",
                    )}
            </Text>
          )}
        </>
      ) : (
        <Text style={styles.help} testID="mobile-push-unavailable">
          {unavailableCopy(props.permission.unavailableReason)}
        </Text>
      )}
      {props.transport === undefined ? null : (
        <View style={styles.group}>
          {liveStatusHere ? (
            <View style={styles.row} testID="mobile-push-live-status">
              <View style={styles.rowText}>
                <Text style={styles.rowLabel}>{t("Live status")}</Text>
                <Text style={styles.help}>
                  {props.permission.platform === "ios"
                    ? t(
                        "Show active agents on the Lock Screen and Dynamic Island while a turn runs.",
                      )
                    : t(
                        "Show an ongoing notification (Live Update on Android 16+) while agents work.",
                      )}
                  {props.permission.platform !== "ios" || !liveStatusOn
                    ? null
                    : liveStatusStart === "starts"
                      ? t(" This computer starts it, with Octant open or closed.")
                      : waitsForTurnOn
                        ? t(
                            " It starts while Octant is open. Turn on notifications to follow it after you leave.",
                          )
                        : hostDeliveryBlock(hostStatus, "ios") === undefined
                          ? t(" It starts while Octant is open.")
                          : t(
                              " It starts while Octant is open. This computer cannot update it after you leave.",
                            )}
                </Text>
              </View>
              <ThemeSwitch
                accessibilityLabel={t("Live status")}
                disabled={busy}
                onValueChange={(value) => void toggleLiveStatus(value)}
                value={liveStatusOn}
              />
            </View>
          ) : null}
          <View style={styles.row} testID="mobile-push-thread-titles">
            <View style={styles.rowText}>
              <Text style={styles.rowLabel}>{t("Show thread names")}</Text>
              <Text style={styles.help}>
                {t(
                  "Include thread and project names in notifications, Live Activity, and widgets. Checked against secrets on this computer before sending.",
                )}
                {service === undefined
                  ? null
                  : t(
                      " The service that sends them can read the names on the lock screen card, but not in notifications.",
                    )}
              </Text>
            </View>
            <ThemeSwitch
              accessibilityLabel={t("Show thread names")}
              disabled={busy}
              onValueChange={(value) => void updateThreadTitles(value)}
              value={threadTitles}
            />
          </View>
        </View>
      )}
      {registered === undefined || !props.permission.available ? null : (
        <View style={styles.group}>
          <View style={styles.row} testID="mobile-push-kind-approval">
            <View style={styles.rowText}>
              <Text style={styles.rowLabel}>{t("Approval needed")}</Text>
              <Text style={styles.help}>
                {t("Alert when an agent asks permission for a tool, browser, or terminal action.")}
              </Text>
            </View>
            <ThemeSwitch
              accessibilityLabel={t("Approval needed")}
              disabled={busy}
              onValueChange={(value) =>
                void updatePreference(
                  { approvalNeeded: value },
                  t("Approval alerts are on for this computer."),
                  t("Approval alerts are off for this computer."),
                  value,
                )
              }
              value={registered.approvalNeeded}
            />
          </View>
          <View style={styles.row} testID="mobile-push-kind-waiting">
            <View style={styles.rowText}>
              <Text style={styles.rowLabel}>{t("Waiting for you")}</Text>
              <Text style={styles.help}>
                {t("Alert when a thread asks a question or needs a secret to continue.")}
              </Text>
            </View>
            <ThemeSwitch
              accessibilityLabel={t("Waiting for you")}
              disabled={busy}
              onValueChange={(value) =>
                void updatePreference(
                  { waiting: value },
                  t("Waiting alerts are on for this computer."),
                  t("Waiting alerts are off for this computer."),
                  value,
                )
              }
              value={registered.waiting}
            />
          </View>
          {props.decisionsOnly ? (
            <Text style={styles.help}>
              {t(
                "Focus quiets failure and completion alerts. These switches set your usual alerts.",
              )}
            </Text>
          ) : null}
          <View style={styles.row} testID="mobile-push-kind-failure">
            <View style={styles.rowText}>
              <Text style={styles.rowLabel}>{t("Thread failed")}</Text>
              <Text style={styles.help}>
                {t("Alert when a running turn fails or is interrupted.")}
              </Text>
            </View>
            <ThemeSwitch
              accessibilityLabel={t("Thread failed")}
              disabled={busy}
              onValueChange={(value) =>
                void updatePreference(
                  { failure: value },
                  props.decisionsOnly
                    ? t("Failure alerts will resume with Usual alerts.")
                    : t("Failure alerts are on for this computer."),
                  t("Failure alerts are off for this computer."),
                  value,
                )
              }
              value={registered.failure}
            />
          </View>
          <View style={styles.row} testID="mobile-push-kind-completion">
            <View style={styles.rowText}>
              <Text style={styles.rowLabel}>{t("Thread completed")}</Text>
              <Text style={styles.help}>{t("Alert when a background turn finishes.")}</Text>
            </View>
            <ThemeSwitch
              accessibilityLabel={t("Thread completed")}
              disabled={busy}
              onValueChange={(value) =>
                void updatePreference(
                  { completion: value },
                  props.decisionsOnly
                    ? t("Completion alerts will resume with Usual alerts.")
                    : t("Completion alerts are on for this computer."),
                  t("Completion alerts are off for this computer."),
                  value,
                )
              }
              value={registered.completion}
            />
          </View>
          <View style={styles.row} testID="mobile-push-new-devices">
            <View style={styles.rowText}>
              <Text style={styles.rowLabel}>{t("New devices")}</Text>
              <Text style={styles.help}>
                {t("Hear when a device joins this computer's hub or pairs with it, with its name.")}
              </Text>
            </View>
            <ThemeSwitch
              accessibilityLabel={t("New devices")}
              disabled={busy}
              onValueChange={(value) =>
                void updatePreference(
                  { newDevices: value },
                  t("This phone will hear when a new device joins or pairs."),
                  t("This phone will no longer hear about new devices from this computer."),
                  value,
                )
              }
              value={registered.newDevices}
            />
          </View>
        </View>
      )}
      {props.transport !== undefined && (registered !== undefined || liveStatusOn) ? (
        <Pressable
          disabled={busy}
          onPress={() => void disable()}
          style={styles.secondary}
          testID="mobile-push-clear"
        >
          <Text style={styles.secondaryLabel}>{t("Turn off for this computer")}</Text>
        </Pressable>
      ) : null}
      {message !== undefined ? <Text style={styles.message}>{tShared(message)}</Text> : null}
    </View>
  );
}

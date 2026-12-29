import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { hostConnectionStoppedAt } from "@octant/client-runtime";
import { Text } from "../ui/Text";
import { AppearanceBackgroundPanel } from "../appearance/AppearanceBackgroundPanel";
import { useAppearance } from "../appearance/AppearanceContext";
import type { AppearancePreferences } from "../appearance/AppearanceStore";
import { themeName } from "../appearance/lookOptions";
import { TEXT_SIZE_COPY } from "../appearance/textSizeCopy";
import { useWideScreenSettings } from "../settings/useWideScreenSettings";
import { TextSizeSection } from "../appearance/TextSizeSection";
import { NavigationSettings } from "../navigation/NavigationSettings";
import { ConnectPanel } from "../connect/ConnectPanel";
import { PHONE_OFFERS_PROVIDER } from "../connect/phoneConnect";
import { useConnectStatus } from "../connect/useConnectStatus";
import { MOBILE_COPY, MOBILE_SCREEN_TITLES } from "../copy";
import { MOBILE_THREAD_ARRANGEMENTS } from "../inbox/threadArrangement";
import { useThreadViews } from "../inbox/useThreadViews";
import { space, typography, useTheme } from "../../design-system";
import { ANDROID_NEW_BUTTON_TOP_OFFSET } from "../navigation/NewButton";
import { ScreenBody } from "../navigation/ScreenBody";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { OnWorkbenchStage } from "../navigation/stageBar";
import { forgetPhoneNotificationsForHost } from "../notifications/enablePhoneNotifications";
import { mobileLiveStatusPreferences } from "../notifications/liveStatusPreferences";
import { mobileNotificationPort } from "../notifications/mobileNotificationPort";
import { mobilePushRegistrationBook } from "../notifications/mobilePushRegistrationBook";
import {
  NotificationsQuestion,
  type NotificationsQuestionProps,
} from "../notifications/NotificationsQuestion";
import { useNotifiedHosts } from "../notifications/useNotifiedHosts";
import { createUnavailableDeviceIntegrityPort } from "../security/deviceIntegrityPort";
import { mobileKeyStorageProtection, mobileScreenshotPrivacy } from "../security/deviceProtection";
import { PrivacySecurityPanel } from "../security/PrivacySecurityPanel";
import { useMobileSession } from "../session/MobileSessionContext";
import { createMobileHostRemover } from "../session/mobileSessionLifecycle";
import { AboutSettings, appVersion } from "../settings/AboutSettings";
import { GeneralSettings } from "../settings/GeneralSettings";
import { KeyboardSettings } from "../settings/KeyboardSettings";
import { NotificationSettings } from "../settings/NotificationSettings";
import {
  findInPage,
  searchTarget,
  searchWords,
  SETTINGS_TOPICS,
  type SearchTarget,
  type SettingsTopicId,
} from "../settings/settingsTopics";
import { ThreadSettings } from "../settings/ThreadSettings";
import { VoiceSettings } from "../settings/VoiceSettings";
import { mobileShareStagingFs } from "../share/mobileShareStaging";
import { clearAllStagedShares } from "../share/shareStagingStore";
import { ChoiceRow } from "../ui/ChoiceRow";
import type { MobileIconName } from "../ui/IconButton";
import { KeyboardScroll } from "../ui/KeyboardScroll";
import { ListRow, ListSection } from "../ui/NativeChrome";
import {
  COMPUTER_HOLDS,
  COMPUTER_SECTIONS,
  ComputerPage,
  type ComputerSection,
} from "./ComputerPage";
import { connectionLabel, updateGuidance } from "./ConnectionHealth";
import { HostFleetUpdates } from "./HostFleetUpdates";
import { createExpoPhoneUnlockKey } from "./expoOwnerUnlockPorts";
import { GuestHubRefusals } from "./GuestHubPanel";
import { hostHealthTone } from "./hostHealthTone";
import type { GuestSpokeRefusal } from "./hubGuestFlow";
import { NewDevicesPanel } from "./NewDevicesPanel";
import { OwnerAlertsPanel } from "./OwnerAlertsPanel";
import { PairingPanel, type PairedHost } from "./PairingPanel";
import { t, tShared } from "../language/translate";

/** One page of Settings: a paired computer's own, or a topic's. */
export type SettingsPage =
  | {
      readonly kind: "computer";
      readonly hostId: string;
      /** One part of the computer's page on its own. */
      readonly section?: ComputerSection | undefined;
    }
  | SearchTarget
  | {
      readonly kind: "threads" | "voice" | "keyboard" | "connect" | "privacy" | "about";
    };

interface SettingsTopicRow {
  readonly id: SettingsTopicId;
  readonly icon: MobileIconName;
  readonly tone: string;
  readonly detail?: string | undefined;
  /** What the page is set to now, where one word says it. */
  readonly value?: string | undefined;
  readonly onPress: (() => void) | undefined;
}

/** "On", "Off", or how many of the computers send this phone notifications. */
function notifiedValue(
  hosts: ReadonlyArray<{ readonly hostId: string }>,
  notified: ReadonlySet<string> | undefined,
): string | undefined {
  if (notified === undefined) return undefined;
  const on = hosts.filter(({ hostId }) => notified.has(hostId)).length;
  if (on === 0) return t("Off");
  return on === hosts.length ? t("On") : t`${on} of ${hosts.length}`;
}

/** The theme's name; none while the colours follow a computer. */
function themeInUse(preferences: AppearancePreferences): string | undefined {
  if (preferences.themeSource !== undefined) return undefined;
  const own = preferences.customThemes?.find(({ id }) => id === preferences.activeCustomThemeId);
  if (own !== undefined) return own.name;
  return themeName(preferences.themePresetId ?? "system");
}

/**
 * Settings, and the Add computer screen pushed from it or from Home. Settings
 * is one short list that can be searched: the computers, where new threads go,
 * and the topics, each opening a page of its own. It was one page with every
 * computer's panels one under the other, so a phone with three computers
 * scrolled past two of them to reach Appearance (maintainer request,
 * 2026-11-30). What needs the person now (a device to review, an alert) stays
 * on the first page.
 */
export function HostsScreen(props: {
  readonly entryMode: "manage" | "add" | "scan";
  /** Settings is a place in the phone's bar here, so its name stands as a place's does. */
  readonly place?: boolean | undefined;
  /** The page of Settings to show; absent is its first page. */
  readonly page?: SettingsPage | undefined;
  readonly onOpenPage?: ((page: SettingsPage) => void) | undefined;
  /** Opens Add computer; Settings lists it for a phone that pairs. */
  readonly onAddComputer?: (() => void) | undefined;
  readonly onPaired: () => void;
  /** Opens pairing at the camera, for a person who has no Octant Connect. */
  readonly onPairWithCode?: (() => void) | undefined;
  /** Leaves for the threads once Octant Connect has brought the computers here. */
  readonly onConnected?: (() => void) | undefined;
  /** Opens the Usage screen; Settings lists it when the phone has a computer. */
  readonly onOpenUsage?: (() => void) | undefined;
  /** Opens the Clone repositories screen to clone GitHub repos onto a paired computer. */
  readonly onOpenCloneRepos?: (() => void) | undefined;
  /** Why a link the person followed was not opened, if it was not. */
  readonly notice?: string | undefined;
  /** Counts the new-device links followed here, so the list reads again on each. */
  readonly newDevicesRefreshKey: number;
  /** Increments when Settings regains focus so owner panels re-check hub standing. */
  readonly focusRefreshKey?: number | undefined;
}) {
  const { colors } = useTheme();
  const {
    environment,
    hosts,
    hostsError,
    health,
    registry,
    refreshHosts,
    bridge,
    deviceKeyStore,
    hub,
    guestHubStore,
    transportForHost,
    transports,
    placementHostId,
    setPlacementHostId,
    entrances,
    connect,
    computers,
  } = useMobileSession();
  const offlineDemo = environment.kind === "mock" && environment.offlineDemo;
  const pairedHostIds = useMemo(() => hosts.map((host) => host.hostId), [hosts]);
  const computerName = useCallback(
    (hostId: string) =>
      hosts.find((host) => host.hostId === hostId)?.label ?? t("A paired computer"),
    [hosts],
  );
  const [notAccepted, setNotAccepted] = useState<ReadonlyArray<GuestSpokeRefusal>>([]);
  const previousHosts = useRef(hosts);
  const hostsRevision = useRef(0);
  if (previousHosts.current !== hosts) {
    previousHosts.current = hosts;
    hostsRevision.current += 1;
  }
  const focusRefreshKey = props.focusRefreshKey ?? 0;
  const ownerRefreshKey = `${focusRefreshKey}:${hostsRevision.current}`;
  const [healthChecks, setHealthChecks] = useState(0);
  const healthRefreshKey = `${focusRefreshKey}:${healthChecks}`;
  useEffect(() => {
    // The computers on a joined hub that refused this phone are listed beside the hosts.
    void guestHubStore
      .load()
      .then((state) => setNotAccepted(state?.notAccepted ?? []))
      .catch(() => undefined);
  }, [guestHubStore, hosts, focusRefreshKey]);
  const [search, setSearch] = useState("");
  const [keyNotDeleted, setKeyNotDeleted] = useState(false);
  const [removeFailed, setRemoveFailed] = useState(false);
  const [notificationKeyKept, setNotificationKeyKept] = useState(false);
  const removeMobileHostInTurn = useMemo(
    () =>
      createMobileHostRemover({
        registry,
        hub,
        deviceKeyStore,
        entrances,
        onLastHostRemoved: () => clearAllStagedShares(mobileShareStagingFs),
      }),
    [deviceKeyStore, hub, registry, entrances],
  );
  const notificationPermission = mobileNotificationPort;
  const { focus } = useThreadViews();
  const pushRegistrations = mobilePushRegistrationBook();
  const removeHost = useCallback(
    (hostId: string) => {
      setRemoveFailed(false);
      setNotificationKeyKept(false);
      // Mark the computer as removing before clearing preferences or the push
      // book so live-status sync cannot unblock it before the host list updates.
      pushRegistrations.markHostRemoving?.(hostId);
      // The computer is asked to drop its registration while the connection
      // still stands, then notifications already shown for it are cleared and
      // the computer is marked forgotten so late alerts are hidden or dropped.
      void forgetPhoneNotificationsForHost({
        hostId,
        permission: notificationPermission,
        book: pushRegistrations,
        liveStatusPreferences: mobileLiveStatusPreferences(),
        liveStatusChoice: "forget",
        transport: transportForHost(hostId),
        retryOnReconnect: false,
      })
        .then((forgotten) => {
          // The record stays marked if local cleanup failed, so the next open
          // retries clearing notifications; the person is told it is not done.
          if (!forgotten.localCleared) setNotificationKeyKept(true);
        })
        .catch(() => undefined)
        .then(() => removeMobileHostInTurn(hostId))
        .then((result) => {
          if (!result.localCredentialRemoved) setKeyNotDeleted(true);
          return refreshHosts();
        })
        .catch(() => setRemoveFailed(true));
    },
    [
      notificationPermission,
      pushRegistrations,
      refreshHosts,
      removeMobileHostInTurn,
      transportForHost,
    ],
  );
  const deviceIdOf = useCallback(
    (host: { readonly hostId: string; readonly origin: string }) =>
      deviceKeyStore
        .findByOrigin(host.origin)
        .then((found) => (found?.hostId === host.hostId ? found.deviceId : undefined)),
    [deviceKeyStore],
  );
  const reachableComputers = useMemo(
    () =>
      hosts.flatMap((host) => {
        const transport = transports.find(({ hostId }) => hostId === host.hostId);
        return transport === undefined
          ? []
          : [
              {
                hostId: host.hostId,
                label: host.label,
                transport,
                deviceId: () => deviceIdOf(host),
              },
            ];
      }),
    [deviceIdOf, hosts, transports],
  );
  // A phone paired by code goes on to the question about notifications for that computer.
  const [justPaired, setJustPaired] = useState<PairedHost>();
  const pairedComputers = useMemo(
    () => reachableComputers.filter(({ hostId }) => hostId === justPaired?.hostId),
    [justPaired, reachableComputers],
  );
  const asksNotifications = environment.kind === "live" && notificationPermission.available;
  const notificationsQuestion = (
    asked: Pick<NotificationsQuestionProps, "computers" | "note" | "onDone">,
  ) => (
    <NotificationsQuestion
      {...asked}
      book={pushRegistrations}
      decisionsOnly={focus.decisionsOnly}
      onRegistrationChange={focus.notifications?.retry}
      permission={notificationPermission}
      preferences={mobileLiveStatusPreferences()}
    />
  );
  const voiceComputers = useMemo(
    () =>
      hosts.map(({ hostId, label }) => ({ hostId, label, transport: transportForHost(hostId) })),
    [hosts, transportForHost],
  );
  const unlockKey = useMemo(() => createExpoPhoneUnlockKey(), []);
  const deviceIntegrity = useMemo(() => createUnavailableDeviceIntegrityPort(), []);
  const healthTint = {
    neutral: colors.textSecondary,
    negative: colors.danger,
    held: colors.warning,
  } as const;
  const healthByHostId = useMemo(
    () => new Map(health.map((entry) => [entry.hostId, entry])),
    [health],
  );

  const { preferences } = useAppearance();
  const notified = useNotifiedHosts({
    enabled: environment.kind === "live",
    refreshKey: healthRefreshKey,
  });
  const page = props.entryMode === "manage" ? props.page : undefined;
  const onStage = useContext(OnWorkbenchStage);
  const wide = useWideScreenSettings();
  const insets = useContext(SafeAreaInsetsContext);
  // Android phone tabs overlay the scroll view. Let the final row scroll past New too.
  const paddingBottom =
    Platform.OS === "android" && !onStage && page?.kind === "computer"
      ? (insets?.bottom ?? 0) + ANDROID_NEW_BUTTON_TOP_OFFSET
      : space.xl;
  const pageHost =
    page?.kind === "computer" ? hosts.find((host) => host.hostId === page.hostId) : undefined;
  const wanted = searchWords(search);
  const searching = wanted.length > 0;
  const privacyPanel = (
    <PrivacySecurityPanel
      hostHealth={
        placementHostId !== undefined
          ? (healthByHostId.get(placementHostId)?.kind ?? "idle")
          : hosts[0] !== undefined
            ? (healthByHostId.get(hosts[0].hostId)?.kind ?? "idle")
            : "idle"
      }
      integrity={deviceIntegrity}
      keyStorage={mobileKeyStorageProtection}
      screenshotPrivacy={mobileScreenshotPrivacy}
    />
  );

  const styles = useMemo(
    () =>
      StyleSheet.create({
        hostsShell: { flex: 1 },
        body: {
          paddingTop: space.sm,
          paddingBottom,
        },
        sectionBody: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          lineHeight: 18,
          paddingHorizontal: space.md + space.md,
          marginBottom: space.md,
          width: "100%",
          maxWidth: 720,
          alignSelf: "center",
        },
        gutter: {
          gap: space.md,
          marginBottom: space.sm,
          paddingHorizontal: space.md,
          width: "100%",
          maxWidth: 720,
          alignSelf: "center",
        },
      }),
    [colors, paddingBottom],
  );

  const connectStanding = useConnectStatus(connect)?.signedIn?.standing.kind;
  // One sign-in brings every computer, so it stands before pairing one of them.
  const connectBeside =
    connect === undefined || props.onOpenPage === undefined ? null : (
      <ListSection footer={MOBILE_COPY.connectBesidePairing}>
        <ListRow
          icon="cloud-outline"
          iconTone={colors.paletteTeal}
          label={MOBILE_COPY.settingsConnect}
          last
          onPress={() => props.onOpenPage?.({ kind: "connect" })}
          testID="mobile-pair-connect"
        />
      </ListSection>
    );
  const removalNotices = (
    <>
      {removeFailed ? (
        <Text style={styles.sectionBody}>{t("Couldn't remove that computer. Try again.")}</Text>
      ) : null}
      {notificationKeyKept ? (
        <Text style={styles.sectionBody} testID="mobile-notification-key-kept">
          {t(
            "This device could not delete its notification key for that computer. Octant will try again the next time it opens.",
          )}
        </Text>
      ) : null}
      {keyNotDeleted ? (
        <Text style={styles.sectionBody} testID="mobile-host-key-not-deleted">
          {MOBILE_COPY.hostKeyNotDeleted}
        </Text>
      ) : null}
    </>
  );
  const computerRows = hosts.flatMap((host) => {
    const matches = findInPage(host.label, COMPUTER_HOLDS, wanted);
    if (matches === undefined) return [];
    const section =
      environment.kind === "live" && matches.length === 1
        ? (Object.keys(COMPUTER_SECTIONS) as ComputerSection[]).find(
            (key) => COMPUTER_SECTIONS[key] === matches[0],
          )
        : undefined;
    return [{ host, section }];
  });
  const offersAdd =
    props.onAddComputer !== undefined &&
    environment.kind === "live" &&
    findInPage(MOBILE_COPY.addWorkspace, [[t("Pair"), t("code scan")]], wanted) !== undefined;
  const placement = hosts.find(({ hostId }) => hostId === placementHostId)?.hostId ?? "";
  const placementFound = findInPage(
    MOBILE_COPY.placementSection,
    [[t("Computer"), t("default start")]],
    wanted,
  );
  const open = (page: SettingsPage) =>
    props.onOpenPage === undefined ? undefined : () => props.onOpenPage?.(page);
  const waitsForConnect =
    connectStanding === "waiting" || connectStanding === "confirm" || connectStanding === "stopped";
  const thisDevice: ReadonlyArray<SettingsTopicRow> = [
    {
      id: "general",
      icon: "options-outline",
      tone: colors.paletteTeal,
      onPress: open({ kind: "general" }),
    },
    {
      id: "notifications",
      icon: "notifications-outline",
      tone: colors.paletteOrange,
      value: notifiedValue(hosts, notified),
      onPress:
        environment.kind === "live" && hosts.length > 0
          ? open({ kind: "notifications" })
          : undefined,
    },
    {
      id: "appearance",
      icon: "color-palette-outline",
      tone: colors.palettePurple,
      value: themeInUse(preferences),
      onPress: open({ kind: "appearance" }),
    },
    {
      id: "threads",
      icon: "chatbubbles-outline",
      tone: colors.paletteBlue,
      value: MOBILE_THREAD_ARRANGEMENTS.find(({ id }) => id === preferences.threadArrangement)
        ?.label,
      onPress: open({ kind: "threads" }),
    },
    {
      id: "voice",
      icon: "mic-outline",
      tone: colors.paletteTeal,
      onPress:
        environment.kind === "live" && hosts.length > 0 ? open({ kind: "voice" }) : undefined,
    },
    {
      id: "navigation",
      icon: "grid-outline",
      tone: colors.paletteBlue,
      onPress: open({ kind: "navigation" }),
    },
    {
      id: "keyboard",
      icon: "keypad-outline",
      tone: colors.paletteGreen,
      onPress: wide || searching ? open({ kind: "keyboard" }) : undefined,
    },
    {
      id: "privacy",
      icon: "lock-closed-outline",
      tone: colors.paletteOrange,
      onPress: offlineDemo ? undefined : open({ kind: "privacy" }),
    },
  ];
  const across: ReadonlyArray<SettingsTopicRow> = [
    {
      id: "usage",
      icon: "speedometer-outline",
      tone: colors.paletteBlue,
      onPress: hosts.length === 0 ? undefined : props.onOpenUsage,
    },
    {
      id: "clone-repos",
      icon: "git-branch-outline",
      tone: colors.paletteTeal,
      onPress: hosts.length === 0 ? undefined : props.onOpenCloneRepos,
    },
    {
      id: "connect",
      icon: "cloud-outline",
      tone: colors.paletteTeal,
      detail: waitsForConnect ? MOBILE_COPY.connectNotAccepted : undefined,
      onPress: connect === undefined ? undefined : open({ kind: "connect" }),
    },
  ];
  const about: ReadonlyArray<SettingsTopicRow> = [
    {
      id: "about",
      icon: "information-circle-outline",
      tone: colors.paletteGreen,
      value: appVersion(),
      onPress: open({ kind: "about" }),
    },
  ];
  // While searching, a row says which of its settings was found.
  const topicGroups = [
    { title: MOBILE_COPY.settingsTopics, rows: thisDevice },
    { title: MOBILE_COPY.settingsAcross, rows: across },
    { title: undefined, rows: about },
  ].flatMap(({ title, rows }) => {
    const shown = rows.flatMap((row) => {
      const topic = SETTINGS_TOPICS[row.id];
      const settings = findInPage(topic.label, topic.holds, wanted);
      if (row.onPress === undefined || settings === undefined) return [];
      const target = searchTarget(topic.holds, settings);
      return [
        {
          ...row,
          value:
            target?.kind === "appearance" && target.only === "text"
              ? TEXT_SIZE_COPY.value(preferences.interfaceTextSize ?? 1)
              : row.value,
          onPress: target === undefined ? row.onPress : open(target),
          label: topic.label,
          detail: settings.length === 0 ? row.detail : settings.join(", "),
        },
      ];
    });
    return shown.length === 0 ? [] : [{ title: searching ? undefined : title, rows: shown }];
  });

  const nothingFound =
    computerRows.length === 0 &&
    !offersAdd &&
    (hosts.length < 2 || placementFound === undefined) &&
    topicGroups.length === 0;

  return (
    <ScreenBody
      style={styles.hostsShell}
      testID={props.entryMode === "manage" ? "mobile-settings" : "mobile-add-computer"}
    >
      <ScreenHeader
        {...(props.place === true ? { place: true } : {})}
        {...(props.entryMode === "manage" && page === undefined
          ? {
              search: {
                placeholder: MOBILE_COPY.settingsSearch,
                onChangeText: setSearch,
                text: search,
              },
            }
          : {})}
        title={
          props.entryMode !== "manage"
            ? MOBILE_COPY.addWorkspace
            : page === undefined
              ? MOBILE_SCREEN_TITLES.settings
              : page.kind === "computer"
                ? page.section === undefined
                  ? (pageHost?.label ?? MOBILE_SCREEN_TITLES.settings)
                  : COMPUTER_SECTIONS[page.section]
                : page.kind === "appearance" && page.only === "text"
                  ? TEXT_SIZE_COPY.title
                  : SETTINGS_TOPICS[page.kind].label
        }
        {...(page?.kind === "computer" && page.section !== undefined
          ? { subtitle: pageHost?.label }
          : {})}
      />
      <KeyboardScroll contentContainerStyle={styles.body} keyboardDismissMode="interactive">
        {props.entryMode !== "manage" ? (
          environment.kind === "mock" ? (
            <ListSection
              footer={
                environment.leaveDemo === undefined
                  ? t("Pairing is off in this sample workspace. Leave it to connect a computer.")
                  : t("Pairing is off in the demo. Leave it to connect your own computer.")
              }
              testID="mobile-hosts-mock-notice"
            >
              <ListRow
                icon="qr-code-outline"
                iconTone={colors.paletteBlue}
                label={t("Pair a computer")}
                last={environment.leaveDemo === undefined}
              />
              {environment.leaveDemo === undefined ? null : (
                <ListRow
                  accessory="none"
                  icon="log-out-outline"
                  iconTone={colors.paletteTeal}
                  label={t("Leave demo and connect")}
                  labelTone={colors.accent}
                  last
                  onPress={environment.leaveDemo}
                  testID="mobile-hosts-leave-demo"
                />
              )}
            </ListSection>
          ) : justPaired !== undefined ? (
            notificationsQuestion({
              computers: pairedComputers,
              note: t`Paired with ${justPaired.label}.`,
              onDone: props.onPaired,
            })
          ) : (
            <>
              {props.entryMode === "scan" ? null : connectBeside}
              <PairingPanel
                registry={registry}
                deviceKeyStore={deviceKeyStore}
                bridge={bridge}
                openScanner={props.entryMode === "scan"}
                onPaired={(paired) => {
                  if (pushRegistrations.markHostPaired !== undefined) {
                    pushRegistrations.markHostPaired(paired.hostId);
                  } else {
                    pushRegistrations.clearHostRemoving?.(paired.hostId);
                  }
                  void refreshHosts();
                  if (asksNotifications) setJustPaired(paired);
                  else props.onPaired();
                }}
              />
              {props.entryMode === "scan" ? connectBeside : null}
            </>
          )
        ) : page?.kind === "appearance" ? (
          page.only === "text" ? (
            <TextSizeSection />
          ) : (
            <AppearanceBackgroundPanel
              sample={offlineDemo}
              onOpenText={open({ kind: "appearance", only: "text" })}
            />
          )
        ) : page?.kind === "general" ? (
          <GeneralSettings
            only={page.only}
            onOpenKeyboard={wide ? undefined : open({ kind: "keyboard" })}
          />
        ) : page?.kind === "notifications" ? (
          <NotificationSettings
            hosts={hosts}
            summary={page.summary === true}
            onOpenComputer={(hostId) =>
              props.onOpenPage?.({ kind: "computer", hostId, section: "notifications" })
            }
            permission={notificationPermission}
            refreshKey={healthRefreshKey}
          />
        ) : page?.kind === "threads" ? (
          <ThreadSettings />
        ) : page?.kind === "voice" ? (
          <VoiceSettings computers={voiceComputers} refreshKey={healthRefreshKey} />
        ) : page?.kind === "navigation" ? (
          <NavigationSettings showWide={page.showWide === true} />
        ) : page?.kind === "keyboard" ? (
          <KeyboardSettings demo={offlineDemo} />
        ) : page?.kind === "about" ? (
          <AboutSettings />
        ) : page?.kind === "connect" ? (
          connect === undefined || computers === undefined ? null : (
            <ConnectPanel
              computers={computers}
              connect={connect}
              hosts={hosts}
              notificationStep={
                asksNotifications
                  ? (onDone) => notificationsQuestion({ computers: reachableComputers, onDone })
                  : undefined
              }
              offersProvider={PHONE_OFFERS_PROVIDER}
              onDone={props.onConnected}
              onPairInstead={props.onPairWithCode}
              onOpenComputer={
                props.onOpenPage && ((hostId) => props.onOpenPage?.({ kind: "computer", hostId }))
              }
            />
          )
        ) : page?.kind === "privacy" ? (
          privacyPanel
        ) : page?.kind === "computer" ? (
          pageHost === undefined ? (
            <>
              <Text style={styles.sectionBody}>{MOBILE_COPY.settingsComputerGone}</Text>
              {/* Removing the computer is what empties this page, so what could
                  not be deleted with it is said here: the first page is another
                  screen and never heard of it. */}
              {removalNotices}
            </>
          ) : (
            <ComputerPage
              host={pageHost}
              notices={removalNotices}
              onOpenSection={
                props.onOpenPage &&
                ((section) =>
                  props.onOpenPage?.({ kind: "computer", hostId: pageHost.hostId, section }))
              }
              onPairAgain={props.onAddComputer}
              onRefresh={() => setHealthChecks((count) => count + 1)}
              onRemove={() => removeHost(pageHost.hostId)}
              refreshKey={healthRefreshKey}
              resolveDeviceId={() => deviceIdOf(pageHost)}
              section={page.section}
            />
          )
        ) : (
          <>
            {environment.kind === "mock" ? (
              <ListSection
                footer={t(
                  "This sample workspace lives on this device. Nothing you do here reaches a computer.",
                )}
                testID="mobile-hosts-mock-notice"
              >
                <ListRow
                  detail={environment.label}
                  icon="flask-outline"
                  iconTone={colors.paletteTeal}
                  label={t("Sample workspace")}
                  last
                />
              </ListSection>
            ) : null}
            {props.notice !== undefined ? (
              <Text style={styles.sectionBody}>{tShared(props.notice)}</Text>
            ) : null}
            {hostsError !== undefined ? (
              <Text style={styles.sectionBody}>{tShared(hostsError)}</Text>
            ) : null}
            {removalNotices}
            {/* What needs the person now stays on the first page. These panels
                draw their own layout; the gutter keeps them off the screen edge. */}
            {searching ? null : (
              <View style={styles.gutter}>
                <GuestHubRefusals refused={notAccepted} />
                {offlineDemo ? null : (
                  <NewDevicesPanel
                    computerName={computerName}
                    hostIds={pairedHostIds}
                    refreshKey={props.newDevicesRefreshKey}
                    transports={transports}
                  />
                )}
                {offlineDemo || unlockKey === undefined ? null : (
                  <OwnerAlertsPanel
                    deviceKeyStore={deviceKeyStore}
                    guestHubStore={guestHubStore}
                    refreshKey={ownerRefreshKey}
                    unlockKey={unlockKey}
                  />
                )}
              </View>
            )}
            {hosts.length === 0 && !searching ? (
              <Text style={styles.sectionBody}>{MOBILE_COPY.hostsEmpty}</Text>
            ) : null}
            {computerRows.length === 0 && !offersAdd ? null : (
              <ListSection
                title={MOBILE_COPY.workspaces}
                footer={
                  environment.kind === "live" && computerRows.length > 0 && props.onOpenPage
                    ? t("Choose one for its connection, notifications and access.")
                    : undefined
                }
              >
                {computerRows.map(({ host, section }, index) => {
                  const status = healthByHostId.get(host.hostId);
                  const tone = hostHealthTone(status?.kind ?? "idle");
                  return (
                    <ListRow
                      accessory={props.onOpenPage === undefined ? "none" : "chevron"}
                      detail={
                        section !== undefined
                          ? t`${COMPUTER_SECTIONS[section]} · Managed on this computer`
                          : `${connectionLabel(status?.kind ?? "idle")}${
                              status?.diagnosis
                                ? ` · ${tShared(hostConnectionStoppedAt(status.diagnosis))}`
                                : ""
                            }`
                      }
                      detailTone={tone === "neutral" ? undefined : healthTint[tone]}
                      icon={status?.kind === "stale" ? "time-outline" : "desktop-outline"}
                      iconTone={
                        status?.kind === "stale"
                          ? colors.textSecondary
                          : tone === "neutral"
                            ? colors.paletteBlue
                            : healthTint[tone]
                      }
                      key={host.hostId}
                      label={host.label}
                      last={index === computerRows.length - 1 && !offersAdd}
                      onPress={
                        props.onOpenPage === undefined
                          ? undefined
                          : () =>
                              props.onOpenPage?.({
                                kind: "computer",
                                hostId: host.hostId,
                                ...(section ? { section } : {}),
                              })
                      }
                      testID={`mobile-host-${host.hostId}`}
                    />
                  );
                })}
                {offersAdd ? (
                  <ListRow
                    accessory="none"
                    icon="add-circle-outline"
                    iconTone={colors.paletteGreen}
                    label={MOBILE_COPY.addWorkspace}
                    labelTone={colors.accent}
                    last
                    onPress={props.onAddComputer}
                    testID="mobile-settings-add-computer"
                  />
                ) : null}
              </ListSection>
            )}
            {environment.kind === "live" && hosts.length > 1 && !searching ? (
              <HostFleetUpdates
                computers={hosts.map((host) => ({
                  hostId: host.hostId,
                  hostKeyFingerprint: host.hostKeyFingerprint,
                  hostLabel: host.label,
                  connectionState: healthByHostId.get(host.hostId)?.kind ?? "idle",
                  incompatibleMessage: updateGuidance(healthByHostId.get(host.hostId)),
                  transport: transportForHost(host.hostId),
                  refreshKey: healthRefreshKey,
                }))}
              />
            ) : null}
            {hosts.length < 2 || placementFound === undefined ? null : (
              <ListSection footer={MOBILE_COPY.placementHint}>
                <ChoiceRow
                  label={MOBILE_COPY.placementSection}
                  onSelect={(id) => {
                    if (id !== "") setPlacementHostId(id);
                  }}
                  options={[
                    ...(placement === "" ? [{ id: "", label: MOBILE_COPY.placementChoose }] : []),
                    ...hosts.map((host) => ({ id: host.hostId, label: host.label })),
                  ]}
                  selected={placement}
                  testID="mobile-placement"
                  title={MOBILE_COPY.placementSection}
                />
              </ListSection>
            )}
            {topicGroups.map(({ title, rows }) => (
              <ListSection key={rows[0]?.id} title={title}>
                {rows.map((topic, index) => (
                  <ListRow
                    accessory="chevron"
                    detail={tShared(topic.detail)}
                    icon={topic.icon}
                    iconTone={topic.tone}
                    key={topic.id}
                    label={topic.label}
                    last={index === rows.length - 1}
                    onPress={topic.onPress}
                    testID={`mobile-settings-${topic.id}`}
                    value={topic.value}
                  />
                ))}
              </ListSection>
            ))}
            {searching && nothingFound ? (
              <Text style={styles.sectionBody} testID="mobile-settings-search-none">
                {MOBILE_COPY.settingsSearchNone}
              </Text>
            ) : null}
          </>
        )}
      </KeyboardScroll>
    </ScreenBody>
  );
}

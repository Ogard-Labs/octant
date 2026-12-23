import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { carriedByRelay, hostConnectionStoppedAt } from "@octant/client-runtime";
import { Text } from "../ui/Text";
import { AppearanceBackgroundPanel } from "../appearance/AppearanceBackgroundPanel";
import { NavigationSettings } from "../navigation/NavigationSettings";
import { ConnectPanel } from "../connect/ConnectPanel";
import { PHONE_OFFERS_PROVIDER } from "../connect/phoneConnect";
import { DeviceRevokePanel } from "../approvals/DeviceRevokePanel";
import { MOBILE_COPY, MOBILE_SCREEN_TITLES, mobileHostHealthLabel } from "../copy";
import { useThreadViews } from "../inbox/useThreadViews";
import { useTheme } from "../../design-system";
import { ScreenBody } from "../navigation/ScreenBody";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { forgetPhoneNotificationsForHost } from "../notifications/enablePhoneNotifications";
import { mobileLiveStatusPreferences } from "../notifications/liveStatusPreferences";
import { mobileNotificationPort } from "../notifications/mobileNotificationPort";
import { mobilePushRegistrationBook } from "../notifications/mobilePushRegistrationBook";
import { PushNotificationsPanel } from "../notifications/PushNotificationsPanel";
import { createUnavailableDeviceIntegrityPort } from "../security/deviceIntegrityPort";
import { mobileKeyStorageProtection, mobileScreenshotPrivacy } from "../security/deviceProtection";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { PrivacySecurityPanel } from "../security/PrivacySecurityPanel";
import type { MobileHostHealth } from "../session/MobileHostSessionHub";
import { useMobileSession } from "../session/MobileSessionContext";
import { createMobileHostRemover } from "../session/mobileSessionLifecycle";
import { mobileShareStagingFs } from "../share/mobileShareStaging";
import { clearAllStagedShares } from "../share/shareStagingStore";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import type { MobileIconName } from "../ui/IconButton";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { AccessActivityPanel } from "./AccessActivityPanel";
import { ConnectionHealth, connectionLabel } from "./ConnectionHealth";
import { ConnectorSignInPanel } from "./ConnectorSignInPanel";
import { DesktopSettingsPanel } from "./DesktopSettingsPanel";
import { HostFleetUpdates } from "./HostFleetUpdates";
import { HostUpdatesPanel } from "./HostUpdatesPanel";
import { createExpoPhoneUnlockKey } from "./expoOwnerUnlockPorts";
import { GuestHubRefusals } from "./GuestHubPanel";
import { hostHealthTone } from "./hostHealthTone";
import type { GuestSpokeRefusal } from "./hubGuestFlow";
import { NewDevicesPanel } from "./NewDevicesPanel";
import { OwnerAlertsPanel } from "./OwnerAlertsPanel";
import { PairingPanel, type PairedHost } from "./PairingPanel";
import { RemoveHostPanel } from "./RemoveHostPanel";
import { RelayChoicePanel } from "./RelayChoicePanel";
import { useRelayChoice } from "./useRelayChoice";

function updateGuidance(status: MobileHostHealth | undefined) {
  if (status?.kind !== "incompatible") return undefined;
  return status.diagnosis?.nextSteps.join(" ") ?? status.detail;
}

/** One page of Settings: a paired computer's own, or a topic's. */
export type SettingsPage =
  | { readonly kind: "computer"; readonly hostId: string }
  | { readonly kind: "appearance" }
  | { readonly kind: "navigation" }
  | { readonly kind: "connect" }
  | { readonly kind: "privacy" };

/** What a search of Settings matches besides a row's own name. */
const SETTINGS_WORDS = {
  computer:
    "connection health pairing reconnect updates diagnostics synchronization delivery notifications sign in connectors access activity devices relay remove revoke desktops spend cap recipes",
  usage: "limits plan provider account",
  cloneRepos: "github repository clone",
  appearance: "theme light dark background picture surfaces glass",
  navigation: "tabs right rail sidebar width activity to-dos inbox pull requests threads",
  connect: "sign in away relay remote devices email code",
  privacy:
    "security screenshots app lock after delay grace period timeout switching apps face id touch id fingerprint key storage",
} as const;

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
    resumeHost,
    bridge,
    deviceKeyStore,
    hub,
    guestHubStore,
    transportForHost,
    transports,
    placementHostId,
    setPlacementHostId,
    relayChoices,
    connect,
  } = useMobileSession();
  const offlineDemo = environment.kind === "mock" && environment.offlineDemo;
  const pairedHostIds = useMemo(() => hosts.map((host) => host.hostId), [hosts]);
  const computerName = useCallback(
    (hostId: string) => hosts.find((host) => host.hostId === hostId)?.label ?? "A paired computer",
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
        relayChoices,
        onLastHostRemoved: () => clearAllStagedShares(mobileShareStagingFs),
      }),
    [deviceKeyStore, hub, registry, relayChoices],
  );
  const notificationPermission = mobileNotificationPort;
  const { focus } = useThreadViews();
  const pushRegistrations = mobilePushRegistrationBook();
  const removeHost = useCallback(
    (hostId: string) => {
      setRemoveFailed(false);
      setNotificationKeyKept(false);
      // The computer is asked to drop its registration while the connection
      // still stands, then notifications already shown for it are cleared and
      // the computer is marked forgotten so late alerts are hidden or dropped.
      void forgetPhoneNotificationsForHost({
        hostId,
        permission: notificationPermission,
        book: pushRegistrations,
        liveStatusPreferences: mobileLiveStatusPreferences(),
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
  const authenticator = useMemo(() => createExpoBiometricAuthenticator(), []);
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

  const page = props.entryMode === "manage" ? props.page : undefined;
  const pageHost =
    page?.kind === "computer" ? hosts.find((host) => host.hostId === page.hostId) : undefined;
  const awayChoice = useRelayChoice(relayChoices, pageHost?.origin);
  // Every typed word must be in a row's name or among its topic's words.
  const wanted = search
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  const found = (label: string, words: string) =>
    wanted.every((word) => `${label} ${words}`.toLowerCase().includes(word));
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
          paddingTop: mobileSpacing.sm,
          paddingBottom: mobileSpacing.xl,
        },
        sectionBody: {
          color: colors.textSecondary,
          fontSize: mobileTypography.detail.fontSize,
          lineHeight: 18,
          paddingHorizontal: mobileSpacing.md + mobileSpacing.md,
          marginBottom: mobileSpacing.md,
          width: "100%",
          maxWidth: 720,
          alignSelf: "center",
        },
        gutter: {
          gap: mobileSpacing.md,
          marginBottom: mobileSpacing.sm,
          paddingHorizontal: mobileSpacing.md,
          width: "100%",
          maxWidth: 720,
          alignSelf: "center",
        },
        hostPanels: {
          gap: mobileSpacing.sm,
          paddingHorizontal: mobileSpacing.md,
          width: "100%",
          maxWidth: 720,
          alignSelf: "center",
        },
        awayGap: { height: mobileSpacing.lg },
        hostPanelsTitle: {
          color: colors.textSecondary,
          fontSize: mobileTypography.section.fontSize,
          fontWeight: mobileTypography.section.fontWeight,
        },
      }),
    [colors],
  );

  const removalNotices = (
    <>
      {removeFailed ? (
        <Text style={styles.sectionBody}>{"Couldn't remove that computer. Try again."}</Text>
      ) : null}
      {notificationKeyKept ? (
        <Text style={styles.sectionBody} testID="mobile-notification-key-kept">
          {
            "This phone could not delete its notification key for that computer. Octant will try again the next time it opens."
          }
        </Text>
      ) : null}
      {keyNotDeleted ? (
        <Text style={styles.sectionBody} testID="mobile-host-key-not-deleted">
          {MOBILE_COPY.hostKeyNotDeleted}
        </Text>
      ) : null}
    </>
  );
  const computerRows = hosts.filter((host) => found(host.label, SETTINGS_WORDS.computer));
  const offersAdd =
    props.onAddComputer !== undefined &&
    environment.kind === "live" &&
    found(MOBILE_COPY.addWorkspace, "pair");
  const topics: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly words: string;
    readonly icon: MobileIconName;
    readonly tone: string;
    readonly onPress: (() => void) | undefined;
  }> = [
    {
      id: "usage",
      label: MOBILE_SCREEN_TITLES.usage,
      words: SETTINGS_WORDS.usage,
      icon: "speedometer-outline",
      tone: colors.paletteBlue,
      onPress: hosts.length === 0 ? undefined : props.onOpenUsage,
    },
    {
      id: "clone-repos",
      label: MOBILE_SCREEN_TITLES.cloneRepos,
      words: SETTINGS_WORDS.cloneRepos,
      icon: "git-branch-outline",
      tone: colors.paletteTeal,
      onPress: hosts.length === 0 ? undefined : props.onOpenCloneRepos,
    },
    {
      id: "appearance",
      label: MOBILE_COPY.settingsAppearance,
      words: SETTINGS_WORDS.appearance,
      icon: "color-palette-outline",
      tone: colors.palettePurple,
      onPress:
        offlineDemo || props.onOpenPage === undefined
          ? undefined
          : () => props.onOpenPage?.({ kind: "appearance" }),
    },
    {
      id: "navigation",
      label: "Navigation",
      words: SETTINGS_WORDS.navigation,
      icon: "grid-outline",
      tone: colors.paletteBlue,
      onPress:
        props.onOpenPage === undefined
          ? undefined
          : () => props.onOpenPage?.({ kind: "navigation" }),
    },
    {
      id: "connect",
      label: MOBILE_COPY.settingsConnect,
      words: SETTINGS_WORDS.connect,
      icon: "cloud-outline",
      tone: colors.paletteTeal,
      onPress:
        connect === undefined || props.onOpenPage === undefined
          ? undefined
          : () => props.onOpenPage?.({ kind: "connect" }),
    },
    {
      id: "privacy",
      label: MOBILE_COPY.settingsPrivacy,
      words: SETTINGS_WORDS.privacy,
      icon: "lock-closed-outline",
      tone: colors.paletteOrange,
      onPress:
        offlineDemo || props.onOpenPage === undefined
          ? undefined
          : () => props.onOpenPage?.({ kind: "privacy" }),
    },
  ];
  const topicRows = topics.filter(
    (topic) => topic.onPress !== undefined && found(topic.label, topic.words),
  );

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
                ? (pageHost?.label ?? MOBILE_SCREEN_TITLES.settings)
                : page.kind === "appearance"
                  ? MOBILE_COPY.settingsAppearance
                  : page.kind === "navigation"
                    ? "Navigation"
                    : page.kind === "connect"
                      ? MOBILE_COPY.settingsConnect
                      : MOBILE_COPY.settingsPrivacy
        }
      />
      <ScrollView contentContainerStyle={styles.body} contentInsetAdjustmentBehavior="automatic">
        {props.entryMode !== "manage" ? (
          environment.kind === "mock" ? (
            <ListSection
              footer={
                environment.leaveDemo === undefined
                  ? "Pairing is off in this sample workspace. Leave it to connect a computer."
                  : "Pairing is off in the demo. Leave it to connect your own computer."
              }
              testID="mobile-hosts-mock-notice"
            >
              <ListRow
                icon="qr-code-outline"
                iconTone={colors.paletteBlue}
                label="Pair a computer"
                last={environment.leaveDemo === undefined}
              />
              {environment.leaveDemo === undefined ? null : (
                <ListRow
                  accessory="none"
                  icon="log-out-outline"
                  iconTone={colors.paletteTeal}
                  label="Leave demo and connect"
                  labelTone={colors.accent}
                  last
                  onPress={environment.leaveDemo}
                  testID="mobile-hosts-leave-demo"
                />
              )}
            </ListSection>
          ) : (
            <>
              <View style={styles.gutter}>
                <PairingPanel
                  registry={registry}
                  deviceKeyStore={deviceKeyStore}
                  bridge={bridge}
                  openScanner={props.entryMode === "scan"}
                  {...(environment.kind === "live" && notificationPermission.available
                    ? {
                        notificationStep: (paired: PairedHost) => (
                          <PushNotificationsPanel
                            hostLabel={paired.label}
                            decisionsOnly={focus.decisionsOnly}
                            onRegistrationChange={focus.notifications?.retry}
                            permission={notificationPermission}
                            transport={transportForHost(paired.hostId)}
                            book={pushRegistrations}
                            resolveDeviceId={() =>
                              deviceKeyStore
                                .findByOrigin(paired.origin)
                                .then((found) =>
                                  found?.hostId === paired.hostId ? found.deviceId : undefined,
                                )
                            }
                          />
                        ),
                      }
                    : {})}
                  onApproved={() => {
                    void refreshHosts();
                  }}
                  onPaired={() => {
                    void refreshHosts();
                    props.onPaired();
                  }}
                />
              </View>
              {connect === undefined || props.onOpenPage === undefined ? null : (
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
              )}
            </>
          )
        ) : page?.kind === "appearance" ? (
          <AppearanceBackgroundPanel />
        ) : page?.kind === "navigation" ? (
          <NavigationSettings />
        ) : page?.kind === "connect" ? (
          connect === undefined ? null : (
            <ConnectPanel
              connect={connect}
              hosts={hosts}
              offersProvider={PHONE_OFFERS_PROVIDER}
              onAddComputer={props.onAddComputer}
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
            (() => {
              const host = pageHost;
              const status = healthByHostId.get(host.hostId);
              const transport = transportForHost(host.hostId);
              const relayed = carriedByRelay(
                hub.bridgeForOrigin(host.origin)?.connection()?.session(),
              );
              return (
                <>
                  {environment.kind === "mock" ? (
                    <ListSection
                      footer={MOBILE_COPY.settingsComputerSample}
                      testID={`mobile-settings-computer-${host.hostId}`}
                    >
                      <ListRow
                        detail={mobileHostHealthLabel(status?.kind ?? "idle")}
                        icon="desktop-outline"
                        iconTone={colors.paletteBlue}
                        label={host.label}
                        last
                      />
                    </ListSection>
                  ) : (
                    <ConnectionHealth
                      key={host.keyId}
                      hostId={host.hostId}
                      status={status}
                      through={
                        !relayed || awayChoice === undefined
                          ? undefined
                          : awayChoice.via === "connect"
                            ? "Through Connect"
                            : "Through its public entrance"
                      }
                      transport={transport}
                      refreshKey={healthRefreshKey}
                      onRefresh={() => setHealthChecks((count) => count + 1)}
                      onReconnect={() => resumeHost(host.origin)}
                      onPairAgain={props.onAddComputer}
                    />
                  )}
                  {keyNotDeleted || removeFailed || notificationKeyKept ? removalNotices : null}
                  <View style={styles.hostPanels}>
                    {environment.kind === "live" &&
                    status?.kind === "ready" &&
                    transport !== undefined ? (
                      <>
                        <PushNotificationsPanel
                          key={host.keyId}
                          healthRefreshKey={healthRefreshKey}
                          hostLabel={host.label}
                          decisionsOnly={focus.decisionsOnly}
                          onRegistrationChange={focus.notifications?.retry}
                          permission={notificationPermission}
                          transport={transport}
                          book={pushRegistrations}
                          resolveDeviceId={() =>
                            deviceKeyStore
                              .findByOrigin(host.origin)
                              .then((found) =>
                                found?.hostId === host.hostId ? found.deviceId : undefined,
                              )
                          }
                        />
                        <ConnectorSignInPanel transport={transport} />
                        <DesktopSettingsPanel transport={transport} />
                        <AccessActivityPanel transport={transport} />
                        <DeviceRevokePanel
                          authenticator={authenticator}
                          bridge={hub.bridgeForOrigin(host.origin) ?? bridge}
                          onRevoked={() => {
                            removeHost(host.hostId);
                          }}
                          onRotated={async (result) => {
                            await registry.upsert({
                              ...host,
                              ...(result.keyId === undefined ? {} : { keyId: result.keyId }),
                              credentialGeneration: result.credentialGeneration,
                            });
                            await refreshHosts();
                          }}
                          onSignedOut={async () => {
                            await refreshHosts();
                          }}
                          transport={transport}
                        />
                      </>
                    ) : null}
                    {environment.kind === "live" && status?.kind === "stale" ? (
                      <DeviceRevokePanel
                        authenticator={authenticator}
                        bridge={hub.bridgeForOrigin(host.origin) ?? bridge}
                        transport={transport}
                        onRevoked={() => {
                          removeHost(host.hostId);
                        }}
                      />
                    ) : null}
                    {environment.kind === "live" ? (
                      <HostUpdatesPanel
                        hostId={host.hostId}
                        hostKeyFingerprint={host.hostKeyFingerprint}
                        hostLabel={host.label}
                        connectionState={status?.kind ?? "idle"}
                        incompatibleMessage={updateGuidance(status)}
                        transport={transport}
                        refreshKey={healthRefreshKey}
                      />
                    ) : null}
                  </View>
                  {environment.kind === "live" ? (
                    <>
                      <View style={styles.awayGap} />
                      <RelayChoicePanel
                        choices={relayChoices}
                        connect={connect}
                        onSignIn={
                          props.onOpenPage === undefined
                            ? undefined
                            : () => props.onOpenPage?.({ kind: "connect" })
                        }
                        hostLabel={host.label}
                        origin={host.origin}
                        testIdSuffix={host.hostId}
                      />
                      <View style={styles.hostPanels}>
                        <RemoveHostPanel
                          hostLabel={host.label}
                          onRemove={() => {
                            removeHost(host.hostId);
                          }}
                          testIdSuffix={host.hostId}
                        />
                      </View>
                    </>
                  ) : null}
                </>
              );
            })()
          )
        ) : (
          <>
            {environment.kind === "mock" ? (
              <ListSection
                footer="This sample workspace lives on this phone. Nothing you do here reaches a computer."
                testID="mobile-hosts-mock-notice"
              >
                <ListRow
                  detail={environment.label}
                  icon="flask-outline"
                  iconTone={colors.paletteTeal}
                  label="Sample workspace"
                  last
                />
              </ListSection>
            ) : null}
            {props.notice !== undefined ? (
              <Text style={styles.sectionBody}>{props.notice}</Text>
            ) : null}
            {hostsError !== undefined ? <Text style={styles.sectionBody}>{hostsError}</Text> : null}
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
                    ? "Choose a computer to check connection health."
                    : undefined
                }
              >
                {computerRows.map((host, index) => {
                  const status = healthByHostId.get(host.hostId);
                  const tone = hostHealthTone(status?.kind ?? "idle");
                  return (
                    <ListRow
                      accessory={props.onOpenPage === undefined ? "none" : "chevron"}
                      detail={`${connectionLabel(status?.kind ?? "idle")}${
                        status?.diagnosis ? ` · ${hostConnectionStoppedAt(status.diagnosis)}` : ""
                      }`}
                      detailTone={tone === "neutral" ? undefined : healthTint[tone]}
                      icon="desktop-outline"
                      iconTone={tone === "neutral" ? colors.paletteBlue : healthTint[tone]}
                      key={host.hostId}
                      label={host.label}
                      last={index === computerRows.length - 1 && !offersAdd}
                      onPress={
                        props.onOpenPage === undefined
                          ? undefined
                          : () => props.onOpenPage?.({ kind: "computer", hostId: host.hostId })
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
            {hosts.length === 0 || searching ? null : (
              <ListSection footer={MOBILE_COPY.placementHint} title={MOBILE_COPY.placementSection}>
                {hosts.map((host, index) => (
                  <ListRow
                    accessory={placementHostId === host.hostId ? "check" : "none"}
                    accessibilityLabel={`${host.label}${
                      placementHostId === host.hostId ? `, ${MOBILE_COPY.placementHere}` : ""
                    }`}
                    key={host.hostId}
                    label={host.label}
                    last={index === hosts.length - 1}
                    onPress={() => setPlacementHostId(host.hostId)}
                    testID={`mobile-placement-${host.hostId}`}
                  />
                ))}
              </ListSection>
            )}
            {topicRows.length === 0 ? null : (
              <ListSection title={searching ? undefined : MOBILE_COPY.settingsTopics}>
                {topicRows.map((topic, index) => (
                  <ListRow
                    accessory="chevron"
                    icon={topic.icon}
                    iconTone={topic.tone}
                    key={topic.id}
                    label={topic.label}
                    last={index === topicRows.length - 1}
                    onPress={topic.onPress}
                    testID={`mobile-settings-${topic.id}`}
                  />
                ))}
              </ListSection>
            )}
            {searching && computerRows.length === 0 && topicRows.length === 0 ? (
              <Text style={styles.sectionBody} testID="mobile-settings-search-none">
                {MOBILE_COPY.searchNone}
              </Text>
            ) : null}
          </>
        )}
      </ScrollView>
    </ScreenBody>
  );
}

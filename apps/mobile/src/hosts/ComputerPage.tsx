import { useEffect, useMemo, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { carriedByRelay, readRemoteSessionStanding } from "@octant/client-runtime";
import { space, useTheme } from "../../design-system";
import { STAGE_COLUMN_WIDTH } from "../navigation/columns";
import { DeviceRevokePanel } from "../approvals/DeviceRevokePanel";
import { MOBILE_COPY, mobileHostHealthLabel } from "../copy";
import { useThreadViews } from "../inbox/useThreadViews";
import { mobileNotificationPort } from "../notifications/mobileNotificationPort";
import { mobilePushRegistrationBook } from "../notifications/mobilePushRegistrationBook";
import { useNotifiedHosts } from "../notifications/useNotifiedHosts";
import { PushNotificationsPanel } from "../notifications/PushNotificationsPanel";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { useMobileSession } from "../session/MobileSessionContext";
import type { HeldSetting } from "../settings/settingsTopics";
import type { MobileIconName } from "../ui/IconButton";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { AccessActivityPanel } from "./AccessActivityPanel";
import { ConnectionHealth, ConnectionSummary, updateGuidance } from "./ConnectionHealth";
import { ConnectorSignInPanel } from "./ConnectorSignInPanel";
import { DesktopSettingsPanel } from "./DesktopSettingsPanel";
import type { MobileHostRegistration } from "./HostRegistry";
import { HostUpdatesPanel } from "./HostUpdatesPanel";
import { RemoveHostPanel } from "./RemoveHostPanel";
import { t } from "../language/translate";

/** What a computer's page leads to, one page each, by its title. */
export const COMPUTER_SECTIONS = {
  connection: t("Connection"),
  notifications: t("Notifications"),
  updates: t("Updates"),
  connectors: t("Connector sign-ins"),
  desktops: t("Disposable desktops"),
  activity: t("Access activity"),
  access: t("This phone's access"),
} as const;

export type ComputerSection = keyof typeof COMPUTER_SECTIONS;

/** What a search of Settings finds a computer by, besides its name. */
export const COMPUTER_HOLDS: ReadonlyArray<HeldSetting> = [
  [COMPUTER_SECTIONS.connection, t("health pairing reconnect diagnostics synchronization relay")],
  [COMPUTER_SECTIONS.notifications, t("delivery alerts")],
  [COMPUTER_SECTIONS.updates, "version"],
  [COMPUTER_SECTIONS.connectors, t("connectors sign in")],
  [COMPUTER_SECTIONS.desktops, t("spend cap recipes cloud")],
  [COMPUTER_SECTIONS.activity, "devices"],
  [COMPUTER_SECTIONS.access, t("remove revoke sign out")],
];

export interface ComputerPageProps {
  readonly host: MobileHostRegistration;
  /** One part of the page on its own; absent is the page that lists them. */
  readonly section: ComputerSection | undefined;
  readonly onOpenSection: ((section: ComputerSection) => void) | undefined;
  readonly refreshKey: string;
  readonly onRefresh: () => void;
  readonly onPairAgain: (() => void) | undefined;
  readonly onRemove: () => void;
  readonly resolveDeviceId: () => Promise<string | undefined>;
  /** What a removal that failed left behind. */
  readonly notices: ReactNode;
}

/**
 * One paired computer: whether it answers, first, then a row for each thing
 * that can be set about it, and removing it last. Every panel stood open here
 * one under the other, so the form for cloud desktops filled the middle of a
 * page most people open to see why a computer is away.
 */
export function ComputerPage(props: ComputerPageProps) {
  const { host, section } = props;
  const { environment, health, hub, registry, refreshHosts, resumeHost, bridge, transportForHost } =
    useMobileSession();
  const { focus } = useThreadViews();
  const status = health.find(({ hostId }) => hostId === host.hostId);
  const known = transportForHost(host.hostId);
  const ready = status?.kind === "ready" ? known : undefined;
  const authenticator = useMemo(() => createExpoBiometricAuthenticator(), []);
  const connection = {
    hostId: host.hostId,
    hostLabel: host.label,
    status,
    through: carriedByRelay(hub?.bridgeForOrigin(host.origin)?.connection()?.session())
      ? MOBILE_COPY.settingsComputerRelayed
      : undefined,
    transport: known,
    onReconnect: () => resumeHost(host.origin),
    onPairAgain: props.onPairAgain,
  };
  const sampleStore =
    environment.kind === "mock" && environment.offlineDemo && known
      ? environment.updateRequests?.get(known)
      : undefined;
  if (environment.kind === "mock") {
    if (sampleStore && section === undefined) {
      return <SectionRows {...props} kind={status?.kind} ready={ready} />;
    }
    // A sample never opens another panel or falls through to the device's request store.
    if (!sampleStore || section !== "updates") {
      return <SampleComputer host={host} kind={status?.kind ?? "idle"} />;
    }
  }
  switch (section) {
    case undefined:
      return (
        <>
          <ConnectionSummary
            {...connection}
            onOpenDetails={props.onOpenSection && (() => props.onOpenSection?.("connection"))}
          />
          {props.notices}
          <SectionRows {...props} kind={status?.kind} ready={ready} />
          <RemoveHostPanel
            hostLabel={host.label}
            onRemove={props.onRemove}
            testIdSuffix={host.hostId}
          />
        </>
      );
    case "connection":
      return (
        <ConnectionHealth
          key={host.keyId}
          {...connection}
          onRefresh={props.onRefresh}
          refreshKey={props.refreshKey}
        />
      );
    case "access":
      // A session that ran out can still be ended or revoked from here.
      if (ready === undefined && status?.kind !== "stale") break;
      return (
        <DeviceRevokePanel
          key={host.keyId}
          computer={host.label}
          authenticator={authenticator}
          bridge={hub.bridgeForOrigin(host.origin) ?? bridge}
          onRevoked={props.onRemove}
          {...(ready === undefined
            ? {}
            : {
                onRotated: async (result) => {
                  await registry.upsert({
                    ...host,
                    ...(result.keyId === undefined ? {} : { keyId: result.keyId }),
                    credentialGeneration: result.credentialGeneration,
                  });
                  await refreshHosts();
                },
                onSignedOut: () => refreshHosts(),
              })}
          transport={known}
        />
      );
    case "updates":
      // A computer that is restarting into its new version is away for a while,
      // and this page is where that is followed, with the way back beside it.
      // For one that is too far apart in version, the panel says what to update.
      return (
        <>
          {ready === undefined && status?.kind !== "incompatible" ? (
            <ConnectionSummary {...connection} />
          ) : null}
          <Gutter>
            <HostUpdatesPanel
              {...(sampleStore && { requestStore: sampleStore })}
              connectionState={status?.kind ?? "idle"}
              hostId={host.hostId}
              hostKeyFingerprint={host.hostKeyFingerprint}
              hostLabel={host.label}
              incompatibleMessage={updateGuidance(status)}
              refreshKey={props.refreshKey}
              transport={known}
            />
          </Gutter>
        </>
      );
    case "notifications":
      if (ready === undefined) break;
      return (
        <Gutter>
          <PushNotificationsPanel
            book={mobilePushRegistrationBook()}
            decisionsOnly={focus.decisionsOnly}
            healthRefreshKey={props.refreshKey}
            hostLabel={host.label}
            key={host.keyId}
            onRegistrationChange={focus.notifications?.retry}
            permission={mobileNotificationPort}
            registry={registry}
            resolveDeviceId={props.resolveDeviceId}
            transport={ready}
          />
        </Gutter>
      );
    case "connectors":
      if (ready === undefined) break;
      return (
        <Gutter>
          <ConnectorSignInPanel transport={ready} />
        </Gutter>
      );
    case "desktops":
      if (ready === undefined) break;
      return (
        <Gutter>
          <DesktopSettingsPanel transport={ready} />
        </Gutter>
      );
    case "activity":
      if (ready === undefined) break;
      return (
        <Gutter>
          <AccessActivityPanel transport={ready} />
        </Gutter>
      );
  }
  // The computer went away under an open page: what it is waiting for, and the way back.
  return <ConnectionSummary {...connection} />;
}

/** A row for each part this phone may use now; a computer that is away has few. */
function SectionRows(
  props: Pick<ComputerPageProps, "host" | "onOpenSection" | "refreshKey"> & {
    readonly kind: string | undefined;
    readonly ready: ReturnType<ReturnType<typeof useMobileSession>["transportForHost"]>;
  },
) {
  const { host, kind, onOpenSection, ready, refreshKey } = props;
  const sample = useMobileSession().environment.kind === "mock";
  const { colors } = useTheme();
  // Read from the session, so a phone paired for less is not led to pages it
  // may not use, not even until the answer is there.
  const [person, setPerson] = useState(false);
  useEffect(() => {
    if (ready === undefined) return;
    let live = true;
    void readRemoteSessionStanding(ready).then(
      (standing) => {
        if (live) setPerson(standing.actsAsHostPerson);
      },
      () => {
        if (live) setPerson(false);
      },
    );
    return () => {
      live = false;
    };
  }, [ready]);
  const notified = useNotifiedHosts({ enabled: !sample, refreshKey })?.has(host.hostId);

  const own = ready !== undefined && person;
  const all: ReadonlyArray<{
    readonly section: ComputerSection;
    readonly icon: MobileIconName;
    readonly tone: string;
    readonly shown: boolean;
    readonly value?: string | undefined;
  }> = [
    {
      section: "notifications",
      icon: "notifications-outline",
      tone: colors.paletteOrange,
      shown: ready !== undefined,
      value: notified === undefined ? undefined : notified ? t("On") : t("Off"),
    },
    {
      section: "updates",
      icon: "arrow-up-circle-outline",
      tone: colors.paletteGreen,
      shown: own || ready === undefined,
    },
    { section: "connectors", icon: "key-outline", tone: colors.paletteTeal, shown: own },
    { section: "desktops", icon: "layers-outline", tone: colors.palettePurple, shown: own },
    { section: "activity", icon: "pulse-outline", tone: colors.paletteBlue, shown: own },
    {
      section: "access",
      icon: "phone-portrait-outline",
      tone: colors.paletteBlue,
      shown: ready !== undefined || kind === "stale",
    },
  ];
  const rows = all.filter(({ shown, section }) => shown && (!sample || section === "updates"));
  if (rows.length === 0 || onOpenSection === undefined) return null;
  return (
    <ListSection>
      {rows.map(({ icon, section, tone, value }, index) => (
        <ListRow
          accessibilityLabel={section === "updates" ? t`Updates for ${host.label}` : undefined}
          accessory="chevron"
          icon={icon}
          iconTone={tone}
          key={section}
          label={COMPUTER_SECTIONS[section]}
          last={index === rows.length - 1}
          onPress={() => onOpenSection(section)}
          testID={`mobile-computer-${section}`}
          value={value}
        />
      ))}
    </ListSection>
  );
}

function SampleComputer(props: {
  readonly host: MobileHostRegistration;
  readonly kind: Parameters<typeof mobileHostHealthLabel>[0];
}) {
  const { colors } = useTheme();
  return (
    <ListSection
      footer={MOBILE_COPY.settingsComputerSample}
      testID={`mobile-settings-computer-${props.host.hostId}`}
    >
      <ListRow
        detail={mobileHostHealthLabel(props.kind)}
        icon="desktop-outline"
        iconTone={colors.paletteBlue}
        label={props.host.label}
        last
      />
    </ListSection>
  );
}

const styles = StyleSheet.create({
  gutter: {
    alignSelf: "center",
    gap: space.sm,
    maxWidth: STAGE_COLUMN_WIDTH,
    paddingHorizontal: space.md,
    width: "100%",
  },
});

/** The page's margins, for panels that draw their own surfaces. */
function Gutter(props: { readonly children: ReactNode }) {
  return <View style={styles.gutter}>{props.children}</View>;
}

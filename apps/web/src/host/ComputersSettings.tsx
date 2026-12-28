import type { HostFederationLifecycle } from "@octant/client-runtime/host-federation-lifecycle";
import type { ShellSettings } from "@octant/contracts/shell";
import { useContext, useRef, useState, type ComponentProps, type ReactNode } from "react";
import {
  OctantConnect,
  OctantConnectElsewhere,
  type OctantConnectOptions,
  type OctantConnectParts,
} from "../connect/OctantConnectSettings";
import { PrepareShutdownContext } from "../environment/threadMove/prepareShutdownContext";
import {
  SettingAnchor,
  SettingRow,
  SettingsEmptyRow,
  SettingsSection,
  afterSettingsReveal,
  useRevealedFocus,
} from "../settings/primitives";
import { ServerAccess, type ServerAccessParts } from "../settings/ServerProjectsSettings";
import { SettingsPageTabs } from "../settings/SettingsPageTabs";
import { SHIELD_SERVERS_INTRO } from "../settings/ShieldServersSettings";
import type {
  HubAdministrationBridge,
  OwnerUnlockBridge,
  PairedComputersBridge,
  RemoteAccessAdministrationBridge,
} from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { AccessActivitySection, type AccessActivitySettings } from "./AccessActivitySection";
import { BrowserHubSection } from "./BrowserHubSection";
import {
  FederatedHostsLifecyclePanel,
  useLifecycleSnapshots,
} from "./FederatedHostsLifecyclePanel";
import { HubSettingsSection } from "./HubSettingsSection";
import { MachineConnectionsMap } from "./MachineConnectionsMap";
import { PairedComputersParts, type PairedComputerParts } from "./PairedComputersSettingsSection";
import { PhoneNotificationDevices } from "./PhoneNotificationSettings";
import { PublicEntrancePointer } from "./PublicEntrancePointer";
import { RemoteAccess, type RemoteAccessOptions, type RemoteAccessParts } from "./RemoteAccess";
import { ThreadPlacementSettings } from "./ThreadPlacementSettings";
import { ThreadPlacementContext } from "./useThreadPlacement";

/**
 * Settings › Computers & devices: one list of everything this computer knows,
 * then adding to it, how others reach this computer, and what goes on between
 * them. Each part keeps its own state and hands over its pieces, so the list
 * holds a row from each and a paired computer that is on Octant Connect too
 * stands there once.
 */
export interface ComputersSettingsProps {
  readonly focusedSetting?: string | undefined;
  /** A client window that Octant manages: devices and hubs are set up in the Octant app. */
  readonly managedInOctant?: boolean | undefined;
  /** This computer's own remote access; absent in a paired browser. */
  readonly administration?: RemoteAccessAdministrationBridge | undefined;
  /** The hub role and hub membership; absent unless this is a local window. */
  readonly hub?: HubAdministrationBridge | undefined;
  /** This Mac's unlock key, made when joining a hub as an owner; absent outside the desktop app. */
  readonly ownerUnlock?: OwnerUnlockBridge | undefined;
  /** Pairing this desktop app with another computer; absent outside the desktop app. */
  readonly pairedComputers?: PairedComputersBridge | undefined;
  /** The computers a browser is connected to, which has no list of its own pairings. */
  readonly connectedComputers?: HostFederationLifecycle | undefined;
  /** This computer's checkout and folder Projects by id, which the hub grant's Act item can name. */
  readonly projectNames?: ReadonlyMap<string, string> | undefined;
  readonly settings: Pick<ShellSettings, "pairedDeviceLifetime" | "userProfile">;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
  readonly newDeviceAlerts?: RemoteAccessOptions["newDeviceAlerts"];
  readonly accessActivity?: AccessActivitySettings | undefined;
  readonly connectOptions: Pick<
    OctantConnectOptions,
    "addComputerThroughConnect" | "externalUrlHost" | "publicLinks"
  >;
  readonly servers: Omit<ComponentProps<typeof ServerAccess>, "children" | "focusedSetting">;
  /** Choosing what to set up; it stands here only until something is paired. */
  readonly guide: ReactNode;
  readonly publicLinks?: ReactNode;
  readonly sync: ReactNode;
  readonly agentAccess: ReactNode;
  readonly onOpenExperimental: () => void;
  /** Reads the clock so a test can freeze what is recent. */
  readonly now?: (() => number) | undefined;
}

const TITLE = "Your computers and devices";
const TABS_LABEL = "Parts of Computers & devices";
/** Being on a list is not being let in, so the page says what each row's word means. */
const WORDS =
  "Paired means it may connect. Listed on Octant Connect means only that it is signed in to your account there. A server is one your agents reach over SSH.";

const GUIDE_LINKS: ReadonlySet<string | undefined> = new Set([
  "remote-setup-checks",
  "tailscale-setup",
  "cloudflare-setup",
]);

export default function ComputersSettings(props: ComputersSettingsProps) {
  return (
    <ServerAccess {...props.servers} focusedSetting={props.focusedSetting}>
      {(servers) =>
        props.administration === undefined || props.managedInOctant === true ? (
          <FromElsewhere {...props} servers={servers} />
        ) : (
          <OnThisComputer {...props} administration={props.administration} servers={servers} />
        )
      }
    </ServerAccess>
  );
}

type PageProps = Omit<ComputersSettingsProps, "servers"> & {
  readonly servers: ServerAccessParts;
};

function OnThisComputer(
  props: PageProps & { readonly administration: RemoteAccessAdministrationBridge },
) {
  const { focusedSetting, hub, now, pairedComputers } = props;
  const [pairingTargetName, setPairingTargetName] = useState<string>();
  const [searchRequests, setSearchRequests] = useState(0);
  const startPairing = (name: string | undefined) => {
    setPairingTargetName(name);
    if (name === undefined) setSearchRequests((before) => before + 1);
    const code = document.querySelector<HTMLElement>(
      '[data-setting-id="paired-computers-code"] input',
    );
    // The map it is asked from stands on another tab than the field.
    if (code !== null) afterSettingsReveal(code, () => code.focus());
  };
  const page = (
    remote: RemoteAccessParts,
    connect: OctantConnectParts | undefined,
    computers: PairedComputerParts | undefined,
  ) => (
    <Layout
      {...props}
      computers={computers}
      connect={connect}
      onStartPairing={computers === undefined ? undefined : startPairing}
      remote={remote}
    />
  );
  const withComputers = (remote: RemoteAccessParts, connect: OctantConnectParts | undefined) =>
    pairedComputers === undefined ? (
      page(remote, connect, undefined)
    ) : (
      <PairedComputersParts
        bridge={pairedComputers}
        searchRequests={searchRequests}
        {...(pairingTargetName === undefined ? {} : { pairingTargetName })}
      >
        {(computers) => page(remote, connect, computers)}
      </PairedComputersParts>
    );
  return (
    <RemoteAccess
      bridge={props.administration}
      focusedSetting={focusedSetting}
      newDeviceAlerts={props.newDeviceAlerts}
      now={now}
      onPairedDeviceLifetimeChange={(pairedDeviceLifetime) =>
        props.onSettingsChange({ pairedDeviceLifetime })
      }
      pairedDeviceLifetime={props.settings.pairedDeviceLifetime}
    >
      {(remote) =>
        hub === undefined ? (
          withComputers(remote, undefined)
        ) : (
          <OctantConnect
            {...props.connectOptions}
            focusedSetting={focusedSetting}
            hub={hub}
            now={now}
            onSettingsChange={props.onSettingsChange}
            settings={props.settings}
          >
            {(connect) => withComputers(remote, connect)}
          </OctantConnect>
        )
      }
    </RemoteAccess>
  );
}

const NOT_PAIRED = () => undefined;

function Layout(
  props: PageProps & {
    readonly administration: RemoteAccessAdministrationBridge;
    readonly remote: RemoteAccessParts;
    readonly connect: OctantConnectParts | undefined;
    readonly computers: PairedComputerParts | undefined;
    /** Names the computer to pair with, or looks for the ones on the tailnet. */
    readonly onStartPairing: ((name: string | undefined) => void) | undefined;
  },
) {
  const { administration, computers, connect, focusedSetting, hub, remote, servers } = props;
  const list = useRef<HTMLDivElement>(null);
  useRevealedFocus(list, focusedSetting === "computers-list");
  const [linkRevision, setLinkRevision] = useState(0);
  const [hubRevision, setHubRevision] = useState(0);
  const paired = (remote.pairedDevices ?? 0) + (computers?.count ?? 0);
  const listed = connect?.list?.count ?? 0;
  const nameOfPaired = computers?.nameOfHost ?? NOT_PAIRED;
  const known =
    remote.pairedDevices !== undefined &&
    (computers === undefined || computers.count !== undefined);
  const { onStartPairing } = props;
  return (
    <section
      aria-label="Computers & devices"
      className="settings-section settings-section-stack"
      id="settings-remote-access"
    >
      <SettingsPageTabs
        label={TABS_LABEL}
        onEveryTab={
          <>
            {remote.pausedAlert}
            {connect?.accept}
          </>
        }
        tabs={[
          {
            id: "devices",
            label: "Devices",
            content: (
              <>
                <SettingsSection description={WORDS} title={TITLE}>
                  {remote.newDevices}
                  <div
                    className="setgroup"
                    data-setting-id="computers-list"
                    ref={list}
                    tabIndex={-1}
                  >
                    {remote.rows}
                    {computers?.rows((hostId) => connect?.list?.onConnect(hostId, nameOfPaired))}
                    {connect?.list?.rows(nameOfPaired)}
                    {servers.rows("Server")}
                    {remote.pairedDevices === undefined && remote.status?.enabled === false ? (
                      <SettingsEmptyRow>
                        Devices paired earlier show here once the remote listener is on.
                      </SettingsEmptyRow>
                    ) : known && paired + listed + (servers.count ?? 0) === 0 ? (
                      <SettingsEmptyRow>Nothing is paired with this computer yet.</SettingsEmptyRow>
                    ) : null}
                    {remote.revokeAll}
                  </div>
                  {remote.feedback}
                  {computers?.feedback}
                  {connect?.list?.problem}
                  {connect?.list?.question}
                </SettingsSection>
                {(known && paired + listed === 0) || GUIDE_LINKS.has(focusedSetting)
                  ? props.guide
                  : null}
                {remote.pair}
                {computers === undefined ? null : (
                  <SettingsSection title="Other computers">
                    <div className="setgroup">{computers.pairing}</div>
                    {computers.pairingFeedback}
                  </SettingsSection>
                )}
                <ServerSetUp servers={servers} />
              </>
            ),
          },
          {
            id: "connections",
            label: "Connections",
            content: (
              <>
                {remote.listener}
                {connect?.section}
                <PublicEntrancePointer hub={hub} onOpen={props.onOpenExperimental} />
                {props.publicLinks}
                {hub === undefined && computers === undefined ? null : (
                  <MachineConnectionsMap
                    connectReach={connect?.list?.reach}
                    hub={hub}
                    hubRevision={hubRevision}
                    listenerStatus={remote.status}
                    onLinksChanged={() => setLinkRevision((before) => before + 1)}
                    pairedAt={computers?.pairedAt}
                    onStartDirectPairing={
                      onStartPairing === undefined
                        ? undefined
                        : (node) => onStartPairing(node?.displayName)
                    }
                  />
                )}
                {hub === undefined ? null : (
                  <HubSettingsSection
                    hub={hub}
                    linkRevision={linkRevision}
                    onHubStatusChanged={() => setHubRevision((before) => before + 1)}
                    pairing={administration}
                    {...(props.ownerUnlock === undefined ? {} : { ownerUnlock: props.ownerUnlock })}
                    {...(props.projectNames === undefined
                      ? {}
                      : { projectNames: props.projectNames })}
                  />
                )}
              </>
            ),
          },
          {
            id: "sync",
            label: "Sync & activity",
            content: (
              <>
                {props.sync}
                <WhereWorkRuns choosesComputer={computers !== undefined} />
                <AccessActivitySection accessActivity={props.accessActivity} />
                <PhoneNotificationDevices hub={hub} />
                {props.agentAccess}
              </>
            ),
          },
        ]}
      />
    </section>
  );
}

/** Adding servers and Projects on them; the servers themselves stand in the list. */
function ServerSetUp({ servers }: { readonly servers: ServerAccessParts }) {
  return (
    <>
      {servers.frame(
        <SettingsSection description={SHIELD_SERVERS_INTRO} title="Your servers">
          {servers.state ?? <div className="setgroup">{servers.setup}</div>}
          {servers.sheets}
        </SettingsSection>,
      )}
      {servers.projects}
    </>
  );
}

/** Which computer takes new work, and moving work away before this one is turned off. */
function WhereWorkRuns(props: { readonly choosesComputer: boolean }) {
  const prepareShutdown = useContext(PrepareShutdownContext);
  const placement = useContext(ThreadPlacementContext);
  const shutdownRow =
    prepareShutdown === undefined ? undefined : (
      <SettingRow
        description="Move idle threads to another computer before you turn this one off."
        label="Prepare to shut down"
        scope="host"
        settingId="prepare-shutdown"
      >
        <OctantButton onClick={prepareShutdown} size="sm" type="button" variant="secondary">
          Prepare…
        </OctantButton>
      </SettingRow>
    );
  return props.choosesComputer && placement ? (
    <ThreadPlacementSettings extraRow={shutdownRow} />
  ) : shutdownRow === undefined ? null : (
    <SettingsSection title="Before you shut down">
      <div className="setgroup">{shutdownRow}</div>
    </SettingsSection>
  );
}

function UntilPaired(props: {
  readonly lifecycle: HostFederationLifecycle;
  readonly children: ReactNode;
}) {
  const paired = useLifecycleSnapshots(props.lifecycle).some(({ kind }) => kind === "remote");
  return paired ? null : props.children;
}

/** The listener, its pairing and its pause: rows only a window on the computer itself draws. */
function isListenerLink(setting: string | undefined): boolean {
  return setting?.startsWith("remote-") === true && !GUIDE_LINKS.has(setting);
}

/** A paired browser, or a window Octant manages: what can be seen and done from there. */
function FromElsewhere(props: PageProps) {
  const { connectedComputers, managedInOctant, servers } = props;
  const serverRows = (servers.count ?? 0) === 0 ? null : servers.rows("Server");
  return (
    <section
      aria-label="Computers & devices"
      className="settings-section settings-section-stack"
      id="settings-remote-access"
    >
      {managedInOctant === true ? (
        <p className="settings-managed-in-octant">
          Managed in Octant. Remote access, paired computers, Octant Connect and hubs are set up in
          the Octant app.
        </p>
      ) : null}
      <SettingsPageTabs
        label={TABS_LABEL}
        tabs={[
          {
            id: "devices",
            label: "Devices",
            content: (
              <>
                {connectedComputers !== undefined ? (
                  <FederatedHostsLifecyclePanel lifecycle={connectedComputers}>
                    {serverRows === null ? null : <div className="setgroup">{serverRows}</div>}
                  </FederatedHostsLifecyclePanel>
                ) : (
                  <SettingsSection title={TITLE}>
                    <div className="setgroup">
                      {serverRows ?? <SettingsEmptyRow>No servers registered.</SettingsEmptyRow>}
                    </div>
                  </SettingsSection>
                )}
                {managedInOctant === true ? null : (
                  <>
                    {connectedComputers === undefined || GUIDE_LINKS.has(props.focusedSetting) ? (
                      props.guide
                    ) : (
                      <UntilPaired lifecycle={connectedComputers}>{props.guide}</UntilPaired>
                    )}
                    <BrowserHubSection hubAdministration={props.hub} />
                  </>
                )}
                <ServerSetUp servers={servers} />
              </>
            ),
          },
          ...(managedInOctant === true && (props.publicLinks ?? null) === null
            ? []
            : [
                {
                  id: "connections",
                  label: "Connections",
                  content: (
                    <>
                      {managedInOctant === true ? null : (
                        <>
                          <SettingAnchor
                            focused={isListenerLink(props.focusedSetting)}
                            settingId="remote-listener"
                          >
                            <SettingsSection title="Remote listener">
                              <p className="settings-section-line">
                                Turn on the remote listener and pair devices on the computer running
                                Octant, in the Octant desktop app or with the{" "}
                                <code>octant pair</code> and <code>octant auth</code> commands.
                              </p>
                            </SettingsSection>
                          </SettingAnchor>
                          <OctantConnectElsewhere />
                        </>
                      )}
                      {props.publicLinks}
                    </>
                  ),
                },
              ]),
          {
            id: "sync",
            label: managedInOctant === true ? "Sync" : "Sync & activity",
            content: (
              <>
                {props.sync}
                {managedInOctant === true ? null : (
                  <>
                    <AccessActivitySection accessActivity={props.accessActivity} />
                    {props.agentAccess}
                  </>
                )}
              </>
            ),
          },
        ]}
      />
    </section>
  );
}

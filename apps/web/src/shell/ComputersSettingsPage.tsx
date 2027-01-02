import {
  AgentAccessResult,
  decodeAgentAccessCommand,
  decodeHostAnswer,
  type SettingsDeepLink,
  type SettingsSettingId,
} from "@octant/contracts";
import { AgentAccessSettingsSection } from "../agentAccess/AgentAccessSettingsSection";
import type { ChangeNoticeLocalActions } from "../host/ChangeNotices";
import ComputersSettings from "../host/ComputersSettings";
import { octantHarnessControl } from "../settings/harness/harnessPage";
import { PublicLinkSettings } from "../settings/PublicLinkSettings";
import { RemoteSetupGuide, type RemoteSetupIntent } from "../settings/RemoteSetupGuide";
import { SyncSettingsSection } from "../settings/SyncSettingsSection";
import { SettingsSection } from "../settings/primitives";
import { settingId } from "../settings/registry";
import {
  agentAccessAdministrationOf,
  hubAdministrationOf,
  pairedComputersOf,
  remoteAccessAdministrationOf,
  type AgentAccessAdministrationBridge,
  type OctantHostBridge,
  type RemoteAccessAdministrationBridge,
} from "./hostBridge";
import type { SettingsViewProps } from "./SettingsView";

const NO_PROJECT_NAMES: ReadonlyMap<string, string> = new Map();

/** Where the guide's next step stands on this page. */
const NEXT_STEP: Readonly<Record<RemoteSetupIntent, SettingsSettingId>> = {
  "control-host": settingId("remote-listener"),
  "server-command": settingId("shield-servers-add"),
  "server-folder": settingId("server-projects"),
};

/** Settings › Computers & devices as this window can show it. */
export default function ComputersSettingsPage(props: {
  readonly view: SettingsViewProps;
  readonly focusedSetting: SettingsSettingId | undefined;
  readonly onApplyDeepLink: (link: SettingsDeepLink) => void;
}) {
  const { focusedSetting, view } = props;
  const { hostBridge } = view;
  const managedInOctant = hostBridge?.managedInOctant === true;
  const administration = managedInOctant ? undefined : remoteAccessAdministrationOf(hostBridge);
  const agentAccessAdministration = agentAccessAdministrationOf(hostBridge);
  const open = (setting: SettingsSettingId) =>
    props.onApplyDeepLink({ section: "remote-access", setting });
  return (
    <ComputersSettings
      accessActivity={
        view.accessActivity === undefined
          ? undefined
          : {
              ...view.accessActivity,
              ...changeNoticeLocalActionsOf(hostBridge, administration, agentAccessAdministration),
            }
      }
      administration={administration}
      agentAccess={
        <AgentAccessSettingsSection
          {...(agentAccessAdministration === undefined
            ? {}
            : { administration: agentAccessAdministration })}
          {...(view.agentGrantClient === undefined ? {} : { client: view.agentGrantClient })}
          endpoints={{
            ...(view.serverUrl === undefined ? {} : { loopbackUrl: view.serverUrl }),
            ...(administration === undefined
              ? {}
              : { readListener: administration.getPrivateListenerStatus }),
          }}
          projectNames={view.projectNames ?? NO_PROJECT_NAMES}
        />
      }
      connectOptions={{
        addComputerThroughConnect: hostBridge?.addComputerThroughConnect,
        externalUrlHost: hostBridge,
        publicLinks: view.canvasClient,
      }}
      connectedComputers={view.hostFederationLifecycle}
      focusedSetting={focusedSetting}
      guide={
        <RemoteSetupGuide
          canConfigureHost={administration !== undefined}
          checks={view.serverProjectsClient}
          externalUrlHost={hostBridge}
          focusedSetting={focusedSetting}
          onContinue={(intent) => open(NEXT_STEP[intent])}
          onOpenConnect={
            administration === undefined ? undefined : () => open(settingId("connect-address"))
          }
          readHostStatus={administration?.getPrivateListenerStatus}
          servers={view.shieldServersClient}
        />
      }
      hub={managedInOctant ? undefined : hubAdministrationOf(hostBridge)}
      managedInOctant={managedInOctant}
      newDeviceAlerts={view.newDeviceAlertsClient}
      onOpenExperimental={() =>
        props.onApplyDeepLink({
          section: "experimental",
          setting: settingId("hub-public-entrance"),
        })
      }
      onSettingsChange={view.onSettingsChange}
      pairedComputers={pairedComputersOf(hostBridge)}
      publicLinks={
        view.canvasClient?.publicLinkSettings === undefined ? null : (
          <SettingsSection title="Public links">
            <div className="setgroup">
              <PublicLinkSettings
                client={view.canvasClient}
                externalUrlHost={hostBridge}
                focusedSetting={focusedSetting}
              />
            </div>
          </SettingsSection>
        )
      }
      servers={{
        harness: octantHarnessControl({
          settings: view.settings,
          save: view.onSettingsChange,
          providers: view.providerController,
        }),
        cloudMachineProvisioningEnabled: view.settings.cloudMachineProvisioningEnabled,
        checkoutProjectId: view.checkoutProjectId,
        folderProjectId: view.folderProjectId,
        ...(view.folderSettings?.settings?.defaultStrict === undefined
          ? {}
          : { workStrict: view.folderSettings.settings.defaultStrict }),
        ...(view.onOpenServerProject === undefined
          ? {}
          : { onOpenServerProject: view.onOpenServerProject }),
        ...(view.onOpenRelayedServerProjectPreview === undefined
          ? {}
          : { onOpenRelayedPreview: view.onOpenRelayedServerProjectPreview }),
        ...(view.projectTerminalClient === undefined
          ? {}
          : { terminalClient: view.projectTerminalClient }),
        ...(view.projectActionStoragePrefix === undefined
          ? {}
          : { actionStoragePrefix: view.projectActionStoragePrefix }),
        onOpenPrivateNetworkGuide: () => open(settingId("remote-setup-checks")),
        projectNames: view.projectNames ?? NO_PROJECT_NAMES,
        projects: view.serverProjectsClient,
        servers: view.shieldServersClient,
      }}
      settings={view.settings}
      sync={
        <SyncSettingsSection
          client={view.replicaStoreSettingsClient}
          connect={managedInOctant ? undefined : hubAdministrationOf(hostBridge)}
          focusedSetting={focusedSetting}
          folderBrowse={view.folderBrowseClient}
          membership={view.replicaMembershipClient}
          onOpenConnect={() => open(settingId("connect-address"))}
          status={view.replicaSyncStatusClient}
        />
      }
    />
  );
}

/**
 * A desktop window's own key, device and grant controls for a change notice:
 * the host takes these from a window only with the desktop bridge's secret,
 * which the desktop adds and a renderer never holds. Absent elsewhere, where
 * a window's notice routes refuse them.
 */
function changeNoticeLocalActionsOf(
  hostBridge: OctantHostBridge | undefined,
  administration:
    | Pick<RemoteAccessAdministrationBridge, "revokeRemoteDevice" | "undoAccessChangeNotice">
    | undefined,
  agentAccess: AgentAccessAdministrationBridge | undefined,
): { readonly localActions?: ChangeNoticeLocalActions } {
  if (hostBridge === undefined || administration === undefined || agentAccess === undefined) {
    return {};
  }
  // An older build's bridge has no Undo; it stays absent so the action
  // refuses rather than removing the key outright.
  const undoAccessChangeNotice = administration.undoAccessChangeNotice;
  return {
    localActions: {
      ...(undoAccessChangeNotice === undefined ? {} : { undoAccessChangeNotice }),
      revokeDevice: (deviceId) => administration.revokeRemoteDevice(deviceId),
      endAgentGrant: async (grantId) => {
        const answer = await agentAccess.agentAccessRequest({
          kind: "command",
          command: decodeAgentAccessCommand({
            kind: "revoke",
            grantId,
            stopRunningTurns: false,
          }),
        });
        const result = decodeHostAnswer(AgentAccessResult)(answer.body);
        if (result.kind === "refused") throw new Error(result.message);
      },
    },
  };
}

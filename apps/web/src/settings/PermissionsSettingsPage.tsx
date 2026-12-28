import type { SettingsDeepLink, SettingsSettingId } from "@octant/contracts";
import type { SettingsViewProps } from "../shell/SettingsView";
import { BlockedToolsSettings } from "./BlockedToolsSettings";
import { ProtectedFilesSettings } from "./ProtectedFilesSettings";
import { SafeNetworksSettings } from "./SafeNetworksSettings";
import { SandboxRestrictionsSettings } from "./SandboxRestrictionsSettings";
import { ServerPermissionsSettings } from "./ShieldServersSettings";
import { WhatYouAllowedSettings } from "./WhatYouAllowedSettings";
import { settingId } from "./registry";

const NO_PROJECT_NAMES: ReadonlyMap<string, string> = new Map();

/**
 * Settings › Permissions: what a person has already allowed, then what agents
 * may never touch, where they may reach, what they may do on a server, and
 * last the protections Strict holds a thread to.
 */
export function PermissionsSettingsPage(props: {
  readonly view: SettingsViewProps;
  readonly focusedSetting: SettingsSettingId | undefined;
  readonly onApplyDeepLink: (link: SettingsDeepLink) => void;
}) {
  const { focusedSetting, onApplyDeepLink, view } = props;
  const projectNames = view.projectNames ?? NO_PROJECT_NAMES;
  return (
    <div className="settings-section-stack" id="settings-permissions">
      <WhatYouAllowedSettings
        extensionClient={view.extensionClient}
        focusedSetting={focusedSetting}
        onOpenBrowser={() =>
          onApplyDeepLink({ section: "browser", setting: settingId("browser-session-permissions") })
        }
        onOpenComputerUse={() =>
          onApplyDeepLink({
            section: "computer-use",
            setting: settingId("computer-use-remembered-apps"),
          })
        }
        onSettingsChange={view.onSettingsChange}
        projectNames={projectNames}
        settings={view.settings}
      />
      <ProtectedFilesSettings client={view.protectedFilesClient} focusedSetting={focusedSetting} />
      <BlockedToolsSettings client={view.blockedToolsClient} focusedSetting={focusedSetting} />
      <SafeNetworksSettings
        client={view.safeNetworksClient}
        focusedSetting={focusedSetting}
        projectNames={projectNames}
      />
      <ServerPermissionsSettings
        client={view.shieldServersClient}
        focusedSetting={focusedSetting}
        onOpenServers={() =>
          onApplyDeepLink({ section: "remote-access", setting: settingId("shield-servers-list") })
        }
      />
      <SandboxRestrictionsSettings
        client={view.sandboxRestrictionsClient}
        focusedSetting={focusedSetting}
        initialScope={view.sandboxInitialScope}
        onOpenStrict={() =>
          onApplyDeepLink({ section: "threads", setting: settingId("checkout-strict") })
        }
        scopes={view.sandboxScopes}
      />
    </div>
  );
}

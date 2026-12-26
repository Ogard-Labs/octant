import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { ShellSettings } from "@octant/contracts/shell";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { BuiltInBoatCloudMachineRow } from "./BuiltInFeatureSwitches";
import { SettingRow, SettingsSection } from "./primitives";
import { settingId } from "./registry";
import { WorkflowsSwitchRow } from "./WorkflowsSettings";

export function ExperimentalSettings(props: {
  readonly settings: ShellSettings;
  readonly extensionClient?: ExtensionClient | undefined;
  readonly onOpenWorkflowHistory: (() => void) | undefined;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
  readonly focusedSetting: string | undefined;
}) {
  const { focusedSetting } = props;
  return (
    <>
      <SettingsSection title="Workspace">
        <div className="setgroup">
          <SettingRow
            description="Reserve a private identity for Navigator on this computer."
            focused={focusedSetting === settingId("bots")}
            label="Bots"
            more="This early experiment keeps the same identity when you turn it off and back on. It doesn't move your conversation or run jobs."
            scope="host"
            settingId="bots"
          >
            <OctantSwitch
              checked={props.settings.botsEnabled}
              label="Bots"
              onCheckedChange={(botsEnabled) => props.onSettingsChange({ botsEnabled })}
            />
          </SettingRow>
          <WorkflowsSwitchRow
            focused={focusedSetting === settingId("workflows")}
            onOpenWorkflowHistory={props.onOpenWorkflowHistory}
            onSettingsChange={props.onSettingsChange}
            settings={props.settings}
          />
          <SettingRow
            description="Group open threads into folders across Projects."
            focused={
              focusedSetting === settingId("thread-folders") ||
              (!props.settings.threadFoldersEnabled &&
                focusedSetting?.startsWith("thread-folders-") === true)
            }
            label="Thread folders"
            more="Turning this off hides the Folders arrangement and keeps your saved folders on disk."
            scope="host"
            settingId="thread-folders"
          >
            <OctantSwitch
              checked={props.settings.threadFoldersEnabled}
              label="Thread folders"
              onCheckedChange={(threadFoldersEnabled) =>
                props.onSettingsChange({ threadFoldersEnabled })
              }
            />
          </SettingRow>
          {props.settings.threadFoldersEnabled ? (
            <>
              <SettingRow
                description="Allow agents to read open thread metadata and propose folder groupings for approval."
                focused={focusedSetting === settingId("thread-folders-agent-proposals")}
                label="Let agents propose folders"
                scope="host"
                settingId="thread-folders-agent-proposals"
              >
                <OctantSwitch
                  checked={props.settings.threadFoldersAgentProposalsEnabled}
                  label="Let agents propose folders"
                  onCheckedChange={(threadFoldersAgentProposalsEnabled) =>
                    props.onSettingsChange({ threadFoldersAgentProposalsEnabled })
                  }
                />
              </SettingRow>

              <SettingRow
                description="File newly created threads that match an enabled folder rule."
                focused={focusedSetting === settingId("thread-folders-auto-file")}
                label="Auto-file new threads"
                more="Rules never move pinned threads or overwrite manual filing."
                scope="host"
                settingId="thread-folders-auto-file"
              >
                <OctantSwitch
                  checked={props.settings.threadFoldersAutoFileEnabled}
                  label="Auto-file new threads"
                  onCheckedChange={(threadFoldersAutoFileEnabled) =>
                    props.onSettingsChange({ threadFoldersAutoFileEnabled })
                  }
                />
              </SettingRow>
            </>
          ) : null}
        </div>
      </SettingsSection>
      <SettingsSection title="Browser and cloud">
        <div className="setgroup">
          <SettingRow
            description="Let agents use forms that websites offer as tools (WebMCP)."
            focused={focusedSetting === settingId("browser-page-tools")}
            label="Browser page tools"
            more="A page can allow a tool to submit a form automatically. Ordinary Browser actions remain available when this is off."
            scope="host"
            settingId="browser-page-tools"
          >
            <OctantSwitch
              checked={props.settings.browserPageToolsEnabled}
              label="Browser page tools"
              onCheckedChange={(browserPageToolsEnabled) =>
                props.onSettingsChange({ browserPageToolsEnabled })
              }
            />
          </SettingRow>
          <SettingRow
            description="Create computers in your own cloud account, where charges may apply."
            focused={focusedSetting === settingId("cloud-machine-provisioning")}
            label="Cloud machine provisioning"
            more="Manage them in Computers & devices under Your servers. Turning this off still lets you use and remove existing machines."
            scope="host"
            settingId="cloud-machine-provisioning"
          >
            <OctantSwitch
              checked={props.settings.cloudMachineProvisioningEnabled}
              label="Cloud machine provisioning"
              onCheckedChange={(cloudMachineProvisioningEnabled) =>
                props.onSettingsChange({ cloudMachineProvisioningEnabled })
              }
            />
          </SettingRow>
          <BuiltInBoatCloudMachineRow
            client={props.extensionClient}
            focusedSetting={focusedSetting}
          />
        </div>
      </SettingsSection>
    </>
  );
}

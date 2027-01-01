import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { ShellSettings } from "@octant/contracts/shell";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { BuiltInBoatCloudMachineRow } from "./BuiltInFeatureSwitches";
import type { OctantHarnessControl } from "./harness/harnessPage";
import { HarnessSwitchRow } from "./harness/HarnessSwitchRow";
import { SettingRow, SettingsSection } from "./primitives";
import { settingId } from "./registry";
import { WorkflowsSwitchRow } from "./WorkflowsSettings";

export function ExperimentalSettings(props: {
  readonly settings: ShellSettings;
  readonly extensionClient?: ExtensionClient | undefined;
  readonly onOpenWorkflowHistory: (() => void) | undefined;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
  readonly harness: OctantHarnessControl;
  /** Opens Octant Harness's own page; absent while Settings doesn't list it. */
  readonly onOpenHarness: (() => void) | undefined;
  readonly focusedSetting: string | undefined;
}) {
  const { focusedSetting, harness } = props;
  return (
    <>
      <SettingsSection title="Workspace">
        <div className="setgroup">
          <SettingRow
            description="Makes Navigator the first bot, an assistant that will keep a job of its own."
            focused={focusedSetting === settingId("bots")}
            label="Bots"
            more="Nothing you do in Octant changes yet, so there is no need to turn this on. Turning it off and on again keeps the same Navigator, your conversation with it stays where it is, and no jobs run."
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
          {harness.settings === undefined ? null : (
            <HarnessSwitchRow
              busy={harness.busy}
              focused={focusedSetting === settingId("octant-harness")}
              onChange={harness.onChange}
              onOpenPage={props.onOpenHarness}
              place="experimental"
              settings={harness.settings}
            />
          )}
        </div>
      </SettingsSection>
      <SettingsSection title="Browser and cloud">
        <div className="setgroup">
          <SettingRow
            description="Lets agents use actions a website offers them, such as sending a form."
            focused={focusedSetting === settingId("browser-page-tools")}
            label="Browser page tools"
            more="This is WebMCP. A page can have a form sent as soon as an agent fills it in. Agents can still use Browser the ordinary way when this is off."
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
            description="Lets you create computers in your own cloud account, which may charge you."
            focused={focusedSetting === settingId("cloud-machine-provisioning")}
            label="Create cloud machines"
            more="Manage them in Computers & devices under Your servers. Turning this off still lets you use and remove existing machines."
            scope="host"
            settingId="cloud-machine-provisioning"
          >
            <OctantSwitch
              checked={props.settings.cloudMachineProvisioningEnabled}
              label="Create cloud machines"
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

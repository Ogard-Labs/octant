import type { ShellSettings } from "@octant/contracts/shell";
import { OctantBadge } from "../ui/base/OctantBadge";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { useHostPlatform } from "../platform";
import { SettingRow, SettingsSection } from "./primitives";

/**
 * The switch that lets workflow files run on this computer. It lives with the
 * host's settings because the host decides whether a run starts.
 */
export function WorkflowsSwitchRow(props: {
  readonly settings: ShellSettings;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
  readonly focused: boolean;
}) {
  const unsupported = useHostPlatform() === "win32";
  return (
    <SettingsSection
      actions={<OctantBadge variant="secondary">Experimental</OctantBadge>}
      id="settings-workflows"
      title="Workflows"
    >
      <div className="setgroup">
        <SettingRow
          description={
            unsupported
              ? "Run workflow files from a Project's .octant/workflows folder. Not supported on Windows yet."
              : "Run workflow files from a Project's .octant/workflows folder."
          }
          focused={props.focused}
          label="Workflows"
          labelledBySection
          more="It is off by default. Turning it off suspends running workflows until it is on again."
          scope="host"
          settingId="workflows"
        >
          <OctantSwitch
            checked={props.settings.workflowsEnabled}
            disabled={unsupported}
            label="Workflows"
            onCheckedChange={(workflowsEnabled) => props.onSettingsChange({ workflowsEnabled })}
          />
        </SettingRow>
      </div>
    </SettingsSection>
  );
}

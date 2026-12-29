import type { ShellSettings } from "@octant/contracts/shell";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { useHostPlatform } from "../platform";
import { SettingRow } from "./primitives";

/**
 * The switch that lets workflow files run on this computer. It lives with the
 * host's settings because the host decides whether a run starts.
 */
export function WorkflowsSwitchRow(props: {
  readonly settings: ShellSettings;
  readonly onOpenWorkflowHistory?: (() => void) | undefined;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
  readonly focused: boolean;
}) {
  const unsupported = useHostPlatform() === "win32";
  return (
    <SettingRow
      description={
        unsupported
          ? "Not supported on Windows yet."
          : "Runs a Project’s saved steps for you, by hand or on a schedule."
      }
      focused={props.focused}
      label="Workflows"
      more="Workflows are scripts in the Project’s .octant/workflows folder. Turning this off pauses the ones running, and scheduled ones do not start."
      scope="host"
      settingId="workflows"
    >
      <div className="row">
        {!unsupported &&
        !props.settings.workflowsEnabled &&
        props.onOpenWorkflowHistory !== undefined ? (
          <OctantButton
            onClick={props.onOpenWorkflowHistory}
            size="sm"
            type="button"
            variant="link"
          >
            View workflow history
          </OctantButton>
        ) : null}
        <OctantSwitch
          // Off where it cannot run, whatever was chosen on another computer.
          checked={!unsupported && props.settings.workflowsEnabled}
          disabled={unsupported}
          label="Workflows"
          onCheckedChange={(workflowsEnabled) => props.onSettingsChange({ workflowsEnabled })}
        />
      </div>
    </SettingRow>
  );
}

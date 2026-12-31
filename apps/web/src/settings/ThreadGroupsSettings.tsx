import type { ShellSettings } from "@octant/contracts/shell";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { SettingRow } from "./primitives";
import { settingId } from "./registry";

/**
 * The person's own groups of threads in the sidebar. The host keeps them, so
 * every device the person pairs shows the same ones.
 */
export function ThreadGroupsSettings(props: {
  readonly settings: ShellSettings;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
  readonly focusedSetting: string | undefined;
}) {
  const { focusedSetting, onSettingsChange, settings } = props;
  const on = settings.threadFoldersEnabled;
  return (
    <>
      <SettingRow
        description="Drag a thread onto another in the sidebar to group them."
        focused={
          focusedSetting === settingId("thread-folders") ||
          (!on && focusedSetting?.startsWith("thread-folders-") === true)
        }
        label="Thread groups"
        more="Making a group or choosing Groups in the sidebar turns this on. Turning it off keeps the groups for next time."
        scope="host"
        settingId="thread-folders"
      >
        <OctantSwitch
          checked={on}
          label="Thread groups"
          onCheckedChange={(threadFoldersEnabled) => onSettingsChange({ threadFoldersEnabled })}
        />
      </SettingRow>
      {on ? (
        <>
          <SettingRow
            description="Lets agents read the titles of your open threads and suggest groups you approve."
            focused={focusedSetting === settingId("thread-folders-agent-proposals")}
            label="Let agents suggest groups"
            scope="host"
            settingId="thread-folders-agent-proposals"
          >
            <OctantSwitch
              checked={settings.threadFoldersAgentProposalsEnabled}
              label="Let agents suggest groups"
              onCheckedChange={(threadFoldersAgentProposalsEnabled) =>
                onSettingsChange({ threadFoldersAgentProposalsEnabled })
              }
            />
          </SettingRow>
          <SettingRow
            description="Puts new threads in the first group whose rule they match."
            focused={focusedSetting === settingId("thread-folders-auto-file")}
            label="Sort new threads into groups"
            more="A rule never moves a pinned thread, or one you grouped yourself. Set a rule from the group’s menu."
            scope="host"
            settingId="thread-folders-auto-file"
          >
            <OctantSwitch
              checked={settings.threadFoldersAutoFileEnabled}
              label="Sort new threads into groups"
              onCheckedChange={(threadFoldersAutoFileEnabled) =>
                onSettingsChange({ threadFoldersAutoFileEnabled })
              }
            />
          </SettingRow>
        </>
      ) : null}
    </>
  );
}

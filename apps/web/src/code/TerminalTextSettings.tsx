import { SettingRow, SettingsSection } from "../settings/primitives";
import type { SettingsSettingId } from "@octant/contracts";
import { settingId } from "../settings/registry";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import {
  DEFAULT_TERMINAL_SCROLLBACK_LINES,
  MAX_TERMINAL_SCROLLBACK_LINES,
  MIN_TERMINAL_SCROLLBACK_LINES,
  useTerminalPreferences,
  type TerminalPreferenceStore,
} from "./terminalPreferences";

/**
 * The Text page's terminal rows. They are this client's own: scrollback is
 * memory in this window, so a phone and a desktop keep different amounts.
 */
export function TerminalTextSettings(props: {
  readonly focusedSetting: SettingsSettingId | undefined;
  readonly store?: TerminalPreferenceStore;
}) {
  const [preferences, update] = useTerminalPreferences(props.store);
  return (
    <SettingsSection title="Terminal">
      <div className="setgroup">
        <SettingRow
          atDefault={preferences.scrollbackLines === DEFAULT_TERMINAL_SCROLLBACK_LINES}
          defaultValue={`${DEFAULT_TERMINAL_SCROLLBACK_LINES.toLocaleString("en-US")} lines`}
          description="Lines of output each terminal keeps to scroll back through and search, and how much a reopened window shows again."
          focused={props.focusedSetting === settingId("terminal-scrollback")}
          label="Terminal scrollback"
          more="Each terminal holds them in this window's memory: about 10 MB for 10,000 lines 80 columns wide, more for wider ones."
          scope="app"
          settingId="terminal-scrollback"
        >
          <OctantNumberStepper
            field
            label="Terminal scrollback"
            max={MAX_TERMINAL_SCROLLBACK_LINES}
            min={MIN_TERMINAL_SCROLLBACK_LINES}
            onChange={(scrollbackLines) => update({ scrollbackLines })}
            step={1_000}
            suffix="lines"
            value={preferences.scrollbackLines}
          />
        </SettingRow>
      </div>
    </SettingsSection>
  );
}

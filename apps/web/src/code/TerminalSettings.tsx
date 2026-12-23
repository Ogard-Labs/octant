import { SettingRow, SettingsSection } from "../settings/primitives";
import type { SettingsSettingId } from "@octant/contracts";
import type { ReactNode } from "react";
import { settingId } from "../settings/registry";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import {
  DEFAULT_TERMINAL_SCROLLBACK_LINES,
  MAX_TERMINAL_SCROLLBACK_LINES,
  MIN_TERMINAL_SCROLLBACK_LINES,
  useTerminalPreferences,
  type TerminalPreferenceStore,
} from "./terminalPreferences";

/**
 * Settings › Editor & terminal › Terminal. The scrollback and the question
 * before a stop are this client's own: scrollback is memory in this window, so
 * a phone and a desktop keep different amounts, and the question is about the
 * person at this keyboard. The shell is the host's, on Windows only.
 */
export function TerminalSettings(props: {
  readonly focusedSetting: SettingsSettingId | undefined;
  readonly store?: TerminalPreferenceStore;
  /** The host's Terminal shell row, which leads the group. */
  readonly shell?: ReactNode;
  /** What the host answered when the shell could not be saved. */
  readonly feedback?: ReactNode;
}) {
  const [preferences, update] = useTerminalPreferences(props.store);
  return (
    <SettingsSection title="Terminal">
      <div className="setgroup">
        {props.shell}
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
        <SettingRow
          atDefault={preferences.confirmStopWhileBusy}
          defaultValue="On"
          description="Before Stop, Close or Restart ends a terminal while a program runs in it, ask first and name the program."
          focused={props.focusedSetting === settingId("terminal-confirm-stop")}
          label="Ask before stopping a busy terminal"
          more="A terminal at its prompt never asks."
          scope="app"
          settingId="terminal-confirm-stop"
        >
          <OctantSwitch
            checked={preferences.confirmStopWhileBusy}
            label="Ask before stopping a busy terminal"
            onCheckedChange={(confirmStopWhileBusy) => update({ confirmStopWhileBusy })}
          />
        </SettingRow>
      </div>
      {props.feedback}
    </SettingsSection>
  );
}

import {
  useTurnSendPreference,
  writeTurnSendPreference,
  type TurnSendPreference,
} from "../messageQueue/turnSendPreference";
import { useComposerSendKeys } from "../composer/composerSendKey";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { SettingRow } from "./primitives";

/**
 * What a Chat, Work or Code message sent while a turn runs does on this client.
 * Kept on this client only; the other send (⌘↩, or ⌘⇧↩ while ⌘↩ sends) does
 * the other for one message.
 */
export function TurnSendSettings(props: { readonly focused: boolean }) {
  const preference = useTurnSendPreference();
  const sendKeys = useComposerSendKeys();
  // Named for a prompt of two lines, where every send key has settled.
  const other = sendKeys.hintsFor("\n").other;
  return (
    <SettingRow
      description="In Chat, Work and Code, a message you send while a turn runs steers that turn or waits for the next one."
      more={`Steer offers it to the running turn where its model can take it.${other === undefined ? "" : ` ${other} does the other for one message.`} Kept on this device only.`}
      focused={props.focused}
      label="While a turn runs"
      scope="app"
      settingId="while-turn-runs"
    >
      <OctantToggleGroup<TurnSendPreference>
        aria-label="While a turn runs"
        onValueChange={(value) => {
          const selected = value[0];
          if (selected !== undefined) writeTurnSendPreference(selected);
        }}
        value={[preference]}
      >
        <OctantToggleGroupItem value="steer">Steer</OctantToggleGroupItem>
        <OctantToggleGroupItem value="queue">Queue</OctantToggleGroupItem>
      </OctantToggleGroup>
    </SettingRow>
  );
}

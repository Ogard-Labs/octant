import { useKeybindings } from "../keybindings/useKeybindings";
import {
  composerSendHints,
  useComposerSendKey,
  writeComposerSendKey,
  type ComposerSendKey,
} from "../composer/composerSendKey";
import { useTurnSendPreference } from "../messageQueue/turnSendPreference";
import { isApplePlatform } from "../platform";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { SettingRow } from "./primitives";

/**
 * Which key sends a prompt on this client. Kept on this client only, like
 * While a turn runs: it is about the keyboard in front of the person.
 */
export function ComposerSendKeySettings(props: { readonly focused: boolean }) {
  const sendKey = useComposerSendKey();
  const { keybindings } = useKeybindings();
  const apple = isApplePlatform();
  // The word beside the sign: a choice that was the sign alone, next to two
  // with words, read as a blank.
  const enter = apple ? "Return" : "Enter";
  const enterKey = apple ? "↩ Return" : "Enter";
  const modEnter = apple ? "⌘↩" : "Ctrl+Enter";
  // Named for ⌘↩ always on a prompt of two lines: the person's own chord.
  const other = composerSendHints("mod-enter", "\n", apple, keybindings).other;
  const instead = useTurnSendPreference() === "steer" ? "queues" : "steers";
  return (
    <SettingRow
      description={`With ${modEnter}, ${enter} starts a new line${other === undefined ? "" : ` and ${other} ${instead} one message`}.`}
      focused={props.focused}
      label="Send with"
      scope="app"
      settingId="send-key"
    >
      <OctantToggleGroup<ComposerSendKey>
        aria-label="Send with"
        onValueChange={(value) => {
          const selected = value[0];
          if (selected !== undefined) writeComposerSendKey(selected);
        }}
        value={[sendKey]}
      >
        <OctantToggleGroupItem aria-label={enter} value="enter">
          {enterKey}
        </OctantToggleGroupItem>
        <OctantToggleGroupItem value="mod-enter-multiline">
          {modEnter} for multi-line prompts
        </OctantToggleGroupItem>
        <OctantToggleGroupItem value="mod-enter">{modEnter} always</OctantToggleGroupItem>
      </OctantToggleGroup>
    </SettingRow>
  );
}

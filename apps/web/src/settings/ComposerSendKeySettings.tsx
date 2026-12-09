import { useKeybindings } from "../keybindings/useKeybindings";
import {
  composerSendHints,
  useComposerSendKey,
  writeComposerSendKey,
  type ComposerSendKey,
} from "../composer/composerSendKey";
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
  const modEnter = isApplePlatform() ? "⌘↩" : "Ctrl+Enter";
  // Named for ⌘↩ always on a prompt of two lines: the person's own chord.
  const other = composerSendHints("mod-enter", "\n", isApplePlatform(), keybindings).other;
  return (
    <SettingRow
      description={`Send with Enter, with ${modEnter} once the prompt has more than one line, or always with ${modEnter}.`}
      more={`While ${modEnter} sends, Enter starts a new line${other === undefined ? "" : `, and ${other} sends the other way`}. Kept on this device only.`}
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
        <OctantToggleGroupItem value="enter">Enter</OctantToggleGroupItem>
        <OctantToggleGroupItem value="mod-enter-multiline">
          {modEnter} for multi-line prompts
        </OctantToggleGroupItem>
        <OctantToggleGroupItem value="mod-enter">{modEnter} always</OctantToggleGroupItem>
      </OctantToggleGroup>
    </SettingRow>
  );
}

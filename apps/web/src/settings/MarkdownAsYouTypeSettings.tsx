import {
  useMarkdownAsYouType,
  writeMarkdownAsYouType,
} from "../composer/composerMarkdownPreference";
import { isApplePlatform } from "../platform";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { SettingRow } from "./primitives";

/** One switch for list continuation, the formatted prompt and the formatting chords. */
export function MarkdownAsYouTypeSettings(props: { readonly focused: boolean }) {
  const on = useMarkdownAsYouType();
  const chords = isApplePlatform()
    ? "⌘B, ⌘I, ⌘⇧S and ⌘E"
    : "Ctrl+B, Ctrl+I, Ctrl+Shift+S and Ctrl+E";
  return (
    <SettingRow
      description={`Continue lists, show Markdown formatted, and format with ${chords}.`}
      more="The prompt stays plain Markdown text, and what is sent is the same either way. Kept on this device only."
      focused={props.focused}
      label="Markdown as you type"
      scope="app"
      settingId="markdown-as-you-type"
    >
      <OctantSwitch
        checked={on}
        label="Markdown as you type"
        onCheckedChange={(checked) => writeMarkdownAsYouType(checked)}
      />
    </SettingRow>
  );
}

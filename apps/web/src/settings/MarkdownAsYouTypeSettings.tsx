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
      description={`Continues lists and formats with ${chords}, and what is sent stays plain Markdown.`}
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

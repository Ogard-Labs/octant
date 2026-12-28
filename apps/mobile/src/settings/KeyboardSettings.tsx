import { Platform, useWindowDimensions } from "react-native";
import { MOBILE_COPY } from "../copy";
import { showsInspectorColumn } from "../navigation/columns";
import { MOBILE_KEYBOARD_SHORTCUTS } from "../navigation/keyboardShortcuts";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { t } from "../language/translate";

/** A shortcut in words: how a screen reader says it, and how Android writes it. */
export function shortcutWords(key: string, android: boolean): ReadonlyArray<string> {
  const symbols: ReadonlyArray<readonly [string, string]> = android
    ? [
        ["⌘", t("Ctrl")],
        ["⇧", t("Shift")],
        ["↩", t("Enter")],
      ]
    : [
        ["⇧", t("Shift")],
        ["⌘", t("Command")],
        ["↩", t("Return")],
      ];
  const words = symbols.filter(([symbol]) => key.includes(symbol)).map(([, word]) => word);
  const letter = key.replace(/[⇧⌘↩]/g, "");
  return letter === "" ? words : [...words, letter];
}

export function KeyboardSettings(props: { readonly demo: boolean }) {
  const android = Platform.OS === "android";
  const inspector = showsInspectorColumn(useWindowDimensions().width);
  // In compact layouts the same command opens the thread's panes in a sheet.
  const shortcuts = MOBILE_KEYBOARD_SHORTCUTS.filter(
    ({ id }) => id !== "toggle-inspector" || !props.demo,
  );
  return (
    <ListSection
      title={t("With a keyboard")}
      footer={android ? undefined : t("Hold Command anywhere in Octant to see them.")}
    >
      {shortcuts.map(({ id, key, title: name }, index) => {
        const title =
          id === "toggle-inspector" && !inspector ? MOBILE_COPY.threadViewsAndPanes : name;
        const words = shortcutWords(key, android);
        return (
          <ListRow
            accessibilityLabel={`${title}, ${words.join(" ")}`}
            key={id}
            label={title}
            last={index === shortcuts.length - 1}
            testID={`mobile-shortcut-${id}`}
            // The mark after it asks for the glyph; alone it draws as an emoji.
            value={android ? words.join(" + ") : key.replace("↩", "↩\uFE0E")}
          />
        );
      })}
    </ListSection>
  );
}

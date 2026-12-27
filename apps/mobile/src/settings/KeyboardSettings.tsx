import { Platform } from "react-native";
import { MOBILE_KEYBOARD_SHORTCUTS } from "../navigation/keyboardShortcuts";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { t } from "../language/translate";

const SPOKEN: ReadonlyArray<readonly [symbol: string, word: string]> = [
  ["⇧", t("Shift")],
  ["⌘", t("Command")],
  ["↩", t("Return")],
];

/** A shortcut in words: how a screen reader says it, and how Android writes it. */
export function shortcutWords(key: string, android: boolean): ReadonlyArray<string> {
  const words = SPOKEN.filter(([symbol]) => key.includes(symbol)).map(([, word]) => word);
  const letter = key.replace(/[⇧⌘↩]/g, "");
  const all = letter === "" ? words : [...words, letter];
  if (!android) return all;
  const named = all.map((word) =>
    word === "Command" ? t("Ctrl") : word === "Return" ? t("Enter") : word,
  );
  return named.includes("Shift") ? [t("Ctrl"), ...named.filter((word) => word !== "Ctrl")] : named;
}

export function KeyboardSettings() {
  const android = Platform.OS === "android";
  return (
    <ListSection
      title={t("With a keyboard")}
      footer={android ? undefined : t("Hold Command anywhere in Octant to see them.")}
    >
      {MOBILE_KEYBOARD_SHORTCUTS.map(({ id, key, title }, index) => {
        const words = shortcutWords(key, android);
        return (
          <ListRow
            accessibilityLabel={`${title}, ${words.join(" ")}`}
            key={id}
            label={title}
            last={index === MOBILE_KEYBOARD_SHORTCUTS.length - 1}
            testID={`mobile-shortcut-${id}`}
            // The mark after it asks for the glyph; alone it draws as an emoji.
            value={android ? words.join(" + ") : key.replace("↩", "↩\uFE0E")}
          />
        );
      })}
    </ListSection>
  );
}

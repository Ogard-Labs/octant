import { Platform } from "react-native";
import { useAppearance } from "../appearance/AppearanceContext";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { SwitchRow } from "../ui/SwitchRow";
import { LanguageRow } from "./LanguageRow";
import { SETTINGS_TOPICS, type SearchTarget } from "./settingsTopics";
import { t } from "../language/translate";

// An iPad has no haptic motor.
const VIBRATES = !(Platform.OS === "ios" && Platform.isPad);

export function GeneralSettings(props: {
  readonly onOpenKeyboard?: (() => void) | undefined;
  readonly only?: Extract<SearchTarget, { kind: "general" }>["only"];
}) {
  const { preferences, setGeneral } = useAppearance();
  const only = VIBRATES ? props.only : props.only === "vibration" ? undefined : props.only;
  return (
    <>
      {!only || only === "language" ? (
        <ListSection
          footer={t(
            "For Octant's own words. Threads, replies and what a computer says keep the language they were written in.",
          )}
        >
          <LanguageRow />
        </ListSection>
      ) : null}
      {!only || only === "screen" ? (
        <ListSection
          footer={t(
            "The screen stays on while a thread you have open is working. It sleeps as usual once the thread finishes or needs you. This uses more battery.",
          )}
        >
          <SwitchRow
            label={t("Keep the screen on")}
            onValueChange={(keepScreenOn) => setGeneral({ keepScreenOn })}
            testID="mobile-general-screen"
            value={preferences.keepScreenOn === true}
          />
        </ListSection>
      ) : null}
      {VIBRATES && (!only || only === "vibration") ? (
        <ListSection
          footer={t("A light tap when you send a message, swipe a row or settle threads.")}
        >
          <SwitchRow
            label={t("Vibration")}
            onValueChange={(on) => setGeneral({ vibrationOff: !on })}
            testID="mobile-general-vibration"
            value={preferences.vibrationOff !== true}
          />
        </ListSection>
      ) : null}
      {!only && props.onOpenKeyboard ? (
        <ListSection>
          <ListRow
            icon="keypad-outline"
            label={SETTINGS_TOPICS.keyboard.label}
            accessory="chevron"
            onPress={props.onOpenKeyboard}
            testID="mobile-settings-keyboard"
            last
          />
        </ListSection>
      ) : null}
    </>
  );
}

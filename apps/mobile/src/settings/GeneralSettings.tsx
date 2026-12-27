import { Platform } from "react-native";
import { useAppearance } from "../appearance/AppearanceContext";
import { ListSection } from "../ui/NativeChrome";
import { SwitchRow } from "../ui/SwitchRow";
import { LanguageRow } from "./LanguageRow";
import { t } from "../language/translate";

// An iPad has no haptic motor.
const VIBRATES = !(Platform.OS === "ios" && Platform.isPad);

export function GeneralSettings() {
  const { preferences, setGeneral } = useAppearance();
  return (
    <>
      <ListSection
        footer={t(
          "For Octant's own words. Threads, replies and what a computer says keep the language they were written in.",
        )}
      >
        <LanguageRow />
      </ListSection>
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
      {VIBRATES ? (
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
    </>
  );
}

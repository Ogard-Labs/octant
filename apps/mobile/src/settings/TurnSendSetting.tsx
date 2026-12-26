import type { TurnSendPreference } from "@octant/client-runtime/thread-queue-rules";
import { useAppearance } from "../appearance/AppearanceContext";
import { STEERING_COPY } from "../inbox/thread/steeringCopy";
import { ChoiceRow } from "../ui/ChoiceRow";
import { ListSection } from "../ui/NativeChrome";

const CHOICES: ReadonlyArray<{ readonly id: TurnSendPreference; readonly label: string }> = [
  { id: "steer", label: STEERING_COPY.steer },
  { id: "queue", label: STEERING_COPY.queue },
];

/** What Send does while a turn runs. This phone's own choice, as each computer window has its own. */
export function TurnSendSetting() {
  const { preferences, setGeneral } = useAppearance();
  return (
    <ListSection footer={STEERING_COPY.settingFooter}>
      <ChoiceRow
        label={STEERING_COPY.setting}
        onSelect={(whileTurnRuns) => setGeneral({ whileTurnRuns })}
        options={CHOICES}
        selected={preferences.whileTurnRuns ?? "steer"}
        testID="mobile-settings-while-turn-runs"
        title={STEERING_COPY.setting}
      />
    </ListSection>
  );
}

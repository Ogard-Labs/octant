import { useAppearance } from "../appearance/AppearanceContext";
import type { ThreadDensity } from "../appearance/AppearanceStore";
import { ChoiceRow } from "../ui/ChoiceRow";
import { t } from "../language/translate";

const DENSITIES: ReadonlyArray<{ readonly id: ThreadDensity; readonly label: string }> = [
  { id: "compact", label: t("Compact") },
  { id: "comfortable", label: t("Comfortable") },
  { id: "spacious", label: t("Spacious") },
];

/** How much room a thread row takes on this device; in Thread views and in Settings. */
export function RowDensityChoice() {
  const { preferences, setThreadDensity } = useAppearance();
  return (
    <ChoiceRow
      label={t("Row density")}
      onSelect={setThreadDensity}
      options={DENSITIES}
      selected={preferences.threadDensity}
      testID="mobile-thread-density"
      title={t("Row density on this device")}
    />
  );
}

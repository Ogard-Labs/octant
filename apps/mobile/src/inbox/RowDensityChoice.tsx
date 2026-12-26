import { useAppearance } from "../appearance/AppearanceContext";
import type { ThreadDensity } from "../appearance/AppearanceStore";
import { ChoiceRow } from "../ui/ChoiceRow";

const DENSITIES: ReadonlyArray<{ readonly id: ThreadDensity; readonly label: string }> = [
  { id: "compact", label: "Compact" },
  { id: "comfortable", label: "Comfortable" },
  { id: "spacious", label: "Spacious" },
];

/** How much room a thread row takes on this device; in Thread views and in Settings. */
export function RowDensityChoice() {
  const { preferences, setThreadDensity } = useAppearance();
  return (
    <ChoiceRow
      label="Row density"
      onSelect={setThreadDensity}
      options={DENSITIES}
      selected={preferences.threadDensity}
      testID="mobile-thread-density"
      title="Row density on this device"
    />
  );
}

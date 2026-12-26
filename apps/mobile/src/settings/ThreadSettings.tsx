import { StyleSheet, View } from "react-native";
import { useTheme } from "../../design-system";
import { useAppearance } from "../appearance/AppearanceContext";
import { ActivityChoices } from "../inbox/ActivityChoices";
import { RowDensityChoice } from "../inbox/RowDensityChoice";
import { MOBILE_THREAD_ARRANGEMENTS } from "../inbox/threadArrangement";
import { ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";

/** The same choices as Thread views and Activity's own menu, where they can be found. */
export function ThreadSettings() {
  const { colors } = useTheme();
  const { preferences, setThreadArrangement } = useAppearance();
  return (
    <>
      <ListSection
        title="Thread list"
        footer="Saved filters, collections and row details are under the sliders in Threads."
      >
        <View style={[styles.arrangement, { borderBottomColor: colors.hairline }]}>
          <SegmentedControl
            onSelect={setThreadArrangement}
            optionTestID={(id) => `mobile-settings-arrangement-${id}`}
            options={MOBILE_THREAD_ARRANGEMENTS}
            selected={preferences.threadArrangement}
          />
        </View>
        <RowDensityChoice />
      </ListSection>
      <ListSection title="Activity shows" footer="Decisions always appear first.">
        <ActivityChoices last />
      </ListSection>
    </>
  );
}

const styles = StyleSheet.create({
  arrangement: { padding: 10, borderBottomWidth: StyleSheet.hairlineWidth },
});

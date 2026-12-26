import { Pressable, StyleSheet } from "react-native";
import type { ThreadGoal } from "@octant/contracts";
import { space, typography, useTheme } from "../../design-system";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";
import { transcriptTarget } from "../ui/transcriptLayout";
import { GOAL_COPY } from "./goalCopy";
import { goalLine } from "./goalReading";

/**
 * The thread's Goal under its conversation, in one line like an approved
 * plan's: it asks nothing of the person, so it is no card and stands outside
 * the asks above the composer.
 */
export function ThreadGoalLine(props: {
  readonly goal: ThreadGoal | null;
  readonly onOpen: () => void;
}) {
  const { colors } = useTheme();
  const line = props.goal === null ? undefined : goalLine(props.goal);
  if (line === undefined) return null;
  return (
    <Pressable
      accessibilityHint={GOAL_COPY.hint}
      accessibilityLabel={line}
      accessibilityRole="button"
      onPress={props.onOpen}
      style={styles.line}
      testID="mobile-thread-goal-line"
    >
      <Icon color={colors.textSecondary} name="locate-outline" size={16} />
      <Text numberOfLines={1} style={[styles.text, { color: colors.textSecondary }]}>
        {line}
      </Text>
      <Icon color={colors.textSecondary} name="chevron-forward" size={14} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  line: {
    minHeight: transcriptTarget,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  text: { ...typography.caption, flex: 1, fontVariant: ["tabular-nums"] },
});

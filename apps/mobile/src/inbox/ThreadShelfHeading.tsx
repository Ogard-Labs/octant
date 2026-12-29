import { Platform, Pressable, StyleSheet, View } from "react-native";
import { space, typography, useTheme } from "../../design-system";
import { tNumber } from "../language/translate";
import { Icon } from "../ui/Icon";
import { SIDEBAR_ROW } from "../ui/sidebarRow";
import { Text } from "../ui/Text";

/** A quiet line at the foot of Threads. Keep the counts aligned even at zero. */
export function ThreadShelfHeading(props: {
  readonly label: string;
  readonly count: number;
  readonly inset: boolean;
  readonly folded: boolean;
  readonly onToggle: (() => void) | undefined;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  const count = tNumber(props.count);
  const toggle = props.count === 0 ? undefined : props.onToggle;
  return (
    <Pressable
      accessibilityLabel={`${props.label}, ${count}`}
      accessibilityRole={toggle === undefined ? "header" : "button"}
      accessibilityState={toggle === undefined ? {} : { expanded: !props.folded }}
      disabled={toggle === undefined}
      onPress={toggle}
      style={({ pressed }) => [
        styles.row,
        props.count === 0 && styles.empty,
        { paddingHorizontal: props.inset ? SIDEBAR_ROW.edge : space.md },
        pressed && { backgroundColor: colors.controlPressed },
      ]}
      testID={props.testID}
    >
      <Text style={[styles.name, { color: colors.textSecondary }]}>{props.label}</Text>
      <Text style={[styles.count, { color: colors.textSecondary }]}>{count}</Text>
      <View style={styles.chevron}>
        {toggle === undefined ? null : (
          <Icon
            color={colors.textTertiary}
            name={props.folded ? "chevron-forward" : "chevron-down"}
            size={16}
          />
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: Platform.OS === "android" ? 48 : 44,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingVertical: space.xs,
  },
  empty: { minHeight: 32 },
  name: { ...typography.body, flex: 1 },
  count: { ...typography.body, fontVariant: ["tabular-nums"] },
  chevron: { width: 16 },
});

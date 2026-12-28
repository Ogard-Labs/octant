import { Platform, StyleSheet, View } from "react-native";
import { space, typography, useTheme } from "../../design-system";
import { Text } from "./Text";
import { ThemeSwitch } from "./ThemeSwitch";

/** One row of a grouped list that turns something on or off. */
export function SwitchRow(props: {
  readonly label: string;
  readonly value: boolean;
  readonly disabled?: boolean;
  readonly inset?: boolean;
  readonly onValueChange: (value: boolean) => void;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.row, props.inset === false ? { paddingHorizontal: 0 } : null]}>
      <Text style={[styles.label, { color: colors.textPrimary }]}>{props.label}</Text>
      <ThemeSwitch
        accessibilityLabel={props.label}
        disabled={props.disabled === true}
        onValueChange={props.onValueChange}
        testID={props.testID}
        value={props.value}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: Platform.OS === "android" ? 56 : 52,
    paddingHorizontal: space.md,
    paddingVertical: 6,
  },
  label: { ...typography.rowLabel, flex: 1 },
});

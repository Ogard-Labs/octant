import DateTimePicker from "@expo/ui/community/datetime-picker";
import { StyleSheet, View } from "react-native";
import { space, typography, useTheme } from "../../design-system";
import type { DateTimeFieldProps } from "./DateTimeField.types";
import { withPickedPart } from "./dateTimeParts";
import { Text } from "./Text";

export type { DateTimeFieldProps } from "./DateTimeField.types";

/** One row of a grouped list with the system's compact date or time picker. */
export function DateTimeField(props: DateTimeFieldProps) {
  const { colors, scheme } = useTheme();
  const { label, mode, onChange, value } = props;
  return (
    <View accessibilityLabel={label} style={styles.row}>
      <Text style={[styles.label, { color: colors.textPrimary }]}>{label}</Text>
      <DateTimePicker
        accentColor={colors.accent}
        disabled={props.disabled === true}
        display="compact"
        mode={mode}
        onValueChange={(_event, picked) => onChange(withPickedPart(value, picked, mode))}
        themeVariant={scheme}
        value={value}
        {...(props.minimum === undefined ? {} : { minimumDate: props.minimum })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 52,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: 6,
  },
  label: { ...typography.rowLabel },
});

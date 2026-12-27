import { createElement } from "react";
import { StyleSheet, View } from "react-native";
import { radii, space, typography, useTheme } from "../../design-system";
import type { DateTimeFieldProps } from "./DateTimeField.types";
import { dateTimeFromInput, dateTimeInputValue } from "./dateTimeParts";
import { Text } from "./Text";

export type { DateTimeFieldProps } from "./DateTimeField.types";

/** The browser stand-in: a row with the browser's own date or time input. */
export function DateTimeField(props: DateTimeFieldProps) {
  const { colors, scheme } = useTheme();
  const { label, minimum, mode, onChange, value } = props;
  return (
    <View style={styles.row}>
      <Text style={[styles.label, { color: colors.textPrimary }]}>{label}</Text>
      {createElement("input", {
        "aria-label": label,
        disabled: props.disabled === true,
        ...(minimum === undefined || mode !== "date"
          ? {}
          : { min: dateTimeInputValue(minimum, "date") }),
        onChange: (event: { readonly target: { readonly value: string } }) => {
          const next = dateTimeFromInput(value, event.target.value, mode);
          if (next !== undefined) onChange(next);
        },
        style: {
          minHeight: 44,
          border: "none",
          borderRadius: radii.sm,
          padding: `0 ${String(space.sm)}px`,
          background: colors.control,
          color: colors.textPrimary,
          colorScheme: scheme,
          fontFamily: "system-ui, sans-serif",
          fontSize: typography.detail.fontSize,
        },
        type: mode,
        value: dateTimeInputValue(value, mode),
      })}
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

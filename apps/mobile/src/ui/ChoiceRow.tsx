import { StyleSheet, View } from "react-native";
import { space, typography, useTheme } from "../../design-system";
import { ChoicePill, type ChoicePillProps } from "./ChoicePill";
import { Text } from "./Text";

/** One row of a grouped list that names a setting and offers its choices beside it. */
export function ChoiceRow<Id extends string>(
  props: Omit<ChoicePillProps<Id>, "look" | "neutral"> & { readonly label: string },
) {
  const { colors } = useTheme();
  const { label, ...choice } = props;
  return (
    <View style={styles.row}>
      <Text style={[styles.label, { color: colors.textPrimary }]}>{label}</Text>
      <ChoicePill {...choice} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  label: { ...typography.rowLabel },
});

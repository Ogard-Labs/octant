import { StyleSheet, View } from "react-native";
import { space, typography, useTheme } from "../../design-system";
import { ChoicePill, type ChoicePillProps } from "./ChoicePill";
import { Text } from "./Text";

/** One row of a grouped list that names a setting and offers its choices beside it. */
export function ChoiceRow<Id extends string>(
  props: Omit<ChoicePillProps<Id>, "look" | "neutral"> & {
    readonly label: string;
    /** A line below, as a ListRow draws, where another row of the group follows. */
    readonly divider?: boolean;
  },
) {
  const { colors } = useTheme();
  const { divider, label, ...choice } = props;
  return (
    <View style={styles.row}>
      <View
        style={[
          styles.main,
          divider === true ? [styles.divider, { borderBottomColor: colors.hairline }] : null,
        ]}
      >
        <Text style={[styles.label, { color: colors.textPrimary }]}>{label}</Text>
        <ChoicePill {...choice} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { paddingLeft: space.md },
  main: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    paddingRight: space.md,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth },
  label: { ...typography.rowLabel },
});

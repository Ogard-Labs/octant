import { useMemo } from "react";
import { Pressable, StyleSheet } from "react-native";
import { Text } from "./Text";
import { radii, space, typography, useTheme } from "../../design-system";
import { ChipStrip } from "./ChipStrip";
import { SIDEBAR_ROW } from "./sidebarRow";

export interface FilterChipsProps<Id extends string> {
  readonly options: ReadonlyArray<{
    readonly id: Id;
    readonly label: string;
    readonly count: number;
  }>;
  readonly selected: Id;
  readonly onSelect: (id: Id) => void;
  /** Inside the workbench's sidebar, aligned with sidebar rows and brand wordmark. */
  readonly inset?: boolean | undefined;
  readonly testID: string;
}

/** One choice among a few, each with how many it holds. */
export function FilterChips<Id extends string>(props: FilterChipsProps<Id>) {
  const { colors } = useTheme();
  const inset = props.inset === true;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: { flexGrow: 0 },
        content: {
          gap: space.sm,
          paddingHorizontal: inset ? SIDEBAR_ROW.edge : space.md,
          paddingVertical: space.sm,
        },
        chip: {
          minHeight: 34,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 13,
          paddingVertical: 5,
          borderRadius: radii.pill,
          backgroundColor: colors.control,
        },
        selected: { backgroundColor: colors.controlPressed },
        label: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
        labelSelected: { color: colors.textPrimary },
        count: {
          color: colors.textTertiary,
          fontSize: typography.caption.fontSize,
          fontVariant: ["tabular-nums"],
        },
        // The selected fill stands one step further from the page than the control
        // (darker in light, lighter in dark): the meta ink reads under 4.5:1 on it, and
        // so does the secondary ink (3.9:1 light, 4.1:1 dark), so the count takes the
        // reading ink there.
        countSelected: { color: colors.textPrimary },
      }),
    [colors, inset],
  );
  return (
    <ChipStrip contentContainerStyle={styles.content} style={styles.row} testID={props.testID}>
      {props.options.map((option) => {
        const selected = option.id === props.selected;
        return (
          <Pressable
            accessibilityLabel={`${option.label}, ${option.count}`}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            key={option.id}
            onPress={() => props.onSelect(option.id)}
            style={[styles.chip, selected ? styles.selected : null]}
            testID={`${props.testID}-${option.id}`}
          >
            <Text style={[styles.label, selected ? styles.labelSelected : null]}>
              {option.label}
            </Text>
            <Text style={[styles.count, selected ? styles.countSelected : null]}>
              {option.count}
            </Text>
          </Pressable>
        );
      })}
    </ChipStrip>
  );
}

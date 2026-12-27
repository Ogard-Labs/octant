import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { useTheme } from "../../design-system";
import { ChipStrip } from "./ChipStrip";
import { FILTER_WORD, filterLine } from "./filterLine";

export interface FilterChipsProps<Id extends string> {
  readonly options: ReadonlyArray<{
    readonly id: Id;
    readonly label: string;
    readonly count: number;
  }>;
  readonly selected: Id;
  readonly onSelect: (id: Id) => void;
  /** Inside the workbench's sidebar, aligned with its rows and the mark. */
  readonly inset?: boolean | undefined;
  readonly testID: string;
}

/**
 * One choice among a few, each with how many it holds: words in a line, the
 * chosen one in the strong ink over an accent rule.
 */
export function FilterChips<Id extends string>(props: FilterChipsProps<Id>) {
  const { colors } = useTheme();
  const inset = props.inset === true;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: { flexGrow: 0 },
        content: filterLine(inset),
        choice: {
          minHeight: FILTER_WORD.height,
          flexDirection: "row",
          alignItems: "center",
          gap: FILTER_WORD.gap,
        },
        rule: {
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 6,
          height: 2,
          backgroundColor: colors.accent,
        },
        label: { ...FILTER_WORD.text, color: colors.textSecondary },
        count: {
          ...FILTER_WORD.text,
          fontWeight: "400",
          color: colors.textTertiary,
          fontVariant: ["tabular-nums"],
        },
        chosen: { color: colors.textPrimary },
      }),
    [colors, inset],
  );
  return (
    <ChipStrip
      contentContainerStyle={styles.content}
      embedded={inset}
      style={styles.row}
      testID={props.testID}
    >
      {props.options.map((option) => {
        const selected = option.id === props.selected;
        return (
          <Pressable
            accessibilityLabel={`${option.label}, ${option.count}`}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            hitSlop={{ left: 8, right: 8 }}
            key={option.id}
            onPress={() => props.onSelect(option.id)}
            style={styles.choice}
            testID={`${props.testID}-${option.id}`}
          >
            <Text style={[styles.label, selected ? styles.chosen : null]}>{option.label}</Text>
            {option.count === 0 ? null : (
              <Text style={[styles.count, selected ? styles.chosen : null]}>{option.count}</Text>
            )}
            {selected ? <View style={styles.rule} /> : null}
          </Pressable>
        );
      })}
    </ChipStrip>
  );
}

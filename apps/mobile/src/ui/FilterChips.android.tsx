import { FilterChip, Host, Text } from "@expo/ui/jetpack-compose";
import { ScrollView, StyleSheet } from "react-native";
import { space, useTheme, withAlpha } from "../../design-system";
import type { FilterChipsProps } from "./FilterChips";

/** Material 3 FilterChips rendered through Jetpack Compose. */
export function FilterChips<Id extends string>(props: FilterChipsProps<Id>) {
  const { colors, scheme } = useTheme();
  const selectedBg = withAlpha(colors.accent, scheme === "dark" ? 0.24 : 0.14);

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.row}
      testID={props.testID}
    >
      {props.options.map((option) => {
        const selected = option.id === props.selected;
        const label = option.count === 0 ? option.label : `${option.label} · ${option.count}`;
        return (
          <Host colorScheme={scheme} key={option.id} matchContents>
            <FilterChip
              border={{ color: selected ? colors.accent : colors.hairlineStrong, width: 1 }}
              colors={{
                containerColor: colors.control,
                labelColor: colors.textSecondary,
                selectedContainerColor: selectedBg,
                selectedLabelColor: colors.accent,
              }}
              onClick={() => props.onSelect(option.id)}
              selected={selected}
            >
              <FilterChip.Label>
                <Text maxLines={1} style={{ typography: "labelLarge" }}>
                  {label}
                </Text>
              </FilterChip.Label>
            </FilterChip>
          </Host>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { flexGrow: 0 },
  content: { gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm },
});

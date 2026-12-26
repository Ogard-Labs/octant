import { isLiquidGlassAvailable } from "expo-glass-effect";
import { StyleSheet } from "react-native";
import { Button, Host, HStack, Text } from "@expo/ui/swift-ui";
import {
  accessibilityAddTraits,
  accessibilityIdentifier,
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  fixedSize,
  font,
  foregroundStyle,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { space, useTheme } from "../../design-system";
import { ChipStrip } from "./ChipStrip";
import { SIDEBAR_ROW } from "./sidebarRow";
import type { FilterChipsProps } from "./FilterChips";

/** One choice among a few as the system's own capsule buttons, the chosen one filled. */
export function FilterChips<Id extends string>(props: FilterChipsProps<Id>) {
  const { colors, scheme, surfaceStyle } = useTheme();
  const glass = surfaceStyle !== "flat" && isLiquidGlassAvailable();
  return (
    <ChipStrip
      contentContainerStyle={[styles.content, props.inset === true ? styles.contentInset : null]}
      style={styles.row}
      testID={props.testID}
    >
      <Host colorScheme={scheme} ignoreSafeArea="all" matchContents>
        <HStack spacing={space.sm} modifiers={[fixedSize({ horizontal: true, vertical: true })]}>
          {props.options.map((option) => {
            const selected = option.id === props.selected;
            return (
              <Button
                key={option.id}
                modifiers={[
                  selected
                    ? buttonStyle(glass ? "glassProminent" : "borderedProminent")
                    : buttonStyle(glass ? "glass" : "bordered"),
                  buttonBorderShape("capsule"),
                  ...(selected ? [tint(colors.send)] : []),
                  accessibilityLabel(`${option.label}, ${option.count}`),
                  accessibilityIdentifier(`${props.testID}-${option.id}`),
                  ...(selected ? [accessibilityAddTraits(["isSelected"])] : []),
                ]}
                onPress={() => props.onSelect(option.id)}
              >
                <HStack spacing={6} modifiers={[fixedSize({ horizontal: true, vertical: true })]}>
                  <Text
                    modifiers={[
                      font({ textStyle: "subheadline", weight: "medium" }),
                      foregroundStyle(selected ? colors.sendLabel : colors.textSecondary),
                    ]}
                  >
                    {option.label}
                  </Text>
                  {option.count === 0 ? null : (
                    <Text
                      modifiers={[
                        font({ textStyle: "subheadline" }),
                        foregroundStyle(selected ? colors.sendLabel : colors.textTertiary),
                      ]}
                    >
                      {String(option.count)}
                    </Text>
                  )}
                </HStack>
              </Button>
            );
          })}
        </HStack>
      </Host>
    </ChipStrip>
  );
}

const styles = StyleSheet.create({
  // A button's glass casts past the strip, which would cut it off.
  row: { flexGrow: 0, overflow: "visible" },
  content: { gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm },
  contentInset: { paddingHorizontal: SIDEBAR_ROW.edge },
});

import {
  Host,
  SegmentedButton,
  SingleChoiceSegmentedButtonRow,
  Text,
} from "@expo/ui/jetpack-compose";
import { View } from "react-native";
import { useTheme, withAlpha } from "../../design-system";
import type { SegmentedControlProps } from "./SegmentedControl";

/** Material 3 SingleChoiceSegmentedButtonRow rendered through Jetpack Compose. */
export function SegmentedControl<Id extends string>(props: SegmentedControlProps<Id>) {
  const { colors, scheme } = useTheme();
  const activeContainer = withAlpha(colors.accent, scheme === "dark" ? 0.24 : 0.14);

  return (
    <View testID={props.testID}>
      <Host colorScheme={scheme} matchContents={{ vertical: true }}>
        <SingleChoiceSegmentedButtonRow>
          {props.options.map((option) => {
            const selected = option.id === props.selected;
            return (
              <SegmentedButton
                colors={{
                  activeBorderColor: colors.hairlineStrong,
                  inactiveBorderColor: colors.hairlineStrong,
                  activeContainerColor: activeContainer,
                  inactiveContainerColor: colors.control,
                  activeContentColor: colors.accent,
                  inactiveContentColor: colors.textPrimary,
                }}
                key={option.id}
                onClick={() => props.onSelect(option.id)}
                selected={selected}
              >
                <SegmentedButton.Label>
                  <Text maxLines={1} overflow="ellipsis" style={{ typography: "labelLarge" }}>
                    {option.label}
                  </Text>
                </SegmentedButton.Label>
              </SegmentedButton>
            );
          })}
        </SingleChoiceSegmentedButtonRow>
      </Host>
    </View>
  );
}

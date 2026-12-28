import { SegmentedControl as SystemSegmentedControl } from "@expo/ui/community/segmented-control";
import { Host, Picker, Text } from "@expo/ui/swift-ui";
import { accessibilityLabel, tag, pickerStyle } from "@expo/ui/swift-ui/modifiers";
import { useTheme } from "../../design-system";
import type { SegmentedControlProps } from "./SegmentedControl";

/** The system's own segmented control. */
export function SegmentedControl<Id extends string>(props: SegmentedControlProps<Id>) {
  const { scheme } = useTheme();
  // The community wrapper has a single label for the whole picker. Give
  // abbreviated segments their full VoiceOver names on the native text.
  if (props.options.some((option) => option.spoken !== undefined)) {
    return (
      <Host colorScheme={scheme} ignoreSafeArea="all" matchContents={{ vertical: true }}>
        <Picker
          label=""
          selection={props.selected}
          onSelectionChange={(value: Id) => props.onSelect(value)}
          modifiers={[pickerStyle("segmented")]}
          {...(props.testID ? { testID: props.testID } : {})}
        >
          {props.options.map((option) => (
            <Text
              key={option.id}
              modifiers={[tag(option.id), accessibilityLabel(option.spoken ?? option.label)]}
            >
              {option.label}
            </Text>
          ))}
        </Picker>
      </Host>
    );
  }
  return (
    <SystemSegmentedControl
      appearance={scheme}
      onChange={(event) => {
        const option = props.options[event.nativeEvent.selectedSegmentIndex];
        if (option !== undefined) props.onSelect(option.id);
      }}
      selectedIndex={props.options.findIndex((option) => option.id === props.selected)}
      {...(props.testID === undefined ? {} : { testID: props.testID })}
      values={props.options.map((option) => option.label)}
    />
  );
}

import { Pressable, StyleSheet } from "react-native";
import { radii, useTheme } from "../../design-system";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { Text } from "./Text";

export interface ToolButtonProps {
  readonly label: string;
  readonly onPress: () => void;
  readonly primary?: boolean;
  readonly disabled?: boolean;
  readonly accessibilityLabel?: string;
  readonly testID: string;
}

/** Pill action button shared across mobile sheets without pulling in native tool modules. */
export function ToolButton(props: ToolButtonProps) {
  const { colors } = useTheme();
  const disabled = props.disabled === true;
  return (
    <Pressable
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={6}
      onPress={props.onPress}
      style={[
        styles.button,
        props.primary === true
          ? { backgroundColor: colors.send }
          : { borderColor: colors.hairlineStrong, borderWidth: StyleSheet.hairlineWidth },
        disabled ? { opacity: 0.5 } : null,
      ]}
      testID={props.testID}
    >
      <Text
        style={[
          mobileTypography.section,
          { color: props.primary === true ? colors.sendLabel : colors.textPrimary },
        ]}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: mobileSpacing.md,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.pill,
  },
});

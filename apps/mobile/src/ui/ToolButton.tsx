import { Platform, Pressable, StyleSheet, View } from "react-native";
import { radii, useTheme, withAlpha } from "../../design-system";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { Text } from "./Text";

export interface ToolButtonProps {
  readonly label: string;
  readonly onPress: () => void;
  readonly primary?: boolean;
  readonly destructive?: boolean;
  /** The answer that lets waiting work go on. Nothing else is ember. */
  readonly ask?: boolean;
  /** Words alone, for the way out beside a filled answer. */
  readonly quiet?: boolean;
  readonly busy?: boolean;
  readonly disabled?: boolean;
  readonly accessibilityHint?: string;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
}

const android = Platform.OS === "android";

/** The whole target takes a tap. Only the content-sized face carries a fill. */
export function ToolButton(props: ToolButtonProps) {
  const { colors, increasedContrast } = useTheme();
  const disabled = props.disabled === true || props.busy === true;
  const ink = props.destructive
    ? colors.danger
    : props.ask
      ? colors.askInk
      : props.primary
        ? colors.proceedLabel
        : colors.textPrimary;
  return (
    <Pressable
      accessibilityHint={props.accessibilityHint}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityRole="button"
      accessibilityState={{ disabled, busy: props.busy === true }}
      android_ripple={android ? { color: withAlpha(ink, 0.16), foreground: true } : undefined}
      disabled={disabled}
      onPress={props.onPress}
      style={styles.target}
      testID={props.testID}
    >
      {({ pressed }) => (
        <View
          style={[
            styles.face,
            {
              backgroundColor: props.ask
                ? colors.askFill
                : props.primary
                  ? colors.proceedFill
                  : props.quiet
                    ? "transparent"
                    : colors.control,
            },
            increasedContrast && !props.quiet
              ? { borderColor: colors.hairlineStrong, borderWidth: StyleSheet.hairlineWidth }
              : null,
            disabled ? styles.disabled : pressed && !android ? styles.pressed : null,
          ]}
        >
          <Text
            style={[
              mobileTypography.detail,
              styles.label,
              { color: ink, fontWeight: props.primary || props.ask ? "600" : "500" },
            ]}
          >
            {props.label}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  target: {
    minHeight: android ? 48 : 44,
    minWidth: android ? 48 : 44,
    maxWidth: "100%",
    alignSelf: "flex-start",
    justifyContent: "center",
    borderRadius: android ? radii.pill : radii.sm,
    overflow: "hidden",
  },
  face: {
    minHeight: android ? 36 : 32,
    minWidth: 64,
    maxWidth: "100%",
    paddingHorizontal: mobileSpacing.md,
    paddingVertical: mobileSpacing.xs,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: android ? radii.pill : radii.sm,
  },
  label: { textAlign: "center" },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.7 },
});

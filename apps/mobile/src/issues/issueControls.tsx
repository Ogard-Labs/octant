import { useMemo, type ComponentProps } from "react";
import { Platform, Pressable, StyleSheet } from "react-native";
import { radii, space, typography, useTheme } from "../../design-system";
import { Text, TextInput } from "../ui/Text";

/** The least a control takes to be touched: 44 points, or Android's 48. */
export const TOUCH_TARGET = Platform.OS === "android" ? 48 : 44;

/** A button of the issue pages: one filled action, or quiet ones beside it. */
export function IssueButton(props: {
  readonly label: string;
  readonly onPress: () => void;
  readonly primary?: boolean;
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly role?: "button" | "link";
  readonly testID: string;
}) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        button: {
          minHeight: TOUCH_TARGET,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: space.md,
          paddingVertical: 8,
          borderRadius: radii.sm,
          backgroundColor: colors.control,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
        },
        primary: { backgroundColor: colors.send, borderColor: colors.send },
        disabled: { opacity: 0.45 },
        pressed: { opacity: 0.7 },
        label: {
          color: props.primary === true ? colors.sendLabel : colors.textPrimary,
          fontSize: typography.detail.fontSize,
          fontWeight: "600",
          textAlign: "center",
        },
      }),
    [colors, props.primary],
  );
  const disabled = props.disabled === true || props.busy === true;
  return (
    <Pressable
      accessibilityRole={props.role ?? "button"}
      accessibilityState={{ disabled, busy: props.busy === true }}
      disabled={disabled}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.button,
        props.primary === true ? styles.primary : null,
        disabled ? styles.disabled : null,
        pressed ? styles.pressed : null,
      ]}
      testID={props.testID}
    >
      <Text style={styles.label}>{props.label}</Text>
    </Pressable>
  );
}

/** A field of the issue pages; its label is spoken, and stands in it until something is typed. */
export function IssueField(
  props: Omit<ComponentProps<typeof TextInput>, "style"> & {
    readonly label: string;
    readonly tall?: boolean;
  },
) {
  const { colors } = useTheme();
  const { label, tall, ...input } = props;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        field: {
          minHeight: tall === true ? 96 : TOUCH_TARGET,
          paddingHorizontal: space.sm + 4,
          paddingVertical: 10,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.surfaceElevatedSolid,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          ...(tall === true ? { textAlignVertical: "top" } : {}),
        },
      }),
    [colors, tall],
  );
  return (
    <TextInput
      placeholder={label}
      {...input}
      accessibilityLabel={label}
      multiline={tall === true}
      placeholderTextColor={colors.textTertiary}
      style={styles.field}
    />
  );
}

import { useMemo } from "react";
import { Platform, Pressable, StyleSheet } from "react-native";
import { Icon } from "../ui/Icon";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { radii, useTheme, withAlpha } from "../../design-system";
import { MOBILE_COPY } from "../copy";

const BUTTON_SIZE = 48;
// Height of the system bar above the safe area, plus the gap below New.
const ANDROID_BUTTON_BOTTOM = 64 + 16;
export const ANDROID_NEW_BUTTON_TOP_OFFSET = ANDROID_BUTTON_BOTTOM + BUTTON_SIZE;

/** New over the bar's trailing end, where the platform has no place for it in the bar. */
export function NewButton(props: { readonly disabled: boolean; readonly onPress: () => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        button: {
          position: "absolute",
          right: 16 + insets.right,
          bottom: insets.bottom + (Platform.OS === "android" ? ANDROID_BUTTON_BOTTOM : 49 + 16),
          width: BUTTON_SIZE,
          height: BUTTON_SIZE,
          borderRadius: Platform.OS === "android" ? radii.md : radii.pill,
          overflow: Platform.OS === "android" ? "hidden" : "visible",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.send,
          elevation: 3,
          shadowColor: colors.shadow,
          shadowOpacity: 0.22,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 4 },
        },
        disabled: { opacity: 0.45 },
      }),
    [colors, insets.bottom, insets.right],
  );
  return (
    <Pressable
      android_ripple={{ color: withAlpha(colors.sendLabel, 0.16) }}
      accessibilityLabel={MOBILE_COPY.newThread}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={[styles.button, props.disabled ? styles.disabled : null]}
      testID="mobile-new-thread"
    >
      <Icon color={colors.sendLabel} name="create-outline" size={22} />
    </Pressable>
  );
}

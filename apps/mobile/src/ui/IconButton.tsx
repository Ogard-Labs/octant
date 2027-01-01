import { useMemo } from "react";
import {
  Pressable,
  StyleSheet,
  type AccessibilityActionEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { Icon } from "./Icon";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import type { MobileIconName } from "./symbols";
import { useTheme, withAlpha } from "../../design-system";
import { MIN_TAP_TARGET } from "./touchTarget";

export type { MobileIconName } from "./symbols";

export interface IconButtonProps {
  readonly name: MobileIconName;
  readonly accessibilityLabel: string;
  readonly onPress?: (() => void) | undefined;
  readonly onLongPress?: (() => void) | undefined;
  /** What a screen reader can do with it besides pressing it. */
  readonly accessibilityActions?: ReadonlyArray<{ readonly name: string; readonly label: string }>;
  readonly onAccessibilityAction?: (name: string) => void;
  readonly testID?: string;
  readonly size?: number;
  readonly iconSize?: number;
  readonly color?: string;
  /** `tile` stands on a quiet fill: Stop, where nothing is written to send. */
  readonly variant?: "solid" | "ghost" | "send" | "tile";
  readonly disabled?: boolean;
  readonly style?: StyleProp<ViewStyle>;
}

export function IconButton(props: IconButtonProps) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        base: {
          alignItems: "center",
          justifyContent: "center",
        },
        chromeFill: {
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
        },
        ghost: {
          backgroundColor: "transparent",
        },
        send: {
          backgroundColor: colors.send,
        },
        tile: {
          backgroundColor: withAlpha(colors.textStrong, 0.08),
        },
        disabled: {
          opacity: 0.4,
        },
      }),
    [colors],
  );

  const size = props.size ?? 36;
  // Smaller buttons keep their look and still reach the platform's minimum touch area.
  const slop = Math.max(0, Math.ceil((MIN_TAP_TARGET - size) / 2));
  const iconSize = props.iconSize ?? Math.round(size * 0.5);
  const variant = props.variant ?? "solid";
  const disabled = props.disabled === true || props.onPress === undefined;
  const color =
    props.color ??
    (variant === "send"
      ? colors.sendLabel
      : variant === "ghost"
        ? colors.textSecondary
        : colors.textPrimary);

  const body = (
    <Icon
      color={disabled && variant === "send" ? colors.textSecondary : color}
      name={props.name}
      size={iconSize}
    />
  );

  const ripple = { color: withAlpha(color, 0.16), borderless: true };

  if (variant === "solid") {
    return (
      <Pressable
        accessibilityLabel={props.accessibilityLabel}
        accessibilityRole="button"
        android_ripple={ripple}
        disabled={disabled}
        hitSlop={slop}
        onPress={props.onPress}
        style={({ pressed }) => [
          { width: size, height: size, borderRadius: size / 2 },
          pressed && !disabled ? { opacity: 0.72 } : null,
          disabled ? styles.disabled : null,
          props.style,
        ]}
        testID={props.testID}
      >
        <LiquidGlassSurface
          contentStyle={styles.chromeFill}
          interactive
          radius={size / 2}
          style={{ width: size, height: size, borderRadius: size / 2 }}
        >
          {body}
        </LiquidGlassSurface>
      </Pressable>
    );
  }

  return (
    <Pressable
      {...(props.accessibilityActions === undefined
        ? {}
        : {
            accessibilityActions: props.accessibilityActions,
            onAccessibilityAction: (event: AccessibilityActionEvent) =>
              props.onAccessibilityAction?.(event.nativeEvent.actionName),
          })}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityRole="button"
      android_ripple={ripple}
      disabled={disabled}
      hitSlop={slop}
      onLongPress={props.onLongPress}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.base,
        variant === "ghost" ? styles.ghost : null,
        variant === "send" ? styles.send : null,
        variant === "tile" ? styles.tile : null,
        pressed && !disabled ? { opacity: 0.72 } : null,
        disabled && variant === "send" ? styles.tile : null,
        disabled && variant !== "send" ? styles.disabled : null,
        { width: size, height: size, borderRadius: size / 2 },
        props.style,
      ]}
      testID={props.testID}
    >
      {body}
    </Pressable>
  );
}

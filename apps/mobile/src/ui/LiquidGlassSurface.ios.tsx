import { GlassContainer, GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { View } from "react-native";
import { GlassSurface, useTheme } from "../../design-system";
import type { LiquidGlassGroupProps, LiquidGlassSurfaceProps } from "./LiquidGlassSurface";

/**
 * Native iOS 26+ Liquid Glass (`UIGlassEffect`) surface via `expo-glass-effect`.
 * Respects the person's flat-surface appearance choice and falls back cleanly
 * on earlier iOS versions.
 */
export function LiquidGlassSurface(props: LiquidGlassSurfaceProps) {
  const { scheme, surfaceStyle } = useTheme();
  const radius = props.radius ?? 20;
  if (surfaceStyle === "flat" || !isLiquidGlassAvailable()) {
    return (
      <GlassSurface
        contentStyle={[
          props.tintColor === undefined ? null : { backgroundColor: props.tintColor },
          props.contentStyle,
        ]}
        material="chrome"
        radius={radius}
        style={props.style}
        {...(props.testID === undefined ? {} : { testID: props.testID })}
      >
        {props.children}
      </GlassSurface>
    );
  }
  return (
    <GlassView
      colorScheme={scheme}
      glassEffectStyle={props.glassStyle ?? "regular"}
      isInteractive={props.interactive === true}
      style={[{ borderRadius: radius }, props.style, props.contentStyle]}
      testID={props.testID}
      {...(props.tintColor === undefined ? {} : { tintColor: props.tintColor })}
    >
      {props.children}
    </GlassView>
  );
}

/**
 * Native `UIGlassContainerEffect` on iOS 26+ so adjacent Liquid Glass controls
 * blend seamlessly when positioned beside each other.
 */
export function LiquidGlassGroup(props: LiquidGlassGroupProps) {
  const { surfaceStyle } = useTheme();
  if (surfaceStyle === "flat" || !isLiquidGlassAvailable()) {
    return (
      <View style={props.style} testID={props.testID}>
        {props.children}
      </View>
    );
  }
  return (
    <GlassContainer spacing={props.spacing ?? 10} style={props.style} testID={props.testID}>
      {props.children}
    </GlassContainer>
  );
}

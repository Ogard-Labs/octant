import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { GlassSurface } from "../../design-system";

export interface LiquidGlassSurfaceProps {
  readonly children?: ReactNode;
  readonly radius?: number;
  readonly interactive?: boolean;
  readonly glassStyle?: "regular" | "clear";
  readonly tintColor?: string | undefined;
  readonly style?: StyleProp<ViewStyle>;
  readonly contentStyle?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/**
 * Fallback surface on Android, pre-iOS 26, and web/Node tests.
 * Metro picks `LiquidGlassSurface.ios.tsx` on iOS to render native UIGlassEffect.
 */
export function LiquidGlassSurface(props: LiquidGlassSurfaceProps) {
  return (
    <GlassSurface
      contentStyle={[
        props.tintColor === undefined ? null : { backgroundColor: props.tintColor },
        props.contentStyle,
      ]}
      material="chrome"
      radius={props.radius ?? 20}
      style={props.style}
      {...(props.testID === undefined ? {} : { testID: props.testID })}
    >
      {props.children}
    </GlassSurface>
  );
}

export interface LiquidGlassGroupProps {
  readonly testID?: string;
  readonly children?: ReactNode;
  readonly spacing?: number;
  readonly style?: StyleProp<ViewStyle>;
}

/** Groups neighboring Liquid Glass surfaces so they share an effect container on iOS 26+. */
export function LiquidGlassGroup(props: LiquidGlassGroupProps) {
  return (
    <View style={props.style} testID={props.testID}>
      {props.children}
    </View>
  );
}

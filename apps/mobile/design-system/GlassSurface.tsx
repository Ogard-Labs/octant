import type { ReactNode } from "react";
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { glassChromeStyle } from "./materials";
import { radii, type GlassMaterial } from "./tokens";
import { useTheme } from "./theme";

export interface GlassSurfaceProps {
  readonly children?: ReactNode;
  readonly material?: GlassMaterial;
  readonly radius?: number;
  readonly style?: StyleProp<ViewStyle>;
  readonly contentStyle?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/**
 * Panel surface. In glass mode: a translucent tinted fill over the ground (web
 * adds a backdrop blur). In flat mode: solid Distilled fill with a hairline
 * border.
 *
 * Native glass draws no blur view: expo-blur sets its intensity through a
 * paused UIViewPropertyAnimator in every view, so with glass on by default the
 * iOS acceptance run never saw the app go idle and timed out typing into the
 * composer. The desktop's glass tints its panes rather than blurring too.
 */
export function GlassSurface(props: GlassSurfaceProps) {
  const { scheme, colors, increasedContrast, surfaceStyle, materials } = useTheme();
  const material = props.material ?? "regular";
  const radius = props.radius ?? radii.md;
  // Android toolbars and message fields use tonal surfaces. Picture panels
  // can still be translucent independently of the floating controls.
  const flat =
    surfaceStyle === "flat" ||
    (Platform.OS === "android" && (material === "chrome" || material === "thick"));
  const fill =
    material === "thick"
      ? colors.composer
      : material === "thin" || material === "ultraThin"
        ? colors.surfaceSolid
        : colors.surfaceElevatedSolid;
  const chrome = flat
    ? ({
        backgroundColor: fill,
        borderRadius: radius,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: increasedContrast ? colors.hairlineStrong : colors.border,
        overflow: "hidden",
      } satisfies ViewStyle)
    : glassChromeStyle(material, radius, scheme, materials[material]);

  return (
    <View style={[chrome, props.style]} testID={props.testID}>
      {/* The outer chrome already carries the fill and shadow; clipping sits
          here so rounded children stay inside the border without clipping the
          outer iOS drop shadow. It does not grow: React Native keeps Yoga's
          old stretch, where a growing child makes its parent take all the
          height left to it, so the offline demo's banner filled an Android
          phone's screen and left the app no room. A caller that sizes the
          surface makes its content fill it through `contentStyle`. */}
      <View
        style={[
          { borderRadius: radius, overflow: "hidden" },
          flat ? { backgroundColor: fill } : null,
          props.contentStyle,
        ]}
      >
        {props.children}
      </View>
    </View>
  );
}

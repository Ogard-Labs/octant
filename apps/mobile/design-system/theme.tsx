import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  View,
  useColorScheme,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import type { ThemeSettings } from "@octant/contracts/theme";
import { buildGlassMaterials, materialsForScheme, type GlassMaterialRecipe } from "./materials";
import { resolveThemeScheme, type ColorSchemePreference } from "./resolveThemeScheme";
import type { AccentStylePreference, SurfaceStylePreference } from "./themeTypes";
import { canvasLookThemeSettings } from "./lookTheme";
import { colorsForScheme, type GlassMaterial, type ThemeColors, type ThemeScheme } from "./tokens";

export type { ColorSchemePreference } from "./resolveThemeScheme";
export type { AccentStylePreference, SurfaceStylePreference } from "./themeTypes";

export interface ThemeContextValue {
  readonly preference: ColorSchemePreference;
  readonly scheme: ThemeScheme;
  readonly surfaceStyle: SurfaceStylePreference;
  readonly accentStyle: AccentStylePreference;
  readonly colors: ThemeColors;
  readonly materials: Record<GlassMaterial, GlassMaterialRecipe>;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

export { resolveThemeScheme };

export function ThemeProvider(props: {
  readonly children: ReactNode;
  readonly preference: ColorSchemePreference;
  readonly surfaceStyle?: SurfaceStylePreference;
  readonly accentStyle?: AccentStylePreference;
}) {
  const systemScheme = useColorScheme();
  const [reduceTransparency, setReduceTransparency] = useState(false);
  useEffect(() => {
    let active = true;
    if (typeof AccessibilityInfo?.isReduceTransparencyEnabled === "function") {
      void AccessibilityInfo.isReduceTransparencyEnabled()
        .then((enabled) => {
          if (active) setReduceTransparency(enabled);
        })
        .catch(() => undefined);
    }
    const subscription =
      typeof AccessibilityInfo?.addEventListener === "function"
        ? AccessibilityInfo.addEventListener("reduceTransparencyChanged", (enabled) => {
            if (active) setReduceTransparency(enabled);
          })
        : undefined;
    return () => {
      active = false;
      subscription?.remove();
    };
  }, []);
  const surfaceStyle: SurfaceStylePreference = reduceTransparency
    ? "flat"
    : (props.surfaceStyle ?? "glass");
  const accentStyle: AccentStylePreference = props.accentStyle ?? "colour";
  const value = useMemo(() => {
    const scheme = resolveThemeScheme(props.preference, systemScheme);
    return {
      preference: props.preference,
      scheme,
      surfaceStyle,
      accentStyle,
      colors: colorsForScheme(scheme, accentStyle),
      materials: materialsForScheme(scheme),
    } satisfies ThemeContextValue;
  }, [accentStyle, props.preference, surfaceStyle, systemScheme]);

  return <ThemeContext.Provider value={value}>{props.children}</ThemeContext.Provider>;
}

export function PairedPalette(props: {
  readonly settings: ThemeSettings | undefined;
  readonly children: ReactNode;
}) {
  const local = useTheme();
  const value = useMemo<ThemeContextValue>(() => {
    const settings = props.settings;
    if (!settings) return local;
    const accentStyle = settings.style === "mono" || settings.increasedContrast ? "mono" : "colour";
    const colors = colorsForScheme(local.scheme, accentStyle, settings);
    return { ...local, accentStyle, colors, materials: buildGlassMaterials(colors, local.scheme) };
  }, [local, props.settings]);
  return <ThemeContext.Provider value={value}>{props.children}</ThemeContext.Provider>;
}

/**
 * Draws a Canvas's own blocks in its look: the look's scheme and palette
 * whatever the phone's, on the look's ground. A Canvas without a look draws
 * in the phone's theme, as before.
 */
export function CanvasLookPalette(props: {
  readonly brand: Readonly<Record<string, string>> | undefined;
  readonly style?: StyleProp<ViewStyle>;
  /** Added to `style` when a look paints the ground. */
  readonly lookStyle?: StyleProp<ViewStyle>;
  readonly testID?: string;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly children: ReactNode;
}) {
  const local = useTheme();
  const look = useMemo(() => canvasLookThemeSettings(props.brand), [props.brand]);
  const value = useMemo<ThemeContextValue | undefined>(() => {
    if (look === undefined) return undefined;
    const colors = colorsForScheme(look.scheme, "colour", look.settings);
    return {
      ...local,
      scheme: look.scheme,
      accentStyle: "colour",
      colors,
      materials: buildGlassMaterials(colors, look.scheme),
    };
  }, [local, look]);
  if (value === undefined) {
    return (
      <View onLayout={props.onLayout} style={props.style} testID={props.testID}>
        {props.children}
      </View>
    );
  }
  return (
    <ThemeContext.Provider value={value}>
      <View
        onLayout={props.onLayout}
        style={[props.style, props.lookStyle, { backgroundColor: value.colors.canvas }]}
        testID={props.testID}
      >
        {props.children}
      </View>
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (value === undefined) {
    throw new Error("useTheme requires ThemeProvider.");
  }
  return value;
}

/** Optional theme access for leaves that may render outside ThemeProvider in tests. */
export function useOptionalTheme(): ThemeContextValue | undefined {
  return useContext(ThemeContext);
}

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Platform,
  View,
  useColorScheme,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import type { ThemeSettings } from "@octant/contracts/theme";
import { buildGlassMaterials, type GlassMaterialRecipe } from "./materials";
import { resolveThemeScheme, type ColorSchemePreference } from "./resolveThemeScheme";
import type {
  AccentStylePreference,
  MobileCustomTheme,
  MobileThemePresetId,
  SurfaceStylePreference,
} from "./themeTypes";
import { topTone } from "./groundLegibility";
import type { GroundPicture } from "./groundPrint";
import { canvasLookThemeSettings } from "./lookTheme";
import {
  colorsForScheme,
  hasActiveGroundPicture,
  openRowColors,
  type GlassMaterial,
  type ThemeColors,
  type ThemeScheme,
} from "./tokens";

export type { ColorSchemePreference } from "./resolveThemeScheme";
export type {
  AccentStylePreference,
  MobileCustomTheme,
  MobileThemePresetId,
  SurfaceStylePreference,
} from "./themeTypes";

export interface ThemeContextValue {
  readonly preference: ColorSchemePreference;
  readonly scheme: ThemeScheme;
  readonly surfaceStyle: SurfaceStylePreference;
  readonly accentStyle: AccentStylePreference;
  readonly themePresetId: MobileThemePresetId;
  readonly customTheme?: MobileCustomTheme | undefined;
  readonly reduceTransparency: boolean;
  readonly increasedContrast: boolean;
  /** Whether a background picture is active after accessibility checks (Increase Contrast). */
  readonly backgroundActive: boolean;
  /** That picture, or the plain page. */
  readonly background: GroundPicture;
  /** The paint for a cover at the top of the stage that passes for the background there. */
  readonly topTone: string;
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
  readonly themePresetId?: MobileThemePresetId;
  readonly customTheme?: MobileCustomTheme | undefined;
  readonly backgroundPicture?: GroundPicture | undefined;
  readonly customBackgroundUri?: string | undefined;
  /** Override for tests; live apps observe system Reduce Transparency automatically. */
  readonly reduceTransparencyOverride?: boolean | undefined;
  /** Override for tests; live apps observe system Increase Contrast automatically. */
  readonly increasedContrastOverride?: boolean | undefined;
}) {
  const systemScheme = useColorScheme();
  const [systemReduceTransparency, setSystemReduceTransparency] = useState(false);
  const [systemIncreasedContrast, setSystemIncreasedContrast] = useState(false);

  useEffect(() => {
    let active = true;
    if (typeof AccessibilityInfo?.isReduceTransparencyEnabled === "function") {
      void AccessibilityInfo.isReduceTransparencyEnabled()
        .then((enabled) => {
          if (active) setSystemReduceTransparency(enabled);
        })
        .catch(() => undefined);
    }
    const transparencySub =
      typeof AccessibilityInfo?.addEventListener === "function"
        ? AccessibilityInfo.addEventListener("reduceTransparencyChanged", (enabled) => {
            if (active) setSystemReduceTransparency(enabled);
          })
        : undefined;

    const android = Platform.OS === "android";
    const contrastPromise = android
      ? AccessibilityInfo?.isHighTextContrastEnabled?.()
      : AccessibilityInfo?.isDarkerSystemColorsEnabled?.();
    void contrastPromise
      ?.then((enabled) => {
        if (active) setSystemIncreasedContrast(enabled);
      })
      .catch(() => undefined);
    const contrastSub =
      typeof AccessibilityInfo?.addEventListener === "function"
        ? AccessibilityInfo.addEventListener(
            android ? "highTextContrastChanged" : "darkerSystemColorsChanged",
            (enabled) => {
              if (active) setSystemIncreasedContrast(enabled);
            },
          )
        : undefined;

    return () => {
      active = false;
      transparencySub?.remove();
      contrastSub?.remove();
    };
  }, []);

  const reduceTransparency = props.reduceTransparencyOverride ?? systemReduceTransparency;
  const increasedContrast = props.increasedContrastOverride ?? systemIncreasedContrast;
  const surfaceStyle: SurfaceStylePreference =
    reduceTransparency || increasedContrast ? "flat" : (props.surfaceStyle ?? "glass");
  const accentStyle: AccentStylePreference = increasedContrast
    ? "mono"
    : (props.accentStyle ?? "colour");
  const themePresetId: MobileThemePresetId = props.themePresetId ?? "system";
  const backgroundActive = hasActiveGroundPicture({
    picture: props.backgroundPicture,
    customImageUri: props.customBackgroundUri,
    increasedContrast,
  });

  const background = backgroundActive ? (props.backgroundPicture ?? "plain") : "plain";

  const customTheme = props.customTheme;
  const value = useMemo(() => {
    const scheme = resolveThemeScheme(props.preference, systemScheme);
    const colors = colorsForScheme(scheme, accentStyle, undefined, {
      presetId: themePresetId,
      customTheme,
      increasedContrast,
      surfaceStyle,
      overPicture: backgroundActive,
    });
    return {
      preference: props.preference,
      scheme,
      surfaceStyle,
      accentStyle,
      themePresetId,
      ...(customTheme === undefined ? {} : { customTheme }),
      reduceTransparency,
      increasedContrast,
      backgroundActive,
      background,
      topTone: topTone(background, colors, scheme),
      colors,
      materials: buildGlassMaterials(colors, scheme),
    } satisfies ThemeContextValue;
  }, [
    accentStyle,
    background,
    backgroundActive,
    customTheme,
    increasedContrast,
    props.preference,
    reduceTransparency,
    surfaceStyle,
    systemScheme,
    themePresetId,
  ]);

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
    const increasedContrast = local.increasedContrast || settings.increasedContrast;
    const accentStyle = settings.style === "mono" || increasedContrast ? "mono" : "colour";
    const surfaceStyle: SurfaceStylePreference =
      local.reduceTransparency || increasedContrast ? "flat" : local.surfaceStyle;
    const backgroundActive = increasedContrast ? false : local.backgroundActive;
    const background = backgroundActive ? local.background : "plain";
    const colors = colorsForScheme(local.scheme, accentStyle, settings, {
      increasedContrast,
      surfaceStyle,
      overPicture: backgroundActive,
    });
    return {
      ...local,
      accentStyle,
      surfaceStyle,
      increasedContrast,
      backgroundActive,
      background,
      topTone: topTone(background, colors, local.scheme),
      colors,
      materials: buildGlassMaterials(colors, local.scheme),
    };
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
    const colors = colorsForScheme(look.scheme, "colour", look.settings, {
      increasedContrast: local.increasedContrast,
      surfaceStyle: local.surfaceStyle,
    });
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

/** The theme's colours for a list row, which are others on the one the list is showing. */
export function useRowColors(open: boolean): ThemeColors {
  const { colors, scheme } = useTheme();
  return useMemo(() => (open ? openRowColors(colors, scheme) : colors), [colors, open, scheme]);
}

/** Optional theme access for leaves that may render outside ThemeProvider in tests. */
export function useOptionalTheme(): ThemeContextValue | undefined {
  return useContext(ThemeContext);
}

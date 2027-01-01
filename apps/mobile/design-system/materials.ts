import { Platform, StyleSheet, type ViewStyle } from "react-native";
import { withAlpha } from "./tone";
import {
  darkColors,
  lightColors,
  radii,
  type GlassMaterial,
  type ThemeColors,
  type ThemeScheme,
} from "./tokens";

/** The one soft drop of what stands at a thread's foot: the desktop's `--octant-shadow-card-float`. */
export const CARD_FLOAT = {
  light: "0px 18px 44px -22px rgba(70, 50, 20, 0.26)",
  dark: "0px 16px 36px -20px rgba(0, 0, 0, 0.6)",
} as const satisfies Record<ThemeScheme, string>;

export interface GlassMaterialRecipe {
  readonly fill: string;
  readonly blurIntensity: number;
  readonly blurTint: "dark" | "light" | "default";
  readonly borderColor: string;
  readonly shadowOpacity: number;
}

export function buildGlassMaterials(
  c: ThemeColors,
  blurTint: "light" | "dark",
): Record<GlassMaterial, GlassMaterialRecipe> {
  return {
    ultraThin: {
      fill: withAlpha(c.surfaceSolid, blurTint === "light" ? 0.38 : 0.34),
      blurIntensity: 22,
      blurTint,
      borderColor: c.glassStroke,
      shadowOpacity: blurTint === "light" ? 0.05 : 0.24,
    },
    thin: {
      fill: c.glassFillThin,
      blurIntensity: 32,
      blurTint,
      borderColor: c.glassStroke,
      shadowOpacity: blurTint === "light" ? 0.06 : 0.28,
    },
    regular: {
      fill: c.glassFillRegular,
      blurIntensity: 48,
      blurTint,
      borderColor: c.glassStroke,
      shadowOpacity: blurTint === "light" ? 0.08 : 0.32,
    },
    thick: {
      fill: c.glassFillThick,
      blurIntensity: 62,
      blurTint,
      borderColor: c.glassStroke,
      shadowOpacity: blurTint === "light" ? 0.1 : 0.36,
    },
    chrome: {
      fill: c.glassFillChrome,
      blurIntensity: 40,
      blurTint,
      borderColor: c.glassStroke,
      shadowOpacity: blurTint === "light" ? 0.08 : 0.32,
    },
  };
}

export const lightGlassMaterials = buildGlassMaterials(lightColors, "light");
export const darkGlassMaterials = buildGlassMaterials(darkColors, "dark");

/** @deprecated Prefer useTheme().materials — static light fallback. */
export const glassMaterials = lightGlassMaterials;

export function materialsForScheme(
  scheme: ThemeScheme,
): Record<GlassMaterial, GlassMaterialRecipe> {
  return scheme === "dark" ? darkGlassMaterials : lightGlassMaterials;
}

export function glassChromeStyle(
  material: GlassMaterial = "regular",
  radius: number = radii.md,
  scheme: ThemeScheme = "light",
  recipe = materialsForScheme(scheme)[material],
): ViewStyle {
  const colors = scheme === "dark" ? darkColors : lightColors;

  const base: ViewStyle = {
    backgroundColor: recipe.fill,
    borderRadius: radius,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: recipe.borderColor,
  };

  if (Platform.OS === "web") {
    return {
      ...base,
      overflow: "hidden",
      ...({
        backdropFilter: `blur(${recipe.blurIntensity}px)`,
        WebkitBackdropFilter: `blur(${recipe.blurIntensity}px)`,
        boxShadow: `0 10px 30px rgba(0,0,0,${recipe.shadowOpacity})`,
      } as ViewStyle),
    };
  }

  // Android draws elevation shadows behind translucent fills (creating a muddy
  // dark box), so only iOS receives the outer drop shadow; callers clip child
  // content on an inner wrapper rather than putting `overflow: "hidden"` on
  // the shadow-bearing view.
  if (Platform.OS === "android") {
    return {
      ...base,
      overflow: "hidden",
    };
  }

  return {
    ...base,
    shadowColor: colors.shadow,
    shadowOpacity: recipe.shadowOpacity,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
  };
}

export function glassPressedOverlayFor(scheme: ThemeScheme): string {
  return scheme === "dark" ? "rgba(240, 240, 240, 0.06)" : "rgba(27, 27, 27, 0.04)";
}

/** @deprecated Prefer glassPressedOverlayFor(scheme). */
export const glassPressedOverlay = glassPressedOverlayFor("light");

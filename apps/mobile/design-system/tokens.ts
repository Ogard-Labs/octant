import {
  DEFAULT_THEME_SETTINGS,
  decodeThemeSettings,
  type ThemePresetId,
  type ThemeSettings,
} from "@octant/contracts/theme";
import { resolveEffectiveTokens, type ResolvedTheme } from "@octant/theme/fallback";
import { contrastRatio, oklchToHex } from "@octant/theme/color";
import { mixHex, readableAccent, readableText } from "@octant/theme/contrast";
import { THEME_PRESETS, type ThemePreset } from "@octant/theme";
import { GROUND_LIFT, GROUND_VEIL } from "./groundLegibility";
import { withAlpha } from "./tone";
import {
  DEFAULT_DARK_TOKENS,
  DEFAULT_LIGHT_TOKENS,
  getDefaultToken,
  MONO_STYLE_TOKENS,
} from "@octant/theme/tokens";
import type { GroundEffect, GroundPicture } from "./groundPrint";
import type {
  AccentStylePreference,
  CustomAccentId,
  CustomSurfaceToneId,
  CustomTintStrength,
  MobileCustomTheme,
  MobileExtendedPresetId,
  MobileThemePresetId,
  SurfaceStylePreference,
} from "./themeTypes";

/** The workspace and controls share desktop paints. Native bars own their material. */
export type ThemeScheme = "light" | "dark";

/**
 * The spot of each bundled picture that stands out most from its page: the
 * brightest in the dark print, the darkest in the light one. Measured from the
 * files; it sets how strongly the picture may be drawn under text.
 */
const PICTURE_PEAK: Readonly<
  Partial<Record<GroundPicture, Readonly<Record<ThemeScheme, string>>>>
> = {
  "soft-glow": { light: "#abcdff", dark: "#25717d" },
  "soft-graphite": { light: "#dad9df", dark: "#3c3b41" },
  "soft-sunset": { light: "#f6bacc", dark: "#efa63d" },
  atmosphere: { light: "#d1d1d1", dark: "#ffffff" },
};
/** A person's own photo may hold black or white. */
const PHOTO_PEAK: Readonly<Record<ThemeScheme, string>> = { light: "#000000", dark: "#ffffff" };

/** That spot for a picture. */
export function picturePeak(picture: GroundPicture, scheme: ThemeScheme): string {
  return (PICTURE_PEAK[picture] ?? PHOTO_PEAK)[scheme];
}

/** Whether a background picture is actively drawn for the current accessibility state. */
export function hasActiveGroundPicture(input: {
  readonly picture?: GroundPicture | undefined;
  readonly customImageUri?: string | undefined;
  readonly increasedContrast?: boolean | undefined;
}): boolean {
  if (input.increasedContrast === true) return false;
  const picture = input.picture ?? "plain";
  if (picture === "plain") return false;
  if (picture === "custom") return input.customImageUri !== undefined;
  return true;
}

export interface CustomSurfaceToneOption {
  readonly id: CustomSurfaceToneId;
  readonly label: string;
  readonly hue: number;
  /** True-black OLED surfaces in dark mode. */
  readonly oled?: boolean;
  /** Subtle dark-mode lightness shift (`< 0` deeper carbon, `> 0` lifted grey). */
  readonly darkLShift?: number;
  /** Base chroma multiplier (`0` stays pure neutral graphite). */
  readonly baseChroma: number;
  readonly swatchDark: string;
  readonly swatchLight: string;
}

export interface CustomAccentOption {
  readonly id: CustomAccentId;
  readonly label: string;
  readonly hue: number;
  readonly chroma: number;
  readonly mono?: boolean;
  readonly dotDark: string;
  readonly dotLight: string;
}

/** Surface tone families available in the mobile Theme Studio. */
export const CUSTOM_SURFACE_TONES: readonly [
  CustomSurfaceToneOption,
  ...CustomSurfaceToneOption[],
] = [
  {
    id: "neutral",
    label: "Graphite",
    hue: 255,
    darkLShift: 0.022,
    baseChroma: 0.14,
    swatchDark: "#24252a",
    swatchLight: "#f4f5f7",
  },
  {
    id: "carbon",
    label: "Carbon",
    hue: 260,
    darkLShift: -0.022,
    baseChroma: 0,
    swatchDark: "#101113",
    swatchLight: "#f1f2f4",
  },
  {
    id: "charcoal",
    label: "Charcoal",
    hue: 64,
    darkLShift: 0.012,
    baseChroma: 0.34,
    swatchDark: "#23211e",
    swatchLight: "#f4f3f0",
  },
  {
    id: "titanium",
    label: "Titanium",
    hue: 242,
    darkLShift: 0.014,
    baseChroma: 0.45,
    swatchDark: "#21232b",
    swatchLight: "#eff1f5",
  },
  {
    id: "oled",
    label: "OLED",
    hue: 250,
    oled: true,
    baseChroma: 0,
    swatchDark: "#000000",
    swatchLight: "#ffffff",
  },
  {
    id: "midnight",
    label: "Midnight",
    hue: 252,
    baseChroma: 1.4,
    swatchDark: oklchToHex({ l: 0.21, c: 0.036, h: 252 }),
    swatchLight: oklchToHex({ l: 0.945, c: 0.018, h: 252 }),
  },
  {
    id: "ocean",
    label: "Ocean",
    hue: 215,
    baseChroma: 1.4,
    swatchDark: oklchToHex({ l: 0.21, c: 0.034, h: 215 }),
    swatchLight: oklchToHex({ l: 0.945, c: 0.018, h: 215 }),
  },
  {
    id: "teal",
    label: "Abyssal",
    hue: 188,
    baseChroma: 1.4,
    swatchDark: oklchToHex({ l: 0.21, c: 0.032, h: 188 }),
    swatchLight: oklchToHex({ l: 0.945, c: 0.017, h: 188 }),
  },
  {
    id: "pine",
    label: "Forest",
    hue: 152,
    baseChroma: 1.35,
    swatchDark: oklchToHex({ l: 0.21, c: 0.032, h: 152 }),
    swatchLight: oklchToHex({ l: 0.945, c: 0.016, h: 152 }),
  },
  {
    id: "sage",
    label: "Matcha",
    hue: 125,
    baseChroma: 1.25,
    swatchDark: oklchToHex({ l: 0.21, c: 0.028, h: 125 }),
    swatchLight: oklchToHex({ l: 0.948, c: 0.016, h: 125 }),
  },
  {
    id: "espresso",
    label: "Espresso",
    hue: 62,
    baseChroma: 1.35,
    swatchDark: oklchToHex({ l: 0.21, c: 0.028, h: 62 }),
    swatchLight: oklchToHex({ l: 0.95, c: 0.018, h: 62 }),
  },
  {
    id: "crimson",
    label: "Garnet",
    hue: 18,
    baseChroma: 1.45,
    swatchDark: oklchToHex({ l: 0.21, c: 0.038, h: 18 }),
    swatchLight: oklchToHex({ l: 0.945, c: 0.018, h: 18 }),
  },
  {
    id: "plum",
    label: "Velvet",
    hue: 332,
    baseChroma: 1.45,
    swatchDark: oklchToHex({ l: 0.21, c: 0.038, h: 332 }),
    swatchLight: oklchToHex({ l: 0.945, c: 0.018, h: 332 }),
  },
  {
    id: "indigo",
    label: "Amethyst",
    hue: 288,
    baseChroma: 1.5,
    swatchDark: oklchToHex({ l: 0.21, c: 0.042, h: 288 }),
    swatchLight: oklchToHex({ l: 0.945, c: 0.018, h: 288 }),
  },
  {
    id: "slate",
    label: "Glacier",
    hue: 230,
    baseChroma: 0.85,
    swatchDark: oklchToHex({ l: 0.22, c: 0.018, h: 230 }),
    swatchLight: oklchToHex({ l: 0.95, c: 0.011, h: 230 }),
  },
];

/** Accent colors available in the mobile Theme Studio (all WCAG-checked at render time). */
export const CUSTOM_ACCENT_OPTIONS: readonly [CustomAccentOption, ...CustomAccentOption[]] = [
  {
    id: "cobalt",
    label: "Cobalt",
    hue: 256,
    chroma: 0.19,
    dotDark: oklchToHex({ l: 0.72, c: 0.17, h: 256 }),
    dotLight: oklchToHex({ l: 0.48, c: 0.18, h: 256 }),
  },
  {
    id: "sky",
    label: "Sky",
    hue: 224,
    chroma: 0.16,
    dotDark: oklchToHex({ l: 0.76, c: 0.15, h: 224 }),
    dotLight: oklchToHex({ l: 0.48, c: 0.15, h: 224 }),
  },
  {
    id: "turquoise",
    label: "Turquoise",
    hue: 192,
    chroma: 0.15,
    dotDark: oklchToHex({ l: 0.78, c: 0.14, h: 192 }),
    dotLight: oklchToHex({ l: 0.48, c: 0.13, h: 192 }),
  },
  {
    id: "mint",
    label: "Aurora",
    hue: 168,
    chroma: 0.16,
    dotDark: oklchToHex({ l: 0.8, c: 0.15, h: 168 }),
    dotLight: oklchToHex({ l: 0.47, c: 0.14, h: 168 }),
  },
  {
    id: "emerald",
    label: "Emerald",
    hue: 148,
    chroma: 0.17,
    dotDark: oklchToHex({ l: 0.76, c: 0.16, h: 148 }),
    dotLight: oklchToHex({ l: 0.46, c: 0.15, h: 148 }),
  },
  {
    id: "lime",
    label: "Matcha",
    hue: 124,
    chroma: 0.16,
    dotDark: oklchToHex({ l: 0.8, c: 0.15, h: 124 }),
    dotLight: oklchToHex({ l: 0.47, c: 0.14, h: 124 }),
  },
  {
    id: "amber",
    label: "Amber",
    hue: 84,
    chroma: 0.16,
    dotDark: oklchToHex({ l: 0.8, c: 0.15, h: 84 }),
    dotLight: oklchToHex({ l: 0.5, c: 0.14, h: 84 }),
  },
  {
    id: "marigold",
    label: "Marigold",
    hue: 64,
    chroma: 0.17,
    dotDark: oklchToHex({ l: 0.78, c: 0.16, h: 64 }),
    dotLight: oklchToHex({ l: 0.49, c: 0.15, h: 64 }),
  },
  {
    id: "orange",
    label: "Tangerine",
    hue: 46,
    chroma: 0.18,
    dotDark: oklchToHex({ l: 0.76, c: 0.17, h: 46 }),
    dotLight: oklchToHex({ l: 0.49, c: 0.16, h: 46 }),
  },
  {
    id: "copper",
    label: "Copper",
    hue: 38,
    chroma: 0.13,
    dotDark: oklchToHex({ l: 0.74, c: 0.13, h: 38 }),
    dotLight: oklchToHex({ l: 0.48, c: 0.13, h: 38 }),
  },
  {
    id: "coral",
    label: "Coral",
    hue: 26,
    chroma: 0.17,
    dotDark: oklchToHex({ l: 0.74, c: 0.16, h: 26 }),
    dotLight: oklchToHex({ l: 0.48, c: 0.16, h: 26 }),
  },
  {
    id: "crimson",
    label: "Crimson",
    hue: 16,
    chroma: 0.19,
    dotDark: oklchToHex({ l: 0.71, c: 0.18, h: 16 }),
    dotLight: oklchToHex({ l: 0.48, c: 0.18, h: 16 }),
  },
  {
    id: "rose",
    label: "Sakura",
    hue: 354,
    chroma: 0.17,
    dotDark: oklchToHex({ l: 0.76, c: 0.15, h: 354 }),
    dotLight: oklchToHex({ l: 0.48, c: 0.16, h: 354 }),
  },
  {
    id: "pink",
    label: "Magenta",
    hue: 332,
    chroma: 0.18,
    dotDark: oklchToHex({ l: 0.75, c: 0.17, h: 332 }),
    dotLight: oklchToHex({ l: 0.48, c: 0.17, h: 332 }),
  },
  {
    id: "violet",
    label: "Violet",
    hue: 296,
    chroma: 0.18,
    dotDark: oklchToHex({ l: 0.75, c: 0.17, h: 296 }),
    dotLight: oklchToHex({ l: 0.47, c: 0.17, h: 296 }),
  },
  {
    id: "indigo",
    label: "Indigo",
    hue: 274,
    chroma: 0.18,
    dotDark: oklchToHex({ l: 0.74, c: 0.17, h: 274 }),
    dotLight: oklchToHex({ l: 0.47, c: 0.17, h: 274 }),
  },
  {
    id: "steel",
    label: "Steel",
    hue: 232,
    chroma: 0.055,
    dotDark: oklchToHex({ l: 0.78, c: 0.055, h: 232 }),
    dotLight: oklchToHex({ l: 0.42, c: 0.06, h: 232 }),
  },
  {
    id: "stone",
    label: "Tungsten",
    hue: 78,
    chroma: 0.07,
    dotDark: oklchToHex({ l: 0.8, c: 0.07, h: 78 }),
    dotLight: oklchToHex({ l: 0.44, c: 0.075, h: 78 }),
  },
  {
    id: "mono",
    label: "Mono",
    hue: 255,
    chroma: 0,
    mono: true,
    dotDark: "#e5e5ea",
    dotLight: "#2c2c2e",
  },
];

const TINT_STRENGTH_FACTOR: Readonly<Record<CustomTintStrength, number>> = {
  subtle: 0.65,
  balanced: 1.25,
  rich: 2.0,
};

export function isCustomSurfaceToneId(value: unknown): value is CustomSurfaceToneId {
  return typeof value === "string" && CUSTOM_SURFACE_TONES.some((tone) => tone.id === value);
}

export function isCustomAccentId(value: unknown): value is CustomAccentId {
  return typeof value === "string" && CUSTOM_ACCENT_OPTIONS.some((accent) => accent.id === value);
}

export function isCustomTintStrength(value: unknown): value is CustomTintStrength {
  return value === "subtle" || value === "balanced" || value === "rich";
}

interface MobileOklchSpec {
  readonly surfaceHue: number;
  readonly accentHue: number;
  readonly accentChroma: number;
  readonly surfaceScale: number;
  readonly darkLShift?: number;
  readonly oled?: boolean;
  readonly mono?: boolean;
}

function buildOklchRoleTokens(mode: ThemeScheme, spec: MobileOklchSpec): Record<string, string> {
  const hue = spec.surfaceHue;
  const lean = spec.surfaceScale;
  const shift = spec.darkLShift ?? 0;
  const c = (l: number, chroma: number) => oklchToHex({ l, c: chroma * lean, h: hue });
  const accentHex = (l: number) =>
    oklchToHex({ l, c: spec.mono ? 0 : spec.accentChroma, h: spec.accentHue });

  if (mode === "light") {
    const appBg = spec.oled ? "#f7f7f8" : c(0.96, 0.009);
    const sidebarBg = spec.oled ? "#f0f1f4" : c(0.942, 0.012);
    const workspaceBg = spec.oled ? "#ffffff" : c(0.992, 0.004);
    const accent = spec.mono ? "#1f2024" : accentHex(0.47);
    return {
      ...DEFAULT_LIGHT_TOKENS,
      "app-background": appBg,
      chrome: appBg,
      sidebar: sidebarBg,
      workspace: workspaceBg,
      floating: spec.oled ? "#ffffff" : c(0.985, 0.006),
      control: spec.oled ? "#ededf0" : c(0.935, 0.012),
      "control-hover": spec.oled ? "#e4e4e8" : c(0.908, 0.014),
      "control-pressed": spec.oled ? "#dadadf" : c(0.88, 0.016),
      border: spec.oled ? "#dcdce0" : c(0.885, 0.014),
      "border-strong": spec.oled ? "#bcbcc2" : c(0.76, 0.016),
      "divider-strong": c(0.54, 0.018),
      "text-strong": c(0.22, 0.014),
      "text-primary": c(0.36, 0.014),
      "text-secondary": c(0.44, 0.015),
      "text-muted": c(0.51, 0.014),
      "text-faint": c(0.68, 0.012),
      selection: spec.oled ? "#e4e6eb" : c(0.915, 0.024),
      accent,
      "accent-text": accent,
      "focus-ring": accent,
      "accent-foreground":
        contrastRatio("#ffffff", accent) >= contrastRatio("#141414", accent)
          ? "#ffffff"
          : "#141414",
      "primary-foreground":
        contrastRatio("#ffffff", accent) >= contrastRatio("#141414", accent)
          ? "#ffffff"
          : "#141414",
    };
  }

  const accent = spec.mono ? "#eceef2" : accentHex(0.77);
  const accentFg =
    contrastRatio("#141414", accent) >= contrastRatio("#ffffff", accent) ? "#141414" : "#ffffff";
  if (spec.oled) {
    return {
      ...DEFAULT_DARK_TOKENS,
      "app-background": "#000000",
      chrome: "#050506",
      sidebar: "#000000",
      workspace: "#070709",
      floating: "#131317",
      control: "#1b1b21",
      "control-hover": "#24242c",
      "control-pressed": "#2d2d37",
      border: "#282831",
      "border-strong": "#3e3e4b",
      "divider-strong": "#737384",
      "text-strong": "#f3f4f6",
      "text-primary": "#d5d7dd",
      "text-secondary": "#a3a7b2",
      "text-muted": "#8e939f",
      "text-faint": "#646874",
      selection: "#262730",
      accent,
      "accent-text": accent,
      "focus-ring": accent,
      "accent-foreground": accentFg,
      "primary-foreground": accentFg,
    };
  }

  const textBoost = Math.max(0, shift) * 0.72;
  return {
    ...DEFAULT_DARK_TOKENS,
    "app-background": c(0.145 + shift, 0.015),
    chrome: c(0.155 + shift, 0.016),
    sidebar: c(0.132 + shift, 0.015),
    workspace: c(0.172 + shift, 0.017),
    floating: c(0.222 + shift, 0.019),
    control: c(0.262 + shift, 0.021),
    "control-hover": c(0.302 + shift, 0.022),
    "control-pressed": c(0.34 + shift, 0.023),
    border: c(0.305 + shift, 0.022),
    "border-strong": c(0.415 + shift, 0.023),
    "divider-strong": c(0.61 + textBoost * 0.4, 0.02),
    "text-strong": c(Math.min(0.96, 0.925 + textBoost), 0.008),
    "text-primary": c(Math.min(0.9, 0.84 + textBoost), 0.01),
    "text-secondary": c(Math.min(0.79, 0.71 + textBoost), 0.012),
    "text-muted": c(Math.min(0.74, 0.655 + textBoost * 1.15), 0.012),
    "text-faint": c(Math.min(0.6, 0.5 + textBoost), 0.011),
    selection: c(0.295 + shift, 0.032),
    accent,
    "accent-text": accent,
    "focus-ring": accent,
    "accent-foreground": accentFg,
    "primary-foreground": accentFg,
  };
}

interface ExtendedMobilePresetSpec {
  readonly id: MobileExtendedPresetId;
  readonly displayName: string;
  readonly description: string;
  readonly surfaceHue: number;
  readonly accentHue: number;
  readonly accentChroma: number;
  readonly surfaceScale: number;
  readonly darkLShift?: number;
  readonly oled?: boolean;
  readonly mono?: boolean;
}

const EXTENDED_PRESET_SPECS: ReadonlyArray<ExtendedMobilePresetSpec> = [
  {
    id: "horizon",
    displayName: "Horizon",
    description: "Carbon greys and silver ink, with a planet and its orbits drawn in characters.",
    surfaceHue: 268,
    accentHue: 268,
    accentChroma: 0,
    surfaceScale: 0.42,
    darkLShift: 0.006,
    mono: true,
  },
  {
    id: "carbon",
    displayName: "Carbon",
    description: "Deep matte zero-chroma carbon surfaces with crisp neutral silver accents.",
    surfaceHue: 260,
    accentHue: 260,
    accentChroma: 0,
    surfaceScale: 0,
    darkLShift: -0.022,
    mono: true,
  },
  {
    id: "graphite",
    displayName: "Graphite",
    description: "Architectural medium-dark grey with crisp panel separation and platinum ink.",
    surfaceHue: 255,
    accentHue: 255,
    accentChroma: 0,
    surfaceScale: 0.16,
    darkLShift: 0.024,
    mono: true,
  },
  {
    id: "titanium",
    displayName: "Titanium",
    description: "Brushed cool-grey titanium surfaces with anodized steel highlights.",
    surfaceHue: 242,
    accentHue: 232,
    accentChroma: 0.06,
    surfaceScale: 0.48,
    darkLShift: 0.014,
  },
  {
    id: "tungsten",
    displayName: "Tungsten",
    description: "Heavy industrial gunmetal grey with warm brushed-tungsten accents.",
    surfaceHue: 250,
    accentHue: 78,
    accentChroma: 0.075,
    surfaceScale: 0.22,
    darkLShift: -0.006,
  },
  {
    id: "basalt",
    displayName: "Basalt",
    description: "Warm volcanic stone-grey surfaces with soft limestone silver accents.",
    surfaceHue: 64,
    accentHue: 64,
    accentChroma: 0,
    surfaceScale: 0.34,
    darkLShift: 0.012,
    mono: true,
  },
  {
    id: "monolith",
    displayName: "Monolith",
    description: "True-black OLED surfaces with stark monochrome silver ink.",
    surfaceHue: 255,
    accentHue: 255,
    accentChroma: 0,
    surfaceScale: 0,
    oled: true,
    mono: true,
  },
  {
    id: "cinder",
    displayName: "Cinder",
    description: "Smoked carbon-ash surfaces with understated warm ember accents.",
    surfaceHue: 28,
    accentHue: 28,
    accentChroma: 0.17,
    surfaceScale: 0.48,
    darkLShift: -0.01,
  },
  {
    id: "jade",
    displayName: "Jade",
    description: "Cool dark slate-charcoal surfaces with tranquil mineral jade highlights.",
    surfaceHue: 185,
    accentHue: 162,
    accentChroma: 0.13,
    surfaceScale: 0.62,
  },
  {
    id: "glacier",
    displayName: "Glacier",
    description: "Steel-grey twilight surfaces with crisp ice-cyan highlights.",
    surfaceHue: 215,
    accentHue: 204,
    accentChroma: 0.14,
    surfaceScale: 0.72,
    darkLShift: 0.012,
  },
  {
    id: "aurora",
    displayName: "Aurora",
    description: "Deep teal and mint, over a soft aurora.",
    surfaceHue: 176,
    accentHue: 164,
    accentChroma: 0.16,
    surfaceScale: 1.85,
  },
  {
    id: "cobalt",
    displayName: "Cobalt",
    description: "Deep sapphire-navy surfaces with electric cobalt highlights.",
    surfaceHue: 254,
    accentHue: 256,
    accentChroma: 0.19,
    surfaceScale: 2.0,
  },
  {
    id: "crimson",
    displayName: "Crimson",
    description: "Rich garnet-charcoal surfaces with vivid ruby crimson.",
    surfaceHue: 16,
    accentHue: 16,
    accentChroma: 0.19,
    surfaceScale: 1.9,
  },
  {
    id: "amber",
    displayName: "Amber",
    description: "Warm roasted-espresso surfaces with radiant golden amber.",
    surfaceHue: 66,
    accentHue: 82,
    accentChroma: 0.16,
    surfaceScale: 1.7,
  },
  {
    id: "violet",
    displayName: "Violet",
    description: "Deep amethyst-indigo surfaces with glowing electric violet.",
    surfaceHue: 290,
    accentHue: 296,
    accentChroma: 0.18,
    surfaceScale: 2.0,
  },
  {
    id: "forest",
    displayName: "Forest",
    description: "Evergreen and leaf green, over the contour lines of a map.",
    surfaceHue: 150,
    accentHue: 146,
    accentChroma: 0.17,
    surfaceScale: 1.85,
  },
  {
    id: "marigold",
    displayName: "Marigold",
    description: "Warm terracotta-umber surfaces with bright marigold orange.",
    surfaceHue: 44,
    accentHue: 54,
    accentChroma: 0.18,
    surfaceScale: 1.8,
  },
  {
    id: "sakura",
    displayName: "Sakura",
    description: "Velvet plum-rose surfaces with soft cherry blossom pink.",
    surfaceHue: 344,
    accentHue: 350,
    accentChroma: 0.16,
    surfaceScale: 1.9,
  },
  {
    id: "turquoise",
    displayName: "Turquoise",
    description: "Abyssal ocean-cyan surfaces with crisp turquoise highlights.",
    surfaceHue: 200,
    accentHue: 192,
    accentChroma: 0.15,
    surfaceScale: 1.9,
  },
  {
    id: "copper",
    displayName: "Copper",
    description: "Smoked bronze surfaces with burnished copper-coral.",
    surfaceHue: 34,
    accentHue: 32,
    accentChroma: 0.15,
    surfaceScale: 1.75,
  },
  {
    id: "nordic",
    displayName: "Nordic",
    description: "Glacier slate and sky blue, over slow silk waves.",
    surfaceHue: 224,
    accentHue: 214,
    accentChroma: 0.15,
    surfaceScale: 1.6,
  },
  {
    id: "matcha",
    displayName: "Matcha",
    description: "Earthy dark tea-moss surfaces with bright matcha lime.",
    surfaceHue: 124,
    accentHue: 124,
    accentChroma: 0.16,
    surfaceScale: 1.7,
  },
];

const EXTENDED_PRESET_MAP: ReadonlyMap<string, ThemePreset> = new Map(
  EXTENDED_PRESET_SPECS.map((spec) => [
    spec.id,
    {
      id: spec.id as ThemePresetId,
      displayName: spec.displayName,
      description: spec.description,
      supportedModes: ["light", "dark"] as const,
      tokens: {
        light: buildOklchRoleTokens("light", {
          surfaceHue: spec.surfaceHue,
          accentHue: spec.accentHue,
          accentChroma: spec.accentChroma,
          surfaceScale: spec.surfaceScale,
          ...(spec.oled ? { oled: true } : {}),
          ...(spec.mono ? { mono: true } : {}),
        }),
        dark: buildOklchRoleTokens("dark", {
          surfaceHue: spec.surfaceHue,
          accentHue: spec.accentHue,
          accentChroma: spec.accentChroma,
          surfaceScale: spec.surfaceScale,
          ...(spec.darkLShift !== undefined ? { darkLShift: spec.darkLShift } : {}),
          ...(spec.oled ? { oled: true } : {}),
          ...(spec.mono ? { mono: true } : {}),
        }),
      },
    } satisfies ThemePreset,
  ]),
);

/** The background a signature theme brings with it; the person's own returns when they leave it. */
export interface SignatureGroundLook {
  readonly picture: Exclude<GroundPicture, "custom">;
  readonly effect: GroundEffect;
}

export const MOBILE_PRESET_SIGNATURE_GROUND: Readonly<
  Partial<Record<MobileThemePresetId, SignatureGroundLook>>
> = {
  horizon: { picture: "pattern-horizon", effect: { kind: "ascii", cell: 10, levels: 4 } },
  aurora: { picture: "pattern-mesh", effect: { kind: "none", cell: 4, levels: 4 } },
  forest: { picture: "pattern-topo", effect: { kind: "none", cell: 4, levels: 4 } },
  nordic: { picture: "pattern-waves", effect: { kind: "none", cell: 4, levels: 4 } },
};

/** Built-in dual-mode presets the phone offers locally in Appearance settings. */
export const MOBILE_THEME_PRESETS: ReadonlyArray<ThemePreset> = [
  ...THEME_PRESETS.filter(
    (preset) => preset.supportedModes.includes("light") && preset.supportedModes.includes("dark"),
  ),
  ...EXTENDED_PRESET_MAP.values(),
];

export function isMobileThemePresetId(value: unknown): value is MobileThemePresetId {
  return (
    typeof value === "string" && MOBILE_THEME_PRESETS.some((preset) => String(preset.id) === value)
  );
}

function resolveCustomThemeTokens(
  scheme: ThemeScheme,
  customTheme: MobileCustomTheme,
): { readonly resolved: Pick<ResolvedTheme, "tokens">; readonly mono: boolean } {
  const tone =
    CUSTOM_SURFACE_TONES.find((entry) => entry.id === customTheme.surfaceTone) ??
    CUSTOM_SURFACE_TONES[0];
  const accent =
    CUSTOM_ACCENT_OPTIONS.find((entry) => entry.id === customTheme.accent) ??
    CUSTOM_ACCENT_OPTIONS[0];
  const strength = TINT_STRENGTH_FACTOR[customTheme.tintStrength];
  const tokens = buildOklchRoleTokens(scheme, {
    surfaceHue: tone.hue,
    accentHue: accent.hue,
    accentChroma: accent.chroma,
    surfaceScale: tone.baseChroma * strength,
    ...(tone.darkLShift !== undefined ? { darkLShift: tone.darkLShift } : {}),
    ...(tone.oled ? { oled: true } : {}),
    ...(accent.mono ? { mono: true } : {}),
  });
  return {
    resolved: { tokens },
    mono: accent.mono === true,
  };
}

export type ThemeColors = {
  /** Workspace canvas (light) / app ground (dark). */
  canvas: string;
  canvasSoft: string;
  /** The sidebar stands a deliberate tonal step off the reading stage, separated by a hairline. */
  sidebar: string;
  /** Active/selected row highlight fill (DESIGN.md › Selection). */
  selection: string;
  /** Primary ink. */
  ink: string;
  body: string;
  bodyStrong: string;
  muted: string;
  mutedSoft: string;
  hairline: string;
  hairlineSoft: string;
  hairlineStrong: string;
  /** Recessed instrument well for terminal, live preview stages, and ask-card detail wells. */
  instrumentWell: string;
  /** Primary proceed button fill on cards above the composer (`text-strong`, never the accent). */
  proceedFill: string;
  /** Contrasting ink drawn on top of `proceedFill`. */
  proceedLabel: string;
  /** Brand accent: the desktop's colour-style accent (or monochrome ink in Mono style). */
  primary: string;
  primaryActive: string;
  primarySoft: string;
  /** Timeline pastels (status stages). */
  stageThinking: string;
  stageReading: string;
  stageEditing: string;
  stageGrepping: string;
  stageDone: string;
  /** Soft atmospheric washes. */
  atmospherePrimary: string;
  atmosphereSecondary: string;
  /** Glass fills for liquid-glass. */
  glassFillThin: string;
  glassFillRegular: string;
  glassFillThick: string;
  glassFillChrome: string;
  glassStroke: string;
  glassStrokeStrong: string;
  glassHighlight: string;
  /** The chosen segment's raised thumb on a glass segmented control. */
  glassThumb: string;
  /** Titles and headings: the strong ink, a step above reading text. */
  textStrong: string;
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  send: string;
  sendLabel: string;
  userBubble: string;
  userBubbleText: string;
  /** Overlays drawn on the user bubble follow the bubble text, not the canvas. */
  onBubbleMuted: string;
  onBubbleFill: string;
  onBubbleStroke: string;
  assistantBubble: string;
  /** Control fills: a secondary button, a segmented track, a person's message. */
  control: string;
  controlHover: string;
  controlPressed: string;
  /** Ink on a solid palette face (a count tile in the light theme). */
  primaryForeground: string;
  /** The colour a raised control casts its shadow in. */
  shadow: string;
  /** Palette hues for the places that name something: count tiles, marks. */
  paletteBlue: string;
  paletteOrange: string;
  palettePurple: string;
  paletteGreen: string;
  paletteTeal: string;
  paletteRed: string;
  paletteYellow: string;
  palettePink: string;
  /** In-content links retain the selected colour style. */
  link: string;
  /** Active interactive accent (Colour) or strong neutral ink (Mono / increased contrast). */
  accent: string;
  /** Ink drawn on top of `accent` when a small control fills with it (e.g. a task checkbox). */
  accentForeground: string;
  accentMuted: string;
  /** High-contrast switch track/knob tokens (`primary` on, `switchTrackOff` off). */
  switchTrackOff: string;
  switchThumbOn: string;
  switchThumbOff: string;
  /** Ink drawn on top of solid status or palette fills (`danger`, `success`, `merged`, `palette*`). */
  statusForeground: string;
  danger: string;
  success: string;
  warning: string;
  merged: string;
  /** Repository and tracker states keep their meaning across presets, including Mono. */
  forgeOpen: string;
  forgeClosed: string;
  forgeMerged: string;
  forgeMuted: string;
  forgeQueued: string;
  forgeProgress: string;
  attention: string;
  backdrop: string;
  /** Legacy aliases */
  background: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  separator: string;
  composer: string;
  decision: string;
  surfaceSolid: string;
  surfaceElevatedSolid: string;
  /** Default canvas gradient mid stop. */
  canvasMid: string;
  atmosphereGradientStart: string;
  atmosphereGradientEnd: string;
  /** Calibrated edge-to-edge reading veils over a full-screen background picture. */
  sidebarVeil: string;
  stageVeil: string;
  sidebarVeilDense: string;
  stageVeilDense: string;
  /**
   * The furthest a background may push the veiled stage and sidebar from their
   * own paint. Backgrounds are held inside it, and with one showing every ink
   * reads on it (`groundLegibility.ts`).
   */
  stageLit: string;
  sidebarLit: string;
};

export interface ThemeColorOptions {
  readonly presetId?: MobileThemePresetId | undefined;
  readonly customTheme?: MobileCustomTheme | undefined;
  readonly increasedContrast?: boolean | undefined;
  readonly surfaceStyle?: SurfaceStylePreference | undefined;
  /** A background shows through the page, so the inks must read on it too. */
  readonly overPicture?: boolean | undefined;
}

function shared(role: string, scheme: ThemeScheme): string {
  return getDefaultToken(role, scheme);
}

function pickContrastInk(background: string, darkInk: string, lightInk: string): string {
  return contrastRatio(lightInk, background) >= contrastRatio(darkInk, background)
    ? lightInk
    : darkInk;
}

/**
 * Resolves layered mobile surfaces directly from the theme's role ladder so
 * dark mode keeps deep obsidian (or true OLED black) ground, light mode keeps
 * crisp paper ground with white cards, sidebar and stage carry a deliberate
 * tonal separation, and hairlines remain crisp rather than muddy.
 */
function resolveMobileColors(
  scheme: ThemeScheme,
  accentStyle: AccentStylePreference,
  resolved?: Pick<ResolvedTheme, "tokens">,
  increasedContrast = false,
  surfaceStyle: SurfaceStylePreference = "glass",
  overPicture = false,
): ThemeColors {
  const token = (role: string) => resolved?.tokens[role] ?? shared(role, scheme);
  const light = scheme === "light";
  const mono = accentStyle === "mono" || increasedContrast;
  const solidSurfaces = surfaceStyle === "flat" || increasedContrast;

  const rawWorkspace = token("workspace");
  const rawAppBackground = token("app-background");
  const rawSidebar = token("sidebar");
  const rawFloating = token("floating");

  // Light mode lays white cards over the off-white paper canvas (`app-background`),
  // while dark mode uses the rich obsidian/tinted `workspace` canvas with elevated
  // `floating` cards and a deeper `sidebar` beside it.
  const canvas = light ? rawAppBackground : rawWorkspace;
  const sidebar =
    rawSidebar.toLowerCase() === canvas.toLowerCase()
      ? mixHex(canvas, "#000000", light ? 0.035 : 0.22)
      : rawSidebar;
  const card = light ? rawWorkspace : mixHex(canvas, rawFloating, 0.72);
  const elevated = light ? rawWorkspace : rawFloating;
  const decision = elevated;
  const strongRaw = token("text-strong");
  const strong = increasedContrast ? (light ? "#000000" : "#ffffff") : strongRaw;
  const composer = light ? rawWorkspace : mixHex(elevated, strong, 0.045);

  const controlBase = token("control");
  const control =
    controlBase.toLowerCase() === canvas.toLowerCase()
      ? mixHex(canvas, strong, light ? 0.05 : 0.08)
      : controlBase;
  const controlHover = token("control-hover");
  const controlPressed = token("control-pressed");
  const selection =
    token("selection").toLowerCase() === sidebar.toLowerCase()
      ? mixHex(sidebar, strong, light ? 0.08 : 0.12)
      : token("selection");

  const border = increasedContrast ? token("border-strong") : token("border");
  const borderStrong = increasedContrast ? token("divider-strong") : token("border-strong");

  const lift = GROUND_LIFT[scheme];
  const stageLit = mixHex(canvas, strong, lift);
  const sidebarLit = mixHex(sidebar, strong, lift);
  const veil = GROUND_VEIL[scheme];
  const grounds = [
    canvas,
    sidebar,
    card,
    elevated,
    decision,
    composer,
    control,
    selection,
    ...(overPicture ? [stageLit, sidebarLit] : []),
  ];

  const primaryText = readableText(
    increasedContrast ? strong : token("text-primary"),
    strong,
    grounds,
  );
  const secondary = readableText(
    increasedContrast ? primaryText : token("text-secondary"),
    strong,
    grounds,
  );
  const muted = readableText(
    increasedContrast ? secondary : token("text-muted"),
    secondary,
    grounds,
  );

  const monoTokens = MONO_STYLE_TOKENS[scheme];
  const primary = mono ? (monoTokens.accent ?? strong) : token("accent");
  const link = mono ? strong : readableAccent(token("accent-text"), scheme, grounds);
  const accent = mono ? strong : link;
  const accentForeground = pickContrastInk(accent, light ? "#0d0d0f" : "#0b0b0c", "#ffffff");
  const switchTrackOff = light ? token("divider-strong") : controlPressed;
  const switchThumbOn = pickContrastInk(primary, "#0b0b0c", "#ffffff");
  const switchThumbOff = pickContrastInk(switchTrackOff, "#0b0b0c", "#ffffff");
  const sendLabel = pickContrastInk(strong, "#0b0b0c", "#ffffff");
  const statusForeground = light ? shared("accent-foreground", "light") : "#0b0b0c";

  const danger = readableAccent(token("danger-text"), scheme, grounds);
  const success = readableAccent(token("success-text"), scheme, grounds);
  const warningRaw = mono ? (monoTokens["warning-text"] ?? strong) : token("warning-text");
  const warning = readableText(warningRaw, strong, grounds);
  const paletteBlue = mono ? secondary : readableAccent(token("palette-blue"), scheme, grounds);
  const paletteGreen = readableAccent(token("palette-green"), scheme, grounds);
  const paletteOrange = readableAccent(token("palette-orange"), scheme, grounds);
  const palettePurple = readableAccent(token("palette-purple"), scheme, grounds);
  const paletteTeal = readableAccent(token("palette-teal"), scheme, grounds);
  const paletteRed = readableAccent(token("palette-red"), scheme, grounds);
  const paletteYellow = readableAccent(token("palette-yellow"), scheme, grounds);
  const palettePink = readableAccent(token("palette-pink"), scheme, grounds);

  // Start with the desktop's repository colours. Allow for the 14% state
  // tint as well as the surfaces on which the same ink appears unfilled.
  const forgeGrounds = [...grounds, mixHex(overPicture ? stageLit : canvas, strong, 0.14)];
  const forgeInk = (onLight: string, onDark: string) =>
    readableAccent(light ? onLight : onDark, scheme, forgeGrounds);

  const glassFillThin = withAlpha(card, light ? 0.64 : 0.56);
  const glassFillRegular = withAlpha(elevated, light ? 0.8 : 0.72);
  const glassFillThick = withAlpha(composer, light ? 0.88 : 0.82);
  const glassFillChrome = withAlpha(elevated, light ? 0.82 : 0.76);
  const glassStroke = increasedContrast ? borderStrong : withAlpha(strong, light ? 0.1 : 0.13);
  const glassStrokeStrong = increasedContrast
    ? borderStrong
    : withAlpha(strong, light ? 0.17 : 0.21);

  return {
    canvas,
    canvasSoft: canvas,
    background: canvas,
    sidebar,
    selection,
    ink: primaryText,
    body: secondary,
    bodyStrong: strong,
    muted,
    mutedSoft: token("text-faint"),
    hairline: border,
    hairlineSoft: border,
    hairlineStrong: borderStrong,
    instrumentWell: light ? mixHex(canvas, strong, 0.05) : mixHex(canvas, "#000000", 0.38),
    proceedFill: strong,
    proceedLabel: sendLabel,
    primary,
    primaryActive: controlPressed,
    primarySoft: withAlpha(strong, light ? 0.08 : 0.1),
    stageThinking: paletteBlue,
    stageReading: paletteGreen,
    stageEditing: readableAccent(token("palette-yellow"), scheme, grounds),
    stageGrepping: palettePurple,
    stageDone: success,
    atmospherePrimary: withAlpha(strong, 0.03),
    atmosphereSecondary: withAlpha(strong, 0.02),
    glassFillThin,
    glassFillRegular,
    glassFillThick,
    glassFillChrome,
    glassStroke,
    glassStrokeStrong,
    glassHighlight: light ? "rgba(255, 255, 255, 0.72)" : "rgba(255, 255, 255, 0.09)",
    glassThumb: light ? "rgba(255, 255, 255, 0.88)" : withAlpha(strong, 0.18),
    textStrong: strong,
    textPrimary: primaryText,
    textSecondary: secondary,
    textTertiary: muted,
    send: strong,
    sendLabel,
    userBubble: control,
    userBubbleText: primaryText,
    onBubbleMuted: secondary,
    onBubbleFill: withAlpha(strong, light ? 0.06 : 0.07),
    onBubbleStroke: withAlpha(strong, light ? 0.1 : 0.12),
    assistantBubble: solidSurfaces ? card : withAlpha(card, 0.78),
    control,
    controlHover,
    controlPressed,
    primaryForeground: mono
      ? (monoTokens["primary-foreground"] ?? sendLabel)
      : token("primary-foreground"),
    shadow: "#000000",
    paletteBlue,
    paletteOrange,
    palettePurple,
    paletteGreen,
    paletteTeal,
    paletteRed,
    paletteYellow,
    palettePink,
    link,
    accent,
    accentForeground,
    accentMuted: secondary,
    switchTrackOff,
    switchThumbOn,
    switchThumbOff,
    statusForeground,
    danger,
    success,
    warning,
    merged: palettePurple,
    forgeOpen: forgeInk("#1a7f37", "#3fb950"),
    forgeClosed: forgeInk("#cf222e", "#f85149"),
    forgeMerged: forgeInk("#8250df", "#a371f7"),
    forgeMuted: forgeInk("#59636e", "#9198a1"),
    forgeQueued: forgeInk("#9a6700", "#d29922"),
    forgeProgress: forgeInk("#1e5fae", "#74b0f3"),
    attention: paletteBlue,
    backdrop: light ? "rgba(0, 0, 0, 0.30)" : "rgba(0, 0, 0, 0.58)",
    border,
    separator: borderStrong,
    surface: solidSurfaces ? elevated : glassFillRegular,
    surfaceElevated: solidSurfaces ? composer : glassFillThick,
    composer,
    decision,
    surfaceSolid: card,
    surfaceElevatedSolid: elevated,
    canvasMid: card,
    atmosphereGradientStart: withAlpha(strong, 0.04),
    atmosphereGradientEnd: withAlpha(strong, 0.02),
    sidebarVeil: withAlpha(sidebar, veil.sidebar),
    stageVeil: withAlpha(canvas, veil.stage),
    sidebarVeilDense: withAlpha(sidebar, veil.sidebarDense),
    stageVeilDense: withAlpha(canvas, veil.stageDense),
    stageLit,
    sidebarLit,
  };
}

export const lightColors: ThemeColors = resolveMobileColors("light", "colour");
export const darkColors: ThemeColors = resolveMobileColors("dark", "colour");

/** @deprecated Prefer useTheme().colors — static light fallback for tests. */
export const colors = lightColors;

export function colorsForScheme(
  scheme: ThemeScheme,
  accentStyle: AccentStylePreference = "colour",
  settings?: ThemeSettings,
  options?: ThemeColorOptions,
): ThemeColors {
  const increasedContrast =
    options?.increasedContrast === true || settings?.increasedContrast === true;
  const surfaceStyle: SurfaceStylePreference = increasedContrast
    ? "flat"
    : (options?.surfaceStyle ?? "glass");
  const overPicture = options?.overPicture === true && !increasedContrast;
  if (settings) {
    // Follow the computer's palette for the phone's current appearance. Mode,
    // wallpaper, type size and transparency remain native to this device.
    const effectiveSettings = increasedContrast
      ? { ...settings, mode: scheme, increasedContrast: true }
      : { ...settings, mode: scheme };
    const resolved = resolveEffectiveTokens(effectiveSettings, scheme === "dark");
    const effectiveAccent: AccentStylePreference =
      settings.style === "mono" || increasedContrast ? "mono" : "colour";
    return resolveMobileColors(
      scheme,
      effectiveAccent,
      resolved,
      increasedContrast,
      surfaceStyle,
      overPicture,
    );
  }

  if (options?.customTheme !== undefined) {
    const { resolved, mono } = resolveCustomThemeTokens(scheme, options.customTheme);
    const effectiveAccent: AccentStylePreference =
      mono || accentStyle === "mono" || increasedContrast ? "mono" : "colour";
    return resolveMobileColors(
      scheme,
      effectiveAccent,
      resolved,
      increasedContrast,
      surfaceStyle,
      overPicture,
    );
  }

  const presetId = options?.presetId;
  if (presetId !== undefined && presetId !== "system") {
    const extended = EXTENDED_PRESET_MAP.get(presetId);
    if (extended !== undefined) {
      const tokens = extended.tokens[scheme] ?? {};
      return resolveMobileColors(
        scheme,
        accentStyle,
        { tokens },
        increasedContrast,
        surfaceStyle,
        overPicture,
      );
    }
    const localSettings = decodeThemeSettings({
      ...DEFAULT_THEME_SETTINGS,
      mode: scheme,
      style: accentStyle === "mono" ? "mono" : "default",
      increasedContrast,
      lightPresetId: presetId,
      darkPresetId: presetId,
    });
    const resolved = resolveEffectiveTokens(localSettings, scheme === "dark");
    return resolveMobileColors(
      scheme,
      accentStyle,
      resolved,
      increasedContrast,
      surfaceStyle,
      overPicture,
    );
  }

  if (accentStyle === "colour" && !increasedContrast && !overPicture && surfaceStyle === "glass") {
    return scheme === "dark" ? darkColors : lightColors;
  }
  return resolveMobileColors(
    scheme,
    accentStyle,
    undefined,
    increasedContrast,
    surfaceStyle,
    overPicture,
  );
}

export const space = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
} as const;

// One scale, a step of six apart, and one radius per role. A touch surface's
// parts are larger than the desktop's (a 44pt control against 28px), so its
// corners are too: on the product scale (DESIGN.md › Radii, 8 and 12) a phone's
// cards read as square beside the system's own. Before this scale the app drew
// 5, 7, 9, 10, 11, 12, 14 and 18 for the same three roles (2026-11-30).
// Half a control's height is not on the scale: that is a round control.
export const radii = {
  /** A mark: a badge under 24pt, an inline code chip. */
  xs: 4,
  /** A control or a row: a button, a field, a pressed or chosen row, a Project's badge. */
  sm: 10,
  /** A container: a card, a notice, a grouped list, a code block, a picture, a popup. */
  md: 16,
  /** What speaks or floats: a person's message, the composer past one line, a glass panel. */
  lg: 22,
  composer: 22,
  bubble: 22,
  /** The phone's own: a sheet rises from the screen's rounded bottom. */
  sheet: 30,
  /** Only what is round: a dot, a meter, a count, a chip, a capsule. */
  pill: 999,
  circle: 999,
} as const;

/** Octant UI type — system stack for display, Nerd Font for mono/code. */
export const fonts = {
  /** JetBrainsMono Nerd Font — code pattern + mono chrome. */
  mono: "JetBrainsMonoNerdFont",
  /** Platform UI stack for headlines and body copy. */
  sans: undefined as string | undefined,
  /**
   * The family Android draws the app's text in: DM Sans at the scale's four
   * weights, bundled by the font plugin in `app.config.ts` under this name.
   * iOS draws its system font, which is the face its own apps read in; an
   * Android phone's default differs by maker, so the app carries one there
   * (maintainer decision, 2026-11-30).
   */
  androidSans: "DMSans",
} as const;

/** From this font scale a title and its state no longer fit one line side by side. */
export const LARGE_TEXT = 1.4;

/**
 * The phone's type roles: nine sizes, each with its line height, on the one
 * weight ladder (400 reading, 500 names and controls, 600 emphasis, 700 the
 * large titles and group headings). Reading text is 16 on 23 and a row's
 * second line 14 on 19, the sizes a phone held at arm's length reads easily;
 * at the desktop's 15 and 13 a transcript read as fine print beside the
 * system's own apps (maintainer request, 2026-11-30). Before this scale the
 * app also drew 10, 15, 17, 19, 20, 24, 27, 28 and 34. Every size follows the
 * system text size.
 */
export const typography = {
  /** A page about one thing, such as a pairing step. */
  hero: {
    fontSize: 30,
    lineHeight: 36,
    fontWeight: "700" as const,
    letterSpacing: -0.7,
  },
  /** A place's name, a count, the question a page asks. */
  large: {
    fontSize: 26,
    lineHeight: 32,
    fontWeight: "700" as const,
    letterSpacing: -0.4,
  },
  /** A heading inside a page or a reply. */
  heading: {
    fontSize: 21,
    lineHeight: 28,
    fontWeight: "600" as const,
    letterSpacing: -0.3,
  },
  /** The title on a screen's toolbar row. */
  pageTitle: {
    fontSize: 18,
    lineHeight: 23,
    fontWeight: "600" as const,
    letterSpacing: -0.3,
  },
  brand: {
    fontSize: 18,
    lineHeight: 23,
    fontWeight: "600" as const,
    letterSpacing: -0.3,
  },
  /** A card or panel title. */
  title: {
    fontSize: 18,
    lineHeight: 23,
    fontWeight: "600" as const,
    letterSpacing: -0.3,
  },
  /** A list row's name or a setting's label. */
  rowLabel: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: "500" as const,
  },
  /** Reading text: the transcript and interface prose. */
  body: {
    fontSize: 16,
    lineHeight: 23,
    fontWeight: "400" as const,
  },
  /** A row's description or second line, in the secondary ink. */
  detail: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "400" as const,
  },
  /** A label beside a control, a note under a field. */
  caption: {
    fontSize: 13,
    lineHeight: 17,
    fontWeight: "400" as const,
  },
  /** Timestamps, counts, and hints, in the muted ink. */
  meta: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "400" as const,
  },
  /** A count on a badge, a line number. */
  micro: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: "400" as const,
  },
  /** A group heading over a list: small capitals, spaced, in the secondary ink. */
  section: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "700" as const,
    letterSpacing: 0.9,
    textTransform: "uppercase" as const,
  },
  mono: {
    fontSize: 13,
    fontWeight: "400" as const,
    letterSpacing: 0.2,
    fontFamily: fonts.mono,
  },
} as const;

export type GlassMaterial = "ultraThin" | "thin" | "regular" | "thick" | "chrome";

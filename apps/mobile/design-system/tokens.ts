import {
  DEFAULT_THEME_SETTINGS,
  decodeThemeSettings,
  type ThemePresetId,
  type ThemeSettings,
} from "@octant/contracts/theme";
import {
  resolveEffectiveTokens,
  safeFallbackTheme,
  type ResolvedTheme,
} from "@octant/theme/fallback";
import { contrastRatio, hexToOklch, oklchToHex } from "@octant/theme/color";
import { resolveEditorColorProjection } from "@octant/theme/editor-colors";
import {
  mixHex,
  paintedRoles,
  readableAccent,
  readableText,
  workspaceSurfaces,
} from "@octant/theme/contrast";
import { THEME_PRESETS, type ThemePreset } from "@octant/theme";
import {
  resolveTerminalColorProjection,
  type TerminalColorProjection,
} from "@octant/theme/terminal-colors";
import { GROUND_LIFT, GROUND_VEIL } from "./groundLegibility";
import { withAlpha } from "./tone";
import {
  DEFAULT_DARK_TOKENS,
  DEFAULT_LIGHT_TOKENS,
  getDefaultToken,
  MONO_STYLE_TOKENS,
} from "@octant/theme/tokens";
import { isGroundLandscape, type GroundEffect, type GroundPicture } from "./groundPrint";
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
  signal: { light: "#0d1427", dark: "#f8ffff" },
  atmosphere: { light: "#d1d1d1", dark: "#ffffff" },
};
/** A person's own photo may hold black or white. */
const PHOTO_PEAK: Readonly<Record<ThemeScheme, string>> = { light: "#000000", dark: "#ffffff" };

/** That spot for a picture. */
export function picturePeak(picture: GroundPicture, scheme: ThemeScheme): string {
  return (PICTURE_PEAK[picture] ?? PHOTO_PEAK)[scheme];
}

/**
 * Whether a background picture is actively drawn behind what is read, for the
 * current accessibility state. A landscape is not: a page over one is a sheet
 * of its own (`landscape.ts`).
 */
export function hasActiveGroundPicture(input: {
  readonly picture?: GroundPicture | undefined;
  readonly customImageUri?: string | undefined;
  readonly increasedContrast?: boolean | undefined;
}): boolean {
  if (input.increasedContrast === true) return false;
  const picture = input.picture ?? "plain";
  if (picture === "plain" || isGroundLandscape(picture)) return false;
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
    id: "aurora",
    displayName: "Aurora",
    description: "Deep teal and mint, over a soft aurora.",
    surfaceHue: 176,
    accentHue: 164,
    accentChroma: 0.16,
    surfaceScale: 1.85,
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
    id: "nordic",
    displayName: "Nordic",
    description: "Glacier slate and sky blue, over slow silk waves.",
    surfaceHue: 224,
    accentHue: 214,
    accentChroma: 0.15,
    surfaceScale: 1.6,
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

/** A theme as the desktop's window paints it: its surfaces, and every role on them. */
type PaintedTheme = Pick<ResolvedTheme, "surfaces" | "tokens" | "painted">;

/** The desktop's own sums for a theme that only the phone has. */
function paintTheme(
  tokens: Readonly<Record<string, string>>,
  scheme: ThemeScheme,
  increasedContrast: boolean,
): PaintedTheme {
  const surfaces = workspaceSurfaces(tokens, scheme, { increasedContrast });
  return { surfaces, tokens, painted: paintedRoles(tokens, surfaces, scheme) };
}

function resolveCustomThemeTokens(
  scheme: ThemeScheme,
  customTheme: MobileCustomTheme,
): { readonly tokens: Readonly<Record<string, string>>; readonly mono: boolean } {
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
  return { tokens, mono: accent.mono === true };
}

export type ThemeColors = {
  /** The page, in the desktop's own page colour. */
  canvas: string;
  canvasSoft: string;
  /** The sidebar stands a deliberate tonal step off the reading stage, separated by a hairline. */
  sidebar: string;
  /** A chosen item's fill on a card or a sheet. A list row's is in `openRowColors`. */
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
  /** The line round a field, a button or a card, whose fill marks it off: drawn only with increased contrast. */
  edge: string;
  /** Recessed instrument well for terminal, live preview stages, and ask-card detail wells. */
  instrumentWell: string;
  /** What a person types in: the desktop's field fill, with no line round it. */
  field: string;
  /** The ink every wash, fill and hairline is mixed from: the desktop's `--oct-wash-ink`. */
  washInk: string;
  /** Primary proceed button fill on cards above the composer (`text-strong`, never the accent). */
  proceedFill: string;
  /** Contrasting ink drawn on top of `proceedFill`. */
  proceedLabel: string;
  /** The answer that lets waiting work go on: the ink of what waits, over a wash of it. */
  askFill: string;
  askInk: string;
  /** Brand accent: the desktop's colour-style accent (or monochrome ink in Mono style). */
  primary: string;
  /** `primary` where the system writes on it in white, as iOS does in a tab's count. */
  primaryUnderWhite: string;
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
  /** Work under way: one calm blue, on its mark and on a thread row's word and time. */
  progress: string;
  merged: string;
  /** Repository and tracker states keep their meaning across presets, including Mono. */
  forgeOpen: string;
  forgeClosed: string;
  forgeMerged: string;
  forgeMuted: string;
  /** In line to be merged: the host's amber. */
  forgeQueued: string;
  forgeProgress: string;
  /** Code's hues, one set wherever it is read: the language's words, its text, what is named, plain values. */
  codeKeyword: string;
  codeString: string;
  codeName: string;
  codeValue: string;
  codeComment: string;
  attention: string;
  backdrop: string;
  /** Legacy aliases */
  background: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  separator: string;
  composer: string;
  /** A card that asks, in the message box's own tint. */
  decision: string;
  /** A card on the page: a step above it in dark, and a step below it in light. */
  surfaceSolid: string;
  /** What floats: a sheet, a menu, a bar over a list. */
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
   * reads on it (`groundLegibility.ts`). Under a landscape it is the furthest
   * the landscape does push them (`landscape.ts`).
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
  /** What a landscape behind them makes of the page and the sidebar. */
  readonly lit?: LitGrounds | undefined;
}

export interface LitGrounds {
  /** The page and the sidebar where they come nearest the ink. */
  readonly stage: string;
  readonly sidebar: string;
  /** The page halfway down, whose hue the fills on it take. */
  readonly middle: string;
}

function shared(role: string, scheme: ThemeScheme): string {
  return getDefaultToken(role, scheme);
}

function pickContrastInk(background: string, darkInk: string, lightInk: string): string {
  return contrastRatio(lightInk, background) >= contrastRatio(darkInk, background)
    ? lightInk
    : darkInk;
}

/** The least a control's fill differs from what it lies on: under this it reads as nothing there. */
const MIN_FILL_STEP = 1.1;
/** And a card, which holds words and not a press. */
const MIN_CARD_STEP = 1.05;

/** Shares of the wash ink over what it lies on, as the desktop's fills have them. */
const WASH = { control: 0.08, field: 0.06, message: 0.06, well: 0.04 } as const;

/**
 * The ink washes are mixed from. A light theme's near-black loses its hue at a
 * few per cent and leaves a plain grey, so it has more of its own there.
 */
function washInk(strong: string, light: boolean): string {
  if (!light) return strong;
  const { c, h } = hexToOklch(strong);
  return oklchToHex({ l: 0.3, c: Math.min(0.07, c * 7), h });
}

/**
 * The phone's colours from a theme as the desktop paints it, so both draw one
 * page, one card, one sidebar and the same inks. What is mixed here is only
 * what a touch screen has and the window does not: fills that must stand off
 * both the page and a card, and inks that must read on those too.
 */
function resolveMobileColors(
  scheme: ThemeScheme,
  accentStyle: AccentStylePreference,
  theme: PaintedTheme = safeFallbackTheme(scheme === "dark"),
  shown: Omit<ThemeColorOptions, "presetId" | "customTheme"> = {},
): ThemeColors {
  const { increasedContrast = false, lit, overPicture = false, surfaceStyle = "glass" } = shown;
  const { painted, surfaces } = theme;
  const token = (role: string) => painted[role] ?? shared(role, scheme);
  const light = scheme === "light";
  const mono = accentStyle === "mono" || increasedContrast;
  const solidSurfaces = surfaceStyle === "flat" || increasedContrast;

  const { base: canvas, composer, popup: elevated } = surfaces;
  const sidebar = token("sidebar");
  const decision = composer;
  const strongRaw = token("text-strong");
  const strong = increasedContrast ? (light ? "#000000" : "#ffffff") : strongRaw;
  const wash = washInk(strong, light);

  // A landscape gives a page many tones, and what scrolls passes over them all.
  // So a fill is past the one nearest the ink: between two it would be lighter
  // than the page at one height and darker at the next.
  const past = (fill: string, under: string, middle: string, step = MIN_FILL_STEP) => {
    const passes = (candidate: string) =>
      contrastRatio(strong, under) >= contrastRatio(strong, candidate) * step;
    let share = 0;
    let passing = fill;
    while (share < 0.4 && !passes(passing)) {
      share += 0.01;
      passing = mixHex(middle, wash, share);
    }
    return passing;
  };
  const card = lit ? past(surfaces.card, lit.stage, lit.middle, MIN_CARD_STEP) : surfaces.card;

  const controlBase = token("control");
  // Nothing draws a line round a control, so its fill alone must stand off the
  // page and a card alike. One that does not is the page under the least wash
  // that does.
  const standsOff = (fill: string) => {
    const stands = (candidate: string) =>
      [canvas, card].every((under) => contrastRatio(candidate, under) >= MIN_FILL_STEP);
    if (stands(fill)) return fill;
    let share: number = WASH.control;
    while (share < 0.3 && !stands(mixHex(canvas, wash, share))) share += 0.01;
    return mixHex(canvas, wash, share);
  };
  const control = lit ? past(controlBase, card, lit.middle) : standsOff(controlBase);
  const controlHover =
    control === controlBase ? token("control-hover") : mixHex(control, wash, 0.04);
  const controlPressed =
    control === controlBase ? token("control-pressed") : mixHex(control, wash, 0.09);
  const rawSelection = lit
    ? past(past(token("selection"), card, lit.middle), lit.sidebar, lit.middle)
    : standsOff(token("selection"));
  const selection =
    rawSelection.toLowerCase() === sidebar.toLowerCase()
      ? mixHex(sidebar, wash, light ? 0.08 : 0.12)
      : rawSelection;
  const message = mixHex(canvas, wash, WASH.message);
  const userBubble = lit ? past(message, lit.stage, lit.middle) : message;

  const border = increasedContrast ? token("border-strong") : token("border");
  const borderStrong = increasedContrast ? token("divider-strong") : token("border-strong");

  const lift = GROUND_LIFT[scheme];
  const stageLit = lit?.stage ?? mixHex(canvas, strong, lift);
  const sidebarLit = lit?.sidebar ?? mixHex(sidebar, strong, lift);
  const shinesThrough = overPicture || lit !== undefined;
  const veil = GROUND_VEIL[scheme];
  const grounds = [
    canvas,
    sidebar,
    card,
    elevated,
    composer,
    control,
    selection,
    userBubble,
    ...[canvas, card, composer, elevated].map((under) => mixHex(under, wash, WASH.field)),
    ...(shinesThrough ? [stageLit, sidebarLit] : []),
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
  // A theme that has a fill of its own keeps it in Mono, where only the inks turn neutral.
  const primary = token("accent");
  const link = mono ? strong : readableAccent(token("accent-text"), scheme, grounds);
  const accent = mono ? strong : link;
  const accentForeground = pickContrastInk(accent, light ? "#0d0d0f" : "#0b0b0c", "#ffffff");
  const switchTrackOff = light ? token("divider-strong") : controlPressed;
  const primaryUnderWhite = readableAccent(primary, "light", ["#ffffff"]);
  const switchThumbOn = pickContrastInk(primary, "#0b0b0c", "#ffffff");
  const switchThumbOff = pickContrastInk(switchTrackOff, "#0b0b0c", "#ffffff");
  const sendLabel = pickContrastInk(strong, "#0b0b0c", "#ffffff");
  const statusForeground = light ? shared("accent-foreground", "light") : "#0b0b0c";

  const danger = readableAccent(token("danger-text"), scheme, grounds);
  const success = readableAccent(token("success-text"), scheme, grounds);
  const warningRaw = mono ? (monoTokens["warning-text"] ?? strong) : token("warning-text");
  const warning = readableText(warningRaw, strong, grounds);
  const progress = mono ? secondary : readableAccent(token("progress-text"), scheme, grounds);
  // Mixed rather than see-through, so the ink on it is measured on what is drawn.
  const askFill = mixHex(decision, warning, light ? 0.16 : 0.2);
  const paletteBlue = mono ? secondary : readableAccent(token("palette-blue"), scheme, grounds);
  const paletteGreen = readableAccent(token("palette-green"), scheme, grounds);
  const paletteOrange = readableAccent(token("palette-orange"), scheme, grounds);
  const palettePurple = readableAccent(token("palette-purple"), scheme, grounds);
  const paletteTeal = readableAccent(token("palette-teal"), scheme, grounds);
  // These three are only ever marks, which need less contrast than words do, so a
  // dark page has the desktop's own. On a light one a file's mark is lifted from
  // here (`fileHue`) and has nothing to spare.
  const markInk = (role: string) => {
    const hue = token(role);
    return !light && grounds.every((ground) => contrastRatio(hue, ground) >= 3)
      ? hue
      : readableAccent(hue, scheme, grounds);
  };
  const paletteRed = markInk("palette-red");
  const paletteYellow = markInk("palette-yellow");
  const palettePink = markInk("palette-pink");

  // Start with the desktop's repository colours. Allow for the 14% state
  // tint as well as the surfaces on which the same ink appears unfilled.
  const forgeGrounds = [...grounds, mixHex(shinesThrough ? stageLit : canvas, strong, 0.14)];
  const forgeInk = (onLight: string, onDark: string) =>
    readableAccent(light ? onLight : onDark, scheme, forgeGrounds);

  const instrumentWell = light ? mixHex(card, wash, WASH.well) : mixHex(canvas, "#000000", 0.34);
  // A reply and a diff draw code on a card, and an artifact in a well.
  const code = resolveEditorColorProjection(
    {
      mode: scheme,
      tokens: painted,
      painted: {
        ...painted,
        workspace: card,
        sidebar: instrumentWell,
        control,
        "addition-text": success,
        "deletion-text": danger,
        "text-primary": primaryText,
        "text-muted": muted,
      },
    },
    { increasedContrast },
  );

  const glassFillThin = withAlpha(card, light ? 0.64 : 0.56);
  const glassFillRegular = withAlpha(card, light ? 0.8 : 0.72);
  const glassFillThick = withAlpha(composer, light ? 0.88 : 0.82);
  const glassFillChrome = withAlpha(elevated, light ? 0.82 : 0.76);
  // The one edge of everything that floats: the desktop's `--octant-glass-edge`.
  const glassStroke = increasedContrast
    ? borderStrong
    : light
      ? "rgba(70, 50, 20, 0.08)"
      : "rgba(255, 255, 255, 0.07)";
  const glassStrokeStrong = increasedContrast ? borderStrong : withAlpha(wash, 0.13);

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
    edge: increasedContrast ? borderStrong : "transparent",
    instrumentWell,
    // See-through, as the desktop's `--oct-fill-3`, so it stands off a page, a card and a sheet.
    field: withAlpha(wash, WASH.field),
    washInk: wash,
    proceedFill: strong,
    proceedLabel: sendLabel,
    askFill,
    askInk: readableText(warning, strong, [askFill]),
    primary,
    primaryUnderWhite,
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
    userBubble,
    userBubbleText: primaryText,
    onBubbleMuted: secondary,
    onBubbleFill: withAlpha(strong, light ? 0.06 : 0.07),
    onBubbleStroke: withAlpha(strong, light ? 0.1 : 0.12),
    assistantBubble: solidSurfaces ? card : withAlpha(card, 0.78),
    control,
    controlHover,
    controlPressed,
    primaryForeground: token("primary-foreground"),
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
    progress,
    merged: palettePurple,
    forgeOpen: forgeInk("#1a7f37", "#3fb950"),
    forgeClosed: forgeInk("#cf222e", "#f85149"),
    forgeMerged: forgeInk("#8250df", "#a371f7"),
    forgeMuted: forgeInk("#59636e", "#9198a1"),
    forgeQueued: forgeInk("#9a6700", "#d29922"),
    // A check that runs is work under way.
    forgeProgress: progress,
    codeKeyword: code.codeKeyword,
    codeString: code.codeString,
    codeName: code.codeName,
    codeValue: code.codeValue,
    codeComment: code.codeComment,
    attention: paletteBlue,
    backdrop: light ? "rgba(0, 0, 0, 0.30)" : "rgba(0, 0, 0, 0.58)",
    border,
    separator: borderStrong,
    surface: solidSurfaces ? card : glassFillRegular,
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

/** Shares of the strong ink over the list: the desktop's `--oct-wash-selected` and `-pressed`. */
const ROW_WASH = { open: 0.095, pressed: 0.125 } as const;

/** What a list row draws in a colour of its own: an unread dot, a state, a Project, a repository. */
const ROW_INKS = [
  "accent",
  "link",
  "danger",
  "success",
  "warning",
  "progress",
  "paletteBlue",
  "paletteGreen",
  "paletteOrange",
  "palettePurple",
  "paletteTeal",
  "forgeOpen",
  "forgeClosed",
  "forgeMerged",
  "forgeMuted",
  "forgeQueued",
  "forgeProgress",
] as const satisfies ReadonlyArray<keyof ThemeColors>;

/**
 * The theme's colours on the row a list is showing. A theme's `selection` is
 * made for a row on white, and in light mode it came within a tenth of the
 * list's own tone (1.02:1 by default), so the open thread could not be told
 * from the others. There the row takes the desktop's wash. The meta line
 * speaks in the secondary ink, and an ink that is too pale for the fill
 * deepens until it reads.
 */
export function openRowColors(
  colors: ThemeColors,
  scheme: ThemeScheme,
  /** The list's own tone: the one in its middle, where a landscape gives it several. */
  list: string = colors.sidebar,
  /** And the one of them nearest the ink, which the row passes too. */
  nearest: string = list,
): ThemeColors {
  const wash = (share: number) => mixHex(list, colors.washInk, share);
  const ink = (ground: string) => contrastRatio(colors.textStrong, ground);
  let more = 0;
  while (
    more < 0.2 &&
    nearest !== list &&
    ink(nearest) < ink(wash(ROW_WASH.open + more)) * MIN_FILL_STEP
  )
    more += 0.01;
  const standsOff = (fill: string) => contrastRatio(fill, list);
  const washed = standsOff(wash(ROW_WASH.open + more)) > standsOff(colors.selection);
  const selection = washed ? wash(ROW_WASH.open + more) : colors.selection;
  const secondary = readableText(colors.textSecondary, colors.textStrong, [selection]);
  const row: ThemeColors = {
    ...colors,
    selection,
    controlHover: washed ? wash(ROW_WASH.pressed + more) : colors.controlHover,
    textSecondary: secondary,
    textTertiary: secondary,
  };
  for (const role of ROW_INKS) row[role] = readableAccent(colors[role], scheme, [selection]);
  return row;
}

export const lightColors: ThemeColors = resolveMobileColors("light", "colour");
export const darkColors: ThemeColors = resolveMobileColors("dark", "colour");

/** @deprecated Prefer useTheme().colors — static light fallback for tests. */
export const colors = lightColors;

/** The theme that is chosen, and how it is shown. It is the phone's own where none is named. */
function chosenTheme(
  scheme: ThemeScheme,
  accentStyle: AccentStylePreference,
  settings: ThemeSettings | undefined,
  options: ThemeColorOptions | undefined,
): {
  readonly theme: PaintedTheme | undefined;
  readonly accentStyle: AccentStylePreference;
  readonly increasedContrast: boolean;
} {
  const increasedContrast =
    options?.increasedContrast === true || settings?.increasedContrast === true;
  if (settings) {
    // Follow the computer's palette for the phone's current appearance. Mode,
    // wallpaper, type size and transparency remain native to this device.
    const effectiveSettings = increasedContrast
      ? { ...settings, mode: scheme, increasedContrast: true }
      : { ...settings, mode: scheme };
    return {
      theme: resolveEffectiveTokens(effectiveSettings, scheme === "dark"),
      accentStyle: settings.style === "mono" || increasedContrast ? "mono" : "colour",
      increasedContrast,
    };
  }

  if (options?.customTheme !== undefined) {
    const { tokens, mono } = resolveCustomThemeTokens(scheme, options.customTheme);
    return {
      theme: paintTheme(tokens, scheme, increasedContrast),
      accentStyle: mono || accentStyle === "mono" || increasedContrast ? "mono" : "colour",
      increasedContrast,
    };
  }

  const presetId = options?.presetId;
  if (presetId !== undefined && presetId !== "system") {
    const extended = EXTENDED_PRESET_MAP.get(presetId);
    if (extended !== undefined) {
      const theme = paintTheme(extended.tokens[scheme] ?? {}, scheme, increasedContrast);
      return { theme, accentStyle, increasedContrast };
    }
    const localSettings = decodeThemeSettings({
      ...DEFAULT_THEME_SETTINGS,
      mode: scheme,
      style: accentStyle === "mono" ? "mono" : "default",
      increasedContrast,
      lightPresetId: presetId,
      darkPresetId: presetId,
    });
    const theme = resolveEffectiveTokens(localSettings, scheme === "dark");
    return { theme, accentStyle, increasedContrast };
  }
  return { theme: undefined, accentStyle, increasedContrast };
}

export function colorsForScheme(
  scheme: ThemeScheme,
  accentStyle: AccentStylePreference = "colour",
  settings?: ThemeSettings,
  options?: ThemeColorOptions,
): ThemeColors {
  const chosen = chosenTheme(scheme, accentStyle, settings, options);
  const { increasedContrast } = chosen;
  const surfaceStyle: SurfaceStylePreference = increasedContrast
    ? "flat"
    : (options?.surfaceStyle ?? "glass");
  const shown = {
    increasedContrast,
    surfaceStyle,
    overPicture: options?.overPicture === true && !increasedContrast,
    lit: increasedContrast ? undefined : options?.lit,
  };
  const plain = !increasedContrast && !shown.overPicture && shown.lit === undefined;
  if (chosen.theme === undefined && accentStyle === "colour" && plain && surfaceStyle === "glass") {
    return scheme === "dark" ? darkColors : lightColors;
  }
  return resolveMobileColors(scheme, chosen.accentStyle, chosen.theme, shown);
}

/** What a terminal draws in, from the same theme. Its hues are a program's own, so Mono keeps them. */
export function terminalColorsForScheme(
  scheme: ThemeScheme,
  accentStyle: AccentStylePreference,
  settings?: ThemeSettings,
  options?: ThemeColorOptions,
): TerminalColorProjection {
  const { increasedContrast, theme = safeFallbackTheme(scheme === "dark") } = chosenTheme(
    scheme,
    accentStyle,
    settings,
    options,
  );
  return resolveTerminalColorProjection(
    { mode: scheme, tokens: theme.tokens, painted: theme.painted },
    { increasedContrast },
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
  /** A heading over a part of a list, as the desktop sets one. */
  section: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "600" as const,
  },
  mono: {
    fontSize: 13,
    fontWeight: "400" as const,
    letterSpacing: 0.2,
    fontFamily: fonts.mono,
  },
} as const;

export type GlassMaterial = "ultraThin" | "thin" | "regular" | "thick" | "chrome";

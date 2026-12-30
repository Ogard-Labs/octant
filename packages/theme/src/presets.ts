import type { ThemePresetId } from "@octant/contracts/theme";
import { meetsContrast, readableAccent, workspaceSurfaces } from "./contrast";
import { contrastRatio, oklchToHex, parseHexColor } from "./color";
import {
  DEFAULT_DARK_TOKENS,
  DEFAULT_LIGHT_TOKENS,
  THEME_TOKEN_ROLE_IDS,
  getRoleDefinition,
} from "./tokens";

export type ThemePresetMode = "light" | "dark";

export interface ThemePreset {
  readonly id: ThemePresetId;
  readonly displayName: string;
  readonly description: string;
  readonly supportedModes: ReadonlyArray<ThemePresetMode>;
  readonly tokens: Readonly<Partial<Record<ThemePresetMode, Readonly<Record<string, string>>>>>;
  /** Ordered inks used by the application-ground dither. One ink keeps the classic monochrome cloud. */
  readonly patternPalette?: ReadonlyArray<string>;
}

export interface ThemePresetValidation {
  readonly valid: boolean;
  readonly errors: ReadonlyArray<string>;
}

// Defaults come first, then true-black OLED and neutral themes together, then
// the chromatic themes in smooth OKLCH hue order (red through rose).
export const BUILT_IN_THEME_PRESET_IDS = [
  "system",
  "light",
  "dark",
  "monolith",
  "ink",
  "obsidian",
  "onyx",
  "carbon",
  "slate",
  "ash",
  "crimson",
  "coral",
  "clay",
  "ember",
  "octant",
  "sand",
  "olive",
  "moss",
  "mint",
  "lagoon",
  "sky",
  "harbor",
  "cobalt",
  "iris",
  "plum",
  "rose",
] as const;
export type BuiltInThemePresetId = (typeof BUILT_IN_THEME_PRESET_IDS)[number];
export const MAX_THEME_PATTERN_INKS = 6;

const LIGHT_OCTANT_TOKENS: Readonly<Record<string, string>> = {
  ...DEFAULT_LIGHT_TOKENS,
  "app-background": "#e8e6e0",
  chrome: "#e8e6e0",
  sidebar: "#e8e6e0",
  workspace: "#f2f1ed",
  floating: "#f8f7f4",
  control: "#e5e3dc",
  "control-hover": "#dbd8d0",
  "control-pressed": "#cfccc2",
  border: "#d4d1c9",
  "border-strong": "#b8b4aa",
  "divider-strong": "#706e66",
  "text-strong": "#1d1c18",
  "text-primary": "#2f2e28",
  "text-secondary": "#4c4a42",
  "text-muted": "#615f57",
  "text-faint": "#94928a",
  "primary-foreground": "#ffffff",
  "focus-ring": "#966912",
  selection: "#dedcd4",
  accent: "#966912",
  "accent-foreground": "#ffffff",
  "accent-text": "#7c550a",
};

const DARK_OCTANT_TOKENS: Readonly<Record<string, string>> = {
  ...DEFAULT_DARK_TOKENS,
  "app-background": "#0e0d09",
  chrome: "#0e0d09",
  sidebar: "#0e0d09",
  workspace: "#14130f",
  floating: "#211f19",
  control: "#26241d",
  "control-hover": "#2f2d25",
  "control-pressed": "#39362d",
  border: "#2d2b24",
  "border-strong": "#47443b",
  "divider-strong": "#8c897f",
  "text-strong": "#edebe6",
  "text-primary": "#dad8d2",
  "text-secondary": "#aba8a0",
  "text-muted": "#8a877f",
  "text-faint": "#5f5c55",
  "primary-foreground": "#14130f",
  "focus-ring": "#d9a441",
  selection: "#2e2c25",
  accent: "#d9a441",
  "accent-foreground": "#14130f",
  "accent-text": "#d9a441",
};

interface TintedPresetSpec {
  readonly id: BuiltInThemePresetId;
  readonly displayName: string;
  readonly description: string;
  /** OKLCH hue angle the whole palette is drawn from. */
  readonly hue: number;
  /** Accent hue when the controls should contrast with the surface tint. */
  readonly accentHue?: number;
  /** Accent chroma; most hues carry 0.14, a quieter one less. */
  readonly chroma?: number;
  /** Light-mode accent chroma override when sRGB gamut needs a calmer or richer step. */
  readonly lightChroma?: number;
  /** Dark-mode accent OKLCH lightness (keeps warm/deep hues jewel-toned instead of pastel). */
  readonly darkAccentL?: number;
  /** Light-mode accent OKLCH lightness (keeps warm hues rich instead of muddy). */
  readonly lightAccentL?: number;
  /** True-black surfaces for OLED screens. */
  readonly ink?: boolean;
  /** Pure zero-chroma monochrome surfaces and ink accent. */
  readonly mono?: boolean;
  /** How strongly the surfaces lean toward the hue; 1 is the usual subtle tint. */
  readonly surface?: number;
  /** Subtle dark-mode workspace lightness shift for deeper grounds. */
  readonly darkLShift?: number;
  /** Light-mode workspace OKLCH lightness for warm/matte paper presets. */
  readonly lightWorkspaceL?: number;
  /** A bounded palette for the application-ground artwork. */
  readonly patternPalette?: ReadonlyArray<string>;
}

// Each tinted preset matches System's 5-step ink hierarchy and calm sidebar
// separation while leaning surfaces and accents toward its own hue. Accent
// lightness varies per hue family so reds, oranges, and deep blues stay rich
// rather than washing out into pastels in dark or brown in light, while
// `accent-text` is held to normal-text contrast on every surface.
function tintedTokens(mode: ThemePresetMode, spec: TintedPresetSpec): Record<string, string> {
  const chroma = spec.chroma ?? 0.14;
  const lean = spec.mono === true ? 0 : (spec.surface ?? 1);
  const accentHue = spec.accentHue ?? spec.hue;
  const color = (l: number, c: number) => oklchToHex({ l, c, h: spec.hue });
  const accentFor = (l: number, c: number) => oklchToHex({ l, c, h: accentHue });

  if (mode === "light") {
    const starkWhite = spec.ink === true;
    const isMono = spec.mono === true;
    const wsL = spec.lightWorkspaceL ?? (starkWhite ? 1 : 0.99);
    const lLean = starkWhite || isMono ? 0 : lean;
    const workspace = starkWhite ? "#ffffff" : color(wsL, 0.005 * lLean);
    const sidebar = starkWhite
      ? isMono
        ? "#f0f0f2"
        : "#f0f1f4"
      : color(wsL - 0.036, 0.01 * lLean);
    const control = starkWhite
      ? isMono
        ? "#ebebee"
        : "#eceef2"
      : color(wsL - 0.046, 0.011 * lLean);
    const floating = starkWhite ? "#ffffff" : color(Math.min(1, wsL + 0.005), 0.004 * lLean);
    const accent = isMono
      ? starkWhite
        ? "#141416"
        : "#26272c"
      : accentFor(spec.lightAccentL ?? 0.47, spec.lightChroma ?? chroma);
    const darkInk = isMono ? "#141416" : color(0.16, 0.015);
    const accentFg =
      contrastRatio("#ffffff", accent) >= contrastRatio(darkInk, accent) ? "#ffffff" : darkInk;
    const base: Record<string, string> = {
      ...DEFAULT_LIGHT_TOKENS,
      "app-background": sidebar,
      chrome: sidebar,
      sidebar,
      workspace,
      floating,
      control,
      "control-hover": starkWhite
        ? isMono
          ? "#e0e0e4"
          : "#e2e4ea"
        : color(wsL - 0.072, 0.013 * lLean),
      "control-pressed": starkWhite
        ? isMono
          ? "#d4d4d9"
          : "#d5d8e0"
        : color(wsL - 0.1, 0.015 * lLean),
      border: starkWhite ? "#dfe1e7" : color(wsL - 0.088, 0.013 * lLean),
      "border-strong": starkWhite ? "#b9bdc7" : color(wsL - 0.198, 0.015 * lLean),
      "divider-strong": color(0.548, starkWhite || isMono ? 0.004 : 0.015 * Math.min(lean, 1.3)),
      "text-strong": color(0.208, starkWhite || isMono ? 0.004 : 0.012),
      "text-primary": color(0.296, starkWhite || isMono ? 0.004 : 0.013),
      "text-secondary": color(0.425, starkWhite || isMono ? 0.004 : 0.015),
      "text-muted": color(0.52, starkWhite || isMono ? 0.004 : 0.015),
      "text-faint": color(0.703, starkWhite || isMono ? 0.004 : 0.012),
      selection: starkWhite ? "#e9ebf0" : color(wsL - 0.056, 0.022 * Math.min(lLean, 1.4)),
      accent,
      "accent-text": accent,
      "focus-ring": accent,
      "accent-foreground": accentFg,
      "primary-foreground": accentFg,
    };
    const surfaces = workspaceSurfaces(base, "light");
    base["accent-text"] = readableAccent(accent, "light", [
      surfaces.base,
      surfaces.card,
      surfaces.decision,
      sidebar,
      floating,
    ]);
    return base;
  }

  const isOled = spec.ink === true;
  const isMono = spec.mono === true;
  const shift = spec.darkLShift ?? 0;
  const tint = (isOled ? 0.01 : 0.015) * lean;
  const wsL = isOled ? 0.128 : 0.196 + shift;
  const sidebar = isOled ? "#000000" : color(wsL - 0.029, tint);
  const workspace = color(wsL, tint);
  const floating = color(isOled ? 0.196 : wsL + 0.056, tint);
  const control = color(isOled ? 0.232 : wsL + 0.08, tint + (lean === 0 ? 0 : 0.003));
  const accent = isMono ? "#eceef1" : accentFor(spec.darkAccentL ?? 0.7, chroma);
  const darkInk = isMono ? "#141414" : color(0.15, 0.015);
  const accentFg =
    contrastRatio("#ffffff", accent) >= contrastRatio(darkInk, accent) ? "#ffffff" : darkInk;
  const base: Record<string, string> = {
    ...DEFAULT_DARK_TOKENS,
    "app-background": sidebar,
    chrome: sidebar,
    sidebar,
    workspace,
    floating,
    control,
    "control-hover": color(isOled ? 0.272 : wsL + 0.116, tint + (lean === 0 ? 0 : 0.003)),
    "control-pressed": color(isOled ? 0.312 : wsL + 0.155, tint + (lean === 0 ? 0 : 0.003)),
    border: color(isOled ? 0.258 : wsL + 0.096, tint),
    "border-strong": color(isOled ? 0.365 : wsL + 0.198, tint),
    "divider-strong": color(0.646, tint),
    "text-strong": color(0.948, lean === 0 ? 0 : 0.004),
    "text-primary": color(0.888, lean === 0 ? 0 : 0.005),
    "text-secondary": color(0.742, lean === 0 ? 0 : 0.007),
    "text-muted": color(0.638, lean === 0 ? 0 : 0.008),
    "text-faint": color(0.486, lean === 0 ? 0 : 0.008),
    selection: color(isOled ? 0.252 : wsL + 0.096, lean === 0 ? 0 : 0.022),
    accent,
    "accent-text": accent,
    "focus-ring": accent,
    "accent-foreground": accentFg,
    "primary-foreground": accentFg,
  };
  const surfaces = workspaceSurfaces(base, "dark");
  base["accent-text"] = readableAccent(accent, "dark", [
    surfaces.base,
    surfaces.card,
    surfaces.decision,
    sidebar,
    floating,
  ]);
  return base;
}

const TINTED_PRESETS_BEFORE_BRASS: ReadonlyArray<TintedPresetSpec> = [
  // True-black OLED themes grouped together.
  {
    id: "monolith",
    displayName: "Monolith",
    description: "True black for OLED screens, with monochrome ink.",
    hue: 255,
    mono: true,
    ink: true,
  },
  {
    id: "ink",
    displayName: "Ink",
    description: "True black for OLED screens, with a cool blue accent.",
    hue: 245,
    chroma: 0.16,
    darkAccentL: 0.68,
    lightAccentL: 0.45,
    ink: true,
  },
  {
    id: "obsidian",
    displayName: "Obsidian",
    description: "True black for OLED screens, with a violet accent.",
    hue: 295,
    chroma: 0.16,
    darkAccentL: 0.69,
    lightAccentL: 0.45,
    ink: true,
  },
  {
    id: "onyx",
    displayName: "Onyx",
    description: "True black for OLED screens, with a green accent.",
    hue: 155,
    chroma: 0.14,
    darkAccentL: 0.72,
    lightAccentL: 0.45,
    ink: true,
  },
  // Neutral darks & quiet stones grouped next to the blacks.
  {
    id: "carbon",
    displayName: "Carbon",
    description: "Pure neutral charcoal, with monochrome ink.",
    hue: 260,
    mono: true,
    darkLShift: -0.015,
    lightWorkspaceL: 0.975,
  },
  {
    id: "slate",
    displayName: "Slate",
    description: "Cool blue-grey surfaces, with a quiet slate accent.",
    hue: 245,
    chroma: 0.055,
    darkAccentL: 0.72,
    lightAccentL: 0.46,
    surface: 1.3,
  },
  {
    id: "ash",
    displayName: "Ash",
    description: "Warm grey surfaces, with a quiet ash accent.",
    hue: 68,
    chroma: 0.035,
    darkAccentL: 0.73,
    lightAccentL: 0.46,
    surface: 1.25,
  },
  // Chromatic presets sorted smoothly by OKLCH hue (red -> orange -> brass).
  {
    id: "crimson",
    displayName: "Crimson",
    description: "Deep garnet surfaces, with a crimson accent.",
    hue: 18,
    chroma: 0.19,
    darkAccentL: 0.57,
    lightAccentL: 0.48,
    surface: 1.45,
    darkLShift: -0.01,
  },
  {
    id: "coral",
    displayName: "Coral",
    description: "Graphite leaning warm pink, with a coral accent.",
    hue: 30,
    chroma: 0.16,
    darkAccentL: 0.69,
    lightAccentL: 0.5,
    surface: 1.2,
  },
  {
    id: "clay",
    displayName: "Clay",
    description: "Warm earthen surfaces, with a clay accent.",
    hue: 42,
    chroma: 0.1,
    darkAccentL: 0.71,
    lightAccentL: 0.49,
    surface: 1.55,
    lightWorkspaceL: 0.982,
  },
  {
    id: "ember",
    displayName: "Ember",
    description: "Graphite leaning warm, with an ember accent.",
    hue: 54,
    chroma: 0.16,
    darkAccentL: 0.72,
    lightAccentL: 0.51,
    surface: 1.25,
  },
];

const TINTED_PRESETS_AFTER_BRASS: ReadonlyArray<TintedPresetSpec> = [
  // Continuing the OKLCH hue wheel (gold -> green -> teal -> blue -> violet -> rose).
  {
    id: "sand",
    displayName: "Sand",
    description: "Warm paper-like surfaces, with a sand accent.",
    hue: 90,
    chroma: 0.105,
    darkAccentL: 0.75,
    lightAccentL: 0.5,
    surface: 1.55,
    lightWorkspaceL: 0.978,
  },
  {
    id: "olive",
    displayName: "Olive",
    description: "Graphite leaning yellow-green, with an olive accent.",
    hue: 118,
    chroma: 0.115,
    darkAccentL: 0.74,
    lightAccentL: 0.48,
    surface: 1.2,
  },
  {
    id: "moss",
    displayName: "Moss",
    description: "Graphite leaning green, with a moss accent.",
    hue: 148,
    chroma: 0.145,
    darkAccentL: 0.72,
    lightAccentL: 0.47,
    surface: 1.25,
  },
  {
    id: "mint",
    displayName: "Mint",
    description: "Graphite leaning cool green, with a mint accent.",
    hue: 172,
    chroma: 0.135,
    darkAccentL: 0.74,
    lightAccentL: 0.47,
    surface: 1.15,
  },
  {
    id: "lagoon",
    displayName: "Lagoon",
    description: "Graphite leaning teal, with a lagoon accent.",
    hue: 196,
    chroma: 0.13,
    darkAccentL: 0.74,
    lightAccentL: 0.47,
    surface: 1.2,
  },
  {
    id: "sky",
    displayName: "Sky",
    description: "Graphite leaning light blue, with a sky accent.",
    hue: 222,
    chroma: 0.145,
    darkAccentL: 0.73,
    lightAccentL: 0.47,
    surface: 1.15,
  },
  {
    id: "harbor",
    displayName: "Harbor",
    description: "Graphite leaning blue, with a harbor accent.",
    hue: 246,
    chroma: 0.145,
    darkAccentL: 0.69,
    lightAccentL: 0.47,
    surface: 1.25,
  },
  {
    id: "cobalt",
    displayName: "Cobalt",
    description: "Deep navy surfaces, with a cobalt accent.",
    hue: 262,
    chroma: 0.195,
    darkAccentL: 0.57,
    lightAccentL: 0.48,
    surface: 1.65,
    darkLShift: -0.015,
  },
  {
    id: "iris",
    displayName: "Iris",
    description: "Graphite leaning violet, with an iris accent.",
    hue: 292,
    chroma: 0.155,
    darkAccentL: 0.69,
    lightAccentL: 0.47,
    surface: 1.25,
  },
  {
    id: "plum",
    displayName: "Plum",
    description: "Graphite leaning magenta, with a plum accent.",
    hue: 322,
    chroma: 0.155,
    darkAccentL: 0.67,
    lightAccentL: 0.47,
    surface: 1.3,
  },
  {
    id: "rose",
    displayName: "Rose",
    description: "Graphite leaning rose, with a rose accent.",
    hue: 350,
    chroma: 0.155,
    darkAccentL: 0.68,
    lightAccentL: 0.48,
    surface: 1.25,
  },
];

const tintedPreset = (spec: TintedPresetSpec): ThemePreset => ({
  id: spec.id as ThemePresetId,
  displayName: spec.displayName,
  description: spec.description,
  supportedModes: ["light", "dark"],
  tokens: { light: tintedTokens("light", spec), dark: tintedTokens("dark", spec) },
  ...(spec.patternPalette === undefined ? {} : { patternPalette: spec.patternPalette }),
});

const freezeTokens = (tokens: Readonly<Record<string, string>>) =>
  Object.freeze(Object.fromEntries(THEME_TOKEN_ROLE_IDS.map((role) => [role, tokens[role]])));

const makePreset = (preset: ThemePreset): ThemePreset =>
  Object.freeze({
    ...preset,
    ...(preset.patternPalette === undefined
      ? {}
      : { patternPalette: Object.freeze([...preset.patternPalette]) }),
    supportedModes: Object.freeze([...preset.supportedModes]),
    tokens: Object.freeze(
      Object.fromEntries(
        Object.entries(preset.tokens).map(([mode, tokens]) => [mode, freezeTokens(tokens ?? {})]),
      ),
    ),
  });

export const THEME_PRESETS: ReadonlyArray<ThemePreset> = Object.freeze([
  makePreset({
    id: "system" as ThemePresetId,
    // The id stays "system" because it is persisted in settings. "System" is
    // the theme that follows the computer, so the preset needs its own name.
    displayName: "Standard",
    description: "Follows the current system appearance while retaining both palettes.",
    supportedModes: ["light", "dark"],
    tokens: { light: DEFAULT_LIGHT_TOKENS, dark: DEFAULT_DARK_TOKENS },
  }),
  makePreset({
    id: "light" as ThemePresetId,
    displayName: "Light",
    description: "A quiet white workspace with graphite text and restrained neutral controls.",
    supportedModes: ["light"],
    tokens: { light: DEFAULT_LIGHT_TOKENS },
  }),
  makePreset({
    id: "dark" as ThemePresetId,
    displayName: "Dark",
    description: "A neutral graphite workspace with soft hierarchy and monochrome actions.",
    supportedModes: ["dark"],
    tokens: { dark: DEFAULT_DARK_TOKENS },
  }),
  ...TINTED_PRESETS_BEFORE_BRASS.map((spec) => makePreset(tintedPreset(spec))),
  makePreset({
    // The id stays "octant" because it is persisted in settings; the name
    // no longer claims to be the product's own look. Octant's default is the
    // cool graphite above; this sits at its warm-brass hue (~80°).
    id: "octant" as ThemePresetId,
    displayName: "Brass",
    description: "Warm charcoal with a brass accent.",
    supportedModes: ["light", "dark"],
    tokens: { light: LIGHT_OCTANT_TOKENS, dark: DARK_OCTANT_TOKENS },
  }),
  ...TINTED_PRESETS_AFTER_BRASS.map((spec) => makePreset(tintedPreset(spec))),
]);

const PRESET_BY_ID: ReadonlyMap<string, ThemePreset> = new Map(
  THEME_PRESETS.map((preset) => [preset.id, preset]),
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateTokenMap(tokens: unknown, mode: ThemePresetMode): string[] {
  if (!isRecord(tokens)) return [`preset.tokens.${mode} is required`];

  const errors: string[] = [];
  const expectedRoles = new Set(THEME_TOKEN_ROLE_IDS);
  for (const role of THEME_TOKEN_ROLE_IDS) {
    const color = tokens[role];
    if (typeof color !== "string") {
      errors.push(`preset.tokens.${mode}.${role} is required`);
      continue;
    }
    try {
      parseHexColor(color);
    } catch {
      errors.push(`preset.tokens.${mode}.${role} must be a six-digit hex color`);
    }
  }
  for (const role of Object.keys(tokens)) {
    if (!expectedRoles.has(role)) errors.push(`preset.tokens.${mode}.${role} is not a known role`);
  }

  if (errors.length > 0) return errors;
  const completeTokens = tokens as Record<string, string>;
  for (const roleId of THEME_TOKEN_ROLE_IDS) {
    const role = getRoleDefinition(roleId);
    // Match Phase 13A's override policy: text contrast is a hard validity
    // gate, while low-contrast borders and surfaces remain intentional.
    if (
      role.contrastTarget === undefined ||
      role.contrastLevel === undefined ||
      (role.contrastLevel !== "normal-text" && role.contrastLevel !== "large-text")
    ) {
      continue;
    }
    if (
      !meetsContrast(
        completeTokens[role.id]!,
        completeTokens[role.contrastTarget]!,
        role.contrastLevel,
      )
    ) {
      errors.push(
        `preset.tokens.${mode}.${role.id} does not meet ${role.contrastLevel} contrast against ${role.contrastTarget}`,
      );
    }
  }
  return errors;
}

export function validateThemePreset(input: unknown): ThemePresetValidation {
  if (!isRecord(input)) return { valid: false, errors: ["preset must be an object"] };
  if (typeof input.tokens !== "object" || input.tokens === null || Array.isArray(input.tokens)) {
    return { valid: false, errors: ["preset.tokens is required"] };
  }

  const errors: string[] = [];
  if (typeof input.id !== "string" || input.id.trim().length === 0) {
    errors.push("preset.id is required");
  }
  if (typeof input.displayName !== "string" || input.displayName.trim().length === 0) {
    errors.push("preset.displayName is required");
  }
  if (typeof input.description !== "string" || input.description.trim().length === 0) {
    errors.push("preset.description is required");
  }
  if (!Array.isArray(input.supportedModes) || input.supportedModes.length === 0) {
    errors.push("preset.supportedModes is required");
  }
  if (input.patternPalette !== undefined) {
    if (
      !Array.isArray(input.patternPalette) ||
      input.patternPalette.length === 0 ||
      input.patternPalette.length > MAX_THEME_PATTERN_INKS
    ) {
      errors.push(`preset.patternPalette must contain 1-${String(MAX_THEME_PATTERN_INKS)} colors`);
    } else {
      for (const color of input.patternPalette) {
        try {
          if (typeof color !== "string") throw new Error("invalid color");
          parseHexColor(color);
        } catch {
          errors.push("preset.patternPalette colors must be six-digit hex colors");
        }
      }
    }
  }

  const modes = Array.isArray(input.supportedModes) ? input.supportedModes : [];
  for (const mode of modes) {
    if (mode !== "light" && mode !== "dark")
      errors.push(`preset.supportedModes has invalid mode: ${String(mode)}`);
  }
  if (new Set(modes).size !== modes.length) errors.push("preset.supportedModes must be unique");

  const tokens = input.tokens as Record<string, unknown>;
  for (const mode of modes) {
    if (mode === "light" || mode === "dark") errors.push(...validateTokenMap(tokens[mode], mode));
  }
  return { valid: errors.length === 0, errors };
}

export function getThemePreset(id: string): ThemePreset | undefined {
  return PRESET_BY_ID.get(id);
}

/**
 * A stored id for a retired preset falls back to the default tokens.
 */
export function resolveThemePresetTokens(
  id: string | undefined,
  mode: ThemePresetMode,
): Readonly<Record<string, string>> {
  const fallback = mode === "light" ? DEFAULT_LIGHT_TOKENS : DEFAULT_DARK_TOKENS;
  const preset = getThemePreset(id ?? "system");
  if (preset === undefined || !preset.supportedModes.includes(mode)) return fallback;
  if (!validateThemePreset(preset).valid) return fallback;
  return preset.tokens[mode] ?? fallback;
}

export function serializeThemePresetCatalog(): string {
  const serializable = THEME_PRESETS.map((preset) => ({
    id: preset.id,
    displayName: preset.displayName,
    description: preset.description,
    supportedModes: [...preset.supportedModes],
    ...(preset.patternPalette === undefined ? {} : { patternPalette: [...preset.patternPalette] }),
    tokens: Object.fromEntries(
      (["light", "dark"] as const)
        .filter((mode) => preset.tokens[mode] !== undefined)
        .map((mode) => [
          mode,
          Object.fromEntries(
            THEME_TOKEN_ROLE_IDS.map((role) => [role, preset.tokens[mode]![role]]),
          ),
        ]),
    ),
  }));
  return JSON.stringify(serializable);
}

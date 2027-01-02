import { ASCII_DEFAULT_CELL, ASCII_MIN_CELL } from "@octant/domain/ascii-print";
import {
  MOBILE_PRESET_SIGNATURE_GROUND,
  MOBILE_THEME_PRESETS,
  type GroundEffect,
  type GroundLandscape,
  type GroundPicture,
  type MobileThemePresetId,
  type SurfaceStylePreference,
} from "../../design-system";
import { isGroundLandscape } from "../../design-system/groundPrint";
import { MOBILE_COPY } from "../copy";

/** Every background that comes with the app; a person's own photo is not one. */
export type BundledBackground = Exclude<GroundPicture, "custom">;

interface BackgroundOption {
  readonly id: BundledBackground;
  readonly label: string;
}

/** The desktop's scenery, in its order, and the plain page. */
export const SCENERY_OPTIONS: ReadonlyArray<BackgroundOption> = [
  ...Object.entries({
    "landscape-ridges": MOBILE_COPY.backgroundLandscapeRidges,
    "landscape-dunes": MOBILE_COPY.backgroundLandscapeDunes,
    "landscape-aurora": MOBILE_COPY.backgroundLandscapeAurora,
    "landscape-fjord": MOBILE_COPY.backgroundLandscapeFjord,
    "landscape-lighthouse": MOBILE_COPY.backgroundLandscapeLighthouse,
    "landscape-undersea": MOBILE_COPY.backgroundLandscapeUndersea,
    "landscape-pines": MOBILE_COPY.backgroundLandscapePines,
    "landscape-snowfall": MOBILE_COPY.backgroundLandscapeSnowfall,
    "landscape-clouds": MOBILE_COPY.backgroundLandscapeClouds,
    "landscape-orbit": MOBILE_COPY.backgroundLandscapeOrbit,
    "landscape-skyline": MOBILE_COPY.backgroundLandscapeSkyline,
    "landscape-signal": MOBILE_COPY.backgroundLandscapeSignal,
  } satisfies Record<GroundLandscape, string>).flatMap(([id, label]) =>
    isGroundLandscape(id) ? [{ id, label }] : [],
  ),
  { id: "plain", label: MOBILE_COPY.backgroundPicturePlain },
];

/** What a phone had before the landscapes: patterns in the theme's colours, and pictures. */
export const MORE_BACKGROUND_OPTIONS: ReadonlyArray<BackgroundOption> = [
  { id: "pattern-horizon", label: MOBILE_COPY.backgroundPatternHorizon },
  { id: "pattern-mesh", label: MOBILE_COPY.backgroundPatternMesh },
  { id: "pattern-topo", label: MOBILE_COPY.backgroundPatternTopo },
  { id: "pattern-waves", label: MOBILE_COPY.backgroundPatternWaves },
  { id: "pattern-grid", label: MOBILE_COPY.backgroundPatternGrid },
  { id: "pattern-dots", label: MOBILE_COPY.backgroundPatternDots },
  { id: "pattern-weave", label: MOBILE_COPY.backgroundPatternWeave },
  { id: "soft-glow", label: MOBILE_COPY.backgroundPictureSoftGlow },
  { id: "soft-graphite", label: MOBILE_COPY.backgroundPictureSoftGraphite },
  { id: "soft-sunset", label: MOBILE_COPY.backgroundPictureSoftSunset },
  { id: "signal", label: MOBILE_COPY.backgroundPictureSignal },
  { id: "atmosphere", label: MOBILE_COPY.backgroundPictureAtmosphere },
];

export const BACKGROUND_OPTIONS = [...SCENERY_OPTIONS, ...MORE_BACKGROUND_OPTIONS];

export function backgroundLabel(id: BundledBackground): string {
  return BACKGROUND_OPTIONS.find((option) => option.id === id)?.label ?? id;
}

export const EFFECT_OPTIONS: ReadonlyArray<{
  readonly id: GroundEffect["kind"];
  readonly label: string;
}> = [
  { id: "none", label: MOBILE_COPY.backgroundEffectNone },
  { id: "pixelate", label: MOBILE_COPY.backgroundEffectPixelate },
  { id: "dither", label: MOBILE_COPY.backgroundEffectDither },
  { id: "halftone", label: MOBILE_COPY.backgroundEffectHalftone },
  { id: "scanlines", label: MOBILE_COPY.backgroundEffectScanlines },
  { id: "ascii", label: MOBILE_COPY.backgroundEffectAscii },
];

/** The same dials under another effect; a size too small for characters is raised. */
export function effectOfKind(effect: GroundEffect, kind: GroundEffect["kind"]): GroundEffect {
  const small = kind === "ascii" && effect.cell < ASCII_MIN_CELL;
  return { ...effect, kind, cell: small ? ASCII_DEFAULT_CELL : effect.cell };
}

export const SURFACE_OPTIONS: ReadonlyArray<{
  readonly id: SurfaceStylePreference;
  readonly label: string;
}> = [
  { id: "glass", label: MOBILE_COPY.surfaceGlass },
  { id: "flat", label: MOBILE_COPY.surfaceFlat },
];

/** One theme as the page lists it. */
export interface ListedTheme {
  readonly id: MobileThemePresetId;
  readonly label: string;
  readonly description: string;
}

export interface ThemeGroup {
  readonly id: "neutral" | "colour" | "signature";
  readonly title: string;
  readonly themes: ReadonlyArray<ListedTheme>;
}

/** What the page shows of each group before "See all": the first four. */
const SHOWN_FIRST = 4;

// Defaults, then true-black OLED themes together, then matte neutrals.
const NEUTRAL: ReadonlyArray<MobileThemePresetId> = [
  "system",
  "monolith",
  "ink",
  "obsidian",
  "onyx",
  "carbon",
  "graphite",
  "slate",
  "ash",
];
// Smooth OKLCH hue order (red through rose), matching the desktop preset picker.
const COLOUR_FIRST: ReadonlyArray<MobileThemePresetId> = [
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
];

const LISTED: ReadonlyArray<ListedTheme> = MOBILE_THEME_PRESETS.map((preset) => {
  const id = preset.id as MobileThemePresetId;
  return id === "system"
    ? {
        id,
        label: MOBILE_COPY.themePresetDefaultName,
        description: MOBILE_COPY.themePresetDefaultHelp,
      }
    : { id, label: preset.displayName, description: preset.description };
});

/** The name a theme goes by where the person picks it. */
export function themeName(id: MobileThemePresetId): string | undefined {
  return LISTED.find((theme) => theme.id === id)?.label;
}

function inOrder(ids: ReadonlyArray<MobileThemePresetId>): ReadonlyArray<ListedTheme> {
  return ids.flatMap((id) => LISTED.filter((theme) => theme.id === id));
}

const SIGNATURE = LISTED.filter((theme) => MOBILE_PRESET_SIGNATURE_GROUND[theme.id] !== undefined);
const COLOUR = [
  ...inOrder(COLOUR_FIRST),
  // Whatever no list names is a colour theme, so a new one is never lost.
  ...LISTED.filter(
    (theme) =>
      !NEUTRAL.includes(theme.id) && !COLOUR_FIRST.includes(theme.id) && !SIGNATURE.includes(theme),
  ),
];

const GROUPS: ReadonlyArray<ThemeGroup> = [
  { id: "neutral", title: MOBILE_COPY.themeGroupNeutral, themes: inOrder(NEUTRAL) },
  { id: "colour", title: MOBILE_COPY.themeGroupColour, themes: COLOUR },
  { id: "signature", title: MOBILE_COPY.themeGroupSignature, themes: SIGNATURE },
];

export function listedTheme(id: MobileThemePresetId): ListedTheme | undefined {
  return LISTED.find((theme) => theme.id === id);
}

/**
 * The built-in themes by kind: a few of each, or all of them. The one in use
 * is always among those shown.
 */
export function themeGroups(
  all: boolean,
  selected: MobileThemePresetId | undefined,
): ReadonlyArray<ThemeGroup> {
  if (all) return GROUPS;
  return GROUPS.map((group) => ({
    ...group,
    themes: group.themes.filter((theme, index) => index < SHOWN_FIRST || theme.id === selected),
  }));
}

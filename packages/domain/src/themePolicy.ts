import {
  AppBackgroundLandscape,
  DEFAULT_APP_BACKGROUND,
  DEFAULT_THEME_SETTINGS,
  type AppBackground,
  type AppBackgroundEffect,
  type AppBackgroundPresetId,
  type AppBackgroundScene,
  type ThemeSettings,
  type ThemeTypography,
} from "@octant/contracts/theme";
import { getZenBuiltinBackground, type ZenBackground } from "@octant/contracts/zen";
import { resolveTypographyProjection } from "@octant/theme/typography";

export type EffectiveThemeMode = "light" | "dark";

export function resolveEffectiveThemeMode(
  settings: ThemeSettings,
  systemPrefersDark: boolean,
): EffectiveThemeMode {
  if (settings.mode === "system") return systemPrefersDark ? "dark" : "light";
  return settings.mode;
}

export function resolveTypographyFallback(
  typography: ThemeTypography,
  availableFonts: ReadonlyArray<string>,
): ThemeTypography {
  return resolveTypographyProjection(typography, availableFonts).typography;
}

import type { SidebarBackground } from "@octant/contracts/theme";
import {
  resolveSidebarBackground,
  type ResolvedSidebarBackground,
} from "@octant/theme/backgrounds";

const INCREASED_CONTRAST_OVERLAY_FLOOR = 80;

export function enforceSidebarBackgroundAccessibility(settings: ThemeSettings): ThemeSettings {
  const bg = settings.sidebarBackground;
  if (settings.reducedTransparency) {
    const disabled: SidebarBackground = {
      kind: "none",
      overlayColor: bg.overlayColor,
      overlayOpacity: 100,
      vibrancyMode: "off",
    };
    return { ...settings, sidebarBackground: disabled };
  }
  if (settings.increasedContrast && bg.overlayOpacity < INCREASED_CONTRAST_OVERLAY_FLOOR) {
    return {
      ...settings,
      sidebarBackground: { ...bg, overlayOpacity: INCREASED_CONTRAST_OVERLAY_FLOOR },
    };
  }
  return settings;
}

export function resolveVibrancyOverlayAdjustment(
  vibrancyMode: "off" | "subtle" | "strong",
  baseOverlayOpacity: number,
): number {
  const reduction = vibrancyMode === "strong" ? 30 : vibrancyMode === "subtle" ? 15 : 0;
  return Math.max(0, baseOverlayOpacity - reduction);
}

export function resolveEffectiveSidebarBackground(
  settings: ThemeSettings,
  systemPrefersDark: boolean,
): ResolvedSidebarBackground {
  const enforced = enforceSidebarBackgroundAccessibility(settings);
  const mode = resolveEffectiveThemeMode(enforced, systemPrefersDark);
  const base = resolveSidebarBackground(enforced, mode);
  const adjustedOpacity = resolveVibrancyOverlayAdjustment(base.vibrancyMode, base.overlayOpacity);
  // Increased-contrast floor wins over vibrancy reduction: re-clamp.
  const finalOpacity = enforced.increasedContrast
    ? Math.max(INCREASED_CONTRAST_OVERLAY_FLOOR, adjustedOpacity)
    : adjustedOpacity;
  return { ...base, overlayOpacity: finalOpacity };
}

/** A ground Octant still draws; the character field became the pixel ground. */
export type CurrentAppBackground = Exclude<AppBackground, { readonly kind: "characters" }>;

/** A print in characters had cells from this size up; a smaller saved size is another print's. */
const RETIRED_CHARACTER_CELL = 10;

/**
 * A saved ground as Octant draws it now. A field of characters becomes the
 * pixel ground, as the person last had it or else as a new install opens, in
 * the same place. A picture printed in characters is dithered, and one Octant
 * no longer has gives way to the one drawn in its place.
 */
export function currentAppBackground(saved: AppBackground): CurrentAppBackground {
  const ground = withDrawnPrint(saved);
  return ground.kind === "builtin"
    ? { ...ground, presetId: getZenBuiltinBackground(ground.presetId).id }
    : ground;
}

function withDrawnPrint(saved: AppBackground): CurrentAppBackground {
  const { effectCell, effectTones } = DEFAULT_APP_BACKGROUND;
  if (saved.kind === "characters") {
    const { effect: _effect, ...dials } = saved;
    const pixels = saved.remembered?.pixels;
    return {
      ...dials,
      effectCell,
      effectTones,
      ...pixels?.print,
      ...(pixels?.backgroundId === undefined ? {} : { backgroundId: pixels.backgroundId }),
      // A field with no speed stood still.
      ...(saved.characterSpeed === 0 ? { motion: "still" as const } : {}),
      kind: "pixels",
      scene: saved.scene ?? "ridges",
    };
  }
  if (saved.effect !== "ascii") return saved;
  return {
    ...saved,
    effect: "dither",
    effectCell: saved.effectCell < RETIRED_CHARACTER_CELL ? saved.effectCell : effectCell,
  };
}

/** The backgrounds an Octant from before them refuses the whole theme over. */
const LATER_SCENES: ReadonlyArray<AppBackgroundScene> = [
  "signal",
  "pines",
  "clouds",
  "orbit",
  "skyline",
  "snowfall",
];
const LATER_PICTURES: ReadonlyArray<AppBackgroundPresetId> = [
  "tide",
  "relief",
  "helix",
  "halo",
  "bloom",
];

const earlierScene = (scene: AppBackgroundScene): AppBackgroundScene =>
  LATER_SCENES.includes(scene) ? "ridges" : scene;
const earlierPicture = (picture: AppBackgroundPresetId): AppBackgroundPresetId =>
  LATER_PICTURES.includes(picture) ? "soft-glow" : picture;

/** A new name for each one a background holds. `drawn` is false for one it only remembers. */
interface Renames {
  readonly scene: (scene: AppBackgroundScene, drawn: boolean) => AppBackgroundScene;
  readonly picture: (picture: AppBackgroundPresetId, drawn: boolean) => AppBackgroundPresetId;
}

function renamed(background: AppBackground, names: Renames): AppBackground {
  const { remembered, scene } = background;
  const left = remembered?.builtin;
  const kept = {
    ...background,
    ...(scene === undefined ? {} : { scene: names.scene(scene, background.kind === "pixels") }),
    ...(left === undefined
      ? {}
      : {
          remembered: {
            ...remembered,
            builtin: { ...left, presetId: names.picture(left.presetId, false) },
          },
        }),
  };
  if (kept.kind === "builtin") return { ...kept, presetId: names.picture(kept.presetId, true) };
  if (kept.kind !== "none" || kept.previous?.kind !== "builtin") return kept;
  const { presetId } = kept.previous;
  return { ...kept, previous: { kind: "builtin", presetId: names.picture(presetId, false) } };
}

/**
 * A saved ground for an Octant that may be from before the later backgrounds:
 * Ridges for a landscape it does not know, Soft glow for a picture.
 */
export function earlierBackground(saved: AppBackground): AppBackground {
  return renamed(saved, { scene: earlierScene, picture: earlierPicture });
}

/** The same for what it only remembers. The one it draws stays, since that is the person's choice. */
export function rememberingEarlier(saved: AppBackground): AppBackground {
  return renamed(saved, {
    scene: (scene, drawn) => (drawn ? scene : earlierScene(scene)),
    picture: (picture, drawn) => (drawn ? picture : earlierPicture(picture)),
  });
}

/**
 * What an Octant that was answered with `earlierBackground` saves. Where it
 * sends back a name it was given for a later one, `saved` keeps the later one.
 * A background the person chose there is theirs.
 */
export function keepingLater(sent: AppBackground, saved: AppBackground): AppBackground {
  const shown = pictureOf(saved);
  return renamed(sent, {
    scene: (scene, drawn) =>
      saved.scene !== undefined &&
      scene === earlierScene(saved.scene) &&
      (!drawn || saved.kind === "pixels")
        ? saved.scene
        : scene,
    picture: (picture, drawn) =>
      shown !== undefined &&
      picture === earlierPicture(shown) &&
      (!drawn || saved.kind === "builtin")
        ? shown
        : picture,
  });
}

/** The picture of ours a ground draws, or drew last. */
function pictureOf(background: AppBackground): AppBackgroundPresetId | undefined {
  if (background.kind === "builtin") return background.presetId;
  if (background.kind === "none" && background.previous?.kind === "builtin")
    return background.previous.presetId;
  return background.remembered?.builtin?.presetId;
}

export interface ResolvedAppBackground {
  readonly kind: "builtin" | "photo" | "pixels" | "flowing" | "none";
  readonly backgroundId: string | null;
  /** Public asset used by a first-party built-in, or null for other grounds. */
  readonly backgroundUrl: string | null;
  /** The built-in's light-theme picture, or null for other grounds. */
  readonly backgroundLightUrl: string | null;
  /** Whether the pixel ground's scene or Flowing is allowed to move. */
  readonly backgroundAnimated: boolean;
  /** How the picture is printed: as it is, pixelated, or dithered. */
  readonly effect: {
    readonly kind: Exclude<AppBackgroundEffect, "ascii">;
    readonly cell: number;
    readonly levels: number;
  };
  /** What the pixel ground draws; absent for every other ground. */
  readonly scene?: AppBackgroundScene;
  /**
   * The landscape among those scenes, how strongly it is drawn (0..1), and
   * whether in greys: it has colours of its own, and Mono asks for none.
   */
  readonly landscape?: {
    readonly kind: AppBackgroundLandscape;
    readonly strength: number;
    readonly grey: boolean;
  };
  /** 0..1, ready for the renderer. */
  readonly photoOpacity: number;
  readonly scope: "welcome" | "everywhere";
  readonly coversSidebar: boolean;
}

/** The three sizes a landscape's dots are printed in, as they are saved. */
export const LANDSCAPE_DOTS = { fine: 2, medium: 3, coarse: 5 } as const;
export type LandscapeDots = keyof typeof LANDSCAPE_DOTS;

/** A scene drawn in the theme's ink opens at the bolder four shades those are drawn for. */
export const INK_TONES = 4;

/** From one of its dots to the next, in pixels: a pixel of page parts them. */
const LANDSCAPE_CELLS = { fine: 3, medium: 4, coarse: 6 } as const satisfies Readonly<
  Record<LandscapeDots, number>
>;

/** The shades each of a landscape's colours is printed in: fewer show as bands across its sky. */
const LANDSCAPE_SHADES = 8;

/** The size a saved cell stands for: one chosen for another ground takes the nearest. */
export function landscapeDots(cell: number): LandscapeDots {
  if (cell <= LANDSCAPE_DOTS.fine) return "fine";
  return cell <= LANDSCAPE_DOTS.medium ? "medium" : "coarse";
}

/**
 * The scene a Zen space chose, as the renderer of the application's ground
 * takes it. It has no strength of its own: Dim background says how much of it
 * shows.
 */
export function resolveZenScene(
  { dots, scene, still }: Extract<ZenBackground, { readonly kind: "scene" }>,
  look: { readonly mono: boolean; readonly reducedMotion: boolean },
): ResolvedAppBackground {
  return resolveAppBackground(
    {
      ...DEFAULT_THEME_SETTINGS,
      ...(look.mono ? { style: "mono" as const } : {}),
      appBackground: {
        ...DEFAULT_APP_BACKGROUND,
        effectCell: LANDSCAPE_DOTS[dots],
        effectTones: INK_TONES,
        ...(scene === "flowing"
          ? { kind: "flowing" as const }
          : { kind: "pixels" as const, scene }),
      },
    },
    look.reducedMotion || still,
  );
}

/** The landscape a scene is, or undefined for one drawn in the theme's ink. */
export function landscapeOf(
  scene: AppBackgroundScene | undefined,
): AppBackgroundLandscape | undefined {
  return AppBackgroundLandscape.literals.find((kind) => kind === scene);
}

// The ground is a landscape, a picture, printed plain or through one still
// effect, dithered pixels, flowing colour, or nothing. It used to carry a drawn
// dot pattern that could drift, roll in waves, or pulse; that read as noise
// behind the work and is gone, and so is a field of pulsing characters. Nothing
// answers a click. Every drawn ground stops moving under reduced motion. Rows
// that chose the pattern ("theme") still decode and resolve to the plain page,
// and their pattern and motion dials are read by nothing.
// Increased contrast turns the ground off: a printed picture behind the page
// is exactly the low-contrast texture that setting exists to remove.
export function resolveAppBackground(
  settings: ThemeSettings,
  systemPrefersReducedMotion = false,
): ResolvedAppBackground {
  const background = currentAppBackground(settings.appBackground);
  // A photo dithered before the effect choice existed keeps its original
  // two-pixel, four-tone print.
  const legacyPhotoDither =
    background.effect === undefined && background.kind === "photo" && background.photoDithered;
  const effect = legacyPhotoDither
    ? { kind: "dither" as const, cell: 2, levels: 4 }
    : {
        // `ascii` is a dither by now.
        kind:
          background.effect === "ascii"
            ? ("dither" as const)
            : (background.effect ?? ("none" as const)),
        cell: background.effectCell,
        levels: background.effectTones,
      };
  const tuning = {
    effect,
    photoOpacity: background.photoOpacity / 100,
    scope: background.scope,
    coversSidebar: background.scope === "everywhere",
  };
  if (settings.increasedContrast || background.kind === "none" || background.kind === "theme") {
    return {
      ...tuning,
      effect: { ...effect, kind: "none" },
      kind: "none",
      backgroundId: null,
      backgroundUrl: null,
      backgroundLightUrl: null,
      backgroundAnimated: false,
    };
  }
  const motionAllowed = !settings.reducedMotion && !systemPrefersReducedMotion;
  // A drawn field moves unless a person chose Still. A printed picture is still.
  const fieldMoves = motionAllowed && background.motion !== "still";
  if (background.kind === "builtin") {
    const preset = getZenBuiltinBackground(background.presetId);
    return {
      ...tuning,
      kind: "builtin",
      backgroundId: preset.id,
      backgroundUrl: preset.src,
      backgroundLightUrl: preset.lightSrc,
      backgroundAnimated: false,
    };
  }
  if (background.kind === "pixels") {
    // A pixel ground saved before scenes existed has none and reads as Drift.
    // The Picture scene needs a photo; without one there is nothing to print,
    // so it draws Drift rather than an empty page.
    const picture = background.scene === "picture" && background.backgroundId !== undefined;
    const scene: AppBackgroundScene =
      background.scene === undefined || (background.scene === "picture" && !picture)
        ? "drift"
        : background.scene;
    const landscape = landscapeOf(scene);
    return {
      ...tuning,
      effect: { ...effect, kind: effect.kind === "pixelate" ? "pixelate" : "dither" },
      scene,
      ...(landscape === undefined
        ? {}
        : {
            // Always dots: what was chosen for another ground's print is kept for that one.
            effect: {
              kind: "dither",
              cell: LANDSCAPE_CELLS[landscapeDots(effect.cell)],
              levels: LANDSCAPE_SHADES,
            },
            landscape: {
              kind: landscape,
              strength: (background.strength ?? 100) / 100,
              grey: settings.style === "mono",
            },
          }),
      kind: "pixels",
      backgroundId: picture ? String(background.backgroundId) : null,
      backgroundUrl: null,
      backgroundLightUrl: null,
      // A photo printed in dots is as still as any other print.
      backgroundAnimated: fieldMoves && !picture,
    };
  }
  if (background.kind === "flowing") {
    return {
      ...tuning,
      effect: { ...effect, kind: "none" },
      kind: "flowing",
      backgroundId: null,
      backgroundUrl: null,
      backgroundLightUrl: null,
      backgroundAnimated: fieldMoves,
    };
  }
  return {
    ...tuning,
    kind: "photo",
    backgroundId: background.backgroundId,
    backgroundUrl: null,
    backgroundLightUrl: null,
    backgroundAnimated: false,
  };
}

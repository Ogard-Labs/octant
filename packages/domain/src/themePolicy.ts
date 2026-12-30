import {
  DEFAULT_APP_BACKGROUND,
  type AppBackground,
  type AppBackgroundEffect,
  type AppBackgroundScene,
  type ThemeSettings,
  type ThemeTypography,
} from "@octant/contracts/theme";
import { getZenBuiltinBackground } from "@octant/contracts/zen";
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
 * the same place. A picture printed in characters is dithered.
 */
export function currentAppBackground(saved: AppBackground): CurrentAppBackground {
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

export interface ResolvedAppBackground {
  readonly kind: "builtin" | "photo" | "pixels" | "flowing" | "none";
  readonly backgroundId: string | null;
  /** Public asset used by a first-party built-in, or null for other grounds. */
  readonly backgroundUrl: string | null;
  /** Still asset for previews and reduced-motion fallback. */
  readonly backgroundStillUrl: string | null;
  /** The built-in's light-theme picture, or null when it has one picture for both. */
  readonly backgroundLightUrl: string | null;
  /** Whether the selected built-in asset, the pixel ground's scene, or Flowing is allowed to move. */
  readonly backgroundAnimated: boolean;
  /** How the picture is printed: as it is, pixelated, or dithered. */
  readonly effect: {
    readonly kind: Exclude<AppBackgroundEffect, "ascii">;
    readonly cell: number;
    readonly levels: number;
  };
  /** What the pixel ground draws; absent for every other ground. */
  readonly scene?: AppBackgroundScene;
  /** 0..1, ready for the renderer. */
  readonly photoOpacity: number;
  readonly scope: "welcome" | "everywhere";
  readonly coversSidebar: boolean;
}

// The ground is a picture, printed plain or through one still effect, dithered
// pixels, flowing colour, or nothing. It used to carry a drawn dot pattern that
// could drift, roll in waves, or pulse; that read as noise behind the work and
// is gone, and so is a field of pulsing characters. Nothing answers a click. A
// drawn ground stops moving under reduced motion. Rows that chose the pattern
// ("theme") still decode and resolve to the plain page, and their pattern and
// motion dials are read by nothing.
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
      backgroundStillUrl: null,
      backgroundLightUrl: null,
      backgroundAnimated: false,
    };
  }
  const motionAllowed = !settings.reducedMotion && !systemPrefersReducedMotion;
  // A drawn field moves unless a person chose Still. A printed picture is still.
  const fieldMoves = motionAllowed && background.motion !== "still";
  if (background.kind === "builtin") {
    const preset = getZenBuiltinBackground(background.presetId);
    const stillUrl = "stillSrc" in preset ? preset.stillSrc : preset.src;
    const backgroundAnimated =
      effect.kind === "none" && motionAllowed && preset.motion === "animated";
    return {
      ...tuning,
      kind: "builtin",
      backgroundId: background.presetId,
      backgroundUrl: backgroundAnimated ? preset.src : stillUrl,
      backgroundStillUrl: stillUrl,
      backgroundLightUrl: "lightSrc" in preset ? preset.lightSrc : null,
      backgroundAnimated,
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
    return {
      ...tuning,
      effect: { ...effect, kind: effect.kind === "pixelate" ? "pixelate" : "dither" },
      scene,
      kind: "pixels",
      backgroundId: picture ? String(background.backgroundId) : null,
      backgroundUrl: null,
      backgroundStillUrl: null,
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
      backgroundStillUrl: null,
      backgroundLightUrl: null,
      backgroundAnimated: fieldMoves,
    };
  }
  return {
    ...tuning,
    kind: "photo",
    backgroundId: background.backgroundId,
    backgroundUrl: null,
    backgroundStillUrl: null,
    backgroundLightUrl: null,
    backgroundAnimated: false,
  };
}

import { hexToOklch, oklabDistance } from "@octant/theme/color";
import {
  colorsForScheme,
  CUSTOM_ACCENT_OPTIONS,
  CUSTOM_SURFACE_TONES,
  GROUND_PATTERNS,
  hasActiveGroundPicture,
  landscapeOf,
  type CustomAccentId,
  type CustomAccentOption,
  type CustomSurfaceToneOption,
  type CustomTintStrength,
  type GroundEffect,
  type GroundPattern,
  type MobileCustomTheme,
  type ThemeColors,
  type ThemeScheme,
} from "../../design-system";
import { landscapeDot } from "../../design-system/landscape";
import { pageGrounds, type PageGrounds } from "../../design-system/pageGrounds";
import type { LitGrounds } from "../../design-system/tokens";
import type { AppearancePreferences } from "./AppearanceStore";
import { backgroundLabel } from "./lookOptions";

const TINTS: ReadonlyArray<CustomTintStrength> = ["subtle", "balanced", "rich"];

const accentStyleOf = (theme: MobileCustomTheme) => (theme.accent === "mono" ? "mono" : "colour");

/** The colours a theme gives, for a swatch of it. */
export function customThemeColors(
  theme: MobileCustomTheme,
  scheme: ThemeScheme,
  increasedContrast: boolean,
  lit?: LitGrounds,
): ThemeColors {
  return colorsForScheme(scheme, accentStyleOf(theme), undefined, {
    customTheme: theme,
    increasedContrast,
    lit,
    overPicture: hasActiveGroundPicture({ picture: theme.picture }),
    surfaceStyle: theme.surfaceStyle,
  });
}

/** What the app would stand on in a theme, and its colours there, for a preview of it. */
export function customThemeGrounds(
  theme: MobileCustomTheme,
  scheme: ThemeScheme,
  asked: { readonly increasedContrast: boolean; readonly reduceTransparency: boolean },
): PageGrounds {
  const kind = asked.increasedContrast ? undefined : landscapeOf(theme.picture);
  return pageGrounds({
    accentStyle: accentStyleOf(theme),
    background: theme.picture,
    chosen: kind && { kind, cell: landscapeDot(theme.effect.cell) },
    paint: (lit) => customThemeColors(theme, scheme, asked.increasedContrast, lit),
    reduceTransparency: asked.reduceTransparency,
    scheme,
  });
}

function closest<Option>(
  options: ReadonlyArray<Option>,
  first: Option,
  far: (o: Option) => number,
) {
  return options.reduce((best, option) => (far(option) < far(best) ? option : best), first);
}

/**
 * A new theme that starts from what the phone shows now, so the person changes
 * the look they have instead of undoing one they never chose. A theme cannot
 * hold a photo, so over one it starts on the plain page.
 */
export function draftFromLook(input: {
  readonly id: string;
  readonly preferences: AppearancePreferences;
  readonly colors: ThemeColors;
  readonly scheme: ThemeScheme;
}): MobileCustomTheme {
  const { preferences, colors, scheme } = input;
  const look = {
    id: input.id,
    name: "",
    surfaceStyle: preferences.surfaceStyle,
    picture: preferences.picture === "custom" ? "plain" : preferences.picture,
    effect: preferences.effect,
  } as const;
  const active = preferences.customThemes?.find(
    (theme) => theme.id === preferences.activeCustomThemeId,
  );
  if (active !== undefined) return { ...active, ...look };

  const bases = CUSTOM_SURFACE_TONES.flatMap((tone) =>
    TINTS.map((tintStrength) => ({ surfaceTone: tone.id, tintStrength })),
  );
  const colour = CUSTOM_ACCENT_OPTIONS.filter((option) => option.mono !== true);
  const accent: CustomAccentId =
    preferences.accentStyle === "mono" || hexToOklch(colors.accent).c < 0.02
      ? "mono"
      : closest(colour, CUSTOM_ACCENT_OPTIONS[0], (option) =>
          oklabDistance(scheme === "dark" ? option.dotDark : option.dotLight, colors.accent),
        ).id;
  const base = closest<Pick<MobileCustomTheme, "surfaceTone" | "tintStrength">>(
    bases,
    { surfaceTone: CUSTOM_SURFACE_TONES[0].id, tintStrength: "balanced" },
    (option) => {
      const drawn = customThemeColors({ ...look, ...option, accent }, scheme, false);
      return (
        oklabDistance(drawn.canvas, colors.canvas) + oklabDistance(drawn.sidebar, colors.sidebar)
      );
    },
  );
  return { ...look, ...base, accent };
}

/** What a theme is called until the person names it. */
export function suggestedThemeName(theme: MobileCustomTheme): string {
  const tone = CUSTOM_SURFACE_TONES.find((option) => option.id === theme.surfaceTone)?.label ?? "";
  const accent = CUSTOM_ACCENT_OPTIONS.find((option) => option.id === theme.accent)?.label ?? "";
  return tone === accent ? `${tone} ${backgroundLabel(theme.picture)}` : `${tone} ${accent}`;
}

/** Whether two themes would be saved as the same one. */
export function sameTheme(a: MobileCustomTheme, b: MobileCustomTheme): boolean {
  return (
    a.name.trim() === b.name.trim() &&
    a.surfaceTone === b.surfaceTone &&
    a.accent === b.accent &&
    a.tintStrength === b.tintStrength &&
    a.surfaceStyle === b.surfaceStyle &&
    a.picture === b.picture &&
    a.effect.kind === b.effect.kind &&
    a.effect.cell === b.effect.cell &&
    a.effect.levels === b.effect.levels
  );
}

/** Greys take any accent; a tinted base takes one near its hue, or opposite it. */
export function harmonises(tone: CustomSurfaceToneOption, accent: CustomAccentOption): boolean {
  if (tone.baseChroma < 0.5 || accent.mono === true) return true;
  const turn = Math.abs(tone.hue - accent.hue) % 360;
  const apart = Math.min(turn, 360 - turn);
  return apart <= 45 || apart >= 150;
}

/** The effects that suit a pattern; the rest of the time it is drawn clean. */
const SUITED: Readonly<Record<GroundPattern, ReadonlyArray<GroundEffect>>> = {
  "pattern-horizon": [
    { kind: "ascii", cell: 10, levels: 4 },
    { kind: "halftone", cell: 5, levels: 4 },
  ],
  "pattern-mesh": [
    { kind: "dither", cell: 4, levels: 4 },
    { kind: "scanlines", cell: 4, levels: 4 },
  ],
  "pattern-topo": [{ kind: "ascii", cell: 10, levels: 4 }],
  "pattern-waves": [
    { kind: "halftone", cell: 5, levels: 4 },
    { kind: "dither", cell: 4, levels: 4 },
  ],
  "pattern-grid": [],
  "pattern-dots": [],
  "pattern-weave": [],
};
const CLEAN: GroundEffect = { kind: "none", cell: 4, levels: 4 };

/**
 * Another base, accent and pattern that go together, none of them the ones in
 * the draft. The name and the panels stay as the person set them.
 */
export function surpriseTheme(
  current: MobileCustomTheme,
  random: () => number = Math.random,
): MobileCustomTheme {
  const pick = <Option>(options: ReadonlyArray<Option>, otherwise: Option): Option =>
    options[Math.floor(random() * options.length)] ?? otherwise;
  const tone = pick(
    CUSTOM_SURFACE_TONES.filter((option) => option.id !== current.surfaceTone),
    CUSTOM_SURFACE_TONES[0],
  );
  const accent = pick(
    CUSTOM_ACCENT_OPTIONS.filter(
      (option) => option.id !== current.accent && harmonises(tone, option),
    ),
    CUSTOM_ACCENT_OPTIONS[0],
  );
  const picture = pick(
    GROUND_PATTERNS.filter((pattern) => pattern !== current.picture),
    "pattern-mesh",
  );
  return {
    ...current,
    surfaceTone: tone.id,
    accent: accent.id,
    tintStrength: pick(TINTS, "balanced"),
    picture,
    effect: random() < 0.5 ? CLEAN : pick(SUITED[picture], CLEAN),
  };
}

import { contrastRatio, hexToOklch, oklchToHex } from "@octant/theme/color";
import { getDefaultToken, MONO_STYLE_TOKENS } from "@octant/theme/tokens";
import type { AccentStylePreference } from "./themeTypes";

/**
 * Octant mobile tokens, aligned to the desktop/web palette.
 * Neutral greys, hairline borders, the theme's blue accent; status colours map to the
 * web palette roles so the phone reads as the same product as the desktop.
 * Owned Octant roles — not a third-party clone.
 */

export type ThemeScheme = "light" | "dark";

export type ThemeColors = {
  /** Workspace canvas (light) / app ground (dark). */
  canvas: string;
  canvasSoft: string;
  /** Tonal sidebar and inspector pane ground, one step off the reading stage. */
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
  /** Readable accent ink (`accent-text`): links, icons, active labels (>= 4.5:1 on grounds). */
  accent: string;
  /** Ink drawn on top of `accent` when a small control fills with it (e.g. a task checkbox). */
  accentForeground: string;
  accentMuted: string;
  /** Ink drawn on top of solid status or palette fills (`danger`, `success`, `merged`, `palette*`). */
  statusForeground: string;
  danger: string;
  success: string;
  warning: string;
  merged: string;
  attention: string;
  backdrop: string;
  /** Legacy aliases */
  background: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  separator: string;
  surfaceSolid: string;
  surfaceElevatedSolid: string;
  /** Custom wallpaper scrim + gradient stops. */
  customDim: string;
  customScrimTop: string;
  customScrimMid: string;
  customScrimBottom: string;
  /** Default canvas gradient mid stop. */
  canvasMid: string;
  atmosphereGradientStart: string;
  atmosphereGradientEnd: string;
  atmosphereScrimStart: string;
  atmosphereScrimEnd: string;
};

function shared(role: string, scheme: ThemeScheme): string {
  return getDefaultToken(role, scheme);
}

// The phone's text steps are the desktop's quiet ones (maintainer decision,
// 2026-12-04): titles and headings take the strong ink (`textStrong`), text the
// reading ink, secondary text the secondary ink and tertiary text the meta ink.
// The meta ink keeps 4.5:1 on the desktop's sheet, but the phone sets small text
// on cards and controls that stand further from its page, where it read 3.84:1
// (a dark card) and 4.45:1 (a light control). There it is moved toward the
// secondary ink only as far as 4.5:1 needs. A selected chip's fill is darker
// still; a chip draws its count in the reading ink there.

/** The meta ink, lightened (or darkened) toward the secondary ink until it reads at 4.5:1 on every fill given. */
function metaHeldOn(scheme: ThemeScheme, fills: ReadonlyArray<string>): string {
  const meta = hexToOklch(shared("text-muted", scheme));
  const secondary = hexToOklch(shared("text-secondary", scheme));
  for (let step = 0; step <= 20; step += 1) {
    const ink = oklchToHex({ ...meta, l: meta.l + ((secondary.l - meta.l) * step) / 20 });
    if (fills.every((fill) => contrastRatio(ink, fill) >= 4.5)) return ink;
  }
  return shared("text-secondary", scheme);
}

const lightMeta = metaHeldOn("light", [
  shared("workspace", "light"),
  shared("floating", "light"),
  shared("control", "light"),
]);
const darkMeta = metaHeldOn("dark", [shared("floating", "dark"), shared("control", "dark")]);

export const lightColors: ThemeColors = {
  canvas: shared("workspace", "light"),
  canvasSoft: shared("app-background", "light"),
  sidebar: shared("sidebar", "light"),
  selection: shared("selection", "light"),
  instrumentWell: "#F4F4F6",
  proceedFill: shared("text-strong", "light"),
  proceedLabel: shared("workspace", "light"),
  ink: shared("text-primary", "light"),
  body: shared("text-secondary", "light"),
  bodyStrong: shared("text-strong", "light"),
  muted: lightMeta,
  mutedSoft: shared("text-faint", "light"),
  hairline: shared("border", "light"),
  hairlineSoft: shared("border", "light"),
  hairlineStrong: shared("border-strong", "light"),
  primary: shared("accent", "light"),
  primaryActive: shared("control-pressed", "light"),
  primarySoft: "rgba(27, 27, 27, 0.08)",
  stageThinking: shared("palette-blue", "light"),
  stageReading: shared("palette-green", "light"),
  stageEditing: shared("palette-yellow", "light"),
  stageGrepping: shared("palette-purple", "light"),
  stageDone: shared("success-text", "light"),
  atmospherePrimary: "rgba(27, 27, 27, 0.03)",
  atmosphereSecondary: "rgba(27, 27, 27, 0.02)",
  /** Translucent glass keeps a quiet neutral read over the canvas. */
  glassFillThin: "rgba(255, 255, 255, 0.40)",
  glassFillRegular: "rgba(255, 255, 255, 0.52)",
  glassFillThick: "rgba(253, 253, 252, 0.64)",
  glassFillChrome: "rgba(250, 250, 249, 0.58)",
  glassStroke: shared("border", "light"),
  glassStrokeStrong: shared("border-strong", "light"),
  glassHighlight: "rgba(255, 255, 255, 0.65)",
  glassThumb: "rgba(255, 255, 255, 0.65)",
  textStrong: shared("text-strong", "light"),
  textPrimary: shared("text-primary", "light"),
  textSecondary: shared("text-secondary", "light"),
  textTertiary: lightMeta,
  send: shared("accent", "light"),
  sendLabel: shared("accent-foreground", "light"),
  userBubble: shared("control", "light"),
  userBubbleText: shared("text-primary", "light"),
  onBubbleMuted: shared("text-secondary", "light"),
  onBubbleFill: "rgba(20, 20, 20, 0.06)",
  onBubbleStroke: "rgba(20, 20, 20, 0.10)",
  assistantBubble: "rgba(255, 255, 255, 0.68)",
  control: shared("control", "light"),
  controlHover: shared("control-hover", "light"),
  controlPressed: shared("control-pressed", "light"),
  primaryForeground: shared("primary-foreground", "light"),
  shadow: "#000000",
  paletteBlue: shared("palette-blue", "light"),
  paletteOrange: shared("palette-orange", "light"),
  palettePurple: shared("palette-purple", "light"),
  paletteGreen: shared("palette-green", "light"),
  paletteTeal: shared("palette-teal", "light"),
  accent: shared("accent-text", "light"),
  accentForeground: shared("accent-foreground", "light"),
  accentMuted: shared("text-secondary", "light"),
  statusForeground: shared("accent-foreground", "light"),
  danger: shared("danger-text", "light"),
  success: shared("success-text", "light"),
  warning: shared("warning-text", "light"),
  merged: shared("palette-purple", "light"),
  attention: shared("palette-blue", "light"),
  backdrop: "rgba(0, 0, 0, 0.30)",
  background: shared("workspace", "light"),
  surface: "rgba(255, 255, 255, 0.52)",
  surfaceElevated: "rgba(253, 253, 252, 0.64)",
  border: shared("border", "light"),
  separator: shared("border-strong", "light"),
  surfaceSolid: shared("workspace", "light"),
  surfaceElevatedSolid: shared("floating", "light"),
  customDim: "rgba(255, 255, 255, 0.60)",
  customScrimTop: "rgba(255,255,255,0.74)",
  customScrimMid: "rgba(255,255,255,0.36)",
  customScrimBottom: "rgba(255,255,255,0.84)",
  canvasMid: shared("control", "light"),
  atmosphereGradientStart: "rgba(27,27,27,0.04)",
  atmosphereGradientEnd: "rgba(27,27,27,0.02)",
  atmosphereScrimStart: "rgba(255,255,255,0.30)",
  atmosphereScrimEnd: "rgba(255,255,255,0.44)",
};

/** Neutral Octant dark: the desktop's controls and inks on the system's own page. */
export const darkColors: ThemeColors = {
  // The phone's page is the system's dark: near black, with every control
  // raised from it. The desktop's panes are greys because they sit on one.
  canvas: "#0A0A0A",
  canvasSoft: "#0A0A0A",
  sidebar: shared("workspace", "dark"),
  selection: shared("selection", "dark"),
  instrumentWell: "#080808",
  proceedFill: shared("text-strong", "dark"),
  proceedLabel: shared("app-background", "dark"),
  ink: shared("text-primary", "dark"),
  body: shared("text-secondary", "dark"),
  bodyStrong: shared("text-strong", "dark"),
  muted: darkMeta,
  mutedSoft: shared("text-faint", "dark"),
  hairline: shared("border", "dark"),
  hairlineSoft: shared("border", "dark"),
  hairlineStrong: shared("border-strong", "dark"),
  primary: shared("accent", "dark"),
  primaryActive: shared("control-pressed", "dark"),
  primarySoft: "rgba(240, 240, 240, 0.10)",
  stageThinking: shared("palette-blue", "dark"),
  stageReading: shared("palette-green", "dark"),
  stageEditing: shared("palette-yellow", "dark"),
  stageGrepping: shared("palette-purple", "dark"),
  stageDone: shared("success-text", "dark"),
  atmospherePrimary: "rgba(240, 240, 240, 0.03)",
  atmosphereSecondary: "rgba(240, 240, 240, 0.02)",
  /** Neutral dark glass over the application ground. */
  glassFillThin: "rgba(40, 40, 44, 0.34)",
  glassFillRegular: "rgba(40, 40, 44, 0.44)",
  glassFillThick: "rgba(46, 46, 50, 0.56)",
  glassFillChrome: "rgba(46, 46, 50, 0.50)",
  glassStroke: shared("border", "dark"),
  glassStrokeStrong: shared("border-strong", "dark"),
  glassHighlight: "rgba(255, 255, 255, 0.07)",
  glassThumb: "rgba(255, 255, 255, 0.16)",
  textStrong: shared("text-strong", "dark"),
  textPrimary: shared("text-primary", "dark"),
  textSecondary: shared("text-secondary", "dark"),
  textTertiary: darkMeta,
  send: shared("accent", "dark"),
  sendLabel: shared("accent-foreground", "dark"),
  userBubble: shared("control", "dark"),
  userBubbleText: shared("text-primary", "dark"),
  onBubbleMuted: shared("text-secondary", "dark"),
  onBubbleFill: "rgba(245, 245, 247, 0.07)",
  onBubbleStroke: "rgba(245, 245, 247, 0.12)",
  assistantBubble: "rgba(27, 27, 30, 0.72)",
  control: shared("control", "dark"),
  controlHover: shared("control-hover", "dark"),
  controlPressed: shared("control-pressed", "dark"),
  primaryForeground: shared("primary-foreground", "dark"),
  shadow: "#000000",
  paletteBlue: shared("palette-blue", "dark"),
  paletteOrange: shared("palette-orange", "dark"),
  palettePurple: shared("palette-purple", "dark"),
  paletteGreen: shared("palette-green", "dark"),
  paletteTeal: shared("palette-teal", "dark"),
  accent: shared("accent-text", "dark"),
  accentForeground: shared("app-background", "dark"),
  accentMuted: shared("text-secondary", "dark"),
  statusForeground: shared("app-background", "dark"),
  danger: shared("danger-text", "dark"),
  success: shared("success-text", "dark"),
  warning: shared("warning-text", "dark"),
  merged: shared("palette-purple", "dark"),
  attention: shared("palette-blue", "dark"),
  backdrop: "rgba(0, 0, 0, 0.55)",
  background: shared("workspace", "dark"),
  surface: "rgba(40, 40, 44, 0.44)",
  surfaceElevated: "rgba(46, 46, 50, 0.56)",
  border: shared("border", "dark"),
  separator: shared("border-strong", "dark"),
  surfaceSolid: shared("floating", "dark"),
  surfaceElevatedSolid: shared("control", "dark"),
  customDim: "rgba(26, 26, 26, 0.64)",
  customScrimTop: "rgba(26,26,26,0.80)",
  customScrimMid: "rgba(26,26,26,0.42)",
  customScrimBottom: "rgba(26,26,26,0.88)",
  canvasMid: shared("floating", "dark"),
  atmosphereGradientStart: "rgba(240,240,240,0.04)",
  atmosphereGradientEnd: "rgba(240,240,240,0.02)",
  atmosphereScrimStart: "rgba(26,26,26,0.55)",
  atmosphereScrimEnd: "rgba(26,26,26,0.70)",
};

/** @deprecated Prefer useTheme().colors — static light fallback for tests. */
export const colors = lightColors;

function withMonoAccent(base: ThemeColors, scheme: ThemeScheme): ThemeColors {
  const mono = MONO_STYLE_TOKENS[scheme];
  const accent = mono.accent ?? base.primary;
  const accentForeground = mono["accent-foreground"] ?? base.accentForeground;
  const accentText = mono["accent-text"] ?? base.accent;
  const primaryForeground = mono["primary-foreground"] ?? base.primaryForeground;
  const warningText = mono["warning-text"] ?? base.warning;
  return {
    ...base,
    primary: accent,
    send: accent,
    sendLabel: accentForeground,
    accent: accentText,
    accentForeground,
    primaryForeground,
    warning: warningText,
  };
}

export function colorsForScheme(
  scheme: ThemeScheme,
  accentStyle: AccentStylePreference = "colour",
): ThemeColors {
  const base = scheme === "dark" ? darkColors : lightColors;
  return accentStyle === "mono" ? withMonoAccent(base, scheme) : base;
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

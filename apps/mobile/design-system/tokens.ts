import type { ThemeSettings } from "@octant/contracts/theme";
import { resolveEffectiveTokens, type ResolvedTheme } from "@octant/theme/fallback";
import {
  labelSurfaces,
  mixHex,
  readableAccent,
  readableText,
  workspaceSurfaces,
} from "@octant/theme/contrast";
import { withAlpha } from "./tone";
import { getDefaultToken, MONO_STYLE_TOKENS } from "@octant/theme/tokens";
import type { AccentStylePreference } from "./themeTypes";

/** The workspace and controls share desktop paints. Native bars own their material. */
export type ThemeScheme = "light" | "dark";

export type ThemeColors = {
  /** Workspace canvas (light) / app ground (dark). */
  canvas: string;
  canvasSoft: string;
  /** The stage and sidebars share one ground, separated by a hairline. */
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
  /** In-content links retain the selected colour style. */
  link: string;
  /** Strong ink for navigation, checkmarks and actions. */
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
  composer: string;
  decision: string;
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

// A role's raw token can differ from its final paint. Use the same opaque
// baseline as the desktop, including its contrast budget for selected rows.
function workspaceColors(scheme: ThemeScheme, resolved?: ResolvedTheme) {
  const paint = resolved?.surfaces ?? workspaceSurfaces({}, scheme);
  const token = (role: string) => resolved?.tokens[role] ?? shared(role, scheme);
  const strong = token("text-strong");
  const control = mixHex(paint.base, strong, 0.07);
  const grounds = [...labelSurfaces(paint), control];
  const secondary = readableText(token("text-secondary"), strong, grounds);
  const muted = readableText(token("text-muted"), secondary, grounds);
  const thin = withAlpha(paint.card, scheme === "light" ? 0.4 : 0.34);
  const regular = withAlpha(paint.popup, scheme === "light" ? 0.52 : 0.44);
  const thick = withAlpha(paint.composer, scheme === "light" ? 0.64 : 0.56);
  const pressed = mixHex(paint.base, strong, 0.15);
  return {
    canvas: paint.base,
    canvasSoft: paint.base,
    background: paint.base,
    sidebar: paint.base,
    selection: paint.selected,
    canvasMid: paint.card,
    decision: paint.decision,
    composer: paint.composer,
    surfaceSolid: paint.card,
    surfaceElevatedSolid: paint.popup,
    instrumentWell:
      scheme === "dark" ? mixHex(paint.base, "#000000", 0.34) : mixHex(paint.base, strong, 0.05),
    control,
    controlHover: mixHex(paint.base, strong, 0.11),
    controlPressed: pressed,
    primaryActive: pressed,
    userBubble: control,
    assistantBubble: withAlpha(paint.card, 0.7),
    glassFillThin: thin,
    glassFillRegular: regular,
    glassFillThick: thick,
    glassFillChrome: withAlpha(paint.popup, scheme === "light" ? 0.58 : 0.5),
    surface: regular,
    surfaceElevated: thick,
    muted,
    textTertiary: muted,
    textSecondary: secondary,
    body: secondary,
    danger: readableAccent(token("danger-text"), scheme, grounds),
    paletteGreen: readableAccent(token("palette-green"), scheme, grounds),
    paletteOrange: readableAccent(token("palette-orange"), scheme, grounds),
    link: readableAccent(token("accent-text"), scheme, grounds),
    accent: strong,
    accentForeground: paint.base,
    send: strong,
    sendLabel: paint.base,
    proceedFill: strong,
    proceedLabel: paint.base,
  };
}

export const lightColors: ThemeColors = {
  ...workspaceColors("light"),
  ink: shared("text-primary", "light"),
  bodyStrong: shared("text-strong", "light"),
  mutedSoft: shared("text-faint", "light"),
  hairline: shared("border", "light"),
  hairlineSoft: shared("border", "light"),
  hairlineStrong: shared("border-strong", "light"),
  primary: shared("accent", "light"),
  primarySoft: "rgba(27, 27, 27, 0.08)",
  stageThinking: shared("palette-blue", "light"),
  stageReading: shared("palette-green", "light"),
  stageEditing: shared("palette-yellow", "light"),
  stageGrepping: shared("palette-purple", "light"),
  stageDone: shared("success-text", "light"),
  atmospherePrimary: "rgba(27, 27, 27, 0.03)",
  atmosphereSecondary: "rgba(27, 27, 27, 0.02)",
  glassStroke: shared("border", "light"),
  glassStrokeStrong: shared("border-strong", "light"),
  glassHighlight: "rgba(255, 255, 255, 0.65)",
  glassThumb: "rgba(255, 255, 255, 0.65)",
  textStrong: shared("text-strong", "light"),
  textPrimary: shared("text-primary", "light"),
  userBubbleText: shared("text-primary", "light"),
  onBubbleMuted: shared("text-secondary", "light"),
  onBubbleFill: "rgba(20, 20, 20, 0.06)",
  onBubbleStroke: "rgba(20, 20, 20, 0.10)",
  primaryForeground: shared("primary-foreground", "light"),
  shadow: "#000000",
  paletteBlue: shared("palette-blue", "light"),
  palettePurple: shared("palette-purple", "light"),
  paletteTeal: shared("palette-teal", "light"),
  accentMuted: shared("text-secondary", "light"),
  statusForeground: shared("accent-foreground", "light"),
  success: shared("success-text", "light"),
  warning: shared("warning-text", "light"),
  merged: shared("palette-purple", "light"),
  attention: shared("palette-blue", "light"),
  backdrop: "rgba(0, 0, 0, 0.30)",
  border: shared("border", "light"),
  separator: shared("border-strong", "light"),
  customDim: "rgba(255, 255, 255, 0.60)",
  customScrimTop: "rgba(255,255,255,0.74)",
  customScrimMid: "rgba(255,255,255,0.36)",
  customScrimBottom: "rgba(255,255,255,0.84)",
  atmosphereGradientStart: "rgba(27,27,27,0.04)",
  atmosphereGradientEnd: "rgba(27,27,27,0.02)",
  atmosphereScrimStart: "rgba(255,255,255,0.30)",
  atmosphereScrimEnd: "rgba(255,255,255,0.44)",
};

export const darkColors: ThemeColors = {
  ...workspaceColors("dark"),
  ink: shared("text-primary", "dark"),
  bodyStrong: shared("text-strong", "dark"),
  mutedSoft: shared("text-faint", "dark"),
  hairline: shared("border", "dark"),
  hairlineSoft: shared("border", "dark"),
  hairlineStrong: shared("border-strong", "dark"),
  primary: shared("accent", "dark"),
  primarySoft: "rgba(240, 240, 240, 0.10)",
  stageThinking: shared("palette-blue", "dark"),
  stageReading: shared("palette-green", "dark"),
  stageEditing: shared("palette-yellow", "dark"),
  stageGrepping: shared("palette-purple", "dark"),
  stageDone: shared("success-text", "dark"),
  atmospherePrimary: "rgba(240, 240, 240, 0.03)",
  atmosphereSecondary: "rgba(240, 240, 240, 0.02)",
  glassStroke: shared("border", "dark"),
  glassStrokeStrong: shared("border-strong", "dark"),
  glassHighlight: "rgba(255, 255, 255, 0.07)",
  glassThumb: "rgba(255, 255, 255, 0.16)",
  textStrong: shared("text-strong", "dark"),
  textPrimary: shared("text-primary", "dark"),
  userBubbleText: shared("text-primary", "dark"),
  onBubbleMuted: shared("text-secondary", "dark"),
  onBubbleFill: "rgba(245, 245, 247, 0.07)",
  onBubbleStroke: "rgba(245, 245, 247, 0.12)",
  primaryForeground: shared("primary-foreground", "dark"),
  shadow: "#000000",
  paletteBlue: shared("palette-blue", "dark"),
  palettePurple: shared("palette-purple", "dark"),
  paletteTeal: shared("palette-teal", "dark"),
  accentMuted: shared("text-secondary", "dark"),
  statusForeground: shared("app-background", "dark"),
  success: shared("success-text", "dark"),
  warning: shared("warning-text", "dark"),
  merged: shared("palette-purple", "dark"),
  attention: shared("palette-blue", "dark"),
  backdrop: "rgba(0, 0, 0, 0.55)",
  border: shared("border", "dark"),
  separator: shared("border-strong", "dark"),
  customDim: "rgba(26, 26, 26, 0.64)",
  customScrimTop: "rgba(26,26,26,0.80)",
  customScrimMid: "rgba(26,26,26,0.42)",
  customScrimBottom: "rgba(26,26,26,0.88)",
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
  const accentText = mono["accent-text"] ?? base.accent;
  const primaryForeground = mono["primary-foreground"] ?? base.primaryForeground;
  const warningText = mono["warning-text"] ?? base.warning;
  return {
    ...base,
    primary: accent,
    link: accentText,
    attention: base.textSecondary,
    stageThinking: base.textSecondary,
    paletteBlue: base.textSecondary,
    primaryForeground,
    warning: warningText,
  };
}

export function colorsForScheme(
  scheme: ThemeScheme,
  accentStyle: AccentStylePreference = "colour",
  settings?: ThemeSettings,
): ThemeColors {
  const base = scheme === "dark" ? darkColors : lightColors;
  if (!settings) return accentStyle === "mono" ? withMonoAccent(base, scheme) : base;

  // Follow the computer's palette for the phone's current appearance. Mode,
  // wallpaper, type size and transparency remain native to this device.
  const resolved = resolveEffectiveTokens({ ...settings, mode: scheme }, scheme === "dark");
  const workspace = workspaceColors(scheme, resolved);
  const token = (role: string) => resolved.tokens[role] ?? shared(role, scheme);
  const mono = settings.style === "mono" || settings.increasedContrast;
  const primary = token("accent");
  const ink = readableText(token("text-primary"), workspace.send, [
    ...labelSurfaces(resolved.surfaces),
    workspace.control,
  ]);
  const border = token("border");
  const separator = token("border-strong");
  const tinted =
    !mono && (primary !== base.primary || token("accent-text") !== shared("accent-text", scheme));
  return {
    ...base,
    ...workspace,
    ink,
    textPrimary: ink,
    userBubbleText: ink,
    bodyStrong: workspace.send,
    textStrong: workspace.send,
    onBubbleMuted: workspace.textSecondary,
    mutedSoft: token("text-faint"),
    border,
    hairline: border,
    hairlineSoft: border,
    glassStroke: border,
    separator,
    hairlineStrong: separator,
    glassStrokeStrong: separator,
    primary,
    primaryForeground: token("primary-foreground"),
    accent: tinted ? workspace.link : workspace.send,
    accentMuted: workspace.textSecondary,
    attention: mono ? workspace.textSecondary : token("palette-blue"),
    stageThinking: mono ? workspace.textSecondary : token("palette-blue"),
    paletteBlue: mono ? workspace.textSecondary : token("palette-blue"),
    success: token("success-text"),
    warning: token("warning-text"),
  };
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

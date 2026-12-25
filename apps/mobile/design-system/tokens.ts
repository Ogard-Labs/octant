import {
  DEFAULT_THEME_SETTINGS,
  decodeThemeSettings,
  type ThemeSettings,
} from "@octant/contracts/theme";
import { resolveEffectiveTokens, type ResolvedTheme } from "@octant/theme/fallback";
import { contrastRatio } from "@octant/theme/color";
import { mixHex, readableAccent, readableText } from "@octant/theme/contrast";
import { THEME_PRESETS, type ThemePreset } from "@octant/theme";
import { withAlpha } from "./tone";
import { getDefaultToken, MONO_STYLE_TOKENS } from "@octant/theme/tokens";
import type { GroundPicture } from "./groundPrint";
import type {
  AccentStylePreference,
  MobileThemePresetId,
  SurfaceStylePreference,
} from "./themeTypes";

/** The workspace and controls share desktop paints. Native bars own their material. */
export type ThemeScheme = "light" | "dark";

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

/** Built-in dual-mode presets the phone offers locally in Appearance settings. */
export const MOBILE_THEME_PRESETS: ReadonlyArray<ThemePreset> = THEME_PRESETS.filter(
  (preset) => preset.supportedModes.includes("light") && preset.supportedModes.includes("dark"),
);

export function isMobileThemePresetId(value: unknown): value is MobileThemePresetId {
  return (
    typeof value === "string" && MOBILE_THEME_PRESETS.some((preset) => String(preset.id) === value)
  );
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
  /** Calibrated edge-to-edge reading veils over a full-screen background picture. */
  sidebarVeil: string;
  stageVeil: string;
  sidebarVeilDense: string;
  stageVeilDense: string;
};

export interface ThemeColorOptions {
  readonly presetId?: MobileThemePresetId | undefined;
  readonly increasedContrast?: boolean | undefined;
  readonly surfaceStyle?: SurfaceStylePreference | undefined;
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
  resolved?: ResolvedTheme,
  increasedContrast = false,
  surfaceStyle: SurfaceStylePreference = "glass",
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

  const grounds = [canvas, sidebar, card, elevated, decision, composer, control, selection];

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
    customDim: withAlpha(canvas, light ? 0.62 : 0.64),
    customScrimTop: withAlpha(canvas, light ? 0.8 : 0.82),
    customScrimMid: withAlpha(canvas, light ? 0.64 : 0.66),
    customScrimBottom: withAlpha(canvas, light ? 0.86 : 0.88),
    canvasMid: card,
    atmosphereGradientStart: withAlpha(strong, 0.04),
    atmosphereGradientEnd: withAlpha(strong, 0.02),
    atmosphereScrimStart: withAlpha(canvas, light ? 0.54 : 0.58),
    atmosphereScrimEnd: withAlpha(canvas, light ? 0.72 : 0.76),
    sidebarVeil: withAlpha(sidebar, light ? 0.82 : 0.78),
    stageVeil: withAlpha(canvas, light ? 0.76 : 0.72),
    sidebarVeilDense: withAlpha(sidebar, light ? 0.92 : 0.9),
    stageVeilDense: withAlpha(canvas, light ? 0.9 : 0.88),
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
  if (settings) {
    // Follow the computer's palette for the phone's current appearance. Mode,
    // wallpaper, type size and transparency remain native to this device.
    const effectiveSettings = increasedContrast
      ? { ...settings, mode: scheme, increasedContrast: true }
      : { ...settings, mode: scheme };
    const resolved = resolveEffectiveTokens(effectiveSettings, scheme === "dark");
    const effectiveAccent: AccentStylePreference =
      settings.style === "mono" || increasedContrast ? "mono" : "colour";
    return resolveMobileColors(scheme, effectiveAccent, resolved, increasedContrast, surfaceStyle);
  }

  const presetId = options?.presetId;
  if (presetId !== undefined && presetId !== "system") {
    const localSettings = decodeThemeSettings({
      ...DEFAULT_THEME_SETTINGS,
      mode: scheme,
      style: accentStyle === "mono" ? "mono" : "default",
      increasedContrast,
      lightPresetId: presetId,
      darkPresetId: presetId,
    });
    const resolved = resolveEffectiveTokens(localSettings, scheme === "dark");
    return resolveMobileColors(scheme, accentStyle, resolved, increasedContrast, surfaceStyle);
  }

  if (accentStyle === "colour" && !increasedContrast && surfaceStyle === "glass") {
    return scheme === "dark" ? darkColors : lightColors;
  }
  return resolveMobileColors(scheme, accentStyle, undefined, increasedContrast, surfaceStyle);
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

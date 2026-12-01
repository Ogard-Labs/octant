import { DEFAULT_THEME_SETTINGS, type ThemeTypography } from "@octant/contracts/theme";

export const DEFAULT_UI_TYPOGRAPHY: UiTypographyProjection = {
  fontFamily: DEFAULT_THEME_SETTINGS.typography.ui.family,
  fontSize: DEFAULT_THEME_SETTINGS.typography.ui.size,
  fontWeight: DEFAULT_THEME_SETTINGS.typography.ui.weight,
};

export const DEFAULT_EDITOR_TYPOGRAPHY: EditorTypographyProjection = {
  fontFamily: DEFAULT_THEME_SETTINGS.typography.editor.family,
  fontSize: DEFAULT_THEME_SETTINGS.typography.editor.size,
  fontWeight: DEFAULT_THEME_SETTINGS.typography.editor.weight,
  lineHeight: DEFAULT_THEME_SETTINGS.typography.editor.lineHeight,
  fontLigatures: DEFAULT_THEME_SETTINGS.typography.editor.ligatures,
};

export const DEFAULT_TERMINAL_TYPOGRAPHY: TerminalTypographyProjection = {
  fontFamily: DEFAULT_THEME_SETTINGS.typography.terminal.family,
  fontSize: DEFAULT_THEME_SETTINGS.typography.terminal.size,
  fontWeight: DEFAULT_THEME_SETTINGS.typography.terminal.weight,
  lineHeight: DEFAULT_THEME_SETTINGS.typography.terminal.lineHeight,
  fontLigatures: DEFAULT_THEME_SETTINGS.typography.terminal.ligatures,
};

export interface UiTypographyProjection {
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly fontWeight: number;
}

export interface EditorTypographyProjection extends UiTypographyProjection {
  readonly lineHeight: number;
  readonly fontLigatures: boolean;
}

export type TerminalTypographyProjection = EditorTypographyProjection;

export interface ResolvedTypographyProjection {
  readonly typography: ThemeTypography;
  readonly ui: UiTypographyProjection;
  readonly editor: EditorTypographyProjection;
  readonly terminal: TerminalTypographyProjection;
}

const LEGACY_DEFAULT_UI_FAMILY =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif";

/**
 * The platform face, as Settings › Text's System interface choice saves it. It is
 * deliberately not the legacy stack above: that string means "the default",
 * so a person who picked System would otherwise be given Geist.
 */
export const SYSTEM_UI_FAMILY =
  "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

/**
 * The interface family a saved setting means. Settings saved while the system
 * face was the default hold its stack verbatim; that string meant "the
 * default", so it keeps meaning the default instead of pinning those people to
 * whichever face was the default when they saved.
 */
export function savedUiFamily(family: string): string {
  // The old Geist entry was an explicit pick of Geist, so it keeps Geist now
  // that Geist is no longer the default.
  if (family === UNBUNDLED_GEIST_FAMILY) return GEIST_UI_FAMILY;
  return family === LEGACY_DEFAULT_UI_FAMILY || family === GEIST_DEFAULT_UI_FAMILY
    ? DEFAULT_UI_TYPOGRAPHY.fontFamily
    : family;
}
/**
 * What the font picker's old "Geist" entry saved. It named a family Octant does not
 * bundle (the bundled face is Geist Variable), so a person who picked Geist got
 * the system face instead; they asked for Geist, so they get the bundled one.
 */
const UNBUNDLED_GEIST_FAMILY = "Geist, system-ui, sans-serif";
/**
 * The interface stack saved while bundled Geist was the default. Like the
 * stack before it, it meant "the default", so it follows the default to the
 * platform face. The picker's Geist entry now saves `GEIST_UI_FAMILY`, so a
 * person who picks Geist from here on keeps it.
 */
const GEIST_DEFAULT_UI_FAMILY =
  "'Geist Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif";
export const GEIST_UI_FAMILY = "'Geist Variable', system-ui, sans-serif";
/**
 * The code and terminal stacks saved while they were the defaults. They named
 * a JetBrains face Octant never bundled, so they always fell back to SF Mono;
 * like the old interface stack, they mean "the default", now Geist Mono.
 */
const LEGACY_DEFAULT_EDITOR_FAMILY =
  "'JetBrains Mono Variable', 'JetBrains Mono', 'SF Mono', 'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace";
const LEGACY_DEFAULT_TERMINAL_FAMILY =
  "'JetBrains Mono Variable', 'JetBrains Mono', 'SF Mono', Menlo, 'Symbols Nerd Font Mono', monospace";

function savedCodeFamily(family: unknown, legacy: string, current: string): unknown {
  return family === legacy ? current : family;
}

const MIN_FONT_SIZE = 8;
const MAX_FONT_SIZE = 32;
const MIN_LINE_HEIGHT = 1;
const MAX_LINE_HEIGHT = 2.5;
const MIN_FONT_WEIGHT = 300;
const MAX_FONT_WEIGHT = 700;
const GENERIC_FONT_KEYWORDS = new Set([
  "cursive",
  "emoji",
  "fantasy",
  "fangsong",
  "math",
  "monospace",
  "serif",
  "sans-serif",
  "system-ui",
  "ui-monospace",
  "ui-rounded",
  "ui-sans-serif",
  "ui-serif",
]);

export function resolveTypographyProjection(
  input: ThemeTypography,
  availableFonts: ReadonlyArray<string>,
): ResolvedTypographyProjection {
  const source = asRecord(input);
  const sourceUi = asRecord(source.ui);
  const sourceEditor = asRecord(source.editor);
  const sourceTerminal = asRecord(source.terminal);
  const defaults = DEFAULT_THEME_SETTINGS.typography;

  const uiFamily = resolveFamily(
    typeof sourceUi.family === "string" ? savedUiFamily(sourceUi.family) : sourceUi.family,
    availableFonts,
    DEFAULT_UI_TYPOGRAPHY.fontFamily,
  );
  const editorFamily = resolveFamily(
    savedCodeFamily(
      sourceEditor.family,
      LEGACY_DEFAULT_EDITOR_FAMILY,
      DEFAULT_EDITOR_TYPOGRAPHY.fontFamily,
    ),
    availableFonts,
    DEFAULT_EDITOR_TYPOGRAPHY.fontFamily,
  );
  const terminalFamily = resolveFamily(
    savedCodeFamily(
      sourceTerminal.family,
      LEGACY_DEFAULT_TERMINAL_FAMILY,
      DEFAULT_TERMINAL_TYPOGRAPHY.fontFamily,
    ),
    availableFonts,
    DEFAULT_TERMINAL_TYPOGRAPHY.fontFamily,
  );
  const uiSize = boundedInteger(sourceUi.size, MIN_FONT_SIZE, MAX_FONT_SIZE, defaults.ui.size);
  const editorSize = boundedInteger(
    sourceEditor.size,
    MIN_FONT_SIZE,
    MAX_FONT_SIZE,
    defaults.editor.size,
  );
  const terminalSize = boundedInteger(
    sourceTerminal.size,
    MIN_FONT_SIZE,
    MAX_FONT_SIZE,
    defaults.terminal.size,
  );
  const uiWeight = boundedInteger(sourceUi.weight, MIN_FONT_WEIGHT, MAX_FONT_WEIGHT, 400);
  const editorWeight = boundedInteger(sourceEditor.weight, MIN_FONT_WEIGHT, MAX_FONT_WEIGHT, 400);
  const terminalWeight = boundedInteger(
    sourceTerminal.weight,
    MIN_FONT_WEIGHT,
    MAX_FONT_WEIGHT,
    400,
  );
  const editorLineHeight = boundedNumber(
    sourceEditor.lineHeight,
    MIN_LINE_HEIGHT,
    MAX_LINE_HEIGHT,
    defaults.editor.lineHeight,
  );
  const terminalLineHeight = boundedNumber(
    sourceTerminal.lineHeight,
    MIN_LINE_HEIGHT,
    MAX_LINE_HEIGHT,
    defaults.terminal.lineHeight,
  );
  const editorLigatures =
    typeof sourceEditor.ligatures === "boolean" ? sourceEditor.ligatures : true;
  const terminalLigatures =
    typeof sourceTerminal.ligatures === "boolean" ? sourceTerminal.ligatures : false;

  const typography = {
    ui: {
      family: uiFamily,
      size: uiSize,
      weight: uiWeight,
    },
    editor: {
      family: editorFamily,
      size: editorSize,
      weight: editorWeight,
      lineHeight: editorLineHeight,
      ligatures: editorLigatures,
    },
    terminal: {
      family: terminalFamily,
      size: terminalSize,
      weight: terminalWeight,
      lineHeight: terminalLineHeight,
      ligatures: terminalLigatures,
    },
  } as ThemeTypography;

  return {
    typography,
    ui: { fontFamily: uiFamily, fontSize: uiSize, fontWeight: uiWeight },
    editor: {
      fontFamily: editorFamily,
      fontSize: editorSize,
      fontWeight: editorWeight,
      lineHeight: editorLineHeight,
      fontLigatures: editorLigatures,
    },
    terminal: {
      fontFamily: terminalFamily,
      fontSize: terminalSize,
      fontWeight: terminalWeight,
      lineHeight: terminalLineHeight,
      fontLigatures: terminalLigatures,
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function boundedNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
    ? value
    : fallback;
}

function boundedInteger(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
    ? value
    : fallback;
}

function resolveFamily(
  value: unknown,
  availableFonts: ReadonlyArray<string>,
  fallback: string,
): string {
  if (typeof value !== "string" || !isSafeFamily(value)) return fallback;
  const available = new Set(
    availableFonts
      .filter((font): font is string => typeof font === "string")
      .map((font) => normalizeFamilyToken(font)),
  );
  const tokens = value
    .split(",")
    .map((token) => normalizeFamilyToken(token))
    .filter((token) => token.length > 0);
  return tokens.some((token) => GENERIC_FONT_KEYWORDS.has(token) || available.has(token))
    ? value
    : fallback;
}

function isSafeFamily(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    value.trim().length > 0 &&
    value.length <= 128 &&
    !/[;\\<>{}\n\r\t]/.test(value) &&
    !value.includes("/*") &&
    !value.includes("*/") &&
    !lower.includes("url(") &&
    !lower.includes("@import") &&
    !lower.includes("http:") &&
    !lower.includes("https:") &&
    !lower.includes("://")
  );
}

function normalizeFamilyToken(value: string): string {
  return value
    .trim()
    .replace(/^['"]|['"]$/g, "")
    .toLowerCase();
}

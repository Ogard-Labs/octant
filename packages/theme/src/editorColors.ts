import { mixHex, paintedRoles, readableAccent, readableText, workspaceSurfaces } from "./contrast";
import type { ResolvedTheme } from "./fallback";
import { DEFAULT_DARK_TOKENS, getDefaultToken } from "./tokens";

/**
 * The colors a code editor draws with, taken from the resolved theme so the
 * editor body reads as part of the workspace it sits in. The editor body was
 * a fixed dark theme that stayed dark inside the light app (observed in
 * rendered QA).
 */
export interface EditorColorProjection {
  readonly mode: "light" | "dark";
  readonly background: string;
  readonly foreground: string;
  readonly mutedForeground: string;
  readonly selection: string;
  /** The line the caret stands on: a fill over the whole line, with no edge. */
  readonly lineHighlight: string;
  readonly lineHighlightEdge: string;
  readonly widgetBackground: string;
  readonly widgetBorder: string;
  readonly indentGuide: string;
  readonly activeIndentGuide: string;
  readonly focusBorder: string;
  readonly error: string;
  readonly inserted: string;
  readonly removed: string;
  /** Code's four hues: the language's words, its text, what is named, and plain values. */
  readonly codeKeyword: string;
  readonly codeString: string;
  readonly codeName: string;
  readonly codeValue: string;
  readonly codeComment: string;
  /**
   * The editor draws its scrollbar as elements of its own, out of reach of
   * the stylesheet's one scrollbar rule, so the thumb's colour travels here:
   * the role that rule names, and the one it names for a thumb under the
   * pointer.
   */
  readonly scrollbarThumb: string;
  readonly scrollbarThumbHover: string;
}

/**
 * The ink the renderer stylesheet swaps in under increased contrast, whatever
 * the theme's own text roles say; its `--octant-text-*-high-contrast` values
 * mirror these. The editor and the terminal draw it; without it the editor
 * was the one surface that ignored the setting.
 */
export const INCREASED_CONTRAST_TEXT: Readonly<
  Record<"light" | "dark", Pick<EditorColorProjection, "foreground" | "mutedForeground">>
> = {
  light: { foreground: "#0e0f11", mutedForeground: "#565656" },
  dark: { foreground: "#ffffff", mutedForeground: "#c2c2c7" },
};

/**
 * How a search hit is marked: a marker pen's yellow, and a deeper one for the
 * hit the find stands on. On a dark page the first is a wash the words are read
 * through, and the words on the second take the page's own dark. The
 * stylesheet's `--oct-hit` and `--oct-hit-current` are the same pair; the
 * editor and the terminal draw their own marks and take them from here.
 */
export const SEARCH_HIT = { match: "#ffe08a", current: "#ffbf47" } as const;

/**
 * Quiet enough that a page of code stays a page of text. The palette roles
 * are not used: they are checked for interface contrast, too low for text.
 */
const CODE_HUES = {
  light: {
    codeKeyword: "#6b4c9c",
    codeString: "#276c3f",
    codeName: "#2a648e",
    codeValue: "#805805",
  },
  dark: {
    codeKeyword: "#b9a8dc",
    codeString: "#a6cfa3",
    codeName: "#93bddb",
    codeValue: "#dccba6",
  },
} as const;

/** How much of a changed line's own colour its fill takes: code is read on it. */
export const CHANGED_LINE_FILL = 0.2;

export function resolveEditorColorProjection(
  resolved: Pick<ResolvedTheme, "mode" | "tokens"> & Partial<Pick<ResolvedTheme, "painted">>,
  options: {
    readonly increasedContrast?: boolean;
    /** What the tools stand on where that is not the sidebar's own tone (sidePanels.ts). */
    readonly beside?: string;
  } = {},
): EditorColorProjection {
  // The editor stands on the page, so it takes the colours the page is painted in.
  const colors = resolved.painted ?? resolved.tokens;
  const role = (id: string): string => colors[id] ?? getDefaultToken(id, resolved.mode);
  const ink =
    options.increasedContrast === true
      ? INCREASED_CONTRAST_TEXT[resolved.mode]
      : { foreground: role("text-primary"), mutedForeground: role("text-muted") };
  const page = role("workspace");
  // Code is read in a reply on the page and in a tool on the sidebar's tone,
  // and there on the caret's line and on a changed one too.
  const tools = options.beside === undefined ? [] : [options.beside];
  const grounds = [page, role("sidebar"), ...tools].flatMap((ground) => [
    ground,
    mixHex(ground, role("control"), 0.5),
    mixHex(ground, role("addition-text"), CHANGED_LINE_FILL),
    mixHex(ground, role("deletion-text"), CHANGED_LINE_FILL),
  ]);
  const hues = CODE_HUES[resolved.mode];
  const hue = (name: keyof typeof hues): string =>
    readableAccent(
      options.increasedContrast === true ? mixHex(hues[name], ink.foreground, 0.35) : hues[name],
      resolved.mode,
      grounds,
    );
  return {
    mode: resolved.mode,
    background: page,
    ...ink,
    codeKeyword: hue("codeKeyword"),
    codeString: hue("codeString"),
    codeName: hue("codeName"),
    codeValue: hue("codeValue"),
    codeComment: readableText(ink.mutedForeground, ink.foreground, grounds),
    selection: role("selection"),
    lineHighlight: `${role("control")}80`,
    lineHighlightEdge: `${role("control")}00`,
    widgetBackground: role("floating"),
    widgetBorder: role("border"),
    indentGuide: role("border"),
    activeIndentGuide: role("border-strong"),
    focusBorder: role("focus-ring"),
    error: role("danger-text"),
    inserted: role("addition-text"),
    removed: role("deletion-text"),
    scrollbarThumb: role("border-strong"),
    scrollbarThumbHover: role("divider-strong"),
  };
}

/** The default dark roles as the window paints them, for the first frame. */
export const DEFAULT_DARK_PAINT = paintedRoles(
  DEFAULT_DARK_TOKENS,
  workspaceSurfaces(DEFAULT_DARK_TOKENS, "dark"),
  "dark",
);

/** What the renderer stylesheet paints before any theme is applied: dark. */
export const DEFAULT_EDITOR_COLORS: EditorColorProjection = resolveEditorColorProjection({
  mode: "dark",
  tokens: DEFAULT_DARK_TOKENS,
  painted: DEFAULT_DARK_PAINT,
});

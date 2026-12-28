import type { Terminal } from "@xterm/xterm";
import { dimTerminalInk, type TerminalColorProjection } from "@octant/theme/terminal-colors";

/**
 * The engine draws dim text at half its ink's opacity and has no option for
 * it: on a white page even black ink then stops at 4:1, and the page's own ink
 * read 2.96:1. Both of its renderers are told the readable step here. The GPU
 * one asks a cache for a dim cell's ink before it fades one, so the cache
 * answers with the ink; the DOM one paints from a stylesheet, which gets rules
 * that outrank the engine's. Where an ink is too weak for its ground, the DOM
 * one writes a stronger one on the cell instead, at half the contrast text
 * needs. It hands that one to the same cache first, which makes it readable.
 * Where the engine no longer has that cache, dim text falls back to the
 * engine's own.
 */
export function followReadableDimText(terminal: Terminal): {
  readonly set: (palette: TerminalColorProjection["palette"]) => void;
} {
  const colors = (terminal as Terminal & { readonly _core?: EngineCore })._core?._themeService
    ?.colors;
  if (colors?.halfContrastCache !== undefined) {
    colors.halfContrastCache.getColor = (bg, fg) => dimCellInk(colors, bg, fg);
    colors.halfContrastCache.setColor = (bg, fg, lifted) => {
      if (lifted !== null) lifted.css = dimTerminalInk(hexOf(fg >>> 8), hexOf(bg >>> 8));
    };
  }
  const style = document.createElement("style");
  terminal.element?.append(style);
  return {
    set: (palette) => {
      // The theme names sixteen colours. The rest of the 256 are the engine's.
      const others = colors?.ansi.slice(16).map(({ rgba }) => hexOf(rgba >>> 8)) ?? [];
      style.textContent = dimRules(palette, others);
    },
  };
}

interface EngineColor {
  readonly css: string;
  /** Red, green, blue and alpha, a byte each. */
  readonly rgba: number;
}

interface EngineColors {
  readonly foreground: EngineColor;
  readonly background: EngineColor;
  readonly ansi: ReadonlyArray<EngineColor>;
  readonly halfContrastCache?: {
    getColor: (bg: number, fg: number) => EngineColor | null | undefined;
    setColor: (bg: number, fg: number, value: { css: string } | null) => void;
  };
}

interface EngineCore {
  readonly _themeService?: { readonly colors?: EngineColors };
}

// How the engine packs a cell's colour: its kind in two bits over the value.
const COLOR_KIND = 0x3000000;
const PALETTE_KINDS: ReadonlyArray<number> = [0x1000000, 0x2000000];
const RGB_KIND = 0x3000000;
const INVERSE = 0x4000000;

/** The dim ink for a cell, from the packed colours the GPU renderer asks with. */
function dimCellInk(colors: EngineColors, bg: number, fg: number): EngineColor {
  const own = (packed: number, fallback: EngineColor): string => {
    const kind = packed & COLOR_KIND;
    if (kind === RGB_KIND) return hexOf(packed & 0xffffff);
    const color = PALETTE_KINDS.includes(kind) ? colors.ansi[packed & 0xff] : undefined;
    return hexOf((color ?? fallback).rgba >>> 8);
  };
  const ink = own(fg, colors.foreground);
  const ground = own(bg, colors.background);
  const css = (fg & INVERSE) === 0 ? dimTerminalInk(ink, ground) : dimTerminalInk(ground, ink);
  return { css, rgba: ((Number.parseInt(css.slice(1), 16) << 8) | 0xff) >>> 0 };
}

function hexOf(rgb: number): string {
  return `#${rgb.toString(16).padStart(6, "0")}`;
}

/**
 * The engine's own rules for dim text name fewer classes, so these win wherever
 * they stand. Text with a colour of its own keeps it, read against the page.
 * Text without one, and text in reverse video, which has the page's colour
 * (`xterm-fg-257`), is read against the colour it stands on.
 */
function dimRules(
  palette: TerminalColorProjection["palette"],
  others: ReadonlyArray<string>,
): string {
  const page = palette.background;
  const rule = (cell: string, ink: string, ground: string) =>
    `.xterm .xterm-screen .xterm-rows .xterm-dim${cell} { color: ${dimTerminalInk(ink, ground)}; }`;
  const plain = ':not([class*="xterm-fg-"])';
  return [
    rule(plain, palette.foreground, page),
    ...[
      palette.black,
      palette.red,
      palette.green,
      palette.yellow,
      palette.blue,
      palette.magenta,
      palette.cyan,
      palette.white,
      palette.brightBlack,
      palette.brightRed,
      palette.brightGreen,
      palette.brightYellow,
      palette.brightBlue,
      palette.brightMagenta,
      palette.brightCyan,
      palette.brightWhite,
      ...others,
    ].flatMap((color, index) => [
      rule(`.xterm-fg-${String(index)}`, color, page),
      rule(`.xterm-bg-${String(index)}:is(${plain}, .xterm-fg-257)`, page, color),
    ]),
  ].join("\n");
}

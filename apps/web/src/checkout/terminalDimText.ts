import type { Terminal } from "@xterm/xterm";
import { dimTerminalInk } from "@octant/theme/terminal-colors";

/** How many terminals have opened here; each takes its number as its name. */
let opened = 0;

/**
 * The engine draws dim text at half its ink's opacity and has no option for
 * it: on a white page even black ink then stops at 4:1, and the page's own ink
 * read 2.96:1. Both of its renderers are told the readable step here. The GPU
 * one asks a cache for a dim cell's ink before it fades one, so the cache
 * answers with the ink; the DOM one paints from a stylesheet, which gets rules
 * that outrank the engine's. Where an ink is too weak for its ground, the DOM
 * one writes a stronger one on the cell instead, at half the contrast text
 * needs. It hands that one to the same cache first, which makes it readable.
 * Both take the colours this terminal has now: a program can set its own, and
 * the terminal beside it keeps the ones it has. Where the engine no longer has
 * these, dim text falls back to the engine's own.
 */
export function followReadableDimText(terminal: Terminal): void {
  const theme = (terminal as Terminal & { readonly _core?: EngineCore })._core?._themeService;
  const colors = theme?.colors;
  if (colors === undefined) return;
  // Terminals in the same colours share one atlas of drawn letters, and it goes
  // on asking the cache of the terminal it was made for. So a cache answers with
  // the colours of its own time, and new colours come with a new one.
  const engineCache = colors.halfContrastCache;
  const answerDimCells = () => {
    if (engineCache === undefined) return;
    const now = { ...colors, ansi: [...colors.ansi] };
    const cache: DimInkCache = Object.create(engineCache);
    cache.getColor = (bg, fg) => dimCellInk(now, bg, fg);
    cache.setColor = (bg, fg, lifted) => {
      if (lifted !== null) lifted.css = dimTerminalInk(hexOf(fg >>> 8), hexOf(bg >>> 8));
    };
    colors.halfContrastCache = cache;
  };
  answerDimCells();
  // A rule counts on the whole page wherever its stylesheet stands, so the
  // rules name the terminal they are for.
  opened += 1;
  const name = String(opened);
  const style = document.createElement("style");
  if (terminal.element !== undefined) {
    terminal.element.dataset.dimText = name;
    terminal.element.append(style);
  }
  style.textContent = dimRules(colors, name);
  // A shell theme sets its colours one by one, so the rules wait for the last.
  // The cache cannot: the GPU renderer hears of each change next, and takes it.
  let waiting = false;
  theme?.onChangeColors?.(() => {
    answerDimCells();
    if (waiting) return;
    waiting = true;
    queueMicrotask(() => {
      waiting = false;
      style.textContent = dimRules(colors, name);
    });
  });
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
  halfContrastCache?: DimInkCache;
}

interface DimInkCache {
  getColor: (bg: number, fg: number) => EngineColor | null | undefined;
  setColor: (bg: number, fg: number, value: { css: string } | null) => void;
}

interface EngineCore {
  readonly _themeService?: {
    /** The one set, changed in place by a theme and by a program. */
    readonly colors?: EngineColors;
    readonly onChangeColors?: (listener: () => void) => unknown;
  };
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
 * they stand. An ink is read against its ground wherever the terminal's own two
 * colours are one of them: on the page, under text without a colour, and in
 * reverse video, which swaps the two (`257` is the one swapped in). A colour on
 * another keeps its full strength, as any ink does on a true colour, which has
 * no class: those pairs are too many for a rule each, and the engine has
 * already written a stronger ink where one would hardly show.
 */
function dimRules(colors: EngineColors, terminal: string): string {
  const page = hexOf(colors.background.rgba >>> 8);
  const ink = hexOf(colors.foreground.rgba >>> 8);
  const palette = colors.ansi.map(({ rgba }) => hexOf(rgba >>> 8));
  const rule = (cell: string, color: string) =>
    `[data-dim-text="${terminal}"] .xterm-screen .xterm-rows .xterm-dim${cell} { color: ${color}; }`;
  const plain = ':not([class*="xterm-fg-"])';
  const reversed = ".xterm-fg-257";
  // Selected text stands on the selection instead, a step from the page.
  const trueColor = '[style*="background-color"]:not(.xterm-decoration-top)';
  const another = `:is([class*="xterm-bg-"]:not(.xterm-bg-257), ${trueColor})`;
  return [
    rule(plain, dimTerminalInk(ink, page)),
    rule(`${plain}${trueColor}`, ink),
    rule(`${reversed}${trueColor}`, page),
    rule(`${reversed}.xterm-bg-257`, dimTerminalInk(page, ink)),
    ...palette.flatMap((color, index) => [
      rule(`.xterm-fg-${String(index)}`, dimTerminalInk(color, page)),
      rule(`.xterm-fg-${String(index)}${another}`, color),
      rule(`.xterm-fg-${String(index)}.xterm-bg-257`, dimTerminalInk(color, ink)),
      rule(`.xterm-bg-${String(index)}:is(${plain}, ${reversed})`, dimTerminalInk(page, color)),
    ]),
  ].join("\n");
}

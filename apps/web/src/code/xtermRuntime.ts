import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon, type ISearchOptions } from "@xterm/addon-search";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import {
  DEFAULT_TERMINAL_COLORS,
  type TerminalColorProjection,
} from "@octant/theme/terminal-colors";
import type { XtermAdapterRuntime, XtermAdapterSession } from "./XtermTerminalAdapter";
import { DEFAULT_TERMINAL_SCROLLBACK_LINES } from "./terminalPreferences";
import {
  DEFAULT_TERMINAL_TYPOGRAPHY,
  type TerminalTypographyProjection,
} from "@octant/theme/typography";

export const mount: XtermAdapterRuntime["mount"] = (element, options) => {
  let interactive = options.interactive;
  let output: string | null = options.output;
  const typography = options.typography ?? DEFAULT_TERMINAL_TYPOGRAPHY;
  let colors = options.colors ?? DEFAULT_TERMINAL_COLORS;
  const terminal = new Terminal({
    convertEol: true,
    cursorBlink: true,
    disableStdin: !interactive,
    fontFamily: withPromptIconFonts(typography.fontFamily),
    fontSize: typography.fontSize,
    fontWeight: typography.fontWeight,
    lineHeight: typography.lineHeight,
    minimumContrastRatio: colors.minimumContrastRatio,
    scrollback: options.scrollback ?? DEFAULT_TERMINAL_SCROLLBACK_LINES,
    theme: terminalTheme(element, colors),
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  const search = new SearchAddon();
  terminal.loadAddon(search);
  const findResults = search.onDidChangeResults(({ resultIndex, resultCount }) =>
    options.onFindResults?.({ index: resultIndex, count: resultCount }),
  );
  terminal.open(element);
  // The engine would otherwise turn a claimed key into bytes for the shell;
  // returning false from its handler is how it is told to send nothing.
  terminal.attachCustomKeyEventHandler((event) => options.interceptKey?.(event) !== true);
  if (options.describedBy !== undefined) {
    terminal.textarea?.setAttribute("aria-describedby", options.describedBy);
  }
  const gpu = claimGpuWhileVisible(element, terminal);
  applyTerminalTypography(terminal, element, typography);
  terminal.write(options.output);
  const data = terminal.onData((value) => {
    if (interactive) options.onData(value);
  });
  const resize = terminal.onResize(({ cols, rows }) => options.onResize(cols, rows));
  let fitFrame: number | undefined;
  let disposed = false;
  const fitNow = () => {
    fitFrame = undefined;
    if (disposed) return;
    if (element.clientWidth <= 0 || element.clientHeight <= 0) return;
    fit.fit();
  };
  const scheduleFit = () => {
    if (disposed || fitFrame !== undefined) return;
    if (typeof requestAnimationFrame === "function") {
      fitFrame = requestAnimationFrame(fitNow);
    } else {
      fitNow();
    }
  };
  const observer =
    typeof ResizeObserver === "undefined"
      ? undefined
      : new ResizeObserver(() => {
          scheduleFit();
        });
  observer?.observe(element);
  if (element.clientWidth > 0 && element.clientHeight > 0) fit.fit();
  const plateWatch = followPlate(element, () => {
    terminal.options.theme = terminalTheme(element, colors);
  });

  return {
    appendOutput: (chunk) => {
      if (chunk === "") return;
      // Direct appends do not retain a transcript copy in memory, so any
      // subsequent legacy setOutput call must reset instead of slicing stale text.
      output = null;
      terminal.write(chunk);
    },
    clear: () => {
      // Clear scrollback and viewport without calling reset(), so active PTY
      // modes (alternate screen, bracketed paste, application cursor) stay intact.
      output = null;
      terminal.clear();
    },
    dispose: () => {
      disposed = true;
      if (fitFrame !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(fitFrame);
      }
      observer?.disconnect();
      plateWatch.disconnect();
      data.dispose();
      resize.dispose();
      findResults.dispose();
      gpu.dispose();
      terminal.dispose();
    },
    endFind: () => {
      search.clearDecorations();
      terminal.clearSelection();
    },
    find: (query, direction) => {
      if (query === "") {
        search.clearDecorations();
        options.onFindResults?.({ index: -1, count: 0 });
        return;
      }
      const searchOptions = findOptions(colors, direction === "same");
      if (direction === "previous") search.findPrevious(query, searchOptions);
      else search.findNext(query, searchOptions);
    },
    focus: () => terminal.focus(),
    paste: (text) => {
      if (!interactive || text === "") return;
      terminal.paste(text);
    },
    readSelection: () => terminal.getSelection(),
    replaceOutput: (nextOutput) => {
      output = nextOutput;
      terminal.reset();
      if (nextOutput !== "") terminal.write(nextOutput);
    },
    setScrollback: (lines) => {
      terminal.options.scrollback = lines;
    },
    setInteractive: (next) => {
      interactive = next;
      terminal.options.disableStdin = !next;
    },
    setOutput: (nextOutput) => {
      if (nextOutput === output) return;
      if (output !== null && nextOutput.startsWith(output)) {
        terminal.write(nextOutput.slice(output.length));
      } else {
        terminal.reset();
        terminal.write(nextOutput);
      }
      output = nextOutput;
    },
    setTypography: (next) => {
      applyTerminalTypography(terminal, element, next);
      scheduleFit();
    },
    // Assigning a new theme makes the engine repaint every cell in place, so
    // the scrollback keeps its text and takes the new colours.
    setColors: (next) => {
      colors = next;
      terminal.options.minimumContrastRatio = next.minimumContrastRatio;
      terminal.options.theme = terminalTheme(element, next);
    },
  } satisfies XtermAdapterSession;
};

/**
 * Browsers cap live WebGL contexts per page (Chromium drops the oldest past
 * roughly sixteen), and every open terminal tab held one even while hidden.
 * Only visible terminals hold a GPU renderer, at most this many at a time;
 * the rest paint with the DOM renderer. Disposing the addon keeps the
 * Terminal's buffer, so a terminal returning to view repaints its scrollback.
 */
const MAX_GPU_TERMINALS = 4;

interface GpuClaim {
  visible: boolean;
  /** Set once the GPU refused or lost a context; the terminal stays on DOM. */
  refused: boolean;
  renderer: { readonly dispose: () => void } | undefined;
  readonly terminal: Terminal;
}

const gpuClaims = new Set<GpuClaim>();

function gpuRenderersInUse(): number {
  let count = 0;
  for (const claim of gpuClaims) if (claim.renderer !== undefined) count += 1;
  return count;
}

function grantWaitingGpuClaims(): void {
  for (const claim of gpuClaims) {
    if (gpuRenderersInUse() >= MAX_GPU_TERMINALS) return;
    if (claim.visible && !claim.refused && claim.renderer === undefined) {
      claim.renderer = attachGpuRenderer(claim.terminal, () => {
        claim.renderer = undefined;
        claim.refused = true;
        grantWaitingGpuClaims();
      });
      if (claim.renderer === undefined) claim.refused = true;
    }
  }
}

function claimGpuWhileVisible(
  element: HTMLElement,
  terminal: Terminal,
): { readonly dispose: () => void } {
  // Without an observer (tests, older engines) a terminal counts as visible.
  const claim: GpuClaim = {
    visible: typeof IntersectionObserver === "undefined",
    refused: false,
    renderer: undefined,
    terminal,
  };
  gpuClaims.add(claim);
  const release = () => {
    const renderer = claim.renderer;
    claim.renderer = undefined;
    renderer?.dispose();
  };
  const observer =
    typeof IntersectionObserver === "undefined"
      ? undefined
      : new IntersectionObserver((entries) => {
          const entry = entries.at(-1);
          if (entry === undefined) return;
          claim.visible = entry.isIntersecting;
          if (!claim.visible && claim.renderer !== undefined) release();
          grantWaitingGpuClaims();
        });
  observer?.observe(element);
  grantWaitingGpuClaims();
  return {
    dispose: () => {
      observer?.disconnect();
      gpuClaims.delete(claim);
      release();
      grantWaitingGpuClaims();
    },
  };
}

/**
 * Moves painting onto the GPU, and gives up quietly when it cannot.
 *
 * The stock renderer draws every cell as DOM, which is what made a busy build
 * log crawl. WebGL is the engine's own answer to that, but it fails for
 * reasons the app does not control — a machine with no GPU context to give, a
 * context lost while the tab sat in the background, a headless test document.
 * Every one of those falls back to the DOM renderer, which is the behaviour
 * this terminal already had, so the worst case is no slower than before.
 */
function attachGpuRenderer(
  terminal: Terminal,
  onLost: () => void,
): { readonly dispose: () => void } | undefined {
  try {
    const webgl = new WebglAddon();
    // A lost context is not recoverable in place: dispose the addon and let
    // xterm fall back, rather than leaving a terminal painting nothing.
    webgl.onContextLoss(() => {
      console.warn("Octant terminal lost its WebGL context; painting with the DOM renderer.");
      onLost();
      webgl.dispose();
    });
    terminal.loadAddon(webgl);
    return webgl;
  } catch (error) {
    // Logged once per mount so a slow terminal can be traced to the fallback.
    console.warn(
      "Octant terminal could not start the WebGL renderer; using the DOM renderer.",
      error,
    );
    return undefined;
  }
}

/**
 * The terminal wears the theme's projection instead of xterm's stock palette,
 * which left every terminal navy-on-black inside a warm-graphite workspace.
 * The plate under the cells depends on where the terminal sits, so it is
 * worked out here each time the colours arrive.
 */
function terminalTheme(element: HTMLElement, colors: TerminalColorProjection): ITheme {
  const plate = glassPlate(element, colors.palette.background, colors.palette.foreground);
  return {
    ...colors.palette,
    background: plate,
    cursorAccent: plate,
    // The engine draws its own scrollbar, out of reach of the one scrollbar
    // rule in styles.css. Its stock thumb is the text colour at a fifth; a
    // pane's is the role that rule names.
    //
    // The thumb's width and round ends are cut in styles/code.css, for want
    // of an option. The engine's one way to narrow the lane is the width of
    // its overview ruler, and asking for that ruler makes the engine open a
    // second canvas and refuse to open the terminal at all where that canvas
    // has no 2D context (observed in the keyboard tests, which run the real
    // engine). The lane keeps the engine's own width.
    scrollbarSliderBackground: colors.scrollbarThumb,
    scrollbarSliderHoverBackground: colors.scrollbarThumbHover,
    scrollbarSliderActiveBackground: colors.scrollbarThumbHover,
  };
}

function applyTerminalTypography(
  terminal: Terminal,
  element: HTMLElement,
  typography: TerminalTypographyProjection,
): void {
  terminal.options.fontFamily = withPromptIconFonts(typography.fontFamily);
  terminal.options.fontSize = typography.fontSize;
  terminal.options.fontWeight = typography.fontWeight;
  terminal.options.lineHeight = typography.lineHeight;
  element.style.fontVariantLigatures = typography.fontLigatures ? "common-ligatures" : "none";
}

/**
 * Shell prompts (Powerline, Starship, oh-my-posh) draw their separators and
 * icons from Nerd Font code points. The stack named only the symbols-only
 * Nerd Font, which few people install, so a prompt drew empty boxes even on a
 * Mac that had a full Nerd Font such as Hack's. The common Nerd Font families
 * join the stack just before its generic family, after every face the person
 * chose, so they only ever supply the glyphs those faces lack.
 */
const PROMPT_ICON_FONTS = [
  "Symbols Nerd Font Mono",
  "Symbols Nerd Font",
  "Hack Nerd Font Mono",
  "JetBrainsMono Nerd Font Mono",
  "MesloLGS Nerd Font Mono",
  "MesloLGS NF",
  "FiraCode Nerd Font Mono",
] as const;

export function withPromptIconFonts(family: string): string {
  const named = family.toLowerCase();
  const missing = PROMPT_ICON_FONTS.filter((font) => !named.includes(font.toLowerCase())).map(
    (font) => `'${font}'`,
  );
  if (missing.length === 0) return family;
  const generic = /,\s*(monospace|ui-monospace)\s*$/i.exec(family);
  return generic === null
    ? `${family}, ${missing.join(", ")}`
    : `${family.slice(0, generic.index)}, ${missing.join(", ")}${generic[0]}`;
}

/**
 * How a find marks its matches: every match on a wash of the theme's yellow
 * over the plate, the current one stronger. The engine takes only #RRGGBB
 * here, so a theme whose colours are not plain hex keeps the engine's own
 * selection for the current match and marks no others.
 */
function findOptions(colors: TerminalColorProjection, incremental: boolean): ISearchOptions {
  const match = mixHex(colors.palette.background, colors.palette.yellow, 0.3);
  const active = mixHex(colors.palette.background, colors.palette.yellow, 0.6);
  return {
    incremental,
    ...(match === undefined || active === undefined
      ? {}
      : {
          decorations: {
            matchBackground: match,
            matchOverviewRuler: match,
            activeMatchBackground: active,
            activeMatchColorOverviewRuler: active,
          },
        }),
  };
}

/**
 * Under Glass the terminal is a grey plate rather than the page colour: on an
 * OLED preset that colour is black, and the terminal stood as a black slab in
 * the frosted dock. The plate is the page colour with 12% of the ink, the same
 * mix the stylesheet paints around the cells. The terminal stays opaque so the
 * ground's letters never run behind its text.
 */
function glassPlate(element: HTMLElement, ground: string, ink: string): string {
  if (!glassUnder(element)) return ground;
  return mixHex(ground, ink, 0.12) ?? ground;
}

/**
 * Repaints when anything the plate is worked out from changes after mount.
 *
 * The sidebar material reaches the shell from the host after the terminal has
 * opened: the shell starts opaque and turns Glass once the host answers, and
 * the person can switch either way at any time. None of that changes the
 * theme, so an open terminal kept the plate it was mounted on. Watching the
 * same class and setting `glassPlate` reads keeps the two in step, wherever in
 * the shell the terminal is mounted.
 */
function followPlate(
  element: HTMLElement,
  repaint: () => void,
): { readonly disconnect: () => void } {
  if (typeof MutationObserver === "undefined") return { disconnect: () => undefined };
  let glass = glassUnder(element);
  const watcher = new MutationObserver(() => {
    const next = glassUnder(element);
    if (next === glass) return;
    glass = next;
    repaint();
  });
  // The shell by its own class, or by a material class where it has no other:
  // a window with only its sidebar see-through names no material class, and a
  // terminal opened there stayed off the plate when the workspace turned Glass.
  const shell = element.closest('.shell, [class*="shell--material-"]');
  if (shell !== null) watcher.observe(shell, { attributeFilter: ["class"] });
  watcher.observe(document.documentElement, {
    attributeFilter: ["data-octant-reduced-transparency"],
  });
  return { disconnect: () => watcher.disconnect() };
}

function glassUnder(element: HTMLElement): boolean {
  return (
    element.closest(".shell--material-translucent") !== null &&
    document.documentElement.dataset.octantReducedTransparency !== "true"
  );
}

function mixHex(base: string, tint: string, amount: number): string | undefined {
  const parse = (value: string) =>
    /^#[0-9a-f]{6}$/i.test(value)
      ? [1, 3, 5].map((start) => Number.parseInt(value.slice(start, start + 2), 16))
      : undefined;
  const from = parse(base);
  const to = parse(tint);
  if (from === undefined || to === undefined) return undefined;
  return `#${from
    .map((channel, index) =>
      Math.round(channel + ((to[index] ?? channel) - channel) * amount)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

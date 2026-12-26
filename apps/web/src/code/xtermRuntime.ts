import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon, type ISearchOptions } from "@xterm/addon-search";
import { UnicodeGraphemesAddon } from "@xterm/addon-unicode-graphemes";
import { WebglAddon } from "@xterm/addon-webgl";
import {
  Terminal,
  type IBufferRange,
  type IDisposable,
  type ILink,
  type ITheme,
} from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import {
  DEFAULT_TERMINAL_COLORS,
  type TerminalColorProjection,
} from "@octant/theme/terminal-colors";
import type { XtermAdapterRuntime, XtermAdapterSession } from "./XtermTerminalAdapter";
import { followTerminalKeyBlocks, type TerminalDisplayMask } from "./terminalDisplayMask";
import { maskTerminalView, type MaskedTerminalView } from "./xtermDisplayMask";
import { DEFAULT_TERMINAL_SCROLLBACK_LINES } from "./terminalPreferences";
import { followTerminalClipboard } from "./terminalClipboard";
import { disambiguatedKey, followKeyboardProtocol } from "./terminalKeyboardProtocol";
import { isApplePlatform } from "../platform";
import { cssColorToHex } from "../theme/cssColorHex";
import {
  findTerminalLinks,
  logicalLine,
  osc8LinkTarget,
  type TerminalLinkTarget,
} from "./terminalLinks";
import promptIconFontUrl from "../assets/fonts/SymbolsNerdFontMono-Regular.woff2?url";
import {
  DEFAULT_TERMINAL_TYPOGRAPHY,
  type TerminalTypographyProjection,
} from "@octant/theme/typography";

export const mount: XtermAdapterRuntime["mount"] = (element, options) => {
  let interactive = options.interactive;
  let masked: MaskedTerminalView | undefined;
  let output: string | null = options.output;
  const typography = options.typography ?? DEFAULT_TERMINAL_TYPOGRAPHY;
  let colors = options.colors ?? DEFAULT_TERMINAL_COLORS;
  const apple = isApplePlatform();
  // A plain click opens a link and Shift+click selects, as in the terminal
  // Octant follows. A program that reads the mouse keeps the plain click, and
  // Mod+click opens the link there.
  const activateLink = (target: TerminalLinkTarget, event: MouseEvent) => {
    if (event.shiftKey) return;
    const modified = apple ? event.metaKey : event.ctrlKey;
    if (!modified && terminal.modes.mouseTrackingMode !== "none") return;
    options.onLink?.(target, modified);
  };
  const terminal: Terminal = new Terminal({
    // Grapheme widths and ligature joining are the engine's proposed API.
    allowProposedApi: true,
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
    // Replaces the engine's own handler, which asked with `confirm()` and then
    // opened any target in a popup the desktop app refuses anyway.
    linkHandler: {
      allowNonHttpProtocols: true,
      activate: (event, uri) => {
        const target = osc8LinkTarget(uri, options.fileLinkHost?.());
        if (target !== undefined) activateLink(target, event);
      },
      hover: (_event, uri, range) => {
        if (masked) return;
        // A link whose text hides where it goes says where, on hover.
        if (osc8LinkTarget(uri, options.fileLinkHost?.()) === undefined) return;
        if (rangeText(terminal, range).trim() !== uri) element.title = uri;
      },
      leave: () => element.removeAttribute("title"),
    },
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  const search = new SearchAddon();
  terminal.loadAddon(search);
  const findResults = search.onDidChangeResults(({ resultIndex, resultCount }) =>
    options.onFindResults?.({ index: resultIndex, count: resultCount }),
  );
  terminal.open(element);
  // An emoji or a flag is one character two cells wide; the engine's own
  // table counted many as one cell, and the cursor then drew a column early.
  terminal.loadAddon(new UnicodeGraphemesAddon());
  // Output written again on attach or after a reload carries the questions a
  // program asked back then (its device attributes, the cursor's place, the
  // keyboard flags), which were answered then. Answered again, the replies
  // would reach the shell now as if typed. The opening of a shell this view
  // just started is live, not a replay: the shell may still wait on its
  // questions (fish waits about two seconds), so the caller says which it is.
  // And where two views in this window follow one shell, only one of them
  // answers, or a program got two replies.
  let replaying = 0;
  const replay = (text: string, opening = false) => {
    if (opening) {
      terminal.write(text);
      return;
    }
    replaying += 1;
    terminal.write(text, () => {
      replaying -= 1;
    });
  };
  const answering = answeringView(options.shellKey ?? (() => undefined), element);
  const answers = () => replaying === 0 && answering.answers();
  const queries = silenceQueriesUnless(terminal, answers);
  const keyboard = followKeyboardProtocol(terminal, answers);
  const clipboard = followTerminalClipboard(terminal);
  const links = terminal.registerLinkProvider({
    provideLinks: (bufferLine, callback) =>
      callback(printedLinks(terminal, bufferLine, activateLink)),
  });
  const linksOnReturn = askForLinksOnReturn(terminal);
  // The engine would otherwise turn a claimed key into bytes for the shell;
  // returning false from its handler is how it is told to send nothing. A
  // program that asked for disambiguated keys gets them in place of the
  // engine's legacy bytes.
  terminal.attachCustomKeyEventHandler((event) => {
    if (options.interceptKey?.(event) === true) return false;
    if (!keyboard.disambiguates()) return true;
    const encoded = disambiguatedKey(event, apple);
    if (encoded === undefined) return true;
    if (event.type === "keydown") {
      event.preventDefault();
      terminal.input(encoded, true);
    }
    return false;
  });
  if (options.describedBy !== undefined) {
    terminal.textarea?.setAttribute("aria-describedby", options.describedBy);
  }
  // Ligatures are set before the GPU renderer starts: it draws from a glyph
  // atlas built with the font features in force when it loads.
  const ligatures = followLigatures(terminal, element, typography.fontLigatures);
  const keyBlocks = followTerminalKeyBlocks(terminal);
  let gpu: ReturnType<typeof claimGpuWhileVisible> | undefined;
  const setDisplayMask = (scope: TerminalDisplayMask | undefined) => {
    if (scope?.enabled !== true) {
      masked?.restore();
      masked = undefined;
      gpu ??= claimGpuWhileVisible(element, terminal);
      return;
    }
    element.removeAttribute("title");
    if (masked) {
      masked.update(scope);
      return;
    }
    masked = maskTerminalView(
      terminal,
      element,
      scope,
      () => {
        gpu?.dispose();
        gpu = undefined;
      },
      keyBlocks.active,
    );
  };
  setDisplayMask(options.displayMask);
  applyTerminalTypography(terminal, element, typography);
  replay(options.output, options.outputIsOpening === true);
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
    appendOutput: (chunk, source) => {
      if (interactive && source === "live") clipboard.append(chunk);
      else clipboard.reset();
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
      clipboard.reset();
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
      links.dispose();
      linksOnReturn.dispose();
      clipboard.dispose();
      keyboard.dispose();
      queries.dispose();
      answering.dispose();
      ligatures.dispose();
      keyBlocks.dispose();
      gpu?.dispose();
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
    replaceOutput: (nextOutput, opening) => {
      output = nextOutput;
      clipboard.reset();
      keyboard.reset();
      keyBlocks.reset();
      terminal.reset();
      if (nextOutput !== "") replay(nextOutput, opening === true);
    },
    setScrollback: (lines) => {
      terminal.options.scrollback = lines;
    },
    setDisplayMask,
    setInteractive: (next) => {
      interactive = next;
      if (!interactive) clipboard.reset();
      terminal.options.disableStdin = !next;
    },
    setOutput: (nextOutput) => {
      if (nextOutput === output) return;
      clipboard.reset();
      if (output !== null && nextOutput.startsWith(output)) {
        terminal.write(nextOutput.slice(output.length));
      } else {
        keyboard.reset();
        keyBlocks.reset();
        terminal.reset();
        replay(nextOutput);
      }
      output = nextOutput;
    },
    setTypography: (next) => {
      // The GPU atlas keeps the font features it was built with, so a change
      // of ligatures rebuilds it.
      if (ligatures.set(next.fontLigatures)) gpu?.restart();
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
 * The links printed on the logical line that holds a buffer row (1-based),
 * its wrapped rows joined so a long path underlines whole. Only links that
 * touch the asked row are returned; the engine asks row by row.
 */
/**
 * The terminal views open in this window, the one last focused first. Of the
 * views that show one shell, the first answers its queries. Separate windows
 * each answer for their own views; only the host could pick one among them.
 */
let openViews: ReadonlyArray<{ readonly view: symbol; readonly shell: () => string | undefined }> =
  [];

function answeringView(
  shell: () => string | undefined,
  element: HTMLElement,
): { readonly answers: () => boolean; readonly dispose: () => void } {
  const view = Symbol("terminal view");
  const entry = { view, shell };
  openViews = [...openViews, entry];
  const focused = () => {
    openViews = [entry, ...openViews.filter((other) => other.view !== view)];
  };
  element.addEventListener("focusin", focused);
  return {
    answers: () => {
      const key = shell();
      if (key === undefined) return true;
      return openViews.find((other) => other.shell() === key)?.view === view;
    },
    dispose: () => {
      element.removeEventListener("focusin", focused);
      openViews = openViews.filter((other) => other.view !== view);
    },
  };
}

/**
 * Swallows the queries the engine itself answers (device attributes, status
 * and cursor reports, mode and setting requests, colour queries) while this
 * view may not answer; otherwise the engine answers them as it always did.
 */
function silenceQueriesUnless(terminal: Terminal, answers: () => boolean): IDisposable {
  const silent = () => !answers();
  const colourQuery = (data: string) => data.split(";").includes("?") && silent();
  const handlers: Array<IDisposable> = [
    terminal.parser.registerCsiHandler({ final: "c" }, silent),
    terminal.parser.registerCsiHandler({ prefix: ">", final: "c" }, silent),
    terminal.parser.registerCsiHandler({ prefix: "=", final: "c" }, silent),
    terminal.parser.registerCsiHandler({ final: "n" }, silent),
    terminal.parser.registerCsiHandler({ prefix: "?", final: "n" }, silent),
    terminal.parser.registerCsiHandler({ intermediates: "$", final: "p" }, silent),
    terminal.parser.registerCsiHandler({ prefix: "?", intermediates: "$", final: "p" }, silent),
    terminal.parser.registerDcsHandler({ intermediates: "$", final: "q" }, silent),
    terminal.parser.registerOscHandler(4, colourQuery),
    terminal.parser.registerOscHandler(10, colourQuery),
    terminal.parser.registerOscHandler(11, colourQuery),
    terminal.parser.registerOscHandler(12, colourQuery),
  ];
  return { dispose: () => handlers.forEach((handler) => handler.dispose()) };
}

/**
 * The engine asks for the link under the pointer only when the pointer moves
 * to another cell, and when the pointer leaves the terminal it drops the
 * hovered link but keeps that cell. A pointer that came back to the cell it
 * left from therefore found no link: a printed link opened once, and after the
 * pointer went away and returned to it there was no pointer cursor and clicks
 * opened nothing until the pointer crossed another cell. On the first move
 * after a leave, the engine first sees a move to the far end of the same row,
 * a different cell, so the real move that follows asks for the link again.
 */
function askForLinksOnReturn(terminal: Terminal): { readonly dispose: () => void } {
  const screen = terminal.element?.querySelector<HTMLElement>(".xterm-screen");
  if (screen === null || screen === undefined) return { dispose: () => {} };
  let left = false;
  const leave = () => {
    left = true;
  };
  // Capture runs before the engine's own listener on this element.
  const move = (event: MouseEvent) => {
    if (!left) return;
    left = false;
    const bounds = screen.getBoundingClientRect();
    const nearStart = event.clientX - bounds.left < bounds.width / 2;
    // Not bubbling: only the screen's own listeners see it, never a program
    // that reads the mouse.
    screen.dispatchEvent(
      new MouseEvent("mousemove", {
        clientX: nearStart ? bounds.right + 1 : bounds.left - 1,
        clientY: event.clientY,
      }),
    );
  };
  screen.addEventListener("mouseleave", leave);
  screen.addEventListener("mousemove", move, { capture: true });
  return {
    dispose: () => {
      screen.removeEventListener("mouseleave", leave);
      screen.removeEventListener("mousemove", move, { capture: true });
    },
  };
}

/** How far on each side of a hovered row its link search reads, in characters. */
const LINK_WINDOW_CHARACTERS = 4_096;

function printedLinks(
  terminal: Terminal,
  bufferLine: number,
  activate: (target: TerminalLinkTarget, event: MouseEvent) => void,
): Array<ILink> | undefined {
  const buffer = terminal.buffer.active;
  // Only the rows near the hovered one are read: a program that prints one
  // line of megabytes wraps it across thousands of rows, and every hover would
  // otherwise read and search them all. The window reaches as far as the
  // longest path a link may name on each side.
  const hovered = bufferLine - 1;
  const reach = Math.ceil(
    LINK_WINDOW_CHARACTERS / Math.max(1, buffer.getLine(hovered)?.length ?? 1),
  );
  let first = hovered;
  while (first > 0 && hovered - first < reach && buffer.getLine(first)?.isWrapped === true)
    first -= 1;
  const cutBefore = first > 0 && buffer.getLine(first)?.isWrapped === true;
  let last = hovered;
  while (last - hovered < reach && buffer.getLine(last + 1)?.isWrapped === true) last += 1;
  const cutAfter = buffer.getLine(last + 1)?.isWrapped === true;
  const rows: Array<Array<string>> = [];
  for (let row = first; row <= last; row += 1) {
    const line = buffer.getLine(row);
    const cells: Array<string> = [];
    for (let column = 0; column < (line?.length ?? 0); column += 1) {
      const cell = line?.getCell(column);
      cells.push(cell === undefined || cell.getWidth() === 0 ? "" : cell.getChars() || " ");
    }
    rows.push(cells);
  }
  const line = logicalLine(rows);
  const found = findTerminalLinks(line.text).flatMap((link): Array<ILink> => {
    // A link that runs into a cut edge of the window may go on past it.
    if ((cutBefore && link.start === 0) || (cutAfter && link.end === line.text.length)) return [];
    const start = line.cellOf(link.start);
    const end = line.cellOf(link.end - 1);
    const range = {
      start: { x: start.column + 1, y: first + start.row + 1 },
      end: { x: end.column + 1, y: first + end.row + 1 },
    };
    if (range.end.y < bufferLine || range.start.y > bufferLine) return [];
    return [
      {
        range,
        text: line.text.slice(link.start, link.end),
        decorations: { pointerCursor: true, underline: true },
        activate: (event) => activate(link.target, event),
      },
    ];
  });
  return found.length === 0 ? undefined : found;
}

function rangeText(terminal: Terminal, range: IBufferRange): string {
  const buffer = terminal.buffer.active;
  let text = "";
  for (let row = range.start.y; row <= range.end.y; row += 1) {
    const line = buffer.getLine(row - 1)?.translateToString(true) ?? "";
    const from = row === range.start.y ? range.start.x - 1 : 0;
    const to = row === range.end.y ? range.end.x : line.length;
    text += line.slice(from, to);
  }
  return text;
}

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
): { readonly dispose: () => void; readonly restart: () => void } {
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
    restart: () => {
      if (claim.renderer === undefined) return;
      release();
      grantWaitingGpuClaims();
    },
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
  const plate = glassPlate(
    element,
    wellGround(element) ?? colors.palette.background,
    colors.palette.foreground,
  );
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
 * Joins the character runs a programming font draws as one ligature, so the
 * GPU renderer, which draws cell by cell, shapes them together. The engine's
 * ligature add-on reads the font file to learn its ligatures, and asks the
 * browser for access to the person's local fonts to do it; Octant asks for no
 * new permission, so the terminal joins the add-on's own fallback set (MIT,
 * the xterm.js authors), the arrows and comparisons a coding font draws.
 */
const LIGATURE_SEQUENCES = [
  "<--",
  "<---",
  "<<-",
  "<-",
  "->",
  "->>",
  "-->",
  "--->",
  "<==",
  "<===",
  "<<=",
  "<=",
  "=>",
  "=>>",
  "==>",
  "===>",
  ">=",
  ">>=",
  "<->",
  "<-->",
  "<--->",
  "<---->",
  "<=>",
  "<==>",
  "<===>",
  "<====>",
  "::",
  ":::",
  "<~~",
  "</",
  "</>",
  "/>",
  "~~>",
  "==",
  "!=",
  "/=",
  "~=",
  "<>",
  "===",
  "!==",
  "!===",
  "<:",
  ":=",
  "*=",
  "*+",
  "<*",
  "<*>",
  "*>",
  "<|",
  "<|>",
  "|>",
  "+*",
  "=*",
  "=:",
  ":>",
  "/*",
  "*/",
  "+++",
  "<!--",
  "<!---",
].toSorted((a, b) => b.length - a.length);

const LIGATURES_BY_FIRST_CHAR = (() => {
  const byChar = new Map<number, string[]>();
  for (const sequence of LIGATURE_SEQUENCES) {
    const code = sequence.charCodeAt(0);
    const list = byChar.get(code);
    if (list === undefined) byChar.set(code, [sequence]);
    else list.push(sequence);
  }
  return byChar;
})();

export function ligatureRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (let index = 0; index < text.length; index += 1) {
    const candidates = LIGATURES_BY_FIRST_CHAR.get(text.charCodeAt(index));
    if (candidates === undefined) continue;
    let matched: string | undefined;
    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      if (candidate !== undefined && text.startsWith(candidate, index)) {
        matched = candidate;
        break;
      }
    }
    if (matched === undefined) continue;
    ranges.push([index, index + matched.length]);
    index += matched.length - 1;
  }
  return ranges;
}

function followLigatures(
  terminal: Terminal,
  element: HTMLElement,
  initially: boolean,
): { readonly set: (on: boolean) => boolean; readonly dispose: () => void } {
  let joiner: number | undefined;
  const set = (on: boolean): boolean => {
    if (on === (joiner !== undefined)) return false;
    if (on) {
      joiner = terminal.registerCharacterJoiner(ligatureRanges);
      element.style.fontFeatureSettings = '"calt" on';
    } else if (joiner !== undefined) {
      terminal.deregisterCharacterJoiner(joiner);
      joiner = undefined;
      element.style.fontFeatureSettings = "normal";
    }
    return true;
  };
  set(initially);
  return { set, dispose: () => set(false) };
}

/**
 * The symbols-only Nerd Font ships with Octant (its licence is
 * `SYMBOLS-NERD-FONT-LICENSE.txt` beside the app's other notices), so a
 * prompt's icons draw without the person installing one. It is loaded before
 * a terminal opens: the engine measures its cells once, from the faces it
 * has then, and a face that arrives later leaves icons drawn as boxes until
 * the font size changes. A face that fails to load, or takes longer than a
 * moment, leaves the stack to the person's own fonts.
 */
const PROMPT_ICON_FONT_FAMILY = "Symbols Nerd Font Mono";
const PROMPT_ICON_FONT_WAIT_MS = 3_000;
let promptIconFont: Promise<void> | undefined;

export function loadPromptIconFont(
  fonts: Pick<FontFaceSet, "add"> | undefined = globalThis.document?.fonts,
): Promise<void> {
  if (promptIconFont !== undefined) return promptIconFont;
  if (fonts === undefined || typeof FontFace === "undefined") return Promise.resolve();
  const face = new FontFace(
    PROMPT_ICON_FONT_FAMILY,
    `url("${promptIconFontUrl}") format("woff2")`,
    {
      display: "block",
    },
  );
  fonts.add(face);
  promptIconFont = Promise.race([
    face.load().then(
      () => undefined,
      () => undefined,
    ),
    new Promise<void>((resolve) => globalThis.setTimeout(resolve, PROMPT_ICON_FONT_WAIT_MS)),
  ]);
  return promptIconFont;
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
 * here, and reports a find's count only when it draws marks, so a colour
 * written another way is turned into hex first, and one that cannot be falls
 * back to the default terminal colours: without marks, "2 of 7" never showed.
 */
export function findOptions(colors: TerminalColorProjection, incremental: boolean): ISearchOptions {
  const background = asHex(colors.palette.background) ?? DEFAULT_TERMINAL_COLORS.palette.background;
  const yellow = asHex(colors.palette.yellow) ?? DEFAULT_TERMINAL_COLORS.palette.yellow;
  const match = mixHex(background, yellow, 0.3) ?? yellow;
  const active = mixHex(background, yellow, 0.6) ?? yellow;
  return {
    incremental,
    decorations: {
      matchBackground: match,
      matchOverviewRuler: match,
      activeMatchBackground: active,
      activeMatchColorOverviewRuler: active,
    },
  };
}

/**
 * A colour as #RRGGBB: as written when it already is, else as the page's own
 * canvas paints it (a named, rgb or hsl colour), else none.
 */
function asHex(color: string): string | undefined {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color;
  if (/^#[0-9a-f]{3}$/i.test(color))
    return `#${Array.from(color.slice(1), (digit) => digit + digit).join("")}`;
  try {
    return cssColorToHex(color);
  } catch {
    return undefined;
  }
}

/**
 * The ground the stylesheet gives the terminal's well where it stands
 * (`--octant-terminal-well`). The side panel sets it to the panel's own
 * ground, so a Terminal there is no longer the one white (or near-black) body
 * among the tools; elsewhere it is the theme's page colour, as the palette's.
 */
function wellGround(element: HTMLElement): string | undefined {
  if (typeof getComputedStyle !== "function") return undefined;
  const well = getComputedStyle(element).getPropertyValue("--octant-terminal-well").trim();
  return well === "" ? undefined : asHex(well);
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

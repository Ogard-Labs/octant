import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  attachCustomKeyEventHandler: vi.fn(),
  clear: vi.fn(),
  deregisterCharacterJoiner: vi.fn(),
  registerCharacterJoiner: vi.fn(() => 1),
  dataDispose: vi.fn(),
  fit: vi.fn(),
  loadAddon: vi.fn(),
  onData: vi.fn(() => ({ dispose: vi.fn() })),
  onResize: vi.fn(() => ({ dispose: vi.fn() })),
  paste: vi.fn(),
  reset: vi.fn(),
  resizeDispose: vi.fn(),
  searchFindNext: vi.fn(),
  searchFindPrevious: vi.fn(),
  searchResults: vi.fn(
    (_listener: (event: { resultIndex: number; resultCount: number }) => void) => ({
      dispose: vi.fn(),
    }),
  ),
  terminalDispose: vi.fn(),
  terminalFocus: vi.fn(),
  terminal: vi.fn(),
  terminalOptions: { disableStdin: false },
  webglDispose: vi.fn(),
  webglOnContextLoss: vi.fn(),
  webglConstruct: vi.fn(),
  write: vi.fn(),
  linkProviders: [] as Array<{
    provideLinks: (line: number, callback: (links: Array<FakeLink> | undefined) => void) => void;
  }>,
  bufferRows: [] as Array<{ readonly text: string; readonly isWrapped: boolean }>,
  rowsRead: { count: 0 },
  modes: { mouseTrackingMode: "none" },
  // Each terminal's parser hooks, so a test can play a program's query.
  parsers: [] as Array<FakeParser>,
}));

interface FakeParser {
  readonly csi: Array<{ readonly id: CsiId; readonly handler: (params: Array<number>) => boolean }>;
  readonly osc: Map<number, (data: string) => boolean>;
  readonly input: ReturnType<typeof vi.fn>;
}

interface CsiId {
  readonly prefix?: string;
  readonly intermediates?: string;
  readonly final: string;
}

interface FakeLink {
  readonly text: string;
  readonly range: {
    readonly start: { x: number; y: number };
    readonly end: { x: number; y: number };
  };
  readonly activate: (event: MouseEvent, text: string) => void;
}

function bufferLine(row: { readonly text: string; readonly isWrapped: boolean }) {
  return {
    isWrapped: row.isWrapped,
    length: row.text.length,
    getCell: (column: number) => ({ getChars: () => row.text[column] ?? "", getWidth: () => 1 }),
    translateToString: () => row.text,
  };
}

vi.mock("@xterm/addon-fit", () => ({
  FitAddon: vi.fn(function FitAddonMock() {
    return { fit: mocks.fit };
  }),
}));

vi.mock("@xterm/addon-search", () => ({
  SearchAddon: vi.fn(function SearchAddonMock() {
    return {
      clearDecorations: vi.fn(),
      findNext: mocks.searchFindNext,
      findPrevious: mocks.searchFindPrevious,
      onDidChangeResults: mocks.searchResults,
    };
  }),
}));

vi.mock("@xterm/addon-webgl", () => ({
  WebglAddon: vi.fn(function WebglAddonMock() {
    mocks.webglConstruct();
    return { dispose: mocks.webglDispose, onContextLoss: mocks.webglOnContextLoss };
  }),
}));

vi.mock("@xterm/addon-unicode-graphemes", () => ({
  UnicodeGraphemesAddon: vi.fn(function UnicodeGraphemesAddonMock() {
    return {};
  }),
}));

vi.mock("@xterm/xterm", () => ({
  Terminal: mocks.terminal.mockImplementation(function TerminalMock() {
    const parser: FakeParser = { csi: [], osc: new Map(), input: vi.fn() };
    const textarea = document.createElement("textarea");
    mocks.parsers.push(parser);
    return {
      attachCustomKeyEventHandler: mocks.attachCustomKeyEventHandler,
      buffer: {
        onBufferChange: vi.fn(() => ({ dispose: vi.fn() })),
        active: {
          type: "normal",
          getLine: (row: number) => {
            mocks.rowsRead.count += 1;
            const line = mocks.bufferRows[row];
            return line === undefined ? undefined : bufferLine(line);
          },
        },
      },
      modes: mocks.modes,
      registerLinkProvider: (provider: (typeof mocks.linkProviders)[number]) => {
        mocks.linkProviders.push(provider);
        return { dispose: vi.fn() };
      },
      clear: mocks.clear,
      deregisterCharacterJoiner: mocks.deregisterCharacterJoiner,
      dispose: mocks.terminalDispose,
      input: parser.input,
      parser: {
        registerCsiHandler: (id: CsiId, handler: (params: Array<number>) => boolean) => {
          parser.csi.push({ id, handler });
          return { dispose: vi.fn() };
        },
        registerDcsHandler: vi.fn(() => ({ dispose: vi.fn() })),
        registerEscHandler: vi.fn(() => ({ dispose: vi.fn() })),
        registerOscHandler: (id: number, handler: (data: string) => boolean) => {
          parser.osc.set(id, handler);
          return { dispose: () => parser.osc.delete(id) };
        },
      },
      registerCharacterJoiner: mocks.registerCharacterJoiner,
      focus: mocks.terminalFocus,
      loadAddon: mocks.loadAddon,
      onData: mocks.onData,
      onLineFeed: vi.fn(() => ({ dispose: vi.fn() })),
      onResize: vi.fn(() => ({ dispose: mocks.resizeDispose })),
      open: (host: HTMLElement) => host.append(textarea),
      textarea,
      options: mocks.terminalOptions,
      paste: mocks.paste,
      reset: mocks.reset,
      write: mocks.write,
    };
  }),
}));

import {
  DEFAULT_TERMINAL_COLORS,
  resolveTerminalColorProjection,
} from "@octant/theme/terminal-colors";
import { DEFAULT_DARK_TOKENS, DEFAULT_LIGHT_TOKENS } from "@octant/theme/tokens";
import {
  findOptions,
  ligatureRanges,
  loadPromptIconFont,
  mount,
  withPromptIconFonts,
} from "./xtermRuntime";

const darkColors = resolveTerminalColorProjection({ mode: "dark", tokens: DEFAULT_DARK_TOKENS });
const lightColors = resolveTerminalColorProjection({ mode: "light", tokens: DEFAULT_LIGHT_TOKENS });

describe("Xterm runtime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("paints on the GPU and releases it with the session", () => {
    const session = mount(document.createElement("div"), {
      interactive: false,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "ready\n",
    });

    expect(mocks.webglConstruct).toHaveBeenCalledOnce();
    expect(mocks.webglOnContextLoss).toHaveBeenCalledOnce();
    session.dispose();
    expect(mocks.webglDispose).toHaveBeenCalledOnce();
  });

  it("withholds an incompatible renderer while continuing the same session off screen", () => {
    const element = document.createElement("div");
    const session = mount(element, {
      interactive: true,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "before",
    });
    // This test runtime deliberately has no xterm renderer internals.
    const screen = document.createElement("div");
    screen.textContent = "user@machine";
    element.append(screen);
    session.setDisplayMask?.({ enabled: true });
    expect(mocks.webglDispose).toHaveBeenCalledOnce();
    expect(element.textContent).toBe("••••");
    session.appendOutput?.("latest", "live");
    screen.append(" latest");
    expect(mocks.write).toHaveBeenLastCalledWith("latest");
    expect(element.textContent).toBe("••••");
    session.setDisplayMask?.(undefined);
    expect(element.textContent).toBe("user@machine latest");
    expect(mocks.webglConstruct).toHaveBeenCalledTimes(2);
    expect(mocks.reset).not.toHaveBeenCalled();
    session.dispose();
  });

  it("keeps more than a thousand lines of output", () => {
    const session = mount(document.createElement("div"), {
      interactive: false,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "",
    });
    // The engine's own default is 1,000 lines.
    expect(mocks.terminal).toHaveBeenLastCalledWith(
      expect.objectContaining({ scrollback: 10_000 }),
    );
    session.setScrollback?.(50_000);
    expect(mocks.terminalOptions).toMatchObject({ scrollback: 50_000 });
    session.dispose();

    mount(document.createElement("div"), {
      interactive: false,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "",
      scrollback: 100_000,
    }).dispose();
    expect(mocks.terminal).toHaveBeenLastCalledWith(
      expect.objectContaining({ scrollback: 100_000 }),
    );
  });

  it("a plain click on a link opens it once and Shift+click selects instead", () => {
    mocks.linkProviders.length = 0;
    mocks.modes.mouseTrackingMode = "none";
    mocks.bufferRows.splice(0, mocks.bufferRows.length, {
      text: "see https://example.com/docs. and src/app.ts:4",
      isWrapped: false,
    });
    const onLink = vi.fn();
    const session = mount(document.createElement("div"), {
      interactive: true,
      onData: vi.fn(),
      onLink,
      onResize: vi.fn(),
      output: "",
    });
    let links: Array<FakeLink> = [];
    mocks.linkProviders[0]?.provideLinks(1, (found) => (links = found ?? []));

    expect(links.map((link) => link.text)).toEqual(["https://example.com/docs", "src/app.ts:4"]);
    expect(links[0]?.range).toEqual({ start: { x: 5, y: 1 }, end: { x: 28, y: 1 } });
    links[0]?.activate(new MouseEvent("click"), links[0].text);
    expect(onLink).toHaveBeenCalledExactlyOnceWith(
      { kind: "url", url: "https://example.com/docs" },
      false,
    );
    links[1]?.activate(new MouseEvent("click", { shiftKey: true }), links[1].text);
    expect(onLink).toHaveBeenCalledOnce();

    // A program reading the mouse keeps the plain click; Mod+click still opens.
    mocks.modes.mouseTrackingMode = "any";
    links[1]?.activate(new MouseEvent("click"), links[1].text);
    expect(onLink).toHaveBeenCalledOnce();
    links[1]?.activate(new MouseEvent("click", { metaKey: true, ctrlKey: true }), links[1].text);
    expect(onLink).toHaveBeenLastCalledWith(
      { kind: "path", file: { path: "src/app.ts", line: 4 } },
      true,
    );
    mocks.modes.mouseTrackingMode = "none";
    session.dispose();
  });

  it("reads only the rows near a hovered one of a line wrapped across thousands of rows", () => {
    mocks.linkProviders.length = 0;
    // One printed line of 400,000 characters at 80 columns, with a path in it.
    const rows = Array.from({ length: 5_000 }, (_, index) => ({
      text: index === 2_500 ? `see src/app.ts:4 ${"x".repeat(63)}` : "x ".repeat(40),
      isWrapped: index > 0,
    }));
    mocks.bufferRows.splice(0, mocks.bufferRows.length, ...rows);
    const session = mount(document.createElement("div"), {
      interactive: true,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "",
    });
    mocks.rowsRead.count = 0;
    let links: Array<FakeLink> = [];
    mocks.linkProviders[0]?.provideLinks(2_501, (found) => (links = found ?? []));

    expect(links.map((link) => link.text)).toEqual(["src/app.ts:4"]);
    // 52 rows hold 4,096 characters at 80 columns; each side reads about that.
    expect(mocks.rowsRead.count).toBeLessThan(400);
    // A link running into the window's cut edge may go on past it, so it is left out.
    mocks.bufferRows.splice(
      0,
      mocks.bufferRows.length,
      ...Array.from({ length: 5_000 }, (_, index) => ({
        text: "a".repeat(80),
        isWrapped: index > 0,
      })),
    );
    mocks.bufferRows[2_500] = { text: `ok https://${"a".repeat(69)}`, isWrapped: true };
    mocks.linkProviders[0]?.provideLinks(2_501, (found) => (links = found ?? []));
    expect(links).toEqual([]);
    session.dispose();
  });

  it("an OSC 8 link to a javascript: target is not a link", () => {
    mocks.bufferRows.splice(0, mocks.bufferRows.length, { text: "click me", isWrapped: false });
    const onLink = vi.fn();
    const confirm = vi.spyOn(globalThis, "confirm").mockReturnValue(true);
    const element = document.createElement("div");
    const session = mount(element, {
      interactive: true,
      onData: vi.fn(),
      onLink,
      onResize: vi.fn(),
      output: "",
    });
    const handler = (
      mocks.terminal.mock.lastCall?.[0] as
        | {
            linkHandler: {
              activate: (event: MouseEvent, uri: string) => void;
              hover: (event: MouseEvent, uri: string, range: FakeLink["range"]) => void;
            };
          }
        | undefined
    )?.linkHandler;
    if (handler === undefined) throw new Error("the terminal was built without a link handler");
    const range = { start: { x: 1, y: 1 }, end: { x: 8, y: 1 } };

    handler.activate(new MouseEvent("click"), "javascript:alert(1)");
    handler.hover(new MouseEvent("mouseover"), "javascript:alert(1)", range);
    expect(onLink).not.toHaveBeenCalled();
    expect(element.title).toBe("");
    handler.hover(new MouseEvent("mouseover"), "https://example.com/real", range);
    // The text hides where the link goes, so hovering says where.
    expect(element.title).toBe("https://example.com/real");
    handler.activate(new MouseEvent("click"), "https://example.com/real");
    expect(onLink).toHaveBeenCalledExactlyOnceWith(
      { kind: "url", url: "https://example.com/real" },
      false,
    );
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
    session.dispose();
  });

  it("opens an OSC 8 file link that names this computer, and none from a login on a server", () => {
    const onLink = vi.fn();
    let fileLinkHost: string | undefined = "Studio.local";
    const session = mount(document.createElement("div"), {
      interactive: true,
      onData: vi.fn(),
      onLink,
      onResize: vi.fn(),
      output: "",
      fileLinkHost: () => fileLinkHost,
    });
    const handler = (
      mocks.terminal.mock.lastCall?.[0] as
        | { linkHandler: { activate: (event: MouseEvent, uri: string) => void } }
        | undefined
    )?.linkHandler;
    if (handler === undefined) throw new Error("the terminal was built without a link handler");

    handler.activate(new MouseEvent("click"), "file://studio.local/Users/me/notes.md");
    handler.activate(new MouseEvent("click"), "file:///Users/me/todo.md");
    handler.activate(new MouseEvent("click"), "file://build-box/Users/me/notes.md");
    expect(onLink.mock.calls).toEqual([
      [{ kind: "path", file: { path: "/Users/me/notes.md" } }, false],
      [{ kind: "path", file: { path: "/Users/me/todo.md" } }, false],
    ]);

    // A terminal that is a login on a server names the server's files.
    fileLinkHost = undefined;
    handler.activate(new MouseEvent("click"), "file:///Users/me/todo.md");
    handler.activate(new MouseEvent("click"), "https://example.com/");
    expect(onLink).toHaveBeenCalledTimes(3);
    expect(onLink).toHaveBeenLastCalledWith({ kind: "url", url: "https://example.com/" }, false);
    session.dispose();
  });

  it("marks find matches, so the count shows, whatever way the theme writes its colours", () => {
    for (const palette of [
      DEFAULT_TERMINAL_COLORS.palette,
      { ...DEFAULT_TERMINAL_COLORS.palette, background: "rgb(10, 20, 30)", yellow: "#fc0" },
      { ...DEFAULT_TERMINAL_COLORS.palette, background: "oklch(0.2 0 0)", yellow: "gold" },
    ]) {
      const { decorations } = findOptions({ ...DEFAULT_TERMINAL_COLORS, palette }, true);
      expect(decorations?.matchBackground).toMatch(/^#[0-9a-f]{6}$/i);
      expect(decorations?.activeMatchBackground).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it("finds text in the output and reports where the find stands", () => {
    const onFindResults = vi.fn();
    const session = mount(document.createElement("div"), {
      interactive: false,
      onData: vi.fn(),
      onFindResults,
      onResize: vi.fn(),
      output: "",
    });
    session.find?.("error", "next");
    session.find?.("error", "previous");
    expect(mocks.searchFindNext).toHaveBeenCalledWith("error", expect.anything());
    expect(mocks.searchFindPrevious).toHaveBeenCalledWith("error", expect.anything());
    const report = mocks.searchResults.mock.calls[0]?.[0];
    report?.({ resultIndex: 1, resultCount: 3 });
    expect(onFindResults).toHaveBeenCalledWith({ index: 1, count: 3 });
    session.dispose();
  });

  it("keeps at most four terminals on the GPU and hands a slot on when one closes", () => {
    const open = () =>
      mount(document.createElement("div"), {
        interactive: false,
        onData: vi.fn(),
        onResize: vi.fn(),
        output: "",
      });
    const sessions = [open(), open(), open(), open(), open()];

    expect(mocks.webglConstruct).toHaveBeenCalledTimes(4);
    sessions[0]?.dispose();
    expect(mocks.webglConstruct).toHaveBeenCalledTimes(5);
    for (const session of sessions.slice(1)) session.dispose();
  });

  it("still opens a terminal on a machine that refuses a GPU context", () => {
    mocks.webglConstruct.mockImplementationOnce(() => {
      throw new Error("WebGL is unavailable.");
    });

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const session = mount(document.createElement("div"), {
      interactive: false,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "ready\n",
    });

    expect(mocks.write).toHaveBeenCalledWith("ready\n", expect.any(Function));
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
    expect(() => session.dispose()).not.toThrow();
    expect(mocks.terminalDispose).toHaveBeenCalledOnce();
  });

  it("says so once when the GPU context is lost and the terminal falls back to DOM", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mount(document.createElement("div"), {
      interactive: false,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "",
    });
    const onLoss = mocks.webglOnContextLoss.mock.calls[0]?.[0] as (() => void) | undefined;
    onLoss?.();

    expect(warn).toHaveBeenCalledOnce();
    expect(mocks.webglDispose).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("appends replay deltas and resets only when retained history diverges", () => {
    const session = mount(document.createElement("div"), {
      interactive: false,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "first",
    });
    mocks.reset.mockClear();
    mocks.write.mockClear();

    session.setOutput("first second");
    expect(mocks.reset).not.toHaveBeenCalled();
    expect(mocks.write).toHaveBeenCalledWith(" second");

    mocks.reset.mockClear();
    mocks.write.mockClear();
    session.setOutput("replacement");
    expect(mocks.reset).toHaveBeenCalledOnce();
    expect(mocks.write).toHaveBeenCalledWith("replacement", expect.any(Function));

    mocks.reset.mockClear();
    mocks.write.mockClear();
    session.setOutput("replacement");
    expect(mocks.reset).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
    session.dispose();
  });

  it("answers the opening of a shell this view started, and replays a reattach unanswered", () => {
    mocks.parsers.length = 0;
    const deviceAttributes = (parser: FakeParser | undefined) => {
      const found = parser?.csi.find(
        (entry) => entry.id.final === "c" && entry.id.prefix === undefined,
      );
      if (found === undefined) throw new Error("no handler for device attributes");
      return found.handler([]) ? "silent" : "answers";
    };
    const session = mount(document.createElement("div"), {
      interactive: true,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "\u001b[c",
      outputIsOpening: true,
    });
    const parser = mocks.parsers[0];
    // A shell that just started still waits on its questions: they are live.
    expect(deviceAttributes(parser)).toBe("answers");
    session.replaceOutput?.("\u001b[c");
    expect(deviceAttributes(parser)).toBe("silent");
    (mocks.write.mock.calls.at(-1)?.[1] as (() => void) | undefined)?.();
    session.replaceOutput?.("\u001b[c", true);
    expect(deviceAttributes(parser)).toBe("answers");
    session.dispose();
  });

  it("answers no query a replay repeats, and of two views of one shell only the one last focused answers", () => {
    mocks.parsers.length = 0;
    const query = (parser: FakeParser | undefined, id: CsiId) => {
      const found = parser?.csi.find(
        (entry) =>
          entry.id.final === id.final &&
          entry.id.prefix === id.prefix &&
          entry.id.intermediates === id.intermediates,
      );
      if (found === undefined) throw new Error(`no handler for ${JSON.stringify(id)}`);
      // The engine answers a query whose hook returned false.
      return found.handler([]) ? "silent" : "answers";
    };
    const deviceAttributes = { final: "c" };
    const cursorReport = { final: "n" };
    const keyboardFlags = { prefix: "?", final: "u" };
    const first = document.createElement("div");
    const firstSession = mount(first, {
      interactive: true,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "\u001b[c\u001b[6n\u001b[?u",
      shellKey: () => "shell-1",
    });
    const firstParser = mocks.parsers[0];
    const replayed = mocks.write.mock.calls.at(-1)?.[1] as (() => void) | undefined;
    // While the output written on attach is still being read, its old
    // questions go unanswered, the keyboard query among them.
    expect(query(firstParser, deviceAttributes)).toBe("silent");
    expect(query(firstParser, cursorReport)).toBe("silent");
    query(firstParser, keyboardFlags);
    expect(firstParser?.input).not.toHaveBeenCalled();
    replayed?.();
    expect(query(firstParser, deviceAttributes)).toBe("answers");
    query(firstParser, keyboardFlags);
    expect(firstParser?.input).toHaveBeenCalledWith("\u001b[?0u", false);

    const second = document.createElement("div");
    const secondSession = mount(second, {
      interactive: true,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "",
      shellKey: () => "shell-1",
    });
    const secondParser = mocks.parsers[1];
    (mocks.write.mock.calls.at(-1)?.[1] as (() => void) | undefined)?.();
    expect(query(firstParser, deviceAttributes)).toBe("answers");
    expect(query(secondParser, deviceAttributes)).toBe("silent");

    second.dispatchEvent(new FocusEvent("focusin"));
    expect(query(firstParser, deviceAttributes)).toBe("silent");
    expect(query(secondParser, deviceAttributes)).toBe("answers");
    firstParser?.input.mockClear();
    query(firstParser, keyboardFlags);
    expect(firstParser?.input).not.toHaveBeenCalled();

    secondSession.dispose();
    expect(query(firstParser, deviceAttributes)).toBe("answers");
    firstSession.dispose();
  });

  it("lets a prompt's icons fall back to an installed Nerd Font after the chosen faces", () => {
    const family = withPromptIconFonts(
      "'JetBrains Mono', 'SF Mono', Menlo, 'Symbols Nerd Font Mono', monospace",
    );
    // The chosen faces lead, the Nerd Fonts follow, and the generic family stays last.
    expect(
      family.startsWith("'JetBrains Mono', 'SF Mono', Menlo, 'Symbols Nerd Font Mono', "),
    ).toBe(true);
    expect(family).toContain("'Hack Nerd Font Mono'");
    expect(family.endsWith(", monospace")).toBe(true);
    expect(family.match(/Symbols Nerd Font Mono/g)).toHaveLength(1);
  });

  it("projects terminal typography at mount and on live updates", () => {
    const element = document.createElement("div");
    const session = mount(element, {
      interactive: false,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "first",
      typography: {
        fontFamily: "JetBrains Mono",
        fontSize: 12,
        fontWeight: 300,
        lineHeight: 1.3,
        fontLigatures: true,
      },
    });

    expect(mocks.terminal).toHaveBeenCalledWith(
      expect.objectContaining({
        fontFamily: expect.stringMatching(/^JetBrains Mono, /),
        fontSize: 12,
        fontWeight: 300,
        lineHeight: 1.3,
      }),
    );
    session.setTypography?.({
      fontFamily: "SF Mono",
      fontSize: 13,
      fontWeight: 500,
      lineHeight: 1.5,
      fontLigatures: false,
    });
    expect(mocks.terminalOptions).toMatchObject({
      fontFamily: expect.stringMatching(/^SF Mono, /),
      fontSize: 13,
      fontWeight: 500,
      lineHeight: 1.5,
    });
    expect(element.style.fontVariantLigatures).toBe("none");
    session.dispose();
  });

  it("joins ligatures for the GPU renderer and rebuilds its atlas when they change", () => {
    const element = document.createElement("div");
    const typography = {
      fontFamily: "JetBrains Mono",
      fontSize: 12,
      fontWeight: 400,
      lineHeight: 1.2,
      fontLigatures: true,
    };
    const session = mount(element, {
      interactive: false,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "",
      typography,
    });
    // The joiner and the font features are in force before the atlas is built.
    expect(mocks.registerCharacterJoiner.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.webglConstruct.mock.invocationCallOrder[0] ?? 0,
    );
    expect(element.style.fontFeatureSettings).toBe('"calt" on');
    expect(ligatureRanges("a => b !== c")).toEqual([
      [2, 4],
      [7, 10],
    ]);

    session.setTypography?.({ ...typography, fontLigatures: false });
    expect(mocks.deregisterCharacterJoiner).toHaveBeenCalledWith(1);
    expect(element.style.fontFeatureSettings).toBe("normal");
    expect(mocks.webglDispose).toHaveBeenCalledOnce();
    expect(mocks.webglConstruct).toHaveBeenCalledTimes(2);
    session.dispose();
  });

  it("the prompt icon font is named after the person's fonts and loaded before the terminal opens", async () => {
    // It follows every face the person chose and comes before the generic family.
    expect(withPromptIconFonts("'Fira Code', monospace")).toMatch(
      /^'Fira Code', 'Symbols Nerd Font Mono', .*, monospace$/,
    );

    let finishLoading: (() => void) | undefined;
    const faces: Array<{ readonly family: string; readonly source: string }> = [];
    vi.stubGlobal(
      "FontFace",
      vi.fn(function FontFaceMock(family: string, source: string) {
        faces.push({ family, source });
        return { load: () => new Promise<void>((resolve) => (finishLoading = resolve)) };
      }),
    );
    const add = vi.fn();
    let loaded = false;
    const loading = loadPromptIconFont({ add }).then(() => (loaded = true));
    expect(faces).toEqual([
      {
        family: "Symbols Nerd Font Mono",
        source: expect.stringMatching(/SymbolsNerdFontMono-Regular.*\.woff2.*format\("woff2"\)$/),
      },
    ]);
    expect(add).toHaveBeenCalledOnce();
    await Promise.resolve();
    // A terminal waits for the face: the engine measures its cells once.
    expect(loaded).toBe(false);
    finishLoading?.();
    await loading;
    expect(loaded).toBe(true);
    vi.unstubAllGlobals();
  });

  it("paints the terminal from the theme's projection instead of xterm's stock palette", () => {
    const session = mount(document.createElement("div"), {
      colors: darkColors,
      interactive: false,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "",
    });

    expect(mocks.terminal).toHaveBeenCalledWith(
      expect.objectContaining({
        minimumContrastRatio: 4.5,
        theme: expect.objectContaining({
          background: "#141519",
          foreground: "#e3e5ea",
          black: "#0e0f12",
          red: "#d95778",
          brightBlack: "#8d919c",
        }),
      }),
    );
    session.dispose();
  });

  it("draws the terminal's scrollbar thumb in the theme roles a pane's takes, and follows a live switch", () => {
    const session = mount(document.createElement("div"), {
      colors: darkColors,
      interactive: false,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "",
    });

    expect(mocks.terminal).toHaveBeenCalledWith(
      expect.objectContaining({
        theme: expect.objectContaining({
          scrollbarSliderBackground: "#44464f",
          scrollbarSliderHoverBackground: "#8b8e99",
          scrollbarSliderActiveBackground: "#8b8e99",
        }),
      }),
    );
    // Narrowing the lane would take the engine's overview ruler, which stops
    // the terminal opening where its canvas has no 2D context.
    expect(mocks.terminal).not.toHaveBeenCalledWith(
      expect.objectContaining({ overviewRuler: expect.anything() }),
    );

    session.setColors?.(lightColors);
    expect(mocks.terminalOptions).toMatchObject({
      theme: expect.objectContaining({
        scrollbarSliderBackground: "#b9bdc7",
        scrollbarSliderHoverBackground: "#6c717d",
        scrollbarSliderActiveBackground: "#6c717d",
      }),
    });
    session.dispose();
  });

  it("repaints an open terminal on a live light/dark or contrast switch", () => {
    const session = mount(document.createElement("div"), {
      colors: darkColors,
      interactive: false,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "",
    });

    session.setColors?.(
      resolveTerminalColorProjection(
        { mode: "light", tokens: DEFAULT_LIGHT_TOKENS },
        { increasedContrast: true },
      ),
    );
    expect(mocks.terminalOptions).toMatchObject({
      minimumContrastRatio: 7,
      theme: expect.objectContaining({
        background: "#ffffff",
        foreground: "#0e0f11",
        black: "#0e0f11",
        white: "#f0f1f4",
      }),
    });
    expect(mocks.terminal).toHaveBeenCalledOnce();
    session.dispose();
  });

  it("keeps the Glass plate under the terminal when the theme switches live", () => {
    const shell = document.createElement("div");
    shell.className = "shell--material-translucent";
    const element = document.createElement("div");
    shell.append(element);
    const session = mount(element, {
      colors: darkColors,
      interactive: false,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "",
    });

    session.setColors?.(lightColors);
    // The light ground with 12% of the light ink, not the bare ground.
    expect(mocks.terminalOptions).toMatchObject({
      theme: expect.objectContaining({ background: "#e5e6e7", cursorAccent: "#e5e6e7" }),
    });
    session.dispose();
  });

  it("moves an open terminal onto the Glass plate and back when the sidebar material changes", async () => {
    const shell = document.createElement("div");
    shell.className = "shell shell--material-opaque";
    const element = document.createElement("div");
    shell.append(element);
    document.body.append(shell);
    const session = mount(element, {
      colors: darkColors,
      interactive: false,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "",
    });
    expect(mocks.terminal).toHaveBeenCalledWith(
      expect.objectContaining({ theme: expect.objectContaining({ background: "#141519" }) }),
    );

    // The host answers after mount: the shell turns Glass with no theme change.
    shell.className = "shell shell--material-translucent";
    await Promise.resolve();
    expect(mocks.terminalOptions).toMatchObject({
      theme: expect.objectContaining({ background: "#2d2e32", cursorAccent: "#2d2e32" }),
    });

    // The live colours are kept: a later material switch does not bring back
    // the theme the terminal was mounted with.
    session.setColors?.(lightColors);
    shell.className = "shell shell--material-opaque";
    await Promise.resolve();
    expect(mocks.terminalOptions).toMatchObject({
      theme: expect.objectContaining({ background: "#ffffff", cursorAccent: "#ffffff" }),
    });

    session.dispose();
    shell.className = "shell shell--material-translucent";
    await Promise.resolve();
    expect(mocks.terminalOptions).toMatchObject({
      theme: expect.objectContaining({ background: "#ffffff" }),
    });
    shell.remove();
  });

  it("moves an open terminal onto the Glass plate when a window with only its sidebar see-through turns its workspace to Glass", async () => {
    const shell = document.createElement("div");
    shell.className = "shell shell--sidebar-translucent";
    const element = document.createElement("div");
    shell.append(element);
    document.body.append(shell);
    const session = mount(element, {
      colors: darkColors,
      interactive: false,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "",
    });
    expect(mocks.terminal).toHaveBeenCalledWith(
      expect.objectContaining({ theme: expect.objectContaining({ background: "#141519" }) }),
    );

    shell.className = "shell shell--material-translucent";
    await Promise.resolve();
    expect(mocks.terminalOptions).toMatchObject({
      theme: expect.objectContaining({ background: "#2d2e32", cursorAccent: "#2d2e32" }),
    });
    session.dispose();
    shell.remove();
  });

  it("drops the Glass plate from an open terminal when reduced transparency is turned on", async () => {
    const shell = document.createElement("div");
    shell.className = "shell shell--material-translucent";
    const element = document.createElement("div");
    shell.append(element);
    document.body.append(shell);
    const session = mount(element, {
      colors: darkColors,
      interactive: false,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "",
    });
    session.setColors?.(darkColors);
    expect(mocks.terminalOptions).toMatchObject({
      theme: expect.objectContaining({ background: "#2d2e32" }),
    });

    document.documentElement.dataset.octantReducedTransparency = "true";
    await Promise.resolve();
    expect(mocks.terminalOptions).toMatchObject({
      theme: expect.objectContaining({ background: "#141519" }),
    });
    session.dispose();
    delete document.documentElement.dataset.octantReducedTransparency;
    shell.remove();
  });

  it("paints the stylesheet's dark default when no theme reaches the terminal", () => {
    const session = mount(document.createElement("div"), {
      interactive: false,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "",
    });

    expect(mocks.terminal).toHaveBeenCalledWith(
      expect.objectContaining({
        theme: expect.objectContaining({ background: "#141519", foreground: "#e3e5ea" }),
      }),
    );
    session.dispose();
  });

  it("writes appended output directly without resetting and resets only on replacement", () => {
    const session = mount(document.createElement("div"), {
      interactive: false,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "",
    });
    mocks.write.mockClear();
    mocks.reset.mockClear();

    session.appendOutput?.("");
    session.appendOutput?.("chunk-1\n");
    session.appendOutput?.("chunk-2\n");
    expect(mocks.reset).not.toHaveBeenCalled();
    expect(mocks.write.mock.calls).toEqual([["chunk-1\n"], ["chunk-2\n"]]);

    session.replaceOutput?.("reset\n");
    expect(mocks.reset).toHaveBeenCalledTimes(1);
    expect(mocks.write).toHaveBeenLastCalledWith("reset\n", expect.any(Function));

    session.replaceOutput?.("");
    expect(mocks.reset).toHaveBeenCalledTimes(2);
    expect(mocks.write).toHaveBeenCalledTimes(3);

    // Invalidates legacy prefix tracking when direct chunks were written so a
    // fallback setOutput resets cleanly instead of slicing against stale text.
    session.appendOutput?.("live\n");
    session.setOutput("replacement\n");
    expect(mocks.reset).toHaveBeenCalledTimes(3);
    expect(mocks.write).toHaveBeenLastCalledWith("replacement\n", expect.any(Function));

    session.dispose();
  });

  it("clears output via terminal.clear without resetting modes and routes paste through terminal.paste only while interactive", () => {
    const session = mount(document.createElement("div"), {
      interactive: true,
      onData: vi.fn(),
      onResize: vi.fn(),
      output: "hello\n",
    });
    mocks.clear.mockClear();
    mocks.paste.mockClear();
    mocks.reset.mockClear();

    session.clear?.();
    expect(mocks.clear).toHaveBeenCalledOnce();
    expect(mocks.reset).not.toHaveBeenCalled();

    session.paste?.("line 1\nline 2");
    expect(mocks.paste).toHaveBeenCalledWith("line 1\nline 2");

    session.setInteractive(false);
    mocks.paste.mockClear();
    session.paste?.("blocked");
    expect(mocks.paste).not.toHaveBeenCalled();

    session.dispose();
  });
});

describe("terminal clipboard writes", () => {
  const writeText = vi.fn<(text: string) => Promise<void>>();
  const readText = vi.fn();
  const onData = vi.fn();
  const copy = "\u001b]52;c;Y29weQ==\u0007";
  const cleanups: Array<() => void> = [];

  beforeEach(() => {
    vi.stubGlobal("navigator", { clipboard: { writeText, readText } });
    writeText.mockReset().mockResolvedValue(undefined);
    readText.mockClear();
    onData.mockClear();
  });

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    expect(readText).not.toHaveBeenCalled();
    expect(onData).not.toHaveBeenCalled();
  });

  function view() {
    const host = document.createElement("div");
    document.body.append(host);
    const session = mount(host, { interactive: true, onData, onResize: vi.fn(), output: copy });
    const input = host.querySelector("textarea");
    if (input === null) throw new Error("Missing terminal input");
    const dispose = () => {
      session.dispose();
      host.remove();
    };
    cleanups.push(dispose);
    return {
      input,
      session,
      live: (chunk: string) => session.appendOutput?.(chunk, "live"),
      parser: mocks.parsers.at(-1),
    };
  }

  it("copies UTF-8 from the focused terminal across frame boundaries, with BEL or ST", async () => {
    const first = view();
    const second = view();
    first.input.focus();
    second.live(copy);
    for (const char of "before\u001b]52;;8J+YgAo=\u001b\\after") first.live(char);
    expect(writeText).toHaveBeenCalledExactlyOnceWith("😀\n");
    await Promise.resolve();
    second.input.focus();
    first.live(copy);
    second.live(copy);
    expect(writeText.mock.calls).toEqual([["😀\n"], ["copy"]]);
  });

  it("consumes queries and ignores history, including an opening or a split across replay", () => {
    const { input, session, live, parser } = view();
    input.focus();
    expect(parser?.osc.get(52)?.("c;?")).toBe(true);
    expect(parser?.osc.get(52)?.("c;Y29weQ==")).toBe(true);
    live("\u001b]52;c;?\u0007");
    session.setOutput(copy + copy);
    session.replaceOutput?.(copy);
    session.replaceOutput?.(copy, true);
    session.appendOutput?.(copy, "history");
    session.appendOutput?.(copy.slice(0, 5), "history");
    live(copy.slice(5));
    live(copy.slice(0, -1));
    session.appendOutput?.("", "history");
    live("\u0007");
    expect(writeText).not.toHaveBeenCalled();
    expect(parser?.input).not.toHaveBeenCalled();
  });

  it("forgets a partial copy on blur, clear, replacement, read-only mode or disposal", () => {
    const { input, session, live, parser } = view();
    input.focus();
    for (const interrupt of [
      () => input.blur(),
      () => window.dispatchEvent(new Event("blur")),
      () => document.dispatchEvent(new Event("visibilitychange")),
      () => session.clear?.(),
      () => session.replaceOutput?.(""),
      () => session.setInteractive(false),
    ]) {
      live(copy.slice(0, -1));
      interrupt();
      input.focus();
      session.setInteractive(true);
      live("\u0007");
    }
    session.setInteractive(false);
    live(copy);
    session.setInteractive(true);
    vi.spyOn(document, "hasFocus").mockReturnValueOnce(false);
    live(copy);
    vi.spyOn(document, "visibilityState", "get").mockReturnValueOnce("hidden");
    live(copy);
    cleanups.pop()?.();
    expect(parser?.osc.has(52)).toBe(false);
    live(copy);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("rejects bad delimiters, other selections, empty, malformed, binary and oversized data", () => {
    const { input, live } = view();
    input.focus();
    for (const payload of [
      "p;YQ==",
      "c;",
      "c;?",
      "c;YQ",
      "c;Y Q==",
      "c;YR==",
      "c;YQ==;",
      "c;!!!!",
      "c;/w==",
      "c;YQA=",
      "c;Y\nQ==",
      // The same encoded length as 32 KiB, but one byte too many after decoding.
      "c;" + btoa("x".repeat(32_769)),
    ])
      live("\u001b]52;" + payload + "\u0007");
    live("\u001b]52;c;YQ==\u001b[0m");
    live("\u001b]52;c;" + "A".repeat(100_000));
    live("\u0007");
    expect(writeText).not.toHaveBeenCalled();

    const atLimit = "x".repeat(32_768);
    live("\u009d52;c;" + btoa(atLimit) + "\u009c");
    expect(writeText).toHaveBeenCalledExactlyOnceWith(atLimit);
  });

  it.each(["\u0007", "\u001b\\"])(
    "drops a second prefix in the chunk that starts a write (%j)",
    async (end) => {
      const { input, live } = view();
      input.focus();
      const held = Promise.withResolvers<void>();
      writeText.mockReturnValueOnce(held.promise);
      live(copy.slice(0, -1) + end + "\u001b]52;c;bmV4dA==");
      held.resolve();
      await held.promise;
      live("\u0007");
      expect(writeText).toHaveBeenCalledExactlyOnceWith("copy");
      live(copy);
      expect(writeText).toHaveBeenCalledTimes(2);
    },
  );

  it("never queues or retries a refused write and keeps accepting new requests", async () => {
    const { input, live } = view();
    input.focus();
    const denied = new Error("private");
    writeText.mockRejectedValueOnce(denied).mockImplementationOnce(() => {
      throw denied;
    });
    live(copy);
    live(copy);
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledTimes(1);
    live(copy);
    live(copy);
    expect(writeText).toHaveBeenCalledTimes(3);
    await Promise.resolve();
    vi.stubGlobal("navigator", {});
    live(copy);
  });
});

import { DEFAULT_LIGHT_TOKENS, contrastRatio, mixHex } from "@octant/theme";
import { dimTerminalInk, resolveTerminalColorProjection } from "@octant/theme/terminal-colors";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mount } from "./xtermRuntime";
import type { XtermAdapterSession } from "./XtermTerminalAdapter";

const light = resolveTerminalColorProjection({ mode: "light", tokens: DEFAULT_LIGHT_TOKENS });
const dark = resolveTerminalColorProjection({ mode: "dark", tokens: {} });
const DIM = "\u001b[2m";
const sessions: XtermAdapterSession[] = [];

// The engine is the real one: what is tested is that it draws the ink given to it.
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(8 * 32);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(16);
  vi.spyOn(WebglAddon.prototype, "activate").mockImplementation(() => {});
});

afterEach(() => {
  for (const session of sessions.splice(0)) session.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function open(output: string) {
  const host = document.createElement("div");
  document.body.append(host);
  const opened = vi.spyOn(Terminal.prototype, "open");
  const session = mount(host, {
    colors: light,
    interactive: false,
    onData: vi.fn(),
    onResize: vi.fn(),
    output,
  });
  sessions.push(session);
  const terminal = opened.mock.contexts.at(-1);
  if (!(terminal instanceof Terminal)) throw new Error("Terminal did not open");
  return { host, session, terminal };
}

/** What a program prints to change one of the terminal's own colours. */
const setColor = (index: number, color: string) => `\u001b]4;${String(index)};${color}\u0007`;

const hex = (css: string) =>
  `#${(css.match(/\d+/g) ?? [])
    .slice(0, 3)
    .map((part) => Number(part).toString(16).padStart(2, "0"))
    .join("")}`;

/** The dim cells as drawn: a see-through ink is painted over its ground, and a cell without one stands on the page. */
const drawn = (host: HTMLElement, page: string) =>
  [...host.querySelectorAll<HTMLElement>(".xterm-dim")].map((cell) => {
    const { color, backgroundColor } = getComputedStyle(cell);
    const opacity = (css: string) => Number(css.match(/[\d.]+/g)?.[3] ?? 1);
    const ground = opacity(backgroundColor) === 0 ? page : hex(backgroundColor);
    return { ink: mixHex(ground, hex(color), opacity(color)), ground };
  });

it("draws dim text in a readable ink where cells are drawn as page elements, and follows a theme switch", async () => {
  const { host, session } = open(`${DIM}(14 tests) ${DIM}\u001b[32mpassed\u001b[0m`);
  const inks = () =>
    [...host.querySelectorAll<HTMLElement>(".xterm-dim")].map((cell) =>
      hex(getComputedStyle(cell).color),
    );
  await vi.waitFor(() => expect(inks()).toHaveLength(2));
  for (const ink of inks()) expect(contrastRatio(ink, "#ffffff")).toBeGreaterThanOrEqual(4.5);
  session.setColors?.(dark);
  await vi.waitFor(() => {
    expect(inks()).toHaveLength(2);
    for (const ink of inks()) {
      expect(contrastRatio(ink, dark.palette.background)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

it("keeps the colour of dim text, and reads it against the colour it stands on, where cells are drawn as page elements", async () => {
  const cell = (codes: string) => `\u001b[2;${codes}mtext\u001b[0m `;
  // Orange, blue, grey, and a yellow so pale on a white page that the engine
  // writes its ink on the cell itself.
  const own = ["#ff8700", "#00afff", "#8a8a8a", "#ffff00"];
  // Reverse video, also over a ground of its own, and plain text on a grey as
  // strong as the page's dim ink.
  const standing = ["7", "7;32", "7;38;5;22", "7;38;5;208", "7;44", "7;48;5;102", "48;5;244"];
  const { host, session } = open(
    ["38;5;208", "38;5;39", "38;5;245", "38;5;226", ...standing].map(cell).join(""),
  );
  const reads = (page: string) =>
    vi.waitFor(() => {
      const cells = drawn(host, page);
      expect(cells.slice(0, own.length).map(({ ink }) => ink)).toEqual(
        own.map((color) => dimTerminalInk(color, page)),
      );
      expect(cells).toHaveLength(own.length + standing.length);
      for (const { ink, ground } of cells.slice(own.length)) {
        expect(contrastRatio(ink, ground)).toBeGreaterThanOrEqual(4.5);
      }
    });
  await reads(light.palette.background);
  session.setColors?.(dark);
  await reads(dark.palette.background);
});

it("keeps dim text in one colour visible on another where cells are drawn as page elements", async () => {
  // Each of the first sixteen on three of the others, then pairs from all over the 256.
  const pairs = [
    ...[1, 6, 8].flatMap((step) =>
      Array.from({ length: 16 }, (_, ink) => [ink, (ink + step) % 16] as const),
    ),
    ...Array.from({ length: 48 }, (_, n) => [(n * 37) % 256, (n * 59 + 16) % 256] as const),
  ];
  // And on a true colour, also without an ink and in reverse video.
  const red = "48;2;200;60;60";
  const onRed = [`37;${red}`, `38;5;250;${red}`, red, "7;38;2;200;60;60"];
  const { host, session } = open(
    [...pairs.map(([ink, ground]) => `38;5;${String(ink)};48;5;${String(ground)}`), ...onRed]
      .map((codes) => `\u001b[2;${codes}mx\u001b[0m`)
      .join(""),
  );
  const stands = (page: string) =>
    vi.waitFor(() => {
      const cells = drawn(host, page);
      expect(cells).toHaveLength(pairs.length + onRed.length);
      // Half of what text needs: from there the engine lifts an ink itself.
      const faint = cells.filter(({ ink, ground }) => contrastRatio(ink, ground) < 2.25);
      expect(faint).toEqual([]);
    });
  await stands(light.palette.background);
  session.setColors?.(dark);
  await stands(dark.palette.background);
});

it("takes the colours a program has set, and the engine's own again after a theme switch, where cells are drawn as page elements", async () => {
  const { host, session } = open(
    `${setColor(20, "rgb:b8/b8/b8")}${setColor(1, "rgb:ab/46/42")}${DIM}\u001b[38;5;20mgrey${DIM}\u001b[31mred\u001b[0m`,
  );
  const inks = (page: string) => drawn(host, page).map(({ ink }) => ink);
  await vi.waitFor(() =>
    expect(inks(light.palette.background)).toEqual(
      ["#b8b8b8", "#ab4642"].map((color) => dimTerminalInk(color, light.palette.background)),
    ),
  );
  session.setColors?.(dark);
  await vi.waitFor(() =>
    expect(inks(dark.palette.background)).toEqual(
      ["#0000d7", dark.palette.red].map((color) => dimTerminalInk(color, dark.palette.background)),
    ),
  );
});

it("keeps each terminal's own colours in dim text beside one with others, where cells are drawn as page elements", async () => {
  const red = `${DIM}\u001b[31mred\u001b[0m`;
  const page = light.palette.background;
  const first = open(`${setColor(1, "rgb:ab/46/42")}${red}`);
  const second = open(`${setColor(1, "rgb:00/70/20")}${red}`);
  const third = open(red);
  await vi.waitFor(() =>
    expect(
      [first, second, third].map(({ host }) => drawn(host, page).map(({ ink }) => ink)),
    ).toEqual(
      ["#ab4642", "#007020", light.palette.red].map((color) => [dimTerminalInk(color, page)]),
    ),
  );
});

/** What the engine's GPU renderer asks for the ink of a dim cell, and hands to the atlas it draws letters in. */
interface DimInkCache {
  readonly getColor: (bg: number, fg: number) => { readonly css: string };
}
const DIM_FLAG = 0x8000000;
const engineTheme = (terminal: Terminal): EngineTheme =>
  Reflect.get(terminal, "_core")._themeService;
interface EngineTheme {
  readonly colors: { readonly halfContrastCache: DimInkCache };
  readonly onChangeColors: (listener: () => void) => unknown;
}

it("answers for a shared atlas in the colours it was made in, after a program has set others in one terminal", async () => {
  const { session, terminal } = open("");
  const theme = engineTheme(terminal);
  const page = light.palette.background;
  const red = (cache: DimInkCache) => cache.getColor(DIM_FLAG, 0x1000001).css;
  // The renderer takes the cache when it starts and each time the colours change.
  const taken = [theme.colors.halfContrastCache];
  theme.onChangeColors(() => taken.push(theme.colors.halfContrastCache));
  session.appendOutput?.(setColor(1, "rgb:00/70/20"), "live");
  await vi.waitFor(() => expect(taken).toHaveLength(2));
  session.setColors?.(dark);
  expect(taken.map(red)).toEqual([
    dimTerminalInk(light.palette.red, page),
    dimTerminalInk("#007020", page),
    dimTerminalInk(dark.palette.red, dark.palette.background),
  ]);
});

it("answers the GPU renderer with a readable ink for a dim cell, also in reverse video", () => {
  const { terminal } = open("");
  const cache = engineTheme(terminal).colors.halfContrastCache;
  const ink = (bg: number, fg: number): string => cache.getColor(bg, fg).css;
  const page = light.palette.background;
  expect(contrastRatio(ink(DIM_FLAG, 0), page)).toBeGreaterThanOrEqual(4.5);
  // Quieter than the ink of normal text.
  expect(contrastRatio(ink(DIM_FLAG, 0), page)).toBeLessThan(
    contrastRatio(light.palette.foreground, page),
  );
  // Palette yellow, a true colour, and reverse video, whose ground is the ink.
  expect(contrastRatio(ink(DIM_FLAG, 0x1000003), page)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(ink(DIM_FLAG, 0x3cccccc), page)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(ink(DIM_FLAG, 0x4000000), light.palette.foreground)).toBeGreaterThanOrEqual(
    4.5,
  );
});

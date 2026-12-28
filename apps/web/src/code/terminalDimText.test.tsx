import { DEFAULT_LIGHT_TOKENS, contrastRatio } from "@octant/theme";
import { resolveTerminalColorProjection } from "@octant/theme/terminal-colors";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mount } from "./xtermRuntime";
import type { XtermAdapterSession } from "./XtermTerminalAdapter";

const light = resolveTerminalColorProjection({ mode: "light", tokens: DEFAULT_LIGHT_TOKENS });
const dark = resolveTerminalColorProjection({ mode: "dark", tokens: {} });
const DIM = "\u001b[2m";
let session: XtermAdapterSession | undefined;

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
  session?.dispose();
  session = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function open(output: string) {
  const host = document.createElement("div");
  document.body.append(host);
  const opened = vi.spyOn(Terminal.prototype, "open");
  session = mount(host, {
    colors: light,
    interactive: false,
    onData: vi.fn(),
    onResize: vi.fn(),
    output,
  });
  const terminal = opened.mock.contexts[0];
  if (!(terminal instanceof Terminal)) throw new Error("Terminal did not open");
  return { host, terminal };
}

const hex = (css: string) =>
  `#${(css.match(/\d+/g) ?? [])
    .slice(0, 3)
    .map((part) => Number(part).toString(16).padStart(2, "0"))
    .join("")}`;

it("draws dim text in a readable ink where cells are drawn as page elements, and follows a theme switch", async () => {
  const { host } = open(`${DIM}(14 tests) ${DIM}\u001b[32mpassed\u001b[0m`);
  const inks = () =>
    [...host.querySelectorAll<HTMLElement>(".xterm-dim")].map((cell) =>
      hex(getComputedStyle(cell).color),
    );
  await vi.waitFor(() => expect(inks()).toHaveLength(2));
  for (const ink of inks()) expect(contrastRatio(ink, "#ffffff")).toBeGreaterThanOrEqual(4.5);
  session?.setColors?.(dark);
  await vi.waitFor(() => {
    expect(inks()).toHaveLength(2);
    for (const ink of inks()) {
      expect(contrastRatio(ink, dark.palette.background)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

it("answers the GPU renderer with a readable ink for a dim cell, also in reverse video", () => {
  const { terminal } = open("");
  const cache: unknown = Reflect.get(terminal, "_core")._themeService.colors.halfContrastCache;
  const ink = (bg: number, fg: number): string =>
    (cache as { getColor: (bg: number, fg: number) => { css: string } }).getColor(bg, fg).css;
  const DIM_FLAG = 0x8000000;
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

import { describe, expect, it, vi } from "vitest";
import {
  UNAVAILABLE_WINDOW_GLASS,
  applyWindowMaterial,
  loadWindowGlass,
  windowGlassFrom,
  type MaterialWindow,
} from "./windowGlass";

const handle = Buffer.alloc(8);

function fakeModule(overrides: Record<string, unknown> = {}) {
  return {
    available: vi.fn(() => true),
    attach: vi.fn((_handle: Buffer): unknown => ({ status: "attached" })),
    detach: vi.fn((_handle: Buffer): unknown => ({ status: "detached" })),
    ...overrides,
  };
}

describe("loading the window glass module", () => {
  it("never loads it off macOS", () => {
    const load = vi.fn(() => fakeModule());
    expect(loadWindowGlass("win32", load)).toBe(UNAVAILABLE_WINDOW_GLASS);
    expect(loadWindowGlass("linux", load)).toBe(UNAVAILABLE_WINDOW_GLASS);
    expect(load).not.toHaveBeenCalled();
  });

  it("reads a module that will not load as glass being unavailable, and says why", () => {
    const lines: string[] = [];
    const glass = loadWindowGlass(
      "darwin",
      () => {
        throw new Error("Cannot find module '/x/native/octant-window-glass.node'\nstack");
      },
      (line) => lines.push(line),
    );
    expect(glass.available).toBe(false);
    expect(glass.attach(handle)).toBe(false);
    expect(lines).toEqual([
      "[octant] window glass module did not load: Cannot find module '/x/native/octant-window-glass.node'",
    ]);
  });

  it.each<readonly [string, unknown]>([
    ["nothing", undefined],
    ["a module missing detach", { available: (): boolean => true, attach: (): unknown => ({}) }],
    [
      "a module whose availability throws",
      fakeModule({
        available: (): boolean => {
          throw new Error("AppKit");
        },
      }),
    ],
    ["a macOS before 26", fakeModule({ available: () => false })],
  ])("treats %s as unavailable", (_name, loaded) => {
    expect(windowGlassFrom(loaded)).toBe(UNAVAILABLE_WINDOW_GLASS);
  });

  it("counts glass as attached only when the module says so, and never throws", () => {
    const module = fakeModule();
    const glass = windowGlassFrom(module);
    expect(glass.available).toBe(true);
    expect(glass.attach(handle)).toBe(true);
    expect(module.attach).toHaveBeenCalledWith(handle);

    module.attach.mockReturnValueOnce({ status: "unavailable" });
    expect(glass.attach(handle)).toBe(false);
    module.attach.mockImplementationOnce(() => {
      throw new Error("AppKit");
    });
    expect(glass.attach(handle)).toBe(false);
    module.detach.mockImplementationOnce(() => {
      throw new Error("gone");
    });
    expect(() => glass.detach(handle)).not.toThrow();
  });
});

function fakeWindow() {
  const calls: string[] = [];
  const window: MaterialWindow = {
    getNativeWindowHandle: () => handle,
    setVibrancy: (vibrancy) => calls.push(`vibrancy ${vibrancy}`),
    setBackgroundColor: (color) => calls.push(`background ${color}`),
    setBackgroundMaterial: (material) => calls.push(`material ${material}`),
  };
  return { window, calls };
}

describe("applying a window material", () => {
  it("drops vibrancy before attaching glass on macOS", () => {
    const module = fakeModule();
    const { window, calls } = fakeWindow();
    expect(applyWindowMaterial(window, "glass", "darwin", windowGlassFrom(module))).toBe(true);
    expect(calls).toEqual(["vibrancy null"]);
    expect(module.attach).toHaveBeenCalledOnce();
  });

  it("answers false when glass will not attach, leaving the window with no material", () => {
    const { window, calls } = fakeWindow();
    expect(applyWindowMaterial(window, "glass", "darwin", UNAVAILABLE_WINDOW_GLASS)).toBe(false);
    expect(calls).toEqual(["vibrancy null"]);
  });

  it("takes glass away before falling back to vibrancy or opaque", () => {
    const module = fakeModule();
    const glass = windowGlassFrom(module);
    const { window, calls } = fakeWindow();
    applyWindowMaterial(window, "sidebar", "darwin", glass);
    applyWindowMaterial(window, null, "darwin", glass);
    expect(module.detach).toHaveBeenCalledTimes(2);
    expect(calls).toEqual(["vibrancy sidebar", "vibrancy null"]);
  });

  it("sets Mica before clearing the background, and the opaque frame before removing it", () => {
    const { window, calls } = fakeWindow();
    applyWindowMaterial(window, "mica", "win32", UNAVAILABLE_WINDOW_GLASS);
    applyWindowMaterial(window, null, "win32", UNAVAILABLE_WINDOW_GLASS);
    expect(calls).toEqual([
      "material mica",
      "background #00000000",
      "background #101013",
      "material none",
    ]);
  });

  it("touches nothing on Linux", () => {
    const { window, calls } = fakeWindow();
    expect(applyWindowMaterial(window, null, "linux", UNAVAILABLE_WINDOW_GLASS)).toBe(true);
    expect(calls).toEqual([]);
  });
});

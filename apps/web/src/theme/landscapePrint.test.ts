import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { printLandscape, type LandscapePrint } from "./landscape";
import { drawLandscape, fillWithLandscape } from "./landscapePrint";

vi.mock("./landscape", () => ({
  printLandscape: vi.fn(({ width, height, cell }: LandscapePrint) => {
    const [columns, rows] = [width / cell, height / cell];
    return { columns, rows, rgba: new Uint8ClampedArray(columns * rows * 4) };
  }),
}));

const RIDGES: LandscapePrint = {
  kind: "ridges",
  pose: "low",
  dark: true,
  grey: false,
  width: 90,
  height: 30,
  composed: 30,
  cell: 3,
  levels: 8,
};

let resized: (() => void) | undefined;
let watching = false;
const put = vi.fn();

beforeEach(() => {
  vi.stubGlobal(
    "ImageData",
    class {
      constructor(
        readonly data: Uint8ClampedArray,
        readonly width: number,
        readonly height: number,
      ) {}
    },
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {
        watching = true;
      }
      disconnect() {
        watching = false;
      }
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    putImageData: put,
  } as unknown as GPUCanvasContext);
});

afterEach(() => {
  vi.mocked(printLandscape).mockClear();
  put.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("drawLandscape", () => {
  it("draws one canvas pixel to a dot, and works the same picture out once", () => {
    const [one, other] = [document.createElement("canvas"), document.createElement("canvas")];
    expect(drawLandscape(one, RIDGES)).toBe(true);
    expect(drawLandscape(other, { ...RIDGES })).toBe(true);
    expect([one.width, one.height, other.width, other.height]).toEqual([30, 10, 30, 10]);
    expect(put).toHaveBeenCalledTimes(2);
    expect(printLandscape).toHaveBeenCalledOnce();
    // Another scheme is another picture.
    drawLandscape(one, { ...RIDGES, dark: false });
    expect(printLandscape).toHaveBeenCalledTimes(2);
  });

  it("keeps the pictures a window has in use, and forgets the oldest", () => {
    const canvas = document.createElement("canvas");
    const at = (width: number) => drawLandscape(canvas, { ...RIDGES, kind: "dunes", width });
    for (const width of [30, 60, 90, 120, 150, 180]) at(width);
    vi.mocked(printLandscape).mockClear();
    // Drawn again, the first is the newest.
    at(30);
    expect(printLandscape).not.toHaveBeenCalled();
    at(210);
    at(30);
    expect(printLandscape).toHaveBeenCalledOnce();
    at(60);
    expect(printLandscape).toHaveBeenCalledTimes(2);
  });

  it("says so where the browser gives nothing to draw on", () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    expect(drawLandscape(document.createElement("canvas"), RIDGES)).toBe(false);
    expect(printLandscape).not.toHaveBeenCalled();
  });
});

describe("fillWithLandscape", () => {
  const FJORD = { kind: "fjord", strength: 0.6, grey: false } as const;
  const EFFECT = { kind: "dither", cell: 5, levels: 8 } as const;

  /** A canvas in a box of this size, in the window or in one of Settings' samples. */
  function ground(size: { width: number; height: number }, sample = false) {
    document.body.innerHTML = `<div ${sample ? "data-octant-ground-sample" : ""}><div class="app-backdrop"><canvas></canvas></div></div>`;
    const canvas = document.querySelector("canvas")!;
    vi.spyOn(canvas.parentElement!, "clientWidth", "get").mockImplementation(() => size.width);
    vi.spyOn(canvas.parentElement!, "clientHeight", "get").mockImplementation(() => size.height);
    return canvas;
  }
  const asked = () => vi.mocked(printLandscape).mock.lastCall?.[0];

  it("fills its box in whole dots, with the land in the lower half and sky over it", () => {
    const canvas = ground({ width: 1001, height: 798 });
    fillWithLandscape(canvas, FJORD, EFFECT, true);
    expect(asked()).toMatchObject({
      kind: "fjord",
      pose: "whole",
      dark: true,
      width: 1005,
      height: 800,
      composed: 440,
      sky: 360,
      cell: 5,
    });
    expect([canvas.style.width, canvas.style.height]).toEqual(["1005px", "800px"]);
    expect(canvas.style.getPropertyValue("--oct-scenery-strength")).toBe("0.6");
    expect(canvas.dataset["ready"]).toBe("true");
  });

  it("composes a sample for its own small frame, in small dots", () => {
    fillWithLandscape(ground({ width: 104, height: 64 }, true), FJORD, EFFECT, false);
    expect(asked()).toMatchObject({ dark: false, height: 64, composed: 64, sky: 0, cell: 2 });
  });

  it("draws again once its box has come to rest at another size, and leaves nothing behind", () => {
    vi.useFakeTimers();
    const size = { width: 500, height: 400 };
    const canvas = ground(size);
    const stop = fillWithLandscape(canvas, FJORD, EFFECT, true);
    expect(printLandscape).toHaveBeenCalledOnce();
    size.width = 600;
    resized?.();
    vi.advanceTimersByTime(60);
    size.width = 700;
    resized?.();
    vi.advanceTimersByTime(200);
    expect(printLandscape).toHaveBeenCalledTimes(2);
    expect(asked()).toMatchObject({ width: 700 });

    resized?.();
    stop();
    vi.advanceTimersByTime(200);
    expect(printLandscape).toHaveBeenCalledTimes(2);
    expect(watching).toBe(false);
    expect(canvas.hasAttribute("style")).toBe(false);
    expect(canvas.dataset["ready"]).toBeUndefined();
  });

  it("waits for a box with room in it", () => {
    const canvas = ground({ width: 0, height: 400 });
    fillWithLandscape(canvas, FJORD, EFFECT, true);
    expect(printLandscape).not.toHaveBeenCalled();
    expect(canvas.dataset["ready"]).toBeUndefined();
  });
});

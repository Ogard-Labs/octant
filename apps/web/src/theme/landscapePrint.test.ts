import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openLandscape, printLandscape, type LandscapePrint } from "./landscape";
import {
  dotOf,
  drawLandscape,
  fillWithLandscape,
  keepLandscape,
  runLandscape,
} from "./landscapePrint";

const step = vi.hoisted(() => vi.fn((_beat: number) => [{ left: 2, top: 3, right: 6, bottom: 4 }]));
const rest = vi.hoisted(() => vi.fn(() => [{ left: 1, top: 5, right: 9, bottom: 6 }]));

vi.mock("./landscape", () => ({
  openLandscape: vi.fn(({ width, height, cell }: LandscapePrint) => {
    const [columns, rows] = [width / cell, height / cell];
    return { columns, rows, rgba: new Uint8ClampedArray(columns * rows * 4), rest, step };
  }),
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
  vi.mocked(openLandscape).mockClear();
  step.mockClear();
  rest.mockClear();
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

describe("runLandscape", () => {
  const SEA: LandscapePrint = { ...RIDGES, kind: "undersea", pose: "whole" };
  let focused = true;

  beforeEach(() => {
    focused = true;
    vi.useFakeTimers();
    vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  });

  it("draws at most eight times a second, and only what has changed", () => {
    const canvas = document.createElement("canvas");
    const stop = runLandscape(canvas, SEA)!;
    expect([canvas.width, canvas.height]).toEqual([30, 10]);
    expect(put).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1000);
    expect(step).toHaveBeenCalledTimes(8);
    expect(put.mock.lastCall?.slice(1)).toEqual([0, 0, 2, 3, 4, 1]);
    stop();
  });

  it("leaves nothing running once it is stopped, and goes on from there when it is shown again", () => {
    const stop = runLandscape(document.createElement("canvas"), SEA)!;
    vi.advanceTimersByTime(500);
    stop();
    expect(vi.getTimerCount()).toBe(0);
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pointermove"));
    expect(vi.getTimerCount()).toBe(0);
    const at = step.mock.lastCall![0];
    vi.mocked(openLandscape).mockClear();
    const again = runLandscape(document.createElement("canvas"), { ...SEA })!;
    expect(openLandscape).not.toHaveBeenCalled();
    vi.advanceTimersByTime(125);
    expect(step.mock.lastCall![0]).toBe(at + 1);
    again();
  });

  it("stands still in a window that is not in use, hidden or left alone, with no timer set", () => {
    const stop = runLandscape(document.createElement("canvas"), SEA)!;
    const drawn = () => {
      step.mockClear();
      vi.advanceTimersByTime(1000);
      return step.mock.calls.length;
    };
    focused = false;
    expect(drawn()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    focused = true;
    window.dispatchEvent(new Event("focus"));
    expect(drawn()).toBe(8);

    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    expect(drawn()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(drawn()).toBe(8);

    vi.advanceTimersByTime(60_000);
    expect(drawn()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    window.dispatchEvent(new Event("pointermove"));
    expect(drawn()).toBe(8);
    stop();
  });

  it("takes away what only comes and goes when the picture comes to rest: in a thread, or with the window left", () => {
    const stop = runLandscape(document.createElement("canvas"), SEA)!;
    vi.advanceTimersByTime(500);
    expect(rest).not.toHaveBeenCalled();
    focused = false;
    vi.advanceTimersByTime(200);
    expect(rest).toHaveBeenCalledOnce();
    expect(put.mock.lastCall?.slice(1)).toEqual([0, 0, 1, 5, 8, 1]);
    focused = true;
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(500);
    stop();
    expect(rest).toHaveBeenCalledTimes(2);
    expect(put.mock.lastCall?.slice(1)).toEqual([0, 0, 1, 5, 8, 1]);
  });

  it("says so where the browser gives nothing to draw on", () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    expect(runLandscape(document.createElement("canvas"), SEA)).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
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
    fillWithLandscape(canvas, FJORD, EFFECT, { dark: true });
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
    fillWithLandscape(ground({ width: 104, height: 64 }, true), FJORD, EFFECT, { dark: false });
    expect(asked()).toMatchObject({ dark: false, height: 64, composed: 49, sky: 15, cell: 2 });
  });

  it("draws again once its box has come to rest at another size, and leaves nothing running", () => {
    vi.useFakeTimers();
    const size = { width: 500, height: 400 };
    const canvas = ground(size);
    const filled = fillWithLandscape(canvas, FJORD, EFFECT, { dark: true });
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
    filled.stop();
    vi.advanceTimersByTime(200);
    expect(printLandscape).toHaveBeenCalledTimes(2);
    expect(watching).toBe(false);
  });

  it("waits for a box with room in it", () => {
    const canvas = ground({ width: 0, height: 400 });
    fillWithLandscape(canvas, FJORD, EFFECT, { dark: true });
    expect(printLandscape).not.toHaveBeenCalled();
    expect(canvas.dataset["ready"]).toBeUndefined();
  });
});

describe("the dots a landscape is points of light in", () => {
  it("stand on whole pixels of the screen, with a hairline of page between them", () => {
    expect(dotOf(4, 1)).toEqual({ size: 4, gap: 1 });
    expect(dotOf(4, 2)).toEqual({ size: 4, gap: 1 });
    for (const ratio of [1, 1.25, 1.5, 2, 3]) {
      const { gap, size } = dotOf(3, ratio);
      expect(size * ratio).toBeCloseTo(Math.round(size * ratio));
      expect(gap * ratio).toBeCloseTo(Math.round(gap * ratio));
      expect(gap).toBeGreaterThan(0);
    }
    // The finest stand close.
    expect(dotOf(2, 1).gap).toBe(0);
  });

  it("are told to the stylesheet with the picture, which moves only where it is asked to", () => {
    vi.useFakeTimers();
    const canvas = document.createElement("canvas");
    const compose = vi.fn((cell: number) => ({ ...RIDGES, width: 20 * cell, cell }));
    const still = keepLandscape(canvas, 5, compose, false);
    expect(compose).toHaveBeenCalledExactlyOnceWith(5);
    expect(canvas.style.width).toBe("100px");
    expect(canvas.style.getPropertyValue("--oct-scenery-half")).toBe("50px");
    expect(canvas.style.getPropertyValue("--oct-dot")).toBe("5px");
    expect(canvas.style.getPropertyValue("--oct-dot-gap")).toBe("1px");
    expect(canvas.dataset["ready"]).toBe("true");
    expect(vi.getTimerCount()).toBe(0);
    still();

    const moving = keepLandscape(canvas, 5, compose, true);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    moving();
    expect(vi.getTimerCount()).toBe(0);
  });
});

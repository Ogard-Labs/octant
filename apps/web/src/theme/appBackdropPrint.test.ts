import { afterEach, describe, expect, it, vi } from "vitest";
import { createRipple } from "./appBackdropCharacters";
import {
  cellWave,
  parseColor,
  printLevel,
  runMovingPrint,
  toTwoTone,
  toneCell,
  type Toned,
} from "./appBackdropPrint";

describe("pixel ground frame pacing", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("asks for an animation frame about fifteen times a second while drifting, twenty-four while a wave runs, and leaves nothing pending once stopped", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const draws = vi.fn();
    const context: Partial<CanvasRenderingContext2D> = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      drawImage: draws,
      putImageData: vi.fn(),
      createImageData: vi
        .fn()
        .mockReturnValue({ data: new Uint8ClampedArray(4), width: 1, height: 1 }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as CanvasRenderingContext2D,
    );
    // A stand-in compositor: frames are requested here and delivered at the
    // next simulated vsync, as a browser would.
    const pendingFrames = new Map<number, FrameRequestCallback>();
    let framesRequested = 0;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      framesRequested += 1;
      pendingFrames.set(framesRequested, callback);
      return framesRequested;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      pendingFrames.delete(id);
    });
    const runSecondAt125Hz = () => {
      for (let vsync = 0; vsync < 125; vsync += 1) {
        vi.advanceTimersByTime(8);
        const due = [...pendingFrames.values()];
        pendingFrames.clear();
        for (const callback of due) callback(performance.now());
      }
    };
    const canvas = document.createElement("canvas");
    document.body.append(canvas);

    const stop = runMovingPrint(
      canvas,
      { scene: "ridges" },
      { kind: "dither", cell: 4, levels: 4 },
      true,
    );
    // Setup waits for idle time, then the first frame draws.
    vi.advanceTimersByTime(10);
    const drawsBefore = draws.mock.calls.length;
    runSecondAt125Hz();
    const drawsInOneSecond = draws.mock.calls.length - drawsBefore;
    expect(drawsInOneSecond).toBeGreaterThanOrEqual(13);
    expect(drawsInOneSecond).toBeLessThanOrEqual(16);
    expect(framesRequested).toBeGreaterThanOrEqual(13);
    expect(framesRequested).toBeLessThanOrEqual(16);

    // A click over the print starts a wave, which runs at twice the cadence
    // (an 8 ms vsync rounds both cadences down a little, as a real one does).
    window.dispatchEvent(new PointerEvent("pointerdown", { clientX: 0, clientY: 0 }));
    const drawsBeforeWave = draws.mock.calls.length;
    const framesBeforeWave = framesRequested;
    runSecondAt125Hz();
    const drawsInWaveSecond = draws.mock.calls.length - drawsBeforeWave;
    expect(drawsInWaveSecond).toBeGreaterThanOrEqual(20);
    expect(drawsInWaveSecond).toBeLessThanOrEqual(26);
    expect(framesRequested - framesBeforeWave).toBeLessThanOrEqual(26);

    stop();
    expect(pendingFrames.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    const drawsAtStop = draws.mock.calls.length;
    runSecondAt125Hz();
    expect(draws.mock.calls.length).toBe(drawsAtStop);
    canvas.remove();
  });
});

describe("the moving print", () => {
  it("dithers an in-between level into a pattern of its two nearest steps", () => {
    const steps = new Set<number>();
    for (let row = 0; row < 4; row += 1) {
      for (let column = 0; column < 4; column += 1) {
        steps.add(printLevel(0.4, 3, true, column, row));
      }
    }
    expect([...steps].sort()).toEqual([0, 0.5]);
    // Plain pixels round to one step everywhere.
    expect(printLevel(0.4, 3, false, 0, 0)).toBe(0.5);
    expect(printLevel(0.4, 3, false, 3, 2)).toBe(0.5);
  });

  it("pushes a cell outward from a click while the wave passes, and leaves far cells alone", () => {
    const ripple = { ...createRipple(100, 100, 0, () => 0), heart: false, wobble: 0 };
    // At half a second the edge has travelled about 160px.
    const onEdge = cellWave([ripple], 260, 100, 0.5);
    expect(onEdge.dx).toBeGreaterThan(0);
    expect(Math.abs(onEdge.dy)).toBeLessThan(0.01);
    expect(onEdge.glow).toBeGreaterThan(0.3);
    expect(cellWave([ripple], 1000, 1000, 0.5)).toEqual({ dx: 0, dy: 0, glow: 0 });
    expect(cellWave([ripple], 105, 100, 0.5).glow).toBe(0);
  });

  it("reads the theme's colours whether computed or written as hex", () => {
    expect(parseColor("rgb(12, 34, 56)")).toEqual([12, 34, 56]);
    expect(parseColor("rgba(1, 2, 3, 0.5)")).toEqual([1, 2, 3]);
    expect(parseColor("#e3a33a")).toEqual([227, 163, 58]);
    expect(parseColor(" #fff ")).toEqual([255, 255, 255]);
    expect(parseColor("transparent")).toBeUndefined();
  });
});

/** A stand-in 2d context and a counted compositor, shared by the lifecycle tests below. */
function stubCanvas() {
  const draws = vi.fn();
  const putImageData = vi.fn<(image: ImageData) => void>();
  const context: Partial<CanvasRenderingContext2D> = {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    drawImage: draws,
    putImageData,
    createImageData: ((width: number, height: number) => ({
      data: new Uint8ClampedArray(width * height * 4),
      width,
      height,
    })) as CanvasRenderingContext2D["createImageData"],
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as CanvasRenderingContext2D,
  );
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) =>
    window.setTimeout(() => callback(performance.now()), 0),
  );
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => window.clearTimeout(id));
  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  return { draws, canvas, putImageData };
}

describe("the pixel ground's lifecycle", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it.each([2, 4])("keeps bright crests out of the centred prompt even with %i shades", (levels) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const { canvas, putImageData } = stubCanvas();
    canvas.style.color = "white";
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ width: 1200, height: 720 }),
    );
    const stop = runMovingPrint(
      canvas,
      { scene: "ridges" },
      { kind: "dither", cell: 4, levels },
      false,
    );
    vi.advanceTimersByTime(5000);
    stop();
    const image = putImageData.mock.calls[0]?.[0];
    if (!image) throw new Error("Expected a painted landscape");
    // Measure the composer and suggestions, with the open sky and foreground excluded.
    let centre = 0;
    let edge = 0;
    for (let y = 75; y < 120; y += 1) {
      for (let x = 0; x < image.width; x += 1) {
        const alpha = image.data[(y * image.width + x) * 4 + 3] ?? 0;
        if (x >= 60 && x < 240) centre = Math.max(centre, alpha);
        if (x < 25 || x >= 275) edge = Math.max(edge, alpha);
      }
    }
    expect(centre).toBeGreaterThan(0);
    expect(centre).toBeLessThanOrEqual(51);
    expect(edge).toBeGreaterThan(160);
  });

  it("draws a scene whole in a Zen space, with no calm down its middle and no hole in its sky", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const { canvas, putImageData } = stubCanvas();
    canvas.style.color = "white";
    const ground = document.createElement("div");
    ground.className = "app-backdrop";
    document.body.append(ground);
    ground.append(canvas);
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ width: 1200, height: 720 }),
    );
    /** The strongest ink of the middle's crests, and all the ink in the sky over it. */
    const drawn = (placement: "welcome" | "zen") => {
      ground.dataset["placement"] = placement;
      const stop = runMovingPrint(
        canvas,
        { scene: "ridges" },
        { kind: "dither", cell: 4, levels: 8 },
        false,
      );
      vi.advanceTimersByTime(600);
      stop();
      const image = putImageData.mock.calls.at(-1)?.[0];
      if (!image) throw new Error("Expected a painted landscape");
      let crests = 0;
      let sky = 0;
      for (let row = 0; row < image.height; row += 1) {
        for (let column = 110; column < 190; column += 1) {
          const alpha = image.data[(row * image.width + column) * 4 + 3] ?? 0;
          if (row >= 90) crests = Math.max(crests, alpha);
          else if (row >= 65 && row < 80) sky += alpha;
        }
      }
      return { crests, sky };
    };
    const newThread = drawn("welcome");
    const zen = drawn("zen");
    expect(newThread.crests).toBeLessThanOrEqual(51);
    expect(newThread.sky).toBe(0);
    expect(zen.crests).toBeGreaterThan(160);
    expect(zen.sky).toBeGreaterThan(0);
  });

  it.each([
    ["light", "white", "black"],
    ["dark", "black", "white"],
  ])("draws what a fresh start draws once the window has turned %s", async (mode, was, now) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const { canvas, putImageData } = stubCanvas();
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ width: 1200, height: 720 }),
    );
    const start = () => {
      const stop = runMovingPrint(
        canvas,
        { scene: "ridges" },
        { kind: "dither", cell: 4, levels: 8 },
        false,
      );
      vi.advanceTimersByTime(600);
      return stop;
    };
    /** A few rows through the crests, from edge to edge. */
    const drawn = () => {
      const image = putImageData.mock.calls.at(-1)?.[0];
      return image?.data.slice(110 * image.width * 4, 114 * image.width * 4);
    };
    canvas.style.color = now;
    start()();
    const fresh = drawn();
    canvas.style.color = was;
    const stop = start();
    expect(drawn()).not.toEqual(fresh);
    canvas.style.color = now;
    document.documentElement.dataset["octantThemeMode"] = mode;
    await Promise.resolve();
    // The page's own calm is part of it: a fifth of the ink on a dark page, a sixth on a light one.
    expect(drawn()).toEqual(fresh);
    stop();
    delete document.documentElement.dataset["octantThemeMode"];
  });

  it("holds one frame and keeps no timer when motion is off", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const { draws, canvas } = stubCanvas();
    const stop = runMovingPrint(
      canvas,
      { scene: "burst" },
      { kind: "dither", cell: 3, levels: 4 },
      false,
    );
    vi.advanceTimersByTime(5000);
    expect(draws).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(canvas.dataset["ready"]).toBe("true");
    stop();
    expect(canvas.dataset["ready"]).toBeUndefined();
  });

  it("draws the same still frame however long its setup waited for idle time", () => {
    const stillFrame = (idleWait: number) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      const { canvas, putImageData } = stubCanvas();
      // Idle time comes when the page is ready, sooner on one run than another.
      vi.stubGlobal("requestIdleCallback", (callback: IdleRequestCallback) =>
        window.setTimeout(() => callback({} as IdleDeadline), idleWait),
      );
      vi.stubGlobal("cancelIdleCallback", (id: number) => window.clearTimeout(id));
      vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(
        DOMRect.fromRect({ width: 240, height: 120 }),
      );
      const stop = runMovingPrint(
        canvas,
        { scene: "drift" },
        { kind: "dither", cell: 3, levels: 4 },
        false,
      );
      vi.advanceTimersByTime(idleWait + 10);
      stop();
      canvas.remove();
      vi.unstubAllGlobals();
      vi.useRealTimers();
      vi.restoreAllMocks();
      return putImageData.mock.calls.map(([frame]) => frame.data);
    };
    const soon = stillFrame(1);
    const late = stillFrame(600);
    expect(soon).toHaveLength(1);
    expect(late).toEqual(soon);
  });

  it("keeps a scene in its place under Home and an opening sidebar, and moves its calm with the words", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const { canvas, putImageData } = stubCanvas();
    canvas.style.color = "white";
    let resized: () => void = () => undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        #watched = new Set<Element>();
        constructor(callback: () => void) {
          resized = () => {
            if ([...this.#watched].some((part) => part.matches(".workspace-layer"))) callback();
          };
        }
        observe(element: Element) {
          this.#watched.add(element);
        }
        disconnect() {
          this.#watched.clear();
        }
      },
    );
    document.body.innerHTML = `
      <div class="shell-frame">
        <div class="app-backdrop" data-placement="welcome"></div>
        <div class="workspace-layer">
          <main class="workspace"><div class="welcome-stage"><div class="welcome"></div></div></main>
        </div>
      </div>`;
    const ground = document.querySelector<HTMLElement>(".app-backdrop")!;
    const newThread = document.querySelector("main")!;
    ground.append(canvas);
    // The window is 1440px wide and opaque, so the ground runs under the sidebar.
    let sidebar = 332;
    const words = 680;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      if (this === canvas) return new DOMRect(0, 0, 1440, 720);
      if (this.closest("[hidden]") !== null) return new DOMRect(0, 0, 0, 0);
      if (this.matches(".welcome"))
        return new DOMRect(sidebar + (1440 - sidebar - words) / 2, 200, words, 300);
      return new DOMRect(sidebar, 0, 1440 - sidebar, 720);
    });
    const stop = runMovingPrint(
      canvas,
      { scene: "ridges" },
      { kind: "dither", cell: 4, levels: 8 },
      false,
    );
    /** The strongest ink of the last picture between two window columns. */
    const inkOf = (left: number, right: number) => {
      const image = putImageData.mock.calls.at(-1)?.[0];
      if (!image) throw new Error("Expected a painted landscape");
      const strip: number[] = [];
      for (let row = 0; row < image.height; row += 1) {
        for (let column = left / 4; column < right / 4; column += 1) {
          strip.push(image.data[(row * image.width + column) * 4 + 3] ?? 0);
        }
      }
      return strip;
    };
    const beside = () => inkOf(1392, 1440);
    vi.advanceTimersByTime(600);
    const onNewThread = beside();
    expect(Math.max(...onNewThread)).toBeGreaterThan(160);
    expect(Math.max(...inkOf(400, 412))).toBeGreaterThan(160);

    // A quiet Home comes over it, and New thread again.
    newThread.hidden = true;
    ground.dataset["over"] = "home";
    await Promise.resolve();
    expect(putImageData).toHaveBeenCalledTimes(2);
    expect(beside()).toEqual(onNewThread);
    newThread.hidden = false;
    delete ground.dataset["over"];
    await Promise.resolve();
    expect(beside()).toEqual(onNewThread);

    // The sidebar closes: the stage grows to the left, and the words move with it.
    sidebar = 52;
    resized();
    vi.advanceTimersByTime(200);
    expect(putImageData).toHaveBeenCalledTimes(4);
    expect(beside()).toEqual(onNewThread);
    expect(Math.max(...inkOf(408, 412))).toBeLessThan(80);
    stop();
    vi.unstubAllGlobals();
  });

  it("stops drawing while the document is hidden and resumes when it returns", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const { draws, canvas } = stubCanvas();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const stop = runMovingPrint(
      canvas,
      { scene: "drift" },
      { kind: "dither", cell: 3, levels: 4 },
      true,
    );
    vi.advanceTimersByTime(1000);
    expect(draws.mock.calls.length).toBeGreaterThan(5);
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(100);
    const whileHidden = draws.mock.calls.length;
    vi.advanceTimersByTime(3000);
    expect(draws.mock.calls.length).toBe(whileHidden);
    expect(vi.getTimerCount()).toBe(0);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(1000);
    expect(draws.mock.calls.length).toBeGreaterThan(whileHidden);
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("the two-tone print", () => {
  const page = { ink: 0.5, accent: 0.7 };

  it("uses the accent only where the glow is above the ink", () => {
    const into: Toned = { accent: false, alpha: 0 };
    let accents = 0;
    for (let row = 0; row < 4; row += 1) {
      for (let column = 0; column < 4; column += 1) {
        toneCell(0.6, 0, 4, true, column, row, page, into);
        expect(into.accent).toBe(false);
        toneCell(0.2, 1, 4, true, column, row, page, into);
        if (into.accent) accents += 1;
      }
    }
    expect(accents).toBe(16);
    toneCell(0.2, 1, 4, true, 0, 0, page, into);
    expect(into.alpha).toBeCloseTo(0.7);
  });

  it("steps the ink through the chosen number of levels and no more", () => {
    const into: Toned = { accent: false, alpha: 0 };
    const alphas = new Set<number>();
    for (let value = 0; value <= 1; value += 0.01) {
      for (let row = 0; row < 4; row += 1) {
        for (let column = 0; column < 4; column += 1) {
          toneCell(value, 0, 4, true, column, row, page, into);
          alphas.add(Math.round(into.alpha * 1000));
        }
      }
    }
    expect([...alphas].sort((a, b) => a - b)).toEqual([0, 167, 333, 500]);
  });

  it("gives only the bright warm cells of a picture the accent", () => {
    const rgba = new Uint8ClampedArray(4 * 4);
    // Dark, grey, bright blue, bright orange.
    rgba.set([20, 20, 20, 255, 128, 128, 128, 255, 200, 220, 255, 255, 255, 190, 60, 255]);
    const picture = toTwoTone({ columns: 4, rows: 1, rgba });
    expect(picture.glow[3]).toBeGreaterThan(0.5);
    expect(picture.glow[0]).toBe(0);
    expect(picture.glow[1]).toBe(0);
    expect(picture.glow[2]).toBeLessThan(0.3);
    expect(picture.light[0]).toBeLessThan(picture.light[3] ?? 0);
  });
});

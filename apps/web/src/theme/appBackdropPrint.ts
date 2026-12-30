import type { ResolvedAppBackground } from "@octant/domain";
import { groundClock } from "./appBackdropClock";
import {
  columnFloor,
  columnShare,
  hasHeadingOver,
  isDarkPage,
  readContentColumns,
  readSidebarColumns,
  stageOver,
  watchScreenOver,
} from "./appBackdropColumn";
import { displayPixelRatio, watchDisplayPixelRatio } from "./appBackdropPhoto";
import { createScene, type SceneKind, type SceneSample } from "./appBackdropScenes";

/**
 * The pixel ground: a scene or a photo drawn as square cells, one canvas pixel
 * per cell scaled up without smoothing, in the theme's ink at a few
 * ordered-dither levels with the accent for one glow. A scene drifts unless it
 * was asked to be still; a photo is still. Nothing here answers a click.
 */

/** The 4×4 ordered-dither thresholds, in [0, 1). */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((value) => value / 16);

/**
 * The most opaque an ink cell and an accent cell get, by the page they sit on.
 * A glow on a light page stays fainter: dark ink and a warm accent on pale
 * paper read much louder than light cells on a dark page.
 */
const DARK_PAGE = { ink: 0.5, accent: 0.72 } as const;
const LIGHT_PAGE = { ink: 0.4, accent: 0.36 } as const;
/**
 * Ridges is the one scene meant to be a picture rather than a texture: crisp
 * crests at near full ink, filled slopes, and a sun that saturates to the
 * accent. It carries its own peak opacities above the field caps. The light
 * page stays a little lighter, since dark ink on pale paper reads louder.
 */
const RIDGES_DARK_PAGE = { ink: 0.96, accent: 1 } as const;
const RIDGES_LIGHT_PAGE = { ink: 0.8, accent: 0.72 } as const;
/** A scene drifts at fifteen frames a second. */
const FRAME_MS = 1000 / 15;
/** The backing store never exceeds this ratio, however dense the display. */
const MAX_RATIO = 2;
/** Behind the sidebar a scene keeps a third of its strength. */
const CALM_FLOOR = 1 / 3;

function smoothstep(low: number, high: number, value: number): number {
  const x = Math.min(1, Math.max(0, (value - low) / (high - low)));
  return x * x * (3 - 2 * x);
}

/**
 * A level in [0, 1] printed in `levels` steps. Dither adds the cell's ordered
 * threshold before rounding down, so in-between levels become a pattern of
 * the two nearest steps; pixelate rounds to the nearest step.
 */
export function printLevel(
  value: number,
  levels: number,
  dithered: boolean,
  column: number,
  row: number,
): number {
  const steps = Math.max(1, levels - 1);
  const clamped = Math.min(1, Math.max(0, value));
  if (!dithered) return Math.round(clamped * steps) / steps;
  const threshold = BAYER[(row & 3) * 4 + (column & 3)] ?? 0;
  return Math.min(steps, Math.floor(clamped * steps + threshold)) / steps;
}

/** One printed cell of a two-tone print. */
export interface Toned {
  /** Whether the cell is the accent rather than the ink. */
  accent: boolean;
  /** 0..1 opacity of the cell. */
  alpha: number;
}

/**
 * Prints one cell in the two tones: the ink at `levels` ordered-dither steps,
 * or, where the glow stands higher than the ink, the accent. The accent only
 * ever appears where `glow` is above zero, so it stays a single glow and the
 * rest of the page reads as ink.
 */
export function toneCell(
  ink: number,
  glow: number,
  levels: number,
  dithered: boolean,
  column: number,
  row: number,
  page: { readonly ink: number; readonly accent: number },
  into: Toned,
): void {
  const inkLevel = printLevel(ink, levels, dithered, column, row);
  const glowLevel = printLevel(glow, levels, dithered, column, row);
  if (glowLevel > inkLevel) {
    into.accent = true;
    into.alpha = glowLevel * page.accent;
    return;
  }
  into.accent = false;
  into.alpha = inkLevel * page.ink;
}

/** A picture read as brightness and warmth per cell, ready to print in two tones. */
export interface TwoTonePicture {
  readonly columns: number;
  readonly rows: number;
  /** Brightness stretched to the picture's own range, in [0, 1]. */
  readonly light: Float32Array;
  /** How strongly a cell wants the accent: bright and warm, in [0, 1]. */
  readonly glow: Float32Array;
}

/**
 * Reduces a picture's cells to brightness and glow. Brightness is stretched
 * between the picture's 4th and 96th percentile so a flat or dim photo still
 * uses every ink level; the glow takes the brightest warm cells, so a sunset
 * lights in the accent and a grey photo does not.
 */
export function toTwoTone(cells: PictureCells): TwoTonePicture {
  const count = cells.columns * cells.rows;
  const light = new Float32Array(count);
  const warmth = new Float32Array(count);
  const histogram = new Uint32Array(64);
  for (let index = 0; index < count; index += 1) {
    const red = (cells.rgba[index * 4] ?? 0) / 255;
    const green = (cells.rgba[index * 4 + 1] ?? 0) / 255;
    const blue = (cells.rgba[index * 4 + 2] ?? 0) / 255;
    const value = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    light[index] = value;
    warmth[index] = Math.max(0, red - blue);
    const bin = Math.min(63, Math.floor(value * 64));
    histogram[bin] = (histogram[bin] ?? 0) + 1;
  }
  const percentile = (share: number) => {
    let seen = 0;
    for (let bin = 0; bin < 64; bin += 1) {
      seen += histogram[bin] ?? 0;
      if (seen >= count * share) return (bin + 1) / 64;
    }
    return 1;
  };
  const low = percentile(0.04);
  const high = Math.max(low + 0.05, percentile(0.96));
  const glow = new Float32Array(count);
  for (let index = 0; index < count; index += 1) {
    const stretched = Math.min(1, Math.max(0, ((light[index] ?? 0) - low) / (high - low)));
    light[index] = stretched;
    glow[index] = smoothstep(0.5, 0.95, stretched * (0.4 + 2.2 * (warmth[index] ?? 0)));
  }
  return { columns: cells.columns, rows: cells.rows, light, glow };
}

/** A picture's cells, sampled once at the print's own resolution. */
export interface PictureCells {
  readonly columns: number;
  readonly rows: number;
  /** RGBA for each cell, row by row. */
  readonly rgba: Uint8ClampedArray;
}

/** Reads `source` into one colour per cell, covering the grid. */
export function samplePicture(
  source: CanvasImageSource,
  size: { readonly width: number; readonly height: number },
  columns: number,
  rows: number,
): PictureCells | undefined {
  const scratch = document.createElement("canvas");
  scratch.width = Math.max(1, columns);
  scratch.height = Math.max(1, rows);
  const context = scratch.getContext("2d", { willReadFrequently: true });
  if (context === null || size.width === 0 || size.height === 0) return undefined;
  const scale = Math.max(scratch.width / size.width, scratch.height / size.height);
  const width = size.width * scale;
  const height = size.height * scale;
  context.imageSmoothingEnabled = true;
  context.drawImage(
    source,
    (scratch.width - width) / 2,
    (scratch.height - height) / 2,
    width,
    height,
  );
  return {
    columns: scratch.width,
    rows: scratch.height,
    rgba: context.getImageData(0, 0, scratch.width, scratch.height).data,
  };
}

/**
 * A computed colour as numbers: `rgb(…)`/`rgba(…)`, which computed styles
 * return, or `#rgb`/`#rrggbb`, which the theme's accent property holds.
 */
export function parseColor(value: string): readonly [number, number, number] | undefined {
  const rgb = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(value);
  if (rgb !== null) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (hex === null || hex[1] === undefined) return undefined;
  const digits =
    hex[1].length === 3
      ? hex[1]
          .split("")
          .map((digit) => digit + digit)
          .join("")
      : hex[1];
  const channel = (at: number) => Number.parseInt(digits.slice(at, at + 2), 16);
  return [channel(0), channel(2), channel(4)];
}

/** What the pixel ground prints: a built-in scene, or a photo. */
export type PixelPrintSource =
  | { readonly scene: SceneKind; readonly seed?: number }
  | {
      readonly picture: {
        readonly source: CanvasImageSource;
        readonly size: { readonly width: number; readonly height: number };
      };
    };

/**
 * Draws the print into `canvas` and, when `animated`, keeps a scene drifting
 * until the returned stop is called. Setup waits for idle time, drawing stops
 * while the document is hidden, the canvas is off screen or nobody uses the
 * window, and the canvas is marked `data-ready` after its first frame so the
 * stylesheet can fade it in.
 */
export function runPixelPrint(
  canvas: HTMLCanvasElement,
  source: PixelPrintSource,
  effect: ResolvedAppBackground["effect"],
  animated: boolean,
): () => void {
  const context = canvas.getContext("2d");
  if (context === null) return () => undefined;
  const grid = document.createElement("canvas");
  const gridContext = grid.getContext("2d");
  if (gridContext === null) return () => undefined;
  const cell = Math.max(2, effect.cell);
  const levels = Math.max(2, effect.levels);
  const dithered = effect.kind !== "pixelate";
  // A photo has nothing to move.
  const drifts = animated && "scene" in source;
  const clock = drifts ? groundClock(() => scheduleNext()) : undefined;
  let columns = 0;
  let rows = 0;
  let canvasWidth = 0;
  let canvasHeight = 0;
  let pixels: ImageData | undefined;
  let picture: TwoTonePicture | undefined;
  let scene: ReturnType<typeof createScene> | undefined;
  let shares = new Float32Array(0);
  let sceneRows = 0;
  let lead = 0;
  let frame: number | undefined;
  let nextFrame: ReturnType<typeof setTimeout> | undefined;
  let idle: number | undefined;
  let lastDrawn = 0;
  let begun = false;
  let stopped = false;
  let onScreen = true;
  let ink: readonly [number, number, number] = [128, 128, 128];
  let accent: readonly [number, number, number] = ink;
  let page: { readonly ink: number; readonly accent: number } = DARK_PAGE;
  const sample: SceneSample = { ink: 0, glow: 0 };
  const toned: Toned = { accent: false, alpha: 0 };
  const ridges = "scene" in source && source.scene === "ridges";
  const stage = stageOver(canvas);

  // The ink and accent only move when the theme rewrites the root element,
  // which the observer below reports, so they are read then, not per frame.
  const readTheme = (): boolean => {
    const style = getComputedStyle(canvas);
    const nextInk = parseColor(style.color) ?? [128, 128, 128];
    const nextAccent = parseColor(style.getPropertyValue("--octant-accent").trim()) ?? nextInk;
    const dark = isDarkPage(nextInk);
    const nextPage = ridges
      ? dark
        ? RIDGES_DARK_PAGE
        : RIDGES_LIGHT_PAGE
      : dark
        ? DARK_PAGE
        : LIGHT_PAGE;
    const changed =
      nextInk[0] !== ink[0] ||
      nextInk[1] !== ink[1] ||
      nextInk[2] !== ink[2] ||
      nextAccent[0] !== accent[0] ||
      nextAccent[1] !== accent[1] ||
      nextAccent[2] !== accent[2] ||
      nextPage !== page;
    ink = nextInk;
    accent = nextAccent;
    page = nextPage;
    return changed;
  };

  const fit = () => {
    // Perform every DOM geometry read before mutating canvas dimensions so
    // layout is computed at most once per resize instead of interleaved.
    const rect = canvas.getBoundingClientRect();
    const nextColumns = Math.max(1, Math.ceil(rect.width / cell));
    const nextRows = Math.max(1, Math.ceil(rect.height / cell));
    const stageStart = stage?.getBoundingClientRect().left;
    const contentColumn = readContentColumns(canvas, nextColumns * cell);
    const sidebarColumn = readSidebarColumns(canvas);
    const innerHeight = window.innerHeight;

    // A ground that runs under the sidebar is composed for the start screen's
    // own stage, which begins where the sidebar ends. The picture then stands
    // still under Home and a sidebar that opens; only its calm follows the words.
    if (nextColumns !== columns || nextRows !== rows) {
      lead =
        stageStart === undefined ? 0 : Math.max(0, Math.round((stageStart - rect.left) / cell));
    }

    canvasWidth = rect.width;
    canvasHeight = rect.height;
    const ratio = Math.min(MAX_RATIO, displayPixelRatio());
    canvas.width = Math.max(1, Math.round(rect.width * ratio));
    canvas.height = Math.max(1, Math.round(rect.height * ratio));
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    columns = nextColumns;
    rows = nextRows;
    grid.width = columns;
    grid.height = rows;
    pixels = gridContext.createImageData(columns, rows);
    const sampled =
      "scene" in source
        ? undefined
        : samplePicture(source.picture.source, source.picture.size, columns, rows);
    picture = sampled === undefined ? undefined : toTwoTone(sampled);
    // A start screen that scrolls makes the canvas as tall as its content,
    // whose middle is out of sight. A scene is composed for what the window
    // shows, and the heading and the composer sit within that, so the scene
    // and its calm are measured against the window, not the page.
    const visibleHeight = Math.min(rows * cell, innerHeight || rows * cell);
    sceneRows = Math.max(1, Math.min(rows, Math.ceil(visibleHeight / cell)));
    scene =
      "scene" in source
        ? createScene(source.scene, columns, sceneRows, source.seed, lead, hasHeadingOver(canvas))
        : undefined;
    // It is calmed behind the start screen's content column, across its full
    // height, and behind the sidebar.
    shares = new Float32Array(columns);
    const floor = columnFloor(isDarkPage(ink));
    for (let column = 0; column < columns; column += 1) {
      const x = (column + 0.5) * cell;
      shares[column] = Math.min(
        columnShare(x, contentColumn, floor),
        columnShare(x, sidebarColumn, CALM_FLOOR),
      );
    }
  };

  const draw = (now: number) => {
    if (pixels === undefined) return;
    // A still print holds the scene's first frame. Timed from the call, it
    // held whichever frame was due when idle
    // time came, so the same still ground drew a little differently on each
    // load (up to 22 of 255 per channel between two runs of the visual check).
    const t = clock === undefined ? 0 : clock.moved(now) / 1000;
    scene?.frame(t);
    const out = pixels.data;
    const darkPage = isDarkPage(ink);
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        sample.ink = 0;
        sample.glow = 0;
        if (scene !== undefined) {
          if (row < sceneRows) scene.read(column, row, sample);
        } else if (picture !== undefined) {
          const index =
            Math.min(picture.rows - 1, row) * picture.columns +
            Math.min(picture.columns - 1, column);
          const brightness = picture.light[index] ?? 0;
          // On a pale page the ink is dark, so the dark parts of the picture
          // take the ink and its bright, warm parts keep the glow.
          // A steeper curve leaves mid-tones empty, so a photo reads as its
          // shapes and not as a grey blanket; the pale page takes less ink.
          sample.ink = (darkPage ? brightness : 1 - brightness) ** 1.6 * (darkPage ? 0.8 : 0.45);
          sample.glow = picture.glow[index] ?? 0;
        }
        // Limit the printed crests under the controls. Dimming before
        // dithering still lets individual cells reach full ink at two shades.
        const calm = shares[column] ?? 1;
        const density = ridges ? 1 : calm;
        toneCell(
          sample.ink * density,
          sample.glow * density,
          levels,
          dithered,
          column,
          row,
          page,
          toned,
        );
        const color = toned.accent ? accent : ink;
        const at = (row * columns + column) * 4;
        out[at] = color[0];
        out[at + 1] = color[1];
        out[at + 2] = color[2];
        out[at + 3] = Math.round(255 * toned.alpha * (ridges ? calm : 1));
      }
    }
    gridContext.putImageData(pixels, 0, 0);
    context.clearRect(0, 0, canvasWidth, canvasHeight);
    context.imageSmoothingEnabled = false;
    context.drawImage(grid, 0, 0, columns * cell, rows * cell);
  };

  const halt = () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    if (nextFrame !== undefined) clearTimeout(nextFrame);
    frame = undefined;
    nextFrame = undefined;
  };

  // A timer waits out each frame interval and one animation frame draws: asking
  // for a frame at every vsync kept the compositor busy even when most of them
  // drew nothing.
  const tick = (now: number) => {
    frame = undefined;
    if (document.hidden || !onScreen || stopped || clock?.resting() === true) return;
    lastDrawn = now;
    draw(now);
    scheduleNext();
  };
  const scheduleNext = () => {
    if (!begun || stopped || document.hidden || !onScreen || clock?.resting() !== false) return;
    if (frame !== undefined) return;
    if (nextFrame !== undefined) clearTimeout(nextFrame);
    nextFrame = setTimeout(
      () => {
        nextFrame = undefined;
        frame = requestAnimationFrame(tick);
      },
      Math.max(0, lastDrawn + FRAME_MS - performance.now()),
    );
  };
  // A hidden window ends the loop above; it starts again on return.
  const visibility = () => {
    if (!document.hidden) scheduleNext();
    else halt();
  };

  // Setup waits for idle time, so the first paint of the page is not delayed.
  const begin = () => {
    idle = undefined;
    begun = true;
    readTheme();
    fit();
    lastDrawn = performance.now();
    draw(lastDrawn);
    canvas.dataset["ready"] = "true";
    scheduleNext();
  };
  const hasIdle = typeof window.requestIdleCallback === "function";
  if (hasIdle) idle = window.requestIdleCallback(begin, { timeout: 600 });
  else idle = window.setTimeout(begin, 1);
  document.addEventListener("visibilitychange", visibility);
  let refitTimer: ReturnType<typeof setTimeout> | undefined;
  const refit = () => {
    if (!begun || stopped) return;
    fit();
    draw(performance.now());
  };
  const scheduleRefit = () => {
    if (!begun || stopped) return;
    if (refitTimer !== undefined) clearTimeout(refitTimer);
    refitTimer = setTimeout(() => {
      refitTimer = undefined;
      refit();
    }, 120);
  };
  const observer =
    typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(scheduleRefit);
  observer?.observe(canvas);
  if (stage !== null) observer?.observe(stage);
  const screenObserver =
    typeof IntersectionObserver === "undefined"
      ? undefined
      : new IntersectionObserver((entries) => {
          const latest = entries[entries.length - 1];
          if (latest === undefined) return;
          onScreen = latest.isIntersecting;
          if (onScreen) scheduleNext();
          else halt();
        });
  screenObserver?.observe(canvas);
  const stopPixelRatio = watchDisplayPixelRatio(scheduleRefit);
  const stopScreenOver = watchScreenOver(canvas, refit);
  // The ink and accent are copied into pixels, so a theme switch redraws.
  const themeObserver =
    typeof MutationObserver === "undefined"
      ? undefined
      : new MutationObserver(() => {
          if (!begun || stopped) return;
          const wasDark = isDarkPage(ink);
          if (!readTheme()) return;
          // A flip between a dark and a pale page changes how far the column calms.
          if (isDarkPage(ink) !== wasDark) fit();
          draw(performance.now());
        });
  themeObserver?.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["style", "class", "data-octant-theme-mode"],
  });
  return () => {
    stopped = true;
    halt();
    if (refitTimer !== undefined) clearTimeout(refitTimer);
    if (idle !== undefined) {
      if (hasIdle) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
    }
    clock?.stop();
    document.removeEventListener("visibilitychange", visibility);
    observer?.disconnect();
    screenObserver?.disconnect();
    stopPixelRatio();
    stopScreenOver();
    themeObserver?.disconnect();
    delete canvas.dataset["ready"];
  };
}

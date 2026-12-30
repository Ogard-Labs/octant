import {
  CONTROL_SELECTOR,
  ECHO_DELAY,
  RING_MAX_ALPHA,
  RIPPLE_SECONDS,
  acceptsRipple,
  createRipple,
  rippleBrightness,
  type Ripple,
} from "./appBackdropCharacters";
import {
  COLUMN_SHARE,
  columnFloor,
  isDarkPage,
  columnShare,
  readContentColumns,
  readSidebarColumns,
  stageOver,
  watchScreenOver,
  type ContentColumn,
} from "./appBackdropColumn";
import type { AppBackgroundCharacterPattern } from "@octant/contracts/theme";
import { DEFAULT_CHARACTER_LEVEL, DEFAULT_CHARACTER_SET } from "@octant/domain/theme-policy";
import { groundClock, type GroundClock } from "./appBackdropClock";
import { displayPixelRatio, watchDisplayPixelRatio } from "./appBackdropPhoto";
import { parseColor } from "./appBackdropPrint";

/**
 * The character ground: a field of small monospace letters and digits in the
 * theme's text ink, visible only inside slowly drifting patches and dimmed
 * behind the start screen's content column so its text and cards stay clean.
 *
 * It is cheap on purpose. The glyphs are painted once into a layer (and a few
 * of them swap each frame); a frame only rewrites one alpha byte per cell in a
 * tiny mask and lays that mask over the layer, so the cost does not grow with
 * the number of glyphs drawn. It runs at about fifteen frames a second, stops
 * while the document is hidden, the field is off screen or nobody uses the
 * window, and holds one still frame when motion is not wanted.
 *
 * A click on empty ground sends a wobbling ring (now and then a heart) out
 * across it in the theme's accent. The cells the ring crosses take the accent
 * at the ring's strength and scramble their glyphs faster, and the field runs
 * at about forty frames a second only while a ring is alive.
 */

/** One cell in CSS pixels: a ten-pixel monospace glyph on a thirteen-pixel line. */
export const CELL_WIDTH = 7;
export const CELL_HEIGHT = 13;
const FONT_SIZE = 10;
const FONT_FAMILY = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

/** The ink at its strongest. The field is texture, never text to be read. */
export const PEAK_ALPHA = 0.15;
/** Behind the content column the ink keeps this share; it is full past the margin. */
export const CENTRE_SHARE = COLUMN_SHARE;
/** Value noise below the first edge is empty, above the second it is full. */
const PATCH_LOW = 0.52;
const PATCH_HIGH = 0.82;
/** Each density point moves both patch edges by this much, so more shows at higher density. */
const DENSITY_STEP = 0.004;
/** A pattern lasts this long and cross-fades into the next over the last part. */
export const PATTERN_SECONDS = 20;
export const FADE_SECONDS = 4;
/** Share of cells that take a new glyph each frame. */
const SWAP_SHARE = 0.025;
const FRAME_MS = 1000 / 15;
/** The pace while a click's ring is alive, so its edge moves smoothly. */
export const RING_FRAME_MS = 1000 / 40;
/** Share of the cells a ring crosses that take a new glyph each frame. */
const RING_SWAP_SHARE = 0.3;
/** At most this many rings are drawn at once; the newest win. */
const MAX_RINGS = 8;
/** A click further than this from where it went down is a drag, not a click. */
const DRAG_SLOP = 6;

/**
 * Whether a click on `target` is a click on empty ground: not on a control
 * (or inside a menu or dialog), and not the end of a text selection.
 */
export function isEmptyGroundClick(target: EventTarget | null, selection: Selection | null) {
  if (!(target instanceof Element)) return false;
  if (target.closest(CONTROL_SELECTOR) !== null) return false;
  return selection === null || selection.isCollapsed;
}
/** The backing store never exceeds this many device pixels or this ratio. */
const MAX_RATIO = 2;
const MAX_PIXELS = 5_000_000;
export interface AsciiFieldOptions {
  /** The characters the field draws, one cell each. */
  readonly characterSet: string;
  /** 0..100: how much of the field shows. 50 is the default field. */
  readonly density: number;
  /** 0..100: how fast patches drift and glyphs change. 50 is the default; 0 is still. */
  readonly speed: number;
  /** Which pattern shows; `cycle` takes each in turn, as the field always did. */
  readonly pattern: AppBackgroundCharacterPattern;
}

export const DEFAULT_ASCII_OPTIONS: AsciiFieldOptions = {
  characterSet: DEFAULT_CHARACTER_SET,
  density: DEFAULT_CHARACTER_LEVEL,
  speed: DEFAULT_CHARACTER_LEVEL,
  pattern: "cycle",
};

/** The two noise edges that decide where patches show, for a density in 0..100. */
export function patchThresholds(density: number): { readonly low: number; readonly high: number } {
  const shift = (DEFAULT_CHARACTER_LEVEL - density) * DENSITY_STEP;
  return { low: PATCH_LOW + shift, high: PATCH_HIGH + shift };
}

const STRENGTH_COLUMNS = 120;
const STRENGTH_ROWS = 48;
const STRENGTH_TIMES = [0, 5, 11, 17, 23, 31, 47];
const strengthCache = new Map<string, number>();

/**
 * The average patch strength over a fixed grid of cells and moments for a
 * density and pattern: how much of the field shows, on average. The default
 * field (all in turn, density 50) is the reference every other is held to.
 */
export function meanStrength(
  density: number,
  pattern: AppBackgroundCharacterPattern = "cycle",
): number {
  const key = `${pattern}:${String(density)}`;
  const known = strengthCache.get(key);
  if (known !== undefined) return known;
  const thresholds = patchThresholds(density);
  let total = 0;
  for (const t of STRENGTH_TIMES) {
    for (let row = 0; row < STRENGTH_ROWS; row += 1) {
      for (let column = 0; column < STRENGTH_COLUMNS; column += 1) {
        total += patchStrength(column, row, t, thresholds, pattern);
      }
    }
  }
  const mean = total / (STRENGTH_TIMES.length * STRENGTH_ROWS * STRENGTH_COLUMNS);
  strengthCache.set(key, mean);
  return mean;
}

/** A denser field draws fainter, so its average ink never exceeds the default field's. */
export function densityScale(
  density: number,
  pattern: AppBackgroundCharacterPattern = "cycle",
): number {
  const mean = meanStrength(density, pattern);
  if (!(mean > 0)) return 1;
  return Math.min(1, meanStrength(DEFAULT_CHARACTER_LEVEL) / mean);
}

/**
 * How much of the peak ink a set may use: a set that fills more of its cell
 * than the default letters and digits draws fainter, so the field's average
 * ink never exceeds the default field's. A set that fills less is not boosted.
 */
export function inkScale(defaultCoverage: number, setCoverage: number): number {
  if (!(setCoverage > 0) || !(defaultCoverage > 0)) return 1;
  return Math.min(1, defaultCoverage / setCoverage);
}

const coverageCache = new Map<string, number>();

/**
 * The share of a cell's pixels' alpha the set's glyphs ink, averaged over the set,
 * each drawn once in one cell at ratio 1. Undefined where nothing can be drawn
 * (no canvas), which scales nothing.
 */
function measureCoverage(characters: ReadonlyArray<string>): number | undefined {
  const key = characters.join("");
  const known = coverageCache.get(key);
  if (known !== undefined) return known;
  const probe = document.createElement("canvas");
  probe.width = CELL_WIDTH;
  probe.height = CELL_HEIGHT;
  const probeContext = probe.getContext("2d", { willReadFrequently: true });
  if (probeContext === null || typeof probeContext.getImageData !== "function") return undefined;
  probeContext.fillStyle = "#000";
  probeContext.font = `${FONT_SIZE}px ${FONT_FAMILY}`;
  probeContext.textBaseline = "middle";
  let total = 0;
  for (const character of characters) {
    probeContext.clearRect(0, 0, CELL_WIDTH, CELL_HEIGHT);
    probeContext.fillText(character, 0, CELL_HEIGHT * 0.5, CELL_WIDTH);
    const pixels = probeContext.getImageData(0, 0, CELL_WIDTH, CELL_HEIGHT).data;
    let inked = 0;
    for (let at = 3; at < pixels.length; at += 4) inked += (pixels[at] ?? 0) / 255;
    total += inked / (CELL_WIDTH * CELL_HEIGHT);
  }
  const coverage = total / Math.max(1, characters.length);
  coverageCache.set(key, coverage);
  return coverage;
}

function peakScale(characters: ReadonlyArray<string>): number {
  const set = measureCoverage(characters);
  const reference = measureCoverage(Array.from(DEFAULT_CHARACTER_SET));
  return set === undefined || reference === undefined ? 1 : inkScale(reference, set);
}

function smoothstep(low: number, high: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

/** A repeatable hash of an integer lattice point, in [0, 1). */
function lattice(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise in [0, 1). */
function valueNoise(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const top = lattice(x0, y0, seed) * (1 - sx) + lattice(x0 + 1, y0, seed) * sx;
  const bottom = lattice(x0, y0 + 1, seed) * (1 - sx) + lattice(x0 + 1, y0 + 1, seed) * sx;
  return top * (1 - sy) + bottom * sy;
}

/** The patterns the field cycles through: round blotches, long currents, rings. */
const PATTERN_COUNT = 3;
const HELD_PATTERN = { blotches: 0, currents: 1, rings: 2 } as const;

function patternValue(pattern: number, column: number, row: number, t: number): number {
  if (pattern === 0) {
    return valueNoise(column / 9 + t * 0.05, row / 9 - t * 0.03, 1);
  }
  if (pattern === 1) {
    return valueNoise(column / 34 + t * 0.12, row / 4.5, 2);
  }
  const radius = Math.hypot(column - 60, (row - 24) * 1.8) / 7;
  return valueNoise(radius - t * 0.18, 0.5 + valueNoise(column / 18, row / 18, 3) * 3, 4);
}

/**
 * How much of the peak ink one cell shows, in [0, 1], at `t` seconds. The two
 * patterns around a change are blended across the end of the first, so the
 * field never jumps. A held pattern is drawn alone, with no blend.
 */
export function patchStrength(
  column: number,
  row: number,
  t: number,
  thresholds: { readonly low: number; readonly high: number } = patchThresholds(
    DEFAULT_CHARACTER_LEVEL,
  ),
  pattern: AppBackgroundCharacterPattern = "cycle",
): number {
  if (pattern !== "cycle") {
    return smoothstep(
      thresholds.low,
      thresholds.high,
      patternValue(HELD_PATTERN[pattern], column, row, t),
    );
  }
  const phase = t / PATTERN_SECONDS;
  const index = Math.floor(phase);
  const within = (phase - index) * PATTERN_SECONDS;
  const fadeStart = PATTERN_SECONDS - FADE_SECONDS;
  let value = patternValue(index % PATTERN_COUNT, column, row, t);
  if (within > fadeStart) {
    const next = patternValue((index + 1) % PATTERN_COUNT, column, row, t);
    const mix = smoothstep(0, 1, (within - fadeStart) / FADE_SECONDS);
    value = value * (1 - mix) + next * mix;
  }
  return smoothstep(thresholds.low, thresholds.high, value);
}

/** The backing-store ratio for a field of this CSS size on this display. */
export function fieldPixelRatio(width: number, height: number, display: number): number {
  const capped = Math.min(MAX_RATIO, display);
  const area = Math.max(1, width * height);
  return Math.max(0.5, Math.min(capped, Math.sqrt(MAX_PIXELS / area)));
}

interface Surface {
  readonly columns: number;
  readonly rows: number;
  readonly ratio: number;
  readonly glyphs: Uint8Array;
  /** The cells' characters; replaced when the person's set changes. */
  characters: ReadonlyArray<string>;
  /** The ink peak's scale for this set, from its measured coverage. */
  peak: number;
  readonly layer: HTMLCanvasElement;
  readonly mask: HTMLCanvasElement;
  readonly maskImage: ImageData;
  /** The content column's dimming per cell, worked out when the field is built. */
  readonly shares: Float32Array;
  ink: string;
}

function createSurface(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  ink: string,
  contentColumn: ReadonlyArray<ContentColumn>,
  characters: ReadonlyArray<string>,
  before: Surface | undefined,
): Surface | undefined {
  const columns = Math.max(1, Math.ceil(width / CELL_WIDTH));
  const rows = Math.max(1, Math.ceil(height / CELL_HEIGHT));
  const ratio = fieldPixelRatio(width, height, displayPixelRatio());
  canvas.width = Math.max(1, Math.round(columns * CELL_WIDTH * ratio));
  canvas.height = Math.max(1, Math.round(rows * CELL_HEIGHT * ratio));
  const layer = document.createElement("canvas");
  layer.width = canvas.width;
  layer.height = canvas.height;
  const mask = document.createElement("canvas");
  mask.width = columns;
  mask.height = rows;
  const maskContext = mask.getContext("2d");
  if (maskContext === null) return undefined;
  // Built again at the same size, only the calm has moved, so every character stays.
  const glyphs =
    before?.columns === columns && before.rows === rows
      ? before.glyphs
      : Uint8Array.from({ length: columns * rows }, () =>
          Math.floor(Math.random() * characters.length),
        );
  const shares = new Float32Array(columns * rows);
  const floor = columnFloor(isDarkPage(parseColor(ink) ?? [255, 255, 255]));
  // The column's text and cards run the field's full height, so every row is
  // dimmed alike; only the distance from the column's edges varies.
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const index = row * columns + column;
      shares[index] = columnShare((column + 0.5) * CELL_WIDTH, contentColumn, floor);
    }
  }
  return {
    columns,
    rows,
    ratio,
    glyphs,
    characters,
    peak: peakScale(characters),
    layer,
    mask,
    maskImage: maskContext.createImageData(columns, rows),
    shares,
    ink,
  };
}

function paintCell(context: CanvasRenderingContext2D, surface: Surface, index: number) {
  const column = index % surface.columns;
  const row = Math.floor(index / surface.columns);
  const glyph = surface.characters[surface.glyphs[index] ?? 0] ?? "";
  const x = column * CELL_WIDTH * surface.ratio;
  const y = row * CELL_HEIGHT * surface.ratio;
  context.clearRect(x, y, CELL_WIDTH * surface.ratio, CELL_HEIGHT * surface.ratio);
  // A wide glyph is squeezed into its cell instead of running into the next.
  context.fillText(glyph, x, y + CELL_HEIGHT * surface.ratio * 0.5, CELL_WIDTH * surface.ratio);
}

function paintLayer(surface: Surface, layer: HTMLCanvasElement, ink: string) {
  const context = layer.getContext("2d");
  if (context === null) return;
  context.clearRect(0, 0, layer.width, layer.height);
  context.fillStyle = ink;
  context.font = `${FONT_SIZE * surface.ratio}px ${FONT_FAMILY}`;
  context.textBaseline = "middle";
  for (let index = 0; index < surface.glyphs.length; index += 1) {
    paintCell(context, surface, index);
  }
}

/** Stops the field; `redraw` draws a still field's one frame again from the current options. */
export type AsciiFieldStop = (() => void) & { readonly redraw: () => void };

/**
 * Draws the field into `canvas` and, when `animated`, keeps it moving until
 * the returned stop is called. A still field draws one frame and nothing more,
 * and takes no rings. With `ripplesWithin`, only a click inside a matching
 * element sends a ring. Nothing is drawn or scheduled while the document is
 * hidden or the canvas is off screen, and the field stands while nobody uses
 * the window.
 */
export function runAsciiField(
  canvas: HTMLCanvasElement,
  animated: boolean,
  ripplesWithin?: string,
  readOptions: () => AsciiFieldOptions = () => DEFAULT_ASCII_OPTIONS,
): AsciiFieldStop {
  const context = canvas.getContext("2d");
  if (context === null) return Object.assign(() => undefined, { redraw: () => undefined });
  let surface: Surface | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rafId: number | undefined;
  let nextDueAt = 0;
  let idle: number | undefined;
  let stopped = false;
  let onScreen = true;
  let clock: GroundClock | undefined;
  let rings: ReadonlyArray<Ripple> = [];
  // The accent glyphs a ring is shown through. They exist only while a ring
  // does, so an idle field carries one layer, not two.
  let accentLayer: HTMLCanvasElement | undefined;
  let accentInk = "";
  let ringMask: HTMLCanvasElement | undefined;
  let ringImage: ImageData | undefined;
  let scratch: HTMLCanvasElement | undefined;
  // The field's own alpha per cell moves slowly, so the faster ring frames
  // reuse it and only the ring is worked out again.
  let fieldAlpha = new Float32Array(0);
  let fieldAt = Number.NEGATIVE_INFINITY;
  const crossed: number[] = [];
  // The patches' own clock runs at the speed's pace, summed frame by frame so
  // a speed change never makes them jump.
  let patchClock = 0;
  let lastSeconds: number | undefined;
  let characters: ReadonlyArray<string> = Array.from(readOptions().characterSet);

  const readInk = () => getComputedStyle(canvas).color;
  const readAccent = () => {
    const accent = getComputedStyle(canvas).getPropertyValue("--octant-accent").trim();
    return accent === "" ? readInk() : accent;
  };

  const releaseAccent = () => {
    accentLayer = undefined;
    ringMask = undefined;
    ringImage = undefined;
    scratch = undefined;
  };

  const createAccent = () => {
    if (surface === undefined) return;
    accentInk = readAccent();
    accentLayer = document.createElement("canvas");
    accentLayer.width = surface.layer.width;
    accentLayer.height = surface.layer.height;
    paintLayer(surface, accentLayer, accentInk);
    scratch = document.createElement("canvas");
    scratch.width = surface.layer.width;
    scratch.height = surface.layer.height;
    ringMask = document.createElement("canvas");
    ringMask.width = surface.columns;
    ringMask.height = surface.rows;
    ringImage = ringMask.getContext("2d")?.createImageData(surface.columns, surface.rows);
  };

  const build = () => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) {
      surface = undefined;
      return;
    }
    surface = createSurface(
      canvas,
      rect.width,
      rect.height,
      readInk(),
      [...readContentColumns(canvas, rect.width), ...readSidebarColumns(canvas)],
      characters,
      surface,
    );
    if (surface !== undefined) paintLayer(surface, surface.layer, surface.ink);
    fieldAlpha = new Float32Array(surface === undefined ? 0 : surface.columns * surface.rows);
    fieldAt = Number.NEGATIVE_INFINITY;
    releaseAccent();
    if (rings.length > 0) createAccent();
  };

  // A new set repaints the glyph layer once; density and speed only change
  // the frame maths below.
  const adoptSet = (next: string) => {
    if (surface === undefined || next === characters.join("")) return;
    characters = Array.from(next);
    surface.characters = characters;
    surface.peak = peakScale(characters);
    for (let index = 0; index < surface.glyphs.length; index += 1) {
      surface.glyphs[index] = Math.floor(Math.random() * characters.length);
    }
    paintLayer(surface, surface.layer, surface.ink);
    if (accentLayer !== undefined) paintLayer(surface, accentLayer, accentInk);
    fieldAt = Number.NEGATIVE_INFINITY;
  };

  const draw = (seconds: number) => {
    if (surface === undefined) return;
    const options = readOptions();
    adoptSet(options.characterSet);
    const pace = options.speed / DEFAULT_CHARACTER_LEVEL;
    if (lastSeconds !== undefined && seconds > lastSeconds) {
      patchClock += (seconds - lastSeconds) * pace;
    }
    lastSeconds = seconds;
    const thresholds = patchThresholds(options.density);
    const current = surface;
    const { columns, rows, maskImage, shares, glyphs } = surface;
    const bytes = maskImage.data;
    // The patches drift slowly, so a ring's faster frames keep the last ones.
    if (seconds - fieldAt >= FRAME_MS / 1000 - 0.005 || seconds < fieldAt) {
      fieldAt = seconds;
      const peak = PEAK_ALPHA * surface.peak * densityScale(options.density, options.pattern);
      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          const index = row * columns + column;
          fieldAlpha[index] =
            patchStrength(column, row, patchClock, thresholds, options.pattern) *
            (shares[index] ?? 1) *
            peak;
        }
      }
    }
    rings = rings.filter((ring) => seconds - ring.start <= RIPPLE_SECONDS + ECHO_DELAY);
    const shown = rings.slice(-MAX_RINGS);
    const ringBytes = shown.length > 0 ? ringImage?.data : undefined;
    crossed.length = 0;
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const index = row * columns + column;
        let alpha = fieldAlpha[index] ?? 0;
        if (ringBytes !== undefined) {
          const x = (column + 0.5) * CELL_WIDTH;
          const y = (row + 0.5) * CELL_HEIGHT;
          let lit = 0;
          for (const ring of shown) lit = Math.max(lit, rippleBrightness(ring, x, y, seconds));
          const ringAlpha = lit * RING_MAX_ALPHA;
          // Where the ring is stronger than the field it takes the cell over.
          if (ringAlpha > alpha) {
            ringBytes[index * 4 + 3] = Math.round(ringAlpha * 255);
            crossed.push(index);
            alpha = 0;
          } else {
            ringBytes[index * 4 + 3] = 0;
          }
        }
        bytes[index * 4 + 3] = Math.round(alpha * 255);
      }
    }
    const maskContext = surface.mask.getContext("2d");
    const layerContext = surface.layer.getContext("2d");
    if (maskContext === null || layerContext === null) return;
    maskContext.putImageData(maskImage, 0, 0);
    // A few cells take a new glyph, so the field shimmers where it shows, and
    // many of those a ring crosses do, so the ring seems to stir the field.
    if (animated) {
      const accentContext = accentLayer?.getContext("2d") ?? null;
      const font = `${FONT_SIZE * surface.ratio}px ${FONT_FAMILY}`;
      layerContext.fillStyle = surface.ink;
      layerContext.font = font;
      layerContext.textBaseline = "middle";
      if (accentContext !== null) {
        accentContext.fillStyle = accentInk;
        accentContext.font = font;
        accentContext.textBaseline = "middle";
      }
      const swap = (index: number) => {
        glyphs[index] = Math.floor(Math.random() * characters.length);
        paintCell(layerContext, current, index);
        if (accentContext !== null) paintCell(accentContext, current, index);
      };
      const swaps = Math.ceil(glyphs.length * SWAP_SHARE * pace);
      for (let count = 0; count < swaps; count += 1) {
        swap(Math.floor(Math.random() * glyphs.length));
      }
      for (const index of crossed) {
        if (Math.random() < RING_SWAP_SHARE) swap(index);
      }
    }
    context.globalCompositeOperation = "copy";
    context.drawImage(surface.layer, 0, 0);
    context.globalCompositeOperation = "destination-in";
    context.imageSmoothingEnabled = false;
    context.drawImage(surface.mask, 0, 0, canvas.width, canvas.height);
    context.globalCompositeOperation = "source-over";
    if (ringBytes !== undefined && ringMask !== undefined && ringImage !== undefined) {
      const scratchContext = scratch?.getContext("2d") ?? null;
      const ringContext = ringMask.getContext("2d");
      if (scratch !== undefined && accentLayer !== undefined) {
        if (scratchContext !== null && ringContext !== null) {
          ringContext.putImageData(ringImage, 0, 0);
          scratchContext.clearRect(0, 0, scratch.width, scratch.height);
          scratchContext.globalCompositeOperation = "source-over";
          scratchContext.drawImage(accentLayer, 0, 0);
          scratchContext.globalCompositeOperation = "destination-in";
          scratchContext.imageSmoothingEnabled = false;
          scratchContext.drawImage(ringMask, 0, 0, scratch.width, scratch.height);
          context.drawImage(scratch, 0, 0);
        }
      }
    } else if (accentLayer !== undefined) {
      releaseAccent();
    }
  };

  const shown = () => animated && !stopped && onScreen && document.visibilityState !== "hidden";
  const running = () => shown() && clock?.resting() === false;
  const seconds = () => (clock?.moved() ?? 0) / 1000;

  const syncInk = (): boolean => {
    if (surface === undefined) return false;
    const ink = readInk();
    if (ink === surface.ink) return false;
    // A flip between a dark and a pale page changes how far the column calms.
    const flipped =
      isDarkPage(parseColor(ink) ?? [255, 255, 255]) !==
      isDarkPage(parseColor(surface.ink) ?? [255, 255, 255]);
    if (flipped) build();
    else {
      surface.ink = ink;
      paintLayer(surface, surface.layer, ink);
    }
    return true;
  };

  const VSYNC_LEAD_MS = 16;

  const queueFrame = () => {
    timer = undefined;
    if (!running() || rafId !== undefined) return;
    if (typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(frame);
    } else {
      frame();
    }
  };

  const scheduleNext = (now: number) => {
    const interval = rings.length > 0 ? RING_FRAME_MS : FRAME_MS;
    // Advance against a steady deadline so setTimeout + requestAnimationFrame
    // aligns draws to vsync without drifting by an extra refresh each tick.
    nextDueAt = nextDueAt > 0 && now - nextDueAt < interval ? nextDueAt + interval : now + interval;
    if (typeof requestAnimationFrame === "function") {
      const lead = Math.max(0, nextDueAt - performance.now() - VSYNC_LEAD_MS);
      if (lead > 0) {
        timer = setTimeout(queueFrame, lead);
      } else {
        queueFrame();
      }
    } else {
      timer = setTimeout(frame, Math.max(0, nextDueAt - performance.now()));
    }
  };

  const frame = () => {
    rafId = undefined;
    timer = undefined;
    if (!running()) return;
    const now = performance.now();
    if (nextDueAt > 0 && now < nextDueAt - 1 && typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(frame);
      return;
    }
    draw(seconds());
    scheduleNext(now);
  };

  const schedule = () => {
    if (timer !== undefined || rafId !== undefined || !running()) return;
    queueFrame();
  };

  const halt = () => {
    nextDueAt = 0;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (rafId !== undefined) {
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
      rafId = undefined;
    }
  };

  const settle = () => {
    if (stopped) return;
    build();
    // A still field (reduced motion, or a field set to Still) shows one frame.
    if (!animated) draw(0);
    else if (shown()) draw(seconds());
    canvas.dataset["ready"] = "true";
    schedule();
  };

  const onVisibility = () => {
    if (document.visibilityState === "hidden") halt();
    else schedule();
  };
  document.addEventListener("visibilitychange", onVisibility);

  // The canvas takes no pointer events, so clicks are read on the window. A
  // press that travelled is a drag, and one that ended a text selection is not
  // a click on the ground either.
  let pressed: { readonly x: number; readonly y: number } | undefined;
  const onPress = (event: PointerEvent) => {
    pressed = { x: event.clientX, y: event.clientY };
  };
  const onClick = (event: MouseEvent) => {
    if (!running() || surface === undefined || event.button !== 0) return;
    if (
      pressed !== undefined &&
      Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > DRAG_SLOP
    ) {
      return;
    }
    if (!isEmptyGroundClick(event.target, window.getSelection())) return;
    if (!acceptsRipple(event.target, ripplesWithin)) return;
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return;
    rings = [...rings, createRipple(x, y, seconds())].slice(-MAX_RINGS);
    if (accentLayer === undefined) createAccent();
    // The next frame is due at the ring's pace, not after an idle wait.
    halt();
    schedule();
  };
  if (animated) {
    window.addEventListener("pointerdown", onPress, { capture: true, passive: true });
    window.addEventListener("click", onClick, { capture: true, passive: true });
  }

  const observer =
    typeof IntersectionObserver === "undefined"
      ? undefined
      : new IntersectionObserver((entries) => {
          const latest = entries[entries.length - 1];
          if (latest === undefined) return;
          onScreen = latest.isIntersecting;
          if (onScreen) schedule();
          else halt();
        });
  observer?.observe(canvas);

  let resizing: ReturnType<typeof setTimeout> | undefined;
  const resize = () => {
    if (resizing !== undefined) clearTimeout(resizing);
    resizing = setTimeout(() => {
      resizing = undefined;
      halt();
      settle();
    }, 120);
  };
  const resizeObserver =
    typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(resize);
  resizeObserver?.observe(canvas);
  const stage = stageOver(canvas);
  if (stage !== null) resizeObserver?.observe(stage);
  const stopPixelRatio = watchDisplayPixelRatio(resize);
  const stopScreenOver = watchScreenOver(canvas, resize);

  // In Still mode no animation timer polls ink, so a light/dark theme switch
  // must redraw immediately rather than leaving characters in the old ink.
  const themeObserver =
    typeof MutationObserver === "undefined"
      ? undefined
      : new MutationObserver(() => {
          if (stopped || surface === undefined) return;
          if (!syncInk()) return;
          if (!animated) draw(0);
          else if (shown()) draw(seconds());
        });
  themeObserver?.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["style", "class", "data-octant-theme-mode"],
  });

  // Setup waits for idle time, so the first paint of the page is not delayed.
  const begin = () => {
    idle = undefined;
    if (animated) clock = groundClock(schedule);
    settle();
  };
  const hasIdle = typeof window.requestIdleCallback === "function";
  if (hasIdle) idle = window.requestIdleCallback(begin, { timeout: 600 });
  else idle = window.setTimeout(begin, 1);

  const redraw = () => {
    if (stopped || animated || surface === undefined) return;
    // A still field always draws at time zero, so the patch cache would keep
    // the old density's strengths; forget it so the new density shows.
    fieldAt = Number.NEGATIVE_INFINITY;
    draw(0);
  };

  const stop = () => {
    stopped = true;
    halt();
    clock?.stop();
    if (resizing !== undefined) clearTimeout(resizing);
    if (idle !== undefined) {
      if (hasIdle) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
    }
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pointerdown", onPress, { capture: true });
    window.removeEventListener("click", onClick, { capture: true });
    observer?.disconnect();
    resizeObserver?.disconnect();
    themeObserver?.disconnect();
    stopPixelRatio();
    stopScreenOver();
    delete canvas.dataset["ready"];
  };
  return Object.assign(stop, { redraw });
}

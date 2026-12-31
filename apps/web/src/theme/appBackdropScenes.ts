/**
 * The pixel ground's two textures, generated in code from smooth noise so no
 * picture ships. A scene answers one question for each cell of the print's
 * grid: how much ink, and how much accent glow, at time `t`. The painter turns
 * those two numbers into dither cells. Every scene is a pure function of its
 * grid, its seed and `t`, so the same seed draws the same picture.
 */

export type SceneKind = "burst" | "drift";

/** What a scene puts in one cell: both in [0, 1]. */
export interface SceneSample {
  ink: number;
  glow: number;
}

export interface Scene {
  /** Readies the scene for time `t` in seconds; call before reading cells. */
  readonly frame: (t: number) => void;
  /** Writes the cell at (`column`, `row`) into `out`. */
  readonly read: (column: number, row: number, out: SceneSample) => void;
}

/** The seed every scene draws with; a different seed is a different landscape. */
export const SCENE_SEED = 7;

function smoothstep(low: number, high: number, value: number): number {
  const x = Math.min(1, Math.max(0, (value - low) / (high - low)));
  return x * x * (3 - 2 * x);
}

/** A hash of an integer and a seed, in [0, 1). */
export function hashUnit(seed: number, index: number): number {
  let h = Math.imul((index | 0) ^ Math.imul(seed | 0, 0x27d4eb2d), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth one-dimensional value noise, in [0, 1]. */
export function noise1(seed: number, x: number): number {
  const floor = Math.floor(x);
  const fraction = x - floor;
  const eased = fraction * fraction * (3 - 2 * fraction);
  const low = hashUnit(seed, floor);
  return low + (hashUnit(seed, floor + 1) - low) * eased;
}

/** The slow turn of the burst's rays, in radians a second. */
const BURST_SPIN = 0.012;
const BURST_RAYS = 20;

function createBurst(columns: number, rows: number, seed: number, lead: number): Scene {
  // The corner is the top right, away from the sidebar, which sits on the left.
  const composed = Math.max(1, columns - lead);
  const originX = lead + composed * 0.99;
  const originY = rows * 0.02;
  const radius = new Float32Array(columns * rows);
  const angle = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const dx = column - originX;
      const dy = row - originY;
      radius[row * columns + column] = Math.hypot(dx, dy);
      angle[row * columns + column] = Math.atan2(dy, dx);
    }
  }
  const reach = Math.max(composed * 0.62, rows * 0.9);
  let size = reach;
  const turn = hashUnit(seed, 2) * Math.PI * 2;
  let spin = turn;

  return {
    frame: (t) => {
      size = reach * (1 + 0.06 * Math.sin(t * 0.5));
      spin = turn + t * BURST_SPIN * BURST_RAYS;
    },
    read: (column, row, out) => {
      const at = row * columns + column;
      const r = (radius[at] ?? 0) / size;
      if (r >= 1) {
        out.ink = 0;
        out.glow = 0;
        return;
      }
      const wave = 0.5 + 0.5 * Math.cos((angle[at] ?? 0) * BURST_RAYS + spin);
      // Rays sharpen as they leave the centre, so their tips are rounded.
      const ray = wave ** (1.2 + 2.4 * r);
      const falloff = (1 - r) ** 1.7;
      const core = Math.exp(-((r / 0.1) ** 2));
      out.glow = Math.min(1, core + ray * falloff * 0.95);
      out.ink = Math.min(1, falloff * (0.18 + 0.5 * wave) * 0.9);
    },
  };
}

const STREAK_SLOPE = [0.6, 0.8] as const;

function createDrift(seed: number, lead: number): Scene {
  let slide = 0;
  return {
    frame: (t) => {
      slide = t * 0.32;
    },
    read: (cell, row, out) => {
      const column = cell - lead;
      // `across` runs perpendicular to the streaks and `along` runs with them.
      const across = column * STREAK_SLOPE[0] + row * STREAK_SLOPE[1];
      const along = column * STREAK_SLOPE[1] - row * STREAK_SLOPE[0];
      const position = across / 3.4 - slide;
      const line = Math.floor(position);
      const inside = position - line;
      if (hashUnit(seed, line) < 0.4 || inside > 0.5 + 0.5 * hashUnit(seed + 3, line)) {
        out.ink = 0;
        out.glow = 0;
        return;
      }
      // Streaks come in loose bands, and each breaks up along its length.
      const band = smoothstep(0.1, 0.55, noise1(seed + 5, across * 0.008));
      const run = smoothstep(
        0.3,
        0.6,
        noise1(seed + line * 13, along * 0.011 + hashUnit(seed + 9, line) * 60),
      );
      const strength = (0.3 + 0.7 * hashUnit(seed + 7, line)) * band * run;
      // A few streaks carry the accent instead of the ink.
      const lit = hashUnit(seed + 11, line) > 0.8;
      out.ink = Math.min(1, lit ? strength * 0.45 : strength);
      out.glow = lit ? Math.min(1, strength * 0.95) : 0;
    },
  };
}

/**
 * Builds a scene for a grid of `columns` × `rows` cells. The first `lead`
 * columns lie under the sidebar: the scene is composed for the columns after
 * them, so the picture sits where it would on the page alone, and it carries on
 * into the lead as one continuous picture.
 */
export function createScene(
  kind: SceneKind,
  columns: number,
  rows: number,
  seed: number = SCENE_SEED,
  lead: number = 0,
): Scene {
  const wide = Math.max(1, columns);
  const tall = Math.max(1, rows);
  const under = Math.min(Math.max(0, Math.round(lead)), wide - 1);
  if (kind === "burst") return createBurst(wide, tall, seed, under);
  return createDrift(seed, under);
}

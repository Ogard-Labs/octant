import type { AppBackgroundLandscape } from "@octant/contracts/theme";
import { hashUnit, noise1 } from "./appBackdropScenes";

/**
 * The landscapes behind the message box: Ridges, Dunes, Aurora and Fjord. Each
 * is worked out in code from a fixed seed, so it is the same picture every
 * time and none ships an image. A landscape answers one question for each cell
 * of a grid: how much light falls there, in [0, 1]. The print below turns light
 * into the landscape's own colours, in dots. Nothing here reads a clock, so a
 * landscape is one still picture.
 *
 * How a landscape is composed:
 * - `low`: a band along the stage's foot, with the light still under the horizon.
 * - `risen`: a tall picture with the light up, where something waits for the
 *   person and where a thread starts.
 * - `whole`: the picture fills its frame from edge to edge, with as much more
 *   sky over it as the print asks for.
 */
export type LandscapePose = "low" | "risen" | "whole";

interface Grid {
  readonly columns: number;
  readonly rows: number;
  /** Cells to one unit of the composition: every length below is a share of it. */
  readonly unit: number;
  /** The column the light stands over. */
  readonly middle: number;
  /** The least light the open sky holds: nothing at dusk, and more by day. */
  readonly air: number;
}

/** Writes one row of light, a value in [0, 1] for each column. */
type RowLight = (row: number, out: Float32Array) => void;

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function smoothstep(low: number, high: number, value: number): number {
  const x = clamp01((value - low) / (high - low));
  return x * x * (3 - 2 * x);
}

/** Folded noise in [0, 1]: sharp tops and broad feet, as a mountain has. */
function peaks(seed: number, x: number): number {
  let sum = 0;
  let share = 0.55;
  let frequency = 1;
  let whole = 0;
  for (let octave = 0; octave < 5; octave += 1) {
    const fold = 1 - Math.abs(2 * noise1(seed + octave * 19, x * frequency) - 1);
    sum += share * fold * fold;
    whole += share;
    share *= 0.47;
    frequency *= 2.13;
  }
  return sum / whole;
}

/** The place of each column, in units, with `anchor` at the column the light stands over. */
function places(grid: Grid, anchor: number): Float32Array {
  const out = new Float32Array(grid.columns);
  for (let column = 0; column < grid.columns; column += 1) {
    out[column] = anchor + (column - grid.middle) / grid.unit;
  }
  return out;
}

/** A value for each column, from its place. */
function perColumn(at: Float32Array, read: (x: number) => number): Float32Array {
  const out = new Float32Array(at.length);
  for (let column = 0; column < at.length; column += 1) out[column] = read(at[column] ?? 0);
  return out;
}

/**
 * Soft noise that is read one row at a time. Its lattice lies along the rows,
 * so a lattice row is worked out once and shared by every row that falls in it.
 */
function rowNoise(seed: number, xs: Float32Array): (y: number) => Float32Array {
  const lattice = new Map<number, Float32Array>();
  const row = new Float32Array(xs.length);
  const along = (at: number) => {
    const known = lattice.get(at);
    if (known !== undefined) return known;
    const made = perColumn(xs, (x) => noise1(seed + at * 131, x));
    lattice.set(at, made);
    lattice.delete(at - 3);
    return made;
  };
  return (y) => {
    const at = Math.floor(y);
    const t = y - at;
    const eased = t * t * (3 - 2 * t);
    const above = along(at);
    const below = along(at + 1);
    for (let column = 0; column < row.length; column += 1) {
      const from = above[column] ?? 0;
      row[column] = from + ((below[column] ?? 0) - from) * eased;
    }
    return row;
  };
}

/** The same noise with its lattice down the columns: a ripple that runs down a row. */
function rippleNoise(seed: number, xs: Float32Array): (y: number) => Float32Array {
  const row = new Float32Array(xs.length);
  const first = Math.floor(xs[0] ?? 0);
  const last = Math.floor(xs[xs.length - 1] ?? 0) + 1;
  const knots = new Float32Array(last - first + 1);
  return (y) => {
    for (let knot = 0; knot < knots.length; knot += 1) {
      knots[knot] = noise1(seed + (first + knot) * 131, y);
    }
    for (let column = 0; column < row.length; column += 1) {
      const x = xs[column] ?? 0;
      const at = Math.floor(x);
      const t = x - at;
      const eased = t * t * (3 - 2 * t);
      const from = knots[at - first] ?? 0;
      row[column] = from + ((knots[at - first + 1] ?? 0) - from) * eased;
    }
    return row;
  };
}

interface Ridge {
  /** How high it stands over the horizon, how often it rises, and how light its slope is. */
  readonly height: number;
  readonly pace: number;
  readonly tone: number;
}

interface Mountains {
  readonly seed: number;
  /** Which part of the endless range stands under the light. */
  readonly anchor: number;
  readonly horizon: number;
  /** How far the sun stands over the horizon, its size, and how far its glow and the sky's reach. */
  readonly sunUp: number;
  readonly sunRadius: number;
  readonly halo: number;
  readonly band: number;
  readonly gain: number;
  readonly ridges: ReadonlyArray<Ridge>;
}

/** Three ranges against a low sun, standing over water that gives them back. */
function mountains(grid: Grid, scene: Mountains): RowLight {
  const { air, columns, unit, middle } = grid;
  const { horizon, seed } = scene;
  const x = places(grid, scene.anchor);
  const sunY = horizon - scene.sunUp;
  const away = perColumn(x, (at) => at - scene.anchor);
  const lines = scene.ridges.map((ridge, index) => {
    const line = (at: number) =>
      horizon +
      0.012 * index -
      ridge.height *
        peaks(seed + index * 41, (at + 4) * ridge.pace) ** 1.25 *
        (0.45 + 0.75 * noise1(seed + 9 + index, at * 1.1 + 2));
    const top = perColumn(x, line);
    // The side a slope turns to the sun is lit.
    const slope = perColumn(x, (at) => {
      const toward = at < scene.anchor ? -26 : 26;
      return clamp01(0.5 + (line(at + 0.0063) - line(at - 0.0063)) * toward);
    });
    return { top, slope, tone: ridge.tone, fall: 3 + index * 5 };
  });
  const near = perColumn(away, (dx) => Math.exp(-Math.abs(dx) * 1.25));
  const warmth = perColumn(away, (dx) => 0.45 + 0.55 * Math.exp(-Math.abs(dx) * 0.8));
  const clouds = rowNoise(
    seed + 77,
    perColumn(x, (at) => at * 2.6),
  );
  const cloudRow = new Float32Array(columns);
  let cloudsAt = Number.NaN;
  let glow = 0;

  /** Readies the sky at height `v`; every column of a row reads the same height. */
  const skyAt = (v: number) => {
    if (v === cloudsAt) return;
    cloudsAt = v;
    cloudRow.set(clouds(v * 15));
    glow = Math.exp(-((Math.max(0, horizon - v) / scene.band) ** 1.3)) * 0.34;
  };
  const sky = (column: number, v: number): number => {
    const distance = Math.hypot(away[column] ?? 0, v - sunY);
    const halo = Math.exp(-distance / scene.halo) * 0.92;
    const core = smoothstep(scene.sunRadius * 1.06, scene.sunRadius * 0.92, distance);
    const band = glow * (warmth[column] ?? 0);
    const cloud = ((cloudRow[column] ?? 0) - 0.46) * 0.5 * smoothstep(0.05, 0.5, halo + band);
    return clamp01(Math.max(air, core, halo + band + cloud));
  };
  /** The light on the nearest range at this height, or nothing where the sky shows. */
  const land = (column: number, v: number): number | undefined => {
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const line = lines[index];
      const under = v - (line?.top[column] ?? Infinity);
      if (line === undefined || under <= 0) continue;
      const lit = near[column] ?? 0;
      const slope = line.slope[column] ?? 0;
      const rim = Math.exp(-under * 95) * (0.18 + 0.72 * lit) * (0.5 + 0.7 * slope);
      const side =
        line.tone * Math.exp(-under * line.fall) * (0.4 + 0.9 * lit) * (0.55 + 0.9 * slope);
      return clamp01(side + rim * 0.8);
    }
    return undefined;
  };
  const ripple = rippleNoise(
    seed + 301,
    perColumn(x, (at) => at * 3),
  );
  const streaks = rowNoise(
    seed + 401,
    perColumn(x, (at) => at * 7),
  );

  return (row, out) => {
    const v = (row + 0.5) / unit;
    if (v <= horizon) {
      skyAt(v);
      for (let column = 0; column < columns; column += 1) {
        out[column] = (land(column, v) ?? sky(column, v)) * scene.gain;
      }
      return;
    }
    const depth = v - horizon;
    const mirrored = horizon - depth * 0.95;
    const wave = ripple(v * 64);
    const streak = streaks(v * 88);
    const reach = 0.12 * (0.2 + depth * 3) * unit;
    const fade = Math.max(0, 0.95 - depth * 0.9);
    skyAt(mirrored);
    for (let column = 0; column < columns; column += 1) {
      const shifted = Math.round(column + ((wave[column] ?? 0) - 0.5) * reach);
      const from = shifted < 0 ? 0 : shifted >= columns ? columns - 1 : shifted;
      const light = land(from, mirrored) ?? sky(from, mirrored);
      out[column] = clamp01(light * (0.5 + 0.75 * (streak[column] ?? 0)) * fade) * scene.gain;
    }
  };
}

interface Sands {
  readonly seed: number;
  readonly anchor: number;
  readonly sunY: number;
  readonly sunRadius: number;
  readonly halo: number;
  readonly gain: number;
  /** Where the farthest dune stands, and how far each nearer one stands under it. */
  readonly first: number;
  readonly step: number;
  /** How high a dune rises from its foot. */
  readonly rise: number;
}

/** Dunes one behind the other, each lit along its crest and on the side that faces the sun. */
function dunes(grid: Grid, scene: Sands): RowLight {
  const { air, columns, rows, unit } = grid;
  const x = places(grid, scene.anchor);
  const count = Math.max(4, Math.ceil((rows / unit - scene.first) / scene.step) + 1);
  const crests = Array.from({ length: count }, (_, index) => {
    const pace = 0.84 + Math.min(index, 5) * 0.35;
    const line = (at: number) =>
      scene.first +
      index * scene.step -
      scene.rise * noise1(scene.seed + index * 13, (at + 1.6) * pace) ** 1.3;
    const top = perColumn(x, line);
    const side = perColumn(x, (at) => {
      const slope = (line(at + 0.019) - line(at)) * 60;
      return Math.max(0.06, 0.34 - index * 0.05) * Math.max(0, 1 + slope * 0.9);
    });
    return { top, side };
  });
  return (row, out) => {
    const v = (row + 0.5) / unit;
    for (let column = 0; column < columns; column += 1) {
      let light: number | undefined;
      for (let index = crests.length - 1; index >= 0; index -= 1) {
        const crest = crests[index];
        const under = v - (crest?.top[column] ?? Infinity);
        if (crest === undefined || under <= 0) continue;
        light = (crest.side[column] ?? 0) * Math.exp(-under * 5) + 0.25 * Math.exp(-under * 70);
        break;
      }
      if (light === undefined) {
        const distance = Math.hypot((x[column] ?? 0) - scene.anchor, v - scene.sunY);
        light =
          0.62 * Math.exp(-distance / scene.halo) +
          smoothstep(scene.sunRadius * 1.2, scene.sunRadius, distance) +
          Math.max(0.08, air);
      }
      out[column] = clamp01(light) * scene.gain;
    }
  };
}

interface Curtain {
  /** Where its foot hangs, how far that foot wanders, and how often. */
  readonly foot: number;
  readonly sway: number;
  readonly pace: number;
  /** How high its rays reach, and how bright they are. */
  readonly height: number;
  readonly light: number;
}

interface Northern {
  readonly seed: number;
  readonly anchor: number;
  readonly horizon: number;
  readonly gain: number;
  readonly far: number;
  readonly near: number;
  readonly curtains: ReadonlyArray<Curtain>;
  /** How many of the sky's cells hold a star. */
  readonly stars: number;
}

/** Northern lights hanging over two dark ranges and the water in front of them. */
function aurora(grid: Grid, scene: Northern): RowLight {
  const { air, columns, unit } = grid;
  const { horizon, seed } = scene;
  const x = places(grid, scene.anchor);
  const far = perColumn(x, (at) => horizon - scene.far * peaks(seed + 5, (at + 3) * 0.7) ** 1.3);
  const near = perColumn(
    x,
    (at) => horizon + 0.01 - scene.near * peaks(seed + 15, (at + 7) * 1.7) ** 1.4,
  );
  const curtains = scene.curtains.map((curtain, index) => {
    const drift = (at: number) => {
      const wide = noise1(seed + 60 + index * 7, at * curtain.pace) * 0.5;
      const middle = noise1(seed + 77 + index * 7, at * curtain.pace * 2.07) * 0.25;
      const fine = noise1(seed + 94 + index * 7, at * curtain.pace * 4.28) * 0.125;
      return (wide + middle + fine) / 0.875 - 0.5;
    };
    return {
      ...curtain,
      hem: perColumn(x, (at) => curtain.foot + curtain.sway * drift(at) * 2.2),
      // It hangs in folds: here it is there, and there it is not.
      there: perColumn(x, (at) =>
        smoothstep(0.28, 0.72, noise1(seed + 120 + index, at * 0.85 + index)),
      ),
    };
  });
  const sky = (column: number, v: number): number => {
    let light = air;
    for (let index = 0; index < curtains.length; index += 1) {
      const curtain = curtains[index];
      if (curtain === undefined) continue;
      const there = curtain.there[column] ?? 0;
      const up = (curtain.hem[column] ?? 0) - v;
      if (there === 0 || up < -0.035) continue;
      const at = x[column] ?? 0;
      const ray =
        (noise1(seed + 90 + index, at * 34 + up * 5) * 0.55 +
          noise1(seed + 95 + index, at * 11 + up * 2) * 0.45) **
        1.5;
      const reach =
        up < 0
          ? smoothstep(-0.035, 0, up) * 0.9
          : Math.exp(-up / (curtain.height * (0.35 + 1.1 * ray)));
      light += curtain.light * there * reach * (0.35 + 0.95 * ray);
    }
    return clamp01(light);
  };
  const ripple = rippleNoise(
    seed + 301,
    perColumn(x, (at) => at * 3),
  );
  const streaks = rowNoise(
    seed + 401,
    perColumn(x, (at) => at * 7),
  );
  return (row, out) => {
    const v = (row + 0.5) / unit;
    if (v > horizon) {
      const depth = v - horizon;
      const wave = ripple(v * 58);
      const streak = streaks(v * 84);
      const reach = 0.08 * (0.2 + depth * 3) * unit;
      for (let column = 0; column < columns; column += 1) {
        const shifted = Math.round(column + ((wave[column] ?? 0) - 0.5) * reach);
        const from = shifted < 0 ? 0 : shifted >= columns ? columns - 1 : shifted;
        const light = sky(from, horizon - depth * 1.5) * Math.max(0, 0.62 - depth);
        out[column] = clamp01(light * (0.45 + 0.75 * (streak[column] ?? 0))) * scene.gain;
      }
      return;
    }
    for (let column = 0; column < columns; column += 1) {
      const nearTop = near[column] ?? 0;
      const farTop = far[column] ?? 0;
      let light: number;
      if (v > nearTop) light = 0.02 + 0.16 * Math.exp(-(v - nearTop) * 110);
      else if (v > farTop) {
        light = 0.07 * Math.exp(-(v - farTop) * 7) + 0.3 * Math.exp(-(v - farTop) * 100);
      } else {
        const star = hashUnit(seed + 700, column * 977 + row);
        light = Math.max(
          sky(column, v),
          star > 1 - scene.stars ? 0.7 : star > 1 - scene.stars * 3.5 ? 0.24 : 0,
        );
      }
      out[column] = clamp01(light) * scene.gain;
    }
  };
}

const RIDGES = {
  low: {
    seed: 21,
    anchor: 3.89,
    horizon: 0.64,
    sunUp: 0.02,
    sunRadius: 0.02,
    halo: 2,
    band: 0.42,
    gain: 0.8,
    ridges: [
      { height: 0.34, pace: 0.62, tone: 0.2 },
      { height: 0.22, pace: 1.05, tone: 0.1 },
      { height: 0.12, pace: 1.9, tone: 0.03 },
    ],
  },
  risen: {
    seed: 21,
    anchor: 1.264,
    horizon: 0.37,
    sunUp: 0.08,
    sunRadius: 0.085,
    halo: 0.34,
    band: 0.3,
    gain: 1,
    ridges: [
      { height: 0.42, pace: 0.62, tone: 0.2 },
      { height: 0.3, pace: 1.05, tone: 0.1 },
      { height: 0.17, pace: 1.9, tone: 0.035 },
    ],
  },
} satisfies Record<string, Mountains>;

const FJORD = {
  low: { ...RIDGES.low, seed: 8 },
  risen: { ...RIDGES.risen, seed: 8 },
} satisfies Record<string, Mountains>;

const DUNES = {
  low: {
    seed: 5,
    anchor: 0.41,
    sunY: 0.34,
    sunRadius: 0.05,
    halo: 0.9,
    gain: 0.8,
    first: 0.5,
    step: 0.17,
    rise: 0.24,
  },
  risen: {
    seed: 31,
    anchor: 0.41,
    sunY: 0.29,
    sunRadius: 0.07,
    halo: 0.3,
    gain: 1,
    first: 0.46,
    step: 0.13,
    rise: 0.16,
  },
} satisfies Record<string, Sands>;

const AURORA = {
  low: {
    seed: 61,
    anchor: 0.9,
    horizon: 0.72,
    gain: 0.9,
    far: 0.36,
    near: 0.2,
    curtains: [{ foot: 0.5, sway: 0.2, pace: 0.55, height: 0.5, light: 0.95 }],
    stars: 0,
  },
  risen: {
    seed: 61,
    anchor: 0.9,
    horizon: 0.5,
    gain: 1.25,
    far: 0.2,
    near: 0.1,
    curtains: [
      { foot: 0.36, sway: 0.2, pace: 0.55, height: 0.3, light: 0.95 },
      { foot: 0.26, sway: 0.16, pace: 0.8, height: 0.2, light: 0.55 },
    ],
    stars: 0.002,
  },
} satisfies Record<string, Northern>;

function landscapeLight(kind: AppBackgroundLandscape, pose: LandscapePose, grid: Grid): RowLight {
  const at = pose === "low" ? "low" : "risen";
  if (kind === "dunes") return dunes(grid, DUNES[at]);
  if (kind === "aurora") return aurora(grid, AURORA[at]);
  return mountains(grid, kind === "fjord" ? FJORD[at] : RIDGES[at]);
}

/** By day the open sky is lighter than the land under it. */
const DAY_AIR = 0.34;

/** A landscape's colours from its darkest cell to its lightest. */
type Ramp = ReadonlyArray<readonly [at: number, color: string]>;

/** Dusk in a dark window, and day in a light one. */
const COLORS: Readonly<
  Record<AppBackgroundLandscape, { readonly dark: Ramp; readonly light: Ramp }>
> = {
  ridges: {
    dark: [
      [0, "#17141f"],
      [0.14, "#2a2238"],
      [0.36, "#6b3f4d"],
      [0.62, "#c96f45"],
      [0.84, "#f3a86a"],
      [1, "#ffe9cc"],
    ],
    light: [
      [0, "#8fa9b3"],
      [0.14, "#b2c3c7"],
      [0.36, "#dcd3c6"],
      [0.62, "#f1c39b"],
      [0.84, "#f8d5ae"],
      [1, "#fffaf0"],
    ],
  },
  dunes: {
    dark: [
      [0, "#1b1512"],
      [0.2, "#4a3222"],
      [0.45, "#9a6a40"],
      [0.7, "#dba66a"],
      [1, "#fff0d6"],
    ],
    light: [
      [0, "#b98a5c"],
      [0.2, "#d3a878"],
      [0.45, "#e8c79c"],
      [0.7, "#f5dfbf"],
      [1, "#fffaf0"],
    ],
  },
  aurora: {
    dark: [
      [0, "#0a1420"],
      [0.12, "#0f2733"],
      [0.4, "#1f6a62"],
      [0.7, "#63c9a2"],
      [1, "#e4fff0"],
    ],
    light: [
      [0, "#7ea3a6"],
      [0.12, "#a3c3c0"],
      [0.4, "#bfe0cf"],
      [0.7, "#dcf3df"],
      [1, "#fbfff4"],
    ],
  },
  fjord: {
    dark: [
      [0, "#0c161d"],
      [0.15, "#1a2f3c"],
      [0.4, "#3f6a80"],
      [0.7, "#8fb9c9"],
      [1, "#f1fbff"],
    ],
    light: [
      [0, "#5f8494"],
      [0.15, "#86a7b4"],
      [0.4, "#b3cbd2"],
      [0.7, "#d9e6e8"],
      [1, "#fdffff"],
    ],
  },
};

function channels(color: string): readonly [number, number, number] {
  const read = (at: number) => Number.parseInt(color.slice(at, at + 2), 16);
  return [read(1), read(3), read(5)];
}

/** The colour a ramp gives at `at`, in [0, 1]. */
function rampColor(ramp: Ramp, at: number): readonly [number, number, number] {
  for (let index = 1; index < ramp.length; index += 1) {
    const next = ramp[index];
    const before = ramp[index - 1];
    if (next === undefined || before === undefined || at > next[0]) continue;
    const share = (at - before[0]) / (next[0] - before[0]);
    const from = channels(before[1]);
    const to = channels(next[1]);
    return [
      from[0] + (to[0] - from[0]) * share,
      from[1] + (to[1] - from[1]) * share,
      from[2] + (to[2] - from[2]) * share,
    ];
  }
  return channels(ramp[ramp.length - 1]?.[1] ?? "#000000");
}

/**
 * The same shades without their colour. A warm glow can be darker than the pale
 * sky beside it, so they are put in order: more light is never a darker grey.
 */
function greys(
  colors: ReadonlyArray<readonly [number, number, number]>,
): ReadonlyArray<readonly [number, number, number]> {
  return colors
    .map(([red, green, blue]) => 0.2126 * red + 0.7152 * green + 0.0722 * blue)
    .sort((one, other) => one - other)
    .map((level) => [level, level, level] as const);
}

/** The 8×8 ordered thresholds, in (0, 1). */
const THRESHOLDS = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28,
  52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7,
  39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
].map((value) => (value + 0.5) / 64);

function threshold(column: number, row: number): number {
  return THRESHOLDS[((row & 7) << 3) | (column & 7)] ?? 0;
}

/**
 * How much of a picture is there, cell by cell: whole at its foot, and thinned
 * out towards an uneven upper edge, so what lies behind it shows through and
 * the picture needs no colour of its own to end in.
 */
function presence(
  pose: LandscapePose,
  cell: number,
  height: number,
): (column: number, row: number) => number {
  if (pose === "whole") return () => 1;
  const low = pose === "low";
  const uneven = new Map<number, number>();
  const wander = (column: number) => {
    const known = uneven.get(column);
    if (known !== undefined) return known;
    const at = (column * cell) / 3;
    const made = low
      ? (noise1(3, at * 0.02) - 0.5) * 0.3 + (noise1(7, at * 0.09) - 0.5) * 0.1
      : (noise1(13, at * 0.03) - 0.5) * 0.11 + (noise1(17, at * 0.13) - 0.5) * 0.04;
    uneven.set(column, made);
    return made;
  };
  return low
    ? (column, row) => {
        const down = (row * cell) / height;
        return smoothstep(0.06, 0.82, down + wander(column)) ** 1.1 * smoothstep(0.1, 0.34, down);
      }
    : (column, row) => smoothstep(0.03, 0.27, (row * cell) / height + wander(column));
}

export interface LandscapePrint {
  readonly kind: AppBackgroundLandscape;
  readonly pose: LandscapePose;
  readonly dark: boolean;
  /** In greys, for a window that shows no colour. */
  readonly grey: boolean;
  /**
   * The picture's size in CSS pixels, and the height it is composed for. A
   * print taller than its composition goes on at the foot; a wider one goes on
   * at both sides, with the light in its middle.
   */
  readonly width: number;
  readonly height: number;
  readonly composed: number;
  /** How much of the height is more sky over the composition, in CSS pixels. */
  readonly sky?: number;
  /** The size of one dot in CSS pixels, and how many shades there are. */
  readonly cell: number;
  readonly levels: number;
}

/** A printed landscape: one colour for each cell, row by row. */
export interface PrintedLandscape {
  readonly columns: number;
  readonly rows: number;
  readonly rgba: Uint8ClampedArray<ArrayBuffer>;
}

export function printLandscape(print: LandscapePrint): PrintedLandscape {
  const { cell, composed, pose } = print;
  const columns = Math.max(1, Math.ceil(print.width / cell));
  const rows = Math.max(1, Math.ceil(print.height / cell));
  const light = landscapeLight(print.kind, pose, {
    columns,
    rows,
    unit: Math.max(1, composed / cell),
    middle: columns / 2,
    air: print.dark ? 0 : DAY_AIR,
  });
  const steps = Math.max(1, print.levels - 1);
  const ramp = COLORS[print.kind][print.dark ? "dark" : "light"];
  const colors = Array.from({ length: steps + 1 }, (_, step) => rampColor(ramp, step / steps));
  const shades = print.grey ? greys(colors) : colors;
  const there = presence(pose, cell, composed);
  const above = Math.round((print.sky ?? 0) / cell);
  const rgba = new Uint8ClampedArray(columns * rows * 4);
  const line = new Float32Array(columns);
  for (let row = 0; row < rows; row += 1) {
    light(row - above, line);
    for (let column = 0; column < columns; column += 1) {
      // The edge has thresholds of its own, a few cells off the print's, so the
      // two patterns never fall on the same cells.
      if (there(column, row) <= threshold(column + 5, row + 3)) continue;
      const level = clamp01(line[column] ?? 0) * steps;
      const step = Math.min(steps, Math.floor(level + 1 - threshold(column, row)));
      const shade = shades[step] ?? [0, 0, 0];
      const at = (row * columns + column) * 4;
      rgba[at] = shade[0];
      rgba[at + 1] = shade[1];
      rgba[at + 2] = shade[2];
      rgba[at + 3] = 255;
    }
  }
  return { columns, rows, rgba };
}

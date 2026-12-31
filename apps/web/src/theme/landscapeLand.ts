import { noise1 } from "./appBackdropScenes";
import {
  clamp01,
  glints,
  haze,
  mix,
  peaks,
  perColumn,
  places,
  rippleNoise,
  rowNoise,
  smoothstep,
  stars,
  type Cells,
  type Field,
  type Grid,
  type Part,
  type Scene,
} from "./landscapeField";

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
  /** How many of the night sky's cells hold a star. */
  readonly stars: number;
}

/** Three ranges against a low sun, standing over water that gives them back. */
export function mountains(grid: Grid, scene: Mountains): Scene {
  const { columns, day, unit, middle } = grid;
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
  let air = 0;

  /** Readies the sky at height `v`; every column of a row reads the same height. */
  const skyAt = (v: number) => {
    if (v === cloudsAt) return;
    cloudsAt = v;
    cloudRow.set(clouds(v * 15));
    const up = Math.max(0, horizon - v);
    glow = Math.exp(-((up / scene.band) ** 1.3)) * 0.34;
    // By day the open sky is lighter than the land, and palest over the horizon.
    air = day ? 0.55 + 0.1 * Math.exp(-up / 0.32) : 0;
  };
  const sky = (column: number, v: number): number => {
    const distance = Math.hypot(away[column] ?? 0, v - sunY);
    const halo = Math.exp(-distance / scene.halo) * 0.92;
    const core = smoothstep(scene.sunRadius * 1.06, scene.sunRadius * 0.92, distance);
    const band = glow * (warmth[column] ?? 0);
    const fold = (cloudRow[column] ?? 0) - 0.46;
    if (day) {
      const up = horizon - v;
      const veil = fold * 0.3 * smoothstep(0.9, 0.1, up);
      return clamp01(Math.max(core, air + 0.42 * halo + 0.3 * band + veil));
    }
    const cloud = fold * 0.5 * smoothstep(0.05, 0.5, halo + band);
    return clamp01(Math.max(core, halo + band + cloud));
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
      // By day the ranges stand one behind the other in the haze, the farthest the palest.
      if (day) return clamp01(0.23 - 0.1 * index + side * 0.9 + rim * 0.36);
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
  const skyline = (column: number): number => {
    let highest = horizon;
    for (const line of lines) highest = Math.min(highest, line.top[column] ?? horizon);
    return highest;
  };
  const tops = Float32Array.from({ length: columns }, (_, column) => skyline(column));

  const night =
    day || scene.stars === 0
      ? undefined
      : stars(
          grid,
          {
            seed: seed + 700,
            share: scene.stars,
            bright: 0.6,
            sky: (column, row) => {
              const v = (row + 0.5) / unit;
              return (
                v < (tops[column] ?? 0) - 0.05 &&
                Math.hypot(away[column] ?? 0, (v - sunY) * 1.3) > scene.halo * 1.5
              );
            },
          },
          Math.floor(horizon * unit),
        );
  const sunny = scene.halo * 2.4;
  const parts: ReadonlyArray<Part> = [
    haze(grid, {
      seed: seed + 901,
      from: Math.floor((horizon - 0.34) * unit),
      to: Math.floor(horizon * unit),
      length: 0.5,
      thick: 0.05,
      slow: 6,
      weight: (column, row) => {
        const v = (row + 0.5) / unit;
        if (v > (tops[column] ?? 0) - 0.004) return 0;
        const from = Math.hypot(away[column] ?? 0, v - sunY);
        const over = smoothstep(horizon - 0.34, horizon - 0.2, v);
        return 0.2 * over * smoothstep(sunny, sunny * 0.4, from) * smoothstep(0.1, 0.18, from);
      },
    }),
    ...(night === undefined ? [] : night.parts),
    ...glints(grid, {
      seed: seed + 31,
      count: 20,
      light: day ? 0.86 : 0.8,
      length: (row) => 1 + 5 * Math.max(0, row / unit - horizon),
      place: (across, down) => {
        const depth = 0.05 + 0.36 * down;
        return [middle + (across - 0.5) * (0.16 + depth * 1.2) * unit, (horizon + depth) * unit];
      },
    }),
  ];

  return {
    row: (row, out) => {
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
        const water = light * (0.5 + 0.75 * (streak[column] ?? 0)) * fade;
        out[column] =
          clamp01(day ? mix(water, 0.3 + 0.1 * (streak[column] ?? 0), 0.3) : water) * scene.gain;
      }
    },
    ...(night === undefined ? {} : { stand: night.stand }),
    parts: scene.stars === 0 ? [] : parts,
  };
}

interface Sands {
  readonly seed: number;
  readonly sunY: number;
  readonly sunRadius: number;
  readonly halo: number;
  readonly gain: number;
  /** Where the farthest dune stands, and how far each nearer one stands under it. */
  readonly first: number;
  readonly step: number;
  /** How high a dune rises from its foot. */
  readonly rise: number;
  /** How far it is from one dune to the next. */
  readonly wide: number;
  readonly stars: number;
}

/**
 * Dunes one behind the other. Each has a crest that winds down towards the
 * viewer: the side that faces the sun is lit and lined by the wind, and the
 * other lies in shadow.
 */
export function dunes(grid: Grid, scene: Sands): Scene {
  const { columns, day, rows, unit, middle, above } = grid;
  const { seed } = scene;
  const x = places(grid, 0);
  const count = Math.max(4, Math.ceil(((rows - above) / unit - scene.first) / scene.step) + 2);
  const crests = Array.from({ length: count }, (_, index) => {
    // The nearer a dune, the wider it is.
    const wide = scene.wide * (1 + index * 0.32);
    const shift = noise1(seed + 7, index * 3.7) * wide * 2;
    /** The dune that stands highest here, and how far this is from its top. */
    const summit = (at: number) => {
      const place = (at + shift) / wide;
      let from = 0;
      let highest = -1;
      let sum = 0;
      for (let cell = Math.round(place) - 1; cell <= Math.round(place) + 1; cell += 1) {
        const jitter = (noise1(seed + 11 + index * 17, cell * 7.3) - 0.5) * 0.34;
        const tall = 0.4 + 0.8 * noise1(seed + 13 + index * 17, cell * 5.1);
        const aside = (place - cell - jitter) * wide;
        // Long on the side the wind comes from, and round over the top.
        const share = Math.min(1, Math.abs(aside) / (wide * (aside < 0 ? 0.92 : 0.74)));
        const height = (1 - share ** 1.45) ** 1.9 * tall;
        // Two dunes meet in a hollow and not in a corner.
        sum += height ** 3;
        if (height <= highest) continue;
        highest = height;
        from = aside;
      }
      return { from, swell: Math.cbrt(sum) };
    };
    const line = (at: number) => {
      const { swell } = summit(at);
      return (
        scene.first +
        index * scene.step * (1 + index * 0.06) -
        scene.rise * (1 + index * 0.16) * (swell + 0.16 * noise1(seed + 19 + index, at * 1.7 + 4))
      );
    };
    return {
      wide,
      top: perColumn(x, line),
      from: perColumn(x, (at) => summit(at).from),
      // The sun is in the middle, so the dunes on either side turn their light sides in.
      sunward: perColumn(x, (at) => (at - summit(at).from > 0 ? -1 : 1)),
    };
  });
  const tops = Float32Array.from({ length: columns }, (_, column) =>
    Math.min(...crests.map((crest) => crest.top[column] ?? Infinity)),
  );
  const clouds = rowNoise(
    seed + 77,
    perColumn(x, (at) => at * 1.9),
  );
  const winds = rippleNoise(
    seed + 88,
    perColumn(x, (at) => at * 5),
  );
  const night =
    day || scene.stars === 0
      ? undefined
      : stars(
          grid,
          {
            seed: seed + 700,
            share: scene.stars,
            bright: 0.62,
            sky: (column, row) => {
              const v = (row + 0.5) / unit;
              return (
                v < (tops[column] ?? 0) - 0.08 &&
                Math.hypot(x[column] ?? 0, v - scene.sunY) > scene.halo * 1.9
              );
            },
          },
          Math.floor(scene.first * unit),
        );
  const parts: ReadonlyArray<Part> = [
    haze(grid, {
      seed: seed + 901,
      from: Math.floor((scene.first - 0.3) * unit),
      to: Math.floor(scene.first * unit),
      length: 0.8,
      thick: 0.04,
      slow: 5,
      weight: (column, row) => {
        const v = (row + 0.5) / unit;
        const up = (tops[column] ?? 0) - v;
        if (up < 0.004) return 0;
        const from = Math.hypot(x[column] ?? 0, v - scene.sunY);
        return (
          0.22 *
          smoothstep(0.26, 0.08, up) *
          smoothstep(scene.sunRadius * 1.1, scene.sunRadius * 1.6, from) *
          smoothstep(1.4, 0.4, Math.abs(x[column] ?? 0))
        );
      },
    }),
    ...(night === undefined ? [] : night.parts),
    // Sand that lifts off the farthest crests and catches the light.
    ...glints(grid, {
      seed: seed + 31,
      count: 12,
      light: day ? 0.95 : 0.66,
      length: () => 1.4,
      place: (across, down) => {
        const column = Math.round(middle + (across - 0.5) * 1.5 * unit);
        const top = tops[Math.max(0, Math.min(columns - 1, column))] ?? scene.first;
        return [column, (top - 0.004 - 0.02 * down) * unit];
      },
    }),
  ];

  return {
    row: (row, out) => {
      const v = (row + 0.5) / unit;
      const cloud = clouds(v * 13);
      const wind = winds(v * 3);
      for (let column = 0; column < columns; column += 1) {
        const at = x[column] ?? 0;
        let light: number | undefined;
        for (let index = crests.length - 1; index >= 0; index -= 1) {
          const crest = crests[index];
          const under = v - (crest?.top[column] ?? Infinity);
          if (crest === undefined || under <= 0) continue;
          const way = crest.sunward[column] ?? 1;
          // The crest leaves its top and winds down over the dune's foot.
          const winding =
            way *
            (under * scene.wide * 2 +
              0.05 * Math.sin(under * 24 + index * 2) * Math.min(1, under * 9));
          const past = (crest.from[column] ?? 0) - winding;
          const lee =
            smoothstep(-0.006, 0.006, -past * way) * smoothstep(crest.wide * 0.6, 0, -past * way);
          const lit = 1 - 0.82 * lee;
          const lines =
            0.5 +
            0.5 * Math.sin((under * 190 + (wind[column] ?? 0) * 9 + at * 22) / (1 + index * 0.35));
          const facing = 0.55 + 0.45 * Math.exp(-Math.abs(at) * 1.1);
          const fall = Math.exp(-under * (3.4 - Math.min(2, index * 0.4)));
          const edge = Math.exp(-under * 105);
          light = day
            ? 0.2 + 0.36 * lit * (0.55 + 0.45 * fall) + 0.06 * lines * lit + 0.24 * edge
            : 0.05 +
              0.3 * lit * fall * facing +
              0.07 * lines * lit * fall * facing +
              0.36 * edge * facing;
          break;
        }
        if (light === undefined) {
          const distance = Math.hypot(at, v - scene.sunY);
          const up = Math.max(0, scene.first - v);
          const sun = smoothstep(scene.sunRadius * 1.12, scene.sunRadius, distance);
          const fold = (cloud[column] ?? 0) - 0.5;
          light = day
            ? 0.56 +
              0.16 * Math.exp(-up / 0.3) +
              0.3 * Math.exp(-distance / scene.halo) +
              fold * 0.12 +
              sun
            : 0.05 +
              0.17 * Math.exp(-up / 0.22) +
              0.58 * Math.exp(-distance / scene.halo) +
              fold * 0.16 * smoothstep(0.7, 0.05, up) +
              sun;
        }
        out[column] = clamp01(light) * scene.gain;
      }
    },
    ...(night === undefined ? {} : { stand: night.stand }),
    parts: scene.stars === 0 ? [] : parts,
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

/** How long the northern lights take from one fold to the next, in beats. */
const FOLD = 40;

/** Northern lights hanging over two dark ranges and the water in front of them. */
export function aurora(grid: Grid, scene: Northern): Scene {
  const { above, columns, day, unit } = grid;
  const { horizon, seed } = scene;
  const x = places(grid, scene.anchor);
  const far = perColumn(x, (at) => horizon - scene.far * peaks(seed + 5, (at + 3) * 0.7) ** 1.3);
  const near = perColumn(
    x,
    (at) => horizon + 0.01 - scene.near * peaks(seed + 15, (at + 7) * 1.7) ** 1.4,
  );
  /** The lights in one fold: each a little further along than the one before it. */
  const foldAt = (fold: number) =>
    scene.curtains.map((curtain, index) => {
      const drift = (at: number) => {
        const moved = at + fold * 0.05;
        const wide = noise1(seed + 60 + index * 7, moved * curtain.pace) * 0.5;
        const middle = noise1(seed + 77 + index * 7, moved * curtain.pace * 2.07) * 0.25;
        const fine = noise1(seed + 94 + index * 7, moved * curtain.pace * 4.28) * 0.125;
        return (wide + middle + fine) / 0.875 - 0.5;
      };
      return {
        ...curtain,
        along: fold * (index % 2 === 0 ? 0.017 : -0.013),
        hem: perColumn(x, (at) => curtain.foot + curtain.sway * drift(at) * 2.2),
        // It hangs in folds: here it is there, and there it is not.
        there: perColumn(x, (at) =>
          smoothstep(0.28, 0.72, noise1(seed + 120 + index, (at - fold * 0.04) * 0.85 + index)),
        ),
      };
    });
  type Fold = ReturnType<typeof foldAt>;
  const sky = (folds: Fold, column: number, v: number): number => {
    const open = horizon - v;
    let light = day ? 0.36 + 0.16 * Math.exp(-Math.max(0, open) / 0.3) : 0.02;
    for (let index = 0; index < folds.length; index += 1) {
      const curtain = folds[index];
      if (curtain === undefined) continue;
      const there = curtain.there[column] ?? 0;
      const up = (curtain.hem[column] ?? 0) - v;
      if (there === 0 || up < -0.035) continue;
      const at = (x[column] ?? 0) + curtain.along;
      // The rays stand closer in one place than in another, so they are not a comb.
      const bent = at + 0.05 * Math.sin(at * 5.3 + index * 2);
      const ray =
        (noise1(seed + 90 + index, bent * 34 + up * 5) * 0.45 +
          noise1(seed + 95 + index, bent * 9 + up * 1.6) * 0.55) **
        1.5;
      const reach =
        up < 0
          ? smoothstep(-0.035, 0, up) * 0.9
          : Math.exp(-up / (curtain.height * (0.35 + 1.1 * ray)));
      light += curtain.light * there * reach * (0.35 + 0.95 * ray) * (day ? 0.44 : 1);
    }
    return clamp01(light);
  };
  const first = foldAt(0);
  const ripple = rippleNoise(
    seed + 301,
    perColumn(x, (at) => at * 3),
  );
  const streaks = rowNoise(
    seed + 401,
    perColumn(x, (at) => at * 7),
  );
  const night =
    day || scene.stars === 0
      ? undefined
      : stars(
          grid,
          {
            seed: seed + 700,
            share: scene.stars,
            bright: 0.8,
            sky: (column, row) =>
              (row + 0.5) / unit < Math.min(far[column] ?? 0, near[column] ?? 0) - 0.03,
          },
          Math.floor(horizon * unit),
        );

  return {
    row: (row, out) => {
      const v = (row + 0.5) / unit;
      if (v > horizon) {
        const depth = v - horizon;
        const wave = ripple(v * 58);
        const streak = streaks(v * 84);
        const reach = 0.08 * (0.2 + depth * 3) * unit;
        for (let column = 0; column < columns; column += 1) {
          const shifted = Math.round(column + ((wave[column] ?? 0) - 0.5) * reach);
          const from = shifted < 0 ? 0 : shifted >= columns ? columns - 1 : shifted;
          const above = sky(first, from, horizon - depth * 1.5);
          const swell = streak[column] ?? 0;
          const light = day
            ? 0.12 + (above * 0.62 + 0.16 * swell) * Math.max(0.3, 0.9 - depth)
            : above * Math.max(0, 0.62 - depth) * (0.45 + 0.75 * swell);
          out[column] = clamp01(light) * scene.gain;
        }
        return;
      }
      for (let column = 0; column < columns; column += 1) {
        const nearTop = near[column] ?? 0;
        const farTop = far[column] ?? 0;
        let light: number;
        if (v > nearTop) light = (day ? 0.06 : 0.02) + 0.16 * Math.exp(-(v - nearTop) * 110);
        else if (v > farTop) {
          light = day
            ? 0.24 + 0.12 * Math.exp(-(v - farTop) * 60)
            : 0.07 * Math.exp(-(v - farTop) * 7) + 0.3 * Math.exp(-(v - farTop) * 100);
        } else light = sky(first, column, v);
        out[column] = clamp01(light) * scene.gain;
      }
    },
    ...(night === undefined ? {} : { stand: night.stand }),
    parts:
      scene.stars === 0
        ? []
        : [
            ...lights({ above, columns, far, near, unit, gain: scene.gain, foldAt, sky }),
            ...(night?.parts ?? []),
          ],
  };
}

/**
 * The lights' slow fold. Two folds are held and one goes over into the other,
 * while the next is worked out a few rows at a time, so no step waits for it.
 */
function lights<Fold>(sky: {
  readonly above: number;
  readonly columns: number;
  readonly far: Float32Array;
  readonly near: Float32Array;
  readonly unit: number;
  readonly gain: number;
  readonly foldAt: (fold: number) => Fold;
  readonly sky: (fold: Fold, column: number, v: number) => number;
}): ReadonlyArray<Part> {
  const { above, columns, unit } = sky;
  const ends = Float32Array.from({ length: columns }, (_, column) =>
    Math.min(sky.far[column] ?? 0, sky.near[column] ?? 0),
  );
  const rows = Math.max(
    0,
    Math.ceil(ends.reduce((low, end) => Math.max(low, end), 0) * unit) + above,
  );
  const folds = new Map<
    number,
    { readonly made: Fold; readonly light: Float32Array; done: number }
  >();
  const work = (fold: number, to: number) => {
    let held = folds.get(fold);
    if (held === undefined) {
      held = { made: sky.foldAt(fold), light: new Float32Array(columns * rows), done: 0 };
      folds.set(fold, held);
    }
    for (; held.done < Math.min(rows, to); held.done += 1) {
      const v = (held.done - above + 0.5) / unit;
      for (let column = 0; column < columns; column += 1) {
        // Nothing where the land stands, which a step leaves as it is.
        held.light[held.done * columns + column] =
          v > (ends[column] ?? 0) ? -1 : clamp01(sky.sky(held.made, column, v)) * sky.gain;
      }
    }
    return held.light;
  };
  // The sky is the largest thing that moves, so its bands take turns.
  const turns = Math.max(2, Math.ceil((columns * rows) / 30_000));
  const tall = Math.ceil(rows / turns);
  return Array.from({ length: turns }, (_, turn): Part => {
    const box: Cells = {
      left: 0,
      top: turn * tall,
      right: columns,
      bottom: Math.min(rows, (turn + 1) * tall),
    };
    return {
      pose: (beat) => Math.max(0, beat - ((beat + turn) % turns)),
      cells: () => box,
      draw: (pose, within, field: Field) => {
        if (pose === 0) return;
        const fold = Math.floor(pose / FOLD);
        const past = (pose % FOLD) / FOLD;
        const share = smoothstep(0, 1, past);
        const from = work(fold, rows);
        const to = work(fold + 1, rows);
        work(fold + 2, Math.ceil((past * 1.2 + 0.02) * rows));
        for (const held of folds.keys()) if (held < fold - 1) folds.delete(held);
        for (let row = within.top; row < within.bottom; row += 1) {
          const line = row * columns;
          for (let at = line + within.left; at < line + within.right; at += 1) {
            const light = from[at] ?? 0;
            if (light < 0) continue;
            // A star is brighter than the light over it, and stays.
            const star = field.light[at] ?? 0;
            field.light[at] = star - light > 0.3 ? star : light + ((to[at] ?? 0) - light) * share;
          }
        }
      },
    };
  });
}

export const RIDGES = {
  low: {
    seed: 21,
    anchor: 3.89,
    horizon: 0.64,
    sunUp: 0.02,
    sunRadius: 0.02,
    halo: 2,
    band: 0.42,
    gain: 0.5,
    stars: 0,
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
    stars: 0.004,
    ridges: [
      { height: 0.42, pace: 0.62, tone: 0.2 },
      { height: 0.3, pace: 1.05, tone: 0.1 },
      { height: 0.17, pace: 1.9, tone: 0.035 },
    ],
  },
} satisfies Record<string, Mountains>;

export const FJORD = {
  low: { ...RIDGES.low, seed: 8, gain: 0.8 },
  risen: { ...RIDGES.risen, seed: 8, stars: 0.006 },
} satisfies Record<string, Mountains>;

export const DUNES = {
  low: {
    seed: 5,
    sunY: 0.34,
    sunRadius: 0.05,
    halo: 0.9,
    gain: 0.8,
    first: 0.6,
    step: 0.2,
    rise: 0.26,
    wide: 1.7,
    stars: 0,
  },
  risen: {
    seed: 31,
    sunY: 0.29,
    sunRadius: 0.07,
    halo: 0.3,
    gain: 1,
    first: 0.46,
    step: 0.13,
    rise: 0.16,
    wide: 0.62,
    stars: 0.004,
  },
} satisfies Record<string, Sands>;

export const AURORA = {
  low: {
    seed: 61,
    anchor: 0.9,
    horizon: 0.72,
    gain: 0.85,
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
    stars: 0.008,
  },
} satisfies Record<string, Northern>;

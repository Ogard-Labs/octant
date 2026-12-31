import { hashUnit, noise1 } from "./appBackdropScenes";
import {
  asideOf,
  cellsAround,
  clamp01,
  everywhere,
  glints,
  haze,
  lay,
  mix,
  noise2,
  peaks,
  perColumn,
  places,
  rippleNoise,
  rowNoise,
  smoothstep,
  spot,
  stars,
  type Beside,
  type Cells,
  type Field,
  type Grid,
  type Part,
  type Scene,
} from "./landscapeField";

export interface Coast {
  readonly seed: number;
  /** Where the sea ends. */
  readonly horizon: number;
  /** How tall the tower is, and how high the headland under it stands. */
  readonly tower: number;
  readonly headland: number;
  /** Where the moon stands over the horizon, or nothing while it is down. */
  readonly moonUp?: number;
  /** How far the beam points up from the level, or down where it is over 0. */
  readonly tilt: number;
  /** A card stands before the picture, so the tower stands beside it. */
  readonly beside?: Beside;
  readonly gain: number;
  /** How many of the sky's cells hold a star. */
  readonly stars: number;
}

/** How far to the side the tower stands, as a share of the room there. */
const TOWER_ASIDE = 0.74;
/** The steps between a landscape's shades. */
const SHADES = 7;
/** One turn of the lamp, in beats, and the pictures it is drawn in. */
const TURN = 128;
/** The turn a still picture holds: the beam out over the sea. */
const HELD = 58;

/** A lighthouse on its headland, the sea before it and the night over it. */
export function lighthouse(grid: Grid, coast: Coast): Scene {
  const { columns, unit, day, waits } = grid;
  const { horizon, seed } = coast;
  const x = places(grid, 0);
  const towerX = asideOf(grid, TOWER_ASIDE, coast.beside);
  const moonX = -0.72 * grid.aside;
  const moonY = horizon - (coast.moonUp ?? 0);
  const moon = coast.moonUp !== undefined;
  const moonRadius = Math.max(0.042, 3.2 / unit);

  // The land: how high it stands over the horizon, and how far it comes down over the water.
  const height = (at: number): number => {
    const dx = at - towerX;
    const cliff = smoothstep(-0.25, -0.1, dx + 0.02 * noise1(seed + 3, at * 31));
    const back = 0.6 * smoothstep(0.1, 0.9, dx) * (0.5 + peaks(seed + 4, at * 0.8 + 3));
    const rough = 0.012 * noise1(seed + 5, at * 24) + 0.02 * noise1(seed + 6, at * 7);
    // Under the tower it is level.
    const level = smoothstep(0.05, 0.11, Math.abs(dx - 0.03));
    return coast.headland * (cliff * (0.92 + back) + rough * 6 * cliff * level);
  };
  const shore = (at: number): number => {
    const dx = at - towerX;
    const out = smoothstep(-0.3, 0.6, dx);
    return (
      coast.headland * (1.15 * out + 0.22 * noise1(seed + 8, at * 17) * smoothstep(-0.34, -0.2, dx))
    );
  };
  const top = perColumn(x, (at) => {
    const up = height(at);
    return up < 0.004 ? Infinity : horizon - up;
  });
  const foot = perColumn(x, (at) => horizon + shore(at));
  // Low land far off on the other side, so the horizon is a place and not a line.
  const far = perColumn(x, (at) => {
    const there = smoothstep(-0.1, -0.5, at) * smoothstep(-2.6, -1.4, at);
    return horizon - 0.055 * there * peaks(seed + 14, at * 0.9 + 5);
  });

  const clouds = rowNoise(
    seed + 77,
    perColumn(x, (at) => at * 1.7),
  );
  const ripple = rippleNoise(
    seed + 301,
    perColumn(x, (at) => at * 3),
  );
  const streaks = rowNoise(
    seed + 401,
    perColumn(x, (at) => at * 6),
  );
  const fine = rowNoise(
    seed + 501,
    perColumn(x, (at) => at * 19),
  );

  const sky = (column: number, v: number, cloud: number): number => {
    const up = horizon - v;
    const at = x[column] ?? 0;
    if (day) {
      const paler = 0.66 + 0.24 * Math.exp(-Math.max(0, up) / 0.34);
      return paler + (cloud - 0.5) * 0.3 * smoothstep(0.02, 0.2, up);
    }
    let light = 0.05 + 0.3 * Math.exp(-Math.max(0, up) / 0.13) + 0.07 * Math.exp(-up / 0.6);
    light += (cloud - 0.52) * 0.24 * smoothstep(0.55, 0.02, up);
    if (moon) {
      const distance = Math.hypot(at - moonX, v - moonY);
      light += 0.26 * Math.exp(-distance / 0.13) + 0.1 * Math.exp(-distance / 0.45);
    }
    return light;
  };

  const land = (column: number, v: number): number | undefined => {
    const from = top[column] ?? Infinity;
    const to = foot[column] ?? 0;
    if (v < from || v > to) return undefined;
    const at = x[column] ?? 0;
    const dx = at - towerX;
    const under = v - from;
    // Layers of rock, broken by cracks, turned to the moon on the seaward side.
    const rock =
      noise2(seed + 21, at * 38 + v * 13, v * 66) * 0.6 + noise2(seed + 22, at * 90, v * 30) * 0.4;
    const facing = smoothstep(0.16, -0.24, dx);
    const grass = Math.exp(-under * 85);
    const wet = smoothstep(0.03, 0, to - v);
    if (day) {
      const stone = 0.07 + 0.3 * rock * (0.35 + 0.65 * facing);
      return clamp01(mix(stone, 0.34, grass * 0.8) - 0.06 * wet);
    }
    return clamp01(
      0.02 + (0.1 + 0.52 * facing) * rock * rock * 1.5 + 0.36 * grass * (0.4 + 0.6 * facing),
    );
  };

  const stand = (field: Field) => {
    if (night !== undefined) night.stand(field);
    if (moon) crescent(grid, field, moonX, moonY, moonRadius, day);
    // The headland is whole to its edge, also where the sky over it thins out.
    for (let row = 0; row < grid.rows; row += 1) {
      const v = (row - grid.above + 0.5) / unit;
      if (v < horizon - 1.8 * coast.headland) continue;
      for (let column = 0; column < columns; column += 1) {
        if (v >= (top[column] ?? Infinity) && v <= (foot[column] ?? 0))
          field.solid[row * columns + column] = 1;
      }
    }
    skerries(grid, field, coast, towerX);
    tower(grid, field, coast, towerX);
  };
  const night =
    day || coast.stars === 0
      ? undefined
      : stars(
          grid,
          {
            seed: seed + 700,
            share: coast.stars,
            bright: 0.92,
            sky: (column, row) => {
              const v = (row + 0.5) / unit;
              const at = x[column] ?? 0;
              return (
                v < horizon - 0.06 &&
                v < Math.min(top[column] ?? Infinity, far[column] ?? Infinity) - 0.02 &&
                Math.abs(at - towerX) > 0.08 &&
                Math.hypot(at - moonX, v - moonY) > moonRadius * 2.2
              );
            },
          },
          Math.floor(horizon * unit),
        );

  const parts: Array<Part> = [];
  parts.push(
    haze(grid, {
      seed: seed + 901,
      from: Math.floor((horizon - 0.2) * unit),
      to: Math.floor(horizon * unit),
      length: 0.62,
      thick: 0.045,
      slow: 6,
      weight: (column, row) => {
        const v = (row + 0.5) / unit;
        if (v > Math.min(top[column] ?? Infinity, far[column] ?? Infinity)) return 0;
        if (Math.abs((x[column] ?? 0) - towerX) < 0.06) return 0;
        const up = horizon - v;
        return (day ? 0.24 : 0.22) * smoothstep(0, 0.05, up) * smoothstep(0.2, 0.08, up);
      },
    }),
  );
  if (night !== undefined) parts.push(...night.parts);
  parts.push(
    ...glints(grid, {
      seed: seed + 31,
      count: day ? 16 : 22,
      light: day ? 0.95 : 0.8,
      length: (row) => 1 + 6 * Math.max(0, row / unit - horizon),
      place: (across, down) => {
        const depth = 0.02 + 0.42 * down * down;
        const spread = moon && !day ? 0.05 + depth * 0.5 : grid.aside * 0.9;
        const from = moon && !day ? moonX : -grid.aside * 0.35;
        const at = Math.min(from + (across - 0.5) * 2 * spread, towerX - 0.3);
        return [grid.middle + at * unit, (horizon + depth) * unit];
      },
    }),
  );
  parts.push(...lamp(grid, coast, towerX, foot));

  return {
    row: (row, out) => {
      const v = (row + 0.5) / unit;
      if (v <= horizon) {
        const cloud = clouds(v * 13);
        for (let column = 0; column < columns; column += 1) {
          const ground = land(column, v);
          const hill = v > (far[column] ?? Infinity) ? (day ? 0.5 : 0.1) : undefined;
          out[column] = clamp01(
            (ground ?? hill ?? sky(column, v, cloud[column] ?? 0)) * coast.gain,
          );
        }
        return;
      }
      const depth = v - horizon;
      // The nearer the water, the longer its waves.
      const near = Math.log1p(depth * 26);
      const wave = ripple(near * 11);
      const streak = streaks(near * 19);
      const small = fine(near * 31);
      for (let column = 0; column < columns; column += 1) {
        const ground = land(column, v);
        if (ground !== undefined) {
          out[column] = clamp01(ground * coast.gain);
          continue;
        }
        const at = x[column] ?? 0;
        const swell = (streak[column] ?? 0) * 0.6 + (small[column] ?? 0) * 0.4;
        // Foam where the water meets the rock.
        const foam =
          Math.exp(-(v - (foot[column] ?? 0)) * 130) *
          smoothstep(-0.36, -0.22, at - towerX) *
          (0.35 + 0.9 * (small[column] ?? 0));
        let light: number;
        if (day) {
          light = 0.74 - 0.36 * smoothstep(0, 0.6, depth) + (swell - 0.5) * 0.42 + foam * 0.4;
        } else {
          light = 0.035 + 0.24 * Math.exp(-depth * 11) + (swell - 0.45) * 0.17 + foam * 0.5;
          if (moon) {
            const width = 0.028 + depth * 0.42;
            const off = (at - moonX + ((wave[column] ?? 0) - 0.5) * 0.05 * (1 + depth * 6)) / width;
            const path = Math.exp(-off * off);
            light += path * smoothstep(0.4, 0.7, swell + 0.16 * path) * (0.8 - depth * 0.7);
          }
        }
        out[column] = clamp01(light * coast.gain);
      }
    },
    stand,
    parts,
  };
}

/** A young moon, with the rest of its disc just there. */
function crescent(grid: Grid, field: Field, x: number, y: number, radius: number, day: boolean) {
  const { unit } = grid;
  const [cx, cy] = [grid.middle + x * unit, y * unit + grid.above];
  const r = radius * unit;
  const box = cellsAround(grid, cx - r, cy - r, cx + r, cy + r);
  for (let row = box.top; row < box.bottom; row += 1) {
    for (let column = box.left; column < box.right; column += 1) {
      const [dx, dy] = [column + 0.5 - cx, row + 0.5 - cy];
      if (Math.hypot(dx, dy) > r) continue;
      const lit = Math.hypot(dx + r * 0.42, dy + r * 0.3) > r * 0.96;
      const at = row * field.columns + column;
      // Light and nothing solid, so it steps back where words stand on it.
      if (lit) field.light[at] = 1;
      else if (!day) field.light[at] = Math.min(0.3, field.light[at] ?? 0);
    }
  }
}

/** Two low rocks in the open water, dark with a wet edge, so the sea has a near and a far. */
function skerries(grid: Grid, field: Field, coast: Coast, towerX: number) {
  const { unit, day } = grid;
  for (const [index, [place, down, wide]] of (
    [
      [-0.42, 0.075, 0.07],
      [-0.82, 0.21, 0.14],
    ] as const
  ).entries()) {
    const cx = grid.middle + (towerX + place) * unit;
    const base = (coast.horizon + down) * unit + grid.above;
    const half = wide * unit;
    const box = cellsAround(grid, cx - half, base - half * 0.4, cx + half, base + 1);
    for (let column = box.left; column < box.right; column += 1) {
      const s = (column + 0.5 - cx) / half;
      if (Math.abs(s) >= 1) continue;
      const rise =
        half * 0.34 * (1 - s * s) * (0.45 + 0.8 * noise1(coast.seed + 40 + index, s * 5 + 9));
      const crest = base - rise;
      const from = Math.max(box.top, Math.floor(crest));
      for (let row = from; row <= Math.min(field.rows - 1, Math.floor(base)); row += 1) {
        const at = row * field.columns + column;
        // Its foot is the water's own light, broken, so it lies in the sea and not on it.
        if (row === Math.floor(base)) {
          if (day && hashUnit(coast.seed + 43, column) > 0.55) lay(field, at, 0.9 * coast.gain, 1);
          continue;
        }
        const under = row + 0.5 - crest;
        // The moon is on its left.
        const moonward = 0.12 + 0.88 * smoothstep(0.5, -0.7, s);
        const light = day
          ? 0.1 + 0.16 * Math.exp(-under * 0.5)
          : 0.03 + (under < 1.1 ? 0.3 : 0.1 * Math.exp(-under * 0.35)) * moonward;
        lay(field, at, light * coast.gain, 1);
      }
    }
  }
}

/** Where the tower's parts stand, in cells. */
function towerPlan(grid: Grid, coast: Coast, towerX: number) {
  const { unit } = grid;
  const height = Math.max(12, coast.tower * unit);
  // Whole cells, and an even number across, so the tower has two like sides.
  const half = Math.max(2, Math.round(height * 0.085));
  const cx = Math.round(grid.middle + towerX * unit);
  const ground = Math.round((coast.horizon - coast.headland * 0.9) * unit + grid.above);
  const lantern = Math.max(3, Math.round(height * 0.11));
  const gallery = ground - Math.round(height * 0.82);
  return { half, cx, ground, gallery, lantern, lampY: gallery - lantern / 2 - 0.5, height };
}

/** The tower: a tapered wall with two dark bands, a gallery, the lantern and its roof, and the keeper's house. */
function tower(grid: Grid, field: Field, coast: Coast, towerX: number) {
  const { day } = grid;
  const plan = towerPlan(grid, coast, towerX);
  const { cx, gallery, ground, half, height, lantern } = plan;
  const set = (column: number, row: number, light: number) => {
    if (column < 0 || column >= field.columns || row < 0 || row >= field.rows) return;
    // In whole shades: a wall this narrow, broken up in dots, was a smudge.
    lay(field, row * field.columns + column, Math.round(clamp01(light) * SHADES) / SHADES, 1);
  };
  /** The light on a round wall, `s` from its left edge (-1) to its right (1). */
  const round = (s: number): number =>
    day ? 0.96 - 0.5 * smoothstep(-0.1, 1, s) : 0.86 - 0.72 * smoothstep(-0.75, 0.75, s);
  const wide = (row: number): number =>
    half * mix(0.66, 1, clamp01((row - gallery) / Math.max(1, ground - gallery)));

  const houseWide = Math.round(half * 2.6);
  const houseTall = Math.max(3, Math.round(height * 0.1));
  const houseLeft = cx + half + 1;
  for (let step = 0; step < houseWide; step += 1) {
    const column = houseLeft + step;
    for (let up = 0; up < houseTall; up += 1) set(column, ground - up, day ? 0.82 : 0.4);
    // A roof with its ends sloped, and its long side to the moon.
    const roof = Math.min(step + 1, houseWide - step, Math.max(2, Math.round(houseTall * 0.7)));
    for (let up = 0; up < roof; up += 1)
      set(column, ground - houseTall - up, up === roof - 1 ? (day ? 0.4 : 0.34) : day ? 0.2 : 0.07);
  }
  for (const step of [0.28, 0.66]) {
    const column = houseLeft + Math.round(houseWide * step);
    set(column, ground - Math.ceil(houseTall / 2), day ? 0.16 : 0.06);
  }

  for (let row = gallery; row <= ground + 2; row += 1) {
    const share = (row - gallery) / Math.max(1, ground - gallery);
    const reach = wide(row);
    // A small tower has room for one band.
    const band =
      height > 30
        ? (share > 0.2 && share < 0.4) || (share > 0.62 && share < 0.82)
        : share > 0.36 && share < 0.66;
    for (let column = Math.ceil(cx - reach); column < cx + reach; column += 1) {
      const light = round((column + 0.5 - cx) / reach);
      set(column, row, band ? light * (day ? 0.3 : 0.22) : light);
    }
  }
  // A window in each pale band, and the door.
  const pale = day ? 0.18 : 0.08;
  for (const share of height > 30 ? [0.12, 0.52] : []) {
    const row = Math.round(mix(gallery, ground, share));
    set(cx - 1, row, pale);
    if (height > 30) set(cx - 1, row + 1, pale);
  }
  const door = Math.max(2, Math.round(height * 0.06));
  for (let up = 0; up < door; up += 1) set(cx - 1, ground - up, pale);

  // The gallery stands out a cell on each side, under a rail.
  const out = Math.round(wide(gallery)) + 1;
  for (let column = cx - out; column < cx + out; column += 1) {
    set(column, gallery, day ? 0.3 : 0.62 - 0.4 * smoothstep(-1, 1, (column - cx) / out));
    if (height > 30 && (column - cx + out) % 2 === 0) set(column, gallery - 1, day ? 0.36 : 0.36);
  }
  // The lantern's glass is dark until the lamp is lit, with bars at its sides.
  const room = Math.max(1, Math.round(wide(gallery) - 0.6));
  for (let up = 1; up <= lantern; up += 1) {
    for (let column = cx - room; column < cx + room; column += 1) {
      const bar = column === cx - room || column === cx + room - 1;
      set(column, gallery - up, bar ? (day ? 0.24 : 0.42) : day ? 0.62 : 0.14);
    }
  }
  const roof = Math.max(2, Math.round(room * 0.9));
  for (let up = 0; up < roof; up += 1) {
    const reach = Math.max(1, Math.round((room + 1) * Math.sqrt(1 - (up / roof) ** 2)));
    for (let column = cx - reach; column < cx + reach; column += 1)
      set(column, gallery - lantern - 1 - up, day ? 0.22 : column < cx ? 0.5 : 0.14);
  }
  set(cx - 1, gallery - lantern - 1 - roof, day ? 0.3 : 0.5);
  if (height > 30) set(cx - 1, gallery - lantern - 2 - roof, day ? 0.3 : 0.4);
}

/**
 * The lamp. Dark but for a pale point that comes and goes as its glass turns,
 * until something waits: then it is lit in ember, with its beam going round
 * over the sea and the light of it on the water.
 */
function lamp(grid: Grid, coast: Coast, towerX: number, foot: Float32Array): ReadonlyArray<Part> {
  const { unit, day, waits } = grid;
  const { cx, lampY, lantern, half } = towerPlan(grid, coast, towerX);
  if (!waits) {
    const row = Math.floor(lampY);
    return [
      {
        pose: (beat) => [3, 3, 2, 1, 0, 0, 1, 2][Math.floor((beat % 64) / 8)] ?? 0,
        cells: () => cellsAround(grid, cx - 1, row, cx - 1, row),
        draw: (pose, within, field) =>
          spot(field, within, cx - 1, row, day ? 0.7 + 0.1 * pose : 0.28 + 0.12 * pose),
      },
    ];
  }
  const sea = Math.max(0, Math.ceil(coast.horizon * unit) + grid.above);
  const glows = (field: Field, at: number, glow: number) => {
    if (glow > (field.ember[at] ?? 0)) field.ember[at] = Math.min(1, glow);
  };

  /** The beam as it is seen: long to the side, short and wide as it swings by. */
  const reach = 1.75 * unit;
  const turned = (pose: number) => {
    const angle = (2 * Math.PI * pose) / TURN;
    const towards = Math.sin(angle);
    return {
      dx: Math.cos(angle) * reach,
      dy: (coast.tilt + 0.08 * towards) * reach,
      wide: 0.055 + 0.05 * Math.max(0, towards),
    };
  };
  const beam: Part = {
    pose: (beat) => (beat + HELD) % TURN,
    cells: (pose) => {
      const { dx, dy, wide } = turned(pose);
      const spread = wide * Math.hypot(dx, dy) * 1.5 + 2;
      const cells = cellsAround(
        grid,
        Math.min(cx, cx + dx) - (dx < 0 ? 0 : spread),
        Math.min(lampY, lampY + dy - spread),
        Math.max(cx, cx + dx) + (dx > 0 ? 0 : spread),
        Math.max(lampY, lampY + dy + spread),
      );
      return { ...cells, bottom: Math.min(cells.bottom, sea) };
    },
    draw: (pose, within, field) => {
      const { dx, dy, wide } = turned(pose);
      const length = dx * dx + dy * dy;
      const size = Math.sqrt(length);
      for (let row = within.top; row < within.bottom; row += 1) {
        const y = row + 0.5 - lampY;
        for (let column = within.left; column < within.right; column += 1) {
          const x = column + 0.5 - cx;
          const share = (x * dx + y * dy) / length;
          if (share <= 0 || share >= 1) continue;
          const across = Math.abs(x * dy - y * dx) / size / (0.6 + share * size * wide);
          if (across > 1.5) continue;
          const at = row * field.columns + column;
          if ((field.solid[at] ?? 0) >= 1) continue;
          glows(
            field,
            at,
            0.95 *
              Math.exp(-across * across * 1.6) *
              (0.34 + 0.66 * Math.exp(-share * 2.6)) *
              smoothstep(1, 0.55, share),
          );
        }
      }
    },
  };

  /** The glow around the lamp, and the lamp itself, whole behind its glass. */
  const halo = lantern * 1.5;
  const around = cellsAround(
    grid,
    cx - halo * 4.4,
    lampY - halo * 4.4,
    cx + halo * 4.4,
    lampY + halo * 4.4,
  );
  const light: Part = {
    pose: () => 0,
    cells: () => ({ ...around, bottom: Math.min(around.bottom, sea) }),
    draw: (_, within, field) => {
      const foot = Math.round(lampY + lantern / 2 - 0.5);
      const wide = half > 3 ? 2 : 1;
      for (let row = within.top; row < within.bottom; row += 1) {
        const y = row + 0.5 - lampY;
        for (let column = within.left; column < within.right; column += 1) {
          const at = row * field.columns + column;
          if (row <= foot && row > foot - lantern && column >= cx - wide && column < cx + wide) {
            field.ember[at] = 1;
            continue;
          }
          const x = column + 0.5 - cx;
          let glow = 0.85 * Math.exp(-Math.sqrt(x * x + y * y) / halo);
          // The tower stays whole against it.
          if ((field.solid[at] ?? 0) >= 1) glow = 0;
          glows(field, at, glow);
        }
      }
    },
  };

  /**
   * The lamp lies on the water before the headland, broken by the same long
   * waves as the moon, and brightest while the beam goes by on that side.
   */
  const last = Math.min(grid.rows, Math.ceil((coast.horizon + 0.42) * unit) + grid.above);
  const pathX = towerX - 0.36;
  const lies = cellsAround(
    grid,
    grid.middle + (pathX - 0.46) * unit,
    sea,
    grid.middle + (pathX + 0.46) * unit,
    last - 1,
  );
  const wide = Math.max(0, lies.right - lies.left);
  const path = new Float32Array(wide * Math.max(0, lies.bottom - lies.top));
  for (let row = lies.top; row < lies.bottom; row += 1) {
    const depth = (row + 0.5 - grid.above) / unit - coast.horizon;
    const near = Math.log1p(Math.max(0, depth) * 26);
    for (let column = lies.left; column < lies.right; column += 1) {
      const at = (column + 0.5 - grid.middle) / unit;
      const off = (at - pathX) / (0.05 + depth * 0.5);
      const there = Math.exp(-off * off);
      if (there < 0.04 || depth <= 0 || depth < (foot[column] ?? 0) - coast.horizon) continue;
      const swell = noise2(coast.seed + 61, at * 7, near * 21);
      path[(row - lies.top) * wide + column - lies.left] =
        there * smoothstep(0.42, 0.74, swell + 0.12 * there) * 0.9 * smoothstep(0.42, 0.1, depth);
    }
  }
  const water: Part = {
    pose: (beat) => {
      const { dx, dy } = turned((beat + HELD) % TURN);
      return Math.round(4 * (Math.max(0, -dx / reach) + 0.4 * Math.max(0, dy / reach + 0.15) * 10));
    },
    cells: () => lies,
    draw: (pose, within, field) => {
      const share = Math.min(0.9, 0.42 + 0.11 * pose);
      for (let row = within.top; row < within.bottom; row += 1) {
        for (let column = within.left; column < within.right; column += 1) {
          const at = row * field.columns + column;
          if ((field.solid[at] ?? 0) < 1)
            glows(field, at, (path[(row - lies.top) * wide + column - lies.left] ?? 0) * share);
        }
      }
    },
  };
  return [water, beam, light];
}

export const COAST = {
  low: { seed: 17, horizon: 0.7, tower: 0.5, headland: 0.13, tilt: -0.15, gain: 0.92, stars: 0 },
  risen: {
    seed: 17,
    horizon: 0.5,
    tower: 0.25,
    headland: 0.075,
    tilt: -0.15,
    beside: { card: 0.8, edge: 0.045 },
    gain: 1,
    stars: 0.006,
  },
  // The lamp stands lower than a start screen's box, so its beam is seen under it.
  whole: {
    seed: 17,
    horizon: 0.54,
    tower: 0.36,
    headland: 0.1,
    moonUp: 0.34,
    tilt: 0.03,
    gain: 1,
    stars: 0.007,
  },
} satisfies Record<string, Coast>;

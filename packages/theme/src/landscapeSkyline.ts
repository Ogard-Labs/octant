import { hashUnit, noise1 } from "./noise";
import {
  asideOf,
  cellsAround,
  clamp01,
  lay,
  mix,
  noise2,
  perColumn,
  places,
  smoothstep,
  spot,
  stars,
  type Beside,
  type Field,
  type Grid,
  type Part,
  type Scene,
} from "./landscapeField";
import type { Colors } from "./landscapeInk";

export const SKYLINE_COLORS: Colors = {
  dark: [
    [0, "#0e1024"],
    [0.143, "#1b2252"],
    [0.286, "#35428e"],
    [0.429, "#574f9f"],
    [0.571, "#a4639f"],
    [0.714, "#e099bc"],
    [0.857, "#f1cacd"],
    [1, "#f4ead9"],
  ],
  light: [
    [0, "#504f93"],
    [0.143, "#6b69ab"],
    [0.286, "#918ec5"],
    [0.429, "#b7b2d9"],
    [0.571, "#dbc4d5"],
    [0.714, "#f1d8dc"],
    [1, "#fffaf8"],
  ],
};

export interface City {
  readonly seed: number;
  /** Where the water begins. */
  readonly shore: number;
  /** How tall the city is, as a share of its height behind a window. */
  readonly tall: number;
  /** The tallest of its towers, with the picture's lamp on its mast. */
  readonly beacon: Tower;
  readonly stars: number;
  /** How much of its light the night has. */
  readonly gain: number;
  /** Where a ferry is at first, on its way over the water. */
  readonly ferry?: number;
  /** A card stands before the picture, so the beacon is beside it. */
  readonly beside?: Beside;
}

/** How a tower ends: the one thing that tells it from the next from far away. Many are flat. */
const TOPS = ["steps", "slant", "dome", "gable", "notch", "halves"] as const;
type Top = (typeof TOPS)[number] | "flat";

interface Tower {
  /** Its place as a share of the room at its side. */
  readonly x: number;
  readonly wide: number;
  readonly tall: number;
  readonly top: Top;
  readonly mast: number;
}

/** The steps between a landscape's shades: a multiple of this prints whole, with no dither. */
const SHADE = 1 / 7;

/** A city across its water, lower towards the middle, with a glow over the horizon behind it. */
export function skyline(grid: Grid, city: City): Scene {
  const { above, columns, rows, unit } = grid;
  const still = painted(grid, city);
  const night =
    grid.day || city.stars === 0
      ? undefined
      : stars(
          grid,
          {
            seed: city.seed + 700,
            share: city.stars,
            bright: 0.6,
            sky: (column, row) =>
              (row + 0.5) / unit < city.shore - 0.6 &&
              (still.field.solid[(row + above) * columns + column] ?? 0) === 0,
          },
          Math.ceil(city.shore * unit),
        );
  const parts: Array<Part> = [
    ...(night?.parts ?? []),
    ...panes(grid, still),
    ...water(grid, city, still),
  ];
  if (city.ferry !== undefined && unit > 60) parts.push(ferry(grid, city, city.ferry));
  if (grid.waits) parts.push(glow(grid, city));
  return {
    row: (row, out) => {
      const from = (row + above) * columns;
      for (let column = 0; column < columns; column += 1)
        out[column] = still.field.light[from + column] ?? 0;
    },
    stand: (field) => {
      field.solid.set(still.field.solid.subarray(0, rows * columns));
      night?.stand(field);
    },
    parts,
  };
}

/** A lit window that goes on and off. */
interface Pane {
  readonly column: number;
  readonly row: number;
  readonly light: number;
}

interface Still {
  readonly field: Field;
  /** The same with every window dark: what the water mirrors. */
  readonly walls: Float32Array;
  readonly living: ReadonlyArray<Pane>;
  /** How much light the windows over each column send down to the water. */
  readonly streaks: Float32Array;
}

/** The sky and the city, painted once from the farthest to the nearest. */
function painted(grid: Grid, city: City): Still {
  const { above, columns, day, middle, rows, unit } = grid;
  const { gain, seed, shore } = city;
  const size = columns * rows;
  const field: Field = {
    columns,
    rows,
    light: new Float32Array(size),
    ember: new Float32Array(size),
    solid: new Float32Array(size),
  };
  const { light, solid } = field;
  const x = places(grid, 0);
  // The glow is a little left of the middle, and reaches the towers at both sides.
  const across = perColumn(x, (at) => 0.64 + 0.36 * Math.exp(-(((at + 0.14) / 0.9) ** 2)));
  const foot = Math.round(shore * unit) + above;
  for (let row = 0; row < rows; row += 1) {
    const high = Math.max(0, foot - row - 0.5) / unit;
    const rises = Math.exp(-((high / 0.44) ** 1.25));
    for (let column = 0; column < columns; column += 1) {
      const here = (across[column] ?? 0) * rises;
      light[row * columns + column] = day ? 0.9 - 0.2 * here : gain * 0.82 * here;
    }
  }
  drift(grid, city, field, foot);

  /** The light of each window, and nothing where there is none. */
  const windows = new Float32Array(size);
  // A picture as small as a tile holds only a few windows that can be made out.
  const few = Math.max(0.4, Math.min(1, unit / 90));
  const reach = Math.max(0.5, Math.min(1.5, grid.aside));
  for (const [index, far] of FAR.entries()) {
    const own = seed + 100 + index * 50;
    const behind = light.slice();
    const lanes = Math.ceil(columns / unit / far.step / 2) + 2;
    for (let lane = -lanes; lane <= lanes; lane += 1) {
      const at = (lane + 0.8 * hashUnit(own, lane)) * far.step;
      const grown = smoothstep(0.1, 1, Math.abs(at) / reach);
      // Only the farthest row goes on across the middle.
      if (index > 0 && grown < 0.06) continue;
      // They stand in quarters: here a cluster of tall ones, there a street of low roofs.
      const crowd = 0.3 + 0.9 * noise1(own + 9, at * 2.3);
      const odd = hashUnit(own + 2, lane);
      const wide = far.step * mix(0.6, 1.5, hashUnit(own + 1, lane)) * mix(1, 0.7, odd);
      const left = Math.round(middle + (at - wide / 2) * unit);
      // None of them is as tall as the one with the beacon.
      const tall = Math.min(0.6, far.low + far.high * grown * crowd + far.odd * odd ** 2.5);
      const building: Building = {
        seed: own + 1000 + lane * 17,
        left,
        right: Math.max(left + 3, Math.round(middle + (at + wide / 2) * unit)),
        foot,
        tall: Math.round(city.tall * tall * unit),
        top: TOPS[Math.floor(hashUnit(own + 3, lane) * 10)] ?? "flat",
        mast: odd > 0.72 ? Math.round(0.06 * unit) : 0,
        inner: at > 0 ? -1 : 1,
      };
      raise(field, building, (cell, side) => {
        windows[cell] = 0;
        const turned = side ? 0.1 : 0;
        light[cell] = day
          ? far.day + 0.7 * turned
          : Math.max((far.least + turned) * gain, (behind[cell] ?? 0) * (far.through + turned));
      });
      if (day) continue;
      for (const { bright, cell } of lit(field, building, far.lit * few))
        windows[cell] = bright * 0.8 * gain;
    }
    // The haze lies between one row of it and the next.
    for (let row = Math.max(0, foot - Math.round(0.16 * unit)); row < foot; row += 1) {
      if (row >= rows) break;
      const deep = 0.3 * smoothstep(0.16, 0, (foot - row) / unit);
      for (let column = 0; column < columns; column += 1) {
        const cell = row * columns + column;
        const haze = day ? 0.74 : gain * 0.56 * (across[column] ?? 0);
        light[cell] = mix(light[cell] ?? 0, haze, deep);
      }
    }
  }

  const sky = light.slice();
  const slim = Math.min(1, 0.45 + 0.55 * grid.aside);
  for (const [index, tower] of [...TOWERS, city.beacon].entries()) {
    const at = asideOf(grid, tower.x, tower === city.beacon ? city.beside : undefined);
    const half = Math.max(2, (tower.wide * slim * unit) / 2);
    const building: Building = {
      seed: seed + 400 + index * 31,
      left: Math.round(middle + at * unit - half),
      right: Math.round(middle + at * unit + half) + 1,
      foot,
      tall: Math.round(tower.tall * (tower === city.beacon ? 1 : city.tall) * unit),
      top: tower.top,
      mast: Math.round(tower.mast * unit),
      inner: at > 0 ? -1 : 1,
    };
    raise(
      field,
      building,
      (cell, side) => {
        windows[cell] = 0;
        const dusk = side ? Math.max(2 * SHADE, 0.6 * (sky[cell] ?? 0)) : 1.4 * SHADE * gain;
        lay(field, cell, day ? (side ? 3 : 2) * SHADE : dusk, 1);
      },
      // A line of air parts it from the towers behind it.
      (cell) => {
        if ((solid[cell] ?? 0) === 0) return;
        windows[cell] = 0;
        light[cell] = day ? 5 * SHADE : 0;
      },
    );
    for (const { bright, cell, side } of lit(field, building, day ? 0 : few))
      windows[cell] = day ? (side ? 2 : 1) * SHADE : bright * gain;
  }

  // Low roofs and trees before the towers' feet, with lamps along the quay.
  for (let column = 0; column < columns; column += 1) {
    const place = column - Math.round(middle);
    const at = place / unit;
    const aside = smoothstep(0.3, 0.9, Math.abs(at) / reach);
    const bush = noise1(seed + 61, at * 26) * 0.6 + noise1(seed + 62, at * 61) * 0.4;
    const tall = Math.round(unit * (0.011 + 0.03 * aside) * bush);
    for (let row = Math.max(0, foot - tall); row < Math.min(rows, foot); row += 1) {
      windows[row * columns + column] = 0;
      lay(field, row * columns + column, day ? mix(0.5, 2 * SHADE, aside) : 0.6 * SHADE, 1);
    }
    const lamp = (hashUnit(seed + 60, place) - 0.93) / 0.07;
    if (!day && lamp > 0 && foot > 0 && foot <= rows)
      windows[(foot - 1) * columns + column] = gain * mix(0.5, 0.95, lamp) * mix(0.75, 1, aside);
  }

  const walls = light.slice();
  const streaks = new Float32Array(columns);
  const living: Array<Pane> = [];
  for (const [cell, shines] of windows.entries()) {
    if (shines === 0) continue;
    const column = cell % columns;
    const row = (cell - column) / columns;
    // The water gives back no more than the lower floors.
    if (foot - row < 0.5 * unit) streaks[column] = (streaks[column] ?? 0) + shines;
    if (!day && hashUnit(seed + 90, (column - Math.round(middle)) * 311 + foot - row) < 0.08)
      living.push({ column, row, light: shines });
    else lay(field, cell, shines, 1);
  }
  return { field, walls, living, streaks };
}

/** Long thin clouds, lit from below. */
function drift(grid: Grid, city: City, { columns, light, rows }: Field, foot: number) {
  const { day, middle, unit } = grid;
  for (const [index, cloud] of CLOUDS.entries()) {
    const at = middle + cloud.x * unit;
    const long = cloud.long * unit;
    const last = Math.min(columns - 1, Math.floor(at + long));
    for (let column = Math.max(0, Math.ceil(at - long)); column <= last; column += 1) {
      const u = (column - at) / long;
      const body = (1 - u * u) * (0.35 + 0.9 * noise1(city.seed + 20 + index, u * cloud.long * 9));
      const thick = Math.max(1, cloud.thick * unit) * body;
      if (thick < 0.3) continue;
      const wave = 0.018 * noise1(city.seed + 40 + index, u * 2.2);
      const base = foot - (cloud.high + wave) * unit;
      for (let row = Math.floor(base - thick * 2); row <= base + thick; row += 1) {
        if (row < 0 || row >= rows) continue;
        const over = (base - row) / thick;
        const share = smoothstep(over < 0 ? 1 : 2, 0, Math.abs(over)) * smoothstep(0.1, 0.5, body);
        const cell = row * columns + column;
        light[cell] = clamp01((light[cell] ?? 0) + (day ? -0.3 : 0.2 * city.gain) * share);
      }
    }
  }
}

interface Building {
  readonly seed: number;
  readonly left: number;
  readonly right: number;
  readonly foot: number;
  readonly tall: number;
  readonly top: Top;
  readonly mast: number;
  /** Which of its sides is turned to the glow in the middle. */
  readonly inner: -1 | 1;
}

/** How far under a tower's highest point its roof lies at `u`, from -1 at its left edge to 1 at its right. */
function roof(top: Top, seed: number, u: number, wide: number, tall: number): number {
  const out = Math.abs(u);
  if (top === "steps") return out < 0.34 ? 0 : tall * (u < -0.7 || u > 0.6 ? 0.25 : 0.1);
  if (top === "slant") return ((u + 1) / 2) * Math.min(tall * 0.2, wide * 0.8);
  if (top === "dome") return (1 - Math.sqrt(Math.max(0, 1 - out * out))) * wide * 0.5;
  if (top === "gable") return out * wide * 0.7;
  if (top === "notch") return out < 0.3 ? Math.min(tall * 0.08, wide * 0.4) : 0;
  if (top === "halves") return u < 0.1 ? 0 : tall * 0.17;
  // A flat roof has a small house on it, for the lift.
  return Math.abs(u - 0.9 * (hashUnit(seed, 12) - 0.5)) < 0.4 ? 0 : Math.min(wide * 0.22, 4);
}

const roofsOf = ({ left, right, seed, tall, top }: Building): ReadonlyArray<number> =>
  Array.from({ length: right - left }, (_, step) =>
    Math.round(roof(top, seed, (2 * step) / (right - left - 1) - 1, right - left, tall)),
  );

/** Whether a column of it is on the side that takes the glow. */
const onSide = ({ inner, left, right, seed }: Building, step: number): boolean =>
  (inner > 0 ? right - left - 1 - step : step) / (right - left) < 0.3 + 0.35 * hashUnit(seed, 1);

/** Goes over one building cell by cell, and over the line around it first. */
function raise(
  { columns, rows }: Field,
  building: Building,
  paint: (cell: number, side: boolean) => void,
  around?: (cell: number) => void,
) {
  const { foot, left, right, tall } = building;
  const roofs = roofsOf(building);
  const rise = (step: number, from: number, to: number, each: (cell: number) => void) => {
    const column = left + step;
    if (column < 0 || column >= columns) return;
    for (let row = Math.max(0, from); row < Math.min(rows, to); row += 1)
      each(row * columns + column);
  };
  if (around !== undefined)
    for (let step = -1; step <= right - left; step += 1) {
      const under = Math.min(...[-1, 0, 1].map((by) => roofs[step + by] ?? tall));
      rise(step, foot - tall + under - 1, foot, around);
    }
  for (const [step, under] of roofs.entries()) {
    const side = onSide(building, step);
    rise(step, foot - tall + under, foot, (cell) => paint(cell, side));
  }
  // A mast stands in the middle of the highest roof.
  const least = Math.min(...roofs);
  const highest = roofs.flatMap((under, step) => (under === least ? [step] : []));
  const top = foot - tall + least;
  rise(highest[Math.floor(highest.length / 2)] ?? 0, top - building.mast, top, (cell) =>
    paint(cell, true),
  );
}

interface Lit {
  readonly cell: number;
  readonly side: boolean;
  readonly bright: number;
}

/** A building's lit windows: `share` of those it has awake, or nearly all it has when that is nothing. */
function lit({ columns, rows }: Field, building: Building, share: number): ReadonlyArray<Lit> {
  const { foot, left, right, seed, tall } = building;
  const wide = right - left;
  const roofs = roofsOf(building);
  // Each has windows of its own measure, and its own way of being awake: whole floors, a stair, or some rooms.
  const [beside, over] = [hashUnit(seed, 2) > 0.5 ? 2 : 3, hashUnit(seed, 3) > 0.6 ? 2 : 3];
  const habit = hashUnit(seed, 4);
  const stair = 1 + beside * Math.floor((hashUnit(seed, 5) * (wide - 2)) / beside);
  const awake = (step: number, floor: number) => {
    if (habit > 0.72) return hashUnit(seed + 8, floor) < 0.2 ? 0.8 : 0.04;
    if (habit < 0.24 && step === stair) return 0.85;
    const rooms =
      noise1(seed + 6, step * 0.16 + floor * 7.3) * 0.5 + noise1(seed + 7, floor * 0.22) * 0.9;
    return rooms > 0.74 ? 0.62 : 0.05;
  };
  const out: Array<Lit> = [];
  for (let step = 1; step < wide - 1; step += beside) {
    const column = left + step;
    if (column < 0 || column >= columns) continue;
    const under = Math.max(...[-1, 0, 1].map((by) => roofs[step + by] ?? 0));
    for (let floor = Math.ceil((under + 2) / over); floor * over < tall - 2; floor += 1) {
      const row = foot - tall + floor * over;
      const key = floor * 97 + step;
      const chance = share === 0 ? 0.75 : share * awake(step, floor);
      if (row < 0 || row >= rows || hashUnit(seed + 9, key) >= chance) continue;
      const bright = mix(0.6, 1, hashUnit(seed + 10, key) ** 1.5);
      out.push({ cell: row * columns + column, side: onSide(building, step), bright });
    }
  }
  return out;
}

/** Windows that go on and off, each in its own time. */
function panes(grid: Grid, still: Still): ReadonlyArray<Part> {
  return still.living.map(({ column, light, row }) => {
    const own = (column - Math.round(grid.middle)) * 211 + row - grid.above;
    const long = 90 + Math.floor(260 * hashUnit(7, own));
    const phase = Math.floor(hashUnit(8, own) * long);
    return {
      pose: (beat) => (hashUnit(9 + own, Math.floor((beat + phase) / long)) > 0.4 ? 1 : 0),
      cells: () => cellsAround(grid, column, row, column, row),
      draw: (pose, within, field) => {
        if (pose === 1) spot(field, within, column, row, light);
      },
    };
  });
}

/** Beats from one shape of the water to the next. */
const RIPPLE = 6;

/** The water, which gives the city back in strokes that the waves break. Its bands take turns to move. */
function water(grid: Grid, city: City, still: Still): ReadonlyArray<Part> {
  const { above, columns, day, middle, rows, unit } = grid;
  const { walls } = still;
  const seed = city.seed + 800;
  const foot = Math.round(city.shore * unit) + above;
  const beacon = middle + asideOf(grid, city.beacon.x, city.beside) * unit;
  // One light is a narrow stroke: it is as wide in every size of dot.
  const wide = Math.max(1, Math.round(0.012 * unit));
  const strokes = still.streaks.map((_, column) => {
    let sum = 0;
    for (let to = column - wide; to <= column + wide; to += 1)
      sum += (still.streaks[to] ?? 0) * (1 - Math.abs(to - column) / (wide + 1));
    return 1 - Math.exp(-(sum / wide) * 0.5);
  });
  const TALL = 4;
  return Array.from({ length: Math.max(0, Math.ceil((rows - foot) / TALL)) }, (_, band): Part => {
    const top = Math.max(0, foot + band * TALL);
    const box = { left: 0, top, right: columns, bottom: Math.min(rows, foot + (band + 1) * TALL) };
    return {
      pose: (beat) => Math.floor((beat + ((band * 5) % RIPPLE)) / RIPPLE),
      cells: () => box,
      draw: (pose, within, field) => {
        for (let row = within.top; row < within.bottom; row += 1) {
          const down = (row - foot + 0.5) / unit;
          const near = smoothstep(0, 0.4, down);
          const from = Math.max(0, foot - 1 - Math.round((row - foot) * 1.25));
          // The waves are longer and taller the nearer they come.
          const long = mix(9, 3.2, near);
          const crests = 84 * down ** 0.8 - pose * 0.05;
          for (let column = within.left; column < within.right; column += 1) {
            const at = (column - middle) / unit;
            const wave = noise2(seed, at * long * 0.7 + pose * 0.04, crests * 0.5);
            const sway = Math.round((wave - 0.5) * unit * mix(0.02, 0.12, near));
            const to = Math.max(0, Math.min(columns - 1, column + sway));
            const crest =
              0.62 * noise2(seed + 40, at * long - pose * 0.05, crests) +
              0.38 * noise2(seed + 70, at * long * 2.9 + pose * 0.07, crests * 1.7);
            const broken = mix(
              0.4 * (1 - near),
              1,
              smoothstep(0.32 + 0.1 * near, 0.6 + 0.08 * near, crest),
            );
            const mirrored = walls[from * columns + to] ?? 0;
            const stroke = (strokes[to] ?? 0) * Math.exp(-down / 0.18);
            const cell = row * field.columns + column;
            field.light[cell] = day
              ? mix(0.88, mirrored, (0.85 - 0.5 * near) * broken)
              : clamp01((0.86 * mirrored * (1 - 0.45 * near) + 0.5 * stroke) * broken);
            if (!grid.waits) continue;
            const aside = Math.abs(to - beacon) / unit;
            const spread = 0.014 + 0.05 * down;
            const lies = smoothstep(spread * 1.5, spread * 0.5, aside) * broken * (1 - 0.74 * near);
            field.ember[cell] = lies > 0.3 ? mix(0.42, 0.78, lies) : 0;
          }
        }
      },
    };
  });
}

/** Beats from one place of the ferry to the next, and the units it crosses before it comes again. */
const FERRY = { slow: 12, lap: 6.4 } as const;

/** A ferry on its way over, with its lights on. */
function ferry(grid: Grid, city: City, from: number): Part {
  const { above, day, middle, unit } = grid;
  const long = Math.round(0.15 * unit);
  const high = Math.ceil(0.08 * unit);
  const row = Math.round((city.shore + 0.16) * unit) + above;
  const lap = Math.round(FERRY.lap * unit);
  const start = Math.round((from + FERRY.lap / 2) * unit);
  const left = (pose: number) => Math.round(middle - lap / 2) + ((start + pose) % lap);
  const deck = Math.round(0.02 * unit) + 1;
  const hull = day ? 2 : 0;
  const cabin = day ? 4 : 2;
  const pane = day ? 2 : 6.3;
  /** Its shade at `u` along it and `up` cells over the water, if it is there. */
  const shape = (u: number, up: number): number | undefined => {
    const along = u / (long - 1);
    if (up < deck)
      return along >= (up === 0 ? 0.06 : 0) && along <= (up === 0 ? 0.92 : 1) ? hull : undefined;
    const over = (up - deck) / unit;
    if (over < 0.026) {
      if (along < 0.12 || along > 0.76) return undefined;
      return up === deck + 1 && u % 2 === 0 && along > 0.16 && along < 0.72 ? pane : cabin;
    }
    const house = over < 0.042 && along > 0.5 && along < 0.68;
    return house || (over < 0.05 && along > 0.22 && along < 0.31) ? cabin : undefined;
  };
  return {
    pose: (beat) => Math.floor(beat / FERRY.slow) % lap,
    cells: (pose) => cellsAround(grid, left(pose), row - high, left(pose) + long - 1, row + high),
    draw: (pose, within, field) => {
      for (let y = within.top; y < within.bottom; y += 1)
        for (let x = within.left; x < within.right; x += 1) {
          const u = x - left(pose);
          const at = y * field.columns + x;
          const shade = y <= row ? shape(u, row - y) : undefined;
          if (shade !== undefined) field.light[at] = shade * SHADE;
          // Its windows lie broken on the water under it.
          if (y <= row + 1 || day || shape(u, deck + 1) !== pane) continue;
          const share = 0.9 - (y - row) / high;
          if (hashUnit(77 + y - row, u + pose) < share) field.light[at] = mix(0.3, 0.7, share);
        }
    },
  };
}

/** In which order the cells of a wall take the beacon's light by day, when less of it is fewer warm dots. */
const ORDER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** The beacon on its mast, and its light in the haze around it. */
function glow(grid: Grid, city: City): Part {
  const { above, middle, unit } = grid;
  const { beacon, shore } = city;
  const x = Math.round(middle + asideOf(grid, beacon.x, city.beside) * unit);
  const foot = Math.round(shore * unit) + above;
  const y = foot - Math.round(beacon.tall * unit) - Math.round(beacon.mast * unit);
  const reach = 0.34 * unit;
  const box = cellsAround(grid, x - reach, y - reach, x + reach, y + reach);
  const size = Math.max(1, Math.round(0.011 * unit));
  return {
    pose: () => 0,
    cells: () => box,
    draw: (_, within, field) => {
      for (let row = within.top; row < within.bottom; row += 1)
        for (let column = within.left; column < within.right; column += 1) {
          const at = row * field.columns + column;
          const from = Math.hypot(column - x, row - y);
          const far = from / unit;
          const wall = (field.solid[at] ?? 0) > 0;
          const order = ((ORDER[((row - y) & 3) * 4 + ((column - x) & 3)] ?? 0) + 0.5) / 16;
          const air = 0.66 * Math.exp(-far / 0.05) + 0.2 * Math.exp(-((far / 0.14) ** 2));
          const falls = wall ? Math.max(air, 0.95 * Math.exp(-far / 0.145)) : air;
          if (from <= size + 0.3) field.ember[at] = 1;
          else if (wall && grid.day)
            field.ember[at] = 1.2 * Math.exp(-far / 0.09) > order ? 0.7 : 0;
          else field.ember[at] = Math.min(0.78, falls * smoothstep(0.34, 0.2, far));
        }
    },
  };
}

/** The clouds over the city: where each is, and how high over the water. */
const CLOUDS = [
  { x: -0.62, high: 0.5, long: 0.5, thick: 0.016 },
  { x: 0.1, high: 0.4, long: 0.44, thick: 0.014 },
  { x: -0.3, high: 0.31, long: 0.62, thick: 0.02 },
  { x: 0.74, high: 0.46, long: 0.56, thick: 0.018 },
  { x: 0.42, high: 0.25, long: 0.4, thick: 0.012 },
  { x: -1.3, high: 0.38, long: 0.5, thick: 0.016 },
  { x: 1.5, high: 0.34, long: 0.52, thick: 0.014 },
] as const;

/** The city behind its nearest towers, the farthest first: only shapes, and a few lights. */
const FAR = [
  { step: 0.045, low: 0.05, high: 0.14, odd: 0.1, through: 0.56, least: 0, day: 0.56, lit: 0.2 },
  { step: 0.085, low: 0.06, high: 0.5, odd: 0.14, through: 0.34, least: 0.17, day: 0.45, lit: 0.5 },
] as const;

/** The towers by the water, those farther off first. */
const TOWERS: ReadonlyArray<Tower> = [
  { x: -0.55, wide: 0.12, tall: 0.34, top: "flat", mast: 0 },
  { x: 0.5, wide: 0.13, tall: 0.3, top: "dome", mast: 0 },
  { x: -0.98, wide: 0.15, tall: 0.68, top: "steps", mast: 0.05 },
  { x: 0.97, wide: 0.14, tall: 0.64, top: "halves", mast: 0 },
  { x: -0.69, wide: 0.13, tall: 0.5, top: "slant", mast: 0 },
  { x: 0.62, wide: 0.12, tall: 0.47, top: "notch", mast: 0 },
  { x: -0.83, wide: 0.14, tall: 0.6, top: "flat", mast: 0.08 },
  { x: 0.87, wide: 0.15, tall: 0.5, top: "gable", mast: 0 },
];

const CITY = { seed: 3, tall: 1, stars: 0.0016 } as const;

export const SKYLINE = {
  low: {
    ...CITY,
    shore: 0.76,
    tall: 0.6,
    beacon: { x: 0.74, wide: 0.13, tall: 0.5, top: "steps", mast: 0.08 },
    stars: 0,
    gain: 0.7,
  },
  risen: {
    ...CITY,
    shore: 0.74,
    tall: 0.58,
    beacon: { x: 0.74, wide: 0.12, tall: 0.39, top: "steps", mast: 0.08 },
    gain: 1,
    beside: { card: 0.8, edge: 0.045 },
  },
  whole: {
    ...CITY,
    shore: 0.62,
    beacon: { x: 0.74, wide: 0.13, tall: 0.7, top: "steps", mast: 0.11 },
    gain: 1,
    ferry: -0.47,
  },
} satisfies Record<string, City>;

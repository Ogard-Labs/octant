import { hashUnit, noise1 } from "./noise";
import {
  asideOf,
  cellsAround,
  clamp01,
  haze,
  lay,
  mix,
  perColumn,
  places,
  rowNoise,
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

export const PINES_COLORS: Colors = {
  dark: [
    [0, "#0b130f"],
    [0.14, "#193026"],
    [0.38, "#3a6148"],
    [0.64, "#84ab78"],
    [0.84, "#d6deb2"],
    [1, "#f4f8d6"],
  ],
  light: [
    [0, "#3f6350"],
    [0.2, "#759a80"],
    [0.45, "#aec8ad"],
    [0.72, "#dbe6d0"],
    [1, "#fdfdf4"],
  ],
};

export interface Forest {
  readonly seed: number;
  /** Where the moon hangs in the mist, in units from the middle and from the top of the land. */
  readonly moon: readonly [x: number, v: number];
  /** Whether it is up, or only its light is there. */
  readonly risen: boolean;
  /** The rows of trees, the farthest first. */
  readonly rows: ReadonlyArray<Row>;
  /** Where the meadow before them begins. */
  readonly meadow: number;
  /** The great trees at the sides. */
  readonly near: ReadonlyArray<Near>;
  readonly lantern?: Lantern;
  /** The share of the sky's cells that hold a star. */
  readonly stars: number;
  /** How many fireflies there are by night. */
  readonly flies: number;
  /** How much of its light the mist has by night. */
  readonly gain: number;
  /** A card stands before the picture, so the lantern hangs beside it. */
  readonly beside?: Beside;
}

interface Row {
  /** Where its trees stand in the middle. The ground is a little higher far out. */
  readonly foot: number;
  readonly tall: number;
  readonly step: number;
  /** How far from the middle the first of them stands. */
  readonly open: number;
  /** How much of the light behind them comes through. */
  readonly through: readonly [night: number, day: number];
  /** How light the mist is that lies at their feet by night, in the middle and far out. */
  readonly mist: readonly [middle: number, aside: number];
}

/** The lantern by the meadow: how high it hangs, and where its post stands. */
interface Lantern {
  readonly v: number;
  readonly foot: number;
}

interface Near {
  /** Its place as a share of the room at its side. */
  readonly x: number;
  readonly foot: number;
  readonly tall: number;
  readonly wide: number;
}

/** The steps between a landscape's shades. */
const SHADES = 7;

/** A picture with fewer cells to a unit is a tile or a strip. */
const SMALL = 60;

/** Spruces row behind row with the mist between them, and a low moon behind the last. */
export function pines(grid: Grid, wood: Forest): Scene {
  const { above, columns, rows, unit } = grid;
  const still = painted(grid, wood);
  const parts: Array<Part> = [...drifts(grid, wood, still)];
  // A few stars are left over the mist, and thin out towards it.
  const night =
    grid.day || wood.stars === 0
      ? undefined
      : stars(
          grid,
          {
            seed: wood.seed + 700,
            share: wood.stars,
            bright: 0.72,
            sky: (column, row) => {
              const chance = hashUnit(
                wood.seed + 701,
                row * 613 + Math.round(column - grid.middle),
              );
              const open = (still.solid[(row + above) * columns + column] ?? 0) === 0;
              return open && (row + 0.5) / unit < 0.1 - 0.5 * chance ** 2;
            },
          },
          Math.ceil(0.1 * unit),
        );
  if (night !== undefined) parts.push(...night.parts);
  if (!grid.day) parts.push(...fireflies(grid, wood, still));
  if (wood.lantern !== undefined && grid.waits)
    parts.push(glow(grid, planOf(grid, wood, wood.lantern), still));
  return {
    row: (row, out) => {
      const from = (row + above) * columns;
      for (let column = 0; column < columns; column += 1)
        out[column] = still.light[from + column] ?? 0;
    },
    stand: (field) => {
      field.solid.set(still.solid.subarray(0, rows * columns));
      night?.stand(field);
    },
    parts,
  };
}

/** The veils of the mist: how long and thick their folds are, how slowly each drifts and how much of it there is. */
const VEILS = [
  { length: 0.62, thick: 0.13, slow: 4, share: 0.62 },
  { length: 0.34, thick: 0.08, slow: 8, share: 0.5 },
] as const;

/**
 * The mist as it drifts: two veils that pass over each other, so it changes as
 * it goes. It is as light as what it lies before, and never lies before a near
 * tree. Its bands take turns, so a step stays short.
 */
function drifts(grid: Grid, wood: Forest, still: Field): ReadonlyArray<Part> {
  const { above, columns, day, unit } = grid;
  const from = Math.round(-0.06 * unit);
  const to = Math.round((wood.meadow + 0.16) * unit);
  const tall = Math.max(4, Math.min(Math.ceil((to - from) / 8), Math.floor(9000 / columns)));
  return Array.from({ length: Math.ceil((to - from) / tall) }, (_, band) =>
    VEILS.map(({ length, share, slow, thick }, index): Part => {
      const veil = haze(grid, {
        seed: wood.seed + 965 + index * 50,
        from: from + band * tall,
        to: Math.min(to, from + (band + 1) * tall),
        length,
        thick,
        slow,
        weight: (column, row) => {
          const at = (row + above) * columns + column;
          if ((still.solid[at] ?? 0) > 0) return 0;
          const v = (row + 0.5) / unit;
          const there = smoothstep(-0.06, 0.16, v) * smoothstep(wood.meadow + 0.16, wood.meadow, v);
          return there * share * (day ? 0.4 : Math.min(0.4, 0.88 * (still.light[at] ?? 0)));
        },
      });
      return { ...veil, pose: (beat) => veil.pose(beat + band) };
    }),
  ).flat();
}

/** How far out the moon's light reaches. In a narrow picture it is gone before it meets the near trees. */
const reachOf = (grid: Grid) => mix(0.2, 0.68, smoothstep(0.5, 1, grid.aside));

/** The wood as it stands, painted once from the farthest to the nearest. */
function painted(grid: Grid, wood: Forest): Field {
  const { above, columns, day, rows, unit } = grid;
  const { seed } = wood;
  const size = columns * rows;
  const field: Field = {
    columns,
    rows,
    light: new Float32Array(size),
    ember: new Float32Array(size),
    solid: new Float32Array(size),
  };
  const x = places(grid, 0);
  const near = perColumn(x, (at) => Math.exp(-((at / reachOf(grid)) ** 2)));
  const broad = rowNoise(
    seed + 11,
    perColumn(x, (at) => at * 1.2),
  );
  const thin = rowNoise(
    seed + 12,
    perColumn(x, (at) => at * 3.7),
  );
  /** How much thicker or thinner the mist is at each place, around 0. */
  const folds = new Float32Array(size);
  for (let row = 0; row < rows; row += 1) {
    const v = (row - above + 0.5) / unit;
    const wide = broad(v * 7);
    const small = thin(v * 16);
    for (let column = 0; column < columns; column += 1)
      folds[row * columns + column] = (wide[column] ?? 0) * 0.6 + (small[column] ?? 0) * 0.4 - 0.5;
  }

  const [moonX, moonV] = wood.moon;
  const radius = Math.max(0.056, 4.2 / unit);
  // The mist stands higher in one place than in another.
  const heights = perColumn(
    x,
    (at) => 0.24 * (noise1(seed + 21, at * 1.15) - 0.5) + 0.1 * (noise1(seed + 22, at * 3.3) - 0.5),
  );
  for (let row = 0; row < rows; row += 1) {
    const v = (row - above + 0.5) / unit;
    for (let column = 0; column < columns; column += 1) {
      const at = row * columns + column;
      const fold = folds[at] ?? 0;
      const lies = near[column] ?? 0;
      const up = Math.max(0, moonV + 0.12 - v - (heights[column] ?? 0));
      const middle = Math.exp(-((up / 0.4) ** 1.7));
      const aside = Math.exp(-((up / 0.4) ** 2));
      const from = Math.hypot((x[column] ?? 0) - moonX, v - moonV);
      // The mist it hangs in takes some of its lower edge.
      const disc = wood.risen
        ? smoothstep(radius * 1.12, radius * 0.9, from) *
          (1 - 0.3 * smoothstep(-0.2, 1, (v - moonV) / radius))
        : 0;
      const light = day
        ? 0.72 + 0.2 * mix(0.6 * aside, middle, lies) + 0.16 * fold
        : wood.gain * mix(0.28 * aside, 0.43 * middle, lies) * (1 + 0.8 * fold) +
          (wood.risen ? 0.4 * Math.exp(-from / 0.15) : 0);
      field.light[at] = clamp01(Math.max(light, disc));
    }
  }

  for (const [index, row] of wood.rows.entries()) {
    const ground = perColumn(
      x,
      (at) =>
        row.foot -
        0.05 * smoothstep(0.1, 1.3, Math.abs(at)) +
        0.03 * (noise1(seed + 40 + index, at * 2.1) - 0.5),
    );
    rowOfTrees(grid, field, row, ground, seed + 100 + index * 37);
    // The mist lies deepest at their feet, and over the ground before them. By
    // day it closes before the meadow cuts a dark tree off, which would hover.
    const [middle, aside] = row.mist;
    const closes = day ? wood.meadow + 0.03 : 1;
    for (let line = 0; line < rows; line += 1) {
      const v = (line - above + 0.5) / unit;
      for (let column = 0; column < columns; column += 1) {
        const foot = Math.min(closes, ground[column] ?? 0);
        const at = line * columns + column;
        const fold = folds[at] ?? 0;
        const deep = smoothstep(foot - 0.15 - 0.16 * fold, foot, v);
        if (deep <= 0) continue;
        const mist = day
          ? mix(0.88, 1, near[column] ?? 0) - 0.05 * index + 0.16 * fold
          : wood.gain * mix(aside, middle, near[column] ?? 0) * (1 + 0.9 * fold);
        field.light[at] = mix(field.light[at] ?? 0, clamp01(mist), deep);
      }
    }
  }
  meadow(grid, field, wood);
  const behind = field.light.slice();
  const slim = Math.min(1, 0.34 + 0.55 * grid.aside);
  for (const [index, { x: share, foot, tall, wide }] of wood.near.entries()) {
    // A narrow picture has no room for those at its very edge.
    if (grid.aside < 0.8 && Math.abs(share) > 0.9) continue;
    const tree: Spruce = {
      seed: seed + 500 + index * 61,
      x: grid.middle + asideOf(grid, share) * unit,
      foot: foot * unit,
      above,
      tall: tall * unit,
      wide: wide * slim * unit,
      lean: (hashUnit(seed + 9, index) - 0.5) * 0.05 * unit,
      light: grid.middle,
      solid: true,
      behind,
      through: day ? 0 : 0.1,
      // By day a tree is paler the farther off it stands, so one is not lost in the next.
      dim: day ? Math.round(mix(3, 1, smoothstep(0.92, 1.03, foot))) : 2,
      lit: day ? 2 : 4,
      steady: day,
    };
    grow(field, tree, unit < SMALL);
  }
  if (wood.lantern !== undefined) hang(field, planOf(grid, wood, wood.lantern), day);
  return field;
}

/** One row of the wood, its trees uneven in height and in the room between them. */
function rowOfTrees(grid: Grid, field: Field, row: Row, ground: Float32Array, seed: number) {
  const { above, columns, day, middle, unit } = grid;
  const step = Math.max(row.step, 5 / unit);
  const reach = Math.ceil(columns / unit / step / 2) + 2;
  const behind = field.light.slice();
  // A narrow picture has a narrower clearing.
  const open = row.open * Math.min(1, 0.2 + 0.8 * grid.aside);
  for (let index = -reach; index <= reach; index += 1) {
    const place = (index + 0.1 + 0.8 * hashUnit(seed, index)) * step;
    const from = Math.abs(place);
    if (from < open || hashUnit(seed + 1, index) < 0.12) continue;
    const grown =
      (0.5 + 0.5 * smoothstep(open, open + 0.6, from)) *
      (0.6 + 0.5 * hashUnit(seed + 2, index)) *
      (0.72 + 0.5 * noise1(seed + 3, place * 1.9));
    const x = middle + place * unit;
    const column = Math.max(0, Math.min(columns - 1, Math.round(x)));
    const foot = (ground[column] ?? row.foot) * unit;
    const tall = row.tall * grown * unit;
    const tree = {
      seed: seed + 1000 + index * 13,
      x,
      foot,
      above,
      tall,
      wide: tall * (0.14 + 0.06 * hashUnit(seed + 4, index)),
      lean: 0,
      light: middle,
      solid: false,
      behind,
      through: row.through[day ? 1 : 0],
      dim: day ? 0 : 2,
      lit: 1,
    };
    grow(field, tree, unit < SMALL);
  }
}

interface Spruce {
  readonly seed: number;
  readonly x: number;
  /** Its foot in the land's own rows, and the rows of sky over those: more sky rounds no bough another way. */
  readonly foot: number;
  readonly above: number;
  readonly tall: number;
  /** Half its width where its skirt is widest. */
  readonly wide: number;
  /** How far its top stands aside of its foot. */
  readonly lean: number;
  /** The column its light comes from. */
  readonly light: number;
  /** Whether it stands whole where the sky around it thins out. */
  readonly solid: boolean;
  /** The light behind it, and how much of that comes through. */
  readonly behind: Float32Array;
  readonly through: number;
  /** Its shade before a dark sky, and how many more a bough has in the light. */
  readonly dim: number;
  /** By day a near tree is the same print whatever stands behind it. */
  readonly steady?: boolean;
  readonly lit: number;
}

/**
 * A cell of a tree: `gleam` is how much light falls on it there, and what is
 * deep in the tree has none. Before the dark sky a tree is a dim shape, and
 * before the lit mist a dark one. In whole shades: a bough this thin, broken
 * up in dots, was noise.
 */
function put(
  field: Field,
  tree: Spruce,
  column: number,
  line: number,
  gleam: number,
  deep = false,
) {
  const row = line + tree.above;
  if (column < 0 || column >= field.columns || row < 0 || row >= field.rows) return;
  const at = row * field.columns + column;
  const behind = tree.behind[at] ?? 0;
  const dark = behind * tree.through * SHADES;
  const body =
    deep && tree.solid ? 0 : mix(Math.max(dark, tree.dim), dark, smoothstep(0.17, 0.33, behind));
  const own = tree.steady === true ? tree.dim - (deep ? 1 : 0) : body;
  const light = Math.round(own + tree.lit * gleam) / SHADES;
  if (tree.solid) lay(field, at, light, 1);
  else field.light[at] = light;
}

/** A tree has boughs of its own where there are cells enough to draw them, which a tile and a strip have not. */
function grow(field: Field, tree: Spruce, small: boolean) {
  if (small || tree.tall < 46) spire(field, tree);
  else spruce(field, tree);
}

/** A spruce so far off that only its shape is left: a bare top, and boughs that step out on either side. */
function spire(field: Field, tree: Spruce) {
  const { foot, seed, tall, wide } = tree;
  const side = tree.light < tree.x ? 1 : 2;
  const top = Math.round(foot - tall);
  const middle = Math.round(tree.x);
  const every = Math.max(2.4, tall * 0.085);
  for (let down = 0; down < tall; down += 1) {
    const t = down / tall;
    const reach = (way: number): number => {
      const tier = (down + hashUnit(seed + way, 1) * every) / every;
      const out = 0.74 + 0.44 * (tier - Math.floor(tier));
      const uneven = 0.82 + 0.36 * hashUnit(seed + way, 7 + Math.floor(tier));
      return t < 0.08 ? 0 : Math.round(wide * (0.1 + 0.9 * t ** 0.92) * out * uneven);
    };
    const [left, right] = [reach(1), reach(2)];
    // A near one takes some light on the side that is turned to it.
    const edge = side === 1 ? middle - left : middle + right;
    const gleam = tree.solid ? 0.6 * hashUnit(seed + 3, down) : 0;
    for (let column = middle - left; column <= middle + right; column += 1)
      put(field, tree, column, top + down, Math.abs(column - edge) < 2 ? gleam : 0);
  }
}

/**
 * One spruce. Its boughs stand in whorls around the trunk and are drawn from
 * the lowest up and from the back to the front, so each hangs over the one
 * under it and only its tip is left in the light.
 */
function spruce(field: Field, tree: Spruce) {
  const { foot, lean, seed, tall, wide } = tree;
  const side = tree.light < tree.x ? -1 : 1;
  const top = foot - tall;
  const trunk = (down: number) => tree.x + lean * (1 - down / tall);
  const thick = Math.max(0.5, tall * 0.011);
  for (let down = tall * 0.5; down < tall; down += 1) {
    const middle = trunk(down);
    for (let column = Math.round(middle - thick); column < Math.round(middle + thick); column += 1)
      put(field, tree, column, Math.round(top + down), 0, true);
  }
  const every = Math.max(2, 1.1 + tall * 0.029);
  const whorls = Math.floor((tall * 0.93) / every);
  for (let whorl = whorls; whorl >= 0; whorl -= 1) {
    // They stand closer towards the top.
    const t = 0.025 + 0.95 * ((whorl + 0.6 * hashUnit(seed, whorl)) / (whorls + 1)) ** 1.22;
    const root = t * tall;
    const long =
      wide *
      (0.05 + 0.95 * t ** 0.86) *
      (1 - 0.2 * smoothstep(0.86, 1, t)) *
      (0.74 + 0.42 * hashUnit(seed + 1, whorl));
    // The top reaches up, the middle stands out and the skirt hangs.
    const droop = mix(-0.35, 0.62, smoothstep(0, 0.5, t));
    const turn = hashUnit(seed + 2, whorl) * 6.28;
    const boughs = [0, 1, 2, 3, 4, 5]
      .map((index) => turn + (index + 0.5 * hashUnit(seed + 3, whorl * 7 + index)) * 1.047)
      .toSorted((one, other) => Math.sin(one) - Math.sin(other));
    for (const [index, angle] of boughs.entries()) {
      const [out, front] = [Math.cos(angle), Math.sin(angle)];
      const size = long * (0.8 + 0.36 * hashUnit(seed + 4, whorl * 7 + index));
      const reach = Math.abs(out) * size;
      const way = out < 0 ? -1 : 1;
      const from = trunk(root);
      const facing = way === side ? 1 : tree.solid ? 0.42 : 0;
      const gleam = facing * (0.5 + 0.5 * hashUnit(seed + 5, whorl * 11 + index));
      const hangs = Math.min(every * 1.15, 1 + size * 0.3);
      // By night its far side goes dark, so that one tree stands clear of the next.
      const hidden =
        tree.steady !== true &&
        way !== side &&
        hashUnit(seed + 7, whorl * 7 + index) < 0.92 * smoothstep(0.1, 0.5, t);
      for (let step = 0; step <= reach; step += 1) {
        const u = step / Math.max(1, reach);
        const fall = size * (droop * (u - 0.36 * u * u) + 0.1 * front * u);
        const row = Math.round(top + root + fall);
        const column = Math.round(from + way * step);
        const hang =
          hangs *
          (0.35 + Math.sin(Math.PI * Math.min(1, 0.16 + u * 0.8))) *
          (0.5 + 0.75 * hashUnit(seed + 6, way * step * 5 + whorl * 3 + index));
        put(field, tree, column, row, gleam * (0.1 + 0.9 * u), hidden);
        for (let down = 1; down <= hang; down += 1)
          put(field, tree, column, row + down, 0, hidden || u < 0.3 || down > hang * 0.7);
      }
    }
  }
  // The leader, bare at its top.
  for (let down = 0; down < tall * 0.05; down += 1)
    put(field, tree, Math.round(trunk(down)), Math.round(top + down), 0.5);
}

/**
 * The clearing before the wood: one low swell of ground behind the other, each
 * with its grass standing up before the mist, long in one place and short in
 * the next.
 */
function meadow(grid: Grid, field: Field, wood: Forest) {
  const { above, columns, day, middle, unit } = grid;
  const seed = wood.seed + 60;
  const LINES = 5;
  for (let line = 0; line < LINES; line += 1) {
    const depth = line / (LINES - 1);
    const from = wood.meadow + 0.3 * depth ** 1.2;
    const long = Math.max(2, mix(0.03, 0.11, depth) * unit);
    for (let column = 0; column < columns; column += 1) {
      const place = (column + 0.5 - middle) / unit;
      const swell =
        from +
        0.07 * (noise1(seed + line, place * 1.7) - 0.5) +
        0.02 * (noise1(seed + 10 + line, place * 6) - 0.5);
      const top = Math.round(swell * unit) + above;
      const lit = Math.exp(-(((place - wood.moon[0]) / reachOf(grid)) ** 2));
      const light = day
        ? mix(0.84, 0.5, depth)
        : wood.gain * mix(0.34, 0.06, depth ** 1.3) * (0.5 + 0.5 * lit);
      const blade = hashUnit(seed + 20 + line, 4096 + column - Math.round(middle));
      const grows =
        smoothstep(0.34, 0.8, noise1(seed + 30 + line, place * 2.3)) *
        (0.55 + 0.9 * noise1(seed + 40 + line, place * 17));
      const tall = Math.round(long * grows * (0.2 + 0.8 * blade));
      for (let row = Math.max(0, top - tall); row < field.rows; row += 1) {
        const at = row * columns + column;
        if (row < top) {
          // Its tips take the moon's light.
          const tip = row === top - tall && blade > 0.5;
          field.light[at] = day
            ? light - 0.13
            : light * 0.5 + (tip ? 0.34 * wood.gain * lit * (1 - 0.6 * depth) : 0);
          continue;
        }
        // The mist lies over each swell and thins out before the next.
        const under = (row - top) / unit;
        const whole = mix(tall > 1 ? 1 : 0.55, 1, smoothstep(0, 0.05, under));
        field.light[at] = mix(field.light[at] ?? 0, light, whole);
      }
    }
  }
}

/** Where the lantern's parts stand, in cells. */
function planOf(grid: Grid, wood: Forest, hangs: Lantern) {
  const { above, middle, unit } = grid;
  const half = Math.max(1, Math.round(0.017 * unit));
  const tall = Math.max(3, Math.round(0.052 * unit));
  const cx = Math.round(middle + asideOf(grid, LANTERN_ASIDE, wood.beside) * unit);
  const cy = Math.round(hangs.v * unit) + above;
  const foot = Math.round(hangs.foot * unit) + above;
  return { cx, cy, foot, half, tall, post: cx + half + Math.max(2, Math.round(0.022 * unit)) };
}

/** How far to the side the lantern hangs, as a share of the room there. */
const LANTERN_ASIDE = 0.74;

/** A lantern on a bent post: a cap, its glass between two bars, and a foot. */
function hang(field: Field, plan: ReturnType<typeof planOf>, day: boolean) {
  const { cx, cy, foot, half, post, tall } = plan;
  const set = (column: number, row: number, shade: number) => {
    if (column < 0 || column >= field.columns || row < 0 || row >= field.rows) return;
    lay(field, row * field.columns + column, shade / SHADES, 1);
  };
  const [iron, edge, glass] = day ? [0, 1, 5] : [3, 4, 1];
  const top = cy - Math.floor(tall / 2);
  const crook = top - Math.max(3, Math.round(tall * 0.8));
  for (let row = crook + 1; row <= foot; row += 1) set(post, row, iron);
  for (let column = cx; column < post; column += 1) set(column, crook, iron);
  for (let row = crook; row < top; row += 1) set(cx, row, iron);
  for (let out = -half; out <= half; out += 1) {
    if (Math.abs(out) < half) set(cx + out, top - 1, edge);
    set(cx + out, top, edge);
    set(cx + out, top + tall, edge);
    for (let down = 1; down < tall; down += 1)
      set(cx + out, top + down, Math.abs(out) === half ? iron : glass);
  }
}

/** The lantern's light: whole behind its glass, soft in the mist, and lying on the boughs and the grass near it. */
function glow(grid: Grid, plan: ReturnType<typeof planOf>, still: Field): Part {
  const { unit } = grid;
  const { cx, cy, half, tall } = plan;
  const reach = 0.42 * unit;
  const box = cellsAround(grid, cx - reach, cy - reach, cx + reach, cy + reach);
  const top = cy - Math.floor(tall / 2);
  return {
    pose: () => 0,
    cells: () => box,
    draw: (_, within, field) => {
      for (let row = within.top; row < within.bottom; row += 1) {
        for (let column = within.left; column < within.right; column += 1) {
          const at = row * field.columns + column;
          if (row > top && row < top + tall && Math.abs(column - cx) < half) {
            field.ember[at] = 1;
            continue;
          }
          const from = Math.hypot(column - cx, row - cy) / unit;
          const soft = Math.exp(-from / 0.06) * 0.7 + 0.22 * Math.exp(-((from / 0.16) ** 2));
          const fades = smoothstep(0.42, 0.25, from);
          // A tree before the mist takes it on its boughs alone.
          const taken = (still.solid[at] ?? 0) > 0 ? (still.light[at] ?? 0) * 1.5 : 1;
          field.ember[at] = Math.min(0.78, soft * fades * taken);
        }
      }
    },
  };
}

/** Fireflies over the grass and between the trees: each comes, goes a little way and is out again. */
function fireflies(grid: Grid, wood: Forest, still: Field): ReadonlyArray<Part> {
  const { above, aside, columns, middle, rows, unit } = grid;
  const seed = wood.seed + 800;
  const TURN = 112;
  const LIGHTS = [0.35, 0.6, 0.9, 1, 0.9, 1, 0.8, 0.95, 0.7, 0.45, 0.25];
  return Array.from({ length: unit < 40 ? 0 : wood.flies }, (_, index) => {
    const side = index % 2 === 0 ? -1 : 1;
    const out = side * (0.16 + 0.66 * hashUnit(seed, index)) * Math.min(aside, 1.7);
    const v = mix(0.36, 0.94, hashUnit(seed + 1, index));
    const phase = Math.floor(hashUnit(seed + 2, index) * TURN);
    const turn = hashUnit(seed + 3, index) * 6.28;
    const place = (pose: number): readonly [column: number, row: number] => [
      Math.round(middle + (out + 0.03 * Math.sin(turn + pose * 0.4)) * unit),
      Math.round((v - 0.004 * pose + 0.012 * Math.sin(turn * 3 + pose * 0.7)) * unit) + above,
    ];
    return {
      pose: (beat) => Math.min(LIGHTS.length, Math.floor(((beat + phase) % TURN) / 4)),
      cells: (pose) => {
        const [column, row] = place(pose);
        return cellsAround(grid, column - 1, row - 1, column + 1, row + 1);
      },
      draw: (pose, within, field) => {
        const light = LIGHTS[pose];
        if (light === undefined) return;
        const [column, row] = place(pose);
        if (column < 0 || column >= columns || row < 0 || row >= rows) return;
        // One behind a bough is not seen.
        if ((still.solid[row * columns + column] ?? 0) > 0 && index % 3 === 0) return;
        spot(field, within, column, row, light * wood.gain);
        for (const [dx, dy] of [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ] as const)
          spot(field, within, column + dx, row + dy, light * 0.45 * wood.gain);
      },
    };
  });
}

const ROWS: ReadonlyArray<Row> = [
  { foot: 0.5, tall: 0.38, step: 0.07, open: 0, through: [0.5, 0.74], mist: [0.48, 0.28] },
  { foot: 0.61, tall: 0.64, step: 0.2, open: 0.28, through: [0.34, 0.52], mist: [0.4, 0.24] },
  { foot: 0.76, tall: 1.08, step: 0.25, open: 0.74, through: [0.18, 0.3], mist: [0.27, 0.17] },
];

const NEAR: ReadonlyArray<Near> = [
  { x: -0.58, foot: 0.93, tall: 0.95, wide: 0.17 },
  { x: -0.74, foot: 1.02, tall: 1.55, wide: 0.27 },
  { x: -0.92, foot: 0.97, tall: 1.25, wide: 0.24 },
  { x: 0.59, foot: 0.97, tall: 1.12, wide: 0.19 },
  { x: 0.88, foot: 1.04, tall: 1.46, wide: 0.25 },
];

const WOOD = {
  seed: 31,
  moon: [-0.07, 0.3],
  risen: true,
  rows: ROWS,
  meadow: 0.64,
  stars: 0.0011,
} as const;

export const PINES = {
  // A strip has room for a few trees at each side, and the mist between them.
  low: {
    ...WOOD,
    moon: [-0.07, 0.5],
    risen: false,
    rows: [
      { foot: 0.72, tall: 0.4, step: 0.16, open: 0, through: [0.5, 0.78], mist: [0.34, 0.24] },
    ],
    meadow: 0.8,
    stars: 0,
    near: [
      { x: -0.6, foot: 0.9, tall: 0.46, wide: 0.1 },
      { x: -0.79, foot: 0.97, tall: 0.78, wide: 0.15 },
      { x: -0.9, foot: 0.93, tall: 0.6, wide: 0.12 },
      { x: 0.55, foot: 0.88, tall: 0.38, wide: 0.08 },
      { x: 0.72, foot: 0.95, tall: 0.7, wide: 0.14 },
      { x: 0.94, foot: 0.99, tall: 0.82, wide: 0.16 },
    ],
    flies: 0,
    gain: 0.8,
  },
  risen: {
    ...WOOD,
    rows: ROWS.slice(0, 2),
    near: [
      { x: -0.62, foot: 0.94, tall: 0.6, wide: 0.12 },
      { x: -0.88, foot: 1.02, tall: 0.86, wide: 0.17 },
      { x: 0.6, foot: 0.96, tall: 0.54, wide: 0.11 },
      { x: 0.9, foot: 1.03, tall: 0.84, wide: 0.16 },
    ],
    lantern: { v: 0.5, foot: 0.9 },
    flies: 8,
    gain: 0.92,
    beside: { card: 0.8, edge: 0.045 },
  },
  whole: { ...WOOD, near: NEAR, lantern: { v: 0.66, foot: 0.96 }, flies: 16, gain: 1 },
} satisfies Record<string, Forest>;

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
  rowNoise,
  smoothstep,
  type Beside,
  type Cells,
  type Field,
  type Grid,
  type Part,
  type Scene,
} from "./landscapeField";
import type { Colors } from "./landscapeInk";

export const SNOWFALL_COLORS: Colors = {
  dark: [
    [0, "#0f1120"],
    [0.14, "#252b4b"],
    [0.38, "#535f9a"],
    [0.64, "#9aa9df"],
    [0.84, "#d5ddf8"],
    [1, "#ffffff"],
  ],
  light: [
    [0, "#5a6fb0"],
    [0.2, "#8799cf"],
    [0.45, "#b3c0e6"],
    [0.72, "#dbe3f7"],
    [1, "#ffffff"],
  ],
};

export interface Winter {
  readonly seed: number;
  /** The hills, the farthest first. */
  readonly hills: ReadonlyArray<Hill>;
  /** The firs close by, those farther off first. */
  readonly firs: ReadonlyArray<Fir>;
  readonly cabin: Cabin;
  /** How much of the falling snow there is. */
  readonly snow: number;
  /** How much of its light the night has. */
  readonly gain: number;
}

interface Hill {
  /** Where its crest lies in the middle, and how much higher it is far out on either side. */
  readonly crest: number;
  readonly sides: readonly [left: number, right: number];
  /** How high its domes stand, and how many of them there are to a unit. */
  readonly domes: number;
  readonly often: number;
  /** The light on its crest by night, and how far down that reaches. */
  readonly light: number;
  readonly deep: number;
  /** How tall the trees are that stand on it here and there. */
  readonly trees?: number;
}

interface Fir {
  /** Its place as a share of the room at its side. */
  readonly x: number;
  readonly foot: number;
  readonly tall: number;
  readonly wide: number;
}

interface Cabin {
  /** Its window's place as a share of the room at its side. */
  readonly x: number;
  /** Where it stands on the snow, and how wide its front is. */
  readonly foot: number;
  readonly front: number;
  /** Whether steps lead up to it through the snow. */
  readonly steps: boolean;
  /** A card stands before the picture, so its window is beside it. */
  readonly beside?: Beside;
}

/** The steps between a landscape's shades. */
const SHADES = 7;

/** Low hills under snow, a few firs and a cabin, and snow that falls over all of it. */
export function snowfall(grid: Grid, winter: Winter): Scene {
  const { above, columns, rows } = grid;
  const still = painted(grid, winter);
  const parts: Array<Part> = [smoke(grid, winter, still)];
  if (grid.waits) parts.push(glow(grid, winter, still));
  parts.push(...flakes(grid, winter, still));
  return {
    row: (row, out) => {
      const from = (row + above) * columns;
      for (let column = 0; column < columns; column += 1)
        out[column] = still.light[from + column] ?? 0;
    },
    stand: (field) => field.solid.set(still.solid.subarray(0, rows * columns)),
    parts,
  };
}

/** The land as it lies, painted once from the farthest hill to the cabin. */
function painted(grid: Grid, winter: Winter): Field {
  const { above, columns, day, middle, rows, unit } = grid;
  const { gain, seed } = winter;
  const size = columns * rows;
  const field: Field = {
    columns,
    rows,
    light: new Float32Array(size),
    ember: new Float32Array(size),
    solid: new Float32Array(size),
  };
  const x = places(grid, 0);
  // The air is full of snow: it hangs in veils that lean, and is lit by the land under it.
  const lean = 0.3;
  const off = Math.ceil(above * lean);
  const veils = rowNoise(
    seed + 11,
    Float32Array.from(
      { length: columns + off + Math.ceil(rows * lean) + 2 },
      (_, at) => ((at - off - middle) / unit) * 3.1,
    ),
  );
  for (let row = 0; row < rows; row += 1) {
    const v = (row - above + 0.5) / unit;
    const veil = veils(v * 0.9);
    const shift = off + Math.round((row - above) * lean);
    const low = Math.exp(-((Math.max(0, 0.42 - v) / 0.5) ** 1.6));
    for (let column = 0; column < columns; column += 1) {
      const fold = (veil[column + shift] ?? 0.5) - 0.5;
      field.light[row * columns + column] = day
        ? 0.84 - 0.2 * low + 0.16 * fold * (0.4 + low)
        : gain * 0.2 * low * (1 + 0.5 * fold);
    }
  }

  for (const [index, hill] of winter.hills.entries()) {
    const own = seed + 40 + index * 23;
    // Domes that meet in creases, as hills do under snow.
    const crest = (at: number) =>
      hill.crest -
      hill.sides[0] * smoothstep(0.1, 1.5, -at) -
      hill.sides[1] * smoothstep(0.1, 1.5, at) -
      hill.domes * Math.abs(2 * noise1(own, at * hill.often) - 1) ** 0.85 -
      hill.domes * 0.16 * noise1(own + 1, at * hill.often * 4.1);
    if (hill.trees !== undefined) wood(grid, field, crest, hill.trees, own + 7, index);
    const drifts = rowNoise(
      own + 3,
      perColumn(x, (at) => at * 2.4),
    );
    const tops = perColumn(x, crest);
    // The light comes from the left: a slope that falls to the right has less of it.
    const turned = perColumn(x, (at) =>
      smoothstep(-0.2, 0.22, (crest(at + 0.06) - crest(at - 0.06)) / 0.12),
    );
    for (let row = 0; row < rows; row += 1) {
      const v = (row - above + 0.5) / unit;
      const drift = drifts(v * 12);
      for (let column = 0; column < columns; column += 1) {
        const under = v - (tops[column] ?? 0);
        if (under < 0) continue;
        // The shaded side of a dome widens towards its foot.
        const from = Math.max(0, Math.round(column - under * 0.5 * unit));
        const down = smoothstep(0, hill.deep, under);
        const fold = ((drift[column] ?? 0) - 0.5) * smoothstep(0, 0.06, under);
        const shade = clamp01(0.46 * (turned[from] ?? 0.5) + 0.5 * down + 0.36 * fold);
        const rim = Math.exp(-under / 0.014);
        field.light[row * columns + column] = day
          ? Math.min(1, 1.07 - 0.76 * shade)
          : gain * hill.light * (1.1 - 0.95 * shade + 0.5 * rim * (1 - shade));
      }
    }
  }
  const plan = planOf(grid, winter);
  if (winter.cabin.steps && unit >= 60) steps(grid, field, plan, seed + 300);
  for (const [index, { x: share, foot, tall, wide }] of winter.firs.entries())
    fir(field, {
      seed: seed + 500 + index * 61,
      x: middle + asideOf(grid, share) * unit,
      foot: foot * unit + above,
      tall: tall * unit,
      wide: wide * Math.min(1, 0.4 + 0.6 * grid.aside) * unit,
      day,
      gain,
    });
  cabin(field, plan, day, gain);
  return field;
}

/** Small trees on a hill far off, close in one place and none in the next. */
function wood(
  grid: Grid,
  field: Field,
  crest: (at: number) => number,
  tall: number,
  seed: number,
  index: number,
) {
  const { above, columns, day, middle, rows, unit } = grid;
  const step = Math.max(2.2 / unit, tall * 0.4);
  const reach = Math.ceil(columns / unit / step / 2) + 2;
  for (let each = -reach; each <= reach; each += 1) {
    const at = (each + 0.8 * hashUnit(seed, each)) * step;
    const close = noise1(seed + 1, at * 2.1) + 0.12 * smoothstep(0.2, 1.1, Math.abs(at));
    if (close < 0.52 + 0.24 * hashUnit(seed + 2, each)) continue;
    const size = Math.max(3, tall * unit * (0.35 + 0.95 * hashUnit(seed + 3, each) ** 1.4));
    const foot = Math.round(crest(at) * unit + above) + 1;
    const column = Math.round(middle + at * unit);
    for (const { from, row, to } of outline(seed + 9 + each, column, foot, size)) {
      if (row < 0 || row >= rows) continue;
      for (let cell = Math.max(0, from); cell <= Math.min(columns - 1, to); cell += 1)
        field.light[row * columns + cell] = day ? 0.52 - 0.08 * index : 0.06;
    }
  }
}

/** A small tree, row by row from its top: one uneven step wider after the other. */
function outline(seed: number, x: number, foot: number, size: number) {
  const top = Math.round(foot - size);
  return Array.from({ length: Math.max(1, Math.round(size)) }, (_, down) => {
    const half = size * 0.2 * (down / size) ** 0.85;
    return {
      row: top + down,
      from: Math.round(x - half * (0.65 + 0.7 * hashUnit(seed, down))),
      to: Math.round(x + half * (0.65 + 0.7 * hashUnit(seed + 1, down))),
    };
  });
}

/**
 * Sets a cell of what stands close by, in whole shades: broken up in dots, a
 * bough or a log was noise.
 */
const printer =
  (field: Field, day: boolean, gain: number) => (column: number, row: number, shade: number) => {
    if (column < 0 || column >= field.columns || row < 0 || row >= field.rows) return;
    lay(field, row * field.columns + column, (day ? shade : Math.round(shade * gain)) / SHADES, 1);
  };

interface SnowyFir {
  readonly seed: number;
  readonly x: number;
  readonly foot: number;
  readonly tall: number;
  /** Half its width where its skirt is widest. */
  readonly wide: number;
  readonly day: boolean;
  readonly gain: number;
}

/**
 * A fir with the snow on it. Every bough is a cushion of snow with dark needles
 * hanging under it, drawn from the lowest up and from the back to the front, so
 * each lies over the one below.
 */
function fir(field: Field, tree: SnowyFir) {
  const { day, foot, gain, seed, tall, wide } = tree;
  const top = foot - tall;
  const set = printer(field, day, gain);
  if (tall < 30) {
    // Too small for boughs: a dark shape, with the snow on it hanging down to both sides.
    for (const { from, row, to } of outline(seed, Math.round(tree.x), Math.round(foot), tall))
      for (let column = from; column <= to; column += 1) {
        const hangs = Math.round(0.5 * Math.abs(column - tree.x));
        const snowy = (row - Math.round(foot) - hangs) % 3 === 0;
        const shadow = column > mix(from, to, 0.6) ? 1 : 0;
        set(column, row, snowy ? (day ? 6 : 5) - shadow : day ? 2 : 2 - shadow);
      }
    return;
  }
  const every = Math.max(3, 1.2 + tall * 0.044);
  const whorls = Math.floor((tall * 0.92) / every);
  // Its trunk and the boughs close to it, dark where the snow has left gaps.
  for (let down = Math.round(tall * 0.02); down < tall; down += 1)
    for (
      let out = -Math.round(wide * 0.16 * (down / tall));
      out <= wide * 0.16 * (down / tall);
      out += 1
    )
      set(Math.round(tree.x + out), Math.round(top + down), day ? 1 : down < tall * 0.3 ? 2 : 1);
  for (let whorl = whorls; whorl >= 0; whorl -= 1) {
    const t = 0.045 + 0.935 * ((whorl + 0.5 * hashUnit(seed, whorl)) / (whorls + 1)) ** 1.35;
    const long =
      wide *
      (0.02 + 0.98 * t ** 0.92) *
      (1 - 0.16 * smoothstep(0.86, 1, t)) *
      (0.78 + 0.36 * hashUnit(seed + 1, whorl));
    const droop = mix(-0.1, 0.56, smoothstep(0, 0.45, t));
    const turn = hashUnit(seed + 2, whorl) * 6.28;
    const boughs = [0, 1, 2, 3, 4]
      .map((index) => turn + (index + 0.5 * hashUnit(seed + 3, whorl * 7 + index)) * 1.257)
      .toSorted((one, other) => Math.sin(one) - Math.sin(other));
    for (const [index, angle] of boughs.entries()) {
      const key = whorl * 7 + index;
      const [out, front] = [Math.cos(angle), Math.sin(angle)];
      const size = long * (0.8 + 0.34 * hashUnit(seed + 4, key));
      const reach = Math.max(0.34, Math.abs(out)) * size;
      const way = out < 0 ? -1 : 1;
      // The light comes from the left.
      const lit = way < 0 ? 1 : 0;
      const snow = Math.min(every * 0.5, 0.8 + size * 0.14) * (0.7 + 0.6 * hashUnit(seed + 5, key));
      for (let step = 0; step <= reach; step += 1) {
        const u = step / Math.max(1, reach);
        const row = Math.round(
          top + t * tall + size * (droop * (u - 0.3 * u * u) + 0.16 * front * u),
        );
        const column = Math.round(tree.x + way * step);
        const thick = Math.round(snow * Math.sin(Math.PI * Math.min(1, 0.2 + 0.74 * u)) + 0.3);
        const hangs = every * 0.62 * (0.5 + 0.8 * hashUnit(seed + 6, way * step * 5 + key));
        for (let down = 1; down <= hangs; down += 1)
          set(column, row + down, day ? (down > hangs * 0.6 ? 2 : 1) : down === 1 ? 1 : 0);
        for (let up = 0; up < thick; up += 1) {
          const crown = up + 1 === thick;
          set(
            column,
            row - up,
            day ? (crown || lit === 1 ? 7 : 5) : (crown ? 5 : 3) + lit - (u < 0.2 ? 1 : 0),
          );
        }
      }
    }
  }
}

interface Plan {
  /** The middle of the front, and the row the walls stand on. */
  readonly x: number;
  readonly foot: number;
  /** Half the front, the long side, the walls and the gable, in cells. */
  readonly half: number;
  readonly long: number;
  readonly wall: number;
  readonly gable: number;
  /** How thick the snow lies on the roof. */
  readonly snow: number;
}

function planOf(grid: Grid, { cabin: { beside, foot, front, x } }: Winter): Plan {
  const wide = Math.max(9, front * grid.unit);
  return {
    x: Math.round(grid.middle + asideOf(grid, x, beside) * grid.unit),
    foot: Math.round(foot * grid.unit + grid.above),
    half: Math.round(wide / 2),
    long: Math.round(wide * 1.5),
    wall: Math.round(wide * 0.58),
    gable: Math.round(wide * 0.56),
    snow: Math.max(2, Math.round(wide * 0.17)),
  };
}

/** The cells of the window, which is the picture's lamp. */
function panes({ foot, half, wall, x }: Plan): Cells {
  const out = Math.max(1, Math.round(half * 0.32));
  const tall = Math.max(3, Math.round(wall * 0.48));
  const top = foot - Math.round(wall * 0.78);
  return { left: x - out, right: x + out + 1, top, bottom: top + tall };
}

/** A cabin of logs seen past its corner: its front with the window in it, its long side, and a roof deep in snow. */
function cabin(field: Field, plan: Plan, day: boolean, gain: number) {
  const { foot, gable, half, long, snow, wall, x } = plan;
  const set = printer(field, day, gain);
  const eave = foot - wall;
  const peak = eave - gable;
  const right = x + half + long;
  // It stands in a hollow: the snow behind it is darker than the snow on its roof.
  const [wide, tall] = [(half + long) * 1.25, (wall + gable) * 1.4];
  for (let row = Math.max(0, Math.round(peak - tall)); row < Math.min(field.rows, foot); row += 1)
    for (let column = Math.max(0, x - half - long); column < field.columns; column += 1) {
      const from = Math.hypot((column - x - long * 0.35) / wide, (row - eave) / tall);
      const at = row * field.columns + column;
      if (from > 1 || (field.solid[at] ?? 0) > 0) continue;
      const deep = smoothstep(1, 0.3, from);
      const light = field.light[at] ?? 0;
      field.light[at] = day ? light - 0.3 * deep : light * (1 - 0.5 * deep);
    }
  /** How high the snow has blown up against the walls. */
  const bank = (column: number) => foot - Math.round(0.24 * wall * noise1(92, (column - x) * 0.17));
  const logs = (row: number) => ((foot - row) % 3 === 0 ? 0 : day ? 1 : 2);
  // The long side stands in its own shadow, with a door in it.
  const door = x + half + Math.round(long * 0.4);
  const opening = Math.max(2, Math.round(half * 0.55));
  for (let column = x + half; column <= right - 2; column += 1)
    for (let row = eave; row < bank(column); row += 1) {
      const inDoor = column >= door && column < door + opening && row > foot - wall * 0.74;
      set(column, row, inDoor ? (day ? 3 : 2) : row < eave + 2 || day ? 0 : logs(row) >> 1);
    }
  for (let row = peak; row < foot; row += 1) {
    const out = row < eave ? Math.round((half * (row - peak)) / gable) : half;
    for (let column = x - out; column <= x + out; column += 1)
      if (row < bank(column)) set(column, row, logs(row));
  }
  // Snow on the slope that is turned here, whitest along its ridge.
  for (let row = peak - snow; row <= eave + 2; row += 1) {
    const from = x + Math.round((half * (row - peak)) / gable);
    const t = (row - peak + snow) / (gable + snow);
    for (let column = Math.max(x, from); column <= right + Math.round(t * 2); column += 1) {
      // It hangs over the eaves, more in one place than in another.
      if (row > eave + 2.4 * noise1(93, (column - x) * 0.21)) continue;
      const fold = noise2(91, (column - x) * 0.13, (row - eave) * 0.3) - 0.5;
      set(column, row, Math.round(mix(day ? 7 : 6, day ? 4.4 : 3, clamp01(t * 1.15 + fold * 0.8))));
    }
  }
  // And along both edges of the gable.
  for (let row = peak - snow; row <= eave + 2; row += 1) {
    const out = (half * (row - peak)) / gable;
    for (let over = 0; over <= snow; over += 1) {
      const left = Math.round(x - out - over);
      if (left <= x) set(left, row, over === 0 ? (day ? 5 : 4) : day ? 7 : 6);
      const other = Math.round(x + out + over * 0.5);
      if (other >= x && row > peak) set(other, row, over === 0 ? 0 : day ? 6 : 5);
    }
  }
  const { bottom, left, thick, top } = chimneyOf(plan);
  for (let row = top; row < bottom; row += 1)
    for (let column = left; column < left + thick; column += 1)
      set(column, row, column === left ? 3 : 1);
  for (let column = left - 1; column <= left + thick; column += 1) set(column, top - 1, 6);
  // The window is dark as long as nothing waits.
  const window = panes(plan);
  for (let row = window.top - 1; row <= window.bottom; row += 1)
    for (let column = window.left - 1; column <= window.right; column += 1) {
      const glass =
        row >= window.top &&
        row < window.bottom &&
        column >= window.left &&
        column < window.right &&
        column !== barOf(plan);
      set(column, row, glass ? (day ? 2 : 1) : day ? 5 : 3);
    }
}

/** The bar down the middle of the window, where it is wide enough for one. */
const barOf = (plan: Plan) => (panes(plan).right - panes(plan).left > 4 ? plan.x : -1);

function chimneyOf({ foot, gable, half, long, snow, wall, x }: Plan) {
  const ridge = foot - wall - gable - snow;
  return {
    left: x + Math.round(long * 0.5),
    thick: Math.max(2, Math.round(half * 0.36)),
    top: ridge - Math.max(2, Math.round(gable * 0.42)),
    bottom: ridge + 2,
  };
}

/** Steps through the snow, from the foot of the picture up to the cabin. */
function steps(grid: Grid, field: Field, plan: Plan, seed: number) {
  const { above, day, middle, unit } = grid;
  const [endX, endV] = [(plan.x - middle) / unit - 0.02, (plan.foot - above) / unit + 0.02];
  const [fromX, fromV] = [endX - 0.95, 1.06];
  for (let t = 0, index = 0; t < 1; index += 1) {
    const at = mix(mix(fromX, endX - 0.5, t), mix(endX - 0.5, endX, t), t);
    const v = mix(mix(fromV, 0.86, t), mix(0.86, endV, t), t);
    const near = smoothstep(endV, 1.05, v);
    t += mix(0.03, 0.05, near);
    const side = (index % 2 === 0 ? -1 : 1) * mix(0.006, 0.016, near);
    const column = Math.round(middle + (at + side + 0.006 * hashUnit(seed, index)) * unit);
    const row = Math.round((v + 0.006 * hashUnit(seed + 1, index)) * unit + above);
    const long = near > 0.5 ? 2 : 1;
    for (let out = 0; out <= long; out += 1)
      for (let down = 0; down < (near > 0.6 ? 2 : 1); down += 1) {
        const [to, line] = [column + out, row + down];
        if (to < 0 || to >= field.columns || line < 0 || line >= field.rows) continue;
        field.light[line * field.columns + to] = day ? 0.5 : 0.1;
      }
  }
}

/** Smoke from the chimney: it rises, leans with the air and comes apart. */
function smoke(grid: Grid, winter: Winter, still: Field): Part {
  const { day, unit } = grid;
  const plan = planOf(grid, winter);
  const chimney = chimneyOf(plan);
  const from = chimney.left + chimney.thick / 2;
  const top = chimney.top - 2;
  const high = 0.5 * unit;
  const box = cellsAround(grid, from - 0.3 * unit, top - high, from + 0.06 * unit, top);
  const seed = winter.seed + 600;
  return {
    pose: (beat) => Math.floor(beat / 3),
    cells: () => box,
    draw: (pose, within, field) => {
      for (let row = within.top; row < within.bottom; row += 1) {
        const up = (top - row) / unit;
        if (up < 0) continue;
        const middle =
          from - (0.34 * up ** 1.35 + 0.035 * up * 4 * Math.sin(up * 13 + pose * 0.05)) * unit;
        const wide = Math.max(1, (0.011 + 0.1 * up) * unit);
        const thins = smoothstep(0.5, 0.06, up);
        for (let column = within.left; column < within.right; column += 1) {
          const out = (column - middle) / wide;
          if (Math.abs(out) > 1.3) continue;
          const at = row * field.columns + column;
          if ((still.solid[at] ?? 0) > 0) continue;
          const puff = noise2(seed, out * 1.3 + 9, up * 17 - pose * 0.16);
          const thick =
            thins *
            smoothstep(1.3, 0.2, Math.abs(out)) *
            smoothstep(0.2, 0.62, puff + 0.25 * thins);
          const light = field.light[at] ?? 0;
          field.light[at] = mix(light, day ? 0.48 : 0.62, thick * 0.85);
        }
      }
    },
  };
}

/** An order for the dots of a light that lies on the snow: where it is weak there are fewer, and none is dull. */
const ORDER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** The light in the window, on the wall around it and out over the snow. */
function glow(grid: Grid, winter: Winter, still: Field): Part {
  const { day, unit } = grid;
  const plan = planOf(grid, winter);
  const window = panes(plan);
  const bar = barOf(plan);
  const cy = (window.top + window.bottom) / 2;
  const box = cellsAround(
    grid,
    plan.x - 0.62 * unit,
    cy - 0.3 * unit,
    plan.x + 0.3 * unit,
    plan.foot + 0.34 * unit,
  );
  return {
    pose: () => 0,
    cells: () => box,
    draw: (_, within, field) => {
      for (let row = within.top; row < within.bottom; row += 1) {
        for (let column = within.left; column < within.right; column += 1) {
          const at = row * field.columns + column;
          if (
            row >= window.top &&
            row < window.bottom &&
            column >= window.left &&
            column < window.right
          ) {
            field.ember[at] = column === bar ? 0.6 : 1;
            continue;
          }
          const snow = still.light[at] ?? 0;
          // A step in the snow is a shadow in this light too.
          if (row >= plan.foot && snow < (day ? 0.56 : 0.14)) continue;
          const from = Math.hypot(column - plan.x, (row - cy) * 1.1) / unit;
          // It falls out through the window to the left, and lies wider the farther it gets.
          const down = (row - plan.foot) / unit + 0.02;
          const aside = (column - plan.x) / unit + 0.7 * down;
          const wide = 0.05 + 0.62 * down;
          const lies =
            down < 0 ? 0 : Math.exp(-((aside / wide) ** 2)) * smoothstep(0.34, 0, down) ** 1.4;
          const near = 0.55 * Math.exp(-((from / 0.1) ** 2));
          const wall = (still.solid[at] ?? 0) > 0 && snow < 0.36;
          if (wall) {
            // The logs close to it take a little of it.
            field.ember[at] = day ? 0 : Math.min(0.5, near);
            continue;
          }
          const share = Math.max(lies, near * 0.8);
          const order = ((ORDER[((row & 3) << 2) | (column & 3)] ?? 0) + 0.5) / 16;
          if (share > order) field.ember[at] = day ? 0.18 + 0.3 * share : 0.56 + 0.24 * share;
        }
      }
    },
  };
}

/** The two depths the snow falls in: how far apart the flakes are, how fast they fall and how light they are. */
const DEPTHS = [
  { apart: 0.02, cells: 4, beats: 4, sway: 0.02, light: [0.3, 0.56], ink: 0.66, near: false },
  { apart: 0.05, cells: 7, beats: 2, sway: 0.045, light: [0.5, 0.86], ink: 0.48, near: true },
] as const;

/**
 * The falling snow. A flake comes round again a little over a unit further up,
 * so there is as much of it whatever sky is over the land, and it sways by its
 * place, so one that comes round goes on where the last one was.
 */
function flakes(grid: Grid, winter: Winter, still: Field): ReadonlyArray<Part> {
  const { above, columns, day, middle, rows, unit } = grid;
  const round = Math.round(1.13 * unit);
  const parts: Array<Part> = [];
  for (const [layer, depth] of DEPTHS.entries()) {
    const seed = winter.seed + 800 + layer * 50;
    const apart = Math.max(depth.apart * unit, depth.cells);
    const reach = Math.ceil(columns / apart / 2) + 1;
    for (let lane = -reach; lane <= reach; lane += 1) {
      const place = (lane + hashUnit(seed, lane)) * apart;
      // There is less of it in the middle, where the words are.
      const calm = 0.5 * Math.exp(-((place / unit / 0.6) ** 2));
      if (hashUnit(seed + 1, lane) > winter.snow * (1 - calm)) continue;
      const start = Math.floor(hashUnit(seed + 2, lane) * round);
      const phase = Math.floor(hashUnit(seed + 3, lane) * depth.beats);
      const turn = hashUnit(seed + 4, lane) * 6.28;
      const light = mix(depth.light[0], depth.light[1], hashUnit(seed + 5, lane));
      const close = depth.near && unit >= 60 ? hashUnit(seed + 6, lane) : 0;
      const size = close > 0.82 ? 3 : close > 0.3 ? 2 : 1;
      for (let copy = Math.floor(-above / round) - 1; copy * round < rows - above; copy += 1) {
        const at = (pose: number): readonly [column: number, row: number] => {
          const row = ((start + pose) % round) + copy * round;
          const sway =
            Math.sin(turn + (row / unit) * 7) + 0.5 * Math.sin(turn * 2 + (row / unit) * 17);
          return [Math.round(middle + place + depth.sway * unit * sway), row + above];
        };
        parts.push({
          pose: (beat) => Math.floor((beat + phase) / depth.beats),
          cells: (pose) => {
            const [column, row] = at(pose);
            return cellsAround(grid, column, row, column + size - 1, row + size - 1);
          },
          draw: (pose, within, field) => {
            const [left, top] = at(pose);
            for (
              let row = Math.max(top, within.top);
              row < Math.min(top + size, within.bottom);
              row += 1
            )
              for (
                let column = Math.max(left, within.left);
                column < Math.min(left + size, within.right);
                column += 1
              ) {
                const cell = row * field.columns + column;
                // What is far off falls behind what stands close by.
                if (!depth.near && (still.solid[cell] ?? 0) > 0) continue;
                const behind = field.light[cell] ?? 0;
                // The closest are round and soft.
                const edge =
                  size === 3 && Math.abs(row - top - 1) + Math.abs(column - left - 1) === 2;
                if (edge) continue;
                const own = size === 3 ? 0.62 : row === top && column === left ? 1 : 0.72;
                field.light[cell] = day
                  ? Math.min(behind, 1 - (1 - depth.ink) * own)
                  : Math.max(behind, winter.gain * light * own);
              }
          },
        });
      }
    }
  }
  return parts;
}

const HILLS: ReadonlyArray<Hill> = [
  { crest: 0.42, sides: [0.1, 0.07], domes: 0.17, often: 1.1, light: 0.3, deep: 0.2 },
  { crest: 0.5, sides: [0.02, 0.1], domes: 0.12, often: 1.3, light: 0.42, deep: 0.2, trees: 0.08 },
  { crest: 0.62, sides: [0.16, 0.02], domes: 0.1, often: 0.9, light: 0.5, deep: 0.24, trees: 0.12 },
  { crest: 0.79, sides: [0.03, 0.1], domes: 0.12, often: 0.75, light: 0.54, deep: 0.26 },
  { crest: 1.0, sides: [0.14, 0], domes: 0.13, often: 0.62, light: 0.5, deep: 0.26 },
];

const FIRS: ReadonlyArray<Fir> = [
  { x: 0.55, foot: 0.7, tall: 0.5, wide: 0.12 },
  { x: 0.9, foot: 0.74, tall: 0.72, wide: 0.15 },
  { x: 0.99, foot: 0.82, tall: 1.02, wide: 0.2 },
  { x: -0.58, foot: 0.84, tall: 0.62, wide: 0.15 },
  { x: -0.9, foot: 0.9, tall: 1.0, wide: 0.23 },
  { x: -0.75, foot: 0.97, tall: 1.3, wide: 0.27 },
];

/** The window stands beside a card that asks, however narrow the thread. */
const BESIDE: Beside = { card: 0.8, edge: 0.045 };

const WINTER = { seed: 5, hills: HILLS } as const;

export const SNOWFALL = {
  low: {
    ...WINTER,
    firs: [
      { x: -0.6, foot: 0.84, tall: 0.42, wide: 0.11 },
      { x: -0.94, foot: 0.92, tall: 0.6, wide: 0.15 },
      { x: -0.79, foot: 0.97, tall: 0.76, wide: 0.17 },
      { x: 0.56, foot: 0.8, tall: 0.4, wide: 0.1 },
      { x: 0.96, foot: 0.92, tall: 0.66, wide: 0.15 },
    ],
    cabin: { x: 0.75, foot: 0.92, front: 0.25, steps: false },
    snow: 0.5,
    gain: 0.62,
  },
  risen: {
    ...WINTER,
    firs: [
      { x: 0.52, foot: 0.7, tall: 0.42, wide: 0.1 },
      { x: 0.97, foot: 0.73, tall: 0.6, wide: 0.15 },
      { x: -0.66, foot: 0.84, tall: 0.5, wide: 0.13 },
      { x: -0.9, foot: 0.98, tall: 0.84, wide: 0.2 },
    ],
    cabin: { x: 0.74, foot: 0.76, front: 0.15, steps: false, beside: BESIDE },
    snow: 1,
    gain: 0.9,
  },
  whole: {
    ...WINTER,
    firs: FIRS,
    cabin: { x: 0.68, foot: 0.8, front: 0.15, steps: true },
    snow: 1,
    gain: 0.96,
  },
} satisfies Record<string, Winter>;

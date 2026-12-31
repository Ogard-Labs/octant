import { hashUnit, noise1 } from "./appBackdropScenes";
import {
  asideOf,
  cellsAround,
  clamp01,
  lay,
  mix,
  noise2,
  peaks,
  perColumn,
  places,
  rowNoise,
  smoothstep,
  spot,
  type Beside,
  type Cells,
  type Field,
  type Grid,
  type Part,
  type Scene,
} from "./landscapeField";

export interface Sea {
  readonly seed: number;
  /** Where the sand begins. */
  readonly bed: number;
  /** How tall the kelp stands at the sides. */
  readonly kelp: number;
  /** How far down the light falls. */
  readonly rays: number;
  readonly jellies: ReadonlyArray<Jelly>;
  /** A card stands before the picture, so the jellyfish swim beside it. */
  readonly beside?: Beside;
  /** Where the shoal swims, or nothing. */
  readonly shoal?: Shoal;
  readonly gain: number;
}

interface Jelly {
  /** Its place: a share of the room beside the middle, and its height in units. */
  readonly x: number;
  readonly y: number;
  readonly size: number;
  /** The one that is a lantern when something waits. */
  readonly lantern?: boolean;
  readonly far?: boolean;
}

interface Shoal {
  readonly x: number;
  readonly y: number;
  readonly count: number;
}

/** Under water, seen from the side: light from above, kelp, a few jellyfish and a small shoal. */
export function undersea(grid: Grid, sea: Sea): Scene {
  const { columns, unit, day } = grid;
  const { seed } = sea;
  const x = places(grid, 0);
  const bed = perColumn(
    x,
    (at) =>
      sea.bed + 0.05 * (noise1(seed + 2, at * 1.3 + 4) - 0.5) + 0.012 * noise1(seed + 3, at * 9),
  );
  // Reefs far off, one behind the other, each a little nearer the water's own light.
  const reefs = [0, 1].map((index) =>
    perColumn(
      x,
      (at) =>
        sea.bed -
        (0.24 - 0.1 * index) *
          peaks(seed + 60 + index * 23, (at + 6) * (0.55 + 0.4 * index)) ** 1.2 *
          (0.35 + 0.8 * smoothstep(0.1, 0.9, Math.abs(at))),
    ),
  );
  const shafts = (at: number, v: number): number => {
    // They fall from one place high over the left, and spread as they go.
    const from = (at + 0.5) / (v + 1.7);
    const broad = noise1(seed + 11, from * 9 + 20);
    const narrow = noise1(seed + 12, from * 26 + 40);
    return smoothstep(0.34, 0.95, broad * 0.62 + narrow * 0.42);
  };
  const murk = rowNoise(
    seed + 33,
    perColumn(x, (at) => at * 1.6),
  );
  const ripples = rowNoise(
    seed + 35,
    perColumn(x, (at) => at * 7),
  );

  const parts: Array<Part> = [];
  kelpForest(grid, sea, true).forEach((part) => parts.push(part));
  // A picture as small as a tile holds what can be made out in it.
  const small = unit < 45 && sea.bed < 0.85;
  if (sea.shoal !== undefined && !small) parts.push(...shoal(grid, sea, sea.shoal));
  for (const [index, jelly] of sea.jellies.entries())
    if (!small || jelly.far !== true) parts.push(jellyfish(grid, sea, jelly, index));
  kelpForest(grid, sea, false).forEach((part) => parts.push(part));
  parts.push(...bubbles(grid, sea));

  return {
    row: (row, out) => {
      const v = (row + 0.5) / unit;
      const soft = murk(v * 4);
      const crease = ripples(v * 40);
      // Fainter again near the surface, where the window's own row stands.
      const down = Math.exp(-Math.max(0, v + 0.1) / sea.rays) * smoothstep(-1.15, -0.3, v);
      for (let column = 0; column < columns; column += 1) {
        const at = x[column] ?? 0;
        const sand = bed[column] ?? 1;
        if (v > sand) {
          const deep = v - sand;
          // The light comes through in creases, and the ripples of the sand take it.
          const caustic = smoothstep(0.58, 0.9, crease[column] ?? 0) * Math.exp(-deep * 5);
          const lit = 0.4 + 0.6 * shafts(at, sand);
          const edge = Math.exp(-deep * 60);
          out[column] = clamp01(
            (day
              ? 0.5 + 0.2 * caustic + 0.22 * edge - 0.3 * smoothstep(0, 0.4, deep)
              : 0.05 + 0.1 * Math.exp(-deep * 7) + (0.3 * caustic + 0.16 * edge) * lit) * sea.gain,
          );
          continue;
        }
        const near = smoothstep(sea.bed - 0.5, sea.bed, v);
        const cloud = (soft[column] ?? 0) - 0.5;
        const ray = shafts(at, v);
        let light = day
          ? 0.6 + 0.12 * down + 0.26 * ray * (0.25 + down) - 0.1 * near + cloud * 0.14
          : 0.05 + 0.13 * down + 0.27 * ray * down + 0.1 * near + cloud * 0.08;
        for (let index = 0; index < reefs.length; index += 1) {
          const line = reefs[index]?.[column] ?? Infinity;
          if (v < line) continue;
          const rim = Math.exp(-(v - line) * 90);
          light = day
            ? 0.64 - 0.14 * index + 0.08 * rim
            : 0.075 - 0.035 * index + (0.1 + 0.16 * ray) * rim * (1 - 0.35 * index);
        }
        out[column] = clamp01(light * sea.gain);
      }
    },
    stand: (field) => stones(grid, sea, field, bed),
    parts,
  };
}

/** Round stones half in the sand, lit from above. */
function stones(grid: Grid, sea: Sea, field: Field, bed: Float32Array) {
  const { unit, day } = grid;
  for (let index = 0; index < 9; index += 1) {
    const place = (hashUnit(sea.seed + 50, index) * 2 - 1) * grid.aside;
    const cx = grid.middle + place * unit;
    const size = (0.025 + 0.055 * hashUnit(sea.seed + 51, index) ** 2) * unit;
    const base =
      ((bed[Math.max(0, Math.min(grid.columns - 1, Math.round(cx)))] ?? sea.bed) +
        0.02 +
        0.16 * hashUnit(sea.seed + 52, index)) *
        unit +
      grid.above;
    const box = cellsAround(grid, cx - size * 1.5, base - size, cx + size * 1.5, base);
    for (let row = box.top; row < box.bottom; row += 1) {
      for (let column = box.left; column < box.right; column += 1) {
        const dx = (column + 0.5 - cx) / (size * 1.5);
        const dy = (base - row - 0.5) / size;
        const from = Math.hypot(dx, dy);
        if (dy < 0 || from > 1) continue;
        const lit = clamp01(dy * 0.9 - dx * 0.35) * smoothstep(0.35, 1, from);
        lay(
          field,
          row * field.columns + column,
          (day ? 0.2 + 0.34 * lit : 0.03 + 0.34 * lit) * sea.gain,
          1,
        );
      }
    }
  }
}

/** Kelp at both sides, so the middle stays open water: tall far out, low further in. */
function kelpForest(grid: Grid, sea: Sea, far: boolean): ReadonlyArray<Part> {
  const { unit, aside } = grid;
  const seed = sea.seed + (far ? 200 : 300);
  // A leaf is never too small to be one, so a small picture has fewer plants.
  const leaf = Math.max(far ? 2.6 : 4.2, (far ? 0.034 : 0.056) * unit);
  const step = Math.max(far ? 0.075 : 0.13, (leaf * 2.1) / unit);
  const plants: Array<Part> = [];
  const reach = Math.max(aside, 0.2);
  // Counted out from the middle on both sides, so a wider picture adds plants and moves none.
  for (let index = 0; index * step < reach + 0.2; index += 1) {
    for (const side of [-1, 1]) {
      const key = index * 2 + (side < 0 ? 0 : 1);
      const out = (index + 0.15 + 0.7 * hashUnit(seed, key)) * step;
      const share = out / reach;
      const open = far ? 0.42 : 0.6;
      if (share < open || hashUnit(seed + 1, key) < (far ? 0.12 : 0.1)) continue;
      const grown = smoothstep(open - 0.12, 0.95, share);
      const tall =
        sea.kelp * (0.3 + 0.7 * grown) * (0.62 + 0.5 * hashUnit(seed + 2, key)) * (far ? 0.86 : 1);
      plants.push(
        kelp(grid, sea, {
          seed: seed + key * 7,
          x: grid.middle + side * out * unit,
          foot:
            (sea.bed + (far ? 0.01 : 0.05 + 0.12 * hashUnit(seed + 3, key))) * unit + grid.above,
          tall: tall * unit,
          lean: -side * (0.03 + 0.05 * hashUnit(seed + 4, key)) * unit,
          leaf,
          far,
        }),
      );
    }
  }
  return plants;
}

interface Plant {
  readonly seed: number;
  readonly x: number;
  readonly foot: number;
  readonly tall: number;
  readonly lean: number;
  readonly leaf: number;
  readonly far: boolean;
}

/** One turn of the swell that kelp and jellyfish ride on, in beats. */
const SWELL = 96;

/** One stalk of kelp: long leaves up both sides, swaying more the higher they are. */
function kelp(grid: Grid, sea: Sea, plant: Plant): Part {
  const { day } = grid;
  const { foot, leaf, tall } = plant;
  const sway = 0.028 * grid.unit * (plant.far ? 0.7 : 1);
  const every = Math.max(4, leaf * 0.95);
  const count = Math.floor(tall / every);
  const long = leaf * 1.9;
  const slack = leaf * 1.25 + sway + 2;
  const phase = hashUnit(plant.seed, 1) * 6.28;
  const stem = Math.max(0.6, leaf * (plant.far ? 0.07 : 0.085));
  const box = cellsAround(
    grid,
    plant.x + Math.min(0, plant.lean) - slack,
    foot - tall - long,
    plant.x + Math.max(0, plant.lean) + slack,
    foot,
  );
  /** Where the stalk stands at `up` cells over its foot. */
  const at = (up: number, turn: number): number => {
    const share = up / tall;
    const bend = Math.sin(turn + phase + share * 2.6) * share ** 1.3;
    const curl = Math.sin(phase * 3 + share * 9) * 0.012 * grid.unit * share;
    return plant.x + plant.lean * share * share + sway * bend + curl;
  };
  const [dark, lit] = day
    ? plant.far
      ? [0.44, 0.58]
      : [0.06, 0.34]
    : plant.far
      ? [0.15, 0.27]
      : [0.08, 0.6];
  const share = day && plant.far ? 0.85 : 1;
  const sizes = Float32Array.from(
    { length: count + 1 },
    (_, index) => 0.62 + 0.5 * hashUnit(plant.seed + 9, index),
  );
  // Where the stalk stands in each row, and how each leaf hangs, for the step being drawn.
  const stalk = new Float32Array(box.bottom - box.top);
  const flutters = new Float32Array(count + 1);
  let swayed = -1;
  const swayTo = (pose: number) => {
    if (pose === swayed) return;
    swayed = pose;
    const turn = (2 * Math.PI * pose) / (SWELL / 6);
    for (let row = 0; row < stalk.length; row += 1)
      stalk[row] = at(Math.max(0, Math.min(foot - box.top - row - 0.5, tall)), turn);
    for (let index = 0; index <= count; index += 1)
      flutters[index] = Math.sin(turn + phase + index * 0.9) * 0.14;
  };
  return {
    // A step for every six beats, and each plant a beat after the one before it.
    pose: (beat) => Math.floor((beat + (plant.seed % 6)) / 6) % (SWELL / 6),
    cells: () => box,
    draw: (pose, within, field) => {
      swayTo(pose);
      for (let row = within.top; row < within.bottom; row += 1) {
        const up = foot - row - 0.5;
        if (up < 0) continue;
        const line = row * field.columns;
        // Higher up it stands nearer the light.
        const high = clamp01(up / tall);
        const middle = stalk[row - box.top] ?? 0;
        const put = (from: number, to: number, light: number) => {
          const left = Math.max(within.left, Math.round(from));
          const right = Math.min(within.right, Math.round(to));
          for (let column = left; column < right; column += 1)
            lay(field, line + column, light * sea.gain, share);
        };
        if (up <= tall) put(middle - stem, middle + stem, mix(dark, lit, 0.25));
        const last = Math.min(count, Math.floor(up / every));
        for (let index = Math.max(1, Math.ceil((up - long) / every)); index <= last; index += 1) {
          const root = index * every;
          const u = (up - root) / long;
          if (u < 0 || u >= 1) continue;
          const side = index % 2 === 0 ? 1 : -1;
          const size = sizes[index] ?? 1;
          const flutter = flutters[index] ?? 0;
          const centre = middle + side * leaf * size * (Math.sqrt(u) * 0.95 + flutter * u);
          const thick = leaf * 0.2 * size * Math.sin(Math.PI * u ** 0.7) + 0.35;
          const tone = mix(dark, lit, (side < 0 ? 0.42 : 0.18) + 0.25 * high * u);
          put(centre - thick, centre + thick, tone);
          // Its upper edge takes the light.
          if (thick > 1.1 && !plant.far)
            put(centre - thick, centre - thick + 1, mix(dark, lit, 0.55 + 0.45 * high));
        }
      }
    },
  };
}

/** A jellyfish: a bell that opens and closes, with its arms and threads trailing under it. */
function jellyfish(grid: Grid, sea: Sea, jelly: Jelly, index: number): Part {
  const { unit, day, waits } = grid;
  const lit = waits && jelly.lantern === true;
  const r = Math.max(5.5, jelly.size * unit);
  const cx = grid.middle + asideOf(grid, jelly.x, sea.beside) * unit;
  const cy = jelly.y * unit + grid.above;
  const tail = r * 3.1;
  const drift = r * 0.5;
  const halo = lit ? r * 2.6 : 0;
  const PULSE = SWELL / 2;
  const phase = index * 19;
  const beats = SWELL * 6;
  const box = (pose: number): Cells => {
    const [x, y] = place(pose);
    return cellsAround(
      grid,
      x - Math.max(r * 1.5, halo),
      y - Math.max(r * 1.4, halo),
      x + Math.max(r * 1.5, halo),
      y + Math.max(tail + 2, halo),
    );
  };
  const place = (pose: number): readonly [number, number] => {
    const turn = (2 * Math.PI * pose) / (beats / 2);
    return [
      Math.round(cx + drift * Math.sin(turn + index)),
      Math.round(cy + drift * 1.5 * Math.sin(turn * 2 + index * 2)),
    ];
  };
  const pale = jelly.far === true ? 0.45 : 1;
  return {
    pose: (beat) => Math.floor((beat + phase) / 2) % (beats / 2),
    cells: box,
    draw: (pose, within, field) => {
      const [x, y] = place(pose);
      const pulse = Math.sin((2 * Math.PI * pose) / (PULSE / 2));
      const wide = r * (1 + 0.1 * pulse);
      const high = r * (0.92 - 0.1 * pulse);
      const put = (at: number, light: number, share: number, ember: number) => {
        // By day it is a pale thing with a darker edge; at night it holds what light there is.
        lay(field, at, light * sea.gain, share * pale);
        if (lit) field.ember[at] = Math.max(field.ember[at] ?? 0, ember);
      };
      for (let row = within.top; row < within.bottom; row += 1) {
        const dy = row + 0.5 - y;
        const line = row * field.columns;
        for (let column = within.left; column < within.right; column += 1) {
          const dx = column + 0.5 - x;
          const at = line + column;
          if (lit) {
            const from = Math.hypot(dx, dy);
            const glow = 0.62 * Math.exp(-from / (r * 0.85)) * smoothstep(halo, halo * 0.5, from);
            if (glow > (field.ember[at] ?? 0)) field.ember[at] = glow;
          }
          const u = dx / wide;
          if (dy <= 0) {
            const t = -dy / high;
            const from = Math.hypot(u, t);
            if (from > 1) continue;
            const rim = smoothstep(0.72, 0.97, from);
            const rib = 0.5 + 0.5 * Math.cos((u / Math.max(0.3, Math.sqrt(1 - t * t))) * 11);
            const crown = smoothstep(0.55, 0, Math.hypot(u * 1.2, t - 0.42));
            const light = day
              ? 0.96 - 0.72 * rim - 0.2 * rib * (1 - rim)
              : 0.24 + 0.5 * rim * (0.6 + 0.4 * t) + 0.12 * rib + 0.4 * crown;
            put(at, light, day ? 0.86 : 0.92, 0.46 + 0.34 * rim + 0.7 * crown);
            continue;
          }
          // The skirt, a wavy hem under the bell.
          const hem = high * 0.16 * (1.1 + 0.6 * Math.cos(u * 15 + pose * 0.4));
          if (dy < hem && Math.abs(u) < 0.97 - dy / (r * 3)) {
            put(at, day ? 0.26 : 0.66, 0.9, 0.82);
          }
        }
        if (dy <= 0 || dy > tail) continue;
        const down = dy / tail;
        // Four soft arms in the middle, then the threads.
        for (let arm = 0; arm < 9; arm += 1) {
          const soft = arm < 4;
          const reach = soft ? 0.5 : 0.62 + 0.38 * hashUnit(sea.seed + 80 + index, arm);
          if (down > reach) continue;
          const place = soft ? (arm - 1.5) * 0.2 : (arm - 6) * 0.42;
          const wave =
            Math.sin(down * (soft ? 9 : 6) - pose * 0.26 + arm * 1.3) * r * 0.13 * (0.3 + down * 2);
          const middle = x + place * wide * (1 - 0.25 * down) + wave;
          const thick = soft ? Math.max(0.5, r * 0.085 * (1 - down / reach)) : 0.5;
          const fade = 1 - (down / reach) ** 1.5;
          const left = Math.round(middle - thick);
          for (
            let column = left;
            column < Math.max(left + 1, Math.round(middle + thick));
            column += 1
          ) {
            if (column < within.left || column >= within.right) continue;
            put(
              line + column,
              day ? 0.34 : soft ? 0.52 : 0.44,
              (soft ? 0.85 : 0.7) * fade,
              (soft ? 0.74 : 0.5) * fade,
            );
          }
        }
      }
    },
  };
}

/** A small shoal that goes round slowly, each fish turning where the one before it turned. */
function shoal(grid: Grid, sea: Sea, group: Shoal): ReadonlyArray<Part> {
  const { unit, day } = grid;
  const LAP = 640;
  const cx = grid.middle + group.x * grid.aside * unit;
  const cy = group.y * unit + grid.above;
  const [rx, ry] = [0.13 * unit, 0.028 * unit];
  const long = Math.max(4, 0.034 * unit);
  return Array.from({ length: group.count }, (_, index) => {
    const lag = hashUnit(sea.seed + 90, index) * 0.95;
    const [ox, oy] = [
      (hashUnit(sea.seed + 91, index) - 0.5) * 0.13 * unit,
      (hashUnit(sea.seed + 92, index) - 0.5) * 0.12 * unit,
    ];
    const size = long * (0.75 + 0.5 * hashUnit(sea.seed + 93, index));
    const place = (pose: number) => {
      const turn = (2 * Math.PI * pose) / (LAP / 2) - lag;
      return {
        x: Math.round(cx + ox + rx * Math.cos(turn)),
        y: Math.round(cy + oy + ry * Math.sin(turn)),
        // It swims the way it is going, and is short while it turns.
        way: Math.sin(turn) > 0 ? -1 : 1,
        side: Math.max(0.45, Math.min(1, Math.abs(Math.sin(turn)) * 2.4)),
      };
    };
    return {
      pose: (beat) => Math.floor((beat + index) / 2) % (LAP / 2),
      cells: (pose) => {
        const { x, y } = place(pose);
        return cellsAround(grid, x - size, y - size * 0.4, x + size, y + size * 0.4);
      },
      draw: (pose, within, field) => {
        const { side, way, x, y } = place(pose);
        const half = (size * side) / 2;
        for (let row = within.top; row < within.bottom; row += 1) {
          for (let column = within.left; column < within.right; column += 1) {
            const u = ((column + 0.5 - x) * way) / half;
            if (Math.abs(u) > 1) continue;
            const dy = row + 0.5 - y - 0.5;
            // A body, thin before a tail that opens again.
            const thick =
              size *
              (u > -0.55
                ? 0.19 * Math.sqrt(Math.max(0, 1 - ((u - 0.2) / 0.8) ** 2))
                : 0.05 + 0.32 * (-0.55 - u));
            if (Math.abs(dy) > Math.max(0.5, thick)) continue;
            const back = dy < 0 ? 1 : 0;
            lay(
              field,
              row * field.columns + column,
              (day ? 0.2 + 0.16 * back : 0.34 + 0.32 * back) * sea.gain,
              1,
            );
          }
        }
      },
    };
  });
}

/** A few bubbles on their way up from the sand. */
function bubbles(grid: Grid, sea: Sea): ReadonlyArray<Part> {
  const { unit, day } = grid;
  const RISE = 256;
  return [-0.66, 0.5].flatMap((side, column) =>
    [0, 1, 2].map((index) => {
      const from = (sea.bed + 0.02) * unit + grid.above;
      const up = 0.55 * unit;
      const x = grid.middle + side * grid.aside * unit;
      const place = (pose: number) => {
        const share = ((pose * 4 + index * 23 + column * 90) % RISE) / RISE;
        return [
          Math.round(x + Math.sin(share * 21 + index) * 0.012 * unit),
          Math.round(from - share * up),
          share,
        ] as const;
      };
      return {
        pose: (beat: number) => Math.floor(beat / 4) % (RISE / 4),
        cells: (pose: number) => {
          const [at, row] = place(pose);
          return cellsAround(grid, at, row, at + 1, row + 1);
        },
        draw: (pose: number, within: Cells, field: Field) => {
          const [at, row, share] = place(pose);
          const light = (day ? 1 : 0.6) * (1 - share ** 3) * sea.gain;
          spot(field, within, at, row, light);
          if (index === 0) {
            spot(field, within, at + 1, row, light * 0.7);
            spot(field, within, at, row + 1, light * 0.5);
          }
        },
      };
    }),
  );
}

export const UNDERSEA = {
  low: {
    seed: 43,
    bed: 0.86,
    kelp: 0.66,
    rays: 0.8,
    gain: 0.95,
    jellies: [
      { x: -0.8, y: 0.42, size: 0.1 },
      { x: 0.72, y: 0.36, size: 0.12, lantern: true },
    ],
    shoal: { x: -0.56, y: 0.66, count: 7 },
  },
  risen: {
    seed: 43,
    bed: 0.84,
    kelp: 0.72,
    rays: 0.5,
    gain: 1,
    jellies: [
      { x: -0.74, y: 0.3, size: 0.05 },
      { x: 0.66, y: 0.24, size: 0.06, lantern: true },
    ],
    beside: { card: 0.8, edge: 0.062 },
    shoal: { x: -0.6, y: 0.56, count: 11 },
  },
  whole: {
    seed: 43,
    bed: 0.8,
    kelp: 1.12,
    rays: 0.42,
    gain: 1,
    jellies: [
      { x: -0.5, y: 0.2, size: 0.036, far: true },
      { x: -0.76, y: -0.2, size: 0.06 },
      { x: 0.72, y: 0.29, size: 0.088, lantern: true },
    ],
    shoal: { x: 0.3, y: 0.42, count: 15 },
  },
} satisfies Record<string, Sea>;

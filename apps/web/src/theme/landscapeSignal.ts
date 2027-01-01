import { hashUnit } from "./appBackdropScenes";
import {
  clamp01,
  smoothstep,
  type Cells,
  type Grid,
  type Part,
  type Scene,
} from "./landscapeField";

/** How the ribbon lies in its frame. Lengths are in the cloth's own units, which the wave is written in. */
export interface Ribbon {
  readonly seed: number;
  /** How much of the cloth's length the frame shows, and where on it the right edge is. */
  readonly across: number;
  readonly right: number;
  /** How tall one unit of cloth is in units of the composition, and which of its heights is at the foot. */
  readonly tall: number;
  readonly foot: number;
  /** The narrowest one unit of cloth may be, as a share of its height: a tall window shows less of it. */
  readonly narrowest: number;
  readonly gain: number;
}

/** Three folds of one cloth, the last of them nearest. */
const FOLDS = 3;
/** Samples down each fold, and along the cloth for each unit of it. */
const DOWN = 72;
const ALONG = 120;
/** From one rib of the cloth to the next where it lies flat, in cells, and in a picture as small as a tile. */
const RIB = { whole: 4, tile: 3 } as const;
/** What is left of a fold's light behind a nearer one. */
const BEHIND = 0.17;

/** Where the cloth lies: the wave on Octant's website, whose maths this is. */
const lieAcross = (u: number, v: number, fold: number): number =>
  (u + 0.058 * Math.sin(6 * u + 2.9 * v + fold * 0.6) * Math.sin(Math.PI * u) - 0.038 * v) * 1.06;

const lieDown = (u: number, v: number, fold: number): number => {
  const ridge = (u - 0.74 - 0.25 * v + 0.06 * fold) * 5.5;
  return (
    0.96 -
    0.57 * u -
    0.23 * Math.exp(-ridge * ridge) +
    0.14 * Math.sin(6.7 * u + 1.4 * v + fold * 0.79) +
    0.23 * v +
    0.095 * fold +
    0.04 * Math.sin(10 * u + 3 * v) +
    0.085 * v * Math.cos(10 * u + fold)
  );
};

/** The turns of a wave in steps of a byte, for the light that runs along the cloth. */
const TURN = Float32Array.from({ length: 256 }, (_, at) => Math.sin((at / 128) * Math.PI));
/** How far the light goes in a beat, in steps of its turn, and how much it lifts and lowers a cell: by day less, where the inks are further apart. */
const PACE = 2;
/** How far apart in that turn two bands of a picture may be: beyond it the edge between them is a line across the cloth. */
const APART = 8;
const DRIFT = { night: 0.22, day: 0.09 } as const;

interface Cloth {
  /** How much light the cloth gives in each cell, in [0, 1], and where in its turn that light is. */
  readonly light: Float32Array;
  readonly turn: Uint8Array;
}

/**
 * The cloth in the grid. Each column of cells is a cut through the folds: the
 * cut is followed from the crest down, and each cell takes the light of as much
 * cloth as passes through it. So a fold that turns edge on is a bright line and
 * never a row of holes, and a rib too fine for the dots is an even tone and
 * never a pattern of its own.
 */
function weave(grid: Grid, ribbon: Ribbon): Cloth {
  const { above, aside, columns, middle, rows, unit } = grid;
  const high = ribbon.tall * unit;
  const wide = Math.max((2 * aside * unit) / ribbon.across, ribbon.narrowest * high);
  const edge = middle + aside * unit;
  const placeOf = (column: number) => ribbon.right + (column + 0.5 - edge) / wide;
  const rowOf = (y: number) => above + unit + (y - ribbon.foot) * high;
  const size = columns * rows;
  const light = new Float32Array(size);
  const turn = new Uint8Array(size);
  const most = new Float32Array(size);
  const ribs = Math.max(12, Math.round((wide * 1.06) / (unit < 90 ? RIB.tile : RIB.whole)));

  // Where on the cloth each column cuts it, for each sample down a fold.
  const [first, last] = [placeOf(0) / 1.06 - 0.12, placeOf(columns - 1) / 1.06 + 0.16];
  const steps = Math.max(2, Math.ceil((last - first) * ALONG));
  const line = new Float32Array(steps + 1);
  const cut = new Float32Array(FOLDS * (DOWN + 1) * columns);
  const height = new Float32Array(cut.length);
  for (let fold = 0; fold < FOLDS; fold += 1) {
    for (let down = 0; down <= DOWN; down += 1) {
      const v = down / DOWN;
      for (let step = 0; step <= steps; step += 1)
        line[step] = lieAcross(first + ((last - first) * step) / steps, v, fold);
      const from = (fold * (DOWN + 1) + down) * columns;
      let step = 1;
      for (let column = 0; column < columns; column += 1) {
        const x = placeOf(column);
        while (step < steps && (line[step] ?? 0) < x) step += 1;
        const before = line[step - 1] ?? 0;
        const share = (x - before) / ((line[step] ?? 0) - before);
        const u = first + ((last - first) * (step - 1 + share)) / steps;
        cut[from + column] = u;
        height[from + column] = rowOf(lieDown(u, v, fold));
      }
    }
  }

  // No two ribs are as strong, so they are not a comb.
  const before = Math.floor((first - 0.2) * ribs);
  const strong = Float32Array.from(
    { length: Math.ceil((last + 0.2) * ribs) - before + 1 },
    (_, rib) => 0.72 + 0.28 * hashUnit(ribbon.seed, before + rib),
  );
  for (let fold = 0; fold < FOLDS; fold += 1) {
    for (let down = 0; down < DOWN; down += 1) {
      const from = (fold * (DOWN + 1) + down) * columns;
      const v = (down + 0.5) / DOWN;
      for (let column = 0; column < columns; column += 1) {
        const at = from + column;
        const [startRow, endRow] = [height[at] ?? 0, height[at + columns] ?? 0];
        const [top, foot] = startRow < endRow ? [startRow, endRow] : [endRow, startRow];
        if (foot <= 0 || top >= rows) continue;
        const [start, end] = [cut[at] ?? 0, cut[at + columns] ?? 0];
        const u = (start + end) / 2;
        const fell = Math.max(foot - top, 1e-4);
        // How much of the cloth lies in one cell, along its length and down it.
        const beside = column + 1 < columns ? 1 : -1;
        const near = (height[at + beside] ?? 0) - startRow;
        const bent = (end - start) / (endRow - startRow || 1e-4);
        const over = ((cut[at + beside] ?? 0) - start) * beside - bent * near * beside;
        const fine = Math.hypot(over, bent) * ribs;
        // The crest itself is one line, whatever ribs cross it.
        const apart = smoothstep(0.62, 0.34, fine) * (down === 0 ? 0.3 : 1);
        const shine = (0.53 + 0.47 * Math.cos(v * 5.2 + u * 4.8 + fold * 2.7)) * (1 - 0.25 * fold);
        // The tail on the left is faint, as it is on the website.
        const reach = Math.min(1, Math.max(0.24 + 0.7 * clamp01(u), u * 1.5 - 0.12));
        const close = Math.min(1, ((0.09 + 0.24 * clamp01(u)) * high) / (fell * DOWN));
        const bright =
          Math.min(1, (0.17 + 0.83 * shine) * (down < 2 ? 1.5 : 1)) *
          reach *
          (0.55 + 0.45 * close) *
          ribbon.gain;
        const place = (u * 7.2 + v * 4 + fold * 1.3) * (128 / Math.PI);
        // Under the crest of a nearer fold there is only a little of this one.
        let covered = rows;
        for (let other = fold + 1; other < FOLDS; other += 1)
          covered = Math.min(covered, height[other * (DOWN + 1) * columns + column] ?? rows);
        for (let row = Math.max(0, Math.floor(top)); row < Math.min(rows, foot); row += 1) {
          const held = Math.min(foot, row + 1) - Math.max(top, row);
          const hidden = row > covered ? BEHIND : 1;
          const along =
            start + (end - start) * clamp01((row + 0.5 - startRow) / (endRow - startRow || 1e-4));
          const rib = along * ribs;
          const nearest = Math.round(rib);
          const off = Math.abs(rib - nearest) * 2;
          const thread = (1 - off) ** 1.6 * (strong[nearest - before] ?? 1);
          const gives = held * hidden * bright * (0.8 + (0.1 + 1.05 * thread - 0.8) * apart);
          const cell = row * columns + column;
          light[cell] = (light[cell] ?? 0) + gives;
          if (gives > (most[cell] ?? 0)) {
            most[cell] = gives;
            turn[cell] = place & 255;
          }
        }
      }
    }
  }
  for (let cell = 0; cell < size; cell += 1)
    light[cell] = clamp01(light[cell] ?? 0) ** (grid.day ? 0.5 : 0.66);
  return { light, turn };
}

/** The ribbon of light from Octant's website: three folds of ribbed cloth, and a light that runs along them. */
export function signal(grid: Grid, ribbon: Ribbon): Scene {
  const { columns, day, middle, rows, unit, aside } = grid;
  const { light, turn } = weave(grid, ribbon);
  const wide = Math.max((2 * aside * unit) / ribbon.across, ribbon.narrowest * ribbon.tall * unit);
  const tint = Float32Array.from({ length: columns }, (_, column) =>
    clamp01((ribbon.right + (column - middle - aside * unit) / wide - 0.3) / 0.95),
  );
  const drift = day ? DRIFT.day : DRIFT.night;
  // The light runs over the whole ribbon, so bands of it take turns. Where there
  // are many, in a vast window, it runs slower, so the band that waits longest is
  // not left behind.
  const turns = Math.max(2, Math.ceil((columns * rows) / 30_000));
  const pace = Math.min(PACE, APART / (turns - 1));
  const tall = Math.ceil(rows / turns);
  const parts = Array.from({ length: turns }, (_, index): Part => {
    const box: Cells = {
      left: 0,
      top: Math.min(rows, index * tall),
      right: columns,
      bottom: Math.min(rows, (index + 1) * tall),
    };
    return {
      pose: (beat) => Math.max(0, beat - ((beat + index) % turns)),
      cells: () => box,
      draw: (pose, within, field) => {
        const gone = Math.round(pose * pace);
        for (let row = within.top; row < within.bottom; row += 1) {
          const from = row * columns;
          for (let at = from + within.left; at < from + within.right; at += 1) {
            const cloth = light[at] ?? 0;
            if (cloth === 0) continue;
            const lit = clamp01(cloth * (1 + drift * (TURN[((turn[at] ?? 0) - gone) & 255] ?? 0)));
            field.light[at] = day ? 1 - lit : lit;
          }
        }
      },
    };
  });
  return { row: (_, out) => void out.fill(day ? 1 : 0), tint, parts };
}

const WHOLE: Ribbon = {
  seed: 86,
  across: 1.42,
  right: 1.46,
  tall: 1.6,
  foot: 1.12,
  narrowest: 0.5,
  gain: 1,
};

export const SIGNAL = {
  low: { ...WHOLE, tall: 0.7, foot: 1.1, gain: 0.85 },
  risen: { ...WHOLE, tall: 0.98, foot: 1.08 },
  whole: WHOLE,
} satisfies Record<string, Ribbon>;

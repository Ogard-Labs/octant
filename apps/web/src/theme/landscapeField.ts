import { hashUnit, noise1 } from "./appBackdropScenes";

/**
 * What every landscape is drawn on and with: a grid of cells that hold light,
 * and the small things that move over it (theme/landscape.ts prints it).
 */
export interface Grid {
  readonly columns: number;
  readonly rows: number;
  /** Cells to one unit of the composition: every length in a landscape is a share of it. */
  readonly unit: number;
  /** The column the picture is composed around, where the message box stands. */
  readonly middle: number;
  /** Rows of more sky, or more water, over the composition. */
  readonly above: number;
  /** Units from the middle to the picture's right edge as it is shown. */
  readonly aside: number;
  /** A light window's print. */
  readonly day: boolean;
  /** Something waits for the person, so the picture's lamp is lit. */
  readonly waits: boolean;
}

/** Cells from `left` and `top` up to, and not with, `right` and `bottom`. */
/** How far out a card in the middle reaches, and how near the edge a thing beside it may stand. */
export interface Beside {
  readonly card: number;
  readonly edge: number;
}

/**
 * Where a thing at one side stands, in units from the middle: at its share of
 * the room there, and out at the picture's edge where a card would cover it.
 */
export function asideOf(grid: Grid, share: number, beside?: Beside): number {
  const at = Math.abs(share) * grid.aside;
  const covered = beside !== undefined && at < beside.card;
  return Math.sign(share) * (covered ? Math.max(at, grid.aside - beside.edge) : at);
}

export interface Cells {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** The light in each cell, row by row, each value in [0, 1]. */
export interface Field {
  readonly columns: number;
  readonly rows: number;
  readonly light: Float32Array;
  /** The light of a lamp that is lit because something waits. It has a colour of its own. */
  readonly ember: Float32Array;
  /** How solid a thing is: a tower stands whole where the sky around it thins out into the page. */
  readonly solid: Float32Array;
}

/**
 * Something drawn over the still picture, which may move. It says which cells it
 * touches, so a step redraws those and leaves the rest of the picture alone.
 */
export interface Part {
  /** Which of its pictures it shows at a beat; the same answer means nothing to redraw. */
  readonly pose: (beat: number) => number;
  /** The one in which it is not there, for what only comes and goes. */
  readonly away?: number;
  readonly cells: (pose: number) => Cells;
  /** Draws it in `within`, which lies inside its cells. */
  readonly draw: (pose: number, within: Cells, field: Field) => void;
}

/** One landscape, ready to be drawn: the still ground, what stands on it, and what moves. */
export interface Scene {
  /** Writes the light of one row, counted from the composition's top. */
  readonly row: (row: number, out: Float32Array) => void;
  /** Draws what stands still on it. */
  readonly stand?: (field: Field) => void;
  /** Where each column is between the picture's first ink and its last, for one whose colour changes across it. */
  readonly tint?: Float32Array;
  readonly parts: ReadonlyArray<Part>;
}

/** How many pictures a second a living landscape draws at most: small steps, as an old game has. */
export const BEATS_A_SECOND = 8;

export function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

export function smoothstep(low: number, high: number, value: number): number {
  const x = clamp01((value - low) / (high - low));
  return x * x * (3 - 2 * x);
}

export const mix = (from: number, to: number, share: number): number => from + (to - from) * share;

/** Folded noise in [0, 1]: sharp tops and broad feet, as a mountain has. */
export function peaks(seed: number, x: number): number {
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

/** The place of each column, in units, with `anchor` at the middle. */
export function places(grid: Grid, anchor: number): Float32Array {
  const out = new Float32Array(grid.columns);
  for (let column = 0; column < grid.columns; column += 1) {
    out[column] = anchor + (column - grid.middle) / grid.unit;
  }
  return out;
}

/** A value for each column, from its place. */
export function perColumn(at: Float32Array, read: (x: number) => number): Float32Array {
  const out = new Float32Array(at.length);
  for (let column = 0; column < at.length; column += 1) out[column] = read(at[column] ?? 0);
  return out;
}

/**
 * Soft noise that is read one row at a time. Its lattice lies along the rows,
 * so a lattice row is worked out once and shared by every row that falls in it.
 */
export function rowNoise(seed: number, xs: Float32Array): (y: number) => Float32Array {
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
export function rippleNoise(seed: number, xs: Float32Array): (y: number) => Float32Array {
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

/** Soft noise over a plane, in [0, 1]. */
export function noise2(seed: number, x: number, y: number): number {
  const row = Math.floor(y);
  const t = y - row;
  const above = noise1(seed + row * 131, x);
  return above + (noise1(seed + (row + 1) * 131, x) - above) * t * t * (3 - 2 * t);
}

export function overlap(one: Cells, other: Cells): Cells {
  return {
    left: Math.max(one.left, other.left),
    top: Math.max(one.top, other.top),
    right: Math.min(one.right, other.right),
    bottom: Math.min(one.bottom, other.bottom),
  };
}

export const isEmpty = (cells: Cells): boolean =>
  cells.left >= cells.right || cells.top >= cells.bottom;

/** The whole cells around a box in fractions of one, inside the grid. */
export function cellsAround(
  grid: Pick<Grid, "columns" | "rows">,
  left: number,
  top: number,
  right: number,
  bottom: number,
): Cells {
  return {
    left: Math.max(0, Math.floor(left)),
    top: Math.max(0, Math.floor(top)),
    right: Math.min(grid.columns, Math.ceil(right) + 1),
    bottom: Math.min(grid.rows, Math.ceil(bottom) + 1),
  };
}

/** Turns a cell towards `light` by `share`, and says how solid that makes it. */
export function lay(field: Field, at: number, light: number, share: number): void {
  if (share <= 0) return;
  field.light[at] = mix(field.light[at] ?? 0, light, Math.min(1, share));
  if (share > (field.solid[at] ?? 0)) field.solid[at] = Math.min(1, share);
}

/** A few cells of one light. `row` and `column` may lie outside the picture. */
export function spot(
  field: Field,
  within: Cells,
  column: number,
  row: number,
  light: number,
): void {
  if (column < within.left || column >= within.right || row < within.top || row >= within.bottom)
    return;
  const at = row * field.columns + column;
  field.light[at] = Math.max(field.light[at] ?? 0, light);
}

export const everywhere = (field: Pick<Field, "columns" | "rows">): Cells => ({
  left: 0,
  top: 0,
  right: field.columns,
  bottom: field.rows,
});

interface Stars {
  readonly seed: number;
  /** How many of the sky's cells hold a star, before the brightest. */
  readonly share: number;
  /** How bright the brightest are. */
  readonly bright: number;
  /** Whether the open sky is there, by column and by row from the composition's top. */
  readonly sky: (column: number, row: number) => boolean;
}

/**
 * The stars of a night. Most are a faint cell; the brightest have four faint
 * cells around them, and now and then one of those goes out for a moment.
 */
export function stars(grid: Grid, scene: Stars, foot: number) {
  const { columns, above } = grid;
  const each: Array<Part> = [];
  const still: Array<readonly [column: number, row: number, light: number]> = [];
  // A star is as far from the next one whatever a dot measures.
  const share = scene.share * (165 / grid.unit) ** 0.9;
  for (let row = 0; row < Math.min(grid.rows, foot + above); row += 1) {
    const from = row - above;
    for (let column = 0; column < columns; column += 1) {
      const place = Math.round(column - grid.middle);
      const star = hashUnit(scene.seed, place * 977 + from);
      if (star < 1 - share || !scene.sky(column, from)) continue;
      const rank = (star - (1 - share)) / share;
      if (rank < 0.93) {
        still.push([column, row, scene.bright * (0.3 + 0.5 * rank * rank)]);
        continue;
      }
      const phase = Math.floor(hashUnit(scene.seed + 1, place * 31 + from) * 96);
      each.push({
        // Out for one beat and dim for the two around it, once in twelve seconds.
        pose: (beat) => [2, 0, 1][(beat + phase) % 96] ?? 3,
        cells: () => cellsAround(grid, column - 1, row - 1, column + 1, row + 1),
        draw: (pose, within, field) => {
          const light = scene.bright * (0.3 + 0.23 * pose);
          spot(field, within, column, row, light);
          for (const [x, y] of [
            [-1, 0],
            [1, 0],
            [0, -1],
            [0, 1],
          ] as const)
            spot(field, within, column + x, row + y, light * 0.32);
        },
      });
    }
  }
  const stand = (field: Field) => {
    for (const [column, row, light] of still) spot(field, everywhere(field), column, row, light);
  };
  return { stand, parts: each };
}

interface Haze {
  readonly seed: number;
  /** The rows it lies in, from the composition's top. */
  readonly from: number;
  readonly to: number;
  /** How much light it brings or takes at a cell, before its own folds. */
  readonly weight: (column: number, row: number) => number;
  /** How long and how thin its folds are, in units. */
  readonly length: number;
  readonly thick: number;
  /** Beats between one cell's drift and the next. */
  readonly slow: number;
}

/**
 * Haze that drifts a cell at a time. Its folds are worked out once, on a belt
 * that meets itself, and a step reads the same belt a cell further on.
 */
export function haze(grid: Grid, scene: Haze): Part {
  const box = cellsAround(
    grid,
    0,
    scene.from + grid.above,
    grid.columns,
    scene.to + grid.above - 1,
  );
  const [wide, tall] = [box.right - box.left, Math.max(0, box.bottom - box.top)];
  const belt = wide + Math.ceil(grid.unit * scene.length * 2);
  const folds = new Float32Array(belt * tall);
  const weights = new Float32Array(wide * tall);
  const turns = Math.max(2, Math.round(belt / (grid.unit * scene.length)));
  for (let row = 0; row < tall; row += 1) {
    const from = box.top + row - grid.above;
    const y = from / (grid.unit * scene.thick);
    const at = Math.floor(y);
    const t = y - at;
    const eased = t * t * (3 - 2 * t);
    for (let column = 0; column < belt; column += 1) {
      const x = (column / belt) * turns;
      const knot = Math.floor(x);
      const u = x - knot;
      const along = u * u * (3 - 2 * u);
      const read = (line: number) =>
        mix(
          hashUnit(scene.seed + line * 131, knot % turns),
          hashUnit(scene.seed + line * 131, (knot + 1) % turns),
          along,
        );
      folds[row * belt + column] = mix(read(at), read(at + 1), eased) - 0.5;
    }
    for (let column = 0; column < wide; column += 1) {
      weights[row * wide + column] = scene.weight(column, from);
    }
  }
  return {
    pose: (beat) => Math.floor(beat / scene.slow) % belt,
    cells: () => box,
    draw: (pose, within, field) => {
      for (let row = within.top; row < within.bottom; row += 1) {
        const line = (row - box.top) * belt;
        const weigh = (row - box.top) * wide;
        let at = row * field.columns + within.left;
        for (let column = within.left; column < within.right; column += 1, at += 1) {
          const weight = weights[weigh + column] ?? 0;
          if (weight === 0) continue;
          let from = column - pose;
          if (from < 0) from += belt;
          field.light[at] = clamp01((field.light[at] ?? 0) + weight * (folds[line + from] ?? 0));
        }
      }
    },
  };
}

interface Glints {
  readonly seed: number;
  readonly count: number;
  /** Where one may lie, from two chances in [0, 1]: its column, and its row from the composition's top. */
  readonly place: (across: number, down: number) => readonly [column: number, row: number];
  readonly light: number;
  /** How long one is, in cells, at its row. */
  readonly length: (row: number) => number;
}

/**
 * Glints on the water: a short bright line here and there that comes, moves
 * aside and goes. A still picture has none: there one is a scratch.
 */
export function glints(grid: Grid, scene: Glints): ReadonlyArray<Part> {
  const TURN = 40;
  // In a picture as small as a tile one of them is a scratch.
  return Array.from({ length: grid.unit < 40 ? 0 : scene.count }, (_, index) => {
    const phase = Math.floor(hashUnit(scene.seed + 5, index) * TURN);
    const [column, row] = scene.place(
      hashUnit(scene.seed + 6, index),
      hashUnit(scene.seed + 7, index),
    );
    const at = Math.round(column);
    const down = Math.round(row + grid.above);
    const long = Math.max(1, Math.round(scene.length(row)));
    const LIGHTS = [0.35, 0.7, 1, 1, 0.7, 0.35];
    return {
      away: LIGHTS.length,
      pose: (beat) =>
        beat < TURN
          ? beat > phase
            ? Math.min(LIGHTS.length, Math.floor((beat - phase) / 2))
            : LIGHTS.length
          : Math.min(LIGHTS.length, Math.floor(((beat - phase) % TURN) / 2)),
      cells: () => cellsAround(grid, at - long, down, at + long + 1, down),
      draw: (pose, within, field) => {
        const light = LIGHTS[pose];
        if (light === undefined) return;
        const shift = pose - 2;
        for (let step = -long; step <= long; step += 1) {
          if (Math.abs(step - shift * 0.4) > long * light) continue;
          spot(field, within, at + step, down, scene.light * light);
        }
      },
    };
  });
}

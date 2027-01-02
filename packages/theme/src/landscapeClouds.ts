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
  stars,
  type Beside,
  type Cells,
  type Field,
  type Grid,
  type Part,
  type Scene,
} from "./landscapeField";
import type { Colors } from "./landscapeInk";
import { hashUnit, noise1 } from "./noise";

/** Plum, rose and a pale peach. None is as warm as the lamp, so its light is the one warm thing here. */
export const CLOUDS_COLORS: Colors = {
  dark: [
    [0, "#171019"],
    [0.143, "#38263f"],
    [0.286, "#644162"],
    [0.429, "#96607e"],
    [0.571, "#c4899d"],
    [0.714, "#e0b0b8"],
    [0.857, "#f5d5cd"],
    [1, "#fff4ec"],
  ],
  light: [
    [0, "#604559"],
    [0.143, "#856274"],
    [0.286, "#aa8694"],
    [0.429, "#c8aab1"],
    [0.571, "#e0cacc"],
    [0.714, "#f0e3e2"],
    [1, "#fffaf6"],
  ],
};

export interface Sky {
  readonly seed: number;
  /** How many times nearer we are than in a large picture: in a strip a far cloud would be a dot. */
  readonly near: number;
  /** Where the farthest tops lie. The light comes up behind them, a little to the left. */
  readonly horizon: number;
  /** How tall the great head of cloud at the left stands. A strip has room for none. */
  readonly tower: number;
  /** The balloon: its share of the room beside the middle, where its basket hangs and how wide it is. */
  readonly balloon: { readonly x: number; readonly y: number; readonly size: number };
  /** A card stands before the picture, so the balloon hangs beside it. */
  readonly beside?: Beside;
  /** How many of the sky's cells hold a star. */
  readonly stars: number;
  readonly gain: number;
}

/** A bank of cloud that reaches from side to side, one of many that stand behind each other. */
interface Bank {
  readonly seed: number;
  /** Where its tops lie, and how far its highest heads stand over that. */
  readonly crest: number;
  readonly rise: number;
  /** How large its billows are, and how much wider than high so far away. */
  readonly puff: number;
  readonly flat: number;
  /** How much of the light comes as far as this, and how much haze lies before it. */
  readonly strength: number;
  readonly haze: number;
}

/** The light stands this far to the left of the middle. */
const SUN = -0.2;
/** The banks from the farthest to the nearest, each so `deep` under the horizon. */
const BANKS = [
  { deep: 0, rise: 0.022, puff: 0.024, flat: 2.4, strength: 1, haze: 0.7 },
  { deep: 0.036, rise: 0.035, puff: 0.045, flat: 2.1, strength: 1, haze: 0.42 },
  { deep: 0.1, rise: 0.06, puff: 0.085, flat: 1.7, strength: 1, haze: 0.16 },
  { deep: 0.22, rise: 0.11, puff: 0.15, flat: 1.35, strength: 0.87, haze: 0 },
  { deep: 0.43, rise: 0.18, puff: 0.23, flat: 1.15, strength: 0.55, haze: 0 },
  { deep: 0.72, rise: 0.24, puff: 0.3, flat: 1.1, strength: 0.36, haze: 0 },
] as const;
/** The first ones are so far off that they are seen to drift: a cell in as many beats as this over the unit. */
const DRIFTS = [3000, 2200, 1600] as const;

/** All the banks there are down to the picture's foot: the nearest comes again for as long as it goes on. */
function banksOf({ horizon, seed }: Sky, foot: number): ReadonlyArray<Bank> {
  const banks = BANKS.map(({ deep, ...bank }, index): Bank => ({
    ...bank,
    seed: seed + 40 * index,
    crest: horizon + deep,
  }));
  const last = banks[banks.length - 1];
  if (last === undefined) return banks;
  // No head stands higher over its crest than this.
  for (let crest = last.crest + 0.27; crest - 0.85 < foot; crest += 0.27)
    banks.push({ ...last, seed: seed + Math.round(crest * 1000), crest });
  return banks;
}

/** From here down a bank is whole, and nothing behind it shows. */
const wholeAt = (bank: Bank | undefined, foot: number): number =>
  bank === undefined ? foot : bank.crest + 0.4 * bank.puff;

/** A sea of clouds just before the sun is up, and a balloon over it. */
export function clouds(frame: Grid, scene: Sky): Scene {
  const { gain, horizon, near, seed } = scene;
  const grid: Grid = { ...frame, unit: frame.unit * near, aside: frame.aside / near };
  const { above, columns, day, rows, unit } = grid;
  const x = places(grid, 0.5 / unit);
  const off = perColumn(x, (at) => at - SUN);
  const balloonX = asideOf(grid, scene.balloon.x, scene.beside);
  const foot = (rows - above) / unit;
  const banks = banksOf(scene, foot);

  /** The light of the open sky: the dawn lies low over the tops, and high up it is the page itself. */
  const dawn = (from: number, up: number) =>
    day
      ? 0.72 - 0.27 * Math.exp(-up / 0.34)
      : 0.03 +
        0.3 * Math.exp(-up / 0.07) * (0.35 + 0.65 * Math.exp(-((from / 0.9) ** 2))) +
        0.5 * Math.exp(-Math.hypot(from / 2.1, up) / 0.17);

  /** How light a cell of a bank is, from what it takes of the light and of the sky over it. */
  const tonesOf = (bank: Bank): Tones => {
    const spread = 0.6 + 0.5 * (bank.crest - horizon);
    const sun = perColumn(
      off,
      (from) => bank.strength * (0.18 + 0.82 * Math.exp(-((from / spread) ** 2))),
    );
    const veil = perColumn(off, (from) => dawn(from, 0));
    const fold = mix(0.4, 0.35, smoothstep(0, 0.34, bank.crest - horizon));
    return (column, lit, sky) => {
      if (day) return mix(fold, 1, smoothstep(0, 1, lit)) * gain;
      // The little that comes from the sky is what gives a dark body its form, so most of it is kept.
      const dim = 0.32 * bank.strength * ((1.14 * sky) / (sky + 0.14));
      const light = 0.05 + (sun[column] ?? 0) * lit + dim;
      return clamp01(mix(light, veil[column] ?? 0, bank.haze) * gain);
    };
  };

  const night =
    day || scene.stars === 0
      ? undefined
      : stars(
          grid,
          {
            seed: seed + 700,
            share: scene.stars,
            bright: 0.7,
            sky: (column, row) =>
              (row + 0.5) / unit < horizon - 0.42 && Math.abs((x[column] ?? 0) - balloonX) > 0.2,
          },
          Math.floor(horizon * unit),
        );

  const covered = new Uint8Array(columns * rows);
  // How much each cell of the near cloud faces up, for the balloon's light to fall on.
  const faces = grid.waits ? new Float32Array(columns * rows) : undefined;
  const stand = (field: Field) => {
    night?.stand(field);
    const body = (
      bank: Bank,
      balls: ReadonlyArray<Ball>,
      low: number,
      way: (at: number) => Way,
    ) => {
      const highest = balls.reduce((least, { r, y }) => Math.min(least, y - r), low);
      const box: Cells = {
        left: 0,
        top: Math.floor(highest * unit) + above,
        right: columns,
        bottom: Math.min(rows, Math.ceil(low * unit) + above),
      };
      const shape = modelled(grid, balls, bank, box, way, covered);
      const tone = tonesOf(bank);
      for (let row = Math.max(0, box.top); row < box.bottom; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          const from = (row - box.top) * columns + column;
          const at = row * columns + column;
          const lit = shape.lit[from] ?? -1;
          if (lit < 0) continue;
          covered[at] = 1;
          field.light[at] = tone(column, lit, shape.sky[from] ?? 0);
          if (faces !== undefined) faces[at] = 0.15 + (shape.sky[from] ?? 0);
        }
      }
    };
    /** The light lies over a bank, and towards the middle of the picture. */
    const over = (column: number): Way => {
      const from = off[column] ?? 0;
      const side = (-0.9 * from) / (Math.abs(from) + 0.5);
      return [side / Math.hypot(side, 1), -1 / Math.hypot(side, 1)];
    };
    // The nearest first, so what it hides is never worked out.
    for (let index = banks.length - 1; index >= DRIFTS.length; index -= 1) {
      const bank = banks[index];
      if (bank === undefined) continue;
      const low = wholeAt(banks[index + 1], foot);
      body(bank, ballsOf(bank, x[0] ?? 0, x[columns - 1] ?? 0, low, unit, true), low, over);
      if (index !== DRIFTS.length || scene.tower === 0) continue;
      const seen: Seen = { low: wholeAt(bank, foot), least: LOBE / unit };
      const heap = { ...bank, strength: 0.9 };
      const shoulder = heapOf(SHOULDER, seed + 950, balloonX, horizon + 0.1, 1, seen);
      body({ ...heap, puff: 0.1 }, shoulder, seen.low, over);
      const left = asideOf(grid, -0.62, { card: 0.5, edge: 0 });
      const tower = heapOf(TOWER, seed + 910, left, horizon + 0.12, scene.tower, seen);
      body({ ...heap, puff: 0.17 * scene.tower }, tower, seen.low, () => [0.93, -0.36]);
    }
  };

  const parts: Array<Part> = [];
  for (const [index, pace] of DRIFTS.entries()) {
    const bank = banks[index];
    if (bank === undefined) continue;
    const low = wholeAt(banks[index + 1], foot);
    parts.push(...drifting(grid, bank, low, pace, covered, tonesOf(bank)));
  }
  if (night !== undefined) parts.push(...night.parts);
  parts.push(...balloon(grid, scene, balloonX, faces));

  return {
    row: (row, out) => {
      const v = (row + 0.5) / unit;
      const up = Math.max(0, horizon - v);
      const streaks = day ? 0.24 : 0.3 * Math.exp(-up / 0.9);
      for (let column = 0; column < columns; column += 1) {
        const light = dawn(off[column] ?? 0, up) + streaks * wisps(seed, x[column] ?? 0, v);
        out[column] = clamp01(light * gain);
      }
    },
    stand,
    parts,
  };
}

/** Thin high cloud, combed out by the wind. */
function wisps(seed: number, x: number, v: number): number {
  const along = x * 0.97 - v * 0.24;
  const across = v * 0.97 + x * 0.24;
  const broad = noise2(seed + 61, along * 0.9 + 9, across * 2.6);
  const fine = noise2(seed + 62, along * 1.7 + 3, across * 21);
  return smoothstep(0.6, 0.9, broad) * smoothstep(0.35, 0.95, fine);
}

/** How light a cell is in this column that takes so much of the light, and of the sky. */
type Tones = (column: number, lit: number, sky: number) => number;

/** How wide a strip is that drifts on its own, and a piece of a bank that is worked out at once, in cells. */
const STRIP = 12;
const PIECE = 64;

/**
 * A bank so far off that it is seen to drift. It is cut in strips that move on a
 * cell one after the other, in no order one could see, so no beat has much to
 * draw and the bank never jumps. New cloud is worked out as it comes in.
 */
function drifting(
  grid: Grid,
  bank: Bank,
  low: number,
  pace: number,
  covered: Uint8Array,
  tone: Tones,
): ReadonlyArray<Part> {
  const { above, columns, middle, rows, unit } = grid;
  const home = Math.floor(middle);
  const slow = Math.max(4, Math.round(pace / unit));
  const top = Math.floor((bank.crest - bank.rise - 1.6 * bank.puff) * unit) + above;
  const bottom = Math.min(rows, Math.ceil(low * unit) + above);
  const pieces = new Map<number, Shape>();
  const pieceOf = (index: number): Shape => {
    const known = pieces.get(index);
    if (known !== undefined) return known;
    const left = home + index * PIECE;
    const from = (left - middle) / unit;
    const balls = ballsOf(bank, from, from + PIECE / unit, low, unit, false);
    const box: Cells = { left, top, right: left + PIECE, bottom };
    const made = modelled(grid, balls, bank, box, () => [0, -1]);
    pieces.set(index, made);
    // What has drifted out on the right does not come back.
    pieces.delete(index + Math.ceil(columns / PIECE) + 2);
    return made;
  };
  return Array.from({ length: Math.ceil(columns / STRIP) }, (_, strip): Part => {
    const turn = Math.floor(hashUnit(bank.seed + 5, strip) * slow);
    const left = strip * STRIP;
    const box = cellsAround(grid, left, top, left + STRIP - 1, bottom - 1);
    return {
      pose: (beat) => Math.floor((beat + turn) / slow),
      cells: () => box,
      draw: (shift, within, field) => {
        for (let column = within.left; column < within.right; column += 1) {
          const own = column - shift - home;
          const index = Math.floor(own / PIECE);
          const piece = pieceOf(index);
          for (let row = within.top; row < within.bottom; row += 1) {
            const from = (row - top) * PIECE + own - index * PIECE;
            const lit = piece.lit[from] ?? -1;
            const at = row * columns + column;
            if (lit < 0 || covered[at] === 1) continue;
            field.light[at] = tone(column, lit, piece.sky[from] ?? 0);
          }
        }
      },
    };
  });
}

/** A ball of cloud: where it stands, how far out towards us, and how large it is, in units. */
interface Ball {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly r: number;
  /** How much wider than high it is. */
  readonly flat: number;
}

/** How far down a heap of them is seen, and how large the smallest worth having is. */
interface Seen {
  readonly low: number;
  readonly least: number;
}

/** The smallest lobe that is still round in dots, in cells. */
const LOBE = 3;
const LOBES = 8;

/** The ball and the lobes that grow out of its upper side, and smaller ones out of those. */
function grow(ball: Ball, seed: number, key: number, seen: Seen, out: Array<Ball>) {
  // With all its lobes it reaches not quite twice as far as the ball itself.
  if (ball.y - 1.8 * ball.r > seen.low) return;
  out.push(ball);
  if (ball.r * 0.56 < seen.least) return;
  for (let lobe = 0; lobe < LOBES; lobe += 1) {
    const own = key * LOBES + lobe;
    const r = ball.r * (0.28 + 0.28 * hashUnit(seed + 1, own));
    if (r < seen.least) continue;
    // Each in its own share of the round, so no side stays bare.
    const turn = ((lobe + hashUnit(seed + 2, own)) / LOBES - 0.5) * 3.7;
    const from = ball.r * (0.42 + 0.52 * hashUnit(seed + 3, own));
    const grown: Ball = {
      x: ball.x + Math.sin(turn) * from * ball.flat,
      y: ball.y - Math.cos(turn) * from,
      z: ball.z + 0.9 * Math.sqrt(ball.r ** 2 - from ** 2),
      r,
      flat: 1 + (ball.flat - 1) * 0.7,
    };
    grow(grown, seed + 11, own, seen, out);
  }
}

/**
 * All that a bank is made of between two places. Each ball is made from its own
 * number, so a wider picture adds cloud and moves none. A near bank lies low
 * before the light and rises to the sides.
 */
function ballsOf(
  bank: Bank,
  left: number,
  right: number,
  low: number,
  unit: number,
  near: boolean,
): ReadonlyArray<Ball> {
  const { crest, flat, puff, rise, seed } = bank;
  const balls: Array<Ball> = [];
  const step = puff * 0.85 * flat;
  const heads: Seen = { low, least: Math.max(LOBE / unit, 0.13 * puff) };
  // What lies under the heads has fewer lobes and larger: it is their dark side.
  const flanks: Seen = { low, least: 1.6 * heads.least };
  const last = Math.ceil(right / step + 5);
  for (let index = Math.floor(left / step - 5); index < last; index += 1) {
    const x = (index + 0.1 + 0.8 * hashUnit(seed + 1, index)) * step;
    const bowl = near ? smoothstep(0.1, 1, Math.abs(x - SUN)) : 0.6;
    const wave = smoothstep(0.25, 0.8, noise1(seed + 9, x / (0.3 + puff * 3) + 50));
    const lift = (0.25 + 0.75 * bowl) * mix(wave, 1, 0.3 * bowl);
    const r = puff * (0.45 + 0.75 * hashUnit(seed + 2, index) ** 2) * (0.85 + 0.25 * lift);
    const y = crest - rise * lift + 0.3 * r;
    grow({ x, y, z: 0, r, flat }, seed + 20, index, heads, balls);
    // A head stands on something wider, down to where the next bank begins.
    for (let under = 1; y + (under - 1) * 0.7 * r < crest + 1.4 * puff; under += 1) {
      for (const side of [-1, 1]) {
        const key = index * 16 + under * 2 + (side < 0 ? 0 : 1);
        const out = side * 0.34 * r * under * (0.7 + 0.6 * hashUnit(seed + 4, key));
        const [down, wide] = [y + 0.7 * r * under, r * (1 + 0.12 * under)];
        grow({ x: x + out * flat, y: down, z: 0, r: wide, flat }, seed + 31, key, flanks, balls);
      }
    }
  }
  return balls;
}

/** A heap of cloud set ball by ball: how far beside its middle, how high, how large. */
type Heap = ReadonlyArray<readonly [beside: number, up: number, size: number]>;

/** The great head of cloud at the left. */
const TOWER: Heap = [
  [0.07, 0.47, 0.095],
  [-0.07, 0.43, 0.085],
  [0.18, 0.38, 0.075],
  [-0.16, 0.34, 0.09],
  [0.02, 0.33, 0.12],
  [0.21, 0.25, 0.085],
  [-0.08, 0.21, 0.12],
  [0.06, 0.18, 0.13],
  [-0.23, 0.13, 0.11],
  [0.27, 0.1, 0.1],
  [0.01, 0.07, 0.17],
  [-0.36, 0.03, 0.11],
  [0.4, -0.01, 0.09],
  [0.12, -0.02, 0.17],
  [-0.24, 0.24, 0.07],
  [0.34, 0.06, 0.07],
];
/** The low shoulder under the balloon, which takes the burner's light. */
const SHOULDER: Heap = [
  [-0.05, 0.07, 0.085],
  [0.1, 0.05, 0.07],
  [-0.2, 0.02, 0.08],
  [0.23, -0.01, 0.07],
  [0.02, -0.03, 0.12],
  [-0.34, -0.05, 0.07],
  [0.36, -0.06, 0.06],
];

function heapOf(
  heap: Heap,
  seed: number,
  at: number,
  foot: number,
  size: number,
  seen: Seen,
): ReadonlyArray<Ball> {
  const balls: Array<Ball> = [];
  for (const [index, [beside, up, r]] of heap.entries()) {
    const [x, y, z] = [at + beside * size, foot - up * size, 0.2 * (0.5 - up) * size];
    grow({ x, y, z, r: r * size, flat: 1.1 }, seed, index, seen, balls);
  }
  return balls;
}

/** Which way the light lies from a cell. */
type Way = readonly [x: number, y: number];

interface Shape {
  /** How much of the light each cell of its box takes, row by row, and under 0 where no cloud is seen. */
  readonly lit: Float32Array;
  /** And how much of the little that comes down from the sky. */
  readonly sky: Float32Array;
}

/** A heap of balls as a relief: how far each cell of a box stands out towards us, and under 0 where the sky is. */
function reliefOf(grid: Grid, balls: ReadonlyArray<Ball>, box: Cells): Float32Array {
  const { above, middle, unit } = grid;
  const [wide, tall] = [box.right - box.left, Math.max(0, box.bottom - box.top)];
  const relief = new Float32Array(wide * tall).fill(-1);
  for (const ball of balls) {
    const [cx, cy] = [middle + ball.x * unit - box.left, ball.y * unit + above - box.top];
    const r = ball.r * unit;
    const last = Math.min(tall, Math.ceil(cy + r));
    for (let row = Math.max(0, Math.floor(cy - r)); row < last; row += 1) {
      const room = r * r - (row + 0.5 - cy) ** 2;
      if (room <= 0) continue;
      const half = Math.sqrt(room) * ball.flat;
      const right = Math.min(wide, Math.floor(cx + half + 0.5));
      for (let column = Math.max(0, Math.ceil(cx - half - 0.5)); column < right; column += 1) {
        const across = (column + 0.5 - cx) / ball.flat;
        const stands = ball.z * unit + Math.sqrt(Math.max(0, room - across * across));
        const at = row * wide + column;
        if (stands > (relief[at] ?? 0)) relief[at] = stands;
      }
    }
  }
  return relief;
}

/** Where the light is looked for from a cell, in shares of a billow: close at first, then further on. */
const LOOKS = [0.06, 0.13, 0.22, 0.34, 0.5, 0.74, 1.08, 1.55] as const;
const UPWARDS = [0.08, 0.18, 0.34] as const;

/**
 * The light on a heap of balls. By night it comes from behind and over the heap,
 * so a cell takes as much as there is open air near it that way, and as much as
 * the relief falls away there. By day it comes from over it, and the folds are dark.
 */
function modelled(
  grid: Grid,
  balls: ReadonlyArray<Ball>,
  bank: Bank,
  box: Cells,
  way: (column: number) => Way,
  covered?: Uint8Array,
): Shape {
  const { above, columns, day, unit } = grid;
  const [wide, tall] = [box.right - box.left, Math.max(0, box.bottom - box.top)];
  const relief = reliefOf(grid, balls, box);
  const ground = wholeAt(bank, 0) * unit + above - box.top;
  const size = bank.puff * unit;
  const lit = new Float32Array(wide * tall).fill(-1);
  const sky = new Float32Array(wide * tall);
  for (let column = 0; column < wide; column += 1) {
    let top = 0;
    while (top < tall && top <= ground && (relief[top * wide + column] ?? -1) < 0) top += 1;
    // Under its billows a bank is whole.
    for (let at = top * wide + column; at < relief.length; at += wide)
      relief[at] = Math.max(0, relief[at] ?? 0);
  }
  for (let column = 0; column < wide; column += 1) {
    const [dx, dy] = way(column + box.left);
    let top = 0;
    while (top < tall && (relief[top * wide + column] ?? -1) < 0) top += 1;
    for (let row = Math.max(top, -box.top); row < tall; row += 1) {
      if (covered?.[(row + box.top) * columns + column + box.left] === 1) continue;
      const at = row * wide + column;
      const here = relief[at] ?? 0;
      const under = (row - top) / size;
      let faces = 0;
      for (const share of UPWARDS) {
        const far = Math.max(1, Math.round(share * size));
        const there = row < far ? -1 : (relief[at - far * wide] ?? -1);
        faces += there < 0 ? 0.33 : 0.33 * smoothstep(0.1, 1.5, (here - there) / far);
      }
      sky[at] = faces * (0.35 + 0.65 * Math.exp(-under / 0.9));
      if (day) {
        lit[at] = 0.02 + 0.74 * faces + 0.34 * Math.exp(-under / 2);
        continue;
      }
      let open = 4;
      let falls = 0;
      let before = 0;
      for (const [look, share] of LOOKS.entries()) {
        const far = Math.max(look + 1, share * size);
        const [c, r] = [Math.round(column + dx * far), Math.round(row + dy * far)];
        const there = r < 0 || c < 0 || c >= wide ? -1 : (relief[r * wide + c] ?? -1);
        if (there < 0) {
          open = (before + 0.5 * (far - before)) / size;
          break;
        }
        before = far;
        if (look < 5) falls += ((here - there) / far) * (look < 3 ? 0.23 : 0.14);
      }
      lit[at] =
        0.45 * Math.exp(-open / 0.09) +
        0.55 * Math.exp(-open / 0.42) +
        0.85 * smoothstep(0, 1.1, falls) * (0.1 + 0.9 * Math.exp(-open / 0.8));
    }
  }
  return { lit, sky };
}

/** How wide the envelope is at a height, from 0 at its crown over 1 at its widest to its mouth. */
const MOUTH = 1.38;
const envelope = (down: number): number =>
  down <= 0
    ? Math.sqrt(Math.max(0, 1 - down * down))
    : 0.2 + 0.8 * Math.cos((Math.PI / 2) * Math.min(1, down / MOUTH)) ** 1.1;
/** How many of its panels are seen at once, pale and dark by turns. */
const PANELS = 6;
/** Two minutes for it to hang a little higher and lower, drift aside and turn, in steps of half a second. */
const HANGS = 240;
/** The burner breathes, a little more and a little less, over six seconds. */
const BREATH = 12;
const breath = (pose: number): number => 0.93 + 0.07 * Math.sin((2 * Math.PI * pose) / BREATH);

/**
 * A hot-air balloon that hangs in still air. Its burner is the lamp: dark, until
 * something waits. Then the envelope glows from within and warms the cloud under it.
 */
function balloon(grid: Grid, scene: Sky, at: number, faces?: Float32Array): ReadonlyArray<Part> {
  const { above, columns, day, middle, unit, waits } = grid;
  const strip = scene.near > 1;
  const small = unit / scene.near < 24;
  // A strip behind a phone's tabs is too low for it.
  if (strip && small) return [];
  // Any smaller it is a dot on a stalk.
  const least = small ? 4 : 6;
  const r = Math.max(least, Math.min(scene.balloon.size, grid.aside - Math.abs(at)) * unit);
  const ropes = Math.round(MOUTH * r);
  const wide = Math.max(3, Math.round(0.38 * r));
  const rim = ropes + Math.max(2, Math.round(0.4 * r));
  const sole = rim + Math.max(2, Math.round(0.3 * r));
  // An odd basket has a column in its middle, and so has all that is over it.
  const half = (wide % 2) / 2;
  const x = middle + at * unit;
  // A strip has no more sky over it, so there it hangs clear of the edge.
  const roof = strip ? 1.3 * r + 2 : 0;
  const y = above + Math.max(roof, scene.balloon.y * unit - sole);
  const place = (pose: number): readonly [column: number, row: number] => {
    const turn = (2 * Math.PI * pose) / HANGS;
    return [
      Math.round(x + 0.2 * r * Math.sin(turn)),
      Math.round(y - 0.24 * r * Math.sin(2 * turn)),
    ];
  };
  // Its light reaches as far as there is sky over it.
  const halo = waits ? Math.min(3 * r, y + 0.3 * r) : 0;
  const reach = Math.max(r, halo) + 1;

  const parts: Array<Part> = [
    {
      pose: (beat) => Math.floor(beat / 4) % HANGS,
      cells: (pose) => {
        const [cx, cy] = place(pose);
        const up = Math.max(r, halo - 0.5 * r) + 1;
        const down = Math.max(sole, halo + 0.5 * r) + 1;
        return cellsAround(grid, cx - reach, cy - up, cx + reach, cy + down);
      },
      draw: (pose, within, field) => {
        const [cx, cy] = place(pose);
        const fire = breath(pose);
        // In whole shades: a thing so small is lost in a dither.
        const put = (column: number, row: number, shade: number, ember: number) => {
          if (cx + column < within.left || cx + column >= within.right) return;
          if (cy + row < within.top || cy + row >= within.bottom) return;
          const cell = (cy + row) * columns + cx + column;
          lay(field, cell, Math.round(shade * (day ? 1 : scene.gain)) / 7, 1);
          if (waits) field.ember[cell] = ember;
        };
        for (let row = within.top; waits && row < within.bottom; row += 1) {
          for (let column = within.left; column < within.right; column += 1) {
            const from = Math.hypot(column + 0.5 - cx - half, row + 0.5 - cy - 0.5 * r);
            const ember = 0.5 * fire * Math.exp(-from / (1.1 * r));
            field.ember[row * columns + column] = ember * smoothstep(halo, halo * 0.4, from);
          }
        }
        for (let row = Math.floor(-r); row < ropes; row += 1) {
          const down = (row + 0.5) / r;
          const broad = envelope(down) * r;
          const right = Math.round(half + broad);
          for (let column = Math.round(half - broad); column < right; column += 1) {
            const u = Math.max(-1, Math.min(1, (column + 0.5 - half) / broad));
            const turn = Math.asin(u) / Math.PI + 1.5 + pose / HANGS;
            const pale = Math.floor(turn * PANELS + 0.35) % 2 === 0;
            // Lit from under, it is brightest at its mouth.
            const near = fire * Math.exp(-Math.hypot(u * envelope(down), down - 1.3) / 0.9);
            put(column, row, panelShade(day, pale, u, down), panelEmber(day, pale, near));
          }
        }
        const [left, right] = [-Math.floor(wide / 2), Math.ceil(wide / 2) - 1];
        for (let row = ropes; row < sole; row += 1)
          for (let column = left; column <= right; column += 1) {
            if (row === rim) put(column, row, day ? 1 : 4, 0.8);
            else if (row > rim || column === left || column === right)
              put(column, row, day ? 0 : 2, day ? 0 : 0.4);
          }
        // The flame stands now a cell higher, now a cell lower.
        const tip = Math.round(1.16 * r) - (pose % 3 === 1 ? 1 : 0);
        const thick = half === 0 || wide > 4 ? 1 : 0;
        for (let row = tip; waits && row < rim - 1; row += 1)
          for (let column = -thick; column < thick + 2 * half; column += 1) put(column, row, 7, 1);
      },
    },
  ];
  if (faces !== undefined) parts.push(warmth(grid, faces, x, y + 1.4 * r));
  return parts;
}

/** The burner's light on the near cloud, where that faces up to it. */
function warmth(grid: Grid, faces: Float32Array, x: number, y: number): Part {
  const { columns, day, unit } = grid;
  const reach = 0.4 * unit;
  const box = cellsAround(grid, x - reach, y, x + reach, y + reach);
  return {
    // Two beats after the flame, so the two are not drawn in one.
    pose: (beat) => Math.floor((beat + 2) / 4) % BREATH,
    cells: () => box,
    draw: (pose, within, field) => {
      const fire = 1.35 * breath(pose);
      for (let row = within.top; row < within.bottom; row += 1) {
        for (let column = within.left; column < within.right; column += 1) {
          const cell = row * columns + column;
          const face = faces[cell] ?? 0;
          if (face === 0) continue;
          const from = Math.hypot(column + 0.5 - x, row + 0.5 - y);
          const fades = Math.exp(-from / (0.14 * unit)) * smoothstep(reach, 0.6 * reach, from);
          const [own, warm] = [field.light[cell] ?? 0, fire * face * fades];
          // Where the dawn is the stronger one, its colour stays.
          const share = day ? 1 : smoothstep(0.3, 0.8, warm / (own + 0.05));
          const ember = Math.min(0.8, (warm + (day ? 0 : 0.6 * own)) * share);
          if (ember > (field.ember[cell] ?? 0)) field.ember[cell] = ember;
        }
      }
    },
  };
}

/** The shade of a panel while the burner is dark: the dawn comes from the left and from under it. */
function panelShade(day: boolean, pale: boolean, u: number, down: number): number {
  if (day) {
    const away = smoothstep(-0.3, 1, u * 0.8 + down * 0.35);
    return pale ? 4 - 1.4 * away : 2 - 2 * away;
  }
  const lit = smoothstep(0.5, -1, u * 0.85 - down * 0.3);
  return pale ? 2.6 + 3.6 * lit : 2 + 2 * lit;
}

/** And how strongly it glows, in whole shades of the lamp's own light: most `near` the flame. */
function panelEmber(day: boolean, pale: boolean, near: number): number {
  const glow = day ? (pale ? 1.6 : 3) + 2 * near : (pale ? 2.1 : 1.4) + 3 * near;
  return Math.min(4, Math.round(glow)) / 5;
}

const BALLOON = { x: 0.72, y: 0.23, size: 0.09 };

export const CLOUDS = {
  low: { seed: 4, near: 1.8, horizon: 0.36, tower: 0, balloon: BALLOON, stars: 0, gain: 0.76 },
  risen: {
    seed: 3,
    near: 1,
    horizon: 0.5,
    tower: 0.74,
    balloon: { x: 0.86, y: 0.4, size: 0.085 },
    beside: { card: 0.8, edge: 0.062 },
    stars: 0.002,
    gain: 1,
  },
  whole: { seed: 3, near: 1, horizon: 0.36, tower: 1, balloon: BALLOON, stars: 0.0024, gain: 1 },
} satisfies Record<string, Sky>;

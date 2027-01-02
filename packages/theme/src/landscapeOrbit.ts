import {
  asideOf,
  cellsAround,
  clamp01,
  lay,
  mix,
  noise2,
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
import { hashUnit } from "./noise";

/** Violet, and a breath of magenta where the light is strong. */
export const ORBIT_COLORS: Colors = {
  dark: [
    [0, "#110b1c"],
    [0.143, "#2e1f52"],
    [0.286, "#5c3c98"],
    [0.429, "#8f5cc8"],
    [0.571, "#bf7fdd"],
    [0.714, "#e4a6e8"],
    [0.857, "#f9cff2"],
    [1, "#fff5fd"],
  ],
  light: [
    [0, "#5f4689"],
    [0.143, "#8468ab"],
    [0.286, "#a98ac6"],
    [0.429, "#c9addb"],
    [0.571, "#e2cce9"],
    [0.714, "#f0e1f2"],
    [1, "#fdf9ff"],
  ],
};

/** Where a thing hangs: its share of the room beside the middle, its height and its size. */
interface Place {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

export interface Space {
  readonly seed: number;
  /** How many times nearer we are than in a large picture: in a strip a far planet would be a dot. */
  readonly near: number;
  /** Where the limb of the great planet under us stands highest. */
  readonly horizon: number;
  /** In a strip: how far the limb falls to the sides at any width, so that it shows beside the message box. */
  readonly fall?: number;
  /** The planet with a ring, and the moon. */
  readonly ringed: Place;
  readonly moon: Place;
  /**
   * Where the two hang in a wide picture with open sky over it: up there, clear of
   * what stands before the picture. A height is a share of that sky, from its top.
   */
  readonly aloft?: { readonly ringed: Place; readonly moon: Place };
  /** The station, whose `y` is how far it rides over the limb. A strip has none. */
  readonly station?: Place;
  /** A card stands before the picture, so the station rides beside it. */
  readonly beside?: Beside;
  /** How many of the sky's cells hold a star, where they stand closest. */
  readonly stars: number;
  /** How much of the night's light is there: a strip at rest is darker. */
  readonly gain: number;
}

/** The sun is about to come up this far to the left of the middle. */
const DAWN = -0.34;

/** Over the night side of a planet, just before the sun comes up behind it. */
export function orbit(frame: Grid, scene: Space): Scene {
  const { gain, horizon, near, seed } = scene;
  const grid: Grid = { ...frame, unit: frame.unit * near, aside: frame.aside / near };
  const { above, columns, day, middle, unit } = grid;
  const limb = limbOf(grid, horizon, scene.fall);
  const x = places(grid, 0.5 / unit);

  // The lowest strips, in coarse dots on a phone, have room for the limb alone.
  const bare = near > 1 && frame.unit < 24;
  // The words of an upright picture go from side to side up there.
  const aloft = grid.aside < 0.7 ? undefined : scene.aloft;
  const ringed = aloft ? aloftAt(grid, aloft.ringed, 6) : hung(grid, scene.ringed, 6);
  const moon = aloft ? aloftAt(grid, aloft.moon, 3.4) : hung(grid, scene.moon, 3.4);
  const station =
    scene.station === undefined ? undefined : riding(grid, scene.station, limb, scene.beside);
  const bodies = bare ? [] : station === undefined ? [ringed, moon] : [ringed, moon, station];

  const toned = (light: number) => clamp01(day ? light : light * gain);
  const air = airOf(grid, limb, station);
  const night = day
    ? undefined
    : stars(
        grid,
        {
          seed: seed + 700,
          share: scene.stars,
          bright: 0.75,
          sky: (column, row) => {
            const [across, v] = [x[column] ?? 0, (row + 0.5) / unit];
            if (limb.at(across, v).over < 0.07) return false;
            for (const body of bodies)
              if (Math.hypot(column - body.x, row + above - body.y) < body.clear) return false;
            // They stand closest in a band that crosses the sky.
            const band = Math.exp(-(((v + 0.5 - 0.3 * across) / 0.2) ** 2));
            return (
              hashUnit(seed + 720, Math.round(column - middle) * 613 + row) < 0.28 + 0.72 * band
            );
          },
        },
        Math.ceil((horizon + limb.round) * unit),
      );

  const parts = [...turning(grid, limb, seed, toned), ...(night?.parts ?? [])];
  parts.push(passing(grid, limb, 1, 400, 40), passing(grid, limb, -1, 560, 300));
  if (station !== undefined) parts.push(...craft(grid, station, limb));

  return {
    row: (row, out) => {
      for (let column = 0; column < columns; column += 1) {
        const { along, over } = limb.at(x[column] ?? 0, (row + 0.5) / unit);
        // The ground is drawn strip by strip, since it turns.
        out[column] = over > 0 ? toned(air(along, over)) : 0;
      }
    },
    stand: (field) => {
      night?.stand(field);
      if (bare) return;
      /** Which way the sun lies from a body: under it, towards the dawn, and a little before it. */
      const sunFrom = (body: Body): Vector => {
        const across = middle + DAWN * unit - body.x;
        const down = (horizon + 0.1) * unit + above - body.y;
        const far = Math.hypot(across, down) / 0.66;
        return [across / far, down / far, 0.75];
      };
      hang(field, ringed, 2.3, ringedLight(day, sunFrom(ringed), ringed.r));
      hang(field, moon, 1, moonLight(day, sunFrom(moon)));
    },
    parts,
  };
}

/** The edge of the planet under us, a part of a great circle. */
interface Limb {
  readonly round: number;
  /** How far along it the dawn reaches. */
  readonly reach: number;
  /** How far a place is over it, how far along it from the dawn, and how far off over the ground. */
  readonly at: (
    x: number,
    v: number,
  ) => { readonly over: number; readonly along: number; readonly off: number };
  /** Its height at a place beside the middle. */
  readonly height: (x: number) => number;
  /** The place so far along it from the dawn. */
  readonly place: (along: number) => readonly [x: number, v: number];
}

/**
 * A wide picture has a larger one, so it always curves as much. It falls off a
 * little more to the right, and in a strip to the left, where the planet needs
 * the room.
 */
function limbOf({ aside }: Grid, horizon: number, fall: number | undefined): Limb {
  const least = 0.9 + 1.05 * aside;
  const round = fall === undefined ? least : Math.max(least, aside ** 2 / (2 * fall));
  const centre = (fall === undefined ? -0.06 : 0.12) * aside;
  const low = horizon + round;
  const dawn = Math.atan2(DAWN - centre, round);
  return {
    round,
    reach: fall === undefined ? 0.55 : 0.9 * aside,
    at: (x, v) => {
      const from = Math.hypot(x - centre, low - v);
      return {
        over: from - round,
        along: round * (Math.atan2(x - centre, low - v) - dawn),
        // The ground turns away from us there, so a little height is a long way.
        off: from < round ? round * Math.acos(from / round) : 0,
      };
    },
    height: (x) => low - Math.sqrt(Math.max(0, round ** 2 - (x - centre) ** 2)),
    place: (along) => {
      const turn = along / round + dawn;
      return [centre + round * Math.sin(turn), low - round * Math.cos(turn)];
    },
  };
}

/** The light of the sky: the line of air along the limb, strongest where the sun is about to come up. */
function airOf({ above, day, middle, unit }: Grid, limb: Limb, body: Body | undefined) {
  const thin = Math.max(0.0065, 0.8 / unit);
  if (!day)
    return (along: number, over: number): number => {
      const line = 0.42 + 0.58 * Math.exp(-((along / limb.reach) ** 2));
      // A second, fainter line lies over the first.
      const second = 0.2 * Math.exp(-(((over - 0.045) / thin) ** 2));
      const glow =
        (0.12 + 0.34 * Math.exp(-((along / (limb.reach + 0.05)) ** 2))) * Math.exp(-over / 0.05);
      const dawn = 0.8 * Math.exp(-Math.hypot(along / 3.2, over) / 0.06);
      return 0.02 + Math.max(line * Math.exp(-((over / thin) ** 1.3)), second) + glow + dawn;
    };
  const way = body && limb.at((body.x - middle) / unit, (body.y - above) / unit);
  const clear = body === undefined ? 0 : (body.r + 3) / unit;
  // By day it is a chart: no stars, and the way of what rides over the limb dotted on it.
  return (along: number, over: number): number => {
    // The line of air is the page itself, between the globe and the haze.
    if (over < 1.3 * thin) return 1;
    if (way !== undefined && Math.abs(over - way.over) * unit < 0.55) {
      const from = Math.abs(along - way.along);
      if (from >= clear && Math.floor((along * unit) / 2) % 3 === 0)
        return mix(0.43, 0.6, smoothstep(0.2, 1.8, from));
    }
    return 0.76 - 0.2 * Math.exp(-over / 0.04) - 0.07 * Math.exp(-over / 0.24);
  };
}

/** How wide a strip of the ground is that turns on its own, in cells. */
const STRIP = 12;

/**
 * The ground under us and the cloud over it. It turns a cell in some seconds,
 * strip by strip in no order one could see, so no beat has much to draw.
 */
function turning(
  grid: Grid,
  limb: Limb,
  seed: number,
  toned: (light: number) => number,
): Array<Part> {
  const { above, columns, day, middle, rows, unit } = grid;
  const slow = Math.max(4, Math.round(4000 / unit));
  const ground = (along: number, off: number, turned: number): number => {
    const at = along - turned;
    const here = winds(seed, at, off);
    const cloud = smoothstep(0.46, 0.72, here);
    if (day) {
      const sea = 0.3 + 0.2 * smoothstep(0, 1.7, off) + 0.16 * Math.exp(-((along / 0.6) ** 2));
      return mix(sea, 0.95, 0.85 * cloud);
    }
    const dawn = Math.exp(-off / 0.5) * Math.exp(-((along / 0.66) ** 2));
    // Near the dawn the cloud is lit on the side it turns to the sun.
    const towards = (0.05 * along) / (Math.abs(along) + 0.15);
    const lit = dawn > 0.02 ? Math.max(0, here - winds(seed, at - towards, off - 0.05)) : 0;
    return 0.05 + 0.15 * cloud + dawn * (0.16 + 0.55 * cloud + 3.5 * lit);
  };
  return Array.from({ length: Math.ceil(columns / STRIP) }, (_, strip): Part => {
    const turn = Math.floor(hashUnit(seed + 5, strip) * slow);
    const left = strip * STRIP;
    const ends = [left, left + STRIP].map((column) => limb.height((column - middle) / unit));
    const top = Math.min(...ends) * unit + above - 1;
    const box = cellsAround(grid, left, top, left + STRIP - 1, rows - 1);
    return {
      pose: (beat) => Math.floor((beat + turn) / slow),
      cells: () => box,
      draw: (shift, within, field) => {
        for (let row = within.top; row < within.bottom; row += 1) {
          for (let column = within.left; column < within.right; column += 1) {
            const { along, off, over } = limb.at(
              (column + 0.5 - middle) / unit,
              (row + 0.5 - above) / unit,
            );
            if (over <= 0)
              field.light[row * columns + column] = toned(ground(along, off, shift / unit));
          }
        }
      },
    };
  });
}

/** Long streaks of cloud, bent by the winds. */
function winds(seed: number, along: number, off: number): number {
  const bend = noise2(seed, along * 1.3, off * 1.5) - 0.5;
  const turn = noise2(seed + 1, along * 1.1 + 7, off * 1.7 + 3) - 0.5;
  const x = along * 2.4 + 2.6 * bend + 0.7 * off;
  const y = off * 4.6 + 2.6 * turn - 0.6 * along;
  return (
    0.55 * noise2(seed + 2, x, y) +
    0.3 * noise2(seed + 3, x * 2.1 + 4, y * 2.2) +
    0.15 * noise2(seed + 4, x * 4.3, y * 4.6)
  );
}

const NOWHERE: Cells = { left: 0, top: 0, right: 0, bottom: 0 };
/** How far a glint reaches, in cells. */
const GLINT = 9;

/**
 * A glint that sets out from the dawn, runs along the limb and is gone. The first
 * waits `after` beats, so a picture that stands still has none, and then there is
 * one every `turn` beats, or fewer where a large picture makes its way longer.
 */
function passing(grid: Grid, limb: Limb, side: number, turn: number, after: number): Part {
  const { above, columns, day, middle, unit } = grid;
  const run = Math.ceil(1.7 * unit);
  const apart = Math.max(turn, run + after);
  return {
    away: -1,
    pose: (beat) => {
      const at = beat < after ? run : (beat - after) % apart;
      return at < run ? at : -1;
    },
    cells: (pose) => {
      if (pose < 0) return NOWHERE;
      const [x, v] = limb.place((side * pose) / unit);
      const [column, row] = [middle + x * unit, v * unit + above];
      return cellsAround(grid, column - GLINT, row - GLINT, column + GLINT, row + GLINT);
    },
    draw: (pose, within, field) => {
      const fades = 1 - smoothstep(0.55, 1, pose / run);
      for (let row = within.top; row < within.bottom; row += 1) {
        for (let column = within.left; column < within.right; column += 1) {
          const { along, over } = limb.at(
            (column + 0.5 - middle) / unit,
            (row + 0.5 - above) / unit,
          );
          const from = ((along * unit - side * pose) / 3) ** 2 + (over * unit - 0.3) ** 2;
          // By night the air around it shines a little too.
          const glow = day || over < 0 ? 0 : 0.42 * Math.exp(-from / 5);
          const share = fades * Math.max(Math.exp(-from / 0.9), glow);
          const cell = row * columns + column;
          // By day the line is the page itself, so what passes there is darker.
          if (share > 0.05) field.light[cell] = mix(field.light[cell] ?? 0, day ? 0.2 : 1, share);
        }
      }
    },
  };
}

/** A body in the sky: the cell its middle is at, and its size in cells. */
interface Body {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  /** How far around it no star stands. */
  readonly clear: number;
}

/** A body at its place, whole inside the picture, and never smaller than can be made out. */
function hung(grid: Grid, { size, x, y }: Place, least: number): Body {
  const { above, aside, middle, unit } = grid;
  const at = asideOf(grid, x);
  const r = Math.max(least, Math.min(size, (aside - Math.abs(at)) / 2.2) * unit);
  return { x: middle + at * unit, y: y * unit + above, r, clear: 2.6 * r };
}

/** A body up in the open sky, with the dark around it. Where that has no room for it, it is out of the picture. */
function aloftAt(grid: Grid, place: Place, least: number): Body {
  const body = hung(grid, place, least);
  const y = Math.max(1.2 * body.r, place.y * grid.above);
  const room = grid.above - y;
  if (room < 1.2 * body.r) return { ...body, y: -2 * body.clear };
  return { ...body, y, clear: Math.min(body.clear, room) };
}

/** The station rides over the limb, wherever that is. Its cells are whole ones. */
function riding(grid: Grid, { size, x, y }: Place, limb: Limb, beside?: Beside): Body {
  const { above, middle, unit } = grid;
  const at = asideOf(grid, x, beside);
  const r = Math.max(5, Math.round(size * unit));
  return {
    x: Math.round(middle + at * unit),
    y: Math.round((limb.height(at) - y) * unit) + above,
    r,
    clear: 2.6 * r,
  };
}

/** The light of a body at a place from its middle, in shares of its size, and under 0 beside it. */
type Lit = (x: number, y: number) => number;

/** Draws a body in whole shades: a thing so small is lost in a dither. */
function hang(field: Field, { r, x, y }: Body, reach: number, lit: Lit): void {
  const box = cellsAround(field, x - reach * r, y - reach * r, x + reach * r, y + reach * r);
  for (let row = box.top; row < box.bottom; row += 1) {
    for (let column = box.left; column < box.right; column += 1) {
      let [there, light] = [0, 0];
      for (let fine = 0; fine < 9; fine += 1) {
        const across = column + ((fine % 3) + 0.5) / 3;
        const down = row + (Math.floor(fine / 3) + 0.5) / 3;
        const tone = lit((across - x) / r, (down - y) / r);
        if (tone < 0) continue;
        there += 1;
        light += tone;
      }
      // A cell half in it is a part of it.
      if (there > 3)
        lay(field, row * field.columns + column, Math.round((7 * light) / there) / 7, 1);
    }
  }
}

/** To the right, down, and towards us. */
type Vector = readonly [x: number, y: number, z: number];
const dot = (one: Vector, other: Vector): number =>
  one[0] * other[0] + one[1] * other[1] + one[2] * other[2];

/** The ring in shares of its planet: where it begins, where it has a gap and where it ends. */
const RING = { inner: 1.46, gap: 1.86, outer: 2.22 } as const;
/** How far it leans in the picture, and how far open we see it. */
const LEAN = -0.32;
const OPEN = 0.27;
const TIP = Math.sqrt(1 - OPEN ** 2);
const POLE: Vector = [Math.sin(LEAN) * TIP, -Math.cos(LEAN) * TIP, OPEN];

/** A planet with a ring, which passes before it and behind it and lies in its shadow. */
function ringedLight(day: boolean, sun: Vector, r: number): Lit {
  // Between the two is a dark line of at least a cell.
  const shade = RING.inner - Math.max(0.24, 1.05 / (OPEN * r));
  return (x, y) => {
    const from = x * x + y * y;
    // Where the ring's plane lies at this place: before the planet's middle, or behind it.
    const z = -(POLE[0] * x + POLE[1] * y) / POLE[2];
    const out = Math.sqrt(from + z * z);
    if (out > RING.inner && out < RING.outer && (z > 0 || from > 1)) {
      const sunward = dot([x, y, z], sun);
      if (sunward < 0 && out ** 2 - sunward ** 2 < 1) return day ? 0.143 : 0.286;
      if (r > 8 && Math.abs(out - RING.gap) < 0.07) return day ? 0.571 : 0.143;
      if (out < RING.gap) return day ? 0.286 : 0.714;
      return 0.429;
    }
    if (from > 1) return -1;
    if (z > 0 && out > shade && out < RING.inner) return day ? 0.1 : 0.2;
    const face: Vector = [x, y, Math.sqrt(1 - from)];
    const lit = smoothstep(-0.35, 0.95, dot(face, sun));
    const band = 0.5 + 0.5 * Math.sin(dot(face, POLE) * 9 + 0.6);
    return day ? 0.12 + 0.34 * lit - 0.1 * band : 0.3 + lit * (0.64 - 0.18 * band);
  };
}

/** The dark plains of the moon. */
const PLAINS = [
  [-0.3, -0.34, 0.33],
  [0.16, -0.1, 0.3],
  [-0.42, 0.22, 0.2],
  [0.45, -0.5, 0.18],
  [0.2, 0.5, 0.16],
] as const;

function moonLight(day: boolean, sun: Vector): Lit {
  return (x, y) => {
    const from = x * x + y * y;
    if (from > 1) return -1;
    const lit = smoothstep(-0.3, 0.8, dot([x, y, Math.sqrt(1 - from)], sun));
    const plain = PLAINS.some(([across, down, r]) => Math.hypot(x - across, y - down) < r);
    if (day) return 0.13 + 0.34 * lit - (plain ? 0.1 : 0);
    return 0.27 + lit * (plain ? 0.3 : 0.6);
  };
}

/** The lamp swells and sinks, a little, over four seconds. */
const PULSE = 16;
const pulse = (pose: number): number => 0.8 + 0.2 * Math.cos((2 * Math.PI * pose) / PULSE);

/**
 * A small station. The lamp under it is dark until something waits: then it is
 * lit inside as well, and its light lies on the air under it.
 */
function craft(grid: Grid, { r, x, y }: Body, limb: Limb): ReadonlyArray<Part> {
  const { columns, day, waits } = grid;
  const large = r > 7;
  const hull = large ? Math.round(0.32 * r) : r > 5 ? 3 : 2;
  const [left, right] = [-Math.floor(hull / 2), Math.ceil(hull / 2) - 1];
  // A small one is short, or it would be a cross.
  const top = -Math.round((large ? 0.5 : 0.36) * r);
  const foot = Math.round((large ? 0.3 : 0.25) * r);
  const cells: Array<readonly [across: number, down: number, shade: number, ember: number]> = [];
  const put = (across: number, down: number, night: number, light: number, ember: number) =>
    cells.push([across, down, day ? light : night, ember]);

  /** A pair of wings that take the sun, each on an arm. They lean as the limb does there. */
  const wings = (at: number, long: number, high: number) => {
    const arm = large ? 2 : 1;
    for (const side of [-1, 1]) {
      const root = side < 0 ? left : right;
      // No two of them are quite as long.
      const last = long - Math.abs(root) - (side < 0 ? 0 : 1);
      for (let out = 1; out <= last; out += 1) {
        const across = root + side * out;
        const down = at + Math.round(0.22 * across);
        if (out <= arm) {
          put(across, down, 2, 3, day ? 0.2 : 0.4);
          continue;
        }
        const seam = large && long === r && out === arm + Math.ceil((last - arm) / 2);
        for (let row = 0; row < high; row += 1) {
          const low = row === high - 1;
          const ember = !day && low && out < 0.7 * last ? 0.4 : 0;
          const night = seam ? 2 : low ? 4 : 3;
          const light = seam ? 3 : low ? 1 : 2;
          put(across, down + row - Math.floor(high / 2), night, light, ember);
        }
      }
    }
  };
  if (large) wings(top + 2, Math.round(0.62 * r), 2);
  wings(0, r, Math.max(2, Math.round(0.3 * r)));
  for (let down = top; down <= foot; down += 1) {
    for (let across = left; across <= right; across += 1) {
      const edge = across === left || across === right;
      if (hull > 2 && edge && (down === top || down === foot)) continue;
      const ember = down > 0 ? 0.8 : down > top + 1 ? 0.6 : 0.4;
      put(across, down, across === left ? 6 : edge ? 3 : 5, across === left ? 2 : 0, ember);
    }
  }
  if (large) put(0, top - 1, 4, 2, 0);
  if (large) put(0, foot + 1, 3, 1, 0.8);
  const lamp = foot + (large ? 2 : 1);
  if (!waits) put(0, lamp, 5, 0, 0);
  for (let down = lamp; waits && down < lamp + (large ? 2 : 1); down += 1)
    for (let across = left; across <= right; across += 1) put(across, down, 7, 7, 1);

  const halo = waits ? 1.7 * r : 0;
  const box = cellsAround(grid, x - r - halo, y - r - halo, x + r + halo, y + r + halo);
  const own: Part = {
    pose: (beat) => (waits ? Math.floor(beat / 2) % PULSE : 0),
    cells: () => box,
    draw: (pose, within, field) => {
      for (let row = within.top; waits && row < within.bottom; row += 1) {
        for (let column = within.left; column < within.right; column += 1) {
          const from = Math.hypot(
            column + 0.5 * (1 - (hull % 2)) - x,
            row + (large ? 0 : 0.5) - 0.5 - y - lamp,
          );
          const light = 0.62 * pulse(pose) * Math.exp(-from / (0.42 * r));
          field.ember[row * columns + column] = light * smoothstep(halo, 0.3 * halo, from);
        }
      }
      for (const [across, down, shade, ember] of cells) {
        const [column, row] = [x + across, y + down];
        if (column < within.left || column >= within.right) continue;
        if (row < within.top || row >= within.bottom) continue;
        const cell = row * columns + column;
        lay(field, cell, shade / 7, 1);
        if (waits) field.ember[cell] = ember;
      }
    },
  };
  return waits ? [own, lampOnAir(grid, x, limb)] : [own];
}

/** The lamp's light on the line of air right under the station. */
function lampOnAir(grid: Grid, column: number, limb: Limb): Part {
  const { above, columns, middle, unit } = grid;
  const at = (column - middle) / unit;
  const low = limb.height(at);
  const under = limb.at(at, low).along;
  const box = cellsAround(
    grid,
    column - 0.36 * unit,
    (low - 0.24) * unit + above,
    column + 0.36 * unit,
    (low + 0.34) * unit + above,
  );
  return {
    // A beat after the lamp, so the two are not drawn in one.
    pose: (beat) => Math.floor((beat + 1) / 2) % PULSE,
    cells: () => box,
    draw: (pose, within, field) => {
      for (let row = within.top; row < within.bottom; row += 1) {
        for (let across = within.left; across < within.right; across += 1) {
          const { along, over } = limb.at(
            (across + 0.5 - middle) / unit,
            (row + 0.5 - above) / unit,
          );
          const air =
            over > 0
              ? 0.85 * Math.exp(-over / 0.016) + 0.3 * Math.exp(-over / 0.05)
              : 0.9 * Math.exp(over / 0.02);
          const ember = Math.min(
            0.8,
            pulse(pose) * air * Math.exp(-(((along - under) / 0.17) ** 2)),
          );
          const cell = row * columns + across;
          if (ember > Math.max(0.02, field.ember[cell] ?? 0)) field.ember[cell] = ember;
        }
      }
    },
  };
}

export const ORBIT = {
  low: {
    seed: 1,
    near: 2,
    horizon: 0.16,
    fall: 0.2,
    ringed: { x: -0.86, y: 0.12, size: 0.07 },
    moon: { x: 0.84, y: 0.11, size: 0.04 },
    stars: 0.007,
    gain: 0.8,
  },
  risen: {
    seed: 1,
    near: 1,
    horizon: 0.5,
    ringed: { x: -0.84, y: 0.24, size: 0.075 },
    moon: { x: 0.6, y: 0.13, size: 0.055 },
    station: { x: 0.86, y: 0.22, size: 0.085 },
    beside: { card: 0.8, edge: 0.055 },
    stars: 0.0096,
    gain: 1,
  },
  whole: {
    seed: 1,
    near: 1,
    horizon: 0.4,
    ringed: { x: -0.64, y: 0.04, size: 0.1 },
    moon: { x: 0.6, y: -0.12, size: 0.066 },
    aloft: {
      ringed: { x: 0.7, y: 0.34, size: 0.1 },
      moon: { x: -0.36, y: 0.42, size: 0.06 },
    },
    station: { x: 0.72, y: 0.22, size: 0.1 },
    stars: 0.0096,
    gain: 1,
  },
} satisfies Record<string, Space>;

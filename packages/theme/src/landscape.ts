import type { AppBackgroundLandscape } from "@octant/contracts/theme";
import { noise1 } from "./noise";
import { CLOUDS, clouds } from "./landscapeClouds";
import { COAST, lighthouse } from "./landscapeCoast";
import {
  clamp01,
  everywhere,
  isEmpty,
  overlap,
  smoothstep,
  type Cells,
  type Field,
  type Grid,
  type Scene,
} from "./landscapeField";
import { inksOf } from "./landscapeInk";
import { AURORA, aurora, DUNES, dunes, FJORD, mountains, RIDGES } from "./landscapeLand";
import { ORBIT, orbit } from "./landscapeOrbit";
import { PINES, pines } from "./landscapePines";
import { SIGNAL, signal } from "./landscapeSignal";
import { SKYLINE, skyline } from "./landscapeSkyline";
import { SNOWFALL, snowfall } from "./landscapeSnowfall";
import { UNDERSEA, undersea } from "./landscapeUndersea";

/**
 * The landscapes behind the message box. Each is worked out in code from a fixed
 * seed, so it is the same picture every time and none ships an image. A landscape
 * answers one question for each cell of a grid: how much light falls there, in
 * [0, 1]. The print below turns light into the landscape's own colours, in dots.
 *
 * How a landscape is composed:
 * - `low`: a band along the stage's foot, with the light still under the horizon.
 * - `risen`: a tall picture with the light up, where something waits for the
 *   person.
 * - `whole`: the picture fills its frame from edge to edge, with as much more
 *   sky over it as the print asks for.
 *
 * Nothing here reads a clock. A picture is drawn at a beat, and one that is
 * only ever drawn at beat 0 is still.
 */
export type LandscapePose = "low" | "risen" | "whole";

/** Where words stand on a picture, in CSS pixels from its left and top edge. */
export interface QuietPlace {
  readonly x: number;
  readonly y: number;
  /** Half its width and half its height. */
  readonly across: number;
  readonly down: number;
  /** The words lie over what stands there as well, so a tree and a moon step back with the sky. */
  readonly through?: boolean;
}

export interface LandscapePrint {
  readonly kind: AppBackgroundLandscape;
  readonly pose: LandscapePose;
  readonly dark: boolean;
  /** The page it is points of light on, as `#rrggbb`: Octant's own, if not said. */
  readonly page?: string;
  /** In greys, for a window that shows no colour. */
  readonly grey: boolean;
  /**
   * The picture's size in CSS pixels, and the height it is composed for. A
   * print taller than its composition goes on at the foot; a wider one goes on
   * at both sides, with the light in its middle.
   */
  readonly width: number;
  readonly height: number;
  readonly composed: number;
  /** How much of the height is more sky over the composition, in CSS pixels. */
  readonly sky?: number;
  /** Where its light stands, as a share of the width: in the middle, if not said. */
  readonly light?: number;
  /** How much of the picture shows to the right of its light, in CSS pixels: all of it, if not said. */
  readonly aside?: number;
  /** Something waits for the person, so a lamp in the picture is lit. The light up says so too. */
  readonly waits?: boolean;
  /** Where the picture keeps quiet, so what is written there is read. */
  readonly quiet?: QuietPlace | ReadonlyArray<QuietPlace>;
  /** The size of one dot in CSS pixels, and how many shades there are. */
  readonly cell: number;
  readonly levels: number;
}

/** A printed landscape: one colour for each cell, row by row. */
export interface PrintedLandscape {
  readonly columns: number;
  readonly rows: number;
  readonly rgba: Uint8ClampedArray<ArrayBuffer>;
}

/** A printed landscape that can be drawn at another beat. */
export interface LivingLandscape extends PrintedLandscape {
  /** Draws what has moved since the last beat into `rgba`, and says which cells those are. */
  readonly step: (beat: number) => ReadonlyArray<Cells>;
  /** Takes away what only comes and goes, for a picture that comes to rest: a glint that stays is a scratch. */
  readonly rest: () => ReadonlyArray<Cells>;
}

function sceneOf(print: LandscapePrint, grid: Grid): Scene {
  const at = print.pose === "low" ? "low" : "risen";
  switch (print.kind) {
    case "lighthouse":
      return lighthouse(grid, COAST[print.pose]);
    case "undersea":
      return undersea(grid, UNDERSEA[print.pose]);
    case "pines":
      return pines(grid, PINES[print.pose]);
    case "clouds":
      return clouds(grid, CLOUDS[print.pose]);
    case "orbit":
      return orbit(grid, ORBIT[print.pose]);
    case "skyline":
      return skyline(grid, SKYLINE[print.pose]);
    case "snowfall":
      return snowfall(grid, SNOWFALL[print.pose]);
    case "signal":
      return signal(grid, SIGNAL[print.pose]);
    case "dunes":
      return dunes(grid, DUNES[at]);
    case "aurora":
      return aurora(grid, AURORA[at]);
    case "fjord":
      return mountains(grid, FJORD[at]);
    case "ridges":
      return mountains(grid, RIDGES[at]);
  }
}

/** The 8×8 ordered thresholds, in (0, 1). */
const THRESHOLDS = Float32Array.from(
  [
    0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60,
    28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47,
    7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
  ],
  (value) => (value + 0.5) / 64,
);

export function threshold(column: number, row: number): number {
  return THRESHOLDS[((row & 7) << 3) | (column & 7)] ?? 0;
}

/**
 * How much of a picture is there, cell by cell: whole at its foot, and thinned
 * out towards an uneven upper edge, so what lies behind it shows through and
 * the picture needs no colour of its own to end in.
 */
function presence(
  pose: "low" | "risen",
  cell: number,
  height: number,
): (column: number, row: number) => number {
  const low = pose === "low";
  const uneven = new Map<number, number>();
  const wander = (column: number) => {
    const known = uneven.get(column);
    if (known !== undefined) return known;
    const at = (column * cell) / 3;
    const made = low
      ? (noise1(3, at * 0.02) - 0.5) * 0.3 + (noise1(7, at * 0.09) - 0.5) * 0.1
      : (noise1(13, at * 0.03) - 0.5) * 0.11 + (noise1(17, at * 0.13) - 0.5) * 0.04;
    uneven.set(column, made);
    return made;
  };
  return low
    ? (column, row) => {
        const down = (row * cell) / height;
        return smoothstep(0.06, 0.82, down + wander(column)) ** 1.1 * smoothstep(0.1, 0.34, down);
      }
    : (column, row) => smoothstep(0.03, 0.27, (row * cell) / height + wander(column));
}

/**
 * How light a quiet place may be by night and how dark by day, and how much of
 * what goes past that it keeps. The open sky stays as it is, so the place has no
 * shape of its own to see; a star, a ray and a bright cloud step back there.
 * Signal's day inks are dyed deeper than the others', so by day it steps back further.
 * What words lie over steps back a little less, and can still be told for what it is.
 */
const QUIET = {
  night: 0.11,
  day: 0.64,
  dyed: 0.82,
  share: 0.12,
  ember: 0.5,
  things: 0.85,
} as const;

/** How quiet each cell is, from 0 to 1: its sky, and what stands in it. */
interface Quietness {
  readonly sky: Float32Array;
  readonly things: Float32Array;
}

/**
 * The place has no edge: it is a rounded shape that comes in softly over the third
 * of its size around it. Things in it step back over a longer way, so a tall tree
 * goes into a mist and is not cut off.
 */
function quietness(print: LandscapePrint, columns: number, rows: number): Quietness | undefined {
  const { cell, quiet } = print;
  if (quiet === undefined) return undefined;
  const sky = new Float32Array(columns * rows);
  const things = new Float32Array(columns * rows);
  for (const place of "across" in quiet ? [quiet] : quiet) {
    const reach = place.through === true ? 2.2 : 1.4;
    const across = Float32Array.from(
      { length: columns },
      (_, column) => Math.abs((column + 0.5) * cell - place.x) / place.across,
    ).map((share) => share ** 3);
    for (let row = 0; row < rows; row += 1) {
      const down = (Math.abs((row + 0.5) * cell - place.y) / place.down) ** 3;
      if (down > reach ** 3) continue;
      for (let column = 0; column < columns; column += 1) {
        const from = Math.cbrt(down + (across[column] ?? 0));
        const at = row * columns + column;
        if (from >= reach) continue;
        sky[at] = Math.max(sky[at] ?? 0, 1 - smoothstep(0.86, 1.4, from));
        if (place.through === true)
          things[at] = Math.max(things[at] ?? 0, 1 - smoothstep(0.86, reach, from));
      }
    }
  }
  return { sky, things };
}

/**
 * The most cells one step sets out to draw, so a step stays short whatever the
 * size of the window and of its dots. What has moved beyond it waits a beat.
 */
const CELLS_A_STEP = 30_000;

export function openLandscape(print: LandscapePrint, from = 0): LivingLandscape {
  const { cell, composed, dark, pose } = print;
  const columns = Math.max(1, Math.ceil(print.width / cell));
  const rows = Math.max(1, Math.ceil(print.height / cell));
  const unit = Math.max(1, composed / cell);
  const above = Math.round((print.sky ?? 0) / cell);
  const { light = 0.5 } = print;
  const scene = sceneOf(print, {
    columns,
    rows,
    unit,
    middle: columns * light,
    above,
    aside: (print.aside ?? print.width * (1 - light)) / cell / unit,
    day: !dark,
    waits: print.waits === true || pose === "risen",
  });
  const steps = Math.max(1, print.levels - 1);
  const { across, embers, shades } = inksOf(print.kind, dark, print.grey, print.levels, print.page);
  const quiet = quietness(print, columns, rows);
  const calm = dark ? QUIET.night : print.kind === "signal" ? QUIET.dyed : QUIET.day;
  // Which row of the shades each column is printed from: the first, for a picture of one ink.
  const inks = scene.tint?.map((share) => Math.round(share * (across - 1)) * (steps + 1));
  const there = pose === "whole" ? undefined : presence(pose, cell, composed);

  const size = columns * rows;
  const field: Field = {
    columns,
    rows,
    light: new Float32Array(size),
    ember: new Float32Array(size),
    solid: new Float32Array(size),
  };
  const line = new Float32Array(columns);
  for (let row = 0; row < rows; row += 1) {
    scene.row(row - above, line);
    field.light.set(line, row * columns);
  }
  scene.stand?.(field);
  const still = { light: field.light.slice(), solid: field.solid.slice() };
  const rgba = new Uint8ClampedArray(size * 4);
  const pixels = new Uint32Array(rgba.buffer);

  const shade = (within: Cells) => {
    for (let row = within.top; row < within.bottom; row += 1) {
      for (let column = within.left; column < within.right; column += 1) {
        const at = row * columns + column;
        const limit = THRESHOLDS[((row & 7) << 3) | (column & 7)] ?? 0;
        let light = field.light[at] ?? 0;
        let ember = field.ember[at] ?? 0;
        // What stands there, a tower or a leaf, stays what it is, unless words lie over it.
        const solid = field.solid[at] ?? 0;
        const hush =
          (quiet?.sky[at] ?? 0) * (1 - solid) + (quiet?.things[at] ?? 0) * solid * QUIET.things;
        if (hush > 0) {
          if (dark ? light > calm : light < calm)
            light += (calm - light) * (1 - QUIET.share) * hush;
          ember *= 1 - (1 - QUIET.ember) * hush;
        }
        // The edge has thresholds of its own, a few cells off the print's, so
        // the two patterns never fall on the same cells. A lamp's light thins
        // out there with the picture.
        let gone = false;
        if (there !== undefined) {
          const shown = Math.max(there(column, row), field.solid[at] ?? 0);
          gone = shown <= threshold(column + 5, row + 3);
          ember *= shown;
        }
        const lit =
          ember > 0 ? Math.min(embers.length, Math.floor(ember * embers.length + 1 - limit)) : 0;
        if (gone && lit === 0) {
          pixels[at] = 0;
          continue;
        }
        pixels[at] =
          lit > 0
            ? (embers[lit - 1] ?? 0)
            : (shades[
                (inks?.[column] ?? 0) +
                  Math.min(steps, Math.floor(clamp01(light) * steps + 1 - limit))
              ] ?? 0);
      }
    }
  };

  const shown = scene.parts.map((part) => {
    const at = part.pose(from);
    return { part, pose: at, cells: part.cells(at) };
  });
  const drawParts = (within: Cells) => {
    for (const { cells, part, pose: at } of shown) {
      const both = overlap(within, cells);
      if (!isEmpty(both)) part.draw(at, both, field);
    }
  };
  const all = everywhere(field);
  drawParts(all);
  shade(all);

  /** Draws these places again as they are now. */
  const redraw = (changed: ReadonlyArray<Cells>): ReadonlyArray<Cells> => {
    const places = joined(changed);
    for (const place of places) {
      const wide = place.right - place.left;
      for (let row = place.top; row < place.bottom; row += 1) {
        const from = row * columns + place.left;
        field.light.set(still.light.subarray(from, from + wide), from);
        field.solid.set(still.solid.subarray(from, from + wide), from);
        field.ember.fill(0, from, from + wide);
      }
      drawParts(place);
      shade(place);
    }
    return places;
  };

  let first = 0;
  return {
    columns,
    rows,
    rgba,
    rest: () => {
      const changed: Array<Cells> = [];
      for (const each of shown) {
        const { away } = each.part;
        if (away === undefined || away === each.pose) continue;
        changed.push(each.cells);
        each.pose = away;
        each.cells = each.part.cells(away);
      }
      return redraw(changed);
    },
    step: (beat) => {
      const changed: Array<Cells> = [];
      let left = CELLS_A_STEP;
      for (let turn = 0; turn < shown.length; turn += 1) {
        const index = (first + turn) % shown.length;
        const each = shown[index];
        if (each === undefined) continue;
        const next = each.part.pose(beat);
        if (next === each.pose) continue;
        const cells = each.part.cells(next);
        const work = Math.max(areaOf(each.cells), areaOf(cells));
        if (work > left && changed.length > 0) {
          // The first one held back goes first on the next beat.
          first = index;
          break;
        }
        left -= work;
        if (!isEmpty(each.cells)) changed.push(each.cells);
        if (!isEmpty(cells)) changed.push(cells);
        each.pose = next;
        each.cells = cells;
      }
      return redraw(changed);
    },
  };
}

const areaOf = (cells: Cells): number => (cells.right - cells.left) * (cells.bottom - cells.top);

/** Joins places that lie over each other wherever one place is no more work than the two. */
function joined(places: ReadonlyArray<Cells>): ReadonlyArray<Cells> {
  const out: Array<Cells> = [];
  for (const place of places) {
    let held = place;
    for (let index = out.length - 1; index >= 0; index -= 1) {
      const other = out[index];
      if (other === undefined) continue;
      const both: Cells = {
        left: Math.min(held.left, other.left),
        top: Math.min(held.top, other.top),
        right: Math.max(held.right, other.right),
        bottom: Math.max(held.bottom, other.bottom),
      };
      if (areaOf(both) > areaOf(held) + areaOf(other)) continue;
      held = both;
      out.splice(index, 1);
    }
    out.push(held);
  }
  return out;
}

/** One still landscape. */
export function printLandscape(print: LandscapePrint): PrintedLandscape {
  const { columns, rgba, rows } = openLandscape(print);
  return { columns, rows, rgba };
}

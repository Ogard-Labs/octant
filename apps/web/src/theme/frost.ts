import { parseHexColor } from "@octant/theme/color";
import { tonesOf, type PictureTones } from "./readingVeil";

/** What stands over a ground is read on this: the ground's own light through frosted glass. */
export interface Frosted {
  /** The picture for the stylesheet, small, and as wide and tall as the window when it is laid. */
  readonly url: string;
  readonly tones: PictureTones;
}

/** A picture as rows of RGBA pixels. */
export interface Pixels {
  readonly columns: number;
  readonly rows: number;
  readonly rgba: Uint8ClampedArray<ArrayBuffer>;
}

/**
 * One cell of the frost, and how far each spot of light runs out in it, in CSS
 * pixels. On a dark page a glow with a shape to it reads as a stain, so there
 * the light runs so far that only its direction is left.
 */
const GLASS = {
  dark: { cell: 32, spread: 152 },
  light: { cell: 16, spread: 52 },
} as const;

/** The page the frost is laid over: a dark window's or a light one's, and its colour where it is known. */
export interface FrostedPage {
  readonly mode: keyof typeof GLASS;
  readonly page?: string | undefined;
}

/**
 * The same picture through frosted glass: its colours and its light, with no
 * shape and no dot left in them, one small cell for each 16 or 32 pixels of the
 * window. What a person reads stands on it, and the glass is scaled back up by
 * the stylesheet, so it costs nothing while a page scrolls.
 *
 * `dot` is how many CSS pixels one of the picture's own is.
 */
export function frostOf(picture: Pixels, dot: number, { mode, page }: FrostedPage): Pixels {
  const { columns: across, rgba, rows: down } = picture;
  const glass = GLASS[mode];
  const block = Math.max(1, Math.round(glass.cell / dot));
  const columns = Math.max(1, Math.ceil(across / block));
  const rows = Math.max(1, Math.ceil(down / block));
  const light = new Float32Array(columns * rows * 3);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const at = (row * columns + column) * 3;
      const right = Math.min(across, (column + 1) * block);
      const foot = Math.min(down, (row + 1) * block);
      const cells = (right - column * block) * (foot - row * block);
      for (let y = row * block; y < foot; y += 1) {
        for (let x = column * block; x < right; x += 1) {
          const from = (y * across + x) * 4;
          for (let channel = 0; channel < 3; channel += 1)
            light[at + channel] = (light[at + channel] ?? 0) + (rgba[from + channel] ?? 0) / cells;
        }
      }
    }
  }
  const spread = glass.spread / (block * dot);
  const soft = blurred(blurred(light, columns, rows, spread, false), columns, rows, spread, true);
  const own = tintOf(page);
  const out = new Uint8ClampedArray(columns * rows * 4);
  for (let index = 0; index < columns * rows; index += 1) {
    const spot = [0, 1, 2].map((channel) => soft[index * 3 + channel] ?? 0);
    out.set(mode === "dark" ? cooled(spot, own) : spot, index * 4);
    out[index * 4 + 3] = 255;
  }
  return { columns, rows, rgba: out };
}

/** How much of its colour the warmest light keeps in a dark window's frost. */
const WARM_KEEPS = 0.1;
/** From here on, red over blue as a share of the brightest, light counts as fully warm. */
const WARM = 0.5;

/**
 * The same light with less colour in it the warmer it is, and the page's own
 * tint in its place. Dark orange is brown: a sunset laid thin over a near-black
 * page looked like a stain on it, while blue, green and violet stay themselves
 * however dark they are.
 */
function cooled(spot: ReadonlyArray<number>, own: Channels): ReadonlyArray<number> {
  const [red = 0, , blue = 0] = spot;
  const warmth = Math.min(1, Math.max(0, red - blue) / (Math.max(...spot, 1) * WARM));
  const takes = (1 - WARM_KEEPS) * warmth;
  const light = lumaOf(spot);
  return spot.map((value, channel) => value + (light * (own[channel] ?? 1) - value) * takes);
}

type Channels = readonly [red: number, green: number, blue: number];

/** A colour as how much stronger or weaker each of its channels is than a grey as light. */
function tintOf(color: string | undefined): Channels {
  if (color === undefined) return [1, 1, 1];
  const { b, g, r } = parseHexColor(color);
  const light = lumaOf([r, g, b]);
  // A page of pure black has no tint.
  return light < 1 ? [1, 1, 1] : [r / light, g / light, b / light];
}

const lumaOf = ([red = 0, green = 0, blue = 0]: ReadonlyArray<number>): number =>
  0.2126 * red + 0.7152 * green + 0.0722 * blue;

/** The frost of a picture, ready for the stylesheet, or undefined where no canvas draws it. */
export function frosted(picture: Pixels, dot: number, over: FrostedPage): Frosted | undefined {
  const { columns, rgba, rows } = frostOf(picture, dot, over);
  const sheet = document.createElement("canvas");
  sheet.width = columns;
  sheet.height = rows;
  const context = sheet.getContext("2d");
  if (!context) return undefined;
  context.putImageData(new ImageData(rgba, columns, rows), 0, 0);
  return { url: sheet.toDataURL("image/png"), tones: tonesOf(rgba) };
}

/** One pass of a bell-shaped blur, along the rows or down the columns, that goes on past the edges. */
function blurred(
  from: Float32Array,
  columns: number,
  rows: number,
  spread: number,
  downwards: boolean,
): Float32Array {
  const reach = Math.max(1, Math.ceil(spread * 2.6));
  const bell = Float32Array.from({ length: reach + 1 }, (_, away) =>
    Math.exp(-(away * away) / (2 * spread * spread)),
  );
  const whole = bell.reduce((sum, share, away) => sum + (away === 0 ? share : 2 * share), 0);
  const [length, lines] = downwards ? [rows, columns] : [columns, rows];
  const [step, stride] = downwards ? [columns * 3, 3] : [3, columns * 3];
  const out = new Float32Array(from.length);
  for (let line = 0; line < lines; line += 1) {
    for (let place = 0; place < length; place += 1) {
      const at = line * stride + place * step;
      for (let away = -reach; away <= reach; away += 1) {
        const share = (bell[Math.abs(away)] ?? 0) / whole;
        const near = line * stride + Math.min(length - 1, Math.max(0, place + away)) * step;
        for (let channel = 0; channel < 3; channel += 1)
          out[at + channel] = (out[at + channel] ?? 0) + (from[near + channel] ?? 0) * share;
      }
    }
  }
  return out;
}

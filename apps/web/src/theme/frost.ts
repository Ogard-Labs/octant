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

/** One cell of the frost, and how far each spot of light runs out in it, in CSS pixels. */
const CELL = 16;
const SPREAD = 52;

/**
 * The same picture through frosted glass: its colours and its light, with no
 * shape and no dot left in them, one small cell for each 16 pixels of the
 * window. What a person reads stands on it, and the glass is scaled back up by
 * the stylesheet, so it costs nothing while a page scrolls.
 *
 * `dot` is how many CSS pixels one of the picture's own is.
 */
export function frostOf(picture: Pixels, dot: number): Pixels {
  const { columns: across, rgba, rows: down } = picture;
  const block = Math.max(1, Math.round(CELL / dot));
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
  const spread = SPREAD / (block * dot);
  const soft = blurred(blurred(light, columns, rows, spread, false), columns, rows, spread, true);
  const out = new Uint8ClampedArray(columns * rows * 4);
  for (let index = 0; index < columns * rows; index += 1) {
    for (let channel = 0; channel < 3; channel += 1)
      out[index * 4 + channel] = Math.round(soft[index * 3 + channel] ?? 0);
    out[index * 4 + 3] = 255;
  }
  return { columns, rows, rgba: out };
}

/** The frost of a picture, ready for the stylesheet, or undefined where no canvas draws it. */
export function frosted(picture: Pixels, dot: number): Frosted | undefined {
  const { columns, rgba, rows } = frostOf(picture, dot);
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

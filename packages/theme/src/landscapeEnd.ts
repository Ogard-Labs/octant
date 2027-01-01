import { threshold, type PrintedLandscape } from "./landscape";
import { smoothstep } from "./landscapeField";
import { noise1 } from "./noise";

/** Where a picture ends, in the unit its dots are set in. */
export interface LandscapeEnd {
  /** It ends at its right side, beside what it stands by, or at its foot, over it. */
  readonly at: "side" | "foot";
  /** How much of its own length its dots take to thin out. */
  readonly over: number;
  /** From one dot to the next. */
  readonly cell: number;
}

/**
 * Thins a picture out to nothing, dot by dot, where the page it stands on
 * begins, so no line parts the two. The edge wanders, as a shore does.
 */
export function thinOut(
  picture: PrintedLandscape,
  size: { readonly width: number; readonly height: number },
  { at, cell, over }: LandscapeEnd,
): void {
  const side = at === "side";
  const pixels = new Uint32Array(picture.rgba.buffer);
  const length = side ? size.width : size.height;
  for (let row = 0; row < picture.rows; row += 1) {
    for (let column = 0; column < picture.columns; column += 1) {
      const [along, across] = side ? [column, row] : [row, column];
      const place = across * cell;
      const wander =
        (noise1(5, place * 0.015) - 0.5) * 0.34 + (noise1(9, place * 0.07) - 0.5) * 0.12;
      const gone = smoothstep(0, 0.92, (along * cell - (length - over)) / over + wander) ** 1.25;
      if (gone > threshold(column + 5, row + 3)) pixels[row * picture.columns + column] = 0;
    }
  }
}

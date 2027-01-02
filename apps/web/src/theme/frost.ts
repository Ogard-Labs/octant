import { frostOf, type FrostedPage, type Pixels } from "@octant/theme/frost";
import {
  extremesOf,
  tonesOf,
  type PictureExtremes,
  type PictureTones,
} from "@octant/theme/reading-veil";

/** What stands over a ground is read on this: the ground's own light through frosted glass. */
export interface Frosted {
  /** The picture for the stylesheet, small, and as wide and tall as the window when it is laid. */
  readonly url: string;
  readonly tones: PictureTones;
  readonly extremes: PictureExtremes;
}

/** The frost of a picture, ready for the stylesheet, or undefined where no canvas draws it. */
export function frosted(picture: Pixels, dot: number, over: FrostedPage): Frosted | undefined {
  const { columns, rgba, rows } = frostOf(picture, dot, over);
  const sheet = document.createElement("canvas");
  sheet.width = columns;
  sheet.height = rows;
  const context = sheet.getContext("2d");
  if (!context) return undefined;
  context.putImageData(new ImageData(rgba, columns, rows), 0, 0);
  return {
    url: sheet.toDataURL("image/png"),
    tones: tonesOf(rgba),
    extremes: extremesOf(rgba),
  };
}

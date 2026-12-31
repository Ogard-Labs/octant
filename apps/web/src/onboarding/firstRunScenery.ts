import type { ResolvedAppBackground } from "@octant/domain";
import { noise1 } from "../theme/appBackdropScenes";
import { printLandscape, threshold, type PrintedLandscape } from "../theme/landscape";
import { smoothstep } from "../theme/landscapeField";
import { filling } from "../theme/landscapePrint";

/** The landscape the first start is drawn with, and the size of its dots. */
export interface FirstRunScenery {
  readonly landscape: NonNullable<ResolvedAppBackground["landscape"]>;
  readonly effect: Pick<ResolvedAppBackground["effect"], "cell" | "levels">;
}

/** What Octant opens on. A person who has another landscape is met by theirs. */
export const FIRST_RUN_SCENERY: FirstRunScenery = {
  landscape: { kind: "ridges", strength: 1, grey: false },
  effect: { cell: 4, levels: 8 },
};

export interface FirstRunPicturePrint {
  readonly scenery: FirstRunScenery;
  readonly dark: boolean;
  /** The page it is points of light on: Octant's own, if not said. */
  readonly page?: string;
  /** From one dot to the next, in CSS pixels. */
  readonly dot: number;
  readonly width: number;
  readonly height: number;
  /** Beside the steps the picture ends towards them; over them it ends at its foot. */
  readonly ends: "side" | "foot";
}

/** How much of the picture's own length its dots take to thin out. */
const FADE = { side: 170, foot: 76 } as const;

/**
 * The welcome's picture: the landscape from edge to edge, quiet where the name
 * and the steps stand, and thinned out to nothing dot by dot where the page
 * begins, so no line parts the two.
 */
export function printFirstRunPicture(print: FirstRunPicturePrint): PrintedLandscape {
  const { dark, dot: cell, ends, height, page, scenery, width } = print;
  const { grey, kind } = scenery.landscape;
  const side = ends === "side";
  const picture = printLandscape({
    ...filling(height),
    kind,
    dark,
    grey,
    width,
    cell,
    levels: scenery.effect.levels,
    ...(page === undefined ? {} : { page }),
    quiet: side
      ? [
          { x: 100, y: 84, across: 128, down: 76 },
          { x: 90, y: height - 80, across: 112, down: 80 },
        ]
      : { x: 200, y: height / 2, across: 300, down: height },
  });
  const pixels = new Uint32Array(picture.rgba.buffer);
  const length = side ? width : height;
  const fade = FADE[ends];
  for (let row = 0; row < picture.rows; row += 1) {
    for (let column = 0; column < picture.columns; column += 1) {
      const [along, across] = side ? [column, row] : [row, column];
      const at = across * cell;
      const wander = (noise1(5, at * 0.015) - 0.5) * 0.34 + (noise1(9, at * 0.07) - 0.5) * 0.12;
      const gone = smoothstep(0, 0.92, (along * cell - (length - fade)) / fade + wander) ** 1.25;
      if (gone > threshold(column + 5, row + 3)) pixels[row * picture.columns + column] = 0;
    }
  }
  return picture;
}

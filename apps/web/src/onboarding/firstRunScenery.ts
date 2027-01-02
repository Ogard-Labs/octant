import type { ResolvedAppBackground } from "@octant/domain";
import { printLandscape, type PrintedLandscape } from "@octant/theme/landscape";
import { thinOut } from "@octant/theme/landscape-end";
import { fillingWindow } from "../theme/landscapePrint";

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
    ...fillingWindow(height),
    kind,
    dark,
    grey,
    width,
    cell,
    levels: scenery.effect.levels,
    ...(page === undefined ? {} : { page }),
    quiet: side
      ? [
          { x: 100, y: 84, across: 128, down: 76, through: true },
          { x: 90, y: height - 80, across: 112, down: 80, through: true },
        ]
      : { x: 200, y: height / 2, across: 300, down: height, through: true },
  });
  thinOut(picture, { width, height }, { at: ends, over: FADE[ends], cell });
  return picture;
}

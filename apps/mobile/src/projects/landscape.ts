import type { ProjectMarkLook, ProjectMarkScene } from "@octant/domain/project-mark-policy";
import { oklchToHex } from "@octant/theme/color";

/** One flat piece of a landscape, in sixteenths of the mark. */
export interface LandscapePiece {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly paint: "land" | "light" | "sun";
}

const HORIZON = 11;
const BOX = 16;

/** Where the sun stands, and how large it is. */
const SUN: Readonly<Record<ProjectMarkScene, { at: number; top: number; size: number }>> = {
  "sun-right": { at: 10, top: 4, size: 6 },
  "sun-left": { at: 5, top: 4, size: 6 },
  // Half of the sun is under the horizon.
  dusk: { at: 8, top: 7, size: 6 },
  noon: { at: 8, top: 2, size: 6 },
  hill: { at: 11, top: 4, size: 6 },
  // A small moon, high up.
  night: { at: 11, top: 2, size: 4 },
};

const box = (
  paint: LandscapePiece["paint"],
  left: number,
  top: number,
  width: number,
  height: number,
): LandscapePiece => ({ paint, left, top, width, height });

/** The pieces of a scene from back to front, on the sky the mark is filled with. */
export function landscapePieces(scene: ProjectMarkScene): ReadonlyArray<LandscapePiece> {
  const { at, top, size } = SUN[scene];
  const left = at - size / 2;
  return [
    box("sun", left, top + 1, size, size - 2),
    box("sun", left + 1, top, size - 2, size),
    // What rises from the land stands in steps.
    ...(scene === "hill"
      ? [box("land", 0, HORIZON - 4, 4, 4), box("land", 0, HORIZON - 2, 7, 2)]
      : []),
    ...(scene === "night" ? [box("sun", 3, 3, 1, 1), box("sun", 6, 7, 1, 1)] : []),
    box("land", 0, HORIZON, BOX, BOX - HORIZON),
    box("light", 0, HORIZON, BOX, 1),
    box("light", left, HORIZON + 2, size, 1),
  ];
}

/** The four paints of a mark, the desktop's own for the same hue. */
export function landscapePaints({ hue }: ProjectMarkLook) {
  return {
    sky: oklchToHex({ l: 0.54, c: 0.14, h: hue }),
    land: oklchToHex({ l: 0.33, c: 0.08, h: hue }),
    light: oklchToHex({ l: 0.72, c: 0.12, h: hue }),
    sun: oklchToHex({ l: 0.95, c: 0.05, h: hue }),
  };
}

import { CANVAS_LOOK_IDS } from "@octant/contracts/canvas";
import type { SceneMeta } from "./sceneList";

/**
 * One scene for each of Octant's looks, its light and dark schemes side by
 * side, kept apart from the components that draw them so the check, which
 * runs in Node, can read the list without importing a stylesheet.
 */
export const CANVAS_LOOK_SCENES: ReadonlyArray<SceneMeta> = CANVAS_LOOK_IDS.map((look) => ({
  id: `canvas-look-${look}`,
}));

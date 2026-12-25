import type { SceneMeta } from "./sceneList";

/** A whiteboard someone can edit, with a note picked and what can be done with it. */
export const CANVAS_WHITEBOARD_SCENE = "canvas-whiteboard";
/** A whiteboard with a section picked, offering to turn it into another kind. */
export const CANVAS_WHITEBOARD_TURN_SCENE = "canvas-whiteboard-turn";
/** A whiteboard with two pictures, one drawn and picked, one unavailable. */
export const CANVAS_WHITEBOARD_PICTURES_SCENE = "canvas-whiteboard-pictures";

/**
 * The whiteboard's scenes, kept apart from the components that draw them so
 * the check, which runs in Node, can read the list without importing a
 * stylesheet.
 */
export const CANVAS_WHITEBOARD_SCENES: ReadonlyArray<SceneMeta> = [
  {
    id: CANVAS_WHITEBOARD_SCENE,
    open: '.canvas-whiteboard__item[data-item-id="sample"]',
    waitFor: ".canvas-whiteboard__picked button",
    narrow: true,
  },
  {
    id: CANVAS_WHITEBOARD_TURN_SCENE,
    open: '.canvas-whiteboard__section[aria-label="Section Ideas"] .canvas-whiteboard__section-band',
    waitFor: ".canvas-whiteboard__turn",
  },
  {
    id: CANVAS_WHITEBOARD_PICTURES_SCENE,
    open: '.canvas-whiteboard__item[data-item-id="screen"]',
    waitFor: ".canvas-whiteboard__panel",
  },
];

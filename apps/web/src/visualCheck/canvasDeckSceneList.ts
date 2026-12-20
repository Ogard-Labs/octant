import type { SceneMeta } from "./sceneList";

/** A deck's slides as the document lists them, in a light look and a dark one. */
export const CANVAS_DECK_SLIDES_SCENE = "canvas-deck-slides";
/** Present open on a typed slide in its layout. */
export const CANVAS_DECK_PRESENT_SCENE = "canvas-deck-present";

/**
 * A deck drawn as the document's thumbnails, and Present open on its first
 * slide, kept apart from the components that draw them so the check, which
 * runs in Node, can read the list without importing a stylesheet.
 */
export const CANVAS_DECK_SCENES: ReadonlyArray<SceneMeta> = [
  { id: CANVAS_DECK_SLIDES_SCENE },
  {
    id: CANVAS_DECK_PRESENT_SCENE,
    open: '[data-block-kind="deck"] .canvas-deck__header > button',
    waitFor: ".canvas-deck-player__stage .canvas-deck-slide__sheet svg",
  },
];

import type { SceneMeta } from "./sceneList";

/** A deck's slides as the document lists them, in a light look and a dark one. */
export const CANVAS_DECK_SLIDES_SCENE = "canvas-deck-slides";
/** Present open on a typed slide in its layout. */
export const CANVAS_DECK_PRESENT_SCENE = "canvas-deck-present";
/** Present on an interactive slide after Run: its page running, Running and Stop in the bar. */
export const CANVAS_DECK_RUNNING_SCENE = "canvas-deck-running";
/**
 * The deck's list where the host draws slides, in the workspace theme: the
 * first slide's Copy as PNG in focus, on the picture it copies.
 */
export const CANVAS_DECK_COPY_SCENE = "canvas-deck-copy";
/** The first slide's Copy as PNG. */
export const CANVAS_DECK_COPY_BUTTON = ".canvas-deck__slide:first-child .canvas-deck__tools button";
/** The deck's Present, the first control in its header. */
export const CANVAS_DECK_PRESENT_BUTTON = '[data-block-kind="deck"] .canvas-deck__header > button';
/** Present's Run, drawn in its bar while the slides that run script stay stills. */
export const CANVAS_DECK_RUN_BUTTON =
  '.canvas-deck-player__actions button[title^="Run each slide"]';

/**
 * A deck drawn as the document's thumbnails, and Present open on its first
 * slide, kept apart from the components that draw them so the check, which
 * runs in Node, can read the list without importing a stylesheet.
 */
export const CANVAS_DECK_SCENES: ReadonlyArray<SceneMeta> = [
  { id: CANVAS_DECK_SLIDES_SCENE },
  {
    id: CANVAS_DECK_PRESENT_SCENE,
    open: CANVAS_DECK_PRESENT_BUTTON,
    waitFor: ".canvas-deck-player__stage .canvas-deck-slide__sheet svg",
  },
  {
    id: CANVAS_DECK_RUNNING_SCENE,
    // The scene opens Present; Run is pressed once, by the live run.
    open: CANVAS_DECK_RUN_BUTTON,
    waitFor: ".canvas-deck-player__stage .canvas-deck-slide__running [data-loaded='true']",
  },
  {
    id: CANVAS_DECK_COPY_SCENE,
    waitFor: `${CANVAS_DECK_COPY_BUTTON}:focus`,
    hover: CANVAS_DECK_COPY_BUTTON,
  },
];

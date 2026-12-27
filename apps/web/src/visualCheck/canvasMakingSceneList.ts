import type { SceneMeta } from "./sceneList";

/**
 * The ways a person gets a look or a template made and keeps it: the
 * generator in a Project with its references, the Look panel listing
 * saved looks, a choice whose chosen look can be kept, the Artifacts page
 * before anything is made, its New menu open, its gallery, its templates, and
 * the reviews of what is saved as Excel, CSV or PowerPoint.
 * Kept apart from the components that draw them so the check, which runs in
 * Node, can read the list without importing a stylesheet.
 */
export const CANVAS_MAKING_SCENES: ReadonlyArray<SceneMeta> = [
  {
    id: "canvas-generator-references",
    open: ".canvas-generator__references button[aria-expanded]",
    waitFor: '[aria-label="Your generated pictures"]',
  },
  { id: "canvas-saved-looks", waitFor: '[aria-label="Your looks"]' },
  { id: "canvas-choice-keep", waitFor: '[aria-label="Keep what you chose"]' },
  // The page with nothing on it: New in its header and a tile for each start.
  { id: "artifacts-header-generator", narrow: true },
  {
    id: "artifacts-header-quick-start",
    open: ".surface-header button[aria-label='New']",
  },
  { id: "artifacts-gallery", narrow: true },
  { id: "artifacts-templates", waitFor: ".canvas-start-from .picture-tile" },
  // What each editable download shows before it is made: a workbook of two
  // sheets, the one of them CSV keeps, a deck and a document.
  { id: "canvas-save-excel", narrow: true },
  { id: "canvas-save-csv" },
  { id: "canvas-save-powerpoint", narrow: true },
  { id: "canvas-save-word" },
];

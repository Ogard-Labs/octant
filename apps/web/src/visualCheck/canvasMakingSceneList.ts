import type { SceneMeta } from "./sceneList";

/**
 * The ways a person gets a look or a template made and keeps it: the
 * generator in a Project with its references, the Look panel listing looks
 * skills offer, a choice whose chosen look can be kept, the Artifacts
 * header's New look… and New template…, and its Quick start menu open. Kept apart from the components that
 * draw them so the check, which runs in Node, can read the list without
 * importing a stylesheet.
 */
export const CANVAS_MAKING_SCENES: ReadonlyArray<SceneMeta> = [
  {
    id: "canvas-generator-references",
    open: ".canvas-generator__references button[aria-expanded]",
    waitFor: '[aria-label="Your generated pictures"]',
  },
  { id: "canvas-look-skills", waitFor: '[aria-label="Looks from skills"]' },
  { id: "canvas-choice-keep", waitFor: '[aria-label="Keep what you chose"]' },
  { id: "artifacts-header-generator", narrow: true },
  {
    id: "artifacts-header-quick-start",
    open: ".artifact-library__header-actions button[aria-label='Quick start']",
  },
];

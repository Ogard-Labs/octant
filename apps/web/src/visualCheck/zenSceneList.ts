import type { SceneMeta } from "./sceneList";

/**
 * The Zen desk with work on it, and the four sheets that open in its one
 * place. The list is kept apart from the components so the check, which runs
 * in Node, can read it without importing a stylesheet.
 */
export const ZEN_SCENES: ReadonlyArray<SceneMeta> = [
  {
    id: "zen-desk",
    waitFor: ".zen-el .xterm-rows > div, .zen-el .xterm-screen canvas",
    full: true,
    // Narrower and lower than the window the desk was arranged in, which
    // squeezes it, and then too small to squeeze its timer into.
    measureAt: [
      { width: 1400, height: 800 },
      { width: 1280, height: 800 },
    ],
  },
  { id: "zen-threads", waitFor: ".zen-threads .page-row", full: true },
  {
    id: "zen-add",
    open: '.zen-bar [aria-label="Add"]',
    waitFor: ".zen-add__tile",
  },
  {
    id: "zen-appearance",
    open: '.zen-bar [aria-label="Appearance"]',
    waitFor: ".zen-appearance",
  },
  { id: "zen-navigator", waitFor: ".navigator-panel__header" },
];

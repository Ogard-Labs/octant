import type { SceneMeta } from "./sceneList";

/** Windows a desk of six cards is tiled in, down to the least the app takes. */
export const SMALL_DESKS = [
  { width: 1024, height: 700 },
  { width: 760, height: 800 },
  { width: 900, height: 600 },
] as const;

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
    // squeezes it, then too small to squeeze its timer into, and then so small
    // that the request one card waits with was cut (2026-12-28).
    measureAt: [{ width: 1400, height: 800 }, { width: 1280, height: 800 }, ...SMALL_DESKS],
  },
  // The same desk once Notes is added: the host puts the seventh card below the
  // window, and the six already there keep the places a person gave them.
  {
    id: "zen-added",
    open: '.zen-add [aria-label="Add Notes"]',
    waitFor: ".zen-surface__canvas > :nth-child(7)",
    full: true,
  },
  { id: "zen-threads", waitFor: ".zen-threads .page-row", full: true },
  {
    id: "zen-add",
    open: '.zen-bar [aria-label="Add"]',
    waitFor: ".zen-add__option",
  },
  {
    id: "zen-appearance",
    open: '.zen-bar [aria-label="Appearance"]',
    waitFor: ".zen-appearance",
  },
  { id: "zen-navigator", waitFor: ".navigator-panel__header" },
];

import type { SceneMeta } from "./sceneList";

/** The panel at its full size, over its band, with no picture, and in a low window. */
const WINDOWS = [
  { width: 1680, height: 1000 },
  { width: 820, height: 900 },
  { width: 560, height: 800 },
  { width: 1100, height: 520 },
];

/** The first start, one scene for each thing a new person can be met by. */
export const FIRST_RUN_SCENES: ReadonlyArray<SceneMeta> = [
  { id: "first-run", narrow: true },
  { id: "first-run-project", narrow: true, measureAt: WINDOWS },
  { id: "first-run-no-provider", measureAt: WINDOWS },
  {
    id: "first-run-installing",
    open: 'button[aria-label="Install Claude Code"]',
    waitFor: 'button[aria-label="Stop installing Claude Code"]',
    measureAt: WINDOWS,
  },
];

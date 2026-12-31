import type { SceneMeta } from "./sceneList";

/**
 * The pages a person meets before there is anything on them. Kept apart from
 * the components that draw them so the check can read the list without
 * importing a stylesheet.
 */
export const EMPTY_PAGE_SCENES: ReadonlyArray<SceneMeta> = [
  { id: "board-empty", waitFor: ".surface-empty" },
  { id: "agents-empty", waitFor: ".surface-empty" },
  { id: "archive-empty", waitFor: ".surface-empty" },
  { id: "pull-requests-empty", waitFor: ".surface-empty" },
  { id: "notes-empty", waitFor: ".surface-empty" },
];

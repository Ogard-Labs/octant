import type { SceneMeta } from "./sceneList";

/**
 * The pages and panels a day is spent in, filled with a day's work: a page
 * drawn empty says nothing about how its rows read. The list is kept apart
 * from the components so the check, which runs in Node, can read it without
 * importing a stylesheet.
 */
export const DAY_PAGE_SCENES: ReadonlyArray<SceneMeta> = [
  { id: "todos-page", narrow: true, waitFor: ".todo-row" },
  { id: "notes-page", narrow: true, waitFor: ".note-list__row" },
  { id: "prompts-page", narrow: true, waitFor: ".note-list__row" },
  { id: "archive-page", waitFor: ".archive-view__list .page-row" },
];

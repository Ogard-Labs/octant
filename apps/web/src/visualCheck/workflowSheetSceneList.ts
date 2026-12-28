import type { SceneMeta } from "./sceneList";

/**
 * The scenes for the workflow review and Reauthorize sheets, kept apart from
 * the components that draw them so the check, which runs in Node, can read
 * the list without importing a stylesheet.
 */
export const WORKFLOW_SHEET_SCENES: ReadonlyArray<SceneMeta> = [
  { id: "workflow-review-sheet", narrow: true },
  { id: "workflow-review-changed", narrow: true },
  {
    id: "workflow-review-triggers",
    narrow: true,
    scrollTo: "[aria-label='Workflow triggers'] > :last-child",
  },
  { id: "workflow-reauthorize-sheet", narrow: true },
];

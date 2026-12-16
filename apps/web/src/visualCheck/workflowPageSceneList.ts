import type { SceneMeta } from "./sceneList";

/**
 * The scenes for the Workflows page itself and for the Automation Center
 * showing it, kept apart from the components that draw them so the check,
 * which runs in Node, can read the list without importing a stylesheet. Each
 * waits for the page's first reads, so a picture shows rows or an empty state.
 */
const READY = ".workflows[data-ready='true']";

export const WORKFLOW_PAGE_SCENES: ReadonlyArray<SceneMeta> = [
  { id: "workflows-empty", narrow: true, waitFor: READY },
  { id: "workflows-off", narrow: true, waitFor: READY },
  { id: "workflows-unsupported", narrow: true },
  { id: "automation-center-workflows", narrow: true, waitFor: READY },
];

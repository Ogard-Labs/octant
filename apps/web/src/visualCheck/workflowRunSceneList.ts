import type { SceneMeta } from "./sceneList";

/**
 * The Workflows page's run list, run detail, definitions list and the pause
 * words, drawn by their real components; see workflowRunScenes.tsx. The pause
 * galleries, two cards each so none falls below the picture's height, together
 * hold every reason a run can pause for.
 */
export const WORKFLOW_RUN_SCENES: ReadonlyArray<SceneMeta> = [
  { id: "workflow-runs-list", narrow: true },
  { id: "workflow-run-running", narrow: true },
  { id: "workflow-run-waiting-turn", narrow: true },
  { id: "workflow-run-needs-you", narrow: true },
  { id: "workflow-run-suspended", narrow: true },
  { id: "workflow-run-suspended-waits", narrow: true },
  { id: "workflow-run-revoked", narrow: true },
  { id: "workflow-run-signal", narrow: true },
  { id: "workflow-run-pauses-1", narrow: true },
  { id: "workflow-run-pauses-2", narrow: true },
  { id: "workflow-run-pauses-3", narrow: true },
  { id: "workflow-run-pauses-4", narrow: true },
  { id: "workflow-run-pauses-5", narrow: true },
  { id: "workflow-run-pauses-6", narrow: true },
  { id: "workflow-run-pauses-7", narrow: true },
  { id: "workflow-run-pauses-8", narrow: true },
  { id: "workflow-definitions", narrow: true },
];

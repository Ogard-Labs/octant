import type { SceneMeta } from "./sceneList";

/**
 * The Workflows page's run list, run detail, definitions list and the pause
 * words, drawn by their real components; see workflowRunScenes.tsx. The pause
 * galleries together hold every reason a run can pause for.
 */
export const WORKFLOW_RUN_SCENES: ReadonlyArray<SceneMeta> = [
  { id: "workflow-runs-list", narrow: true },
  { id: "workflow-run-running", narrow: true },
  { id: "workflow-run-waiting-turn", narrow: true },
  { id: "workflow-run-needs-you", narrow: true },
  { id: "workflow-run-suspended", narrow: true },
  { id: "workflow-run-revoked", narrow: true },
  { id: "workflow-run-signal", narrow: true },
  { id: "workflow-run-pauses-1", narrow: true },
  { id: "workflow-run-pauses-2", narrow: true },
  { id: "workflow-run-pauses-3", narrow: true },
  { id: "workflow-definitions", narrow: true },
];

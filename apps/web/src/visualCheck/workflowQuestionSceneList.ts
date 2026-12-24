import type { SceneMeta } from "./sceneList";

/**
 * The scenes for a scripted workflow's question in Needs you and for a Work
 * thread whose stopped turn a workflow run owns. Kept apart from the
 * components that draw them so the check can read the list without importing
 * a stylesheet.
 */
export const WORKFLOW_QUESTION_SCENES: ReadonlyArray<SceneMeta> = [
  // The Inbox's Needs you with a workflow question: its choice and Open run.
  { id: "workflow-question-inbox", narrow: true },
  // The notices above a thread's composer for a turn a run owns: Open run in
  // place of Resume now and Resume at reset, and the cut-off turn's notice.
  // The words and the button load with the first limit a window shows.
  {
    id: "workflow-thread-open-run",
    narrow: true,
    waitFor: ".thread-pill > button:not(.composer-notice__more)",
  },
];

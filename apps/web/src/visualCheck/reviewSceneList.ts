import type { SceneMeta } from "./sceneList";

/**
 * Pull requests and history as a person works in them: the page with every
 * state a row can have, the reader beside it, a request that is still a draft
 * and one that is merged, the threads waiting for a look, and Review's own history. Kept apart from the
 * components that draw them so the check can read the list without importing a
 * stylesheet.
 */
export const REVIEW_SCENES: ReadonlyArray<SceneMeta> = [
  { id: "pull-requests-page", narrow: true },
  { id: "pull-request-page", narrow: true },
  { id: "pull-request-draft" },
  { id: "pull-request-merged" },
  { id: "review-page", narrow: true, waitFor: ".unified-diff" },
  { id: "review-page-empty" },
  { id: "review-history", narrow: true },
  // Beside its list in a wide pane, and alone in a narrow one.
  {
    id: "review-history-commit",
    narrow: true,
    open: ".git-history__row:nth-child(2) .git-history__commit",
    waitFor: ".git-history__diffs .unified-diff",
  },
  { id: "review-local-commits", open: ".git-history__local summary", waitFor: ".unified-diff" },
  { id: "review-findings", narrow: true },
  {
    id: "review-delivery",
    open: ".ship-panel__target .ship-panel__actions button:last-child",
    waitFor: ".ship-panel__plan",
  },
  { id: "review-saved-agent" },
];

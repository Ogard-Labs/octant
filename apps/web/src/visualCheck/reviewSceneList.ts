import type { SceneMeta } from "./sceneList";

/**
 * Pull requests and history as a person works in them: the page with every
 * state a row can have, the reader beside it, a request that is still a draft
 * and one that is merged, and Review's own history. Kept apart from the
 * components that draw them so the check can read the list without importing a
 * stylesheet.
 */
export const REVIEW_SCENES: ReadonlyArray<SceneMeta> = [
  { id: "pull-requests-page", narrow: true },
  { id: "pull-request-page", narrow: true },
  { id: "pull-request-draft" },
  { id: "pull-request-merged" },
  { id: "review-history", narrow: true },
  { id: "review-local-commits", open: ".git-history__diffs summary", waitFor: ".unified-diff" },
];

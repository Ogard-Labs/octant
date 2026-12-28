import type {
  CodeProjectPullRequestFreshness,
  CodeProjectPullRequestRow,
  ThreadId,
  ThreadBoardPullRequestSummaries,
} from "@octant/contracts";
import {
  composeThreadBoardPullRequestSummaries,
  composeThreadNavigationPullRequestSummaries,
  matchPullRequestRowsToCheckoutThread,
} from "@octant/domain/thread-board-pull-request-policy";

export interface ThreadBoardPullRequestSnapshot {
  readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
  readonly freshness: CodeProjectPullRequestFreshness;
  readonly githubRevoked: boolean;
}

export function joinCheckoutBoardPullRequests(input: {
  readonly threadId: ThreadId;
  readonly snapshot: ThreadBoardPullRequestSnapshot;
}): ThreadBoardPullRequestSummaries {
  const matches = matchPullRequestRowsToCheckoutThread({
    threadId: String(input.threadId),
    rows: input.snapshot.rows,
  });
  return composeThreadBoardPullRequestSummaries({
    rows: input.snapshot.rows,
    snapshotFreshness: input.snapshot.freshness,
    githubRevoked: input.snapshot.githubRevoked,
    matches,
  });
}

/**
 * The same exact matches as a board card's, bounded and ordered for the
 * thread's navigation entry, which lists every pull request it worked on.
 */
export function joinCheckoutThreadNavigationPullRequests(input: {
  readonly threadId: ThreadId;
  readonly snapshot: ThreadBoardPullRequestSnapshot;
}): ThreadBoardPullRequestSummaries {
  const matches = matchPullRequestRowsToCheckoutThread({
    threadId: String(input.threadId),
    rows: input.snapshot.rows,
  });
  return composeThreadNavigationPullRequestSummaries({
    rows: input.snapshot.rows,
    snapshotFreshness: input.snapshot.freshness,
    githubRevoked: input.snapshot.githubRevoked,
    matches,
  });
}

export function joinFolderBoardPullRequests(): ThreadBoardPullRequestSummaries {
  // Promotions are Project-scoped today, so they cannot prove which Work
  // thread produced a checkout thread. Fail closed until the contract carries an
  // authoritative folder thread relationship.
  return { items: [], hiddenCount: 0 };
}

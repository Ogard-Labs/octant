import type { CodeProjectPullRequestRow } from "@octant/contracts";
import { projectPullRequestKey } from "../code/projectPullRequestKey";
import {
  PULL_REQUEST_CARD_ROW_LIMIT,
  pullRequestCiState,
  pullRequestReviewState,
  type PullRequestCardGroup,
  type PullRequestCardModel,
  type PullRequestCardRow,
} from "./pullRequests";

// The card's rows are built only where Home lists them, so this stays out of
// the window's first load, which shares the rest of the pull-request module.

function sameLogin(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function askedToReview(row: CodeProjectPullRequestRow, viewerLogin: string | undefined): boolean {
  if (viewerLogin === undefined) return false;
  return (row.reviewRequestedFrom ?? []).some((login) => sameLogin(login, viewerLogin));
}

function authoredBy(row: CodeProjectPullRequestRow, viewerLogin: string | undefined): boolean {
  return viewerLogin !== undefined && sameLogin(row.author, viewerLogin);
}

function cardRow(row: CodeProjectPullRequestRow, group: PullRequestCardGroup): PullRequestCardRow {
  return {
    key: projectPullRequestKey(row),
    group,
    projectId: row.projectId,
    ...(row.forge && { forge: row.forge }),
    repositoryOwner: row.repositoryOwner,
    repositoryName: row.repositoryName,
    number: row.number,
    title: row.title,
    reference: `${row.repositoryName}${row.forge ? "!" : "#"}${String(row.number)}`,
    ci: pullRequestCiState(row.checks),
    review: pullRequestReviewState(row),
    author: row.author,
    updatedAt: row.updatedAt,
  };
}

function byRecent(left: CodeProjectPullRequestRow, right: CodeProjectPullRequestRow): number {
  const byUpdated = right.updatedAt.localeCompare(left.updatedAt);
  if (byUpdated !== 0) return byUpdated;
  return right.number - left.number;
}

/**
 * Waiting on your review, then yours, from one already-authorized list. A
 * pull request that is both is listed once, under waiting. Anything that is
 * neither is left out. At most six rows are shown.
 */
export function buildPullRequestCard(input: {
  readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
  /** GitHub's login alone, or the login each row counts as the person's by. */
  readonly viewerLogin: string | ((row: CodeProjectPullRequestRow) => string | undefined);
}): PullRequestCardModel {
  const { viewerLogin } = input;
  const loginOf = typeof viewerLogin === "string" ? () => viewerLogin : viewerLogin;
  const open = input.rows.filter((row) => row.state === "open");
  const waiting = open
    .filter((row) => askedToReview(row, loginOf(row)))
    .toSorted(byRecent)
    .map((row) => cardRow(row, "waiting"));
  const yours = open
    .filter((row) => {
      const login = loginOf(row);
      return authoredBy(row, login) && !askedToReview(row, login);
    })
    .toSorted(byRecent)
    .map((row) => cardRow(row, "yours"));
  const ordered = [...waiting, ...yours];
  const shown = ordered.slice(0, PULL_REQUEST_CARD_ROW_LIMIT);
  return {
    waiting: shown.filter((row) => row.group === "waiting"),
    yours: shown.filter((row) => row.group === "yours"),
    shown,
    hidden: ordered.length - shown.length,
    total: ordered.length,
    everyWaiting: waiting,
    everyYours: yours,
  };
}

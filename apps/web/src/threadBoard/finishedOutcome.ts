import type { ThreadBoardPullRequestState } from "@octant/contracts";
import type { BoardEntry } from "./readThreadBoard";

/** One fact of what came out of a thread: words, or a pull request's coloured number. */
export type FinishedFact =
  | string
  | {
      /** The state in words, joined straight to the number. */
      readonly prefix: string;
      readonly reference: string;
      readonly state: ThreadBoardPullRequestState;
    };

const numbers = new Intl.NumberFormat();

function counted(count: number, one: string, many: string): string {
  return `${numbers.format(count)} ${count === 1 ? one : many}`;
}

/** The state in words before a pull request's number, which its colour repeats. */
const PULL_REQUEST_WORDS: { readonly [State in ThreadBoardPullRequestState]: string } = {
  open: "Pull request ",
  unknown: "Pull request ",
  draft: "Draft pull request ",
  merged: "Merged pull request ",
  closed: "Closed pull request ",
};

/**
 * What came out of a finished thread, from the facts the host's board already
 * has: the files it changed and its pull request, or what a folder thread made.
 * A stale or an empty reading is left out rather than said as none.
 */
export function finishedOutcome(card: BoardEntry["card"]): ReadonlyArray<FinishedFact> {
  if ("binding" in card) {
    const { count, latestDisplayName } = card.artifacts;
    if (count === 0) return [];
    return [
      count === 1 && latestDisplayName !== undefined
        ? latestDisplayName
        : counted(count, "file made", "files made"),
    ];
  }
  const facts: FinishedFact[] = [];
  const changed = changedFileCount(card);
  if (changed > 0) facts.push(counted(changed, "file changed", "files changed"));
  const pullRequest = card.pullRequestSummaries.items[0];
  if (pullRequest !== undefined) {
    facts.push({
      prefix: PULL_REQUEST_WORDS[pullRequest.state],
      reference: `#${String(pullRequest.identity.number)}`,
      state: pullRequest.state,
    });
  }
  return facts;
}

/** How many files a checkout thread left changed, or 0 where the host has no fresh count. */
export function changedFileCount(card: BoardEntry["card"]): number {
  return !("binding" in card) &&
    card.changedFiles.kind === "observed" &&
    card.changedFiles.freshness === "fresh"
    ? card.changedFiles.changedPathCount
    : 0;
}

import { compactRelativeTimeLabel, elapsedLabel } from "../lib/relativeTime";
import type { HomeListRow, HomeListTone } from "./homeListModel";
import { pullRequestCardStatus, type PullRequestCardRow } from "./pullRequests";
import type { WorkingNowRow } from "./workingNow";

/**
 * Rows for the start screen's list, one builder per kind of source. A row says
 * what a person needs to place it: where it lives, its number, how old it is.
 * It never says what the section already says ("Your pull request"), and it
 * names the author only when the author is someone else.
 */

/** The id one pull request has wherever a contributor meets it. */
export function pullRequestListId(owner: string, name: string, number: number): string {
  return `pull-request:${owner.toLowerCase()}/${name.toLowerCase()}#${String(number)}`;
}

/** The id one thread has, whichever mode or contributor names it. */
export function threadListId(threadId: string): string {
  return `thread:${threadId}`;
}

const TONE_BY_STATUS: Readonly<Record<string, HomeListTone>> = {
  positive: "positive",
  warning: "warning",
  negative: "negative",
  neutral: "neutral",
};

/**
 * A pull request of the Pull requests read. The first group waits on the
 * person's review, so its author is somebody else and named; the second is the
 * person's own and never says so.
 */
export function pullRequestListRow(
  row: PullRequestCardRow,
  section: "needs-you" | "your-pull-requests",
  now: number,
  onOpen: () => void,
): HomeListRow {
  const status = pullRequestCardStatus(row);
  return {
    id: pullRequestListId(row.repositoryOwner, row.repositoryName, row.number),
    section,
    glyph: row.review === "draft" ? "pull-request-draft" : "pull-request",
    tone: TONE_BY_STATUS[status.tone] ?? "neutral",
    label: status.word,
    title: row.title,
    meta: [
      row.repositoryName,
      `#${String(row.number)}`,
      ...(section === "needs-you" ? [row.author] : []),
      compactRelativeTimeLabel(row.updatedAt, now),
    ],
    at: row.updatedAt,
    ...(status.tone === "neutral" ? {} : { trailing: status.word }),
    onOpen,
  };
}

/** A thread or agent run that is running now. */
export function workingNowListRow(
  row: WorkingNowRow,
  now: number,
  onOpen: () => void,
): HomeListRow {
  const since =
    row.startedAt !== undefined
      ? `Running ${elapsedLabel(row.startedAt, now)}`
      : row.activeAt !== undefined
        ? `Active ${compactRelativeTimeLabel(row.activeAt, now)}`
        : "";
  return {
    id: row.runId === undefined ? threadListId(row.threadId) : `run:${row.runId}`,
    section: "in-progress",
    glyph: "running",
    tone: "running",
    label: "Running",
    title: row.title,
    meta: [row.projectName ?? "", row.step ?? "", row.host ?? "", since],
    onOpen,
  };
}

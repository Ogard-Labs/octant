import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { compactRelativeTimeLabel, elapsedLabel } from "../lib/relativeTime";
import {
  PULL_REQUEST_PRESENTATION,
  THREAD_STATUS_PRESENTATION,
} from "@octant/theme/status-presentation";
import { pullRequestReference } from "../checkout/pullRequestListView";
import type { HomeListRow } from "./homeListModel";
import { pullRequestCardStatus, type PullRequestCardRow } from "./pullRequests";
import type { WorkingNowRow } from "./workingNow";

/**
 * Rows for Home's lists, one builder per kind of source. A row says what a
 * person needs to place it: where it lives, its number, how old it is. It
 * never says what the heading already says ("Your pull request"), and it names
 * the author only when the author is someone else.
 */

/** The id one pull request has wherever a read meets it. */
export function pullRequestListId(owner: string, name: string, number: number): string {
  return `pull-request:${owner.toLowerCase()}/${name.toLowerCase()}#${String(number)}`;
}

/** Reads on this computer can only deduplicate a thread of the same kind. */
export function threadListId(
  threadId: string,
  mode: WorkingNowRow["mode"] = THREAD_ROUTE.checkout,
): string {
  return `thread:${mode}:${threadId}`;
}

/**
 * A pull request of the Pull requests read. One waiting on the person's
 * review is somebody else's, so its author is named; the person's own never
 * says so.
 */
export function pullRequestListRow(
  row: PullRequestCardRow,
  now: number,
  onOpen: () => void,
): HomeListRow {
  const status = pullRequestCardStatus(row);
  // Home lists open pull requests only, so a row's own state is open or draft.
  const state = row.review === "draft" ? "draft" : "open";
  return {
    // A GitLab namespace can repeat on another address, so its Project is part of the id.
    id:
      row.forge === undefined
        ? pullRequestListId(row.repositoryOwner, row.repositoryName, row.number)
        : `merge-request:${String(row.projectId)}:${row.repositoryOwner.toLowerCase()}/${row.repositoryName.toLowerCase()}!${String(row.number)}`,
    glyph: PULL_REQUEST_PRESENTATION[state].glyph,
    tone: status.tone,
    pullRequestState: state,
    label: status.word,
    title: row.title,
    meta: [
      row.repositoryName,
      { reference: pullRequestReference(row), state },
      ...(row.group === "waiting" ? [row.author] : []),
      compactRelativeTimeLabel(row.updatedAt, now),
    ],
    at: row.updatedAt,
    ...(status.tone === "neutral" ? {} : { trailing: status.word, trailingGlyph: status.glyph }),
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
      ? { shown: elapsedLabel(row.startedAt, now), spoken: "Working for" }
      : row.activeAt !== undefined
        ? { shown: compactRelativeTimeLabel(row.activeAt, now), spoken: "Last active" }
        : undefined;
  return {
    id: row.runId === undefined ? threadListId(row.threadId, row.mode) : `run:${row.runId}`,
    glyph: THREAD_STATUS_PRESENTATION.working.glyph,
    tone: THREAD_STATUS_PRESENTATION.working.tone,
    label: THREAD_STATUS_PRESENTATION.working.label,
    title: row.title,
    project: row.project,
    meta: [row.project?.name ?? "", row.host ?? ""],
    ...(row.step === undefined ? {} : { doing: row.step }),
    ...(since === undefined
      ? {}
      : { since: { shown: since.shown, spoken: `${since.spoken} ${since.shown}` } }),
    onOpen,
  };
}

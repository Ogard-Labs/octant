import type { GithubClient } from "@octant/client-runtime/github-client";
import type { CodeBoardCard, LinearIssueRow } from "@octant/contracts";
import { compactRelativeTimeLabel } from "../lib/relativeTime";
import { threadRowShortAge } from "../projects/threadRowShortAge";
import type { HomeListIssueState, HomeListRow, HomeListTone } from "./homeListModel";
import { threadListId } from "./homeListRows";
import {
  readIssuesAcrossRepositories,
  type RepositoryIssueRow,
} from "../github/readIssuesAcrossRepositories";

/**
 * The rows only a window with a GitHub or Linear connection, or a board of
 * threads, gives Home: open issues and the threads worth picking back up,
 * with the reads that fetch the issues. They load only with Home's page.
 */

export type HomeLinearIssueRow = LinearIssueRow & {
  readonly accountRef?: string;
  readonly workspaceLabel?: string;
  readonly isLegacyAccount?: boolean;
};

export interface ContinueBadge {
  readonly label: string;
  readonly tone: "running" | "done" | "open" | "waiting" | "quiet";
  readonly detail?: string;
}

/**
 * The badge names the thread's own state: running beats the board status.
 * The pull request is a fact beside the branch, not the badge, so a merged
 * thread and a merged pull request read as two things. Changed lines ride
 * along when the checkout has any.
 */
export function continueBadge(card: CodeBoardCard): ContinueBadge {
  const detail =
    card.changedFiles.kind === "observed" &&
    (card.changedFiles.insertions > 0 || card.changedFiles.deletions > 0)
      ? `+${String(card.changedFiles.insertions)} −${String(card.changedFiles.deletions)}`
      : undefined;
  const withDetail = (badge: Omit<ContinueBadge, "detail">): ContinueBadge =>
    detail === undefined ? badge : { ...badge, detail };
  if (card.executing) return withDetail({ label: "Running", tone: "running" });
  switch (card.status) {
    case "done":
      return withDetail({ label: "Done", tone: "done" });
    case "waiting":
      // A turn the agent finished and that waits for the person to confirm
      // reads Finished, as the board's reason for it does; Waiting stays for
      // a thread that waits on an answer or a decision.
      return withDetail({
        label: card.statusReason === "delivery-waiting" ? "Finished" : "Waiting",
        tone: "waiting",
      });
    case "in-progress":
      return withDetail({ label: "In progress", tone: "open" });
    case "ready":
      return withDetail({ label: "Ready", tone: "quiet" });
  }
}

const CONTINUE_TONES = {
  running: "progress",
  done: "positive",
  // The board's Waiting holds a recovering or interrupted thread as well as
  // one that asks, so it does not claim the person's amber.
  waiting: "neutral",
  open: "neutral",
  quiet: "neutral",
} as const satisfies Readonly<Record<string, HomeListTone>>;

/** A thread worth picking back up, with where it stands at the title's edge. */
export function continueListRow(input: {
  readonly card: CodeBoardCard;
  readonly badge: ContinueBadge;
  readonly projectName: string | undefined;
  readonly now: number;
  readonly onOpen: (() => void) | undefined;
  /**
   * When the thread last moved, as the window lists it; the board's own time
   * (its last turn alone) only for a thread the window does not list.
   */
  readonly at?: string | undefined;
}): HomeListRow {
  const { card } = input;
  const branch =
    card.worktree.kind === "available" && card.worktree.head.kind === "branch"
      ? card.worktree.head.name
      : "";
  const at = input.at ?? card.lastMeaningfulActivityAt;
  return {
    id: threadListId(String(card.threadId)),
    glyph: "thread",
    tone: CONTINUE_TONES[input.badge.tone],
    label: input.badge.label,
    title: card.title,
    meta: [
      input.projectName ?? "",
      branch,
      at === null ? "" : (threadRowShortAge(at, input.now) ?? ""),
    ],
    ...(at === null ? {} : { at }),
    trailing: input.badge.label,
    ...(input.onOpen === undefined ? {} : { onOpen: input.onOpen }),
  };
}

/** An open issue nobody has taken; picking it starts a thread from it. */
export function openIssueListRow(
  row: RepositoryIssueRow,
  now: number,
  onOpen: () => void,
): HomeListRow {
  const issueState =
    row.state === "open"
      ? "open"
      : row.stateReason === "duplicate"
        ? "not-planned"
        : (row.stateReason ?? "closed");
  return {
    id: `issue:${row.owner.toLowerCase()}/${row.name.toLowerCase()}#${String(row.number)}`,
    glyph: "issue",
    tone: "neutral",
    label: row.state === "open" ? "Open issue" : "Closed issue",
    title: row.title,
    meta: [
      row.name,
      { reference: `#${String(row.number)}`, state: issueState },
      compactRelativeTimeLabel(row.updatedAt, now),
    ],
    at: row.updatedAt,
    onOpen,
  };
}

function linearIssueState(type: string): HomeListIssueState {
  switch (type) {
    case "triage":
    case "backlog":
    case "unstarted":
    case "started":
      return "open";
    case "completed":
      return "completed";
    case "canceled":
    case "duplicate":
      return "not-planned";
    default:
      return "unknown";
  }
}

/**
 * An open Linear issue. Its id carries the account, so the same issue in two
 * connected workspaces is two rows, each naming its workspace.
 */
export function openLinearListRow(
  row: HomeLinearIssueRow,
  onOpen: (() => void) | undefined,
): HomeListRow {
  const issueState = linearIssueState(row.state.type);
  return {
    id:
      row.accountRef === undefined
        ? `linear:${String(row.id)}`
        : `linear:${row.accountRef}:${String(row.id)}`,
    glyph: "issue",
    tone: "neutral",
    label: issueState === "open" ? "Open issue" : "Issue",
    title: row.title,
    meta: [
      row.workspaceLabel ?? "",
      { reference: row.identifier, state: issueState },
      row.state.name,
    ],
    ...(onOpen === undefined ? {} : { onOpen }),
  };
}

/** No rows means the source was empty or off. An unread source cannot prove that. */
export async function readOpenGithubIssues(
  client: GithubClient | undefined,
): Promise<ReadonlyArray<RepositoryIssueRow> | undefined> {
  if (client === undefined) return [];
  try {
    const recents = await client.readCatalogue({ kind: "recent-repositories" });
    if (recents.kind !== "recent-repositories") return undefined;
    if (recents.rows.length === 0) return [];
    // "Nobody has picked up" is what the section promises, so the read
    // asks GitHub for unassigned issues rather than dropping the ones
    // assigned to this person after the fact.
    const result = await readIssuesAcrossRepositories(client, recents.rows, {
      state: "open",
      pageSize: 10,
      assignee: "none",
    });
    return result.rows.length === 0 && result.refused.length > 0 ? undefined : result.rows;
  } catch {
    return undefined;
  }
}

export async function readOpenLinear(
  load: (() => Promise<{ readonly rows: ReadonlyArray<HomeLinearIssueRow> }>) | undefined,
): Promise<ReadonlyArray<HomeLinearIssueRow> | undefined> {
  if (load === undefined) return [];
  try {
    return (await load()).rows;
  } catch {
    return undefined;
  }
}

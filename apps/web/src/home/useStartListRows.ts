import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { CodeBoardCard, LinearIssueRow, WorkBoardCard } from "@octant/contracts";
import { threadBoardGroup } from "@octant/domain/thread-board-policy";
import type { StatusPresentation } from "@octant/theme/status-presentation";
import { WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import { compactRelativeTimeLabel } from "../lib/relativeTime";
import { threadRowShortAge } from "../projects/threadRowShortAge";
import type { HomeListIssueState, HomeListRow, HomeRowProject } from "./homeListModel";
import { threadListId } from "./homeListRows";
import {
  readIssuesAcrossRepositories,
  type RepositoryIssueRow,
} from "@octant/client-runtime/github-issues-across-repositories";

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

/**
 * Where a thread stands, in the group the Board files it under: running beats
 * the board status. The pull request is a fact beside the branch, so a
 * settled thread and a merged pull request read as two things.
 */
export function continueState(
  card: Pick<CodeBoardCard | WorkBoardCard, "executing" | "status" | "statusReason"> &
    Pick<Partial<CodeBoardCard>, "waitingForAgents">,
): StatusPresentation {
  if (card.executing) return WORK_GROUP_PRESENTATION.working;
  return WORK_GROUP_PRESENTATION[
    threadBoardGroup({
      status: card.status,
      reason: card.statusReason,
      waitingForAgents: card.waitingForAgents,
    })
  ];
}

/** A thread worth picking back up, with where it stands at the title's edge. */
export function continueListRow(input: {
  readonly card: CodeBoardCard | WorkBoardCard;
  readonly state: StatusPresentation;
  readonly project: HomeRowProject | undefined;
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
    "worktree" in card && card.worktree.kind === "available" && card.worktree.head.kind === "branch"
      ? card.worktree.head.name
      : "";
  const at = input.at ?? card.lastMeaningfulActivityAt;
  return {
    id: threadListId(
      String(card.threadId),
      "binding" in card ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout,
    ),
    glyph: "thread",
    tone: input.state.tone,
    label: input.state.label,
    title: card.title,
    project: input.project,
    meta: [
      input.project?.name ?? "",
      branch,
      at === null ? "" : (threadRowShortAge(at, input.now) ?? ""),
    ],
    ...(at === null ? {} : { at }),
    trailing: input.state.label,
    trailingGlyph: input.state.glyph,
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

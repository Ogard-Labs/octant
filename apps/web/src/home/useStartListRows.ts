import type { GithubClient } from "@octant/client-runtime/github-client";
import type {
  CodeBoardCard,
  CodeThreadId,
  GithubAssignedWorkItem,
  LinearIssueRow,
  ProjectId,
} from "@octant/contracts";
import { useEffect, useMemo, useState } from "react";
import type { ContinueCards } from "../code/useContinueCards";
import { compactRelativeTimeLabel } from "../lib/relativeTime";
import type { HomeListRead } from "./homeCards";
import type { HomeListRow, HomeListSectionId, HomeListTone } from "./homeListModel";
import { pullRequestListId, threadListId } from "./homeListRows";
import {
  DEFAULT_ISSUE_SORT,
  readIssuesAcrossRepositories,
  sortIssueRows,
  type RepositoryIssueRow,
} from "../github/readIssuesAcrossRepositories";

/**
 * The rows only a start screen with a GitHub or Linear connection, or a board
 * of threads, can add to the list: what is assigned to the person and the
 * threads worth picking back up. They are not cards in the registry, so
 * Customize does not list them, and they read when the screen mounts.
 *
 * Their row builders live here rather than with the cards' in homeListRows:
 * the cards are built with the window, so what they import is start-up code,
 * and these load only with Home's page.
 */

/** What an assigned GitHub item is, as a row under the section it belongs to. */
export function assignedGithubListRow(
  item: GithubAssignedWorkItem,
  now: number,
  onOpen: () => void,
): HomeListRow {
  const section: HomeListSectionId =
    item.category === "pull-request" ? "your-pull-requests" : "needs-you";
  const reference = [item.name, `#${String(item.number)}`];
  const age = compactRelativeTimeLabel(item.updatedAt, now);
  if (item.category === "issue") {
    return {
      id: `issue:${item.owner.toLowerCase()}/${item.name.toLowerCase()}#${String(item.number)}`,
      section,
      glyph: "issue",
      tone: "neutral",
      label: "Assigned issue",
      title: item.title,
      meta: [...reference, age],
      at: item.updatedAt,
      onOpen,
    };
  }
  return {
    id: pullRequestListId(item.owner, item.name, item.number),
    section,
    glyph: "pull-request",
    tone: "neutral",
    label: item.category === "review-request" ? "Review requested" : "Open",
    title: item.title,
    meta: [...reference, ...(item.category === "review-request" ? [item.author] : []), age],
    at: item.updatedAt,
    onOpen,
  };
}

export type HomeLinearIssueRow = LinearIssueRow & {
  readonly accountRef?: string;
  readonly workspaceLabel?: string;
  readonly isLegacyAccount?: boolean;
};

export function assignedLinearListRow(row: HomeLinearIssueRow, onOpen: (() => void) | undefined) {
  return {
    id:
      row.accountRef === undefined
        ? `linear:${String(row.id)}`
        : `linear:${row.accountRef}:${String(row.id)}`,
    section: "needs-you",
    glyph: "issue",
    tone: "neutral",
    label: "Assigned issue",
    title: row.title,
    meta: [
      ...(row.workspaceLabel === undefined ? [] : [row.workspaceLabel]),
      row.identifier,
      row.state.name,
    ],
    ...(onOpen === undefined ? {} : { onOpen }),
  } satisfies HomeListRow;
}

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
      return withDetail({ label: "Waiting", tone: "waiting" });
    case "in-progress":
      return withDetail({ label: "In progress", tone: "open" });
    case "ready":
      return withDetail({ label: "Ready", tone: "quiet" });
  }
}

const CONTINUE_TONES = {
  running: "running",
  done: "positive",
  waiting: "warning",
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
}): HomeListRow {
  const { card } = input;
  const branch =
    card.worktree.kind === "available" && card.worktree.head.kind === "branch"
      ? card.worktree.head.name
      : "";
  const at = card.lastMeaningfulActivityAt;
  return {
    id: threadListId(String(card.threadId)),
    section: "continue",
    glyph: "thread",
    tone: CONTINUE_TONES[input.badge.tone],
    label: input.badge.label,
    title: card.title,
    meta: [
      input.projectName ?? "",
      branch,
      at === null ? "" : compactRelativeTimeLabel(at, input.now),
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
  return {
    id: `issue:${row.owner.toLowerCase()}/${row.name.toLowerCase()}#${String(row.number)}`,
    section: "open-issues",
    glyph: "issue",
    tone: "neutral",
    label: "Open issue",
    title: row.title,
    meta: [row.name, `#${String(row.number)}`, compactRelativeTimeLabel(row.updatedAt, now)],
    at: row.updatedAt,
    onOpen,
  };
}

export function openLinearListRow(
  row: HomeLinearIssueRow,
  onOpen: (() => void) | undefined,
): HomeListRow {
  return {
    ...assignedLinearListRow(row, onOpen),
    section: "open-issues",
    label: "Open issue",
  };
}

type AssignedRead =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | {
      readonly kind: "ready";
      /** False when GitHub is not connected here, so only Linear answered. */
      readonly githubRead: boolean;
      readonly github: ReadonlyArray<GithubAssignedWorkItem>;
      readonly linear: ReadonlyArray<HomeLinearIssueRow>;
    };

export interface AssignedWorkSource {
  readonly githubClient?: GithubClient | undefined;
  readonly loadAssignedLinearIssues?:
    | (() => Promise<{ readonly rows: ReadonlyArray<HomeLinearIssueRow> }>)
    | undefined;
  readonly onPickGithub: (item: GithubAssignedWorkItem) => void;
  readonly onPickLinear?: ((row: HomeLinearIssueRow) => void) | undefined;
  readonly onOpenInbox?: (() => void) | undefined;
}

/**
 * Issues and pull requests assigned to the person, and their Linear issues. A
 * review request and an assigned issue wait on the person, so they sit under
 * Needs you; the person's own pull requests sit under Your pull requests. A
 * source that is not connected adds nothing, and one that fails says so only
 * when nothing else is on the list.
 */
export function useAssignedWorkRows(source: AssignedWorkSource): HomeListRead {
  const { githubClient, loadAssignedLinearIssues } = source;
  const [read, setRead] = useState<AssignedRead>({ kind: "loading" });
  useEffect(() => {
    let cancelled = false;
    // A later read keeps the answer already drawn until the fresh one lands.
    setRead((previous) => (previous.kind === "ready" ? previous : { kind: "loading" }));
    void (async () => {
      const [github, linear] = await Promise.all([
        readAssignedGithub(githubClient),
        readAssignedLinear(loadAssignedLinearIssues),
      ]);
      if (cancelled) return;
      if (github.kind === "failed" && linear.length === 0) {
        setRead({ kind: "failed", message: github.message });
        return;
      }
      setRead({
        kind: "ready",
        githubRead: github.kind === "ready",
        github: github.kind === "ready" ? github.items : [],
        linear,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [githubClient, loadAssignedLinearIssues]);
  const { onPickGithub, onPickLinear, onOpenInbox } = source;
  return useMemo((): HomeListRead => {
    if (read.kind === "loading") return { status: "loading" };
    if (read.kind === "failed") {
      return { status: "ready", rows: [], caveat: { text: read.message } };
    }
    const now = Date.now();
    return {
      status: "ready",
      ...(read.githubRead ? { readsGithubAccount: true as const } : {}),
      ...(onOpenInbox === undefined
        ? {}
        : { seeAll: { "needs-you": { label: "See all", onSelect: onOpenInbox } } }),
      rows: [
        ...read.github.map((item) => assignedGithubListRow(item, now, () => onPickGithub(item))),
        ...read.linear.map((row) =>
          assignedLinearListRow(
            row,
            onPickLinear === undefined ? undefined : () => onPickLinear(row),
          ),
        ),
      ],
    };
  }, [read, onPickGithub, onPickLinear, onOpenInbox]);
}

export interface ContinueSource {
  readonly continueCards?: ContinueCards | undefined;
  readonly projectNames?: ReadonlyMap<string, string> | undefined;
  readonly onOpenThread?:
    | ((target: { readonly threadId: CodeThreadId; readonly projectId: ProjectId }) => void)
    | undefined;
}

/** The threads the board says to pick back up, with where each one stands. */
export function useContinueRows(source: ContinueSource): HomeListRead {
  const { continueCards, projectNames, onOpenThread } = source;
  return useMemo((): HomeListRead => {
    if (continueCards?.kind === "loading") return { status: "loading" };
    if (continueCards === undefined || continueCards.kind !== "ready") {
      return { status: "ready", rows: [] };
    }
    const now = Date.now();
    return {
      status: "ready",
      rows: continueCards.cards.map((card) =>
        continueListRow({
          card,
          badge: continueBadge(card),
          projectName: projectNames?.get(String(card.projectId)),
          now,
          onOpen:
            onOpenThread === undefined
              ? undefined
              : () => onOpenThread({ threadId: card.threadId, projectId: card.projectId }),
        }),
      ),
    };
  }, [continueCards, projectNames, onOpenThread]);
}

export interface RecentThreadSource {
  readonly id: string;
  readonly title: string;
  readonly detail?: string | undefined;
  readonly onOpen: () => void;
}

/** Chat's and Work's latest threads, as the Continue section of the list. */
export function recentThreadRows(
  threads: ReadonlyArray<RecentThreadSource>,
): ReadonlyArray<HomeListRow> {
  return threads.map((thread) => ({
    id: threadListId(thread.id),
    section: "continue" as const,
    glyph: "thread" as const,
    tone: "neutral" as const,
    label: "Thread",
    title: thread.title,
    meta: thread.detail === undefined ? [] : [thread.detail],
    onOpen: thread.onOpen,
  }));
}

async function readAssignedGithub(
  client: GithubClient | undefined,
): Promise<
  | { readonly kind: "ready"; readonly items: ReadonlyArray<GithubAssignedWorkItem> }
  | { readonly kind: "hidden" }
  | { readonly kind: "failed"; readonly message: string }
> {
  if (client === undefined) return { kind: "hidden" };
  try {
    const response = await client.readCatalogue({ kind: "assigned-work" });
    if (response.kind === "assigned-work") {
      return {
        kind: "ready",
        items: [...response.page.items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      };
    }
    if (response.kind === "unavailable") return { kind: "hidden" };
    return {
      kind: "failed",
      message: "GitHub returned a response Octant could not read. Refresh to try again.",
    };
  } catch (error) {
    return {
      kind: "failed",
      message:
        error instanceof Error && error.message !== ""
          ? error.message
          : "GitHub could not be reached. Refresh to try again.",
    };
  }
}

async function readAssignedLinear(
  load: AssignedWorkSource["loadAssignedLinearIssues"],
): Promise<ReadonlyArray<HomeLinearIssueRow>> {
  if (load === undefined) return [];
  try {
    return (await load()).rows;
  } catch {
    return [];
  }
}

const FRESH_ISSUE_LIMIT = 5;

export interface OpenIssuesSource {
  readonly githubClient?: GithubClient | undefined;
  readonly loadOpenLinearIssues?:
    | (() => Promise<{ readonly rows: ReadonlyArray<HomeLinearIssueRow> }>)
    | undefined;
  readonly onPickIssue: (row: RepositoryIssueRow) => void;
  readonly onPickLinear?: ((row: HomeLinearIssueRow) => void) | undefined;
  readonly onOpenIssues?: (() => void) | undefined;
}

/**
 * Open issues nobody has been assigned, from the recent repositories and Linear.
 * The newest are chosen before the limit, because the reads land in whatever
 * order the repositories answer and taking the first few would drop a slow
 * repository's fresher issues. An issue already assigned to the person is
 * dropped by the list, which gives it to Needs you first.
 */
export function useOpenIssueRows(source: OpenIssuesSource): HomeListRead {
  const { githubClient, loadOpenLinearIssues } = source;
  const [read, setRead] = useState<
    | { readonly kind: "loading" }
    | {
        readonly kind: "ready";
        readonly rows: ReadonlyArray<RepositoryIssueRow>;
        readonly linear: ReadonlyArray<HomeLinearIssueRow>;
      }
  >({ kind: "loading" });
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [rows, linear] = await Promise.all([
        readOpenGithubIssues(githubClient),
        readOpenLinear(loadOpenLinearIssues),
      ]);
      if (!cancelled) setRead({ kind: "ready", rows, linear });
    })();
    return () => {
      cancelled = true;
    };
  }, [githubClient, loadOpenLinearIssues]);
  const { onPickIssue, onPickLinear, onOpenIssues } = source;
  return useMemo((): HomeListRead => {
    if (read.kind === "loading") return { status: "loading" };
    const now = Date.now();
    return {
      status: "ready",
      ...(onOpenIssues === undefined
        ? {}
        : { seeAll: { "open-issues": { label: "See all", onSelect: onOpenIssues } } }),
      rows: [
        ...sortIssueRows(read.rows, DEFAULT_ISSUE_SORT).map((row) =>
          openIssueListRow(row, now, () => onPickIssue(row)),
        ),
        ...read.linear.map((row) =>
          openLinearListRow(row, onPickLinear === undefined ? undefined : () => onPickLinear(row)),
        ),
      ].slice(0, FRESH_ISSUE_LIMIT + 4),
    };
  }, [read, onPickIssue, onPickLinear, onOpenIssues]);
}

export async function readOpenGithubIssues(
  client: GithubClient | undefined,
): Promise<ReadonlyArray<RepositoryIssueRow>> {
  if (client === undefined) return [];
  try {
    const recents = await client.readCatalogue({ kind: "recent-repositories" });
    if (recents.kind !== "recent-repositories" || recents.rows.length === 0) return [];
    // "Nobody has picked up" is what the section promises, so the read
    // asks GitHub for unassigned issues rather than dropping the ones
    // assigned to this person after the fact.
    const result = await readIssuesAcrossRepositories(client, recents.rows, {
      state: "open",
      pageSize: 10,
      assignee: "none",
    });
    return result.rows;
  } catch {
    // A refused catalogue leaves GitHub out of the section; the Issues
    // surface explains the refusal in its own words.
    return [];
  }
}

export async function readOpenLinear(
  load: OpenIssuesSource["loadOpenLinearIssues"],
): Promise<ReadonlyArray<HomeLinearIssueRow>> {
  if (load === undefined) return [];
  try {
    return (await load()).rows;
  } catch {
    return [];
  }
}

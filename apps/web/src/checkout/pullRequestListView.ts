import type { CodeProjectPullRequestFreshness, CodeProjectPullRequestRow } from "@octant/contracts";
import { pullRequestRowStateMark } from "./pullRequestState";

/**
 * The page's ordering and narrowing of the cached rows. Newest and Oldest order
 * by when the pull request was opened; a row without that time (a snapshot from
 * before it was recorded, or a pull request known only from a thread) cannot be
 * placed by it, so it goes last under both, in update order.
 */
export type PullRequestSort = "updated" | "stalest" | "newest" | "oldest" | "repository";
export type PullRequestStateFilter = "any" | "open" | "draft" | "needs-me";
export type PullRequestReviewFilter = "any" | "approved" | "changes-requested" | "needs-review";
export type PullRequestChecksFilter = "any" | "passing" | "failing" | "pending";

export type PullRequestInvolvementFilter = "any" | "involving-me" | "review-requested" | "authored";

export interface PullRequestFilters {
  readonly state: PullRequestStateFilter;
  readonly involvement: PullRequestInvolvementFilter;
  readonly review: PullRequestReviewFilter;
  readonly checks: PullRequestChecksFilter;
}

export const NO_PULL_REQUEST_FILTERS: PullRequestFilters = {
  state: "any",
  involvement: "any",
  review: "any",
  checks: "any",
};

export const PULL_REQUEST_SORT_OPTIONS: ReadonlyArray<{
  readonly value: PullRequestSort;
  readonly label: string;
}> = [
  { value: "updated", label: "Recently updated" },
  { value: "stalest", label: "Least recently updated" },
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "repository", label: "Repository" },
];

export const PULL_REQUEST_STATE_OPTIONS: ReadonlyArray<{
  readonly value: PullRequestStateFilter;
  readonly label: string;
}> = [
  { value: "any", label: "Any state" },
  { value: "open", label: "Open" },
  { value: "draft", label: "Draft" },
  { value: "needs-me", label: "Needs me" },
];

/**
 * Who a pull request involves. The rows know the author and who was asked to
 * review, so those are the questions the list can answer; assignees and
 * labels are not on a row and are not offered.
 */
export const PULL_REQUEST_INVOLVEMENT_OPTIONS: ReadonlyArray<{
  readonly value: PullRequestInvolvementFilter;
  readonly label: string;
}> = [
  { value: "any", label: "Anyone" },
  { value: "involving-me", label: "Involving me" },
  { value: "review-requested", label: "Review requested" },
  { value: "authored", label: "Authored by me" },
];

export const PULL_REQUEST_REVIEW_OPTIONS: ReadonlyArray<{
  readonly value: PullRequestReviewFilter;
  readonly label: string;
}> = [
  { value: "any", label: "Any review" },
  { value: "needs-review", label: "Needs review" },
  { value: "changes-requested", label: "Changes requested" },
  { value: "approved", label: "Approved" },
];

export const PULL_REQUEST_CHECKS_OPTIONS: ReadonlyArray<{
  readonly value: PullRequestChecksFilter;
  readonly label: string;
}> = [
  { value: "any", label: "Any checks" },
  { value: "passing", label: "Checks passing" },
  { value: "failing", label: "Checks failing" },
  { value: "pending", label: "Checks pending" },
];

export function activeFilterCount(filters: PullRequestFilters): number {
  return (
    (filters.state === "any" ? 0 : 1) +
    (filters.involvement === "any" ? 0 : 1) +
    (filters.review === "any" ? 0 : 1) +
    (filters.checks === "any" ? 0 : 1)
  );
}

function timeOf(row: CodeProjectPullRequestRow): number {
  const parsed = Date.parse(row.updatedAt);
  return Number.isFinite(parsed) ? parsed : 0;
}

function createdTimeOf(row: CodeProjectPullRequestRow): number | undefined {
  if (row.createdAt === undefined) return undefined;
  const parsed = Date.parse(row.createdAt);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function repositoryName(row: CodeProjectPullRequestRow): string {
  return `${row.repositoryOwner}/${row.repositoryName}`;
}

/** The name the Repository control lists and the window remembers. */
export const pullRequestRepository = repositoryName;

/** What a pull request's own page read of it last, and when. */
export interface PullRequestOwnReading {
  readonly key: string;
  readonly state: "open" | "merged" | "closed";
  readonly readAt: string;
}

/**
 * The row of the pull request open beside the list, once the list has let it
 * go. Its own page says what became of it: that it ended, or anything it read
 * after the list did. Until then its state is unknown, never the open it was.
 * A Project whose sign-in is gone keeps nothing of its private pull requests.
 */
export function departedPullRequestRow(
  row: CodeProjectPullRequestRow,
  listed: CodeProjectPullRequestFreshness,
  own: PullRequestOwnReading | undefined,
): CodeProjectPullRequestRow | undefined {
  if (listed.staleReason === "disconnected" || listed.staleReason === "github-signed-out") {
    return undefined;
  }
  const says =
    own !== undefined &&
    (own.state !== "open" || own.readAt >= (listed.lastSuccessfulRefreshAt ?? ""));
  return { ...row, state: says ? own.state : "unknown" };
}

export interface PullRequestRepositoryOption {
  readonly key: string;
  readonly count: number;
}

/**
 * Every repository the rows span with how many rows each holds, in name order.
 * The count is of the rows handed in, so the menu says what choosing a
 * repository alone would leave in the list under the other choices.
 */
export function repositoryOptions(
  rows: ReadonlyArray<CodeProjectPullRequestRow>,
  known: ReadonlyArray<string> = [],
): ReadonlyArray<PullRequestRepositoryOption> {
  const counts = new Map<string, number>(known.map((key) => [key, 0]));
  for (const row of rows)
    counts.set(repositoryName(row), (counts.get(repositoryName(row)) ?? 0) + 1);
  return [...counts]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => a.key.localeCompare(b.key, undefined, { sensitivity: "base" }));
}

/** No choice is all repositories: an empty selection narrows nothing. */
export function filterByRepositories(
  rows: ReadonlyArray<CodeProjectPullRequestRow>,
  repositories: ReadonlyArray<string>,
): ReadonlyArray<CodeProjectPullRequestRow> {
  if (repositories.length === 0) return rows;
  return rows.filter((row) => repositories.includes(repositoryName(row)));
}

/** The words the filters on the list are named by, for an empty list to say what is narrowing it. */
export function activeFilterNames(
  filters: PullRequestFilters,
  repositories: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const label = (
    options: ReadonlyArray<{ readonly value: string; readonly label: string }>,
    value: string,
  ) => options.find((option) => option.value === value)?.label ?? value;
  return [
    ...(filters.state === "any" ? [] : [label(PULL_REQUEST_STATE_OPTIONS, filters.state)]),
    ...(filters.involvement === "any"
      ? []
      : [label(PULL_REQUEST_INVOLVEMENT_OPTIONS, filters.involvement)]),
    ...(filters.review === "any" ? [] : [label(PULL_REQUEST_REVIEW_OPTIONS, filters.review)]),
    ...(filters.checks === "any" ? [] : [label(PULL_REQUEST_CHECKS_OPTIONS, filters.checks)]),
    ...(repositories.length === 0
      ? []
      : [
          repositories.length === 1
            ? (repositories[0] ?? "")
            : `${String(repositories.length)} repositories`,
        ]),
  ];
}

export function sortPullRequests(
  rows: ReadonlyArray<CodeProjectPullRequestRow>,
  sort: PullRequestSort,
): ReadonlyArray<CodeProjectPullRequestRow> {
  const newestFirst = (a: CodeProjectPullRequestRow, b: CodeProjectPullRequestRow) =>
    timeOf(b) - timeOf(a) || b.number - a.number;
  const copy = [...rows];
  if (sort === "stalest") return copy.sort((a, b) => -newestFirst(a, b));
  if (sort === "newest" || sort === "oldest") {
    const direction = sort === "newest" ? -1 : 1;
    return copy.sort((a, b) => {
      const createdA = createdTimeOf(a);
      const createdB = createdTimeOf(b);
      if (createdA === undefined || createdB === undefined) {
        return Number(createdA === undefined) - Number(createdB === undefined) || newestFirst(a, b);
      }
      return direction * (createdA - createdB) || newestFirst(a, b);
    });
  }
  if (sort === "repository") {
    return copy.sort(
      (a, b) =>
        repositoryName(a).localeCompare(repositoryName(b), undefined, { sensitivity: "base" }) ||
        newestFirst(a, b),
    );
  }
  return copy.sort(newestFirst);
}

function sameLogin(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** What the watch over an open request waits for. One that has ended waits for nothing. */
export function babysitProgress(row: CodeProjectPullRequestRow) {
  const watch = row.babysit;
  if (!watch || row.state === "merged" || row.state === "closed") return undefined;
  const statuses = {
    checking: "Checking readiness",
    connection: "Waiting for connection",
    draft: "Waiting for draft to be marked ready",
    approval: "Waiting for approval",
    label: `Waiting for label ${watch.requiredLabel ?? ""}`.trim(),
    checks: "Waiting for checks",
    "repair-check": "CI needs a fix",
    "outside-review": "Review thread needs a person",
    "repair-review": "Review feedback to address",
    "repair-branch": "Branch needs an update",
    repository: "Waiting for repository rules",
    ready: `Ready at ${watch.readyHeadSha?.slice(0, 12) ?? "observed head"}`,
    "needs-help": "Repair needs your help",
    "feedback-limit": "Feedback turn limit reached",
    "attempt-limit": "Repair limit reached",
    "thread-unavailable": "Repairing thread unavailable",
    "authority-lost": "Watch access lost",
  };
  const owner = row.linkedThreads.find(
    (thread) => String(thread.threadId) === String(watch.threadId),
  )?.title;
  const budget =
    watch.feedbackTurns !== undefined && watch.feedbackLimit !== undefined
      ? `${watch.feedbackTurns} of ${watch.feedbackLimit} feedback turns`
      : undefined;
  return [watch.blockerDetail ?? statuses[watch.status], owner, budget].filter(Boolean).join(" · ");
}

export function filterPullRequests(
  rows: ReadonlyArray<CodeProjectPullRequestRow>,
  filters: PullRequestFilters,
  /** The signed-in GitHub login; without it the involvement choice narrows nothing. */
  defaultLogin?: string,
  projectLogins?: ReadonlyMap<string, string>,
): ReadonlyArray<CodeProjectPullRequestRow> {
  return rows.filter((row) => {
    const viewerLogin = projectLogins?.get(String(row.projectId)) ?? defaultLogin;
    if (filters.involvement !== "any" && viewerLogin !== undefined && viewerLogin !== "") {
      const authored = sameLogin(row.author, viewerLogin);
      const asked = (row.reviewRequestedFrom ?? []).some((login) => sameLogin(login, viewerLogin));
      if (filters.involvement === "authored" && !authored) return false;
      if (filters.involvement === "review-requested" && !asked) return false;
      if (filters.involvement === "involving-me" && !authored && !asked) return false;
    }
    if (
      filters.state === "needs-me" &&
      !(
        row.babysit &&
        [
          "outside-review",
          "draft",
          "approval",
          "label",
          "ready",
          "attempt-limit",
          "feedback-limit",
          "needs-help",
          "thread-unavailable",
          "authority-lost",
        ].includes(row.babysit.status)
      )
    )
      return false;
    if (filters.state === "draft" && !row.draft) return false;
    if (filters.state === "open" && row.draft) return false;
    if (filters.review === "needs-review" && row.review !== "pending" && row.review !== "none") {
      return false;
    }
    if (
      (filters.review === "approved" || filters.review === "changes-requested") &&
      row.review !== filters.review
    ) {
      return false;
    }
    if (filters.checks !== "any" && row.checks !== filters.checks) return false;
    return true;
  });
}

export interface PullRequestRepositoryGroup {
  readonly key: string;
  readonly projectId: CodeProjectPullRequestRow["projectId"];
  readonly owner: string;
  readonly name: string;
  readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
}

export interface PullRequestCategoryGroup {
  readonly id: "pinned" | "needs-review" | "authored" | "other";
  readonly title: string;
  readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
}

/**
 * Splits a flat pull-request list into scannable collapsible sections when the
 * person has pinned rows or a signed-in GitHub login differentiates reviews and
 * authored pull requests from everything else. Stacked pull requests are
 * categorized as an atomic unit (keeping layers together, bottom first) using
 * the highest-priority section among their layers (`pinned` > `needs-review` >
 * `authored` > `other`).
 */
export function groupPullRequestsByCategory(
  rows: ReadonlyArray<CodeProjectPullRequestRow>,
  options: {
    readonly pinnedKeys: ReadonlySet<string>;
    readonly keyOf: (row: CodeProjectPullRequestRow) => string;
    readonly viewerLogin?: string;
    readonly projectLogins?: ReadonlyMap<string, string>;
    readonly stacks?: ReadonlyArray<ReadonlyArray<CodeProjectPullRequestRow>>;
  },
): ReadonlyArray<PullRequestCategoryGroup> {
  const viewerFor = (row: CodeProjectPullRequestRow) =>
    options.projectLogins?.get(String(row.projectId)) ?? options.viewerLogin?.trim() ?? "";
  const stackOf = new Map(
    (options.stacks ?? []).flatMap((stack) => stack.map((row) => [row, stack] as const)),
  );
  const shown = new Set(rows);
  const placed = new Set<CodeProjectPullRequestRow>();
  const units: Array<ReadonlyArray<CodeProjectPullRequestRow>> = [];
  for (const row of rows) {
    if (placed.has(row)) continue;
    const layers = (stackOf.get(row) ?? [row]).filter((layer) => shown.has(layer));
    for (const layer of layers) placed.add(layer);
    if (layers.length > 0) units.push(layers);
  }

  const pinned: CodeProjectPullRequestRow[] = [];
  const needsReview: CodeProjectPullRequestRow[] = [];
  const authored: CodeProjectPullRequestRow[] = [];
  const other: CodeProjectPullRequestRow[] = [];
  for (const unit of units) {
    if (unit.some((row) => options.pinnedKeys.has(options.keyOf(row)))) {
      pinned.push(...unit);
      continue;
    }
    if (options.viewerLogin || options.projectLogins?.size) {
      const wantsReview = unit.some((row) => {
        const viewer = viewerFor(row);
        if (!viewer) return false;
        const requested = (row.reviewRequestedFrom ?? []).some((login) => sameLogin(login, viewer));
        const isAuthor = sameLogin(row.author, viewer);
        return requested || (isAuthor && row.review === "changes-requested");
      });
      if (wantsReview) {
        needsReview.push(...unit);
        continue;
      }
      if (unit.some((row) => viewerFor(row) && sameLogin(row.author, viewerFor(row)))) {
        authored.push(...unit);
        continue;
      }
    }
    other.push(...unit);
  }
  const groups: PullRequestCategoryGroup[] = [];
  if (pinned.length > 0) groups.push({ id: "pinned", title: "Pinned", rows: pinned });
  if (needsReview.length > 0) {
    groups.push({ id: "needs-review", title: "Needs your review", rows: needsReview });
  }
  if (authored.length > 0) {
    groups.push({ id: "authored", title: "Your pull requests", rows: authored });
  }
  if (other.length > 0) groups.push({ id: "other", title: "Other open", rows: other });
  return groups;
}

/** Groups keep the order their first row has in the (already sorted) list. */
export function groupPullRequestsByRepository(
  rows: ReadonlyArray<CodeProjectPullRequestRow>,
): ReadonlyArray<PullRequestRepositoryGroup> {
  const groups: Array<{
    key: string;
    projectId: CodeProjectPullRequestRow["projectId"];
    owner: string;
    name: string;
    rows: CodeProjectPullRequestRow[];
  }> = [];
  for (const row of rows) {
    const key = `${String(row.projectId)}:${repositoryName(row)}`;
    const existing = groups.find((group) => group.key === key);
    if (existing === undefined) {
      groups.push({
        key,
        projectId: row.projectId,
        owner: row.repositoryOwner,
        name: row.repositoryName,
        rows: [row],
      });
    } else {
      existing.rows.push(row);
    }
  }
  return groups;
}

/**
 * What is holding this pull request up, if anything.
 *
 * Every fact used to carry its own colour, so one row could show a red
 * "Checks failing", an amber "Review pending" and a green "Mergeable" at once
 * and contradict itself at a glance. Only the one that actually blocks the
 * merge is named, and only a failure is coloured: checks still running and a
 * review nobody has given yet wait on someone else, so they stay neutral.
 */
export function blockingFact(
  row: CodeProjectPullRequestRow,
): "mergeability" | "checks" | "review" | undefined {
  if (row.mergeability === "conflicting") return "mergeability";
  if (row.checks === "failing") return "checks";
  if (row.review === "changes-requested") return "review";
  if (row.checks === "pending") return "checks";
  if (row.review === "pending") return "review";
  return undefined;
}

export interface PullRequestAttention {
  readonly label: string;
  readonly tone: "negative" | "neutral";
}

/**
 * The one thing a row's trailing edge says. A draft is not a candidate for the
 * merge whatever else is true of it, so it comes first.
 */
export function pullRequestAttention(
  row: CodeProjectPullRequestRow,
): PullRequestAttention | undefined {
  if (row.draft) return { label: "Draft", tone: "neutral" };
  const fact = blockingFact(row);
  if (fact === "mergeability") return { label: "Conflicts", tone: "negative" };
  if (fact === "checks") {
    // GitLab's checks are one pipeline's jobs, and GitLab calls them that.
    const checks = row.forge === "gitlab" ? "Pipeline" : "Checks";
    return row.checks === "failing"
      ? { label: `${checks} failing`, tone: "negative" }
      : { label: `${checks} pending`, tone: "neutral" };
  }
  if (fact === "review") {
    return row.review === "changes-requested"
      ? { label: "Changes requested", tone: "negative" }
      : { label: "Review pending", tone: "neutral" };
  }
  return undefined;
}

/** An open row's checks, in the words the filter uses. */
export function pullRequestChecksChip(row: CodeProjectPullRequestRow): {
  readonly label: string;
  readonly tone: "positive" | "negative" | "neutral";
  readonly state?: "success" | "failure" | "pending";
} {
  // GitLab runs one pipeline per merge request, and calls it that.
  const checks = row.forge === "gitlab" ? "Pipeline" : "Checks";
  if (row.checks === "passing") {
    return { label: `${checks} passing`, tone: "positive", state: "success" };
  }
  if (row.checks === "failing") {
    return { label: `${checks} failing`, tone: "negative", state: "failure" };
  }
  if (row.checks === "pending") {
    return { label: `${checks} pending`, tone: "neutral", state: "pending" };
  }
  return { label: row.forge === "gitlab" ? "No pipeline" : "No checks", tone: "neutral" };
}

/**
 * What a row says beside its checks: a conflict first, because nothing merges
 * over one, then what the reviewers answered. A draft waits on no reviewer.
 */
export function pullRequestReviewFact(row: CodeProjectPullRequestRow):
  | {
      readonly label: string;
      readonly tone: "negative" | "neutral";
    }
  | undefined {
  if (row.mergeability === "conflicting") return { label: "Conflicts", tone: "negative" };
  if (row.review === "changes-requested") return { label: "Changes requested", tone: "negative" };
  if (row.review === "approved") return { label: "Approved", tone: "neutral" };
  if (row.review === "pending" && !row.draft) return { label: "Review pending", tone: "neutral" };
  return undefined;
}

export function reviewCopy(review: CodeProjectPullRequestRow["review"]): string {
  if (review === "changes-requested") return "changes requested";
  // The raw value reads as "Review none", which is not a sentence about a
  // pull request nobody has looked at yet.
  if (review === "none") return "not started";
  return review;
}

export function mergeabilityCopy(value: CodeProjectPullRequestRow["mergeability"]): string {
  if (value === "mergeable") return "Mergeable";
  if (value === "conflicting") return "Conflicts";
  return "Mergeability unknown";
}

export { pullRequestReference, pullRequestLabel } from "./projectPullRequestKey";

/**
 * Every fact the one-word summary leaves out, for a tooltip and for a screen
 * reader. Only an open one waits on its checks and its review.
 */
export function pullRequestStatusParts(row: CodeProjectPullRequestRow) {
  if (row.state !== "open") {
    return [
      {
        text: `${pullRequestRowStateMark(row).label}.`,
        attributes: { "data-forge-state": row.state },
      },
    ];
  }
  return [
    ...(row.draft ? [{ text: "Draft.", attributes: { "data-forge-state": "draft" } }] : []),
    {
      // GitLab runs one pipeline per merge request, and calls it that.
      text: `${row.forge === "gitlab" ? "Pipeline" : "Checks"} ${row.checks}.`,
      attributes: { "data-checks": row.checks },
    },
    { text: `Review ${reviewCopy(row.review)}.`, attributes: { "data-review": row.review } },
    {
      text: `${mergeabilityCopy(row.mergeability)}.`,
      attributes: { "data-mergeability": row.mergeability },
    },
  ];
}

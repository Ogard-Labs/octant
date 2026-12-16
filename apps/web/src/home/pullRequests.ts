import type {
  CodeProjectPullRequestChecksSummary,
  CodeProjectPullRequestForge,
  CodeProjectPullRequestFreshness,
  CodeProjectPullRequestQuery,
  CodeProjectPullRequestRow,
  CodeProjectPullRequestView,
  GithubAuthenticationSnapshot,
  GithubCatalogueUnavailableReason,
  GithubRepositoryName,
  GithubRepositoryOwner,
  ProjectId,
  ThreadBoardPullRequestChecksSummary,
} from "@octant/contracts";
import { decideGithubCatalogueRead } from "@octant/domain";
import {
  CHECK_PRESENTATION,
  REVIEW_PRESENTATION,
  type ReviewPresentationState,
  type StatusPresentation,
  type StatusTone,
} from "@octant/theme/status-presentation";
import { projectPullRequestKey } from "../code/projectPullRequestKey";

/** Rows the card lists before it says "+N more". */
export const PULL_REQUEST_CARD_ROW_LIMIT = 6;

export const PULL_REQUESTS_CARD_ID = "pull-requests";

/** What the checks summary says, in words. */
export type PullRequestCiState = "passed" | "failed" | "running" | "none";

/** What the review summary says, in words. Draft wins over a decision. */
export type PullRequestReviewState = "approved" | "changes requested" | "in review" | "draft";

export type PullRequestCardGroup = "waiting" | "yours";

export interface PullRequestCardRow {
  readonly key: string;
  readonly group: PullRequestCardGroup;
  readonly projectId: ProjectId;
  /** Present for a GitLab merge request, whose owner is its namespace. */
  readonly forge?: CodeProjectPullRequestForge;
  readonly repositoryOwner: GithubRepositoryOwner;
  readonly repositoryName: GithubRepositoryName;
  readonly number: number;
  readonly title: string;
  /** Short repository and number, such as `octant#12`, or `app!12` for a merge request. */
  readonly reference: string;
  readonly ci: PullRequestCiState;
  readonly review: PullRequestReviewState;
  readonly author: string;
  /** When the pull request last moved, for the list's age. */
  readonly updatedAt: string;
}

export interface PullRequestCardModel {
  readonly waiting: ReadonlyArray<PullRequestCardRow>;
  readonly yours: ReadonlyArray<PullRequestCardRow>;
  /** The first rows across both groups, waiting before yours. */
  readonly shown: ReadonlyArray<PullRequestCardRow>;
  readonly hidden: number;
  readonly total: number;
  /** Every row of each group, before the card's own six-row limit. */
  readonly everyWaiting: ReadonlyArray<PullRequestCardRow>;
  readonly everyYours: ReadonlyArray<PullRequestCardRow>;
}

export interface PullRequestCardCapability {
  /** True when the same read the Pull requests destination uses is allowed. */
  readonly readable: boolean;
  readonly login?: string;
  readonly reason?: GithubCatalogueUnavailableReason;
}

/**
 * Whether this window may offer the card. Hidden outside Code, when the
 * destination's plugin is off, and whenever that destination's read would be
 * refused — no connection, insecure token storage, or a missing capability.
 */
export function pullRequestCardCapability(
  snapshot: GithubAuthenticationSnapshot | undefined,
): PullRequestCardCapability {
  if (snapshot === undefined) return { readable: false };
  const decision = decideGithubCatalogueRead({
    capability: "pull-requests-read",
    snapshot,
  });
  const login = snapshot.account?.login;
  if (decision.decision === "deny") return { readable: false, reason: decision.reason };
  if (login === undefined) return { readable: false, reason: "unauthorized" };
  return { readable: true, login };
}

/**
 * Whether the person's pull requests can be read here, in any mode: Home is
 * one board for the host, so a Work window lists the same pull requests.
 */
export function pullRequestCardAvailable(input: {
  readonly pluginEffective: boolean;
  readonly capability: PullRequestCardCapability;
}): boolean {
  return input.pluginEffective && input.capability.readable && input.capability.login !== undefined;
}

export function pullRequestCiState(
  checks: CodeProjectPullRequestChecksSummary,
): PullRequestCiState {
  if (checks === "passing") return "passed";
  if (checks === "failing") return "failed";
  if (checks === "pending") return "running";
  return "none";
}

export function pullRequestReviewState(
  row: Pick<CodeProjectPullRequestRow, "draft" | "review">,
): PullRequestReviewState {
  if (row.draft) return "draft";
  if (row.review === "approved") return "approved";
  if (row.review === "changes-requested") return "changes requested";
  return "in review";
}

export interface PullRequestCardStatus {
  readonly word: string;
  readonly tone: StatusTone;
}

/** The checks and the review in the shared presentation table's states. */
const CHECKS_STATE: Readonly<Record<PullRequestCiState, ThreadBoardPullRequestChecksSummary>> = {
  passed: "passing",
  failed: "failing",
  running: "pending",
  none: "unknown",
};

const REVIEW_STATE: Readonly<Record<PullRequestReviewState, ReviewPresentationState>> = {
  approved: "approved",
  "changes requested": "changes-requested",
  "in review": "pending",
  draft: "draft",
};

function statusOf(presentation: StatusPresentation): PullRequestCardStatus {
  return { word: presentation.label, tone: presentation.tone };
}

/**
 * The one word a row ends with, taken from the checks and the review together:
 * a draft says so, a failure outranks everything, and a quiet row reads as
 * what is true of it.
 */
export function pullRequestCardStatus(
  row: Pick<PullRequestCardRow, "ci" | "review">,
): PullRequestCardStatus {
  const checks = CHECK_PRESENTATION[CHECKS_STATE[row.ci]];
  const review = REVIEW_PRESENTATION[REVIEW_STATE[row.review]];
  if (row.review === "draft") return statusOf(review);
  if (row.ci === "failed") return statusOf(checks);
  if (row.review === "changes requested") return statusOf(review);
  if (row.ci === "running") return statusOf(checks);
  if (row.review === "approved") return statusOf(review);
  if (row.ci === "passed") return statusOf(checks);
  return statusOf(REVIEW_PRESENTATION.pending);
}

function sameLogin(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

/**
 * Who the person is on each forge: GitHub's login for GitHub rows, and for a
 * merge request the login glab holds on that Project's GitLab address.
 */
export interface ViewerLogins {
  /** Absent while GitHub's pull requests cannot be read here. */
  readonly github: string | undefined;
  /** Login by GitLab address, from Settings › GitLab's reading. */
  readonly gitlabByHost?: ReadonlyMap<string, string>;
  /** Each GitLab Project's address, from the snapshot's connections. */
  readonly gitlabHostByProject?: ReadonlyMap<string, string>;
}

/** Each connected GitLab Project's address, which its merge requests are read on. */
export function gitlabHostsByProject(
  view: Pick<CodeProjectPullRequestView, "projects">,
): ReadonlyMap<string, string> {
  const hosts = new Map<string, string>();
  for (const project of view.projects) {
    if (project.kind === "connected" && project.forge !== undefined && project.host) {
      hosts.set(String(project.projectId), project.host);
    }
  }
  return hosts;
}

/** The login a row counts as "yours" by, or undefined when none is known. */
export function viewerLoginOf(
  row: Pick<CodeProjectPullRequestRow, "projectId" | "forge">,
  logins: ViewerLogins,
): string | undefined {
  if (row.forge === undefined) return logins.github;
  const host = logins.gitlabHostByProject?.get(String(row.projectId));
  return host === undefined ? undefined : logins.gitlabByHost?.get(host);
}

function askedToReview(row: CodeProjectPullRequestRow, viewerLogin: string | undefined): boolean {
  if (viewerLogin === undefined) return false;
  return (row.reviewRequestedFrom ?? []).some((login) => sameLogin(login, viewerLogin));
}

function authoredBy(row: CodeProjectPullRequestRow, viewerLogin: string | undefined): boolean {
  return viewerLogin !== undefined && sameLogin(row.author, viewerLogin);
}

/** `octant#12`, or `app!12` for a GitLab merge request. */
export function pullRequestCardReference(
  row: Pick<CodeProjectPullRequestRow, "forge" | "repositoryName" | "number">,
): string {
  return `${row.repositoryName}${row.forge === undefined ? "#" : "!"}${String(row.number)}`;
}

function cardRow(row: CodeProjectPullRequestRow, group: PullRequestCardGroup): PullRequestCardRow {
  return {
    key: `${row.forge ?? ""}${projectPullRequestKey(row)}`,
    group,
    projectId: row.projectId,
    ...(row.forge === undefined ? {} : { forge: row.forge }),
    repositoryOwner: row.repositoryOwner,
    repositoryName: row.repositoryName,
    number: row.number,
    title: row.title,
    reference: pullRequestCardReference(row),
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
  /** GitHub's login alone, or each forge's. */
  readonly viewerLogin: string | ViewerLogins;
}): PullRequestCardModel {
  const logins: ViewerLogins =
    typeof input.viewerLogin === "string" ? { github: input.viewerLogin } : input.viewerLogin;
  const open = input.rows.filter((row) => row.state === "open");
  const waiting = open
    .filter((row) => askedToReview(row, viewerLoginOf(row, logins)))
    .toSorted(byRecent)
    .map((row) => cardRow(row, "waiting"));
  const yours = open
    .filter((row) => {
      const login = viewerLoginOf(row, logins);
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

/**
 * How much of the snapshot a refresh has reached. The snapshot moves only on
 * an explicit refresh or a Project's opt-in cadence, so on default settings a
 * new host has never looked; and a refresh of one Project leaves the others
 * unread. Only `checked` lets the card say nothing is waiting.
 */
export type PullRequestSnapshotReach = "unchecked" | "partly-checked" | "checked";

function everChecked(freshness: CodeProjectPullRequestFreshness): boolean {
  return freshness.status === "fresh" || freshness.lastSuccessfulRefreshAt !== undefined;
}

export function pullRequestSnapshotReach(
  view: Pick<CodeProjectPullRequestView, "freshness" | "projects" | "projectFreshness">,
): PullRequestSnapshotReach {
  if (!everChecked(view.freshness)) return "unchecked";
  // A host that reports no per-Project freshness is judged by the snapshot's.
  if (view.projectFreshness === undefined) return "checked";
  const byProject = new Map(
    view.projectFreshness.map((entry) => [String(entry.projectId), entry.freshness]),
  );
  const connected = view.projects.filter((project) => project.kind === "connected");
  const unread = connected.filter((project) => {
    const freshness = byProject.get(String(project.projectId));
    return freshness !== undefined && !everChecked(freshness);
  });
  if (unread.length === 0) return "checked";
  return unread.length === connected.length ? "unchecked" : "partly-checked";
}

/**
 * Calls made while a read is in flight share it, so the Pull requests and CI
 * failures cards, which mount together, read the snapshot once. The query has
 * one shape, so every caller is asking the same question. A call after the
 * read settles reads again.
 */
export function sharePullRequestRead(
  read: (query: CodeProjectPullRequestQuery) => Promise<CodeProjectPullRequestView>,
): (query: CodeProjectPullRequestQuery) => Promise<CodeProjectPullRequestView> {
  let pending: Promise<CodeProjectPullRequestView> | undefined;
  return (query) => {
    if (pending !== undefined) return pending;
    const started = read(query);
    pending = started;
    const settle = () => {
      if (pending === started) pending = undefined;
    };
    started.then(settle, settle);
    return started;
  };
}

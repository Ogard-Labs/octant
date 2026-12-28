import type {
  MobilePullRequestActionContextRead,
  MobilePullRequestActionResult,
  MobilePullRequestList,
  MobilePullRequestSwitchTarget,
  MobilePullRequestImplementationThreadResult,
  RemoteSessionStanding,
} from "@octant/client-runtime";
import type {
  CodeProjectPullRequestConnection,
  CodeProjectPullRequestDetailObserved,
  ForgeAccount,
  CodeProjectPullRequestRow,
  PullRequestBabysitStatus,
  PullRequestStackPlace,
} from "@octant/contracts";
import {
  derivePullRequestStacks,
  keepStacksTogether,
  pullRequestStackPlaces,
} from "@octant/domain/pull-request-stack-policy";
import {
  CHECK_PRESENTATION,
  PULL_REQUEST_PRESENTATION,
  REVIEW_PRESENTATION,
  type StatusTone,
} from "@octant/theme/status-presentation";
import { pullRequestRef } from "../inbox/keptPages";
import { MOBILE_COPY } from "../copy";
import type { ForgeStatusTone, StillStatusGlyph } from "../ui/statusPresentation";
import type { MobileHostHealth } from "../session/MobileHostSessionHub";
import type {
  PullRequestGroupBy,
  PullRequestSort,
  PullRequestViewFilter,
} from "./savedPullRequestViews";
import { spokenLocale, t, tShared } from "../language/translate";

/** One pull request as the phone lists it: the row a computer sent, and which computer. */
export interface MobilePullRequest {
  readonly hostId: string;
  readonly row: CodeProjectPullRequestRow;
  /** GitLab instance or GitHub Enterprise host, as reported by the Project. */
  readonly forgeHost?: string;
  /** Set when the host is stale or unreachable and this row is kept read-only. */
  readonly stale?: boolean;
  /** Stack position when this open pull request is part of a same-repository stack. */
  readonly stack?: PullRequestStackPlace;
}

export type MobilePullRequestGroupId = "needs-you" | "in-progress" | "ready" | "done";

export const MOBILE_PULL_REQUEST_GROUPS: ReadonlyArray<{
  readonly id: MobilePullRequestGroupId;
  readonly label: string;
}> = [
  { id: "needs-you", label: MOBILE_COPY.pullRequestsNeedYou },
  { id: "ready", label: MOBILE_COPY.pullRequestsReady },
  { id: "in-progress", label: MOBILE_COPY.pullRequestsInProgress },
  { id: "done", label: MOBILE_COPY.pullRequestsDone },
];

export interface MobilePullRequestGroup {
  readonly id: string;
  readonly label: string;
  readonly pullRequests: ReadonlyArray<MobilePullRequest>;
}

export type MobilePullRequestHostState =
  | "loaded"
  | "refreshing"
  | "stale"
  | "rate-limited"
  | "empty"
  | "unavailable"
  | "error"
  | "refused";

/** Per-computer pull-request snapshot kept on the phone so stale hosts remain readable. */
export interface HostPullRequestSnapshot {
  readonly hostId: string;
  readonly state: MobilePullRequestHostState;
  readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
  readonly projects: ReadonlyArray<CodeProjectPullRequestConnection>;
  readonly stale: boolean;
  /** The computer itself could not be reached, as opposed to GitHub or a refusal. */
  readonly outOfReach: boolean;
  readonly truncated: boolean;
  readonly notice?: string;
}

const STALE_HEALTH_KINDS: ReadonlySet<MobileHostHealth["kind"]> = new Set([
  "stale",
  "unavailable",
  "unauthorized",
  "incompatible",
]);

export function hostHealthIsStale(
  hostId: string,
  health: ReadonlyArray<MobileHostHealth>,
): boolean {
  const entry = health.find((item) => item.hostId === hostId);
  return entry !== undefined && STALE_HEALTH_KINDS.has(entry.kind);
}

function formatRetryAfter(retryAfter: string | undefined): string | undefined {
  if (retryAfter === undefined) return undefined;
  const parsed = Date.parse(retryAfter);
  if (!Number.isFinite(parsed)) return undefined;
  try {
    return new Date(parsed).toLocaleTimeString(spokenLocale(), {
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return retryAfter;
  }
}

/**
 * Reconciles fresh per-computer reads against previously loaded snapshots and
 * host health. A computer that goes stale or unreachable keeps its last read
 * pull requests listed, read-only, and marked stale.
 */
export function reconcileHostPullRequestLists(input: {
  readonly previous: ReadonlyMap<string, HostPullRequestSnapshot>;
  readonly incoming: ReadonlyArray<MobilePullRequestList>;
  readonly hostIds: ReadonlyArray<string>;
  readonly health: ReadonlyArray<MobileHostHealth>;
  /** Pull requests saved on this phone, listed read-only for a computer out of reach before any list was read. */
  readonly savedRows?: (hostId: string) => ReadonlyArray<CodeProjectPullRequestRow>;
}): ReadonlyMap<string, HostPullRequestSnapshot> {
  const savedSnapshot = (hostId: string): HostPullRequestSnapshot | undefined => {
    const rows = input.savedRows?.(hostId) ?? [];
    return rows.length === 0
      ? undefined
      : {
          hostId,
          state: "stale",
          rows,
          projects: [],
          stale: true,
          outOfReach: true,
          truncated: false,
          notice: MOBILE_COPY.pullRequestsHostSaved,
        };
  };
  const byHost = new Map<string, MobilePullRequestList>(
    input.incoming.map((entry) => [entry.hostId, entry] as const),
  );
  const next = new Map<string, HostPullRequestSnapshot>();
  for (const hostId of input.hostIds) {
    const prior = input.previous.get(hostId);
    const list = byHost.get(hostId);
    const healthStale = hostHealthIsStale(hostId, input.health);
    if (list === undefined) {
      if (prior !== undefined) {
        next.set(hostId, {
          ...prior,
          state: "stale",
          stale: true,
          outOfReach: true,
          notice: MOBILE_COPY.pullRequestsHostStale,
        });
      } else if (healthStale) {
        next.set(
          hostId,
          savedSnapshot(hostId) ?? {
            hostId,
            state: "unavailable",
            rows: [],
            projects: [],
            stale: true,
            outOfReach: true,
            truncated: false,
            notice: MOBILE_COPY.pullRequestsHostStale,
          },
        );
      }
      continue;
    }
    if (list.status === "ready") {
      const rateLimited =
        list.freshness.status === "stale" && list.freshness.staleReason === "rate-limited";
      const stale = healthStale || list.freshness.status === "stale";
      const retryTime = formatRetryAfter(list.freshness.retryAfter);
      const includesGitlab =
        list.projects.some(
          (project) => project.kind === "connected" && project.forge === "gitlab",
        ) ||
        list.rows.some((row) => row.forge === "gitlab") ||
        (list.rows.length === 0 && prior?.rows.some((row) => row.forge === "gitlab"));
      let notice: string | undefined;
      if (rateLimited && includesGitlab) {
        notice =
          retryTime === undefined
            ? t("Rate limit reached. Showing the last results.")
            : t`Rate limit reached. Try again after ${retryTime}.`;
      } else if (rateLimited) {
        notice =
          retryTime === undefined
            ? MOBILE_COPY.pullRequestsRateLimited
            : MOBILE_COPY.pullRequestsRateLimitedUntil(retryTime);
      } else if (healthStale) {
        notice = MOBILE_COPY.pullRequestsHostStale;
      } else if (stale) {
        notice = includesGitlab
          ? t("Some requests could not be refreshed. Pull down to try again.")
          : MOBILE_COPY.pullRequestsStale;
      }
      const state: MobilePullRequestHostState = rateLimited
        ? "rate-limited"
        : stale
          ? "stale"
          : list.freshness.status === "empty" || list.rows.length === 0
            ? "empty"
            : "loaded";
      next.set(hostId, {
        hostId,
        state,
        rows: stale && list.rows.length === 0 && prior !== undefined ? prior.rows : list.rows,
        projects:
          stale && list.projects.length === 0 && prior !== undefined
            ? prior.projects
            : list.projects,
        stale,
        outOfReach: healthStale && !rateLimited,
        truncated: list.truncated,
        ...(notice === undefined ? {} : { notice }),
      });
      continue;
    }
    // Failed/unreachable/refused read: keep previously loaded rows marked stale
    // (except when refused, where the host explicitly withdrew read access).
    if (list.status === "refused") {
      next.set(hostId, {
        hostId,
        state: "refused",
        rows: [],
        projects: [],
        stale: false,
        outOfReach: false,
        truncated: false,
        notice: list.message,
      });
      continue;
    }
    // Only a request that never reached the computer is out of reach. An error,
    // or a 503 from its pull request service, is the computer answering that it
    // failed: that notice names the real failure and stays in view.
    const outOfReach = list.reason === "unreachable";
    const saved = outOfReach ? savedSnapshot(hostId) : undefined;
    if (prior !== undefined && prior.rows.length > 0) {
      next.set(hostId, {
        ...prior,
        state: "stale",
        stale: true,
        outOfReach,
        notice: list.message,
      });
    } else if (saved !== undefined) {
      next.set(hostId, saved);
    } else {
      next.set(hostId, {
        hostId,
        state: list.reason === "error" ? "error" : "unavailable",
        rows: [],
        projects: [],
        stale: true,
        outOfReach,
        truncated: false,
        notice: list.message,
      });
    }
  }
  return next;
}

/** Older computers reported the host person without a separate access level. */
export function hasFullForgeAccess(standing: RemoteSessionStanding | undefined): boolean {
  return (
    standing?.actsAsHostPerson === true &&
    (standing.accessLevel === undefined || standing.accessLevel === "full")
  );
}

export function pullRequestKey(pullRequest: MobilePullRequest): string {
  const { row } = pullRequest;
  return `${pullRequest.hostId}:${pullRequestRef(row)}`;
}

export function pullRequestNumber({
  forge,
  number,
}: Pick<MobilePullRequestSwitchTarget, "forge" | "number">): string {
  return `${forge === "gitlab" ? "!" : "#"}${number}`;
}

export function mobilePullRequestTarget({
  projectId,
  forge,
  repositoryOwner,
  repositoryName,
  number,
}: CodeProjectPullRequestRow): MobilePullRequestSwitchTarget {
  return { projectId, forge, repositoryOwner, repositoryName, number };
}

export function pullRequestRepository(row: CodeProjectPullRequestRow): string {
  return `${row.repositoryOwner}/${row.repositoryName}`;
}

function repoGroupSlug(owner: string, name: string): string {
  return `repo-${owner.toLowerCase()}-${name.toLowerCase()}`.replace(/[^a-z0-9-]+/g, "-");
}

// A watch that stopped and waits on the person, rather than one still at work.
const BABYSIT_STOPPED_FOR_PERSON: ReadonlySet<PullRequestBabysitStatus> = new Set([
  "needs-help",
  "attempt-limit",
  "feedback-limit",
  "thread-unavailable",
  "authority-lost",
]);

/** A babysit that is still watching: one that stopped is history, not a badge. */
export function babysitting(row: CodeProjectPullRequestRow): boolean {
  return row.babysit !== undefined && row.babysit.stoppedAt === undefined;
}

/**
 * Where a pull request sits in the list. Needs you is what only a person can
 * move on: failing checks, requested changes, a conflict, or a babysit that
 * gave up. Ready is open, passing, free of conflicts and not waiting on a
 * review; one already on its way in stays In progress.
 */
export function pullRequestGroup(row: CodeProjectPullRequestRow): MobilePullRequestGroupId {
  if (row.state === "merged" || row.state === "closed") return "done";
  if (row.draft) return "in-progress";
  if (
    row.checks === "failing" ||
    row.review === "changes-requested" ||
    row.mergeability === "conflicting" ||
    (row.babysit !== undefined && BABYSIT_STOPPED_FOR_PERSON.has(row.babysit.status))
  ) {
    return "needs-you";
  }
  if (
    row.merging === undefined &&
    row.state === "open" &&
    row.checks === "passing" &&
    row.mergeability === "mergeable" &&
    (row.review === "approved" || row.review === "none")
  ) {
    return "ready";
  }
  return "in-progress";
}

function timeOf(iso: string | undefined): number {
  if (iso === undefined) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function createdTimeOf(row: CodeProjectPullRequestRow): number | undefined {
  if (row.createdAt === undefined) return undefined;
  const parsed = Date.parse(row.createdAt);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Sorts pull requests in place on a fresh copy (Hermes has no `toSorted`). */
export function sortMobilePullRequests(
  pullRequests: ReadonlyArray<MobilePullRequest>,
  sort: PullRequestSort,
): ReadonlyArray<MobilePullRequest> {
  const newestFirst = (a: MobilePullRequest, b: MobilePullRequest) =>
    timeOf(b.row.updatedAt) - timeOf(a.row.updatedAt) || b.row.number - a.row.number;
  const copy = [...pullRequests];
  if (sort === "stalest") return copy.sort((a, b) => -newestFirst(a, b));
  if (sort === "newest" || sort === "oldest") {
    const direction = sort === "newest" ? -1 : 1;
    return copy.sort((a, b) => {
      const createdA = createdTimeOf(a.row);
      const createdB = createdTimeOf(b.row);
      if (createdA === undefined || createdB === undefined) {
        return Number(createdA === undefined) - Number(createdB === undefined) || newestFirst(a, b);
      }
      return direction * (createdA - createdB) || newestFirst(a, b);
    });
  }
  if (sort === "repository") {
    return copy.sort(
      (a, b) =>
        pullRequestRepository(a.row).localeCompare(pullRequestRepository(b.row), undefined, {
          sensitivity: "base",
        }) || newestFirst(a, b),
    );
  }
  return copy.sort(newestFirst);
}

/** Whether a pull request asks the signed-in person for a review. */
export function pullRequestNeedsMyReview(
  row: CodeProjectPullRequestRow,
  viewerLogin: string | undefined,
): boolean {
  if (row.state !== "open" || row.reviewRequestedFrom === undefined) return false;
  if (viewerLogin === undefined || viewerLogin.trim().length === 0) return false;
  const wanted = viewerLogin.trim().toLowerCase();
  return row.reviewRequestedFrom.some((login) => login.toLowerCase() === wanted);
}

/**
 * Applies search, scope (computer + Project), state, and review filters, sorts,
 * annotates stack places from each host's full open rows, and keeps stacks
 * together bottom-first.
 */
export function filterAndSortMobilePullRequests(input: {
  readonly snapshots: ReadonlyMap<string, HostPullRequestSnapshot>;
  readonly filter: PullRequestViewFilter;
  readonly viewerLogins: ReadonlyMap<string, ReadonlyArray<ForgeAccount>>;
}): ReadonlyArray<MobilePullRequest> {
  const { snapshots, filter, viewerLogins } = input;
  const wanted = filter.query.trim().toLowerCase();
  const stackPlaceByKey = new Map<string, PullRequestStackPlace>();
  const stacksByHost = new Map<string, ReadonlyArray<ReadonlyArray<CodeProjectPullRequestRow>>>();
  const matched: MobilePullRequest[] = [];

  for (const snapshot of snapshots.values()) {
    const stacks = [
      ...derivePullRequestStacks(snapshot.rows.filter((row) => row.forge === undefined)),
      ...derivePullRequestStacks(snapshot.rows.filter((row) => row.forge === "gitlab")),
    ];
    stacksByHost.set(snapshot.hostId, stacks);
    const places = pullRequestStackPlaces(stacks);
    for (const [row, place] of places) {
      stackPlaceByKey.set(pullRequestKey({ hostId: snapshot.hostId, row }), place);
    }

    if (filter.hostId !== "all" && snapshot.hostId !== filter.hostId) continue;
    const hostLogins = viewerLogins.get(snapshot.hostId);
    const forgeHostByProject = new Map<string, string>();
    for (const project of snapshot.projects) {
      if (
        project.kind === "connected" &&
        project.host !== undefined &&
        project.host.trim().length > 0
      ) {
        forgeHostByProject.set(
          `${project.forge ?? "github"}:${project.projectId}`,
          project.host.trim(),
        );
      }
    }
    for (const row of snapshot.rows) {
      if (
        filter.project !== "all" &&
        (snapshot.hostId !== filter.project.hostId ||
          String(row.projectId) !== filter.project.projectId)
      ) {
        continue;
      }
      const forge = row.forge ?? "github";
      const forgeHost = forgeHostByProject.get(`${forge}:${row.projectId}`);
      const accountHost =
        forgeHost?.toLowerCase() ?? (forge === "github" ? "github.com" : undefined);
      if (wanted.length > 0) {
        const repo = pullRequestRepository(row).toLowerCase();
        const hay =
          row.title.toLowerCase().includes(wanted) ||
          repo.includes(wanted) ||
          pullRequestNumber(row).includes(wanted) ||
          row.author.toLowerCase().includes(wanted) ||
          row.headBranch.toLowerCase().includes(wanted) ||
          row.baseBranch.toLowerCase().includes(wanted) ||
          row.projectName.toLowerCase().includes(wanted) ||
          (forgeHost !== undefined && forgeHost.toLowerCase().includes(wanted));
        if (!hay) continue;
      }
      if (filter.stateFilter === "open" && (row.state !== "open" || row.draft)) continue;
      if (filter.stateFilter === "draft" && !(row.state === "open" && row.draft)) continue;
      if (filter.stateFilter === "needs-you" && pullRequestGroup(row) !== "needs-you") continue;
      if (filter.stateFilter === "ready" && pullRequestGroup(row) !== "ready") continue;
      if (filter.stateFilter === "done" && pullRequestGroup(row) !== "done") continue;

      if (
        filter.reviewFilter === "needs-my-review" &&
        !hostLogins?.some(
          (account) =>
            account.forge === forge &&
            account.host === accountHost &&
            pullRequestNeedsMyReview(row, account.login),
        )
      ) {
        continue;
      }
      if (filter.reviewFilter === "pending" && row.review !== "pending") continue;
      if (filter.reviewFilter === "changes-requested" && row.review !== "changes-requested") {
        continue;
      }
      if (filter.reviewFilter === "approved" && row.review !== "approved") continue;

      const key = pullRequestKey({ hostId: snapshot.hostId, row });
      const stack = stackPlaceByKey.get(key);
      matched.push({
        hostId: snapshot.hostId,
        row,
        ...(forgeHost === undefined ? {} : { forgeHost }),
        ...(snapshot.stale ? { stale: true } : {}),
        ...(stack === undefined ? {} : { stack }),
      });
    }
  }

  const sorted = sortMobilePullRequests(matched, filter.sort);
  const allStacks = [...stacksByHost.entries()].flatMap(([hostId, stacks]) =>
    stacks.map((stack) =>
      stack
        .map((row) => sorted.find((item) => item.hostId === hostId && item.row === row))
        .filter((item): item is MobilePullRequest => item !== undefined),
    ),
  );
  return keepStacksTogether(
    sorted,
    allStacks.filter((stack) => stack.length > 1),
  );
}

/** The groups that hold a pull request, in status order, preserving incoming sort order. */
export function groupPullRequests(
  pullRequests: ReadonlyArray<MobilePullRequest>,
): ReadonlyArray<MobilePullRequestGroup> {
  return MOBILE_PULL_REQUEST_GROUPS.flatMap((group) => {
    const held = pullRequests.filter((entry) => pullRequestGroup(entry.row) === group.id);
    return held.length === 0 ? [] : [{ id: group.id, label: group.label, pullRequests: held }];
  });
}

/**
 * Groups pull requests by repository (`owner/name`), keeping the order each
 * repository first appears in the sorted list.
 */
export function groupPullRequestsByRepository(
  pullRequests: ReadonlyArray<MobilePullRequest>,
): ReadonlyArray<MobilePullRequestGroup> {
  const groups: Array<{
    readonly id: string;
    readonly key: string;
    readonly label: string;
    readonly pullRequests: MobilePullRequest[];
  }> = [];
  for (const entry of pullRequests) {
    const label = pullRequestRepository(entry.row);
    const host = entry.forgeHost ?? (entry.row.forge === "gitlab" ? "" : "github.com");
    const key = `${entry.row.forge ?? "github"}:${host}:${label}`.toLowerCase();
    const existing = groups.find((group) => group.key === key);
    if (existing === undefined) {
      groups.push({
        id: repoGroupSlug(
          entry.row.forge || entry.forgeHost
            ? `${entry.row.forge ?? "github"}-${host}-${entry.row.repositoryOwner}`
            : entry.row.repositoryOwner,
          entry.row.repositoryName,
        ),
        key,
        label,
        pullRequests: [entry],
      });
    } else {
      existing.pullRequests.push(entry);
    }
  }
  return groups.map(({ id, label, pullRequests: held }) => ({
    id,
    label,
    pullRequests: held,
  }));
}

export function groupMobilePullRequests(
  pullRequests: ReadonlyArray<MobilePullRequest>,
  groupBy: PullRequestGroupBy,
): ReadonlyArray<MobilePullRequestGroup> {
  return groupBy === "repository"
    ? groupPullRequestsByRepository(pullRequests)
    : groupPullRequests(pullRequests);
}

/** Finds the stack (bottom-first) containing `row` among one host's rows, or empty if unstacked. */
export function pullRequestStackForRow(
  row: Pick<
    CodeProjectPullRequestRow,
    "projectId" | "forge" | "repositoryOwner" | "repositoryName" | "number"
  >,
  sameHostRows: ReadonlyArray<CodeProjectPullRequestRow>,
): ReadonlyArray<CodeProjectPullRequestRow> {
  const stacks = derivePullRequestStacks(sameHostRows.filter((entry) => entry.forge === row.forge));
  return (
    stacks.find((stack) =>
      stack.some(
        (entry) =>
          String(entry.projectId) === String(row.projectId) &&
          entry.repositoryOwner.toLowerCase() === row.repositoryOwner.toLowerCase() &&
          entry.repositoryName.toLowerCase() === row.repositoryName.toLowerCase() &&
          entry.number === row.number,
      ),
    ) ?? []
  );
}

/** Connected Projects across paired computers for the Project scope picker. */
export interface PullRequestProjectOption {
  readonly hostId: string;
  readonly projectId: string;
  readonly name: string;
}

export function listPullRequestProjects(
  snapshots: ReadonlyMap<string, HostPullRequestSnapshot>,
  hostFilter: "all" | string,
): ReadonlyArray<PullRequestProjectOption> {
  const seen = new Set<string>();
  const options: PullRequestProjectOption[] = [];
  const add = (hostId: string, projectId: string, name: string) => {
    const key = `${hostId}:${projectId}`;
    if (seen.has(key)) return;
    seen.add(key);
    options.push({ hostId, projectId, name });
  };
  for (const snapshot of snapshots.values()) {
    if (hostFilter !== "all" && snapshot.hostId !== hostFilter) continue;
    for (const project of snapshot.projects) {
      if (project.kind === "connected") {
        add(snapshot.hostId, String(project.projectId), project.projectName);
      }
    }
    for (const row of snapshot.rows) {
      add(snapshot.hostId, String(row.projectId), row.projectName);
    }
  }
  return options.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** A state's word, tone and glyph on a pull request's page or row. */
export interface PullRequestStatus {
  readonly label: string;
  readonly tone: StatusTone;
  readonly glyph: StillStatusGlyph;
}

/** A single check has a finer state than the PR summary. Both the sheet and
 * the detail list use the same words, glyphs, order and tones. */
export const PULL_REQUEST_CHECK = {
  failure: { ...CHECK_PRESENTATION.failing, order: 0, label: t("Failing") },
  pending: { ...CHECK_PRESENTATION.pending, order: 1, label: t("Pending") },
  unknown: { ...CHECK_PRESENTATION.unknown, order: 2, label: t("Unknown") },
  neutral: { ...CHECK_PRESENTATION.unknown, order: 3, label: t("Neutral") },
  success: { ...CHECK_PRESENTATION.passing, order: 4, label: t("Passing") },
} as const satisfies Readonly<
  Record<
    CodeProjectPullRequestDetailObserved["checks"][number]["state"],
    PullRequestStatus & { readonly order: number }
  >
>;

export function pullRequestReviewTone(
  state: CodeProjectPullRequestDetailObserved["reviews"][number]["state"],
): StatusTone {
  return state === "commented" || state === "dismissed"
    ? "neutral"
    : REVIEW_PRESENTATION[state].tone;
}

/** What a pull request is: open, a draft, merged or closed. */
export type PullRequestState = "open" | "draft" | "merged" | "closed";

export function pullRequestState(
  row: Pick<CodeProjectPullRequestRow, "state" | "draft">,
): PullRequestState {
  if (row.state === "merged" || row.state === "closed") return row.state;
  return row.draft ? "draft" : "open";
}

const PULL_REQUEST_STATE_LABEL: Readonly<Record<PullRequestState, string>> = {
  open: MOBILE_COPY.pullRequestOpen,
  draft: MOBILE_COPY.pullRequestDraft,
  merged: MOBILE_COPY.pullRequestMerged,
  closed: MOBILE_COPY.pullRequestClosed,
};

export function pullRequestStateChip(row: Pick<CodeProjectPullRequestRow, "state" | "draft">): {
  readonly label: string;
  readonly state: PullRequestState;
} {
  const state = pullRequestState(row);
  return { label: PULL_REQUEST_STATE_LABEL[state], state };
}

/**
 * The glyph a pull request leads with, and the state that colours it. Only
 * the pull request's own state decides it: its checks and review once tinted
 * nothing here, and must not, since they say theirs in words of their own.
 */
export function pullRequestStateMark(row: Pick<CodeProjectPullRequestRow, "state" | "draft">): {
  readonly state: PullRequestState;
  readonly glyph: StillStatusGlyph;
} {
  const state = pullRequestState(row);
  return { state, glyph: PULL_REQUEST_PRESENTATION[state].glyph };
}

/**
 * The single quiet trailing chip matching the desktop's row anatomy: the
 * pull request's state when it is not open (the phone draws a draft and a
 * closed request with the open one's glyph, so the word says which), else the
 * one fact that holds it back, or undefined when ready.
 */
export function pullRequestRowAttention(row: CodeProjectPullRequestRow):
  | { readonly label: string; readonly state: Exclude<PullRequestState, "open"> }
  | {
      readonly label: string;
      readonly tone: StatusTone;
      /** Said by the row's own count of its checks, where it has one. */
      readonly ofChecks?: true;
    }
  | undefined {
  const state = pullRequestState(row);
  if (state !== "open") return { label: PULL_REQUEST_STATE_LABEL[state], state };
  if (row.mergeability === "conflicting") {
    return { label: MOBILE_COPY.pullRequestConflicting, tone: "negative" };
  }
  if (row.checks === "failing") {
    return {
      label: MOBILE_COPY.pullRequestChecksFailing,
      tone: CHECK_PRESENTATION.failing.tone,
      ofChecks: true,
    };
  }
  if (row.review === "changes-requested") {
    return {
      label: MOBILE_COPY.pullRequestReviewChanges,
      tone: REVIEW_PRESENTATION["changes-requested"].tone,
    };
  }
  if (row.checks === "pending") {
    return {
      label: MOBILE_COPY.pullRequestChecksPending,
      tone: CHECK_PRESENTATION.pending.tone,
      ofChecks: true,
    };
  }
  if (row.review === "pending") {
    return { label: MOBILE_COPY.pullRequestReviewPending, tone: REVIEW_PRESENTATION.pending.tone };
  }
  return undefined;
}

type ListedChecks = Pick<
  CodeProjectPullRequestRow,
  "checks" | "checkCounts" | "checkRuns" | "checkRunsTruncated" | "failingChecks" | "headSha"
>;
type ObservedChecks = Pick<
  CodeProjectPullRequestDetailObserved,
  "checks" | "checkCounts" | "checksTruncated" | "headSha"
>;

/**
 * The host may give the totals for all checks but name only the failures.
 * Use those totals for the meter and its label together. Never combine runs
 * from different commits or count a neutral or skipped run as pending.
 */
export function pullRequestChecks(listed: ListedChecks | undefined, observed?: ObservedChecks) {
  const row =
    observed?.headSha && listed?.headSha && observed.headSha !== listed.headSha
      ? undefined
      : listed;
  const fromDetail =
    observed !== undefined && (observed.checks.length > 0 || observed.checkCounts !== undefined);
  const runs = fromDetail ? observed.checks : (row?.checkRuns ?? []);
  const capped = fromDetail ? observed.checksTruncated === true : row?.checkRunsTruncated === true;
  const counts = observed?.checkCounts ?? row?.checkCounts;
  let failed = 0;
  let pending = 0;
  let passed = 0;
  for (const run of runs) {
    if (run.state === "failure") failed += 1;
    if (run.state === "pending") pending += 1;
    if (run.state === "success") passed += 1;
  }
  const known = failed + pending + passed;
  // A newer detail can supersede stale counts even on the same commit.
  const compatible =
    counts !== undefined &&
    counts.passed >= passed &&
    counts.total - counts.passed >= failed + pending;
  const total = compatible ? counts.total : known;
  if (compatible) passed = counts.passed;
  const partial = capped || total > known;
  if (partial && observed?.checkCounts === undefined) {
    if (row?.checks === "failing" && !failed)
      failed = Math.min(total - passed - pending, Math.max(1, row.failingChecks?.length ?? 0));
    if (row?.checks === "pending" && !failed) pending = total - passed;
  }
  const fallback =
    total > passed && row?.checks === "passing" ? "unknown" : (row?.checks ?? "unknown");
  const summary = failed
    ? "failing"
    : pending
      ? "pending"
      : total && passed === total && (compatible || !capped)
        ? "passing"
        : fallback;
  const meter = total && (compatible || !capped) ? { passed, failed, pending, total } : undefined;
  const { tone, glyph } = CHECK_PRESENTATION[summary];
  const words = {
    passing: MOBILE_COPY.pullRequestChecksPassing,
    failing: MOBILE_COPY.pullRequestChecksFailing,
    pending: MOBILE_COPY.pullRequestChecksPending,
    unknown: MOBILE_COPY.pullRequestChecksUnknown,
  };
  const label =
    meter === undefined
      ? words[summary]
      : failed && (!partial || (row?.failingChecks?.length === failed && failed + passed === total))
        ? t`${failed} failed of ${total}`
        : MOBILE_COPY.pullRequestChecksCount(passed, total);
  return {
    label,
    tone,
    glyph,
    meter,
    partial,
    runs,
    failingChecks: summary === "failing" ? (row?.failingChecks ?? []) : [],
  };
}

const REVIEW_LABEL: Readonly<Record<CodeProjectPullRequestRow["review"], string>> = {
  approved: MOBILE_COPY.pullRequestReviewApproved,
  "changes-requested": MOBILE_COPY.pullRequestReviewChanges,
  pending: MOBILE_COPY.pullRequestReviewPending,
  none: MOBILE_COPY.pullRequestReviewNone,
  unknown: MOBILE_COPY.pullRequestReviewUnknown,
};

export function pullRequestReview(row: CodeProjectPullRequestRow): PullRequestStatus {
  const { tone, glyph } = REVIEW_PRESENTATION[row.review];
  return { label: REVIEW_LABEL[row.review], tone, glyph };
}

export function pullRequestMergeability(row: CodeProjectPullRequestRow): {
  readonly label: string;
  readonly tone: StatusTone;
} {
  switch (row.mergeability) {
    case "mergeable":
      return { label: MOBILE_COPY.pullRequestMergeable, tone: "positive" };
    case "conflicting":
      return { label: MOBILE_COPY.pullRequestConflicting, tone: "negative" };
    case "unknown":
      return { label: MOBILE_COPY.pullRequestMergeabilityUnknown, tone: "neutral" };
  }
}

/** Badges for a pull request on its way in, or watched by a babysit. */
export function pullRequestBadges(
  row: CodeProjectPullRequestRow,
): ReadonlyArray<{ readonly label: string; readonly tone: ForgeStatusTone }> {
  return [
    ...(row.merging === "queued"
      ? [{ label: MOBILE_COPY.pullRequestQueued, tone: "queued" as const }]
      : []),
    ...(row.merging === "auto-merge"
      ? [{ label: MOBILE_COPY.pullRequestAutoMerge, tone: "neutral" as const }]
      : []),
    ...(babysitting(row)
      ? [{ label: MOBILE_COPY.pullRequestBabysitting, tone: "neutral" as const }]
      : []),
  ];
}

const BABYSIT_STATUS: Readonly<Record<PullRequestBabysitStatus, string>> = {
  checking: t("Checking"),
  connection: t("Waiting for GitHub"),
  draft: t("Waiting while it is a draft"),
  approval: t("Waiting for approval"),
  label: t("Waiting for its label"),
  checks: t("Waiting for checks"),
  "repair-check": t("Fixing a failing check"),
  "repair-review": t("Answering review comments"),
  "outside-review": t("Waiting on an outside review"),
  "repair-branch": t("Updating the branch"),
  repository: t("Waiting on repository rules"),
  ready: t("Ready to merge"),
  "attempt-limit": t("Stopped: too many fix attempts"),
  "feedback-limit": t("Stopped: too many review rounds"),
  "needs-help": t("Stopped: needs your help"),
  "thread-unavailable": t("Stopped: its thread is unavailable"),
  "authority-lost": t("Stopped: it lost access"),
};

/** What the babysit says now, or Off when nothing watches the pull request. */
export function babysitStatusLabel(row: CodeProjectPullRequestRow): string {
  if (row.babysit === undefined) return MOBILE_COPY.pullRequestBabysitOff;
  return (
    row.babysit.blockerDetail ??
    (row.forge === "gitlab" && row.babysit.status === "connection"
      ? t("Waiting for GitLab")
      : BABYSIT_STATUS[row.babysit.status])
  );
}

/**
 * Whether Merge when ready is on, for its off switch. What the person turned
 * it to here wins. Otherwise either source says on: the computer's switch read
 * knows only what Octant turned on, and auto-merge turned on in GitHub itself
 * shows only on the row.
 */
export function pullRequestMergeWhenReadyOn(input: {
  readonly turnedHere: boolean | undefined;
  readonly switchRead: boolean;
  readonly row: Pick<CodeProjectPullRequestRow, "merging">;
}): boolean {
  return input.turnedHere ?? (input.switchRead || input.row.merging === "auto-merge");
}

/** Action context refusal or unavailability wording, preserving the host's own words. */
export function pullRequestActionContextCopy(
  context: Exclude<MobilePullRequestActionContextRead, { readonly status: "read" }>,
  forge?: "gitlab",
): string {
  if ("hostMessage" in context && context.hostMessage !== undefined) return context.hostMessage;
  if (forge)
    return context.status === "refused"
      ? t("This computer does not allow merge request actions from this phone.")
      : t("Could not read GitLab discussions.");
  if (context.status === "refused") {
    return t("This computer does not allow pull-request actions from this phone.");
  }
  return context.reason === "unauthenticated"
    ? t("GitHub authentication is unavailable, so labels and review threads could not be read.")
    : context.reason === "disconnected"
      ? t("GitHub could not be reached, so labels and review threads could not be read.")
      : t("Labels and review threads could not be read.");
}

/** Action refusal or unavailability wording, preserving the host's own words. */
export function pullRequestActionRefusalCopy(
  outcome: Exclude<MobilePullRequestActionResult, { readonly status: "done" }>,
  forge?: "gitlab",
): string {
  if ("hostMessage" in outcome && outcome.hostMessage !== undefined) return outcome.hostMessage;
  if (forge) {
    if (outcome.status === "unavailable")
      return outcome.reason === "unauthenticated"
        ? t("GitLab sign-in is unavailable.")
        : t("GitLab could not be reached. Refresh to check what was posted.");
    switch (outcome.reason) {
      case "not-authorized":
        return t("This computer does not allow this action from this phone.");
      case "not-open":
        return t("The merge request is no longer open.");
      case "not-closed":
        return t("The merge request is no longer closed.");
      case "merged":
        return t("The merge request has already merged.");
      case "stale":
        return t("The merge request changed. Refresh and review the new head.");
      case "own-pull-request":
        return t("GitLab does not allow this review on your own merge request.");
      case "invalid":
        return t(
          "GitLab did not accept the text, line or discussion. Submit or discard any pending GitLab comments first.",
        );
      default:
        return t(
          "GitLab refused the action or recorded only part of it. Refresh to see what was posted.",
        );
    }
  }
  if (outcome.status === "unavailable") {
    return outcome.reason === "unauthenticated"
      ? t("That did not go through: GitHub authentication is unavailable.")
      : outcome.reason === "disconnected"
        ? t("That did not go through: GitHub could not be reached.")
        : t("That did not go through: the GitHub command is unavailable.");
  }
  const reason =
    outcome.reason === "not-authorized"
      ? t("this computer does not allow this action from this phone")
      : outcome.reason === "not-open"
        ? t("the pull request is not open")
        : outcome.reason === "not-closed"
          ? t("the pull request is not closed")
          : outcome.reason === "merged"
            ? t("the pull request is already merged")
            : outcome.reason === "stale"
              ? t("the pull request changed on GitHub since you loaded it; refresh and try again")
              : outcome.reason === "own-pull-request"
                ? t("GitHub does not let you review or request yourself on your own pull request")
                : outcome.reason === "label-not-found"
                  ? t("the repository does not have that label")
                  : outcome.reason === "reviewer-not-found"
                    ? t("GitHub could not find that reviewer for this repository")
                    : outcome.reason === "invalid"
                      ? t("GitHub did not accept that input or target")
                      : t("GitHub rejected it");
  return t`That did not go through: ${tShared(reason)}.`;
}

/** Work-on-PR thread creation refusal or unavailability wording, preserving host words. */
export function pullRequestFolderThreadRefusalCopy(
  outcome: Exclude<MobilePullRequestImplementationThreadResult, { readonly status: "created" }>,
): string {
  if ("hostMessage" in outcome && outcome.hostMessage !== undefined) return outcome.hostMessage;
  if ("message" in outcome && outcome.message !== undefined) return outcome.message;
  if (outcome.status === "unavailable") {
    return outcome.reason === "unauthenticated"
      ? t("Could not start a thread: GitHub authentication is unavailable.")
      : outcome.reason === "disconnected"
        ? t("Could not start a thread: this computer could not be reached.")
        : t("Could not start a thread right now.");
  }
  const reason =
    outcome.reason === "not-authorized"
      ? t("this computer does not allow starting a PR worktree thread from this phone")
      : outcome.reason === "merged"
        ? t("this pull request is already merged")
        : outcome.reason === "not-open"
          ? t("this pull request is closed")
          : outcome.reason === "no-remote"
            ? t("this Project has no Git remote pointing to that GitHub repository")
            : outcome.reason === "no-model"
              ? t("connect a model on this computer first")
              : outcome.reason === "branch-collision"
                ? t("that branch name is already in use on this computer")
                : t("the worktree could not be prepared on this computer");
  return t`Could not start a thread: ${tShared(reason)}.`;
}

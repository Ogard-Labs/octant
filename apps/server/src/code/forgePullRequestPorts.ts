/**
 * The forge-neutral shapes the Code services read and write pull requests
 * through. The `gh` adapters (`ghPullRequest*Port.ts`) implement the ports
 * below; services, tools and wakeups import only this module, so the forge
 * stays behind one seam. Types only: nothing here runs.
 */
import type { RequiredChecksState } from "@octant/domain/code-pull-request-action-policy";
import type { CoordinatorDoneWhenPullRequestFact } from "@octant/domain";
import type {
  CodeCheckoutId,
  CodeProjectPullRequestReviewLineComment,
  CodePullRequestReactionContent,
  CodeProjectPullRequestAutoFixFailure,
  CodeProjectPullRequestMergeMethod,
  CodeProjectPullRequestMergeWait,
  CodePullRequestReactionGroup,
  CodeThreadId,
  ProjectId,
  PullRequestBabysitRules,
  PullRequestBabysitStatus,
  PullRequestCheckCounts,
  PullRequestCheckItem,
  PullRequestMerging,
} from "@octant/contracts";

/**
 * The repository a forge request names. `host` is github.com or a GitHub
 * Enterprise host, with the port an HTTPS remote names; the server resolves
 * it from the Project's remotes, never from a caller.
 */
export interface ForgeRepository {
  /** From the server's authorized Project or thread, never repository-name matching. */
  readonly projectId?: ProjectId;
  readonly host: string;
  readonly owner: string;
  readonly name: string;
}

export interface ForgePullRequestRequest {
  readonly threadId: CodeThreadId;
  readonly checkoutId?: CodeCheckoutId;
  readonly title: string;
  readonly body: string;
  readonly draft?: boolean;
  /**
   * A base other than the delivery target's, for a stacked pull request. The
   * port accepts it only when that branch has an open pull request of its own
   * in the same repository.
   */
  readonly baseBranch?: string;
  /**
   * The head branch when it is not the delivery branch: a local branch the
   * host verified is checked out in a worktree of the same repository. It
   * lives in the same head repository as the delivery branch.
   */
  readonly headBranch?: string;
}

export interface ForgePullRequestUpdate {
  readonly threadId: CodeThreadId;
  readonly checkoutId?: CodeCheckoutId;
  readonly title?: string;
  readonly body?: string;
  /** `false` marks a draft ready for review; `true` turns it back into a draft. */
  readonly draft?: boolean;
}

export interface ForgeDeliveryTarget {
  readonly authorization: "confirmed-delivery-target";
  /** The base repository's host, resolved from the checkout's remotes. */
  readonly host: string;
  readonly baseRepository: string;
  readonly baseBranch: string;
  readonly head: string;
}

export interface ForgePullRequestIdentity {
  readonly number: number;
  readonly url: string;
  readonly state: "open" | "closed";
  readonly baseRepository: string;
  /**
   * Canonical `owner/name` reported by GitHub when it differs from the
   * requested `baseRepository` (for example after a repository rename).
   */
  readonly canonicalBaseRepository?: string;
  readonly baseBranch: string;
  readonly headOwner: string;
  readonly headBranch: string;
  /** The stable forge ID of the change request, when available. */
  readonly pullRequestNodeId?: string;
  /** GitHub GraphQL node ID of the base repository (never a fork's head repository), when available. */
  readonly baseRepositoryNodeId?: string;
}

export type ForgePullRequestResult =
  | Readonly<{
      status: "existing" | "created";
      pullRequest: ForgePullRequestIdentity;
      draft?: boolean;
    }>
  | Readonly<{
      status: "unavailable";
      code:
        | "invalid-target"
        | "invalid-base"
        | "pr-observation-unavailable"
        | "pr-create-unavailable";
    }>;

export type ForgePullRequestUpdateResult =
  | Readonly<{ status: "updated"; pullRequest: ForgePullRequestIdentity; draft?: boolean }>
  | Readonly<{ status: "none" }>
  | Readonly<{
      status: "unavailable";
      code: "invalid-target" | "pr-observation-unavailable" | "pr-update-unavailable";
    }>;

export type ForgePullRequestReviewSection =
  | "description"
  | "commits"
  | "files"
  | "diff"
  | "checks"
  | "reviews"
  | "comments";

export type ForgePullRequestReviewResult =
  | Readonly<{
      status: "observed";
      freshness: "fresh" | "stale";
      ambiguous: boolean;
      staleSections: readonly ForgePullRequestReviewSection[];
      pullRequest: Readonly<{
        number: number;
        url: string;
        title: string;
        state: "open" | "merged" | "closed" | "draft";
        baseRepository: string;
        canonicalBaseRepository?: string;
        baseBranch: string;
        headRepository: string;
        headBranch: string;
        /** Empty when the read carried no head commit. */
        headSha: string;
        /** Present when the forge reported the base branch commit SHA. */
        baseSha?: string;
        author: string;
        mergeability?: "mergeable" | "conflicting" | "unknown";
        updatedAt?: string;
        /** Present only on a confirmed merge: its timestamp and audited merger. */
        mergedAt?: string;
        mergedBy?: string;
        /** Issue numbers the pull request's own metadata names as closing. */
        closingIssueNumbers?: readonly number[];
        matchesDeliveryBranch: boolean;
        additions?: number;
        deletions?: number;
        checkCounts?: PullRequestCheckCounts;
        merging?: PullRequestMerging;
        pullRequestNodeId?: string;
        baseRepositoryNodeId?: string;
      }>;
      description: string;
      reactions?: readonly CodePullRequestReactionGroup[];
      diff: string;
      diffTruncated: boolean;
      commits: readonly Readonly<{ oid: string; messageHeadline: string; author: string }>[];
      files: readonly Readonly<{ path: string; additions: number; deletions: number }>[];
      checks: readonly Readonly<{
        name: string;
        state: "success" | "failure" | "pending" | "neutral" | "unknown";
        detailsUrl?: string;
      }>[];
      checksTruncated?: boolean;
      reviews: readonly Readonly<{
        id?: string;
        author: string;
        state: "approved" | "changes-requested" | "commented" | "dismissed" | "pending" | "unknown";
        body: string;
        reactions?: readonly CodePullRequestReactionGroup[];
      }>[];
      comments: readonly Readonly<{
        id?: string;
        author: string;
        body: string;
        reactions?: readonly CodePullRequestReactionGroup[];
      }>[];
      /**
       * The forge's own review decision, from a forge whose reviews are not
       * read one by one (GitLab). Absent from GitHub's reads, whose `reviews`
       * carry it, and when the forge's answer could not be read.
       */
      reviewDecision?: "none" | "pending" | "approved" | "changes-requested";
    }>
  | Readonly<{ status: "none" }>
  /** A confirmed sign-out invalidates cached detail. Transient failures do not. */
  | Readonly<{ status: "unauthorized"; signedOut: true }>
  | Readonly<{ status: "unavailable" }>;

export type ForgePullRequestMergeResult =
  | Readonly<{ status: "merged" }>
  | Readonly<{
      status: "refused";
      reason: "not-open" | "not-mergeable" | "stale" | "conflict" | "failed";
    }>
  | Readonly<{
      status: "unavailable";
      reason: "disconnected" | "unauthenticated" | "unavailable";
    }>;

export interface ForgeActivePullRequestRow {
  readonly number: number;
  readonly title: string;
  readonly draft: boolean;
  readonly state: "open" | "merged" | "closed";
  readonly mergeability: "mergeable" | "conflicting" | "unknown";
  readonly author: string;
  readonly baseBranch: string;
  readonly headBranch: string;
  /** Commit SHA at the tip of the PR head branch (`headRefOid`), when returned. */
  readonly headSha?: string;
  readonly updatedAt: string;
  /** When the pull request was opened; absent when the read did not carry a usable time. */
  readonly createdAt?: string;
  readonly url: string;
  readonly checks: "unknown" | "pending" | "passing" | "failing";
  readonly review: "unknown" | "none" | "pending" | "approved" | "changes-requested";
  /** Logins asked to review. A team request has no login and is not listed. */
  readonly reviewRequestedFrom: ReadonlyArray<string>;
  /**
   * Failing checks from the same rollup the summary already reads. Empty when
   * none failed, or when the rollup named none.
   */
  readonly failingChecks: ReadonlyArray<{
    readonly name: string;
    readonly completedAt?: string;
  }>;
  /**
   * The head branch lives in a fork, so `headBranch` names a branch of another
   * repository, not of this one.
   */
  readonly crossRepository: boolean;
  /** Absent when the read did not carry the count; absent is not zero. */
  readonly additions?: number;
  readonly deletions?: number;
  /** Checks passed out of counted; see `PullRequestCheckCounts`. */
  readonly checkCounts?: PullRequestCheckCounts;
  /** Individual check runs from the same rollup, prioritized failing then pending first. */
  readonly checkRuns?: ReadonlyArray<PullRequestCheckItem>;
  /** Set when the rollup exceeded `MAX_PULL_REQUEST_CHECK_RUNS`. */
  readonly checkRunsTruncated?: boolean;
  /** Set only on an open pull request that is on its way in. */
  readonly merging?: PullRequestMerging;
  /** The stable forge ID of the change request, when available. */
  readonly pullRequestNodeId?: string;
  /** GitHub GraphQL node ID of the base repository, when available. */
  readonly baseRepositoryNodeId?: string;
  /** Canonical base repository (`owner/name`) reported by GitHub, when available. */
  readonly baseRepository?: string;
}

export type ForgeActivePullRequestListResult =
  | { readonly status: "ok"; readonly rows: ReadonlyArray<ForgeActivePullRequestRow> }
  | {
      readonly status: "rate-limited";
      readonly retryAfterSeconds?: number;
    }
  | { readonly status: "timeout" }
  | { readonly status: "malformed" }
  | { readonly status: "disconnected" }
  | {
      readonly status: "unauthorized";
      /**
       * The host holds no login for the forge any more, as against one the
       * forge refused for this repository. Also set for an unavailable
       * Project login, which must not revoke other logins on the host.
       */
      readonly signedOut?: true;
    };

export interface ForgePullRequestIdentityRequest extends ForgeRepository {
  readonly number: number;
}

export type ForgePullRequestActionResult =
  | Readonly<{ status: "done" }>
  | Readonly<{
      status: "refused";
      reason:
        | "invalid"
        | "not-open"
        | "not-closed"
        | "merged"
        | "label-not-found"
        | "reviewer-not-found"
        | "stale"
        | "own-pull-request"
        | "failed";
    }>
  | Readonly<{
      status: "unavailable";
      reason: "disconnected" | "unauthenticated" | "unavailable";
    }>;

export type ForgePullRequestSummaryResult =
  | Readonly<{
      status: "read";
      pullRequestNodeId?: string;
      title?: string;
      url?: string;
      state: "open" | "closed" | "merged";
      headBranch: string;
      baseBranch: string;
      headSha: string;
      baseSha?: string;
      headOwner?: string;
      crossRepository?: boolean;
      bodySha256?: string;
      updatedAt?: string;
      /** "unknown" while GitHub is still working it out, as after a base change. */
      mergeability?: "mergeable" | "conflicting" | "unknown";
    }>
  | Readonly<{ status: "unavailable" }>;

export type ForgePullRequestHeadPushTarget =
  | Readonly<{
      status: "read";
      /** The repository the head branch lives in; the base repository for a same-repository head. */
      owner: string;
      name: string;
      crossRepository: boolean;
      pushable: boolean;
    }>
  /** The pull request was read, but not whether the person may push the fork's branch. */
  | Readonly<{ status: "permissions-unreadable" }>
  | Readonly<{ status: "unavailable" }>;

export type ForgePullRequestActionContextResult =
  | Readonly<{
      status: "read";
      labels: ReadonlyArray<string>;
      repositoryLabels: ReadonlyArray<string>;
      reviewThreads: ReadonlyArray<
        Readonly<{
          id: string;
          resolved: boolean;
          outdated: boolean;
          path: string;
          author: string;
          excerpt: string;
        }>
      >;
      requestedReviewers?: ReadonlyArray<string>;
      candidateReviewers?: ReadonlyArray<string>;
    }>
  | Readonly<{ status: "unavailable"; reason: "disconnected" | "unauthenticated" | "unavailable" }>;

export type ForgePullRequestOwnCommentsResult =
  | Readonly<{ status: "read"; bodies: ReadonlyArray<string> }>
  | Readonly<{ status: "unavailable" }>;

export interface ForgePullRequestListRow {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly draft: boolean;
  readonly state: "open" | "closed" | "merged";
  readonly author: string;
  readonly headBranch: string;
  readonly baseBranch: string;
  readonly headSha?: string;
  readonly reviewRequestedFrom?: ReadonlyArray<string>;
  readonly updatedAt: string;
}

export type ForgePullRequestListResult =
  | Readonly<{ status: "listed"; rows: ReadonlyArray<ForgePullRequestListRow> }>
  | Readonly<{ status: "unavailable" }>;

export interface ForgePullRequestSwitchRequest extends ForgeRepository {
  readonly number: number;
}

export type ForgeAutoMergeSettings =
  | Readonly<{
      status: "read";
      allowAutoMerge: boolean;
      methods: Readonly<Record<CodeProjectPullRequestMergeMethod, boolean>>;
    }>
  | Readonly<{ status: "unavailable"; reason: "disconnected" | "unauthenticated" | "unavailable" }>;

export type ForgeAutoMergeResult =
  | Readonly<{ status: "enabled" }>
  | Readonly<{ status: "disabled" }>
  | Readonly<{ status: "refused"; reason: "not-open" | "stale" | "failed" }>
  | Readonly<{ status: "unsupported"; reason: "auto-merge-not-allowed" }>
  | Readonly<{ status: "unavailable"; reason: "disconnected" | "unauthenticated" | "unavailable" }>;

/** One failure Auto-fix found, with the outside text that explains it. */
export interface ForgeAutoFixFailureDetail {
  readonly failure: CodeProjectPullRequestAutoFixFailure;
  readonly outsideReviewer?: true;
  /** Forge-supplied text: a log excerpt, review comments, or a conflict notice. */
  readonly detail: string;
}

/**
 * What a watch reads on one pass: every check on the head, the review
 * decision, a conflict, and the reviews and comments with their forge text.
 */
export interface ForgePullRequestActivity {
  /** `passed` and `failed` only once no check on the head is still running. */
  readonly checks: "none" | "pending" | "passed" | "failed";
  readonly failedChecks: ReadonlyArray<string>;
  readonly reviewDecision?: "approved" | "changes-requested" | "review-required";
  readonly conflicting: boolean;
  readonly requestedApproval?: string;
  readonly reviews: ReadonlyArray<{
    readonly trustedFeedback?: true;
    readonly viewerDidAuthor?: true;
    readonly id: string;
    readonly author: string;
    readonly state: string;
    readonly at: string;
    readonly body: string;
  }>;
  readonly comments: ReadonlyArray<{
    readonly trustedFeedback?: true;
    readonly id: string;
    readonly author: string;
    readonly at: string;
    readonly body: string;
  }>;
  /**
   * The open branch lacks base commits the base requires before merging.
   * Absent while the forge has not worked out the merge state; never true
   * while the branch conflicts.
   */
  readonly behind?: boolean;
  /**
   * Workflows on the head waiting for a person's approval on the forge: a run
   * held for approval, or one waiting for an environment's reviewers. Forge
   * text. Absent when the branch's standing could not be read.
   */
  readonly awaitingApproval?: ReadonlyArray<string>;
  /** Further workflows awaiting approval past the ones named; absent when none. */
  readonly awaitingApprovalUnnamed?: number;
  /**
   * The newest times the merge queue removed the pull request, leaving out
   * removals the host's own login made and the removal a merge logs. `reason` is forge text. Absent when
   * the branch's standing could not be read.
   */
  readonly queueRemovals?: ReadonlyArray<{
    readonly id: string;
    readonly at: string;
    readonly reason: string;
  }>;
  /** A merged pull request's merge commit and, when the forge names one, who merged it. */
  readonly merged?: { readonly commit: string; readonly by?: string };
}

/**
 * Which reads one observation makes. `failures` is what Merge when ready waits
 * on and Auto-fix fixes (required checks, review threads, failed job logs);
 * `activity` is what a watch wakes on. Each costs forge calls, so a pass reads
 * only what a switch that may act needs.
 */
export interface ForgePullRequestSwitchReads {
  readonly failures: boolean;
  readonly activity: boolean;
  readonly babysit?: PullRequestBabysitRules;
  /** Other Projects may have chosen different check scopes or required labels on the same PR. */
  readonly additionalBabysit?: ReadonlyArray<PullRequestBabysitRules>;
  /** Keep the timestamps and coverage needed for a Workflow wait. */
  readonly waitEvidence?: true;
  /** The head rollup alone, without opening a discussion, fetching logs or running a watch. */
  readonly checkSnooze?: true;
  /** An authorized switch also needs activity when a workflow asks for evidence. */
  readonly switchActivity?: true;
}

/** The newest suffix of the forge connection, before local activity filters. */
export interface ForgePullRequestHistoryWindow {
  readonly ids: ReadonlyArray<string>;
  readonly totalCount: number;
}

/** Missing fields mean the forge could not establish that evidence. */
export interface ForgePullRequestObservationEvidence {
  readonly reviews?: ForgePullRequestHistoryWindow;
  readonly queueRemovals?: ForgePullRequestHistoryWindow;
  readonly workflowApprovals?: "complete" | "partial";
}

type ForgePullRequestSwitchSnapshot = Readonly<{
  status: "observed";
  state: "open" | "merged" | "closed";
  /** Forge time of the current terminal state, when known. */
  stateAt?: string;
  headSha: string;
  /** Extra policies use the same head and discussion, in the order they were requested. */
  additionalBabysit?: ReadonlyArray<ForgePullRequestSwitchSnapshot>;
  babysitReady?: boolean;
  babysitBlocker?: PullRequestBabysitStatus;
  babysitBlockerDetail?: string;
  headBranch: string;
  baseBranch: string;
  autoMergeEnabled: boolean;
  waitingOn: ReadonlyArray<CodeProjectPullRequestMergeWait>;
  failures: ReadonlyArray<ForgeAutoFixFailureDetail>;
  /** The stable forge ID of the change request, when available. */
  pullRequestNodeId?: string;
  /** Canonical base repository (`owner/name`) observed from the pull request URL, when available. */
  baseRepository?: string;
  /** Present only when the observation was asked for activity. */
  activity?: ForgePullRequestActivity;
  evidence?: ForgePullRequestObservationEvidence;
  /** Absent for a missing, partial or inconclusive rollup. */
  checkSnooze?: "pending" | "passed" | "failed";
  /** Only a confirmed train read can establish a transition out of a queue. */
  train?: {
    readonly queued: boolean;
    readonly enqueues: ReadonlyArray<{ readonly id: string; readonly at: string }>;
  };
}>;

export type ForgePullRequestSwitchObservation =
  | ForgePullRequestSwitchSnapshot
  | Readonly<{
      status: "unavailable";
      disconnected?: boolean;
      waitRefusal?: "unauthenticated" | "no-pull-request" | "unsupported-forge";
      /** The read-only snapshot can still stand when a switch's supplemental read failed. */
      waitSnapshot?: ForgePullRequestSwitchSnapshot;
    }>;

/**
 * Why a check named in a CI read has no log to show. `running` has not
 * finished, `expired` is past the repository's log retention, `external` is a
 * commit status or another app's check that has no Actions log, `passed`
 * did not fail, `unavailable` could not be read, `not-read` is past the
 * number of logs one read fetches, and `other-commit` links a run that is not
 * the pull request's current head.
 */
export type ForgeCiMissingLogReason =
  | "running"
  | "expired"
  | "external"
  | "other-commit"
  | "passed"
  | "unavailable"
  | "not-read";

export type ForgeCiLogEntry =
  | Readonly<{ check: string; status: "log"; log: string; truncated: boolean }>
  | Readonly<{ check: string; status: "no-log"; reason: ForgeCiMissingLogReason }>;

export type ForgeCiLogsResult =
  | Readonly<{
      status: "read";
      headSha: string;
      logs: ReadonlyArray<ForgeCiLogEntry>;
      /** Checks on the head that have not finished yet. */
      running: ReadonlyArray<string>;
    }>
  | Readonly<{ status: "refused"; reason: "not-open" | "no-such-check" | "pull-request-replaced" }>
  | Readonly<{ status: "unavailable" }>;

/** Why the forge will not rerun what the agent asked for. */
export type ForgeCiRerunRefusal =
  | "not-open"
  | "pull-request-replaced"
  | "superseded-head"
  | "no-such-check"
  | "no-failed-checks"
  | "not-failed"
  | "external-check"
  | "still-running"
  | "rerun-limit"
  | "run-changed";

/**
 * What a rerun would start, read before anyone is asked: the head it is
 * bound to, and each workflow run with the one job a named check reruns.
 */
export type ForgeCiRerunPlan =
  | Readonly<{
      status: "planned";
      headSha: string;
      /** The pull request's node id the plan was read on, when GitHub gave one. */
      pullRequestNodeId?: string;
      maxReruns: number;
      runs: ReadonlyArray<
        Readonly<{
          runId: string;
          jobId?: string;
          checks: ReadonlyArray<string>;
          /**
           * The run's attempt the plan was read on. A rerun someone else
           * started since changes which jobs failed, so the approval no
           * longer names what `--failed` would rerun.
           */
          attempt?: number;
        }>
      >;
    }>
  | Readonly<{ status: "refused"; reason: ForgeCiRerunRefusal }>
  | Readonly<{ status: "unavailable" }>;

export type ForgeCiRerunResult =
  | Readonly<{ status: "rerun"; checks: ReadonlyArray<string> }>
  | Readonly<{
      status: "refused";
      reason:
        | "superseded-head"
        | "pull-request-replaced"
        | "rerun-limit"
        | "still-running"
        | "run-changed";
    }>
  | Readonly<{ status: "failed"; rerun: ReadonlyArray<string> }>
  | Readonly<{ status: "unavailable" }>;

export interface ForgeViewedPullRequest extends ForgeRepository {
  readonly number: number;
}

/** GitHub's own per-person state; DISMISSED (the file changed after it was viewed) reads as `changed`. */
export type ForgeViewedState = "viewed" | "unviewed" | "changed";

export type ForgeViewedRead =
  | {
      readonly status: "read";
      readonly files: ReadonlyArray<{ readonly path: string; readonly state: ForgeViewedState }>;
    }
  | { readonly status: "unavailable" };

export type ForgeViewedWrite =
  | { readonly status: "done" }
  /** The pull request's head is no longer the one the person reviewed. */
  | { readonly status: "head-moved" }
  | { readonly status: "unavailable" };

/** A pull request's merge facts, read for a scheduled continuation. */
export type ForgePullRequestMergeRead =
  | Readonly<{ status: "unavailable" }>
  | Readonly<{ status: "open" | "closed"; pullRequestId: string; baseBranch: string }>
  | Readonly<{
      status: "merged";
      pullRequestId: string;
      baseBranch: string;
      mergeCommit: string;
    }>;

/** Opening, reading, listing and merging pull requests. */
export interface ForgePullRequestPort {
  /**
   * List bounded active pull requests (including drafts) for one server-
   * resolved github.com repository. Closed and merged identities are recovered
   * separately from the operation journal and observed by identity. This never
   * mutates GitHub.
   */
  listActive(
    request: {
      readonly projectId?: ProjectId;
      readonly host: string;
      readonly owner: string;
      readonly name: string;
      readonly limit: number;
    },
    signal: AbortSignal,
  ): Promise<ForgeActivePullRequestListResult>;
  /**
   * Merge one exact pull request after re-reading its current head and
   * mergeability, bound to the head the person reviewed. When the re-read's
   * head differs from the reviewed one the merge is refused as `stale`
   * instead of merging a revision that was never on screen, and the merge
   * itself pins `--match-head-commit` so a force-push between the re-read and
   * the effect is refused by GitHub too.
   */
  mergeByIdentity(
    request: {
      readonly projectId?: ProjectId;
      readonly host: string;
      readonly owner: string;
      readonly name: string;
      readonly number: number;
      readonly method: CodeProjectPullRequestMergeMethod;
      /** The head commit the reviewer approved. */
      readonly headSha: string;
      /** The branch the reviewer approved it onto, when they approved one. */
      readonly expectedBaseBranch?: string;
      /**
       * Expected GitHub pull request node ID from the identity owner. When both
       * this and the live pull request carry a node ID and they differ, the
       * merge is refused so a head check can never pass against another PR.
       */
      readonly expectedPullRequestNodeId?: string;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestMergeResult>;
  /**
   * Read-only lookup of a repository's stable GitHub node ID and canonical
   * `owner/name`. Used to confirm whether multiple local Git remotes point at
   * the same renamed or transferred repository.
   */
  observeBaseRepository(
    request: ForgeRepository,
    signal: AbortSignal,
  ): Promise<{ readonly nodeId: string; readonly repository?: string } | undefined>;
  /**
   * Confirms a closure the pull request's own metadata named: the issue's
   * `ClosedEvent` is proof only when its closer is this exact pull request in
   * this exact repository. Anything else — a reference, a closed flag, a
   * different closer — earns no record.
   */
  observeIssueClosure(
    request: {
      readonly projectId?: ProjectId;
      readonly host: string;
      readonly owner: string;
      readonly name: string;
      readonly issueNumber: number;
      readonly closerNumber: number;
    },
    signal: AbortSignal,
  ): Promise<{ readonly closedAt: string; readonly title: string } | undefined>;
  /**
   * Observe every read-only section of one pull request identified by
   * repository and number. This never mutates GitHub and never resolves a
   * thread delivery target.
   */
  observeReviewByIdentity(
    request: {
      readonly projectId?: ProjectId;
      readonly host: string;
      readonly owner: string;
      readonly name: string;
      readonly number: number;
      readonly maxDiffBytes: number;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestReviewResult>;
  /**
   * Read-only lookup of the signed-in `gh` viewer login. Fails closed to
   * `undefined` when `gh` is unavailable, unauthenticated, timed out, or
   * returns an unreadable response.
   */
  observeViewerLogin(
    host: string,
    signal: AbortSignal,
    projectId?: ProjectId,
  ): Promise<string | undefined>;
}

/** The person's and the agent's actions on one pull request. */
export interface ForgePullRequestActionPort {
  comment(
    request: ForgePullRequestIdentityRequest & { readonly body: string },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  /**
   * Edits a pull request's title and/or description body. Optimistic conflict
   * detection against the live body hash / updated timestamp happens in the
   * action service before this call runs.
   */
  edit(
    request: ForgePullRequestIdentityRequest & {
      readonly title?: string;
      readonly body?: string;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  /**
   * Adds and removes labels that already exist in the repository. A label the
   * repository lacks is refused as `label-not-found`: `gh` does not create it,
   * and neither does Octant.
   */
  editLabels(
    request: ForgePullRequestIdentityRequest & {
      readonly add: ReadonlyArray<string>;
      readonly remove: ReadonlyArray<string>;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  /**
   * Executes a fast-forward merge and normalizes the outcome to
   * `ForgePullRequestMergeResult` so `CodeProjectPullRequestService.merge` can
   * authorize, journal, and re-observe it through the authoritative merge path.
   */
  fastForwardMergeByIdentity(
    request: ForgePullRequestIdentityRequest & {
      readonly headSha: string;
      readonly expectedBaseBranch?: string;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestMergeResult>;
  /**
   * Lists pull requests in one specific GitHub repository across open, closed,
   * merged, or all states using the host's authenticated `gh` session.
   */
  listPullRequests(
    request: {
      readonly projectId?: ProjectId;
      readonly host: string;
      readonly owner: string;
      readonly name: string;
      readonly state: "open" | "closed" | "merged" | "all";
      readonly limit?: number;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestListResult>;
  /**
   * Adds or removes a reaction on the pull request body, a review, or a
   * comment. Verifies the subject node ID belongs to the named pull request
   * first because GraphQL node IDs are global.
   */
  react(
    request: ForgePullRequestIdentityRequest & {
      readonly subjectId: string;
      readonly content: CodePullRequestReactionContent;
      readonly remove?: boolean;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  /**
   * What the person's controls name: the pull request's labels, the labels the
   * repository already has, and its review threads. Nothing here writes.
   */
  readContext(
    request: ForgePullRequestIdentityRequest,
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionContextResult>;
  /**
   * Replies in one review thread by the thread's node id. The thread is read
   * first and must belong to the named pull request: a node id is global, so
   * an id from another pull request or repository would otherwise post under
   * the person's name outside the scope they approved.
   */
  replyToReviewThread(
    request: ForgePullRequestIdentityRequest & {
      readonly threadNodeId: string;
      readonly body: string;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  /**
   * Requests or removes reviewers by GitHub login.
   */
  requestReviewers(
    request: ForgePullRequestIdentityRequest & {
      readonly add: ReadonlyArray<string>;
      readonly remove: ReadonlyArray<string>;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  /**
   * The required checks of the pull request: `none` when the repository
   * requires none, `unknown` when the forge could not be read. `gh` exits
   * non-zero while a check fails or is pending, so the exit code alone says
   * nothing; only the buckets do.
   */
  requiredChecks(
    request: ForgePullRequestIdentityRequest,
    signal: AbortSignal,
  ): Promise<RequiredChecksState>;
  /**
   * Resolves or reopens one review thread after confirming the node id belongs
   * to the named pull request.
   */
  resolveReviewThread(
    request: ForgePullRequestIdentityRequest & {
      readonly threadNodeId: string;
      readonly resolved: boolean;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  /**
   * Points a stacked pull request at the branch the stack lands on, so merging
   * its parent first does not strand it on the parent's branch.
   */
  retarget(
    request: ForgePullRequestIdentityRequest & { readonly baseBranch: string },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  /**
   * Submits a pull-request review (comment with inline line comments, approve,
   * or request changes) on the named head through the review API, so the forge
   * records the review on that commit and refuses one for a head that has
   * since moved. The review is posted under the person's name.
   */
  review(
    request: ForgePullRequestIdentityRequest & {
      readonly event: "comment" | "approve" | "request-changes";
      readonly headSha: string;
      readonly body?: string;
      readonly comments?: ReadonlyArray<CodeProjectPullRequestReviewLineComment>;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  /**
   * Marks a draft pull request ready for review (`draft: false`) or converts
   * an open pull request back into a draft (`draft: true`).
   */
  setDraft(
    request: ForgePullRequestIdentityRequest & { readonly draft: boolean },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  /**
   * Closes an open pull request, or reopens a closed one that was not merged.
   * The state is read first so a merged pull request is refused by name, and
   * the branch is never deleted.
   */
  setState(
    request: ForgePullRequestIdentityRequest & { readonly state: "closed" | "open" },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  summary(
    request: ForgePullRequestIdentityRequest,
    signal: AbortSignal,
  ): Promise<ForgePullRequestSummaryResult>;
  /**
   * Where a pull request's head branch lives and whether the signed-in person
   * can push to it there: the base repository, or a fork whose pull request
   * lets the base's maintainers push or that the person can write to.
   * Optional: a forge without it refuses a stack rebase as unavailable.
   */
  headPushTarget?(
    request: ForgePullRequestIdentityRequest,
    signal: AbortSignal,
  ): Promise<ForgePullRequestHeadPushTarget>;
  /** The repository's default branch as the forge names it; undefined when it cannot be read. */
  defaultBranch?(
    request: Omit<ForgePullRequestIdentityRequest, "number">,
    signal: AbortSignal,
  ): Promise<string | undefined>;
  /**
   * Resolves the signed-in GitHub login for the host's active `gh` session, or
   * `undefined` when unavailable or unauthenticated.
   */
  viewerLogin(
    host: string,
    signal: AbortSignal,
    projectId?: ProjectId,
  ): Promise<string | undefined>;
}

/** Merge when ready, Auto-fix, watches and CI reads and reruns. */
export interface ForgePullRequestSwitchPort {
  readAutoMergeSettings(
    request: Pick<ForgePullRequestSwitchRequest, "host" | "owner" | "name">,
    signal: AbortSignal,
  ): Promise<ForgeAutoMergeSettings>;
  /**
   * Turns on the forge's auto-merge, pinned to the head the person saw, so a
   * push between the click and the forge's merge is refused by the forge.
   */
  enableAutoMerge(
    request: ForgePullRequestSwitchRequest & {
      readonly method: CodeProjectPullRequestMergeMethod;
      readonly headSha: string;
      /**
       * Expected GitHub pull request node ID from the identity owner. When
       * supplied, verified before enabling auto-merge so a head check can
       * never pass against another pull request's row.
       */
      readonly expectedPullRequestNodeId?: string;
    },
    signal: AbortSignal,
  ): Promise<ForgeAutoMergeResult>;
  disableAutoMerge(
    request: ForgePullRequestSwitchRequest,
    signal: AbortSignal,
  ): Promise<ForgeAutoMergeResult>;
  /**
   * One read of what the switches watch: state, head, whether the forge still
   * holds auto-merge, failed required checks with a trimmed log tail,
   * unresolved review threads with their comments, and a merge conflict; and,
   * for a watch, every check on the head with the reviews and comments.
   */
  observe(
    request: ForgePullRequestSwitchRequest,
    signal: AbortSignal,
    /** Defaults to the failures alone. */
    reads?: ForgePullRequestSwitchReads,
  ): Promise<ForgePullRequestSwitchObservation>;
  /**
   * Closed-set read for a coordinator's done-when condition: only merge state
   * and (when requested) required checks status, never PR titles, comments, or
   * check logs.
   */
  observePullRequestCondition(
    request: ForgePullRequestSwitchRequest,
    options: { readonly requiredChecks: boolean },
    signal: AbortSignal,
  ): Promise<CoordinatorDoneWhenPullRequestFact>;
  /** Only forge identity and merge facts cross into a scheduled continuation. */
  readPullRequestMerge(
    request: ForgePullRequestSwitchRequest,
    signal: AbortSignal,
  ): Promise<ForgePullRequestMergeRead>;
  /**
   * The ends of the failed jobs' logs on the pull request's current head, for
   * the thread's agent. Only the head's checks are read, so a log from a
   * superseded push never reaches it. Every log is redacted before it leaves.
   */
  readCiLogs(
    request: ForgePullRequestSwitchRequest,
    input: {
      readonly check?: string;
      readonly tailLines: number;
      readonly maxBytes: number;
      readonly expectedPullRequestNodeId?: string;
    },
    signal: AbortSignal,
  ): Promise<ForgeCiLogsResult>;
  /**
   * Reads what a rerun would start, without starting it: every run must
   * belong to the pull request's current head, have finished, and have fewer
   * than `maxReruns` reruns already. GitHub's own run attempt counts the
   * reruns, so the cap holds across restarts and counts reruns started
   * elsewhere.
   */
  planCiRerun(
    request: ForgePullRequestSwitchRequest,
    input: {
      readonly check?: string;
      readonly headSha?: string;
      readonly maxReruns: number;
      readonly expectedPullRequestNodeId?: string;
    },
    signal: AbortSignal,
  ): Promise<ForgeCiRerunPlan>;
  /**
   * Starts a planned rerun, but only while the pull request's head is still
   * the one the plan was read on: a push since then supersedes every run in it.
   */
  rerunCi(
    request: ForgePullRequestSwitchRequest,
    plan: Extract<ForgeCiRerunPlan, { status: "planned" }>,
    signal: AbortSignal,
  ): Promise<ForgeCiRerunResult>;
}

/** The person's own Viewed marks on a pull request's files. */
export interface ForgePullRequestViewedPort {
  read(request: ForgeViewedPullRequest, signal: AbortSignal): Promise<ForgeViewedRead>;
  /**
   * Marks or unmarks one file, on the pull request GitHub names at this
   * number now, and only while its head is the one the person reviewed.
   */
  write(
    request: ForgeViewedPullRequest & {
      readonly path: string;
      readonly viewed: boolean;
      readonly headSha?: string;
    },
    signal: AbortSignal,
  ): Promise<ForgeViewedWrite>;
}

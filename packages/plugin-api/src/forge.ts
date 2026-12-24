/**
 * The public forge seam: how a plugin answers for change requests (pull
 * requests, merge requests) on one forge.
 *
 * An adapter answers only for the repository and change request a request
 * names, through a host port scoped to that request's forge host. It never
 * receives a shell, a filesystem, a token, another host, the journal, a thread
 * or a Project. The host keeps authority: Plan's refusal of forge writes,
 * Agents may merge and Agents may comment, the reviewed-head and
 * required-checks checks, the journal, watches, spend and the rerun cap.
 *
 * Changes to this module are additive only: new capability values, optional
 * methods and optional request fields. A host meeting a capability value it
 * does not know ignores it, so an adapter built against a newer interface
 * still works with the capabilities this host knows.
 */
import type {
  ChangeRequestIdentity,
  ForgeHost,
  ForgeKind,
  ForgeRepositoryCoordinates,
} from "@octant/contracts/forge-identity";

export type {
  ChangeRequestForgeId,
  ChangeRequestIdentity,
  ForgeHost,
  ForgeKind,
  ForgeRepositoryCoordinates,
  ForgeRepositoryId,
} from "@octant/contracts/forge-identity";

export const FORGE_ADAPTER_CONTRIBUTION_KIND = "forge-adapter";

/**
 * The closed list of optional capabilities. Each one is declared exactly
 * when its method is present (see the adapter below); `review.request-changes`
 * and `review.line-comments` widen `review`, and `merge.queue` says the forge
 * reports a merge queue or train on reads and observations.
 * `review.unapprove` withdraws the caller's own approval, for a forge where an
 * approval stands apart from a review.
 */
export const FORGE_CAPABILITIES = [
  "change-request.create",
  "change-request.edit",
  "change-request.retarget",
  "comment",
  "thread.resolve",
  "review",
  "review.request-changes",
  "review.line-comments",
  "review.unapprove",
  "reviewers",
  "merge",
  "merge.auto",
  "merge.queue",
  "watch",
  "ci.logs",
  "ci.rerun",
  "viewer-permissions",
] as const;
export type ForgeCapability = (typeof FORGE_CAPABILITIES)[number];

/**
 * What the host grants one adapter call. Nothing else is reachable from it.
 */
export interface ForgeHostPort {
  /** The request's forge host, fixed for this call. */
  readonly host: ForgeHost;
  /**
   * HTTPS to `host` only. The host follows at most three redirects on the
   * same origin and refuses one to any other origin. Refused once the call
   * settles or the plugin stops being effective.
   */
  readonly fetch: (input: Request) => Promise<Response>;
  /**
   * Opaque, single-call reference for `INTEGRATION_CREDENTIAL_REF_HEADER`;
   * absent when the person has no sign-in on this host.
   */
  readonly signIn?: string;
}

export type ForgeCall<Req, Res> = (
  request: Req,
  host: ForgeHostPort,
  signal: AbortSignal,
) => Promise<Res>;

// Requests. Every request is immutable and names its repository.

export interface ForgeHostRequest {
  readonly host: ForgeHost;
}

export interface ForgeRepositoryRequest {
  readonly repository: ForgeRepositoryCoordinates;
}

export interface ForgeChangeRequestRequest extends ForgeRepositoryRequest {
  readonly changeRequest: ChangeRequestIdentity;
}

export interface ForgeObserveRequest extends ForgeChangeRequestRequest {
  /** Include recent activity and readiness evidence for an active watch. */
  readonly activity?: true;
  /** Limit activity to current-head checks. This read cannot establish merge readiness. */
  readonly checksOnly?: true;
}

export interface ForgeListRequest extends ForgeRepositoryRequest {
  readonly state: "open" | "closed" | "merged" | "all";
  readonly limit: number;
  /** Newest first, by last update unless creation time is requested. */
  readonly order?: "created" | "updated";
  /** Include the description of each listed change request. */
  readonly withBody?: true;
  /**
   * When present, only change requests whose head (source) branch is this
   * branch are listed. The host asks this to find the one change request of a
   * branch: a list of the most recently updated would miss it in a busy
   * repository. An adapter still lists change requests from forks with the
   * same branch name; the host sets those aside itself.
   */
  readonly headBranch?: string;
}

export type ForgeReadSection =
  | "description"
  | "commits"
  | "files"
  | "diff"
  | "checks"
  | "reviews"
  | "threads";

export interface ForgeReadRequest extends ForgeChangeRequestRequest {
  readonly sections: ReadonlyArray<ForgeReadSection>;
  readonly maxDiffBytes: number;
}

export interface ForgeCreateRequest extends ForgeRepositoryRequest {
  readonly baseBranch: string;
  readonly headBranch: string;
  readonly title: string;
  readonly body: string;
  readonly draft: boolean;
}

export type ForgeChangeRequestUpdate =
  | { readonly kind: "edit"; readonly title?: string; readonly body?: string }
  | { readonly kind: "draft"; readonly draft: boolean }
  | { readonly kind: "state"; readonly state: "open" | "closed" }
  | { readonly kind: "retarget"; readonly baseBranch: string };

export interface ForgeUpdateRequest extends ForgeChangeRequestRequest {
  readonly change: ForgeChangeRequestUpdate;
}

export interface ForgeCommentRequest extends ForgeChangeRequestRequest {
  readonly body: string;
  /** Replies in this thread when present. */
  readonly threadId?: string;
}

export interface ForgeResolveThreadRequest extends ForgeChangeRequestRequest {
  readonly threadId: string;
  readonly resolved: boolean;
}

export interface ForgeLineComment {
  readonly path: string;
  readonly side: "left" | "right";
  readonly line: number;
  readonly startLine?: number;
  readonly body: string;
}

export interface ForgeReviewRequest extends ForgeChangeRequestRequest {
  readonly event: "comment" | "approve" | "request-changes";
  /** The head the person read; a moved head answers `stale`. */
  readonly headSha: string;
  readonly body?: string;
  readonly comments?: ReadonlyArray<ForgeLineComment>;
}

export interface ForgeReviewersRequest extends ForgeChangeRequestRequest {
  readonly add: ReadonlyArray<string>;
  readonly remove: ReadonlyArray<string>;
}

export type ForgeMergeMethod = "merge" | "squash" | "rebase";

export interface ForgeMergeRequest extends ForgeChangeRequestRequest {
  readonly method: ForgeMergeMethod;
  readonly expectedHeadSha: string;
}

export interface ForgeAutoMergeRequest extends ForgeChangeRequestRequest {
  readonly enabled: boolean;
  readonly method: ForgeMergeMethod;
  readonly expectedHeadSha: string;
}

export interface ForgeCiLogsRequest extends ForgeChangeRequestRequest {
  readonly check?: string;
  readonly tailLines: number;
  readonly maxBytes: number;
}

export interface ForgeCiRerunRequest extends ForgeChangeRequestRequest {
  readonly check?: string;
  readonly headSha?: string;
  /** The host's cap on reruns per run, counted by the forge. */
  readonly maxReruns: number;
}

export interface ForgeCiRerunStart extends ForgeChangeRequestRequest {
  readonly plan: Extract<ForgeCiRerunPlan, { status: "planned" }>;
}

// Model types, after the neutral table every forge maps onto.

export type ForgeCheckState =
  | "pending"
  | "awaiting-approval"
  | "passed"
  | "failed"
  | "skipped"
  | "cancelled";

export interface ForgeCheck {
  readonly name: string;
  readonly kind: "run" | "status" | "job";
  readonly state: ForgeCheckState;
  readonly required: boolean;
  readonly url?: string;
  readonly runId?: string;
  readonly jobId?: string;
}

export type ForgeReviewDecision = "none" | "pending" | "approved" | "changes-requested";

export interface ForgeThread {
  readonly id: string;
  readonly resolved: boolean;
  readonly outdated: boolean;
  readonly path?: string;
  readonly author: string;
  readonly excerpt: string;
}

export interface ForgeMergeQueueState {
  readonly kind: "merge-queue" | "merge-train";
  readonly position?: number;
  /** Forge text, set once the queue or train removed the change request. */
  readonly removedReason?: string;
}

export interface ForgeChangeRequest {
  readonly number: number;
  readonly forgeId?: string;
  readonly url: string;
  readonly title: string;
  /** Only on a list that requested descriptions with `withBody`. */
  readonly body?: string;
  readonly state: "open" | "closed" | "merged";
  readonly draft: boolean;
  readonly author: string;
  readonly baseBranch: string;
  readonly headBranch: string;
  readonly headSha?: string;
  readonly crossRepository?: boolean;
  readonly createdAt?: string;
  readonly updatedAt: string;
  readonly mergeability?: "mergeable" | "conflicting" | "unknown";
  readonly checks?: "pending" | "passing" | "failing";
  readonly review?: ForgeReviewDecision;
  readonly reviewRequestedFrom?: ReadonlyArray<string>;
  readonly queue?: ForgeMergeQueueState;
  /** Absent when unread. Only a reported label can satisfy a label requirement. */
  readonly labels?: ReadonlyArray<string>;
}

// Results. Every result is a union on `status` that includes `unavailable`.

export interface ForgeUnavailable {
  readonly status: "unavailable";
  readonly reason:
    | "signed-out"
    | "forbidden"
    | "not-found"
    | "rate-limited"
    | "timeout"
    | "malformed"
    | "failed";
  readonly retryAfterSeconds?: number;
}

export type ForgeRepositoryResult =
  | {
      readonly status: "read";
      readonly forgeId?: string;
      /** The forge's canonical path, when it differs after a rename or move. */
      readonly path?: string;
      readonly defaultBranch?: string;
    }
  | ForgeUnavailable;

export type ForgeViewerResult =
  | { readonly status: "read"; readonly login: string }
  | ForgeUnavailable;

export type ForgeListResult =
  | { readonly status: "listed"; readonly changeRequests: ReadonlyArray<ForgeChangeRequest> }
  | ForgeUnavailable;

export type ForgeChangeRequestResult =
  | {
      readonly status: "read";
      readonly changeRequest: ForgeChangeRequest;
      readonly body?: string;
      readonly commits?: ReadonlyArray<{ readonly sha: string; readonly title: string }>;
      readonly files?: ReadonlyArray<{ readonly path: string }>;
      readonly diff?: { readonly text: string; readonly truncated: boolean };
      readonly checks?: ReadonlyArray<ForgeCheck>;
      readonly reviewDecision?: ForgeReviewDecision;
      readonly threads?: ReadonlyArray<ForgeThread>;
      /**
       * The methods this change request may be merged with now, where the
       * forge decides per change request (a GitLab project's merge method and
       * squash option, and the merge request's own squash setting). Absent
       * when the forge does not say; the host then offers its usual methods.
       */
      readonly mergeMethods?: ReadonlyArray<ForgeMergeMethod>;
      /**
       * The forge must rebase the head branch onto its base before it can
       * merge it. Absent when the forge does not say.
       */
      readonly rebaseNeeded?: boolean;
      /**
       * Merges of this change request join a merge train, which rebases on
       * its own. Absent when the forge does not say.
       */
      readonly train?: boolean;
    }
  | ForgeUnavailable;

export type ForgeWriteRefusal =
  | "invalid"
  | "not-open"
  | "not-closed"
  | "merged"
  | "not-found"
  | "own-change-request"
  | "not-allowed"
  | "failed";

export type ForgeWriteResult =
  | { readonly status: "done" }
  | { readonly status: "stale"; readonly currentHeadSha: string }
  | { readonly status: "refused"; readonly reason: ForgeWriteRefusal }
  | ForgeUnavailable;

export type ForgeMergeResult =
  | ForgeWriteResult
  | { readonly status: "merged"; readonly mergeCommit?: string }
  | { readonly status: "queued"; readonly queue: ForgeMergeQueueState };

export type ForgeAutoMergeResult =
  | ForgeWriteResult
  | { readonly status: "enabled" | "disabled" }
  | { readonly status: "queued"; readonly queue: ForgeMergeQueueState };

export type ForgeActivityAuthorRole = "member" | "bot" | "outside";

export interface ForgeActivity {
  /** False if any read needed for readiness was incomplete or inconclusive. */
  readonly complete: boolean;
  readonly checksComplete: boolean;
  readonly reviewComplete: boolean;
  readonly discussionsComplete: boolean;
  readonly workflowApproval: boolean;
  readonly comments: ReadonlyArray<{
    readonly id: string;
    readonly at: string;
    readonly author: string;
    readonly authorRole: ForgeActivityAuthorRole;
    readonly body: string;
    readonly threadId?: string;
  }>;
  readonly queueEnqueues?: ReadonlyArray<{ readonly id: string; readonly at: string }>;
  readonly queueRemovals: ReadonlyArray<{
    readonly id: string;
    readonly at: string;
    readonly reason?: string;
  }>;
  readonly behind: boolean;
  readonly mergeCommit?: string;
  /** An explicit empty list clears forge gates. Absence is unknown. */
  readonly mergeBlockers?: ReadonlyArray<
    "draft" | "approval" | "discussions" | "checks" | "rebase" | "conflict" | "other"
  >;
}

export type ForgeObservation =
  | {
      readonly status: "observed";
      readonly changeRequest: ForgeChangeRequest;
      readonly checks: ReadonlyArray<ForgeCheck>;
      readonly reviewDecision: ForgeReviewDecision;
      readonly unresolvedThreads: ReadonlyArray<
        ForgeThread & { readonly authorRole?: ForgeActivityAuthorRole }
      >;
      readonly autoMerge: boolean;
      /** An adapter may omit activity. Only complete activity can establish readiness. */
      readonly activity?: ForgeActivity;
    }
  | ForgeUnavailable;

export type ForgeCiLogsResult =
  | {
      readonly status: "read";
      readonly headSha: string;
      readonly logs: ReadonlyArray<
        | {
            readonly check: string;
            readonly status: "log";
            readonly log: string;
            readonly truncated: boolean;
          }
        | { readonly check: string; readonly status: "no-log" }
      >;
    }
  | { readonly status: "refused"; readonly reason: "not-open" | "no-such-check" }
  | ForgeUnavailable;

export type ForgeCiRerunPlan =
  | {
      readonly status: "planned";
      readonly headSha: string;
      readonly runs: ReadonlyArray<{ readonly id: string; readonly checks: ReadonlyArray<string> }>;
    }
  | {
      readonly status: "refused";
      readonly reason: "not-open" | "no-such-check" | "not-finished" | "not-head" | "cap-reached";
    }
  | ForgeUnavailable;

export type ForgeCiRerunResult =
  | { readonly status: "rerun"; readonly checks: ReadonlyArray<string> }
  | { readonly status: "stale"; readonly currentHeadSha: string }
  | ForgeUnavailable;

/**
 * What this person may do on one change request, which is separate from what
 * the forge supports. The host hides an action the viewer may not take.
 */
export interface ForgeViewerPermissions {
  readonly merge: boolean;
  readonly approve: boolean;
  readonly pushToHead: boolean;
}

export type ForgeViewerPermissionsResult =
  | { readonly status: "read"; readonly permissions: ForgeViewerPermissions }
  | ForgeUnavailable;

/**
 * One forge's adapter. The four reads are always present; every other method
 * is present exactly when its capability is declared.
 */
export interface ForgeAdapter {
  readonly kind: typeof FORGE_ADAPTER_CONTRIBUTION_KIND;
  /** An open forge token, such as `gitlab`. */
  readonly forge: ForgeKind;
  readonly displayName: string;
  /** Values this host does not know are ignored. */
  readonly capabilities: ReadonlyArray<string>;
  readonly hosts: {
    /** Pure, no I/O. `signedIn`: hosts where the host holds this forge's sign-in. */
    readonly claims: (host: ForgeHost, signedIn: ReadonlySet<ForgeHost>) => boolean;
    /** Repository path segments this forge holds, within 2 to 22. */
    readonly segments: { readonly min: number; readonly max: number };
  };
  readonly readRepository: ForgeCall<ForgeRepositoryRequest, ForgeRepositoryResult>;
  readonly viewer: ForgeCall<ForgeHostRequest, ForgeViewerResult>;
  readonly listChangeRequests: ForgeCall<ForgeListRequest, ForgeListResult>;
  readonly readChangeRequest: ForgeCall<ForgeReadRequest, ForgeChangeRequestResult>;
  readonly createChangeRequest?: ForgeCall<ForgeCreateRequest, ForgeWriteResult>;
  readonly updateChangeRequest?: ForgeCall<ForgeUpdateRequest, ForgeWriteResult>;
  readonly comment?: ForgeCall<ForgeCommentRequest, ForgeWriteResult>;
  readonly resolveThread?: ForgeCall<ForgeResolveThreadRequest, ForgeWriteResult>;
  readonly review?: ForgeCall<ForgeReviewRequest, ForgeWriteResult>;
  readonly unapprove?: ForgeCall<ForgeChangeRequestRequest, ForgeWriteResult>;
  readonly requestReviewers?: ForgeCall<ForgeReviewersRequest, ForgeWriteResult>;
  readonly merge?: ForgeCall<ForgeMergeRequest, ForgeMergeResult>;
  readonly setAutoMerge?: ForgeCall<ForgeAutoMergeRequest, ForgeAutoMergeResult>;
  readonly observe?: ForgeCall<ForgeObserveRequest, ForgeObservation>;
  readonly readCiLogs?: ForgeCall<ForgeCiLogsRequest, ForgeCiLogsResult>;
  readonly planCiRerun?: ForgeCall<ForgeCiRerunRequest, ForgeCiRerunPlan>;
  readonly rerunCi?: ForgeCall<ForgeCiRerunStart, ForgeCiRerunResult>;
  readonly viewerPermissions?: ForgeCall<ForgeChangeRequestRequest, ForgeViewerPermissionsResult>;
}

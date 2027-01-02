import { Schema, Struct } from "effect";
import { NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ThreadId } from "./threadId";
import { CodeCheckoutId } from "./checkoutThreads";
import {
  CodePullRequestReactionContent,
  CodePullRequestReactionGroup,
  CodePullRequestReviewChangedFile,
  CodePullRequestReviewCheck,
  CodePullRequestReviewComment,
  CodePullRequestReviewCommit,
  CodePullRequestReviewOpinion,
  CodePullRequestReviewSection,
  MAX_CODE_PULL_REQUEST_REVIEW_ITEMS,
} from "./codeOperations";
import { UtcTimestamp } from "./events";
import { GithubRepositoryName, GithubRepositoryOwner } from "./githubCatalogue";
import { GithubRepositoryHost } from "./githubOnboarding";
import { HubMemberId } from "./hubAndSpokes";
import { ProjectId } from "./projects";
import { ProviderInstanceId, ProviderModelId } from "./providers";
import { ForgeHost, ForgeRepositoryCoordinates, ForgeRepositoryPath } from "./forgeIdentity";
import { PullRequestLinkId } from "./pullRequestIdentity";
import {
  MAX_PULL_REQUEST_CHECK_RUNS,
  PullRequestCheckCounts,
  PullRequestCheckItem,
  PullRequestLineCount,
  PullRequestMerging,
} from "./threadBoardPullRequests";

const encoder = new TextEncoder();
const boundedNonEmptyText = (maximumBytes: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.makeFilter(
      (value) => encoder.encode(value).byteLength <= maximumBytes && !value.includes("\0"),
    ),
  );
const githubUpdatedAt = Schema.String.check(
  Schema.makeFilter((value) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value)),
);
const branchName = boundedNonEmptyText(255).check(
  Schema.makeFilter((value) => !/\s/.test(value) && !value.includes("..")),
);
const boundedText = (maximumBytes: number) =>
  Schema.String.check(
    Schema.makeFilter(
      (value) => encoder.encode(value).byteLength <= maximumBytes && !value.includes("\0"),
    ),
  );
const uniqueArray = <S extends Schema.Top>(schema: S, maximum: number) =>
  Schema.Array(schema).check(
    Schema.makeFilter(
      (values) =>
        values.length <= maximum &&
        new Set(values.map((value) => String(value))).size === values.length,
    ),
  );
const PullRequestUrl = Schema.String.check(
  Schema.isMaxLength(2_048),
  Schema.makeFilter((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && url.username === "" && url.password === "";
    } catch {
      return false;
    }
  }),
);
const boundedReviewArray = <S extends Schema.Top>(schema: S) =>
  Schema.Array(schema).check(
    Schema.makeFilter((values) => values.length <= MAX_CODE_PULL_REQUEST_REVIEW_ITEMS),
  );

/**
 * A forge other than GitHub that a client can ask the Pull requests views to
 * include. An older client never names one, so its views stay GitHub's alone.
 */
export const CodeProjectPullRequestForge = Schema.Literal("gitlab");
export type CodeProjectPullRequestForge = typeof CodeProjectPullRequestForge.Type;
const RequestedForges = uniqueArray(CodeProjectPullRequestForge, 1);

const isGithubRepositoryOwner = Schema.is(GithubRepositoryOwner);
const isGithubRepositoryName = Schema.is(GithubRepositoryName);
const isGithubRepositoryHost = Schema.is(GithubRepositoryHost);
const isForgeRepositoryPath = Schema.is(ForgeRepositoryPath);
const isForgeHost = Schema.is(ForgeHost);

/**
 * Without `forge` the repository is GitHub's, held to GitHub's own owner, name
 * and host patterns exactly as before. With `forge: "gitlab"` the owner is the
 * project's namespace (nested groups included), the name its last segment, and
 * `owner/name` must be a forge repository path.
 */
const repositoryFitsForge = (fields: {
  readonly forge?: CodeProjectPullRequestForge | undefined;
  readonly repositoryOwner: string;
  readonly repositoryName: string;
  readonly host?: string | undefined;
}): boolean =>
  fields.forge === undefined
    ? isGithubRepositoryOwner(fields.repositoryOwner) &&
      isGithubRepositoryName(fields.repositoryName) &&
      (fields.host === undefined || isGithubRepositoryHost(fields.host))
    : !fields.repositoryName.includes("/") &&
      isForgeRepositoryPath(`${fields.repositoryOwner}/${fields.repositoryName}`) &&
      (fields.host === undefined || isForgeHost(fields.host));
const RepositoryFitsForge = Schema.makeFilter(repositoryFitsForge);

export const MAX_CODE_PROJECT_PULL_REQUEST_ROWS = 100;
export const MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DESCRIPTION_BYTES = 256 * 1024;
export const MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DIFF_BYTES = 1024 * 1024;
export const MAX_CODE_PROJECT_PULL_REQUEST_PROJECTS = 1_000;
export const MAX_CODE_PROJECT_PULL_REQUEST_LINKED_THREADS = 32;
export const MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_REQUESTS = 32;
/** Failing checks kept from one pull request's already-fetched rollup. */
export const MAX_CODE_PROJECT_PULL_REQUEST_FAILING_CHECKS = 8;

/**
 * Cached read of the host-local Project-scoped active pull-request projection.
 * There is no refresh flag: GitHub is reached only by a refresh command or, for
 * Projects that opted in, the bounded background refresh cadence.
 */
export const CodeProjectPullRequestQuery = Schema.Struct({
  version: Schema.Literal(1),
  threadId: Schema.optional(ThreadId),
  /**
   * Forges besides GitHub the client can show. The view echoes it only when
   * the host includes them; absent, the view is GitHub's alone, as before.
   */
  forges: Schema.optional(RequestedForges),
});
export type CodeProjectPullRequestQuery = typeof CodeProjectPullRequestQuery.Type;

export const CodeProjectPullRequestRefreshCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("refresh-all"),
    forges: Schema.optional(RequestedForges),
    /**
     * A person opened a list of pull requests rather than pressed Refresh. The
     * host then reads only the Projects whose last read is old, and not again
     * the merged and closed pull requests it knows. An older host refuses a
     * field it lacks, so only a window on the host's own computer sends it.
     */
    occasion: Schema.optional(Schema.Literal("opened")),
  }),
  Schema.Struct({
    kind: Schema.Literal("refresh-project"),
    projectId: ProjectId,
    forges: Schema.optional(RequestedForges),
  }),
]);
export type CodeProjectPullRequestRefreshCommand = typeof CodeProjectPullRequestRefreshCommand.Type;

export const CodeProjectPullRequestStaleReason = Schema.Literals([
  "github-signed-out",
  "rate-limited",
  "timeout",
  "malformed",
  "disconnected",
  "refresh-failed",
]);
export type CodeProjectPullRequestStaleReason = typeof CodeProjectPullRequestStaleReason.Type;

export const CodeProjectPullRequestFreshness = Schema.Struct({
  status: Schema.Literals(["fresh", "stale", "empty"]),
  staleReason: Schema.optional(CodeProjectPullRequestStaleReason),
  lastSuccessfulRefreshAt: Schema.optional(UtcTimestamp),
  retryAfter: Schema.optional(UtcTimestamp),
});
export type CodeProjectPullRequestFreshness = typeof CodeProjectPullRequestFreshness.Type;

export const CodeProjectPullRequestConnection = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("connected"),
    projectId: ProjectId,
    projectName: boundedNonEmptyText(512),
    /** Set for a GitLab repository; absent means GitHub. */
    forge: Schema.optional(CodeProjectPullRequestForge),
    repositoryOwner: Schema.String,
    repositoryName: Schema.String,
    /**
     * The repository's GitHub host when it is not github.com. A GitLab
     * repository always names its host, gitlab.com included.
     */
    host: Schema.optional(Schema.String),
  }).check(
    RepositoryFitsForge,
    Schema.makeFilter(
      (connection) => connection.forge === undefined || connection.host !== undefined,
    ),
  ),
  Schema.Struct({
    kind: Schema.Literal("unconnected"),
    projectId: ProjectId,
    projectName: boundedNonEmptyText(512),
    /**
     * The Project's remote names a GitLab address where GitLab holds no
     * sign-in, so its merge requests cannot be read until the person signs in.
     */
    signedOut: Schema.optional(
      Schema.Struct({
        forge: CodeProjectPullRequestForge,
        host: ForgeHost,
      }),
    ),
  }),
]);
export type CodeProjectPullRequestConnection = typeof CodeProjectPullRequestConnection.Type;

/**
 * Freshness is tracked per connected Project. A global snapshot timestamp is
 * not enough: refreshing one repository must not make an untouched repository
 * look like an authoritative empty result.
 */
export const CodeProjectPullRequestProjectFreshness = Schema.Struct({
  projectId: ProjectId,
  freshness: CodeProjectPullRequestFreshness,
});
export type CodeProjectPullRequestProjectFreshness =
  typeof CodeProjectPullRequestProjectFreshness.Type;

/**
 * Honest per-Project state of the opt-in background refresh cadence.
 * `unavailable` is a full stop — `gh` is missing or unauthenticated — that
 * only a successful explicit refresh or a re-enable can clear. `backing-off`
 * keeps the last sync position: a failed observation never advances it.
 */
export const CodeProjectPullRequestBackgroundRefreshState = Schema.Struct({
  projectId: ProjectId,
  state: Schema.Literals(["disabled", "scheduled", "backing-off", "unavailable"]),
  nextObservationAt: Schema.optional(UtcTimestamp),
});
export type CodeProjectPullRequestBackgroundRefreshState =
  typeof CodeProjectPullRequestBackgroundRefreshState.Type;

export const CodeProjectPullRequestChecksSummary = Schema.Literals([
  "unknown",
  "pending",
  "passing",
  "failing",
]);
export type CodeProjectPullRequestChecksSummary = typeof CodeProjectPullRequestChecksSummary.Type;

export const CodeProjectPullRequestReviewSummary = Schema.Literals([
  "unknown",
  "none",
  "pending",
  "approved",
  "changes-requested",
]);
export type CodeProjectPullRequestReviewSummary = typeof CodeProjectPullRequestReviewSummary.Type;

export const CodeProjectPullRequestState = Schema.Literals(["unknown", "open", "merged", "closed"]);
export type CodeProjectPullRequestState = typeof CodeProjectPullRequestState.Type;

export const CodeProjectPullRequestMergeability = Schema.Literals([
  "mergeable",
  "conflicting",
  "unknown",
]);
export type CodeProjectPullRequestMergeability = typeof CodeProjectPullRequestMergeability.Type;

export const CodeProjectPullRequestMergeMethod = Schema.Literals(["merge", "squash", "rebase"]);
export type CodeProjectPullRequestMergeMethod = typeof CodeProjectPullRequestMergeMethod.Type;

export const CodeProjectPullRequestDirectMergeMethod = Schema.Literals([
  "merge",
  "squash",
  "rebase",
  "fast-forward",
]);
export type CodeProjectPullRequestDirectMergeMethod =
  typeof CodeProjectPullRequestDirectMergeMethod.Type;

export const CodeProjectPullRequestMergeCommand = Schema.Struct({
  projectId: ProjectId,
  /** Set for a GitLab merge request; absent means a GitHub pull request. */
  forge: Schema.optional(CodeProjectPullRequestForge),
  repositoryOwner: Schema.String,
  repositoryName: Schema.String,
  number: PositiveInt,
  method: CodeProjectPullRequestDirectMergeMethod,
  /**
   * The head commit the person reviewed. The server refuses with `stale`
   * when the pull request's head no longer matches, so an approval cannot
   * merge a revision that was never on screen.
   */
  headSha: boundedNonEmptyText(64),
  /**
   * The person's confirmation of the head they reviewed and of the checks
   * the repository requires. A paired phone or web client must send it; the
   * local window's own confirmation step stands in for it there.
   */
  confirmed: Schema.optional(Schema.Literal(true)),
  /**
   * The branch the person confirmed this lands on. Pointing a pull request at
   * another base leaves its head as it was, so the head alone does not show it;
   * the server refuses with `stale` when the base is another one. Absent when
   * the caller confirmed a head alone.
   */
  baseBranch: Schema.optional(branchName),
}).check(RepositoryFitsForge);
export type CodeProjectPullRequestMergeCommand = typeof CodeProjectPullRequestMergeCommand.Type;

const CodeProjectPullRequestMergeRefusal = Schema.Literals([
  "not-authorized",
  "not-open",
  "not-mergeable",
  "stale",
  "conflict",
  "failed",
  "not-confirmed",
  "checks-not-passing",
  "checks-unknown",
]);
export type CodeProjectPullRequestMergeRefusal = typeof CodeProjectPullRequestMergeRefusal.Type;

const CodeProjectPullRequestMergeUnavailable = Schema.Literals([
  "disconnected",
  "unauthenticated",
  "unavailable",
]);
export type CodeProjectPullRequestMergeUnavailable =
  typeof CodeProjectPullRequestMergeUnavailable.Type;

/** The routes that merge a pull request. */
export const CODE_PULL_REQUEST_MERGE_PATHS = [
  "/api/code/project-pull-requests/merge",
  "/api/code/project-pull-requests/merge-stack",
  "/api/code/project-pull-requests/merge-when-ready",
] as const;

/**
 * Why an older host that asked for an owner unlock before a paired client's
 * merge refused this one. `missing`: no unlock came with it. `no-owner-list`: the
 * host is in no hub, or its hub grant leaves owners out, so it has no owner who
 * could give one. The rest repeat the host's check of the owner and the unlock.
 */
export const CodeOwnerMergeUnlockReason = Schema.Literals([
  "missing",
  "invalid",
  "no-owner-list",
  "not-an-owner",
  "owners-not-honored",
  "device-revoked",
  "hub-principal",
  "no-such-challenge",
  "expired",
  "wrong-owner",
  "action-mismatch",
  "signature-invalid",
  "user-verification-missing",
]);
export type CodeOwnerMergeUnlockReason = typeof CodeOwnerMergeUnlockReason.Type;

/**
 * Nothing merged: an older computer in a group asked a paired client's merge for
 * a fresh unlock on one of its owner devices. This version never answers it and
 * still reads it, so the person is told plainly. `hostMemberId` names this host on the hub, so
 * the owner device asks this host for the challenge; it is absent when the host
 * has no owner list.
 */
export const CodeOwnerMergeUnlockRefusal = Schema.Struct({
  status: Schema.Literal("owner-unlock-required"),
  reason: CodeOwnerMergeUnlockReason,
  hostMemberId: Schema.optional(HubMemberId),
});
export type CodeOwnerMergeUnlockRefusal = typeof CodeOwnerMergeUnlockRefusal.Type;

export const CodeProjectPullRequestMergeOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("merged"),
    number: PositiveInt,
    method: CodeProjectPullRequestDirectMergeMethod,
    mergedAt: UtcTimestamp,
  }),
  /**
   * GitLab accepted the merge but holds it in a merge train; it lands when
   * the train reaches it. Only a GitLab merge request answers this.
   */
  Schema.Struct({
    status: Schema.Literal("queued"),
    number: PositiveInt,
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: CodeProjectPullRequestMergeRefusal,
  }),
  Schema.Struct({
    status: Schema.Literal("unavailable"),
    reason: CodeProjectPullRequestMergeUnavailable,
  }),
  CodeOwnerMergeUnlockRefusal,
]);
export type CodeProjectPullRequestMergeOutcome = typeof CodeProjectPullRequestMergeOutcome.Type;

export const CODE_PROJECT_PULL_REQUEST_MERGE_RECORDED =
  "checkout.project-pull-request-merge-recorded@1";

/**
 * Journal record of one merge attempt that reached the server merge path:
 * which pull request, the head the person approved, the method, and how it
 * ended. The envelope's actor names the local user. It carries no
 * credential, title, or body; GitHub's history stays the record of what the
 * merge changed.
 */
export const CodeProjectPullRequestMergeRecorded = Schema.Struct({
  projectId: ProjectId,
  /** The repository's host when it is not github.com; absent means github.com. */
  repositoryHost: Schema.optional(GithubRepositoryHost),
  repositoryOwner: GithubRepositoryOwner,
  repositoryName: GithubRepositoryName,
  number: PositiveInt,
  method: CodeProjectPullRequestDirectMergeMethod,
  headSha: boundedNonEmptyText(64),
  /** Set for a merge confirmed on a paired phone or web client; absent for the local window. */
  caller: Schema.optional(Schema.Literals(["local-window", "remote-device"])),
  result: Schema.Union([
    Schema.Struct({ status: Schema.Literal("merged") }),
    Schema.Struct({
      status: Schema.Literal("refused"),
      reason: CodeProjectPullRequestMergeRefusal,
    }),
    Schema.Struct({
      status: Schema.Literal("unavailable"),
      reason: CodeProjectPullRequestMergeUnavailable,
    }),
    Schema.Struct({
      status: Schema.Literal("failed"),
      reason: Schema.Literals(["aborted", "error"]),
    }),
  ]),
});
export type CodeProjectPullRequestMergeRecorded = typeof CodeProjectPullRequestMergeRecorded.Type;
export const decodeCodeProjectPullRequestMergeRecorded = Schema.decodeUnknownSync(
  CodeProjectPullRequestMergeRecorded,
  STRICT_DECODE_OPTIONS,
);

/**
 * The audit records' `@1` fields without GitHub's repository coordinates; their
 * `@2` puts the forge-neutral repository in their place, with its host
 * required. A writer appends `@1` whenever the repository fits it.
 */

export const CODE_PROJECT_PULL_REQUEST_MERGE_RECORDED_V2 =
  "checkout.project-pull-request-merge-recorded@2";
/**
 * Who allowed a merge or auto-merge: the person in their own window, the
 * person answering the agent's ask for that one act, the Project's Agents may
 * merge switch, or a routine that allows merging.
 */
export const CodeProjectPullRequestMergeAllowedBy = Schema.Literals([
  "person",
  "approved",
  "agents-may-merge",
  "routine",
]);
export type CodeProjectPullRequestMergeAllowedBy = typeof CodeProjectPullRequestMergeAllowedBy.Type;

/**
 * `@2` of {@link CodeProjectPullRequestMergeRecorded}. Only `@2` holds what a
 * GitLab merge records besides `@1`'s fields, so `@1`'s decoder keeps refusing
 * them and GitHub keeps writing `@1` exactly as before.
 */
export const CodeProjectPullRequestMergeRecordedV2 = Schema.Struct({
  ...CodeProjectPullRequestMergeRecorded.mapFields(
    Struct.omit(["repositoryHost", "repositoryOwner", "repositoryName", "caller", "result"]),
  ).fields,
  repository: ForgeRepositoryCoordinates,
  /** Absent for the local window, as in `@1`; `agent` for an agent's merge. */
  caller: Schema.optional(Schema.Literals(["local-window", "remote-device", "agent"])),
  allowedBy: Schema.optional(CodeProjectPullRequestMergeAllowedBy),
  /**
   * The head GitLab showed after Octant rebased the branch for this merge.
   * Present only when Octant ran that rebase, a force-push of the branch,
   * which `allowedBy` covers too.
   */
  rebasedHeadSha: Schema.optional(boundedNonEmptyText(64)),
  result: Schema.Union([
    ...CodeProjectPullRequestMergeRecorded.fields.result.members,
    /** GitLab holds the merge in a merge train. */
    Schema.Struct({ status: Schema.Literal("queued") }),
  ]),
});
export type CodeProjectPullRequestMergeRecordedV2 =
  typeof CodeProjectPullRequestMergeRecordedV2.Type;
export const decodeCodeProjectPullRequestMergeRecordedV2 = Schema.decodeUnknownSync(
  CodeProjectPullRequestMergeRecordedV2,
  STRICT_DECODE_OPTIONS,
);

export const MAX_CODE_PROJECT_PULL_REQUEST_STACK_MERGE = 10;

/**
 * Merge a whole stack in one step, from the bottom. The server reads every
 * pull request first and refuses the stack whole unless each one's base is the
 * head branch of the one before it; it then merges one at a time and stops at
 * the first that does not merge.
 */
export const CodeProjectPullRequestStackMergeCommand = Schema.Struct({
  projectId: ProjectId,
  /** Set for a stack of GitLab merge requests; absent means GitHub. */
  forge: Schema.optional(CodeProjectPullRequestForge),
  repositoryOwner: Schema.String,
  repositoryName: Schema.String,
  method: CodeProjectPullRequestMergeMethod,
  confirmed: Schema.Literal(true),
  /** The branch the person confirmed the whole stack lands on. */
  baseBranch: Schema.optional(branchName),
  items: Schema.Array(
    Schema.Struct({
      number: PositiveInt,
      headSha: boundedNonEmptyText(64),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_CODE_PROJECT_PULL_REQUEST_STACK_MERGE)),
}).check(RepositoryFitsForge);
export type CodeProjectPullRequestStackMergeCommand =
  typeof CodeProjectPullRequestStackMergeCommand.Type;

export const CodeProjectPullRequestStackMergeOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("merged"),
    merged: Schema.Array(PositiveInt),
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: Schema.Literals([
      "not-authorized",
      "not-confirmed",
      "empty",
      "too-long",
      "duplicate",
      "not-a-chain",
      "unreadable",
      "base-changed",
      "stale",
    ]),
  }),
  Schema.Struct({
    status: Schema.Literal("stopped"),
    merged: Schema.Array(PositiveInt),
    stoppedAt: PositiveInt,
    /**
     * The branch the layer it stopped at was pointed at for its merge, and
     * stays pointed at: the layer below has landed there, so its old base
     * would strand it.
     */
    retargetedTo: Schema.optional(branchName),
    outcome: Schema.Union([
      Schema.Struct({ status: Schema.Literal("not-landed") }),
      Schema.Struct({
        status: Schema.Literal("refused"),
        reason: CodeProjectPullRequestMergeRefusal,
      }),
      Schema.Struct({
        status: Schema.Literal("unavailable"),
        reason: CodeProjectPullRequestMergeUnavailable,
      }),
    ]),
  }),
  CodeOwnerMergeUnlockRefusal,
]);
export type CodeProjectPullRequestStackMergeOutcome =
  typeof CodeProjectPullRequestStackMergeOutcome.Type;

/**
 * Rebase a whole stack in one action, bottom first. The host reads every pull
 * request first and refuses the stack whole unless each is open, at the head
 * the person confirmed, one chain on `baseBranch`, and its head can be pushed.
 * It rebases each layer onto the one below in a scratch worktree of its own,
 * and pushes every layer with a lease on the head it read, or nothing.
 */
export const CodeProjectPullRequestStackRebaseCommand = Schema.Struct({
  projectId: ProjectId,
  repositoryOwner: GithubRepositoryOwner,
  repositoryName: GithubRepositoryName,
  confirmed: Schema.Literal(true),
  /** The branch the person confirmed the bottom layer is rebased onto. */
  baseBranch: branchName,
  items: Schema.Array(
    Schema.Struct({
      number: PositiveInt,
      headSha: boundedNonEmptyText(64),
    }),
  ).check(Schema.isMinLength(1)),
});
export type CodeProjectPullRequestStackRebaseCommand =
  typeof CodeProjectPullRequestStackRebaseCommand.Type;

const CodeProjectPullRequestStackRebaseRefusal = Schema.Literals([
  "not-authorized",
  "not-confirmed",
  "empty",
  "duplicate",
  "not-a-chain",
  "unreadable",
  "base-changed",
  "stale",
  "head-not-pushable",
  /** GitHub could not say whether the person may push a fork layer's branch; try again. */
  "push-permission-unreadable",
]);
export type CodeProjectPullRequestStackRebaseRefusal =
  typeof CodeProjectPullRequestStackRebaseRefusal.Type;

const CodeProjectPullRequestStackRebaseLayer = Schema.Struct({
  number: PositiveInt,
  oldHead: boundedNonEmptyText(64),
  newHead: boundedNonEmptyText(64),
});

export const CodeProjectPullRequestStackRebaseOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("rebased"),
    layers: Schema.Array(CodeProjectPullRequestStackRebaseLayer),
    /**
     * Branches a thread checkout on this host holds. They are never reset:
     * each now differs from its pull request until the person pulls it.
     */
    divergedBranches: Schema.Array(branchName),
  }),
  Schema.Struct({ status: Schema.Literal("up-to-date") }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: CodeProjectPullRequestStackRebaseRefusal,
  }),
  Schema.Struct({
    status: Schema.Literal("conflict"),
    /** The layer whose rebase stopped; nothing was pushed. */
    number: PositiveInt,
    /** Up to 20 conflicting paths, as Git named them. */
    paths: Schema.Array(boundedNonEmptyText(4_096)).check(Schema.isMaxLength(20)),
  }),
  Schema.Struct({
    status: Schema.Literal("push-refused"),
    /** Layers whose branch the remote holds at the new head, read back after the push stopped. */
    moved: Schema.Array(PositiveInt),
    /** Layers whose branch could not be read back, so whether they moved is unknown. */
    unconfirmed: Schema.optional(Schema.Array(PositiveInt)),
    /** Branches of moved layers a thread checkout on this host holds, as for `rebased`. */
    divergedBranches: Schema.optional(Schema.Array(branchName)),
  }),
  Schema.Struct({
    status: Schema.Literal("unavailable"),
    reason: CodeProjectPullRequestMergeUnavailable,
  }),
  Schema.Struct({ status: Schema.Literal("busy") }),
  /** A Git command before the push ran past its time limit; nothing was pushed. */
  Schema.Struct({ status: Schema.Literal("timed-out") }),
]);
export type CodeProjectPullRequestStackRebaseOutcome =
  typeof CodeProjectPullRequestStackRebaseOutcome.Type;

export const CODE_PROJECT_PULL_REQUEST_STACK_REBASE_RECORDED =
  "checkout.project-pull-request-stack-rebase-recorded@1";

/**
 * Journal record of one stack rebase that reached the host: every layer it
 * read, the heads it moved from and to, and how it ended. The envelope's
 * actor names the person or the device paired as the person, so each
 * force-push is recorded with who allowed it. No projection reads it.
 */
export const CodeProjectPullRequestStackRebaseRecorded = Schema.Struct({
  projectId: ProjectId,
  /** The repository's host when it is not github.com; absent means github.com. */
  repositoryHost: Schema.optional(GithubRepositoryHost),
  repositoryOwner: GithubRepositoryOwner,
  repositoryName: GithubRepositoryName,
  baseBranch: branchName,
  /** The base commit the bottom layer was rebased onto, once it was read. */
  baseTip: Schema.optional(boundedNonEmptyText(64)),
  layers: Schema.Array(
    Schema.Struct({
      number: PositiveInt,
      /** `OWNER/NAME` of the repository the head branch lives in, once read. */
      headRepository: Schema.optional(boundedNonEmptyText(512)),
      branch: Schema.optional(branchName),
      oldHead: boundedNonEmptyText(64),
      newHead: Schema.optional(boundedNonEmptyText(64)),
    }),
  ),
  result: Schema.Union([
    Schema.Struct({ status: Schema.Literal("rebased") }),
    Schema.Struct({ status: Schema.Literal("up-to-date") }),
    Schema.Struct({
      status: Schema.Literal("refused"),
      reason: CodeProjectPullRequestStackRebaseRefusal,
    }),
    Schema.Struct({ status: Schema.Literal("conflict"), number: PositiveInt }),
    Schema.Struct({
      status: Schema.Literal("push-refused"),
      moved: Schema.Array(PositiveInt),
      unconfirmed: Schema.optional(Schema.Array(PositiveInt)),
    }),
    Schema.Struct({
      status: Schema.Literal("unavailable"),
      reason: CodeProjectPullRequestMergeUnavailable,
    }),
    Schema.Struct({ status: Schema.Literal("busy") }),
    Schema.Struct({ status: Schema.Literal("timed-out") }),
    /**
     * Written just before the first push, naming each layer's old and new
     * head: a force-push the host started is journaled with who allowed it
     * even if the host stops before it can record how the push ended.
     */
    Schema.Struct({ status: Schema.Literal("pushing") }),
  ]),
});
export type CodeProjectPullRequestStackRebaseRecorded =
  typeof CodeProjectPullRequestStackRebaseRecorded.Type;

export const CODE_PROJECT_PULL_REQUEST_STACK_REBASE_RECORDED_V2 =
  "checkout.project-pull-request-stack-rebase-recorded@2";
/** `@2` of {@link CodeProjectPullRequestStackRebaseRecorded}. */
export const CodeProjectPullRequestStackRebaseRecordedV2 = Schema.Struct({
  ...CodeProjectPullRequestStackRebaseRecorded.mapFields(
    Struct.omit(["repositoryHost", "repositoryOwner", "repositoryName"]),
  ).fields,
  repository: ForgeRepositoryCoordinates,
});
export type CodeProjectPullRequestStackRebaseRecordedV2 =
  typeof CodeProjectPullRequestStackRebaseRecordedV2.Type;

/** A GitHub pull request the person selects for a new thread. */
const GithubPullRequestTarget = {
  projectId: ProjectId,
  repositoryOwner: GithubRepositoryOwner,
  repositoryName: GithubRepositoryName,
  number: PositiveInt,
} as const;

/**
 * The pull request or merge request one of the person's actions names. Every
 * struct that spreads it checks {@link RepositoryFitsForge}, so without
 * `forge` the repository is held to GitHub's patterns exactly as before.
 */
const CodeProjectPullRequestActionTarget = {
  projectId: ProjectId,
  /** Set for a GitLab merge request; absent means a GitHub pull request. */
  forge: Schema.optional(CodeProjectPullRequestForge),
  repositoryOwner: Schema.String,
  repositoryName: Schema.String,
  number: PositiveInt,
} as const;

/**
 * A pull request or GitLab merge request by itself, as a Merge when ready
 * command and the switches view name it. Without `forge` it is held to
 * GitHub's patterns exactly as the GitHub-only switch target is.
 */
export const CodeProjectPullRequestForgeTarget = Schema.Struct({
  ...CodeProjectPullRequestActionTarget,
}).check(RepositoryFitsForge);
export type CodeProjectPullRequestForgeTarget = typeof CodeProjectPullRequestForgeTarget.Type;

export const CodeProjectPullRequestLabel = Schema.String.check(
  Schema.makeFilter(
    (value) =>
      value.length >= 1 &&
      value.length <= 50 &&
      !value.includes("\0") &&
      !/[\n\r,]/.test(value) &&
      value.trim() === value,
  ),
);

export const MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_LINE_COMMENTS = 50;
export const MAX_CODE_PROJECT_PULL_REQUEST_CANDIDATE_REVIEWERS = 100;

const PullRequestNodeId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_=-]{1,128}$/));
const BodySha256Hex = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

export const CodeProjectPullRequestReviewerLogin = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,126}[A-Za-z0-9])?$/),
);
export type CodeProjectPullRequestReviewerLogin = typeof CodeProjectPullRequestReviewerLogin.Type;

export const CodeProjectPullRequestReviewLineComment = Schema.Struct({
  path: boundedNonEmptyText(1_024).check(
    Schema.makeFilter(
      (value) =>
        !value.startsWith("/") && !value.includes("\\") && !value.split("/").includes(".."),
    ),
  ),
  side: Schema.Literals(["LEFT", "RIGHT"]),
  line: PositiveInt,
  startLine: Schema.optional(PositiveInt),
  body: boundedNonEmptyText(65_536),
}).check(
  Schema.makeFilter(
    (comment) => comment.startLine === undefined || comment.startLine <= comment.line,
  ),
);
export type CodeProjectPullRequestReviewLineComment =
  typeof CodeProjectPullRequestReviewLineComment.Type;

const ReviewLineComments = Schema.Array(CodeProjectPullRequestReviewLineComment).check(
  Schema.isMaxLength(MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_LINE_COMMENTS),
);

/**
 * The person's own pull-request actions: labels, comments, inline review
 * comments, review replies, reviewer requests, title/description edits with
 * optimistic conflict detection, reactions, close, and reopen. The person's
 * act is the approval; free-text bodies are never journaled.
 */
export const CodeProjectPullRequestActionCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("labels"),
    ...CodeProjectPullRequestActionTarget,
    add: Schema.Array(CodeProjectPullRequestLabel).check(Schema.isMaxLength(20)),
    remove: Schema.Array(CodeProjectPullRequestLabel).check(Schema.isMaxLength(20)),
  }).check(Schema.makeFilter((command) => command.add.length + command.remove.length > 0)),
  Schema.Struct({
    kind: Schema.Literal("comment"),
    ...CodeProjectPullRequestActionTarget,
    body: boundedNonEmptyText(65_536),
  }),
  Schema.Struct({
    kind: Schema.Literal("reply"),
    ...CodeProjectPullRequestActionTarget,
    reviewThreadId: PullRequestNodeId,
    body: boundedNonEmptyText(65_536),
  }),
  Schema.Struct({
    kind: Schema.Literal("approve"),
    ...CodeProjectPullRequestActionTarget,
    headSha: boundedNonEmptyText(64),
    body: Schema.optional(boundedNonEmptyText(65_536)),
    comments: Schema.optional(ReviewLineComments),
  }),
  Schema.Struct({
    kind: Schema.Literal("request-changes"),
    ...CodeProjectPullRequestActionTarget,
    headSha: boundedNonEmptyText(64),
    body: Schema.optional(boundedNonEmptyText(65_536)),
    comments: Schema.optional(ReviewLineComments),
  }).check(
    Schema.makeFilter(
      (command) => command.body !== undefined || (command.comments?.length ?? 0) > 0,
    ),
  ),
  Schema.Struct({
    kind: Schema.Literal("review-comment"),
    ...CodeProjectPullRequestActionTarget,
    headSha: boundedNonEmptyText(64),
    body: Schema.optional(boundedNonEmptyText(65_536)),
    comments: Schema.Array(CodeProjectPullRequestReviewLineComment).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_LINE_COMMENTS),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("request-reviewers"),
    ...CodeProjectPullRequestActionTarget,
    add: Schema.Array(CodeProjectPullRequestReviewerLogin).check(Schema.isMaxLength(20)),
    remove: Schema.Array(CodeProjectPullRequestReviewerLogin).check(Schema.isMaxLength(20)),
  }).check(Schema.makeFilter((command) => command.add.length + command.remove.length > 0)),
  Schema.Struct({
    kind: Schema.Literal("edit"),
    ...CodeProjectPullRequestActionTarget,
    title: Schema.optional(boundedNonEmptyText(1_024)),
    body: Schema.optional(boundedText(MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DESCRIPTION_BYTES)),
    expectedBodySha256: Schema.optional(BodySha256Hex),
    expectedUpdatedAt: Schema.optional(githubUpdatedAt),
  }).check(
    Schema.makeFilter(
      (command) =>
        (command.title !== undefined || command.body !== undefined) &&
        (command.body === undefined ||
          command.expectedBodySha256 !== undefined ||
          command.expectedUpdatedAt !== undefined),
    ),
  ),
  Schema.Struct({
    kind: Schema.Literal("react"),
    ...CodeProjectPullRequestActionTarget,
    subjectId: PullRequestNodeId,
    content: CodePullRequestReactionContent,
    remove: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    kind: Schema.Literal("close"),
    ...CodeProjectPullRequestActionTarget,
  }),
  Schema.Struct({
    kind: Schema.Literal("reopen"),
    ...CodeProjectPullRequestActionTarget,
  }),
]).check(RepositoryFitsForge);
export type CodeProjectPullRequestActionCommand = typeof CodeProjectPullRequestActionCommand.Type;
export type CodeProjectPullRequestActionKind = CodeProjectPullRequestActionCommand["kind"];

const CodeProjectPullRequestActionRefusal = Schema.Literals([
  "not-authorized",
  "invalid",
  "not-open",
  "not-closed",
  "merged",
  "label-not-found",
  "reviewer-not-found",
  "stale",
  "own-pull-request",
  "failed",
]);

export const CodeProjectPullRequestActionOutcome = Schema.Union([
  Schema.Struct({ status: Schema.Literal("done") }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: CodeProjectPullRequestActionRefusal,
  }),
  Schema.Struct({
    status: Schema.Literal("unavailable"),
    reason: CodeProjectPullRequestMergeUnavailable,
  }),
]);
export type CodeProjectPullRequestActionOutcome = typeof CodeProjectPullRequestActionOutcome.Type;

export const MAX_CODE_PROJECT_PULL_REQUEST_REPOSITORY_LABELS = 100;
export const MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_THREADS = 50;

/** The one pull request whose labels and review threads the person's controls read. */
export const CodeProjectPullRequestActionContextQuery = Schema.Struct({
  ...CodeProjectPullRequestActionTarget,
}).check(RepositoryFitsForge);
export type CodeProjectPullRequestActionContextQuery =
  typeof CodeProjectPullRequestActionContextQuery.Type;

/**
 * What the person's controls need to name: the labels on the pull request, the
 * labels the repository already has (the host never creates one), the review
 * threads a reply can go to, and when available the currently requested and
 * candidate reviewers. Read-only and never journaled; the thread excerpt is
 * the first comment's start, shown so the person knows which thread a reply
 * answers.
 */
export const CodeProjectPullRequestActionContext = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("read"),
    labels: Schema.Array(CodeProjectPullRequestLabel).check(Schema.isMaxLength(50)),
    repositoryLabels: Schema.Array(CodeProjectPullRequestLabel).check(
      Schema.isMaxLength(MAX_CODE_PROJECT_PULL_REQUEST_REPOSITORY_LABELS),
    ),
    reviewThreads: Schema.Array(
      Schema.Struct({
        id: PullRequestNodeId,
        resolved: Schema.Boolean,
        outdated: Schema.Boolean,
        path: boundedText(1_024),
        author: boundedText(255),
        excerpt: boundedText(400),
      }),
    ).check(Schema.isMaxLength(MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_THREADS)),
    requestedReviewers: Schema.optional(
      Schema.Array(CodeProjectPullRequestReviewerLogin).check(
        Schema.isMaxLength(MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_REQUESTS),
      ),
    ),
    candidateReviewers: Schema.optional(
      Schema.Array(CodeProjectPullRequestReviewerLogin).check(
        Schema.isMaxLength(MAX_CODE_PROJECT_PULL_REQUEST_CANDIDATE_REVIEWERS),
      ),
    ),
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: Schema.Literal("not-authorized"),
  }),
  Schema.Struct({
    status: Schema.Literal("unavailable"),
    reason: CodeProjectPullRequestMergeUnavailable,
  }),
]);
export type CodeProjectPullRequestActionContext = typeof CodeProjectPullRequestActionContext.Type;

export const CODE_PROJECT_PULL_REQUEST_ACTION_RECORDED =
  "checkout.project-pull-request-action-recorded@1";

/**
 * Journal record of one pull-request action that reached the server. The
 * envelope's actor is the local user or paired device. A comment, review,
 * title, or description keeps only its length or count, never its text, and
 * no record carries a credential.
 */
export const CodeProjectPullRequestActionRecorded = Schema.Struct({
  projectId: ProjectId,
  /** The repository's host when it is not github.com; absent means github.com. */
  repositoryHost: Schema.optional(GithubRepositoryHost),
  repositoryOwner: GithubRepositoryOwner,
  repositoryName: GithubRepositoryName,
  number: PositiveInt,
  action: Schema.Literals([
    "labels",
    "comment",
    "reply",
    "approve",
    "request-changes",
    "review-comment",
    "request-reviewers",
    "edit",
    "react",
    "close",
    "reopen",
  ]),
  labels: Schema.optional(
    Schema.Struct({
      add: Schema.Array(CodeProjectPullRequestLabel),
      remove: Schema.Array(CodeProjectPullRequestLabel),
    }),
  ),
  reviewers: Schema.optional(
    Schema.Struct({
      add: Schema.Array(CodeProjectPullRequestReviewerLogin),
      remove: Schema.Array(CodeProjectPullRequestReviewerLogin),
    }),
  ),
  bodyBytes: Schema.optional(NonNegativeInt),
  titleBytes: Schema.optional(NonNegativeInt),
  lineCommentCount: Schema.optional(NonNegativeInt),
  reaction: Schema.optional(CodePullRequestReactionContent),
  result: Schema.Union([
    Schema.Struct({ status: Schema.Literal("done") }),
    Schema.Struct({
      status: Schema.Literal("refused"),
      reason: CodeProjectPullRequestActionRefusal,
    }),
    Schema.Struct({
      status: Schema.Literal("unavailable"),
      reason: CodeProjectPullRequestMergeUnavailable,
    }),
  ]),
});
export type CodeProjectPullRequestActionRecorded = typeof CodeProjectPullRequestActionRecorded.Type;

export const CODE_PROJECT_PULL_REQUEST_ACTION_RECORDED_V2 =
  "checkout.project-pull-request-action-recorded@2";
/** `@2` of {@link CodeProjectPullRequestActionRecorded}. */
export const CodeProjectPullRequestActionRecordedV2 = Schema.Struct({
  ...CodeProjectPullRequestActionRecorded.mapFields(
    Struct.omit(["repositoryHost", "repositoryOwner", "repositoryName"]),
  ).fields,
  repository: ForgeRepositoryCoordinates,
});
export type CodeProjectPullRequestActionRecordedV2 =
  typeof CodeProjectPullRequestActionRecordedV2.Type;

/**
 * Starts a dedicated checkout thread checked out on a managed worktree for one
 * pull request's head revision (including fork pull requests safely without
 * mutating the primary checkout) and links the pull request to that thread.
 */
export const CheckoutProjectPullRequestImplementationThreadCommand = Schema.Struct({
  ...GithubPullRequestTarget,
  providerInstanceId: Schema.optional(ProviderInstanceId),
  modelId: Schema.optional(ProviderModelId),
});
export type CheckoutProjectPullRequestImplementationThreadCommand =
  typeof CheckoutProjectPullRequestImplementationThreadCommand.Type;

export const CheckoutProjectPullRequestImplementationThreadOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("created"),
    threadId: ThreadId,
    projectId: ProjectId,
    title: boundedNonEmptyText(512),
    branch: branchName,
    crossRepository: Schema.Boolean,
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: Schema.Literals([
      "not-authorized",
      "not-open",
      "merged",
      "no-remote",
      "no-model",
      "branch-collision",
      "worktree-failed",
      "failed",
    ]),
    message: Schema.optional(boundedText(512)),
  }),
  Schema.Struct({
    status: Schema.Literal("unavailable"),
    reason: CodeProjectPullRequestMergeUnavailable,
    message: Schema.optional(boundedText(512)),
  }),
]);
export type CheckoutProjectPullRequestImplementationThreadOutcome =
  typeof CheckoutProjectPullRequestImplementationThreadOutcome.Type;

export const CheckoutProjectPullRequestLinkedThread = Schema.Struct({
  threadId: ThreadId,
  title: boundedNonEmptyText(512),
  /**
   * Set when the thread is linked only because it read the pull request: it
   * never wrote to it and the pull request is not on its branch. The thread is
   * listed with the pull request, and nothing automatic acts on it for the
   * pull request. Absent on a snapshot from before this was recorded.
   */
  viewedOnly: Schema.optional(Schema.Literal(true)),
  /** The primary checkout for Redraft, only when this thread records the person's Create. */
  openedByPerson: Schema.optional(Schema.Struct({ checkoutId: CodeCheckoutId })),
});
export type CheckoutProjectPullRequestLinkedThread =
  typeof CheckoutProjectPullRequestLinkedThread.Type;

/**
 * One failing check from the rollup the pull-request list already fetched.
 * That rollup names the check and when it finished; it carries no failure text
 * or log, so none is kept here and none is fetched.
 */
export const CodeProjectPullRequestFailingCheck = Schema.Struct({
  name: boundedNonEmptyText(512),
  completedAt: Schema.optional(githubUpdatedAt),
});
export type CodeProjectPullRequestFailingCheck = typeof CodeProjectPullRequestFailingCheck.Type;

/** A local watch's latest observation, joined only onto a row this window may read. */
export const PullRequestBabysitStatus = Schema.Literals([
  "checking",
  "connection",
  "draft",
  "approval",
  "label",
  "checks",
  "repair-check",
  "repair-review",
  "outside-review",
  "repair-branch",
  "repository",
  "ready",
  "attempt-limit",
  "feedback-limit",
  "needs-help",
  "thread-unavailable",
  "authority-lost",
]);
export type PullRequestBabysitStatus = typeof PullRequestBabysitStatus.Type;
export const CodeProjectPullRequestRow = Schema.Struct({
  babysit: Schema.optional(
    Schema.Struct({
      threadId: ThreadId,
      status: PullRequestBabysitStatus,
      checks: Schema.optional(Schema.Literals(["all", "required"])),
      stoppedAt: Schema.optional(UtcTimestamp),
      feedbackTurns: Schema.optional(NonNegativeInt),
      feedbackLimit: Schema.optional(PositiveInt),
      blockerDetail: Schema.optional(boundedNonEmptyText(512)),
      requiredLabel: Schema.optional(CodeProjectPullRequestLabel),
      readyHeadSha: Schema.optional(boundedNonEmptyText(64)),
    }),
  ),
  projectId: ProjectId,
  projectName: boundedNonEmptyText(512),
  /** Set for a GitLab merge request; absent means a GitHub pull request. */
  forge: Schema.optional(CodeProjectPullRequestForge),
  repositoryOwner: Schema.String,
  repositoryName: Schema.String,
  number: PositiveInt,
  title: boundedNonEmptyText(256),
  draft: Schema.Boolean,
  state: CodeProjectPullRequestState,
  mergeability: CodeProjectPullRequestMergeability,
  author: boundedNonEmptyText(128),
  baseBranch: branchName,
  headBranch: branchName,
  /**
   * Commit SHA at the tip of the pull request's head branch (`headRefOid`),
   * from the same list read as the rest of the row. Absent on a snapshot taken
   * before it was recorded or on a pull request known only from a thread.
   */
  headSha: Schema.optional(boundedNonEmptyText(64)),
  updatedAt: githubUpdatedAt,
  /**
   * When the pull request was opened, from the same list read. Absent on a
   * snapshot taken before that fact was recorded, and on a pull request known
   * only from a thread.
   */
  createdAt: Schema.optional(githubUpdatedAt),
  checks: CodeProjectPullRequestChecksSummary,
  review: CodeProjectPullRequestReviewSummary,
  /**
   * Logins asked to review, from the same list read as the rest of the row.
   * Absent on a snapshot taken before that fact was recorded; that is not a
   * request.
   */
  reviewRequestedFrom: Schema.optional(
    Schema.Array(boundedNonEmptyText(128)).check(
      Schema.isMaxLength(MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_REQUESTS),
      Schema.makeFilter(
        (values) => new Set(values.map((value) => value.toLowerCase())).size === values.length,
      ),
    ),
  ),
  /**
   * Failing checks from the same list read as the summary. Absent on a
   * snapshot taken before that fact was recorded; that is not a failure.
   */
  failingChecks: Schema.optional(
    Schema.Array(CodeProjectPullRequestFailingCheck).check(
      Schema.isMaxLength(MAX_CODE_PROJECT_PULL_REQUEST_FAILING_CHECKS),
    ),
  ),
  /**
   * Present, and true, only when the head branch lives in a fork: `headBranch`
   * then names a branch of another repository, so it says nothing about this
   * Project's checkouts. Absent on a same-repository row and on a snapshot
   * taken before that fact was recorded.
   */
  crossRepository: Schema.optional(Schema.Literal(true)),
  /**
   * Added and removed lines of the whole pull request. Absent when the host has
   * not read them (a snapshot from before they were recorded, or a pull request
   * known only from a thread); absent is not zero.
   */
  additions: Schema.optional(PullRequestLineCount),
  deletions: Schema.optional(PullRequestLineCount),
  /**
   * Checks passed out of counted, from the same rollup as `checks`. Absent when
   * the rollup named no check the host counts, or was not read.
   */
  checkCounts: Schema.optional(PullRequestCheckCounts),
  /**
   * Individual check runs from the same rollup as `checks`, sorted failing then
   * pending first and bounded to `MAX_PULL_REQUEST_CHECK_RUNS`. Absent on
   * snapshots recorded before individual runs were carried or when no check was
   * named.
   */
  checkRuns: Schema.optional(
    Schema.Array(PullRequestCheckItem).check(Schema.isMaxLength(MAX_PULL_REQUEST_CHECK_RUNS)),
  ),
  /** Set when the host capped `checkRuns` from a larger rollup. */
  checkRunsTruncated: Schema.optional(Schema.Boolean),
  /**
   * Set only on an open pull request that is on its way in: auto-merge is on
   * (`auto-merge`) or it sits in the merge queue (`queued`; absent when the
   * queue could not be read). Absent otherwise, and on a snapshot from before
   * this was recorded.
   */
  merging: Schema.optional(PullRequestMerging),
  /**
   * Stable host-local pull-request link identity when the pull request is known
   * to the forge identity owner. Absent on snapshots recorded before link
   * identity existed or for unlinked repository pull requests.
   */
  linkId: Schema.optional(PullRequestLinkId),
  linkedThreads: Schema.Array(CheckoutProjectPullRequestLinkedThread).check(
    Schema.isMaxLength(MAX_CODE_PROJECT_PULL_REQUEST_LINKED_THREADS),
  ),
}).check(RepositoryFitsForge);
export type CodeProjectPullRequestRow = typeof CodeProjectPullRequestRow.Type;

/**
 * Current authorized active-row projection. The private bounded cache may also
 * contain merged and closed rows for board summaries.
 */
export const CodeProjectPullRequestView = Schema.Struct({
  version: Schema.Literal(1),
  query: CodeProjectPullRequestQuery,
  projects: Schema.Array(CodeProjectPullRequestConnection).check(
    Schema.makeFilter(
      (projects) =>
        projects.length <= MAX_CODE_PROJECT_PULL_REQUEST_PROJECTS &&
        new Set(projects.map((project) => String(project.projectId))).size === projects.length,
    ),
  ),
  rows: Schema.Array(CodeProjectPullRequestRow).check(
    Schema.isMaxLength(MAX_CODE_PROJECT_PULL_REQUEST_ROWS),
  ),
  repositoriesTruncated: Schema.Boolean,
  pullRequestsTruncated: Schema.Boolean,
  freshness: CodeProjectPullRequestFreshness,
  projectFreshness: Schema.optional(
    Schema.Array(CodeProjectPullRequestProjectFreshness).check(
      Schema.makeFilter(
        (entries) =>
          entries.length <= MAX_CODE_PROJECT_PULL_REQUEST_PROJECTS &&
          new Set(entries.map((entry) => String(entry.projectId))).size === entries.length,
      ),
    ),
  ),
  backgroundRefresh: Schema.optional(
    Schema.Array(CodeProjectPullRequestBackgroundRefreshState).check(
      Schema.makeFilter(
        (entries) =>
          entries.length <= MAX_CODE_PROJECT_PULL_REQUEST_PROJECTS &&
          new Set(entries.map((entry) => String(entry.projectId))).size === entries.length,
      ),
    ),
  ),
  generatedAt: UtcTimestamp,
});
export type CodeProjectPullRequestView = typeof CodeProjectPullRequestView.Type;

export const decodeCodeProjectPullRequestQuery = Schema.decodeUnknownSync(
  CodeProjectPullRequestQuery,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestRefreshCommand = Schema.decodeUnknownSync(
  CodeProjectPullRequestRefreshCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestMergeCommand = Schema.decodeUnknownSync(
  CodeProjectPullRequestMergeCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestMergeOutcome = Schema.decodeUnknownSync(
  CodeProjectPullRequestMergeOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestView = Schema.decodeUnknownSync(
  CodeProjectPullRequestView,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestRow = Schema.decodeUnknownSync(
  CodeProjectPullRequestRow,
  STRICT_DECODE_OPTIONS,
);

/**
 * Cached read of one in-memory Project-scoped pull-request detail snapshot.
 * There is no refresh flag: GitHub is reached only by an explicit refresh
 * command.
 */
export const CodeProjectPullRequestDetailQuery = Schema.Struct({
  projectId: ProjectId,
  /** Set for a GitLab merge request; absent means a GitHub pull request. */
  forge: Schema.optional(CodeProjectPullRequestForge),
  repositoryOwner: Schema.String,
  repositoryName: Schema.String,
  number: PositiveInt,
}).check(RepositoryFitsForge);
export type CodeProjectPullRequestDetailQuery = typeof CodeProjectPullRequestDetailQuery.Type;

export const CodeProjectPullRequestDetailRefreshCommand = Schema.Struct({
  projectId: ProjectId,
  /** Set for a GitLab merge request; absent means a GitHub pull request. */
  forge: Schema.optional(CodeProjectPullRequestForge),
  repositoryOwner: Schema.String,
  repositoryName: Schema.String,
  number: PositiveInt,
}).check(RepositoryFitsForge);
export type CodeProjectPullRequestDetailRefreshCommand =
  typeof CodeProjectPullRequestDetailRefreshCommand.Type;

export const CodeProjectPullRequestDetailSection = CodePullRequestReviewSection;
export type CodeProjectPullRequestDetailSection = typeof CodeProjectPullRequestDetailSection.Type;

export const CodeProjectPullRequestDetailObserved = Schema.Struct({
  state: Schema.Literal("observed"),
  freshness: Schema.Literals(["fresh", "stale"]),
  ambiguous: Schema.Boolean,
  staleSections: uniqueArray(CodeProjectPullRequestDetailSection, 7),
  number: PositiveInt,
  url: PullRequestUrl,
  title: boundedText(1_024),
  pullRequestState: Schema.Literals(["open", "merged", "closed", "draft"]),
  baseRepository: boundedNonEmptyText(512),
  baseBranch: branchName,
  headRepository: boundedText(512),
  headBranch: branchName,
  /** Empty when the read carried no head commit; a merge then refuses as stale. */
  headSha: Schema.String.check(Schema.isMaxLength(64)),
  author: boundedText(255),
  mergeability: Schema.optional(CodeProjectPullRequestMergeability),
  matchesDeliveryBranch: Schema.Literal(false),
  description: boundedText(MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DESCRIPTION_BYTES),
  /** Authoritative SHA-256 of the observed description, for optimistic conflict detection. */
  bodySha256: Schema.optional(BodySha256Hex),
  updatedAt: Schema.optional(githubUpdatedAt),
  pullRequestNodeId: Schema.optional(PullRequestNodeId),
  reactions: Schema.optional(
    Schema.Array(CodePullRequestReactionGroup).check(Schema.isMaxLength(8)),
  ),
  diff: boundedText(MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DIFF_BYTES),
  diffTruncated: Schema.Boolean,
  commits: boundedReviewArray(CodePullRequestReviewCommit),
  files: boundedReviewArray(CodePullRequestReviewChangedFile),
  checks: boundedReviewArray(CodePullRequestReviewCheck),
  /** Counted checks (`passed`/`total`) from the full rollup when available. */
  checkCounts: Schema.optional(PullRequestCheckCounts),
  /** Set when the host capped `checks` from a larger rollup. */
  checksTruncated: Schema.optional(Schema.Boolean),
  reviews: boundedReviewArray(CodePullRequestReviewOpinion),
  comments: boundedReviewArray(CodePullRequestReviewComment),
  /**
   * The forge's own review decision, read where reviews are not listed one by
   * one (a GitLab merge request). Absent for a GitHub pull request, whose
   * `reviews` carry it.
   */
  reviewDecision: Schema.optional(
    Schema.Literals(["none", "pending", "approved", "changes-requested"]),
  ),
  /**
   * How a GitLab merge request may be merged, read with the detail: the
   * methods its project allows for it, whether the viewer may merge it or
   * turn its Merge when ready off (its author may, without merge rights),
   * whether auto-merge is on, and whether the project merges through a merge
   * train. A viewer field is absent when that read failed. Absent for a
   * GitHub pull request.
   */
  mergeOptions: Schema.optional(
    Schema.Struct({
      methods: uniqueArray(CodeProjectPullRequestMergeMethod, 3).check(Schema.isMinLength(1)),
      viewerMayMerge: Schema.optional(Schema.Boolean),
      viewerMayCancelAutoMerge: Schema.optional(Schema.Boolean),
      autoMerge: Schema.optional(Schema.Boolean),
      train: Schema.optional(Schema.Boolean),
      /** A confirmed rebase on this head stops for review before any merge. */
      rebaseNeeded: Schema.optional(Schema.Boolean),
    }),
  ),
});
export type CodeProjectPullRequestDetailObserved = typeof CodeProjectPullRequestDetailObserved.Type;

export const CodeProjectPullRequestDetail = Schema.Union([
  CodeProjectPullRequestDetailObserved,
  Schema.Struct({
    state: Schema.Literal("unavailable"),
  }),
  Schema.Struct({
    state: Schema.Literal("empty"),
  }),
]);
export type CodeProjectPullRequestDetail = typeof CodeProjectPullRequestDetail.Type;

/**
 * Current authorized detail snapshot. Process-local only: never journaled.
 */
export const CodeProjectPullRequestDetailView = Schema.Struct({
  version: Schema.Literal(1),
  query: CodeProjectPullRequestDetailQuery,
  detail: CodeProjectPullRequestDetail,
  freshness: CodeProjectPullRequestFreshness,
  linkedThreads: Schema.Array(CheckoutProjectPullRequestLinkedThread).check(
    Schema.isMaxLength(MAX_CODE_PROJECT_PULL_REQUEST_LINKED_THREADS),
  ),
  generatedAt: UtcTimestamp,
});
export type CodeProjectPullRequestDetailView = typeof CodeProjectPullRequestDetailView.Type;

export const decodeCodeProjectPullRequestDetailQuery = Schema.decodeUnknownSync(
  CodeProjectPullRequestDetailQuery,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestDetailRefreshCommand = Schema.decodeUnknownSync(
  CodeProjectPullRequestDetailRefreshCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestDetailView = Schema.decodeUnknownSync(
  CodeProjectPullRequestDetailView,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestStackMergeCommand = Schema.decodeUnknownSync(
  CodeProjectPullRequestStackMergeCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestStackMergeOutcome = Schema.decodeUnknownSync(
  CodeProjectPullRequestStackMergeOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestStackRebaseCommand = Schema.decodeUnknownSync(
  CodeProjectPullRequestStackRebaseCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestStackRebaseOutcome = Schema.decodeUnknownSync(
  CodeProjectPullRequestStackRebaseOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestStackRebaseRecorded = Schema.decodeUnknownSync(
  CodeProjectPullRequestStackRebaseRecorded,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestActionCommand = Schema.decodeUnknownSync(
  CodeProjectPullRequestActionCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestActionContextQuery = Schema.decodeUnknownSync(
  CodeProjectPullRequestActionContextQuery,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestActionContext = Schema.decodeUnknownSync(
  CodeProjectPullRequestActionContext,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestActionOutcome = Schema.decodeUnknownSync(
  CodeProjectPullRequestActionOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutProjectPullRequestImplementationThreadCommand = Schema.decodeUnknownSync(
  CheckoutProjectPullRequestImplementationThreadCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutProjectPullRequestImplementationThreadOutcome = Schema.decodeUnknownSync(
  CheckoutProjectPullRequestImplementationThreadOutcome,
  STRICT_DECODE_OPTIONS,
);

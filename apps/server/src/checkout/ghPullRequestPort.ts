import { spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import {
  MAX_CODE_PROJECT_PULL_REQUEST_FAILING_CHECKS,
  MAX_PULL_REQUEST_CHECK_COUNT,
  MAX_PULL_REQUEST_CHECK_RUNS,
  MAX_PULL_REQUEST_LINE_COUNT,
  type CodeCheckoutId,
  type CodeProjectPullRequestMergeMethod,
  type CodePullRequestReactionContent,
  type CodePullRequestReactionGroup,
  type ThreadId,
  type PullRequestCheckCounts,
  type PullRequestCheckItem,
  type PullRequestMerging,
} from "@octant/contracts";
import { childProcessEnvironment } from "../childProcessEnvironment";
import type {
  ForgePullRequestPort,
  ForgeRepository,
  ForgeActivePullRequestListResult,
  ForgeActivePullRequestRow,
  ForgeDeliveryTarget,
  ForgePullRequestIdentity,
  ForgePullRequestMergeResult,
  ForgePullRequestRequest,
  ForgePullRequestResult,
  ForgePullRequestReviewResult,
  ForgePullRequestReviewSection,
  ForgePullRequestUpdate,
  ForgePullRequestUpdateResult,
} from "./forgePullRequestPorts";

const MAX_GH_OUTPUT_BYTES = 1_048_576;
const MAX_TITLE_BYTES = 512;
const MAX_BODY_BYTES = 1_048_576;
const DEFAULT_GH_TIMEOUT_MS = 30_000;
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const BRANCH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const NODE_ID_PATTERN = /^[A-Za-z0-9+/=_-]{1,128}$/;

export interface GhCommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr?: string;
  readonly timedOut?: boolean;
  /** stdout lost its start to `stdoutTailBytes`. */
  readonly stdoutCut?: true;
}

/** Whether `gh` says it is signed out. With no login at all it exits 4 and asks GitHub nothing. */
export function ghSignedOut(result: GhCommandResult): boolean {
  return (
    result.exitCode === 4 ||
    /HTTP 401|bad credentials|authentication required|not logged in/i.test(
      `${result.stderr ?? ""}\n${result.stdout}`,
    )
  );
}

export interface GhCommandOptions {
  readonly environment: NodeJS.ProcessEnv;
  readonly stdin: string | undefined;
  /**
   * Keep only this many bytes from the end of stdout instead of failing past
   * the output limit. A failed CI job's log is read for its end, and the
   * biggest logs are the failures an agent most needs to read.
   */
  readonly stdoutTailBytes?: number;
}

export interface GhCommandPort {
  run(
    arguments_: readonly string[],
    options: GhCommandOptions,
    signal: AbortSignal,
  ): Promise<GhCommandResult>;
}

const ACTIVE_PR_LIST_FIELDS = [
  "id",
  "number",
  "title",
  "isDraft",
  "state",
  "mergeable",
  "author",
  "createdAt",
  "updatedAt",
  "url",
  "baseRefName",
  "headRefName",
  "headRefOid",
  "isCrossRepository",
  "statusCheckRollup",
  "reviewDecision",
  "reviewRequests",
  "additions",
  "deletions",
  "autoMergeRequest",
].join(",");

/**
 * `gh pr list` has no merge-queue field and no base repository node ID, so one
 * read-only GraphQL query per listed repository reads the base repository node
 * ID, canonical owner/name, and open pull-request node IDs / merge-queue state.
 * Its failure leaves those fields unrecorded and never fails the list.
 */
const MERGE_QUEUE_QUERY =
  "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){id owner{login} name pullRequests(states:OPEN,first:100,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{number id isInMergeQueue}}}}";

/**
 * Read-only lookup of the base repository's stable GitHub node ID and canonical
 * owner/name (which follows renames and transfers). Its failure leaves the
 * repository node ID unrecorded and never fails a pull-request observation.
 */
const BASE_REPOSITORY_IDENTITY_QUERY =
  "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){id owner{login} name}}";

/**
 * Single read-only GraphQL query that accompanies `observeReviewByIdentity`:
 * reads the base repository's canonical identity plus the pull request's node
 * ID and reaction summaries for the pull request, its reviews, and its
 * comments. Missing fields stay absent and never fail an observation.
 */
const REVIEW_EXTRAS_QUERY =
  "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){id owner{login} name pullRequest(number:$number){id reactionGroups{content viewerHasReacted reactors{totalCount}} reviews(first:100){nodes{id reactionGroups{content viewerHasReacted reactors{totalCount}}}} comments(first:100){nodes{id reactionGroups{content viewerHasReacted reactors{totalCount}}}}}}}";

const ISSUE_CLOSURE_QUERY =
  "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issue(number:$number){number title timelineItems(last:25,itemTypes:[CLOSED_EVENT]){pageInfo{hasPreviousPage} nodes{... on ClosedEvent{createdAt closer{... on PullRequest{number repository{owner{login} name}}}}}}}}}";

const VIEWER_LOGIN_QUERY = "query{viewer{login}}";

const MAX_ISSUE_CLOSURE_EVENTS = 25;

const MAX_PR_REVIEW_ITEMS = 500;
const MAX_PR_DESCRIPTION_BYTES = 256 * 1024;
const PR_VIEW_FIELDS = [
  "id",
  "number",
  "title",
  "state",
  "isDraft",
  "mergeable",
  "updatedAt",
  "body",
  "author",
  "baseRefName",
  "baseRefOid",
  "headRefName",
  "headRefOid",
  "url",
  "commits",
  "files",
  "statusCheckRollup",
  "reviews",
  "comments",
  "additions",
  "deletions",
  "autoMergeRequest",
  "mergedAt",
  "mergedBy",
  "closingIssuesReferences",
].join(",");

export class GhPullRequestPort implements ForgePullRequestPort {
  readonly #command: GhCommandPort;
  readonly #resolveTarget: (
    threadId: ThreadId,
    checkoutId?: CodeCheckoutId,
  ) => Promise<ForgeDeliveryTarget | undefined>;
  readonly #environment: NodeJS.ProcessEnv;

  constructor(options: {
    readonly command: GhCommandPort;
    readonly resolveTarget: (
      threadId: ThreadId,
      checkoutId?: CodeCheckoutId,
    ) => Promise<ForgeDeliveryTarget | undefined>;
    readonly inheritedEnvironment?: NodeJS.ProcessEnv;
  }) {
    this.#command = options.command;
    this.#resolveTarget = options.resolveTarget;
    this.#environment = sanitizeGhEnvironment(options.inheritedEnvironment ?? process.env);
  }

  async ensure(
    request: ForgePullRequestRequest,
    signal: AbortSignal,
  ): Promise<ForgePullRequestResult> {
    if (!validText(request.title, MAX_TITLE_BYTES) || !validBody(request.body)) {
      return { status: "unavailable", code: "invalid-target" };
    }
    let resolved: ForgeDeliveryTarget | undefined;
    try {
      resolved = await this.#resolveTarget(request.threadId, request.checkoutId);
    } catch {
      return { status: "unavailable", code: "invalid-target" };
    }
    const resolvedTarget = validateTarget(resolved);
    if (resolved === undefined || resolvedTarget === undefined) {
      return { status: "unavailable", code: "invalid-target" };
    }
    // A named head keeps the delivery target's head owner: it is a branch of
    // the same repository, checked out in one of its worktrees.
    const deliveryTarget =
      request.headBranch === undefined
        ? resolved
        : { ...resolved, head: `${resolvedTarget.headOwner}:${request.headBranch}` };
    const target = validateTarget(deliveryTarget);
    if (target === undefined) return { status: "unavailable", code: "invalid-target" };
    const { host } = deliveryTarget;

    const before = await this.#observe(deliveryTarget, target, signal);
    if (before.status === "unavailable") return before;
    if (before.pullRequest !== undefined) {
      return { status: "existing", pullRequest: before.pullRequest };
    }

    const baseBranch = request.baseBranch ?? deliveryTarget.baseBranch;
    if (
      baseBranch !== deliveryTarget.baseBranch &&
      !(await this.#isOpenStackParent(
        host,
        deliveryTarget.baseRepository,
        baseBranch,
        target,
        signal,
      ))
    ) {
      return { status: "unavailable", code: "invalid-base" };
    }

    let createExitCode = 1;
    try {
      const created = await this.#command.run(
        [
          "pr",
          "create",
          ...ghRepositoryArguments(host, deliveryTarget.baseRepository),
          "--base",
          baseBranch,
          "--head",
          deliveryTarget.head,
          "--title",
          request.title,
          "--body-file",
          "-",
          ...(request.draft === true ? ["--draft"] : []),
        ],
        { environment: this.#environment, stdin: request.body },
        signal,
      );
      createExitCode = created.exitCode;
    } catch {
      // Creation may have reached GitHub before the local command failed. Re-observe exactly once.
    }
    const after = await this.#observe(deliveryTarget, target, signal);
    if (after.status === "unavailable") return after;
    if (after.pullRequest === undefined) {
      return { status: "unavailable", code: "pr-create-unavailable" };
    }
    return createExitCode === 0
      ? { status: "created", pullRequest: after.pullRequest, draft: request.draft === true }
      : { status: "existing", pullRequest: after.pullRequest };
  }

  /**
   * Change the open pull request of the thread's own delivery branch. Only the
   * title, the body, and the draft state can change; the pull request is
   * found by the delivery head, never by a number the caller names.
   */
  async update(
    request: ForgePullRequestUpdate,
    signal: AbortSignal,
  ): Promise<ForgePullRequestUpdateResult> {
    if (
      (request.title !== undefined && !validText(request.title, MAX_TITLE_BYTES)) ||
      (request.body !== undefined && !validBody(request.body)) ||
      (request.title === undefined && request.body === undefined && request.draft === undefined)
    ) {
      return { status: "unavailable", code: "invalid-target" };
    }
    let deliveryTarget: ForgeDeliveryTarget | undefined;
    try {
      deliveryTarget = await this.#resolveTarget(request.threadId, request.checkoutId);
    } catch {
      return { status: "unavailable", code: "invalid-target" };
    }
    const target = validateTarget(deliveryTarget);
    if (deliveryTarget === undefined || target === undefined) {
      return { status: "unavailable", code: "invalid-target" };
    }
    const { host } = deliveryTarget;
    const observed = await this.#observe(deliveryTarget, target, signal);
    if (observed.status === "unavailable") return observed;
    if (observed.pullRequest === undefined) return { status: "none" };
    const number = String(observed.pullRequest.number);
    const repository = observed.pullRequest.baseRepository;

    const steps: Array<{ readonly arguments_: readonly string[]; readonly stdin?: string }> = [];
    if (request.title !== undefined || request.body !== undefined) {
      steps.push({
        arguments_: [
          "pr",
          "edit",
          number,
          ...ghRepositoryArguments(host, repository),
          ...(request.title === undefined ? [] : ["--title", request.title]),
          ...(request.body === undefined ? [] : ["--body-file", "-"]),
        ],
        ...(request.body === undefined ? {} : { stdin: request.body }),
      });
    }
    if (request.draft !== undefined) {
      steps.push({
        arguments_: [
          "pr",
          "ready",
          number,
          ...ghRepositoryArguments(host, repository),
          ...(request.draft ? ["--undo"] : []),
        ],
      });
    }
    for (const step of steps) {
      let exitCode = 1;
      try {
        exitCode = (
          await this.#command.run(
            step.arguments_,
            { environment: this.#environment, stdin: step.stdin },
            signal,
          )
        ).exitCode;
      } catch {
        // The edit may have reached GitHub; the caller re-reads the pull request.
      }
      if (exitCode !== 0) return { status: "unavailable", code: "pr-update-unavailable" };
    }
    return {
      status: "updated",
      pullRequest: observed.pullRequest,
      ...(request.draft === undefined ? {} : { draft: request.draft }),
    };
  }

  /**
   * The pull request of the thread's own delivery branch in the given state,
   * found by the delivery head, never by a number the caller names. Closing
   * and reopening act on what this returns.
   */
  async locate(
    threadId: ThreadId,
    state: "open" | "closed",
    signal: AbortSignal,
    checkoutId?: CodeCheckoutId,
  ): Promise<
    | Readonly<{ status: "found"; pullRequest: ForgePullRequestIdentity }>
    | Readonly<{ status: "none" }>
    | Readonly<{ status: "unavailable" }>
  > {
    let deliveryTarget: ForgeDeliveryTarget | undefined;
    try {
      deliveryTarget = await this.#resolveTarget(threadId, checkoutId);
    } catch {
      return { status: "unavailable" };
    }
    const target = validateTarget(deliveryTarget);
    if (deliveryTarget === undefined || target === undefined) return { status: "unavailable" };
    const { host } = deliveryTarget;
    const observed = await this.#observe(deliveryTarget, target, signal, state);
    if (observed.status === "unavailable") return { status: "unavailable" };
    return observed.pullRequest === undefined
      ? { status: "none" }
      : { status: "found", pullRequest: observed.pullRequest };
  }

  /**
   * Whether `baseBranch` may carry a stacked pull request: a valid branch
   * other than the thread's own head, with an open pull request of its own in
   * the same repository. Anything the host cannot confirm is refused.
   */
  async #isOpenStackParent(
    host: string,
    repository: string,
    baseBranch: string,
    target: Readonly<{ headOwner: string; headBranch: string }>,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (!validBranch(baseBranch) || baseBranch === target.headBranch) return false;
    let result: GhCommandResult;
    try {
      result = await this.#command.run(
        [
          "pr",
          "list",
          ...ghRepositoryArguments(host, repository),
          "--head",
          baseBranch,
          "--state",
          "open",
          "--limit",
          "1",
          "--json",
          "number,headRefName",
        ],
        { environment: this.#environment, stdin: undefined },
        signal,
      );
    } catch {
      return false;
    }
    if (result.exitCode !== 0) return false;
    try {
      const rows: unknown = JSON.parse(result.stdout);
      return (
        Array.isArray(rows) &&
        rows.length === 1 &&
        isRecord(rows[0]) &&
        rows[0].headRefName === baseBranch &&
        Number.isSafeInteger(rows[0].number)
      );
    } catch {
      return false;
    }
  }

  /**
   * Observe every read-only section of the pull request linked to the thread's
   * delivery branch: description, commits, changed files, diff, checks, reviews,
   * and comments. This never mutates GitHub. Any section GitHub could not
   * refresh is reported in `staleSections` and makes the observation `ambiguous`
   * so the review window shows `Waiting` instead of a settled result.
   */
  async observeReview(
    request: {
      readonly threadId: ThreadId;
      readonly checkoutId?: CodeCheckoutId;
      readonly maxDiffBytes: number;
    },
    signal: AbortSignal,
  ): Promise<Exclude<ForgePullRequestReviewResult, { status: "unauthorized" }>> {
    let deliveryTarget: ForgeDeliveryTarget | undefined;
    try {
      deliveryTarget = await this.#resolveTarget(request.threadId, request.checkoutId);
    } catch {
      return { status: "unavailable" };
    }
    const target = validateTarget(deliveryTarget);
    if (deliveryTarget === undefined || target === undefined) return { status: "unavailable" };
    const { host } = deliveryTarget;

    const observed = await this.#observe(deliveryTarget, target, signal);
    if (observed.status === "unavailable") return { status: "unavailable" };
    if (observed.pullRequest === undefined) return { status: "none" };
    const identity = observed.pullRequest;

    const staleSections: ForgePullRequestReviewSection[] = [];
    const detail = await this.#viewReviewDetail(
      host,
      identity.baseRepository,
      identity.number,
      signal,
    );
    const diff = await this.#reviewDiff(
      host,
      identity.baseRepository,
      identity.number,
      request.maxDiffBytes,
      signal,
    );

    if (detail === undefined) {
      staleSections.push("description", "commits", "files", "checks", "reviews", "comments");
    }
    if (diff === undefined) staleSections.push("diff");

    const pullRequestNodeId = identity.pullRequestNodeId ?? detail?.pullRequestNodeId;
    return {
      status: "observed",
      freshness: staleSections.length === 0 ? "fresh" : "stale",
      ambiguous: staleSections.length > 0,
      staleSections,
      pullRequest: {
        number: identity.number,
        url: identity.url,
        title: detail?.title ?? "",
        state: detail?.state ?? "open",
        baseRepository: identity.baseRepository,
        ...(identity.canonicalBaseRepository === undefined
          ? {}
          : { canonicalBaseRepository: identity.canonicalBaseRepository }),
        baseBranch: identity.baseBranch,
        headRepository: identity.headOwner,
        headBranch: identity.headBranch,
        headSha: detail?.headSha ?? "",
        ...(detail?.baseSha === undefined ? {} : { baseSha: detail.baseSha }),
        author: detail?.author ?? "",
        mergeability: detail?.mergeability ?? "unknown",
        ...(detail?.updatedAt === undefined ? {} : { updatedAt: detail.updatedAt }),
        ...(detail?.mergedAt === undefined || detail.mergedBy === undefined
          ? {}
          : { mergedAt: detail.mergedAt, mergedBy: detail.mergedBy }),
        ...(detail === undefined || detail.closingIssues.length === 0
          ? {}
          : { closingIssueNumbers: detail.closingIssues }),
        matchesDeliveryBranch: true,
        ...(detail?.checkCounts === undefined ? {} : { checkCounts: detail.checkCounts }),
        ...(pullRequestNodeId === undefined ? {} : { pullRequestNodeId }),
        ...(identity.baseRepositoryNodeId === undefined
          ? {}
          : { baseRepositoryNodeId: identity.baseRepositoryNodeId }),
      },
      description: detail?.description ?? "",
      diff: diff?.text ?? "",
      diffTruncated: diff?.truncated ?? false,
      commits: detail?.commits ?? [],
      files: detail?.files ?? [],
      checks: detail?.checks ?? [],
      ...(detail?.checksTruncated === true ? { checksTruncated: true } : {}),
      reviews: detail?.reviews ?? [],
      comments: detail?.comments ?? [],
    };
  }

  /**
   * Observe every read-only section of one pull request identified by
   * repository and number. This never mutates GitHub and never resolves a
   * thread delivery target.
   */
  async observeReviewByIdentity(
    request: {
      readonly host: string;
      readonly owner: string;
      readonly name: string;
      readonly number: number;
      readonly maxDiffBytes: number;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestReviewResult> {
    const { host } = request;
    const repository = `${request.owner}/${request.name}`;
    if (
      !validRepository(repository) ||
      !Number.isSafeInteger(request.number) ||
      request.number <= 0 ||
      !Number.isSafeInteger(request.maxDiffBytes) ||
      request.maxDiffBytes < 1
    ) {
      return { status: "unavailable" };
    }

    const staleSections: ForgePullRequestReviewSection[] = [];
    const detail = await this.#viewReviewDetail(host, repository, request.number, signal);
    const diff = await this.#reviewDiff(
      host,
      repository,
      request.number,
      request.maxDiffBytes,
      signal,
    );

    if (detail === undefined) {
      staleSections.push("description", "commits", "files", "checks", "reviews", "comments");
    }
    if (diff === undefined) staleSections.push("diff");
    if (detail === undefined && diff === undefined) return { status: "unavailable" };

    const url =
      detail?.url ?? `https://${host}/${request.owner}/${request.name}/pull/${request.number}`;
    const reviewExtras =
      detail === undefined
        ? undefined
        : await this.#observeReviewExtras(host, repository, request.number, signal);
    const canonicalBaseRepository =
      reviewExtras?.repository ?? repositoryFromPullRequestUrl(url, host);
    const pullRequestNodeId = detail?.pullRequestNodeId ?? reviewExtras?.pullRequestNodeId;
    const mergedReviews = mergeReactionExtras(detail?.reviews ?? [], reviewExtras?.reviews);
    const mergedComments = mergeReactionExtras(detail?.comments ?? [], reviewExtras?.comments);

    return {
      status: "observed",
      freshness: staleSections.length === 0 ? "fresh" : "stale",
      ambiguous: staleSections.length > 0,
      staleSections,
      pullRequest: {
        number: request.number,
        url,
        title: detail?.title ?? "",
        state: detail?.state ?? "open",
        baseRepository: repository,
        ...(canonicalBaseRepository !== undefined && canonicalBaseRepository !== repository
          ? { canonicalBaseRepository }
          : {}),
        baseBranch: detail?.baseBranch ?? "",
        headRepository: detail?.headRepository ?? "",
        headBranch: detail?.headBranch ?? "",
        headSha: detail?.headSha ?? "",
        ...(detail?.baseSha === undefined ? {} : { baseSha: detail.baseSha }),
        author: detail?.author ?? "",
        mergeability: detail?.mergeability ?? "unknown",
        ...(detail?.updatedAt === undefined ? {} : { updatedAt: detail.updatedAt }),
        ...(detail?.mergedAt === undefined || detail.mergedBy === undefined
          ? {}
          : { mergedAt: detail.mergedAt, mergedBy: detail.mergedBy }),
        ...(detail === undefined || detail.closingIssues.length === 0
          ? {}
          : { closingIssueNumbers: detail.closingIssues }),
        matchesDeliveryBranch: false,
        ...(detail?.additions === undefined ? {} : { additions: detail.additions }),
        ...(detail?.deletions === undefined ? {} : { deletions: detail.deletions }),
        ...(detail?.checkCounts === undefined ? {} : { checkCounts: detail.checkCounts }),
        ...(detail?.merging === undefined ? {} : { merging: detail.merging }),
        ...(pullRequestNodeId === undefined ? {} : { pullRequestNodeId }),
        ...(reviewExtras?.nodeId === undefined
          ? {}
          : { baseRepositoryNodeId: reviewExtras.nodeId }),
      },
      description: detail?.description ?? "",
      ...(reviewExtras?.reactions === undefined ? {} : { reactions: reviewExtras.reactions }),
      diff: diff?.text ?? "",
      diffTruncated: diff?.truncated ?? false,
      commits: detail?.commits ?? [],
      files: detail?.files ?? [],
      checks: detail?.checks ?? [],
      ...(detail?.checksTruncated === true ? { checksTruncated: true } : {}),
      reviews: mergedReviews,
      comments: mergedComments,
    };
  }

  /**
   * Merge one exact pull request after re-reading its current head and
   * mergeability, bound to the head the person reviewed. When the re-read's
   * head differs from the reviewed one the merge is refused as `stale`
   * instead of merging a revision that was never on screen, and the merge
   * itself pins `--match-head-commit` so a force-push between the re-read and
   * the effect is refused by GitHub too.
   */
  async mergeByIdentity(
    request: {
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
  ): Promise<ForgePullRequestMergeResult> {
    const { host } = request;
    const repository = `${request.owner}/${request.name}`;
    if (
      !validRepository(repository) ||
      !Number.isSafeInteger(request.number) ||
      request.number <= 0
    ) {
      return { status: "refused", reason: "failed" };
    }
    const detail = await this.#viewReviewDetail(host, repository, request.number, signal);
    if (detail === undefined) return { status: "unavailable", reason: "unavailable" };
    if (
      request.expectedPullRequestNodeId !== undefined &&
      detail.pullRequestNodeId !== undefined &&
      detail.pullRequestNodeId !== request.expectedPullRequestNodeId
    ) {
      return { status: "refused", reason: "stale" };
    }
    if (detail.state !== "open") return { status: "refused", reason: "not-open" };
    // A changed base moves no commit, so the head check alone would pass and
    // the same head would land on a branch that was never on screen.
    if (
      request.expectedBaseBranch !== undefined &&
      detail.baseBranch !== request.expectedBaseBranch
    ) {
      return { status: "refused", reason: "stale" };
    }
    if (detail.mergeability !== "mergeable") {
      return { status: "refused", reason: "not-mergeable" };
    }
    if (request.headSha === "" || detail.headSha === "" || detail.headSha !== request.headSha) {
      return { status: "refused", reason: "stale" };
    }

    let result: GhCommandResult;
    try {
      result = await this.#command.run(
        [
          "pr",
          "merge",
          String(request.number),
          ...ghRepositoryArguments(host, repository),
          `--${request.method}`,
          "--match-head-commit",
          request.headSha,
        ],
        { environment: this.#environment, stdin: undefined },
        signal,
      );
    } catch {
      return { status: "unavailable", reason: "disconnected" };
    }
    if (result.timedOut === true) return { status: "unavailable", reason: "disconnected" };
    if (result.exitCode === 0) return { status: "merged" };
    return classifyMergeFailure(result);
  }

  /**
   * List bounded active pull requests (including drafts) for one server-
   * resolved github.com repository. Closed and merged identities are recovered
   * separately from the operation journal and observed by identity. This never
   * mutates GitHub.
   */
  async listActive(
    request: {
      readonly host: string;
      readonly owner: string;
      readonly name: string;
      readonly limit: number;
    },
    signal: AbortSignal,
  ): Promise<ForgeActivePullRequestListResult> {
    const { host } = request;
    const repository = `${request.owner}/${request.name}`;
    if (
      !validRepository(repository) ||
      !Number.isSafeInteger(request.limit) ||
      request.limit < 1 ||
      request.limit > 101
    ) {
      return { status: "malformed" };
    }
    let result: GhCommandResult;
    try {
      result = await this.#command.run(
        [
          "pr",
          "list",
          ...ghRepositoryArguments(host, repository),
          "--state",
          "open",
          "--limit",
          String(request.limit),
          "--json",
          ACTIVE_PR_LIST_FIELDS,
        ],
        { environment: this.#environment, stdin: undefined },
        signal,
      );
    } catch {
      return { status: "disconnected" };
    }
    if (result.timedOut === true) return { status: "timeout" };
    if (result.exitCode !== 0) return classifyActiveListFailure(result);
    const rows = decodeActivePullRequests(result.stdout, host);
    if (rows === undefined) return { status: "malformed" };
    if (!rows.some((row) => row.state === "open")) return { status: "ok", rows };
    const metadata = await this.#activeListMetadata(request, signal);
    if (
      metadata.queued.size === 0 &&
      metadata.baseRepositoryNodeId === undefined &&
      metadata.baseRepository === undefined &&
      metadata.pullRequestNodeIds.size === 0
    ) {
      return { status: "ok", rows };
    }
    return {
      status: "ok",
      rows: rows.map((row) => {
        const pullRequestNodeId =
          row.pullRequestNodeId ?? metadata.pullRequestNodeIds.get(row.number);
        const canonicalBaseRepository =
          metadata.baseRepository ?? repositoryFromPullRequestUrl(row.url, host);
        return {
          ...row,
          ...(row.state === "open" && metadata.queued.has(row.number)
            ? { merging: "queued" as const }
            : {}),
          ...(pullRequestNodeId === undefined ? {} : { pullRequestNodeId }),
          ...(metadata.baseRepositoryNodeId === undefined
            ? {}
            : { baseRepositoryNodeId: metadata.baseRepositoryNodeId }),
          ...(canonicalBaseRepository === undefined
            ? {}
            : { baseRepository: canonicalBaseRepository }),
        };
      }),
    };
  }

  /**
   * Read-only GraphQL metadata for one listed repository: the base repository's
   * node ID and canonical owner/name, plus open pull-request node IDs and
   * merge-queue membership. Any failure answers empty metadata so the list
   * read stands unchanged.
   */
  async #activeListMetadata(
    request: ForgeRepository,
    signal: AbortSignal,
  ): Promise<{
    readonly queued: ReadonlySet<number>;
    readonly pullRequestNodeIds: ReadonlyMap<number, string>;
    readonly baseRepositoryNodeId?: string;
    readonly baseRepository?: string;
  }> {
    const { host } = request;
    const queued = new Set<number>();
    const pullRequestNodeIds = new Map<number, string>();
    const empty = { queued, pullRequestNodeIds };
    let result: GhCommandResult;
    try {
      result = await this.#command.run(
        [
          "api",
          "graphql",
          "-f",
          `query=${MERGE_QUEUE_QUERY}`,
          // -f keeps owner and name strings: -F would turn a repository named
          // `true` or `2048` into a boolean or integer GraphQL rejects.
          "-f",
          `owner=${request.owner}`,
          "-f",
          `name=${request.name}`,
          ...ghHostnameArguments(host),
        ],
        { environment: this.#environment, stdin: undefined },
        signal,
      );
    } catch {
      return empty;
    }
    if (result.timedOut === true || result.exitCode !== 0) return empty;
    let value: unknown;
    try {
      value = JSON.parse(result.stdout);
    } catch {
      return empty;
    }
    const data = isRecord(value) ? value.data : undefined;
    const repository = isRecord(data) ? data.repository : undefined;
    if (!isRecord(repository)) return empty;
    const baseRepositoryNodeId = validNodeId(repository.id);
    const baseRepository = canonicalRepositoryFromGraphql(repository);
    const pullRequests = isRecord(repository.pullRequests) ? repository.pullRequests : undefined;
    const nodes = isRecord(pullRequests) ? pullRequests.nodes : undefined;
    if (Array.isArray(nodes)) {
      for (const node of nodes) {
        if (!isRecord(node) || typeof node.number !== "number") continue;
        if (node.isInMergeQueue === true) queued.add(node.number);
        const nodeId = validNodeId(node.id);
        if (nodeId !== undefined) pullRequestNodeIds.set(node.number, nodeId);
      }
    }
    return {
      queued,
      pullRequestNodeIds,
      ...(baseRepositoryNodeId === undefined ? {} : { baseRepositoryNodeId }),
      ...(baseRepository === undefined ? {} : { baseRepository }),
    };
  }

  /**
   * Read-only lookup of a repository's stable GitHub node ID and canonical
   * `owner/name`. Used to confirm whether multiple local Git remotes point at
   * the same renamed or transferred repository.
   */
  observeBaseRepository(
    request: ForgeRepository,
    signal: AbortSignal,
  ): Promise<{ readonly nodeId: string; readonly repository?: string } | undefined> {
    const { host } = request;
    return this.#observeBaseRepository(host, `${request.owner}/${request.name}`, signal);
  }

  /**
   * Best-effort lookup of the base repository's GitHub node ID and canonical
   * owner/name plus reaction summaries and node IDs for the pull request,
   * reviews, and comments. Never fails a pull-request observation.
   */
  async #observeReviewExtras(
    host: string,
    baseRepository: string,
    number: number,
    signal: AbortSignal,
  ): Promise<
    | {
        readonly nodeId?: string;
        readonly repository?: string;
        readonly pullRequestNodeId?: string;
        readonly reactions?: readonly CodePullRequestReactionGroup[];
        readonly reviews?: readonly GhReactionNodeExtra[];
        readonly comments?: readonly GhReactionNodeExtra[];
      }
    | undefined
  > {
    if (!validRepository(baseRepository) || !Number.isSafeInteger(number) || number <= 0) {
      return undefined;
    }
    const slash = baseRepository.indexOf("/");
    const owner = baseRepository.slice(0, slash);
    const name = baseRepository.slice(slash + 1);
    let result: GhCommandResult;
    try {
      result = await this.#command.run(
        [
          "api",
          "graphql",
          "-f",
          `query=${REVIEW_EXTRAS_QUERY}`,
          "-f",
          `owner=${owner}`,
          "-f",
          `name=${name}`,
          "-F",
          `number=${number}`,
          ...ghHostnameArguments(host),
        ],
        { environment: this.#environment, stdin: undefined },
        signal,
      );
    } catch {
      return undefined;
    }
    if (result.timedOut === true || result.exitCode !== 0) return undefined;
    let value: unknown;
    try {
      value = JSON.parse(result.stdout);
    } catch {
      return undefined;
    }
    const data = isRecord(value) ? value.data : undefined;
    const repository = isRecord(data) ? data.repository : undefined;
    if (!isRecord(repository)) return undefined;
    const nodeId = validNodeId(repository.id);
    const canonical = canonicalRepositoryFromGraphql(repository);
    const pr = isRecord(repository.pullRequest) ? repository.pullRequest : undefined;
    const pullRequestNodeId = pr === undefined ? undefined : validNodeId(pr.id);
    const reactions = pr === undefined ? undefined : decodeReactionGroups(pr.reactionGroups);
    const reviews =
      pr !== undefined && isRecord(pr.reviews) ? decodeReactionExtras(pr.reviews.nodes) : undefined;
    const comments =
      pr !== undefined && isRecord(pr.comments)
        ? decodeReactionExtras(pr.comments.nodes)
        : undefined;
    if (
      nodeId === undefined &&
      canonical === undefined &&
      pullRequestNodeId === undefined &&
      reactions === undefined &&
      reviews === undefined &&
      comments === undefined
    ) {
      return undefined;
    }
    return {
      ...(nodeId === undefined ? {} : { nodeId }),
      ...(canonical === undefined ? {} : { repository: canonical }),
      ...(pullRequestNodeId === undefined ? {} : { pullRequestNodeId }),
      ...(reactions === undefined ? {} : { reactions }),
      ...(reviews === undefined ? {} : { reviews }),
      ...(comments === undefined ? {} : { comments }),
    };
  }

  /**
   * Best-effort lookup of the base repository's GitHub node ID and canonical
   * owner/name. Never fails a pull-request observation when offline or limited.
   */
  async #observeBaseRepository(
    host: string,
    baseRepository: string,
    signal: AbortSignal,
  ): Promise<{ readonly nodeId: string; readonly repository?: string } | undefined> {
    if (!validRepository(baseRepository)) return undefined;
    const slash = baseRepository.indexOf("/");
    const owner = baseRepository.slice(0, slash);
    const name = baseRepository.slice(slash + 1);
    let result: GhCommandResult;
    try {
      result = await this.#command.run(
        [
          "api",
          "graphql",
          "-f",
          `query=${BASE_REPOSITORY_IDENTITY_QUERY}`,
          "-f",
          `owner=${owner}`,
          "-f",
          `name=${name}`,
          ...ghHostnameArguments(host),
        ],
        { environment: this.#environment, stdin: undefined },
        signal,
      );
    } catch {
      return undefined;
    }
    if (result.timedOut === true || result.exitCode !== 0) return undefined;
    let value: unknown;
    try {
      value = JSON.parse(result.stdout);
    } catch {
      return undefined;
    }
    const data = isRecord(value) ? value.data : undefined;
    const repository = isRecord(data) ? data.repository : undefined;
    if (!isRecord(repository)) return undefined;
    const nodeId = validNodeId(repository.id);
    if (nodeId === undefined) return undefined;
    const canonical = canonicalRepositoryFromGraphql(repository);
    return { nodeId, ...(canonical === undefined ? {} : { repository: canonical }) };
  }

  /**
   * Read-only lookup of the signed-in `gh` viewer login. Fails closed to
   * `undefined` when `gh` is unavailable, unauthenticated, timed out, or
   * returns an unreadable response.
   */
  async observeViewerLogin(host: string, signal: AbortSignal): Promise<string | undefined> {
    if (signal.aborted) return undefined;
    let result: GhCommandResult;
    try {
      result = await this.#command.run(
        ["api", "graphql", "-f", `query=${VIEWER_LOGIN_QUERY}`, ...ghHostnameArguments(host)],
        { environment: this.#environment, stdin: undefined },
        signal,
      );
    } catch {
      return undefined;
    }
    if (result.timedOut === true || result.exitCode !== 0) return undefined;
    let value: unknown;
    try {
      value = JSON.parse(result.stdout);
    } catch {
      return undefined;
    }
    const data = isRecord(value) ? value.data : undefined;
    const viewer = isRecord(data) ? data.viewer : undefined;
    const login = isRecord(viewer) && typeof viewer.login === "string" ? viewer.login.trim() : "";
    return login.length > 0 ? login : undefined;
  }

  /**
   * Confirms a closure the pull request's own metadata named: the issue's
   * `ClosedEvent` is proof only when its closer is this exact pull request in
   * this exact repository. Anything else — a reference, a closed flag, a
   * different closer — earns no record.
   */
  async observeIssueClosure(
    request: {
      readonly host: string;
      readonly owner: string;
      readonly name: string;
      readonly issueNumber: number;
      readonly closerNumber: number;
    },
    signal: AbortSignal,
  ): Promise<{ readonly closedAt: string; readonly title: string } | undefined> {
    const { host } = request;
    const repository = `${request.owner}/${request.name}`;
    if (
      !validRepository(repository) ||
      !Number.isSafeInteger(request.issueNumber) ||
      !Number.isSafeInteger(request.closerNumber) ||
      request.issueNumber <= 0 ||
      request.closerNumber <= 0
    )
      return undefined;
    const [owner, name] = repository.split("/");
    if (owner === undefined || name === undefined) return undefined;
    let result: GhCommandResult;
    try {
      result = await this.#command.run(
        [
          "api",
          "graphql",
          "-f",
          `query=${ISSUE_CLOSURE_QUERY}`,
          // -f keeps owner and name strings: -F would turn a repository named
          // `true` or `2048` into a boolean or integer GraphQL rejects.
          "-f",
          `owner=${owner}`,
          "-f",
          `name=${name}`,
          "-F",
          `number=${request.issueNumber}`,
          ...ghHostnameArguments(host),
        ],
        { environment: this.#environment, stdin: undefined },
        signal,
      );
    } catch {
      return undefined;
    }
    if (result.exitCode !== 0) return undefined;
    return decodeIssueClosure(result.stdout, request.owner, request.name, request.closerNumber);
  }

  async #viewReviewDetail(
    host: string,
    baseRepository: string,
    number: number,
    signal: AbortSignal,
  ): Promise<GhPullRequestReviewDetail | undefined> {
    let result: GhCommandResult;
    try {
      result = await this.#command.run(
        [
          "pr",
          "view",
          String(number),
          ...ghRepositoryArguments(host, baseRepository),
          "--json",
          PR_VIEW_FIELDS,
        ],
        { environment: this.#environment, stdin: undefined },
        signal,
      );
    } catch {
      return undefined;
    }
    if (result.exitCode !== 0) return undefined;
    return decodeReviewDetail(result.stdout);
  }

  async #reviewDiff(
    host: string,
    baseRepository: string,
    number: number,
    maxDiffBytes: number,
    signal: AbortSignal,
  ): Promise<{ readonly text: string; readonly truncated: boolean } | undefined> {
    let result: GhCommandResult;
    try {
      result = await this.#command.run(
        ["pr", "diff", String(number), ...ghRepositoryArguments(host, baseRepository)],
        { environment: this.#environment, stdin: undefined },
        signal,
      );
    } catch {
      return undefined;
    }
    if (result.exitCode !== 0) return undefined;
    const bytes = Buffer.from(result.stdout, "utf8");
    if (bytes.byteLength <= maxDiffBytes) return { text: result.stdout, truncated: false };
    const truncated = bytes.subarray(0, maxDiffBytes).toString("utf8");
    return { text: truncated, truncated: true };
  }

  async #observe(
    request: ForgeDeliveryTarget,
    target: Readonly<{ headOwner: string; headBranch: string }>,
    signal: AbortSignal,
    state: "open" | "closed" = "open",
  ): Promise<
    | Readonly<{ status: "observed"; pullRequest: ForgePullRequestIdentity | undefined }>
    | Readonly<{ status: "unavailable"; code: "pr-observation-unavailable" }>
  > {
    const { host } = request;
    let result: GhCommandResult;
    try {
      result = await this.#command.run(
        [
          "pr",
          "list",
          ...ghRepositoryArguments(host, request.baseRepository),
          "--head",
          target.headBranch,
          "--state",
          state,
          "--limit",
          "2",
          "--json",
          "id,number,url,state,baseRefName,headRefName,headRepositoryOwner",
        ],
        { environment: this.#environment, stdin: undefined },
        signal,
      );
    } catch {
      return { status: "unavailable", code: "pr-observation-unavailable" };
    }
    if (result.exitCode !== 0) {
      return { status: "unavailable", code: "pr-observation-unavailable" };
    }
    const decoded = decodePullRequests(result.stdout, request, target, state);
    if (decoded === undefined) {
      return { status: "unavailable", code: "pr-observation-unavailable" };
    }
    if (decoded === null) return { status: "observed", pullRequest: undefined };
    const baseRepositoryIdentity = await this.#observeBaseRepository(
      host,
      request.baseRepository,
      signal,
    );
    const canonicalBaseRepository =
      baseRepositoryIdentity?.repository ?? repositoryFromPullRequestUrl(decoded.url, host);
    return {
      status: "observed",
      pullRequest: {
        ...decoded,
        // Preserve `decoded.baseRepository` (`request.baseRepository`) for
        // existing delivery-target readers while surfacing any renamed owner/name
        // via `canonicalBaseRepository` for link-identity recording.
        ...(canonicalBaseRepository !== undefined &&
        canonicalBaseRepository !== decoded.baseRepository
          ? { canonicalBaseRepository }
          : {}),
        ...(baseRepositoryIdentity === undefined
          ? {}
          : { baseRepositoryNodeId: baseRepositoryIdentity.nodeId }),
      },
    };
  }
}

export function createGhCommandPort(options: {
  readonly ghPath: string;
  readonly outputLimitBytes?: number;
  readonly timeoutMs?: number;
}): GhCommandPort {
  if (!isAbsolute(options.ghPath)) throw new Error("gh path must be absolute");
  const metadata = statSync(options.ghPath);
  accessSync(options.ghPath, constants.X_OK);
  if (!metadata.isFile()) throw new Error("gh path must be executable");
  const limit = options.outputLimitBytes ?? MAX_GH_OUTPUT_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_GH_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 300_000) {
    throw new Error("gh timeout is invalid");
  }
  return {
    run: (arguments_, commandOptions, signal) =>
      runGh(options.ghPath, arguments_, commandOptions, signal, limit, timeoutMs),
  };
}

function validateTarget(
  request: ForgeDeliveryTarget | undefined,
): Readonly<{ headOwner: string; headBranch: string }> | undefined {
  if (request === undefined || request.authorization !== "confirmed-delivery-target") {
    return undefined;
  }
  if (!validRepository(request.baseRepository) || !validBranch(request.baseBranch)) {
    return undefined;
  }
  const separator = request.head.indexOf(":");
  if (separator <= 0 || separator !== request.head.lastIndexOf(":")) return undefined;
  const headOwner = request.head.slice(0, separator);
  const headBranch = request.head.slice(separator + 1);
  return /^[A-Za-z0-9_.-]+$/.test(headOwner) && validBranch(headBranch)
    ? { headOwner, headBranch }
    : undefined;
}

export function validRepository(value: string): boolean {
  return REPOSITORY_PATTERN.test(value) && !value.includes("..") && !value.includes("//");
}

function validBranch(value: string): boolean {
  return (
    value.length <= 255 &&
    BRANCH_PATTERN.test(value) &&
    !value.includes("..") &&
    !value.includes("@{") &&
    !value.includes("//") &&
    !value.endsWith("/") &&
    !value.endsWith(".") &&
    !value.endsWith(".lock")
  );
}

function validText(value: string, maximumBytes: number): boolean {
  return (
    !value.includes("\0") &&
    value.trim() === value &&
    value.length > 0 &&
    Buffer.byteLength(value) <= maximumBytes
  );
}

function validBody(value: string): boolean {
  return !value.includes("\0") && Buffer.byteLength(value) <= MAX_BODY_BYTES;
}

/**
 * `--repo HOST/OWNER/NAME` for a `gh` command on a repository. Every command
 * names the repository's host, so `gh` never picks one itself (from
 * `GH_HOST`, its only signed-in host, or github.com) and a same-named
 * repository on another host is never reached.
 */
export function ghRepositoryArguments(
  host: string,
  repository: string,
): readonly ["--repo", string] {
  return ["--repo", `${host}/${repository}`];
}

/** `--hostname HOST` for a `gh api` call, for the same reason as `ghRepositoryArguments`. */
export function ghHostnameArguments(host: string): readonly ["--hostname", string] {
  return ["--hostname", host];
}

export function sanitizeGhEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  // `gh` runs extensions and credential helpers, so it never sees the broker
  // coordinates and bridge secret the desktop handed this server.
  const sanitized = childProcessEnvironment(environment);
  delete sanitized.GH_TOKEN;
  delete sanitized.GITHUB_TOKEN;
  delete sanitized.GH_ENTERPRISE_TOKEN;
  delete sanitized.GITHUB_ENTERPRISE_TOKEN;
  // The repository's host is named on every command; an inherited default
  // host or repository would otherwise steer a command that names none.
  delete sanitized.GH_HOST;
  delete sanitized.GH_REPO;
  delete sanitized.GIT_ASKPASS;
  delete sanitized.SSH_ASKPASS;
  sanitized.GIT_TERMINAL_PROMPT = "0";
  sanitized.GH_PROMPT_DISABLED = "1";
  sanitized.NO_COLOR = "1";
  return sanitized;
}

function decodePullRequests(
  output: string,
  request: ForgeDeliveryTarget,
  target: Readonly<{ headOwner: string; headBranch: string }>,
  state: "open" | "closed" = "open",
): ForgePullRequestIdentity | undefined | null {
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return undefined;
  }
  if (!Array.isArray(value) || value.length > 1) return undefined;
  if (value.length === 0) return null;
  const item = value[0];
  const baseKeys = [
    "number",
    "url",
    "state",
    "baseRefName",
    "headRefName",
    "headRepositoryOwner",
  ] as const;
  if (!isRecord(item) || (!exactKeys(item, baseKeys) && !exactKeys(item, ["id", ...baseKeys])))
    return undefined;
  const owner = item.headRepositoryOwner;
  const requestBaseOwner = request.baseRepository.slice(0, request.baseRepository.indexOf("/"));
  const urlRepository =
    typeof item.url === "string" ? repositoryFromPullRequestUrl(item.url, request.host) : undefined;
  const urlBaseOwner =
    urlRepository === undefined ? undefined : urlRepository.slice(0, urlRepository.indexOf("/"));
  const headOwnerMatches =
    isRecord(owner) &&
    exactKeys(owner, ["login"]) &&
    typeof owner.login === "string" &&
    (owner.login === target.headOwner ||
      (target.headOwner.toLowerCase() === requestBaseOwner.toLowerCase() &&
        urlBaseOwner !== undefined &&
        owner.login.toLowerCase() === urlBaseOwner.toLowerCase()));
  if (
    !Number.isSafeInteger(item.number) ||
    (item.number as number) <= 0 ||
    typeof item.url !== "string" ||
    !item.url.startsWith("https://") ||
    item.state !== (state === "open" ? "OPEN" : "CLOSED") ||
    typeof item.baseRefName !== "string" ||
    !validBranch(item.baseRefName) ||
    item.headRefName !== target.headBranch ||
    !headOwnerMatches
  ) {
    return undefined;
  }
  const resolvedHeadOwner =
    isRecord(owner) && typeof owner.login === "string" ? owner.login : target.headOwner;
  const pullRequestNodeId = validNodeId(item.id);
  return {
    number: item.number as number,
    url: item.url,
    state,
    baseRepository: request.baseRepository,
    // Read from GitHub, not the delivery target: a stacked pull request sits
    // on another open branch, and the thread still owns it by its head.
    baseBranch: item.baseRefName,
    headOwner: resolvedHeadOwner,
    headBranch: target.headBranch,
    ...(pullRequestNodeId === undefined ? {} : { pullRequestNodeId }),
  };
}

interface GhPullRequestReviewDetail {
  readonly pullRequestNodeId?: string;
  readonly url: string;
  readonly title: string;
  readonly state: "open" | "merged" | "closed" | "draft";
  readonly author: string;
  readonly mergeability: "mergeable" | "conflicting" | "unknown";
  readonly updatedAt?: string;
  /** Set only when the forge confirms the merge, with its audited merger. */
  readonly mergedAt?: string;
  readonly mergedBy?: string;
  /** Issue numbers the pull request's own metadata names as closing. */
  readonly closingIssues: readonly number[];
  readonly baseBranch: string;
  readonly headBranch: string;
  readonly headRepository: string;
  readonly headSha: string;
  readonly baseSha?: string;
  readonly description: string;
  readonly commits: readonly Readonly<{ oid: string; messageHeadline: string; author: string }>[];
  readonly files: readonly Readonly<{ path: string; additions: number; deletions: number }>[];
  readonly checks: readonly Readonly<{
    name: string;
    state: "success" | "failure" | "pending" | "neutral" | "unknown";
    detailsUrl?: string;
  }>[];
  readonly reviews: readonly Readonly<{
    id?: string;
    author: string;
    state: "approved" | "changes-requested" | "commented" | "dismissed" | "pending" | "unknown";
    body: string;
    reactions?: readonly CodePullRequestReactionGroup[];
  }>[];
  readonly comments: readonly Readonly<{
    id?: string;
    author: string;
    body: string;
    reactions?: readonly CodePullRequestReactionGroup[];
  }>[];
  readonly additions?: number;
  readonly deletions?: number;
  readonly checkCounts?: PullRequestCheckCounts;
  readonly checksTruncated?: boolean;
  readonly merging?: PullRequestMerging;
}

function decodeReviewDetail(output: string): GhPullRequestReviewDetail | undefined {
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  const isDraft = value.isDraft === true;
  const rawState = typeof value.state === "string" ? value.state.toUpperCase() : "";
  const normalizedState = normalizePullRequestState(rawState);
  const state: GhPullRequestReviewDetail["state"] | undefined = isDraft ? "draft" : normalizedState;
  const url = typeof value.url === "string" && value.url.startsWith("https://") ? value.url : "";
  const baseBranch = typeof value.baseRefName === "string" ? value.baseRefName : "";
  const headBranch = typeof value.headRefName === "string" ? value.headRefName : "";
  const headRepository = loginOf(value.headRepositoryOwner);
  const headSha =
    typeof value.headRefOid === "string" && /^[0-9a-f]{40}$/i.test(value.headRefOid)
      ? value.headRefOid
      : "";
  const baseSha =
    typeof value.baseRefOid === "string" &&
    /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i.test(value.baseRefOid)
      ? value.baseRefOid
      : undefined;
  const updatedAt =
    typeof value.updatedAt === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value.updatedAt)
      ? value.updatedAt
      : undefined;
  const mergedAt =
    typeof value.mergedAt === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value.mergedAt)
      ? value.mergedAt
      : undefined;
  const mergedBy = loginOf(value.mergedBy);
  const closingIssues = decodeClosingIssueNumbers(value.closingIssuesReferences, url);
  if (url === "" || baseBranch === "" || headBranch === "" || state === undefined) {
    return undefined;
  }
  const pullRequestNodeId = validNodeId(value.id);
  const checks = decodeChecks(value.statusCheckRollup);
  return {
    ...(pullRequestNodeId === undefined ? {} : { pullRequestNodeId }),
    url,
    title: clampBytes(value.title, 1_024),
    state,
    author: loginOf(value.author),
    mergeability: normalizeMergeability(value.mergeable),
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(mergedAt === undefined || mergedBy === "" ? {} : { mergedAt, mergedBy }),
    closingIssues,
    baseBranch,
    headBranch,
    headRepository,
    headSha,
    ...(baseSha === undefined ? {} : { baseSha }),
    description: clampBytes(value.body, MAX_PR_DESCRIPTION_BYTES),
    commits: decodeCommits(value.commits),
    files: decodeFiles(value.files),
    checks: checks.items,
    ...(checks.truncated ? { checksTruncated: true } : {}),
    reviews: decodeReviews(value.reviews),
    comments: decodeComments(value.comments),
    ...optionalFacts(value, state),
  };
}

function classifyMergeFailure(result: GhCommandResult): ForgePullRequestMergeResult {
  const diagnostic = `${result.stderr ?? ""}\n${result.stdout}`;
  if (ghSignedOut(result)) return { status: "unavailable", reason: "unauthenticated" };
  if (
    /Could not resolve host|no such host|connection refused|network is unreachable|TLS handshake|connection reset/i.test(
      diagnostic,
    )
  ) {
    return { status: "unavailable", reason: "disconnected" };
  }
  if (
    /expected head|head commit|outdated|update the branch|not at the expected/i.test(diagnostic)
  ) {
    return { status: "refused", reason: "stale" };
  }
  if (/conflict|not mergeable|merge queue/i.test(diagnostic)) {
    return { status: "refused", reason: "conflict" };
  }
  return { status: "refused", reason: "failed" };
}

function classifyActiveListFailure(result: GhCommandResult): ForgeActivePullRequestListResult {
  const diagnostic = `${result.stderr ?? ""}\n${result.stdout}`;
  if (/rate limit/i.test(diagnostic)) {
    const retryAfter = /retry.after[:\s]+(\d{1,6})/i.exec(diagnostic)?.[1];
    return {
      status: "rate-limited",
      ...(retryAfter === undefined ? {} : { retryAfterSeconds: Number(retryAfter) }),
    };
  }
  if (ghSignedOut(result)) return { status: "unauthorized" };
  if (
    /Could not resolve host|no such host|connection refused|network is unreachable|TLS handshake|connection reset/i.test(
      diagnostic,
    )
  ) {
    return { status: "disconnected" };
  }
  return { status: "disconnected" };
}

function decodeActivePullRequests(
  output: string,
  host: string,
): ReadonlyArray<ForgeActivePullRequestRow> | undefined {
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return undefined;
  }
  if (!Array.isArray(value)) return undefined;
  const rows: ForgeActivePullRequestRow[] = [];
  for (const item of value) {
    if (!isRecord(item)) return undefined;
    const number =
      typeof item.number === "number" && Number.isSafeInteger(item.number) ? item.number : 0;
    const title = clampBytes(item.title, 256).trim();
    const author = loginOf(item.author).trim();
    const baseBranch = typeof item.baseRefName === "string" ? item.baseRefName : "";
    const headBranch = typeof item.headRefName === "string" ? item.headRefName : "";
    const headSha =
      typeof item.headRefOid === "string" &&
      /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(item.headRefOid)
        ? item.headRefOid.toLowerCase()
        : undefined;
    const updatedAt = typeof item.updatedAt === "string" ? item.updatedAt : "";
    const url = typeof item.url === "string" ? item.url : "";
    const state = normalizePullRequestState(item.state);
    if (
      number <= 0 ||
      title.length === 0 ||
      author.length === 0 ||
      !validBranch(baseBranch) ||
      !validBranch(headBranch) ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(updatedAt) ||
      !url.toLowerCase().startsWith(`https://${host}/`) ||
      state === undefined
    ) {
      return undefined;
    }
    const pullRequestNodeId = validNodeId(item.id);
    // An unreadable opening time only costs the creation-time sorts their
    // place for this row; it does not make the rest of the row untrustworthy.
    const createdAt =
      typeof item.createdAt === "string" &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(item.createdAt)
        ? item.createdAt
        : undefined;
    const checkRuns = decodeCheckRuns(item.statusCheckRollup);
    rows.push({
      number,
      title,
      draft: item.isDraft === true,
      state,
      mergeability: normalizeMergeability(item.mergeable),
      author,
      baseBranch,
      headBranch,
      ...(headSha === undefined ? {} : { headSha }),
      updatedAt,
      ...(createdAt === undefined ? {} : { createdAt }),
      url,
      checks: summarizeChecks(item.statusCheckRollup),
      review: summarizeReview(item.reviewDecision),
      reviewRequestedFrom: reviewRequestLogins(item.reviewRequests),
      failingChecks: decodeFailingChecks(item.statusCheckRollup),
      ...(checkRuns === undefined
        ? {}
        : {
            checkRuns: checkRuns.items,
            ...(checkRuns.truncated ? { checkRunsTruncated: true } : {}),
          }),
      crossRepository: item.isCrossRepository === true,
      ...optionalFacts(item, state),
      ...(pullRequestNodeId === undefined ? {} : { pullRequestNodeId }),
    });
  }
  return rows;
}

/**
 * The three facts a row may or may not carry. A field the read did not return
 * stays absent, never zero. Auto-merge only counts on an open pull request.
 */
function optionalFacts(
  value: Record<string, unknown>,
  state: ForgeActivePullRequestRow["state"] | "draft",
): Readonly<{
  additions?: number;
  deletions?: number;
  checkCounts?: PullRequestCheckCounts;
  merging?: PullRequestMerging;
}> {
  const additions = lineCount(value.additions);
  const deletions = lineCount(value.deletions);
  const checkCounts = countChecks(value.statusCheckRollup);
  const open = state === "open" || state === "draft";
  return {
    ...(additions === undefined ? {} : { additions }),
    ...(deletions === undefined ? {} : { deletions }),
    ...(checkCounts === undefined ? {} : { checkCounts }),
    ...(open && isRecord(value.autoMergeRequest) ? { merging: "auto-merge" as const } : {}),
  };
}

function lineCount(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return undefined;
  return Math.min(value, MAX_PULL_REQUEST_LINE_COUNT);
}

/**
 * Passed out of counted, by the same states `summarizeChecks` reads: a success
 * passes, a failure or a pending check is counted and does not, and a neutral,
 * skipped, cancelled, stale or unknown check is left out. A rollup that reads
 * "passing" therefore has `passed === total`.
 */
function countChecks(value: unknown): PullRequestCheckCounts | undefined {
  if (!Array.isArray(value)) return undefined;
  let passed = 0;
  let total = 0;
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const state = normalizeCheckState(entry);
    if (state === "success") passed += 1;
    else if (state !== "failure" && state !== "pending") continue;
    total += 1;
  }
  if (total === 0) return undefined;
  return {
    passed: Math.min(passed, MAX_PULL_REQUEST_CHECK_COUNT),
    total: Math.min(total, MAX_PULL_REQUEST_CHECK_COUNT),
  };
}

function normalizePullRequestState(value: unknown): ForgeActivePullRequestRow["state"] | undefined {
  if (value === "OPEN") return "open";
  if (value === "MERGED") return "merged";
  if (value === "CLOSED") return "closed";
  return undefined;
}

function normalizeMergeability(value: unknown): ForgeActivePullRequestRow["mergeability"] {
  if (value === "MERGEABLE") return "mergeable";
  if (value === "CONFLICTING") return "conflicting";
  return "unknown";
}

function summarizeChecks(value: unknown): ForgeActivePullRequestRow["checks"] {
  if (!Array.isArray(value) || value.length === 0) return "unknown";
  let pending = false;
  let failing = false;
  let passing = false;
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const state = normalizeCheckState(entry);
    if (state === "failure") failing = true;
    else if (state === "pending") pending = true;
    else if (state === "success") passing = true;
  }
  if (failing) return "failing";
  if (pending) return "pending";
  if (passing) return "passing";
  return "unknown";
}

const RECORDED_FAILURE_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const EARLIEST_RECORDED_FAILURE_MS = Date.parse("2000-01-01T00:00:00.000Z");

/**
 * Failing checks already present on the list rollup. A zero timestamp is the
 * command's empty time, not a failure time, so it is left off. The rollup's
 * check entries carry a name, a state, times, and a details link, never failure
 * text, so no excerpt is read from them.
 */
function decodeFailingChecks(value: unknown): ForgeActivePullRequestRow["failingChecks"] {
  if (!Array.isArray(value)) return [];
  const checks: Array<{ name: string; completedAt?: string }> = [];
  for (const entry of value) {
    if (!isRecord(entry) || normalizeCheckState(entry) !== "failure") continue;
    const rawName = typeof entry.name === "string" ? entry.name : entry.context;
    const name = clampBytes(rawName, 512).trim();
    if (name.length === 0) continue;
    const completedAt = recordedFailureAt(entry.completedAt);
    checks.push({ name, ...(completedAt === undefined ? {} : { completedAt }) });
  }
  checks.sort((left, right) => {
    const leftAt = left.completedAt ?? "";
    const rightAt = right.completedAt ?? "";
    if (leftAt === rightAt) return left.name.localeCompare(right.name);
    if (leftAt === "") return 1;
    if (rightAt === "") return -1;
    return rightAt.localeCompare(leftAt);
  });
  return checks.slice(0, MAX_CODE_PROJECT_PULL_REQUEST_FAILING_CHECKS);
}

function recordedFailureAt(value: unknown): string | undefined {
  if (typeof value !== "string" || !RECORDED_FAILURE_AT.test(value)) return undefined;
  if (value.startsWith("0001-")) return undefined;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || parsed < EARLIEST_RECORDED_FAILURE_MS) return undefined;
  return value;
}

function summarizeReview(value: unknown): ForgeActivePullRequestRow["review"] {
  const decision = typeof value === "string" ? value.toUpperCase() : "";
  if (decision === "APPROVED") return "approved";
  if (decision === "CHANGES_REQUESTED") return "changes-requested";
  if (decision === "REVIEW_REQUIRED") return "pending";
  if (decision === "") return "none";
  return "unknown";
}

const MAX_REVIEW_REQUEST_LOGINS = 32;
const GITHUB_LOGIN = /^[A-Za-z0-9-]{1,128}$/;

/**
 * User logins asked to review. A missing field is no request, not a malformed
 * list: an older read simply did not carry the fact. A team has no login.
 */
function reviewRequestLogins(value: unknown): ReadonlyArray<string> {
  if (!Array.isArray(value)) return [];
  const logins: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.login !== "string") continue;
    const login = entry.login.trim();
    if (!GITHUB_LOGIN.test(login)) continue;
    const key = login.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    logins.push(login);
    if (logins.length >= MAX_REVIEW_REQUEST_LOGINS) break;
  }
  return logins;
}

function decodeIssueClosure(
  output: string,
  owner: string,
  name: string,
  closerNumber: number,
): { readonly closedAt: string; readonly title: string } | undefined {
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  const data = value.data;
  if (!isRecord(data) || !isRecord(data.repository) || !isRecord(data.repository.issue)) {
    return undefined;
  }
  const issue = data.repository.issue;
  const title = clampBytes(issue.title, 1_024);
  const timeline = issue.timelineItems;
  if (!isRecord(timeline)) return undefined;
  // More than the bounded tail would leave the true closer unread; without
  // the full window the closure is unconfirmed rather than guessed at.
  if (isRecord(timeline.pageInfo) && timeline.pageInfo.hasPreviousPage === true) return undefined;
  const nodes = timeline.nodes;
  if (!Array.isArray(nodes)) return undefined;
  for (const node of nodes.slice(0, MAX_ISSUE_CLOSURE_EVENTS)) {
    if (!isRecord(node) || !isRecord(node.closer)) continue;
    const closer = node.closer;
    const closerRepository = closer.repository;
    if (
      closer.number === closerNumber &&
      isRecord(closerRepository) &&
      isRecord(closerRepository.owner) &&
      typeof closerRepository.owner.login === "string" &&
      closerRepository.owner.login.toLowerCase() === owner.toLowerCase() &&
      typeof closerRepository.name === "string" &&
      closerRepository.name.toLowerCase() === name.toLowerCase() &&
      typeof node.createdAt === "string" &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(node.createdAt)
    ) {
      return { closedAt: node.createdAt, title };
    }
  }
  return undefined;
}

function decodeClosingIssueNumbers(value: unknown, pullRequestUrl: string): readonly number[] {
  // `gh pr view --json closingIssuesReferences` exports a plain array of
  // {number,url,repository} items, not a GraphQL connection.
  if (!Array.isArray(value)) return [];
  // Only issues in the pull request's own repository count: a closure is
  // confirmed against that repository, so an issue elsewhere is left out
  // rather than checked under the wrong repository.
  const own = /^https:\/\/[^/]+\/([^/]+)\/([^/]+)\/pull\/\d+$/.exec(pullRequestUrl);
  if (own === null) return [];
  const [, owner = "", name = ""] = own;
  const numbers: number[] = [];
  for (const node of value) {
    if (!isRecord(node) || !isRecord(node.repository)) continue;
    const repository = node.repository;
    const repositoryOwner = isRecord(repository.owner) ? repository.owner.login : undefined;
    if (
      typeof repositoryOwner !== "string" ||
      typeof repository.name !== "string" ||
      repositoryOwner.toLowerCase() !== owner.toLowerCase() ||
      repository.name.toLowerCase() !== name.toLowerCase()
    )
      continue;
    const number = node.number;
    if (typeof number === "number" && Number.isSafeInteger(number) && number > 0) {
      numbers.push(number);
    }
  }
  return numbers;
}

function decodeCommits(value: unknown): GhPullRequestReviewDetail["commits"] {
  if (!Array.isArray(value)) return [];
  const commits: { oid: string; messageHeadline: string; author: string }[] = [];
  for (const entry of value.slice(0, MAX_PR_REVIEW_ITEMS)) {
    if (!isRecord(entry)) continue;
    const oid = typeof entry.oid === "string" ? entry.oid.trim().slice(0, 64) : "";
    if (oid.length === 0) continue;
    const authors = Array.isArray(entry.authors) ? entry.authors : [];
    const firstAuthor = authors.length > 0 && isRecord(authors[0]) ? authors[0] : undefined;
    commits.push({
      oid,
      messageHeadline: clampBytes(entry.messageHeadline, 1_024),
      author:
        firstAuthor === undefined
          ? ""
          : clampBytes(firstAuthor.login ?? firstAuthor.name ?? "", 255),
    });
  }
  return commits;
}

function decodeFiles(value: unknown): GhPullRequestReviewDetail["files"] {
  if (!Array.isArray(value)) return [];
  const files: { path: string; additions: number; deletions: number }[] = [];
  for (const entry of value.slice(0, MAX_PR_REVIEW_ITEMS)) {
    if (!isRecord(entry)) continue;
    const path = clampBytes(entry.path, 4_096).trim();
    if (path.length === 0) continue;
    files.push({
      path,
      additions: nonNegativeInteger(entry.additions),
      deletions: nonNegativeInteger(entry.deletions),
    });
  }
  return files;
}

const CHECK_RUN_PRIORITY: Readonly<Record<PullRequestCheckItem["state"], number>> = {
  failure: 0,
  pending: 1,
  unknown: 2,
  neutral: 3,
  success: 4,
};

function safeCheckDetailsUrl(entry: Record<string, unknown>): string | undefined {
  const raw =
    typeof entry.detailsUrl === "string"
      ? entry.detailsUrl
      : typeof entry.targetUrl === "string"
        ? entry.targetUrl
        : undefined;
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 2_048) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "") {
      return undefined;
    }
    return trimmed;
  } catch {
    return undefined;
  }
}

function decodeAllChecks(value: unknown): Array<{
  name: string;
  state: GhPullRequestReviewDetail["checks"][number]["state"];
  detailsUrl?: string;
}> {
  if (!Array.isArray(value)) return [];
  const checks: Array<{
    name: string;
    state: GhPullRequestReviewDetail["checks"][number]["state"];
    detailsUrl?: string;
  }> = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const rawName = typeof entry.name === "string" ? entry.name : entry.context;
    const name = clampBytes(rawName, 512).trim();
    if (name.length === 0) continue;
    const detailsUrl = safeCheckDetailsUrl(entry);
    checks.push({
      name,
      state: normalizeCheckState(entry),
      ...(detailsUrl === undefined ? {} : { detailsUrl }),
    });
  }
  return checks;
}

function compareChecksByPriority(
  left: Pick<PullRequestCheckItem, "name" | "state">,
  right: Pick<PullRequestCheckItem, "name" | "state">,
): number {
  const byState = CHECK_RUN_PRIORITY[left.state] - CHECK_RUN_PRIORITY[right.state];
  return byState !== 0 ? byState : left.name.localeCompare(right.name);
}

function decodeCheckRuns(value: unknown):
  | {
      readonly items: ReadonlyArray<PullRequestCheckItem>;
      readonly truncated: boolean;
    }
  | undefined {
  const decoded = decodeAllChecks(value);
  if (decoded.length === 0) return undefined;
  return {
    items: decoded.sort(compareChecksByPriority).slice(0, MAX_PULL_REQUEST_CHECK_RUNS),
    truncated: decoded.length > MAX_PULL_REQUEST_CHECK_RUNS,
  };
}

function decodeChecks(value: unknown): {
  readonly items: GhPullRequestReviewDetail["checks"];
  readonly truncated: boolean;
} {
  const decoded = decodeAllChecks(value);
  if (decoded.length <= MAX_PR_REVIEW_ITEMS) {
    return { items: decoded, truncated: false };
  }
  return {
    items: decoded.sort(compareChecksByPriority).slice(0, MAX_PR_REVIEW_ITEMS),
    truncated: true,
  };
}

interface GhReactionNodeExtra {
  readonly id?: string;
  readonly reactions?: readonly CodePullRequestReactionGroup[];
}

const VALID_REACTION_CONTENTS: ReadonlySet<string> = new Set([
  "THUMBS_UP",
  "THUMBS_DOWN",
  "LAUGH",
  "HOORAY",
  "CONFUSED",
  "HEART",
  "ROCKET",
  "EYES",
]);

function decodeReactionGroups(value: unknown): readonly CodePullRequestReactionGroup[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const groups: CodePullRequestReactionGroup[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.content !== "string") continue;
    if (!VALID_REACTION_CONTENTS.has(entry.content)) continue;
    const reactors = isRecord(entry.reactors) ? entry.reactors : entry.users;
    const count = isRecord(reactors) ? nonNegativeInteger(reactors.totalCount) : 0;
    const viewerHasReacted = entry.viewerHasReacted === true;
    if (count === 0 && !viewerHasReacted) continue;
    groups.push({
      content: entry.content as CodePullRequestReactionContent,
      count,
      viewerHasReacted,
    });
    if (groups.length >= 8) break;
  }
  return groups;
}

function decodeReactionExtras(value: unknown): readonly GhReactionNodeExtra[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.slice(0, MAX_PR_REVIEW_ITEMS).map((entry) => {
    if (!isRecord(entry)) return {};
    const id = validNodeId(entry.id);
    const reactions = decodeReactionGroups(entry.reactionGroups);
    return {
      ...(id === undefined ? {} : { id }),
      ...(reactions === undefined ? {} : { reactions }),
    };
  });
}

function mergeReactionExtras<
  T extends Readonly<{ id?: string; reactions?: readonly CodePullRequestReactionGroup[] }>,
>(items: readonly T[], extras: readonly GhReactionNodeExtra[] | undefined): readonly T[] {
  if (extras === undefined || extras.length === 0) return items;
  const byId = new Map<string, GhReactionNodeExtra>();
  for (const extra of extras) {
    if (extra.id !== undefined) byId.set(extra.id, extra);
  }
  return items.map((item, index) => {
    const matched =
      item.id !== undefined
        ? byId.get(item.id)
        : extras.length === items.length
          ? extras[index]
          : undefined;
    if (matched === undefined) return item;
    const id = item.id ?? matched.id;
    const reactions = matched.reactions ?? item.reactions;
    return {
      ...item,
      ...(id === undefined ? {} : { id }),
      ...(reactions === undefined || reactions.length === 0 ? {} : { reactions }),
    };
  });
}

function decodeReviews(value: unknown): GhPullRequestReviewDetail["reviews"] {
  if (!Array.isArray(value)) return [];
  const reviews: GhPullRequestReviewDetail["reviews"][number][] = [];
  for (const entry of value.slice(0, MAX_PR_REVIEW_ITEMS)) {
    if (!isRecord(entry)) continue;
    const id = validNodeId(entry.id);
    reviews.push({
      ...(id === undefined ? {} : { id }),
      author: loginOf(entry.author),
      state: normalizeReviewState(entry.state),
      body: clampBytes(entry.body, 8_192),
    });
  }
  return reviews;
}

function decodeComments(value: unknown): GhPullRequestReviewDetail["comments"] {
  if (!Array.isArray(value)) return [];
  const comments: GhPullRequestReviewDetail["comments"][number][] = [];
  for (const entry of value.slice(0, MAX_PR_REVIEW_ITEMS)) {
    if (!isRecord(entry)) continue;
    const id = validNodeId(entry.id);
    comments.push({
      ...(id === undefined ? {} : { id }),
      author: loginOf(entry.author),
      body: clampBytes(entry.body, 16_384),
    });
  }
  return comments;
}

function normalizeCheckState(
  entry: Record<string, unknown>,
): GhPullRequestReviewDetail["checks"][number]["state"] {
  const conclusion = typeof entry.conclusion === "string" ? entry.conclusion.toUpperCase() : "";
  const status = typeof entry.status === "string" ? entry.status.toUpperCase() : "";
  const contextState = typeof entry.state === "string" ? entry.state.toUpperCase() : "";
  const signal = conclusion !== "" ? conclusion : contextState;
  if (signal === "SUCCESS") return "success";
  if (
    signal === "FAILURE" ||
    signal === "ERROR" ||
    signal === "TIMED_OUT" ||
    signal === "ACTION_REQUIRED" ||
    signal === "STARTUP_FAILURE"
  )
    return "failure";
  if (signal === "NEUTRAL" || signal === "SKIPPED" || signal === "CANCELLED" || signal === "STALE")
    return "neutral";
  if (
    status === "QUEUED" ||
    status === "IN_PROGRESS" ||
    status === "PENDING" ||
    status === "WAITING" ||
    status === "REQUESTED" ||
    contextState === "PENDING" ||
    contextState === "EXPECTED"
  )
    return "pending";
  return "unknown";
}

function normalizeReviewState(
  value: unknown,
): GhPullRequestReviewDetail["reviews"][number]["state"] {
  const state = typeof value === "string" ? value.toUpperCase() : "";
  if (state === "APPROVED") return "approved";
  if (state === "CHANGES_REQUESTED") return "changes-requested";
  if (state === "COMMENTED") return "commented";
  if (state === "DISMISSED") return "dismissed";
  if (state === "PENDING") return "pending";
  return "unknown";
}

function loginOf(value: unknown): string {
  if (!isRecord(value)) return "";
  return clampBytes(value.login ?? value.name ?? "", 255);
}

function nonNegativeInteger(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function clampBytes(value: unknown, maxBytes: number): string {
  if (typeof value !== "string") return "";
  const bytes = Buffer.from(value, "utf8");
  if (bytes.byteLength <= maxBytes) return value;
  return bytes
    .subarray(0, maxBytes)
    .toString("utf8")
    .replace(/\uFFFD+$/u, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === expected.length && keys.every((key) => expected.includes(key));
}

function validNodeId(value: unknown): string | undefined {
  return typeof value === "string" && NODE_ID_PATTERN.test(value) ? value : undefined;
}

function canonicalRepositoryFromGraphql(repository: Record<string, unknown>): string | undefined {
  const owner = isRecord(repository.owner) ? repository.owner.login : undefined;
  const name = repository.name;
  if (typeof owner !== "string" || typeof name !== "string") return undefined;
  const full = `${owner}/${name}`;
  return validRepository(full) ? full : undefined;
}

/** A pull request's `owner/name` from its URL, only when the URL is under the repository's host. */
function repositoryFromPullRequestUrl(url: string, host: string): string | undefined {
  const prefix = `https://${host}/`;
  if (url.slice(0, prefix.length).toLowerCase() !== prefix) return undefined;
  const match = /^([^/]+)\/([^/]+)\/pull\/\d+(?:\/.*)?$/.exec(url.slice(prefix.length));
  if (match === null) return undefined;
  const full = `${match[1]}/${match[2]}`;
  return validRepository(full) ? full : undefined;
}

async function runGh(
  ghPath: string,
  arguments_: readonly string[],
  options: GhCommandOptions,
  signal: AbortSignal,
  outputLimitBytes: number,
  timeoutMs: number,
): Promise<GhCommandResult> {
  if (signal.aborted || arguments_.some((argument) => argument.includes("\0"))) {
    return { exitCode: 1, stdout: "" };
  }
  return new Promise((resolve) => {
    const child = spawn(ghPath, arguments_, {
      detached: process.platform !== "win32",
      env: options.environment,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let settled = false;
    let overflow = false;
    let timedOut = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const chunks: Buffer[] = [];
    let length = 0;
    let cut = false;
    const tailBytes = options.stdoutTailBytes;
    const errorChunks: Buffer[] = [];
    let errorLength = 0;
    const finish = (exitCode: number) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      if (timeout !== undefined) clearTimeout(timeout);
      const stdout = Buffer.concat(chunks, length);
      resolve({
        exitCode: overflow ? 1 : exitCode,
        stdout: overflow
          ? ""
          : (tailBytes !== undefined && stdout.length > tailBytes
              ? stdout.subarray(stdout.length - tailBytes)
              : stdout
            ).toString("utf8"),
        stderr: Buffer.concat(errorChunks, errorLength).toString("utf8"),
        timedOut,
        ...(cut || (tailBytes !== undefined && stdout.length > tailBytes)
          ? { stdoutCut: true as const }
          : {}),
      });
    };
    const terminate = () => {
      try {
        if (child.pid !== undefined && process.platform !== "win32")
          process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        // Process exit remains authoritative.
      }
    };
    const onAbort = () => {
      terminate();
      finish(1);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    timeout = setTimeout(() => {
      timedOut = true;
      terminate();
      finish(1);
    }, timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      if (overflow) return;
      if (tailBytes !== undefined) {
        // A rolling tail: drop whole chunks from the front once the rest
        // still holds the tail, so memory stays near the tail's size.
        chunks.push(Buffer.from(chunk));
        length += chunk.length;
        while (chunks.length > 1 && length - (chunks[0]?.length ?? 0) >= tailBytes) {
          length -= chunks.shift()?.length ?? 0;
          cut = true;
        }
        return;
      }
      if (length + chunk.length > outputLimitBytes) {
        overflow = true;
        terminate();
        return;
      }
      chunks.push(Buffer.from(chunk));
      length += chunk.length;
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (errorLength >= 8_192) return;
      const next = chunk.subarray(0, Math.max(0, 8_192 - errorLength));
      errorChunks.push(Buffer.from(next));
      errorLength += next.length;
    });
    child.stdout.on("error", () => undefined);
    child.stderr.on("error", () => undefined);
    child.stdin.on("error", () => undefined);
    child.once("error", () => finish(1));
    child.once("close", (code) => finish(code ?? 1));
    if (options.stdin === undefined) child.stdin.end();
    else child.stdin.end(options.stdin, "utf8");
  });
}

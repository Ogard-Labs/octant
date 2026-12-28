import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import {
  decodeEventActor,
  GithubRepositoryName,
  GithubRepositoryOwner,
  MAX_PROVIDER_TOOL_RESULT_BYTES,
  type CodeMergeStandingSource,
  type CodeProjectPullRequestDetailView,
  type CodeProjectPullRequestMergeCommand,
  type CodeProjectPullRequestMergeOutcome,
  type CodeProjectPullRequestMergeWhenReadyCommand,
  type CodeProjectPullRequestStackMergeCommand,
  type CodeProjectPullRequestStackMergeOutcome,
  type CodeProjectPullRequestSwitchOutcome,
  type CodeProjectPullRequestSwitchTarget,
  type CodeProjectPullRequestView,
  type ThreadWithCheckout,
  type ThreadId,
  type EventActor,
  type PullRequestReviewTarget,
  type WindowId,
} from "@octant/contracts";
import type { PullRequestLinkRecord } from "@octant/domain/pull-request-identity-policy";
import { Schema } from "effect";
import type { PullRequestGuideService } from "../pullRequestGuides/pullRequestGuideService";
import type { ForgePullRequestActionPort } from "./forgePullRequestPorts";
import {
  gitlabMerge,
  gitlabRespond,
  gitlabReview,
  gitlabUpdate,
  type PullRequestExtendedGitlab,
} from "./pullRequestExtendedGitlab";
import {
  parseGithubPullRequestUrl,
  type CodePullRequestExtendedPort,
  type PullRequestExtendedOutcome,
  type PullRequestLinkedState,
  type PullRequestWatchUntil,
} from "./pullRequestExtendedPort";
import type { PullRequestLinkRecorder, PullRequestLinkReader } from "./pullRequestLinkService";
import type { SchedulePullRequestMerge } from "../wakeups/pullRequestMergeTool";
import type { PullRequestWatchOutcome } from "./pullRequestWatchPort";

const decodeOwner = Schema.decodeUnknownSync(GithubRepositoryOwner);
const decodeName = Schema.decodeUnknownSync(GithubRepositoryName);

const MAX_LIST_LIMIT = 50;
const DEFAULT_LIST_LIMIT = 20;
const MAX_GUIDE_BATCH = 20;
/**
 * Leave 1 KiB headroom below `MAX_PROVIDER_TOOL_RESULT_BYTES` (64 KiB) so
 * Code-turn wrappers such as repeat-call notices never push a PR read or list
 * response over `boundedToolAnswer`'s hard event limit.
 */
const MAX_PR_TOOL_RESPONSE_BYTES = MAX_PROVIDER_TOOL_RESULT_BYTES - 1_024;
const PR_READ_FLAGS_HEADROOM_BYTES = 384;

export interface PullRequestExtendedServiceDeps {
  readonly readThread: (threadId: ThreadId) => ThreadWithCheckout | undefined;
  readonly resolveRepository: (
    thread: ThreadWithCheckout,
  ) => Promise<
    { readonly host: string; readonly owner: string; readonly name: string } | undefined
  >;
  readonly refreshBoard: (
    windowId: WindowId,
    projectId: ThreadWithCheckout["projectId"],
    signal: AbortSignal,
  ) => Promise<CodeProjectPullRequestView>;
  readonly refreshDetail: (
    windowId: WindowId,
    target: {
      readonly projectId: ThreadWithCheckout["projectId"];
      readonly repositoryOwner: GithubRepositoryOwner;
      readonly repositoryName: GithubRepositoryName;
      readonly number: number;
    },
    signal: AbortSignal,
  ) => Promise<CodeProjectPullRequestDetailView>;
  // `actor` is the thread's agent that asked, so the journal does not record
  // an agent's merge as the person's own window.
  readonly mergePullRequest: (
    windowId: WindowId,
    command: CodeProjectPullRequestMergeCommand,
    signal: AbortSignal,
    actor: EventActor,
  ) => Promise<CodeProjectPullRequestMergeOutcome>;
  readonly mergeStack: (
    windowId: WindowId,
    command: CodeProjectPullRequestStackMergeCommand,
    signal: AbortSignal,
    actor: EventActor,
  ) => Promise<CodeProjectPullRequestStackMergeOutcome>;
  readonly setMergeWhenReady: (
    windowId: WindowId,
    command: CodeProjectPullRequestMergeWhenReadyCommand,
    signal: AbortSignal,
    actor: EventActor,
  ) => Promise<CodeProjectPullRequestSwitchOutcome>;
  /**
   * The stored choices that allow this thread's agent to merge without asking,
   * read from the host's own state at the moment of the merge. Absent, no
   * stored choice allows it.
   */
  readonly standingMergeAllowance?: (
    thread: ThreadWithCheckout,
  ) => ReadonlyArray<CodeMergeStandingSource>;
  readonly actions: ForgePullRequestActionPort | undefined;
  /**
   * The GitLab Project's own authority. Review, comment and update on a
   * GitLab Project go there before anything asks for `gh`, so they work on a
   * host without it. Absent, a GitLab Project takes GitHub's path, which
   * finds no GitHub repository.
   */
  readonly gitlab?: PullRequestExtendedGitlab;
  readonly links: PullRequestLinkReader & PullRequestLinkRecorder;
  readonly unlinkFromThread: (
    windowId: WindowId,
    threadId: ThreadId,
    target: { readonly owner: string; readonly repository: string; readonly number: number },
  ) => Promise<boolean>;
  readonly guides: () => PullRequestGuideService | undefined;
  readonly mergeWatch?: {
    readonly resolveRepository: PullRequestExtendedServiceDeps["resolveRepository"];
    readonly schedule: SchedulePullRequestMerge;
  };
  readonly watchPullRequest?: (input: {
    readonly windowId: WindowId;
    readonly threadId: ThreadId;
    readonly providerInstanceId: string;
    readonly signal: AbortSignal;
    readonly target?: CodeProjectPullRequestSwitchTarget;
    readonly gitlabNumber?: number;
    readonly until?: PullRequestWatchUntil;
  }) => Promise<PullRequestWatchOutcome>;
  readonly unwatchPullRequest?: (input: {
    readonly threadId: ThreadId;
    readonly providerInstanceId: string;
    readonly target?: CodeProjectPullRequestSwitchTarget;
    readonly gitlabNumber?: number;
  }) => Promise<PullRequestWatchOutcome>;
}

/**
 * The GitHub owner and name a delivery target's repository names, for the
 * extended port to resolve. A GitHub repository is exactly owner/name: a
 * longer path, such as a GitLab project in a subgroup, is none, and keeping
 * its first two segments would name another repository.
 */
export function githubOwnerAndName(
  repository: string,
): { readonly owner: string; readonly name: string } | undefined {
  const [owner, name, ...rest] = repository.split("/");
  return owner === undefined ||
    name === undefined ||
    owner === "" ||
    name === "" ||
    rest.length > 0 ||
    owner === "local"
    ? undefined
    : { owner, name };
}

function fail(error: string, message?: string): PullRequestExtendedOutcome {
  return {
    result: message === undefined ? { error } : { error, message },
    isError: true,
  };
}

function ok(result: unknown): PullRequestExtendedOutcome {
  return { result, isError: false };
}

/**
 * Builds the extended pull-request port for `octant_pull_request` on top of
 * the server's existing Project PR, link-registry, switch, guide, and `gh`
 * action services. Every operation stays scoped to the thread's connected
 * repository and authorized window.
 */
export function createPullRequestExtendedPort(
  deps: PullRequestExtendedServiceDeps,
): CodePullRequestExtendedPort {
  const matchesBoundRepository = (
    entry: { readonly host?: string; readonly owner: string; readonly name: string },
    repo: { readonly host: string; readonly owner: string; readonly name: string },
  ): boolean =>
    (entry.host ?? "github.com").toLowerCase() === repo.host.toLowerCase() &&
    entry.owner.toLowerCase() === repo.owner.toLowerCase() &&
    entry.name.toLowerCase() === repo.name.toLowerCase();

  const resolveTarget = async (
    thread: ThreadWithCheckout,
    explicitNumber: number | undefined,
    resolveRepository = deps.resolveRepository,
  ): Promise<
    | {
        readonly host: string;
        readonly owner: string;
        readonly name: string;
        readonly number: number;
        readonly projectId: ThreadWithCheckout["projectId"];
      }
    | { readonly error: string; readonly message: string }
  > => {
    const repo = await resolveRepository(thread);
    if (repo === undefined) {
      return {
        error: "pull-request-repository-unavailable",
        message: "This Project has no connected GitHub repository.",
      };
    }
    if (explicitNumber !== undefined) {
      // Explicit PR numbers always resolve against the thread's connected
      // repository; linked references from another repo must never widen or
      // redirect reads or writes.
      return {
        host: repo.host,
        owner: repo.owner,
        name: repo.name,
        number: explicitNumber,
        projectId: thread.projectId,
      };
    }
    const links = activeLinksForThread(deps.links, thread);
    const boundLinks = links.filter((entry) =>
      matchesBoundRepository(
        { host: entry.host, owner: entry.repositoryOwner, name: entry.repositoryName },
        repo,
      ),
    );
    const branchMatch = boundLinks.find(
      (entry) =>
        entry.headBranch !== undefined && entry.headBranch === thread.deliveryTarget.branchIntent,
    );
    const chosen = branchMatch ?? (boundLinks.length === 1 ? boundLinks[0] : undefined);
    if (chosen === undefined) {
      if (boundLinks.length === 0 && links.length > 0) {
        return {
          error: "pull-request-repository-mismatch",
          message:
            "Linked pull requests belong to another repository outside this thread's connected repository.",
        };
      }
      return {
        error: boundLinks.length > 1 ? "pull-request-ambiguous" : "pull-request-not-found",
        message:
          boundLinks.length > 1
            ? "Multiple pull requests are linked to this thread; pass number to pick one."
            : "No pull request is linked to this thread yet; pass number to inspect another PR.",
      };
    }
    return {
      host: repo.host,
      owner: repo.owner,
      name: repo.name,
      number: chosen.number,
      projectId: thread.projectId,
    };
  };

  /** Whether this thread's Project lives on GitLab; a thread that cannot be read is not. */
  const onGitlab = async (threadId: ThreadId): Promise<PullRequestExtendedGitlab | undefined> => {
    const gitlab = deps.gitlab;
    if (gitlab === undefined) return undefined;
    const thread = deps.readThread(threadId);
    if (thread === undefined) return undefined;
    return (await gitlab.forge(thread.projectId).catch(() => undefined)) === "gitlab"
      ? gitlab
      : undefined;
  };

  const toSchemaTarget = (target: {
    readonly projectId: ThreadWithCheckout["projectId"];
    readonly owner: string;
    readonly name: string;
    readonly number: number;
  }) => ({
    projectId: target.projectId,
    repositoryOwner: decodeOwner(target.owner),
    repositoryName: decodeName(target.name),
    number: target.number,
  });

  /**
   * The thread's own call merged or closed the pull request it watches, so a
   * final wake would only tell it what it just did: its watch ends as its own
   * change instead. A failure here leaves the watch to end on its next pass.
   */
  const endGitlabWatch = (threadId: ThreadId) => async (gitlabNumber: number) => {
    const thread = deps.readThread(threadId);
    if (thread)
      await deps
        .unwatchPullRequest?.({
          threadId,
          gitlabNumber,
          providerInstanceId: String(thread.providerInstanceId),
        })
        .catch(() => undefined);
  };

  const endOwnWatch = async (
    thread: ThreadWithCheckout,
    target: Parameters<typeof toSchemaTarget>[0],
  ): Promise<void> => {
    await deps
      .unwatchPullRequest?.({
        threadId: thread.id,
        providerInstanceId: String(thread.providerInstanceId),
        target: toSchemaTarget(target),
      })
      .catch(() => undefined);
  };

  return {
    read: async (input, signal) => {
      const thread = deps.readThread(input.threadId);
      if (thread === undefined) return fail("thread-not-found");
      const target = await resolveTarget(thread, input.number);
      if ("error" in target) return fail(target.error, target.message);
      const activeSignal = signal ?? new AbortController().signal;
      const view = await deps.refreshDetail(input.windowId, toSchemaTarget(target), activeSignal);
      if (view.detail.state !== "observed") {
        return fail("pull-request-unavailable", "Could not read pull request details from GitHub.");
      }
      const d = view.detail;
      const include = new Set(input.include ?? []);
      const checkCounts = summarizeCheckCounts(d.checks);
      let threads:
        | ReadonlyArray<{
            readonly id: string;
            readonly resolved: boolean;
            readonly outdated: boolean;
            readonly path: string;
            readonly author: string;
            readonly excerpt: string;
          }>
        | undefined;
      if (include.has("threads") && deps.actions !== undefined) {
        const ctx = await deps.actions.readContext(
          {
            projectId: target.projectId,
            host: target.host,
            owner: target.owner,
            name: target.name,
            number: target.number,
          },
          activeSignal,
        );
        if (ctx.status === "read") {
          threads =
            input.includeResolved === true
              ? ctx.reviewThreads
              : ctx.reviewThreads.filter((entry) => !entry.resolved);
        }
      }
      const payload: Record<string, unknown> = {
        status: "read",
        number: d.number,
        url: d.url,
        title: truncateStringToJsonBytes(d.title, 2_048).text,
        state: d.pullRequestState,
        author: d.author,
        baseRepository: d.baseRepository,
        baseBranch: d.baseBranch,
        headBranch: d.headBranch,
        headSha: d.headSha,
        ...(d.mergeability === undefined ? {} : { mergeability: d.mergeability }),
        ...(d.updatedAt === undefined ? {} : { updatedAt: d.updatedAt }),
        checks: checkCounts,
        fileCount: d.files.length,
        commitCount: d.commits.length,
        reviewCount: d.reviews.length,
        commentCount: d.comments.length,
      };
      const remainingRoom = () =>
        Math.max(0, MAX_PR_TOOL_RESPONSE_BYTES - PR_READ_FLAGS_HEADROOM_BYTES - jsonBytes(payload));
      const requestedSections = (["checks", "threads", "body", "comments", "diff"] as const).filter(
        (section) => include.has(section),
      );
      let anyTruncated = false;

      for (let index = 0; index < requestedSections.length; index += 1) {
        const section = requestedSections[index];
        const sectionsLeft = requestedSections.length - index;
        const budget = Math.floor(remainingRoom() / sectionsLeft);

        if (section === "checks") {
          const bounded = boundArrayToJsonBytes(d.checks, budget);
          payload.checkRuns = bounded.items;
          if (bounded.truncated) {
            payload.checkRunsTruncated = true;
            anyTruncated = true;
          }
          continue;
        }
        if (section === "threads") {
          const bounded = boundArrayToJsonBytes(threads ?? [], budget);
          payload.reviewThreads = bounded.items;
          if (bounded.truncated) {
            payload.reviewThreadsTruncated = true;
            anyTruncated = true;
          }
          continue;
        }
        if (section === "body") {
          const bounded = truncateStringToJsonBytes(d.description, budget);
          payload.body = bounded.text;
          if (bounded.truncated) {
            payload.bodyTruncated = true;
            anyTruncated = true;
          }
          continue;
        }
        if (section === "comments") {
          const reviewsNatural = jsonBytes(d.reviews);
          const commentsNatural = jsonBytes(d.comments);
          const commentsShare = Math.min(commentsNatural, Math.floor(budget * 0.6));
          const reviewsBudget = Math.min(reviewsNatural, Math.max(0, budget - commentsShare - 32));
          const boundedReviews = boundArrayToJsonBytes(d.reviews, reviewsBudget, clipBodyField);
          const commentsBudget = Math.max(0, budget - jsonBytes(boundedReviews.items) - 32);
          const boundedComments = boundArrayToJsonBytes(d.comments, commentsBudget, clipBodyField);
          payload.comments = boundedComments.items;
          payload.reviews = boundedReviews.items;
          if (boundedComments.truncated) {
            payload.commentsTruncated = true;
            anyTruncated = true;
          }
          if (boundedReviews.truncated) {
            payload.reviewsTruncated = true;
            anyTruncated = true;
          }
          continue;
        }
        if (section === "diff") {
          const filesNatural = jsonBytes(d.files);
          const diffNatural = jsonBytes(d.diff);
          const filesCap = Math.floor(budget * 0.3);
          const diffReserve = Math.min(diffNatural, Math.max(0, budget - filesCap - 64));
          const filesBudget = Math.min(filesNatural, Math.max(0, budget - diffReserve - 64));
          const boundedFiles = boundArrayToJsonBytes(d.files, filesBudget);
          const diffBudget = Math.max(0, budget - jsonBytes(boundedFiles.items) - 64);
          const boundedDiff = truncateStringToJsonBytes(d.diff, diffBudget);
          payload.files = boundedFiles.items;
          payload.diff = boundedDiff.text;
          payload.diffTruncated = d.diffTruncated || boundedDiff.truncated;
          if (boundedFiles.truncated) {
            payload.filesTruncated = true;
            anyTruncated = true;
          }
          if (payload.diffTruncated === true) {
            anyTruncated = true;
          }
        }
      }
      if (anyTruncated) {
        payload.truncated = true;
      }
      return ok(payload);
    },

    list: async (input, signal) => {
      const thread = deps.readThread(input.threadId);
      if (thread === undefined) return fail("thread-not-found");
      const activeSignal = signal ?? new AbortController().signal;
      const repo = await deps.resolveRepository(thread);
      let viewerLower: string | undefined;
      if (input.involvement === "authored" || input.involvement === "reviewing") {
        const viewer =
          deps.actions === undefined
            ? undefined
            : await deps.actions.viewerLogin(
                repo?.host ?? "github.com",
                activeSignal,
                thread.projectId,
              );
        if (viewer === undefined) {
          return fail(
            "pull-request-viewer-unavailable",
            "Could not determine the signed-in GitHub user to filter pull requests by involvement.",
          );
        }
        viewerLower = viewer.toLowerCase();
      }
      const requestedState = input.state ?? "open";
      const limit = Math.min(MAX_LIST_LIMIT, Math.max(1, input.limit ?? DEFAULT_LIST_LIMIT));
      const queryText = input.query?.trim().toLowerCase();

      interface ListedPullRequestCandidate {
        readonly number: number;
        readonly title: string;
        readonly url: string;
        readonly draft: boolean;
        readonly state: "open" | "closed" | "merged" | "unknown";
        readonly author: string;
        readonly headBranch: string;
        readonly baseBranch: string;
        readonly headSha?: string;
        readonly checks?: unknown;
        readonly review?: unknown;
        readonly reviewRequestedFrom?: ReadonlyArray<string>;
        readonly updatedAt: string;
      }

      const belongsToCallerProject = (row: CodeProjectPullRequestView["rows"][number]): boolean => {
        if (String(row.projectId) !== String(thread.projectId)) return false;
        if (repo !== undefined) {
          if (
            String(row.repositoryOwner).toLowerCase() !== repo.owner.toLowerCase() ||
            String(row.repositoryName).toLowerCase() !== repo.name.toLowerCase()
          ) {
            return false;
          }
        }
        return true;
      };

      let candidates: ReadonlyArray<ListedPullRequestCandidate>;
      if (requestedState === "closed" || requestedState === "merged" || requestedState === "all") {
        if (repo === undefined) {
          return fail(
            "pull-request-repository-unavailable",
            "This Project has no connected GitHub repository.",
          );
        }
        if (deps.actions === undefined) {
          return fail(
            "pull-request-unavailable",
            "Listing closed or merged pull requests requires GitHub CLI access on this host.",
          );
        }
        const listed = await deps.actions.listPullRequests(
          {
            projectId: thread.projectId,
            host: repo.host,
            owner: repo.owner,
            name: repo.name,
            state: requestedState,
            limit: 100,
          },
          activeSignal,
        );
        if (listed.status !== "listed") {
          return fail("pull-request-unavailable", "Could not list pull requests from GitHub.");
        }
        const openMetaByNumber = new Map<
          number,
          { readonly checks: unknown; readonly review: unknown }
        >();
        if (requestedState === "all") {
          try {
            const board = await deps.refreshBoard(input.windowId, thread.projectId, activeSignal);
            for (const row of board.rows) {
              if (!belongsToCallerProject(row)) continue;
              openMetaByNumber.set(row.number, { checks: row.checks, review: row.review });
            }
          } catch {
            // Board enrichment is best-effort when listing all states.
          }
        }
        candidates = listed.rows.map((row) => {
          const enriched = openMetaByNumber.get(row.number);
          return {
            number: row.number,
            title: row.title,
            url: row.url,
            draft: row.draft,
            state: row.state,
            author: row.author,
            headBranch: row.headBranch,
            baseBranch: row.baseBranch,
            ...(row.headSha === undefined ? {} : { headSha: row.headSha }),
            ...(enriched === undefined ? {} : { checks: enriched.checks, review: enriched.review }),
            ...(row.reviewRequestedFrom === undefined
              ? {}
              : { reviewRequestedFrom: row.reviewRequestedFrom }),
            updatedAt: row.updatedAt,
          };
        });
      } else {
        const view = await deps.refreshBoard(input.windowId, thread.projectId, activeSignal);
        candidates = view.rows.filter(belongsToCallerProject).map((row) => ({
          number: row.number,
          title: row.title,
          url: `https://${repo?.host ?? "github.com"}/${row.repositoryOwner}/${row.repositoryName}/pull/${row.number}`,
          draft: row.draft,
          state: row.state,
          author: row.author,
          headBranch: row.headBranch,
          baseBranch: row.baseBranch,
          ...(row.headSha === undefined ? {} : { headSha: row.headSha }),
          checks: row.checks,
          review: row.review,
          ...(row.reviewRequestedFrom === undefined
            ? {}
            : { reviewRequestedFrom: row.reviewRequestedFrom }),
          updatedAt: row.updatedAt,
        }));
      }

      const filtered = candidates.filter((row) => {
        if (requestedState !== "all") {
          if (requestedState === "open" && row.state !== "open") return false;
          if (requestedState === "closed" && row.state !== "closed") return false;
          if (requestedState === "merged" && row.state !== "merged") return false;
        }
        if (input.involvement === "authored") {
          if (viewerLower === undefined || row.author.toLowerCase() !== viewerLower) return false;
        } else if (input.involvement === "reviewing") {
          if (
            viewerLower === undefined ||
            !(row.reviewRequestedFrom ?? []).some((login) => login.toLowerCase() === viewerLower)
          ) {
            return false;
          }
        }
        if (queryText !== undefined && queryText.length > 0) {
          const hay =
            `${row.number} ${row.title} ${row.headBranch} ${row.baseBranch} ${row.author}`.toLowerCase();
          if (!hay.includes(queryText)) return false;
        }
        return true;
      });
      const mappedRows = filtered.slice(0, limit).map((row) => ({
        number: row.number,
        title: row.title,
        url: row.url,
        draft: row.draft,
        state: row.state,
        author: row.author,
        headBranch: row.headBranch,
        baseBranch: row.baseBranch,
        ...(row.headSha === undefined ? {} : { headSha: row.headSha }),
        ...(row.checks === undefined ? {} : { checks: row.checks }),
        ...(row.review === undefined ? {} : { review: row.review }),
        updatedAt: row.updatedAt,
      }));
      const boundedList = boundArrayToJsonBytes(mappedRows, MAX_PR_TOOL_RESPONSE_BYTES - 256);
      return ok({
        status: "listed",
        total: filtered.length,
        pullRequests: boundedList.items,
        ...(boundedList.truncated ? { truncated: true } : {}),
      });
    },

    review: async (input, signal) => {
      const gitlab = await onGitlab(input.threadId);
      if (gitlab !== undefined) {
        return gitlabReview(gitlab, input, signal ?? new AbortController().signal);
      }
      // GitHub keeps an approval as a review, which only a later review
      // replaces; there is nothing to withdraw, so nothing is sent.
      const verdict = input.verdict;
      if (verdict === "unapprove") {
        return fail(
          "pull-request-unapprove-unavailable",
          "GitHub has no unapprove: an approval stays until a later review replaces it. Nothing reached GitHub.",
        );
      }
      if (deps.actions === undefined) {
        return fail("pull-request-unavailable", "GitHub actions are unavailable on this host.");
      }
      const thread = deps.readThread(input.threadId);
      if (thread === undefined) return fail("thread-not-found");
      const target = await resolveTarget(thread, input.number);
      if ("error" in target) return fail(target.error, target.message);
      const activeSignal = signal ?? new AbortController().signal;
      const summary = await deps.actions.summary(
        {
          projectId: target.projectId,
          host: target.host,
          owner: target.owner,
          name: target.name,
          number: target.number,
        },
        activeSignal,
      );
      if (summary.status !== "read") {
        return fail("pull-request-unavailable", "Could not read pull request head commit.");
      }
      if (summary.state !== "open") {
        return fail("pull-request-not-open", `Pull request #${target.number} is ${summary.state}.`);
      }
      if (input.verdict === "approve" && input.expectedHeadSha === undefined) {
        return fail(
          "invalid-pull-request-input",
          "Approving a pull request requires expectedHeadSha matching the current headSha.",
        );
      }
      if (
        input.expectedHeadSha !== undefined &&
        input.expectedHeadSha.toLowerCase() !== summary.headSha.toLowerCase()
      ) {
        return fail(
          "pull-request-stale",
          `Head moved to ${summary.headSha}; re-read the pull request before submitting a review.`,
        );
      }
      for (const entry of input.comments ?? []) {
        if (entry.startLine !== undefined && entry.startLine > entry.line) {
          return fail(
            "invalid-pull-request-input",
            `Review comment startLine (${entry.startLine}) cannot be greater than line (${entry.line}).`,
          );
        }
      }
      const mappedComments = input.comments?.map((entry) => ({
        path: entry.path,
        line: entry.line,
        ...(entry.startLine === undefined ? {} : { startLine: entry.startLine }),
        side: entry.side === "old" ? ("LEFT" as const) : ("RIGHT" as const),
        body: entry.body,
      }));
      const outcome = await deps.actions.review(
        {
          projectId: target.projectId,
          host: target.host,
          owner: target.owner,
          name: target.name,
          number: target.number,
          event: verdict,
          headSha: summary.headSha,
          ...(input.body === undefined ? {} : { body: input.body }),
          ...(mappedComments === undefined || mappedComments.length === 0
            ? {}
            : { comments: mappedComments }),
        },
        activeSignal,
      );
      if (outcome.status !== "done") {
        return fail(`pull-request-review-${outcome.reason}`);
      }
      return ok({
        status: "reviewed",
        number: target.number,
        verdict: input.verdict,
        headSha: summary.headSha,
        ...(mappedComments === undefined ? {} : { lineComments: mappedComments.length }),
      });
    },

    respondThread: async (input, signal) => {
      const gitlab = await onGitlab(input.threadId);
      if (gitlab !== undefined) {
        return gitlabRespond(gitlab, input, signal ?? new AbortController().signal);
      }
      if (deps.actions === undefined) {
        return fail("pull-request-unavailable", "GitHub actions are unavailable on this host.");
      }
      const thread = deps.readThread(input.threadId);
      if (thread === undefined) return fail("thread-not-found");
      const target = await resolveTarget(thread, input.number);
      if ("error" in target) return fail(target.error, target.message);
      const activeSignal = signal ?? new AbortController().signal;
      const identity = {
        projectId: target.projectId,
        host: target.host,
        owner: target.owner,
        name: target.name,
        number: target.number,
      };
      if (input.reviewThreadId !== undefined) {
        if (input.body !== undefined && input.body.trim().length > 0) {
          const reply = await deps.actions.replyToReviewThread(
            { ...identity, threadNodeId: input.reviewThreadId, body: input.body },
            activeSignal,
          );
          if (reply.status !== "done") return fail(`pull-request-comment-${reply.reason}`);
        }
        if (input.resolved !== undefined) {
          const resolved = await deps.actions.resolveReviewThread(
            { ...identity, threadNodeId: input.reviewThreadId, resolved: input.resolved },
            activeSignal,
          );
          if (resolved.status !== "done") {
            return fail(`pull-request-thread-resolve-${resolved.reason}`);
          }
        }
        return ok({
          status:
            input.resolved === undefined ? "replied" : input.resolved ? "resolved" : "reopened",
          number: target.number,
          reviewThreadId: input.reviewThreadId,
          ...(input.body !== undefined ? { replied: true } : {}),
          ...(input.resolved !== undefined ? { resolved: input.resolved } : {}),
        });
      }
      if (input.body === undefined || input.body.trim().length === 0) {
        return fail(
          "invalid-pull-request-input",
          "body is required when reviewThreadId is omitted.",
        );
      }
      const posted = await deps.actions.comment({ ...identity, body: input.body }, activeSignal);
      if (posted.status !== "done") return fail(`pull-request-comment-${posted.reason}`);
      return ok({ status: "commented", number: target.number });
    },

    updateExtended: async (input, signal) => {
      const gitlab = await onGitlab(input.threadId);
      if (gitlab !== undefined) {
        return gitlabUpdate(
          gitlab,
          input,
          signal ?? new AbortController().signal,
          endGitlabWatch(input.threadId),
        );
      }
      if (deps.actions === undefined) {
        return fail("pull-request-unavailable", "GitHub actions are unavailable on this host.");
      }
      const thread = deps.readThread(input.threadId);
      if (thread === undefined) return fail("thread-not-found");
      const target = await resolveTarget(thread, input.number);
      if ("error" in target) return fail(target.error, target.message);
      const activeSignal = signal ?? new AbortController().signal;
      const identity = {
        projectId: target.projectId,
        host: target.host,
        owner: target.owner,
        name: target.name,
        number: target.number,
      };
      const updated: string[] = [];

      if (input.state !== undefined) {
        const res = await deps.actions.setState({ ...identity, state: input.state }, activeSignal);
        if (res.status !== "done") return fail(`pull-request-update-${res.reason}`);
        updated.push(`state:${input.state}`);
        if (input.state === "closed") await endOwnWatch(thread, target);
      }
      if (input.title !== undefined || input.body !== undefined) {
        const res = await deps.actions.edit(
          {
            ...identity,
            ...(input.title === undefined ? {} : { title: input.title }),
            ...(input.body === undefined ? {} : { body: input.body }),
          },
          activeSignal,
        );
        if (res.status !== "done") return fail(`pull-request-update-${res.reason}`);
        if (input.title !== undefined) updated.push("title");
        if (input.body !== undefined) updated.push("body");
      }
      if (input.draft !== undefined) {
        const res = await deps.actions.setDraft({ ...identity, draft: input.draft }, activeSignal);
        if (res.status !== "done") return fail(`pull-request-update-${res.reason}`);
        updated.push("draft");
      }
      const addLabels = input.addLabels ?? [];
      const removeLabels = input.removeLabels ?? [];
      if (addLabels.length > 0 || removeLabels.length > 0) {
        const res = await deps.actions.editLabels(
          { ...identity, add: addLabels, remove: removeLabels },
          activeSignal,
        );
        if (res.status !== "done") return fail(`pull-request-update-${res.reason}`);
        updated.push("labels");
      }
      const addReviewers = input.requestReviewers ?? [];
      const removeReviewers = input.removeReviewers ?? [];
      if (addReviewers.length > 0 || removeReviewers.length > 0) {
        const res = await deps.actions.requestReviewers(
          { ...identity, add: addReviewers, remove: removeReviewers },
          activeSignal,
        );
        if (res.status !== "done") return fail(`pull-request-update-${res.reason}`);
        updated.push("reviewers");
      }
      return ok({
        status: "updated",
        number: target.number,
        updated,
        ...(input.draft === undefined ? {} : { draft: input.draft }),
      });
    },

    mergeExtended: async (input, signal) => {
      const gitlab = await onGitlab(input.threadId);
      const thread = deps.readThread(input.threadId);
      if (thread === undefined) return fail("thread-not-found");
      // A GitLab approval or standing choice cannot transfer to a different
      // forge if the Project's remote changed while the tool was asking.
      if (input.claim !== undefined && gitlab === undefined) {
        return fail(
          "pull-request-merge-unauthorized",
          "Octant could no longer confirm the Project's GitLab remote. Nothing reached the forge.",
        );
      }
      // A merge cannot be taken back, and nobody was asked for this one: the
      // tool relied on a stored choice when the agent called. The person may
      // have switched it off since, so the host reads it again here, as the
      // thread's own merge operation does, before anything reaches the forge.
      if (
        input.standing !== undefined &&
        deps.standingMergeAllowance?.(thread).includes(input.standing) !== true
      ) {
        return fail(
          "pull-request-merge-unauthorized",
          "No stored choice allows this merge any longer. Nothing reached the forge.",
        );
      }
      const agent = decodeEventActor({
        kind: "agent",
        actorId: randomUUID(),
        providerInstanceId: String(thread.providerInstanceId),
        threadId: String(thread.id),
      });
      if (gitlab !== undefined) {
        return gitlabMerge(
          gitlab,
          input,
          signal ?? new AbortController().signal,
          agent,
          endGitlabWatch(input.threadId),
        );
      }
      const target = await resolveTarget(thread, input.number);
      if ("error" in target) return fail(target.error, target.message);
      const activeSignal = signal ?? new AbortController().signal;
      const schemaTarget = toSchemaTarget(target);

      if (input.auto === true) {
        if (input.method === "fast-forward") {
          return fail(
            "invalid-pull-request-input",
            "fast-forward merges do not support auto-merge or stack merge.",
          );
        }
        const outcome = await deps.setMergeWhenReady(
          input.windowId,
          {
            kind: "enable",
            target: schemaTarget,
            method: input.method,
            headSha: input.headSha,
            confirmed: true,
          },
          activeSignal,
          agent,
        );
        if (outcome.status !== "applied") {
          return fail(`pull-request-auto-merge-${outcome.reason}`);
        }
        return ok({
          status: "auto-merge-enabled",
          number: target.number,
          method: input.method,
          headSha: input.headSha,
        });
      }

      if (input.stack === true) {
        if (input.method === "fast-forward") {
          return fail(
            "invalid-pull-request-input",
            "fast-forward merges do not support auto-merge or stack merge.",
          );
        }
        const method = input.method;
        const view = await deps.refreshBoard(input.windowId, thread.projectId, activeSignal);
        const byHead = new Map(
          view.rows
            .filter(
              (row) =>
                row.state === "open" &&
                row.repositoryOwner.toLowerCase() === target.owner.toLowerCase() &&
                row.repositoryName.toLowerCase() === target.name.toLowerCase(),
            )
            .map((row) => [row.headBranch, row] as const),
        );
        const top = view.rows.find(
          (row) =>
            row.number === target.number &&
            row.repositoryOwner.toLowerCase() === target.owner.toLowerCase() &&
            row.repositoryName.toLowerCase() === target.name.toLowerCase(),
        );
        if (top === undefined) {
          return fail("pull-request-not-found", "Could not resolve stack layers for this PR.");
        }
        // Walk downward from target PR to the base layer, then reverse to merge bottom-to-top.
        const chain: Array<{ readonly number: number; readonly headSha: string }> = [];
        const visited = new Set<number>();
        let cursor: typeof top | undefined = top;
        while (cursor !== undefined && !visited.has(cursor.number) && chain.length < 10) {
          visited.add(cursor.number);
          const summary =
            deps.actions === undefined
              ? undefined
              : await deps.actions.summary(
                  {
                    projectId: target.projectId,
                    host: target.host,
                    owner: target.owner,
                    name: target.name,
                    number: cursor.number,
                  },
                  activeSignal,
                );
          const sha =
            cursor.number === target.number
              ? input.headSha
              : summary?.status === "read"
                ? summary.headSha
                : undefined;
          if (sha === undefined) {
            return fail(
              "pull-request-stack-unreadable",
              `Could not read headSha for stack layer #${cursor.number}.`,
            );
          }
          chain.push({ number: cursor.number, headSha: sha });
          cursor = byHead.get(cursor.baseBranch);
        }
        const items = chain.reverse();
        const stackOutcome = await deps.mergeStack(
          input.windowId,
          {
            projectId: target.projectId,
            repositoryOwner: schemaTarget.repositoryOwner,
            repositoryName: schemaTarget.repositoryName,
            method,
            confirmed: true,
            items,
          },
          activeSignal,
          agent,
        );
        if (stackOutcome.status === "refused") {
          return fail(`pull-request-stack-merge-${stackOutcome.reason}`);
        }
        return ok({
          status: stackOutcome.status,
          method,
          layers: items.map((item) => item.number),
          outcome: stackOutcome,
        });
      }

      const merged = await deps.mergePullRequest(
        input.windowId,
        {
          ...schemaTarget,
          method: input.method,
          headSha: input.headSha,
          confirmed: true,
        },
        activeSignal,
        agent,
      );
      if (merged.status === "queued") return fail("pull-request-merge-queued");
      if (merged.status !== "merged") {
        return fail(`pull-request-merge-${merged.reason}`);
      }
      await endOwnWatch(thread, target);
      return ok({
        status: "merged",
        number: merged.number,
        method: merged.method,
        mergedAt: merged.mergedAt,
      });
    },

    link: async (input, signal) => {
      const thread = deps.readThread(input.threadId);
      if (thread === undefined) return fail("thread-not-found");
      const activeSignal = signal ?? new AbortController().signal;
      const repo = await deps.resolveRepository(thread);
      if (repo === undefined) {
        return fail(
          "pull-request-repository-unavailable",
          "This Project has no connected GitHub repository.",
        );
      }
      const targets: Array<{
        readonly owner: string;
        readonly name: string;
        readonly number: number;
        readonly url?: string;
      }> = [];
      const invalidUrls: string[] = [];

      for (const number of input.numbers ?? []) {
        targets.push({ owner: repo.owner, name: repo.name, number });
      }
      for (const rawUrl of input.urls ?? []) {
        const parsed = parseGithubPullRequestUrl(rawUrl, repo.host);
        if (parsed === undefined && pullRequestUrlOnAnotherHost(rawUrl, repo.host)) {
          return fail(
            "pull-request-repository-mismatch",
            `Pull request URLs must belong to this thread's connected repository (${repo.host}/${repo.owner}/${repo.name}).`,
          );
        } else if (parsed === undefined) {
          invalidUrls.push(rawUrl);
        } else if (
          !matchesBoundRepository(
            { host: repo.host, owner: parsed.owner, name: parsed.repository },
            repo,
          )
        ) {
          return fail(
            "pull-request-repository-mismatch",
            `Pull request URLs must belong to this thread's connected repository (${repo.owner}/${repo.name}).`,
          );
        } else {
          targets.push({
            owner: repo.owner,
            name: repo.name,
            number: parsed.number,
            url: parsed.url,
          });
        }
      }
      const linked: Array<{
        readonly repository: string;
        readonly number: number;
        readonly url?: string;
        readonly status: string;
      }> = [];
      for (const entry of targets) {
        const summary =
          deps.actions === undefined
            ? undefined
            : await deps.actions.summary(
                {
                  projectId: thread.projectId,
                  host: repo.host,
                  owner: entry.owner,
                  name: entry.name,
                  number: entry.number,
                },
                activeSignal,
              );
        const obs = await deps.links.recordObservation(
          {
            projectId: thread.projectId,
            host: repo.host,
            repositoryOwner: entry.owner,
            repositoryName: entry.name,
            number: entry.number,
            ...(summary?.status === "read" && summary.url !== undefined
              ? { url: summary.url }
              : entry.url === undefined
                ? {}
                : { url: entry.url }),
            ...(summary?.status === "read"
              ? {
                  baseBranch: summary.baseBranch,
                  headBranch: summary.headBranch,
                  ...(summary.headOwner === undefined ? {} : { headOwner: summary.headOwner }),
                  ...(summary.pullRequestNodeId === undefined
                    ? {}
                    : { pullRequestNodeId: summary.pullRequestNodeId }),
                }
              : {}),
            threadIds: [thread.id],
          },
          activeSignal,
        );
        linked.push({
          repository: `${entry.owner}/${entry.name}`,
          number: entry.number,
          ...(summary?.status === "read" && summary.url !== undefined
            ? { url: summary.url }
            : entry.url === undefined
              ? {}
              : { url: entry.url }),
          status: obs.status,
        });
      }
      return ok({
        status: "linked",
        linked,
        ...(invalidUrls.length > 0 ? { invalidUrls } : {}),
      });
    },

    unlink: async (input, signal) => {
      const thread = deps.readThread(input.threadId);
      if (thread === undefined) return fail("thread-not-found");
      const activeSignal = signal ?? new AbortController().signal;
      const repo = await deps.resolveRepository(thread);
      const links = activeLinksForThread(deps.links, thread);
      const targets: PullRequestLinkRecord[] = [];
      if (input.url !== undefined) {
        const parsed = parseGithubPullRequestUrl(input.url, repo?.host);
        if (parsed === undefined) {
          return fail("invalid-pull-request-input", "url must be a valid GitHub pull request URL.");
        }
        const match = links.find(
          (entry) =>
            entry.number === parsed.number &&
            entry.host.toLowerCase() === (repo?.host ?? "github.com").toLowerCase() &&
            entry.repositoryOwner.toLowerCase() === parsed.owner.toLowerCase() &&
            entry.repositoryName.toLowerCase() === parsed.repository.toLowerCase(),
        );
        if (match !== undefined) targets.push(match);
      } else if (input.number !== undefined) {
        const match =
          (repo === undefined
            ? undefined
            : links.find(
                (entry) =>
                  entry.number === input.number &&
                  matchesBoundRepository(
                    { host: entry.host, owner: entry.repositoryOwner, name: entry.repositoryName },
                    repo,
                  ),
              )) ?? links.find((entry) => entry.number === input.number);
        if (match !== undefined) targets.push(match);
      } else if (input.states !== undefined && input.states.length > 0) {
        const wanted = new Set<PullRequestLinkedState>(input.states);
        for (const entry of links) {
          if (
            deps.actions === undefined ||
            repo === undefined ||
            !matchesBoundRepository(
              { host: entry.host, owner: entry.repositoryOwner, name: entry.repositoryName },
              repo,
            )
          ) {
            continue;
          }
          const summary = await deps.actions.summary(
            {
              projectId: thread.projectId,
              host: entry.host,
              owner: entry.repositoryOwner,
              name: entry.repositoryName,
              number: entry.number,
            },
            activeSignal,
          );
          if (summary.status === "read" && wanted.has(summary.state)) {
            targets.push(entry);
          }
        }
      }
      const unlinked: Array<{ readonly repository: string; readonly number: number }> = [];
      for (const entry of targets) {
        const removed = await deps.unlinkFromThread(input.windowId, thread.id, {
          owner: entry.repositoryOwner,
          repository: entry.repositoryName,
          number: entry.number,
        });
        if (removed) {
          unlinked.push({
            repository: `${entry.repositoryOwner}/${entry.repositoryName}`,
            number: entry.number,
          });
        }
      }
      return ok({
        status: "unlinked",
        wasLinked: unlinked.length > 0,
        unlinked,
      });
    },

    listLinked: async (input, signal) => {
      const thread = deps.readThread(input.threadId);
      if (thread === undefined) return fail("thread-not-found");
      const activeSignal = signal ?? new AbortController().signal;
      const repo = await deps.resolveRepository(thread);
      const links = orderStackBottomToTop(activeLinksForThread(deps.links, thread));
      const wanted =
        input.states !== undefined && input.states.length > 0
          ? new Set<PullRequestLinkedState>(input.states)
          : undefined;
      const items: Array<Record<string, unknown>> = [];
      for (const entry of links) {
        let state: PullRequestLinkedState | undefined;
        let headSha: string | undefined;
        if (
          deps.actions !== undefined &&
          repo !== undefined &&
          matchesBoundRepository(
            { host: entry.host, owner: entry.repositoryOwner, name: entry.repositoryName },
            repo,
          )
        ) {
          const summary = await deps.actions.summary(
            {
              projectId: thread.projectId,
              host: entry.host,
              owner: entry.repositoryOwner,
              name: entry.repositoryName,
              number: entry.number,
            },
            activeSignal,
          );
          if (summary.status === "read") {
            state = summary.state;
            headSha = summary.headSha;
          }
        }
        if (wanted !== undefined && (state === undefined || !wanted.has(state))) continue;
        items.push({
          repository: `${entry.repositoryOwner}/${entry.repositoryName}`,
          number: entry.number,
          ...(entry.url === undefined ? {} : { url: entry.url }),
          ...(entry.baseBranch === undefined ? {} : { baseBranch: entry.baseBranch }),
          ...(entry.headBranch === undefined ? {} : { headBranch: entry.headBranch }),
          ...(state === undefined ? {} : { state }),
          ...(headSha === undefined ? {} : { headSha }),
        });
      }
      return ok({ status: "listed", pullRequests: items });
    },

    readGuide: async (input, signal) => {
      const guides = deps.guides();
      const thread = deps.readThread(input.threadId);
      if (guides === undefined || thread === undefined) {
        return fail("pull-request-guide-unavailable");
      }
      const target = await resolveTarget(thread, input.number);
      if ("error" in target) return fail(target.error, target.message);
      const activeSignal = signal ?? new AbortController().signal;
      const summary =
        deps.actions === undefined
          ? undefined
          : await deps.actions.summary(
              {
                projectId: target.projectId,
                host: target.host,
                owner: target.owner,
                name: target.name,
                number: target.number,
              },
              activeSignal,
            );
      const read = await guides.read(
        input.windowId,
        toSchemaTarget(target) as PullRequestReviewTarget,
        summary?.status === "read" ? summary.headSha : undefined,
      );
      if (read.status !== "read") {
        return fail(`pull-request-guide-${read.reason}`);
      }
      const { guide, stale, running } = read.view;
      return ok({
        status: "read",
        number: target.number,
        ...(guide === undefined
          ? { note: running ? "A guide is being written." : "No guide has been written yet." }
          : { headSha: guide.headSha, stale, running, stops: guide.stops }),
      });
    },

    writeGuides: async (input, signal) => {
      const guides = deps.guides();
      const thread = deps.readThread(input.threadId);
      if (guides === undefined || thread === undefined) {
        return fail("pull-request-guide-unavailable");
      }
      const uniqueNumbers = [...new Set(input.numbers)].slice(0, MAX_GUIDE_BATCH);
      if (uniqueNumbers.length === 0) {
        return fail(
          "invalid-pull-request-input",
          "numbers must contain 1 to 20 pull request numbers.",
        );
      }
      if (input.confirm !== undefined && !(await input.confirm(uniqueNumbers))) {
        return fail("pull-request-guide-write-denied", "The person declined this guide batch.");
      }
      const activeSignal = signal ?? new AbortController().signal;
      const results: Array<Record<string, unknown>> = [];
      for (const number of uniqueNumbers) {
        const target = await resolveTarget(thread, number);
        if ("error" in target) {
          results.push({ number, status: "refused", reason: target.error });
          continue;
        }
        const started = await guides.writeForTarget(
          input.windowId,
          thread.id,
          toSchemaTarget(target) as PullRequestReviewTarget,
          undefined,
          activeSignal,
        );
        if (started.status !== "started") {
          results.push({
            number,
            status: started.status,
            ...(started.status === "refused" ? { reason: started.reason } : {}),
          });
          continue;
        }
        results.push({
          number,
          status: "started",
          headSha: started.headSha,
        });
      }
      return ok({ status: "started", results });
    },

    ...(deps.watchPullRequest === undefined && deps.mergeWatch === undefined
      ? {}
      : {
          watchExtended: async (input, signal) => {
            const thread = deps.readThread(input.threadId);
            if (thread === undefined) return fail("thread-not-found");
            if (input.prompt !== undefined) {
              if (input.until !== "merged" || deps.mergeWatch === undefined) {
                return fail("pull-request-merge-follow-up-unavailable");
              }
              const followUp = {
                mode: THREAD_ROUTE.checkout,
                threadId: thread.id,
                prompt: input.prompt,
                ...(input.current === undefined ? {} : { current: input.current }),
                ...(input.base === undefined ? {} : { baseBranch: input.base }),
                ...(signal === undefined ? {} : { signal }),
              };
              if (await onGitlab(thread.id)) {
                const outcome = await deps.mergeWatch.schedule({
                  ...followUp,
                  forge: "gitlab",
                  projectId: thread.projectId,
                  windowId: input.windowId,
                  ...(input.number === undefined ? {} : { number: input.number }),
                });
                if (outcome.status === "refused")
                  return fail("pull-request-merge-follow-up-refused", outcome.reason);
                const { schedule } = outcome.wakeup;
                if (!schedule || !("forge" in schedule))
                  return fail("pull-request-merge-follow-up-unavailable");
                return ok({
                  status: "watching",
                  forge: schedule.forge,
                  reference: `!${schedule.number}`,
                  repository: schedule.repository,
                  number: schedule.number,
                  untilMode: "merged",
                  wakeupId: outcome.wakeup.id,
                });
              }
              const target = await resolveTarget(
                thread,
                input.number,
                deps.mergeWatch.resolveRepository,
              );
              if ("error" in target) return fail(target.error, target.message);
              const repository = `${target.owner}/${target.name}`;
              const outcome = await deps.mergeWatch.schedule({
                ...followUp,
                repository,
                number: target.number,
              });
              return outcome.status === "scheduled"
                ? ok({
                    status: "watching",
                    repository,
                    number: target.number,
                    untilMode: "merged",
                    wakeupId: outcome.wakeup.id,
                  })
                : fail("pull-request-merge-follow-up-refused", outcome.reason);
            }
            const watchPullRequest = deps.watchPullRequest;
            if (watchPullRequest === undefined) return fail("pull-request-watch-unavailable");
            let schemaTarget: CodeProjectPullRequestSwitchTarget | undefined;
            const gitlabNumber =
              input.number !== undefined && (await onGitlab(input.threadId))
                ? input.number
                : undefined;
            if (input.number !== undefined && gitlabNumber === undefined) {
              const target = await resolveTarget(thread, input.number);
              if ("error" in target) return fail(target.error, target.message);
              schemaTarget = toSchemaTarget(target);
            }
            const activeSignal = signal ?? new AbortController().signal;
            const outcome = await watchPullRequest({
              windowId: input.windowId,
              threadId: thread.id,
              providerInstanceId: String(thread.providerInstanceId),
              signal: activeSignal,
              ...(schemaTarget === undefined ? {} : { target: schemaTarget }),
              ...(gitlabNumber === undefined ? {} : { gitlabNumber }),
              ...(input.until === undefined ? {} : { until: input.until }),
            });
            if (outcome.status === "watching") {
              return ok({
                status: "watching",
                number: outcome.target.number,
                ...(outcome.target.forge === "gitlab" && {
                  forge: "gitlab",
                  reference: `!${outcome.target.number}`,
                }),
                repository: `${outcome.target.repositoryOwner}/${outcome.target.repositoryName}`,
                until: outcome.until,
                untilMode: input.until ?? "merged",
                alreadyWatching: outcome.alreadyWatching,
              });
            }
            if (outcome.status === "refused") {
              return fail(`pull-request-watch-${outcome.reason}`);
            }
            return fail("pull-request-watch-unavailable");
          },
        }),

    ...(deps.unwatchPullRequest === undefined
      ? {}
      : {
          unwatchExtended: async (input) => {
            const unwatchPullRequest = deps.unwatchPullRequest;
            if (unwatchPullRequest === undefined) return fail("pull-request-watch-unavailable");
            const thread = deps.readThread(input.threadId);
            if (thread === undefined) return fail("thread-not-found");
            let schemaTarget: CodeProjectPullRequestSwitchTarget | undefined;
            const gitlabNumber =
              input.number !== undefined && (await onGitlab(input.threadId))
                ? input.number
                : undefined;
            if (input.number !== undefined && gitlabNumber === undefined) {
              const target = await resolveTarget(thread, input.number);
              if ("error" in target) return fail(target.error, target.message);
              schemaTarget = toSchemaTarget(target);
            }
            const outcome = await unwatchPullRequest({
              threadId: thread.id,
              providerInstanceId: String(thread.providerInstanceId),
              ...(schemaTarget === undefined ? {} : { target: schemaTarget }),
              ...(gitlabNumber === undefined ? {} : { gitlabNumber }),
            });
            if (outcome.status === "unwatched") {
              return ok({
                status: "unwatched",
                number: outcome.target.number,
                ...(outcome.target.forge === "gitlab" && {
                  forge: "gitlab",
                  reference: `!${outcome.target.number}`,
                }),
                repository: `${outcome.target.repositoryOwner}/${outcome.target.repositoryName}`,
              });
            }
            if (outcome.status === "not-watching") {
              return ok({ status: "not-watching" });
            }
            return fail("pull-request-watch-unavailable");
          },
        }),
  };
}

/**
 * A well-formed pull request URL on a host other than the Project's, such as
 * a github.com link in a Project bound to a same-named Enterprise repository.
 */
function pullRequestUrlOnAnotherHost(raw: string, projectHost: string): boolean {
  let host: string;
  try {
    host = new URL(raw.trim()).host;
  } catch {
    return false;
  }
  return (
    host.toLowerCase() !== projectHost.toLowerCase() &&
    parseGithubPullRequestUrl(raw, host) !== undefined
  );
}

function activeLinksForThread(
  links: PullRequestLinkReader,
  thread: ThreadWithCheckout,
): ReadonlyArray<PullRequestLinkRecord> {
  const unlinked = thread.unlinkedPullRequests ?? [];
  return links
    .listForThread(thread.id)
    .filter(
      (entry) =>
        entry.forge === "github" &&
        !unlinked.some(
          (removed) =>
            removed.number === entry.number &&
            removed.owner.toLowerCase() === entry.repositoryOwner.toLowerCase() &&
            removed.repository.toLowerCase() === entry.repositoryName.toLowerCase(),
        ),
    );
}

/** Orders linked PRs in stack order (bottom base layer first, top layer last). */
function orderStackBottomToTop(
  records: ReadonlyArray<PullRequestLinkRecord>,
): ReadonlyArray<PullRequestLinkRecord> {
  if (records.length <= 1) return records;
  const byHead = new Map<string, PullRequestLinkRecord>();
  for (const record of records) {
    if (record.headBranch !== undefined) byHead.set(record.headBranch, record);
  }
  const depth = (record: PullRequestLinkRecord): number => {
    let steps = 0;
    let base = record.baseBranch;
    const seen = new Set<number>([record.number]);
    while (base !== undefined && steps < records.length) {
      const parent = byHead.get(base);
      if (parent === undefined || seen.has(parent.number)) break;
      seen.add(parent.number);
      steps += 1;
      base = parent.baseBranch;
    }
    return steps;
  };
  return [...records].sort(
    (left, right) => depth(left) - depth(right) || left.number - right.number,
  );
}

function summarizeCheckCounts(
  checks: ReadonlyArray<{
    readonly state?: string;
    readonly status?: string;
    readonly conclusion?: string;
  }>,
): {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly pending: number;
} {
  let passed = 0;
  let failed = 0;
  let pending = 0;
  for (const check of checks) {
    const conclusion = (check.conclusion ?? check.state ?? check.status ?? "").toLowerCase();
    if (
      conclusion === "failure" ||
      conclusion === "timed_out" ||
      conclusion === "cancelled" ||
      conclusion === "action_required" ||
      conclusion === "fail"
    ) {
      failed += 1;
    } else if (
      conclusion === "success" ||
      conclusion === "neutral" ||
      conclusion === "skipped" ||
      conclusion === "pass"
    ) {
      passed += 1;
    } else {
      pending += 1;
    }
  }
  return { total: checks.length, passed, failed, pending };
}

function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

function truncateStringToJsonBytes(
  value: string,
  maxJsonBytes: number,
): { readonly text: string; readonly truncated: boolean } {
  if (jsonBytes(value) <= maxJsonBytes) return { text: value, truncated: false };
  if (maxJsonBytes <= 2) return { text: "", truncated: value.length > 0 };
  let lo = 0;
  let hi = value.length;
  while (lo < hi) {
    let mid = Math.ceil((lo + hi) / 2);
    // Avoid splitting a UTF-16 surrogate pair at the truncation boundary.
    if (mid < value.length) {
      const code = value.charCodeAt(mid - 1);
      if (code >= 0xd800 && code <= 0xdbff) {
        mid -= 1;
      }
    }
    if (mid <= lo) break;
    if (jsonBytes(value.slice(0, mid)) <= maxJsonBytes) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return { text: value.slice(0, lo), truncated: lo < value.length };
}

function clipBodyField<T extends { readonly body?: string }>(
  item: T,
  maxJsonBytes: number,
): T | undefined {
  if (typeof item.body !== "string") return undefined;
  const overhead = jsonBytes({ ...item, body: "" });
  const bodyBudget = maxJsonBytes - overhead + 2;
  if (bodyBudget <= 2) return undefined;
  const clipped = truncateStringToJsonBytes(item.body, bodyBudget);
  return { ...item, body: clipped.text };
}

function boundArrayToJsonBytes<T>(
  items: ReadonlyArray<T>,
  maxJsonBytes: number,
  clipItem?: (item: T, maxItemBytes: number) => T | undefined,
): { readonly items: ReadonlyArray<T>; readonly truncated: boolean } {
  if (maxJsonBytes < 2) return { items: [], truncated: items.length > 0 };
  const kept: T[] = [];
  let bytes = 2;
  let clippedAny = false;
  for (const item of items) {
    const itemBytes = jsonBytes(item);
    const separator = kept.length > 0 ? 1 : 0;
    if (bytes + separator + itemBytes <= maxJsonBytes) {
      kept.push(item);
      bytes += separator + itemBytes;
      continue;
    }
    if (clipItem !== undefined && kept.length === 0) {
      const available = maxJsonBytes - bytes - separator;
      const clipped = clipItem(item, available);
      if (clipped !== undefined && bytes + separator + jsonBytes(clipped) <= maxJsonBytes) {
        kept.push(clipped);
        clippedAny = true;
      }
    }
    break;
  }
  return { items: kept, truncated: kept.length < items.length || clippedAny };
}

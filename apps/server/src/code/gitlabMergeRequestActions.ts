/**
 * GitLab merge request writes, through the Project's own authority.
 *
 * Every GitLab write, the person's and an agent's, comes here, and this is
 * the only holder of the router's plugin write surface. GitHub's shared
 * actions, its authorization and its `@1` record never see a GitLab merge
 * request. The checks:
 *
 * - The caller: the person at a desktop window (a paired device cannot write
 *   to GitLab yet), or an agent thread whose posture the host reads again:
 *   Plan refuses every write before anything else.
 * - Agents may comment: an agent's comment, reply or resolve that claims the
 *   Project's choice, or Full access, is held to it again here, as the
 *   operation path holds a standing comment claim on GitHub. A review is not
 *   under that switch, on either forge.
 * - The repository: every write names the host and path the Project resolved
 *   as GitLab's, never the caller's strings.
 * - Text: a line GitLab would run as a quick action is refused before any
 *   request, so `/merge` in a comment cannot merge past Plan or Agents may
 *   merge.
 * - The head: a review is for the head read before it posts, and a head that
 *   moved by the time it posted answers stale.
 *
 * The person's writes are journaled as `@2` of the action record, once per
 * attempt, refusals included, with the Project-resolved host and no text.
 */
import {
  CODE_PROJECT_PULL_REQUEST_ACTION_RECORDED_V2,
  type CodeProjectPullRequestActionCommand,
  type CodeProjectPullRequestActionContext,
  type CodeProjectPullRequestActionContextQuery,
  type CodeProjectPullRequestActionOutcome,
  type CodeProjectPullRequestActionRecordedV2,
  type CodeProjectPullRequestReviewLineComment,
  type CodeThreadId,
  type EventActor,
  type ProjectId,
  type ProviderExecutionPolicy,
  type WindowId,
} from "@octant/contracts";
import {
  decodeForgeKind,
  decodeForgeRepositoryPath,
  type ForgeRepositoryPath,
} from "@octant/contracts/forge-identity";
import { decidePullRequestComment } from "@octant/domain/code-pull-request-action-policy";
import { asciiLowerCase } from "@octant/domain/forge-remote-identity";
import { hasGitlabQuickActionLine } from "@octant/domain/gitlab-quick-actions";
import type { ForgeCreateAnswer, ForgeRouterWrites, ForgeWriteTarget } from "../forges/forgeRouter";
import type { Journal } from "../persistence/journal";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type { CodeProjectPullRequestCaller } from "./codeProjectPullRequestActionService";
import type { ForgePullRequestActionResult } from "./forgePullRequestPorts";
import type { GitlabProjectRepository } from "./gitlabProjectMergeRequests";

/** What the host reads about an agent thread before it writes to GitLab. */
export interface GitlabAgentStanding {
  readonly windowId: WindowId;
  readonly projectId: ProjectId;
  /** The posture the thread's active turn runs at, not its stored one. */
  readonly posture: ProviderExecutionPolicy;
  /** The Project's stored Agents may comment choice. */
  readonly projectAllowsComments: boolean;
  readonly readOutsideContent: boolean;
}

/**
 * Why an agent's comment, reply or resolve may post: the turn runs at Full
 * access, the Project's choice stands in for the ask, or the tool asked the
 * person and they allowed this one post.
 */
export type GitlabCommentClaim = "full-access" | "project-choice" | "asked";

/** One agent write to a GitLab merge request of its thread's Project. */
export type GitlabAgentWrite =
  | {
      readonly kind: "comment";
      readonly number: number;
      readonly body: string;
      readonly claim: GitlabCommentClaim;
    }
  | {
      readonly kind: "reply";
      readonly number: number;
      readonly threadId: string;
      readonly body: string;
      readonly claim: GitlabCommentClaim;
    }
  | {
      readonly kind: "resolve";
      readonly number: number;
      readonly threadId: string;
      readonly resolved: boolean;
      readonly claim: GitlabCommentClaim;
    }
  | {
      readonly kind: "review";
      readonly number: number;
      readonly event: "comment" | "approve" | "request-changes";
      /** Required to approve; checked when given with any other verdict. */
      readonly expectedHeadSha?: string;
      readonly body?: string;
      readonly comments?: ReadonlyArray<CodeProjectPullRequestReviewLineComment>;
    }
  | {
      readonly kind: "edit";
      readonly number: number;
      readonly title?: string;
      readonly body?: string;
    }
  | { readonly kind: "draft"; readonly number: number; readonly draft: boolean }
  | { readonly kind: "state"; readonly number: number; readonly state: "open" | "closed" }
  | {
      readonly kind: "reviewers";
      readonly number: number;
      readonly add: ReadonlyArray<string>;
      readonly remove: ReadonlyArray<string>;
    }
  | { readonly kind: "unapprove"; readonly number: number }
  | {
      readonly kind: "create";
      readonly baseBranch: string;
      readonly headBranch: string;
      readonly title: string;
      readonly body: string;
      readonly draft: boolean;
    };

type ActionRefusal = Extract<
  ForgePullRequestActionResult,
  { readonly status: "refused" }
>["reason"];

export type GitlabAgentOutcome =
  | ForgePullRequestActionResult
  | ForgeCreateAnswer
  | {
      readonly status: "refused";
      readonly reason:
        | ActionRefusal
        /** Plan refuses every forge write. */
        | "plan"
        /** The claim the comment came with no longer holds on the host. */
        | "comments-not-allowed"
        /** The thread's Project has no GitLab project the host resolved. */
        | "not-authorized"
        /** A line of the text would run a GitLab quick action. */
        | "quick-action"
        /** An approval names the head it read. */
        | "head-required";
    };

/** A discussion id goes into a request path: letters and digits only. */
const DISCUSSION_ID = /^[0-9A-Za-z]{1,64}$/;

const GITLAB = decodeForgeKind("gitlab");
const NOT_AUTHORIZED = { status: "refused", reason: "not-authorized" } as const;
const UNAVAILABLE = { status: "unavailable", reason: "unavailable" } as const;

/** Appends one of the person's GitLab actions as its own single-event aggregate. */
export function journalPullRequestActionV2(
  journal: Pick<Journal, "append">,
  record: CodeProjectPullRequestActionRecordedV2,
  options: {
    readonly uuid: () => string;
    readonly clock: () => string;
    readonly actor?: EventActor;
  },
): void {
  journal.append({
    aggregate: { aggregateType: "code-project-pull-request-action", aggregateId: options.uuid() },
    expectedVersion: 0,
    events: [
      {
        eventId: options.uuid(),
        eventName: CODE_PROJECT_PULL_REQUEST_ACTION_RECORDED_V2,
        eventVersion: 1,
        correlationId: options.uuid(),
        actor: options.actor ?? { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        occurredAt: options.clock(),
        payload: record,
      },
    ],
  });
}

export class GitlabMergeRequestActions {
  readonly #writes: ForgeRouterWrites;
  readonly #repository: (
    windowId: WindowId,
    projectId: ProjectId,
    mode: "remembered" | "fresh",
    signal: AbortSignal,
  ) => Promise<GitlabProjectRepository | undefined>;
  readonly #record: (record: CodeProjectPullRequestActionRecordedV2, actor?: EventActor) => void;
  readonly #agentStanding: (threadId: CodeThreadId) => Promise<GitlabAgentStanding | undefined>;

  constructor(options: {
    readonly writes: ForgeRouterWrites;
    /**
     * The Project's GitLab project as the window sees it. `remembered` never
     * waits on glab; `fresh` asks again once the last answer is old.
     */
    readonly repository: (
      windowId: WindowId,
      projectId: ProjectId,
      mode: "remembered" | "fresh",
      signal: AbortSignal,
    ) => Promise<GitlabProjectRepository | undefined>;
    readonly record: (record: CodeProjectPullRequestActionRecordedV2, actor?: EventActor) => void;
    /** Absent where no agent writes to GitLab: every agent write is then refused. */
    readonly agentStanding?: (threadId: CodeThreadId) => Promise<GitlabAgentStanding | undefined>;
  }) {
    this.#writes = options.writes;
    this.#repository = options.repository;
    this.#record = options.record;
    this.#agentStanding = options.agentStanding ?? (async () => undefined);
  }

  /** One of the person's own actions on a GitLab merge request, journaled. */
  async act(
    windowId: WindowId,
    command: CodeProjectPullRequestActionCommand,
    signal: AbortSignal,
    caller: CodeProjectPullRequestCaller,
    actor?: EventActor,
  ): Promise<CodeProjectPullRequestActionOutcome> {
    // A paired device, even one mapped to the window, cannot write to GitLab
    // yet; its refusal is kept when the Project's host is already known.
    const fromWindow =
      caller === "local-window" && (actor === undefined || actor.kind === "local-user");
    const repository = await this.#repository(
      windowId,
      command.projectId,
      fromWindow ? "fresh" : "remembered",
      signal,
    );
    // With no resolved GitLab project there is no repository to name, so
    // nothing is recorded.
    if (repository === undefined) return NOT_AUTHORIZED;
    const record = (result: CodeProjectPullRequestActionOutcome) => {
      const built = recordOf(command, repository, result);
      if (built !== undefined) this.#record(built, actor);
    };
    if (!fromWindow || !namesRepository(command, repository)) {
      record(NOT_AUTHORIZED);
      return NOT_AUTHORIZED;
    }
    let outcome: CodeProjectPullRequestActionOutcome;
    try {
      outcome = await this.#send(command, repository, signal);
    } catch (error) {
      // The call may have reached GitLab, so the attempt is recorded as
      // failed with the effect unknown; the error text is never journaled.
      record({ status: "refused", reason: "failed" });
      throw error;
    }
    record(outcome);
    return outcome;
  }

  /** The discussions the person's controls can reply in. Read-only, not journaled. */
  async readContext(
    windowId: WindowId,
    query: CodeProjectPullRequestActionContextQuery,
    signal: AbortSignal,
    caller: CodeProjectPullRequestCaller,
  ): Promise<CodeProjectPullRequestActionContext> {
    if (caller !== "local-window") return NOT_AUTHORIZED;
    const repository = await this.#repository(windowId, query.projectId, "fresh", signal);
    if (repository === undefined || !namesRepository(query, repository)) return NOT_AUTHORIZED;
    return this.#writes.readContext(targetOf(repository, query.number), signal);
  }

  /**
   * One agent write. The thread's posture is read again on the host, so Plan
   * refuses even a caller that did not come through the tool.
   */
  async agentWrite(
    threadId: CodeThreadId,
    write: GitlabAgentWrite,
    signal: AbortSignal,
  ): Promise<GitlabAgentOutcome> {
    const standing = await this.#agentStanding(threadId);
    if (standing === undefined) return NOT_AUTHORIZED;
    if (standing.posture === "plan") return { status: "refused", reason: "plan" };
    if (
      (write.kind === "comment" || write.kind === "reply" || write.kind === "resolve") &&
      !commentClaimHolds(write.claim, standing)
    ) {
      return { status: "refused", reason: "comments-not-allowed" };
    }
    if (
      (write.kind === "reply" || write.kind === "resolve") &&
      !DISCUSSION_ID.test(write.threadId)
    ) {
      return { status: "refused", reason: "invalid" };
    }
    if (agentTexts(write).some(hasGitlabQuickActionLine)) {
      return { status: "refused", reason: "quick-action" };
    }
    if (
      write.kind === "review" &&
      write.event === "approve" &&
      write.expectedHeadSha === undefined
    ) {
      return { status: "refused", reason: "head-required" };
    }
    const repository = await this.#repository(
      standing.windowId,
      standing.projectId,
      "fresh",
      signal,
    );
    if (repository === undefined) return NOT_AUTHORIZED;
    if (write.kind === "create") {
      return this.#writes.create(
        {
          host: String(repository.host),
          path: String(repository.path),
          baseBranch: write.baseBranch,
          headBranch: write.headBranch,
          title: write.title,
          body: write.body,
          draft: write.draft,
        },
        signal,
      );
    }
    const target = targetOf(repository, write.number);
    switch (write.kind) {
      case "comment":
        return this.#writes.comment({ ...target, body: write.body }, signal);
      case "reply":
        return this.#writes.reply(
          { ...target, threadId: write.threadId, body: write.body },
          signal,
        );
      case "resolve":
        return this.#writes.resolve(
          { ...target, threadId: write.threadId, resolved: write.resolved },
          signal,
        );
      case "review":
        return this.#review(
          target,
          {
            event: write.event,
            ...(write.expectedHeadSha === undefined ? {} : { headSha: write.expectedHeadSha }),
            ...(write.body === undefined ? {} : { body: write.body }),
            ...(write.comments === undefined ? {} : { comments: write.comments }),
          },
          signal,
        );
      case "edit":
        return this.#writes.edit(
          {
            ...target,
            ...(write.title === undefined ? {} : { title: write.title }),
            ...(write.body === undefined ? {} : { body: write.body }),
          },
          signal,
        );
      case "draft":
        return this.#writes.setDraft({ ...target, draft: write.draft }, signal);
      case "state":
        return this.#writes.setState({ ...target, state: write.state }, signal);
      case "reviewers":
        return this.#writes.requestReviewers(
          { ...target, add: write.add, remove: write.remove },
          signal,
        );
      case "unapprove":
        return this.#writes.unapprove(target, signal);
    }
  }

  async #send(
    command: CodeProjectPullRequestActionCommand,
    repository: GitlabProjectRepository,
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    const target = targetOf(repository, command.number);
    switch (command.kind) {
      // GitLab declares no labels or reactions; the window does not offer them.
      case "labels":
      case "react":
        return UNAVAILABLE;
      case "comment":
        return hasGitlabQuickActionLine(command.body)
          ? { status: "refused", reason: "invalid" }
          : this.#writes.comment({ ...target, body: command.body }, signal);
      case "reply":
        return !DISCUSSION_ID.test(command.reviewThreadId) || hasGitlabQuickActionLine(command.body)
          ? { status: "refused", reason: "invalid" }
          : this.#writes.reply(
              { ...target, threadId: command.reviewThreadId, body: command.body },
              signal,
            );
      case "approve":
      case "request-changes":
      case "review-comment":
        if (
          hasGitlabQuickActionLine(command.body ?? "") ||
          (command.comments ?? []).some((comment) => hasGitlabQuickActionLine(comment.body))
        ) {
          return { status: "refused", reason: "invalid" };
        }
        return this.#review(
          target,
          {
            event:
              command.kind === "approve"
                ? "approve"
                : command.kind === "request-changes"
                  ? "request-changes"
                  : "comment",
            headSha: command.headSha,
            ...(command.body === undefined ? {} : { body: command.body }),
            ...(command.comments === undefined ? {} : { comments: command.comments }),
          },
          signal,
        );
      case "request-reviewers":
        return this.#writes.requestReviewers(
          { ...target, add: command.add, remove: command.remove },
          signal,
        );
      case "edit":
        return this.#edit(target, command, signal);
      case "close":
        return this.#writes.setState({ ...target, state: "closed" }, signal);
      case "reopen":
        return this.#writes.setState({ ...target, state: "open" }, signal);
    }
  }

  /**
   * A review for the head read before it posts: `headSha` when the caller
   * names one, else the head read now. GitLab's adapter guards that head up
   * to publishing; this reads again after, because a head that moved while
   * publishing leaves the review on the older commit, and the caller must
   * not take it as a review of code it never saw.
   */
  async #review(
    target: ForgeWriteTarget,
    review: {
      readonly event: "comment" | "approve" | "request-changes";
      readonly headSha?: string;
      readonly body?: string;
      readonly comments?: ReadonlyArray<CodeProjectPullRequestReviewLineComment>;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    const before = await this.#writes.summary(target, signal);
    if (before.status !== "read") return UNAVAILABLE;
    if (before.state === "merged") return { status: "refused", reason: "merged" };
    if (before.state !== "open") return { status: "refused", reason: "not-open" };
    const headSha = review.headSha ?? before.headSha;
    if (before.headSha !== headSha) return { status: "refused", reason: "stale" };
    const posted = await this.#writes.review(
      {
        ...target,
        event: review.event,
        headSha,
        ...(review.body === undefined ? {} : { body: review.body }),
        ...(review.comments === undefined || review.comments.length === 0
          ? {}
          : { comments: review.comments }),
      },
      signal,
    );
    if (posted.status !== "done") return posted;
    const after = await this.#writes.summary(target, signal);
    return after.status === "read" && after.headSha !== headSha
      ? { status: "refused", reason: "stale" }
      : posted;
  }

  /** An edit that refuses when the description or the merge request changed since it was read. */
  async #edit(
    target: ForgeWriteTarget,
    command: Extract<CodeProjectPullRequestActionCommand, { readonly kind: "edit" }>,
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    if (command.body !== undefined && hasGitlabQuickActionLine(command.body)) {
      return { status: "refused", reason: "invalid" };
    }
    if (command.expectedBodySha256 !== undefined || command.expectedUpdatedAt !== undefined) {
      const summary = await this.#writes.summary(target, signal);
      if (summary.status !== "read") return UNAVAILABLE;
      if (command.expectedBodySha256 !== undefined) {
        if (summary.bodySha256 === undefined) return UNAVAILABLE;
        if (summary.bodySha256 !== command.expectedBodySha256) {
          return { status: "refused", reason: "stale" };
        }
      }
      if (command.expectedUpdatedAt !== undefined) {
        if (summary.updatedAt === undefined) return UNAVAILABLE;
        if (summary.updatedAt !== command.expectedUpdatedAt) {
          return { status: "refused", reason: "stale" };
        }
      }
    }
    return this.#writes.edit(
      {
        ...target,
        ...(command.title === undefined ? {} : { title: command.title }),
        ...(command.body === undefined ? {} : { body: command.body }),
      },
      signal,
    );
  }
}

/**
 * Whether an agent's comment claim still holds on the host. Full access must
 * be the turn's posture; the Project's choice must still say yes on a thread
 * that read no outside content. A post the tool asked about was the person's
 * own allow.
 */
function commentClaimHolds(claim: GitlabCommentClaim, standing: GitlabAgentStanding): boolean {
  if (claim === "asked") return true;
  const decision = decidePullRequestComment({
    fullAccess: standing.posture === "full-access",
    projectAllowsComments: standing.projectAllowsComments,
    readOutsideContent: standing.readOutsideContent,
  });
  return claim === "full-access" ? decision === "post" : decision === "post-on-project-choice";
}

/** The free text an agent write sends, each of which GitLab reads for quick actions. */
function agentTexts(write: GitlabAgentWrite): ReadonlyArray<string> {
  switch (write.kind) {
    case "comment":
    case "reply":
    case "create":
      return [write.body];
    case "review":
      return [write.body ?? "", ...(write.comments ?? []).map((comment) => comment.body)];
    case "edit":
      return write.body === undefined ? [] : [write.body];
    default:
      return [];
  }
}

function targetOf(repository: GitlabProjectRepository, number: number): ForgeWriteTarget {
  return { host: String(repository.host), path: String(repository.path), number };
}

/** Whether the caller's owner and name are the Project's path, ignoring ASCII case. */
function namesRepository(
  target: { readonly repositoryOwner: string; readonly repositoryName: string },
  repository: GitlabProjectRepository,
): boolean {
  return (
    asciiLowerCase(`${target.repositoryOwner}/${target.repositoryName}`) ===
    asciiLowerCase(repository.path)
  );
}

/**
 * The `@2` record of one attempt: the host the Project resolved, never one a
 * client sent, and the path as asked, as `@1` keeps the owner and name asked.
 * Text keeps only its length or count.
 */
function recordOf(
  command: CodeProjectPullRequestActionCommand,
  repository: GitlabProjectRepository,
  result: CodeProjectPullRequestActionOutcome,
): CodeProjectPullRequestActionRecordedV2 | undefined {
  let path: ForgeRepositoryPath;
  try {
    path = decodeForgeRepositoryPath(`${command.repositoryOwner}/${command.repositoryName}`);
  } catch {
    return undefined;
  }
  const comments =
    command.kind === "approve" ||
    command.kind === "request-changes" ||
    command.kind === "review-comment"
      ? (command.comments?.length ?? 0)
      : 0;
  const body =
    command.kind === "comment" ||
    command.kind === "reply" ||
    command.kind === "approve" ||
    command.kind === "request-changes" ||
    command.kind === "review-comment" ||
    command.kind === "edit"
      ? command.body
      : undefined;
  return {
    projectId: command.projectId,
    repository: { forge: GITLAB, host: repository.host, path },
    number: command.number,
    action: command.kind,
    ...(command.kind === "labels" ? { labels: { add: command.add, remove: command.remove } } : {}),
    ...(command.kind === "request-reviewers"
      ? { reviewers: { add: command.add, remove: command.remove } }
      : {}),
    ...(body === undefined ? {} : { bodyBytes: Buffer.byteLength(body) }),
    ...(command.kind === "edit" && command.title !== undefined
      ? { titleBytes: Buffer.byteLength(command.title) }
      : {}),
    ...(comments === 0 ? {} : { lineCommentCount: comments }),
    ...(command.kind === "react" ? { reaction: command.content } : {}),
    result,
  };
}

import type { EventActor } from "@octant/contracts";
import {
  CODE_PROJECT_PULL_REQUEST_ACTION_RECORDED,
  type CodeProjectPullRequestActionCommand,
  type CodeProjectPullRequestActionContext,
  type CodeProjectPullRequestActionContextQuery,
  type CodeProjectPullRequestActionOutcome,
  type CodeProjectPullRequestActionRecorded,
  type CodeProjectPullRequestDetailQuery,
  type CodeProjectPullRequestMergeCommand,
  type CodeProjectPullRequestMergeOutcome,
  type CodeProjectPullRequestMergeRefusal,
  type CodeProjectPullRequestReviewLineComment,
  type CodeProjectPullRequestStackMergeCommand,
  type CodeProjectPullRequestStackMergeOutcome,
  type CodePullRequestReactionContent,
  type WindowId,
} from "@octant/contracts";
import { decideStackMerge } from "@octant/domain/code-pull-request-action-policy";
import type { Journal } from "../persistence/journal";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type {
  ForgePullRequestActionContextResult,
  ForgePullRequestActionResult,
  ForgePullRequestIdentityRequest,
  ForgePullRequestSummaryResult,
} from "./forgePullRequestPorts";

/** Who is asking: the person at a desktop window, or on a paired phone or web client. */
export type CodeProjectPullRequestCaller = "local-window" | "remote-device";

export type CodeProjectPullRequestMergeAction = (
  windowId: WindowId,
  command: CodeProjectPullRequestMergeCommand,
  signal: AbortSignal,
  caller: CodeProjectPullRequestCaller,
  actor?: EventActor,
) => Promise<CodeProjectPullRequestMergeOutcome>;

/** Reads a layer gets to land, or to have its mergeability worked out. */
const STACK_LANDED_READS = 4;
const STACK_MERGEABILITY_READS = 10;
const STACK_READ_INTERVAL_MS = 1_500;
/**
 * Waits for mergeability one stack merge gets in all (a minute). The person's
 * request stays open meanwhile, and the host closes one that has been quiet for
 * 255 seconds. Seeing a layer land has its own waits: spending those on a slow
 * layer below would call a landed one queued.
 */
const STACK_MERGEABILITY_WAITS = 40;

function waitFor(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, milliseconds);
    signal.addEventListener("abort", done, { once: true });
  });
}

export interface CodeProjectPullRequestActionForge {
  editLabels(
    request: ForgePullRequestIdentityRequest & {
      readonly add: ReadonlyArray<string>;
      readonly remove: ReadonlyArray<string>;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  comment(
    request: ForgePullRequestIdentityRequest & { readonly body: string },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  replyToReviewThread(
    request: ForgePullRequestIdentityRequest & {
      readonly threadNodeId: string;
      readonly body: string;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  review(
    request: ForgePullRequestIdentityRequest & {
      readonly event: "comment" | "approve" | "request-changes";
      readonly headSha: string;
      readonly body?: string;
      readonly comments?: ReadonlyArray<CodeProjectPullRequestReviewLineComment>;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  requestReviewers(
    request: ForgePullRequestIdentityRequest & {
      readonly add: ReadonlyArray<string>;
      readonly remove: ReadonlyArray<string>;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  edit(
    request: ForgePullRequestIdentityRequest & {
      readonly title?: string;
      readonly body?: string;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  react(
    request: ForgePullRequestIdentityRequest & {
      readonly subjectId: string;
      readonly content: CodePullRequestReactionContent;
      readonly remove?: boolean;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  retarget(
    request: ForgePullRequestIdentityRequest & { readonly baseBranch: string },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  setState(
    request: ForgePullRequestIdentityRequest & { readonly state: "closed" | "open" },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  summary(
    request: ForgePullRequestIdentityRequest,
    signal: AbortSignal,
  ): Promise<ForgePullRequestSummaryResult>;
  readContext(
    request: ForgePullRequestIdentityRequest,
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionContextResult>;
}

export interface CodeProjectPullRequestActionAuthority {
  /** The Project's repository host, resolved from its remotes; github.com when absent. */
  repositoryHost?(projectId: CodeProjectPullRequestDetailQuery["projectId"]): string;
  authorizePullRequest(
    windowId: WindowId,
    target: CodeProjectPullRequestDetailQuery,
  ): Promise<
    | {
        readonly status: "authorized";
        /** The Project's repository host, resolved from its remotes. */
        readonly host: string;
        readonly linkedThreadIds: ReadonlyArray<string>;
        readonly canonicalTarget?: CodeProjectPullRequestDetailQuery;
      }
    | { readonly status: "not-authorized" }
    | { readonly status: "disconnected" }
  >;
}

/**
 * The person's actions on a GitLab merge request, answered on GitLab's own
 * path: GitHub's authorization, its `@1` record and the shared actions never
 * see a GitLab repository.
 */
export interface CodeProjectPullRequestGitlabActions {
  act(
    windowId: WindowId,
    command: CodeProjectPullRequestActionCommand,
    signal: AbortSignal,
    caller: CodeProjectPullRequestCaller,
    actor?: EventActor,
  ): Promise<CodeProjectPullRequestActionOutcome>;
  readContext(
    windowId: WindowId,
    query: CodeProjectPullRequestActionContextQuery,
    signal: AbortSignal,
    caller: CodeProjectPullRequestCaller,
  ): Promise<CodeProjectPullRequestActionContext>;
  /**
   * Absent where GitLab merges are not wired: a GitLab merge is then refused.
   * A stale answer may name the head GitLab has now, which the person's
   * outcome does not carry.
   */
  merge?(
    windowId: WindowId,
    command: CodeProjectPullRequestMergeCommand,
    signal: AbortSignal,
    caller: CodeProjectPullRequestCaller,
    actor?: EventActor,
  ): Promise<
    | Exclude<CodeProjectPullRequestMergeOutcome, { readonly status: "refused" }>
    | { readonly status: "refused"; readonly reason: CodeProjectPullRequestMergeRefusal }
  >;
  mergeStack?(
    windowId: WindowId,
    command: CodeProjectPullRequestStackMergeCommand,
    signal: AbortSignal,
    caller: CodeProjectPullRequestCaller,
    actor?: EventActor,
  ): Promise<CodeProjectPullRequestStackMergeOutcome>;
}

/**
 * Appends one pull-request action as its own single-event aggregate. The local
 * user is the actor: only the person's own window reaches these actions.
 */
export function journalPullRequestAction(
  journal: Pick<Journal, "append">,
  record: CodeProjectPullRequestActionRecorded,
  options: {
    readonly uuid: () => string;
    readonly clock: () => string;
    /**
     * Who asked, as the route resolved it from the authenticated principal: a
     * paired device's act is journaled as that device. Absent means the
     * person at this host.
     */
    readonly actor?: EventActor;
  },
): void {
  journal.append({
    aggregate: { aggregateType: "code-project-pull-request-action", aggregateId: options.uuid() },
    expectedVersion: 0,
    events: [
      {
        eventId: options.uuid(),
        eventName: CODE_PROJECT_PULL_REQUEST_ACTION_RECORDED,
        eventVersion: 1,
        correlationId: options.uuid(),
        actor: options.actor ?? { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        occurredAt: options.clock(),
        payload: record,
      },
    ],
  });
}

/**
 * The person's own pull-request actions on a Project's repository: labels, a
 * comment, a reply in one review thread, close, and reopen, and merging a
 * whole stack in one step. The person's click is the approval. The server
 * checks the Project-to-repository connection before every effect, and
 * journals every attempt that reaches it before the answer returns.
 */
export class CodeProjectPullRequestActionService {
  readonly #authority: CodeProjectPullRequestActionAuthority;
  readonly #forge: CodeProjectPullRequestActionForge;
  readonly #gitlab: CodeProjectPullRequestGitlabActions | undefined;
  readonly #merge: CodeProjectPullRequestMergeAction;
  readonly #record: (record: CodeProjectPullRequestActionRecorded, actor?: EventActor) => void;
  readonly #wait: (milliseconds: number, signal: AbortSignal) => Promise<void>;

  constructor(options: {
    readonly authority: CodeProjectPullRequestActionAuthority;
    readonly forge: CodeProjectPullRequestActionForge;
    /** Absent where GitLab is not wired: a GitLab action is then refused. */
    readonly gitlab?: CodeProjectPullRequestGitlabActions;
    readonly merge: CodeProjectPullRequestMergeAction;
    readonly record: (record: CodeProjectPullRequestActionRecorded, actor?: EventActor) => void;
    readonly wait?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  }) {
    this.#authority = options.authority;
    this.#forge = options.forge;
    this.#gitlab = options.gitlab;
    this.#merge = options.merge;
    this.#record = options.record;
    this.#wait = options.wait ?? waitFor;
  }

  async act(
    windowId: WindowId,
    command: CodeProjectPullRequestActionCommand,
    signal: AbortSignal,
    caller: CodeProjectPullRequestCaller,
    actor?: EventActor,
  ): Promise<CodeProjectPullRequestActionOutcome> {
    // A GitLab merge request leaves here before the GitHub record, which can
    // only name a GitHub owner and would file it under github.com.
    if (command.forge === "gitlab") {
      return this.#gitlab === undefined
        ? { status: "refused", reason: "not-authorized" }
        : this.#gitlab.act(windowId, command, signal, caller, actor);
    }
    const record = (result: CodeProjectPullRequestActionRecorded["result"]) => {
      const reviewLineCount =
        command.kind === "approve" ||
        command.kind === "request-changes" ||
        command.kind === "review-comment"
          ? command.comments?.length
          : undefined;
      const bodyBytes =
        command.kind === "comment" || command.kind === "reply"
          ? Buffer.byteLength(command.body)
          : (command.kind === "approve" ||
                command.kind === "request-changes" ||
                command.kind === "review-comment" ||
                command.kind === "edit") &&
              command.body !== undefined
            ? Buffer.byteLength(command.body)
            : undefined;
      const host = this.#authority.repositoryHost?.(command.projectId) ?? "github.com";
      this.#record(
        {
          projectId: command.projectId,
          // Absent for github.com, as every record was before.
          ...(host === "github.com" ? {} : { repositoryHost: host }),
          repositoryOwner: command.repositoryOwner,
          repositoryName: command.repositoryName,
          number: command.number,
          action: command.kind,
          ...(command.kind === "labels"
            ? { labels: { add: command.add, remove: command.remove } }
            : {}),
          ...(command.kind === "request-reviewers"
            ? { reviewers: { add: command.add, remove: command.remove } }
            : {}),
          ...(bodyBytes === undefined ? {} : { bodyBytes }),
          ...(command.kind === "edit" && command.title !== undefined
            ? { titleBytes: Buffer.byteLength(command.title) }
            : {}),
          ...(reviewLineCount === undefined || reviewLineCount === 0
            ? {}
            : { lineCommentCount: reviewLineCount }),
          ...(command.kind === "react" ? { reaction: command.content } : {}),
          result,
        },
        actor,
      );
    };
    // These are the person's own controls on a desktop window; a paired device
    // is refused before the Project is even looked at, and the refusal is kept.
    if (caller !== "local-window") {
      const refused = { status: "refused", reason: "not-authorized" } as const;
      record(refused);
      return refused;
    }
    const authorized = await this.#authority.authorizePullRequest(windowId, command);
    let outcome: CodeProjectPullRequestActionOutcome;
    if (authorized.status === "not-authorized") {
      outcome = { status: "refused", reason: "not-authorized" };
    } else if (authorized.status === "disconnected") {
      outcome = { status: "unavailable", reason: "disconnected" };
    } else {
      const target = authorized.canonicalTarget ?? command;
      try {
        outcome = await this.#send(
          {
            ...command,
            repositoryOwner: target.repositoryOwner,
            repositoryName: target.repositoryName,
          },
          authorized.host,
          signal,
        );
      } catch (error) {
        // The call reached the forge, so the attempt is recorded as failed
        // with the effect unknown; the error text is never journaled.
        record({ status: "refused", reason: "failed" });
        throw error;
      }
    }
    record(outcome);
    return outcome;
  }

  /**
   * What the person's controls name on one pull request. Read-only, so it is
   * not journaled; like the actions it belongs to the desktop window.
   */
  async readContext(
    windowId: WindowId,
    query: CodeProjectPullRequestActionContextQuery,
    signal: AbortSignal,
    caller: CodeProjectPullRequestCaller,
  ): Promise<CodeProjectPullRequestActionContext> {
    if (query.forge === "gitlab") {
      return this.#gitlab === undefined
        ? { status: "refused", reason: "not-authorized" }
        : this.#gitlab.readContext(windowId, query, signal, caller);
    }
    if (caller !== "local-window") return { status: "refused", reason: "not-authorized" };
    const authorized = await this.#authority.authorizePullRequest(windowId, query);
    if (authorized.status === "not-authorized") {
      return { status: "refused", reason: "not-authorized" };
    }
    if (authorized.status === "disconnected") {
      return { status: "unavailable", reason: "disconnected" };
    }
    const target = authorized.canonicalTarget ?? query;
    return this.#forge.readContext(
      {
        projectId: target.projectId,
        host: authorized.host,
        owner: target.repositoryOwner,
        name: target.repositoryName,
        number: query.number,
      },
      signal,
    );
  }

  /**
   * The person's merge of one pull request. A GitLab merge request leaves
   * here for GitLab's own path before GitHub's merge, whose record can only
   * name a GitHub owner and would file it under github.com.
   */
  async merge(
    windowId: WindowId,
    command: CodeProjectPullRequestMergeCommand,
    signal: AbortSignal,
    caller: CodeProjectPullRequestCaller,
    actor?: EventActor,
  ): Promise<CodeProjectPullRequestMergeOutcome> {
    if (command.forge !== "gitlab") return this.#merge(windowId, command, signal, caller, actor);
    const gitlab = this.#gitlab;
    if (gitlab?.merge === undefined) return { status: "refused", reason: "not-authorized" };
    const outcome = await gitlab.merge(windowId, command, signal, caller, actor);
    // The head GitLab has now, and whether Octant rebased to get it, stay on
    // the server: the person reads the new head on the next refresh.
    return outcome.status === "refused" ? { status: "refused", reason: outcome.reason } : outcome;
  }

  async mergeStack(
    windowId: WindowId,
    command: CodeProjectPullRequestStackMergeCommand,
    signal: AbortSignal,
    caller: CodeProjectPullRequestCaller,
    actor?: EventActor,
  ): Promise<CodeProjectPullRequestStackMergeOutcome> {
    if (command.forge === "gitlab") {
      return this.#gitlab?.mergeStack === undefined
        ? { status: "refused", reason: "not-authorized" }
        : this.#gitlab.mergeStack(windowId, command, signal, caller, actor);
    }
    const target = (number: number): CodeProjectPullRequestDetailQuery => ({
      projectId: command.projectId,
      repositoryOwner: command.repositoryOwner,
      repositoryName: command.repositoryName,
      number,
    });
    const first = command.items[0];
    if (first === undefined) return { status: "refused", reason: "empty" };
    // Every pull request must belong to the connected repository before any
    // is read, let alone merged.
    let host = "github.com";
    for (const item of command.items) {
      const authorized = await this.#authority.authorizePullRequest(windowId, target(item.number));
      if (authorized.status !== "authorized")
        return { status: "refused", reason: "not-authorized" };
      host = authorized.host;
    }
    const summaries: Array<{
      readonly number: number;
      readonly headBranch: string;
      readonly baseBranch: string;
    }> = [];
    for (const item of command.items) {
      const summary = await this.#forge.summary(
        {
          host,
          projectId: command.projectId,
          owner: command.repositoryOwner,
          name: command.repositoryName,
          number: item.number,
        },
        signal,
      );
      if (summary.status !== "read" || summary.state !== "open") {
        return { status: "refused", reason: "unreadable" };
      }
      // Read before the first merge, so a layer that moved above does not
      // leave the ones below it landed.
      if (summary.headSha !== item.headSha) return { status: "refused", reason: "stale" };
      summaries.push({
        number: item.number,
        headBranch: summary.headBranch,
        baseBranch: summary.baseBranch,
      });
    }
    const decision = decideStackMerge(summaries);
    if (decision.decision === "refuse") return { status: "refused", reason: decision.reason };
    // Merging a parent into the branch below it would strand its child there
    // when the forge keeps the merged branch, so each child is pointed at the
    // branch the whole stack lands on before it merges.
    const destination = summaries[0]?.baseBranch ?? "";
    if (command.baseBranch !== undefined && command.baseBranch !== destination) {
      return { status: "refused", reason: "base-changed" };
    }
    const merged: number[] = [];
    let waits = STACK_MERGEABILITY_WAITS;
    const waitForMergeability = async (): Promise<boolean> => {
      if (waits === 0) return false;
      waits -= 1;
      return this.#waited(signal);
    };
    for (const [index, item] of command.items.entries()) {
      const identity = {
        host,
        projectId: command.projectId,
        owner: command.repositoryOwner,
        name: command.repositoryName,
        number: item.number,
      };
      if (index > 0) {
        const retargeted = await this.#forge.retarget(
          { ...identity, baseBranch: destination },
          signal,
        );
        if (retargeted.status !== "done") {
          return {
            status: "stopped",
            merged,
            stoppedAt: item.number,
            outcome: { status: "unavailable", reason: "unavailable" },
          };
        }
        await this.#mergeabilityKnown(identity, destination, waitForMergeability, signal);
      }
      const stopped = {
        status: "stopped" as const,
        stoppedAt: item.number,
        ...(index === 0 ? {} : { retargetedTo: destination }),
      };
      const outcome = await this.#merge(
        windowId,
        {
          projectId: command.projectId,
          repositoryOwner: command.repositoryOwner,
          repositoryName: command.repositoryName,
          number: item.number,
          method: command.method,
          headSha: item.headSha,
          confirmed: true,
          ...(command.baseBranch === undefined ? {} : { baseBranch: destination }),
        },
        signal,
        caller,
        actor,
      );
      if (outcome.status === "merged") {
        // GitHub also takes a merge it only queues. Pointing the next layer at
        // a branch its parent has not reached would merge the parent's work
        // through the child.
        if (!(await this.#landed(identity, signal))) {
          return { ...stopped, merged, outcome: { status: "not-landed" } };
        }
        merged.push(item.number);
        continue;
      }
      // A merge train holds it: it has not landed, so the next layer waits.
      if (outcome.status === "queued") {
        return { ...stopped, merged, outcome: { status: "not-landed" } };
      }
      // The owner unlock is checked once for the whole stack, on its route,
      // before this runs; a single merge here never asks for it.
      if (outcome.status === "owner-unlock-required") {
        return { ...stopped, merged, outcome: { status: "refused", reason: "not-authorized" } };
      }
      return { ...stopped, merged, outcome };
    }
    return { status: "merged", merged };
  }

  async #waited(signal: AbortSignal): Promise<boolean> {
    if (!signal.aborted) await this.#wait(STACK_READ_INTERVAL_MS, signal);
    return !signal.aborted;
  }

  /** Whether the forge shows the pull request merged, read a few times before saying no. */
  async #landed(identity: ForgePullRequestIdentityRequest, signal: AbortSignal): Promise<boolean> {
    for (let read = 0; read < STACK_LANDED_READS; read += 1) {
      if (read > 0 && !(await this.#waited(signal))) return false;
      const summary = await this.#forge.summary(identity, signal);
      if (summary.status === "read" && summary.state === "merged") return true;
    }
    return false;
  }

  /**
   * Waits, within a bound, until GitHub has worked out whether a layer merges
   * into its new base. It says "unknown" at first, which the merge refuses, so
   * without this a stack stopped at its second layer. The merge reads it again
   * and decides; this only gives GitHub the time.
   */
  async #mergeabilityKnown(
    identity: ForgePullRequestIdentityRequest,
    baseBranch: string,
    wait: () => Promise<boolean>,
    signal: AbortSignal,
  ): Promise<void> {
    for (let read = 0; read < STACK_MERGEABILITY_READS; read += 1) {
      if (read > 0 && !(await wait())) return;
      const summary = await this.#forge.summary(identity, signal);
      if (
        summary.status === "read" &&
        summary.baseBranch === baseBranch &&
        summary.mergeability !== "unknown"
      ) {
        return;
      }
    }
  }

  /**
   * A review is for the head the person read. The host reads the pull request
   * first and refuses a review for a head that moved or a pull request that is
   * no longer open, then reads it again after the post, because the forge accepts a
   * review for an older commit instead of refusing it.
   */
  async #review(
    identity: ForgePullRequestIdentityRequest,
    command: Extract<
      CodeProjectPullRequestActionCommand,
      { readonly kind: "approve" | "request-changes" | "review-comment" }
    >,
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    const summary = await this.#forge.summary(identity, signal);
    if (summary.status !== "read") return { status: "unavailable", reason: "unavailable" };
    if (summary.state === "merged") return { status: "refused", reason: "merged" };
    if (summary.state !== "open") return { status: "refused", reason: "not-open" };
    if (summary.headSha !== command.headSha) return { status: "refused", reason: "stale" };
    const posted = await this.#forge.review(
      {
        ...identity,
        event:
          command.kind === "approve"
            ? "approve"
            : command.kind === "request-changes"
              ? "request-changes"
              : "comment",
        headSha: command.headSha,
        ...(command.body === undefined ? {} : { body: command.body }),
        ...(command.comments === undefined || command.comments.length === 0
          ? {}
          : { comments: command.comments }),
      },
      signal,
    );
    if (posted.status !== "done") return posted;
    // GitHub files a review under the commit it names and does not refuse a
    // head that has since moved, so the host looks again. A review that landed
    // on an older commit is answered `stale` rather than `done`: the person
    // must not read it as approval of code they never saw.
    const after = await this.#forge.summary(identity, signal);
    return after.status === "read" && after.headSha !== command.headSha
      ? { status: "refused", reason: "stale" }
      : posted;
  }

  /**
   * Edits title and/or description after checking optimistic concurrency
   * tokens (`expectedBodySha256`, `expectedUpdatedAt`) against the live pull
   * request so concurrent edits on GitHub are never silently overwritten.
   */
  async #edit(
    identity: ForgePullRequestIdentityRequest,
    command: Extract<CodeProjectPullRequestActionCommand, { readonly kind: "edit" }>,
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    if (command.expectedBodySha256 !== undefined || command.expectedUpdatedAt !== undefined) {
      const summary = await this.#forge.summary(identity, signal);
      if (summary.status !== "read") return { status: "unavailable", reason: "unavailable" };
      if (command.expectedBodySha256 !== undefined) {
        if (summary.bodySha256 === undefined) {
          return { status: "unavailable", reason: "unavailable" };
        }
        if (summary.bodySha256 !== command.expectedBodySha256) {
          return { status: "refused", reason: "stale" };
        }
      }
      if (command.expectedUpdatedAt !== undefined) {
        if (summary.updatedAt === undefined) {
          return { status: "unavailable", reason: "unavailable" };
        }
        if (summary.updatedAt !== command.expectedUpdatedAt) {
          return { status: "refused", reason: "stale" };
        }
      }
    }
    return this.#forge.edit(
      {
        ...identity,
        ...(command.title === undefined ? {} : { title: command.title }),
        ...(command.body === undefined ? {} : { body: command.body }),
      },
      signal,
    );
  }

  #send(
    command: CodeProjectPullRequestActionCommand,
    host: string,
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult> {
    const identity = {
      host,
      projectId: command.projectId,
      owner: command.repositoryOwner,
      name: command.repositoryName,
      number: command.number,
    };
    switch (command.kind) {
      case "labels":
        return this.#forge.editLabels(
          { ...identity, add: command.add, remove: command.remove },
          signal,
        );
      case "comment":
        return this.#forge.comment({ ...identity, body: command.body }, signal);
      case "reply":
        return this.#forge.replyToReviewThread(
          { ...identity, threadNodeId: command.reviewThreadId, body: command.body },
          signal,
        );
      case "approve":
      case "request-changes":
      case "review-comment":
        return this.#review(identity, command, signal);
      case "request-reviewers":
        return this.#forge.requestReviewers(
          { ...identity, add: command.add, remove: command.remove },
          signal,
        );
      case "edit":
        return this.#edit(identity, command, signal);
      case "react":
        return this.#forge.react(
          {
            ...identity,
            subjectId: command.subjectId,
            content: command.content,
            ...(command.remove === undefined ? {} : { remove: command.remove }),
          },
          signal,
        );
      case "close":
        return this.#forge.setState({ ...identity, state: "closed" }, signal);
      case "reopen":
        return this.#forge.setState({ ...identity, state: "open" }, signal);
    }
  }
}

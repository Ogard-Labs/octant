/**
 * GitLab merge request writes, through the Project's own authority.
 *
 * Every GitLab write, the person's and an agent's, comes here, and this is
 * the only holder of the router's plugin write surface. GitHub's shared
 * actions, its authorization and its `@1` record never see a GitLab merge
 * request. The checks:
 *
 * - The caller: the person at a desktop window or on their Full paired
 *   device, or an agent thread whose posture the host reads again:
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
 *
 * Merges add their own checks, as GitHub's merge path holds them:
 *
 * - Agents may merge: an agent's merge that claims the Project's choice or a
 *   routine's is held to that choice again here, read on the host, so a
 *   choice switched off stops the next merge even through a caller that did
 *   not come through the tool.
 * - The head and base: a merge is for the head the caller saw, on the base it
 *   confirmed, and every merge sends that head so GitLab refuses one that
 *   moved. When GitLab must rebase the branch first, the rebased head is
 *   answered as stale and nothing merges until a caller sees it.
 * - Required checks: a device's or agent's immediate merge and every stack
 *   layer wait for the required checks at the head that lands. GitLab itself
 *   waits for checks on auto-merge.
 * - A merge train holds a merge that GitLab accepted: it answers queued, and a
 *   stack stops there, since nothing above may land on a base its layer has
 *   not reached.
 *
 * Every merge attempt is journaled as merge `@2`, refusals included, saying
 * who allowed it and, when Octant rebased the branch, the head that produced.
 * Merge when ready is journaled on GitLab's own aggregate.
 */
import {
  CODE_PROJECT_GITLAB_MERGE_WHEN_READY_AGGREGATE,
  CODE_PROJECT_PULL_REQUEST_ACTION_RECORDED_V2,
  CODE_PROJECT_PULL_REQUEST_MERGE_RECORDED_V2,
  CODE_PROJECT_PULL_REQUEST_MERGE_WHEN_READY_RECORDED_V2,
  MAX_CODE_PROJECT_PULL_REQUEST_STACK_MERGE,
  decodeCodeProjectPullRequestMergeWhenReadyRecordedV2,
  decodeUtcTimestamp,
  type CodeMergeStandingSource,
  type CodeProjectPullRequestActionCommand,
  type CodeProjectPullRequestActionContext,
  type CodeProjectPullRequestActionContextQuery,
  type CodeProjectPullRequestActionOutcome,
  type CodeProjectPullRequestActionRecordedV2,
  type CodeProjectPullRequestDetailObserved,
  type CodeProjectPullRequestDirectMergeMethod,
  type CodeProjectPullRequestForgeTarget,
  type CodeProjectPullRequestMergeAllowedBy,
  type CodeProjectPullRequestMergeCommand,
  type CodeProjectPullRequestMergeMethod,
  type CodeProjectPullRequestMergeOutcome,
  type CodeProjectPullRequestMergeRecordedV2,
  type CodeProjectPullRequestMergeRefusal,
  type CodeProjectPullRequestMergeWhenReadyCommand,
  type CodeProjectPullRequestMergeWhenReadyRecordedV2,
  type CodeProjectPullRequestMergeWhenReadyState,
  type CodeProjectPullRequestReviewLineComment,
  type CodeProjectPullRequestStackMergeCommand,
  type CodeProjectPullRequestStackMergeOutcome,
  type CodeProjectPullRequestSwitchOutcome,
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
import {
  decidePullRequestComment,
  decideRemotePullRequestMerge,
  decideStackMerge,
} from "@octant/domain/code-pull-request-action-policy";
import { asciiLowerCase } from "@octant/domain/forge-remote-identity";
import { hasGitlabQuickActionLine } from "@octant/domain/gitlab-quick-actions";
import type {
  ForgeAutoMergeAnswer,
  ForgeCreateAnswer,
  ForgeMergeAnswer,
  ForgeRouterWrites,
  ForgeWriteTarget,
} from "../forges/forgeRouter";
import type { ObserveGitlabMerge } from "../wakeups/threadPullRequestMerge";
import type { Journal } from "../persistence/journal";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type { CodeProjectPullRequestCaller } from "./codeProjectPullRequestActionService";
import type { ForgeObservation } from "@octant/plugin-host/ports/forge";
import { gitlabCheckSnoozeOnly, gitlabSwitchObservation } from "./gitlabSwitchObservation";
import type {
  ForgePullRequestSwitchObservation,
  ForgePullRequestSwitchReads,
  ForgePullRequestActionResult,
} from "./forgePullRequestPorts";
import type { GitlabProjectRepository, GitlabRefreshedProject } from "./gitlabProjectMergeRequests";

/** What the host reads about an agent thread before it writes to GitLab. */
export interface GitlabAgentStanding {
  readonly projectId: ProjectId;
  /**
   * The thread's own branch, where an agent that names no number finds its
   * merge request. Absent, such a write is refused.
   */
  readonly headBranch?: string;
  /**
   * The thread's Project lives on a server, whose checkout this host's
   * GitLab login does not act for: its writes are refused.
   */
  readonly onServer?: boolean;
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

/** A create's merge request, with the Project's resolved path it lives in. */
export type GitlabAgentCreated = Extract<
  ForgeCreateAnswer,
  { readonly status: "created" | "existing" }
> &
  GitlabProjectRepository;

/** An agent write that did not happen, or whose result is not known. */
export type GitlabAgentRefusal =
  | Exclude<ForgePullRequestActionResult, { readonly status: "done" }>
  | { readonly status: "unobserved" }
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
        | "head-required"
        /** No number was named, and the thread's branch has no single open merge request. */
        | "number-required"
        /** A Project on a server cannot write to GitLab yet. */
        | "server-project";
    };

export type GitlabAgentOutcome =
  | Extract<ForgePullRequestActionResult, { readonly status: "done" }>
  | GitlabAgentCreated
  | GitlabAgentRefusal;

/** The open merge request of an agent thread's own branch. */
export type GitlabAgentLocated =
  | {
      readonly status: "found";
      readonly host: string;
      readonly forgeId?: string;
      readonly number: number;
      readonly url: string;
      readonly baseBranch?: string;
      readonly headBranch: string;
      /** The Project's resolved GitLab path. */
      readonly path: string;
    }
  | Extract<GitlabAgentRefusal, { readonly status: "refused" | "unavailable" }>;

/**
 * Why an agent may merge: the tool asked the person for this one act, or a
 * stored choice stands in for the ask (the Project's Agents may merge, or a
 * routine that allows merging). The host reads a stored choice again.
 */
export type GitlabMergeClaim = "asked" | { readonly standing: CodeMergeStandingSource };

/** One agent merge on its thread's Project's GitLab project. */
export type GitlabAgentMerge =
  | {
      /** Merge now, or join the merge train where the project has one. */
      readonly kind: "merge" | "auto-merge";
      /** Absent: the open merge request of the thread's own branch. */
      readonly number?: number;
      readonly method: CodeProjectPullRequestMergeMethod;
      readonly headSha: string;
      readonly claim: GitlabMergeClaim;
    }
  | {
      /** A stack from its bottom layer, each named with the head the agent read. */
      readonly kind: "stack";
      readonly method: CodeProjectPullRequestMergeMethod;
      readonly items: ReadonlyArray<{ readonly number: number; readonly headSha: string }>;
      readonly claim: GitlabMergeClaim;
    }
  | {
      /**
       * The stack this merge request tops, from its bottom layer: the agent
       * names the top and the head it read there, and the host finds the
       * layers below, as GitHub's stack merge for an agent does.
       */
      readonly kind: "stack-up-to";
      /** Absent: the open merge request of the thread's own branch. */
      readonly number?: number;
      readonly method: CodeProjectPullRequestMergeMethod;
      readonly headSha: string;
      readonly claim: GitlabMergeClaim;
    };

/** An agent merge the host refused before reading GitLab. */
export type GitlabAgentMergeRefusal = {
  readonly status: "refused";
  readonly reason:
    | "plan"
    | "server-project"
    | "not-authorized"
    | "number-required"
    /** The stored choice the merge claimed no longer allows it. */
    | "merge-not-allowed";
};

/**
 * A merge that did not happen. `stale` names the head GitLab has now, and
 * `rebased` says Octant rebased the branch to get it: nobody has reviewed
 * that head yet, so a caller merges again with it.
 */
export type GitlabMergeRefused =
  | {
      readonly status: "refused";
      readonly reason: "stale";
      readonly currentHeadSha?: string;
      readonly rebased?: true;
    }
  | {
      readonly status: "refused";
      readonly reason: Exclude<CodeProjectPullRequestMergeRefusal, "stale">;
    }
  | Extract<CodeProjectPullRequestMergeOutcome, { readonly status: "unavailable" }>;

export type GitlabAgentMergeOutcome =
  | Extract<CodeProjectPullRequestMergeOutcome, { readonly status: "merged" | "queued" }>
  /** GitLab's auto-merge is on; `queued` when a merge train holds it already. */
  | { readonly status: "auto-merge-enabled"; readonly number: number; readonly queued: boolean }
  | CodeProjectPullRequestStackMergeOutcome
  | GitlabMergeRefused
  | GitlabAgentMergeRefusal;

/** Reads a layer gets to land, or to have its mergeability worked out, as GitHub's stack. */
const STACK_LANDED_READS = 4;
const STACK_MERGEABILITY_READS = 10;
const STACK_READ_INTERVAL_MS = 1_500;
const STACK_MERGEABILITY_WAITS = 40;

/** GitHub's order, used where Merge when ready names no method. */
/** What the person's merge controls read beside a GitLab merge request's detail. */
export type CodeProjectPullRequestDetailMergeOptions = NonNullable<
  CodeProjectPullRequestDetailObserved["mergeOptions"]
>;

const MERGE_METHOD_PREFERENCE: ReadonlyArray<CodeProjectPullRequestMergeMethod> = [
  "squash",
  "merge",
  "rebase",
];

/**
 * How many merge requests one board read checks for a Merge when ready that
 * GitLab dropped. GitLab has no background cadence here, so the check rides
 * on reads that already happen and stays small.
 */
export const MAX_GITLAB_MERGE_WHEN_READY_CHECKS = 10;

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

/**
 * The refusal in an agent write's answer, or undefined when it did what was
 * asked: `done`, or a create's merge request.
 */
export function gitlabRefusalOf(outcome: GitlabAgentOutcome): GitlabAgentRefusal | undefined {
  if (outcome.status === "done" || "number" in outcome) return undefined;
  return outcome;
}

/** A discussion id goes into a request path: letters and digits only. */
const DISCUSSION_ID = /^[0-9A-Za-z]{1,64}$/;

const GITLAB = decodeForgeKind("gitlab");
const NOT_AUTHORIZED = { status: "refused", reason: "not-authorized" } as const;
const UNAVAILABLE = { status: "unavailable", reason: "unavailable" } as const;

// The route gives a Full pairing the person's authority ("local-window")
// and keeps the device as actor. A device actor alone grants no authority.
function isHostPerson(
  caller: CodeProjectPullRequestCaller,
  actor: EventActor | undefined,
): boolean {
  return (
    caller === "local-window" &&
    (actor === undefined || actor.kind === "local-user" || actor.kind === "remote-device")
  );
}

function personMergeJournal(
  projectId: ProjectId,
  caller: CodeProjectPullRequestCaller,
  actor: EventActor | undefined,
): MergeJournal {
  return {
    projectId,
    allowedBy: "person",
    ...(caller === "remote-device" || actor?.kind === "remote-device"
      ? { caller: "remote-device" }
      : {}),
    ...(actor === undefined ? {} : { actor }),
  };
}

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

/** Appends one GitLab merge attempt as its own single-event aggregate, as GitHub's `@1`. */
export function journalGitlabMerge(
  journal: Pick<Journal, "append">,
  record: CodeProjectPullRequestMergeRecordedV2,
  options: {
    readonly uuid: () => string;
    readonly clock: () => string;
    readonly actor?: EventActor;
  },
): void {
  journal.append({
    aggregate: { aggregateType: "code-project-pull-request-merge", aggregateId: options.uuid() },
    expectedVersion: 0,
    events: [
      {
        eventId: options.uuid(),
        eventName: CODE_PROJECT_PULL_REQUEST_MERGE_RECORDED_V2,
        eventVersion: 1,
        correlationId: options.uuid(),
        actor: options.actor ?? { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        occurredAt: options.clock(),
        payload: record,
      },
    ],
  });
}

/** One GitLab Merge when ready change, with when it happened. */
export interface GitlabMergeWhenReadyEntry {
  readonly record: CodeProjectPullRequestMergeWhenReadyRecordedV2;
  readonly occurredAt: string;
}

/**
 * Appends one GitLab Merge when ready change on GitLab's own aggregate, so
 * the GitHub switch fold never reads its path as an owner and name.
 */
export function journalGitlabMergeWhenReady(
  journal: Pick<Journal, "append">,
  entry: GitlabMergeWhenReadyEntry,
  options: { readonly uuid: () => string; readonly actor?: EventActor },
): void {
  journal.append({
    aggregate: {
      aggregateType: CODE_PROJECT_GITLAB_MERGE_WHEN_READY_AGGREGATE,
      aggregateId: options.uuid(),
    },
    expectedVersion: 0,
    events: [
      {
        eventId: options.uuid(),
        eventName: CODE_PROJECT_PULL_REQUEST_MERGE_WHEN_READY_RECORDED_V2,
        eventVersion: 1,
        correlationId: options.uuid(),
        actor: options.actor ?? { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        occurredAt: entry.occurredAt,
        payload: entry.record,
      },
    ],
  });
}

/** Every GitLab Merge when ready change in the journal, oldest first. */
export function replayGitlabMergeWhenReady(
  journal: Pick<Journal, "replayAggregateType">,
): ReadonlyArray<GitlabMergeWhenReadyEntry> {
  const entries: GitlabMergeWhenReadyEntry[] = [];
  for (let afterSequence = 0; ;) {
    const page = journal.replayAggregateType({
      aggregateType: CODE_PROJECT_GITLAB_MERGE_WHEN_READY_AGGREGATE,
      afterSequence,
      limit: 1_000,
    });
    for (const envelope of page) {
      afterSequence = envelope.globalSequence;
      if (envelope.eventName !== CODE_PROJECT_PULL_REQUEST_MERGE_WHEN_READY_RECORDED_V2) continue;
      try {
        entries.push({
          record: decodeCodeProjectPullRequestMergeWhenReadyRecordedV2(envelope.payload),
          occurredAt: envelope.occurredAt,
        });
      } catch {
        // A record this host cannot read changes no switch.
      }
    }
    if (page.length < 1_000) return entries;
  }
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
  readonly #agentStanding: (
    threadId: CodeThreadId,
    windowId: WindowId,
  ) => Promise<GitlabAgentStanding | undefined>;
  readonly #recordMerge:
    | ((record: CodeProjectPullRequestMergeRecordedV2, actor?: EventActor) => void)
    | undefined;
  readonly #recordMergeWhenReady:
    | ((entry: GitlabMergeWhenReadyEntry, actor?: EventActor) => void)
    | undefined;
  readonly #standingMergeAllowance:
    | ((threadId: CodeThreadId) => ReadonlyArray<CodeMergeStandingSource>)
    | undefined;
  readonly #clock: () => string;
  readonly #wait: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  /** The latest Merge when ready change per merge request, by {@link mergeWhenReadyKey}. */
  readonly #mergeWhenReady = new Map<string, GitlabMergeWhenReadyEntry>();
  /** Merge requests whose Merge when ready the person is turning off right now. */
  readonly #cancelling = new Set<string>();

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
    /**
     * The thread as the window its turn runs for holds it. Absent where no
     * agent writes to GitLab: every agent write is then refused.
     */
    readonly agentStanding?: (
      threadId: CodeThreadId,
      windowId: WindowId,
    ) => Promise<GitlabAgentStanding | undefined>;
    /** Journals one merge attempt as merge `@2`. */
    readonly recordMerge?: (
      record: CodeProjectPullRequestMergeRecordedV2,
      actor?: EventActor,
    ) => void;
    /** Journals one Merge when ready change on GitLab's own aggregate. */
    readonly recordMergeWhenReady?: (entry: GitlabMergeWhenReadyEntry, actor?: EventActor) => void;
    /** The Merge when ready changes already journaled, oldest first. */
    readonly mergeWhenReady?: ReadonlyArray<GitlabMergeWhenReadyEntry>;
    /**
     * The stored choices that let the thread's agent merge without asking,
     * read again at every merge, as the operation path reads them. Absent,
     * every standing merge claim is refused.
     */
    readonly standingMergeAllowance?: (
      threadId: CodeThreadId,
    ) => ReadonlyArray<CodeMergeStandingSource>;
    readonly clock?: () => string;
    readonly wait?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  }) {
    this.#writes = options.writes;
    this.#repository = options.repository;
    this.#record = options.record;
    this.#agentStanding = options.agentStanding ?? (async () => undefined);
    this.#recordMerge = options.recordMerge;
    this.#recordMergeWhenReady = options.recordMergeWhenReady;
    this.#standingMergeAllowance = options.standingMergeAllowance;
    this.#clock = options.clock ?? (() => new Date().toISOString());
    this.#wait = options.wait ?? waitFor;
    for (const entry of options.mergeWhenReady ?? []) {
      this.#mergeWhenReady.set(mergeWhenReadyKey(entry.record.target), entry);
    }
  }

  /** One of the person's own actions on a GitLab merge request, journaled. */
  async act(
    windowId: WindowId,
    command: CodeProjectPullRequestActionCommand,
    signal: AbortSignal,
    caller: CodeProjectPullRequestCaller,
    actor?: EventActor,
  ): Promise<CodeProjectPullRequestActionOutcome> {
    const authorized =
      isHostPerson(caller, actor) &&
      (actor?.kind !== "remote-device" ||
        ["comment", "reply", "approve", "request-changes", "close", "reopen"].includes(
          command.kind,
        ));
    const repository = await this.#repository(
      windowId,
      command.projectId,
      authorized ? "fresh" : "remembered",
      signal,
    );
    // With no resolved GitLab project there is no repository to name, so
    // nothing is recorded.
    if (repository === undefined) return NOT_AUTHORIZED;
    const record = (result: CodeProjectPullRequestActionOutcome) => {
      const built = recordOf(command, repository, result);
      if (built !== undefined) this.#record(built, actor);
    };
    if (!authorized || !namesRepository(command, repository)) {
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
   * The open merge request of the agent thread's own branch, for a write that
   * names no number. Plan refuses it like the write it is for.
   */
  async agentLocate(
    windowId: WindowId,
    threadId: CodeThreadId,
    signal: AbortSignal,
  ): Promise<GitlabAgentLocated> {
    const standing = await this.#agentStanding(threadId, windowId);
    if (standing === undefined) return NOT_AUTHORIZED;
    if (standing.posture === "plan") return { status: "refused", reason: "plan" };
    if (standing.onServer === true) return { status: "refused", reason: "server-project" };
    const headBranch = standing.headBranch;
    if (headBranch === undefined) return { status: "refused", reason: "number-required" };
    const repository = await this.#repository(windowId, standing.projectId, "fresh", signal);
    if (repository === undefined) return NOT_AUTHORIZED;
    const located = await this.#writes.locateByHead(
      { host: String(repository.host), path: String(repository.path), headBranch },
      signal,
    );
    if (located.status === "unavailable") return UNAVAILABLE;
    if (located.status !== "found") return { status: "refused", reason: "number-required" };
    return {
      status: "found",
      number: located.number,
      host: String(repository.host),
      ...(located.forgeId && { forgeId: located.forgeId }),
      url: located.url,
      ...(located.baseBranch === undefined ? {} : { baseBranch: located.baseBranch }),
      headBranch,
      path: String(repository.path),
    };
  }

  /**
   * One agent write. The thread's posture is read again on the host, so Plan
   * refuses even a caller that did not come through the tool. `windowId` is
   * the window the thread's turn runs for, which the host names, never the
   * agent.
   */
  async agentWrite(
    windowId: WindowId,
    threadId: CodeThreadId,
    write: GitlabAgentWrite,
    signal: AbortSignal,
  ): Promise<GitlabAgentOutcome> {
    const standing = await this.#agentStanding(threadId, windowId);
    if (standing === undefined) return NOT_AUTHORIZED;
    if (standing.posture === "plan") return { status: "refused", reason: "plan" };
    if (standing.onServer === true) return { status: "refused", reason: "server-project" };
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
    const repository = await this.#repository(windowId, standing.projectId, "fresh", signal);
    if (repository === undefined) return NOT_AUTHORIZED;
    if (write.kind === "create") {
      const created = await this.#writes.create(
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
      return "number" in created
        ? { ...created, host: repository.host, path: repository.path }
        : created;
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

  /**
   * A paired device must confirm the head. A local window can also ask the
   * host to check the required checks by sending that confirmation. Both
   * paths journal refusals against the Project's host.
   */
  async merge(
    windowId: WindowId,
    command: CodeProjectPullRequestMergeCommand,
    signal: AbortSignal,
    caller: CodeProjectPullRequestCaller,
    actor?: EventActor,
  ): Promise<
    | GitlabMergeRefused
    | Extract<CodeProjectPullRequestMergeOutcome, { readonly status: "merged" | "queued" }>
  > {
    const authorized = isHostPerson(caller, actor);
    const paired = actor?.kind === "remote-device";
    const confirmed = !paired || command.confirmed === true;
    const repository = await this.#repository(
      windowId,
      command.projectId,
      authorized && confirmed ? "fresh" : "remembered",
      signal,
    );
    if (repository === undefined) return NOT_AUTHORIZED;
    const journal = personMergeJournal(command.projectId, caller, actor);
    const permitted = authorized && namesRepository(command, repository);
    if (!permitted || !confirmed) {
      const refused = permitted
        ? ({ status: "refused", reason: "not-confirmed" } as const)
        : NOT_AUTHORIZED;
      this.#journalMerge(
        journal,
        repository,
        command.number,
        command.method,
        command.headSha,
        refused,
      );
      return refused;
    }
    return this.#mergeOne(
      repository,
      {
        number: command.number,
        method: command.method,
        headSha: command.headSha,
        ...(command.baseBranch === undefined ? {} : { baseBranch: command.baseBranch }),
        checks: paired ? "remote-device" : command.confirmed === true ? "local-window" : undefined,
      },
      journal,
      signal,
    );
  }

  /**
   * The person's confirmed stack merge, from the bottom layer.
   * Each layer is journaled as its own merge.
   */
  async mergeStack(
    windowId: WindowId,
    command: CodeProjectPullRequestStackMergeCommand,
    signal: AbortSignal,
    caller: CodeProjectPullRequestCaller,
    actor?: EventActor,
  ): Promise<CodeProjectPullRequestStackMergeOutcome> {
    if (!isHostPerson(caller, actor)) return NOT_AUTHORIZED;
    const repository = await this.#repository(windowId, command.projectId, "fresh", signal);
    if (repository === undefined || !namesRepository(command, repository)) return NOT_AUTHORIZED;
    return this.#mergeStack(
      repository,
      {
        method: command.method,
        items: command.items,
        ...(command.baseBranch === undefined ? {} : { baseBranch: command.baseBranch }),
      },
      personMergeJournal(command.projectId, caller, actor),
      actor?.kind === "remote-device" ? "remote-device" : "local-window",
      signal,
    );
  }

  get ci(): Pick<ForgeRouterWrites, "readCiLogs" | "planCiRerun" | "rerunCi"> {
    return this.#writes;
  }

  readonly #retryAt = new Map<string, number>();
  readonly #reading = new Map<string, Promise<ForgeObservation>>();

  /** Share only matching reads. A snooze alone cannot supply a watch's activity. */
  async #activity(
    target: ForgeWriteTarget,
    signal: AbortSignal,
    checksOnly?: true,
  ): Promise<ForgeObservation> {
    const unavailable = { status: "unavailable", reason: "failed" } as const;
    if (!this.#writes.observeActivity || signal.aborted) return unavailable;
    if ((this.#retryAt.get(target.host) ?? 0) > Date.parse(this.#clock()))
      return { status: "unavailable", reason: "rate-limited" };
    const key = JSON.stringify([
      target.host,
      asciiLowerCase(target.path),
      target.number,
      checksOnly,
    ]);
    const pending = this.#reading.get(key);
    const source =
      pending ?? this.#writes.observeActivity(target, signal, checksOnly).catch(() => unavailable);
    const stopped = Promise.withResolvers<ForgeObservation>();
    const current = Promise.race([source, stopped.promise]).then((result) =>
      signal.aborted ||
      (result.status === "observed" && result.changeRequest.number !== target.number)
        ? unavailable
        : result,
    );
    // Only the caller that started the router read owns its lifetime. Retire
    // it synchronously on abort, even if the router never answers. A joiner
    // can stop waiting without affecting that read or a replacement.
    if (!pending) this.#reading.set(key, current);
    const retire = () => {
      if (this.#reading.get(key) === current) this.#reading.delete(key);
    };
    const abort = () => {
      retire();
      stopped.resolve(unavailable);
    };
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    try {
      const result = await current;
      if (signal.aborted) return unavailable;
      if (!pending && result.status === "unavailable" && result.reason === "rate-limited") {
        this.#retryAt.set(
          target.host,
          Date.parse(this.#clock()) + Math.max(60, result.retryAfterSeconds ?? 120) * 1000,
        );
      }
      return result;
    } finally {
      signal.removeEventListener("abort", abort);
      retire();
    }
  }

  /** A prompt names a Project assignment, so it does not require a switch link. */
  readonly observeMergeWait: ObserveGitlabMerge = async ({
    windowId,
    threadId,
    projectId,
    number,
    expected,
    signal,
  }) => {
    const refused = {
      status: "refused",
      reason: "This thread can no longer wait for that GitLab merge request.",
    } as const;
    const unavailable = {
      status: "unavailable",
      reason: "The GitLab merge request could not be checked.",
    } as const;
    const current = async () => {
      const standing = await this.#agentStanding(threadId, windowId);
      return standing?.projectId === projectId && !standing.onServer && standing.posture !== "plan";
    };
    if (!(await current())) return refused;
    const repository = await this.#repository(windowId, projectId, "fresh", signal);
    if (!repository || signal.aborted) return unavailable;
    const { host, path } = repository;
    if (
      expected &&
      (expected.host !== host || asciiLowerCase(expected.path) !== asciiLowerCase(path))
    )
      return refused;
    const read = await this.#activity(targetOf(repository, number), signal);
    if (read.status !== "observed")
      return {
        ...unavailable,
        ...(read.retryAfterSeconds !== undefined && { retryAfterSeconds: read.retryAfterSeconds }),
      };
    const { forgeId, baseBranch, state } = read.changeRequest;
    if (!forgeId || !/^[1-9][0-9]*$/u.test(forgeId) || !baseBranch || signal.aborted)
      return unavailable;
    if (expected?.mergeRequestId !== undefined && expected.mergeRequestId !== forgeId)
      return refused;
    const latest = await this.#repository(windowId, projectId, "fresh", signal);
    if (!latest || signal.aborted) return unavailable;
    if (
      latest.host !== host ||
      asciiLowerCase(latest.path) !== asciiLowerCase(path) ||
      !(await current())
    )
      return refused;
    const identity = { host, path, number, mergeRequestId: forgeId, baseBranch };
    if (state !== "merged") return { ...identity, status: state };
    const mergeCommit = read.activity?.mergeCommit;
    return mergeCommit ? { ...identity, status: "merged", mergeCommit } : unavailable;
  };

  async observeSwitch(
    target: ForgeWriteTarget,
    signal: AbortSignal,
    reads: ForgePullRequestSwitchReads,
  ): Promise<ForgePullRequestSwitchObservation> {
    const checksOnly = gitlabCheckSnoozeOnly(reads) ? true : undefined;
    return gitlabSwitchObservation(await this.#activity(target, signal, checksOnly), reads);
  }

  currentMergeWhenReady(target: CodeProjectPullRequestForgeTarget) {
    return mergeWhenReadyState(
      this.#mergeWhenReady.get(
        mergeWhenReadyKey({
          projectId: target.projectId,
          repositoryPath: `${target.repositoryOwner}/${target.repositoryName}`,
          number: target.number,
        }),
      ),
    );
  }

  pendingMerges() {
    return Array.from(this.#mergeWhenReady.values()).filter(
      (entry) => entry.record.change.kind === "enabled",
    );
  }

  /** Capture the enabled record before the pass so re-enabling cannot spend an old read. */
  async pollMergeWhenReady(
    entry: GitlabMergeWhenReadyEntry,
    windowId: WindowId,
    signal: AbortSignal,
    shared?: { readonly host: string; readonly observation: ForgePullRequestSwitchObservation },
  ) {
    const { projectId, repositoryPath, number } = entry.record.target;
    const key = mergeWhenReadyKey(entry.record.target);
    if (
      this.#mergeWhenReady.get(key) !== entry ||
      entry.record.change.kind !== "enabled" ||
      this.#cancelling.has(key)
    )
      return;
    const repository = await this.#repository(windowId, projectId, "fresh", signal);
    if (
      !repository ||
      asciiLowerCase(repository.path) !== asciiLowerCase(repositoryPath) ||
      this.#mergeWhenReady.get(key) !== entry ||
      signal.aborted
    )
      return;
    if (!shared) {
      if ((this.#retryAt.get(repository.host) ?? 0) > Date.parse(this.#clock())) return;
      return this.#reconcileMergeWhenReady(repository, projectId, number, signal);
    }
    const { observation } = shared;
    if (shared.host !== repository.host || observation.status !== "observed") return;
    this.#finishMergeWhenReady(repository, entry, observation.state, observation.autoMergeEnabled);
  }

  trainCancellation(target: CodeProjectPullRequestForgeTarget): string | undefined {
    const key = mergeWhenReadyKey({
      projectId: target.projectId,
      repositoryPath: `${target.repositoryOwner}/${target.repositoryName}`,
      number: target.number,
    });
    const entry = this.#mergeWhenReady.get(key);
    if (this.#cancelling.has(key)) return this.#clock();
    return entry?.record.change.kind === "disabled" ? entry.occurredAt : undefined;
  }

  /**
   * The person's Merge when ready on a GitLab merge request: GitLab's own
   * auto-merge, which joins the merge train where the project has one.
   * Turning it on names the head the person saw and a method the project
   * allows; turning it off is GitLab's cancel, which the merge request's
   * author may do without merge rights.
   */
  async setMergeWhenReady(
    windowId: WindowId,
    command: CodeProjectPullRequestMergeWhenReadyCommand,
    caller: CodeProjectPullRequestCaller,
    signal: AbortSignal,
    actor?: EventActor,
  ): Promise<CodeProjectPullRequestSwitchOutcome> {
    if (!isHostPerson(caller, actor)) return NOT_AUTHORIZED;
    if (
      actor?.kind === "remote-device" &&
      command.kind === "enable" &&
      command.confirmed !== true
    ) {
      return NOT_AUTHORIZED;
    }
    const target = command.target;
    const repository = await this.#repository(windowId, target.projectId, "fresh", signal);
    if (repository === undefined || !namesRepository(target, repository)) return NOT_AUTHORIZED;
    const writeTarget = targetOf(repository, target.number);
    const key = mergeWhenReadyKey({
      projectId: target.projectId,
      repositoryPath: repository.path,
      number: target.number,
    });
    if (command.kind === "disable") {
      this.#cancelling.add(key);
      try {
        const turnedOff = await this.#writes.setAutoMerge(
          { ...writeTarget, enabled: false },
          signal,
        );
        if (turnedOff.status !== "disabled") return switchFailure(turnedOff);
        this.#changeMergeWhenReady(repository, target, { kind: "disabled" }, actor);
      } finally {
        this.#cancelling.delete(key);
      }
      return { status: "applied", view: this.#switchesView(repository, target) };
    }
    const options = await this.#writes.mergeOptions(writeTarget, signal);
    if (options.status !== "read") return { status: "unavailable", reason: "unavailable" };
    if (options.state !== "open") return { status: "refused", reason: "not-open" };
    if (options.headSha !== command.headSha) return { status: "refused", reason: "stale" };
    const method =
      command.method ??
      MERGE_METHOD_PREFERENCE.find((candidate) => options.methods.includes(candidate));
    if (method === undefined || !options.methods.includes(method)) {
      return { status: "refused", reason: "method-not-allowed" };
    }
    const turnedOn = await this.#writes.setAutoMerge(
      { ...writeTarget, enabled: true, method, headSha: command.headSha },
      signal,
    );
    if (turnedOn.status === "merged") {
      this.#autoMerged(
        repository,
        target.number,
        method,
        command.headSha,
        personMergeJournal(target.projectId, caller, actor),
      );
    } else if (turnedOn.status === "enabled" || turnedOn.status === "queued") {
      this.#changeMergeWhenReady(
        repository,
        target,
        {
          kind: "enabled",
          method,
          headSha: command.headSha,
          allowedBy: "person",
          ...(actor?.kind === "remote-device" ? { caller: "remote-device" } : {}),
        },
        actor,
      );
    } else {
      return switchFailure(turnedOn);
    }
    return { status: "applied", view: this.#switchesView(repository, target) };
  }

  /**
   * A merge request's Merge when ready as Octant last recorded it, checked
   * against GitLab when Octant believes it on: GitLab drops auto-merge on its
   * own (a failed pipeline, a new push), and with no background cadence the
   * drop is found on the next read. Read-only for the person; the changes it
   * finds are journaled as the host's.
   */
  async mergeWhenReady(
    windowId: WindowId,
    target: CodeProjectPullRequestForgeTarget,
    signal: AbortSignal,
  ): Promise<CodeProjectPullRequestSwitchOutcome> {
    const repository = await this.#repository(windowId, target.projectId, "remembered", signal);
    if (repository === undefined || !namesRepository(target, repository)) return NOT_AUTHORIZED;
    await this.#reconcileMergeWhenReady(repository, target.projectId, target.number, signal);
    return { status: "applied", view: this.#switchesView(repository, target) };
  }

  /**
   * How the person may merge one GitLab merge request, read beside its
   * detail: the methods its project allows, whether GitLab lets this viewer
   * merge it, whether its auto-merge is on, and whether the project merges
   * through a train. Undefined when the methods cannot be read, so the window
   * offers no merge rather than a method GitLab would refuse. GitLab also lets
   * the merge request's author turn auto-merge off without merge rights; this
   * read does not name the author, so that is said only for a viewer who may
   * merge, and GitLab's own refusal answers anyone else who tries.
   */
  async detailMergeOptions(
    windowId: WindowId,
    target: CodeProjectPullRequestForgeTarget,
    headSha: string,
    signal: AbortSignal,
  ): Promise<CodeProjectPullRequestDetailMergeOptions | undefined> {
    const repository = await this.#repository(windowId, target.projectId, "remembered", signal);
    if (repository === undefined || !namesRepository(target, repository)) return undefined;
    const writeTarget = targetOf(repository, target.number);
    const [options, viewer, observed] = await Promise.all([
      this.#writes.mergeOptions(writeTarget, signal),
      this.#writes.viewerPermissions(writeTarget, signal),
      this.#writes.observe(writeTarget, signal),
    ]);
    const [first, ...rest] = options.status === "read" ? options.methods : [];
    // The detail and controls use separate reads. A push between them must
    // never offer a rebase of the new head alongside the previously read diff.
    if (
      options.status !== "read" ||
      first === undefined ||
      !headSha ||
      options.headSha !== headSha ||
      (observed.status === "observed" &&
        observed.headSha !== undefined &&
        observed.headSha !== headSha)
    )
      return undefined;
    return {
      methods: [first, ...rest],
      ...(options.rebaseNeeded && !options.train && options.state === "open"
        ? { rebaseNeeded: true }
        : {}),
      ...(viewer.status === "read"
        ? {
            viewerMayMerge: viewer.merge,
            ...(viewer.merge ? { viewerMayCancelAutoMerge: true } : {}),
          }
        : {}),
      ...(observed.status === "observed" ? { autoMerge: observed.autoMerge } : {}),
      train: options.train,
    };
  }

  /**
   * Checks the merge requests of one board read whose Merge when ready Octant
   * believes on, at most {@link MAX_GITLAB_MERGE_WHEN_READY_CHECKS} of them.
   */
  async reconcileMergeWhenReady(
    projects: ReadonlyArray<GitlabRefreshedProject>,
    signal: AbortSignal,
  ): Promise<void> {
    // The board only lists open requests. A merge or closure between reads
    // removes precisely the row whose switch needs a final observation.
    const repositories = new Map(
      projects.map(({ projectId, repository }) => [String(projectId), repository]),
    );
    const checks: Array<{
      readonly key: string;
      readonly entry: GitlabMergeWhenReadyEntry;
      readonly repository: GitlabProjectRepository;
    }> = [];
    for (const [key, entry] of this.#mergeWhenReady) {
      if (entry.record.change.kind !== "enabled") continue;
      const { projectId, repositoryPath } = entry.record.target;
      const repository = repositories.get(String(projectId));
      if (
        repository === undefined ||
        asciiLowerCase(repository.path) !== asciiLowerCase(repositoryPath)
      )
        continue;
      checks.push({ key, entry, repository });
      if (checks.length === MAX_GITLAB_MERGE_WHEN_READY_CHECKS) break;
    }
    for (const { key, entry, repository } of checks) {
      if (signal.aborted) return;
      if (this.#mergeWhenReady.get(key) !== entry) continue;
      // Put checked requests last so ten waiting pipelines cannot starve the rest.
      this.#mergeWhenReady.delete(key);
      this.#mergeWhenReady.set(key, entry);
      const { projectId, number } = entry.record.target;
      await this.#reconcileMergeWhenReady(repository, projectId, number, signal);
    }
  }

  /**
   * One agent merge, auto-merge or stack merge. The thread's posture and the
   * stored choice the merge claims are read again on the host before any
   * request, so Plan and a choice switched off refuse even a caller that did
   * not come through the tool. `windowId` is the window the thread's turn
   * runs for, which the host names, never the agent.
   */
  async agentMerge(
    windowId: WindowId,
    threadId: CodeThreadId,
    merge: GitlabAgentMerge,
    signal: AbortSignal,
    actor?: EventActor,
  ): Promise<GitlabAgentMergeOutcome> {
    const standing = await this.#agentStanding(threadId, windowId);
    if (standing === undefined) return NOT_AUTHORIZED;
    if (standing.posture === "plan") return { status: "refused", reason: "plan" };
    if (standing.onServer === true) return { status: "refused", reason: "server-project" };
    const claim = merge.claim;
    if (
      claim !== "asked" &&
      this.#standingMergeAllowance?.(threadId).includes(claim.standing) !== true
    ) {
      return { status: "refused", reason: "merge-not-allowed" };
    }
    const allowedBy: CodeProjectPullRequestMergeAllowedBy =
      claim === "asked"
        ? "approved"
        : claim.standing === "project"
          ? "agents-may-merge"
          : "routine";
    const journal: MergeJournal = {
      projectId: standing.projectId,
      caller: "agent",
      allowedBy,
      ...(actor === undefined ? {} : { actor }),
    };
    const checksCaller = claim === "asked" ? "agent-on-request" : "agent-on-standing-permission";
    if (merge.kind === "stack") {
      const repository = await this.#repository(windowId, standing.projectId, "fresh", signal);
      if (repository === undefined) return NOT_AUTHORIZED;
      return this.#mergeStack(
        repository,
        { method: merge.method, items: merge.items },
        journal,
        checksCaller,
        signal,
      );
    }
    let number = merge.number;
    if (number === undefined) {
      const located = await this.agentLocate(windowId, threadId, signal);
      if (located.status !== "found") {
        return located.status === "unavailable"
          ? { status: "unavailable", reason: "unavailable" }
          : located.reason === "number-required"
            ? { status: "refused", reason: "number-required" }
            : NOT_AUTHORIZED;
      }
      number = located.number;
    }
    const repository = await this.#repository(windowId, standing.projectId, "fresh", signal);
    if (repository === undefined) return NOT_AUTHORIZED;
    if (merge.kind === "stack-up-to") {
      const items = await this.#stackUpTo(repository, number, merge.headSha, signal);
      if (typeof items === "string") return { status: "refused", reason: items };
      return this.#mergeStack(
        repository,
        { method: merge.method, items },
        journal,
        checksCaller,
        signal,
      );
    }
    if (merge.kind === "merge") {
      return this.#mergeOne(
        repository,
        { number, method: merge.method, headSha: merge.headSha, checks: checksCaller },
        journal,
        signal,
      );
    }
    return this.#agentAutoMerge(repository, number, merge, journal, signal);
  }

  /**
   * The layers of the stack `top` closes, bottom first. Each layer below is
   * the one open merge request whose branch the layer above merges into,
   * named with the head GitLab shows for it now; the top keeps the head the
   * agent read. A branch with more than one open merge request, or a layer
   * that cannot be read, leaves the stack unread rather than guessed.
   */
  async #stackUpTo(
    repository: GitlabProjectRepository,
    top: number,
    headSha: string,
    signal: AbortSignal,
  ): Promise<
    | ReadonlyArray<{ readonly number: number; readonly headSha: string }>
    | "unreadable"
    | "too-long"
    | "not-a-chain"
  > {
    const read = await this.#writes.summary(targetOf(repository, top), signal);
    if (read.status !== "read") return "unreadable";
    const layers = [{ number: top, headSha }];
    let baseBranch = read.baseBranch;
    // At the limit, still check that the next branch is the destination.
    // Otherwise a truncated stack would land on another layer's head.
    while (true) {
      const below = await this.#writes.locateByHead(
        { host: String(repository.host), path: String(repository.path), headBranch: baseBranch },
        signal,
      );
      if (below.status === "none") return layers.reverse();
      if (below.status !== "found") return "unreadable";
      if (layers.some((layer) => layer.number === below.number)) return "not-a-chain";
      if (layers.length === MAX_CODE_PROJECT_PULL_REQUEST_STACK_MERGE) return "too-long";
      const summary = await this.#writes.summary(targetOf(repository, below.number), signal);
      if (summary.status !== "read") return "unreadable";
      layers.push({ number: below.number, headSha: summary.headSha });
      baseBranch = summary.baseBranch;
    }
  }

  /**
   * An agent turns GitLab's auto-merge on. It is not held to the required
   * checks, as on GitHub: GitLab's auto-merge waits for the pipeline at the
   * head it names, and the head is the one the agent read.
   */
  async #agentAutoMerge(
    repository: GitlabProjectRepository,
    number: number,
    merge: Exclude<GitlabAgentMerge, { readonly kind: "stack" | "stack-up-to" }>,
    journal: MergeJournal,
    signal: AbortSignal,
  ): Promise<GitlabAgentMergeOutcome> {
    const target = targetOf(repository, number);
    const options = await this.#writes.mergeOptions(target, signal);
    if (options.status !== "read") return UNAVAILABLE;
    if (options.state !== "open") return { status: "refused", reason: "not-open" };
    if (options.headSha !== merge.headSha) {
      return { status: "refused", reason: "stale", currentHeadSha: options.headSha };
    }
    if (!options.methods.includes(merge.method)) {
      return { status: "refused", reason: "not-mergeable" };
    }
    const turnedOn = await this.#writes.setAutoMerge(
      { ...target, enabled: true, method: merge.method, headSha: merge.headSha },
      signal,
    );
    if (turnedOn.status === "merged") {
      this.#autoMerged(repository, number, merge.method, merge.headSha, journal);
      return {
        status: "merged",
        number,
        method: merge.method,
        mergedAt: decodeUtcTimestamp(this.#clock()),
      };
    }
    if (turnedOn.status === "enabled" || turnedOn.status === "queued") {
      this.#changeMergeWhenReady(
        repository,
        { projectId: journal.projectId, number },
        {
          kind: "enabled",
          method: merge.method,
          headSha: merge.headSha,
          allowedBy: journal.allowedBy,
        },
        journal.actor,
      );
      return { status: "auto-merge-enabled", number, queued: turnedOn.status === "queued" };
    }
    return refusalFromAutoMerge(turnedOn);
  }

  // An immediate merge never had an enabled switch record to name its
  // method, head and permission. Keep that evidence with the landed merge.
  #autoMerged(
    repository: GitlabProjectRepository,
    number: number,
    method: CodeProjectPullRequestMergeMethod,
    headSha: string,
    journal: MergeJournal,
  ): void {
    this.#journalMerge(journal, repository, number, method, headSha, { status: "merged" });
    this.#changeMergeWhenReady(
      repository,
      { projectId: journal.projectId, number },
      { kind: "merged" },
      journal.actor,
    );
  }

  /**
   * One merge, journaled: the merge request must be open on the head the
   * caller saw and, when it confirmed one, the base; the method must be one
   * the project allows; a caller held to the required checks needs them
   * passing at that head. Only then is the merge sent, pinned to that head.
   */
  async #mergeOne(
    repository: GitlabProjectRepository,
    request: MergeRequest,
    journal: MergeJournal,
    signal: AbortSignal,
  ): Promise<
    | GitlabMergeRefused
    | Extract<CodeProjectPullRequestMergeOutcome, { readonly status: "merged" | "queued" }>
  > {
    const record = (result: MergeStep, rebasedHeadSha?: string) =>
      this.#journalMerge(
        journal,
        repository,
        request.number,
        request.method,
        request.headSha,
        result,
        rebasedHeadSha,
      );
    let step: MergeStep;
    let rebasedHeadSha: string | undefined;
    try {
      step = await this.#tryMerge(repository, request, signal);
      if (step.status === "refused" && step.reason === "stale" && step.rebased === true) {
        rebasedHeadSha = step.currentHeadSha;
      }
    } catch (error) {
      // The call may have reached GitLab, so the attempt is recorded as
      // failed with the effect unknown; the error text is never journaled.
      record({ status: "failed", reason: signal.aborted ? "aborted" : "error" });
      throw error;
    }
    record(step, rebasedHeadSha);
    if (step.status === "merged") {
      return {
        status: "merged",
        number: request.number,
        method: request.method,
        mergedAt: decodeUtcTimestamp(this.#clock()),
      };
    }
    if (step.status === "queued") return { status: "queued", number: request.number };
    if (step.status === "failed") return UNAVAILABLE;
    return step;
  }

  async #tryMerge(
    repository: GitlabProjectRepository,
    request: MergeRequest,
    signal: AbortSignal,
  ): Promise<MergeStep> {
    const method = request.method;
    // GitLab has no fast-forward merge apart from its project setting.
    if (method === "fast-forward") return { status: "refused", reason: "not-mergeable" };
    const target = targetOf(repository, request.number);
    const options = await this.#writes.mergeOptions(target, signal);
    if (options.status !== "read") return UNAVAILABLE;
    if (options.state !== "open") return { status: "refused", reason: "not-open" };
    // GitLab checks the head it is sent; the base the caller confirmed it
    // checks nowhere, so the host does, as GitHub's merge does.
    if (
      options.headSha !== request.headSha ||
      (request.baseBranch !== undefined && options.baseBranch !== request.baseBranch)
    ) {
      return { status: "refused", reason: "stale", currentHeadSha: options.headSha };
    }
    if (!options.methods.includes(method)) return { status: "refused", reason: "not-mergeable" };
    if (request.checks !== undefined) {
      const decision = decideRemotePullRequestMerge({
        caller: request.checks,
        confirmed: true,
        requiredChecks: await this.#writes.requiredChecks(
          { ...target, headSha: request.headSha },
          signal,
        ),
      });
      if (decision.decision === "refuse") {
        return {
          status: "refused",
          reason: decision.reason === "not-authorized" ? "not-confirmed" : decision.reason,
        };
      }
    }
    return mergeStepFrom(
      await this.#writes.merge({ ...target, method, headSha: request.headSha }, signal),
    );
  }

  /**
   * GitLab's twin of the GitHub stack merge, so GitHub's stays as it is. It
   * authorizes and reads every layer first, refuses a stack that is not one
   * chain, then merges from the bottom, pointing each layer above at the
   * branch the stack lands on before its merge. A layer a merge train holds
   * stops the stack as not landed, and a layer Octant rebased stops it as
   * stale: nothing above either is merged or retargeted.
   */
  async #mergeStack(
    repository: GitlabProjectRepository,
    command: {
      readonly method: CodeProjectPullRequestMergeMethod;
      readonly items: ReadonlyArray<{ readonly number: number; readonly headSha: string }>;
      readonly baseBranch?: string;
    },
    journal: MergeJournal,
    checks: Exclude<MergeRequest["checks"], undefined>,
    signal: AbortSignal,
  ): Promise<CodeProjectPullRequestStackMergeOutcome> {
    if (command.items.length === 0) return { status: "refused", reason: "empty" };
    const summaries: Array<{
      readonly number: number;
      readonly headBranch: string;
      readonly baseBranch: string;
      readonly crossRepository: boolean;
    }> = [];
    for (const item of command.items) {
      const summary = await this.#writes.summary(targetOf(repository, item.number), signal);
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
        crossRepository: summary.crossRepository === true,
      });
    }
    const decision = decideStackMerge(summaries);
    if (decision.decision === "refuse") return { status: "refused", reason: decision.reason };
    const destination = summaries[0]?.baseBranch ?? "";
    // A target branch always lives in the base repository. A fork can only
    // be the top layer, and its head can share the destination's name.
    if (
      summaries.some((layer, index) =>
        layer.crossRepository ? index !== summaries.length - 1 : layer.headBranch === destination,
      )
    ) {
      return { status: "refused", reason: "not-a-chain" };
    }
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
      const target = targetOf(repository, item.number);
      if (index > 0) {
        const retargeted = await this.#writes.retarget(
          { ...target, baseBranch: destination },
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
        await this.#mergeabilityKnown(target, destination, waitForMergeability, signal);
      }
      const stopped = {
        status: "stopped" as const,
        merged,
        stoppedAt: item.number,
        ...(index === 0 ? {} : { retargetedTo: destination }),
      };
      const outcome = await this.#mergeOne(
        repository,
        {
          number: item.number,
          method: command.method,
          headSha: item.headSha,
          baseBranch: destination,
          checks,
        },
        journal,
        signal,
      );
      if (outcome.status === "merged") {
        if (!(await this.#landed(target, signal))) {
          return { ...stopped, outcome: { status: "not-landed" } };
        }
        merged.push(item.number);
        continue;
      }
      // A merge train holds it: it has not landed, so nothing above may be
      // pointed at a base its work has not reached.
      if (outcome.status === "queued") return { ...stopped, outcome: { status: "not-landed" } };
      return {
        ...stopped,
        outcome:
          outcome.status === "refused"
            ? { status: "refused", reason: outcome.reason }
            : { status: "unavailable", reason: outcome.reason },
      };
    }
    return { status: "merged", merged };
  }

  async #waited(signal: AbortSignal): Promise<boolean> {
    if (!signal.aborted) await this.#wait(STACK_READ_INTERVAL_MS, signal);
    return !signal.aborted;
  }

  /** Whether GitLab shows the merge request merged, read a few times before saying no. */
  async #landed(target: ForgeWriteTarget, signal: AbortSignal): Promise<boolean> {
    for (let read = 0; read < STACK_LANDED_READS; read += 1) {
      if (read > 0 && !(await this.#waited(signal))) return false;
      const summary = await this.#writes.summary(target, signal);
      if (summary.status === "read" && summary.state === "merged") return true;
    }
    return false;
  }

  /** Gives GitLab time to work out whether a retargeted layer merges into its new base. */
  async #mergeabilityKnown(
    target: ForgeWriteTarget,
    baseBranch: string,
    wait: () => Promise<boolean>,
    signal: AbortSignal,
  ): Promise<void> {
    for (let read = 0; read < STACK_MERGEABILITY_READS; read += 1) {
      if (read > 0 && !(await wait())) return;
      const summary = await this.#writes.summary(target, signal);
      if (
        summary.status === "read" &&
        summary.baseBranch === baseBranch &&
        summary.mergeability !== "unknown"
      ) {
        return;
      }
    }
  }

  #journalMerge(
    journal: MergeJournal,
    repository: GitlabProjectRepository,
    number: number,
    method: CodeProjectPullRequestDirectMergeMethod,
    headSha: string,
    result: MergeStep,
    rebasedHeadSha?: string,
  ): void {
    this.#recordMerge?.(
      {
        projectId: journal.projectId,
        repository: { forge: GITLAB, host: repository.host, path: repository.path },
        number,
        method,
        headSha,
        ...(journal.caller === undefined ? {} : { caller: journal.caller }),
        allowedBy: journal.allowedBy,
        ...(rebasedHeadSha === undefined ? {} : { rebasedHeadSha }),
        result:
          result.status === "refused"
            ? { status: "refused", reason: result.reason }
            : result.status === "merged"
              ? { status: "merged" }
              : result.status === "queued"
                ? { status: "queued" }
                : result,
      },
      journal.actor,
    );
  }

  #changeMergeWhenReady(
    repository: GitlabProjectRepository,
    target: { readonly projectId: ProjectId; readonly number: number },
    change: CodeProjectPullRequestMergeWhenReadyRecordedV2["change"],
    actor?: EventActor,
  ): void {
    const entry: GitlabMergeWhenReadyEntry = {
      record: {
        target: {
          projectId: target.projectId,
          repositoryPath: repository.path,
          number: target.number,
        },
        change,
      },
      occurredAt: this.#clock(),
    };
    this.#recordMergeWhenReady?.(entry, actor);
    this.#mergeWhenReady.set(mergeWhenReadyKey(entry.record.target), entry);
  }

  /**
   * Reads a merge request whose Merge when ready Octant believes on, and
   * records what GitLab did with it: merged, or turned off on its own. A
   * cancel the person is sending right now is theirs, not GitLab's.
   */
  async #reconcileMergeWhenReady(
    repository: GitlabProjectRepository,
    projectId: ProjectId,
    number: number,
    signal: AbortSignal,
  ): Promise<void> {
    const key = mergeWhenReadyKey({ projectId, repositoryPath: repository.path, number });
    const entry = this.#mergeWhenReady.get(key);
    if (entry?.record.change.kind !== "enabled") return;
    const observed = await this.#writes.observe(targetOf(repository, number), signal);
    if (observed.status === "unavailable" && observed.reason === "rate-limited")
      this.#retryAt.set(
        repository.host,
        Date.parse(this.#clock()) + Math.max(60, observed.retryAfterSeconds ?? 120) * 1000,
      );
    if (observed.status !== "observed" || signal.aborted) return;
    this.#finishMergeWhenReady(repository, entry, observed.state, observed.autoMerge);
  }

  #finishMergeWhenReady(
    repository: GitlabProjectRepository,
    entry: GitlabMergeWhenReadyEntry,
    state: "open" | "merged" | "closed",
    autoMerge: boolean,
  ) {
    const { projectId, number } = entry.record.target;
    const key = mergeWhenReadyKey(entry.record.target);
    if (this.#cancelling.has(key)) return;
    // The person may have turned it back on while the earlier read was pending.
    if (this.#mergeWhenReady.get(key) !== entry) return;
    const system: EventActor = { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID };
    if (state === "merged") {
      this.#changeMergeWhenReady(repository, { projectId, number }, { kind: "merged" }, system);
    } else if (!autoMerge) {
      this.#changeMergeWhenReady(
        repository,
        { projectId, number },
        { kind: "turned-off-by-forge" },
        system,
      );
    }
  }

  #switchesView(
    repository: GitlabProjectRepository,
    target:
      | CodeProjectPullRequestForgeTarget
      | { readonly projectId: ProjectId; readonly number: number },
  ): Extract<CodeProjectPullRequestSwitchOutcome, { readonly status: "applied" }>["view"] {
    const entry = this.#mergeWhenReady.get(
      mergeWhenReadyKey({
        projectId: target.projectId,
        repositoryPath: repository.path,
        number: target.number,
      }),
    );
    const owner = repository.path.slice(0, repository.path.lastIndexOf("/"));
    const name = repository.path.slice(repository.path.lastIndexOf("/") + 1);
    return {
      version: 1,
      target: {
        projectId: target.projectId,
        forge: "gitlab",
        repositoryOwner: owner,
        repositoryName: name,
        number: target.number,
      },
      mergeWhenReady: mergeWhenReadyState(entry),
      autoFix: { status: "off" },
      generatedAt: decodeUtcTimestamp(this.#clock()),
    };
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

/** Who a merge record names, and who allowed the merge. */
interface MergeJournal {
  readonly projectId: ProjectId;
  /** Absent for the person's local window, as in GitHub's record. */
  readonly caller?: "remote-device" | "agent";
  readonly allowedBy: CodeProjectPullRequestMergeAllowedBy;
  readonly actor?: EventActor;
}

/** One merge as the host checks it before sending it. */
interface MergeRequest {
  readonly number: number;
  readonly method: CodeProjectPullRequestDirectMergeMethod;
  readonly headSha: string;
  readonly baseBranch?: string;
  /** Who the required checks are decided for; absent, they are not read. */
  readonly checks:
    | CodeProjectPullRequestCaller
    | "agent-on-request"
    | "agent-on-standing-permission"
    | undefined;
}

/** What one merge attempt came to, as its record keeps it. */
type MergeStep =
  | { readonly status: "merged" }
  | { readonly status: "queued" }
  | {
      readonly status: "refused";
      readonly reason: "stale";
      readonly currentHeadSha?: string;
      readonly rebased?: true;
    }
  | {
      readonly status: "refused";
      readonly reason: Exclude<CodeProjectPullRequestMergeRefusal, "stale">;
    }
  | Extract<CodeProjectPullRequestMergeOutcome, { readonly status: "unavailable" }>
  | { readonly status: "failed"; readonly reason: "aborted" | "error" };

function mergeStepFrom(answer: ForgeMergeAnswer): MergeStep {
  switch (answer.status) {
    case "merged":
      return { status: "merged" };
    case "queued":
      return { status: "queued" };
    case "stale":
      return {
        status: "refused",
        reason: "stale",
        currentHeadSha: answer.currentHeadSha,
        ...(answer.rebased ? { rebased: true as const } : {}),
      };
    case "refused":
      return {
        status: "refused",
        // GitLab's refusal of this person is a failed merge to the caller.
        reason: answer.reason === "not-allowed" ? "failed" : answer.reason,
      };
    case "unavailable":
      return { status: "unavailable", reason: answer.reason };
  }
}

function refusalFromAutoMerge(answer: ForgeAutoMergeAnswer): GitlabMergeRefused {
  switch (answer.status) {
    case "stale":
      return { status: "refused", reason: "stale", currentHeadSha: answer.currentHeadSha };
    case "refused":
      return {
        status: "refused",
        reason: answer.reason === "not-allowed" ? "failed" : answer.reason,
      };
    case "unavailable":
      return { status: "unavailable", reason: answer.reason };
    default:
      return { status: "refused", reason: "failed" };
  }
}

/** A Merge when ready answer the switch did not take, as the switch outcome says it. */
function switchFailure(answer: ForgeAutoMergeAnswer): CodeProjectPullRequestSwitchOutcome {
  switch (answer.status) {
    case "stale":
      return { status: "refused", reason: "stale" };
    case "refused":
      return {
        status: "refused",
        reason: answer.reason === "not-open" ? "not-open" : "failed",
      };
    case "unavailable":
      return { status: "unavailable", reason: answer.reason };
    default:
      return { status: "refused", reason: "failed" };
  }
}

function mergeWhenReadyKey(target: {
  readonly projectId: ProjectId;
  readonly repositoryPath: string;
  readonly number: number;
}): string {
  return `${String(target.projectId)}\u0000${asciiLowerCase(target.repositoryPath)}\u0000${target.number}`;
}

function mergeWhenReadyState(
  entry: GitlabMergeWhenReadyEntry | undefined,
): CodeProjectPullRequestMergeWhenReadyState {
  if (entry === undefined) return { status: "off" };
  const at = decodeUtcTimestamp(entry.occurredAt);
  switch (entry.record.change.kind) {
    case "enabled":
      return { status: "on", method: entry.record.change.method, enabledAt: at, waitingOn: [] };
    case "disabled":
      return { status: "off" };
    case "merged":
      return { status: "merged", observedAt: at };
    case "turned-off-by-forge":
      return { status: "turned-off-by-forge", observedAt: at };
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

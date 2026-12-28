import {
  decodeCheckoutThreadOperationalMetadata,
  decodeCheckoutThreadOperationalMetadataView,
  type CodeCheckoutHead,
  type CodeCheckoutId,
  type CodeDeliveryTarget,
  type CodeMetadataFreshness,
  type CodeOperationEventFrame,
  type CodeOperationResult,
  type ThreadWithCheckout,
  type ThreadCheckState,
  type ThreadChangedFileState,
  type CheckoutThreadChildAgentSummary,
  type ThreadId,
  type ThreadLinkedPullRequest,
  type ThreadGitlabForgeReference,
  type CheckoutThreadMetadataRecovery,
  type CheckoutThreadMetadataRecoveryReason,
  type CheckoutThreadOperationalMetadata,
  type CheckoutThreadOperationalMetadataView,
  type ThreadPullRequestState,
  type ThreadReviewState,
  type ThreadWorktreeMetadata,
  type WorktreeReceiptId,
} from "@octant/contracts";
import { latestCheckoutTurnActivity } from "@octant/domain/checkout-thread-activity-policy";
import { splitRepositoryName, type PullRequestLinkReader } from "./pullRequestLinkService";

/**
 * A non-archived checkout thread plus whether its bound Project projection is
 * currently present. A temporarily missing Project projection does not drop the
 * card; it keeps the thread visible with an actionable recovery reason.
 */
export interface CheckoutThreadMetadataInput {
  readonly thread: ThreadWithCheckout;
  readonly projectProjectionPresent: boolean;
}

/**
 * The bounded operation-journal history for a single thread. `rebuild-required`
 * means the journal could not be replayed cleanly (a gap, an invalid frame, or
 * an interruption); the projection then keeps the thread visible with a
 * recovery reason and preserves the last-known runtime summary.
 */
export type CheckoutThreadOperationHistory =
  | { readonly status: "ok"; readonly frames: readonly CodeOperationEventFrame[] }
  | { readonly status: "rebuild-required" };

export interface CheckoutThreadOperationHistorySource {
  read(
    threadId: ThreadId,
  ): CheckoutThreadOperationHistory | Promise<CheckoutThreadOperationHistory>;
}

/**
 * A live observation of the thread's managed worktree. `unavailable` means the
 * worktree could not be observed this projection; its Git-derived metadata is
 * treated as stale (carried forward from the last projection when possible).
 */
export type CodeGitWorktreeObservation =
  | {
      readonly status: "observed";
      readonly path: string;
      readonly head: CodeCheckoutHead;
      readonly receiptId?: WorktreeReceiptId;
      readonly changedPathCount: number;
      readonly stagedCount: number;
      readonly committedAhead: number;
      readonly workingTreeClean: boolean;
      readonly insertions: number;
      readonly deletions: number;
    }
  | { readonly status: "unavailable" };

export interface CodeGitWorktreeSource {
  observe(input: {
    readonly threadId: ThreadId;
    readonly checkoutId: CodeCheckoutId;
    readonly deliveryTarget: CodeDeliveryTarget;
  }): CodeGitWorktreeObservation | Promise<CodeGitWorktreeObservation>;
}

/**
 * Pull request, checks and review evidence. Reconstructed observations
 * carry their freshness so that a cached result stays distinguishable.
 */
export type CodeGithubMetadataObservation =
  | {
      readonly status: "observed";
      readonly freshness?: CodeMetadataFreshness;
      readonly pullRequest: {
        readonly number: number;
        readonly url: string;
        readonly baseRepository: string;
        readonly baseBranch: string;
        readonly headBranch: string;
        readonly state: ThreadPullRequestState;
      } | null;
      readonly checks: ThreadCheckState["state"];
      readonly review: ThreadReviewState["state"];
    }
  | { readonly status: "unavailable" };

export interface CodeGithubMetadataSource {
  observe(input: {
    readonly threadId: ThreadId;
    readonly deliveryTarget: CodeDeliveryTarget;
  }): CodeGithubMetadataObservation | Promise<CodeGithubMetadataObservation>;
}

export interface CheckoutThreadMetadataServiceDependencies {
  readonly history: CheckoutThreadOperationHistorySource;
  /** Omit for journal-only reads such as the Board and paired lists. */
  readonly git?: CodeGitWorktreeSource;
  /**
   * Live GitHub observation. Omit it to reconstruct PR evidence from already
   * journaled results only — board queries never call GitHub.
   */
  readonly github?: CodeGithubMetadataSource;
  /**
   * Authoritative pull-request link identity reader. Supplies canonical
   * repository display fields and rename-aware repository matching so a
   * renamed repository preserves `matchesDeliveryBranch` and updated display
   * coordinates on board metadata.
   */
  readonly pullRequestLinks?: Pick<PullRequestLinkReader, "resolveLink" | "areSameRepository">;
}

type PreviousProjection =
  | CheckoutThreadOperationalMetadataView
  | readonly CheckoutThreadOperationalMetadata[]
  | undefined;

export function cachedDiffStatsFromHistory(history: CheckoutThreadOperationHistory):
  | {
      readonly changedFiles: number;
      readonly insertions: number;
      readonly deletions: number;
    }
  | undefined {
  const changed = cachedChangedFilesFromHistory(history);
  if (changed === undefined || changed.changedPathCount <= 0) return undefined;
  return {
    changedFiles: changed.changedPathCount,
    insertions: changed.insertions,
    deletions: changed.deletions,
  };
}

/**
 * Host-fact summary of a checkout thread for coordinator roster and notice lines.
 * Synchronous: reads only cached operation-history observations (never live Git/GitHub I/O).
 */
export class CheckoutThreadMetadataService {
  readonly #history: CheckoutThreadOperationHistorySource;
  readonly #git: CodeGitWorktreeSource | undefined;
  readonly #github: CodeGithubMetadataSource | undefined;
  readonly #pullRequestLinks:
    | Pick<PullRequestLinkReader, "resolveLink" | "areSameRepository">
    | undefined;

  constructor(dependencies: CheckoutThreadMetadataServiceDependencies) {
    this.#history = dependencies.history;
    this.#git = dependencies.git;
    this.#github = dependencies.github;
    this.#pullRequestLinks = dependencies.pullRequestLinks;
  }

  /**
   * Rebuild the operational-metadata view for the supplied non-archived Code
   * threads. The projection is derived entirely from the operation journal, the
   * Git observation, the GitHub observation, and the last projection (used only
   * to carry forward last-known values marked stale); it therefore rebuilds
   * cleanly after an interruption without losing state.
   */
  async project(
    threads: readonly CheckoutThreadMetadataInput[],
    previous?: PreviousProjection,
  ): Promise<CheckoutThreadOperationalMetadataView> {
    const previousByThread = indexPrevious(previous);
    const projected: CheckoutThreadOperationalMetadata[] = [];
    for (const entry of threads) {
      if (entry.thread.lifecycle === "archived") continue;
      projected.push(
        await this.#projectThread(entry, previousByThread.get(String(entry.thread.id))),
      );
    }
    return decodeCheckoutThreadOperationalMetadataView({ version: 1, threads: projected });
  }

  /**
   * Phone cards use persisted checkout and pull request evidence only.
   * Read the already batched history synchronously, without a promise chain
   * per card or a live Git or forge observation.
   */
  threadListFields(
    thread: ThreadWithCheckout,
    read: (id: ThreadId) => CheckoutThreadOperationHistory,
  ) {
    let history: CheckoutThreadOperationHistory;
    try {
      history = read(thread.id);
    } catch {
      history = { status: "rebuild-required" };
    }
    return this.#boardFields(
      thread,
      { status: "unavailable" },
      cachedGithubObservationFromHistory(history),
    );
  }

  /**
   * Closed-set host facts for a coordinator's roster and state notices,
   * derived synchronously from already-batched operation history without any
   * live Git or forge call. Carries no titles, paths, or agent-written text.
   */
  coordinatorEvidence(
    thread: ThreadWithCheckout,
    read: (id: ThreadId) => CheckoutThreadOperationHistory,
  ):
    | {
        readonly pullRequest?: {
          readonly number: number;
          readonly state: "open" | "merged" | "closed" | "draft";
          readonly checks?: "passing" | "pending" | "failing" | "unknown";
        };
        readonly changedFiles?: number;
        readonly insertions?: number;
        readonly deletions?: number;
        readonly committedChanges?: true;
      }
    | undefined {
    let history: CheckoutThreadOperationHistory;
    try {
      history = read(thread.id);
    } catch {
      return undefined;
    }
    const github = cachedGithubObservationFromHistory(history);
    const linked = buildLinkedPullRequest(
      github,
      thread.deliveryTarget,
      undefined,
      thread.projectId,
      this.#pullRequestLinks,
    );
    const checks = buildCheckState(github, undefined);
    const changed = cachedChangedFilesFromHistory(history);
    const hasCommitted = cachedCommittedChangesFromHistory(history);
    const pullRequest =
      linked.kind === "linked"
        ? {
            number: linked.number,
            state: linked.state,
            ...(checks.state === "unknown" ? {} : { checks: checks.state }),
          }
        : undefined;
    const hasChanged = changed !== undefined && changed.changedPathCount > 0;
    if (pullRequest === undefined && !hasChanged && !hasCommitted) return undefined;
    return {
      ...(pullRequest === undefined ? {} : { pullRequest }),
      ...(hasChanged
        ? {
            changedFiles: changed.changedPathCount,
            insertions: changed.insertions,
            deletions: changed.deletions,
          }
        : {}),
      ...(hasCommitted ? { committedChanges: true as const } : {}),
    };
  }

  async #observations(thread: ThreadWithCheckout, previous?: CheckoutThreadOperationalMetadata) {
    const history = await this.#readHistory(thread.id);
    const git = await this.#observeGit(thread);
    const github = await this.#observeGithub(thread, history);
    return { history, git, github, ...this.#boardFields(thread, git, github, previous) };
  }

  #boardFields(
    thread: ThreadWithCheckout,
    git: CodeGitWorktreeObservation,
    github: CodeGithubMetadataObservation,
    previous?: CheckoutThreadOperationalMetadata,
  ) {
    return {
      worktree: buildWorktree(git, thread.checkoutId),
      linkedPullRequest: buildLinkedPullRequest(
        github,
        thread.deliveryTarget,
        previous,
        thread.projectId,
        this.#pullRequestLinks,
      ),
      reviewState: buildReviewState(github, previous),
    };
  }

  async #projectThread(
    entry: CheckoutThreadMetadataInput,
    previous: CheckoutThreadOperationalMetadata | undefined,
  ): Promise<CheckoutThreadOperationalMetadata> {
    const { thread } = entry;
    const deliveryTarget = thread.deliveryTarget;

    const { history, git, github, worktree, linkedPullRequest, reviewState } =
      await this.#observations(thread, previous);
    const historyFresh = history.status === "ok";
    const changedFiles = buildChangedFiles(git, previous, history);

    const githubFreshness: CodeMetadataFreshness =
      github.status === "observed" ? (github.freshness ?? "fresh") : "stale";
    const checks = buildCheckState(github, previous);

    const childAgents = historyFresh
      ? summarizeChildAgents(history.frames)
      : (previous?.childAgents ?? emptyChildAgents());
    // The thread's turns only. Every frame used to count, so a window that
    // reopened a thread and read its checkout made the card read "now".
    const lastMeaningfulActivityAt = historyFresh
      ? (latestCheckoutTurnActivity(history.frames) ?? null)
      : (previous?.lastMeaningfulActivityAt ?? null);
    // Older clients can still read a person's historical mark. A turn ending,
    // a Git snapshot and a PR state are evidence, never a completion signal.
    const satisfaction = thread.markedDoneAt === undefined ? "pending" : "done";

    const recovery = buildRecovery({
      projectProjectionPresent: entry.projectProjectionPresent,
      historyFresh,
    });

    return decodeCheckoutThreadOperationalMetadata({
      threadId: thread.id,
      checkoutId: thread.checkoutId,
      outcomeKind: deliveryTarget.outcomeKind,
      worktree,
      changedFiles,
      linkedPullRequest,
      checks,
      reviewState,
      childAgents,
      lastMeaningfulActivityAt,
      githubFreshness,
      deliverySatisfaction: satisfaction,
      recovery,
      rebuiltFromJournal: previous === undefined,
    });
  }

  async #readHistory(threadId: ThreadId): Promise<CheckoutThreadOperationHistory> {
    try {
      return await this.#history.read(threadId);
    } catch {
      return { status: "rebuild-required" };
    }
  }

  async #observeGit(thread: ThreadWithCheckout): Promise<CodeGitWorktreeObservation> {
    if (this.#git === undefined) return { status: "unavailable" };
    try {
      return await this.#git.observe({
        threadId: thread.id,
        checkoutId: thread.checkoutId,
        deliveryTarget: thread.deliveryTarget,
      });
    } catch {
      return { status: "unavailable" };
    }
  }

  async #observeGithub(
    thread: ThreadWithCheckout,
    history: CheckoutThreadOperationHistory,
  ): Promise<CodeGithubMetadataObservation> {
    if (this.#github === undefined) {
      return cachedGithubObservationFromHistory(history);
    }
    try {
      return await this.#github.observe({
        threadId: thread.id,
        deliveryTarget: thread.deliveryTarget,
      });
    } catch {
      return { status: "unavailable" };
    }
  }
}

function indexPrevious(
  previous: PreviousProjection,
): Map<string, CheckoutThreadOperationalMetadata> {
  const entries =
    previous === undefined
      ? []
      : Array.isArray(previous)
        ? (previous as readonly CheckoutThreadOperationalMetadata[])
        : (previous as CheckoutThreadOperationalMetadataView).threads;
  const map = new Map<string, CheckoutThreadOperationalMetadata>();
  for (const candidate of entries) {
    let decoded: CheckoutThreadOperationalMetadata;
    try {
      decoded = decodeCheckoutThreadOperationalMetadata(candidate);
    } catch {
      continue;
    }
    map.set(String(decoded.threadId), decoded);
  }
  return map;
}

function buildWorktree(
  git: CodeGitWorktreeObservation,
  checkoutId: CodeCheckoutId,
): ThreadWorktreeMetadata {
  if (git.status !== "observed") return { kind: "unavailable", checkoutId };
  return {
    kind: "available",
    checkoutId,
    path: git.path,
    head: git.head,
    ...(git.receiptId === undefined ? {} : { receiptId: git.receiptId }),
  };
}

function buildChangedFiles(
  git: CodeGitWorktreeObservation,
  previous: CheckoutThreadOperationalMetadata | undefined,
  history: CheckoutThreadOperationHistory,
): ThreadChangedFileState {
  if (git.status === "observed") {
    return {
      kind: "observed",
      freshness: "fresh",
      changedPathCount: git.changedPathCount,
      stagedCount: git.stagedCount,
      committedAhead: git.committedAhead,
      workingTreeClean: git.workingTreeClean,
      insertions: git.insertions,
      deletions: git.deletions,
    };
  }
  const journaled = cachedChangedFilesFromHistory(history);
  if (journaled !== undefined) return journaled;
  if (previous?.changedFiles.kind === "observed") {
    return { ...previous.changedFiles, freshness: "stale" };
  }
  return { kind: "unavailable" };
}

function buildLinkedPullRequest(
  github: CodeGithubMetadataObservation,
  deliveryTarget: CodeDeliveryTarget,
  previous: CheckoutThreadOperationalMetadata | undefined,
  projectId: ThreadWithCheckout["projectId"],
  pullRequestLinks: Pick<PullRequestLinkReader, "resolveLink" | "areSameRepository"> | undefined,
): ThreadLinkedPullRequest {
  if (github.status === "observed") {
    const freshness = github.freshness ?? "fresh";
    if (github.pullRequest === null) return { kind: "none", freshness };
    const pr = github.pullRequest;
    const prRepo = splitRepositoryName(pr.baseRepository);
    const link =
      prRepo === undefined
        ? undefined
        : pullRequestLinks?.resolveLink({
            projectId,
            repositoryOwner: prRepo.owner,
            repositoryName: prRepo.name,
            number: pr.number,
          });
    const baseRepository =
      link === undefined ? pr.baseRepository : `${link.repositoryOwner}/${link.repositoryName}`;
    const url = link?.url ?? pr.url;
    const canonicalRepo = splitRepositoryName(baseRepository);
    const targetRepo = splitRepositoryName(deliveryTarget.proposedBaseRepository);
    const sameRepo =
      baseRepository === deliveryTarget.proposedBaseRepository ||
      (canonicalRepo !== undefined &&
        targetRepo !== undefined &&
        pullRequestLinks?.areSameRepository(projectId, canonicalRepo, targetRepo) === true);
    return {
      kind: "linked",
      freshness,
      number: pr.number,
      url,
      baseRepository,
      baseBranch: pr.baseBranch,
      headBranch: pr.headBranch,
      state: pr.state,
      matchesDeliveryBranch:
        sameRepo &&
        pr.baseBranch === deliveryTarget.proposedBaseBranch &&
        pr.headBranch === deliveryTarget.branchIntent,
    };
  }
  if (previous?.linkedPullRequest !== undefined) {
    return { ...previous.linkedPullRequest, freshness: "stale" };
  }
  return { kind: "none", freshness: "stale" };
}

function buildCheckState(
  github: CodeGithubMetadataObservation,
  previous: CheckoutThreadOperationalMetadata | undefined,
): ThreadCheckState {
  if (github.status === "observed") {
    return { freshness: github.freshness ?? "fresh", state: github.checks };
  }
  if (previous?.checks !== undefined) return { ...previous.checks, freshness: "stale" };
  return { freshness: "stale", state: "unknown" };
}

function buildReviewState(
  github: CodeGithubMetadataObservation,
  previous: CheckoutThreadOperationalMetadata | undefined,
): ThreadReviewState {
  if (github.status === "observed") {
    return { freshness: github.freshness ?? "fresh", state: github.review };
  }
  if (previous?.reviewState !== undefined) return { ...previous.reviewState, freshness: "stale" };
  return { freshness: "stale", state: "unknown" };
}

type ChildActivityEvent = Extract<CodeOperationEventFrame["event"], { kind: "child-activity" }>;
type ChildSummaryText = NonNullable<CheckoutThreadChildAgentSummary["latestSummary"]>;
type ActivityTimestamp = CodeOperationEventFrame["occurredAt"];

function summarizeChildAgents(
  frames: readonly CodeOperationEventFrame[],
): CheckoutThreadChildAgentSummary {
  const latestByChild = new Map<string, ChildActivityEvent["state"]>();
  let latest: { summary: ChildSummaryText; occurredAt: ActivityTimestamp } | undefined;
  for (const frame of frames) {
    if (frame.event.kind !== "child-activity") continue;
    latestByChild.set(frame.event.childId, frame.event.state);
    if (latest === undefined || frame.occurredAt >= latest.occurredAt) {
      latest = { summary: frame.event.summary, occurredAt: frame.occurredAt };
    }
  }
  let active = 0;
  let completed = 0;
  let failed = 0;
  for (const state of latestByChild.values()) {
    if (state === "starting" || state === "running" || state === "waiting") {
      active += 1;
    } else if (state === "completed") {
      completed += 1;
    } else if (state === "failed") {
      failed += 1;
    }
  }
  return {
    active,
    completed,
    failed,
    // A child that reached a terminal state (completed or failed) carries a
    // result the user has not acknowledged. The operation journal has no
    // acknowledgement signal yet, so a terminal child result must stay
    // unacknowledged rather than being cleared on the terminal frame — otherwise
    // a PR/local target would report `done` before the user ever saw the child's
    // result. Keeping it blocking holds the target in `waiting` until then.
    unacknowledgedResults: completed + failed,
    ...(latest === undefined
      ? {}
      : { latestSummary: latest.summary, latestActivityAt: latest.occurredAt }),
  };
}

/**
 * The task of one of the provider's own children that still runs, if one
 * does. Its status is the provider's last report, not proof of a process: a
 * child whose parent turn has ended (stopped, failed, or cut off) is not
 * reported again, and neither is one from before `since`, this host's start.
 * Either still reading `running` would hold a settle with nothing to clear it.
 */
export function runningProviderChild(
  frames: ReadonlyArray<CodeOperationEventFrame>,
  since: string,
): string | undefined {
  const endedTurns = new Set<string>();
  for (const { operationId, event } of frames) {
    if (
      (event.kind === "operation-state" &&
        event.state !== "running" &&
        event.state !== "waiting") ||
      (event.kind === "operation-result" &&
        (event.result.kind === "operation-failed" ||
          (event.result.kind === "provider-turn-state" &&
            event.result.state !== "running" &&
            event.result.state !== "waiting")))
    )
      endedTurns.add(String(operationId));
  }
  const latestByChild = new Map<string, { readonly task: string; readonly running: boolean }>();
  for (const { operationId, event, occurredAt } of frames) {
    if (event.kind !== "child-activity") continue;
    latestByChild.set(event.childId, {
      task: event.observation?.task ?? event.summary,
      running:
        occurredAt >= since &&
        !endedTurns.has(String(operationId)) &&
        (event.state === "starting" || event.state === "running" || event.state === "waiting"),
    });
  }
  return [...latestByChild.values()].find((child) => child.running)?.task;
}

function emptyChildAgents(): CheckoutThreadChildAgentSummary {
  return { active: 0, completed: 0, failed: 0, unacknowledgedResults: 0 };
}

function buildRecovery(input: {
  readonly projectProjectionPresent: boolean;
  readonly historyFresh: boolean;
}): CheckoutThreadMetadataRecovery {
  const reasons: CheckoutThreadMetadataRecoveryReason[] = [];
  if (!input.projectProjectionPresent) reasons.push("project-projection-missing");
  if (!input.historyFresh) reasons.push("operation-journal-rebuild-required");
  if (reasons.length === 0) return { kind: "ok" };
  return {
    kind: "recovering",
    reasons: reasons as [
      CheckoutThreadMetadataRecoveryReason,
      ...CheckoutThreadMetadataRecoveryReason[],
    ],
  };
}

type PullRequestReviewResult = Extract<CodeOperationResult, { kind: "pull-request-review" }>;
type ObservedPullRequestReview = Extract<PullRequestReviewResult, { state: "observed" }>;
type PullRequestStateResult = Extract<CodeOperationResult, { kind: "pull-request-state" }>;
export const MAX_CHECKOUT_THREAD_KNOWN_PULL_REQUESTS = 50;
/** The most issues a checkout thread is remembered to have touched. */
export const MAX_CHECKOUT_THREAD_TOUCHED_ISSUES = 100;

/**
 * A pull request the journal proves this thread touched. `repository` is set
 * when a tool call named it; absent, the pull request is in the thread's own
 * delivery repository, which is where Octant's own pull-request operations run
 * and where `gh` resolves a number a tool call read without naming one.
 */
export interface CheckoutThreadKnownPullRequest {
  readonly openedBy?: "person" | "agent";
  readonly number: number;
  readonly observedAt: string;
  readonly repository?: {
    /** The host the tool call named, or where a call that named none was placed. */
    readonly host: string;
    readonly owner: string;
    readonly name: string;
  };
  /** Set when every record of the pull request in the journal is a read. */
  readonly viewedOnly?: true;
}

/** A write to someone else's merge request must never claim it for the thread. */
export function gitlabCreatesFromHistory(
  history: CheckoutThreadOperationHistory,
): ReadonlyArray<ThreadGitlabForgeReference> {
  if (history.status !== "ok") return [];
  return history.frames.flatMap(({ event }) =>
    event.kind !== "tool-activity" || event.state !== "completed"
      ? []
      : (event.forgeReferences ?? []).filter(
          (reference): reference is ThreadGitlabForgeReference =>
            reference.forge === "gitlab" && reference.action === "created",
        ),
  );
}

/**
 * Recover only exact PR identities from the authoritative operation journal:
 * Octant's own pull-request operations, the pull requests a tool call wrote
 * to (created, merged, reviewed, commented on, edited, closed or reopened),
 * and the ones a tool call read one at a time. A read that named a number
 * and no repository is in the thread's own repository, as an operation's is.
 * GitHub status remains external cache data: callers must label these
 * identities stale/unknown until a refresh observes them again.
 */
export function pullRequestIdentitiesFromHistory(
  history: CheckoutThreadOperationHistory,
  /** The thread's own repository, where a reference that names no host is placed. */
  own?: { readonly host: string; readonly owner: string; readonly name: string },
): ReadonlyArray<CheckoutThreadKnownPullRequest> {
  if (history.status !== "ok") return [];
  const latest = new Map<string, CheckoutThreadKnownPullRequest>();
  // A pull request the thread wrote to, or handled through an operation, stays
  // one it worked on however often it is read afterwards.
  const worked = new Set<string>();
  const note = (
    entry: CheckoutThreadKnownPullRequest,
    evidence: "worked" | "viewed" = "worked",
  ) => {
    const key =
      entry.repository === undefined
        ? `#${String(entry.number)}`
        : `${entry.repository.host}/${entry.repository.owner.toLowerCase()}/${entry.repository.name.toLowerCase()}#${String(entry.number)}`;
    if (evidence === "worked") worked.add(key);
    const openedBy = latest.get(key)?.openedBy ?? entry.openedBy;
    latest.delete(key);
    latest.set(key, {
      ...entry,
      ...(openedBy === undefined ? {} : { openedBy }),
      ...(worked.has(key) ? {} : { viewedOnly: true }),
    });
  };
  for (const frame of history.frames) {
    const event = frame.event;
    if (event.kind === "tool-activity") {
      for (const reference of event.forgeReferences ?? []) {
        if (reference.forge !== "github") continue;
        if (reference.kind === "pull-request-number") {
          note({ number: reference.number, observedAt: frame.occurredAt }, "viewed");
          continue;
        }
        if (reference.kind !== "pull-request") continue;
        note(
          {
            number: reference.number,
            observedAt: frame.occurredAt,
            repository: {
              host: placedHost(reference, own),
              owner: reference.owner,
              name: reference.repository,
            },
          },
          reference.action === "viewed" ? "viewed" : "worked",
        );
      }
      continue;
    }
    if (event.kind !== "operation-result") continue;
    const result = event.result;
    if (result.kind === "pull-request-review" && result.state === "observed") {
      note({ number: result.number, observedAt: frame.occurredAt });
      continue;
    }
    if (
      result.kind === "pull-request-state" &&
      (result.state === "created" || result.state === "existing" || result.state === "merged") &&
      result.forge === undefined
    ) {
      note({
        number: result.number,
        observedAt: frame.occurredAt,
        ...(result.state === "created" && result.openedBy !== undefined
          ? { openedBy: result.openedBy }
          : {}),
      });
    }
  }
  // Reversed first, so entries noted at the same instant keep journal order,
  // the latest written first.
  return [...latest.values()]
    .reverse()
    .sort((left, right) => right.observedAt.localeCompare(left.observedAt))
    .slice(0, MAX_CHECKOUT_THREAD_KNOWN_PULL_REQUESTS);
}

/**
 * The host of a GitHub reference. One that names none was made by a `gh`
 * command that let gh choose: it is the thread's own repository when its
 * owner and name are that repository's, and github.com otherwise, which is
 * how every reference journaled before hosts were recorded reads.
 */
function isOwn(
  reference: { readonly owner: string; readonly repository: string },
  own: { readonly owner: string; readonly name: string } | undefined,
): boolean {
  return (
    own !== undefined &&
    own.owner.toLowerCase() === reference.owner.toLowerCase() &&
    own.name.toLowerCase() === reference.repository.toLowerCase()
  );
}

export function placedHost(
  reference: {
    readonly host?: string | undefined;
    readonly owner: string;
    readonly repository: string;
  },
  own: { readonly host: string; readonly owner: string; readonly name: string } | undefined,
): string {
  if (reference.host !== undefined) return reference.host;
  return own !== undefined && isOwn(reference, own) ? own.host : "github.com";
}

/** A pull request Octant's own operations handled for a thread, where they ran. */
export interface CheckoutThreadOwnPullRequest {
  readonly number: number;
  readonly repository: { readonly owner: string; readonly name: string };
}

/**
 * The pull requests Octant's own operations opened, reviewed or merged for the
 * thread, each with the repository GitHub answered for. Tool calls never count.
 */
export function ownPullRequestsFromHistory(
  history: CheckoutThreadOperationHistory,
): ReadonlyArray<CheckoutThreadOwnPullRequest> {
  if (history.status !== "ok") return [];
  const own = new Map<string, CheckoutThreadOwnPullRequest>();
  for (const { event } of history.frames) {
    if (event.kind !== "operation-result") continue;
    const result = event.result;
    const named =
      (result.kind === "pull-request-review" && result.state === "observed") ||
      (result.kind === "pull-request-state" &&
        (result.state === "created" || result.state === "existing" || result.state === "merged") &&
        result.forge === undefined)
        ? result
        : undefined;
    if (named === undefined) continue;
    const repository = splitRepositoryName(named.baseRepository);
    if (repository === undefined) continue;
    own.set(`${named.baseRepository.toLowerCase()}#${String(named.number)}`, {
      number: named.number,
      repository,
    });
  }
  return [...own.values()];
}

/** An issue a tool call of this thread wrote to, as the call's result last described it. */
export type CheckoutTouchedIssue = (
  | {
      readonly forge: "github";
      /** The issue's Enterprise host; absent means github.com. */
      readonly host?: string;
      readonly owner: string;
      readonly repository: string;
      readonly number: number;
    }
  | { readonly forge: "linear"; readonly identifier: string; readonly url?: string }
) & {
  readonly title?: string;
  readonly state?: string;
  readonly observedAt: string;
};

/**
 * Every issue the thread's tool calls wrote to, newest first, each with the
 * title and state its latest call reported (an older call's title stands when
 * a later one reported none). Rebuilt from the journal alone.
 */
export function touchedIssuesFromHistory(
  history: CheckoutThreadOperationHistory,
  /**
   * The thread's own repository, where an issue reference that names no host
   * is placed. Its host is undefined until the Project's remotes resolve one;
   * a reference to it is left out until then rather than linked on github.com.
   */
  own?: { readonly host: string | undefined; readonly owner: string; readonly name: string },
): ReadonlyArray<CheckoutTouchedIssue> {
  if (history.status !== "ok") return [];
  const latest = new Map<string, CheckoutTouchedIssue>();
  for (const frame of history.frames) {
    const event = frame.event;
    if (event.kind !== "tool-activity") continue;
    for (const reference of event.forgeReferences ?? []) {
      if (reference.kind !== "issue") continue;
      const host =
        reference.forge !== "github"
          ? undefined
          : (reference.host ?? (isOwn(reference, own) ? own?.host : "github.com"));
      if (reference.forge === "github" && host === undefined) continue;
      const key =
        reference.forge === "github"
          ? `github:${host ?? ""}/${reference.owner.toLowerCase()}/${reference.repository.toLowerCase()}#${String(reference.number)}`
          : `linear:${reference.identifier}`;
      const previous = latest.get(key);
      const title = reference.title ?? previous?.title;
      // A close or reopen says the state even when the result did not.
      const state =
        reference.state ??
        (reference.action === "closed"
          ? "closed"
          : reference.action === "reopened"
            ? "open"
            : previous?.state);
      const linearUrl =
        reference.forge === "linear"
          ? (reference.url ?? (previous?.forge === "linear" ? previous.url : undefined))
          : undefined;
      const identity =
        reference.forge === "github"
          ? {
              forge: "github" as const,
              ...(host === undefined || host === "github.com" ? {} : { host }),
              owner: reference.owner,
              repository: reference.repository,
              number: reference.number,
            }
          : {
              forge: "linear" as const,
              identifier: reference.identifier,
              ...(linearUrl === undefined ? {} : { url: linearUrl }),
            };
      latest.delete(key);
      latest.set(key, {
        ...identity,
        ...(title === undefined ? {} : { title }),
        ...(state === undefined ? {} : { state }),
        observedAt: frame.occurredAt,
      });
    }
  }
  // Reversed first, so entries noted at the same instant keep journal order,
  // the latest written first.
  return [...latest.values()]
    .reverse()
    .sort((left, right) => right.observedAt.localeCompare(left.observedAt))
    .slice(0, MAX_CHECKOUT_THREAD_TOUCHED_ISSUES);
}

/**
 * Reconstruct PR, checks, and review evidence from already-journaled operation
 * results. This is the only GitHub-shaped input a board query is allowed to
 * use: it never talks to GitHub.
 */
export function cachedGithubObservationFromHistory(
  history: CheckoutThreadOperationHistory,
): CodeGithubMetadataObservation {
  if (history.status !== "ok") return { status: "unavailable" };
  let latestReview: PullRequestReviewResult | undefined;
  let latestState: PullRequestStateResult | undefined;
  for (const frame of history.frames) {
    if (frame.event.kind !== "operation-result") continue;
    const result = frame.event.result;
    if (result.kind === "pull-request-review") latestReview = result;
    // A GitLab merge request is no GitHub observation.
    else if (
      result.kind === "pull-request-state" &&
      !("forge" in result && result.forge !== undefined)
    )
      latestState = result;
  }
  if (latestReview !== undefined) return observationFromReview(latestReview);
  if (latestState !== undefined) return observationFromPullRequestState(latestState);
  return { status: "unavailable" };
}

function observationFromReview(review: PullRequestReviewResult): CodeGithubMetadataObservation {
  if (review.state !== "observed") {
    return {
      status: "observed",
      freshness: review.freshness,
      pullRequest: null,
      checks: "unknown",
      review: "unknown",
    };
  }
  return {
    status: "observed",
    freshness: review.freshness,
    pullRequest: {
      number: review.number,
      url: review.url,
      baseRepository: review.baseRepository,
      baseBranch: review.baseBranch,
      headBranch: review.headBranch,
      state: review.pullRequestState === "draft" ? "open" : review.pullRequestState,
    },
    checks: summarizeCachedChecks(review.checks),
    review: summarizeCachedReviews(review.reviews),
  };
}

function observationFromPullRequestState(
  state: PullRequestStateResult,
): CodeGithubMetadataObservation {
  if (state.state !== "created" && state.state !== "existing" && state.state !== "merged") {
    return { status: "unavailable" };
  }
  return {
    status: "observed",
    // A mutation receipt is cached evidence, not a live GitHub read.
    freshness: "stale",
    pullRequest: {
      number: state.number,
      url: state.url,
      baseRepository: state.baseRepository,
      baseBranch: state.baseBranch,
      headBranch: state.headBranch,
      state: state.state === "merged" ? "merged" : "open",
    },
    checks: "unknown",
    review: "unknown",
  };
}

function summarizeCachedChecks(
  checks: ObservedPullRequestReview["checks"],
): ThreadCheckState["state"] {
  if (checks.length === 0) return "unknown";
  if (checks.some((check) => check.state === "failure")) return "failing";
  if (checks.some((check) => check.state === "pending")) return "pending";
  if (checks.every((check) => check.state === "success" || check.state === "neutral")) {
    return "passing";
  }
  return "unknown";
}

function summarizeCachedReviews(
  reviews: ObservedPullRequestReview["reviews"],
): ThreadReviewState["state"] {
  if (reviews.length === 0) return "none";
  if (reviews.some((entry) => entry.state === "changes-requested")) return "changes-requested";
  if (reviews.some((entry) => entry.state === "approved")) return "approved";
  if (reviews.some((entry) => entry.state === "pending")) return "pending";
  return "unknown";
}

type GitObservedResult = Extract<CodeOperationResult, { kind: "git-observed" }>;

function cachedChangedFilesFromHistory(
  history: CheckoutThreadOperationHistory,
): Extract<ThreadChangedFileState, { kind: "observed" }> | undefined {
  if (history.status !== "ok") return undefined;
  let latest: GitObservedResult | undefined;
  for (const frame of history.frames) {
    if (frame.event.kind !== "operation-result") continue;
    if (frame.event.result.kind === "git-observed") latest = frame.event.result;
  }
  if (latest === undefined) return undefined;
  if (typeof latest.insertions !== "number" || typeof latest.deletions !== "number") {
    // Line totals were not on the journaled observation, so this cannot become
    // an observed state without inventing numbers the host never recorded.
    return undefined;
  }
  const stagedCount = latest.status.filter(
    (entry) => entry.index !== " " && entry.index !== "?",
  ).length;
  return {
    kind: "observed",
    freshness: "stale",
    changedPathCount: latest.changedPaths.length,
    stagedCount,
    committedAhead: 0,
    workingTreeClean: latest.changedPaths.length === 0 && stagedCount === 0,
    insertions: latest.insertions,
    deletions: latest.deletions,
  };
}

function cachedCommittedChangesFromHistory(history: CheckoutThreadOperationHistory): boolean {
  if (history.status !== "ok") return false;
  let firstObservedOid: string | undefined;
  let latestObservedOid: string | undefined;
  for (const frame of history.frames) {
    if (frame.event.kind !== "operation-result") continue;
    const result = frame.event.result;
    if (
      result.kind === "git-mutation-state" &&
      result.mutation === "commit" &&
      result.state === "completed"
    ) {
      return true;
    }
    if (result.kind === "git-observed" && result.head.kind !== "unborn") {
      if (firstObservedOid === undefined) firstObservedOid = result.head.oid;
      latestObservedOid = result.head.oid;
    }
  }
  return (
    firstObservedOid !== undefined &&
    latestObservedOid !== undefined &&
    firstObservedOid !== latestObservedOid
  );
}

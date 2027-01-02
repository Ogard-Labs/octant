import {
  decodeCodeBoardView,
  MAX_CODE_BOARD_CARDS,
  MAX_CHECKOUT_THREAD_METADATA_VIEW_SIZE,
  type CodeBoardCard,
  type CodeBoardQuery,
  type CodeBoardStatus,
  type CodeBoardView,
  type CodeCheckoutIdentity,
  type CheckoutThreadNavigation,
  type CheckoutRuntimeWork,
  type ThreadWithCheckout,
  type ThreadId,
  type CheckoutThreadOperationalMetadata,
  type CheckoutThreadOperationalMetadataView,
  type ProjectId,
  type ThreadBoardFinishedMark,
} from "@octant/contracts";
import {
  compareThreadBoardActivityDescending,
  deriveThreadBoardStatus,
} from "@octant/domain/thread-board-policy";
import { joinCheckoutBoardPullRequests } from "./threadBoardPullRequestJoin";
import type { ThreadBoardPullRequestSnapshot } from "./threadBoardPullRequestJoin";
import { mapConcurrentOrdered } from "./boundedReads";
import type { CheckoutThreadMetadataService } from "./checkoutThreadMetadataService";

/**
 * Ceiling on in-flight runtime observations while hydrating one board. Matches
 * the GitHub read pool: both fan out over a list the user grows.
 */
const RUNTIME_OBSERVATION_CONCURRENCY = 4;

const ALL_BOARD_STATUSES: readonly CodeBoardStatus[] = ["ready", "in-progress", "waiting", "done"];

/**
 * A non-archived checkout thread the board should resolve, plus the permission- and
 * projection-filtered context the card needs: its bound Project identity,
 * whether that Project projection is currently present, and the follow-up flag
 * (which never influences runtime status). Client unread is not a server card
 * field.
 */
export interface CheckoutBoardThread {
  readonly thread: ThreadWithCheckout;
  readonly project: { readonly id: ProjectId; readonly name: string };
  readonly checkout: CodeCheckoutIdentity | undefined;
  readonly projectProjectionPresent: boolean;
  readonly followUp: boolean;
  /** A coordinator delivers nothing, so no delivery evidence files it as Done or as waiting. */
  readonly withoutDelivery?: boolean;
}

export interface CheckoutBoardThreadSource {
  list(): readonly CheckoutBoardThread[] | Promise<readonly CheckoutBoardThread[]>;
}

/**
 * A turn, tool or child can be executing while another operation needs
 * input. Keep these signals independent of checkout and review evidence.
 */
export interface CodeBoardRuntimeActivity {
  readonly executing: boolean;
  readonly awaitingInput: boolean;
  readonly interrupted: boolean;
  readonly blockingReason?: string;
  /**
   * Why the latest turn stopped short with nothing asked of the person: it
   * failed, or its provider would not go on. Its card is Paused with this.
   */
  readonly stoppedShort?: string;
  /** Unconfirmed pull request updates and merges only the person can settle. */
  readonly unconfirmedPullRequestSteps?: CodeBoardCard["unconfirmedPullRequestSteps"];
  /** The latest finished turn closed by asking the person to decide; absent means none. */
  readonly decisionPending?: boolean;
  /**
   * The thread's own latest turn ran to its end, so its card is Finished until
   * the thread is settled. It never says that the work is complete.
   */
  readonly latestTurnEnded?: true;
  /** An agent the thread started still works or will start by itself. */
  readonly agentsWorking?: true;
}

export interface CodeBoardRuntimeSource {
  observe(threadId: ThreadId): CodeBoardRuntimeActivity | Promise<CodeBoardRuntimeActivity>;
}

/**
 * Derive a thread's board activity from its runtime work records.
 *
 * Only the thread's latest provider turn speaks for provider activity. A newer
 * turn supersedes every older one whatever state it was frozen in, so a stale
 * `running` or `waiting` row cannot pin an idle thread in In progress or
 * Waiting. Non-provider work is aggregated across every record.
 *
 * `executing` is the latest provider turn running, never other work: a
 * person's terminal or test run does not make a thread Working. `waiting` is narrower
 * than "some record is not finished". A record in `waiting` or `ambiguous` is
 * an authoritative live wait whatever its kind: a Git push awaiting
 * credentials, a delivery or review step awaiting a decision, or an unresolved
 * file write all genuinely owe the person something. `interrupted` is
 * different — restart reconciliation marks every non-provider work interrupted
 * because its process is gone, so only the latest provider turn can hold the
 * thread in Waiting from that state.
 *
 * `turnParkedOnPerson` says the latest running turn holds an approval or a
 * question the person has not answered; it files the thread Waiting instead of
 * In progress until the answer is taken.
 */
export interface CodeBoardRuntimeWorkRecord {
  readonly work: CheckoutRuntimeWork;
  readonly firstSequence: number;
}

export interface CodeBoardMetadataInput {
  readonly thread: ThreadWithCheckout;
  readonly projectProjectionPresent: boolean;
}

export interface CodeBoardMetadataSource {
  project(
    threads: readonly CodeBoardMetadataInput[],
  ): CheckoutThreadOperationalMetadataView | Promise<CheckoutThreadOperationalMetadataView>;
}

/**
 * The latest turn is the one that started last, read from the durable
 * chronology the projection assigns each record. `updatedAt` cannot answer
 * this: two turns can share a millisecond, and a record keeps the time it
 * last moved rather than the time it began, so an older turn that a restart
 * rewrote would otherwise outrank the turn that ran after it.
 */
function latestProviderTurn(
  works: ReadonlyArray<CodeBoardRuntimeWorkRecord>,
): CodeBoardRuntimeWorkRecord | undefined {
  let latestTurn: CodeBoardRuntimeWorkRecord | undefined;
  for (const entry of works) {
    if (entry.work.kind !== "provider-turn") continue;
    if (latestTurn === undefined || entry.firstSequence > latestTurn.firstSequence) {
      latestTurn = entry;
    }
  }
  return latestTurn;
}

/**
 * Whether the thread's own latest turn ran to its end: not failed, stopped or
 * cut off. A turn the person rewound is no longer the thread's. It is looked up
 * only where a turn completed, so a board of other threads asks nothing.
 */
export function latestCheckoutTurnEnded(
  works: ReadonlyArray<CodeBoardRuntimeWorkRecord>,
  rewoundTurnIds?: () => ReadonlySet<string>,
): boolean {
  if (!works.some(({ work }) => work.kind === "provider-turn" && work.state === "completed")) {
    return false;
  }
  const removed = rewoundTurnIds?.();
  const kept =
    removed === undefined || removed.size === 0
      ? works
      : works.filter(({ work }) => !removed.has(String(work.id)));
  return latestProviderTurn(kept)?.work.state === "completed";
}

/** What a card says of a turn that ended on an error or could not go on. */
export function turnStoppedShort(state: string): string | undefined {
  if (state === "failed") return "The agent stopped on an error. Open the thread to see why.";
  if (state === "waiting") return "The agent could not go on. Open the thread to see why.";
  return undefined;
}

export function boardRuntimeActivityFromWorks(
  works: ReadonlyArray<CodeBoardRuntimeWorkRecord>,
  live: { readonly turnParkedOnPerson?: boolean } = {},
): CodeBoardRuntimeActivity {
  const latestTurn = latestProviderTurn(works);
  const contributing = works.filter(
    (entry) => entry.work.kind !== "provider-turn" || entry === latestTurn,
  );
  // A turn waiting on an approval or a question keeps its `running` record:
  // the provider session is still open, so the work journal cannot tell it
  // from a turn that is thinking. The running turn's open requests can, and a
  // parked turn is owed by the person, not executing. They are the same
  // requests the board's pending-request read lists, so the read that sees an
  // answer land also sees the thread leave Waiting; the live step would stay
  // "waiting" until the provider's next event, which the board never re-reads on.
  const parked =
    live.turnParkedOnPerson === true &&
    latestTurn !== undefined &&
    latestTurn.work.state === "running";
  // Only the agent's own turn makes a thread Working. A terminal, test run or
  // Git step the person started stays `running` for as long as its process
  // lives, often long after the turn ended ("Worked for 7s" beside a Working
  // row); counting it filed idle threads under In progress.
  const executing = latestTurn !== undefined && latestTurn.work.state === "running" && !parked;
  const asking = parked || contributing.some((entry) => entry.work.state === "waiting");
  const unconfirmed = contributing.some((entry) => entry.work.state === "ambiguous");
  // A push, creation, or comment is settled by looking at the remote; an
  // update or merge cannot be, so the card offers the person the say.
  const personSettles = contributing.flatMap(({ work }) =>
    work.state === "ambiguous" &&
    work.remoteStep?.kind === "pull-request" &&
    (work.remoteStep.action === "update" || work.remoteStep.action === "merge")
      ? [{ workId: work.id, action: work.remoteStep.action }]
      : [],
  );
  const awaitingInput = asking || unconfirmed;
  const interrupted = latestTurn !== undefined && latestTurn.work.state === "interrupted";
  const waiting = awaitingInput || interrupted;
  // A question or an approval keeps its turn `running`, so a turn that reads
  // `waiting` has ended: its provider refused to go on, or a limit stopped it.
  const stoppedShort =
    latestTurn === undefined ||
    parked ||
    contributing.some(
      (entry) =>
        entry !== latestTurn &&
        (entry.work.state === "waiting" || entry.work.state === "ambiguous"),
    )
      ? undefined
      : turnStoppedShort(latestTurn.work.state);
  return {
    executing,
    awaitingInput,
    interrupted,
    ...(stoppedShort === undefined ? {} : { stoppedShort }),
    ...(personSettles.length === 0
      ? {}
      : { unconfirmedPullRequestSteps: personSettles.slice(0, 16) }),
    ...(waiting && !executing
      ? {
          // An operation whose outcome could not be established (a push the
          // remote never confirmed) has no question to answer; saying so
          // would point at a control the thread does not have.
          blockingReason: asking
            ? "Waiting for a decision or answer."
            : unconfirmed &&
                personSettles.length ===
                  contributing.filter((entry) => entry.work.state === "ambiguous").length
              ? "Octant could not confirm whether the pull request change went through. Check GitHub, then mark it resolved."
              : unconfirmed
                ? "Octant could not confirm how the last step ended. Opening the thread's Git or pull request tab checks the remote again."
                : "The last agent turn was interrupted.",
        }
      : {}),
  };
}

export interface CodeBoardPullRequestSource {
  snapshot(): ThreadBoardPullRequestSnapshot | Promise<ThreadBoardPullRequestSnapshot>;
}

/**
 * Reads a thread's live plan and reduces it to the board's
 * step-completion count. A dropped step leaves the plan's own record
 * but no longer counts toward either side of the fraction, so a plan that
 * dropped a step can still read as fully done.
 */
export interface CodeBoardPlanProgressSource {
  read(threadId: ThreadId): CodeBoardCard["planProgress"];
}

/** Whether a thread has read outside content, and whether the Watcher flagged any. */
export interface CodeBoardOutsideContentSource {
  read(threadId: ThreadId): CodeBoardCard["outsideContent"];
}

export interface CheckoutBoardServiceDependencies {
  readonly threads: CheckoutBoardThreadSource;
  readonly metadata: CodeBoardMetadataSource;
  readonly runtime: CodeBoardRuntimeSource;
  readonly pullRequests: CodeBoardPullRequestSource;
  readonly planProgress?: CodeBoardPlanProgressSource;
  readonly outsideContent?: CodeBoardOutsideContentSource;
  /** Fresh finished-with-proof mark per thread; absent when none exists or stale. Never moves column. */
  readonly finishedReceipts?: {
    read(threadId: ThreadId): ThreadBoardFinishedMark | undefined;
  };
  readonly clock?: () => string;
}

/**
 * Resolves the shared, runtime-derived checkout thread Board read model. It composes
 * a journal-rebuildable thread-metadata projection port with the live operation
 * runtime and the domain status derivation to produce one ordered card per
 * non-archived checkout thread that matches the active query. The server stays
 * authoritative for status, delivery satisfaction, and Project membership;
 * grouping is a pure client projection over this ordered result.
 */
export class CheckoutBoardService {
  readonly #threads: CheckoutBoardThreadSource;
  readonly #metadata: CodeBoardMetadataSource;
  readonly #runtime: CodeBoardRuntimeSource;
  readonly #pullRequests: CodeBoardPullRequestSource;
  readonly #planProgress: CodeBoardPlanProgressSource;
  readonly #outsideContent: CodeBoardOutsideContentSource | undefined;
  readonly #finishedReceipts: CheckoutBoardServiceDependencies["finishedReceipts"];
  readonly #clock: () => string;

  constructor(dependencies: CheckoutBoardServiceDependencies) {
    this.#threads = dependencies.threads;
    this.#metadata = dependencies.metadata;
    this.#runtime = dependencies.runtime;
    this.#pullRequests = dependencies.pullRequests;
    this.#planProgress = dependencies.planProgress ?? { read: () => ({ kind: "none" }) };
    this.#outsideContent = dependencies.outsideContent;
    this.#finishedReceipts = dependencies.finishedReceipts;
    this.#clock = dependencies.clock ?? (() => new Date().toISOString());
  }

  async query(query: CodeBoardQuery): Promise<CodeBoardView> {
    const boardThreadsPromise = this.#threads.list();
    const pullRequestSnapshotPromise = this.#pullRequests.snapshot();
    const boardThreads = await boardThreadsPromise;

    // A runtime observation needs only the thread id, so it does not have to
    // wait on the pull-request snapshot or the metadata projection. Starting
    // all three together keeps one slow GitHub read from holding back every
    // card's activity. The pool is bounded because a board's thread count is
    // the user's to grow — unbounded, a large Project opened one provider
    // read per thread at once.
    //
    // An archived or completed thread has no card, so observing its runtime
    // buys nothing; a Project with a long archive would otherwise spend the
    // whole pool on threads the board is about to drop.
    const observable = boardThreads.filter(
      (entry) => entry.thread.lifecycle !== "archived" && entry.thread.completedAt === undefined,
    );
    const runtimePromise = mapConcurrentOrdered(
      observable,
      RUNTIME_OBSERVATION_CONCURRENCY,
      (entry) => this.#observeRuntime(entry.thread.id),
    );
    const [pullRequestSnapshot, view, runtimeByIndex] = await Promise.all([
      pullRequestSnapshotPromise,
      this.#metadata.project(
        observable.map((entry) => ({
          thread: entry.thread,
          projectProjectionPresent: entry.projectProjectionPresent,
        })),
      ),
      runtimePromise,
    ]);
    const metadataByThread = new Map<string, CheckoutThreadOperationalMetadata>();
    for (const metadata of view.threads) {
      metadataByThread.set(String(metadata.threadId), metadata);
    }

    const runtimeByThread = new Map<string, (typeof runtimeByIndex)[number]>();
    observable.forEach((entry, index) => {
      const activity = runtimeByIndex[index];
      if (activity !== undefined) runtimeByThread.set(String(entry.thread.id), activity);
    });

    const cards = boardThreads
      .map((entry): CodeBoardCard | undefined => {
        const metadata = metadataByThread.get(String(entry.thread.id));
        // Archived threads are dropped by the metadata projection; skip them here.
        if (metadata === undefined) return undefined;
        // A thread the person completed rests in its shelf until they reopen
        // it; the board is for work in play.
        if (entry.thread.completedAt !== undefined) return undefined;
        const activity = runtimeByThread.get(String(entry.thread.id));
        if (activity === undefined) return undefined;
        const planProgress = this.#planProgress.read(entry.thread.id);
        const outsideContent = this.#outsideContent?.read(entry.thread.id);
        const finishedReceipt = this.#finishedReceipts?.read(entry.thread.id);
        return buildCard(
          entry,
          metadata,
          activity,
          pullRequestSnapshot,
          planProgress,
          outsideContent,
          finishedReceipt,
        );
      })
      .filter((card): card is CodeBoardCard => card !== undefined);

    const appliedStatuses = query.statuses ?? ALL_BOARD_STATUSES;
    const filtered = cards.filter((card) => matchesQuery(card, query, appliedStatuses));
    filtered.sort((a, b) =>
      compareThreadBoardActivityDescending(
        { lastMeaningfulActivityAtMs: activityMs(a) },
        { lastMeaningfulActivityAtMs: activityMs(b) },
      ),
    );

    return decodeCodeBoardView({
      version: 1,
      query: { ...query, statuses: [...appliedStatuses] },
      cards: filtered,
      generatedAt: this.#clock(),
    });
  }

  async #observeRuntime(threadId: ThreadId): Promise<CodeBoardRuntimeActivity> {
    try {
      return await this.#runtime.observe(threadId);
    } catch {
      // A runtime that cannot be observed keeps the thread visible; its status
      // still reflects delivery, recovery, and metadata evidence.
      return { executing: false, awaitingInput: false, interrupted: false };
    }
  }
}

export type ThreadListBoardCard = Pick<
  CodeBoardCard,
  | "threadId"
  | "projectId"
  | "worktree"
  | "linkedPullRequest"
  | "reviewState"
  | "pullRequestSummaries"
>;

type BoardList = Pick<CheckoutThreadNavigation, "threads" | "plannerThreadIds">;
type ThreadListBoardEntry = Pick<CheckoutBoardThread, "thread" | "checkout">;

export function readsAsCoordinator(
  thread: ThreadWithCheckout,
  plannerThreadIds: ReadonlySet<string>,
) {
  return (
    thread.coordinator === true ||
    (thread.coordinatorThreadId === undefined && plannerThreadIds.has(String(thread.id)))
  );
}

/** Full Board and phone enrichment must agree on which threads can deliver. */
export function boardMembers(list: BoardList): ReadonlyArray<ThreadWithCheckout> {
  const planners = new Set((list.plannerThreadIds ?? []).map(String));
  return list.threads.filter(
    (thread) =>
      thread.lifecycle !== "archived" &&
      thread.completedAt === undefined &&
      !readsAsCoordinator(thread, planners),
  );
}

export function threadListBoardEntries(
  navigation: BoardList,
  checkouts: ReadonlyArray<CodeCheckoutIdentity>,
): ReadonlyArray<ThreadListBoardEntry> {
  const byId = new Map(checkouts.map((checkout) => [String(checkout.id), checkout]));
  return boardMembers(navigation).map((thread) => ({
    thread,
    checkout: byId.get(String(thread.checkoutId)),
  }));
}

/** Compute only the fields used on a phone, for the board's authorized threads. */
export function threadListBoardCards(
  entries: ReadonlyArray<ThreadListBoardEntry>,
  fieldsFor: (
    thread: ThreadWithCheckout,
  ) => ReturnType<CheckoutThreadMetadataService["threadListFields"]>,
  snapshot: ThreadBoardPullRequestSnapshot,
): ReadonlyArray<ThreadListBoardCard> {
  // A board too large for either full view used to leave the phone's
  // threads visible without optional board fields. Keep that boundary.
  if (entries.length > Math.min(MAX_CODE_BOARD_CARDS, MAX_CHECKOUT_THREAD_METADATA_VIEW_SIZE))
    return [];
  const cards: ThreadListBoardCard[] = [];
  for (const entry of entries) {
    const fields = fieldsFor(entry.thread);
    cards.push(threadListBoardCard(entry, fields, snapshot));
  }
  return cards;
}

function threadListBoardCard(
  entry: ThreadListBoardEntry,
  metadata: Pick<
    CheckoutThreadOperationalMetadata,
    "worktree" | "linkedPullRequest" | "reviewState"
  >,
  snapshot: ThreadBoardPullRequestSnapshot,
): ThreadListBoardCard {
  return {
    threadId: entry.thread.id,
    projectId: entry.thread.projectId,
    worktree: overlayCheckoutWorktree(metadata.worktree, entry.checkout),
    linkedPullRequest: metadata.linkedPullRequest,
    pullRequestSummaries: joinCheckoutBoardPullRequests({ threadId: entry.thread.id, snapshot }),
    reviewState: metadata.reviewState,
  };
}

function buildCard(
  entry: CheckoutBoardThread,
  metadata: CheckoutThreadOperationalMetadata,
  activity: CodeBoardRuntimeActivity,
  pullRequestSnapshot: ThreadBoardPullRequestSnapshot,
  planProgress: CodeBoardCard["planProgress"],
  outsideContent: CodeBoardCard["outsideContent"],
  finishedReceipt?: ThreadBoardFinishedMark,
): CodeBoardCard {
  const { deliverySatisfaction } = metadata;
  const derivation = deriveThreadBoardStatus({
    deliverySatisfaction:
      entry.withoutDelivery === true
        ? "pending"
        : deliverySatisfaction === "pending" && activity.latestTurnEnded === true
          ? "waiting"
          : deliverySatisfaction,
    executing: activity.executing,
    awaitingInput: activity.awaitingInput && activity.stoppedShort === undefined,
    // An old Done mark set after a failure stays: the person has seen it.
    interrupted:
      activity.interrupted ||
      (activity.stoppedShort !== undefined && deliverySatisfaction !== "done"),
    decisionPending: activity.decisionPending === true,
    agentsWorking: activity.agentsWorking === true,
    recovering: metadata.recovery.kind === "recovering",
  });
  const blockingReason =
    derivation.reason === "interrupted" && activity.stoppedShort !== undefined
      ? activity.stoppedShort
      : (activity.blockingReason ?? waitingReasonLabel(derivation.reason));
  return {
    ...threadListBoardCard(entry, metadata, pullRequestSnapshot),
    checkoutId: entry.thread.checkoutId,
    checkoutKind: entry.checkout?.kind ?? "existing-worktree",
    title: entry.thread.title,
    status: derivation.status,
    statusReason: derivation.reason,
    ...(derivation.waitingForAgents === true ? { waitingForAgents: true as const } : {}),
    outcomeKind: metadata.outcomeKind,
    deliverySatisfaction,
    providerInstanceId: entry.thread.providerInstanceId,
    modelId: entry.thread.modelId,
    executing: activity.executing,
    changedFiles: metadata.changedFiles,
    checks: metadata.checks,
    childAgents: metadata.childAgents,
    planProgress,
    recovery: metadata.recovery,
    githubFreshness: metadata.githubFreshness,
    ...(blockingReason === undefined ? {} : { blockingReason }),
    ...(derivation.reason === "interrupted" &&
    activity.stoppedShort !== undefined &&
    activity.stoppedShort === turnStoppedShort("failed")
      ? { latestTurnFailed: true as const }
      : {}),
    ...(activity.unconfirmedPullRequestSteps === undefined
      ? {}
      : { unconfirmedPullRequestSteps: activity.unconfirmedPullRequestSteps }),
    followUp: entry.followUp,
    lastMeaningfulActivityAt: metadata.lastMeaningfulActivityAt,
    ...(outsideContent === undefined ? {} : { outsideContent }),
    ...(entry.thread.coordinatorThreadId === undefined
      ? {}
      : { coordinatorThreadId: entry.thread.coordinatorThreadId }),
    ...(entry.thread.coordinatorDirection === undefined
      ? {}
      : { directorThreadId: entry.thread.coordinatorDirection.coordinatorThreadId }),
    ...(finishedReceipt === undefined ? {} : { finishedReceipt }),
  };
}

function overlayCheckoutWorktree(
  worktree: CodeBoardCard["worktree"],
  checkout: CodeCheckoutIdentity | undefined,
): CodeBoardCard["worktree"] {
  if (worktree.kind === "available" || checkout === undefined) return worktree;
  if (checkout.availability !== "available") return worktree;
  return {
    kind: "available",
    checkoutId: checkout.id,
    path:
      checkout.kind === "managed-worktree"
        ? "Managed worktree"
        : checkout.kind === "plain-folder"
          ? "Folder"
          : checkout.kind === "remote-root"
            ? "Remote folder"
            : "Current checkout",
    head: checkout.head,
    ...(checkout.kind === "managed-worktree" ? { receiptId: checkout.ownershipReceiptId } : {}),
  };
}

function waitingReasonLabel(reason: CodeBoardCard["statusReason"]): string | undefined {
  switch (reason) {
    case "recovering":
      return "Catching up after a restart.";
    case "awaiting-input":
      return "Waiting for a decision or answer.";
    case "decision-pending":
      return "Asked you to decide how to continue.";
    case "interrupted":
      return "The last agent turn was interrupted.";
    default:
      return undefined;
  }
}

function matchesQuery(
  card: CodeBoardCard,
  query: CodeBoardQuery,
  appliedStatuses: readonly CodeBoardStatus[],
): boolean {
  if (!appliedStatuses.includes(card.status)) return false;
  if (query.projectIds !== undefined && !query.projectIds.includes(card.projectId)) return false;
  if (
    query.providerInstanceIds !== undefined &&
    !query.providerInstanceIds.includes(card.providerInstanceId)
  ) {
    return false;
  }
  if (query.deliveryTargets !== undefined && !query.deliveryTargets.includes(card.outcomeKind)) {
    return false;
  }
  if (!matchesPullRequest(card, query.pullRequest)) return false;
  if (!matchesChecks(card, query.checks)) return false;
  if (!matchesFollowUp(card, query.followUp)) return false;
  if (
    query.coordinatorThreadId !== undefined &&
    String(card.coordinatorThreadId ?? card.directorThreadId) !== String(query.coordinatorThreadId)
  ) {
    return false;
  }
  if (query.text !== undefined && !matchesText(card, query.text)) return false;
  return true;
}

function matchesPullRequest(card: CodeBoardCard, filter: CodeBoardQuery["pullRequest"]): boolean {
  if (filter === undefined || filter === "any") return true;
  const pr = card.linkedPullRequest;
  if (filter === "none") return pr.kind === "none";
  if (filter === "linked") return pr.kind === "linked";
  return pr.kind === "linked" && pr.state === filter;
}

function matchesChecks(card: CodeBoardCard, filter: CodeBoardQuery["checks"]): boolean {
  if (filter === undefined || filter === "any") return true;
  return card.checks.state === filter;
}

function matchesFollowUp(card: CodeBoardCard, filter: CodeBoardQuery["followUp"]): boolean {
  if (filter === undefined || filter === "any") return true;
  return filter === "only" ? card.followUp : !card.followUp;
}

function matchesText(card: CodeBoardCard, text: string): boolean {
  const needle = text.trim().toLowerCase();
  if (needle === "") return true;
  const haystacks = [card.title];
  if (card.worktree.kind === "available" && card.worktree.head.kind === "branch") {
    haystacks.push(card.worktree.head.name);
  }
  if (card.linkedPullRequest.kind === "linked") {
    haystacks.push(card.linkedPullRequest.headBranch);
    haystacks.push(card.linkedPullRequest.baseBranch);
  }
  return haystacks.some((value) => value.toLowerCase().includes(needle));
}

function activityMs(card: CodeBoardCard): number | null {
  if (card.lastMeaningfulActivityAt === null) return null;
  const parsed = Date.parse(card.lastMeaningfulActivityAt);
  return Number.isFinite(parsed) ? parsed : null;
}

import { turnStoppedShort } from "../checkout/checkoutBoardService";
import {
  decodeThreadWorkingDirectory,
  decodeWorkBoardView,
  MAX_WORK_BOARD_CARD_SUMMARY_BYTES,
  UtcTimestamp,
  type ProjectId,
  type ThreadBoardFinishedMark,
  type ThreadBoardPullRequestSummaries,
  type ThreadGoalStatus,
  type WorkBoardCard,
  type WorkBoardQuery,
  type WorkBoardStatus,
  type WorkBoardView,
  type ThreadWithFolderGrant,
  type ThreadId,
  type FolderTurnState,
} from "@octant/contracts";
import { Schema } from "effect";
import {
  compareThreadBoardActivityDescending,
  deriveThreadBoardStatus,
} from "@octant/domain/thread-board-policy";
import { threadActivityTime } from "@octant/domain/thread-completion-policy";
import { evaluateWorkDeliverySatisfaction } from "@octant/domain/work-delivery-policy";

const ALL_BOARD_STATUSES: readonly WorkBoardStatus[] = ["ready", "in-progress", "waiting", "done"];
const DEFAULT_WORKING_DIRECTORY = decodeThreadWorkingDirectory(".");
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

/**
 * A non-archived folder thread the board should resolve, plus the permission-
 * and projection-filtered context the card needs. Follow-up never influences
 * runtime status. Client unread is not a server card field.
 */
export interface FolderBoardThread {
  readonly thread: ThreadWithFolderGrant;
  readonly project: { readonly id: ProjectId; readonly name: string };
  readonly projectProjectionPresent: boolean;
  readonly bindingRevisionCurrent: boolean;
  readonly followUp: boolean;
  /** A coordinator only hands work out, so a turn that ended never leaves it Finished. */
  readonly withoutDelivery?: boolean;
}

export interface FolderBoardThreadSource {
  list(): readonly FolderBoardThread[] | Promise<readonly FolderBoardThread[]>;
}

export interface WorkBoardRuntimeActivity {
  readonly executing: boolean;
  readonly awaitingInput: boolean;
  readonly awaitingKind?: "approval" | "user-input";
  /** Only the agent's own harness ask waits, which archiving the thread withdraws. */
  readonly askEndsOnArchive?: true;
  readonly interrupted: boolean;
  /**
   * `awaitingInput` is only because the latest turn's status is `waiting`: no
   * request is open and no child waits. The sidebar then reads a usage-limit
   * stop as Limited rather than as waiting on the person.
   */
  readonly waitsOnTurnAlone?: true;
  readonly blockingReason?: string;
  /** Why the latest turn stopped short with nothing asked of the person, as on a checkout card. */
  readonly stoppedShort?: string;
  /** The latest finished turn closed by asking the person to decide; absent means none. */
  readonly decisionPending?: boolean;
  /**
   * The thread's own latest turn ran to its end. Absent when no turn ran here
   * (a fork's copied turns are its source's), when the turn failed, and when it
   * was stopped or cut off.
   */
  readonly latestTurnEnded?: true;
}

export interface WorkBoardRuntimeSource {
  observe(threadId: ThreadId): WorkBoardRuntimeActivity | Promise<WorkBoardRuntimeActivity>;
}

export interface WorkBoardEvidence {
  readonly artifacts: WorkBoardCard["artifacts"];
  readonly citations: WorkBoardCard["citations"];
  readonly goal: WorkBoardCard["goal"];
  readonly childRuns: WorkBoardCard["childRuns"];
  readonly activeRequest: WorkBoardCard["activeRequest"];
  readonly staleEvidence: boolean;
  readonly lastMeaningfulActivityAt: string | null;
}

export interface WorkBoardEvidenceSource {
  forThread(entry: FolderBoardThread): WorkBoardEvidence | Promise<WorkBoardEvidence>;
}

/**
 * Derive board activity from the thread's latest provider turn, a pending
 * request, the lead's own harness approval or question, and child-run activity.
 *
 * Only the latest turn speaks for provider activity. A newer turn supersedes
 * every older one, so a stale running or waiting row cannot pin an idle thread.
 * Child runs that are still queued, starting, or running keep the thread in
 * progress; a child waiting for input is an authoritative wait.
 */
export function boardRuntimeActivityFromTurnsAndSignals(input: {
  readonly turns: ReadonlyArray<{
    readonly status: FolderTurnState["status"];
    readonly failure?: FolderTurnState["failure"];
    readonly transcript: FolderTurnState["transcript"];
    readonly carriedFrom?: FolderTurnState["carriedFrom"];
  }>;
  readonly pendingRequest: boolean;
  readonly pendingRequestKind?: "approval" | "user-input";
  /**
   * The agent's own harness approval waits on the person, live or left behind
   * by a restart. It is the same wait a pending request is, so it parks the
   * thread exactly as a question does; a pending Work request still names the
   * wait when both are open.
   */
  readonly leadApprovalWaiting?: boolean;
  /**
   * The agent's own harness `ask-user` question blocks its turn on the
   * person. It parks the thread exactly as a pending Work question does; a
   * pending Work request, then the lead's approval, names the wait first.
   */
  readonly leadQuestionWaiting?: boolean;
  readonly childActive: number;
  readonly childWaiting: number;
}): WorkBoardRuntimeActivity {
  const pendingRequest =
    input.pendingRequest ||
    input.leadApprovalWaiting === true ||
    input.leadQuestionWaiting === true;
  const pendingRequestKind =
    input.pendingRequestKind ??
    (input.leadApprovalWaiting === true
      ? "approval"
      : input.leadQuestionWaiting === true
        ? "user-input"
        : undefined);
  const latest = input.turns.at(-1);
  const interrupted = latest !== undefined && turnInterrupted(latest);
  // A turn that asked for an approval or an answer keeps its `running` status
  // while the provider session waits, so the open request is what says the
  // turn is parked on the person rather than executing.
  const turnExecuting =
    latest !== undefined &&
    (latest.status === "accepted" || latest.status === "running") &&
    !pendingRequest;
  const turnWaiting = latest !== undefined && latest.status === "waiting" && !interrupted;
  const executing = turnExecuting || input.childActive > 0;
  const awaitingInput = pendingRequest || turnWaiting || input.childWaiting > 0;
  const latestTurnEnded =
    latest !== undefined &&
    latest.status === "completed" &&
    latest.carriedFrom === undefined &&
    !interrupted;
  const waiting = awaitingInput || interrupted;
  const stoppedShort =
    latest === undefined || pendingRequest || input.childWaiting > 0 || interrupted
      ? undefined
      : turnStoppedShort(latest.status);
  // Most rows have no wait details. Keep this hot path to its few fields
  // without constructing optional records.
  if (!waiting) {
    return latestTurnEnded
      ? { executing, awaitingInput, interrupted, latestTurnEnded }
      : stoppedShort === undefined
        ? { executing, awaitingInput, interrupted }
        : { executing, awaitingInput, interrupted, stoppedShort };
  }
  return {
    executing,
    awaitingInput,
    interrupted,
    ...(latestTurnEnded ? { latestTurnEnded } : {}),
    ...(stoppedShort === undefined ? {} : { stoppedShort }),
    ...(turnWaiting && !pendingRequest && input.childWaiting === 0
      ? { waitsOnTurnAlone: true as const }
      : {}),
    ...(awaitingInput && pendingRequestKind !== undefined
      ? { awaitingKind: pendingRequestKind }
      : {}),
    ...(pendingRequest && !input.pendingRequest ? { askEndsOnArchive: true as const } : {}),
    ...(!executing
      ? {
          blockingReason: awaitingInput
            ? "Waiting for a decision or answer."
            : "The last agent turn was interrupted.",
        }
      : {}),
  };
}

function turnInterrupted(turn: {
  readonly failure?: FolderTurnState["failure"];
  readonly transcript: FolderTurnState["transcript"];
}): boolean {
  if (turn.failure?.category === "interrupted") return true;
  return turn.transcript.some(
    (entry) => entry.role === "assistant" && entry.status === "interrupted",
  );
}

export interface WorkBoardPullRequestSource {
  forThread(): ThreadBoardPullRequestSummaries;
}

export interface FolderBoardServiceDependencies {
  readonly threads: FolderBoardThreadSource;
  readonly evidence: WorkBoardEvidenceSource;
  readonly runtime: WorkBoardRuntimeSource;
  readonly pullRequests?: WorkBoardPullRequestSource;
  /** Fresh finished-with-proof mark per thread; absent when none exists or stale. Never moves column. */
  readonly finishedReceipts?: {
    read(threadId: ThreadId): ThreadBoardFinishedMark | undefined;
  };
  readonly clock?: () => string;
}

/**
 * Resolves the shared, runtime-derived folder thread Board read model. It
 * composes rebuildable Work projections with live turn/request/child-run
 * activity and the domain status derivation to produce one ordered card per
 * non-archived folder thread that matches the active query.
 */
export class FolderBoardService {
  readonly #threads: FolderBoardThreadSource;
  readonly #evidence: WorkBoardEvidenceSource;
  readonly #runtime: WorkBoardRuntimeSource;
  readonly #pullRequests: WorkBoardPullRequestSource;
  readonly #finishedReceipts: FolderBoardServiceDependencies["finishedReceipts"];
  readonly #clock: () => string;

  constructor(dependencies: FolderBoardServiceDependencies) {
    this.#threads = dependencies.threads;
    this.#evidence = dependencies.evidence;
    this.#runtime = dependencies.runtime;
    this.#pullRequests = dependencies.pullRequests ?? {
      forThread: () => ({ items: [], hiddenCount: 0 }),
    };
    this.#finishedReceipts = dependencies.finishedReceipts;
    this.#clock = dependencies.clock ?? (() => new Date().toISOString());
  }

  async query(query: WorkBoardQuery): Promise<WorkBoardView> {
    const boardThreads = await this.#threads.list();
    const cards: WorkBoardCard[] = [];
    for (const entry of boardThreads) {
      if (entry.thread.lifecycle === "archived" || entry.thread.lifecycle === "deleted") continue;
      // A thread the person completed rests in its shelf until they reopen
      // it; the board is for work in play.
      if (entry.thread.completedAt !== undefined) continue;
      const evidence = await this.#evidence.forThread(entry);
      const activity = await this.#observeRuntime(entry.thread.id);
      const finishedReceipt = this.#finishedReceipts?.read(entry.thread.id);
      const pullRequestSummaries = this.#pullRequests.forThread();
      cards.push(buildCard(entry, evidence, activity, pullRequestSummaries, finishedReceipt));
    }

    const appliedStatuses = query.statuses ?? ALL_BOARD_STATUSES;
    const filtered = cards.filter((card) => matchesQuery(card, query, appliedStatuses));
    filtered.sort((a, b) =>
      compareThreadBoardActivityDescending(
        { lastMeaningfulActivityAtMs: activityMs(a) },
        { lastMeaningfulActivityAtMs: activityMs(b) },
      ),
    );

    return decodeWorkBoardView({
      version: 1,
      query: { ...query, statuses: [...appliedStatuses] },
      cards: filtered,
      generatedAt: this.#clock(),
    });
  }

  async #observeRuntime(threadId: ThreadId): Promise<WorkBoardRuntimeActivity> {
    try {
      return await this.#runtime.observe(threadId);
    } catch {
      return { executing: false, awaitingInput: false, interrupted: false };
    }
  }
}

function buildCard(
  entry: FolderBoardThread,
  evidence: WorkBoardEvidence,
  activity: WorkBoardRuntimeActivity,
  pullRequestSummaries: ThreadBoardPullRequestSummaries,
  finishedReceipt?: ThreadBoardFinishedMark,
): WorkBoardCard {
  const recovery = recoveryFrom(entry);
  const deliverySatisfaction = evaluateWorkDeliverySatisfaction({
    completionConfirmed: entry.thread.completionConfirmed === true,
    latestTurnEnded: entry.withoutDelivery !== true && activity.latestTurnEnded === true,
  });
  const derivation = deriveThreadBoardStatus({
    deliverySatisfaction,
    executing: activity.executing,
    awaitingInput: activity.awaitingInput && activity.stoppedShort === undefined,
    interrupted:
      activity.interrupted ||
      (activity.stoppedShort !== undefined && deliverySatisfaction !== "done"),
    decisionPending: activity.decisionPending === true,
    recovering: recovery.kind === "recovering",
  });
  const blockingReason =
    derivation.reason === "interrupted" && activity.stoppedShort !== undefined
      ? activity.stoppedShort
      : (activity.blockingReason ?? waitingReasonLabel(derivation.reason));
  // A pin, a rename, a snooze or an Undo of a Settle stamps `updatedAt` but is
  // not activity, so the card reads the thread's activity time as lists do.
  const lastActivity = latestTimestamp(
    threadActivityTime(entry.thread),
    evidence.lastMeaningfulActivityAt,
  );
  const workingDirectory = entry.thread.workingDirectory ?? DEFAULT_WORKING_DIRECTORY;
  return {
    threadId: entry.thread.id,
    projectId: entry.project.id,
    title: entry.thread.title,
    status: derivation.status,
    statusReason: derivation.reason,
    deliveryTarget: entry.thread.title,
    deliverySatisfaction,
    providerInstanceId: entry.thread.providerInstanceId,
    modelId: entry.thread.modelId,
    executing: activity.executing,
    binding: {
      kind: "bound",
      workingDirectory,
      ...(entry.thread.bindingRevisionId === undefined
        ? {}
        : { bindingRevisionId: entry.thread.bindingRevisionId }),
    },
    activeRequest: evidence.activeRequest,
    artifacts: evidence.artifacts,
    citations: evidence.citations,
    goal: evidence.goal,
    childRuns: evidence.childRuns,
    pullRequestSummaries,
    recovery,
    staleEvidence: evidence.staleEvidence,
    ...(blockingReason === undefined ? {} : { blockingReason }),
    followUp: entry.followUp,
    lastMeaningfulActivityAt: lastActivity === null ? null : decodeTimestamp(lastActivity),
    ...(finishedReceipt === undefined ? {} : { finishedReceipt }),
  };
}

function recoveryFrom(entry: FolderBoardThread): WorkBoardCard["recovery"] {
  const reasons: Array<"project-projection-missing" | "binding-revision-mismatch"> = [];
  if (!entry.projectProjectionPresent) reasons.push("project-projection-missing");
  if (!entry.bindingRevisionCurrent) reasons.push("binding-revision-mismatch");
  const first = reasons[0];
  if (first === undefined) return { kind: "ok" };
  return {
    kind: "recovering",
    reasons: [first, ...reasons.slice(1)],
  };
}

function waitingReasonLabel(reason: WorkBoardCard["statusReason"]): string | undefined {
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
  card: WorkBoardCard,
  query: WorkBoardQuery,
  appliedStatuses: readonly WorkBoardStatus[],
): boolean {
  if (!appliedStatuses.includes(card.status)) return false;
  if (query.projectIds !== undefined && !query.projectIds.includes(card.projectId)) return false;
  if (
    query.providerInstanceIds !== undefined &&
    !query.providerInstanceIds.includes(card.providerInstanceId)
  ) {
    return false;
  }
  if (!matchesFollowUp(card, query.followUp)) return false;
  if (!matchesPendingRequest(card, query.pendingRequest)) return false;
  if (query.text !== undefined && !matchesText(card, query.text)) return false;
  return true;
}

function matchesFollowUp(card: WorkBoardCard, filter: WorkBoardQuery["followUp"]): boolean {
  if (filter === undefined || filter === "any") return true;
  return filter === "only" ? card.followUp : !card.followUp;
}

function matchesPendingRequest(
  card: WorkBoardCard,
  filter: WorkBoardQuery["pendingRequest"],
): boolean {
  if (filter === undefined || filter === "any") return true;
  const pending = card.activeRequest.kind === "pending";
  return filter === "only" ? pending : !pending;
}

function matchesText(card: WorkBoardCard, text: string): boolean {
  const needle = text.trim().toLowerCase();
  if (needle === "") return true;
  const haystacks = [card.title, card.deliveryTarget];
  if (card.binding.kind === "bound") haystacks.push(card.binding.workingDirectory);
  if (card.goal.kind === "present") haystacks.push(card.goal.objective);
  if (card.activeRequest.kind === "pending") haystacks.push(card.activeRequest.summary);
  if (card.artifacts.latestDisplayName !== undefined) {
    haystacks.push(card.artifacts.latestDisplayName);
  }
  return haystacks.some((value) => value.toLowerCase().includes(needle));
}

function activityMs(card: WorkBoardCard): number | null {
  if (card.lastMeaningfulActivityAt === null) return null;
  const parsed = Date.parse(card.lastMeaningfulActivityAt);
  return Number.isFinite(parsed) ? parsed : null;
}

function latestTimestamp(left: string, right: string | null): string {
  if (right === null) return left;
  return left.localeCompare(right) >= 0 ? left : right;
}

export interface WorkBoardEvidenceFacts {
  readonly turns: ReadonlyArray<{ readonly updatedAt: string }>;
  readonly pendingRequests: ReadonlyArray<{
    readonly status: string;
    readonly requestedAt: string;
    readonly detail:
      | { readonly kind: "approval"; readonly action: string }
      | { readonly kind: "user-input"; readonly prompt: string };
  }>;
  readonly artifacts: ReadonlyArray<{ readonly displayName: string; readonly sequence: number }>;
  readonly citations: ReadonlyArray<{ readonly availability: string }>;
  readonly goal: {
    readonly status: ThreadGoalStatus;
    readonly objective: string;
    readonly updatedAt: string;
  } | null;
  readonly childRuns: ReadonlyArray<{
    readonly lifecycleStatus: string;
    readonly task: string;
    readonly updatedAt: string;
    readonly resultAcknowledgement: { readonly required: boolean; readonly acknowledged: boolean };
  }>;
}

/**
 * Compose Work-specific card facts from rebuildable projections. Unread is
 * never a server card field; follow-up is supplied by the thread source.
 */
export function composeWorkBoardEvidence(facts: WorkBoardEvidenceFacts): WorkBoardEvidence {
  const pending = facts.pendingRequests.find((request) => request.status === "pending");
  const artifacts = [...facts.artifacts].sort((left, right) => right.sequence - left.sequence);
  const latestArtifact = artifacts[0];
  const latestDisplayName =
    latestArtifact === undefined ? undefined : clipWorkBoardSummary(latestArtifact.displayName);
  let citationCount = 0;
  let staleCount = 0;
  for (const source of facts.citations) {
    citationCount += 1;
    if (source.availability === "stale") staleCount += 1;
  }
  let childActive = 0;
  let childCompleted = 0;
  let childFailed = 0;
  let unacknowledgedResults = 0;
  let latestChild: { readonly task: string; readonly updatedAt: string } | undefined;
  for (const run of facts.childRuns) {
    if (
      run.lifecycleStatus === "queued" ||
      run.lifecycleStatus === "starting" ||
      run.lifecycleStatus === "running" ||
      run.lifecycleStatus === "waiting"
    ) {
      childActive += 1;
    } else if (run.lifecycleStatus === "completed") {
      childCompleted += 1;
    } else if (run.lifecycleStatus === "failed") {
      childFailed += 1;
    }
    if (
      (run.lifecycleStatus === "completed" || run.lifecycleStatus === "failed") &&
      run.resultAcknowledgement.required &&
      !run.resultAcknowledgement.acknowledged
    ) {
      unacknowledgedResults += 1;
    }
    if (latestChild === undefined || run.updatedAt >= latestChild.updatedAt) {
      latestChild = { task: run.task, updatedAt: run.updatedAt };
    }
  }
  const timestamps = [
    ...facts.turns.map((turn) => turn.updatedAt),
    ...facts.pendingRequests.map((request) => request.requestedAt),
    ...(facts.goal === null ? [] : [facts.goal.updatedAt]),
    ...(latestChild === undefined ? [] : [latestChild.updatedAt]),
  ];
  let lastMeaningfulActivityAt: string | null = null;
  for (const stamp of timestamps) {
    lastMeaningfulActivityAt =
      lastMeaningfulActivityAt === null ? stamp : latestTimestamp(stamp, lastMeaningfulActivityAt);
  }
  const goalObjective =
    facts.goal === null ? undefined : clipWorkBoardSummary(facts.goal.objective);
  const latestSummary =
    latestChild === undefined ? undefined : clipWorkBoardSummary(latestChild.task);
  const requestSummary =
    pending === undefined
      ? undefined
      : clipWorkBoardSummary(
          pending.detail.kind === "approval" ? pending.detail.action : pending.detail.prompt,
        );
  return {
    artifacts: {
      count: artifacts.length,
      ...(latestDisplayName === undefined ? {} : { latestDisplayName }),
    },
    citations: { count: citationCount, staleCount },
    goal:
      facts.goal === null || goalObjective === undefined
        ? { kind: "none" }
        : {
            kind: "present",
            status: facts.goal.status,
            objective: goalObjective,
          },
    childRuns: {
      active: childActive,
      completed: childCompleted,
      failed: childFailed,
      unacknowledgedResults,
      ...(latestSummary === undefined ? {} : { latestSummary }),
    },
    activeRequest:
      pending === undefined
        ? { kind: "none" }
        : {
            kind: "pending",
            requestKind: pending.detail.kind,
            summary: requestSummary ?? "Pending request",
          },
    staleEvidence: staleCount > 0,
    lastMeaningfulActivityAt,
  };
}

const summaryEncoder = new TextEncoder();

export function clipWorkBoardSummary(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  if (summaryEncoder.encode(trimmed).byteLength <= MAX_WORK_BOARD_CARD_SUMMARY_BYTES) {
    return trimmed;
  }
  let end = trimmed.length;
  while (
    end > 0 &&
    summaryEncoder.encode(trimmed.slice(0, end)).byteLength > MAX_WORK_BOARD_CARD_SUMMARY_BYTES
  ) {
    end -= 1;
  }
  const clipped = trimmed.slice(0, end).trim();
  return clipped === "" ? undefined : clipped;
}

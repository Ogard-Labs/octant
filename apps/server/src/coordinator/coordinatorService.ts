import { isDeepStrictEqual } from "node:util";
import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import { createHash } from "node:crypto";
import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  AGENT_MESSAGE_EVENT_NAMES,
  AggregateId,
  decodeAgentMessageSent,
  decodeCheckoutThreadCommand,
  decodeThreadId,
  decodeThreadWithCheckout,
  decodeCoordinatorStartInput,
  decodeCoordinatorWorkerEscalationInput,
  decodeUtcTimestamp,
  MAX_CHECKOUT_THREAD_TITLE_LENGTH,
  SIBLING_THREAD_EVENT_NAMES,
  type AggregateVersion,
  type ApprovedPlannerWorkCreation,
  type CheckoutPlannerThreadCreation,
  type CheckoutThreadCommand,
  type CheckoutThreadCommandResult,
  type CodePlannerProposalRefusalReason,
  type CodePlannerWorkProposal,
  type CheckoutSettings,
  type ThreadWithCheckout,
  type ThreadId,
  type CoordinatorAutomaticRoutingRecord,
  type CoordinatorBounds,
  type CoordinatorChange,
  type CoordinatorDirectionRefusal,
  type CoordinatorChangeEffect,
  type CoordinatorChangePreviewed,
  type CoordinatorPlaces,
  type CoordinatorScope,
  type CoordinatorDoneWhen,
  type CoordinatorDoneWhenConditionEvidence,
  type CoordinatorDoneWhenItem,
  type CoordinatorFallbackCommand,
  type CoordinatorFallbackOutcome,
  type CoordinatorFallbackReview,
  type CoordinatorStartInput,
  type CoordinatorStartingChoice,
  type CoordinatorChoices,
  type CoordinatorWorkerChoice,
  type CoordinatorWorkerEscalationInput,
  type CoordinatorWorkerRole,
  type CoordinatorWorkerRoleName,
  type CoordinatorWorkerSize,
  type CoordinatorWorkerState,
  type CoordinatorWorkerTask,
  type CoordinatorWorkspaceGraphSnapshot,
  type MessageSender,
  type NativeHarnessSlotCandidate,
  type Project,
  type ProjectId,
  type ProjectWorkingFolderId,
  type ProviderExecutionPolicy,
  type ProviderInstanceId,
  type ProviderModelId,
  type ProviderModelOption,
  type ProviderModelOptionValues,
  type EventActor,
  type SiblingThreadState,
  type WindowId,
  type WorkerWake,
} from "@octant/contracts";
import { Schema } from "effect";
import type { PlaybookRun } from "@octant/contracts/playbook";
import type { ReviewFlow, ReviewFlowsDocument } from "@octant/contracts/review-flows";
import {
  buildCoordinatorDependencyGraph,
  chooseWorkerModel,
  coordinatorAutoReviewFor,
  coordinatorChoicesInForce,
  coordinatorDoneWhenItemKey,
  coordinatorDoneWhenKey,
  coordinatorDoneWhenPullRequestKey,
  coordinatorDoneWhenWakePrompt,
  coordinatorModelRefusal,
  coordinatorNoticeFor,
  coordinatorProjectClosed,
  coordinatorRuleProjects,
  coordinatorPlaces,
  coordinatorScopeProjects,
  coordinatorDirectionRefusal,
  putUnderCoordinator,
  standingDirector,
  nextCoordinatorScope,
  placesHold,
  coordinatorSpansProjects,
  coordinatorStartingFor,
  crossProjectThreadsOpen,
  directedByCoordinator,
  directorOf,
  decideCoordinatorDestination,
  decideCoordinatorStart,
  decideMessageWake,
  describeWorkerCandidateRejection,
  effectiveWorkerRoleSlot,
  evaluateCoordinatorDoneWhen,
  evaluateFirstTurnFallbackEligibility,
  formatCoordinatorEvidenceFacts,
  matchPullRequestCheckEvidence,
  MAX_OPEN_WORKER_ESCALATIONS,
  nextCoordinatorDoneWhenCheck,
  nextWorkerFallback,
  parseAnySiblingThreadReference,
  readsAsCoordinator,
  redactCoordinatorGraphForViewer,
  requestedWorkerRole,
  resolveOrchestrationModelOptionValues,
  resolveProviderInstanceIdentifier,
  resolveWorktreeSettingsForProject,
  summarizeEarlierSpend,
  validateCoordinatorAfter,
  validateCoordinatorProposalConfig,
  WORKER_ROLE_CALL_NAMES,
  WORKER_ROLE_NAMES,
  WORKER_ROLE_ORDER,
  workerBelongsToCoordinator,
  workerChangeWouldWake,
  workerClockTime,
  workerEscalationAsksFirst,
  workerModelHandles,
  workerRoleAbove,
  workerRolesConfigured,
  folderThreadAccessOfPosture,
  type CoordinatorDestinationDecision,
  type CoordinatorDoneWhenEvaluation,
  type CoordinatorDoneWhenPullRequestFact,
  type CoordinatorDoneWhenScheduleState,
  type CoordinatorDoneWhenThreadFact,
  type CoordinatorEvidenceFacts,
  type CoordinatorReach,
  type CoordinatorScopeModel,
  type CoordinatorScopeProjectFacts,
  type MessageWakeDefaults,
  type CoordinatorAfterEnded,
  type CoordinatorAfterWorkerFact,
  type OfferedProviderModels,
  type RecordedProposalGraphInput,
  type RecordedStagedStartGraphInput,
  type RecordedWorkerGraphInput,
  type WorkerCandidateVerdict,
  type WorkerChoiceRequest,
  type WorkerModelChoice,
  type WorkerRoles,
  type WorkerSpendInput,
} from "@octant/domain";
import { readableModelId } from "@octant/domain/readable-model-id";
import { agentThreadMessageWakePrompt } from "@octant/domain/agent-thread-message";
import { deriveDeliveryBranch } from "@octant/domain/code-worktree-naming";
import {
  findReviewFlow,
  REVIEW_FLOW_START_UNAVAILABLE_MESSAGES,
  reviewFlowBuildRole,
  reviewFlowsOffForProject,
  reviewFlowStartUnavailable,
} from "@octant/domain/review-flows-policy";
import type { EventEnvelope } from "@octant/contracts";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { coordinatorSender, workerWake } from "../messageSender/messageSender";
import {
  approvedWorkingFolderChoices,
  approvedWorkingFolderId,
  approvedWorkingFolderRoot,
} from "../approvedWorkingFolders";
import { projectDeliveryTarget } from "../checkout/projectDeliveryTarget";
import type { InheritedExternalContentMark } from "../context/inheritedExternalContentMark";
import { CODE_OPERATION_EVENT_RECORDED } from "../checkout/codeOperationEventStore";
import { THREAD_MESSAGE_QUEUE_CHANGED } from "../messageQueue/threadMessageQueuePersistence";
import { THREAD_MESSAGE_STEERED } from "../messageQueue/threadMessageSteeredRecord";
import {
  LINKED_WORKER_GUIDANCE,
  type LinkedPlacement,
  type LinkedWorkerChange,
  type LinkedWorkerPort,
} from "./linkedWorkers";
import { ASSIGNMENT_MODEL_REFUSAL } from "../threadModelRule";
import { clampBoundedText, optionalBoundedText } from "./boundedText";
import type { CoordinatorCounts } from "./coordinatorCountStore";
import { END_TURN_GUIDANCE } from "./coordinatorGuidance";
import { OwedWakes } from "./owedWakes";
import type {
  CoordinatorEscalations,
  CoordinatorEscalationSettled,
  EscalationWords,
  OpenCoordinatorEscalation,
} from "./coordinatorEscalationJournal";
import type {
  CoordinatorAutomaticStartRecorded,
  CoordinatorStagedStartRecord,
  CoordinatorStagedStarts,
  QueuedCoordinatorStart,
} from "./coordinatorStagedJournal";
import { queuedStartsStanding } from "./coordinatorStagedJournal";
import type { CoordinatorScopeOrigins, ScopedWork } from "./coordinatorScopeOrigins";
import type {
  CoordinatorWorkerTakenBack,
  CoordinatorWakes,
  OpenCoordinatorWake,
} from "./coordinatorWakeJournal";
import { describeWorkerOutcome, workerOutcome, type CoordinatorTurn } from "./workerOutcome";
import {
  CoordinatorVoiceBriefingController,
  type CoordinatorVoiceDispatchPort,
} from "./coordinatorVoiceBriefing";
import type { CoordinatorVoiceEvidenceItem } from "@octant/domain";
import type { CoordinatorCandidateFacts, WorkerModelRef } from "./coordinatorWorkerFacts";

/** The roster names at most this many workers, most recently changed first. */
export const MAX_COORDINATOR_ROSTER_ROWS = 32;
/** The role card's track record counts this coordinator's most recent workers. */
export const COORDINATOR_TRACK_RECORD_WORKERS = 20;
/** A worker's first turn is watched this long for a failure before any work. */
const FIRST_TURN_WATCH_MS = 15 * 60_000;
/** Stopped turns remembered so one stop moves a worker once; the walk itself only goes forward. */
const MAX_REMEMBERED_STOPS = 512;
const HOUR_MS = 60 * 60_000;

interface CoordinatorStartCall {
  readonly linked?: LinkedPlacement;
  readonly assignmentId?: string;
  readonly callerThreadId: string;
  readonly windowId: WindowId;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly profileAllowsStart: boolean;
  /** The origin of the turn that starts it, which the worker's first turn copies. */
  readonly scopeOrigin?: CoordinatorScopeOrigin | undefined;
}

/** What the coordinator service reads and does through the host. */
export interface CoordinatorServicePorts {
  readonly linkedWorkers?: () => LinkedWorkerPort | undefined;
  readonly readAssignmentProposal?: (id: string) => CodePlannerWorkProposal | undefined;
  readonly readProposals?: (projectId: ProjectId) => ReadonlyArray<{
    readonly proposal: CodePlannerWorkProposal;
    readonly proposalVersion: number;
  }>;
  readonly workerPendingRequests?: (workerThreadId: string) => ReadonlyArray<{
    readonly requestKey: string;
    readonly kind: "permission" | "question" | "escalation";
    readonly summary: string;
  }>;
  readonly workerSpend?: (
    workerIds: ReadonlyArray<string>,
  ) => ReadonlyMap<string, WorkerSpendInput>;
  readonly spendCeilingAvailable?: (input: {
    readonly projectId: ProjectId;
    readonly threadId: ThreadId;
  }) => { readonly ok: true } | { readonly ok: false; readonly message: string };
  /**
   * Tells the planner that the worker of a queued proposal now exists, so the
   * proposal reads as confirmed with its thread instead of queued for ever.
   */
  readonly proposalStarted?: (proposalId: string, workerThreadId: string) => void;
  readonly workerPullRequestHead?: (workerThreadId: string) =>
    | {
        readonly repositoryOwner: string;
        readonly repositoryName: string;
        readonly number: number;
        readonly state: "open" | "draft" | "merged" | "closed";
        readonly checks?: "passing" | "pending" | "failing" | "unknown";
        readonly headSha?: string;
        readonly checksHeadSha?: string;
      }
    | undefined;
  readonly isProjectConversation?: (thread: ThreadWithCheckout) => boolean;
  readonly readThread: (threadId: string) => ThreadWithCheckout | undefined;
  /** Includes coordinators, designated planners and all workers, even archived workers. */
  readonly readThreads: () => ReadonlyArray<ThreadWithCheckout>;
  /**
   * All non-archived checkout threads of one Project, used by the lasting Project
   * conversation to report Project-wide work without widening authority over
   * other coordinators' workers. Falls back to `readThreads()` when absent.
   */
  readonly readProjectThreads?: (projectId: ProjectId) => ReadonlyArray<ThreadWithCheckout>;
  /**
   * Closed-set host facts (cached PR/check status and changed-file counts) for
   * roster and notice lines. Never carries titles or agent-written text.
   */
  readonly threadEvidence?: (
    threads: ReadonlyArray<ThreadWithCheckout>,
  ) => ReadonlyMap<string, CoordinatorEvidenceFacts>;
  /**
   * Live branch-relative commit count ahead of the worker's starting commit or
   * base branch, consulted only when opt-in automatic review evaluates a worker
   * whose cached evidence shows a clean working tree and no open pull request.
   */
  readonly workerCommittedAhead?: (
    worker: ThreadWithCheckout,
  ) => Promise<number | undefined> | number | undefined;
  readonly readProject: (projectId: ProjectId) => Project | undefined;
  /**
   * Whether a Project's provider rule admits a model. Read only for a
   * coordinator that spans Projects; absent, it admits none, so nothing
   * crosses Projects on a host that cannot tell.
   */
  readonly isModelAllowed?: (project: Project, model: WorkerModelRef) => boolean;
  readonly readSettings: () => CheckoutSettings | undefined;
  /**
   * Whether a thread is its Project's designated planner, as the designation
   * reads now. The planner reads as a coordinator whose starts always need
   * approval, derived here so no journaled thread record changes.
   */
  readonly isDesignatedPlanner: (threadId: string) => boolean;
  /** Whether a thread is marked as having read outside content, as its mark reads now. */
  readonly isMarked: (threadId: string) => boolean;
  /**
   * Strict as the host resolves it for a thread now. Under it a marked
   * coordinator's workers never start at Full access and a coordinator's own
   * turn is read-only; absent, every thread reads as Strict.
   */
  readonly isStrict?: (threadId: string) => boolean;
  /** Both observations come from one read of the thread's projected work. */
  readonly threadActivity: (threadId: string) => {
    readonly state: "working" | "waiting-for-person" | "idle" | undefined;
    readonly latestTurn: CoordinatorTurn | undefined;
    /** Excludes rewound turns from the roster without restarting wake accounting. */
    readonly latestVisibleTurn?: () => CoordinatorTurn | undefined;
  };
  /** Whether a provider instance this host knows exists, for a named worker provider. */
  readonly providerKnown: (providerInstanceId: string) => boolean;
  /** Live provider instances and models, used to resolve account display names such as "Claude Aurora". */
  readonly providerModels?: () => ReadonlyArray<OfferedProviderModels>;
  /** Declared options of one model, used to validate `reasoning` and `options` on `start`. */
  readonly readModelOptions?: (
    providerInstanceId: string,
    modelId: string,
  ) => ReadonlyArray<ProviderModelOption> | undefined;
  /** The ordinary Code command path, with host-only execution context. */
  readonly executeCode: (
    windowId: WindowId,
    command: CheckoutThreadCommand,
    executionContext: {
      readonly inheritedMark?: InheritedExternalContentMark;
      readonly coordinatorThreadId?: ThreadId;
      /** How the host chose the worker's model; journaled on its record. */
      readonly coordinatorChoice?: CoordinatorWorkerChoice;
      /** The review flow the start named; journaled on the worker's record. */
      readonly coordinatorFlow?: string;
      /** Recorded sibling worker prerequisites this worker waited on or started after. */
      readonly coordinatorAfter?: ReadonlyArray<ThreadId>;
      /** Why the worker is no longer wanted, read again as its thread is recorded. */
      readonly creationRefusal?: () => string | undefined;
    },
  ) => Promise<CheckoutThreadCommandResult>;
  /**
   * The review flows as Settings has them now. Absent, the host has none and
   * a `start` that names one is answered `flow-unknown`.
   */
  readonly readReviewFlows?: () => ReviewFlowsDocument;
  /**
   * Settings' model roles and this Project's own choice. Absent, or with no
   * Builder model, workers start on the coordinator's own model as before.
   */
  readonly readRoles?: (projectId: ProjectId) => WorkerRoles;
  /** What the host knows about one role model for a worker in this Project. */
  readonly candidateFacts?: (project: Project, model: WorkerModelRef) => CoordinatorCandidateFacts;
  /**
   * Whether Sees images can describe an image for this Project now, on the
   * same rules a described attachment and `look` use. Absent, the role's
   * list is judged from the candidate facts alone.
   */
  readonly seesImagesAvailable?: (project: Project) => boolean;
  /** Records a provider as down for the next starts (its first request failed). */
  readonly markProviderDown?: (providerInstanceId: string) => void;
  /**
   * Moves a worker to another model as the host (never as the person), with
   * the choice that explains it, through the ordinary provider change.
   */
  readonly moveWorkerToModel?: (
    worker: ThreadWithCheckout,
    model: WorkerModelRef,
    choice: CoordinatorWorkerChoice,
    /** The person whose approval moves the worker. Absent, the host moves it. */
    approvedBy?: EventActor,
    /**
     * Set when the move puts a worker back on the model a fallback moved it
     * from. It carries the model options the worker had there. A return is
     * not a new choice of model, so it is not refused because that provider
     * is still down.
     */
    back?: { readonly modelOptionValues?: ProviderModelOptionValues | undefined },
  ) => Promise<"moved" | "refused">;
  /**
   * Whether a worker's first turn failed for availability before any output
   * or tool call, so starting it on the next model is still the start.
   */
  readonly firstTurnFailedBeforeWork?: (workerId: string, operationId: string) => boolean;
  /**
   * Starts one agent-initiated host turn on a thread with this prompt, through
   * the ordinary turn admission; answers the turn's id, or why it did not start.
   * `sender` is who the turn's row names; it grants the turn nothing.
   */
  readonly startHostTurn: (
    threadId: ThreadId,
    prompt: string,
    sender: MessageSender,
    /** The origin of what caused the turn, copied. Absent, it holds no scope. */
    scopeOrigin?: CoordinatorScopeOrigin,
  ) => Promise<
    | { readonly status: "started"; readonly operationId: string }
    | { readonly status: "refused"; readonly message: string }
  >;
  /** The origin a turn was recorded with; nothing when it holds no scope. */
  /** Whether the thread's journal has a turn, whatever became of it since. */
  readonly turnOnRecord?: (threadId: string) => boolean;
  readonly scopeOriginOfTurn?: (operationId: string) => CoordinatorScopeOrigin | undefined;
  /** When a turn began and whether a person started it. Unknown counts as neither. */
  readonly turnBegan?: (
    operationId: string,
  ) => { readonly at: string; readonly byPerson: boolean } | undefined;
  /** The standing of the person or device behind this window. */
  readonly scopeOriginOfWindow?: (windowId: WindowId) => CoordinatorScopeOrigin | undefined;
  /** Whether an origin still holds the scope: a device's does while it stays paired at Full. */
  readonly scopeOriginStands?: (origin: CoordinatorScopeOrigin) => boolean;
  /** Where work that has no turn of its own came from. */
  readonly scopeOrigins?: CoordinatorScopeOrigins;
  /** Records a Propose for approval start as a planner proposal from this coordinator. */
  readonly propose: (
    coordinatorThreadId: ThreadId,
    draft: { readonly title: string; readonly intent: string },
    workerOptions: {
      readonly providerInstanceId?: string;
      readonly modelId?: string;
      readonly modelOptionValues?: ProviderModelOptionValues;
      readonly executionPolicy: string;
      readonly choice?: CoordinatorWorkerChoice;
      readonly modelName?: string;
      readonly needsImages?: true;
      readonly reviewedProviderKind?: string;
      readonly reviews?: string;
      readonly role?: CoordinatorWorkerRoleName;
      readonly risk?: "high";
      /** The review flow the start named, by the name Settings holds for it. */
      readonly flow?: string;
      /** Earlier sibling workers or pending proposals of the same coordinator this start depends on. */
      readonly after?: ReadonlyArray<string>;
      /** When true with one `after` worker, branch from that settled worker's branch. */
      readonly baseFromDependency?: true;
      readonly task?: CoordinatorWorkerTask;
      readonly size?: CoordinatorWorkerSize;
      readonly branchBase?: string;
      readonly destinationFolder?: string;
      readonly fixedWorkerLevel?: true;
    },
    assignmentId?: string,
    /** The Project the work goes to; absent is the coordinator's own. */
    destinationId?: ProjectId,
  ) =>
    | { readonly status: "proposed"; readonly proposalId: string }
    | { readonly status: "refused"; readonly message: string };
  /**
   * Puts a proposal on hold for the person, and takes one they approved back
   * to undecided. Answers false when it is decided, started or starting.
   */
  readonly holdProposal?: (
    proposalId: string,
    reason: string,
    actor: EventActor | undefined,
  ) => boolean;
  /** Confirms a proposal whose worker exists though the approval was cut off. Host-only. */
  readonly recoverApproval?: (proposalId: string) => void;
  /** Every proposal whose approval is on record as making its worker, in any Project. */
  readonly unsettledApprovals?: () => ReadonlyArray<string>;
  /**
   * How a proposal's coordinator ended after the approval that is making its
   * worker was saved, though it may work again now.
   */
  readonly coordinatorEndedSinceApproval?: (
    proposalId: string,
  ) => "archived" | "done" | "stopped" | undefined;
  /** Runs several journal writes as one unit. Absent, each stands alone. */
  readonly inUnit?: (body: () => void) => void;
  /** Start, wake, and hop counts in host storage, so a restart keeps the bounds. */
  readonly counts: CoordinatorCounts;
  /** The journal record of each wake, so a restart finds one that never started its turn. */
  readonly wakes?: CoordinatorWakes;
  /** Durable queue of coordinator starts waiting on `after` prerequisites. */
  readonly stagedStarts?: CoordinatorStagedStarts;
  /** The journal record of each worker request, so an unanswered one outlives a restart. */
  readonly escalations?: CoordinatorEscalations;
  /**
   * The messages in a thread's queue: when each was written, and the turn it
   * starts once one is chosen. A turn started from the queue has an id of its
   * own, so this is what ties it to the words it carries.
   */
  readonly queuedMessages?: (threadId: string) => ReadonlyArray<QueuedThreadMessage>;
  /** Whether a message that left the queue reached the thread rather than being removed. */
  readonly queuedMessageReached?: (messageId: string) => boolean;
  /**
   * An answer waiting in a worker's queue was removed, held or let go, so what
   * asks the person may have changed though no request was recorded.
   */
  readonly onAnswerMoved?: () => void;
  /**
   * Delivers a worker's escalation summary/options to its coordinator through
   * the ordinary outside-content-marked messaging path.
   */
  readonly sendEscalationMessage?: (input: {
    readonly fromThreadId: string;
    readonly toThreadId: string;
    readonly text: string;
    readonly scopeOrigin: CoordinatorScopeOrigin | undefined;
  }) =>
    | Promise<
        | { readonly status: "sent" }
        | { readonly status: "refused"; readonly reason?: string; readonly message: string }
        | void
      >
    | { readonly status: "sent" }
    | { readonly status: "refused"; readonly reason?: string; readonly message: string }
    | void;
  /** Window scope used when opt-in automatic cross-provider review dispatches a Reviewer worker. */
  readonly autoReviewWindowId?: WindowId;
  /**
   * Project-scoped host admission window used when durably queued staged starts
   * dispatch later (after the originating window may have switched Projects).
   */
  readonly hostDispatchWindowId?: WindowId;
  readonly uuid: () => string;
  readonly now: () => number;
  /** Settings' message-wake bounds for a thread no coordinator bounded, read at each wake. */
  readonly messageWakeDefaults?: () => MessageWakeDefaults;
  /**
   * Closed-set pull request status read for a coordinator's host-checked
   * done-when condition (merge state and optional required checks).
   */
  readonly observePullRequest?: (
    target: {
      /**
       * The Project of the worker the pull request belongs to, else the
       * coordinator's: its repository's host names the forge.
       */
      readonly projectId: ThreadWithCheckout["projectId"];
      readonly repositoryOwner: string;
      readonly repositoryName: string;
      readonly number: number;
    },
    options: { readonly requiredChecks: boolean },
  ) => Promise<CoordinatorDoneWhenPullRequestFact>;
  /** Backoff bounds for done-when checks; absent uses the domain defaults. */
  readonly doneWhenSchedule?: {
    readonly initialDelayMs: number;
    readonly maxDelayMs: number;
  };
  readonly onError?: (message: string, error: unknown) => void;
  /** The coordinator's playbook runs, for its turn context and its wakes. */
  readonly playbooks?: CoordinatorPlaybookPort;
}

/**
 * What the coordinator reads of its playbook runs. A run changes without the
 * coordinator when a helper's output is accepted, the person answers, stops
 * or withdraws, a deadline passes, or the host restarts; those threads wait
 * in `changedThreads` until a sweep wakes them or finds them no longer
 * coordinating.
 */
export interface CoordinatorPlaybookPort {
  readonly liveRunsOf: (threadId: string) => ReadonlyArray<PlaybookRun>;
  readonly playbookCount: (projectId: string) => number;
  readonly changedThreads: () => ReadonlyArray<string>;
  readonly settleChanged: (threadId: string) => void;
  /** The least origin of the thread's changed runs, which their wake copies. */
  readonly changeOrigin?: (threadId: string) => CoordinatorScopeOrigin | undefined;
}

type ToolAnswer = { readonly result: unknown; readonly isError: boolean };

type PendingNotice = NonNullable<OpenCoordinatorWake["notice"]>;

/** One line of news for the coordinator's next turn. */
interface RosterAlert {
  readonly line: string;
  /** It names another Project, or may, so a turn without the scope does not hear it. */
  readonly elsewhere: boolean;
  /** The thread the line says was taken back, which stands on record until it is told. */
  readonly takenBack?: string;
}

function takenBackAlert({ workerThreadId, projectId }: CoordinatorWorkerTakenBack): RosterAlert {
  return {
    line: `- ${workerThreadId}@${projectId} was taken back by the person; you no longer direct it`,
    elsewhere: false,
    takenBack: workerThreadId,
  };
}

interface UnmetDoneWhenItem {
  readonly item: CoordinatorDoneWhenItem;
  readonly line: string;
}

type DoneWhenEvaluation = CoordinatorDoneWhenEvaluation & {
  readonly items: ReadonlyArray<UnmetDoneWhenItem>;
};

interface OwedWorkerWake {
  readonly worker: string;
  /** The hop count of the turn that caused the change. */
  readonly hop: number;
  readonly notice?: PendingNotice;
  readonly linked?: LinkedWorkerChange;
  /** The origin of the turn or act behind the change, which the wake copies. */
  readonly scopeOrigin?: CoordinatorScopeOrigin | undefined;
}

/**
 * Whether a thread is this coordinator's worker, wherever the person lets the
 * coordinator work. Every reader asks here, so none keeps a rule of its own.
 */
function isOwnWorker(
  thread: ThreadWithCheckout | undefined,
  coordinator: ThreadWithCheckout,
): thread is ThreadWithCheckout {
  return thread !== undefined && workerBelongsToCoordinator(thread, coordinator);
}

/** Whether the coordinator directs a thread now: it started it, or a person put it there. */
function isDirectedBy(
  thread: ThreadWithCheckout | undefined,
  coordinator: ThreadWithCheckout,
): thread is ThreadWithCheckout {
  return thread !== undefined && directedByCoordinator(thread, coordinator);
}

/** The direction a thread has from a person's choice; a worker has none. */
function chosenDirection(
  thread: ThreadWithCheckout | undefined,
): ThreadWithCheckout["coordinatorDirection"] {
  return thread?.coordinatorThreadId === undefined ? thread?.coordinatorDirection : undefined;
}

/** Whether something happened under the direction a thread has now, and not before it. */
function underDirection(thread: ThreadWithCheckout | undefined, at: string): boolean {
  const direction = chosenDirection(thread);
  return direction === undefined || Date.parse(at) >= Date.parse(String(direction.since));
}

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const WORK_AT_HOME =
  "The host places only work for another Project. Reload and review this proposal again.";
const REMOVED_REASON = "You removed this place from the coordinator before the work started.";
const LOST_ORIGIN_REASON =
  "The device this work came from no longer has Full access, so it starts nothing outside the coordinator's own Project folder.";
const STOPPED_REASON = "You stopped the coordinator before the work started.";
const DONE_REASON = "The coordinator was marked Done before the work started.";
const ARCHIVED_REASON = "The coordinator was archived before the work started.";
const ENDED_REASONS = { archived: ARCHIVED_REASON, done: DONE_REASON, stopped: STOPPED_REASON };

/** Work whose worker the host is making now. No thread stands for it yet. */
interface WorkBeingMade {
  readonly coordinatorId: string;
  readonly projectId: ProjectId;
  readonly folderId: string | undefined;
  readonly title: string;
  /** What the person knows it by: its proposal, or the queued start or worker it will be. */
  readonly subjectId: string;
  /** The id its worker gets. */
  readonly threadId: string;
  readonly approved: boolean;
  /** Whether a last look can still stop it before its worker is recorded. */
  readonly guarded: boolean;
  /** Why the person's change ended it, set as that change is saved. */
  overtaken: string | undefined;
}

/** What a scope change or a Stop does, worked out before anything is written. */
export type CoordinatorChangePlan =
  | { readonly status: "refused"; readonly message: string }
  | {
      readonly status: "ready";
      /** The record to save; nothing when the coordinator works at home alone. */
      readonly scope: CoordinatorScope | undefined;
      readonly preview: CoordinatorChangePreviewed;
      /** Holds and cancels the queued work, in the unit that saves the thread. */
      readonly apply: (actor: EventActor | undefined) => void;
    };

/** Why an item of a done-when condition cannot count from where its thread is. */
const DONE_WHEN_PLACE_REASON = {
  missing: "Thread is no longer in this Project.",
  outside: "In a Project outside the current scope, so it does not count.",
  closed: "In a Project that is closed to this coordinator, so it does not count.",
} as const;

/** A continued-on-fallback notice sits beside the worker's state notice, never in its place. */
function continuedNoticeKey(workerId: string): string {
  return `${workerId} continued-on-fallback`;
}

/** Likewise, so a worker that stops right after it escalated does not hide that it did. */
function escalatedNoticeKey(workerId: string): string {
  return `${workerId} escalated`;
}

function noticeKey(notice: PendingNotice): string {
  if (notice.state === "continued-on-fallback") return continuedNoticeKey(notice.workerThreadId);
  if (notice.state === "escalated") return escalatedNoticeKey(notice.workerThreadId);
  return notice.workerThreadId;
}

/** Whether a call asks again what this open request already asks. */
function sameEscalation(
  open: OpenCoordinatorEscalation,
  kind: CoordinatorWorkerEscalationInput["kind"],
  words: EscalationWords,
): boolean {
  return (
    open.kind === kind &&
    open.summary === words.summary &&
    JSON.stringify(open.options ?? []) === JSON.stringify(words.options ?? [])
  );
}

export interface QueuedThreadMessage {
  readonly messageId: string;
  readonly operationId?: string | undefined;
  readonly writtenAt: string;
  /** Who wrote it when it was not the person. */
  readonly sender?: MessageSender | undefined;
  /** The queue is on hold, so it sends nothing now. */
  readonly held: boolean;
}

/** The few fields that say a message reached a checkout thread, and from whom. */
interface CodeMessagePeek {
  readonly mode?: string;
  readonly threadId?: string;
  readonly operationId?: string;
  readonly messageId?: string;
  readonly sentBy?: string;
  readonly sender?: { readonly kind?: string; readonly threadId?: string };
  readonly event?: {
    readonly kind?: string;
    readonly delivery?: unknown;
    readonly moveContinuation?: boolean;
    readonly sender?: { readonly kind?: string; readonly threadId?: string };
  };
}

/**
 * The message a committed frame brought into a checkout thread: a turn that began
 * with it, or one steered into a running turn. Read before a whole frame is
 * decoded, since most frames are a turn's progress. What the host delivered,
 * and a moved turn it carried on, is nobody's message.
 */
function workerMessageOf(event: EventEnvelope):
  | {
      readonly workerThreadId: string;
      readonly messageId: string;
      readonly sender: { readonly kind?: string; readonly threadId?: string } | undefined;
    }
  | undefined {
  const peek = event.payload as CodeMessagePeek | undefined;
  if (peek?.threadId === undefined) return undefined;
  if (event.eventName === THREAD_MESSAGE_STEERED) {
    return peek.mode !== THREAD_ROUTE.checkout || peek.messageId === undefined
      ? undefined
      : {
          workerThreadId: peek.threadId,
          messageId: peek.messageId,
          sender: peek.sentBy === undefined ? peek.sender : { kind: "computer" },
        };
  }
  const started = peek.event;
  return started?.kind !== "conversation-turn-started" ||
    started.delivery !== undefined ||
    started.moveContinuation === true ||
    peek.operationId === undefined
    ? undefined
    : {
        workerThreadId: peek.threadId,
        messageId: peek.operationId,
        sender: started.sender,
      };
}

/** Why a running worker's model stopped, as the host read it. */
type WorkerStop = "usage-limit" | "down";

/**
 * What the host tells a worker it moved on, as the opening of the turn that
 * continues the work. Host-written from its own facts; the model names are
 * the provider's and the account names the person's.
 */
export function continuedOnFallbackPrompt(input: {
  readonly from: string;
  readonly fromAccount: string;
  readonly to: string;
  readonly toAccount: string;
  readonly stop: WorkerStop;
}): string {
  const why = input.stop === "usage-limit" ? "hit its usage limit" : "was unavailable";
  return `Octant moved this thread from ${input.from} (${input.fromAccount}) to ${input.to} (${input.toAccount}) because ${input.from} ${why}; your role's fallback list allows this. Inspect the saved conversation and any work already performed, then continue where you left off. Do not blindly repeat operations that may already have taken effect. Ask again for any approval or answer still needed.`;
}

type BoundCheckoutProject = Extract<Project, { readonly type: typeof THREAD_ROUTE.checkout }>;

/** A Project, and a folder chosen in it, a worker may start in. */
interface WorkerPlace {
  readonly projectId: ProjectId;
  readonly folderId?: ProjectWorkingFolderId | undefined;
}

/** The model a start resolved: from the roles, or the call's own (no roles configured). */
interface ResolvedWorkerModel {
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly modelOptionValues?: ProviderModelOptionValues;
  readonly choice?: CoordinatorWorkerChoice;
  readonly modelName?: string;
  /** The request's filters a later Use Builder instead must keep. */
  readonly needsImages?: true;
  readonly reviewedProviderKind?: string;
}

/**
 * A worker's first turn the host watches, so a failure before any work
 * starts the same worker on the next model. The prompt stays in memory only
 * and is dropped when the watch ends.
 */
/**
 * The model a worker sat on before a fallback moved it, with the choice that
 * explained it and the model options it ran with.
 */
interface FallbackMovedFrom extends WorkerModelRef {
  readonly choice?: CoordinatorWorkerChoice | undefined;
  readonly modelOptionValues?: ProviderModelOptionValues | undefined;
}

/**
 * How putting a worker back went. `taken` means a person or another turn has
 * the worker now, so it is theirs and stays. `refused` means the host tried
 * and the model change did not go through.
 */
type WorkerReturnOutcome = "returned" | "taken" | "refused";

const FIRST_TURN_NOT_STARTED = "The worker was created, but its first turn did not start.";

interface WatchedFirstTurn {
  readonly operationId: string;
  /** The model the watched turn runs on; a change by anyone else ends the watch. */
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly prompt: string;
  readonly request: WorkerChoiceRequest;
  readonly tried: ReadonlyArray<string>;
  readonly startedAt: number;
}

/**
 * Coordinator threads and the Wake when a message arrives switch
 * (docs/design/coordinator-threads.md).
 *
 * The role, lineage, and switches live on the journaled checkout thread; this
 * service decides with the pure policy and acts through the ordinary Code
 * command and turn paths, so a worker is created and started exactly the way
 * a person's thread is. Start and wake counts and each thread's latest host
 * turn with its hop live in host storage ({@link CoordinatorCounts}), so a
 * restart keeps the hourly bounds and the hop count; pending state notices
 * stay in memory, since the first sweep after a restart reads every worker's
 * state again.
 */
export class CoordinatorService {
  readonly #ports: CoordinatorServicePorts;
  readonly #lastState = new Map<string, CoordinatorWorkerState>();
  readonly #lastTurn = new Map<string, string | undefined>();
  /** The direction each thread was last seen under, so its end is noticed. */
  readonly #directions = new Map<
    string,
    { readonly directionId: string; readonly coordinatorThreadId: string }
  >();
  readonly #notices = new Map<string, Map<string, PendingNotice>>();
  readonly #owedWakes = new OwedWakes<OwedWorkerWake>();
  readonly #firstTurns = new Map<string, WatchedFirstTurn>();
  /** Stopped turns a fallback was already decided for, so one stop moves a worker once. */
  readonly #continuedStops = new Set<string>();
  /** Per-coordinator host-check backoff schedule and satisfaction state for done-when conditions. */
  readonly #doneWhenTrackers = new Map<
    string,
    { readonly conditionKey: string; readonly schedule: CoordinatorDoneWhenScheduleState }
  >();
  /** Satisfied condition keys persisted to the wake journal, so restarts never re-arm them. */
  readonly #persistedSatisfied = new Map<string, string>();
  /** Latest unmet done-when item summaries per coordinator, for its next turn context. */
  readonly #doneWhenUnmet = new Map<string, ReadonlyArray<UnmetDoneWhenItem>>();
  /** Guards against overlapping async done-when checks for the same coordinator. */
  readonly #checkingDoneWhen = new Set<string>();
  readonly #inMemoryStaged = new Map<string, QueuedCoordinatorStart>();
  readonly #inMemoryStagedHistory = new Map<string, CoordinatorStagedStartRecord>();
  readonly #inMemoryAutomaticRecords = new Map<
    string,
    Map<string, CoordinatorAutomaticRoutingRecord>
  >();
  /**
   * Latest pull-request observations from host done-when sweeps, keyed by
   * coordinator and pull request. Two coordinators can watch one pull
   * request for different things, and a read made for one that only waits
   * for the merge carries no checks, so each keeps its own.
   */
  readonly #lastObservedPullRequests = new Map<
    string,
    | {
        readonly status: "observed";
        readonly fact: Extract<CoordinatorDoneWhenPullRequestFact, { readonly status: "observed" }>;
        readonly observedAt: number;
        readonly workerHeadSha?: string | undefined;
        readonly workerChecks?: "passing" | "pending" | "failing" | "unknown" | undefined;
        readonly workerState?: "open" | "draft" | "merged" | "closed" | undefined;
      }
    | {
        readonly status: "unavailable";
        readonly observedAt: number;
        readonly workerHeadSha?: string | undefined;
        readonly workerChecks?: "passing" | "pending" | "failing" | "unknown" | undefined;
        readonly workerState?: "open" | "draft" | "merged" | "closed" | undefined;
      }
  >();
  /** Pending, running, and resolved first-turn fallback reviews keyed by fallbackId. */
  readonly #fallbackReviews = new Map<string, CoordinatorFallbackReview>();
  /** Synchronously reserves a fallback decision before any async move/turn await. */
  readonly #fallbackInFlight = new Set<string>();
  readonly #fallbackWatchMeta = new Map<
    string,
    {
      readonly watch: WatchedFirstTurn;
      readonly candidate: NativeHarnessSlotCandidate;
      readonly choice: CoordinatorWorkerChoice;
      /** Strictly anchored to `watch.startedAt + FIRST_TURN_WATCH_MS` (original prompt lifetime). */
      readonly expiresAtMs: number;
      readonly movedToProposed?: true;
      /** Where the worker was before the move, so an offer that ends unused puts it back. */
      readonly movedFrom?: FallbackMovedFrom;
    }
  >();
  /**
   * Offers that ended after their worker was already moved. The sweep puts
   * those workers back. A graph read ends an expired offer too, and a read
   * must change no thread, so it only leaves the work here.
   */
  readonly #fallbackReturns = new Map<
    string,
    { readonly review: CoordinatorFallbackReview; readonly movedFrom: FallbackMovedFrom }
  >();
  /** Host-written lines each coordinator's next turn reads once. */
  readonly #rosterAlerts = new Map<string, Array<RosterAlert>>();
  /** Workers whose request is being handed over, so no sweep judges it halfway. */
  readonly #escalating = new Set<string>();
  /** Requests a wake was already tried for in this host's life. */
  readonly #escalationWakes = new Set<string>();
  /** Requests whose coordinator read the worker's thread in the turn it was already in. */
  readonly #escalationsRead = new Set<string>();
  /** Turns the host started with words the person sent earlier, until they start. */
  readonly #resentTurns = new Set<string>();
  readonly #dispatchingStaged = new Map<string, WorkBeingMade>();
  /** Proposals whose worker exists and whose first message the host is sending now. */
  readonly #sendingFirstMessage = new Set<string>();
  /** Whether this host looked for approvals the one before it was cut off in. */
  #recoveredApprovals = false;
  readonly #approvalProblems = new Set<string>();
  /** The last problem each queued start ran into, so a sweep reports it once. */
  readonly #stagedProblems = new Map<string, string>();
  /** Every worker being made now, also from an approval that never stood in the queue. */
  readonly #beingMade = new Set<WorkBeingMade>();
  /**
   * Approved queued starts that are ready and wait only for room: an open
   * worker slot or spend under the ceiling. Kept in memory, since the next
   * sweep works it out again.
   */
  readonly #stagedCapacityWaits = new Map<string, string>();
  readonly #autoReviewedWorkers = new Set<string>();
  readonly #pendingAutoReviewWorkers = new Set<string>();
  /**
   * The hop count of the wake whose turn is being started on each thread. Also
   * keeps two wakes of one thread from starting at once.
   */
  readonly #waking = new Map<string, number>();
  #sweeping = false;
  #sweepTimer: ReturnType<typeof setInterval> | undefined;

  constructor(ports: CoordinatorServicePorts) {
    this.#ports = ports;
    const satisfied = ports.wakes?.satisfiedDoneWhen?.();
    if (satisfied !== undefined) {
      for (const [threadId, conditionKey] of satisfied) {
        this.#persistedSatisfied.set(threadId, conditionKey);
        this.#doneWhenTrackers.set(threadId, {
          conditionKey,
          schedule: { status: "satisfied" },
        });
      }
    }
    for (const [threadId, workers] of ports.wakes?.untoldTakenBack?.() ?? [])
      if (workers.length > 0) this.#rosterAlerts.set(threadId, workers.map(takenBackAlert));
  }

  /**
   * The caller's stored level while it reads as a coordinator (it holds the
   * role, or it is its Project's designated planner), else `undefined`.
   */
  levelOf(threadId: string): ProviderExecutionPolicy | undefined {
    const thread = this.#ports.readThread(threadId);
    return thread !== undefined && this.#readsAsCoordinator(thread)
      ? thread.executionPolicy
      : undefined;
  }

  isCoordinator(threadId: string): boolean {
    return this.levelOf(threadId) !== undefined;
  }

  /** Whether an active coordinator directs this active thread. */
  isWorkerOfCoordinator(threadId: string): boolean {
    const worker = this.#ports.readThread(threadId);
    if (worker === undefined || worker.lifecycle === "archived") return false;
    const directorId = directorOf(worker);
    const coordinator = directorId === undefined ? undefined : this.#ports.readThread(directorId);
    return (
      coordinator !== undefined &&
      !this.#isCoordinatorDone(coordinator) &&
      this.#readsAsCoordinator(coordinator) &&
      isDirectedBy(worker, coordinator)
    );
  }

  /**
   * Records a worker's request and hands it to its coordinator. The request is
   * journaled first, so it waits for an answer whatever becomes of the
   * message or the wake: a request for the person shows in Needs you at once,
   * and one for the coordinator passes on when the coordinator cannot be
   * woken or ends its turn without answering. The coordinator's roster
   * carries only the closed-set reason (`kind`) so it never taints the
   * coordinator; the summary and options travel through the ordinary
   * outside-content-marked messaging channel. It grants nothing.
   */
  async escalate(input: {
    readonly callerThreadId: string;
    readonly fields: Readonly<Record<string, unknown>>;
    /** The origin of the worker's turn while it holds the scope; without one a request leaves its Project for the person alone. */
    readonly scopeOrigin?: CoordinatorScopeOrigin | undefined;
  }): Promise<ToolAnswer> {
    let call: CoordinatorWorkerEscalationInput;
    try {
      call = decodeCoordinatorWorkerEscalationInput(input.fields);
    } catch {
      return refusedAnswer("policy", "The escalation input is invalid or over its bounds.");
    }
    const worker = this.#ports.readThread(input.callerThreadId);
    const coordinatorId = worker === undefined ? undefined : directorOf(worker);
    if (worker === undefined || worker.lifecycle === "archived" || coordinatorId === undefined) {
      return refusedAnswer("unauthorized", "Only a worker thread may escalate to its coordinator.");
    }
    const workerId = String(worker.id);
    const coordinator = this.#ports.readThread(coordinatorId);
    if (
      coordinator === undefined ||
      this.#isCoordinatorDone(coordinator) ||
      !this.#readsAsCoordinator(coordinator) ||
      !isDirectedBy(worker, coordinator)
    ) {
      return refusedAnswer(
        "unauthorized",
        coordinator !== undefined && this.#isCoordinatorDone(coordinator)
          ? "This worker's coordinator is marked Done."
          : "This worker's coordinator is no longer active.",
      );
    }
    const escalations = this.#ports.escalations;
    const escalated = (asked: "person" | "coordinator", id: string): ToolAnswer => {
      // An answer names the request by this number when several are open.
      const request = this.#openEscalation(workerId, id)?.number;
      return {
        result: {
          status: "escalated",
          coordinatorReference: `${coordinatorId}@${String(coordinator.projectId)}`,
          kind: call.kind,
          ...(request === undefined ? {} : { request }),
          asked,
        },
        isError: false,
      };
    };
    const open = escalations?.openFor(workerId) ?? [];
    const words = escalations?.recorded(call) ?? call;
    // A repeated call is the same request; it is already waiting.
    const repeated = open.find((escalation) => sameEscalation(escalation, call.kind, words));
    if (repeated !== undefined) return escalated(repeated.asks, repeated.escalationId);
    if (open.length >= MAX_OPEN_WORKER_ESCALATIONS) {
      return refusedAnswer(
        "limit-reached",
        `${String(open.length)} of your requests are still waiting for an answer. Go on with what does not depend on them, or end your turn.`,
      );
    }
    const at = new Date(this.#ports.now()).toISOString();
    const escalationId = this.#ports.uuid();
    const asks = workerEscalationAsksFirst(call.kind);
    const sets = this.#setsOff(worker);
    const scopeOrigin = sets.origin ? input.scopeOrigin : undefined;
    this.#escalating.add(workerId);
    try {
      escalations?.raise(workerId, {
        escalationId,
        coordinatorThreadId: coordinatorId,
        projectId: String(worker.projectId),
        kind: call.kind,
        ...words,
        asks,
        raisedAt: decodeUtcTimestamp(at),
      });
      this.#recordOrigin(workerId, "escalation", escalationId, scopeOrigin);
      const lines = [
        `[Worker escalation · ${call.kind}]`,
        words.summary,
        ...(words.options === undefined || words.options.length === 0
          ? []
          : [
              "Options:",
              ...words.options.map((option, index) => `${String(index + 1)}. ${option}`),
            ]),
      ];
      const delivery =
        scopeOrigin === undefined && String(worker.projectId) !== String(coordinator.projectId)
          ? ({ status: "refused", message: "This turn may not message another Project." } as const)
          : await this.#ports.sendEscalationMessage?.({
              fromThreadId: workerId,
              toThreadId: coordinatorId,
              text: lines.join("\n"),
              scopeOrigin,
            });
      // The wake turn reads the request from its mailbox, so a request the
      // mailbox refused wakes nobody. It still waits for the person.
      const woken =
        delivery?.status === "refused" || !sets.wake
          ? false
          : await this.#wakeForEscalation(coordinatorId, {
              workerThreadId: workerId,
              escalationId,
              notice: {
                workerThreadId: workerId,
                state: "escalated",
                at,
                escalationKind: call.kind,
              },
            });
      if (delivery?.status === "refused") {
        if (escalations === undefined) {
          return refusedAnswer(
            delivery.reason === "rate-limited" ? "rate-limited" : "policy",
            delivery.message,
          );
        }
        this.#escalationWakes.add(escalationId);
      }
      if (asks === "coordinator" && !woken) {
        const passedOn = escalations?.passOn(workerId, {
          escalationId,
          reason: "coordinator-unavailable",
        });
        if (passedOn === true) return escalated("person", escalationId);
      }
      return escalated(asks, escalationId);
    } finally {
      this.#escalating.delete(workerId);
    }
  }

  /**
   * Wakes the coordinator for one request, and says whether it is reading it:
   * a turn this started, or one that began after the request was recorded,
   * since the request's own message can have woken it first.
   */
  async #wakeForEscalation(
    coordinatorId: string,
    request: {
      readonly workerThreadId: string;
      readonly escalationId: string;
      readonly notice: PendingNotice;
    },
  ): Promise<boolean> {
    const { workerThreadId, escalationId, notice } = request;
    const pending = this.#notices.get(coordinatorId) ?? new Map<string, PendingNotice>();
    pending.set(noticeKey(notice), notice);
    this.#notices.set(coordinatorId, pending);
    let woken = false;
    await this.#maybeWake(
      coordinatorId,
      workerThreadId,
      this.#hopFrom(workerThreadId),
      {
        kind: "notice",
        notice,
        scopeOrigin: this.#recordedOrigin(workerThreadId, "escalation", escalationId),
      },
      () => {
        this.#escalationWakes.add(escalationId);
        woken = true;
      },
    ).catch((error: unknown) => {
      woken = false;
      this.#ports.onError?.("A wake turn failed to start.", error);
    });
    if (woken) return this.#coordinatorAtWork(coordinatorId);
    const escalation = this.#openEscalation(workerThreadId, escalationId);
    return (
      escalation !== undefined &&
      (this.#waking.has(coordinatorId) ||
        (this.#hasSeen(escalation) && this.#coordinatorAtWork(coordinatorId)))
    );
  }

  /**
   * Whether a turn of this thread is under way or being started. What the
   * thread reads as does not say: one whose turn a usage limit or a restart
   * cut also waits for the person, and answers nothing until they return.
   */
  #coordinatorAtWork(threadId: string): boolean {
    return (
      this.#waking.has(threadId) ||
      this.#ports.threadActivity(threadId).latestTurn?.running === true
    );
  }

  /** Whether the coordinator can have written with the request in mind. */
  #knowsOf(escalation: OpenCoordinatorEscalation): boolean {
    return this.#hasSeen(escalation) || this.#escalationsRead.has(escalation.escalationId);
  }

  /** Whether the coordinator has had a turn since the request, whose roster named it. */
  #hasSeen(escalation: OpenCoordinatorEscalation): boolean {
    const sequence = this.#ports.threadActivity(escalation.coordinatorThreadId).latestTurn
      ?.sequence;
    return sequence !== undefined && sequence > escalation.sequence;
  }

  /**
   * Whether an answer, the person's or the coordinator's, is on its way in the
   * worker's queue, so nobody is asked again. One in a queue on hold, or
   * behind a turn that stopped halfway, is not: the request asks again until
   * the person sets the thread going.
   */
  answerWaits(workerThreadId: string, escalationId: string): boolean {
    const answers = this.#openEscalation(workerThreadId, escalationId)?.answers;
    return (
      answers !== undefined &&
      !this.workerParked(workerThreadId) &&
      (this.#ports.queuedMessages?.(workerThreadId) ?? []).some(
        (message) =>
          !message.held && answers.some(({ messageId }) => messageId === message.messageId),
      )
    );
  }

  /** Whether a message to the worker would wait behind a turn that stopped halfway. */
  workerParked(workerThreadId: string): boolean {
    return this.#ports.threadActivity(workerThreadId).latestTurn?.parked === true;
  }

  /**
   * Every open request that asks the person now, for Needs you, the Inbox and
   * the menu bar. One that has an answer is left out while that answer is on
   * its way, and one whose worker or coordinator is gone until the next
   * sweep closes it.
   */
  escalationsForPerson(): ReadonlyArray<{
    readonly worker: ThreadWithCheckout;
    readonly escalation: OpenCoordinatorEscalation;
  }> {
    return (this.#ports.escalations?.open() ?? []).flatMap((escalation) => {
      if (
        escalation.asks !== "person" ||
        this.answerWaits(escalation.workerThreadId, escalation.escalationId)
      )
        return [];
      const worker = this.#ports.readThread(escalation.workerThreadId);
      return worker === undefined || this.#escalationClosedBy(escalation) !== undefined
        ? []
        : [{ worker, escalation }];
    });
  }

  /** A turn about to start repeats an earlier message, so it answers no request. */
  noteTurnResent(operationId: string): void {
    this.#resentTurns.add(operationId);
  }

  #openEscalation(
    workerThreadId: string,
    escalationId: string,
  ): OpenCoordinatorEscalation | undefined {
    return this.#ports.escalations
      ?.openFor(workerThreadId)
      .find((escalation) => escalation.escalationId === escalationId);
  }

  #settleEscalation(
    escalation: OpenCoordinatorEscalation,
    outcome: CoordinatorEscalationSettled["outcome"],
  ): void {
    const { workerThreadId, coordinatorThreadId, escalationId, kind } = escalation;
    try {
      if (this.#ports.escalations?.settle(workerThreadId, { escalationId, outcome }) !== true)
        return;
    } catch (error) {
      this.#ports.onError?.("A worker's answered request could not be closed.", error);
      return;
    }
    this.#escalationWakes.delete(escalationId);
    this.#escalationsRead.delete(escalationId);
    if (this.#ports.escalations.openFor(workerThreadId).length === 0)
      this.#notices.get(coordinatorThreadId)?.delete(escalatedNoticeKey(workerThreadId));
    if (outcome !== "person-answered") return;
    const coordinator = this.#ports.readThread(coordinatorThreadId);
    if (coordinator === undefined || !this.#noticeInReach(workerThreadId, coordinator)) return;
    // The coordinator may still find the request in its mailbox, so its next
    // turn is told that the person already answered.
    this.#alertRoster(coordinatorThreadId, {
      line: `- ${workerThreadId}@${escalation.projectId} escalated (${kind}) and the person answered it`,
      elsewhere: escalation.projectId !== String(coordinator.projectId),
    });
  }

  /** Why an open request can no longer be answered, from its two threads as they are now. */
  #escalationClosedBy(
    escalation: OpenCoordinatorEscalation,
  ): "worker-closed" | "coordinator-closed" | undefined {
    const closed = (threadId: string): boolean => {
      const thread = this.#ports.readThread(threadId);
      if (thread === undefined || thread.lifecycle === "archived") return true;
      // A worker put away before it asked, and at work again since, still asks.
      const raisedAt = Date.parse(String(escalation.raisedAt));
      return [thread.completedAt, thread.markedDoneAt].some(
        (at) => at !== undefined && Date.parse(String(at)) >= raisedAt,
      );
    };
    const worker = this.#ports.readThread(escalation.workerThreadId);
    if (worker === undefined || closed(escalation.workerThreadId)) return "worker-closed";
    // A thread nobody directs any more still waits for an answer, and so does
    // one whose coordinator was purged. The person is the one left to ask.
    if (
      directorOf(worker) !== escalation.coordinatorThreadId ||
      this.#ports.readThread(escalation.coordinatorThreadId) === undefined
    )
      return undefined;
    return closed(escalation.coordinatorThreadId) ? "coordinator-closed" : undefined;
  }

  /**
   * Closes the requests whose thread is gone, passes on the ones the
   * coordinator had its turn with, and wakes an idle coordinator that was
   * busy when its worker asked. It reads only the journal and the threads, so
   * a request a restart left halfway ends up in the right place.
   */
  async #reviewEscalations(): Promise<void> {
    const escalations = this.#ports.escalations;
    if (escalations === undefined) return;
    for (const escalation of escalations.open()) {
      const { workerThreadId, coordinatorThreadId, escalationId } = escalation;
      if (this.#escalating.has(workerThreadId)) continue;
      const worker = this.#ports.readThread(workerThreadId);
      if (worker === undefined) {
        // Purged with its thread: writing about it would bring the record back.
        escalations.forget(workerThreadId);
        continue;
      }
      const closed = this.#escalationClosedBy(escalation);
      if (closed !== undefined) {
        this.#settleEscalation(escalation, closed);
        continue;
      }
      // The host stopped between the answer reaching the worker and this record.
      const reached = escalation.answers?.find(
        ({ messageId }) => this.#ports.queuedMessageReached?.(messageId) === true,
      );
      if (reached !== undefined) {
        this.#settleEscalation(escalation, `${reached.by}-answered`);
        continue;
      }
      // Answered already: nobody needs asking while the worker is about to hear.
      if (this.answerWaits(workerThreadId, escalationId)) continue;
      const coordinator = this.#ports.readThread(coordinatorThreadId);
      if (coordinator === undefined) {
        // Purged, so nobody else is left to ask.
        if (escalation.asks === "coordinator")
          escalations.passOn(workerThreadId, { escalationId, reason: "coordinator-unavailable" });
        continue;
      }
      // A request from before the direction it has now was another
      // coordinator's, or the person took the thread back meanwhile.
      const coordinates =
        this.#readsAsCoordinator(coordinator) &&
        this.#noticeInReach(workerThreadId, coordinator) &&
        underDirection(worker, String(escalation.raisedAt));
      if (
        escalation.asks === "coordinator" &&
        !(coordinates && this.#coordinatorAtWork(coordinatorThreadId))
      ) {
        escalations.passOn(workerThreadId, {
          escalationId,
          reason:
            coordinates && this.#hasSeen(escalation)
              ? "coordinator-did-not-answer"
              : "coordinator-unavailable",
        });
      }
      if (
        !coordinates ||
        escalation.imported === true ||
        !this.#idle(coordinator) ||
        this.#escalationWakes.has(escalationId) ||
        this.#hasSeen(escalation)
      )
        continue;
      const notice: PendingNotice = {
        workerThreadId,
        state: "escalated",
        at: String(escalation.raisedAt),
        escalationKind: escalation.kind,
      };
      const scopeOrigin = this.#recordedOrigin(workerThreadId, "escalation", escalationId);
      if (
        !this.#wakeWouldTell(
          { worker: workerThreadId, hop: 0, notice, scopeOrigin },
          coordinator,
        ) ||
        !this.#wakeAllowed(notice) ||
        !this.#setsOff(worker).wake
      )
        continue;
      await this.#wakeForEscalation(coordinatorThreadId, { workerThreadId, escalationId, notice });
    }
  }

  /**
   * A message in the worker's thread answers what it waits on: the person's
   * own, or its coordinator's. One recorded as an answer when it was queued
   * closes the requests it was recorded for; any other closes every request it
   * could have been about, which is none its writer had not yet seen: one
   * queued before the worker asked, or from a coordinator that did not know of
   * the request when it wrote. A routine, another thread and Octant itself
   * answer nothing.
   */
  #onWorkerMessage(message: {
    readonly workerThreadId: string;
    /** The turn or message id, which is the request's own when it answers one. */
    readonly messageId: string;
    readonly sender: { readonly kind?: string; readonly threadId?: string } | undefined;
  }): void {
    const { workerThreadId, messageId, sender } = message;
    if (this.#resentTurns.delete(messageId)) return;
    const open = this.#ports.escalations?.openFor(workerThreadId) ?? [];
    if (open.length === 0) return;
    const queued = this.#ports
      .queuedMessages?.(workerThreadId)
      .find((message) => message.messageId === messageId || message.operationId === messageId);
    const answers = this.#ports.escalations?.answeredWith(
      workerThreadId,
      queued?.messageId ?? messageId,
    );
    const writtenSince = (escalation: OpenCoordinatorEscalation): boolean =>
      queued === undefined ||
      Date.parse(queued.writtenAt) >= Date.parse(String(escalation.raisedAt));
    for (const escalation of open) {
      if (sender === undefined) {
        if (answers?.has(escalation.escalationId) ?? writtenSince(escalation))
          this.#settleEscalation(escalation, "person-answered");
      } else if (
        sender.kind === "coordinator" &&
        this.#stillAnswers(escalation, sender.threadId) &&
        // What it knew when it wrote a queued message is on record from then.
        (answers?.has(escalation.escalationId) ??
          (queued === undefined && this.#knowsOf(escalation)))
      )
        this.#settleEscalation(escalation, "coordinator-answered");
    }
  }

  /** Whether a thread is the coordinator a request went to and still directs who asked. */
  #stillAnswers(escalation: OpenCoordinatorEscalation, senderId: string | undefined): boolean {
    const worker = this.#ports.readThread(escalation.workerThreadId);
    return (
      senderId === escalation.coordinatorThreadId &&
      worker !== undefined &&
      directorOf(worker) === senderId
    );
  }

  /**
   * A worker's queue changed. A message its coordinator just put there answers
   * every request the coordinator knew of, which only this moment can tell:
   * by the time the worker gets it, the coordinator may have learned more.
   */
  #onWorkerQueueChanged(payload: unknown): void {
    const { threadId, enqueued } = (payload ?? {}) as {
      readonly threadId?: string;
      readonly enqueued?: { readonly messageId?: string };
    };
    const workerThreadId = String(threadId);
    const escalations = this.#ports.escalations;
    if (escalations === undefined || escalations.openFor(workerThreadId).length === 0) return;
    const messageId = enqueued?.messageId;
    const sender =
      messageId === undefined
        ? undefined
        : this.#ports
            .queuedMessages?.(workerThreadId)
            .find((message) => message.messageId === messageId)?.sender;
    if (messageId !== undefined && sender?.kind === "coordinator") {
      for (const escalation of escalations.openFor(workerThreadId)) {
        const { escalationId } = escalation;
        if (!this.#stillAnswers(escalation, sender.threadId) || !this.#knowsOf(escalation))
          continue;
        try {
          escalations.answerSent(workerThreadId, { escalationId, messageId, by: "coordinator" });
        } catch (error) {
          this.#ports.onError?.("A coordinator's answer could not be recorded.", error);
        }
      }
    }
    if (escalations.openFor(workerThreadId).some(({ answers }) => answers !== undefined))
      this.#ports.onAnswerMoved?.();
  }

  /**
   * The coordinator's own read or wait told it what a worker does now, so that
   * state wakes it no more.
   */
  saw(coordinatorId: string, reference: string, state: SiblingThreadState): void {
    const target = parseAnySiblingThreadReference(reference);
    if (target === undefined) return;
    const workerId = String(target.threadId);
    if (target.kind === "remote") {
      this.#ports.linkedWorkers?.()?.saw(coordinatorId, reference, state);
      this.#owedWakes.forget(coordinatorId, workerId);
      return;
    }
    const worker = this.#ports.readThread(workerId);
    if (worker === undefined || directorOf(worker) !== coordinatorId) return;
    const owed = this.#owedWakes.owedTo(coordinatorId).find((wake) => wake.worker === workerId);
    const activity = this.#workerActivity(worker);
    // The answer told only that state, and not that the worker moved to another model.
    if (activity.state === state && owed?.notice?.state !== "continued-on-fallback")
      this.#owedWakes.saw(coordinatorId, workerId, activity);
  }

  /** A coordinator that reads its worker's transcript in the middle of a turn has seen the request. */
  #onThreadObserved(payload: unknown): void {
    const { threadId, targetThreadId, action } = (payload ?? {}) as {
      readonly threadId?: string;
      readonly targetThreadId?: string;
      readonly action?: string;
    };
    if (action !== "read" || targetThreadId === undefined) return;
    for (const escalation of this.#ports.escalations?.openFor(targetThreadId) ?? []) {
      if (escalation.coordinatorThreadId === threadId)
        this.#escalationsRead.add(escalation.escalationId);
    }
  }

  /**
   * A coordinator's own choices in force for a thread: a coordinator's own
   * while its record holds the role, and for a worker those of the coordinator
   * that started it, by recorded lineage. The Project conversation and a
   * designated planner keep none, and neither does any other thread.
   */
  choicesInForce(threadId: string): CoordinatorChoices | undefined {
    const thread = this.#ports.readThread(threadId);
    return thread === undefined ? undefined : this.#choicesInForce(thread);
  }

  /**
   * The threads a coordinator directs, while that thread reads as a coordinator;
   * `undefined` for any other thread, so a caller that asks about a thread
   * that never coordinated, or stopped, learns nothing about its lineage.
   * The same workers and the same bound as the roster a coordinator's turn
   * carries, most recently changed first.
   */
  workersOf(
    threadId: string,
  ): { readonly workers: ReadonlyArray<ThreadId>; readonly truncated: boolean } | undefined {
    const coordinator = this.#ports.readThread(threadId);
    if (coordinator === undefined || !this.#readsAsCoordinator(coordinator)) return undefined;
    const workers = this.#rosterOf(coordinator);
    return {
      workers: workers.slice(0, MAX_COORDINATOR_ROSTER_ROWS).map((worker) => worker.id),
      truncated: workers.length > MAX_COORDINATOR_ROSTER_ROWS,
    };
  }

  /**
   * Whether a person who reads this coordinator may read facts about this
   * worker where their window does not show its Project. The scope the person
   * recorded stands in for that, for this coordinator's own workers and for
   * nothing else in their Projects. It is a read: an answer or any other act
   * still needs the window to reach the Project.
   */
  scopeCoversWorker(coordinatorThreadId: string, workerThreadId: string): boolean {
    const coordinator = this.#ports.readThread(coordinatorThreadId);
    return (
      coordinator !== undefined &&
      this.#readsAsCoordinator(coordinator) &&
      isDirectedBy(this.#ports.readThread(workerThreadId), coordinator)
    );
  }

  /**
   * What joins two threads as coordinator and worker now, asked as a message
   * is sent and again as it is delivered. Between Projects the recorded scope
   * decides alone. At home the pair is closed only for a coordinator that spans
   * Projects, to a worker whose model one of them refuses. No scope joins a
   * pair once the coordinator stops, is Done or is archived, so the ordinary
   * rule between Projects decides for it.
   */
  coordinatorReach(callerId: string, targetId: string): CoordinatorReach | undefined {
    const caller = this.#ports.readThread(callerId);
    const target = this.#ports.readThread(targetId);
    if (caller === undefined || target === undefined) return undefined;
    const directs = directorOf(target) === String(caller.id);
    if (!directs && directorOf(caller) !== String(target.id)) return undefined;
    const [coordinator, worker] = directs ? [caller, target] : [target, caller];
    if (String(coordinator.projectId) === String(worker.projectId)) {
      return directs &&
        this.#readsAsCoordinator(coordinator) &&
        !this.#modelsShared(coordinator, worker)
        ? "closed"
        : undefined;
    }
    // One a person moved elsewhere is an ordinary thread to its old coordinator.
    if (
      !this.#readsAsCoordinator(coordinator) ||
      this.#isCoordinatorDone(coordinator) ||
      !isOwnWorker(worker, coordinator)
    )
      return undefined;
    if (!this.#workerInReach(coordinator, worker)) return "closed";
    // Where the person took the Project out, the worker belongs only until it
    // finishes. Sending to it later would start new work there.
    const inScope = coordinatorScopeProjects(coordinator).includes(String(worker.projectId));
    if (
      !inScope &&
      (worker.lifecycle === "archived" ||
        worker.completedAt !== undefined ||
        worker.markedDoneAt !== undefined)
    )
      return "closed";
    return directs ? "directs" : "answers";
  }

  /** Every Project this coordinator's own work may stand in: home first, then its scope. */
  #workProjects(coordinator: ThreadWithCheckout): ReadonlyArray<ProjectId> {
    const { projects = [], removed = [] } = coordinator.coordinatorScope ?? {};
    return [
      ...new Map(
        [coordinator.projectId, ...[...projects, ...removed].map((entry) => entry.projectId)].map(
          (id) => [String(id), id],
        ),
      ).values(),
    ];
  }

  /** Whether what happened to this worker may count toward work that waits for it. */
  prerequisiteInReach(coordinatorThreadId: string, workerThreadId: string): boolean {
    const coordinator = this.#ports.readThread(coordinatorThreadId);
    const worker = this.#ports.readThread(workerThreadId);
    return (
      coordinator !== undefined && worker !== undefined && this.#workerInReach(coordinator, worker)
    );
  }

  /**
   * The Project of a worker this coordinator named, by the worker's own id or
   * by the queued start or proposal it comes from.
   */
  #projectOfWork(coordinator: ThreadWithCheckout, reference: string): string | undefined {
    if (coordinator.coordinatorScope === undefined) return undefined;
    const worker = this.#ownWorker(coordinator, reference);
    if (worker !== undefined) return String(worker.projectId);
    const id = reference.split("@")[0] ?? reference;
    const staged = this.#historyStagedFor(String(coordinator.id)).find(
      (item) => item.stagedStartId === id || item.assignmentId === id,
    );
    if (staged !== undefined) return staged.projectId;
    const entry = this.#ownProposals(coordinator).find(
      ({ proposal }) => String(proposal.id) === id,
    );
    return entry === undefined ? undefined : String(entry.proposal.projectId);
  }

  /**
   * Whether this names work of the coordinator in a Project other than its
   * home, also a worker a person moved to one outside the scope since.
   */
  #namesWorkElsewhere(coordinator: ThreadWithCheckout, reference: string): boolean {
    if (coordinator.coordinatorScope === undefined) return false;
    const id = reference.split("@")[0] ?? reference;
    const staged = this.#historyStagedFor(String(coordinator.id)).find(
      (item) => item.stagedStartId === id || item.assignmentId === id,
    );
    const worker = [id, staged?.workerThreadId]
      .map((threadId) => (threadId === undefined ? undefined : this.#ports.readThread(threadId)))
      .find((thread) => String(thread?.coordinatorThreadId) === String(coordinator.id));
    const projectId = worker?.projectId ?? this.#projectOfWork(coordinator, reference);
    return projectId !== undefined && String(projectId) !== String(coordinator.projectId);
  }

  /** The proposals this coordinator made, wherever their work was to go. */
  #ownProposals(coordinator: ThreadWithCheckout) {
    return this.#workProjects(coordinator).flatMap((projectId) =>
      (this.#ports.readProposals?.(projectId) ?? []).filter(
        ({ proposal }) =>
          proposal.fromCoordinator === true &&
          String(proposal.plannerThreadId) === String(coordinator.id),
      ),
    );
  }

  // Count and create together for this coordinator. A simultaneous second start
  // sees the first worker, including when both calls replay one assignment.
  readonly #startsInFlight = new Map<string, Promise<ToolAnswer>>();

  async start(input: CoordinatorStartCall): Promise<ToolAnswer> {
    const owner = input.callerThreadId;
    const previous = this.#startsInFlight.get(owner);
    const start = () => this.#start(input);
    const starting = previous === undefined ? start() : previous.then(start, start);
    this.#startsInFlight.set(owner, starting);
    try {
      return await starting;
    } finally {
      if (this.#startsInFlight.get(owner) === starting) this.#startsInFlight.delete(owner);
    }
  }

  async #dispatchStaged(
    input: CoordinatorStartCall,
    stagedItem: QueuedCoordinatorStart,
  ): Promise<ToolAnswer> {
    const owner = input.callerThreadId;
    const previous = this.#startsInFlight.get(owner);
    const start = () => this.#start(input, stagedItem);
    const starting = previous === undefined ? start() : previous.then(start, start);
    this.#startsInFlight.set(owner, starting);
    try {
      return await starting;
    } finally {
      if (this.#startsInFlight.get(owner) === starting) this.#startsInFlight.delete(owner);
    }
  }

  async #start(
    input: CoordinatorStartCall,
    dispatchingStagedItem?: QueuedCoordinatorStart,
  ): Promise<ToolAnswer> {
    const dispatchingStagedStartId = dispatchingStagedItem?.stagedStartId;
    let call: CoordinatorStartInput;
    try {
      call = decodeCoordinatorStartInput(input.fields);
    } catch {
      return refusedAnswer("policy", "The start input is invalid or over its bounds.");
    }
    const caller = this.#ports.readThread(input.callerThreadId);
    if (caller !== undefined && this.#isCoordinatorDone(caller)) {
      return refusedAnswer("policy", "This coordinator is marked Done.");
    }
    if (
      input.assignmentId !== undefined &&
      caller !== undefined &&
      this.#readsAsCoordinator(caller) &&
      input.profileAllowsStart &&
      this.#ports.readProject(caller.projectId)?.lifecycle === "active"
    ) {
      const linked = this.#ports
        .linkedWorkers?.()
        ?.replay(input.callerThreadId, input.assignmentId);
      if (linked !== undefined) return linked;
      const existing = this.#ports.readThread(input.assignmentId);
      if (isOwnWorker(existing, caller)) {
        return {
          result: {
            status: "started",
            title: existing.title,
            reference: `${existing.id}@${existing.projectId}`,
            firstTurn: this.#hasTurnOnRecord(input.assignmentId) ? "started" : "not-started",
          },
          isError: false,
        };
      }
      const proposal = this.#ports.readAssignmentProposal?.(input.assignmentId);
      if (
        dispatchingStagedStartId === undefined &&
        proposal?.plannerThreadId === caller.id &&
        this.#workProjects(caller).some((id) => String(id) === String(proposal.projectId))
      ) {
        return proposal.status === "confirmed"
          ? {
              result: {
                status: "started",
                title: proposal.title,
                reference: `${proposal.createdThreadId}@${proposal.projectId}`,
              },
              isError: false,
            }
          : proposal.status === "queued"
            ? {
                result: {
                  status: "queued",
                  stagedStartId: proposal.stagedStartId,
                  waitingFor: this.#references(proposal.waitingFor, proposal.projectId),
                },
                isError: false,
              }
            : proposal.status === "declined"
              ? refusedAnswer("policy", "This assignment was declined.")
              : { result: { status: "proposed", proposalId: proposal.id }, isError: false };
      }
      const queued =
        dispatchingStagedStartId !== undefined
          ? undefined
          : this.#openStagedFor(input.callerThreadId).find(
              (entry) =>
                entry.assignmentId === input.assignmentId &&
                this.#workProjects(caller).some((id) => String(id) === entry.projectId),
            );
      if (queued !== undefined) {
        const pendingIds = queued.after.filter((id) => {
          const dependency = this.#ports.readThread(id);
          return (
            dependency === undefined ||
            !isOwnWorker(dependency, caller) ||
            (dependency.completedAt === undefined && dependency.lifecycle !== "archived")
          );
        });
        return {
          result: {
            status: "queued",
            stagedStartId: queued.stagedStartId,
            waitingFor: this.#references(
              pendingIds.length > 0 ? pendingIds : queued.after,
              queued.projectId,
            ),
          },
          isError: false,
        };
      }
    }
    const settings = this.#ports.readSettings();
    const now = this.#ports.now();
    const destinationId = call.projectId ?? caller?.projectId;
    const workers = caller === undefined ? [] : this.#openWorkers(caller);
    const otherOpenStaged = this.#stagedWithoutWorker(input.callerThreadId).filter(
      (entry) => entry.stagedStartId !== dispatchingStagedStartId,
    );
    const openStagedCount = otherOpenStaged.length;
    const approvedQueuedProposal =
      dispatchingStagedItem !== undefined &&
      (dispatchingStagedItem.approvedFromProposal === true ||
        (input.assignmentId !== undefined &&
          this.#ports.readAssignmentProposal?.(input.assignmentId)?.status === "queued"));
    // The hourly limit counts each start once. A proposal was counted when the
    // coordinator made it, so a queued approved proposal is not counted again
    // as a reservation, and starting it is not held to the limit a second
    // time. A start the coordinator queued on its own was not counted yet, so
    // it holds a place until it starts.
    const startsInLastHour = approvedQueuedProposal
      ? 0
      : (caller === undefined ? 0 : this.#startsInLastHour(caller, now)) +
        otherOpenStaged.filter((entry) => entry.approvedFromProposal !== true).length;
    const approvedExecutionPolicy = approvedQueuedProposal
      ? dispatchingStagedItem?.approvedExecutionPolicy
      : undefined;
    const decision = decideCoordinatorStart({
      caller:
        caller === undefined
          ? undefined
          : {
              coordinator: caller.coordinator === true,
              lifecycle: caller.lifecycle,
              level: caller.executionPolicy,
              marked: this.#ports.isMarked(String(caller.id)),
              strict: this.#ports.isStrict?.(String(caller.id)) !== false,
              // A worker never coordinates, even one designated as planner
              // before that rule; it stays refused as unauthorized.
              designatedPlanner:
                caller.coordinatorThreadId === undefined && this.#isPlanner(caller),
            },
      profileAllowsStart: input.profileAllowsStart,
      starting: this.#startingFor(settings, [caller?.projectId, destinationId]),
      // Queued starts hold a place so the coordinator cannot start more than
      // the limit while they wait. An approved start that is ready needs only
      // a free place among the running workers. Counting the others waiting
      // beside it would let a full queue block itself for good.
      openWorkers:
        workers.length +
        (approvedQueuedProposal ? 0 : openStagedCount) +
        (this.#ports.linkedWorkers?.()?.openCount(input.callerThreadId) ?? 0),
      openWorkerLimit: settings?.coordinatorOpenWorkerLimit,
      startsInLastHour,
      bounds: caller?.coordinatorBounds,
      requestedLevel: approvedExecutionPolicy === "plan" ? undefined : call.level,
      fixedWorkerLevel: caller?.coordinatorWorkerLevel,
    });
    if (decision.status === "refused") return refusedAnswer(decision.reason, decision.message);
    // Narrowed by the decision: a refused caller never reaches here.
    if (caller === undefined) return refusedAnswer("unauthorized", "The caller is unavailable.");
    const effectiveLevel: ProviderExecutionPolicy = approvedExecutionPolicy ?? decision.level;
    const home = this.#ports.readProject(caller.projectId);
    if (home?.type !== THREAD_ROUTE.checkout || home.lifecycle !== "active") {
      return refusedAnswer("unavailable", "The coordinator's Project is not active.");
    }
    const place = { projectId: call.projectId ?? caller.projectId, folderId: call.workingFolderId };
    const destination = this.#decideDestination(caller, place, []);
    // A turn without the scope hears of no work in another Project. Work it
    // names there is answered like an id nobody has.
    const hidesAway = dispatchingStagedItem === undefined && input.scopeOrigin === undefined;
    if (destination.status !== "ok") return this.#destinationRefusal(place, destination, hidesAway);
    if (dispatchingStagedItem !== undefined) {
      const readded = this.#entryChanged(dispatchingStagedItem, destination.entryId);
      if (readded !== undefined) return refusedAnswer("unavailable", readded);
    }
    const project = this.#ports.readProject(place.projectId);
    if (project?.type !== THREAD_ROUTE.checkout || project.lifecycle !== "active") {
      return refusedAnswer("unavailable", "The destination Project is not active.");
    }
    const elsewhere = [call.reviews, call.baseFromDependency === true ? call.after?.[0] : undefined]
      .map((reference) =>
        reference === undefined || (hidesAway && this.#namesWorkElsewhere(caller, reference))
          ? undefined
          : this.#projectOfWork(caller, reference),
      )
      .find((id) => id !== undefined && String(id) !== String(place.projectId));
    if (elsewhere !== undefined) {
      return refusedAnswer(
        "policy",
        "reviews and baseFromDependency need a worker in the Project the new worker starts in.",
      );
    }
    const named = this.#flowNamed(call, {
      projectId: String(place.projectId),
      settings,
      linked: input.linked !== undefined,
      coordinatorOff: this.#choicesInForce(caller)?.reviewFlows === "off",
    });
    if (named.status === "refused") return named.answer;
    const flow = named.flow;
    if (input.linked !== undefined) {
      const linked = input.linked;
      const workersPort = this.#ports.linkedWorkers?.();
      if (workersPort === undefined)
        return refusedAnswer("unavailable", "Linked workers are unavailable.");
      if (
        call.task !== undefined ||
        call.size !== undefined ||
        call.role !== undefined ||
        call.model !== undefined ||
        call.retries !== undefined ||
        call.reviews !== undefined ||
        call.why !== undefined ||
        call.needsImages === true ||
        call.risk !== undefined ||
        call.after !== undefined ||
        call.baseFromDependency === true ||
        call.workingFolderId !== undefined
      )
        return refusedAnswer(
          "policy",
          "A linked worker does not use this computer's local model roles or local after dependencies. Omit task, size, role, model, retries, reviews, risk, needsImages, why, after, baseFromDependency and workingFolderId (you may pass providerInstanceId, modelId, reasoning and options for the target computer).",
        );
      if ((call.providerInstanceId === undefined) !== (call.modelId === undefined)) {
        return refusedAnswer("policy", "Name a provider and a model together, or neither.");
      }
      const ask =
        decision.status === "propose" || this.#ports.isStrict?.(input.callerThreadId) !== false;
      this.#ports.counts.recordStart(input.callerThreadId, now);
      return workersPort.start({
        callerThreadId: input.callerThreadId,
        assignmentId: input.assignmentId ?? this.#ports.uuid(),
        linked: {
          ...linked,
          current: () => {
            const current = this.#ports.readThread(input.callerThreadId);
            const live = this.#ports.readSettings();
            return (
              linked.current() &&
              current !== undefined &&
              this.#readsAsCoordinator(current) &&
              current.executionPolicy === caller.executionPolicy &&
              current.coordinatorWorkerLevel === caller.coordinatorWorkerLevel &&
              (decision.level !== "full-access" ||
                current.coordinatorWorkerLevel !== undefined ||
                this.#ports.isStrict?.(input.callerThreadId) === false ||
                !this.#ports.isMarked(input.callerThreadId)) &&
              this.#ports.readProject(current.projectId)?.lifecycle === "active" &&
              (ask ||
                (!this.#isPlanner(current) &&
                  this.#ports.isStrict?.(input.callerThreadId) === false &&
                  coordinatorStartingFor({
                    settings: live?.coordinatorStarting,
                    overrides: live?.coordinatorStartingByProject,
                    projectId: String(current.projectId),
                  }) === "start-without-asking"))
            );
          },
        },
        mode: THREAD_ROUTE.checkout,
        title: call.title,
        prompt: call.prompt,
        level: folderThreadAccessOfPosture(decision.level),
        ask,
        ...(call.providerInstanceId === undefined
          ? {}
          : { providerInstanceId: call.providerInstanceId }),
        ...(call.modelId === undefined ? {} : { modelId: call.modelId }),
        ...(call.reasoning === undefined ? {} : { reasoning: call.reasoning }),
        ...(call.options === undefined ? {} : { options: call.options }),
      });
    }
    const roles = this.#rolesFor(caller, place.projectId);
    let resolved: ResolvedWorkerModel;
    let request: WorkerChoiceRequest | undefined;
    let asksFirst = false;
    if (
      approvedQueuedProposal &&
      dispatchingStagedItem?.approvedProviderInstanceId !== undefined &&
      dispatchingStagedItem.approvedModelId !== undefined
    ) {
      const approvedProviderId = String(dispatchingStagedItem.approvedProviderInstanceId);
      const approvedModelId = String(dispatchingStagedItem.approvedModelId);
      if (this.#ports.providerModels !== undefined) {
        const matched = resolveProviderInstanceIdentifier(
          approvedProviderId,
          this.#ports.providerModels(),
        );
        if (matched === undefined || matched === "ambiguous" || matched.enabled === false) {
          return refusedAnswer(
            "provider-unavailable",
            "The approved provider is no longer available on this host.",
          );
        }
      } else if (!this.#ports.providerKnown(approvedProviderId)) {
        return refusedAnswer(
          "provider-unavailable",
          "The approved provider is no longer available on this host.",
        );
      }
      const reviewedWorker =
        call.reviews === undefined ? undefined : this.#ownWorker(caller, call.reviews);
      const reviewedKind =
        dispatchingStagedItem.approvedReviewedProviderKind ??
        dispatchingStagedItem.approvedChoice?.reviewedProviderKind ??
        (reviewedWorker === undefined
          ? undefined
          : this.#ports.candidateFacts?.(project, reviewedWorker).providerKind);
      const fact = this.#candidateFact(caller, project, {
        providerInstanceId: dispatchingStagedItem.approvedProviderInstanceId,
        modelId: dispatchingStagedItem.approvedModelId,
      });
      const otherProviderAvailableForReview =
        reviewedKind !== undefined && roles !== undefined
          ? WORKER_ROLE_ORDER.some((role) =>
              (effectiveWorkerRoleSlot(roles, role)?.candidates ?? []).some((candidate) => {
                const cf = this.#ports.candidateFacts?.(project, candidate);
                return (
                  cf !== undefined &&
                  cf.providerKind !== reviewedKind &&
                  cf.notReady === undefined &&
                  cf.usageLimit === undefined &&
                  cf.allowed &&
                  cf.toolsVerified
                );
              }),
            )
          : undefined;
      const unavailableReason =
        fact === undefined
          ? undefined
          : fact.notReady !== undefined
            ? `${fact.label} (${fact.providerName}) is ${statusOf(fact)}.`
            : fact.usageLimit !== undefined
              ? `${fact.label} (${fact.providerName}) is ${statusOf(fact)}.`
              : undefined;
      const liveValidation = validateCoordinatorProposalConfig({
        ...(call.task === undefined ? {} : { task: call.task }),
        executionPolicy: effectiveLevel,
        coordinatorStrict: this.#ports.isStrict?.(String(caller.id)) !== false,
        coordinatorLevel: caller.executionPolicy,
        coordinatorMarked: this.#ports.isMarked(String(caller.id)),
        ...(caller.coordinatorWorkerLevel === undefined
          ? {}
          : { fixedWorkerLevel: caller.coordinatorWorkerLevel }),
        ...(project.accessLimit === undefined ? {} : { projectAccessLimit: project.accessLimit }),
        ...(dispatchingStagedItem.approvedNeedsImages === true || call.needsImages === true
          ? { needsImages: true }
          : {}),
        ...(this.#ports.seesImagesAvailable === undefined
          ? {}
          : { seesImagesAvailable: this.#ports.seesImagesAvailable(project) }),
        ...(reviewedKind === undefined ? {} : { reviewedProviderKind: reviewedKind }),
        ...(otherProviderAvailableForReview === undefined
          ? {}
          : { otherProviderAvailableForReview }),
        ...(fact === undefined
          ? {}
          : {
              candidate: {
                available: fact.notReady === undefined && fact.usageLimit === undefined,
                ...(unavailableReason === undefined ? {} : { unavailableReason }),
                allowed: fact.allowed,
                toolsVerified: fact.toolsVerified,
                readsImages: fact.readsImages,
                providerKind: fact.providerKind,
              },
            }),
      });
      if (!liveValidation.valid) {
        return refusedAnswer(
          liveValidation.reason === "model-unavailable" ? "model-not-eligible" : "policy",
          liveValidation.message,
        );
      }
      resolved = {
        providerInstanceId: approvedProviderId,
        modelId: approvedModelId,
        ...(dispatchingStagedItem.approvedModelOptionValues === undefined
          ? {}
          : { modelOptionValues: dispatchingStagedItem.approvedModelOptionValues }),
        ...(dispatchingStagedItem.approvedChoice === undefined
          ? {}
          : { choice: dispatchingStagedItem.approvedChoice }),
        ...(dispatchingStagedItem.approvedModelName !== undefined
          ? { modelName: dispatchingStagedItem.approvedModelName }
          : fact?.label === undefined
            ? {}
            : { modelName: fact.label.slice(0, 256) }),
        ...(dispatchingStagedItem.approvedNeedsImages === true
          ? { needsImages: true as const }
          : {}),
        ...(reviewedKind === undefined ? {} : { reviewedProviderKind: reviewedKind }),
      };
      if (roles !== undefined && workerRolesConfigured(roles)) {
        request = {
          task: call.task ?? "feature",
          size: call.size ?? "normal",
          ...(call.why === undefined
            ? dispatchingStagedItem.approvedChoice?.why === undefined
              ? {}
              : { why: dispatchingStagedItem.approvedChoice.why }
            : { why: call.why }),
          ...(reviewedKind === undefined ? {} : { reviewedProviderKind: reviewedKind }),
          ...(call.risk === undefined ? {} : { risk: call.risk }),
          ...(call.role === undefined ? {} : { role: call.role }),
          ...(dispatchingStagedItem.approvedNeedsImages === true || call.needsImages === true
            ? { needsImages: true }
            : {}),
          ...(flow === undefined ? {} : { flowBuildRole: reviewFlowBuildRole(flow) }),
        };
      }
    } else if (roles !== undefined && workerRolesConfigured(roles)) {
      const chosen = this.#chooseFromRoles(
        caller,
        project,
        roles,
        call,
        input.scopeOrigin !== undefined,
        flow === undefined ? undefined : reviewFlowBuildRole(flow),
      );
      if (chosen.status === "refused") return chosen.answer;
      resolved = chosen.resolved;
      request = chosen.request;
      asksFirst = chosen.asksFirst;
    } else {
      if (call.role !== undefined || call.model !== undefined) {
        return refusedAnswer(
          "policy",
          "No model roles are set up on this host, so role and model cannot be named. Leave them out.",
        );
      }
      if ((call.providerInstanceId === undefined) !== (call.modelId === undefined)) {
        return refusedAnswer("policy", "Name a provider and a model together, or neither.");
      }
      let resolvedProviderId = String(caller.providerInstanceId);
      if (call.providerInstanceId !== undefined) {
        if (this.#ports.providerModels !== undefined) {
          const matched = resolveProviderInstanceIdentifier(
            call.providerInstanceId,
            this.#ports.providerModels(),
          );
          if (matched === "ambiguous") {
            return refusedAnswer(
              "provider-unavailable",
              `Multiple providers match "${call.providerInstanceId}"; name its exact providerInstanceId.`,
            );
          }
          if (matched === undefined) {
            return refusedAnswer(
              "provider-unavailable",
              `No provider "${call.providerInstanceId}" is set up on this host.`,
            );
          }
          if (matched.enabled === false) {
            return refusedAnswer(
              "provider-unavailable",
              `Provider "${matched.displayName ?? matched.providerInstanceId}" is disabled on this host.`,
            );
          }
          resolvedProviderId = matched.providerInstanceId;
        } else if (!this.#ports.providerKnown(call.providerInstanceId)) {
          return refusedAnswer(
            "provider-unavailable",
            "That provider is not available on this host.",
          );
        } else {
          resolvedProviderId = call.providerInstanceId;
        }
      }
      resolved = {
        providerInstanceId: resolvedProviderId,
        modelId: call.modelId ?? String(caller.modelId),
        ...(dispatchingStagedItem?.approvedModelOptionValues === undefined
          ? {}
          : { modelOptionValues: dispatchingStagedItem.approvedModelOptionValues }),
      };
    }
    if (approvedQueuedProposal && dispatchingStagedItem?.approvedProviderInstanceId === undefined) {
      const liveValidation = validateCoordinatorProposalConfig({
        ...(call.task === undefined ? {} : { task: call.task }),
        executionPolicy: effectiveLevel,
        coordinatorStrict: this.#ports.isStrict?.(String(caller.id)) !== false,
        coordinatorLevel: caller.executionPolicy,
        coordinatorMarked: this.#ports.isMarked(String(caller.id)),
        ...(caller.coordinatorWorkerLevel === undefined
          ? {}
          : { fixedWorkerLevel: caller.coordinatorWorkerLevel }),
        ...(project.accessLimit === undefined ? {} : { projectAccessLimit: project.accessLimit }),
      });
      if (!liveValidation.valid) {
        return refusedAnswer("policy", liveValidation.message);
      }
    }
    if (call.reasoning !== undefined || call.options !== undefined) {
      if (this.#ports.readModelOptions === undefined) {
        return refusedAnswer("policy", "Model option resolution is unavailable on this host.");
      }
      const resolvedOpt = resolveOrchestrationModelOptionValues({
        declaredOptions: this.#ports.readModelOptions(
          resolved.providerInstanceId,
          resolved.modelId,
        ),
        modelId: resolved.modelId,
        reasoning: call.reasoning,
        options: call.options,
      });
      if (!resolvedOpt.ok) {
        return refusedAnswer("policy", resolvedOpt.message);
      }
      if (resolvedOpt.modelOptionValues !== undefined) {
        resolved = { ...resolved, modelOptionValues: resolvedOpt.modelOptionValues };
      }
    }
    const shared = this.#decideDestination(caller, place, [resolved]);
    if (shared.status !== "ok") return this.#destinationRefusal(place, shared, hidesAway);
    const willPropose = !approvedQueuedProposal && (decision.status === "propose" || asksFirst);
    const afterDecision = this.#evaluateAfter(caller, call, {
      allowPendingProposals: willPropose || dispatchingStagedItem !== undefined,
      queuedStart: dispatchingStagedItem !== undefined,
      hidesAway,
    });
    if (afterDecision.status === "refused") {
      return refusedAnswer(afterDecision.reason, afterDecision.message);
    }
    const away = String(place.projectId) !== String(caller.projectId);
    if (willPropose) {
      const shown = await this.#proposedPlace(input.windowId, caller, project, place);
      if (shown.status === "refused") return shown.answer;
      if (away || place.folderId !== undefined) {
        // Reading the other Project's checkout took a moment. The person may
        // have stopped the coordinator or changed its scope in it.
        const live = this.#ports.readThread(String(caller.id));
        if (live === undefined || !this.#readsAsCoordinator(live) || this.#isCoordinatorDone(live))
          return refusedAnswer(
            "unavailable",
            "The coordinator stopped before the work was proposed.",
          );
        const still = this.#decideDestination(live, place, [resolved]);
        if (still.status !== "ok") return this.#destinationRefusal(place, still, hidesAway);
        if (still.entryId !== destination.entryId) {
          return refusedAnswer(
            "unavailable",
            "The person removed that place from the scope before the work was proposed.",
          );
        }
      }
      this.#ports.counts.recordStart(input.callerThreadId, now);
      const modelNamed =
        resolved.choice !== undefined ||
        call.providerInstanceId !== undefined ||
        resolved.modelOptionValues !== undefined;
      const proposed = this.#ports.propose(
        caller.id,
        { title: call.title, intent: call.prompt },
        {
          ...(modelNamed
            ? { providerInstanceId: resolved.providerInstanceId, modelId: resolved.modelId }
            : {}),
          ...(resolved.modelOptionValues === undefined
            ? {}
            : { modelOptionValues: resolved.modelOptionValues }),
          executionPolicy: decision.level,
          ...(resolved.choice === undefined ? {} : { choice: resolved.choice }),
          ...(resolved.modelName === undefined ? {} : { modelName: resolved.modelName }),
          ...(request?.needsImages === true ? { needsImages: true } : {}),
          ...(request?.reviewedProviderKind === undefined
            ? {}
            : { reviewedProviderKind: request.reviewedProviderKind }),
          ...(call.reviews === undefined ? {} : { reviews: call.reviews }),
          ...(call.role === undefined ? {} : { role: call.role }),
          ...(call.risk === undefined ? {} : { risk: call.risk }),
          ...(flow === undefined ? {} : { flow: flow.name }),
          ...(afterDecision.dependencyIds.length === 0
            ? {}
            : { after: afterDecision.dependencyIds }),
          ...(call.baseFromDependency === true ? { baseFromDependency: true as const } : {}),
          ...(call.task === undefined ? {} : { task: call.task }),
          ...(call.size === undefined ? {} : { size: call.size }),
          ...shown.options,
          ...(caller.coordinatorWorkerLevel === undefined
            ? {}
            : { fixedWorkerLevel: true as const }),
        },
        input.assignmentId,
        ...(away ? [place.projectId] : []),
      );
      return proposed.status === "proposed"
        ? {
            result: {
              status: "proposed",
              proposalId: proposed.proposalId,
              message:
                decision.status === "propose"
                  ? "A person approves this worker before it starts."
                  : `${WORKER_ROLE_NAMES[resolved.choice?.role ?? "default"]} asks before using; a person approves this worker before it starts.`,
            },
            isError: false,
          }
        : refusedAnswer("unavailable", proposed.message);
    }
    if (afterDecision.status === "wait") {
      if (dispatchingStagedItem !== undefined) {
        // A prerequisite reopened between the sweep's check and this one. The
        // start keeps waiting as the item it already is. Queueing it again
        // would drop what the person approved (level, model, choice) and the
        // new item would start at the coordinator's level.
        return {
          result: {
            status: "queued",
            stagedStartId: dispatchingStagedItem.stagedStartId,
            waitingFor: this.#references(afterDecision.pendingIds, place.projectId),
          },
          isError: false,
        };
      }
      const stagedStartId = this.#ports.uuid();
      // Keep a stable assignment id so crash recovery replays idempotently
      // without creating duplicate workers or losing queued work.
      const assignmentId = input.assignmentId ?? stagedStartId;
      const item: QueuedCoordinatorStart = {
        stagedStartId,
        coordinatorThreadId: String(caller.id),
        projectId: String(place.projectId),
        ...(destination.entryId === undefined ? {} : { scopeEntryId: destination.entryId }),
        windowId: String(input.windowId),
        after: afterDecision.dependencyIds,
        ...(call.baseFromDependency === true ? { baseFromDependency: true as const } : {}),
        profileAllowsStart: input.profileAllowsStart,
        assignmentId,
        call,
        queuedAt: new Date(this.#ports.now()).toISOString(),
      };
      this.#queueStagedStart(item);
      this.#recordOrigin(String(caller.id), "staged-start", stagedStartId, input.scopeOrigin);
      return {
        result: {
          status: "queued",
          stagedStartId,
          waitingFor: this.#references(afterDecision.pendingIds, place.projectId),
        },
        isError: false,
      };
    }
    const overspent = this.#spendRefusal(caller, place.projectId);
    if (overspent !== undefined) return refusedAnswer("policy", overspent);
    if (!approvedQueuedProposal) this.#ports.counts.recordStart(input.callerThreadId, now);
    return await this.#createWorker(
      input.windowId,
      caller,
      project,
      call,
      effectiveLevel,
      resolved,
      request,
      approvedQueuedProposal ? "proposal" : "automatic",
      input.assignmentId,
      flow?.name,
      // In another Project a person approved the base its card showed.
      afterDecision.baseBranch ?? (away ? dispatchingStagedItem?.approvedBranchBase : undefined),
      afterDecision.dependencyIds,
      destination.entryId,
      dispatchingStagedStartId === undefined
        ? undefined
        : this.#dispatchingStaged.get(dispatchingStagedStartId),
      input.scopeOrigin,
    );
  }

  /** The base branch and folder a proposal shows the person, from its own Project. */
  async #proposedPlace(
    windowId: WindowId,
    coordinator: ThreadWithCheckout,
    project: BoundCheckoutProject,
    place: WorkerPlace,
  ): Promise<
    | {
        readonly status: "ok";
        readonly options: { readonly branchBase?: string; readonly destinationFolder?: string };
      }
    | { readonly status: "refused"; readonly answer: ToolAnswer }
  > {
    // The proposal keeps the folder by its path, which its Project turns back
    // into the folder a person approved when the work is approved.
    const folder =
      place.folderId === undefined ? undefined : approvedWorkingFolderRoot(project, place.folderId);
    if (folder !== undefined && folder.length > 512) {
      return {
        status: "refused",
        answer: refusedAnswer("policy", "That folder's path is too long for a proposal to show."),
      };
    }
    let branchBase: string | undefined = coordinator.deliveryTarget.proposedBaseBranch;
    if (String(place.projectId) !== String(coordinator.projectId)) {
      const target = await this.#destinationTarget(
        this.#ports.hostDispatchWindowId ?? windowId,
        place.projectId,
        project,
      );
      if (target === undefined) {
        return {
          status: "refused",
          answer: refusedAnswer("unavailable", "The Project's checkout could not be prepared."),
        };
      }
      branchBase = target.deliveryTarget.proposedBaseBranch;
    }
    return {
      status: "ok",
      options: {
        ...(branchBase === undefined ? {} : { branchBase }),
        ...(folder === undefined ? {} : { destinationFolder: folder }),
      },
    };
  }

  /** The base, remote and binding of a worker in another Project, read from that Project now. */
  async #destinationTarget(
    windowId: WindowId,
    projectId: ProjectId,
    project: { readonly name: string },
  ) {
    const prepared = await this.#ports
      .executeCode(
        windowId,
        decodeCheckoutThreadCommand({ kind: "prepare-code-project-checkout", projectId }),
        {},
      )
      .catch(() => undefined);
    if (prepared?.kind !== "checkout-prepared") return undefined;
    return {
      bindingRevisionId: prepared.bindingRevisionId,
      deliveryTarget: projectDeliveryTarget(
        project,
        prepared.checkout.head,
        decodeUtcTimestamp(new Date(this.#ports.now()).toISOString()),
      ),
    };
  }

  #branchPrefixOf(projectId: ProjectId): string | undefined {
    return resolveWorktreeSettingsForProject(this.#ports.readSettings()?.worktrees, projectId)
      .branchPrefix;
  }

  /** The branch of a worker's own, under its Project's prefix and past the names taken there. */
  async #workerBranch(input: {
    readonly windowId: WindowId;
    readonly projectId: ProjectId;
    readonly prefix: string | undefined;
    readonly threadId: string;
    readonly sourceBranch: string;
  }): Promise<string> {
    const { windowId, projectId, prefix, threadId, sourceBranch } = input;
    // A branch or tag named like the person's prefix blocks every name below
    // it, so a chosen prefix is checked against the names that exist.
    const names =
      prefix === undefined
        ? undefined
        : await this.#ports
            .executeCode(
              windowId,
              decodeCheckoutThreadCommand({ kind: "list-code-worktree-branch-names", projectId }),
              {},
            )
            .catch(() => undefined);
    return deriveDeliveryBranch({
      baseBranch: sourceBranch,
      shortId: threadId.replace(/-/g, "").slice(0, 12),
      prefix,
      existingBranches: names?.kind === "worktree-branch-names-listed" ? names.names : undefined,
    });
  }

  /** Where an approved proposal's work goes: its Project, and the folder its path still names there. */
  #placeOfProposal(proposal: CodePlannerWorkProposal): WorkerPlace | "folder-gone" {
    const path = proposal.workerOptions?.destinationFolder;
    if (path === undefined) return { projectId: proposal.projectId };
    const project = this.#ports.readProject(proposal.projectId);
    const folderId =
      project?.type === THREAD_ROUTE.checkout ? approvedWorkingFolderId(project, path) : undefined;
    return folderId === undefined ? "folder-gone" : { projectId: proposal.projectId, folderId };
  }

  /**
   * Whether a proposal's coordinator still works and the place its work goes to
   * stands in the scope now. A folder no longer approved leaves its Project to
   * decide. Whether work may start there is asked again as it starts.
   */
  proposalInScope(proposal: CodePlannerWorkProposal): boolean {
    const coordinator = this.#ports.readThread(String(proposal.plannerThreadId));
    if (
      coordinator?.coordinatorScope === undefined ||
      !this.#readsAsCoordinator(coordinator) ||
      proposal.fromCoordinator !== true
    ) {
      return false;
    }
    const place = this.#placeOfProposal(proposal);
    return placesHold(
      String(coordinator.projectId),
      coordinatorPlaces(coordinator.coordinatorScope),
      place === "folder-gone"
        ? { projectId: String(proposal.projectId) }
        : { projectId: String(place.projectId), folderId: place.folderId },
    );
  }

  /**
   * Why no approval of this proposal can go through now, whatever model it
   * names. Whoever reads the coordinator's Project sees it, so it names no
   * other Project.
   */
  approvalBlocked(proposal: CodePlannerWorkProposal): string | undefined {
    const coordinator = this.#ports.readThread(String(proposal.plannerThreadId));
    if (coordinator === undefined) return "The thread that proposed this is gone.";
    if (coordinator.lifecycle !== "active")
      return "The coordinator that proposed this is archived.";
    if (this.#isCoordinatorDone(coordinator))
      return "The coordinator that proposed this is marked Done.";
    if (!this.#readsAsCoordinator(coordinator))
      return "The thread that proposed this is no longer a coordinator.";
    const place = this.#placeOfProposal(proposal);
    const decision: CoordinatorDestinationDecision =
      place === "folder-gone"
        ? { status: "folder-gone" }
        : this.#decideDestination(coordinator, place, []);
    if (decision.status === "ok") return undefined;
    if (decision.status === "closed") return "Its Project is closed to this coordinator now.";
    return decision.status === "folder-gone"
      ? "Its folder is no longer approved in the Project."
      : "You removed this place from the coordinator.";
  }

  /** The Project whose provider rule stops this proposal's work now, and the sentence naming it. */
  refusingProviderRule(
    proposal: CodePlannerWorkProposal,
    model?: CoordinatorScopeModel,
  ): { readonly projectId: ProjectId; readonly message: string } | undefined {
    const coordinator = this.#ports.readThread(String(proposal.plannerThreadId));
    const place = this.#placeOfProposal(proposal);
    if (coordinator === undefined || place === "folder-gone") return undefined;
    const { providerInstanceId, modelId } = proposal.workerOptions ?? {};
    const proposed =
      providerInstanceId === undefined || modelId === undefined
        ? undefined
        : { providerInstanceId: String(providerInstanceId), modelId: String(modelId) };
    const asked = model ?? proposed;
    const decision = this.#decideDestination(
      coordinator,
      place,
      asked === undefined ? [] : [asked],
    );
    if (decision.status !== "closed" || decision.reason !== "provider-rule") return undefined;
    return {
      projectId: decision.projectId as ProjectId,
      message: this.#providerRuleMessage(decision.projectId),
    };
  }

  /**
   * Puts a worker that exists before its first message on the queue's record,
   * in the step that confirms its proposal. The queue settles it by whether a
   * turn began, so a host that stops in between still tells the person that the
   * first turn did not start. A coordinator in one Project keeps its behaviour.
   */
  approvedWorkerMade(
    proposal: CodePlannerWorkProposal,
    workerId: ThreadId,
    /** The host sends the first message now, and settles this itself. */
    sending: boolean,
  ): void {
    const coordinator = this.#ports.readThread(String(proposal.plannerThreadId));
    if (
      proposal.fromCoordinator !== true ||
      coordinator === undefined ||
      (coordinator.coordinatorScope === undefined &&
        String(coordinator.projectId) === String(proposal.projectId)) ||
      this.#startOfApproved(proposal) !== undefined
    ) {
      return;
    }
    const place = this.#placeOfProposal(proposal);
    this.#queueStagedStart(
      this.#approvedQueueItem({
        proposal,
        coordinator,
        place: place === "folder-gone" ? { projectId: proposal.projectId } : place,
        entryId: undefined,
        windowId: this.#ports.hostDispatchWindowId ?? ROUTINE_HOST_SCOPE_ID,
        after: (this.#ports.readThread(String(workerId))?.coordinatorAfter ?? []).map(String),
        stagedStartId: this.#ports.uuid(),
      }),
    );
    if (sending) this.#sendingFirstMessage.add(String(proposal.id));
    else this.#sendingFirstMessage.delete(String(proposal.id));
  }

  #startOfApproved(proposal: CodePlannerWorkProposal): QueuedCoordinatorStart | undefined {
    return this.#openStagedFor(String(proposal.plannerThreadId)).find(
      (item) => item.assignmentId === String(proposal.id),
    );
  }

  /**
   * Whether any turn of this worker is on record. The journal has a turn before
   * the runtime does, so one that failed in between has its message there, and
   * sending that message again would put it in the thread twice.
   */
  #hasTurnOnRecord(workerId: string): boolean {
    return (
      this.#ports.threadActivity(workerId).latestTurn !== undefined ||
      this.#ports.turnOnRecord?.(workerId) === true
    );
  }

  /**
   * Sends a worker a person approved from another Project its first message, as
   * the queue does. False only when no turn began, so nobody sends it twice.
   */
  async startApprovedWorker(
    proposal: CodePlannerWorkProposal,
    workerId: ThreadId,
    /** The window whose person approved it: the turn has that person's standing. */
    approvedFrom: WindowId,
  ): Promise<boolean> {
    let message: string | undefined;
    let began = false;
    try {
      const coordinator = this.#ports.readThread(String(proposal.plannerThreadId));
      if (coordinator !== undefined) {
        const hop = this.#hopFrom(String(coordinator.id));
        const turn = await this.#ports.startHostTurn(
          workerId,
          proposal.intent,
          coordinatorSender(coordinator),
          this.#ports.scopeOriginOfWindow?.(approvedFrom),
        );
        if (turn.status === "started") {
          began = true;
          this.#ports.counts.recordHostTurn(String(workerId), {
            operationId: turn.operationId,
            hop,
          });
        } else {
          message = turn.message;
        }
      }
    } catch (error) {
      this.#ports.onError?.("An approved worker's first message could not be followed up.", error);
    }
    // A turn that began and then failed has the message on record all the same.
    began ||= this.#hasTurnOnRecord(String(workerId));
    try {
      const item = this.#startOfApproved(proposal);
      if (item !== undefined && began) {
        this.#settleStagedStart(item.coordinatorThreadId, item.stagedStartId, "dispatched", {
          workerThreadId: String(workerId),
        });
      } else if (item !== undefined) {
        await this.#recordStagedWorker(item, {
          workerThreadId: String(workerId),
          reference: `${String(workerId)}@${String(proposal.projectId)}`,
          firstTurn: "not-started",
          message,
        });
      }
    } catch (error) {
      // The start stays on the queue's record, and the next sweep settles it.
      this.#ports.onError?.("An approved worker's start could not be recorded.", error);
    } finally {
      this.#sendingFirstMessage.delete(String(proposal.id));
    }
    return began;
  }

  /**
   * The creation a person's approval of a coordinator's proposal runs. Work in
   * another Project begins from that Project's own branch and remote, whatever
   * the approving client sent. The returned check stops the worker when the
   * scope changes while it is made.
   */
  async approvedCreation(input: {
    readonly windowId: WindowId;
    readonly proposal: CodePlannerWorkProposal;
    readonly creation: ApprovedPlannerWorkCreation;
  }): Promise<
    | {
        readonly status: "ok";
        readonly creation: CheckoutPlannerThreadCreation;
        readonly creationRefusal?: () => string | undefined;
        readonly holdReason?: () => string | undefined;
        /** Called once the approval is settled, whatever came of it. */
        readonly done?: () => void;
      }
    | {
        readonly status: "refused";
        readonly reason: CodePlannerProposalRefusalReason;
        readonly message: string;
      }
  > {
    const { proposal, creation } = input;
    if (proposal.fromCoordinator !== true) return await this.#placeApproved(input, undefined);
    const place = this.#placeOfProposal(proposal);
    const work: WorkBeingMade = {
      coordinatorId: String(proposal.plannerThreadId),
      projectId: proposal.projectId,
      folderId: place === "folder-gone" ? undefined : place.folderId,
      title: proposal.title,
      subjectId: String(proposal.id),
      threadId: String(
        creation.kind === THREAD_COMMAND.checkout.create ? creation.thread.id : creation.threadId,
      ),
      approved: true,
      guarded:
        this.#ports.readThread(String(proposal.plannerThreadId))?.coordinatorScope !== undefined,
      overtaken: undefined,
    };
    this.#beingMade.add(work);
    const done = () => void this.#beingMade.delete(work);
    try {
      const placed = await this.#placeApproved(input, work);
      if (placed.status === "ok") return { ...placed, done };
      done();
      return placed;
    } catch (error) {
      done();
      throw error;
    }
  }

  async #placeApproved(
    input: Parameters<CoordinatorService["approvedCreation"]>[0],
    work: WorkBeingMade | undefined,
  ): ReturnType<CoordinatorService["approvedCreation"]> {
    const { proposal, creation } = input;
    const refused = (message: string) =>
      ({ status: "refused", reason: "creation-not-started", message }) as const;
    const coordinator = this.#ports.readThread(String(proposal.plannerThreadId));
    if (proposal.fromCoordinator !== true || coordinator?.coordinatorScope === undefined) {
      if (
        coordinator !== undefined &&
        String(coordinator.projectId) !== String(proposal.projectId)
      ) {
        return refused(
          this.#destinationMessage({ projectId: proposal.projectId }, { status: "out-of-scope" }),
        );
      }
      return creation.kind === "create-host-placed-worker"
        ? refused(WORK_AT_HOME)
        : { status: "ok", creation };
    }
    const proposed = this.#placeOfProposal(proposal);
    if (proposed === "folder-gone") {
      return refused(
        this.#destinationMessage({ projectId: proposal.projectId }, { status: "folder-gone" }),
      );
    }
    const managed = creation.kind === THREAD_COMMAND.checkout.createManaged ? creation : undefined;
    const model = creation.kind === THREAD_COMMAND.checkout.create ? creation.thread : creation;
    const away = String(proposed.projectId) !== String(coordinator.projectId);
    // At home the person's review offers the Project's folders, and the one
    // they chose there has to stand in the scope as well. Elsewhere only the
    // proposal names a folder.
    const reviewed = away ? undefined : managed?.workingFolderId;
    const place =
      proposed.folderId === undefined && reviewed !== undefined
        ? { ...proposed, folderId: reviewed }
        : proposed;
    const decision = this.#decideDestination(coordinator, place, [model]);
    if (decision.status !== "ok") return refused(this.#destinationMessage(place, decision, true));
    const creationRefusal = () =>
      this.#creationRefusal({
        coordinatorId: String(coordinator.id),
        place,
        entryId: decision.entryId,
        model,
        unasked: false,
        work,
        namesNone: true,
      });
    const holdReason = () =>
      work?.overtaken ??
      this.#holdReason(String(coordinator.id), place, (entryId) => entryId === decision.entryId);
    const checks = { creationRefusal, holdReason };
    const needsWorktree = () =>
      refused("This worker needs a worktree of its own. Choose a new worktree for it.");
    if (!away) {
      if (creation.kind === "create-host-placed-worker") return refused(WORK_AT_HOME);
      if (place.folderId === undefined) return { status: "ok", creation, ...checks };
      if (managed === undefined) return needsWorktree();
      const { workingDirectory: _directory, workingFolderId: _folder, ...rest } = managed;
      return {
        status: "ok",
        creation: { ...rest, workingFolderId: place.folderId },
        ...checks,
      };
    }
    if (creation.kind === THREAD_COMMAND.checkout.create) return needsWorktree();
    const project = this.#ports.readProject(place.projectId);
    const target =
      project === undefined
        ? undefined
        : await this.#destinationTarget(input.windowId, place.projectId, project);
    if (target === undefined) return refused("The Project's checkout could not be prepared.");
    // The base the person read on the card, also when that Project's checkout
    // stands on another branch now.
    const sourceBranch =
      proposal.workerOptions?.branchBase ?? target.deliveryTarget.proposedBaseBranch;
    // Only what a person decides is taken from the request. A client may send
    // more, copied from the coordinator, which says nothing about this Project.
    return {
      status: "ok",
      creation: {
        kind: THREAD_COMMAND.checkout.createManaged,
        threadId: creation.threadId,
        projectId: place.projectId,
        title: creation.title,
        providerInstanceId: creation.providerInstanceId,
        modelId: creation.modelId,
        ...(creation.modelOptionValues === undefined
          ? {}
          : { modelOptionValues: creation.modelOptionValues }),
        executionPolicy: creation.executionPolicy,
        permissionPersistence: creation.permissionPersistence,
        ...(place.folderId === undefined ? {} : { workingFolderId: place.folderId }),
        bindingRevisionId: target.bindingRevisionId,
        deliveryTarget: {
          ...target.deliveryTarget,
          proposedBaseBranch: sourceBranch,
          branchIntent: await this.#workerBranch({
            windowId: input.windowId,
            projectId: place.projectId,
            prefix: this.#branchPrefixOf(place.projectId),
            threadId: String(creation.threadId),
            sourceBranch,
          }),
        },
        sourceBranch,
        startFromOrigin: false,
      },
      ...checks,
    };
  }

  /**
   * Why work a person approved is held for them when no worker was made: they
   * ended the coordinator or took the place out. A Project that only closed
   * holds nothing.
   */
  #holdReason(
    coordinatorId: string,
    place: WorkerPlace,
    /** Whether the place's entry now is the one the work was approved under. */
    sameEntry: (entryId: string | undefined) => boolean,
  ): string | undefined {
    const coordinator = this.#ports.readThread(coordinatorId);
    if (coordinator === undefined) return STOPPED_REASON;
    if (!this.#readsAsCoordinator(coordinator) || this.#isCoordinatorDone(coordinator))
      return this.#endedReason(coordinator);
    const decision = this.#decideDestination(coordinator, place, []);
    if (decision.status === "closed") return undefined;
    return decision.status === "ok" && sameEntry(decision.entryId) ? undefined : REMOVED_REASON;
  }

  /**
   * The same for an approval an earlier host left unfinished, from what is on
   * record alone. An entry the person added after they approved is another one.
   */
  approvalHoldReason(proposal: CodePlannerWorkProposal): string | undefined {
    if (proposal.fromCoordinator !== true) return undefined;
    const ended = this.#ports.coordinatorEndedSinceApproval?.(String(proposal.id));
    if (ended !== undefined) return ENDED_REASONS[ended];
    const place = this.#placeOfProposal(proposal);
    const coordinatorId = String(proposal.plannerThreadId);
    const scope = this.#ports.readThread(coordinatorId)?.coordinatorScope;
    const approvedAt = Date.parse(proposal.creationAttempt?.admittedAt ?? proposal.proposedAt);
    const entries = [...(scope?.projects ?? []), ...(scope?.folders ?? [])];
    return this.#holdReason(
      coordinatorId,
      place === "folder-gone" ? { projectId: proposal.projectId } : place,
      (entryId) => {
        const entry = entries.find((known) => known.entryId === entryId);
        return entry?.addedAt === undefined || Date.parse(entry.addedAt) <= approvedAt;
      },
    );
  }

  /** Each id with the Project its thread is in; one with no thread yet stands beside the start. */
  #references(ids: ReadonlyArray<string>, beside: string): ReadonlyArray<string> {
    return ids.map((id) => `${id}@${String(this.#ports.readThread(id)?.projectId ?? beside)}`);
  }

  /** Work starts unasked only where every Project it touches says so. */
  #startingFor(
    settings: CheckoutSettings | undefined,
    projectIds: ReadonlyArray<ProjectId | undefined>,
  ): CoordinatorStartingChoice {
    return projectIds.every(
      (projectId) =>
        coordinatorStartingFor({
          settings: settings?.coordinatorStarting,
          overrides: settings?.coordinatorStartingByProject,
          projectId: String(projectId ?? ""),
        }) === "start-without-asking",
    )
      ? "start-without-asking"
      : "propose-for-approval";
  }

  /** Why the spend ceiling stops new work, at home or where the work goes. */
  #spendRefusal(coordinator: ThreadWithCheckout, destinationId: ProjectId): string | undefined {
    for (const projectId of new Set([coordinator.projectId, destinationId])) {
      const spend = this.#ports.spendCeilingAvailable?.({ projectId, threadId: coordinator.id });
      if (spend !== undefined && !spend.ok) return spend.message;
    }
    return undefined;
  }

  /** Whether the person's scope lets new work on this model go there now. */
  #decideDestination(
    coordinator: ThreadWithCheckout,
    place: WorkerPlace,
    models: ReadonlyArray<CoordinatorScopeModel>,
  ): CoordinatorDestinationDecision {
    return decideCoordinatorDestination({
      place: coordinator,
      projectId: String(place.projectId),
      folderId: place.folderId === undefined ? undefined : String(place.folderId),
      // With no scope the home Project's own checks decide, as they always did.
      destination:
        coordinator.coordinatorScope === undefined
          ? undefined
          : this.#scopeProjectFacts(place.projectId),
      ruleProjectIds: this.#ruleProjects(coordinator),
      models: [modelOf(coordinator), ...models],
      admits: (projectId, model) => this.#projectAdmits(projectId, model),
    });
  }

  #destinationRefusal(
    place: WorkerPlace,
    decision: Exclude<CoordinatorDestinationDecision, { readonly status: "ok" }>,
    /** The turn does not hold the scope, so it hears no other Project's name. */
    namesNone: boolean,
  ): ToolAnswer {
    const message = this.#destinationMessage(place, decision, namesNone);
    if (decision.status === "out-of-scope") return refusedAnswer("policy", message);
    return refusedAnswer(
      decision.status === "closed" && decision.reason === "provider-rule"
        ? "model-not-eligible"
        : "unavailable",
      message,
    );
  }

  #destinationMessage(
    place: WorkerPlace,
    decision: Exclude<CoordinatorDestinationDecision, { readonly status: "ok" }>,
    namesNone = false,
  ): string {
    switch (decision.status) {
      case "out-of-scope":
        return place.folderId === undefined
          ? "That Project is not in this coordinator's scope. Only the person can add it."
          : "That folder is not in this coordinator's scope. Only the person can add it.";
      case "folder-gone":
        return "That folder is no longer approved in its Project. The person can choose another.";
      case "closed":
        switch (decision.reason) {
          case "project-unavailable":
            return "That Project is archived or gone, so nothing starts there.";
          case "agents-off":
            return "That Project keeps agents in other Projects out, so nothing starts there.";
          case "provider-rule":
            return namesNone
              ? ASSIGNMENT_MODEL_REFUSAL
              : this.#providerRuleMessage(decision.projectId);
        }
    }
  }

  /**
   * Why a worker being made may no longer be recorded: the person changed the
   * scope, closed the Project or stopped the coordinator while its worktree
   * was made. Read as the thread is recorded, so whichever is recorded first
   * holds.
   */
  #creationRefusal(input: {
    readonly coordinatorId: string;
    readonly place: WorkerPlace;
    readonly entryId: string | undefined;
    readonly model: CoordinatorScopeModel;
    readonly unasked: boolean;
    readonly work: WorkBeingMade | undefined;
    /** Where the work came from, when a turn or a queued start makes the worker. */
    readonly origin?: CoordinatorScopeOrigin | undefined;
    /** An agent's turn without the scope is told the reason. */
    readonly namesNone?: boolean;
  }): string | undefined {
    if (input.work?.overtaken !== undefined) return input.work.overtaken;
    const coordinator = this.#ports.readThread(input.coordinatorId);
    if (coordinator === undefined) return "The coordinator is gone.";
    const away = String(input.place.projectId) !== String(coordinator.projectId);
    if (!this.#readsAsCoordinator(coordinator) || this.#isCoordinatorDone(coordinator)) {
      return "The coordinator stopped before the worker was made.";
    }
    const decision = this.#decideDestination(coordinator, input.place, [input.model]);
    if (decision.status !== "ok")
      return this.#destinationMessage(input.place, decision, input.namesNone);
    if (decision.entryId !== input.entryId) {
      return "The person removed that place from the scope before the worker was made.";
    }
    if (
      (away || input.place.folderId !== undefined) &&
      input.origin !== undefined &&
      !this.#originStands(input.origin)
    )
      return LOST_ORIGIN_REASON;
    return away &&
      input.unasked &&
      this.#startingFor(this.#ports.readSettings(), [
        coordinator.projectId,
        input.place.projectId,
      ]) !== "start-without-asking"
      ? "Starting workers there needs the person's approval now."
      : undefined;
  }

  /**
   * The review flow a `start` names, or why it cannot take one. The cases
   * that make a flow unavailable are decided by the pure
   * `reviewFlowStartUnavailable`, before the name is looked up. Left out, the
   * worker gets no flow.
   */
  #flowNamed(
    call: CoordinatorStartInput,
    facts: {
      readonly projectId: string;
      readonly settings: CheckoutSettings | undefined;
      readonly linked: boolean;
      /** The calling coordinator keeps its own Review flows choice of Off. */
      readonly coordinatorOff: boolean;
    },
  ):
    | { readonly status: "resolved"; readonly flow: ReviewFlow | undefined }
    | { readonly status: "refused"; readonly answer: ToolAnswer } {
    if (call.flow === undefined) return { status: "resolved", flow: undefined };
    const unavailable = reviewFlowStartUnavailable({
      projectOff: reviewFlowsOffForProject(facts.settings?.reviewFlowsByProject, facts.projectId),
      coordinatorOff: facts.coordinatorOff,
      task: call.task,
      linked: facts.linked,
    });
    if (unavailable !== undefined) {
      return {
        status: "refused",
        answer: refusedAnswer(
          "flow-unavailable",
          REVIEW_FLOW_START_UNAVAILABLE_MESSAGES[unavailable],
        ),
      };
    }
    const document = this.#ports.readReviewFlows?.();
    const flow = document === undefined ? undefined : findReviewFlow(document, call.flow);
    if (flow !== undefined) return { status: "resolved", flow };
    const flows = document?.flows.map((entry) => entry.name) ?? [];
    return {
      status: "refused",
      answer: {
        result: {
          status: "refused",
          reason: "flow-unknown",
          message:
            flows.length === 0
              ? "This host has no review flows. Start the worker without flow."
              : `No review flow has that name. Name one of: ${flows.join(", ")}.`,
          flows,
        },
        isError: true,
      },
    };
  }

  /**
   * Runs {@link chooseWorkerModel} again for a pending proposal in the
   * Builder role, for **Use Builder instead**. Answers the new model and
   * choice, or why there is none.
   */
  rechooseAsBuilder(
    coordinatorThreadId: string,
    filters: { readonly needsImages?: boolean; readonly reviewedProviderKind?: string } = {},
    /** The Project the proposed work goes to; absent is the coordinator's own. */
    destinationId?: ProjectId,
  ):
    | { readonly status: "chosen"; readonly resolved: ResolvedWorkerModel }
    | { readonly status: "refused"; readonly message: string } {
    const caller = this.#ports.readThread(coordinatorThreadId);
    const project =
      caller === undefined ? undefined : this.#ports.readProject(destinationId ?? caller.projectId);
    const roles = caller === undefined ? undefined : this.#rolesFor(caller, destinationId);
    if (caller === undefined || project === undefined || roles === undefined) {
      return { status: "refused", message: "This proposal's roles are unavailable." };
    }
    // The request's own filters stay: a review stays off the reviewed
    // provider, and work that needs images stays on a model that reads them.
    const choice = chooseWorkerModel(roles, this.#choiceFacts(caller, project, roles), {
      task: filters.reviewedProviderKind === undefined ? "feature" : "review",
      size: "normal",
      role: "builder",
      why: "Use Builder instead",
      ...(filters.needsImages === true ? { needsImages: true } : {}),
      ...(filters.reviewedProviderKind === undefined
        ? {}
        : { reviewedProviderKind: filters.reviewedProviderKind }),
    });
    if (choice.kind === "refused") return { status: "refused", message: choice.message };
    return {
      status: "chosen",
      resolved: this.#resolvedFrom(project, choice, undefined, undefined, {
        ...(filters.needsImages === true ? { needsImages: true } : {}),
        ...(filters.reviewedProviderKind === undefined
          ? {}
          : { reviewedProviderKind: filters.reviewedProviderKind }),
      }),
    };
  }

  #chooseFromRoles(
    caller: ThreadWithCheckout,
    project: Project,
    roles: WorkerRoles,
    call: CoordinatorStartInput,
    holdsScope: boolean,
    /** The Build role of the flow the start names; it stands in for the role `size` picks. */
    flowBuildRole: CoordinatorWorkerRole | undefined,
  ):
    | {
        readonly status: "chosen";
        readonly resolved: ResolvedWorkerModel;
        readonly request: WorkerChoiceRequest;
        readonly asksFirst: boolean;
      }
    | { readonly status: "refused"; readonly answer: ToolAnswer } {
    const card = () => this.#roleCard(caller, project, roles, holdsScope).join("\n");
    const named = (reference: string | undefined) =>
      reference === undefined || (!holdsScope && this.#namesWorkElsewhere(caller, reference))
        ? undefined
        : this.#ownWorker(caller, reference);
    const retried = named(call.retries);
    if (call.retries !== undefined && retried === undefined) {
      return {
        status: "refused",
        answer: refusedAnswer("policy", "retries names no worker this coordinator started."),
      };
    }
    const reviewed = named(call.reviews);
    if (call.reviews !== undefined && reviewed === undefined) {
      return {
        status: "refused",
        answer: refusedAnswer("policy", "reviews names no worker this coordinator started."),
      };
    }
    const reviewedKind =
      reviewed === undefined
        ? undefined
        : this.#ports.candidateFacts?.(project, reviewed).providerKind;
    // With roles set up the host chooses unless the coordinator provides an
    // explicit `why` override naming both providerInstanceId and modelId.
    if (call.providerInstanceId !== undefined || call.modelId !== undefined) {
      if (
        call.providerInstanceId === undefined ||
        call.modelId === undefined ||
        call.why === undefined
      ) {
        return {
          status: "refused",
          answer: refusedAnswer(
            "policy",
            `Raw provider and model ids are not accepted without why: name task and size, or role or model (a handle) or providerInstanceId + modelId with a why.\n${card()}`,
          ),
        };
      }
      let resolvedProviderId = call.providerInstanceId;
      if (this.#ports.providerModels !== undefined) {
        const matched = resolveProviderInstanceIdentifier(
          call.providerInstanceId,
          this.#ports.providerModels(),
        );
        if (matched === "ambiguous") {
          return {
            status: "refused",
            answer: refusedAnswer(
              "provider-unavailable",
              `Multiple providers match "${call.providerInstanceId}"; name its exact providerInstanceId.`,
            ),
          };
        }
        if (matched === undefined) {
          return {
            status: "refused",
            answer: refusedAnswer(
              "provider-unavailable",
              `No provider "${call.providerInstanceId}" is set up on this host.`,
            ),
          };
        }
        if (matched.enabled === false) {
          return {
            status: "refused",
            answer: refusedAnswer(
              "provider-unavailable",
              `Provider "${matched.displayName ?? matched.providerInstanceId}" is disabled on this host.`,
            ),
          };
        }
        resolvedProviderId = matched.providerInstanceId;
      } else if (!this.#ports.providerKnown(call.providerInstanceId)) {
        return {
          status: "refused",
          answer: refusedAnswer(
            "provider-unavailable",
            "That provider is not available on this host.",
          ),
        };
      }
      const candidateRef: WorkerModelRef = {
        providerInstanceId: resolvedProviderId as ProviderInstanceId,
        modelId: call.modelId as ProviderModelId,
      };
      const choiceFacts = this.#choiceFacts(caller, project, roles);
      const fact = this.#ports.candidateFacts?.(project, candidateRef);
      if (fact !== undefined) {
        if (fact.notReady === "model-not-offered") {
          return {
            status: "refused",
            answer: refusedAnswer(
              "model-not-eligible",
              `${fact.label} (${fact.providerName}) is not offered by its provider.\n${card()}`,
            ),
          };
        }
        if (fact.notReady !== undefined) {
          return {
            status: "refused",
            answer: refusedAnswer(
              "provider-unavailable",
              `${fact.providerName} is not ready (${fact.notReady}).\n${card()}`,
            ),
          };
        }
        if (!fact.allowed) {
          return {
            status: "refused",
            answer: refusedAnswer(
              "model-not-eligible",
              `This Project's provider rule does not allow ${fact.label} (${fact.providerName}).\n${card()}`,
            ),
          };
        }
        if (fact.usageLimit !== undefined) {
          return {
            status: "refused",
            answer: refusedAnswer(
              "rate-limited",
              `${fact.label} (${fact.providerName}) is at its usage limit.\n${card()}`,
            ),
          };
        }
        if (!fact.toolsVerified) {
          return {
            status: "refused",
            answer: refusedAnswer(
              "model-not-eligible",
              `${fact.label} (${fact.providerName}) cannot start a worker because its tools are not verified.\n${card()}`,
            ),
          };
        }
        if (call.needsImages === true && !fact.readsImages && !choiceFacts.seesImagesAvailable) {
          return {
            status: "refused",
            answer: refusedAnswer(
              "model-not-eligible",
              `${fact.label} (${fact.providerName}) cannot read images and Sees images is unavailable for this Project.\n${card()}`,
            ),
          };
        }
      }
      const roleTier: Readonly<Record<CoordinatorWorkerRole, number>> = {
        quick: 0,
        default: 1,
        slow: 1,
        deep: 2,
      };
      const sizedRole = requestedWorkerRole({
        task: call.task ?? "feature",
        size: call.size ?? "normal",
        risk: call.risk,
        flowBuildRole,
      });
      const retryFloor =
        retried === undefined ? undefined : workerRoleAbove(retried.coordinatorChoice?.role);
      const explicitRole: CoordinatorWorkerRole | undefined =
        call.role === "quick-edit"
          ? "quick"
          : call.role === "hard-problems"
            ? "deep"
            : call.role === "reviewer"
              ? "slow"
              : call.role === "builder"
                ? "default"
                : undefined;
      if (
        explicitRole !== undefined &&
        retryFloor !== undefined &&
        roleTier[explicitRole] < roleTier[retryFloor]
      ) {
        return {
          status: "refused",
          answer: refusedAnswer(
            "policy",
            `A retry starts at ${WORKER_ROLE_NAMES[retryFloor]} or above; it never goes down a tier.\n${card()}`,
          ),
        };
      }
      const askedRole: CoordinatorWorkerRole =
        explicitRole !== undefined
          ? explicitRole
          : retryFloor !== undefined && roleTier[retryFloor] > roleTier[sizedRole]
            ? retryFloor
            : sizedRole;
      const askedSlot = effectiveWorkerRoleSlot(roles, askedRole);
      const roleFromCall: CoordinatorWorkerRole =
        askedSlot === undefined || askedSlot.candidates.length === 0 ? "default" : askedRole;
      const asksFirst =
        effectiveWorkerRoleSlot(roles, askedRole)?.askBeforeUsing === true ||
        effectiveWorkerRoleSlot(roles, roleFromCall)?.askBeforeUsing === true ||
        WORKER_ROLE_ORDER.some((slotRole) => {
          const slot = effectiveWorkerRoleSlot(roles, slotRole);
          return (
            slot?.askBeforeUsing === true &&
            slot.candidates.some(
              (candidate) =>
                String(candidate.providerInstanceId) === resolvedProviderId &&
                String(candidate.modelId) === call.modelId,
            )
          );
        });
      const request: WorkerChoiceRequest = {
        task: call.task ?? "feature",
        size: call.size ?? "normal",
        why: call.why,
        ...(retried === undefined
          ? {}
          : {
              retries:
                retried.coordinatorChoice === undefined
                  ? {}
                  : { role: retried.coordinatorChoice.role },
            }),
        ...(reviewedKind === undefined ? {} : { reviewedProviderKind: reviewedKind }),
        ...(call.risk === undefined ? {} : { risk: call.risk }),
        ...(call.role === undefined ? {} : { role: call.role }),
        ...(call.needsImages === undefined ? {} : { needsImages: call.needsImages }),
        ...(flowBuildRole === undefined ? {} : { flowBuildRole }),
      };
      return {
        status: "chosen",
        resolved: {
          providerInstanceId: resolvedProviderId,
          modelId: call.modelId,
          choice: {
            role: roleFromCall,
            rank: "chosen",
            why: call.why,
            ...(call.needsImages === true ? { needsImages: true as const } : {}),
            ...(reviewedKind === undefined
              ? {}
              : { reviewedProviderKind: reviewedKind.slice(0, 128) }),
          },
          ...(fact?.label === undefined ? {} : { modelName: fact.label.slice(0, 256) }),
          ...(call.needsImages === true ? { needsImages: true as const } : {}),
          ...(reviewedKind === undefined ? {} : { reviewedProviderKind: reviewedKind }),
        },
        request,
        asksFirst,
      };
    }
    if (call.task === undefined || call.size === undefined) {
      return {
        status: "refused",
        answer: refusedAnswer("policy", `Name task and size.\n${card()}`),
      };
    }
    const request: WorkerChoiceRequest = {
      task: call.task,
      size: call.size,
      ...(retried === undefined
        ? {}
        : {
            retries:
              retried.coordinatorChoice === undefined
                ? {}
                : { role: retried.coordinatorChoice.role },
          }),
      ...(reviewedKind === undefined ? {} : { reviewedProviderKind: reviewedKind }),
      ...(call.risk === undefined ? {} : { risk: call.risk }),
      ...(call.role === undefined ? {} : { role: call.role }),
      ...(call.model === undefined ? {} : { model: call.model }),
      ...(call.needsImages === undefined ? {} : { needsImages: call.needsImages }),
      ...(call.why === undefined ? {} : { why: call.why }),
      ...(flowBuildRole === undefined ? {} : { flowBuildRole }),
    };
    const choice = chooseWorkerModel(roles, this.#choiceFacts(caller, project, roles), request);
    if (choice.kind === "refused") {
      return {
        status: "refused",
        answer: refusedAnswer(
          choice.reason,
          [
            choice.message,
            ...this.#verdictLines(caller, project, choice.perCandidate),
            card(),
          ].join("\n"),
        ),
      };
    }
    return {
      status: "chosen",
      resolved: this.#resolvedFrom(
        project,
        choice,
        call.role !== undefined || call.model !== undefined ? call.why : undefined,
        undefined,
        request,
      ),
      request,
      asksFirst: choice.kind === "propose",
    };
  }

  #resolvedFrom(
    project: Project,
    choice: Extract<WorkerModelChoice, { readonly kind: "start" | "propose" }>,
    why: string | undefined,
    reasonPrefix?: string,
    filters: Pick<WorkerChoiceRequest, "needsImages" | "reviewedProviderKind"> = {},
  ): ResolvedWorkerModel {
    const reason =
      reasonPrefix === undefined
        ? choice.reason
        : [reasonPrefix, choice.reason].filter((part) => part !== undefined).join("; ");
    const label = this.#ports.candidateFacts?.(project, choice.candidate).label;
    return {
      providerInstanceId: String(choice.candidate.providerInstanceId),
      modelId: String(choice.candidate.modelId),
      choice: {
        role: choice.role,
        rank: choice.rank,
        ...(reason === undefined || reason === "" ? {} : { reason: reason.slice(0, 400) }),
        ...(why === undefined ? {} : { why }),
        // The start's filters, so a later move to the next model keeps them.
        ...(filters.needsImages === true ? { needsImages: true as const } : {}),
        ...(filters.reviewedProviderKind === undefined
          ? {}
          : { reviewedProviderKind: filters.reviewedProviderKind.slice(0, 128) }),
      },
      ...(label === undefined ? {} : { modelName: label.slice(0, 256) }),
    };
  }

  /**
   * What the host knows of one model for a worker in this Project. In an
   * assignment that spans Projects every one of them must allow it.
   */
  #candidateFact(
    coordinator: ThreadWithCheckout,
    project: Project,
    model: WorkerModelRef,
  ): CoordinatorCandidateFacts | undefined {
    const known = this.#ports.candidateFacts?.(project, model);
    return known?.allowed === true &&
      this.#ruleProjects(coordinator).some((projectId) => !this.#projectAdmits(projectId, model))
      ? { ...known, allowed: false }
      : known;
  }

  #choiceFacts(
    coordinator: ThreadWithCheckout,
    project: Project,
    roles: WorkerRoles,
    unavailable: ReadonlyArray<string> = [],
  ) {
    const facts = (candidate: NativeHarnessSlotCandidate): CoordinatorCandidateFacts => {
      const known = this.#candidateFact(coordinator, project, candidate) ?? {
        label: String(candidate.modelId),
        providerKind: String(candidate.providerInstanceId),
        providerName: String(candidate.providerInstanceId),
        notReady: "provider-off",
        allowed: false,
        toolsVerified: false,
        readsImages: false,
      };
      // A model a worker's first request already failed on is down for its restart.
      return known.notReady === undefined && unavailable.includes(candidateKey(candidate))
        ? { ...known, notReady: "provider-down" }
        : known;
    };
    const seesImages = effectiveWorkerRoleSlot(roles, "vision")?.candidates ?? [];
    // A builder that cannot read images is given `look`, which only works
    // when Sees images can take an image for this Project.
    const seesImagesAvailable =
      this.#ports.seesImagesAvailable?.(project) ??
      seesImages.some((candidate) => {
        const fact = facts(candidate);
        return fact.notReady === undefined && fact.usageLimit === undefined && fact.allowed;
      });
    return { candidate: facts, seesImagesAvailable };
  }

  #verdictLines(
    coordinator: ThreadWithCheckout,
    project: Project,
    verdicts: ReadonlyArray<WorkerCandidateVerdict>,
  ): ReadonlyArray<string> {
    return verdicts.map(
      (verdict) =>
        `- ${WORKER_ROLE_NAMES[verdict.role]}: ${describeWorkerCandidateRejection(
          verdict,
          this.#choiceFacts(coordinator, project, { host: { slots: [], jobSlots: [] } }).candidate(
            verdict.candidate,
          ),
        )}`,
    );
  }

  /**
   * A worker this coordinator started, by the roster's reference or its thread
   * id. With no scope it may still name one a person moved to another Project.
   */
  #ownWorker(coordinator: ThreadWithCheckout, reference: string): ThreadWithCheckout | undefined {
    const threadId = reference.split("@")[0] ?? reference;
    const worker = this.#ports.readThread(threadId);
    if (coordinator.coordinatorScope !== undefined)
      return isOwnWorker(worker, coordinator) ? worker : undefined;
    return worker !== undefined && String(worker.coordinatorThreadId) === String(coordinator.id)
      ? worker
      : undefined;
  }

  /** What the host reads now of a Project a coordinator works in from another one. */
  #scopeProjectFacts(projectId: ProjectId): CoordinatorScopeProjectFacts | undefined {
    const project = this.#ports.readProject(projectId);
    if (project?.type !== THREAD_ROUTE.checkout) return undefined;
    return {
      projectId: String(projectId),
      available: project.lifecycle === "active" && project.origin !== "scratch",
      openToOtherProjects: crossProjectThreadsOpen(project),
      approvedFolderIds: approvedWorkingFolderChoices(project).map((folder) => String(folder.id)),
    };
  }

  /**
   * Whether a coordinator may hear of this worker of its now. In the home
   * Project it always may. Another Project must be open to it, and every
   * Project in the assignment must admit both their models.
   */
  #workerInReach(coordinator: ThreadWithCheckout, worker: ThreadWithCheckout): boolean {
    if (String(worker.projectId) === String(coordinator.projectId)) return true;
    if (coordinatorProjectClosed(this.#scopeProjectFacts(worker.projectId)) !== undefined) {
      return false;
    }
    return this.#modelsShared(coordinator, worker);
  }

  /** Whether every Project in the assignment, and the worker's own, admits both their models. */
  #modelsShared(coordinator: ThreadWithCheckout, worker: ThreadWithCheckout): boolean {
    const own = worker.projectId === coordinator.projectId ? [] : [String(worker.projectId)];
    return (
      coordinatorModelRefusal({
        projectIds: [...new Set([...this.#ruleProjects(coordinator), ...own])],
        models: [coordinator, worker].map(modelOf),
        admits: (projectId, model) => this.#projectAdmits(projectId, model),
      }) === undefined
    );
  }

  /** The Projects whose provider rule holds for the whole assignment; none for one Project. */
  #ruleProjects(coordinator: ThreadWithCheckout): ReadonlyArray<string> {
    if (coordinator.coordinatorScope === undefined) return [];
    return coordinatorRuleProjects(
      coordinator,
      this.#openWorkers(coordinator).map((worker) => String(worker.projectId)),
    );
  }

  /**
   * Why a thread may not run on a model, when it is a coordinator that spans
   * Projects or one of its workers. A thread's history goes to its new model on
   * the next turn, so the host asks before every turn as well as on a change.
   */
  assignmentModelRefusal(
    threadId: string,
    model?: CoordinatorScopeModel,
  ): { readonly projectId: ProjectId; readonly named: string } | undefined {
    const thread = this.#ports.readThread(threadId);
    if (thread === undefined) return undefined;
    const directorId = directorOf(thread);
    const director = directorId === undefined ? undefined : this.#ports.readThread(directorId);
    const coordinator =
      thread.coordinatorScope !== undefined
        ? thread
        : director !== undefined &&
            director.coordinatorScope !== undefined &&
            this.#readsAsCoordinator(director) &&
            isDirectedBy(thread, director)
          ? director
          : undefined;
    if (coordinator === undefined) return undefined;
    // A worker still away holds what its coordinator sent from home, also once
    // the person took its Project out and it finished.
    const away = String(thread.projectId) !== String(coordinator.projectId);
    const refusal = coordinatorModelRefusal({
      projectIds: [
        ...new Set([
          ...this.#ruleProjects(coordinator),
          ...(away ? [String(coordinator.projectId), String(thread.projectId)] : []),
        ]),
      ],
      models: [model ?? modelOf(thread)],
      admits: (projectId, candidate) => this.#projectAdmits(projectId, candidate),
    });
    return refusal === undefined
      ? undefined
      : {
          projectId: refusal.projectId as ProjectId,
          named: this.#providerRuleMessage(refusal.projectId),
        };
  }

  /** Names the Project whose provider rule stops a model in an assignment that spans Projects. */
  #providerRuleMessage(projectId: string): string {
    const name = this.#ports.readProject(projectId as ProjectId)?.name ?? "a Project in its scope";
    return `The provider rule of ${name} does not allow this model. Every model of a coordinator that spans Projects must be allowed in all of them.`;
  }

  #projectAdmits(projectId: string, model: CoordinatorScopeModel): boolean {
    const project = this.#ports.readProject(projectId as ProjectId);
    // A deleted Project has no rule left and nothing of its own to protect.
    return (
      project === undefined ||
      this.#ports.isModelAllowed?.(project, {
        providerInstanceId: model.providerInstanceId as ProviderInstanceId,
        modelId: model.modelId as ProviderModelId,
      }) === true
    );
  }

  /**
   * The host-written role card: per worker role its models by handle, with
   * host facts only (names the person or the provider gave, status, context,
   * images), and a track record from this coordinator's own workers. No
   * text an agent wrote, so it never marks the coordinator.
   */
  #roleCard(
    coordinator: ThreadWithCheckout,
    project: Project,
    roles: WorkerRoles,
    /** A turn without the scope hears nothing of workers in other Projects, their number included. */
    holdsScope: boolean,
  ): ReadonlyArray<string> {
    const handles = workerModelHandles(roles);
    const facts = this.#choiceFacts(coordinator, project, roles).candidate;
    const handleOf = (model: WorkerModelRef) =>
      handles.find((entry) => candidateKey(entry.candidate) === candidateKey(model))?.handle;
    const describe = (candidate: NativeHarnessSlotCandidate, withHandle: boolean) => {
      const fact = facts(candidate);
      const handle = withHandle ? `${handleOf(candidate) ?? "?"} ` : "";
      const context =
        fact.contextTokens === undefined
          ? ""
          : ` ${String(Math.round(fact.contextTokens / 1000))}k`;
      return `${handle}${fact.label} (${fact.providerName})${context} images:${fact.readsImages ? "yes" : "no"} ${statusOf(fact)}`;
    };
    const lines = [
      "Model roles, written by Octant from its own facts (no agent wrote this). start picks by task and size; override with role or model (a handle) plus why.",
    ];
    for (const role of WORKER_ROLE_ORDER) {
      const slot = effectiveWorkerRoleSlot(roles, role);
      const name = `${WORKER_ROLE_NAMES[role]} (${WORKER_ROLE_CALL_NAMES[role]})`;
      if (slot === undefined || slot.candidates.length === 0) {
        lines.push(`${name}: no models; uses Builder's`);
        continue;
      }
      const [main, ...fallbacks] = slot.candidates;
      if (main === undefined) continue;
      lines.push(
        `${name}${slot.askBeforeUsing === true ? " [asks a person first]" : ""}: ${[
          describe(main, true),
          ...fallbacks.map((candidate) => `fallback ${describe(candidate, true)}`),
        ].join(" · ")}`,
      );
    }
    const vision = effectiveWorkerRoleSlot(roles, "vision")?.candidates ?? [];
    lines.push(
      vision.length === 0
        ? "Sees images: none"
        : `Sees images: ${vision.map((candidate) => describe(candidate, false)).join(" · ")}`,
    );
    const recent = this.#ports
      .readThreads()
      .filter(
        (thread) =>
          String(thread.coordinatorThreadId) === String(coordinator.id) &&
          (holdsScope || String(thread.projectId) === String(coordinator.projectId)),
      )
      .toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, COORDINATOR_TRACK_RECORD_WORKERS);
    const record = new Map<string, { started: number; done: number; closed: number }>();
    for (const worker of recent) {
      const handle = handleOf(worker);
      if (handle === undefined) continue;
      const entry = record.get(handle) ?? { started: 0, done: 0, closed: 0 };
      record.set(handle, {
        started: entry.started + 1,
        done: entry.done + (worker.completedAt === undefined ? 0 : 1),
        closed:
          entry.closed +
          (worker.completedAt === undefined && worker.lifecycle === "archived" ? 1 : 0),
      });
    }
    lines.push(
      record.size === 0
        ? `Track record (this coordinator, last ${String(COORDINATOR_TRACK_RECORD_WORKERS)}): none yet`
        : `Track record (this coordinator, last ${String(COORDINATOR_TRACK_RECORD_WORKERS)}): ${[
            ...record.entries(),
          ]
            .map(
              ([handle, entry]) =>
                `${handle} ${String(entry.started)} started, ${String(entry.done)} settled, ${String(entry.closed)} archived before settling`,
            )
            .join(" · ")}`,
    );
    return lines;
  }

  /**
   * What a turn that is about to start carries, and what to call once a
   * provider has it. A turn that never reaches one leaves the news of a thread
   * taken back for the next turn.
   */
  turnContext(
    threadId: string,
    turn: { readonly holdsScope?: boolean } = {},
  ): { readonly text: string; readonly delivered: () => void } | undefined {
    const carried = this.#rosterAlerts.get(threadId) ?? [];
    const text = this.contextFor(threadId, turn);
    if (text === undefined) return undefined;
    return {
      text,
      delivered: () => {
        const standing = this.#rosterAlerts.get(threadId) ?? [];
        const told = standing.filter((alert) => alert.takenBack && carried.includes(alert));
        this.#rosterAlerts.set(
          threadId,
          standing.filter((alert) => !told.includes(alert)),
        );
        this.#takenBackTold(threadId, told);
      },
    };
  }

  /**
   * The host-written roster a coordinator's turn carries, with the state
   * notices that arrived since its last turn. Facts from the host's own
   * records only: references, closed-set states and outcomes, and times.
   */
  contextFor(
    threadId: string,
    /** Whether the turn acts with the scope; one that does not hears of the home Project alone. */
    turn: { readonly holdsScope?: boolean } = {},
  ): string | undefined {
    const coordinator = this.#ports.readThread(threadId);
    if (coordinator === undefined || !this.#readsAsCoordinator(coordinator)) return undefined;
    const isProjectConv = this.#ports.isProjectConversation?.(coordinator) === true;
    // A turn without the scope hears of its own Project and of no other, not
    // even that there is something it does not hear of.
    const holdsScope = turn.holdsScope === true;
    const hears = (worker: ThreadWithCheckout) =>
      holdsScope || String(worker.projectId) === String(coordinator.projectId);
    const tells = (worker: ThreadWithCheckout) =>
      this.#workerInReach(coordinator, worker) && hears(worker);
    const roster = this.#rosterOf(coordinator).filter(hears);
    const workers = roster.filter(tells);
    const outOfReach = roster.length - workers.length;
    const listedWorkers = workers.slice(0, MAX_COORDINATOR_ROSTER_ROWS);
    const otherProjectThreads = isProjectConv ? this.#otherProjectWork(coordinator) : [];
    const evidenceTargets: ThreadWithCheckout[] = [...listedWorkers, ...otherProjectThreads];
    const evidenceById =
      evidenceTargets.length === 0 ? undefined : this.#ports.threadEvidence?.(evidenceTargets);
    const rows = listedWorkers.map((worker) => {
      const { state, outcome } = this.#workerActivity(worker);
      const evidence = formatCoordinatorEvidenceFacts(evidenceById?.get(String(worker.id)));
      const requests = (this.#ports.escalations?.openFor(String(worker.id)) ?? [])
        .filter(({ escalationId }) => !this.answerWaits(String(worker.id), escalationId))
        .map(
          ({ kind, asks }) =>
            `; ${kind} request unanswered (${asks === "person" ? "the person is asked too" : "answer it with send"})`,
        )
        .join("");
      return `- ${String(worker.id)}@${String(worker.projectId)}: ${state === "done" ? "settled" : (state ?? "unknown")}${describeWorkerOutcome(outcome)}${requests}${evidence}${describeDirection(chosenDirection(worker))} (updated ${worker.updatedAt})`;
    });
    const otherProjectRows = isProjectConv
      ? this.#formatOtherProjectWork(coordinator, otherProjectThreads, evidenceById)
      : [];
    const linkedWorkers = this.#ports.linkedWorkers?.();
    const linked = linkedWorkers?.roster(threadId) ?? [];
    const notices = [...(this.#notices.get(threadId) ?? [])];
    const owed = this.#owedWakes.owedTo(threadId);
    this.#notices.delete(threadId);
    this.#owedWakes.settle(threadId);
    // The worker may have moved while the coordinator was busy.
    const waiting = notices.flatMap(([key, notice]) => {
      const worker = this.#ports.readThread(notice.workerThreadId);
      return isDirectedBy(worker, coordinator) ? [{ key, notice, worker }] : [];
    });
    // What happened in a Project that is closed now is told once it opens again.
    const withheld = waiting.filter(({ worker }) => !tells(worker));
    if (withheld.length > 0) {
      this.#notices.set(threadId, new Map(withheld.map(({ key, notice }) => [key, notice])));
      const closed = new Set(withheld.map(({ worker }) => String(worker.id)));
      for (const wake of owed)
        if (closed.has(wake.worker)) this.#owedWakes.owe(threadId, wake.worker, wake);
    }
    const changes = waiting
      .filter((entry) => !withheld.includes(entry))
      .map(({ notice, worker }) => {
        const reference = `${notice.workerThreadId}@${String(worker.projectId)}`;
        const evidence = formatCoordinatorEvidenceFacts(evidenceById?.get(notice.workerThreadId));
        if (notice.state === "continued-on-fallback") {
          return `- ${reference} continued-on-fallback at ${notice.at}: its model stopped and Octant moved it to the next model of its role`;
        }
        if (notice.state === "escalated") {
          const reason = notice.escalationKind === undefined ? "" : ` (${notice.escalationKind})`;
          return `- ${reference} escalated${reason}${evidence} at ${notice.at}`;
        }
        return `- ${reference} became ${notice.state === "done" ? "settled" : notice.state}${describeWorkerOutcome(notice)}${evidence} at ${notice.at}`;
      });
    const staged = this.#openStagedFor(threadId).filter(
      (item) => holdsScope || !this.#stagedElsewhere(item),
    );
    const stagedRows =
      staged.length === 0
        ? []
        : [
            "Queued staged starts (waiting on after dependencies):",
            ...staged.map(
              (item) =>
                `- ${item.stagedStartId}: waiting on ${this.#references(item.after, item.projectId).join(", ")}${item.baseFromDependency === true ? " (baseFromDependency)" : ""}`,
            ),
          ];
    const alerts = this.#rosterAlerts.get(threadId) ?? [];
    const heard = alerts.filter(({ elsewhere }) => holdsScope || !elsewhere);
    // The news of a thread taken back stands until a provider has it.
    const kept = alerts.filter((alert) => alert.takenBack !== undefined || !heard.includes(alert));
    if (kept.length === 0) this.#rosterAlerts.delete(threadId);
    else this.#rosterAlerts.set(threadId, kept);
    const rosterAlerts = heard.map(({ line }) => line);
    const unmetDoneWhen =
      coordinator.coordinator === true && coordinator.coordinatorDoneWhen !== undefined
        ? this.#doneWhenUnmet
            .get(threadId)
            ?.filter(({ item }) => holdsScope || this.#doneWhenItemAtHome(coordinator, item))
            .map(({ line }) => line)
        : undefined;
    const strict = this.#ports.isStrict?.(threadId) !== false;
    return [
      "Coordinator roster, written by Octant from its own records (no agent wrote this).",
      strict
        ? "This turn is read-only under Strict: start workers with octant_threads start and message them with send."
        : "You coordinate workers in this Project: start them with octant_threads start and message them with send.",
      ...(holdsScope ? this.#destinationLines(coordinator) : []),
      ...(isProjectConv
        ? [
            "This is the lasting Project conversation. Answer questions inline. Start one worker for each distinct executable task. For revisions, read your existing workers and send the change to its worker. Give each confirmed worker’s title and reference. If approval is pending, say so.",
            "For outcomes, blockers or decisions, combine related results in a concise report and cite each worker reference or evidenced pull request. Identify outstanding decisions and the coordinator responsible. Keep the Project open.",
          ]
        : []),
      ...(this.#isPlanner(coordinator)
        ? ["You are this Project's planner: every start becomes a proposal a person approves."]
        : []),
      ...(coordinator.executionPolicy !== "plan" &&
      workerChangeWouldWake({
        messageWake: coordinator.messageWake === true,
        wakeHop: this.#waking.get(threadId),
        wakeTurnsInLastHour: this.#ports.counts.wakesSince(threadId, this.#ports.now() - HOUR_MS),
        bounds: this.#boundsFor(coordinator),
        defaults: this.#ports.messageWakeDefaults?.(),
      })
        ? [END_TURN_GUIDANCE]
        : []),
      ...(linked.length > 0 || linkedWorkers?.hasComputers() === true
        ? [LINKED_WORKER_GUIDANCE]
        : []),
      workers.length === 0
        ? linked.length === 0
          ? outOfReach === 0
            ? "You have no workers yet."
            : "You have no workers you can reach."
          : "You have no local workers."
        : `Your workers (reference: state)${workers.length > rows.length ? `, newest ${String(rows.length)} of ${String(workers.length)}` : ""}:`,
      ...rows,
      ...(outOfReach === 0
        ? []
        : [
            `${String(outOfReach)} of your workers ${outOfReach === 1 ? "is" : "are"} in a Project that is closed to you now. Octant shows nothing of ${outOfReach === 1 ? "it" : "them"} until it opens again.`,
          ]),
      ...linked,
      ...stagedRows,
      ...otherProjectRows,
      ...(changes.length === 0 && rosterAlerts.length === 0
        ? []
        : ["Changes since your last turn:", ...changes, ...rosterAlerts]),
      ...(unmetDoneWhen === undefined || unmetDoneWhen.length === 0
        ? []
        : [
            "Done-when items still unmet (checked by Octant):",
            ...unmetDoneWhen.map((item) => `- ${item}`),
          ]),
      ...this.#playbookLinesFor(coordinator),
      ...this.#roleCardFor(coordinator, holdsScope),
    ].join("\n");
  }

  #alertRoster(coordinatorId: string, alert: RosterAlert): void {
    this.#rosterAlerts.set(coordinatorId, [
      ...(this.#rosterAlerts.get(coordinatorId) ?? []),
      alert,
    ]);
  }

  #takenBackTold(coordinatorId: string, alerts: ReadonlyArray<RosterAlert>): void {
    const workers = alerts.flatMap(({ takenBack }) => (takenBack === undefined ? [] : [takenBack]));
    if (workers.length === 0) return;
    try {
      this.#ports.wakes?.takenBackTold?.(coordinatorId, workers);
    } catch (error) {
      // A restart then tells it once more, which costs the coordinator nothing.
      this.#ports.onError?.("Could not record what a coordinator was told.", error);
    }
  }

  /** Whether a queued start makes a worker in another Project, or waits for one there. */
  #stagedElsewhere(item: QueuedCoordinatorStart): boolean {
    const home = String(this.#ports.readThread(item.coordinatorThreadId)?.projectId);
    return [
      item.projectId,
      ...item.after.map((id) => String(this.#ports.readThread(id)?.projectId ?? item.projectId)),
    ].some((projectId) => projectId !== home);
  }

  /**
   * As `#stagedElsewhere`, for a line that also says why the start failed. A
   * rule of any Project in the scope can stop a start at home, and the reason
   * names that Project.
   */
  #stagedReasonElsewhere(item: QueuedCoordinatorStart): boolean {
    return (
      this.#ports.readThread(item.coordinatorThreadId)?.coordinatorScope !== undefined ||
      this.#stagedElsewhere(item)
    );
  }

  /**
   * Whether a Done when item is known to be about the coordinator's own
   * Project. A pull request says so only through the worker that opened it.
   */
  #doneWhenItemAtHome(coordinator: ThreadWithCheckout, item: CoordinatorDoneWhenItem): boolean {
    if (coordinator.coordinatorScope === undefined) return true;
    const about =
      item.kind === "thread-done"
        ? this.#ports.readThread(String(item.threadId))
        : this.#matchingWorkerPullRequest(coordinator, item)?.worker;
    return about !== undefined && String(about.projectId) === String(coordinator.projectId);
  }

  /** Where a coordinator that may work outside its main checkout can send work now. */
  #destinationLines(coordinator: ThreadWithCheckout): ReadonlyArray<string> {
    if (coordinator.coordinatorScope === undefined) return [];
    const folders = coordinator.coordinatorScope.folders ?? [];
    if (!coordinatorSpansProjects(coordinator) && folders.length === 0) return [];
    return [
      "Where the person lets you start workers (start takes projectId for another Project and workingFolderId for a folder):",
      ...coordinatorScopeProjects(coordinator).flatMap((id) => {
        const projectId = id as ProjectId;
        const project = this.#ports.readProject(projectId);
        const home = id === String(coordinator.projectId);
        const open = this.#decideDestination(coordinator, { projectId }, []);
        if (project?.type !== THREAD_ROUTE.checkout || open.status !== "ok") {
          return [`- ${id}: closed to you now`];
        }
        const approved = approvedWorkingFolderChoices(project);
        return [
          `- ${id}: ${project.name}${home ? " (this Project)" : ""}`,
          ...folders.flatMap((chosen) => {
            const folder = approved.find((entry) => String(entry.id) === String(chosen.folderId));
            return folder === undefined || String(chosen.projectId) !== id
              ? []
              : [`  - folder ${String(folder.id)}: ${folder.label}`];
          }),
        ];
      }),
    ];
  }

  /**
   * Each live playbook run as host facts only: its id, and each step's
   * number, kind, state and helper run. Never a title, instruction or result,
   * which agents wrote.
   */
  #playbookLinesFor(coordinator: ThreadWithCheckout): ReadonlyArray<string> {
    const port = this.#ports.playbooks;
    if (port === undefined) return [];
    const runs = port.liveRunsOf(String(coordinator.id));
    const count = port.playbookCount(String(coordinator.projectId));
    if (runs.length === 0 && count === 0) return [];
    return [
      ...(runs.length === 0
        ? []
        : [
            "Live playbook runs (octant_playbooks; run id, then each step):",
            ...runs.map(
              (run) =>
                `- ${String(run.playbookRunId)}: ${run.stepStates
                  .map((state) => {
                    const kind = run.steps[state.step - 1]?.kind ?? "work";
                    const helper =
                      state.helperRunId === undefined ? "" : ` helper ${state.helperRunId}`;
                    return `${String(state.step)} ${kind} ${state.status}${helper}`;
                  })
                  .join("; ")}`,
            ),
          ]),
      `This Project has ${String(count)} saved playbook${count === 1 ? "" : "s"}.`,
    ];
  }

  #roleCardFor(coordinator: ThreadWithCheckout, holdsScope: boolean): ReadonlyArray<string> {
    const roles = this.#rolesFor(coordinator);
    const project = this.#ports.readProject(coordinator.projectId);
    if (roles === undefined || project === undefined || !workerRolesConfigured(roles)) return [];
    return this.#roleCard(coordinator, project, roles, holdsScope);
  }

  /** Feed committed journal appends: an admitted agent message may wake its recipient. */
  onCommittedEvents(events: ReadonlyArray<EventEnvelope>): void {
    for (const event of events) {
      if (event.eventName === "thread.updated@1" && event.aggregateType === "thread.checkout") {
        this.#onThreadUpdated(event.payload);
        continue;
      }
      if (
        event.eventName === CODE_OPERATION_EVENT_RECORDED ||
        event.eventName === THREAD_MESSAGE_STEERED
      ) {
        const message = workerMessageOf(event);
        if (message !== undefined) this.#onWorkerMessage(message);
        continue;
      }
      if (event.eventName === SIBLING_THREAD_EVENT_NAMES.observed) {
        this.#onThreadObserved(event.payload);
        continue;
      }
      if (event.eventName === THREAD_MESSAGE_QUEUE_CHANGED) {
        this.#onWorkerQueueChanged(event.payload);
        continue;
      }
      if (event.eventName !== AGENT_MESSAGE_EVENT_NAMES.sent) continue;
      let sent: ReturnType<typeof decodeAgentMessageSent>;
      try {
        sent = decodeAgentMessageSent(event.payload);
      } catch (error) {
        this.#ports.onError?.("An agent message event did not decode.", error);
        continue;
      }
      if (sent.senderRunId !== undefined || sent.recipientRunId !== undefined) continue;
      const sender = String(sent.senderThreadId);
      const recipient = String(sent.recipientThreadId);
      this.#onWorkerMessage({
        workerThreadId: String(sent.recipientThreadId),
        messageId: String(sent.messageId),
        sender: { kind: "coordinator", threadId: sender },
      });
      const from = this.#ports.readThread(sender);
      const sets =
        from !== undefined && String(chosenDirection(from)?.coordinatorThreadId) === recipient
          ? this.#setsOff(from)
          : undefined;
      // The person's choice about waking covers a request and a message alike,
      // and a turn someone else began before the direction wakes nobody.
      if (sets?.wake === false) continue;
      void this.#maybeWake(recipient, sender, this.#hopFrom(sender), {
        kind: "message",
        scopeOrigin: sets?.origin === false ? undefined : sent.coordinatorScopeOrigin,
      }).catch((error: unknown) => this.#ports.onError?.("A wake turn failed to start.", error));
    }
  }

  #onThreadUpdated(payload: unknown): void {
    if (typeof payload !== "object" || payload === null || !("thread" in payload)) return;
    let thread: ThreadWithCheckout;
    try {
      thread = decodeThreadWithCheckout(payload.thread);
    } catch {
      return;
    }
    const threadId = String(thread.id);
    this.#followDirection(thread);
    // Making it a coordinator again before the next sweep brings no wake back.
    if (!this.#readsAsCoordinator(thread)) this.#owedWakes.settle(threadId);
    for (const escalation of this.#ports.escalations?.open() ?? []) {
      if (escalation.workerThreadId !== threadId && escalation.coordinatorThreadId !== threadId)
        continue;
      const closed = this.#escalationClosedBy(escalation);
      if (closed !== undefined) this.#settleEscalation(escalation, closed);
    }
    const nextKey =
      thread.coordinator === true &&
      thread.lifecycle === "active" &&
      thread.coordinatorDoneWhen !== undefined
        ? coordinatorDoneWhenKey(thread.coordinatorDoneWhen)
        : undefined;
    const tracked = this.#doneWhenTrackers.get(threadId);
    const persisted = this.#persistedSatisfied.get(threadId);
    if (nextKey === undefined || (tracked !== undefined && tracked.conditionKey !== nextKey)) {
      this.#doneWhenTrackers.delete(threadId);
      this.#doneWhenUnmet.delete(threadId);
    }
    if (persisted !== undefined && (nextKey === undefined || persisted !== nextKey)) {
      this.#resetPersistedDoneWhen(threadId);
    }
  }

  /**
   * Notes who directs a thread from now on. What it did before a direction
   * began is no news to the coordinator, so its state now is where the sweep
   * starts from. Once it is handed back, the coordinator is owed nothing about
   * it, is told so in its next turn, and an open request asks the person.
   */
  #followDirection(thread: ThreadWithCheckout): void {
    const threadId = String(thread.id);
    const known = this.#directions.get(threadId);
    const direction = chosenDirection(thread);
    if (known?.directionId === direction?.directionId) return;
    if (known !== undefined) {
      const { coordinatorThreadId } = known;
      this.#directions.delete(threadId);
      const notices = this.#notices.get(coordinatorThreadId);
      for (const [key, notice] of notices ?? [])
        if (notice.workerThreadId === threadId) notices?.delete(key);
      this.#owedWakes.forget(coordinatorThreadId, threadId);
      for (const { asks, escalationId } of this.#ports.escalations?.openFor(threadId) ?? [])
        if (asks === "coordinator")
          this.#ports.escalations?.passOn(threadId, {
            escalationId,
            reason: "coordinator-unavailable",
          });
      const coordinator = this.#ports.readThread(coordinatorThreadId);
      if (coordinator !== undefined && this.#readsAsCoordinator(coordinator)) {
        const taken = { workerThreadId: threadId, projectId: String(thread.projectId) };
        this.#alertRoster(coordinatorThreadId, takenBackAlert(taken));
        try {
          this.#ports.wakes?.takenBack?.(coordinatorThreadId, taken);
        } catch (error) {
          this.#ports.onError?.("Could not record that a thread was taken back.", error);
        }
      }
    }
    if (direction === undefined) return;
    // It directs the thread again, so what it was not told yet is no longer true.
    const directing = String(direction.coordinatorThreadId);
    const alerts = this.#rosterAlerts.get(directing) ?? [];
    const untrue = alerts.filter(({ takenBack }) => takenBack === threadId);
    if (untrue.length > 0) {
      this.#rosterAlerts.set(
        directing,
        alerts.filter((alert) => !untrue.includes(alert)),
      );
      this.#takenBackTold(directing, untrue);
    }
    this.#directions.set(threadId, {
      directionId: String(direction.directionId),
      coordinatorThreadId: String(direction.coordinatorThreadId),
    });
    const { state, turnId } = this.#workerActivity(thread);
    if (state !== undefined) this.#lastState.set(threadId, state);
    this.#lastTurn.set(threadId, turnId);
  }

  #markPersistedDoneWhenSatisfied(threadId: string, conditionKey: string): void {
    if (this.#persistedSatisfied.get(threadId) === conditionKey) return;
    this.#persistedSatisfied.set(threadId, conditionKey);
    try {
      this.#ports.wakes?.markDoneWhenSatisfied?.(threadId, conditionKey);
    } catch (error) {
      this.#ports.onError?.("Could not record a satisfied done-when condition.", error);
    }
  }

  #resetPersistedDoneWhen(threadId: string): void {
    if (!this.#persistedSatisfied.has(threadId)) return;
    this.#persistedSatisfied.delete(threadId);
    try {
      this.#ports.wakes?.resetDoneWhen?.(threadId);
    } catch (error) {
      this.#ports.onError?.("Could not clear a satisfied done-when condition.", error);
    }
  }

  /**
   * Looks at every coordinator's open workers, queues a notice for a worker
   * that finished, started waiting for a person, or became Done, and wakes an
   * idle coordinator for it under the wake bounds. A coordinator that was
   * working when the change came is woken by the first sweep that finds it idle.
   */
  async sweep(): Promise<void> {
    if (this.#sweeping) return;
    this.#sweeping = true;
    try {
      await this.#runSweep();
    } finally {
      this.#sweeping = false;
    }
  }

  async #runSweep(): Promise<void> {
    await this.#watchFirstTurns();
    this.#owedWakes.keepOnly((id) => {
      const thread = this.#ports.readThread(id);
      return (
        thread !== undefined && thread.completedAt === undefined && this.#readsAsCoordinator(thread)
      );
    });
    const threads = this.#ports.readThreads();
    for (const coordinator of threads) {
      // Workers never coordinate. Avoid a planner lookup for every past start.
      if (coordinator.coordinatorThreadId !== undefined || !this.#readsAsCoordinator(coordinator))
        continue;
      const coordinatorId = String(coordinator.id);
      const changes: PendingNotice[] = [];
      for (const worker of threads) {
        if (!isDirectedBy(worker, coordinator)) continue;
        this.#followDirection(worker);
        // Its state is not read while its Project is closed, so what changed
        // meanwhile is news in the first sweep after it opens.
        if (!this.#workerInReach(coordinator, worker)) continue;
        const key = String(worker.id);
        const { state: next, turnId, outcome } = this.#workerActivity(worker);
        if (next === undefined) continue;
        const known = this.#owedWakes.knows(key, { state: next, turnId });
        const previous = this.#lastState.get(key);
        this.#lastState.set(key, next);
        // A turn can start and finish between two sweeps, so both see the
        // same settled state; a new latest turn that is no longer working is
        // a finished turn all the same.
        const previousTurn = this.#lastTurn.get(key);
        this.#lastTurn.set(key, turnId);
        const finishedUnseen =
          previous !== undefined &&
          next !== "working" &&
          turnId !== undefined &&
          turnId !== previousTurn;
        if (!coordinatorNoticeFor(previous, next) && !finishedUnseen) continue;
        const pending = this.#notices.get(coordinatorId) ?? new Map<string, PendingNotice>();
        const notice: PendingNotice = {
          workerThreadId: key,
          state: next,
          at: new Date(this.#ports.now()).toISOString(),
          ...outcome,
        };
        pending.set(key, notice);
        this.#notices.set(coordinatorId, pending);
        const sets = this.#setsOff(worker, turnId);
        if (!known && sets.wake)
          this.#owedWakes.owe(coordinatorId, key, {
            worker: key,
            hop: this.#hopFrom(key),
            notice,
            scopeOrigin: sets.origin ? this.#originOfChange(worker, turnId) : undefined,
          });
        changes.push(notice);
      }
      const linked = this.#idle(coordinator)
        ? await this.#ports.linkedWorkers?.()?.refresh(coordinatorId)
        : undefined;
      for (const change of linked ?? []) {
        const worker = change.threadId;
        if (change.state === "working") this.#owedWakes.forget(coordinatorId, worker);
        else
          this.#owedWakes.owe(coordinatorId, worker, {
            worker,
            hop: this.#hopFrom(coordinatorId),
            linked: change,
          });
      }
      const { state, latestTurn } = this.#ports.threadActivity(coordinatorId);
      this.#owedWakes.follow(coordinatorId, state, latestTurn);
      const owed = this.#owedWakes.owedTo(coordinatorId);
      if (changes.length === 0 && owed.length === 0) continue;
      const current = this.#ports.readThread(coordinatorId);
      if (!current || !this.#readsAsCoordinator(current)) continue;
      for (const change of changes) {
        const { workerThreadId } = change;
        if (
          (change.state === "idle" || change.state === "done") &&
          !this.#autoReviewedWorkers.has(workerThreadId) &&
          isOwnWorker(this.#ports.readThread(workerThreadId), current)
        ) {
          this.#pendingAutoReviewWorkers.add(workerThreadId);
        }
      }
      // The one with the fewest rounds behind it is asked about, so a change
      // that is past them holds no other back.
      let wake: OwedWorkerWake | undefined;
      for (const candidate of owed) {
        if (!this.#stillNews(candidate, current) || !this.#wakeWouldTell(candidate, current))
          this.#owedWakes.forget(coordinatorId, candidate.worker);
        else if (candidate.notice !== undefined && !this.#noticeInReach(candidate.worker, current))
          continue;
        else if (wake === undefined || candidate.hop < wake.hop) wake = candidate;
      }
      if (wake !== undefined) await this.#wakeForWorker(coordinatorId, wake);
    }
    await this.#reviewEscalations();
    await this.#processPendingAutoReviews();
    await this.#processStagedStarts();
    await this.#wakeForPlaybookChanges();
    await this.#checkDoneWhenConditions(threads);
  }

  /**
   * Wakes an idle coordinator once for a playbook run change it did not make
   * (and once after a restart for each live run), through the same wake as a
   * worker notice, under its hourly bound and switch but not its rounds. A busy coordinator keeps the change until it is
   * idle; a thread that no longer coordinates drops it.
   */
  async #wakeForPlaybookChanges(): Promise<void> {
    const port = this.#ports.playbooks;
    if (port === undefined) return;
    for (const threadId of port.changedThreads()) {
      const thread = this.#ports.readThread(threadId);
      if (thread === undefined || !this.#readsAsCoordinator(thread)) {
        port.settleChanged(threadId);
        continue;
      }
      if (!this.#idle(thread)) continue;
      // Settled when a wake is decided, before its turn starts: a change a bound
      // holds back stays queued and wakes the coordinator when the bound allows
      // it again, and a change that arrives while the turn starts stays queued
      // for the next wake. A run's change starts its turn at hop zero, as a
      // person's turn does: counted from the coordinator's last wake, a late
      // step's turn would start past the rounds, and the worker it asks could
      // never wake it back.
      const scopeOrigin = port.changeOrigin?.(threadId);
      await this.#maybeWake(
        threadId,
        threadId,
        0,
        { kind: "notice", playbook: true, scopeOrigin },
        () => port.settleChanged(threadId),
      ).catch((error: unknown) => this.#ports.onError?.("A wake turn failed to start.", error));
    }
  }

  async #evaluateDoneWhen(
    coordinator: ThreadWithCheckout,
    condition: CoordinatorDoneWhen,
  ): Promise<DoneWhenEvaluation> {
    const prRequests = new Map<
      string,
      {
        readonly repositoryOwner: string;
        readonly repositoryName: string;
        readonly number: number;
        requiredChecks: boolean;
      }
    >();
    for (const item of condition.items) {
      if (item.kind === "thread-done") continue;
      const key = coordinatorDoneWhenPullRequestKey(
        item.repositoryOwner,
        item.repositoryName,
        item.number,
      );
      const existing = prRequests.get(key);
      if (existing === undefined) {
        prRequests.set(key, {
          repositoryOwner: item.repositoryOwner,
          repositoryName: item.repositoryName,
          number: item.number,
          requiredChecks: item.kind === "pull-request-checks-green",
        });
      } else if (item.kind === "pull-request-checks-green") {
        existing.requiredChecks = true;
      }
    }
    const pullRequests = new Map<string, CoordinatorDoneWhenPullRequestFact>();
    for (const [key, target] of prRequests) {
      const before = this.#matchingWorkerPullRequest(coordinator, target);
      if (before?.blocked !== undefined) continue;
      const workerPrBefore = before?.pullRequest;
      const fact: CoordinatorDoneWhenPullRequestFact =
        this.#ports.observePullRequest === undefined
          ? { status: "unavailable" }
          : await this.#ports
              .observePullRequest(
                {
                  projectId: before?.worker.projectId ?? coordinator.projectId,
                  repositoryOwner: target.repositoryOwner,
                  repositoryName: target.repositoryName,
                  number: target.number,
                },
                { requiredChecks: target.requiredChecks },
              )
              .catch(() => ({ status: "unavailable" as const }));
      // Re-read the worker's live PR revision and check state AFTER awaiting the
      // forge response and BEFORE recording observations or Done when satisfaction.
      const matchingWorkerPr = this.#matchingWorkerPullRequest(coordinator, target)?.pullRequest;
      const observedAt = this.#ports.now();
      if (fact.status === "observed") {
        // The forge answer stands. The saved pull request row counts every
        // check, required or not, and can be older than the forge answer, so
        // it never replaces a verdict. It is read before and after the forge
        // call for one purpose: a row that moved in between means the answer
        // may already be out of date.
        let effectiveFact = fact;
        if (workerPrBefore !== undefined && matchingWorkerPr !== undefined) {
          const headAfter = matchingWorkerPr.headSha?.toLowerCase();
          const headMoved =
            workerPrBefore.headSha !== undefined &&
            headAfter !== undefined &&
            workerPrBefore.headSha.toLowerCase() !== headAfter &&
            fact.headSha?.toLowerCase() !== headAfter;
          const stateAfter: "open" | "merged" | "closed" =
            matchingWorkerPr.state === "draft" ? "open" : matchingWorkerPr.state;
          const stateMoved =
            workerPrBefore.state !== matchingWorkerPr.state && stateAfter !== fact.state;
          const checksMovedOffPassing =
            workerPrBefore.checks !== matchingWorkerPr.checks &&
            matchingWorkerPr.checks !== "passing" &&
            fact.requiredChecks === "green";
          if (headMoved || stateMoved || checksMovedOffPassing) {
            effectiveFact = {
              ...fact,
              ...(stateMoved ? { state: stateAfter } : {}),
              // Checks read for the old head are stale for the new one. The
              // policy sees the two revisions differ and leaves it unmet.
              ...(headMoved && matchingWorkerPr.headSha !== undefined
                ? { headSha: matchingWorkerPr.headSha }
                : {}),
              // Some check left passing during the read. Whether it is a
              // required one is unknown, so green is not accepted this time
              // and the next check reads the forge again.
              ...(checksMovedOffPassing ? { requiredChecks: "unavailable" as const } : {}),
            };
          }
        }
        pullRequests.set(key, effectiveFact);
        this.#lastObservedPullRequests.set(`${String(coordinator.id)}:${key}`, {
          status: "observed",
          fact: effectiveFact,
          observedAt,
          ...(matchingWorkerPr?.headSha === undefined
            ? {}
            : { workerHeadSha: matchingWorkerPr.headSha }),
          ...(matchingWorkerPr?.checks === undefined
            ? {}
            : { workerChecks: matchingWorkerPr.checks }),
          ...(matchingWorkerPr?.state === undefined ? {} : { workerState: matchingWorkerPr.state }),
        });
      } else {
        pullRequests.set(key, fact);
        this.#lastObservedPullRequests.set(`${String(coordinator.id)}:${key}`, {
          status: "unavailable",
          observedAt,
          ...(matchingWorkerPr?.headSha === undefined
            ? {}
            : { workerHeadSha: matchingWorkerPr.headSha }),
          ...(matchingWorkerPr?.checks === undefined
            ? {}
            : { workerChecks: matchingWorkerPr.checks }),
          ...(matchingWorkerPr?.state === undefined ? {} : { workerState: matchingWorkerPr.state }),
        });
      }
    }
    // The scope and the Projects can change while the forge answers, so where
    // each item stands is read last, for all of them at once.
    const current = this.#ports.readThread(String(coordinator.id)) ?? coordinator;
    for (const [key, target] of prRequests) {
      const blocked = this.#matchingWorkerPullRequest(current, target)?.blocked;
      if (blocked !== undefined) pullRequests.set(key, { status: "unavailable", place: blocked });
    }
    const threadFacts = new Map<string, CoordinatorDoneWhenThreadFact>();
    for (const item of condition.items) {
      if (item.kind !== "thread-done") continue;
      const id = String(item.threadId);
      const target = this.#ports.readThread(id);
      const place = target === undefined ? "missing" : this.#doneWhenPlace(current, target);
      if (target === undefined || place !== undefined) {
        threadFacts.set(id, place ?? "missing");
      } else if (target.lifecycle === "archived") {
        threadFacts.set(id, "archived");
      } else if (this.#readsAsCoordinator(target)) {
        // Coordinators and designated planners have no Done state.
        threadFacts.set(id, "not-done");
      } else {
        const done = target.completedAt !== undefined || target.markedDoneAt !== undefined;
        threadFacts.set(id, done ? "done" : "not-done");
      }
    }
    const facts = { pullRequests, threads: threadFacts };
    return {
      ...evaluateCoordinatorDoneWhen(condition, facts),
      items: condition.items.flatMap((item) => {
        const one = evaluateCoordinatorDoneWhen({ ...condition, items: [item] }, facts);
        return one.status === "met" ? [] : one.unmet.map((line) => ({ item, line }));
      }),
    };
  }

  /**
   * Evaluates each active coordinator's host-checked "done when" condition on
   * its backoff schedule. Wakes the coordinator with only the unmet items
   * under its existing wake bounds, stops checking once every item holds (or
   * when stopped/archived/cleared), and never starts workers itself.
   */
  async #checkDoneWhenConditions(threads: ReadonlyArray<ThreadWithCheckout>): Promise<void> {
    const activeIds = new Set<string>();
    for (const thread of threads) {
      if (
        thread.coordinator === true &&
        thread.lifecycle === "active" &&
        thread.coordinatorDoneWhen !== undefined
      ) {
        activeIds.add(String(thread.id));
      }
    }
    for (const trackedId of [...this.#doneWhenTrackers.keys()]) {
      if (!activeIds.has(trackedId)) {
        this.#doneWhenTrackers.delete(trackedId);
        this.#doneWhenUnmet.delete(trackedId);
        this.#resetPersistedDoneWhen(trackedId);
      }
    }
    for (const coordinator of threads) {
      if (
        coordinator.coordinator !== true ||
        coordinator.lifecycle !== "active" ||
        coordinator.coordinatorDoneWhen === undefined
      ) {
        continue;
      }
      const coordinatorId = String(coordinator.id);
      const condition = coordinator.coordinatorDoneWhen;
      const conditionKey = coordinatorDoneWhenKey(condition);
      let tracker = this.#doneWhenTrackers.get(coordinatorId);
      if (tracker === undefined || tracker.conditionKey !== conditionKey) {
        if (tracker !== undefined && tracker.conditionKey !== conditionKey) {
          this.#resetPersistedDoneWhen(coordinatorId);
        }
        tracker = {
          conditionKey,
          schedule: { status: "pending", attempts: 0, nextCheckAt: 0, lastUnmetKey: "" },
        };
        this.#doneWhenTrackers.set(coordinatorId, tracker);
        this.#doneWhenUnmet.delete(coordinatorId);
      }
      if (tracker.schedule.status === "satisfied") continue;
      if (this.#ports.now() < tracker.schedule.nextCheckAt) continue;
      if (this.#checkingDoneWhen.has(coordinatorId)) continue;
      this.#checkingDoneWhen.add(coordinatorId);
      try {
        const evaluation = await this.#evaluateDoneWhen(coordinator, condition);
        // Re-read after async observation: a person who cleared the condition,
        // stopped coordinating, or archived the thread meanwhile wins.
        const fresh = this.#ports.readThread(coordinatorId);
        if (
          fresh === undefined ||
          fresh.coordinator !== true ||
          fresh.lifecycle !== "active" ||
          fresh.coordinatorDoneWhen === undefined ||
          coordinatorDoneWhenKey(fresh.coordinatorDoneWhen) !== conditionKey
        ) {
          this.#doneWhenTrackers.delete(coordinatorId);
          this.#doneWhenUnmet.delete(coordinatorId);
          this.#resetPersistedDoneWhen(coordinatorId);
          continue;
        }
        const nextSchedule = nextCoordinatorDoneWhenCheck({
          now: this.#ports.now(),
          ...(tracker.schedule.attempts > 0 ? { previous: tracker.schedule } : {}),
          evaluation,
          ...(this.#ports.doneWhenSchedule === undefined
            ? {}
            : {
                initialDelayMs: this.#ports.doneWhenSchedule.initialDelayMs,
                maxDelayMs: this.#ports.doneWhenSchedule.maxDelayMs,
              }),
        });
        this.#doneWhenTrackers.set(coordinatorId, { conditionKey, schedule: nextSchedule });
        if (evaluation.status === "met") {
          this.#doneWhenUnmet.delete(coordinatorId);
          this.#markPersistedDoneWhenSatisfied(coordinatorId, conditionKey);
          continue;
        }
        this.#doneWhenUnmet.set(coordinatorId, evaluation.items);
        await this.#maybeWake(coordinatorId, coordinatorId, this.#hopFrom(coordinatorId), {
          kind: "done-when",
          unmet: evaluation.unmet,
          // The person who set the condition asked for this wake.
          scopeOrigin: this.#recordedOrigin(coordinatorId, "done-when", conditionKey),
        }).catch((error: unknown) => this.#ports.onError?.("A wake turn failed to start.", error));
      } finally {
        this.#checkingDoneWhen.delete(coordinatorId);
      }
    }
  }

  /** Sweeps on a timer until {@link stop}; the timer never keeps the process alive. */
  startSweeping(intervalMs = 3_000): void {
    if (this.#sweepTimer !== undefined) return;
    try {
      // Before anyone can change a coordinator, so what is on record still
      // says why its unfinished approvals wait.
      this.#recoverCutOffApprovals();
    } catch (error) {
      this.#ports.onError?.("The cut-off approvals could not be read.", error);
    }
    try {
      // A thread handed back before the first sweep is news all the same.
      for (const thread of this.#ports.readThreads()) this.#followDirection(thread);
    } catch (error) {
      this.#ports.onError?.("The directed threads could not be read.", error);
    }
    this.#sweepTimer = setInterval(() => {
      void this.sweep().catch((error: unknown) =>
        this.#ports.onError?.("The coordinator sweep failed.", error),
      );
    }, intervalMs);
    this.#sweepTimer.unref?.();
  }

  stop(): void {
    if (this.#sweepTimer !== undefined) clearInterval(this.#sweepTimer);
    this.#sweepTimer = undefined;
  }

  async #createWorker(
    callerWindowId: WindowId,
    caller: ThreadWithCheckout,
    project: Project,
    call: CoordinatorStartInput,
    level: ProviderExecutionPolicy,
    resolved: ResolvedWorkerModel,
    request: WorkerChoiceRequest | undefined,
    dispatchMode: "automatic" | "proposal",
    assignmentId?: string,
    /** The review flow the start named, by the name Settings holds for it. */
    flow?: string,
    /** Settled dependency worker's delivery branch when `baseFromDependency` is set. */
    sourceBranchOverride?: string,
    /** Host-recorded sibling worker prerequisites this worker started after. */
    dependencyIds?: ReadonlyArray<string>,
    /** The scope entry the start was let through on, in another Project or a folder. */
    entryId?: string,
    /** The queued start this is, which the sweep keeps; an immediate start has none. */
    queued?: WorkBeingMade,
    scopeOrigin?: CoordinatorScopeOrigin,
  ): Promise<ToolAnswer> {
    const hop = this.#hopFrom(String(caller.id));
    const destinationId = call.projectId ?? caller.projectId;
    const away = String(destinationId) !== String(caller.projectId);
    // The scope the person recorded lets work into the other Project, whatever
    // the window the coordinator's turn came from shows.
    const windowId = away ? (this.#ports.hostDispatchWindowId ?? callerWindowId) : callerWindowId;
    let workerId: ThreadId;
    let recordedSourceBranch = caller.deliveryTarget.proposedBaseBranch;
    const threadId = queued?.threadId ?? assignmentId ?? this.#ports.uuid();
    const work: WorkBeingMade = queued ?? {
      coordinatorId: String(caller.id),
      projectId: destinationId,
      folderId: call.workingFolderId,
      title: call.title,
      subjectId: threadId,
      threadId,
      approved: false,
      guarded: caller.coordinatorScope !== undefined,
      overtaken: undefined,
    };
    this.#beingMade.add(work);
    try {
      const prepared = await this.#ports.executeCode(
        windowId,
        decodeCheckoutThreadCommand({
          kind: "prepare-code-project-checkout",
          projectId: destinationId,
        }),
        {},
      );
      if (prepared.kind !== "checkout-prepared") {
        return refusedAnswer("unavailable", "The Project's checkout could not be prepared.");
      }
      // A worker starts from the base branch on a branch of its own, like any
      // new worktree task; the coordinator's own open outcome proposal stays
      // with the coordinator. In another Project the base is that Project's own.
      const confirmedAt = decodeUtcTimestamp(new Date(this.#ports.now()).toISOString());
      const { proposedOutcome: _proposal, ...deliveryTarget } = away
        ? projectDeliveryTarget(project, prepared.checkout.head, confirmedAt)
        : caller.deliveryTarget;
      // A detached Project checkout records HEAD as its intent and pins the
      // actual commit as its base. A branch whose name resembles an OID keeps
      // its own branch intent and is still resolved through refs/heads.
      const detachedBase =
        this.#ports.isProjectConversation?.(caller) === true &&
        deliveryTarget.branchIntent === "HEAD" &&
        /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(deliveryTarget.proposedBaseBranch);
      const marked = this.#ports.isMarked(String(caller.id));
      const sourceBranch = sourceBranchOverride ?? deliveryTarget.proposedBaseBranch;
      recordedSourceBranch = sourceBranch;
      const branchIntent = await this.#workerBranch({
        windowId,
        projectId: destinationId,
        prefix: away
          ? this.#branchPrefixOf(destinationId)
          : this.#ports.readSettings()?.worktrees?.branchPrefix,
        threadId,
        sourceBranch,
      });
      const command = decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.createManaged,
        threadId,
        projectId: destinationId,
        ...(call.workingFolderId === undefined ? {} : { workingFolderId: call.workingFolderId }),
        bindingRevisionId: prepared.bindingRevisionId,
        title: call.title,
        providerInstanceId: resolved.providerInstanceId,
        modelId: resolved.modelId,
        ...(resolved.modelOptionValues === undefined
          ? {}
          : { modelOptionValues: resolved.modelOptionValues }),
        executionPolicy: level,
        permissionPersistence: "current-session",
        // A start the coordinator made on its own inherits its auto-approve.
        // A start a person approved from a proposal does not: they approved a
        // level, and the proposal offered no auto-approve to agree to.
        ...(dispatchMode === "automatic" &&
        caller.autoApprove === true &&
        level !== "plan" &&
        level === caller.executionPolicy
          ? { autoApprove: true }
          : {}),
        deliveryTarget: {
          ...deliveryTarget,
          ...(away ? { proposedBaseBranch: sourceBranch } : {}),
          branchIntent,
          confirmedAt,
        },
        sourceBranch,
        ...(detachedBase && sourceBranchOverride === undefined
          ? { sourceRevision: deliveryTarget.proposedBaseBranch }
          : {}),
        startFromOrigin: false,
        ...(deliveryTarget.remoteName === undefined
          ? {}
          : { remoteName: deliveryTarget.remoteName }),
      });
      if (command.kind !== THREAD_COMMAND.checkout.createManaged) {
        return refusedAnswer("unavailable", "The worker could not be described.");
      }
      const coordinatorAfter =
        dependencyIds === undefined || dependencyIds.length === 0
          ? undefined
          : dependencyIds.flatMap((id) => {
              try {
                return [decodeThreadId(id)];
              } catch {
                return [];
              }
            });
      const created = await this.#ports.executeCode(windowId, command, {
        coordinatorThreadId: caller.id,
        ...(resolved.choice === undefined ? {} : { coordinatorChoice: resolved.choice }),
        ...(flow === undefined ? {} : { coordinatorFlow: flow }),
        ...(coordinatorAfter === undefined || coordinatorAfter.length === 0
          ? {}
          : { coordinatorAfter }),
        ...(caller.coordinatorScope === undefined && !work.guarded
          ? {}
          : {
              creationRefusal: () =>
                this.#creationRefusal({
                  coordinatorId: String(caller.id),
                  place: { projectId: destinationId, folderId: call.workingFolderId },
                  entryId,
                  model: resolved,
                  unasked: dispatchMode === "automatic",
                  work,
                  origin: scopeOrigin,
                  namesNone: queued === undefined && scopeOrigin === undefined,
                }),
            }),
        ...(marked
          ? {
              inheritedMark: {
                sourceLabel: "coordinator-start",
                contentReference: `coordinator-start-${String(caller.id)}-${threadId}`,
              },
            }
          : {}),
      });
      if (created.kind !== "managed-thread-created") {
        return refusedAnswer("unavailable", "The host did not create the worker thread.");
      }
      workerId = command.threadId;
      if (dispatchMode === "automatic") {
        const fact = this.#ports.candidateFacts?.(project, {
          providerInstanceId: resolved.providerInstanceId as ProviderInstanceId,
          modelId: resolved.modelId as ProviderModelId,
        });
        const selectionReason = resolved.choice?.why ?? resolved.choice?.reason ?? call.why;
        // Strict as the host resolves it for the worker itself: a worker
        // follows its own Project and Settings, like every thread.
        const workerStrict = this.#ports.isStrict?.(String(workerId));
        const recorded: CoordinatorAutomaticStartRecorded = {
          dispatchMode: "automatic",
          assignmentId: assignmentId ?? String(workerId),
          workerThreadId: workerId,
          title: call.title.slice(0, MAX_CHECKOUT_THREAD_TITLE_LENGTH),
          destinationProjectId: destinationId,
          destinationProjectName: (project.name || "Project").slice(0, 160),
          checkoutKind: "managed-worktree",
          ...(recordedSourceBranch === undefined || recordedSourceBranch.trim() === ""
            ? {}
            : { branchBase: recordedSourceBranch.slice(0, 256) }),
          providerInstanceId: resolved.providerInstanceId as ProviderInstanceId,
          providerName: (fact?.providerName ?? resolved.providerInstanceId).slice(0, 160),
          modelId: resolved.modelId as ProviderModelId,
          modelName: (fact?.label ?? resolved.modelName ?? resolved.modelId).slice(0, 256),
          ...(resolved.choice?.role === undefined ? {} : { role: resolved.choice.role }),
          ...(selectionReason === undefined || selectionReason.trim() === ""
            ? {}
            : { selectionReason: selectionReason.slice(0, 400) }),
          accessLevel: level,
          ...(workerStrict === undefined ? {} : { strict: workerStrict }),
          prerequisites: (dependencyIds ?? []).slice(0, 8),
          recordedAt: decodeUtcTimestamp(new Date(this.#ports.now()).toISOString()),
        };
        this.#recordAutomaticStart(String(caller.id), recorded);
      }
    } catch (error) {
      return refusedAnswer(
        "unavailable",
        error instanceof Error && error.message !== ""
          ? error.message.slice(0, 400)
          : "The host could not create the worker thread.",
      );
    } finally {
      if (queued === undefined) this.#beingMade.delete(work);
    }
    const reference = `${String(workerId)}@${String(destinationId)}`;
    const turn = await this.#ports
      .startHostTurn(workerId, call.prompt, coordinatorSender(caller), scopeOrigin)
      .catch(
        (error: unknown) =>
          ({
            status: "refused",
            message:
              error instanceof Error ? error.message.slice(0, 400) : "The turn did not start.",
          }) as const,
      );
    if (turn.status === "started") {
      this.#ports.counts.recordHostTurn(String(workerId), { operationId: turn.operationId, hop });
      if (request !== undefined) {
        this.#firstTurns.set(String(workerId), {
          operationId: turn.operationId,
          providerInstanceId: resolved.providerInstanceId,
          modelId: resolved.modelId,
          prompt: call.prompt,
          request,
          tried: [`${resolved.providerInstanceId}:${resolved.modelId}`],
          startedAt: this.#ports.now(),
        });
      }
    }
    return {
      result: {
        status: "started",
        reference,
        ...(resolved.choice === undefined
          ? {}
          : {
              model: resolved.modelName ?? resolved.modelId,
              role: WORKER_ROLE_NAMES[resolved.choice.role],
              ...(resolved.choice.reason === undefined ? {} : { choice: resolved.choice.reason }),
            }),
        ...(flow === undefined ? {} : { flow }),
        firstTurn: turn.status === "started" ? "started" : "not-started",
        ...(turn.status === "refused"
          ? { message: `The worker was created; its first message did not start: ${turn.message}` }
          : {}),
      },
      isError: false,
    };
  }

  /**
   * A worker whose first turn failed for availability before any output or
   * tool call starts again on the next eligible model of its role: still
   * the start, so it is not a switch of a running worker. The provider is
   * marked down, the worker's record says which model and why, and the same
   * opening prompt is sent again. A next model that would need a person's
   * approval, or none at all, leaves the worker as it is for the coordinator
   * and the person.
   */
  #expireStaleFallbackReviews(): void {
    const nowMs = this.#ports.now();
    for (const [fallbackId, review] of Array.from(this.#fallbackReviews)) {
      if (review.status !== "pending") continue;
      if (this.#fallbackInFlight.has(fallbackId)) continue;
      const meta = this.#fallbackWatchMeta.get(fallbackId);
      const expiresAtMs = meta?.expiresAtMs ?? Date.parse(review.createdAt) + FIRST_TURN_WATCH_MS;
      if (Number.isFinite(expiresAtMs) && nowMs >= expiresAtMs) {
        const expired: CoordinatorFallbackReview = {
          ...review,
          status: "superseded",
          version: (Number(review.version) + 1) as AggregateVersion,
          updatedAt: decodeUtcTimestamp(new Date(nowMs).toISOString()),
          resultNote: "Replacement model offer expired after 15 minutes.",
        };
        this.#fallbackReviews.set(fallbackId, expired);
        if (meta?.movedFrom !== undefined) {
          this.#fallbackReturns.set(fallbackId, { review: expired, movedFrom: meta.movedFrom });
        }
        this.#fallbackWatchMeta.delete(fallbackId);
      }
    }
  }

  /**
   * Puts a worker back on the model it failed on, when an offer that had
   * already moved it ends without a turn. Without this the worker would stay
   * on a model nobody agreed to, and its next message would run there.
   *
   * Only an untouched worker goes back: still on the offered model, with the
   * failed turn still its latest. Anything else means a person or a turn has
   * taken the worker on since, and it is theirs.
   */
  async #returnMovedWorker(input: {
    readonly workerThreadId: string;
    readonly offered: WorkerModelRef;
    readonly failedOperationId: string;
    readonly movedFrom: FallbackMovedFrom;
    readonly offeredChoice: CoordinatorWorkerChoice;
  }): Promise<WorkerReturnOutcome> {
    const move = this.#ports.moveWorkerToModel;
    const untouched = (thread: ThreadWithCheckout | undefined): thread is ThreadWithCheckout =>
      thread !== undefined &&
      String(thread.providerInstanceId) === String(input.offered.providerInstanceId) &&
      String(thread.modelId) === String(input.offered.modelId) &&
      this.#ports.threadActivity(input.workerThreadId).latestTurn?.id === input.failedOperationId;
    const worker = this.#ports.readThread(input.workerThreadId);
    if (!untouched(worker)) return "taken";
    if (move === undefined) return "refused";
    const moved = await move(
      worker,
      {
        providerInstanceId: input.movedFrom.providerInstanceId,
        modelId: input.movedFrom.modelId,
      },
      // A worker with no recorded choice keeps none, whatever is passed here.
      input.movedFrom.choice ?? input.offeredChoice,
      undefined,
      { modelOptionValues: input.movedFrom.modelOptionValues },
    ).then(
      (outcome) => ({ outcome }),
      (error: unknown) => ({ outcome: "refused" as const, error }),
    );
    if (moved.outcome === "moved") return "returned";
    // Someone changed the worker while the host was moving it, which is why
    // the move was stale. It is theirs now, and nothing failed.
    if (!untouched(this.#ports.readThread(input.workerThreadId))) return "taken";
    this.#ports.onError?.(
      "A worker could not return to its model.",
      "error" in moved
        ? moved.error
        : new Error(`Worker ${input.workerThreadId} stays on ${String(input.offered.modelId)}.`),
    );
    return "refused";
  }

  #returnReviewedWorker(
    review: CoordinatorFallbackReview,
    movedFrom: FallbackMovedFrom,
  ): Promise<WorkerReturnOutcome> {
    return this.#returnMovedWorker({
      workerThreadId: String(review.workerThreadId),
      offered: {
        providerInstanceId: review.proposedProviderInstanceId,
        modelId: review.proposedModelId,
      },
      failedOperationId: review.failedOperationId,
      movedFrom,
      offeredChoice: review.choice,
    });
  }

  /** Puts back the workers of offers that ended after the move, and says so on the review. */
  async #returnWorkersOfEndedFallbacks(): Promise<void> {
    for (const [fallbackId, ended] of Array.from(this.#fallbackReturns)) {
      this.#fallbackReturns.delete(fallbackId);
      const back = await this.#returnReviewedWorker(ended.review, ended.movedFrom);
      const current = this.#fallbackReviews.get(fallbackId);
      if (current === undefined || current.status === "pending" || current.status === "running") {
        continue;
      }
      // A worker someone has taken on is theirs, and the review says nothing
      // more about it.
      const where =
        back === "returned"
          ? `The worker is back on ${current.failedModelName}.`
          : back === "refused"
            ? `The worker is still on ${current.proposedModelName}. Change its model before it runs again.`
            : undefined;
      if (where === undefined) continue;
      this.#fallbackReviews.set(fallbackId, {
        ...current,
        version: (Number(current.version) + 1) as AggregateVersion,
        updatedAt: decodeUtcTimestamp(new Date(this.#ports.now()).toISOString()),
        resultNote: clampBoundedText(`${current.resultNote ?? ""} ${where}`, 400),
      });
    }
  }

  async #watchFirstTurns(): Promise<void> {
    this.#expireStaleFallbackReviews();
    await this.#returnWorkersOfEndedFallbacks().catch((error: unknown) =>
      this.#ports.onError?.("A worker could not return to its model.", error),
    );
    // Refresh running first-turn fallback reviews so the status follows the turn.
    for (const [fallbackId, review] of Array.from(this.#fallbackReviews)) {
      if (review.status !== "running") continue;
      const worker = this.#ports.readThread(String(review.workerThreadId));
      const { state, latestTurn } = this.#ports.threadActivity(String(review.workerThreadId));
      const close = (status: "completed" | "superseded", resultNote?: string): void => {
        this.#fallbackReviews.set(fallbackId, {
          ...review,
          status,
          version: (Number(review.version) + 1) as AggregateVersion,
          updatedAt: decodeUtcTimestamp(new Date(this.#ports.now()).toISOString()),
          ...(resultNote === undefined ? {} : { resultNote: clampBoundedText(resultNote, 400) }),
        });
      };
      if (worker === undefined || worker.lifecycle === "archived") {
        close("superseded");
        continue;
      }
      if (review.startedOperationId === undefined || latestTurn === undefined) continue;
      if (latestTurn.id !== review.startedOperationId) {
        // The failed turn still reading as latest means the new one has not
        // been projected yet. Any other turn began after the replacement
        // turn, which a thread runs one at a time, so that turn is over.
        if (latestTurn.id !== review.failedOperationId) {
          close("completed", `The turn on ${review.proposedModelName} ended.`);
        }
        continue;
      }
      // A turn parked on a question or cut short at a usage limit is not
      // over. Calling it completed would hide that the worker still waits.
      const underWay =
        state === "working" ||
        latestTurn.parked === true ||
        (latestTurn.running ?? state === "waiting-for-person");
      if (underWay) continue;
      if (latestTurn.failed) {
        close(
          "superseded",
          `The turn on ${review.proposedModelName} failed. Open the worker to see why.`,
        );
      } else if (latestTurn.stopped === true) {
        close("superseded", `The turn on ${review.proposedModelName} was stopped.`);
      } else {
        close("completed", `Fallback turn on ${review.proposedModelName} completed.`);
      }
    }
    // A copy: a restart sets its worker's new watch, which this pass must not visit.
    for (const [workerId, watch] of Array.from(this.#firstTurns)) {
      const worker = this.#ports.readThread(workerId);
      const { state, latestTurn } = this.#ports.threadActivity(workerId);
      // A person who changed the worker's model since owns the next step;
      // the old failure says nothing about the model they chose.
      if (
        worker === undefined ||
        latestTurn?.id !== watch.operationId ||
        String(worker.providerInstanceId) !== watch.providerInstanceId ||
        String(worker.modelId) !== watch.modelId ||
        this.#ports.now() >= watch.startedAt + FIRST_TURN_WATCH_MS
      ) {
        this.#firstTurns.delete(workerId);
        continue;
      }
      if (state === "working") continue;
      if (this.#ports.firstTurnFailedBeforeWork?.(workerId, watch.operationId) !== true) {
        // Settled any other way: it did work, or failed for another reason.
        if (state !== undefined) this.#firstTurns.delete(workerId);
        continue;
      }
      this.#firstTurns.delete(workerId);
      // A worker a person closed or finished meanwhile stays as it is.
      if (worker.lifecycle !== "active" || worker.completedAt !== undefined) continue;
      await this.#restartOnNextModel(worker, watch).catch((error: unknown) =>
        this.#ports.onError?.("A worker could not start on its next model.", error),
      );
    }
  }

  async #restartOnNextModel(worker: ThreadWithCheckout, watch: WatchedFirstTurn): Promise<void> {
    const failedProvider = String(worker.providerInstanceId);
    this.#ports.markProviderDown?.(failedProvider);
    const expiresAtMs = watch.startedAt + FIRST_TURN_WATCH_MS;
    if (this.#ports.now() >= expiresAtMs) return;
    const coordinator =
      worker.coordinatorThreadId === undefined
        ? undefined
        : this.#ports.readThread(String(worker.coordinatorThreadId));
    const project = this.#ports.readProject(worker.projectId);
    const roles = this.#rolesFor(worker);
    if (
      coordinator === undefined ||
      coordinator.lifecycle !== "active" ||
      this.#isCoordinatorDone(coordinator) ||
      !this.#readsAsCoordinator(coordinator) ||
      project === undefined ||
      roles === undefined
    ) {
      return;
    }
    const tried = [...watch.tried, `${failedProvider}:${String(worker.modelId)}`];
    const choice = chooseWorkerModel(roles, this.#choiceFacts(coordinator, project, roles, tried), {
      ...watch.request,
      // The named model is the one that failed; the next start walks the role.
      model: undefined,
    });
    if (choice.kind === "refused") return;
    const failedName =
      this.#ports.candidateFacts?.(project, worker).label ?? String(worker.modelId);
    const resolved = this.#resolvedFrom(
      project,
      choice,
      worker.coordinatorChoice?.why,
      `first request on ${failedName} failed before any work`,
      watch.request,
    );
    if (choice.kind === "propose") {
      if (resolved.choice === undefined) return;
      const expectedSlotRole: CoordinatorWorkerRole =
        typeof resolved.choice.rank === "object" && "borrowed" in resolved.choice.rank
          ? resolved.choice.rank.borrowed
          : choice.role;
      const consentRole: CoordinatorWorkerRole =
        effectiveWorkerRoleSlot(roles, expectedSlotRole)?.askBeforeUsing === true
          ? expectedSlotRole
          : choice.role;
      // Record a versioned first-turn fallback review so the person can review
      // the replacement model, cost, and reason before starting it once.
      this.#recordPendingFallbackReview({
        coordinator,
        project,
        workerThreadId: worker.id,
        workerTitle: worker.title,
        failedProviderInstanceId: worker.providerInstanceId,
        failedModelId: worker.modelId,
        failedName,
        watch,
        candidate: choice.candidate,
        role: choice.role,
        consentRole,
        choice: resolved.choice,
        resolvedModelName: resolved.modelName,
        expiresAtMs,
      });
      return;
    }
    if (resolved.choice === undefined || this.#ports.moveWorkerToModel === undefined) return;
    const offeredChoice = resolved.choice;
    const movedFrom: FallbackMovedFrom = {
      providerInstanceId: worker.providerInstanceId,
      modelId: worker.modelId,
      choice: worker.coordinatorChoice,
      modelOptionValues: worker.modelOptionValues,
    };
    const moved = await this.#ports.moveWorkerToModel(worker, choice.candidate, offeredChoice);
    if (moved !== "moved") return;
    // From here the worker sits on a model it has not run on. Every way out
    // that starts no turn puts it back first, so it is never left on a model
    // nobody agreed to, and a host that stops has seconds, not the length of
    // an offer, in which to strand it there.
    const putBack = () =>
      this.#returnMovedWorker({
        workerThreadId: String(worker.id),
        offered: choice.candidate,
        failedOperationId: watch.operationId,
        movedFrom,
        offeredChoice,
      });
    // Revalidate live coordinator, project, worker, original 15-minute prompt
    // lifetime, live role eligibility, and Ask before using consent AFTER the
    // async move and IMMEDIATELY BEFORE admitting the replacement turn.
    const nowMs = this.#ports.now();
    const liveCoordinator = this.#ports.readThread(String(coordinator.id));
    const liveWorker = this.#ports.readThread(String(worker.id));
    const liveProject =
      liveWorker === undefined ? undefined : this.#ports.readProject(liveWorker.projectId);
    const liveRoles = liveWorker === undefined ? undefined : this.#rolesFor(liveWorker);
    if (
      nowMs >= expiresAtMs ||
      liveCoordinator === undefined ||
      liveCoordinator.lifecycle !== "active" ||
      this.#isCoordinatorDone(liveCoordinator) ||
      !this.#readsAsCoordinator(liveCoordinator) ||
      liveWorker === undefined ||
      liveWorker.lifecycle !== "active" ||
      liveWorker.completedAt !== undefined ||
      liveWorker.markedDoneAt !== undefined ||
      liveProject === undefined ||
      liveProject.type !== THREAD_ROUTE.checkout ||
      liveProject.lifecycle !== "active" ||
      liveRoles === undefined ||
      !workerRolesConfigured(liveRoles)
    ) {
      await putBack();
      return;
    }
    const { latestTurn } = this.#ports.threadActivity(String(liveWorker.id));
    if (
      latestTurn?.id !== watch.operationId ||
      String(liveWorker.providerInstanceId) !== String(choice.candidate.providerInstanceId) ||
      String(liveWorker.modelId) !== String(choice.candidate.modelId)
    ) {
      // A person or another turn has taken the worker on. It is theirs.
      return;
    }
    const expectedSlotRole: CoordinatorWorkerRole =
      typeof resolved.choice.rank === "object" && "borrowed" in resolved.choice.rank
        ? resolved.choice.rank.borrowed
        : choice.role;
    const liveSlot = effectiveWorkerRoleSlot(liveRoles, expectedSlotRole);
    const stillListedInLiveRole =
      liveSlot !== undefined &&
      liveSlot.candidates.some(
        (candidate) =>
          String(candidate.providerInstanceId) === String(choice.candidate.providerInstanceId) &&
          String(candidate.modelId) === String(choice.candidate.modelId),
      );
    const liveChoiceFacts = this.#choiceFacts(liveCoordinator, liveProject, liveRoles, tried);
    const candidateFact = this.#candidateFact(liveCoordinator, liveProject, choice.candidate);
    const imagesSatisfied =
      watch.request.needsImages !== true ||
      candidateFact === undefined ||
      candidateFact.readsImages ||
      liveChoiceFacts.seesImagesAvailable === true;
    const reviewedKind = watch.request.reviewedProviderKind;
    const independentReviewSatisfied =
      reviewedKind === undefined ||
      candidateFact === undefined ||
      candidateFact.providerKind !== reviewedKind ||
      liveSlot === undefined ||
      !liveSlot.candidates.some((candidate) => {
        const cf = this.#ports.candidateFacts?.(liveProject, candidate);
        return (
          cf !== undefined &&
          cf.providerKind !== reviewedKind &&
          !tried.includes(`${String(candidate.providerInstanceId)}:${String(candidate.modelId)}`) &&
          cf.notReady === undefined &&
          cf.usageLimit === undefined &&
          cf.allowed &&
          cf.toolsVerified
        );
      });
    const candidateEligible =
      stillListedInLiveRole &&
      imagesSatisfied &&
      independentReviewSatisfied &&
      (candidateFact === undefined ||
        (candidateFact.notReady === undefined &&
          candidateFact.usageLimit === undefined &&
          candidateFact.allowed &&
          candidateFact.toolsVerified));
    if (!candidateEligible) {
      await putBack();
      return;
    }
    const liveChoice = chooseWorkerModel(liveRoles, liveChoiceFacts, {
      ...watch.request,
      model: undefined,
    });
    if (liveChoice.kind === "refused") {
      await putBack();
      return;
    }
    const requiresLiveConsent =
      liveChoice.kind === "propose" ||
      effectiveWorkerRoleSlot(liveRoles, choice.role)?.askBeforeUsing === true ||
      liveSlot?.askBeforeUsing === true;
    // What the offer needs once the worker is back where it was. A worker the
    // host could not put back keeps the record of the move, so a decline or
    // the end of the offer tries again.
    const offerAfter = (back: "returned" | "refused") =>
      back === "returned" ? {} : { movedToProposed: true as const, movedFrom };
    if (requiresLiveConsent) {
      const consentRole: CoordinatorWorkerRole =
        liveSlot?.askBeforeUsing === true ? expectedSlotRole : choice.role;
      // The setting asked for a person only after the move. The worker goes
      // back before the offer is made, so it waits where it failed and not on
      // the model the person has yet to agree to.
      const back = await putBack();
      // A person or another turn took the worker on meanwhile. It is theirs,
      // and an offer for it could be neither approved nor usefully declined.
      if (back === "taken") return;
      this.#recordPendingFallbackReview({
        coordinator: liveCoordinator,
        project: liveProject,
        workerThreadId: liveWorker.id,
        workerTitle: liveWorker.title,
        failedProviderInstanceId: worker.providerInstanceId,
        failedModelId: worker.modelId,
        failedName,
        watch,
        candidate: choice.candidate,
        role: choice.role,
        consentRole,
        choice: offeredChoice,
        resolvedModelName: resolved.modelName,
        expiresAtMs,
        ...offerAfter(back),
      });
      return;
    }
    const turn = await this.#ports
      .startHostTurn(
        liveWorker.id,
        watch.prompt,
        coordinatorSender(liveCoordinator),
        this.#ports.scopeOriginOfTurn?.(watch.operationId),
      )
      .catch(
        (error: unknown) =>
          ({
            status: "refused",
            message:
              error instanceof Error && error.message.length > 0
                ? error.message.slice(0, 400)
                : "The turn did not start.",
          }) as const,
      );
    if (turn.status !== "started") {
      // The host chose this model by itself and then could not start on it.
      // The watch is over, so nothing would try again. The worker goes back
      // and the start becomes an offer a person can approve to retry.
      const back = await putBack();
      // The start was refused because a person or another turn took the
      // worker on first. It is theirs, so no offer is made for it.
      if (back === "taken") return;
      const proposedName =
        this.#ports.candidateFacts?.(liveProject, choice.candidate).label ??
        resolved.modelName ??
        String(choice.candidate.modelId);
      this.#recordPendingFallbackReview({
        coordinator: liveCoordinator,
        project: liveProject,
        workerThreadId: liveWorker.id,
        workerTitle: liveWorker.title,
        failedProviderInstanceId: worker.providerInstanceId,
        failedModelId: worker.modelId,
        failedName,
        watch,
        candidate: choice.candidate,
        role: choice.role,
        consentRole: choice.role,
        choice: offeredChoice,
        resolvedModelName: resolved.modelName,
        expiresAtMs,
        reason: `${failedName} failed before any work, and the start on ${proposedName} was refused: ${turn.message}`,
        ...offerAfter(back),
      });
      return;
    }
    this.#ports.counts.recordHostTurn(String(liveWorker.id), {
      operationId: turn.operationId,
      hop: this.#ports.counts.hostTurn(String(liveWorker.id))?.hop ?? 0,
    });
    this.#firstTurns.set(String(liveWorker.id), {
      ...watch,
      operationId: turn.operationId,
      providerInstanceId: resolved.providerInstanceId,
      modelId: resolved.modelId,
      tried: [...tried, `${resolved.providerInstanceId}:${resolved.modelId}`],
      startedAt: watch.startedAt,
    });
  }

  #recordPendingFallbackReview(input: {
    readonly coordinator: ThreadWithCheckout;
    readonly project: Project;
    readonly workerThreadId: ThreadId;
    readonly workerTitle: string;
    readonly failedProviderInstanceId: ThreadWithCheckout["providerInstanceId"];
    readonly failedModelId: ThreadWithCheckout["modelId"];
    readonly failedName: string;
    readonly watch: WatchedFirstTurn;
    readonly candidate: NativeHarnessSlotCandidate;
    readonly role: CoordinatorWorkerRole;
    readonly consentRole: CoordinatorWorkerRole;
    readonly choice: CoordinatorWorkerChoice;
    readonly resolvedModelName: string | undefined;
    readonly expiresAtMs: number;
    readonly movedToProposed?: true;
    readonly movedFrom?: FallbackMovedFrom;
    /** Why a person is asked, when it is not the role's Ask before using. */
    readonly reason?: string;
  }): void {
    const existing = [...this.#fallbackReviews.values()].find(
      (item) =>
        String(item.workerThreadId) === String(input.workerThreadId) &&
        item.failedOperationId === input.watch.operationId &&
        (item.status === "pending" || item.status === "running"),
    );
    if (existing !== undefined) return;
    const nowMs = this.#ports.now();
    if (nowMs >= input.expiresAtMs) return;
    const proposedFact = this.#ports.candidateFacts?.(input.project, input.candidate);
    const proposedModelName =
      proposedFact?.label ?? input.resolvedModelName ?? String(input.candidate.modelId);
    const nowIso = decodeUtcTimestamp(new Date(nowMs).toISOString());
    const fallbackId = this.#ports.uuid();
    const review: CoordinatorFallbackReview = {
      fallbackId,
      coordinatorThreadId: input.coordinator.id,
      projectId: input.project.id,
      workerThreadId: input.workerThreadId,
      workerTitle: clampBoundedText(input.workerTitle, MAX_CHECKOUT_THREAD_TITLE_LENGTH),
      failedOperationId: clampBoundedText(input.watch.operationId, 128),
      failedProviderInstanceId: input.failedProviderInstanceId,
      failedModelId: input.failedModelId,
      failedModelName: clampBoundedText(input.failedName, 256),
      proposedProviderInstanceId: input.candidate.providerInstanceId,
      proposedModelId: input.candidate.modelId,
      proposedModelName: clampBoundedText(proposedModelName, 256),
      role: input.role,
      choice: input.choice,
      reasonForConsent: clampBoundedText(
        input.reason ??
          `${input.failedName} failed before any work; ${WORKER_ROLE_NAMES[input.consentRole]} asks before using ${proposedModelName}.`,
        400,
      ),
      requiresApproval: true,
      status: "pending",
      version: 1 as AggregateVersion,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.#fallbackReviews.set(fallbackId, review);
    this.#fallbackWatchMeta.set(fallbackId, {
      watch: input.watch,
      candidate: input.candidate,
      choice: input.choice,
      expiresAtMs: input.expiresAtMs,
      ...(input.movedToProposed === true ? { movedToProposed: true as const } : {}),
      ...(input.movedFrom === undefined ? {} : { movedFrom: input.movedFrom }),
    });
  }

  /** Lists first-turn fallback reviews owned by one coordinator. */
  fallbackReviewsOf(coordinatorThreadId: string): ReadonlyArray<CoordinatorFallbackReview> {
    this.#expireStaleFallbackReviews();
    return [...this.#fallbackReviews.values()].filter(
      (review) => String(review.coordinatorThreadId) === coordinatorThreadId,
    );
  }

  /**
   * Re-reads live coordinator, project, worker, expiry, and role-eligibility
   * state for an in-progress first-turn fallback approval. Invoked BOTH before
   * `moveWorkerToModel` and immediately after `await moveWorkerToModel` prior
   * to `startHostTurn` so a coordinator completed, stopped, or reconfigured
   * mid-move can never admit a replacement turn.
   */
  #validateFallbackApprovalLive(
    coordinatorThreadId: string,
    review: CoordinatorFallbackReview,
    meta: {
      readonly watch: WatchedFirstTurn;
      readonly candidate: NativeHarnessSlotCandidate;
      readonly choice: CoordinatorWorkerChoice;
      readonly expiresAtMs: number;
      readonly movedToProposed?: true;
    },
    movedToProposed: boolean,
  ):
    | {
        readonly ok: true;
        readonly worker: ThreadWithCheckout;
        readonly coordinator: ThreadWithCheckout;
        readonly project: Project;
      }
    | {
        readonly ok: false;
        readonly outcome: Extract<CoordinatorFallbackOutcome, { readonly status: "refused" }>;
        readonly settleReview?: { readonly status: "superseded"; readonly resultNote: string };
      } {
    const nowMs = this.#ports.now();
    const worker = this.#ports.readThread(String(review.workerThreadId));
    const coordinator = this.#ports.readThread(coordinatorThreadId);
    const project = worker === undefined ? undefined : this.#ports.readProject(worker.projectId);
    if (
      worker === undefined ||
      coordinator === undefined ||
      coordinator.lifecycle !== "active" ||
      this.#isCoordinatorDone(coordinator) ||
      !this.#readsAsCoordinator(coordinator) ||
      project?.type !== THREAD_ROUTE.checkout ||
      project.lifecycle !== "active"
    ) {
      const coordinatorDone = coordinator !== undefined && this.#isCoordinatorDone(coordinator);
      const message = coordinatorDone
        ? "The coordinator is already completed and cannot start a replacement turn."
        : "The worker or coordinator is no longer available for fallback.";
      return {
        ok: false,
        outcome: { status: "refused", reason: "worker-changed", message },
        settleReview: { status: "superseded", resultNote: clampBoundedText(message, 400) },
      };
    }
    if (nowMs >= meta.expiresAtMs) {
      return {
        ok: false,
        outcome: {
          status: "refused",
          reason: "fallback-not-eligible",
          message: "This fallback review expired after 15 minutes.",
        },
        settleReview: {
          status: "superseded",
          resultNote: "Replacement model offer expired after 15 minutes.",
        },
      };
    }
    const refusing = coordinatorModelRefusal({
      projectIds: this.#ruleProjects(coordinator),
      models: [
        {
          providerInstanceId: String(review.proposedProviderInstanceId),
          modelId: String(review.proposedModelId),
        },
      ],
      admits: (projectId, model) => this.#projectAdmits(projectId, model),
    });
    if (refusing !== undefined) {
      return {
        ok: false,
        outcome: {
          status: "refused",
          reason: "fallback-not-eligible",
          message: this.#providerRuleMessage(refusing.projectId),
        },
      };
    }
    // Re-run live role selection eligibility: refuse if roles were cleared or
    // the proposed replacement model was removed from its live role slot.
    const liveRoles = this.#rolesFor(worker);
    const expectedSlotRole: CoordinatorWorkerRole =
      typeof review.choice.rank === "object" && "borrowed" in review.choice.rank
        ? review.choice.rank.borrowed
        : review.role;
    const liveSlot =
      liveRoles !== undefined && workerRolesConfigured(liveRoles)
        ? effectiveWorkerRoleSlot(liveRoles, expectedSlotRole)
        : undefined;
    const stillListedInLiveRole =
      liveSlot !== undefined &&
      liveSlot.candidates.some(
        (candidate) =>
          String(candidate.providerInstanceId) === String(review.proposedProviderInstanceId) &&
          String(candidate.modelId) === String(review.proposedModelId),
      );
    const { latestTurn } = this.#ports.threadActivity(String(worker.id));
    const personChangedModel = movedToProposed
      ? String(worker.providerInstanceId) !== String(review.proposedProviderInstanceId) ||
        String(worker.modelId) !== String(review.proposedModelId)
      : String(worker.providerInstanceId) !== String(review.failedProviderInstanceId) ||
        String(worker.modelId) !== String(review.failedModelId);
    const failedBeforeAnyWork =
      this.#ports.firstTurnFailedBeforeWork?.(String(worker.id), review.failedOperationId) === true;
    const candidateFact = this.#ports.candidateFacts?.(project, meta.candidate);
    // The models this worker already failed on. An offer outlives the few
    // minutes a failed provider reads as down, and once that mark clears the
    // failed model would count as the better choice again and refuse the
    // approval. The automatic path skips them the same way.
    const tried = [
      ...meta.watch.tried,
      `${String(review.failedProviderInstanceId)}:${String(review.failedModelId)}`,
    ];
    const choiceFacts =
      liveRoles === undefined
        ? undefined
        : this.#choiceFacts(coordinator, project, liveRoles, tried);
    const imagesSatisfied =
      meta.watch.request.needsImages !== true ||
      candidateFact === undefined ||
      candidateFact.readsImages ||
      choiceFacts?.seesImagesAvailable === true;
    const reviewedKind = meta.watch.request.reviewedProviderKind;
    const independentReviewSatisfied =
      reviewedKind === undefined ||
      candidateFact === undefined ||
      candidateFact.providerKind !== reviewedKind ||
      liveSlot === undefined ||
      !liveSlot.candidates.some((candidate) => {
        const cf = this.#ports.candidateFacts?.(project, candidate);
        return (
          cf !== undefined &&
          cf.providerKind !== reviewedKind &&
          !tried.includes(`${String(candidate.providerInstanceId)}:${String(candidate.modelId)}`) &&
          cf.notReady === undefined &&
          cf.usageLimit === undefined &&
          cf.allowed &&
          cf.toolsVerified
        );
      });
    const candidateEligible =
      stillListedInLiveRole &&
      imagesSatisfied &&
      independentReviewSatisfied &&
      (candidateFact === undefined ||
        (candidateFact.notReady === undefined &&
          candidateFact.usageLimit === undefined &&
          candidateFact.allowed &&
          candidateFact.toolsVerified));
    const eligibility = evaluateFirstTurnFallbackEligibility({
      isFirstTurn: latestTurn?.id === review.failedOperationId,
      failedBeforeAnyWork,
      availabilityFailure: true,
      workerActive: worker.lifecycle === "active",
      workerSettled: worker.completedAt !== undefined || worker.markedDoneAt !== undefined,
      personChangedModel,
      hasEligibleReplacement: candidateEligible,
    });
    if (!eligibility.eligible) {
      return {
        ok: false,
        outcome: {
          status: "refused",
          reason:
            eligibility.reason === "no-eligible-replacement"
              ? "model-unavailable"
              : "fallback-not-eligible",
          message: eligibility.message,
        },
      };
    }
    return { ok: true, worker, coordinator, project };
  }

  /**
   * Resolves a versioned first-turn fallback review (approve or decline).
   * Enforces the 15-minute expiry TTL anchored to the original prompt start,
   * revalidates live role selection, coordinator/worker eligibility, model
   * availability, and version on the host BOTH before and after
   * `moveWorkerToModel`, atomically reserves the decision before any async
   * move/turn call so concurrent approve/decline never both succeed, and
   * preserves recoverable post-move state if `moveWorkerToModel` succeeds while
   * `startHostTurn` is temporarily refused.
   */
  async resolveFallbackReview(
    coordinatorThreadId: string,
    command: CoordinatorFallbackCommand,
    /** The person deciding, as the route resolved them. Journaled on the move. */
    actor?: EventActor,
    /** Whether the person's window reaches a Project to act in it, not only to read. */
    canAct: (projectId: ProjectId) => boolean = () => true,
    /** The person's window: the worker's new first turn has that person's standing. */
    decidedFrom?: WindowId,
  ): Promise<CoordinatorFallbackOutcome> {
    this.#expireStaleFallbackReviews();
    const review = this.#fallbackReviews.get(command.fallbackId);
    if (review === undefined || String(review.coordinatorThreadId) !== coordinatorThreadId) {
      return {
        status: "refused",
        reason: "fallback-not-found",
        message: "The fallback review was not found.",
      };
    }
    // The person may read this worker from its coordinator's window. Deciding
    // for it is an act in its Project, which the scope does not widen.
    const place = this.#ports.readThread(String(review.workerThreadId))?.projectId;
    if (!canAct(place ?? review.projectId)) {
      return {
        status: "refused",
        reason: "fallback-not-eligible",
        message: "Open the worker to decide this. This window does not show its Project.",
      };
    }
    if (this.#fallbackInFlight.has(review.fallbackId)) {
      return {
        status: "refused",
        reason: "fallback-changed",
        message: "Another decision for this fallback review is already in progress.",
      };
    }
    if (review.status === "running") {
      return {
        status: "already-running",
        review,
        message: `Fallback on ${review.proposedModelName} is already running. Duplicate approval and retry are suppressed.`,
      };
    }
    if (
      review.status === "superseded" &&
      review.resultNote?.includes("expired after 15 minutes") === true
    ) {
      return {
        status: "refused",
        reason: "fallback-not-eligible",
        message: "This fallback review expired after 15 minutes.",
      };
    }
    if (Number(review.version) !== Number(command.expectedVersion)) {
      return {
        status: "refused",
        reason: "fallback-changed",
        message: "This fallback review changed. Refresh before deciding.",
      };
    }
    if (review.status !== "pending") {
      return {
        status: "refused",
        reason: "fallback-not-eligible",
        message: "This fallback review is no longer pending.",
      };
    }
    const nowMs = this.#ports.now();
    const nowIso = decodeUtcTimestamp(new Date(nowMs).toISOString());
    if (command.kind === "decline-first-turn-fallback") {
      // A start that was refused after the move left the worker on the model
      // now being declined. It goes back first, so declining means the worker
      // does not run there.
      const movedFrom = this.#fallbackWatchMeta.get(review.fallbackId)?.movedFrom;
      let where = "";
      if (movedFrom !== undefined) {
        this.#fallbackInFlight.add(review.fallbackId);
        try {
          const back = await this.#returnReviewedWorker(review, movedFrom);
          where =
            back === "returned"
              ? ` The worker is back on ${review.failedModelName}.`
              : back === "refused"
                ? ` The worker is still on ${review.proposedModelName}. Change its model before it runs again.`
                : "";
        } finally {
          this.#fallbackInFlight.delete(review.fallbackId);
        }
      }
      const declined: CoordinatorFallbackReview = {
        ...review,
        status: "declined",
        version: (Number(review.version) + 1) as AggregateVersion,
        updatedAt: decodeUtcTimestamp(new Date(this.#ports.now()).toISOString()),
        resultNote: clampBoundedText(`Replacement model declined.${where}`, 400),
      };
      this.#fallbackReviews.set(review.fallbackId, declined);
      this.#fallbackWatchMeta.delete(review.fallbackId);
      return { status: "declined", review: declined };
    }
    const meta = this.#fallbackWatchMeta.get(review.fallbackId);
    if (meta === undefined) {
      return {
        status: "refused",
        reason: "worker-changed",
        message: "The worker or coordinator is no longer available for fallback.",
      };
    }
    const alreadyMovedToProposed = meta.movedToProposed === true;
    const preCheck = this.#validateFallbackApprovalLive(
      coordinatorThreadId,
      review,
      meta,
      alreadyMovedToProposed,
    );
    if (!preCheck.ok) {
      if (preCheck.settleReview !== undefined) {
        const settled: CoordinatorFallbackReview = {
          ...review,
          status: preCheck.settleReview.status,
          version: (Number(review.version) + 1) as AggregateVersion,
          updatedAt: nowIso,
          resultNote: preCheck.settleReview.resultNote,
        };
        this.#fallbackReviews.set(review.fallbackId, settled);
        if (meta.movedFrom !== undefined) {
          this.#fallbackReturns.set(review.fallbackId, {
            review: settled,
            movedFrom: meta.movedFrom,
          });
        }
        this.#fallbackWatchMeta.delete(review.fallbackId);
      }
      return preCheck.outcome;
    }
    const moveWorkerToModel = this.#ports.moveWorkerToModel;
    if (!alreadyMovedToProposed && moveWorkerToModel === undefined) {
      return {
        status: "refused",
        reason: "turn-not-started",
        message: "Moving the worker to another model is unavailable on this host.",
      };
    }
    // Atomically reserve this fallback decision BEFORE awaiting any async move
    // or turn start so a concurrent decline or duplicate approve cannot race.
    this.#fallbackInFlight.add(review.fallbackId);
    try {
      let activeWorker = preCheck.worker;
      let activeCoordinator = preCheck.coordinator;
      if (!alreadyMovedToProposed && moveWorkerToModel !== undefined) {
        const movedFrom: FallbackMovedFrom = {
          providerInstanceId: activeWorker.providerInstanceId,
          modelId: activeWorker.modelId,
          choice: activeWorker.coordinatorChoice,
          modelOptionValues: activeWorker.modelOptionValues,
        };
        const moved = await moveWorkerToModel(activeWorker, meta.candidate, meta.choice, actor);
        if (moved !== "moved") {
          return {
            status: "refused",
            reason: "worker-changed",
            message: "The worker changed before it could move to the replacement model.",
          };
        }
        // Persist recoverable post-move state so a temporary turn refusal
        // (e.g. spend ceiling or capacity) can retry without tripping
        // `personChangedModel` or re-moving the worker. It also records where
        // the worker came from, so a decline or the end of the offer puts it
        // back.
        const movedMeta = { ...meta, movedToProposed: true as const, movedFrom };
        this.#fallbackWatchMeta.set(review.fallbackId, movedMeta);
        // Revalidate live coordinator, project, worker, expiry, and role
        // eligibility AFTER `await moveWorkerToModel` and BEFORE admitting the
        // replacement turn so completion or role changes mid-move cannot start
        // a turn.
        const postCheck = this.#validateFallbackApprovalLive(
          coordinatorThreadId,
          review,
          movedMeta,
          true,
        );
        if (!postCheck.ok) {
          if (postCheck.settleReview !== undefined) {
            const settled: CoordinatorFallbackReview = {
              ...review,
              status: postCheck.settleReview.status,
              version: (Number(review.version) + 1) as AggregateVersion,
              updatedAt: decodeUtcTimestamp(new Date(this.#ports.now()).toISOString()),
              resultNote: postCheck.settleReview.resultNote,
            };
            this.#fallbackReviews.set(review.fallbackId, settled);
            this.#fallbackReturns.set(review.fallbackId, { review: settled, movedFrom });
            this.#fallbackWatchMeta.delete(review.fallbackId);
          }
          return postCheck.outcome;
        }
        activeWorker = postCheck.worker;
        activeCoordinator = postCheck.coordinator;
      }
      const turn = await this.#ports
        .startHostTurn(
          activeWorker.id,
          meta.watch.prompt,
          coordinatorSender(activeCoordinator),
          decidedFrom === undefined ? undefined : this.#ports.scopeOriginOfWindow?.(decidedFrom),
        )
        .catch(
          (error: unknown) =>
            ({
              status: "refused",
              message:
                error instanceof Error && error.message.length > 0
                  ? error.message.slice(0, 400)
                  : "The turn did not start.",
            }) as const,
        );
      if (turn.status !== "started") {
        this.#fallbackReviews.set(review.fallbackId, {
          ...review,
          updatedAt: decodeUtcTimestamp(new Date(this.#ports.now()).toISOString()),
          resultNote: clampBoundedText(
            `Moved to ${review.proposedModelName}, but the turn did not start: ${turn.message}`,
            400,
          ),
        });
        return {
          status: "refused",
          reason: "turn-not-started",
          message: turn.message,
        };
      }
      this.#ports.counts.recordHostTurn(String(activeWorker.id), {
        operationId: turn.operationId,
        hop: this.#ports.counts.hostTurn(String(activeWorker.id))?.hop ?? 0,
      });
      const completedNowIso = decodeUtcTimestamp(new Date(this.#ports.now()).toISOString());
      const running: CoordinatorFallbackReview = {
        ...review,
        status: "running",
        version: (Number(review.version) + 1) as AggregateVersion,
        updatedAt: completedNowIso,
        startedOperationId: turn.operationId,
        resultNote: clampBoundedText(`Started on ${review.proposedModelName}.`, 400),
      };
      this.#fallbackReviews.set(review.fallbackId, running);
      this.#fallbackWatchMeta.delete(review.fallbackId);
      this.#firstTurns.set(String(activeWorker.id), {
        ...meta.watch,
        operationId: turn.operationId,
        providerInstanceId: String(meta.candidate.providerInstanceId),
        modelId: String(meta.candidate.modelId),
        tried: [
          ...meta.watch.tried,
          `${String(meta.candidate.providerInstanceId)}:${String(meta.candidate.modelId)}`,
        ],
        startedAt: meta.watch.startedAt,
      });
      return { status: "started", review: running };
    } finally {
      this.#fallbackInFlight.delete(review.fallbackId);
    }
  }

  /**
   * Revalidates a pending proposal's configuration (and capacity/spend when
   * dispatching) against current host facts before saving edits or starting.
   */
  validateProposalForHost(input: {
    readonly proposal: CodePlannerWorkProposal;
    readonly mode: "edit" | "dispatch";
    readonly providerInstanceId?: ProviderInstanceId | undefined;
    readonly modelId?: ProviderModelId | undefined;
    readonly executionPolicy: ProviderExecutionPolicy;
  }):
    | { readonly status: "ok"; readonly modelName?: string | undefined }
    | {
        readonly status: "refused";
        readonly reason: CodePlannerProposalRefusalReason;
        readonly message: string;
      } {
    const coordinator = this.#ports.readThread(String(input.proposal.plannerThreadId));
    if (
      coordinator === undefined ||
      !this.#readsAsCoordinator(coordinator) ||
      this.#isCoordinatorDone(coordinator)
    ) {
      return {
        status: "refused",
        reason: "creation-not-started",
        message: "The coordinator is no longer active.",
      };
    }
    const project = this.#ports.readProject(input.proposal.projectId);
    if (project?.type !== THREAD_ROUTE.checkout || project.lifecycle !== "active") {
      return {
        status: "refused",
        reason: "creation-not-started",
        message: "The destination Project is no longer active.",
      };
    }
    const providerId =
      input.providerInstanceId ??
      input.proposal.workerOptions?.providerInstanceId ??
      coordinator.providerInstanceId;
    const modelId = input.modelId ?? input.proposal.workerOptions?.modelId ?? coordinator.modelId;
    const place = this.#placeOfProposal(input.proposal);
    const destination =
      place === "folder-gone"
        ? ({ status: "folder-gone" } as const)
        : this.#decideDestination(coordinator, place, [
            { providerInstanceId: String(providerId), modelId: String(modelId) },
          ]);
    if (destination.status !== "ok") {
      return {
        status: "refused",
        reason:
          destination.status === "closed" && destination.reason === "provider-rule"
            ? "model-unavailable"
            : "creation-not-started",
        message: this.#destinationMessage(
          place === "folder-gone" ? { projectId: input.proposal.projectId } : place,
          destination,
          true,
        ),
      };
    }
    const fact = this.#candidateFact(coordinator, project, {
      providerInstanceId: providerId,
      modelId,
    });
    const roles = this.#rolesFor(coordinator, input.proposal.projectId);
    const reviewedKind = input.proposal.workerOptions?.reviewedProviderKind;
    let otherProviderAvailableForReview: boolean | undefined;
    if (reviewedKind !== undefined && roles !== undefined) {
      otherProviderAvailableForReview = WORKER_ROLE_ORDER.some((role) =>
        (effectiveWorkerRoleSlot(roles, role)?.candidates ?? []).some((candidate) => {
          const cf = this.#ports.candidateFacts?.(project, candidate);
          return (
            cf !== undefined &&
            cf.providerKind !== reviewedKind &&
            cf.notReady === undefined &&
            cf.usageLimit === undefined &&
            cf.allowed &&
            cf.toolsVerified
          );
        }),
      );
    }
    const unavailableReason =
      fact === undefined
        ? undefined
        : fact.notReady !== undefined
          ? `${fact.label} (${fact.providerName}) is ${statusOf(fact)}.`
          : fact.usageLimit !== undefined
            ? `${fact.label} (${fact.providerName}) is ${statusOf(fact)}.`
            : undefined;
    const validation = validateCoordinatorProposalConfig({
      ...(input.proposal.workerOptions?.task === undefined
        ? {}
        : { task: input.proposal.workerOptions.task }),
      executionPolicy: input.executionPolicy,
      coordinatorStrict: this.#ports.isStrict?.(String(coordinator.id)) !== false,
      coordinatorLevel: coordinator.executionPolicy,
      coordinatorMarked: this.#ports.isMarked(String(coordinator.id)),
      ...(coordinator.coordinatorWorkerLevel === undefined
        ? {}
        : { fixedWorkerLevel: coordinator.coordinatorWorkerLevel }),
      ...(project.accessLimit === undefined ? {} : { projectAccessLimit: project.accessLimit }),
      ...(input.proposal.workerOptions?.executionPolicy === undefined
        ? {}
        : { originalProposedLevel: input.proposal.workerOptions.executionPolicy }),
      ...(input.proposal.workerOptions?.needsImages === true ? { needsImages: true } : {}),
      ...(this.#ports.seesImagesAvailable === undefined
        ? {}
        : { seesImagesAvailable: this.#ports.seesImagesAvailable(project) }),
      ...(reviewedKind === undefined ? {} : { reviewedProviderKind: reviewedKind }),
      ...(otherProviderAvailableForReview === undefined ? {} : { otherProviderAvailableForReview }),
      ...(fact === undefined
        ? {}
        : {
            candidate: {
              available: fact.notReady === undefined && fact.usageLimit === undefined,
              ...(unavailableReason === undefined ? {} : { unavailableReason }),
              allowed: fact.allowed,
              toolsVerified: fact.toolsVerified,
              readsImages: fact.readsImages,
              providerKind: fact.providerKind,
            },
          }),
    });
    if (!validation.valid) {
      return { status: "refused", reason: validation.reason, message: validation.message };
    }
    if (input.mode === "dispatch") {
      const settings = this.#ports.readSettings();
      const openLimit = settings?.coordinatorOpenWorkerLimit ?? 6;
      const openCount =
        this.#openWorkers(coordinator).length +
        this.#stagedWithoutWorker(String(coordinator.id)).length +
        (this.#ports.linkedWorkers?.()?.openCount(String(coordinator.id)) ?? 0);
      if (openCount >= openLimit) {
        return {
          status: "refused",
          reason: "capacity-unavailable",
          message: `This coordinator already has ${String(openLimit)} open or queued workers. Wait for one to settle before dispatching more.`,
        };
      }
      const overspent = this.#spendRefusal(coordinator, input.proposal.projectId);
      if (overspent !== undefined) {
        return { status: "refused", reason: "spend-ceiling-exceeded", message: overspent };
      }
    }
    return {
      status: "ok",
      ...(fact?.label === undefined ? {} : { modelName: fact.label.slice(0, 256) }),
    };
  }

  /**
   * Durably queues an approved coordinator proposal whose prerequisites are
   * still running or pending, preserving its stable `assignmentId` (`proposal.id`)
   * without creating a worktree or worker thread yet.
   */
  queueApprovedProposalStart(input: {
    readonly proposal: CodePlannerWorkProposal;
    readonly windowId: WindowId;
    readonly after: ReadonlyArray<string>;
    readonly stagedStartId?: string;
    /** The window the approval came from: the work has that person's standing. */
    readonly approvedFrom?: WindowId;
  }):
    | {
        readonly status: "queued";
        readonly stagedStartId: string;
        readonly waitingFor: ReadonlyArray<string>;
      }
    | {
        readonly status: "refused";
        readonly reason: CodePlannerProposalRefusalReason;
        readonly message: string;
      } {
    const coordinator = this.#ports.readThread(String(input.proposal.plannerThreadId));
    if (
      coordinator === undefined ||
      !this.#readsAsCoordinator(coordinator) ||
      this.#isCoordinatorDone(coordinator)
    ) {
      return {
        status: "refused",
        reason: "creation-not-started",
        message: "The coordinator is no longer active.",
      };
    }
    const place = this.#placeOfProposal(input.proposal);
    const destination =
      place === "folder-gone"
        ? ({ status: "folder-gone" } as const)
        : this.#decideDestination(coordinator, place, []);
    if (place === "folder-gone" || destination.status !== "ok") {
      return {
        status: "refused",
        reason: "creation-not-started",
        message: this.#destinationMessage(
          place === "folder-gone" ? { projectId: input.proposal.projectId } : place,
          destination.status === "ok" ? { status: "folder-gone" } : destination,
          true,
        ),
      };
    }
    const stagedStartId = input.stagedStartId ?? this.#ports.uuid();
    this.#queueStagedStart(
      this.#approvedQueueItem({
        ...input,
        coordinator,
        place,
        entryId: destination.entryId,
        stagedStartId,
      }),
    );
    this.#recordOrigin(
      String(coordinator.id),
      "staged-start",
      stagedStartId,
      this.#ports.scopeOriginOfWindow?.(input.approvedFrom ?? input.windowId),
    );
    return {
      status: "queued",
      stagedStartId,
      waitingFor: [...input.after],
    };
  }

  /** The queue's record of work a person approved: what they saw, as it was then. */
  #approvedQueueItem(input: {
    readonly proposal: CodePlannerWorkProposal;
    readonly coordinator: ThreadWithCheckout;
    readonly place: WorkerPlace;
    readonly entryId: string | undefined;
    readonly windowId: WindowId;
    readonly after: ReadonlyArray<string>;
    readonly stagedStartId: string;
  }): QueuedCoordinatorStart {
    const { coordinator, place } = input;
    const options = input.proposal.workerOptions;
    const approvedExecutionPolicy: ProviderExecutionPolicy =
      options?.executionPolicy ?? "approval-gated";
    // The model the person approved: the one the proposal names, else the
    // coordinator's at approval, which is what an immediate start would use.
    // Pinned here so that changing the coordinator's model while this start
    // waits cannot move the worker to a model nobody approved.
    const approvedModel =
      options?.providerInstanceId !== undefined && options.modelId !== undefined
        ? { providerInstanceId: options.providerInstanceId, modelId: options.modelId }
        : { providerInstanceId: coordinator.providerInstanceId, modelId: coordinator.modelId };
    const call: CoordinatorStartInput = {
      operation: "start",
      ...(String(place.projectId) === String(coordinator.projectId)
        ? {}
        : { projectId: place.projectId }),
      ...(place.folderId === undefined ? {} : { workingFolderId: place.folderId }),
      title: input.proposal.title,
      prompt: input.proposal.intent,
      ...(approvedExecutionPolicy === "plan" ? {} : { level: approvedExecutionPolicy }),
      ...(options?.task === undefined ? {} : { task: options.task }),
      ...(options?.size === undefined ? {} : { size: options.size }),
      ...(options?.reviews === undefined ? {} : { reviews: options.reviews }),
      ...(options?.role === undefined ? {} : { role: options.role }),
      ...(options?.risk === undefined ? {} : { risk: options.risk }),
      ...(options?.needsImages === true ? { needsImages: true } : {}),
      ...(options?.choice?.why === undefined ? {} : { why: options.choice.why }),
      ...(options?.flow === undefined ? {} : { flow: options.flow }),
      ...(input.after.length === 0 ? {} : { after: [...input.after] }),
      ...(options?.baseFromDependency === true ? { baseFromDependency: true } : {}),
    };
    return {
      stagedStartId: input.stagedStartId,
      coordinatorThreadId: String(coordinator.id),
      projectId: String(input.proposal.projectId),
      ...(input.entryId === undefined ? {} : { scopeEntryId: input.entryId }),
      windowId: String(input.windowId),
      after: [...input.after],
      ...(options?.baseFromDependency === true ? { baseFromDependency: true as const } : {}),
      profileAllowsStart: true,
      assignmentId: String(input.proposal.id),
      call,
      queuedAt: new Date(this.#ports.now()).toISOString(),
      approvedFromProposal: true,
      approvedExecutionPolicy,
      approvedProviderInstanceId: approvedModel.providerInstanceId,
      approvedModelId: approvedModel.modelId,
      ...(options?.modelOptionValues === undefined
        ? {}
        : { approvedModelOptionValues: options.modelOptionValues }),
      ...(options?.choice === undefined ? {} : { approvedChoice: options.choice }),
      ...(options?.modelName === undefined ? {} : { approvedModelName: options.modelName }),
      ...(options?.branchBase === undefined ? {} : { approvedBranchBase: options.branchBase }),
      ...(options?.needsImages === true ? { approvedNeedsImages: true as const } : {}),
      ...(options?.reviewedProviderKind === undefined
        ? {}
        : { approvedReviewedProviderKind: options.reviewedProviderKind }),
    };
  }

  /**
   * Takes the queued start of a proposal a person declined out of the queue.
   * Refused while the sweep is creating its worker. From that point the
   * worker exists or is about to, and declining would no longer stop it.
   */
  cancelQueuedProposalStart(proposal: CodePlannerWorkProposal):
    | { readonly status: "cancelled" }
    | {
        readonly status: "refused";
        readonly reason: CodePlannerProposalRefusalReason;
        readonly message: string;
      } {
    if (proposal.status !== "queued") return { status: "cancelled" };
    if (this.#dispatchingStaged.has(proposal.stagedStartId)) {
      return {
        status: "refused",
        reason: "proposal-changed",
        message: "This assignment is starting now. Open its worker to stop it.",
      };
    }
    const coordinatorThreadId = String(proposal.plannerThreadId);
    // The worker of a queued proposal takes the proposal's id, or the start's
    // on a later try. One that exists was started, even where the host stopped
    // before it said so.
    const made = [String(proposal.id), proposal.stagedStartId].some(
      (id) => String(this.#ports.readThread(id)?.coordinatorThreadId) === coordinatorThreadId,
    );
    if (made) {
      return {
        status: "refused",
        reason: "proposal-changed",
        message: "This assignment already started. Open its worker to stop it.",
      };
    }
    const open = this.#openStagedFor(coordinatorThreadId).some(
      (item) => item.stagedStartId === proposal.stagedStartId,
    );
    if (open) {
      this.#settleStagedStart(coordinatorThreadId, proposal.stagedStartId, "cancelled", {
        reason: "Declined before it started.",
      });
    }
    return { status: "cancelled" };
  }

  /**
   * Builds a strictly read-only snapshot of the coordinator's live worker
   * dependency graph, recorded spend, automatic routing records, first-turn
   * fallback reviews, and `Done when` evidence.
   *
   * Hard line: inspecting or refreshing this snapshot never starts a worker,
   * creates a checkout, consumes a start, or calls a model.
   */
  workspaceGraphSnapshot(
    coordinatorThreadId: string,
    options?: {
      readonly canViewProject?: (projectId: ProjectId) => boolean;
      /**
       * Whether the viewer is the host's person and the Project is active. It
       * widens the read only to Projects in this coordinator's own scope.
       */
      readonly personReads?: (projectId: ProjectId) => boolean;
    },
  ): CoordinatorWorkspaceGraphSnapshot | undefined {
    const coordinator = this.#ports.readThread(coordinatorThreadId);
    if (coordinator === undefined || !this.#readsAsCoordinator(coordinator)) return undefined;
    const project = this.#ports.readProject(coordinator.projectId);
    if (project === undefined) return undefined;
    const settings = this.#ports.readSettings();
    const startingMode = coordinatorStartingFor({
      settings: settings?.coordinatorStarting,
      overrides: settings?.coordinatorStartingByProject,
      projectId: String(coordinator.projectId),
    });
    const allOwnWorkers = this.#ports
      .readThreads()
      .filter((thread) => String(thread.coordinatorThreadId) === String(coordinator.id));
    const stagedHistory = this.#historyStagedFor(coordinatorThreadId).filter(
      (item) => !this.#supersededStaged(item),
    );
    const referencedArchivedIds = new Set<string>();
    for (const staged of stagedHistory) {
      for (const depId of staged.after) referencedArchivedIds.add(depId);
      // Retain settled/archived dispatched workers linked from staged history so
      // their terminal state never regresses to queued.
      if (staged.workerThreadId !== undefined) referencedArchivedIds.add(staged.workerThreadId);
    }
    for (const worker of allOwnWorkers) {
      for (const depId of worker.coordinatorAfter ?? []) referencedArchivedIds.add(String(depId));
    }
    const proposalEntries = this.#ownProposals(coordinator);
    // The work of a coordinator stands in several Projects. Each piece is
    // described by the Project it goes to, never by the coordinator's own.
    const placeOf = (projectId: ProjectId | string) =>
      this.#ports.readProject(projectId as ProjectId) ?? project;
    const branchBaseOf = (projectId: ProjectId | string) =>
      String(projectId) === String(coordinator.projectId)
        ? optionalBoundedText(coordinator.deliveryTarget.proposedBaseBranch, 256)
        : undefined;
    for (const entry of proposalEntries) {
      for (const depId of entry.proposal.workerOptions?.after ?? [])
        referencedArchivedIds.add(depId);
      if (entry.proposal.status === "confirmed") {
        referencedArchivedIds.add(String(entry.proposal.createdThreadId));
      }
    }
    const visibleWorkers = allOwnWorkers.filter(
      (worker) => worker.lifecycle !== "archived" || referencedArchivedIds.has(String(worker.id)),
    );
    const evidenceById =
      visibleWorkers.length === 0 ? undefined : this.#ports.threadEvidence?.(visibleWorkers);
    const fallbackByWorker = new Map<string, CoordinatorFallbackReview>();
    for (const review of this.fallbackReviewsOf(coordinatorThreadId)) {
      if (review.status === "pending" || review.status === "running") {
        fallbackByWorker.set(String(review.workerThreadId), review);
      }
    }
    const openLimit = settings?.coordinatorOpenWorkerLimit ?? 6;
    const openWorkerCount = this.#openWorkers(coordinator).length;
    const atCapacity = openWorkerCount >= openLimit;

    const workerInputs: RecordedWorkerGraphInput[] = visibleWorkers.map((worker) => {
      const workerId = String(worker.id);
      const { state, outcome, turnId } = this.#workerActivity(worker);
      // The queue's record of a first turn that did not begin holds only
      // until a turn does. A person who retries the worker ends it.
      const stalledStart =
        turnId === undefined
          ? stagedHistory.find(
              (item) => item.status === "blocked" && item.workerThreadId === workerId,
            )
          : undefined;
      // The recorded reason already says the first turn did not start.
      const firstTurnNotStarted =
        stalledStart === undefined ? undefined : (stalledStart.reason ?? FIRST_TURN_NOT_STARTED);
      const evidence = evidenceById?.get(workerId);
      const prHead = this.#ports.workerPullRequestHead?.(workerId);
      const pendingRequests = this.#ports.workerPendingRequests?.(workerId) ?? [];
      const openEscalation = (this.#ports.escalations?.openFor(workerId) ?? []).find(
        (esc) => esc.asks === "person" && !this.answerWaits(workerId, esc.escalationId),
      );
      const rawPendingRequest =
        pendingRequests[0] ??
        (openEscalation === undefined
          ? undefined
          : {
              requestKey: `escalation:${openEscalation.escalationId}`,
              kind: "escalation" as const,
              summary: openEscalation.summary,
            });
      const pendingRequest =
        rawPendingRequest === undefined
          ? undefined
          : {
              requestKey: clampBoundedText(rawPendingRequest.requestKey, 256),
              kind: rawPendingRequest.kind,
              summary: clampBoundedText(rawPendingRequest.summary, 400),
            };
      const fact = this.#ports.candidateFacts?.(placeOf(worker.projectId), worker);
      const settled = worker.completedAt !== undefined || worker.markedDoneAt !== undefined;
      const failed = outcome.latestTurnFailed === true;
      const prOpen =
        prHead?.state === "open" ||
        prHead?.state === "draft" ||
        evidence?.pullRequest?.state === "open" ||
        evidence?.pullRequest?.state === "draft";
      const status: RecordedWorkerGraphInput["status"] =
        pendingRequest !== undefined || state === "waiting-for-person"
          ? "needs-you"
          : state === "working"
            ? "working"
            : settled
              ? "settled"
              : worker.lifecycle === "archived"
                ? "cancelled"
                : failed
                  ? "failed"
                  : prOpen
                    ? "in-review"
                    : "finished";
      const staleChecksRevision =
        prHead?.headSha !== undefined &&
        prHead.checksHeadSha !== undefined &&
        prHead.headSha.toLowerCase() !== prHead.checksHeadSha.toLowerCase()
          ? (true as const)
          : undefined;
      const pullRequest =
        prHead !== undefined
          ? {
              repositoryOwner: clampBoundedText(prHead.repositoryOwner, 128),
              repositoryName: clampBoundedText(prHead.repositoryName, 128),
              number: prHead.number,
              state: prHead.state,
              ...(prHead.checks === undefined ? {} : { checks: prHead.checks }),
              ...(prHead.headSha === undefined ? {} : { headSha: prHead.headSha }),
              ...(prHead.checksHeadSha === undefined
                ? {}
                : { checksHeadSha: prHead.checksHeadSha }),
              ...(staleChecksRevision === undefined ? {} : { staleChecksRevision }),
            }
          : undefined;
      const changedFilesCount = evidence?.changedFiles;
      const hasPartialEdits =
        (changedFilesCount !== undefined && changedFilesCount > 0) ||
        (evidence?.committedAhead !== undefined && evidence.committedAhead > 0) ||
        evidence?.committedChanges === true;
      const fallbackReview = fallbackByWorker.get(workerId);
      const selectionReason = optionalBoundedText(
        worker.coordinatorChoice?.why ?? worker.coordinatorChoice?.reason,
        400,
      );
      const strict = this.#ports.isStrict?.(workerId);
      const workerProjectName = clampBoundedText(
        this.#ports.readProject(worker.projectId)?.name ?? project.name,
        160,
      );
      const branchBase = optionalBoundedText(worker.deliveryTarget.proposedBaseBranch, 256);
      const providerName = optionalBoundedText(fact?.providerName, 160);
      const modelName = optionalBoundedText(fact?.label, 256);
      return {
        assignmentId: workerId,
        threadId: worker.id,
        title: clampBoundedText(worker.title, MAX_CHECKOUT_THREAD_TITLE_LENGTH),
        status,
        ...(worker.lifecycle === "archived" ? { archived: true } : {}),
        projectId: worker.projectId,
        projectName: workerProjectName,
        ...(branchBase === undefined ? {} : { branchBase }),
        providerInstanceId: worker.providerInstanceId,
        ...(providerName === undefined ? {} : { providerName }),
        modelId: worker.modelId,
        ...(modelName === undefined ? {} : { modelName }),
        ...(worker.coordinatorChoice?.role === undefined
          ? {}
          : { role: worker.coordinatorChoice.role }),
        ...(selectionReason === undefined ? {} : { selectionReason }),
        accessLevel: worker.executionPolicy,
        ...(strict === undefined ? {} : { strict }),
        ...(worker.coordinatorAfter === undefined
          ? {}
          : { after: worker.coordinatorAfter.map(String) }),
        ...(pendingRequest === undefined ? {} : { pendingRequest }),
        ...(firstTurnNotStarted === undefined
          ? {}
          : { firstTurnNotStarted: clampBoundedText(firstTurnNotStarted, 400) }),
        ...(hasPartialEdits ? { hasPartialEdits: true } : {}),
        ...(changedFilesCount === undefined ? {} : { changedFilesCount }),
        ...(fallbackReview === undefined ? {} : { fallbackReviewId: fallbackReview.fallbackId }),
        ...(pullRequest === undefined ? {} : { pullRequest }),
        createdAt: worker.createdAt,
        updatedAt: worker.updatedAt,
      };
    });

    const stagedInputs: RecordedStagedStartGraphInput[] = stagedHistory.map((item) => {
      const providerId =
        item.approvedProviderInstanceId ??
        (item.call.providerInstanceId === undefined
          ? undefined
          : (item.call.providerInstanceId as ProviderInstanceId));
      const modelId =
        item.approvedModelId ??
        (item.call.modelId === undefined ? undefined : (item.call.modelId as ProviderModelId));
      const fact =
        providerId !== undefined && modelId !== undefined
          ? this.#ports.candidateFacts?.(placeOf(item.projectId), {
              providerInstanceId: providerId,
              modelId,
            })
          : undefined;
      const selectionReason = optionalBoundedText(
        item.approvedChoice?.why ?? item.approvedChoice?.reason ?? item.call.why,
        400,
      );
      const accessLevel = item.approvedExecutionPolicy ?? item.call.level;
      const summary = optionalBoundedText(item.call.prompt, 4_000);
      // A person who declines a blocked assignment has dealt with it. It
      // reads as cancelled from then on, not as a block still to resolve.
      const declined =
        item.approvedFromProposal === true &&
        item.assignmentId !== undefined &&
        item.status !== "dispatched" &&
        this.#ports.readAssignmentProposal?.(item.assignmentId)?.status === "declined";
      const blockReason = optionalBoundedText(
        declined ? "Declined before it started." : item.reason,
        400,
      );
      const branchBase = branchBaseOf(item.projectId);
      const providerName = optionalBoundedText(fact?.providerName, 160);
      const modelName = optionalBoundedText(item.approvedModelName ?? fact?.label, 256);
      return {
        stagedStartId: item.stagedStartId,
        assignmentId: item.assignmentId ?? item.stagedStartId,
        title: clampBoundedText(item.call.title, MAX_CHECKOUT_THREAD_TITLE_LENGTH),
        ...(summary === undefined ? {} : { summary }),
        outcome: declined ? "cancelled" : item.status,
        ...(item.workerThreadId === undefined
          ? {}
          : { workerThreadId: decodeThreadId(item.workerThreadId) }),
        ...(blockReason === undefined ? {} : { blockReason }),
        ...(this.#stagedCapacityWaits.has(item.stagedStartId)
          ? {
              capacityWaitReason: clampBoundedText(
                this.#stagedCapacityWaits.get(item.stagedStartId) ?? "",
                400,
              ),
            }
          : atCapacity
            ? {
                capacityWaitReason: clampBoundedText(
                  `Waiting for worker capacity (${String(openWorkerCount)} of ${String(openLimit)} open workers running).`,
                  400,
                ),
              }
            : {}),
        projectId: placeOf(item.projectId).id,
        projectName: clampBoundedText(placeOf(item.projectId).name, 160),
        ...(branchBase === undefined ? {} : { branchBase }),
        ...(providerId === undefined ? {} : { providerInstanceId: providerId }),
        ...(providerName === undefined ? {} : { providerName }),
        ...(modelId === undefined ? {} : { modelId }),
        ...(modelName === undefined ? {} : { modelName }),
        ...(item.approvedChoice?.role === undefined ? {} : { role: item.approvedChoice.role }),
        ...(selectionReason === undefined ? {} : { selectionReason }),
        ...(accessLevel === undefined ? {} : { accessLevel }),
        after: item.after,
        ...(item.baseFromDependency === true ? { baseFromDependency: true as const } : {}),
        queuedAt: decodeUtcTimestamp(item.queuedAt),
      };
    });

    const proposalInputs: RecordedProposalGraphInput[] = proposalEntries.map(({ proposal }) => {
      const options = proposal.workerOptions;
      const fact =
        options?.providerInstanceId !== undefined && options.modelId !== undefined
          ? this.#ports.candidateFacts?.(placeOf(proposal.projectId), {
              providerInstanceId: options.providerInstanceId,
              modelId: options.modelId,
            })
          : undefined;
      const selectionReason = optionalBoundedText(
        options?.choice?.why ?? options?.choice?.reason,
        400,
      );
      const summary = optionalBoundedText(proposal.intent, 4_000);
      const folder = optionalBoundedText(options?.destinationFolder, 512);
      const branchBase =
        optionalBoundedText(options?.branchBase, 256) ?? branchBaseOf(proposal.projectId);
      const providerName = optionalBoundedText(fact?.providerName, 160);
      const modelName = optionalBoundedText(options?.modelName ?? fact?.label, 256);
      return {
        proposalId: String(proposal.id),
        assignmentId: String(proposal.id),
        title: clampBoundedText(proposal.title, MAX_CHECKOUT_THREAD_TITLE_LENGTH),
        ...(summary === undefined ? {} : { summary }),
        status: proposal.status,
        ...(proposal.held === undefined ? {} : { held: proposal.held }),
        ...(proposal.status === "confirmed" ? { createdThreadId: proposal.createdThreadId } : {}),
        ...(proposal.status === "queued" ? { stagedStartId: proposal.stagedStartId } : {}),
        projectId: proposal.projectId,
        projectName: clampBoundedText(placeOf(proposal.projectId).name, 160),
        ...(folder === undefined ? {} : { folder }),
        ...(branchBase === undefined ? {} : { branchBase }),
        ...(options?.providerInstanceId === undefined
          ? {}
          : { providerInstanceId: options.providerInstanceId }),
        ...(providerName === undefined ? {} : { providerName }),
        ...(options?.modelId === undefined ? {} : { modelId: options.modelId }),
        ...(modelName === undefined ? {} : { modelName }),
        ...(options?.choice?.role === undefined ? {} : { role: options.choice.role }),
        ...(selectionReason === undefined ? {} : { selectionReason }),
        ...(options?.executionPolicy === undefined ? {} : { accessLevel: options.executionPolicy }),
        ...(options?.after === undefined ? {} : { after: options.after }),
        ...(options?.baseFromDependency === true ? { baseFromDependency: true as const } : {}),
        proposedAt: proposal.proposedAt,
      };
    });

    const { nodes, edges } = buildCoordinatorDependencyGraph({
      workers: workerInputs,
      stagedStarts: stagedInputs,
      proposals: proposalInputs,
    });

    const automaticRecords: CoordinatorAutomaticRoutingRecord[] = [
      ...this.#automaticRecordsFor(coordinatorThreadId),
    ];

    // A worker moved to a Project this viewer cannot reach is hidden as a
    // whole: its node, its automatic start record, the conditions that name
    // it, and its share of earlier spend.
    const viewer = options?.canViewProject;
    const ownPlaces = new Set(this.#workProjects(coordinator).map(String));
    const canViewProject =
      viewer === undefined
        ? undefined
        : (projectId: ProjectId) =>
            viewer(projectId) ||
            (viewer(coordinator.projectId) &&
              ownPlaces.has(String(projectId)) &&
              options?.personReads?.(projectId) === true);
    const hiddenWorkerIds = new Set<string>(
      canViewProject === undefined
        ? []
        : allOwnWorkers
            .filter((worker) => !canViewProject(worker.projectId))
            .map((worker) => String(worker.id)),
    );
    const spendWorkers = allOwnWorkers.filter((worker) => !hiddenWorkerIds.has(String(worker.id)));
    const spendByWorker = this.#ports.workerSpend?.(
      spendWorkers.map((worker) => String(worker.id)),
    );
    const earlierSpend = summarizeEarlierSpend(
      spendWorkers.map(
        (worker) => spendByWorker?.get(String(worker.id)) ?? { kind: "unavailable" },
      ),
    );

    const doneWhen = this.#doneWhenEvidenceFor(coordinator, visibleWorkers);

    const snapshot: CoordinatorWorkspaceGraphSnapshot = {
      coordinatorThreadId: coordinator.id,
      projectId: coordinator.projectId,
      startingMode,
      observedAt: decodeUtcTimestamp(new Date(this.#ports.now()).toISOString()),
      earlierSpend,
      nodes: [...nodes],
      edges: [...edges],
      fallbackReviews: [...this.fallbackReviewsOf(coordinatorThreadId)],
      doneWhen,
      automaticRecords,
    };
    return canViewProject === undefined
      ? snapshot
      : redactCoordinatorGraphForViewer(snapshot, canViewProject, hiddenWorkerIds);
  }

  /**
   * Why a person cannot put an existing thread under this coordinator now.
   * Asked for the review and again as it is saved.
   */
  directionRefusal(
    coordinator: ThreadWithCheckout,
    thread: ThreadWithCheckout,
  ): CoordinatorDirectionRefusal | undefined {
    return coordinatorDirectionRefusal({
      coordinator,
      thread,
      projectConversation: this.#ports.isProjectConversation?.(thread) === true,
      planner: this.#isPlanner(thread),
      directed:
        standingDirector(thread, (threadId) => this.#ports.readThread(threadId)) !== undefined,
      modelsShared: this.#modelsShared(coordinator, thread),
    });
  }

  /** The threads a person put under this coordinator. One in the archive can come back. */
  #putUnder(coordinator: ThreadWithCheckout): ReadonlyArray<ThreadWithCheckout> {
    return this.#ports.readThreads().filter((thread) => putUnderCoordinator(thread, coordinator));
  }

  /**
   * What a person's change to the scope, or their Stop, does to work already
   * given out. The preview and the save both ask here. Nothing is written until
   * the save calls `apply`, and nothing runs in between.
   */
  planChange(input: {
    readonly coordinator: ThreadWithCheckout;
    readonly change: CoordinatorChange;
    /** Whether the person's window may read facts of a Project. */
    readonly canRead: (projectId: ProjectId) => boolean;
  }): CoordinatorChangePlan {
    const { coordinator, change, canRead } = input;
    const coordinatorId = String(coordinator.id);
    const openWorkers = this.#openWorkers(coordinator).filter((worker) =>
      isOwnWorker(worker, coordinator),
    );
    let scope: CoordinatorScope | undefined;
    if (change.kind === "scope") {
      scope = nextCoordinatorScope({
        current: coordinator.coordinatorScope,
        places: change.places,
        newEntryId: () => decodeAggregateId(this.#ports.uuid()),
        now: decodeUtcTimestamp(new Date(this.#ports.now()).toISOString()),
        openWorkerProjectIds: openWorkers.map((worker) => String(worker.projectId)),
      });
      const message = this.#scopeRefusal(coordinator, change.places, scope, openWorkers, canRead);
      if (message !== undefined) return { status: "refused", message };
    }
    const keeps = (projectId: string, folderId?: string) =>
      change.kind === "scope" &&
      placesHold(String(coordinator.projectId), change.places, { projectId, folderId });
    const effects: CoordinatorChangeEffect[] = [];
    const add = (
      kind: CoordinatorChangeEffect["kind"],
      projectId: ProjectId | string,
      subjectId: string,
      title: string | undefined,
    ) => {
      const shown = canRead(projectId as ProjectId) ? optionalBoundedText(title, 256) : undefined;
      effects.push({
        kind,
        projectId: projectId as ProjectId,
        subjectId: decodeAggregateId(subjectId),
        ...(shown === undefined ? {} : { title: shown }),
      });
    };
    // A Project already out of scope is not reached a second time.
    const now = new Set(coordinatorScopeProjects(coordinator));
    const leaves = (projectId: string) => now.has(projectId) && !keeps(projectId);
    for (const worker of openWorkers) {
      if (change.kind === "stop" || leaves(String(worker.projectId))) {
        add("worker-goes-on", worker.projectId, String(worker.id), worker.title);
      }
    }
    if (change.kind === "stop") {
      for (const thread of this.#putUnder(coordinator)) {
        add("thread-released", thread.projectId, String(thread.id), thread.title);
      }
    }
    const reason = change.kind === "stop" ? STOPPED_REASON : REMOVED_REASON;
    const writes: Array<(actor: EventActor | undefined) => void> = [];
    for (const item of this.#openStagedFor(coordinatorId)) {
      if (keeps(item.projectId, item.call.workingFolderId)) continue;
      // Work whose worker is made goes on with that worker, and the start
      // records it. A start being made now ends at its last look, unless no
      // scope was there to look at when it began.
      const making = this.#dispatchingStaged.get(item.stagedStartId);
      if (this.#workerMadeForStaged(item, this.#proposalOfStaged(item)) !== undefined) {
        continue;
      }
      if (making?.guarded === false) {
        add("worker-goes-on", item.projectId, making.threadId, item.call.title);
        continue;
      }
      const approved = item.approvedFromProposal === true;
      add(
        approved ? "approval-held" : "start-cancelled",
        item.projectId,
        approved ? (item.assignmentId ?? item.stagedStartId) : item.stagedStartId,
        item.call.title,
      );
      writes.push((actor) => {
        if (making !== undefined) making.overtaken = reason;
        if (this.#returnApproved(item, reason, actor)) return;
        this.#settleStagedStart(coordinatorId, item.stagedStartId, "cancelled", { reason });
      });
    }
    const sweeping = new Set(this.#dispatchingStaged.values());
    const approving = new Set<string>();
    for (const work of this.#beingMade) {
      if (
        work.coordinatorId !== coordinatorId ||
        sweeping.has(work) ||
        keeps(String(work.projectId), work.folderId) ||
        this.#ports.readThread(work.threadId) !== undefined
      ) {
        continue;
      }
      if (!work.guarded) {
        add("worker-goes-on", work.projectId, work.threadId, work.title);
        continue;
      }
      if (work.approved) approving.add(work.subjectId);
      add(
        work.approved ? "approval-held" : "start-cancelled",
        work.projectId,
        work.subjectId,
        work.title,
      );
      writes.push(() => {
        work.overtaken = reason;
      });
    }
    for (const { proposal } of this.#ownProposals(coordinator)) {
      const place = this.#placeOfProposal(proposal);
      const home = String(proposal.projectId) === String(coordinator.projectId);
      if (
        proposal.status !== "pending" ||
        proposal.held !== undefined ||
        proposal.creationAttempt?.status === "creating" ||
        (change.kind === "stop" && home) ||
        (place === "folder-gone"
          ? keeps(String(proposal.projectId))
          : keeps(String(place.projectId), place.folderId))
      ) {
        continue;
      }
      // Listed above while an approval is still finding its place.
      if (!approving.has(String(proposal.id))) {
        add("proposal-held", proposal.projectId, String(proposal.id), proposal.title);
      }
      writes.push((actor) => {
        this.#ports.holdProposal?.(String(proposal.id), reason, actor);
      });
    }
    const items = coordinator.coordinatorDoneWhen?.items ?? [];
    if (change.kind === "stop") {
      if (items.length > 0) {
        add("done-when-cleared", coordinator.projectId, coordinatorId, undefined);
      }
    } else {
      for (const item of items) {
        const worker =
          item.kind === "thread-done"
            ? this.#ports.readThread(String(item.threadId))
            : this.#matchingWorkerPullRequest(coordinator, item)?.worker;
        if (isOwnWorker(worker, coordinator) && leaves(String(worker.projectId))) {
          add("done-when-unmet", worker.projectId, String(worker.id), worker.title);
        }
      }
    }
    const digest = createHash("sha256")
      .update(
        JSON.stringify([
          change,
          effects.map(({ kind, projectId, subjectId }) => [kind, projectId, subjectId]),
        ]),
      )
      .digest("hex");
    return {
      status: "ready",
      scope,
      preview: { kind: "coordinator-change-previewed", digest, effects },
      apply: (actor) => {
        for (const write of writes) write(actor);
      },
    };
  }

  /**
   * Why the person cannot save these places. Only what they add is checked. A
   * place that closed since is refused each time it is used, and it never keeps
   * them from taking another place out.
   */
  #scopeRefusal(
    coordinator: ThreadWithCheckout,
    places: CoordinatorPlaces,
    scope: CoordinatorScope | undefined,
    openWorkers: ReadonlyArray<ThreadWithCheckout>,
    canRead: (projectId: ProjectId) => boolean,
  ): string | undefined {
    const before = coordinatorPlaces(coordinator.coordinatorScope);
    if (places.projectIds.some((id) => String(id) === String(coordinator.projectId))) {
      return "The home Project is always part of the scope.";
    }
    const held = new Set(before.projectIds.map(String));
    const added = places.projectIds.filter((id) => !held.has(String(id)));
    for (const projectId of added) {
      const facts = canRead(projectId) ? this.#scopeProjectFacts(projectId) : undefined;
      const closed = coordinatorProjectClosed(facts);
      if (closed === "project-unavailable") {
        return "Choose an active checkout Project on this computer.";
      }
      if (closed !== undefined) {
        const name = this.#ports.readProject(projectId)?.name ?? "That Project";
        return `${name} keeps agents in other Projects out. Its Project settings can let them in.`;
      }
    }
    const heldFolders = new Set(before.folders.map((folder) => String(folder.folderId)));
    for (const folder of places.folders) {
      const { projectId, folderId } = folder;
      if (!placesHold(String(coordinator.projectId), places, { projectId, folderId })) {
        return "A folder can be chosen only with its Project.";
      }
      if (heldFolders.has(String(folderId))) continue;
      // A folder of a Project the sender may not read is refused as one that is not there.
      const approved = canRead(projectId)
        ? (this.#scopeProjectFacts(projectId)?.approvedFolderIds ?? [])
        : [];
      if (!approved.includes(String(folderId))) {
        return "That folder is not approved in its Project.";
      }
    }
    if (added.length === 0) return undefined;
    // A worker being made now was let through under the old scope, so its
    // model was not checked against the Projects being added.
    if (
      this.#startsInFlight.has(String(coordinator.id)) ||
      [...this.#beingMade].some((work) => work.coordinatorId === String(coordinator.id))
    ) {
      return "A worker is starting now. Try again in a moment.";
    }
    const users = [coordinator, ...openWorkers, ...this.#putUnder(coordinator)];
    const refusal = coordinatorModelRefusal({
      projectIds: coordinatorRuleProjects(
        { ...coordinator, coordinatorScope: scope },
        openWorkers.map((worker) => String(worker.projectId)),
      ),
      models: users.map(modelOf),
      admits: (projectId, model) => this.#projectAdmits(projectId, model),
    });
    if (refusal === undefined) return undefined;
    // The Project that refuses may be one the coordinator already works in, and
    // the model one a worker there runs on. The sender hears of neither unless
    // they may read that Project.
    const refusing = refusal.projectId as ProjectId;
    const name =
      (canRead(refusing) ? this.#ports.readProject(refusing)?.name : undefined) ??
      "a Project this coordinator works in";
    const shown = users.some(
      (thread) =>
        isDeepStrictEqual(modelOf(thread), refusal.model) &&
        (thread === coordinator || canRead(thread.projectId)),
    );
    if (!shown) {
      return `The provider rule of ${name} does not allow a model that one of this coordinator's threads uses. Every model must be allowed in all of its Projects.`;
    }
    const home = this.#ports.readProject(coordinator.projectId);
    const modelId = String(refusal.model.modelId);
    const label =
      home === undefined
        ? undefined
        : this.#ports.candidateFacts?.(home, {
            providerInstanceId: refusal.model.providerInstanceId as ProviderInstanceId,
            modelId: refusal.model.modelId as ProviderModelId,
          }).label;
    const model = label === undefined || label === modelId ? readableModelId(modelId) : label;
    return `The provider rule of ${name} does not allow ${model}, which this coordinator or one of the threads it directs uses. Every model must be allowed in all of its Projects.`;
  }

  /**
   * Why a thread cannot count toward a done-when condition from where it is:
   * nothing at home, and in another Project only the coordinator's own worker
   * counts, while a person keeps that Project in scope and it is open.
   */
  #doneWhenPlace(
    coordinator: ThreadWithCheckout,
    thread: ThreadWithCheckout,
  ): "missing" | "outside" | "closed" | undefined {
    if (String(thread.projectId) === String(coordinator.projectId)) return undefined;
    if (!isOwnWorker(thread, coordinator)) return "missing";
    if (!coordinatorScopeProjects(coordinator).includes(String(thread.projectId))) return "outside";
    return this.#workerInReach(coordinator, thread) ? undefined : "closed";
  }

  /** The own worker a pull request belongs to; one that can count comes before one that cannot. */
  #matchingWorkerPullRequest(
    coordinator: ThreadWithCheckout,
    target: {
      readonly repositoryOwner: string;
      readonly repositoryName: string;
      readonly number: number;
    },
  ) {
    if (this.#ports.workerPullRequestHead === undefined) return undefined;
    let shut:
      | {
          readonly worker: ThreadWithCheckout;
          readonly pullRequest: undefined;
          readonly blocked: "outside" | "closed";
        }
      | undefined;
    for (const thread of this.#ports.readThreads()) {
      if (!isDirectedBy(thread, coordinator)) continue;
      const pr = this.#ports.workerPullRequestHead(String(thread.id));
      if (
        pr !== undefined &&
        pr.repositoryOwner.toLowerCase() === target.repositoryOwner.toLowerCase() &&
        pr.repositoryName.toLowerCase() === target.repositoryName.toLowerCase() &&
        pr.number === target.number
      ) {
        const place = this.#doneWhenPlace(coordinator, thread);
        if (place === undefined) return { worker: thread, pullRequest: pr, blocked: undefined };
        if (place !== "missing") {
          shut ??= { worker: thread, pullRequest: undefined, blocked: place };
        }
      }
    }
    return shut;
  }

  #doneWhenEvidenceFor(
    coordinator: ThreadWithCheckout,
    workers: ReadonlyArray<ThreadWithCheckout>,
  ): Array<CoordinatorDoneWhenConditionEvidence> {
    const condition = coordinator.coordinatorDoneWhen;
    if (condition === undefined) return [];
    // The host recorded the whole condition as met and checks it no more.
    // The forge reads it was met on live in memory, so a restart drops them
    // and none is made again. An item with no read left shows the recorded
    // outcome, where "not read yet" would stay unmet for good.
    const tracker = this.#doneWhenTrackers.get(String(coordinator.id));
    const recordedMet =
      tracker?.schedule.status === "satisfied" &&
      tracker.conditionKey === coordinatorDoneWhenKey(condition);
    const results: CoordinatorDoneWhenConditionEvidence[] = [];
    for (const item of condition.items) {
      const itemKey = clampBoundedText(coordinatorDoneWhenItemKey(item), 256);
      if (item.kind === "thread-done") {
        const targetId = String(item.threadId);
        const found = this.#ports.readThread(targetId);
        // A condition reads a thread in the coordinator's Project, and its own
        // workers in the other Projects in scope. A thread anywhere else, or
        // in a Project closed to the coordinator, never counts: its title and
        // its pending request belong to that Project and are not shown here.
        const place = found === undefined ? undefined : this.#doneWhenPlace(coordinator, found);
        const worker = place === undefined ? found : undefined;
        const settled =
          worker !== undefined &&
          (worker.completedAt !== undefined || worker.markedDoneAt !== undefined);
        const pending =
          worker === undefined ? undefined : this.#ports.workerPendingRequests?.(targetId)?.[0];
        const statusReason = clampBoundedText(
          place !== undefined
            ? DONE_WHEN_PLACE_REASON[place]
            : worker === undefined
              ? "Thread was not found."
              : worker.lifecycle === "archived" && !settled
                ? "Thread was archived before settling."
                : settled
                  ? "Settled by this computer."
                  : pending !== undefined
                    ? `Waiting on request (${clampBoundedText(pending.summary, 362)}) before settling.`
                    : "Not settled yet; stays open until this computer accepts settlement.",
          400,
        );
        results.push({
          itemKey,
          kind: "thread-done",
          label: clampBoundedText(worker?.title ?? `Thread ${targetId}`, 256),
          met: settled,
          statusReason,
          ...(worker === undefined && (found === undefined || place === "missing")
            ? {}
            : { workerThreadId: decodeThreadId(targetId) }),
          ...(pending === undefined
            ? {}
            : { pendingRequestKey: clampBoundedText(pending.requestKey, 256) }),
          settled,
        });
        continue;
      }
      const prLabel = `${item.repositoryOwner}/${item.repositoryName}#${String(item.number)}`;
      const prKey = coordinatorDoneWhenPullRequestKey(
        item.repositoryOwner,
        item.repositoryName,
        item.number,
      );
      const recorded = this.#lastObservedPullRequests.get(`${String(coordinator.id)}:${prKey}`);
      const matchingWorker = workers.find((worker) => {
        const pr = this.#ports.workerPullRequestHead?.(String(worker.id));
        return (
          pr !== undefined &&
          pr.repositoryOwner.toLowerCase() === item.repositoryOwner.toLowerCase() &&
          pr.repositoryName.toLowerCase() === item.repositoryName.toLowerCase() &&
          pr.number === item.number
        );
      });
      const workerPr =
        matchingWorker === undefined
          ? undefined
          : this.#ports.workerPullRequestHead?.(String(matchingWorker.id));
      if (recordedMet && recorded === undefined) {
        results.push({
          itemKey,
          kind: item.kind,
          label: clampBoundedText(
            item.kind === "pull-request-merged"
              ? `Pull request ${prLabel} merged`
              : `Required checks on ${prLabel}`,
            256,
          ),
          met: true,
          statusReason:
            item.kind === "pull-request-merged"
              ? "Pull request was merged when this condition was met."
              : "Required checks passed when this condition was met.",
          ...(matchingWorker === undefined ? {} : { workerThreadId: matchingWorker.id }),
          repositoryOwner: clampBoundedText(item.repositoryOwner, 128),
          repositoryName: clampBoundedText(item.repositoryName, 128),
          pullRequestNumber: item.number,
        });
        continue;
      }
      const blocked = this.#matchingWorkerPullRequest(coordinator, item);
      if (!recordedMet && blocked?.blocked !== undefined) {
        results.push({
          itemKey,
          kind: item.kind,
          label: clampBoundedText(
            item.kind === "pull-request-merged"
              ? `Pull request ${prLabel} merged`
              : `Required checks on ${prLabel}`,
            256,
          ),
          met: false,
          statusReason: DONE_WHEN_PLACE_REASON[blocked.blocked],
          workerThreadId: blocked.worker.id,
          repositoryOwner: clampBoundedText(item.repositoryOwner, 128),
          repositoryName: clampBoundedText(item.repositoryName, 128),
          pullRequestNumber: item.number,
        });
        continue;
      }
      // Honor an explicit unavailable forge observation instead of falling back
      // to cached worker PR checks until new verified forge evidence arrives.
      if (recorded?.status === "unavailable") {
        const expectedHeadSha = workerPr?.headSha ?? recorded.workerHeadSha;
        results.push({
          itemKey,
          kind: item.kind,
          label: clampBoundedText(
            item.kind === "pull-request-merged"
              ? `Pull request ${prLabel} merged`
              : `Required checks on ${prLabel}`,
            256,
          ),
          met: false,
          statusReason: clampBoundedText(
            item.kind === "pull-request-merged"
              ? "Pull request status is unavailable and could not be verified from the forge."
              : "Required checks are unavailable and could not be verified from the forge.",
            400,
          ),
          ...(matchingWorker === undefined ? {} : { workerThreadId: matchingWorker.id }),
          repositoryOwner: clampBoundedText(item.repositoryOwner, 128),
          repositoryName: clampBoundedText(item.repositoryName, 128),
          pullRequestNumber: item.number,
          ...(expectedHeadSha === undefined
            ? {}
            : { expectedHeadSha: clampBoundedText(expectedHeadSha, 64) }),
        });
        continue;
      }
      const liveObserved = recorded?.fact;
      // The saved pull request row never supplies a required-checks verdict:
      // it counts every check, required or not. It shows two things only.
      // A head that moved since the forge read makes that read stale. And
      // its state is a fact, so a pull request that has since merged or
      // closed reads as such.
      const workerHeadChangedSinceObserved =
        workerPr?.headSha !== undefined &&
        recorded !== undefined &&
        recorded.workerHeadSha?.toLowerCase() !== workerPr.headSha.toLowerCase() &&
        liveObserved?.headSha?.toLowerCase() !== workerPr.headSha.toLowerCase();
      const workerStateChangedSinceObserved =
        workerPr !== undefined &&
        recorded !== undefined &&
        ((recorded.workerState !== undefined && recorded.workerState !== workerPr.state) ||
          (recorded.workerState === undefined &&
            liveObserved !== undefined &&
            liveObserved.state === "open" &&
            (workerPr.state === "merged" || workerPr.state === "closed")));
      const observedState =
        workerPr !== undefined && (liveObserved === undefined || workerStateChangedSinceObserved)
          ? workerPr.state
          : liveObserved?.state;
      const observedHeadSha = workerHeadChangedSinceObserved
        ? workerPr.headSha
        : liveObserved?.headSha;
      const observedChecksHeadSha = liveObserved?.checksHeadSha;
      if (item.kind === "pull-request-merged") {
        const met = observedState === "merged";
        results.push({
          itemKey,
          kind: item.kind,
          label: clampBoundedText(`Pull request ${prLabel} merged`, 256),
          met,
          statusReason: clampBoundedText(
            observedState === undefined
              ? "Pull request status has not been observed yet."
              : met
                ? "Pull request is merged."
                : observedState === "closed"
                  ? "Pull request is closed without merging."
                  : "Pull request is still open.",
            400,
          ),
          ...(matchingWorker === undefined ? {} : { workerThreadId: matchingWorker.id }),
          repositoryOwner: clampBoundedText(item.repositoryOwner, 128),
          repositoryName: clampBoundedText(item.repositoryName, 128),
          pullRequestNumber: item.number,
          ...(observedHeadSha === undefined ? {} : { expectedHeadSha: observedHeadSha }),
        });
        continue;
      }
      const checkMatch =
        liveObserved === undefined
          ? {
              status: "unavailable" as const,
              met: false as const,
              reason: "Required checks have not been read from the forge yet.",
            }
          : matchPullRequestCheckEvidence({
              expected: {
                repositoryOwner: item.repositoryOwner,
                repositoryName: item.repositoryName,
                number: item.number,
                ...(observedHeadSha === undefined ? {} : { headSha: observedHeadSha }),
              },
              observed: {
                ...(liveObserved.repositoryOwner === undefined
                  ? {}
                  : { repositoryOwner: liveObserved.repositoryOwner }),
                ...(liveObserved.repositoryName === undefined
                  ? {}
                  : { repositoryName: liveObserved.repositoryName }),
                ...(liveObserved.number === undefined ? {} : { number: liveObserved.number }),
                ...(liveObserved.headSha === undefined ? {} : { headSha: liveObserved.headSha }),
                ...(liveObserved.checksHeadSha === undefined
                  ? {}
                  : { checksHeadSha: liveObserved.checksHeadSha }),
                ...(liveObserved.requiredChecks === undefined
                  ? {}
                  : { requiredChecks: liveObserved.requiredChecks }),
              },
            });
      results.push({
        itemKey,
        kind: item.kind,
        label: clampBoundedText(`Required checks on ${prLabel}`, 256),
        met: checkMatch.met,
        statusReason: clampBoundedText(
          checkMatch.status === "matched"
            ? checkMatch.checks === "green"
              ? "Required checks passed on the current revision."
              : checkMatch.checks === "failing"
                ? "Required checks are failing on the current revision."
                : "Required checks are pending on the current revision."
            : checkMatch.reason,
          400,
        ),
        ...(matchingWorker === undefined ? {} : { workerThreadId: matchingWorker.id }),
        repositoryOwner: clampBoundedText(item.repositoryOwner, 128),
        repositoryName: clampBoundedText(item.repositoryName, 128),
        pullRequestNumber: item.number,
        ...(observedHeadSha === undefined ? {} : { expectedHeadSha: observedHeadSha }),
        ...(observedChecksHeadSha === undefined ? {} : { observedHeadSha: observedChecksHeadSha }),
        ...(checkMatch.status === "stale-revision" ? { staleRevision: true as const } : {}),
      });
    }
    return results;
  }

  /**
   * A coordinator's running worker whose model just stopped on a usage limit
   * or an outage carries on with the next model of its role, when the role's
   * **Continue on the fallback if the model stops** box allows it
   * (docs/design/coordinator-threads.md, Running workers). The person's
   * fallback list is their consent; it never applies to a thread a person
   * started, a coordinator, a thread put away, marked Done, snoozed or
   * archived, one a person moved to a model of their own, or one with the
   * person's own usage-limit hand-off. The move is the ordinary provider
   * change, made as the host and recorded with `continued-on-fallback`;
   * the work then continues with one host turn under the ordinary
   * admission, which tells the model it was moved. The walk only goes
   * forward ({@link nextWorkerFallback}), so a worker moves through its list
   * at most once; with nothing left it pauses as before.
   *
   * `availability` is what the failed request said; without it, a stop
   * counts only while the host's own facts hold the account at its limit
   * (a plan-usage reading or an earlier request's limit signal).
   */
  async continueOnFallback(
    workerId: string,
    availability: WorkerStop | undefined,
    stopped: {
      readonly operationId: string;
      readonly providerInstanceId: string;
      readonly modelId: string;
    },
  ): Promise<"continued" | "stays"> {
    const worker = this.#ports.readThread(workerId);
    const choice = worker?.coordinatorChoice;
    if (
      worker === undefined ||
      choice === undefined ||
      worker.coordinatorThreadId === undefined ||
      worker.coordinator === true ||
      this.#isPlanner(worker) ||
      worker.lifecycle !== "active" ||
      worker.completedAt !== undefined ||
      worker.markedDoneAt !== undefined ||
      worker.snooze !== undefined ||
      // The person's own per-thread hand-off decides this thread's limits.
      worker.usageLimitHandoff !== undefined
    ) {
      return "stays";
    }
    // Only the turn that stopped, on the model it ran on: a turn a person
    // started since, or a model anyone picked since, owns the next step.
    const operationId = stopped.operationId;
    const { state, latestTurn } = this.#ports.threadActivity(workerId);
    if (
      latestTurn?.id !== operationId ||
      String(worker.providerInstanceId) !== stopped.providerInstanceId ||
      String(worker.modelId) !== stopped.modelId ||
      state === "working" ||
      this.#continuedStops.has(operationId)
    ) {
      return "stays";
    }
    // A first turn that failed before any work is still the start; the
    // first-request watch moves it.
    const watch = this.#firstTurns.get(workerId);
    if (
      watch?.operationId === operationId &&
      this.#ports.firstTurnFailedBeforeWork?.(workerId, operationId) === true
    ) {
      return "stays";
    }
    const coordinator = this.#ports.readThread(String(worker.coordinatorThreadId));
    const project = this.#ports.readProject(worker.projectId);
    const roles = this.#rolesFor(worker);
    if (
      coordinator === undefined ||
      !this.#readsAsCoordinator(coordinator) ||
      project === undefined ||
      roles === undefined ||
      this.#ports.moveWorkerToModel === undefined
    ) {
      return "stays";
    }
    const failed = this.#ports.candidateFacts?.(project, worker);
    const stop: WorkerStop | undefined =
      availability ?? (failed?.usageLimit === undefined ? undefined : "usage-limit");
    if (stop === undefined) return "stays";
    this.#continuedStops.add(operationId);
    if (this.#continuedStops.size > MAX_REMEMBERED_STOPS) {
      const oldest = this.#continuedStops.values().next().value;
      if (oldest !== undefined) this.#continuedStops.delete(oldest);
    }
    const failedProvider = String(worker.providerInstanceId);
    if (stop === "down") this.#ports.markProviderDown?.(failedProvider);
    // The model that stopped is out for this move; its siblings on the same
    // account are judged by the host's own facts (the marks its failure
    // left, the plan-usage reading), since some limits are per model.
    const next = nextWorkerFallback(
      roles,
      this.#choiceFacts(coordinator, project, roles, [candidateKey(worker)]),
      { current: worker, choice },
    );
    if (next.kind !== "continue") return "stays";
    const fromName = failed?.label ?? String(worker.modelId);
    const fromAccount = failed?.providerName ?? failedProvider;
    const to = this.#ports.candidateFacts?.(project, next.candidate);
    const toName = to?.label ?? String(next.candidate.modelId);
    const toAccount = to?.providerName ?? String(next.candidate.providerInstanceId);
    const reason = `${fromName} (${fromAccount}) ${
      stop === "usage-limit" ? "at usage limit" : "unavailable"
    }; continued on ${toName} (${toAccount})`;
    const nextChoice: CoordinatorWorkerChoice = {
      role: next.role,
      rank: next.rank,
      reason: reason.slice(0, 400).trim(),
      ...(choice.why === undefined ? {} : { why: choice.why }),
      ...(choice.needsImages === true ? { needsImages: true as const } : {}),
      ...(choice.reviewedProviderKind === undefined
        ? {}
        : { reviewedProviderKind: choice.reviewedProviderKind }),
      move: "continued-on-fallback",
    };
    const moved = await this.#ports.moveWorkerToModel(worker, next.candidate, nextChoice);
    if (moved !== "moved") return "stays";
    this.#firstTurns.delete(workerId);
    const prompt = continuedOnFallbackPrompt({
      from: fromName,
      fromAccount,
      to: toName,
      toAccount,
      stop,
    });
    const turn = await this.#ports.startHostTurn(
      worker.id,
      prompt,
      { kind: "wake" },
      this.#ports.scopeOriginOfTurn?.(operationId),
    );
    if (turn.status === "started") {
      this.#ports.counts.recordHostTurn(workerId, {
        operationId: turn.operationId,
        hop: this.#ports.counts.hostTurn(workerId)?.hop ?? 0,
      });
    }
    // The coordinator hears of the move whether the continuing turn was
    // admitted or refused; a refusal leaves the worker idle on its new model.
    const coordinatorId = String(coordinator.id);
    const pending = this.#notices.get(coordinatorId) ?? new Map<string, PendingNotice>();
    const notice: PendingNotice = {
      state: "continued-on-fallback",
      at: new Date(this.#ports.now()).toISOString(),
      workerThreadId: workerId,
    };
    pending.set(continuedNoticeKey(workerId), notice);
    this.#notices.set(coordinatorId, pending);
    const wake: OwedWorkerWake = {
      worker: workerId,
      hop: this.#hopFrom(workerId),
      notice,
      scopeOrigin: this.#ports.scopeOriginOfTurn?.(operationId),
    };
    if (!this.#wakeWouldTell(wake, coordinator)) return "continued";
    this.#owedWakes.owe(coordinatorId, workerId, wake);
    await this.#wakeForWorker(coordinatorId, wake);
    return "continued";
  }

  /**
   * Whether a change still holds. The worker may have moved to another Project
   * while the coordinator worked or a refresh ran, and one that works again has
   * nothing to say until it stops. That it moved to another model is news while
   * it works on.
   */
  #stillNews({ notice, worker }: OwedWorkerWake, coordinator: ThreadWithCheckout): boolean {
    if (notice === undefined) return true;
    const thread = this.#ports.readThread(worker);
    return (
      isDirectedBy(thread, coordinator) &&
      this.#wakeAllowed(notice) &&
      (notice.state === "continued-on-fallback" || this.#workerActivity(thread).state !== "working")
    );
  }

  /**
   * Whether the coordinator's turn could hear of the change the wake is for. A
   * change in another Project that no turn or person with the scope caused is
   * told in its next turn that holds it, and wakes nobody.
   */
  #wakeWouldTell(
    { worker, notice, scopeOrigin }: OwedWorkerWake,
    coordinator: ThreadWithCheckout,
  ): boolean {
    return (
      notice === undefined ||
      String(this.#ports.readThread(worker)?.projectId) === String(coordinator.projectId) ||
      this.#originStands(scopeOrigin)
    );
  }

  /**
   * What a thread's change, request or message may set off in its coordinator:
   * a wake, and with it the origin of the turn it came from. A worker's always
   * may. For a thread a person put there, waking is that person's choice. A
   * turn from before the direction lends its origin to nothing, and it wakes
   * the coordinator only if the person started it.
   */
  #setsOff(
    thread: ThreadWithCheckout,
    turnId: string | undefined = this.#ports.threadActivity(thread.id).latestTurn?.id,
  ): { readonly wake: boolean; readonly origin: boolean } {
    const direction = chosenDirection(thread);
    if (direction === undefined) return { wake: true, origin: true };
    const wake = direction.wake === true;
    if (settledByAct(thread)) {
      const since = underDirection(thread, String(thread.completedAt));
      return { wake: wake && since, origin: since };
    }
    const began = turnId === undefined ? undefined : this.#ports.turnBegan?.(turnId);
    if (began !== undefined && underDirection(thread, began.at)) return { wake, origin: true };
    return { wake: wake && began?.byPerson === true, origin: false };
  }

  /** Whether a worker's change may wake now: a person may have ended the direction, or its wakes. */
  #wakeAllowed({ workerThreadId, at }: PendingNotice): boolean {
    const worker = this.#ports.readThread(workerThreadId);
    const direction = chosenDirection(worker);
    return direction === undefined || (direction.wake === true && underDirection(worker, at));
  }

  /** Whether work of this origin holds the scope now. Its device may have lost Full since. */
  #originStands(origin: CoordinatorScopeOrigin | undefined): boolean {
    return origin !== undefined && this.#ports.scopeOriginStands?.(origin) === true;
  }

  /**
   * Where a worker's change came from: the person or agent that settled it, or
   * the turn it is in now. What the host settles by itself follows that turn.
   */
  #originOfChange(
    worker: ThreadWithCheckout,
    turnId: string | undefined,
  ): CoordinatorScopeOrigin | undefined {
    if (settledByAct(worker))
      return this.#recordedOrigin(String(worker.id), "settled", String(worker.completedAt));
    return turnId === undefined ? undefined : this.#ports.scopeOriginOfTurn?.(turnId);
  }

  #originOfStaged(item: QueuedCoordinatorStart): CoordinatorScopeOrigin | undefined {
    return this.#recordedOrigin(item.coordinatorThreadId, "staged-start", item.stagedStartId);
  }

  #recordedOrigin(
    threadId: string,
    subject: ScopedWork["subject"],
    id: string,
  ): CoordinatorScopeOrigin | undefined {
    return this.#ports.scopeOrigins?.read(threadId, { subject, id });
  }

  #recordOrigin(
    threadId: string,
    subject: ScopedWork["subject"],
    id: string,
    origin: CoordinatorScopeOrigin | undefined,
  ): void {
    this.#ports.scopeOrigins?.record(threadId, { subject, id }, origin);
  }

  #noticeInReach(workerId: string, coordinator: ThreadWithCheckout): boolean {
    const worker = this.#ports.readThread(workerId);
    return isDirectedBy(worker, coordinator) && this.#workerInReach(coordinator, worker);
  }

  /** Wakes a coordinator for a worker's change; one that cannot be woken now is still owed the wake. */
  async #wakeForWorker(coordinatorId: string, wake: OwedWorkerWake): Promise<void> {
    const { worker, hop, ...change } = wake;
    await this.#maybeWake(coordinatorId, worker, hop, { kind: "notice", ...change }, () =>
      this.#owedWakes.settle(coordinatorId),
    ).catch((error: unknown) => this.#ports.onError?.("A wake turn failed to start.", error));
  }

  /** The worker a wake's line in the transcript names, and how many more the turn also hears of. */
  #wokenBy(
    coordinatorId: string,
    threadId: string,
    { notice, linked }: Pick<OwedWorkerWake, "notice" | "linked">,
  ): WorkerWake | undefined {
    const others = this.#owedWakes
      .owedTo(coordinatorId)
      .filter(({ worker }) => worker !== threadId).length;
    if (notice !== undefined) return workerWake({ threadId, ...notice, others });
    return linked && workerWake({ ...linked, linked, others });
  }

  async #maybeWake(
    recipientId: string,
    senderId: string,
    hop: number,
    cause: { readonly scopeOrigin?: CoordinatorScopeOrigin | undefined } & (
      | { readonly kind: "message" }
      | (Pick<OwedWorkerWake, "notice" | "linked"> & {
          readonly kind: "notice";
          readonly playbook?: true;
        })
      | { readonly kind: "done-when"; readonly unmet: ReadonlyArray<string> }
    ),
    onWake?: () => void,
  ): Promise<void> {
    if (this.#waking.has(recipientId)) return;
    const recipient = this.#ports.readThread(recipientId);
    if (recipient === undefined || recipient.lifecycle === "archived") return;
    if (
      cause.kind === "notice" &&
      cause.notice !== undefined &&
      (!this.#readsAsCoordinator(recipient) ||
        !this.#noticeInReach(cause.notice.workerThreadId, recipient) ||
        !this.#wakeAllowed(cause.notice))
    )
      return;
    if (
      cause.kind === "message" &&
      (this.coordinatorReach(senderId, recipientId) === "closed" ||
        this.#wakesWithheld(senderId, recipientId))
    )
      return;
    const now = this.#ports.now();
    const decision = decideMessageWake({
      recipient: {
        messageWake: recipient.messageWake === true,
        coordinatorThreadId: this.#wakingCoordinator(recipient, senderId),
        coordinatorWakeOff: recipient.coordinatorWakeOff === true,
        idle: this.#idle(recipient),
      },
      senderThreadId: senderId,
      hop,
      // A playbook run's own change is not an agent answering an agent, and a
      // run is finite, so the rounds do not apply; the hourly bound does.
      countsRounds: !(cause.kind === "notice" && cause.playbook === true),
      wakeTurnRunning: false,
      wakeTurnsInLastHour: this.#ports.counts.wakesSince(recipientId, now - HOUR_MS),
      bounds: this.#boundsFor(recipient),
      defaults: this.#ports.messageWakeDefaults?.(),
    });
    if (decision.status !== "wake") return;
    const worker =
      cause.kind === "notice" ? this.#wokenBy(recipientId, senderId, cause) : undefined;
    onWake?.();
    this.#ports.counts.recordWake(recipientId, now);
    const wakeId = this.#ports.uuid();
    // Journaled before the turn starts, so a host that stops in between
    // leaves an open wake its next start continues or holds.
    this.#ports.wakes?.decided(recipientId, {
      wakeId,
      cause: cause.kind,
      senderThreadId: senderId,
      hop,
      ...(cause.kind === "notice" && cause.notice !== undefined ? { notice: cause.notice } : {}),
      ...(cause.kind === "done-when" && cause.unmet.length > 0 ? { unmet: cause.unmet } : {}),
      ...(cause.scopeOrigin === undefined ? {} : { coordinatorScopeOrigin: cause.scopeOrigin }),
    });
    await this.#startWakeTurn(recipient.id, wakeId, senderId, hop, cause.kind, {
      unmet: cause.kind === "done-when" ? cause.unmet : undefined,
      worker,
      scopeOrigin: cause.scopeOrigin,
    });
  }

  /**
   * The coordinator that may wake a thread without the thread's own switch, if
   * the sender is a coordinator now. A worker keeps its lineage as history
   * after its coordinator stops. A thread a person put under one is woken only
   * where the person chose that too.
   */
  #wakingCoordinator(recipient: ThreadWithCheckout, senderId: string): string | undefined {
    if (!this.isCoordinator(senderId)) return undefined;
    const direction = chosenDirection(recipient);
    return direction === undefined || direction.wake === true ? directorOf(recipient) : undefined;
  }

  /**
   * Whether a person put one of the two threads under the other and did not
   * let them wake each other. That holds whatever a thread's own switch says.
   */
  #wakesWithheld(oneId: string, otherId: string): boolean {
    const under = (threadId: string, coordinatorId: string) => {
      const direction = chosenDirection(this.#ports.readThread(threadId));
      return (
        direction !== undefined &&
        String(direction.coordinatorThreadId) === coordinatorId &&
        direction.wake !== true
      );
    };
    return under(oneId, otherId) || under(otherId, oneId);
  }

  /** Whether one of the two threads directs the other now. */
  joins(oneId: string, otherId: string): boolean {
    const one = this.#ports.readThread(oneId);
    const other = this.#ports.readThread(otherId);
    if (one === undefined || other === undefined) return false;
    return (
      (isDirectedBy(one, other) && this.#readsAsCoordinator(other)) ||
      (isDirectedBy(other, one) && this.#readsAsCoordinator(one))
    );
  }

  async #startWakeTurn(
    recipientId: ThreadId,
    wakeId: string,
    senderId: string,
    hop: number,
    cause: "message" | "notice" | "done-when",
    about: {
      readonly unmet?: ReadonlyArray<string> | undefined;
      readonly worker?: WorkerWake | undefined;
      readonly scopeOrigin: CoordinatorScopeOrigin | undefined;
    },
  ): Promise<
    { readonly status: "started" } | { readonly status: "refused"; readonly message: string }
  > {
    const prompt =
      cause === "message"
        ? agentThreadMessageWakePrompt(senderId)
        : cause === "done-when"
          ? coordinatorDoneWhenWakePrompt(about.unmet ?? [])
          : String(recipientId) === senderId
            ? `Octant started this turn because one of your playbook runs or staged starts changed; this turn's context says which.`
            : `Octant started this turn because one of your workers changed state; the roster in this turn's context says which.`;
    let turn: Awaited<ReturnType<CoordinatorServicePorts["startHostTurn"]>>;
    this.#waking.set(String(recipientId), hop);
    try {
      turn = await this.#ports.startHostTurn(
        recipientId,
        prompt,
        cause === "message"
          ? { kind: "wake", threadId: senderId, textNotKept: true }
          : { kind: "wake", ...(about.worker === undefined ? {} : { worker: about.worker }) },
        // A message from a thread that is no worker of its wakes a coordinator
        // too, but such a turn is not its own work and holds no scope.
        cause !== "message" || this.joins(senderId, String(recipientId))
          ? about.scopeOrigin
          : undefined,
      );
    } catch (error) {
      this.#ports.wakes?.settled(String(recipientId), { wakeId, outcome: "dropped" });
      throw error;
    } finally {
      this.#waking.delete(String(recipientId));
    }
    if (turn.status === "started") {
      this.#ports.counts.recordHostTurn(String(recipientId), {
        operationId: turn.operationId,
        hop,
      });
    }
    this.#ports.wakes?.settled(String(recipientId), {
      wakeId,
      outcome: turn.status === "started" ? "started" : "dropped",
    });
    return turn.status === "started" ? { status: "started" } : turn;
  }

  /**
   * Starts the turn of a wake the previous host decided but never started.
   * The wake was counted against the hourly bound when it was decided, so the
   * bound is not charged again; the recipient's switches and idleness are
   * read as they are now. A thread that is not idle already has a turn (a
   * person's, or its own restart continuation), so the wake is dropped
   * rather than run beside it: that turn reads the same messages and roster.
   */
  async continueWakeAfterRestart(
    wake: OpenCoordinatorWake,
  ): Promise<
    | { readonly kind: "dispatched" }
    | { readonly kind: "superseded" }
    | { readonly kind: "refused"; readonly detail: string }
  > {
    const recipient = this.#ports.readThread(wake.threadId);
    const decision =
      recipient === undefined || recipient.lifecycle === "archived"
        ? undefined
        : decideMessageWake({
            recipient: {
              messageWake: recipient.messageWake === true,
              coordinatorThreadId: this.#wakingCoordinator(recipient, wake.senderThreadId),
              coordinatorWakeOff: recipient.coordinatorWakeOff === true,
              idle: this.#idle(recipient),
            },
            senderThreadId: wake.senderThreadId,
            hop: wake.hop,
            wakeTurnRunning: false,
            wakeTurnsInLastHour: 0,
            bounds: this.#boundsFor(recipient),
            defaults: this.#ports.messageWakeDefaults?.(),
          });
    if (
      recipient === undefined ||
      decision?.status !== "wake" ||
      (wake.cause === "message" &&
        (this.coordinatorReach(wake.senderThreadId, wake.threadId) === "closed" ||
          this.#wakesWithheld(wake.senderThreadId, wake.threadId))) ||
      (wake.notice !== undefined &&
        (wake.notice.workerThreadId !== wake.senderThreadId ||
          !this.#readsAsCoordinator(recipient) ||
          !this.#noticeInReach(wake.notice.workerThreadId, recipient) ||
          !this.#wakeAllowed(wake.notice))) ||
      (wake.cause === "done-when" &&
        (recipient.coordinator !== true || recipient.coordinatorDoneWhen === undefined))
    ) {
      this.#ports.wakes?.settled(wake.threadId, { wakeId: wake.wakeId, outcome: "dropped" });
      return { kind: "superseded" };
    }
    if (wake.notice !== undefined) {
      const pending = this.#notices.get(wake.threadId) ?? new Map<string, PendingNotice>();
      pending.set(noticeKey(wake.notice), wake.notice);
      this.#notices.set(wake.threadId, pending);
    }
    let unmetForTurn = wake.unmet;
    if (wake.cause === "done-when") {
      const condition = recipient.coordinatorDoneWhen;
      if (condition === undefined) {
        this.#ports.wakes?.settled(wake.threadId, { wakeId: wake.wakeId, outcome: "dropped" });
        return { kind: "superseded" };
      }
      const conditionKey = coordinatorDoneWhenKey(condition);
      const evaluation = await this.#evaluateDoneWhen(recipient, condition);
      const fresh = this.#ports.readThread(wake.threadId);
      if (
        fresh === undefined ||
        fresh.coordinator !== true ||
        fresh.lifecycle !== "active" ||
        fresh.coordinatorDoneWhen === undefined ||
        coordinatorDoneWhenKey(fresh.coordinatorDoneWhen) !== conditionKey
      ) {
        this.#ports.wakes?.settled(wake.threadId, { wakeId: wake.wakeId, outcome: "dropped" });
        return { kind: "superseded" };
      }
      const nextSchedule = nextCoordinatorDoneWhenCheck({
        now: this.#ports.now(),
        evaluation,
        ...(this.#ports.doneWhenSchedule === undefined
          ? {}
          : {
              initialDelayMs: this.#ports.doneWhenSchedule.initialDelayMs,
              maxDelayMs: this.#ports.doneWhenSchedule.maxDelayMs,
            }),
      });
      this.#doneWhenTrackers.set(wake.threadId, { conditionKey, schedule: nextSchedule });
      if (evaluation.status === "met") {
        this.#doneWhenUnmet.delete(wake.threadId);
        this.#markPersistedDoneWhenSatisfied(wake.threadId, conditionKey);
        this.#ports.wakes?.settled(wake.threadId, { wakeId: wake.wakeId, outcome: "dropped" });
        return { kind: "superseded" };
      }
      // Re-check wake eligibility after the async evaluation: the person may
      // have turned off messageWake, lowered rounds, or started a turn meanwhile.
      const freshDecision = decideMessageWake({
        recipient: {
          messageWake: fresh.messageWake === true,
          coordinatorThreadId: undefined,
          coordinatorWakeOff: fresh.coordinatorWakeOff === true,
          idle: this.#idle(fresh),
        },
        senderThreadId: wake.senderThreadId,
        hop: wake.hop,
        wakeTurnRunning: false,
        wakeTurnsInLastHour: 0,
        bounds: this.#boundsFor(fresh),
        defaults: this.#ports.messageWakeDefaults?.(),
      });
      if (freshDecision.status !== "wake") {
        this.#doneWhenUnmet.set(wake.threadId, evaluation.items);
        this.#ports.wakes?.settled(wake.threadId, { wakeId: wake.wakeId, outcome: "dropped" });
        return { kind: "superseded" };
      }
      unmetForTurn = evaluation.unmet;
      this.#doneWhenUnmet.set(wake.threadId, evaluation.items);
    }
    const turn = await this.#startWakeTurn(
      recipient.id,
      wake.wakeId,
      wake.senderThreadId,
      wake.hop,
      wake.cause,
      {
        unmet: unmetForTurn,
        worker:
          wake.notice &&
          workerWake({ threadId: wake.notice.workerThreadId, ...wake.notice, others: 0 }),
        scopeOrigin: wake.coordinatorScopeOrigin,
      },
    );
    return turn.status === "started"
      ? { kind: "dispatched" }
      : { kind: "refused", detail: turn.message };
  }

  /** Leaves a wake the restart found open for a person; it never starts by itself. */
  holdWakeAfterRestart(wake: OpenCoordinatorWake): void {
    this.#ports.wakes?.settled(wake.threadId, { wakeId: wake.wakeId, outcome: "held" });
  }

  /**
   * The wake and round bounds a person set for the coordinator that directs
   * this thread: its own while it holds the role, its coordinator's while it
   * is that coordinator's worker, or a thread the person let it wake. Any other
   * thread has none and takes the defaults, as does a worker whose coordinator
   * stopped coordinating.
   */
  #boundsFor(thread: ThreadWithCheckout): CoordinatorBounds | undefined {
    if (thread.coordinator === true) return thread.coordinatorBounds;
    const direction = chosenDirection(thread);
    if (direction !== undefined && direction.wake !== true) return undefined;
    const directorId = directorOf(thread);
    const coordinator = directorId === undefined ? undefined : this.#ports.readThread(directorId);
    return coordinator?.coordinator === true ? coordinator.coordinatorBounds : undefined;
  }

  /**
   * The hop count of a message or notice a thread produces now: zero from a
   * turn a person or a routine started, and one more than whatever started
   * the host turn it is running.
   */
  #hopFrom(threadId: string): number {
    const hostTurn = this.#ports.counts.hostTurn(threadId);
    if (hostTurn === undefined) return 0;
    return this.#ports.threadActivity(threadId).latestTurn?.id === hostTurn.operationId
      ? hostTurn.hop + 1
      : 0;
  }

  async #processPendingAutoReviews(): Promise<void> {
    if (this.#pendingAutoReviewWorkers.size === 0) return;
    for (const workerId of [...this.#pendingAutoReviewWorkers]) {
      if (this.#autoReviewedWorkers.has(workerId)) {
        this.#pendingAutoReviewWorkers.delete(workerId);
        continue;
      }
      const worker = this.#ports.readThread(workerId);
      const coordinatorId =
        worker?.coordinatorThreadId === undefined ? undefined : String(worker.coordinatorThreadId);
      const coordinator =
        coordinatorId === undefined ? undefined : this.#ports.readThread(coordinatorId);
      if (
        worker === undefined ||
        worker.lifecycle !== "active" ||
        coordinator === undefined ||
        this.#isCoordinatorDone(coordinator) ||
        !this.#readsAsCoordinator(coordinator) ||
        !isOwnWorker(worker, coordinator)
      ) {
        this.#pendingAutoReviewWorkers.delete(workerId);
        continue;
      }
      const rawState = this.#ports.threadActivity(worker.id).state;
      const { state } = this.#workerActivity(worker);
      if (
        rawState === "working" ||
        rawState === "waiting-for-person" ||
        (state !== "idle" && state !== "done")
      ) {
        continue;
      }
      await this.#maybeStartAutoReview(coordinator, worker).catch((error: unknown) =>
        this.#ports.onError?.("Automatic worker review could not start.", error),
      );
    }
  }

  async #maybeStartAutoReview(
    coordinator: ThreadWithCheckout,
    worker: ThreadWithCheckout,
  ): Promise<void> {
    if (this.#ports.autoReviewWindowId === undefined) return;
    const workerId = String(worker.id);
    if (this.#autoReviewedWorkers.has(workerId)) {
      this.#pendingAutoReviewWorkers.delete(workerId);
      return;
    }
    if (
      this.#isCoordinatorDone(coordinator) ||
      worker.coordinatorChoice?.role === "slow" ||
      worker.coordinatorChoice?.reviewedProviderKind !== undefined ||
      worker.lifecycle !== "active"
    ) {
      this.#pendingAutoReviewWorkers.delete(workerId);
      return;
    }
    const rawState = this.#ports.threadActivity(worker.id).state;
    const { state } = this.#workerActivity(worker);
    if (
      rawState === "working" ||
      rawState === "waiting-for-person" ||
      (state !== "idle" && state !== "done")
    ) {
      return;
    }
    // The review runs beside the work it reads, under that Project's settings.
    // A worker the person took out of scope gets none, and one whose Project
    // is closed waits for it to open.
    const place = this.#doneWhenPlace(coordinator, worker);
    if (place === "closed") return;
    // Nor does the host start one there for a change no turn or person with the
    // scope caused, as it starts no other work there.
    const scopeOrigin = this.#originOfChange(worker, this.#workerActivity(worker).turnId);
    const away = String(worker.projectId) !== String(coordinator.projectId);
    if (place !== undefined || (away && !this.#originStands(scopeOrigin))) {
      this.#pendingAutoReviewWorkers.delete(workerId);
      return;
    }
    const settings = this.#ports.readSettings();
    const projectId = String(worker.projectId);
    if (
      !coordinatorAutoReviewFor({
        settings: settings?.coordinatorAutoReview,
        overrides: settings?.coordinatorAutoReviewByProject,
        projectId,
      })
    ) {
      this.#pendingAutoReviewWorkers.delete(workerId);
      return;
    }
    if (
      this.#startingFor(settings, [coordinator.projectId, worker.projectId]) !==
      "start-without-asking"
    ) {
      this.#pendingAutoReviewWorkers.delete(workerId);
      return;
    }
    const evidence = this.#ports.threadEvidence?.([worker])?.get(workerId);
    const hasCachedChanges =
      (evidence?.changedFiles ?? 0) > 0 ||
      (evidence?.committedAhead ?? 0) > 0 ||
      evidence?.committedChanges === true ||
      evidence?.pullRequest?.state === "open" ||
      evidence?.pullRequest?.state === "draft";
    const committedAhead = hasCachedChanges
      ? (evidence?.committedAhead ?? 0)
      : ((await this.#ports.workerCommittedAhead?.(worker)) ?? 0);
    const hasChanges = hasCachedChanges || committedAhead > 0;
    if (!hasChanges) {
      this.#pendingAutoReviewWorkers.delete(workerId);
      return;
    }
    // Require an eligible cross-provider Reviewer model rather than falling
    // back to the coordinator's own provider when roles are unconfigured.
    const project = this.#ports.readProject(worker.projectId);
    const roles = this.#rolesFor(coordinator, worker.projectId);
    if (project === undefined || roles === undefined || !workerRolesConfigured(roles)) {
      this.#pendingAutoReviewWorkers.delete(workerId);
      return;
    }
    const reviewedKind = this.#ports.candidateFacts?.(project, worker).providerKind;
    const choice = chooseWorkerModel(roles, this.#choiceFacts(coordinator, project, roles), {
      task: "review",
      size: "normal",
      ...(reviewedKind === undefined ? {} : { reviewedProviderKind: reviewedKind }),
    });
    if (choice.kind === "refused") {
      this.#pendingAutoReviewWorkers.delete(workerId);
      return;
    }
    const chosenKind = this.#ports.candidateFacts?.(project, choice.candidate).providerKind;
    if (
      (reviewedKind !== undefined && chosenKind !== undefined && chosenKind === reviewedKind) ||
      (reviewedKind === undefined &&
        String(choice.candidate.providerInstanceId) === String(worker.providerInstanceId))
    ) {
      this.#pendingAutoReviewWorkers.delete(workerId);
      return;
    }
    const reference = `${workerId}@${projectId}`;
    const title = `Review: ${worker.title}`.slice(0, 80);
    const projectActions =
      "actions" in project && Array.isArray(project.actions)
        ? project.actions
            .map((entry) =>
              typeof entry === "object" && entry !== null && "name" in entry
                ? String(entry.name)
                : "",
            )
            .filter((name) => name.length > 0)
        : [];
    const checksHint =
      projectActions.length > 0
        ? ` Also verify relevant Project checks (${projectActions.slice(0, 4).join(", ")}) where applicable.`
        : "";
    const answer = await this.start({
      callerThreadId: String(coordinator.id),
      windowId: this.#ports.autoReviewWindowId,
      fields: {
        operation: "start",
        title,
        prompt: `Review the changes made by worker ${reference} (${worker.deliveryTarget.branchIntent}). Check correctness, edge cases, tests, and report clear findings back to the coordinator.${checksHint}`,
        task: "review",
        size: "normal",
        reviews: reference,
        ...(projectId === String(coordinator.projectId) ? {} : { projectId }),
      },
      profileAllowsStart: true,
      scopeOrigin,
    });
    if (!answer.isError) {
      this.#autoReviewedWorkers.add(workerId);
      this.#pendingAutoReviewWorkers.delete(workerId);
    }
  }

  #openStagedAll(): ReadonlyArray<QueuedCoordinatorStart> {
    return this.#ports.stagedStarts !== undefined
      ? this.#ports.stagedStarts.open()
      : [...this.#inMemoryStaged.values()];
  }

  #openStagedFor(coordinatorThreadId: string): ReadonlyArray<QueuedCoordinatorStart> {
    return this.#ports.stagedStarts !== undefined
      ? this.#ports.stagedStarts.openFor(coordinatorThreadId)
      : [...this.#inMemoryStaged.values()].filter(
          (item) => item.coordinatorThreadId === coordinatorThreadId,
        );
  }

  /**
   * Open starts that still take a place of their own. One whose worker exists
   * and waits for its first message is counted as that worker.
   */
  #stagedWithoutWorker(coordinatorThreadId: string): ReadonlyArray<QueuedCoordinatorStart> {
    return this.#openStagedFor(coordinatorThreadId).filter(
      (item) => this.#workerMadeForStaged(item, this.#proposalOfStaged(item)) === undefined,
    );
  }

  #proposalOfStaged(item: QueuedCoordinatorStart): CodePlannerWorkProposal | undefined {
    return item.assignmentId === undefined
      ? undefined
      : this.#ports.readAssignmentProposal?.(item.assignmentId);
  }

  #historyStagedFor(coordinatorThreadId: string): ReadonlyArray<CoordinatorStagedStartRecord> {
    if (this.#ports.stagedStarts?.historyFor !== undefined) {
      return this.#ports.stagedStarts.historyFor(coordinatorThreadId);
    }
    if (this.#ports.stagedStarts !== undefined) {
      return this.#ports.stagedStarts
        .openFor(coordinatorThreadId)
        .map((item) => ({ ...item, status: "queued" as const }));
    }
    return [...this.#inMemoryStagedHistory.values()].filter(
      (item) => item.coordinatorThreadId === coordinatorThreadId,
    );
  }

  #recordAutomaticStart(
    coordinatorThreadId: string,
    record: CoordinatorAutomaticStartRecorded,
  ): void {
    if (this.#ports.stagedStarts?.recordAutomaticStart !== undefined) {
      this.#ports.stagedStarts.recordAutomaticStart(coordinatorThreadId, record);
    } else {
      const map =
        this.#inMemoryAutomaticRecords.get(coordinatorThreadId) ??
        new Map<string, CoordinatorAutomaticRoutingRecord>();
      map.set(String(record.workerThreadId), record);
      this.#inMemoryAutomaticRecords.set(coordinatorThreadId, map);
    }
  }

  #automaticRecordsFor(
    coordinatorThreadId: string,
  ): ReadonlyArray<CoordinatorAutomaticRoutingRecord> {
    if (this.#ports.stagedStarts?.automaticStartsFor !== undefined) {
      return this.#ports.stagedStarts.automaticStartsFor(coordinatorThreadId);
    }
    const map = this.#inMemoryAutomaticRecords.get(coordinatorThreadId);
    return map === undefined ? [] : [...map.values()];
  }

  #queueStagedStart(item: QueuedCoordinatorStart): void {
    if (this.#ports.stagedStarts !== undefined) {
      const { coordinatorThreadId, ...payload } = item;
      this.#ports.stagedStarts.queued(coordinatorThreadId, payload);
    } else {
      this.#inMemoryStaged.set(item.stagedStartId, item);
      this.#inMemoryStagedHistory.set(item.stagedStartId, { ...item, status: "queued" });
    }
  }

  /**
   * Why a ready, approved start cannot run yet, when the reason can pass and
   * the start should therefore wait, not fail.
   */
  #stagedCapacityWait(
    coordinator: ThreadWithCheckout,
    item: QueuedCoordinatorStart,
  ): string | undefined {
    // An archived Project runs nothing, and a person can restore it. An agent
    // can archive a Project with Strict off, and that must not drop work a
    // person approved, so the start waits there.
    const project = this.#ports.readProject(coordinator.projectId);
    if (project !== undefined && project.lifecycle !== "active") {
      return "Waiting for its Project to be restored.";
    }
    const openLimit = this.#ports.readSettings()?.coordinatorOpenWorkerLimit ?? 6;
    const open =
      this.#openWorkers(coordinator).length +
      (this.#ports.linkedWorkers?.()?.openCount(String(coordinator.id)) ?? 0);
    if (open >= openLimit) {
      return `Waiting for worker capacity (${String(open)} of ${String(openLimit)} open workers running).`;
    }
    return this.#spendRefusal(coordinator, item.projectId as ProjectId);
  }

  /** An earlier try of approved work that the person has in hand again, queued anew or started. */
  #supersededStaged(item: CoordinatorStagedStartRecord): boolean {
    if (item.status !== "cancelled" || item.approvedFromProposal !== true) return false;
    const proposal =
      item.assignmentId === undefined
        ? undefined
        : this.#ports.readAssignmentProposal?.(item.assignmentId);
    return (
      proposal?.status === "pending" ||
      proposal?.status === "confirmed" ||
      (proposal?.status === "queued" && proposal.stagedStartId !== item.stagedStartId)
    );
  }

  /** Whose work a coordinator's queue holds, as the host's guards read it. */
  startsStanding(coordinatorThreadId: string): "approved" | "own" | undefined {
    // An approval whose worker the host is making stands in no queue yet.
    for (const work of this.#beingMade) {
      if (work.approved && work.coordinatorId === coordinatorThreadId) return "approved";
    }
    return queuedStartsStanding(this.#openStagedFor(coordinatorThreadId));
  }

  /** Takes a start a person approved out of the queue and back to them, on hold. */
  #returnApproved(item: QueuedCoordinatorStart, reason: string, actor?: EventActor): boolean {
    const { holdProposal, inUnit = (body: () => void) => body() } = this.#ports;
    const proposalId = item.assignmentId;
    if (item.approvedFromProposal !== true || proposalId === undefined || !holdProposal) {
      return false;
    }
    let held = false;
    inUnit(() => {
      held = holdProposal(proposalId, reason, actor);
      if (held) {
        this.#settleStagedStart(item.coordinatorThreadId, item.stagedStartId, "cancelled", {
          reason,
        });
      }
    });
    return held;
  }

  /**
   * Ends a start that cannot run. Work a person approved goes back to them on
   * hold with the reason, so they can resume it once that is sorted out.
   */
  #blockStagedStart(item: QueuedCoordinatorStart, reason: string): void {
    if (this.#returnApproved(item, reason)) return;
    this.#settleStagedStart(item.coordinatorThreadId, item.stagedStartId, "blocked", { reason });
  }

  /** Why work queued under one scope entry may not run under the place's entry now. */
  #entryChanged(item: QueuedCoordinatorStart, entryId: string | undefined): string | undefined {
    return item.scopeEntryId === entryId
      ? undefined
      : "The person removed that place from the scope after this work was queued.";
  }

  /**
   * What stands between a queued start and its Project now. A closed Project
   * can open again, so the work waits and says why. Work whose place left the
   * scope never runs by itself: what a person approved is held for them, and
   * what the coordinator queued on its own ends.
   */
  #stagedPlaceWait(
    coordinator: ThreadWithCheckout,
    item: QueuedCoordinatorStart,
  ): { readonly kind: "wait" | "end" | "return"; readonly reason: string } | undefined {
    if (
      coordinator.coordinatorScope === undefined &&
      item.call.workingFolderId === undefined &&
      item.projectId === String(coordinator.projectId)
    ) {
      return undefined;
    }
    const place = {
      projectId: item.projectId as ProjectId,
      folderId: item.call.workingFolderId,
    };
    const decision = this.#decideDestination(
      coordinator,
      place,
      item.approvedProviderInstanceId === undefined || item.approvedModelId === undefined
        ? []
        : [{ providerInstanceId: item.approvedProviderInstanceId, modelId: item.approvedModelId }],
    );
    // An extra folder at home is a place of the scope too.
    const lost =
      (item.projectId !== String(coordinator.projectId) || place.folderId !== undefined) &&
      !this.#originStands(this.#originOfStaged(item));
    const reason =
      decision.status === "out-of-scope" || decision.status === "folder-gone"
        ? this.#destinationMessage(place, decision)
        : lost
          ? LOST_ORIGIN_REASON
          : decision.status === "ok"
            ? this.#entryChanged(item, decision.entryId)
            : this.#destinationMessage(place, decision, true);
    if (reason === undefined) return undefined;
    return {
      kind:
        decision.status === "closed" && !lost
          ? "wait"
          : item.approvedFromProposal === true
            ? "return"
            : "end",
      reason,
    };
  }

  #settleStagedStart(
    coordinatorThreadId: string,
    stagedStartId: string,
    outcome: "dispatched" | "blocked" | "cancelled",
    extra?: { readonly workerThreadId?: string; readonly reason?: string },
  ): void {
    this.#stagedCapacityWaits.delete(stagedStartId);
    const reason = optionalBoundedText(extra?.reason, 400);
    if (this.#ports.stagedStarts !== undefined) {
      this.#ports.stagedStarts.settled(coordinatorThreadId, {
        stagedStartId,
        outcome,
        ...(extra?.workerThreadId === undefined ? {} : { workerThreadId: extra.workerThreadId }),
        ...(reason === undefined ? {} : { reason }),
      });
    } else {
      this.#inMemoryStaged.delete(stagedStartId);
      const existing = this.#inMemoryStagedHistory.get(stagedStartId);
      if (existing !== undefined) {
        this.#inMemoryStagedHistory.set(stagedStartId, {
          ...existing,
          status: outcome,
          ...(extra?.workerThreadId === undefined ? {} : { workerThreadId: extra.workerThreadId }),
          ...(reason === undefined ? {} : { reason }),
          settledAt: new Date(this.#ports.now()).toISOString(),
        });
      }
    }
  }

  /**
   * What a start waiting on this worker is told. A worker in a Project that is
   * closed to the coordinator reads as unfinished, so nothing starts on what
   * happened there until it opens.
   */
  #prerequisiteFact(
    coordinator: ThreadWithCheckout,
    worker: ThreadWithCheckout,
  ): CoordinatorAfterWorkerFact {
    if (!this.#workerInReach(coordinator, worker)) {
      return { id: String(worker.id), lifecycle: "active", settled: false };
    }
    return {
      id: String(worker.id),
      lifecycle: worker.lifecycle,
      settled: worker.completedAt !== undefined || worker.markedDoneAt !== undefined,
      branchIntent: worker.deliveryTarget.branchIntent,
    };
  }

  /** Says that a start waits on a worker whose Project is closed to the coordinator. */
  #hiddenPrerequisite(
    coordinator: ThreadWithCheckout,
    pendingIds: ReadonlyArray<string>,
  ): string | undefined {
    const hidden = pendingIds.some((id) => {
      const worker = this.#ports.readThread(id);
      return isOwnWorker(worker, coordinator) && !this.#workerInReach(coordinator, worker);
    });
    return hidden
      ? "Waiting for a worker in a Project that is closed to the coordinator."
      : undefined;
  }

  #evaluateAfter(
    caller: ThreadWithCheckout,
    call: CoordinatorStartInput,
    options?: {
      readonly allowPendingProposals?: boolean;
      /**
       * The start was queued earlier, when every name in `after` was checked.
       * A name the host no longer finds was therefore removed since.
       */
      readonly queuedStart?: boolean;
      /** The turn does not hold the scope, so work in another Project reads as unknown. */
      readonly hidesAway?: boolean;
    },
  ) {
    const ownWorkers = new Map<string, CoordinatorAfterWorkerFact>();
    // A prerequisite the host knows can never settle. Naming why lets work
    // queued after it stop with a reason a person can act on, where an
    // unknown reference would read as a mistake and a still-open one would
    // wait for good.
    const ended = (
      key: string,
      why: CoordinatorAfterEnded,
      title: string | undefined,
    ): CoordinatorAfterWorkerFact => ({
      id: key,
      lifecycle: "archived",
      settled: false,
      ended: why,
      ...(title === undefined ? {} : { title }),
    });
    for (const thread of this.#ports.readThreads()) {
      if (isOwnWorker(thread, caller)) {
        ownWorkers.set(String(thread.id), this.#prerequisiteFact(caller, thread));
      }
    }
    // Sibling staged starts (queued or dispatched) keep multi-stage chains
    // (`A -> B -> C`) waiting cleanly while `B` is still queued or running, and
    // resolve `B` to its real worker thread once `B` dispatches and settles.
    const superseded: CoordinatorStagedStartRecord[] = [];
    for (const staged of this.#historyStagedFor(String(caller.id))) {
      if (this.#supersededStaged(staged)) {
        superseded.push(staged);
        continue;
      }
      const keys = [
        staged.stagedStartId,
        ...(staged.assignmentId === undefined ? [] : [staged.assignmentId]),
      ];
      if (staged.status === "queued") {
        for (const key of keys) {
          if (!ownWorkers.has(key)) {
            ownWorkers.set(key, {
              id: key,
              lifecycle: "active",
              settled: false,
            });
          }
        }
      } else if (
        // A start blocked because its worker's first turn did not begin still
        // made that worker. A person can retry it, so work queued after it
        // follows the worker, whichever of the start's names it used.
        (staged.status === "dispatched" || staged.status === "blocked") &&
        staged.workerThreadId !== undefined
      ) {
        const worker = this.#ports.readThread(staged.workerThreadId);
        if (worker !== undefined && isOwnWorker(worker, caller)) {
          const fact = this.#prerequisiteFact(caller, worker);
          for (const key of keys) {
            ownWorkers.set(key, fact);
          }
        } else {
          // The worker this start made is gone from here. Deleting a thread
          // keeps no record that it settled, so the host cannot count it done.
          for (const key of [...keys, staged.workerThreadId]) {
            if (!ownWorkers.has(key)) {
              ownWorkers.set(
                key,
                ended(key, worker === undefined ? "deleted" : "moved", staged.call.title),
              );
            }
          }
        }
      } else if (staged.status === "blocked" || staged.status === "cancelled") {
        for (const key of keys) {
          if (!ownWorkers.has(key)) {
            ownWorkers.set(key, ended(key, "not-started", staged.call.title));
          }
        }
      }
    }
    if (options?.allowPendingProposals === true) {
      for (const { proposal } of this.#ownProposals(caller)) {
        const proposalKey = String(proposal.id);
        if (proposal.status === "pending" || proposal.status === "queued") {
          if (!ownWorkers.has(proposalKey)) {
            ownWorkers.set(proposalKey, {
              id: proposalKey,
              lifecycle: "active",
              settled: false,
            });
          }
        } else if (proposal.status === "confirmed") {
          const worker = this.#ports.readThread(String(proposal.createdThreadId));
          if (worker !== undefined && isOwnWorker(worker, caller)) {
            ownWorkers.set(proposalKey, this.#prerequisiteFact(caller, worker));
          } else if (ownWorkers.get(proposalKey)?.ended !== "moved") {
            ownWorkers.set(
              proposalKey,
              ended(proposalKey, worker === undefined ? "deleted" : "moved", proposal.title),
            );
          }
        } else if (proposal.status === "declined") {
          // Says more than the cancelled queue entry a decline leaves behind.
          const known = ownWorkers.get(proposalKey);
          if (known === undefined || known.ended !== undefined) {
            ownWorkers.set(proposalKey, ended(proposalKey, "declined", proposal.title));
          }
        }
      }
    }
    // Work queued after an earlier try of approved work follows its proposal,
    // which the person holds, may approve again or decline.
    for (const { stagedStartId, assignmentId } of superseded) {
      const fact = assignmentId === undefined ? undefined : ownWorkers.get(assignmentId);
      if (fact !== undefined && !ownWorkers.has(stagedStartId)) ownWorkers.set(stagedStartId, fact);
    }
    for (const reference of call.after ?? []) {
      const id = reference.split("@")[0] ?? reference;
      if (options?.hidesAway === true && this.#namesWorkElsewhere(caller, id)) {
        ownWorkers.delete(id);
        continue;
      }
      if (ownWorkers.has(id)) continue;
      const thread = this.#ports.readThread(id);
      if (thread !== undefined && thread.coordinatorThreadId === caller.id) {
        ownWorkers.set(id, ended(id, "moved", undefined));
      } else if (thread === undefined && options?.queuedStart === true) {
        ownWorkers.set(id, ended(id, "deleted", undefined));
      }
    }
    return validateCoordinatorAfter({
      after: call.after,
      ...(call.baseFromDependency === undefined
        ? {}
        : { baseFromDependency: call.baseFromDependency }),
      ownWorkers,
    });
  }

  /**
   * Re-checks every durably queued staged start once its `after` workers settle.
   * Dispatches through the ordinary `start` admission path so current bounds,
   * Strict, marks, and model availability always hold; blocks and notifies the
   * coordinator if a dependency is missing or archived without settling.
   */
  #isCoordinatorDone(coordinator: ThreadWithCheckout): boolean {
    return coordinator.completedAt !== undefined || coordinator.markedDoneAt !== undefined;
  }

  /** Why a coordinator that works no more leaves approved work to the person. */
  #endedReason(coordinator: ThreadWithCheckout): string {
    if (coordinator.lifecycle !== "active") return ARCHIVED_REASON;
    return this.#isCoordinatorDone(coordinator) ? DONE_REASON : STOPPED_REASON;
  }

  /**
   * Settles the approvals an earlier host was making when it stopped, whatever
   * became of their coordinator since: confirmed when the worker exists, and
   * otherwise given back to the person.
   */
  #recoverCutOffApprovals(): void {
    const { recoverApproval, unsettledApprovals } = this.#ports;
    if (this.#recoveredApprovals || !recoverApproval || !unsettledApprovals) return;
    // A walk that could not read or settle one is taken again on the next
    // sweep. One already settled is no longer listed.
    let settled = true;
    const settle = (act: () => void) => {
      try {
        act();
      } catch (error) {
        settled = false;
        // A sweep comes every few seconds, so one problem is reported once.
        const problem = error instanceof Error ? error.message : String(error);
        if (this.#approvalProblems.has(problem)) return;
        this.#approvalProblems.add(problem);
        this.#ports.onError?.("A cut-off approval could not be recovered.", error);
      }
    };
    settle(() => {
      for (const proposalId of unsettledApprovals()) settle(() => recoverApproval(proposalId));
    });
    this.#recoveredApprovals = settled;
  }

  async #processStagedStarts(): Promise<void> {
    this.#recoverCutOffApprovals();
    for (const listed of this.#openStagedAll()) {
      const id = listed.stagedStartId;
      try {
        await this.#processStagedStart(listed);
        this.#stagedProblems.delete(id);
      } catch (error) {
        // One start the host cannot settle never holds up the work after it.
        // It stays queued, says so, and is tried again in the next sweep.
        this.#stagedCapacityWaits.set(id, "The host could not finish this start. It tries again.");
        const problem = error instanceof Error ? error.message : String(error);
        if (this.#stagedProblems.get(id) === problem) continue;
        this.#stagedProblems.set(id, problem);
        this.#ports.onError?.("A queued start could not be settled.", error);
      }
    }
  }

  async #processStagedStart(listed: QueuedCoordinatorStart): Promise<void> {
    if (
      this.#dispatchingStaged.has(listed.stagedStartId) ||
      (listed.assignmentId !== undefined && this.#sendingFirstMessage.has(listed.assignmentId))
    )
      return;
    // Making an earlier worker took a while. The person may have cancelled
    // or held this start since the list was read.
    const item = this.#openStagedFor(listed.coordinatorThreadId).find(
      (open) => open.stagedStartId === listed.stagedStartId,
    );
    if (item === undefined) return;
    const approved = item.approvedFromProposal === true && item.assignmentId !== undefined;
    const backingProposal =
      approved && item.assignmentId !== undefined
        ? this.#ports.readAssignmentProposal?.(item.assignmentId)
        : undefined;
    const made = this.#workerMadeForStaged(item, backingProposal);
    if (made !== undefined) {
      // The host stopped after it made the worker and before it settled
      // this start. The worker is the outcome whatever the scope, the
      // roster, the spend ceiling or the proposal record say now, so it is
      // recorded first, by whether its first turn began.
      await this.#recordStagedWorker(item, {
        workerThreadId: String(made.id),
        reference: `${String(made.id)}@${String(made.projectId)}`,
        firstTurn: this.#hasTurnOnRecord(String(made.id)) ? "started" : "not-started",
      });
      return;
    }
    if (approved) {
      if (
        backingProposal !== undefined &&
        (backingProposal.status !== "queued" ||
          backingProposal.stagedStartId !== item.stagedStartId)
      ) {
        this.#settleStagedStart(item.coordinatorThreadId, item.stagedStartId, "cancelled", {
          reason:
            backingProposal.status === "declined"
              ? "Declined before it started."
              : "Backing proposal is no longer queued.",
        });
        return;
      }
    }
    const coordinator = this.#ports.readThread(item.coordinatorThreadId);
    const coordinatorDone = coordinator !== undefined && this.#isCoordinatorDone(coordinator);
    if (
      coordinator === undefined ||
      coordinator.lifecycle !== "active" ||
      coordinatorDone ||
      (coordinator.coordinatorScope === undefined &&
        String(coordinator.projectId) !== item.projectId) ||
      !this.#readsAsCoordinator(coordinator)
    ) {
      if (coordinator !== undefined && this.#returnApproved(item, this.#endedReason(coordinator))) {
        return;
      }
      this.#settleStagedStart(item.coordinatorThreadId, item.stagedStartId, "cancelled", {
        reason: coordinatorDone
          ? "Coordinator is marked Done."
          : "Coordinator is no longer active.",
      });
      return;
    }
    const place = this.#stagedPlaceWait(coordinator, item);
    if (place?.kind === "end") {
      this.#settleStagedStart(item.coordinatorThreadId, item.stagedStartId, "cancelled", {
        reason: place.reason,
      });
      return;
    }
    if (place !== undefined) {
      if (place.kind === "return" && this.#returnApproved(item, place.reason)) return;
      this.#stagedCapacityWaits.set(item.stagedStartId, place.reason);
      return;
    }
    const decision = this.#evaluateAfter(coordinator, item.call, {
      allowPendingProposals: true,
      queuedStart: true,
    });
    if (decision.status === "wait") {
      const hidden = this.#hiddenPrerequisite(coordinator, decision.pendingIds);
      if (hidden === undefined) this.#stagedCapacityWaits.delete(item.stagedStartId);
      else this.#stagedCapacityWaits.set(item.stagedStartId, hidden);
      return;
    }
    if (decision.status === "refused") {
      this.#blockStagedStart(item, decision.message);
      this.#alertRoster(item.coordinatorThreadId, {
        line: `- staged start ${item.stagedStartId} blocked: ${decision.message}`,
        elsewhere: this.#stagedReasonElsewhere(item),
      });
      await this.#maybeWake(item.coordinatorThreadId, item.coordinatorThreadId, 0, {
        kind: "notice",
        playbook: true,
        scopeOrigin: this.#originOfStaged(item),
      }).catch((error: unknown) => this.#ports.onError?.("A wake turn failed to start.", error));
      return;
    }
    if (item.approvedFromProposal === true) {
      // A person approved this start. Room comes back on its own, so a
      // full roster or a reached spend ceiling makes it wait, not fail.
      const waitsFor = this.#stagedCapacityWait(coordinator, item);
      if (waitsFor !== undefined) {
        this.#stagedCapacityWaits.set(item.stagedStartId, waitsFor);
        return;
      }
    }
    this.#stagedCapacityWaits.delete(item.stagedStartId);
    const work: WorkBeingMade = {
      coordinatorId: item.coordinatorThreadId,
      projectId: item.projectId as ProjectId,
      folderId: item.call.workingFolderId,
      title: item.call.title,
      subjectId: approved ? (item.assignmentId ?? item.stagedStartId) : item.stagedStartId,
      threadId: this.#stagedWorkerId(item),
      approved,
      guarded: coordinator.coordinatorScope !== undefined,
      overtaken: undefined,
    };
    this.#dispatchingStaged.set(item.stagedStartId, work);
    this.#beingMade.add(work);
    try {
      // Dispatch with a stable assignmentId BEFORE appending terminal
      // settlement. If the host stops mid-dispatch, replay re-runs with the
      // same assignmentId, finding any already-created worker idempotently
      // instead of silently dropping the queued start. Use Project-scoped
      // host admission rather than depending on the originating window's
      // later workspace layout.
      const answer = await this.#dispatchStaged(
        {
          callerThreadId: item.coordinatorThreadId,
          windowId:
            this.#ports.hostDispatchWindowId ??
            this.#ports.autoReviewWindowId ??
            (item.windowId as WindowId),
          fields: { ...item.call },
          profileAllowsStart: item.profileAllowsStart,
          assignmentId: item.assignmentId ?? item.stagedStartId,
          scopeOrigin: this.#originOfStaged(item),
        },
        item,
      );
      // The person's change ended this start and settled it as they saved.
      if (work.overtaken !== undefined) return;
      if (
        !answer.isError &&
        typeof answer.result === "object" &&
        answer.result !== null &&
        "status" in answer.result &&
        answer.result.status === "queued"
      ) {
        // Still waiting on a prerequisite: the item stays queued, untouched.
        return;
      }
      const live = this.#ports.readThread(item.coordinatorThreadId);
      if (
        answer.isError &&
        live !== undefined &&
        (this.#isCoordinatorDone(live) || !this.#readsAsCoordinator(live))
      ) {
        // The coordinator ended while the worker was being made.
        const reason = this.#endedReason(live);
        if (!this.#returnApproved(item, reason)) {
          this.#settleStagedStart(item.coordinatorThreadId, item.stagedStartId, "cancelled", {
            reason,
          });
        }
        return;
      }
      if (answer.isError && live !== undefined && this.#readsAsCoordinator(live)) {
        // The person changed the scope, or the Project closed, while the
        // worker was being made. The next pass decides what that means.
        const moved = this.#stagedPlaceWait(live, item);
        if (moved !== undefined) {
          this.#stagedCapacityWaits.set(item.stagedStartId, moved.reason);
          return;
        }
      }
      if (item.approvedFromProposal === true && answer.isError) {
        // The roster filled or the spend ceiling was reached between the
        // check above and the start. Both pass by themselves, so the start
        // waits. Any other refusal blocks it below.
        const limited =
          typeof answer.result === "object" &&
          answer.result !== null &&
          "reason" in answer.result &&
          (answer.result.reason === "limit-reached" || answer.result.reason === "rate-limited");
        const waitsFor = limited
          ? typeof answer.result === "object" &&
            answer.result !== null &&
            "message" in answer.result &&
            typeof answer.result.message === "string"
            ? answer.result.message
            : "Waiting for worker capacity."
          : this.#stagedCapacityWait(coordinator, item);
        if (waitsFor !== undefined) {
          this.#stagedCapacityWaits.set(item.stagedStartId, waitsFor);
          return;
        }
      }
      if (answer.isError) {
        const reason =
          typeof answer.result === "object" &&
          answer.result !== null &&
          "message" in answer.result &&
          typeof answer.result.message === "string"
            ? answer.result.message
            : "refused";
        this.#blockStagedStart(item, reason);
        this.#alertRoster(item.coordinatorThreadId, {
          line: `- staged start ${item.stagedStartId} refused on dispatch: ${reason}`,
          elsewhere: this.#stagedReasonElsewhere(item),
        });
        await this.#maybeWake(item.coordinatorThreadId, item.coordinatorThreadId, 0, {
          kind: "notice",
          playbook: true,
          scopeOrigin: this.#originOfStaged(item),
        }).catch((error: unknown) => this.#ports.onError?.("A wake turn failed to start.", error));
      } else {
        const reference =
          typeof answer.result === "object" &&
          answer.result !== null &&
          "reference" in answer.result &&
          typeof answer.result.reference === "string"
            ? answer.result.reference
            : undefined;
        const firstTurn =
          typeof answer.result === "object" &&
          answer.result !== null &&
          "firstTurn" in answer.result &&
          typeof answer.result.firstTurn === "string"
            ? answer.result.firstTurn
            : undefined;
        const resultMessage =
          typeof answer.result === "object" &&
          answer.result !== null &&
          "message" in answer.result &&
          typeof answer.result.message === "string"
            ? answer.result.message
            : undefined;
        await this.#recordStagedWorker(item, {
          workerThreadId: reference?.split("@")[0],
          reference,
          firstTurn,
          message: resultMessage,
        });
      }
    } finally {
      this.#dispatchingStaged.delete(item.stagedStartId);
      this.#beingMade.delete(work);
    }
  }

  /**
   * The worker a queued start already made, if any. The worker takes the id of
   * its proposal or of the start itself, so it is found by those ids even when
   * the host stopped before it recorded the start.
   */
  #workerMadeForStaged(
    item: QueuedCoordinatorStart,
    proposal: CodePlannerWorkProposal | undefined,
  ): ThreadWithCheckout | undefined {
    if (proposal?.status === "confirmed") {
      return this.#ports.readThread(String(proposal.createdThreadId));
    }
    for (const id of [item.assignmentId, item.stagedStartId]) {
      const worker = id === undefined ? undefined : this.#ports.readThread(id);
      if (worker !== undefined && String(worker.coordinatorThreadId) === item.coordinatorThreadId)
        return worker;
    }
    return undefined;
  }

  /**
   * The id a queued start gives its worker: its proposal's. A later try of
   * work that went back to the person takes the start's own, because the
   * earlier one may have left a worktree behind under the first.
   */
  #stagedWorkerId(item: QueuedCoordinatorStart): string {
    const { assignmentId, stagedStartId } = item;
    const triedBefore =
      item.approvedFromProposal === true &&
      this.#historyStagedFor(item.coordinatorThreadId).some(
        (entry) => entry.assignmentId === assignmentId && entry.stagedStartId !== stagedStartId,
      );
    return triedBefore ? stagedStartId : (assignmentId ?? stagedStartId);
  }

  /**
   * Settles a queued start whose worker exists and tells the coordinator.
   * A first turn that did not start blocks the start and raises an alert.
   * Either way the worker exists, so its proposal reads as started from here
   * and can no longer be declined.
   */
  async #recordStagedWorker(
    item: QueuedCoordinatorStart,
    outcome: {
      readonly workerThreadId: string | undefined;
      readonly reference: string | undefined;
      readonly firstTurn: string | undefined;
      readonly message?: string | undefined;
    },
  ): Promise<void> {
    const { workerThreadId, reference } = outcome;
    const firstTurnMissing = outcome.firstTurn === "not-started";
    const reason = outcome.message ?? FIRST_TURN_NOT_STARTED;
    this.#settleStagedStart(
      item.coordinatorThreadId,
      item.stagedStartId,
      firstTurnMissing ? "blocked" : "dispatched",
      {
        ...(workerThreadId === undefined ? {} : { workerThreadId }),
        ...(firstTurnMissing ? { reason } : {}),
      },
    );
    if (
      item.approvedFromProposal === true &&
      item.assignmentId !== undefined &&
      workerThreadId !== undefined
    ) {
      try {
        this.#ports.proposalStarted?.(item.assignmentId, workerThreadId);
      } catch (error) {
        this.#ports.onError?.("Could not record a queued proposal as started.", error);
      }
    }
    if (!firstTurnMissing) {
      if (reference === undefined) return;
      this.#alertRoster(item.coordinatorThreadId, {
        line: `- staged start ${item.stagedStartId} dispatched as ${reference}`,
        elsewhere: this.#stagedElsewhere(item),
      });
      return;
    }
    this.#alertRoster(item.coordinatorThreadId, {
      line:
        reference === undefined
          ? `- staged start ${item.stagedStartId} created a worker whose first turn did not start: ${reason}`
          : `- staged start ${item.stagedStartId} created ${reference}, but its first turn did not start: ${reason}`,
      elsewhere: this.#stagedReasonElsewhere(item),
    });
    await this.#maybeWake(item.coordinatorThreadId, item.coordinatorThreadId, 0, {
      kind: "notice",
      playbook: true,
      scopeOrigin: this.#originOfStaged(item),
    }).catch((error: unknown) => this.#ports.onError?.("A wake turn failed to start.", error));
  }

  /** The threads a coordinator directs that are not archived, most recently changed first. */
  #rosterOf(coordinator: ThreadWithCheckout): ReadonlyArray<ThreadWithCheckout> {
    return this.#ports
      .readThreads()
      .filter((thread) => isDirectedBy(thread, coordinator) && thread.lifecycle !== "archived")
      .toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }

  /**
   * Non-archived threads in the same Project that belong to another
   * coordinator or are standalone threads, sorted newest first. Used only for
   * the lasting Project conversation's read-only Project-wide summary.
   */
  #otherProjectWork(coordinator: ThreadWithCheckout): ReadonlyArray<ThreadWithCheckout> {
    const source =
      this.#ports.readProjectThreads?.(coordinator.projectId) ?? this.#ports.readThreads();
    return source
      .filter(
        (thread) =>
          String(thread.projectId) === String(coordinator.projectId) &&
          thread.lifecycle !== "archived" &&
          String(thread.id) !== String(coordinator.id) &&
          directorOf(thread) !== String(coordinator.id),
      )
      .toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }

  /**
   * Formats host-fact lines for other coordinators' workers and active
   * standalone threads in the Project. Never carries titles or agent text.
   */
  #formatOtherProjectWork(
    coordinator: ThreadWithCheckout,
    candidates: ReadonlyArray<ThreadWithCheckout>,
    evidenceById: ReadonlyMap<string, CoordinatorEvidenceFacts> | undefined,
  ): ReadonlyArray<string> {
    const visible: Array<{ readonly thread: ThreadWithCheckout; readonly line: string }> = [];
    for (const thread of candidates) {
      const { state, outcome } = this.#workerActivity(thread);
      const evidence = evidenceById?.get(String(thread.id));
      const evidenceText = formatCoordinatorEvidenceFacts(evidence);
      const directorId = directorOf(thread);
      const isOtherWorker = directorId !== undefined;
      const isOtherCoordinator = this.#readsAsCoordinator(thread);
      const hasActivePullRequest =
        evidence?.pullRequest?.state === "open" || evidence?.pullRequest?.state === "draft";
      const isActiveStandalone =
        !isOtherWorker &&
        !isOtherCoordinator &&
        (state === "working" || state === "waiting-for-person" || hasActivePullRequest);
      if (!isOtherWorker && !isActiveStandalone) continue;
      const director = directorId === undefined ? undefined : this.#ports.readThread(directorId);
      const ownerPart = !isOtherWorker
        ? ", standalone"
        : director !== undefined && String(director.projectId) !== String(coordinator.projectId)
          ? ", another coordinator's worker"
          : `, coordinator ${directorId}@${String(coordinator.projectId)}`;
      visible.push({
        thread,
        line: `- ${String(thread.id)}@${String(coordinator.projectId)}: ${state === "done" ? "settled" : (state ?? "unknown")}${describeWorkerOutcome(outcome)}${ownerPart}${evidenceText} (updated ${thread.updatedAt})`,
      });
    }
    if (visible.length === 0) return [];
    const shown = visible.slice(0, MAX_COORDINATOR_ROSTER_ROWS);
    return [
      `Other active Project work (read-only; cannot direct other coordinators' workers)${visible.length > shown.length ? `, newest ${String(shown.length)} of ${String(visible.length)}` : ""}:`,
      ...shown.map((entry) => entry.line),
    ];
  }

  #isPlanner(thread: ThreadWithCheckout): boolean {
    return this.#ports.isDesignatedPlanner(String(thread.id));
  }

  #choicesInForce(thread: ThreadWithCheckout): CoordinatorChoices | undefined {
    return coordinatorChoicesInForce({
      thread,
      readThread: (threadId) => this.#ports.readThread(threadId),
      keepsNone: (holder) =>
        this.#isPlanner(holder) || this.#ports.isProjectConversation?.(holder) === true,
    });
  }

  /**
   * The roles a worker's model is chosen from, for a coordinator or for a
   * worker it started: Settings', the Project's own choice, and the
   * coordinator's own in force for the thread, which is read first.
   */
  #rolesFor(
    thread: ThreadWithCheckout,
    projectId: ProjectId = thread.projectId,
  ): WorkerRoles | undefined {
    const roles = this.#ports.readRoles?.(projectId);
    if (roles === undefined) return undefined;
    const coordinator = this.#choicesInForce(thread)?.modelRoles;
    return coordinator === undefined ? roles : { ...roles, coordinator };
  }

  #readsAsCoordinator(thread: ThreadWithCheckout): boolean {
    return readsAsCoordinator({
      lifecycle: thread.lifecycle,
      coordinator: thread.coordinator === true,
      startedByCoordinator: thread.coordinatorThreadId !== undefined,
      designatedPlanner: this.#isPlanner(thread),
    });
  }

  /**
   * Reads live, authoritative voice briefing evidence for a Code coordinator,
   * combining local workers with real Project/caller visibility checks and
   * cross-computer linked workers with real reachability status.
   */
  readVoiceEvidence(
    coordinatorThreadId: string,
    options?: { readonly canOpenThread?: (threadId: string) => boolean },
  ): ReadonlyArray<CoordinatorVoiceEvidenceItem> {
    const coordinator = this.#ports.readThread(coordinatorThreadId);
    if (
      coordinator === undefined ||
      coordinator.completedAt !== undefined ||
      !this.#readsAsCoordinator(coordinator)
    ) {
      return [];
    }
    const localItems: Array<CoordinatorVoiceEvidenceItem> = this.#openWorkers(coordinator).map(
      (worker) => {
        const activity = this.#workerActivity(worker);
        const pending = this.#ports.workerPendingRequests?.(String(worker.id)) ?? [];
        const hasApproval = pending.some(
          (item) => item.kind === "permission" || item.kind === "escalation",
        );
        const hasQuestion = pending.some((item) => item.kind === "question");
        const status =
          worker.completedAt !== undefined
            ? ("done" as const)
            : hasApproval
              ? ("needs-approval" as const)
              : hasQuestion
                ? ("needs-question" as const)
                : activity.state === "working"
                  ? ("running" as const)
                  : activity.outcome.latestTurnFailed === true
                    ? ("failed" as const)
                    : ("completed" as const);
        const project = this.#ports.readProject(worker.projectId);
        const updatedAtMs = Date.parse(worker.updatedAt);
        const safeUpdatedAt = Number.isFinite(updatedAtMs) ? updatedAtMs : Date.now();
        const grantActive =
          worker.lifecycle === "active" && project !== undefined && project.lifecycle === "active";
        const visibleToCaller = options?.canOpenThread?.(String(worker.id)) ?? true;
        return {
          workerId: String(worker.id),
          workerTitle: worker.title,
          projectId: String(worker.projectId),
          projectName: project?.name ?? String(worker.projectId),
          mode: "checkout" as const,
          linked: true,
          grantActive,
          visibleToCaller,
          hostReachable: true,
          status,
          summary: pending[0]?.summary ?? describeWorkerOutcome(activity.outcome) ?? status,
          updatedAtMs: safeUpdatedAt,
          evidenceKey: `${String(worker.id)}:${status}:${String(safeUpdatedAt)}`,
        };
      },
    );
    const linkedItems =
      this.#ports.linkedWorkers?.()?.voiceEvidence?.(String(coordinator.id), "checkout") ?? [];
    return [...localItems, ...linkedItems];
  }

  /**
   * Builds a voice briefing and follow-up controller scoped strictly to this
   * coordinator's currently authorized, visible linked workers.
   */
  createVoiceBriefingController(
    coordinatorThreadId: string,
    sendToWorker: CoordinatorVoiceDispatchPort["sendToWorker"],
    options?: { readonly canOpenThread?: (threadId: string) => boolean },
  ): CoordinatorVoiceBriefingController {
    return new CoordinatorVoiceBriefingController({
      readEvidence: () => this.readVoiceEvidence(coordinatorThreadId, options),
      sendToWorker,
    });
  }

  #idle(thread: ThreadWithCheckout): boolean {
    if (thread.lifecycle === "archived" || thread.completedAt !== undefined) return false;
    if (thread.executionPolicy === "plan") return false;
    return this.#ports.threadActivity(thread.id).state === "idle";
  }

  #workerActivity(worker: ThreadWithCheckout) {
    const { state, latestTurn, latestVisibleTurn } = this.#ports.threadActivity(worker.id);
    const settled = worker.completedAt !== undefined;
    return {
      state: settled ? ("done" as const) : state,
      turnId: latestTurn?.id,
      outcome: workerOutcome(
        latestVisibleTurn ? latestVisibleTurn() : latestTurn,
        settled ? worker.settledBy : undefined,
      ),
    };
  }

  #openWorkers(coordinator: ThreadWithCheckout): ReadonlyArray<ThreadWithCheckout> {
    return this.#ports
      .readThreads()
      .filter(
        (thread) =>
          String(thread.coordinatorThreadId) === String(coordinator.id) &&
          thread.lifecycle !== "archived" &&
          thread.completedAt === undefined,
      );
  }

  /**
   * The coordinator's `start` calls in the last hour: the recorded ones, and
   * never fewer than the workers its lineage shows created in that hour, so
   * starts made before the counts were stored still count. Only the record
   * sees a start that proposed or that the host failed to create.
   */
  #startsInLastHour(coordinator: ThreadWithCheckout, now: number): number {
    const created = this.#ports
      .readThreads()
      .filter(
        (thread) =>
          String(thread.coordinatorThreadId) === String(coordinator.id) &&
          now - Date.parse(thread.createdAt) < HOUR_MS,
      ).length;
    return Math.max(created, this.#ports.counts.startsSince(String(coordinator.id), now - HOUR_MS));
  }
}

/** Says in the roster that a thread is not one the coordinator started. */
function describeDirection(direction: ThreadWithCheckout["coordinatorDirection"]): string {
  return direction === undefined
    ? ""
    : `; the person put it under you at ${String(direction.since)}, with its own work under way${direction.wake === true ? "" : ", and it does not wake you"}`;
}

/** Whether a person or an agent settled a thread, and not the host after its turn. */
function settledByAct({ settledBy, completedAt }: ThreadWithCheckout): boolean {
  return (
    completedAt !== undefined &&
    (settledBy === undefined ||
      settledBy === "person" ||
      settledBy === "agent" ||
      settledBy === "marked-done")
  );
}

function modelOf(thread: ThreadWithCheckout): CoordinatorScopeModel {
  return { providerInstanceId: String(thread.providerInstanceId), modelId: String(thread.modelId) };
}

function candidateKey(candidate: WorkerModelRef): string {
  return `${String(candidate.providerInstanceId)}:${String(candidate.modelId)}`;
}

/** A role model's state in the card: ready, or why it is not. */
function statusOf(fact: CoordinatorCandidateFacts): string {
  if (fact.notReady === "not-signed-in") return "not signed in";
  if (fact.notReady === "provider-off") return "turned off";
  if (fact.notReady === "provider-down") return "down";
  if (fact.notReady === "model-not-offered") return "not offered";
  if (fact.usageLimit !== undefined) {
    return fact.usageLimit.until === undefined
      ? "at limit"
      : `at limit until ${workerClockTime(fact.usageLimit.until)}`;
  }
  if (!fact.allowed) return "not allowed here";
  if (!fact.toolsVerified) return "tools not verified";
  return "ready";
}

function refusedAnswer(reason: string, message: string): ToolAnswer {
  return { result: { status: "refused", reason, message }, isError: true };
}

import { THREAD_PROTOCOL, THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  archivedThreadRows,
  decodeArchivedThreadsCursor,
  isArchivedThreadsLimit,
  pageOfArchivedThreads,
} from "../archivedThreadsPage";
import type { ProjectModelSelection } from "../providers/threadProviderMentions";
import type { Journal } from "../persistence/journal";
import type { ImageJobProjection } from "../image/imageJobProjection";
import { folderProjectConversationId } from "./folderProjectConversationBinding";
import {
  ActorId,
  CorrelationId,
  FolderThreadFailure as FolderThreadFailureSchema,
  EventId,
  UtcTimestamp,
  decodeImageGenerationScopeId,
  decodeThreadWithFolderGrant,
  decodeFolderThreadBootstrap,
  decodeThreadId,
  type ThreadId,
  FOLDER_PROJECT_CONVERSATION_AGGREGATE_TYPE,
  FOLDER_PROJECT_CONVERSATION_BOUND_EVENT,
  GlobalSequence,
  decodeThreadWorkingDirectory,
  decodeFolderThreadCommand,
  DEFAULT_FOLDER_THREAD_ACCESS,
  FolderSettings as FolderSettingsSchema,
  type ThreadLiveStep,
  type ThreadTurnProgress,
  type ThreadFinishedReceipt,
  type AggregateVersion,
  type FolderSettings,
  type ThreadWithFolderGrant,
  type ThreadHelperModel,
  type FolderThreadAdoptedSession,
  type FolderArchivedThreads,
  type FolderThreadBootstrap,
  type FolderThreadNavigation,
  type FolderThreadCommand,
  type FolderThreadCommandResult,
  type FolderThreadFailure,
  type FolderTurnRequestId,
  type Project,
  type BindingRevisionId,
  type ProjectAccessLimit,
  type ProjectId,
  type FolderThreadAccess,
  type WorkPlanReturnAccess,
  type ProviderInstance,
  type ProviderModelId,
  type ProviderModelOptionValues,
  type ProviderModel,
  type ProviderProbeResult,
  type WorkStatusDatedItem,
  type FolderTurnState,
  type FolderTurnAccepted,
  type ThreadMessageSteered,
  type FolderTurnUpdated,
  decodeFolderTurnId,
  decodeFolderTurnRequestId,
  ProviderSessionId,
  type ThreadWorkingDirectory,
  USAGE_RESUME_CANCELLED,
  USAGE_RESUME_SCHEDULED,
  type UsageResumeRecord,
  type WindowId,
  type EventActor,
  MAX_FOLDERLESS_TRANSCRIPT_SEARCH_HITS,
  MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH,
  type FolderTranscriptSearch,
  type ImportedSessionHistory,
  type FolderThreadNavigationRuntime,
  type ToolExtensionId,
  personalSignInRefusals,
  type ThreadUsageLimitContinuation,
} from "@octant/contracts";
import { journalThreadMessageSteered } from "../messageQueue/threadMessageSteeredRecord";
import {
  clipTranscriptSearchSnippet,
  normalizeSearchText,
} from "../persistence/transcriptSearchText";
import { Schema } from "effect";
import { unsupportedModelOptionValues } from "@octant/domain/folderless-thread-policy";
import {
  deriveCoordinatorProgress,
  type CoordinatorProgressThreadFacts,
} from "@octant/domain/coordinator-progress-policy";
import {
  extractFolderTurnMaterialOutcome,
  isSilentCoordinatorTurnCompletion,
} from "@octant/domain/coordinator-quiet-policy";
import { copiedMessageSender } from "@octant/domain/message-sender-policy";
import { selectCompletionReceiptId } from "@octant/domain/finished-receipt-policy";
import {
  defaultFullAccessSandboxFor,
  fullAccessSandboxSupported,
  guardrailLowered,
  permissionModeOf,
  projectLimitRefusal,
  threadAccessRaised,
  folderThreadAccessWithinProjectLimit,
  workLevelChangeTarget,
  folderProjectNewThreadAccess,
  workPlanReturnOf,
  folderAccessOf,
} from "@octant/domain/guardrail-policy";
import {
  decodeGuardrailAccessRaised,
  decodeGuardrailLevelChange,
  decodeGuardrailLevelLowered,
  GUARDRAIL_ACCESS_RAISED,
  GUARDRAIL_LEVEL_CHANGED,
  GUARDRAIL_LEVEL_LOWERED,
} from "@octant/contracts/guardrail-lowering";
import type { PermissionMode, ProviderInstanceId } from "@octant/contracts/providers";
import {
  assertProviderAllowedByProjectPolicy,
  defaultShellSettings,
  decideProviderAccountMove,
  decideUsageLimitHandoff,
  decideUsageLimitHandoffSetting,
  hasWorkToolAuthority,
  withUsageLimitHandoff,
  withUsageLimitContinuation,
  withUsageLimitHandoffOutcome,
  type UsageLimitHandedOff,
  ProjectProviderPolicyRejected,
  resolveStrict,
  STRICT_REFUSES_FULL_ACCESS_RUN_FLAG,
  workProjectKeepsStatusFile,
  currentUsageLimitStop,
  limitedThreadFact,
} from "@octant/domain";
import {
  sameThreadHelperModel,
  THREAD_HELPER_MODEL_REFUSALS,
  threadHelperModelRefusal,
} from "@octant/domain/thread-helper-model-policy";
import {
  completedThreadArchiveDue,
  inactiveSettleDue,
  maySettleQuietAutomation,
  decideCompleteThread,
  restAfterReport,
  restAfterReportFailure,
  threadShelf,
  threadWoke,
  unfinishedWorkRefusal,
  type ThreadUnfinishedWork,
  decideSnoozeThread,
} from "@octant/domain/thread-completion-policy";
import { snoozeActivity } from "../inactiveThreadActivity";
import {
  createThread,
  editThread,
  nextThreadRevision,
  withoutThreadRest,
  type ThreadLifecycleEdit,
} from "@octant/domain/thread-lifecycle";
import type { InactiveSettleInput, InactiveSettleOutcome } from "../inactiveThreadSettleSweep";
import type { SidebarThreadStatusInput } from "@octant/domain/sidebar-thread-status-policy";
import {
  THREAD_MOVE_REFUSALS,
  decideThreadMove,
  folderRelativeTo,
} from "@octant/domain/thread-project-move-policy";
import { isRoutineHostScope, ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { createHash } from "node:crypto";
import {
  INHERITED_MARK_REFUSAL,
  journalWithInheritedMark,
  type InheritedExternalContentMark,
  type RecordExternalContentIngestion,
} from "../context/inheritedExternalContentMark";
import type {
  PreparedTerminalSession,
  TerminalSessionImportPort,
} from "../terminalSessions/terminalSessionImports";
import type {
  CompletedThreadArchiveInput,
  CompletedThreadArchiveOutcome,
} from "../completedThreadArchiveSweep";
import {
  issueContextFailureCategory,
  prepareOptionalIssueContext,
  type GithubIssueContextService,
} from "../github/githubIssueContextService";
import {
  linearIssueContextFailureCategory,
  prepareOptionalLinearIssueContext,
  type LinearIssueContextService,
} from "../plugins/linear/linearIssueContextService";

type GithubIssueContextPort = Pick<
  GithubIssueContextService,
  | "prepare"
  | "bindCreatedThread"
  | "peekFramedForFirstTurn"
  | "consumeFramedForFirstTurn"
  | "takeFramedForFirstTurn"
>;

type LinearIssueContextPort = Pick<
  LinearIssueContextService,
  | "prepare"
  | "bindCreatedThread"
  | "peekFramedForFirstTurn"
  | "consumeFramedForFirstTurn"
  | "takeFramedForFirstTurn"
>;
import {
  ConcurrencyConflict,
  JournalWriteFailed,
  ThreadIdInUse,
  persistenceFailureMessage,
} from "../persistence/journalErrors";
import { ProjectionApplicationFailed } from "../persistence/projection";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { nativeSessionHistoryAppend } from "../providers/nativeSessionHistory";
import { FolderThreadProjection } from "./folderThreadProjection";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";

const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeProviderSessionId = Schema.decodeUnknownSync(ProviderSessionId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeTurnSequence = Schema.decodeUnknownSync(GlobalSequence);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const decodeFolderThreadFailure = Schema.decodeUnknownSync(FolderThreadFailureSchema);
const decodeFolderSettings = Schema.decodeUnknownSync(FolderSettingsSchema);
/** Work's defaults are one aggregate, like Code's. */
const FOLDER_SETTINGS_AGGREGATE_ID = "00000000-0000-4000-8000-000000000030";

const SERVER_THREAD_STAYS_IN_FOLDER =
  "A thread in a Project on a server works in that Project's folder there, so it cannot move to another folder or Project.";

export interface FolderThreadServiceDependencies {
  readonly moveHeld?: (threadId: string) => boolean;
  readonly persistence: {
    readonly status: () => {
      readonly state: string;
      readonly integrity: string;
    };
    readonly readShellSettings: () =>
      | { readonly settings: { readonly folderThreadsEnabled: boolean } }
      | undefined;
    readonly readProject: (projectId: ProjectId) => Project | undefined;
    readonly readProviderInstance: (instanceId: ProviderInstanceId) => ProviderInstance | undefined;
    readonly imageJobProjection?: Pick<ImageJobProjection, "listByScope">;
    readonly journal: {
      append: (request: {
        readonly aggregate: {
          readonly aggregateType: string;
          readonly aggregateId: string;
        };
        readonly expectedVersion: number;
        readonly events: ReadonlyArray<{
          readonly eventId: string;
          readonly eventName: string;
          readonly eventVersion: 1;
          readonly correlationId: string;
          readonly actor: EventActor;
          readonly occurredAt: string;
          readonly payload: unknown;
        }>;
      }) => void;
      /** One journal unit; a creation with an inherited mark needs it. */
      readonly transaction?: <A>(body: () => A) => A;
      /** Aggregate replay; folder Project conversation bindings read it. */
      readonly replayAggregate?: Journal["replayAggregate"];
    };
  };
  readonly projects: {
    readonly bootstrap: (authenticatedWindowId: WindowId) => Promise<{
      readonly active: ReadonlyArray<{
        readonly id: ProjectId;
        readonly type: string;
        readonly lifecycle: string;
      }>;
      readonly archived: ReadonlyArray<unknown>;
    }>;
  };
  readonly projection: FolderThreadProjection;
  readonly turnProjection: {
    readonly listForThread: (threadId: ThreadId) => ReadonlyArray<FolderTurnState>;
    readonly latestForThread?: (threadId: ThreadId) => FolderTurnState | undefined;
    readonly hasChildObservations?: (threadId: ThreadId) => boolean;
    /**
     * The journal position of the thread's latest turn event, which a client
     * compares with how far it has read; absent when the thread has none.
     */
    readonly lastSequenceOf?: (threadId: ThreadId) => number | undefined;
    /** Latest journal position observed for one turn request; used for coordinator unread rules. */
    readonly turnLastSequenceOf?: (requestId: FolderTurnRequestId) => number | undefined;
    /** Takes a fork's carried turns once they are journaled; absent, a fork is refused. */
    readonly apply?: (event: FolderTurnAccepted | FolderTurnUpdated) => void;
    /** Takes what the person sent into a carried turn while it ran. */
    readonly applySteeredMessage?: (record: ThreadMessageSteered) => void;
  };
  /** Whether a thread is marked as having taken in outside content now. */
  readonly isMarked?: (threadId: ThreadId) => boolean;
  /** The workflow whose run claimed this turn, by name; that run alone continues it. */
  readonly workflowOwnerOfTurn?: (threadId: string, turnId: string) => string | undefined;
  readonly probeProvider?: (
    providerInstanceId: ProviderInstanceId,
    selection?: ProjectModelSelection,
  ) => Promise<ProviderProbeResult>;
  /**
   * Runs Verify tools for a direct-endpoint model nobody has verified yet,
   * before its tool authority is read. Never rejects.
   */
  readonly verifyModelToolsOnFirstUse?: (
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ) => Promise<void>;
  readonly readProviderModel?: (
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ) => ProviderModel | undefined;
  readonly uuid: () => string;
  readonly clock: () => string;
  readonly workingDirectories: {
    readonly resolve: (
      authoritativeRoot: string,
      workingDirectory: ThreadWorkingDirectory,
    ) => Promise<string>;
  };
  readonly onWorkingDirectoryChanged: (scope: {
    readonly mode: typeof THREAD_ROUTE.folder;
    readonly projectId: ProjectId;
    readonly threadId: ThreadId;
  }) => Promise<void>;
  /**
   * Live run-state fold used by the Work board. Optional so unit tests that
   * only exercise thread CRUD need not wire turns; an absent observer leaves
   * the bootstrap runtime list empty.
   */
  readonly observeRuntime?: (
    threadId: ThreadId,
    latestTurn?: FolderTurnState,
    /** Batch reads already have the Project in the listed snapshot. */
    projectId?: ProjectId,
  ) => FolderThreadRuntimeActivity | Promise<FolderThreadRuntimeActivity>;
  /**
   * Reads the most urgent dated line in a folder Project's `STATUS.md`, when
   * one has passed or is near. Optional so unit tests that
   * only exercise thread CRUD need not wire status files; an absent reader
   * leaves no follow-up marks on the navigation payload.
   */
  readonly projectDueReminder?: (
    projectId: ProjectId,
    canonicalRoot: string,
  ) => Promise<WorkStatusDatedItem | undefined>;
  readonly issueContext?: GithubIssueContextPort;
  readonly terminalSessions?: TerminalSessionImportPort;
  readonly linearIssueContext?: LinearIssueContextPort;
  /**
   * Journals the outside-content mark a thread made from a marked thread
   * starts with. Without it such a thread is refused; an unmarked source
   * needs nothing.
   */
  readonly recordExternalContentIngestion?: RecordExternalContentIngestion;
  readonly serverProjects?: ServerFolderProjectThreads;
  /**
   * The connectors the person marked to be offered in every new thread. A new
   * thread or a fork copies them as they stand, and its turns read only that
   * copy, so a later change never alters a thread that already started.
   */
  readonly newThreadOfferIds?: () => ReadonlyArray<ToolExtensionId>;
  /** Reads the thread's latest finished receipt so Done attaches fresh proof. */
  readonly readLatestFinishedReceipt?: (threadId: string) => ThreadFinishedReceipt | undefined;
  /** The person's Settings choice to put a thread away once it is marked Done; absent is off. */
  readonly putAwayWhenDone?: () => boolean;
  /** A side task or child run the thread started that is not done, which holds every settle. */
  readonly unfinishedWork?: (threadId: string) => ThreadUnfinishedWork | undefined;
  /**
   * Whether the thread holds an open follow-up suggestion, which keeps the host
   * from settling it by itself. A person's Settle and Mark done never ask.
   */
  readonly openFollowUps?: (threadId: string) => boolean;
  /**
   * Earliest time each folder thread began waiting between turns (live tasks,
   * wake-ups, or working subagents), for the sidebar Waiting status.
   * The ids narrow only the read of provider child observations.
   */
  readonly threadsWaitingSince?: (threadIds?: ReadonlyArray<string>) => ReadonlyMap<string, string>;
  /** Running child subagent counts keyed by parent thread id, for sidebar rows. */
  readonly runningSubagentCounts?: () => ReadonlyMap<string, number>;
  /** Starting or running terminal counts keyed by folder thread id, for sidebar rows. */
  readonly runningTerminalCounts?: () => ReadonlyMap<string, number>;
  /** Active designated Work coordinator thread ids, included in bootstrap and navigation. */
  readonly coordinatorThreadIds?: () => ReadonlyArray<ThreadId>;
  /**
   * Snapshot-scoped resolver for whether coordinator progress lines may
   * include worker titles and live tool arguments for a destination Project.
   * Called at most once per Work navigation read, and only when at least one
   * coordinator exists. Defaults to false (fail-closed).
   */
  readonly readWorkerTitlePolicy?: () => (projectId: ProjectId) => boolean;
  /**
   * Whether model roles are set up for helpers, read when a thread's helper
   * choice names them. Absent, none are.
   */
  readonly helperModelRolesSetUp?: () => boolean;
}

/**
 * The folder Projects bound to a folder on a registered server. They are a
 * catalog of their own, so `readProject` never names one; a thread there is
 * created against the binding its Project derives, and nothing here resolves
 * its folder, which is a path on the server.
 */
export interface ServerFolderProjectThreads {
  /** The binding a new thread in this server folder Project is created against. */
  readonly bindingRevisionId: (projectId: ProjectId) => BindingRevisionId | undefined;
  /** Whether the thread runs in a server folder Project, on the binding that Project derives. */
  readonly holdsThread: (thread: ThreadWithFolderGrant) => boolean;
}

/** Host-only facts a caller adds to a command; the wire commands cannot carry them. */
export interface FolderThreadExecutionContext {
  /** The receiver binds the new thread, retained content and receipt in the same transaction. */
  readonly commitPersonalMove?: (write: () => void) => void;
  /**
   * Who a Complete is recorded as: set only by the host when an agent's
   * organize action runs it. No wire command carries it.
   */
  readonly settledBy?: "agent";
  /** Final Browser CAS and journal write run without yielding; never decoded from HTTP. */
  readonly commitBrowserProfile?: (persist: () => void) => boolean;
  /**
   * The outside-content mark a thread this command creates starts with, set
   * by a host caller that makes it from a marked thread (a follow-up).
   */
  readonly inheritedMark?: InheritedExternalContentMark;
  /**
   * Who asked, as the route resolved it from the authenticated principal: a
   * paired device's change is journaled as that device. Absent means the
   * person at this host.
   */
  readonly actor?: EventActor;
  /**
   * Set only by the host's Work coordinator when creating a sibling Work worker
   * thread. No wire command carries it.
   */
  readonly coordinatorThreadId?: ThreadId;
  /**
   * Set only by the route, on a command that sets a thread's helper choice,
   * once it resolved the caller as the person: a window on this host or a
   * device they paired. The choice is accepted only with it, so no routine,
   * automation or agent tool sets one. No wire command carries it.
   */
  readonly fromPerson?: true;
  /**
   * Set only by the host's usage-limit defaults when the person's "Resume at
   * reset by default" setting arms a resume: the record says so. No wire
   * command carries it.
   */
  readonly usageResumeOrigin?: "default";
}

/** A restart interruption and a turn copied from a fork source are not failures in this thread. */
export function folderTurnFailed(turn: FolderTurnState): boolean {
  return (
    turn.status === "failed" &&
    turn.failure?.category !== "interrupted" &&
    turn.carriedFrom === undefined
  );
}

// Activity pinning is permitted on permanent Project conversations independently
// of the icon rail; all lifecycle, placement, and naming mutations remain owned
// by the Project.
const PROJECT_OWNED_ACTIONS: ReadonlySet<FolderThreadCommand["kind"]> = new Set<
  FolderThreadCommand["kind"]
>([
  THREAD_COMMAND.folder.changeLifecycle,
  THREAD_COMMAND.folder.complete,
  THREAD_COMMAND.folder.confirmCompletion,
  THREAD_COMMAND.folder.setAutoSettle,
  THREAD_COMMAND.folder.rename,
  THREAD_COMMAND.folder.snooze,
  THREAD_COMMAND.folder.snoozeAtUsageReset,
  THREAD_COMMAND.folder.move,
]);

export class FolderThreadServiceError extends Error {
  override readonly name = "FolderThreadServiceError";

  constructor(readonly failure: FolderThreadFailure) {
    super(failure.message);
  }
}

export class FolderThreadService {
  readonly #moveHeld: FolderThreadServiceDependencies["moveHeld"];
  readonly #persistence: FolderThreadServiceDependencies["persistence"];
  readonly #projects: FolderThreadServiceDependencies["projects"];
  readonly #projection: FolderThreadProjection;
  readonly #turnProjection: FolderThreadServiceDependencies["turnProjection"];
  readonly #isMarked: FolderThreadServiceDependencies["isMarked"];
  readonly #workflowOwnerOfTurn: FolderThreadServiceDependencies["workflowOwnerOfTurn"];
  readonly #probeProvider: FolderThreadServiceDependencies["probeProvider"];
  readonly #verifyModelToolsOnFirstUse: FolderThreadServiceDependencies["verifyModelToolsOnFirstUse"];
  readonly #readProviderModel: FolderThreadServiceDependencies["readProviderModel"];
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #workingDirectories: FolderThreadServiceDependencies["workingDirectories"];
  readonly #onWorkingDirectoryChanged: FolderThreadServiceDependencies["onWorkingDirectoryChanged"];
  readonly #observeRuntime?: FolderThreadServiceDependencies["observeRuntime"];
  readonly #projectDueReminder?: FolderThreadServiceDependencies["projectDueReminder"];
  readonly #issueContext?: GithubIssueContextPort;
  readonly #terminalSessions: TerminalSessionImportPort | undefined;
  readonly #linearIssueContext?: LinearIssueContextPort;
  readonly #recordExternalContentIngestion: RecordExternalContentIngestion | undefined;
  readonly #serverProjects: ServerFolderProjectThreads | undefined;
  readonly #newThreadOfferIds: (() => ReadonlyArray<ToolExtensionId>) | undefined;
  readonly #readLatestFinishedReceipt:
    | ((threadId: string) => ThreadFinishedReceipt | undefined)
    | undefined;
  readonly #putAwayWhenDone: () => boolean;
  readonly #unfinishedWork: FolderThreadServiceDependencies["unfinishedWork"];
  readonly #openFollowUps: FolderThreadServiceDependencies["openFollowUps"];
  readonly #threadsWaitingSince: FolderThreadServiceDependencies["threadsWaitingSince"];
  readonly #runningSubagentCounts: FolderThreadServiceDependencies["runningSubagentCounts"];
  readonly #runningTerminalCounts: FolderThreadServiceDependencies["runningTerminalCounts"];
  readonly #coordinatorThreadIds: FolderThreadServiceDependencies["coordinatorThreadIds"];
  readonly #readWorkerTitlePolicy: FolderThreadServiceDependencies["readWorkerTitlePolicy"];
  readonly #helperModelRolesSetUp: FolderThreadServiceDependencies["helperModelRolesSetUp"];

  constructor(dependencies: FolderThreadServiceDependencies) {
    this.#moveHeld = dependencies.moveHeld;
    this.#readLatestFinishedReceipt = dependencies.readLatestFinishedReceipt;
    this.#putAwayWhenDone = dependencies.putAwayWhenDone ?? (() => false);
    this.#unfinishedWork = dependencies.unfinishedWork;
    this.#openFollowUps = dependencies.openFollowUps;
    this.#threadsWaitingSince = dependencies.threadsWaitingSince;
    this.#runningSubagentCounts = dependencies.runningSubagentCounts;
    this.#runningTerminalCounts = dependencies.runningTerminalCounts;
    this.#coordinatorThreadIds = dependencies.coordinatorThreadIds;
    this.#readWorkerTitlePolicy = dependencies.readWorkerTitlePolicy;
    this.#helperModelRolesSetUp = dependencies.helperModelRolesSetUp;
    this.#persistence = dependencies.persistence;
    this.#projects = dependencies.projects;
    this.#projection = dependencies.projection;
    this.#probeProvider = dependencies.probeProvider;
    this.#verifyModelToolsOnFirstUse = dependencies.verifyModelToolsOnFirstUse;
    this.#readProviderModel = dependencies.readProviderModel;
    this.#turnProjection = dependencies.turnProjection;
    this.#isMarked = dependencies.isMarked;
    this.#workflowOwnerOfTurn = dependencies.workflowOwnerOfTurn;
    this.#uuid = dependencies.uuid;
    this.#clock = dependencies.clock;
    this.#workingDirectories = dependencies.workingDirectories;
    this.#onWorkingDirectoryChanged = dependencies.onWorkingDirectoryChanged;
    this.#recordExternalContentIngestion = dependencies.recordExternalContentIngestion;
    this.#serverProjects = dependencies.serverProjects;
    this.#newThreadOfferIds = dependencies.newThreadOfferIds;
    if (dependencies.observeRuntime !== undefined) {
      this.#observeRuntime = dependencies.observeRuntime;
    }
    if (dependencies.projectDueReminder !== undefined) {
      this.#projectDueReminder = dependencies.projectDueReminder;
    }
    if (dependencies.issueContext !== undefined) {
      this.#issueContext = dependencies.issueContext;
    }
    this.#terminalSessions = dependencies.terminalSessions;
    if (dependencies.linearIssueContext !== undefined) {
      this.#linearIssueContext = dependencies.linearIssueContext;
    }
  }

  /** Called only after the owner route verifies its host/target-bound unlock. */
  changeOwnerAccess(input: {
    readonly threadId: ThreadId;
    readonly expectedVersion: number;
    readonly access: FolderThreadAccess;
    readonly ownerMemberId: string;
    readonly freshFull: boolean;
  }): ThreadWithFolderGrant {
    this.#assertReady();
    const current = this.#projection.read(input.threadId);
    if (current === undefined) throw this.#failure("invalid", "Thread was not found.");
    if (current.version !== input.expectedVersion)
      throw this.#failure("stale", "State changed. Reload and unlock again.");
    if (input.access === "full-access" && !input.freshFull)
      throw this.#failure(
        "unauthorized",
        "Full access needs a fresh owner unlock for this change.",
      );
    const project = this.#persistence.readProject(current.projectId);
    if (
      project?.type !== THREAD_ROUTE.folder ||
      project.lifecycle !== "active" ||
      current.lifecycle !== "active"
    )
      throw this.#failure("unauthorized", "The thread or Project is unavailable.");
    this.#requireWithinProjectLimit(project, input.access);
    if (
      current.bindingRevisionId !== undefined &&
      String(current.bindingRevisionId) !== String(project.bindingHistory.at(-1)?.revisionId)
    )
      throw this.#failure("stale", "Project binding changed. Reload and unlock again.");
    const updated = decodeThreadWithFolderGrant({
      ...threadAtAccess(current, input.access),
      version: current.version + 1,
      updatedAt: decodeTimestamp(this.#clock()),
    });
    const actor: EventActor = {
      kind: "owner-unlock",
      actorId: decodeActorId(input.ownerMemberId),
      memberId: input.ownerMemberId,
    };
    this.#inUnit(() => {
      this.#append(
        current.id,
        current.version,
        "thread.updated@1",
        { kind: "thread-updated", thread: updated },
        actor,
      );
      this.#journalLevelChange(
        {
          scope: "thread",
          from: workModeOfAccess(current.access),
          to: workModeOfAccess(updated.access),
          projectId: current.projectId,
          threadId: String(current.id),
        },
        actor,
      );
    });
    this.#projection.apply({ kind: "thread-updated", thread: updated });
    return updated;
  }

  /**
   * The person approved the agent's own ask to plan first, or to leave Plan
   * with its plan: the thread moves to Plan, remembering the guarded level it
   * left, or back to that level, never to Full access. Worked out from the
   * thread as it is now, so a person who lowered the level while the ask was
   * open gets the plan's return at that lower level. Journaled as the person
   * who answered, like a change from the level menu.
   */
  changeLevelAtAgentRequest(input: {
    readonly threadId: ThreadId;
    readonly kind: "enter-plan" | "exit-plan";
    readonly actor: EventActor;
  }):
    | { readonly status: "changed"; readonly thread: ThreadWithFolderGrant }
    | { readonly status: "refused"; readonly message: string } {
    this.#assertReady();
    const refused = {
      status: "refused",
      message: "The thread's level could not be changed. Change it from the level menu.",
    } as const;
    const current = this.#projection.read(input.threadId);
    const project =
      current === undefined ? undefined : this.#persistence.readProject(current.projectId);
    if (
      current === undefined ||
      current.lifecycle !== "active" ||
      project?.type !== THREAD_ROUTE.folder ||
      project.lifecycle !== "active"
    )
      return refused;
    // Leaving Plan applies only to a thread still in Plan, and entering it
    // only to one outside: an answer the thread already moved past changes
    // nothing.
    if ((input.kind === "exit-plan") !== (current.access === "plan")) return refused;
    const target = workLevelChangeTarget(current, input.kind);
    // Neither target is Full access, so the sandbox choice is dropped as
    // the level menu drops it.
    const { fullAccessSandbox: _sandbox, ...unsandboxed } = current;
    const updated = decodeThreadWithFolderGrant({
      ...threadAtAccess(unsandboxed, target.to, target.planReturnAccess),
      version: current.version + 1,
      updatedAt: decodeTimestamp(this.#clock()),
    });
    try {
      this.#inUnit(() => {
        this.#append(
          current.id,
          current.version,
          "thread.updated@1",
          { kind: "thread-updated", thread: updated },
          input.actor,
        );
        this.#journalLevelChange(
          {
            scope: "thread",
            from: workModeOfAccess(current.access),
            to: workModeOfAccess(updated.access),
            projectId: current.projectId,
            threadId: String(current.id),
          },
          input.actor,
        );
      });
    } catch (error) {
      if (error instanceof ConcurrencyConflict) return refused;
      throw error;
    }
    this.#projection.apply({ kind: "thread-updated", thread: updated });
    return { status: "changed", thread: updated };
  }

  /**
   * Journals, as the person, that an empty thread continues a provider
   * session begun outside Octant. The session read things Octant never saw,
   * so the thread is marked as carrying outside content first; a thread that
   * cannot be marked, or that changed since `current` was read, is refused.
   */
  recordAdoptedSession(
    current: ThreadWithFolderGrant,
    adopted: FolderThreadAdoptedSession,
    history?: ImportedSessionHistory,
    /** Who asked: the local person or the paired device; absent, the local person. */
    actor?: EventActor,
  ):
    | { readonly status: "recorded"; readonly thread: ThreadWithFolderGrant }
    | { readonly status: "refused"; readonly message: string } {
    this.#assertReady();
    const latest = this.#projection.read(current.id);
    if (latest === undefined || latest.version !== current.version)
      return { status: "refused", message: "This thread changed. Try again." };
    const marked = this.#recordExternalContentIngestion?.({
      threadId: String(current.id),
      provenance: { origin: "external-content", sourceLabel: "adopted-provider-session" },
      contentReference: `adopted-session-${createHash("sha256")
        .update(`${String(adopted.providerInstanceId)}\0${adopted.nativeSessionId}`)
        .digest("hex")}`,
      correlationId: this.#uuid(),
      authorized: true,
      actor: actor ?? { kind: "local-user", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) },
    });
    if (marked === undefined || (marked.kind !== "recorded" && marked.kind !== "already-recorded"))
      return {
        status: "refused",
        message: "The thread could not be marked as carrying outside content.",
      };
    const updated = decodeThreadWithFolderGrant({
      ...latest,
      adoptedSession: adopted,
      version: latest.version + 1,
      updatedAt: decodeTimestamp(this.#clock()),
    });
    // One journal unit: the adoption and the earlier conversation it imports
    // are recorded together or not at all.
    const record = () => {
      this.#append(
        latest.id,
        latest.version,
        "thread.updated@1",
        { kind: "thread-updated", thread: updated },
        actor,
      );
      if (history === undefined) return;
      this.#persistence.journal.append(
        nativeSessionHistoryAppend({
          threadId: String(latest.id),
          mode: THREAD_ROUTE.folder,
          providerInstanceId: adopted.providerInstanceId,
          nativeSessionId: adopted.nativeSessionId,
          history,
          eventId: this.#uuid(),
          correlationId: this.#uuid(),
          actor: actor ?? { kind: "local-user", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) },
          occurredAt: this.#clock(),
        }),
      );
    };
    try {
      // Called on the journal itself: its transaction reads the journal's own
      // state, and a detached call threw and dropped the adoption.
      const journal = this.#persistence.journal;
      if (journal.transaction === undefined) record();
      else journal.transaction(record);
    } catch (error) {
      if (error instanceof ConcurrencyConflict)
        return { status: "refused", message: "This thread changed. Try again." };
      throw error;
    }
    this.#projection.apply({ kind: "thread-updated", thread: updated });
    return { status: "recorded", thread: updated };
  }

  /**
   * One page of archived threads in Projects this window may use, newest first.
   * The projection is in memory, so the gain over bootstrap is answer size, not
   * a database read.
   */
  async archivedThreads(
    authenticatedWindowId: WindowId,
    request: { readonly limit: number; readonly before?: string },
  ): Promise<FolderArchivedThreads> {
    this.#assertReady();
    if (!isArchivedThreadsLimit(request.limit)) {
      throw this.#failure("invalid", "Archive page size is invalid.");
    }
    const before =
      request.before === undefined ? undefined : decodeArchivedThreadsCursor(request.before);
    if (request.before !== undefined && before === undefined) {
      throw this.#failure("invalid", "Archive cursor is invalid.");
    }
    const accessible = await this.#activeWorkProjectIds(authenticatedWindowId);
    const archived = this.#projection
      .list()
      .filter(
        (thread) =>
          thread.lifecycle === "archived" &&
          (accessible.has(String(thread.projectId)) ||
            this.#serverProjects?.holdsThread(thread) === true),
      );
    const rows = archivedThreadRows(archived, before, request.limit + 1);
    return pageOfArchivedThreads(rows, request.limit, before?.order);
  }

  /**
   * One thread this window may use, archived or not. Bootstrap leaves archived
   * threads out, so a window or phone that opens one (from the Archive page or
   * search) reads it here.
   */
  async thread(authenticatedWindowId: WindowId, threadId: string): Promise<ThreadWithFolderGrant> {
    this.#assertReady();
    const found = this.#projection.list().find((thread) => String(thread.id) === threadId);
    const accessible = await this.#activeWorkProjectIds(authenticatedWindowId);
    if (
      found === undefined ||
      !(
        accessible.has(String(found.projectId)) || this.#serverProjects?.holdsThread(found) === true
      )
    ) {
      throw this.#failure("invalid", "Thread was not found.");
    }
    return found;
  }

  /** Work settings alone, for a reader that needs no thread list. */
  settings(): FolderSettings {
    this.#assertReady();
    return this.#currentSettings();
  }

  async bootstrap(authenticatedWindowId: WindowId): Promise<FolderThreadBootstrap> {
    this.#assertReady();
    try {
      const accessible = await this.#activeWorkProjectIds(authenticatedWindowId);
      // Archived threads page through `archivedThreads`: a list that carried
      // them grew with history and, for a paired device, toward its answer cap.
      const threads = this.#projection
        .list()
        .filter(
          (thread) =>
            thread.lifecycle !== "archived" &&
            (accessible.has(String(thread.projectId)) ||
              this.#serverProjects?.holdsThread(thread) === true),
        );
      const coordinatorThreadIds = this.#visibleCoordinatorThreadIds(threads);
      const projectConversationIds = this.#visibleProjectConversationIds(threads);
      const runtime = await this.#runtimeRows(
        threads,
        "bootstrap",
        undefined,
        coordinatorThreadIds,
        projectConversationIds,
      );
      const activity = this.#visibleActivity(threads, runtime);
      return decodeFolderThreadBootstrap({
        threads,
        runtime,
        ...(activity === undefined ? {} : { activity }),
        settings: this.#currentSettings(),
        ...(coordinatorThreadIds === undefined ? {} : { coordinatorThreadIds }),
        ...(projectConversationIds === undefined ? {} : { projectConversationIds }),
      });
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  /** Turns on message wake on a newly designated Work coordinator thread if off. */
  enableMessageWakeForCoordinator(threadId: ThreadId, actor: EventActor): void {
    const current = this.#projection.read(threadId);
    if (current === undefined || current.lifecycle !== "active" || current.messageWake === true) {
      return;
    }
    const updated = decodeThreadWithFolderGrant({
      ...current,
      messageWake: true,
      version: current.version + 1,
      updatedAt: decodeTimestamp(this.#clock()),
    });
    this.#append(
      current.id,
      current.version,
      "thread.updated@1",
      { kind: "thread-updated", thread: updated },
      actor,
    );
    this.#projection.apply({ kind: "thread-updated", thread: updated });
  }

  async #runtimeRows(
    threads: ReadonlyArray<ThreadWithFolderGrant>,
    kind: "navigation" | "bootstrap",
    projects?: ReadonlyMap<string, Project | undefined>,
    coordinatorThreadIds?: ReadonlyArray<ThreadId>,
    projectConversationIds?: ReadonlyArray<ThreadId>,
  ): Promise<ReadonlyArray<FolderThreadNavigationRuntime>> {
    const reminders = await this.#dueRemindersByThread(threads, projects);
    const waits = this.#visibleWaits(threads);
    const runningSubagents = this.#runningSubagentCounts?.();
    const runningTerminals = this.#runningTerminalCounts?.();
    const coordinatorSet = new Set((coordinatorThreadIds ?? []).map(String));
    const conversationSet = new Set((projectConversationIds ?? []).map(String));
    const hasCoordinators = coordinatorSet.size > 0 || conversationSet.size > 0;
    if (
      kind === "bootstrap" &&
      this.#observeRuntime === undefined &&
      reminders.size === 0 &&
      !waits?.size &&
      !runningSubagents?.size &&
      !runningTerminals?.size &&
      !hasCoordinators
    )
      return [];
    const runtime: FolderThreadNavigationRuntime[] = [];
    for (const thread of threads) {
      let turn = this.#latestTurn(thread.id);
      let activity: FolderThreadRuntimeActivity | Promise<FolderThreadRuntimeActivity> =
        this.#observeRuntime?.(thread.id, turn, thread.projectId) ?? { executing: false };
      if (activity instanceof Promise) {
        activity = await activity;
        // Only an asynchronous observer can yield to a newer turn mid-row.
        turn = this.#latestTurn(thread.id);
      }
      // Most rows have only a position and a timestamp. Set optional fields
      // directly to avoid spreading several empty records per idle thread.
      const row: {
        -readonly [K in keyof FolderThreadNavigationRuntime]: FolderThreadNavigationRuntime[K];
      } = {
        threadId: thread.id,
        executing: activity.executing,
      };
      const waiting = this.#waitingFacts(thread, activity, turn);
      if (waiting !== undefined) Object.assign(row, waiting);
      if (activity.turnStartedAt !== undefined)
        row.turnStartedAt = decodeTimestamp(activity.turnStartedAt);
      if (activity.liveStep !== undefined) row.liveStep = activity.liveStep;
      if (activity.turnProgress !== undefined) row.turnProgress = activity.turnProgress;
      const due = reminders.get(thread.id);
      if (due !== undefined) row.followUpDue = due;
      const waitingSince = this.#waitingSinceFor(thread, activity, row, waits);
      if (waitingSince !== undefined) row.waitingSince = waitingSince;
      const subagents = runningSubagents?.get(thread.id) ?? 0;
      if (subagents > 0) row.runningSubagentCount = subagents;
      const terminals = runningTerminals?.get(thread.id) ?? 0;
      if (terminals > 0) row.runningTerminalCount = terminals;
      // A turn advances the read position and list age without touching the thread's updatedAt.
      const sequence = this.#turnProjection.lastSequenceOf?.(thread.id);
      if (sequence !== undefined) row.lastSequence = decodeTurnSequence(sequence);
      if (turn?.updatedAt !== undefined) row.lastTurnAt = turn.updatedAt;
      runtime.push(row);
    }
    if (hasCoordinators) {
      // Resolve worker-title policy once per Work navigation snapshot rather
      // than reading settings SQL on every listed thread and coordinator.
      const allowWorkerTitlesForProject = this.#readWorkerTitlePolicy?.();
      const readImageJobs = (threadId: ThreadId): ReadonlyArray<{ readonly createdAt: string }> => {
        const projection = this.#persistence.imageJobProjection;
        if (projection === undefined) return [];
        try {
          return projection.listByScope(decodeImageGenerationScopeId(String(threadId)));
        } catch {
          return [];
        }
      };
      const factsByThread = new Map<string, CoordinatorProgressThreadFacts>();
      const workersByCoordinator = new Map<string, CoordinatorProgressThreadFacts[]>();
      for (let index = 0; index < threads.length; index += 1) {
        const thread = threads[index];
        const runtimeRow = runtime[index];
        if (thread === undefined || runtimeRow === undefined) continue;
        const latestTurn = this.#turnProjection.listForThread(thread.id).at(-1);
        const lastTurnCompletedAt =
          latestTurn !== undefined && latestTurn.status === "completed"
            ? latestTurn.updatedAt
            : undefined;
        const hasObservedLiveState =
          runtimeRow.executing ||
          runtimeRow.awaitingKind !== undefined ||
          runtimeRow.limited !== undefined;
        const observedAt =
          runtimeRow.lastTurnAt ??
          runtimeRow.waitingSince ??
          runtimeRow.turnStartedAt ??
          (hasObservedLiveState ? thread.updatedAt : undefined);
        const allowTitlesForThread = allowWorkerTitlesForProject?.(thread.projectId) === true;
        const redactedLiveStep =
          !allowTitlesForThread && runtimeRow.liveStep?.kind === "tool"
            ? { kind: "tool" as const, tool: runtimeRow.liveStep.tool }
            : runtimeRow.liveStep;
        const facts: CoordinatorProgressThreadFacts = {
          threadId: String(thread.id),
          title: allowTitlesForThread ? thread.title : undefined,
          executing: runtimeRow.executing,
          awaitingKind: runtimeRow.awaitingKind,
          liveStep: redactedLiveStep,
          latestTurnFailed: runtimeRow.latestTurnFailed === true,
          limited: runtimeRow.limited !== undefined,
          waitingSince: runtimeRow.waitingSince,
          completedAt: thread.completedAt,
          lastTurnCompletedAt,
          updatedAt: observedAt,
        };
        factsByThread.set(String(thread.id), facts);
        if (thread.coordinatorThreadId !== undefined) {
          const ownerId = String(thread.coordinatorThreadId);
          const list = workersByCoordinator.get(ownerId);
          if (list === undefined) workersByCoordinator.set(ownerId, [facts]);
          else list.push(facts);
        }
      }
      for (let index = 0; index < threads.length; index += 1) {
        const thread = threads[index];
        const runtimeRow = runtime[index];
        if (thread === undefined || runtimeRow === undefined) continue;
        const id = String(thread.id);
        if (!coordinatorSet.has(id) && !conversationSet.has(id)) continue;
        const coordinatorFacts = factsByThread.get(id);
        if (coordinatorFacts === undefined) continue;
        const workers = workersByCoordinator.get(id) ?? [];
        const allowWorkerTitles =
          allowWorkerTitlesForProject?.(thread.projectId) === true ||
          workers.some((worker) => worker.title !== undefined);
        const progress = deriveCoordinatorProgress({
          coordinator: coordinatorFacts,
          workers,
          allowWorkerTitles,
        });
        const mutableRuntime = runtimeRow as {
          -readonly [K in keyof FolderThreadNavigationRuntime]: FolderThreadNavigationRuntime[K];
        };
        if (progress !== undefined) {
          mutableRuntime.coordinatorProgress = progress;
        }
        const turns = this.#turnProjection.listForThread(thread.id);
        const latestTurn = turns.at(-1);
        const imageJobs = readImageJobs(thread.id);
        const latestEligible =
          latestTurn !== undefined &&
          (latestTurn.status === "accepted" ||
            latestTurn.status === "running" ||
            latestTurn.status === "completed");
        if (
          latestEligible &&
          runtimeRow.awaitingInput !== true &&
          runtimeRow.latestTurnFailed !== true &&
          isSilentCoordinatorTurnCompletion({
            isCoordinator: true,
            sender: latestTurn.sender,
            ...extractFolderTurnMaterialOutcome(latestTurn, { imageJobs }),
          })
        ) {
          mutableRuntime.routineBackgroundOnly = true;
          for (let priorIndex = turns.length - 2; priorIndex >= 0; priorIndex -= 1) {
            const prior = turns[priorIndex];
            if (prior === undefined) continue;
            const nextTurn = turns[priorIndex + 1];
            const priorSilent =
              prior.status === "completed" &&
              isSilentCoordinatorTurnCompletion({
                isCoordinator: true,
                sender: prior.sender,
                ...extractFolderTurnMaterialOutcome(prior, {
                  imageJobs,
                  nextTurnAcceptedAt: nextTurn?.acceptedAt,
                }),
              });
            if (!priorSilent) {
              const priorSequence = this.#turnProjection.turnLastSequenceOf?.(prior.requestId);
              if (priorSequence !== undefined) {
                mutableRuntime.notableLastSequence = decodeTurnSequence(priorSequence);
              }
              break;
            }
          }
        }
      }
    }
    return runtime;
  }

  /**
   * Filtered by the same access as the thread list: a window that cannot see a
   * thread must not learn that it has run from its position either. Absent
   * when this host keeps no positions, so an older client reads nothing new.
   */
  #visibleActivity(
    threads: ReadonlyArray<ThreadWithFolderGrant>,
    runtime: ReadonlyArray<FolderThreadNavigationRuntime>,
  ): ReadonlyArray<{ readonly threadId: ThreadId; readonly lastSequence: number }> | undefined {
    if (this.#turnProjection.lastSequenceOf === undefined) return undefined;
    const activity = [];
    // A turn may advance while bootstrap awaits the rows. Keep each position
    // paired with the turn observed in that row, even if it had no position.
    if (runtime.length > 0) {
      for (const { threadId, lastSequence } of runtime) {
        if (lastSequence !== undefined) activity.push({ threadId, lastSequence });
      }
      return activity;
    }
    for (const thread of threads) {
      const lastSequence = this.#turnProjection.lastSequenceOf(thread.id);
      if (lastSequence !== undefined) activity.push({ threadId: thread.id, lastSequence });
    }
    return activity;
  }

  #visibleCoordinatorThreadIds(
    threads: ReadonlyArray<ThreadWithFolderGrant>,
  ): ReadonlyArray<ThreadId> | undefined {
    const raw = this.#coordinatorThreadIds?.();
    const conversations = this.#visibleProjectConversationIds(threads) ?? [];
    if ((raw === undefined || raw.length === 0) && conversations.length === 0) return raw;
    const listed = new Set(
      threads
        .filter(
          (thread) => thread.lifecycle === "active" && thread.coordinatorThreadId === undefined,
        )
        .map((thread) => String(thread.id)),
    );
    const merged = new Set<string>();
    const ids: ThreadId[] = [];
    for (const id of [...(raw ?? []), ...conversations]) {
      const key = String(id);
      if (!listed.has(key) || merged.has(key)) continue;
      merged.add(key);
      ids.push(id);
    }
    return ids;
  }

  #visibleProjectConversationIds(
    threads: ReadonlyArray<ThreadWithFolderGrant>,
  ): ReadonlyArray<ThreadId> | undefined {
    const ids: ThreadId[] = [];
    for (const thread of threads) {
      if (thread.lifecycle !== "active" || thread.coordinatorThreadId !== undefined) continue;
      const bound = this.#projection.projectConversationId(thread.projectId);
      if (bound !== undefined && String(bound) === String(thread.id)) {
        ids.push(thread.id);
      }
    }
    return ids.length === 0 ? undefined : ids;
  }

  #visibleWaits(
    threads: ReadonlyArray<ThreadWithFolderGrant>,
  ): ReadonlyMap<string, string> | undefined {
    return this.#threadsWaitingSince?.(
      threads
        .filter((thread) => this.#turnProjection.hasChildObservations?.(thread.id) !== false)
        .map((thread) => String(thread.id)),
    );
  }

  #latestTurn(threadId: ThreadId): FolderTurnState | undefined {
    return this.#turnProjection.latestForThread !== undefined
      ? this.#turnProjection.latestForThread(threadId)
      : this.#turnProjection.listForThread(threadId).at(-1);
  }

  /**
   * What a navigation row says the thread waits on. A turn stopped on a usage
   * limit waits on the provider, so a row whose only wait is that turn says
   * Limited and not that it waits on the person: reported as input, it read as
   * Needs you and ended the thread's snooze to the reset the moment it was set.
   */
  #waitingFacts(
    thread: ThreadWithFolderGrant,
    activity: FolderThreadRuntimeActivity,
    turn: FolderTurnState | undefined,
  ):
    | Pick<
        FolderThreadNavigationRuntime,
        "awaitingInput" | "awaitingKind" | "limited" | "latestTurnFailed" | "stoppedTurnId"
      >
    | undefined {
    if (
      turn?.status !== "waiting" &&
      turn?.status !== "failed" &&
      activity.awaitingInput !== true &&
      activity.awaitingKind === undefined
    )
      return undefined;
    const stop = currentUsageLimitStop(
      thread,
      turn === undefined
        ? undefined
        : { state: turn.status, limit: turn.failure?.usageLimit, turnId: String(turn.turnId) },
    );
    // Names the stopped turn, so a client announces a standing stop once
    // rather than on every window load.
    const limited =
      stop === undefined || turn === undefined
        ? {}
        : { limited: limitedThreadFact(stop.limit), stoppedTurnId: turn.turnId };
    // A stop a move released is no longer current, but its turn still reads
    // `waiting` with nothing asked of the person, so it stays out of Needs you.
    const stoppedOnLimit = turn?.status === "waiting" && turn.failure?.usageLimit !== undefined;
    if (stoppedOnLimit && activity.waitsOnTurnAlone === true) return limited;
    return {
      // Carried only when true, so an idle row's payload stays as it was.
      ...(activity.awaitingInput === true ? { awaitingInput: true } : {}),
      ...(activity.awaitingKind === undefined ? {} : { awaitingKind: activity.awaitingKind }),
      ...limited,
      ...(turn !== undefined && folderTurnFailed(turn)
        ? { latestTurnFailed: true, stoppedTurnId: turn.turnId }
        : {}),
    };
  }

  #waitingSinceFor(
    thread: ThreadWithFolderGrant,
    activity: FolderThreadRuntimeActivity,
    waitingFacts: Pick<FolderThreadNavigationRuntime, "awaitingInput">,
    waits: ReadonlyMap<string, string> | undefined,
  ): UtcTimestamp | undefined {
    if (
      activity.executing ||
      activity.turnStartedAt !== undefined ||
      waitingFacts.awaitingInput === true ||
      thread.lifecycle !== "active" ||
      thread.completedAt !== undefined
    ) {
      return undefined;
    }
    const since = waits?.get(String(thread.id));
    if (since === undefined) return undefined;
    try {
      return decodeTimestamp(since);
    } catch {
      return undefined;
    }
  }

  /** Authoritative sidebar status facts for one folder thread, used by folder rules. */
  threadStatusFacts(
    thread: ThreadWithFolderGrant,
    activity: FolderThreadRuntimeActivity,
    nowIso: string,
    waits?: ReadonlyMap<string, string>,
  ): Partial<SidebarThreadStatusInput> {
    const turn = this.#latestTurn(thread.id);
    const waitingFacts = this.#waitingFacts(thread, activity, turn) ?? {};
    const waitingSince = this.#waitingSinceFor(thread, activity, waitingFacts, waits);
    const working = activity.executing;
    const awaitingInput = waitingFacts.awaitingInput === true;
    const shelf = threadShelf(thread, { now: nowIso, executing: working, awaitingInput });
    const nowMs = Date.parse(nowIso);
    const limited =
      waitingFacts.limited !== undefined &&
      shelf === "active" &&
      (waitingFacts.limited.resetsAt === undefined ||
        Date.parse(waitingFacts.limited.resetsAt) > nowMs);
    const woke = threadWoke(thread, { now: nowIso, executing: working, awaitingInput });
    return {
      working,
      attention: awaitingInput,
      limited,
      waiting: waitingSince !== undefined && !working && !awaitingInput,
      woke,
    };
  }

  /**
   * Reads one Machine-owned folder thread without rescanning every Project root.
   * Root availability is revalidated at command admission; opening durable
   * transcript state needs only the active Project and thread projections.
   */
  async read(
    _authenticatedWindowId: WindowId,
    threadId: ThreadId,
  ): Promise<ThreadWithFolderGrant | undefined> {
    this.#assertReady();
    const thread = this.#projection.read(threadId);
    if (thread === undefined) return undefined;
    if (thread.lifecycle === "active" && this.#serverProjects?.holdsThread(thread) === true) {
      return thread;
    }
    const project = this.#persistence.readProject(thread.projectId);
    return thread.lifecycle === "active" &&
      project?.type === THREAD_ROUTE.folder &&
      project.lifecycle === "active"
      ? thread
      : undefined;
  }

  /**
   * Reads any non-deleted folder thread on this host, including archived threads
   * and threads in archived Projects. Used only by local-owner host export;
   * ordinary window routes still call `read` and `bootstrap`.
   */
  readForHostExport(threadId: ThreadId): ThreadWithFolderGrant | undefined {
    this.#assertReady();
    const thread = this.#projection.read(threadId);
    if (thread === undefined || thread.lifecycle === "deleted") return undefined;
    return thread;
  }

  /**
   * Reads the Work sidebar from rebuildable thread and Project projections.
   * Root validation belongs to bootstrap and command admission; performing it
   * here would turn an ordinary sidebar tick into filesystem observation.
   */
  listActiveThreads(_authenticatedWindowId: WindowId): ReadonlyArray<ThreadWithFolderGrant> {
    this.#assertReady();
    return this.#activeThreads().threads;
  }

  #activeThreads() {
    // Use the same Project snapshot for eligibility and STATUS.md reminders.
    const projects = new Map<string, Project | undefined>();
    const threads = this.#projection.list().filter((thread) => {
      if (thread.lifecycle !== "active") return false;
      const key = String(thread.projectId);
      if (projects.get(key) !== undefined) return true;
      // A server Project's binding is specific to the thread. Never let a
      // missing local Project suppress a later thread with a valid binding.
      if (this.#serverProjects?.holdsThread(thread) === true) return true;
      if (projects.has(key)) return false;
      const project = this.#persistence.readProject(thread.projectId);
      const active = project?.type === THREAD_ROUTE.folder && project.lifecycle === "active";
      projects.set(key, active ? project : undefined);
      return active;
    });
    return { threads, projects };
  }

  /**
   * Running folder threads for lightweight fleet/status polling without loading
   * reminders, waits, subagent counts, or terminal counts.
   */
  async runningThreads(authenticatedWindowId: WindowId): Promise<
    ReadonlyArray<{
      readonly threadId: string;
      readonly title: string;
      readonly projectId: ProjectId;
      readonly turnStartedAt?: string;
    }>
  > {
    this.#assertReady();
    if (this.#observeRuntime === undefined) return [];
    const threads = this.listActiveThreads(authenticatedWindowId);
    const running: Array<{
      readonly threadId: string;
      readonly title: string;
      readonly projectId: ProjectId;
      readonly turnStartedAt?: string;
    }> = [];
    for (const thread of threads) {
      const activity = await this.#observeRuntime(thread.id, undefined, thread.projectId);
      if (!activity.executing) continue;
      running.push({
        threadId: String(thread.id),
        title: thread.title,
        projectId: thread.projectId,
        ...(activity.turnStartedAt === undefined ? {} : { turnStartedAt: activity.turnStartedAt }),
      });
    }
    return running;
  }

  async navigation(_authenticatedWindowId: WindowId): Promise<FolderThreadNavigation> {
    this.#assertReady();
    try {
      const { threads, projects } = this.#activeThreads();
      const coordinatorThreadIds = this.#visibleCoordinatorThreadIds(threads);
      const projectConversationIds = this.#visibleProjectConversationIds(threads);
      const runtime = await this.#runtimeRows(
        threads,
        "navigation",
        projects,
        coordinatorThreadIds,
        projectConversationIds,
      );
      // The projection already checked the thread records. Only the current
      // runtime facts above are assembled here.
      return {
        threads,
        runtime,
        ...(coordinatorThreadIds === undefined ? {} : { coordinatorThreadIds }),
        ...(projectConversationIds === undefined ? {} : { projectConversationIds }),
      };
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  /**
   * Message search over the prompt and reply of each kept turn, newest thread
   * first. It lists exactly what the sidebar and its Archived group list: a
   * thread being deleted, or one in a Project that is gone or not a Work
   * Project, is never searched. Turns live in the rebuildable in-memory turn
   * projection, so the search reads them there rather than from a store; a
   * rewound turn has left the thread's order and is not matched.
   */
  /**
   * The threads search may look in, newest first: exactly what the sidebar and
   * its Archived group list. A thread being deleted, or one in a Project that
   * is gone or not a folder Project, is never searched.
   */
  listSearchableThreads(_authenticatedWindowId: WindowId): ReadonlyArray<ThreadWithFolderGrant> {
    this.#assertReady();
    return this.#searchableThreads();
  }

  #searchableThreads(): ThreadWithFolderGrant[] {
    return this.#projection
      .list()
      .filter((thread) => {
        if (thread.lifecycle !== "active" && thread.lifecycle !== "archived") return false;
        if (this.#serverProjects?.holdsThread(thread) === true) return true;
        const project = this.#persistence.readProject(thread.projectId);
        return project?.type === THREAD_ROUTE.folder && project.lifecycle === "active";
      })
      .sort(
        (left, right) =>
          right.updatedAt.localeCompare(left.updatedAt) ||
          String(left.id).localeCompare(String(right.id)),
      );
  }

  async searchTranscript(
    _authenticatedWindowId: WindowId,
    query: string,
  ): Promise<FolderTranscriptSearch> {
    this.#assertReady();
    const trimmed = query.trim();
    if (trimmed.length === 0) return { query: "", hits: [], truncated: false };
    if (trimmed.length > MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH) {
      throw this.#failure("invalid", "Transcript search query is too long.");
    }
    const needle = normalizeSearchText(trimmed);
    try {
      const threads = this.#searchableThreads();
      const hits: FolderTranscriptSearch["hits"][number][] = [];
      for (const thread of threads) {
        const lifecycle = thread.lifecycle === "archived" ? "archived" : "active";
        for (const turn of this.#turnProjection.listForThread(thread.id)) {
          const body = [
            turn.prompt,
            ...(turn.steeredMessages ?? []).map((message) => message.body),
            turn.response ?? "",
          ].find((text) => text.toLowerCase().includes(needle));
          if (body === undefined) continue;
          if (hits.length === MAX_FOLDERLESS_TRANSCRIPT_SEARCH_HITS) {
            return { query: trimmed, hits, truncated: true };
          }
          const clipped = clipTranscriptSearchSnippet(body, needle);
          hits.push({
            threadId: thread.id,
            turnId: turn.turnId,
            title: thread.title,
            lifecycle,
            projectId: thread.projectId,
            snippet: clipped.snippet,
            ...(clipped.matchRanges.length === 0 ? {} : { matchRanges: clipped.matchRanges }),
          });
        }
      }
      return { query: trimmed, hits, truncated: false };
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  /**
   * Settle a quiet thread on the host's behalf, for the inactivity rule. It
   * re-decides from the thread's record and the runtime, so a thread the person
   * brought back, snoozed or set to Never since the sweep read its list, one
   * with a turn running or waiting on the person, unfinished child work, an
   * open follow-up, or a resume the usage limit armed, is left alone.
   */
  #isProjectConversation(thread: ThreadWithFolderGrant): boolean {
    return (
      (this.#projection.projectConversationId(thread.projectId) ??
        folderProjectConversationId(this.#persistence.journal, thread.projectId)) === thread.id
    );
  }

  async settleInactiveThread(
    threadId: ThreadId,
    input: InactiveSettleInput,
  ): Promise<InactiveSettleOutcome> {
    this.#assertReady();
    const current = this.#projection.read(threadId);
    if (current === undefined) return { status: "skipped", reason: "not-found" };
    if (this.#isProjectConversation(current)) return { status: "skipped", reason: "not-due" };
    if (
      !inactiveSettleDue({
        lifecycle: current.lifecycle,
        completedAt: current.completedAt,
        snooze: current.snooze,
        pinned: current.pinned === true,
        autoSettle: current.autoSettle,
        lastActivityAt: input.readLastActivityAt(),
        unsettledAt: current.unsettledAt,
        afterDays: input.afterDays,
        now: input.now,
      })
    ) {
      return { status: "skipped", reason: "not-due" };
    }
    if (current.usageResume !== undefined) return { status: "skipped", reason: "resume-armed" };
    const decision = decideCompleteThread({
      lifecycle: current.lifecycle,
      ...(await this.#restSignals(current.id)),
      unfinishedWork: this.#unfinishedWork?.(String(current.id)),
    });
    if (decision.status === "refused") {
      return {
        status: "skipped",
        reason: decision.reason === "unfinished-work" ? "child-work" : "busy",
      };
    }
    if (this.#openFollowUps?.(String(current.id)) === true) {
      return { status: "skipped", reason: "follow-ups-open" };
    }
    // The read above awaited the runtime; a person's change or a turn
    // meanwhile wins.
    const latest = this.#projection.read(threadId);
    if (latest === undefined || latest.version !== current.version || this.#moveHeld?.(threadId)) {
      return { status: "skipped", reason: "busy" };
    }
    if (this.#isProjectConversation(latest)) return { status: "skipped", reason: "not-due" };
    if (
      !inactiveSettleDue({
        lifecycle: latest.lifecycle,
        completedAt: latest.completedAt,
        snooze: latest.snooze,
        pinned: latest.pinned === true,
        autoSettle: latest.autoSettle,
        lastActivityAt: input.readLastActivityAt(),
        unsettledAt: latest.unsettledAt,
        afterDays: input.afterDays,
        now: input.now,
      })
    ) {
      return { status: "skipped", reason: "not-due" };
    }
    this.#settleAsHost(latest, "inactivity");
    return { status: "settled" };
  }

  /** The scheduler checked the report, the file observation and outstanding asks. */
  settleQuietRoutineThread(threadId: ThreadId, requestId: string, claimedAt: string): boolean {
    this.#assertReady();
    const current = this.#projection.read(threadId);
    const turn = this.#latestTurn(threadId);
    if (
      current === undefined ||
      turn?.status !== "completed" ||
      String(turn.requestId) !== requestId ||
      current.completionConfirmed === true ||
      !maySettleQuietAutomation(current, claimedAt) ||
      this.#moveHeld?.(threadId) ||
      this.#unfinishedWork?.(threadId) ||
      this.#openFollowUps?.(threadId) ||
      this.#isProjectConversation(current) ||
      this.#coordinatorThreadIds?.().includes(threadId)
    )
      return false;
    this.#settleAsHost(current, "quiet-automation");
    return true;
  }

  #settleAsHost(latest: ThreadWithFolderGrant, settledBy: "inactivity" | "quiet-automation"): void {
    const updatedAt = decodeTimestamp(this.#clock());
    const settled = decodeThreadWithFolderGrant(
      editThread(latest, { kind: "settle", by: settledBy }, updatedAt),
    );
    this.#append(
      latest.id,
      latest.version,
      "thread.updated@1",
      { kind: "thread-updated", thread: settled },
      "system",
    );
    this.#projection.apply({ kind: "thread-updated", thread: settled });
  }

  async execute(
    authenticatedWindowId: WindowId,
    input: unknown,
    executionContext?: FolderThreadExecutionContext,
  ): Promise<FolderThreadCommandResult> {
    this.#assertReady();
    const actor = executionContext?.actor ?? localPerson();
    try {
      const command = decodeFolderThreadCommand(input);
      if (
        "threadId" in command &&
        typeof command.threadId === "string" &&
        this.#moveHeld?.(command.threadId)
      )
        throw this.#failure(
          "unavailable",
          "This thread is moving or has moved to another computer.",
        );
      if (command.kind === THREAD_COMMAND.folder.updateSettings) {
        const current = this.#currentSettings();
        if (current.version !== command.expectedVersion) {
          throw this.#failure("stale", "Settings changed. Reload and try again.");
        }
        const settings = decodeFolderSettings({
          ...(command.defaultProviderInstanceId === undefined
            ? {}
            : {
                defaultProviderInstanceId: command.defaultProviderInstanceId,
                defaultModelId: command.defaultModelId,
              }),
          defaultAccess: command.defaultAccess,
          // Absent keeps the stored choice, so a save from a client that does
          // not show the switch never turns it off.
          ...((command.defaultStrict ?? current.defaultStrict) === undefined
            ? {}
            : { defaultStrict: command.defaultStrict ?? current.defaultStrict }),
          ...((command.defaultStrict ??
            current.defaultStrict ??
            command.defaultFullAccessSandbox ??
            current.defaultFullAccessSandbox) === true
            ? { defaultFullAccessSandbox: true }
            : {}),
          ...((command.defaultStrict ?? current.defaultStrict) === true
            ? { defaultStrict: true }
            : {}),
          ...((command.autoReviewer ?? current.autoReviewer) === undefined
            ? {}
            : { autoReviewer: command.autoReviewer ?? current.autoReviewer }),
          // Absent reads as on, so only a stored off needs a value.
          ...((command.restartContinuation ?? current.restartContinuation) === false
            ? { restartContinuation: false }
            : {}),
          ...((command.coordinatorStarting ?? current.coordinatorStarting) === undefined
            ? {}
            : { coordinatorStarting: command.coordinatorStarting ?? current.coordinatorStarting }),
          ...((command.coordinatorStartingByProject ?? current.coordinatorStartingByProject) ===
          undefined
            ? {}
            : {
                coordinatorStartingByProject:
                  command.coordinatorStartingByProject ?? current.coordinatorStartingByProject,
              }),
          ...((command.coordinatorOpenWorkerLimit ?? current.coordinatorOpenWorkerLimit) ===
          undefined
            ? {}
            : {
                coordinatorOpenWorkerLimit:
                  command.coordinatorOpenWorkerLimit ?? current.coordinatorOpenWorkerLimit,
              }),
          version: command.expectedVersion + 1,
          updatedAt: decodeTimestamp(this.#clock()),
        });
        this.#inUnit(() => {
          this.#persistence.journal.append({
            aggregate: {
              aggregateType: "folder-settings",
              aggregateId: FOLDER_SETTINGS_AGGREGATE_ID,
            },
            expectedVersion: command.expectedVersion,
            events: [
              {
                eventId: decodeEventId(this.#uuid()),
                eventName: "folder.settings-updated@1",
                eventVersion: 1,
                correlationId: decodeCorrelationId(this.#uuid()),
                actor,
                occurredAt: decodeTimestamp(this.#clock()),
                payload: { kind: "settings-updated", settings },
              },
            ],
          });
          this.#journalLevelChange(
            {
              scope: "global",
              from: workModeOfAccess(current.defaultAccess),
              to: workModeOfAccess(settings.defaultAccess),
            },
            actor,
          );
        });
        this.#projection.applySettings({ kind: "settings-updated", settings });
        return { kind: "settings-updated", settings };
      }
      if (command.kind === THREAD_COMMAND.folder.create) {
        if (command.hostId !== "local") {
          throw this.#failure("unauthorized", "Thread host is not authorized.");
        }
        const serverBinding = this.#serverProjects?.bindingRevisionId(command.projectId);
        if (serverBinding !== undefined) {
          if (executionContext?.commitPersonalMove)
            throw this.#failure("unauthorized", "Moving this thread requires a local Project.");
          return await this.#createServerThread(
            authenticatedWindowId,
            command,
            serverBinding,
            executionContext,
          );
        }
        const project = await this.#requireAccessibleActiveWorkProject(
          authenticatedWindowId,
          command.projectId,
        );
        const settings = this.#currentSettings();
        // A routine, a workflow or a coordinator starts its threads at a level
        // fixed before, with nobody at hand to choose again, so its thread is
        // held to the limit rather than refused by it.
        if (
          command.access !== undefined &&
          !isRoutineHostScope(authenticatedWindowId) &&
          executionContext?.coordinatorThreadId === undefined
        )
          this.#requireWithinProjectLimit(project, command.access);
        const access =
          command.access === undefined
            ? folderProjectNewThreadAccess(project, settings.defaultAccess)
            : folderThreadAccessWithinProjectLimit(command.access, project.accessLimit);
        this.#requireFullAccessRunFlag({
          authenticatedWindowId,
          actor,
          enabled: command.fullAccessRunFlag === true,
          access,
          strict: command.strict,
          project,
          settings,
        });
        this.#requireHelperModel({
          authenticatedWindowId,
          executionContext,
          choice: command.helperModel,
        });
        await this.#requireProviderModel(
          command.providerInstanceId,
          command.modelId,
          project,
          command.modelOptionValues,
          {
            windowId: authenticatedWindowId,
            modelId: command.modelId,
            strict: command.strict,
            request: {
              kind: "draft-mentions",
              mode: THREAD_ROUTE.folder,
              projectId: project.id,
              providerInstanceId: command.providerInstanceId,
              modelsFor: command.providerInstanceId,
            },
          },
          executionContext?.commitPersonalMove === undefined,
        );
        const latestBinding = project.bindingHistory.at(-1);
        if (
          latestBinding === undefined ||
          String(latestBinding.revisionId) !== String(command.bindingRevisionId)
        ) {
          throw this.#failure("stale", "The Project folder changed. Reload and try again.");
        }
        if (project.binding.canonicalRoot.trim() === "") {
          throw this.#failure("invalid", "The Project folder is unavailable.");
        }
        const workingDirectory = command.workingDirectory ?? ("." as ThreadWorkingDirectory);
        try {
          const root = approvedWorkingFolderRoot(project, command.workingFolderId);
          if (root === undefined) throw new Error("Working folder is unavailable");
          await this.#workingDirectories.resolve(root, workingDirectory);
        } catch {
          throw this.#failure("invalid", "The working directory is unavailable.");
        }
        if (this.#projection.read(command.threadId) !== undefined) {
          throw this.#failure("invalid", "Thread already exists.");
        }
        if (command.issueContext !== undefined && command.linearIssueContext !== undefined) {
          throw this.#failure(
            "invalid",
            "Choose either a GitHub issue or a Linear issue, not both.",
          );
        }
        // The first turn carries one outside source, so a second one would be
        // shown as imported and never reach the model.
        if (
          command.terminalSession !== undefined &&
          (command.issueContext !== undefined || command.linearIssueContext !== undefined)
        ) {
          throw this.#failure(
            "invalid",
            "Choose either an issue or a terminal session to start from, not both.",
          );
        }
        const preparedIssue = await prepareOptionalIssueContext(
          this.#issueContext,
          command.issueContext,
          new AbortController().signal,
        );
        if (preparedIssue.status === "refused") {
          throw this.#failure(
            issueContextFailureCategory(preparedIssue.reason),
            preparedIssue.message,
          );
        }
        const preparedLinearIssue = await prepareOptionalLinearIssueContext(
          this.#linearIssueContext,
          command.linearIssueContext,
          new AbortController().signal,
        );
        if (preparedLinearIssue.status === "refused") {
          throw this.#failure(
            linearIssueContextFailureCategory(preparedLinearIssue.reason),
            preparedLinearIssue.message,
          );
        }
        const inheritedMark = executionContext?.inheritedMark;
        let terminalSession: PreparedTerminalSession | undefined;
        if (command.terminalSession !== undefined) {
          // A follow-up already starts from another thread's text.
          if (inheritedMark !== undefined) {
            throw this.#failure(
              "invalid",
              "A thread made from another thread cannot also start from a terminal session.",
            );
          }
          if (this.#terminalSessions === undefined) {
            throw this.#failure("unavailable", "Terminal sessions are unavailable on this host.");
          }
          // The session must come from the Project's own folder; the reader
          // refuses one started anywhere else.
          const prepared = await this.#terminalSessions.prepare(
            command.terminalSession,
            project.binding.canonicalRoot,
            project.id,
          );
          if (prepared.status === "refused") throw this.#failure("invalid", prepared.message);
          terminalSession = prepared.prepared;
        }
        const requested = decodeThreadWithFolderGrant(
          createThread({
            id: command.threadId,
            projectId: command.projectId,
            title: command.title,
            providerInstanceId: command.providerInstanceId,
            modelId: command.modelId,
            modelOptionValues: command.modelOptionValues,
            bindingRevisionId: command.bindingRevisionId,
            workingDirectory,
            ...(command.workingFolderId === undefined
              ? {}
              : { workingFolderId: command.workingFolderId }),
            // Explicit access uses the same route admission as a later change.
            // Otherwise keep the Project and Settings defaults.
            access,
            // The opt-in sandbox only rides along when the resolved access is
            // Full access: the request's choice, else the Project's, else Settings'.
            ...(access === "full-access" &&
            (command.strict ??
              command.fullAccessSandbox ??
              defaultFullAccessSandboxFor({ project, settings }))
              ? { fullAccessSandbox: true }
              : {}),
            ...(command.fullAccessRunFlag === true ? { fullAccessRunFlag: true } : {}),
            // Strict is stored only when the request chose; otherwise the
            // thread follows its Project and Settings at each launch.
            ...(command.strict === undefined ? {} : { strict: command.strict }),
            ...(executionContext?.coordinatorThreadId === undefined
              ? {}
              : { coordinatorThreadId: executionContext.coordinatorThreadId }),
            helperModel: command.helperModel,
            ...this.#offeredAtCreation(),
            createdAt: decodeTimestamp(this.#clock()),
          }),
        );
        const created = this.#heldToProjectLimit(requested);
        this.#requireInitialSandbox(created);
        // A follow-up from a marked thread carries text an agent wrote there,
        // so the thread starts marked, in one journal unit with its creation.
        const bind = () => {
          const journaled = journalWithInheritedMark({
            journal: this.#persistence.journal,
            record: this.#recordExternalContentIngestion,
            threadId: String(created.id),
            mark: inheritedMark ?? terminalSession?.mark,
            correlationId: () => this.#uuid(),
            journalThread: () => {
              this.#append(
                created.id,
                0,
                "thread.created@1",
                { kind: "thread-created", thread: created },
                isRoutineHostScope(authenticatedWindowId) ? "system" : actor,
              );
              if (terminalSession !== undefined) {
                this.#terminalSessions?.journalImported(
                  String(created.id),
                  terminalSession,
                  isRoutineHostScope(authenticatedWindowId) ? undefined : actor,
                );
              }
            },
          });
          if (journaled.status === "refused") {
            throw this.#failure("unavailable", INHERITED_MARK_REFUSAL);
          }
        };
        if (executionContext?.commitPersonalMove) executionContext.commitPersonalMove(bind);
        else bind();
        this.#projection.apply({ kind: "thread-created", thread: created });
        if (preparedIssue.status === "ready" && command.issueContext !== undefined) {
          try {
            this.#issueContext?.bindCreatedThread({
              threadId: String(created.id),
              framed: preparedIssue.framed,
              request: command.issueContext,
            });
          } catch {
            // The thread is already journaled; taint recording must not invert create.
          }
        }
        if (preparedLinearIssue.status === "ready" && command.linearIssueContext !== undefined) {
          try {
            this.#linearIssueContext?.bindCreatedThread({
              threadId: String(created.id),
              framed: preparedLinearIssue.framed,
              request: command.linearIssueContext,
            });
          } catch {
            // The thread is already journaled; taint recording must not invert create.
          }
        }
        return { kind: "thread-created", thread: created };
      }

      if (command.kind === THREAD_COMMAND.folder.openProjectConversation) {
        return await this.#openProjectConversation(authenticatedWindowId, command, actor);
      }

      if (command.kind === THREAD_COMMAND.folder.fork)
        return await this.#fork(authenticatedWindowId, command, actor);

      // Done on a folder thread is a person's mark. A routine, goal round, or
      // child-run delivery acts as the host, never as the person.
      if (
        command.kind === THREAD_COMMAND.folder.confirmCompletion &&
        isRoutineHostScope(authenticatedWindowId)
      ) {
        throw this.#failure("unauthorized", "Only a person can mark a thread Done.");
      }
      const current = this.#projection.read(command.threadId);
      if (current === undefined || current.lifecycle === "deleted") {
        throw this.#failure("invalid", "Thread was not found.");
      }
      if (this.#isProjectConversation(current) && PROJECT_OWNED_ACTIONS.has(command.kind)) {
        throw this.#failure(
          "invalid",
          "This conversation belongs to the Project and follows its lifecycle.",
        );
      }
      // The mark holds queued messages, child results and resumes; a host
      // scope lifting it would let an agent start the turns the person closed.
      if (
        command.kind === THREAD_COMMAND.folder.reopen &&
        current.completionConfirmed === true &&
        isRoutineHostScope(authenticatedWindowId)
      ) {
        throw this.#failure("unauthorized", "Only a person can reopen a thread marked Done.");
      }
      // A server thread's binding is the one its Project derives, which
      // `holdsThread` has just matched; it has no local Project to read.
      const onServer = this.#serverProjects?.holdsThread(current) === true;
      if (onServer) {
        await this.#projects.bootstrap(authenticatedWindowId);
        if (
          command.kind === THREAD_COMMAND.folder.move ||
          command.kind === THREAD_COMMAND.folder.changeWorkingDirectory
        ) {
          throw this.#failure("unsupported", SERVER_THREAD_STAYS_IN_FOLDER);
        }
      }
      const project = onServer
        ? undefined
        : await this.#requireAccessibleActiveWorkProject(authenticatedWindowId, current.projectId);
      const bindingRevision = project?.bindingHistory.at(-1);
      if (
        project !== undefined &&
        current.bindingRevisionId !== undefined &&
        bindingRevision?.revisionId !== current.bindingRevisionId
      ) {
        throw this.#failure("stale", "The Project folder changed. Reload and try again.");
      }
      if (current.version !== command.expectedVersion) {
        throw this.#failure("stale", "Thread changed. Reload and try again.");
      }
      if (command.kind === THREAD_COMMAND.folder.pin) {
        // Server Projects do not pass through the local folder Project list.
        const settings = this.#persistence.readShellSettings()?.settings ?? defaultShellSettings();
        if (!settings.folderThreadsEnabled)
          throw this.#failure("unavailable", "Folder threads are turned off.");
        if (current.lifecycle === "deleting")
          throw this.#failure("invalid", "Thread is being deleted.");
        if (
          this.#moveHeld?.(current.id) ||
          (onServer && !this.#serverProjects?.holdsThread(current))
        ) {
          throw this.#failure("stale", "This thread moved. Reload and try again.");
        }
      }
      if (command.kind === THREAD_COMMAND.folder.confirmCompletion) {
        if (current.lifecycle !== "active") {
          throw this.#failure("invalid", "Only an active thread can confirm completion.");
        }
        if (current.completionConfirmed === true) {
          throw this.#failure("invalid", "Thread completion was already confirmed.");
        }
        if (command.deliveryTarget !== current.title) {
          throw this.#failure(
            "invalid",
            "The thread title has changed. Refresh the thread and try again.",
          );
        }
        // No note, no evidence record: an older paired phone decodes the
        // thread strictly and requires the note inside that record. A fresh
        // finished receipt is recorded separately as completionReceiptId.
        const completionReceiptId = selectCompletionReceiptId(
          this.#readLatestFinishedReceipt?.(String(current.id)),
        );
        // Marking Done also puts the thread away when Settings says so, unless
        // a turn still runs or waits on the person, or a side task or child run
        // is not done: the mark stands either way.
        const markedAt = decodeTimestamp(this.#clock());
        const putAway =
          this.#putAwayWhenDone() &&
          current.autoSettle !== "never" &&
          decideCompleteThread({
            lifecycle: current.lifecycle,
            ...(await this.#restSignals(current.id)),
            unfinishedWork: this.#unfinishedWork?.(String(current.id)),
          }).status !== "refused";
        const confirmed = decodeThreadWithFolderGrant({
          ...(putAway
            ? editThread(current, { kind: "settle", by: "marked-done" }, markedAt)
            : { ...current, ...nextThreadRevision(current, markedAt) }),
          completionConfirmed: true,
          markedDoneAt: markedAt,
          ...(command.satisfactionEvidence === undefined
            ? {}
            : {
                completionEvidence: {
                  deliveryTarget: command.deliveryTarget,
                  satisfactionEvidence: command.satisfactionEvidence,
                },
              }),
          ...(completionReceiptId === undefined ? {} : { completionReceiptId }),
        });
        this.#append(
          current.id,
          command.expectedVersion,
          "thread.completion-confirmed@1",
          {
            kind: "thread-completion-confirmed",
            thread: confirmed,
          },
          actor,
        );
        this.#projection.apply({
          kind: "thread-completion-confirmed",
          thread: confirmed,
        });
        return { kind: "thread-completion-confirmed", thread: confirmed };
      }
      // A person's Done mark locks what the thread would run next. Reopening
      // (which clears the mark), archiving, renaming, putting away and
      // cancelling a scheduled resume stay open.
      if (current.completionConfirmed === true) {
        if (command.kind === THREAD_COMMAND.folder.changeProvider) {
          throw this.#failure(
            "invalid",
            "This task is marked Done. Reopen it before changing its provider.",
          );
        }
        if (command.kind === THREAD_COMMAND.folder.scheduleUsageResume) {
          throw this.#failure("invalid", "This task is marked Done. Reopen it before resuming it.");
        }
      }
      if (command.kind === THREAD_COMMAND.folder.move) {
        if (project === undefined)
          throw this.#failure("unsupported", SERVER_THREAD_STAYS_IN_FOLDER);
        return await this.#moveThread(authenticatedWindowId, current, project, command, actor);
      }
      if (command.kind === THREAD_COMMAND.folder.moveAccount) {
        const decision = decideProviderAccountMove({
          actor: isRoutineHostScope(authenticatedWindowId) ? undefined : actor,
          turnRunning: (await this.#restSignals(current.id)).executing,
          modelPoolOn: false,
          from: this.#persistence.readProviderInstance(current.providerInstanceId),
          to: this.#persistence.readProviderInstance(command.providerInstanceId),
        });
        if (decision.kind === "refused") {
          throw this.#failure(
            decision.reason === "unattended" ? "unauthorized" : "unavailable",
            decision.message,
          );
        }
        // The move is the ordinary provider change with the model kept, so
        // the next turn carries the same disclosed handoff.
        return await this.execute(
          authenticatedWindowId,
          {
            kind: THREAD_COMMAND.folder.changeProvider,
            threadId: current.id,
            expectedVersion: command.expectedVersion,
            providerInstanceId: command.providerInstanceId,
            modelId: current.modelId,
          },
          executionContext,
        );
      }
      if (command.kind === THREAD_COMMAND.folder.setUsageLimitHandoff) {
        const target = command.providerInstanceId;
        const decision = decideUsageLimitHandoffSetting({
          actor: isRoutineHostScope(authenticatedWindowId) ? undefined : actor,
          modelPoolOn: false,
          from: this.#persistence.readProviderInstance(current.providerInstanceId),
          to: target === undefined ? "off" : this.#persistence.readProviderInstance(target),
          namedByHandoff:
            target !== undefined &&
            current.usageLimitHandoff !== undefined &&
            String(current.usageLimitHandoff.providerInstanceId) === String(target),
          ...(command.continuesTurn === undefined ? {} : { continuesTurn: command.continuesTurn }),
          targetRefusesUnattendedRuns:
            target === undefined
              ? undefined
              : personalSignInRefusals(this.#persistence.readProviderInstance(target))
                  ?.refusesUnattendedRuns,
        });
        if (decision.kind === "refused") {
          throw this.#failure(
            decision.reason === "unattended" ? "unauthorized" : "unavailable",
            decision.message,
          );
        }
        const updated = decodeThreadWithFolderGrant({
          ...withUsageLimitHandoff(current, target, command.continuesTurn),
          version: command.expectedVersion + 1,
          updatedAt: decodeTimestamp(this.#clock()),
        });
        this.#append(
          current.id,
          command.expectedVersion,
          "thread.updated@1",
          { kind: "thread-updated", thread: updated },
          actor,
        );
        this.#projection.apply({ kind: "thread-updated", thread: updated });
        return { kind: "thread-updated", thread: updated };
      }
      const usageResumeUpdatedAt = decodeTimestamp(this.#clock());
      if (command.kind === THREAD_COMMAND.folder.scheduleUsageResume) {
        if (current.lifecycle !== "active") {
          throw this.#failure("invalid", "Only an active thread can resume at reset.");
        }
        const turn = this.#latestTurn(command.threadId);
        if (turn === undefined || String(turn.turnId) !== String(command.turnId)) {
          throw this.#failure(
            "invalid",
            "Only the thread's latest stopped turn can resume at reset.",
          );
        }
        if (turn.status !== "waiting" || turn.failure?.usageLimit === undefined) {
          throw this.#failure("invalid", "The turn is not waiting on a usage limit.");
        }
        // Category `invalid`, not a new one: an older client decodes it.
        const workflow = this.#workflowOwnerOfTurn?.(String(current.id), String(turn.turnId));
        if (workflow !== undefined) {
          throw this.#failure(
            "invalid",
            `This turn belongs to the workflow run "${workflow}". Continue it from the run.`,
          );
        }
        if (turn.failure.usageLimit.resetsAt === undefined) {
          throw this.#failure("invalid", "The provider did not disclose when the limit resets.");
        }
        if (turn.resumeCursor === undefined) {
          throw this.#failure("invalid", "The turn preserved no provider resume state.");
        }
        const record: UsageResumeRecord = {
          threadId: String(current.id),
          turnId: String(turn.turnId),
          providerInstanceId: current.providerInstanceId,
          usageLimit: turn.failure.usageLimit,
          resetsAt: turn.failure.usageLimit.resetsAt,
          scheduledAt: usageResumeUpdatedAt,
          ...(executionContext?.usageResumeOrigin === undefined
            ? {}
            : { origin: executionContext.usageResumeOrigin }),
        };
        const updated = decodeThreadWithFolderGrant({
          ...current,
          usageResume: { record, status: "scheduled" },
          version: command.expectedVersion + 2,
          updatedAt: usageResumeUpdatedAt,
        });
        this.#appendBoth(
          current.id,
          command.expectedVersion,
          [
            [USAGE_RESUME_SCHEDULED, { resume: record }],
            ["thread.updated@1", { kind: "thread-updated", thread: updated }],
          ],
          actor,
        );
        this.#projection.applyUsageResume({
          eventName: USAGE_RESUME_SCHEDULED,
          payload: { resume: record },
        });
        this.#projection.apply({ kind: "thread-updated", thread: updated });
        return { kind: "thread-updated", thread: updated };
      }
      if (command.kind === THREAD_COMMAND.folder.cancelUsageResume) {
        const scheduled = current.usageResume;
        if (scheduled === undefined || scheduled.status !== "scheduled") {
          throw this.#failure("invalid", "The thread has no scheduled resume to cancel.");
        }
        // The cancel event already deleted the resume row; the emitted thread
        // must not keep reporting the opt-in it just withdrew.
        const { usageResume: _withdrawn, ...withdrawnThread } = current;
        const updated = decodeThreadWithFolderGrant({
          ...withdrawnThread,
          version: command.expectedVersion + 2,
          updatedAt: usageResumeUpdatedAt,
        });
        this.#appendBoth(
          current.id,
          command.expectedVersion,
          [
            [USAGE_RESUME_CANCELLED, { resume: scheduled.record }],
            ["thread.updated@1", { kind: "thread-updated", thread: updated }],
          ],
          actor,
        );
        this.#projection.applyUsageResume({
          eventName: USAGE_RESUME_CANCELLED,
          payload: { resume: scheduled.record },
        });
        this.#projection.apply({ kind: "thread-updated", thread: updated });
        return { kind: "thread-updated", thread: updated };
      }
      if (command.kind === THREAD_COMMAND.folder.setRestartContinuation) {
        const off = !command.continueAfterRestart;
        if ((current.restartContinuationOff === true) === off) {
          return { kind: "thread-updated", thread: current };
        }
        const { restartContinuationOff: _off, ...rest } = current;
        const updated = decodeThreadWithFolderGrant({
          ...rest,
          ...(off ? { restartContinuationOff: true } : {}),
          version: command.expectedVersion + 1,
          updatedAt: decodeTimestamp(this.#clock()),
        });
        this.#append(current.id, command.expectedVersion, "thread.updated@1", {
          kind: "thread-updated",
          thread: updated,
        });
        this.#projection.apply({ kind: "thread-updated", thread: updated });
        return { kind: "thread-updated", thread: updated };
      }
      if (command.kind === THREAD_COMMAND.folder.setMessageWake) {
        if ((current.messageWake === true) === command.wake) {
          return { kind: "thread-updated", thread: current };
        }
        const { messageWake: _wake, ...rest } = current;
        const updated = decodeThreadWithFolderGrant({
          ...rest,
          ...(command.wake ? { messageWake: true } : {}),
          version: command.expectedVersion + 1,
          updatedAt: decodeTimestamp(this.#clock()),
        });
        this.#append(
          current.id,
          command.expectedVersion,
          "thread.updated@1",
          {
            kind: "thread-updated",
            thread: updated,
          },
          actor,
        );
        this.#projection.apply({ kind: "thread-updated", thread: updated });
        return { kind: "thread-updated", thread: updated };
      }
      if (command.kind === THREAD_COMMAND.folder.setHelperModel) {
        this.#requireHelperModel({
          authenticatedWindowId,
          executionContext,
          thread: current,
          choice: command.helperModel,
          changes: true,
        });
        if (sameThreadHelperModel(current.helperModel, command.helperModel)) {
          return { kind: "thread-updated", thread: current };
        }
        const { helperModel: _previous, ...rest } = current;
        const updated = decodeThreadWithFolderGrant({
          ...rest,
          ...(command.helperModel === undefined ? {} : { helperModel: command.helperModel }),
          version: command.expectedVersion + 1,
          updatedAt: decodeTimestamp(this.#clock()),
        });
        this.#append(
          current.id,
          command.expectedVersion,
          "thread.updated@1",
          { kind: "thread-updated", thread: updated },
          actor,
        );
        this.#projection.apply({ kind: "thread-updated", thread: updated });
        return { kind: "thread-updated", thread: updated };
      }
      if (command.kind === THREAD_COMMAND.folder.setCoordinatorWake) {
        if (current.coordinatorThreadId === undefined) {
          throw this.#failure("invalid", "Only a worker thread has a coordinator to wake for.");
        }
        const off = !command.wake;
        if ((current.coordinatorWakeOff === true) === off) {
          return { kind: "thread-updated", thread: current };
        }
        const { coordinatorWakeOff: _off, ...rest } = current;
        const updated = decodeThreadWithFolderGrant({
          ...rest,
          ...(off ? { coordinatorWakeOff: true } : {}),
          version: command.expectedVersion + 1,
          updatedAt: decodeTimestamp(this.#clock()),
        });
        this.#append(
          current.id,
          command.expectedVersion,
          "thread.updated@1",
          {
            kind: "thread-updated",
            thread: updated,
          },
          actor,
        );
        this.#projection.apply({ kind: "thread-updated", thread: updated });
        return { kind: "thread-updated", thread: updated };
      }
      if (command.kind === THREAD_COMMAND.folder.changeBrowserProfile) {
        if (current.lifecycle !== "active")
          throw this.#failure(
            "invalid",
            "Only an active task can choose its default Browser profile.",
          );
        const updated = decodeThreadWithFolderGrant({
          ...current,
          browserTaskProfile: command.browserTaskProfile,
          version: command.expectedVersion + 1,
          updatedAt: decodeTimestamp(this.#clock()),
        });
        const persist = () => {
          this.#append(
            current.id,
            command.expectedVersion,
            "thread.updated@1",
            {
              kind: "thread-updated",
              thread: updated,
            },
            actor,
          );
          this.#projection.apply({ kind: "thread-updated", thread: updated });
        };
        if (executionContext?.commitBrowserProfile !== undefined) {
          if (!executionContext.commitBrowserProfile(persist))
            throw this.#failure(
              "stale",
              "The task or Browser changed before its profile could be saved.",
            );
        } else persist();
        return { kind: "thread-updated", thread: updated };
      }
      if (command.kind === THREAD_COMMAND.folder.changeDocumentDelivery) {
        if (current.lifecycle !== "active") {
          throw this.#failure(
            "invalid",
            "Only an active thread can change how it delivers documents.",
          );
        }
        // The choice takes effect when the next turn launches its provider:
        // the turn reads it from the thread, so a running turn keeps the
        // launch it started with and the next one carries the new choice.
        const updated = decodeThreadWithFolderGrant({
          ...current,
          documentDelivery: command.documentDelivery,
          version: command.expectedVersion + 1,
          updatedAt: decodeTimestamp(this.#clock()),
        });
        this.#append(
          current.id,
          command.expectedVersion,
          "thread.updated@1",
          {
            kind: "thread-updated",
            thread: updated,
          },
          actor,
        );
        this.#projection.apply({ kind: "thread-updated", thread: updated });
        return { kind: "thread-updated", thread: updated };
      }
      if (command.kind === THREAD_COMMAND.folder.changeAccess) {
        if (current.lifecycle !== "active") {
          throw this.#failure("invalid", "Only an active thread can change its access.");
        }
        if (project?.type === THREAD_ROUTE.folder) {
          this.#requireWithinProjectLimit(project, command.access);
          if (command.planReturnAccess !== undefined)
            this.#requireWithinProjectLimit(project, command.planReturnAccess);
        }
        // The level takes effect when the next turn starts: a turn fixes its
        // level at admission and journals it, so a running turn keeps the one
        // it started with.
        // The sandbox choice only means something at Full access: kept from the
        // command, else from the thread, and dropped at any other level so a
        // later raise to Full access never inherits a stale choice.
        this.#requireFullAccessRunFlag({
          authenticatedWindowId,
          actor,
          enabled: command.fullAccessRunFlag === true,
          access: command.access,
          strict: command.strict === undefined ? current.strict : command.strict,
          project: project?.type === THREAD_ROUTE.folder ? project : undefined,
          settings: this.#currentSettings(),
        });
        const {
          fullAccessSandbox: currentSandbox,
          fullAccessRunFlag: currentRunFlag,
          strict: currentStrict,
          ...unsandboxed
        } = current;
        const sandboxed =
          command.strict !== null &&
          command.access === "full-access" &&
          (command.strict ?? currentStrict ?? command.fullAccessSandbox ?? currentSandbox) === true;
        // Kept while the thread stays at Full access; any other level ends it.
        const runFlag =
          command.access === "full-access" &&
          (command.fullAccessRunFlag === true ||
            (currentRunFlag === true && current.access === "full-access"));
        // Strict holds at every level: kept from the command, else from the
        // thread; null returns the thread to its Project's and Settings' default.
        const strict = command.strict === undefined ? currentStrict : command.strict;
        const updated = decodeThreadWithFolderGrant({
          ...threadAtAccess(unsandboxed, command.access, command.planReturnAccess),
          ...(sandboxed ? { fullAccessSandbox: true } : {}),
          ...(runFlag ? { fullAccessRunFlag: true } : {}),
          ...(strict === null || strict === undefined ? {} : { strict }),
          version: command.expectedVersion + 1,
          updatedAt: decodeTimestamp(this.#clock()),
        });
        this.#inUnit(() => {
          this.#append(
            current.id,
            command.expectedVersion,
            "thread.updated@1",
            {
              kind: "thread-updated",
              thread: updated,
            },
            actor,
          );
          this.#journalLevelChange(
            {
              scope: "thread",
              from: workModeOfAccess(current.access),
              to: workModeOfAccess(updated.access),
              projectId: current.projectId,
              threadId: String(current.id),
            },
            actor,
          );
        });
        this.#projection.apply({ kind: "thread-updated", thread: updated });
        return { kind: "thread-updated", thread: updated };
      }
      // A provider change while the latest turn is parked on its account's
      // usage limit releases that stop; see `parkedStopReleased`.
      const limitParked =
        command.kind === THREAD_COMMAND.folder.changeProvider
          ? this.#latestTurn(current.id)
          : undefined;
      const releasedStopId =
        limitParked?.status === "waiting" && limitParked.failure?.usageLimit !== undefined
          ? String(limitParked.turnId)
          : undefined;
      if (command.kind === THREAD_COMMAND.folder.changeProvider) {
        await this.#requireProviderModel(
          command.providerInstanceId,
          command.modelId,
          project,
          command.modelOptionValues,
          {
            windowId: authenticatedWindowId,
            modelId: command.modelId,
            request: {
              kind: "mentions",
              mode: THREAD_ROUTE.folder,
              threadId: String(current.id),
              modelsFor: command.providerInstanceId,
            },
          },
        );
      } else if (command.kind === THREAD_COMMAND.folder.changeWorkingDirectory) {
        if (
          current.workingFolderId !== undefined &&
          String(command.workingDirectory) !== String(current.workingDirectory ?? ".")
        )
          throw this.#failure(
            "invalid",
            "Choose another working subfolder in a new task; this conversation keeps its original provider session.",
          );
        if (
          command.workingFolderId !== undefined &&
          command.workingFolderId !== current.workingFolderId
        )
          throw this.#failure(
            "invalid",
            "Choose a different approved working folder in a new task; this conversation keeps its original provider session.",
          );
        if (project === undefined)
          throw this.#failure("unsupported", SERVER_THREAD_STAYS_IN_FOLDER);
        try {
          const root = approvedWorkingFolderRoot(
            project,
            command.workingFolderId ?? current.workingFolderId,
          );
          if (root === undefined) throw new Error("Working folder is unavailable");
          await this.#workingDirectories.resolve(root, command.workingDirectory);
        } catch {
          throw this.#failure("invalid", "The working directory is unavailable.");
        }
      } else if (
        command.kind === THREAD_COMMAND.folder.changeLifecycle &&
        current.lifecycle === command.lifecycle
      ) {
        throw this.#failure("invalid", "Thread already has that lifecycle.");
      }
      // The host observes live work and the current binding before applying a shared edit.
      const edit = (change: ThreadLifecycleEdit, at = decodeTimestamp(this.#clock())) =>
        decodeThreadWithFolderGrant(editThread(current, change, at));
      let updated: ThreadWithFolderGrant;
      switch (command.kind) {
        case THREAD_COMMAND.folder.rename:
          updated = edit({ kind: "rename", title: command.title });
          break;
        case THREAD_COMMAND.folder.pin:
          updated = edit({ kind: "pin", pinned: command.pinned });
          break;
        case THREAD_COMMAND.folder.changeLifecycle:
          updated = edit({ kind: command.lifecycle === "archived" ? "archive" : "restore" });
          break;
        case THREAD_COMMAND.folder.complete: {
          const restSignals = await this.#personRestSignals(current.id);
          const decision = decideCompleteThread({
            lifecycle: current.lifecycle,
            ...restSignals,
            unfinishedWork: this.#unfinishedWork?.(String(current.id)),
          });
          if (decision.status === "refused") {
            throw this.#failure(
              "invalid",
              decision.reason === "unfinished-work"
                ? unfinishedWorkRefusal(decision.work)
                : FOLDER_COMPLETE_REFUSALS[decision.reason],
            );
          }
          updated = edit({ kind: "settle", by: executionContext?.settledBy ?? "person" });
          break;
        }
        case THREAD_COMMAND.folder.reopen:
          updated = edit({ kind: "reopen", undoesSettle: command.undoesSettle });
          break;
        case THREAD_COMMAND.folder.wake:
          updated = edit({ kind: "wake" });
          break;
        case THREAD_COMMAND.folder.snooze:
        case THREAD_COMMAND.folder.snoozeAtUsageReset: {
          const restSignals = await this.#personRestSignals(current.id);
          const updatedAt = decodeTimestamp(this.#clock());
          // Only the journaled stop can supply a limit wake time. Its wait
          // belongs to the provider, so there is no question for the person.
          const limited = command.kind === THREAD_COMMAND.folder.snoozeAtUsageReset;
          const until = limited ? this.#usageResetUntil(command) : command.until;
          const decision = decideSnoozeThread({
            lifecycle: current.lifecycle,
            awaitingInput: restSignals.awaitingInput && !limited,
            until,
            now: updatedAt,
          });
          if (decision.status === "refused") {
            throw this.#failure("invalid", FOLDER_SNOOZE_REFUSALS[decision.reason]);
          }
          updated = edit(
            {
              kind: "snooze",
              snooze: {
                until,
                ...snoozeActivity(this.#latestTurn(current.id)?.updatedAt),
                ...(limited
                  ? { origin: "usage-limit" }
                  : restSignals.executing
                    ? { duringTurn: true }
                    : {}),
              },
            },
            updatedAt,
          );
          break;
        }
        case THREAD_COMMAND.folder.setAutoSettle:
          updated = edit({ kind: "auto-settle", choice: command.autoSettle });
          break;
        case THREAD_COMMAND.folder.changeProvider: {
          const updatedAt = decodeTimestamp(this.#clock());
          const { modelOptionValues: _previousModelOptions, ...withoutModelOptions } = current;
          updated = decodeThreadWithFolderGrant({
            ...withoutModelOptions,
            ...(command.modelOptionValues === undefined
              ? {}
              : { modelOptionValues: command.modelOptionValues }),
            providerInstanceId: command.providerInstanceId,
            modelId: command.modelId,
            ...(String(command.providerInstanceId) === String(current.providerInstanceId) &&
            String(command.modelId) === String(current.modelId)
              ? {}
              : {
                  providerHandoff: {
                    previousProviderInstanceId: current.providerInstanceId,
                    previousModelId: current.modelId,
                    nextProviderInstanceId: command.providerInstanceId,
                    nextModelId: command.modelId,
                    changedAt: updatedAt,
                    ...(releasedStopId === undefined ? {} : { releasedStopId }),
                  },
                }),
            ...nextThreadRevision(current, updatedAt),
          });
          break;
        }
        case THREAD_COMMAND.folder.changeWorkingDirectory:
          updated = decodeThreadWithFolderGrant({
            ...current,
            workingDirectory: command.workingDirectory,
            ...(command.workingFolderId === undefined
              ? {}
              : { workingFolderId: command.workingFolderId }),
            bindingRevisionId: bindingRevision?.revisionId,
            ...nextThreadRevision(current, decodeTimestamp(this.#clock())),
          });
          break;
      }
      this.#append(
        current.id,
        command.expectedVersion,
        "thread.updated@1",
        {
          kind: "thread-updated",
          thread: updated,
        },
        actor,
      );
      this.#projection.apply({ kind: "thread-updated", thread: updated });
      if (command.kind === THREAD_COMMAND.folder.changeWorkingDirectory) {
        await this.#onWorkingDirectoryChanged({
          mode: THREAD_ROUTE.folder,
          projectId: current.projectId,
          threadId: current.id,
        }).catch(() => undefined);
      }
      return { kind: "thread-updated", thread: updated };
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  /**
   * Files a folder thread into another folder Project. The thread keeps its kind,
   * history and access; the host moves it only into a Project whose folder is
   * the thread's folder or contains it, so it never reaches a folder the person
   * had not bound for it, and rewrites its working directory to name the same
   * place under the new root.
   */
  async #moveThread(
    authenticatedWindowId: WindowId,
    current: ThreadWithFolderGrant,
    source: Extract<Project, { readonly type: typeof THREAD_ROUTE.folder }>,
    command: Extract<FolderThreadCommand, { readonly kind: typeof THREAD_COMMAND.folder.move }>,
    actor: EventActor,
  ): Promise<FolderThreadCommandResult> {
    // A routine acts as the host, never as the person; filing a thread is the person's call.
    if (isRoutineHostScope(authenticatedWindowId)) {
      throw this.#failure("unauthorized", "Only a person can move a thread to another Project.");
    }
    const bootstrap = await this.#projects.bootstrap(authenticatedWindowId);
    const visible = bootstrap.active.some(
      (candidate) => String(candidate.id) === String(command.projectId),
    );
    const destination = visible ? this.#persistence.readProject(command.projectId) : undefined;
    if (destination === undefined) {
      throw this.#failure("invalid", THREAD_MOVE_REFUSALS["destination-unavailable"]);
    }
    if (
      current.workingFolderId !== undefined &&
      String(destination.id) !== String(current.projectId)
    )
      throw this.#failure(
        "invalid",
        "This task's working folder is bound to its current Project. Start a new task in the destination Project.",
      );
    const destinationFolder =
      destination.type === THREAD_ROUTE.text ? "" : destination.binding.canonicalRoot;
    const signals = await this.#restSignals(current.id);
    const decision = decideThreadMove({
      thread: { lifecycle: current.lifecycle, ...signals },
      source: {
        id: String(source.id),
        mode: THREAD_ROUTE.folder,
        folder: source.binding.canonicalRoot,
      },
      destination: {
        id: String(destination.id),
        mode: destination.type,
        lifecycle: destination.lifecycle,
        folder: destinationFolder,
      },
    });
    if (decision.status === "refused") {
      throw this.#failure("invalid", THREAD_MOVE_REFUSALS[decision.reason]);
    }
    if (destination.type !== THREAD_ROUTE.folder) {
      throw this.#failure("invalid", THREAD_MOVE_REFUSALS["different-mode"]);
    }
    const destinationRevision = destination.bindingHistory.at(-1);
    if (destinationRevision === undefined || destinationFolder.trim() === "") {
      throw this.#failure("invalid", THREAD_MOVE_REFUSALS["destination-unavailable"]);
    }
    // The destination's own provider policy still applies to the thread's provider.
    const provider = this.#persistence.readProviderInstance(current.providerInstanceId);
    if (provider !== undefined) {
      try {
        assertProviderAllowedByProjectPolicy(
          destination,
          provider,
          this.#readProviderModel?.(current.providerInstanceId, current.modelId),
        );
      } catch (error) {
        if (error instanceof ProjectProviderPolicyRejected) {
          throw this.#failure("unauthorized", error.message);
        }
        throw error;
      }
    }
    // Keep the thread working in the same place: name it relative to the new root.
    const offset = folderRelativeTo(destinationFolder, source.binding.canonicalRoot) ?? ".";
    const currentDirectory = current.workingDirectory ?? ".";
    const workingDirectory = decodeThreadWorkingDirectory(
      offset === "."
        ? currentDirectory
        : currentDirectory === "."
          ? offset
          : `${offset}/${currentDirectory}`,
    );
    try {
      await this.#workingDirectories.resolve(destinationFolder, workingDirectory);
    } catch {
      throw this.#failure("invalid", "The working directory is unavailable.");
    }
    // The destination's highest level holds the thread from its first turn
    // there, so a level above it is lowered with the move and recorded.
    const updated = this.#heldToProjectLimit(
      decodeThreadWithFolderGrant({
        ...current,
        projectId: destination.id,
        bindingRevisionId: destinationRevision.revisionId,
        workingDirectory,
        version: command.expectedVersion + 1,
        updatedAt: decodeTimestamp(this.#clock()),
      }),
    );
    this.#appendWithLevelChange(current, updated, actor);
    return { kind: "thread-updated", thread: updated };
  }

  /** Refuses a level asked for above the Project's highest, before anything changes. */
  #requireWithinProjectLimit(
    project: { readonly accessLimit?: ProjectAccessLimit | undefined },
    access: FolderThreadAccess,
  ): void {
    const refusal = projectLimitRefusal(workModeOfAccess(access), project.accessLimit);
    if (refusal !== undefined) throw this.#failure("unauthorized", refusal);
  }

  /**
   * The thread as its Project's highest level leaves it. The limit is read as
   * the thread is written: one set while the request waited holds it too, and
   * setting it could not lower a thread that did not exist there yet.
   */
  #heldToProjectLimit(thread: ThreadWithFolderGrant): ThreadWithFolderGrant {
    const project = this.#persistence.readProject(thread.projectId);
    if (project?.type !== THREAD_ROUTE.folder) return thread;
    const held = threadWithinProjectLimit(thread, project.accessLimit);
    return held === thread ? thread : decodeThreadWithFolderGrant(held);
  }

  /** Records a thread's update with the level change it makes, if it makes one. */
  #appendWithLevelChange(
    current: ThreadWithFolderGrant,
    updated: ThreadWithFolderGrant,
    actor: EventActor,
  ): void {
    this.#inUnit(() => {
      this.#append(
        current.id,
        current.version,
        "thread.updated@1",
        { kind: "thread-updated", thread: updated },
        actor,
      );
      this.#journalLevelChange(
        {
          scope: "thread",
          from: workModeOfAccess(current.access),
          to: workModeOfAccess(updated.access),
          projectId: updated.projectId,
          threadId: String(current.id),
        },
        actor,
      );
    });
    this.#projection.apply({ kind: "thread-updated", thread: updated });
  }

  /**
   * Brings the Project's threads down to a highest level the person just set,
   * each as a recorded change of its own, as the level menu would. A thread
   * that changed meanwhile is left: every turn is held to the limit as it
   * starts. Lifting a limit gives no thread its earlier level back. The
   * threads keep their place in every list: none of them moved.
   */
  lowerThreadsToProjectLimit(projectId: ProjectId, actor: EventActor | undefined): void {
    const project = this.#persistence.readProject(projectId);
    if (project?.type !== THREAD_ROUTE.folder || project.accessLimit === undefined) return;
    for (const current of this.#projection.listByProject(projectId)) {
      const held = threadWithinProjectLimit(current, project.accessLimit);
      if (held === current) continue;
      const updatedAt = decodeTimestamp(this.#clock());
      const updated = decodeThreadWithFolderGrant({
        ...held,
        ...nextThreadRevision(current, updatedAt, "preserve"),
      });
      try {
        this.#appendWithLevelChange(current, updated, actor ?? localPerson());
      } catch (error) {
        if (!(error instanceof ConcurrencyConflict)) throw error;
      }
    }
  }

  #assertReady(): void {
    const status = this.#persistence.status();
    if (status.state !== "current" || status.integrity !== "ok") {
      throw this.#failure("unavailable", "The thread service is unavailable.");
    }
  }

  /**
   * A folder thread in a server folder Project. It starts in the Project's own
   * folder on the server, at the account's default access (a server Project
   * has no override of its own), and takes no issue or terminal session,
   * which this host reads from its own folders and accounts.
   */
  async #createServerThread(
    authenticatedWindowId: WindowId,
    command: Extract<FolderThreadCommand, { readonly kind: typeof THREAD_COMMAND.folder.create }>,
    bindingRevisionId: BindingRevisionId,
    executionContext: FolderThreadExecutionContext | undefined,
  ): Promise<FolderThreadCommandResult> {
    // The window must be one this host serves; the Project is the person's.
    await this.#projects.bootstrap(authenticatedWindowId);
    const settings = this.#currentSettings();
    const access = command.access ?? settings.defaultAccess;
    this.#requireFullAccessRunFlag({
      authenticatedWindowId,
      actor: executionContext?.actor ?? localPerson(),
      enabled: command.fullAccessRunFlag === true,
      access,
      strict: command.strict,
      settings,
    });
    if (String(command.bindingRevisionId) !== String(bindingRevisionId)) {
      throw this.#failure("stale", "The Project folder changed. Reload and try again.");
    }
    if (command.workingDirectory !== undefined && String(command.workingDirectory) !== ".") {
      throw this.#failure("unsupported", SERVER_THREAD_STAYS_IN_FOLDER);
    }
    if (
      command.issueContext !== undefined ||
      command.linearIssueContext !== undefined ||
      command.terminalSession !== undefined
    ) {
      throw this.#failure(
        "unsupported",
        "A thread in a Project on a server starts without an issue or a terminal session.",
      );
    }
    this.#requireHelperModel({
      authenticatedWindowId,
      executionContext,
      choice: command.helperModel,
    });
    await this.#requireProviderModel(
      command.providerInstanceId,
      command.modelId,
      undefined,
      command.modelOptionValues,
    );
    if (this.#projection.read(command.threadId) !== undefined) {
      throw this.#failure("invalid", "Thread already exists.");
    }
    const created = decodeThreadWithFolderGrant(
      createThread({
        id: command.threadId,
        projectId: command.projectId,
        title: command.title,
        providerInstanceId: command.providerInstanceId,
        modelId: command.modelId,
        modelOptionValues: command.modelOptionValues,
        bindingRevisionId,
        workingDirectory: decodeThreadWorkingDirectory("."),
        access,
        ...(access === "full-access" &&
        (command.strict ?? command.fullAccessSandbox ?? defaultFullAccessSandboxFor({ settings }))
          ? { fullAccessSandbox: true }
          : {}),
        ...(command.fullAccessRunFlag === true ? { fullAccessRunFlag: true } : {}),
        ...(command.strict === undefined ? {} : { strict: command.strict }),
        helperModel: command.helperModel,
        // A server thread's turns place only the hosted connectors among these.
        ...this.#offeredAtCreation(),
        createdAt: decodeTimestamp(this.#clock()),
      }),
    );
    this.#requireInitialSandbox(created);
    const journaled = journalWithInheritedMark({
      journal: this.#persistence.journal,
      record: this.#recordExternalContentIngestion,
      threadId: String(created.id),
      mark: executionContext?.inheritedMark,
      correlationId: () => this.#uuid(),
      journalThread: () => {
        this.#append(
          created.id,
          0,
          "thread.created@1",
          { kind: "thread-created", thread: created },
          isRoutineHostScope(authenticatedWindowId)
            ? "system"
            : (executionContext?.actor ?? localPerson()),
        );
      },
    });
    if (journaled.status === "refused") {
      throw this.#failure("unavailable", INHERITED_MARK_REFUSAL);
    }
    this.#projection.apply({ kind: "thread-created", thread: created });
    return { kind: "thread-created", thread: created };
  }

  /** The marks a thread copies when it is created; empty adds nothing. */
  #offeredAtCreation(): { readonly offeredExtensionIds?: ReadonlyArray<ToolExtensionId> } {
    const offered = this.#newThreadOfferIds?.() ?? [];
    return offered.length === 0 ? {} : { offeredExtensionIds: offered };
  }

  #requireInitialSandbox(thread: ThreadWithFolderGrant): void {
    if (thread.access !== "full-access" || thread.fullAccessSandbox !== true) return;
    const provider = this.#persistence.readProviderInstance(thread.providerInstanceId);
    if (provider === undefined || !fullAccessSandboxSupported(provider.driverKind)) {
      throw this.#failure("unsupported", "This provider cannot keep the sandbox at Full access.");
    }
  }

  /**
   * Refuses a helper choice the thread may not keep, checked the same way at
   * creation and at a later change. A creation that carries none passes: a
   * thread starts at Use Settings.
   */
  #requireHelperModel(input: {
    readonly authenticatedWindowId: WindowId;
    readonly executionContext: FolderThreadExecutionContext | undefined;
    /** The thread being changed; absent while it is being created. */
    readonly thread?: ThreadWithFolderGrant;
    readonly choice: ThreadHelperModel | undefined;
    /** A change command, which is checked even when it clears the choice. */
    readonly changes?: true;
  }): void {
    if (input.choice === undefined && input.changes !== true) return;
    const refusal = threadHelperModelRefusal({
      fromPerson:
        input.executionContext?.fromPerson === true &&
        !isRoutineHostScope(input.authenticatedWindowId),
      coordinator:
        input.thread !== undefined &&
        (this.#coordinatorThreadIds?.() ?? []).some(
          (id) => String(id) === String(input.thread?.id),
        ),
      worker:
        (input.thread?.coordinatorThreadId ?? input.executionContext?.coordinatorThreadId) !==
        undefined,
      choice: input.choice,
      rolesSetUp: this.#helperModelRolesSetUp?.() === true,
      providerKnown: (providerInstanceId) =>
        this.#persistence.readProviderInstance(providerInstanceId) !== undefined,
    });
    if (refusal !== undefined) {
      throw this.#failure(
        refusal === "not-a-person" ? "unauthorized" : "invalid",
        THREAD_HELPER_MODEL_REFUSALS[refusal],
      );
    }
  }

  #requireFullAccessRunFlag(input: {
    readonly authenticatedWindowId: WindowId;
    readonly actor: EventActor;
    readonly enabled: boolean;
    readonly access: FolderThreadAccess;
    readonly strict: boolean | null | undefined;
    readonly project?: Project | undefined;
    readonly settings: FolderSettings;
  }): void {
    if (!input.enabled) return;
    if (isRoutineHostScope(input.authenticatedWindowId) || input.actor.kind !== "local-user") {
      throw this.#failure(
        "unauthorized",
        "Only the person starts a thread with the per-run Full access flag.",
      );
    }
    if (input.access !== "full-access") {
      throw this.#failure(
        "invalid",
        "The per-run Full access flag starts a thread at Full access only.",
      );
    }
    if (
      resolveStrict({
        thread: { strict: input.strict ?? undefined },
        project: input.project?.type === THREAD_ROUTE.folder ? input.project : undefined,
        settings: input.settings,
      })
    ) {
      throw this.#failure("invalid", STRICT_REFUSES_FULL_ACCESS_RUN_FLAG);
    }
  }

  async #requireAccessibleActiveWorkProject(
    authenticatedWindowId: WindowId,
    projectId: ProjectId,
  ): Promise<Extract<Project, { readonly type: typeof THREAD_ROUTE.folder }>> {
    const activeWorkProjects = await this.#activeWorkProjectIds(authenticatedWindowId);
    if (!activeWorkProjects.has(String(projectId))) {
      throw this.#failure("unauthorized", "Project is unavailable for this window.");
    }
    const project = this.#persistence.readProject(projectId);
    if (project?.type !== THREAD_ROUTE.folder || project.lifecycle !== "active") {
      throw this.#failure("unauthorized", "Project is unavailable for this window.");
    }
    return project;
  }

  async #activeWorkProjectIds(authenticatedWindowId: WindowId): Promise<Set<string>> {
    const bootstrap = await this.#projects.bootstrap(authenticatedWindowId);
    return new Set(
      bootstrap.active
        .filter((project) => project.type === THREAD_ROUTE.folder && project.lifecycle === "active")
        .map((project) => String(project.id)),
    );
  }

  /**
   * A due date belongs to the Project, but the reminder lands on its newest
   * open thread — the place the person would pick the work up, the same rule
   * the Work board follows. Only a Project that keeps a status file is read; one
   * whose status cannot be read simply carries no mark; it must not empty the
   * sidebar.
   */
  async #dueRemindersByThread(
    threads: ReadonlyArray<ThreadWithFolderGrant>,
    projects?: ReadonlyMap<string, Project | undefined>,
  ): Promise<ReadonlyMap<string, WorkStatusDatedItem>> {
    const port = this.#projectDueReminder;
    const reminders = new Map<string, WorkStatusDatedItem>();
    if (port === undefined) return reminders;
    const newestByProject = new Map<string, ThreadWithFolderGrant>();
    for (const thread of threads) {
      if (thread.lifecycle !== "active" || thread.completedAt !== undefined) continue;
      const key = String(thread.projectId);
      const current = newestByProject.get(key);
      if (current === undefined || current.updatedAt < thread.updatedAt) {
        newestByProject.set(key, thread);
      }
    }
    await Promise.all(
      [...newestByProject.values()].map(async (thread) => {
        const project =
          projects?.get(String(thread.projectId)) ??
          this.#persistence.readProject(thread.projectId);
        if (project?.type !== THREAD_ROUTE.folder || !workProjectKeepsStatusFile(project)) return;
        try {
          const item = await port(project.id, project.binding.canonicalRoot);
          if (item !== undefined) reminders.set(String(thread.id), item);
        } catch {
          // A status file that refuses to read leaves the thread unmarked.
        }
      }),
    );
    return reminders;
  }

  idleForMove(threadId: ThreadId) {
    return (
      !this.#issueContext?.peekFramedForFirstTurn(threadId) &&
      !this.#linearIssueContext?.peekFramedForFirstTurn(threadId) &&
      !this.#coordinatorThreadIds?.().includes(threadId) &&
      !this.#runningTerminalCounts?.().get(threadId) &&
      !this.#runningSubagentCounts?.().get(threadId) &&
      !this.#unfinishedWork?.(threadId) &&
      !this.#openFollowUps?.(threadId)
    );
  }

  async authorizeMove(windowId: WindowId, threadId: ThreadId) {
    const source = await this.read(windowId, threadId);
    if (!source) throw this.#failure("unauthorized", "Thread is unavailable.");
    await this.#requireAccessibleActiveWorkProject(windowId, source.projectId);
  }

  async admitsMoveProject(
    projectId: ProjectId,
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ) {
    const project = await this.#requireAccessibleActiveWorkProject(
      ROUTINE_HOST_SCOPE_ID,
      projectId,
    );
    const scope = decodeThreadWorkingDirectory(".");
    await this.#workingDirectories.resolve(project.binding.canonicalRoot, scope);
    // The host may inspect an already verified model. A move never sends it a test prompt.
    await this.#requireProviderModel(
      providerInstanceId,
      modelId,
      project,
      undefined,
      undefined,
      false,
    );
  }

  async #requireProviderModel(
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
    /**
     * The local folder Project whose provider policy applies; absent for a
     * server Project, which has none of its own: its turn admits only the
     * Octant Harness, which the turn checks before it binds.
     */
    project: Project | undefined,
    modelOptionValues?: ProviderModelOptionValues,
    selection?: ProjectModelSelection,
    verifyTools = true,
  ): Promise<void> {
    const provider = this.#persistence.readProviderInstance(providerInstanceId);
    if (provider === undefined || !provider.enabled) {
      throw this.#failure("unavailable", "Selected provider is unavailable.");
    }
    if (project !== undefined && project.type !== THREAD_ROUTE.folder) {
      throw this.#failure("unauthorized", "Project is unavailable for this window.");
    }
    try {
      if (project !== undefined) {
        assertProviderAllowedByProjectPolicy(
          project,
          provider,
          this.#readProviderModel?.(providerInstanceId, modelId),
        );
      }
    } catch (error) {
      if (error instanceof ProjectProviderPolicyRejected) {
        throw this.#failure("unauthorized", error.message);
      }
      throw error;
    }
    const validateOptions = (model: ProviderModel | undefined) => {
      if (unsupportedModelOptionValues(modelOptionValues, model?.options ?? []).length > 0) {
        throw this.#failure("invalid", "Selected model does not offer those model options.");
      }
    };
    if (this.#probeProvider === undefined) {
      validateOptions(this.#readProviderModel?.(providerInstanceId, modelId));
      return;
    }
    // Selecting a model for a folder thread is its first use here: Work needs
    // tools, so the host verifies a direct-endpoint model itself before the
    // probe below reads the record. A check that fails leaves the model
    // unverified and the selection refused, as it was before.
    if (verifyTools)
      await this.#verifyModelToolsOnFirstUse?.(providerInstanceId, modelId).catch(() => undefined);
    let probe: ProviderProbeResult;
    try {
      probe = await this.#probeProvider(providerInstanceId, selection);
    } catch {
      throw this.#failure("unavailable", "Selected provider is unavailable.");
    }
    const selectedModel = probe.models.find((model) => String(model.id) === String(modelId));
    const modelAvailable = selectedModel !== undefined;
    validateOptions(selectedModel);
    if (probe.readiness !== "ready" && !(probe.readiness === "degraded" && modelAvailable)) {
      throw this.#failure(
        probe.readiness === "unauthenticated"
          ? "unauthorized"
          : probe.readiness === "incompatible"
            ? "unsupported"
            : "unavailable",
        "Selected provider is not ready.",
      );
    }
    if (!modelAvailable) {
      throw this.#failure("invalid", "Selected model is unavailable.");
    }
    const refreshedProject =
      project === undefined ? undefined : this.#persistence.readProject(project.id);
    if (
      project !== undefined &&
      (refreshedProject?.type !== THREAD_ROUTE.folder ||
        refreshedProject.lifecycle !== "active" ||
        refreshedProject.version !== project.version)
    ) {
      throw this.#failure("unauthorized", "Project is unavailable for this window.");
    }
    try {
      if (refreshedProject?.type === THREAD_ROUTE.folder) {
        assertProviderAllowedByProjectPolicy(
          refreshedProject,
          provider,
          this.#readProviderModel?.(providerInstanceId, modelId) ?? selectedModel,
        );
      }
    } catch (error) {
      if (error instanceof ProjectProviderPolicyRejected) {
        throw this.#failure("unauthorized", error.message);
      }
      throw error;
    }
    if (
      !hasWorkToolAuthority(provider.driverKind, selectedModel, probe.verifiedToolModelIds ?? [])
    ) {
      throw this.#failure("unsupported", "Selected model has no verified tool authority.");
    }
    const refreshedProvider = this.#persistence.readProviderInstance(providerInstanceId);
    if (
      refreshedProvider === undefined ||
      !refreshedProvider.enabled ||
      refreshedProvider.version !== provider.version ||
      refreshedProvider.driverKind !== provider.driverKind
    ) {
      throw this.#failure("unavailable", "Selected provider changed. Reload and try again.");
    }
  }

  /**
   * A person sending the thread a turn is re-engaging with it: a completed
   * thread comes back to the active list and a snoozed one wakes, the same
   * way an explicit Reopen or Wake would. Journals nothing for a thread that
   * was already in play.
   */
  noteTurnRequested(threadId: ThreadId): void {
    const current = this.#projection.read(threadId);
    if (current === undefined) return;
    if (current.completedAt === undefined && current.snooze === undefined) return;
    const updated = decodeThreadWithFolderGrant({
      ...withoutThreadRest(current),
      version: current.version + 1,
      updatedAt: decodeTimestamp(this.#clock()),
    });
    this.#append(current.id, current.version, "thread.updated@1", {
      kind: "thread-updated",
      thread: updated,
    });
    this.#projection.apply({ kind: "thread-updated", thread: updated });
  }

  /**
   * A side task's report is about to start a turn here. The thread is not
   * settled any more; a snooze the person set keeps holding.
   */
  noteReportAdmitted(threadId: ThreadId): void {
    this.#changeRestAsHost(threadId, (thread) => restAfterReport(thread));
  }

  /** The turn a side task's report started here failed, so a person's snooze ends. */
  noteReportTurnFailed(threadId: ThreadId): void {
    this.#changeRestAsHost(threadId, (thread) => restAfterReportFailure(thread));
  }

  #changeRestAsHost(
    threadId: ThreadId,
    rested: (
      thread: ThreadWithFolderGrant,
    ) => Omit<ThreadWithFolderGrant, "completedAt" | "snooze"> &
      Pick<Partial<ThreadWithFolderGrant>, "completedAt" | "snooze">,
  ): void {
    const current = this.#projection.read(threadId);
    if (current === undefined) return;
    const rest = rested(current);
    if (rest.completedAt === current.completedAt && rest.snooze === current.snooze) return;
    const updated = decodeThreadWithFolderGrant({
      ...rest,
      version: current.version + 1,
      updatedAt: decodeTimestamp(this.#clock()),
    });
    this.#append(
      current.id,
      current.version,
      "thread.updated@1",
      { kind: "thread-updated", thread: updated },
      "system",
    );
    this.#projection.apply({ kind: "thread-updated", thread: updated });
  }

  /**
   * Carries out the person's "on a usage limit, hand off to" opt-in once the
   * thread's latest turn has stopped. The move is the ordinary provider
   * change, made by the host under the person's standing choice, so the next
   * turn carries the disclosed handoff; what happened (or why nothing could)
   * is recorded on the thread naming both accounts. A failure here never
   * touches the stopped turn, which already says it hit the limit.
   */
  async handOffAfterUsageLimit(threadId: ThreadId): Promise<UsageLimitHandedOff | undefined> {
    const current = this.#projection.read(threadId);
    const handoff = current?.usageLimitHandoff;
    if (current === undefined || handoff === undefined || current.lifecycle !== "active")
      return undefined;
    const turn = this.#latestTurn(threadId);
    const limitStopId =
      turn !== undefined && turn.status !== "running" && turn.failure?.usageLimit !== undefined
        ? String(turn.turnId)
        : undefined;
    const from = this.#persistence.readProviderInstance(current.providerInstanceId);
    const to = this.#persistence.readProviderInstance(handoff.providerInstanceId);
    const decision = decideUsageLimitHandoff({
      targetProviderInstanceId: String(handoff.providerInstanceId),
      lastStopId: handoff.last?.stopId,
      limitStopId,
      modelPoolOn: false,
      from,
      to,
    });
    if (decision.kind === "stays" || limitStopId === undefined) return undefined;
    let detail = decision.kind === "stopped" ? decision.message : undefined;
    if (decision.kind === "hands-off") {
      try {
        await this.execute(
          ROUTINE_HOST_SCOPE_ID,
          {
            kind: THREAD_COMMAND.folder.changeProvider,
            threadId: current.id,
            expectedVersion: current.version,
            providerInstanceId: handoff.providerInstanceId,
            modelId: current.modelId,
          },
          { actor: hostActor() },
        );
      } catch (error) {
        detail = error instanceof Error && error.message.trim() !== "" ? error.message : undefined;
        detail ??= "The account to hand off to could not take the thread.";
      }
    }
    const latest = this.#projection.read(threadId);
    if (latest === undefined) return undefined;
    const updated = decodeThreadWithFolderGrant({
      ...withUsageLimitHandoffOutcome(latest, {
        kind: detail === undefined ? "handed-off" : "stopped",
        stopId: limitStopId,
        fromProviderInstanceId: current.providerInstanceId,
        toProviderInstanceId: handoff.providerInstanceId,
        at: decodeTimestamp(this.#clock()),
        ...(detail === undefined ? {} : { detail: detail.slice(0, 512) }),
      }),
      version: latest.version + 1,
      updatedAt: decodeTimestamp(this.#clock()),
    });
    this.#append(
      latest.id,
      latest.version,
      "thread.updated@1",
      { kind: "thread-updated", thread: updated },
      "system",
    );
    this.#projection.apply({ kind: "thread-updated", thread: updated });
    // Continuing is the person's own opt-in, and only a handoff that moved
    // the thread has anywhere to continue on.
    return handoff.continuesTurn === true && detail === undefined
      ? { stopId: limitStopId, toProviderInstanceId: handoff.providerInstanceId }
      : undefined;
  }

  /**
   * Records what "and continue there" did for the stop a handoff acted on. A
   * thread that is gone, or whose handoff has moved on to another stop, is
   * left as it is.
   */
  recordUsageLimitContinuation(
    threadId: ThreadId,
    stopId: string,
    continuation: ThreadUsageLimitContinuation,
  ): void {
    const current = this.#projection.read(threadId);
    if (current === undefined) return;
    const recorded = withUsageLimitContinuation(current, stopId, continuation);
    if (recorded === current) return;
    const updated = decodeThreadWithFolderGrant({
      ...recorded,
      version: current.version + 1,
      updatedAt: decodeTimestamp(this.#clock()),
    });
    this.#append(
      current.id,
      current.version,
      "thread.updated@1",
      { kind: "thread-updated", thread: updated },
      "system",
    );
    this.#projection.apply({ kind: "thread-updated", thread: updated });
  }

  /**
   * Archive one completed thread on the host's own timer. Re-reads the thread
   * and re-decides from the authoritative record, so a thread reopened between
   * the sweep's read and this call is left alone rather than archived on stale
   * evidence. Archiving keeps everything; it only leaves the shelves.
   */
  archiveCompletedThread(
    threadId: ThreadId,
    input: CompletedThreadArchiveInput,
  ): CompletedThreadArchiveOutcome {
    const current = this.#projection.read(threadId);
    if (current === undefined) return { status: "skipped", reason: "not-found" };
    if (this.#isProjectConversation(current)) return { status: "skipped", reason: "not-due" };
    if (
      !completedThreadArchiveDue({
        lifecycle: current.lifecycle,
        completedAt: current.completedAt,
        afterDays: input.afterDays,
        now: input.now,
      })
    ) {
      return { status: "skipped", reason: "not-due" };
    }
    const updated = decodeThreadWithFolderGrant(
      editThread(current, { kind: "archive" }, decodeTimestamp(this.#clock())),
    );
    this.#append(
      current.id,
      current.version,
      "thread.updated@1",
      { kind: "thread-updated", thread: updated },
      "system",
    );
    this.#projection.apply({ kind: "thread-updated", thread: updated });
    return { status: "archived" };
  }

  /**
   * The same signals for the person's own Settle and Snooze. A turn a usage
   * limit stopped waits for the provider and asks nothing, so "answer it
   * first" would send the person to a question that is not there. The host's
   * own settling still leaves such a thread in view.
   */
  async #personRestSignals(threadId: ThreadId) {
    const signals = await this.#restSignals(threadId);
    const turn = this.#latestTurn(threadId);
    const providersWait =
      signals.waitsOnTurnAlone &&
      turn?.status === "waiting" &&
      turn.failure?.usageLimit !== undefined;
    return {
      executing: signals.executing,
      awaitingInput: signals.awaitingInput && !providersWait,
    };
  }

  /**
   * What the runtime says about the thread's live work. A runtime that cannot
   * be observed leaves the thread eligible to rest, the same reading the
   * board takes when it keeps such a thread visible.
   */
  async #restSignals(threadId: ThreadId): Promise<{
    readonly executing: boolean;
    readonly awaitingInput: boolean;
    readonly waitsOnTurnAlone: boolean;
  }> {
    const none = { executing: false, awaitingInput: false, waitsOnTurnAlone: false };
    if (this.#observeRuntime === undefined) return none;
    try {
      const activity = await this.#observeRuntime(threadId);
      return {
        executing: activity.executing,
        awaitingInput: activity.awaitingInput === true,
        waitsOnTurnAlone: activity.waitsOnTurnAlone === true,
      };
    } catch {
      return none;
    }
  }

  /**
   * The wake time a limit-owned snooze binds: the declared reset of the
   * thread's current usage-limited stop, read from the journaled turn rather
   * than the caller. Refuses when the tail is not a waiting limited stop or
   * the provider never disclosed a reset.
   */
  #usageResetUntil(
    command: Extract<
      FolderThreadCommand,
      { readonly kind: typeof THREAD_COMMAND.folder.snoozeAtUsageReset }
    >,
  ): UtcTimestamp {
    const turn = this.#latestTurn(command.threadId);
    if (turn === undefined || turn.status !== "waiting" || turn.failure?.usageLimit === undefined) {
      throw this.#failure("invalid", "The thread has no usage-limited stop to hide until.");
    }
    const resetsAt = turn.failure.usageLimit.resetsAt;
    if (resetsAt === undefined) {
      throw this.#failure("invalid", "The provider did not disclose when the limit resets.");
    }
    return resetsAt;
  }

  /** Work's defaults, or ask-first and no default model before any were saved. */
  #currentSettings(): FolderSettings {
    return (
      this.#projection.settings() ?? {
        defaultAccess: DEFAULT_FOLDER_THREAD_ACCESS,
        version: 0 as AggregateVersion,
        updatedAt: decodeTimestamp(this.#clock()),
      }
    );
  }

  async #openProjectConversation(
    authenticatedWindowId: WindowId,
    command: Extract<
      FolderThreadCommand,
      { kind: typeof THREAD_COMMAND.folder.openProjectConversation }
    >,
    actor: EventActor,
  ): Promise<FolderThreadCommandResult> {
    if (isRoutineHostScope(authenticatedWindowId)) {
      throw this.#failure("unauthorized", "This window cannot open the Project conversation.");
    }
    const project = await this.#requireAccessibleActiveWorkProject(
      authenticatedWindowId,
      command.projectId,
    );
    const existingId =
      this.#projection.projectConversationId(command.projectId) ??
      folderProjectConversationId(this.#persistence.journal, command.projectId);
    if (existingId !== undefined) {
      const existing = this.#projection.read(existingId);
      if (existing === undefined || existing.projectId !== command.projectId) {
        throw this.#failure("unavailable", "The Project conversation could not be recovered.");
      }
      this.#projection.applyProjectConversationBound({
        projectId: command.projectId,
        threadId: existing.id,
        boundAt: existing.createdAt,
      });
      return { kind: "work-project-conversation-opened", thread: existing };
    }
    const settings = this.#currentSettings();
    const model =
      command.model ??
      (settings.defaultProviderInstanceId !== undefined && settings.defaultModelId !== undefined
        ? {
            providerInstanceId: settings.defaultProviderInstanceId,
            modelId: settings.defaultModelId,
          }
        : undefined);
    if (model === undefined) {
      throw this.#failure(
        "unavailable",
        "No ready model was selected for this Project. Check its provider access and configured models.",
      );
    }
    const latestBinding = project.bindingHistory.at(-1);
    if (latestBinding === undefined || project.binding.canonicalRoot.trim() === "") {
      throw this.#failure("unavailable", "The Project folder is unavailable.");
    }
    const workingDirectory = "." as ThreadWorkingDirectory;
    try {
      const root = approvedWorkingFolderRoot(project, undefined);
      if (root === undefined) throw new Error("Working folder is unavailable");
      await this.#workingDirectories.resolve(root, workingDirectory);
    } catch {
      throw this.#failure("invalid", "The working directory is unavailable.");
    }
    await this.#requireProviderModel(
      model.providerInstanceId,
      model.modelId,
      project,
      undefined,
      {
        windowId: authenticatedWindowId,
        modelId: model.modelId,
        request: {
          kind: "draft-mentions",
          mode: THREAD_ROUTE.folder,
          projectId: project.id,
          providerInstanceId: model.providerInstanceId,
          modelsFor: model.providerInstanceId,
        },
      },
      true,
    );
    const access = folderProjectNewThreadAccess(project, settings.defaultAccess);
    const timestamp = decodeTimestamp(this.#clock());
    const requested = decodeThreadWithFolderGrant(
      createThread({
        id: decodeThreadId(this.#uuid()),
        projectId: project.id,
        title: project.name,
        providerInstanceId: model.providerInstanceId,
        modelId: model.modelId,
        bindingRevisionId: latestBinding.revisionId,
        workingDirectory,
        access,
        autoSettle: "never",
        messageWake: true,
        ...(access === "full-access" && defaultFullAccessSandboxFor({ project, settings })
          ? { fullAccessSandbox: true }
          : {}),
        ...this.#offeredAtCreation(),
        createdAt: timestamp,
      }),
    );
    const created = this.#heldToProjectLimit(requested);
    this.#requireInitialSandbox(created);
    // Called on the journal itself, whose transaction reads the journal's own state.
    const journal = this.#persistence.journal;
    if (journal.transaction === undefined || journal.replayAggregate === undefined) {
      throw this.#failure("unavailable", "The Project conversation needs transactional storage.");
    }
    try {
      journal.transaction(() => {
        this.#append(
          created.id,
          0,
          "thread.created@1",
          { kind: "thread-created", thread: created },
          actor,
        );
        this.#persistence.journal.append({
          aggregate: {
            aggregateType: FOLDER_PROJECT_CONVERSATION_AGGREGATE_TYPE,
            aggregateId: project.id,
          },
          expectedVersion: 0,
          events: [
            {
              eventId: decodeEventId(this.#uuid()),
              eventName: FOLDER_PROJECT_CONVERSATION_BOUND_EVENT,
              eventVersion: 1,
              correlationId: decodeCorrelationId(this.#uuid()),
              actor,
              occurredAt: timestamp,
              payload: {
                projectId: project.id,
                threadId: created.id,
                boundAt: timestamp,
              },
            },
          ],
        });
      });
    } catch (error) {
      if (error instanceof ConcurrencyConflict) {
        const committedId = folderProjectConversationId(this.#persistence.journal, project.id);
        const committed =
          committedId === undefined ? undefined : this.#projection.read(committedId);
        if (committed !== undefined && committed.projectId === project.id) {
          this.#projection.applyProjectConversationBound({
            projectId: project.id,
            threadId: committed.id,
            boundAt: committed.createdAt,
          });
          return { kind: "work-project-conversation-opened", thread: committed };
        }
      }
      throw error;
    }
    this.#projection.apply({ kind: "thread-created", thread: created });
    this.#projection.applyProjectConversationBound({
      projectId: project.id,
      threadId: created.id,
      boundAt: timestamp,
    });
    return { kind: "work-project-conversation-opened", thread: created };
  }

  /**
   * Start a second folder thread carrying the source's conversation through one
   * turn. The source is untouched. The fork copies the source's turns through
   * that point under requests of its own, marked as carried, in one journal
   * unit with its creation, so a crash never leaves a half-seeded fork; a
   * carried turn ran in the source, so the fork's first turn on a provider
   * that keeps its own session starts a new one with them as text. Provider,
   * model, folder and Project come from the source; the fork starts at Ask
   * first with no profile, running turn or session grant, and a marked source
   * makes a marked fork.
   */
  async #fork(
    authenticatedWindowId: WindowId,
    command: Extract<FolderThreadCommand, { kind: typeof THREAD_COMMAND.folder.fork }>,
    actor: EventActor,
  ): Promise<FolderThreadCommandResult> {
    const turnProjection = this.#turnProjection;
    if (turnProjection.apply === undefined)
      throw this.#failure("unavailable", "Forking is unavailable on this host.");
    const source = this.#projection.read(command.sourceThreadId);
    if (source === undefined || source.lifecycle !== "active") {
      throw this.#failure("invalid", "The thread to fork from is no longer available.");
    }
    const project = await this.#requireAccessibleActiveWorkProject(
      authenticatedWindowId,
      source.projectId,
    );
    if (this.#projection.read(command.threadId) !== undefined) {
      throw this.#failure("invalid", "Thread already exists.");
    }
    const turns = this.#turnProjection.listForThread(source.id);
    const through = turns.findIndex(
      (turn) => String(turn.requestId) === String(command.throughRequestId),
    );
    if (through === -1) {
      throw this.#failure(
        "invalid",
        "That message is no longer part of this thread's conversation.",
      );
    }
    const carried = turns.slice(0, through + 1);
    if (
      carried.some(
        (turn) =>
          turn.status === "accepted" || turn.status === "running" || turn.status === "waiting",
      )
    ) {
      throw this.#failure(
        "stale",
        "A turn up to this point is still running. Wait for it to finish, then fork.",
      );
    }
    const latestBinding = project.bindingHistory.at(-1);
    if (latestBinding === undefined) {
      throw this.#failure("stale", "The Project folder changed. Reload and try again.");
    }
    const now = decodeTimestamp(this.#clock());
    const fork = decodeThreadWithFolderGrant(
      createThread({
        id: command.threadId,
        projectId: source.projectId,
        title: command.title,
        providerInstanceId: source.providerInstanceId,
        modelId: source.modelId,
        modelOptionValues: source.modelOptionValues,
        bindingRevisionId: latestBinding.revisionId,
        workingDirectory: source.workingDirectory ?? ("." as ThreadWorkingDirectory),
        ...(source.workingFolderId === undefined
          ? {}
          : { workingFolderId: source.workingFolderId }),
        access: DEFAULT_FOLDER_THREAD_ACCESS,
        forkedFrom: {
          threadId: source.id,
          throughRequestId: command.throughRequestId,
          carriedTurnCount: carried.length,
        },
        // The fork starts a provider session of its own, so it takes the marks
        // as they stand now, as any new thread does.
        ...this.#offeredAtCreation(),
        createdAt: now,
      }),
    );
    const copies = carried.map((turn) => {
      const requestId = decodeFolderTurnRequestId(this.#uuid());
      const turnId = decodeFolderTurnId(this.#uuid());
      const accepted: FolderTurnAccepted = {
        kind: "turn-accepted",
        requestId,
        threadId: fork.id,
        turnId,
        projectId: fork.projectId,
        authority: turn.authority,
        // A session of the fork's own name: the source's is never resumed here.
        providerSessionId: decodeProviderSessionId(this.#uuid()),
        carriedFrom: { threadId: source.id, requestId: turn.requestId },
        prompt: turn.prompt,
        ...(turn.threadMentionIds === undefined ? {} : { threadMentionIds: turn.threadMentionIds }),
        ...(turn.trackerMentions === undefined ? {} : { trackerMentions: turn.trackerMentions }),
        // Copied with the words: a fork must not make an agent's message read
        // as the person's.
        ...(turn.sender === undefined
          ? {}
          : { sender: copiedMessageSender(turn.sender, turn.prompt) }),
        ...(turn.attachments === undefined
          ? {}
          : {
              attachments: turn.attachments.map((attachment) => ({
                ...attachment,
                source: attachment.source ?? {
                  mode: THREAD_ROUTE.folder,
                  threadId: String(turn.threadId),
                  attachmentId: String(attachment.attachmentId),
                  projectId: String(turn.projectId),
                },
              })),
            }),
        capabilities: turn.capabilities,
        acceptedAt: turn.acceptedAt,
      };
      const updated: FolderTurnUpdated = {
        kind: "turn-updated",
        carried: true,
        requestId,
        threadId: fork.id,
        turnId,
        status: turn.status === "cancelled" || turn.status === "failed" ? turn.status : "completed",
        ...(turn.response === undefined ? {} : { response: turn.response }),
        transcript: turn.transcript,
        ...(turn.failure === undefined ? {} : { failure: turn.failure }),
        updatedAt: turn.updatedAt,
      };
      return { accepted, updated, steeredMessages: turn.steeredMessages ?? [] };
    });
    // The fork carries the source's conversation, so what the source read is
    // in the fork's context from its first turn. A source a person cleared
    // makes an unmarked fork, as a Code fork and a Chat branch do.
    const mark: InheritedExternalContentMark | undefined =
      this.#isMarked?.(source.id) === true
        ? {
            sourceLabel: "work-fork",
            contentReference: `work-fork-${String(source.id)}-${String(command.throughRequestId)}`,
          }
        : undefined;
    let steered: ReadonlyArray<ThreadMessageSteered> = [];
    const journalFork = () => {
      this.#append(fork.id, 0, "thread.created@1", { kind: "thread-created", thread: fork }, actor);
      for (const copy of copies) {
        this.#appendTurn(
          copy.accepted.requestId,
          0,
          "thread.folder.turn-accepted@1",
          copy.accepted,
        );
        this.#appendTurn(copy.accepted.requestId, 1, "thread.folder.turn-updated@1", copy.updated);
      }
      // Journaled beside its turn, not in it, so each is copied as a record of
      // the fork's own turn; without them the fork forgets what the person
      // said while a carried turn ran.
      steered = copies.flatMap((copy) =>
        copy.steeredMessages.map((message) =>
          journalThreadMessageSteered(this.#persistence.journal, {
            mode: THREAD_ROUTE.folder,
            threadId: String(fork.id),
            turnKey: String(copy.accepted.requestId),
            ...message,
            uuid: this.#uuid,
            actor: { kind: "local-user", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) },
          }),
        ),
      );
    };
    if (mark === undefined) this.#inUnit(journalFork);
    else {
      const journaled = journalWithInheritedMark({
        journal: this.#persistence.journal,
        record: this.#recordExternalContentIngestion,
        threadId: String(fork.id),
        mark,
        correlationId: () => this.#uuid(),
        journalThread: journalFork,
      });
      if (journaled.status === "refused")
        throw this.#failure("unavailable", INHERITED_MARK_REFUSAL);
    }
    this.#projection.apply({ kind: "thread-created", thread: fork });
    for (const copy of copies) {
      turnProjection.apply?.(copy.accepted);
      turnProjection.apply?.(copy.updated);
    }
    for (const record of steered) turnProjection.applySteeredMessage?.(record);
    return { kind: "thread-created", thread: fork };
  }

  /** One event of a fork's carried turn, on that turn's own stream. */
  #appendTurn(
    requestId: FolderTurnAccepted["requestId"],
    expectedVersion: number,
    eventName: "thread.folder.turn-accepted@1" | "thread.folder.turn-updated@1",
    payload: FolderTurnAccepted | FolderTurnUpdated,
  ): void {
    this.#persistence.journal.append({
      aggregate: { aggregateType: THREAD_PROTOCOL.folderTurn, aggregateId: String(requestId) },
      expectedVersion,
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor: { kind: "local-user", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) },
          occurredAt: decodeTimestamp(this.#clock()),
          payload,
        },
      ],
    });
  }

  /** Runs `body` as one journal unit where the journal offers one. */
  #inUnit(body: () => void): void {
    const journal = this.#persistence.journal;
    if (journal.transaction === undefined) body();
    else journal.transaction(body);
  }

  /**
   * Records a guardrail change as its own single-event aggregate, so no
   * thread or settings version waits on it. Every change is recorded under
   * the event that means it — a lowering, an access raise into a still-gated
   * level, or any other change — because the access notices read raised
   * levels from this same journal.
   */
  #journalLevelChange(
    change: {
      readonly scope: "global" | "project" | "thread";
      readonly from: PermissionMode;
      readonly to: PermissionMode;
      readonly projectId?: ProjectId;
      readonly threadId?: string;
    },
    actor: EventActor = { kind: "local-user", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) },
  ): void {
    if (change.from === change.to) return;
    const payload = { surface: THREAD_ROUTE.folder, ...change };
    const [eventName, body] = guardrailLowered(change.from, change.to)
      ? ([GUARDRAIL_LEVEL_LOWERED, decodeGuardrailLevelLowered(payload)] as const)
      : threadAccessRaised(change.from, change.to)
        ? ([GUARDRAIL_ACCESS_RAISED, decodeGuardrailAccessRaised(payload)] as const)
        : ([GUARDRAIL_LEVEL_CHANGED, decodeGuardrailLevelChange(payload)] as const);
    this.#persistence.journal.append({
      aggregate: { aggregateType: "guardrail-change", aggregateId: this.#uuid() },
      expectedVersion: 0,
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor,
          occurredAt: decodeTimestamp(this.#clock()),
          payload: body,
        },
      ],
    });
  }

  #append(
    threadId: ThreadId,
    expectedVersion: number,
    eventName: "thread.created@1" | "thread.updated@1" | "thread.completion-confirmed@1",
    payload: unknown,
    // Everything a person asks for is theirs; only the host's own timer
    // writes as the system, so a journal reader can tell the two apart.
    actorKind: "local-user" | "system" | EventActor = "local-user",
  ): void {
    this.#persistence.journal.append({
      aggregate: {
        aggregateType: "thread.folder",
        aggregateId: String(threadId),
      },
      expectedVersion,
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor:
            typeof actorKind === "object"
              ? actorKind
              : actorKind === "system"
                ? { kind: "system", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) }
                : { kind: "local-user", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) },
          occurredAt: decodeTimestamp(this.#clock()),
          payload,
        },
      ],
    });
  }

  /**
   * A schedule or cancel is two facts about the same aggregate head: the
   * resume record itself and the thread row surfaces refresh through. They
   * land in one append so a replay can never see one without the other.
   */
  #appendBoth(
    threadId: ThreadId,
    expectedVersion: number,
    events: ReadonlyArray<readonly [string, unknown]>,
    actor: EventActor,
  ): void {
    this.#persistence.journal.append({
      aggregate: {
        aggregateType: "thread.folder",
        aggregateId: String(threadId),
      },
      expectedVersion,
      events: events.map(([eventName, payload]) => ({
        eventId: decodeEventId(this.#uuid()),
        eventName,
        eventVersion: 1,
        correlationId: decodeCorrelationId(this.#uuid()),
        actor,
        occurredAt: decodeTimestamp(this.#clock()),
        payload,
      })),
    });
  }

  #mapFailure(error: unknown): FolderThreadServiceError {
    if (error instanceof FolderThreadServiceError) return error;
    if (error instanceof ThreadIdInUse) {
      return this.#failure("invalid", "That thread ID is already in use.");
    }
    if (error instanceof ConcurrencyConflict) {
      return this.#failure("stale", "Thread changed. Reload and try again.");
    }
    if (error instanceof JournalWriteFailed || error instanceof ProjectionApplicationFailed) {
      return this.#failure(
        "unavailable",
        persistenceFailureMessage(error, "The thread service is unavailable."),
      );
    }
    return this.#failure("unavailable", "The thread service is unavailable.");
  }

  #failure(category: FolderThreadFailure["category"], message: string): FolderThreadServiceError {
    return new FolderThreadServiceError(decodeFolderThreadFailure({ category, message }));
  }
}

/** The live signals the board folds; `awaitingInput` is absent from older observers. */
export interface FolderThreadRuntimeActivity {
  readonly executing: boolean;
  readonly awaitingInput?: boolean;
  readonly awaitingKind?: "approval" | "user-input";
  /** `awaitingInput` is only because the latest turn's status is `waiting`. */
  readonly waitsOnTurnAlone?: boolean;
  /** Present while a turn runs: its start and latest step, already redacted. */
  readonly turnStartedAt?: string;
  readonly liveStep?: ThreadLiveStep;
  readonly turnProgress?: ThreadTurnProgress;
}

const FOLDER_COMPLETE_REFUSALS = {
  archived: "An archived thread cannot be settled.",
  executing: "Wait for the running turn to finish before settling this thread.",
  "awaiting-input": "This thread is waiting on you; answer it before settling it.",
} as const;

const FOLDER_SNOOZE_REFUSALS = {
  archived: "An archived thread cannot be snoozed.",
  "awaiting-input": "This thread is waiting on you; answer it before snoozing it.",
  "wake-time-not-in-future": "Pick a wake time that is still ahead.",
} as const;

/**
 * The thread at `access`. In Plan it remembers the guarded level an approved
 * plan returns it to, as a checkout thread does: the one asked for, else the one
 * it already remembers, else the level it leaves (Ask first when it leaves
 * Full access). Outside Plan it remembers none.
 */
function threadAtAccess(
  current: Omit<ThreadWithFolderGrant, "fullAccessSandbox">,
  access: FolderThreadAccess,
  asked?: WorkPlanReturnAccess,
): Omit<ThreadWithFolderGrant, "fullAccessSandbox"> {
  const { planReturnAccess: remembered, ...rest } = current;
  const planReturnAccess =
    access !== "plan"
      ? undefined
      : (asked ??
        (current.access === "plan" ? remembered : undefined) ??
        workPlanReturnOf(current.access));
  return { ...rest, access, ...(planReturnAccess === undefined ? {} : { planReturnAccess }) };
}

/**
 * A thread as its Project's highest level leaves it: its level, and the one
 * Plan returns to. The choices that only mean something at Full access go
 * with it. The same thread when nothing is above the limit.
 */
function threadWithinProjectLimit(
  thread: ThreadWithFolderGrant,
  limit: ProjectAccessLimit | undefined,
): Omit<ThreadWithFolderGrant, "fullAccessSandbox"> {
  const access = folderThreadAccessWithinProjectLimit(thread.access, limit);
  const returnsTo =
    thread.planReturnAccess === undefined
      ? undefined
      : folderThreadAccessWithinProjectLimit(thread.planReturnAccess, limit);
  if (access === thread.access && returnsTo === thread.planReturnAccess) return thread;
  const { fullAccessSandbox: _sandbox, fullAccessRunFlag: _runFlag, ...rest } = thread;
  return threadAtAccess(
    rest,
    access,
    returnsTo === undefined ? undefined : workPlanReturnOf(returnsTo),
  );
}

/** The picker's word for a folder thread's stored level. */
function workModeOfAccess(access: FolderThreadAccess): PermissionMode {
  return permissionModeOf(folderAccessOf(access));
}

/** The host acting on a person's standing choice, never as the person. */
function hostActor(): EventActor {
  return { kind: "system", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) };
}

function localPerson(): EventActor {
  return { kind: "local-user", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) };
}

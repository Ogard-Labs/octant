import {
  THREAD_PROTOCOL,
  THREAD_ROUTE,
  THREAD_NAVIGATION_TOPIC,
  THREAD_COMMAND,
} from "@octant/contracts/thread-protocol";
import type { NativePromptPrediction } from "../followUps/nativePromptPrediction";
import type { PreparedProductFeedbackTurn } from "../browser/productFeedbackTurnPort";
import { copiedMessageSender, messageSenderAfterEdit } from "@octant/domain/message-sender-policy";
import { recordedTrackerMentions } from "@octant/domain/tracker-mention-policy";
import { strictKeptForLaunch } from "../strictResolution";
import {
  attachedFilesMessage,
  partitionAttachedFiles,
  type AttachedFileByPath,
} from "../attachments/attachedFiles";
import type { TurnAcceptance } from "../hostDrain";
import { MESSAGE_SENDER_UNRECORDED, recordableSender } from "../messageSender/messageSender";
import { TurnOwnership } from "../turnOwnership";
import {
  octantInstructionsCategory,
  type OctantInstructionsBlock,
} from "../octantInstructions/octantInstructionsStore";
import type { ConversationInputReceipt } from "@octant/contracts/conversation-inputs";
import type { ConversationInputTransfer } from "../attachments/conversationInputTransfer";
import {
  CONNECTOR_HISTORY_HANDOFF_REFUSAL,
  CONNECTOR_MENTION_RETENTION_REFUSAL,
  prepareConnectorHistoryHandoff,
  retainMentionedConnectorHistory,
  type ConnectorHistoryHandoffSource,
  type ConnectorHistoryPolicy,
} from "../extensions/connectorHistoryHandoff";
import type { AccountSessionCarrier } from "../providers/accountSessionCarry";
import { conversationInputReceiptBlock } from "../attachments/conversationInputs";
import {
  SIDE_CHAT_RETURN_UNAVAILABLE,
  type SideChatReturnResolver,
} from "../folderless/sideChatReturn";
import { recordProviderChildObservation } from "@octant/provider-sdk/child-observations";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import {
  coveredAgentResultDeliveryMembers,
  validateAgentResultDelivery,
} from "../agentRun/agentResultDeliveryBatch";
import {
  SIDE_TASK_REPORT_MARK_REFUSAL,
  type SideTaskReportAdmission,
} from "../sideTasks/sideTaskReports";
import {
  HELPER_QUESTION_MARK_REFUSAL,
  hostOnlyDelivery,
  markCarries,
  markHelperQuestionsRead,
  type HelperQuestionAdmission,
} from "../agentRun/hostOnlyDelivery";
import {
  contextSourceKey,
  reusableContextSummaryIds,
  type ContextHarnessService,
  type SessionConversationMessage,
} from "../context/contextHarnessService";
import type { AutomaticCompactionSighting } from "../context/automaticCompaction";
import { observeWorkContext } from "./workContextInspection";
import type {
  AgentRunParentContextSelection,
  ImportedConversationHistory,
} from "../agentRun/agentRunParentContext";
import {
  conversationHandoffRefusalMessage,
  providerSwitchHandoffRecord,
  withHandoverSummary,
  restartHandoffRecord,
  selectionBelongsToThread,
  type ConversationHandoffRefusal,
} from "../agentRun/conversationHandoff";
import { unsupportedModelOptionValues } from "@octant/domain/folderless-thread-policy";
import type { SelectedExtensionResolver } from "../extensions/selectedExtensions";
import {
  ActorId,
  type AutomationRunReference,
  CorrelationId,
  EventId,
  MAX_FOLDER_TRANSCRIPT_TURNS,
  ProviderSessionId,
  UtcTimestamp,
  DEFAULT_FOLDER_THREAD_ACCESS,
  decodeCancelFolderTurnCommand,
  decodeContextSubjectRef,
  decodeProviderResumeCursor,
  decodeFolderThreadTranscript,
  decodeFolderThreadTranscriptWindow,
  decodeFolderTurnCancelResult,
  decodeFolderTurnFailure,
  decodeFolderTurnLookupResult,
  decodeThreadId,
  type ThreadId,
  decodeFolderTurnRequestId,
  type ThreadMessageSteered,
  decodeFolderTurnState,
  decodeStartFolderThreadTurnCommand,
  decodeRewindFolderThreadCommand,
  MAX_FOLDER_REWOUND_TURNS,
  decodeFolderThreadRewindResult,
  type FolderThreadRewindResult,
  type AccountMoveSessionHandoff,
  type AccountMoveTextHandoffCause,
  type FolderTurnHandoff,
  type ContextCompactionSettledRecord,
  type ContextInspectorSnapshot,
  type MentionableThreadId,
  type MessageSender,
  type TurnUsage,
  type FolderAttachmentId,
  type FolderAttachmentMediaType,
  type FolderAttachmentReference,
  type FolderThreadAccess,
  type ComputerUseDestinationSelection,
  type ThreadWithFolderGrant,
  type FolderThreadTranscript,
  type FolderThreadTranscriptWindow,
  type FolderThreadTranscriptWindowRequest,
  type FolderTurnCancelResult,
  type FolderTurnFailure,
  type FolderTurnLookupResult,
  type FolderTurnRequestId,
  type FolderTurnState,
  type StartFolderThreadTurnCommand,
  type AgentRun,
  type AgentRunId,
  type FolderTurnStreamFrame,
  DEFAULT_THREAD_TOOL_STEPS_PER_TURN,
  type ThreadToolStep,
  type HarnessRetryNotice,
  type Project,
  type ProjectId,
  type ProjectMemoryView,
  type ProviderAttachmentInput,
  type ProviderContextBlock,
  type ProviderResumeCursor,
  type ProviderInstance,
  type ProviderModel,
  type ThreadTaskProgressList,
  type ThreadWorkingDirectory,
  type WindowId,
  type ProviderRuntimeEvent,
  type DescribedTurnImages,
  type AdoptWorkNativeSessionResult,
  type WorkNativeSessions,
  type FolderThreadAdoptedSession,
  decodeThreadWorkingDirectory,
  ProviderNativeSessionId,
  MAX_AGENT_RUN_ADMITTED_CONTEXT_BLOCKS,
  MAX_AGENT_RUN_ADMITTED_CONTEXT_CHARACTERS,
  personalSignInRefusals,
  type ImportedSessionHistory,
  type EventActor,
  type AutoReviewer,
  type ProviderCapabilities,
  type ProviderInstanceId,
  type ProviderModelId,
} from "@octant/contracts";
import type { olderFollowUpSenders } from "../automation/automationMessageSender";
import { isBrowserUseSelection } from "@octant/plugin-host/browser-use";
import { isComputerUseSelection } from "@octant/plugin-host/computer-use";
import type {
  ProviderDriver,
  ProviderSessionHandle,
  ProviderWakeupSchedule,
  ProviderRuntimeScratch,
} from "@octant/provider-sdk/driver";
import { combineAppManagedToolSets, type AppManagedToolSet } from "../providers/appManagedToolSet";
import type { TurnImage, TurnImagesDescription } from "../harness/imageDescription";
import type { TurnToolEffects } from "../toolEffects/toolEffectLedger";
import { nativeSetupOption, sessionNativeSetup } from "../providers/providerNativeSetup";
import type { RestartCutOffNotes } from "../providers/restartCutOffTasks";
import { readImportedSessionHistory } from "../providers/nativeSessionHistory";
import type {
  NativeHarnessTurnAdmission,
  NativeHarnessTurnScope,
} from "../harness/nativeHarnessTurnObserver";
import type { TurnEndSummary } from "../metrics/turnEnd";
import type { ThreadTitleRequest } from "../automaticModels/threadTitle";
import type { LiveTurnMcpServerAttachment, LiveTurnRegistry } from "../liveTurn/liveTurnRegistry";
import type { ThreadToolCallRecorders } from "../threadToolCallRecorder";
import {
  accumulateTurnUsage,
  decideConversationSession,
  decideFolderTurnAuthority,
  currentUsageLimitStop,
  folderTurnEnded,
  usageLimitStillHolds,
  describedImageText,
  assertProviderAllowedByProjectPolicy,
  ProjectProviderPolicyRejected,
  FILE_MENTION_UNREADABLE_CONTEXT,
  THREAD_MENTION_UNREADABLE_CONTEXT,
  workProjectKeepsStatusFile,
  changedThreadToolStep,
  clampFolderThreadAccess,
  folderThreadAccessWithinProjectLimit,
  harnessAutoReviewEffective,
  hostProviderTurnRefusal,
  threadToolStepLimit,
  workCoordinatorTurnAccess,
  folderAccessOf,
  folderTurnCapabilityFacts,
  projectExtraFolderRoots,
  projectExtraFoldersInstructions,
  type ThreadToolSteps,
} from "@octant/domain";
import {
  planFolderTurnContext,
  includeWorkToolDefinitions,
  type FolderTurnContextPlan,
  FOLDER_TURN_SAFE_INPUT_TOKENS,
  type FolderTurnContextContribution,
} from "./folderTurnContext";
import type { FolderTurnWrittenFiles } from "@octant/contracts/folder-turns";
import { decodeSpendCeilingReservationId, type SpendCeilingService } from "../spendCeilingService";
import { Effect, Schema } from "effect";
import {
  ConcurrencyConflict,
  JournalWriteFailed,
  persistenceFailureMessage,
} from "../persistence/journalErrors";
import { ProjectionApplicationFailed } from "../persistence/projection";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type { FolderTurnFileObserver, FolderTurnObservation } from "./folderTurnFileObserver";
import type { WorkProjectStatusFiles } from "./workProjectStatusFiles";
import { designSystemFolders, type DesignSystemFiles } from "../designSystems/designSystemFiles";
import { designSystemTurnContext } from "../designSystems/designSystemContext";
import type {
  ReadRepositoryInstructions,
  RepositoryInstructionsRequest,
  ServerInstructionFiles,
} from "../harness/repositoryInstructionFiles";
import { isNativeHarnessDriverKind } from "@octant/domain/provider-policy";
import {
  DEFAULT_WORK_STATUS_STALE_AFTER_DAYS,
  WORK_STATUS_FILE_NAME,
  decideWorkResumeBrief,
  isWorkStatusDate,
  parseWorkStatus,
  type WorkResumeBriefReason,
} from "@octant/domain/work-project-status-policy";
import {
  FolderAttachmentInvalid,
  FolderAttachmentTooLarge,
  type FolderAttachmentStore,
} from "./folderAttachmentStore";
import type { FramedExternalContent } from "../context/externalContentFraming";
import type { RuntimeOutsideContentMarking } from "../context/runtimeOutsideContentMark";
import type { RuntimeForgeChangeObserver } from "../shield/runtimeForgeChanges";
import type { FolderTurnCutOffByRestart, FolderTurnProjection } from "./folderTurnProjection";
import type { RestartContinuationReadiness } from "../harness/threadRestartContinuation";
import {
  FolderTurnRuntime,
  folderSessionTerms,
  type FolderTurnRuntimeOutcome,
  type FolderTurnRuntimePort,
} from "./folderTurnRuntime";
import { folderExternalInputReceipt, sameWorkExternalInput } from "./workExternalInput";
import type { FolderExternalInputReceipt } from "@octant/contracts/folder-turns";
import { FolderTurnLiveStore } from "./folderTurnLiveStore";
import { FolderTurnUsageStore } from "./folderTurnUsageStore";
import { isRoutineHostScope } from "../routineHostScope";
import type { ThreadRuntimeScratch } from "../providers/providerRuntimeScratch";
import type { ComposerPromptAdmit } from "../composer/composerPromptAdmission";
import {
  backgroundSummarySpend,
  backgroundSummarySpendOption,
  type RecordBackgroundSummaryUsage,
} from "../context/backgroundSummarySpend";
import { harnessOffRefusal, type OctantHarnessSwitchStore } from "../harness/octantHarnessSwitch";

const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeProviderSessionId = Schema.decodeUnknownSync(ProviderSessionId);
const isProviderNativeSessionId = Schema.is(ProviderNativeSessionId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

/**
 * The standing rule for every turn in a folder Project that keeps a status
 * file. Says what to do with `STATUS.md`, never what the status is; the file
 * itself is in the context beside it. Its text never changes, so a session
 * holds it once and a provider's cached prompt prefix is never invalidated by
 * it.
 */
export const STATUS_UPKEEP_INSTRUCTION = `This Project keeps its current state in ${WORK_STATUS_FILE_NAME} at the top of the folder; it is in your context. When this turn changes where the work stands, update ${WORK_STATUS_FILE_NAME} before you finish: revise "Current status", add or resolve dated lines under "Follow-ups" and "Deadlines" (one per line, "- YYYY-MM-DD what"), and set the "Last updated:" line to today. Leave it unchanged for questions and conversation.`;

/** Identifies the status file's block, so a newer version replaces the one a session holds. */
const STATUS_FILE_CONTEXT_KEY = "work-status-file";

/**
 * Asks a task that opens on a quiet or dated status to take stock first.
 *
 * A one-turn instruction, not part of the standing rule: folded into it, the
 * rule's text changed whenever the status crossed a staleness or date
 * threshold, which withdrew the held rule and sent the whole standing context
 * again.
 */
function takeStockInstruction(reasons: ReadonlyArray<WorkResumeBriefReason>): string | undefined {
  if (reasons.length === 0) return undefined;
  const why = [
    reasons.includes("stale") ? "the status has not been updated for a while" : undefined,
    reasons.includes("overdue") ? "at least one deadline or follow-up date has passed" : undefined,
    reasons.includes("due-soon") ? "a deadline or follow-up is due within days" : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(", and ");
  return `Take stock first: ${why}. Before starting the request, briefly summarize where this work stands from ${WORK_STATUS_FILE_NAME} — current status, open follow-ups, and deadlines with their dates — then ask the person what has happened since and what they need to follow up on. Update ${WORK_STATUS_FILE_NAME} with their answer before continuing with the request. When the request is a greeting or unrelated to this work, answer it first and offer the update at the end instead.`;
}

/**
 * How many bytes of encoded turns one transcript window may carry before it
 * stops adding turns. A folder turn can hold a 200 000-character prompt, its
 * reply twice (as `response` and in `transcript`), a task list, and child
 * observations, so a page of the maximum 64 turns could otherwise pass the
 * 8 MiB a paired device's response is cut at and fail to decode there.
 */
export const FOLDER_TRANSCRIPT_WINDOW_BYTES = 2 * 1024 * 1024;

/** Why the host refuses a turn on a folder thread a person marked Done. */
const WORK_REWIND_WHILE_TURN_RUNS =
  "A turn is running in this thread. Wait for it to finish or stop it, then rewind.";
export const FOLDER_THREAD_MARKED_DONE_TURN_REFUSAL =
  "This task is marked Done. Reopen it before sending more.";

export class FolderTurnServiceError extends Error {
  override readonly name = "FolderTurnServiceError";
  constructor(readonly failure: FolderTurnFailure) {
    super(failure.message);
  }
}

/**
 * A folder turn's admission as the host sees it: the person's own start reads
 * a drain as an unavailable failure, while a host caller that retries (a due
 * wake-up) waits for the drain to lift instead of ending its schedule. Octant
 * Harness turned off while the turn was prepared answers the same way.
 */
export type FolderTurnAdmission =
  | FolderTurnLookupResult
  | { readonly kind: "draining"; readonly failure: FolderTurnFailure };

/**
 * A host-started folder turn (a due wake-up) as the wake-up schedule reads it.
 * A drain that began while the turn was prepared refuses it late; that reads
 * as busy, so the wake-up is offered again once the drain lifts rather than
 * ending its schedule.
 */
export async function wakeupTurnOutcome(
  start: Promise<{ readonly kind: string }>,
  turnId: string,
): Promise<
  | { readonly status: "started"; readonly turnId: string }
  | { readonly status: "busy" }
  | { readonly status: "refused"; readonly message: string }
> {
  const result = await start;
  if (result.kind === "draining") return { status: "busy" };
  return result.kind === "accepted"
    ? { status: "started", turnId }
    : { status: "refused", message: "The turn was not admitted." };
}

/** What the turn's latest usage report said about the window and model time. */
interface WorkUsageFacts {
  readonly contextTokens?: number | undefined;
  readonly contextWindow?: number | undefined;
  readonly providerExecutionDurationMs?: number | undefined;
}

/** The service owns prepared tools until the runtime takes over cleanup. */
class PreparedWorkTools {
  #tools: AppManagedToolSet | undefined;

  constructor(tools: AppManagedToolSet | undefined) {
    this.#tools = tools;
  }

  get available(): AppManagedToolSet | undefined {
    return this.#tools;
  }

  handOff(): void {
    this.#tools = undefined;
  }

  async close(): Promise<void> {
    const tools = this.#tools;
    this.#tools = undefined;
    if (tools?.close === undefined) return;
    await Effect.runPromise(
      Effect.promise(async () => tools.close?.()).pipe(
        Effect.timeout("2 seconds"),
        Effect.catchCause(() => Effect.logWarning("Prepared Work tool cleanup failed.")),
      ),
    );
  }
}

type FolderTurnLaunchDetails = Pick<
  FolderTurnState,
  "strictKept" | "resumeCursor" | "childObservations"
>;

export type FolderTurnAdmissionPhase = "admission" | "preparation";

export interface FolderTurnStartOptions {
  /** Set only by the host when a Project hook continues a person-started turn. */
  readonly projectHookRound?: number;
  /** Required framed data from an owned host workflow, never a wire-supplied instruction. */
  readonly externalData?: { readonly content: FramedExternalContent; readonly referenceId: string };
  /**
   * The most this turn may run at, for a caller whose own authority may be
   * narrower than the thread's (a goal-loop round, a routine, a delegation):
   * the turn runs at the thread's level clamped to it (`clampFolderThreadAccess`).
   */
  readonly accessCeiling?: FolderThreadAccess;
  /**
   * The level a routine's run was given: the turn runs at it, whatever the
   * thread's own level, since a routine runs at the level it was given.
   * Set only by the routine dispatcher from the run's snapshot. Host-only:
   * the wire command cannot carry it.
   */
  readonly runLevel?: FolderThreadAccess;
  /**
   * Set by the host's own usage-limit recovery when it dispatches the
   * authorized continuation: the send is not the person re-engaging, so it
   * must not wake a snooze or reopen a completion. Host-only: the wire
   * command cannot carry it.
   */
  readonly limitRecovery?: boolean;
  /**
   * Host-only revocation check; never grants authority or travels on the
   * wire. Work names the phase it asks in: `admission` up to the turn's
   * acceptance record, with nothing awaited between the last call and that
   * record, and `preparation` for an accepted turn, before its provider
   * request. A refusal in preparation fails the turn as
   * `admission-withdrawn`.
   */
  readonly admissionCurrent?: (phase?: FolderTurnAdmissionPhase) => boolean;
  /** Hold a short-lived local window's start response through the last send check. */
  readonly waitForDispatch?: true;
  /**
   * Called synchronously when the spend ceiling refuses this turn, before
   * Work answers the refusal, so a host caller that must journal the refusal
   * first can. Host-only: the wire command cannot carry it.
   */
  readonly recordSpendRefusal?: () => void;
  /**
   * Called synchronously when a selected extension is no longer installed,
   * trusted and enabled at admission, before Work answers the refusal. Only a
   * caller that claimed this turn sets it, so an ordinary turn is admitted as
   * before. Host-only: the wire command cannot carry it.
   */
  readonly recordAuthorityRefusal?: () => void;
  /**
   * Set by the routine dispatcher for the turn it starts for a run, and only
   * there: the turn may report that run's result. Host-only: the wire command
   * cannot carry it.
   */
  readonly routineRun?: AutomationRunReference;
  /**
   * Set only by the host when it opens a turn the runtime started by itself
   * in the thread's kept session: the turn takes up the session the last turn
   * left and attaches to it, sending nothing. Host-only: the wire command
   * cannot carry it.
   */
  readonly runtimeTurn?: true;
  /**
   * Set only by the person's own route when it says they typed this message
   * into a composer. Host-only: the wire command carries a claim the route
   * checks, and a caller inside the host cannot set it by accident.
   */
  readonly typedByPerson?: true;
  /**
   * Who wrote the message when it was not the person here, as the caller
   * inside the host or the route knew it. Journaled with the turn and read by
   * no decision. Host-only: the wire command cannot carry it.
   */
  readonly sender?: MessageSender;
  readonly connectorTransferSignal?: AbortSignal;
}

/**
 * folder threads in a Project on a registered server. Canonical:
 * docs/design/server-projects.md § folder Projects. The Project is in its own
 * catalog, so `readProject` never names it; its turn runs on the Octant
 * Harness with every tool on the server, or not at all.
 */
export interface ServerFolderTurns {
  /** Whether the thread runs in a server folder Project, on the binding that Project derives. */
  readonly holds: (thread: ThreadWithFolderGrant) => boolean;
  /** The turn's folder on the server and its tools there, or why it cannot run. */
  readonly bind: (
    thread: ThreadWithFolderGrant,
    turn: { readonly windowId: WindowId; readonly routineRun?: AutomationRunReference },
  ) =>
    | {
        readonly status: "bound";
        readonly folder: string;
        readonly tools: AppManagedToolSet;
        /** The folder there, for the instruction files it keeps for agents. */
        readonly instructionFiles?: ServerInstructionFiles;
        /** Copies files the turn names by path to the thread's attachments folder on the server. */
        readonly transferAttachments: (
          files: ReadonlyArray<ProviderAttachmentInput>,
        ) => Promise<
          | { readonly status: "transferred"; readonly files: ReadonlyArray<AttachedFileByPath> }
          | { readonly status: "refused"; readonly message: string }
        >;
      }
    | { readonly status: "refused"; readonly message: string };
}

export interface FolderTurnServiceDependencies {
  readonly moveHeld?: (threadId: string) => boolean;
  /**
   * The host's check of a turn's words before the turn is admitted: a
   * leading artifact command becomes the request it stands for, or is
   * refused, so no provider ever receives it.
   */
  readonly admitPrompt?: ComposerPromptAdmit;
  /**
   * The host's schedule for a thread's wake-ups, read at each session start;
   * absent, or answering undefined, offers the runtime no wake-up tool.
   */
  readonly wakeupsForThread?: (threadId: string) => ProviderWakeupSchedule | undefined;
  /** Who sent a follow-up turn journaled before a turn kept its sender. */
  readonly olderFollowUpSenders?: ReturnType<typeof olderFollowUpSenders>;
  readonly resolveSideChatReturns?: SideChatReturnResolver;
  readonly resolveSelectedExtensions?: SelectedExtensionResolver;
  /** The plugins pinned to a Project, offered on every turn there without a per-send selection. */
  readonly pinnedExtensionIds?: (projectId: string) => ReadonlyArray<string>;
  /** The plugins suppressed for a Project, omitted from inherited thread offers unless named with `@`. */
  readonly suppressedExtensionIds?: (projectId: string) => ReadonlyArray<string>;
  readonly persistence: OctantHarnessSwitchStore & {
    readonly status: () => { readonly state: string; readonly integrity: string };
    readonly readProject: (projectId: ProjectId) => Project | undefined;
    /** The Project's memory, whose active entries every turn in it carries. */
    readonly readProjectMemory?: (projectId: ProjectId) => ProjectMemoryView;
    readonly readProviderInstance: (instanceId: ProviderInstanceId) => ProviderInstance | undefined;
    readonly readProviderModel?: (
      instanceId: ProviderInstanceId,
      modelId: ProviderModelId,
    ) => ProviderModel | undefined;
    readonly journal: {
      readonly latestAggregateEvent?: (input: {
        readonly aggregateType: string;
        readonly aggregateId: string;
      }) => { readonly aggregateVersion: number } | undefined;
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
          readonly actor: { readonly kind: "local-user" | "system"; readonly actorId: string };
          readonly occurredAt: string;
          readonly payload: unknown;
        }>;
      }) => void;
    };
  };
  readonly threads: {
    readonly bootstrap: (windowId: WindowId) => Promise<{
      readonly threads: ReadonlyArray<ThreadWithFolderGrant>;
    }>;
    readonly read: (
      windowId: WindowId,
      threadId: ThreadId,
    ) => Promise<ThreadWithFolderGrant | undefined>;
    /** One thread this window may open, archived or not; it throws for any other. */
    readonly thread?: (windowId: WindowId, threadId: string) => Promise<ThreadWithFolderGrant>;
    readonly readForHostExport?: (threadId: ThreadId) => ThreadWithFolderGrant | undefined;
  };
  readonly projects: {
    readonly bootstrap: (windowId: WindowId) => Promise<{
      readonly active: ReadonlyArray<{
        readonly id: ProjectId;
        readonly type: string;
        readonly lifecycle: string;
      }>;
    }>;
  };
  readonly projection: FolderTurnProjection;
  readonly workingDirectories: {
    readonly current?: (root: string, directory: string) => () => boolean;
    readonly resolve: (
      authoritativeRoot: string,
      workingDirectory: ThreadWorkingDirectory,
    ) => Promise<string>;
  };
  readonly resolveDriver: (providerInstanceId: ProviderInstanceId) => ProviderDriver | undefined;
  /**
   * Journals that an empty thread continues a provider session begun outside
   * Octant, marking it as carrying outside content first. Absent, no Work
   * thread is started from such a session.
   */
  readonly recordAdoptedSession?: (
    thread: ThreadWithFolderGrant,
    adopted: FolderThreadAdoptedSession,
    history: ImportedSessionHistory,
    actor?: EventActor,
  ) => { readonly status: "recorded" } | { readonly status: "refused"; readonly message: string };
  /**
   * The earlier conversation the thread's adoption imported, as journaled;
   * undefined for a thread adopted before Octant imported any.
   */
  readonly readImportedSessionHistory?: (threadId: ThreadId) => ImportedSessionHistory | undefined;
  /**
   * Reads imported session messages (terminal session or adopted native
   * session, including across same-Project fork ancestors) so host-managed
   * follow-ups, forks, and switches do not lose imported conversation history.
   */
  readonly readImportedConversationHistory?: (
    threadId: ThreadId,
  ) => ImportedConversationHistory | undefined;
  /**
   * Stops the thread's session the host kept past its last turn, and every
   * background task in it. Absent, no Work session is kept.
   */
  readonly stopKeptSession?: (threadId: ThreadId) => Promise<boolean>;
  /**
   * The background tasks a restart cut off on a thread, named once in its
   * next admitted turn's instructions. Absent, no turn carries the note.
   */
  readonly restartCutOffNotes?: RestartCutOffNotes;
  readonly attachments?: FolderAttachmentStore;
  /** Gives each local turn the thread's durable folder for runtime scratch. */
  readonly runtimeScratch?: Pick<ThreadRuntimeScratch, "forLaunch">;
  /**
   * Whether a provider can carry its native session on to another of its
   * models. Absent or false keeps refusing a follow-up whose model differs
   * from the session's.
   */
  readonly supportsModelSwitch?: (providerInstanceId: ProviderInstanceId) => boolean;
  /**
   * Selects the thread's own earlier conversation for a turn that moves it to
   * a provider keeping its history in a session of its own. Absent on a host
   * that cannot hand a conversation over, which then refuses such a switch.
   */
  readonly selectConversationHandoff?: (
    thread: ThreadWithFolderGrant,
    /** Why the turn starts a new session; the receiving model is told which. */
    purpose: "provider-switch" | "rewind" | "fork",
  ) => AgentRunParentContextSelection;
  /**
   * Whether the selected provider and model honestly accept images. The host
   * refuses a turn that names attachments when this is false, rather than
   * sending the prompt with its pictures quietly removed.
   */
  readonly conversationInputTransfer?: Pick<ConversationInputTransfer, "prepare">;
  readonly connectorHistory?: ConnectorHistoryPolicy;
  /** Carries a thread's session to another account of the same provider after a move. */
  readonly accountSessionCarrier?: AccountSessionCarrier;
  readonly platform?: NodeJS.Platform;
  readonly supportsAttachments?: (input: {
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
  }) => boolean;
  /**
   * Whether the provider takes an attached file of this type as it is (a PDF
   * where its model reads documents). Any other file that is not an image is
   * named by its path in the thread's attachments folder.
   */
  readonly takesFileNatively?: (
    input: {
      readonly providerInstanceId: ProviderInstanceId;
      readonly modelId: ProviderModelId;
    },
    mediaType: string,
  ) => boolean;
  /**
   * Sees images: describes a turn's images for a model that cannot read
   * them, or refuses with the reason. Absent, such a turn is refused as before.
   */
  readonly describeImages?: (input: {
    readonly threadId: ThreadId;
    readonly projectId: ProjectId;
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
    readonly images: ReadonlyArray<TurnImage>;
    readonly signal?: AbortSignal;
  }) => Promise<TurnImagesDescription>;
  readonly turnRuntime?: FolderTurnRuntimePort;
  readonly prepareProductFeedbackForTurn?: (input: {
    readonly windowId: WindowId;
    readonly threadId: string;
    readonly operationId: string;
    readonly supportsImages: boolean;
    readonly current: () => boolean;
  }) => PreparedProductFeedbackTurn | undefined;
  /**
   * Records that the runtime's own web search, page fetch, or hosted tool put
   * outside content in front of the model. Without it such a call stops the
   * turn.
   */
  readonly outsideContentMarks?: RuntimeOutsideContentMarking;
  /** Strict for a thread now (`createStrictResolver`); absent reads as Strict. */
  readonly resolveStrict?: (threadId: string) => boolean;
  /**
   * The person's Auto reviewer for a thread (its Project's, else Work
   * Settings'). Octant Shield chosen means the provider's own reviewer stays
   * off, so its prompts reach Octant.
   */
  readonly chosenAutoReviewer?: (thread: ThreadWithFolderGrant) => AutoReviewer | undefined;
  /**
   * Resolves the cached provider capabilities for a thread's provider, so the
   * service can check `harnessAutoReview` without re-probing on every turn.
   * Absent means capabilities are unknown, so delegation is never enabled.
   */
  readonly resolveProviderCapabilities?: (
    thread: ThreadWithFolderGrant,
  ) => Pick<ProviderCapabilities, "harnessAutoReview"> | undefined;
  /**
   * Reads whether a thread has ingested untrusted external content. Used to
   * withdraw the provider's own reviewer under Strict when taint is present.
   * Absent fails closed so delegation is not enabled under Strict.
   */
  readonly readThreadExternalContentTaint?: (threadId: ThreadId) => {
    readonly externalContentIngested: boolean;
  };
  /** Journals the pushes and pull-request changes a runtime's own shell starts. */
  readonly forgeChanges?: RuntimeForgeChangeObserver;
  readonly onRequestSettled?: (
    input: { readonly providerSessionId: ProviderSessionId; readonly providerCallbackId: string },
    release: (settled?: { readonly person: boolean; readonly settledAt?: UtcTimestamp }) => void,
  ) => () => void;
  /**
   * The app-managed tools a folder turn may offer its provider. Absent on a host
   * that composes none, which sends the turn with no tools rather than
   * pretending a provider can reach the folder.
   */
  readonly resolveAppManagedTools?: (input: {
    readonly thread: ThreadWithFolderGrant;
    readonly projectRoot: string;
    /** The Project's extra folders, which file tools treat as the root. */
    readonly extraFolders?: ReadonlyArray<string>;
    readonly windowId: WindowId;
    /** The turn the tools serve. */
    readonly turnId: StartFolderThreadTurnCommand["turnId"];
    /** The routine run this turn was started for, from the dispatcher only. */
    readonly routineRun?: AutomationRunReference;
    /** The disposable desktop lease bound to Computer for this turn, if any. */
    readonly computerUseDestination?: ComputerUseDestinationSelection;
  }) => AppManagedToolSet | undefined;
  /** The folder thread's sole running desktop when the host has no screen of its own. */
  readonly threadDesktopDestination?: (
    thread: ThreadWithFolderGrant,
  ) => ComputerUseDestinationSelection | undefined;
  /** Whether this turn can bind Computer to the selected disposable desktop lease. */
  readonly admitsComputerUseDestination?: (input: {
    readonly windowId: WindowId;
    readonly thread: ThreadWithFolderGrant;
    readonly turnAccess: FolderThreadAccess;
    readonly destination: ComputerUseDestinationSelection;
    readonly routineRun?: AutomationRunReference;
  }) => boolean;
  /** Folder threads in a Project on a registered server, whose turns act there. */
  readonly serverProjects?: ServerFolderTurns;
  /** The harness around a turn: stable instructions in front, the reply observed after. */
  /**
   * A person asked the thread for a turn. Fires once the thread and its
   * Project are known to be reachable from this window and before the turn
   * starts, so a completed or snoozed thread comes back the moment it is
   * spoken to. A throw refuses the turn: a thread left completed or snoozed
   * while its turn ran would be a half-applied state.
   */
  readonly onTurnRequested?: (threadId: ThreadId) => void;
  /**
   * A side task's report or a remote helper's result was admitted and its
   * turn is about to be journaled. Not the person asking for a turn, so it
   * ends a settle but no snooze.
   */
  readonly onReportAdmitted?: (threadId: ThreadId) => void;
  /**
   * A person stopped the thread's running turn. Fires once the turn is
   * recorded as cancelled, never for a turn that had already ended. A throw is
   * ignored: the stop has happened and must not report as failed.
   */
  readonly onTurnCancelled?: (threadId: ThreadId) => void;
  /**
   * The thread's turn just stopped on its account's usage limit, as the
   * provider itself reported it. Fires after the stop is journaled. A
   * rejection is ignored: the stop has happened and stays recorded.
   */
  readonly onUsageLimitStop?: (threadId: ThreadId) => Promise<void>;
  /**
   * The person approved the plan the thread's turn handed over, and the thread
   * left Plan. Fires once that turn has ended, so the host can start the turn
   * that carries the plan out, at the level the thread returned to: approving
   * a plan starts the work in the provider's own app, and here the person had
   * to send another message first. A rejection is ignored: the level change
   * has happened and the person's next message carries the plan out. Never
   * fires for a Strict thread, or one whose Strict cannot be resolved.
   */
  readonly onPlanApproved?: (threadId: ThreadId) => Promise<void>;
  readonly spendCeiling?: {
    readonly admit: SpendCeilingService["admit"];
    readonly settle: SpendCeilingService["settle"];
    readonly recordBackgroundSummaryUsage?: RecordBackgroundSummaryUsage;
  };
  /**
   * The person-memory block for this thread's turn, or undefined when the
   * turn gets none (memory off, the thread or its Project kept out, or a
   * principal other than a window on this host).
   */
  readonly personMemoryBlock?: (input: {
    readonly thread: ThreadWithFolderGrant;
    readonly windowId: WindowId;
    /** The turn starts a provider session that does not resume an earlier one. */
    readonly startsFreshSession: boolean;
  }) => string | undefined;
  /** Records that the person typed a turn's message, once the turn is accepted. */
  readonly markTurnTyped?: (input: {
    readonly threadId: string;
    readonly projectId: string;
    readonly turnId: string;
  }) => void;
  /**
   * The instructions the person wrote for Octant, as standing blocks in their
   * order. Every turn gets them, whoever started it: they grant nothing.
   */
  readonly octantInstructionBlocks?: (input: {
    readonly thread: ThreadWithFolderGrant;
  }) => ReadonlyArray<OctantInstructionsBlock>;
  /**
   * Host-written roster and worker state notices for a designated Work
   * coordinator's turn; absent for ordinary folder threads.
   */
  readonly coordinatorContext?: (threadId: string) => string | undefined;
  /** Whether the thread is currently its folder Project's designated coordinator. */
  readonly isCoordinatorThread?: (threadId: string) => boolean;
  readonly nativeHarness?: {
    readonly contextFor: (scope: NativeHarnessTurnScope) => ReadonlyArray<ProviderContextBlock>;
    /** The turn's record of tool calls about to take effect (toolEffects/toolEffectLedger.ts). */
    readonly toolEffects?: (turn: {
      readonly threadId: string;
      readonly turnId: string;
    }) => TurnToolEffects;
    /** Octant Shield's record of the remote commands a runtime runs with its own shell tool. */
    readonly observeRemoteCommand?: (
      threadId: string,
      projectId: string | undefined,
      event: ProviderRuntimeEvent,
    ) => void;
    /** Absent means every turn is admitted. */
    readonly admitTurn?: (scope: NativeHarnessTurnScope) => NativeHarnessTurnAdmission;
    /**
     * Rechecks the host drain right before a prepared turn is accepted and
     * counts the turn as running; the refusal, or nothing when admitted.
     */
    readonly acceptTurn?: (scope: NativeHarnessTurnScope) => TurnAcceptance;
    readonly turnStarted: (scope: NativeHarnessTurnScope) => void;
    readonly predictionFor?: (
      scope: NativeHarnessTurnScope,
      signal: AbortSignal,
    ) => NativePromptPrediction | undefined;
    /** Every turn's end, whatever its outcome, with what the turn cost and how it ran. */
    readonly turnEnded?: (scope: NativeHarnessTurnScope, turn?: TurnEndSummary) => void;
    readonly titleFirstTurn?: ThreadTitleRequest;
    readonly turnCompleted: (
      input: NativeHarnessTurnScope & {
        readonly text: string;
        readonly nativeNextMessages?: readonly string[] | undefined;
        readonly toolCalls: number;
        readonly turn?: TurnEndSummary;
      },
    ) => Promise<void>;
    readonly noteRetry?: (scope: NativeHarnessTurnScope, notice: HarnessRetryNotice) => void;
    readonly clearRetry?: (scope: NativeHarnessTurnScope) => void;
  };
  /**
   * Watches the bound folder for the length of a turn. Absent on a host that
   * cannot watch, which records no written files rather than guessing at them.
   */
  readonly turnFileObserver?: FolderTurnFileObserver;
  readonly onProjectHookTurnSettled?: (input: {
    readonly windowId: WindowId;
    readonly thread: ThreadWithFolderGrant;
    readonly requestId: FolderTurnRequestId;
    readonly root: string;
    readonly current: () => boolean;
    readonly round: number;
  }) => Promise<void>;
  /**
   * The Project's `AGENTS.md` and `STATUS.md`. Absent
   * on a host that keeps no brief files, which sends the turn with only its
   * own transcript as before.
   */
  readonly projectStatusFiles?: WorkProjectStatusFiles;
  /**
   * The Project's design systems (`DESIGN.md`). Absent on a host that reads
   * none, which sends the turn without design-system context.
   */
  readonly designSystemFiles?: Pick<DesignSystemFiles, "primary">;
  /**
   * The repository's own instruction files for a turn Octant Harness runs.
   * Asked only for such a turn: every other runtime reads them itself.
   */
  readonly repositoryInstructions?: ReadRepositoryInstructions;
  /** Days before a status counts as stale and a new task opens by taking stock. */
  readonly statusStaleAfterDays?: number;
  /**
   * Resolves the `#thread` mentions a folder turn names. Absent on a host that
   * cannot re-derive Open authority, which reports every mention unread rather
   * than inventing transcript.
   */
  readonly resolveThreadMentionContext?: (input: {
    readonly threadMentionIds: ReadonlyArray<MentionableThreadId>;
    /** The thread whose turn names the mentions; a marked mention marks it. */
    readonly readerThreadId: string;
    readonly windowId: WindowId;
    readonly observeConnectorSource?: (source: ConnectorHistoryHandoffSource) => void;
  }) => Promise<ReadonlyArray<ProviderContextBlock>>;
  /**
   * Resolves the `@file` mentions a folder turn names against the bound Project
   * root. Out-of-root paths are refused before any read.
   */
  readonly resolveFileMentionContext?: (input: {
    readonly fileMentionPaths: ReadonlyArray<string>;
    readonly windowId: WindowId;
    readonly threadId: ThreadId;
  }) => Promise<ReadonlyArray<ProviderContextBlock>>;
  readonly takeIssueContextFramed?: (threadId: string) => FramedExternalContent | undefined;
  readonly peekIssueContextFramed?: (threadId: string) => FramedExternalContent | undefined;
  readonly consumeIssueContextFramed?: (threadId: string) => void;
  /**
   * The agent messages waiting for a folder thread, rechecked, marked on the
   * thread, and framed as data for the turn about to start. Absent, Work
   * turns carry no messages.
   */
  readonly carryAgentMessages?: (
    threadId: string,
  ) => Promise<ReadonlyArray<{ readonly messageId: string; readonly text: string }>>;
  /** Journals delivery of carried messages once a provider has the turn's context. */
  readonly confirmAgentMessagesDelivered?: (messageIds: ReadonlyArray<string>) => Promise<void>;
  readonly uuid: () => string;
  readonly clock: () => string;
  readonly expectedHostId?: string;
  /**
   * Token budget the folder turn planner uses. Tests inject a tight budget to
   * prove oversized file mentions refuse; production uses the conservative
   * default until this thread's model reports a window.
   */
  readonly contextHarness?: ContextHarnessService;
  readonly safeInputBudgetTokens?: number;
  readonly liveUpdates?: FolderTurnLiveStore;
  /**
   * Process-local per-request token figures, recorded on every usage event a
   * provider reports. The durable turn contract carries no tokens; a caller
   * waiting on the turn (the goal loop) reads its figures from here.
   */
  readonly usageStore?: FolderTurnUsageStore;
  /** Where a running turn's start time and latest step are kept for the navigation read. */
  readonly liveTurns?: LiveTurnRegistry;
  /** Keeps each turn's tool-call input and output in purgeable storage; absent keeps none. */
  readonly toolCallRecorders?: ThreadToolCallRecorders;
  /**
   * The person's tool-step limits, read when a turn starts: how many calls a
   * turn keeps below Full access, and at Full access (`0` is off). Absent
   * reads as the defaults.
   */
  readonly toolStepSettings?: () => {
    readonly toolStepsPerTurn: number;
    readonly fullAccessToolStepsPerTurn: number;
  };
  /**
   * Read access to journaled subagent runs. A turn that claims to carry a
   * finished run's result is verified here — parent thread, terminal
   * status, and a delivery not already settled — so a caller cannot mark a
   * turn as a delivery the journal does not record. Absent means delivery
   * claims are refused.
   */
  readonly agentRuns?: {
    readonly getById: (runId: AgentRunId) => AgentRun | undefined;
  };
  /**
   * Read access to journaled side-task reports. A turn that claims to carry
   * owed reports is verified here — they must belong to this thread and not
   * already be settled — so a caller cannot mark a turn as a delivery the
   * journal does not record. Absent means report claims are refused.
   */
  readonly sideTaskReports?: SideTaskReportAdmission;
  /**
   * Helpers' waiting questions. A turn that wakes the thread for them is
   * admitted only for the host and only while each still waits; absent means
   * such claims are refused.
   */
  readonly helperQuestions?: HelperQuestionAdmission;
  /**
   * Where the service records the access each running turn holds. The host
   * passes one it built before the native harness, which reads it; absent,
   * the service keeps its own.
   */
  readonly runningAccess?: RunningFolderTurnAccess;
}

/** The access each running folder turn holds, by thread, as the turn service records it. */
export type RunningFolderTurnAccess = Map<
  string,
  {
    readonly requestId: string;
    readonly access: FolderThreadAccess;
    /** The sandbox choice the turn started with; a later change waits for the next turn. */
    readonly fullAccessSandbox?: boolean;
  }
>;

interface FolderTurnOwner {
  readonly controller: AbortController;
  readonly dispatchedOrSettled: Promise<void> | undefined;
}

export class FolderTurnService {
  readonly #moveHeld: FolderTurnServiceDependencies["moveHeld"];
  readonly #admitPrompt: FolderTurnServiceDependencies["admitPrompt"];
  readonly #turns = new TurnOwnership<ThreadId, FolderTurnRequestId, FolderTurnOwner>();
  /**
   * Threads taking up a provider session begun outside Octant. A turn
   * admitted meanwhile would start a session of its own and the adopted one
   * journaled after it would be dropped, so admission refuses while a thread
   * is here.
   */
  readonly #adoptingThreads = new Set<string>();
  readonly #recordAdoptedSession: FolderTurnServiceDependencies["recordAdoptedSession"];
  readonly #readImportedSessionHistory: FolderTurnServiceDependencies["readImportedSessionHistory"];
  readonly #readImportedConversationHistory: FolderTurnServiceDependencies["readImportedConversationHistory"];
  readonly #stopKeptSession: FolderTurnServiceDependencies["stopKeptSession"];
  readonly #restartCutOffNotes: FolderTurnServiceDependencies["restartCutOffNotes"];
  /**
   * The access each running turn holds, by thread. The native harness checks
   * edits against this rather than the thread's own access, so a goal-loop
   * round held ask-first stays ask-first for every provider.
   */
  readonly #runningAccess: RunningFolderTurnAccess;
  readonly #resolveSelectedExtensions: SelectedExtensionResolver | undefined;
  readonly #pinnedExtensionIds: FolderTurnServiceDependencies["pinnedExtensionIds"];
  readonly #suppressedExtensionIds: FolderTurnServiceDependencies["suppressedExtensionIds"];
  readonly #persistence: FolderTurnServiceDependencies["persistence"];
  readonly #threads: FolderTurnServiceDependencies["threads"];
  readonly #projects: FolderTurnServiceDependencies["projects"];
  readonly #projection: FolderTurnProjection;
  readonly #workingDirectories: FolderTurnServiceDependencies["workingDirectories"];
  readonly #resolveDriver: FolderTurnServiceDependencies["resolveDriver"];
  readonly #attachments: FolderAttachmentStore | undefined;
  readonly #runtimeScratch: Pick<ThreadRuntimeScratch, "forLaunch"> | undefined;
  readonly #conversationInputTransfer: FolderTurnServiceDependencies["conversationInputTransfer"];
  readonly #connectorHistory: ConnectorHistoryPolicy | undefined;
  readonly #accountSessionCarrier: FolderTurnServiceDependencies["accountSessionCarrier"];
  readonly #supportsAttachments: FolderTurnServiceDependencies["supportsAttachments"];
  readonly #takesFileNatively: FolderTurnServiceDependencies["takesFileNatively"];
  readonly #describeImages: FolderTurnServiceDependencies["describeImages"];
  readonly #supportsModelSwitch: FolderTurnServiceDependencies["supportsModelSwitch"];
  readonly #selectConversationHandoffContext: FolderTurnServiceDependencies["selectConversationHandoff"];
  readonly #turnRuntime: FolderTurnRuntimePort;
  readonly #prepareProductFeedbackForTurn: FolderTurnServiceDependencies["prepareProductFeedbackForTurn"];
  readonly #outsideContentMarks: RuntimeOutsideContentMarking | undefined;
  readonly #resolveStrict: ((threadId: string) => boolean) | undefined;
  readonly #chosenAutoReviewer: FolderTurnServiceDependencies["chosenAutoReviewer"];
  readonly #resolveProviderCapabilities: FolderTurnServiceDependencies["resolveProviderCapabilities"];
  readonly #readThreadExternalContentTaint: FolderTurnServiceDependencies["readThreadExternalContentTaint"];
  readonly #forgeChanges: RuntimeForgeChangeObserver | undefined;
  readonly #onRequestSettled: FolderTurnServiceDependencies["onRequestSettled"];
  readonly #resolveAppManagedTools: FolderTurnServiceDependencies["resolveAppManagedTools"];
  readonly #threadDesktopDestination: FolderTurnServiceDependencies["threadDesktopDestination"];
  readonly #admitsComputerUseDestination: FolderTurnServiceDependencies["admitsComputerUseDestination"];
  readonly #serverProjects: ServerFolderTurns | undefined;
  readonly #nativeHarness: FolderTurnServiceDependencies["nativeHarness"];
  readonly #personMemoryBlock: FolderTurnServiceDependencies["personMemoryBlock"];
  readonly #markTurnTyped: FolderTurnServiceDependencies["markTurnTyped"];
  readonly #octantInstructionBlocks: FolderTurnServiceDependencies["octantInstructionBlocks"];
  readonly #coordinatorContext: FolderTurnServiceDependencies["coordinatorContext"];
  readonly #isCoordinatorThread: FolderTurnServiceDependencies["isCoordinatorThread"];
  readonly #spendCeiling: FolderTurnServiceDependencies["spendCeiling"];
  readonly #spendReservations = new Map<
    string,
    ReturnType<typeof decodeSpendCeilingReservationId>
  >();
  readonly #onTurnRequested: FolderTurnServiceDependencies["onTurnRequested"];
  readonly #onReportAdmitted: FolderTurnServiceDependencies["onReportAdmitted"];
  readonly #onUsageLimitStop: FolderTurnServiceDependencies["onUsageLimitStop"];
  readonly #onPlanApproved: FolderTurnServiceDependencies["onPlanApproved"];
  /** Turns, by request, that ended because the person approved leaving Plan. */
  readonly #planApprovedTurns = new Set<string>();
  readonly #onTurnCancelled: FolderTurnServiceDependencies["onTurnCancelled"];
  readonly #turnFileObserver: FolderTurnFileObserver | undefined;
  readonly #onProjectHookTurnSettled: FolderTurnServiceDependencies["onProjectHookTurnSettled"];
  readonly #projectStatusFiles: WorkProjectStatusFiles | undefined;
  readonly #designSystemFiles: Pick<DesignSystemFiles, "primary"> | undefined;
  readonly #repositoryInstructions: ReadRepositoryInstructions | undefined;
  readonly #statusStaleAfterDays: number;
  readonly #resolveSideChatReturns: SideChatReturnResolver | undefined;
  readonly #resolveThreadMentionContext: FolderTurnServiceDependencies["resolveThreadMentionContext"];
  readonly #resolveFileMentionContext: FolderTurnServiceDependencies["resolveFileMentionContext"];
  readonly #takeIssueContextFramed: FolderTurnServiceDependencies["takeIssueContextFramed"];
  readonly #peekIssueContextFramed: FolderTurnServiceDependencies["peekIssueContextFramed"];
  readonly #consumeIssueContextFramed: FolderTurnServiceDependencies["consumeIssueContextFramed"];
  readonly #carryAgentMessages: FolderTurnServiceDependencies["carryAgentMessages"];
  readonly #confirmAgentMessagesDelivered: FolderTurnServiceDependencies["confirmAgentMessagesDelivered"];
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #expectedHostId: string;
  readonly #contextHarness: ContextHarnessService | undefined;
  readonly #safeInputBudgetTokens: number;
  readonly #liveUpdates: FolderTurnLiveStore;
  #heldForShutdown = false;
  readonly #usageStore: FolderTurnUsageStore | undefined;
  readonly #liveTurns: LiveTurnRegistry | undefined;
  readonly #toolCallRecorders: ThreadToolCallRecorders | undefined;
  readonly #toolStepSettings: NonNullable<FolderTurnServiceDependencies["toolStepSettings"]>;
  readonly #agentRuns: FolderTurnServiceDependencies["agentRuns"];
  readonly #sideTaskReports: FolderTurnServiceDependencies["sideTaskReports"];
  readonly #helperQuestions: FolderTurnServiceDependencies["helperQuestions"];
  readonly #liveResponses = new Map<string, string>();
  readonly #liveTasks = new Map<string, ThreadTaskProgressList>();
  readonly #liveToolSteps = new Map<string, ThreadToolSteps>();
  readonly #liveReasoningMs = new Map<string, number>();

  readonly #wakeupsForThread: FolderTurnServiceDependencies["wakeupsForThread"];
  readonly #olderFollowUpSenders: FolderTurnServiceDependencies["olderFollowUpSenders"];
  readonly #platform: NodeJS.Platform | undefined;

  constructor(dependencies: FolderTurnServiceDependencies) {
    this.#moveHeld = dependencies.moveHeld;
    this.#admitPrompt = dependencies.admitPrompt;
    this.#platform = dependencies.platform;
    this.#wakeupsForThread = dependencies.wakeupsForThread;
    this.#olderFollowUpSenders = dependencies.olderFollowUpSenders;
    this.#runningAccess = dependencies.runningAccess ?? new Map();
    this.#contextHarness = dependencies.contextHarness;
    this.#resolveSelectedExtensions = dependencies.resolveSelectedExtensions;
    this.#pinnedExtensionIds = dependencies.pinnedExtensionIds;
    this.#suppressedExtensionIds = dependencies.suppressedExtensionIds;
    this.#persistence = dependencies.persistence;
    this.#threads = dependencies.threads;
    this.#projects = dependencies.projects;
    this.#projection = dependencies.projection;
    this.#workingDirectories = dependencies.workingDirectories;
    this.#resolveDriver = dependencies.resolveDriver;
    this.#attachments = dependencies.attachments;
    this.#runtimeScratch = dependencies.runtimeScratch;
    this.#conversationInputTransfer = dependencies.conversationInputTransfer;
    this.#connectorHistory = dependencies.connectorHistory;
    this.#accountSessionCarrier = dependencies.accountSessionCarrier;
    this.#supportsAttachments = dependencies.supportsAttachments;
    this.#takesFileNatively = dependencies.takesFileNatively;
    this.#describeImages = dependencies.describeImages;
    this.#supportsModelSwitch = dependencies.supportsModelSwitch;
    this.#selectConversationHandoffContext = dependencies.selectConversationHandoff;
    this.#turnRuntime = dependencies.turnRuntime ?? new FolderTurnRuntime();
    this.#prepareProductFeedbackForTurn = dependencies.prepareProductFeedbackForTurn;
    this.#outsideContentMarks = dependencies.outsideContentMarks;
    this.#resolveStrict = dependencies.resolveStrict;
    this.#chosenAutoReviewer = dependencies.chosenAutoReviewer;
    this.#resolveProviderCapabilities = dependencies.resolveProviderCapabilities;
    this.#readThreadExternalContentTaint = dependencies.readThreadExternalContentTaint;
    this.#forgeChanges = dependencies.forgeChanges;
    this.#recordAdoptedSession = dependencies.recordAdoptedSession;
    this.#readImportedSessionHistory = dependencies.readImportedSessionHistory;
    this.#readImportedConversationHistory = dependencies.readImportedConversationHistory;
    this.#stopKeptSession = dependencies.stopKeptSession;
    this.#restartCutOffNotes = dependencies.restartCutOffNotes;
    this.#onRequestSettled = dependencies.onRequestSettled;
    this.#resolveAppManagedTools = dependencies.resolveAppManagedTools;
    this.#threadDesktopDestination = dependencies.threadDesktopDestination;
    this.#admitsComputerUseDestination = dependencies.admitsComputerUseDestination;
    this.#serverProjects = dependencies.serverProjects;
    this.#nativeHarness = dependencies.nativeHarness;
    this.#personMemoryBlock = dependencies.personMemoryBlock;
    this.#markTurnTyped = dependencies.markTurnTyped;
    this.#octantInstructionBlocks = dependencies.octantInstructionBlocks;
    this.#coordinatorContext = dependencies.coordinatorContext;
    this.#isCoordinatorThread = dependencies.isCoordinatorThread;
    this.#spendCeiling = dependencies.spendCeiling;
    this.#onTurnRequested = dependencies.onTurnRequested;
    this.#onReportAdmitted = dependencies.onReportAdmitted;
    this.#onUsageLimitStop = dependencies.onUsageLimitStop;
    this.#onPlanApproved = dependencies.onPlanApproved;
    this.#onTurnCancelled = dependencies.onTurnCancelled;
    this.#turnFileObserver = dependencies.turnFileObserver;
    this.#onProjectHookTurnSettled = dependencies.onProjectHookTurnSettled;
    this.#projectStatusFiles = dependencies.projectStatusFiles;
    this.#designSystemFiles = dependencies.designSystemFiles;
    this.#repositoryInstructions = dependencies.repositoryInstructions;
    this.#statusStaleAfterDays =
      dependencies.statusStaleAfterDays ?? DEFAULT_WORK_STATUS_STALE_AFTER_DAYS;
    this.#resolveThreadMentionContext = dependencies.resolveThreadMentionContext;
    this.#resolveSideChatReturns = dependencies.resolveSideChatReturns;
    this.#resolveFileMentionContext = dependencies.resolveFileMentionContext;
    if (dependencies.takeIssueContextFramed !== undefined) {
      this.#takeIssueContextFramed = dependencies.takeIssueContextFramed;
    }
    if (dependencies.peekIssueContextFramed !== undefined) {
      this.#peekIssueContextFramed = dependencies.peekIssueContextFramed;
    }
    if (dependencies.consumeIssueContextFramed !== undefined) {
      this.#consumeIssueContextFramed = dependencies.consumeIssueContextFramed;
    }
    this.#carryAgentMessages = dependencies.carryAgentMessages;
    this.#confirmAgentMessagesDelivered = dependencies.confirmAgentMessagesDelivered;
    this.#uuid = dependencies.uuid;
    this.#clock = dependencies.clock;
    this.#expectedHostId = dependencies.expectedHostId ?? "local";
    this.#safeInputBudgetTokens =
      dependencies.safeInputBudgetTokens ?? FOLDER_TURN_SAFE_INPUT_TOKENS;
    this.#liveUpdates = dependencies.liveUpdates ?? new FolderTurnLiveStore();
    this.#usageStore = dependencies.usageStore;
    this.#liveTurns = dependencies.liveTurns;
    this.#toolCallRecorders = dependencies.toolCallRecorders;
    this.#toolStepSettings =
      dependencies.toolStepSettings ??
      (() => ({
        toolStepsPerTurn: DEFAULT_THREAD_TOOL_STEPS_PER_TURN,
        fullAccessToolStepsPerTurn: 0,
      }));
    this.#agentRuns = dependencies.agentRuns;
    this.#sideTaskReports = dependencies.sideTaskReports;
    this.#helperQuestions = dependencies.helperQuestions;
  }

  /**
   * The earlier conversation a turn hands to the new provider session it
   * starts, with the record the turn's acceptance journals. A conversation
   * that cannot be handed over refuses the turn with the reason: the new
   * provider is never started as if it had seen a conversation it was not
   * given.
   */
  #selectConversationHandoff(
    thread: ThreadWithFolderGrant,
    previous: FolderTurnState,
    reason: "provider-switch" | "branch" | "rewind",
    /** Why a move to another account of the same provider did not carry its session. */
    accountMoveTextCause?: AccountMoveTextHandoffCause,
  ): {
    readonly blocks: ReadonlyArray<ProviderContextBlock>;
    readonly record: Exclude<FolderTurnHandoff, AccountMoveSessionHandoff>;
    readonly selection: Extract<AgentRunParentContextSelection, { readonly status: "available" }>;
  } {
    const refuse = (refusal: ConversationHandoffRefusal): never => {
      throw this.#failure(
        "unavailable",
        conversationHandoffRefusalMessage(refusal, reason === "branch" ? "branch" : "switch"),
      );
    };
    const select = this.#selectConversationHandoffContext;
    if (select === undefined) return refuse("unsupported");
    let selection: AgentRunParentContextSelection;
    try {
      selection = select(thread, reason === "branch" ? "fork" : reason);
    } catch {
      return refuse("source-unavailable");
    }
    if (selection.status === "unavailable") return refuse(selection.reason);
    const owned = selectionBelongsToThread(selection, {
      mode: THREAD_ROUTE.folder,
      id: String(thread.id),
      projectId: String(thread.projectId),
    });
    if (owned !== "ok") return refuse(owned);
    if (reason !== "provider-switch") {
      if (
        reason === "branch" &&
        String(previous.authority.providerInstanceId) !== String(thread.providerInstanceId)
      ) {
        const target = this.#persistence.readProviderInstance(thread.providerInstanceId);
        const handoffRefusal = personalSignInRefusals(target)?.refusesManualCrossModelHandoff;
        if (handoffRefusal !== undefined) throw this.#failure("unauthorized", handoffRefusal);
      }
      return {
        blocks: selection.blocks,
        selection,
        record: restartHandoffRecord(selection, reason === "branch" ? "fork" : "rewind"),
      };
    }
    const switched = withHandoverSummary(
      selection,
      this.#handoverSummary("thread.folder", thread.id),
    );
    const sourceProvider =
      previous.handoff?.reason === "provider-switch" && previous.status !== "completed"
        ? {
            providerInstanceId: previous.handoff.previousProviderInstanceId,
            modelId: previous.handoff.previousModelId,
          }
        : {
            providerInstanceId: previous.authority.providerInstanceId,
            modelId: previous.authority.modelId,
          };
    if (String(sourceProvider.providerInstanceId) !== String(thread.providerInstanceId)) {
      const target = this.#persistence.readProviderInstance(thread.providerInstanceId);
      const handoffRefusal = personalSignInRefusals(target)?.refusesManualCrossModelHandoff;
      if (handoffRefusal !== undefined) throw this.#failure("unauthorized", handoffRefusal);
    }
    const record = providerSwitchHandoffRecord(
      switched,
      // A handoff that never completed is made again from the provider the
      // conversation came from, not the one that may not have received it.
      sourceProvider,
    );
    return {
      blocks: switched.blocks,
      selection: switched,
      record: accountMoveTextCause === undefined ? record : { ...record, accountMoveTextCause },
    };
  }

  /**
   * The previous turn's session, carried to the account the person moved the
   * thread to, when the provider's own session can come along (maintainer
   * decision, 2026-11-17). Only a move between accounts of the same provider
   * on this computer is tried, on the folder and binding the session ran in.
   * A move that cannot carry it says why, and the turn hands over as text.
   */
  async #carryMovedAccountSession(
    command: StartFolderThreadTurnCommand,
    previous: FolderTurnState | undefined,
    projectRoot: string,
    eligible: boolean,
  ): Promise<{
    readonly session?: FolderTurnState;
    readonly record?: AccountMoveSessionHandoff;
    readonly textCause?: AccountMoveTextHandoffCause;
  }> {
    if (
      !eligible ||
      previous?.resumeCursor === undefined ||
      previous.providerSessionId === undefined ||
      previous.carriedFrom !== undefined ||
      previous.authority.bindingRevisionId !== command.authority.bindingRevisionId ||
      previous.authority.workingDirectory !== command.authority.workingDirectory ||
      // A turn whose own text handoff may never have reached its session holds
      // less than the conversation, so that handoff is made again.
      (previous.handoff !== undefined &&
        previous.status !== "completed" &&
        previous.handoff.reason !== "account-move") ||
      this.#projection.rewoundSinceLatest(command.threadId) ||
      this.#accountSessionCarrier === undefined ||
      !this.#accountSessionCarrier.sameProvider(
        previous.authority.providerInstanceId,
        command.authority.providerInstanceId,
      )
    )
      return {};
    const carried = await this.#accountSessionCarrier
      .carry({
        fromInstanceId: previous.authority.providerInstanceId,
        toInstanceId: command.authority.providerInstanceId,
        resumeCursor: previous.resumeCursor,
        sessionId: previous.providerSessionId,
        projectRoot,
        mode: THREAD_ROUTE.folder,
        modelId: command.authority.modelId,
      })
      .catch(() => ({ status: "text", cause: "session-not-copied" }) as const);
    if (carried.status === "text") return { textCause: carried.cause };
    return {
      session: {
        ...previous,
        authority: {
          ...previous.authority,
          providerInstanceId: command.authority.providerInstanceId,
        },
        resumeCursor: carried.resumeCursor,
      },
      record: {
        reason: "account-move",
        previousProviderInstanceId: previous.authority.providerInstanceId,
        previousModelId: previous.authority.modelId,
        nativeSessionTransferred: true,
      },
    };
  }

  /** The limit rule's summary for the thread, if one is waiting for a move. */
  #handoverSummary(
    aggregateType: "thread.folder",
    threadId: ThreadId,
  ): { readonly content: string; readonly completedAt: string } | undefined {
    try {
      return this.#contextHarness?.handoverSummary(
        decodeContextSubjectRef({ aggregateType, aggregateId: String(threadId) }),
        () => this.sessionCompactionConversation(threadId),
      );
    } catch {
      // A ledger that cannot be read hands over the raw selection, as before.
      return undefined;
    }
  }

  #agentResultDelivery(command: StartFolderThreadTurnCommand): FolderTurnLookupResult | undefined {
    if (command.delivery?.kind !== "agent-result") return undefined;
    const requested = command.delivery;
    const validation = validateAgentResultDelivery({
      delivery: requested,
      threadId: String(command.threadId),
      mode: THREAD_ROUTE.folder,
      getById: (id) => this.#agentRuns?.getById(id),
    });
    if (validation.kind === "invalid") throw this.#failure("invalid", validation.detail);
    const existing = this.#projection.lookup(command.requestId);
    if (existing !== undefined) return this.#lookupMatching(command, existing);
    const turns = this.#projection.listForThread(command.threadId);
    const covered = new Set(
      coveredAgentResultDeliveryMembers(
        requested,
        turns.flatMap((turn) => (turn.delivery?.kind === "agent-result" ? [turn.delivery] : [])),
      ).map((member) => String(member.runId)),
    );
    if (
      validation.runs.some(
        (run) => run.resultDelivery !== undefined && !covered.has(String(run.id)),
      )
    )
      throw this.#failure("invalid", "A named subagent run's result delivery already settled.");
    const delivered = turns.find(
      (turn) =>
        turn.delivery?.kind === "agent-result" &&
        coveredAgentResultDeliveryMembers(requested, [turn.delivery]).length > 0,
    );
    if (delivered !== undefined)
      return decodeFolderTurnLookupResult({ kind: "accepted", turn: delivered });
    return undefined;
  }

  /**
   * A turn that claims to carry owed side-task reports is admitted only when
   * the report journal records each named report as still owed to this
   * thread. The journal — not the caller — is what says a report exists and
   * is unsettled, so a forged mark cannot mint a delivery the child never
   * owed. A turn already carrying the mark answers a retried command.
   */
  #sideTaskReportDelivery(
    command: StartFolderThreadTurnCommand,
    authenticatedWindowId: WindowId,
  ): FolderTurnLookupResult | undefined {
    const requested = command.delivery;
    if (requested?.kind !== "side-task-report") return undefined;
    // Only the host's own delivery service may claim report marks: a window's
    // turn command naming owed report ids would mint a delivery the journal
    // never scheduled, so the claim is refused before anything is read.
    if (!isRoutineHostScope(authenticatedWindowId)) {
      throw this.#failure(
        "unauthorized",
        "Only the host may deliver side-task reports into a thread.",
      );
    }
    const reports = this.#sideTaskReports?.reportsForParent(String(command.threadId));
    if (reports === undefined) {
      throw this.#failure("invalid", "Side-task reports are unavailable on this host.");
    }
    const turns = this.#projection.listForThread(command.threadId);
    const delivered = turns.find(
      (turn) =>
        turn.delivery?.kind === "side-task-report" &&
        requested.reportIds.every(
          (reportId) =>
            turn.delivery?.kind === "side-task-report" &&
            turn.delivery.reportIds.some((id) => String(id) === String(reportId)),
        ),
    );
    if (delivered !== undefined)
      return decodeFolderTurnLookupResult({ kind: "accepted", turn: delivered });
    const byId = new Map(reports.map((entry) => [String(entry.report.reportId), entry]));
    for (const reportId of requested.reportIds) {
      const entry = byId.get(String(reportId));
      if (entry === undefined || String(entry.report.parentThreadId) !== String(command.threadId)) {
        throw this.#failure("invalid", "A named side-task report is not owed to this thread.");
      }
      if (entry.state !== "owed") {
        throw this.#failure(
          "invalid",
          "A named side-task report has already settled and cannot be delivered again.",
        );
      }
    }
    const existing = this.#projection.lookup(command.requestId);
    if (existing !== undefined) return this.#lookupMatching(command, existing);
    return undefined;
  }

  /**
   * A turn that claims to carry the results of helpers on other members, or
   * to wake the thread for its helpers' questions, is admitted only for the
   * host's own delivery, and only while each named item is still owed to this
   * thread. A turn already carrying the mark answers a retried command.
   */
  #hostOnlyDelivery(
    command: StartFolderThreadTurnCommand,
    authenticatedWindowId: WindowId,
  ): FolderTurnLookupResult | undefined {
    const delivery = hostOnlyDelivery(command.delivery, String(command.threadId), {
      helperQuestions: this.#helperQuestions,
    });
    if (delivery === undefined) return undefined;
    if (!isRoutineHostScope(authenticatedWindowId)) {
      throw this.#failure(
        "unauthorized",
        `Only the host may deliver a ${delivery.noun} into a thread.`,
      );
    }
    const turns = this.#projection.listForThread(command.threadId);
    const delivered = turns.find((turn) => markCarries(turn.delivery, delivery));
    if (delivered !== undefined)
      return decodeFolderTurnLookupResult({ kind: "accepted", turn: delivered });
    if (!delivery.owed()) {
      throw this.#failure("invalid", `A named ${delivery.noun} is not owed to this thread.`);
    }
    const existing = this.#projection.lookup(command.requestId);
    if (existing !== undefined) return this.#lookupMatching(command, existing);
    return undefined;
  }

  /** Recheck after preparation as well. Requests journal on separate
   * aggregates, so their appends alone cannot exclude another live turn. */
  #priorTurn(
    command: StartFolderThreadTurnCommand,
    windowId: WindowId,
    externalInput: FolderExternalInputReceipt | undefined,
  ): FolderTurnLookupResult | undefined {
    if (command.delivery !== undefined) {
      const delivered =
        this.#agentResultDelivery(command) ??
        this.#sideTaskReportDelivery(command, windowId) ??
        this.#hostOnlyDelivery(command, windowId);
      if (delivered !== undefined) return delivered;
      if (this.isTurnActive(command.threadId))
        throw this.#failure("stale", "The parent already has an active turn.");
      return undefined;
    }

    // A concurrent retry can now read the winner. It must not reserve spend,
    // replace the drain registration, or consume the same inputs again.
    const existing = this.#projection.lookup(command.requestId);
    if (existing !== undefined) return this.#lookupMatching(command, existing, externalInput);
    const latest = this.#projection.latestForThread(command.threadId);
    if (
      this.#turns.active.has(command.threadId) ||
      latest?.status === "accepted" ||
      latest?.status === "running"
    )
      throw this.#failure("stale", "This thread already has a running turn.");
    return undefined;
  }

  /** Marks the thread before a turn carrying reports is journaled; see `SideTaskReportAdmission`. */
  #markSideTaskReports(command: StartFolderThreadTurnCommand): boolean {
    const mark = command.delivery;
    if (mark?.kind !== "side-task-report") return true;
    const admission = this.#sideTaskReports;
    if (admission === undefined) return false;
    const named = new Set(mark.reportIds.map(String));
    return admission.recordIngestion(
      String(command.threadId),
      admission
        .reportsForParent(String(command.threadId))
        .filter((entry) => named.has(String(entry.report.reportId))),
    );
  }

  async startFirstTurn(
    authenticatedWindowId: WindowId,
    input: unknown,
    options?: FolderTurnStartOptions,
  ): Promise<FolderTurnLookupResult> {
    const admission = await this.startHostTurn(authenticatedWindowId, input, options);
    if (admission.kind === "draining") throw new FolderTurnServiceError(admission.failure);
    // A scripted client revokes its window when this returns. Keep its original
    // proof live through feedback and the last send check, or an earlier stop.
    if (options?.waitForDispatch && admission.kind === "accepted") {
      const owner = this.#turns.current(admission.turn.threadId, admission.turn.requestId);
      if (owner?.dispatchedOrSettled !== undefined) await owner.dispatchedOrSettled;
      // A turn can settle before the caller sees its owner. Confirm the
      // journaled outcome even when there is no longer a signal to await.
      const latest = this.#projection.lookup(admission.turn.requestId);
      if (
        !latest ||
        latest.status === "failed" ||
        latest.status === "cancelled" ||
        latest.status === "accepted"
      ) {
        throw this.#failure("unavailable", "Octant could not confirm that the turn started.");
      }
      return decodeFolderTurnLookupResult({ kind: "accepted", turn: this.#withLive(latest) });
    }
    return admission;
  }

  /**
   * Starts a turn as `startFirstTurn` does, but returns a drain refusal as a
   * value, so a host caller that retries (a due wake-up) keeps its schedule.
   */
  async startHostTurn(
    authenticatedWindowId: WindowId,
    input: unknown,
    options?: FolderTurnStartOptions,
  ): Promise<FolderTurnAdmission> {
    this.#assertReady();
    const sent = decodeStartFolderThreadTurnCommand(input);
    if (this.#moveHeld?.(sent.threadId))
      throw this.#failure("unavailable", "This thread is moving or has moved to another computer.");
    const existing = this.#projection.lookup(sent.requestId);
    const command = this.#admitCommandPrompt(sent, existing !== undefined);
    const recorded = recordableSender(options?.sender);
    if (recorded.kind === "unrecordable") throw this.#failure("invalid", MESSAGE_SENDER_UNRECORDED);
    const sender =
      recorded.sender === undefined
        ? command.delivery === undefined
          ? this.#stoppedTurnSender(command.threadId, command.prompt)
          : undefined
        : command.prompt === sent.prompt
          ? recorded.sender
          : messageSenderAfterEdit(recorded.sender, sent.prompt, command.prompt);
    if (existing !== undefined && command.delivery === undefined) {
      return this.#lookupMatching(
        command,
        existing,
        options?.externalData === undefined
          ? undefined
          : folderExternalInputReceipt(options.externalData),
      );
    }
    // The turn reads the conversation it plans from while it is prepared, so
    // no compaction may be under way when it starts, and none may start until
    // it is accepted: a summary committed in between would be planned over.
    if (
      this.#contextHarness?.compactionRunning(
        decodeContextSubjectRef({
          aggregateType: "thread.folder",
          aggregateId: String(command.threadId),
        }),
      ) === true
    ) {
      throw this.#failure("stale", "This session is being compacted. Send again when it finishes.");
    }
    // Refused rather than held: the adoption may wait on the provider, and
    // the message would otherwise run before the session it was meant to
    // continue exists. This check and the count below run in one synchronous
    // step, so an adoption that starts later sees this turn.
    if (this.#adoptingThreads.has(command.threadId)) {
      throw this.#failure(
        "stale",
        "This thread is taking up a session started elsewhere. Send again when it finishes.",
      );
    }
    return this.#turns.admissions.track(command.threadId, () =>
      this.#admitTurn(authenticatedWindowId, command, options, sender),
    );
  }

  /**
   * Who sent the turn a usage limit stopped, when Resume now sends its exact
   * prompt again. The person asked for the retry and did not write the words,
   * so the new turn names the same sender.
   */
  #stoppedTurnSender(threadId: ThreadId, prompt: string): MessageSender | undefined {
    const stopped = this.#projection.listForThread(threadId).at(-1);
    return stopped?.sender === undefined ||
      stopped.failure?.usageLimit === undefined ||
      stopped.prompt !== prompt
      ? undefined
      : copiedMessageSender(stopped.sender, prompt);
  }

  /**
   * A leading `/doc`, `/sheet`, `/deck` or `/design` is Octant's, never the
   * provider's, whichever window, device, routine or client sent it. The
   * host's own deliveries carry no words a person typed, so they pass as
   * sent. A retry of a turn admitted before the thread held the artifact
   * keeps the request it was admitted as, so it still matches.
   */
  #admitCommandPrompt(
    sent: ReturnType<typeof decodeStartFolderThreadTurnCommand>,
    admittedBefore: boolean,
  ): ReturnType<typeof decodeStartFolderThreadTurnCommand> {
    if (this.#admitPrompt === undefined || sent.delivery !== undefined) return sent;
    const outcome = this.#admitPrompt({
      mode: THREAD_ROUTE.folder,
      threadId: String(sent.threadId),
      prompt: sent.prompt,
    });
    if (outcome.kind === "refused" && !admittedBefore) {
      throw this.#failure("invalid", outcome.message);
    }
    const prompt = outcome.kind === "send" ? outcome.prompt : outcome.request;
    return prompt === sent.prompt ? sent : { ...sent, prompt };
  }

  /**
   * Why a turn on this thread would be refused for its own standing, judged by
   * the decision every folder turn passes. The authority is the one a window
   * showing the thread now would send: the thread's last turn, on the Project's
   * current binding, with the thread's own folder, provider and model. A thread
   * with no turn has nothing to judge here.
   */
  turnStandingRefusal(
    thread: ThreadWithFolderGrant,
  ): "project-unavailable" | "binding-changed" | undefined {
    const last = this.#projection.latestForThread(thread.id)?.authority;
    if (last === undefined) return undefined;
    // A server thread's binding is the one its Project derives; it stands
    // while the Project is in the catalog, which `holds` reads.
    if (this.#serverProjects?.holds(thread) === true) return undefined;
    const project = this.#persistence.readProject(thread.projectId);
    const currentBinding =
      project?.type === THREAD_ROUTE.folder ? project.bindingHistory.at(-1) : undefined;
    const decision = decideFolderTurnAuthority({
      authority: {
        ...last,
        projectId: thread.projectId,
        bindingRevisionId: currentBinding?.revisionId ?? last.bindingRevisionId,
        workingDirectory: thread.workingDirectory ?? last.workingDirectory,
        ...(thread.workingFolderId === undefined
          ? {}
          : { workingFolderId: thread.workingFolderId }),
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
      },
      expectedHostId: this.#expectedHostId,
      project: folderTurnProjectFacts(project),
      thread: folderTurnThreadFacts(thread),
    });
    if (decision.kind === "allow") return undefined;
    return decision.category === "stale" ? "binding-changed" : "project-unavailable";
  }

  /**
   * Whether the turn a restart cut off is still owed a continuation, and
   * whether its provider can take up the session it ran in. Only the
   * thread's latest turn is owed one; a newer turn means the person moved
   * on. A turn that was still only accepted never sent its message, even
   * if its session was ready. A provider that keeps its own conversation
   * resumes only from the cursor the turn carries. The continuation itself
   * goes through ordinary admission, which takes up that session again.
   */
  restartContinuationReadiness(
    thread: ThreadWithFolderGrant | undefined,
    cut: Pick<FolderTurnCutOffByRestart, "requestId" | "reachedRuntime">,
  ): RestartContinuationReadiness {
    if (thread === undefined || thread.lifecycle !== "active") return { kind: "settled" };
    const latest = this.#projection.latestForThread(thread.id);
    if (
      latest === undefined ||
      String(latest.requestId) !== String(cut.requestId) ||
      latest.status !== "failed" ||
      latest.failure?.category !== "interrupted"
    )
      return { kind: "settled" };
    const owed = {
      kind: "owed" as const,
      continuationOf: String(latest.requestId),
      optedOut: thread.restartContinuationOff === true,
    };
    if (!cut.reachedRuntime)
      return {
        ...owed,
        cannotResume:
          "The turn stopped before it reached its provider, so its message was never sent. Send it again.",
      };
    const driver = this.#resolveDriver(latest.authority.providerInstanceId);
    if (driver === undefined)
      return { ...owed, cannotResume: "This thread's provider is unavailable." };
    const harnessOff = harnessOffRefusal(
      this.#persistence,
      this.#persistence.readProviderInstance(latest.authority.providerInstanceId),
    );
    if (harnessOff !== undefined) return { ...owed, cannotResume: harnessOff };
    if (driver.conversationOwnership === "provider" && latest.resumeCursor === undefined)
      return {
        ...owed,
        cannotResume: "This thread's provider cannot resume the session the turn ran in.",
      };
    return owed;
  }

  busyForMove(threadId: ThreadId) {
    return (
      this.isTurnStarting(threadId) ||
      this.isTurnActive(threadId) ||
      this.#adoptingThreads.has(threadId) ||
      this.#contextHarness?.compactionRunning(
        decodeContextSubjectRef({ aggregateType: "thread.folder", aggregateId: threadId }),
      ) === true
    );
  }

  /** Live host ownership for queue dispatch, independent of journaled waits. */
  turnUnderWay(threadId: ThreadId): boolean {
    return this.#turns.turnUnderWay(threadId);
  }

  /** Whether a turn on this thread is being prepared and not yet accepted. */
  isTurnStarting(threadId: ThreadId): boolean {
    return this.#turns.admissions.has(threadId);
  }

  /**
   * Whether a compaction or a session adoption holds the thread now. Either
   * refuses a new turn as `stale` until it ends, as a changed binding does
   * for good, so a caller that waits and retries tells the two apart here.
   */
  holdsThreadForNow(threadId: ThreadId): boolean {
    return (
      this.#adoptingThreads.has(String(threadId)) ||
      this.#contextHarness?.compactionRunning(
        decodeContextSubjectRef({ aggregateType: "thread.folder", aggregateId: String(threadId) }),
      ) === true
    );
  }

  /**
   * Hands the thread's native session to a requested compaction, which
   * resumes it on a connection of its own. A session the host kept past the
   * last turn is stopped first, background tasks and all: two processes must
   * never write the same native history, and the next turn must resume what
   * the compaction left. Answers false while a turn is starting or running.
   */
  async releaseSessionForCompaction(threadId: ThreadId): Promise<boolean> {
    if (this.isTurnActive(threadId) || this.isTurnStarting(threadId)) return false;
    await this.#stopKeptSession?.(threadId);
    return !(this.isTurnActive(threadId) || this.isTurnStarting(threadId));
  }

  /**
   * The provider's own sessions, begun outside Octant in the folder this
   * thread's turns run in, that the thread may start from; or the session it
   * was started from.
   */
  async nativeSessions(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
  ): Promise<WorkNativeSessions> {
    const target = await this.#adoptionTarget(authenticatedWindowId, threadId);
    if (target.status === "refused")
      return {
        threadId,
        sessions: [],
        unavailable: target.message,
        ...(target.adopted === undefined
          ? {}
          : { adopted: this.#adoptedWithHistory(threadId, target.adopted) }),
      };
    const listed = await Effect.runPromise(
      Effect.result(
        target.nativeSessions.list({
          instanceId: target.thread.providerInstanceId,
          projectRoot: target.projectRoot,
        }),
      ),
    );
    if (listed._tag === "Failure")
      return { threadId, sessions: [], unavailable: listed.failure.message };
    return {
      threadId,
      sessions: listed.success.sessions.flatMap((session) =>
        isProviderNativeSessionId(session.nativeSessionId)
          ? [
              {
                nativeSessionId: session.nativeSessionId,
                lastModified: Math.max(0, session.lastModified),
                ...(session.title === undefined ? {} : { title: session.title.slice(0, 200) }),
                ...(session.gitBranch === undefined
                  ? {}
                  : { gitBranch: session.gitBranch.slice(0, 256) }),
              },
            ]
          : [],
      ),
    };
  }

  /**
   * Starts an empty thread from a provider session begun outside Octant in
   * the folder its turns run in, under Work's own folder rules: the thread's
   * approved folder and working directory, never a folder the caller names.
   * The thread's first turn resumes it through the ordinary exact-resume
   * checks. Only the person reaches this; the route refuses anyone else.
   */
  async adoptNativeSession(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    nativeSessionId: ProviderNativeSessionId,
    actor?: EventActor,
  ): Promise<AdoptWorkNativeSessionResult> {
    if (this.#moveHeld?.(threadId))
      return {
        kind: "work-native-session-refused",
        message: "This thread is moving or has moved to another computer.",
      };
    const key = String(threadId);
    if (this.#adoptingThreads.has(key))
      return {
        kind: "work-native-session-refused",
        message: "This thread is already taking up a session.",
      };
    this.#adoptingThreads.add(key);
    try {
      const target = await this.#adoptionTarget(authenticatedWindowId, threadId);
      if (target.status === "refused")
        return { kind: "work-native-session-refused", message: target.message };
      const record = this.#recordAdoptedSession;
      if (record === undefined || target.thread.bindingRevisionId === undefined)
        return {
          kind: "work-native-session-refused",
          message: "This thread cannot continue a session started outside Octant.",
        };
      const providerSessionId = decodeProviderSessionId(this.#uuid());
      const adopted = await Effect.runPromise(
        Effect.result(
          target.nativeSessions.adopt({
            instanceId: target.thread.providerInstanceId,
            projectRoot: target.projectRoot,
            mode: THREAD_ROUTE.folder,
            sessionId: providerSessionId,
            nativeSessionId,
            modelId: target.thread.modelId,
          }),
        ),
      );
      if (adopted._tag === "Failure")
        return { kind: "work-native-session-refused", message: adopted.failure.message };
      // The provider claimed the session for this thread before the thread
      // could record it. An adoption that is not recorded gives the claim
      // back, or the session could never be offered or adopted again.
      let committed = false;
      const giveBack = () =>
        Effect.runPromise(
          (
            target.nativeSessions.release?.({
              instanceId: target.thread.providerInstanceId,
              nativeSessionId,
              sessionId: providerSessionId,
            }) ?? Effect.void
          ).pipe(Effect.catch(() => Effect.void)),
        );
      try {
        // Read before the commit checks below, which must not yield. The read
        // never fails the adoption: a runtime without readable history, or a
        // read that fails, imports none and says why.
        const history = await readImportedSessionHistory(target.nativeSessions, {
          instanceId: target.thread.providerInstanceId,
          projectRoot: target.projectRoot,
          nativeSessionId,
        });
        // The thread must still be empty when the adoption commits. Nothing
        // yields from here to the journal append, so no turn slips in.
        const occupied = this.#conversationRefusal(target.thread);
        if (occupied !== undefined)
          return { kind: "work-native-session-refused", message: occupied.message };
        // The session was claimed for the folder the Project granted before
        // the provider was asked. A relink, archive or a withdrawn working
        // folder meanwhile would record a session its first turn could not
        // take up; the thread's own changes are refused by its version below.
        if (
          adoptionFolderAuthority(
            this.#persistence.readProject(target.thread.projectId),
            target.thread,
          ) !== target.folderAuthority
        )
          return {
            kind: "work-native-session-refused",
            message:
              "This thread's Project folder changed while it took up the session. Try again.",
          };
        const recorded = record(
          target.thread,
          {
            nativeSessionId,
            providerSessionId,
            resumeCursor: adopted.success,
            providerInstanceId: target.thread.providerInstanceId,
            modelId: target.thread.modelId,
            bindingRevisionId: target.thread.bindingRevisionId,
            workingDirectory: target.thread.workingDirectory ?? decodeThreadWorkingDirectory("."),
            ...(target.thread.workingFolderId === undefined
              ? {}
              : { workingFolderId: target.thread.workingFolderId }),
          },
          history,
          actor,
        );
        if (recorded.status === "refused")
          return { kind: "work-native-session-refused", message: recorded.message };
        committed = true;
        return { kind: "work-native-session-adopted", threadId, nativeSessionId };
      } finally {
        if (!committed) await giveBack();
      }
    } finally {
      this.#adoptingThreads.delete(key);
    }
  }

  #adoptedWithHistory(threadId: ThreadId, nativeSessionId: ProviderNativeSessionId) {
    const history = this.#readImportedSessionHistory?.(threadId);
    return { nativeSessionId, ...(history === undefined ? {} : { history }) };
  }

  /**
   * Why the thread cannot be started from an outside session because it
   * already has a conversation, a session, or a turn being admitted or
   * running. Read synchronously so a caller acts on it before another turn
   * is admitted.
   */
  #conversationRefusal(
    thread: ThreadWithFolderGrant,
  ): { readonly message: string; readonly adopted?: ProviderNativeSessionId } | undefined {
    if (
      thread.adoptedSession !== undefined ||
      this.#projection.latestForThread(thread.id) !== undefined ||
      this.isTurnStarting(thread.id) ||
      this.isTurnActive(thread.id)
    )
      return {
        message: "Only a thread with no messages yet can continue a session started elsewhere.",
        ...(thread.adoptedSession === undefined
          ? {}
          : { adopted: thread.adoptedSession.nativeSessionId }),
      };
    return undefined;
  }

  /**
   * What adopting a session for this thread would act on, or why it cannot:
   * an active, empty thread not marked Done, in a folder Project on this
   * computer the window holds, on its current binding, whose provider takes
   * up its own sessions. The folder is the one the thread's turns run in.
   */
  async #adoptionTarget(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
  ): Promise<
    | {
        readonly status: "ready";
        readonly thread: ThreadWithFolderGrant;
        readonly projectRoot: string;
        /** What the Project granted the thread's folder when the target was read. */
        readonly folderAuthority: string;
        readonly nativeSessions: NonNullable<ProviderDriver["nativeSessions"]>;
      }
    | {
        readonly status: "refused";
        readonly message: string;
        readonly adopted?: ProviderNativeSessionId;
      }
  > {
    this.#assertReady();
    const thread = await this.#threads.read(authenticatedWindowId, threadId);
    if (thread === undefined || String(thread.id) !== String(threadId))
      return { status: "refused", message: "This thread is unavailable." };
    const accessible = (await this.#projects.bootstrap(authenticatedWindowId)).active.some(
      (project) =>
        project.type === THREAD_ROUTE.folder &&
        project.lifecycle === "active" &&
        String(project.id) === String(thread.projectId),
    );
    if (!accessible)
      return { status: "refused", message: "This thread is not open to this window." };
    const occupied = this.#conversationRefusal(thread);
    if (occupied !== undefined) return { status: "refused", ...occupied };
    if (thread.completionConfirmed === true)
      return { status: "refused", message: FOLDER_THREAD_MARKED_DONE_TURN_REFUSAL };
    if (this.#serverProjects?.holds(thread) === true)
      return {
        status: "refused",
        message: "Only a thread on this computer can continue a session started here.",
      };
    const project = this.#persistence.readProject(thread.projectId);
    if (
      project?.type !== THREAD_ROUTE.folder ||
      project.lifecycle !== "active" ||
      thread.bindingRevisionId === undefined ||
      String(thread.bindingRevisionId) !== String(project.bindingHistory.at(-1)?.revisionId)
    )
      return { status: "refused", message: "This thread's Project folder changed. Reload it." };
    let projectRoot: string;
    try {
      const root = approvedWorkingFolderRoot(project, thread.workingFolderId);
      if (root === undefined) throw new Error("Working folder is unavailable");
      projectRoot = await this.#workingDirectories.resolve(
        root,
        thread.workingDirectory ?? decodeThreadWorkingDirectory("."),
      );
    } catch {
      return { status: "refused", message: "This thread's folder is unavailable." };
    }
    const provider = this.#persistence.readProviderInstance(thread.providerInstanceId);
    const driver =
      provider === undefined || !provider.enabled
        ? undefined
        : this.#resolveDriver(thread.providerInstanceId);
    if (driver?.nativeSessions === undefined)
      return {
        status: "refused",
        message: "This thread's provider cannot continue a session started outside Octant.",
      };
    const folderAuthority = adoptionFolderAuthority(project, thread);
    if (folderAuthority === undefined)
      return { status: "refused", message: "This thread's folder is unavailable." };
    return {
      status: "ready",
      thread,
      projectRoot,
      folderAuthority,
      nativeSessions: driver.nativeSessions,
    };
  }

  // A folder turn has its own aggregate. Even an unchanged thread version
  // can have an intervening turn, including a turn since rewound.
  #requireFirstTurn(
    command: StartFolderThreadTurnCommand,
    thread: ThreadWithFolderGrant | undefined,
  ) {
    const expected = command.expectedFirstTurn;
    if (!expected) return;
    if (
      thread?.version !== expected.threadVersion ||
      this.#persistence.journal.latestAggregateEvent?.({
        aggregateType: "thread.folder",
        aggregateId: command.threadId,
      })?.aggregateVersion !== expected.threadVersion ||
      this.#persistence.readProject(command.authority.projectId)?.version !==
        expected.projectVersion ||
      this.#persistence.readProviderInstance(command.authority.providerInstanceId)?.version !==
        expected.providerVersion ||
      this.#projection.latestForThread(command.threadId) !== undefined ||
      this.#projection.rewoundSinceLatest(command.threadId) ||
      this.#moveHeld?.(command.threadId)
    )
      throw this.#failure(
        "stale",
        "The thread, Project or provider changed. Review the thread before sending.",
      );
  }

  async #admitTurn(
    authenticatedWindowId: WindowId,
    command: StartFolderThreadTurnCommand,
    options: FolderTurnStartOptions | undefined,
    sender: MessageSender | undefined,
  ): Promise<FolderTurnAdmission> {
    const externalData =
      options?.externalData === undefined
        ? undefined
        : {
            referenceId: options.externalData.referenceId,
            content: { ...options.externalData.content },
          };
    const externalInput =
      externalData === undefined ? undefined : folderExternalInputReceipt(externalData);
    if (options?.admissionCurrent?.("admission") === false) {
      throw this.#failure("unauthorized", "Turn admission is no longer current.");
    }
    const thread = await this.#threads.read(authenticatedWindowId, command.threadId);
    // The level this turn runs at, fixed at admission: a routine run's own
    // level, otherwise the thread's, clamped to the caller's ceiling. A
    // routine's level never overrides a Plan thread: its run is a Plan turn,
    // as a message the person queued there would be. The Project's highest
    // level holds all of them, a routine's own included. It is journaled with
    // the turn and is what the provider session starts with.
    const limiting = this.#persistence.readProject(
      thread?.projectId ?? command.authority.projectId,
    );
    const askedAccess =
      options?.runLevel !== undefined && thread?.access !== "plan"
        ? options.runLevel
        : options?.accessCeiling === undefined
          ? (thread?.access ?? DEFAULT_FOLDER_THREAD_ACCESS)
          : clampFolderThreadAccess(
              thread?.access ?? DEFAULT_FOLDER_THREAD_ACCESS,
              options.accessCeiling,
            );
    const baseAccess = folderThreadAccessWithinProjectLimit(
      askedAccess,
      limiting?.type === THREAD_ROUTE.folder ? limiting.accessLimit : undefined,
    );
    const turnStrict = this.#resolveStrict?.(String(command.threadId)) ?? true;
    const turnAccess =
      this.#isCoordinatorThread?.(String(command.threadId)) === true
        ? workCoordinatorTurnAccess(baseAccess, turnStrict)
        : baseAccess;
    // Judged at that level, not only the thread's stored one, before anything
    // is journaled or started: on a host without Octant's sandbox a turn below
    // Full access runs with the provider's own approvals, and only Strict and
    // a kept sandbox, which need Octant's sandbox, refuse.
    const platform = this.#platform ?? process.platform;
    const providerInstance =
      thread === undefined
        ? this.#persistence.readProviderInstance(command.authority.providerInstanceId)
        : this.#persistence.readProviderInstance(thread.providerInstanceId);
    const sandboxRefusal = hostProviderTurnRefusal({
      platform,
      access: {
        ...folderAccessOf(turnAccess),
        ...(thread?.strict === undefined ? {} : { strict: thread.strict }),
        ...(thread?.fullAccessSandbox === true ? { fullAccessSandbox: true } : {}),
      },
      strict: this.#resolveStrict?.(String(command.threadId)) ?? true,
      driverKind: providerInstance?.driverKind,
    });
    if (sandboxRefusal !== undefined) throw this.#failure("unavailable", sandboxRefusal);
    // A turn the host starts as itself (a routine, a wake, a goal round, a
    // usage-limit or restart continuation, a child's result, a peer's task)
    // has no person driving it, which some providers' personal sign-in does
    // not cover. A person's own send carries their window, never this scope.
    const unattended = isRoutineHostScope(authenticatedWindowId)
      ? personalSignInRefusals(providerInstance)?.refusesUnattendedRuns
      : undefined;
    if (unattended !== undefined) throw this.#failure("unauthorized", unattended);
    const projectBootstrap = await this.#projects.bootstrap(authenticatedWindowId);
    // A thread in a server folder Project binds its turn here, before anything
    // starts: the harness's tools on the server, or why it cannot run there.
    const server =
      thread === undefined || this.#serverProjects?.holds(thread) !== true
        ? undefined
        : this.#serverProjects.bind(thread, {
            windowId: authenticatedWindowId,
            ...(options?.routineRun === undefined ? {} : { routineRun: options.routineRun }),
          });
    const accessible =
      server !== undefined
        ? String(thread?.projectId) === String(command.authority.projectId)
        : projectBootstrap.active.some(
            (project) =>
              project.type === THREAD_ROUTE.folder &&
              project.lifecycle === "active" &&
              String(project.id) === String(command.authority.projectId),
          );
    if (!accessible) {
      throw this.#failure("unauthorized", "Project is unavailable for this window.");
    }
    this.#requireFirstTurn(command, thread);
    if (server?.status === "refused") throw this.#failure("unavailable", server.message);
    // A person's Done mark locks the thread for every turn: a typed message,
    // a queued follow-up, a usage-limit continuation, a child's result, a
    // routine or goal round. The window's lock alone let all of these
    // through. Checked before the turn request, so a refused turn never
    // wakes a snooze or reopens a put-away thread.
    if (thread?.completionConfirmed === true) {
      throw this.#failure("invalid", FOLDER_THREAD_MARKED_DONE_TURN_REFUSAL);
    }
    if (thread !== undefined) {
      const model = this.#persistence.readProviderModel?.(
        thread.providerInstanceId,
        thread.modelId,
      );
      const policyProject = this.#persistence.readProject(thread.projectId);
      const policyProvider = this.#persistence.readProviderInstance(thread.providerInstanceId);
      if (
        unsupportedModelOptionValues(
          thread.modelOptionValues,
          model?.options ?? [],
          policyProvider?.driverKind,
        ).length > 0
      ) {
        throw this.#failure(
          "invalid",
          "Selected model no longer offers the saved model options. Choose a supported level or Default.",
        );
      }
      if (policyProject?.type === THREAD_ROUTE.folder && policyProvider !== undefined) {
        try {
          assertProviderAllowedByProjectPolicy(
            policyProject,
            policyProvider,
            this.#persistence.readProviderModel?.(thread.providerInstanceId, thread.modelId),
          );
        } catch (error) {
          if (error instanceof ProjectProviderPolicyRejected) {
            throw this.#failure("unauthorized", error.message);
          }
          throw error;
        }
      }
    }
    const admission =
      thread === undefined
        ? undefined
        : this.#nativeHarness?.admitTurn?.({
            threadId: String(thread.id),
            mode: THREAD_ROUTE.folder,
            providerInstanceId: thread.providerInstanceId,
            modelId: thread.modelId,
            projectId: thread.projectId,
          });
    if (admission?.kind === "draining") {
      return {
        kind: "draining",
        failure: decodeFolderTurnFailure({ category: "unavailable", message: admission.detail }),
      };
    }
    if (admission?.kind === "paused") {
      throw this.#failure(
        "unavailable",
        `${admission.status === "paused-by-advisor" ? "The advisor paused this thread" : "This thread is paused"}: ${admission.detail} Resume the harness session to continue.`,
      );
    }
    // Asked before the turn request below, so a message Octant Harness keeps
    // back leaves a snoozed or settled thread as it was. A request whose turn
    // was already taken goes on, and is answered with that turn.
    const harnessOff =
      thread === undefined ? undefined : harnessOffRefusal(this.#persistence, providerInstance);
    if (
      harnessOff !== undefined &&
      this.#priorTurn(command, authenticatedWindowId, externalInput) === undefined
    ) {
      throw this.#failure("unavailable", harnessOff);
    }
    // The host's own limit-recovery dispatch is not the person re-engaging,
    // so it must not wake a snooze or reopen a completion the way their turn
    // would; the spent limit-owned snooze goes in the settle instead.
    // A subagent's result, a side-task report, a remote helper's result or a
    // helper's question is not the person re-engaging either, and it is retried
    // until the parent can take it: it changes the parent's rest only once it
    // is admitted. Changed on every try, a thread could never stay settled
    // while a result was owed to it.
    const agentResult = command.delivery?.kind === "agent-result";
    const reportsBack =
      agentResult ||
      command.delivery?.kind === "side-task-report" ||
      command.delivery?.kind === "delegation-result" ||
      command.delivery?.kind === "helper-question";
    if (thread !== undefined && options?.limitRecovery !== true && !reportsBack)
      this.#onTurnRequested?.(thread.id);
    const localProject =
      server === undefined ? this.#persistence.readProject(command.authority.projectId) : undefined;
    const decision = decideFolderTurnAuthority({
      authority: command.authority,
      expectedHostId: this.#expectedHostId,
      // A server Project's facts are its derived binding and its folder there,
      // which the decision compares and never opens.
      project:
        server === undefined
          ? folderTurnProjectFacts(localProject)
          : {
              type: THREAD_ROUTE.folder,
              lifecycle: "active",
              bindingHistory:
                thread?.bindingRevisionId === undefined
                  ? []
                  : [{ revisionId: String(thread.bindingRevisionId) }],
              binding: { canonicalRoot: server.folder },
            },
      thread: folderTurnThreadFacts(thread),
    });
    if (decision.kind === "deny") {
      throw this.#failure(decision.category, decision.message);
    }
    const project = localProject?.type === THREAD_ROUTE.folder ? localProject : undefined;
    if (server === undefined && project === undefined) {
      throw this.#failure("unauthorized", "The Project is unavailable for this turn.");
    }

    const prior = this.#priorTurn(command, authenticatedWindowId, externalInput);
    if (prior !== undefined) return prior;

    const latest = this.#projection.latestForThread(command.threadId);
    let projectRoot: string;
    if (server !== undefined) {
      // The folder as the server names it; nothing on this host opens it.
      if (String(command.authority.workingDirectory) !== ".") {
        throw this.#failure("invalid", "The working directory is unavailable.");
      }
      projectRoot = server.folder;
    } else {
      try {
        const root =
          project === undefined
            ? undefined
            : approvedWorkingFolderRoot(project, command.authority.workingFolderId);
        if (root === undefined) throw new Error("Working folder is unavailable");
        projectRoot = await this.#workingDirectories.resolve(
          root,
          command.authority.workingDirectory,
        );
      } catch {
        throw this.#failure("invalid", "The working directory is unavailable.");
      }
    }

    const extraFolders =
      project === undefined
        ? []
        : [
            ...new Set([
              ...(command.authority.workingFolderId !== undefined &&
              projectRoot !== project.binding.canonicalRoot
                ? [project.binding.canonicalRoot]
                : []),
              ...projectExtraFolderRoots(project),
            ]),
          ].filter((folder) => folder !== projectRoot);

    const provider = this.#persistence.readProviderInstance(command.authority.providerInstanceId);
    if (provider === undefined || !provider.enabled) {
      throw this.#failure("unavailable", "Selected provider is unavailable.");
    }
    try {
      if (project !== undefined) {
        assertProviderAllowedByProjectPolicy(
          project,
          provider,
          this.#persistence.readProviderModel?.(
            command.authority.providerInstanceId,
            command.authority.modelId,
          ),
        );
      }
    } catch (error) {
      if (error instanceof ProjectProviderPolicyRejected) {
        throw this.#failure("unauthorized", error.message);
      }
      throw error;
    }
    const driver = this.#resolveDriver(command.authority.providerInstanceId);
    if (driver === undefined) {
      throw this.#failure("unavailable", "Selected provider cannot start a turn.");
    }

    const starting = this.#startingAttachments(command.threadId, command.attachmentIds);
    if (starting.status === "unknown") {
      // An identical request may have committed and released its staging
      // slots while this one was resolving the working directory.
      const winner = this.#priorTurn(command, authenticatedWindowId, externalInput);
      if (winner !== undefined) return winner;
      throw this.#failure("invalid", "An image attached to this turn is no longer staged.");
    }
    // A file that is not an image goes natively where the provider takes it,
    // and is otherwise named by its path in the thread's attachments folder.
    const { images, files } = partitionAttachedFiles(starting.attachments);
    const nativeFiles = files.filter(
      (reference) => this.#takesFileNatively?.(command.authority, reference.mediaType) === true,
    );
    const filesByPath = files.filter((reference) => !nativeFiles.includes(reference));
    const attachedFileTexts: string[] = [];
    if (server !== undefined && filesByPath.length > 0) {
      // A server thread's agent opens files with the server's tools, so the
      // files are copied to the thread's attachments folder there first.
      const inputs = await this.#attachmentInputs(command.threadId, filesByPath);
      if (inputs === undefined) {
        throw this.#failure("unavailable", "A file attached to this turn is unavailable.");
      }
      const transferred = await server.transferAttachments(inputs);
      if (transferred.status === "refused") throw this.#failure("unavailable", transferred.message);
      attachedFileTexts.push(attachedFilesMessage(transferred.files));
    } else if (filesByPath.length > 0) {
      const named = await this.#attachedFilePaths(command.threadId, filesByPath);
      if (named === undefined) {
        throw this.#failure("unavailable", "A file attached to this turn is unavailable.");
      }
      attachedFileTexts.push(attachedFilesMessage(named));
    }
    const nativeFileInputs = await this.#attachmentInputs(command.threadId, nativeFiles);
    let attachmentInputs = await this.#attachmentInputs(command.threadId, images);
    if (attachmentInputs === undefined || nativeFileInputs === undefined) {
      throw this.#failure("unavailable", "An image attached to this turn is unavailable.");
    }
    // A model that cannot read images gets the words Sees images writes for
    // each one; the images stay attached to the turn for the record. With no
    // model to describe them, the turn is refused rather than sent without.
    let describedImages: DescribedTurnImages | undefined;
    let describedTexts: ReadonlyArray<string> = [];
    if (images.length > 0 && !this.#modelReadsImages(command.authority)) {
      if (this.#describeImages === undefined) {
        throw this.#failure(
          "unsupported",
          "The selected model does not support images. Choose a vision model, or remove the attachments.",
        );
      }
      // A turn stopped or revoked while its images are described sends no further one.
      const describing = new AbortController();
      const watch = setInterval(() => {
        if (options?.admissionCurrent?.("admission") === false) describing.abort();
      }, 250);
      const described = await this.#describeImages({
        signal: describing.signal,
        threadId: command.threadId,
        projectId: command.authority.projectId,
        providerInstanceId: command.authority.providerInstanceId,
        modelId: command.authority.modelId,
        images: attachmentInputs.map((input) => ({
          attachmentId: input.attachmentId,
          name: input.displayName,
          mediaType: input.mediaType,
          bytes: input.bytes,
        })),
      }).finally(() => clearInterval(watch));
      if (described.status === "refused") throw this.#failure("unsupported", described.reason);
      describedImages = described.images.map((image) => ({
        attachmentId: image.attachmentId,
        name: image.name,
        describedBy: image.describedBy,
        description: image.text,
      }));
      describedTexts = described.images.map((image) =>
        describedImageText({
          name: image.name,
          attachmentId: image.attachmentId,
          describedBy: image.describedBy,
          description: image.text,
        }),
      );
      attachmentInputs = [];
    }
    attachmentInputs = [...attachmentInputs, ...nativeFileInputs];
    describedTexts = [...describedTexts, ...attachedFileTexts];

    const selections =
      command.extensionSelections?.filter(
        (selection) => !isBrowserUseSelection(selection) && !isComputerUseSelection(selection),
      ) ?? [];
    const pinnedExtensionIds =
      thread === undefined ? [] : (this.#pinnedExtensionIds?.(String(thread.projectId)) ?? []);
    const suppressedExtensionIds =
      thread === undefined ? [] : (this.#suppressedExtensionIds?.(String(thread.projectId)) ?? []);
    let skillContext: ReadonlyArray<ProviderContextBlock> = [];
    let extensionTools: AppManagedToolSet | undefined;
    let attachedMcpServers: ReadonlyArray<LiveTurnMcpServerAttachment> = [];
    let extensionsStillEffective: (() => boolean) | undefined;
    // A thread on a server is offered only connectors reached over an
    // address; the resolver refuses a named selection of anything else and
    // skips such a pin. Their calls run from this computer, as the Harness does.
    // The connectors the thread was created with ride on the thread itself.
    if (
      selections.length > 0 ||
      pinnedExtensionIds.length > 0 ||
      (thread?.offeredExtensionIds?.length ?? 0) > 0
    ) {
      const resolved =
        thread === undefined
          ? undefined
          : await this.#resolveSelectedExtensions?.({
              mode: THREAD_ROUTE.folder,
              // The turn's own level, not the thread's stored one: a routine
              // or goal-loop round under a lower ceiling must be asked about
              // an extension tool as that level asks.
              thread: { ...thread, access: turnAccess },
              selections,
              pinnedExtensionIds,
              ...(suppressedExtensionIds.length === 0 ? {} : { suppressedExtensionIds }),
              ...(server === undefined ? {} : { onServer: true as const }),
              windowId: authenticatedWindowId,
            }).catch(() => undefined);
      if (resolved === undefined || resolved.kind === "unavailable") {
        throw this.#failure(
          "unavailable",
          resolved?.message ?? "This extension is unavailable for this thread on this host.",
        );
      }
      skillContext = resolved.context;
      extensionTools = resolved.tools;
      attachedMcpServers = resolved.attachedServers ?? [];
      extensionsStillEffective = resolved.stillEffective;
    }
    // Windows Strict phase 1 withholds Octant-operated host tools before
    // continuation checks so follow-up turns compare the actual admitted empty
    // tool catalog against the saved session instead of demanding a handoff.
    const windowsStrictLocal =
      server === undefined &&
      platform === "win32" &&
      (this.#resolveStrict?.(String(command.threadId)) ?? true);
    if (windowsStrictLocal && extensionTools !== undefined) {
      await extensionTools.close?.().catch(() => undefined);
      extensionTools = undefined;
      attachedMcpServers = [];
    }
    if (
      server !== undefined &&
      (command.computerUseDestination !== undefined || command.computerUseSelection !== undefined)
    ) {
      await extensionTools?.close?.().catch(() => undefined);
      throw this.#failure(
        "unsupported",
        "Browser and Computer act on this computer, so a thread in a Project on a server does not offer them. Send the message without them.",
      );
    }
    const admitsDesktopDestination = (destination: ComputerUseDestinationSelection): boolean =>
      !windowsStrictLocal &&
      thread !== undefined &&
      this.#admitsComputerUseDestination?.({
        windowId: authenticatedWindowId,
        thread,
        turnAccess,
        destination,
        ...(options?.routineRun === undefined ? {} : { routineRun: options.routineRun }),
      }) === true;
    const implicitDestination =
      server === undefined &&
      !windowsStrictLocal &&
      thread !== undefined &&
      command.computerUseDestination === undefined
        ? this.#threadDesktopDestination?.(thread)
        : undefined;
    if (
      command.computerUseDestination !== undefined &&
      !admitsDesktopDestination(command.computerUseDestination)
    ) {
      await extensionTools?.close?.().catch(() => undefined);
      throw this.#failure(
        "invalid",
        "The selected desktop is not this thread's running desktop, or this provider cannot carry Octant's Computer tool. Choose a running desktop of this thread and retry.",
      );
    }
    const computerUseDestination =
      command.computerUseDestination ??
      (implicitDestination !== undefined && admitsDesktopDestination(implicitDestination)
        ? implicitDestination
        : undefined);
    const hostTools =
      server !== undefined
        ? server.tools
        : windowsStrictLocal || thread === undefined
          ? undefined
          : this.#resolveAppManagedTools?.({
              thread,
              projectRoot,
              ...(extraFolders.length === 0 ? {} : { extraFolders }),
              windowId: authenticatedWindowId,
              turnId: command.turnId,
              ...(options?.routineRun === undefined ? {} : { routineRun: options.routineRun }),
              ...(computerUseDestination === undefined ? {} : { computerUseDestination }),
            });
    const preparedTools = new PreparedWorkTools(
      windowsStrictLocal
        ? undefined
        : extensionTools === undefined
          ? hostTools
          : combineAppManagedToolSets(hostTools, extensionTools),
    );
    let toolsLaunched = false;
    let releaseDrain: (() => void) | undefined;
    let releaseTurn: (() => void) | undefined;
    try {
      const acceptedAt = decodeTimestamp(this.#clock());
      const nativeConversation = driver.conversationOwnership === "provider";
      const resumableHost = driver.conversationOwnership === "host-resumable";
      const earlierProvider =
        latest?.handoff?.reason === "provider-switch" && latest.status !== "completed"
          ? latest.handoff.previousProviderInstanceId
          : latest?.authority.providerInstanceId;
      const destination = String(command.authority.providerInstanceId);
      const mentioned: ConnectorHistoryHandoffSource[] = [];
      const threadMentionContext = await this.#threadMentionContributions(
        command.threadId,
        command.threadMentionIds,
        authenticatedWindowId,
        (source) => mentioned.push(source),
      );
      const signal = options?.connectorTransferSignal;
      const callerCurrent = options?.admissionCurrent;
      const current = callerCurrent === undefined ? undefined : () => callerCurrent("admission");
      const connectorHistoryCurrent = await prepareConnectorHistoryHandoff(
        this.#connectorHistory,
        {
          threadId: String(command.threadId),
          projectId: thread === undefined ? undefined : String(thread.projectId),
          providerInstanceId: destination,
          windowId:
            options?.typedByPerson === true && command.delivery === undefined
              ? authenticatedWindowId
              : undefined,
          ...(signal === undefined ? {} : { signal }),
          ...(current === undefined ? {} : { current }),
          mentioned,
        },
        [{ threadId: String(command.threadId), previousProviderInstanceId: earlierProvider }],
      );
      if (connectorHistoryCurrent?.() !== true)
        throw this.#failure("unauthorized", CONNECTOR_HISTORY_HANDOFF_REFUSAL);
      // A fresh turn starts a clean provider session with nothing handed
      // over: it reads no earlier turn, so it resumes, hands over and
      // rebuilds nothing, and a changed tool catalogue does not stop it.
      const fresh = command.freshContext === true;
      const accountMove = await this.#carryMovedAccountSession(
        command,
        latest,
        projectRoot,
        nativeConversation && server === undefined && command.toolCatalogHandoff !== true && !fresh,
      );
      // The turn the session decision reads: the moved session under the new
      // account when it came along, otherwise the latest turn as it stands.
      const previous = fresh ? undefined : (accountMove.session ?? latest);
      const catalogChanged =
        previous?.resumeCursor !== undefined &&
        String(previous.authority.providerInstanceId) ===
          String(command.authority.providerInstanceId) &&
        driver.toolCatalogContinuation?.({
          resumeCursor: previous.resumeCursor,
          tools: preparedTools.available?.definitions ?? [],
        }) === "handoff-required";
      if (catalogChanged && command.toolCatalogHandoff !== true) {
        throw this.#failure(
          "tools-changed",
          "The saved session has different tools. Choose Continue with updated tools to start a fresh session with the conversation handed over as text. Your draft and saved conversation are preserved.",
        );
      }
      if (command.toolCatalogHandoff === true && isRoutineHostScope(authenticatedWindowId)) {
        throw this.#failure(
          "unauthorized",
          "Only a person can choose to replace a native session's tools.",
        );
      }
      // A summary a rule prepared in the background after an earlier turn is
      // committed now, before the session decision reads it, when the part it
      // summarized is unchanged; otherwise it is discarded. One still being
      // written is left alone: this message never waits for it.
      this.#contextHarness?.usePreparedCompaction(
        decodeContextSubjectRef({
          aggregateType: "thread.folder",
          aggregateId: String(command.threadId),
        }),
        {
          conversation: () => this.sessionCompactionConversation(command.threadId),
          providerInstanceId: command.authority.providerInstanceId,
          modelId: command.authority.modelId,
        },
      );
      const sessionDecision = decideConversationSession({
        recipient: {
          providerInstanceId: String(command.authority.providerInstanceId),
          owner: nativeConversation ? "runtime" : resumableHost ? "host-resumable" : "host",
        },
        ...(previous === undefined
          ? {}
          : {
              previous: {
                ...(command.toolCatalogHandoff === true &&
                driver.toolCatalogContinuation !== undefined &&
                previous.authority.bindingRevisionId === command.authority.bindingRevisionId &&
                previous.authority.workingDirectory === command.authority.workingDirectory
                  ? { toolCatalogHandoff: true }
                  : {}),
                providerInstanceId: String(previous.authority.providerInstanceId),
                continuable:
                  previous.providerSessionId !== undefined &&
                  previous.resumeCursor !== undefined &&
                  (resumableHost
                    ? // A harness session resumes on the model it was opened
                      // with, and is taken up only as it stands: after a turn
                      // that ended cleanly, was cancelled, or was cut off by a
                      // restart, and before any host compaction it would not read.
                      previous.authority.modelId === command.authority.modelId &&
                      (previous.status === "completed" ||
                        previous.status === "cancelled" ||
                        (previous.status === "failed" &&
                          previous.failure?.category === "interrupted")) &&
                      this.#contextHarness?.hostCompactedSince(
                        decodeContextSubjectRef({
                          aggregateType: "thread.folder",
                          aggregateId: String(command.threadId),
                        }),
                        previous.updatedAt,
                      ) !== true
                    : previous.authority.modelId === command.authority.modelId ||
                      this.#supportsModelSwitch?.(command.authority.providerInstanceId) === true) &&
                  previous.authority.bindingRevisionId === command.authority.bindingRevisionId &&
                  previous.authority.workingDirectory === command.authority.workingDirectory,
                ...(this.#projection.rewoundSinceLatest(command.threadId) ? { rewound: true } : {}),
                // A same-provider model swap the provider cannot carry on starts
                // a fresh session with a handoff instead of refusing the turn.
                ...(previous.authority.modelId !== command.authority.modelId &&
                this.#supportsModelSwitch?.(command.authority.providerInstanceId) !== true
                  ? { modelSwitchHandoff: true }
                  : {}),
                // The session cursor is recorded when the session starts, before
                // the provider is sent anything, so a turn that carried a
                // handoff and did not complete may never have delivered it.
                // A carried session holds the whole conversation, so a turn
                // that took one up and did not complete left nothing undelivered.
                ...(previous.handoff !== undefined &&
                previous.status !== "completed" &&
                previous.handoff.reason !== "account-move"
                  ? {
                      undeliveredHandoff:
                        previous.handoff.reason === "fork" ? "branch" : previous.handoff.reason,
                    }
                  : // A restart that cut the turn off before its session recorded a
                    // cursor left no session of the provider's to resume, so the
                    // conversation goes to a fresh one as text.
                    previous.failure?.category === "interrupted" &&
                      previous.resumeCursor === undefined
                    ? { undeliveredHandoff: "provider-switch" as const }
                    : {}),
              },
            }),
        // A fork whose turns are all carried copies has no session of its own:
        // those turns ran in the source.
        ...(previous?.carriedFrom !== undefined ? { branchWithoutSession: true } : {}),
        handoff: "allowed",
      });
      if (sessionDecision.kind === "refuse") {
        throw this.#failure(
          "unavailable",
          "The current provider, model and folder cannot resume this thread’s session. Its history is preserved.",
        );
      }
      let continuing: Pick<FolderTurnState, "providerSessionId" | "resumeCursor"> | undefined =
        sessionDecision.kind === "continue-session" ? previous : undefined;
      // A thread started from a session begun outside Octant resumes it on
      // its first turn, only on the provider, model, binding and folder it
      // was adopted under; the provider's exact-resume checks still apply.
      // A thread a rewind emptied also has no turn, but its adopted session
      // still holds the removed turns: it is not resumed, and the thread
      // starts again in a fresh session, as a checkout thread rewound to its
      // first message does.
      const adopted =
        previous === undefined && !fresh && !this.#projection.rewoundSinceLatest(command.threadId)
          ? thread?.adoptedSession
          : undefined;
      if (adopted !== undefined) {
        if (
          String(adopted.providerInstanceId) !== String(command.authority.providerInstanceId) ||
          String(adopted.modelId) !== String(command.authority.modelId) ||
          String(adopted.bindingRevisionId) !== String(command.authority.bindingRevisionId) ||
          adopted.workingDirectory !== command.authority.workingDirectory ||
          String(adopted.workingFolderId ?? "") !== String(command.authority.workingFolderId ?? "")
        ) {
          throw this.#failure(
            "stale",
            "This thread continues a session started outside Octant under another provider, model or folder. Change it back, or start a new thread.",
          );
        }
        continuing = {
          providerSessionId: adopted.providerSessionId,
          resumeCursor: adopted.resumeCursor,
        };
      }
      if (sessionDecision.kind === "new-session-with-handoff" && thread === undefined) {
        // Without the thread there is no conversation to read, and a session
        // started anyway would answer as if it had never been given one.
        throw this.#failure(
          "unavailable",
          conversationHandoffRefusalMessage("thread-unavailable", "switch"),
        );
      }
      let handoff =
        sessionDecision.kind === "new-session-with-handoff" &&
        previous !== undefined &&
        thread !== undefined
          ? this.#selectConversationHandoff(
              thread,
              previous,
              sessionDecision.reason,
              accountMove.textCause,
            )
          : undefined;
      const inputHandoff =
        handoff ??
        (sessionDecision.kind === "host-rebuild" &&
        this.#projection
          .listForThread(command.threadId)
          .some((turn) => (turn.attachments?.length ?? 0) > 0) &&
        previous !== undefined &&
        thread !== undefined &&
        (previous.authority.providerInstanceId !== command.authority.providerInstanceId ||
          previous.authority.modelId !== command.authority.modelId ||
          previous.carriedFrom !== undefined ||
          this.#projection.rewoundSinceLatest(command.threadId))
          ? this.#selectConversationHandoff(
              thread,
              previous,
              previous.carriedFrom !== undefined
                ? "branch"
                : this.#projection.rewoundSinceLatest(command.threadId)
                  ? "rewind"
                  : "provider-switch",
            )
          : undefined);
      let inputReceipt: ConversationInputReceipt | undefined;
      let inputsCurrent: (() => boolean) | undefined;
      const inputOnlyBlocks: ProviderContextBlock[] = [];
      if (inputHandoff !== undefined) {
        const transfer = this.#conversationInputTransfer;
        const previousReceipt =
          previous?.carriedFrom === undefined &&
          previous?.status !== "completed" &&
          previous?.inputReceipt?.purpose === inputHandoff.record.reason
            ? previous.inputReceipt
            : undefined;
        if (
          transfer === undefined &&
          ((inputHandoff.selection.inputs?.length ?? 0) > 0 ||
            inputHandoff.selection.inputUnavailable === true ||
            previousReceipt !== undefined)
        )
          throw this.#failure(
            "unavailable",
            "Original source inputs cannot be transferred on this host. Nothing was sent.",
          );
        const prepared = await transfer?.prepare({
          owner: {
            mode: THREAD_ROUTE.folder,
            threadId: String(command.threadId),
            projectId: String(command.authority.projectId),
          },
          purpose: inputHandoff.record.reason,
          selection: inputHandoff.selection,
          ...(previousReceipt === undefined ? {} : { previous: previousReceipt }),
          ...(command.contextInputPolicy === undefined
            ? {}
            : { policy: command.contextInputPolicy }),
          target: {
            providerInstanceId: String(command.authority.providerInstanceId),
            modelId: String(command.authority.modelId),
          },
          current: () => options?.admissionCurrent?.("admission") !== false,
        });
        if (prepared?.status === "refused") throw this.#failure("unavailable", prepared.message);
        if (prepared?.status === "ready" && prepared.receipt !== undefined) {
          inputsCurrent = prepared.inputsCurrent;
          attachmentInputs = [...attachmentInputs, ...prepared.attachments];
          inputReceipt = prepared.receipt;
          if (handoff === undefined)
            inputOnlyBlocks.push(conversationInputReceiptBlock(prepared.manifest));
          else
            handoff = {
              ...handoff,
              blocks: [...handoff.blocks, conversationInputReceiptBlock(prepared.manifest)],
              record: {
                ...handoff.record,
                inputReceipt: prepared.receipt,
                omissions: {
                  ...handoff.record.omissions,
                  attachments: Math.max(
                    0,
                    handoff.record.omissions.attachments - prepared.receipt.included,
                  ),
                },
              },
            };
        }
      }

      const harnessContext =
        thread === undefined
          ? []
          : (this.#nativeHarness?.contextFor({
              threadId: String(thread.id),
              mode: THREAD_ROUTE.folder,
              providerInstanceId: thread.providerInstanceId,
              modelId: thread.modelId,
              projectId: thread.projectId,
            }) ?? []);
      // A continued harness session already holds the earlier turns, but they
      // are still planned: the plan is what a requested compaction summarizes
      // from and what decides whether the conversation still fits. Only the
      // send leaves them out (see `sessionHolds`).
      const preparedFeedback =
        thread === undefined ||
        server !== undefined ||
        command.delivery !== undefined ||
        options?.limitRecovery === true ||
        options?.accessCeiling !== undefined ||
        options?.runLevel !== undefined
          ? undefined
          : this.#prepareProductFeedbackForTurn?.({
              windowId: authenticatedWindowId,
              threadId: String(command.threadId),
              operationId: String(command.turnId),
              supportsImages: this.#modelReadsImages(command.authority),
              current: () => options?.admissionCurrent?.("admission") !== false,
            });
      const issueContext = this.#issueContextContribution(command.threadId);
      const priorTranscript =
        nativeConversation || fresh
          ? []
          : this.#priorTranscriptContributions(command.threadId, issueContext.length === 0);
      // A sibling folder thread's messages reach this thread's next turn, as a
      // Checkout thread's do. Carrying marks the thread as having read outside
      // content before the text is returned. A failed read costs the turn its
      // messages, not the person their turn; the messages wait for the next.
      // A turn the runtime started sends nothing, so it carries none.
      const agentMessages =
        thread === undefined || options?.runtimeTurn === true
          ? []
          : await (
              this.#carryAgentMessages?.(String(command.threadId)) ?? Promise.resolve([])
            ).catch(() => []);
      // A turn the runtime started sends nothing, so it leaves the note for
      // the next turn that does.
      const restartNote =
        options?.runtimeTurn === true
          ? undefined
          : this.#restartCutOffNotes?.note(String(command.threadId));
      const restartNoteContribution: ReadonlyArray<FolderTurnContextContribution> =
        restartNote === undefined
          ? []
          : [
              {
                text: restartNote,
                sourceKind: "instruction",
                referenceId: `restart-cut-off-tasks:${String(command.threadId)}`,
                category: "octant-policy",
                posture: "required",
                block: { kind: "turn-instructions", text: restartNote },
              },
            ];
      const planCreatedAt = this.#clock();
      const planLeading = harnessContext.map((block, index): FolderTurnContextContribution => ({
        text: block.text,
        sourceKind: "instruction",
        referenceId: `native-harness:${index}`,
        category: "octant-policy",
        posture: "required",
        block,
      }));
      const contributionsBeforeMemory: ReadonlyArray<FolderTurnContextContribution> = [
        ...(preparedFeedback?.context === undefined
          ? []
          : [
              {
                text: preparedFeedback.context,
                sourceKind: "message" as const,
                referenceId: `product-feedback:${command.turnId}`,
                category: "workspace-context" as const,
                posture: "required" as const,
                block: { kind: "user-message" as const, text: preparedFeedback.context },
              },
            ]),
        ...skillContext.map((block, index): FolderTurnContextContribution => ({
          text: block.text,
          sourceKind: "instruction",
          referenceId: `selected-skill:${index}`,
          category: "workspace-context",
          posture: "required",
          block,
        })),
        ...octantInstructionsContributions(
          thread === undefined ? [] : (this.#octantInstructionBlocks?.({ thread }) ?? []),
        ),
        ...(() => {
          const roster =
            thread === undefined || options?.runtimeTurn === true
              ? undefined
              : this.#coordinatorContext?.(String(command.threadId));
          return roster === undefined
            ? []
            : [
                {
                  text: roster,
                  sourceKind: "instruction" as const,
                  referenceId: `work-coordinator-roster:${String(command.threadId)}`,
                  category: "octant-policy" as const,
                  posture: "required" as const,
                  block: { kind: "turn-instructions" as const, text: roster },
                },
              ];
        })(),
      ];
      const personMemoryFor = (startsFreshSession: boolean) =>
        personMemoryContributions(
          thread === undefined
            ? undefined
            : this.#personMemoryBlock?.({
                thread,
                windowId: authenticatedWindowId,
                startsFreshSession,
              }),
        );
      const personMemory = personMemoryFor(continuing === undefined);
      const contributionsAfterMemory: ReadonlyArray<FolderTurnContextContribution> = [
        ...(project === undefined
          ? []
          : projectMemoryContributions(this.#persistence.readProjectMemory?.(project.id))),
        ...(project === undefined ? [] : extraFolderContributions(project)),
        ...(project === undefined
          ? []
          : await this.#projectBriefContributions(
              project,
              command.threadId,
              previous === undefined,
            )),
        ...(isNativeHarnessDriverKind(driver.kind)
          ? await this.#repositoryInstructionsContributions({
              providerInstanceId: command.authority.providerInstanceId,
              modelId: command.authority.modelId,
              from:
                server === undefined
                  ? { kind: "host", workingFolder: projectRoot }
                  : server.instructionFiles === undefined
                    ? undefined
                    : { kind: "server", files: server.instructionFiles },
            })
          : []),
        // A server Project's folder is on another machine; its runtime reads it there.
        ...(project === undefined ||
        (thread !== undefined && this.#serverProjects?.holds(thread) === true)
          ? []
          : await this.#designSystemContributions(project, command.threadId)),
        ...priorTranscript,
        ...(handoff === undefined
          ? []
          : handoff.blocks.map((block, index): FolderTurnContextContribution => ({
              text: block.text,
              sourceKind: "message",
              referenceId: `conversation-handoff:${command.threadId}:${index}`,
              category: "conversation",
              posture: "required",
              block,
            }))),
        ...inputOnlyBlocks.map((block, index): FolderTurnContextContribution => ({
          text: block.text,
          sourceKind: "message",
          referenceId: `conversation-inputs:${command.threadId}:${index}`,
          category: "conversation",
          posture: "required",
          block,
        })),

        ...(await this.#sideChatReturnContributions(
          command.threadId,
          command.sideChatReturns,
          authenticatedWindowId,
        )),
        ...threadMentionContext,
        ...(await this.#fileMentionContributions(
          command.fileMentionPaths,
          authenticatedWindowId,
          command.threadId,
        )),
        ...issueContext,
        ...restartNoteContribution,
        ...agentMessages.map((message): FolderTurnContextContribution => ({
          text: message.text,
          sourceKind: "message",
          referenceId: `agent-message:${message.messageId}`,
          category: "workspace-context",
          posture: "required",
          block: { kind: "user-message", text: message.text },
        })),
        ...(externalData === undefined
          ? []
          : [
              {
                text: externalData.content.text,
                sourceKind: "message" as const,
                referenceId: externalData.referenceId,
                category: "workspace-context" as const,
                posture: "required" as const,
                block: { kind: "user-message" as const, text: externalData.content.text },
              },
            ]),
        ...describedTexts.map((text, index): FolderTurnContextContribution => ({
          text,
          sourceKind: "message",
          referenceId: `described-image:${command.turnId}:${index}`,
          category: "workspace-context",
          posture: "required",
          block: { kind: "user-message", text },
        })),
        {
          text: command.prompt,
          sourceKind: "message",
          referenceId: `prompt:${command.turnId}`,
          category: "current-request",
          posture: "required",
          block: { kind: "user-message", text: command.prompt },
        },
      ];
      const planWith = (memory: ReadonlyArray<FolderTurnContextContribution>) =>
        planFolderTurnContext({
          threadId: command.threadId,
          providerInstanceId: command.authority.providerInstanceId,
          modelId: command.authority.modelId,
          uuid: this.#uuid,
          createdAt: planCreatedAt,
          safeInputBudget: this.#safeInputBudgetTokens,
          leading: planLeading,
          contributions: [...contributionsBeforeMemory, ...memory, ...contributionsAfterMemory],
        });
      let planned = planWith(personMemory);
      if (planned.kind === "blocked") {
        throw this.#failure("invalid", planned.message);
      }
      // A plan that leaves earlier turns out to fit cannot be met by the
      // continued session, which would carry them all and drop older exchanges
      // on its own. The host rebuilds the history in a fresh session instead,
      // so what the model reads is what the plan journals.
      if (
        resumableHost &&
        continuing !== undefined &&
        planned.manifest.entries.some(
          (entry) =>
            entry.category === "conversation" &&
            (entry.state === "omitted" || entry.state === "truncated"),
        )
      ) {
        continuing = undefined;
        // The block was cut for the continuation. The rebuilt session starts
        // from a cut of its own, so the block is built again, once, and the
        // plan with it; the next continuation keeps this cut.
        planned = planWith(personMemoryFor(true));
        if (planned.kind === "blocked") {
          throw this.#failure("invalid", planned.message);
        }
      }
      const resumeCursor = continuing?.resumeCursor;
      // The runtime's own turn opens in the session the last turn left, or
      // not at all: a fresh session has no turn of the runtime's to attach.
      if (
        options?.runtimeTurn === true &&
        (continuing?.providerSessionId === undefined || resumeCursor === undefined)
      ) {
        throw this.#failure("stale", "The runtime's own turn has no session to open in.");
      }
      const providerSessionId =
        continuing?.providerSessionId ?? decodeProviderSessionId(this.#uuid());
      // Blocks of the earlier turns the continued session already holds; sending
      // them again would duplicate every earlier message inside the session.
      const sessionHolds = new Set<ProviderContextBlock>(
        resumableHost && continuing !== undefined ? priorTranscript.map((item) => item.block) : [],
      );

      // The turn journals on its own aggregate, so a Done mark committed while
      // the turn was prepared raises no version conflict. Reread the thread
      // last: nothing after this awaits before the acceptance is journaled.
      const markedWhilePreparing =
        thread !== undefined &&
        (await this.#threads.read(authenticatedWindowId, command.threadId))?.completionConfirmed ===
          true;

      // Preparation awaits filesystem and provider context; recheck the journal before admission.
      const afterPreparation = this.#priorTurn(command, authenticatedWindowId, externalInput);
      if (afterPreparation !== undefined) return afterPreparation;
      // Even a turn that has already finished changes the transcript and
      // session this request was prepared against. Exact retries won above.
      const tail = this.#projection.latestForThread(command.threadId);
      if (tail?.requestId !== latest?.requestId || tail?.version !== latest?.version)
        throw this.#failure("stale", "This thread changed while the turn was being prepared.");

      // Context and attachment reads can outlive the host's queue admission.
      if (!connectorHistoryCurrent())
        throw this.#failure("unauthorized", CONNECTOR_HISTORY_HANDOFF_REFUSAL);
      if (markedWhilePreparing || options?.admissionCurrent?.("admission") === false) {
        if (markedWhilePreparing) {
          throw this.#failure("invalid", FOLDER_THREAD_MARKED_DONE_TURN_REFUSAL);
        }
        throw this.#failure("unauthorized", "Turn admission is no longer current.");
      }
      // The extensions were resolved while the turn was prepared, and the person may have
      // changed their trust or enablement since. A claimed turn is refused here, beside
      // the caller's own check with nothing awaited between, rather than sent on stale material.
      if (options?.recordAuthorityRefusal !== undefined && extensionsStillEffective?.() === false) {
        options.recordAuthorityRefusal();
        throw this.#failure(
          "unauthorized",
          "A selected extension is no longer installed, trusted and enabled.",
        );
      }

      // From this check through spend admission and journal append there is
      // no await. A competing turn cannot claim the first send in between.
      this.#requireFirstTurn(command, thread);

      // Octant Harness turned off while the turn was prepared refuses it here,
      // as a drain does, so what the turn carries stays owed to the thread.
      const harnessOffNow =
        thread === undefined ? undefined : harnessOffRefusal(this.#persistence, provider);
      if (harnessOffNow !== undefined) {
        return {
          kind: "draining",
          failure: decodeFolderTurnFailure({ category: "unavailable", message: harnessOffNow }),
        };
      }

      // A drain that began while the turn was prepared refuses it here; from
      // here the drain counts it, before its provider reports a start.
      const acceptance =
        thread === undefined
          ? undefined
          : this.#nativeHarness?.acceptTurn?.({
              threadId: String(thread.id),
              mode: THREAD_ROUTE.folder,
              providerInstanceId: thread.providerInstanceId,
              modelId: thread.modelId,
              projectId: thread.projectId,
            });
      if (acceptance?.status === "refused") {
        return {
          kind: "draining",
          failure: decodeFolderTurnFailure({
            category: "unavailable",
            message: acceptance.message,
          }),
        };
      }
      // A turn that ends before its launch (a spend refusal, a failed journal
      // write) never reports an end, so it stops counting here.
      if (acceptance?.status === "accepted") releaseDrain = acceptance.release;

      const spendReservationId = decodeSpendCeilingReservationId(this.#uuid());
      const spendAdmission = this.#spendCeiling?.admit({
        reservationId: spendReservationId,
        threadId: String(command.threadId),
        threadType: "thread.folder",
        projectId: String(command.authority.projectId),
        turnUpperBoundTokens: this.#safeInputBudgetTokens,
      });
      if (spendAdmission?.status === "refused") {
        // Journaled by the caller before Work answers, so a crash after this
        // reads as the refusal and never as a turn that may have been sent.
        options?.recordSpendRefusal?.();
        throw new FolderTurnServiceError(
          decodeFolderTurnFailure({
            category: "unavailable",
            message: spendAdmission.refusal.message,
            cause: "spend-ceiling",
          }),
        );
      }
      if (spendAdmission !== undefined) {
        this.#spendReservations.set(String(command.requestId), spendReservationId);
      }

      try {
        if (!this.#markSideTaskReports(command))
          throw this.#failure("unavailable", SIDE_TASK_REPORT_MARK_REFUSAL);
        if (
          !markHelperQuestionsRead(
            command.delivery,
            String(command.threadId),
            this.#helperQuestions,
          )
        )
          throw this.#failure("unavailable", HELPER_QUESTION_MARK_REFUSAL);
        // A subagent's result that lands ends a snooze too; the others keep it.
        if (thread !== undefined && agentResult) this.#onTurnRequested?.(thread.id);
        else if (thread !== undefined && reportsBack) this.#onReportAdmitted?.(thread.id);
        this.#append(
          command.requestId,
          0,
          "thread.folder.turn-accepted@1",
          {
            kind: "turn-accepted",
            ...(command.toolCatalogHandoff === undefined
              ? {}
              : { toolCatalogHandoff: command.toolCatalogHandoff }),
            ...(fresh ? { freshContext: true } : {}),
            requestId: command.requestId,
            threadId: command.threadId,
            turnId: command.turnId,
            projectId: command.authority.projectId,
            authority: command.authority,
            providerSessionId,
            ...(resumeCursor === undefined ? {} : { resumeCursor }),
            ...(handoff !== undefined
              ? { handoff: handoff.record }
              : accountMove.record !== undefined && continuing === accountMove.session
                ? { handoff: accountMove.record }
                : {}),
            ...(inputReceipt === undefined ? {} : { inputReceipt }),
            ...(externalInput === undefined ? {} : { externalInput }),
            prompt: command.prompt,
            ...(command.sideChatReturns === undefined
              ? {}
              : { sideChatReturns: command.sideChatReturns }),
            ...(command.threadMentionIds === undefined || command.threadMentionIds.length === 0
              ? {}
              : { threadMentionIds: command.threadMentionIds }),
            ...(command.delivery === undefined ? recordedTrackerMentions(command.prompt) : {}),
            ...(starting.attachments.length === 0 ? {} : { attachments: starting.attachments }),
            ...(describedImages === undefined ? {} : { describedImages }),
            ...(command.extensionSelections === undefined ||
            command.extensionSelections.length === 0
              ? {}
              : { extensionSelections: command.extensionSelections }),
            capabilities: folderTurnCapabilityFacts(turnAccess),
            // Only for a turn held apart from its thread (a routine's own
            // level, a ceiling that moved it off the thread's) or a usage-limit
            // continuation of one: its continuation keeps what was chosen for
            // it, and any other follows its thread, as the next turn would.
            ...(turnAccess !== (thread?.access ?? DEFAULT_FOLDER_THREAD_ACCESS) ||
            (options?.limitRecovery === true && options.accessCeiling !== undefined)
              ? { access: turnAccess }
              : {}),
            ...(command.delivery === undefined ? {} : { delivery: command.delivery }),
            ...(sender === undefined ? {} : { sender }),
            acceptedAt,
          },
          isRoutineHostScope(authenticatedWindowId) ? "system" : "local-user",
        );
      } catch (error) {
        this.#settleSpendReservation(command.requestId);
        if (error instanceof ConcurrencyConflict) {
          const duplicate = this.#projection.lookup(command.requestId);
          if (duplicate !== undefined)
            return this.#lookupMatching(command, duplicate, externalInput);
          throw this.#failure("stale", "Turn already exists.");
        }
        throw this.#mapFailure(error);
      }
      const controller = new AbortController();
      // A matching retry can arrive during sandbox preparation. Give it the
      // same dispatch signal as the original caller as soon as we own the turn.
      const dispatch = options?.waitForDispatch ? Promise.withResolvers<void>() : undefined;
      const owner = { controller, dispatchedOrSettled: dispatch?.promise };
      this.#turns.accept(command.threadId, command.requestId, owner);
      let folderWatch: ReturnType<typeof setInterval> | undefined;
      releaseTurn = () => {
        clearInterval(folderWatch);
        this.#turns.release(command.threadId, command.requestId, owner);
        // An early stop or launch failure never reaches onSendAdmitted.
        dispatch?.resolve();
        this.#settleSpendReservation(command.requestId);
      };
      this.#consumeIssueContextFramed?.(String(command.threadId));
      // Admitted: the note is this turn's. A refused admission keeps it.
      if (restartNote !== undefined) this.#restartCutOffNotes?.delivered(String(command.threadId));
      // After the turn, before its run: a turn with no mark is not the
      // person's words, so a failed or missing mark is the safe side.
      if (options?.typedByPerson === true && command.delivery === undefined) {
        this.#markTurnTyped?.({
          threadId: String(command.threadId),
          projectId: String(command.authority.projectId),
          turnId: String(command.turnId),
        });
      }

      const accepted = this.#projection.lookup(command.requestId);
      if (accepted === undefined)
        throw this.#failure("unavailable", "The accepted turn could not be loaded.");
      if (
        command.delivery === undefined &&
        !isRoutineHostScope(authenticatedWindowId) &&
        options?.runtimeTurn !== true &&
        externalInput === undefined &&
        resumeCursor === undefined &&
        handoff === undefined &&
        this.#projection.listForThread(command.threadId).length === 1
      ) {
        void this.#nativeHarness?.titleFirstTurn?.(
          THREAD_ROUTE.folder,
          String(command.threadId),
          command.prompt,
        );
      }
      if (starting.attachments.length > 0) {
        this.#attachments?.release(
          command.threadId,
          starting.attachments.map((attachment) => attachment.attachmentId),
        );
      }

      const selectedRoot =
        project === undefined
          ? undefined
          : approvedWorkingFolderRoot(project, command.authority.workingFolderId);
      const physicalCurrent =
        selectedRoot === undefined
          ? undefined
          : this.#workingDirectories.current?.(selectedRoot, projectRoot);
      const folderCurrent = () => {
        try {
          if (command.authority.workingFolderId === undefined || project === undefined) return true;
          const latest = this.#persistence.readProject(project.id);
          return (
            latest?.type === THREAD_ROUTE.folder &&
            latest.lifecycle === "active" &&
            approvedWorkingFolderRoot(latest, command.authority.workingFolderId) === selectedRoot &&
            physicalCurrent?.() !== false
          );
        } catch {
          return false;
        }
      };
      folderWatch =
        command.authority.workingFolderId === undefined
          ? undefined
          : setInterval(() => {
              if (!folderCurrent())
                controller.abort("Working folder is unavailable; nothing is redirected.");
            }, 250);
      // Made before the runtime launches, so its sandbox binds it even when
      // this turn carries no file and a later one reuses the runtime. A server
      // thread's runtime is on its server, where this folder is not.
      const attachmentsFolder =
        server === undefined ? this.#attachments?.threadFolder(command.threadId) : undefined;
      const runtimeScratch =
        server === undefined
          ? await this.#runtimeScratch?.forLaunch({
              mode: THREAD_ROUTE.folder,
              threadId: String(command.threadId),
            })
          : undefined;
      // Stop can arrive while the host prepares the sandbox. Never replace a
      // journaled cancellation with a fresh "running" entry after that await.
      if (controller.signal.aborted) {
        this.#failTurn(command, {
          category: "unavailable",
          message: "The working folder is unavailable.",
        });
        return decodeFolderTurnLookupResult({
          kind: "accepted",
          turn: this.#projection.lookup(command.requestId),
        });
      }
      const hookRound =
        options?.projectHookRound ?? (isRoutineHostScope(authenticatedWindowId) ? undefined : 0);
      const hookRoot = project?.binding.canonicalRoot;
      const hookRootCurrent =
        this.#onProjectHookTurnSettled === undefined ||
        project?.type !== THREAD_ROUTE.folder ||
        !project.hooks?.some((hook) => hook.enabled && hook.event === "after-turn") ||
        hookRoot === undefined
          ? undefined
          : this.#workingDirectories.current?.(hookRoot, hookRoot);
      const launch = this.#runTurn({
        onSendAdmitted: dispatch?.resolve,
        command,
        ...(thread === undefined ? {} : { thread }),
        ...(thread === undefined ? {} : { access: turnAccess }),
        ...(thread?.fullAccessSandbox === true ? { fullAccessSandbox: true } : {}),
        windowId: authenticatedWindowId,
        providerSessionId,
        ...(resumeCursor === undefined ? {} : { resumeCursor }),
        projectRoot,
        projectCanonicalRoot: project?.binding.canonicalRoot ?? projectRoot,
        ...(project === undefined ? {} : { project }),
        extraFolders,
        // A server thread's runtime runs on its server, where this host's
        // attachments folder is not.
        ...(attachmentsFolder === undefined ? {} : { attachmentsFolder }),
        ...(runtimeScratch === undefined ? {} : { runtimeScratch }),
        ...(server === undefined ? {} : { serverTools: server.tools }),
        driver,
        preparedTools,
        attachedMcpServers,
        attachments: attachmentInputs,
        ...(preparedFeedback === undefined ? {} : { preparedProductFeedback: preparedFeedback }),
        contextPlan: planned,
        mentioned,
        sessionHolds,
        agentMessageIds: agentMessages.map((message) => message.messageId),
        ...(options?.runtimeTurn === true ? { runtimeTurn: true as const } : {}),
        admissionCurrent: () =>
          folderCurrent() &&
          options?.admissionCurrent?.("preparation") !== false &&
          inputsCurrent?.() !== false &&
          connectorHistoryCurrent(),
        ...(options?.admissionCurrent === undefined
          ? {}
          : { callerAdmissionCurrent: () => options.admissionCurrent?.("preparation") !== false }),
        ...(options?.routineRun === undefined ? {} : { routineRun: options.routineRun }),
        signal: controller.signal,
      });
      const finish = () => {
        const endedInPlan = this.#runningAccess.get(String(command.threadId))?.access === "plan";
        if (
          this.#runningAccess.get(String(command.threadId))?.requestId === String(command.requestId)
        ) {
          this.#runningAccess.delete(String(command.threadId));
        }
        releaseDrain?.();
        releaseTurn?.();
        this.#liveResponses.delete(String(command.requestId));
        this.#liveTasks.delete(String(command.requestId));
        this.#liveToolSteps.delete(String(command.requestId));
        this.#liveReasoningMs.delete(String(command.requestId));
        const settled = this.#projection.lookup(command.requestId);
        if (
          thread !== undefined &&
          hookRoot !== undefined &&
          hookRootCurrent !== undefined &&
          hookRound !== undefined &&
          options?.routineRun === undefined &&
          server === undefined &&
          turnAccess !== "plan" &&
          !endedInPlan &&
          !controller.signal.aborted &&
          settled?.wroteFiles !== undefined &&
          settled.wroteFiles.paths.length > 0
        ) {
          void this.#onProjectHookTurnSettled?.({
            windowId: authenticatedWindowId,
            thread,
            requestId: command.requestId,
            root: hookRoot,
            current: hookRootCurrent,
            round: hookRound,
          }).catch(() => undefined);
        }
        // Under Strict the host starts no turn of its own here: the thread
        // waits for the person's next message, as before plans continued.
        if (
          this.#planApprovedTurns.delete(String(command.requestId)) &&
          (this.#resolveStrict?.(String(command.threadId)) ?? true) === false
        ) {
          void this.#onPlanApproved?.(command.threadId).catch(() => undefined);
        }
      };
      // Once accepted, an unexpected launch or runtime rejection must also
      // end the journaled turn. Release ownership only after settling it.
      void launch
        .then(finish, async (error: unknown) => {
          try {
            await preparedTools.close();
            this.#failTurn(command, {
              category: "unavailable",
              message: "The turn stopped unexpectedly.",
            });
          } finally {
            finish();
          }
          throw error;
        })
        .catch((error: unknown) => {
          console.error("[folder-turns] A turn's settlement did not finish.", error);
        });
      toolsLaunched = true;
      return decodeFolderTurnLookupResult({ kind: "accepted", turn: this.#withLive(accepted) });
    } catch (error) {
      if (!toolsLaunched && releaseTurn !== undefined)
        this.#failTurn(command, {
          category: "unavailable",
          message: "Could not prepare this turn for launch.",
        });
      throw error;
    } finally {
      if (!toolsLaunched) {
        releaseDrain?.();
        releaseTurn?.();
        await preparedTools.close();
      }
    }
  }

  /**
   * Rewind the thread in place to just before one of its turns. Work takes no
   * file checkpoints, so only the conversation goes back; files stay as they
   * are. The removal is journaled before anything else, so the transcript, a
   * replay after a restart, and every later turn read the same kept turns,
   * and the next turn never takes up the session that held the removed ones.
   * The first removed turn's prompt comes back for the composer.
   */
  async rewindThread(
    authenticatedWindowId: WindowId,
    input: unknown,
  ): Promise<FolderThreadRewindResult> {
    this.#assertReady();
    const command = decodeRewindFolderThreadCommand(input);
    if (this.#moveHeld?.(command.threadId))
      throw this.#failure("unavailable", "This thread is moving or has moved to another computer.");
    const thread = await this.#threads.read(authenticatedWindowId, command.threadId);
    if (thread === undefined) {
      throw this.#failure("unauthorized", "Thread is unavailable for this window.");
    }
    const journaled = this.#projection.rewind(String(command.rewindId));
    if (journaled !== undefined) return this.#rewindResult(command, journaled.removedRequestIds);
    if (this.isTurnStarting(command.threadId) || this.isTurnActive(command.threadId)) {
      throw this.#failure("stale", WORK_REWIND_WHILE_TURN_RUNS);
    }
    const turns = this.#projection.listForThread(command.threadId);
    const from = turns.findIndex(
      (turn) => String(turn.requestId) === String(command.fromRequestId),
    );
    if (from === -1) {
      throw this.#failure(
        "invalid",
        "That message is no longer part of this thread's conversation.",
      );
    }
    const removed = turns.slice(from).map((turn) => turn.requestId);
    const [first, ...rest] = removed;
    if (first === undefined) {
      throw this.#failure(
        "invalid",
        "That message is no longer part of this thread's conversation.",
      );
    }
    if (removed.length > MAX_FOLDER_REWOUND_TURNS) {
      throw this.#failure(
        "invalid",
        "Rewinding this far removes more turns than one rewind can. Rewind to a later message.",
      );
    }
    try {
      this.#append(command.rewindId, 0, "thread.folder-rewound@1", {
        kind: "thread-rewound",
        rewindId: command.rewindId,
        threadId: command.threadId,
        fromRequestId: command.fromRequestId,
        removedRequestIds: [first, ...rest],
        rewoundAt: decodeTimestamp(this.#clock()),
      });
    } catch (error) {
      const retried = this.#projection.rewind(String(command.rewindId));
      if (error instanceof ConcurrencyConflict && retried !== undefined)
        return this.#rewindResult(command, retried.removedRequestIds);
      throw this.#mapFailure(error);
    }
    // Other panes and clients on this thread hold the removed turns until
    // they read the transcript again.
    this.#liveUpdates.invalidate(command.threadId);
    return this.#rewindResult(command, removed);
  }

  #rewindResult(
    command: ReturnType<typeof decodeRewindFolderThreadCommand>,
    removed: ReadonlyArray<FolderTurnRequestId>,
  ): FolderThreadRewindResult {
    const prompt = this.#projection.lookup(command.fromRequestId)?.prompt;
    if (prompt === undefined)
      throw this.#failure("unavailable", "The rewound turn could not be read.");
    return decodeFolderThreadRewindResult({
      kind: "thread-rewound",
      threadId: command.threadId,
      fromRequestId: command.fromRequestId,
      removedTurns: removed.length,
      prompt,
    });
  }

  async lookupFirstTurn(
    authenticatedWindowId: WindowId,
    requestIdInput: string,
  ): Promise<FolderTurnLookupResult> {
    this.#assertReady();
    const requestId = decodeFolderTurnRequestId(requestIdInput);
    const turn = this.#projection.lookup(requestId);
    if (turn === undefined) {
      return decodeFolderTurnLookupResult({
        kind: "not-created",
        requestId,
        message: "Turn was not created.",
      });
    }
    await this.#assertThreadAccess(authenticatedWindowId, turn.threadId, turn.projectId);
    return decodeFolderTurnLookupResult({ kind: "accepted", turn: this.#withLive(turn) });
  }

  /**
   * The turn a request id names, read from the turn projection with no
   * window and no access check: a host caller that owns the request (a
   * workflow step) reads its own turn whatever the thread's Project now
   * allows. A read that throws answers `read-failed`, never absence.
   */
  observeTurn(
    requestId: FolderTurnRequestId,
  ):
    | { readonly status: "found"; readonly turn: FolderTurnState }
    | { readonly status: "absent" }
    | { readonly status: "read-failed" } {
    try {
      this.#assertReady();
      const turn = this.#projection.lookup(requestId);
      return turn === undefined ? { status: "absent" } : { status: "found", turn };
    } catch {
      return { status: "read-failed" };
    }
  }

  async cancelFirstTurn(
    authenticatedWindowId: WindowId,
    input: unknown,
  ): Promise<FolderTurnCancelResult> {
    this.#assertReady();
    const command = decodeCancelFolderTurnCommand(input);
    const requested = this.#projection.lookup(command.requestId);
    if (requested === undefined) throw this.#failure("invalid", "Turn was not found.");
    await this.#assertThreadAccess(authenticatedWindowId, requested.threadId, requested.projectId);
    // The provider can finish while access is being checked. A late Stop
    // must never replace the terminal event with a cancellation.
    const turn = this.#projection.lookup(command.requestId);
    if (
      turn === undefined ||
      turn.threadId !== command.threadId ||
      turn.turnId !== command.turnId ||
      turn.projectId !== requested.projectId
    ) {
      throw this.#failure("invalid", "Turn identity does not match.");
    }
    if (turn.status === "completed" || turn.status === "cancelled" || turn.status === "failed") {
      return decodeFolderTurnCancelResult({
        kind: "turn-already-terminal",
        requestId: turn.requestId,
        threadId: turn.threadId,
        turnId: turn.turnId,
        status: turn.status,
      });
    }
    const requestKey = String(command.requestId);
    const controller = this.#turns.current(command.threadId, command.requestId)?.controller;
    if (command.kind === THREAD_COMMAND.folder.forceStopTurn) {
      if (
        controller === undefined ||
        !controller.signal.aborted ||
        this.#turnRuntime.canForceStop?.(requestKey) !== true ||
        this.#turnRuntime.forceStop === undefined
      )
        throw this.#failure(
          "invalid",
          "Only the exact stopped attempt of a supported runtime can be force-stopped.",
        );
      if (!(await this.#turnRuntime.forceStop(requestKey)))
        throw this.#failure("unavailable", "The owned runtime process could not be force-stopped.");
      const current = this.#projection.lookup(command.requestId);
      if (
        current !== undefined &&
        (current.status === "completed" ||
          current.status === "failed" ||
          current.status === "cancelled")
      )
        return decodeFolderTurnCancelResult({
          kind: "turn-already-terminal",
          requestId: current.requestId,
          threadId: current.threadId,
          turnId: current.turnId,
          status: current.status,
        });
    } else if (controller !== undefined && this.#turnRuntime.canForceStop?.(requestKey) === true) {
      controller.abort();
      return decodeFolderTurnCancelResult({
        kind: "stop-requested",
        requestId: turn.requestId,
        threadId: turn.threadId,
        turnId: turn.turnId,
        status: turn.status,
      });
    }
    controller?.abort();
    this.#settleSpendReservation(command.requestId);
    this.#persistUpdate(turn, {
      status: "cancelled",
      ...(turn.response === undefined ? {} : { response: turn.response }),
    });
    const cancelled = this.#projection.lookup(turn.requestId);
    if (cancelled !== undefined) this.#liveUpdates.settle(turn.threadId, cancelled);
    try {
      this.#onTurnCancelled?.(turn.threadId);
    } catch {
      // The turn is already recorded as cancelled; a listener's failure is its own.
    }
    return decodeFolderTurnCancelResult({
      kind: "turn-cancelled",
      requestId: turn.requestId,
      threadId: turn.threadId,
      turnId: turn.turnId,
      status: "cancelled",
    });
  }

  /**
   * Refuses a window that may not see this thread's record. An archived thread
   * opens to be read, so it answers here though `read`, which commands and
   * turns ask, holds active threads only.
   */
  async #assertRecordReadable(windowId: WindowId, threadId: ThreadId): Promise<void> {
    if ((await this.#threads.read(windowId, threadId)) !== undefined) return;
    const opened = await this.#threads.thread?.(windowId, String(threadId)).catch(() => undefined);
    if (opened?.lifecycle !== "archived") {
      throw this.#failure("unauthorized", "Thread is unavailable for this window.");
    }
  }

  async transcript(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
  ): Promise<FolderThreadTranscript> {
    this.#assertReady();
    await this.#assertRecordReadable(authenticatedWindowId, threadId);
    return decodeFolderThreadTranscript({
      threadId,
      turns: this.#readableTurns(threadId, -MAX_FOLDER_TRANSCRIPT_TURNS),
      liveCursor: this.#liveUpdates.head(threadId),
    });
  }

  /**
   * One page of the thread for a client that opens on its newest turns and
   * loads earlier ones on request. The page walks back from the newest turn,
   * or from just before `before`, until it holds `limit` turns or its encoded
   * turns would pass `FOLDER_TRANSCRIPT_WINDOW_BYTES`; it
   * always holds at least one turn when the thread has one. A `before` the
   * thread does not hold is `stale`: the client re-reads the newest page.
   */
  async transcriptWindow(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    request: FolderThreadTranscriptWindowRequest,
  ): Promise<FolderThreadTranscriptWindow> {
    this.#assertReady();
    await this.#assertRecordReadable(authenticatedWindowId, threadId);
    const all = this.#projection.listForThread(threadId);
    let end = all.length;
    if (request.before !== undefined) {
      const before = String(request.before);
      end = all.findIndex((turn) => String(turn.requestId) === before);
      if (end === -1) {
        throw this.#failure("stale", "That turn is no longer in this thread.");
      }
    }
    const withSender = this.#senderReader(threadId);
    const turns: FolderTurnState[] = [];
    let bytes = 0;
    let start = end;
    while (start > 0 && turns.length < request.limit) {
      const candidate = all[start - 1];
      if (candidate === undefined) break;
      const turn = withSender(this.#withLive(candidate));
      const size = Buffer.byteLength(JSON.stringify(turn), "utf8");
      if (turns.length > 0 && bytes + size > FOLDER_TRANSCRIPT_WINDOW_BYTES) break;
      bytes += size;
      turns.unshift(turn);
      start -= 1;
    }
    return decodeFolderThreadTranscriptWindow({
      version: 1,
      threadId,
      turns,
      liveCursor: this.#liveUpdates.head(threadId),
      hasEarlier: start > 0,
      hasLater: end < all.length,
      ...(request.before === undefined && this.#projection.rewoundSinceLatest(threadId)
        ? { rewoundSinceLatestTurn: true }
        : {}),
    });
  }

  /**
   * Every turn of the thread, oldest first, for host-side readers such as
   * export and mentions that must not stop at the transcript route's window.
   * It is not a route; it applies the same authority check as `transcript`.
   */
  async turns(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
  ): Promise<ReadonlyArray<FolderTurnState>> {
    this.#assertReady();
    const thread = await this.#threads.read(authenticatedWindowId, threadId);
    if (thread === undefined) {
      throw this.#failure("unauthorized", "Thread is unavailable for this window.");
    }
    return this.#readableTurns(threadId);
  }

  /**
   * Every turn of any non-deleted folder thread on this host, oldest first, for
   * local-owner host export only (including archived threads and threads in
   * archived Projects). Ordinary routes still call `transcript` or `turns`.
   */
  turnsForHostExport(threadId: ThreadId): ReadonlyArray<FolderTurnState> | undefined {
    this.#assertReady();
    const thread = this.#threads.readForHostExport?.(threadId);
    if (thread === undefined) return undefined;
    return this.#readableTurns(threadId);
  }

  async *subscribe(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    afterSequence: number,
    signal: AbortSignal,
  ): AsyncGenerator<FolderTurnStreamFrame> {
    this.#assertReady();
    await this.#assertRecordReadable(authenticatedWindowId, threadId);
    yield* this.#liveUpdates.subscribe({ threadId, afterSequence, signal });
  }

  closeLiveUpdates(): void {
    this.#liveUpdates.close();
  }

  /**
   * From now on a turn that fails is one the stopping host cut off by closing
   * its agent. Its record stays running, as a crash leaves it, so the next
   * start finds it cut off by the restart and continues it.
   */
  holdForShutdown(): void {
    this.#heldForShutdown = true;
  }

  /**
   * Octant Shield's decision on an approval a folder thread's own tools asked
   * for (the Octant Harness's), shown as a review row on its running turn.
   */
  recordShieldReview(
    review: Parameters<NonNullable<FolderTurnRuntimePort["recordShieldReview"]>>[0],
  ): void {
    this.#turnRuntime.recordShieldReview?.(review);
  }

  /**
   * A compaction of the thread's session ended. The thread's live feed carries
   * its receipt, or its failure, so a window waiting on it need not poll.
   */
  compactionSettled(threadId: ThreadId, compaction: ContextCompactionSettledRecord): void {
    this.#liveUpdates.settleCompaction(threadId, compaction);
  }

  /**
   * A message the person sent into a running turn. The live feed carries no
   * steered message, so every open view is told to read the transcript again;
   * that read holds the reply, tool steps and tasks streamed so far.
   */
  showSteeredMessage(record: ThreadMessageSteered): void {
    this.#projection.applySteeredMessage(record);
    this.#liveUpdates.invalidate(decodeThreadId(String(record.threadId)));
  }

  /** The live feed cursor for a thread; subscribe from here to read from now. */
  liveCursor(threadId: ThreadId): number {
    return this.#liveUpdates.head(threadId);
  }

  /**
   * The reply text an unsettled turn has streamed so far, for a host-side
   * reader that may see nothing else of the live turn, as a visitor link does.
   * It is not a route and applies no authority check of its own: the caller
   * must already be allowed to read the thread's messages.
   */
  liveReplyText(requestId: FolderTurnRequestId): string | undefined {
    const status = this.#projection.lookup(requestId)?.status;
    if (status === undefined || status === "completed" || status === "cancelled") return undefined;
    return this.#liveResponses.get(String(requestId));
  }

  /** The thread's turns as a reader gets them: live progress added, senders named. */
  #readableTurns(threadId: ThreadId, from = 0): ReadonlyArray<FolderTurnState> {
    const withSender = this.#senderReader(threadId);
    return this.#projection
      .listForThread(threadId)
      .slice(from)
      .map((turn) => withSender(this.#withLive(turn)));
  }

  /** Names who sent a follow-up turn journaled before a turn kept its sender. */
  #senderReader(threadId: ThreadId): (turn: FolderTurnState) => FolderTurnState {
    const older = this.#olderFollowUpSenders?.(String(threadId));
    return (turn) => {
      if (older === undefined || turn.sender !== undefined) return turn;
      const sender = older(String(turn.requestId), () => turn.prompt);
      return sender === undefined ? turn : { ...turn, sender };
    };
  }

  #withLive(turn: FolderTurnState): FolderTurnState {
    if (turn.status === "completed" || turn.status === "cancelled") return turn;
    // The live steps live only in this process until the turn settles; a window
    // that opens or reconnects mid-turn would otherwise miss the frame that
    // carried them, which no later frame replays.
    const liveStepsHeld = this.#liveToolSteps.get(String(turn.requestId));
    const liveSteps =
      liveStepsHeld === undefined ? undefined : withoutPublishedSnapshots(liveStepsHeld);
    const liveReasoningMs = this.#liveReasoningMs.get(String(turn.requestId));
    const liveTasks = this.#liveTasks.get(String(turn.requestId));
    const withSteps =
      (liveSteps === undefined || liveSteps.steps.length === 0) &&
      liveReasoningMs === undefined &&
      liveTasks === undefined
        ? turn
        : decodeFolderTurnState({
            ...turn,
            ...(liveSteps === undefined || liveSteps.steps.length === 0
              ? {}
              : {
                  toolSteps: liveSteps.steps,
                  ...(liveSteps.truncated ? { toolStepsTruncated: true } : {}),
                  ...(liveSteps.skipped === undefined
                    ? {}
                    : { toolStepsSkipped: liveSteps.skipped }),
                }),
            ...(liveReasoningMs === undefined ? {} : { reasoningMs: liveReasoningMs }),
            ...(liveTasks === undefined ? {} : { tasks: liveTasks }),
          });
    const live = this.#liveResponses.get(String(turn.requestId));
    if (live === undefined) return withSteps;
    return decodeFolderTurnState({
      ...withSteps,
      status: turn.status === "accepted" ? "running" : turn.status,
      response: live,
      transcript: [
        { role: "user", text: turn.prompt },
        { role: "assistant", text: live, status: "running" },
      ],
    });
  }

  /**
   * Ends the thread's running turn after the person approved its agent's ask
   * to plan first or to leave Plan, as Code does: Plan's read-only rule rests
   * on the tool set and sandbox profile a session launches with, so the new
   * level applies from the next turn and never inside the one that asked.
   * The turn is recorded as stopped, keeping the reply it gave.
   */
  endTurnForLevelChange(threadId: ThreadId): void {
    const running = this.#runningAccess.get(String(threadId));
    if (running === undefined) return;
    // A turn that ran in Plan ends here only because the person approved
    // leaving it; an approved ask to plan first ends a turn at another level.
    if (running.access === "plan") this.#planApprovedTurns.add(running.requestId);
    this.#turns.current(threadId, running.requestId)?.controller.abort();
  }

  /**
   * The thread's running turn entered Plan in place: its session's driver
   * now holds it to Plan, so every check that reads the running turn's level
   * reads Plan too. Narrowing only; nothing widens a running turn.
   */
  enteredPlanInPlace(threadId: ThreadId): void {
    const running = this.#runningAccess.get(String(threadId));
    if (running === undefined) return;
    const { fullAccessSandbox: _sandbox, ...rest } = running;
    this.#runningAccess.set(String(threadId), { ...rest, access: "plan" });
  }

  /** The access the thread's running turn holds; undefined when none runs. */
  runningTurnAccess(threadId: string): FolderThreadAccess | undefined {
    return this.#runningAccess.get(threadId)?.access;
  }

  async #runTurn(input: {
    readonly command: ReturnType<typeof decodeStartFolderThreadTurnCommand>;
    readonly thread?: ThreadWithFolderGrant;
    /** The thread's access, narrowed to ask-first when its caller held it. */
    readonly access?: FolderThreadAccess;
    /** The thread's sandbox choice at Full access when the turn starts. */
    readonly fullAccessSandbox?: boolean;
    readonly windowId: WindowId;
    readonly providerSessionId: ProviderSessionId;
    readonly resumeCursor?: ProviderResumeCursor;
    readonly projectRoot: string;
    /** The Project's bound root, where `STATUS.md` lives; the turn may run in a subfolder. */
    readonly projectCanonicalRoot: string;
    /**
     * The Project as admission read it, which `projectRoot` and
     * `extraFolders` came from; a kept session's terms are taken from it.
     */
    readonly project?: Project;
    /** The Project's extra folders, granted what the bound root is granted. */
    readonly extraFolders: ReadonlyArray<string>;
    /** The thread's attachments folder, read at every level and written at none. */
    readonly attachmentsFolder?: string;
    /** Where the thread's runtime keeps its own scratch. */
    readonly runtimeScratch?: ProviderRuntimeScratch;
    /**
     * A server folder thread's tools, all acting on the server. Its folder is a
     * path there, so nothing watches it here and no host tool is offered.
     */
    readonly serverTools?: AppManagedToolSet;
    readonly driver: ProviderDriver;
    readonly preparedTools: PreparedWorkTools;
    readonly attachedMcpServers?: ReadonlyArray<LiveTurnMcpServerAttachment>;
    readonly attachments: ReadonlyArray<ProviderAttachmentInput>;
    readonly preparedProductFeedback?: PreparedProductFeedbackTurn;
    readonly contextPlan: Extract<FolderTurnContextPlan, { readonly kind: "ok" }>;
    readonly mentioned: ReadonlyArray<ConnectorHistoryHandoffSource>;
    /**
     * Planned blocks a continued session already holds. They stay in the plan,
     * so the context meter, a requested compaction and the plan's own fit see
     * the whole conversation, and are left out of what is sent. Matched by
     * identity: every planning stage passes a contribution's block through
     * unchanged, and the context it sends names no entries.
     */
    readonly sessionHolds: ReadonlySet<ProviderContextBlock>;
    /** Agent messages this turn's context carries, confirmed delivered once sent. */
    readonly agentMessageIds: ReadonlyArray<string>;
    /** The runtime started this turn in the thread's kept session; see {@link FolderTurnStartOptions}. */
    readonly runtimeTurn?: true;
    readonly admissionCurrent?: () => boolean;
    /** The host caller's own check alone, which marks a refusal `admission-withdrawn`. */
    readonly callerAdmissionCurrent?: () => boolean;
    readonly onSendAdmitted: (() => void) | undefined;
    readonly routineRun?: AutomationRunReference;
    readonly signal: AbortSignal;
  }): Promise<void> {
    const current = this.#projection.lookup(input.command.requestId);
    if (current === undefined) return;
    // Restart recovery can continue a running turn. A detached start still
    // depends on its window until the runtime admits the send.
    if (input.onSendAdmitted === undefined) this.#persistUpdate(current, { status: "running" });

    const launchStrict = this.#resolveStrict?.(String(input.command.threadId)) ?? true;
    const windowsStrict = (this.#platform ?? process.platform) === "win32" && launchStrict;
    if (windowsStrict && input.preparedTools.available !== undefined)
      await input.preparedTools.close();
    const appManagedTools = input.preparedTools.available;
    const toolEffects = this.#nativeHarness?.toolEffects?.({
      threadId: String(input.command.threadId),
      turnId: String(input.command.requestId),
    });
    // Only a thread whose person chose the runtime's artifact tool is offered
    // it; every other thread of the account keeps Canvas and its launch keeps
    // every guard. A folder turn never runs in Plan: it runs at its thread's
    // level.
    const artifactToolName =
      input.thread?.documentDelivery === "native-artifacts"
        ? input.driver.nativeArtifactTool?.({
            mode: THREAD_ROUTE.folder,
            executionPolicy: folderAccessOf(input.access ?? DEFAULT_FOLDER_THREAD_ACCESS)
              .executionPolicy,
          })
        : undefined;
    const finalPlan = includeWorkToolDefinitions({
      plan: input.contextPlan,
      tools: appManagedTools?.definitions ?? [],
      ...(artifactToolName === undefined ? {} : { artifactToolName }),
      uuid: this.#uuid,
      safeInputBudget: this.#safeInputBudgetTokens,
    });
    if (finalPlan.kind === "blocked") {
      await input.preparedTools.close();
      this.#failTurn(input.command, {
        category: "invalid",
        message: finalPlan.message,
      });
      return;
    }
    const published =
      this.#contextHarness === undefined
        ? undefined
        : await observeWorkContext({
            service: this.#contextHarness,
            plan: finalPlan,
            driver: input.driver,
            model: this.#persistence.readProviderModel?.(
              finalPlan.manifest.providerInstanceId,
              finalPlan.manifest.modelId,
            ),
            displayLabel: input.thread?.title ?? "Thread",
            signal: input.signal,
          });
    const providerContext = (published?.context ?? finalPlan.context).filter(
      (block) => !input.sessionHolds.has(block),
    );
    // fs.watch can still have events queued at completion. Only opted-in,
    // local runs need the comparison, and launch admission is checked again
    // after this asynchronous read.
    const quietBaseline =
      input.routineRun?.quietWhenNothingToDo === true &&
      input.serverTools === undefined &&
      !input.signal.aborted &&
      input.admissionCurrent?.() !== false
        ? await this.#turnFileObserver?.snapshot(
            input.projectRoot,
            input.extraFolders,
            input.signal,
          )
        : undefined;
    let refusal: FolderTurnFailure | undefined;
    if (input.callerAdmissionCurrent?.() === false) {
      refusal = {
        category: "unauthorized",
        message: "Turn admission is no longer current.",
        cause: "admission-withdrawn",
      };
    } else if (input.admissionCurrent?.() === false) {
      refusal = { category: "unauthorized", message: "Turn admission is no longer current." };
    } else if (published?.snapshot.next.plan.blocked) {
      refusal = {
        category: "invalid",
        message:
          "The request exceeds the selected model’s context limit. Remove context or start a new thread.",
      };
    } else if (
      input.preparedProductFeedback?.context !== undefined &&
      !providerContext.some((block) => block.text === input.preparedProductFeedback?.context)
    ) {
      refusal = {
        category: "invalid",
        message:
          "Selected product notes could not fit this turn. Review the pending notes before sending again.",
      };
    } else if (
      !input.signal.aborted &&
      input.runtimeTurn !== true &&
      !retainMentionedConnectorHistory(
        this.#connectorHistory,
        String(input.command.threadId),
        input.mentioned,
        published?.snapshot.next ?? { manifest: finalPlan.manifest },
      )
    ) {
      refusal = { category: "unavailable", message: CONNECTOR_MENTION_RETENTION_REFUSAL };
    }
    if (input.signal.aborted || refusal !== undefined) {
      await input.preparedTools.close();
      // A host-side folder revocation can abort before the provider is
      // called. An explicit Stop has already settled its own cancellation.
      this.#failTurn(
        input.command,
        refusal ?? {
          category: "unavailable",
          message: "The working folder is unavailable.",
        },
      );
      return;
    }
    const harnessScope: NativeHarnessTurnScope | undefined =
      input.thread === undefined
        ? undefined
        : {
            threadId: String(input.thread.id),
            mode: THREAD_ROUTE.folder,
            providerInstanceId: input.thread.providerInstanceId,
            modelId: input.thread.modelId,
            projectId: input.thread.projectId,
          };
    if (harnessScope !== undefined)
      this.#nativeHarness?.turnStarted({
        ...harnessScope,
        sessionId: String(input.providerSessionId),
      });
    const prediction =
      harnessScope !== undefined &&
      input.runtimeTurn !== true &&
      input.routineRun === undefined &&
      !isRoutineHostScope(input.windowId)
        ? this.#nativeHarness?.predictionFor?.(harnessScope, input.signal)
        : undefined;
    let endedTurn: TurnEndSummary | undefined;
    // The turn is reconciled once, when it ends, with what it used in all.
    // Reconciling each report as it arrived recorded a Claude turn's per-call
    // reports again beside its final total. Per-request reports add up and a
    // whole-turn report replaces them, so a turn that failed or was cancelled
    // before its total arrived still counts every request it made.
    let turnUsage: TurnUsage | undefined;
    let usageFacts: WorkUsageFacts = {};
    let promptSent = false;
    let runOutcome: FolderTurnRuntimeOutcome | undefined;
    // The level this turn runs at, which a caller's ceiling may hold below
    // the thread's own: a routine's turn on a Full access thread keeps the
    // limit of the level it runs at.
    const toolStepLimit = threadToolStepLimit({
      fullAccess: input.access === "full-access",
      settings: this.#toolStepSettings(),
    });
    // Read as the turn launches, never carried from an earlier one: the
    // session starts with it, and the turn records what it kept.
    const strictKept = strictKeptForLaunch({
      strict: launchStrict,
      driverKind: input.driver.kind,
      executionPolicy: input.access === "full-access" ? "full-access" : "approval-gated",
      fullAccessSandbox: input.fullAccessSandbox,
      ...(this.#platform === undefined ? {} : { platform: this.#platform }),
    });
    // A session can be ready before send admission. Journal its details with
    // dispatch or an earlier stop, so a later message can still resume it.
    let pendingLaunch: FolderTurnLaunchDetails | undefined =
      input.onSendAdmitted === undefined ? undefined : { strictKept };
    if (pendingLaunch === undefined && strictKept !== undefined) {
      const launching = this.#projection.lookup(input.command.requestId);
      if (launching !== undefined)
        this.#persistUpdate(launching, { status: "running", strictKept });
    }
    const dispatchFeedback =
      input.onSendAdmitted === undefined ? undefined : input.preparedProductFeedback;
    let feedbackBudget: number | undefined;
    const recordDispatch = () => {
      const latest = this.#projection.lookup(input.command.requestId);
      if (input.signal.aborted || latest?.status !== "accepted") return false;
      const update = { status: "running" as const, ...pendingLaunch };
      if (dispatchFeedback !== undefined) {
        // A note must remain pending if its turn cannot reach the journal.
        // Keep both appends in the delivery transaction, and publish only
        // once the transaction has committed.
        let publish: (() => void) | undefined;
        const claim = dispatchFeedback.takeWithClaim?.(
          feedbackBudget,
          () =>
            this.#persistUpdate(latest, update, (apply) => {
              publish = apply;
            })
              ? { status: "accepted" }
              : { status: "refused" },
          () => publish?.(),
        );
        if (
          claim?.status !== "taken" ||
          this.#projection.lookup(latest.requestId)?.status !== "running"
        )
          return false;
      } else if (!this.#persistUpdate(latest, update)) return false;
      if (input.signal.aborted || sendAdmissionCurrent?.() === false) return false;
      pendingLaunch = undefined;
      input.onSendAdmitted?.();
      return true;
    };
    // The runtime checks admission once more just before its provider
    // request. A refusal there by the host caller's own check is still a
    // withdrawal before any provider request, so it carries that cause too.
    let withdrawnBeforeSend = false;
    const sendAdmissionCurrent =
      input.admissionCurrent === undefined
        ? undefined
        : () => {
            if (input.callerAdmissionCurrent?.() === false) {
              withdrawnBeforeSend = true;
              return false;
            }
            return input.admissionCurrent?.() !== false;
          };
    let observation: FolderTurnObservation | undefined;
    try {
      if (input.access !== undefined) {
        this.#runningAccess.set(String(input.command.threadId), {
          requestId: String(input.command.requestId),
          access: input.access,
          ...(input.fullAccessSandbox === true ? { fullAccessSandbox: true } : {}),
        });
      }
      const harnessAutoReviewEnabled = this.#resolveHarnessAutoReview(
        input.thread,
        input.access,
        launchStrict,
      );
      // Observe only the provider run. The runtime writes directly to disk.
      if (input.serverTools === undefined)
        observation = this.#turnFileObserver?.observe(input.projectRoot, input.extraFolders);
      const running = this.#turnRuntime.run({
        prediction,
        ...(pendingLaunch === undefined ? {} : { onSendAdmitted: recordDispatch }),
        ...(sendAdmissionCurrent === undefined ? {} : { admissionCurrent: sendAdmissionCurrent }),
        command: input.command,
        providerSessionId: input.providerSessionId,
        ...(input.runtimeTurn === true ? { runtimeTurn: true as const } : {}),
        // The Project the turn took its root and extra folders from: a folder
        // removed since is still in the session, so its terms must name it.
        ...sessionTermsOption(input.thread, input.project),
        ...(this.#outsideContentMarks === undefined
          ? {}
          : { outsideContentMarks: this.#outsideContentMarks }),
        ...(this.#forgeChanges === undefined ? {} : { forgeChanges: this.#forgeChanges }),
        ...(this.#nativeHarness?.observeRemoteCommand === undefined || harnessScope === undefined
          ? {}
          : {
              observeRemoteCommand: (event: ProviderRuntimeEvent) =>
                this.#nativeHarness?.observeRemoteCommand?.(
                  harnessScope.threadId,
                  harnessScope.projectId === undefined ? undefined : String(harnessScope.projectId),
                  event,
                ),
            }),
        ...(input.access === undefined ? {} : { access: input.access }),
        ...(harnessAutoReviewEnabled ? { harnessAutoReviewEnabled: true } : {}),
        ...(input.fullAccessSandbox === true ? { fullAccessSandbox: true } : {}),
        strict: launchStrict,
        ...(artifactToolName === undefined ? {} : { nativeArtifacts: true }),
        ...nativeSetupOption(
          sessionNativeSetup(
            {
              ...this.#persistence,
              readStrict: (threadId) => this.#resolveStrict?.(threadId) ?? true,
            },
            {
              providerInstanceId: input.command.authority.providerInstanceId,
              projectId: input.command.authority.projectId,
              threadId: String(input.command.threadId),
              mode: THREAD_ROUTE.folder,
              executionPolicy:
                input.access === "auto-accept-edits" ? "auto-accept-edits" : "approval-gated",
            },
          ),
        ),
        ...wakeupsOption(this.#wakeupsForThread?.(String(input.command.threadId))),
        ...backgroundSummarySpendOption(
          backgroundSummarySpend(
            this.#spendCeiling,
            {
              threadId: String(input.command.threadId),
              threadType: "thread.folder",
              projectId: String(input.command.authority.projectId),
              providerInstanceId: input.command.authority.providerInstanceId,
            },
            this.#uuid,
          ),
        ),
        ...(input.resumeCursor === undefined ? {} : { resumeCursor: input.resumeCursor }),
        ...(input.driver.conversationOwnership !== "provider" &&
        input.driver.conversationOwnership !== "host-resumable"
          ? {}
          : {
              onSessionReady: (handle: ProviderSessionHandle) => {
                const resumeCursor = handle.resumeCursor ?? input.resumeCursor;
                if (handle.sessionId !== input.providerSessionId || resumeCursor === undefined)
                  throw new Error("Provider did not return an exact resumable session.");
                if (pendingLaunch !== undefined) {
                  pendingLaunch = {
                    ...pendingLaunch,
                    resumeCursor: decodeProviderResumeCursor(resumeCursor),
                  };
                  return;
                }
                const latest = this.#projection.lookup(input.command.requestId);
                if (latest === undefined) throw new Error("Turn is unavailable.");
                this.#append(latest.requestId, latest.version, "thread.folder.turn-updated@1", {
                  kind: "turn-updated",
                  requestId: latest.requestId,
                  threadId: latest.threadId,
                  turnId: latest.turnId,
                  status: "running",
                  resumeCursor,
                  updatedAt: decodeTimestamp(this.#clock()),
                });
              },
            }),
        projectRoot: input.projectRoot,
        ...(input.extraFolders.length === 0 ? {} : { extraFolders: input.extraFolders }),
        ...(input.attachmentsFolder === undefined
          ? {}
          : { attachmentsFolder: input.attachmentsFolder }),
        ...(input.runtimeScratch === undefined ? {} : { runtimeScratch: input.runtimeScratch }),
        driver: input.driver,
        signal: input.signal,
        ...(input.thread?.modelOptionValues === undefined
          ? {}
          : { modelOptionValues: input.thread.modelOptionValues }),
        ...(appManagedTools === undefined ? {} : { appManagedTools }),
        ...(toolEffects === undefined ? {} : { toolEffects }),
        ...(input.attachments.length === 0 ? {} : { attachments: input.attachments }),
        ...(sendAdmissionCurrent === undefined ? {} : { admissionCurrent: sendAdmissionCurrent }),
        ...(input.preparedProductFeedback === undefined
          ? {}
          : {
              takeProductFeedback: (maxAttachments) => {
                if (dispatchFeedback !== undefined) {
                  feedbackBudget = maxAttachments;
                  return { attachments: dispatchFeedback.attachments };
                }
                const carried = input.preparedProductFeedback?.take(maxAttachments);
                if (
                  carried === undefined ||
                  carried.context !== input.preparedProductFeedback?.context
                )
                  throw new Error("Prepared product notes changed before delivery.");
                // The exact context already passed the ordinary required-context plan.
                return { attachments: carried.attachments };
              },
            }),
        ...(providerContext.length === 0 ? {} : { context: providerContext }),
        onDelta: (response) => {
          const projected = this.#projection.lookup(input.command.requestId);
          if (
            input.signal.aborted ||
            (projected?.status !== "accepted" && projected?.status !== "running")
          ) {
            return;
          }
          const previous = this.#liveResponses.get(String(input.command.requestId)) ?? "";
          this.#liveResponses.set(String(input.command.requestId), response);
          const delta = response.startsWith(previous) ? response.slice(previous.length) : response;
          this.#liveUpdates.appendResponse(input.command.threadId, input.command.requestId, delta);
        },
        onRetrying: (event) => {
          if (harnessScope !== undefined) {
            this.#nativeHarness?.noteRetry?.(harnessScope, {
              attempt: event.attempt,
              maxAttempts: event.maxAttempts,
              delayMs: event.delayMs,
              reason: event.reason,
              announcedAt: event.occurredAt,
            });
          }
          this.#liveUpdates.appendRetry(input.command.threadId, input.command.requestId, {
            attempt: event.attempt,
            maxAttempts: event.maxAttempts,
            delayMs: event.delayMs,
            reason: event.reason,
            announcedAt: event.occurredAt,
          });
        },
        onRetryCleared: () => {
          if (harnessScope !== undefined) this.#nativeHarness?.clearRetry?.(harnessScope);
          this.#liveUpdates.clearRetry(input.command.threadId, input.command.requestId);
        },
        onLoopNoticed: (notice) => {
          const latest = this.#projection.lookup(input.command.requestId);
          if (latest === undefined) return;
          try {
            this.#append(
              latest.requestId,
              latest.version,
              "thread.folder.turn-loop-noticed@1",
              {
                kind: "turn-loop-noticed",
                requestId: latest.requestId,
                threadId: latest.threadId,
                turnId: latest.turnId,
                toolName: notice.toolName,
                count: notice.count,
                occurredAt: notice.occurredAt,
              },
              "system",
            );
            this.#liveUpdates.appendLoopNotice(latest.threadId, latest.requestId, notice);
          } catch {
            // A failed notice write does not interrupt a running turn.
          }
        },
        onLoopStopped: (notice) => {
          const latest = this.#projection.lookup(input.command.requestId);
          if (latest === undefined) return;
          try {
            this.#append(
              latest.requestId,
              latest.version,
              "thread.folder.turn-loop-stopped@1",
              {
                kind: "turn-loop-stopped",
                requestId: latest.requestId,
                threadId: latest.threadId,
                turnId: latest.turnId,
                toolName: notice.toolName,
                count: notice.count,
                occurredAt: notice.occurredAt,
              },
              "system",
            );
            this.#liveUpdates.appendLoopNotice(latest.threadId, latest.requestId, notice);
          } catch {
            // Settlement still runs below.
          }
        },
        onStallNoticed: (notice) => {
          const latest = this.#projection.lookup(input.command.requestId);
          if (latest === undefined) return;
          try {
            this.#append(
              latest.requestId,
              latest.version,
              "thread.folder.turn-stall-noticed@1",
              {
                kind: "turn-stall-noticed",
                requestId: latest.requestId,
                threadId: latest.threadId,
                turnId: latest.turnId,
                idleMs: notice.idleMs,
                occurredAt: notice.occurredAt,
              },
              "system",
            );
            this.#liveUpdates.appendStallNotice(latest.threadId, latest.requestId, notice);
          } catch {
            // A failed notice write does not interrupt a running turn.
          }
        },
        ...(this.#onRequestSettled === undefined
          ? {}
          : { onRequestSettled: this.#onRequestSettled }),
        onTurnEnded: (ended) => {
          endedTurn = ended;
        },
        ...(this.#liveTurns === undefined
          ? {}
          : {
              liveTurn: (() => {
                const tracker = this.#liveTurns.tracker(
                  String(input.command.threadId),
                  THREAD_NAVIGATION_TOPIC.folder,
                );
                const snapshotServers = windowsStrict ? [] : (input.attachedMcpServers ?? []);
                return {
                  ...tracker,
                  begin: (startedAt: string) => {
                    tracker.begin(startedAt);
                    tracker.setMcpSnapshot?.(snapshotServers);
                  },
                };
              })(),
            }),
        onPromptSent: () => {
          promptSent = true;
          // A message is delivered when a provider has it, not when the turn
          // was accepted: until the send it stays waiting, and a turn that
          // never reaches a provider leaves it for the next one.
          if (input.agentMessageIds.length > 0) {
            void this.#confirmAgentMessagesDelivered?.(input.agentMessageIds).catch(
              () => undefined,
            );
          }
        },
        ...(this.#contextHarness === undefined
          ? {}
          : {
              onAutomaticCompaction: (sighting: AutomaticCompactionSighting) => {
                this.#contextHarness?.recordAutomaticCompaction({
                  subject: decodeContextSubjectRef({
                    aggregateType: "thread.folder",
                    aggregateId: String(input.command.threadId),
                  }),
                  turnKey: String(input.command.turnId),
                  sighting,
                  executor: {
                    kind: "runtime",
                    driverKind: input.driver.kind,
                    providerInstanceId: input.command.authority.providerInstanceId,
                    modelId: input.command.authority.modelId,
                  },
                });
              },
            }),
        onUsage: (usage) => {
          // What the turn cost counts even when its report arrives after a
          // cancel: a cancelled Claude turn's total comes in its result, after
          // the abort, and dropping it charged the turn nothing.
          turnUsage = accumulateTurnUsage(turnUsage, usage);
          usageFacts = {
            contextTokens: usage.contextTokens ?? usageFacts.contextTokens,
            contextWindow: usage.contextWindow ?? usageFacts.contextWindow,
            providerExecutionDurationMs:
              usage.providerExecutionDurationMs ?? usageFacts.providerExecutionDurationMs,
          };
          const projected = this.#projection.lookup(input.command.requestId);
          if (
            input.signal.aborted ||
            (projected?.status !== "accepted" && projected?.status !== "running")
          ) {
            return;
          }
          this.#usageStore?.record(input.command.requestId, {
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
          });
        },
        onChildActivity: (event) => {
          if (input.signal.aborted) return;
          const current = this.#projection.lookup(input.command.requestId);
          if (
            current === undefined ||
            current.providerSessionId !== event.sessionId ||
            current.authority.providerInstanceId !== event.instanceId
          )
            return;
          const childObservations = recordProviderChildObservation(
            pendingLaunch?.childObservations ?? current.childObservations,
            event,
          );
          if (pendingLaunch !== undefined) {
            pendingLaunch = { ...pendingLaunch, childObservations };
            return;
          }
          if (childObservations === current.childObservations) return;
          this.#persistUpdate(current, { status: "running", childObservations });
        },
        onTasks: (tasks) => {
          if (input.signal.aborted) return;
          this.#liveTasks.set(String(input.command.requestId), tasks);
          this.#liveUpdates.appendTasks(input.command.threadId, input.command.requestId, tasks);
        },
        ...(this.#toolCallRecorders === undefined
          ? {}
          : {
              toolCallRecords: this.#toolCallRecorders({
                mode: THREAD_ROUTE.folder,
                threadId: String(input.command.threadId),
                turnId: String(input.command.requestId),
                callLimit: toolStepLimit,
              }),
            }),
        toolStepLimit: toolStepLimit ?? "off",
        onToolSteps: (toolSteps) => {
          if (input.signal.aborted) return;
          const before = this.#liveToolSteps.get(String(input.command.requestId));
          this.#liveToolSteps.set(String(input.command.requestId), toolSteps);
          // Streamed as the one step that changed. The whole list is read
          // from the transcript, which a view that falls behind is sent to.
          const step = changedThreadToolStep(before, toolSteps);
          if (
            step === undefined &&
            toolSteps.truncated === (before?.truncated === true) &&
            toolSteps.skipped === before?.skipped
          ) {
            return;
          }
          this.#liveUpdates.appendToolStep(input.command.threadId, input.command.requestId, {
            ...(step === undefined ? {} : { step: withoutPublishedSnapshot(step) }),
            truncated: toolSteps.truncated,
            ...(toolSteps.skipped === undefined ? {} : { skipped: toolSteps.skipped }),
          });
        },
        onReasoningMs: (reasoningMs) => {
          if (input.signal.aborted) return;
          if (reasoningMs === this.#liveReasoningMs.get(String(input.command.requestId))) return;
          this.#liveReasoningMs.set(String(input.command.requestId), reasoningMs);
          this.#liveUpdates.appendToolStep(input.command.threadId, input.command.requestId, {
            truncated: this.#liveToolSteps.get(String(input.command.requestId))?.truncated === true,
            ...skippedOf(this.#liveToolSteps.get(String(input.command.requestId))),
            reasoningMs,
          });
        },
      });
      // A synchronous launch error leaves the tools with the service. Once
      // running, the runtime closes the original set in its own finalizer.
      input.preparedTools.handOff();
      const ran = await running;
      // A startup interruption cannot leave an unsent turn waiting, either.
      // Recovery treats a waiting turn as having reached the provider.
      const outcome: FolderTurnRuntimeOutcome =
        pendingLaunch !== undefined && ran.kind === "waiting"
          ? { kind: "failed", failure: ran.failure }
          : withdrawnBeforeSend && ran.kind === "failed" && ran.failure.category === "unauthorized"
            ? { ...ran, failure: { ...ran.failure, cause: "admission-withdrawn" } }
            : ran;
      runOutcome = outcome;
      const wroteFiles =
        quietBaseline !== undefined && outcome.kind === "completed"
          ? await observation?.finishQuietly(quietBaseline, input.signal)
          : observation?.finish();
      observation = undefined;
      const beforeCompletion = this.#projection.lookup(input.command.requestId);
      if (beforeCompletion === undefined) return;
      if (
        beforeCompletion.status !== "cancelled" &&
        outcome.kind === "completed" &&
        harnessScope !== undefined &&
        this.#nativeHarness !== undefined
      ) {
        await this.#nativeHarness
          .turnCompleted({
            ...harnessScope,
            text: outcome.response,
            nativeNextMessages: outcome.nativeNextMessages,
            toolCalls: 0,
            ...(endedTurn === undefined ? {} : { turn: endedTurn }),
          })
          .catch(() => undefined);
      }
      // Completion observers can yield; cancellation committed meanwhile wins.
      const latest = this.#projection.lookup(input.command.requestId);
      if (latest === undefined) return;
      if (latest.status === "cancelled") {
        // Cancelling settles the turn, but files the provider wrote before it
        // stopped are still on disk. Returning without recording them told the
        // person the folder was untouched when it was not. The tool calls it
        // made are recorded the same way, whether or not a file changed.
        const cancelledToolSteps = this.#liveToolSteps.get(String(input.command.requestId));
        const cancelledReasoningMs = this.#liveReasoningMs.get(String(input.command.requestId));
        if (
          pendingLaunch?.resumeCursor !== undefined ||
          wroteFiles !== undefined ||
          cancelledToolSteps !== undefined ||
          cancelledReasoningMs !== undefined
        ) {
          const settledTasks = this.#liveTasks.get(String(input.command.requestId));
          const settledToolSteps = cancelledToolSteps;
          this.#persistUpdate(latest, {
            status: "cancelled",
            ...pendingLaunch,
            ...(latest.response === undefined ? {} : { response: latest.response }),
            ...(wroteFiles === undefined ? {} : { wroteFiles }),
            ...(settledTasks === undefined ? {} : { tasks: settledTasks }),
            ...(settledToolSteps === undefined ? {} : { toolSteps: settledToolSteps }),
            ...(cancelledReasoningMs === undefined ? {} : { reasoningMs: cancelledReasoningMs }),
          });
          const settledCancel = this.#projection.lookup(input.command.requestId);
          if (settledCancel !== undefined) {
            this.#liveUpdates.settle(input.command.threadId, settledCancel);
          }
        }
        return;
      }
      const live = this.#liveResponses.get(String(input.command.requestId));
      this.#persistOutcome(
        live === undefined ? latest : decodeFolderTurnState({ ...latest, response: live }),
        outcome,
        wroteFiles,
        this.#liveTasks.get(String(input.command.requestId)),
        this.#liveToolSteps.get(String(input.command.requestId)),
        this.#liveReasoningMs.get(String(input.command.requestId)),
        pendingLaunch,
      );
      if (outcome.kind === "completed" && wroteFiles !== undefined) {
        await this.#backfillStatus(
          input.command.authority.projectId,
          input.projectCanonicalRoot,
          input.thread,
          wroteFiles,
        );
      }
      const settled = this.#projection.lookup(input.command.requestId);
      if (settled !== undefined) this.#liveUpdates.settle(input.command.threadId, settled);
      if (settled?.failure?.usageLimit !== undefined) {
        await this.#onUsageLimitStop?.(input.command.threadId).catch(() => undefined);
      }
    } finally {
      observation?.finish();
      // Every turn that reached the provider leaves a ledger row, whatever its
      // outcome: one that reported nothing is recorded as unreported, so a
      // spend ceiling refuses rather than counting it as free. A completed
      // turn reached the provider even when the runtime did not say so.
      const reachedProvider =
        promptSent || turnUsage !== undefined || runOutcome?.kind === "completed";
      if (reachedProvider && published !== undefined) {
        this.#reconcileWorkUsage(published.snapshot, turnUsage, usageFacts);
      }
      // Record the final outcome after completion, cancellation and cleanup settle.
      if (harnessScope !== undefined) {
        const settled = this.#projection.lookup(input.command.requestId);
        const finalTurn =
          endedTurn !== undefined && settled?.status === "cancelled"
            ? { ...endedTurn, stopReason: "cancelled" as const }
            : endedTurn;
        this.#nativeHarness?.turnEnded?.(harnessScope, finalTurn);
      }
    }
  }

  #reconcileWorkUsage(
    snapshot: ContextInspectorSnapshot,
    usage: TurnUsage | undefined,
    facts: WorkUsageFacts,
  ): void {
    if (this.#contextHarness === undefined) return;
    try {
      this.#contextHarness.reconcileUsage({
        subject: snapshot.subject,
        planId: snapshot.next.plan.id,
        requestShape: THREAD_PROTOCOL.folderTurn,
        actualInputTokens: usage?.inputTokens ?? 0,
        actualOutputTokens: usage?.outputTokens ?? 0,
        ...(usage === undefined ? { providerReported: false } : {}),
        ...(facts.contextTokens === undefined ? {} : { contextTokens: facts.contextTokens }),
        ...(facts.contextWindow === undefined ? {} : { contextWindow: facts.contextWindow }),
        ...(usage?.reasoningTokens === undefined ? {} : { reasoningTokens: usage.reasoningTokens }),
        ...(usage?.cacheReadInputTokens === undefined
          ? {}
          : { cacheReadInputTokens: usage.cacheReadInputTokens }),
        ...(usage?.cacheWriteInputTokens === undefined
          ? {}
          : { cacheWriteInputTokens: usage.cacheWriteInputTokens }),
        ...(facts.providerExecutionDurationMs === undefined
          ? {}
          : { providerExecutionDurationMs: facts.providerExecutionDurationMs }),
        ...(usage?.costUsd === undefined ? {} : { costUsd: usage.costUsd }),
        ...(usage?.estimatedCostUsd === undefined
          ? {}
          : { estimatedCostUsd: usage.estimatedCostUsd }),
        currentVarianceReserve: snapshot.next.plan.reserves.variance,
        maxAdjustmentTokens: Math.ceil(snapshot.modelLimits.contextWindow * 0.1),
      });
    } catch {
      // Usage reconciliation is best-effort for a folder turn. A stale or
      // rejected variance must not convert the provider run into a failed
      // outcome.
    }
  }

  /**
   * Settle a refused or unexpectedly interrupted turn without overwriting a
   * cancellation or an outcome already committed by the runtime.
   *
   * A refusal is still the end of the turn: a reader attached before it — which
   * is exactly when a view attaches, at the start of the thread — otherwise
   * waits on a frame that never comes and shows nothing until a reload. Every
   * early refusal goes through here so none of them can forget to settle.
   */
  #failTurn(
    command: ReturnType<typeof decodeStartFolderThreadTurnCommand>,
    failure: NonNullable<FolderTurnState["failure"]>,
  ): void {
    const current = this.#projection.lookup(command.requestId);
    if (current?.status !== "accepted" && current?.status !== "running") return;
    this.#persistUpdate(current, { status: "failed", failure });
    const settled = this.#projection.lookup(command.requestId);
    if (settled !== undefined) this.#liveUpdates.settle(command.threadId, settled);
  }

  #settleSpendReservation(requestId: FolderTurnRequestId | string): void {
    const reservationId = this.#spendReservations.get(String(requestId));
    if (reservationId === undefined) return;
    this.#spendReservations.delete(String(requestId));
    this.#spendCeiling?.settle({ reservationId });
  }

  #issueContextContribution(threadId: ThreadId): ReadonlyArray<FolderTurnContextContribution> {
    const framed =
      this.#peekIssueContextFramed?.(String(threadId)) ??
      this.#takeIssueContextFramed?.(String(threadId));
    if (framed === undefined) return [];
    return [
      {
        text: framed.text,
        sourceKind: "message",
        referenceId: `github-issue:${String(threadId)}`,
        category: "workspace-context",
        posture: "required",
        block: { kind: "user-message", text: framed.text },
      },
    ];
  }

  /**
   * The Project's status, ahead of everything the thread itself remembers,
   * for a Project that opted into a status file; any other Project gets
   * nothing here and nothing written into its folder.
   *
   * `STATUS.md` is read from the bound root on every turn, so a task started
   * two weeks later knows where the work stands without the person
   * re-explaining. It is keyed standing context: a runtime that keeps its own
   * conversation is sent it again only when the file changed, where it once
   * received a full copy every turn. A missing file is seeded here. When a
   * task opens on a stale status or a dated line overdue or near, that first
   * turn is also told to take stock — summarize, ask what happened, update the
   * file — before doing what it was asked, unless the request is a greeting or
   * unrelated to the work.
   */
  async #projectBriefContributions(
    project: Extract<Project, { readonly type: typeof THREAD_ROUTE.folder }>,
    threadId: ThreadId,
    opensTask: boolean,
  ): Promise<ReadonlyArray<FolderTurnContextContribution>> {
    const files = this.#projectStatusFiles;
    if (files === undefined || !workProjectKeepsStatusFile(project)) return [];
    const root = project.binding.canonicalRoot;
    const today = this.#today();
    try {
      await files.seed(root, project.name, today);
    } catch {
      // A folder that refuses the seed still gets whatever it already has.
    }
    let status;
    try {
      status = await files.read(root);
    } catch {
      return [];
    }
    const contributions: FolderTurnContextContribution[] = [];
    if (status !== undefined) {
      contributions.push({
        text: status.text,
        sourceKind: "file",
        referenceId: `project-brief:${WORK_STATUS_FILE_NAME}:${String(threadId)}`,
        category: "workspace-context",
        posture: "compressible",
        block: {
          kind: "project-memory",
          key: STATUS_FILE_CONTEXT_KEY,
          text: `Contents of ${WORK_STATUS_FILE_NAME} at the top of this Project's folder:\n\n${status.text}`,
        },
      });
    }
    contributions.push({
      text: STATUS_UPKEEP_INSTRUCTION,
      sourceKind: "instruction",
      referenceId: `project-brief:instruction:${String(threadId)}`,
      category: "octant-policy",
      posture: "required",
      block: { kind: "instructions", text: STATUS_UPKEEP_INSTRUCTION },
    });
    const takeStock =
      !opensTask || status === undefined
        ? undefined
        : takeStockInstruction(
            decideWorkResumeBrief(
              parseWorkStatus(status.text, today),
              today,
              this.#statusStaleAfterDays,
            ),
          );
    if (takeStock !== undefined) {
      contributions.push({
        text: takeStock,
        sourceKind: "instruction",
        referenceId: `project-brief:take-stock:${String(threadId)}`,
        category: "octant-policy",
        posture: "required",
        block: { kind: "turn-instructions", text: takeStock },
      });
    }
    return contributions;
  }

  /**
   * The repository's own instruction files. Their text outlasts the earlier
   * conversation in a turn that is over its budget, and the block that names
   * them always goes, so the model can read a file whose text did not fit.
   */
  async #repositoryInstructionsContributions(
    request: Pick<RepositoryInstructionsRequest, "providerInstanceId" | "modelId"> & {
      readonly from: RepositoryInstructionsRequest["from"] | undefined;
    },
  ): Promise<ReadonlyArray<FolderTurnContextContribution>> {
    const { from } = request;
    if (from === undefined) return [];
    const blocks = await this.#repositoryInstructions?.({
      ...request,
      inputBudgetTokens: this.#safeInputBudgetTokens,
      from,
    }).catch(() => undefined);
    return (blocks ?? []).map((block, index) => ({
      text: block.text,
      sourceKind: "file",
      referenceId: block.key ?? `repository-instructions:${index}`,
      category: "workspace-context",
      label: "Repository instructions",
      posture: index === 0 ? "required" : "compressible-last",
      block,
    }));
  }

  /**
   * The Project's design system, so user-facing work follows it: the rule,
   * then the primary `DESIGN.md` as keyed standing context that is sent again
   * only when the file changed.
   */
  async #designSystemContributions(
    project: Extract<Project, { readonly type: typeof THREAD_ROUTE.folder }>,
    threadId: ThreadId,
  ): Promise<ReadonlyArray<FolderTurnContextContribution>> {
    const files = this.#designSystemFiles;
    const folders = designSystemFolders(project);
    if (files === undefined || folders === undefined) return [];
    const context = await designSystemTurnContext(files, folders);
    if (context === undefined) return [];
    return [
      {
        text: context.instructions,
        sourceKind: "instruction",
        referenceId: `design-system:instruction:${String(threadId)}`,
        category: "octant-policy",
        posture: "required",
        block: { kind: "instructions", text: context.instructions },
      },
      ...(context.system === undefined
        ? []
        : [
            {
              text: context.system.text,
              sourceKind: "file" as const,
              referenceId: `design-system:${String(threadId)}`,
              category: "workspace-context" as const,
              posture: "compressible" as const,
              block: {
                kind: "project-memory" as const,
                key: context.system.key,
                text: context.system.text,
              },
            },
          ]),
    ];
  }

  /**
   * When a turn changed files but left `STATUS.md` alone, record the change
   * there itself. Octant asserts only what it observed — which paths, in which
   * task — never what the change meant; that sentence is the agent's or the
   * person's to write.
   */
  async #backfillStatus(
    projectId: ProjectId,
    canonicalRoot: string,
    thread: ThreadWithFolderGrant | undefined,
    wroteFiles: FolderTurnWrittenFiles,
  ): Promise<void> {
    const files = this.#projectStatusFiles;
    if (files === undefined) return;
    // Read the setting again: a person who turned the status file off while
    // the turn ran has asked Octant to stop writing into the folder.
    const project = this.#persistence.readProject(projectId);
    if (project === undefined || !workProjectKeepsStatusFile(project)) return;
    const changed = wroteFiles.paths.filter((path) => path !== WORK_STATUS_FILE_NAME);
    if (changed.length === 0 || wroteFiles.paths.includes(WORK_STATUS_FILE_NAME)) return;
    try {
      await files.appendRecentChange(canonicalRoot, {
        date: this.#today(),
        taskTitle: thread?.title ?? "Task",
        paths: changed,
        truncated: wroteFiles.truncated,
      });
    } catch {
      // The turn already happened; a status file that cannot be written is
      // reported by its absence on the Project page, not by failing the turn.
    }
  }

  #today() {
    const date = this.#clock().slice(0, 10);
    if (!isWorkStatusDate(date)) throw new Error("Host clock did not produce a calendar date.");
    return date;
  }

  /**
   * The thread's earlier turns as context. Conversation a compaction already
   * summarized is carried by its summary and kept in the manifest as
   * summarized, so the next compaction knows it is covered; the transcript
   * keeps every original message either way.
   */
  #priorTranscriptContributions(
    threadId: ThreadId,
    includeImported = false,
  ): ReadonlyArray<FolderTurnContextContribution> {
    const imported = includeImported
      ? this.#readImportedConversationHistory?.(threadId)
      : undefined;
    const importedContributions =
      imported === undefined ? [] : importedFolderTranscriptContributions(imported, threadId);
    const messages = this.sessionCompactionConversation(threadId);
    const compacted = this.#contextHarness?.compactedConversation(
      decodeContextSubjectRef({ aggregateType: "thread.folder", aggregateId: String(threadId) }),
    );
    const reusable =
      compacted === undefined
        ? new Set<string>()
        : reusableContextSummaryIds(
            compacted.summarizedSourceKeys,
            new Set(messages.map((message) => contextSourceKey(message.source))),
          );
    const summaries = (compacted?.summaries ?? [])
      .filter((summary) => reusable.has(String(summary.id)))
      .map((summary): FolderTurnContextContribution => ({
        text: summary.content,
        sourceKind: "summary",
        referenceId: String(summary.id),
        category: "conversation",
        posture: "compressible",
        block: { kind: "conversation-summary", text: summary.content },
      }));
    return [
      ...importedContributions,
      ...summaries,
      ...messages.map((message): FolderTurnContextContribution => {
        const summaryId = compacted?.summarizedSourceKeys.get(contextSourceKey(message.source));
        return {
          text: message.content,
          sourceKind: "message",
          referenceId: message.source.referenceId,
          category: "conversation",
          posture: "compressible",
          block: {
            kind: message.role === "assistant" ? "assistant-message" : "user-message",
            text: message.content,
          },
          ...(summaryId !== undefined && reusable.has(String(summaryId)) ? { summaryId } : {}),
        };
      }),
    ];
  }

  /**
   * The conversation a requested compaction may summarize, sourced as turn
   * context sources it. The messages the person sent into a running turn are
   * in it, each under a source of its own, so a summary or a rebuilt context
   * never loses a correction the turn acted on.
   */
  sessionCompactionConversation(threadId: ThreadId): ReadonlyArray<SessionConversationMessage> {
    return this.#projection.listForThread(threadId).flatMap((turn) => {
      // The words Sees images wrote for the turn's images were part of what
      // the person's message said to the model, so a rebuilt history and a
      // compaction read them with it.
      const described = describedImageLines(turn.describedImages);
      const exchangeKey = String(turn.turnId);
      const messages = turn.transcript.flatMap(
        (entry, index): ReadonlyArray<SessionConversationMessage> => {
          const text =
            index === 0 && entry.role === "user" && described.length > 0
              ? [...described, entry.text].join("\n\n")
              : entry.text;
          return text.trim() === ""
            ? []
            : [
                {
                  source: {
                    kind: "message",
                    referenceId: `${String(turn.requestId)}:${entry.role}:${String(index)}`,
                  },
                  role: entry.role,
                  exchangeKey,
                  content: text,
                },
              ];
        },
      );
      const steered = (turn.steeredMessages ?? []).map((message): SessionConversationMessage => ({
        source: {
          kind: "message",
          referenceId: `${String(turn.requestId)}:steered:${message.messageId}`,
        },
        role: "user",
        exchangeKey,
        content: message.body,
      }));
      // After the turn's own prompt; a turn that recorded none has them first.
      const prompt = messages.findIndex((message) => message.role === "user");
      return [...messages.slice(0, prompt + 1), ...steered, ...messages.slice(prompt + 1)];
    });
  }

  /**
   * Whether a turn on this thread has yet to end: accepted, running, or
   * waiting on the person. One that stopped at a usage limit has ended; what
   * the thread then still waits for is `waitsAtUsageLimit`.
   */
  isTurnActive(threadId: ThreadId): boolean {
    if (this.#turns.active.has(threadId) || this.#runningAccess.has(threadId)) return true;
    // A waiting turn keeps its historical status when a later one takes
    // over. Only a wait on the latest turn still holds the thread.
    const turns = this.#projection.listForThread(threadId);
    const latest = turns.at(-1);
    return (
      (latest !== undefined && !folderTurnEnded(latest)) ||
      turns.some((turn) => turn.status === "accepted" || turn.status === "running")
    );
  }

  /**
   * Whether the thread still waits for the usage limit its latest turn stopped
   * at. A wake-up, a message's wake and a Project hook's follow-up ask here
   * before they start a turn: it would stop at the limit again, and end a
   * Resume at reset the person chose.
   */
  waitsAtUsageLimit(threadId: ThreadId): boolean {
    const latest = this.#projection.latestForThread(threadId);
    if (latest === undefined) return false;
    const stop = currentUsageLimitStop(this.#threads.readForHostExport?.(threadId) ?? {}, {
      state: latest.status,
      limit: latest.failure?.usageLimit,
      turnId: String(latest.turnId),
    });
    return stop !== undefined && usageLimitStillHolds(stop, Date.parse(this.#clock()));
  }

  async #sideChatReturnContributions(
    threadId: ThreadId,
    references: ReadonlyArray<import("@octant/contracts").SideChatDraftReturnReference> | undefined,
    windowId: WindowId,
  ): Promise<ReadonlyArray<FolderTurnContextContribution>> {
    if ((references?.length ?? 0) === 0) return [];
    if (this.#resolveSideChatReturns === undefined)
      throw this.#failure("unavailable", SIDE_CHAT_RETURN_UNAVAILABLE);
    let text: string;
    try {
      text = await this.#resolveSideChatReturns({
        references: references ?? [],
        readerThreadId: String(threadId),
        mode: THREAD_ROUTE.folder,
        windowId,
      });
    } catch {
      throw this.#failure("unavailable", SIDE_CHAT_RETURN_UNAVAILABLE);
    }
    if (text.trim().length === 0) throw this.#failure("unavailable", SIDE_CHAT_RETURN_UNAVAILABLE);
    return [
      {
        text,
        sourceKind: "message",
        referenceId: `side-chat-return:${threadId}`,
        category: "workspace-context",
        posture: "required",
        block: { kind: "user-message", text },
      },
    ];
  }

  async #threadMentionContributions(
    readerThreadId: ThreadId,
    threadMentionIds: ReadonlyArray<MentionableThreadId> | undefined,
    windowId: WindowId,
    observeConnectorSource: (source: ConnectorHistoryHandoffSource) => void,
  ): Promise<ReadonlyArray<FolderTurnContextContribution>> {
    if (threadMentionIds === undefined || threadMentionIds.length === 0) return [];
    const unreadable = (): ReadonlyArray<FolderTurnContextContribution> =>
      threadMentionIds.map((threadId, index) => ({
        text: THREAD_MENTION_UNREADABLE_CONTEXT,
        sourceKind: "message",
        referenceId: `thread-mention-unread:${String(threadId)}:${String(index)}`,
        category: "workspace-context",
        posture: "compressible",
        block: { kind: "user-message", text: THREAD_MENTION_UNREADABLE_CONTEXT },
      }));
    const resolve = this.#resolveThreadMentionContext;
    if (resolve === undefined) return unreadable();
    try {
      const blocks = await resolve({
        threadMentionIds,
        readerThreadId: String(readerThreadId),
        windowId,
        observeConnectorSource,
      });
      return blocks.map((block, index) => ({
        text: block.text,
        sourceKind: "message",
        referenceId: `thread-mention:${String(threadMentionIds[index] ?? index)}`,
        category: "workspace-context",
        posture: "compressible",
        block,
      }));
    } catch {
      return unreadable();
    }
  }

  async #fileMentionContributions(
    fileMentionPaths: ReadonlyArray<string> | undefined,
    windowId: WindowId,
    threadId: ThreadId,
  ): Promise<ReadonlyArray<FolderTurnContextContribution>> {
    if (fileMentionPaths === undefined || fileMentionPaths.length === 0) return [];
    const unreadable = (): ReadonlyArray<FolderTurnContextContribution> =>
      fileMentionPaths.map((path, index) => ({
        text: FILE_MENTION_UNREADABLE_CONTEXT,
        sourceKind: "file",
        referenceId: `file-mention-unread:${path}:${String(index)}`,
        category: "workspace-context",
        posture: "required",
        block: { kind: "user-message", text: FILE_MENTION_UNREADABLE_CONTEXT },
      }));
    const resolve = this.#resolveFileMentionContext;
    if (resolve === undefined) return unreadable();
    try {
      const blocks = await resolve({ fileMentionPaths, windowId, threadId });
      return blocks.map((block, index) => ({
        text: block.text,
        sourceKind: "file",
        referenceId: `file-mention:${fileMentionPaths[index] ?? String(index)}`,
        category: "workspace-context",
        posture: "required",
        block,
      }));
    } catch {
      return unreadable();
    }
  }

  #persistOutcome(
    turn: FolderTurnState,
    outcome: FolderTurnRuntimeOutcome,
    // Recorded on every settled outcome, not only a completed one: a turn that
    // failed or was interrupted may still have written a file, and leaving that
    // out would tell the person the folder is untouched when it is not.
    wroteFiles?: FolderTurnWrittenFiles,
    // The provider's task list survived only in process-local state while the
    // turn ran; settling is the last chance to journal it for replay.
    tasks?: ThreadTaskProgressList,
    // Held in process for the same reason as the task list.
    toolSteps?: ThreadToolSteps,
    // The turn's measured reasoning total, held the same way.
    reasoningMs?: number,
    pendingLaunch?: FolderTurnLaunchDetails,
  ): void {
    const written = wroteFiles === undefined ? {} : { wroteFiles };
    const recorded = {
      ...pendingLaunch,
      ...(tasks === undefined ? {} : { tasks }),
      ...(toolSteps === undefined ? {} : { toolSteps }),
      ...(reasoningMs === undefined ? {} : { reasoningMs }),
    };
    if (outcome.kind === "completed") {
      this.#persistUpdate(turn, {
        status: "completed",
        response: outcome.response,
        ...written,
        ...recorded,
        ...(reasoningMs === undefined ? {} : { reasoningMs }),
      });
      return;
    }
    if (outcome.kind === "cancelled") {
      this.#persistUpdate(turn, {
        status: "cancelled",
        ...(turn.response === undefined ? {} : { response: turn.response }),
        ...written,
        ...recorded,
      });
      return;
    }
    this.#persistUpdate(turn, {
      status: outcome.kind === "waiting" ? "waiting" : "failed",
      ...(turn.response === undefined ? {} : { response: turn.response }),
      ...written,
      ...recorded,
      ...(reasoningMs === undefined ? {} : { reasoningMs }),
      failure: outcome.failure,
    });
  }

  #persistUpdate(
    turn: FolderTurnState,
    update: FolderTurnLaunchDetails & {
      readonly status: "running" | "completed" | "cancelled" | "failed" | "waiting";
      readonly response?: string;
      readonly wroteFiles?: FolderTurnWrittenFiles;
      readonly failure?: FolderTurnState["failure"];
      readonly tasks?: ThreadTaskProgressList;
      readonly toolSteps?: ThreadToolSteps;
      readonly reasoningMs?: number;
    },
    stageProjection?: (apply: () => void) => void,
  ): boolean {
    // A usage limit and a withdrawn admission are ends of their own, which the
    // next start must read as such.
    if (
      this.#heldForShutdown &&
      update.status === "failed" &&
      update.failure?.usageLimit === undefined &&
      update.failure?.cause !== "admission-withdrawn"
    ) {
      return false;
    }
    const latest = this.#projection.lookup(turn.requestId) ?? turn;
    const updatedAt = decodeTimestamp(this.#clock());
    const response = update.response ?? latest.response;
    const tasks = update.tasks ?? latest.tasks;
    const toolSteps =
      update.toolSteps ??
      (latest.toolSteps === undefined
        ? undefined
        : {
            steps: latest.toolSteps,
            truncated: latest.toolStepsTruncated === true,
            ...(latest.toolStepsSkipped === undefined ? {} : { skipped: latest.toolStepsSkipped }),
          });
    const transcript = [
      { role: "user" as const, text: latest.prompt },
      ...(response === undefined && update.status === "running"
        ? [{ role: "assistant" as const, text: "", status: "running" as const }]
        : response === undefined
          ? []
          : [
              {
                role: "assistant" as const,
                text: response,
                status: update.status,
              },
            ]),
    ];
    try {
      this.#append(
        latest.requestId,
        latest.version,
        "thread.folder.turn-updated@1",
        {
          kind: "turn-updated",
          requestId: latest.requestId,
          threadId: latest.threadId,
          turnId: latest.turnId,
          status: update.status,
          ...(response === undefined ? {} : { response }),
          transcript,
          ...(update.wroteFiles === undefined ? {} : { wroteFiles: update.wroteFiles }),
          ...(update.failure === undefined ? {} : { failure: update.failure }),
          ...(tasks === undefined ? {} : { tasks }),
          ...(toolSteps === undefined
            ? {}
            : {
                toolSteps: toolSteps.steps,
                ...(toolSteps.truncated ? { toolStepsTruncated: true } : {}),
                ...(toolSteps.skipped === undefined ? {} : { toolStepsSkipped: toolSteps.skipped }),
              }),
          ...(update.reasoningMs === undefined ? {} : { reasoningMs: update.reasoningMs }),
          ...(update.strictKept === undefined ? {} : { strictKept: update.strictKept }),
          ...(update.resumeCursor === undefined ? {} : { resumeCursor: update.resumeCursor }),
          ...(update.childObservations === undefined
            ? {}
            : { childObservations: update.childObservations }),
          updatedAt,
        },
        "local-user",
        stageProjection,
      );
      return true;
    } catch {
      // Keep the last durable state for recovery. A detached send requires
      // its running update to have committed before the provider can run.
      return false;
    }
  }

  #append(
    requestId: FolderTurnRequestId,
    expectedVersion: number,
    eventName:
      | "thread.folder.turn-accepted@1"
      | "thread.folder.turn-updated@1"
      | "thread.folder.turn-loop-noticed@1"
      | "thread.folder.turn-loop-stopped@1"
      | "thread.folder.turn-stall-noticed@1"
      | "thread.folder-rewound@1",
    payload: unknown,
    // A person's turn is theirs; a turn the host starts on its own (a routine,
    // a usage-limit resume) is the system's, so the journal tells them apart.
    actorKind: "local-user" | "system" = "local-user",
    stageProjection?: (apply: () => void) => void,
  ): void {
    this.#persistence.journal.append({
      aggregate: {
        aggregateType: THREAD_PROTOCOL.folderTurn,
        aggregateId: String(requestId),
      },
      expectedVersion,
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor: {
            kind: actorKind,
            actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID),
          },
          occurredAt: decodeTimestamp(this.#clock()),
          payload,
        },
      ],
    });
    const apply = () => this.#projection.apply(payload as never);
    if (stageProjection) stageProjection(apply);
    else apply();
  }

  #lookupMatching(
    command: ReturnType<typeof decodeStartFolderThreadTurnCommand>,
    existing: FolderTurnState,
    externalInput?: FolderExternalInputReceipt,
  ): FolderTurnLookupResult {
    if (
      externalInput !== undefined &&
      !sameWorkExternalInput(existing.externalInput, externalInput)
    )
      throw this.#failure(
        "stale",
        "Delivery of this input is unconfirmed. Check the existing thread before sending it again. Do not retry automatically.",
      );
    if (
      String(existing.threadId) !== String(command.threadId) ||
      String(existing.turnId) !== String(command.turnId) ||
      existing.prompt !== command.prompt ||
      (existing.toolCatalogHandoff === true) !== (command.toolCatalogHandoff === true) ||
      (existing.freshContext === true) !== (command.freshContext === true) ||
      (existing.inputReceipt !== undefined &&
        existing.inputReceipt.policy !== (command.contextInputPolicy ?? "preserve")) ||
      JSON.stringify(existing.delivery ?? null) !== JSON.stringify(command.delivery ?? null) ||
      JSON.stringify(existing.extensionSelections ?? []) !==
        JSON.stringify(command.extensionSelections ?? []) ||
      JSON.stringify(existing.sideChatReturns ?? []) !==
        JSON.stringify(command.sideChatReturns ?? []) ||
      !sameAttachmentIds(existing.attachments, command.attachmentIds)
    ) {
      throw this.#failure("stale", "This request ID was already used with different turn details.");
    }
    return decodeFolderTurnLookupResult({ kind: "accepted", turn: existing });
  }

  /**
   * Accept one image for a thread's next turn.
   *
   * Authority is the thread's own: whoever may send this thread a turn may
   * attach a picture to it. Nothing the renderer claims about the bytes is
   * kept — the store re-derives the name, size, and digest the journal will
   * later record from what it actually wrote.
   */
  async stageAttachment(
    authenticatedWindowId: WindowId,
    input: {
      readonly threadId: ThreadId;
      readonly attachmentId: FolderAttachmentId;
      readonly displayName: string;
      readonly mediaType: FolderAttachmentMediaType;
      readonly bytes: Uint8Array;
      readonly signal?: AbortSignal;
    },
  ): Promise<FolderAttachmentReference> {
    const attachments = await this.#authorizeAttachment(authenticatedWindowId, input.threadId);
    try {
      return await attachments.stage(input);
    } catch (error) {
      throw this.#failure(
        error instanceof FolderAttachmentTooLarge || error instanceof FolderAttachmentInvalid
          ? "invalid"
          : "failed",
        error instanceof FolderAttachmentTooLarge || error instanceof FolderAttachmentInvalid
          ? error.message
          : "Attachment could not be staged.",
      );
    }
  }

  async discardAttachment(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    attachmentId: FolderAttachmentId,
  ): Promise<void> {
    const attachments = await this.#authorizeAttachment(authenticatedWindowId, threadId);
    try {
      await attachments.discard(threadId, attachmentId);
    } catch {
      throw this.#failure("failed", "Attachment could not be discarded.");
    }
  }

  /**
   * The bytes of an attachment one of this thread's turns carries, for the
   * picture a transcript draws of it. Authority is the transcript's own:
   * whoever may read the thread may see what was sent to it. The
   * store checks the stored bytes against the size and digest named, which
   * are the ones the thread's journal recorded for the turn.
   */
  async readAttachment(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    reference: Pick<FolderAttachmentReference, "attachmentId" | "byteLength" | "digest">,
  ): Promise<Uint8Array> {
    this.#assertReady();
    await this.#assertRecordReadable(authenticatedWindowId, threadId);
    const attachments = this.#attachmentStore();
    try {
      return await attachments.read(threadId, reference);
    } catch {
      throw this.#failure("invalid", "Attachment is not available.");
    }
  }

  async #authorizeAttachment(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
  ): Promise<FolderAttachmentStore> {
    this.#assertReady();
    const thread = await this.#threads.read(authenticatedWindowId, threadId);
    if (thread === undefined) {
      throw this.#failure("unauthorized", "Thread is unavailable for this window.");
    }
    return this.#attachmentStore();
  }

  #attachmentStore(): FolderAttachmentStore {
    if (this.#attachments === undefined) {
      throw this.#failure("unavailable", "Attachments are unavailable.");
    }
    return this.#attachments;
  }

  #startingAttachments(
    threadId: ThreadId,
    attachmentIds: ReadonlyArray<FolderAttachmentId> | undefined,
  ):
    | { readonly status: "ok"; readonly attachments: ReadonlyArray<FolderAttachmentReference> }
    | { readonly status: "unknown" } {
    if (attachmentIds === undefined || attachmentIds.length === 0) {
      return { status: "ok", attachments: [] };
    }
    if (this.#attachments === undefined) return { status: "unknown" };
    const peeked = this.#attachments.peek(threadId, attachmentIds);
    if (peeked.status !== "ok") return { status: "unknown" };
    return { status: "ok", attachments: peeked.attachments };
  }

  async #attachmentInputs(
    threadId: ThreadId,
    references: ReadonlyArray<FolderAttachmentReference>,
  ): Promise<ReadonlyArray<ProviderAttachmentInput> | undefined> {
    if (references.length === 0) return [];
    if (this.#attachments === undefined) return undefined;
    const inputs: ProviderAttachmentInput[] = [];
    for (const reference of references) {
      let bytes: Uint8Array;
      try {
        bytes = await this.#attachments.read(threadId, reference);
      } catch {
        return undefined;
      }
      inputs.push({
        attachmentId: String(reference.attachmentId),
        displayName: reference.displayName,
        mediaType: reference.mediaType,
        bytes,
      });
    }
    return inputs;
  }

  /**
   * The paths of attached files a turn names rather than sends, each opened
   * under its own name after its bytes are checked against the journal.
   */
  async #attachedFilePaths(
    threadId: ThreadId,
    references: ReadonlyArray<FolderAttachmentReference>,
  ): Promise<ReadonlyArray<AttachedFileByPath> | undefined> {
    if (this.#attachments === undefined) return undefined;
    const named: AttachedFileByPath[] = [];
    for (const reference of references) {
      try {
        named.push({
          displayName: reference.displayName,
          mediaType: reference.mediaType,
          byteLength: reference.byteLength,
          path: await this.#attachments.readablePath(threadId, reference),
        });
      } catch {
        return undefined;
      }
    }
    return named;
  }

  #modelReadsImages(authority: {
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
  }): boolean {
    return this.#supportsAttachments?.(authority) === true;
  }

  async #assertThreadAccess(
    windowId: WindowId,
    threadId: ThreadId,
    projectId: ProjectId,
  ): Promise<void> {
    const thread = await this.#threads.read(windowId, threadId);
    if (thread === undefined || String(thread.projectId) !== String(projectId)) {
      throw this.#failure("unauthorized", "Turn is unavailable for this window.");
    }
  }

  /**
   * Computes whether the provider's own reviewer may answer approval prompts
   * for this folder turn. Mirrors Code's `#resolveHarnessAutoReview`: clamps to
   * `false` when Octant Shield is chosen, when the provider does not advertise
   * the capability, when the posture produces no prompts, or under Strict when
   * the thread has ingested untrusted content.
   */
  #resolveHarnessAutoReview(
    thread: ThreadWithFolderGrant | undefined,
    access: FolderThreadAccess | undefined,
    strict: boolean,
  ): boolean {
    const resolvedAccess = folderAccessOf(access ?? DEFAULT_FOLDER_THREAD_ACCESS);
    if (resolvedAccess.autoApprove !== true || thread === undefined) return false;
    if (this.#chosenAutoReviewer?.(thread) === "octant-shield") return false;
    const capabilities = this.#resolveProviderCapabilities?.(thread);
    if (capabilities === undefined) return false;
    const taint = this.#readThreadExternalContentTaint?.(thread.id);
    const externalContentIngested = taint?.externalContentIngested ?? true;
    return harnessAutoReviewEffective({
      autoApprove: true,
      posture: resolvedAccess.executionPolicy,
      externalContentIngested,
      strict,
      capabilitySupported: capabilities.harnessAutoReview === "supported",
    });
  }

  #assertReady(): void {
    const status = this.#persistence.status();
    if (status.state !== "current" || status.integrity !== "ok") {
      throw this.#failure("unavailable", "The turn service is unavailable.");
    }
  }

  #mapFailure(error: unknown): FolderTurnServiceError {
    if (error instanceof FolderTurnServiceError) return error;
    if (error instanceof ConcurrencyConflict) {
      return this.#failure("stale", "Turn changed. Reload and try again.");
    }
    if (error instanceof JournalWriteFailed || error instanceof ProjectionApplicationFailed) {
      return this.#failure(
        "unavailable",
        persistenceFailureMessage(error, "The turn service is unavailable."),
      );
    }
    return this.#failure("unavailable", "The turn service is unavailable.");
  }

  #failure(
    category: FolderTurnServiceError["failure"]["category"],
    message: string,
  ): FolderTurnServiceError {
    return new FolderTurnServiceError(decodeFolderTurnFailure({ category, message }));
  }
}

function sameAttachmentIds(
  recorded: ReadonlyArray<FolderAttachmentReference> | undefined,
  named: ReadonlyArray<FolderAttachmentId> | undefined,
): boolean {
  const left = recorded?.map((attachment) => String(attachment.attachmentId)) ?? [];
  const right = named?.map((attachmentId) => String(attachmentId)) ?? [];
  if (left.length !== right.length) return false;
  return left.every((id, index) => id === right[index]);
}

/** The Project as the folder turn decision reads it. */
function folderTurnProjectFacts(
  project: Project | undefined,
): Parameters<typeof decideFolderTurnAuthority>[0]["project"] {
  return project === undefined
    ? undefined
    : {
        type: project.type,
        lifecycle: project.lifecycle,
        bindingHistory: project.type === THREAD_ROUTE.folder ? project.bindingHistory : [],
        binding:
          project.type === THREAD_ROUTE.folder
            ? { canonicalRoot: project.binding.canonicalRoot }
            : { canonicalRoot: "" },
      };
}

/** The thread as the folder turn decision reads it. */
function folderTurnThreadFacts(
  thread: ThreadWithFolderGrant | undefined,
): Parameters<typeof decideFolderTurnAuthority>[0]["thread"] {
  return thread === undefined
    ? undefined
    : {
        projectId: String(thread.projectId),
        lifecycle: thread.lifecycle,
        providerInstanceId: String(thread.providerInstanceId),
        modelId: String(thread.modelId),
        bindingRevisionId:
          thread.bindingRevisionId === undefined ? undefined : String(thread.bindingRevisionId),
        workingDirectory:
          thread.workingDirectory === undefined ? undefined : String(thread.workingDirectory),
        ...(thread.workingFolderId === undefined
          ? {}
          : { workingFolderId: thread.workingFolderId }),
      };
}

/**
 * A running turn's tool calls as the live feed carries them: a published
 * page keeps its link, and its snapshot waits for the settled turn. Every
 * step change restates the whole list, so a snapshot of up to
 * `MAX_THREAD_PUBLISHED_SNAPSHOT_BYTES` carried live was resent to every
 * window, and held in the feed's frames, once per later tool event of the
 * turn (sixty later events held about 15 MB for one snapshot).
 */
/** Tells the agent about the Project's extra folders, which its runtime cannot see. */
function extraFolderContributions(
  project: Parameters<typeof projectExtraFolderRoots>[0],
): ReadonlyArray<FolderTurnContextContribution> {
  const text = projectExtraFoldersInstructions(projectExtraFolderRoots(project));
  if (text === undefined) return [];
  return [
    {
      text,
      sourceKind: "instruction",
      referenceId: "octant-project-extra-folders",
      category: "octant-policy",
      posture: "required",
      block: { kind: "instructions", text },
    },
  ];
}

function withoutPublishedSnapshot(step: ThreadToolStep): ThreadToolStep {
  if (step.published?.snapshot === undefined) return step;
  const { snapshot: _settled, ...page } = step.published;
  return { ...step, published: page };
}

function skippedOf(toolSteps: ThreadToolSteps | undefined): { readonly skipped?: number } {
  return toolSteps?.skipped === undefined ? {} : { skipped: toolSteps.skipped };
}

function withoutPublishedSnapshots(toolSteps: ThreadToolSteps): ThreadToolSteps {
  if (!toolSteps.steps.some((step) => step.published?.snapshot !== undefined)) return toolSteps;
  return { ...toolSteps, steps: toolSteps.steps.map(withoutPublishedSnapshot) };
}

/**
 * The Project's active memory, one entry each, as a folderless turn in the Project
 * carries it: after person memory and before the Project's own files.
 */
function projectMemoryContributions(
  memory: ProjectMemoryView | undefined,
): ReadonlyArray<FolderTurnContextContribution> {
  return (memory?.active ?? []).map((entry) => ({
    text: entry.content,
    sourceKind: "memory",
    referenceId: String(entry.id),
    category: "project-memory",
    posture: "compressible",
    block: { kind: "project-memory", text: entry.content },
  }));
}

/** The person's instructions for Octant, placed after Octant's own and before person memory. */
function octantInstructionsContributions(
  blocks: ReadonlyArray<OctantInstructionsBlock>,
): ReadonlyArray<FolderTurnContextContribution> {
  return blocks.map((block) => ({
    text: block.text,
    sourceKind: "instruction",
    referenceId: block.key,
    category: octantInstructionsCategory(block),
    ...(block.kind === "harness-instructions" ? { label: "Octant Harness instructions" } : {}),
    posture: "required",
    block,
  }));
}

/** What Octant remembers about the person, placed after instructions and before the Project's own context. */
function personMemoryContributions(
  text: string | undefined,
): ReadonlyArray<FolderTurnContextContribution> {
  if (text === undefined) return [];
  return [
    {
      text,
      sourceKind: "memory",
      referenceId: "person-memory",
      category: "person-memory",
      posture: "compressible",
      block: { kind: "person-memory", text },
    },
  ];
}

/** The model-facing text of each image a turn's model got described, in order. */
function describedImageLines(images: DescribedTurnImages | undefined): ReadonlyArray<string> {
  return (images ?? []).flatMap((image) =>
    image.description === undefined
      ? []
      : [
          describedImageText({
            name: image.name,
            attachmentId: image.attachmentId,
            describedBy: image.describedBy,
            description: image.description,
          }),
        ],
  );
}

function wakeupsOption(wakeups: ProviderWakeupSchedule | undefined): {
  readonly wakeups?: ProviderWakeupSchedule;
} {
  return wakeups === undefined ? {} : { wakeups };
}

/**
 * What a folder Project grants a thread's folder: its current binding and
 * root and the thread's approved working folder. Undefined when the Project
 * grants it nothing (gone, archived, or the folder withdrawn).
 */
function adoptionFolderAuthority(
  project: Project | undefined,
  thread: ThreadWithFolderGrant,
): string | undefined {
  if (project?.type !== THREAD_ROUTE.folder || project.lifecycle !== "active") return undefined;
  let workingFolder: string | undefined;
  try {
    workingFolder = approvedWorkingFolderRoot(project, thread.workingFolderId);
  } catch {
    workingFolder = undefined;
  }
  if (workingFolder === undefined) return undefined;
  return JSON.stringify([
    String(project.bindingHistory.at(-1)?.revisionId ?? ""),
    project.binding.canonicalRoot,
    workingFolder,
  ]);
}

/** The thread's terms a kept session is held to; see {@link folderSessionTerms}. */
function sessionTermsOption(
  thread: ThreadWithFolderGrant | undefined,
  project: Project | undefined,
): { readonly sessionTerms?: string } {
  const terms = thread === undefined ? undefined : folderSessionTerms(thread, project);
  return terms === undefined ? {} : { sessionTerms: terms };
}

/**
 * Projects imported session messages ahead of native turns for host-managed
 * folder turns (bounded and tagged with honest imported provenance, matching the
 * provider-switch and fork handoff limits).
 */
function importedFolderTranscriptContributions(
  imported: ImportedConversationHistory,
  threadId: ThreadId,
): ReadonlyArray<FolderTurnContextContribution> {
  const maxMessages = MAX_AGENT_RUN_ADMITTED_CONTEXT_BLOCKS - 1;
  const nonEmpty = imported.messages
    .map((message, index) => ({ message, index }))
    .filter(({ message }) => message.text.trim().length > 0);
  const kept = nonEmpty.slice(-maxMessages);
  const label =
    imported.sourceThreadId !== undefined && imported.sourceThreadId !== String(threadId)
      ? "Forked imported session source"
      : "Imported session source";
  const sourceId = imported.sourceThreadId ?? String(threadId);
  return kept.map(({ message, index }): FolderTurnContextContribution => {
    const provenance = {
      origin: imported.origin,
      ...(imported.sourceThreadId === undefined ? {} : { threadId: imported.sourceThreadId }),
      ...(imported.provider === undefined ? {} : { provider: imported.provider }),
      ...(imported.providerInstanceId === undefined
        ? {}
        : { providerInstanceId: imported.providerInstanceId }),
      ...(imported.sessionId === undefined
        ? {}
        : imported.origin === "imported-terminal-session"
          ? { terminalSessionId: imported.sessionId }
          : { nativeSessionId: imported.sessionId }),
      messageIndex: index,
      role: message.role,
    };
    const prefix = `${label}: ${JSON.stringify(provenance)}\n`;
    const budget = Math.max(0, MAX_AGENT_RUN_ADMITTED_CONTEXT_CHARACTERS - prefix.length);
    let body = message.text;
    if (body.length > budget) {
      const length = Math.max(0, budget - 72);
      body = `${body.slice(0, length)}\n[${body.length - length} characters omitted]`;
    }
    const text = `${prefix}${body}`;
    return {
      text,
      sourceKind: "message",
      referenceId: `imported-session:${sourceId}:${index}`,
      category: "conversation",
      posture: "compressible",
      block: {
        kind: message.role === "assistant" ? "assistant-message" : "user-message",
        text,
      },
    };
  });
}

import {
  THREAD_PROTOCOL,
  THREAD_ROUTE,
  THREAD_NAVIGATION_TOPIC,
  THREAD_COMMAND,
} from "@octant/contracts/thread-protocol";
import { THREAD_RESPONSE_MESSAGES } from "@octant/contracts/thread-responses";
import type { NativePromptPrediction } from "../followUps/nativePromptPrediction";
import type { StalledTurnScope } from "../providers/turnBudget";
import { copyThreadConnectorApps } from "../persistence/threadConnectorAppStore";
import {
  decodeConversationInputReference,
  type ConversationInputPolicy,
  type ConversationInputReceipt,
} from "@octant/contracts/conversation-inputs";
import type { TurnAcceptance } from "../hostDrain";
import { TurnOwnership } from "../turnOwnership";
import {
  octantInstructionsCategory,
  type OctantInstructionsBlock,
  type OctantInstructionsCategory,
} from "../octantInstructions/octantInstructionsStore";
import type { ConversationInputTransfer } from "../attachments/conversationInputTransfer";
import {
  CONNECTOR_HISTORY_HANDOFF_REFUSAL,
  CONNECTOR_MENTION_RETENTION_REFUSAL,
  prepareConnectorHistoryHandoff,
  retainMentionedConnectorHistory,
  type ConnectorHistoryHandoffSource,
  type ConnectorHistoryPolicy,
} from "../extensions/connectorHistoryHandoff";
import { conversationInputReceiptBlock } from "../attachments/conversationInputs";
import {
  folderlessTurnMessageWithSteered,
  describedImageText,
  questionnaireAnswerValues,
  validateQuestionnaireAnswer,
} from "@octant/domain";
import type { TurnImage, TurnImagesDescription } from "../harness/imageDescription";
import { SIDE_CHAT_RETURN_UNAVAILABLE, type SideChatReturnResolver } from "./sideChatReturn";
import {
  THREAD_DIALOGUE_TOOL_NAME,
  type SideChatDraftReturnReference,
  type SideChatSourceReceipt,
} from "@octant/contracts";
import type {
  olderFollowUpSenders,
  OlderFollowUpSender,
} from "../automation/automationMessageSender";
import { isComputerUseSelection } from "@octant/plugin-host/computer-use";
import { isBrowserUseSelection } from "@octant/plugin-host/browser-use";
import { combineAppManagedToolSets } from "../providers/appManagedToolSet";
import type { TurnToolEffects } from "../toolEffects/toolEffectLedger";
import { taintAppManagedToolResults } from "../providers/appManagedToolTaint";
import {
  CANVAS_DELIVERY_INSTRUCTIONS,
  offersCanvasTool,
} from "../canvas/canvasDeliveryInstructions";
import { CANVAS_TOOL_NAME } from "../canvas/canvasAgentTools";
import { appToolHostLines, type AppToolHostLine } from "../providers/appToolHostLines";
import { nativeSetupOption, sessionNativeSetup } from "../providers/providerNativeSetup";
import { createHash } from "node:crypto";
import {
  ActorId,
  DEFAULT_THREAD_TOOL_STEPS_PER_TURN,
  WEB_SEARCH_TOOL_DEFINITION,
  CONTEXT_COMPACTION_EVENT_NAMES,
  type ThreadToolStep,
  type TurnLoopNotice,
  type TurnStallNotice,
  CorrelationId,
  EventId,
  UtcTimestamp,
  decodeFolderlessAttachment,
  decodeFolderlessAttachmentId,
  decodeFolderlessAttempt,
  decodeFolderlessAttemptResponseAppended,
  decodeFolderlessAttemptUpdated,
  decodeFolderlessAttemptId,
  decodeFolderlessCitation,
  decodeFolderlessCitationId,
  decodeFolderlessThreadCommand,
  decodeFolderlessContentBody,
  decodeDiagnosticFailureCode,
  decodeFolderlessThreadEventFrame,
  decodeFolderlessThreadFailure,
  decodeFolderlessThreadPublicEvent,
  decodeCapacityReservationId,
  decodeContextCompactionCompleted,
  decodeContextCompactionFailed,
  decodeContextEntry,
  decodeContextSubjectRef,
  decodeProviderAttachmentInput,
  decodeProviderInstanceId,
  personalSignInRefusals,
  type ThreadUsageLimitContinuation,
  decodeProviderModelId,
  decodeProviderSessionId,
  MAX_PROVIDER_TOOLS,
  SIDE_CHAT_LIST_FILES_TOOL_NAME,
  SIDE_CHAT_READ_FILE_TOOL_NAME,
  SIDE_CHAT_SEARCH_FILES_TOOL_NAME,
  decodeFolderlessRewindId,
  decodeFolderlessSubmissionId,
  decodeThreadId,
  type ThreadId,
  decodeThreadWithoutFolder,
  decodeFolderlessTurn,
  type FolderlessAttachment,
  type FolderlessAttachmentMediaType,
  type FolderlessAttempt,
  type FolderlessCitation,
  type AccountMoveSessionHandoff,
  type AccountMoveTextHandoffCause,
  type FolderlessAttemptHandoff,
  type FolderlessAttemptOutcome,
  type FolderlessArchivedThreads,
  type ProjectId,
  type FolderlessThreadBootstrap,
  type FolderlessThreadNavigation,
  type FolderlessNavigationRow,
  MAX_FOLDERLESS_NAVIGATION_THREADS,
  MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH,
  type FolderlessThreadCommandResult,
  type FolderlessContentBody,
  type FolderlessContentReference,
  type FolderlessThreadEventFrame,
  type FolderlessThreadFailure,
  type FolderlessHandoffWarning,
  type HarnessRetryNotice,
  type FolderlessSettings,
  type ThreadWithoutFolder,
  type ThreadHelperModel,
  type FolderlessTurnId,
  type FolderlessThreadView,
  type FolderlessThreadWindow,
  type FolderlessThreadWindowRequest,
  type FolderlessTranscriptSearch,
  type FolderlessTurn,
  type HelperQuestionRequest,
  type FolderlessTurnRouteDecision,
  type AgentRun,
  type AgentRunId,
  type AggregateVersion,
  type FolderlessAttachmentId,
  type ContextInspectorSnapshot,
  type ContextEntry,
  type ContextEntryId,
  type ContextPlan,
  type ContextSourceRef,
  type ContextSubjectRef,
  type ContextSummaryId,
  type ModelContextLimits,
  type ProviderAttachmentInput,
  type ProviderCapabilitySupport,
  type ProviderContextBlock,
  type ProviderDriverKind,
  type ProviderFailure,
  type ProviderInstanceId,
  type ProviderModelId,
  type ProviderObservedState,
  type ProviderProbeResult,
  type EventActor,
  type MentionableThreadId,
  type MessageSender,
  type PendingRequest,
  type ProviderServiceLimits,
  MAX_SECRET_ANSWER_LENGTH,
  USAGE_RESUME_CANCELLED,
  USAGE_RESUME_SCHEDULED,
  type UsageResumeRecord,
  type UsageResumeThreadState,
  type WindowId,
  type ToolExtensionId,
} from "@octant/contracts";
import type { ExtensionSelection } from "@octant/contracts/extensions";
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
import { LOCAL_HOST_ID, type HostId } from "@octant/contracts/host";
import type { CanvasContextSelection } from "@octant/contracts/canvasContext";
import type { PreviewContextSelection } from "@octant/contracts/previews";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  decodeMultiModelRoutingVendorId,
  type MultiModelPool,
  type MultiModelPoolCandidate,
} from "@octant/contracts/multi-model-pool";
import { estimateModelCostRank } from "@octant/domain/local-usage-pricing";
import type { MultiModelCandidateRuntimeFacts } from "@octant/domain/multi-model-pool-policy";
import {
  FolderlessThreadPolicyRejected,
  activeFolderlessTurns,
  answerFolderlessTurnQuestion,
  archiveFolderlessThread,
  beginFolderlessTurn,
  folderlessTurnAnsweredAttempt,
  folderlessTurnsRemovedByRewind,
  folderlessTurnsThrough,
  changeFolderlessProvider,
  changeFolderlessResearch,
  createFolderlessThread,
  requestFolderlessThreadDeletion,
  retryFolderlessTurn,
  resumeFolderlessTurn,
  transitionFolderlessAttempt,
  unsupportedModelOptionValues,
} from "@octant/domain/folderless-thread-policy";
import { MESSAGE_SENDER_UNRECORDED, recordableSender } from "../messageSender/messageSender";
import {
  copiedMessageSender,
  messageSenderAfterEdit,
  readableMessageSender,
} from "@octant/domain/message-sender-policy";
import {
  sameThreadHelperModel,
  THREAD_HELPER_MODEL_REFUSALS,
  threadHelperModelRefusal,
} from "@octant/domain/thread-helper-model-policy";
import { findTrackerMentions } from "@octant/domain/tracker-mention-policy";
import {
  completedThreadArchiveDue,
  inactiveSettleDue,
  decideCompleteThread,
  restAfterReport,
  restAfterReportFailure,
  unfinishedWorkRefusal,
  type ThreadUnfinishedWork,
  decideSnoozeThread,
} from "@octant/domain/thread-completion-policy";
import { readFolderlessThreadActivityTime, snoozeActivity } from "../inactiveThreadActivity";
import { editThread, withoutThreadRest } from "@octant/domain/thread-lifecycle";
import type { InactiveSettleInput, InactiveSettleOutcome } from "../inactiveThreadSettleSweep";
import type {
  CompletedThreadArchiveInput,
  CompletedThreadArchiveOutcome,
} from "../completedThreadArchiveSweep";
import {
  folderlessProviderServesTurn,
  selectFolderlessProviderFallback,
  type FolderlessProviderCapabilityName,
  type FolderlessProviderTurnFacts,
} from "@octant/domain/folderless-provider-fallback-policy";
import {
  decideConversationSession,
  decideProviderAccountMove,
  decideUsageLimitHandoff,
  decideUsageLimitHandoffSetting,
  withUsageLimitHandoff,
  withUsageLimitContinuation,
  withUsageLimitHandoffOutcome,
  type UsageLimitHandedOff,
  defaultShellSettings,
  reapsStaleProviderSession,
  SIDE_CHAT_SOURCE_UNCHANGED_CONTEXT,
  THREAD_MENTION_UNREADABLE_CONTEXT,
  standingAttemptOutcome,
} from "@octant/domain";
import { resolveFolderlessMessageParts } from "@octant/domain/folderless-message-parts";
import { agentResultDeliveryBatchPrompt } from "../agentRun/agentResultDeliveryPrompt";
import type { AccountSessionCarrier } from "../providers/accountSessionCarry";
import {
  admittedFolderlessConversationContext,
  type AgentRunParentContextSelection,
} from "../agentRun/agentRunParentContext";
import {
  branchHandoffRecord,
  restartHandoffRecord,
  conversationHandoffRefusalMessage,
  providerSwitchHandoffRecord,
  withHandoverSummary,
  selectionBelongsToThread,
  type ConversationHandoffRefusal,
} from "../agentRun/conversationHandoff";
import {
  coveredAgentResultDeliveryMembers,
  validateAgentResultDelivery,
} from "../agentRun/agentResultDeliveryBatch";
import { sideTaskReportDeliveryPrompt } from "../sideTasks/sideTaskReportDeliveryPrompt";
import type { SideTaskReportEntry } from "../sideTasks/sideTaskReportStore";
import {
  HELPER_QUESTION_MARK_REFUSAL,
  type HelperQuestionAdmission,
} from "../agentRun/hostOnlyDelivery";
import {
  SIDE_TASK_REPORT_MARK_REFUSAL,
  type SideTaskReportAdmission,
} from "../sideTasks/sideTaskReports";
import { Schema } from "effect";
import { Effect } from "effect";
import {
  normalizeModelLimitEvidence,
  unavailableProviderServiceLimits,
  type ProviderModelLimitEvidence,
} from "@octant/provider-sdk/context-facts";
import {
  attachmentMediaTypeToModality,
  validateFolderlessTurnInput,
} from "@octant/provider-sdk/thread-conformance";
import {
  contextSourceKey,
  ContextHarnessError,
  ContextHarnessService,
  reusableContextSummaryIds,
  type SessionConversationMessage,
} from "../context/contextHarnessService";
import { makeContextSummaryGenerator } from "../context/contextSummaryGenerator";
import { deriveCatalogEpoch, type CapabilityCatalogEntry } from "../context/capabilityCatalog";
import type { ProviderCapacityScheduler } from "../context/providerCapacityScheduler";
import {
  ConcurrencyConflict,
  JournalWriteFailed,
  ThreadIdInUse,
  persistenceFailureMessage,
} from "../persistence/journalErrors";
import { readRoutesForThreadId } from "../persistence/threadIdentity";
import type { PersistenceService } from "../persistence/persistenceService";
import type { SqliteConnection } from "../persistence/sqlitePort";
import { ProjectionApplicationFailed } from "../persistence/projection";
import {
  FOLDERLESS_SETTINGS_AGGREGATE_ID,
  readAggregateVersion,
  readFolderlessAttempt,
  readFolderlessThreadBootstrapThreads,
  readFolderlessThreadIdsWithRunningAttempts,
  readFolderlessTurnAttachmentIds,
  readThreadWorkState,
  purgeThreadContent,
  writeFolderlessContent,
} from "../persistence/folderlessThreadProjection";
import { readUsageResumeState } from "../persistence/usageResumeProjection";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import { carryModelContextWindowFacts } from "../providers/modelContextWindowFacts";
import {
  modelEvidenceFromObservedState,
  modelWindowConfidence,
  withProfileMaxOutput,
} from "../providers/providerContextFacts";
import { resolveModelContextWindow } from "@octant/domain/model-context-window";
import type { ReviewedModelManifest } from "../providers/reviewedModelManifest";
import { threadMoveHeld } from "../persistence/threadMoveOwnership";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { journalThreadMessageSteered } from "../messageQueue/threadMessageSteeredRecord";
import { createDiagnosticsFailureIncidentEvent } from "../diagnosticsExportService";
import { FolderlessAttachmentStore } from "./folderlessAttachmentStore";
import {
  folderlessAttachedFiles,
  folderlessHistoryAttachedTexts,
  MAX_FOLDERLESS_ATTACHED_TEXT_CHARACTERS,
} from "./folderlessAttachedFiles";
import { FolderlessScratchStore } from "./folderlessScratchStore";
import {
  FolderlessTurnRunner,
  type AppManagedToolSet,
  type FolderlessTurnRunnerOptions,
} from "./folderlessTurnRunner";
import { createWebSearchTools } from "./research/webSearchTools";
import type {
  NativeHarnessTurnAdmission,
  NativeHarnessTurnScope,
} from "../harness/nativeHarnessTurnObserver";
import { restartContinuationId } from "../harness/restartContinuation";
import type { RestartContinuationReadiness } from "../harness/threadRestartContinuation";
import type { TurnEndSummary } from "../metrics/turnEnd";
import type { ThreadTitleRequest } from "../automaticModels/threadTitle";
import type { LiveTurnMcpServerAttachment, LiveTurnRegistry } from "../liveTurn/liveTurnRegistry";
import type { ThreadToolCallRecorders } from "../threadToolCallRecorder";
import type { ResearchRouteDecision, ResearchRouter } from "./research/researchRouter";
import { SearxngEndpointRejected, validateSearxngEndpoint } from "./research/searxngEndpoint";
import {
  ThreadWorkService,
  ThreadWorkServiceError,
  type ThreadWorkCommandResult,
} from "./threadWorkService";
import { MultiModelRouteService } from "./multiModelRouteService";
import {
  decodeArchivedThreadsCursor,
  isArchivedThreadsLimit,
  pageOfArchivedThreads,
  type ArchivedThreadsPosition,
} from "../archivedThreadsPage";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";
import {
  INHERITED_MARK_REFUSAL,
  journalWithInheritedMark,
  type InheritedExternalContentMark,
  type RecordExternalContentIngestion,
} from "../context/inheritedExternalContentMark";
import type { RuntimeOutsideContentMarking } from "../context/runtimeOutsideContentMark";
import { STOP_CONFIRMATION_MS } from "../stopConfirmation";
import { isRoutineHostScope } from "../routineHostScope";
import type { ThreadRuntimeScratch } from "../providers/providerRuntimeScratch";
import type { ComposerPromptAdmit } from "../composer/composerPromptAdmission";
import { accountRunsThreads, harnessOffRefusal } from "../harness/octantHarnessSwitch";

const RESEARCH_TOOL_NAME = WEB_SEARCH_TOOL_DEFINITION.name;
const DEFAULT_FOLDERLESS_PERSONALITY_INSTRUCTIONS = "Be calm, direct, and useful.";
const THREAD_ID_IN_USE_MESSAGE = "That thread ID is already in use.";
/**
 * What a turn is planned against when neither the provider nor the reviewed
 * catalog named the model's window. It is an estimate, journaled as the
 * `conservative-fallback` source and never shown as the model's window. A floor
 * of a few thousand tokens left a thread's earlier turns out, or summarised
 * them, after a few messages, and blocked a request that alone passed it, on
 * models with room for far more. A window this size admits an ordinary thread
 * whole and leaves a model with a smaller window to say so itself.
 */
const FALLBACK_FOLDERLESS_CONTEXT_WINDOW = 256_000;
const FALLBACK_FOLDERLESS_MAX_OUTPUT = 1_024;

type ConfiguredFolderlessSettings = FolderlessSettings & {
  readonly defaultProviderInstanceId: ProviderInstanceId;
  readonly defaultModelId: ProviderModelId;
};

const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
/** Shared empty set so the default hidden-thread lookup allocates nothing per read. */
const EMPTY_HIDDEN_THREAD_IDS: ReadonlySet<string> = new Set();
/**
 * Said to the user when a Side Chat's source thread can no longer be read.
 * The sidecar refuses the turn instead of answering about a thread it cannot
 * see, so a deleted or newly unauthorized source is never mistaken for an
 * empty conversation.
 */
const SIDE_CHAT_SOURCE_UNREADABLE =
  "The thread this Side Chat is about can no longer be read, so this Side Chat cannot answer about it.";
/**
 * Consecutive turns a Side Chat may say "unchanged" before the full snapshot
 * is sent again. A provider that keeps its own history may also compact it,
 * and a snapshot summarized away would leave the model answering from a
 * paraphrase; resending now and then bounds how stale that can get.
 */
const MAX_SIDE_CHAT_UNCHANGED_TURNS = 4;
const SIDE_CHAT_READ_TOOL_NAMES: ReadonlySet<string> = new Set([
  SIDE_CHAT_LIST_FILES_TOOL_NAME,
  SIDE_CHAT_SEARCH_FILES_TOOL_NAME,
  SIDE_CHAT_READ_FILE_TOOL_NAME,
]);

/**
 * The aggregates whose rows can feed one text thread's event stream, all keyed
 * by the thread id. Chat frames are not confined to the thread.text stream:
 * work-list and follow-up updates journal on their own aggregates, and a
 * session's compaction settles on the context ledger.
 */
const FOLDERLESS_STREAM_AGGREGATE_TYPES = [
  "thread.text",
  "thread-work-list",
  "thread-follow-up",
] as const;

const FOLDERLESS_EVENT_NAMES = new Set([
  "text.settings-updated@1",
  "thread.created@1",
  "thread.updated@1",
  "thread.transcript-rewound@1",
  "thread.text.turn-created@1",
  "thread.text.attempt-updated@1",
  "thread.text.attempt-response-appended@1",
  "thread.text.attempt-tool-step@1",
  "thread.text.turn-loop-noticed@1",
  "thread.text.turn-loop-stopped@1",
  "thread.text.turn-stall-noticed@1",
  "thread.text.turn-route-decided@1",
  "thread.text.attachment-updated@1",
  "thread.text.citation-recorded@1",
  "thread.work-updated@1",
  "thread.follow-up-updated@1",
  "thread.text.deletion-requested@1",
  "thread.text.deleted@1",
]);

/** The context-ledger events that end a compaction of a text thread's session. */
const COMPACTION_SETTLED_EVENT_NAMES = new Set<string>([
  CONTEXT_COMPACTION_EVENT_NAMES.completed,
  CONTEXT_COMPACTION_EVENT_NAMES.failed,
]);

/**
 * How long streamed deltas share one journal append, so the authoritative
 * journal commits once per burst instead of once per token: a 775-delta
 * reply used to commit 775 times. A burst is also flushed by every full
 * attempt persist, so no delta outlives the turn that streamed it; a process
 * crash loses at most this window's unflushed deltas, never a committed one.
 */
const STREAMED_DELTA_BATCH_WINDOW_MS = 100;

/**
 * The most deltas one burst holds before it commits, whatever the window
 * says. A provider streaming as fast as it can filled one 100 ms window with
 * nearly 600 deltas, and the single commit that held them (the Stop's own
 * attempt persist among them) took 1.4 s, so Stop waited that long to settle.
 */
const STREAMED_DELTA_BATCH_MAX_DELTAS = 64;

/**
 * The thread as one route actually runs it.
 *
 * Multi-model pool routing can send a turn to a different provider instance or
 * model than the thread selected. Model option values belong to the selected
 * model and are validated against its declared options, so an alternate
 * candidate runs on provider defaults instead of inheriting settings it never
 * declared. Every derivation of a routed thread — the turn's execution thread
 * and each attempt's run — goes through here, so preflight and the driver
 * agree on which options this route carries.
 */
/**
 * Whether an appended envelope's frame would only repeat what the next
 * envelope already answers. Both are read back as the same attempt's current
 * state for a subscriber without `appended`, so the earlier one of two
 * consecutive appended events of one attempt can be dropped from its replay.
 * An envelope the projection cannot decode is never superseded: it still
 * reaches `#toEventFrame`, which decides what a strict reader makes of it.
 */
function appendedEnvelopeSuperseded(
  envelope: {
    readonly eventName: string;
    readonly payload: unknown;
  },
  next:
    | {
        readonly eventName: string;
        readonly payload: unknown;
      }
    | undefined,
): boolean {
  if (next === undefined || next.eventName !== "thread.text.attempt-response-appended@1")
    return false;
  try {
    return (
      String(decodeFolderlessAttemptResponseAppended(envelope.payload).attemptId) ===
      String(decodeFolderlessAttemptResponseAppended(next.payload).attemptId)
    );
  } catch {
    return false;
  }
}

function threadAsRoutedFor(
  thread: ThreadWithoutFolder,
  route: {
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
  },
): ThreadWithoutFolder {
  const routed: ThreadWithoutFolder = {
    ...thread,
    providerInstanceId: route.providerInstanceId,
    modelId: route.modelId,
  };
  // Model options are declared against one provider instance's model. Two
  // compatible endpoints commonly expose the same model id, so the whole
  // routing identity has to match before the selected options travel with it.
  if (
    String(route.modelId) === String(thread.modelId) &&
    String(route.providerInstanceId) === String(thread.providerInstanceId)
  ) {
    return routed;
  }
  const { modelOptionValues: _selectedModelOptions, ...withoutOptions } = routed;
  return withoutOptions;
}

/**
 * What a provider reports about serving one turn, for the selected model.
 *
 * `appManagedTools` is the effective support for that model rather than the
 * provider-wide flag: an endpoint whose deployments are verified one at a time
 * reports the provider as unsupported while the selected model does accept the
 * app's tools, and the turn runs against the model.
 */
function providerTurnFacts(
  probe: ProviderProbeResult,
  appManagedTools: ProviderCapabilitySupport,
): FolderlessProviderTurnFacts {
  return {
    readiness: probe.readiness,
    models: probe.models.map((model) => model.id),
    capabilities: { ...probe.capabilities, appManagedTools },
  };
}

/**
 * Streaming is what a folderless turn is: an instance that does not report it cannot
 * serve the conversation. Research capability is not listed here because the
 * research router already decides which backend a thread's routing resolves to
 * — including `automatic`, which may land on either — so the route decision is
 * the single check a candidate has to pass.
 */
const FOLDERLESS_TURN_REQUIRED_CAPABILITIES: ReadonlyArray<FolderlessProviderCapabilityName> = [
  "streaming",
];

function poolCandidateKey(candidate: MultiModelPoolCandidate): string {
  return `${candidate.hostId}:${candidate.providerInstanceId}:${candidate.modelId}`;
}

/**
 * Comparable standard-API cost rank for one pooled candidate, derived from the
 * checked-in pricing table. Local Ollama models and unpriced/custom models stay
 * `undefined` so fallback fails closed as `cost-not-comparable` unless the pool
 * explicitly allows higher-cost fallback.
 */
function poolCandidateCostRank(
  driverKind: ProviderDriverKind,
  modelId: string,
): number | undefined {
  if (driverKind === "ollama") return undefined;
  return estimateModelCostRank(modelId);
}

/**
 * The blocks a plan actually sends, in request order.
 *
 * The plan is what this turn is journaled under, so the request has to be
 * derived from it rather than assembled beside it. An entry the plan omitted or
 * reserved is not part of this request, and a `summarized` one costs nothing
 * because the summary that replaced it carries the material instead — sending
 * either would put text in the request that the journaled plan says is not
 * there, and spend budget the plan did not account for.
 */
function dispatchedProviderContext(
  blocks: ReadonlyArray<{
    readonly entryId: ContextEntryId;
    readonly block: ProviderContextBlock;
  }>,
  plan: ContextPlan,
): ReadonlyArray<ProviderContextBlock> {
  const sent = new Set(
    plan.entries.flatMap((entry) =>
      entry.state === "omitted" || entry.state === "reserved" || entry.state === "summarized"
        ? []
        : [String(entry.entryId)],
    ),
  );
  return blocks.flatMap(({ entryId, block }) => (sent.has(String(entryId)) ? [block] : []));
}

/**
 * Whether the plan leaves out any of the earlier conversation it was offered,
 * to fit or because it was cut. A summarized message is carried by its
 * summary and does not count.
 */
function conversationLeftOut(context: FolderlessTurnContextPlan): boolean {
  const conversation = new Set(context.conversationMaterial.map((item) => String(item.entryId)));
  return context.snapshot.next.plan.entries.some(
    (entry) =>
      conversation.has(String(entry.entryId)) &&
      (entry.state === "omitted" || entry.state === "truncated"),
  );
}

/**
 * The plan as sent to a continued session: the planned earlier conversation
 * stays in the plan, which still accounts for it, and is left out of the send
 * because the session already holds it. A continued session is never handed a
 * conversation over, so every planned conversation block is one it holds.
 */
function withoutHeldConversation(context: FolderlessTurnContextPlan): FolderlessTurnContextPlan {
  const held = new Set(context.conversationMaterial.map((item) => String(item.entryId)));
  return {
    ...context,
    providerContext: dispatchedProviderContext(
      context.providerBlocks.filter((item) => !held.has(String(item.entryId))),
      context.snapshot.next.plan,
    ),
  };
}

export interface FolderlessAttachmentUploadInput {
  readonly threadId: ThreadId;
  readonly attachmentId: FolderlessAttachmentId;
  readonly displayName: string;
  readonly mediaType: string;
  readonly bytes: Uint8Array;
  readonly signal?: AbortSignal;
}

interface FolderlessTurnContextPlan {
  readonly subject: ContextSubjectRef;
  readonly snapshot: ContextInspectorSnapshot;
  /**
   * Every block this turn could send, in request order and keyed by the context
   * entry it came from. Compaction replans the turn, so the dispatch has to be
   * rebuildable from a plan that is not the one these blocks were first
   * filtered by.
   */
  readonly providerBlocks: ReadonlyArray<{
    readonly entryId: ContextEntryId;
    readonly block: ProviderContextBlock;
  }>;
  readonly providerContext: ReadonlyArray<ProviderContextBlock>;
  /**
   * Canonical transcript text keyed by context entry, so context maintenance
   * can summarize exactly the conversation material the plan dropped without
   * re-reading the thread through a second path.
   */
  readonly conversationMaterial: ReadonlyArray<{
    readonly entryId: ContextEntryId;
    readonly content: string;
  }>;
}

interface PreparedFolderlessTurn {
  readonly inputsCurrent?: () => boolean;
  readonly sideChatSourceReceipt?: SideChatSourceReceipt;
  readonly nativeSession?: FolderlessAttempt;
  readonly inputReceipt?: ConversationInputReceipt;
  /** The images Sees images described for this attempt, journaled with it. */
  readonly describedImages?: FolderlessAttempt["describedImages"];
  /** The words the model gets for those images, sent with the person's message. */
  readonly describedContext?: ReadonlyArray<string>;
  /**
   * The text of attached files the model does not take natively, sent with
   * the person's message because Chat has no folder to name a file in.
   */
  readonly attachedTextContext?: ReadonlyArray<string>;
  /**
   * The words as content rows, written in the same journal transaction as the
   * attempt that names them, so a send refused before that leaves none behind.
   */
  readonly describedContents?: ReadonlyArray<PreparedFolderlessContent>;
  /**
   * Set when the turn starts a new provider session with the thread's earlier
   * conversation handed over as text. The record is journaled with the turn's
   * attempt; the blocks are already in `context`.
   */
  readonly handoff?: FolderlessAttemptHandoff;
  /**
   * The thread as this turn actually runs it. Preparation can move a turn onto
   * the user's fallback route, and the attempt has to record the provider and
   * model the turn ran on rather than the one the thread selected.
   */
  readonly executionThread: ThreadWithoutFolder;
  readonly context: FolderlessTurnContextPlan;
  readonly attachments: ReadonlyArray<ProviderAttachmentInput>;
  readonly researchRoute: ResearchRouteDecision;
  readonly serviceLimits: ProviderServiceLimits;
  readonly appManagedTools?: AppManagedToolSet;
  readonly attachedMcpServers?: ReadonlyArray<LiveTurnMcpServerAttachment>;
  readonly extensionSelections: ReadonlyArray<ExtensionSelection>;
}

export interface FolderlessThreadServiceExecutionContext {
  /** Host-only revalidation after asynchronous preparation, before durable admission. */
  readonly admissionCurrent?: () => boolean;
  /**
   * Whether the request that sent a turn still stands (its window's authority
   * and the request itself), read only while Sees images describes the
   * turn's images, so a revoked or abandoned send sends no further image.
   */
  readonly imagesCurrent?: () => boolean;
  /**
   * A renderer window the caller speaks for; absent for host-owned callers
   * (usage-limit recovery) that have no window to attach.
   */
  readonly windowId?: WindowId;
  /**
   * Who a thread or settings change is journaled as: the paired device the
   * route resolved it for. Absent, the change is the local person's.
   */
  readonly actor?: EventActor;
  /**
   * `user` when the person sent the command, from a window on this host or a
   * device they paired, as the route resolved it. Only the person answers a
   * question that asks for a secret; absent, a secret answer is refused.
   */
  readonly initiator?: "user" | "agent";
  /**
   * An outside agent's grant sent this, through the ordinary route: its
   * grant's scope stands in as the window, so the window alone cannot say
   * it is not the person. Set only by the route; absent, it is not one.
   */
  readonly fromOutsideAgent?: boolean;
  /**
   * The person's own route said they typed this message into a composer. Set
   * only by that route, never read from the command, so a caller inside the
   * host and a restricted or agent session cannot claim it.
   */
  readonly typedByPerson?: true;
  /**
   * Who wrote the message when it was not the person here, as the caller
   * inside the host or the route knew it. Kept on the turn and read by no
   * decision. Host-only: the wire command cannot carry it.
   */
  readonly sender?: MessageSender;
  readonly connectorTransferSignal?: AbortSignal;
  /** One-hop coordination calls cannot expose the coordination tool again. */
  readonly coordinationDepth?: number;
  /**
   * Set by the host's own usage-limit recovery when it dispatches the
   * authorized retry: the send is not the person re-engaging, so the thread's
   * rest fields are preserved rather than cleared the way a person's retry
   * clears them. Host-only: the wire commands cannot carry it.
   */
  readonly limitRecovery?: boolean;
  /**
   * Set only by the host's "and continue there" when it retries the stopped
   * attempt: the retry runs on the account the thread was handed to, not the
   * stopped attempt's limited one. Host-only: the wire commands cannot carry it.
   */
  readonly continuesOnThreadAccount?: true;
  /**
   * Set only by the host's usage-limit defaults when the person's "Resume at
   * reset by default" setting arms a resume: the record says so. No wire
   * command carries it.
   */
  readonly usageResumeOrigin?: "default";
  /**
   * Called once a sent, retried or resumed turn is journaled and before it
   * runs, for a caller that must answer as soon as the message is in rather
   * than when the reply ends. It is handed what the command itself answers.
   */
  readonly onTurnAccepted?: (accepted: FolderlessThreadCommandResult) => void;
  /**
   * The outside-content mark a thread this command creates starts with, set
   * by a host caller that makes it from a marked thread (a follow-up).
   * Host-only: the wire commands cannot carry it.
   */
  readonly inheritedMark?: InheritedExternalContentMark;
  /**
   * Set by the host when it sends a turn itself with no window: a Chat
   * routine's run or a follow-up. The turn then takes the host-run tool set
   * rather than none. Host-only: the wire commands cannot carry it.
   */
  readonly hostRun?: true;
}

interface PreparedFolderlessContent {
  readonly reference: FolderlessContentReference;
  readonly input: {
    readonly contentId: string;
    readonly threadId: string;
    readonly role: "user" | "assistant" | "research" | "snippet";
    readonly body: string;
    readonly digest: string;
    readonly byteLength: number;
  };
}

export function prepareFolderlessContent(
  contentId: string,
  threadId: ThreadId,
  role: PreparedFolderlessContent["input"]["role"],
  body: string,
): PreparedFolderlessContent {
  const digest = createHash("sha256").update(body).digest("hex");
  const byteLength = new TextEncoder().encode(body).byteLength;
  const validated = decodeFolderlessContentBody({
    contentId,
    role,
    body,
    digest,
    byteLength,
  });
  return {
    reference: {
      contentId: validated.contentId,
      digest: validated.digest,
      byteLength: validated.byteLength,
    },
    input: {
      contentId: String(validated.contentId),
      threadId: String(threadId),
      role: validated.role,
      body: validated.body,
      digest: validated.digest,
      byteLength: validated.byteLength,
    },
  };
}

export interface FolderlessThreadServiceOptions {
  /** Gives each turn the thread's durable folder for runtime scratch. */
  readonly runtimeScratch?: Pick<ThreadRuntimeScratch, "forLaunch">;
  readonly resolveSideChatReturns?: SideChatReturnResolver;
  /** Where a running turn's start time and latest step are kept for the navigation read. */
  readonly liveTurns?: LiveTurnRegistry;
  /** Running child subagent counts keyed by parent thread id, for sidebar rows. */
  readonly runningSubagentCounts?: () => ReadonlyMap<string, number>;
  /** Keeps each attempt's tool-call input and output in purgeable storage; absent keeps none. */
  readonly toolCallRecorders?: ThreadToolCallRecorders;
  /**
   * How many tool calls an attempt keeps: the person's setting, read when an
   * attempt starts. Absent reads as the default.
   */
  readonly toolStepsPerTurn?: () => number;
  /**
   * Whether the agent's own harness approval is waiting on a person in this
   * thread. Its turn is parked then, not executing, so the navigation row says
   * the thread needs the person.
   */
  readonly awaitsHarnessApproval?: (threadId: string) => boolean;
  /** A side task or child run the thread started that is not done, which holds every settle. */
  readonly unfinishedWork?: (threadId: string) => ThreadUnfinishedWork | undefined;
  /**
   * Told, outside the thread's admission, when a usage-limit handoff moved a
   * thread whose person asked to continue there. The host then sends the
   * stopped turn once on the account the thread now runs on.
   */
  readonly onUsageLimitHandedOff?: (input: {
    readonly threadId: ThreadId;
    readonly turnId: FolderlessTurnId;
    readonly stopId: string;
    readonly toProviderInstanceId: ProviderInstanceId;
  }) => void;
  readonly conversationInputTransfer?: Pick<ConversationInputTransfer, "prepare">;
  readonly connectorHistory?: ConnectorHistoryPolicy;
  /**
   * Carries a thread's session to another account of the same provider on the
   * first turn after a move; absent, every such move hands over as text.
   */
  readonly accountSessionCarrier?: AccountSessionCarrier;
  readonly attachmentStore?: FolderlessAttachmentStore;
  readonly beforeAttachmentPurge?: (threadId: ThreadId) => Promise<void>;
  readonly persistence: PersistenceService;
  /**
   * Journals the outside-content mark a thread made from a marked thread
   * starts with. Without it such a thread is refused; an unmarked source
   * needs nothing.
   */
  readonly recordExternalContentIngestion?: RecordExternalContentIngestion;
  /** Marks a thread whose runtime read outside content with its own tools. */
  readonly outsideContentMarks?: RuntimeOutsideContentMarking;
  /** Strict for a thread now (`createStrictResolver`); absent reads as Strict. */
  readonly resolveStrict?: (threadId: string) => boolean;
  readonly dataDirectory: string;
  readonly uuid: () => string;
  readonly clock: () => string;
  readonly driver: (
    providerInstanceId: ReturnType<typeof decodeProviderInstanceId>,
  ) => ProviderDriver;
  readonly contextHarness: ContextHarnessService;
  readonly capacityScheduler: ProviderCapacityScheduler;
  readonly spendCeiling?: {
    readonly admit: import("../spendCeilingService").SpendCeilingService["admit"];
    readonly settle: import("../spendCeilingService").SpendCeilingService["settle"];
    readonly recordBackgroundSummaryUsage?: import("../context/backgroundSummarySpend").RecordBackgroundSummaryUsage;
  };
  /** The notes connector apps left for the model, sent with each turn. */
  readonly connectorAppNotes?: FolderlessTurnRunnerOptions["connectorAppNotes"];
  readonly researchRouter: ResearchRouter;
  /**
   * Whether the host's data policy leaves a web search backend eligible, given
   * the SearXNG address Chat settings hold or are saving. Absent, the address
   * alone decides, as the list reads before its person saves one.
   */
  readonly webSearchReady?: (folderlessSearxngBaseUrl: string | undefined) => boolean;
  readonly threadWork: ThreadWorkService;
  readonly turnTimeoutMs?: number;
  /**
   * The host's stalled-turn limit in milliseconds, `null` when it is Off,
   * read as each turn starts. Absent uses the default limit.
   */
  readonly stalledTurnLimitMs?: (turn: StalledTurnScope) => number | null;
  /**
   * The longest one provider tool call pauses the stalled-turn clock, in
   * milliseconds, `null` when that bound is Off, read as each turn starts.
   * Absent uses the default bound.
   */
  readonly providerToolCallPauseLimitMs?: () => number | null;
  /**
   * Deadline for the maintenance request that compacts a turn's dropped
   * conversation. The turn awaits it before dispatching the user's own
   * message, so it is bounded separately from the turn itself.
   */
  readonly contextMaintenanceTimeoutMs?: number;
  /**
   * Bound on the maintenance request's teardown, separate from the deadline on
   * the request itself. The user's send waits behind both.
   */
  readonly contextMaintenanceShutdownTimeoutMs?: number;
  /**
   * Settle window before the one re-probe a provider change is allowed. This
   * command path probes the driver directly, so a provider still running its
   * first (cold) spawn can answer "unavailable"/"checking" even though it is
   * about to report ready; one settle lets that probe land instead of
   * rejecting a valid first send.
   */
  readonly providerChangeProbeSettleMs?: number;
  /**
   * How long a Stop on a provider that shares one process across threads waits
   * for the runtime to confirm the turn ended before recording it unconfirmed.
   */
  readonly stopConfirmationMs?: number;
  readonly providerRuntimeRegistry?: ProviderRuntimeRegistryLike;
  /**
   * Sees images: describes a turn's images for a model that cannot read
   * them, or refuses with the reason. Absent, such a turn is refused as before.
   */
  readonly describeImages?: (input: {
    readonly thread: ThreadWithoutFolder;
    readonly images: ReadonlyArray<TurnImage>;
    readonly signal?: AbortSignal;
  }) => Promise<TurnImagesDescription>;
  readonly resolveAppManagedTools?: (input: {
    readonly windowId: WindowId;
    readonly thread: ThreadWithoutFolder;
    /** The turn the tools serve; a retry or resume names the turn it runs again. */
    readonly turnId?: FolderlessTurn["id"];
    readonly threadMentionIds?: ReadonlyArray<MentionableThreadId>;
    readonly coordinationDepth?: number;
  }) => AppManagedToolSet | undefined;
  readonly resolveExtensionSelectionContext?: FolderlessExtensionSelectionContextResolver;
  /**
   * The connectors the person marked to be offered in every new thread. A new
   * thread or a branch keeps the list it was created with, so a later change
   * to the marks never alters a running thread's tools.
   */
  readonly newThreadOfferIds?: () => ReadonlyArray<ToolExtensionId>;
  /** Who sent a follow-up turn journaled before a turn kept its sender. */
  readonly olderFollowUpSenders?: ReturnType<typeof olderFollowUpSenders>;
  /**
   * Whether model roles are set up for helpers, read when a thread's helper
   * choice names them. Absent, none are.
   */
  readonly helperModelRolesSetUp?: () => boolean;
  /**
   * Runs Verify tools for a direct-endpoint model nobody has verified yet,
   * where a turn starts. Never rejects: a model it could not verify takes the
   * turn without tools.
   */
  readonly verifyModelToolsOnFirstUse?: (
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ) => Promise<void>;
  /**
   * The host's check of a turn's words before the turn is admitted: a
   * leading artifact command becomes the request it stands for, or is
   * refused, so no provider ever receives it.
   */
  readonly admitPrompt?: ComposerPromptAdmit;
  /**
   * The turn's Computer tool, offered on every eligible turn without a
   * composer selection; undefined when the turn cannot use it.
   */
  /**
   * The app-managed tools a turn the host sends with no window takes
   * (`hostRun`): only those that need no window, bound to the thread's own
   * Project. Absent, such a turn takes none.
   */
  readonly resolveHostRunTools?: (input: {
    readonly thread: ThreadWithoutFolder;
    readonly turnId?: FolderlessTurn["id"];
  }) => AppManagedToolSet | undefined;
  readonly resolveComputerUseTools?: (input: {
    readonly thread: ThreadWithoutFolder;
    readonly windowId: WindowId;
  }) => AppManagedToolSet | undefined;
  /**
   * The person-memory block for this thread's turn, or undefined when the
   * turn gets none (memory off, the thread or its Project kept out, or a
   * principal other than a window on this host).
   */
  readonly personMemoryBlock?: (input: {
    readonly thread: ThreadWithoutFolder;
    readonly windowId: WindowId | undefined;
    /** The turn starts a provider session that does not resume an earlier one. */
    readonly startsFreshSession: boolean;
  }) => string | undefined;
  /** Records that the person typed a turn's message, once the turn is journaled. */
  readonly markTurnTyped?: (input: {
    readonly threadId: string;
    readonly projectId?: string | undefined;
    readonly turnId: string;
  }) => void;
  /**
   * The instructions the person wrote for Octant, as standing blocks in their
   * order. Every turn gets them, whoever started it: they grant nothing.
   */
  readonly octantInstructionBlocks?: (input: {
    readonly thread: ThreadWithoutFolder;
  }) => ReadonlyArray<OctantInstructionsBlock>;
  /**
   * The native harness around a turn on a provider it drives: stable
   * instructions in front of the context, and the completed reply observed
   * for follow-ups and the advisor. Absent means turns run without it.
   */
  readonly nativeHarness?: {
    readonly contextFor: (scope: NativeHarnessTurnScope) => ReadonlyArray<ProviderContextBlock>;
    /** The turn's record of tool calls about to take effect (toolEffects/toolEffectLedger.ts). */
    readonly toolEffects?: (turn: {
      readonly threadId: string;
      readonly turnId: string;
    }) => TurnToolEffects;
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
        readonly contextSubject?: ContextSubjectRef;
      },
    ) => Promise<void>;
    readonly noteRetry?: (scope: NativeHarnessTurnScope, notice: HarnessRetryNotice) => void;
    readonly clearRetry?: (scope: NativeHarnessTurnScope) => void;
  };
  /**
   * text threads that are hidden sidecars. A Side Chat sidecar is an
   * ordinary text thread that must not appear in Recents, Unfiled, or Project
   * nesting; hiding it here rather than in the renderer means every client of
   * this host sees the same list, and the sidecar is still fully readable by
   * id from its Side Chat tab. Absent means nothing is hidden.
   */
  readonly hiddenThreadIds?: () => ReadonlySet<string>;
  /** Unlike a Side Chat, Navigator owns its conversation across ordinary cleanup. */
  readonly navigatorThreadId?: () => ThreadId | undefined;
  /**
   * Resolves the source-thread context a Side Chat sidecar's turn runs with.
   *
   * A sidecar is a lane *about* another thread, so the thread it is about is
   * part of every one of its turns whether or not the user added a `#thread`
   * chip. The host owns that link and re-derives the principal's Open
   * authority over the source thread on every send, so the renderer can
   * neither name a different source nor widen what the sidecar may read.
   *
   * `undefined` means this thread is not a sidecar and the turn is ordinary
   * Chat. Absent option means this host records no sidecars at all.
   */
  readonly resolveSideChatSourceContext?: (input: {
    readonly sidecarThreadId: ThreadId;
    readonly windowId?: WindowId;
    /**
     * Names of the read-only source file tools this turn actually offers, so
     * the framing never promises a tool the provider was not given.
     */
    readonly readToolNames?: ReadonlyArray<string>;
  }) => Promise<SideChatSourceContext | undefined>;
  /**
   * Resolves the `#thread` mentions a turn names.
   *
   * The command carries ids only. The host re-derives this send's principal
   * Open authority over each named thread and reads its bounded transcript
   * itself, so a mention contributes exactly what the sender may still read at
   * the moment they send — never a transcript the renderer resolved earlier,
   * and never one it composed. Resolution happens per turn, so nothing a
   * mention contributed is stored on the turn or replayed by the next one.
   */
  readonly resolveThreadMentionContext?: (input: {
    readonly threadMentionIds: ReadonlyArray<MentionableThreadId>;
    /** The thread whose turn names the mentions; a marked mention marks it. */
    readonly readerThreadId: string;
    readonly windowId?: WindowId;
    readonly dialogueEnabled?: boolean;
    readonly observeConnectorSource?: (source: ConnectorHistoryHandoffSource) => void;
  }) => Promise<ReadonlyArray<FolderlessThreadMentionContext>>;
  /**
   * Gathers per-candidate runtime facts for multi-model pool routing.
   * Injectable so tests can supply synthetic facts directly; the production
   * default probes each candidate's configured provider instance and derives
   * `costRank` from the checked-in standard API pricing table (leaving unknown
   * or local models undefined so fallback fails closed unless opted in).
   * Composer capability selection is not yet supported, so
   * `requiredCapabilities` and `supportedCapabilities` stay empty.
   */
  readonly issueContext?: GithubIssueContextPort;
  readonly linearIssueContext?: LinearIssueContextPort;
  readonly gatherMultiModelRuntimeFacts?: (input: {
    readonly pool: MultiModelPool;
    readonly mode: ThreadRoute;
    readonly activeHostId: HostId;
  }) => Promise<ReadonlyArray<MultiModelCandidateRuntimeFacts>>;
  /**
   * Reviewed context limits for models no provider reports limits for. Absent,
   * or empty, leaves the conservative built-in limits in place.
   */
  readonly reviewedModelManifest?: ReviewedModelManifest;
  /**
   * Read access to journaled subagent runs. A `thread.text.deliverAgentResult`
   * command resolves the named run here, so the turn it begins is provably
   * the reply of a run that belongs to this thread — never text a caller
   * supplied. Without it, the host cannot deliver results to this thread.
   */
  readonly agentRuns?: {
    readonly getById: (runId: AgentRunId) => AgentRun | undefined;
    readonly resultText: (runId: AgentRunId) => string | undefined;
    /**
     * Whether the person started this run from a side task this thread
     * offered, so its result is not worded as one the thread's agent
     * delegated. Absent reads every run as delegated.
     */
    readonly startedFromSideTask?: (run: AgentRun) => boolean;
  };
  /**
   * Read access to journaled side-task reports. A `thread.text.deliverSideTaskReport`
   * command resolves the named reports here, so the turn it begins is provably
   * the report of a side task that owes this thread — never text a caller
   * supplied. Absent means this host delivers no side-task reports into Chat.
   */
  readonly sideTaskReports?: SideTaskReportAdmission;
  /**
   * Helpers' waiting questions. A `thread.text.deliverHelperQuestion` command is
   * admitted only while each named question waits on the thread, and its
   * note is composed here. Absent means this host wakes no text thread for
   * a helper's question.
   */
  readonly helperQuestions?: HelperQuestionAdmission & {
    readonly note: (threadId: string, requests: ReadonlyArray<HelperQuestionRequest>) => string;
  };
}

/**
 * What the host could resolve about a sidecar's source thread at send time.
 *
 * `unreadable` is deliberately not "no context": a Side Chat whose source
 * thread was deleted or is no longer openable by this principal must say so
 * rather than answer a question about that thread from nothing.
 */
export type SideChatSourceContext =
  | {
      readonly kind: "resolved";
      /** Framed, bounded, read-only transcript of the source thread. */
      readonly text: string;
      readonly receipt?: SideChatSourceReceipt;
      readonly transcriptProviderInstanceId?: ProviderInstanceId;
    }
  | { readonly kind: "unreadable" };

/**
 * What the host could resolve about one `#thread` mention this turn names.
 *
 * `unreadable` is reported rather than dropped: the user's own message still
 * shows the chip they typed, so a mention the host refused must be stated as
 * unread instead of leaving the model to treat an absent thread as one it was
 * shown. It carries no title, mode, or placement, so a refused Open leaks
 * nothing beyond the opaque id the sender already had.
 */
export type FolderlessThreadMentionContext =
  | {
      readonly kind: "resolved";
      readonly threadId: MentionableThreadId;
      /** Framed, bounded, read-only transcript of the mentioned thread. */
      readonly text: string;
    }
  | { readonly kind: "unreadable"; readonly threadId: MentionableThreadId };

export interface ResolvedFolderlessExtensionContextEntry {
  readonly contextEntry: ContextEntry;
  readonly providerContext?: ProviderContextBlock;
}

export type FolderlessExtensionSelectionContextResolver = (input: {
  readonly phase: "send" | "replay" | "resume" | "provider-handoff";
  readonly thread: ThreadWithoutFolder;
  readonly selections: ReadonlyArray<ExtensionSelection>;
  readonly windowId?: WindowId;
  /**
   * Leave out the connectors the thread was created with: the turn's model
   * cannot carry Octant's tools, so they are skipped rather than failing it.
   */
  readonly skipOffered?: true;
}) => Promise<{
  readonly selections: ReadonlyArray<ExtensionSelection>;
  readonly entries: ReadonlyArray<ResolvedFolderlessExtensionContextEntry>;
  readonly toolSet?: AppManagedToolSet;
  readonly attachedServers?: ReadonlyArray<LiveTurnMcpServerAttachment>;
}>;

interface ProviderRuntimeRegistryLike {
  readonly setObservedState: (value: unknown) => ProviderObservedState;
  readonly observedState: (instanceId: ProviderInstanceId) => ProviderObservedState | undefined;
  readonly setVerifiedToolModels: (
    instanceId: ProviderInstanceId,
    modelIds: ReadonlyArray<ProviderModelId>,
  ) => ProviderObservedState | undefined;
}

/** The thread a command names, read before it is decoded so every dispatch path can check it. */
function threadIdNamedBy(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null || !("threadId" in input)) return undefined;
  const threadId = (input as { readonly threadId?: unknown }).threadId;
  return typeof threadId === "string" ? threadId : undefined;
}

/**
 * An attachment carried by a move, under the id the destination gave it. An
 * original input a turn admitted from another thread arrives as one of these
 * too: that thread stays on the other computer, so the moved turn owns it.
 */
export interface MovedFolderlessAttachment {
  readonly attachmentId: FolderlessAttachmentId;
  readonly displayName: string;
  readonly mediaType: FolderlessAttachmentMediaType;
  readonly bytes: Uint8Array;
}

/** A folderless conversation carried by a move, as the destination opens it. */
export interface MovedFolderlessThreadImport {
  readonly moveId: string;
  /** The id the move planned for the thread before it existed. */
  readonly threadId: ThreadId;
  readonly title: string;
  readonly projectId?: ThreadWithoutFolder["projectId"];
  readonly externalContentIngested: boolean;
  readonly turns: ReadonlyArray<{
    readonly userText: string;
    readonly createdAt: FolderlessTurn["createdAt"];
    readonly attachments?: ReadonlyArray<MovedFolderlessAttachment>;
    readonly attempts: ReadonlyArray<{
      readonly providerInstanceId: FolderlessAttempt["providerInstanceId"];
      readonly providerSessionId: FolderlessAttempt["providerSessionId"];
      readonly modelId: FolderlessAttempt["modelId"];
      readonly contextManifestId: FolderlessAttempt["contextManifestId"];
      readonly responses: ReadonlyArray<string>;
      readonly research?: string | undefined;
      readonly citations?:
        | ReadonlyArray<import("@octant/contracts/thread-move-requests").MovedCitation>
        | undefined;
      readonly createdAt: FolderlessAttempt["createdAt"];
      readonly updatedAt: FolderlessAttempt["updatedAt"];
    }>;
  }>;
  /** Attachments the person had added to the thread and not sent yet. */
  readonly unsentAttachments?: ReadonlyArray<MovedFolderlessAttachment>;
}

/** An answer the previous host was giving when it stopped, interrupted at this start. */
export interface FolderlessAttemptCutOffByRestart {
  readonly threadId: ThreadId;
  readonly turnId: FolderlessTurn["id"];
  readonly attemptId: FolderlessAttempt["id"];
}

export class FolderlessThreadServiceError extends Error {
  override readonly name = "FolderlessThreadServiceError";

  constructor(readonly failure: FolderlessThreadFailure) {
    super(failure.message);
  }
}

/** The turn with its sender's own words beside the prompt they were framed into. */
function withReadableSender(turn: FolderlessTurn, prompt: string | undefined): FolderlessTurn {
  return turn.sender === undefined
    ? turn
    : { ...turn, sender: readableMessageSender(turn.sender, prompt) };
}

function withReadableSenders<View extends Pick<FolderlessThreadView, "turns" | "contents">>(
  view: View,
  olderFollowUp: OlderFollowUpSender | undefined,
): View {
  const bodies = new Map(view.contents.map((entry) => [String(entry.contentId), entry.body]));
  return {
    ...view,
    turns: view.turns.map((turn) => {
      const prompt = bodies.get(String(turn.userMessageRef.contentId));
      if (turn.sender !== undefined) return withReadableSender(turn, prompt);
      const sender = olderFollowUp?.(String(turn.submissionId), () => prompt);
      return sender === undefined ? turn : { ...turn, sender };
    }),
  };
}

/**
 * A text thread as {@link FolderlessThreadService.read} answers it: refused while it is
 * missing, deleting, or deleted, and carrying its journal head as its
 * version. It reads only persistence, so an area built before the service
 * (an agent run reading its Chat parent) reads a thread the same way.
 */
export function readFolderlessThreadView(
  persistence: Pick<
    PersistenceService,
    "connection" | "readThreadWithoutFolder" | "readFolderlessThreadView"
  >,
  threadId: ThreadId,
): FolderlessThreadView {
  assertReadableThreadWithoutFolder(persistence, threadId);
  const view = persistence.readFolderlessThreadView(threadId);
  if (view === undefined) {
    throw new FolderlessThreadServiceError({
      category: "invalid",
      message: THREAD_RESPONSE_MESSAGES.missing,
    });
  }
  return {
    ...view,
    thread: withFolderlessThreadHeadVersion(persistence, view.thread),
  };
}

/**
 * The text thread read rule every Open of a text thread applies, exported so
 * a reader that serves something a thread owns asks this same rule rather
 * than a copy of it. Returns the thread it admitted.
 */
export function assertReadableThreadWithoutFolder(
  persistence: Pick<PersistenceService, "readThreadWithoutFolder">,
  threadId: ThreadId,
): NonNullable<ReturnType<PersistenceService["readThreadWithoutFolder"]>> {
  const thread = persistence.readThreadWithoutFolder(threadId);
  if (thread === undefined || thread.lifecycle === "deleted") {
    throw new FolderlessThreadServiceError({
      category: "invalid",
      message: THREAD_RESPONSE_MESSAGES.missing,
    });
  }
  if (thread.lifecycle === "deleting") {
    throw new FolderlessThreadServiceError({
      category: "invalid",
      message: THREAD_RESPONSE_MESSAGES.deleting,
    });
  }
  return thread;
}

function withFolderlessThreadHeadVersion(
  persistence: Pick<PersistenceService, "connection">,
  thread: ThreadWithoutFolder,
): ThreadWithoutFolder {
  const version = readAggregateVersion(persistence.connection, "thread.text", thread.id);
  return { ...thread, version };
}

// The ordinary execution pipeline can probe runtimes, acquire scratch and
// resolve tools even for plain text. A restricted thread never enters it.
function assertOrdinaryFolderless(thread: ThreadWithoutFolder | undefined): void {
  if (thread?.toolsOff === true) {
    throw new FolderlessThreadServiceError({
      category: "unauthorized",
      message: "This action is unavailable with Tools off.",
    });
  }
}

const FOLDERLESS_COMPLETE_REFUSALS = {
  archived: "An archived thread cannot be settled.",
  executing: "Wait for the running answer to finish before settling this thread.",
  "awaiting-input": "This thread is waiting on you; answer it before settling it.",
} as const;

const FOLDERLESS_SNOOZE_REFUSALS = {
  archived: "An archived thread cannot be snoozed.",
  "awaiting-input": "This thread is waiting on you; answer it before snoozing it.",
  "wake-time-not-in-future": "Pick a wake time that is still ahead.",
} as const;

function hasAttemptInFlight(view: FolderlessThreadView | undefined): boolean {
  return (
    view?.turns
      .flatMap((turn) => turn.attempts)
      .some((attempt) => attempt.outcome === "queued" || attempt.outcome === "streaming") === true
  );
}

/** The question an attempt is parked on, if it is waiting for the person's answer. */
function openQuestion(attempt: FolderlessAttempt): FolderlessAttempt["pendingQuestion"] {
  return attempt.outcome === "waiting" ? attempt.pendingQuestion : undefined;
}

/**
 * Formats the person's answer to a question that survived a host restart so
 * the resumed or rebuilt conversation continues with their exact choice.
 */
function restoredQuestionContinuationPrompt(
  question: NonNullable<FolderlessAttempt["pendingQuestion"]>,
  answer: string,
): string {
  const lines: string[] = ["Octant restarted while waiting for an answer to your question.", ""];
  if (question.questionnaire !== undefined) {
    const validated = validateQuestionnaireAnswer(question.questionnaire, answer);
    if (validated.status === "valid") {
      const values = questionnaireAnswerValues(question.questionnaire, validated.response);
      question.questionnaire.questions.forEach((item, index) => {
        const selected = values[index] ?? [];
        lines.push(`Question: ${item.prompt}`);
        lines.push(`Answer: ${selected.join(", ")}`);
      });
      if (
        validated.response.comment !== undefined &&
        validated.response.comment.trim().length > 0
      ) {
        lines.push(`Comment: ${validated.response.comment.trim()}`);
      }
    } else {
      lines.push(`Question: ${question.prompt}`);
      lines.push(`Answer: ${answer}`);
    }
  } else {
    lines.push(`Question: ${question.prompt}`);
    lines.push(`Answer: ${answer}`);
  }
  lines.push(
    "",
    "Inspect the saved conversation and continue the unfinished request using this answer. Do not blindly repeat operations that may already have taken effect.",
  );
  return lines.join("\n");
}

export interface FolderlessThreadSubscribeOptions {
  /**
   * Put the body behind each streamed delta on its `attempt-updated` or
   * `attempt-response-appended` frame.
   */
  readonly contents?: boolean;
  /** Send a `compaction-settled` frame when a compaction of the session ends. */
  readonly compaction?: boolean;
  /**
   * Receive streamed deltas as `attempt-response-appended` frames, which carry
   * only the reference each delta appended. A subscriber that does not ask
   * still receives every delta as a full `attempt-updated` read back from the
   * projection, because a strict event reader refuses a kind it does not know.
   */
  readonly appended?: boolean;
  /**
   * Receive each tool event as an `attempt-tool-step` frame, which carries
   * only the step it changed. A subscriber that does not ask receives the
   * whole attempt instead, for the same reason.
   */
  readonly toolSteps?: boolean;
}

export class FolderlessThreadService {
  readonly #persistence: PersistenceService;
  readonly #recordExternalContentIngestion: RecordExternalContentIngestion | undefined;
  readonly #outsideContentMarks: RuntimeOutsideContentMarking | undefined;
  readonly #resolveStrict: ((threadId: string) => boolean) | undefined;
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #driver: FolderlessThreadServiceOptions["driver"];
  readonly #contextHarness: ContextHarnessService;
  readonly #capacityScheduler: ProviderCapacityScheduler;
  readonly #threadWork: ThreadWorkService;
  readonly #multiModelRoute: MultiModelRouteService;
  readonly #gatherMultiModelRuntimeFacts: NonNullable<
    FolderlessThreadServiceOptions["gatherMultiModelRuntimeFacts"]
  >;
  readonly #conversationInputTransfer: FolderlessThreadServiceOptions["conversationInputTransfer"];
  readonly #connectorHistory: ConnectorHistoryPolicy | undefined;
  readonly #accountSessionCarrier: FolderlessThreadServiceOptions["accountSessionCarrier"];
  readonly #attachmentStore: FolderlessAttachmentStore;
  readonly #beforeAttachmentPurge: FolderlessThreadServiceOptions["beforeAttachmentPurge"];
  readonly #scratchStore: FolderlessScratchStore;
  readonly #runtimeScratch: Pick<ThreadRuntimeScratch, "forLaunch"> | undefined;
  readonly #turnRunner: FolderlessTurnRunner;
  readonly #liveTurns?: LiveTurnRegistry;
  readonly #runningSubagentCounts?: () => ReadonlyMap<string, number>;
  readonly #toolCallRecorders?: ThreadToolCallRecorders;
  readonly #toolStepsPerTurn: () => number;
  readonly #awaitsHarnessApproval?: (threadId: string) => boolean;
  readonly #unfinishedWork: FolderlessThreadServiceOptions["unfinishedWork"];
  readonly #researchRouter: ResearchRouter;
  readonly #webSearchReady: (folderlessSearxngBaseUrl: string | undefined) => boolean;
  readonly #contextMaintenanceTimeoutMs?: number;
  readonly #contextMaintenanceShutdownTimeoutMs?: number;
  readonly #providerChangeProbeSettleMs: number;
  readonly #stopConfirmationMs: number;
  readonly #providerRuntimeRegistry?: ProviderRuntimeRegistryLike;
  readonly #resolveAppManagedTools?: FolderlessThreadServiceOptions["resolveAppManagedTools"];
  readonly #describeImages?: FolderlessThreadServiceOptions["describeImages"];
  readonly #nativeHarness?: FolderlessThreadServiceOptions["nativeHarness"];
  readonly #resolveExtensionSelectionContext?: FolderlessExtensionSelectionContextResolver;
  readonly #newThreadOfferIds?: () => ReadonlyArray<ToolExtensionId>;
  readonly #olderFollowUpSenders: FolderlessThreadServiceOptions["olderFollowUpSenders"];
  readonly #helperModelRolesSetUp: FolderlessThreadServiceOptions["helperModelRolesSetUp"];
  readonly #verifyModelToolsOnFirstUse: FolderlessThreadServiceOptions["verifyModelToolsOnFirstUse"];
  readonly #admitPrompt: FolderlessThreadServiceOptions["admitPrompt"];
  readonly #resolveComputerUseTools?: FolderlessThreadServiceOptions["resolveComputerUseTools"];
  readonly #resolveHostRunTools?: FolderlessThreadServiceOptions["resolveHostRunTools"];
  readonly #personMemoryBlock?: FolderlessThreadServiceOptions["personMemoryBlock"];
  readonly #markTurnTyped?: FolderlessThreadServiceOptions["markTurnTyped"];
  readonly #octantInstructionBlocks?: FolderlessThreadServiceOptions["octantInstructionBlocks"];
  readonly #hiddenThreadIds: () => ReadonlySet<string>;
  readonly #navigatorThreadId: FolderlessThreadServiceOptions["navigatorThreadId"];
  readonly #resolveSideChatReturns: SideChatReturnResolver | undefined;
  readonly #onUsageLimitHandedOff: FolderlessThreadServiceOptions["onUsageLimitHandedOff"];
  readonly #resolveSideChatSourceContext?: FolderlessThreadServiceOptions["resolveSideChatSourceContext"];
  /**
   * The Side Chat source snapshot each sidecar last prepared, by sidecar
   * thread id. In memory on purpose: after a restart the next turn simply
   * sends the full snapshot again, which is always correct.
   */
  readonly #sideChatSourceSent = new Map<
    string,
    {
      readonly digest: string;
      /** The last attempt that existed when this snapshot was prepared. */
      readonly priorAttemptId: string | undefined;
      readonly unchangedTurns: number;
    }
  >();
  readonly #resolveThreadMentionContext?: FolderlessThreadServiceOptions["resolveThreadMentionContext"];
  readonly #issueContext?: GithubIssueContextPort;
  readonly #linearIssueContext?: LinearIssueContextPort;
  readonly #reviewedModelManifest?: ReviewedModelManifest;
  readonly #agentRuns?: FolderlessThreadServiceOptions["agentRuns"];
  readonly #sideTaskReports?: FolderlessThreadServiceOptions["sideTaskReports"];
  readonly #helperQuestions?: FolderlessThreadServiceOptions["helperQuestions"];
  readonly #turns = new TurnOwnership<ThreadId, FolderlessAttempt["id"]>();
  #heldForShutdown = false;
  readonly #threadAdmissions = new Map<string, Promise<void>>();

  constructor(options: FolderlessThreadServiceOptions) {
    this.#persistence = options.persistence;
    this.#recordExternalContentIngestion = options.recordExternalContentIngestion;
    this.#outsideContentMarks = options.outsideContentMarks;
    this.#resolveStrict = options.resolveStrict;
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    this.#driver = options.driver;
    this.#contextHarness = options.contextHarness;
    this.#capacityScheduler = options.capacityScheduler;
    this.#threadWork = options.threadWork;
    this.#multiModelRoute = new MultiModelRouteService({
      persistence: options.persistence,
      uuid: options.uuid,
      clock: options.clock,
    });
    this.#gatherMultiModelRuntimeFacts =
      options.gatherMultiModelRuntimeFacts ??
      ((input) => this.#probeMultiModelRuntimeFacts(input.pool));
    this.#attachmentStore =
      options.attachmentStore ?? new FolderlessAttachmentStore(options.dataDirectory);
    this.#conversationInputTransfer = options.conversationInputTransfer;
    this.#connectorHistory = options.connectorHistory;
    this.#accountSessionCarrier = options.accountSessionCarrier;
    this.#beforeAttachmentPurge = options.beforeAttachmentPurge;
    this.#scratchStore = new FolderlessScratchStore(options.dataDirectory);
    this.#runtimeScratch = options.runtimeScratch;
    if (options.liveTurns !== undefined) this.#liveTurns = options.liveTurns;
    if (options.runningSubagentCounts !== undefined) {
      this.#runningSubagentCounts = options.runningSubagentCounts;
    }
    this.#toolStepsPerTurn = options.toolStepsPerTurn ?? (() => DEFAULT_THREAD_TOOL_STEPS_PER_TURN);
    if (options.toolCallRecorders !== undefined) {
      this.#toolCallRecorders = options.toolCallRecorders;
    }
    this.#unfinishedWork = options.unfinishedWork;
    if (options.awaitsHarnessApproval !== undefined) {
      this.#awaitsHarnessApproval = options.awaitsHarnessApproval;
    }
    this.#researchRouter = options.researchRouter;
    this.#webSearchReady =
      options.webSearchReady ?? ((address) => address !== undefined && address.trim().length > 0);
    if (options.providerRuntimeRegistry !== undefined) {
      this.#providerRuntimeRegistry = options.providerRuntimeRegistry;
    }
    if (options.reviewedModelManifest !== undefined) {
      this.#reviewedModelManifest = options.reviewedModelManifest;
    }
    if (options.agentRuns !== undefined) {
      this.#agentRuns = options.agentRuns;
    }
    if (options.sideTaskReports !== undefined) {
      this.#sideTaskReports = options.sideTaskReports;
    }
    if (options.helperQuestions !== undefined) {
      this.#helperQuestions = options.helperQuestions;
    }
    if (options.resolveAppManagedTools !== undefined) {
      this.#resolveAppManagedTools = options.resolveAppManagedTools;
    }
    if (options.describeImages !== undefined) this.#describeImages = options.describeImages;
    this.#nativeHarness = options.nativeHarness;
    if (options.resolveExtensionSelectionContext !== undefined) {
      this.#resolveExtensionSelectionContext = options.resolveExtensionSelectionContext;
    }
    this.#olderFollowUpSenders = options.olderFollowUpSenders;
    if (options.newThreadOfferIds !== undefined)
      this.#newThreadOfferIds = options.newThreadOfferIds;
    this.#helperModelRolesSetUp = options.helperModelRolesSetUp;
    this.#verifyModelToolsOnFirstUse = options.verifyModelToolsOnFirstUse;
    this.#admitPrompt = options.admitPrompt;
    if (options.resolveComputerUseTools !== undefined)
      this.#resolveComputerUseTools = options.resolveComputerUseTools;
    if (options.resolveHostRunTools !== undefined)
      this.#resolveHostRunTools = options.resolveHostRunTools;
    if (options.personMemoryBlock !== undefined)
      this.#personMemoryBlock = options.personMemoryBlock;
    if (options.markTurnTyped !== undefined) this.#markTurnTyped = options.markTurnTyped;
    if (options.octantInstructionBlocks !== undefined)
      this.#octantInstructionBlocks = options.octantInstructionBlocks;
    if (options.contextMaintenanceTimeoutMs !== undefined) {
      this.#contextMaintenanceTimeoutMs = options.contextMaintenanceTimeoutMs;
    }
    if (options.contextMaintenanceShutdownTimeoutMs !== undefined) {
      this.#contextMaintenanceShutdownTimeoutMs = options.contextMaintenanceShutdownTimeoutMs;
    }
    this.#providerChangeProbeSettleMs = options.providerChangeProbeSettleMs ?? 1_500;
    this.#stopConfirmationMs = options.stopConfirmationMs ?? STOP_CONFIRMATION_MS;
    this.#hiddenThreadIds = options.hiddenThreadIds ?? (() => EMPTY_HIDDEN_THREAD_IDS);
    this.#navigatorThreadId = options.navigatorThreadId;
    this.#resolveSideChatReturns = options.resolveSideChatReturns;
    this.#onUsageLimitHandedOff = options.onUsageLimitHandedOff;
    if (options.resolveSideChatSourceContext !== undefined) {
      this.#resolveSideChatSourceContext = options.resolveSideChatSourceContext;
    }
    if (options.resolveThreadMentionContext !== undefined) {
      this.#resolveThreadMentionContext = options.resolveThreadMentionContext;
    }
    if (options.issueContext !== undefined) {
      this.#issueContext = options.issueContext;
    }
    if (options.linearIssueContext !== undefined) {
      this.#linearIssueContext = options.linearIssueContext;
    }
    this.#turnRunner = new FolderlessTurnRunner({
      capacityScheduler: options.capacityScheduler,
      contextHarness: options.contextHarness,
      researchRouter: options.researchRouter,
      ...(options.turnTimeoutMs === undefined ? {} : { timeoutMs: options.turnTimeoutMs }),
      ...(options.stalledTurnLimitMs === undefined
        ? {}
        : { stalledTurnLimitMs: options.stalledTurnLimitMs }),
      ...(options.providerToolCallPauseLimitMs === undefined
        ? {}
        : { providerToolCallPauseLimitMs: options.providerToolCallPauseLimitMs }),
      ...(options.spendCeiling === undefined ? {} : { spendCeiling: options.spendCeiling }),
      ...(options.connectorAppNotes === undefined
        ? {}
        : { connectorAppNotes: options.connectorAppNotes }),
    });
  }

  /**
   * Server-authoritative parent-turn multi-model pool routing. Returns
   * `undefined` when the thread has no opt-in pool (the ordinary
   * single-provider path is unaffected). When a pool is set, computes exactly
   * one route decision for `turnId` WITHOUT persisting it, and — only for a
   * "selected" decision — returns an `executionThread` with
   * `providerInstanceId`/`modelId` overridden to the selected candidate,
   * mirroring the existing retry/resume provider-handoff pattern. The
   * decision is durably committed by `#sendTurn` only when its parent turn is
   * accepted; a "waiting" decision is persisted as the actionable reason
   * before the command rejects. The thread's own persisted
   * provider/model are never mutated by routing, so a later pool change only
   * ever affects the next turn's resolution (the next safe execution
   * boundary).
   */
  async #computeTurnRouting(
    thread: ThreadWithoutFolder,
    turnId: FolderlessTurn["id"],
  ): Promise<
    | undefined
    | {
        readonly decision: FolderlessTurnRouteDecision;
        readonly executionThread: ThreadWithoutFolder;
      }
  > {
    const pool = thread.multiModelPool;
    if (pool === undefined) return undefined;

    const activeHostId = LOCAL_HOST_ID;
    const mode: ThreadRoute = THREAD_ROUTE.text;
    // A disabled mixed-vendor pool remains bound to the thread's persisted
    // route.  Do not let the pool's arbitrary first candidate silently
    // become that route: a pool which omits it is invalid rather than an
    // authorization to hand the conversation to another provider.
    const inheritedCandidate = pool.candidates.find(
      (candidate) =>
        candidate.hostId === activeHostId &&
        String(candidate.providerInstanceId) === String(thread.providerInstanceId) &&
        String(candidate.modelId) === String(thread.modelId),
    );
    if (!pool.mixedVendorEnabled && inheritedCandidate === undefined) {
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category: "invalid",
          message:
            "A mixed-vendor-disabled pool must include the thread's current provider and model.",
        }),
      );
    }
    // The pool's first candidate is the request only where mixed routing is
    // enabled.  With it disabled, the persisted thread route is the parent.
    const parentCandidate = inheritedCandidate ?? pool.candidates[0];
    if (parentCandidate === undefined) {
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category: "invalid",
          message: "A multi-model pool must include at least one candidate.",
        }),
      );
    }
    const runtimeFacts = await this.#gatherMultiModelRuntimeFacts({ pool, mode, activeHostId });
    const parentFacts = runtimeFacts.find(
      (entry) => poolCandidateKey(entry.candidate) === poolCandidateKey(parentCandidate),
    );
    const parentRoutingVendorId =
      parentFacts?.routingVendorId ?? decodeMultiModelRoutingVendorId("unresolved-vendor");

    const decision = await this.#multiModelRoute.computeTurnRoute({
      threadId: thread.id,
      turnId,
      request: { pool, requiredCapabilities: [] },
      activeHostId,
      mode,
      parentRoutingVendorId,
      parentCandidate,
      runtimeFacts,
    });

    const executionThread: ThreadWithoutFolder =
      decision.decision.kind === "selected"
        ? threadAsRoutedFor(thread, decision.decision.selectedCandidate)
        : thread;

    return { decision, executionThread };
  }

  /**
   * Production per-candidate runtime-fact gatherer for multi-model pool
   * routing. Probes each candidate's configured provider instance the
   * same way single-provider Chat does, but never throws: an unconfigured,
   * disabled, or unreachable candidate is reported as ineligible runtime
   * facts rather than failing the whole resolution, so the pure policy
   * (`resolveMultiModelRoute`) can fail closed per-candidate. `costRank`
   * is derived from the checked-in standard API pricing table for known
   * models and left undefined for local or unknown models so fallback
   * never silently escalates spend when `higherCostFallbackAllowed` is
   * false. Composer capability selection is not yet supported, so
   * `supportedCapabilities` stays empty.
   */
  async #probeMultiModelRuntimeFacts(
    pool: MultiModelPool,
  ): Promise<ReadonlyArray<MultiModelCandidateRuntimeFacts>> {
    const probes = new Map<string, Promise<ProviderProbeResult | undefined>>();
    const facts: Array<MultiModelCandidateRuntimeFacts> = [];
    for (const candidate of pool.candidates) {
      facts.push(await this.#probeOneMultiModelCandidate(candidate, probes));
    }
    return facts;
  }

  async #probeOneMultiModelCandidate(
    candidate: MultiModelPoolCandidate,
    probes: Map<string, Promise<ProviderProbeResult | undefined>>,
  ): Promise<MultiModelCandidateRuntimeFacts> {
    // Host authority is known from the candidate itself.  Never resolve a
    // local provider or call its probe for a candidate owned by another host.
    if (candidate.hostId !== LOCAL_HOST_ID) {
      return this.#ineligibleMultiModelCandidate(candidate, "foreign-host");
    }
    const providerInstanceId = decodeProviderInstanceId(candidate.providerInstanceId);
    const instance = this.#persistence.readProviderInstance(providerInstanceId);
    if (instance === undefined) {
      return {
        candidate,
        routingVendorId: decodeMultiModelRoutingVendorId("unconfigured"),
        configured: false,
        readiness: "unavailable",
        modelAvailable: false,
        compatibleModes: [],
        projectAllowed: true,
        profileAllowed: true,
        supportedCapabilities: [],
        authorityAllowed: false,
      };
    }
    const routingVendorId = decodeMultiModelRoutingVendorId(instance.driverKind);
    const baseCostRank = poolCandidateCostRank(instance.driverKind, String(candidate.modelId));
    if (personalSignInRefusals(instance)?.refusesAutomaticCrossModelRouting !== undefined) {
      return {
        candidate,
        routingVendorId,
        configured: true,
        readiness: "unavailable",
        modelAvailable: false,
        compatibleModes: [],
        projectAllowed: true,
        profileAllowed: true,
        supportedCapabilities: [],
        authorityAllowed: false,
        ...(baseCostRank === undefined ? {} : { costRank: baseCostRank }),
      };
    }
    if (!accountRunsThreads(this.#persistence, instance)) {
      // A disabled instance is ineligible without constructing its driver or
      // invoking probe(), which could spawn a CLI, touch credentials, or make
      // network requests before the authority failure is recorded.
      return {
        candidate,
        routingVendorId,
        configured: true,
        readiness: "unavailable",
        modelAvailable: false,
        compatibleModes: [],
        projectAllowed: true,
        profileAllowed: true,
        supportedCapabilities: [],
        authorityAllowed: false,
        ...(baseCostRank === undefined ? {} : { costRank: baseCostRank }),
      };
    }
    try {
      let probePromise = probes.get(String(providerInstanceId));
      if (probePromise === undefined) {
        probePromise = this.#probeProvider(
          this.#driver(providerInstanceId),
          providerInstanceId,
        ).catch(() => undefined);
        probes.set(String(providerInstanceId), probePromise);
      }
      const probe = await probePromise;
      if (probe === undefined) throw new Error("Provider probe failed.");
      const probedModel = probe.models.find(
        (model) => String(model.id) === String(candidate.modelId),
      );
      // Prefer the endpoint's observed servedModelId when present (leaving
      // costRank undefined if that identity is unpriced) so a cheaper-sounding
      // deployment alias cannot masquerade as a lower-cost fallback.
      const costRank =
        probedModel?.servedModelId !== undefined
          ? poolCandidateCostRank(instance.driverKind, probedModel.servedModelId)
          : baseCostRank;
      return {
        candidate,
        routingVendorId,
        configured: true,
        readiness: probe.readiness,
        modelAvailable: probedModel !== undefined,
        compatibleModes: [THREAD_ROUTE.text],
        projectAllowed: true,
        profileAllowed: true,
        supportedCapabilities: [],
        authorityAllowed: instance.enabled,
        ...(costRank === undefined ? {} : { costRank }),
      };
    } catch {
      return {
        candidate,
        routingVendorId,
        configured: true,
        readiness: "unavailable",
        modelAvailable: false,
        compatibleModes: [],
        projectAllowed: true,
        profileAllowed: true,
        supportedCapabilities: [],
        authorityAllowed: instance.enabled,
        ...(baseCostRank === undefined ? {} : { costRank: baseCostRank }),
      };
    }
  }

  #ineligibleMultiModelCandidate(
    candidate: MultiModelPoolCandidate,
    reason: "foreign-host",
  ): MultiModelCandidateRuntimeFacts {
    return {
      candidate,
      routingVendorId: decodeMultiModelRoutingVendorId(reason),
      configured: false,
      readiness: "unavailable",
      modelAvailable: false,
      compatibleModes: [],
      projectAllowed: true,
      profileAllowed: true,
      supportedCapabilities: [],
      authorityAllowed: false,
    };
  }

  async bootstrap(): Promise<FolderlessThreadBootstrap> {
    this.#assertReady();
    const projected = this.#persistence.readFolderlessSettings();
    const hidden = this.#hiddenThreadIds();
    const settings = projected?.settings ?? this.#defaultFolderlessSettings();
    return {
      settings,
      webSearchReady: this.#webSearchReady(settings.searxngBaseUrl),
      threads: readFolderlessThreadBootstrapThreads(this.#persistence.connection, [...hidden]),
    };
  }

  /**
   * The newest page of the sidebar's rows, or the page before `before`. Only a
   * reader that asks for pages is told the list was cut, so an older reader's
   * answer does not change.
   */
  navigation(
    options: {
      readonly pages?: boolean;
      readonly before?: ArchivedThreadsPosition;
      readonly excludeToolsOff?: boolean;
    } = {},
  ): FolderlessThreadNavigation {
    this.#assertReady();
    const row = this.#navigationRows();
    const page = pageOfArchivedThreads(
      this.#persistence.readFolderlessThreadNavigation({
        excludeIds: [...this.#hiddenThreadIds()],
        ...(options.excludeToolsOff ? { excludeToolsOff: true } : {}),
        ...(options.before === undefined ? {} : { before: options.before }),
        limit: MAX_FOLDERLESS_NAVIGATION_THREADS + 1,
      }),
      MAX_FOLDERLESS_NAVIGATION_THREADS,
      "updated",
    );
    return {
      threads: page.threads.map(row),
      ...(options.pages !== true || page.nextCursor === undefined
        ? {}
        : { truncated: true, nextCursor: page.nextCursor }),
    };
  }

  /**
   * One page of archived threads, newest first, without hidden sidecars: what
   * the Archive page lists. Bootstrap and navigation list active threads only
   * and the title search answers nothing for an empty query, so archived
   * threads are read here, a page at a time.
   */
  archivedThreads(request: {
    readonly limit: number;
    readonly excludeToolsOff?: boolean;
    readonly before?: string;
    /** Only this Project's archived threads, for a memory Project's page. */
    readonly projectId?: ProjectId;
  }): FolderlessArchivedThreads {
    this.#assertReady();
    if (!isArchivedThreadsLimit(request.limit)) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Archive page size is invalid.",
      });
    }
    const before =
      request.before === undefined ? undefined : decodeArchivedThreadsCursor(request.before);
    if (request.before !== undefined && before === undefined) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Archive cursor is invalid.",
      });
    }
    const page = pageOfArchivedThreads(
      this.#persistence.readArchivedThreadsWithoutFolder({
        excludeIds: [...this.#hiddenThreadIds()],
        ...(request.excludeToolsOff ? { excludeToolsOff: true } : {}),
        ...(before === undefined ? {} : { before }),
        ...(request.projectId === undefined ? {} : { projectId: String(request.projectId) }),
        limit: request.limit + 1,
      }),
      request.limit,
      before?.order,
    );
    return {
      threads: page.threads.map((thread) => this.#withAggregateHeadVersion(thread)),
      ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
    };
  }

  /**
   * Running text threads for lightweight fleet/status polling without computing
   * subagent counts or formatting idle rows.
   */
  runningThreads(): ReadonlyArray<{
    readonly threadId: string;
    readonly title: string;
    readonly projectId?: NonNullable<FolderlessNavigationRow["projectId"]>;
    readonly turnStartedAt?: string;
  }> {
    this.#assertReady();
    // A turn can still be running on a Chat older than the newest page, so this
    // reads the running rows rather than the listing's.
    const rows = this.#persistence.readFolderlessThreadNavigation({
      excludeIds: [...this.#hiddenThreadIds()],
      executingOnly: true,
    });
    const running: Array<{
      readonly threadId: string;
      readonly title: string;
      readonly projectId?: NonNullable<FolderlessNavigationRow["projectId"]>;
      readonly turnStartedAt?: string;
    }> = [];
    for (const thread of rows) {
      if (this.#awaitsHarnessApproval?.(String(thread.id)) === true) continue;
      const live = this.#liveTurns?.read(String(thread.id));
      const turnStartedAt = live?.turnStartedAt ?? thread.turnStartedAt;
      running.push({
        threadId: String(thread.id),
        title: thread.title,
        ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
        ...(turnStartedAt === undefined ? {} : { turnStartedAt }),
      });
    }
    return running;
  }

  /**
   * One active thread's sidebar row, past the bound a listing keeps. Absent
   * for a thread that is archived, deleted or gone.
   */
  navigationRow(threadId: ThreadId): FolderlessNavigationRow | undefined {
    this.#assertReady();
    const thread = this.#persistence
      .readFolderlessThreadNavigation({ threadIds: [String(threadId)] })
      .find((candidate) => String(candidate.id) === String(threadId));
    return thread === undefined ? undefined : this.#navigationRows()(thread);
  }

  /** Every active, visible Chat's sidebar row, past the bound `navigation` keeps. */
  navigationRows(): ReadonlyArray<FolderlessNavigationRow> {
    this.#assertReady();
    const hidden = this.#hiddenThreadIds();
    const row = this.#navigationRows();
    return this.#persistence
      .readFolderlessThreadNavigation()
      .filter((thread) => !hidden.has(String(thread.id)))
      .map(row);
  }

  #navigationRows(): (thread: FolderlessNavigationRow) => FolderlessNavigationRow {
    // Read only when a row could be parked: a streaming turn is executing, and
    // navigation is read on every streaming delta.
    let questioning: ReadonlySet<string> | undefined;
    const runningSubagents = this.#runningSubagentCounts?.();
    const withSubagents = (thread: FolderlessNavigationRow): FolderlessNavigationRow => {
      const count = runningSubagents?.get(String(thread.id)) ?? 0;
      return count > 0 ? { ...thread, runningSubagentCount: count } : thread;
    };
    return (thread) => {
      // A turn parked on the agent's own approval is owed by the person,
      // not executing, the same as the boards read it. The thread keeps
      // saying so after a restart took the turn, until it is resumed.
      if (this.#awaitsHarnessApproval?.(String(thread.id)) === true) {
        return withSubagents({
          ...thread,
          executing: false,
          awaitingInput: true as const,
          awaitingKind: "approval" as const,
          askEndsOnArchive: true as const,
        });
      }
      // A turn parked on a question is owed by the person in the same
      // way, whether a provider asked it or the harness lead's own
      // `ask-user` call did, including a recoverable question that survived
      // a host restart.
      if (!thread.executing) {
        questioning ??= this.#threadsParkedOnQuestion();
      }
      if (questioning?.has(String(thread.id)) === true) {
        return withSubagents({
          ...thread,
          executing: false,
          awaitingInput: true as const,
          awaitingKind: "user-input" as const,
        });
      }
      // Only a row projected as executing speaks for a live turn; a stale
      // registry entry can never make an idle row look busy.
      const live = thread.executing ? this.#liveTurns?.read(String(thread.id)) : undefined;
      return withSubagents(live === undefined ? thread : { ...thread, ...live });
    };
  }

  search(query: string): ReadonlyArray<ThreadWithoutFolder> {
    this.#assertReady();
    const hidden = this.#hiddenThreadIds();
    return this.#persistence
      .searchFolderlessThreads(query)
      .filter((thread) => !hidden.has(String(thread.id)))
      .map((thread) => this.#withAggregateHeadVersion(thread));
  }

  /**
   * Message-body search. Same listing authority as title search and bootstrap:
   * deleted threads stay out of the projection query, and hidden sidecars are
   * filtered here so a caller never learns they exist.
   */
  searchTranscript(
    query: string,
    options?: { readonly excludeToolsOff: boolean },
  ): FolderlessTranscriptSearch {
    this.#assertReady();
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      return { query: "", hits: [], truncated: false };
    }
    if (trimmed.length > MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Transcript search query is too long.",
      });
    }
    const hidden = new Set(this.#hiddenThreadIds());
    if (options?.excludeToolsOff) {
      for (const thread of this.#persistence.readThreadsWithoutFolder()) {
        if (thread.toolsOff) hidden.add(thread.id);
      }
    }
    return {
      query: trimmed,
      ...this.#persistence.searchFolderlessTranscript(trimmed, hidden),
    };
  }

  /**
   * The threads search may look in: active and archived threads, never a
   * deleted one or a hidden Side Chat sidecar, as transcript search lists.
   */
  listSearchableThreads(): ReadonlyArray<ThreadWithoutFolder> {
    this.#assertReady();
    const hidden = this.#hiddenThreadIds();
    return this.#persistence
      .readThreadsWithoutFolder()
      .filter(
        (thread) =>
          (thread.lifecycle === "active" || thread.lifecycle === "archived") &&
          !hidden.has(String(thread.id)),
      );
  }

  // Text can resume a restored attempt in a new turn. A file needs the
  // original waiting tool and must never follow the answer into that turn.
  #liveQuestionFiles(attempt: FolderlessAttempt): FolderlessAttempt {
    const question = attempt.pendingQuestion;
    if (question?.attachmentKinds === undefined || this.#turns.executions.has(String(attempt.id)))
      return attempt;
    const { attachmentKinds: _kinds, imageMediaTypes: _types, ...pendingQuestion } = question;
    return { ...attempt, pendingQuestion };
  }

  #liveQuestionView(view: FolderlessThreadView): FolderlessThreadView {
    return {
      ...view,
      turns: view.turns.map((turn) =>
        turn.attempts.some((attempt) => attempt.pendingQuestion?.attachmentKinds !== undefined)
          ? { ...turn, attempts: turn.attempts.map((attempt) => this.#liveQuestionFiles(attempt)) }
          : turn,
      ),
    };
  }

  read(threadId: ThreadId): FolderlessThreadView {
    return withReadableSenders(
      this.#liveQuestionView(readFolderlessThreadView(this.#persistence, threadId)),
      this.#olderFollowUpSenders?.(String(threadId)),
    );
  }

  /** Check a reader's reach without loading the transcript, even for a held event stream. */
  readThread(threadId: ThreadId): ThreadWithoutFolder {
    return assertReadableThreadWithoutFolder(this.#persistence, threadId);
  }

  readForTools(threadId: ThreadId): FolderlessThreadView {
    assertOrdinaryFolderless(this.readThread(threadId));
    return this.read(threadId);
  }

  /**
   * One page of the thread's active turns for a client that opens on the
   * newest and loads the rest on request. It runs the same check as `read`
   * before reading anything. An anchor that is not an active turn of this
   * thread, because it never was or an edit has since superseded it, is
   * `stale`: the client drops its earlier pages and reads the newest again.
   */
  readWindow(threadId: ThreadId, request: FolderlessThreadWindowRequest): FolderlessThreadWindow {
    this.#assertReadableThread(threadId);
    const anchor =
      request.before !== undefined
        ? ({ kind: "before", turnId: request.before } as const)
        : request.after !== undefined
          ? ({ kind: "after", turnId: request.after } as const)
          : request.through !== undefined
            ? ({ kind: "through", turnId: request.through } as const)
            : ({ kind: "newest" } as const);
    const read = this.#persistence.readFolderlessThreadWindow(threadId, {
      limit: request.limit,
      anchor,
    });
    if (read.kind === "missing") {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: THREAD_RESPONSE_MESSAGES.missing,
      });
    }
    if (read.kind === "stale") {
      throw new FolderlessThreadServiceError({
        category: "stale",
        message: "That message is no longer part of this conversation.",
      });
    }
    return {
      ...read.window,
      view: {
        ...withReadableSenders(
          this.#liveQuestionView(read.window.view),
          this.#olderFollowUpSenders?.(String(threadId)),
        ),
        thread: this.#withAggregateHeadVersion(read.window.view.thread),
      },
    };
  }

  /**
   * Whether this thread is one a Needs you row may name: an active, listed
   * thread filed under no Project or an active memory Project, the same test the
   * pending questions pass. Chat has no per-window authority.
   */
  listsActiveThread(threadId: string): boolean {
    this.#assertReady();
    if (this.#hiddenThreadIds().has(threadId)) return false;
    const thread = (() => {
      try {
        return this.#persistence.readThreadWithoutFolder(decodeThreadId(threadId));
      } catch {
        // Not a text thread id.
        return undefined;
      }
    })();
    if (thread === undefined || thread.lifecycle !== "active" || thread.toolsOff === true)
      return false;
    return thread.projectId === undefined || this.#isActiveMemoryProject(thread.projectId);
  }

  /**
   * Whether a waiting question left behind by a previous host process can be
   * answered cleanly in a continuation turn. Secret questions cannot: their
   * live in-memory provider channel died with the old process and secrets are
   * never journaled or sent as plain conversation text. Provider-owned
   * sessions require a persisted resume cursor so the continuation resumes
   * the same conversation.
   */
  #canRecoverRestoredQuestion(
    thread: ThreadWithoutFolder,
    attempt: FolderlessAttempt,
    question: NonNullable<FolderlessAttempt["pendingQuestion"]>,
  ): boolean {
    // A permission decision belongs to its original live callback. Never
    // turn an answer into a new conversational message after a restart.
    if (question.secret === true || question.questionnaire?.personOnly === true) return false;
    if (thread.lifecycle !== "active" || thread.toolsOff) return false;
    if (thread.projectId !== undefined && !this.#isActiveMemoryProject(thread.projectId))
      return false;
    let ownership: "provider" | "host" | "host-resumable" | undefined;
    try {
      ownership = this.#driver(
        decodeProviderInstanceId(attempt.providerInstanceId),
      ).conversationOwnership;
    } catch {
      return false;
    }
    if (ownership === "provider" && attempt.resumeCursor === undefined) return false;
    return true;
  }

  /**
   * Recoverable questions from waiting attempts that survived a host restart
   * on active, visible threads whose latest active turn is still parked on
   * them.
   */
  #restoredPendingQuestions(): ReadonlyArray<{
    readonly thread: ThreadWithoutFolder;
    readonly turn: FolderlessTurn;
    readonly attempt: FolderlessAttempt;
    readonly question: NonNullable<FolderlessAttempt["pendingQuestion"]>;
  }> {
    let rows: ReadonlyArray<{ readonly thread_id: string }>;
    try {
      rows = this.#persistence.connection
        .prepare(
          `SELECT DISTINCT a.thread_id
           FROM text_attempt_projection AS a
           INNER JOIN thread_projection AS t
             ON t.stream = 'thread.text' AND t.thread_id = a.thread_id
           WHERE t.lifecycle = 'active'
             AND json_extract(a.attempt_json, '$.outcome') = 'waiting'
             AND json_extract(a.attempt_json, '$.pendingQuestion') IS NOT NULL`,
        )
        .all() as ReadonlyArray<{ readonly thread_id: string }>;
    } catch {
      return [];
    }
    if (rows.length === 0) return [];
    const hidden = this.#hiddenThreadIds();
    const restored: Array<{
      readonly thread: ThreadWithoutFolder;
      readonly turn: FolderlessTurn;
      readonly attempt: FolderlessAttempt;
      readonly question: NonNullable<FolderlessAttempt["pendingQuestion"]>;
    }> = [];
    for (const row of rows) {
      if (hidden.has(row.thread_id) || this.#turns.active.has(row.thread_id)) continue;
      let threadId: ThreadId;
      try {
        threadId = decodeThreadId(row.thread_id);
      } catch {
        continue;
      }
      const thread = this.#persistence.readThreadWithoutFolder(threadId);
      if (thread === undefined || thread.lifecycle !== "active" || thread.toolsOff) continue;
      if (thread.projectId !== undefined && !this.#isActiveMemoryProject(thread.projectId))
        continue;
      const view = this.#persistence.readFolderlessThreadView(thread.id);
      if (view === undefined || hasAttemptInFlight(view)) continue;
      const tail = activeFolderlessTurns(view.turns).at(-1);
      const attempt = tail?.attempts.at(-1);
      if (
        tail === undefined ||
        attempt === undefined ||
        this.#turns.executions.has(String(attempt.id))
      )
        continue;
      const question = openQuestion(attempt);
      if (question === undefined) continue;
      if (!this.#canRecoverRestoredQuestion(thread, attempt, question)) continue;
      restored.push({ thread, turn: tail, attempt, question });
    }
    return restored;
  }

  /**
   * The threads whose running or restart-restored attempt is parked on a
   * question this host can accept an answer for, the same attempts
   * {@link listPendingQuestions} lists.
   */
  #threadsParkedOnQuestion(): ReadonlySet<string> {
    const threads = new Set<string>();
    for (const attemptId of this.#turns.executions.keys()) {
      const attempt = this.#persistence.readFolderlessAttempt(attemptId);
      if (attempt !== undefined && openQuestion(attempt) !== undefined) {
        threads.add(String(attempt.threadId));
      }
    }
    for (const item of this.#restoredPendingQuestions()) {
      threads.add(String(item.thread.id));
    }
    return threads;
  }

  /** Whether this thread's live attempt can still take this question's answer. */
  hasOpenQuestion(input: {
    readonly threadId: string;
    readonly attemptId: string;
    readonly requestId: string;
  }): boolean {
    return (
      this.#turns.current(input.threadId, input.attemptId)?.signal.aborted === false &&
      this.#turnRunner.hasOpenQuestion(input.attemptId, input.requestId)
    );
  }

  /**
   * Questions running or restart-restored attempts in this host are parked on,
   * each with what `thread.text.answerTurnQuestion` needs. Only visible, active
   * threads without a folder qualify, either outside a Project or in an active
   * memory Project. The attempt must be able to receive or resume with an
   * answer. The caller checks that the route is enabled.
   */
  listPendingQuestions(): ReadonlyArray<PendingRequest> {
    this.#assertReady();
    const hidden = this.#hiddenThreadIds();
    const pending: PendingRequest[] = [];
    const seenAttempts = new Set<string>();
    const appendQuestion = (
      thread: ThreadWithoutFolder,
      turn: FolderlessTurn,
      attempt: FolderlessAttempt,
      question: NonNullable<FolderlessAttempt["pendingQuestion"]>,
    ) => {
      if (seenAttempts.has(String(attempt.id))) return;
      seenAttempts.add(String(attempt.id));
      const expectedVersion = this.#withAggregateHeadVersion(thread).version;
      pending.push({
        mode: THREAD_ROUTE.text,
        kind: "question",
        ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
        threadId: thread.id,
        threadTitle: thread.title,
        text: question.prompt,
        options: question.options,
        ...(question.questionnaire === undefined ? {} : { questionnaire: question.questionnaire }),
        ...(question.attachmentKinds !== undefined && this.#turns.executions.has(String(attempt.id))
          ? {
              attachmentKinds: question.attachmentKinds,
              ...(question.imageMediaTypes === undefined
                ? {}
                : { imageMediaTypes: question.imageMediaTypes }),
            }
          : {}),
        // A secret question's row finds the thread; only its masked field answers it.
        ...(question.secret === true ? { secret: true } : {}),
        // A question carries no time of its own; journaling it is the
        // attempt's last update while the turn stays parked on it.
        requestedAt: attempt.updatedAt,
        answer: {
          threadId: thread.id,
          expectedVersion,
          turnId: turn.id,
          attemptId: attempt.id,
          requestId: question.requestId,
        },
      });
    };
    for (const threadId of this.#turns.active.keys()) {
      if (hidden.has(threadId)) continue;
      const thread = this.#persistence.readThreadWithoutFolder(decodeThreadId(threadId));
      if (thread === undefined || thread.lifecycle !== "active" || thread.toolsOff) continue;
      if (thread.projectId !== undefined && !this.#isActiveMemoryProject(thread.projectId))
        continue;
      const view = this.#persistence.readFolderlessThreadView(thread.id);
      if (view === undefined) continue;
      for (const turn of view.turns) {
        for (const attempt of turn.attempts) {
          const question = openQuestion(attempt);
          if (question === undefined || !this.#turns.executions.has(String(attempt.id))) continue;
          appendQuestion(thread, turn, attempt, question);
        }
      }
    }
    for (const item of this.#restoredPendingQuestions()) {
      appendQuestion(item.thread, item.turn, item.attempt, item.question);
    }
    return pending;
  }

  async execute(
    input: unknown,
    executionContext?: FolderlessThreadServiceExecutionContext,
  ): Promise<FolderlessThreadCommandResult | ThreadWorkCommandResult> {
    try {
      this.#assertTextThreadsEnabled();
      const named = threadIdNamedBy(input);
      if (named !== undefined) this.#assertNotMoving(named);
      const command = decodeFolderlessThreadCommand(input);
      if ("threadId" in command && command.threadId !== undefined) {
        assertOrdinaryFolderless(this.#persistence.readThreadWithoutFolder(command.threadId));
      }
      if (
        command.kind === THREAD_COMMAND.text.sendTurn ||
        command.kind === THREAD_COMMAND.text.retryTurn ||
        command.kind === THREAD_COMMAND.text.resumeTurn ||
        command.kind === THREAD_COMMAND.text.deliverAgentResult ||
        command.kind === THREAD_COMMAND.text.deliverSideTaskReport ||
        command.kind === THREAD_COMMAND.text.deliverHelperQuestion
      )
        this.#refuseUnattendedTurn(command.threadId, executionContext);
      switch (command.kind) {
        case THREAD_COMMAND.text.addWorkItem:
        case THREAD_COMMAND.text.editWorkItem:
        case THREAD_COMMAND.text.cancelWorkItem:
        case THREAD_COMMAND.text.completeWorkItem:
        case THREAD_COMMAND.text.reopenWorkItem:
        case THREAD_COMMAND.text.reorderWorkItems:
        case THREAD_COMMAND.text.openFollowUp:
        case THREAD_COMMAND.text.completeFollowUp:
          return await this.#threadWork.execute(command);
        case THREAD_COMMAND.text.create:
          // A thread starts at Use Settings unless the person chose otherwise.
          if (command.helperModel !== undefined)
            this.#requireHelperModel(command.helperModel, executionContext);
          return await this.#createThread(command, executionContext?.inheritedMark);
        case THREAD_COMMAND.text.setHelperModel:
          this.#requireHelperModel(command.helperModel, executionContext);
          return await this.#withThreadAdmission(command.threadId, () =>
            this.#updateThread(command, executionContext?.actor),
          );
        case THREAD_COMMAND.text.rename:
        case THREAD_COMMAND.text.move:
        case THREAD_COMMAND.text.changeLifecycle:
        case THREAD_COMMAND.text.pin:
        case THREAD_COMMAND.text.complete:
        case THREAD_COMMAND.text.setAutoSettle:
        case THREAD_COMMAND.text.reopen:
        case THREAD_COMMAND.text.snooze:
        case THREAD_COMMAND.text.wake:
        case THREAD_COMMAND.text.changeProvider:
        case THREAD_COMMAND.text.selectMultiModelPool:
        case THREAD_COMMAND.text.changeResearch:
        case THREAD_COMMAND.text.changeInstructions:
        case THREAD_COMMAND.text.setRestartContinuation:
          return await this.#withThreadAdmission(command.threadId, () =>
            this.#updateThread(command, executionContext?.actor),
          );
        case THREAD_COMMAND.text.moveAccount:
          return await this.#withThreadAdmission(command.threadId, () =>
            this.#moveThreadAccount(command, executionContext?.actor),
          );
        case THREAD_COMMAND.text.setUsageLimitHandoff:
          return await this.#withThreadAdmission(command.threadId, () =>
            this.#updateThread(command, executionContext?.actor),
          );
        case THREAD_COMMAND.text.updateSettings:
          return await this.#updateThread(command, executionContext?.actor);
        case THREAD_COMMAND.text.sendTurn:
          return await this.#sendTurn(command, executionContext);
        case THREAD_COMMAND.text.deliverAgentResult:
          return await this.#deliverAgentResult(command, executionContext);
        case THREAD_COMMAND.text.deliverSideTaskReport:
          return await this.#deliverSideTaskReport(command, executionContext);
        case THREAD_COMMAND.text.deliverHelperQuestion:
          return await this.#deliverHelperQuestion(command, executionContext);
        case THREAD_COMMAND.text.rewind:
          return await this.#withThreadAdmission(command.threadId, () =>
            this.#rewindThread(command),
          );
        case THREAD_COMMAND.text.branch:
          return await this.#withThreadAdmission(command.threadId, () =>
            this.#branchThread(command),
          );
        case THREAD_COMMAND.text.retryTurn:
          return await this.#retryTurn(command, executionContext);
        case THREAD_COMMAND.text.resumeTurn:
          return await this.#resumeTurn(command, executionContext);
        case THREAD_COMMAND.text.interruptTurn:
          return await this.#interruptTurn(command);
        case THREAD_COMMAND.text.forceStopTurn:
          return await this.#forceStopTurn(command);
        case THREAD_COMMAND.text.answerTurnQuestion:
          return await this.#answerTurnQuestion(
            command,
            executionContext?.initiator,
            executionContext,
          );
        case THREAD_COMMAND.text.snoozeAtUsageReset:
          return await this.#withThreadAdmission(command.threadId, () =>
            this.#snoozeAtUsageReset(command, executionContext?.actor),
          );
        case THREAD_COMMAND.text.scheduleUsageResume:
          return await this.#withThreadAdmission(command.threadId, () =>
            this.#scheduleUsageResume(command, executionContext?.usageResumeOrigin),
          );
        case THREAD_COMMAND.text.cancelUsageResume:
          return await this.#withThreadAdmission(command.threadId, () =>
            this.#cancelUsageResume(command),
          );
        case THREAD_COMMAND.text.delete:
          await this.#withThreadAdmission(command.threadId, () => this.#requestDeletion(command));
          // Queue cleanup can wait for an admission that needs this thread lock.
          return await this.finalizePendingDeletion(command.threadId);
        default:
          throw new FolderlessThreadServiceError({
            category: "invalid",
            message: "This thread does not support that command.",
          });
      }
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  async uploadAttachment(input: FolderlessAttachmentUploadInput): Promise<FolderlessAttachment> {
    this.#assertTextThreadsEnabled();
    const threadId = decodeThreadId(input.threadId);
    return await this.#withThreadAdmission(threadId, () => this.#uploadAttachment(input, threadId));
  }

  async #uploadAttachment(
    input: FolderlessAttachmentUploadInput,
    threadId: ThreadId,
  ): Promise<FolderlessAttachment> {
    this.#requireActiveThread(threadId);
    if (this.#attachmentStore.isQueued(threadId, input.attachmentId)) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Attachment belongs to a queued message.",
      });
    }
    if (input.bytes.byteLength === 0) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Attachment must not be empty.",
      });
    }
    const existing = this.#persistence.connection
      .prepare(
        "SELECT thread_id, attachment_json FROM text_attachment_projection WHERE attachment_id = ?",
      )
      .get(String(input.attachmentId)) as
      | { readonly thread_id: string; readonly attachment_json: string }
      | undefined;
    if (existing !== undefined && String(existing.thread_id) !== String(threadId)) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Attachment ID is already owned by another thread.",
      });
    }
    // The same file again under the same id is one upload whose answer was
    // lost, so it is answered as before and journalled no second time.
    if (existing !== undefined) {
      const held = decodeFolderlessAttachment(JSON.parse(existing.attachment_json));
      if (
        held.status === "finalized" &&
        held.mediaType === input.mediaType &&
        (await this.#attachmentStore.holdsSame({
          folderlessThreadId: threadId,
          folderlessAttachmentId: input.attachmentId,
          displayName: input.displayName,
          bytes: input.bytes,
        }))
      )
        return held;
    }
    const staged = await this.#attachmentStore.stage({
      folderlessThreadId: threadId,
      folderlessAttachmentId: input.attachmentId,
      displayName: input.displayName,
      bytes: input.bytes,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    const finalized = await this.#attachmentStore.finalize(staged);
    const attachment = decodeFolderlessAttachment({
      id: finalized.folderlessAttachmentId,
      threadId,
      displayName: finalized.displayName,
      mediaType: input.mediaType,
      byteLength: finalized.size,
      digest: finalized.hash,
      status: "finalized",
      createdAt: decodeTimestamp(this.#clock()),
    });
    const version = readAggregateVersion(this.#persistence.connection, "thread.text", threadId);
    try {
      this.#persistence.journal.append({
        aggregate: { aggregateType: "thread.text", aggregateId: threadId },
        expectedVersion: version,
        events: [
          this.#pending("thread.text.attachment-updated@1", {
            kind: "attachment-updated",
            attachment,
          }),
        ],
      });
    } catch (error) {
      await this.#attachmentStore
        .remove(threadId, finalized.folderlessAttachmentId)
        .catch(() => undefined);
      throw error;
    }
    return attachment;
  }

  async readAttachment(
    threadId: ThreadId,
    attachmentId: FolderlessAttachmentId,
  ): Promise<Uint8Array> {
    return (await this.readAttachmentWithMetadata(threadId, attachmentId)).bytes;
  }

  async readAttachmentWithMetadata(
    threadId: ThreadId,
    attachmentId: FolderlessAttachmentId,
  ): Promise<{ readonly bytes: Uint8Array; readonly metadata: FolderlessAttachment }> {
    assertOrdinaryFolderless(assertReadableThreadWithoutFolder(this.#persistence, threadId));
    const row = this.#persistence.connection
      .prepare("SELECT attachment_json FROM text_attachment_projection WHERE attachment_id = ?")
      .get(attachmentId) as { readonly attachment_json: string } | undefined;
    if (row === undefined) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Attachment was not found.",
      });
    }
    const metadata = decodeFolderlessAttachment(JSON.parse(row.attachment_json));
    if (String(metadata.threadId) !== String(threadId) || metadata.status !== "finalized") {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Attachment is not available.",
      });
    }
    const bytes = await this.#attachmentStore.read({
      folderlessThreadId: threadId,
      folderlessAttachmentId: attachmentId,
      displayName: metadata.displayName,
      size: metadata.byteLength,
      hash: metadata.digest,
      finalizedAt: metadata.createdAt,
    });
    return { bytes, metadata };
  }

  async discardAttachment(
    rawThreadId: ThreadId,
    rawAttachmentId: FolderlessAttachmentId,
  ): Promise<FolderlessAttachment> {
    this.#assertTextThreadsEnabled();
    const threadId = decodeThreadId(rawThreadId);
    const attachmentId = decodeFolderlessAttachmentId(rawAttachmentId);
    return await this.#withThreadAdmission(threadId, async () => {
      this.#requireActiveThread(threadId);
      // Refuse before the metadata event: retaining bytes cannot undo a purged projection.
      if (this.#attachmentStore.isQueued(threadId, attachmentId)) {
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message: "Attachment belongs to a queued message.",
        });
      }
      const row = this.#persistence.connection
        .prepare("SELECT attachment_json FROM text_attachment_projection WHERE attachment_id = ?")
        .get(String(attachmentId)) as { readonly attachment_json: string } | undefined;
      if (row === undefined) {
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message: "Attachment was not found.",
        });
      }
      const attachment = decodeFolderlessAttachment(JSON.parse(row.attachment_json));
      if (String(attachment.threadId) !== String(threadId)) {
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message: "Attachment is not available.",
        });
      }
      if (attachment.status === "purged") return attachment;
      const referenced =
        this.#persistence
          .readFolderlessThreadView(threadId)
          ?.turns.some((turn) =>
            turn.attachmentIds.some((id) => String(id) === String(attachmentId)),
          ) ?? false;
      if (referenced || attachment.turnId !== undefined) {
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message:
            "Attachments to sent messages are part of the conversation and cannot be discarded.",
        });
      }
      const purged = decodeFolderlessAttachment({ ...attachment, status: "purged" });
      const version = readAggregateVersion(this.#persistence.connection, "thread.text", threadId);
      this.#persistence.journal.append({
        aggregate: { aggregateType: "thread.text", aggregateId: threadId },
        expectedVersion: version,
        events: [
          this.#pending("thread.text.attachment-updated@1", {
            kind: "attachment-updated",
            attachment: purged,
          }),
        ],
      });
      await this.#attachmentStore.remove(threadId, attachmentId).catch(() => undefined);
      return purged;
    });
  }

  async *subscribe(
    threadId: ThreadId,
    afterSequence: number,
    signal?: AbortSignal,
    options?: FolderlessThreadSubscribeOptions,
  ): AsyncGenerator<FolderlessThreadEventFrame, number> {
    this.#assertReadableThread(threadId);
    // The slices that hold this thread's frames, each read through the
    // (aggregate, sequence) index by the aggregate id the thread keys. A held
    // stream wakes on every machine change, so a global journal replay would
    // scan and decode every other thread's events on each wake; these reads
    // touch only this thread's rows and still merge back to global journal
    // order.
    const aggregateTypes =
      options?.compaction === true
        ? [...FOLDERLESS_STREAM_AGGREGATE_TYPES, "context-ledger"]
        : FOLDERLESS_STREAM_AGGREGATE_TYPES;
    let cursor = afterSequence;
    while (!signal?.aborted) {
      const batches = aggregateTypes.map((aggregateType) =>
        this.#persistence.journal.replayAggregateBySequence({
          aggregateType,
          aggregateId: String(threadId),
          afterSequence: cursor,
          limit: 100,
        }),
      );
      const events = batches
        .flat()
        .toSorted((left, right) => left.globalSequence - right.globalSequence);
      if (events.length === 0) break;
      for (const [index, envelope] of events.entries()) {
        cursor = envelope.globalSequence;
        if (
          options?.compaction === true &&
          COMPACTION_SETTLED_EVENT_NAMES.has(envelope.eventName)
        ) {
          const frame = this.#toCompactionFrame(threadId, envelope);
          if (frame !== undefined) yield frame;
          continue;
        }
        if (!FOLDERLESS_EVENT_NAMES.has(envelope.eventName)) continue;
        // A strict reader that did not opt in sees each appended envelope as
        // a whole attempt read back from the projection, and consecutive
        // envelopes of one attempt all answer with the same current state:
        // only the last of a run needs to become a frame. Without this, a
        // replay of one long streamed reply read the attempt row once more
        // for every delta it journaled.
        if (
          options?.appended !== true &&
          envelope.eventName === "thread.text.attempt-response-appended@1" &&
          appendedEnvelopeSuperseded(envelope, events[index + 1])
        ) {
          continue;
        }
        const frame = this.#toEventFrame(
          threadId,
          envelope,
          options?.contents === true,
          options?.appended === true,
          options?.toolSteps === true,
        );
        if (frame === undefined) continue;
        yield frame;
      }
      if (batches.every((batch) => batch.length < 100)) break;
    }
    // The thread's last scanned row. A held stream that resumes from the last
    // frame it sent re-reads only this thread's later rows, never the
    // journal's unrelated tail.
    return cursor;
  }

  async finalizePendingDeletion(threadId: ThreadId): Promise<FolderlessThreadCommandResult> {
    this.#assertReady();
    const thread = this.#persistence.readThreadWithoutFolder(threadId);
    if (thread === undefined) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: THREAD_RESPONSE_MESSAGES.missing,
      });
    }
    if (thread.lifecycle === "deleted") {
      return { kind: "deleted", threadId, deletedAt: thread.updatedAt };
    }
    if (thread.lifecycle !== "deleting") {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Thread is not awaiting purge.",
      });
    }
    const pending = this.#persistence.readPendingFolderlessPurges();
    if (!pending.some((entry) => String(entry.threadId) === String(threadId))) {
      const existing = this.#persistence.readThreadWithoutFolder(threadId);
      if (existing?.lifecycle === "deleted") {
        return decodeFolderlessThreadPublicEvent({
          kind: "deleted",
          threadId,
          deletedAt: decodeTimestamp(this.#clock()),
        });
      }
    }
    await this.#beforeAttachmentPurge?.(threadId);
    await this.#attachmentStore.purgeThread(threadId);
    await this.#scratchStore.purge(threadId);
    purgeThreadContent(this.#persistence.connection, String(threadId));
    const deletedAt = decodeTimestamp(this.#clock());
    const version = readAggregateVersion(this.#persistence.connection, "thread.text", threadId);
    this.#persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: threadId },
      expectedVersion: version,
      events: [
        this.#pending("thread.text.deleted@1", {
          kind: "deleted",
          threadId,
          deletedAt,
        }),
      ],
    });
    return { kind: "deleted", threadId, deletedAt };
  }

  async recoverPendingDeletions(): Promise<void> {
    for (const pending of this.#persistence.readPendingFolderlessPurges()) {
      try {
        await this.finalizePendingDeletion(pending.threadId);
      } catch {
        // The durable deleting state keeps the thread inaccessible and retryable on next startup.
      }
    }
  }

  /**
   * Whether the answer a restart cut off is still owed a continuation, and
   * whether the thread's provider can take up the session it ran in. Only
   * the conversation's tail is owed one: a Retry, a new message or a rewind
   * since means the person already moved on. A provider that keeps its own
   * conversation continues only the session the cut-off attempt recorded,
   * and only after the provider answered in it; before that, Octant cannot
   * tell whether the message reached the session, so the person sends it.
   */
  restartContinuationReadiness(
    cut: FolderlessAttemptCutOffByRestart,
  ): RestartContinuationReadiness {
    const thread = this.#persistence.readThreadWithoutFolder(cut.threadId);
    if (thread === undefined || thread.lifecycle !== "active" || thread.toolsOff === true)
      return { kind: "settled" };
    const view = this.#persistence.readFolderlessThreadView(cut.threadId);
    const tail = activeFolderlessTurns(view?.turns ?? []).at(-1);
    const attempt = tail?.attempts.at(-1);
    if (
      tail === undefined ||
      attempt === undefined ||
      String(tail.id) !== String(cut.turnId) ||
      String(attempt.id) !== String(cut.attemptId) ||
      attempt.outcome !== "interrupted"
    )
      return { kind: "settled" };
    const owed = {
      kind: "owed" as const,
      continuationOf: tail.submissionId === undefined ? undefined : String(tail.submissionId),
      optedOut: thread.restartContinuationOff === true,
    };
    let ownership: "provider" | "host" | "host-resumable" | undefined;
    try {
      ownership = this.#driver(
        decodeProviderInstanceId(attempt.providerInstanceId),
      ).conversationOwnership;
    } catch {
      return { ...owed, cannotResume: "This thread's provider is unavailable." };
    }
    const harnessOff = harnessOffRefusal(
      this.#persistence,
      this.#persistence.readProviderInstance(decodeProviderInstanceId(attempt.providerInstanceId)),
    );
    if (harnessOff !== undefined) return { ...owed, cannotResume: harnessOff };
    if (ownership !== "provider") return owed;
    if (attempt.resumeCursor === undefined)
      return {
        ...owed,
        cannotResume: "This thread's provider cannot resume the session the answer ran in.",
      };
    if (
      attempt.responseRefs.length === 0 &&
      (attempt.toolSteps?.length ?? 0) === 0 &&
      attempt.pendingQuestion === undefined &&
      (attempt.answeredQuestions?.length ?? 0) === 0
    )
      return {
        ...owed,
        cannotResume:
          "The answer stopped before its provider replied, so Octant cannot tell whether your message reached it. Send it again.",
      };
    return owed;
  }

  /** A restored question or approval has no runtime to receive it after recovery. */
  settleCutOffTurns(threadId: ThreadId): void {
    if (this.#persistence.readThreadWithoutFolder(threadId)?.toolsOff) return;
    const view = this.#persistence.readFolderlessThreadView(threadId);
    if (view === undefined || this.isTurnActive(threadId)) return;
    for (const turn of view.turns) {
      for (const attempt of turn.attempts) {
        if (
          attempt.outcome !== "waiting" ||
          attempt.usageLimit !== undefined ||
          this.#turns.executions.has(String(attempt.id))
        )
          continue;
        const settled = transitionFolderlessAttempt(attempt, {
          outcome: "interrupted",
          updatedAt: decodeTimestamp(this.#clock()),
          failure: { code: decodeDiagnosticFailureCode("unavailable") },
        });
        this.#persistence.journal.append({
          aggregate: { aggregateType: "thread.text", aggregateId: threadId },
          expectedVersion: readAggregateVersion(
            this.#persistence.connection,
            "thread.text",
            threadId,
          ),
          events: [
            this.#pending("thread.text.attempt-updated@1", {
              kind: "attempt-updated",
              attempt: settled,
            }),
          ],
        });
      }
    }
  }

  /**
   * From now on an attempt that fails or is interrupted is one the stopping
   * host cut off by closing its agent, and is left for the next start.
   */
  holdForShutdown(): void {
    this.#heldForShutdown = true;
  }

  /**
   * Interrupts every attempt the journal still reads as running that this
   * process does not own. At start that is every answer the previous host was
   * giving when it stopped, so `cutOff` names exactly the attempts this
   * restart cut off; an attempt already interrupted, or waiting, is retained.
   */
  async reapStaleProviderSessions(input?: { readonly staleAfterMs?: number }): Promise<{
    readonly reaped: number;
    readonly resumable: number;
    readonly cutOff: ReadonlyArray<FolderlessAttemptCutOffByRestart>;
  }> {
    const staleAfterMs = input?.staleAfterMs ?? 10 * 60 * 1_000;
    const now = Date.parse(this.#clock());
    let reaped = 0;
    let resumable = 0;
    const cutOff: FolderlessAttemptCutOffByRestart[] = [];
    for (const threadId of readFolderlessThreadIdsWithRunningAttempts(
      this.#persistence.connection,
    )) {
      const thread = { id: threadId };
      let view: FolderlessThreadView | undefined;
      try {
        view = this.#persistence.readFolderlessThreadView(thread.id);
      } catch {
        // One unreadable thread must not stop recovery of the others.
        continue;
      }
      if (view === undefined) continue;
      const toolsOff = view.thread.toolsOff === true;
      let version = readAggregateVersion(this.#persistence.connection, "thread.text", thread.id);
      const reapAttempt = (attempt: FolderlessAttempt): void => {
        const disposition = reapsStaleProviderSession({
          attempt,
          ownedByThisProcess: this.#turns.executions.has(String(attempt.id)),
          now,
          staleAfterMs,
        });
        if (disposition.kind === "retain") return;
        const interrupted = transitionFolderlessAttempt(attempt, {
          outcome: "interrupted",
          updatedAt: decodeTimestamp(this.#clock()),
        });
        this.#persistence.journal.append({
          aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
          expectedVersion: version,
          events: [
            this.#pending("thread.text.attempt-updated@1", {
              kind: "attempt-updated",
              attempt: interrupted,
            }),
          ],
        });
        version = readAggregateVersion(this.#persistence.connection, "thread.text", thread.id);
        reaped += 1;
        if (toolsOff) return;
        if (disposition.resumable) resumable += 1;
        cutOff.push({ threadId: thread.id, turnId: attempt.turnId, attemptId: attempt.id });
      };
      for (const turn of view.turns) {
        for (const attempt of turn.attempts) {
          try {
            reapAttempt(attempt);
          } catch (error) {
            if (!(error instanceof ConcurrencyConflict)) {
              // One unreapable attempt must not abort startup recovery.
              try {
                version = readAggregateVersion(
                  this.#persistence.connection,
                  "thread.text",
                  thread.id,
                );
              } catch {
                // Keep the last known version for later attempts on this thread.
              }
              continue;
            }
            // Reread once in-process. A leftover streaming attempt otherwise
            // blocks new sends, and there is no later sweep.
            try {
              version = readAggregateVersion(
                this.#persistence.connection,
                "thread.text",
                thread.id,
              );
              const latest = this.#persistence
                .readFolderlessThreadView(thread.id)
                ?.turns.flatMap((candidateTurn) => candidateTurn.attempts)
                .find((candidate) => String(candidate.id) === String(attempt.id));
              if (latest === undefined) continue;
              reapAttempt(latest);
            } catch {
              // The next startup sweeps this attempt again.
            }
          }
        }
      }
    }
    return { reaped, resumable, cutOff };
  }

  async recoverManagedAttachments(): Promise<void> {
    const rows = this.#persistence.connection
      .prepare("SELECT attachment_json FROM text_attachment_projection")
      .all() as ReadonlyArray<{ readonly attachment_json: string }>;
    const attachments = rows.map((row) =>
      decodeFolderlessAttachment(JSON.parse(row.attachment_json)),
    );
    const attachmentById = new Map(
      attachments.map((attachment) => [String(attachment.id), attachment] as const),
    );
    // Only an unclaimed draft needs a transcript check. A turn or queue
    // claim already accounts for the upload, even on a very long thread.
    const referencedByThread = new Map<ThreadId, ReadonlySet<FolderlessAttachmentId>>();
    const referenced = (attachment: FolderlessAttachment): boolean => {
      const { threadId, id } = attachment;
      if (attachment.turnId !== undefined || this.#attachmentStore.isQueued(threadId, id)) {
        return true;
      }
      let ids = referencedByThread.get(threadId);
      if (ids === undefined) {
        ids = readFolderlessTurnAttachmentIds(this.#persistence.connection, threadId);
        referencedByThread.set(threadId, ids);
      }
      return ids.has(id);
    };
    const abandoned = attachments.filter(
      (attachment) => attachment.status === "finalized" && !referenced(attachment),
    );
    await this.#attachmentStore.recover({
      isFinalizedAttachmentReferenced: (threadId, attachmentId) => {
        const attachment = attachmentById.get(String(attachmentId));
        return (
          attachment !== undefined &&
          attachment.threadId === threadId &&
          attachment.status === "finalized" &&
          referenced(attachment)
        );
      },
    });
    const abandonedByThread = new Map<string, FolderlessAttachment[]>();
    for (const attachment of abandoned) {
      const key = String(attachment.threadId);
      abandonedByThread.set(key, [...(abandonedByThread.get(key) ?? []), attachment]);
    }
    for (const grouped of abandonedByThread.values()) {
      const first = grouped[0];
      if (
        first === undefined ||
        this.#persistence.readThreadWithoutFolder(first.threadId) === undefined
      ) {
        continue;
      }
      const version = readAggregateVersion(
        this.#persistence.connection,
        "thread.text",
        first.threadId,
      );
      this.#persistence.journal.append({
        aggregate: { aggregateType: "thread.text", aggregateId: first.threadId },
        expectedVersion: version,
        events: grouped.map((attachment) =>
          this.#pending("thread.text.attachment-updated@1", {
            kind: "attachment-updated",
            attachment: decodeFolderlessAttachment({ ...attachment, status: "purged" }),
          }),
        ),
      });
    }
  }

  async #createThread(
    command: Extract<
      ReturnType<typeof decodeFolderlessThreadCommand>,
      { kind: typeof THREAD_COMMAND.text.create }
    >,
    inheritedMark: InheritedExternalContentMark | undefined,
  ): Promise<FolderlessThreadCommandResult> {
    this.#assertReady();
    if (command.threadId !== undefined) this.#assertThreadIdFree(command.threadId);
    if (command.projectId !== undefined) {
      this.#assertActiveMemoryProject(command.projectId);
    }
    if (command.issueContext !== undefined && command.linearIssueContext !== undefined) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Choose either a GitHub issue or a Linear issue, not both.",
      });
    }
    const preparedIssue = await prepareOptionalIssueContext(
      this.#issueContext,
      command.issueContext,
      new AbortController().signal,
    );
    if (preparedIssue.status === "refused") {
      throw new FolderlessThreadServiceError({
        category: issueContextFailureCategory(preparedIssue.reason),
        message: preparedIssue.message,
      });
    }
    const preparedLinearIssue = await prepareOptionalLinearIssueContext(
      this.#linearIssueContext,
      command.linearIssueContext,
      new AbortController().signal,
    );
    if (preparedLinearIssue.status === "refused") {
      throw new FolderlessThreadServiceError({
        category: linearIssueContextFailureCategory(preparedLinearIssue.reason),
        message: preparedLinearIssue.message,
      });
    }
    const settings = this.#requireFolderlessSettings();
    const timestamp = decodeTimestamp(this.#clock());
    const thread = createFolderlessThread({
      id: command.threadId ?? decodeThreadId(this.#uuid()),
      title: command.title,
      ...(command.projectId === undefined ? {} : { projectId: command.projectId }),
      providerInstanceId: settings.defaultProviderInstanceId,
      modelId: settings.defaultModelId,
      researchEnabled: settings.defaultResearchEnabled,
      researchRouting: settings.defaultResearchRouting,
      personalityInstructions: settings.defaultPersonalityInstructions,
      offeredExtensionIds: this.#newThreadOfferIds?.() ?? [],
      ...(command.helperModel === undefined ? {} : { helperModel: command.helperModel }),
      createdAt: timestamp,
    });
    await this.#scratchStore.acquire(thread.id);
    this.#journalNewThread(thread.id, inheritedMark, () =>
      this.#persistence.journal.append({
        aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
        expectedVersion: 0,
        events: [this.#pending("thread.created@1", { kind: "thread-created", thread })],
      }),
    );
    if (preparedIssue.status === "ready" && command.issueContext !== undefined) {
      try {
        this.#issueContext?.bindCreatedThread({
          threadId: String(thread.id),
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
          threadId: String(thread.id),
          framed: preparedLinearIssue.framed,
          request: command.linearIssueContext,
        });
      } catch {
        // The thread is already journaled; taint recording must not invert create.
      }
    }
    return { kind: "thread-created", thread };
  }

  /**
   * Refuses a helper choice the thread may not keep, checked the same way at
   * creation and at a later change. Only the person sets it: the route marks
   * their command `user`, so a host caller, a routine and an agent's tool,
   * which carry no such mark, are refused. A text thread is never a
   * coordinator or a worker.
   */
  #requireHelperModel(
    choice: ThreadHelperModel | undefined,
    context: FolderlessThreadServiceExecutionContext | undefined,
  ): void {
    const refusal = threadHelperModelRefusal({
      fromPerson:
        context?.initiator === "user" &&
        context.fromOutsideAgent !== true &&
        (context.windowId === undefined || !isRoutineHostScope(context.windowId)),
      coordinator: false,
      worker: false,
      choice,
      rolesSetUp: this.#helperModelRolesSetUp?.() === true,
      providerKnown: (providerInstanceId) =>
        this.#persistence.readProviderInstance(providerInstanceId) !== undefined,
    });
    if (refusal !== undefined) {
      throw new FolderlessThreadServiceError({
        category: refusal === "not-a-person" ? "unauthorized" : "invalid",
        message: THREAD_HELPER_MODEL_REFUSALS[refusal],
      });
    }
  }

  /**
   * Refuses a turn no person sent on a thread whose provider's personal
   * sign-in does not cover it. The host's own sends (a restart continuation,
   * a usage-limit retry, a routine, a child's result) carry no
   * window or the host's scope, and another thread's message carries a
   * coordination depth; a person's send carries their window and neither.
   */
  #refuseUnattendedTurn(
    threadId: string,
    context: FolderlessThreadServiceExecutionContext | undefined,
  ): void {
    let thread: ThreadWithoutFolder | undefined;
    try {
      thread = this.#persistence.readThreadWithoutFolder(decodeThreadId(threadId));
    } catch {
      // An id that does not decode is refused by the command's own handler.
      return;
    }
    if (thread === undefined) return;
    // A pool may route the turn to any of its candidates, and routing probes
    // them all, so each is checked before a route is computed.
    this.#refuseUnattendedOn(thread.providerInstanceId, context);
    for (const candidate of thread.multiModelPool?.candidates ?? [])
      if (candidate.hostId === LOCAL_HOST_ID)
        this.#refuseUnattendedOn(candidate.providerInstanceId, context, "routable-only");
  }

  /**
   * The same refusal for the provider a turn actually resolved to: a model
   * pool or the Chat provider fallback can route a turn to a provider other
   * than the thread's own, and a retry or resume runs on its attempt's.
   */
  #refuseUnattendedOn(
    providerInstanceId: string,
    context: FolderlessThreadServiceExecutionContext | undefined,
    /**
     * `routable-only` for a pool candidate or the fallback: routing and
     * fallback probing skip a provider that is off, so one still named there
     * blocks no turn. The thread's own, routed or attempt provider is always
     * checked.
     */
    among: "routable-only" | "always" = "always",
  ): void {
    const unattended =
      context?.windowId === undefined ||
      isRoutineHostScope(context.windowId) ||
      (context.coordinationDepth ?? 0) > 0 ||
      context.limitRecovery === true;
    if (!unattended && context?.fromOutsideAgent !== true) return;
    const instance = this.#persistence.readProviderInstance(
      decodeProviderInstanceId(providerInstanceId),
    );
    if (among === "routable-only" && instance?.enabled !== true) return;
    const refusals = personalSignInRefusals(instance);
    // Routing and fallback probing already skip providers that refuse automatic
    // cross-model routing without probing them, so a pool or fallback entry
    // pointing at one never receives an unattended or outside-agent turn.
    if (among === "routable-only" && refusals?.refusesAutomaticCrossModelRouting !== undefined)
      return;
    // The grant's own check read the thread's provider; a pool or fallback
    // can still route the agent's turn onto one that refuses outside agents.
    const refusal = unattended ? refusals?.refusesUnattendedRuns : refusals?.refusesOutsideAgents;
    if (refusal !== undefined)
      throw new FolderlessThreadServiceError({ category: "unauthorized", message: refusal });
  }

  /**
   * Moves the thread to another account of its provider by the ordinary
   * provider change, so the next turn hands the conversation over with the
   * same disclosed handoff a provider change makes. Only the person moves a
   * thread: a host caller passes no actor and an agent passes its own, and
   * either would be the silent account rotation the provider rules refuse.
   */
  async #moveThreadAccount(
    command: Extract<
      ReturnType<typeof decodeFolderlessThreadCommand>,
      { kind: typeof THREAD_COMMAND.text.moveAccount }
    >,
    actor: EventActor | undefined,
  ): Promise<FolderlessThreadCommandResult> {
    this.#assertReady();
    const current = this.#requireActiveThread(decodeThreadId(command.threadId));
    const decision = decideProviderAccountMove({
      actor,
      turnRunning: this.isTurnActive(current.id),
      modelPoolOn: current.multiModelPool !== undefined,
      from: this.#persistence.readProviderInstance(
        decodeProviderInstanceId(current.providerInstanceId),
      ),
      to: this.#persistence.readProviderInstance(
        decodeProviderInstanceId(command.providerInstanceId),
      ),
    });
    if (decision.kind === "refused") {
      throw new FolderlessThreadServiceError({
        category: decision.reason === "unattended" ? "unauthorized" : "unavailable",
        message: decision.message,
      });
    }
    return await this.#updateThread(
      {
        kind: THREAD_COMMAND.text.changeProvider,
        threadId: command.threadId,
        expectedVersion: command.expectedVersion,
        providerInstanceId: command.providerInstanceId,
        modelId: current.modelId,
      },
      actor,
    );
  }

  async #updateThread(
    command: ReturnType<typeof decodeFolderlessThreadCommand>,
    actor?: EventActor,
  ): Promise<FolderlessThreadCommandResult> {
    this.#assertReady();
    const threadId = decodeThreadId(
      "threadId" in command ? command.threadId : FOLDERLESS_SETTINGS_AGGREGATE_ID,
    );
    if (command.kind === THREAD_COMMAND.text.updateSettings) {
      const timestamp = decodeTimestamp(this.#clock());
      let searxngBaseUrl: string | undefined;
      if (command.searxngBaseUrl !== undefined) {
        try {
          searxngBaseUrl = validateSearxngEndpoint(command.searxngBaseUrl).toString();
        } catch (error) {
          if (error instanceof SearxngEndpointRejected) {
            throw new FolderlessThreadServiceError({ category: "invalid", message: error.message });
          }
          throw error;
        }
      }
      const stored = this.#persistence.readFolderlessSettings()?.settings;
      const selectedProviderInstanceId = command.defaultProviderInstanceId;
      const selectedModelId = command.defaultModelId;
      // Chat's settings are saved together, so a default or a fallback the
      // person is not choosing now comes along. One Octant Harness keeps back
      // stays as it is, and holds none of the others up.
      const keptDefaultRefusal =
        selectedProviderInstanceId !== undefined &&
        selectedProviderInstanceId === stored?.defaultProviderInstanceId &&
        selectedModelId === stored.defaultModelId
          ? this.#harnessOffRefusal(selectedProviderInstanceId)
          : undefined;
      let selectedProbe: ProviderProbeResult | undefined;
      if (
        keptDefaultRefusal === undefined &&
        selectedProviderInstanceId !== undefined &&
        selectedModelId !== undefined
      ) {
        const instance = this.#persistence.readProviderInstance(selectedProviderInstanceId);
        if (instance === undefined || !instance.enabled) {
          throw new FolderlessThreadServiceError({
            category: "unavailable",
            message: "The default provider for text conversations is unavailable.",
          });
        }
        const probe = await this.#probeProvider(
          this.#driver(selectedProviderInstanceId),
          selectedProviderInstanceId,
        );
        if (probe.readiness !== "ready") {
          // Allow degraded Foundry providers when the selected model is in the
          // catalog (manual deployment IDs remain available).
          const modelAvailable =
            probe.readiness === "degraded" &&
            probe.models.some((model) => String(model.id) === String(selectedModelId));
          if (!modelAvailable) {
            throw new FolderlessThreadServiceError({
              category: probe.readiness === "unauthenticated" ? "unauthorized" : "unavailable",
              message: "The default provider for text conversations is not ready.",
            });
          }
        }
        if (!probe.models.some((model) => model.id === selectedModelId)) {
          throw new FolderlessThreadServiceError({
            category: "invalid",
            message: "The default model for text conversations is unavailable.",
          });
        }
        selectedProbe = probe;
      }
      // Only the model can say whether it can research, so what is already on
      // stays on, and nothing is turned on for a model that cannot be asked.
      const researchUnchanged =
        stored?.defaultResearchEnabled === true &&
        stored.defaultResearchRouting === command.defaultResearchRouting;
      if (
        command.defaultResearchEnabled &&
        selectedProbe === undefined &&
        !(keptDefaultRefusal !== undefined && researchUnchanged)
      ) {
        throw new FolderlessThreadServiceError({
          category: "unavailable",
          message:
            keptDefaultRefusal ??
            "Choose a default provider and model for text conversations before enabling research.",
        });
      }
      const webSearchReady = this.#webSearchReady(searxngBaseUrl);
      if (command.defaultResearchEnabled && selectedProbe !== undefined) {
        const route = this.#researchRouter.resolve({
          researchEnabled: true,
          routing: command.defaultResearchRouting,
          webSearchReady,
          appManagedTools:
            selectedModelId !== undefined
              ? this.#effectiveAppManagedTools(selectedProbe, selectedModelId)
              : selectedProbe.capabilities.appManagedTools,
          nativeResearch: selectedProbe.capabilities.nativeWebResearch,
        });
        if (route.kind === "unavailable") {
          throw new FolderlessThreadServiceError(
            decodeFolderlessThreadFailure({
              category:
                route.reason === "app-managed-tools-unsupported" ||
                route.reason === "native-research-unsupported"
                  ? "unsupported"
                  : "unavailable",
              message: "The selected provider cannot use the default research settings.",
            }),
          );
        }
      }
      const providerFallback = command.providerFallback;
      if (providerFallback !== undefined) {
        const fallbackInstance = this.#persistence.readProviderInstance(
          providerFallback.providerInstanceId,
        );
        if (fallbackInstance === undefined || !fallbackInstance.enabled) {
          throw new FolderlessThreadServiceError({
            category: "unavailable",
            message: "The fallback provider is unavailable.",
          });
        }
        if (
          providerFallback.providerInstanceId !== stored?.providerFallback?.providerInstanceId ||
          providerFallback.modelId !== stored.providerFallback.modelId
        ) {
          this.#refuseWhileHarnessOff(providerFallback.providerInstanceId);
        }
        // Reuse a probe already taken for this instance (the default provider)
        // rather than constructing a second driver. Exists and enabled is the
        // required gate; model presence is only checked when those facts are
        // already in hand.
        if (
          selectedProbe !== undefined &&
          selectedProviderInstanceId !== undefined &&
          String(selectedProviderInstanceId) === String(providerFallback.providerInstanceId) &&
          !selectedProbe.models.some(
            (model) => String(model.id) === String(providerFallback.modelId),
          )
        ) {
          throw new FolderlessThreadServiceError({
            category: "invalid",
            message: "The fallback model is unavailable.",
          });
        }
      }
      const settings = {
        ...(command.defaultProviderInstanceId === undefined
          ? {}
          : { defaultProviderInstanceId: command.defaultProviderInstanceId }),
        ...(command.defaultModelId === undefined ? {} : { defaultModelId: command.defaultModelId }),
        defaultResearchEnabled: command.defaultResearchEnabled,
        defaultResearchRouting: command.defaultResearchRouting,
        ...(searxngBaseUrl === undefined ? {} : { searxngBaseUrl }),
        defaultPersonalityInstructions: command.defaultPersonalityInstructions,
        ...(providerFallback === undefined ? {} : { providerFallback }),
        // Absent keeps the stored choice, and absent reads as on, so only a
        // stored off needs a value.
        ...((command.restartContinuation ?? stored?.restartContinuation) === false
          ? { restartContinuation: false }
          : {}),
        version: (command.expectedVersion + 1) as AggregateVersion,
        updatedAt: timestamp,
      } satisfies FolderlessSettings;
      this.#persistence.journal.append({
        aggregate: {
          aggregateType: "text-settings",
          aggregateId: FOLDERLESS_SETTINGS_AGGREGATE_ID,
        },
        expectedVersion: command.expectedVersion,
        events: [
          this.#pending(
            "text.settings-updated@1",
            { kind: "settings-updated", settings },
            actor === undefined ? undefined : { actor },
          ),
        ],
      });
      return { kind: "settings-updated", settings, webSearchReady };
    }

    // A pin is admitted as Archive is: it adds no refusal of its own, so an
    // archived thread keeps a pin the person can still set or lift.
    const current =
      command.kind === THREAD_COMMAND.text.changeLifecycle ||
      command.kind === THREAD_COMMAND.text.pin
        ? this.#requireLifecycleMutableThread(threadId)
        : this.#requireActiveThread(threadId);
    const timestamp = decodeTimestamp(this.#clock());
    let next = current;
    if (command.kind === THREAD_COMMAND.text.pin) {
      if (current.projectId !== undefined) this.#assertActiveMemoryProject(current.projectId);
      next = decodeThreadWithoutFolder(
        editThread(current, { kind: "pin", pinned: command.pinned }, timestamp),
      );
    } else if (command.kind === THREAD_COMMAND.text.rename) {
      next = decodeThreadWithoutFolder(
        editThread(current, { kind: "rename", title: command.title }, timestamp),
      );
    } else if (command.kind === THREAD_COMMAND.text.setRestartContinuation) {
      const off = !command.continueAfterRestart;
      if ((current.restartContinuationOff === true) === off) {
        return { kind: "thread-updated", thread: current };
      }
      const { restartContinuationOff: _off, ...rest } = current;
      next = {
        ...rest,
        ...(off ? { restartContinuationOff: true as const } : {}),
        version: (command.expectedVersion + 1) as AggregateVersion,
        updatedAt: timestamp,
      };
    } else if (command.kind === THREAD_COMMAND.text.setHelperModel) {
      if (sameThreadHelperModel(current.helperModel, command.helperModel)) {
        return { kind: "thread-updated", thread: current };
      }
      const { helperModel: _previous, ...rest } = current;
      next = {
        ...rest,
        ...(command.helperModel === undefined ? {} : { helperModel: command.helperModel }),
        version: (command.expectedVersion + 1) as AggregateVersion,
        updatedAt: timestamp,
      };
    } else if (command.kind === THREAD_COMMAND.text.move) {
      if (command.projectId !== undefined) {
        this.#assertActiveMemoryProject(command.projectId);
      }
      next = {
        ...current,
        projectId: command.projectId,
        version: (command.expectedVersion + 1) as AggregateVersion,
        updatedAt: timestamp,
      };
    } else if (command.kind === THREAD_COMMAND.text.changeLifecycle) {
      // Restore takes back an Archive; an active thread has nothing to restore.
      if (command.lifecycle === "active" && current.lifecycle !== "archived") {
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message: "This thread is not archived.",
        });
      }
      next =
        command.lifecycle === "archived"
          ? archiveFolderlessThread(current, {
              expectedVersion: command.expectedVersion,
              updatedAt: timestamp,
            })
          : decodeThreadWithoutFolder(editThread(current, { kind: "restore" }, timestamp));
    } else if (command.kind === THREAD_COMMAND.text.complete) {
      // Completing hides the row, so a running answer must finish first.
      // Chat's durable follow-up is the person's own mark as often as the
      // agent's question, so it never blocks putting a thread away.
      const decision = decideCompleteThread({
        lifecycle: current.lifecycle,
        executing: this.isTurnActive(current.id),
        awaitingInput: false,
        unfinishedWork: this.#unfinishedWork?.(String(current.id)),
      });
      if (decision.status === "refused") {
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message:
            decision.reason === "unfinished-work"
              ? unfinishedWorkRefusal(decision.work)
              : FOLDERLESS_COMPLETE_REFUSALS[decision.reason],
        });
      }
      next = decodeThreadWithoutFolder(
        editThread(current, { kind: "settle", by: "person" }, timestamp),
      );
    } else if (command.kind === THREAD_COMMAND.text.setAutoSettle) {
      next = decodeThreadWithoutFolder(
        editThread(current, { kind: "auto-settle", choice: command.autoSettle }, timestamp),
      );
    } else if (
      command.kind === THREAD_COMMAND.text.reopen ||
      command.kind === THREAD_COMMAND.text.wake
    ) {
      next = decodeThreadWithoutFolder(
        editThread(
          current,
          command.kind === THREAD_COMMAND.text.reopen
            ? { kind: "reopen", undoesSettle: command.undoesSettle }
            : { kind: "wake" },
          timestamp,
        ),
      );
    } else if (command.kind === THREAD_COMMAND.text.snooze) {
      const executing = this.isTurnActive(current.id);
      const decision = decideSnoozeThread({
        lifecycle: current.lifecycle,
        awaitingInput: false,
        until: command.until,
        now: timestamp,
      });
      if (decision.status === "refused") {
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message: FOLDERLESS_SNOOZE_REFUSALS[decision.reason],
        });
      }
      next = decodeThreadWithoutFolder(
        editThread(
          current,
          {
            kind: "snooze",
            snooze: {
              until: command.until,
              ...snoozeActivity(
                readFolderlessThreadActivityTime(this.#persistence.connection, current.id),
              ),
              ...(executing ? { duringTurn: true } : {}),
            },
          },
          timestamp,
        ),
      );
    } else if (command.kind === THREAD_COMMAND.text.changeProvider) {
      const providerInstanceId = decodeProviderInstanceId(command.providerInstanceId);
      const targetProbe = await this.#probeProviderForChange(
        providerInstanceId,
        decodeProviderModelId(command.modelId),
      );
      if (targetProbe.readiness !== "ready") {
        // Allow degraded Foundry providers when the selected model is in the
        // catalog (manual deployment IDs remain available even when /models
        // did not confirm any configured deployment). The degraded state
        // honestly reflects the incomplete discovery, but Chat can still
        // proceed with the configured manual deployments.
        const modelAvailable =
          targetProbe.readiness === "degraded" &&
          targetProbe.models.some((candidate) => String(candidate.id) === String(command.modelId));
        if (!modelAvailable) {
          throw new FolderlessThreadServiceError(
            decodeFolderlessThreadFailure({
              category:
                targetProbe.readiness === "unauthenticated"
                  ? "unauthorized"
                  : targetProbe.readiness === "incompatible"
                    ? "unsupported"
                    : "unavailable",
              message: "The selected provider is not ready for this thread.",
            }),
          );
        }
      }
      const selectedModel = targetProbe.models.find(
        (model) => String(model.id) === String(command.modelId),
      );
      const targetProvider = this.#persistence.readProviderInstance(providerInstanceId);
      const changed = changeFolderlessProvider(current, {
        providerInstanceId,
        modelId: command.modelId,
        expectedVersion: command.expectedVersion,
        updatedAt: timestamp,
        availableModels: targetProbe.models.map((model) => model.id),
        modelOptions: selectedModel?.options ?? [],
        ...(targetProvider === undefined ? {} : { driverKind: targetProvider.driverKind }),
        ...(command.modelOptionValues === undefined
          ? {}
          : { modelOptionValues: command.modelOptionValues }),
      });
      const omissions = this.#historicalAttachmentOmissions(current, targetProbe, command.modelId);
      const {
        handoffWarning: _previousWarning,
        releasedStopId: _previousRelease,
        ...withoutPreviousWarning
      } = changed;
      // A change while the latest attempt is parked on its account's usage
      // limit releases that attempt; see `parkedStopReleased`.
      const parked = activeFolderlessTurns(
        this.#persistence.readFolderlessThreadView(threadId)?.turns ?? [],
      )
        .at(-1)
        ?.attempts.at(-1);
      const releasedStopId =
        parked !== undefined &&
        parked.outcome === "waiting" &&
        parked.usageLimit !== undefined &&
        String(changed.providerInstanceId) !== String(current.providerInstanceId)
          ? String(parked.id)
          : undefined;
      next = decodeThreadWithoutFolder({
        ...withoutPreviousWarning,
        ...(releasedStopId === undefined ? {} : { releasedStopId }),
        ...(omissions.length === 0
          ? {}
          : {
              handoffWarning: {
                targetProviderInstanceId: providerInstanceId,
                targetModelId: command.modelId,
                omittedAttachments: omissions as FolderlessHandoffWarning["omittedAttachments"],
                createdAt: timestamp,
              },
            }),
      });
    } else if (command.kind === THREAD_COMMAND.text.selectMultiModelPool) {
      // Data-layer seam only: selects/clears the thread's opt-in
      // multi-model pool. Per-candidate eligibility (readiness, mode,
      // Project, authority, capability, vendor, and cost policy) is
      // evaluated fresh for each parent turn by resolveMultiModelRoute, not
      // here, so this command performs no provider probing of its own.
      if (command.pool !== undefined) {
        // Narrow-only guard: when Settings define a default
        // agent-eligible pool, a composer selection may only narrow it —
        // never widen it. Clearing the pool (single-model restoration) is
        // always allowed, and absent defaults keep the behaviour
        // where per-turn eligibility alone fail-closes each candidate.
        const eligibleDefaults = this.#persistence.readProviderDefaults().agentEligibleModels;
        if (eligibleDefaults !== undefined) {
          const eligibleKeys = new Set(
            eligibleDefaults.map((ref) => `${ref.providerInstanceId}:${ref.modelId}`),
          );
          const widening = command.pool.candidates.some(
            (candidate) =>
              !eligibleKeys.has(`${candidate.providerInstanceId}:${candidate.modelId}`),
          );
          if (widening) {
            throw new FolderlessThreadServiceError({
              category: "invalid",
              message:
                "A pool can hold only the agent-eligible models chosen in Settings › Providers & Models.",
            });
          }
        }
      }
      next = decodeThreadWithoutFolder({
        ...current,
        ...(command.pool === undefined ? {} : { multiModelPool: command.pool }),
        version: (command.expectedVersion + 1) as AggregateVersion,
        updatedAt: timestamp,
      });
      if (command.pool === undefined) {
        const { multiModelPool: _clearedPool, ...withoutPool } = next;
        next = decodeThreadWithoutFolder(withoutPool);
      }
    } else if (command.kind === THREAD_COMMAND.text.setUsageLimitHandoff) {
      const target =
        command.providerInstanceId === undefined
          ? undefined
          : decodeProviderInstanceId(command.providerInstanceId);
      const decision = decideUsageLimitHandoffSetting({
        actor,
        modelPoolOn: current.multiModelPool !== undefined,
        from: this.#persistence.readProviderInstance(
          decodeProviderInstanceId(current.providerInstanceId),
        ),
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
        throw new FolderlessThreadServiceError({
          category: decision.reason === "unattended" ? "unauthorized" : "unavailable",
          message: decision.message,
        });
      }
      next = decodeThreadWithoutFolder({
        ...withUsageLimitHandoff(current, target, command.continuesTurn),
        version: (command.expectedVersion + 1) as AggregateVersion,
        updatedAt: timestamp,
      });
    } else if (command.kind === THREAD_COMMAND.text.changeResearch) {
      next = changeFolderlessResearch(current, {
        researchEnabled: command.researchEnabled,
        researchRouting: command.researchRouting,
        expectedVersion: command.expectedVersion,
        updatedAt: timestamp,
      });
    } else if (command.kind === THREAD_COMMAND.text.changeInstructions) {
      next = {
        ...current,
        personalityInstructions: command.personalityInstructions,
        version: (command.expectedVersion + 1) as AggregateVersion,
        updatedAt: timestamp,
      };
    } else {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "This thread does not support that command.",
      });
    }
    this.#persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: threadId },
      expectedVersion: command.expectedVersion,
      events: [
        this.#pending(
          "thread.updated@1",
          { kind: "thread-updated", thread: next },
          actor === undefined ? undefined : { actor },
        ),
      ],
    });
    return { kind: "thread-updated", thread: next };
  }

  /**
   * A paused harness session refuses a new prompt, whether sent or edited in,
   * and so does a host draining before an update.
   */
  #admitHarnessTurn(thread: ThreadWithoutFolder): void {
    const admission = this.#nativeHarness?.admitTurn?.({
      threadId: String(thread.id),
      mode: THREAD_ROUTE.text,
      providerInstanceId: decodeProviderInstanceId(thread.providerInstanceId),
      modelId: decodeProviderModelId(thread.modelId),
      ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
    });
    if (admission?.kind === "draining") {
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({ category: "unavailable", message: admission.detail }),
      );
    }
    if (admission?.kind === "paused") {
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category: "waiting",
          message: `${admission.status === "paused-by-advisor" ? "The advisor paused this thread" : "This thread is paused"}: ${admission.detail} Resume the harness session to continue.`,
        }),
      );
    }
  }

  /**
   * Checked again right before a prepared attempt is journaled: a drain that
   * began while the attempt prepared refuses it here, and an accepted attempt
   * counts as running from here until its provider reports a start or the
   * journal write fails. Octant Harness turned off meanwhile refuses it too,
   * read for the account the attempt runs on, which a pool or the fallback
   * may have made another than the thread's.
   */
  async #acceptHarnessTurn(
    thread: ThreadWithoutFolder,
    prepared: Pick<PreparedFolderlessTurn, "executionThread" | "appManagedTools">,
  ): Promise<() => void> {
    const harnessOff = this.#harnessOffRefusal(prepared.executionThread.providerInstanceId);
    const acceptance =
      harnessOff === undefined
        ? this.#nativeHarness?.acceptTurn?.({
            threadId: String(thread.id),
            mode: THREAD_ROUTE.text,
            providerInstanceId: decodeProviderInstanceId(thread.providerInstanceId),
            modelId: decodeProviderModelId(thread.modelId),
            ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
          })
        : { status: "refused" as const, message: harnessOff };
    if (acceptance?.status === "refused") {
      await prepared.appManagedTools?.close?.().catch(() => undefined);
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({ category: "unavailable", message: acceptance.message }),
      );
    }
    return acceptance?.status === "accepted" ? acceptance.release : () => {};
  }

  async #sendTurn(
    sent: Extract<
      ReturnType<typeof decodeFolderlessThreadCommand>,
      { kind: typeof THREAD_COMMAND.text.sendTurn }
    >,
    executionContext?: FolderlessThreadServiceExecutionContext,
  ): Promise<FolderlessThreadCommandResult> {
    // A leading `/doc`, `/sheet`, `/deck` or `/design` is Octant's, never the
    // provider's, whichever window, device or client sent it. A retry is
    // rewritten the same way, so its submission still matches, and a retry
    // of a turn admitted before the thread held the artifact keeps the
    // request it was admitted as.
    const admitted = this.#admitPrompt?.({
      mode: THREAD_ROUTE.text,
      threadId: String(sent.threadId),
      prompt: sent.prompt,
    });
    if (
      admitted?.kind === "refused" &&
      (sent.submissionId === undefined ||
        !(this.#persistence.readFolderlessThreadView(sent.threadId)?.turns ?? []).some(
          (turn) => String(turn.submissionId) === String(sent.submissionId),
        ))
    ) {
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({ category: "invalid", message: admitted.message }),
      );
    }
    const prompt =
      admitted === undefined
        ? sent.prompt
        : admitted.kind === "send"
          ? admitted.prompt
          : admitted.request;
    const command = prompt === sent.prompt ? sent : { ...sent, prompt };
    const recorded = recordableSender(executionContext?.sender);
    if (recorded.kind === "unrecordable") {
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({ category: "invalid", message: MESSAGE_SENDER_UNRECORDED }),
      );
    }
    const sender =
      recorded.sender === undefined || prompt === sent.prompt
        ? recorded.sender
        : messageSenderAfterEdit(recorded.sender, sent.prompt, prompt);
    // Before the turn is admitted and its tools are chosen: one check at most
    // per send, and a check that fails leaves the turn to run without tools.
    const used = this.#persistence.readThreadWithoutFolder(command.threadId);
    if (used !== undefined) {
      await this.#verifyModelToolsOnFirstUse?.(used.providerInstanceId, used.modelId).catch(
        () => undefined,
      );
    }
    const accepted = await this.#withTurnAdmission(command.threadId, async () => {
      const thread = this.#requireActiveThread(command.threadId);
      this.#admitHarnessTurn(thread);
      if (command.submissionId !== undefined) {
        // Match on submissionId alone. A turn whose only attempt ended
        // failed, cancelled, or interrupted is still the turn this
        // submission already created — excluding those outcomes let a
        // retried send with the same submissionId fall through to turn
        // creation and mint a second turn under the same submission
        // identity.
        const existing = [...(this.#persistence.readFolderlessThreadView(thread.id)?.turns ?? [])]
          .reverse()
          .find((candidate) => String(candidate.submissionId) === String(command.submissionId));
        if (existing !== undefined) {
          const content = this.#persistence.readFolderlessContent(
            String(existing.userMessageRef.contentId),
          );
          if (
            content === undefined ||
            content.body !== command.prompt ||
            (existing.toolCatalogHandoff === true) !== (command.toolCatalogHandoff === true) ||
            (existing.freshContext === true) !== (command.freshContext === true) ||
            (existing.attempts[0]?.inputReceipt !== undefined &&
              existing.attempts[0].inputReceipt.policy !==
                (command.contextInputPolicy ?? "preserve")) ||
            JSON.stringify(existing.sideChatReturns ?? []) !==
              JSON.stringify(command.sideChatReturns ?? [])
          ) {
            throw new FolderlessThreadServiceError(
              decodeFolderlessThreadFailure({
                category: "invalid",
                message:
                  "This submission ID was already used for a different message, continuation choice or Side Chat reference.",
              }),
            );
          }
          return { kind: "existing" as const, turn: existing };
        }
      }
      this.#assertExpectedThreadVersion(thread, command.expectedVersion);
      const timestamp = decodeTimestamp(this.#clock());
      const userMessage = this.#prepareContent(thread.id, "user", command.prompt);
      const userMessageRef = userMessage.reference;
      const view = this.#persistence.readFolderlessThreadView(thread.id);
      this.#assertNoActiveTurn(view, thread.id);
      this.#assertNotCompacting(thread.id);
      const sequence = (view?.turns.length ?? 0) + 1;
      const turnId = this.#uuid() as FolderlessTurn["id"];
      // Extension selection checks can reject disabled/revoked extensions.
      // Resolve them before route gathering because a provider probe can touch
      // a CLI, credentials, or network.  Preparation reuses these approved
      // facts after route resolution rather than resolving them twice.
      // With no selections there is nothing to check. The connectors a
      // thread was created with are left to preparation, which knows whether
      // the turn's model can carry their tools.
      const resolvedExtensions =
        command.extensionSelections === undefined || command.extensionSelections.length === 0
          ? undefined
          : await this.#resolveExtensionContext(
              thread,
              command.extensionSelections,
              "send",
              executionContext?.windowId,
              "skipped",
            );
      const routing = await this.#computeTurnRouting(thread, turnId);
      if (routing !== undefined && routing.decision.decision.kind === "waiting") {
        // Durably recorded as the actionable Waiting reason (text-turn-route
        // aggregate) before any text turn/attempt is created, so no
        // eligible route still produces a durable actionable Waiting reason.
        // A Waiting parent route never produces a turn.
        await this.#multiModelRoute.persistTurnRoute(routing.decision);
        throw new FolderlessThreadServiceError(
          decodeFolderlessThreadFailure({
            category: "waiting",
            message: routing.decision.decision.message,
          }),
        );
      }
      const executionThread = routing?.executionThread ?? thread;
      const prepared = await this.#prepareTurnExecution(
        executionThread,
        command.prompt,
        userMessageRef,
        command.attachmentIds,
        command.previewSelections,
        command.canvasSelections,
        command.threadMentionIds,
        command.extensionSelections,
        "send",
        { ...executionContext, turnId },
        resolvedExtensions,
        command.sideChatReturns,
        command.toolCatalogHandoff === true,
        command.contextInputPolicy,
        undefined,
        command.freshContext === true,
      );
      const attachmentIds = command.attachmentIds;
      const turn = beginFolderlessTurn(prepared.executionThread, {
        ...(command.toolCatalogHandoff === undefined
          ? {}
          : { toolCatalogHandoff: command.toolCatalogHandoff }),
        ...(command.freshContext === true ? { freshContext: true } : {}),
        turnId,
        ...(command.submissionId === undefined ? {} : { submissionId: command.submissionId }),
        attemptId: this.#uuid() as FolderlessAttempt["id"],
        providerSessionId:
          prepared.nativeSession?.providerSessionId ?? decodeProviderSessionId(this.#uuid()),
        ...(prepared.nativeSession?.resumeCursor === undefined
          ? {}
          : { resumeCursor: prepared.nativeSession.resumeCursor }),
        ...(prepared.handoff === undefined ? {} : { handoff: prepared.handoff }),
        ...(prepared.inputReceipt === undefined ? {} : { inputReceipt: prepared.inputReceipt }),
        ...(prepared.describedImages === undefined
          ? {}
          : { describedImages: prepared.describedImages }),
        contextManifestId: prepared.context.snapshot.next.manifest.id,
        ...(prepared.sideChatSourceReceipt === undefined
          ? {}
          : { sideChatSourceReceipt: prepared.sideChatSourceReceipt }),
        userMessageRef,
        ...(command.sideChatReturns === undefined
          ? {}
          : { sideChatReturns: command.sideChatReturns }),
        ...(command.threadMentionIds === undefined
          ? {}
          : { threadMentionIds: command.threadMentionIds }),
        // Read from the message's own text: recording a mention asks no
        // tracker for anything and adds nothing to what the provider is sent.
        trackerMentions: findTrackerMentions(command.prompt),
        ...(attachmentIds !== undefined && attachmentIds.length > 0 ? { attachmentIds } : {}),
        ...(sender === undefined ? {} : { sender }),
        ...(prepared.extensionSelections.length === 0
          ? {}
          : {
              extensionSelections: prepared.extensionSelections.map((selection) => ({
                ...selection,
                origin: { kind: "turn" as const, reference: String(turnId) },
              })),
            }),
        sequence,
        expectedVersion: command.expectedVersion,
        createdAt: timestamp,
      });
      // A person sending the thread a message is re-engaging with it: a
      // completed thread comes back and a snoozed one wakes, in the same
      // thread update the turn already journals.
      const updatedThread = {
        ...withoutThreadRest(thread),
        version: (command.expectedVersion + 1) as AggregateVersion,
        updatedAt: timestamp,
      };
      if (executionContext?.admissionCurrent?.() === false) {
        await prepared.appManagedTools?.close?.().catch(() => undefined);
        throw new FolderlessThreadServiceError({
          category: "unauthorized",
          message: "This message lost permission to run while it was being prepared.",
        });
      }
      // A person sending a new turn moves past any orphaned waiting question
      // left by a host restart so the old question card does not linger.
      const orphanedWaitingAttempt = activeFolderlessTurns(view?.turns ?? [])
        .at(-1)
        ?.attempts.at(-1);
      const supersededWaitingAttempt =
        orphanedWaitingAttempt !== undefined &&
        orphanedWaitingAttempt.outcome === "waiting" &&
        orphanedWaitingAttempt.pendingQuestion !== undefined &&
        orphanedWaitingAttempt.usageLimit === undefined &&
        !this.#turns.executions.has(String(orphanedWaitingAttempt.id))
          ? transitionFolderlessAttempt(orphanedWaitingAttempt, {
              outcome: "interrupted",
              updatedAt: timestamp,
            })
          : undefined;
      // A drain that began while the send was prepared refuses it here; from
      // here the drain counts it, before its provider reports a start.
      // A send whose journal write fails never starts, so it stops counting.
      const releaseDrain = await this.#acceptHarnessTurn(thread, prepared);
      try {
        this.#persistence.journal.append(
          {
            aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
            expectedVersion: command.expectedVersion,
            events: [
              this.#pending("thread.updated@1", {
                kind: "thread-updated",
                thread: updatedThread,
              }),
              ...(supersededWaitingAttempt === undefined
                ? []
                : [
                    this.#pending("thread.text.attempt-updated@1", {
                      kind: "attempt-updated",
                      attempt: supersededWaitingAttempt,
                    }),
                  ]),
              this.#pending("thread.text.turn-created@1", { kind: "turn-created", turn }),
              ...(routing !== undefined && routing.decision.decision.kind === "selected"
                ? [
                    this.#pending("thread.text.turn-route-decided@1", {
                      kind: "turn-route-decided",
                      decision: routing.decision,
                    }),
                  ]
                : []),
            ],
          },
          {
            beforeEvents: (connection) => {
              this.#writePreparedContent(connection, userMessage);
              for (const content of prepared.describedContents ?? [])
                this.#writePreparedContent(connection, content);
            },
          },
        );
      } catch (error) {
        releaseDrain();
        throw error;
      }
      // After the turn, before its run: a turn with no mark is not the
      // person's words, so a failed or missing mark is the safe side.
      if (executionContext?.typedByPerson === true) {
        this.#markTurnTyped?.({
          threadId: String(thread.id),
          projectId: thread.projectId === undefined ? undefined : String(thread.projectId),
          turnId: String(turn.id),
        });
      }
      return {
        kind: "accepted" as const,
        thread: updatedThread,
        turn,
        attempt: turn.attempts[0]!,
        releaseDrain,
        prepared,
      };
    });
    const result: FolderlessThreadCommandResult = { kind: "turn-created", turn: accepted.turn };
    if (accepted.kind === "existing") return result;
    await this.#runAttempt({
      ...accepted,
      prompt: command.prompt,
      onTurnAccepted: () => executionContext?.onTurnAccepted?.(result),
      mayTitleFirstTurn: true,
      ...(executionContext?.windowId === undefined ? {} : { windowId: executionContext.windowId }),
    });
    return result;
  }

  /**
   * Wake the thread with the finished subagent run the command names.
   *
   * The host composes the turn's input from the journaled run and marks the
   * turn with that run's identity, so a delivery replayed after a crash finds
   * the turn it already made instead of minting a second one. The journaled
   * events carry a system actor — a subagent run finishing is host activity,
   * not a person sending.
   */
  async #deliverAgentResult(
    command: Extract<
      ReturnType<typeof decodeFolderlessThreadCommand>,
      { kind: typeof THREAD_COMMAND.text.deliverAgentResult }
    >,
    executionContext?: FolderlessThreadServiceExecutionContext,
  ): Promise<FolderlessThreadCommandResult> {
    const accepted = await this.#withTurnAdmission(command.threadId, async () => {
      const thread = this.#requireActiveThread(command.threadId);
      if (this.#agentRuns === undefined) {
        throw new FolderlessThreadServiceError(
          decodeFolderlessThreadFailure({
            category: "unsupported",
            message: "This host cannot deliver subagent results to this thread.",
          }),
        );
      }
      const requested = command;
      const validation = validateAgentResultDelivery({
        delivery: requested,
        threadId: String(thread.id),
        mode: THREAD_ROUTE.text,
        getById: (id) => this.#agentRuns?.getById(id),
      });
      if (validation.kind === "invalid")
        throw new FolderlessThreadServiceError(
          decodeFolderlessThreadFailure({ category: "invalid", message: validation.detail }),
        );
      const view = this.#persistence.readFolderlessThreadView(thread.id);
      const existing = view?.turns.find(
        (turn) =>
          turn.delivery?.kind === "agent-result" &&
          coveredAgentResultDeliveryMembers(requested, [turn.delivery]).length > 0,
      );
      const covered = new Set(
        coveredAgentResultDeliveryMembers(
          requested,
          (view?.turns ?? []).flatMap((turn) =>
            turn.delivery?.kind === "agent-result" ? [turn.delivery] : [],
          ),
        ).map((member) => String(member.runId)),
      );
      if (
        validation.runs.some(
          (run) => run.resultDelivery !== undefined && !covered.has(String(run.id)),
        )
      )
        throw new FolderlessThreadServiceError(
          decodeFolderlessThreadFailure({
            category: "invalid",
            message: "A named subagent run's result delivery already settled.",
          }),
        );
      if (existing !== undefined) return { kind: "existing" as const, turn: existing };
      this.#admitHarnessTurn(thread);
      this.#assertExpectedThreadVersion(thread, command.expectedVersion);
      const timestamp = decodeTimestamp(this.#clock());
      const prompt = agentResultDeliveryBatchPrompt(
        validation.runs,
        (id) => this.#agentRuns?.resultText(id),
        this.#agentRuns?.startedFromSideTask,
      );
      const userMessage = this.#prepareContent(thread.id, "user", prompt);
      const userMessageRef = userMessage.reference;
      this.#assertNoActiveTurn(view, thread.id);
      this.#assertNotCompacting(thread.id);
      const sequence = (view?.turns.length ?? 0) + 1;
      const turnId = this.#uuid() as FolderlessTurn["id"];
      const routing = await this.#computeTurnRouting(thread, turnId);
      if (routing !== undefined && routing.decision.decision.kind === "waiting") {
        // The host offers this again until it lands, so unlike a person's send
        // it keeps no receipt: each try would add one to the conversation.
        throw new FolderlessThreadServiceError(
          decodeFolderlessThreadFailure({
            category: "waiting",
            message: routing.decision.decision.message,
          }),
        );
      }
      const executionThread = routing?.executionThread ?? thread;
      const prepared = await this.#prepareTurnExecution(
        executionThread,
        prompt,
        userMessageRef,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "send",
        { ...executionContext, turnId },
        undefined,
      );
      const beforeAdmission = validateAgentResultDelivery({
        delivery: requested,
        threadId: String(thread.id),
        mode: THREAD_ROUTE.text,
        getById: (id) => this.#agentRuns?.getById(id),
      });
      if (
        beforeAdmission.kind === "invalid" ||
        beforeAdmission.runs.some((run) => run.resultDelivery !== undefined)
      ) {
        throw new FolderlessThreadServiceError(
          decodeFolderlessThreadFailure({
            category: "stale",
            message: "A child result changed while preparing its delivery.",
          }),
        );
      }
      const turn = beginFolderlessTurn(prepared.executionThread, {
        turnId,
        attemptId: this.#uuid() as FolderlessAttempt["id"],
        providerSessionId:
          prepared.nativeSession?.providerSessionId ?? decodeProviderSessionId(this.#uuid()),
        ...(prepared.nativeSession?.resumeCursor === undefined
          ? {}
          : { resumeCursor: prepared.nativeSession.resumeCursor }),
        ...(prepared.handoff === undefined ? {} : { handoff: prepared.handoff }),
        ...(prepared.inputReceipt === undefined ? {} : { inputReceipt: prepared.inputReceipt }),
        ...(prepared.describedImages === undefined
          ? {}
          : { describedImages: prepared.describedImages }),
        contextManifestId: prepared.context.snapshot.next.manifest.id,
        ...(prepared.sideChatSourceReceipt === undefined
          ? {}
          : { sideChatSourceReceipt: prepared.sideChatSourceReceipt }),
        userMessageRef,
        delivery: {
          kind: "agent-result",
          runId: command.runId,
          ...(command.runIds === undefined ? {} : { runIds: command.runIds }),
          ...(command.runGenerations === undefined
            ? {}
            : { runGenerations: command.runGenerations }),
        },
        sequence,
        expectedVersion: command.expectedVersion,
        createdAt: timestamp,
      });
      const updatedThread = {
        ...withoutThreadRest(thread),
        version: (command.expectedVersion + 1) as AggregateVersion,
        updatedAt: timestamp,
      };
      const releaseDrain = await this.#acceptHarnessTurn(thread, prepared);
      try {
        this.#persistence.journal.append(
          {
            aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
            expectedVersion: command.expectedVersion,
            events: [
              this.#pending(
                "thread.updated@1",
                {
                  kind: "thread-updated",
                  thread: updatedThread,
                },
                { actorKind: "system" },
              ),
              this.#pending(
                "thread.text.turn-created@1",
                { kind: "turn-created", turn },
                { actorKind: "system" },
              ),
              ...(routing !== undefined && routing.decision.decision.kind === "selected"
                ? [
                    this.#pending(
                      "thread.text.turn-route-decided@1",
                      {
                        kind: "turn-route-decided",
                        decision: routing.decision,
                      },
                      { actorKind: "system" },
                    ),
                  ]
                : []),
            ],
          },
          {
            beforeEvents: (connection) => {
              this.#writePreparedContent(connection, userMessage);
              for (const content of prepared.describedContents ?? [])
                this.#writePreparedContent(connection, content);
            },
          },
        );
      } catch (error) {
        releaseDrain();
        throw error;
      }
      const attempt = turn.attempts[0];
      if (attempt === undefined) throw new Error("A delivery turn must have an attempt.");
      return {
        kind: "accepted" as const,
        thread: updatedThread,
        turn,
        attempt,
        releaseDrain,
        prepared,
        prompt,
      };
    });
    if (accepted.kind === "existing") return { kind: "turn-created", turn: accepted.turn };
    await this.#runAttempt({
      ...accepted,
      ...(executionContext === undefined ? {} : { windowId: executionContext.windowId }),
    });
    return { kind: "turn-created", turn: accepted.turn };
  }

  /**
   * Begin the turn that carries owed side-task reports into this thread. The
   * command names the reports; the journaled report entries — not caller text
   * — compose the prompt, and each must still be owed to this thread, so a
   * forged or replayed mark cannot mint a delivery the child never owed.
   */
  async #deliverSideTaskReport(
    command: Extract<
      ReturnType<typeof decodeFolderlessThreadCommand>,
      { kind: typeof THREAD_COMMAND.text.deliverSideTaskReport }
    >,
    executionContext?: FolderlessThreadServiceExecutionContext,
  ): Promise<FolderlessThreadCommandResult> {
    return this.#deliverHostTurn(command, executionContext, {
      unauthorized: "Only the host can deliver a side-task report.",
      mark: { kind: "side-task-report", reportIds: command.reportIds },
      carries: (delivery) =>
        delivery?.kind === "side-task-report" &&
        command.reportIds.every((reportId) =>
          delivery.reportIds.some((id) => String(id) === String(reportId)),
        ),
      admit: () => {
        if (this.#sideTaskReports === undefined) {
          throw new FolderlessThreadServiceError(
            decodeFolderlessThreadFailure({
              category: "unsupported",
              message: "This host cannot deliver side-task reports to this thread.",
            }),
          );
        }
        const entries = this.#owedReportsFor(command.threadId, command.reportIds);
        return sideTaskReportDeliveryPrompt(entries.map((entry) => entry.report));
      },
      // The last step before the turn is journaled: nothing else can start on
      // this thread meanwhile, and the provider has seen none of the report.
      beforeJournal: (thread) => {
        const admitted = this.#owedReportsFor(command.threadId, command.reportIds);
        if (this.#sideTaskReports?.recordIngestion(String(thread.id), admitted) !== true)
          throw new FolderlessThreadServiceError(
            decodeFolderlessThreadFailure({
              category: "unavailable",
              message: SIDE_TASK_REPORT_MARK_REFUSAL,
            }),
          );
      },
    });
  }

  /**
   * Begin the turn that wakes this thread because its helpers wait on
   * questions. Each named question must still wait on this thread's session,
   * asked by the named run; the note is composed from that session, never
   * from caller text, and the mark keeps any question from waking it twice.
   */
  async #deliverHelperQuestion(
    command: Extract<
      ReturnType<typeof decodeFolderlessThreadCommand>,
      { kind: typeof THREAD_COMMAND.text.deliverHelperQuestion }
    >,
    executionContext?: FolderlessThreadServiceExecutionContext,
  ): Promise<FolderlessThreadCommandResult> {
    const questions = this.#helperQuestions;
    return this.#deliverHostTurn(command, executionContext, {
      unauthorized: "Only the host can wake a thread for its helpers' questions.",
      mark: { kind: "helper-question", requests: command.requests },
      carries: (delivery) =>
        delivery?.kind === "helper-question" &&
        command.requests.every((request) =>
          delivery.requests.some((told) => String(told.requestId) === String(request.requestId)),
        ),
      admit: (thread) => {
        // A thread the person marked Done stays Done: the question waits on
        // its card, and the wake is offered again once the thread reopens.
        if (thread.completedAt !== undefined)
          throw new FolderlessThreadServiceError(
            decodeFolderlessThreadFailure({
              category: "waiting",
              message: "This thread is marked Done. Reopen it to answer the helper’s question.",
            }),
          );
        if (questions?.pending(String(command.threadId), command.requests) !== true)
          throw new FolderlessThreadServiceError(
            decodeFolderlessThreadFailure({
              category: "invalid",
              message: "A named helper's question is not waiting on this thread.",
            }),
          );
        return questions.note(String(command.threadId), command.requests);
      },
      // The parent is marked as reading the helper's words here, the last
      // step before the turn journals, so a wake refused earlier marks nothing.
      beforeJournal: () => {
        if (questions?.pending(String(command.threadId), command.requests) !== true)
          throw new FolderlessThreadServiceError(
            decodeFolderlessThreadFailure({
              category: "invalid",
              message: "A named helper's question settled while the turn was prepared.",
            }),
          );
        if (!questions.markRead(String(command.threadId), command.requests))
          throw new FolderlessThreadServiceError(
            decodeFolderlessThreadFailure({
              category: "unavailable",
              message: HELPER_QUESTION_MARK_REFUSAL,
            }),
          );
      },
    });
  }

  /**
   * The turn the host starts to deliver something owed to this thread. Only
   * the host may; a turn already carrying the mark answers a retry; `admit`
   * checks what is owed and composes the prompt, and `beforeJournal` is the
   * last check before the turn is journaled. The prompt is the host's own
   * words, so it is not read for an artifact command, as a Work or Code
   * delivery is not.
   */
  async #deliverHostTurn(
    command: { readonly threadId: ThreadId; readonly expectedVersion: AggregateVersion },
    executionContext: FolderlessThreadServiceExecutionContext | undefined,
    delivery: {
      readonly unauthorized: string;
      readonly mark: NonNullable<FolderlessTurn["delivery"]>;
      readonly carries: (journaled: FolderlessTurn["delivery"]) => boolean;
      readonly admit: (thread: ThreadWithoutFolder) => string;
      readonly beforeJournal: (thread: ThreadWithoutFolder) => void;
    },
  ): Promise<FolderlessThreadCommandResult> {
    if (executionContext?.windowId !== undefined) {
      throw new FolderlessThreadServiceError({
        category: "unauthorized",
        message: delivery.unauthorized,
      });
    }
    const accepted = await this.#withTurnAdmission(command.threadId, async () => {
      const thread = this.#requireActiveThread(command.threadId);
      const view = this.#persistence.readFolderlessThreadView(thread.id);
      const existing = view?.turns.find((turn) => delivery.carries(turn.delivery));
      if (existing !== undefined) return { kind: "existing" as const, turn: existing };
      this.#admitHarnessTurn(thread);
      this.#assertExpectedThreadVersion(thread, command.expectedVersion);
      this.#assertNoActiveTurn(view, thread.id);
      this.#assertNotCompacting(thread.id);
      const prompt = delivery.admit(thread);
      const timestamp = decodeTimestamp(this.#clock());
      const userMessage = this.#prepareContent(thread.id, "user", prompt);
      const userMessageRef = userMessage.reference;
      const sequence = (view?.turns.length ?? 0) + 1;
      const turnId = this.#uuid() as FolderlessTurn["id"];
      const routing = await this.#computeTurnRouting(thread, turnId);
      if (routing !== undefined && routing.decision.decision.kind === "waiting") {
        // The host offers this again until it lands, so unlike a person's send
        // it keeps no receipt: each try would add one to the conversation.
        throw new FolderlessThreadServiceError(
          decodeFolderlessThreadFailure({
            category: "waiting",
            message: routing.decision.decision.message,
          }),
        );
      }
      const executionThread = routing?.executionThread ?? thread;
      const prepared = await this.#prepareTurnExecution(
        executionThread,
        prompt,
        userMessageRef,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "send",
        { ...executionContext, turnId },
        undefined,
      );
      const turn = beginFolderlessTurn(prepared.executionThread, {
        turnId,
        attemptId: this.#uuid() as FolderlessAttempt["id"],
        providerSessionId:
          prepared.nativeSession?.providerSessionId ?? decodeProviderSessionId(this.#uuid()),
        ...(prepared.nativeSession?.resumeCursor === undefined
          ? {}
          : { resumeCursor: prepared.nativeSession.resumeCursor }),
        ...(prepared.handoff === undefined ? {} : { handoff: prepared.handoff }),
        ...(prepared.inputReceipt === undefined ? {} : { inputReceipt: prepared.inputReceipt }),
        ...(prepared.describedImages === undefined
          ? {}
          : { describedImages: prepared.describedImages }),
        contextManifestId: prepared.context.snapshot.next.manifest.id,
        ...(prepared.sideChatSourceReceipt === undefined
          ? {}
          : { sideChatSourceReceipt: prepared.sideChatSourceReceipt }),
        userMessageRef,
        delivery: delivery.mark,
        sequence,
        expectedVersion: command.expectedVersion,
        createdAt: timestamp,
      });
      const updatedThread = {
        ...restAfterReport(thread),
        version: (command.expectedVersion + 1) as AggregateVersion,
        updatedAt: timestamp,
      };
      const releaseDrain = await this.#acceptHarnessTurn(thread, prepared);
      try {
        delivery.beforeJournal(thread);
      } catch (error) {
        releaseDrain();
        throw error;
      }
      try {
        this.#persistence.journal.append(
          {
            aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
            expectedVersion: command.expectedVersion,
            events: [
              this.#pending(
                "thread.updated@1",
                {
                  kind: "thread-updated",
                  thread: updatedThread,
                },
                { actorKind: "system" },
              ),
              this.#pending(
                "thread.text.turn-created@1",
                { kind: "turn-created", turn },
                { actorKind: "system" },
              ),
              ...(routing !== undefined && routing.decision.decision.kind === "selected"
                ? [
                    this.#pending(
                      "thread.text.turn-route-decided@1",
                      {
                        kind: "turn-route-decided",
                        decision: routing.decision,
                      },
                      { actorKind: "system" },
                    ),
                  ]
                : []),
            ],
          },
          {
            beforeEvents: (connection) => {
              this.#writePreparedContent(connection, userMessage);
              for (const content of prepared.describedContents ?? [])
                this.#writePreparedContent(connection, content);
            },
          },
        );
      } catch (error) {
        releaseDrain();
        throw error;
      }
      const attempt = turn.attempts[0];
      if (attempt === undefined) throw new Error("A delivery turn must have an attempt.");
      return {
        kind: "accepted" as const,
        thread: updatedThread,
        turn,
        attempt,
        releaseDrain,
        prepared,
        prompt,
      };
    });
    if (accepted.kind === "existing") return { kind: "turn-created", turn: accepted.turn };
    await this.#runAttempt({
      ...accepted,
      ...(executionContext === undefined ? {} : { windowId: executionContext.windowId }),
    });
    return { kind: "turn-created", turn: accepted.turn };
  }

  /**
   * The journaled reports a delivery may name: each must be owed to this
   * thread and still unsettled. Called again after preparation so a report
   * that settled while the turn was being built refuses the stale claim.
   */
  #owedReportsFor(
    threadId: ThreadId,
    reportIds: ReadonlyArray<string>,
  ): ReadonlyArray<SideTaskReportEntry> {
    if (this.#sideTaskReports === undefined) {
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category: "unsupported",
          message: "This host cannot deliver side-task reports to this thread.",
        }),
      );
    }
    const byId = new Map(
      this.#sideTaskReports
        .reportsForParent(String(threadId))
        .map((entry) => [String(entry.report.reportId), entry]),
    );
    const seen = new Set<string>();
    return reportIds.map((reportId) => {
      const key = String(reportId);
      if (seen.has(key)) {
        throw new FolderlessThreadServiceError(
          decodeFolderlessThreadFailure({
            category: "invalid",
            message: "A side-task report was named twice.",
          }),
        );
      }
      seen.add(key);
      const entry = byId.get(key);
      if (entry === undefined || entry.report.parentMode !== THREAD_ROUTE.text) {
        throw new FolderlessThreadServiceError(
          decodeFolderlessThreadFailure({
            category: "invalid",
            message: "A named side-task report is not owed to this thread.",
          }),
        );
      }
      if (entry.state !== "owed") {
        throw new FolderlessThreadServiceError(
          decodeFolderlessThreadFailure({
            category: "invalid",
            message: "A named side-task report has already settled and cannot be delivered again.",
          }),
        );
      }
      return entry;
    });
  }

  /**
   * Rewind the thread in place to just before one of its turns.
   *
   * Nothing is deleted. The turn and every later one stay journaled; the
   * rewind appends one `thread-rewound` event naming them, and the projection
   * marks each so it leaves the active conversation exactly as a superseded
   * turn does. Chat has no files, so the conversation is all that goes back,
   * and the thread gains no filesystem or shell authority by it.
   *
   * It is refused while a response is running or the thread is compacting,
   * and when the turn is not part of the active conversation, so a stale or
   * foreign turn id rewinds nothing. Provider, model and Project scope are the
   * server's copy and are not touched; `expectedVersion` is checked before any
   * side effect, so a rewind computed against a stale transcript is refused.
   */
  async #rewindThread(
    command: Extract<
      ReturnType<typeof decodeFolderlessThreadCommand>,
      { kind: typeof THREAD_COMMAND.text.rewind }
    >,
  ): Promise<FolderlessThreadCommandResult> {
    this.#assertReady();
    const thread = this.#requireActiveThread(command.threadId);
    this.#assertExpectedThreadVersion(thread, command.expectedVersion);
    if (thread.projectId !== undefined) this.#assertActiveMemoryProject(thread.projectId);
    const view = this.#requireThreadView(command.threadId);
    this.#assertNoActiveTurn(view, thread.id);
    this.#assertNotCompacting(thread.id);
    const [first, ...rest] = (folderlessTurnsRemovedByRewind(view.turns, command.turnId) ?? []).map(
      (turn) => turn.id,
    );
    if (first === undefined) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Turn is not part of the active conversation.",
      });
    }
    const timestamp = decodeTimestamp(this.#clock());
    // A person rewinding the thread is re-engaging with it, as sending is.
    const updatedThread = {
      ...withoutThreadRest(thread),
      version: (command.expectedVersion + 1) as AggregateVersion,
      updatedAt: timestamp,
    };
    const rewound = {
      kind: "thread-rewound" as const,
      thread: updatedThread,
      rewindId: decodeFolderlessRewindId(this.#uuid()),
      fromTurnId: command.turnId,
      removedTurnIds: [first, ...rest] as const,
      rewoundAt: timestamp,
    };
    this.#persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
      expectedVersion: command.expectedVersion,
      events: [this.#pending("thread.transcript-rewound@1", rewound)],
    });
    return rewound;
  }

  /**
   * Start a second text thread carrying this thread's conversation through one
   * turn, so the same conversation can be taken in a second direction without
   * disturbing the first.
   *
   * The branch is created as an ordinary text thread in one journal append: its
   * creation, its carried turns, and its settled version commit together, so a
   * crash cannot leave a half-seeded branch. Provider, model, Project scope,
   * research settings, and instructions are copied from the server's copy of
   * the source thread — the command cannot choose them — so a branch can never
   * widen authority or escape the source thread's Project.
   *
   * A branch carries message text and immutable original-input references.
   * Attachment bytes stay bound to their source and are reopened under current
   * scope when the branch starts its own turn. Only completed attempts with
   * readable response content are carried, so the branch never shows an exchange that did not
   * happen. A source whose provider keeps its conversation in a session of its
   * own cannot lend that session to the branch, which would share the source's
   * later turns: the branch's first turn starts a new session with the carried
   * messages handed over as text, and says so.
   */
  async #branchThread(
    command: Extract<
      ReturnType<typeof decodeFolderlessThreadCommand>,
      { kind: typeof THREAD_COMMAND.text.branch }
    >,
  ): Promise<FolderlessThreadCommandResult> {
    this.#assertReady();
    const source = this.#requireActiveThread(command.threadId);
    this.#assertExpectedThreadVersion(source, command.expectedVersion);
    if (source.projectId !== undefined) this.#assertActiveMemoryProject(source.projectId);
    const view = this.#requireThreadView(command.threadId);
    this.#assertNoActiveTurn(view, source.id);
    const carried = folderlessTurnsThrough(view.turns, command.turnId);
    if (carried === undefined) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Turn is not part of the active conversation.",
      });
    }
    const branchThreadId = command.branchThreadId ?? decodeThreadId(this.#uuid());
    this.#assertThreadIdFree(branchThreadId);

    const contentById = new Map(
      view.contents.map((content) => [String(content.contentId), content]),
    );
    const timestamp = decodeTimestamp(this.#clock());
    const copiedContent: PreparedFolderlessContent[] = [];
    const branchTurns: FolderlessTurn[] = [];
    // Each carried attempt's id in the source and in the branch: the apps
    // its connector calls named follow it to the branch.
    const carriedAttempts: Array<{ readonly from: string; readonly to: string }> = [];
    // What the person said while each carried turn ran, with the branch's own
    // turn it now belongs to.
    const carriedSteered: Array<{
      readonly turnKey: string;
      readonly messages: NonNullable<FolderlessTurn["steeredMessages"]>;
    }> = [];
    const omittedAttachmentCount = 0;
    for (const sourceTurn of carried) {
      const userContent = contentById.get(String(sourceTurn.userMessageRef.contentId));
      if (userContent === undefined) {
        throw new FolderlessThreadServiceError({
          category: "unavailable",
          message: "Turn content is unavailable.",
        });
      }
      const originalInputs = [
        ...(sourceTurn.originalInputs ?? []),
        ...sourceTurn.attachmentIds.map((id) => {
          const attachment = view.attachments.find(
            (item) =>
              String(item.id) === String(id) &&
              String(item.threadId) === String(source.id) &&
              item.status === "finalized",
          );
          if (attachment === undefined)
            throw new FolderlessThreadServiceError({
              category: "unavailable",
              message:
                "An original branch input is unavailable. Restore it before branching; the source conversation is unchanged.",
            });
          return decodeConversationInputReference({
            source: {
              mode: THREAD_ROUTE.text,
              threadId: String(source.id),
              attachmentId: String(id),
              projectId: source.projectId === undefined ? null : String(source.projectId),
            },
            displayName: attachment.displayName,
            mediaType: attachment.mediaType,
            byteLength: attachment.byteLength,
            digest: attachment.digest,
          });
        }),
      ];
      const turnId = this.#uuid() as FolderlessTurn["id"];
      const userMessage = this.#prepareContent(branchThreadId, "user", userContent.body);
      copiedContent.push(userMessage);
      const attempts: FolderlessAttempt[] = [];
      for (const attempt of sourceTurn.attempts) {
        if (attempt.outcome !== "completed") continue;
        const responses = attempt.responseRefs.map((reference) =>
          contentById.get(String(reference.contentId)),
        );
        const definedResponses = responses.filter(
          (content): content is NonNullable<typeof content> => content !== undefined,
        );
        if (definedResponses.length === 0 || definedResponses.length !== responses.length) continue;
        const copiedResponses = definedResponses.map((content) =>
          this.#prepareContent(branchThreadId, "assistant", content.body),
        );
        copiedContent.push(...copiedResponses);
        const attemptId = this.#uuid();
        carriedAttempts.push({ from: String(attempt.id), to: attemptId });
        // A branch carries no tool rows but those that draw a connector's
        // app, so the app the conversation relied on is still shown.
        const appSteps = (attempt.toolSteps ?? []).filter(
          (step) => step.connectorApp !== undefined,
        );
        attempts.push(
          decodeFolderlessAttempt({
            id: attemptId,
            turnId,
            threadId: branchThreadId,
            providerInstanceId: attempt.providerInstanceId,
            // The provider session and context manifest are the source
            // attempt's real identifiers, kept so the copy points at what
            // actually happened instead of inventing a session of its own.
            providerSessionId: attempt.providerSessionId,
            modelId: attempt.modelId,
            contextManifestId: attempt.contextManifestId,
            outcome: "completed",
            responseRefs: copiedResponses.map((content) => content.reference),
            ...(appSteps.length === 0 ? {} : { toolSteps: appSteps }),
            citationIds: [],
            createdAt: attempt.createdAt,
            updatedAt: attempt.updatedAt,
          }),
        );
      }
      if (sourceTurn.steeredMessages !== undefined && sourceTurn.steeredMessages.length > 0)
        carriedSteered.push({ turnKey: String(turnId), messages: sourceTurn.steeredMessages });
      branchTurns.push(
        decodeFolderlessTurn({
          id: turnId,
          threadId: branchThreadId,
          sequence: branchTurns.length + 1,
          userMessageRef: userMessage.reference,
          attachmentIds: [],
          ...(originalInputs.length === 0 ? {} : { originalInputs }),
          // The copy keeps the submission it came from, so a reader can still
          // tell which copied prompt an outside agent sent rather than the person.
          ...(sourceTurn.submissionId === undefined
            ? {}
            : { submissionId: sourceTurn.submissionId }),
          ...(sourceTurn.threadMentionIds === undefined
            ? {}
            : { threadMentionIds: sourceTurn.threadMentionIds }),
          ...(sourceTurn.trackerMentions === undefined
            ? {}
            : { trackerMentions: sourceTurn.trackerMentions }),
          // Copied with the words: a branch must not make an agent's message
          // read as the person's.
          ...(sourceTurn.sender === undefined
            ? {}
            : { sender: copiedMessageSender(sourceTurn.sender, userContent.body) }),
          attempts,
          createdAt: sourceTurn.createdAt,
        }),
      );
    }

    const branch = createFolderlessThread({
      id: branchThreadId,
      title: command.title,
      ...(source.projectId === undefined ? {} : { projectId: source.projectId }),
      providerInstanceId: source.providerInstanceId,
      modelId: source.modelId,
      // The branch runs the same model, so it keeps the settings the person
      // chose for it rather than silently reverting to provider defaults.
      ...(source.modelOptionValues === undefined
        ? {}
        : { modelOptionValues: source.modelOptionValues }),
      researchEnabled: source.researchEnabled,
      researchRouting: source.researchRouting,
      personalityInstructions: source.personalityInstructions,
      branchedFrom: {
        threadId: source.id,
        turnId: command.turnId,
        sourceVersion: command.expectedVersion,
        carriedTurnCount: branchTurns.length,
        omittedAttachmentCount,
        branchedAt: timestamp,
      },
      // A branch starts a provider session of its own, so it takes the marks
      // as they stand now, as any new thread does.
      offeredExtensionIds: this.#newThreadOfferIds?.() ?? [],
      createdAt: timestamp,
    });
    const settled = decodeThreadWithoutFolder({
      ...branch,
      version: (branchTurns.length + 2) as AggregateVersion,
      updatedAt: timestamp,
    });
    // The branch copies the source's conversation, so what the source read is
    // in the branch's context from its first turn. The source's mark is read
    // as the branch is made: a source a person cleared makes an unmarked
    // branch, the way a Code fork does.
    const inheritedMark: InheritedExternalContentMark | undefined = readThreadExternalContentTaint(
      this.#persistence.connection,
      String(source.id),
    ).externalContentIngested
      ? {
          sourceLabel: THREAD_PROTOCOL.textBranch,
          contentReference: `${THREAD_PROTOCOL.textBranch}-${String(source.id)}-${String(command.turnId)}`,
        }
      : undefined;
    await this.#scratchStore.acquire(branch.id);
    // The branch, its turns and what the person steered into them commit as
    // one unit: a steered record that fails to journal takes the branch back,
    // so a retry with the same branch id can make the whole copy.
    this.#journalNewThread(branch.id, inheritedMark, () =>
      this.#persistence.journal.transaction(() => {
        this.#persistence.journal.append(
          {
            aggregate: { aggregateType: "thread.text", aggregateId: branch.id },
            expectedVersion: 0,
            events: [
              this.#pending("thread.created@1", { kind: "thread-created", thread: branch }),
              ...branchTurns.map((turn) =>
                this.#pending("thread.text.turn-created@1", { kind: "turn-created", turn }),
              ),
              this.#pending("thread.updated@1", { kind: "thread-updated", thread: settled }),
            ],
          },
          {
            beforeEvents: (connection) => {
              for (const content of copiedContent) this.#writePreparedContent(connection, content);
              copyThreadConnectorApps(connection, {
                mode: THREAD_ROUTE.text,
                fromThreadId: String(source.id),
                toThreadId: String(branch.id),
                turns: carriedAttempts,
              });
            },
          },
        );
        // Journaled beside their turns, as records of the branch's own turns;
        // without them the branch forgets what the person said while a carried
        // turn ran, as a Work fork would.
        for (const { turnKey, messages } of carriedSteered) {
          for (const message of messages) {
            journalThreadMessageSteered(this.#persistence.journal, {
              mode: THREAD_ROUTE.text,
              threadId: String(branch.id),
              turnKey,
              ...message,
              uuid: this.#uuid,
              actor: { kind: "local-user", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) },
            });
          }
        }
      }),
    );
    return { kind: "thread-created", thread: settled };
  }

  /**
   * Opens a thread moved here from another of the person's computers, with
   * the conversation it carried as real turns, the way a branch carries its
   * source's. Historical attempts carry fresh local references so that the next
   * turn takes the normal cross-provider context handoff. The caller commits
   * the thread and receipt in the same transaction after source release.
   */
  async importMovedThread(
    input: MovedFolderlessThreadImport,
    commit: (write: () => void) => void = (write) => write(),
  ): Promise<ThreadWithoutFolder> {
    // Activation can be retried while files are staging. A losing import
    // must see the winning thread before it can stage or purge its files.
    return this.#withThreadAdmission(input.threadId, () => this.#importMovedThread(input, commit));
  }

  async #importMovedThread(
    input: MovedFolderlessThreadImport,
    commit: (write: () => void) => void,
  ): Promise<ThreadWithoutFolder> {
    this.#assertReady();
    if (input.projectId !== undefined) this.#assertActiveMemoryProject(input.projectId);
    const threadId = input.threadId;
    this.#assertThreadIdFree(threadId);
    const settings = this.#requireFolderlessSettings();
    const timestamp = decodeTimestamp(this.#clock());
    const copiedContent: PreparedFolderlessContent[] = [];
    const turns: FolderlessTurn[] = [];
    const citations: FolderlessCitation[] = [];
    const carried = new Map<MovedFolderlessAttachment, FolderlessTurn["id"] | undefined>();
    for (const file of input.unsentAttachments ?? []) carried.set(file, undefined);
    for (const moved of input.turns) {
      const turnId = this.#uuid() as FolderlessTurn["id"];
      // A file used in multiple turns has no single owning turn. Store
      // it once and make it available in every transcript window.
      for (const file of moved.attachments ?? [])
        carried.set(file, carried.has(file) ? undefined : turnId);
      const userMessage = this.#prepareContent(threadId, "user", moved.userText);
      copiedContent.push(userMessage);
      const attempts = moved.attempts.map((attempt) => {
        const responses = attempt.responses.map((text) =>
          this.#prepareContent(threadId, "assistant", text),
        );
        copiedContent.push(...responses);
        const id = decodeFolderlessAttemptId(this.#uuid());
        const research =
          attempt.research === undefined
            ? undefined
            : this.#prepareContent(threadId, "research", attempt.research);
        if (research) copiedContent.push(research);
        const citationIds = (attempt.citations ?? []).map(({ snippet, ...source }) => {
          const citationId = decodeFolderlessCitationId(this.#uuid());
          const content =
            snippet === undefined ? undefined : this.#prepareContent(threadId, "snippet", snippet);
          if (content) copiedContent.push(content);
          citations.push(
            decodeFolderlessCitation({
              ...source,
              citationId,
              threadId,
              turnId,
              attemptId: id,
              ...(content ? { snippetRef: content.reference } : {}),
            }),
          );
          return citationId;
        });
        return decodeFolderlessAttempt({
          id,
          turnId,
          threadId,
          providerInstanceId: attempt.providerInstanceId,
          providerSessionId: attempt.providerSessionId,
          modelId: attempt.modelId,
          contextManifestId: attempt.contextManifestId,
          outcome: "completed",
          responseRefs: responses.map((content) => content.reference),
          citationIds,
          ...(research ? { researchRef: research.reference } : {}),
          createdAt: attempt.createdAt,
          updatedAt: attempt.updatedAt,
        });
      });
      turns.push(
        decodeFolderlessTurn({
          id: turnId,
          threadId,
          sequence: turns.length + 1,
          userMessageRef: userMessage.reference,
          attachmentIds: (moved.attachments ?? []).map((attachment) => attachment.attachmentId),
          attempts,
          createdAt: moved.createdAt,
        }),
      );
    }
    // The bytes are finalized before the thread is journaled, and removed if
    // it is not, so no attachment exists here without the thread naming it.
    const attachments: FolderlessAttachment[] = [];
    try {
      for (const [moved, turnId] of carried) {
        const finalized = await this.#attachmentStore.finalize(
          await this.#attachmentStore.stage({
            folderlessThreadId: threadId,
            folderlessAttachmentId: moved.attachmentId,
            displayName: moved.displayName,
            bytes: moved.bytes,
          }),
        );
        attachments.push(
          decodeFolderlessAttachment({
            id: finalized.folderlessAttachmentId,
            threadId,
            ...(turnId === undefined ? {} : { turnId }),
            displayName: finalized.displayName,
            mediaType: moved.mediaType,
            byteLength: finalized.size,
            digest: finalized.hash,
            status: "finalized",
            createdAt: timestamp,
          }),
        );
      }
    } catch (error) {
      await this.#attachmentStore.purgeThread(threadId).catch(() => undefined);
      throw error;
    }
    const created = createFolderlessThread({
      id: threadId,
      title: input.title,
      ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
      providerInstanceId: settings.defaultProviderInstanceId,
      modelId: settings.defaultModelId,
      researchEnabled: settings.defaultResearchEnabled,
      researchRouting: settings.defaultResearchRouting,
      personalityInstructions: settings.defaultPersonalityInstructions,
      createdAt: timestamp,
    });
    const settled = decodeThreadWithoutFolder({
      ...created,
      version: (turns.length + attachments.length + citations.length + 2) as AggregateVersion,
      updatedAt: timestamp,
    });
    // What the thread read on its source is in its context from the first
    // turn here, so a marked source makes a marked thread, as a branch does.
    const inheritedMark: InheritedExternalContentMark | undefined = input.externalContentIngested
      ? { sourceLabel: "moved-thread", contentReference: `moved-thread-${input.moveId}` }
      : undefined;
    try {
      await this.#scratchStore.acquire(threadId);
      commit(() =>
        this.#journalNewThread(threadId, inheritedMark, () =>
          this.#persistence.journal.append(
            {
              aggregate: { aggregateType: "thread.text", aggregateId: threadId },
              expectedVersion: 0,
              events: [
                this.#pending("thread.created@1", { kind: "thread-created", thread: created }),
                ...turns.map((turn) =>
                  this.#pending("thread.text.turn-created@1", { kind: "turn-created", turn }),
                ),
                ...citations.map((citation) =>
                  this.#pending("thread.text.citation-recorded@1", {
                    kind: "citation-recorded",
                    citation,
                  }),
                ),
                ...attachments.map((attachment) =>
                  this.#pending("thread.text.attachment-updated@1", {
                    kind: "attachment-updated",
                    attachment,
                  }),
                ),
                this.#pending("thread.updated@1", { kind: "thread-updated", thread: settled }),
              ],
            },
            {
              beforeEvents: (connection) => {
                for (const content of copiedContent)
                  this.#writePreparedContent(connection, content);
              },
            },
          ),
        ),
      );
    } catch (error) {
      if (attachments.length > 0) {
        await this.#attachmentStore.purgeThread(threadId).catch(() => undefined);
      }
      throw error;
    }
    return settled;
  }

  /**
   * Journals a new thread, after the outside-content mark it inherits when it
   * is made from a marked thread, in one journal unit with it
   * (`journalWithInheritedMark`). A mark that cannot be journaled refuses the
   * creation, so the thread never exists unmarked.
   */
  #journalNewThread(
    threadId: ThreadId,
    inheritedMark: InheritedExternalContentMark | undefined,
    journalThread: () => void,
  ): void {
    const journaled = journalWithInheritedMark({
      journal: this.#persistence.journal,
      record: this.#recordExternalContentIngestion,
      threadId: String(threadId),
      mark: inheritedMark,
      correlationId: () => this.#uuid(),
      journalThread,
    });
    if (journaled.status === "refused") {
      throw new FolderlessThreadServiceError({
        category: "unavailable",
        message: INHERITED_MARK_REFUSAL,
      });
    }
  }

  /**
   * The earlier conversation a turn hands to the new provider session it
   * starts, with the record the attempt journals. The selector reads the
   * thread's own active conversation, and what it returned is checked to be
   * this thread's before it is used. A conversation that cannot be handed over
   * refuses the turn with the reason: the new provider is never started as if
   * it had seen a conversation it was not given.
   */
  #selectConversationHandoff(
    thread: ThreadWithoutFolder,
    view: FolderlessThreadView | undefined,
    reason: "provider-switch" | "branch" | "rewind",
    source: {
      /** The provider the conversation came from; absent for a branch whose tail kept no attempt. */
      readonly from:
        | {
            readonly providerInstanceId: ProviderInstanceId;
            readonly modelId: ProviderModelId;
          }
        | undefined;
      readonly excludeTurnId: FolderlessTurn["id"] | undefined;
      /** Why a move to another account of the same provider did not carry its session. */
      readonly accountMoveTextCause?: AccountMoveTextHandoffCause;
    },
  ): {
    readonly blocks: ReadonlyArray<ProviderContextBlock>;
    readonly record: Exclude<FolderlessAttemptHandoff, AccountMoveSessionHandoff>;
    readonly selection: Extract<AgentRunParentContextSelection, { readonly status: "available" }>;
  } {
    const refuse = (why: ConversationHandoffRefusal): never => {
      throw new FolderlessThreadServiceError({
        category: "unavailable",
        message: conversationHandoffRefusalMessage(why, reason === "branch" ? "branch" : "switch"),
      });
    };
    let selection: AgentRunParentContextSelection;
    try {
      selection = admittedFolderlessConversationContext({
        threadId: thread.id,
        purpose: reason,
        ...(source.excludeTurnId === undefined
          ? {}
          : { excludeTurnId: String(source.excludeTurnId) }),
        externalContentIngested: readThreadExternalContentTaint(
          this.#persistence.connection,
          String(thread.id),
        ).externalContentIngested,
        readThread: (threadId) => this.#persistence.readThreadWithoutFolder(threadId),
        readView: () => view,
      });
    } catch {
      return refuse("source-unavailable");
    }
    if (selection.status === "unavailable") return refuse(selection.reason);
    if (reason === "provider-switch" && source.from === undefined)
      return refuse("source-point-unavailable");
    const owned = selectionBelongsToThread(selection, {
      mode: THREAD_ROUTE.text,
      id: String(thread.id),
      projectId: thread.projectId === undefined ? undefined : String(thread.projectId),
    });
    if (owned !== "ok") return refuse(owned);
    if (
      (reason === "provider-switch" || reason === "branch") &&
      source.from !== undefined &&
      String(source.from.providerInstanceId) !== String(thread.providerInstanceId)
    ) {
      const target = this.#persistence.readProviderInstance(thread.providerInstanceId);
      const handoffRefusal = personalSignInRefusals(target)?.refusesManualCrossModelHandoff;
      if (handoffRefusal !== undefined)
        throw new FolderlessThreadServiceError({
          category: "unauthorized",
          message: handoffRefusal,
        });
    }
    if (reason === "provider-switch" && source.from !== undefined) {
      const switched = withHandoverSummary(selection, this.#handoverSummary(thread.id));
      const record = providerSwitchHandoffRecord(switched, source.from);
      return {
        blocks: switched.blocks,
        selection: switched,
        record:
          source.accountMoveTextCause === undefined
            ? record
            : { ...record, accountMoveTextCause: source.accountMoveTextCause },
      };
    }
    return {
      blocks: selection.blocks,
      selection,
      record:
        reason === "rewind"
          ? restartHandoffRecord(selection, "rewind")
          : branchHandoffRecord(selection),
    };
  }

  /**
   * The previous attempt's session, carried to the account the person moved
   * the thread to, when the provider's own session can come along (maintainer
   * decision, 2026-11-17). Only a move between accounts of the same provider
   * is tried, and only for a turn that would otherwise hand the conversation
   * over because the account changed. A move that cannot carry it says why,
   * and the turn hands over as text; a move to another provider is never
   * tried.
   */
  async #carryMovedAccountSession(
    thread: ThreadWithoutFolder,
    previous: FolderlessAttempt | undefined,
    options: { readonly eligible: boolean },
  ): Promise<{
    readonly session?: FolderlessAttempt;
    readonly record?: AccountMoveSessionHandoff;
    readonly textCause?: AccountMoveTextHandoffCause;
  }> {
    if (
      !options.eligible ||
      previous?.resumeCursor === undefined ||
      // An attempt whose own text handoff may never have reached its session
      // holds less than the conversation, so that handoff is made again.
      (previous.handoff !== undefined &&
        previous.outcome !== "completed" &&
        previous.handoff.reason !== "account-move") ||
      this.#accountSessionCarrier === undefined ||
      !this.#accountSessionCarrier.sameProvider(
        decodeProviderInstanceId(previous.providerInstanceId),
        decodeProviderInstanceId(thread.providerInstanceId),
      )
    )
      return {};
    const carried = await this.#accountSessionCarrier
      .carry({
        fromInstanceId: decodeProviderInstanceId(previous.providerInstanceId),
        toInstanceId: decodeProviderInstanceId(thread.providerInstanceId),
        resumeCursor: previous.resumeCursor,
        sessionId: previous.providerSessionId,
        projectRoot: await this.#scratchStore.acquire(thread.id, { preserveContents: true }),
        mode: THREAD_ROUTE.text,
        modelId: decodeProviderModelId(thread.modelId),
      })
      .catch(() => ({ status: "text", cause: "session-not-copied" }) as const);
    if (carried.status === "text") return { textCause: carried.cause };
    return {
      session: {
        ...previous,
        providerInstanceId: thread.providerInstanceId,
        resumeCursor: carried.resumeCursor,
      },
      record: {
        reason: "account-move",
        previousProviderInstanceId: decodeProviderInstanceId(previous.providerInstanceId),
        previousModelId: decodeProviderModelId(previous.modelId),
        nativeSessionTransferred: true,
      },
    };
  }

  /** The limit rule's summary for the thread, if one is waiting for a move. */
  #handoverSummary(
    threadId: ThreadId,
  ): { readonly content: string; readonly completedAt: string } | undefined {
    try {
      return this.#contextHarness.handoverSummary(
        decodeContextSubjectRef({ aggregateType: "thread.text", aggregateId: String(threadId) }),
        () => this.sessionCompactionConversation(threadId),
      );
    } catch {
      // A ledger that cannot be read hands over the raw selection, as before.
      return undefined;
    }
  }

  async #retryTurn(
    command: Extract<
      ReturnType<typeof decodeFolderlessThreadCommand>,
      { kind: typeof THREAD_COMMAND.text.retryTurn }
    >,
    executionContext?: FolderlessThreadServiceExecutionContext,
  ): Promise<FolderlessThreadCommandResult> {
    const accepted = await this.#withTurnAdmission(command.threadId, async () => {
      const thread = this.#requireActiveThread(command.threadId);
      this.#assertExpectedThreadVersion(thread, command.expectedVersion);
      const view = this.#requireThreadView(command.threadId);
      this.#assertNoActiveTurn(view, thread.id);
      this.#assertNotCompacting(thread.id);
      const turn = view.turns.find((candidate) => String(candidate.id) === String(command.turnId));
      const attempt = turn?.attempts.find(
        (candidate) => String(candidate.id) === String(command.attemptId),
      );
      if (turn === undefined || attempt === undefined) {
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message: "Attempt was not found.",
        });
      }
      if (folderlessTurnsThrough(view.turns, command.turnId) === undefined) {
        // The turn was revised: re-running it would send a prompt the user has
        // already replaced, against a conversation that no longer leads to it.
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message: "Turn is not part of the active conversation.",
        });
      }
      let providerOwned = false;
      try {
        providerOwned =
          this.#driver(
            decodeProviderInstanceId(
              executionContext?.continuesOnThreadAccount === true
                ? thread.providerInstanceId
                : attempt.providerInstanceId,
            ),
          ).conversationOwnership === "provider";
      } catch {
        // Preserve the existing missing-provider failure from preparation below.
      }
      const activeTail = activeFolderlessTurns(view.turns).at(-1);
      if (
        providerOwned &&
        (activeTail === undefined || String(activeTail.id) !== String(turn.id))
      ) {
        // A provider-owned conversation has one linear native history. Retrying
        // an older turn against its current session would mix two timelines.
        throw new FolderlessThreadServiceError({
          category: "unsupported",
          message:
            "Only the last message can be retried in this provider session. Send a correction as a new message to keep the same session.",
        });
      }
      const standing = standingAttemptOutcome(attempt);
      if (
        standing !== "failed" &&
        standing !== "interrupted" &&
        standing !== "completed" &&
        !(standing === "waiting" && attempt.usageLimit !== undefined)
      ) {
        throw new FolderlessThreadServiceError(
          decodeFolderlessThreadFailure({
            category: "invalid",
            message: `Cannot retry an attempt that is ${attempt.outcome}`,
          }),
        );
      }
      const timestamp = decodeTimestamp(this.#clock());
      const content = this.#persistence.readFolderlessContent(
        String(turn.userMessageRef.contentId),
      );
      if (content === undefined) {
        throw new FolderlessThreadServiceError(
          decodeFolderlessThreadFailure({
            category: "unavailable",
            message: "Turn content is unavailable.",
          }),
        );
      }
      // What the person said in the turn includes what they sent while it ran,
      // so the retried session hears it too; a command stays alone so it is
      // never extended into a longer one.
      const prompt = content.body.trimStart().startsWith("/")
        ? content.body
        : folderlessTurnMessageWithSteered(content.body, turn.steeredMessages);
      const retryExecutionThread: ThreadWithoutFolder =
        executionContext?.continuesOnThreadAccount === true
          ? thread
          : {
              ...thread,
              providerInstanceId: attempt.providerInstanceId,
              modelId: attempt.modelId,
            };
      this.#admitHarnessTurn(retryExecutionThread);
      const prepared = await this.#prepareTurnExecution(
        retryExecutionThread,
        prompt,
        turn.userMessageRef,
        turn.attachmentIds,
        undefined,
        undefined,
        undefined,
        turn.extensionSelections,
        "replay",
        { ...executionContext, turnId: command.turnId },
        undefined,
        turn.sideChatReturns,
        false,
        command.contextInputPolicy,
        attempt.inputReceipt,
        // A retry of a fresh turn starts clean again, as the turn did.
        turn.freshContext === true,
      );
      const nextAttempt = retryFolderlessTurn(thread, attempt, {
        turnId: command.turnId,
        attemptId: command.attemptId,
        newAttemptId: this.#uuid() as FolderlessAttempt["id"],
        newProviderSessionId:
          prepared.nativeSession?.providerSessionId ?? decodeProviderSessionId(this.#uuid()),
        ...(prepared.nativeSession?.resumeCursor === undefined
          ? {}
          : { resumeCursor: prepared.nativeSession.resumeCursor }),
        ...(prepared.handoff === undefined ? {} : { handoff: prepared.handoff }),
        ...(prepared.inputReceipt === undefined ? {} : { inputReceipt: prepared.inputReceipt }),
        ...(prepared.describedImages === undefined
          ? {}
          : { describedImages: prepared.describedImages }),
        newContextManifestId: prepared.context.snapshot.next.manifest.id,
        ...(prepared.sideChatSourceReceipt === undefined
          ? {}
          : { sideChatSourceReceipt: prepared.sideChatSourceReceipt }),
        ...(executionContext?.continuesOnThreadAccount === true
          ? {
              onAccount: {
                providerInstanceId: thread.providerInstanceId,
                modelId: thread.modelId,
              },
            }
          : {}),
        expectedVersion: command.expectedVersion,
        createdAt: timestamp,
      });
      const updatedTurn: FolderlessTurn = { ...turn, attempts: [...turn.attempts, nextAttempt] };
      // A person sending the thread a message is re-engaging with it: a
      // completed thread comes back and a snoozed one wakes, in the same
      // thread update the turn already journals. The host's own limit
      // recovery is not the person re-engaging, so it leaves the rest fields
      // as they were; the spent limit-owned snooze goes in the settle.
      const restFields =
        executionContext?.limitRecovery === true ? thread : withoutThreadRest(thread);
      const updatedThread = {
        ...restFields,
        version: (command.expectedVersion + 1) as AggregateVersion,
        updatedAt: timestamp,
      };
      const releaseDrain = await this.#acceptHarnessTurn(retryExecutionThread, prepared);
      try {
        this.#persistence.journal.append(
          {
            aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
            expectedVersion: command.expectedVersion,
            events: [
              this.#pending("thread.updated@1", {
                kind: "thread-updated",
                thread: updatedThread,
              }),
              this.#pending("thread.text.attempt-updated@1", {
                kind: "attempt-updated",
                attempt: nextAttempt,
              }),
            ],
          },
          {
            beforeEvents: (connection) => {
              for (const content of prepared.describedContents ?? [])
                this.#writePreparedContent(connection, content);
            },
          },
        );
      } catch (error) {
        releaseDrain();
        throw error;
      }
      return {
        thread: updatedThread,
        turn: updatedTurn,
        attempt: nextAttempt,
        prompt,
        releaseDrain,
        prepared,
        mayTitleFirstTurn:
          view.turns.length === 1 &&
          executionContext?.limitRecovery !== true &&
          !turn.attempts.some((attempt) => attempt.outcome === "completed"),
      };
    });
    const result: FolderlessThreadCommandResult = {
      kind: "attempt-updated",
      attempt: accepted.attempt,
    };
    await this.#runAttempt({
      ...accepted,
      onTurnAccepted: () => executionContext?.onTurnAccepted?.(result),
      ...(executionContext?.windowId === undefined ? {} : { windowId: executionContext.windowId }),
    });
    return result;
  }

  /**
   * The durable opt-in: the recorded stop must still be the conversation's
   * tail — a resume can only belong to the attempt the limit actually parked.
   * The scheduled event and the thread update journal in one append so live
   * subscribers refresh through the channel they already read.
   */
  async #scheduleUsageResume(
    command: Extract<
      ReturnType<typeof decodeFolderlessThreadCommand>,
      { kind: typeof THREAD_COMMAND.text.scheduleUsageResume }
    >,
    origin: "default" | undefined,
  ): Promise<FolderlessThreadCommandResult> {
    const thread = this.#requireActiveThread(command.threadId);
    this.#assertExpectedThreadVersion(thread, command.expectedVersion);
    const view = this.#requireThreadView(command.threadId);
    const turn = view.turns.find((candidate) => String(candidate.id) === String(command.turnId));
    const attempt = turn?.attempts.find(
      (candidate) => String(candidate.id) === String(command.attemptId),
    );
    if (turn === undefined || attempt === undefined) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Attempt was not found.",
      });
    }
    const latestTurn = view.turns.at(-1);
    if (
      latestTurn === undefined ||
      String(latestTurn.id) !== String(turn.id) ||
      String(latestTurn.attempts.at(-1)?.id) !== String(attempt.id)
    ) {
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category: "invalid",
          message: "Only the turn's latest stopped attempt can resume at reset.",
        }),
      );
    }
    if (attempt.outcome !== "waiting" || attempt.usageLimit === undefined) {
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category: "invalid",
          message: "The attempt is not waiting on a usage limit.",
        }),
      );
    }
    if (attempt.usageLimit.resetsAt === undefined) {
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category: "invalid",
          message: "The provider did not disclose when the limit resets.",
        }),
      );
    }
    if (attempt.resumeCursor === undefined) {
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category: "invalid",
          message: "The attempt preserved no provider resume state.",
        }),
      );
    }
    const record: UsageResumeRecord = {
      threadId: String(thread.id),
      turnId: String(turn.id),
      attemptId: String(attempt.id),
      providerInstanceId: thread.providerInstanceId,
      usageLimit: attempt.usageLimit,
      resetsAt: attempt.usageLimit.resetsAt,
      scheduledAt: decodeTimestamp(this.#clock()),
      ...(origin === undefined ? {} : { origin }),
    };
    const usageResume: UsageResumeThreadState = { record, status: "scheduled" };
    // Opting in is not a message from the person: it must not unsnooze or
    // reopen the thread the way a sent turn does.
    const updatedThread = {
      ...thread,
      usageResume,
      version: (command.expectedVersion + 2) as AggregateVersion,
      updatedAt: decodeTimestamp(this.#clock()),
    };
    this.#persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
      expectedVersion: command.expectedVersion,
      events: [
        // A default is the host acting on the person's setting, not the person.
        this.#pending(
          USAGE_RESUME_SCHEDULED,
          { resume: record },
          origin === "default" ? { actorKind: "system" } : undefined,
        ),
        this.#pending(
          "thread.updated@1",
          { kind: "thread-updated", thread: updatedThread },
          origin === "default" ? { actorKind: "system" } : undefined,
        ),
      ],
    });
    return { kind: "thread-updated", thread: updatedThread };
  }

  async #snoozeAtUsageReset(
    command: Extract<
      ReturnType<typeof decodeFolderlessThreadCommand>,
      { kind: typeof THREAD_COMMAND.text.snoozeAtUsageReset }
    >,
    // The host's default snooze journals as the system, and a paired device's
    // as that device, as Work and Code record theirs.
    actor: EventActor | undefined,
  ): Promise<FolderlessThreadCommandResult> {
    const thread = this.#requireActiveThread(command.threadId);
    this.#assertExpectedThreadVersion(thread, command.expectedVersion);
    const view = this.#requireThreadView(command.threadId);
    const attempt = activeFolderlessTurns(view.turns).at(-1)?.attempts.at(-1);
    if (
      attempt === undefined ||
      attempt.outcome !== "waiting" ||
      attempt.usageLimit === undefined
    ) {
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category: "invalid",
          message: "The thread has no usage-limited stop to hide until.",
        }),
      );
    }
    const resetsAt = attempt.usageLimit.resetsAt;
    if (resetsAt === undefined) {
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category: "invalid",
          message: "The provider did not disclose when the limit resets.",
        }),
      );
    }
    const timestamp = decodeTimestamp(this.#clock());
    const decision = decideSnoozeThread({
      lifecycle: thread.lifecycle,
      awaitingInput: false,
      until: resetsAt,
      now: timestamp,
    });
    if (decision.status === "refused") {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: FOLDERLESS_SNOOZE_REFUSALS[decision.reason],
      });
    }
    // Snoozing is the person's shelving act, so it rewrites the rest fields a
    // manual snooze rewrites and preserves the others — an armed resume stays
    // armed. The origin marks this snooze as limit-owned: the resume service
    // lifts it when it dispatches and nothing else may touch it.
    const updatedThread = decodeThreadWithoutFolder(
      editThread(
        thread,
        {
          kind: "snooze",
          snooze: {
            until: resetsAt,
            ...snoozeActivity(
              readFolderlessThreadActivityTime(this.#persistence.connection, thread.id),
            ),
            origin: "usage-limit",
          },
        },
        timestamp,
      ),
    );
    this.#persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
      expectedVersion: command.expectedVersion,
      events: [
        this.#pending(
          "thread.updated@1",
          { kind: "thread-updated", thread: updatedThread },
          actor === undefined ? undefined : { actor },
        ),
      ],
    });
    return { kind: "thread-updated", thread: updatedThread };
  }

  async #cancelUsageResume(
    command: Extract<
      ReturnType<typeof decodeFolderlessThreadCommand>,
      { kind: typeof THREAD_COMMAND.text.cancelUsageResume }
    >,
  ): Promise<FolderlessThreadCommandResult> {
    const thread = this.#requireActiveThread(command.threadId);
    this.#assertExpectedThreadVersion(thread, command.expectedVersion);
    const scheduled = readUsageResumeState(
      this.#persistence.connection,
      "thread.text",
      String(thread.id),
    );
    if (scheduled === undefined || scheduled.status !== "scheduled") {
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category: "invalid",
          message: "The thread has no scheduled resume to cancel.",
        }),
      );
    }
    // The cancel event already deleted the resume row; the emitted thread
    // must not keep reporting the opt-in it just withdrew. Withdrawing is not
    // a message either, so the thread's snooze or completion stays as it was.
    const { usageResume: _withdrawn, ...withdrawnThread } = thread;
    const updatedThread = {
      ...withdrawnThread,
      version: (command.expectedVersion + 2) as AggregateVersion,
      updatedAt: decodeTimestamp(this.#clock()),
    };
    this.#persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
      expectedVersion: command.expectedVersion,
      events: [
        this.#pending(USAGE_RESUME_CANCELLED, { resume: scheduled.record }),
        this.#pending("thread.updated@1", { kind: "thread-updated", thread: updatedThread }),
      ],
    });
    return { kind: "thread-updated", thread: updatedThread };
  }

  async #resumeTurn(
    command: Extract<
      ReturnType<typeof decodeFolderlessThreadCommand>,
      { kind: typeof THREAD_COMMAND.text.resumeTurn }
    >,
    executionContext?: FolderlessThreadServiceExecutionContext,
  ): Promise<FolderlessThreadCommandResult> {
    const accepted = await this.#withTurnAdmission(command.threadId, async () => {
      const thread = this.#requireActiveThread(command.threadId);
      this.#assertExpectedThreadVersion(thread, command.expectedVersion);
      const view = this.#requireThreadView(command.threadId);
      this.#assertNoActiveTurn(view, thread.id);
      this.#assertNotCompacting(thread.id);
      const turn = view.turns.find((candidate) => String(candidate.id) === String(command.turnId));
      const attempt = turn?.attempts.find(
        (candidate) => String(candidate.id) === String(command.attemptId),
      );
      if (turn === undefined || attempt === undefined) {
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message: "Attempt was not found.",
        });
      }
      if (folderlessTurnsThrough(view.turns, command.turnId) === undefined) {
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message: "Turn is not part of the active conversation.",
        });
      }
      let providerOwned = false;
      try {
        providerOwned =
          this.#driver(decodeProviderInstanceId(attempt.providerInstanceId))
            .conversationOwnership === "provider";
      } catch {
        // Preserve the existing missing-provider failure from preparation below.
      }
      const activeTail = activeFolderlessTurns(view.turns).at(-1);
      if (
        providerOwned &&
        (activeTail === undefined || String(activeTail.id) !== String(turn.id))
      ) {
        // A provider-owned conversation has one linear native history. Resuming
        // an older turn against its current session would mix two timelines.
        throw new FolderlessThreadServiceError({
          category: "unsupported",
          message:
            "Only the last message can be resumed in this provider session. Send a correction as a new message to keep the same session.",
        });
      }
      if (attempt.outcome !== "waiting" && attempt.outcome !== "interrupted") {
        throw new FolderlessThreadServiceError(
          decodeFolderlessThreadFailure({
            category: "invalid",
            message: `Cannot resume an attempt that is ${attempt.outcome}`,
          }),
        );
      }
      if (attempt.resumeCursor === undefined) {
        throw new FolderlessThreadServiceError(
          decodeFolderlessThreadFailure({
            category: "invalid",
            message: "Attempt has no provider resume cursor.",
          }),
        );
      }
      const resumeExecutionThread: ThreadWithoutFolder = {
        ...thread,
        providerInstanceId: attempt.providerInstanceId,
        modelId: attempt.modelId,
      };
      this.#admitHarnessTurn(resumeExecutionThread);
      // Validate extension selection authority BEFORE any provider probe,
      // credential, attachment, app-tool, or context work. Selection
      // revalidation on resume must fail closed before context, tools,
      // credentials, or provider side effects when a persisted extension
      // selection drifted.
      if (turn.extensionSelections !== undefined && turn.extensionSelections.length > 0) {
        await this.#resolveExtensionContext(
          thread,
          turn.extensionSelections,
          "resume",
          executionContext?.windowId,
          "skipped",
        );
      }
      const timestamp = decodeTimestamp(this.#clock());
      const content = this.#persistence.readFolderlessContent(
        String(turn.userMessageRef.contentId),
      );
      if (content === undefined) {
        throw new FolderlessThreadServiceError(
          decodeFolderlessThreadFailure({
            category: "unavailable",
            message: "Turn content is unavailable.",
          }),
        );
      }
      const prompt = content.body;
      const prepared = await this.#prepareTurnExecution(
        resumeExecutionThread,
        prompt,
        turn.userMessageRef,
        turn.attachmentIds,
        undefined,
        undefined,
        undefined,
        turn.extensionSelections,
        "resume",
        { ...executionContext, turnId: command.turnId },
        undefined,
        turn.sideChatReturns,
        false,
        command.contextInputPolicy,
      );
      const nextAttempt = resumeFolderlessTurn(thread, attempt, {
        turnId: command.turnId,
        attemptId: command.attemptId,
        newAttemptId: this.#uuid() as FolderlessAttempt["id"],
        newContextManifestId: prepared.context.snapshot.next.manifest.id,
        ...(prepared.sideChatSourceReceipt === undefined
          ? {}
          : { sideChatSourceReceipt: prepared.sideChatSourceReceipt }),
        ...(prepared.describedImages === undefined
          ? {}
          : { describedImages: prepared.describedImages }),
        expectedVersion: command.expectedVersion,
        createdAt: timestamp,
      });
      const updatedTurn: FolderlessTurn = { ...turn, attempts: [...turn.attempts, nextAttempt] };
      // A person sending the thread a message is re-engaging with it: a
      // completed thread comes back and a snoozed one wakes, in the same
      // thread update the turn already journals.
      const updatedThread = {
        ...withoutThreadRest(thread),
        version: (command.expectedVersion + 1) as AggregateVersion,
        updatedAt: timestamp,
      };
      const releaseDrain = await this.#acceptHarnessTurn(resumeExecutionThread, prepared);
      try {
        this.#persistence.journal.append(
          {
            aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
            expectedVersion: command.expectedVersion,
            events: [
              this.#pending("thread.updated@1", {
                kind: "thread-updated",
                thread: updatedThread,
              }),
              this.#pending("thread.text.attempt-updated@1", {
                kind: "attempt-updated",
                attempt: nextAttempt,
              }),
            ],
          },
          {
            beforeEvents: (connection) => {
              for (const content of prepared.describedContents ?? [])
                this.#writePreparedContent(connection, content);
            },
          },
        );
      } catch (error) {
        releaseDrain();
        throw error;
      }
      return {
        thread: updatedThread,
        turn: updatedTurn,
        attempt: nextAttempt,
        prompt,
        releaseDrain,
        prepared,
      };
    });
    const result: FolderlessThreadCommandResult = {
      kind: "attempt-updated",
      attempt: accepted.attempt,
    };
    await this.#runAttempt({
      ...accepted,
      mode: "resume",
      onTurnAccepted: () => executionContext?.onTurnAccepted?.(result),
      ...(executionContext?.windowId === undefined ? {} : { windowId: executionContext.windowId }),
    });
    return result;
  }

  #settleUnconfirmedStopLater(threadId: ThreadId, attemptId: FolderlessAttempt["id"]): void {
    const timer = setTimeout(() => {
      try {
        const current = this.#persistence
          .readFolderlessThreadView(threadId)
          ?.turns.flatMap((turn) => turn.attempts)
          .find((candidate) => String(candidate.id) === String(attemptId));
        if (
          current === undefined ||
          (current.outcome !== "queued" && current.outcome !== "streaming")
        )
          return;
        const unconfirmed = transitionFolderlessAttempt(current, {
          outcome: "interrupted",
          updatedAt: decodeTimestamp(this.#clock()),
          failure: { code: decodeDiagnosticFailureCode("stop-unconfirmed") },
        });
        this.#persistence.journal.append({
          aggregate: { aggregateType: "thread.text", aggregateId: threadId },
          expectedVersion: readAggregateVersion(
            this.#persistence.connection,
            "thread.text",
            threadId,
          ),
          events: [
            this.#pending("thread.text.attempt-updated@1", {
              kind: "attempt-updated",
              attempt: unconfirmed,
            }),
          ],
        });
      } catch {
        // A thread deleted or a journal unavailable meanwhile leaves the
        // attempt to restart reconciliation, which interrupts it.
      }
    }, this.#stopConfirmationMs);
    timer.unref?.();
  }

  #readAttemptForTurn(
    threadId: ThreadId,
    turnId: string,
    attemptId: string,
  ): FolderlessAttempt | undefined {
    const attempt = readFolderlessAttempt(this.#persistence.connection, attemptId);
    if (
      attempt === undefined ||
      String(attempt.threadId) !== String(threadId) ||
      String(attempt.turnId) !== turnId
    ) {
      return undefined;
    }
    return attempt;
  }

  async #interruptTurn(
    command: Extract<
      ReturnType<typeof decodeFolderlessThreadCommand>,
      { kind: typeof THREAD_COMMAND.text.interruptTurn }
    >,
  ): Promise<FolderlessThreadCommandResult> {
    const thread = this.#requireActiveThread(command.threadId);
    const attempt = this.#readAttemptForTurn(
      thread.id,
      String(command.turnId),
      String(command.attemptId),
    );
    if (attempt === undefined) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Attempt was not found.",
      });
    }
    const controller = this.#turns.current(thread.id, command.attemptId);
    controller?.abort();
    // A Stop is only a request: the attempt keeps running until the runtime
    // confirms the turn ended, and the runner then records it cancelled. A
    // runtime that can be force-stopped waits for the person, who sees a Stop
    // that did not take and can reach for Force stop. One that shares its
    // process cannot be killed alone, so after a short wait the turn is
    // recorded as a Stop the runtime never confirmed: the thread is freed
    // without claiming the work stopped.
    if (controller !== undefined) {
      if (!this.#turnRunner.canForceStop(String(command.attemptId))) {
        this.#settleUnconfirmedStopLater(thread.id, attempt.id);
      }
      return { kind: "attempt-updated", attempt };
    }
    const timestamp = decodeTimestamp(this.#clock());
    const cancelled = transitionFolderlessAttempt(attempt, {
      outcome: "cancelled",
      updatedAt: timestamp,
    });
    const version = readAggregateVersion(this.#persistence.connection, "thread.text", thread.id);
    this.#persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
      expectedVersion: version,
      events: [
        this.#pending("thread.text.attempt-updated@1", {
          kind: "attempt-updated",
          attempt: cancelled,
        }),
      ],
    });
    return { kind: "attempt-updated", attempt: cancelled };
  }

  async #forceStopTurn(
    command: Extract<
      ReturnType<typeof decodeFolderlessThreadCommand>,
      { kind: typeof THREAD_COMMAND.text.forceStopTurn }
    >,
  ): Promise<FolderlessThreadCommandResult> {
    const thread = this.#requireActiveThread(command.threadId);
    const attempt = this.#readAttemptForTurn(
      thread.id,
      String(command.turnId),
      String(command.attemptId),
    );
    if (attempt === undefined) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Attempt was not found.",
      });
    }
    if (attempt.outcome !== "queued" && attempt.outcome !== "streaming") {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Only a running turn can be force-stopped.",
      });
    }
    const attemptId = String(command.attemptId);
    const controller = this.#turns.current(thread.id, command.attemptId);
    if (controller === undefined) {
      throw new FolderlessThreadServiceError({
        category: "unavailable",
        message: "This host is not running that turn.",
      });
    }
    if (!this.#turnRunner.canForceStop(attemptId)) {
      throw new FolderlessThreadServiceError({
        category: "unsupported",
        message: "This provider shares one process across threads, so one turn cannot be killed.",
      });
    }
    // Stop the runner's own wait first so it does not report the kill as a failure.
    controller.abort();
    const killed = await this.#turnRunner.forceStop(attemptId);
    if (!killed) {
      throw new FolderlessThreadServiceError({
        category: "unavailable",
        message: "The runtime process could not be killed.",
      });
    }
    const current = this.#readAttemptForTurn(thread.id, String(command.turnId), attemptId);
    if (
      current !== undefined &&
      (current.outcome === "queued" || current.outcome === "streaming")
    ) {
      const cancelled = transitionFolderlessAttempt(current, {
        outcome: "cancelled",
        updatedAt: decodeTimestamp(this.#clock()),
      });
      this.#persistence.journal.append({
        aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
        expectedVersion: readAggregateVersion(
          this.#persistence.connection,
          "thread.text",
          thread.id,
        ),
        events: [
          this.#pending("thread.text.attempt-updated@1", {
            kind: "attempt-updated",
            attempt: cancelled,
          }),
        ],
      });
      return { kind: "attempt-updated", attempt: cancelled };
    }
    return { kind: "attempt-updated", attempt: current ?? attempt };
  }

  /**
   * Answers the question a running or restart-restored attempt asked. When the
   * turn is live in this host, the answer is delivered through its runner
   * channel and the returned attempt is the one it journaled. When a host
   * restart ended the previous process while the attempt was parked awaiting
   * the person's answer, a recoverable non-secret question records the answer
   * on the parked attempt and continues the conversation in a new turn using
   * that answer; an unrecoverable question (a secret question or a provider
   * session without a resume cursor) fails closed as unavailable and settles
   * interrupted.
   */
  async #answerTurnQuestion(
    command: Extract<
      ReturnType<typeof decodeFolderlessThreadCommand>,
      { kind: typeof THREAD_COMMAND.text.answerTurnQuestion }
    >,
    initiator: "user" | "agent" | undefined,
    context?: FolderlessThreadServiceExecutionContext,
  ): Promise<FolderlessThreadCommandResult> {
    if (
      command.attachments !== undefined &&
      (initiator !== "user" || context?.fromOutsideAgent === true)
    )
      throw new FolderlessThreadServiceError({
        category: "unauthorized",
        message: "Only you, from a window or a device you paired, can attach files to an answer.",
      });
    if ((command.secretAnswer === undefined) === (command.answer === undefined))
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Answer a question with either its answer or its secret answer.",
      });
    // A secret is the person's own to give: only a window on this host or a
    // device they paired answers one, never an agent acting for them.
    if (
      command.secretAnswer !== undefined &&
      (initiator !== "user" || context?.fromOutsideAgent === true)
    )
      throw new FolderlessThreadServiceError({
        category: "unauthorized",
        message: "Only you, from a window or a device you paired, can answer a secret question.",
      });
    if (
      command.secretAnswer !== undefined &&
      (command.secretAnswer.trim().length === 0 ||
        command.secretAnswer.length > MAX_SECRET_ANSWER_LENGTH)
    )
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: `A secret answer is between 1 and ${String(MAX_SECRET_ANSWER_LENGTH)} characters.`,
      });
    const outcome = await this.#withThreadAdmission(command.threadId, async () => {
      const thread = this.#requireActiveThread(command.threadId);
      this.#assertExpectedThreadVersion(thread, command.expectedVersion);
      const attempt = this.#readAttemptForTurn(
        thread.id,
        String(command.turnId),
        String(command.attemptId),
      );
      const question = attempt === undefined ? undefined : openQuestion(attempt);
      if (
        attempt === undefined ||
        question === undefined ||
        String(attempt.turnId) !== String(command.turnId) ||
        String(question.requestId) !== String(command.requestId)
      ) {
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message: "Attempt has no open question by that identity.",
        });
      }
      if (
        question.questionnaire?.personOnly === true &&
        (initiator !== "user" || context?.fromOutsideAgent === true)
      )
        throw new FolderlessThreadServiceError({
          category: "unauthorized",
          message: "Only you can answer this permission request.",
        });
      // An outside agent's grant checked the thread's providers before the
      // request reached here; the answer goes to the attempt's own provider,
      // which a pool or fallback chose, so that is read too.
      if (context?.fromOutsideAgent === true) {
        const refusal = personalSignInRefusals(
          this.#persistence.readProviderInstance(
            decodeProviderInstanceId(attempt.providerInstanceId),
          ),
        )?.refusesOutsideAgents;
        if (refusal !== undefined)
          throw new FolderlessThreadServiceError({ category: "unauthorized", message: refusal });
      }
      // A secret answer reaches only the question that asked for one, and a
      // secret question takes no answer the attempt would record.
      if ((question.secret === true) !== (command.secretAnswer !== undefined))
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message:
            question.secret === true
              ? "That question asks for a secret. Answer it in its thread."
              : "That question does not ask for a secret.",
        });
      const answer = command.secretAnswer ?? command.answer ?? "";
      if (question.questionnaire !== undefined) {
        const validation = validateQuestionnaireAnswer(question.questionnaire, answer);
        if (validation.status === "invalid")
          throw new FolderlessThreadServiceError({
            category: "invalid",
            message: validation.message,
          });
      }
      if (
        command.attachments !== undefined &&
        (question.attachmentKinds === undefined || question.secret === true)
      )
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message: "This question only accepts a text answer.",
        });
      const answered = await this.#turnRunner.deliverQuestionAnswer({
        attemptId: String(command.attemptId),
        requestId: String(command.requestId),
        answer,
        ...(command.attachments === undefined ? {} : { attachments: command.attachments }),
        ...(command.secretAnswer === undefined ? {} : { secret: true }),
      });
      if (answered !== undefined) {
        return { kind: "live" as const, attempt: answered };
      }
      if (command.attachments !== undefined)
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message:
            "The waiting question could not accept those files. Check them or send only the text.",
        });
      const view = this.#persistence.readFolderlessThreadView(thread.id);
      const tail = activeFolderlessTurns(view?.turns ?? []).at(-1);
      const tailAttempt = tail?.attempts.at(-1);
      const recoverable =
        !this.#turns.executions.has(String(command.attemptId)) &&
        !this.isTurnActive(thread.id) &&
        tail !== undefined &&
        tailAttempt !== undefined &&
        String(tail.id) === String(command.turnId) &&
        String(tailAttempt.id) === String(command.attemptId) &&
        this.#canRecoverRestoredQuestion(thread, attempt, question);
      if (!recoverable) {
        // The turn is not running in this host and cannot continue cleanly
        // (for example, a secret question whose live channel died or a
        // provider session with no resume cursor): settle it interrupted so
        // the transcript names the outcome and does not hold an undeliverable
        // card forever.
        if (!this.#turns.executions.has(String(command.attemptId))) {
          const settled = transitionFolderlessAttempt(attempt, {
            outcome: "interrupted",
            updatedAt: decodeTimestamp(this.#clock()),
            failure: { code: decodeDiagnosticFailureCode("unavailable") },
          });
          this.#persistence.journal.append({
            aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
            expectedVersion: readAggregateVersion(
              this.#persistence.connection,
              "thread.text",
              thread.id,
            ),
            events: [
              this.#pending("thread.text.attempt-updated@1", {
                kind: "attempt-updated",
                attempt: settled,
              }),
            ],
          });
        }
        throw new FolderlessThreadServiceError({
          category: "unavailable",
          message: "The provider is no longer running this turn; interrupt it and ask again.",
        });
      }
      this.#admitHarnessTurn(thread);
      this.#assertNotCompacting(thread.id);
      // The question answer already holds thread admission. Only a recovered
      // question needs a new turn, so count its preparation from here.
      return this.#turns.admissions.track(thread.id, async () => {
        const timestamp = decodeTimestamp(this.#clock());
        const continuationPrompt = restoredQuestionContinuationPrompt(question, answer);
        const submissionId = decodeFolderlessSubmissionId(
          restartContinuationId(
            `${THREAD_PROTOCOL.textQuestionAnswer}:${String(attempt.id)}:${question.requestId}`,
          ),
        );
        const userMessage = this.#prepareContent(thread.id, "user", continuationPrompt);
        const userMessageRef = userMessage.reference;
        const sequence = (view?.turns.length ?? 0) + 1;
        const turnId = this.#uuid() as FolderlessTurn["id"];
        const routing = await this.#computeTurnRouting(thread, turnId);
        if (routing !== undefined && routing.decision.decision.kind === "waiting") {
          await this.#multiModelRoute.persistTurnRoute(routing.decision);
          throw new FolderlessThreadServiceError(
            decodeFolderlessThreadFailure({
              category: "waiting",
              message: routing.decision.decision.message,
            }),
          );
        }
        const executionThread = routing?.executionThread ?? thread;
        const prepared = await this.#prepareTurnExecution(
          executionThread,
          continuationPrompt,
          userMessageRef,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "send",
          { ...context, turnId },
        );
        const answeredAttempt = answerFolderlessTurnQuestion(attempt, {
          turnId: command.turnId,
          attemptId: command.attemptId,
          requestId: command.requestId,
          answer,
          answeredAt: timestamp,
        });
        const settledAttempt = transitionFolderlessAttempt(answeredAttempt, {
          outcome: "interrupted",
          updatedAt: timestamp,
        });
        const continuationTurn = beginFolderlessTurn(prepared.executionThread, {
          turnId,
          submissionId,
          attemptId: this.#uuid() as FolderlessAttempt["id"],
          providerSessionId:
            prepared.nativeSession?.providerSessionId ?? decodeProviderSessionId(this.#uuid()),
          ...(prepared.nativeSession?.resumeCursor === undefined
            ? {}
            : { resumeCursor: prepared.nativeSession.resumeCursor }),
          ...(prepared.handoff === undefined ? {} : { handoff: prepared.handoff }),
          ...(prepared.inputReceipt === undefined ? {} : { inputReceipt: prepared.inputReceipt }),
          ...(prepared.describedImages === undefined
            ? {}
            : { describedImages: prepared.describedImages }),
          contextManifestId: prepared.context.snapshot.next.manifest.id,
          ...(prepared.sideChatSourceReceipt === undefined
            ? {}
            : { sideChatSourceReceipt: prepared.sideChatSourceReceipt }),
          userMessageRef,
          // The words that carry the answer are Octant's. The answer is the
          // person's only when they gave it; an outside agent can answer too.
          sender:
            initiator === "user" && context?.fromOutsideAgent !== true
              ? { kind: "wake", confirmedByPerson: true }
              : { kind: "wake" },
          trackerMentions: findTrackerMentions(continuationPrompt),
          sequence,
          expectedVersion: command.expectedVersion,
          createdAt: timestamp,
        });
        const continuationAttempt = continuationTurn.attempts[0];
        if (continuationAttempt === undefined) {
          throw new FolderlessThreadServiceError({
            category: "unavailable",
            message: "The continuation turn could not be initialized.",
          });
        }
        const updatedThread = {
          ...withoutThreadRest(thread),
          version: (command.expectedVersion + 1) as AggregateVersion,
          updatedAt: timestamp,
        };
        const releaseDrain = await this.#acceptHarnessTurn(thread, prepared);
        try {
          this.#persistence.journal.append(
            {
              aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
              expectedVersion: command.expectedVersion,
              events: [
                this.#pending("thread.updated@1", {
                  kind: "thread-updated",
                  thread: updatedThread,
                }),
                this.#pending("thread.text.attempt-updated@1", {
                  kind: "attempt-updated",
                  attempt: settledAttempt,
                }),
                this.#pending("thread.text.turn-created@1", {
                  kind: "turn-created",
                  turn: continuationTurn,
                }),
                ...(routing !== undefined && routing.decision.decision.kind === "selected"
                  ? [
                      this.#pending("thread.text.turn-route-decided@1", {
                        kind: "turn-route-decided",
                        decision: routing.decision,
                      }),
                    ]
                  : []),
              ],
            },
            {
              beforeEvents: (connection) => {
                this.#writePreparedContent(connection, userMessage);
                for (const content of prepared.describedContents ?? [])
                  this.#writePreparedContent(connection, content);
              },
            },
          );
        } catch (error) {
          releaseDrain();
          throw error;
        }
        return {
          kind: "recovered" as const,
          thread: updatedThread,
          turn: continuationTurn,
          attempt: continuationAttempt,
          settledAttempt,
          prompt: continuationPrompt,
          releaseDrain,
          prepared,
        };
      });
    });
    if (outcome.kind === "live") return { kind: "attempt-updated", attempt: outcome.attempt };
    void this.#runAttempt({
      ...outcome,
      ...(context?.windowId === undefined ? {} : { windowId: context.windowId }),
    }).catch(() => undefined);
    return { kind: "attempt-updated", attempt: outcome.settledAttempt };
  }

  async #requestDeletion(
    command: Extract<
      ReturnType<typeof decodeFolderlessThreadCommand>,
      { kind: typeof THREAD_COMMAND.text.delete }
    >,
  ): Promise<void> {
    const thread = this.#persistence.readThreadWithoutFolder(command.threadId);
    if (thread === undefined) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: THREAD_RESPONSE_MESSAGES.missing,
      });
    }
    this.#assertNoActiveTurn(this.#persistence.readFolderlessThreadView(thread.id), thread.id);
    const aggregateVersion = readAggregateVersion(
      this.#persistence.connection,
      "thread.text",
      thread.id,
    );
    const timestamp = decodeTimestamp(this.#clock());
    const deleting = requestFolderlessThreadDeletion(
      { ...thread, version: aggregateVersion },
      {
        expectedVersion: command.expectedVersion,
        updatedAt: timestamp,
      },
    );
    this.#persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
      expectedVersion: command.expectedVersion,
      events: [
        this.#pending("thread.updated@1", { kind: "thread-updated", thread: deleting }),
        this.#pending("thread.text.deletion-requested@1", {
          kind: "deletion-requested",
          threadId: thread.id,
          requestedAt: timestamp,
        }),
      ],
    });
  }

  async #prepareTurnExecution(
    requestedThread: ThreadWithoutFolder,
    prompt: string,
    currentRef: FolderlessContentReference,
    attachmentIds?: ReadonlyArray<FolderlessAttachmentId>,
    previewSelections?: ReadonlyArray<PreviewContextSelection>,
    canvasSelections?: ReadonlyArray<CanvasContextSelection>,
    /**
     * `#thread` mentions this turn names. Like preview and canvas selections,
     * they belong to the turn that made them: a retry or resume passes none,
     * so nothing a mention contributed is replayed.
     */
    threadMentionIds?: ReadonlyArray<MentionableThreadId>,
    extensionSelections?: ReadonlyArray<ExtensionSelection>,
    extensionPhase: "send" | "replay" | "resume" = "send",
    /** The caller's context, with the turn being prepared for the tools that name it. */
    executionContext?: FolderlessThreadServiceExecutionContext & {
      readonly turnId?: FolderlessTurn["id"];
    },
    preResolvedExtensions?: {
      readonly selections: ReadonlyArray<ExtensionSelection>;
      readonly entries: ReadonlyArray<ResolvedFolderlessExtensionContextEntry>;
      readonly toolSet?: AppManagedToolSet;
      readonly attachedServers?: ReadonlyArray<LiveTurnMcpServerAttachment>;
    },
    sideChatReturns?: ReadonlyArray<SideChatDraftReturnReference>,
    toolCatalogHandoff = false,
    contextInputPolicy?: ConversationInputPolicy,
    admittedInputReceipt?: ConversationInputReceipt,
    /**
     * A clean provider session with nothing handed over: the turn reads no
     * earlier attempt, so it resumes, hands over and rebuilds nothing, and a
     * changed tool catalogue does not stop it.
     */
    freshContext = false,
  ): Promise<PreparedFolderlessTurn> {
    assertOrdinaryFolderless(requestedThread);
    const settings = this.#requireFolderlessSettings();
    // Every send, retry, resume and delivery is prepared here, before its
    // turn or attempt is journaled: the provider it was routed to (a pool's
    // choice, or a retry's attempt) is checked before it is probed, and the
    // fallback is checked before it is, so no session opens for a refusal.
    this.#refuseUnattendedOn(requestedThread.providerInstanceId, executionContext);
    const routed = await this.#resolveTurnProvider(
      requestedThread,
      settings,
      extensionPhase,
      executionContext,
    );
    const thread = routed.thread;
    const providerInstanceId = routed.providerInstanceId;
    const driver = routed.driver;
    const probe = routed.probe;
    const nativeConversation = driver.conversationOwnership === "provider";
    // Only a new message continues a host-resumable session; a retry or
    // resume is planned on the host as before.
    const resumableHost =
      driver.conversationOwnership === "host-resumable" && extensionPhase === "send";
    const threadView = this.#persistence.readFolderlessThreadView(thread.id);
    const tailTurn = threadView?.turns.at(-1);
    // A rewound tail ran in a session that still holds the turns the person
    // removed, so that session is never taken up again. With nothing kept the
    // thread starts again as it did at first.
    const rewoundAt = tailTurn?.rewound?.rewoundAt;
    // An attempt that ran on a kept turn after the rewind (a retry, or a turn
    // sent since) started its own session from the kept conversation, so it,
    // not the rewound tail, is the session to carry on from.
    const sinceRewind =
      rewoundAt === undefined
        ? undefined
        : activeFolderlessTurns(threadView?.turns ?? [])
            .flatMap((turn) => turn.attempts.map((attempt) => ({ turn, attempt })))
            .filter(({ attempt }) => attempt.createdAt > rewoundAt)
            .reduce<{ turn: FolderlessTurn; attempt: FolderlessAttempt } | undefined>(
              (latest, candidate) =>
                latest === undefined || candidate.attempt.createdAt >= latest.attempt.createdAt
                  ? candidate
                  : latest,
              undefined,
            );
    const rewoundTail = rewoundAt !== undefined && sinceRewind === undefined;
    // A retry sends the kept turn it retries as its own prompt, so that turn
    // does not count as something left to hand over.
    const keptTurns = activeFolderlessTurns(threadView?.turns ?? []).filter(
      (turn) => String(turn.userMessageRef.contentId) !== String(currentRef.contentId),
    );
    const previousTurn =
      sinceRewind?.turn ?? (rewoundTail && keptTurns.length === 0 ? undefined : tailTurn);
    const previous = sinceRewind?.attempt ?? previousTurn?.attempts.at(-1);
    const loadedAttachments = await this.#loadFinalizedAttachments(thread.id, attachmentIds);
    // A file the model does not take natively goes in as its text when it is
    // text, since Chat has no folder to name it in; any other is refused.
    const turnModel = probe.models.find((model) => String(model.id) === String(thread.modelId));
    const attachedFiles = folderlessAttachedFiles(loadedAttachments, (mediaType) => {
      const modality = attachmentMediaTypeToModality(mediaType);
      return (
        probe.capabilities.nativeAttachments === "supported" &&
        modality !== undefined &&
        turnModel?.inputModalities.includes(modality) === true
      );
    });
    if (attachedFiles.status === "refused") {
      throw new FolderlessThreadServiceError({
        category: "unsupported",
        message: attachedFiles.message,
      });
    }
    let attachments = attachedFiles.attachments;
    // A model that cannot read images gets the words Sees images writes for
    // each one; the images stay on the turn for the record. With no model to
    // describe them the turn is refused rather than sent without them.
    const described = await this.#describeTurnImages(
      thread,
      probe,
      attachments,
      () =>
        executionContext?.admissionCurrent?.() !== false &&
        executionContext?.imagesCurrent?.() !== false,
    );
    if (described !== undefined) attachments = [];
    const promptForModel = [...(described?.texts ?? []), ...attachedFiles.texts, prompt].join(
      "\n\n",
    );
    const researchRoute = this.#resolveResearchRoute(thread, settings, probe);
    this.#assertResearchAvailable(thread, researchRoute);
    const toolsSupported =
      this.#effectiveAppManagedTools(probe, decodeProviderModelId(thread.modelId)) === "supported";
    const carriesAppTools =
      executionContext?.windowId !== undefined &&
      executionContext.hostRun !== true &&
      toolsSupported;
    // A turn the host sends with no window takes only the tools that need
    // none; the window-scoped set (Computer, the window's harness and the
    // other tools keyed on a window) stays with turns a window sends.
    const hostRunTools =
      !carriesAppTools && executionContext?.hostRun === true && toolsSupported
        ? this.#resolveHostRunTools?.({
            thread,
            ...(executionContext.turnId === undefined ? {} : { turnId: executionContext.turnId }),
          })
        : undefined;
    const hostAppTools =
      carriesAppTools && this.#resolveAppManagedTools !== undefined
        ? this.#resolveAppManagedTools({
            windowId: executionContext.windowId,
            thread,
            ...(executionContext.turnId === undefined ? {} : { turnId: executionContext.turnId }),
            ...(threadMentionIds === undefined ? {} : { threadMentionIds }),
            ...(executionContext.coordinationDepth === undefined
              ? {}
              : { coordinationDepth: executionContext.coordinationDepth }),
          })
        : hostRunTools;
    // Computer is offered on every eligible turn, built here against the
    // provider the turn routes to rather than with the send's selections.
    const computerTools = carriesAppTools
      ? this.#resolveComputerUseTools?.({ thread, windowId: executionContext.windowId })
      : undefined;
    const searchTools = this.#webSearchTools(thread, researchRoute, hostAppTools);
    const appManagedTools =
      computerTools === undefined && searchTools === undefined
        ? hostAppTools
        : combineAppManagedToolSets(searchTools, hostAppTools, computerTools);
    // A model that cannot carry Octant's tools skips the connectors the
    // thread was created with, as Work and Code do, so a mark never makes a
    // Folderless turn fail; a connector named with @ is still checked and refused.
    const offers =
      toolsSupported && (thread.offeredExtensionIds?.length ?? 0) > 0 ? "included" : "skipped";
    const resolvedExtensions =
      preResolvedExtensions !== undefined && offers === "skipped"
        ? preResolvedExtensions
        : await this.#resolveExtensionContext(
            thread,
            extensionSelections,
            extensionPhase,
            executionContext?.windowId,
            offers,
          );
    let tools = this.#mergeToolSets(
      appManagedTools,
      resolvedExtensions.toolSet,
      MAX_PROVIDER_TOOLS,
    );
    let toolsPrepared = false;
    try {
      const mentioned: ConnectorHistoryHandoffSource[] = [];
      const threadMentionContexts = await this.#resolveThreadMentions(
        thread.id,
        threadMentionIds,
        executionContext,
        tools?.definitions.some((definition) => definition.name === THREAD_DIALOGUE_TOOL_NAME) ===
          true,
        (source) => mentioned.push(source),
      );
      const sideChatSourceRead = await this.#resolveSideChatSource(
        thread,
        executionContext,
        (tools?.definitions ?? [])
          .map((definition) => definition.name)
          .filter((name) => SIDE_CHAT_READ_TOOL_NAMES.has(name)),
      );
      const sideChatReceipt = sideChatSourceRead?.receipt;
      const sideChatHistory: ConnectorHistoryHandoffSource[] =
        sideChatReceipt === undefined
          ? []
          : [
              {
                threadId: String(sideChatReceipt.sourceThreadId),
                previousProviderInstanceId: sideChatSourceRead?.transcriptProviderInstanceId,
              },
            ];
      const earlierProvider =
        previous?.handoff?.reason === "provider-switch" && previous.outcome !== "completed"
          ? previous.handoff.previousProviderInstanceId
          : previous?.providerInstanceId;
      const crossesProviders = earlierProvider !== providerInstanceId;
      const signal = executionContext?.connectorTransferSignal;
      const prepareHistory = (
        sources: ReadonlyArray<ConnectorHistoryHandoffSource>,
        includeMentions: boolean,
      ) =>
        prepareConnectorHistoryHandoff(
          this.#connectorHistory,
          {
            threadId: String(thread.id),
            projectId: thread.projectId === undefined ? undefined : String(thread.projectId),
            providerInstanceId: String(providerInstanceId),
            windowId:
              executionContext?.typedByPerson === true ? executionContext.windowId : undefined,
            ...(signal === undefined ? {} : { signal }),
            ...(includeMentions ? { mentioned } : {}),
          },
          sources,
        );
      let connectorHistoryCurrent = await prepareHistory(
        [
          {
            threadId: String(thread.id),
            previousProviderInstanceId: earlierProvider,
            // The current snapshot is checked explicitly. Its new receipt must
            // not appear as earlier history when the guard is rechecked at launch.
            ...(sideChatReceipt === undefined
              ? {}
              : { before: this.#persistence.journal.headSequence() + 1 }),
          },
          ...(crossesProviders ? sideChatHistory : []),
        ],
        crossesProviders,
      );
      const assertConnectorHistoryCurrent = () => {
        if (connectorHistoryCurrent?.() !== true)
          throw new FolderlessThreadServiceError({
            category: "unauthorized",
            message: CONNECTOR_HISTORY_HANDOFF_REFUSAL,
          });
      };
      assertConnectorHistoryCurrent();
      const branchWithoutSession =
        thread.branchedFrom !== undefined &&
        previousTurn !== undefined &&
        previousTurn.sequence <= thread.branchedFrom.carriedTurnCount;
      const accountMove = await this.#carryMovedAccountSession(thread, previous, {
        eligible:
          nativeConversation &&
          extensionPhase !== "resume" &&
          !rewoundTail &&
          !toolCatalogHandoff &&
          !branchWithoutSession &&
          !freshContext,
      });
      // The session the turn takes up: the moved one under the new account
      // when it came along, otherwise the previous attempt's as it stands.
      const sessionPrevious = freshContext ? undefined : (accountMove.session ?? previous);
      const needsHandoff = (candidate: AppManagedToolSet | undefined): boolean =>
        sessionPrevious?.resumeCursor !== undefined &&
        String(sessionPrevious.providerInstanceId) === String(thread.providerInstanceId) &&
        driver.toolCatalogContinuation?.({
          resumeCursor: sessionPrevious.resumeCursor,
          tools: candidate?.definitions ?? [],
        }) === "handoff-required";
      let catalogChanged = needsHandoff(tools);
      // A host-run turn (a routine's or a follow-up's) has no person to
      // choose Continue with updated tools, so where its host-run tools are
      // all that a saved session's fixed catalog lacks, the turn goes without
      // them rather than failing. Seen with a Codex follow-up whose saved
      // session predated the Canvas: the send failed as a launch error.
      if (catalogChanged && !toolCatalogHandoff && hostRunTools !== undefined) {
        const withoutHostRun = this.#mergeToolSets(
          searchTools,
          resolvedExtensions.toolSet,
          MAX_PROVIDER_TOOLS,
        );
        if (!needsHandoff(withoutHostRun)) {
          await hostRunTools.close?.().catch(() => undefined);
          tools = withoutHostRun;
          catalogChanged = false;
        }
      }
      if (catalogChanged && !toolCatalogHandoff) {
        throw new FolderlessThreadServiceError({
          category: "tools-changed",
          message:
            "The saved session has different tools. Choose Continue with updated tools to start a fresh session with the conversation handed over as text. Your draft and saved conversation are preserved.",
        });
      }
      // A summary a rule prepared in the background after an earlier turn is
      // committed now, before the session decision reads it, when the part it
      // summarized is unchanged; otherwise it is discarded. One still being
      // written is left alone: this message never waits for it.
      this.#contextHarness.usePreparedCompaction(
        decodeContextSubjectRef({ aggregateType: "thread.text", aggregateId: String(thread.id) }),
        {
          conversation: () => this.sessionCompactionConversation(thread.id),
          providerInstanceId: thread.providerInstanceId,
          modelId: thread.modelId,
        },
      );
      const sessionDecision = decideConversationSession({
        recipient: {
          providerInstanceId: String(thread.providerInstanceId),
          owner: nativeConversation ? "runtime" : resumableHost ? "host-resumable" : "host",
        },
        ...(sessionPrevious === undefined
          ? {}
          : {
              previous: {
                ...(toolCatalogHandoff && driver.toolCatalogContinuation !== undefined
                  ? { toolCatalogHandoff: true }
                  : {}),
                ...(rewoundTail ? { rewound: true } : {}),
                providerInstanceId: String(sessionPrevious.providerInstanceId),
                continuable: resumableHost
                  ? this.#hostResumableSessionContinues(
                      thread,
                      sessionPrevious,
                      threadView?.turns ?? [],
                    )
                  : sessionPrevious.resumeCursor !== undefined &&
                    (sessionPrevious.modelId === thread.modelId ||
                      probe.capabilities.modelSwitch === "supported"),
                // A same-provider model swap the provider cannot carry on starts
                // a fresh session with a handoff instead of refusing the turn.
                ...(sessionPrevious.modelId !== thread.modelId &&
                probe.capabilities.modelSwitch !== "supported"
                  ? { modelSwitchHandoff: true }
                  : {}),
                // The session cursor is recorded when the session starts, before
                // the provider is sent anything, so an attempt that carried a
                // handoff and did not complete may never have delivered it.
                // A carried session holds the whole conversation, so an attempt
                // that took one up and did not complete left nothing undelivered.
                ...(sessionPrevious.handoff === undefined ||
                sessionPrevious.outcome === "completed" ||
                sessionPrevious.handoff.reason === "account-move"
                  ? {}
                  : { undeliveredHandoff: sessionPrevious.handoff.reason }),
              },
            }),
        // A branch copies message text, never the source's session, so until it
        // has run a turn of its own there is no session to resume.
        branchWithoutSession: branchWithoutSession && !freshContext,
        // A resume continues a conversation that already has a session. A new
        // message may start a handed-over one, and so may a retry whose own
        // earlier session may never have received its handoff.
        handoff: extensionPhase !== "resume" ? "allowed" : "refused",
      });
      if (sessionDecision.kind === "refuse") {
        throw new FolderlessThreadServiceError({
          category: "unavailable",
          message:
            "The selected provider and model cannot resume this thread’s session. Its history is preserved.",
        });
      }
      let nativeSession = sessionDecision.kind === "continue-session" ? sessionPrevious : undefined;
      let handoff =
        sessionDecision.kind === "new-session-with-handoff"
          ? this.#selectConversationHandoff(thread, threadView, sessionDecision.reason, {
              ...(accountMove.textCause === undefined
                ? {}
                : { accountMoveTextCause: accountMove.textCause }),
              // A handoff that never completed is made again from the provider
              // the conversation came from, not the one that may not have got it.
              from:
                previous?.handoff?.reason === "provider-switch" && previous.outcome !== "completed"
                  ? {
                      providerInstanceId: previous.handoff.previousProviderInstanceId,
                      modelId: previous.handoff.previousModelId,
                    }
                  : previous === undefined
                    ? undefined
                    : {
                        providerInstanceId: previous.providerInstanceId,
                        modelId: previous.modelId,
                      },
              excludeTurnId: threadView?.turns.find(
                (turn) => String(turn.userMessageRef.contentId) === String(currentRef.contentId),
              )?.id,
            })
          : undefined;
      const branchNeedsInputs =
        thread.branchedFrom !== undefined &&
        previousTurn !== undefined &&
        previousTurn.sequence <= thread.branchedFrom.carriedTurnCount;
      const hostInputReason =
        sessionDecision.kind !== "host-rebuild" ||
        freshContext ||
        !keptTurns.some(
          (turn) => turn.attachmentIds.length > 0 || (turn.originalInputs?.length ?? 0) > 0,
        )
          ? undefined
          : rewoundTail
            ? "rewind"
            : branchNeedsInputs
              ? "branch"
              : previous !== undefined &&
                  (String(previous.providerInstanceId) !== String(thread.providerInstanceId) ||
                    String(previous.modelId) !== String(thread.modelId))
                ? "provider-switch"
                : undefined;
      const inputHandoff =
        handoff ??
        (hostInputReason === undefined
          ? undefined
          : this.#selectConversationHandoff(thread, threadView, hostInputReason, {
              from:
                previous === undefined
                  ? undefined
                  : { providerInstanceId: previous.providerInstanceId, modelId: previous.modelId },
              excludeTurnId: threadView?.turns.find(
                (turn) => String(turn.userMessageRef.contentId) === String(currentRef.contentId),
              )?.id,
            }));
      let inputReceipt: ConversationInputReceipt | undefined;
      let inputsCurrent: (() => boolean) | undefined;
      let transferredAttachmentIds: ReadonlySet<string> | undefined;
      let excludePriorAttachmentTexts = false;
      const inputOnlyBlocks: ProviderContextBlock[] = [];
      const inputPurpose =
        inputHandoff?.record.reason ??
        (sessionDecision.kind === "host-rebuild" ? admittedInputReceipt?.purpose : undefined);
      if (inputPurpose !== undefined) {
        const transfer = this.#conversationInputTransfer;
        const previousReceipt =
          admittedInputReceipt?.purpose === inputPurpose
            ? admittedInputReceipt
            : previous?.outcome !== "completed" && previous?.inputReceipt?.purpose === inputPurpose
              ? previous.inputReceipt
              : undefined;
        if (
          transfer === undefined &&
          ((inputHandoff?.selection.inputs?.length ?? 0) > 0 ||
            inputHandoff?.selection.inputUnavailable === true ||
            previousReceipt !== undefined)
        )
          throw new FolderlessThreadServiceError({
            category: "unavailable",
            message: "Original source inputs cannot be transferred on this host. Nothing was sent.",
          });
        const prepared = await transfer?.prepare({
          owner: {
            mode: THREAD_ROUTE.text,
            threadId: String(thread.id),
            projectId: thread.projectId === undefined ? null : String(thread.projectId),
          },
          purpose: inputPurpose,
          ...(inputHandoff === undefined ? {} : { selection: inputHandoff.selection }),
          ...(previousReceipt === undefined ? {} : { previous: previousReceipt }),
          ...(contextInputPolicy === undefined ? {} : { policy: contextInputPolicy }),
          target: {
            providerInstanceId: String(thread.providerInstanceId),
            modelId: String(thread.modelId),
          },
          current: () =>
            executionContext?.admissionCurrent?.() !== false &&
            this.#persistence.readThreadWithoutFolder(thread.id)?.lifecycle === "active",
        });
        if (prepared?.status === "refused")
          throw new FolderlessThreadServiceError({
            category: "unavailable",
            message: prepared.message,
          });
        if (prepared?.status === "ready" && prepared.receipt !== undefined) {
          inputsCurrent = prepared.inputsCurrent;
          attachments = [...attachments, ...prepared.attachments];
          inputReceipt = prepared.receipt;
          if (prepared.receipt.policy === "text-only") {
            excludePriorAttachmentTexts = true;
          } else {
            transferredAttachmentIds = new Set(
              prepared.manifest.items
                .filter(
                  (item) =>
                    item.status === "included" &&
                    item.input.source.mode === THREAD_ROUTE.text &&
                    item.input.source.threadId === String(thread.id),
                )
                .map((item) => item.input.source.attachmentId),
            );
          }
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

      this.#preflightFolderlessTurn(probe, thread, attachments, tools);
      const providerFacts = await this.#resolveProviderContextFacts(
        driver,
        probe,
        decodeProviderModelId(thread.modelId),
      );
      const sideChatSource = sideChatSourceRead?.text;
      let sideChatSourceContext =
        sideChatSource === undefined
          ? undefined
          : this.#sideChatSourceForTurn(thread.id, sideChatSource, {
              // Only a fresh send on a provider-owned session can lean on what
              // the session already holds. A host-owned conversation rebuilds
              // its context every turn and never saw the earlier snapshot, and
              // an edit, retry, or resume may rewind the session behind it.
              // Only a continued session still holds the earlier snapshot; a new
              // one, handed over or not, has never seen it.
              reusable: sessionDecision.kind === "continue-session" && extensionPhase === "send",
              previous,
            });
      let returnedProvenance: string | undefined;
      if ((sideChatReturns?.length ?? 0) > 0) {
        if (this.#resolveSideChatReturns === undefined)
          throw new FolderlessThreadServiceError({
            category: "unavailable",
            message: SIDE_CHAT_RETURN_UNAVAILABLE,
          });
        try {
          returnedProvenance = await this.#resolveSideChatReturns({
            references: sideChatReturns ?? [],
            readerThreadId: String(thread.id),
            mode: THREAD_ROUTE.text,
            ...(executionContext?.windowId === undefined
              ? {}
              : { windowId: executionContext.windowId }),
          });
        } catch {
          throw new FolderlessThreadServiceError({
            category: "unavailable",
            message: SIDE_CHAT_RETURN_UNAVAILABLE,
          });
        }
        if (returnedProvenance.trim().length === 0)
          throw new FolderlessThreadServiceError({
            category: "unavailable",
            message: SIDE_CHAT_RETURN_UNAVAILABLE,
          });
      }
      // A continued harness session already holds the conversation, but it is
      // still planned in full: the plan is what admission and capacity size the
      // request by (the session sends its transcript again with every request),
      // what a requested compaction summarizes from, and what decides whether
      // the conversation still fits. Only the send leaves it out.
      const personMemoryFor = (startsFreshSession: boolean) =>
        this.#personMemoryBlock?.({
          thread,
          windowId: executionContext?.windowId,
          startsFreshSession,
        });
      let personMemoryText = personMemoryFor(sessionDecision.kind !== "continue-session");
      const instructionBlocks = this.#octantInstructionBlocks?.({ thread }) ?? [];
      const priorTurnAttachedTexts =
        nativeConversation || excludePriorAttachmentTexts || freshContext
          ? undefined
          : await this.#priorTurnAttachedTexts(thread, threadView, {
              currentContentId: currentRef.contentId,
              maxCharacters: Math.max(
                0,
                MAX_FOLDERLESS_ATTACHED_TEXT_CHARACTERS - attachedFiles.characters,
              ),
              ...(transferredAttachmentIds === undefined
                ? {}
                : { skipAttachmentIds: transferredAttachmentIds }),
            });
      const planWith = (sideChatContext: string | undefined) =>
        this.#planContext(
          thread,
          promptForModel,
          currentRef,
          attachmentIds,
          previewSelections,
          canvasSelections,
          resolvedExtensions.entries,
          providerFacts.modelLimitObservations,
          providerFacts.serviceLimits,
          researchRoute,
          nativeConversation || freshContext ? [] : undefined,
          [sideChatContext, returnedProvenance]
            .filter((text) => text !== undefined && text.length > 0)
            .join("\n\n") || undefined,
          threadMentionContexts,
          handoff === undefined
            ? inputOnlyBlocks.length === 0
              ? undefined
              : inputOnlyBlocks
            : handoff.blocks,
          offersCanvasTool(tools?.definitions),
          appToolHostLines(tools?.definitions),
          personMemoryText,
          instructionBlocks,
          priorTurnAttachedTexts,
        );
      let context = planWith(sideChatSourceContext);
      // A plan that leaves earlier conversation out to fit cannot be met by the
      // continued session, which would carry all of it and drop older exchanges
      // on its own without a summary. The host rebuilds the history in a fresh
      // session instead and compacts what it drops, as for any host-planned turn.
      if (resumableHost && nativeSession !== undefined && conversationLeftOut(context)) {
        nativeSession = undefined;
        // The block was cut for the continuation; the new session is cut anew,
        // and the plan is built again once with it. The fresh session also
        // never saw the sidecar source the continued one held.
        personMemoryText = personMemoryFor(true);
        if (sideChatSource !== undefined && sideChatSourceContext !== sideChatSource)
          sideChatSourceContext = this.#sideChatSourceForTurn(thread.id, sideChatSource, {
            reusable: false,
            previous,
          });
        context = planWith(sideChatSourceContext);
      }
      // A continued session can reuse its copy. A full refresh or rebuild
      // carries the source again and needs the source's destination check.
      const resendsSideChat =
        sideChatHistory.length > 0 && sideChatSourceContext === sideChatSource;
      if (!crossesProviders && (resendsSideChat || mentioned.length > 0))
        connectorHistoryCurrent = await prepareHistory(
          resendsSideChat ? sideChatHistory : [],
          true,
        );
      // Planning may await provider facts or attachment reads before sharing
      // earlier context with a compactor or the new session.
      assertConnectorHistoryCurrent();
      const maintained = nativeConversation
        ? context
        : await this.#compactDroppedConversation(thread, context, driver, providerInstanceId);
      assertConnectorHistoryCurrent();
      if (
        !retainMentionedConnectorHistory(
          this.#connectorHistory,
          String(thread.id),
          mentioned,
          maintained.snapshot.next,
        )
      )
        throw new FolderlessThreadServiceError({
          category: "unavailable",
          message: CONNECTOR_MENTION_RETENTION_REFUSAL,
        });
      toolsPrepared = true;
      return {
        executionThread: thread,
        ...(inputsCurrent === undefined &&
        (this.#connectorHistory === undefined ||
          (!crossesProviders && sideChatHistory.length === 0 && mentioned.length === 0))
          ? {}
          : {
              inputsCurrent: () =>
                connectorHistoryCurrent?.() === true && inputsCurrent?.() !== false,
            }),
        ...(inputReceipt === undefined ? {} : { inputReceipt }),
        ...(described === undefined
          ? {}
          : {
              describedImages: described.records,
              describedContext: described.texts,
              describedContents: described.contents,
            }),
        ...(attachedFiles.texts.length === 0 ? {} : { attachedTextContext: attachedFiles.texts }),
        ...(nativeSession === undefined ? {} : { nativeSession }),
        ...(handoff !== undefined
          ? { handoff: handoff.record }
          : accountMove.record !== undefined && nativeSession === accountMove.session
            ? { handoff: accountMove.record }
            : {}),
        context:
          resumableHost && nativeSession !== undefined
            ? withoutHeldConversation(maintained)
            : maintained,
        attachments,
        researchRoute,
        serviceLimits: providerFacts.serviceLimits,
        ...(tools === undefined ? {} : { appManagedTools: tools }),
        ...(resolvedExtensions.attachedServers === undefined ||
        resolvedExtensions.attachedServers.length === 0
          ? {}
          : { attachedMcpServers: resolvedExtensions.attachedServers }),
        extensionSelections: resolvedExtensions.selections,
        ...(sideChatSourceRead?.receipt === undefined
          ? {}
          : { sideChatSourceReceipt: sideChatSourceRead.receipt }),
      };
    } finally {
      if (!toolsPrepared)
        await Effect.runPromise(
          Effect.promise(async () => {
            await tools?.close?.();
          }).pipe(
            Effect.timeout("2 seconds"),
            Effect.catchCause(() => Effect.logWarning("Prepared thread tool cleanup failed.")),
          ),
        );
    }
  }

  /**
   * Whether a new message may continue the previous attempt's harness session
   * instead of rebuilding the history. The session is taken up only as it
   * stands: on the model it was opened with (a resume keeps the session's own
   * model), after an attempt that ended cleanly or was cancelled or cut off
   * (the harness closes any open step on resume), and only while no host
   * compaction has summarized the conversation since, because the session
   * would never read that summary. Anything else is rebuilt on the host.
   *
   * Regenerating or resuming an earlier turn appends an attempt to that turn
   * after the tail ran, and the conversation then carries the new answer while
   * the tail's session still holds the one it replaced; continuing it would
   * answer from a history the thread no longer shows.
   */
  #hostResumableSessionContinues(
    thread: ThreadWithoutFolder,
    previous: FolderlessAttempt,
    turns: ReadonlyArray<FolderlessTurn>,
  ): boolean {
    const startedAt = Date.parse(previous.createdAt);
    const earlierTurnRevisedSince = activeFolderlessTurns(turns).some(
      (turn) =>
        String(turn.id) !== String(previous.turnId) &&
        turn.attempts.some((attempt) => Date.parse(attempt.createdAt) > startedAt),
    );
    return (
      !earlierTurnRevisedSince &&
      previous.resumeCursor !== undefined &&
      previous.modelId === thread.modelId &&
      (previous.outcome === "completed" ||
        previous.outcome === "cancelled" ||
        previous.outcome === "interrupted") &&
      !this.#contextHarness.hostCompactedSince(
        decodeContextSubjectRef({ aggregateType: "thread.text", aggregateId: String(thread.id) }),
        previous.updatedAt,
      )
    );
  }

  /**
   * The provider a turn runs on, together with the facts it reported.
   *
   * A fresh turn may move to the user's fallback route when the thread's own
   * provider can no longer serve it, so a provider that went unavailable or
   * dropped the thread's model mid-conversation does not end the conversation.
   * A replay or resume continues an existing provider session and stays on the
   * route its attempt recorded. Without a fallback preference, or when the
   * named route cannot honestly serve the same turn, the turn keeps the
   * thread's provider so the refusal reports the real reason.
   */
  async #resolveTurnProvider(
    thread: ThreadWithoutFolder,
    settings: ConfiguredFolderlessSettings,
    extensionPhase: "send" | "replay" | "resume",
    executionContext?: FolderlessThreadServiceExecutionContext,
  ): Promise<{
    readonly thread: ThreadWithoutFolder;
    readonly providerInstanceId: ProviderInstanceId;
    readonly driver: ProviderDriver;
    readonly probe: ProviderProbeResult;
  }> {
    const providerInstanceId = decodeProviderInstanceId(thread.providerInstanceId);
    // Constructing the driver for a provider whose configuration no driver can
    // serve throws, so it is part of the same failed active candidate as a
    // refused probe: a fallback route still gets its chance, and the original
    // failure is what the turn reports when no fallback is selected.
    const probed = await (async () => {
      try {
        const driver = this.#driver(providerInstanceId);
        const probe = await this.#probeProvider(driver, providerInstanceId);
        return { kind: "probed" as const, driver, probe };
      } catch (error: unknown) {
        return { kind: "failed" as const, error };
      }
    })();
    const active = () => {
      if (probed.kind === "failed") throw probed.error;
      return { thread, providerInstanceId, driver: probed.driver, probe: probed.probe };
    };
    if (extensionPhase !== "send") return active();
    const servesTurn = (routed: ThreadWithoutFolder, probe: ProviderProbeResult): boolean => {
      const modelId = decodeProviderModelId(routed.modelId);
      const facts = providerTurnFacts(probe, this.#effectiveAppManagedTools(probe, modelId));
      if (
        folderlessProviderServesTurn(facts, {
          modelId,
          requiredCapabilities: FOLDERLESS_TURN_REQUIRED_CAPABILITIES,
        }).kind !== "serves"
      ) {
        return false;
      }
      return this.#resolveResearchRoute(routed, settings, probe).kind !== "unavailable";
    };
    if (probed.kind === "probed" && servesTurn(thread, probed.probe)) {
      return { thread, providerInstanceId, driver: probed.driver, probe: probed.probe };
    }
    const preference = settings.providerFallback;
    const fallbackInstance =
      preference === undefined ||
      String(preference.providerInstanceId) === String(providerInstanceId)
        ? undefined
        : this.#persistence.readProviderInstance(
            decodeProviderInstanceId(preference.providerInstanceId),
          );
    const fallbackRefusedForAutoRouting =
      personalSignInRefusals(fallbackInstance)?.refusesAutomaticCrossModelRouting !== undefined ||
      (fallbackInstance !== undefined &&
        this.#connectorHistory?.allows(String(thread.id), String(fallbackInstance.id)) === false);
    if (
      preference !== undefined &&
      String(preference.providerInstanceId) !== String(providerInstanceId) &&
      !fallbackRefusedForAutoRouting
    )
      this.#refuseUnattendedOn(preference.providerInstanceId, executionContext, "routable-only");
    const candidate =
      preference === undefined ||
      String(preference.providerInstanceId) === String(providerInstanceId) ||
      fallbackRefusedForAutoRouting
        ? undefined
        : await this.#probeFallbackProvider(
            decodeProviderInstanceId(preference.providerInstanceId),
          );
    const candidateFacts =
      preference === undefined || candidate === undefined
        ? undefined
        : providerTurnFacts(
            candidate.probe,
            this.#effectiveAppManagedTools(
              candidate.probe,
              decodeProviderModelId(preference.modelId),
            ),
          );
    const decision = selectFolderlessProviderFallback({
      preference,
      activeProviderInstanceId: providerInstanceId,
      requiredCapabilities: FOLDERLESS_TURN_REQUIRED_CAPABILITIES,
      candidate: candidateFacts,
    });
    if (decision.kind === "selected" && candidate !== undefined) {
      const routed = threadAsRoutedFor(thread, {
        providerInstanceId: candidate.providerInstanceId,
        modelId: decision.modelId,
      });
      if (servesTurn(routed, candidate.probe)) {
        return {
          thread: routed,
          providerInstanceId: candidate.providerInstanceId,
          driver: candidate.driver,
          probe: candidate.probe,
        };
      }
    }
    return active();
  }

  async #probeFallbackProvider(providerInstanceId: ProviderInstanceId): Promise<
    | undefined
    | {
        readonly providerInstanceId: ProviderInstanceId;
        readonly driver: ProviderDriver;
        readonly probe: ProviderProbeResult;
      }
  > {
    const instance = this.#persistence.readProviderInstance(providerInstanceId);
    if (instance === undefined || instance.enabled !== true) {
      // A disabled or missing fallback is not a route. Never construct its
      // driver or invoke probe(), which could spawn a CLI, touch credentials,
      // or make network requests. The turn reports the thread's own provider
      // refusal instead.
      return undefined;
    }
    try {
      const driver = this.#driver(providerInstanceId);
      const probe = await this.#probeProvider(driver, providerInstanceId);
      return { providerInstanceId, driver, probe };
    } catch {
      // An unobservable fallback is not a route. The turn reports why the
      // thread's own provider refused instead of this instance's failure.
      return undefined;
    }
  }

  /**
   * Resolve the source-thread context for a Side Chat sidecar's turn.
   *
   * The link and the Open check both live behind the port, so this only has to
   * decide what an unreadable source means: refuse. A sidecar exists to answer
   * questions about one specific thread, and answering from nothing would let
   * a deleted or newly unauthorized source pass as an empty conversation.
   */
  async #resolveSideChatSource(
    thread: ThreadWithoutFolder,
    executionContext: FolderlessThreadServiceExecutionContext | undefined,
    readToolNames: ReadonlyArray<string>,
  ): Promise<Extract<SideChatSourceContext, { kind: "resolved" }> | undefined> {
    if (this.#resolveSideChatSourceContext === undefined) return undefined;
    let source: SideChatSourceContext | undefined;
    try {
      source = await this.#resolveSideChatSourceContext({
        sidecarThreadId: thread.id,
        ...(executionContext?.windowId === undefined
          ? {}
          : { windowId: executionContext.windowId }),
        readToolNames,
      });
    } catch {
      // A resolver that throws says nothing about whether this thread is a
      // sidecar, so it cannot be read as "ordinary thread".
      throw new FolderlessThreadServiceError({
        category: "unavailable",
        message: SIDE_CHAT_SOURCE_UNREADABLE,
      });
    }
    if (source === undefined) return undefined;
    if (
      source.kind === "unreadable" ||
      (this.#connectorHistory !== undefined && source.receipt === undefined)
    ) {
      throw new FolderlessThreadServiceError({
        category: "unavailable",
        message: SIDE_CHAT_SOURCE_UNREADABLE,
      });
    }
    return source;
  }

  /**
   * The source snapshot this Side Chat turn sends, or a one-line "unchanged"
   * when the provider session already holds an identical one.
   *
   * A provider that owns its conversation stores every turn's context in its
   * own history, so resending a byte-identical snapshot of up to forty messages
   * each turn grew that history by the same block over and over. The snapshot
   * counts as held only when the attempt that carried it completed: a failed or
   * interrupted attempt may never have reached the session, and the next turn
   * then sends it in full.
   */
  #sideChatSourceForTurn(
    threadId: ThreadId,
    text: string,
    options: {
      readonly reusable: boolean;
      readonly previous: { readonly id: string; readonly outcome: string } | undefined;
    },
  ): string {
    const key = String(threadId);
    const digest = createHash("sha256").update(text).digest("hex");
    const sent = this.#sideChatSourceSent.get(key);
    const priorAttemptId = options.previous === undefined ? undefined : String(options.previous.id);
    const held =
      options.reusable &&
      sent !== undefined &&
      sent.digest === digest &&
      sent.unchangedTurns < MAX_SIDE_CHAT_UNCHANGED_TURNS &&
      options.previous !== undefined &&
      options.previous.outcome === "completed" &&
      priorAttemptId !== sent.priorAttemptId;
    this.#sideChatSourceSent.set(key, {
      digest,
      priorAttemptId,
      unchangedTurns: held ? (sent?.unchangedTurns ?? 0) + 1 : 0,
    });
    return held ? SIDE_CHAT_SOURCE_UNCHANGED_CONTEXT : text;
  }

  /**
   * Resolve the `#thread` mentions this turn names into read-only context.
   *
   * The host owns every fact behind the port: whether this send's principal
   * may still Open each named thread, and how much of its transcript one
   * mention carries. A mention it refuses is answered here in words rather
   * than dropped, because the user's own message still shows the chip they
   * typed — silence would let the model treat a thread it was never shown as
   * one it read. Unlike a Side Chat sidecar, a chip is an addition to an
   * ordinary turn rather than the thread the turn exists to discuss, so an
   * unreadable one costs the mention, not the send.
   */
  async #resolveThreadMentions(
    readerThreadId: ThreadId,
    threadMentionIds: ReadonlyArray<MentionableThreadId> | undefined,
    executionContext: FolderlessThreadServiceExecutionContext | undefined,
    dialogueEnabled: boolean,
    observeConnectorSource: (source: ConnectorHistoryHandoffSource) => void,
  ): Promise<ReadonlyArray<{ readonly threadId: MentionableThreadId; readonly text: string }>> {
    if (threadMentionIds === undefined || threadMentionIds.length === 0) return [];
    if (this.#resolveThreadMentionContext === undefined) {
      return threadMentionIds.map((threadId) => ({
        threadId,
        text: THREAD_MENTION_UNREADABLE_CONTEXT,
      }));
    }
    let resolved: ReadonlyArray<FolderlessThreadMentionContext>;
    try {
      resolved = await this.#resolveThreadMentionContext({
        threadMentionIds,
        readerThreadId: String(readerThreadId),
        ...(executionContext?.windowId === undefined
          ? {}
          : { windowId: executionContext.windowId }),
        ...(dialogueEnabled ? { dialogueEnabled: true } : {}),
        observeConnectorSource,
      });
    } catch {
      // A resolver that throws proves nothing about any one mention, so every
      // named thread is reported unread rather than half of them guessed.
      return threadMentionIds.map((threadId) => ({
        threadId,
        text: THREAD_MENTION_UNREADABLE_CONTEXT,
      }));
    }
    const byThreadId = new Map(resolved.map((mention) => [String(mention.threadId), mention]));
    return threadMentionIds.map((threadId) => {
      const mention = byThreadId.get(String(threadId));
      return mention === undefined || mention.kind === "unreadable"
        ? { threadId, text: THREAD_MENTION_UNREADABLE_CONTEXT }
        : { threadId, text: mention.text };
    });
  }

  /**
   * Compacts the conversation material this turn's plan had to drop.
   *
   * Without this the thread simply stops seeing its older turns once it
   * outgrows the model's window, and neither the transcript nor the journal
   * records that anything happened. The summary stands for material the plan
   * already excluded, and it has to earn its own place in the request: making
   * one is a replan, and this turn is dispatched from — and journaled under —
   * whatever that replan decided. The whole step is best-effort: any
   * maintenance failure leaves the turn on the deterministic reduction it
   * already has.
   */
  async #compactDroppedConversation(
    thread: ThreadWithoutFolder,
    context: FolderlessTurnContextPlan,
    driver: ProviderDriver,
    providerInstanceId: ProviderInstanceId,
  ): Promise<FolderlessTurnContextPlan> {
    const droppedToFit = context.snapshot.next.plan.entries.some(
      (entry) => entry.state === "omitted" && entry.reason === "omitted-to-fit",
    );
    if (!droppedToFit || context.conversationMaterial.length === 0) return context;

    const reservationId = decodeCapacityReservationId(this.#uuid());
    const submission = this.#capacityScheduler.submit({
      reservationId,
      subject: context.subject,
      providerInstanceId,
      modelId: decodeProviderModelId(thread.modelId),
      estimatedTokens: context.snapshot.next.plan.safeInputBudget,
      requests: 1,
      // Context maintenance is a managed child of this turn, not a turn of its
      // own, and it shares the same provider slot as every other dispatch.
      origin: "subagent",
    });
    if (submission.status !== "dispatched") {
      this.#capacityScheduler.recordTerminal({ reservationId, outcome: "cancelled" });
      return context;
    }
    this.#capacityScheduler.markRunning(reservationId);
    const controller = new AbortController();
    let maintenanceTokens = 0;
    try {
      const scratchRoot = await this.#scratchStore.acquire(thread.id);
      const maintained = await this.#contextHarness.maintainContext({
        subject: context.subject,
        materials: context.conversationMaterial,
        generateSummary: makeContextSummaryGenerator({
          driver,
          providerInstanceId,
          scratchRoot,
          sessionId: decodeProviderSessionId(this.#uuid()),
          mode: THREAD_ROUTE.text,
          observeUsage: (usage) => {
            maintenanceTokens = usage.inputTokens + usage.outputTokens;
          },
          ...(this.#contextMaintenanceTimeoutMs === undefined
            ? {}
            : { timeoutMs: this.#contextMaintenanceTimeoutMs }),
          ...(this.#contextMaintenanceShutdownTimeoutMs === undefined
            ? {}
            : { shutdownTimeoutMs: this.#contextMaintenanceShutdownTimeoutMs }),
        }),
        signal: controller.signal,
      });
      // Reconcile only against usage the provider actually reported; an
      // unmeasured request stays a released reservation rather than a
      // fabricated one.
      this.#capacityScheduler.recordTerminal(
        maintenanceTokens > 0
          ? { reservationId, outcome: "completed", actualTokens: maintenanceTokens }
          : { reservationId, outcome: "interrupted" },
      );
      if (maintained.kind !== "summary-created") return context;
      // Maintenance replans the turn against the compacted manifest, and that
      // plan — not the one this turn's blocks were first filtered by — is what
      // is journaled for it. The summary is therefore offered to the new plan
      // like any other entry rather than spliced into the old request: the plan
      // can price it out again, and what the provider receives stays exactly
      // what the journal says was sent.
      //
      // Position is not something the plan can supply, because the compacted
      // manifest appends the summary last, after the current request. It is
      // placed where the dropped conversation stood instead — ahead of the
      // turns that survived — and the plan then decides whether it is sent. A
      // manifest that does not carry the summary as an entry has no plan for
      // it either, so there is nothing to offer and nothing to send.
      const summaryEntry = maintained.snapshot.next.manifest.entries.find(
        (entry) =>
          entry.source.kind === "summary" &&
          entry.source.referenceId === String(maintained.summary.id),
      );
      const firstMessage = context.providerBlocks.findIndex(
        ({ block }) => block.kind === "user-message" || block.kind === "assistant-message",
      );
      const insertAt = firstMessage === -1 ? context.providerBlocks.length : firstMessage;
      const providerBlocks =
        summaryEntry === undefined
          ? context.providerBlocks
          : [
              ...context.providerBlocks.slice(0, insertAt),
              {
                entryId: summaryEntry.id,
                block: { kind: "conversation-summary", text: maintained.content } as const,
              },
              ...context.providerBlocks.slice(insertAt),
            ];
      return {
        ...context,
        snapshot: maintained.snapshot,
        providerBlocks,
        providerContext: dispatchedProviderContext(providerBlocks, maintained.snapshot.next.plan),
      };
    } catch {
      this.#capacityScheduler.recordTerminal({ reservationId, outcome: "interrupted" });
      return context;
    }
  }

  async #resolveExtensionContext(
    thread: ThreadWithoutFolder,
    selections: ReadonlyArray<ExtensionSelection> | undefined,
    phase: "send" | "replay" | "resume" | "provider-handoff",
    windowId?: WindowId,
    offers: "included" | "skipped" = "included",
  ): Promise<{
    readonly selections: ReadonlyArray<ExtensionSelection>;
    readonly entries: ReadonlyArray<ResolvedFolderlessExtensionContextEntry>;
    readonly toolSet?: AppManagedToolSet;
    readonly attachedServers?: ReadonlyArray<LiveTurnMcpServerAttachment>;
  }> {
    // A Computer or Browser selection from a draft written before they became
    // offered tools is kept with the turn and ignored; neither enters the
    // generic extension resolver, which only knows installed packages.
    const other = (selections ?? []).filter(
      (selection) => !isComputerUseSelection(selection) && !isBrowserUseSelection(selection),
    );
    if (other.length > 0 && this.#resolveExtensionSelectionContext === undefined) {
      throw new FolderlessThreadServiceError({
        category: "unavailable",
        message: "Selected extension context is unavailable.",
      });
    }
    // The connectors the thread was created with are resolved from the thread
    // itself on every phase, so a retry or resume offers what the send did.
    const hasOffers = (thread.offeredExtensionIds?.length ?? 0) > 0;
    const offered = offers === "included" && hasOffers;
    const resolved =
      (other.length === 0 && !offered) || this.#resolveExtensionSelectionContext === undefined
        ? { selections: other, entries: [] }
        : await this.#resolveExtensionSelectionContext({
            phase,
            thread,
            selections: other,
            ...(windowId === undefined ? {} : { windowId }),
            ...(hasOffers && !offered ? { skipOffered: true as const } : {}),
          });
    const externalTools = "toolSet" in resolved ? resolved.toolSet : undefined;
    const attachedServers = "attachedServers" in resolved ? resolved.attachedServers : undefined;
    return {
      selections: selections ?? [],
      entries: resolved.entries,
      ...(externalTools === undefined ? {} : { toolSet: externalTools }),
      ...(attachedServers === undefined ? {} : { attachedServers }),
    };
  }

  #mergeToolSets(
    appManaged: AppManagedToolSet | undefined,
    extension: AppManagedToolSet | undefined,
    maximumDefinitions: number,
  ): AppManagedToolSet | undefined {
    if (appManaged === undefined && extension === undefined) return undefined;
    const candidates = [...(appManaged?.definitions ?? []), ...(extension?.definitions ?? [])];
    if (new Set(candidates.map(({ name }) => name)).size !== candidates.length) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "Selected extension tool names collide with available app-managed tools.",
      });
    }
    if (candidates.length > Math.max(0, maximumDefinitions)) {
      throw new FolderlessThreadServiceError({
        category: "unavailable",
        message: "Selected extension tools exceed the provider's remaining tool capacity.",
      });
    }
    const definitions = candidates;
    const selectedNames = new Set(definitions.map(({ name }) => name));
    const appManagedNames = new Set(
      appManaged?.definitions.map(({ name }) => name).filter((name) => selectedNames.has(name)) ??
        [],
    );
    const extensionNames = new Set(
      extension?.definitions.map(({ name }) => name).filter((name) => selectedNames.has(name)) ??
        [],
    );
    // The provider-search grant is the host's decision for this turn, carried
    // on the app-managed set as `combineAppManagedToolSets` carries it; an
    // extension's set never grants it.
    const providerWebSearch = appManaged?.providerWebSearch;
    return {
      definitions,
      ...(providerWebSearch === undefined ? {} : { providerWebSearch }),
      ...(appManaged?.questionFileSupport === undefined
        ? {}
        : { questionFileSupport: appManaged.questionFileSupport }),
      close: async () => {
        await Promise.all([appManaged?.close?.(), extension?.close?.()]);
      },
      execute: (input) => {
        if (extension !== undefined && extensionNames.has(input.name)) {
          return extension.execute(input);
        }
        if (appManaged !== undefined && appManagedNames.has(input.name)) {
          return appManaged.execute(input);
        }
        return Promise.reject(new Error("Tool definition is unavailable."));
      },
    };
  }

  #defaultFolderlessSettings(): FolderlessSettings {
    return {
      defaultResearchEnabled: false,
      defaultResearchRouting: "automatic",
      defaultPersonalityInstructions: DEFAULT_FOLDERLESS_PERSONALITY_INSTRUCTIONS,
      version: 0 as AggregateVersion,
      updatedAt: decodeTimestamp(this.#clock()),
    };
  }

  #requireFolderlessSettings(): ConfiguredFolderlessSettings {
    const projected = this.#persistence.readFolderlessSettings();
    if (
      projected?.settings.defaultProviderInstanceId === undefined ||
      projected.settings.defaultModelId === undefined
    ) {
      throw new FolderlessThreadServiceError({
        category: "unavailable",
        message:
          "Choose a default provider and model for text conversations before starting a conversation.",
      });
    }
    return projected.settings as ConfiguredFolderlessSettings;
  }

  /**
   * Refuses an account Octant Harness keeps back from threads, with the
   * message that names its switch. Every send, retry, resume and model choice
   * probes the account it is about to use, so the probe asks here first.
   */
  #refuseWhileHarnessOff(providerInstanceId: ProviderInstanceId): void {
    const refusal = this.#harnessOffRefusal(providerInstanceId);
    if (refusal !== undefined)
      throw new FolderlessThreadServiceError({ category: "unavailable", message: refusal });
  }

  #harnessOffRefusal(providerInstanceId: ProviderInstanceId): string | undefined {
    return harnessOffRefusal(
      this.#persistence,
      this.#persistence.readProviderInstance(providerInstanceId),
    );
  }

  async #probeProvider(
    driver: ProviderDriver,
    providerInstanceId: ProviderInstanceId,
  ): Promise<ProviderProbeResult> {
    this.#refuseWhileHarnessOff(providerInstanceId);
    try {
      // Which models may take Octant's tools is the host's Verify tools
      // record, never the driver's probe: a driver that claimed a model
      // verified would hand it tools a person never proved it can call.
      const { verifiedToolModelIds: _driverClaim, ...probed } = await Effect.runPromise(
        Effect.scoped(driver.probe({ instanceId: providerInstanceId })),
      );
      let probe: ProviderProbeResult = probed;
      const persistedCatalog = this.#persistence.readProviderCatalog?.(providerInstanceId);
      // A window a person set for a model, or one its endpoint taught, is
      // kept with the catalogue; after a restart the probe knows neither.
      const withFacts = carryModelContextWindowFacts(probe.models, persistedCatalog?.models);
      if (withFacts !== probe.models) {
        probe = this.#providerRuntimeRegistry?.setObservedState({
          ...probe,
          models: withFacts,
        }) ?? {
          ...probe,
          models: withFacts,
        };
      }
      // The in-memory record is empty after an app restart, so the one the
      // catalogue saved is merged in; an invalidated catalogue is skipped,
      // since a configuration change invalidates prior verification.
      const persistedVerified =
        persistedCatalog?.invalidated === false
          ? (persistedCatalog.verifiedToolModelIds ?? [])
          : [];
      const hostVerified = [
        ...new Set(
          [
            ...(this.#providerRuntimeRegistry?.observedState(providerInstanceId)
              ?.verifiedToolModelIds ?? []),
            ...persistedVerified,
          ].map(String),
        ),
      ].map((id) => id as ProviderModelId);
      if (hostVerified.length === 0) return probe;
      // Write the merged record back to the provider runtime registry so the
      // driver's send (which re-checks observed?.verifiedToolModelIds before
      // accepting the SearXNG research tool) sees it. Without this, preflight
      // would pass but the actual turn would fail as "App-managed tools are
      // unsupported" until the user runs Settings → Check connection.
      probe = this.#providerRuntimeRegistry?.setObservedState(probe) ?? probe;
      this.#providerRuntimeRegistry?.setVerifiedToolModels(providerInstanceId, hostVerified);
      return { ...probe, verifiedToolModelIds: hostVerified };
    } catch (error) {
      throw this.#mapProviderProbeFailure(error);
    }
  }

  /**
   * The provider-change probe, allowed one settle-and-reprobe. A provider
   * still running its first (cold) spawn — a newly created ACP instance, say —
   * can answer "unavailable"/"checking"/"degraded" moments before it reports
   * ready; refusing there turns a valid first send into a rejection the second
   * send would not hit. Terminal readiness is not retried, and neither is a
   * failure other than the transient "unavailable" category. A degraded probe
   * that already lists the selected model is retried neither: the change
   * accepts that state, so waiting only adds a probe whose transient failure
   * would refuse a valid change.
   */
  async #probeProviderForChange(
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ): Promise<ProviderProbeResult> {
    this.#refuseWhileHarnessOff(providerInstanceId);
    const driver = this.#driver(providerInstanceId);
    const first = await this.#probeProvider(driver, providerInstanceId).then(
      (probe) => ({ probe }),
      (error: unknown) => ({ error }),
    );
    const worthRetrying =
      "probe" in first
        ? first.probe.readiness === "unavailable" ||
          first.probe.readiness === "checking" ||
          (first.probe.readiness === "degraded" &&
            !first.probe.models.some((candidate) => String(candidate.id) === String(modelId)))
        : first.error instanceof FolderlessThreadServiceError &&
          first.error.failure.category === "unavailable";
    if (!worthRetrying) {
      if ("probe" in first) return first.probe;
      throw first.error;
    }
    await new Promise((resolve) => setTimeout(resolve, this.#providerChangeProbeSettleMs));
    return this.#probeProvider(driver, providerInstanceId);
  }

  #mapProviderProbeFailure(error: unknown): FolderlessThreadServiceError {
    if (error instanceof FolderlessThreadServiceError) return error;
    if (this.#isProviderFailure(error)) {
      return new FolderlessThreadServiceError(this.#mapProviderFailureToFolderless(error));
    }
    return this.#unavailable();
  }

  async #resolveProviderContextFacts(
    driver: ProviderDriver,
    probe: ProviderProbeResult,
    modelId: ProviderModelId,
  ): Promise<{
    readonly modelLimitObservations: ReadonlyArray<ModelContextLimits>;
    readonly serviceLimits: ProviderServiceLimits;
  }> {
    const fromProbe = this.#modelLimitEvidenceFromProbeModel(probe, modelId);
    // A window the person set wins over every automatic source, including a
    // driver's own report, so it replaces that evidence rather than joining it.
    let modelEvidence =
      fromProbe?.source === "user-supplied"
        ? [fromProbe]
        : await this.#observeModelLimitEvidence(driver, probe, modelId);
    if (modelEvidence.length === 0 && fromProbe !== undefined) {
      modelEvidence = [fromProbe];
    }
    const probeModel = probe.models.find((candidate) => String(candidate.id) === String(modelId));
    modelEvidence = modelEvidence.map((evidence) => withProfileMaxOutput(evidence, probeModel));
    const modelLimitObservations = modelEvidence
      .map((evidence) => normalizeModelLimitEvidence(evidence))
      .flatMap((observation) => (observation.status === "available" ? [observation.limits] : []));
    if (modelLimitObservations.length === 0) {
      const fallback = normalizeModelLimitEvidence(
        this.#fallbackModelLimitEvidence(probe, modelId),
      );
      if (fallback.status !== "available") {
        throw new FolderlessThreadServiceError({
          category: "unsupported",
          message: "Selected model context limits are unavailable.",
        });
      }
      modelLimitObservations.push(fallback.limits);
    }

    const serviceLimits = await this.#observeServiceLimits(driver, probe);
    return { modelLimitObservations, serviceLimits };
  }

  async #observeModelLimitEvidence(
    driver: ProviderDriver,
    probe: ProviderProbeResult,
    modelId: ProviderModelId,
  ): Promise<ReadonlyArray<ProviderModelLimitEvidence>> {
    if (driver.contextFacts?.observeModelLimits !== undefined) {
      try {
        const observed = await Effect.runPromise(
          Effect.scoped(driver.contextFacts.observeModelLimits({ instanceId: probe.instanceId })),
        );
        const matching = observed.filter(
          (evidence) => String(evidence.modelId) === String(modelId),
        );
        if (matching.length > 0) return matching;
        // A provider may expose service/quota facts without model bounds. An
        // empty or unmatched model observation must not hide the model limits
        // already established by this probe.
        return modelEvidenceFromObservedState(probe).filter(
          (evidence) => String(evidence.modelId) === String(modelId),
        );
      } catch {
        // Fall back to probe-derived evidence.
      }
    }
    return modelEvidenceFromObservedState(probe).filter(
      (evidence) => String(evidence.modelId) === String(modelId),
    );
  }

  #modelLimitEvidenceFromProbeModel(
    probe: ProviderProbeResult,
    modelId: ProviderModelId,
  ): ProviderModelLimitEvidence | undefined {
    const model = probe.models.find((candidate) => String(candidate.id) === String(modelId));
    const resolved = model === undefined ? undefined : resolveModelContextWindow(model);
    if (model === undefined || resolved === undefined) return undefined;
    return {
      providerInstanceId: probe.instanceId,
      modelId: model.id,
      contextWindow: resolved.contextWindow,
      ...(resolved.maxOutput === undefined ? {} : { maxOutput: resolved.maxOutput }),
      reasoning: model.reasoning === "supported" ? "included" : "unknown",
      source: resolved.source,
      confidence: modelWindowConfidence(resolved.source, false),
      observedAt: probe.observedAt,
    };
  }

  /**
   * Limits for a model no provider reported any for. A reviewed manifest entry
   * is preferred over the built-in floor because the floor is small enough to
   * truncate an ordinary thread; both stay low-confidence so provider-reported
   * evidence still wins.
   */
  #fallbackModelLimitEvidence(
    probe: ProviderProbeResult,
    modelId: ProviderModelId,
  ): ProviderModelLimitEvidence {
    const reviewed = this.#reviewedModelManifest?.entry(String(modelId));
    return {
      providerInstanceId: probe.instanceId,
      modelId,
      contextWindow: reviewed?.contextWindow ?? FALLBACK_FOLDERLESS_CONTEXT_WINDOW,
      maxOutput: reviewed?.maxOutput ?? FALLBACK_FOLDERLESS_MAX_OUTPUT,
      ...(reviewed === undefined ? {} : { reasoning: reviewed.reasoning }),
      source: reviewed === undefined ? "conservative-fallback" : "reviewed-catalog",
      confidence: "low",
      observedAt: probe.observedAt,
    };
  }

  async #observeServiceLimits(
    driver: ProviderDriver,
    probe: ProviderProbeResult,
  ): Promise<ProviderServiceLimits> {
    if (driver.contextFacts?.observeServiceLimits !== undefined) {
      try {
        return await Effect.runPromise(
          Effect.scoped(driver.contextFacts.observeServiceLimits({ instanceId: probe.instanceId })),
        );
      } catch {
        // Fall back to unavailable service limits.
      }
    }
    return unavailableProviderServiceLimits(
      probe.instanceId,
      probe.observedAt,
      "provider-discovery",
    );
  }

  async #loadFinalizedAttachments(
    threadId: ThreadId,
    attachmentIds?: ReadonlyArray<FolderlessAttachmentId>,
  ): Promise<ReadonlyArray<ProviderAttachmentInput>> {
    if (attachmentIds === undefined || attachmentIds.length === 0) return [];
    const attachments: ProviderAttachmentInput[] = [];
    for (const attachmentId of attachmentIds) {
      const row = this.#persistence.connection
        .prepare("SELECT attachment_json FROM text_attachment_projection WHERE attachment_id = ?")
        .get(attachmentId) as { readonly attachment_json: string } | undefined;
      if (row === undefined) {
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message: "Attachment was not found.",
        });
      }
      const metadata = decodeFolderlessAttachment(JSON.parse(row.attachment_json));
      if (String(metadata.threadId) !== String(threadId)) {
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message: "Attachment is not available.",
        });
      }
      if (metadata.status !== "finalized") {
        throw new FolderlessThreadServiceError({
          category: "invalid",
          message: "Attachment is not available.",
        });
      }
      const bytes = await this.#attachmentStore.read({
        folderlessThreadId: threadId,
        folderlessAttachmentId: attachmentId,
        displayName: metadata.displayName,
        size: metadata.byteLength,
        hash: metadata.digest,
        finalizedAt: metadata.createdAt,
      });
      attachments.push(
        decodeProviderAttachmentInput({
          attachmentId: String(attachmentId),
          displayName: metadata.displayName,
          mediaType: metadata.mediaType,
          bytes,
        }),
      );
    }
    return attachments;
  }

  /**
   * Text blocks for prior turns' finalized text and document attachments when
   * the host rebuilds a folderless conversation's history.
   *
   * Reads only finalized attachments owned by this thread through the confined,
   * digest-verified attachment store, bounded to the remaining character cap
   * with the newest turns prioritized first. Missing, purged, binary, or
   * unreadable attachments degrade cleanly instead of blocking later turns, and
   * an earlier explicit `text-only` continuation boundary stops older turns'
   * attachments from re-entering rebuilt history.
   */
  async #priorTurnAttachedTexts(
    thread: ThreadWithoutFolder,
    view: FolderlessThreadView | undefined,
    options: {
      readonly currentContentId?: FolderlessContentReference["contentId"];
      readonly maxCharacters: number;
      readonly skipAttachmentIds?: ReadonlySet<string>;
    },
  ): Promise<ReadonlyMap<string, ReadonlyArray<string>>> {
    if (view === undefined || options.maxCharacters <= 0) return new Map();
    const activeTurns = activeFolderlessTurns(view.turns);
    if (activeTurns.length === 0) return new Map();
    const currentTurn =
      options.currentContentId === undefined
        ? undefined
        : activeTurns.find(
            (turn) => String(turn.userMessageRef.contentId) === String(options.currentContentId),
          );
    const priorTurns =
      currentTurn === undefined
        ? activeTurns
        : activeTurns.filter((turn) => turn.sequence < currentTurn.sequence);
    if (priorTurns.length === 0) return new Map();

    // Already-compacted turns are elided in `#planContext` because a reusable
    // summary stands for them; skipping them here avoids reading their files
    // and keeps the character budget for uncompacted turns.
    const subject = decodeContextSubjectRef({
      aggregateType: "thread.text",
      aggregateId: String(thread.id),
    });
    const compacted = this.#contextHarness.compactedConversation(subject);
    const reusableSummaryIds = reusableContextSummaryIds(
      compacted.summarizedSourceKeys,
      new Set(
        activeTurns.flatMap((turn) => [
          contextSourceKey({
            kind: "message",
            referenceId: String(turn.userMessageRef.contentId),
          }),
          ...turn.attempts.map((attempt) =>
            contextSourceKey({ kind: "message", referenceId: `attempt:${attempt.id}` }),
          ),
        ]),
      ),
    );

    // An explicit `text-only` continuation excluded attachments from earlier
    // turns; keep attachments from that turn onward and stop before older ones.
    const eligibleReverse: FolderlessTurn[] = [];
    for (let index = priorTurns.length - 1; index >= 0; index -= 1) {
      const turn = priorTurns[index];
      if (turn === undefined) continue;
      const userSummaryId = compacted.summarizedSourceKeys.get(
        contextSourceKey({
          kind: "message",
          referenceId: String(turn.userMessageRef.contentId),
        }),
      );
      if (userSummaryId === undefined || !reusableSummaryIds.has(String(userSummaryId))) {
        eligibleReverse.push(turn);
      }
      const effectiveAttempt = folderlessTurnAnsweredAttempt(turn) ?? turn.attempts.at(-1);
      if (effectiveAttempt?.inputReceipt?.policy === "text-only") break;
    }
    const eligibleTurns = eligibleReverse.reverse();
    if (!eligibleTurns.some((turn) => turn.attachmentIds.length > 0)) return new Map();

    const attachmentsById = new Map(
      view.attachments
        .filter(
          (attachment) =>
            String(attachment.threadId) === String(thread.id) &&
            attachment.status === "finalized" &&
            !attachment.mediaType.startsWith("image/") &&
            !options.skipAttachmentIds?.has(String(attachment.id)),
        )
        .map((attachment) => [String(attachment.id), attachment]),
    );
    if (attachmentsById.size === 0) return new Map();

    const turnInputs = eligibleTurns.flatMap((turn) => {
      if (turn.attachmentIds.length === 0) return [];
      const attachments = turn.attachmentIds.flatMap((attachmentId) => {
        const metadata = attachmentsById.get(String(attachmentId));
        if (metadata === undefined) return [];
        return [
          {
            attachmentId: String(metadata.id),
            displayName: metadata.displayName,
            mediaType: metadata.mediaType,
            readBytes: () =>
              this.#attachmentStore.read({
                folderlessThreadId: thread.id,
                folderlessAttachmentId: metadata.id,
                displayName: metadata.displayName,
                size: metadata.byteLength,
                hash: metadata.digest,
                finalizedAt: metadata.createdAt,
              }),
          },
        ];
      });
      return attachments.length === 0 ? [] : [{ turnId: String(turn.id), attachments }];
    });
    return folderlessHistoryAttachedTexts(turnInputs, { maxCharacters: options.maxCharacters });
  }

  /**
   * An endpoint that verifies tools per model keeps its provider-level
   * appManagedTools flag "unsupported", so one verified model never unlocks
   * the others, and lists each model a person verified in
   * verifiedToolModelIds. The Chat preflight and research routing treat the
   * selected model as tool-supported when its id is in that list.
   */
  #effectiveAppManagedTools(
    probe: ProviderProbeResult,
    modelId: ProviderModelId,
  ): ProviderCapabilitySupport {
    if (probe.capabilities.appManagedTools === "supported") return "supported";
    const isVerified =
      probe.verifiedToolModelIds?.some((id) => String(id) === String(modelId)) ?? false;
    return isVerified ? "supported" : probe.capabilities.appManagedTools;
  }

  #resolveResearchRoute(
    thread: ThreadWithoutFolder,
    settings: FolderlessSettings,
    probe: ProviderProbeResult,
  ): ResearchRouteDecision {
    return this.#researchRouter.resolve({
      researchEnabled: thread.researchEnabled,
      routing: thread.researchRouting,
      webSearchReady: this.#webSearchReady(settings.searxngBaseUrl),
      appManagedTools: this.#effectiveAppManagedTools(probe, decodeProviderModelId(thread.modelId)),
      nativeResearch: probe.capabilities.nativeWebResearch,
    });
  }

  #assertResearchAvailable(
    thread: ThreadWithoutFolder,
    researchRoute: ResearchRouteDecision,
  ): void {
    if (!thread.researchEnabled || researchRoute.kind !== "unavailable") return;
    throw new FolderlessThreadServiceError(
      decodeFolderlessThreadFailure({
        category:
          researchRoute.reason === "app-managed-tools-unsupported" ||
          researchRoute.reason === "native-research-unsupported"
            ? "unsupported"
            : "unavailable",
        message: "Research is unavailable for the selected routing.",
      }),
    );
  }

  /**
   * Octant's web search for a turn whose research searches through its own
   * backends,
   * or nothing. A harness thread is already offered the same `web-search` by
   * its own tool set, under the harness's tool-call policy and its rules for
   * a tainted thread's queries, so it is not given a second copy.
   */
  #webSearchTools(
    thread: ThreadWithoutFolder,
    researchRoute: ResearchRouteDecision,
    hostAppTools: AppManagedToolSet | undefined,
  ): AppManagedToolSet | undefined {
    if (!thread.researchEnabled) return undefined;
    if (researchRoute.kind !== "ready" || researchRoute.backend !== "searxng") return undefined;
    if (hostAppTools?.definitions.includes(WEB_SEARCH_TOOL_DEFINITION) === true) return undefined;
    const tools = createWebSearchTools(researchRoute.execute, thread.id);
    const record = this.#recordExternalContentIngestion;
    // What a search returns was written by others, so a result marks the
    // thread as the harness's own search does.
    return record === undefined
      ? tools
      : taintAppManagedToolResults({
          tools,
          threadId: thread.id,
          recordExternalContentIngestion: record,
          uuid: this.#uuid,
        });
  }

  #preflightFolderlessTurn(
    probe: ProviderProbeResult,
    thread: ThreadWithoutFolder,
    attachments: ReadonlyArray<ProviderAttachmentInput>,
    appManagedTools?: AppManagedToolSet,
  ): void {
    const model = probe.models.find((candidate) => String(candidate.id) === String(thread.modelId));
    if (model === undefined) {
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category: "unavailable",
          message: "Selected model is unavailable.",
        }),
      );
    }
    // The thread's option values were validated against the catalog observed
    // when they were chosen, not the one this turn will run on. Re-check them
    // against the freshly probed model so a retired tier is reported instead
    // of being dropped by the driver into a silent provider default.
    const unsupported = unsupportedModelOptionValues(
      thread.modelOptionValues,
      model.options,
      this.#persistence.readProviderInstance(thread.providerInstanceId)?.driverKind,
    );
    if (unsupported.length > 0) {
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category: "unsupported",
          message: `The selected model no longer offers ${unsupported
            .map(({ optionId, value }) => `${optionId}=${value}`)
            .join(", ")}. Choose an available option before sending.`,
        }),
      );
    }
    const rejected = validateFolderlessTurnInput(
      {
        sessionId: decodeProviderSessionId(this.#uuid()),
        prompt: "preflight",
        context: [],
        attachments: [...attachments],
        tools: [...(appManagedTools?.definitions ?? [])],
      },
      {
        ...probe.capabilities,
        appManagedTools: this.#effectiveAppManagedTools(
          probe,
          decodeProviderModelId(thread.modelId),
        ),
      },
      model,
    );
    if (rejected !== undefined) {
      throw new FolderlessThreadServiceError(this.#mapProviderFailureToFolderless(rejected));
    }
  }

  #mapProviderFailureToFolderless(failure: ProviderFailure): FolderlessThreadFailure {
    const category =
      failure.category === "interrupted"
        ? "interrupted"
        : failure.category === "rate-limited"
          ? "waiting"
          : failure.category === "unauthorized" || failure.category === "unauthenticated"
            ? "unauthorized"
            : failure.category === "unsupported" || failure.category === "incompatible"
              ? "unsupported"
              : failure.category === "provider-failed"
                ? "failed"
                : "unavailable";
    return decodeFolderlessThreadFailure({
      category,
      message: failure.message,
      ...(failure.retryAfterMs === undefined ? {} : { retryAfterMs: failure.retryAfterMs }),
    });
  }

  #isProviderFailure(error: unknown): error is ProviderFailure {
    if (typeof error !== "object" || error === null || !("category" in error)) {
      return false;
    }
    const failure = error as ProviderFailure;
    return typeof failure.message === "string";
  }

  #planContext(
    thread: ThreadWithoutFolder,
    prompt: string,
    currentRef: FolderlessContentReference,
    options: ReadonlyArray<FolderlessAttachmentId> | undefined,
    previewSelections: ReadonlyArray<PreviewContextSelection> | undefined,
    canvasSelections: ReadonlyArray<CanvasContextSelection> | undefined,
    extensionContextEntries: ReadonlyArray<ResolvedFolderlessExtensionContextEntry>,
    modelLimitObservations: ReadonlyArray<ModelContextLimits>,
    serviceLimits: ProviderServiceLimits,
    researchRoute: ResearchRouteDecision,
    /**
     * The conversation to send in place of the thread's active one. A provider
     * that keeps the conversation in its own session is given none, because its
     * session already holds it.
     */
    historyTurns: ReadonlyArray<FolderlessTurn> | undefined,
    /**
     * Framed, read-only transcript of the thread a Side Chat sidecar is about
     * Present only for a sidecar, and resolved by the host on this
     * turn's own principal.
     */
    sideChatSourceContext?: string,
    /**
     * Framed, read-only context for each `#thread` mention this turn names,
     * resolved by the host on this turn's own principal. Present only
     * for the turn that named them.
     */
    threadMentionContexts?: ReadonlyArray<{
      readonly threadId: MentionableThreadId;
      readonly text: string;
    }>,
    /**
     * The earlier conversation, as text, for a turn that starts a new provider
     * session. Required: a handoff the plan could drop would leave the new
     * provider answering as if it had never seen the conversation.
     */
    handoffBlocks?: ReadonlyArray<ProviderContextBlock>,
    /**
     * Whether this turn offers `octant_canvas`. Only then does the turn carry
     * the Canvas delivery instruction; a thread outside a memory Project is
     * offered neither.
     */
    canvasOffered = false,
    toolHostLines: ReadonlyArray<AppToolHostLine> = [],
    /** What Octant remembers about the person, placed before Project memory. */
    personMemoryText?: string,
    /** The person's instructions for Octant, after Octant's own and before person memory. */
    instructionBlocks: ReadonlyArray<OctantInstructionsBlock> = [],
    /** Framed text blocks for earlier turns' text/document attachments, keyed by turn id. */
    priorTurnAttachedTexts?: ReadonlyMap<string, ReadonlyArray<string>>,
  ): FolderlessTurnContextPlan {
    const providerInstanceId = decodeProviderInstanceId(thread.providerInstanceId);
    const subject = decodeContextSubjectRef({
      aggregateType: "thread.text",
      aggregateId: String(thread.id),
    });
    const work = readThreadWorkState(this.#persistence.connection, thread.id);
    const view = this.#persistence.readFolderlessThreadView(thread.id);
    const contentById = new Map(
      (view?.contents ?? []).map((content) => [content.contentId, content]),
    );
    const providerContextByEntryId = new Map<string, ProviderContextBlock>();
    const contextEntry = (
      entry: ReturnType<typeof decodeContextEntry>,
      block?: ProviderContextBlock,
    ) => {
      if (block !== undefined) providerContextByEntryId.set(String(entry.id), block);
      return entry;
    };
    const requireContent = (reference: FolderlessContentReference) => {
      const content = contentById.get(reference.contentId);
      if (content === undefined) {
        throw new FolderlessThreadServiceError({
          category: "unavailable",
          message: "The context for this thread is unavailable.",
        });
      }
      return content;
    };
    // Superseded and rewound turns stay journaled but are not part of the
    // conversation the model is asked to continue, so the transcript is always
    // the active one.
    const selectedTurns = historyTurns ?? activeFolderlessTurns(view?.turns ?? []);
    // Conversation a previous turn already compacted. Its summary is reused
    // instead of re-sending the material and paying for maintenance again, and
    // the transcript keeps every original message either way.
    const compacted = this.#contextHarness.compactedConversation(subject);
    // A summary stands for the sources it replaced, so it may only be reused
    // when all of them belong to the history this turn selected. After a
    // rewind, a summary reaching past the kept turns would restate exactly the
    // conversation the person removed.
    const reusableSummaryIds = reusableContextSummaryIds(
      compacted.summarizedSourceKeys,
      new Set(
        selectedTurns.flatMap((turn) => [
          contextSourceKey({
            kind: "message",
            referenceId: String(turn.userMessageRef.contentId),
          }),
          ...turn.attempts.map((attempt) =>
            contextSourceKey({ kind: "message", referenceId: `attempt:${attempt.id}` }),
          ),
        ]),
      ),
    );
    // A compacted message keeps its place in the manifest as a summarized
    // entry so the inspector can say what replaced it and the next turn still
    // knows it is compacted. It costs this turn nothing and is not sent.
    // Material whose summary this turn may not reuse is not elided: it is sent
    // as the real message, and this turn compacts it again if it does not fit.
    const compactedEntry = (source: ContextSourceRef, body: string, tokens: number) => {
      const summaryId = compacted.summarizedSourceKeys.get(contextSourceKey(source));
      return summaryId === undefined || !reusableSummaryIds.has(String(summaryId))
        ? undefined
        : this.#contextEntry(
            thread,
            "conversation",
            body,
            tokens,
            "compressible",
            source,
            "included",
            { summaryId },
          );
    };
    const summaryEntries = compacted.summaries
      .filter((summary) => reusableSummaryIds.has(String(summary.id)))
      .map((summary) =>
        contextEntry(
          this.#contextEntry(
            thread,
            "conversation",
            // The manifest is journaled, and a summary's text is generated
            // from this thread's own messages, so it must not become the
            // entry's label. The harness labels the summary it commits the
            // same way; only the provider block below carries the real text.
            "Compacted earlier conversation",
            Math.max(16, summary.tokens),
            "compressible",
            { kind: "summary", referenceId: String(summary.id) },
          ),
          { kind: "conversation-summary", text: summary.content },
        ),
      );
    const transcriptEntries = selectedTurns.flatMap((turn) => {
      const stored = requireContent(turn.userMessageRef);
      // An image Sees images described was read as its words, and a text or
      // document file went with the message as its text, so a rebuilt history
      // carries both ahead of the person's message.
      const describedWords = describedWordsOf(turn, contentById);
      const attachedTexts = priorTurnAttachedTexts?.get(String(turn.id)) ?? [];
      // What the person sent while the turn ran follows their message, so a
      // rebuilt history holds the words the original runtime heard.
      const message = folderlessTurnMessageWithSteered(stored.body, turn.steeredMessages);
      const userText =
        describedWords.length === 0 && attachedTexts.length === 0
          ? message
          : [...describedWords, ...attachedTexts, message].join("\n\n");
      const userSource = { kind: "message", referenceId: String(stored.contentId) } as const;
      const userTokens = Math.max(16, Math.ceil(userText.length / 4));
      const compactedUser = compactedEntry(userSource, message, userTokens);
      const entries =
        compactedUser !== undefined
          ? [compactedUser]
          : [
              contextEntry(
                this.#contextEntry(
                  thread,
                  "conversation",
                  message,
                  userTokens,
                  "compressible",
                  userSource,
                ),
                { kind: "user-message", text: userText },
              ),
            ];
      // Admitted before the text is read, sized, or costed, so an abandoned
      // reply never occupies budget the plan then charges for — it would
      // push one of the thread's real exchanges into compaction to pay for
      // text the thread never accepted. This context is the thread's own
      // next turn, so a fragment admitted here is not briefed once but fed
      // back on every turn that follows, and after a retry it stands beside
      // the real answer with nothing to tell them apart. No block kind can
      // mark text as partial, so an attempt that failed, was interrupted or
      // cancelled, or has not finished arriving contributes nothing, and a
      // regeneration's replaced answer contributes nothing the same way: the
      // journal keeps both, the conversation carries the newest answer. The
      // turn's prompt is still admitted above. The compacted-source keys
      // above deliberately still cover every attempt, so this skip cannot
      // change which material counts as already compacted and make the
      // thread pay for that maintenance a second time.
      const attempt = folderlessTurnAnsweredAttempt(turn);
      if (attempt === undefined) return entries;
      const assistantText = attempt.responseRefs
        .map(requireContent)
        .map((content) => content.body)
        .join("");
      if (assistantText.trim().length === 0) return entries;
      const assistantSource = {
        kind: "message",
        referenceId: `attempt:${attempt.id}`,
      } as const;
      const assistantTokens = Math.max(16, Math.ceil(assistantText.length / 4));
      const compactedAssistant = compactedEntry(assistantSource, assistantText, assistantTokens);
      entries.push(
        compactedAssistant ??
          contextEntry(
            this.#contextEntry(
              thread,
              "conversation",
              assistantText,
              assistantTokens,
              "compressible",
              assistantSource,
            ),
            { kind: "assistant-message", text: assistantText },
          ),
      );
      return entries;
    });
    const memoryEntries =
      thread.projectId === undefined
        ? []
        : this.#persistence
            .readProjectMemory(thread.projectId)
            .active.map((entry) =>
              contextEntry(
                this.#contextEntry(
                  thread,
                  "project-memory",
                  entry.content,
                  Math.max(16, Math.ceil(entry.content.length / 4)),
                  "compressible",
                  { kind: "memory", referenceId: String(entry.id) },
                ),
                { kind: "project-memory", text: entry.content },
              ),
            );
    const attachmentEntries = (options ?? []).map((attachmentId) =>
      this.#contextEntry(
        thread,
        "workspace-context",
        String(attachmentId),
        24,
        "compressible",
        { kind: "file", referenceId: String(attachmentId) },
        "referenced",
      ),
    );
    // Preview selections are explicit, source-versioned, bounded agent
    // context. Each selection is attributed through the context planner as a
    // separately removable "preview-selection" entry. The host reauthorizes
    // the opaque target and rechecks the source version at send time; a
    // stale/revoked selection surfaces as an honest referenced entry the
    // planner can omit under budget pressure without guessing a replacement.
    const previewSelectionEntries = (previewSelections ?? []).map((selection) =>
      this.#contextEntry(
        thread,
        "workspace-context",
        selection.displayName,
        32,
        "compressible",
        { kind: "preview-selection", referenceId: String(selection.id) },
        "referenced",
      ),
    );
    const canvasSelectionEntries = (canvasSelections ?? []).map((selection) =>
      this.#contextEntry(
        thread,
        "workspace-context",
        selection.scope === "element"
          ? `${selection.displayName} · ${selection.target.label ?? selection.target.kind}`
          : selection.displayName,
        32,
        "compressible",
        { kind: "canvas-selection", referenceId: String(selection.id) },
        "referenced",
      ),
    );
    const extensionEntries = extensionContextEntries.map((entry) =>
      contextEntry(entry.contextEntry, entry.providerContext),
    );
    // A sidecar's source thread is the subject of every one of its turns, so
    // it is `required`: planned as compressible, the planner dropped it under
    // budget pressure and the Side Chat answered about a thread it was no
    // longer shown, which is the silent version of the unreadable refusal.
    // Its size is bounded by the Side Chat transcript and state caps, so a
    // model too small to hold it blocks with the planner's remedies instead.
    const sideChatSourceEntries =
      sideChatSourceContext === undefined || sideChatSourceContext.length === 0
        ? []
        : [
            contextEntry(
              this.#contextEntry(
                thread,
                "workspace-context",
                sideChatSourceContext,
                Math.max(16, Math.ceil(sideChatSourceContext.length / 4)),
                "required",
                { kind: "message", referenceId: `side-chat-source:${thread.id}` },
              ),
              { kind: "user-message", text: sideChatSourceContext },
            ),
          ];
    // A `#thread` mention is workspace context like any other selection:
    // compressible, so the planner can compact or omit it under budget
    // pressure, and separately attributed so the inspector can say which
    // mention cost what. It belongs to this turn alone — the user's message
    // keeps only what they typed, so no later turn replays it.
    const threadMentionEntries = (threadMentionContexts ?? []).map((mention) =>
      contextEntry(
        this.#contextEntry(
          thread,
          "workspace-context",
          mention.text,
          Math.max(16, Math.ceil(mention.text.length / 4)),
          "compressible",
          { kind: "message", referenceId: `thread-mention:${mention.threadId}` },
        ),
        { kind: "user-message", text: mention.text },
      ),
    );
    const handoffEntries = (handoffBlocks ?? []).map((block, index) =>
      contextEntry(
        this.#contextEntry(
          thread,
          "conversation",
          block.text,
          Math.max(16, Math.ceil(block.text.length / 4)),
          "required",
          { kind: "message", referenceId: `conversation-handoff:${thread.id}:${index}` },
        ),
        block,
      ),
    );
    const priorTurns = this.#persistence.readFolderlessThreadView(thread.id)?.turns ?? [];
    const stillFirstTurn = priorTurns.every((turn) => turn.sequence === 1);
    if (!stillFirstTurn) {
      this.#issueContext?.consumeFramedForFirstTurn(String(thread.id));
      this.#linearIssueContext?.consumeFramedForFirstTurn(String(thread.id));
    }
    const githubIssueContextFramed = stillFirstTurn
      ? this.#issueContext?.peekFramedForFirstTurn(String(thread.id))
      : undefined;
    const linearIssueContextFramed =
      stillFirstTurn && githubIssueContextFramed === undefined
        ? this.#linearIssueContext?.peekFramedForFirstTurn(String(thread.id))
        : undefined;
    const issueContextFramed = githubIssueContextFramed ?? linearIssueContextFramed;
    const issueContextSource =
      githubIssueContextFramed !== undefined ? "github-issue" : "linear-issue";
    const issueContextEntries =
      issueContextFramed === undefined
        ? []
        : [
            contextEntry(
              this.#contextEntry(
                thread,
                "workspace-context",
                issueContextFramed.text,
                Math.max(16, Math.ceil(issueContextFramed.text.length / 4)),
                "required",
                { kind: "message", referenceId: `${issueContextSource}:${thread.id}` },
              ),
              { kind: "user-message", text: issueContextFramed.text },
            ),
          ];
    const historicalAttachmentEntries = (thread.handoffWarning?.omittedAttachments ?? []).map(
      (attachment) =>
        this.#contextEntry(
          thread,
          "workspace-context",
          attachment.displayName,
          24,
          "compressible",
          { kind: "file", referenceId: String(attachment.attachmentId) },
          "omitted",
        ),
    );
    const researchEntries =
      thread.researchEnabled &&
      researchRoute.kind === "ready" &&
      researchRoute.backend === "searxng"
        ? [
            this.#contextEntry(thread, "octant-tools", RESEARCH_TOOL_NAME, 24, "compressible", {
              kind: "tool",
              referenceId: RESEARCH_TOOL_NAME,
            }),
          ]
        : [];
    const entries = [
      contextEntry(
        this.#contextEntry(
          thread,
          "user-instructions",
          thread.personalityInstructions,
          48,
          "required",
          { kind: "instruction", referenceId: `thread:${thread.id}:instructions` },
        ),
        { kind: "instructions", text: thread.personalityInstructions },
      ),
      ...(canvasOffered
        ? [
            contextEntry(
              this.#contextEntry(
                thread,
                "octant-policy",
                CANVAS_DELIVERY_INSTRUCTIONS,
                Math.max(16, Math.ceil(CANVAS_DELIVERY_INSTRUCTIONS.length / 4)),
                "required",
                { kind: "instruction", referenceId: "octant-canvas-delivery" },
              ),
              { kind: "instructions", text: CANVAS_DELIVERY_INSTRUCTIONS, tool: CANVAS_TOOL_NAME },
            ),
          ]
        : []),
      ...toolHostLines.map((line, index) =>
        contextEntry(
          this.#contextEntry(
            thread,
            "octant-policy",
            line.text,
            Math.max(16, Math.ceil(line.text.length / 4)),
            "required",
            { kind: "instruction", referenceId: `octant-tool-host-line:${index}` },
          ),
          { kind: "instructions", text: line.text, tool: line.tool },
        ),
      ),
      ...instructionBlocks.map((block) =>
        contextEntry(
          this.#contextEntry(
            thread,
            octantInstructionsCategory(block),
            block.text,
            Math.max(16, Math.ceil(block.text.length / 4)),
            "required",
            { kind: "instruction", referenceId: block.key },
          ),
          block,
        ),
      ),
      ...(personMemoryText === undefined
        ? []
        : [
            contextEntry(
              this.#contextEntry(
                thread,
                "person-memory",
                personMemoryText,
                Math.max(16, Math.ceil(personMemoryText.length / 4)),
                "compressible",
                { kind: "memory", referenceId: "person-memory" },
              ),
              { kind: "person-memory", text: personMemoryText },
            ),
          ]),
      ...memoryEntries,
      ...summaryEntries,
      ...transcriptEntries,
      ...handoffEntries,
      ...work.workList.items
        .filter((item) => item.status !== "completed" && item.status !== "cancelled")
        .map((item) =>
          contextEntry(
            this.#contextEntry(thread, "workspace-context", item.title, 24, "compressible", {
              kind: "artifact",
              referenceId: `work:${item.id}`,
            }),
            { kind: "work-item", text: item.title },
          ),
        ),
      ...sideChatSourceEntries,
      ...threadMentionEntries,
      ...issueContextEntries,
      ...attachmentEntries,
      ...previewSelectionEntries,
      ...canvasSelectionEntries,
      ...extensionEntries,
      ...historicalAttachmentEntries,
      ...researchEntries,
      this.#contextEntry(
        thread,
        "current-request",
        prompt,
        Math.max(16, Math.ceil(prompt.length / 4)),
        "required",
        { kind: "message", referenceId: currentRef.contentId },
      ),
    ];
    const snapshot = this.#contextHarness.planTurn({
      subject,
      displayLabel: thread.title,
      requestShape: THREAD_PROTOCOL.textTurn,
      modelLimitObservations,
      serviceLimits,
      entries,
      reserves: { response: 200, reasoning: 50, framing: 50, variance: 50, safety: 50 },
      watchHeadroomTokens: 100,
      capabilityCatalog: {
        entries: [] as CapabilityCatalogEntry[],
        epoch: deriveCatalogEpoch({
          entries: [],
          activeFacts: {
            providerInstanceId,
            activeScope: {
              mode: { referenceId: `mode:${THREAD_ROUTE.text}`, revision: 1 },
              project: { referenceId: `thread.text:${thread.id}`, revision: 1 },
              host: { referenceId: "host:local", revision: 1 },
              model: { referenceId: `model:${thread.modelId}`, revision: 1 },
            },
          },
          invalidationFacts: [],
        }),
      },
      capabilityRequest: {
        providerInstanceId,
        activeScope: {
          mode: { referenceId: `mode:${THREAD_ROUTE.text}`, revision: 1 },
          project: { referenceId: `thread.text:${thread.id}`, revision: 1 },
          host: { referenceId: "host:local", revision: 1 },
          model: { referenceId: `model:${thread.modelId}`, revision: 1 },
        },
        nativeToolSearch: "supported",
        taskKeywords: thread.researchEnabled ? ["research"] : [],
        explicitSelections: [],
      },
    });
    const providerBlocks = entries.flatMap((entry) => {
      const block = providerContextByEntryId.get(String(entry.id));
      return block === undefined ? [] : [{ entryId: entry.id, block }];
    });
    return {
      subject,
      snapshot,
      providerBlocks,
      providerContext: dispatchedProviderContext(providerBlocks, snapshot.next.plan),
      conversationMaterial: entries.flatMap((entry) => {
        const block = providerContextByEntryId.get(String(entry.id));
        if (entry.category !== "conversation" || block === undefined) return [];
        const speaker = block.kind === "assistant-message" ? "Assistant" : "User";
        return [{ entryId: entry.id, content: `${speaker}: ${block.text}` }];
      }),
    };
  }

  async #runAttempt(accepted: {
    readonly onTurnAccepted?: () => void;
    readonly releaseDrain: () => void;
    readonly thread: ThreadWithoutFolder;
    readonly turn: FolderlessTurn;
    readonly attempt: FolderlessAttempt;
    readonly prompt: string;
    readonly prepared: PreparedFolderlessTurn;
    readonly mode?: "send" | "resume";
    readonly windowId?: WindowId;
    readonly mayTitleFirstTurn?: boolean;
  }): Promise<void> {
    const input = { ...accepted, thread: threadAsRoutedFor(accepted.thread, accepted.attempt) };
    const controller = new AbortController();
    this.#turns.accept(input.thread.id, input.attempt.id, controller);
    const pendingContent = new Map<string, PreparedFolderlessContent>();
    // Streamed deltas after the first journal only the reference each one
    // appended; the full attempt went out once when it turned `streaming`.
    // Deltas inside one batch window share a single journal append — one
    // commit, and one fsync of the authoritative journal, per burst instead
    // of per token. Every full attempt persist folds the batch in ahead of
    // its own event, in the same transaction, so the journal still shows each
    // reference appended before any whole attempt carries it; a burst that
    // outgrows the window commits on its own.
    const appendedBatch: Array<{
      readonly attempt: FolderlessAttempt;
      readonly responseRef: FolderlessContentReference;
      readonly content: PreparedFolderlessContent | undefined;
    }> = [];
    let appendedBatchStartedAtMs: number | undefined;
    let appendedBatchTimer: ReturnType<typeof setTimeout> | undefined;
    const appendedEvent = (attempt: FolderlessAttempt, responseRef: FolderlessContentReference) =>
      this.#pending("thread.text.attempt-response-appended@1", {
        kind: "attempt-response-appended",
        threadId: attempt.threadId,
        turnId: attempt.turnId,
        attemptId: attempt.id,
        responseRef,
        updatedAt: attempt.updatedAt,
      });
    const takeAppendedBatch = () => {
      clearTimeout(appendedBatchTimer);
      appendedBatchTimer = undefined;
      const batch = [...appendedBatch];
      appendedBatch.length = 0;
      appendedBatchStartedAtMs = undefined;
      return batch;
    };
    const journalAppendedBatch = () => {
      const batch = appendedBatch;
      if (batch.length === 0) return;
      this.#persistence.journal.append(
        {
          aggregate: { aggregateType: "thread.text", aggregateId: input.thread.id },
          expectedVersion: readAggregateVersion(
            this.#persistence.connection,
            "thread.text",
            input.thread.id,
          ),
          events: batch.map(({ attempt, responseRef }) => appendedEvent(attempt, responseRef)),
        },
        batch.every(({ content }) => content === undefined)
          ? undefined
          : {
              beforeEvents: (connection) => {
                for (const { content } of batch) {
                  if (content !== undefined) this.#writePreparedContent(connection, content);
                }
              },
            },
      );
      for (const { content } of takeAppendedBatch()) {
        if (content !== undefined) {
          pendingContent.delete(String(content.reference.contentId));
        }
      }
    };
    const persistAttempt = async (
      attempt: FolderlessAttempt,
      terminalFailure?: ProviderFailure | FolderlessThreadFailure,
      providerOriginated = false,
    ) => {
      // The stopping host cut this turn off by closing its agent. The attempt
      // stays as a crash leaves it, so the next start continues it, or finds
      // the question it was waiting on.
      if (
        this.#heldForShutdown &&
        (attempt.outcome === "interrupted" || attempt.outcome === "failed")
      ) {
        journalAppendedBatch();
        return;
      }
      const version = readAggregateVersion(
        this.#persistence.connection,
        "thread.text",
        input.thread.id,
      );
      const referencedContent = attempt.responseRefs
        .map((reference) => pendingContent.get(String(reference.contentId)))
        .filter((content): content is PreparedFolderlessContent => content !== undefined);
      // The batch's content is still in `pendingContent`, so the references
      // above already cover it; only its events need folding in, ahead of the
      // attempt's own event, or the projection would append those references
      // a second time.
      const batch = takeAppendedBatch();
      const batchedEvents = batch.map(({ attempt: batched, responseRef }) =>
        appendedEvent(batched, responseRef),
      );
      this.#persistence.journal.append(
        {
          aggregate: { aggregateType: "thread.text", aggregateId: input.thread.id },
          expectedVersion: version,
          events: [
            ...batchedEvents,
            this.#pending(
              "thread.text.attempt-updated@1",
              { kind: "attempt-updated", attempt },
              terminalFailure === undefined
                ? undefined
                : { correlationId: decodeCorrelationId(attempt.id) },
            ),
            // Only failures the provider itself reported earn a provider-domain
            // incident: a refusal thrown before acquisition is a host capability
            // rejection, and attributing it to the provider corrupts support
            // exports.
            ...(terminalFailure === undefined || !providerOriginated
              ? []
              : [
                  createDiagnosticsFailureIncidentEvent(
                    {
                      correlationId: decodeCorrelationId(attempt.id),
                      domain: "provider",
                      failureCode: decodeDiagnosticFailureCode(terminalFailure.category),
                      observedAt: this.#clock(),
                    },
                    { eventIdGenerator: this.#uuid },
                  ),
                ]),
          ],
        },
        referencedContent.length === 0
          ? undefined
          : {
              beforeEvents: (connection) => {
                for (const content of referencedContent) {
                  this.#writePreparedContent(connection, content);
                }
              },
            },
      );
      for (const content of referencedContent) {
        pendingContent.delete(String(content.reference.contentId));
      }
    };
    // One tool event, journaled as the step it changed. Deltas batched
    // before it commit first, so the journal keeps the order they happened.
    const persistToolStep = async (
      attempt: FolderlessAttempt,
      step: ThreadToolStep | undefined,
    ) => {
      journalAppendedBatch();
      this.#persistence.journal.append({
        aggregate: { aggregateType: "thread.text", aggregateId: input.thread.id },
        expectedVersion: readAggregateVersion(
          this.#persistence.connection,
          "thread.text",
          input.thread.id,
        ),
        events: [
          this.#pending("thread.text.attempt-tool-step@1", {
            kind: "attempt-tool-step",
            threadId: attempt.threadId,
            turnId: attempt.turnId,
            attemptId: attempt.id,
            ...(step === undefined ? {} : { toolStep: step }),
            ...(attempt.toolStepsTruncated === true ? { toolStepsTruncated: true } : {}),
            ...(attempt.toolStepsSkipped === undefined
              ? {}
              : { toolStepsSkipped: attempt.toolStepsSkipped }),
            ...(attempt.reasoningMs === undefined ? {} : { reasoningMs: attempt.reasoningMs }),
            updatedAt: attempt.updatedAt,
          }),
        ],
      });
    };
    const persistLoopNotice = async (attempt: FolderlessAttempt, notice: TurnLoopNotice) => {
      journalAppendedBatch();
      const eventName =
        notice.kind === "turn-loop-stopped"
          ? ("thread.text.turn-loop-stopped@1" as const)
          : ("thread.text.turn-loop-noticed@1" as const);
      this.#persistence.journal.append({
        aggregate: { aggregateType: "thread.text", aggregateId: input.thread.id },
        expectedVersion: readAggregateVersion(
          this.#persistence.connection,
          "thread.text",
          input.thread.id,
        ),
        events: [
          this.#pending(eventName, {
            kind: notice.kind,
            threadId: attempt.threadId,
            turnId: attempt.turnId,
            attemptId: attempt.id,
            toolName: notice.toolName,
            count: notice.count,
            occurredAt: notice.occurredAt,
          }),
        ],
      });
    };
    const persistStallNotice = async (attempt: FolderlessAttempt, notice: TurnStallNotice) => {
      journalAppendedBatch();
      this.#persistence.journal.append({
        aggregate: { aggregateType: "thread.text", aggregateId: input.thread.id },
        expectedVersion: readAggregateVersion(
          this.#persistence.connection,
          "thread.text",
          input.thread.id,
        ),
        events: [
          this.#pending("thread.text.turn-stall-noticed@1", {
            kind: "turn-stall-noticed",
            threadId: attempt.threadId,
            turnId: attempt.turnId,
            attemptId: attempt.id,
            idleMs: notice.idleMs,
            occurredAt: notice.occurredAt,
          }),
        ],
      });
    };
    const persistAppendedResponse = async (
      attempt: FolderlessAttempt,
      responseRef: FolderlessContentReference,
    ) => {
      appendedBatch.push({
        attempt,
        responseRef,
        content: pendingContent.get(String(responseRef.contentId)),
      });
      const nowMs = Date.parse(this.#clock());
      if (appendedBatchStartedAtMs === undefined) {
        appendedBatchStartedAtMs = nowMs;
        // A provider may pause here without sending another delta to check
        // the clock. Give the open burst its own deadline.
        appendedBatchTimer = setTimeout(() => {
          try {
            journalAppendedBatch();
          } catch {
            // The append rolled back. Keep both events and bodies for the
            // next runner write, which can report a persistence failure.
            appendedBatchTimer = undefined;
          }
        }, STREAMED_DELTA_BATCH_WINDOW_MS);
        appendedBatchTimer.unref?.();
        return;
      }
      if (
        appendedBatchTimer !== undefined &&
        nowMs - appendedBatchStartedAtMs < STREAMED_DELTA_BATCH_WINDOW_MS &&
        appendedBatch.length < STREAMED_DELTA_BATCH_MAX_DELTAS
      )
        return;
      journalAppendedBatch();
    };

    try {
      // A Stop issued as soon as the caller learns about acceptance must
      // already be able to find this attempt's controller.
      input.onTurnAccepted?.();
      if (input.prepared.extensionSelections.length > 0) {
        // Revalidates the turn's own selections; a mark is skipped, never refused.
        await this.#resolveExtensionContext(
          input.thread,
          input.prepared.extensionSelections,
          input.mode === "resume" ? "resume" : "provider-handoff",
          input.windowId,
          "skipped",
        );
      }
      const providerInstanceId = decodeProviderInstanceId(input.thread.providerInstanceId);
      const driver = this.#driver(providerInstanceId);
      const scratchRoot = await this.#scratchStore.acquire(input.thread.id, {
        preserveContents: driver.conversationOwnership === "provider",
      });
      const runtimeScratch = await this.#runtimeScratch?.forLaunch({
        mode: THREAD_ROUTE.text,
        threadId: String(input.thread.id),
      });
      const reservationId = decodeCapacityReservationId(this.#uuid());

      const harnessScope: NativeHarnessTurnScope = {
        threadId: String(input.thread.id),
        mode: THREAD_ROUTE.text,
        providerInstanceId,
        modelId: decodeProviderModelId(input.attempt.modelId),
        ...(input.thread.projectId === undefined ? {} : { projectId: input.thread.projectId }),
      };
      this.#nativeHarness?.turnStarted(harnessScope);
      const prediction =
        input.mode !== "resume" &&
        input.turn.delivery === undefined &&
        input.windowId !== undefined &&
        !isRoutineHostScope(input.windowId)
          ? this.#nativeHarness?.predictionFor?.(harnessScope, controller.signal)
          : undefined;
      const toolEffects = this.#nativeHarness?.toolEffects?.({
        threadId: String(input.thread.id),
        turnId: String(input.attempt.id),
      });
      let endedTurn: TurnEndSummary | undefined;
      // Chat has no Full access, so the attempt keeps the person's number
      // for the levels below it.
      const toolStepLimit = this.#toolStepsPerTurn();
      const titleFirstTurn =
        input.mayTitleFirstTurn === true &&
        input.turn.sequence === 1 &&
        input.turn.delivery === undefined &&
        input.windowId !== undefined &&
        !isRoutineHostScope(input.windowId)
          ? this.#nativeHarness?.titleFirstTurn
          : undefined;
      try {
        await Effect.runPromise(
          Effect.scoped(
            this.#turnRunner.run({
              prediction,
              thread: input.thread,
              attempt: input.attempt,
              prompt: input.prompt,
              ...(titleFirstTurn === undefined
                ? {}
                : {
                    onPromptSent: () =>
                      void titleFirstTurn(THREAD_ROUTE.text, input.thread.id, input.prompt),
                  }),
              ...(this.#outsideContentMarks === undefined
                ? {}
                : { outsideContentMarks: this.#outsideContentMarks }),
              context: [
                ...(this.#nativeHarness?.contextFor(harnessScope) ?? []),
                ...input.prepared.context.providerContext,
                // Planned with the person's message (it was sized with them),
                // the words stand in for the images the model cannot read.
                ...(input.prepared.describedContext ?? []).map((text) => ({
                  kind: "user-message" as const,
                  text,
                })),
                ...(input.prepared.attachedTextContext ?? []).map((text) => ({
                  kind: "user-message" as const,
                  text,
                })),
              ],
              onTurnEnded: (ended) => {
                endedTurn = ended;
              },
              ...(this.#liveTurns === undefined
                ? {}
                : {
                    liveTurn: (() => {
                      const tracker = this.#liveTurns.tracker(
                        String(input.thread.id),
                        THREAD_NAVIGATION_TOPIC.text,
                      );
                      const snapshotServers = input.prepared.attachedMcpServers ?? [];
                      return {
                        ...tracker,
                        begin: (startedAt: string) => {
                          tracker.begin(startedAt);
                          tracker.setMcpSnapshot?.(snapshotServers);
                        },
                      };
                    })(),
                  }),
              ...(this.#toolCallRecorders === undefined
                ? {}
                : {
                    toolCallRecords: this.#toolCallRecorders({
                      mode: THREAD_ROUTE.text,
                      threadId: String(input.thread.id),
                      turnId: String(input.attempt.id),
                      callLimit: toolStepLimit,
                    }),
                  }),
              onHarnessRetry: (notice) => {
                this.#nativeHarness?.noteRetry?.(harnessScope, notice);
              },
              onHarnessRetryCleared: () => {
                this.#nativeHarness?.clearRetry?.(harnessScope);
              },
              ...(this.#nativeHarness === undefined
                ? {}
                : {
                    onTurnCompleted: (completed) =>
                      this.#nativeHarness!.turnCompleted({
                        ...harnessScope,
                        ...completed,
                        contextSubject: input.prepared.context.subject,
                      }),
                  }),
              scratchRoot,
              ...(runtimeScratch === undefined ? {} : { runtimeScratch }),
              driver,
              providerInstanceId,
              serviceLimits: input.prepared.serviceLimits,
              contextSubject: input.prepared.context.subject,
              contextPlanId: input.prepared.context.snapshot.next.plan.id,
              requestShape: THREAD_PROTOCOL.textTurn,
              varianceReserve: input.prepared.context.snapshot.next.plan.reserves.variance,
              reservationId,
              estimatedTokens: input.prepared.context.snapshot.next.plan.plannedInputTokens,
              attachments: input.prepared.attachments,
              ...(input.prepared.inputsCurrent === undefined
                ? {}
                : { inputsCurrent: input.prepared.inputsCurrent }),
              ...nativeSetupOption(
                sessionNativeSetup(this.#persistence, {
                  providerInstanceId,
                  threadId: String(input.thread.id),
                  mode: THREAD_ROUTE.text,
                  executionPolicy: "approval-gated",
                }),
              ),
              researchRoute: input.prepared.researchRoute,
              strict: this.#resolveStrict?.(String(input.thread.id)) ?? true,
              ...(this.#recordExternalContentIngestion === undefined
                ? {}
                : {
                    recordExternalContentIngestion: this.#recordExternalContentIngestion,
                  }),
              ...(input.prepared.appManagedTools === undefined
                ? {}
                : { appManagedTools: input.prepared.appManagedTools }),
              ...(toolEffects === undefined ? {} : { toolEffects }),
              ...(input.mode === "resume" ? { mode: "resume" as const } : {}),
              ...(input.attempt.resumeCursor === undefined
                ? {}
                : { resumeCursor: input.attempt.resumeCursor }),
              clock: () => this.#clock(),
              signal: controller.signal,
              persistAttempt: (attempt) =>
                Effect.tryPromise({
                  try: () => persistAttempt(attempt),
                  catch: () =>
                    decodeFolderlessThreadFailure({
                      category: "unavailable",
                      message: "This attempt could not be saved.",
                    }),
                }),
              persistAppendedResponse: (attempt, responseRef) =>
                Effect.tryPromise({
                  try: () => persistAppendedResponse(attempt, responseRef),
                  catch: () =>
                    decodeFolderlessThreadFailure({
                      category: "unavailable",
                      message: "This attempt could not be saved.",
                    }),
                }),
              persistToolStep: (attempt, step) =>
                Effect.tryPromise({
                  try: () => persistToolStep(attempt, step),
                  catch: () =>
                    decodeFolderlessThreadFailure({
                      category: "unavailable",
                      message: "This attempt could not be saved.",
                    }),
                }),
              persistLoopNotice: (attempt, notice) =>
                Effect.tryPromise({
                  try: () => persistLoopNotice(attempt, notice),
                  catch: () =>
                    decodeFolderlessThreadFailure({
                      category: "unavailable",
                      message: "This attempt could not be saved.",
                    }),
                }),
              persistStallNotice: (attempt, notice) =>
                Effect.tryPromise({
                  try: () => persistStallNotice(attempt, notice),
                  catch: () =>
                    decodeFolderlessThreadFailure({
                      category: "unavailable",
                      message: "This attempt could not be saved.",
                    }),
                }),
              toolStepLimit,
              persistProviderFailure: (attempt, failure) =>
                Effect.tryPromise({
                  try: () => persistAttempt(attempt, failure, true),
                  catch: () =>
                    decodeFolderlessThreadFailure({
                      category: "unavailable",
                      message: "The provider error could not be saved.",
                    }),
                }),
              persistResponse: (text) =>
                Effect.try({
                  try: () => {
                    const content = this.#prepareContent(input.thread.id, "assistant", text);
                    pendingContent.set(String(content.reference.contentId), content);
                    return content.reference;
                  },
                  catch: () =>
                    decodeFolderlessThreadFailure({
                      category: "failed",
                      message: "The transcript content is invalid.",
                    }),
                }),
              persistCitation: (event, backend) =>
                Effect.try({
                  try: () => {
                    const citationId = decodeFolderlessCitationId(this.#uuid());
                    const snippet =
                      event.snippet === undefined
                        ? undefined
                        : this.#prepareContent(input.thread.id, "snippet", event.snippet);
                    const citation = decodeFolderlessCitation({
                      citationId,
                      threadId: input.thread.id,
                      turnId: input.turn.id,
                      attemptId: input.attempt.id,
                      sourceTitle: event.sourceTitle,
                      sourceUrl: event.sourceUrl,
                      backend,
                      ...(snippet === undefined ? {} : { snippetRef: snippet.reference }),
                      retrievedAt: decodeTimestamp(this.#clock()),
                    });
                    const version = readAggregateVersion(
                      this.#persistence.connection,
                      "thread.text",
                      input.thread.id,
                    );
                    this.#persistence.journal.append(
                      {
                        aggregate: { aggregateType: "thread.text", aggregateId: input.thread.id },
                        expectedVersion: version,
                        events: [
                          this.#pending("thread.text.citation-recorded@1", {
                            kind: "citation-recorded",
                            citation,
                          }),
                        ],
                      },
                      snippet === undefined
                        ? undefined
                        : {
                            beforeEvents: (connection) =>
                              this.#writePreparedContent(connection, snippet),
                          },
                    );
                    return citationId;
                  },
                  catch: () =>
                    decodeFolderlessThreadFailure({
                      category: "unavailable",
                      message: "The citation could not be saved.",
                    }),
                }),
            }),
          ),
        );
      } finally {
        this.#nativeHarness?.turnEnded?.(harnessScope, endedTurn);
      }
    } catch (error) {
      // A deliberate refusal throws a FolderlessThreadServiceError with the category the
      // transcript can state; only an unexpected defect collapses to the
      // generic interrupted/incomplete outcome.
      const refusal = error instanceof FolderlessThreadServiceError ? error.failure : undefined;
      const currentView = this.#persistence.readFolderlessThreadView(input.thread.id);
      const currentAttempt = currentView?.turns
        .flatMap((turn) => turn.attempts)
        .find((candidate) => String(candidate.id) === String(input.attempt.id));
      if (
        currentAttempt !== undefined &&
        currentAttempt.outcome !== "completed" &&
        currentAttempt.outcome !== "failed" &&
        currentAttempt.outcome !== "cancelled" &&
        currentAttempt.outcome !== "interrupted" &&
        currentAttempt.outcome !== "waiting"
      ) {
        // A thrown refusal leaves no pending question to wait on. Persisting
        // `waiting` here would park an attempt that cannot resume (it has no
        // session cursor) and cannot retry (the command rejects waiting
        // attempts), so the attempt settles as interrupted and keeps the
        // refusal category as its failure code.
        const outcome: FolderlessAttemptOutcome =
          refusal === undefined ||
          refusal.category === "waiting" ||
          refusal.category === "interrupted"
            ? "interrupted"
            : "failed";
        await persistAttempt(
          transitionFolderlessAttempt(currentAttempt, {
            outcome,
            updatedAt: decodeTimestamp(this.#clock()),
            failure: {
              code: decodeDiagnosticFailureCode(refusal?.category ?? "incomplete"),
              // A service refusal's message is host-authored and safe to
              // replay verbatim; provider failures deliberately never reach
              // this branch, so nothing provider-quoted can land here.
              ...(refusal === undefined ? {} : { message: refusal.message }),
            },
          }),
          refusal,
        );
      }
    } finally {
      // The turn's terminal persist folds the batch in; this guards a path
      // that ends without one, so no streamed delta is left unjournaled.
      try {
        journalAppendedBatch();
      } finally {
        this.#turns.release(input.thread.id, input.attempt.id, controller);
        input.releaseDrain();
      }
    }
    const handedOff = await this.#withThreadAdmission(input.thread.id, () =>
      this.#handOffAfterUsageLimit(input.thread.id, input.attempt.id),
    ).catch(() => undefined);
    // Outside the admission: continuing takes the thread's admission again.
    if (handedOff !== undefined) {
      this.#onUsageLimitHandedOff?.({
        threadId: input.thread.id,
        turnId: input.attempt.turnId,
        ...handedOff,
      });
    }
  }

  /**
   * Carries out the person's "on a usage limit, hand off to" opt-in once the
   * attempt has stopped. The move is the ordinary provider change, made by
   * the host under the person's standing choice, so the next turn carries the
   * disclosed handoff; what happened (or why nothing could) is recorded on
   * the thread naming both accounts. The stopped attempt is left as it is.
   * The caller holds the thread's admission, so no command lands in between.
   */
  async #handOffAfterUsageLimit(
    threadId: ThreadId,
    attemptId: FolderlessAttempt["id"],
  ): Promise<UsageLimitHandedOff | undefined> {
    // The thread row's version lags its stream, which turns also append to.
    const stored = this.#persistence.readThreadWithoutFolder(threadId);
    const current =
      stored === undefined ? undefined : withFolderlessThreadHeadVersion(this.#persistence, stored);
    const handoff = current?.usageLimitHandoff;
    if (current === undefined || handoff === undefined || current.lifecycle !== "active")
      return undefined;
    const attempt = this.#persistence
      .readFolderlessThreadView(threadId)
      ?.turns.flatMap((turn) => turn.attempts)
      .find((candidate) => String(candidate.id) === String(attemptId));
    const limitStopId =
      attempt !== undefined &&
      attempt.usageLimit !== undefined &&
      (attempt.outcome === "waiting" || attempt.outcome === "failed")
        ? String(attempt.id)
        : undefined;
    const fromId = decodeProviderInstanceId(current.providerInstanceId);
    const toId = decodeProviderInstanceId(handoff.providerInstanceId);
    const decision = decideUsageLimitHandoff({
      targetProviderInstanceId: String(toId),
      lastStopId: handoff.last?.stopId,
      limitStopId,
      modelPoolOn: current.multiModelPool !== undefined,
      from: this.#persistence.readProviderInstance(fromId),
      to: this.#persistence.readProviderInstance(toId),
    });
    if (decision.kind === "stays" || limitStopId === undefined) return undefined;
    const host: EventActor = { kind: "system", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) };
    let detail = decision.kind === "stopped" ? decision.message : undefined;
    if (decision.kind === "hands-off") {
      try {
        await this.#updateThread(
          {
            kind: THREAD_COMMAND.text.changeProvider,
            threadId,
            expectedVersion: current.version,
            providerInstanceId: toId,
            modelId: current.modelId,
          },
          host,
        );
      } catch (error) {
        detail = error instanceof Error && error.message.trim() !== "" ? error.message : undefined;
        detail ??= "The account to hand off to could not take the thread.";
      }
    }
    const latestStored = this.#persistence.readThreadWithoutFolder(threadId);
    if (latestStored === undefined) return undefined;
    const latest = withFolderlessThreadHeadVersion(this.#persistence, latestStored);
    const timestamp = decodeTimestamp(this.#clock());
    const next = decodeThreadWithoutFolder({
      ...withUsageLimitHandoffOutcome(latest, {
        kind: detail === undefined ? "handed-off" : "stopped",
        stopId: limitStopId,
        fromProviderInstanceId: fromId,
        toProviderInstanceId: toId,
        at: timestamp,
        ...(detail === undefined ? {} : { detail: detail.slice(0, 512) }),
      }),
      version: (latest.version + 1) as AggregateVersion,
      updatedAt: timestamp,
    });
    this.#persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: threadId },
      expectedVersion: latest.version,
      events: [
        this.#pending(
          "thread.updated@1",
          { kind: "thread-updated", thread: next },
          {
            actor: host,
          },
        ),
      ],
    });
    // Continuing is the person's own opt-in, and only a handoff that moved
    // the thread has anywhere to continue on.
    return handoff.continuesTurn === true && detail === undefined
      ? { stopId: limitStopId, toProviderInstanceId: toId }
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
    const stored = this.#persistence.readThreadWithoutFolder(threadId);
    if (stored === undefined) return;
    const current = withFolderlessThreadHeadVersion(this.#persistence, stored);
    const recorded = withUsageLimitContinuation(current, stopId, continuation);
    if (recorded === current) return;
    const timestamp = decodeTimestamp(this.#clock());
    const next = decodeThreadWithoutFolder({
      ...recorded,
      version: (current.version + 1) as AggregateVersion,
      updatedAt: timestamp,
    });
    this.#persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: threadId },
      expectedVersion: current.version,
      events: [
        this.#pending(
          "thread.updated@1",
          { kind: "thread-updated", thread: next },
          { actor: { kind: "system", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) } },
        ),
      ],
    });
  }

  /**
   * Describe a turn's images with Sees images when the thread's model cannot
   * take them. Undefined when nothing needs describing; throws the refusal.
   * The words go to the thread's content store, so they are purged with it.
   */
  async #describeTurnImages(
    thread: ThreadWithoutFolder,
    probe: ProviderProbeResult,
    attachments: ReadonlyArray<ProviderAttachmentInput>,
    admissionCurrent: (() => boolean) | undefined,
  ): Promise<
    | {
        readonly records: NonNullable<FolderlessAttempt["describedImages"]>;
        readonly texts: ReadonlyArray<string>;
        readonly contents: ReadonlyArray<PreparedFolderlessContent>;
      }
    | undefined
  > {
    if (attachments.length === 0 || this.#describeImages === undefined) return undefined;
    // A turn that also carries a document is left to the ordinary check,
    // which names the document the model cannot take.
    if (!attachments.every((attachment) => attachment.mediaType.startsWith("image/"))) {
      return undefined;
    }
    const model = probe.models.find((candidate) => String(candidate.id) === String(thread.modelId));
    const takes =
      probe.capabilities.nativeAttachments === "supported" &&
      attachments.every((attachment) => {
        const modality = attachmentMediaTypeToModality(attachment.mediaType);
        return modality !== undefined && model?.inputModalities.includes(modality) === true;
      });
    if (takes) return undefined;
    const describing = new AbortController();
    const watch = setInterval(() => {
      if (admissionCurrent?.() === false) describing.abort();
    }, 250);
    const outcome = await this.#describeImages({
      thread,
      signal: describing.signal,
      images: attachments.map((attachment) => ({
        attachmentId: attachment.attachmentId,
        name: attachment.displayName,
        mediaType: attachment.mediaType,
        bytes: attachment.bytes,
      })),
    }).finally(() => clearInterval(watch));
    if (outcome.status === "refused") {
      throw new FolderlessThreadServiceError({ category: "unsupported", message: outcome.reason });
    }
    const texts = outcome.images.map((image) =>
      describedImageText({
        name: image.name,
        attachmentId: image.attachmentId,
        describedBy: image.describedBy,
        description: image.text,
      }),
    );
    const contents = outcome.images.map((image, index) =>
      this.#prepareContent(thread.id, "user", texts[index] ?? image.text),
    );
    const records = outcome.images.map((image, index) => {
      const content = contents[index] ?? this.#prepareContent(thread.id, "user", image.text);
      return {
        attachmentId: decodeFolderlessAttachmentId(image.attachmentId),
        name: image.name,
        describedBy: image.describedBy,
        description: content.reference,
      };
    });
    const [first, ...rest] = records;
    if (first === undefined) return undefined;
    return { records: [first, ...rest], texts, contents };
  }

  #prepareContent(
    threadId: ThreadId,
    role: "user" | "assistant" | "research" | "snippet",
    body: string,
  ): PreparedFolderlessContent {
    return prepareFolderlessContent(this.#uuid(), threadId, role, body);
  }

  #writePreparedContent(connection: SqliteConnection, content: PreparedFolderlessContent): void {
    writeFolderlessContent(connection, content.input);
  }

  #historicalAttachmentOmissions(
    thread: ThreadWithoutFolder,
    targetProbe: ProviderProbeResult,
    targetModelId: ProviderModelId,
  ): ReadonlyArray<FolderlessHandoffWarning["omittedAttachments"][number]> {
    const model = targetProbe.models.find((candidate) => candidate.id === targetModelId);
    const priorAttachmentIds = new Set(
      (this.#persistence.readFolderlessThreadView(thread.id)?.turns ?? []).flatMap((turn) =>
        turn.attachmentIds.map(String),
      ),
    );
    return (this.#persistence.readFolderlessThreadView(thread.id)?.attachments ?? []).flatMap(
      (attachment) => {
        if (!priorAttachmentIds.has(String(attachment.id)) || attachment.status !== "finalized") {
          return [];
        }
        const reason =
          targetProbe.capabilities.nativeAttachments === "unsupported"
            ? "native-attachments-unsupported"
            : targetProbe.capabilities.nativeAttachments !== "supported"
              ? "native-attachments-unavailable"
              : (() => {
                  const modality = attachmentMediaTypeToModality(attachment.mediaType);
                  return modality === undefined || !model?.inputModalities.includes(modality)
                    ? "attachment-modality-unsupported"
                    : undefined;
                })();
        return reason === undefined
          ? []
          : [
              {
                attachmentId: attachment.id,
                displayName: attachment.displayName,
                mediaType: attachment.mediaType,
                reason,
              },
            ];
      },
    );
  }

  #contextEntry(
    thread: ThreadWithoutFolder,
    category:
      | "octant-policy"
      | "user-instructions"
      | OctantInstructionsCategory
      | "current-request"
      | "conversation"
      | "workspace-context"
      | "person-memory"
      | "project-memory"
      | "octant-tools",
    body: string,
    tokens: number,
    posture: "required" | "compressible",
    source: ContextSourceRef,
    state: "included" | "referenced" | "omitted" = "included",
    /**
     * Present when a journaled summary already stands for this material. The
     * entry keeps its canonical original size but contributes nothing to the
     * request, because the summary carries it instead.
     */
    compaction?: { readonly summaryId: ContextSummaryId },
  ) {
    const includedSize =
      compaction !== undefined
        ? 0
        : state === "omitted"
          ? 0
          : state === "referenced"
            ? Math.min(tokens, 32)
            : tokens;
    return decodeContextEntry({
      id: this.#uuid(),
      source,
      category,
      // Context entry labels must satisfy NonEmptyTrimmedString: slicing the
      // body can leave leading/trailing whitespace (e.g. an assistant reply
      // whose first 64 chars end in newlines), which made every follow-up send
      // in such threads fail decode and surface as a generic unavailable.
      label: body.slice(0, 64).trim() || category,
      eligibility: {
        providerInstanceId: decodeProviderInstanceId(thread.providerInstanceId),
        status: state === "omitted" ? "ineligible" : "eligible",
        reason: state === "omitted" ? "provider-mismatch" : "selected-provider",
      },
      posture,
      retention: "active",
      priority: posture === "required" ? 100 : 20,
      originalSize: tokens,
      includedSize,
      tokens: {
        kind: "known",
        tokens: compaction === undefined ? tokens : 0,
        accuracy: "conservative-heuristic",
      },
      state: compaction === undefined ? state : "summarized",
      introducedAtTurn: 1,
      reuseCount: 0,
      preview: { redacted: true, label: `${category} hidden` },
      ...(compaction === undefined ? {} : { summaryId: compaction.summaryId }),
    });
  }

  /**
   * The outcome of a compaction of this thread's session, read back from the
   * context ledger it was journaled on. A failure's event names no executor,
   * so the frame carries the folded record rather than the raw event.
   */
  #toCompactionFrame(
    threadId: ThreadId,
    envelope: {
      readonly globalSequence: number;
      readonly aggregateType: string;
      readonly aggregateId: string;
      readonly eventName: string;
      readonly payload: unknown;
    },
  ): FolderlessThreadEventFrame | undefined {
    if (envelope.aggregateType !== "context-ledger") return undefined;
    if (String(envelope.aggregateId) !== String(threadId)) return undefined;
    try {
      const ended =
        envelope.eventName === CONTEXT_COMPACTION_EVENT_NAMES.completed
          ? decodeContextCompactionCompleted(envelope.payload).receipt
          : decodeContextCompactionFailed(envelope.payload);
      if (String(ended.subject.aggregateType) !== "thread.text") return undefined;
      const compaction = this.#contextHarness.compaction(ended.subject, ended.compactionId);
      // A purge erased it after it ended.
      if (compaction === undefined || compaction.status === "running") return undefined;
      return decodeFolderlessThreadEventFrame({
        threadId,
        sequence: envelope.globalSequence,
        event: { kind: "compaction-settled", threadId, compaction },
      });
    } catch {
      return undefined;
    }
  }

  #toEventFrame(
    threadId: ThreadId,
    envelope: {
      readonly globalSequence: number;
      readonly eventName: string;
      readonly payload: unknown;
    },
    withContents: boolean,
    withAppended: boolean,
    withToolSteps: boolean,
  ): FolderlessThreadEventFrame | undefined {
    try {
      let event = decodeFolderlessThreadPublicEvent(envelope.payload);
      if (event.kind === "settings-updated") {
        return undefined;
      }
      if (
        "thread" in event &&
        event.thread !== undefined &&
        String((event as { thread: ThreadWithoutFolder }).thread.id) !== String(threadId)
      ) {
        return undefined;
      }
      if ("threadId" in event && String(event.threadId) !== String(threadId)) {
        return undefined;
      }
      if (
        "turn" in event &&
        String((event as { turn: FolderlessTurn }).turn.threadId) !== String(threadId)
      ) {
        return undefined;
      }
      if (
        "attempt" in event &&
        String((event as { attempt: FolderlessAttempt }).attempt.threadId) !== String(threadId)
      ) {
        return undefined;
      }
      if (
        "decision" in event &&
        String((event as { decision: { threadId: ThreadId } }).decision.threadId) !==
          String(threadId)
      ) {
        return undefined;
      }
      if (
        "attachment" in event &&
        String((event as { attachment: FolderlessAttachment }).attachment.threadId) !==
          String(threadId)
      ) {
        return undefined;
      }
      if ("citation" in event && String(event.citation.threadId) !== String(threadId)) {
        return undefined;
      }
      if (
        "workItem" in event &&
        String((event as { workItem: { threadId: ThreadId } }).workItem.threadId) !==
          String(threadId)
      ) {
        return undefined;
      }
      if (
        "followUp" in event &&
        String((event as { followUp: { threadId: ThreadId } }).followUp.threadId) !==
          String(threadId)
      ) {
        return undefined;
      }
      let contents: ReadonlyArray<FolderlessContentBody> | undefined;
      if (event.kind === "attempt-response-appended") {
        if (!withAppended) {
          // A subscriber that did not opt in to appended frames gets the whole
          // attempt, read back from the projection, so its strict event reader
          // never sees a kind it does not know. The projection can already be
          // ahead of this envelope; that is the state the delta left it in.
          const attempt = this.#persistence.readFolderlessAttempt(String(event.attemptId));
          if (attempt === undefined) return undefined;
          event = decodeFolderlessAttemptUpdated({ kind: "attempt-updated", attempt });
          if (withContents) contents = this.#appendedContent(attempt);
        } else if (withContents) {
          contents = this.#contentBody(event.responseRef, event.threadId);
        }
      } else if (event.kind === "attempt-tool-step") {
        if (!withToolSteps) {
          // As for an appended delta: a subscriber that did not ask gets the
          // whole attempt, in the state the step left it in or later.
          const attempt = this.#persistence.readFolderlessAttempt(String(event.attemptId));
          if (attempt === undefined) return undefined;
          event = decodeFolderlessAttemptUpdated({ kind: "attempt-updated", attempt });
        }
      } else if (withContents && event.kind === "attempt-updated") {
        contents = this.#appendedContent(event.attempt);
      }
      if (event.kind === "attempt-updated") {
        event = { ...event, attempt: this.#liveQuestionFiles(event.attempt) };
      }
      if ("turn" in event && event.turn.sender !== undefined) {
        event = {
          ...event,
          turn: withReadableSender(
            event.turn,
            this.#persistence.readFolderlessContent(String(event.turn.userMessageRef.contentId))
              ?.body,
          ),
        };
      }
      return decodeFolderlessThreadEventFrame({
        threadId,
        sequence: envelope.globalSequence,
        event,
        ...(contents === undefined ? {} : { contents }),
      });
    } catch {
      return undefined;
    }
  }

  /**
   * The body behind the attempt's last response reference, which is the one a
   * streaming delta just appended. Only that one rides the frame: the earlier
   * references reached the subscriber in the snapshot it read before it
   * subscribed, and a subscriber that still lacks a body re-reads the thread.
   * A settled attempt appends nothing, and settling can change more than the
   * attempt, so a subscriber re-reads the thread on that frame anyway.
   */
  #appendedContent(attempt: FolderlessAttempt): ReadonlyArray<FolderlessContentBody> | undefined {
    if (attempt.outcome !== "queued" && attempt.outcome !== "streaming") return undefined;
    const reference = attempt.responseRefs.at(-1);
    if (reference === undefined) return undefined;
    return this.#contentBody(reference, attempt.threadId);
  }

  /** The decoded body behind one transcript reference, when it is this thread's. */
  #contentBody(
    reference: FolderlessContentReference,
    threadId: ThreadId,
  ): ReadonlyArray<FolderlessContentBody> | undefined {
    const content = this.#persistence.readFolderlessContent(String(reference.contentId));
    if (content === undefined || String(content.threadId) !== String(threadId)) {
      return undefined;
    }
    return [
      decodeFolderlessContentBody({
        contentId: content.contentId,
        role: content.role,
        body: content.body,
        digest: content.digest,
        byteLength: content.byteLength,
        parts: [...resolveFolderlessMessageParts({ role: content.role, body: content.body })],
      }),
    ];
  }

  #requireActiveThread(threadId: ThreadId): ThreadWithoutFolder {
    const thread = this.#persistence.readThreadWithoutFolder(threadId);
    assertOrdinaryFolderless(thread);
    if (thread === undefined || thread.lifecycle === "deleted") {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: THREAD_RESPONSE_MESSAGES.missing,
      });
    }
    if (thread.lifecycle !== "active") {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: `This thread is ${thread.lifecycle}.`,
      });
    }
    const aggregateVersion = readAggregateVersion(
      this.#persistence.connection,
      "thread.text",
      threadId,
    );
    return { ...thread, version: aggregateVersion };
  }

  #requireLifecycleMutableThread(threadId: ThreadId): ThreadWithoutFolder {
    const thread = this.#persistence.readThreadWithoutFolder(threadId);
    if (thread === undefined || thread.lifecycle === "deleted") {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: THREAD_RESPONSE_MESSAGES.missing,
      });
    }
    if (thread.lifecycle === "deleting") {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: THREAD_RESPONSE_MESSAGES.deleting,
      });
    }
    const aggregateVersion = readAggregateVersion(
      this.#persistence.connection,
      "thread.text",
      threadId,
    );
    return { ...thread, version: aggregateVersion };
  }

  /**
   * The conversation a requested compaction may summarize: the active turns'
   * prompts and answers, sourced exactly as a turn's context entries source
   * them so the stored plan can say which ones it already carries.
   */
  sessionCompactionConversation(threadId: ThreadId): ReadonlyArray<SessionConversationMessage> {
    assertOrdinaryFolderless(this.#persistence.readThreadWithoutFolder(threadId));
    const view = this.#persistence.readFolderlessThreadView(threadId);
    if (view === undefined) return [];
    return this.#buildCompactionConversation(view);
  }

  /**
   * The conversation a requested compaction summarizes, enriched with the same
   * bounded, digest-verified, policy-filtered text of finalized text and
   * document attachments that a host-rebuilt turn carries, so the summary sees
   * those files before their turns are replaced by the summary.
   */
  async sessionCompactionConversationWithAttachments(
    threadId: ThreadId,
  ): Promise<ReadonlyArray<SessionConversationMessage>> {
    const thread = this.#persistence.readThreadWithoutFolder(threadId);
    assertOrdinaryFolderless(thread);
    const view = this.#persistence.readFolderlessThreadView(threadId);
    if (thread === undefined || view === undefined) return [];
    const attachedTextsByTurnId = await this.#priorTurnAttachedTexts(thread, view, {
      maxCharacters: MAX_FOLDERLESS_ATTACHED_TEXT_CHARACTERS,
    });
    return this.#buildCompactionConversation(view, attachedTextsByTurnId);
  }

  #buildCompactionConversation(
    view: FolderlessThreadView,
    attachedTextsByTurnId?: ReadonlyMap<string, ReadonlyArray<string>>,
  ): ReadonlyArray<SessionConversationMessage> {
    const contentById = new Map(view.contents.map((content) => [content.contentId, content]));
    return activeFolderlessTurns(view.turns).flatMap((turn) => {
      const exchangeKey = String(turn.id);
      const user = contentById.get(turn.userMessageRef.contentId);
      // As the turn's context entry sources it: the words Sees images wrote
      // for the turn's images, any framed text/document attachments, then the
      // person's message.
      const describedWords = describedWordsOf(turn, contentById);
      const attachedTexts = attachedTextsByTurnId?.get(String(turn.id)) ?? [];
      const messages: Array<SessionConversationMessage> =
        user === undefined
          ? []
          : [
              {
                source: { kind: "message", referenceId: String(user.contentId) },
                role: "user",
                exchangeKey,
                content: [
                  ...describedWords,
                  ...attachedTexts,
                  folderlessTurnMessageWithSteered(user.body, turn.steeredMessages),
                ].join("\n\n"),
              },
            ];
      const attempt = folderlessTurnAnsweredAttempt(turn);
      const answer =
        attempt?.responseRefs
          .map((reference) => contentById.get(reference.contentId)?.body ?? "")
          .join("") ?? "";
      if (attempt !== undefined && answer.trim().length > 0) {
        messages.push({
          source: { kind: "message", referenceId: `attempt:${attempt.id}` },
          role: "assistant",
          exchangeKey,
          content: answer,
        });
      }
      return messages;
    });
  }

  /** The thread's scratch folder, where its provider sessions start. */
  async scratchRoot(threadId: ThreadId): Promise<string> {
    assertOrdinaryFolderless(this.#persistence.readThreadWithoutFolder(threadId));
    return this.#scratchStore.acquire(threadId);
  }

  /** Live host ownership for queue dispatch, independent of journaled waits. */
  turnUnderWay(threadId: ThreadId): boolean {
    return this.#turns.turnUnderWay(threadId);
  }

  /** A queued or streaming attempt, or an execution this process still owns. */
  isTurnActive(threadId: ThreadId): boolean {
    const view = this.#persistence.readFolderlessThreadView(threadId);
    return hasAttemptInFlight(view) || this.#turns.active.has(String(threadId));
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
    if (threadId === this.#navigatorThreadId?.()) return { status: "skipped", reason: "not-found" };
    const thread = this.#persistence.readThreadWithoutFolder(threadId);
    if (thread === undefined || thread.lifecycle === "deleted") {
      return { status: "skipped", reason: "not-found" };
    }
    if (
      !completedThreadArchiveDue({
        lifecycle: thread.lifecycle,
        completedAt: thread.completedAt,
        afterDays: input.afterDays,
        now: input.now,
      })
    ) {
      return { status: "skipped", reason: "not-due" };
    }
    const current = this.#withAggregateHeadVersion(thread);
    const next = archiveFolderlessThread(current, {
      expectedVersion: current.version,
      updatedAt: decodeTimestamp(this.#clock()),
    });
    this.#persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: threadId },
      expectedVersion: current.version,
      events: [
        this.#pending(
          "thread.updated@1",
          { kind: "thread-updated", thread: next },
          { actorKind: "system" },
        ),
      ],
    });
    return { status: "archived" };
  }

  /**
   * Settle a quiet text thread on the host's behalf, for the inactivity rule.
   * Chat's own Settle passes `awaitingInput: false` on purpose (its durable
   * follow-up is the person's own mark as often as the agent's question), so
   * the holds here are a running answer and unfinished side work; a queued
   * message and an armed resume keep the thread too.
   */
  settleInactiveThread(threadId: ThreadId, input: InactiveSettleInput): InactiveSettleOutcome {
    if (threadId === this.#navigatorThreadId?.()) return { status: "skipped", reason: "not-found" };
    const thread = this.#persistence.readThreadWithoutFolder(threadId);
    if (thread === undefined) return { status: "skipped", reason: "not-found" };
    if (thread.toolsOff === true) return { status: "skipped", reason: "tools-off" };
    if (
      !inactiveSettleDue({
        lifecycle: thread.lifecycle,
        completedAt: thread.completedAt,
        snooze: thread.snooze,
        pinned: thread.pinned === true,
        autoSettle: thread.autoSettle,
        lastActivityAt: input.readLastActivityAt(),
        unsettledAt: thread.unsettledAt,
        afterDays: input.afterDays,
        now: input.now,
      })
    ) {
      return { status: "skipped", reason: "not-due" };
    }
    if (threadMoveHeld(this.#persistence.journal, threadId))
      return { status: "skipped", reason: "busy" };
    if (thread.usageResume !== undefined) return { status: "skipped", reason: "resume-armed" };
    const decision = decideCompleteThread({
      lifecycle: thread.lifecycle,
      executing: this.isTurnActive(thread.id),
      awaitingInput: false,
      unfinishedWork: this.#unfinishedWork?.(String(thread.id)),
    });
    if (decision.status === "refused") {
      return {
        status: "skipped",
        reason: decision.reason === "unfinished-work" ? "child-work" : "busy",
      };
    }
    const current = this.#withAggregateHeadVersion(thread);
    const updatedAt = decodeTimestamp(this.#clock());
    const next = decodeThreadWithoutFolder(
      editThread(current, { kind: "settle", by: "inactivity" }, updatedAt),
    );
    this.#persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: threadId },
      expectedVersion: current.version,
      events: [
        this.#pending(
          "thread.updated@1",
          { kind: "thread-updated", thread: next },
          { actorKind: "system" },
        ),
      ],
    });
    return { status: "settled" };
  }

  /** The turn a side task's report started here failed, so a person's snooze ends. */
  noteReportTurnFailed(threadId: ThreadId): void {
    const thread = this.#persistence.readThreadWithoutFolder(threadId);
    if (thread === undefined || thread.lifecycle !== "active" || thread.toolsOff) return;
    const rest = restAfterReportFailure(thread);
    if (rest === thread) return;
    const { version } = this.#withAggregateHeadVersion(thread);
    this.#persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: threadId },
      expectedVersion: version,
      events: [
        this.#pending(
          "thread.updated@1",
          {
            kind: "thread-updated",
            thread: {
              ...rest,
              version: (version + 1) as AggregateVersion,
              updatedAt: decodeTimestamp(this.#clock()),
            },
          },
          { actorKind: "system" },
        ),
      ],
    });
  }

  #assertNoActiveTurn(view: FolderlessThreadView | undefined, threadId: ThreadId): void {
    if (hasAttemptInFlight(view) || this.#turns.active.has(String(threadId))) {
      throw new FolderlessThreadServiceError({
        category: "waiting",
        message: "A response is already running for this thread.",
      });
    }
  }

  /**
   * A turn planned while the session is being compacted would fail the
   * compaction after its summary was paid for, so the send waits it out.
   */
  #assertNotCompacting(threadId: ThreadId): void {
    if (
      this.#contextHarness.compactionRunning(
        decodeContextSubjectRef({ aggregateType: "thread.text", aggregateId: String(threadId) }),
      )
    ) {
      throw new FolderlessThreadServiceError({
        category: "waiting",
        message: "This session is being compacted. Send again when it finishes.",
      });
    }
  }

  #withAggregateHeadVersion(thread: ThreadWithoutFolder): ThreadWithoutFolder {
    return withFolderlessThreadHeadVersion(this.#persistence, thread);
  }

  /**
   * Why a turn on this thread would be refused for the thread's own standing:
   * the check every Chat send, edit, retry and resume makes first. A
   * compaction refuses where it does.
   */
  turnStandingRefusal(threadId: ThreadId): "project-unavailable" | undefined {
    try {
      this.#requireActiveThread(threadId);
      return undefined;
    } catch (error) {
      if (error instanceof FolderlessThreadServiceError) return "project-unavailable";
      throw error;
    }
  }

  /**
   * Whether a new turn is queued or being prepared on this thread. Its plan
   * is journaled before its attempt is, so a compaction admitted in between
   * would be failed by that plan after its summary was paid for.
   */
  isTurnStarting(threadId: ThreadId): boolean {
    return this.#turns.admissions.has(threadId);
  }

  #withTurnAdmission<T>(threadId: ThreadId, work: () => Promise<T>): Promise<T> {
    return this.#turns.admissions.track(threadId, () => this.#withThreadAdmission(threadId, work));
  }

  #assertNotMoving(threadId: string): void {
    if (threadMoveHeld(this.#persistence.journal, threadId))
      throw new FolderlessThreadServiceError({
        category: "unavailable",
        message: "This conversation is moving or has moved to another computer.",
      });
  }

  idleForMove(threadId: string): boolean {
    this.#assertTextThreadsEnabled();
    return (
      this.#persistence.readThreadWithoutFolder(decodeThreadId(threadId))?.toolsOff !== true &&
      !this.#hiddenThreadIds().has(threadId) &&
      !this.#threadAdmissions.has(threadId) &&
      !this.#turns.admissions.has(threadId)
    );
  }

  providerForMove() {
    this.#assertTextThreadsEnabled();
    const settings = this.#requireFolderlessSettings();
    const instance = this.#persistence.readProviderInstance(settings.defaultProviderInstanceId);
    if (instance === undefined || !accountRunsThreads(this.#persistence, instance))
      throw this.#unavailable();
    return {
      provider: settings.defaultProviderInstanceId,
      providerName: instance.displayName,
      model: settings.defaultModelId,
    };
  }

  async #withThreadAdmission<T>(threadId: ThreadId, work: () => Promise<T>): Promise<T> {
    const key = String(threadId);
    const previous = this.#threadAdmissions.get(key) ?? Promise.resolve();
    let releaseCurrent: (() => void) | undefined;
    const current = new Promise<void>((resolve) => {
      releaseCurrent = resolve;
    });
    const queued = previous.then(() => current);
    this.#threadAdmissions.set(key, queued);
    await previous;
    try {
      this.#assertNotMoving(key);
      return await work();
    } finally {
      releaseCurrent?.();
      if (this.#threadAdmissions.get(key) === queued) {
        this.#threadAdmissions.delete(key);
      }
    }
  }

  #assertExpectedThreadVersion(
    thread: ThreadWithoutFolder,
    expectedVersion: AggregateVersion,
  ): void {
    if (thread.version !== expectedVersion) {
      throw new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category: "stale",
          message: "Thread changed. Reload and try again.",
        }),
      );
    }
  }

  #isActiveMemoryProject(projectId: Parameters<PersistenceService["readProject"]>[0]): boolean {
    const project = this.#persistence.readProject(projectId);
    return (
      project !== undefined && project.lifecycle === "active" && project.type === THREAD_ROUTE.text
    );
  }

  #assertActiveMemoryProject(projectId: Parameters<PersistenceService["readProject"]>[0]): void {
    if (!this.#isActiveMemoryProject(projectId)) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: "This Project is unavailable for this thread.",
      });
    }
  }

  #requireThreadView(threadId: ThreadId): FolderlessThreadView {
    const view = this.#persistence.readFolderlessThreadView(threadId);
    if (view === undefined) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: THREAD_RESPONSE_MESSAGES.missing,
      });
    }
    return view;
  }

  #assertReadableThread(threadId: ThreadId): void {
    assertReadableThreadWithoutFolder(this.#persistence, threadId);
  }

  #assertReady(): void {
    const status = this.#persistence.status();
    if (status.state !== "current" || status.integrity !== "ok") {
      throw this.#unavailable();
    }
  }

  #assertTextThreadsEnabled(): void {
    this.#assertReady();
    const settings = this.#persistence.readShellSettings()?.settings ?? defaultShellSettings();
    if (!settings.textThreadsEnabled) {
      throw new FolderlessThreadServiceError({
        category: "unavailable",
        message: "Text conversations are turned off.",
      });
    }
  }

  #pending(
    eventName: string,
    payload: unknown,
    options?: {
      readonly correlationId?: CorrelationId;
      // Everything a person asks for is theirs; only the host's own timer
      // writes as the system, so a journal reader can tell the two apart.
      readonly actorKind?: "local-user" | "system";
      /** The paired device a person's change came from, in place of the local person. */
      readonly actor?: EventActor;
    },
  ) {
    return {
      eventId: decodeEventId(this.#uuid()),
      eventName,
      eventVersion: 1,
      hostId: LOCAL_HOST_ID,
      correlationId: options?.correlationId ?? decodeCorrelationId(this.#uuid()),
      actor: options?.actor ?? {
        kind: options?.actorKind ?? ("local-user" as const),
        actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID),
      },
      occurredAt: decodeTimestamp(this.#clock()),
      payload,
    };
  }

  /**
   * Refuses a client-chosen id that any mode's thread already holds, before
   * the scratch directory is reset for it. The journal refuses the same
   * append; this check only keeps the refusal ahead of every side effect.
   */
  #assertThreadIdFree(threadId: ThreadId): void {
    if (readRoutesForThreadId(this.#persistence.connection, String(threadId)).length > 0) {
      throw new FolderlessThreadServiceError({
        category: "invalid",
        message: THREAD_ID_IN_USE_MESSAGE,
      });
    }
  }

  #mapFailure(error: unknown): FolderlessThreadServiceError {
    if (error instanceof ThreadWorkServiceError) {
      return new FolderlessThreadServiceError(error.failure);
    }
    if (error instanceof ContextHarnessError) {
      return new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category:
            error.category === "stale"
              ? "stale"
              : error.category === "blocked"
                ? "waiting"
                : error.category === "invalid"
                  ? "invalid"
                  : "unavailable",
          message: error.message,
        }),
      );
    }
    if (error instanceof FolderlessThreadServiceError) return error;
    if (error instanceof FolderlessThreadPolicyRejected) {
      return new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category: error.code === "stale-version" ? "stale" : "invalid",
          message: error.message,
        }),
      );
    }
    if (error instanceof ThreadIdInUse) {
      return new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({ category: "invalid", message: THREAD_ID_IN_USE_MESSAGE }),
      );
    }
    if (error instanceof ConcurrencyConflict) {
      return new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category: "stale",
          message: "Thread changed. Reload and try again.",
        }),
      );
    }
    if (error instanceof JournalWriteFailed || error instanceof ProjectionApplicationFailed) {
      return new FolderlessThreadServiceError(
        decodeFolderlessThreadFailure({
          category: "unavailable",
          message: persistenceFailureMessage(error, "Thread storage is temporarily unavailable."),
        }),
      );
    }
    return new FolderlessThreadServiceError(
      decodeFolderlessThreadFailure({
        category: "unavailable",
        message: "The thread service is unavailable.",
      }),
    );
  }

  #unavailable(): FolderlessThreadServiceError {
    return new FolderlessThreadServiceError(
      decodeFolderlessThreadFailure({
        category: "unavailable",
        message: "The thread service is unavailable.",
      }),
    );
  }
}

/** The words Sees images wrote for a turn's images, from its latest attempt that has them. */
function describedWordsOf(
  turn: FolderlessTurn,
  contentById: ReadonlyMap<string, { readonly body: string }>,
): ReadonlyArray<string> {
  return (
    turn.attempts.findLast((attempt) => attempt.describedImages !== undefined)?.describedImages ??
    []
  ).flatMap((image) => {
    const content = contentById.get(String(image.description.contentId));
    return content === undefined ? [] : [content.body];
  });
}

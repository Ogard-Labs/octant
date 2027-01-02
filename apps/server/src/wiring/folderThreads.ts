import { turnAttachmentOwnership } from "../attachments/turnAttachmentOwnership";
import {
  THREAD_WORKSPACE,
  THREAD_PROTOCOL,
  THREAD_ROUTE,
  THREAD_NAVIGATION_TOPIC,
  THREAD_COMMAND,
} from "@octant/contracts/thread-protocol";
import { type FolderBoundRoute, THREAD_STREAM_BY_ROUTE } from "@octant/contracts/thread-route";
import { folderTurnAuthorityFor } from "../folder/folderTurnAuthority";
import {
  readToolEnabledThreadWithoutFolder,
  readToolEnabledTextView,
} from "../folderless/folderlessToolAuthority";
import {
  documentToolsForTurn,
  type ResolveDocumentAgentBinding,
} from "../documents/cloudDocumentAgentTools";
import { createCloudDocumentJournal } from "../documents/cloudDocumentJournal";
import { storageToolsForTurn, type StorageToolPort } from "../storage/storageTools";
import type { StorageService } from "../storage/storageService";
import { threadMoveHeld } from "../persistence/threadMoveOwnership";
import { readCheckoutThreadFollowUp } from "../persistence/checkoutThreadProjection";
import { followUpAwaitsPerson } from "@octant/domain/code-pull-request-switch-policy";
import { scriptedWorkflowTurnOwner } from "../scriptedWorkflows/scriptedWorkflowOwnership";
import {
  createScriptedWorkflowTools,
  refuseScriptedWorkflowToolInHostScope,
  scriptedWorkflowLevelOfFolderThreadAccess,
  scriptedWorkflowToolOffered,
} from "../scriptedWorkflows/scriptedWorkflowTools";
import type { ScriptedWorkflowToolSource } from "../scriptedWorkflows/scriptedWorkflowTools";
import { HTML_VISUAL_TOOL_NAME } from "@octant/plugin-host/platform-tools";
import { turnScopeCurrent, turnScopeTools } from "../turnScope";
import { lowerScriptedWorkflowLevel } from "@octant/domain/scripted-workflow-policy";
import { helperModelRolesSetUp } from "@octant/domain/thread-helper-model-policy";
import { resolveCodeCheckoutRoot } from "../checkout/codeCheckoutRootResolver";
import { connectorAppNotesContext } from "../persistence/threadConnectorAppNoteStore";
import { CheckoutThreadService } from "../checkout/checkoutThreadService";
import type { CredentialOperation } from "@octant/plugin-host/ports/credential-request";
import { createCredentialTool } from "../credentials/credentialTool";
import { registeredCredentialOperations } from "../credentials/credentialRequestTools";
import type { CredentialRequests } from "../credentials/credentialRequests";
import {
  closeSecretCardsOnMessage,
  recordDeclineReasonAsMessageSent,
  webhookSecretCard,
  folderThreadSecrets,
  type ThreadSecretTurnFacts,
} from "./threadSecrets";
import { cleanedUpWorktreeOf } from "../checkout/cleanedUpWorktrees";
import { eventActorForPrincipal } from "../principalEventActor";
import { createProductFeedbackTurnPort } from "../browser/productFeedbackTurnPort";
import { DesignSystemFiles } from "../designSystems/designSystemFiles";
import { decodeBrowserThreadId, type ProviderInstanceId, type Thread } from "@octant/contracts";
import { browserToolTransport } from "@octant/domain";
import { appToolLevelForThread } from "../providers/providerNativeSetup";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import { threadWorkingDirectoryCurrent } from "../threadWorkingDirectoryAuthority";
import { decodeComputerUseOwner } from "@octant/contracts/computer-use-plugin";
import { randomUUID } from "node:crypto";
import { createCoordinatorCountStore } from "../coordinator/coordinatorCountStore";
import { WorkMessageWake } from "../folder/workMessageWake";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { mkdirSync, rmSync } from "node:fs";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import {
  decodeThreadId,
  type ThreadId,
  decodeCodeEvidenceContentId,
  decodeCodeOperationId,
  decodeContextSubjectRef,
  decodeImageGenerationScopeId,
  decodeProviderSessionId,
  decodeThreadMessageQueueScope,
  decodeThreadWorkingDirectory,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeWindowId,
  decodeFolderTurnId,
  decodeFolderTurnRequestId,
  decodeFolderAttachmentId,
  decodeFolderAttachmentMediaType,
  decodeWorkQuestionnaireResponse,
  EventActor,
  WorkRequestSanitizedText,
  type WorkRequestResolution,
  LOCAL_HOST_ID,
  personalSignInRefusals,
  type AutomationRunReference,
  type ThreadWithCheckout,
  type MessageSender,
  PLAN_APPROVED_TURN_PROMPT,
  RUNTIME_STARTED_TURN_PROMPT,
  type ThreadRoute,
  type ProjectId,
  type ProviderModelOptionValues,
  type WindowId,
  type FolderThreadAccess,
  type ThreadWithFolderGrant,
  type WorkStatusDatedItem,
} from "@octant/contracts";
import { Effect, Schema } from "effect";
import { launchCredentialsKey } from "../providers/providerOwnChannels";
import { OutlivingSessions, type RuntimeTurnStarter } from "../providers/outlivingSessions";
import { createRestartCutOffTasks } from "../providers/restartCutOffTasks";
import { readJournaledSessionHistory } from "../providers/nativeSessionHistory";
import { createWorkSessionRouteHandler } from "../folder/workSessionRoutes";
import { stopKeptSessionsOfChangedFolderThreads } from "../folder/folderKeptSessions";
import { checkoutThreadTurns } from "../checkout/codeForkPoint";
import { SERVER_WORK_RUNTIME_NOT_HARNESS } from "../serverProjects/serverProjectThreads";
import {
  bindServerFolderTurn,
  serverWorkBindingRevisionId,
  serverWorkProjectOf,
} from "../serverProjects/serverFolderThreads";
import { ThreadMessageQueueService } from "../messageQueue/threadMessageQueueService";
import { threadWithActiveTurnPosture } from "../checkout/codeOperationRuntime";
import { createPersonSteering } from "../messageQueue/deviceSteering";
import { createThreadMessageQueuePort } from "../messageQueue/threadMessageQueuePorts";
import { journalThreadMessageSteered } from "../messageQueue/threadMessageSteeredRecord";
import { createThreadMessageQueueAuthority } from "../messageQueue/threadMessageQueueAuthority";
import {
  readDeviceAccessLevel,
  readDeviceApprovedByPerson,
} from "../persistence/remoteAccessProjection";
import { createThreadMessageQueueAttachments } from "../messageQueue/threadMessageQueueAttachments";
import { createThreadMessageQueueRouteHandler } from "../messageQueue/threadMessageQueueRoutes";
import {
  composerThreadProjectId,
  createComposerPromptAdmission,
} from "../composer/composerPromptAdmission";
import { createThreadWakeupRouteHandler } from "../wakeups/threadWakeupRoutes";
import { scheduleMergeOnHost } from "../wakeups/pullRequestMergeTool";
import { type ThreadWakeupModePort, threadWakeupSender } from "../wakeups/threadWakeupService";
import { startEventLoopLagDetector } from "../eventLoopLag";
import { admittedParentWorkContext } from "../agentRun/agentRunParentContext";
import { readImportedConversationHistoryWithForkAncestors } from "../agentRun/importedConversationHistory";
import { FolderTurnFileObserver } from "../folder/folderTurnFileObserver";
import {
  FolderThreadService,
  FolderThreadServiceError,
  folderTurnFailed,
} from "../folder/folderThreadService";
import { WorkCoordinatorService } from "../folder/workCoordinatorService";
import {
  FolderTurnRuntime,
  folderSessionKey,
  folderSessionTerms,
} from "../folder/folderTurnRuntime";
import { FolderTurnService, wakeupTurnOutcome } from "../folder/folderTurnService";
import { withWorkflowLifecycle } from "../folder/folderThreadWorkflowHook";
import { WorkflowEventStore } from "../folder/workflowEventStore";
import { WorkflowProjection } from "../folder/workflowProjection";
import { WorkflowService } from "../folder/workflowService";
import { resolveBoundThreadWorkingDirectory } from "../threadWorkingDirectoryAuthority";
import { attachWorkRequestRuntime } from "../folder/workRequestRuntime";
import { createPlanProposalTools } from "../plan/planProposalTools";
import { createGoalLoopRouteHandler } from "../goal/goalLoopRoutes";
import { GoalLoopEventStore } from "../goal/goalLoopEventStore";
import { GoalLoopService } from "../goal/goalLoopService";
import { chargeGoalForRound } from "../goal/goalLoopCharge";
import { GoalLoopScheduler } from "../goal/goalLoopScheduler";
import { createGoalLoopWorkRoundRunner } from "../goal/goalLoopWorkRoundRunner";
import { FolderTurnUsageStore } from "../folder/folderTurnUsageStore";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import {
  threadMentionContextResolver,
  sideChatReturnContextResolver,
} from "../folderless/threadMentionService";
import { createFileMentionRouteHandler } from "../fileMentionRoutes";
import { pinFileMentionExtraRoots, pinFileMentionRoot } from "../fileMentionIo";
import { fileMentionContextBlocks, FileMentionService } from "../fileMentionService";
import {
  createThreadExportRouteHandler,
  createThreadHandOffRouteHandler,
} from "../threadExportRoutes";
import type { CanvasCreateResult } from "@octant/contracts/canvas-cards";
import type { CanvasBlock } from "@octant/contracts/canvas";
import { ThreadExportService } from "../threadExportService";
import { threadToolCallRecorders } from "../threadToolCallRecorder";
import {
  listThreadToolCallRecords,
  readThreadToolCallRecords,
} from "../persistence/threadToolCallRecordStore";
import { makeThreadHandOffCompletion } from "../threadHandOffCompletion";
import { ThreadHandOffService, type ThreadHandOffProviderPort } from "../threadHandOffService";
import { createBrowserAppManagedTools } from "../browser/browserAppManagedTools";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";
import {
  continueInThread,
  offeringTurnStanding,
  createSideTaskChildStanding,
  sideTaskChildState,
} from "../sideTasks/sideTaskThreads";
import { createSideTaskTools } from "../sideTasks/sideTaskTools";
import {
  createReportFinishedTool,
  observeFolderFinishedDiff,
} from "../finishedReceipts/finishedReceiptTools";
import { createFolderThreadMentionDirectory } from "../folderless/threadMentionService";
import { createThreadsTools } from "../siblingThreads/siblingThreadTools";
import type { FolderThreadsToolsFor } from "../siblingThreads/threadsToolCaller";
import {
  folderSiblingThreadSource,
  folderSiblingThreadState,
} from "../siblingThreads/folderSiblingThreadSource";
import { createFolderThreadReadPort } from "../siblingThreads/folderThreadReadPort";
import {
  formatPendingQuestionResponse,
  offeredProviderModels,
} from "../siblingThreads/threadLifecycleService";
import { createFolderThreadLifecyclePort } from "../siblingThreads/folderThreadLifecycleService";
import type { ThreadReadToolPort } from "../siblingThreads/threadLifecyclePort";
import {
  createCrossProjectLaunch,
  createCrossProjectLaunchHost,
  type ThreadActionsForOutsideCaller,
  type FolderThreadActionsSlot,
} from "../siblingThreads/crossProjectLaunch";
import {
  hostSiblingThreadSource,
  type HostSiblingThreadsSlot,
} from "../siblingThreads/hostSiblingThreadSource";
import { olderFollowUpSenders } from "../automation/automationMessageSender";
import { createRoutineProposalTools } from "../automation/routineProposalTools";
import {
  createRoutineTools,
  readRoutineRunLevels,
  type RoutineToolPorts,
} from "../automation/routineTools";
import { isRoutineHostScope } from "../routineHostScope";
import {
  createSubmitOutputTools,
  type StructuredOutputStore,
} from "../structuredOutput/structuredOutputService";
import {
  browserTransferLimits,
  chosenAutoReviewer,
  defaultShellSettings,
  effectiveThreadSettleRules,
  enabledModes,
  projectExtraFolderRoots,
  THREAD_MENTION_UNREADABLE_CONTEXT,
  WORK_GOAL_LOOP_CEILING,
  folderlessTurnRunning,
  permissionModeOf,
  permissionModeOfFolderThreadAccess,
  readsAsWorkCoordinator,
  folderProjectNewThreadAccess,
  folderAccessOf,
  folderAccessOfMode,
} from "@octant/domain";
import {
  boardRuntimeActivityFromTurnsAndSignals,
  type WorkBoardRuntimeActivity,
} from "../folder/folderBoardService";
import { createCanvasAgentTools } from "../canvas/canvasAgentTools";
import { createThreadFolderTools } from "../threadFolders/threadFolderTools";
import { createConnectorsAgentTools } from "../extensions/connectorsAgentTools";
import { saveGeneratedImageUnder, writeConfinedNewFileUnder } from "../image/generatedImageSave";
import { hostIconSetsUnder } from "../image/iconSetRenderer";
import { createThreadImageAgentTools } from "../image/imageAgentTools";
import { createThreadVideoAgentTools } from "../video/videoAgentTools";
import type { NarrationForTurn } from "../speech/narrationTool";
import type { TranscriptionForTurn } from "../speech/transcriptionTool";
import { attachedImageSources, workspaceImageSources } from "../image/threadImageSourcePorts";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import { describeTurnImages, type ImageDescriber } from "../harness/imageDescription";
import { lookToolForThread } from "../image/lookTool";
import { prepareProjectTerminalProtections } from "../checkout/projectTerminalProtections";
import { terminalShellFor } from "../checkout/terminalShell";
import type { ProviderRuntimeNetworkPort } from "../network/providerRuntimeNetwork";
import {
  createWorkTerminalTools,
  watchWorkTerminalsLeftBehind,
  workAgentTerminalId,
  type WorkTerminalCeiling,
  type WorkTerminalStart,
} from "../folder/workAgentTerminal";
import { providerTakesFileNatively, supportsConversationInput } from "./conversationInputs";
import { modelLabelOf } from "./imageDescriber";
import { combineAppManagedToolSets } from "../providers/appManagedToolSet";
import { folderVerification, turnVerification } from "../finishedReceipts/turnVerification";
import {
  backgroundSessionIdleLimitMs,
  providerToolCallPauseLimitMs,
  stalledTurnLimitMs,
} from "../providers/turnBudget";
import { withRoutineBrowserProfiles } from "../browser/browserRoutineSessions";
import {
  makeConfiguredAccountSessionCarrier,
  makeConfiguredProviderDriver,
  type ProvidersWiring,
} from "./providers";
import { MAX_JSON_REQUEST_BODY_SIZE, type ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { FoundationsWiring } from "./foundations";
import type { AgentRunsWiring } from "./agentRuns";
import type { IntegrationsWiring } from "./integrations";
import type { ComputerUseWiring } from "./computerUse";
import type { WorkspaceWiring } from "./workspace";
import type { CheckoutThreadWiring } from "./checkoutThreads";
import type { BrowserWiring } from "./browser";
import type { CheckoutRuntimeWiring } from "./checkoutRuntime";
import type { HarnessWiring } from "./harness";
import { queueRestartContinuation } from "../harness/restartContinuation";
import type { FolderlessThreadWiring } from "./folderlessThreads";
import type { CanvasWiring } from "./canvas";
import type { HarnessStateWiring } from "./harnessState";
import type { WorkRequestStateWiring } from "./workRequestState";
import { folderTurnToolLevel } from "../folder/folderTurnToolLevel";

import type { ProjectHookService } from "../projectHooks/projectHookService";
import type { ThreadRuntimeScratch } from "../providers/providerRuntimeScratch";

export type FolderThreadDependencies = Pick<ServerStart, "persistence"> & {
  readonly storage?: StorageToolPort & Pick<StorageService, "releaseQueuedLinks">;
  readonly resolveDocumentAgentBinding?: ResolveDocumentAgentBinding;
  /** Each thread's durable folder for its runtime's own scratch. */
  readonly threadRuntimeScratch: ThreadRuntimeScratch;
  /** The network a chosen sandbox policy routes a terminal through. */
  readonly providerRuntimeNetwork?: ProviderRuntimeNetworkPort;
  /** Sees images; absent on a host started without one. */
  readonly imageDescriber?: ImageDescriber;
  readonly narrationForTurn: NarrationForTurn;
  readonly transcriptionForTurn: TranscriptionForTurn;
  readonly threadSecretFacts: ThreadSecretTurnFacts;
  readonly projectHooks: ProjectHookService;
  readonly hostSiblingThreadsSlot?: HostSiblingThreadsSlot;
  /** Paged reads of the checkout threads a folder turn may read whole. */
  readonly checkoutThreadReads?: ThreadReadToolPort;
  /** Filled here once Work has wired, for checkout turns acting on folder threads. */
  readonly folderThreadActionsSlot?: FolderThreadActionsSlot;
  /** Filled once the workflow engine attaches, for a folder turn's `octant_workflows`. */
  readonly scriptedWorkflowToolsSlot?: { current?: ScriptedWorkflowToolSource };
  /** Code's thread actions for a folder turn acting on a checkout thread in another Project. */
  readonly checkoutThreadActionsFor?: ThreadActionsForOutsideCaller;
  /** Where a checkout thread launched from a folder turn keeps its structured result. */
  readonly structuredOutputs?: StructuredOutputStore;
  /** Optional opt-in thread folder service for Work agent proposals. */
  readonly threadFolderService?: WorkspaceWiring["threadFolderService"];
} & Pick<
    AuthorityWiring,
    | "agentRunPersistence"
    | "automationEventStore"
    | "browserCaptures"
    | "browserModelBindings"
    | "codeSessionAuthority"
    | "imageGenerationOffers"
    | "videoOffers"
    | "isPairedDeviceScope"
    | "isRestrictedDeviceScope"
    | "codeActiveTurns"
    | "liveTurns"
    | "onWindowRevoked"
    | "routineProposalService"
    | "windowAuthorityStore"
    | "personMemoryAccess"
    | "octantInstructions"
    | "machineChangeFeed"
  > &
  Pick<
    AgentRunsWiring,
    | "agentRunOrchestration"
    | "agentsManagedToolsFor"
    | "externalContentIngestionStore"
    | "managedWorktreeReceipts"
    | "managedWorktreeSetReceipts"
    | "runtimeOutsideContentMarks"
    | "sideTasks"
    | "sideTaskReportAdmission"
    | "helperQuestions"
    | "threadUnfinishedWork"
    | "threadUnfinishedWorkHost"
    | "finishedReceipts"
    | "threadFollowUpSuggestions"
    | "spendCeiling"
    | "threadAwaitsHarnessApproval"
    | "nativeHarnessRoutingStore"
  > &
  Pick<
    HarnessStateWiring,
    | "threadAwaitsHarnessQuestion"
    | "nativeHarnessApprovals"
    | "nativeHarnessSessions"
    | "serverAttachmentCleanup"
    | "serverConnection"
    | "serverProjectStore"
  > &
  Pick<
    WorkRequestStateWiring,
    | "declineReasonHolder"
    | "runningFolderTurns"
    | "workLevelChangeHolder"
    | "workRequestRuntime"
    | "workRequestService"
  > &
  Pick<
    IntegrationsWiring,
    | "agentMessageService"
    | "consumeCreateFromIssueFramed"
    | "githubIssueContextService"
    | "linearIssueContextService"
    | "peekCreateFromIssueFramed"
    | "siblingThreadsService"
    | "terminalSessionImports"
    | "threadOutsideContentMarks"
  > &
  Pick<ComputerUseWiring, "computerToolsFor" | "computerUseTools" | "threadDesktopDestination"> &
  Pick<
    WorkspaceWiring,
    | "authorizeGoalLoopThread"
    | "authorizeFolderThreadForWindow"
    | "contextHarness"
    | "gitObservationPort"
    | "goalService"
    | "keptImageChoices"
    | "keptVideoChoices"
    | "planService"
    | "projectMemoryAccess"
    | "projectService"
    | "workProjectStatusFiles"
    | "workProjectStatusReader"
  > &
  Pick<
    CheckoutThreadWiring,
    | "canAccessCheckoutProject"
    | "checkoutAttachments"
    | "codeProjectAccess"
    | "codeWorkingDirectoryProbePath"
    | "roots"
    | "folderAttachments"
  > &
  Pick<
    ProvidersWiring,
    | "folderlessAttachmentStore"
    | "connectorHistory"
    | "connectorAppNoteOff"
    | "configuredDriverOptions"
    | "imageJobService"
    | "videoJobService"
    | "probeProviderForThreads"
    | "refreshStandaloneSkills"
    | "verifyModelToolsOnFirstUse"
    | "resolveSelectedExtensions"
    | "pinnedExtensionIds"
    | "suppressedExtensionIds"
    | "readThreadMcpDiagnostics"
    | "connectorOfferProposals"
    | "newThreadOfferIds"
  > &
  Pick<
    BrowserWiring,
    | "routineBrowserTools"
    | "browserAutomationService"
    | "browserFlows"
    | "browserToolApprovalService"
    | "productFeedbackService"
    | "resolveFeedbackThread"
    | "windowHoldsProject"
  > &
  Pick<
    CheckoutRuntimeWiring,
    "codeOperationRuntime" | "checkoutThreadService" | "routeCheckoutThreadService"
  > &
  Pick<
    HarnessWiring,
    | "runtimeForgeChanges"
    | "followUpCreation"
    | "restartContinuation"
    | "nativeHarnessComposition"
    | "nativeHarnessHooks"
    | "onHarnessPausedByPerson"
    | "shieldServerStore"
    | "sideTaskHost"
  > &
  Pick<
    FolderlessThreadWiring,
    "folderlessThreadService" | "guardFolderlessAttachmentPurge" | "threadMentionService"
  > &
  Pick<CanvasWiring, "canvasAgentToolPort" | "canvasService" | "resolveCanvasWorkspace"> &
  Pick<
    FoundationsWiring,
    | "conversationInputTransfer"
    | "browserAuthority"
    | "codeBoardEventStore"
    | "codeRepository"
    | "externalLinkedWorktrees"
    | "isProjectPolicyTargetAllowed"
    | "providerRuntimeRegistry"
    | "workArtifactProjection"
    | "workCoordinatorProjection"
    | "folderThreadProjection"
    | "folderTurnProjection"
    | "resolveThreadStrict"
    | "threadWakeups"
    | "usageLimitHandoffContinuation"
  > & {
    /** Earliest wait time per folder thread across all wait sources, for the sidebar. */
    readonly threadsWaitingSince?: (
      threadIds?: ReadonlyArray<string>,
    ) => ReadonlyMap<string, string>;
    readonly credentialRequests?: CredentialRequests;
    readonly credentialOperations?: () => ReadonlyArray<CredentialOperation>;
    readonly credentialScopeCurrent?: (windowId: WindowId) => boolean;
    /** Inline HTML visual preview and render tool for one folder turn. */
    readonly htmlVisualToolsFor?: (input: {
      readonly windowId: WindowId;
      readonly turnId: string;
      readonly threadId: string;
      readonly projectId: string;
      readonly workspaceRoot?: string;
      readonly fullAccess: () => boolean;
      readonly previewLead?: Pick<Thread, "providerInstanceId" | "modelId">;
      readonly allowed?: () => boolean;
      /** Whether whoever started the turn is still here to read files for a page. */
      readonly attended?: () => boolean;
    }) => AppManagedToolSet | undefined;
  };

export function wireFolderThreads(deps: FolderThreadDependencies) {
  // Where each folder thread's agent shell was started, so a later turn in
  // another folder ends it instead of reusing it.
  const workTerminalFolders = new Map<string, WorkTerminalStart>();
  const imageDescriber = deps.imageDescriber;
  const {
    threadSecretFacts,
    resolveThreadStrict,
    conversationInputTransfer,
    agentRunPersistence,
    agentsManagedToolsFor,
    authorizeGoalLoopThread,
    authorizeFolderThreadForWindow,
    automationEventStore,
    browserAuthority,
    routineBrowserTools,
    browserAutomationService,
    browserCaptures,
    browserModelBindings,
    browserFlows,
    browserToolApprovalService,
    productFeedbackService,
    resolveFeedbackThread,
    canAccessCheckoutProject,
    codeProjectAccess,
    isPairedDeviceScope,
    isRestrictedDeviceScope,
    canvasAgentToolPort,
    canvasService,
    folderlessAttachmentStore,
    folderlessThreadService,
    guardFolderlessAttachmentPurge,
    checkoutAttachments,
    codeBoardEventStore,
    codeRepository,
    checkoutThreadService,
    codeSessionAuthority,
    codeWorkingDirectoryProbePath,
    computerToolsFor,
    threadDesktopDestination,
    configuredDriverOptions,
    consumeCreateFromIssueFramed,
    contextHarness,
    externalContentIngestionStore,
    externalLinkedWorktrees,
    agentRunOrchestration,
    followUpCreation,
    restartContinuation,
    githubIssueContextService,
    goalService,
    imageGenerationOffers,
    videoOffers,
    imageJobService,
    videoJobService,
    linearIssueContextService,
    codeActiveTurns,
    liveTurns,
    managedWorktreeReceipts,
    managedWorktreeSetReceipts,
    terminalSessionImports,
    nativeHarnessComposition,
    serverAttachmentCleanup,
    serverConnection,
    serverProjectStore,
    shieldServerStore,
    nativeHarnessHooks,
    nativeHarnessSessions,
    onHarnessPausedByPerson,
    onWindowRevoked,
    peekCreateFromIssueFramed,
    persistence,
    probeProviderForThreads,
    projectService,
    providerRuntimeRegistry,
    refreshStandaloneSkills,
    resolveCanvasWorkspace,
    resolveSelectedExtensions,
    pinnedExtensionIds,
    suppressedExtensionIds,
    readThreadMcpDiagnostics,
    connectorOfferProposals,
    roots,
    routeCheckoutThreadService,
    runningFolderTurns,
    runtimeOutsideContentMarks,
    runtimeForgeChanges,
    sideTaskHost,
    routineProposalService,
    sideTasks,
    sideTaskReportAdmission,
    helperQuestions,
    threadUnfinishedWork,
    threadUnfinishedWorkHost,
    finishedReceipts,
    threadFollowUpSuggestions,
    gitObservationPort,
    nativeHarnessApprovals,
    siblingThreadsService,
    agentMessageService,
    spendCeiling,
    threadAwaitsHarnessApproval,
    threadAwaitsHarnessQuestion,
    threadMentionService,
    threadOutsideContentMarks,
    windowAuthorityStore,
    windowHoldsProject,
    threadWakeups,
    usageLimitHandoffContinuation,
    workArtifactProjection,
    workCoordinatorProjection,
    folderAttachments,
    workProjectStatusFiles,
    workProjectStatusReader,
    workLevelChangeHolder,
    declineReasonHolder,
    workRequestRuntime,
    workRequestService,
    planService,
    folderThreadProjection,
    folderTurnProjection,
    personMemoryAccess,
    octantInstructions,
    keptImageChoices,
    keptVideoChoices,
    projectMemoryAccess,
    machineChangeFeed,
  } = deps;
  // A leading `/doc`, `/sheet`, `/deck` or `/design` is Octant's: a turn or a
  // queued message carries the request it stands for, and a bare one that
  // opens the thread's own artifact is refused, whoever sent it.
  const admitComposerPrompt = createComposerPromptAdmission({
    canvases: persistence.canvasProjection,
    threadProjectId: composerThreadProjectId({
      [THREAD_ROUTE.text]: (threadId) =>
        persistence.readThreadWithoutFolder(decodeThreadId(threadId)),
      [THREAD_ROUTE.folder]: (threadId) => folderThreadProjection.read(decodeThreadId(threadId)),
      [THREAD_ROUTE.checkout]: (threadId) =>
        persistence.readThreadWithCheckout(decodeThreadId(threadId)),
    }),
  });
  return Effect.gen(function* () {
    // A Work session whose runtime keeps background work (a dev server, a
    // watch) outlives its turn as a Code session does; a turn the runtime
    // starts by itself later is opened through the thread's ordinary
    // admission, below, once the turn service exists.
    let startFolderRuntimeTurn: RuntimeTurnStarter = () =>
      Promise.resolve({
        status: "refused",
        message: "This host cannot start a turn in this thread.",
      });
    // The live tasks each thread's kept session runs, kept by the host so the
    // thread's next turn after a restart hears which ones it cut off. Rows
    // the last run left are marked cut off before this run records any.
    const restartCutOffWorkTasks = createRestartCutOffTasks(
      persistence.connection,
      THREAD_ROUTE.folder,
      () => new Date().toISOString(),
    );
    restartCutOffWorkTasks.markCutOffAtStart();
    const outlivingFolderSessions = new OutlivingSessions({
      idleLimitMs: () =>
        backgroundSessionIdleLimitMs(
          persistence.readShellSettings()?.settings ?? defaultShellSettings(),
        ),
      startRuntimeTurn: (key) => startFolderRuntimeTurn(key),
      currentTerms: (key) => {
        if (!key.startsWith(THREAD_PROTOCOL.folderSessionPrefix)) return undefined;
        try {
          const thread = folderThreadProjection.read(
            decodeThreadId(key.slice(THREAD_PROTOCOL.folderSessionPrefix.length)),
          );
          return thread === undefined
            ? undefined
            : folderSessionTerms(thread, persistence.readProject(thread.projectId));
        } catch {
          return undefined;
        }
      },
      launchCredentials: (key, posture) => {
        let driverKind: string | undefined;
        try {
          const thread = folderThreadProjection.read(
            decodeThreadId(key.slice(THREAD_PROTOCOL.folderSessionPrefix.length)),
          );
          driverKind =
            thread === undefined
              ? undefined
              : persistence.readProviderInstance(thread.providerInstanceId)?.driverKind;
        } catch {
          driverKind = undefined;
        }
        return launchCredentialsKey(persistence.readShellSettings()?.settings, driverKind, posture);
      },
      onChanged: (key) => {
        if (key.startsWith(THREAD_PROTOCOL.folderSessionPrefix)) {
          try {
            restartCutOffWorkTasks.record(
              key.slice(THREAD_PROTOCOL.folderSessionPrefix.length),
              outlivingFolderSessions.liveTasks(key),
            );
          } catch (error) {
            // A lost row only loses the note a restart would leave.
            console.error("[live tasks] A thread's live tasks were not recorded.", error);
          }
        }
        machineChangeFeed.publish(["thread-follow-ups", THREAD_NAVIGATION_TOPIC.folder]);
      },
      onError: (message, error) => console.error(`[live tasks] ${message}`, error),
    });
    // Every change to a folder thread or its Project passes through the journal
    // (its level, provider or model, its folder, a move, an archive, a Done
    // mark, a deletion; the Project's relink, archive or extra folders), so a
    // kept session started on terms the thread no longer has is stopped here
    // rather than from each command's path, judged from the committed change
    // rather than the Work projection it has not reached yet.
    const unsubscribeKeptWorkSessionTerms = persistence.journal.subscribeCommitted((append) => {
      void stopKeptSessionsOfChangedFolderThreads(append, {
        keeper: outlivingFolderSessions,
        readThread: (threadId) => folderThreadProjection.read(threadId),
        readProject: (projectId) => persistence.readProject(projectId),
      }).catch((error: unknown) =>
        console.error("[live tasks] A changed thread's session did not stop.", error),
      );
      if (append.events.some((event) => event.eventName === "shell.settings-replaced")) {
        void outlivingFolderSessions
          .stopSessionsWithChangedCredentials()
          .catch((error: unknown) =>
            console.error("[live tasks] A session with changed credentials did not stop.", error),
          );
      }
    });
    // Where each folder thread's latest turn event sits in the journal, for the
    // read position clients compare with. Turns are written from several
    // places (a person's send, a routine, a usage-limit resume, a fork), so the
    // committed append is the one place that sees them all.
    const unsubscribeFolderThreadActivity = persistence.journal.subscribeCommitted((append) => {
      for (const event of append.events) {
        if (event.aggregateType !== THREAD_PROTOCOL.folderTurn) continue;
        const payload = event.payload as {
          readonly threadId?: unknown;
          readonly requestId?: unknown;
        };
        if (typeof payload.threadId === "string") {
          folderTurnProjection.noteActivity(
            payload.threadId,
            event.globalSequence,
            typeof payload.requestId === "string" ? payload.requestId : undefined,
          );
        }
      }
    });
    // The ceiling a folder thread holds now: its Strict value, and the level its
    // running turn holds, or its own between turns.
    const folderThreadCeilingNow = (threadId: string): WorkTerminalCeiling | undefined => {
      try {
        const thread = folderThreadProjection.read(decodeThreadId(threadId));
        if (thread === undefined || threadMoveHeld(persistence.journal, threadId)) return undefined;
        return {
          strict: resolveThreadStrict(threadId),
          executionPolicy: folderAccessOf(runningFolderTurns.get(threadId)?.access ?? thread.access)
            .executionPolicy,
        };
      } catch {
        return undefined;
      }
    };
    // The folder a folder thread works in now: undefined once it is archived,
    // deleted, or its Project no longer binds it as it did.
    const folderThreadFolderNow = async (threadId: ThreadId) => {
      const thread = folderThreadProjection.read(threadId);
      if (thread?.lifecycle !== "active") return undefined;
      const project = persistence.readProject(thread.projectId);
      if (
        project?.type !== THREAD_ROUTE.folder ||
        project.lifecycle !== "active" ||
        project.bindingHistory.at(-1)?.revisionId !== thread.bindingRevisionId
      )
        return undefined;
      const selected = approvedWorkingFolderRoot(project, thread.workingFolderId);
      if (selected === undefined) return undefined;
      return resolveBoundThreadWorkingDirectory(
        selected,
        thread.workingDirectory ?? decodeThreadWorkingDirectory("."),
      ).catch(() => undefined);
    };
    // A folder thread's agent shell ends as the change that leaves it behind is
    // committed (an archive, a deletion, a move to another folder, the
    // Project's relink or archive, or a narrower level or Strict), not at the
    // agent's next terminal call.
    const unsubscribeWorkTerminalFolders = watchWorkTerminalsLeftBehind({
      subscribeCommitted: (listener) => persistence.journal.subscribeCommitted(listener),
      started: workTerminalFolders,
      ceilingNow: (threadId) => folderThreadCeilingNow(threadId),
      folderNow: async (threadId) => {
        try {
          return await folderThreadFolderNow(decodeThreadId(threadId));
        } catch {
          return undefined;
        }
      },
      terminate: async (threadId) => {
        await deps.codeOperationRuntime?.terminals
          ?.terminate(workAgentTerminalId(threadId))
          .catch(() => undefined);
      },
      onError: (error) => console.error("[work terminal] A shell left behind did not stop.", error),
    });
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        unsubscribeWorkTerminalFolders();
        unsubscribeKeptWorkSessionTerms();
        unsubscribeFolderThreadActivity();
        // A quit leaves the rows as a crash would; the next start marks them.
        restartCutOffWorkTasks.holdForShutdown();
        await outlivingFolderSessions.close();
      }),
    );
    const folderTurnUsageStore = new FolderTurnUsageStore();
    // The navigation poll runs about once a second while a date in STATUS.md
    // moves at day granularity, so each Project's file is re-read at most this
    // often; the inbox reminder freshens within the same window.
    const workDueReminderCache = new Map<
      string,
      { readonly at: number; readonly item: WorkStatusDatedItem | undefined }
    >();
    const projectDueReminder = async (
      projectId: ProjectId,
      canonicalRoot: string,
    ): Promise<WorkStatusDatedItem | undefined> => {
      const key = String(projectId);
      const cached = workDueReminderCache.get(key);
      const now = Date.now();
      if (cached !== undefined && now - cached.at < 30_000) return cached.item;
      const item = await workProjectStatusReader.dueReminder(projectId, canonicalRoot);
      workDueReminderCache.set(key, { at: now, item });
      return item;
    };
    const observeFolderThreadRuntime = (
      threadId: ThreadId,
      latestTurn = folderTurnProjection.latestForThread(threadId),
      projectId = folderThreadProjection.read(threadId)?.projectId,
    ): WorkBoardRuntimeActivity => {
      const pendingRequest = projectId
        ? workRequestService.listPending(projectId, threadId).at(0)
        : undefined;
      const { childActive, childWaiting } = persistence.agentRunProjection.childActivity(
        threadId,
        agentRunOrchestration.waitsOnItsOwn(),
      );
      return boardRuntimeActivityFromTurnsAndSignals({
        turns: latestTurn === undefined ? [] : [latestTurn],
        pendingRequest: pendingRequest !== undefined,
        ...(pendingRequest === undefined ? {} : { pendingRequestKind: pendingRequest.detail.kind }),
        leadApprovalWaiting: threadAwaitsHarnessApproval(String(threadId)),
        leadQuestionWaiting: threadAwaitsHarnessQuestion(String(threadId)),
        childActive,
        childWaiting,
      });
    };
    const folderThreadService = new FolderThreadService({
      newThreadOfferIds: deps.newThreadOfferIds,
      moveHeld: (id) => threadMoveHeld(persistence.journal, id),
      helperModelRolesSetUp: () =>
        helperModelRolesSetUp(deps.nativeHarnessRoutingStore.host().configuration),
      workflowOwnerOfTurn: (threadId, turnId) => {
        const owner = scriptedWorkflowTurnOwner(
          persistence.scriptedWorkflowProjection,
          { mode: THREAD_ROUTE.folder, turnId },
          threadId,
        );
        return owner.status === "owned" ? owner.workflow : undefined;
      },
      readLatestFinishedReceipt: (threadId) => finishedReceipts.latest(threadId),
      putAwayWhenDone: () =>
        effectiveThreadSettleRules(
          persistence.readShellSettings()?.settings ?? defaultShellSettings(),
        ).markedDone,
      unfinishedWork: threadUnfinishedWork,
      openFollowUps: (threadId) => threadFollowUpSuggestions.holdsSettle(threadId),
      ...(deps.threadsWaitingSince === undefined
        ? {}
        : { threadsWaitingSince: deps.threadsWaitingSince }),
      runningSubagentCounts: () => persistence.agentRunProjection.runningCountsByParent(),
      coordinatorThreadIds: () => workCoordinatorProjection.designatedThreadIds(),
      readWorkerTitlePolicy: () => {
        const settings = persistence.readCheckoutSettings()?.settings;
        const byProject = settings?.coordinatorWorkerListingByProject as
          | Readonly<
              Record<string, { readonly sidebar?: boolean; readonly board?: boolean } | undefined>
            >
          | undefined;
        const globalListing = settings?.coordinatorWorkerListing;
        return (projectId) => {
          const listing = byProject?.[String(projectId)] ?? globalListing;
          return listing?.sidebar === true;
        };
      },
      runningTerminalCounts: () => {
        const counts = new Map<string, number>();
        const terminals = deps.codeOperationRuntime?.terminals;
        if (terminals === undefined) return counts;
        for (const threadId of workTerminalFolders.keys()) {
          try {
            if (terminals.attach(workAgentTerminalId(threadId)).status === "running") {
              counts.set(threadId, 1);
            }
          } catch {
            // The shell exited or was never attached on this host.
          }
        }
        return counts;
      },
      persistence,
      recordExternalContentIngestion: (input) => externalContentIngestionStore.record(input),
      projects: projectService,
      projection: folderThreadProjection,
      turnProjection: folderTurnProjection,
      isMarked: (threadId) =>
        readThreadExternalContentTaint(persistence.connection, String(threadId))
          .externalContentIngested,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      workingDirectories: { resolve: resolveBoundThreadWorkingDirectory },
      onWorkingDirectoryChanged: async () => refreshStandaloneSkills(),
      probeProvider: probeProviderForThreads,
      verifyModelToolsOnFirstUse: deps.verifyModelToolsOnFirstUse,
      observeRuntime: (threadId, latestTurn, projectId) => {
        const activity = observeFolderThreadRuntime(threadId, latestTurn, projectId);
        const live = liveTurns.read(String(threadId));
        return live === undefined ? activity : { ...activity, ...live };
      },
      projectDueReminder,
      readProviderModel: (providerInstanceId, modelId) =>
        persistence
          .readProviderCatalog?.(providerInstanceId)
          ?.models.find((model) => String(model.id) === String(modelId)),
      issueContext: githubIssueContextService,
      linearIssueContext: linearIssueContextService,
      terminalSessions: terminalSessionImports,
      serverProjects: {
        bindingRevisionId: (projectId) => {
          const project = serverProjectStore.workProject(String(projectId));
          return project === undefined ? undefined : serverWorkBindingRevisionId(project);
        },
        holdsThread: (thread) => serverWorkProjectOf(serverProjectStore, thread) !== undefined,
      },
    });
    // Hosts composed after Work (delegation to another computer) learn that a
    // person stopped a thread's turn through this, not through the service.
    const turnCancelledListeners = new Set<(threadId: ThreadId) => void>();
    const onFolderTurnCancelled = (listener: (threadId: ThreadId) => void): void => {
      turnCancelledListeners.add(listener);
    };
    // The Work `#thread` mention read, which a folder turn's threads tool reads
    // through, so an agent reads exactly what its window could mention. The
    // turn service is declared just below; the directory only calls it per
    // request, never at construction.
    const folderThreadMentions = createFolderThreadMentionDirectory({
      bootstrap: (windowId) => folderThreadService.bootstrap(windowId),
      transcript: async (windowId, threadId) => ({
        turns: await folderTurnService.turns(windowId, threadId),
      }),
      projectLabel: (projectId) => persistence.readProject(projectId as ProjectId)?.name,
    });
    // Search and paged reads of folder threads for the threads tool, from Work
    // and checkout turns alike. A paged read reaches every turn, and its activity
    // view each tool call's kept input and output.
    const folderThreadReads = createFolderThreadReadPort({
      listThreads: () => folderThreadProjection.list(),
      readThread: (threadId) => folderThreadProjection.read(threadId),
      turns: async (windowId, threadId) => await folderTurnService.turns(windowId, threadId),
      toolCallRecords: (threadId, requestId) =>
        readThreadToolCallRecords(persistence.connection, {
          mode: THREAD_ROUTE.folder,
          threadId: String(threadId),
          turnId: requestId,
        }),
    });

    // The thread actions a folder turn takes on folder threads of its own
    // Project, through Work's own commands as the turn's window: every
    // running turn outside Plan gets them, a routine run and a message wake
    // included. The tool refuses Plan and a restricted paired device's turn;
    // this port asks under Strict and for a launch above the caller's level.
    const decodeSanitizedAnswer = Schema.decodeUnknownSync(WorkRequestSanitizedText);
    const decodeEventActor = Schema.decodeUnknownSync(EventActor);
    // The card an action asks under Strict, or a launch above its caller's
    // level, shows on the calling folder thread.
    const askOnFolderThread =
      (thread: ThreadWithFolderGrant) => async (summary: string, signal?: AbortSignal) => {
        const outcome = await nativeHarnessApprovals.ask({
          threadId: String(thread.id),
          mode: THREAD_ROUTE.folder,
          projectId: thread.projectId,
          lead: {
            hostId: LOCAL_HOST_ID,
            providerInstanceId: thread.providerInstanceId,
            modelId: thread.modelId,
          },
          toolName: "provider-action",
          summary,
          approvalClass: "threads.manage",
          singleUse: true,
          ...(signal === undefined ? {} : { signal }),
        });
        return outcome === "too-many-waiting" ? "denied" : outcome;
      };
    /** Each provider instance and the models it lists now, which a launch pairs a model from. */
    const providerModelsNow = () =>
      offeredProviderModels(persistence.readProviderInstances(), (instanceId) =>
        providerRuntimeRegistry.observedState(instanceId),
      );
    /**
     * The folder thread actions for one turn: a folder turn's own, or a Code
     * turn's acting on a folder thread in another Project (`outsideCaller`).
     */
    const folderThreadActionsFor = (input: {
      readonly windowId: WindowId;
      readonly callerProviderInstanceId: ProviderInstanceId;
      readonly askApproval: (
        summary: string,
        signal?: AbortSignal,
      ) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">;
      readonly outsideCaller?: { readonly threadId: string; readonly projectId: string };
      /** The launching caller's level, where it is not its folder thread's own running turn's: a helper's. */
      readonly callerAccess?: () => FolderThreadAccess;
    }) => {
      const readThread = (threadId: ThreadId) => {
        try {
          return folderThreadProjection.read(threadId);
        } catch {
          return undefined;
        }
      };
      const turnsOf = (threadId: ThreadId) => folderTurnProjection.listForThread(threadId);
      return createFolderThreadLifecyclePort({
        uuid: randomUUID,
        clock: () => new Date().toISOString(),
        reads: folderThreadReads,
        readThread,
        accessOf: (thread) =>
          input.callerAccess?.() ??
          folderTurnService.runningTurnAccess(String(thread.id)) ??
          thread.access,
        executeThreadCommand: async (windowId, command, context) => {
          await folderThreadServiceWithWorkflows.execute(
            windowId,
            command,
            context?.settledBy === undefined ? undefined : { settledBy: context.settledBy },
          );
        },
        createThread: async (windowId, thread) => {
          const project = persistence.readProject(thread.projectId);
          const binding =
            project?.type === THREAD_ROUTE.folder ? project.bindingHistory.at(-1) : undefined;
          if (binding === undefined) return false;
          const created = await folderThreadServiceWithWorkflows.execute(windowId, {
            kind: THREAD_COMMAND.folder.create,
            threadId: thread.threadId,
            projectId: thread.projectId,
            title: thread.title,
            access: thread.access,
            providerInstanceId: thread.providerInstanceId,
            modelId: thread.modelId,
            ...(thread.modelOptionValues === undefined
              ? {}
              : { modelOptionValues: thread.modelOptionValues }),
            hostId: LOCAL_HOST_ID,
            bindingRevisionId: binding.revisionId,
          });
          return "kind" in created && created.kind === "thread-created";
        },
        readModelOptions: (providerInstanceId, modelId) =>
          providerRuntimeRegistry
            .observedState(providerInstanceId)
            ?.models.find((model) => String(model.id) === String(modelId))?.options,
        startTurn: async (windowId, turn) => {
          const thread = readThread(turn.threadId);
          if (thread === undefined || thread.bindingRevisionId === undefined) return "refused";
          if (
            folderTurnService.isTurnActive(thread.id) ||
            folderTurnService.isTurnStarting(thread.id)
          )
            return "busy";
          const result = await folderTurnService.startFirstTurn(
            windowId,
            {
              kind: THREAD_COMMAND.folder.startTurn,
              requestId: decodeFolderTurnRequestId(randomUUID()),
              threadId: thread.id,
              turnId: decodeFolderTurnId(randomUUID()),
              prompt: turn.prompt,
              ...(turn.attachmentIds === undefined || turn.attachmentIds.length === 0
                ? {}
                : { attachmentIds: turn.attachmentIds.map((id) => decodeFolderAttachmentId(id)) }),
              // The thread's own folder, as the composer and the queue send it.
              authority: {
                hostId: LOCAL_HOST_ID,
                projectId: thread.projectId,
                bindingRevisionId: thread.bindingRevisionId,
                workingDirectory: thread.workingDirectory ?? ".",
                ...(thread.workingFolderId === undefined
                  ? {}
                  : { workingFolderId: thread.workingFolderId }),
                confinementPosture: "project-root-confined",
                providerInstanceId: thread.providerInstanceId,
                modelId: thread.modelId,
              },
            },
            turn.sender === undefined ? undefined : { sender: turn.sender },
          );
          return result.kind === "accepted" ? "started" : "refused";
        },
        cancelRunningTurn: async (windowId, threadId) => {
          let cancelled = false;
          for (const turn of turnsOf(threadId)) {
            if (
              turn.status === "completed" ||
              turn.status === "cancelled" ||
              turn.status === "failed"
            )
              continue;
            await folderTurnService.cancelFirstTurn(windowId, {
              kind: THREAD_COMMAND.folder.cancelTurn,
              requestId: turn.requestId,
              threadId: turn.threadId,
              turnId: turn.turnId,
            });
            cancelled = true;
          }
          return cancelled ? "cancelled" : "idle";
        },
        forkPoint: (threadId, requested) => {
          const completed = turnsOf(threadId).filter((turn) => turn.status === "completed");
          const point =
            requested === undefined
              ? completed.at(-1)
              : completed.find((turn) => String(turn.requestId) === requested);
          return point?.requestId;
        },
        queue: {
          read: async (scope) => {
            const read = await threadMessageQueue.read(input.windowId, scope);
            if (read.status !== "ready") throw new Error(`Queue read refused: ${read.reason}`);
            return read.snapshot;
          },
          execute: async (command, sender) =>
            await threadMessageQueue.execute(input.windowId, command, sender),
        },
        questions: {
          list: (threadId) => {
            const thread = readThread(threadId);
            if (thread === undefined) return [];
            return workRequestService.listForThread(thread.projectId, threadId).flatMap((request) =>
              request.status === "pending" && request.detail.kind === "user-input"
                ? [
                    {
                      requestId: String(request.requestId),
                      text: request.detail.prompt,
                      requestedAt: request.requestedAt,
                      secret: request.detail.secret === true,
                      ...(request.detail.questionnaire === undefined
                        ? {}
                        : { questionnaire: request.detail.questionnaire }),
                    },
                  ]
                : [],
            );
          },
          answer: async (windowId, answer) => {
            // The window the turn runs as must reach the thread it answers on,
            // as the person's own answer must.
            try {
              await folderTurnService.turns(windowId, answer.threadId);
            } catch {
              return { status: "refused", message: "That question is no longer pending." };
            }
            const thread = readThread(answer.threadId);
            const request =
              thread === undefined
                ? undefined
                : workRequestService
                    .listForThread(thread.projectId, answer.threadId)
                    .find((entry) => String(entry.requestId) === answer.requestId);
            if (request === undefined || request.detail.kind !== "user-input") {
              return { status: "refused", message: "That question is no longer pending." };
            }
            const text = formatPendingQuestionResponse(request.detail, answer.answers);
            let reply: WorkRequestResolution;
            try {
              reply = {
                kind: "user-input",
                answer:
                  request.detail.questionnaire === undefined
                    ? decodeSanitizedAnswer(text)
                    : decodeWorkQuestionnaireResponse(JSON.parse(text)),
              };
            } catch {
              return {
                status: "refused",
                message:
                  "The answer is not one this question takes: plain text without paths or links, or its listed choices.",
              };
            }
            const caller = readThread(answer.callerThreadId);
            const resolved = await workRequestService.resolve(
              {
                kind: "resolve-work-request",
                requestId: request.requestId,
                expectedVersion: request.version,
                resolution: reply,
              },
              decodeEventActor({
                kind: "agent",
                actorId: randomUUID(),
                providerInstanceId: String(
                  caller?.providerInstanceId ?? input.callerProviderInstanceId,
                ),
                threadId: String(answer.callerThreadId),
              }),
            );
            return resolved.status === "ok"
              ? { status: "answered" }
              : { status: "refused", message: resolved.failure.message };
          },
        },
        // A regenerated title is one automatic-model call on the thread's
        // first message, billed as its first title is.
        regenerateTitle: async (_windowId, thread) => {
          const first = turnsOf(thread.id)[0];
          return first === undefined
            ? undefined
            : await nativeHarnessHooks.titleFirstTurn.regenerate(
                THREAD_ROUTE.folder,
                String(thread.id),
                first.prompt,
              );
        },
        // The folder the caller works in now, as its turn resolves it: an
        // approved working folder and the thread's directory below it.
        readFolder: async (thread) => await folderThreadFolderNow(thread.id),
        providerModels: providerModelsNow,
        stageAttachment: async (windowId, file) => {
          const staged = await folderTurnService.stageAttachment(windowId, {
            threadId: file.threadId,
            attachmentId: decodeFolderAttachmentId(randomUUID()),
            displayName: file.displayName,
            mediaType: decodeFolderAttachmentMediaType(file.mediaType),
            bytes: file.bytes,
          });
          return String(staged.attachmentId);
        },
        discardAttachment: async (windowId, threadId, attachmentId) =>
          await folderTurnService.discardAttachment(
            windowId,
            threadId,
            decodeFolderAttachmentId(attachmentId),
          ),
        recordExternalContentIngestion: (mark) => externalContentIngestionStore.record(mark),
        askApproval: async (_callerThreadId, summary, signal) =>
          await input.askApproval(summary, signal),
        ...(input.outsideCaller === undefined ? {} : { outsideCaller: input.outsideCaller }),
      });
    };

    const feedbackTurns = createProductFeedbackTurnPort({ service: productFeedbackService });
    // A folder turn's routine tools, local or on a server: they act on this
    // host's routine records alone, never on a folder.
    const routineToolsForFolderTurn = (input: {
      readonly windowId: WindowId;
      readonly thread: ThreadWithFolderGrant;
      readonly routineRun?: AutomationRunReference;
      /** The running turn, on this host only; a server Project's turn has none here. */
      readonly turnId?: unknown;
    }) => {
      const routineTurn = {
        windowId: input.windowId,
        thread: {
          id: String(input.thread.id),
          mode: THREAD_ROUTE.folder,
          projectId: String(input.thread.projectId),
        },
        isAutomationOrigin: input.routineRun !== undefined || isRoutineHostScope(input.windowId),
        now: Date.now,
      };
      // The running turn's level, Auto included; with no turn running, none.
      const readRoutineLevel = () => runningFolderTurns.get(String(input.thread.id))?.access;
      const readRoutinePosture = () => {
        const access = readRoutineLevel();
        return access === undefined ? undefined : folderAccessOf(access).executionPolicy;
      };
      // A secret card's handle is the turn's own: only a person's turn on this
      // host, which could have answered the card, may spend one.
      const webhookSecrets =
        routineTurn.isAutomationOrigin || input.turnId === undefined
          ? undefined
          : webhookSecretCard(threadSecretFacts.service, {
              windowId: String(input.windowId),
              threadId: String(input.thread.id),
              turnId: String(input.turnId),
              authority: () => {
                const current = folderThreadProjection.read(input.thread.id);
                const posture = readRoutinePosture();
                return current === undefined ||
                  posture === undefined ||
                  posture === "plan" ||
                  !threadSecretFacts.windowCurrent(input.windowId) ||
                  current.lifecycle !== "active" ||
                  String(current.projectId) !== String(input.thread.projectId)
                  ? undefined
                  : {
                      mode: THREAD_ROUTE.folder,
                      strict: resolveThreadStrict(String(input.thread.id)),
                      commandsConfined: false,
                      fullAccess: posture === "full-access",
                    };
              },
              signal: new AbortController().signal,
            });
      // A folder thread's card is answered only by the person: a device paired
      // below Full answers just the child requests its own turns raised, so
      // an ask the routine tools hold to the person needs nothing more here.
      const askWorkRoutineConfirm = routineTurn.isAutomationOrigin
        ? undefined
        : async (summary: string, signal?: AbortSignal) => {
            const outcome = await nativeHarnessApprovals.ask({
              threadId: String(input.thread.id),
              mode: THREAD_ROUTE.folder,
              projectId: input.thread.projectId,
              lead: {
                hostId: LOCAL_HOST_ID,
                providerInstanceId: input.thread.providerInstanceId,
                modelId: input.thread.modelId,
              },
              toolName: "provider-action",
              summary,
              approvalClass: "routines.manage",
              singleUse: true,
              signal,
            });
            return outcome === "too-many-waiting" ? ("denied" as const) : outcome;
          };
      const routineManagement = routineProposalService.managementPort(askWorkRoutineConfirm);
      const workRoutineLevels: Pick<RoutineToolPorts, "readProjectLevel" | "readThreadLevel"> = {
        // A Work routine runs in folder threads only.
        readProjectLevel: ({ mode, projectId }) => {
          if (mode !== THREAD_ROUTE.folder) return undefined;
          try {
            const project = persistence.readProject(decodeProjectId(projectId));
            return project?.type === THREAD_ROUTE.folder
              ? folderProjectNewThreadAccess(
                  project,
                  folderThreadProjection.settings()?.defaultAccess,
                )
              : undefined;
          } catch {
            return undefined;
          }
        },
        readThreadLevel: ({ mode, threadId }) => {
          if (mode !== THREAD_ROUTE.folder) return undefined;
          const thread = folderThreadProjection.read(decodeThreadId(threadId));
          return thread === undefined ||
            thread.lifecycle === "deleting" ||
            thread.lifecycle === "deleted"
            ? undefined
            : thread.access;
        },
      };
      return combineAppManagedToolSets(
        createRoutineProposalTools({
          ...routineTurn,
          proposals: routineProposalService,
          ...(webhookSecrets === undefined ? {} : { webhookSecrets }),
          ...(askWorkRoutineConfirm === undefined
            ? {}
            : { askWebhookConfirm: askWorkRoutineConfirm }),
          startsActiveAtFullAccess: () =>
            (persistence.readShellSettings()?.settings ?? defaultShellSettings())
              .agentRoutinesStartActiveAtFullAccess,
          inThreadWaitsForCard: () =>
            (persistence.readShellSettings()?.settings ?? defaultShellSettings())
              .agentInThreadRoutinesWaitForCard,
          readPosture: readRoutinePosture,
          readLevel: readRoutineLevel,
          readRoutineRun: (routineId) => {
            const routine = persistence.automationProjection.getDefinition(routineId);
            return routine === undefined
              ? undefined
              : {
                  projectId: String(routine.projectId),
                  levels: readRoutineRunLevels(routine, workRoutineLevels),
                };
          },
          readStrict: () => resolveThreadStrict(String(input.thread.id)),
          readOutsideContent: () =>
            readThreadExternalContentTaint(persistence.connection, String(input.thread.id))
              .externalContentIngested,
        }),
        createRoutineTools({
          ...routineTurn,
          scheduleMerge: scheduleMergeOnHost(threadWakeups),
          readPosture: readRoutinePosture,
          readCallerLevel: readRoutineLevel,
          readStrict: () => resolveThreadStrict(String(input.thread.id)),
          ...(input.routineRun === undefined ? {} : { routineRun: input.routineRun }),
          routines: {
            hostId: LOCAL_HOST_ID,
            projection: persistence.automationProjection,
            store: automationEventStore,
            changes: routineProposalService,
            ...(routineManagement === undefined ? {} : { management: routineManagement }),
            ...workRoutineLevels,
          },
          recordExternalContentIngestion: (mark) => externalContentIngestionStore.record(mark),
          uuid: randomUUID,
        }),
      );
    };
    const folderTurnService = new FolderTurnService({
      moveHeld: (id) => threadMoveHeld(persistence.journal, id),
      admitPrompt: admitComposerPrompt,
      runtimeScratch: deps.threadRuntimeScratch,
      restartCutOffNotes: restartCutOffWorkTasks,
      connectorHistory: deps.connectorHistory,
      olderFollowUpSenders: olderFollowUpSenders(persistence.automationProjection),
      // A Work session hands its runtime's wake-ups to the host's schedule.
      wakeupsForThread: (threadId) =>
        threadWakeups.service?.forSession(THREAD_ROUTE.folder, threadId),
      toolCallRecorders: threadToolCallRecorders({
        connection: persistence.connection,
        // The host setting, read at each write.
        enabled: () =>
          (persistence.readShellSettings()?.settings ?? defaultShellSettings()).keepToolCallRecords,
        clock: () => new Date().toISOString(),
      }),
      // The host setting, read when each turn starts.
      toolStepSettings: () => persistence.readShellSettings()?.settings ?? defaultShellSettings(),
      carryAgentMessages: (threadId) => agentMessageService.carryIntoTurn(threadId),
      confirmAgentMessagesDelivered: (messageIds) =>
        agentMessageService.confirmDelivered(messageIds),
      // A folder thread started from a provider session begun outside Octant
      // is journaled on the thread, marked as carrying outside content first.
      recordAdoptedSession: (thread, adopted, history, actor) =>
        folderThreadService.recordAdoptedSession(thread, adopted, history, actor),
      readImportedSessionHistory: (threadId) =>
        readJournaledSessionHistory(persistence.journal, String(threadId), THREAD_ROUTE.folder),
      readImportedConversationHistory: (threadId) =>
        readImportedConversationHistoryWithForkAncestors({
          journal: persistence.journal,
          threadId: String(threadId),
          mode: THREAD_ROUTE.folder,
          readThread: (candidateId) => {
            const candidate = folderThreadProjection.read(decodeThreadId(candidateId));
            return candidate === undefined
              ? undefined
              : {
                  id: String(candidate.id),
                  projectId: String(candidate.projectId),
                  ...(candidate.forkedFrom === undefined
                    ? {}
                    : { forkedFrom: { threadId: String(candidate.forkedFrom.threadId) } }),
                };
          },
        }),
      // A compaction stops the session kept past the thread's last turn.
      stopKeptSession: (threadId) => outlivingFolderSessions.stopThread(folderSessionKey(threadId)),
      turnRuntime: new FolderTurnRuntime({
        outlivingSessions: outlivingFolderSessions,
        connectorAppNotes: (threadId) =>
          connectorAppNotesContext(
            persistence.connection,
            THREAD_ROUTE.folder,
            threadId,
            deps.connectorAppNoteOff,
          ),
        stalledTurnLimitMs: (turn) =>
          stalledTurnLimitMs(
            persistence.readShellSettings()?.settings ?? defaultShellSettings(),
            turn,
          ),
        providerToolCallPauseLimitMs: () =>
          providerToolCallPauseLimitMs(
            persistence.readShellSettings()?.settings ?? defaultShellSettings(),
          ),
      }),
      prepareProductFeedbackForTurn: (input) => {
        const scope = resolveFeedbackThread(input.windowId, input.threadId);
        if (scope?.mode !== THREAD_ROUTE.folder) return undefined;
        return feedbackTurns.prepare({
          ...input,
          current: () => input.current() && scope.current(),
        });
      },
      conversationInputTransfer,
      liveTurns,
      octantInstructionBlocks: ({ thread }) =>
        octantInstructions.contextBlocks({
          projectId: String(thread.projectId),
          orchestrates: isFolderCoordinatorThread(String(thread.id)),
        }),
      isCoordinatorThread: (threadId) => isFolderCoordinatorThread(threadId),
      coordinatorContext: (threadId) => workCoordinatorService.contextFor(threadId),
      markTurnTyped: ({ threadId, projectId, turnId }) =>
        personMemoryAccess.markTurnTyped({
          mode: THREAD_ROUTE.folder,
          threadId,
          projectId,
          turnId,
        }),
      personMemoryBlock: ({ thread, windowId, startsFreshSession }) =>
        personMemoryAccess.blockFor({
          mode: THREAD_ROUTE.folder,
          threadId: String(thread.id),
          projectId: String(thread.projectId),
          createdAt: thread.createdAt,
          providerInstanceId: thread.providerInstanceId,
          startsFreshSession,
          windowId,
        }),
      onTurnCancelled: (threadId) => {
        for (const listener of turnCancelledListeners) listener(threadId);
      },
      runningAccess: runningFolderTurns,
      outsideContentMarks: runtimeOutsideContentMarks,
      resolveStrict: resolveThreadStrict,
      chosenAutoReviewer: (thread) => {
        const project = persistence.readProject(thread.projectId);
        return chosenAutoReviewer({
          project: project?.type === THREAD_ROUTE.folder ? project : undefined,
          settings: folderThreadProjection.settings(),
        });
      },
      resolveProviderCapabilities: (thread) =>
        providerRuntimeRegistry.observedState(thread.providerInstanceId)?.capabilities,
      readThreadExternalContentTaint: (threadId) =>
        readThreadExternalContentTaint(persistence.connection, String(threadId)),
      forgeChanges: runtimeForgeChanges,
      usageStore: folderTurnUsageStore,
      agentRuns: agentRunPersistence,
      sideTaskReports: sideTaskReportAdmission,
      helperQuestions,
      contextHarness,
      resolveSelectedExtensions,
      pinnedExtensionIds,
      suppressedExtensionIds,
      spendCeiling,
      onTurnRequested: (threadId) => folderThreadService.noteTurnRequested(threadId),
      onReportAdmitted: (threadId) => folderThreadService.noteReportAdmitted(threadId),
      onProjectHookTurnSettled: async (input) => {
        if (!isRoutineHostScope(input.windowId) && isRestrictedDeviceScope(input.windowId)) return;
        const thread = input.thread;
        const project = persistence.readProject(thread.projectId);
        if (
          project?.type !== THREAD_ROUTE.folder ||
          project.hooks === undefined ||
          thread.bindingRevisionId === undefined
        )
          return;
        const current = () => {
          const liveThread = folderThreadProjection.read(thread.id);
          const liveProject = persistence.readProject(thread.projectId);
          return (
            liveThread?.lifecycle === "active" &&
            liveThread.completedAt === undefined &&
            liveThread.access !== "plan" &&
            liveThread.bindingRevisionId === thread.bindingRevisionId &&
            liveThread.projectId === thread.projectId &&
            liveProject?.type === THREAD_ROUTE.folder &&
            liveProject.lifecycle === "active" &&
            liveProject.version === project.version &&
            liveProject.binding.canonicalRoot === input.root &&
            liveProject.bindingHistory.at(-1)?.revisionId === thread.bindingRevisionId &&
            input.current()
          );
        };
        await deps.projectHooks.afterTurn(
          {
            mode: THREAD_ROUTE.folder,
            threadId: String(thread.id),
            operationId: String(input.requestId),
            root: input.root,
            current,
          },
          project.hooks,
          true,
          input.round,
          async (prompt, round, outside) => {
            if (
              !current() ||
              folderTurnService.isTurnActive(thread.id) ||
              folderTurnService.isTurnStarting(thread.id) ||
              folderTurnProjection.latestForThread(thread.id)?.requestId !== input.requestId
            )
              return false;
            const bindingRevisionId = thread.bindingRevisionId;
            if (bindingRevisionId === undefined) return false;
            if (outside) {
              const mark = externalContentIngestionStore.record({
                threadId: String(thread.id),
                provenance: { origin: "external-content", sourceLabel: "Project hook output" },
                contentReference: `project-hook:${String(input.requestId)}`,
                correlationId: randomUUID(),
                authorized: true,
              });
              if (mark.kind !== "recorded" && mark.kind !== "already-recorded") return false;
            }
            const result = await folderTurnService.startHostTurn(
              ROUTINE_HOST_SCOPE_ID,
              {
                kind: THREAD_COMMAND.folder.startTurn,
                requestId: decodeFolderTurnRequestId(randomUUID()),
                threadId: thread.id,
                turnId: decodeFolderTurnId(randomUUID()),
                prompt,
                authority: {
                  hostId: LOCAL_HOST_ID,
                  projectId: thread.projectId,
                  bindingRevisionId,
                  workingDirectory: thread.workingDirectory ?? ".",
                  ...(thread.workingFolderId === undefined
                    ? {}
                    : { workingFolderId: thread.workingFolderId }),
                  confinementPosture: "project-root-confined",
                  providerInstanceId: thread.providerInstanceId,
                  modelId: thread.modelId,
                },
              },
              { projectHookRound: round, admissionCurrent: current, sender: { kind: "wake" } },
            );
            return result.kind === "accepted";
          },
        );
      },
      onUsageLimitStop: async (threadId) => {
        const handedOff = await folderThreadService.handOffAfterUsageLimit(threadId);
        if (handedOff === undefined) return;
        usageLimitHandoffContinuation.continueAfter?.({
          mode: THREAD_ROUTE.folder,
          threadId: String(threadId),
          stopId: handedOff.stopId,
          turnId: handedOff.stopId,
          toProviderInstanceId: String(handedOff.toProviderInstanceId),
        });
      },
      // The turn that carries an approved plan out starts as a wake-up's
      // does: the host's own turn, through the ordinary admission, at the
      // level the thread returned to. Its outcome is not read, on purpose:
      // when a message the person queued starts first the start answers
      // busy, and their message then runs at that level in the session that
      // already holds the approved plan; a provider account that takes no
      // unattended turn refuses it, and the thread waits for the person.
      onPlanApproved: async (threadId) => {
        // A message of the person's that is still being prepared is not yet
        // a turn the wake-up's own check sees, and a turn started beside it
        // would run two turns in the thread.
        if (folderTurnService.isTurnStarting(threadId)) return;
        await folderThreadWakeupPort.startTurn(String(threadId), PLAN_APPROVED_TURN_PROMPT);
      },
      onRequestSettled: (input, release) => workRequestService.onSettled(input, release),
      persistence: {
        ...persistence,
        readProviderModel: (providerInstanceId, modelId) =>
          persistence
            .readProviderCatalog?.(providerInstanceId)
            ?.models.find((model) => String(model.id) === String(modelId)),
      },
      // A server folder thread's turn has only the harness's tools there; with
      // no harness composed, it cannot run at all.
      serverProjects: {
        holds: (thread) => serverWorkProjectOf(serverProjectStore, thread) !== undefined,
        bind: (thread, turn) => {
          if (nativeHarnessComposition === undefined)
            return { status: "refused", message: SERVER_WORK_RUNTIME_NOT_HARNESS };
          const bound = bindServerFolderTurn(
            {
              store: serverProjectStore,
              connection: serverConnection,
              composition: nativeHarnessComposition,
              record: (record) => shieldServerStore.recordServerCommand(record),
              guardTransfer: serverAttachmentCleanup.guardTransfer,
            },
            { thread },
          );
          // Beside the server tools, only the routine tools, which touch no
          // folder of this host, as a local folder turn is offered them.
          return bound.status === "refused"
            ? bound
            : {
                ...bound,
                tools: combineAppManagedToolSets(
                  bound.tools,
                  routineToolsForFolderTurn({ ...turn, thread }),
                ),
              };
        },
      },
      threadDesktopDestination: (thread) => threadDesktopDestination(thread, THREAD_ROUTE.folder),
      admitsComputerUseDestination: ({ windowId, thread, turnAccess, destination, routineRun }) => {
        if (routineRun !== undefined) return false;
        const policy = folderAccessOf(turnAccess).executionPolicy;
        return (
          computerToolsFor(
            decodeComputerUseOwner({
              windowId,
              threadId: thread.id,
              mode: THREAD_ROUTE.folder,
              providerInstanceId: thread.providerInstanceId,
              modelId: thread.modelId,
              executionPolicy: policy,
              leaseId: destination.leaseId,
            }),
            () => Promise.resolve("cancelled"),
            appToolLevelForThread(persistence, thread, resolveThreadStrict(String(thread.id))),
          ) !== undefined
        );
      },
      resolveAppManagedTools: (input) => {
        // Plan in Work is Code's Plan (see `folderTurnToolLevel`): the families
        // composed once take the level the turn starts at, and the rest read
        // the running turn's level at each call.
        const runningLevel = () =>
          folderTurnToolLevel(runningFolderTurns.get(String(input.thread.id))?.access);
        const composedPolicy = folderTurnToolLevel(input.thread.access).composed;
        const observed = providerRuntimeRegistry.observedState(input.thread.providerInstanceId);
        const browserSupported =
          browserToolTransport(
            observed,
            String(input.thread.modelId),
            appToolLevelForThread(
              persistence,
              input.thread,
              resolveThreadStrict(String(input.thread.id)),
            ),
          ) === true;
        const native = nativeHarnessComposition?.forWork(input);
        const routineBrowser =
          input.routineRun === undefined
            ? undefined
            : routineBrowserTools({
                inPlan: () => runningLevel().posture === "plan",
                routineRun: input.routineRun,
                turnLevel: appToolLevelForThread(
                  persistence,
                  input.thread,
                  resolveThreadStrict(String(input.thread.id)),
                ),
                threadId: decodeBrowserThreadId(String(input.thread.id)),
                currentAuthority: () =>
                  browserAuthority.resolve(
                    decodeBrowserThreadId(String(input.thread.id)),
                    THREAD_ROUTE.folder,
                  ),
                currentModelId: () => {
                  const current = folderThreadProjection.read(input.thread.id);
                  return current === undefined || current.access !== input.thread.access
                    ? undefined
                    : String(current.modelId);
                },
              });
        const privateBrowser = !browserSupported
          ? undefined
          : createBrowserAppManagedTools({
              windowId: input.windowId,
              threadId: input.thread.id as never,
              mode: THREAD_ROUTE.folder,
              modelId: String(input.thread.modelId),
              resolveModelId: (threadId) => {
                const current = folderThreadProjection.read(threadId as never);
                return current === undefined ? undefined : String(current.modelId);
              },
              modelBindings: browserModelBindings,
              resolveTaskProfile: () =>
                folderThreadProjection.read(input.thread.id)?.browserTaskProfile,
              // Plan admits only reads of the page already open, as in Code.
              executionPolicy: composedPolicy,
              // The level the running turn has; with no turn running, none.
              fullAccess: () =>
                runningFolderTurns.get(String(input.thread.id))?.access === "full-access",
              // A turn that enters Plan in place keeps tools built for its
              // starting level, so Plan is read at each call too.
              inPlan: () => runningLevel().posture === "plan",
              // A routine's run has nobody to ask, so what would ask stays
              // refused there; its tool is lent no Strict reader.
              ...(input.routineRun !== undefined
                ? {}
                : { strict: () => resolveThreadStrict(String(input.thread.id)) }),
              resolveAuthority: (threadId, mode) => browserAuthority.resolve(threadId, mode),
              browser: {
                pageToolsEnabled: browserAutomationService.pageToolsEnabled,
                inspectThread: (ownerWindowId, threadId) =>
                  browserAutomationService.inspectThread(ownerWindowId, threadId),
                create: (command) => browserAutomationService.create(command),
                act: (command) => browserAutomationService.act(command),
                inspectSecretTarget: (command) =>
                  browserAutomationService.inspectSecretTarget(command),
                typeSecret: (command) => browserAutomationService.typeSecret(command),
                saveDownload: (command) => browserAutomationService.saveDownload(command),
                releaseThread: (ownerWindowId, threadId, endedBy, actor) =>
                  browserAutomationService.releaseThread(ownerWindowId, threadId, endedBy, actor),
                holdForPerson: (ownerWindowId, threadId) =>
                  browserAutomationService.holdForPerson(ownerWindowId, threadId),
                holdForAsk: (ownerWindowId, threadId) =>
                  browserAutomationService.holdForAsk(ownerWindowId, threadId),
                takeBack: (ownerWindowId, threadId) =>
                  browserAutomationService.takeBack(ownerWindowId, threadId),
                snapshotRefs: (ownerWindowId, threadId) =>
                  browserAutomationService.snapshotRefs(ownerWindowId, threadId),
              },
              flows: browserFlows,
              // A routine's turn is unattended, and its tool is lent no script runner or secret typing.
              ...(input.routineRun !== undefined
                ? {}
                : {
                    pageScript: {
                      level: () => {
                        const current = folderThreadProjection.read(input.thread.id);
                        return current === undefined || current.access !== input.thread.access
                          ? undefined
                          : folderAccessOf(current.access).executionPolicy;
                      },
                      // Below Full access Work asks the one-use script
                      // permission Code asks, unless the thread is Strict.
                      strict: () => resolveThreadStrict(String(input.thread.id)),
                      run: (command) => browserAutomationService.runScript(command),
                    },
                    ...(!isRoutineHostScope(input.windowId)
                      ? {
                          browserSecret: {
                            service: threadSecretFacts.service,
                            strict: () => resolveThreadStrict(String(input.thread.id)),
                            caller: {
                              windowId: String(input.windowId),
                              threadId: String(input.thread.id),
                              turnId: String(input.turnId),
                              authority: () => {
                                const current = folderThreadProjection.read(input.thread.id);
                                const posture = runningLevel().posture;
                                if (
                                  current === undefined ||
                                  posture === "plan" ||
                                  !threadSecretFacts.windowCurrent(input.windowId) ||
                                  current.lifecycle !== "active" ||
                                  String(current.projectId) !== String(input.thread.projectId) ||
                                  String(current.bindingRevisionId) !==
                                    String(input.thread.bindingRevisionId) ||
                                  String(current.providerInstanceId) !==
                                    String(input.thread.providerInstanceId) ||
                                  current.modelId !== input.thread.modelId
                                ) {
                                  return undefined;
                                }
                                return {
                                  mode: THREAD_ROUTE.folder,
                                  strict: resolveThreadStrict(String(input.thread.id)),
                                  commandsConfined: false,
                                  fullAccess: posture === "full-access",
                                };
                              },
                              signal: new AbortController().signal,
                            },
                          },
                        }
                      : {}),
                  }),
              approvals: browserToolApprovalService,
              uploadRoot: () => input.projectRoot,
              uploadFileCountLimit: () =>
                (persistence.readShellSettings()?.settings ?? defaultShellSettings())
                  .browserUploadFileCountLimit,
              uploadFileLimitBytes: () =>
                browserTransferLimits(
                  persistence.readShellSettings()?.settings ?? defaultShellSettings(),
                ).maxFileBytes,
              uuid: randomUUID,
            });
        const browser =
          routineBrowser === undefined
            ? privateBrowser
            : privateBrowser === undefined
              ? routineBrowser
              : withRoutineBrowserProfiles({
                  pageToolsEnabled: browserAutomationService.pageToolsEnabled,
                  privateTools: privateBrowser,
                  profileTools: routineBrowser,
                });
        const sideTaskTools = !browserSupported
          ? undefined
          : createSideTaskTools({
              store: sideTasks,
              threadId: String(input.thread.id),
              mode: THREAD_ROUTE.folder,
              projectId: input.thread.projectId,
              turnId: String(input.turnId),
              suggestedBy: input.thread,
              uuid: randomUUID,
              clock: () => new Date().toISOString(),
            });
        // Every running turn but an outside agent's reads this host's other
        // Projects; linked computers stay with person-started turns.
        const workPersonTurn =
          input.routineRun === undefined &&
          !isRoutineHostScope(input.windowId) &&
          !isRestrictedDeviceScope(input.windowId) &&
          (isPairedDeviceScope(input.windowId) ||
            windowAuthorityStore.listWindowIds().includes(input.windowId));
        const threadsTools = !browserSupported
          ? undefined
          : folderThreadsToolsFor({
              operationId: String(input.turnId),
              windowId: input.windowId,
              thread: input.thread,
              readPosture: () => runningLevel().posture,
              callerAccess: () =>
                folderTurnService.runningTurnAccess(String(input.thread.id)) ?? input.thread.access,
              reader: {
                providerInstanceId: input.thread.providerInstanceId,
                modelId: input.thread.modelId,
              },
              askApproval: askOnFolderThread(input.thread),
              hubReads:
                workPersonTurn ||
                (input.routineRun === undefined &&
                  !isRestrictedDeviceScope(input.windowId) &&
                  workCoordinatorService.isCoordinator(String(input.thread.id))),
            });
        const routineTools = !browserSupported ? undefined : routineToolsForFolderTurn(input);
        const agentsTools = !browserSupported
          ? undefined
          : agentsManagedToolsFor({
              windowId: input.windowId,
              parentThreadId: String(input.thread.id),
              parentTurnId: String(input.turnId),
              mode: THREAD_ROUTE.folder,
              projectId: input.thread.projectId,
              // A routine run has nobody to answer, and Plan asks for nothing:
              // its helpers run read-only, as its own grant does.
              ...(input.routineRun !== undefined || input.thread.access === "plan"
                ? {}
                : {
                    askThroughHost: {
                      lead: {
                        hostId: LOCAL_HOST_ID,
                        providerInstanceId: input.thread.providerInstanceId,
                        modelId: input.thread.modelId,
                      },
                    },
                  }),
            });
        const canvasTools = !browserSupported
          ? undefined
          : createCanvasAgentTools({
              windowId: input.windowId,
              mode: THREAD_ROUTE.folder,
              thread: {
                id: String(input.thread.id),
                projectId: String(input.thread.projectId),
                providerInstanceId: input.thread.providerInstanceId,
                modelId: input.thread.modelId,
              },
              port: canvasAgentToolPort,
            });
        // A turn started in a window goes on when that window closes, as one
        // left running from the command line does. Its visuals still show.
        const visualScope = turnScopeTools(input.windowId, {
          registeredWindowIds: () => windowAuthorityStore.listWindowIds(),
          isPairedDeviceScope,
          isRestrictedDeviceScope,
        });
        const visualWindow = () =>
          isRoutineHostScope(input.windowId) ||
          isPairedDeviceScope(input.windowId) ||
          authorizeFolderThreadForWindow({
            windowId: input.windowId,
            threadId: String(input.thread.id),
          });
        const htmlVisualTools = !browserSupported
          ? undefined
          : deps.htmlVisualToolsFor?.({
              windowId: input.windowId,
              turnId: String(input.turnId),
              threadId: String(input.thread.id),
              projectId: String(input.thread.projectId),
              ...(input.projectRoot.length > 0 ? { workspaceRoot: input.projectRoot } : {}),
              fullAccess: () =>
                runningLevel().posture === "full-access" &&
                folderThreadProjection.read(input.thread.id)?.access === "full-access",
              ...(input.routineRun === undefined && !isRoutineHostScope(input.windowId)
                ? { previewLead: input.thread }
                : {}),
              allowed: () => {
                const active = runningFolderTurns.get(String(input.thread.id));
                const thread = folderThreadProjection.read(input.thread.id);
                return (
                  active !== undefined &&
                  thread?.lifecycle === "active" &&
                  // An open window answers for the thread itself; a closed one no longer can.
                  (visualScope() ? visualWindow() : visualScope(HTML_VISUAL_TOOL_NAME))
                );
              },
              attended: () => visualScope() && visualWindow(),
            });
        const pinnedRoot =
          input.projectRoot.length > 0
            ? threadWorkingDirectoryCurrent(input.projectRoot, input.projectRoot)
            : undefined;
        const currentRoot = async () => {
          const root = await folderThreadFolderNow(input.thread.id);
          return root === input.projectRoot && pinnedRoot?.() === true ? root : undefined;
        };
        const speechTurnAllowed = () => {
          const active = runningFolderTurns.get(String(input.thread.id));
          const thread = folderThreadProjection.read(input.thread.id);
          return (
            active !== undefined &&
            thread?.lifecycle === "active" &&
            (isPairedDeviceScope(input.windowId)
              ? !isRestrictedDeviceScope(input.windowId)
              : windowAuthorityStore.listWindowIds().includes(input.windowId) &&
                authorizeFolderThreadForWindow({
                  windowId: input.windowId,
                  threadId: String(input.thread.id),
                }))
          );
        };
        const speechAttended =
          browserSupported &&
          input.routineRun === undefined &&
          !isRoutineHostScope(input.windowId) &&
          !isRestrictedDeviceScope(input.windowId);
        const workInPlan = () =>
          composedPolicy === "plan" ||
          runningFolderTurns.get(String(input.thread.id))?.access === "plan" ||
          folderThreadProjection.read(input.thread.id)?.access === "plan";
        const workNarrationPosture = () =>
          composedPolicy === "plan" ||
          folderThreadProjection.read(input.thread.id)?.access === "plan"
            ? ("refuse" as const)
            : runningLevel().imageSave;
        const transcriptionInput = {
          windowId: input.windowId,
          threadKind: "thread.folder" as const,
          scopeId: decodeImageGenerationScopeId(String(input.thread.id)),
          inPlan: workInPlan,
          root: currentRoot,
          allowed: speechTurnAllowed,
        };
        const narrationInput = {
          windowId: input.windowId,
          threadKind: "thread.folder" as const,
          scopeId: decodeImageGenerationScopeId(String(input.thread.id)),
          posture: workNarrationPosture,
          root: currentRoot,
          allowed: speechTurnAllowed,
        };
        const transcription = !speechAttended
          ? undefined
          : deps.transcriptionForTurn(transcriptionInput);
        const narration = !speechAttended ? undefined : deps.narrationForTurn(narrationInput);
        const workImageSources = {
          latestAttachments: () =>
            attachedImageSources(
              folderTurnProjection
                .listForThread(input.thread.id)
                .findLast((turn) => turn.delivery === undefined)?.attachments ?? [],
              (attachment) => folderAttachments.read(input.thread.id, attachment),
            ),
          ...workspaceImageSources({
            threadId: decodeBrowserThreadId(String(input.thread.id)),
            browserCaptures,
            root: currentRoot,
          }),
        };
        const workImagePortInput = {
          windowId: input.windowId,
          unattended: isRoutineHostScope(input.windowId),
          threadKind: "thread.folder" as const,
          scopeId: decodeImageGenerationScopeId(String(input.thread.id)),
          offers: imageGenerationOffers,
          kept: keptImageChoices,
          // The level the running turn has; with no turn running, none.
          fullAccess: () =>
            runningFolderTurns.get(String(input.thread.id))?.access === "full-access",
          strict: () => resolveThreadStrict(String(input.thread.id)),
          jobs: imageJobService,
          imageSources: workImageSources,
          listInstances: () => persistence.readProviderInstances(),
          readImageGenerationCustomSources: () =>
            (persistence.readShellSettings()?.settings ?? defaultShellSettings()).imageGeneration
              .customSources,
          defaultProfileInstanceId: () =>
            (persistence.readShellSettings()?.settings ?? defaultShellSettings()).imageGeneration
              .defaultProfileInstanceId,
          readsImages: () =>
            providerRuntimeRegistry
              .observedState(input.thread.providerInstanceId)
              ?.models.find((candidate) => String(candidate.id) === String(input.thread.modelId))
              ?.inputModalities.includes("image") === true,
          // A file edit at the turn's level: Plan refuses, Ask first and
          // Auto ask the person, Accept edits and Full access write at once.
          save: {
            posture: () => runningLevel().imageSave,
            write: (relativePath: string, bytes: Uint8Array) =>
              saveGeneratedImageUnder({ root: input.projectRoot, relativePath, bytes }),
          },
          // Icon sets are resized by macOS's own image tool, so a host
          // without it is not offered them.
          ...hostIconSetsUnder(input.projectRoot, persistence.dataDirectory),
          // Plan changes nothing on the host or outside it, and a
          // generation calls a paid provider and stores the image.
          refusal: () => runningLevel().imageRefusal,
        };
        // A routine can generate an image only where its Project keeps a choice.
        const imageTools = !browserSupported
          ? undefined
          : createThreadImageAgentTools(workImagePortInput);
        const workVideoPortInput = {
          windowId: input.windowId,
          unattended: isRoutineHostScope(input.windowId),
          threadKind: "thread.folder" as const,
          scopeId: decodeImageGenerationScopeId(String(input.thread.id)),
          offers: videoOffers,
          kept: keptVideoChoices,
          fullAccess: () =>
            runningFolderTurns.get(String(input.thread.id))?.access === "full-access",
          strict: () => resolveThreadStrict(String(input.thread.id)),
          jobs: videoJobService,
          defaultProfileInstanceId: () =>
            (persistence.readShellSettings()?.settings ?? defaultShellSettings()).videoGeneration
              .defaultProfileInstanceId,
          imageSources: workImageSources,
          imageJobs: imageJobService,
          save: {
            posture: () => runningLevel().imageSave,
            write: (relativePath: string, bytes: Uint8Array) =>
              writeConfinedNewFileUnder({ root: input.projectRoot, relativePath, bytes }),
          },
          refusal: () =>
            runningLevel().imageRefusal === undefined
              ? undefined
              : "Plan access cannot make video clips. Change the access level to make one.",
        };
        // Video follows the image rules: the same kept choice per Project, the
        // same Full access rule, the same save at the turn's level, and Plan
        // refuses, since a clip calls a paid provider and stores the clip.
        const videoTools = !browserSupported
          ? undefined
          : createThreadVideoAgentTools({
              ...workVideoPortInput,
              recordExternalContentIngestion: (mark) => externalContentIngestionStore.record(mark),
            });
        const workImageDescriptionInput =
          !browserSupported || imageDescriber === undefined
            ? undefined
            : {
                describer: imageDescriber,
                threadId: String(input.thread.id),
                threadType: "thread.folder" as const,
                projectId: input.thread.projectId,
                threadModel: modelLabelOf(
                  { persistence, providerRuntimeRegistry },
                  input.thread.providerInstanceId,
                  input.thread.modelId,
                ),
                // The same test an attached image meets.
                readsImages: supportsConversationInput(
                  observed,
                  String(input.thread.modelId),
                  "image/png",
                ),
                attachment: async (attachmentId: string) => {
                  const reference = folderTurnProjection
                    .listForThread(input.thread.id)
                    .flatMap((turn) => turn.attachments ?? [])
                    .find((attachment) => String(attachment.attachmentId) === attachmentId);
                  if (reference === undefined) return undefined;
                  const bytes = await folderAttachments.read(input.thread.id, reference);
                  return { name: reference.displayName, mediaType: reference.mediaType, bytes };
                },
                folder: input.projectRoot,
                fullAccess: () =>
                  runningFolderTurns.get(String(input.thread.id))?.access === "full-access",
              };
        // Sees images: a thread whose model cannot read images may ask for one
        // to be described, from its own attachments or its own folder.
        const lookTools =
          workImageDescriptionInput === undefined
            ? undefined
            : lookToolForThread({
                ...workImageDescriptionInput,
                recordExternalContentIngestion: (mark) =>
                  externalContentIngestionStore.record(mark),
                uuid: randomUUID,
              });
        const computerOwner = decodeComputerUseOwner({
          windowId: input.windowId,
          threadId: input.thread.id,
          mode: THREAD_ROUTE.folder,
          providerInstanceId: input.thread.providerInstanceId,
          modelId: input.thread.modelId,
          // Plan refuses every Computer action, as in Code.
          executionPolicy: composedPolicy,
          ...(input.computerUseDestination === undefined
            ? {}
            : { leaseId: input.computerUseDestination.leaseId }),
        });
        const computerAsk =
          input.computerUseDestination === undefined || input.routineRun !== undefined
            ? undefined
            : (summary: string, signal?: AbortSignal) =>
                askOnFolderThread(input.thread)(summary, signal);
        const computer = computerToolsFor(
          computerOwner,
          computerAsk,
          appToolLevelForThread(
            persistence,
            input.thread,
            resolveThreadStrict(String(input.thread.id)),
          ),
          String(input.turnId),
        );
        const pastThreads = !browserSupported
          ? undefined
          : personMemoryAccess.toolsFor({
              mode: THREAD_ROUTE.folder,
              threadId: String(input.thread.id),
              projectId: String(input.thread.projectId),
              createdAt: input.thread.createdAt,
              windowId: input.windowId,
              title: input.thread.title,
              providerInstanceId: input.thread.providerInstanceId,
              // This turn's own prompt and the messages the person steered
              // into it, each under the id its typed mark uses. The turn is
              // pinned now, so a later message is never read.
              turnMessages: () => {
                const own = folderTurnProjection
                  .listForThread(input.thread.id)
                  .find((turn) => String(turn.turnId) === String(input.turnId));
                if (own === undefined || own.delivery !== undefined) return [];
                return [
                  { markId: String(own.turnId), text: own.prompt },
                  ...(own.steeredMessages ?? []).map((message) => ({
                    markId: String(message.messageId),
                    text: message.body,
                  })),
                ];
              },
            });
        // Plan reads Project memory and refuses every write to it; elsewhere
        // the turn's level and the Project's setting decide whether one asks.
        const projectMemoryTools = !browserSupported
          ? undefined
          : projectMemoryAccess.toolsFor({
              windowId: input.windowId,
              mode: THREAD_ROUTE.folder,
              threadId: String(input.thread.id),
              projectId: String(input.thread.projectId),
              writeRefusal: () => runningLevel().memoryRefusal,
              fullAccess: () =>
                runningFolderTurns.get(String(input.thread.id))?.access === "full-access",
            });
        const folder = input.projectRoot.length > 0 ? input.projectRoot : undefined;
        const readWorkFinishedPosture = () => {
          const running = runningFolderTurns.get(String(input.thread.id))?.access;
          return folderTurnToolLevel(running ?? input.thread.access).posture;
        };
        const workFinishedShell = nativeHarnessComposition?.shellForWork({
          threadId: String(input.thread.id),
          projectId: String(input.thread.projectId),
        });
        const verification = turnVerification((_, signal) =>
          folderVerification(
            gitObservationPort,
            folder === undefined ? [] : [folder, ...(input.extraFolders ?? [])],
            signal,
          ),
        );
        const reportFinishedTools = !browserSupported
          ? undefined
          : createReportFinishedTool({
              verificationScope: verification.scope,
              mode: THREAD_ROUTE.folder,
              threadId: String(input.thread.id),
              projectId: String(input.thread.projectId),
              turnId: String(input.turnId),
              readPosture: readWorkFinishedPosture,
              ...(folder === undefined ? {} : { folder }),
              ...(input.extraFolders === undefined || input.extraFolders.length === 0
                ? {}
                : { extraFolders: input.extraFolders }),
              ...(workFinishedShell === undefined ? {} : { shell: workFinishedShell }),
              ...(input.routineRun !== undefined || isRoutineHostScope(input.windowId)
                ? {}
                : {
                    askPerson: async (summary, signal) => {
                      const outcome = await nativeHarnessApprovals.ask({
                        threadId: String(input.thread.id),
                        mode: THREAD_ROUTE.folder,
                        projectId: input.thread.projectId,
                        lead: {
                          hostId: LOCAL_HOST_ID,
                          providerInstanceId: input.thread.providerInstanceId,
                          modelId: input.thread.modelId,
                        },
                        toolName: "provider-action",
                        summary,
                        approvalClass: "shell-commands",
                        singleUse: true,
                        signal,
                      });
                      return outcome === "too-many-waiting" ? ("denied" as const) : outcome;
                    },
                  }),
              readGoal: () => goalService.read(String(input.thread.id)).goal ?? undefined,
              observeDiff: (signal) =>
                observeFolderFinishedDiff({ folder, git: gitObservationPort, signal }),
              store: finishedReceipts,
              uuid: randomUUID,
              clock: () => new Date().toISOString(),
            });
        // The thread's own shell, at its level and confinement. A routine's run
        // has nobody to ask, so it is offered none.
        const workTerminals = deps.codeOperationRuntime?.terminals;
        const terminalTools =
          !browserSupported ||
          workTerminals === undefined ||
          folder === undefined ||
          input.routineRun !== undefined ||
          isRoutineHostScope(input.windowId)
            ? undefined
            : createWorkTerminalTools({
                threadId: String(input.thread.id),
                projectId: String(input.thread.projectId),
                terminals: workTerminals,
                folder: currentRoot,
                // The running turn's level, as the other families read it: a
                // call that arrives with no turn running asks, rather than
                // taking the level the thread was composed at.
                posture: () => runningLevel().posture,
                current: () => folderThreadProjection.read(input.thread.id)?.lifecycle === "active",
                // Between calls a thread that cannot be read holds nothing.
                ceiling: () =>
                  folderThreadCeilingNow(String(input.thread.id)) ?? {
                    strict: true,
                    executionPolicy: "plan",
                  },
                ask: async (command, signal) => {
                  const outcome = await nativeHarnessApprovals.ask({
                    threadId: String(input.thread.id),
                    mode: THREAD_ROUTE.folder,
                    projectId: input.thread.projectId,
                    lead: {
                      hostId: LOCAL_HOST_ID,
                      providerInstanceId: input.thread.providerInstanceId,
                      modelId: input.thread.modelId,
                    },
                    toolName: "provider-action",
                    summary: command,
                    // The card shows the command whole, not the summary's first 240
                    // characters, and one too long to show whole is refused.
                    detail: command,
                    approvalClass: "terminal",
                    // Each command is its own answer, as in a checkout thread's terminal.
                    singleUse: true,
                    signal,
                  });
                  return outcome === "approved" || outcome === "cancelled" ? outcome : "denied";
                },
                protections: async (root, executionPolicy) => {
                  const prepared = await prepareProjectTerminalProtections(
                    {
                      terminalId: workAgentTerminalId(String(input.thread.id)),
                      projectId: String(input.thread.projectId),
                      root,
                      mode: THREAD_ROUTE.folder,
                      executionPolicy,
                      folderThreadId: String(input.thread.id),
                      outlivesParentTurn: true,
                    },
                    deps.providerRuntimeNetwork,
                  );
                  return prepared.status === "refused"
                    ? { refused: prepared.message }
                    : { launch: prepared.launch, end: prepared.end, current: prepared.current };
                },
                platform: process.platform,
                strict: () => resolveThreadStrict(String(input.thread.id)),
                shell: () =>
                  terminalShellFor({
                    platform: process.platform,
                    windowsShell: persistence.readCheckoutSettings()?.settings.windowsTerminalShell,
                  }),
                recordExternalContentIngestion: (mark) =>
                  externalContentIngestionStore.record(mark),
                uuid: randomUUID,
                startedIn: {
                  get: () => workTerminalFolders.get(String(input.thread.id)),
                  set: (started) => {
                    if (started === undefined) workTerminalFolders.delete(String(input.thread.id));
                    else workTerminalFolders.set(String(input.thread.id), started);
                  },
                },
              });
        const secretTools = !browserSupported
          ? undefined
          : createCredentialTool({
              secrets: folderThreadSecrets(threadSecretFacts, {
                windowId: input.windowId,
                thread: input.thread,
                readThread: () => folderThreadProjection.read(input.thread.id),
                projectRoot: input.projectRoot,
                extraFolders: input.extraFolders,
                turnId: String(input.turnId),
                routineRun: input.routineRun !== undefined,
                posture: () =>
                  folderTurnToolLevel(
                    runningFolderTurns.get(String(input.thread.id))?.access ?? input.thread.access,
                  ).posture,
                // Each handle consumer accepts only its own purpose.
                hasHandleConsumer: (purpose) =>
                  purpose !== undefined &&
                  threadSecretFacts.service.hasConsumer(purpose) &&
                  (purpose === "webhook-signing-secret"
                    ? input.routineRun === undefined && !isRoutineHostScope(input.windowId)
                    : purpose === "browser-type-secret"
                      ? privateBrowser !== undefined &&
                        input.routineRun === undefined &&
                        !isRoutineHostScope(input.windowId)
                      : computer !== undefined),
              }),
              ...(() => {
                const { credentialRequests, credentialOperations, credentialScopeCurrent } = deps;
                if (
                  credentialRequests === undefined ||
                  credentialOperations === undefined ||
                  credentialScopeCurrent === undefined
                ) {
                  return {};
                }
                return {
                  registered: registeredCredentialOperations({
                    service: credentialRequests,
                    windowId: String(input.windowId),
                    authority: {
                      mode: THREAD_ROUTE.folder,
                      threadId: String(input.thread.id),
                      projectId: String(input.thread.projectId),
                      ...(input.thread.bindingRevisionId === undefined
                        ? {}
                        : { bindingRevisionId: String(input.thread.bindingRevisionId) }),
                      providerInstanceId: String(input.thread.providerInstanceId),
                      modelId: input.thread.modelId,
                      readThread: () => {
                        const currentThread = folderThreadProjection.read(input.thread.id);
                        if (currentThread === undefined) return undefined;
                        const effectiveAccess =
                          runningFolderTurns.get(String(input.thread.id))?.access ??
                          currentThread.access;
                        return {
                          lifecycle: currentThread.lifecycle,
                          projectId: String(currentThread.projectId),
                          ...(currentThread.bindingRevisionId === undefined
                            ? {}
                            : { bindingRevisionId: String(currentThread.bindingRevisionId) }),
                          providerInstanceId: String(currentThread.providerInstanceId),
                          modelId: currentThread.modelId,
                          executionPolicy: folderAccessOf(effectiveAccess).executionPolicy,
                        };
                      },
                    },
                    operations: credentialOperations,
                    windowCurrent: () => credentialScopeCurrent(input.windowId),
                    ownerVisible: true,
                  }),
                };
              })(),
            });
        const planProposalTools =
          !browserSupported ||
          folderAccessOf(input.thread.access).executionPolicy !== "plan" ||
          input.routineRun !== undefined ||
          isRoutineHostScope(input.windowId)
            ? undefined
            : createPlanProposalTools({
                mode: THREAD_ROUTE.folder,
                threadId: String(input.thread.id),
                readPosture: () => runningLevel().posture,
                isUnattended: () =>
                  input.routineRun !== undefined || isRoutineHostScope(input.windowId),
                planService,
                askPlanApproval: (request, signal) =>
                  workRequestRuntime.askToolPlanApproval({
                    projectId: input.thread.projectId,
                    threadId: input.thread.id,
                    providerInstanceId: input.thread.providerInstanceId,
                    title: request.title,
                    formattedPlan: request.formattedPlan,
                    planRef: request.planRef,
                    ...(signal === undefined ? {} : { signal }),
                  }),
                uuid: randomUUID,
              });
        const threadFolderTools =
          deps.threadFolderService === undefined
            ? undefined
            : createThreadFolderTools({
                windowId: input.windowId,
                defaultMode: THREAD_ROUTE.folder,
                sourceThreadId: String(input.thread.id),
                service: deps.threadFolderService,
              });
        // A workflow step's turn submits its output here, and only that turn:
        // the tool is offered while the step's claim holds the thread's output.
        // A turn the host runs as itself is not offered the tool, and a call that
        // names it anyway is refused by name; a restricted device sees neither.
        const workflowsHostRun =
          input.routineRun !== undefined || isRoutineHostScope(input.windowId);
        const storageTools =
          !browserSupported || workflowsHostRun
            ? undefined
            : storageToolsForTurn(deps, {
                windowId: input.windowId,
                thread: input.thread,
                turnId: input.turnId,
                running: () => {
                  const { thread, windowId } = input;
                  const active = runningFolderTurns.get(thread.id);
                  const latest = folderTurnProjection.latestForThread(thread.id);
                  const connection = liveTurns.connection(thread.id);
                  if (
                    !active ||
                    latest?.turnId !== input.turnId ||
                    latest.requestId !== active.requestId ||
                    latest.sender ||
                    latest.delivery ||
                    latest.carriedFrom ||
                    (latest.status !== "running" && latest.status !== "waiting") ||
                    latest.authority.hostId !== LOCAL_HOST_ID ||
                    latest.authority.projectId !== thread.projectId ||
                    latest.authority.bindingRevisionId !== thread.bindingRevisionId ||
                    latest.authority.workingDirectory !== (thread.workingDirectory ?? ".") ||
                    latest.authority.workingFolderId !== thread.workingFolderId ||
                    latest.authority.providerInstanceId !== thread.providerInstanceId ||
                    latest.authority.modelId !== thread.modelId ||
                    connection?.providerInstanceId !== thread.providerInstanceId ||
                    connection.sessionId !== latest.providerSessionId ||
                    !pinnedRoot?.() ||
                    isRestrictedDeviceScope(windowId) ||
                    !authorizeFolderThreadForWindow({ windowId, threadId: thread.id }) ||
                    threadMoveHeld(persistence.journal, thread.id)
                  )
                    return;
                  return runningLevel().posture;
                },
              });
        const connectorsTools = createConnectorsAgentTools({
          windowId: input.windowId,
          mode: THREAD_ROUTE.folder,
          threadId: String(input.thread.id),
          projectId: String(input.thread.projectId),
          isHostRun: workflowsHostRun,
          isRestrictedDevice: isRestrictedDeviceScope(input.windowId),
          inspectThread: () =>
            readThreadMcpDiagnostics(
              { mode: THREAD_ROUTE.folder, threadId: String(input.thread.id) },
              { actsAsHostPerson: false },
            ),
          proposals: connectorOfferProposals,
          inPlan: () => runningLevel().posture === "plan",
          fullAccess: () =>
            runningFolderTurns.get(String(input.thread.id))?.access === "full-access",
          allowed: () =>
            turnScopeCurrent(input.windowId, {
              registeredWindowIds: () => windowAuthorityStore.listWindowIds(),
              isPairedDeviceScope,
              isRestrictedDeviceScope,
            }),
        });
        const workflowScopeCurrent = (windowId: typeof input.windowId) =>
          turnScopeCurrent(windowId, {
            registeredWindowIds: () => windowAuthorityStore.listWindowIds(),
            isPairedDeviceScope,
            isRestrictedDeviceScope,
          });
        const workflowSource = deps.scriptedWorkflowToolsSlot?.current;
        const workflowTools = scriptedWorkflowToolOffered(workflowSource, {
          hostRun: workflowsHostRun,
          restrictedDevice: isRestrictedDeviceScope(input.windowId),
        })
          ? createScriptedWorkflowTools({
              source: workflowSource,
              turn: {
                hostRun: false,
                caller: {
                  threadId: String(input.thread.id),
                  projectId: String(input.thread.projectId),
                  // The lower of the running turn's level and the thread's own; between
                  // turns there is no running level, so a call then finds no thread.
                  liveLevel: () => {
                    const running = scriptedWorkflowLevelOfFolderThreadAccess(
                      runningFolderTurns.get(String(input.thread.id))?.access,
                    );
                    const stored = scriptedWorkflowLevelOfFolderThreadAccess(
                      folderThreadProjection.read(input.thread.id)?.access,
                    );
                    return running === undefined || stored === undefined
                      ? undefined
                      : lowerScriptedWorkflowLevel(running, stored);
                  },
                  inPlan: () => runningLevel().posture === "plan",
                  fullAccess: () =>
                    runningFolderTurns.get(String(input.thread.id))?.access === "full-access",
                  strict: () => resolveThreadStrict(String(input.thread.id)),
                  threadExists: () =>
                    folderThreadProjection.read(input.thread.id)?.lifecycle === "active" &&
                    !threadMoveHeld(persistence.journal, String(input.thread.id)),
                  allowed: () => workflowScopeCurrent(input.windowId),
                },
                // One ask, made by the service inside its own check, ask, check-again
                // sequence. It is never remembered, because it binds a revision and a digest.
                confirm: async (summary, signal) => {
                  const outcome = await nativeHarnessApprovals.ask({
                    threadId: String(input.thread.id),
                    mode: THREAD_ROUTE.folder,
                    projectId: input.thread.projectId,
                    lead: {
                      hostId: LOCAL_HOST_ID,
                      providerInstanceId: input.thread.providerInstanceId,
                      modelId: input.thread.modelId,
                    },
                    toolName: "provider-action",
                    summary,
                    approvalClass: "workflows.manage",
                    singleUse: true,
                    ...(signal === undefined ? {} : { signal }),
                  });
                  return outcome === "too-many-waiting" ? ("denied" as const) : outcome;
                },
              },
              context: {
                mode: THREAD_ROUTE.folder,
                inPlan: () => runningLevel().posture === "plan",
                fullAccess: () =>
                  runningFolderTurns.get(String(input.thread.id))?.access === "full-access",
                strict: () => resolveThreadStrict(String(input.thread.id)),
                allowed: () => workflowScopeCurrent(input.windowId),
              },
              threadId: String(input.thread.id),
              recordExternalContentIngestion: (mark) => externalContentIngestionStore.record(mark),
              uuid: randomUUID,
            })
          : undefined;
        const documentOwner =
          deps.resolveDocumentAgentBinding && browserSupported && !workflowsHostRun
            ? windowAuthorityStore.currentAuthority(input.windowId)
            : undefined;
        const documentTools =
          documentOwner &&
          documentToolsForTurn(deps.resolveDocumentAgentBinding, {
            windowId: input.windowId,
            context: {
              mode: THREAD_ROUTE.folder,
              threadId: input.thread.id,
              projectId: input.thread.projectId,
            },
            turnId: String(input.turnId),
            providerInstanceId: input.thread.providerInstanceId,
            providerRevision: () => {
              const provider = persistence.readProviderInstance(input.thread.providerInstanceId);
              return provider?.enabled ? String(provider.version) : undefined;
            },
            turn: {
              mode: THREAD_ROUTE.folder,
              inPlan: workInPlan,
              fullAccess: () =>
                runningFolderTurns.get(String(input.thread.id))?.access === "full-access",
              strict: () => resolveThreadStrict(String(input.thread.id)),
              allowed: () => {
                const current = folderThreadProjection.read(input.thread.id);
                const authority = windowAuthorityStore.currentAuthority(input.windowId);
                return (
                  authority !== undefined &&
                  authority.generation === documentOwner.generation &&
                  !isPairedDeviceScope(input.windowId) &&
                  !isRestrictedDeviceScope(input.windowId) &&
                  // Only a window's turn has this tool, so a turn that took
                  // a paired device's message no longer does.
                  !liveTurns.heldToDevice(String(input.thread.id)) &&
                  authorizeFolderThreadForWindow({
                    windowId: input.windowId,
                    threadId: String(input.thread.id),
                  }) &&
                  !threadMoveHeld(persistence.journal, String(input.thread.id)) &&
                  current?.lifecycle === "active" &&
                  current.id === input.thread.id &&
                  current.markedDoneAt === undefined &&
                  current.completedAt === undefined &&
                  current.completionConfirmed !== true &&
                  current.projectId === input.thread.projectId &&
                  current.bindingRevisionId === input.thread.bindingRevisionId &&
                  current.providerInstanceId === input.thread.providerInstanceId &&
                  current.modelId === input.thread.modelId
                );
              },
            },
            running: () => {
              const latest = folderTurnProjection.latestForThread(input.thread.id);
              return (
                latest?.turnId === input.turnId &&
                latest.delivery === undefined &&
                (latest.status === "running" || latest.status === "waiting") &&
                runningFolderTurns.get(String(input.thread.id))?.requestId ===
                  String(latest.requestId)
              );
            },
            journal: createCloudDocumentJournal(persistence.journal),
            record: (mark) => externalContentIngestionStore.record(mark),
            confirm: async (summary, signal, operation) =>
              (await nativeHarnessApprovals.ask({
                threadId: String(input.thread.id),
                mode: THREAD_ROUTE.folder,
                projectId: input.thread.projectId,
                lead: {
                  hostId: LOCAL_HOST_ID,
                  providerInstanceId: input.thread.providerInstanceId,
                  modelId: input.thread.modelId,
                },
                toolName: "provider-action",
                summary,
                approvalClass: `documents.${operation}`,
                singleUse: true,
                signal,
              })) === "approved",
          });
        const outputs = deps.structuredOutputs;
        const workflowOutputTools =
          outputs !== undefined &&
          outputs.heldForTurn(String(input.thread.id), String(input.turnId)) !== undefined
            ? createSubmitOutputTools({
                targetId: String(input.thread.id),
                store: outputs,
                turnId: String(input.turnId),
              })
            : undefined;
        if (
          documentTools === undefined &&
          storageTools === undefined &&
          workflowOutputTools === undefined &&
          pastThreads === undefined &&
          projectMemoryTools === undefined &&
          reportFinishedTools === undefined &&
          secretTools === undefined &&
          terminalTools === undefined &&
          planProposalTools === undefined &&
          threadFolderTools === undefined &&
          connectorsTools === undefined &&
          native === undefined &&
          browser === undefined &&
          sideTaskTools === undefined &&
          threadsTools === undefined &&
          routineTools === undefined &&
          agentsTools === undefined &&
          computer === undefined &&
          canvasTools === undefined &&
          htmlVisualTools === undefined &&
          imageTools === undefined &&
          videoTools === undefined &&
          narration === undefined &&
          transcription === undefined &&
          lookTools === undefined &&
          workflowTools === undefined
        )
          return undefined;
        return verification.track(
          refuseScriptedWorkflowToolInHostScope(
            combineAppManagedToolSets(
              native,
              browser,
              computer,
              sideTaskTools,
              threadsTools,
              routineTools,
              agentsTools,
              canvasTools,
              htmlVisualTools,
              imageTools,
              videoTools,
              narration,
              transcription,
              lookTools,
              pastThreads,
              projectMemoryTools,
              reportFinishedTools,
              secretTools,
              terminalTools,
              planProposalTools,
              threadFolderTools,
              connectorsTools,
              workflowOutputTools,
              documentTools,
              storageTools,
              workflowTools,
            ),
            workflowsHostRun,
          ),
        );
      },
      nativeHarness: nativeHarnessHooks,
      turnFileObserver: new FolderTurnFileObserver(),
      projectStatusFiles: workProjectStatusFiles,
      designSystemFiles: new DesignSystemFiles(),
      threads: folderThreadService,
      peekIssueContextFramed: peekCreateFromIssueFramed,
      consumeIssueContextFramed: consumeCreateFromIssueFramed,
      projects: projectService,
      projection: folderTurnProjection,
      workingDirectories: {
        resolve: resolveBoundThreadWorkingDirectory,
        current: threadWorkingDirectoryCurrent,
      },
      resolveDriver: (providerInstanceId) => {
        const instance = persistence.readProviderInstance(providerInstanceId);
        if (instance === undefined) return undefined;
        return attachWorkRequestRuntime(
          makeConfiguredProviderDriver(instance, configuredDriverOptions),
          () => workRequestRuntime,
        );
      },
      attachments: folderAttachments,
      accountSessionCarrier: makeConfiguredAccountSessionCarrier(
        (instanceId) => persistence.readProviderInstance(instanceId),
        configuredDriverOptions,
      ),
      supportsModelSwitch: (providerInstanceId) =>
        providerRuntimeRegistry.observedState(providerInstanceId)?.capabilities.modelSwitch ===
        "supported",
      selectConversationHandoff: (thread, purpose) =>
        admittedParentWorkContext({
          threadId: thread.id,
          purpose,
          externalContentIngested: readThreadExternalContentTaint(
            persistence.connection,
            String(thread.id),
          ).externalContentIngested,
          readThread: (id) => folderThreadProjection.read(id),
          readTurns: (id) => folderTurnProjection.listForThread(id),
          readImportedHistory: (id) =>
            readImportedConversationHistoryWithForkAncestors({
              journal: persistence.journal,
              threadId: String(id),
              mode: THREAD_ROUTE.folder,
              readThread: (candidateId) => {
                const candidate = folderThreadProjection.read(decodeThreadId(candidateId));
                return candidate === undefined
                  ? undefined
                  : {
                      id: String(candidate.id),
                      projectId: String(candidate.projectId),
                      ...(candidate.forkedFrom === undefined
                        ? {}
                        : { forkedFrom: { threadId: String(candidate.forkedFrom.threadId) } }),
                    };
              },
            }),
        }),
      ...(imageDescriber === undefined
        ? {}
        : {
            describeImages: ({
              threadId,
              projectId,
              providerInstanceId,
              modelId,
              images,
              signal,
            }) =>
              describeTurnImages(imageDescriber, {
                signal,
                scope: { threadId: String(threadId), threadType: "thread.folder" },
                projectId,
                threadModel: modelLabelOf(
                  { persistence, providerRuntimeRegistry },
                  providerInstanceId,
                  modelId,
                ),
                images,
              }),
          }),
      supportsAttachments: (thread) => {
        const observed = providerRuntimeRegistry.observedState(thread.providerInstanceId);
        if (observed?.capabilities.nativeAttachments !== "supported") return false;
        return observed.models.some(
          (model) =>
            String(model.id) === String(thread.modelId) && model.inputModalities.includes("image"),
        );
      },
      takesFileNatively: (thread, mediaType) =>
        providerTakesFileNatively(
          persistence.readProviderInstance(thread.providerInstanceId)?.driverKind,
          providerRuntimeRegistry.observedState(thread.providerInstanceId),
          String(thread.modelId),
          mediaType,
        ),
      resolveSideChatReturns: sideChatReturnContextResolver(
        () => threadMentionService,
        threadOutsideContentMarks,
      ),
      resolveThreadMentionContext: async (input) => {
        const resolved = await threadMentionContextResolver(
          () => threadMentionService,
          threadOutsideContentMarks,
        )(input);
        return resolved.map((mention) => ({
          kind: "user-message" as const,
          text: mention.kind === "resolved" ? mention.text : THREAD_MENTION_UNREADABLE_CONTEXT,
        }));
      },
      resolveFileMentionContext: async ({ fileMentionPaths, windowId, threadId }) =>
        fileMentionContextBlocks(fileMentionService, {
          windowId,
          scope: { mode: THREAD_ROUTE.folder, threadId },
          paths: fileMentionPaths,
        }),
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    // An approved ask to plan first or to leave Plan moves the thread as the
    // person who answered, then ends the turn that asked, unless it entered
    // Plan in place.
    workLevelChangeHolder.port = {
      change: (input) => folderThreadService.changeLevelAtAgentRequest(input),
      endTurn: (threadId) => folderTurnService.endTurnForLevelChange(threadId),
      enteredPlanInPlace: (threadId) => folderTurnService.enteredPlanInPlace(threadId),
    };
    const fileMentionService = new FileMentionService({
      authority: {
        resolveDraftRoot: async (windowId, mode, projectId) => {
          const bootstrap = await projectService.bootstrap(windowId);
          const project = bootstrap.active.find((entry) => String(entry.id) === projectId);
          if (
            project === undefined ||
            project.lifecycle !== "active" ||
            project.type === THREAD_ROUTE.text ||
            project.type !==
              (mode === THREAD_PROTOCOL.checkoutDraft ? THREAD_ROUTE.checkout : THREAD_ROUTE.folder)
          )
            return { kind: "unauthorized" };
          const pinned = await pinFileMentionRoot(project.binding.canonicalRoot);
          return pinned.kind === "ok"
            ? {
                ...pinned,
                extraRoots: await pinFileMentionExtraRoots(projectExtraFolderRoots(project)),
              }
            : pinned;
        },
        resolveCodeRoot: async (windowId, threadId, checkoutId) => {
          try {
            const view = await checkoutThreadService.read(windowId, decodeThreadId(threadId));
            if (String(view.checkout.id) !== checkoutId) return { kind: "unauthorized" };
            const rooted = await roots.resolve(
              windowId,
              view.thread,
              view.checkout,
              codeWorkingDirectoryProbePath,
            );
            const owner = persistence.readProject(view.thread.projectId);
            const extraRoots = await pinFileMentionExtraRoots(
              owner === undefined || owner.type === THREAD_ROUTE.text
                ? []
                : projectExtraFolderRoots(owner),
            );
            if (rooted !== undefined) {
              return {
                kind: "ok",
                rootPath: rooted.rootPath,
                rootIdentity: rooted.rootIdentity,
                extraRoots,
              };
            }
            // A checkout Project may bind a non-Git folder. Mention confinement
            // still routes through the shared fail-closed checkout-root
            // resolver so a missing external linked worktree never falls back
            // to the Project's own folder.
            const project = persistence.readProject(view.thread.projectId);
            const revision =
              project?.type === THREAD_ROUTE.checkout ? project.bindingHistory.at(-1) : undefined;
            if (
              project?.type !== THREAD_ROUTE.checkout ||
              project.lifecycle !== "active" ||
              revision?.revisionId !== view.thread.bindingRevisionId
            ) {
              return { kind: "unauthorized" };
            }
            const resolved = await resolveCodeCheckoutRoot({
              thread: view.thread,
              checkout: view.checkout,
              project,
              loadManagedReceipt: (id) => managedWorktreeReceipts.load(id),
              loadManagedSetForThread: (id) => managedWorktreeSetReceipts.loadSetForThread(id),
              loadExternalLinkedWorktree: (id) => externalLinkedWorktrees.load(id),
              observeRepository: (root, signal) => codeRepository.observe(root, signal),
            });
            if (resolved === undefined) {
              return { kind: "unavailable" };
            }
            const rootPath = resolved.rootPath;
            const metadata = await lstat(rootPath, { bigint: true });
            if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
              return { kind: "unavailable" };
            }
            return {
              kind: "ok",
              rootPath,
              rootIdentity: {
                device: metadata.dev.toString(10),
                inode: metadata.ino.toString(10),
              },
              extraRoots,
            };
          } catch {
            return { kind: "unauthorized" };
          }
        },
        resolveWorkRoot: async (windowId, threadId) => {
          try {
            const thread = await folderThreadService
              .thread(windowId, threadId)
              .catch(() => undefined);
            if (thread === undefined) return { kind: "not-found" };
            const project = persistence.readProject(thread.projectId);
            if (
              project === undefined ||
              project.type !== THREAD_ROUTE.folder ||
              project.lifecycle !== "active"
            ) {
              return { kind: "unauthorized" };
            }
            const latest = project.bindingHistory.at(-1);
            if (
              thread.bindingRevisionId === undefined ||
              latest === undefined ||
              String(thread.bindingRevisionId) !== String(latest.revisionId)
            ) {
              return { kind: "unauthorized" };
            }
            const pinned = await pinFileMentionRoot(project.binding.canonicalRoot);
            return pinned.kind === "ok"
              ? {
                  ...pinned,
                  extraRoots: await pinFileMentionExtraRoots(projectExtraFolderRoots(project)),
                }
              : pinned;
          } catch {
            return { kind: "unavailable" };
          }
        },
      },
    });
    const fileMentionRoutes = createFileMentionRouteHandler({
      service: fileMentionService,
      windowAuthorityStore,
      maxJsonBodySize: MAX_JSON_REQUEST_BODY_SIZE,
    });
    const threadExportService = new ThreadExportService({
      hostId: LOCAL_HOST_ID,
      clock: () => new Date().toISOString(),
      toolCalls: {
        list: (mode, threadId) =>
          listThreadToolCallRecords(persistence.connection, { mode, threadId }),
        read: (mode, threadId, turnId) =>
          readThreadToolCallRecords(persistence.connection, { mode, threadId, turnId }),
      },
      [THREAD_ROUTE.text]: {
        read: (threadId) => {
          try {
            return readToolEnabledTextView(
              persistence,
              decodeThreadId(threadId),
              folderlessThreadService,
            );
          } catch {
            return undefined;
          }
        },
      },
      [THREAD_ROUTE.folder]: {
        read: async (windowId, threadId) => {
          try {
            const id = decodeThreadId(threadId);
            const turns = await folderTurnService.turns(windowId, id);
            const thread = await folderThreadService
              .thread(windowId, threadId)
              .catch(() => undefined);
            if (thread === undefined) return undefined;
            return { thread, turns };
          } catch {
            return undefined;
          }
        },
      },
      [THREAD_ROUTE.checkout]: {
        readThread: async (windowId, threadId) => {
          try {
            const view = await routeCheckoutThreadService.read(windowId, decodeThreadId(threadId));
            return {
              threadId: String(view.thread.id),
              title: view.thread.title,
              projectId: view.thread.projectId,
              version: view.thread.version,
              lastSequence: view.lastSequence,
              providerInstanceId: view.thread.providerInstanceId,
              modelId: view.thread.modelId,
              createdAt: view.thread.createdAt,
              updatedAt: view.thread.updatedAt,
              ...(view.thread.forkedFrom === undefined
                ? {}
                : { forkedFrom: { threadId: String(view.thread.forkedFrom.threadId) } }),
            };
          } catch {
            return undefined;
          }
        },
        conversation: async (windowId, threadId, afterCursor, limit) => {
          const read = routeCheckoutThreadService.conversation;
          if (read === undefined) throw new Error("Conversation is unavailable.");
          return await read(windowId, threadId, afterCursor, limit);
        },
        readEvidence: async (windowId, threadId, operationId, contentId) => {
          const read = routeCheckoutThreadService.readOperationContent;
          if (read === undefined) throw new Error("Operation evidence is unavailable.");
          return await read(windowId, threadId, operationId, contentId);
        },
      },
      hostExport: {
        [THREAD_ROUTE.text]: {
          read: (threadId) => {
            try {
              return folderlessThreadService.read(decodeThreadId(threadId));
            } catch {
              return undefined;
            }
          },
        },
        [THREAD_ROUTE.folder]: {
          read: async (threadId) => {
            try {
              const id = decodeThreadId(threadId);
              const thread = folderThreadService.readForHostExport(id);
              if (thread === undefined) return undefined;
              const turns = folderTurnService.turnsForHostExport(id);
              if (turns === undefined) return undefined;
              return { thread, turns };
            } catch {
              return undefined;
            }
          },
        },
        [THREAD_ROUTE.checkout]: {
          readThread: async (threadId) => {
            try {
              const id = decodeThreadId(threadId);
              const thread =
                checkoutThreadService instanceof CheckoutThreadService
                  ? checkoutThreadService.readForHostExport(id)
                  : persistence.readThreadWithCheckout(id);
              if (thread === undefined) return undefined;
              return {
                threadId: String(thread.id),
                title: thread.title,
                projectId: thread.projectId,
                version: thread.version,
                lastSequence: thread.version,
                providerInstanceId: thread.providerInstanceId,
                modelId: thread.modelId,
                createdAt: thread.createdAt,
                updatedAt: thread.updatedAt,
                ...(thread.forkedFrom === undefined
                  ? {}
                  : { forkedFrom: { threadId: String(thread.forkedFrom.threadId) } }),
              };
            } catch {
              return undefined;
            }
          },
          conversation: async (threadId, afterCursor, limit) => {
            const read = deps.codeOperationRuntime?.conversationForHostExport;
            if (read !== undefined) return await read(threadId, afterCursor, limit);
            const thread =
              checkoutThreadService instanceof CheckoutThreadService
                ? checkoutThreadService.readForHostExport(threadId)
                : persistence.readThreadWithCheckout(threadId);
            if (thread === undefined) throw new Error("Thread is unavailable.");
            return codeBoardEventStore.conversation({
              threadId,
              afterCursor,
              limit,
              providerInstanceId: thread.providerInstanceId,
              checkoutId: thread.checkoutId,
            });
          },
          readEvidence: async (threadId, operationId, contentId) => {
            const read = deps.codeOperationRuntime?.readEvidenceForHostExport;
            if (read === undefined) throw new Error("Operation evidence is unavailable.");
            return await read(threadId, operationId, decodeCodeEvidenceContentId(contentId));
          },
        },
      },
      canvases: persistence.canvasProjection,
      generatedImages: {
        listByScope: (scopeId) => imageJobService.listByScope(scopeId),
      },
      browserCaptures,
    });
    // Resolve the thread again immediately before writing its private document.
    // A hand-off can take minutes, and a checkout or binding can disappear.
    const saveThreadDocument = async ({
      windowId,
      mode,
      threadId,
      projectId,
      title,
      blocks,
      actor,
    }: {
      windowId: WindowId;
      mode: ThreadRoute;
      threadId: string;
      projectId: ProjectId | null;
      title: string;
      blocks: readonly CanvasBlock[];
      actor?: EventActor;
    }): Promise<CanvasCreateResult> => {
      const project =
        projectId === null
          ? undefined
          : (await projectService.bootstrap(windowId)).active.find((p) => p.id === projectId);
      if (
        projectId !== null &&
        (!project || project.lifecycle !== "active" || project.type !== mode)
      ) {
        return {
          kind: "denied",
          denialCode: "unavailable",
          message: "The thread's Project is unavailable.",
        };
      }
      const resolved = resolveCanvasWorkspace({ mode, threadId });
      const currentProjectId =
        mode === THREAD_ROUTE.text
          ? (persistence.readThreadWithoutFolder(decodeThreadId(threadId))?.projectId ?? null)
          : resolved?.projectId;
      if (!resolved || currentProjectId !== projectId) {
        return {
          kind: "denied",
          denialCode: "unavailable",
          message: "The thread's workspace is unavailable.",
        };
      }
      const workspace =
        resolved.kind === THREAD_WORKSPACE.text ? { ...resolved, projectId } : resolved;
      return canvasService.create(
        {
          schemaVersion: 1,
          kind: "canvas-create",
          requestId: randomUUID(),
          intent: "blank",
          hostId: LOCAL_HOST_ID,
          mode,
          workspace,
          originThreadId: threadId,
          title,
          sourceManifest: [],
          requestedAuthority: {
            filesystem: false,
            shell: false,
            git: false,
            network: false,
            tools: false,
            subagents: false,
            executionPolicy: "plan",
            permissionPersistence: "current-session",
          },
        },
        { mode, projectId },
        project === undefined
          ? undefined
          : { id: String(project.id), type: mode, lifecycle: "active" },
        blocks,
        undefined,
        undefined,
        undefined,
        actor,
      );
    };
    const threadExportRoutes = createThreadExportRouteHandler({
      snapshot: async (windowId, body, actor) => {
        try {
          const snapshot = await threadExportService.shareSnapshot(windowId, body);
          if (snapshot) return await saveThreadDocument({ ...snapshot, windowId, actor });
        } catch {
          return {
            kind: "denied",
            denialCode: "unavailable",
            message:
              "This thread could not be prepared for a public link. Check the content and size.",
          };
        }
        return {
          kind: "denied",
          denialCode: "unavailable",
          message: "This thread is unavailable.",
        };
      },
      service: threadExportService,
      windowAuthorityStore,
      videoJobs: videoJobService,
    });
    // One bounded, tool-free request to a thread's own provider, shared with
    // the agent's summary turn in a handover note.
    const threadHandOffProvider: ThreadHandOffProviderPort = {
      readiness: (providerInstanceId) => {
        const instance = persistence.readProviderInstance(providerInstanceId);
        if (instance === undefined || !instance.enabled) return undefined;
        if (personalSignInRefusals(instance)?.refusesBackgroundModelCalls !== undefined)
          return undefined;
        return providerRuntimeRegistry.observedState(providerInstanceId)?.readiness;
      },
      complete: makeThreadHandOffCompletion({
        resolveDriver: (providerInstanceId) => {
          const instance = persistence.readProviderInstance(providerInstanceId);
          if (instance === undefined || !instance.enabled) return undefined;
          if (personalSignInRefusals(instance)?.refusesBackgroundModelCalls !== undefined)
            return undefined;
          try {
            return makeConfiguredProviderDriver(instance, configuredDriverOptions);
          } catch {
            return undefined;
          }
        },
        scratchRoot: (threadId) => {
          const root = join(persistence.dataDirectory, "hand-off-scratch", threadId);
          mkdirSync(root, { recursive: true, mode: 0o700 });
          return root;
        },
        releaseScratchRoot: (threadId) => {
          rmSync(join(persistence.dataDirectory, "hand-off-scratch", threadId), {
            recursive: true,
            force: true,
          });
        },
        uuid: randomUUID,
      }),
    };
    // Hand-off starts from the export cut and keeps its document as a Canvas
    // of the thread, resolved from the thread the way an authoring agent's
    // Canvas is — never from whichever Project the window happens to show.
    const threadHandOffService = new ThreadHandOffService({
      exports: threadExportService,
      provider: threadHandOffProvider,
      documents: {
        save: async (input) => {
          const created = await saveThreadDocument(input);
          if (created.kind !== "accepted") {
            return { kind: "refused", message: created.message };
          }
          return {
            kind: "saved",
            canvasId: String(created.card.canvasId),
            versionId: String(created.card.versionId),
          };
        },
      },
    });
    const threadHandOffRoutes = createThreadHandOffRouteHandler({
      service: threadHandOffService,
      windowAuthorityStore,
    });
    // Work workflow projection: a downstream side channel driven by
    // already-authorized folder thread lifecycle facts, never an independent
    // authority source. `withWorkflowLifecycle` wraps the thread route
    // service so every successful create/lifecycle-change also feeds the
    // rebuildable workflow projection Overview reads from.
    // A goal loop keeps working on a folder thread's goal without a person
    // watching. It runs ordinary folder turns through the same service a person's
    // turn goes through, so it adds no place work happens and no authority the
    // thread did not already have; everything it may or may not do is decided
    // by the domain and journaled here.
    // What a folder turn holds, stated once and shared with the client's loop
    // ceiling. Work and Code share one capability set at the thread's level:
    // a Work session has the shell and Git a Code session at that level has,
    // and the level decides who approves each command and write (see
    // folderTurnPosture). Reach outside the Project stays refused below Full
    // access.
    const FOLDER_TURN_POSTURE = WORK_GOAL_LOOP_CEILING;
    const folderTurnPosture = (threadId: string) => {
      const thread = folderThreadProjection.read(threadId as never);
      if (thread === undefined || thread.lifecycle !== "active") return undefined;
      return {
        ...FOLDER_TURN_POSTURE,
        executionPolicy: folderAccessOf(thread.access).executionPolicy,
      };
    };
    // The host runs each round without a window. Disabling folder threads
    // pauses the loop and blocks a prepared round at turn admission.
    const goalLoopFolderThreadsEnabled = (): boolean =>
      enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
        THREAD_ROUTE.folder,
      );
    const goalLoopEvents = new GoalLoopEventStore({
      journal: persistence.journal,
      uuid: randomUUID,
      clock: () => new Date().toISOString() as never,
      actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    const goalLoopScheduler = new GoalLoopScheduler({
      advance: (threadId) => goalLoopService.advance(threadId),
    });
    const goalLoopService = new GoalLoopService({
      readGoal: (threadId) => goalService.read(threadId).goal,
      recordUsage: (input) => chargeGoalForRound(goalService, input),
      threadAuthority: (threadId) => {
        if (!goalLoopFolderThreadsEnabled()) return undefined;
        try {
          return folderTurnPosture(threadId);
        } catch {
          return undefined;
        }
      },
      // What a folder turn is fixed at. There is no per-turn grant to narrow, so
      // a ceiling asking for less than this is refused when the loop starts
      // rather than quietly ignored on every round.
      modePosture: (threadId) => folderTurnPosture(threadId) ?? FOLDER_TURN_POSTURE,
      // Between rounds a folder thread has nothing pending. Its approvals are
      // asked inside a running turn, and a turn's open requests are
      // interrupted when its provider session ends, so each round's requests
      // end with that round, shell and Git requests included.
      pendingApproval: () => undefined,
      // A Work folder has no checkpoint to mark. Checkpoints anchor a folderless turn
      // or a Code operation; a folder turn records which paths changed, never
      // their contents, so it cannot restore the folder, and Work holds no
      // Git. Asking the checkpoint service anyway was refused every time and
      // paused every loop before its first round. The policy runs a round
      // without one only when a person approves every write it makes.
      markCheckpoint: async () => undefined,
      runRound: createGoalLoopWorkRoundRunner({
        turns: folderTurnService,
        usage: folderTurnUsageStore,
        folderThreadsEnabled: goalLoopFolderThreadsEnabled,
        command: ({ threadId, objective }) => {
          const thread = folderThreadProjection.read(threadId as never);
          if (thread === undefined) {
            throw new Error("The thread this goal loop runs in is unavailable.");
          }
          return {
            kind: THREAD_COMMAND.folder.startTurn,
            requestId: randomUUID(),
            threadId,
            turnId: randomUUID(),
            prompt: objective,
            authority: folderTurnAuthorityFor(thread),
          };
        },
        uuid: randomUUID,
      }),
      scheduleNextRound: (threadId) => goalLoopScheduler.schedule(threadId),
      scheduleFirstRound: (threadId) => goalLoopScheduler.schedule(threadId),
      journal: goalLoopEvents,
      uuid: randomUUID,
      clock: () => new Date().toISOString() as never,
    });
    // Loops come back as the previous host left them; restart continuation
    // decides whether one it found running goes on (wiring/continuation.ts).
    goalLoopService.replay(goalLoopEvents.replay());
    const goalLoopRoutes = createGoalLoopRouteHandler({
      service: goalLoopService,
      windowAuthorityStore,
      authorizeThread: authorizeGoalLoopThread,
    });
    // A goal loop schedules its own rounds, so a person's pause of the
    // thread's harness session must stop it too; it stays paused until a
    // person resumes the loop itself.
    onHarnessPausedByPerson(({ threadId }) => {
      const loop = goalLoopService.read(threadId).loop;
      if (loop?.status !== "running") return;
      void goalLoopService
        .execute({ kind: "pause-goal-loop", threadId, expectedVersion: loop.version })
        .catch(() => undefined);
    });

    const workflowProjection = new WorkflowProjection();
    const workflowEventStore = new WorkflowEventStore({
      journal: persistence.journal,
      uuid: randomUUID,
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    const workflowService = new WorkflowService({
      projection: workflowProjection,
      eventStore: workflowEventStore,
      threads: {
        listFacts: () => folderThreadProjection.listLifecycleFacts(),
      },
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    workflowService.hydrate();
    const folderThreadServiceWithWorkflows = withWorkflowLifecycle({
      threads: folderThreadService,
      workflows: workflowService,
    });
    // A side task's prompt as a thread's next message, through the mode's
    // ordinary turn command on the confirming window: the first message of a
    // thread a start created, or the next turn of the thread that offered it.
    // A Chat command is checked against the thread's journal head version.
    // The projection row's own version lags it once a turn has run, so a
    // "do it here" built from that row was refused as stale on a thread with
    // a reply; the service's read stamps the head version, as the queue does.
    const readFolderlessThreadHead = (threadId: string) => {
      try {
        return readToolEnabledTextView(
          persistence,
          decodeThreadId(threadId),
          folderlessThreadService,
        )?.thread;
      } catch {
        return undefined;
      }
    };
    const sendSideTaskTurn = async ({
      windowId,
      mode,
      threadId,
      prompt,
      sender,
    }: {
      readonly windowId: string;
      readonly mode: ThreadRoute;
      readonly threadId: string;
      readonly prompt: string;
      /** Who wrote the message; absent only when the person's own words are sent. */
      readonly sender?: MessageSender | undefined;
    }): Promise<boolean> => {
      const window = decodeWindowId(windowId);
      const sentBy = sender === undefined ? {} : { sender };
      if (mode === THREAD_ROUTE.text) {
        const thread = readFolderlessThreadHead(threadId);
        if (thread === undefined) return false;
        // A Chat send settles when the reply ends; the side task is started
        // the moment the message is in, so the new thread opens right away.
        return await new Promise<boolean>((resolve) => {
          folderlessThreadService
            .execute(
              {
                kind: THREAD_COMMAND.text.sendTurn,
                threadId: thread.id,
                expectedVersion: thread.version,
                prompt,
              },
              { windowId: window, onTurnAccepted: () => resolve(true), ...sentBy },
            )
            .then(
              () => resolve(true),
              () => resolve(false),
            );
        });
      }
      if (mode === THREAD_ROUTE.folder) {
        const thread = folderThreadProjection.read(decodeThreadId(threadId));
        if (thread === undefined || thread.bindingRevisionId === undefined) return false;
        const result = await folderTurnService.startFirstTurn(
          window,
          {
            kind: THREAD_COMMAND.folder.startTurn,
            requestId: decodeFolderTurnRequestId(randomUUID()),
            threadId: thread.id,
            turnId: decodeFolderTurnId(randomUUID()),
            prompt,
            // The thread's own folder, as the composer and the message queue send
            // it: a fork and a thread with turns may work below the root.
            authority: {
              hostId: LOCAL_HOST_ID,
              projectId: thread.projectId,
              bindingRevisionId: thread.bindingRevisionId,
              workingDirectory: thread.workingDirectory ?? ".",
              ...(thread.workingFolderId === undefined
                ? {}
                : { workingFolderId: thread.workingFolderId }),
              confinementPosture: "project-root-confined",
              providerInstanceId: thread.providerInstanceId,
              modelId: thread.modelId,
            },
          },
          sentBy,
        );
        return result.kind === "accepted";
      }
      const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
      if (
        thread === undefined ||
        routeCheckoutThreadService.stageEvidence === undefined ||
        routeCheckoutThreadService.executeOperation === undefined
      )
        return false;
      // The prompt is staged as evidence first, as the composer does, so the
      // turn records the bytes it was started with.
      const evidence = await routeCheckoutThreadService.stageEvidence(window, thread.id, prompt);
      const result = await routeCheckoutThreadService.executeOperation(
        window,
        {
          kind: "start-provider-turn",
          operationId: decodeCodeOperationId(randomUUID()),
          threadId: thread.id,
          checkoutId: thread.checkoutId,
          sessionId: decodeProviderSessionId(randomUUID()),
          prompt: evidence,
        },
        sentBy,
      );
      return (
        result.kind === "provider-turn-state" &&
        (result.state === "running" || result.state === "waiting")
      );
    };
    /**
     * Starts a thread in a folder or checkout Project as the window that asked and
     * sends it its first message. The caller names the Project, a title and
     * the message; the model and the access level are what New thread gives
     * in that Project, so nothing a caller says can start a thread above it.
     * Only the host names a `level`, a model or a worktree: an agent's launch
     * from another Project, whose level the host decided
     * (`crossProjectLaunchLevel`), which a routine's run may make too. With no
     * `prompt` the thread starts empty, for a caller that marks it first.
     */
    const startProjectThread = async (input: {
      readonly windowId: string;
      readonly projectId: string;
      readonly title: string;
      readonly prompt?: string;
      /** Who wrote the first message, when it was not the person. */
      readonly sender?: MessageSender;
      readonly level?: FolderThreadAccess;
      readonly providerInstanceId?: string;
      readonly modelId?: string;
      readonly modelOptionValues?: ProviderModelOptionValues;
      readonly worktree?: {
        readonly branch?: string;
        readonly baseRef?: string;
        readonly startFromOrigin?: boolean;
      };
      readonly launchDecidedByHost?: true;
    }): Promise<
      | {
          readonly status: "started";
          readonly mode: FolderBoundRoute;
          readonly threadId: string;
          /** False when the thread exists and its first message did not go. */
          readonly messageSent: boolean;
        }
      | { readonly status: "not-started"; readonly message: string }
    > => {
      const notStarted = (message: string) => ({ status: "not-started" as const, message });
      // Once the thread exists, a first send that throws (the host draining,
      // say) is the thread's missing message, not a start that failed:
      // reporting nothing started would leave Navigator without the thread's
      // reference, and a retry would create a second one.
      const sendFirstMessage = async (mode: FolderBoundRoute, threadId: string) => {
        if (input.prompt === undefined) return false;
        try {
          return await sendSideTaskTurn({
            windowId: input.windowId,
            mode,
            threadId,
            prompt: input.prompt,
            sender: input.sender,
          });
        } catch {
          return false;
        }
      };
      try {
        const window = decodeWindowId(input.windowId);
        const project = persistence.readProject(decodeProjectId(input.projectId));
        if (
          project === undefined ||
          project.lifecycle !== "active" ||
          project.type === THREAD_ROUTE.text
        ) {
          return notStarted("That Project is unavailable.");
        }
        if (project.type === THREAD_ROUTE.checkout) {
          if (checkoutThreadService.startProjectThread === undefined) {
            return notStarted("This host cannot start a new thread here.");
          }
          const defaultModel = persistence.readCheckoutSettings()?.settings.defaultModel;
          const providerInstanceId = input.providerInstanceId ?? defaultModel?.providerInstanceId;
          const modelId = input.modelId ?? defaultModel?.modelId;
          const thread = await checkoutThreadService.startProjectThread(window, {
            projectId: project.id,
            title: input.title,
            ...(input.worktree === undefined ? {} : { worktree: input.worktree }),
            ...(input.launchDecidedByHost === true ? { launchDecidedByHost: true as const } : {}),
            ...(input.level === undefined
              ? {}
              : { permissionMode: permissionModeOfFolderThreadAccess(input.level) }),
            ...((input.providerInstanceId === undefined && input.modelId === undefined) ||
            providerInstanceId === undefined ||
            modelId === undefined
              ? {}
              : {
                  model: {
                    providerInstanceId: decodeProviderInstanceId(String(providerInstanceId)),
                    modelId: decodeProviderModelId(String(modelId)),
                  },
                }),
            ...(input.modelOptionValues === undefined
              ? {}
              : { modelOptionValues: input.modelOptionValues }),
          });
          return {
            status: "started",
            mode: THREAD_ROUTE.checkout,
            threadId: String(thread.id),
            messageSent: await sendFirstMessage(THREAD_ROUTE.checkout, String(thread.id)),
          };
        }
        // A launch that names its provider and model needs no default of
        // Settings; one that names neither takes Settings' default.
        const settings = folderThreadProjection.settings();
        const providerInstanceId =
          input.providerInstanceId === undefined
            ? settings?.defaultProviderInstanceId
            : decodeProviderInstanceId(input.providerInstanceId);
        const modelId =
          input.modelId === undefined
            ? settings?.defaultModelId
            : decodeProviderModelId(input.modelId);
        if (providerInstanceId === undefined || modelId === undefined) {
          return notStarted(
            "Choose a default model for folder threads in Settings › Threads first.",
          );
        }
        const binding = project.bindingHistory.at(-1);
        if (binding === undefined) return notStarted("That Project has no folder yet.");
        const threadId = randomUUID();
        // With no level named, the thread takes the Project's own.
        const created = await folderThreadServiceWithWorkflows.execute(window, {
          kind: THREAD_COMMAND.folder.create,
          threadId,
          projectId: project.id,
          title: input.title,
          ...(input.level === undefined ? {} : { access: input.level }),
          providerInstanceId,
          modelId,
          ...(input.modelOptionValues === undefined
            ? {}
            : { modelOptionValues: input.modelOptionValues }),
          hostId: LOCAL_HOST_ID,
          bindingRevisionId: binding.revisionId,
        });
        if (!("kind" in created) || created.kind !== "thread-created") {
          return notStarted("The thread could not be started.");
        }
        return {
          status: "started",
          mode: THREAD_ROUTE.folder,
          threadId,
          messageSent: await sendFirstMessage(THREAD_ROUTE.folder, threadId),
        };
      } catch (error) {
        return notStarted(
          error instanceof Error && error.message.trim().length > 0
            ? error.message
            : "The thread could not be started.",
        );
      }
    };
    const crossProjectLaunchHost = createCrossProjectLaunchHost({
      readProject: (projectId) => {
        try {
          return persistence.readProject(decodeProjectId(projectId));
        } catch {
          return undefined;
        }
      },
      checkoutSettings: () => persistence.readCheckoutSettings()?.settings,
      folderDefaultAccess: () => folderThreadProjection.settings()?.defaultAccess,
      // Code's start refuses a window its own check refuses; Work's create
      // admits any window that reaches the Project, which the tool checked.
      windowMayStartIn: (windowId, project) =>
        project.type !== THREAD_ROUTE.checkout ||
        canAccessCheckoutProject(decodeWindowId(windowId), project.id),
      defaultModel: (mode) => {
        if (mode === THREAD_ROUTE.checkout) {
          const model = persistence.readCheckoutSettings()?.settings.defaultModel;
          return model === undefined
            ? undefined
            : {
                providerInstanceId: String(model.providerInstanceId),
                modelId: String(model.modelId),
              };
        }
        const settings = folderThreadProjection.settings();
        return settings?.defaultProviderInstanceId === undefined ||
          settings.defaultModelId === undefined
          ? undefined
          : {
              providerInstanceId: String(settings.defaultProviderInstanceId),
              modelId: String(settings.defaultModelId),
            };
      },
      providerModels: providerModelsNow,
      isTargetAllowed: (project, providerInstanceId, modelId) => {
        try {
          return deps.isProjectPolicyTargetAllowed(
            project,
            decodeProviderInstanceId(providerInstanceId),
            decodeProviderModelId(modelId),
          );
        } catch {
          return false;
        }
      },
      readModelOptions: (providerInstanceId, modelId) => {
        try {
          return providerRuntimeRegistry
            .observedState(decodeProviderInstanceId(providerInstanceId))
            ?.models.find((model) => String(model.id) === modelId)?.options;
        } catch {
          return undefined;
        }
      },
      startProjectThread: async (input) => {
        const started = await startProjectThread(input);
        return started.status === "started"
          ? { status: "started", mode: started.mode, threadId: started.threadId }
          : started;
      },
      sendTurn: sendSideTaskTurn,
      ...(deps.structuredOutputs === undefined
        ? {}
        : { structuredOutputs: deps.structuredOutputs }),
    });
    /**
     * `octant_threads` for one caller folder thread: a folder turn's own, or the
     * parent thread of a helper, which reads with its parent turn's scope and
     * acts at its own level. Everything but the caller is the host's.
     */
    const folderThreadsToolsFor: FolderThreadsToolsFor = (caller) => {
      const { thread, windowId, reader } = caller;
      // The other open folder threads of this Project (and on person-started turns,
      // every open folder and checkout thread this window can reach plus linked
      // computers), to read and to message: a folder turn carries the messages its
      // siblings left it.
      const fallbackWorkSource = folderSiblingThreadSource(
        {
          threads: () => folderThreadProjection.list(),
          thread: (threadId) => folderThreadProjection.read(threadId),
          activity: observeFolderThreadRuntime,
          turnUpdates: (threadId) => folderTurnProjection.listForThread(threadId),
          mentions: folderThreadMentions,
        },
        windowId,
      );
      const askApproval = caller.askApproval ?? (async () => "unavailable" as const);
      return createThreadsTools({
        mode: THREAD_ROUTE.folder,
        ...(caller.operationId === undefined ? {} : { operationId: caller.operationId }),
        windowId,
        ...(caller.helper === true ? { helper: true } : {}),
        service: siblingThreadsService,
        messaging: agentMessageService,
        ...(caller.helper === true ? {} : { coordinator: workCoordinatorService }),
        source:
          deps.hostSiblingThreadsSlot === undefined
            ? fallbackWorkSource
            : hostSiblingThreadSource({
                slot: deps.hostSiblingThreadsSlot,
                callerMode: THREAD_ROUTE.folder,
                windowId,
                widerView: !isRestrictedDeviceScope(windowId),
                hubReads: caller.hubReads,
                callerProviderInstanceId: reader.providerInstanceId,
                callerModelId: reader.modelId,
                fallback: fallbackWorkSource,
              }),
        callerThreadId: String(thread.id),
        connectorHistory: {
          providerInstanceId: reader.providerInstanceId,
          policy: deps.connectorHistory,
        },
        toolConstraints: [],
        profileDisplayName: "the bound profile",
        lifecycle: folderThreadActionsFor({
          windowId,
          callerProviderInstanceId: reader.providerInstanceId,
          askApproval,
          callerAccess: caller.callerAccess,
        }),
        deviceRestricted: isRestrictedDeviceScope(windowId),
        ...(deps.checkoutThreadReads === undefined ? {} : { codeReads: deps.checkoutThreadReads }),
        // A checkout thread stands in another Project; acting on one, and
        // launching into another Project, go through the host's own
        // paths as this caller's window, with the card on its thread.
        otherModeLifecycle: () =>
          deps.checkoutThreadActionsFor?.({
            windowId,
            callerProviderInstanceId: reader.providerInstanceId,
            askApproval,
            outsideCaller: {
              threadId: String(thread.id),
              projectId: String(thread.projectId),
            },
          }),
        launchAcross: createCrossProjectLaunch({
          uuid: randomUUID,
          clock: () => new Date().toISOString(),
          callerLevel: caller.callerAccess,
          ...crossProjectLaunchHost,
          recordExternalContentIngestion: (mark) => externalContentIngestionStore.record(mark),
          askApproval,
        }),
        // Plan reads its siblings and sends them nothing.
        readPosture: caller.readPosture,
        ...(caller.callerAccess === undefined ? {} : { callerAccess: caller.callerAccess }),
        strict: () => resolveThreadStrict(String(thread.id)),
        askApproval,
        readsPerTurn: () =>
          (persistence.readShellSettings()?.settings ?? defaultShellSettings())
            .siblingThreadReadsPerTurn,
        waitsPerTurn: () =>
          (persistence.readShellSettings()?.settings ?? defaultShellSettings())
            .siblingThreadWaitsPerTurn,
        waitLimitMs: () =>
          (persistence.readShellSettings()?.settings ?? defaultShellSettings())
            .siblingThreadWaitLimitSeconds * 1_000,
        personMessages: () => liveTurns.personMessages(String(thread.id)),
      });
    };
    if (deps.folderThreadActionsSlot !== undefined)
      deps.folderThreadActionsSlot.current = {
        actions: (input) => folderThreadActionsFor(input),
        launchHost: crossProjectLaunchHost,
      };
    followUpCreation.current = {
      [THREAD_ROUTE.text]: folderlessThreadService,
      [THREAD_ROUTE.folder]: folderThreadServiceWithWorkflows,
      [THREAD_ROUTE.checkout]: checkoutThreadService,
      readThreadWithCheckout: (threadId) => persistence.readThreadWithCheckout(threadId),
      readProject: (projectId) => persistence.readProject(projectId),
      isMarkedWithOutsideContent: (threadId) =>
        readThreadExternalContentTaint(persistence.connection, threadId).externalContentIngested,
      hostId: LOCAL_HOST_ID,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    };
    const queueAttachments = createThreadMessageQueueAttachments({
      folderlessThreadStore: folderlessAttachmentStore,
      codeStore: checkoutAttachments,
      workStore: folderAttachments,
      readFolderlessAttachment: (threadId, attachmentId) =>
        readToolEnabledTextView(persistence, decodeThreadId(threadId))?.attachments.find(
          (attachment) => String(attachment.id) === String(attachmentId),
        ),
      discardFolderlessAttachment: (threadId, attachmentId) =>
        folderlessThreadService.discardAttachment(threadId, attachmentId).then(() => undefined),
      isTurnOwned: turnAttachmentOwnership(persistence, folderTurnProjection, "retained"),
      ...(deps.storage && {
        releaseQueuedLinks: deps.storage.releaseQueuedLinks.bind(deps.storage),
      }),
    });
    /**
     * Journals a message on the thread's running turn, as the transcript shows
     * a steered one: the turn that took it is the one running, or the Code
     * turn named. A decline reason the runtime took with its denial is shown
     * the same way, as its answerer's message, and is never marked as typed.
     */
    const recordMessageInTurn = (input: {
      readonly mode: ThreadRoute;
      readonly threadId: string;
      readonly messageId: string;
      readonly body: string;
      readonly turnKey?: string;
      readonly actor?: EventActor;
      /** Who wrote it when it was not the person here. */
      readonly sender?: MessageSender | undefined;
    }): boolean => {
      if (
        input.mode === THREAD_ROUTE.text &&
        readToolEnabledThreadWithoutFolder(persistence, decodeThreadId(input.threadId)) ===
          undefined
      )
        return false;
      const turnKey =
        input.turnKey ??
        (input.mode === THREAD_ROUTE.text
          ? // The turn holding the running attempt: Regenerate can run an older one.
            folderlessTurnRunning(
              persistence.readFolderlessThreadView(decodeThreadId(input.threadId))?.turns ?? [],
            )?.id
          : input.mode === THREAD_ROUTE.folder
            ? folderTurnProjection.latestForThread(decodeThreadId(input.threadId))?.requestId
            : persistence.journal.latestThreadEvents({
                aggregateType: THREAD_PROTOCOL.checkoutOperation,
                threadId: input.threadId,
                kind: "conversation-turn-started",
                limit: 1,
              })[0]?.aggregateId);
      if (turnKey === undefined) return false;
      const record = journalThreadMessageSteered(persistence.journal, {
        mode: input.mode,
        threadId: input.threadId,
        turnKey: String(turnKey),
        messageId: input.messageId,
        body: input.body,
        steeredAt: new Date().toISOString(),
        sender: input.sender,
        uuid: randomUUID,
        actor: input.actor ?? { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      });
      // Work keeps its turns in memory; the journal rebuilds them at start.
      if (input.mode === THREAD_ROUTE.folder) folderTurnService.showSteeredMessage(record);
      return true;
    };
    declineReasonHolder.record = recordDeclineReasonAsMessageSent({
      record: ({ messageId, ...input }) => {
        recordMessageInTurn({ ...input, messageId: messageId ?? randomUUID() });
      },
      service: threadSecretFacts.service,
    });
    const threadMessageQueuePort = createThreadMessageQueuePort({
      persistence,
      cleanedUpWorktree: cleanedUpWorktreeOf((id) => managedWorktreeReceipts.load(id)),
      journal: persistence.journal,
      [THREAD_ROUTE.text]: folderlessThreadService,
      [THREAD_ROUTE.folder]: {
        readThread: (id) => folderThreadProjection.read(id),
        listTurns: (id) => folderTurnProjection.listForThread(id),
        startFirstTurn: (windowId, command, admissionOptions) =>
          folderTurnService.startFirstTurn(windowId, command, admissionOptions),
      },
      [THREAD_ROUTE.checkout]: routeCheckoutThreadService,
      turnUnderWay: ({ mode, threadId }) => {
        switch (mode) {
          case THREAD_ROUTE.text:
            return folderlessThreadService.turnUnderWay(decodeThreadId(threadId));
          case THREAD_ROUTE.folder:
            return folderTurnService.turnUnderWay(decodeThreadId(threadId));
          case THREAD_ROUTE.checkout:
            return deps.codeOperationRuntime?.turnUnderWay?.(threadId) === true;
        }
      },
      compacting: (scope) =>
        contextHarness.compactionRunning(
          decodeContextSubjectRef({
            aggregateType: THREAD_STREAM_BY_ROUTE[scope.mode],
            aggregateId: scope.threadId,
          }),
        ),
      isModeEnabled: (mode) =>
        enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
          mode,
        ),
      ...createThreadMessageQueueAuthority({
        // The host's own scope is never a window. It reaches a queue only to
        // let a thread's queued messages follow the continuation it started
        // after a restart, in a Project of the thread's own mode.
        isLocalWindowLive: (windowId) =>
          isRoutineHostScope(windowId) ||
          windowAuthorityStore.listWindowIds().some((id) => String(id) === String(windowId)),
        isPairedDevice: isPairedDeviceScope,
        // Only a device the person paired has a level; the queue holds one
        // below Full to its catalogue and an unproved one to its own.
        deviceAccessLevel: (windowId) =>
          readDeviceApprovedByPerson(persistence.connection, String(windowId))
            ? readDeviceAccessLevel(persistence.connection, String(windowId))
            : undefined,
        localWindowCanAccess: (windowId, mode, projectId) => {
          if (isRoutineHostScope(windowId) && mode === THREAD_ROUTE.folder)
            return (
              projectId !== undefined &&
              persistence.readProject(projectId)?.type === THREAD_ROUTE.folder
            );
          if (mode === THREAD_ROUTE.text)
            return (
              projectId === undefined ||
              persistence.readProject(projectId)?.type === THREAD_ROUTE.text
            );
          if (projectId === undefined) return false;
          return mode === THREAD_ROUTE.checkout
            ? canAccessCheckoutProject(windowId, projectId)
            : windowHoldsProject(windowId, projectId, mode);
        },
        projectType: (projectId) => persistence.readProject(projectId)?.type,
        hasActiveCheckoutProject: (projectId) =>
          codeProjectAccess.hasActiveCheckoutProject(projectId),
      }),
      effectiveCheckoutThread: (windowId, thread) =>
        codeSessionAuthority.effectiveThread(windowId, thread),
      recoveryRequired: (threadId) =>
        nativeHarnessSessions.read(threadId)?.session.status === "recovery-required",
      attachments: queueAttachments,
      steering: {
        liveTurn: (threadId) => liveTurns.answeringConnection(threadId),
        admit: createPersonSteering({
          isLocalWindowLive: (windowId) => windowAuthorityStore.listWindowIds().includes(windowId),
          isPairedDevice: isPairedDeviceScope,
          isRestrictedDevice: isRestrictedDeviceScope,
          levels: (scope, windowId) => {
            if (scope.mode === THREAD_ROUTE.text) return "none";
            if (scope.mode === THREAD_ROUTE.folder) {
              const running = folderTurnService.runningTurnAccess(String(scope.threadId));
              const own = folderThreadProjection.read(decodeThreadId(scope.threadId))?.access;
              return running === undefined || own === undefined ? undefined : { running, own };
            }
            const turn = codeActiveTurns.get(String(scope.threadId));
            const thread = persistence.readThreadWithCheckout(decodeThreadId(scope.threadId));
            if (turn === undefined || thread === undefined) return undefined;
            const levelOf = (checkoutSource: ThreadWithCheckout) =>
              folderAccessOfMode(permissionModeOf(checkoutSource));
            return {
              // As the turn runs: with its own window's session grant.
              running: levelOf(
                threadWithActiveTurnPosture(
                  codeSessionAuthority.effectiveThread(turn.windowId, thread),
                  codeActiveTurns,
                ),
              ),
              own: levelOf(codeSessionAuthority.effectiveThread(windowId, thread)),
            };
          },
          holdToDevice: (threadId) => liveTurns.holdToDevice(threadId),
        }),
        // The turn that took the message was running when the runtime accepted it.
        recordSteered: ({ scope, messageId, windowId, body, typedByPerson, sender }) => {
          const threadId = String(scope.threadId);
          const recorded = recordMessageInTurn({
            mode: scope.mode,
            threadId,
            messageId: String(messageId),
            body,
            sender,
            // A device's message names the device, as its queue changes do.
            ...(isPairedDeviceScope(windowId)
              ? {
                  actor: eventActorForPrincipal({
                    kind: "remote-device",
                    deviceId: String(windowId),
                  }),
                }
              : {}),
          });
          // The message is its own mark: it entered a turn the person did not
          // start with it, so only its own mark makes it their typed words.
          if (recorded && typedByPerson) {
            personMemoryAccess.markTurnTyped({
              mode: scope.mode,
              threadId,
              turnId: String(messageId),
            });
          }
        },
      },
    });
    const threadMessageQueue = new ThreadMessageQueueService({
      admitPrompt: admitComposerPrompt,
      questions: liveTurns,
      connection: persistence.connection,
      journal: persistence.journal,
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      clock: () => new Date().toISOString(),
      // A device the host's own person paired manages the queue as a window
      // does; any other device keeps to its own messages.
      isRestrictedDevice: isRestrictedDeviceScope,
      onSteeringChanged: () => machineChangeFeed.publish(["thread-message-queue"]),
      deviceActor: (scopeId) =>
        isPairedDeviceScope(scopeId)
          ? eventActorForPrincipal({ kind: "remote-device", deviceId: String(scopeId) })
          : undefined,
      port: {
        ...threadMessageQueuePort,
        // A checkout turn checks the Project against the request that sent it. A
        // message a paired device queued is dispatched with no request, so
        // its admission runs as that device's, judged on its pairing now.
        admit: (input) =>
          isPairedDeviceScope(input.windowId)
            ? codeProjectAccess.runQueuedDeviceDispatch(input.windowId, () =>
                threadMessageQueuePort.admit(input),
              )
            : threadMessageQueuePort.admit(input),
      },
    });
    yield* Effect.promise(() => threadMessageQueue.recover());
    const sideTaskTurnReaders = {
      folderlessTurns: (threadId: string) =>
        readToolEnabledTextView(persistence, decodeThreadId(threadId))?.turns,
      folderTurns: (threadId: string) =>
        folderTurnProjection.listForThread(decodeThreadId(threadId)),
      checkoutTurns: (threadId: string) =>
        checkoutThreadTurns(
          (page) => codeBoardEventStore.conversation(page),
          decodeThreadId(threadId),
        ),
    };
    sideTaskHost.current = {
      offeringTurn: (input) => offeringTurnStanding(sideTaskTurnReaders, input),
      sendTurn: sendSideTaskTurn,
      continueHere: (input) =>
        continueInThread(
          { queue: threadMessageQueue, sendTurn: sendSideTaskTurn, uuid: randomUUID },
          input,
        ),
      // The receipt's live state reads the same navigation projections the
      // sidebar rows do, so the two never disagree. A child the window's
      // navigation does not list answers nothing rather than guessing.
      childStates: (windowId) => {
        const window = decodeWindowId(windowId);
        const readFolderlessThread = async () => folderlessThreadService.navigation();
        const readWork = async () => folderThreadServiceWithWorkflows.navigation(window);
        const readCode = async () => routeCheckoutThreadService.navigation(window);
        let textThread: ReturnType<typeof readFolderlessThread> | undefined;
        let folderSource: ReturnType<typeof readWork> | undefined;
        let checkoutSource: ReturnType<typeof readCode> | undefined;
        return async ({ mode, threadId }) => {
          try {
            if (mode === THREAD_ROUTE.text) {
              const navigation = await (textThread ??= readFolderlessThread());
              const thread = navigation.threads.find((t) => String(t.id) === threadId);
              if (thread === undefined) return undefined;
              return sideTaskChildState({
                executing: thread.executing,
                awaitingInput: thread.awaitingInput === true,
                followUp: thread.followUpOpen,
              });
            }
            if (mode === THREAD_ROUTE.folder) {
              const navigation = await (folderSource ??= readWork());
              const thread = navigation.threads.find((t) => String(t.id) === threadId);
              const runtime = navigation.runtime.find(
                (entry) => String(entry.threadId) === threadId,
              );
              if (thread === undefined || runtime === undefined) return undefined;
              // The row's due reminder is the Project's, filed under its newest
              // thread, so it says nothing of what this child asks.
              return sideTaskChildState({
                executing: runtime.executing,
                // A limit stop is not input on the row, released or not, but
                // the child is still stopped and the receipt keeps saying so.
                awaitingInput:
                  observeFolderThreadRuntime(decodeThreadId(threadId)).awaitingInput === true,
              });
            }
            const navigation = await (checkoutSource ??= readCode());
            const thread = navigation.threads.find((t) => String(t.id) === threadId);
            const runtime = navigation.runtime.find((entry) => String(entry.threadId) === threadId);
            if (thread === undefined || runtime === undefined) return undefined;
            const followUp = await routeCheckoutThreadService.readFollowUp?.(
              window,
              decodeThreadId(threadId),
            );
            return sideTaskChildState({
              executing: runtime.executing,
              awaitingInput: runtime.awaitingInput === true,
              followUp: followUpAwaitsPerson(followUp?.followUp),
              lifecycle: thread.lifecycle,
            });
          } catch {
            return undefined;
          }
        };
      },
    };
    // The same facts the receipt shows, read by the host for itself: which
    // window asks to settle a thread does not change what its child is doing.
    threadUnfinishedWorkHost.childStanding = createSideTaskChildStanding({
      textThreadRow: (threadId) => folderlessThreadService.navigationRow(decodeThreadId(threadId)),
      folderThread: (threadId) => folderThreadProjection.read(decodeThreadId(threadId)),
      folderRuntime: (threadId) => observeFolderThreadRuntime(decodeThreadId(threadId)),
      checkoutThread: (threadId) => persistence.readThreadWithCheckout(decodeThreadId(threadId)),
      checkoutActivity: (threadId) =>
        checkoutThreadService instanceof CheckoutThreadService
          ? checkoutThreadService.threadActivity(decodeThreadId(threadId))
          : {},
      codeFollowUpOpen: (threadId) =>
        followUpAwaitsPerson(
          readCheckoutThreadFollowUp(persistence.connection, decodeThreadId(threadId)),
        ),
    });
    restartContinuation.current = async ({ threadId, windowId, mode }) => {
      if (mode === THREAD_ROUTE.text)
        folderlessThreadService.settleCutOffTurns(decodeThreadId(threadId));
      const recoveryIdentity = nativeHarnessSessions.recoveryIdentity(threadId);
      return recoveryIdentity === undefined
        ? {
            kind: "refused",
            message: "This thread no longer needs restart recovery. Refresh it before continuing.",
          }
        : queueRestartContinuation(threadMessageQueue, {
            threadId,
            windowId: decodeWindowId(windowId),
            mode,
            recoveryIdentity,
          });
    };
    onWindowRevoked((windowId) => {
      void threadMessageQueue
        .revokeWindow(windowId)
        .catch(() => console.error("Queued message authority could not be revoked."));
    });
    guardFolderlessAttachmentPurge(async (threadId) => {
      const result = await threadMessageQueue.purgeThread(
        decodeThreadMessageQueueScope({ mode: THREAD_ROUTE.text, threadId }),
      );
      if (result.status !== "released")
        throw new Error("Queued attachments could not be released.");
    });
    yield* Effect.promise(() => folderlessThreadService.recoverPendingDeletions());
    // Accepted queue items retain images before draft recovery removes uploads
    // whose composer disappeared during the previous host process.
    yield* Effect.promise(() => folderlessThreadService.recoverManagedAttachments());
    yield* Effect.promise(() => checkoutAttachments.recover());
    yield* Effect.promise(() => folderAttachments.recover());
    yield* Effect.promise(() => conversationInputTransfer.recover());
    const advanceMessageQueue = () => {
      void threadMessageQueue
        .tick()
        .catch(() => console.error("The message queue could not advance."));
    };
    const unsubscribeMessageQueue = persistence.journal.subscribeCommitted((append) => {
      void threadMessageQueue
        .onCommittedAppend(append)
        .catch(() => console.error("The message queue could not process a thread change."));
    });
    // A wake-up's turn starts the way a message wake's does: the host starts
    // it as itself and admission rechecks the thread, its Project and its
    // authority, at the thread's own level. A thread with a turn running is
    // busy, and the wake-up waits for it.
    const folderThreadWakeupPort: ThreadWakeupModePort = {
      threadOpen: (threadId) => {
        try {
          return folderThreadProjection.read(decodeThreadId(threadId))?.lifecycle === "active";
        } catch {
          return false;
        }
      },
      startTurn: async (threadId, prompt, submissionId, current) => {
        if (
          !enabledModes(
            persistence.readShellSettings()?.settings ?? defaultShellSettings(),
          ).includes(THREAD_ROUTE.folder)
        ) {
          return { status: "refused", message: "Folder threads are turned off on this host." };
        }
        const thread = folderThreadProjection.read(decodeThreadId(threadId));
        if (thread === undefined || thread.bindingRevisionId === undefined) {
          return { status: "refused", message: "The thread is unavailable." };
        }
        const requestId = submissionId ?? randomUUID();
        if (
          submissionId !== undefined &&
          folderTurnProjection.lookup(decodeFolderTurnRequestId(requestId))?.threadId === thread.id
        ) {
          return { status: "started", turnId: requestId };
        }
        if (
          folderTurnService.isTurnActive(thread.id) ||
          folderTurnService.isTurnStarting(thread.id)
        ) {
          return { status: "busy" };
        }
        return await wakeupTurnOutcome(
          folderTurnService.startHostTurn(
            ROUTINE_HOST_SCOPE_ID,
            {
              kind: THREAD_COMMAND.folder.startTurn,
              requestId: decodeFolderTurnRequestId(requestId),
              threadId: thread.id,
              turnId: decodeFolderTurnId(submissionId ?? randomUUID()),
              prompt,
              authority: {
                hostId: LOCAL_HOST_ID,
                projectId: thread.projectId,
                bindingRevisionId: thread.bindingRevisionId,
                workingDirectory: thread.workingDirectory ?? ".",
                ...(thread.workingFolderId === undefined
                  ? {}
                  : { workingFolderId: thread.workingFolderId }),
                confinementPosture: "project-root-confined",
                providerInstanceId: thread.providerInstanceId,
                modelId: thread.modelId,
              },
            },
            {
              sender: threadWakeupSender(threadId, prompt),
              ...(current === undefined ? {} : { admissionCurrent: current }),
            },
          ),
          requestId,
        );
      },
    };
    // The runtime's own turn runs at the thread's level as the host, like a
    // wake-up's, and takes up the session the last turn left; its prompt is
    // never sent, it records why the turn exists. A thread with a turn
    // starting or running is busy, and the keeper asks again shortly.
    startFolderRuntimeTurn = async (key) => {
      if (!key.startsWith(THREAD_PROTOCOL.folderSessionPrefix))
        return { status: "refused", message: "That provider session belongs to another thread." };
      if (
        !enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
          THREAD_ROUTE.folder,
        )
      )
        return { status: "refused", message: "Folder threads are turned off on this host." };
      let thread: ReturnType<typeof folderThreadProjection.read>;
      try {
        thread = folderThreadProjection.read(
          decodeThreadId(key.slice(THREAD_PROTOCOL.folderSessionPrefix.length)),
        );
      } catch {
        thread = undefined;
      }
      if (thread === undefined || thread.bindingRevisionId === undefined)
        return { status: "refused", message: "The thread is unavailable." };
      if (folderTurnService.isTurnActive(thread.id) || folderTurnService.isTurnStarting(thread.id))
        return { status: "busy" };
      try {
        const result = await folderTurnService.startFirstTurn(
          ROUTINE_HOST_SCOPE_ID,
          {
            kind: THREAD_COMMAND.folder.startTurn,
            requestId: decodeFolderTurnRequestId(randomUUID()),
            threadId: thread.id,
            turnId: decodeFolderTurnId(randomUUID()),
            prompt: RUNTIME_STARTED_TURN_PROMPT,
            authority: {
              hostId: LOCAL_HOST_ID,
              projectId: thread.projectId,
              bindingRevisionId: thread.bindingRevisionId,
              workingDirectory: thread.workingDirectory ?? ".",
              ...(thread.workingFolderId === undefined
                ? {}
                : { workingFolderId: thread.workingFolderId }),
              confinementPosture: "project-root-confined",
              providerInstanceId: thread.providerInstanceId,
              modelId: thread.modelId,
            },
          },
          { runtimeTurn: true, sender: { kind: "wake" } },
        );
        return result.kind === "accepted"
          ? { status: "started" }
          : { status: "refused", message: "The turn was not admitted." };
      } catch (error) {
        return {
          status: "refused",
          message: error instanceof Error ? error.message : "The turn was not admitted.",
        };
      }
    };
    // A folder thread's live tasks are read and stopped by a window on this
    // host holding its Project, as a checkout thread's are; a paired device does
    // not see them yet. Its outside sessions answer only the person, and the
    // turn service judges the thread, its Project and folder.
    const workSessionRoutes = createWorkSessionRouteHandler({
      windowAuthorityStore,
      canOpenThread: (windowId, threadId) => {
        const device = isPairedDeviceScope(windowId);
        if (device && isRestrictedDeviceScope(windowId)) return false;
        try {
          const thread = folderThreadProjection.read(threadId);
          if (thread === undefined) return false;
          return device
            ? persistence.readProject(thread.projectId)?.type === THREAD_ROUTE.folder
            : windowHoldsProject(windowId, thread.projectId, THREAD_ROUTE.folder);
        } catch {
          return false;
        }
      },
      liveTasks: (threadId) => outlivingFolderSessions.liveTasks(folderSessionKey(threadId)),
      stopLiveTasks: (threadId) => outlivingFolderSessions.stopThread(folderSessionKey(threadId)),
      isPerson: (windowId) => !isRoutineHostScope(windowId) && !isRestrictedDeviceScope(windowId),
      nativeSessions: (windowId, threadId) => folderTurnService.nativeSessions(windowId, threadId),
      adoptNativeSession: (windowId, threadId, nativeSessionId, actor) =>
        folderTurnService.adoptNativeSession(windowId, threadId, nativeSessionId, actor),
    });
    const isFolderCoordinatorThread = (threadId: string): boolean => {
      let thread: ThreadWithFolderGrant | undefined;
      try {
        thread = folderThreadProjection.read(decodeThreadId(threadId));
      } catch {
        return false;
      }
      if (thread === undefined) return false;
      if (
        thread.lifecycle === "active" &&
        thread.coordinatorThreadId === undefined &&
        folderThreadProjection.projectConversationId(thread.projectId) === thread.id
      ) {
        return true;
      }
      return readsAsWorkCoordinator({
        thread: {
          id: thread.id,
          projectId: thread.projectId,
          lifecycle: thread.lifecycle,
          coordinatorThreadId: thread.coordinatorThreadId,
        },
        designation: workCoordinatorProjection.readDesignation(thread.projectId),
      });
    };
    const startWorkHostTurn = async (
      threadId: string,
      prompt: string,
      sender: MessageSender,
    ): Promise<
      | { readonly status: "started"; readonly turnId: string }
      | { readonly status: "refused"; readonly message: string }
    > => {
      const thread = folderThreadProjection.read(decodeThreadId(threadId));
      if (thread === undefined || thread.bindingRevisionId === undefined) {
        return { status: "refused", message: "The thread is unavailable." };
      }
      const requestId = randomUUID();
      // The host starts the turn as itself, as a routine's run is started;
      // admission rechecks the thread, its Project and its authority, and
      // the turn runs at the thread's own level.
      const result = await folderTurnService.startFirstTurn(
        ROUTINE_HOST_SCOPE_ID,
        {
          kind: THREAD_COMMAND.folder.startTurn,
          requestId: decodeFolderTurnRequestId(requestId),
          threadId: thread.id,
          turnId: decodeFolderTurnId(randomUUID()),
          prompt,
          authority: {
            hostId: LOCAL_HOST_ID,
            projectId: thread.projectId,
            bindingRevisionId: thread.bindingRevisionId,
            workingDirectory: thread.workingDirectory ?? ".",
            ...(thread.workingFolderId === undefined
              ? {}
              : { workingFolderId: thread.workingFolderId }),
            confinementPosture: "project-root-confined",
            providerInstanceId: thread.providerInstanceId,
            modelId: thread.modelId,
          },
        },
        { sender },
      );
      return result.kind === "accepted"
        ? { status: "started", turnId: requestId }
        : { status: "refused", message: "The turn was not admitted." };
    };
    const workCoordinatorCounts = createCoordinatorCountStore(persistence.connection);
    // A message wakes a folder thread whose switch is on, as it wakes a Code
    // thread, counted in the store Code's wakes use so a restart keeps the
    // hourly and round bounds.
    const workMessageWake = new WorkMessageWake({
      messageWakeDefaults: () => {
        const settings = persistence.readShellSettings()?.settings ?? defaultShellSettings();
        return { wakesPerHour: settings.messageWakesPerHour, rounds: settings.messageWakeRounds };
      },
      readThread: (threadId) => {
        let thread: ReturnType<typeof folderThreadProjection.read>;
        try {
          thread = folderThreadProjection.read(decodeThreadId(threadId));
        } catch {
          return undefined;
        }
        return thread === undefined
          ? undefined
          : {
              lifecycle: thread.lifecycle,
              messageWake: thread.messageWake === true,
              completed: thread.completedAt !== undefined,
              access: thread.access,
              ...(thread.coordinatorThreadId === undefined
                ? {}
                : { coordinatorThreadId: String(thread.coordinatorThreadId) }),
              ...(thread.coordinatorWakeOff === true ? { coordinatorWakeOff: true } : {}),
            };
      },
      turnActive: (threadId) => folderTurnService.isTurnActive(decodeThreadId(threadId)),
      latestTurnId: (threadId) => {
        const latest = folderTurnProjection.latestForThread(decodeThreadId(threadId));
        return latest === undefined ? undefined : String(latest.requestId);
      },
      startHostTurn: startWorkHostTurn,
      counts: workCoordinatorCounts,
      now: () => Date.now(),
      onError: (message, error) => console.error(`[folder-wake] ${message}`, error),
    });
    const workCoordinatorService = new WorkCoordinatorService({
      linkedWorkers: () => deps.hostSiblingThreadsSlot?.currentRemoteActions()?.linkedWorkers,
      isProjectConversation: (thread) =>
        folderThreadProjection.projectConversationId(thread.projectId) === thread.id,
      hasProjectConversations: () => folderThreadProjection.hasProjectConversations(),
      journal: persistence.journal,
      projection: workCoordinatorProjection,
      readProject: (projectId) => persistence.readProject(projectId),
      readThread: (threadId) => folderThreadProjection.read(threadId),
      readThreads: () => folderThreadProjection.list(),
      readSettings: () => folderThreadProjection.settings(),
      canAccessProject: (windowId, projectId) =>
        isPairedDeviceScope(windowId)
          ? persistence.readProject(projectId)?.type === THREAD_ROUTE.folder
          : windowHoldsProject(windowId, projectId, THREAD_ROUTE.folder),
      providerKnown: (providerInstanceId) => {
        try {
          return (
            persistence.readProviderInstance(decodeProviderInstanceId(providerInstanceId)) !==
            undefined
          );
        } catch {
          return false;
        }
      },
      providerModels: providerModelsNow,
      readModelOptions: (providerInstanceId, modelId) => {
        try {
          return providerRuntimeRegistry
            .observedState(decodeProviderInstanceId(providerInstanceId))
            ?.models.find((model) => String(model.id) === modelId)?.options;
        } catch {
          return undefined;
        }
      },
      isMarked: (threadId) =>
        readThreadExternalContentTaint(persistence.connection, threadId).externalContentIngested,
      isStrict: (threadId) => resolveThreadStrict(threadId),
      threadState: (threadId) => {
        const thread = folderThreadProjection.read(threadId);
        if (thread === undefined) return undefined;
        return folderSiblingThreadState(thread, {
          activity: observeFolderThreadRuntime,
          turnUpdates: (id) => folderTurnProjection.listForThread(id),
        }).state;
      },
      latestTurn: (threadId) => {
        const latest = folderTurnProjection.latestForThread(threadId);
        return latest === undefined
          ? undefined
          : {
              id: latest.requestId,
              failed: folderTurnFailed(latest),
              stopped: latest.status === "cancelled",
            };
      },
      resolveWorkingDirectory: resolveBoundThreadWorkingDirectory,
      createThread: async (windowId, creation, executionContext) => {
        try {
          return await folderThreadServiceWithWorkflows.execute(
            windowId,
            creation,
            executionContext,
          );
        } catch (error) {
          if (error instanceof FolderThreadServiceError) {
            return { kind: "creation-not-started", failure: error.failure };
          }
          throw error;
        }
      },
      startHostTurn: (threadId, prompt, sender) =>
        startWorkHostTurn(String(threadId), prompt, sender),
      enableMessageWake: (threadId, actor) =>
        folderThreadService.enableMessageWakeForCoordinator(threadId, actor),
      counts: workCoordinatorCounts,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      now: () => Date.now(),
      onWorkerNotice: (notice) => workMessageWake.wakeForWorkerNotice(notice),
      onWorkerStarted: (input) => workMessageWake.workerStarted(input),
      workerChangeWouldWake: (threadId) => workMessageWake.workerChangeWouldWake(String(threadId)),
    });
    const workCoordinatorSweepTimer = setInterval(() => {
      void workCoordinatorService.sweep().catch((error: unknown) => {
        console.error("[folder-coordinator] Sweep failed.", error);
      });
    }, 5_000);
    workCoordinatorSweepTimer.unref();
    yield* Effect.addFinalizer(() => Effect.sync(() => clearInterval(workCoordinatorSweepTimer)));
    const unsubscribeWorkMessageWake = persistence.journal.subscribeCommitted((append) =>
      workMessageWake.onCommittedEvents(append.events),
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => unsubscribeWorkMessageWake()));
    const messageQueueTimer = setInterval(advanceMessageQueue, 1000);
    const stopEventLoopLagDetector = startEventLoopLagDetector();
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        stopEventLoopLagDetector();
        clearInterval(messageQueueTimer);
        unsubscribeMessageQueue();
        threadMessageQueue.dispose();
        await threadMessageQueue.awaitIdle();
      }),
    );
    const closeSecretCards = closeSecretCardsOnMessage(threadSecretFacts.service);
    const threadMessageQueueRoutes = createThreadMessageQueueRouteHandler({
      service: threadMessageQueue,
      windowAuthorityStore,
      onMessageSent: closeSecretCards,
      onPersonWrote: (scope) => liveTurns.personWrote(String(scope.threadId)),
    });
    // A wake-up is read and cancelled where its thread can be opened: a
    // window holding the folder Project, or reaching the checkout Project. A device
    // the host's own person paired holds no workspace and reaches a thread as
    // its own send would: any folder Project's, any active checkout Project's.
    const canOpenWorkspaceThread = (
      windowId: WindowId,
      mode: FolderBoundRoute,
      threadId: string,
    ): boolean => {
      const device = isPairedDeviceScope(windowId);
      if (device && isRestrictedDeviceScope(windowId)) return false;
      try {
        if (mode === THREAD_ROUTE.folder) {
          const thread = folderThreadProjection.read(decodeThreadId(threadId));
          if (thread === undefined) return false;
          return device
            ? persistence.readProject(thread.projectId)?.type === THREAD_ROUTE.folder
            : windowHoldsProject(windowId, thread.projectId, THREAD_ROUTE.folder);
        }
        const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
        if (thread === undefined) return false;
        return device
          ? codeProjectAccess.hasActiveCheckoutProject(thread.projectId)
          : canAccessCheckoutProject(windowId, thread.projectId);
      } catch {
        return false;
      }
    };
    const threadWakeupRoutes = createThreadWakeupRouteHandler({
      service: () => threadWakeups.service,
      windowAuthorityStore,
      canOpenThread: canOpenWorkspaceThread,
    });
    return {
      sendThreadTurn: sendSideTaskTurn,
      startProjectThread,
      canOpenWorkspaceThread,
      fileMentionRoutes,
      fileMentionService,
      goalLoopRoutes,
      outlivingFolderSessions,
      goalLoopService,
      threadExportRoutes,
      threadExportService,
      threadHandOffProvider,
      threadHandOffRoutes,
      threadMessageQueue,
      threadMessageQueueRoutes,
      threadWakeupRoutes,
      workSessionRoutes,
      folderThreadWakeupPort,
      workArtifactProjection,
      workCoordinatorService,
      folderThreadService,
      folderThreadMentions,
      folderThreadReads,
      folderThreadsToolsFor,
      observeFolderThreadRuntime,
      onFolderTurnCancelled,
      folderThreadServiceWithWorkflows,
      folderTurnService,
      workflowService,
    };
  });
}

export type FolderThreadWiring = Effect.Success<ReturnType<typeof wireFolderThreads>>;

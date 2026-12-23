import { readToolEnabledChatThread, readToolEnabledChatView } from "../chat/chatToolAuthority";
import {
  documentToolsForTurn,
  type ResolveDocumentAgentBinding,
} from "../documents/cloudDocumentAgentTools";
import { createCloudDocumentJournal } from "../documents/cloudDocumentJournal";
import { threadMoveHeld } from "../persistence/threadMoveOwnership";
import { readCodeThreadFollowUp } from "../persistence/codeProjection";
import { followUpAwaitsPerson } from "@octant/domain/code-pull-request-switch-policy";
import { scriptedWorkflowTurnOwner } from "../scriptedWorkflows/scriptedWorkflowOwnership";
import {
  createScriptedWorkflowTools,
  refuseScriptedWorkflowToolInHostScope,
  scriptedWorkflowLevelOfWorkAccess,
  scriptedWorkflowToolOffered,
} from "../scriptedWorkflows/scriptedWorkflowTools";
import type { ScriptedWorkflowToolSource } from "../scriptedWorkflows/scriptedWorkflowTools";
import { turnScopeCurrent } from "../turnScope";
import { lowerScriptedWorkflowLevel } from "@octant/domain/scripted-workflow-policy";
import { resolveCodeCheckoutRoot } from "../code/codeCheckoutRootResolver";
import { connectorAppNotesContext } from "../persistence/threadConnectorAppNoteStore";
import { CodeService } from "../code/codeService";
import { createCredentialTool } from "../credentials/credentialTool";
import {
  closeSecretCardsOnMessage,
  recordDeclineReasonAsMessageSent,
  webhookSecretCard,
  workThreadSecrets,
  type ThreadSecretTurnFacts,
} from "./threadSecrets";
import { cleanedUpWorktreeOf } from "../code/cleanedUpWorktrees";
import { codeOrWorkThreadProjectId, type HubActScopeSlot } from "../hub/hubActScope";
import { eventActorForPrincipal } from "../principalEventActor";
import { createProductFeedbackTurnPort } from "../browser/productFeedbackTurnPort";
import { DesignSystemFiles } from "../designSystems/designSystemFiles";
import { decodeBrowserThreadId } from "@octant/contracts";
import { browserToolTransport } from "@octant/domain";
import { appToolLevelForThread } from "../providers/providerNativeSetup";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import { threadWorkingDirectoryCurrent } from "../threadWorkingDirectoryAuthority";
import { decodeComputerUseOwner } from "@octant/contracts/computer-use-plugin";
import { randomUUID } from "node:crypto";
import { createCoordinatorCountStore } from "../coordinator/coordinatorCountStore";
import { WorkMessageWake } from "../work/workMessageWake";
import {
  FinishedReportSettle,
  managedChildWorkPending,
} from "../finishedReceipts/finishedReportSettle";
import { threadSettledSince } from "../finishedReceipts/threadSettledSince";
import { finishedReportStillStands } from "@octant/domain/thread-completion-policy";
import { workTurnDecision } from "../turnDecisions/workTurnDecisions";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { mkdirSync, rmSync } from "node:fs";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import {
  decodeAgentRunParentThreadId,
  decodeChatThreadId,
  decodeCodeEvidenceContentId,
  decodeCodeOperationId,
  decodeCodeThreadId,
  decodeContextSubjectRef,
  decodeImageGenerationScopeId,
  decodeProviderSessionId,
  decodeThreadMessageQueueScope,
  decodeThreadWorkingDirectory,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeWindowId,
  decodeWorkThreadId,
  decodeWorkTurnId,
  decodeWorkTurnUpdated,
  decodeWorkTurnRequestId,
  decodeWorkAttachmentId,
  decodeWorkAttachmentMediaType,
  decodeWorkQuestionnaireResponse,
  EventActor,
  WorkRequestSanitizedText,
  type WorkRequestResolution,
  LOCAL_HOST_ID,
  personalSignInRefusals,
  type AutomationRunReference,
  PLAN_APPROVED_TURN_PROMPT,
  RUNTIME_STARTED_TURN_PROMPT,
  type OctantMode,
  type ProjectId,
  type ProviderModelOptionValues,
  type WindowId,
  type WorkAccess,
  type WorkThread,
  type WorkThreadId,
  type WorkStatusDatedItem,
} from "@octant/contracts";
import { Effect, Schema } from "effect";
import { launchCredentialsKey } from "../providers/providerOwnChannels";
import { OutlivingSessions, type RuntimeTurnStarter } from "../providers/outlivingSessions";
import { createRestartCutOffTasks } from "../providers/restartCutOffTasks";
import { readJournaledSessionHistory } from "../providers/nativeSessionHistory";
import { createWorkSessionRouteHandler } from "../work/workSessionRoutes";
import { stopKeptSessionsOfChangedWorkThreads } from "../work/workKeptSessions";
import { codeThreadTurns } from "../code/codeForkPoint";
import { SERVER_WORK_RUNTIME_NOT_HARNESS } from "../serverProjects/serverProjectThreads";
import {
  bindServerWorkTurn,
  serverWorkBindingRevisionId,
  serverWorkProjectOf,
} from "../serverProjects/serverWorkThreads";
import { ThreadMessageQueueService } from "../messageQueue/threadMessageQueueService";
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
import type { ThreadWakeupModePort } from "../wakeups/threadWakeupService";
import { startEventLoopLagDetector } from "../eventLoopLag";
import { admittedParentWorkContext } from "../agentRun/agentRunParentContext";
import { readImportedConversationHistoryWithForkAncestors } from "../agentRun/importedConversationHistory";
import { WorkTurnFileObserver } from "../work/workTurnFileObserver";
import { WorkThreadService, WorkThreadServiceError } from "../work/workThreadService";
import { WorkCoordinatorService } from "../work/workCoordinatorService";
import { WorkTurnRuntime, workSessionKey, workSessionTerms } from "../work/workTurnRuntime";
import { WorkTurnService, wakeupTurnOutcome } from "../work/workTurnService";
import { withWorkflowLifecycle } from "../work/workThreadWorkflowHook";
import { WorkflowEventStore } from "../work/workflowEventStore";
import { WorkflowProjection } from "../work/workflowProjection";
import { WorkflowService } from "../work/workflowService";
import { resolveBoundThreadWorkingDirectory } from "../threadWorkingDirectoryAuthority";
import { attachWorkRequestRuntime } from "../work/workRequestRuntime";
import { createPlanProposalTools } from "../plan/planProposalTools";
import { createGoalLoopRouteHandler } from "../goal/goalLoopRoutes";
import { GoalLoopEventStore } from "../goal/goalLoopEventStore";
import { GoalLoopService } from "../goal/goalLoopService";
import { chargeGoalForRound } from "../goal/goalLoopCharge";
import { GoalLoopScheduler } from "../goal/goalLoopScheduler";
import { createGoalLoopWorkRoundRunner } from "../goal/goalLoopWorkRoundRunner";
import { WorkTurnUsageStore } from "../work/workTurnUsageStore";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import {
  threadMentionContextResolver,
  sideChatReturnContextResolver,
} from "../chat/threadMentionService";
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
  forkThroughOfferingTurn,
  offeringTurnStanding,
  createSideTaskChildStanding,
  sideTaskChildState,
} from "../sideTasks/sideTaskThreads";
import { createSideTaskTools } from "../sideTasks/sideTaskTools";
import {
  createReportFinishedTool,
  observeFolderFinishedDiff,
} from "../finishedReceipts/finishedReceiptTools";
import { createWorkThreadMentionDirectory } from "../chat/threadMentionService";
import { createThreadsTools } from "../siblingThreads/siblingThreadTools";
import type { WorkThreadsToolsFor } from "../siblingThreads/threadsToolCaller";
import {
  workSiblingThreadSource,
  workSiblingThreadState,
} from "../siblingThreads/workSiblingThreadSource";
import { createWorkThreadReadPort } from "../siblingThreads/workThreadReadPort";
import {
  formatPendingQuestionResponse,
  offeredProviderModels,
} from "../siblingThreads/threadLifecycleService";
import { createWorkThreadLifecyclePort } from "../siblingThreads/workThreadLifecycleService";
import type { ThreadReadToolPort } from "../siblingThreads/threadLifecyclePort";
import {
  createCrossProjectLaunch,
  createCrossProjectLaunchHost,
  type ThreadActionsForOutsideCaller,
  type WorkThreadActionsSlot,
} from "../siblingThreads/crossProjectLaunch";
import {
  hostSiblingThreadSource,
  type HostSiblingThreadsSlot,
} from "../siblingThreads/hostSiblingThreadSource";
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
  chatTurnRunning,
  permissionModeOfWorkAccess,
  readsAsWorkCoordinator,
  workProjectNewThreadAccess,
  workThreadAccessOf,
} from "@octant/domain";
import {
  boardRuntimeActivityFromTurnsAndSignals,
  type WorkBoardRuntimeActivity,
} from "../work/workThreadBoardService";
import { createCanvasAgentTools } from "../canvas/canvasAgentTools";
import { createThreadFolderTools } from "../threadFolders/threadFolderTools";
import { saveGeneratedImageUnder, writeConfinedNewFileUnder } from "../image/generatedImageSave";
import { hostIconSetsUnder } from "../image/iconSetRenderer";
import {
  createThreadImageAgentTools,
  createThreadImageGenerationHostPort,
} from "../image/imageAgentTools";
import {
  createThreadVideoAgentTools,
  createThreadVideoGenerationHostPort,
} from "../video/videoAgentTools";
import type { NarrationForTurn, NarrationPortForTurn } from "../speech/narrationTool";
import type { TranscriptionForTurn, TranscriptionPortForTurn } from "../speech/transcriptionTool";
import type { ContributedMediaToolsResolver } from "../mediaTools/mediaToolPlugins";
import { attachedImageSources, workspaceImageSources } from "../image/threadImageSourcePorts";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import { describeTurnImages, type ImageDescriber } from "../harness/imageDescription";
import { createThreadImageDescriptionHostPort, lookToolForThread } from "../image/lookTool";
import { prepareProjectTerminalProtections } from "../code/projectTerminalProtections";
import { terminalShellFor } from "../code/terminalShell";
import type { ProviderRuntimeNetworkPort } from "../network/providerRuntimeNetwork";
import {
  createWorkTerminalTools,
  watchWorkTerminalsLeftBehind,
  workAgentTerminalId,
  type WorkTerminalCeiling,
  type WorkTerminalStart,
} from "../work/workAgentTerminal";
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
import type { CodeWiring } from "./code";
import type { BrowserWiring } from "./browser";
import type { CodeRuntimeWiring } from "./codeRuntime";
import type { HarnessWiring } from "./harness";
import { queueRestartContinuation } from "../harness/restartContinuation";
import type { ChatWiring } from "./chat";
import type { CanvasWiring } from "./canvas";
import type { HarnessStateWiring } from "./harnessState";
import type { WorkRequestStateWiring } from "./workRequestState";
import { workTurnToolLevel } from "../work/workTurnToolLevel";

import type { ProjectHookService } from "../projectHooks/projectHookService";
import type { ThreadRuntimeScratch } from "../providers/providerRuntimeScratch";

export type WorkDependencies = Pick<ServerStart, "persistence"> & {
  readonly resolveDocumentAgentBinding?: ResolveDocumentAgentBinding;
  /** Each thread's durable folder for its runtime's own scratch. */
  readonly threadRuntimeScratch: ThreadRuntimeScratch;
  /** The network a chosen sandbox policy routes a terminal through. */
  readonly providerRuntimeNetwork?: ProviderRuntimeNetworkPort;
  /** The member's Act item, which holds a hub-introduced device's queued Code turns. */
  readonly hubActScopeSlot: HubActScopeSlot;
  /** Sees images; absent on a host started without one. */
  readonly imageDescriber?: ImageDescriber;
  readonly narrationForTurn: NarrationForTurn;
  readonly narrationPortForTurn: NarrationPortForTurn;
  readonly transcriptionForTurn: TranscriptionForTurn;
  readonly transcriptionPortForTurn: TranscriptionPortForTurn;
  readonly contributedMediaTools: ContributedMediaToolsResolver;
  readonly threadSecretFacts: ThreadSecretTurnFacts;
  readonly projectHooks: ProjectHookService;
  readonly hostSiblingThreadsSlot?: HostSiblingThreadsSlot;
  /** Paged reads of the Code threads a Work turn may read whole. */
  readonly codeThreadReads?: ThreadReadToolPort;
  /** Filled here once Work has wired, for Code turns acting on Work threads. */
  readonly workThreadActionsSlot?: WorkThreadActionsSlot;
  /** Filled once the workflow engine attaches, for a Work turn's `octant_workflows`. */
  readonly scriptedWorkflowToolsSlot?: { current?: ScriptedWorkflowToolSource };
  /** Code's thread actions for a Work turn acting on a Code thread in another Project. */
  readonly codeThreadActionsFor?: ThreadActionsForOutsideCaller;
  /** Where a Code thread launched from a Work turn keeps its structured result. */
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
    | "runningWorkTurns"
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
    | "authorizeWorkThreadForWindow"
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
    CodeWiring,
    | "canAccessCodeProject"
    | "codeAttachments"
    | "codeProjectAccess"
    | "codeWorkingDirectoryProbePath"
    | "roots"
    | "workAttachments"
  > &
  Pick<
    ProvidersWiring,
    | "chatAttachmentStore"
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
  Pick<CodeRuntimeWiring, "codeOperationRuntime" | "codeService" | "routeCodeService"> &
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
  Pick<ChatWiring, "chatService" | "guardChatAttachmentPurge" | "threadMentionService"> &
  Pick<CanvasWiring, "canvasAgentToolPort" | "canvasService" | "resolveCanvasWorkspace"> &
  Pick<
    FoundationsWiring,
    | "conversationInputTransfer"
    | "browserAuthority"
    | "codeBoardEventStore"
    | "codeRepository"
    | "externalLinkedWorktrees"
    | "isProjectPolicyTargetAllowed"
    | "personDevices"
    | "providerRuntimeRegistry"
    | "workArtifactProjection"
    | "workCoordinatorProjection"
    | "workThreadProjection"
    | "workTurnProjection"
    | "resolveThreadStrict"
    | "threadWakeups"
    | "usageLimitHandoffContinuation"
  > & {
    /** Earliest wait time per Work thread across all wait sources, for the sidebar. */
    readonly threadsWaitingSince?: (
      threadIds?: ReadonlyArray<string>,
    ) => ReadonlyMap<string, string>;
    /** Inline HTML visual preview and render tool for one Work turn. */
    readonly htmlVisualToolsFor?: (input: {
      readonly windowId: WindowId;
      readonly threadId: string;
      readonly projectId: string;
      readonly workspaceRoot?: string;
      readonly allowed?: () => boolean;
    }) => AppManagedToolSet | undefined;
  };

export function wireWork(deps: WorkDependencies) {
  // Where each Work thread's agent shell was started, so a later turn in
  // another folder ends it instead of reusing it.
  const workTerminalFolders = new Map<string, WorkTerminalStart>();
  const imageDescriber = deps.imageDescriber;
  const {
    threadSecretFacts,
    resolveThreadStrict,
    personDevices,
    conversationInputTransfer,
    agentRunPersistence,
    agentsManagedToolsFor,
    authorizeWorkThreadForWindow,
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
    canAccessCodeProject,
    codeProjectAccess,
    isPairedDeviceScope,
    isRestrictedDeviceScope,
    canvasAgentToolPort,
    canvasService,
    chatAttachmentStore,
    chatService,
    guardChatAttachmentPurge,
    codeAttachments,
    codeBoardEventStore,
    codeRepository,
    codeService,
    codeSessionAuthority,
    codeWorkingDirectoryProbePath,
    computerToolsFor,
    threadDesktopDestination,
    configuredDriverOptions,
    consumeCreateFromIssueFramed,
    contextHarness,
    externalContentIngestionStore,
    externalLinkedWorktrees,
    followUpCreation,
    restartContinuation,
    githubIssueContextService,
    goalService,
    imageGenerationOffers,
    videoOffers,
    imageJobService,
    videoJobService,
    linearIssueContextService,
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
    roots,
    routeCodeService,
    runningWorkTurns,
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
    workAttachments,
    workProjectStatusFiles,
    workProjectStatusReader,
    workLevelChangeHolder,
    declineReasonHolder,
    workRequestRuntime,
    workRequestService,
    planService,
    workThreadProjection,
    workTurnProjection,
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
      chat: (threadId) => persistence.readChatThread(decodeChatThreadId(threadId)),
      work: (threadId) => workThreadProjection.read(decodeWorkThreadId(threadId)),
      code: (threadId) => persistence.readCodeThread(decodeCodeThreadId(threadId)),
    }),
  });
  return Effect.gen(function* () {
    // A Work session whose runtime keeps background work (a dev server, a
    // watch) outlives its turn as a Code session does; a turn the runtime
    // starts by itself later is opened through the thread's ordinary
    // admission, below, once the turn service exists.
    let startWorkRuntimeTurn: RuntimeTurnStarter = () =>
      Promise.resolve({ status: "refused", message: "Work turns are unavailable on this host." });
    // The live tasks each thread's kept session runs, kept by the host so the
    // thread's next turn after a restart hears which ones it cut off. Rows
    // the last run left are marked cut off before this run records any.
    const restartCutOffWorkTasks = createRestartCutOffTasks(persistence.connection, "work", () =>
      new Date().toISOString(),
    );
    restartCutOffWorkTasks.markCutOffAtStart();
    const outlivingWorkSessions = new OutlivingSessions({
      idleLimitMs: () =>
        backgroundSessionIdleLimitMs(
          persistence.readShellSettings()?.settings ?? defaultShellSettings(),
        ),
      startRuntimeTurn: (key) => startWorkRuntimeTurn(key),
      currentTerms: (key) => {
        if (!key.startsWith("work:")) return undefined;
        try {
          const thread = workThreadProjection.read(decodeWorkThreadId(key.slice("work:".length)));
          return thread === undefined
            ? undefined
            : workSessionTerms(thread, persistence.readProject(thread.projectId));
        } catch {
          return undefined;
        }
      },
      launchCredentials: (key, posture) => {
        let driverKind: string | undefined;
        try {
          const thread = workThreadProjection.read(decodeWorkThreadId(key.slice("work:".length)));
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
        if (key.startsWith("work:")) {
          try {
            restartCutOffWorkTasks.record(
              key.slice("work:".length),
              outlivingWorkSessions.liveTasks(key),
            );
          } catch (error) {
            // A lost row only loses the note a restart would leave.
            console.error("[live tasks] A thread's live tasks were not recorded.", error);
          }
        }
        machineChangeFeed.publish(["thread-follow-ups", "work-navigation"]);
      },
      onError: (message, error) => console.error(`[live tasks] ${message}`, error),
    });
    // Every change to a Work thread or its Project passes through the journal
    // (its level, provider or model, its folder, a move, an archive, a Done
    // mark, a deletion; the Project's relink, archive or extra folders), so a
    // kept session started on terms the thread no longer has is stopped here
    // rather than from each command's path, judged from the committed change
    // rather than the Work projection it has not reached yet.
    const unsubscribeKeptWorkSessionTerms = persistence.journal.subscribeCommitted((append) => {
      void stopKeptSessionsOfChangedWorkThreads(append, {
        keeper: outlivingWorkSessions,
        readThread: (threadId) => workThreadProjection.read(threadId),
        readProject: (projectId) => persistence.readProject(projectId),
      }).catch((error: unknown) =>
        console.error("[live tasks] A changed thread's session did not stop.", error),
      );
      if (append.events.some((event) => event.eventName === "shell.settings-replaced")) {
        void outlivingWorkSessions
          .stopSessionsWithChangedCredentials()
          .catch((error: unknown) =>
            console.error("[live tasks] A session with changed credentials did not stop.", error),
          );
      }
    });
    // Where each Work thread's latest turn event sits in the journal, for the
    // read position clients compare with. Turns are written from several
    // places (a person's send, a routine, a usage-limit resume, a fork), so the
    // committed append is the one place that sees them all.
    const unsubscribeWorkThreadActivity = persistence.journal.subscribeCommitted((append) => {
      for (const event of append.events) {
        if (event.aggregateType !== "work-turn") continue;
        const threadId = (event.payload as { readonly threadId?: unknown }).threadId;
        if (typeof threadId === "string") {
          workTurnProjection.noteActivity(threadId, event.globalSequence);
        }
      }
    });
    // The ceiling a Work thread holds now: its Strict value, and the level its
    // running turn holds, or its own between turns.
    const workThreadCeilingNow = (threadId: string): WorkTerminalCeiling | undefined => {
      try {
        const thread = workThreadProjection.read(decodeWorkThreadId(threadId));
        if (thread === undefined || threadMoveHeld(persistence.journal, threadId)) return undefined;
        return {
          strict: resolveThreadStrict(threadId),
          executionPolicy: workThreadAccessOf(
            runningWorkTurns.get(threadId)?.access ?? thread.access,
          ).executionPolicy,
        };
      } catch {
        return undefined;
      }
    };
    // The folder a Work thread works in now: undefined once it is archived,
    // deleted, or its Project no longer binds it as it did.
    const workThreadFolderNow = async (threadId: WorkThreadId) => {
      const thread = workThreadProjection.read(threadId);
      if (thread?.lifecycle !== "active") return undefined;
      const project = persistence.readProject(thread.projectId);
      if (
        project?.type !== "work" ||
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
    // A Work thread's agent shell ends as the change that leaves it behind is
    // committed (an archive, a deletion, a move to another folder, the
    // Project's relink or archive, or a narrower level or Strict), not at the
    // agent's next terminal call.
    const unsubscribeWorkTerminalFolders = watchWorkTerminalsLeftBehind({
      subscribeCommitted: (listener) => persistence.journal.subscribeCommitted(listener),
      started: workTerminalFolders,
      ceilingNow: (threadId) => workThreadCeilingNow(threadId),
      folderNow: async (threadId) => {
        try {
          return await workThreadFolderNow(decodeWorkThreadId(threadId));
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
        unsubscribeWorkThreadActivity();
        // A quit leaves the rows as a crash would; the next start marks them.
        restartCutOffWorkTasks.holdForShutdown();
        await outlivingWorkSessions.close();
      }),
    );
    const workTurnUsageStore = new WorkTurnUsageStore();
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
    const observeWorkThreadRuntime = (
      threadId: WorkThreadId,
      latestTurn = workTurnProjection.latestForThread(threadId),
    ): WorkBoardRuntimeActivity => {
      const thread = workThreadProjection.read(threadId);
      const pendingRequest = thread
        ? workRequestService.listPending(thread.projectId, threadId).at(0)
        : undefined;
      const { childActive, childWaiting } = persistence.agentRunProjection.childActivity(threadId);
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
    const workThreadService = new WorkThreadService({
      newThreadOfferIds: deps.newThreadOfferIds,
      moveHeld: (id) => threadMoveHeld(persistence.journal, id),
      workflowOwnerOfTurn: (threadId, turnId) => {
        const owner = scriptedWorkflowTurnOwner(
          persistence.scriptedWorkflowProjection,
          { mode: "work", turnId },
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
      projection: workThreadProjection,
      turnProjection: workTurnProjection,
      isMarked: (threadId) =>
        readThreadExternalContentTaint(persistence.connection, String(threadId))
          .externalContentIngested,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      workingDirectories: { resolve: resolveBoundThreadWorkingDirectory },
      onWorkingDirectoryChanged: async () => refreshStandaloneSkills(),
      probeProvider: probeProviderForThreads,
      verifyModelToolsOnFirstUse: deps.verifyModelToolsOnFirstUse,
      observeRuntime: (threadId, latestTurn) => {
        const activity = observeWorkThreadRuntime(threadId, latestTurn);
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
    // Hosts composed after Work (delegation to another spoke) learn that a
    // person stopped a thread's turn through this, not through the service.
    const turnCancelledListeners = new Set<(threadId: WorkThreadId) => void>();
    const onWorkTurnCancelled = (listener: (threadId: WorkThreadId) => void): void => {
      turnCancelledListeners.add(listener);
    };
    // The Work `#thread` mention read, which a Work turn's threads tool reads
    // through, so an agent reads exactly what its window could mention. The
    // turn service is declared just below; the directory only calls it per
    // request, never at construction.
    const workThreadMentions = createWorkThreadMentionDirectory({
      bootstrap: (windowId) => workThreadService.bootstrap(windowId),
      transcript: async (windowId, threadId) => ({
        turns: await workTurnService.turns(windowId, threadId),
      }),
      projectLabel: (projectId) => persistence.readProject(projectId as ProjectId)?.name,
    });
    // Search and paged reads of Work threads for the threads tool, from Work
    // and Code turns alike. A paged read reaches every turn, and its activity
    // view each tool call's kept input and output.
    const workThreadReads = createWorkThreadReadPort({
      listThreads: () => workThreadProjection.list(),
      readThread: (threadId) => workThreadProjection.read(threadId),
      turns: async (windowId, threadId) => await workTurnService.turns(windowId, threadId),
      toolCallRecords: (threadId, requestId) =>
        readThreadToolCallRecords(persistence.connection, {
          mode: "work",
          threadId: String(threadId),
          turnId: requestId,
        }),
    });

    // The thread actions a Work turn takes on Work threads of its own
    // Project, through Work's own commands as the turn's window: every
    // running turn outside Plan gets them, a routine run and a message wake
    // included. The tool refuses Plan and a restricted paired device's turn;
    // this port asks under Strict and for a launch above the caller's level.
    const decodeSanitizedAnswer = Schema.decodeUnknownSync(WorkRequestSanitizedText);
    const decodeEventActor = Schema.decodeUnknownSync(EventActor);
    // The card an action asks under Strict, or a launch above its caller's
    // level, shows on the calling Work thread.
    const askOnWorkThread =
      (thread: WorkThread) => async (summary: string, signal?: AbortSignal) => {
        const outcome = await nativeHarnessApprovals.ask({
          threadId: String(thread.id),
          mode: "work",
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
     * The Work thread actions for one turn: a Work turn's own, or a Code
     * turn's acting on a Work thread in another Project (`outsideCaller`).
     */
    const workThreadActionsFor = (input: {
      readonly windowId: WindowId;
      readonly callerProviderInstanceId: WorkThread["providerInstanceId"];
      readonly askApproval: (
        summary: string,
        signal?: AbortSignal,
      ) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">;
      readonly outsideCaller?: { readonly threadId: string; readonly projectId: string };
      /** The launching caller's level, where it is not its Work thread's own running turn's: a helper's. */
      readonly callerAccess?: () => WorkAccess;
    }) => {
      const readThread = (threadId: WorkThreadId) => {
        try {
          return workThreadProjection.read(threadId);
        } catch {
          return undefined;
        }
      };
      const turnsOf = (threadId: WorkThreadId) => workTurnProjection.listForThread(threadId);
      return createWorkThreadLifecyclePort({
        uuid: randomUUID,
        clock: () => new Date().toISOString(),
        reads: workThreadReads,
        readThread,
        accessOf: (thread) =>
          input.callerAccess?.() ??
          workTurnService.runningTurnAccess(String(thread.id)) ??
          thread.access,
        executeThreadCommand: async (windowId, command, context) => {
          await workThreadServiceWithWorkflows.execute(
            windowId,
            command,
            context?.settledBy === undefined ? undefined : { settledBy: context.settledBy },
          );
        },
        createThread: async (windowId, thread) => {
          const project = persistence.readProject(thread.projectId);
          const binding = project?.type === "work" ? project.bindingHistory.at(-1) : undefined;
          if (binding === undefined) return false;
          const created = await workThreadServiceWithWorkflows.execute(windowId, {
            kind: "create-work-thread",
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
          if (workTurnService.isTurnActive(thread.id) || workTurnService.isTurnStarting(thread.id))
            return "busy";
          const result = await workTurnService.startFirstTurn(windowId, {
            kind: "start-work-thread-turn",
            requestId: decodeWorkTurnRequestId(randomUUID()),
            threadId: thread.id,
            turnId: decodeWorkTurnId(randomUUID()),
            prompt: turn.prompt,
            ...(turn.attachmentIds === undefined || turn.attachmentIds.length === 0
              ? {}
              : { attachmentIds: turn.attachmentIds.map((id) => decodeWorkAttachmentId(id)) }),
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
          });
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
            await workTurnService.cancelFirstTurn(windowId, {
              kind: "cancel-work-turn",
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
          execute: async (command) => await threadMessageQueue.execute(input.windowId, command),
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
              await workTurnService.turns(windowId, answer.threadId);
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
              undefined,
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
                "work",
                String(thread.id),
                first.prompt,
              );
        },
        // The folder the caller works in now, as its turn resolves it: an
        // approved working folder and the thread's directory below it.
        readFolder: async (thread) => await workThreadFolderNow(thread.id),
        providerModels: providerModelsNow,
        stageAttachment: async (windowId, file) => {
          const staged = await workTurnService.stageAttachment(windowId, {
            threadId: file.threadId,
            attachmentId: decodeWorkAttachmentId(randomUUID()),
            displayName: file.displayName,
            mediaType: decodeWorkAttachmentMediaType(file.mediaType),
            bytes: file.bytes,
          });
          return String(staged.attachmentId);
        },
        discardAttachment: async (windowId, threadId, attachmentId) =>
          await workTurnService.discardAttachment(
            windowId,
            threadId,
            decodeWorkAttachmentId(attachmentId),
          ),
        recordExternalContentIngestion: (mark) => externalContentIngestionStore.record(mark),
        askApproval: async (_callerThreadId, summary, signal) =>
          await input.askApproval(summary, signal),
        ...(input.outsideCaller === undefined ? {} : { outsideCaller: input.outsideCaller }),
      });
    };

    const feedbackTurns = createProductFeedbackTurnPort({ service: productFeedbackService });
    // A Work turn's routine tools, local or on a server: they act on this
    // host's routine records alone, never on a folder.
    const routineToolsForWorkTurn = (input: {
      readonly windowId: WindowId;
      readonly thread: WorkThread;
      readonly routineRun?: AutomationRunReference;
      /** The running turn, on this host only; a server Project's turn has none here. */
      readonly turnId?: unknown;
    }) => {
      const routineTurn = {
        windowId: input.windowId,
        thread: {
          id: String(input.thread.id),
          mode: "work" as const,
          projectId: String(input.thread.projectId),
        },
        isAutomationOrigin: input.routineRun !== undefined || isRoutineHostScope(input.windowId),
        now: Date.now,
      };
      // The running turn's level, Auto included; with no turn running, none.
      const readRoutineLevel = () => runningWorkTurns.get(String(input.thread.id))?.access;
      const readRoutinePosture = () => {
        const access = readRoutineLevel();
        return access === undefined ? undefined : workThreadAccessOf(access).executionPolicy;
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
                const current = workThreadProjection.read(input.thread.id);
                const posture = readRoutinePosture();
                return current === undefined ||
                  posture === undefined ||
                  posture === "plan" ||
                  !threadSecretFacts.windowCurrent(input.windowId) ||
                  current.lifecycle !== "active" ||
                  String(current.projectId) !== String(input.thread.projectId)
                  ? undefined
                  : {
                      mode: "work" as const,
                      strict: resolveThreadStrict(String(input.thread.id)),
                      commandsConfined: false,
                      fullAccess: posture === "full-access",
                    };
              },
              signal: new AbortController().signal,
            });
      // A Work thread's card is answered only by the person: a device paired
      // below Full answers just the child requests its own turns raised, so
      // an ask the routine tools hold to the person needs nothing more here.
      const askWorkRoutineConfirm = routineTurn.isAutomationOrigin
        ? undefined
        : async (summary: string, signal?: AbortSignal) => {
            const outcome = await nativeHarnessApprovals.ask({
              threadId: String(input.thread.id),
              mode: "work",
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
        // A Work routine runs in Work threads only.
        readProjectLevel: ({ mode, projectId }) => {
          if (mode !== "work") return undefined;
          try {
            const project = persistence.readProject(decodeProjectId(projectId));
            return project?.type === "work"
              ? workProjectNewThreadAccess(project, workThreadProjection.settings()?.defaultAccess)
              : undefined;
          } catch {
            return undefined;
          }
        },
        readThreadLevel: ({ mode, threadId }) => {
          if (mode !== "work") return undefined;
          const thread = workThreadProjection.read(decodeWorkThreadId(threadId));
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
    const workTurnService = new WorkTurnService({
      moveHeld: (id) => threadMoveHeld(persistence.journal, id),
      admitPrompt: admitComposerPrompt,
      runtimeScratch: deps.threadRuntimeScratch,
      restartCutOffNotes: restartCutOffWorkTasks,
      connectorHistory: deps.connectorHistory,
      // A Work session hands its runtime's wake-ups to the host's schedule.
      wakeupsForThread: (threadId) => threadWakeups.service?.forSession("work", threadId),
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
      // A Work thread started from a provider session begun outside Octant
      // is journaled on the thread, marked as carrying outside content first.
      recordAdoptedSession: (thread, adopted, history, actor) =>
        workThreadService.recordAdoptedSession(thread, adopted, history, actor),
      readImportedSessionHistory: (threadId) =>
        readJournaledSessionHistory(persistence.journal, String(threadId), "work"),
      readImportedConversationHistory: (threadId) =>
        readImportedConversationHistoryWithForkAncestors({
          journal: persistence.journal,
          threadId: String(threadId),
          mode: "work",
          readThread: (candidateId) => {
            const candidate = workThreadProjection.read(decodeWorkThreadId(candidateId));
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
      stopKeptSession: (threadId) => outlivingWorkSessions.stopThread(workSessionKey(threadId)),
      turnRuntime: new WorkTurnRuntime({
        outlivingSessions: outlivingWorkSessions,
        connectorAppNotes: (threadId) =>
          connectorAppNotesContext(
            persistence.connection,
            "work",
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
        if (scope?.mode !== "work") return undefined;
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
          orchestrates: isWorkCoordinatorThread(String(thread.id)),
        }),
      isCoordinatorThread: (threadId) => isWorkCoordinatorThread(threadId),
      coordinatorContext: (threadId) => workCoordinatorService.contextFor(threadId),
      markTurnTyped: ({ threadId, projectId, turnId }) =>
        personMemoryAccess.markTurnTyped({ mode: "work", threadId, projectId, turnId }),
      personMemoryBlock: ({ thread, windowId, startsFreshSession }) =>
        personMemoryAccess.blockFor({
          mode: "work",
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
      runningAccess: runningWorkTurns,
      outsideContentMarks: runtimeOutsideContentMarks,
      resolveStrict: resolveThreadStrict,
      chosenAutoReviewer: (thread) => {
        const project = persistence.readProject(thread.projectId);
        return chosenAutoReviewer({
          project: project?.type === "work" ? project : undefined,
          settings: workThreadProjection.settings(),
        });
      },
      resolveProviderCapabilities: (thread) =>
        providerRuntimeRegistry.observedState(thread.providerInstanceId)?.capabilities,
      readThreadExternalContentTaint: (threadId) =>
        readThreadExternalContentTaint(persistence.connection, String(threadId)),
      forgeChanges: runtimeForgeChanges,
      usageStore: workTurnUsageStore,
      agentRuns: agentRunPersistence,
      sideTaskReports: sideTaskReportAdmission,
      helperQuestions,
      contextHarness,
      resolveSelectedExtensions,
      pinnedExtensionIds,
      spendCeiling,
      onTurnRequested: (threadId) => workThreadService.noteTurnRequested(threadId),
      onReportAdmitted: (threadId) => workThreadService.noteReportAdmitted(threadId),
      onProjectHookTurnSettled: async (input) => {
        if (!isRoutineHostScope(input.windowId) && isRestrictedDeviceScope(input.windowId)) return;
        const thread = input.thread;
        const project = persistence.readProject(thread.projectId);
        if (
          project?.type !== "work" ||
          project.hooks === undefined ||
          thread.bindingRevisionId === undefined
        )
          return;
        const current = () => {
          const liveThread = workThreadProjection.read(thread.id);
          const liveProject = persistence.readProject(thread.projectId);
          return (
            liveThread?.lifecycle === "active" &&
            liveThread.completedAt === undefined &&
            liveThread.access !== "plan" &&
            liveThread.bindingRevisionId === thread.bindingRevisionId &&
            liveThread.projectId === thread.projectId &&
            liveProject?.type === "work" &&
            liveProject.lifecycle === "active" &&
            liveProject.version === project.version &&
            liveProject.binding.canonicalRoot === input.root &&
            liveProject.bindingHistory.at(-1)?.revisionId === thread.bindingRevisionId &&
            input.current()
          );
        };
        await deps.projectHooks.afterTurn(
          {
            mode: "work",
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
              workTurnService.isTurnActive(thread.id) ||
              workTurnService.isTurnStarting(thread.id) ||
              workTurnProjection.latestForThread(thread.id)?.requestId !== input.requestId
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
            const result = await workTurnService.startHostTurn(
              ROUTINE_HOST_SCOPE_ID,
              {
                kind: "start-work-thread-turn",
                requestId: decodeWorkTurnRequestId(randomUUID()),
                threadId: thread.id,
                turnId: decodeWorkTurnId(randomUUID()),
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
              { projectHookRound: round, admissionCurrent: current },
            );
            return result.kind === "accepted";
          },
        );
      },
      onUsageLimitStop: async (threadId) => {
        const handedOff = await workThreadService.handOffAfterUsageLimit(threadId);
        if (handedOff === undefined) return;
        usageLimitHandoffContinuation.continueAfter?.({
          mode: "work",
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
        if (workTurnService.isTurnStarting(threadId)) return;
        await workThreadWakeupPort.startTurn(String(threadId), PLAN_APPROVED_TURN_PROMPT);
      },
      onRequestSettled: (input, release) => workRequestService.onSettled(input, release),
      persistence: {
        ...persistence,
        readProviderModel: (providerInstanceId, modelId) =>
          persistence
            .readProviderCatalog?.(providerInstanceId)
            ?.models.find((model) => String(model.id) === String(modelId)),
      },
      // A server Work thread's turn has only the harness's tools there; with
      // no harness composed, it cannot run at all.
      serverProjects: {
        holds: (thread) => serverWorkProjectOf(serverProjectStore, thread) !== undefined,
        bind: (thread, turn) => {
          if (nativeHarnessComposition === undefined)
            return { status: "refused", message: SERVER_WORK_RUNTIME_NOT_HARNESS };
          const bound = bindServerWorkTurn(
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
          // folder of this host, as a local Work turn is offered them.
          return bound.status === "refused"
            ? bound
            : {
                ...bound,
                tools: combineAppManagedToolSets(
                  bound.tools,
                  routineToolsForWorkTurn({ ...turn, thread }),
                ),
              };
        },
      },
      threadDesktopDestination: (thread) => threadDesktopDestination(thread, "work"),
      admitsComputerUseDestination: ({ windowId, thread, turnAccess, destination, routineRun }) => {
        if (routineRun !== undefined) return false;
        const policy = workThreadAccessOf(turnAccess).executionPolicy;
        return (
          computerToolsFor(
            decodeComputerUseOwner({
              windowId,
              threadId: thread.id,
              mode: "work",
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
        // Plan in Work is Code's Plan (see `workTurnToolLevel`): the families
        // composed once take the level the turn starts at, and the rest read
        // the running turn's level at each call.
        const runningLevel = () =>
          workTurnToolLevel(runningWorkTurns.get(String(input.thread.id))?.access);
        const composedPolicy = workTurnToolLevel(input.thread.access).composed;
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
                  browserAuthority.resolve(decodeBrowserThreadId(String(input.thread.id)), "work"),
                currentModelId: () => {
                  const current = workThreadProjection.read(input.thread.id);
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
              mode: "work",
              modelId: String(input.thread.modelId),
              resolveModelId: (threadId) => {
                const current = workThreadProjection.read(threadId as never);
                return current === undefined ? undefined : String(current.modelId);
              },
              modelBindings: browserModelBindings,
              resolveTaskProfile: () =>
                workThreadProjection.read(input.thread.id)?.browserTaskProfile,
              // Plan admits only reads of the page already open, as in Code.
              executionPolicy: composedPolicy,
              // The level the running turn has; with no turn running, none.
              fullAccess: () =>
                runningWorkTurns.get(String(input.thread.id))?.access === "full-access",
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
                        const current = workThreadProjection.read(input.thread.id);
                        return current === undefined || current.access !== input.thread.access
                          ? undefined
                          : workThreadAccessOf(current.access).executionPolicy;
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
                                const current = workThreadProjection.read(input.thread.id);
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
                                  mode: "work" as const,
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
              mode: "work",
              projectId: input.thread.projectId,
              turnId: String(input.turnId),
              suggestedBy: input.thread,
              uuid: randomUUID,
              clock: () => new Date().toISOString(),
            });
        // Every running turn but an outside agent's reads this host's other
        // Projects; hub members on other computers stay with person-started turns.
        const workPersonTurn =
          input.routineRun === undefined &&
          !isRoutineHostScope(input.windowId) &&
          !isRestrictedDeviceScope(input.windowId) &&
          (isPairedDeviceScope(input.windowId) ||
            windowAuthorityStore.listWindowIds().includes(input.windowId));
        const threadsTools = !browserSupported
          ? undefined
          : workThreadsToolsFor({
              operationId: String(input.turnId),
              windowId: input.windowId,
              thread: input.thread,
              readPosture: () => runningLevel().posture,
              callerAccess: () =>
                workTurnService.runningTurnAccess(String(input.thread.id)) ?? input.thread.access,
              reader: {
                providerInstanceId: input.thread.providerInstanceId,
                modelId: input.thread.modelId,
              },
              askApproval: askOnWorkThread(input.thread),
              hubReads:
                workPersonTurn ||
                (input.routineRun === undefined &&
                  !isRestrictedDeviceScope(input.windowId) &&
                  workCoordinatorService.isCoordinator(String(input.thread.id))),
            });
        const routineTools = !browserSupported ? undefined : routineToolsForWorkTurn(input);
        const agentsTools = !browserSupported
          ? undefined
          : agentsManagedToolsFor({
              windowId: input.windowId,
              parentThreadId: String(input.thread.id),
              parentTurnId: String(input.turnId),
              mode: "work",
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
              mode: "work",
              thread: {
                id: String(input.thread.id),
                projectId: String(input.thread.projectId),
                providerInstanceId: input.thread.providerInstanceId,
                modelId: input.thread.modelId,
              },
              port: canvasAgentToolPort,
            });
        const htmlVisualTools = !browserSupported
          ? undefined
          : deps.htmlVisualToolsFor?.({
              windowId: input.windowId,
              threadId: String(input.thread.id),
              projectId: String(input.thread.projectId),
              ...(input.projectRoot.length > 0 ? { workspaceRoot: input.projectRoot } : {}),
              allowed: () => {
                const active = runningWorkTurns.get(String(input.thread.id));
                const thread = workThreadProjection.read(input.thread.id);
                return (
                  active !== undefined &&
                  thread?.lifecycle === "active" &&
                  (isRoutineHostScope(input.windowId)
                    ? true
                    : isPairedDeviceScope(input.windowId)
                      ? !isRestrictedDeviceScope(input.windowId)
                      : windowAuthorityStore.listWindowIds().includes(input.windowId) &&
                        authorizeWorkThreadForWindow({
                          windowId: input.windowId,
                          threadId: String(input.thread.id),
                        }))
                );
              },
            });
        const pinnedRoot =
          input.projectRoot.length > 0
            ? threadWorkingDirectoryCurrent(input.projectRoot, input.projectRoot)
            : undefined;
        const currentRoot = async () => {
          const root = await workThreadFolderNow(input.thread.id);
          return root === input.projectRoot && pinnedRoot?.() === true ? root : undefined;
        };
        const speechTurnAllowed = () => {
          const active = runningWorkTurns.get(String(input.thread.id));
          const thread = workThreadProjection.read(input.thread.id);
          return (
            active !== undefined &&
            thread?.lifecycle === "active" &&
            (isPairedDeviceScope(input.windowId)
              ? !isRestrictedDeviceScope(input.windowId)
              : windowAuthorityStore.listWindowIds().includes(input.windowId) &&
                authorizeWorkThreadForWindow({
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
          runningWorkTurns.get(String(input.thread.id))?.access === "plan" ||
          workThreadProjection.read(input.thread.id)?.access === "plan";
        const workNarrationPosture = () =>
          composedPolicy === "plan" || workThreadProjection.read(input.thread.id)?.access === "plan"
            ? ("refuse" as const)
            : runningLevel().imageSave;
        const transcriptionInput = {
          windowId: input.windowId,
          threadKind: "work-thread" as const,
          scopeId: decodeImageGenerationScopeId(String(input.thread.id)),
          inPlan: workInPlan,
          root: currentRoot,
          allowed: speechTurnAllowed,
        };
        const narrationInput = {
          windowId: input.windowId,
          threadKind: "work-thread" as const,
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
              workTurnProjection
                .listForThread(input.thread.id)
                .findLast((turn) => turn.delivery === undefined)?.attachments ?? [],
              (attachment) => workAttachments.read(input.thread.id, attachment),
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
          threadKind: "work-thread" as const,
          scopeId: decodeImageGenerationScopeId(String(input.thread.id)),
          offers: imageGenerationOffers,
          kept: keptImageChoices,
          // The level the running turn has; with no turn running, none.
          fullAccess: () => runningWorkTurns.get(String(input.thread.id))?.access === "full-access",
          strict: () => resolveThreadStrict(String(input.thread.id)),
          jobs: imageJobService,
          admitsOutsideImageDriver: (
            instance: Parameters<typeof imageJobService.admitsOutsideDriver>[0],
          ) => imageJobService.admitsOutsideDriver(instance),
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
          threadKind: "work-thread" as const,
          scopeId: decodeImageGenerationScopeId(String(input.thread.id)),
          offers: videoOffers,
          kept: keptVideoChoices,
          fullAccess: () => runningWorkTurns.get(String(input.thread.id))?.access === "full-access",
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
              : "Plan mode cannot make video clips. Leave Plan mode to make one.",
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
                threadType: "work-thread" as const,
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
                  const reference = workTurnProjection
                    .listForThread(input.thread.id)
                    .flatMap((turn) => turn.attachments ?? [])
                    .find((attachment) => String(attachment.attachmentId) === attachmentId);
                  if (reference === undefined) return undefined;
                  const bytes = await workAttachments.read(input.thread.id, reference);
                  return { name: reference.displayName, mediaType: reference.mediaType, bytes };
                },
                folder: input.projectRoot,
                fullAccess: () =>
                  runningWorkTurns.get(String(input.thread.id))?.access === "full-access",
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
        const contributedMedia = !browserSupported
          ? undefined
          : (() => {
              const contributedImageGeneration =
                createThreadImageGenerationHostPort(workImagePortInput);
              const contributedVideoGeneration =
                createThreadVideoGenerationHostPort(workVideoPortInput);
              const contributedImageDescription =
                workImageDescriptionInput === undefined
                  ? undefined
                  : createThreadImageDescriptionHostPort(workImageDescriptionInput);
              return deps.contributedMediaTools({
                projectId: input.thread.projectId,
                threadId: String(input.thread.id),
                port: {
                  turn: {
                    mode: "work",
                    hasFolder: true,
                    unattended: isRoutineHostScope(input.windowId),
                    inPlan: workInPlan,
                    allowed: speechTurnAllowed,
                  },
                  ...(!speechAttended
                    ? {}
                    : {
                        transcription: deps.transcriptionPortForTurn(transcriptionInput),
                        narration: deps.narrationPortForTurn(narrationInput),
                      }),
                  ...(contributedImageDescription === undefined
                    ? {}
                    : { imageDescription: contributedImageDescription }),
                  ...(contributedImageGeneration === undefined
                    ? {}
                    : { imageGeneration: contributedImageGeneration }),
                  ...(contributedVideoGeneration === undefined
                    ? {}
                    : { videoGeneration: contributedVideoGeneration }),
                },
              });
            })();
        const computerOwner = decodeComputerUseOwner({
          windowId: input.windowId,
          threadId: input.thread.id,
          mode: "work",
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
                askOnWorkThread(input.thread)(summary, signal);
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
              mode: "work",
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
                const own = workTurnProjection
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
              mode: "work",
              threadId: String(input.thread.id),
              projectId: String(input.thread.projectId),
              writeRefusal: () => runningLevel().memoryRefusal,
              fullAccess: () =>
                runningWorkTurns.get(String(input.thread.id))?.access === "full-access",
            });
        const folder = input.projectRoot.length > 0 ? input.projectRoot : undefined;
        const readWorkFinishedPosture = () => {
          const running = runningWorkTurns.get(String(input.thread.id))?.access;
          return workTurnToolLevel(running ?? input.thread.access).posture;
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
              mode: "work",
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
                        mode: "work",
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
                current: () => workThreadProjection.read(input.thread.id)?.lifecycle === "active",
                // Between calls a thread that cannot be read holds nothing.
                ceiling: () =>
                  workThreadCeilingNow(String(input.thread.id)) ?? {
                    strict: true,
                    executionPolicy: "plan",
                  },
                ask: async (summary, command, signal) => {
                  const outcome = await nativeHarnessApprovals.ask({
                    threadId: String(input.thread.id),
                    mode: "work",
                    projectId: input.thread.projectId,
                    lead: {
                      hostId: LOCAL_HOST_ID,
                      providerInstanceId: input.thread.providerInstanceId,
                      modelId: input.thread.modelId,
                    },
                    toolName: "provider-action",
                    summary,
                    // The card shows the command whole, not the summary's first 240
                    // characters, and the 8,192-character bound is the command's own.
                    detail: command,
                    approvalClass: "terminal",
                    // Each command is its own answer, as in a Code thread's terminal.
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
                      mode: "work",
                      executionPolicy,
                      workThreadId: String(input.thread.id),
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
                    windowsShell: persistence.readCodeSettings()?.settings.windowsTerminalShell,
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
              secrets: workThreadSecrets(threadSecretFacts, {
                windowId: input.windowId,
                thread: input.thread,
                readThread: () => workThreadProjection.read(input.thread.id),
                projectRoot: input.projectRoot,
                extraFolders: input.extraFolders,
                turnId: String(input.turnId),
                routineRun: input.routineRun !== undefined,
                posture: () =>
                  workTurnToolLevel(
                    runningWorkTurns.get(String(input.thread.id))?.access ?? input.thread.access,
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
            });
        const planProposalTools =
          !browserSupported ||
          workThreadAccessOf(input.thread.access).executionPolicy !== "plan" ||
          input.routineRun !== undefined ||
          isRoutineHostScope(input.windowId)
            ? undefined
            : createPlanProposalTools({
                mode: "work",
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
                defaultMode: "work",
                sourceThreadId: String(input.thread.id),
                service: deps.threadFolderService,
              });
        // A workflow step's turn submits its output here, and only that turn:
        // the tool is offered while the step's claim holds the thread's output.
        // A turn the host runs as itself is not offered the tool, and a call that
        // names it anyway is refused by name; a restricted device sees neither.
        const workflowsHostRun =
          input.routineRun !== undefined || isRoutineHostScope(input.windowId);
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
                    const running = scriptedWorkflowLevelOfWorkAccess(
                      runningWorkTurns.get(String(input.thread.id))?.access,
                    );
                    const stored = scriptedWorkflowLevelOfWorkAccess(
                      workThreadProjection.read(input.thread.id)?.access,
                    );
                    return running === undefined || stored === undefined
                      ? undefined
                      : lowerScriptedWorkflowLevel(running, stored);
                  },
                  inPlan: () => runningLevel().posture === "plan",
                  fullAccess: () =>
                    runningWorkTurns.get(String(input.thread.id))?.access === "full-access",
                  strict: () => resolveThreadStrict(String(input.thread.id)),
                  threadExists: () =>
                    workThreadProjection.read(input.thread.id)?.lifecycle === "active" &&
                    !threadMoveHeld(persistence.journal, String(input.thread.id)),
                  allowed: () => workflowScopeCurrent(input.windowId),
                },
                // One ask, made by the service inside its own check, ask, check-again
                // sequence. It is never remembered, because it binds a revision and a digest.
                confirm: async (summary, signal) => {
                  const outcome = await nativeHarnessApprovals.ask({
                    threadId: String(input.thread.id),
                    mode: "work",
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
                mode: "work",
                inPlan: () => runningLevel().posture === "plan",
                fullAccess: () =>
                  runningWorkTurns.get(String(input.thread.id))?.access === "full-access",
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
            context: { mode: "work", threadId: input.thread.id, projectId: input.thread.projectId },
            turnId: String(input.turnId),
            providerInstanceId: input.thread.providerInstanceId,
            providerRevision: () => {
              const provider = persistence.readProviderInstance(input.thread.providerInstanceId);
              return provider?.enabled ? String(provider.version) : undefined;
            },
            turn: {
              mode: "work",
              inPlan: workInPlan,
              fullAccess: () =>
                runningWorkTurns.get(String(input.thread.id))?.access === "full-access",
              strict: () => resolveThreadStrict(String(input.thread.id)),
              allowed: () => {
                const current = workThreadProjection.read(input.thread.id);
                const authority = windowAuthorityStore.currentAuthority(input.windowId);
                return (
                  authority !== undefined &&
                  authority.generation === documentOwner.generation &&
                  !isPairedDeviceScope(input.windowId) &&
                  !isRestrictedDeviceScope(input.windowId) &&
                  authorizeWorkThreadForWindow({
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
              const latest = workTurnProjection.latestForThread(input.thread.id);
              return (
                latest?.turnId === input.turnId &&
                latest.delivery === undefined &&
                (latest.status === "running" || latest.status === "waiting") &&
                runningWorkTurns.get(String(input.thread.id))?.requestId ===
                  String(latest.requestId)
              );
            },
            journal: createCloudDocumentJournal(persistence.journal),
            record: (mark) => externalContentIngestionStore.record(mark),
            confirm: async (summary, signal, operation) =>
              (await nativeHarnessApprovals.ask({
                threadId: String(input.thread.id),
                mode: "work",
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
          workflowOutputTools === undefined &&
          pastThreads === undefined &&
          projectMemoryTools === undefined &&
          reportFinishedTools === undefined &&
          secretTools === undefined &&
          terminalTools === undefined &&
          planProposalTools === undefined &&
          threadFolderTools === undefined &&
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
          contributedMedia === undefined &&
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
              contributedMedia,
              pastThreads,
              projectMemoryTools,
              reportFinishedTools,
              secretTools,
              terminalTools,
              planProposalTools,
              threadFolderTools,
              workflowOutputTools,
              documentTools,
              workflowTools,
            ),
            workflowsHostRun,
          ),
        );
      },
      nativeHarness: nativeHarnessHooks,
      turnFileObserver: new WorkTurnFileObserver(),
      projectStatusFiles: workProjectStatusFiles,
      designSystemFiles: new DesignSystemFiles(),
      threads: workThreadService,
      peekIssueContextFramed: peekCreateFromIssueFramed,
      consumeIssueContextFramed: consumeCreateFromIssueFramed,
      projects: projectService,
      projection: workTurnProjection,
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
      attachments: workAttachments,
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
          readThread: (id) => workThreadProjection.read(id),
          readTurns: (id) => workTurnProjection.listForThread(id),
          readImportedHistory: (id) =>
            readImportedConversationHistoryWithForkAncestors({
              journal: persistence.journal,
              threadId: String(id),
              mode: "work",
              readThread: (candidateId) => {
                const candidate = workThreadProjection.read(decodeWorkThreadId(candidateId));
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
                scope: { threadId: String(threadId), threadType: "work-thread" },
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
          scope: { mode: "work", threadId },
          paths: fileMentionPaths,
        }),
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    // An approved ask to plan first or to leave Plan moves the thread as the
    // person who answered, then ends the turn that asked, unless it entered
    // Plan in place.
    workLevelChangeHolder.port = {
      change: (input) => workThreadService.changeLevelAtAgentRequest(input),
      endTurn: (threadId) => workTurnService.endTurnForLevelChange(threadId),
      enteredPlanInPlace: (threadId) => workTurnService.enteredPlanInPlace(threadId),
    };
    const fileMentionService = new FileMentionService({
      authority: {
        resolveDraftRoot: async (windowId, mode, projectId) => {
          const bootstrap = await projectService.bootstrap(windowId);
          const project = bootstrap.active.find((entry) => String(entry.id) === projectId);
          if (
            project === undefined ||
            project.lifecycle !== "active" ||
            project.type === "chat" ||
            project.type !== (mode === "code-draft" ? "code" : "work")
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
            const view = await codeService.read(windowId, decodeCodeThreadId(threadId));
            if (String(view.checkout.id) !== checkoutId) return { kind: "unauthorized" };
            const rooted = await roots.resolve(
              windowId,
              view.thread,
              view.checkout,
              codeWorkingDirectoryProbePath,
            );
            const owner = persistence.readProject(view.thread.projectId);
            const extraRoots = await pinFileMentionExtraRoots(
              owner === undefined || owner.type === "chat" ? [] : projectExtraFolderRoots(owner),
            );
            if (rooted !== undefined) {
              return {
                kind: "ok",
                rootPath: rooted.rootPath,
                rootIdentity: rooted.rootIdentity,
                extraRoots,
              };
            }
            // A Code Project may bind a non-Git folder. Mention confinement
            // still routes through the shared fail-closed checkout-root
            // resolver so a missing external linked worktree never falls back
            // to the Project's own folder.
            const project = persistence.readProject(view.thread.projectId);
            const revision = project?.type === "code" ? project.bindingHistory.at(-1) : undefined;
            if (
              project?.type !== "code" ||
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
            const thread = await workThreadService
              .thread(windowId, threadId)
              .catch(() => undefined);
            if (thread === undefined) return { kind: "not-found" };
            const project = persistence.readProject(thread.projectId);
            if (
              project === undefined ||
              project.type !== "work" ||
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
      chat: {
        read: (threadId) => {
          try {
            return readToolEnabledChatView(persistence, decodeChatThreadId(threadId), chatService);
          } catch {
            return undefined;
          }
        },
      },
      work: {
        read: async (windowId, threadId) => {
          try {
            const id = decodeWorkThreadId(threadId);
            const turns = await workTurnService.turns(windowId, id);
            const thread = await workThreadService
              .thread(windowId, threadId)
              .catch(() => undefined);
            if (thread === undefined) return undefined;
            return { thread, turns };
          } catch {
            return undefined;
          }
        },
      },
      code: {
        readThread: async (windowId, threadId) => {
          try {
            const view = await routeCodeService.read(windowId, decodeCodeThreadId(threadId));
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
          const read = routeCodeService.conversation;
          if (read === undefined) throw new Error("Code conversation is unavailable.");
          return await read(windowId, threadId, afterCursor, limit);
        },
        readEvidence: async (windowId, threadId, operationId, contentId) => {
          const read = routeCodeService.readOperationContent;
          if (read === undefined) throw new Error("Code operation evidence is unavailable.");
          return await read(windowId, threadId, operationId, contentId);
        },
      },
      hostExport: {
        chat: {
          read: (threadId) => {
            try {
              return chatService.read(decodeChatThreadId(threadId));
            } catch {
              return undefined;
            }
          },
        },
        work: {
          read: async (threadId) => {
            try {
              const id = decodeWorkThreadId(threadId);
              const thread = workThreadService.readForHostExport(id);
              if (thread === undefined) return undefined;
              const turns = workTurnService.turnsForHostExport(id);
              if (turns === undefined) return undefined;
              return { thread, turns };
            } catch {
              return undefined;
            }
          },
        },
        code: {
          readThread: async (threadId) => {
            try {
              const id = decodeCodeThreadId(threadId);
              const thread =
                codeService instanceof CodeService
                  ? codeService.readForHostExport(id)
                  : persistence.readCodeThread(id);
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
              codeService instanceof CodeService
                ? codeService.readForHostExport(threadId)
                : persistence.readCodeThread(threadId);
            if (thread === undefined) throw new Error("Code thread is unavailable.");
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
            if (read === undefined) throw new Error("Code operation evidence is unavailable.");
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
      mode: "chat" | "work" | "code";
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
        mode === "chat"
          ? (persistence.readChatThread(decodeChatThreadId(threadId))?.projectId ?? null)
          : resolved?.projectId;
      if (!resolved || currentProjectId !== projectId) {
        return {
          kind: "denied",
          denialCode: "unavailable",
          message: "The thread's workspace is unavailable.",
        };
      }
      const workspace = resolved.kind === "chat-virtual" ? { ...resolved, projectId } : resolved;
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
    // already-authorized Work thread lifecycle facts, never an independent
    // authority source. `withWorkflowLifecycle` wraps the thread route
    // service so every successful create/lifecycle-change also feeds the
    // rebuildable workflow projection Overview reads from.
    // A goal loop keeps working on a Work thread's goal without a person
    // watching. It runs ordinary Work turns through the same service a person's
    // turn goes through, so it adds no place work happens and no authority the
    // thread did not already have; everything it may or may not do is decided
    // by the domain and journaled here.
    // What a Work turn holds, stated once and shared with the client's loop
    // ceiling. Work and Code share one capability set at the thread's level:
    // a Work session has the shell and Git a Code session at that level has,
    // and the level decides who approves each command and write (see
    // workTurnPosture). Reach outside the Project stays refused below Full
    // access.
    const WORK_TURN_POSTURE = WORK_GOAL_LOOP_CEILING;
    const workTurnPosture = (threadId: string) => {
      const thread = workThreadProjection.read(threadId as never);
      if (thread === undefined || thread.lifecycle !== "active") return undefined;
      return {
        ...WORK_TURN_POSTURE,
        executionPolicy: workThreadAccessOf(thread.access).executionPolicy,
      };
    };
    // A goal-loop round runs as the host, so no window stands in for the
    // shell's mode switch: a loop whose Work was turned off pauses, and a
    // round already being prepared is refused at its turn's admission.
    const goalLoopWorkEnabled = (): boolean =>
      enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
        "work",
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
        if (!goalLoopWorkEnabled()) return undefined;
        try {
          return workTurnPosture(threadId);
        } catch {
          return undefined;
        }
      },
      // What a Work turn is fixed at. There is no per-turn grant to narrow, so
      // a ceiling asking for less than this is refused when the loop starts
      // rather than quietly ignored on every round.
      modePosture: (threadId) => workTurnPosture(threadId) ?? WORK_TURN_POSTURE,
      // Between rounds a Work thread has nothing pending. Its approvals are
      // asked inside a running turn, and a turn's open requests are
      // interrupted when its provider session ends, so each round's requests
      // end with that round, shell and Git requests included.
      pendingApproval: () => undefined,
      // A Work folder has no checkpoint to mark. Checkpoints anchor a Chat turn
      // or a Code operation; a Work turn records which paths changed, never
      // their contents, so it cannot restore the folder, and Work holds no
      // Git. Asking the checkpoint service anyway was refused every time and
      // paused every loop before its first round. The policy runs a round
      // without one only when a person approves every write it makes.
      markCheckpoint: async () => undefined,
      runRound: createGoalLoopWorkRoundRunner({
        turns: workTurnService,
        usage: workTurnUsageStore,
        workEnabled: goalLoopWorkEnabled,
        command: ({ threadId, objective }) => {
          const thread = workThreadProjection.read(threadId as never);
          if (thread === undefined) {
            throw new Error("The Work thread this goal loop runs in is unavailable.");
          }
          return {
            kind: "start-work-thread-turn",
            requestId: randomUUID(),
            threadId,
            turnId: randomUUID(),
            prompt: objective,
            authority: {
              hostId: LOCAL_HOST_ID,
              projectId: thread.projectId,
              bindingRevisionId: thread.bindingRevisionId,
              workingDirectory: ".",
              confinementPosture: "project-root-confined",
              providerInstanceId: thread.providerInstanceId,
              modelId: thread.modelId,
            },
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
      authorizeThread: authorizeWorkThreadForWindow,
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
        listFacts: () => workThreadProjection.listLifecycleFacts(),
      },
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    workflowService.hydrate();
    const workThreadServiceWithWorkflows = withWorkflowLifecycle({
      threads: workThreadService,
      workflows: workflowService,
    });
    // A side task's prompt as a thread's next message, through the mode's
    // ordinary turn command on the confirming window: the first message of a
    // thread a start created, or the next turn of the thread that offered it.
    // A Chat command is checked against the thread's journal head version.
    // The projection row's own version lags it once a turn has run, so a
    // "do it here" built from that row was refused as stale on a thread with
    // a reply; the service's read stamps the head version, as the queue does.
    const readChatThreadHead = (threadId: string) => {
      try {
        return readToolEnabledChatView(persistence, decodeChatThreadId(threadId), chatService)
          ?.thread;
      } catch {
        return undefined;
      }
    };
    const sendSideTaskTurn = async ({
      windowId,
      mode,
      threadId,
      prompt,
    }: {
      readonly windowId: string;
      readonly mode: OctantMode;
      readonly threadId: string;
      readonly prompt: string;
    }): Promise<boolean> => {
      const window = decodeWindowId(windowId);
      if (mode === "chat") {
        const thread = readChatThreadHead(threadId);
        if (thread === undefined) return false;
        // A Chat send settles when the reply ends; the side task is started
        // the moment the message is in, so the new thread opens right away.
        return await new Promise<boolean>((resolve) => {
          chatService
            .execute(
              {
                kind: "send-chat-turn",
                threadId: thread.id,
                expectedVersion: thread.version,
                prompt,
              },
              { windowId: window, onTurnAccepted: () => resolve(true) },
            )
            .then(
              () => resolve(true),
              () => resolve(false),
            );
        });
      }
      if (mode === "work") {
        const thread = workThreadProjection.read(decodeWorkThreadId(threadId));
        if (thread === undefined || thread.bindingRevisionId === undefined) return false;
        const result = await workTurnService.startFirstTurn(window, {
          kind: "start-work-thread-turn",
          requestId: decodeWorkTurnRequestId(randomUUID()),
          threadId: thread.id,
          turnId: decodeWorkTurnId(randomUUID()),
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
        });
        return result.kind === "accepted";
      }
      const thread = persistence.readCodeThread(decodeCodeThreadId(threadId));
      if (
        thread === undefined ||
        routeCodeService.stageEvidence === undefined ||
        routeCodeService.executeOperation === undefined
      )
        return false;
      // The prompt is staged as evidence first, as the composer does, so the
      // turn records the bytes it was started with.
      const evidence = await routeCodeService.stageEvidence(window, thread.id, prompt);
      const result = await routeCodeService.executeOperation(window, {
        kind: "start-provider-turn",
        operationId: decodeCodeOperationId(randomUUID()),
        threadId: thread.id,
        checkoutId: thread.checkoutId,
        sessionId: decodeProviderSessionId(randomUUID()),
        prompt: evidence,
      });
      return (
        result.kind === "provider-turn-state" &&
        (result.state === "running" || result.state === "waiting")
      );
    };
    /**
     * Starts a thread in a Work or Code Project as the window that asked and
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
      readonly level?: WorkAccess;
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
          readonly mode: "work" | "code";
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
      const sendFirstMessage = async (mode: "work" | "code", threadId: string) => {
        if (input.prompt === undefined) return false;
        try {
          return await sendSideTaskTurn({
            windowId: input.windowId,
            mode,
            threadId,
            prompt: input.prompt,
          });
        } catch {
          return false;
        }
      };
      try {
        const window = decodeWindowId(input.windowId);
        const project = persistence.readProject(decodeProjectId(input.projectId));
        if (project === undefined || project.lifecycle !== "active" || project.type === "chat") {
          return notStarted("That Project is unavailable.");
        }
        if (project.type === "code") {
          if (codeService.startProjectThread === undefined) {
            return notStarted("Starting a Code thread is unavailable.");
          }
          const defaultModel = persistence.readCodeSettings()?.settings.defaultModel;
          const providerInstanceId = input.providerInstanceId ?? defaultModel?.providerInstanceId;
          const modelId = input.modelId ?? defaultModel?.modelId;
          const thread = await codeService.startProjectThread(window, {
            projectId: project.id,
            title: input.title,
            ...(input.worktree === undefined ? {} : { worktree: input.worktree }),
            ...(input.launchDecidedByHost === true ? { launchDecidedByHost: true as const } : {}),
            ...(input.level === undefined
              ? {}
              : { permissionMode: permissionModeOfWorkAccess(input.level) }),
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
            mode: "code",
            threadId: String(thread.id),
            messageSent: await sendFirstMessage("code", String(thread.id)),
          };
        }
        // A launch that names its provider and model needs no default of
        // Settings; one that names neither takes Settings' default.
        const settings = workThreadProjection.settings();
        const providerInstanceId =
          input.providerInstanceId === undefined
            ? settings?.defaultProviderInstanceId
            : decodeProviderInstanceId(input.providerInstanceId);
        const modelId =
          input.modelId === undefined
            ? settings?.defaultModelId
            : decodeProviderModelId(input.modelId);
        if (providerInstanceId === undefined || modelId === undefined) {
          return notStarted("Choose a default Work model in Settings first.");
        }
        const binding = project.bindingHistory.at(-1);
        if (binding === undefined) return notStarted("That Project has no folder yet.");
        const threadId = randomUUID();
        // With no level named, the thread takes the Project's own.
        const created = await workThreadServiceWithWorkflows.execute(window, {
          kind: "create-work-thread",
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
          mode: "work",
          threadId,
          messageSent: await sendFirstMessage("work", threadId),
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
      codeSettings: () => persistence.readCodeSettings()?.settings,
      workDefaultAccess: () => workThreadProjection.settings()?.defaultAccess,
      // Code's start refuses a window its own check refuses; Work's create
      // admits any window that reaches the Project, which the tool checked.
      windowMayStartIn: (windowId, project) =>
        project.type !== "code" || canAccessCodeProject(decodeWindowId(windowId), project.id),
      defaultModel: (mode) => {
        if (mode === "code") {
          const model = persistence.readCodeSettings()?.settings.defaultModel;
          return model === undefined
            ? undefined
            : {
                providerInstanceId: String(model.providerInstanceId),
                modelId: String(model.modelId),
              };
        }
        const settings = workThreadProjection.settings();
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
     * `octant_threads` for one caller Work thread: a Work turn's own, or the
     * parent thread of a helper, which reads with its parent turn's scope and
     * acts at its own level. Everything but the caller is the host's.
     */
    const workThreadsToolsFor: WorkThreadsToolsFor = (caller) => {
      const { thread, windowId, reader } = caller;
      // The other open Work threads of this Project (and on person-started turns,
      // every open Work and Code thread this window can reach plus connected hub
      // members), to read and to message: a Work turn carries the messages its
      // siblings left it.
      const fallbackWorkSource = workSiblingThreadSource(
        {
          threads: () => workThreadProjection.list(),
          thread: (threadId) => workThreadProjection.read(threadId),
          activity: observeWorkThreadRuntime,
          turnUpdates: (threadId) => workTurnProjection.listForThread(threadId),
          mentions: workThreadMentions,
        },
        windowId,
      );
      const askApproval = caller.askApproval ?? (async () => "unavailable" as const);
      return createThreadsTools({
        mode: "work",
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
                callerMode: "work",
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
        lifecycle: workThreadActionsFor({
          windowId,
          callerProviderInstanceId: reader.providerInstanceId,
          askApproval,
          callerAccess: caller.callerAccess,
        }),
        deviceRestricted: isRestrictedDeviceScope(windowId),
        ...(deps.codeThreadReads === undefined ? {} : { codeReads: deps.codeThreadReads }),
        // A Code thread stands in another Project; acting on one, and
        // launching into another Project, go through the host's own
        // paths as this caller's window, with the card on its thread.
        otherModeLifecycle: () =>
          deps.codeThreadActionsFor?.({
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
      });
    };
    if (deps.workThreadActionsSlot !== undefined)
      deps.workThreadActionsSlot.current = {
        actions: (input) => workThreadActionsFor(input),
        launchHost: crossProjectLaunchHost,
      };
    followUpCreation.current = {
      chat: chatService,
      work: workThreadServiceWithWorkflows,
      code: codeService,
      readCodeThread: (threadId) => persistence.readCodeThread(threadId),
      readProject: (projectId) => persistence.readProject(projectId),
      isMarkedWithOutsideContent: (threadId) =>
        readThreadExternalContentTaint(persistence.connection, threadId).externalContentIngested,
      hostId: LOCAL_HOST_ID,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    };
    const queueAttachments = createThreadMessageQueueAttachments({
      chatStore: chatAttachmentStore,
      codeStore: codeAttachments,
      workStore: workAttachments,
      readChatAttachment: (threadId, attachmentId) =>
        readToolEnabledChatView(persistence, decodeChatThreadId(threadId))?.attachments.find(
          (attachment) => String(attachment.id) === String(attachmentId),
        ),
      discardChatAttachment: (threadId, attachmentId) =>
        chatService.discardAttachment(threadId, attachmentId).then(() => undefined),
      isTurnOwned: (mode, threadId, attachmentId) => {
        if (mode === "chat")
          return (
            readToolEnabledChatView(persistence, decodeChatThreadId(threadId))?.turns.some((turn) =>
              turn.attachmentIds.some((id) => String(id) === String(attachmentId)),
            ) ?? false
          );
        if (mode === "work")
          return workTurnProjection
            .listForThread(decodeWorkThreadId(threadId))
            .some((turn) =>
              turn.attachments?.some(
                (attachment) => String(attachment.attachmentId) === String(attachmentId),
              ),
            );
        return (
          persistence.connection
            .prepare(`
          SELECT 1 FROM event_journal AS event,
            json_each(event.payload_json, '$.event.attachments') AS attachment
          WHERE event.event_name = 'code.operation-event-recorded@1'
            AND json_extract(event.payload_json, '$.threadId') = ?
            AND json_extract(event.payload_json, '$.event.kind') = 'conversation-turn-started'
            AND json_extract(attachment.value, '$.attachmentId') = ? LIMIT 1
        `)
            .get(String(threadId), String(attachmentId)) !== undefined
        );
      },
    });
    /**
     * Journals a message on the thread's running turn, as the transcript shows
     * a steered one: the turn that took it is the one running, or the Code
     * turn named. A decline reason the runtime took with its denial is shown
     * the same way, as its answerer's message, and is never marked as typed.
     */
    const recordMessageInTurn = (input: {
      readonly mode: "chat" | "work" | "code";
      readonly threadId: string;
      readonly messageId: string;
      readonly body: string;
      readonly turnKey?: string;
      readonly actor?: EventActor;
    }): boolean => {
      if (
        input.mode === "chat" &&
        readToolEnabledChatThread(persistence, decodeChatThreadId(input.threadId)) === undefined
      )
        return false;
      const turnKey =
        input.turnKey ??
        (input.mode === "chat"
          ? // The turn holding the running attempt: Regenerate can run an older one.
            chatTurnRunning(
              persistence.readChatThreadView(decodeChatThreadId(input.threadId))?.turns ?? [],
            )?.id
          : input.mode === "work"
            ? workTurnProjection.latestForThread(decodeWorkThreadId(input.threadId))?.requestId
            : persistence.journal.latestThreadEvents({
                aggregateType: "code-operation",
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
        uuid: randomUUID,
        actor: input.actor ?? { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      });
      // Work keeps its turns in memory; the journal rebuilds them at start.
      if (input.mode === "work") workTurnService.showSteeredMessage(record);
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
      chat: chatService,
      work: {
        readThread: (id) => workThreadProjection.read(id),
        listTurns: (id) => workTurnProjection.listForThread(id),
        startFirstTurn: (windowId, command, admissionOptions) =>
          workTurnService.startFirstTurn(windowId, command, admissionOptions),
      },
      code: routeCodeService,
      compacting: (scope) =>
        contextHarness.compactionRunning(
          decodeContextSubjectRef({
            aggregateType: `${scope.mode}-thread`,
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
        // below Full to its catalogue and a hub-introduced one to the hub's.
        deviceAccessLevel: (windowId) =>
          readDeviceApprovedByPerson(persistence.connection, String(windowId))
            ? readDeviceAccessLevel(persistence.connection, String(windowId))
            : undefined,
        localWindowCanAccess: (windowId, mode, projectId) => {
          if (isRoutineHostScope(windowId) && mode === "work")
            return projectId !== undefined && persistence.readProject(projectId)?.type === "work";
          if (mode === "chat")
            return projectId === undefined || persistence.readProject(projectId)?.type === "chat";
          if (projectId === undefined) return false;
          return mode === "code"
            ? canAccessCodeProject(windowId, projectId)
            : windowHoldsProject(windowId, projectId, mode);
        },
        projectType: (projectId) => persistence.readProject(projectId)?.type,
        hasActiveCodeProject: (projectId) => codeProjectAccess.hasActiveCodeProject(projectId),
        // The hub's Act item holds only a device that is not the person's; a
        // device the person paired below Full is held to its level instead.
        isPersonDevice: personDevices.isPersonDevice,
        hubActScope: deps.hubActScopeSlot.current,
      }),
      effectiveCodeThread: (windowId, thread) =>
        codeSessionAuthority.effectiveThread(windowId, thread),
      recoveryRequired: (threadId) =>
        nativeHarnessSessions.read(threadId)?.session.status === "recovery-required",
      attachments: queueAttachments,
      steering: {
        liveTurn: (threadId) => liveTurns.answeringConnection(threadId),
        isPersonWindow: (windowId) =>
          !isPairedDeviceScope(windowId) && !isRoutineHostScope(windowId),
        // The turn that took the message was running when the runtime accepted it.
        recordSteered: ({ scope, messageId, body, typedByPerson }) => {
          const threadId = String(scope.threadId);
          const recorded = recordMessageInTurn({
            mode: scope.mode,
            threadId,
            messageId: String(messageId),
            body,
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
        // A Code turn checks the Project against the request that sent it. A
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
    const sideTaskForkPorts = {
      chatTurns: (threadId: string) =>
        readToolEnabledChatView(persistence, decodeChatThreadId(threadId))?.turns,
      workTurns: (threadId: string) =>
        workTurnProjection.listForThread(decodeWorkThreadId(threadId)),
      codeTurns: (threadId: string) =>
        codeThreadTurns(
          (page) => codeBoardEventStore.conversation(page),
          decodeCodeThreadId(threadId),
        ),
      chat: {
        readThread: readChatThreadHead,
        execute: (command: unknown, context: { readonly windowId: WindowId }) =>
          chatService.execute(command, context),
      },
      work: workThreadServiceWithWorkflows,
      code: codeService,
      uuid: randomUUID,
    };
    sideTaskHost.current = {
      fork: (input) => forkThroughOfferingTurn(sideTaskForkPorts, input),
      offeringTurn: (input) => offeringTurnStanding(sideTaskForkPorts, input),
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
        const readChat = async () => chatService.navigation();
        const readWork = async () => workThreadServiceWithWorkflows.navigation(window);
        const readCode = async () => routeCodeService.navigation(window);
        let chat: ReturnType<typeof readChat> | undefined;
        let work: ReturnType<typeof readWork> | undefined;
        let code: ReturnType<typeof readCode> | undefined;
        return async ({ mode, threadId }) => {
          try {
            if (mode === "chat") {
              const navigation = await (chat ??= readChat());
              const thread = navigation.threads.find((t) => String(t.id) === threadId);
              if (thread === undefined) return undefined;
              return sideTaskChildState({
                executing: thread.executing,
                awaitingInput: thread.awaitingInput === true,
                followUp: thread.followUpOpen,
              });
            }
            if (mode === "work") {
              const navigation = await (work ??= readWork());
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
                  observeWorkThreadRuntime(decodeWorkThreadId(threadId)).awaitingInput === true,
              });
            }
            const navigation = await (code ??= readCode());
            const thread = navigation.threads.find((t) => String(t.id) === threadId);
            const runtime = navigation.runtime.find((entry) => String(entry.threadId) === threadId);
            if (thread === undefined || runtime === undefined) return undefined;
            const followUp = await routeCodeService.readFollowUp?.(
              window,
              decodeCodeThreadId(threadId),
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
      chatRow: (threadId) => chatService.navigationRow(decodeChatThreadId(threadId)),
      workThread: (threadId) => workThreadProjection.read(decodeWorkThreadId(threadId)),
      workRuntime: (threadId) => observeWorkThreadRuntime(decodeWorkThreadId(threadId)),
      codeThread: (threadId) => persistence.readCodeThread(decodeCodeThreadId(threadId)),
      codeActivity: (threadId) =>
        codeService instanceof CodeService
          ? codeService.threadActivity(decodeCodeThreadId(threadId))
          : {},
      codeFollowUpOpen: (threadId) =>
        followUpAwaitsPerson(
          readCodeThreadFollowUp(persistence.connection, decodeCodeThreadId(threadId)),
        ),
    });
    restartContinuation.current = async ({ threadId, windowId, mode }) => {
      if (mode === "chat") chatService.settleCutOffTurns(decodeChatThreadId(threadId));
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
    guardChatAttachmentPurge(async (threadId) => {
      const result = await threadMessageQueue.purgeThread(
        decodeThreadMessageQueueScope({ mode: "chat", threadId }),
      );
      if (result.status !== "released")
        throw new Error("Queued attachments could not be released.");
    });
    yield* Effect.promise(() => chatService.recoverPendingDeletions());
    // Accepted queue items retain images before draft recovery removes uploads
    // whose composer disappeared during the previous host process.
    yield* Effect.promise(() => chatService.recoverManagedAttachments());
    yield* Effect.promise(() => codeAttachments.recover());
    yield* Effect.promise(() => workAttachments.recover());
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
    const workThreadWakeupPort: ThreadWakeupModePort = {
      threadOpen: (threadId) => {
        try {
          return workThreadProjection.read(decodeWorkThreadId(threadId))?.lifecycle === "active";
        } catch {
          return false;
        }
      },
      startTurn: async (threadId, prompt, submissionId, current) => {
        if (
          !enabledModes(
            persistence.readShellSettings()?.settings ?? defaultShellSettings(),
          ).includes("work")
        ) {
          return { status: "refused", message: "Work is turned off on this host." };
        }
        const thread = workThreadProjection.read(decodeWorkThreadId(threadId));
        if (thread === undefined || thread.bindingRevisionId === undefined) {
          return { status: "refused", message: "The Work thread is unavailable." };
        }
        const requestId = submissionId ?? randomUUID();
        if (
          submissionId !== undefined &&
          workTurnProjection.lookup(decodeWorkTurnRequestId(requestId))?.threadId === thread.id
        ) {
          return { status: "started", turnId: requestId };
        }
        if (workTurnService.isTurnActive(thread.id) || workTurnService.isTurnStarting(thread.id)) {
          return { status: "busy" };
        }
        return await wakeupTurnOutcome(
          workTurnService.startHostTurn(
            ROUTINE_HOST_SCOPE_ID,
            {
              kind: "start-work-thread-turn",
              requestId: decodeWorkTurnRequestId(requestId),
              threadId: thread.id,
              turnId: decodeWorkTurnId(submissionId ?? randomUUID()),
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
            current === undefined ? undefined : { admissionCurrent: current },
          ),
          requestId,
        );
      },
    };
    // The runtime's own turn runs at the thread's level as the host, like a
    // wake-up's, and takes up the session the last turn left; its prompt is
    // never sent, it records why the turn exists. A thread with a turn
    // starting or running is busy, and the keeper asks again shortly.
    startWorkRuntimeTurn = async (key) => {
      if (!key.startsWith("work:"))
        return { status: "refused", message: "That session is not a Work thread's." };
      if (
        !enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
          "work",
        )
      )
        return { status: "refused", message: "Work is turned off on this host." };
      let thread: ReturnType<typeof workThreadProjection.read>;
      try {
        thread = workThreadProjection.read(decodeWorkThreadId(key.slice("work:".length)));
      } catch {
        thread = undefined;
      }
      if (thread === undefined || thread.bindingRevisionId === undefined)
        return { status: "refused", message: "The Work thread is unavailable." };
      if (workTurnService.isTurnActive(thread.id) || workTurnService.isTurnStarting(thread.id))
        return { status: "busy" };
      try {
        const result = await workTurnService.startFirstTurn(
          ROUTINE_HOST_SCOPE_ID,
          {
            kind: "start-work-thread-turn",
            requestId: decodeWorkTurnRequestId(randomUUID()),
            threadId: thread.id,
            turnId: decodeWorkTurnId(randomUUID()),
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
          { runtimeTurn: true },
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
    // A Work thread's live tasks are read and stopped by a window on this
    // host holding its Project, as a Code thread's are; a paired device does
    // not see them yet. Its outside sessions answer only the person, and the
    // turn service judges the thread, its Project and folder.
    const workSessionRoutes = createWorkSessionRouteHandler({
      windowAuthorityStore,
      canOpenThread: (windowId, threadId) => {
        const device = isPairedDeviceScope(windowId);
        if (device && isRestrictedDeviceScope(windowId)) return false;
        try {
          const thread = workThreadProjection.read(threadId);
          if (thread === undefined) return false;
          return device
            ? persistence.readProject(thread.projectId)?.type === "work"
            : windowHoldsProject(windowId, thread.projectId, "work");
        } catch {
          return false;
        }
      },
      liveTasks: (threadId) => outlivingWorkSessions.liveTasks(workSessionKey(threadId)),
      stopLiveTasks: (threadId) => outlivingWorkSessions.stopThread(workSessionKey(threadId)),
      isPerson: (windowId) => !isRoutineHostScope(windowId) && !isRestrictedDeviceScope(windowId),
      nativeSessions: (windowId, threadId) => workTurnService.nativeSessions(windowId, threadId),
      adoptNativeSession: (windowId, threadId, nativeSessionId, actor) =>
        workTurnService.adoptNativeSession(windowId, threadId, nativeSessionId, actor),
    });
    const isWorkCoordinatorThread = (threadId: string): boolean => {
      let thread: WorkThread | undefined;
      try {
        thread = workThreadProjection.read(decodeWorkThreadId(threadId));
      } catch {
        return false;
      }
      if (thread === undefined) return false;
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
    ): Promise<
      | { readonly status: "started"; readonly turnId: string }
      | { readonly status: "refused"; readonly message: string }
    > => {
      const thread = workThreadProjection.read(decodeWorkThreadId(threadId));
      if (thread === undefined || thread.bindingRevisionId === undefined) {
        return { status: "refused", message: "The Work thread is unavailable." };
      }
      const requestId = randomUUID();
      // The host starts the turn as itself, as a routine's run is started;
      // admission rechecks the thread, its Project and its authority, and
      // the turn runs at the thread's own level.
      const result = await workTurnService.startFirstTurn(ROUTINE_HOST_SCOPE_ID, {
        kind: "start-work-thread-turn",
        requestId: decodeWorkTurnRequestId(requestId),
        threadId: thread.id,
        turnId: decodeWorkTurnId(randomUUID()),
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
      });
      return result.kind === "accepted"
        ? { status: "started", turnId: requestId }
        : { status: "refused", message: "The turn was not admitted." };
    };
    const workCoordinatorCounts = createCoordinatorCountStore(persistence.connection);
    // A message wakes a Work thread whose switch is on, as it wakes a Code
    // thread, counted in the store Code's wakes use so a restart keeps the
    // hourly and round bounds.
    const workMessageWake = new WorkMessageWake({
      messageWakeDefaults: () => {
        const settings = persistence.readShellSettings()?.settings ?? defaultShellSettings();
        return { wakesPerHour: settings.messageWakesPerHour, rounds: settings.messageWakeRounds };
      },
      readThread: (threadId) => {
        let thread: ReturnType<typeof workThreadProjection.read>;
        try {
          thread = workThreadProjection.read(decodeWorkThreadId(threadId));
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
      turnActive: (threadId) => workTurnService.isTurnActive(decodeWorkThreadId(threadId)),
      latestTurnId: (threadId) => {
        const latest = workTurnProjection.latestForThread(decodeWorkThreadId(threadId));
        return latest === undefined ? undefined : String(latest.requestId);
      },
      startHostTurn: startWorkHostTurn,
      counts: workCoordinatorCounts,
      now: () => Date.now(),
      onError: (message, error) => console.error(`[work-wake] ${message}`, error),
    });
    const workCoordinatorService = new WorkCoordinatorService({
      linkedWorkers: () => deps.hostSiblingThreadsSlot?.currentRemoteActions()?.linkedWorkers,
      journal: persistence.journal,
      projection: workCoordinatorProjection,
      readProject: (projectId) => persistence.readProject(projectId),
      readThread: (threadId) => workThreadProjection.read(threadId),
      readThreads: () => workThreadProjection.list(),
      readSettings: () => workThreadProjection.settings(),
      canAccessProject: (windowId, projectId) =>
        isPairedDeviceScope(windowId)
          ? persistence.readProject(projectId)?.type === "work"
          : windowHoldsProject(windowId, projectId, "work"),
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
        const thread = workThreadProjection.read(threadId);
        if (thread === undefined) return undefined;
        return workSiblingThreadState(thread, {
          activity: observeWorkThreadRuntime,
          turnUpdates: (id) => workTurnProjection.listForThread(id),
        }).state;
      },
      latestTurnId: (threadId) => {
        const latest = workTurnProjection.latestForThread(threadId);
        return latest === undefined ? undefined : String(latest.requestId);
      },
      resolveWorkingDirectory: resolveBoundThreadWorkingDirectory,
      createThread: async (windowId, creation, executionContext) => {
        try {
          return await workThreadServiceWithWorkflows.execute(windowId, creation, executionContext);
        } catch (error) {
          if (error instanceof WorkThreadServiceError) {
            return { kind: "creation-not-started", failure: error.failure };
          }
          throw error;
        }
      },
      startHostTurn: (threadId, prompt) => startWorkHostTurn(String(threadId), prompt),
      enableMessageWake: (threadId, actor) =>
        workThreadService.enableMessageWakeForCoordinator(threadId, actor),
      counts: workCoordinatorCounts,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      now: () => Date.now(),
      onWorkerNotice: ({ coordinatorThreadId, workerThreadId, state, linked }) =>
        workMessageWake.wakeForWorkerNotice({
          coordinatorThreadId: String(coordinatorThreadId),
          workerThreadId: String(workerThreadId),
          state,
          ...(linked === true ? { linked } : {}),
        }),
    });
    const workCoordinatorSweepTimer = setInterval(() => {
      void workCoordinatorService.sweep().catch((error: unknown) => {
        console.error("[work-coordinator] Sweep failed.", error);
      });
    }, 5_000);
    workCoordinatorSweepTimer.unref();
    yield* Effect.addFinalizer(() => Effect.sync(() => clearInterval(workCoordinatorSweepTimer)));
    const unsubscribeWorkMessageWake = persistence.journal.subscribeCommitted((append) =>
      workMessageWake.onCommittedEvents(append.events),
    );
    // A turn that filed a finished report settles its thread once it completes.
    const finishedReportSettle = new FinishedReportSettle({
      turnUpdate: (event) => {
        if (event.eventName !== "work.turn-updated@1") return undefined;
        const updated = decodeWorkTurnUpdated(event.payload);
        return {
          threadId: String(updated.threadId),
          turnId: String(updated.turnId),
          completed: updated.status === "completed",
        };
      },
      latestReportTurnId: (threadId) => {
        const latest = finishedReceipts.latest(threadId);
        return latest === undefined || latest.stale ? undefined : latest.receipt.turnId;
      },
      reportStillStands: (threadId, reportTurnId) => {
        const latest = workTurnProjection.listForThread(decodeWorkThreadId(threadId)).at(-1);
        const report = finishedReceipts.latest(threadId);
        return (
          report !== undefined &&
          finishedReportStillStands({
            reportTurnId,
            latestTurn:
              latest === undefined
                ? undefined
                : { turnId: String(latest.turnId), completed: latest.status === "completed" },
            settledSinceReport: threadSettledSince(persistence.journal, {
              aggregateType: "work-thread",
              threadId,
              since: report.receipt.recordedAt,
            }),
          })
        );
      },
      enabled: () =>
        effectiveThreadSettleRules(
          persistence.readShellSettings()?.settings ?? defaultShellSettings(),
        ).finishedReport,
      settle: async (threadId) => {
        const id = decodeWorkThreadId(threadId);
        const thread = workThreadProjection.read(id);
        if (thread === undefined) return { status: "skipped", reason: "not-found" };
        // A finished turn that left the person a decision keeps the thread in view.
        if (workTurnDecision(thread, workTurnProjection.listForThread(id)) !== undefined) {
          return { status: "skipped", reason: "decision-pending" };
        }
        // A child still going, or one whose result the lead has not read, keeps
        // the thread in view, as it keeps the board card's count.
        if (
          managedChildWorkPending(
            persistence.agentRunProjection.parentSummary(decodeAgentRunParentThreadId(String(id))),
          )
        ) {
          return { status: "skipped", reason: "child-work" };
        }
        return workThreadService.settleFinishedThread(id);
      },
      onError: (message, error) => console.error(`[work-settle] ${message}`, error),
    });
    const unsubscribeFinishedReportSettle = persistence.journal.subscribeCommitted((append) =>
      finishedReportSettle.onCommittedEvents(append.events),
    );
    const unsubscribeFollowUpsClosed = threadFollowUpSuggestions.subscribeClosed((threadId) =>
      finishedReportSettle.recheck(threadId),
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        unsubscribeFinishedReportSettle();
        unsubscribeFollowUpsClosed();
      }),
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
    const closeSecretCards = closeSecretCardsOnMessage({
      service: threadSecretFacts.service,
      threadProjectId: codeOrWorkThreadProjectId({
        readCodeThread: (threadId) => persistence.readCodeThread(threadId),
        readWorkThread: (threadId) => workThreadProjection.read(threadId),
      }),
      hubActScope: deps.hubActScopeSlot.current,
    });
    const threadMessageQueueRoutes = createThreadMessageQueueRouteHandler({
      service: threadMessageQueue,
      windowAuthorityStore,
      onMessageSent: closeSecretCards,
    });
    // A wake-up is read and cancelled where its thread can be opened: a
    // window holding the Work Project, or reaching the Code Project. A device
    // the host's own person paired holds no workspace and reaches a thread as
    // its own send would: any Work Project's, any active Code Project's.
    const canOpenWorkOrCodeThread = (
      windowId: WindowId,
      mode: "work" | "code",
      threadId: string,
    ): boolean => {
      const device = isPairedDeviceScope(windowId);
      if (device && isRestrictedDeviceScope(windowId)) return false;
      try {
        if (mode === "work") {
          const thread = workThreadProjection.read(decodeWorkThreadId(threadId));
          if (thread === undefined) return false;
          return device
            ? persistence.readProject(thread.projectId)?.type === "work"
            : windowHoldsProject(windowId, thread.projectId, "work");
        }
        const thread = persistence.readCodeThread(decodeCodeThreadId(threadId));
        if (thread === undefined) return false;
        return device
          ? codeProjectAccess.hasActiveCodeProject(thread.projectId)
          : canAccessCodeProject(windowId, thread.projectId);
      } catch {
        return false;
      }
    };
    const threadWakeupRoutes = createThreadWakeupRouteHandler({
      service: () => threadWakeups.service,
      windowAuthorityStore,
      canOpenThread: canOpenWorkOrCodeThread,
    });
    return {
      sendThreadTurn: sendSideTaskTurn,
      startProjectThread,
      canOpenWorkOrCodeThread,
      fileMentionRoutes,
      fileMentionService,
      goalLoopRoutes,
      outlivingWorkSessions,
      goalLoopService,
      threadExportRoutes,
      threadExportService,
      threadHandOffProvider,
      threadHandOffRoutes,
      threadMessageQueue,
      threadMessageQueueRoutes,
      threadWakeupRoutes,
      workSessionRoutes,
      workThreadWakeupPort,
      workArtifactProjection,
      workCoordinatorService,
      workThreadService,
      workThreadMentions,
      workThreadReads,
      workThreadsToolsFor,
      observeWorkThreadRuntime,
      onWorkTurnCancelled,
      workThreadServiceWithWorkflows,
      workTurnService,
      workflowService,
    };
  });
}

export type WorkWiring = Effect.Success<ReturnType<typeof wireWork>>;

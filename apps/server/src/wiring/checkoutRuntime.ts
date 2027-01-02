import {
  readCodeProviderTurnQuietFacts,
  readCoordinatorScopeOrigin,
} from "../checkout/codeProviderTurnRecordedState";
import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import {
  THREAD_PROTOCOL,
  THREAD_ROUTE,
  THREAD_NAVIGATION_TOPIC,
  THREAD_COMMAND,
} from "@octant/contracts/thread-protocol";
import {
  readCheckoutThreadsWithIssueHistory,
  readCodePlannerProposals,
  readCoordinatorEndedSinceApproval,
  readPullRequestSettleCandidates,
  readUnsettledApprovalIds,
} from "../persistence/checkoutThreadProjection";
import { threadMoveHeld } from "../persistence/threadMoveOwnership";
import { olderFollowUpSenders } from "../automation/automationMessageSender";
import { snoozeRaisedHand } from "@octant/domain/thread-completion-policy";
import { selectedThreadRepositories } from "../checkout/threadRepositorySelections";
import {
  documentToolsForTurn,
  type ResolveDocumentAgentBinding,
} from "../documents/cloudDocumentAgentTools";
import { createCloudDocumentJournal } from "../documents/cloudDocumentJournal";
import { storageToolsForTurn, type StorageToolPort } from "../storage/storageTools";
import { decodeCodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import { createThreadRepositoryTools } from "../checkout/threadRepositoryTools";
import { inspectMovedCheckoutTurn } from "../environment/personalCheckoutMoves";
import { projectConversationId } from "../checkout/projectConversationBinding";
import { connectorAppKeeper } from "../persistence/threadConnectorAppStore";
import { scriptedWorkflowTurnOwner } from "../scriptedWorkflows/scriptedWorkflowOwnership";
import { connectorAppNotesContext } from "../persistence/threadConnectorAppNoteStore";
import {
  composerThreadProjectId,
  createComposerPromptAdmission,
} from "../composer/composerPromptAdmission";
import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import { redactHostSecrets } from "../process/secretRedaction";
import { isProtectedSecretPath } from "../process/secretGuard";
import { createCoordinatorWorkerAccess } from "./coordinatorWorkerAccess";
import { createPlannerThreadCreation } from "./plannerThreadCreation";
import {
  coordinatorScopeOriginOf,
  scopeOriginUnder,
  turnHoldsCoordinatorScope,
  type TurnScopeFacts,
} from "../turnScope";
import { textNamesProtectedPath } from "../threadToolCallRecorder";
import { cleanedUpWorktreeOf } from "../checkout/cleanedUpWorktrees";
import { decodeBrowserThreadId, decodeProviderInstanceId, type ProjectId } from "@octant/contracts";
import { ownPullRequestsFromHistory } from "../checkout/checkoutThreadMetadataService";
import { createWorkflowPullRequestObservation } from "../checkout/workflowPullRequestObservation";
import { splitRepositoryName } from "../checkout/pullRequestLinkService";
import { MergedThreadPutAway, threadDeliversPullRequest } from "../checkout/mergedThreadPutAway";
import { LinkedIssueWriteBack } from "../trackerIssues/linkedIssueWriteBack";
import {
  linkedIssueUpdatePort,
  type LinkedIssueUpdatePort,
} from "../trackerIssues/agentIssueUpdates";
import {
  autoFixOfferFor,
  followUpAwaitsPerson,
  pullRequestHandoffHasNotice,
  withPullRequestHandoffLine,
} from "@octant/domain/code-pull-request-switch-policy";
import { DesignSystemFiles } from "../designSystems/designSystemFiles";
import { designSystemTurnContext } from "../designSystems/designSystemContext";
import { createRepositoryInstructionsReader } from "../harness/repositoryInstructionFiles";
import {
  browserToolTransport,
  threadReachesCheckout,
  threadToolStepLimit,
  usageLimitFromReading,
} from "@octant/domain";
import { codeProjectAgentsMayUpdateIssues } from "@octant/domain/project-policy";
import { accessWithinProjectLimit } from "@octant/domain/guardrail-policy";
import { resolveConnectedGitHubRepository } from "../checkout/connectedRepository";
import {
  physicalDirectoryIdentity,
  threadWorkingDirectoryCurrent,
} from "../threadWorkingDirectoryAuthority";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import { rememberModelBinding } from "../browser/browserAppManagedTools";
import {
  ownBranchIsShared,
  projectForgeChoicesFor,
  standingMergeAllowanceFor,
} from "../checkout/standingMergeAllowance";
import { decodeComputerUseOwner } from "@octant/contracts/computer-use-plugin";
import { chosenAutoReviewer } from "@octant/domain/guardrail-policy";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  decodeCodeEvidenceContentId,
  decodeCheckoutThreadFailure,
  decodeCodeOperationId,
  decodeCodeProjectPullRequestSwitchTarget,
  decodeProviderSessionId,
  PLAN_APPROVED_TURN_PROMPT,
  RUNTIME_STARTED_TURN_PROMPT,
  decodeCodeRelativePath,
  decodeThreadId,
  type ThreadId,
  decodeThreadMessageQueueScope,
  decodeContextSubjectRef,
  decodeImageGenerationScopeId,
  decodeThreadWorkingDirectory,
  LOCAL_TOOL_HOST_ID,
  THREAD_RETENTION_EVENT_NAMES,
  type CodeOperationId,
  type CodeCheckoutIdentity,
  type ThreadWithCheckout,
  type MessageSender,
  type WindowId,
} from "@octant/contracts";
import type { NativeHarnessEditDiagnosticsPort } from "../harness/nativeHarnessTools";
import { Effect } from "effect";
import { createProductFeedbackTurnPort } from "../browser/productFeedbackTurnPort";
import { resolveBoundThreadWorkingDirectory } from "../threadWorkingDirectoryAuthority";
import { attachWorkRequestRuntime } from "../folder/workRequestRuntime";
import { isProjectMainExistingWorktree } from "../checkout/codeCheckoutRootResolver";
import {
  CheckoutThreadService,
  CheckoutThreadServiceError,
} from "../checkout/checkoutThreadService";
import { managedWorktreeHostScope } from "../checkout/managedWorktreeHostScope";
import {
  beginUnconfirmedStepSettlement,
  type CodeOperationRuntime,
  type CodeOperationRuntimeOptions,
  type CodeStoppedTurn,
  type CodeTrackerToolInput,
  createCodeOperationRuntime,
} from "../checkout/codeOperationRuntime";
import { combineAppManagedToolSets } from "../providers/appManagedToolSet";
import { CodePlannerService } from "../checkout/codePlannerService";
import {
  CodeProjectPullRequestSwitchService,
  pullRequestAutoFixRoutes,
} from "../checkout/codeProjectPullRequestSwitchService";
import {
  CheckoutProjectPullRequestImplementationThreadService,
  createNodePullRequestImplementationThreadGitPort,
} from "../checkout/checkoutProjectPullRequestImplementationThreadService";
import { PullRequestReviewerRegistry } from "../pullRequestReviewers/pullRequestReviewerRegistry";
import { createPullRequestReviewHostRuntime } from "../pullRequestReviewers/pullRequestReviewHostRuntime";
import { createPullRequestReviewRouteHandler } from "../pullRequestReviewers/pullRequestReviewRoutes";
import { PullRequestReviewService } from "../pullRequestReviewers/pullRequestReviewService";
import {
  BUNDLED_PULL_REQUEST_GUIDE_WRITER_DISPLAY_NAME,
  BUNDLED_PULL_REQUEST_GUIDE_WRITER_ID,
  createBundledPullRequestGuideWriter,
} from "../pullRequestGuides/bundledPullRequestGuideWriter";
import { PullRequestGuideWriterRegistry } from "../pullRequestGuides/pullRequestGuideWriterRegistry";
import {
  createPullRequestGuideRouteHandler,
  pullRequestViewedViewOf,
} from "../pullRequestGuides/pullRequestGuideRoutes";
import { PullRequestGuideService } from "../pullRequestGuides/pullRequestGuideService";
import type {
  ForgePullRequestSwitchPort,
  ForgePullRequestViewedPort,
} from "../checkout/forgePullRequestPorts";
import {
  SECOND_MODEL_PULL_REQUEST_REVIEWER_DISPLAY_NAME,
  SECOND_MODEL_PULL_REQUEST_REVIEWER_ID,
  createSecondModelPullRequestReviewer,
} from "../pullRequestReviewers/secondModelPullRequestReviewer";
import {
  BUNDLED_PULL_REQUEST_GUIDE_WRITER_COMPONENT_ID,
  SECOND_MODEL_PULL_REQUEST_REVIEWER_COMPONENT_ID,
} from "@octant/plugin-host/first-party-plugins";
import { isFirstPartyIntegrationEffective } from "../github/githubIntegrationEffective";
import type { PullRequestWatchPort } from "../checkout/pullRequestWatchPort";
import {
  createPullRequestExtendedPort,
  githubOwnerAndName,
} from "../checkout/pullRequestExtendedService";
import type { CodePullRequestExtendedPort } from "../checkout/pullRequestExtendedPort";
import type { PullRequestCiPort } from "../checkout/pullRequestCiPort";
import { CHECKOUT_THREAD_MOVED_TO_WORKTREE, decodeThreadMovedToWorktree } from "@octant/contracts";
import { createThreadPullRequestMergeObserver } from "../wakeups/threadPullRequestMerge";
import { isRoutineHostScope, ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { saveGeneratedImageUnder, writeConfinedNewFileUnder } from "../image/generatedImageSave";
import { hostIconSetsUnder } from "../image/iconSetRenderer";
import { createThreadImageAgentTools } from "../image/imageAgentTools";
import { createThreadVideoAgentTools } from "../video/videoAgentTools";
import type { NarrationForTurn } from "../speech/narrationTool";
import type { TranscriptionForTurn } from "../speech/transcriptionTool";
import { attachedImageSources, workspaceImageSources } from "../image/threadImageSourcePorts";
import {
  createCodeProfileSkillResolver,
  createStoredCodeProfileSkillTextLoader,
} from "../checkout/codeProfileSkillResolver";
import {
  CODE_OPERATION_EVENT_RECORDED,
  MAX_CODE_OPERATION_REPLAY_LIMIT,
} from "../checkout/codeOperationEventStore";
import { CheckoutThreadMetadataService } from "../checkout/checkoutThreadMetadataService";
import { boardBranchConflicts, type BoardConflictAccess } from "../checkout/boardBranchConflicts";
import { previewBoardBranches } from "../checkout/boardBranchPreview";
import {
  boardMembers,
  boardRuntimeActivityFromWorks,
  type CheckoutBoardThread,
  CheckoutBoardService,
  latestCheckoutTurnEnded,
  readsAsCoordinator,
  threadListBoardCards,
  threadListBoardEntries,
} from "../checkout/checkoutBoardService";
import { CodeFollowUpService } from "../checkout/codeFollowUpService";
import { runAllowedWorktreeMove } from "../checkout/agentWorktreeMove";
import { FailingChecksFollowUps } from "../checkout/failingChecksFollowUps";
import { RepositoryTestProcessPort } from "../checkout/repositoryTestProcessPort";
import { TerminalProcessPort } from "../checkout/terminalProcessPort";
import { terminalShellFor } from "../checkout/terminalShell";
import type { CheckoutThreadRouteService } from "../checkoutThreadRoutes";
import { GitMutationPort } from "../checkout/gitMutationPort";
import { checkoutThreadTurns } from "../checkout/codeForkPoint";
import { seedCodeForkHarnessSession } from "../harness/nativeHarnessFork";
import {
  githubReadToolSetIfEffective,
  linearReadToolSetIfEffective,
} from "../github/githubIntegrationEffective";
import { TerminalBrowserGrantService } from "../checkout/terminalBrowserGrantService";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import {
  createCheckoutThreadMentionDirectory,
  threadMentionContextResolver,
  sideChatReturnContextResolver,
  ThreadMentionService,
} from "../folderless/threadMentionService";
import { fileMentionContextBlocks, FileMentionService } from "../fileMentionService";
import {
  checkoutSiblingThreadSource,
  checkoutSiblingThreadState,
  type CheckoutSiblingThreadEvidence,
} from "../siblingThreads/checkoutSiblingThreadSource";
import {
  hostSiblingThreadSource,
  type HostSiblingThreadsSlot,
} from "../siblingThreads/hostSiblingThreadSource";
import {
  offeredProviderModels,
  checkoutTranscriptEntries,
  createCheckoutThreadLifecyclePort,
  createCheckoutThreadReadPort,
  formatPendingQuestionResponse,
} from "../siblingThreads/threadLifecycleService";
import {
  createCrossProjectLaunch,
  type ThreadActionsForCaller,
  type FolderThreadActionsSlot,
} from "../siblingThreads/crossProjectLaunch";
import type {
  ThreadMessageQueueCommand,
  ThreadMessageQueueReadResult,
  ThreadMessageQueueResult,
  ThreadMessageQueueScope,
} from "@octant/contracts";
import { CoordinatorService } from "../coordinator/coordinatorService";
import { scheduleMergeOnHost } from "../wakeups/pullRequestMergeTool";
import { type ThreadWakeupModePort, threadWakeupSender } from "../wakeups/threadWakeupService";
import { createCoordinatorScopeOrigins } from "../coordinator/coordinatorScopeOrigins";
import { createCoordinatorWakeJournal } from "../coordinator/coordinatorWakeJournal";
import { createCoordinatorStagedStartJournal } from "../coordinator/coordinatorStagedJournal";
import {
  createCoordinatorEscalationJournal,
  escalationWait,
} from "../coordinator/coordinatorEscalationJournal";
import {
  queuedMessageReached,
  readQueuedMessages,
} from "../messageQueue/threadMessageQueuePersistence";
import { checkoutTurnParked } from "../messageQueue/threadMessageQueuePorts";
import {
  answerEscalation,
  listEscalationsForWindow,
} from "../coordinator/coordinatorEscalationRequests";
import { createCoordinatorCountStore } from "../coordinator/coordinatorCountStore";
import { readCoordinatorWorkerSpend } from "../coordinator/coordinatorWorkerSpend";
import { coordinatorCandidateFacts } from "../coordinator/coordinatorWorkerFacts";
import { describeTurnImages, type ImageDescriber } from "../harness/imageDescription";
import { lookToolForThread } from "../image/lookTool";
import { providerTakesFileNatively, supportsConversationInput } from "./conversationInputs";
import { modelLabelOf } from "./imageDescriber";
import { createThreadsTools, type CoordinatorToolPort } from "../siblingThreads/siblingThreadTools";
import type { CheckoutThreadsToolsFor } from "../siblingThreads/threadsToolCaller";
import type { ThreadReadToolPort } from "../siblingThreads/threadLifecyclePort";
import {
  readShieldWatcherLabels,
  readThreadExternalContentTaint,
  readThreadsWithExternalContent,
} from "../context/externalContentTaintProjection";
import { CheckoutTurnDecisions, latestProviderTurn } from "../turnDecisions/checkoutTurnDecisions";
import { createSideTaskTools } from "../sideTasks/sideTaskTools";
import {
  createReportFinishedTool,
  observeFolderFinishedDiff,
} from "../finishedReceipts/finishedReceiptTools";
import { isReplayedAndroidEvidence } from "../android/androidToolchainService";
import {
  clampTurnAccessPosture,
  browserTransferLimits,
  defaultShellSettings,
  effectiveThreadSettleRules,
  enabledModes,
  isNativeHarnessDriverKind,
  projectExtraFolderRoots,
  permissionModeOf,
  resolveWorktreeSettingsForProject,
  folderAccessOfMode,
} from "@octant/domain";
import { createActiveWorkProjects } from "../activeWork/activeWorkProjects";
import { toSummary as projectSummary } from "../projectService";
import {
  activeWorkProject,
  codeActiveWork,
  type ActiveWorkFacts,
} from "../activeWork/activeWorkRow";
import { createCanvasAgentTools } from "../canvas/canvasAgentTools";
import { type CheckoutThreadWiring, stableCodeFileId } from "./checkoutThreads";
import {
  makeConfiguredAccountSessionCarrier,
  makeConfiguredProviderDriver,
  type ProvidersWiring,
} from "./providers";
import type { ServerStart } from "./serverShape";
import type { HarnessWiring } from "./harness";
import { scopeActsAsPerson, type AuthorityWiring } from "./authority";
import type { FoundationsWiring } from "./foundations";
import type { AgentRunsWiring } from "./agentRuns";
import type { IntegrationsWiring } from "./integrations";
import type { ComputerUseWiring } from "./computerUse";
import type { WorkspaceWiring } from "./workspace";
import type { WorkRequestStateWiring } from "./workRequestState";
import type { HarnessStateWiring } from "./harnessState";
import type { DevicesWiring } from "./devices";
import type { BrowserWiring } from "./browser";
import type { CanvasWiring } from "./canvas";
import {
  appToolLevelForThread,
  nativeSetupOption,
  sessionNativeSetup,
} from "../providers/providerNativeSetup";
import {
  launchCredentialsKey,
  providerOwnChannelsFromSettings,
} from "../providers/providerOwnChannels";
import { resolveProviderTerminal } from "../providers/providerTerminal";
import { homedir } from "node:os";
import {
  backgroundSessionIdleLimitMs,
  providerToolCallPauseLimitMs,
  stalledTurnLimitMs,
} from "../providers/turnBudget";
import { OutlivingSessions, type RuntimeTurnStarter } from "../providers/outlivingSessions";
import { createRestartCutOffTasks } from "../providers/restartCutOffTasks";
import { createCodePullRequestWaitRouteHandler } from "../checkout/codePullRequestWaitRoutes";
import { createCodeSessionRouteHandler } from "../checkout/codeSessionRoutes";
import {
  checkoutSessionKey,
  checkoutSessionTerms,
  type FirstRunSessionSource,
} from "../checkout/codeOperationRuntime";
import { stopKeptSessionsOfChangedCheckoutThreads } from "../checkout/checkoutKeptSessions";

/** The providers whose own sessions first run may bring in. */
const FIRST_RUN_SESSION_DRIVER_KINDS: ReadonlySet<string> = new Set([
  "claude",
  "codex",
  "opencode",
  "pi",
  "oh-my-pi",
]);

export function withCodeOperationRuntime(
  service: CheckoutThreadRouteService,
  runtime: CodeOperationRuntime,
): CheckoutThreadRouteService {
  const readEvidenceBatch = runtime.readEvidenceBatch?.bind(runtime);
  const runningThreads = service.runningThreads;
  return {
    bootstrap: (windowId) => service.bootstrap(windowId),
    navigation: (windowId) => service.navigation(windowId),
    settings: () => service.settings(),
    ...(service.archivedThreads === undefined
      ? {}
      : { archivedThreads: service.archivedThreads.bind(service) }),
    ...(runningThreads === undefined
      ? {}
      : { runningThreads: (windowId) => runningThreads.call(service, windowId) }),
    read: (windowId, threadId, reads) => service.read(windowId, threadId, reads),
    execute: (windowId, command, signal, context) =>
      service.execute(windowId, command, signal, context),
    executeOperation: (windowId, command, options) => runtime.execute(windowId, command, options),
    inspectTerminal: (windowId, input) => runtime.inspectTerminal(windowId, input),
    ...(runtime.providerFileReview === undefined
      ? {}
      : { providerFileReview: runtime.providerFileReview.bind(runtime) }),
    watchTerminal: (windowId, input) => runtime.watchTerminal(windowId, input),
    subscribe: (windowId, threadId, afterSequence, signal) =>
      service.subscribe(windowId, threadId, afterSequence, signal),
    subscribeOperation: async function* (windowId, threadId, operationId, afterCursor, signal) {
      const frames = await runtime.subscribe(
        windowId,
        threadId,
        operationId,
        afterCursor,
        100,
        signal,
      );
      yield* frames;
    },
    ...(runtime.holdsRead === undefined
      ? {}
      : { holdsOperationRead: runtime.holdsRead.bind(runtime) }),
    conversation: (windowId, threadId, afterCursor, limit) =>
      runtime.conversation(windowId, threadId, afterCursor, limit),
    conversationWindow: (windowId, threadId, request) =>
      runtime.conversationWindow(windowId, threadId, request),
    turnSteps: (windowId, threadId, operationId, request) =>
      runtime.turnSteps(windowId, threadId, operationId, request),
    ...(runtime.readChangesSinceMessage === undefined
      ? {}
      : { readChangesSinceMessage: runtime.readChangesSinceMessage.bind(runtime) }),
    readContent: (windowId, contentId) => service.readContent(windowId, contentId),
    readOperationContent: (windowId, threadId, operationId, contentId, admissionCurrent) =>
      runtime.readEvidence(
        windowId,
        threadId,
        operationId,
        decodeCodeEvidenceContentId(contentId),
        admissionCurrent,
      ),
    ...(readEvidenceBatch === undefined
      ? {}
      : {
          readOperationContents: (windowId, input, admissionCurrent) =>
            readEvidenceBatch(windowId, input, admissionCurrent),
        }),
    saveFile: (windowId, input, actor) => service.saveFile(windowId, input, actor),
    openFile: (windowId, input) => service.openFile(windowId, input),
    ...(service.openCitedFile === undefined
      ? {}
      : { openCitedFile: service.openCitedFile.bind(service) }),
    ...(service.resolveDesktopFileTarget === undefined
      ? {}
      : { resolveDesktopFileTarget: service.resolveDesktopFileTarget.bind(service) }),
    ...(service.readGitHistory === undefined
      ? {}
      : { readGitHistory: service.readGitHistory.bind(service) }),
    ...(service.readLineAttribution === undefined
      ? {}
      : { readLineAttribution: service.readLineAttribution.bind(service) }),
    ...(service.listFiles === undefined ? {} : { listFiles: service.listFiles.bind(service) }),
    ...(service.readFile === undefined ? {} : { readFile: service.readFile.bind(service) }),
    ...(service.listTests === undefined ? {} : { listTests: service.listTests.bind(service) }),
    readRepositoryTestStatus: (windowId, input) =>
      runtime.readRepositoryTestStatus(windowId, input.threadId, input.checkoutId),
    ...(service.watchFiles === undefined ? {} : { watchFiles: service.watchFiles.bind(service) }),
    ...(service.searchFiles === undefined
      ? {}
      : { searchFiles: service.searchFiles.bind(service) }),
    ...(service.searchTranscript === undefined
      ? {}
      : { searchTranscript: service.searchTranscript.bind(service) }),
    ...(service.listSearchableThreads === undefined
      ? {}
      : { listSearchableThreads: service.listSearchableThreads.bind(service) }),
    ...(service.stageEvidence === undefined
      ? {}
      : { stageEvidence: service.stageEvidence.bind(service) }),
    ...(service.stageAttachment === undefined
      ? {}
      : { stageAttachment: service.stageAttachment.bind(service) }),
    ...(service.readAttachment === undefined
      ? {}
      : { readAttachment: service.readAttachment.bind(service) }),
    ...(service.discardAttachment === undefined
      ? {}
      : { discardAttachment: service.discardAttachment.bind(service) }),
    ...(service.mergeProjectPullRequest === undefined
      ? {}
      : { mergeProjectPullRequest: service.mergeProjectPullRequest.bind(service) }),
  };
}

export function withCodeBoard(
  service: CheckoutThreadRouteService,
  queryBoard: NonNullable<CheckoutThreadRouteService["queryBoard"]>,
): CheckoutThreadRouteService {
  return {
    bootstrap: (windowId) => service.bootstrap(windowId),
    navigation: (windowId) => service.navigation(windowId),
    settings: () => service.settings(),
    ...(service.archivedThreads === undefined
      ? {}
      : { archivedThreads: service.archivedThreads.bind(service) }),
    read: (windowId, threadId, reads) => service.read(windowId, threadId, reads),
    execute: (windowId, command, signal, context) =>
      service.execute(windowId, command, signal, context),
    subscribe: (windowId, threadId, afterSequence, signal) =>
      service.subscribe(windowId, threadId, afterSequence, signal),
    readContent: (windowId, contentId) => service.readContent(windowId, contentId),
    saveFile: (windowId, input, actor) => service.saveFile(windowId, input, actor),
    openFile: (windowId, input) => service.openFile(windowId, input),
    ...(service.openCitedFile === undefined
      ? {}
      : { openCitedFile: service.openCitedFile.bind(service) }),
    ...(service.resolveDesktopFileTarget === undefined
      ? {}
      : { resolveDesktopFileTarget: service.resolveDesktopFileTarget.bind(service) }),
    ...(service.readGitHistory === undefined
      ? {}
      : { readGitHistory: service.readGitHistory.bind(service) }),
    ...(service.readLineAttribution === undefined
      ? {}
      : { readLineAttribution: service.readLineAttribution.bind(service) }),
    ...(service.listFiles === undefined ? {} : { listFiles: service.listFiles.bind(service) }),
    ...(service.readFile === undefined ? {} : { readFile: service.readFile.bind(service) }),
    ...(service.listTests === undefined ? {} : { listTests: service.listTests.bind(service) }),
    ...(service.readRepositoryTestStatus === undefined
      ? {}
      : { readRepositoryTestStatus: service.readRepositoryTestStatus.bind(service) }),
    ...(service.watchFiles === undefined ? {} : { watchFiles: service.watchFiles.bind(service) }),
    ...(service.searchFiles === undefined
      ? {}
      : { searchFiles: service.searchFiles.bind(service) }),
    ...(service.searchTranscript === undefined
      ? {}
      : { searchTranscript: service.searchTranscript.bind(service) }),
    ...(service.listSearchableThreads === undefined
      ? {}
      : { listSearchableThreads: service.listSearchableThreads.bind(service) }),
    queryBoard,
    ...(service.executeOperation === undefined
      ? {}
      : { executeOperation: service.executeOperation.bind(service) }),
    ...(service.inspectTerminal === undefined
      ? {}
      : { inspectTerminal: service.inspectTerminal.bind(service) }),
    ...(service.watchTerminal === undefined
      ? {}
      : { watchTerminal: service.watchTerminal.bind(service) }),
    ...(service.subscribeOperation === undefined
      ? {}
      : { subscribeOperation: service.subscribeOperation.bind(service) }),
    ...(service.holdsOperationRead === undefined
      ? {}
      : { holdsOperationRead: service.holdsOperationRead.bind(service) }),
    ...(service.conversation === undefined
      ? {}
      : { conversation: service.conversation.bind(service) }),
    ...(service.conversationWindow === undefined
      ? {}
      : { conversationWindow: service.conversationWindow.bind(service) }),
    ...(service.turnSteps === undefined ? {} : { turnSteps: service.turnSteps.bind(service) }),
    ...(service.readChangesSinceMessage === undefined
      ? {}
      : { readChangesSinceMessage: service.readChangesSinceMessage.bind(service) }),
    ...(service.readOperationContent === undefined
      ? {}
      : { readOperationContent: service.readOperationContent.bind(service) }),
    ...(service.readOperationContents === undefined
      ? {}
      : { readOperationContents: service.readOperationContents.bind(service) }),
    ...(service.stageEvidence === undefined
      ? {}
      : { stageEvidence: service.stageEvidence.bind(service) }),
    ...(service.stageAttachment === undefined
      ? {}
      : { stageAttachment: service.stageAttachment.bind(service) }),
    ...(service.readAttachment === undefined
      ? {}
      : { readAttachment: service.readAttachment.bind(service) }),
    ...(service.discardAttachment === undefined
      ? {}
      : { discardAttachment: service.discardAttachment.bind(service) }),
    ...(service.mergeProjectPullRequest === undefined
      ? {}
      : { mergeProjectPullRequest: service.mergeProjectPullRequest.bind(service) }),
  };
}

import {
  bindServerCheckoutTurn,
  serverCodeCheckoutRoot,
  serverProjectOf,
  serverThreadOf,
} from "../serverProjects/serverProjectThreads";
import type { GitService } from "../checkout/gitService";
import { createServerGitService } from "../serverProjects/serverGit";
import { transferServerAttachments } from "../serverProjects/serverAttachments";
import { serverTerminalLogin } from "../serverProjects/serverTerminal";
import { ServerCodeFiles } from "../serverProjects/serverCodeFiles";
import { createServerRepositoryTests } from "../serverProjects/serverTests";
import { serverPullRequestTarget } from "../serverProjects/serverWorktrees";
import { ServerRuntimeRecords } from "../serverProjects/serverRuntimeRecords";
import { privateListenerHostId } from "../remote/privateListenerHostIdentity";

import type { ProjectHookService } from "../projectHooks/projectHookService";
import { reviewFlowsBlockFor, type ReviewFlowsBlockSources } from "../reviewFlows/reviewFlowsBlock";
import type { ThreadRuntimeScratch } from "../providers/providerRuntimeScratch";
import {
  accountRunsThreads,
  harnessOffRefusal,
  runsOnOctantHarness,
} from "../harness/octantHarnessSwitch";

export type CheckoutRuntimeDependencies = Pick<ServerStart, "options" | "persistence"> & {
  readonly storage?: StorageToolPort;
  readonly resolveDocumentAgentBinding?: ResolveDocumentAgentBinding;
  /** Each thread's durable folder for its runtime's own scratch. */
  readonly threadRuntimeScratch: ThreadRuntimeScratch;
  readonly projectHooks: ProjectHookService;
  /** Sees images; absent on a host started without one. */
  readonly imageDescriber?: ImageDescriber;
  readonly narrationForTurn: NarrationForTurn;
  readonly transcriptionForTurn: TranscriptionForTurn;
  readonly hostSiblingThreadsSlot?: HostSiblingThreadsSlot;
} & Pick<
    HarnessStateWiring,
    "serverAttachmentCleanup" | "serverConnection" | "serverProjectStore"
  > &
  Pick<HarnessWiring, "shieldServerStore"> &
  Pick<
    AuthorityWiring,
    | "isPairedDeviceSessionCurrent"
    | "browserCaptures"
    | "browserModelBindings"
    | "agentRunPersistence"
    | "androidInputGrants"
    | "codeActiveTurns"
    | "codeApprovalStore"
    | "codeSessionAuthority"
    | "imageGenerationOffers"
    | "videoOffers"
    | "liveTurns"
    | "machineChangeFeed"
    | "onThreadArchived"
    | "onWindowRevoked"
    | "simulatorInputGrants"
    | "personMemoryAccess"
    | "octantInstructions"
    | "reviewFlows"
    | "isPairedDeviceScope"
    | "isRestrictedDeviceScope"
    | "windowAuthorityStore"
  > &
  Pick<
    AgentRunsWiring,
    | "agentRunAdmission"
    | "hostResourceBudget"
    | "agentsManagedToolsFor"
    | "coordinatorWorkersHolder"
    | "externalContentIngestionStore"
    | "managedWorktreeReceipts"
    | "managedWorktreeSetReceipts"
    | "nativeHarnessRoutingStore"
    | "runtimeOutsideContentMarks"
    | "sideTasks"
    | "sideTaskReportAdmission"
    | "helperQuestions"
    | "finishedReceipts"
    | "structuredOutputs"
    | "threadFollowUpSuggestions"
    | "spendCeiling"
    | "threadAwaitsHarnessApproval"
    | "readThreadHarnessPendingApproval"
    | "turnMetrics"
  > &
  Pick<
    IntegrationsWiring,
    | "agentMessageService"
    | "consumeCreateFromIssueFramed"
    | "projectGithubAccounts"
    | "forgeRouter"
    | "githubAdmittedHosts"
    | "githubExtensionSnapshot"
    | "githubReadToolService"
    | "pullRequestMergeSource"
    | "linearReadToolService"
    | "linkedIssues"
    | "peekCreateFromIssueFramed"
    | "siblingThreadsService"
    | "threadOutsideContentMarks"
  > &
  Pick<ComputerUseWiring, "computerToolsFor" | "computerUseTools" | "threadDesktopDestination"> &
  Pick<
    WorkspaceWiring,
    | "codeBoardPlanProgressSource"
    | "contextHarness"
    | "gitObservationPort"
    | "goalService"
    | "keptImageChoices"
    | "keptVideoChoices"
    | "planService"
    | "playbookService"
    | "projectService"
  > &
  Pick<WorkRequestStateWiring, "workRequestRuntime" | "declineReasonHolder"> &
  Pick<HarnessStateWiring, "onHarnessQuestionAsked" | "onHarnessQuestionSettled"> &
  Pick<
    DevicesWiring,
    | "androidToolchainService"
    | "appleToolchainService"
    | "bindDeviceApprovals"
    | "recordAppleEvidence"
  > &
  Pick<
    CheckoutThreadWiring,
    | "buildCheckoutThreadService"
    | "canAccessCheckoutProject"
    | "checkoutAttachments"
    | "codeProjectAccess"
    | "codeTestDiscovery"
    | "discoverExternalLinkedWorktreesForProject"
    | "onPullRequestSnapshotRefreshed"
    | "bindPullRequestSwitchReconciler"
    | "bindGitlabAgentStanding"
    | "gitlabMergeRequestActions"
    | "pullRequestLinkService"
    | "ghPullRequestActions"
    | "projectPullRequestActionService"
    | "projectPullRequestStackRebaseService"
    | "projectPullRequestCadence"
    | "projectPullRequestService"
    | "projectPullRequestSummary"
    | "observeProjectRemotes"
    | "resolveThreadExtraFolders"
    | "roots"
  > &
  Pick<
    ProvidersWiring,
    | "checkoutThreadDrivers"
    | "connectorHistory"
    | "connectorAppNoteOff"
    | "configuredDriverOptions"
    | "extensionApiService"
    | "extensionPackageStore"
    | "imageJobService"
    | "videoJobService"
    | "nativeHarnessTranscripts"
    | "probeProviderForThreads"
    | "providerAvailabilityMarks"
    | "providerUsageLimitsService"
    | "providerDataDirectory"
    | "verifyModelToolsOnFirstUse"
    | "resolveSelectedExtensions"
    | "pinnedExtensionIds"
    | "suppressedExtensionIds"
    | "worktreePreparation"
  > &
  Pick<
    BrowserWiring,
    | "bindTerminalBrowserSessions"
    | "terminalBrowserTools"
    | "routineBrowserTools"
    | "browserAutomationService"
    | "browserFlows"
    | "browserToolApprovalService"
    | "productFeedbackService"
    | "resolveFeedbackThread"
  > &
  Pick<CanvasWiring, "canvasAgentToolPort" | "threadProjectAssetRoot"> &
  Pick<
    HarnessWiring,
    | "hostShield"
    | "nativeHarnessComposition"
    | "nativeHarnessHooks"
    | "onHarnessRecoveryLifted"
    | "runtimeForgeChanges"
  > & {
    /** Wired by wireFolderlessThreads; read only after startup. */
    readonly checkoutThreadMentionDirectory: () => ReturnType<
      typeof createCheckoutThreadMentionDirectory
    >;
    /** Wired by wireFolderThreads; read only after startup. */
    readonly fileMentionService: () => FileMentionService;
    /** Wired by wireFolderlessThreads; read only after startup. */
    readonly threadMentionService: () => ThreadMentionService;
  } & Pick<
    FoundationsWiring,
    | "conversationInputTransfer"
    | "browserAuthority"
    | "codeBoardEventStore"
    | "codeEvidence"
    | "externalLinkedWorktrees"
    | "isProjectPolicyTargetAllowed"
    | "threadModelRule"
    | "threadModelRuleSlot"
    | "providerRuntimeRegistry"
    | "selectCheckoutConversation"
    | "codeSessionConversation"
    | "folderThreadProjection"
    | "threadWakeups"
    | "resolveHostStrict"
    | "usageLimitHandoffContinuation"
    | "resolveThreadStrict"
  > & {
    /** Earliest wait time per checkout thread across all wait sources, for the sidebar. */
    readonly threadsWaitingSince?: (
      threadIds?: ReadonlyArray<string>,
    ) => ReadonlyMap<string, string>;
    /** The threads among these whose agents still work or will start by themselves. */
    readonly threadsWithAgentsAtWork?: (threadIds: ReadonlyArray<string>) => ReadonlySet<string>;
    /** Folder thread search and paged reads, bound after Work wiring completes. */
    readonly folderThreadReadsSlot?: { current?: ThreadReadToolPort };
    /** Work's thread actions and launch host, filled once Work has wired. */
    readonly folderThreadActionsSlot?: FolderThreadActionsSlot;
    /** Queue port bound after Work wiring completes; used by thread lifecycle tools. */
    readonly threadQueueSlot?: {
      current?: {
        readonly read: (
          windowId: WindowId,
          scope: ThreadMessageQueueScope,
        ) => Promise<ThreadMessageQueueReadResult>;
        readonly execute: (
          windowId: WindowId,
          command: ThreadMessageQueueCommand,
          sender?: MessageSender,
          actingTurn?: { readonly origin: CoordinatorScopeOrigin | undefined },
        ) => Promise<ThreadMessageQueueResult>;
      };
    };
    /** Host preference default for worktree `startFromOrigin`. */
    readonly readStartFromOriginDefault?: (projectId: ProjectId) => boolean;
    /** Thread secrets service and window liveness check for `octant_browser` `type-secret`. */
    readonly threadSecrets?: Pick<
      import("../threadSecrets/threadSecretService").ThreadSecretService,
      "inspectHandle" | "redeem"
    >;
    readonly threadSecretScopeCurrent?: (windowId: WindowId) => boolean;
  };

export function wireCheckoutRuntime(deps: CheckoutRuntimeDependencies) {
  const designSystemFiles = new DesignSystemFiles();
  const imageDescriber = deps.imageDescriber;
  const {
    threadWakeups,
    resolveHostStrict,
    usageLimitHandoffContinuation,
    resolveThreadStrict,
    conversationInputTransfer,
    threadAwaitsHarnessApproval,
    readThreadHarnessPendingApproval,
    agentMessageService,
    agentRunPersistence,
    agentsManagedToolsFor,
    coordinatorWorkersHolder,
    androidInputGrants,
    androidToolchainService,
    appleToolchainService,
    bindDeviceApprovals,
    browserAuthority,
    browserCaptures,
    browserModelBindings,
    bindTerminalBrowserSessions,
    terminalBrowserTools,
    routineBrowserTools,
    browserAutomationService,
    browserFlows,
    browserToolApprovalService,
    buildCheckoutThreadService,
    canAccessCheckoutProject,
    canvasAgentToolPort,
    threadProjectAssetRoot,
    codeActiveTurns,
    codeApprovalStore,
    checkoutAttachments,
    codeBoardEventStore,
    codeBoardPlanProgressSource,
    codeEvidence,
    codeProjectAccess,
    codeSessionAuthority,
    codeTestDiscovery,
    discoverExternalLinkedWorktreesForProject,
    checkoutThreadDrivers,
    checkoutThreadMentionDirectory,
    computerToolsFor,
    computerUseTools,
    threadDesktopDestination,
    configuredDriverOptions,
    consumeCreateFromIssueFramed,
    contextHarness,
    extensionApiService,
    extensionPackageStore,
    externalContentIngestionStore,
    externalLinkedWorktrees,
    fileMentionService,
    githubExtensionSnapshot,
    githubReadToolService,
    githubAdmittedHosts,
    forgeRouter,
    linearReadToolService,
    linkedIssues,
    liveTurns,
    machineChangeFeed,
    hostShield,
    imageGenerationOffers,
    videoOffers,
    imageJobService,
    videoJobService,
    runtimeForgeChanges,
    nativeHarnessComposition,
    nativeHarnessHooks,
    onHarnessQuestionAsked,
    onHarnessQuestionSettled,
    onHarnessRecoveryLifted,
    onPullRequestSnapshotRefreshed,
    bindPullRequestSwitchReconciler,
    bindGitlabAgentStanding,
    gitlabMergeRequestActions,
    pullRequestLinkService,
    ghPullRequestActions,
    onThreadArchived,
    onWindowRevoked,
    nativeHarnessTranscripts,
    options,
    peekCreateFromIssueFramed,
    persistence,
    probeProviderForThreads,
    productFeedbackService,
    resolveFeedbackThread,
    projectPullRequestActionService,
    projectPullRequestStackRebaseService,
    projectPullRequestCadence,
    projectPullRequestService,
    projectPullRequestSummary,
    observeProjectRemotes,
    keptImageChoices,
    keptVideoChoices,
    projectService,
    providerDataDirectory,
    providerRuntimeRegistry,
    recordAppleEvidence,
    resolveSelectedExtensions,
    pinnedExtensionIds,
    suppressedExtensionIds,
    worktreePreparation,
    roots,
    runtimeOutsideContentMarks,
    selectCheckoutConversation,
    codeSessionConversation,
    siblingThreadsService,
    serverAttachmentCleanup,
    serverConnection,
    serverProjectStore,
    shieldServerStore,
    sideTasks,
    sideTaskReportAdmission,
    helperQuestions,
    finishedReceipts,
    threadFollowUpSuggestions,
    gitObservationPort,
    goalService,
    simulatorInputGrants,
    spendCeiling,
    turnMetrics,
    threadMentionService,
    threadOutsideContentMarks,
    workRequestRuntime,
    personMemoryAccess,
    octantInstructions,
    reviewFlows,
  } = deps;
  // What a thread's review flows block is built from, each read as a turn
  // launches. The model roles are read only for the roles' names.
  const reviewFlowsSources: ReviewFlowsBlockSources = {
    document: () => reviewFlows.document(),
    modelRoles: () => deps.nativeHarnessRoutingStore.host().configuration,
    helperAgents: () => deps.agentRunAdmission.settings.current().creationPosture !== "off",
    byProject: () => persistence.readCheckoutSettings()?.settings.reviewFlowsByProject,
    helperModels: () => deps.nativeHarnessRoutingStore.host(),
  };
  /**
   * A thread's pull-request repository with its host, from one source; undefined
   * when that host does not resolve, so nothing reaches github.com for a
   * repository that lives elsewhere.
   */
  const pullRequestTargetOnHost = async (
    thread: Parameters<typeof serverPullRequestTarget>[1],
  ): Promise<{ readonly repository: string; readonly host: string } | undefined> => {
    // After a restart gh's Enterprise hosts are not read yet; a server
    // thread's remote on one not recognised by its name would otherwise
    // answer unavailable until the first profile read.
    await githubAdmittedHosts.firstRead();
    const target = await serverPullRequestTarget(
      { store: serverProjectStore, connection: serverConnection },
      thread,
      githubAdmittedHosts.current(),
    );
    // A proposed repository was saved when the thread was made and its host
    // is the Project's now. They can only disagree when the Project's remote
    // moved to another host since; the thread delivers through that remote,
    // so its branch and pull request are on the new host under the
    // repository's name there, read with the person's own sign-in on it. A
    // name that does not exist there is refused by the forge, and nothing
    // reaches github.com for a repository that left it.
    const host =
      target.source === "remote"
        ? target.host
        : await projectPullRequestService.resolveRepositoryHost(thread.projectId);
    return host === undefined ? undefined : { repository: target.repository, host };
  };
  return Effect.gen(function* () {
    const readCheckoutTranscript = (
      targetThreadId: ThreadId,
      view: "messages" | "activity",
      newestTurns?: number,
    ) => {
      const turns = checkoutThreadTurns(
        (page) => codeBoardEventStore.conversation(page),
        targetThreadId,
      );
      return turns === undefined
        ? undefined
        : checkoutTranscriptEntries(turns, view, (part) => codeEvidence.read(part), newestTurns);
    };
    // The stored choices that let a thread's agent merge without asking. Both
    // the thread's own merge operation and the extended octant_pull_request
    // merge read them again here at the moment of the merge.
    const standingMergeAllowance = (thread: ThreadWithCheckout) => {
      const run = persistence.automationProjection.runForThread(String(thread.id));
      return standingMergeAllowanceFor({
        thread,
        project: persistence.readProject(thread.projectId),
        run,
        routine:
          run === undefined
            ? undefined
            : persistence.automationProjection.getDefinition(run.automationId),
      });
    };
    // A folder turn pages the checkout threads it may read whole through this.
    const checkoutThreadReads = createCheckoutThreadReadPort({
      readThread: (threadId) => persistence.readThreadWithCheckout(threadId),
      listThreads: () => persistence.readThreadsWithCheckout(),
      readTranscript: readCheckoutTranscript,
    });
    // The coordinator service is wired after the Code runtime that reports
    // stopped turns to it; a stop before then has no worker to move.
    // The linked-issue write-back is built after the turn runtime it listens
    // to; a turn requested before then has nothing to move.
    const linkedIssueTurnStarts: { current?: (threadId: string) => void } = {};
    const linkedIssuePullRequestsCreated: { current?: (threadId: string) => void } = {};
    const pullRequestsOpened: { current?: CodeOperationRuntimeOptions["onPullRequestOpened"] } = {};
    // What a turn's Linear and GitHub tools need to write issues; the
    // Project's choice and the links are read again at each write. Offered to
    // every turn, since an agent may create an issue and change one that is
    // not linked to its thread.
    const agentIssueUpdates = (
      input: CodeTrackerToolInput,
    ): { readonly issueUpdates?: LinkedIssueUpdatePort } => {
      const threadId = String(input.thread.id);
      const linked = () => linkedIssues.store.list(threadId).map((entry) => entry.issue);
      return {
        issueUpdates: linkedIssueUpdatePort({
          linked,
          repositoryHost: () => projectPullRequestService.forgeHost(input.thread.projectId),
          projectAllowsUpdates: () => {
            const project = persistence.readProject(input.thread.projectId);
            return codeProjectAgentsMayUpdateIssues(project);
          },
          readOutsideContent: input.readOutsideContent,
          readStrict: () => resolveThreadStrict(threadId),
          ask: input.ask,
          writes: linkedIssues.writes,
          allowUnlinked: true,
          links: {
            link: (issue) => linkedIssues.store.link(threadId, issue, "agent"),
            unlink: (issue) => linkedIssues.store.unlink(threadId, issue),
          },
        }),
      };
    };
    const continueWorkerOnFallback: {
      current?: (
        threadId: ThreadId,
        availability: "usage-limit" | "down" | undefined,
        stopped: CodeStoppedTurn,
      ) => Promise<unknown>;
    } = {};
    // A host started with its own runtime uses it; otherwise it is built below.
    let codeOperationRuntime: CodeOperationRuntime | undefined = options.codeOperationRuntime;
    // Built after the operation runtime is: its checkout refresh callback
    // reads the service lazily, and a switch before it exists observes later.
    let builtCheckoutThreadService: CheckoutThreadService | undefined;
    /** Code's thread actions for a turn; set once the Code runtime is built. */
    let checkoutThreadActionsFor: ThreadActionsForCaller | undefined;
    // A Code session whose runtime keeps background work (a dev server, a
    // watch) outlives its turn; a turn the runtime starts by itself later is
    // opened through the thread's ordinary admission, below.
    let startCheckoutRuntimeTurn: RuntimeTurnStarter = () =>
      Promise.resolve({ status: "refused", message: "Turns are unavailable on this host." });
    const runtimeStartedCheckoutTurns = new Set<string>();
    const projectHookRounds = new Map<string, number>();
    // The live tasks each thread's kept session runs, kept by the host so the
    // thread's next turn after a restart hears which ones it cut off. Rows
    // the last run left are marked cut off before this run records any.
    const restartCutOffCodeTasks = createRestartCutOffTasks(
      persistence.connection,
      THREAD_ROUTE.checkout,
      () => new Date().toISOString(),
    );
    restartCutOffCodeTasks.markCutOffAtStart();
    const outlivingCheckoutSessions = new OutlivingSessions({
      idleLimitMs: () =>
        backgroundSessionIdleLimitMs(
          persistence.readShellSettings()?.settings ?? defaultShellSettings(),
        ),
      startRuntimeTurn: (key) => startCheckoutRuntimeTurn(key),
      currentTerms: async (key) => {
        if (!key.startsWith(THREAD_PROTOCOL.checkoutSessionPrefix)) return undefined;
        try {
          const thread = persistence.readThreadWithCheckout(
            decodeThreadId(key.slice(THREAD_PROTOCOL.checkoutSessionPrefix.length)),
          );
          if (thread === undefined) return undefined;
          const extraFolders = await deps.resolveThreadExtraFolders(thread);
          return checkoutSessionTerms(
            thread,
            persistence.readProject(thread.projectId),
            extraFolders,
          );
        } catch {
          return undefined;
        }
      },
      launchCredentials: (key, posture) => {
        let driverKind: string | undefined;
        try {
          const thread = persistence.readThreadWithCheckout(
            decodeThreadId(key.slice(THREAD_PROTOCOL.checkoutSessionPrefix.length)),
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
        if (key.startsWith(THREAD_PROTOCOL.checkoutSessionPrefix)) {
          try {
            restartCutOffCodeTasks.record(
              key.slice(THREAD_PROTOCOL.checkoutSessionPrefix.length),
              outlivingCheckoutSessions.liveTasks(key),
            );
          } catch (error) {
            // A lost row only loses the note a restart would leave.
            console.error("[live tasks] A thread's live tasks were not recorded.", error);
          }
        }
        machineChangeFeed.publish(["thread-follow-ups", THREAD_NAVIGATION_TOPIC.checkout]);
      },
      onError: (message, error) => console.error(`[live tasks] ${message}`, error),
    });
    // Every change to a checkout thread or its Project passes through the journal
    // (a level or model change, a checkout rebind, an archive, a move, a
    // deletion; the Project's relink, archive or extra folders), so a kept
    // session started on terms the thread no longer has is stopped here
    // rather than from each command's path. Both projections are applied
    // inside the append, so they already hold the change.
    const unsubscribeKeptSessionTerms = persistence.journal.subscribeCommitted((append) => {
      void stopKeptSessionsOfChangedCheckoutThreads(append, {
        keeper: outlivingCheckoutSessions,
        readThread: (threadId) => persistence.readThreadWithCheckout(threadId),
        readProject: (projectId) => persistence.readProject(projectId),
        resolveExtraFolders: deps.resolveThreadExtraFolders,
      }).catch((error: unknown) =>
        console.error("[live tasks] A changed thread's session did not stop.", error),
      );
      if (append.events.some((event) => event.eventName === "shell.settings-replaced")) {
        void outlivingCheckoutSessions
          .stopSessionsWithChangedCredentials()
          .catch((error: unknown) =>
            console.error("[live tasks] A session with changed credentials did not stop.", error),
          );
      }
    });
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        unsubscribeKeptSessionTerms();
        // A quit leaves the rows as a crash would; the next start marks them.
        restartCutOffCodeTasks.holdForShutdown();
        await outlivingCheckoutSessions.close();
      }),
    );
    let pullRequestWatchService: PullRequestWatchPort | undefined;
    let pullRequestCiService: PullRequestCiPort | undefined;
    let pullRequestGuideService: PullRequestGuideService | undefined;
    let pullRequestExtendedPort: CodePullRequestExtendedPort | undefined;
    // Areas built after this one add tools to a checkout turn here, as they do to
    // a text thread, so the runtime never holds the services behind them.
    const codeToolContributors: Array<
      NonNullable<CodeOperationRuntimeOptions["contributedTools"]>
    > = [];
    const contributeCodeTools = (
      contributor: NonNullable<CodeOperationRuntimeOptions["contributedTools"]>,
    ): void => {
      codeToolContributors.push(contributor);
    };
    let codeEditDiagnosticsFactory:
      | ((input: {
          readonly windowId: WindowId;
          readonly thread: ThreadWithCheckout;
          readonly harnessRoot: string;
          readonly mainCheckoutRoot: string;
        }) => NativeHarnessEditDiagnosticsPort | undefined)
      | undefined;
    const registerCodeEditDiagnostics = (
      factory: (input: {
        readonly windowId: WindowId;
        readonly thread: ThreadWithCheckout;
        readonly harnessRoot: string;
        readonly mainCheckoutRoot: string;
      }) => NativeHarnessEditDiagnosticsPort | undefined,
    ): void => {
      codeEditDiagnosticsFactory = factory;
    };
    // The few sets a server Project's turn is offered beside its server
    // tools: each acts only on this host's records, never on a folder here.
    const serverCodeToolContributors: Array<
      NonNullable<CodeOperationRuntimeOptions["serverTurnTools"]>
    > = [];
    const contributeServerCodeTools = (
      contributor: NonNullable<CodeOperationRuntimeOptions["serverTurnTools"]>,
    ): void => {
      serverCodeToolContributors.push(contributor);
    };
    contributeServerCodeTools(({ thread }) => nativeHarnessComposition.forPlacedCode(thread));
    if (deps.storage) {
      contributeCodeTools(
        ({
          windowId,
          thread,
          operationId,
          readThread,
          routineRun,
          coordinatorHostTurn,
          folders,
        }) => {
          const root = folders[0];
          if (
            !root ||
            !operationId ||
            routineRun ||
            coordinatorHostTurn ||
            isRoutineHostScope(windowId)
          )
            return;
          const pinned = threadWorkingDirectoryCurrent(root, root);
          return storageToolsForTurn(deps, {
            windowId,
            thread,
            turnId: operationId,
            running: () => {
              const active = codeActiveTurns.get(thread.id);
              const connection = liveTurns.connection(thread.id);
              if (
                active?.operationId !== operationId ||
                active.windowId !== windowId ||
                active.closed ||
                active.runtimeTurn ||
                active.routineRun ||
                active.coordinatorHostTurn ||
                active.serverTools ||
                active.serverPlacement ||
                active.folderCurrent?.() === false ||
                active.providerRoot !== root ||
                !pinned() ||
                (active.state !== "running" && active.state !== "waiting") ||
                connection?.providerInstanceId !== thread.providerInstanceId ||
                connection.sessionId !== active.sessionId ||
                codeOperationRuntime?.operationLive?.(operationId) !== true ||
                deps.isRestrictedDeviceScope(windowId) ||
                !canAccessCheckoutProject(windowId, thread.projectId) ||
                threadMoveHeld(persistence.journal, thread.id)
              )
                return;
              const [started] = persistence.journal.latestThreadEvents({
                aggregateType: THREAD_PROTOCOL.checkoutOperation,
                threadId: thread.id,
                kind: "conversation-turn-started",
                limit: 1,
              });
              if (
                started?.eventName !== CODE_OPERATION_EVENT_RECORDED ||
                started.eventVersion !== 1
              )
                return;
              const frame = decodeCodeOperationEventFrame(started.payload);
              const { event } = frame;
              if (
                frame.threadId !== thread.id ||
                frame.operationId !== operationId ||
                event.kind !== "conversation-turn-started" ||
                event.sender ||
                event.delivery ||
                event.moveContinuation ||
                event.sessionId !== active.requestedSessionId ||
                event.checkoutId !== thread.checkoutId ||
                event.providerInstanceId !== thread.providerInstanceId ||
                event.modelId !== thread.modelId
              )
                return;
              const effective = readThread();
              if (
                effective?.id !== thread.id ||
                effective.checkoutId !== thread.checkoutId ||
                effective.providerInstanceId !== thread.providerInstanceId ||
                effective.modelId !== thread.modelId
              )
                return;
              return effective.executionPolicy;
            },
          });
        },
      );
    }
    if (deps.resolveDocumentAgentBinding) {
      contributeCodeTools(
        ({
          windowId,
          thread,
          operationId,
          readThread,
          askPerson,
          routineRun,
          coordinatorHostTurn,
        }) => {
          if (!operationId || routineRun || coordinatorHostTurn || isRoutineHostScope(windowId))
            return;
          const owner = deps.windowAuthorityStore.currentAuthority(windowId);
          if (!owner) return;
          return documentToolsForTurn(deps.resolveDocumentAgentBinding, {
            windowId,
            context: {
              mode: THREAD_ROUTE.checkout,
              threadId: thread.id,
              projectId: thread.projectId,
              checkoutId: thread.checkoutId,
            },
            turnId: operationId,
            providerInstanceId: thread.providerInstanceId,
            providerRevision: () => {
              const provider = persistence.readProviderInstance(thread.providerInstanceId);
              return provider?.enabled ? String(provider.version) : undefined;
            },
            ...(thread.toolConstraints && { toolConstraints: thread.toolConstraints }),
            turn: {
              mode: THREAD_ROUTE.checkout,
              inPlan: () =>
                thread.executionPolicy === "plan" ||
                readThread()?.executionPolicy === "plan" ||
                persistence.readThreadWithCheckout(thread.id)?.executionPolicy === "plan",
              fullAccess: () =>
                thread.executionPolicy === "full-access" &&
                readThread()?.executionPolicy === "full-access",
              strict: () => resolveThreadStrict(String(thread.id)),
              allowed: () => {
                const current = readThread();
                const authority = deps.windowAuthorityStore.currentAuthority(windowId);
                return (
                  authority !== undefined &&
                  authority.generation === owner.generation &&
                  !deps.isPairedDeviceScope(windowId) &&
                  !deps.isRestrictedDeviceScope(windowId) &&
                  // Only a window's turn has this tool, so a turn that took
                  // a paired device's message no longer does.
                  !liveTurns.heldToDevice(String(thread.id)) &&
                  canAccessCheckoutProject(windowId, thread.projectId) &&
                  !threadMoveHeld(persistence.journal, String(thread.id)) &&
                  current?.lifecycle === "active" &&
                  current.id === thread.id &&
                  current.markedDoneAt === undefined &&
                  current.completedAt === undefined &&
                  current.projectId === thread.projectId &&
                  current.bindingRevisionId === thread.bindingRevisionId &&
                  current.checkoutId === thread.checkoutId &&
                  current.providerInstanceId === thread.providerInstanceId &&
                  current.modelId === thread.modelId &&
                  JSON.stringify(current.toolConstraints) === JSON.stringify(thread.toolConstraints)
                );
              },
            },
            running: () => codeOperationRuntime?.operationLive?.(operationId) === true,
            journal: createCloudDocumentJournal(persistence.journal),
            record: (mark) => externalContentIngestionStore.record(mark),
            confirm: async (summary, signal) =>
              (await askPerson(summary, signal, { personOnly: true })) === "approved",
          });
        },
      );
    }
    contributeCodeTools(({ windowId, thread, readThread, agentRepositoryRevision, askPerson }) => {
      const attended = () =>
        !isRoutineHostScope(windowId) &&
        !deps.isPairedDeviceScope(windowId) &&
        !deps.isRestrictedDeviceScope(windowId) &&
        // As for documents: a window's turn that took a paired device's
        // message keeps no folder granted to that window's turns alone.
        !liveTurns.heldToDevice(String(thread.id)) &&
        deps.windowAuthorityStore.listWindowIds().includes(windowId) &&
        canAccessCheckoutProject(windowId, thread.projectId) &&
        readThread()?.lifecycle === "active";
      if (agentRepositoryRevision === undefined || !builtCheckoutThreadService || !attended())
        return undefined;
      const scope = builtCheckoutThreadService.repositoryAgentScope(
        windowId,
        thread,
        agentRepositoryRevision,
        attended,
      );
      return createThreadRepositoryTools({
        ...scope,
        thread,
        readThread,
        askPerson,
        uuid: randomUUID,
        authority: () =>
          browserAuthority.resolve(decodeBrowserThreadId(String(thread.id)), THREAD_ROUTE.checkout),
        externalContentIngested: () =>
          readThreadExternalContentTaint(persistence.connection, String(thread.id))
            .externalContentIngested,
        recordExternalContentIngestion: (mark) => externalContentIngestionStore.record(mark),
      });
    });
    // A routine's turn has nobody at a window to answer the image card, so it
    // is offered the tool only where its Project keeps a choice.
    contributeCodeTools(({ windowId, thread, readThread, folders, routineRun }) => {
      const checkoutRoot = folders[0];
      // The journaled level and the running one are both read and the
      // stricter wins, as for the save below.
      const level = () =>
        clampTurnAccessPosture({
          requested: readThread()?.executionPolicy ?? thread.executionPolicy,
          thread:
            persistence.readThreadWithCheckout(thread.id)?.executionPolicy ??
            thread.executionPolicy,
        });
      const pinnedCheckout =
        checkoutRoot === undefined
          ? undefined
          : threadWorkingDirectoryCurrent(checkoutRoot, checkoutRoot);
      const currentRoot = () =>
        resolveCurrentCheckoutTurnRoot({
          thread,
          checkoutRoot,
          pinnedCheckout,
          readThreadWithCheckout: (id) => persistence.readThreadWithCheckout(id),
          readProject: (id) => persistence.readProject(id),
          threadProjectAssetRoot,
        });
      const speechTurnAllowed = () =>
        readThread()?.lifecycle === "active" &&
        (deps.isPairedDeviceScope(windowId)
          ? !deps.isRestrictedDeviceScope(windowId) &&
            codeProjectAccess.hasActiveCheckoutProject(thread.projectId)
          : deps.windowAuthorityStore.listWindowIds().includes(windowId) &&
            canAccessCheckoutProject(windowId, thread.projectId));
      const speechAttended =
        routineRun === undefined &&
        !isRoutineHostScope(windowId) &&
        !deps.isRestrictedDeviceScope(windowId) &&
        checkoutRoot !== undefined;
      const savePosture = () => {
        if (thread.executionPolicy === "plan") return "refuse" as const;
        const current = level();
        return current === "plan"
          ? ("refuse" as const)
          : current === "approval-gated"
            ? ("ask" as const)
            : ("allow" as const);
      };
      const codeToolConstraints = () =>
        readThread()?.toolConstraints ?? thread.toolConstraints ?? [];
      const transcriptionInput = {
        windowId,
        threadKind: "thread.checkout" as const,
        scopeId: decodeImageGenerationScopeId(String(thread.id)),
        inPlan: () => thread.executionPolicy === "plan" || level() === "plan",
        root: currentRoot,
        allowed: speechTurnAllowed,
      };
      const narrationInput = {
        windowId,
        threadKind: "thread.checkout" as const,
        scopeId: decodeImageGenerationScopeId(String(thread.id)),
        posture: savePosture,
        root: currentRoot,
        allowed: speechTurnAllowed,
      };
      const transcription = !speechAttended
        ? undefined
        : deps.transcriptionForTurn({
            ...transcriptionInput,
            toolConstraints: codeToolConstraints,
          });
      const narration = !speechAttended
        ? undefined
        : deps.narrationForTurn({
            ...narrationInput,
            toolConstraints: codeToolConstraints,
          });
      const codeImageSources = {
        latestAttachments: () =>
          checkoutAttachments === undefined
            ? []
            : attachedImageSources(
                codeBoardEventStore.latestPersonTurnAttachments(thread.id),
                (attachment) => checkoutAttachments.read(thread.id, attachment),
              ),
        ...workspaceImageSources({
          threadId: decodeBrowserThreadId(String(thread.id)),
          browserCaptures,
          root: currentRoot,
        }),
      };
      const savePostureForMedia = (): "refuse" | "ask" | "allow" => {
        const current = level();
        return current === "plan" ? "refuse" : current === "approval-gated" ? "ask" : "allow";
      };
      const codeImagePortInput = {
        windowId,
        unattended: isRoutineHostScope(windowId),
        threadKind: "thread.checkout" as const,
        scopeId: decodeImageGenerationScopeId(String(thread.id)),
        offers: imageGenerationOffers,
        kept: keptImageChoices,
        fullAccess: () => level() === "full-access",
        strict: () => resolveThreadStrict(String(thread.id)),
        jobs: imageJobService,
        imageSources: codeImageSources,
        listInstances: () => persistence.readProviderInstances(),
        readImageGenerationCustomSources: () =>
          (persistence.readShellSettings()?.settings ?? defaultShellSettings()).imageGeneration
            .customSources,
        defaultProfileInstanceId: () =>
          (persistence.readShellSettings()?.settings ?? defaultShellSettings()).imageGeneration
            .defaultProfileInstanceId,
        readsImages: () =>
          providerRuntimeRegistry
            .observedState(thread.providerInstanceId)
            ?.models.find((candidate) => String(candidate.id) === String(thread.modelId))
            ?.inputModalities.includes("image") === true,
        // A file edit at the turn's level, under the checkout the turn
        // works in. The stricter of the journaled and running postures
        // decides, so a session-only grant never lets this write through
        // without asking.
        ...(checkoutRoot === undefined
          ? {}
          : {
              save: {
                posture: savePostureForMedia,
                write: (relativePath: string, bytes: Uint8Array) =>
                  saveGeneratedImageUnder({ root: checkoutRoot, relativePath, bytes }),
              },
              ...hostIconSetsUnder(checkoutRoot, persistence.dataDirectory),
            }),
        // Plan changes nothing on the host or outside it, and a generation
        // calls a paid provider and stores the image.
        refusal: () =>
          (readThread()?.executionPolicy ?? thread.executionPolicy) === "plan"
            ? "Plan access cannot generate images. Change the access level to generate one."
            : undefined,
      };
      const images = createThreadImageAgentTools(codeImagePortInput);
      const codeVideoPortInput = {
        windowId,
        unattended: isRoutineHostScope(windowId),
        threadKind: "thread.checkout" as const,
        scopeId: decodeImageGenerationScopeId(String(thread.id)),
        offers: videoOffers,
        kept: keptVideoChoices,
        fullAccess: () => level() === "full-access",
        strict: () => resolveThreadStrict(String(thread.id)),
        jobs: videoJobService,
        defaultProfileInstanceId: () =>
          (persistence.readShellSettings()?.settings ?? defaultShellSettings()).videoGeneration
            .defaultProfileInstanceId,
        imageSources: codeImageSources,
        imageJobs: imageJobService,
        ...(checkoutRoot === undefined
          ? {}
          : {
              save: {
                posture: savePostureForMedia,
                write: (relativePath: string, bytes: Uint8Array) =>
                  writeConfinedNewFileUnder({ root: checkoutRoot, relativePath, bytes }),
              },
            }),
        refusal: () =>
          (readThread()?.executionPolicy ?? thread.executionPolicy) === "plan"
            ? "Plan access cannot make video clips. Change the access level to make one."
            : undefined,
      };
      // Video follows the image rules: the same kept choice per Project, the
      // same Full access rule and the same save at the turn's level.
      const videos = createThreadVideoAgentTools({
        ...codeVideoPortInput,
        recordExternalContentIngestion: (input) => externalContentIngestionStore.record(input),
      });
      return combineAppManagedToolSets(images, videos, narration, transcription);
    });
    // Sees images: a thread whose model cannot read images may ask for one
    // to be described, from its own attachments or its own folder.
    contributeCodeTools(({ thread, readThread, folders }) => {
      const describer = imageDescriber;
      if (describer === undefined) return undefined;
      return lookToolForThread({
        describer,
        threadId: String(thread.id),
        threadType: "thread.checkout",
        projectId: thread.projectId,
        threadModel: modelLabelOf(
          { persistence, providerRuntimeRegistry },
          thread.providerInstanceId,
          thread.modelId,
        ),
        // The same test an attached image meets, so a thread that cannot
        // take an image from Octant can always ask for one to be described.
        readsImages: supportsConversationInput(
          providerRuntimeRegistry.observedState(thread.providerInstanceId),
          String(thread.modelId),
          "image/png",
        ),
        attachment: async (attachmentId) => {
          const reference = codeBoardEventStore.turnAttachmentOfThread(thread.id, attachmentId);
          if (reference === undefined || checkoutAttachments === undefined) return undefined;
          const bytes = await checkoutAttachments.read(thread.id, reference);
          return { name: reference.displayName, mediaType: reference.mediaType, bytes };
        },
        folder: folders[0],
        fullAccess: () => readThread()?.executionPolicy === "full-access",
        recordExternalContentIngestion: (input) => externalContentIngestionStore.record(input),
        uuid: randomUUID,
      });
    });
    contributeCodeTools(({ windowId, thread, operationId }) =>
      personMemoryAccess.toolsFor({
        mode: THREAD_ROUTE.checkout,
        threadId: String(thread.id),
        projectId: String(thread.projectId),
        createdAt: thread.createdAt,
        windowId,
        title: thread.title,
        providerInstanceId: thread.providerInstanceId,
        // This turn's own prompt and the messages the person steered into it,
        // pinned by the operation now, so a later message is never read. A tool
        // built with no operation reads nothing.
        turnMessages: () =>
          operationId === undefined
            ? []
            : codeBoardEventStore
                .turnPersonMessages(thread.id, operationId)
                .flatMap(({ markId, prompt, body }) => {
                  const text =
                    body ?? (prompt === undefined ? undefined : codeEvidence.read(prompt));
                  return text === undefined ? [] : [{ markId, text }];
                }),
      }),
    );
    contributeCodeTools(
      ({ windowId, thread, readThread, folders, operationId, askPerson, verificationScope }) => {
        const readPosture = () =>
          clampTurnAccessPosture({
            requested: readThread()?.executionPolicy ?? thread.executionPolicy,
            thread:
              persistence.readThreadWithCheckout(thread.id)?.executionPolicy ??
              thread.executionPolicy,
          });
        const folder = folders[0];
        const shell = nativeHarnessComposition.shellForCode({
          windowId: String(windowId),
          threadId: String(thread.id),
          projectId: String(thread.projectId),
        });
        return createReportFinishedTool({
          verificationScope,
          mode: THREAD_ROUTE.checkout,
          threadId: String(thread.id),
          projectId: String(thread.projectId),
          ...(operationId === undefined ? {} : { turnId: operationId }),
          readPosture,
          toolConstraints: thread.toolConstraints,
          profileDisplayName: thread.profileDisplayName,
          ...(folder === undefined ? {} : { folder }),
          ...(folders.length > 1 ? { extraFolders: folders.slice(1) } : {}),
          ...(shell === undefined ? {} : { shell }),
          askPerson,
          readGoal: () => goalService.read(String(thread.id)).goal ?? undefined,
          observeDiff: (signal) =>
            observeFolderFinishedDiff({ folder, git: gitObservationPort, signal }),
          store: finishedReceipts,
          uuid: randomUUID,
          clock: () => new Date().toISOString(),
        });
      },
    );
    const {
      androidToolchainRoutes,
      appleToolchainRoutes,
      resolveAndroidContext,
      resolveAppleContext,
    } = bindDeviceApprovals({
      validateAppleApproval: (windowId, request) =>
        codeOperationRuntime?.validateAppleApproval(windowId, request),
      validateAndroidApproval: (windowId, request) =>
        codeOperationRuntime?.validateAndroidApproval(windowId, request),
      settledForAgent: (windowId, threadId, kind) =>
        codeOperationRuntime?.deviceEffectSettled?.(windowId, threadId, kind) === true,
    });
    let terminalProcessPort: TerminalProcessPort | undefined;
    let repositoryTestProcessPort: RepositoryTestProcessPort | undefined;
    if (codeOperationRuntime === undefined && options.checkoutThreadService === undefined) {
      terminalProcessPort = new TerminalProcessPort({
        receiptDirectory: join(providerDataDirectory, "code", "terminal-receipts"),
        shellStateDirectory: join(providerDataDirectory, "code", "terminal-shell"),
      });
      repositoryTestProcessPort = new RepositoryTestProcessPort({
        resourceBudget: deps.hostResourceBudget,
        receiptDirectory: join(providerDataDirectory, "code", "test-receipts"),
      });
      // A scaffold generator downloads what it writes, so it gets its own
      // private work directory and is pointed at it for every package cache.
      // Nothing it fetches lands in the user's own caches, and the confinement
      // still writes only the checkout and this directory.
      const scaffoldWorkDirectory = join(providerDataDirectory, "code", "scaffold-work");
      const scaffoldProcessPort = new RepositoryTestProcessPort({
        resourceBudget: deps.hostResourceBudget,
        receiptDirectory: join(providerDataDirectory, "code", "scaffold-receipts"),
        temporaryDirectory: scaffoldWorkDirectory,
      });
      const rootProbePath = decodeCodeRelativePath("package.json");
      // A confined commit cannot read the user's global gitconfig, so the
      // host's own profile is the identity a checkout without local config
      // falls back to. Read it per call: the profile is editable while the
      // server runs, and a restart is too high a price for a name.
      const serverGitServices = new Map<string, GitService>();

      // A run whose host id cannot be read still records its programs, under
      // a tag of its own: its sweeps then reach only what this run started.
      const unnamedRunHostId = randomUUID();
      const serverRuntimeRecords = new ServerRuntimeRecords({
        connection: serverConnection,
        hostId: () => {
          try {
            return String(
              privateListenerHostId({
                connection: persistence.connection,
                dataDirectory: persistence.dataDirectory,
                identityFiles: options.serverIdentityFiles,
              }),
            );
          } catch {
            return unnamedRunHostId;
          }
        },
      });
      const gitMutationPort = new GitMutationPort(undefined, {
        commitIdentity: () => {
          const profile = persistence.readShellSettings()?.settings.userProfile;
          // The profile's fields are independent: a name without an address
          // still completes a checkout that has an address but no name. The
          // port merges per field and refuses only when the combination
          // cannot name an author at all.
          return {
            ...(profile?.displayName === undefined ? {} : { name: profile.displayName }),
            ...(profile?.email === undefined ? {} : { email: profile.email }),
          };
        },
      });
      // A grant lets a provider CLI the person types into one thread terminal
      // drive that thread's Browser. It is served from this host's memory only,
      // through the same Browser, approval, and authority services a managed
      // turn uses, and the terminal's own running state is read live.
      const grants = new TerminalBrowserGrantService({
        readThread: persistence.readThreadWithCheckout,
        canAccessProject: canAccessCheckoutProject,
        delegatedBrowserTools: terminalBrowserTools,
        terminalIsRunning: (terminalId) => {
          try {
            return codeOperationRuntime?.terminals?.attach(String(terminalId)).status === "running";
          } catch {
            return false;
          }
        },
        browser: {
          resolveAuthority: (threadId, mode) => browserAuthority.resolve(threadId, mode),
          automation: {
            pageToolsEnabled: browserAutomationService.pageToolsEnabled,
            inspectThread: (windowId, threadId) =>
              browserAutomationService.inspectThread(windowId, threadId),
            create: (input) => browserAutomationService.create(input),
            act: (input) => browserAutomationService.act(input),
            releaseThread: (windowId, threadId, endedBy, actor) =>
              browserAutomationService.releaseThread(windowId, threadId, endedBy, actor),
            holdForAsk: (windowId, threadId) =>
              browserAutomationService.holdForAsk(windowId, threadId),
          },
          approvals: browserToolApprovalService,
        },
        ...(options.terminalLauncher === undefined ? {} : { launcher: options.terminalLauncher }),
        journal: persistence.journal,
        personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
        uuid: randomUUID,
        clock: () => new Date().toISOString(),
      });
      const unbindTerminalSessions = bindTerminalBrowserSessions({
        current: (grantId) => grants.currentSessionTarget(grantId),
        targets: () => grants.sessionTargets(),
      });
      yield* Effect.addFinalizer(() => Effect.sync(unbindTerminalSessions));
      onWindowRevoked((windowId) => grants.revokeWindow(windowId));
      onWindowRevoked((windowId) => codeOperationRuntime?.revokeTerminalStreams(windowId));
      onThreadArchived((threadId) => codeOperationRuntime?.withdrawThreadAsks?.(threadId));
      const unsubscribeTerminalBrowserGrants = persistence.journal.subscribeCommitted((append) => {
        for (const event of append.events) {
          if (event.eventName === "thread.updated@1" && event.aggregateType === "thread.checkout") {
            // An archive or completion ends the grants a thread holds at once;
            // the next call would find it too, but the record should not wait.
            const thread = persistence.readThreadWithCheckout(decodeThreadId(event.aggregateId));
            if (thread?.lifecycle !== "active") {
              grants.threadSettled(event.aggregateId, "thread-archived");
            } else if (thread.completedAt !== undefined) {
              grants.threadSettled(event.aggregateId, "thread-completed");
            }
          } else if (event.eventName === THREAD_RETENTION_EVENT_NAMES.threadPurged) {
            const purged = event.payload as {
              readonly mode?: unknown;
              readonly threadId?: unknown;
            };
            if (purged.mode === THREAD_ROUTE.checkout && typeof purged.threadId === "string") {
              grants.threadSettled(purged.threadId, "thread-deleted");
            }
          }
        }
      });
      yield* Effect.addFinalizer(() =>
        Effect.promise(async () => {
          unsubscribeTerminalBrowserGrants();
          await grants.close();
        }),
      );
      /**
       * Code's thread actions for one turn: a checkout turn's own, or a Work
       * turn's acting on a checkout thread in another Project (`outsideCaller`),
       * whose cards show on the caller's own thread.
       */
      checkoutThreadActionsFor = ({
        windowId,
        askApproval,
        outsideCaller,
        coordinatorScopeOriginOn,
      }) =>
        builtCheckoutThreadService !== undefined &&
        boardRouteCheckoutThreadService.executeOperation !== undefined &&
        boardRouteCheckoutThreadService.stageEvidence !== undefined
          ? createCheckoutThreadLifecyclePort({
              uuid: randomUUID,
              clock: () => new Date().toISOString(),
              readThread: (threadId) => persistence.readThreadWithCheckout(threadId),
              listThreads: () => persistence.readThreadsWithCheckout(),
              readProjectRoot: (projectId) => {
                const project = persistence.readProject(projectId);
                return project !== undefined && project.type !== THREAD_ROUTE.text
                  ? project.binding.canonicalRoot
                  : undefined;
              },
              readCheckoutPath: async (checkoutId, context) => {
                const checkout = persistence.readCodeCheckout(checkoutId);
                if (checkout === undefined) return undefined;
                const ownerThread =
                  context?.thread ??
                  persistence
                    .readThreadsWithCheckout()
                    .find((candidate) => String(candidate.checkoutId) === String(checkoutId));
                if (ownerThread === undefined) return undefined;
                const resolved = await roots.resolve(
                  context?.windowId ?? windowId,
                  ownerThread,
                  checkout,
                  rootProbePath,
                  context?.signal ?? new AbortController().signal,
                );
                if (resolved === undefined) return undefined;
                const branch = checkout.head.kind === "branch" ? checkout.head.name : undefined;
                return {
                  path: resolved.rootPath,
                  ...(branch === undefined ? {} : { branch }),
                  kind: checkout.kind,
                };
              },
              readCompletedOperations: (targetThreadId) =>
                (
                  checkoutThreadTurns(
                    (page) => codeBoardEventStore.conversation(page),
                    targetThreadId,
                  ) ?? []
                ).map((turn) => ({
                  operationId: String(turn.operationId),
                  status: turn.status,
                })),
              ...(deps.readStartFromOriginDefault === undefined
                ? {}
                : { readStartFromOriginDefault: deps.readStartFromOriginDefault }),
              readWorktreeBranchPrefix: (projectId) =>
                resolveWorktreeSettingsForProject(
                  persistence.readCheckoutSettings()?.settings.worktrees,
                  projectId,
                ).branchPrefix,
              readModelOptions: (providerInstanceId, modelId) =>
                providerRuntimeRegistry
                  .observedState(providerInstanceId)
                  ?.models.find((model) => String(model.id) === String(modelId))?.options,
              providerModels: () =>
                offeredProviderModels(
                  persistence.readProviderInstances(),
                  (instanceId) => providerRuntimeRegistry.observedState(instanceId),
                  (instance) => harnessOffRefusal(persistence, instance),
                ),
              agentEndingRefusal: (threadId) =>
                checkoutThreadService instanceof CheckoutThreadService
                  ? checkoutThreadService.agentEndingRefusal(threadId)
                  : undefined,
              executeCheckoutThreadCommand: async (targetWindowId, command, _signal, context) =>
                // The context holds host-only facts about an agent's settle
                // or archive, and goes through whole.
                await checkoutThreadService.execute(targetWindowId, command, undefined, {
                  ...context,
                  coordinatorScopeOrigin:
                    "threadId" in command
                      ? coordinatorScopeOriginOn?.(String(command.threadId))
                      : undefined,
                }),
              executeCodeOperation: async (targetWindowId, command, context) => {
                const execute = boardRouteCheckoutThreadService.executeOperation;
                if (execute === undefined) {
                  throw new Error("Operation execution is unavailable.");
                }
                // Named also when the calling turn holds nothing, so the
                // window it runs under lends this one no more.
                return await execute(targetWindowId, command, {
                  ...context,
                  coordinatorScopeOrigin: coordinatorScopeOriginOn?.(String(command.threadId)),
                });
              },
              stagePrompt: async (targetWindowId, targetThreadId, text) => {
                const stage = boardRouteCheckoutThreadService.stageEvidence;
                if (stage === undefined) {
                  throw new Error("Thread prompt staging is unavailable.");
                }
                return await stage(targetWindowId, targetThreadId, text);
              },
              readTranscript: readCheckoutTranscript,
              coordinatorReach: (callerId, targetId) =>
                coordinatorWorkersHolder.reach?.(callerId, targetId),
              modelRule: deps.threadModelRule,
              ...(deps.threadQueueSlot === undefined
                ? {}
                : {
                    queue: {
                      read: async (scope) => {
                        const queue = deps.threadQueueSlot?.current;
                        if (queue === undefined) {
                          throw new Error("Thread message queue is unavailable.");
                        }
                        const res = await queue.read(windowId, scope);
                        if (res.status !== "ready") {
                          throw new Error(`Queue read refused: ${res.reason}`);
                        }
                        return res.snapshot;
                      },
                      execute: async (command, sender) => {
                        const queue = deps.threadQueueSlot?.current;
                        if (queue === undefined) {
                          return {
                            status: "refused",
                            requestId: command.requestId,
                            reason: "storage-unavailable",
                            message: "Thread message queue is unavailable.",
                          };
                        }
                        return await queue.execute(windowId, command, sender, {
                          origin: coordinatorScopeOriginOn?.(String(command.scope.threadId)),
                        });
                      },
                    },
                  }),
              ...(codeOperationRuntime?.pendingRequests === undefined
                ? {}
                : {
                    pendingRequests: {
                      listForWindow: async (targetWindowId) =>
                        (await codeOperationRuntime?.pendingRequests?.(targetWindowId)) ?? [],
                      answerQuestion: async (
                        targetWindowId,
                        targetThreadId,
                        requestId,
                        answers,
                      ) => {
                        const stage = boardRouteCheckoutThreadService.stageEvidence;
                        const execute = boardRouteCheckoutThreadService.executeOperation;
                        if (stage === undefined || execute === undefined) {
                          return {
                            status: "refused",
                            message: "Operation execution is unavailable.",
                          };
                        }
                        const pending =
                          (await codeOperationRuntime?.pendingRequests?.(targetWindowId)) ?? [];
                        const match = pending.find(
                          (req) =>
                            req.mode === THREAD_ROUTE.checkout &&
                            req.kind === "question" &&
                            String(req.threadId) === String(targetThreadId) &&
                            String(req.answer.requestId) === requestId,
                        );
                        if (
                          match === undefined ||
                          match.mode !== THREAD_ROUTE.checkout ||
                          match.kind !== "question"
                        ) {
                          return {
                            status: "refused",
                            message: "That pending question is no longer available on this thread.",
                          };
                        }
                        if (match.secret === true) {
                          return {
                            status: "refused",
                            message:
                              "Secret questions can only be answered by the person directly in the thread.",
                          };
                        }
                        const responseText = formatPendingQuestionResponse(match, answers);
                        if (responseText.trim().length === 0) {
                          return {
                            status: "refused",
                            message: "Answer text must be non-empty.",
                          };
                        }
                        const response = await stage(targetWindowId, targetThreadId, responseText);
                        const result = await execute(targetWindowId, {
                          kind: "answer-provider-input",
                          operationId: decodeCodeOperationId(randomUUID()),
                          threadId: match.answer.threadId,
                          checkoutId: match.answer.checkoutId,
                          requestId: match.answer.requestId,
                          response,
                        });
                        if (result.kind === "operation-failed") {
                          return { status: "refused", message: result.failure.message };
                        }
                        if (result.kind === "provider-turn-state" && result.failure !== undefined) {
                          return { status: "refused", message: result.failure.message };
                        }
                        return { status: "answered" };
                      },
                    },
                  }),
              structuredOutputs: deps.structuredOutputs,
              recordExternalContentIngestion: (mark) => externalContentIngestionStore.record(mark),
              ...(askApproval === undefined
                ? {}
                : {
                    askApproval: async (_callerId, summary, signal) =>
                      await askApproval(summary, signal),
                  }),
              ...(outsideCaller === undefined ? {} : { outsideCaller }),
              // A regenerated title is one automatic-model call on the
              // thread's first message, billed as its first title is.
              regenerateTitle: async (_targetWindowId, targetThreadId) => {
                const first = checkoutThreadTurns(
                  (page) => codeBoardEventStore.conversation(page),
                  targetThreadId,
                )?.[0];
                const prompt = first === undefined ? undefined : codeEvidence.read(first.prompt);
                return prompt === undefined
                  ? undefined
                  : await nativeHarnessHooks.titleFirstTurn.regenerate(
                      THREAD_ROUTE.checkout,
                      String(targetThreadId),
                      prompt,
                    );
              },
              onUnreadMarked: async (targetThreadId) => {
                const view = codeFollowUpService.read(targetThreadId);
                await codeFollowUpService.observeTrigger({
                  threadId: targetThreadId,
                  sourceEventId: randomUUID(),
                  sourceSequence:
                    Math.max(
                      view.followUp?.triggerSequence ?? 0,
                      view.followUp?.acknowledgedThroughSequence ?? 0,
                    ) + 1,
                  reason: "Marked unread for follow-up.",
                  origin: "automatic",
                  triggeredAt: new Date().toISOString(),
                });
              },
            })
          : undefined;
      codeOperationRuntime = createCodeOperationRuntime({
        olderFollowUpSenders: olderFollowUpSenders(persistence.automationProjection),
        readAgentRepositoryRevision: (thread) => {
          if (persistence.readCodeCheckout(thread.checkoutId)?.kind !== "plain-folder")
            return undefined;
          const live = persistence.readThreadWithCheckout(thread.id);
          if (
            !live ||
            live.projectId !== thread.projectId ||
            live.checkoutId !== thread.checkoutId ||
            live.bindingRevisionId !== thread.bindingRevisionId
          )
            return undefined;
          const selection = selectedThreadRepositories(live, (key) =>
            persistence.journal.latestAggregateEvent(key),
          );
          return selection.repositories.some(
            (entry) => entry.agentAccess === "read" || entry.agentAccess === "edit",
          )
            ? selection.version
            : undefined;
        },
        // A turn a workflow run claimed is settled only by that run.
        operationOwnership: ({ threadId, operationId }) =>
          scriptedWorkflowTurnOwner(
            persistence.scriptedWorkflowProjection,
            { mode: THREAD_ROUTE.checkout, operationId },
            threadId,
          ).status,
        // An imported session's thread is made as New thread makes one on the
        // Project's current checkout, at the Project's own level.
        startProjectThread: async (windowId, input) => {
          if (!(checkoutThreadService instanceof CheckoutThreadService))
            return { status: "refused", message: "This host cannot import sessions." };
          try {
            return {
              status: "started",
              thread: await checkoutThreadService.startProjectThread(windowId, input),
            };
          } catch (error) {
            return {
              status: "refused",
              message:
                error instanceof CheckoutThreadServiceError
                  ? error.message
                  : "The thread for this session could not be started.",
            };
          }
        },
        startLinkedWorktreeImportThread: async (windowId, input, actor) => {
          if (!(checkoutThreadService instanceof CheckoutThreadService))
            return { status: "refused", message: "This host cannot import sessions." };
          try {
            return {
              status: "started",
              thread: await checkoutThreadService.startImportedLinkedWorktreeThread(
                windowId,
                input,
                actor,
              ),
            };
          } catch (error) {
            return {
              status: "refused",
              message:
                error instanceof CheckoutThreadServiceError
                  ? error.message
                  : "The thread for this linked-worktree session could not be started.",
            };
          }
        },
        // A first-run import takes the provider and model from the account the
        // session lives on: the Code default model where it is the same kind of
        // provider, since model ids are shared by one provider's accounts.
        firstRunSessionAccounts: () => {
          const defaultModel = persistence.readCheckoutSettings()?.settings.defaultModel;
          const defaultKind =
            defaultModel === undefined
              ? undefined
              : persistence.readProviderInstance(defaultModel.providerInstanceId)?.driverKind;
          const accounts: FirstRunSessionSource[] = [];
          for (const instance of persistence.readProviderInstances()) {
            if (!instance.enabled) continue;
            // An ACP agent's sessions are not scanned in first run, though
            // some profiles can import them one Project at a time.
            if (!FIRST_RUN_SESSION_DRIVER_KINDS.has(String(instance.driverKind))) continue;
            let nativeSessions;
            try {
              nativeSessions = makeConfiguredProviderDriver(
                instance,
                configuredDriverOptions,
              ).nativeSessions;
            } catch {
              continue;
            }
            if (nativeSessions === undefined) continue;
            accounts.push({
              instance,
              nativeSessions,
              // Claude keeps the sessions it holds in its own identity record;
              // the other providers' are found in the journal.
              holdsSession: async (nativeSessionId) =>
                instance.driverKind === "claude"
                  ? (await configuredDriverOptions.claudeResumeIdentityPort?.lookup(
                      { providerInstanceId: instance.id, sdkSessionId: nativeSessionId },
                      new AbortController().signal,
                    )) !== undefined
                  : (configuredDriverOptions.sessionOwnership
                      ?.held(instance.driverKind)
                      .has(nativeSessionId) ?? false),
              modelId:
                defaultModel !== undefined && defaultKind === instance.driverKind
                  ? defaultModel.modelId
                  : undefined,
            });
          }
          return accounts;
        },
        discoverExternalLinkedWorktrees: (input, signal) =>
          discoverExternalLinkedWorktreesForProject(input, signal),
        externalLinkedWorktrees,
        isMainProjectCheckout: (thread, checkout) => {
          const project = persistence.readProject(thread.projectId);
          if (project?.type !== THREAD_ROUTE.checkout || checkout.kind !== "existing-worktree")
            return false;
          return isProjectMainExistingWorktree({
            projectId: String(thread.projectId),
            bindingRevisionId: String(thread.bindingRevisionId),
            repositoryId: String(thread.repositoryId),
            checkoutId: String(checkout.id),
            canonicalRoot: project.binding.canonicalRoot,
          });
        },
        archiveThread: async (windowId, thread) => {
          // A failed adoption may have moved the thread on since it was made
          // (its outside-content mark), so archive the version it is at now.
          await checkoutThreadService.execute(windowId, {
            kind: THREAD_COMMAND.checkout.changeLifecycle,
            threadId: thread.id,
            expectedVersion:
              persistence.readThreadWithCheckout(thread.id)?.version ?? thread.version,
            lifecycle: "archived",
          });
        },
        repositoryHost: (projectId) => projectPullRequestService.resolveRepositoryHost(projectId),
        admittedGithubHosts: () => githubAdmittedHosts.current(),
        restartCutOffNotes: restartCutOffCodeTasks,
        planService: deps.planService,
        recordDeclineReason: (input) =>
          deps.declineReasonHolder.record?.({ mode: THREAD_ROUTE.checkout, ...input }),
        projectHooksBeforeCommit: (input) => {
          const project = persistence.readProject(input.thread.projectId);
          if (
            project?.type !== THREAD_ROUTE.checkout ||
            !project.hooks?.some((hook) => hook.enabled && hook.event === "before-commit")
          )
            return undefined;
          const hooks = project.hooks;
          const current = () =>
            input.current() && persistence.readProject(project.id)?.version === project.version;
          return {
            current,
            run: () =>
              deps.projectHooks.beforeCommit(
                {
                  mode: THREAD_ROUTE.checkout,
                  threadId: String(input.thread.id),
                  operationId: String(input.operationId),
                  root: input.root,
                  current,
                },
                hooks,
              ),
          };
        },
        onProjectHookTurnSettled: async (input) => {
          const operationId = String(input.operationId);
          const round = projectHookRounds.get(operationId);
          projectHookRounds.delete(operationId);
          if (
            !input.changed ||
            (round === undefined &&
              (isRoutineHostScope(input.windowId) || deps.isRestrictedDeviceScope(input.windowId)))
          )
            return;
          const { thread } = input;
          const project = persistence.readProject(thread.projectId);
          if (project?.type !== THREAD_ROUTE.checkout || project.hooks === undefined) return;
          const current = () => {
            const live = persistence.readThreadWithCheckout(thread.id);
            return (
              live?.lifecycle === "active" &&
              live.completedAt === undefined &&
              live.executionPolicy !== "plan" &&
              live.checkoutId === thread.checkoutId &&
              live.projectId === thread.projectId &&
              persistence.readProject(project.id)?.version === project.version &&
              input.current()
            );
          };
          const currentTurn = (followingOperationId?: string) => {
            const latest = String(
              latestProviderTurn(persistence.readCheckoutRuntimeWorks(thread.id))?.work.id,
            );
            return current() && (latest === operationId || latest === followingOperationId);
          };
          await deps.projectHooks.afterTurn(
            {
              mode: THREAD_ROUTE.checkout,
              threadId: String(thread.id),
              operationId,
              root: input.root,
              current,
            },
            project.hooks,
            true,
            round ?? 0,
            async (prompt, nextRound, outside) => {
              if (!currentTurn()) return false;
              if (outside) {
                const mark = externalContentIngestionStore.record({
                  threadId: String(thread.id),
                  provenance: { origin: "external-content", sourceLabel: "Project hook output" },
                  contentReference: `project-hook:${operationId}`,
                  correlationId: randomUUID(),
                  authorized: true,
                });
                if (mark.kind !== "recorded" && mark.kind !== "already-recorded") return false;
              }
              return (
                (
                  await startHostCheckoutTurn(String(thread.id), prompt, "host", {
                    round: nextRound,
                    current: currentTurn,
                  })
                ).status === "started"
              );
            },
          );
        },
        connectorHistory: deps.connectorHistory,
        pullRequestLinks: pullRequestLinkService,
        stalledTurnLimitMs: (turn) =>
          stalledTurnLimitMs(
            persistence.readShellSettings()?.settings ?? defaultShellSettings(),
            turn,
          ),
        // The host setting, read at each write: an app holds its call's input and result.
        keepConnectorApp: connectorAppKeeper({
          connection: persistence.connection,
          enabled: () =>
            (persistence.readShellSettings()?.settings ?? defaultShellSettings())
              .keepToolCallRecords,
          clock: () => new Date().toISOString(),
          redact: redactHostSecrets,
          namesProtectedPath: (text) =>
            textNamesProtectedPath(text, (path) => isProtectedSecretPath(path)),
        }),
        toolStepLimit: (fullAccess) =>
          threadToolStepLimit({
            fullAccess,
            settings: persistence.readShellSettings()?.settings ?? defaultShellSettings(),
          }),
        providerToolCallPauseLimitMs: () =>
          providerToolCallPauseLimitMs(
            persistence.readShellSettings()?.settings ?? defaultShellSettings(),
          ),
        connectorAppNotes: (threadId) =>
          connectorAppNotesContext(
            persistence.connection,
            THREAD_ROUTE.checkout,
            threadId,
            deps.connectorAppNoteOff,
          ),
        // A leading `/doc`, `/sheet`, `/deck` or `/design` is Octant's: a turn
        // carries the request it stands for, and a bare one that opens the
        // thread's own artifact is refused, whoever sent it.
        admitPrompt: createComposerPromptAdmission({
          canvases: persistence.canvasProjection,
          threadProjectId: composerThreadProjectId({
            code: (threadId) => persistence.readThreadWithCheckout(decodeThreadId(threadId)),
          }),
        }),
        // Only Nightly's own host imports from Octant. The service exists only
        // after this runtime does, so it is read lazily.
        ...(managedWorktreeHostScope().continuesImportedThreads
          ? {
              continueImportedThread: async (windowId: WindowId, threadId: ThreadId) => {
                const service = builtCheckoutThreadService;
                return service instanceof CheckoutThreadService
                  ? service.continueImportedThread(windowId, threadId)
                  : { status: "own" as const };
              },
            }
          : {}),
        // A branch switch moves the checkout's journaled head; the service
        // exists only after this runtime does, so the callback reads it lazily.
        checkoutObserved: async (checkoutId, head) => {
          const service = builtCheckoutThreadService;
          if (service instanceof CheckoutThreadService) service.noteCheckoutHead(checkoutId, head);
          // The only caller is a completed branch switch: a managed worktree
          // records the verified branch the host just landed it on so cleanup
          // still recognises the worktree it owns. Its `branchIntent` — the
          // branch the receipt may delete — never moves with it.
          if (head.kind === "branch") {
            const checkout = persistence.readCodeCheckout(checkoutId);
            if (checkout?.kind === "managed-worktree") {
              const receiptId = String(checkout.ownershipReceiptId);
              const singleReceipt = await deps.managedWorktreeReceipts
                .load(receiptId)
                .catch(() => undefined);
              if (singleReceipt !== undefined) {
                await deps.managedWorktreeReceipts.recordVerifiedBranch(
                  receiptId,
                  head.name,
                  head.oid,
                );
              } else {
                await deps.managedWorktreeSetReceipts.recordMemberVerifiedBranch(
                  receiptId,
                  head.name,
                  head.oid,
                );
              }
            }
          }
        },
        verifyModelToolsOnFirstUse: deps.verifyModelToolsOnFirstUse,
        inspectMovedTurn: (input) =>
          inspectMovedCheckoutTurn(persistence, worktreePreparation, input),
        prepareWorktree: async (thread, root, current) => {
          const checkout = persistence.readCodeCheckout(thread.checkoutId);
          if (checkout?.kind !== "managed-worktree") return undefined;
          const context = await worktreePreparation.context({
            receiptId: String(checkout.ownershipReceiptId),
            threadId: String(thread.id),
            checkoutId: String(checkout.id),
            projectId: String(thread.projectId),
            root,
            executionPolicy: thread.executionPolicy,
            current: () =>
              current() && persistence.readThreadWithCheckout(thread.id)?.lifecycle === "active",
          });
          return context === undefined
            ? "Worktree setup ownership is unavailable."
            : worktreePreparation.ensure(context);
        },
        conversationInputTransfer,
        shield: hostShield,
        octantInstructionBlocks: ({ thread, orchestrates }) =>
          octantInstructions.contextBlocks({
            projectId: String(thread.projectId),
            orchestrates,
            harness: runsOnOctantHarness(persistence, thread.providerInstanceId),
          }),
        reviewFlowsBlock: ({ thread, coordinates }) =>
          reviewFlowsBlockFor(
            reviewFlowsSources,
            {
              projectId: String(thread.projectId),
              coordinatorFlow: thread.coordinatorFlow,
              // An ordinary thread reads flows by its agents' model; a worker
              // never reads as one.
              worker: thread.coordinatorThreadId !== undefined,
              helperModel: thread.helperModel,
              // A coordinator's own choices, and its worker's coordinator's.
              coordinatorChoices: coordinatorService.choicesInForce(String(thread.id)),
            },
            coordinates,
          ),
        markTurnTyped: ({ threadId, projectId, turnId }) =>
          personMemoryAccess.markTurnTyped({
            mode: THREAD_ROUTE.checkout,
            threadId,
            projectId,
            turnId,
          }),
        personMemoryBlock: ({ thread, windowId, startsFreshSession }) =>
          personMemoryAccess.blockFor({
            mode: THREAD_ROUTE.checkout,
            threadId: String(thread.id),
            projectId: String(thread.projectId),
            createdAt: thread.createdAt,
            providerInstanceId: thread.providerInstanceId,
            startsFreshSession,
            windowId,
          }),
        projectMemoryEntries: (thread) =>
          persistence.readProjectMemory(thread.projectId).active.map((entry) => entry.content),
        repositoryInstructions: createRepositoryInstructionsReader({
          modelsOf: (instanceId) => providerRuntimeRegistry.observedState(instanceId)?.models,
        }),
        designSystemContext: ({ thread, root, extraFolders }) => {
          const project = persistence.readProject(thread.projectId);
          const choice = project?.type === THREAD_ROUTE.text ? undefined : project?.designSystem;
          // A choice names a file under the Project's own folder; a worktree
          // holds the same path under its own root.
          const worktreeChoice =
            choice?.kind === "file" &&
            project?.type !== THREAD_ROUTE.text &&
            choice.folder === project?.binding.canonicalRoot
              ? { ...choice, folder: root }
              : choice;
          return designSystemTurnContext(designSystemFiles, {
            main: root,
            extra: extraFolders,
            projectName: project?.name ?? "",
            ...(worktreeChoice === undefined ? {} : { choice: worktreeChoice }),
          });
        },
        chosenAutoReviewer: (thread) => {
          const project = persistence.readProject(thread.projectId);
          return chosenAutoReviewer({
            project: project?.type === THREAD_ROUTE.checkout ? project : undefined,
            settings: persistence.readCheckoutSettings()?.settings,
          });
        },
        liveTurns,
        activeTurns: codeActiveTurns,
        terminalBrowserGrants: grants,
        providerTerminal: ({ thread, shell, strict, sandboxPolicySelected }) =>
          resolveProviderTerminal({
            instance: persistence.readProviderInstance(thread.providerInstanceId),
            hostEnvironment: process.env,
            homeDirectory: homedir(),
            ownChannels: (driverKind) =>
              providerOwnChannelsFromSettings(
                persistence.readShellSettings()?.settings ?? defaultShellSettings(),
                driverKind,
              ),
            platform: process.platform,
            shell,
            strict,
            mode: THREAD_ROUTE.checkout,
            executionPolicy: thread.executionPolicy,
            fullAccessSandbox: thread.fullAccessSandbox,
            sandboxPolicySelected,
            // As a turn of the thread resolves it, so an ACP agent's CLI
            // opens on the home its turns run on.
            ...nativeSetupOption(
              sessionNativeSetup(
                { ...persistence, readStrict: () => strict },
                {
                  providerInstanceId: thread.providerInstanceId,
                  projectId: thread.projectId,
                  threadId: String(thread.id),
                  mode: THREAD_ROUTE.checkout,
                  executionPolicy: thread.executionPolicy,
                },
              ),
            ),
            ...(configuredDriverOptions.acpHome === undefined
              ? {}
              : { acpHome: configuredDriverOptions.acpHome }),
          }),
        onPendingRequestWithdrawn: () =>
          machineChangeFeed.publish([THREAD_NAVIGATION_TOPIC.checkout]),
        gitMutationPort,
        agentRuns: agentRunPersistence,
        sideTaskReports: sideTaskReportAdmission,
        helperQuestions,
        resolveSelectedExtensions,
        pinnedExtensionIds,
        suppressedExtensionIds,
        threadDesktopDestination,
        computerUseTools: ({ windowId, thread, operationId, destination, ask }) =>
          computerToolsFor(
            decodeComputerUseOwner({
              windowId,
              threadId: thread.id,
              mode: THREAD_ROUTE.checkout,
              providerInstanceId: thread.providerInstanceId,
              modelId: thread.modelId,
              executionPolicy: thread.executionPolicy,
              ...(destination === undefined ? {} : { leaseId: destination.leaseId }),
            }),
            ask,
            appToolLevelForThread(persistence, thread, resolveThreadStrict(String(thread.id))),
            operationId,
          ),
        spendCeiling,
        terminalProcessPort,
        repositoryTestProcessPort,
        scaffoldProcess: {
          execute: (input, signal) => scaffoldProcessPort.execute(input, signal),
          environment: {
            BUN_INSTALL_CACHE_DIR: join(scaffoldWorkDirectory, "bun-cache"),
            npm_config_cache: join(scaffoldWorkDirectory, "npm-cache"),
            TMPDIR: scaffoldWorkDirectory,
          },
        },
        repositoryTestDiscovery: codeTestDiscovery,
        attachments: checkoutAttachments,
        runtimeScratch: deps.threadRuntimeScratch,
        persistence: {
          journal: persistence.journal,
          readShellSettings: persistence.readShellSettings,
          readThreadWithCheckout: persistence.readThreadWithCheckout,
          readCodeCheckout: persistence.readCodeCheckout,
          readCheckoutRuntimeWorkAggregateVersion:
            persistence.readCheckoutRuntimeWorkAggregateVersion,
          readCheckoutRuntimeWorks: persistence.readCheckoutRuntimeWorks,
          readCheckoutThreadsWithUnconfirmedRemoteSteps:
            persistence.readCheckoutThreadsWithUnconfirmedRemoteSteps,
          readReviewFinding: persistence.readCodeReviewFinding,
          readReviewFindings: persistence.readCodeReviewFindings,
        },
        probeProvider: probeProviderForThreads,
        modelRule: deps.threadModelRule,
        projectAccessLimit: (thread) => {
          const project = persistence.readProject(thread.projectId);
          return project?.type === THREAD_ROUTE.checkout ? project.accessLimit : undefined;
        },
        cleanedUpWorktree: cleanedUpWorktreeOf((id) => deps.managedWorktreeReceipts.load(id)),
        windowAccess: {
          canAccessProject: canAccessCheckoutProject,
          canBrowseProject: (projectId) => codeProjectAccess.hasActiveCheckoutProject(projectId),
          currentProjectAccess: (windowId, projectId) =>
            codeProjectAccess.standingAuthority(projectId, () =>
              canAccessCheckoutProject(windowId, projectId),
            ),
          standingAuthority: (turnProjectId, run) =>
            codeProjectAccess.standingAuthority(turnProjectId, run),
          retainProjectAccess: (windowId) => codeProjectAccess.retain(windowId),
        },
        resolveCheckoutRoot: async (windowId, thread, checkout, signal) => {
          // A remote root names a folder on another machine, never one here:
          // a server Project's is named, never resolved, and only the turn's
          // server tools act on it. Any other remote root resolves nothing.
          if (checkout.kind === "remote-root")
            return serverCodeCheckoutRoot(serverProjectStore, thread);
          const root = await roots.resolve(windowId, thread, checkout, rootProbePath, signal);
          if (root === undefined) return undefined;
          const project = persistence.readProject(thread.projectId);
          if (project?.type !== THREAD_ROUTE.checkout) return undefined;
          const selectedRoot = approvedWorkingFolderRoot(
            project,
            thread.workingFolderId,
            root.rootPath,
          );
          if (selectedRoot === undefined) return undefined;
          const workingDirectory = await resolveBoundThreadWorkingDirectory(
            selectedRoot,
            thread.workingDirectory ?? decodeThreadWorkingDirectory("."),
          );
          const directoryCurrent = threadWorkingDirectoryCurrent(selectedRoot, workingDirectory);
          return {
            checkoutRoot: root.rootPath,
            rootIdentity: root.rootIdentity,
            rootCurrent: () => {
              const latest = persistence.readProject(thread.projectId);
              return (
                directoryCurrent() &&
                root.current?.() !== false &&
                latest?.type === THREAD_ROUTE.checkout &&
                approvedWorkingFolderRoot(latest, thread.workingFolderId, root.rootPath) ===
                  selectedRoot
              );
            },
            workingDirectory,
            shell: terminalShellFor({
              platform: process.platform,
              windowsShell: persistence.readCheckoutSettings()?.settings.windowsTerminalShell,
            }),
            credentialReferences: [],
            environment: {},
          };
        },
        readProviderInstance: (id) => persistence.readProviderInstance(id),
        resolveProviderDriver: (thread) => {
          const instance = persistence.readProviderInstance(thread.providerInstanceId);
          if (instance === undefined || !instance.enabled) return undefined;
          try {
            const key = String(thread.id);
            const retained = checkoutThreadDrivers.get(key);
            if (
              retained?.instanceId === String(instance.id) &&
              retained.version === instance.version
            )
              return retained.driver;
            const driver = attachWorkRequestRuntime(
              makeConfiguredProviderDriver(instance, configuredDriverOptions),
              () => workRequestRuntime,
            );
            checkoutThreadDrivers.set(key, {
              instanceId: String(instance.id),
              version: instance.version,
              driver,
            });
            return driver;
          } catch {
            return undefined;
          }
        },
        agents: (input) =>
          agentsManagedToolsFor({
            windowId: String(input.windowId),
            parentThreadId: String(input.thread.id),
            parentTurnId: input.operationId,
            mode: THREAD_ROUTE.checkout,
            projectId: input.thread.projectId,
            ...(input.ask === undefined ? {} : { ask: input.ask }),
          }),
        nativeHarnessTools: (input) => {
          const editDiagnostics = codeEditDiagnosticsFactory?.({
            windowId: input.windowId,
            thread: input.thread,
            harnessRoot: input.checkoutRoot,
            mainCheckoutRoot: input.mainCheckoutRoot ?? input.checkoutRoot,
          });
          return nativeHarnessComposition.forCode({
            ...input,
            ...(editDiagnostics === undefined ? {} : { editDiagnostics }),
          });
        },
        holdsServerThread: (thread) => serverProjectOf(serverProjectStore, thread) !== undefined,
        transferServerAttachments: (thread, files) => {
          const place = serverThreadOf(serverProjectStore, thread);
          const address =
            place === undefined
              ? undefined
              : serverProjectStore.addressOf(String(place.project.id));
          return transferServerAttachments({
            connection: serverConnection,
            server: address?.kind === "address" ? address.server : undefined,
            threadId: String(thread.id),
            files,
            guard: serverAttachmentCleanup.guardTransfer,
          });
        },
        serverTerminalLogin: (thread) => {
          const place = serverThreadOf(serverProjectStore, thread);
          if (place === undefined) return undefined;
          const address = serverProjectStore.addressOf(String(place.project.id));
          return address.kind === "address"
            ? serverTerminalLogin(serverConnection, address.server, place.folder)
            : undefined;
        },
        serverGit: (thread) => {
          const project = serverProjectOf(serverProjectStore, thread);
          if (project === undefined) return undefined;
          const projectId = String(project.id);
          if (serverProjectStore.addressOf(projectId).kind !== "address") return undefined;
          // One service per Project, so its Git changes queue one after
          // another as a local checkout's do.
          let git = serverGitServices.get(projectId);
          if (git === undefined) {
            git = createServerGitService({
              connection: serverConnection,
              // Read each call, so a server removed mid-operation refuses the next command.
              server: () => {
                const address = serverProjectStore.addressOf(projectId);
                return address.kind === "address" ? address.server : undefined;
              },
              commitIdentity: () => {
                const profile = persistence.readShellSettings()?.settings.userProfile;
                return {
                  ...(profile?.displayName === undefined ? {} : { name: profile.displayName }),
                  ...(profile?.email === undefined ? {} : { email: profile.email }),
                };
              },
            });
            serverGitServices.set(projectId, git);
          }
          return git;
        },
        serverRepositoryTests: (thread) => {
          // The thread's folder there: the Project's own, or its own worktree.
          const place = serverThreadOf(serverProjectStore, thread);
          if (place === undefined) return undefined;
          const project = place.project;
          const projectId = String(project.id);
          if (serverProjectStore.addressOf(projectId).kind !== "address") return undefined;
          const server = () => {
            const address = serverProjectStore.addressOf(projectId);
            return address.kind === "address" ? address.server : undefined;
          };
          return createServerRepositoryTests({
            connection: serverConnection,
            server: () => {
              const address = server();
              return address === undefined
                ? undefined
                : { ...address, serverId: String(project.serverId) };
            },
            root: place.folder,
            files: new ServerCodeFiles({
              connection: serverConnection,
              server,
              root: place.folder,
              clock: () => new Date().toISOString(),
            }),
            record: (record) => shieldServerStore.recordServerCommand(record),
            now: () => new Date().toISOString(),
            newId: randomUUID,
          });
        },
        serverCheckoutTurn: (input) =>
          serverProjectOf(serverProjectStore, input.thread) === undefined
            ? undefined
            : bindServerCheckoutTurn(
                {
                  store: serverProjectStore,
                  connection: serverConnection,
                  composition: nativeHarnessComposition,
                  runtimes: serverRuntimeRecords,
                  record: (record) => shieldServerStore.recordServerCommand(record),
                },
                input,
              ),
        readProject: (projectId) => persistence.readProject(projectId),
        readProjectExtraFolders: (projectId) => {
          const project = persistence.readProject(projectId);
          return project === undefined || project.type === THREAD_ROUTE.text
            ? []
            : projectExtraFolderRoots(project);
        },
        readThreadExtraFolders: (thread) => deps.resolveThreadExtraFolders(thread),
        nativeHarness: nativeHarnessHooks,
        onProviderTurnRequested: (threadId) => {
          if (checkoutThreadService instanceof CheckoutThreadService)
            checkoutThreadService.noteProviderTurnRequested(threadId);
        },
        // A wake or a routine is not a person asking: linked issues stay put.
        onPersonTurnRequested: (threadId) => linkedIssueTurnStarts.current?.(String(threadId)),
        onSideTaskReportAdmitted: (threadId) => {
          if (checkoutThreadService instanceof CheckoutThreadService)
            checkoutThreadService.noteReportAdmitted(threadId);
        },
        onTurnResent: (operationId) => coordinatorService.noteTurnResent(String(operationId)),
        workerRequests: {
          names: (threadId, requestId) =>
            coordinatorEscalations.raisedBy(String(threadId), requestId),
          answer: async ({ windowId, threadId, requestId, answer }) => {
            const queue = deps.threadQueueSlot?.current;
            if (queue === undefined)
              return { status: "refused", message: "Messages are unavailable on this host." };
            return await answerEscalation(
              {
                open: (id) => coordinatorEscalations.openFor(id),
                answerWaits: (id, escalationId) => coordinatorService.answerWaits(id, escalationId),
                workerParked: (id) => coordinatorService.workerParked(id),
                answerSent: (id, sent) => coordinatorEscalations.answerSent(id, sent),
                answering: escalationsBeingAnswered,
                queue,
                uuid: randomUUID,
              },
              { windowId, workerThreadId: String(threadId), escalationId: requestId, answer },
            );
          },
        },
        onUsageLimitStop: async (threadId, stopped) => {
          if (checkoutThreadService instanceof CheckoutThreadService) {
            const handedOff = await checkoutThreadService.handOffAfterUsageLimit(threadId);
            if (handedOff !== undefined) {
              usageLimitHandoffContinuation.continueAfter?.({
                mode: THREAD_ROUTE.checkout,
                threadId: String(threadId),
                stopId: handedOff.stopId,
                turnId: handedOff.stopId,
                toProviderInstanceId: String(handedOff.toProviderInstanceId),
              });
            }
          }
          // A coordinator's worker may carry on with its role's next model;
          // the person's own hand-off above goes first and then rules it out.
          await continueWorkerOnFallback.current?.(threadId, "usage-limit", stopped);
        },
        onProviderStop: async (threadId, availability, stopped) => {
          await continueWorkerOnFallback.current?.(threadId, availability, stopped);
        },
        // The turn that carries an approved plan out is the host's own send
        // through the ordinary turn admission, as a restart continuation's
        // is. It does not go through a wake-up's start: the planning turn
        // ended interrupted, which that path reads as a thread waiting on the
        // person, and would never start.
        // A message the person queued may start first. Their message then
        // runs at the level the thread returned to, in the session that
        // already holds the approved plan, so the host starts nothing: a
        // start sent beside it was accepted and journaled, then never
        // launched, and stayed in the thread as a turn that never ends.
        // The result is not read either: a provider account that takes no
        // unattended turn refuses this one, and the thread waits for the
        // person's next message as it did before plans continued.
        onPlanApproved: async (threadId, origin) => {
          const thread = persistence.readThreadWithCheckout(threadId);
          if (
            thread === undefined ||
            baseRouteCheckoutThreadService.stageEvidence === undefined ||
            baseRouteCheckoutThreadService.executeOperation === undefined ||
            codeOperationRuntime?.turnInProgress?.(String(threadId)) === true
          )
            return;
          const staged = await baseRouteCheckoutThreadService.stageEvidence(
            ROUTINE_HOST_SCOPE_ID,
            threadId,
            PLAN_APPROVED_TURN_PROMPT,
          );
          await baseRouteCheckoutThreadService.executeOperation(
            ROUTINE_HOST_SCOPE_ID,
            {
              kind: "start-provider-turn",
              operationId: decodeCodeOperationId(randomUUID()),
              threadId,
              checkoutId: thread.checkoutId,
              sessionId: decodeProviderSessionId(randomUUID()),
              prompt: staged,
            },
            {
              coordinatorHostTurn: true,
              sender: { kind: "wake" },
              coordinatorScopeOrigin: origin,
            },
          );
        },
        // The agent's ask to plan, or to leave Plan, changes the level the way
        // the person's own level menu does, for the window that approved it.
        // An agent scheduled the move during its turn (the person allowed it
        // where Strict asks); it runs after the turn, and the thread says what
        // happened either way.
        moveThreadToWorktree: (input) =>
          runAllowedWorktreeMove(input, {
            readThread: (threadId) => persistence.readThreadWithCheckout(threadId),
            execute: async (windowId, command) =>
              await checkoutThreadService.execute(windowId, command),
            notify: async (threadId, text) => {
              const view = codeFollowUpService.read(threadId);
              await codeFollowUpService.observeTrigger({
                threadId,
                sourceEventId: randomUUID(),
                sourceSequence:
                  Math.max(
                    view.followUp?.triggerSequence ?? 0,
                    view.followUp?.acknowledgedThroughSequence ?? 0,
                  ) + 1,
                reason: text,
                origin: "automatic",
                triggeredAt: new Date().toISOString(),
              });
            },
            startContinuationTurn: async (windowId, threadId, promptText, executionPolicy) => {
              const movedThread = persistence.readThreadWithCheckout(threadId);
              const stage = boardRouteCheckoutThreadService.stageEvidence;
              const execute = boardRouteCheckoutThreadService.executeOperation;
              if (movedThread === undefined || stage === undefined || execute === undefined) {
                return { status: "refused", reason: "the host cannot start a turn here." };
              }
              const staged = await stage(windowId, threadId, promptText);
              const result = await execute(
                windowId,
                {
                  kind: "start-provider-turn",
                  operationId: decodeCodeOperationId(randomUUID()),
                  threadId,
                  checkoutId: movedThread.checkoutId,
                  sessionId: decodeProviderSessionId(randomUUID()),
                  prompt: staged,
                  // The scheduling turn's level; the host clamps it to the
                  // thread's grant, so it can only narrow.
                  executionPolicy,
                },
                {
                  // The thread's own agent left itself this follow-up.
                  sender: { kind: "wake", threadId: String(threadId) },
                  ...(input.coordinatorHostTurn === true ? { coordinatorHostTurn: true } : {}),
                  coordinatorScopeOrigin: input.coordinatorScopeOrigin,
                },
              );
              if (result.kind === "operation-failed") {
                return { status: "refused", reason: result.failure.message };
              }
              return result.kind === "provider-turn-state" &&
                (result.state === "running" ||
                  result.state === "waiting" ||
                  result.state === "completed")
                ? { status: "started" }
                : { status: "refused", reason: "the host did not start the turn." };
            },
          }),
        actsAsPerson: (windowId) => scopeActsAsPerson(deps, windowId),
        changeThreadLevel: async ({ windowId, threadId, executionPolicy, planReturnPolicy }) => {
          const thread = persistence.readThreadWithCheckout(threadId);
          if (thread === undefined) return false;
          const result = await checkoutThreadService.execute(windowId, {
            kind: THREAD_COMMAND.checkout.changeAccess,
            threadId,
            expectedVersion: thread.version,
            executionPolicy,
            permissionPersistence: thread.permissionPersistence,
            ...(planReturnPolicy === undefined ? {} : { planReturnPolicy }),
          });
          return (
            result.kind === "thread-updated" && result.thread.executionPolicy === executionPolicy
          );
        },
        supportsAppManagedTools: (thread) => {
          const observed = providerRuntimeRegistry.observedState(thread.providerInstanceId);
          return (
            browserToolTransport(
              observed,
              String(thread.modelId),
              appToolLevelForThread(persistence, thread, resolveThreadStrict(String(thread.id))),
            ) === true
          );
        },
        supportsAcpClientCapabilities: (thread) =>
          providerRuntimeRegistry.observedState(thread.providerInstanceId)?.capabilities
            .acpClientCapabilities === "supported",
        accountSessionCarrier: makeConfiguredAccountSessionCarrier(
          (instanceId) => persistence.readProviderInstance(instanceId),
          configuredDriverOptions,
        ),
        supportsModelSwitch: (thread) =>
          providerRuntimeRegistry.observedState(thread.providerInstanceId)?.capabilities
            .modelSwitch === "supported",
        supportsSessionRollback: (thread) =>
          providerRuntimeRegistry.observedState(thread.providerInstanceId)?.capabilities
            .sessionRollback === "supported",
        compactionRunning: (threadId) =>
          contextHarness.compactionRunning(
            decodeContextSubjectRef({ aggregateType: "thread.checkout", aggregateId: threadId }),
          ),
        sessionCompactions: {
          record: ({ threadId, ...input }) => {
            contextHarness.recordAutomaticCompaction({
              subject: decodeContextSubjectRef({
                aggregateType: "thread.checkout",
                aggregateId: threadId,
              }),
              ...input,
            });
          },
          compactedAfter: (threadId, globalSequence) =>
            contextHarness.sessionCompactedAfter(
              decodeContextSubjectRef({ aggregateType: "thread.checkout", aggregateId: threadId }),
              globalSequence,
            ),
        },
        handoverSummary: (thread) =>
          contextHarness.handoverSummary(
            decodeContextSubjectRef({
              aggregateType: "thread.checkout",
              aggregateId: String(thread.id),
            }),
            () => codeSessionConversation(thread.id) ?? [],
          ),
        providerSwitchContext: ({ thread, excludeOperationId, inheritedFrom, purpose }) =>
          selectCheckoutConversation(thread.id, {
            purpose: purpose ?? "provider-switch",
            excludeOperationId: String(excludeOperationId),
            ...(inheritedFrom === undefined
              ? {}
              : {
                  inherited: {
                    threadId: inheritedFrom.source.id,
                    throughOperationId: inheritedFrom.throughOperationId,
                    externalContentIngested: readThreadExternalContentTaint(
                      persistence.connection,
                      String(inheritedFrom.source.id),
                    ).externalContentIngested,
                  },
                }),
          }),
        ...(imageDescriber === undefined
          ? {}
          : {
              describeImages: ({ thread, images, signal }) =>
                describeTurnImages(imageDescriber, {
                  signal,
                  scope: { threadId: String(thread.id), threadType: "thread.checkout" },
                  projectId: thread.projectId,
                  threadModel: modelLabelOf(
                    { persistence, providerRuntimeRegistry },
                    thread.providerInstanceId,
                    thread.modelId,
                  ),
                  images,
                }),
            }),
        supportsAttachments: (thread) => {
          const observed = providerRuntimeRegistry.observedState(thread.providerInstanceId);
          if (observed?.capabilities.nativeAttachments !== "supported") return false;
          // Provider-level support only says some model reads images. A turn
          // goes to one model, so the thread's own model has to be that one.
          return observed.models.some(
            (model) =>
              String(model.id) === String(thread.modelId) &&
              model.inputModalities.includes("image"),
          );
        },
        takesFileNatively: (thread, mediaType) =>
          providerTakesFileNatively(
            persistence.readProviderInstance(thread.providerInstanceId)?.driverKind,
            providerRuntimeRegistry.observedState(thread.providerInstanceId),
            String(thread.modelId),
            mediaType,
          ),
        routineBrowserTools: ({ thread, readThread, routineRun }) =>
          routineBrowserTools({
            inPlan: () => readThread()?.executionPolicy === "plan",
            routineRun,
            turnLevel: appToolLevelForThread(
              persistence,
              thread,
              resolveThreadStrict(String(thread.id)),
            ),
            threadId: decodeBrowserThreadId(String(thread.id)),
            currentAuthority: () =>
              readThread() === undefined
                ? undefined
                : browserAuthority.resolve(
                    decodeBrowserThreadId(String(thread.id)),
                    THREAD_ROUTE.checkout,
                  ),
            currentModelId: () => {
              const current = readThread();
              return current === undefined || current.executionPolicy !== thread.executionPolicy
                ? undefined
                : String(current.modelId);
            },
          }),
        browserAutomation: {
          pageToolsEnabled: browserAutomationService.pageToolsEnabled,
          runScript: (input) => browserAutomationService.runScript(input),
          resolveAuthority: (threadId, mode) => browserAuthority.resolve(threadId, mode),
          inspectThread: (windowId, threadId) =>
            browserAutomationService.inspectThread(windowId, threadId),
          create: (input) => browserAutomationService.create(input),
          act: (input) => browserAutomationService.act(input),
          inspectSecretTarget: (input) => browserAutomationService.inspectSecretTarget(input),
          typeSecret: (input) => browserAutomationService.typeSecret(input),
          saveDownload: (input) => browserAutomationService.saveDownload(input),
          releaseThread: (windowId, threadId, endedBy, actor) =>
            browserAutomationService.releaseThread(windowId, threadId, endedBy, actor),
          holdForPerson: (windowId, threadId) =>
            browserAutomationService.holdForPerson(windowId, threadId),
          holdForAsk: (windowId, threadId) =>
            browserAutomationService.holdForAsk(windowId, threadId),
          takeBack: (windowId, threadId) => browserAutomationService.takeBack(windowId, threadId),
          snapshotRefs: (windowId, threadId) =>
            browserAutomationService.snapshotRefs(windowId, threadId),
        },
        browserFlows,
        browserProfiles: {
          approvals: browserToolApprovalService,
          readBinding: (contextId) => browserModelBindings.get(contextId),
          rememberBinding: (contextId, binding) =>
            rememberModelBinding(browserModelBindings, contextId, binding),
          forgetBinding: (contextId) => {
            browserModelBindings.delete(contextId);
          },
        },
        browserTransferApprovals: browserToolApprovalService,
        browserUploadFileCountLimit: () =>
          (persistence.readShellSettings()?.settings ?? defaultShellSettings())
            .browserUploadFileCountLimit,
        browserUploadFileLimitBytes: () =>
          browserTransferLimits(persistence.readShellSettings()?.settings ?? defaultShellSettings())
            .maxFileBytes,
        // A Full person-paired device saves downloads as a local window does;
        // restricted, below-Full, and unproved devices remain refused.
        browserDownloadRefusal: (windowId) =>
          browserToolApprovalService.isRestrictedDevice(windowId)
            ? "download-needs-this-computer"
            : undefined,
        browserSignIn: {
          // A routine's or subagent's turn has nobody to sign in, and an
          // unproved/restricted device cannot hold the Browser page.
          refusal: (windowId) =>
            browserToolApprovalService.isUnattendedScope(windowId)
              ? "sign-in-needs-a-person"
              : browserToolApprovalService.isRestrictedDevice(windowId)
                ? "sign-in-needs-this-computer"
                : undefined,
          request: (input) => browserToolApprovalService.request(input),
        },
        ...(deps.threadSecrets === undefined || deps.threadSecretScopeCurrent === undefined
          ? {}
          : {
              browserSecret: {
                service: deps.threadSecrets,
                windowCurrent: deps.threadSecretScopeCurrent,
                resolveStrict: resolveThreadStrict,
                refusal: (windowId) =>
                  browserToolApprovalService.isUnattendedScope(windowId)
                    ? "browser-secret-needs-a-person"
                    : browserToolApprovalService.isRestrictedDevice(windowId)
                      ? "browser-secret-needs-this-computer"
                      : undefined,
                requestApproval: (input) => browserToolApprovalService.request(input),
              },
            }),
        // The agent's Apple capability resolves its execution context through
        // exactly the resolver the workbench route uses, so a tool call and a
        // click are the same request to the same policy.
        appleToolchain: {
          ownership: appleToolchainService.ownership,
          resolveAuthority: (_windowId, thread) => ({
            hostId: LOCAL_TOOL_HOST_ID,
            mode: THREAD_ROUTE.checkout,
            projectId: thread.projectId,
            providerInstanceId: thread.providerInstanceId,
            extension: { kind: "core" as const },
          }),
          discover: async (windowId, request) => {
            const context = await resolveAppleContext(
              windowId,
              {
                authority: request.authority,
                threadId: request.threadId,
                checkoutId: request.checkoutId,
              },
              { kind: "apple-discovery-request", request },
            );
            if (context === undefined) return undefined;
            return await appleToolchainService.discover(request, context);
          },
          execute: async (windowId, request, feedback, destination, current) => {
            const startedAt = new Date().toISOString();
            const context = await resolveAppleContext(
              windowId,
              {
                authority: request.authority,
                threadId: request.threadId,
                checkoutId: request.checkoutId,
              },
              { kind: "apple-action-request", request },
            );
            if (context === undefined || !current()) return undefined;
            const evidence = await appleToolchainService.execute(
              request,
              destination === "running-only"
                ? { ...context, requireRunningSimulator: true }
                : context,
              feedback,
            );
            // An agent's shutdown closes a Simulator to every thread, and its
            // input keeps a live grant open, the same as the pane's.
            simulatorInputGrants.settle(String(windowId), request, evidence, context);
            await recordAppleEvidence(evidence, startedAt);
            return evidence;
          },
          readScreenshot: async (windowId, scope, reference) => {
            const context = await resolveAppleContext(windowId, scope, {
              kind: "apple-snapshot-request",
              authority: scope.authority,
              threadId: scope.threadId,
              checkoutId: scope.checkoutId,
            });
            if (context === undefined) return undefined;
            const artifact = await appleToolchainService.readScreenshotArtifact(reference, context);
            return artifact.kind === "found" ? artifact.bytes : undefined;
          },
          readLog: async (windowId, scope, reference) => {
            const context = await resolveAppleContext(windowId, scope, {
              kind: "apple-snapshot-request",
              authority: scope.authority,
              threadId: scope.threadId,
              checkoutId: scope.checkoutId,
            });
            if (context === undefined) return undefined;
            return await appleToolchainService.readLogArtifact(reference, context);
          },
          snapshot: async (windowId, scope) => {
            const context = await resolveAppleContext(windowId, scope, {
              kind: "apple-snapshot-request",
              authority: scope.authority,
              threadId: scope.threadId,
              checkoutId: scope.checkoutId,
            });
            return context === undefined ? undefined : appleToolchainService.snapshot(context);
          },
          requestPaneOpen: async (windowId, scope, simulatorId, current) => {
            const context = await resolveAppleContext(windowId, scope, {
              kind: "apple-snapshot-request",
              authority: scope.authority,
              threadId: scope.threadId,
              checkoutId: scope.checkoutId,
            });
            if (context === undefined || !current()) return undefined;
            return appleToolchainService.requestPaneOpen(context, simulatorId);
          },
          inputGrantIsOpen: (windowId, threadId, simulatorId) =>
            simulatorInputGrants.isOpen({
              windowId: String(windowId),
              threadId: String(threadId),
              simulatorId: String(simulatorId),
            }),
        },
        androidToolchain: {
          ownership: androidToolchainService.ownership,
          resolveAuthority: (_windowId, thread) => ({
            hostId: LOCAL_TOOL_HOST_ID,
            mode: THREAD_ROUTE.checkout,
            projectId: thread.projectId,
            providerInstanceId: thread.providerInstanceId,
            extension: { kind: "core" as const },
          }),
          discover: async (windowId, request) => {
            const context = await resolveAndroidContext(
              windowId,
              {
                authority: request.authority,
                threadId: request.threadId,
                checkoutId: request.checkoutId,
              },
              { kind: "android-discovery-request", request },
            );
            if (context === undefined) return undefined;
            return await androidToolchainService.discover(request, context);
          },
          execute: async (windowId, request, feedback, current) => {
            const context = await resolveAndroidContext(
              windowId,
              {
                authority: request.authority,
                threadId: request.threadId,
                checkoutId: request.checkoutId,
              },
              { kind: "android-action-request", request },
            );
            if (context === undefined || !current()) return undefined;
            const evidence = await androidToolchainService.execute(request, context, feedback);
            if (!isReplayedAndroidEvidence(evidence)) {
              androidInputGrants.settle(
                String(windowId),
                { kind: request.kind, simulatorId: request.emulatorId },
                evidence,
                context,
              );
            }
            return evidence;
          },
          readScreenshot: async (windowId, scope, reference) => {
            const context = await resolveAndroidContext(windowId, scope, {
              kind: "android-snapshot-request",
              authority: scope.authority,
              threadId: scope.threadId,
              checkoutId: scope.checkoutId,
            });
            if (context === undefined) return undefined;
            const artifact = await androidToolchainService.readScreenshotArtifact(
              reference,
              context,
            );
            return artifact.kind === "found" ? artifact.bytes : undefined;
          },
          readLog: async (windowId, scope, reference) => {
            const context = await resolveAndroidContext(windowId, scope, {
              kind: "android-snapshot-request",
              authority: scope.authority,
              threadId: scope.threadId,
              checkoutId: scope.checkoutId,
            });
            if (context === undefined) return undefined;
            return await androidToolchainService.readLogArtifact(reference, context);
          },
          snapshot: async (windowId, scope) => {
            const context = await resolveAndroidContext(windowId, scope, {
              kind: "android-snapshot-request",
              authority: scope.authority,
              threadId: scope.threadId,
              checkoutId: scope.checkoutId,
            });
            return context === undefined ? undefined : androidToolchainService.snapshot(context);
          },
          requestPaneOpen: async (windowId, scope, emulatorId, current) => {
            const context = await resolveAndroidContext(windowId, scope, {
              kind: "android-snapshot-request",
              authority: scope.authority,
              threadId: scope.threadId,
              checkoutId: scope.checkoutId,
            });
            if (context === undefined || !current()) return undefined;
            return androidToolchainService.requestPaneOpen(context, emulatorId);
          },
          inputGrantIsOpen: (windowId, threadId, emulatorId) =>
            androidInputGrants.isOpen({
              windowId: String(windowId),
              threadId: String(threadId),
              simulatorId: String(emulatorId),
            }),
        },
        credentialResolver: { resolve: async () => undefined },
        resolveSideChatReturns: sideChatReturnContextResolver(
          () => threadMentionService(),
          threadOutsideContentMarks,
        ),
        resolveThreadMentionContext: threadMentionContextResolver(
          () => threadMentionService(),
          threadOutsideContentMarks,
        ),
        resolveFileMentionContext: async ({ fileMentionPaths, windowId, threadId, checkoutId }) =>
          fileMentionContextBlocks(fileMentionService(), {
            windowId,
            scope: { mode: THREAD_ROUTE.checkout, threadId, checkoutId },
            paths: fileMentionPaths,
          }),
        takeProductFeedbackForTurn: createProductFeedbackTurnPort({
          service: productFeedbackService,
          resolveScope: (windowId, threadId) => {
            const scope = resolveFeedbackThread(windowId, threadId);
            return scope?.mode === THREAD_ROUTE.checkout ? scope : undefined;
          },
        }),
        peekIssueContextFramed: peekCreateFromIssueFramed,
        consumeIssueContextFramed: consumeCreateFromIssueFramed,
        // Where a run comes home to: the directory the thread's Project binds.
        // A run on a managed worktree works in a sibling tree; the merge lands
        // in the person's own checkout, and only the Project knows where that
        // is.
        resolveBaseCheckoutRoot: async (thread) => {
          const project = persistence.readProject(thread.projectId);
          return project?.type === THREAD_ROUTE.checkout && project.lifecycle === "active"
            ? project.binding.canonicalRoot
            : undefined;
        },
        forkGoal: (id) => goalService.read(String(id)).goal ?? undefined,
        forkContext: ({ source, throughOperationId, targetContextLimitTokens }) =>
          selectCheckoutConversation(source.id, {
            purpose: "fork",
            throughOperationId,
            ...(targetContextLimitTokens === undefined ? {} : { targetContextLimitTokens }),
          }),
        forkMergeBackContext: ({ fork, afterOperationId, throughOperationId }) =>
          selectCheckoutConversation(fork.id, {
            purpose: "fork-merge-back",
            throughOperationId,
            ...(afterOperationId === undefined ? {} : { afterOperationId }),
          }),
        nativeTurnAnchor: (threadId, operationId) => {
          let decoded: CodeOperationId;
          try {
            decoded = decodeCodeOperationId(operationId);
          } catch {
            return undefined;
          }
          return codeBoardEventStore.nativeTurnAnchor(threadId, decoded);
        },
        forkProviderSession: (input) =>
          seedCodeForkHarnessSession(
            {
              transcripts: nativeHarnessTranscripts,
              harnessDriverKind: (instanceId) => {
                const instance = persistence.readProviderInstance(instanceId);
                return instance !== undefined && isNativeHarnessDriverKind(instance.driverKind)
                  ? instance.driverKind
                  : undefined;
              },
              // The copied session holds every turn that ran on it, rewound
              // ones too, so turns are placed in it by the order they ran.
              sourceTurns: (threadId) =>
                checkoutThreadTurns((page) => codeBoardEventStore.conversation(page), threadId, {
                  includeRewound: true,
                }),
              sourceConversations: (threadId) =>
                codeBoardEventStore.providerConversationsOfTurns(threadId),
            },
            input,
          ),
        resolveProfileSkills: createCodeProfileSkillResolver({
          snapshot: () => extensionApiService.snapshot(),
          loadSkillText: createStoredCodeProfileSkillTextLoader({
            snapshot: () => extensionApiService.snapshot(),
            readVerifiedComponentText: async (target) =>
              extensionPackageStore.readVerifiedComponentText(target, target.componentId),
          }),
        }),
        linkedIssues: (threadId) =>
          linkedIssues.store.list(String(threadId)).map((entry) => entry.issue),
        onPullRequestCreated: (threadId) =>
          linkedIssuePullRequestsCreated.current?.(String(threadId)),
        onPullRequestOpened: (input) => pullRequestsOpened.current?.(input),
        githubReadTools: (input) =>
          githubReadToolSetIfEffective(githubExtensionSnapshot.read(), () =>
            githubReadToolService.createToolSet({
              windowId: input.windowId,
              thread: input.thread,
              readThread: input.readThread,
              ...agentIssueUpdates(input),
            }),
          ),
        linearReadTools: (input) =>
          linearReadToolSetIfEffective(githubExtensionSnapshot.read(), () =>
            linearReadToolService.createToolSet({
              windowId: input.windowId,
              thread: input.thread,
              readThread: input.readThread,
              ...agentIssueUpdates(input),
              readProjectLinearTarget: () => {
                const project = persistence.readProject(input.thread.projectId);
                return project?.type === THREAD_ROUTE.checkout ? project.linearTarget : undefined;
              },
            }),
          ),
        contributedTools: (input) =>
          codeToolContributors.length === 0
            ? undefined
            : combineAppManagedToolSets(
                ...codeToolContributors.map((contribute) => contribute(input)),
              ),
        serverTurnTools: (input) =>
          serverCodeToolContributors.length === 0
            ? undefined
            : combineAppManagedToolSets(
                ...serverCodeToolContributors.map((contribute) => contribute(input)),
              ),
        // The facts come from the host's own records on every call. The
        // Code runtime, the decision reader, and the mention directory are
        // declared later in this startup; a turn runs only after they exist.
        threads: ({
          windowId,
          thread,
          operationId,
          readPosture,
          readAutoApprove,
          planner,
          askPerson,
          worktreeMove,
          coordinatorScopeOrigin,
        }) =>
          checkoutThreadsToolsFor({
            windowId,
            thread,
            readPosture,
            // The turn's own level and Auto: an approval-gated turn of an
            // Auto thread runs as Auto, except a routine's turn given Ask
            // first, which keeps it.
            callerAccess: () =>
              folderAccessOfMode(
                permissionModeOf({
                  executionPolicy: readPosture(),
                  autoApprove: readAutoApprove(),
                }),
              ),
            reader: { providerInstanceId: thread.providerInstanceId, modelId: thread.modelId },
            hubReads: checkoutTurnReadsHub(windowId, thread),
            ...(coordinatorScopeOrigin === undefined ? {} : { coordinatorScopeOrigin }),
            ...(askPerson === undefined ? {} : { askApproval: askPerson }),
            ownTurn: {
              ...(operationId === undefined ? {} : { operationId }),
              ...(planner === undefined ? {} : { planner }),
              ...(worktreeMove === undefined ? {} : { worktreeMove }),
            },
          }),
        isCoordinatorThread: (threadId) => coordinatorService.isCoordinator(threadId),
        coordinatorContext: (threadId, origin) =>
          coordinatorService.turnContext(threadId, {
            holdsScope: turnHoldsCoordinatorScope(origin, turnScopeFacts),
          }),
        coordinatorScopeOriginOf: (windowId) => scopeOriginOfWindow(windowId),
        coordinatorScopeOriginOfTurn: (operationId) =>
          readCoordinatorScopeOrigin(persistence.journal, operationId),
        carryAgentMessages: (threadId) => agentMessageService.carryIntoTurn(threadId),
        confirmAgentMessagesDelivered: (messageIds) =>
          agentMessageService.confirmDelivered(messageIds),
        sideTasks: ({ windowId, thread, operationId, planner }) =>
          createSideTaskTools({
            store: sideTasks,
            threadId: String(thread.id),
            mode: THREAD_ROUTE.checkout,
            projectId: thread.projectId,
            turnId: operationId,
            suggestedBy: thread,
            uuid: randomUUID,
            clock: () => new Date().toISOString(),
            ...(planner === undefined ? {} : { planner: { port: planner, windowId } }),
            toolConstraints: thread.toolConstraints ?? [],
            profileDisplayName: thread.profileDisplayName ?? "the bound profile",
          }),
        canvas: ({ windowId, thread }) =>
          createCanvasAgentTools({
            windowId,
            mode: THREAD_ROUTE.checkout,
            thread: {
              id: String(thread.id),
              projectId: String(thread.projectId),
              providerInstanceId: thread.providerInstanceId,
              modelId: thread.modelId,
            },
            port: canvasAgentToolPort,
          }),
        recordExternalContentIngestion: (input) => externalContentIngestionStore.record(input),
        projectForge: (projectId, lookup) =>
          projectPullRequestService.projectForge(projectId, lookup !== "local"),
        gitlabMergeRequests: gitlabMergeRequestActions,
        resolvePullRequestLineNotesAuthorship: async ({ projectId, source, signal }) => {
          const pullRequestAuthor = projectPullRequestService.observedAuthor({
            projectId,
            repositoryOwner: source.repositoryOwner,
            repositoryName: source.repositoryName,
            number: source.number,
          });
          if (pullRequestAuthor === undefined) {
            return { pullRequestAuthor: undefined, viewerLogin: undefined };
          }
          const viewerLogin = await projectPullRequestService.observeViewerLogin(projectId, signal);
          return { pullRequestAuthor, viewerLogin };
        },
        outsideContentMarks: runtimeOutsideContentMarks,
        forgeChanges: runtimeForgeChanges,
        readThreadExternalContentTaint: (threadId) =>
          readThreadExternalContentTaint(persistence.connection, String(threadId)),
        // A person moves a thread into its own worktree at most once (a
        // worktree thread is refused). A thread imported from Octant may carry
        // that move from Octant and then leave Octant's worktree for one of
        // this host's own, so the latest of at most two records is the one
        // this reads.
        readThreadMove: (threadId) => {
          const envelope = persistence.journal
            .replayAggregateType({
              aggregateType: "thread.checkout",
              eventName: CHECKOUT_THREAD_MOVED_TO_WORKTREE,
              payloadPrefix: { path: "threadId", prefix: String(threadId) },
              afterSequence: 0,
              limit: 2,
            })
            .at(-1);
          if (envelope === undefined) return undefined;
          try {
            const moved = decodeThreadMovedToWorktree(envelope.payload);
            return String(moved.threadId) === String(threadId)
              ? { fromCheckoutId: moved.fromCheckoutId, toCheckoutId: moved.toCheckoutId }
              : undefined;
          } catch {
            return undefined;
          }
        },
        resolveStrict: (threadId) => resolveThreadStrict(String(threadId)),
        resolveProviderCapabilities: (thread) =>
          providerRuntimeRegistry.observedState(thread.providerInstanceId)?.capabilities,
        // A Code session hands its runtime's wake-ups to the host's schedule.
        resolveThreadWakeups: (thread) =>
          threadWakeups.service?.forSession(THREAD_ROUTE.checkout, String(thread.id)),
        outlivingSessions: outlivingCheckoutSessions,
        isRuntimeStartedTurn: (operationId) => runtimeStartedCheckoutTurns.delete(operationId),
        resolveProviderNativeSetup: (thread) =>
          sessionNativeSetup(
            {
              ...persistence,
              readStrict: (threadId) => resolveThreadStrict(threadId),
            },
            {
              providerInstanceId: thread.providerInstanceId,
              projectId: thread.projectId,
              threadId: String(thread.id),
              mode: THREAD_ROUTE.checkout,
              executionPolicy: thread.executionPolicy,
            },
          ),
        // The planner's board read and board offers resolve their designation
        // on every call through the services declared after this runtime; the closures run only once a
        // turn is live, well after startup finishes wiring them.
        planner: {
          isPlannerThread: (threadId) => codePlannerService.isPlannerThread(threadId),
          board: async (windowId, threadId) => {
            const scope = codePlannerService.boardScope(threadId);
            if (scope.status === "refused") return scope;
            const queryBoard = routeCheckoutThreadService.queryBoard;
            if (queryBoard === undefined) {
              return {
                status: "refused",
                reason: "planner-unavailable",
                message: "The Board is unavailable on this host.",
              };
            }
            // The planner reads the same server-authoritative board read-model
            // the UI queries, scoped strictly to its own Project. No GitHub
            // call happens here; cached PR facts arrive with their freshness.
            const board = await queryBoard(windowId, {
              version: 1,
              projectIds: [scope.projectId],
            });
            return { status: "ok", board };
          },
          propose: async (_windowId, threadId, draft) =>
            codePlannerService.propose(threadId, draft),
        },
        resolvePullRequestTarget: async (threadId, checkoutId) => {
          const thread = persistence.readThreadWithCheckout(threadId);
          if (thread === undefined) return undefined;
          // For a linked repository checkout in a multi-repo thread, resolve
          // GitHub identity and branch directly from that checkout's own root.
          if (checkoutId !== undefined && String(checkoutId) !== String(thread.checkoutId)) {
            const reach = threadReachesCheckout(thread, checkoutId, "git-and-review");
            if (!reach.reachable || reach.role !== "linked") return undefined;
            const linkedCheckout = persistence.readCodeCheckout(checkoutId);
            if (
              linkedCheckout === undefined ||
              linkedCheckout.availability !== "available" ||
              linkedCheckout.head.kind !== "branch"
            ) {
              return undefined;
            }
            const resolved = await roots.resolve(
              ROUTINE_HOST_SCOPE_ID,
              thread,
              linkedCheckout,
              rootProbePath,
            );
            if (resolved === undefined) return undefined;
            const observed = await gitObservationPort.observe(resolved.rootPath);
            if (observed.status !== "ready") return undefined;
            const github = resolveConnectedGitHubRepository(
              observed.remotes,
              githubAdmittedHosts.current(),
            );
            if (github === undefined) return undefined;
            const headBranch =
              observed.head.kind === "branch"
                ? observed.head.name
                : String(linkedCheckout.head.name);
            const baseRepository = `${github.owner}/${github.repository}`;
            return {
              authorization: "confirmed-delivery-target",
              host: github.host,
              baseRepository,
              baseBranch: thread.deliveryTarget.proposedBaseBranch,
              head: `${github.owner}:${headBranch}`,
            };
          }
          const allThreadLinks = pullRequestLinkService
            .listForThread(threadId)
            .filter((link) => link.forge === "github");
          let threadLinks = allThreadLinks;
          if (thread.linkedCheckouts !== undefined && thread.linkedCheckouts.length > 0) {
            const primaryCheckout = persistence.readCodeCheckout(thread.checkoutId);
            if (
              primaryCheckout === undefined ||
              primaryCheckout.availability !== "available" ||
              primaryCheckout.kind === "plain-folder"
            ) {
              return undefined;
            }
            const resolvedPrimary = await roots.resolve(
              ROUTINE_HOST_SCOPE_ID,
              thread,
              primaryCheckout,
              rootProbePath,
            );
            if (resolvedPrimary === undefined) return undefined;
            const observedPrimary = await gitObservationPort.observe(resolvedPrimary.rootPath);
            if (observedPrimary.status !== "ready") return undefined;
            const primaryGitHub = resolveConnectedGitHubRepository(
              observedPrimary.remotes,
              githubAdmittedHosts.current(),
            );
            if (primaryGitHub === undefined) return undefined;
            const expectedRepo = `${primaryGitHub.owner}/${primaryGitHub.repository}`.toLowerCase();
            threadLinks = allThreadLinks.filter(
              (link) =>
                link.host === primaryGitHub.host &&
                `${link.repositoryOwner}/${link.repositoryName}`.toLowerCase() === expectedRepo,
            );
          }
          const matchingLink =
            threadLinks.find(
              (link) =>
                link.headBranch !== undefined &&
                link.headBranch === thread.deliveryTarget.branchIntent,
            ) ?? (threadLinks.length === 1 ? threadLinks[0] : undefined);
          // Host and repository come from one source: the link, the
          // thread's delivery remote, or the Project the thread proposes.
          const target =
            matchingLink !== undefined
              ? {
                  repository: `${matchingLink.repositoryOwner}/${matchingLink.repositoryName}`,
                  host: matchingLink.host,
                }
              : await pullRequestTargetOnHost(thread);
          if (target === undefined) return undefined;
          const baseRepository = target.repository;
          const owner = matchingLink?.headOwner ?? baseRepository.split("/")[0];
          if (owner === undefined || owner.length === 0) return undefined;
          return {
            authorization: "confirmed-delivery-target",
            host: target.host,
            baseRepository,
            baseBranch: thread.deliveryTarget.proposedBaseBranch,
            head: `${owner}:${thread.deliveryTarget.branchIntent}`,
          };
        },
        standingMergeAllowance,
        projectForgeChoices: (thread) =>
          projectForgeChoicesFor(persistence.readProject(thread.projectId), () =>
            ownBranchIsShared({
              thread,
              checkoutKind: persistence.readCodeCheckout(thread.checkoutId)?.kind,
              threads: persistence.readThreadsWithCheckout(),
              runtimeWorks: persistence
                .readCheckoutRuntimeWorks(thread.id)
                .map((entry) => entry.work),
            }),
          ),
        // The switch service wakes threads through this runtime, so it is
        // built after it; a watch asked for before then is unavailable.
        pullRequestWatch: {
          watch: async (input) =>
            pullRequestWatchService === undefined
              ? { status: "unavailable", reason: "unavailable" }
              : pullRequestWatchService.watch(input),
          unwatch: async (input) =>
            pullRequestWatchService === undefined
              ? { status: "not-watching" }
              : pullRequestWatchService.unwatch(input),
        },
        // Bound like the watch: the switch service is built after this runtime.
        // Bound like the CI port: the guide service is built after this runtime.
        pullRequestGuide: {
          read: async (input) => {
            const read = await pullRequestGuideService?.readForThread(
              input.windowId,
              input.threadId,
              input.signal,
            );
            if (read === undefined) return { status: "refused", reason: "unavailable" };
            return read.status === "read"
              ? { status: "read", number: read.target.number, view: read.view }
              : read;
          },
          write: async (input) => {
            const service = pullRequestGuideService;
            if (service === undefined) return { status: "refused", reason: "unavailable" };
            const started = await service.writeForThread(
              input.windowId,
              input.threadId,
              input.confirm === undefined
                ? undefined
                : (target) => input.confirm?.({ number: target.number }) ?? Promise.resolve(false),
              input.signal,
            );
            if (started.status !== "started") return started;
            const done = await started.done;
            return done.status === "recorded"
              ? {
                  status: "written",
                  number: started.target.number,
                  headSha: started.headSha,
                  stops: done.guide.stops.length,
                }
              : done;
          },
        },
        pullRequestCi: {
          logs: async (input) =>
            pullRequestCiService === undefined
              ? { status: "unavailable", reason: "unavailable" }
              : pullRequestCiService.logs(input),
          rerun: async (input) =>
            pullRequestCiService === undefined
              ? { status: "unavailable", reason: "unavailable" }
              : pullRequestCiService.rerun(input),
        },
        pullRequestExtended: {
          read: async (input, signal) =>
            pullRequestExtendedPort === undefined
              ? { result: { error: "pull-request-unavailable" }, isError: true }
              : pullRequestExtendedPort.read(input, signal),
          list: async (input, signal) =>
            pullRequestExtendedPort === undefined
              ? { result: { error: "pull-request-unavailable" }, isError: true }
              : pullRequestExtendedPort.list(input, signal),
          review: async (input, signal) =>
            pullRequestExtendedPort === undefined
              ? { result: { error: "pull-request-unavailable" }, isError: true }
              : pullRequestExtendedPort.review(input, signal),
          respondThread: async (input, signal) =>
            pullRequestExtendedPort === undefined
              ? { result: { error: "pull-request-unavailable" }, isError: true }
              : pullRequestExtendedPort.respondThread(input, signal),
          updateExtended: async (input, signal) =>
            pullRequestExtendedPort === undefined
              ? { result: { error: "pull-request-unavailable" }, isError: true }
              : pullRequestExtendedPort.updateExtended(input, signal),
          mergeExtended: async (input, signal) =>
            pullRequestExtendedPort === undefined
              ? { result: { error: "pull-request-unavailable" }, isError: true }
              : pullRequestExtendedPort.mergeExtended(input, signal),
          link: async (input, signal) =>
            pullRequestExtendedPort === undefined
              ? { result: { error: "pull-request-unavailable" }, isError: true }
              : pullRequestExtendedPort.link(input, signal),
          unlink: async (input, signal) =>
            pullRequestExtendedPort === undefined
              ? { result: { error: "pull-request-unavailable" }, isError: true }
              : pullRequestExtendedPort.unlink(input, signal),
          listLinked: async (input, signal) =>
            pullRequestExtendedPort === undefined
              ? { result: { error: "pull-request-unavailable" }, isError: true }
              : pullRequestExtendedPort.listLinked(input, signal),
          watchExtended: async (input, signal) =>
            pullRequestExtendedPort?.watchExtended?.(input, signal) ?? {
              result: { error: "pull-request-watch-unavailable" },
              isError: true,
            },
          unwatchExtended: async (input, signal) =>
            pullRequestExtendedPort?.unwatchExtended?.(input, signal) ?? {
              result: { error: "pull-request-watch-unavailable" },
              isError: true,
            },
          readGuide: async (input, signal) =>
            pullRequestExtendedPort?.readGuide === undefined
              ? { result: { error: "pull-request-guide-unavailable" }, isError: true }
              : pullRequestExtendedPort.readGuide(input, signal),
          writeGuides: async (input, signal) =>
            pullRequestExtendedPort?.writeGuides === undefined
              ? { result: { error: "pull-request-guide-unavailable" }, isError: true }
              : pullRequestExtendedPort.writeGuides(input, signal),
        },
        reviewFiles: {
          resolve: (input) => {
            const reference = persistence.readCodeFileReference(input.fileId);
            if (
              reference === undefined ||
              reference.id !== stableCodeFileId(input.threadId, input.checkoutId, input.path) ||
              reference.threadId !== input.threadId ||
              reference.checkoutId !== input.checkoutId ||
              reference.digest !== input.digest
            ) {
              return undefined;
            }
            return {
              threadId: input.threadId,
              checkoutId: input.checkoutId,
              path: input.path,
              digest: input.digest,
            };
          },
        },
        evidence: {
          put: (content, metadata) => codeEvidence.put(content, metadata),
          read: async (reference) => codeEvidence.read(reference),
          readNow: (reference) => codeEvidence.read(reference),
        },
        actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
        clock: () => new Date().toISOString(),
        uuid: randomUUID,
        approvalStore: codeApprovalStore,
        githubAccounts: deps.projectGithubAccounts,
        githubProviderChannels: (kind) =>
          providerOwnChannelsFromSettings(
            persistence.readShellSettings()?.settings ?? defaultShellSettings(),
            kind,
          ),
        sessionAuthority: codeSessionAuthority,
        ...(options.ghExecutable === undefined ? {} : { ghExecutable: options.ghExecutable }),
        forgeRouter,
      });
    }
    // The switch service is built later from what the Code service exposes, so
    // a row reads it through this late binding; until then no row waits.
    let threadsWaitingSince: (() => ReadonlyMap<string, string>) | undefined;
    // What a coordinator's workers asked and nobody has answered yet: how a
    // worker reads, Needs you and the coordinator below all read it from here.
    const escalationsBeingAnswered = new Set<string>();
    const coordinatorEscalations = createCoordinatorEscalationJournal({
      journal: persistence.journal,
      connection: persistence.connection,
      clock: () => new Date().toISOString(),
      redact: (text) => redactSecretsAndPrivateKeys(redactHostSecrets(text)),
    });
    // Built before the Code service, which asks it whether a thread still has
    // approved work waiting before the host settles that thread by itself.
    const coordinatorStagedStarts = createCoordinatorStagedStartJournal({
      journal: persistence.journal,
      connection: persistence.connection,
      clock: () => new Date().toISOString(),
      redact: (text) => redactSecretsAndPrivateKeys(redactHostSecrets(text)),
    });
    const turnScopeFacts: TurnScopeFacts = {
      registeredWindowIds: () => deps.windowAuthorityStore.listWindowIds(),
      isPairedDeviceScope: deps.isPairedDeviceScope,
      isRestrictedDeviceScope: deps.isRestrictedDeviceScope,
    };
    const scopeOriginOfWindow = (windowId: WindowId) =>
      coordinatorScopeOriginOf(windowId, turnScopeFacts);
    const scopeOriginStands = (origin: CoordinatorScopeOrigin) =>
      turnHoldsCoordinatorScope(origin, turnScopeFacts);
    const coordinatorScopeOrigins = createCoordinatorScopeOrigins(persistence);
    const { checkoutCompletedThreadSource, checkoutInactiveThreadSource, checkoutThreadService } =
      buildCheckoutThreadService(
        codeOperationRuntime,
        (threadIds) =>
          deps.threadsWaitingSince?.(threadIds) ?? threadsWaitingSince?.() ?? new Map(),
        (threadId) => escalationWait(coordinatorEscalations.openFor(threadId)),
        (threadId) => coordinatorService.startsStanding(threadId),
        (windowId, coordinator, change) =>
          coordinatorService.planChange({
            coordinator,
            change,
            canRead: (projectId) =>
              canAccessCheckoutProject(windowId, projectId) ||
              personReadsScopedWorker(windowId, projectId),
          }),
        ({ threadId, work, windowId, named }) =>
          coordinatorScopeOrigins.record(
            threadId,
            work,
            scopeOriginUnder(windowId, named, scopeOriginOfWindow),
          ),
        (coordinator, thread) => coordinatorService.directionRefusal(coordinator, thread),
        deps.threadsWithAgentsAtWork,
      );
    builtCheckoutThreadService =
      checkoutThreadService instanceof CheckoutThreadService ? checkoutThreadService : undefined;
    yield* Effect.promise(() => codeOperationRuntime?.reconcile?.() ?? Promise.resolve());
    // A push or pull request step a restart left unknown is settled by looking
    // at the remote now, as the host, rather than when a person next opens
    // that thread's Git or pull request tab. Persistence has already marked
    // such steps ambiguous; the look runs in the background so a slow or
    // unreachable remote never holds start-up, and stops with the server.
    const unconfirmedStepLook = beginUnconfirmedStepSettlement(
      codeOperationRuntime,
      ROUTINE_HOST_SCOPE_ID,
    );
    yield* Effect.addFinalizer(() => Effect.promise(() => unconfirmedStepLook.stop()));
    // Checkout threads already have an inline question surface; the same question
    // shows there so the answer can come from the thread itself.
    onHarnessQuestionAsked(({ threadId, mode, question }) => {
      if (mode !== THREAD_ROUTE.checkout || question.source !== undefined) return;
      codeOperationRuntime?.raiseHarnessQuestion?.({
        threadId,
        questionId: String(question.id),
        prompt: question.prompt,
        ...(question.questionnaire === undefined ? {} : { questionnaire: question.questionnaire }),
        options: question.options,
      });
    });
    // Settled anywhere (another surface, expiry, cancellation): the inline
    // copy goes too, so Code never lists or accepts an answer to it.
    // Recovery settles its orphaned turns before a continuation can be queued.
    onHarnessRecoveryLifted(({ threadId, mode, operationId }) => {
      if (mode !== THREAD_ROUTE.checkout) return;
      if (operationId === undefined) codeOperationRuntime?.settleCutOffTurns?.(threadId);
      else
        void codeOperationRuntime
          ?.settleCutOffOperation?.(threadId, operationId)
          .catch(() => undefined);
    });
    onHarnessQuestionSettled((input) => codeOperationRuntime?.withdrawHarnessQuestion?.(input));
    // What GitLab's authority reads about an agent thread before it writes,
    // as the tool read it: the thread as its turn's window holds it, at the
    // posture its turn runs at, the Project's comment choice, and the
    // outside-content mark, which adds an ask only under Strict.
    bindGitlabAgentStanding(async (threadId, windowId) => {
      const stored = persistence.readThreadWithCheckout(threadId);
      if (stored === undefined) return undefined;
      const session = codeSessionAuthority.effectiveThread(windowId, stored);
      const thread = codeOperationRuntime?.threadWithActiveTurnPosture?.(session) ?? session;
      return {
        projectId: thread.projectId,
        headBranch: thread.deliveryTarget.branchIntent,
        onServer: serverProjectStore.codeProject(String(thread.projectId)) !== undefined,
        posture: thread.executionPolicy,
        projectAllowsComments:
          projectForgeChoicesFor(persistence.readProject(thread.projectId)).comments === true,
        readOutsideContent:
          readThreadExternalContentTaint(persistence.connection, String(threadId))
            .externalContentIngested !== false && resolveThreadStrict(String(threadId)),
      };
    });
    const baseRouteCheckoutThreadService: CheckoutThreadRouteService =
      codeOperationRuntime === undefined
        ? checkoutThreadService
        : withCodeOperationRuntime(checkoutThreadService, codeOperationRuntime);
    // A finished checkout turn that closed with an ask, read back from the journal
    // so the board and every attention surface agree after a restart.
    const checkoutTurnDecisions = new CheckoutTurnDecisions({
      threads: async (windowId) =>
        (await baseRouteCheckoutThreadService.navigation(windowId)).threads,
      admitsTurn: async (windowId, thread) =>
        (await codeOperationRuntime?.admitsTurn?.(windowId, thread)) === true,
      admitsTurnOnceOpened: async (windowId, thread) =>
        (await codeOperationRuntime?.admitsTurn?.(windowId, thread, "browsed")) === true,
      rewoundTurnIds: (threadId) => codeBoardEventStore.rewoundTurnIds(threadId),
      runtimeWorks: (threadId) => persistence.readCheckoutRuntimeWorks(threadId),
      replay: (input) => {
        try {
          const replay = codeBoardEventStore.replay({
            ...input,
            limit: MAX_CODE_OPERATION_REPLAY_LIMIT,
          });
          return replay.status === "ok" ? replay.frames : undefined;
        } catch {
          return undefined;
        }
      },
      readEvidence: (reference) => codeEvidence.read(reference),
    });
    /** Whether a thread between turns waits for the person: a turn's decision, or a request it raised. */
    const codeAwaitsPersonsAnswer = (
      thread: ThreadWithCheckout,
      works?: Parameters<typeof checkoutTurnDecisions.forThread>[1],
    ): boolean =>
      escalationWait(coordinatorEscalations.openFor(String(thread.id)))?.on === "person" ||
      checkoutTurnDecisions.forThread(thread, works) !== undefined;
    /** The rows of the workers' requests this window may answer. */
    const listCodeWorkerRequests = (
      windowId: WindowId,
      onUnopened?: Parameters<typeof listEscalationsForWindow>[2],
    ) =>
      listEscalationsForWindow(
        {
          waiting: () => coordinatorService.escalationsForPerson(),
          threads: async (id) => (await baseRouteCheckoutThreadService.navigation(id)).threads,
          admitsTurn: async (id, thread) =>
            (await codeOperationRuntime?.admitsTurn?.(id, thread)) === true,
          admitsTurnOnceOpened: async (id, thread) =>
            (await codeOperationRuntime?.admitsTurn?.(id, thread, "browsed")) === true,
        },
        windowId,
        onUnopened,
      );
    // Reuse journaled Git and PR observations and the checkout identity.
    // Listing threads must not scan worktrees or contact a forge. The runtime
    // supplies activity separately, even when no observations exist.
    const metadataFor = (histories?: ReturnType<typeof codeBoardEventStore.summariesForThreads>) =>
      new CheckoutThreadMetadataService({
        history: {
          read: (threadId) =>
            histories?.get(String(threadId)) ?? codeBoardEventStore.summaryForThread(threadId),
        },
        pullRequestLinks: pullRequestLinkService,
      });
    const checkoutThreadMetadataService = metadataFor();
    // Puts a checkout thread away once its pull request merged, read from the same
    // cached projection the board shows. Only the in-process service can act
    // as the host; an injected route service is a test double and gets none.
    const hostCheckoutThreadService = builtCheckoutThreadService;
    // Whether a cached pull request row is what this thread delivers.
    const deliveredBy =
      (thread: ThreadWithCheckout) =>
      (
        pullRequest: Parameters<
          Parameters<typeof projectPullRequestService.mergedPullRequestsForThread>[1]
        >[0],
      ) =>
        threadDeliversPullRequest({
          thread,
          own: ownPullRequestsFromHistory(codeBoardEventStore.summaryForThread(thread.id)),
          pullRequest,
          sameRepository: (projectId, left, right) =>
            pullRequestLinkService.areSameRepository(projectId, left, right),
        });
    const mergedThreadPutAway =
      hostCheckoutThreadService === undefined
        ? undefined
        : new MergedThreadPutAway({
            threads: () =>
              readPullRequestSettleCandidates(
                persistence.connection,
                projectPullRequestService.cachedSettleThreadIds(),
              ),
            readThread: (threadId) => persistence.readThreadWithCheckout(decodeThreadId(threadId)),
            projectExists: (projectId) => persistence.readProject(projectId) !== undefined,
            metadata: checkoutThreadMetadataService,
            cachedMerges: (thread) =>
              projectPullRequestService.mergedPullRequestsForThread(
                String(thread.id),
                deliveredBy(thread),
              ),
            cachedClosed: (thread) =>
              projectPullRequestService.closedPullRequestsForThread(
                String(thread.id),
                deliveredBy(thread),
              ),
            deliversOpenPullRequest: (thread) =>
              projectPullRequestService.openPullRequestsForThread(
                String(thread.id),
                deliveredBy(thread),
              ).length > 0,
            decisionPending: (thread) => checkoutTurnDecisions.forThread(thread) !== undefined,
            samePullRequest: (projectId, left, right) => {
              if (left.number !== right.number) return false;
              const leftRepository = splitRepositoryName(left.baseRepository);
              const rightRepository = splitRepositoryName(right.baseRepository);
              return leftRepository !== undefined && rightRepository !== undefined
                ? pullRequestLinkService.areSameRepository(
                    projectId,
                    leftRepository,
                    rightRepository,
                  )
                : left.baseRepository === right.baseRepository;
            },
            putAway: (threadId, merges, samePullRequest) =>
              hostCheckoutThreadService.putAwayMergedThread(threadId, merges, samePullRequest),
            rules: () => {
              const rules = effectiveThreadSettleRules(
                persistence.readShellSettings()?.settings ?? defaultShellSettings(),
              );
              return { merge: rules.merge, closed: rules.closed };
            },
          });
    // Persistent Code follow-up. Follow-up is a durable user
    // obligation independent of unread and runtime status; it reuses the
    // mode-neutral `thread-follow-up` aggregate so a single normalized model
    // spans Chat, Work, and Code.
    const codeFollowUpService = new CodeFollowUpService({
      persistence,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    // Keeps the issues linked to checkout threads current when their Project asks,
    // and offers Merge when ready on a linked thread's open pull request. It
    // reads the same cached pull-request evidence the board shows; GitHub and
    // Linear are written only through the tracker port.
    const linkedIssueWriteBack =
      hostCheckoutThreadService === undefined
        ? undefined
        : new LinkedIssueWriteBack({
            writes: linkedIssues.writes,
            linked: (threadId) => linkedIssues.store.list(threadId),
            threads: () => readCheckoutThreadsWithIssueHistory(persistence.connection),
            readThread: (threadId) => persistence.readThreadWithCheckout(decodeThreadId(threadId)),
            keepCurrent: (projectId) => {
              const project = persistence.readProject(projectId);
              return (
                project?.type === THREAD_ROUTE.checkout && project.keepLinkedIssuesCurrent === true
              );
            },
            pullRequest: async (thread) => {
              const view = await checkoutThreadMetadataService.project([
                {
                  thread,
                  projectProjectionPresent: persistence.readProject(thread.projectId) !== undefined,
                },
              ]);
              const linked = view.threads[0]?.linkedPullRequest;
              return linked?.kind === "linked" && linked.matchesDeliveryBranch
                ? {
                    state: linked.state,
                    url: linked.url,
                    number: linked.number,
                    baseRepository: linked.baseRepository,
                  }
                : undefined;
            },
            mergedPullRequest: async (thread) => {
              const own = ownPullRequestsFromHistory(
                codeBoardEventStore.summaryForThread(thread.id),
              );
              const [merged] = projectPullRequestService.mergedPullRequestsForThread(
                String(thread.id),
                (pullRequest) =>
                  threadDeliversPullRequest({
                    thread,
                    own,
                    pullRequest,
                    sameRepository: (projectId, left, right) =>
                      pullRequestLinkService.areSameRepository(projectId, left, right),
                  }),
              );
              return merged === undefined
                ? undefined
                : {
                    state: "merged",
                    url: `https://${merged.host}/${merged.baseRepository}/pull/${String(merged.number)}`,
                    number: merged.number,
                    baseRepository: merged.baseRepository,
                  };
            },
            offer: async (threadId, ref, line) => {
              const previous = codeFollowUpService.read(decodeThreadId(threadId)).followUp;
              const lines =
                previous?.state === "open" && previous.origin === "automatic"
                  ? previous.reason.split("\n")
                  : [];
              if (pullRequestHandoffHasNotice(lines, ref)) return true;
              return await tellLinkedThread(threadId, ref, line);
            },
            tell: (threadId, key, line) => tellLinkedThread(threadId, key, line),
          });
    /**
     * Adds one keyed line to the thread's Pull request updates follow-up.
     * Answers false, writing nothing, while the person's own follow-up is
     * open: replacing it would drop the reminder they set before they did it.
     */
    async function tellLinkedThread(threadId: string, key: string, line: string): Promise<boolean> {
      const id = decodeThreadId(threadId);
      const previous = codeFollowUpService.read(id).followUp;
      // Said once is enough, even after the person dismissed it.
      if (previous?.reason.split("\n").includes(line) === true) return true;
      if (previous?.state === "open" && previous.origin !== "automatic") return false;
      const reason = withPullRequestHandoffLine(
        previous?.state === "open" && previous.origin === "automatic" ? previous.reason : undefined,
        key,
        line,
      );
      if (reason === undefined) return true;
      await codeFollowUpService.observeTrigger({
        threadId: id,
        sourceEventId: randomUUID(),
        sourceSequence:
          Math.max(previous?.triggerSequence ?? 0, previous?.acknowledgedThroughSequence ?? 0) + 1,
        reason,
        origin: "automatic",
        triggeredAt: new Date().toISOString(),
      });
      return true;
    }
    if (linkedIssueWriteBack !== undefined) {
      linkedIssueTurnStarts.current = (threadId) =>
        void linkedIssueWriteBack.onTurnStarted(threadId).catch(() => undefined);
      linkedIssuePullRequestsCreated.current = (threadId) =>
        void linkedIssueWriteBack.onPullRequestCreated(threadId).catch(() => undefined);
    }
    // The Project planner: one designated checkout thread per checkout Project that
    // may read the Project's board and propose work. A confirmed proposal
    // creates its thread through the ordinary creation command path below;
    // the planner has no creation authority of its own. Only the host's own
    // CheckoutThreadService takes the host-only mark a thread confirmed from a marked
    // planner starts with; a route service a host was given instead has no
    // such input, so a confirm that needs the mark is refused there rather
    // than creating the thread unmarked.
    const codePlannerService = new CodePlannerService({
      persistence,
      coordinatorsPerProject: () =>
        (persistence.readShellSettings()?.settings ?? defaultShellSettings())
          .coordinatorsPerProject,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      canAccessProject: canAccessCheckoutProject,
      createThread: createPlannerThreadCreation(() => checkoutThreadService),
      isMarkedWithOutsideContent: (threadId) =>
        readThreadExternalContentTaint(persistence.connection, threadId).externalContentIngested,
      // Use Builder instead re-runs the coordinator's model choice; the
      // coordinator service is wired just below.
      rechooseAsBuilder: (coordinatorThreadId, filters, destinationId) =>
        coordinatorService.rechooseAsBuilder(coordinatorThreadId, filters, destinationId),
      approvedCreation: (input) => coordinatorService.approvedCreation(input),
      proposalInScope: (proposal) => coordinatorService.proposalInScope(proposal),
      approvalBlocked: (proposal) => coordinatorService.approvalBlocked(proposal),
      refusingProviderRule: (proposal, model) =>
        coordinatorService.refusingProviderRule(proposal, model),
      approvalHoldReason: (proposal) => coordinatorService.approvalHoldReason(proposal),
      hostWindowId: ROUTINE_HOST_SCOPE_ID,
      approvedWorkerMade: (proposal, workerId, sending) =>
        coordinatorService.approvedWorkerMade(proposal, workerId, sending),
      startApprovedWorker: (proposal, workerId, approvedFrom) =>
        coordinatorService.startApprovedWorker(proposal, workerId, approvedFrom),
      prerequisiteInReach: (coordinatorThreadId, workerThreadId) =>
        coordinatorService.prerequisiteInReach(coordinatorThreadId, workerThreadId),
      validateProposalForHost: (input) => coordinatorService.validateProposalForHost(input),
      queueStagedProposal: (input) => coordinatorService.queueApprovedProposalStart(input),
      cancelQueuedProposalStart: (proposal) =>
        coordinatorService.cancelQueuedProposalStart(proposal),
    });
    // Merge when ready, Auto-fix, and coordinator done-when checks. The forge
    // calls run through the host's own `gh`; with none installed every check
    // answers unavailable.
    const pullRequestSwitchForge: ForgePullRequestSwitchPort | undefined =
      forgeRouter.githubAvailable ? forgeRouter.switches : undefined;
    const coordinatorDoneWhenAbort = new AbortController();
    const doneWhenSignal = () =>
      AbortSignal.any([coordinatorDoneWhenAbort.signal, AbortSignal.timeout(15_000)]);
    const checkoutProbePath = decodeCodeRelativePath("package.json");
    const pullRequestMergeObserver = createThreadPullRequestMergeObserver({
      gitlab: gitlabMergeRequestActions,
      enabled: (mode, forge, projectId) =>
        (forge === "gitlab" ||
          !projectPullRequestService.connectionRevoked(
            undefined,
            mode === THREAD_ROUTE.checkout ? projectId : undefined,
          )) &&
        enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
          mode,
        ),
      readWork: (id) => deps.folderThreadProjection.read(id),
      readCode: (id) => persistence.readThreadWithCheckout(id),
      readProject: (id) => persistence.readProject(id),
      folderIdentity: physicalDirectoryIdentity,
      checkoutRoot: async (thread, signal) => {
        const checkout = persistence.readCodeCheckout(thread.checkoutId);
        if (
          !checkout ||
          checkout.repositoryId !== thread.repositoryId ||
          checkout.availability !== "available" ||
          checkout.kind === "plain-folder" ||
          checkout.kind === "remote-root"
        )
          return undefined;
        return (
          await roots.resolve(ROUTINE_HOST_SCOPE_ID, thread, checkout, checkoutProbePath, signal)
        )?.rootPath;
      },
      remotes: (root, signal) => gitObservationPort.observeRemotes(root, signal),
      admittedHosts: () => githubAdmittedHosts.current(),
      source: deps.pullRequestMergeSource,
      signal: doneWhenSignal,
    });
    // Coordinator threads and message wakes (docs/design/coordinator-threads.md):
    // a worker is created through the ordinary Code command path and started,
    // like a wake turn, as an agent-initiated host turn under the routine host
    // scope, so every approval it raises waits for a person.
    const coordinatorWakes = createCoordinatorWakeJournal({
      journal: persistence.journal,
      connection: persistence.connection,
      clock: () => new Date().toISOString(),
    });
    const coordinatorService = new CoordinatorService({
      stagedStarts: coordinatorStagedStarts,
      escalations: coordinatorEscalations,
      autoReviewWindowId: ROUTINE_HOST_SCOPE_ID,
      hostDispatchWindowId: ROUTINE_HOST_SCOPE_ID,
      queuedMessages: (threadId) =>
        readQueuedMessages(
          persistence.connection,
          decodeThreadMessageQueueScope({ mode: THREAD_ROUTE.checkout, threadId }),
        ),
      queuedMessageReached: (messageId) => queuedMessageReached(persistence.connection, messageId),
      onAnswerMoved: () => machineChangeFeed.publish([THREAD_NAVIGATION_TOPIC.checkout]),
      turnOnRecord: (threadId) =>
        codeBoardEventStore.conversation({
          threadId: decodeThreadId(threadId),
          afterCursor: 0,
          limit: 1,
          includeRewound: true,
        }).turns.length > 0,
      scopeOriginOfTurn: (operationId) =>
        readCoordinatorScopeOrigin(persistence.journal, operationId),
      turnBegan: (operationId) => {
        const turn = readCodeProviderTurnQuietFacts(persistence.journal, operationId);
        return turn?.startedAt === undefined
          ? undefined
          : { at: turn.startedAt, byPerson: turn.sender === undefined };
      },
      scopeOriginOfWindow,
      scopeOriginStands,
      scopeOrigins: coordinatorScopeOrigins,
      sendEscalationMessage: async ({ fromThreadId, toThreadId, text, scopeOrigin }) => {
        const outcomes = await agentMessageService.send({
          senderThreadId: fromThreadId as never,
          recipients: [{ threadId: toThreadId as never }],
          body: text,
          coordinatorScopeOrigin: scopeOrigin,
        });
        const first = outcomes[0];
        if (first?.status === "sent") return { status: "sent" as const };
        return {
          status: "refused" as const,
          ...(first?.status === "refused" ? { reason: first.reason } : {}),
          message:
            first?.message ?? "The escalation message could not be delivered to the coordinator.",
        };
      },
      linkedWorkers: () => deps.hostSiblingThreadsSlot?.currentRemoteActions()?.linkedWorkers,
      isProjectConversation: (thread) =>
        projectConversationId(persistence.journal, thread.projectId) === thread.id,
      messageWakeDefaults: () => {
        const settings = persistence.readShellSettings()?.settings ?? defaultShellSettings();
        return { wakesPerHour: settings.messageWakesPerHour, rounds: settings.messageWakeRounds };
      },
      readThread: (threadId) => persistence.readThreadWithCheckout(decodeThreadId(threadId)),
      readThreads: persistence.readCheckoutCoordinatorThreads,
      readProjectThreads: (projectId) =>
        persistence
          .readThreadsWithCheckout()
          .filter(
            (thread) =>
              String(thread.projectId) === String(projectId) && thread.lifecycle !== "archived",
          ),
      threadEvidence: (threads) => {
        const ids = threads.map((thread) => thread.id);
        let summaries: ReturnType<typeof codeBoardEventStore.summariesForThreads> | undefined;
        try {
          summaries = codeBoardEventStore.summariesForThreads(ids);
        } catch {
          return new Map();
        }
        const facts = new Map<
          string,
          NonNullable<ReturnType<typeof checkoutThreadMetadataService.coordinatorEvidence>>
        >();
        for (const thread of threads) {
          const item = checkoutThreadMetadataService.coordinatorEvidence(
            thread,
            (id) => summaries.get(String(id)) ?? codeBoardEventStore.summaryForThread(id),
          );
          if (item !== undefined) facts.set(String(thread.id), item);
        }
        return facts;
      },
      workerCommittedAhead: async (worker) => {
        try {
          const checkout = persistence.readCodeCheckout(worker.checkoutId);
          if (
            checkout === undefined ||
            checkout.availability !== "available" ||
            checkout.kind === "plain-folder"
          ) {
            return undefined;
          }
          const resolved = await roots.resolve(
            ROUTINE_HOST_SCOPE_ID,
            worker,
            checkout,
            decodeCodeRelativePath("package.json"),
          );
          if (resolved === undefined) return undefined;
          const baseCandidates: string[] = [];
          if (checkout.kind === "managed-worktree") {
            const receipt = await deps.managedWorktreeReceipts
              .load(String(checkout.ownershipReceiptId))
              .catch(() => undefined);
            if (receipt?.expectedHead !== undefined) {
              baseCandidates.push(receipt.expectedHead);
            }
          }
          const remote = worker.deliveryTarget.remoteName;
          const baseBranch = worker.deliveryTarget.proposedBaseBranch;
          if (remote !== undefined && baseBranch !== undefined) {
            baseCandidates.push(`refs/remotes/${remote}/${baseBranch}`);
          }
          if (baseBranch !== undefined) {
            baseCandidates.push(`refs/heads/${baseBranch}`);
          }
          for (const baseRef of baseCandidates) {
            const comparison = await gitObservationPort.compareBranch({
              checkoutRoot: resolved.rootPath,
              baseRef,
              headRef: "HEAD",
            });
            if (comparison.status === "ready" && comparison.base !== undefined) {
              return comparison.ahead;
            }
          }
          return undefined;
        } catch {
          return undefined;
        }
      },
      readProject: (projectId) => persistence.readProject(projectId),
      isModelAllowed: (project, model) =>
        project.type !== THREAD_ROUTE.text &&
        deps.isProjectPolicyTargetAllowed(project, model.providerInstanceId, model.modelId),
      readSettings: () => persistence.readCheckoutSettings()?.settings,
      readReviewFlows: () => reviewFlows.document(),
      isDesignatedPlanner: (threadId) =>
        codePlannerService.isPlannerThread(decodeThreadId(threadId)),
      isMarked: (threadId) =>
        readThreadExternalContentTaint(persistence.connection, threadId).externalContentIngested,
      isStrict: (threadId) => resolveThreadStrict(threadId),
      threadActivity: (threadId) => {
        const id = decodeThreadId(threadId);
        const works = persistence.readCheckoutRuntimeWorks(id);
        const latestTurn = latestProviderTurn(works);
        const latest = latestTurn?.work;
        const thread = persistence.readThreadWithCheckout(id);
        const state =
          thread === undefined || thread.completedAt !== undefined
            ? undefined
            : checkoutSiblingThreadState(thread, {
                runtimeWorks: () => works,
                turnAwaitsPerson: (id) =>
                  codeOperationRuntime?.turnAwaitsPerson?.(String(id)) === true ||
                  threadAwaitsHarnessApproval(String(id)),
                decisionPending: (candidate) =>
                  checkoutTurnDecisions.forThread(candidate, works) !== undefined,
              }).state;
        return {
          state,
          latestTurn:
            latestTurn === undefined
              ? undefined
              : {
                  id: latestTurn.work.id,
                  failed: latestTurn.work.state === "failed",
                  sequence: latestTurn.firstSequence,
                  running: latestTurn.work.state === "running",
                  stopped: latestTurn.work.state === "interrupted",
                  parked:
                    thread !== undefined &&
                    checkoutTurnParked(persistence, thread, {
                      id: String(latestTurn.work.id),
                      state: latestTurn.work.state,
                    }),
                },
          latestVisibleTurn: () => {
            if (!latest) return undefined;
            const removed = codeBoardEventStore.rewoundTurnIds(id);
            const visible = removed.has(String(latest.id))
              ? latestProviderTurn(works.filter(({ work }) => !removed.has(String(work.id))))?.work
              : latest;
            return visible && { id: visible.id, failed: visible.state === "failed" };
          },
        };
      },
      providerKnown: (providerInstanceId) =>
        persistence
          .readProviderInstances()
          .some((instance) => String(instance.id) === providerInstanceId),
      providerModels: () =>
        offeredProviderModels(
          persistence.readProviderInstances(),
          (instanceId) => providerRuntimeRegistry.observedState(instanceId),
          (instance) => harnessOffRefusal(persistence, instance),
        ),
      readModelOptions: (providerInstanceId, modelId) => {
        try {
          return providerRuntimeRegistry
            .observedState(decodeProviderInstanceId(providerInstanceId))
            ?.models.find((model) => String(model.id) === modelId)?.options;
        } catch {
          return undefined;
        }
      },
      // Workers choose their model from the person's roles: Settings, with
      // the Project's own choice per role on top.
      readRoles: (projectId) => ({
        host: deps.nativeHarnessRoutingStore.host().configuration,
        project: deps.nativeHarnessRoutingStore.projectOverride(projectId)?.configuration,
      }),
      candidateFacts: (project, candidate) =>
        coordinatorCandidateFacts(
          {
            readProviderInstance: (id) => persistence.readProviderInstance(id),
            runsThreads: (instance) => accountRunsThreads(persistence, instance),
            observedState: (id) => providerRuntimeRegistry.observedState(id),
            catalogModel: (providerInstanceId, modelId) =>
              persistence
                .readProviderCatalog?.(providerInstanceId)
                ?.models.find((model) => String(model.id) === modelId),
            isTargetAllowed: (target, providerInstanceId, modelId) =>
              deps.isProjectPolicyTargetAllowed(target, providerInstanceId, modelId),
            availability: (providerInstanceId) =>
              deps.providerAvailabilityMarks.read(providerInstanceId),
            usageReading: (providerInstanceId) =>
              usageLimitFromReading(
                deps.providerUsageLimitsService
                  .snapshot()
                  .entries.find((entry) => String(entry.providerInstanceId) === providerInstanceId),
                Date.now(),
              ),
          },
          project,
          candidate,
        ),
      ...(imageDescriber === undefined
        ? {}
        : {
            seesImagesAvailable: (project) =>
              imageDescriber.available({ projectId: project.id, threadModel: "The builder" })
                .kind === "available",
          }),
      markProviderDown: (providerInstanceId) =>
        deps.providerAvailabilityMarks.markDown(providerInstanceId),
      playbooks: {
        liveRunsOf: (threadId) => deps.playbookService.liveRunsOf(threadId),
        playbookCount: (projectId) => deps.playbookService.playbooksOf(projectId).length,
        changedThreads: () => deps.playbookService.changedThreads(),
        settleChanged: (threadId) => deps.playbookService.settleChanged(threadId),
        changeOrigin: (threadId) => deps.playbookService.changeOrigin(threadId),
      },
      // The host moves a worker whose first request failed before any work as
      // the host, like the usage-limit hand-off, never as the person.
      moveWorkerToModel: async (worker, model, choice, approvedBy, back) => {
        if (!(checkoutThreadService instanceof CheckoutThreadService)) return "refused";
        const moved = await checkoutThreadService.execute(
          ROUTINE_HOST_SCOPE_ID,
          {
            kind: THREAD_COMMAND.checkout.changeProvider,
            threadId: worker.id,
            expectedVersion: worker.version,
            providerInstanceId: model.providerInstanceId,
            modelId: model.modelId,
            // A worker that goes back takes the options it had there.
            ...(back?.modelOptionValues === undefined
              ? {}
              : { modelOptionValues: back.modelOptionValues }),
          },
          undefined,
          {
            // A move a person approved is theirs on the record. Any other is
            // the host's own.
            actor: approvedBy ?? { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
            coordinatorChoice: choice,
            ...(back === undefined ? {} : { returnsToPreviousModel: true as const }),
          },
        );
        return moved.kind === "thread-updated" ? "moved" : "refused";
      },
      firstTurnFailedBeforeWork: (workerId, operationId) => {
        const threadId = decodeThreadId(workerId);
        const works = persistence.readCheckoutRuntimeWorks(threadId);
        // Any other work (a file, a terminal, a test) is work done; earlier
        // provider turns are the first requests the host already moved past.
        if (
          works.length === 0 ||
          works.some(({ work }) => work.kind !== "provider-turn" || work.state !== "failed") ||
          String(works.at(-1)?.work.id) !== operationId
        )
          return false;
        const recovered = codeBoardEventStore.providerSessionForThread(
          threadId,
          decodeCodeOperationId(operationId),
        );
        // Only the session this turn opened, and only when its own request
        // failed for availability before any text or tool call.
        return (
          recovered.status === "ok" &&
          recovered.session !== undefined &&
          String(recovered.sessionOperationId) === operationId &&
          deps.providerAvailabilityMarks.failedBeforeOutput(String(recovered.session.sessionId))
        );
      },
      executeCode: async (windowId, command, executionContext) => {
        if (!(checkoutThreadService instanceof CheckoutThreadService)) {
          throw new Error("Coordinators need the host's own Code service.");
        }
        return await checkoutThreadService.execute(windowId, command, undefined, executionContext);
      },
      startHostTurn: async (threadId, prompt, sender, scopeOrigin) => {
        const thread = persistence.readThreadWithCheckout(threadId);
        if (
          thread === undefined ||
          baseRouteCheckoutThreadService.stageEvidence === undefined ||
          baseRouteCheckoutThreadService.executeOperation === undefined
        ) {
          return { status: "refused", message: "Turns are unavailable on this host." };
        }
        const staged = await baseRouteCheckoutThreadService.stageEvidence(
          ROUTINE_HOST_SCOPE_ID,
          threadId,
          prompt,
        );
        const operationId = randomUUID();
        const result = await baseRouteCheckoutThreadService.executeOperation(
          ROUTINE_HOST_SCOPE_ID,
          {
            kind: "start-provider-turn",
            operationId: decodeCodeOperationId(operationId),
            threadId,
            checkoutId: thread.checkoutId,
            sessionId: decodeProviderSessionId(randomUUID()),
            prompt: staged,
          },
          {
            coordinatorHostTurn: true,
            sender,
            coordinatorScopeOrigin: scopeOrigin,
          },
        );
        return result.kind === "provider-turn-state" &&
          (result.state === "running" || result.state === "waiting" || result.state === "completed")
          ? { status: "started", operationId }
          : {
              status: "refused",
              message:
                result.kind === "provider-turn-state" && result.failure !== undefined
                  ? result.failure.message
                  : "The turn was not admitted.",
            };
      },
      readAssignmentProposal: (id) => codePlannerService.assignmentProposal(id),
      holdProposal: (proposalId, reason, actor) =>
        codePlannerService.holdForReview(proposalId, reason, actor),
      inUnit: (body) => persistence.journal.transaction(body),
      recoverApproval: (proposalId) => codePlannerService.recoverApproval(proposalId),
      unsettledApprovals: () => readUnsettledApprovalIds(persistence.connection),
      coordinatorEndedSinceApproval: (proposalId) =>
        readCoordinatorEndedSinceApproval(persistence.connection, proposalId),
      proposalStarted: (proposalId, workerThreadId) =>
        codePlannerService.markQueuedProposalStarted(proposalId, decodeThreadId(workerThreadId)),
      readProposals: (projectId) => readCodePlannerProposals(persistence.connection, projectId),
      spendCeilingAvailable: ({ projectId, threadId }) => {
        const snap = spendCeiling.snapshot({
          principalKind: "local-window",
          projectId: String(projectId),
          threadId: String(threadId),
          threadType: "thread.checkout",
        });
        if ("kind" in snap) return { ok: true };
        return snap.refusal === undefined
          ? { ok: true }
          : { ok: false, message: snap.refusal.message };
      },
      workerSpend: (workerIds) => readCoordinatorWorkerSpend(persistence.connection, workerIds),
      workerPendingRequests: (workerThreadId) => {
        const items: Array<{
          readonly requestKey: string;
          readonly kind: "permission" | "question" | "escalation";
          readonly summary: string;
        }> = [];
        // Passive, side-effect-free read of live turn requests only — never invokes
        // listPendingForWindow or triggers second-opinion model calls.
        for (const req of codeOperationRuntime?.passivePendingRequestsForThread?.(workerThreadId) ??
          []) {
          if (req.kind === "approval") {
            items.push({
              requestKey: `${THREAD_ROUTE.checkout}:${workerThreadId}:${String(req.approvalId)}`,
              kind: "permission",
              summary: req.summary.slice(0, 400),
            });
          } else {
            items.push({
              requestKey: `${THREAD_ROUTE.checkout}:${workerThreadId}:${req.requestId}`,
              kind: "question",
              summary: req.prompt.slice(0, 400),
            });
          }
        }
        const leadApproval = readThreadHarnessPendingApproval?.(workerThreadId);
        if (leadApproval !== undefined) {
          const text = leadApproval.summary.slice(0, 400);
          items.push({
            requestKey:
              `${THREAD_ROUTE.checkout}:${workerThreadId}:lead-approval:${leadApproval.requestedAt}:${text}`.slice(
                0,
                256,
              ),
            kind: "permission",
            summary: text,
          });
        }
        return items;
      },
      workerPullRequestHead: (workerThreadId) => {
        const worker = persistence.readThreadWithCheckout(decodeThreadId(workerThreadId));
        if (worker === undefined) return undefined;
        const summary = codeBoardEventStore.summaryForThread(worker.id);
        const evidence = checkoutThreadMetadataService.coordinatorEvidence(worker, () => summary);
        const pr = evidence?.pullRequest;
        const link = pullRequestLinkService
          .listForThread(worker.id)
          .find((candidate) => (pr === undefined ? true : candidate.number === pr.number));
        if (link === undefined) return undefined;
        // Read remote PR head SHA and independently observed check revision from
        // cached remote GitHub observations; never substitute local checkout HEAD.
        const cachedRemote = projectPullRequestService.cachedPullRequestForTarget(
          worker.projectId,
          link.repositoryOwner,
          link.repositoryName,
          link.number,
        );
        const state: "open" | "draft" | "merged" | "closed" =
          cachedRemote?.state ?? pr?.state ?? "open";
        const checks = cachedRemote?.checks ?? pr?.checks;
        return {
          repositoryOwner: cachedRemote?.repositoryOwner ?? link.repositoryOwner,
          repositoryName: cachedRemote?.repositoryName ?? link.repositoryName,
          number: cachedRemote?.number ?? link.number,
          state,
          ...(checks === undefined ? {} : { checks }),
          ...(cachedRemote?.headSha === undefined ? {} : { headSha: cachedRemote.headSha }),
          ...(cachedRemote?.checksHeadSha === undefined
            ? {}
            : { checksHeadSha: cachedRemote.checksHeadSha }),
        };
      },
      propose: (coordinatorThreadId, draft, workerOptions, assignmentId, destinationId) => {
        const outcome = codePlannerService.proposeForCoordinator(
          coordinatorThreadId,
          draft,
          workerOptions,
          assignmentId,
          destinationId,
        );
        return outcome.status === "proposed"
          ? { status: "proposed", proposalId: String(outcome.proposal.id) }
          : outcome;
      },
      counts: createCoordinatorCountStore(persistence.connection),
      wakes: coordinatorWakes,
      observePullRequest: async (target, readOptions) => {
        if (pullRequestSwitchForge === undefined) return { status: "unavailable" };
        const host = await projectPullRequestService.resolveRepositoryHost(target.projectId);
        if (host === undefined) return { status: "unavailable" };
        return await pullRequestSwitchForge.observePullRequestCondition(
          {
            host,
            projectId: target.projectId,
            owner: target.repositoryOwner,
            name: target.repositoryName,
            number: target.number,
          },
          readOptions,
          doneWhenSignal(),
        );
      },
      uuid: randomUUID,
      now: () => Date.now(),
      onError: (message, error) => console.error(`[coordinators] ${message}`, error),
    });
    const unsubscribeCoordinator = persistence.journal.subscribeCommitted((append) =>
      coordinatorService.onCommittedEvents(append.events),
    );
    // The last open suggestion closing lets go of a settle it held; each pass
    // looks again under its own rules, so an id of another mode matches nothing.
    const unsubscribeFollowUpsClosed = threadFollowUpSuggestions.subscribeClosed((threadId) => {
      void mergedThreadPutAway
        ?.recheck(threadId)
        .catch((error: unknown) =>
          console.error("[checkout-settle] A merged thread could not be looked at again.", error),
        );
    });
    /**
     * Whether a checkout thread's turn on this window reads linked
     * computers: a person-started turn, or a coordinator's own turn outside a
     * routine run. The helper of a turn asks the same question of its parent.
     */
    const checkoutTurnReadsHub = (windowId: WindowId, thread: ThreadWithCheckout): boolean => {
      const isActiveRoutine = persistence.automationProjection
        .listDefinitions()
        .some(
          (definition) =>
            String(persistence.automationProjection.activeRun(definition.id)?.threadId ?? "") ===
            String(thread.id),
        );
      const personTurn =
        !isRoutineHostScope(windowId) &&
        !deps.isRestrictedDeviceScope(windowId) &&
        (deps.isPairedDeviceScope(windowId) ||
          deps.windowAuthorityStore.listWindowIds().includes(windowId));
      const coordinatorOwnTurn =
        coordinatorService.isCoordinator(String(thread.id)) &&
        !deps.isRestrictedDeviceScope(windowId) &&
        !isActiveRoutine;
      return personTurn || coordinatorOwnTurn;
    };
    /**
     * `octant_threads` for one caller checkout thread: a checkout turn's own, or the
     * parent thread of a helper, which reads with its parent turn's scope and
     * acts at its own level. Only the thread's own turn carries what belongs to
     * its operation: the planner, the worktree move and the coordinator start.
     */
    const checkoutThreadsToolsFor: CheckoutThreadsToolsFor = ({
      windowId,
      thread,
      readPosture,
      askApproval,
      hubReads,
      callerAccess,
      reader,
      ownTurn,
      helper,
      coordinatorScopeOrigin,
    }) => {
      // The facts come from the host's own records on every call. The
      // Code runtime, the decision reader, and the mention directory are
      // declared later in this startup; a turn runs only after they exist.
      const checkoutEvidenceForThreads: CheckoutSiblingThreadEvidence = {
        threads: () => persistence.readThreadsWithCheckout(),
        thread: (threadId) => persistence.readThreadWithCheckout(threadId),
        runtimeWorks: (threadId) => persistence.readCheckoutRuntimeWorks(threadId),
        turnAwaitsPerson: (threadId) =>
          codeOperationRuntime?.turnAwaitsPerson?.(String(threadId)) === true ||
          threadAwaitsHarnessApproval(String(threadId)),
        decisionPending: codeAwaitsPersonsAnswer,
        mentions: {
          readTranscript: async (readerWindowId, threadId, options) =>
            await checkoutThreadMentionDirectory().readTranscript(
              readerWindowId,
              threadId,
              options,
            ),
        },
      };
      const fallback = checkoutSiblingThreadSource(checkoutEvidenceForThreads, windowId);
      const coordinatorToolPort: CoordinatorToolPort = {
        levelOf: (threadId) => coordinatorService.levelOf(threadId),
        isWorkerOfCoordinator: (threadId) => coordinatorService.isWorkerOfCoordinator(threadId),
        start: (input) => coordinatorService.start(input),
        escalate: (input) => coordinatorService.escalate(input),
        saw: (threadId, reference, state) => coordinatorService.saw(threadId, reference, state),
      };
      // Asked at each use, so a device that is not paired at Full any more
      // takes the scope from what its turn does next.
      const standingScopeOrigin = () => {
        const origin = coordinatorScopeOrigin?.();
        return turnHoldsCoordinatorScope(origin, turnScopeFacts) ? origin : undefined;
      };
      const coordinatorScopeOriginOn = (targetId: string) =>
        targetId === String(thread.id) || coordinatorService.joins(String(thread.id), targetId)
          ? standingScopeOrigin()
          : undefined;
      const source =
        deps.hostSiblingThreadsSlot === undefined
          ? fallback
          : hostSiblingThreadSource({
              slot: deps.hostSiblingThreadsSlot,
              callerMode: THREAD_ROUTE.checkout,
              windowId,
              // Every running turn but an outside agent's reads this
              // host's other Projects; linked computers
              // stay with person-started and coordinator turns.
              widerView: !deps.isRestrictedDeviceScope(windowId),
              hubReads,
              callerProviderInstanceId: reader.providerInstanceId,
              callerModelId: reader.modelId,
              coordinatorReach: (threadId) =>
                coordinatorService.coordinatorReach(String(thread.id), threadId),
              holdsCoordinatorScope: () => standingScopeOrigin() !== undefined,
              fallback,
            });
      // Every running turn outside Plan gets the thread actions: a
      // routine run, a message wake and a launched thread's turn as well
      // as the person's own. The tool refuses Plan and asks under Strict,
      // and takes none for a restricted paired device (`deviceRestricted`).
      const lifecycle = checkoutThreadActionsFor?.({
        windowId,
        callerProviderInstanceId: reader.providerInstanceId,
        coordinatorScopeOriginOn,
        ...(askApproval === undefined ? {} : { askApproval }),
      });
      return createThreadsTools({
        ...(ownTurn?.operationId === undefined ? {} : { operationId: ownTurn.operationId }),
        deviceRestricted: deps.isRestrictedDeviceScope(windowId),
        coordinatorScopeOrigin: standingScopeOrigin,
        ...(helper === true ? { helper: true } : {}),
        ...(ownTurn?.worktreeMove === undefined ? {} : { worktreeMove: ownTurn.worktreeMove }),
        ...(lifecycle === undefined ? {} : { lifecycle }),
        workerLifecycle: () => {
          const port = checkoutThreadActionsFor?.({
            windowId: ROUTINE_HOST_SCOPE_ID,
            callerProviderInstanceId: reader.providerInstanceId,
            coordinatorScopeOriginOn,
            ...(askApproval === undefined ? {} : { askApproval }),
          });
          return port === undefined ? undefined : { windowId: ROUTINE_HOST_SCOPE_ID, port };
        },
        // A checkout turn that searches and pages checkout threads does the same for
        // the folder threads its plain read admits.
        ...(lifecycle === undefined || deps.folderThreadReadsSlot?.current === undefined
          ? {}
          : { workReads: deps.folderThreadReadsSlot.current }),
        // A folder thread stands in another Project; acting on one, and
        // launching into another Project, go through Work's and the host's
        // own paths as this caller's window, with the card on its thread.
        ...(lifecycle === undefined
          ? {}
          : {
              // A caller nobody can be asked for still acts; an action
              // that would ask is refused as not approved.
              otherModeLifecycle: () =>
                deps.folderThreadActionsSlot?.current?.actions({
                  windowId,
                  callerProviderInstanceId: reader.providerInstanceId,
                  askApproval: askApproval ?? (async () => "unavailable" as const),
                  outsideCaller: {
                    threadId: String(thread.id),
                    projectId: String(thread.projectId),
                  },
                }),
              launchAcross: async (launch, signal) => {
                const host = deps.folderThreadActionsSlot?.current?.launchHost;
                if (host === undefined) {
                  return {
                    result: {
                      status: "refused",
                      error: "launch-unavailable",
                      message: "Starting a thread in another Project is unavailable.",
                    },
                    isError: true,
                  };
                }
                return await createCrossProjectLaunch({
                  uuid: randomUUID,
                  clock: () => new Date().toISOString(),
                  callerLevel: callerAccess,
                  ...host,
                  recordExternalContentIngestion: (mark) =>
                    externalContentIngestionStore.record(mark),
                  ...(askApproval === undefined ? {} : { askApproval }),
                })(launch, signal);
              },
            }),
        mode: THREAD_ROUTE.checkout,
        windowId,
        service: siblingThreadsService,
        source,
        callerThreadId: String(thread.id),
        connectorHistory: {
          providerInstanceId: reader.providerInstanceId,
          policy: deps.connectorHistory,
        },
        toolConstraints: thread.toolConstraints ?? [],
        profileDisplayName: thread.profileDisplayName ?? "the bound profile",
        readPosture,
        callerAccess,
        messaging: agentMessageService,
        ...(ownTurn?.planner === undefined ? {} : { planner: ownTurn.planner }),
        ...(ownTurn === undefined ? {} : { coordinator: coordinatorToolPort }),
        recordExternalContentIngestion: (input) => externalContentIngestionStore.record(input),
        uuid: randomUUID,
        strict: () => resolveThreadStrict(String(thread.id)),
        ...(askApproval === undefined ? {} : { askApproval }),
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
    const {
      personReads: personReadsScopedWorker,
      readableBy,
      graph: coordinatorGraph,
    } = createCoordinatorWorkerAccess({
      coordinator: coordinatorService,
      liveWindowIds: () => deps.windowAuthorityStore.listWindowIds(),
      projectActive: (projectId) => codeProjectAccess.hasActiveCheckoutProject(projectId),
      canAccessProject: canAccessCheckoutProject,
      readThread: (threadId) => persistence.readThreadWithCheckout(threadId),
    });
    coordinatorWorkersHolder.read = (threadId) => coordinatorService.workersOf(threadId);
    coordinatorWorkersHolder.readableBy = readableBy;
    coordinatorWorkersHolder.reach = (callerId, targetId) =>
      coordinatorService.coordinatorReach(callerId, targetId);
    deps.threadModelRuleSlot.assignment = (threadId, model) =>
      coordinatorService.assignmentModelRefusal(threadId, model);
    deps.threadModelRuleSlot.showsProject = canAccessCheckoutProject;
    coordinatorWorkersHolder.scopeOriginStands = scopeOriginStands;
    coordinatorWorkersHolder.isCoordinator = (threadId) =>
      coordinatorService.isCoordinator(threadId);
    coordinatorWorkersHolder.modelRolesInForce = (threadId) =>
      coordinatorService.choicesInForce(threadId)?.modelRoles;
    continueWorkerOnFallback.current = (threadId, availability, stopped) =>
      coordinatorService.continueOnFallback(String(threadId), availability, stopped);
    coordinatorService.startSweeping();
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        unsubscribeCoordinator();
        unsubscribeFollowUpsClosed();
        coordinatorDoneWhenAbort.abort();
        coordinatorService.stop();
      }),
    );
    // A wake-up's turn starts the way a message wake's does: an
    // agent-initiated host turn under the routine host scope, at the
    // thread's own posture, through the ordinary turn admission. A thread
    // working or waiting on the person is busy, and the wake-up waits for it.
    const startHostCheckoutTurn = async (
      threadId: string,
      prompt: string,
      origin: "host" | "runtime",
      continuation?: {
        readonly round?: number;
        readonly submissionId?: string;
        readonly current?: (followingOperationId?: string) => boolean;
        /** Who the turn's row names; Octant itself unless the caller knows better. */
        readonly sender?: MessageSender;
      },
    ): Promise<
      | { readonly status: "started"; readonly turnId: string }
      | { readonly status: "busy" }
      | { readonly status: "refused"; readonly message: string }
    > => {
      const id = decodeThreadId(threadId);
      const thread = persistence.readThreadWithCheckout(id);
      if (
        thread === undefined ||
        baseRouteCheckoutThreadService.stageEvidence === undefined ||
        baseRouteCheckoutThreadService.executeOperation === undefined
      ) {
        return { status: "refused", message: "Turns are unavailable on this host." };
      }
      const priorId = continuation?.submissionId;
      if (
        priorId !== undefined &&
        persistence
          .readCheckoutRuntimeWorks(id)
          .some(({ work }) => String(work.id) === priorId && work.kind === "provider-turn")
      ) {
        return { status: "started", turnId: priorId };
      }
      const state = checkoutSiblingThreadState(thread, {
        runtimeWorks: (candidate) => persistence.readCheckoutRuntimeWorks(candidate),
        turnAwaitsPerson: (candidate) =>
          codeOperationRuntime?.turnAwaitsPerson?.(String(candidate)) === true ||
          threadAwaitsHarnessApproval(String(candidate)),
        decisionPending: (candidate) => checkoutTurnDecisions.forThread(candidate) !== undefined,
      }).state;
      if (state !== "idle" || continuation?.current?.() === false) return { status: "busy" };
      const staged = await baseRouteCheckoutThreadService.stageEvidence(
        ROUTINE_HOST_SCOPE_ID,
        id,
        prompt,
      );
      if (continuation?.current?.() === false) return { status: "busy" };
      const operationId = priorId ?? randomUUID();
      if (continuation?.round !== undefined) projectHookRounds.set(operationId, continuation.round);
      // The runtime's own turn attaches to what its kept session already
      // runs. The runtime reads the mark once, when it launches the turn.
      if (origin === "runtime") runtimeStartedCheckoutTurns.add(operationId);
      let result: Awaited<ReturnType<typeof baseRouteCheckoutThreadService.executeOperation>>;
      try {
        result = await baseRouteCheckoutThreadService.executeOperation(
          ROUTINE_HOST_SCOPE_ID,
          {
            kind: "start-provider-turn",
            operationId: decodeCodeOperationId(operationId),
            threadId: id,
            checkoutId: thread.checkoutId,
            sessionId: decodeProviderSessionId(randomUUID()),
            prompt: staged,
          },
          {
            coordinatorHostTurn: true,
            sender: continuation?.sender ?? { kind: "wake" },
            ...(continuation?.current === undefined
              ? {}
              : { admissionCurrent: () => continuation.current?.(operationId) === true }),
          },
        );
      } catch (error) {
        projectHookRounds.delete(operationId);
        runtimeStartedCheckoutTurns.delete(operationId);
        throw error;
      }
      if (
        result.kind === "provider-turn-state" &&
        (result.state === "running" || result.state === "waiting" || result.state === "completed")
      )
        return { status: "started", turnId: operationId };
      projectHookRounds.delete(operationId);
      runtimeStartedCheckoutTurns.delete(operationId);
      return {
        status: "refused",
        message:
          result.kind === "provider-turn-state" && result.failure !== undefined
            ? result.failure.message
            : "The turn was not admitted.",
      };
    };
    const checkoutThreadWakeupPort: ThreadWakeupModePort = {
      threadOpen: (threadId) => {
        try {
          const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
          return thread !== undefined && thread.lifecycle !== "archived";
        } catch {
          return false;
        }
      },
      startTurn: (threadId, prompt, submissionId, current) =>
        startHostCheckoutTurn(threadId, prompt, "host", {
          sender: threadWakeupSender(threadId, prompt),
          ...(submissionId === undefined ? {} : { submissionId }),
          ...(current === undefined ? {} : { current }),
        }),
    };
    // The runtime's own turn runs at the thread's level as the host, like a
    // wake-up's; its prompt is never sent, it records why the turn exists.
    startCheckoutRuntimeTurn = async (key) => {
      if (!key.startsWith(THREAD_PROTOCOL.checkoutSessionPrefix)) {
        return { status: "refused", message: "That provider session belongs to another thread." };
      }
      const outcome = await startHostCheckoutTurn(
        key.slice(THREAD_PROTOCOL.checkoutSessionPrefix.length),
        RUNTIME_STARTED_TURN_PROMPT,
        "runtime",
      );
      return outcome.status === "started" ? { status: "started" } : outcome;
    };
    // A linked pull request's checks turning red is a user obligation, not an
    // agent event: every snapshot refresh feeds the durable follow-up marker on
    // the owning thread. Read-only toward GitHub; only an explicit completion
    // clears the marker.
    const failingChecksFollowUps = new FailingChecksFollowUps({
      followUps: codeFollowUpService,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    onPullRequestSnapshotRefreshed((rows) => {
      void failingChecksFollowUps.observe(rows);
    });
    const boardHistories = (ids: ReadonlyArray<ThreadId>, scope: "board" | "phone" = "board") => {
      try {
        return scope === "phone"
          ? codeBoardEventStore.threadListPullRequestHistories(
              ids,
              persistence.readCheckoutThreadActivity(),
            )
          : codeBoardEventStore.summariesForThreads(ids);
      } catch {
        // A failed batch still permits recovery for individual threads.
        return undefined;
      }
    };
    const codeBoardOf = (
      windowId: WindowId,
      boardThreads: ReadonlyArray<Omit<CheckoutBoardThread, "followUp">>,
    ) => {
      const listed = boardThreads.filter(
        ({ thread }) =>
          thread.coordinator !== true ||
          projectConversationId(persistence.journal, thread.projectId) !== thread.id,
      );
      const threads = new Map(listed.map(({ thread }) => [thread.id, thread]));
      const ids = [...threads.keys()];
      const followUps = codeFollowUpService.openForListedThreads(ids);
      const outsideContent = readThreadsWithExternalContent(persistence.connection, ids);
      const agentsAtWork = deps.threadsWithAgentsAtWork?.(ids.map(String));
      let worksByThread:
        | ReturnType<typeof persistence.readCheckoutRuntimeWorksForThreads>
        | undefined;
      try {
        worksByThread = persistence.readCheckoutRuntimeWorksForThreads(ids);
      } catch {
        // A bad row must only affect its own card. Individual observations
        // below retain the board's per-thread recovery behavior.
      }
      return new CheckoutBoardService({
        threads: {
          list: () =>
            listed.map((entry) => ({
              ...entry,
              followUp: followUps.has(String(entry.thread.id)),
            })),
        },
        metadata: metadataFor(boardHistories(ids)),
        runtime: {
          observe: (threadId) => {
            const thread = threads.get(threadId);
            const works =
              worksByThread?.get(String(threadId)) ??
              persistence.readCheckoutRuntimeWorks(threadId);
            return {
              ...boardRuntimeActivityFromWorks(works, {
                turnParkedOnPerson:
                  codeOperationRuntime?.turnAwaitsPerson?.(String(threadId)) === true ||
                  threadAwaitsHarnessApproval(String(threadId)),
              }),
              decisionPending: thread !== undefined && codeAwaitsPersonsAnswer(thread, works),
              ...(agentsAtWork?.has(String(threadId)) === true
                ? { agentsWorking: true as const }
                : {}),
              // A worker that asked its coordinator has not finished, though its turn ended.
              ...(escalationWait(coordinatorEscalations.openFor(String(threadId))) === undefined &&
              latestCheckoutTurnEnded(works, () => codeBoardEventStore.rewoundTurnIds(threadId))
                ? { latestTurnEnded: true as const }
                : {}),
            };
          },
        },
        pullRequests: {
          snapshot: () => projectPullRequestService.boardSnapshot(windowId),
        },
        planProgress: codeBoardPlanProgressSource,
        finishedReceipts: {
          read: (threadId) => finishedReceipts.boardMark(String(threadId)),
        },
        outsideContent: {
          read: (threadId) => {
            if (!outsideContent.has(String(threadId))) return undefined;
            return readShieldWatcherLabels(persistence.connection, String(threadId)).length > 0
              ? "flagged"
              : "read";
          },
        },
        clock: () => new Date().toISOString(),
      });
    };
    const checkoutBoardThread = (
      thread: ThreadWithCheckout,
      projectName: string | undefined,
      checkout: CodeCheckoutIdentity | undefined,
    ): Omit<CheckoutBoardThread, "followUp"> => ({
      thread,
      project: { id: thread.projectId, name: projectName ?? thread.title },
      checkout,
      // A temporarily missing Project projection keeps the thread visible
      // in a recovery state instead of dropping the card.
      projectProjectionPresent: projectName !== undefined,
    });
    const boardThreadsFor = async (windowId: WindowId) => {
      const bootstrap = await baseRouteCheckoutThreadService.bootstrap(windowId);
      const projects = await projectService.bootstrap(windowId);
      const projectById = new Map(
        projects.active.map((project) => [String(project.id), project] as const),
      );
      const checkoutById = new Map(
        bootstrap.checkouts.map((checkout) => [String(checkout.id), checkout] as const),
      );
      return boardMembers(bootstrap).map((thread) =>
        checkoutBoardThread(
          thread,
          projectById.get(String(thread.projectId))?.name,
          checkoutById.get(String(thread.checkoutId)),
        ),
      );
    };
    const boardRouteCheckoutThreadService: CheckoutThreadRouteService = withCodeBoard(
      baseRouteCheckoutThreadService,
      async (windowId, query) =>
        codeBoardOf(windowId, await boardThreadsFor(windowId)).query(query),
    );
    // The same derivation over the sidebar's own thread list, coordinators
    // included: a navigation read, so no checkout is observed for it.
    // Active work names Projects as stored: a Projects read checks every
    // folder and Git remote, which a list refreshed on every change must not.
    const activeWorkProjects = createActiveWorkProjects({
      readProjects: () => persistence.readProjects().map(projectSummary),
      bootstrap: () => projectService.bootstrap(ROUTINE_HOST_SCOPE_ID),
    });
    const codeActiveWorkForWindow = async (
      windowId: WindowId,
    ): Promise<ReadonlyArray<ActiveWorkFacts>> => {
      const [navigation, projectById] = await Promise.all([
        baseRouteCheckoutThreadService.navigation(windowId),
        activeWorkProjects(),
      ]);
      const plannerThreadIds = new Set((navigation.plannerThreadIds ?? []).map(String));
      const runtimeByThread = new Map(
        navigation.runtime.map((entry) => [String(entry.threadId), entry] as const),
      );
      const threads = new Map(
        navigation.threads
          .filter((thread) => thread.lifecycle === "active" && thread.completedAt === undefined)
          .map((thread) => [String(thread.id), thread] as const),
      );
      const board = await codeBoardOf(
        windowId,
        [...threads.values()].map((thread) => ({
          ...checkoutBoardThread(
            thread,
            projectById.get(String(thread.projectId))?.name,
            persistence.readCodeCheckout(thread.checkoutId),
          ),
          withoutDelivery: readsAsCoordinator(thread, plannerThreadIds),
        })),
      ).query({ version: 1 });
      return board.cards.flatMap((card) => {
        const thread = threads.get(String(card.threadId));
        if (thread === undefined) return [];
        const runtime = runtimeByThread.get(String(card.threadId));
        return [
          codeActiveWork({
            card,
            updatedAt: thread.updatedAt,
            quietUpdate: thread.quietUpdate,
            coordinator: readsAsCoordinator(thread, plannerThreadIds),
            ...activeWorkProject(projectById.get(String(thread.projectId))),
            ...(runtime === undefined ? {} : { runtime }),
          }),
        ];
      });
    };
    // Merge when ready and Auto-fix reuse `pullRequestSwitchForge` created above.
    const pullRequestSwitchService = new CodeProjectPullRequestSwitchService({
      projectLogin: (id) => {
        const project = persistence.readProject(id);
        return project?.type === THREAD_ROUTE.checkout ? project.githubProfile?.login : undefined;
      },
      ...(hostCheckoutThreadService && {
        checkWaitHost: {
          journal: persistence.journal,
          read: (id) => persistence.readThreadWithCheckout(id),
          canRead: (windowId, thread) => {
            const project = persistence.readProject(thread.projectId);
            return (
              !isRoutineHostScope(windowId) &&
              !deps.isRestrictedDeviceScope(windowId) &&
              enabledModes(
                persistence.readShellSettings()?.settings ?? defaultShellSettings(),
              ).includes(THREAD_ROUTE.checkout) &&
              project?.type === THREAD_ROUTE.checkout &&
              project.lifecycle === "active" &&
              project.bindingHistory.at(-1)?.revisionId === thread.bindingRevisionId &&
              !threadMoveHeld(persistence.journal, thread.id) &&
              (deps.isPairedDeviceScope(windowId)
                ? codeProjectAccess.hasActiveCheckoutProject(thread.projectId)
                : canAccessCheckoutProject(windowId, thread.projectId))
            );
          },
          raisedHand: (thread) =>
            !!thread.snooze &&
            snoozeRaisedHand(thread.snooze, hostCheckoutThreadService.threadActivity(thread.id)),
          finish: (wait, outcome) => hostCheckoutThreadService.finishCheckWait(wait, outcome),
        },
      }),
      localWindows: () => deps.windowAuthorityStore.listWindowIds(),
      onWaitResumed: () => machineChangeFeed.publish(["thread-follow-ups"]),
      limits: () => {
        const settings = persistence.readShellSettings()?.settings ?? defaultShellSettings();
        return {
          watchWakes: settings.pullRequestWatchWakeLimit,
          watchDays: settings.pullRequestWatchDays,
          autoFixAttempts: settings.autoFixAttemptsPerFailure,
        };
      },
      authority: projectPullRequestService,
      gitlab: gitlabMergeRequestActions,
      pullRequestLinks: pullRequestLinkService,
      forge: pullRequestSwitchForge ?? {
        readAutoMergeSettings: async () => ({ status: "unavailable", reason: "unavailable" }),
        enableAutoMerge: async () => ({ status: "unavailable", reason: "unavailable" }),
        disableAutoMerge: async () => ({ status: "unavailable", reason: "unavailable" }),
        observe: async () => ({ status: "unavailable" }),
        readCiLogs: async () => ({ status: "unavailable" }),
        planCiRerun: async () => ({ status: "unavailable" }),
        rerunCi: async () => ({ status: "unavailable" }),
      },
      threads: {
        inspect: (threadId) => {
          const thread = persistence.readThreadWithCheckout(threadId);
          if (
            thread === undefined ||
            thread.lifecycle !== "active" ||
            thread.completedAt !== undefined
          ) {
            return { status: "gone" };
          }
          const compacting = contextHarness.compactionRunning(
            decodeContextSubjectRef({ aggregateType: "thread.checkout", aggregateId: threadId }),
          );
          return {
            status: "available",
            turnActive:
              compacting ||
              persistence
                .readCheckoutRuntimeWorks(threadId)
                .some(
                  ({ work }) =>
                    work.kind === "provider-turn" &&
                    (work.state === "running" ||
                      work.state === "waiting" ||
                      work.state === "ambiguous"),
                ),
          };
        },
        markOutsideContent: (threadId, contentReference, sourceLabel) => {
          const marked = externalContentIngestionStore.record({
            threadId,
            provenance: { origin: "external-content", sourceLabel },
            contentReference,
            correlationId: randomUUID(),
            authorized: true,
          });
          return marked.kind === "recorded" || marked.kind === "already-recorded";
        },
        // The same host path a routine's follow-up and a child's result take:
        // the thread's own access level and approvals apply to the turn.
        startTurn: async (threadId, text, admissionCurrent) => {
          const thread = persistence.readThreadWithCheckout(threadId);
          const stage = boardRouteCheckoutThreadService.stageEvidence;
          const execute = boardRouteCheckoutThreadService.executeOperation;
          if (thread === undefined || stage === undefined || execute === undefined) return false;
          const prompt = await stage(ROUTINE_HOST_SCOPE_ID, threadId, text);
          if (!admissionCurrent()) return false;
          const result = await execute(
            ROUTINE_HOST_SCOPE_ID,
            {
              kind: "start-provider-turn",
              operationId: decodeCodeOperationId(randomUUID()),
              threadId,
              checkoutId: thread.checkoutId,
              sessionId: decodeProviderSessionId(randomUUID()),
              prompt,
            },
            { admissionCurrent, sender: { kind: "wake" } },
          );
          return (
            result.kind === "provider-turn-state" &&
            (result.state === "running" ||
              result.state === "waiting" ||
              result.state === "completed")
          );
        },
        readFollowUp: (threadId) => codeFollowUpService.read(threadId).followUp,
        notifyPerson: async (threadId, reason) => {
          const view = codeFollowUpService.read(threadId);
          await codeFollowUpService.observeTrigger({
            threadId,
            sourceEventId: randomUUID(),
            sourceSequence:
              Math.max(
                view.followUp?.triggerSequence ?? 0,
                view.followUp?.acknowledgedThroughSequence ?? 0,
              ) + 1,
            reason,
            origin: "automatic",
            triggeredAt: new Date().toISOString(),
          });
        },
      },
      journal: persistence.journal,
      uuid: randomUUID,
    });
    // Offer once at creation. Never retry over a reminder the person set.
    pullRequestsOpened.current = (input) => {
      // A follow-up read or write failure cannot undo a successful creation.
      void offerAutoFix(input).catch(() => undefined);
    };
    async function offerAutoFix({
      thread,
      link,
    }: Parameters<NonNullable<CodeOperationRuntimeOptions["onPullRequestOpened"]>>[0]) {
      const target = decodeCodeProjectPullRequestSwitchTarget({
        projectId: thread.projectId,
        repositoryOwner: link.repositoryOwner,
        repositoryName: link.repositoryName,
        number: link.number,
      });
      const offer = autoFixOfferFor({
        threadId: thread.id,
        link,
        autoFixOn: pullRequestSwitchService.autoFixOn(target),
      });
      if (offer !== undefined) {
        await tellLinkedThread(thread.id, offer.ref, offer.line);
      }
    }
    const workflowPullRequestObservation = createWorkflowPullRequestObservation({
      poller: pullRequestSwitchService,
      links: pullRequestLinkService,
      githubAvailable: () => forgeRouter.githubAvailable,
      supportsPullRequestWait: forgeRouter.supportsPullRequestWait,
      repository: (projectId) =>
        projectPullRequestService.resolveRepository(projectId, { freshRemotes: true }),
      projectForge: (projectId) => projectPullRequestService.projectForge(projectId),
      connectionRevoked: (host, projectId) =>
        projectPullRequestService.connectionRevoked(host, projectId),
      readThread: persistence.readThreadWithCheckout,
    });
    pullRequestWatchService = pullRequestSwitchService;
    pullRequestCiService = {
      logs: (input) => pullRequestSwitchService.ciLogs(input),
      rerun: (input) => pullRequestSwitchService.ciRerun(input),
    };
    pullRequestExtendedPort = createPullRequestExtendedPort({
      readThread: (threadId) => persistence.readThreadWithCheckout(threadId),
      resolveRepository: async (thread) => {
        const target = await pullRequestTargetOnHost(thread);
        if (target === undefined) return undefined;
        const repository = githubOwnerAndName(target.repository);
        return repository === undefined ? undefined : { host: target.host, ...repository };
      },
      refreshBoard: (windowId, projectId, signal) =>
        projectPullRequestService.refresh(windowId, { kind: "refresh-project", projectId }, signal),
      refreshDetail: (windowId, target, signal) =>
        projectPullRequestService.refreshDetail(windowId, target, signal),
      // The window is the thread's own; the actor is its agent, so the journal
      // tells this merge apart from one the person made in that window.
      mergePullRequest: (windowId, command, signal, actor) =>
        projectPullRequestService.merge(windowId, command, signal, "local-window", actor),
      mergeStack: (windowId, command, signal, actor) =>
        projectPullRequestActionService.mergeStack(
          windowId,
          command,
          signal,
          "local-window",
          actor,
        ),
      setMergeWhenReady: (windowId, command, signal, actor) =>
        pullRequestSwitchService.setMergeWhenReady(
          windowId,
          command,
          "local-window",
          signal,
          actor,
        ),
      standingMergeAllowance,
      actions: ghPullRequestActions,
      gitlab: {
        forge: (projectId) => projectPullRequestService.projectForge(projectId, true),
        actions: gitlabMergeRequestActions,
      },
      links: pullRequestLinkService,
      unlinkFromThread: async (windowId, threadId, target) => {
        const thread = persistence.readThreadWithCheckout(threadId);
        if (thread === undefined || builtCheckoutThreadService === undefined) return false;
        try {
          await builtCheckoutThreadService.execute(windowId, {
            kind: THREAD_COMMAND.checkout.unlinkPullRequest,
            threadId,
            expectedVersion: thread.version,
            owner: target.owner,
            repository: target.repository,
            number: target.number,
          });
          return true;
        } catch {
          return false;
        }
      },
      guides: () => pullRequestGuideService,
      mergeWatch: {
        resolveRepository: (thread) =>
          pullRequestMergeObserver.resolveRepository(THREAD_ROUTE.checkout, thread.id),
        schedule: scheduleMergeOnHost(threadWakeups),
      },
      watchPullRequest: (input) => pullRequestSwitchService.watch(input),
      unwatchPullRequest: (input) => pullRequestSwitchService.unwatch(input),
    });
    threadsWaitingSince = () => pullRequestSwitchService.threadsWaitingSince();
    bindPullRequestSwitchReconciler(pullRequestSwitchService);
    // Host-local and idle-free: switches and workflow waits share this pass.
    const pullRequestSwitchAbort = new AbortController();
    const pullRequestSwitchTimer = setInterval(() => {
      if (!pullRequestSwitchService.watching) return;
      pullRequestSwitchService
        .tick(pullRequestSwitchAbort.signal)
        .catch((error: unknown) => console.error("[pull-request-switches] pass failed", error));
    }, 60_000);
    pullRequestSwitchTimer.unref?.();
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        clearInterval(pullRequestSwitchTimer);
        pullRequestSwitchAbort.abort();
      }),
    );
    const checkoutTurnCancelledListeners = new Set<(threadId: string) => void>();
    const onCheckoutTurnCancelled = (listener: (threadId: string) => void): void => {
      checkoutTurnCancelledListeners.add(listener);
    };
    const boardExecuteOperation = boardRouteCheckoutThreadService.executeOperation?.bind(
      boardRouteCheckoutThreadService,
    );
    const pullRequestFolderThreadService =
      new CheckoutProjectPullRequestImplementationThreadService({
        authority: projectPullRequestService,
        summary: projectPullRequestSummary,
        readProject: (projectId) => persistence.readProject(projectId),
        remotes: { remotes: observeProjectRemotes },
        git: createNodePullRequestImplementationThreadGitPort(),
        resolveDefaults: async (windowId, projectId) => {
          const bootstrap = await boardRouteCheckoutThreadService.bootstrap(windowId);
          const project = persistence.readProject(projectId);
          const defaultModel = bootstrap.settings.defaultModel;
          const fallbackThread = bootstrap.threads.find((entry) => entry.lifecycle === "active");
          const providerInstanceId =
            defaultModel?.providerInstanceId ?? fallbackThread?.providerInstanceId;
          const modelId = defaultModel?.modelId ?? fallbackThread?.modelId;
          if (providerInstanceId === undefined || modelId === undefined) return undefined;
          return {
            providerInstanceId,
            modelId,
            executionPolicy: accessWithinProjectLimit(
              { executionPolicy: bootstrap.settings.defaultExecutionPolicy },
              project?.type === THREAD_ROUTE.checkout ? project.accessLimit : undefined,
            ).executionPolicy,
            permissionPersistence: bootstrap.settings.defaultPermissionPersistence,
          };
        },
        createManagedThread: async (windowId, command, actor, signal) => {
          try {
            const result = await boardRouteCheckoutThreadService.execute(
              windowId,
              command,
              signal,
              actor === undefined ? undefined : { actor },
            );
            if (result.kind === "thread-created") {
              return { status: "created", threadId: result.thread.id };
            }
            return { status: "failed", reason: "worktree-failed" };
          } catch (error) {
            const message = error instanceof Error ? error.message : undefined;
            const reason =
              message !== undefined && /branch.*exists|branch-collision/i.test(message)
                ? "branch-collision"
                : "worktree-failed";
            return {
              status: "failed",
              reason,
              ...(message === undefined ? {} : { message }),
            };
          }
        },
        pullRequestLinks: pullRequestLinkService,
        uuid: randomUUID,
        clock: () => new Date().toISOString(),
      });
    const branchAccess = (
      windowId: WindowId,
      projectId: ProjectId,
      signal: AbortSignal,
      admitted: () => boolean,
      automatic = false,
    ): BoardConflictAccess => ({
      windowId,
      signal,
      git: gitObservationPort,
      current: () =>
        admitted() &&
        !isRoutineHostScope(windowId) &&
        !deps.isRestrictedDeviceScope(windowId) &&
        enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
          THREAD_ROUTE.checkout,
        ),
      canAccessProject: () => canAccessCheckoutProject(windowId, projectId),
      listed: async () => {
        if (automatic)
          return hostCheckoutThreadService?.idleBoardBranches(windowId, projectId, signal) ?? [];
        const navigation = await baseRouteCheckoutThreadService.navigation(windowId);
        const busy = new Set(
          navigation.runtime
            .filter((row) => row.executing || row.awaitingInput)
            .map((row) => row.threadId),
        );
        return boardMembers(navigation).filter(
          (thread) =>
            !busy.has(thread.id) && !navigation.projectConversationIds?.includes(thread.id),
        );
      },
      currentThread: (thread) => {
        const project = persistence.readProject(thread.projectId);
        const live = persistence.readThreadWithCheckout(thread.id);
        return (
          project?.type === THREAD_ROUTE.checkout &&
          project.lifecycle === "active" &&
          project.bindingHistory.at(-1)?.revisionId === thread.bindingRevisionId &&
          approvedWorkingFolderRoot(project, thread.workingFolderId) ===
            project.binding.canonicalRoot &&
          live?.version === thread.version &&
          live.checkoutId === thread.checkoutId &&
          live.bindingRevisionId === thread.bindingRevisionId &&
          live.repositoryId === thread.repositoryId &&
          live.projectId === thread.projectId
        );
      },
      checkout: (thread) => persistence.readCodeCheckout(thread.checkoutId),
      resolve: async (thread, checkout) =>
        (automatic ? roots.resolveForBoard : roots.resolve)(
          windowId,
          thread,
          checkout,
          checkoutProbePath,
          signal,
        ),
    });
    // An automatic pass never queues behind another window or delays a manual preview.
    let checkingConflicts = false;
    const routeCheckoutThreadService: CheckoutThreadRouteService = {
      ...boardRouteCheckoutThreadService,
      checkWaitSession: (windowId, device) =>
        pullRequestSwitchService.checkWaits?.session(windowId, () =>
          device
            ? String(windowId) === device.deviceId &&
              deps.isPairedDeviceSessionCurrent(device, device.sessionNow)
            : deps.windowAuthorityStore.listWindowIds().includes(windowId),
        ),
      previewBranches: (windowId, query, signal, admitted) =>
        previewBoardBranches(query, branchAccess(windowId, query.projectId, signal, admitted)),
      branchConflicts: async (windowId, query, signal, admitted) => {
        if (checkingConflicts) return [];
        checkingConflicts = true;
        try {
          return await boardBranchConflicts(
            query,
            branchAccess(windowId, query.projectId, signal, admitted, true),
          );
        } finally {
          checkingConflicts = false;
        }
      },
      queryThreadListBoard: async (windowId, navigation) => {
        const entries =
          hostCheckoutThreadService === undefined
            ? await boardThreadsFor(windowId)
            : threadListBoardEntries(
                navigation,
                await hostCheckoutThreadService.checkoutsForListedThreads(
                  windowId,
                  navigation.threads,
                ),
              );
        const histories = boardHistories(
          entries.map(({ thread }) => thread.id),
          "phone",
        );
        const read = (id: ThreadId) =>
          histories?.get(id) ?? codeBoardEventStore.summaryForThread(id);
        return threadListBoardCards(
          entries,
          (thread) => checkoutThreadMetadataService.threadListFields(thread, read),
          await projectPullRequestService.boardSnapshot(windowId),
        );
      },
      listOpenFollowUps: () =>
        codeFollowUpService.listOpen((thread) =>
          codeProjectAccess.hasActiveCheckoutProject(thread.projectId),
        ),
      readFollowUp: (_windowId, threadId) => codeFollowUpService.read(threadId),
      executeFollowUp: (_windowId, command) => codeFollowUpService.execute(command),
      readPlanner: (windowId, projectId) => codePlannerService.readView(windowId, projectId),
      executePlanner: (windowId, command, actor) =>
        codePlannerService.execute(windowId, command, actor),
      executePlannerProposal: (windowId, command, signal, actor) =>
        codePlannerService.resolveProposal(windowId, command, signal, actor),
      readCoordinatorGraph: coordinatorGraph,
      executeCoordinatorFallback: async (windowId, command, actor) => {
        const thread = persistence.readThreadWithCheckout(command.coordinatorThreadId);
        if (thread === undefined || !canAccessCheckoutProject(windowId, thread.projectId)) {
          return {
            status: "refused",
            reason: "fallback-not-found",
            message: "This window cannot manage fallback reviews for that coordinator.",
          };
        }
        return await coordinatorService.resolveFallbackReview(
          String(command.coordinatorThreadId),
          command,
          actor,
          (projectId) => canAccessCheckoutProject(windowId, projectId),
          windowId,
        );
      },
      queryProjectPullRequests: async (windowId, query) =>
        pullRequestSwitchService.withBabysitProgress(
          await projectPullRequestService.query(windowId, query),
        ),
      refreshProjectPullRequests: async (windowId, command, signal) => {
        const view = await projectPullRequestService.refresh(
          windowId,
          command,
          signal ?? new AbortController().signal,
        );
        // A fresh explicit refresh proves gh works again; it is one of the
        // two documented signals that restart a cadence stopped by an
        // unauthorized observation. An opened list may have asked nothing.
        const opened = command.kind === "refresh-all" && command.occasion === "opened";
        if (!opened && view.freshness.status === "fresh") {
          projectPullRequestCadence.noteExplicitRefreshSucceeded();
        }
        return pullRequestSwitchService.withBabysitProgress(view);
      },
      queryProjectPullRequestDetail: (windowId, query) =>
        projectPullRequestService.queryDetail(windowId, query),
      refreshProjectPullRequestDetail: (windowId, command, signal) =>
        projectPullRequestService.refreshDetail(
          windowId,
          command,
          signal ?? new AbortController().signal,
        ),
      // A paired phone or web client merges under the same head and
      // required-check rules as the desktop window; it must also carry the
      // person's confirmation, which the service enforces.
      mergeProjectPullRequest: (windowId, command, signal, caller, actor) =>
        projectPullRequestActionService.merge(
          windowId,
          command,
          signal ?? new AbortController().signal,
          caller,
          actor,
        ),
      mergeProjectPullRequestStack: (windowId, command, signal, caller, actor) =>
        projectPullRequestActionService.mergeStack(windowId, command, signal, caller, actor),
      rebaseProjectPullRequestStack: (windowId, command, signal, caller, actor) =>
        projectPullRequestStackRebaseService.rebaseStack(windowId, command, signal, caller, actor),
      actOnProjectPullRequest: (windowId, command, signal, caller, actor) =>
        projectPullRequestActionService.act(windowId, command, signal, caller, actor),
      readProjectPullRequestActionContext: (windowId, query, signal, caller) =>
        projectPullRequestActionService.readContext(windowId, query, signal, caller),
      startProjectPullRequestImplementationThread: (windowId, command, signal, caller, actor) =>
        pullRequestFolderThreadService.start(windowId, command, signal, caller, actor),
      ...pullRequestAutoFixRoutes(pullRequestSwitchService, deps.isPairedDeviceSessionCurrent),
      setProjectPullRequestMergeWhenReady: (windowId, command, signal, caller, actor) =>
        pullRequestSwitchService.setMergeWhenReady(windowId, command, caller, signal, actor),
      noteComposerActivity: (_windowId, activity) =>
        pullRequestSwitchService.noteComposerActivity(activity.threadId),
      // A person's Stop that interrupts a checkout turn is told to hosts composed
      // after Code (delegation to another computer), as a folder turn's Stop is.
      ...(boardExecuteOperation === undefined
        ? {}
        : {
            executeOperation: async (windowId, command, options) => {
              const result = await boardExecuteOperation(windowId, command, options);
              if (
                command.kind === "cancel-provider-turn" &&
                result.kind === "provider-turn-state" &&
                result.state === "interrupted"
              ) {
                for (const listener of checkoutTurnCancelledListeners)
                  listener(String(command.threadId));
              }
              return result;
            },
          }),
    };
    // A checkout thread's live tasks and pull-request waits are read and stopped by
    // a window, or the host person's own paired device, that can open the thread.
    const canOpenCheckoutThread = (windowId: WindowId, threadId: ThreadId): boolean => {
      const device = deps.isPairedDeviceScope(windowId);
      if (device && deps.isRestrictedDeviceScope(windowId)) return false;
      try {
        const thread = persistence.readThreadWithCheckout(threadId);
        if (thread === undefined) return false;
        return device
          ? codeProjectAccess.hasActiveCheckoutProject(thread.projectId)
          : canAccessCheckoutProject(windowId, thread.projectId);
      } catch {
        return false;
      }
    };
    // A window here or the host's own paired device is the person; the
    // host acting for a routine or an unproved device is not.
    const isCodePerson = (windowId: WindowId): boolean =>
      !isRoutineHostScope(windowId) && !deps.isRestrictedDeviceScope(windowId);
    const codeSessionRoutes = createCodeSessionRouteHandler({
      windowAuthorityStore: deps.windowAuthorityStore,
      canOpenThread: canOpenCheckoutThread,
      liveTasks: (threadId) => outlivingCheckoutSessions.liveTasks(checkoutSessionKey(threadId)),
      stopLiveTasks: (threadId) =>
        outlivingCheckoutSessions.stopThread(checkoutSessionKey(threadId)),
      isPerson: isCodePerson,
      isStrict: resolveHostStrict,
      nativeSessions: () => codeOperationRuntime?.nativeSessions,
    });
    const codePullRequestWaitPort = {
      // A settled or archived thread waits on nothing, even while its watch
      // has not yet read it as gone; stopping one stays open to the person.
      threadWaits: (threadId: ThreadId) => {
        const thread = persistence.readThreadWithCheckout(threadId);
        return thread?.lifecycle === "active" && thread.completedAt === undefined
          ? pullRequestSwitchService.threadWaits(threadId)
          : [];
      },
      stopThreadWait: (input: Parameters<typeof pullRequestSwitchService.stopThreadWait>[0]) =>
        pullRequestSwitchService.stopThreadWait(input),
      threadsWaitingSince: () => pullRequestSwitchService.threadsWaitingSince(),
    };
    const codePullRequestWaitRoutes = createCodePullRequestWaitRouteHandler({
      windowAuthorityStore: deps.windowAuthorityStore,
      canOpenThread: canOpenCheckoutThread,
      isPerson: isCodePerson,
      waits: codePullRequestWaitPort,
    });
    const pullRequestReviewers = new PullRequestReviewerRegistry();
    pullRequestReviewers.register({
      reviewerId: SECOND_MODEL_PULL_REQUEST_REVIEWER_ID,
      displayName: SECOND_MODEL_PULL_REQUEST_REVIEWER_DISPLAY_NAME,
      activation: () => {
        const effective = isFirstPartyIntegrationEffective(
          extensionApiService.snapshot(),
          SECOND_MODEL_PULL_REQUEST_REVIEWER_COMPONENT_ID,
          { missingRow: "effective" },
        );
        return { installed: true, trusted: true, enabled: effective };
      },
      reviewer: createSecondModelPullRequestReviewer(),
    });
    const pullRequestReviewHost = createPullRequestReviewHostRuntime({
      ghExecutable: options.ghExecutable,
      forgeRouter,
      repositoryHost: (projectId) => projectPullRequestService.resolveRepositoryHost(projectId),
      providerDataDirectory,
      connection: persistence.connection,
      journal: persistence.journal,
      readProviderInstances: () => persistence.readProviderInstances(),
      observedProviderState: (instanceId) => providerRuntimeRegistry.observedState(instanceId),
      modelRule: deps.threadModelRule,
      createDriver: (instance) => makeConfiguredProviderDriver(instance, configuredDriverOptions),
      executeOperation: async (windowId, command) => {
        const execute = boardRouteCheckoutThreadService.executeOperation;
        if (execute === undefined) {
          throw new Error("Code operation runtime is unavailable.");
        }
        return execute(windowId, command);
      },
      readOperationEvidence: async (windowId, threadId, operationId, contentId) => {
        const read = boardRouteCheckoutThreadService.readOperationContent;
        if (read === undefined) {
          throw new Error("Operation evidence is unavailable.");
        }
        const evidence = await read(windowId, threadId, operationId, contentId);
        return { text: new TextDecoder().decode(evidence.bytes) };
      },
      resolveReviewTarget: async (windowId, input, admissionCurrent) => {
        const resolve = codeOperationRuntime?.resolveReviewTarget;
        if (resolve === undefined) {
          throw new Error("Code review target resolver is unavailable.");
        }
        return resolve(windowId, input, admissionCurrent);
      },
      retainPullRequestDiff: async (windowId, input) => {
        const retain = codeOperationRuntime?.retainPullRequestDiff;
        if (retain === undefined) {
          throw new Error("Code pull request diff retainer is unavailable.");
        }
        return retain(windowId, input);
      },
      createFinding: async (input, actor) => {
        const create = codeOperationRuntime?.createReviewFinding;
        if (create === undefined) {
          throw new Error("Code review finding writer is unavailable.");
        }
        return create(ROUTINE_HOST_SCOPE_ID, input, undefined, actor);
      },
      spendCeiling,
      turnMetrics,
      pullRequestLinks: pullRequestLinkService,
    });
    const pullRequestReviewService = new PullRequestReviewService({
      registry: pullRequestReviewers,
      journal: persistence.journal,
      pullRequestLinks: pullRequestLinkService,
      authority: {
        canAccessProject: (windowId, projectId) => canAccessCheckoutProject(windowId, projectId),
        authorizePullRequest: (windowId, target) =>
          projectPullRequestService.authorizePullRequest(windowId, target),
        projectForge: (projectId) => projectPullRequestService.projectForge(projectId),
      },
      threads: {
        readThread: (threadId) => persistence.readThreadWithCheckout(threadId),
        isWorkerTurnActive: (threadId) => {
          const compacting = contextHarness.compactionRunning(
            decodeContextSubjectRef({ aggregateType: "thread.checkout", aggregateId: threadId }),
          );
          return (
            compacting ||
            persistence
              .readCheckoutRuntimeWorks(threadId)
              .some(
                ({ work }) =>
                  work.kind === "provider-turn" &&
                  (work.state === "running" ||
                    work.state === "waiting" ||
                    work.state === "ambiguous"),
              )
          );
        },
        isStrict: (threadId) => resolveThreadStrict(String(threadId)),
        maxStrictHandBackAttempts: () =>
          (persistence.readShellSettings()?.settings ?? defaultShellSettings())
            .autoFixAttemptsPerFailure,
        markOutsideContent: (threadId, contentReference, sourceLabel) => {
          const marked = externalContentIngestionStore.record({
            threadId,
            provenance: { origin: "external-content", sourceLabel },
            contentReference,
            correlationId: randomUUID(),
            authorized: true,
          });
          return marked.kind === "recorded" || marked.kind === "already-recorded";
        },
        startWorkerTurn: async (threadId, text) => {
          const thread = persistence.readThreadWithCheckout(threadId);
          const stage = boardRouteCheckoutThreadService.stageEvidence;
          const execute = boardRouteCheckoutThreadService.executeOperation;
          if (thread === undefined || stage === undefined || execute === undefined) return false;
          const prompt = await stage(ROUTINE_HOST_SCOPE_ID, threadId, text);
          const result = await execute(
            ROUTINE_HOST_SCOPE_ID,
            {
              kind: "start-provider-turn",
              operationId: decodeCodeOperationId(randomUUID()),
              threadId,
              checkoutId: thread.checkoutId,
              sessionId: decodeProviderSessionId(randomUUID()),
              prompt,
            },
            { sender: { kind: "wake" } },
          );
          return (
            result.kind === "provider-turn-state" &&
            (result.state === "running" ||
              result.state === "waiting" ||
              result.state === "completed")
          );
        },
        notifyPerson: async (threadId, reason) => {
          const view = codeFollowUpService.read(threadId);
          await codeFollowUpService.observeTrigger({
            threadId,
            sourceEventId: randomUUID(),
            sourceSequence:
              Math.max(
                view.followUp?.triggerSequence ?? 0,
                view.followUp?.acknowledgedThroughSequence ?? 0,
              ) + 1,
            reason,
            origin: "automatic",
            triggeredAt: new Date().toISOString(),
          });
        },
      },
      runtime: pullRequestReviewHost.runtime,
      uuid: randomUUID,
    });
    onPullRequestSnapshotRefreshed((rows) => {
      void pullRequestReviewHost
        .observeSnapshotRows(pullRequestReviewService, rows)
        .catch((error: unknown) => console.error("[pull-request-reviews] pass failed", error));
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        pullRequestReviewService.dispose();
      }),
    );
    const reviewRoutes = createPullRequestReviewRouteHandler({
      service: pullRequestReviewService,
      windowAuthorityStore: deps.windowAuthorityStore,
    });
    const pullRequestGuideWriters = new PullRequestGuideWriterRegistry();
    pullRequestGuideWriters.register({
      writerId: BUNDLED_PULL_REQUEST_GUIDE_WRITER_ID,
      displayName: BUNDLED_PULL_REQUEST_GUIDE_WRITER_DISPLAY_NAME,
      activation: () => {
        const effective = isFirstPartyIntegrationEffective(
          extensionApiService.snapshot(),
          BUNDLED_PULL_REQUEST_GUIDE_WRITER_COMPONENT_ID,
          { missingRow: "effective" },
        );
        return { installed: true, trusted: true, enabled: effective };
      },
      writer: createBundledPullRequestGuideWriter(),
    });
    // Review guides run on the reviewer's host runtime: the same diff capture,
    // read-only turn, spend reservation and usage record, on the guide model.
    const guideService = new PullRequestGuideService({
      journal: persistence.journal,
      pullRequestLinks: pullRequestLinkService,
      authority: {
        canAccessProject: (windowId, projectId) => canAccessCheckoutProject(windowId, projectId),
        authorizePullRequest: (windowId, target) =>
          projectPullRequestService.authorizePullRequest(windowId, target),
        threadPullRequest: (windowId, threadId) =>
          pullRequestSwitchService.resolveThreadPullRequest(windowId, threadId),
      },
      readThread: (threadId) => persistence.readThreadWithCheckout(threadId),
      projectForge: (projectId) => projectPullRequestService.projectForge(projectId),
      guideRoute: (projectId) => pullRequestReviewService.guideRoute(projectId),
      runtime: pullRequestReviewHost.runtime,
      writers: pullRequestGuideWriters,
      uuid: randomUUID,
    });
    pullRequestGuideService = guideService;
    yield* Effect.addFinalizer(() => Effect.sync(() => guideService.dispose()));
    const viewedForge: ForgePullRequestViewedPort | undefined = forgeRouter.githubAvailable
      ? forgeRouter.viewed
      : undefined;
    const guideRoutes = createPullRequestGuideRouteHandler({
      service: guideService,
      viewed: {
        read: async (windowId, target, signal) => {
          const authority = await projectPullRequestService.authorizePullRequest(windowId, target);
          if (authority.status === "not-authorized") return { status: "refused" };
          if (authority.status !== "authorized" || viewedForge === undefined) {
            return { status: "unavailable" };
          }
          const canonical = authority.canonicalTarget ?? target;
          const read = await viewedForge.read(
            {
              host: authority.host,
              projectId: canonical.projectId,
              owner: String(canonical.repositoryOwner),
              name: String(canonical.repositoryName),
              number: canonical.number,
            },
            signal,
          );
          if (read.status !== "read") return { status: "unavailable" };
          const view = pullRequestViewedViewOf(read.files);
          return view === undefined ? { status: "unavailable" } : { status: "read", view };
        },
        write: async (windowId, input, signal) => {
          const authority = await projectPullRequestService.authorizePullRequest(
            windowId,
            input.target,
          );
          if (authority.status === "not-authorized") return { status: "refused" };
          if (authority.status !== "authorized" || viewedForge === undefined) {
            return { status: "unavailable" };
          }
          const canonical = authority.canonicalTarget ?? input.target;
          return viewedForge.write(
            {
              host: authority.host,
              projectId: canonical.projectId,
              owner: String(canonical.repositoryOwner),
              name: String(canonical.repositoryName),
              number: canonical.number,
              path: input.path,
              viewed: input.viewed,
              ...(input.headSha === undefined ? {} : { headSha: input.headSha }),
            },
            signal,
          );
        },
      },
      windowAuthorityStore: deps.windowAuthorityStore,
    });
    const pullRequestReviewRoutes = async (request: Request) =>
      (await reviewRoutes(request)) ?? (await guideRoutes(request));
    return {
      androidToolchainRoutes,
      appleToolchainRoutes,
      baseRouteCheckoutThreadService,
      /** Code's thread actions for a folder turn acting on a checkout thread in another Project. */
      checkoutThreadActionsFor: (input: Parameters<ThreadActionsForCaller>[0]) =>
        checkoutThreadActionsFor?.(input),
      checkoutThreadsToolsFor,
      codePullRequestWaitPort,
      codePullRequestWaitRoutes,
      workflowPullRequestObservation,
      codeSessionRoutes,
      outlivingCheckoutSessions,
      checkoutCompletedThreadSource,
      checkoutInactiveThreadSource,
      // The person's Keep threads that have an open pull request choice, for
      // the host's quiet-thread timer: the cache shows an open pull request
      // the thread delivers.
      checkoutThreadKeptForOpenPullRequest: (threadId: string): boolean => {
        const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
        return (
          thread !== undefined &&
          effectiveThreadSettleRules(
            persistence.readShellSettings()?.settings ?? defaultShellSettings(),
          ).keepOpen &&
          projectPullRequestService.openPullRequestsForThread(threadId, deliveredBy(thread))
            .length > 0
        );
      },
      codeOperationRuntime,
      isCheckoutThreadFollowUpOpen: (threadId: ThreadId) =>
        followUpAwaitsPerson(codeFollowUpService.read(threadId).followUp),
      checkoutThreadService,
      activeWorkProjects,
      codeActiveWorkForWindow,
      checkoutThreadReads,
      checkoutSiblingThreadEvidence: {
        threads: () => persistence.readThreadsWithCheckout(),
        thread: (threadId) => persistence.readThreadWithCheckout(threadId),
        runtimeWorks: (threadId) => persistence.readCheckoutRuntimeWorks(threadId),
        turnAwaitsPerson: (threadId) =>
          codeOperationRuntime?.turnAwaitsPerson?.(String(threadId)) === true ||
          threadAwaitsHarnessApproval(String(threadId)),
        decisionPending: codeAwaitsPersonsAnswer,
        mentions: {
          readTranscript: async (readerWindowId, threadId, options) =>
            await checkoutThreadMentionDirectory().readTranscript(
              readerWindowId,
              threadId,
              options,
            ),
        },
      } satisfies CheckoutSiblingThreadEvidence,
      checkoutTurnDecisions,
      listCodeWorkerRequests,
      mergedThreadPutAway,
      linkedIssueWriteBack,
      contributeCodeTools,
      registerCodeEditDiagnostics,
      contributeServerCodeTools,
      coordinatorService,
      coordinatorEscalations,
      coordinatorWakes,
      checkoutThreadWakeupPort,
      pullRequestMergeObserver,
      pullRequestReviewers,
      pullRequestReviewRoutes,
      pullRequestReviewService,
      repositoryTestProcessPort,
      routeCheckoutThreadService,
      onCheckoutTurnCancelled,
      terminalProcessPort,
    };
  });
}

export type CheckoutRuntimeWiring = Effect.Success<ReturnType<typeof wireCheckoutRuntime>>;

/**
 * Resolves the active working folder for a checkout turn's host media tools from
 * the thread's checkout (existing worktree or managed linked worktree),
 * approved extra folder, and pinned physical directory identity.
 */
export async function resolveCurrentCheckoutTurnRoot(input: {
  readonly thread: Pick<ThreadWithCheckout, "id" | "projectId">;
  readonly checkoutRoot: string | undefined;
  readonly pinnedCheckout?: (() => boolean) | undefined;
  readonly readThreadWithCheckout: ServerStart["persistence"]["readThreadWithCheckout"];
  readonly readProject: ServerStart["persistence"]["readProject"];
  readonly threadProjectAssetRoot: CanvasWiring["threadProjectAssetRoot"];
}): Promise<string | undefined> {
  if (input.checkoutRoot === undefined) return undefined;
  const current = input.readThreadWithCheckout(input.thread.id);
  const checkout = await input.threadProjectAssetRoot({
    mode: THREAD_ROUTE.checkout,
    threadId: String(input.thread.id),
    projectId: String(input.thread.projectId),
  });
  const project = input.readProject(input.thread.projectId);
  if (checkout === undefined || current === undefined || project?.type !== THREAD_ROUTE.checkout) {
    return undefined;
  }
  const selected = approvedWorkingFolderRoot(project, current.workingFolderId, checkout);
  if (selected === undefined) return undefined;
  const root = await resolveBoundThreadWorkingDirectory(
    selected,
    current.workingDirectory ?? decodeThreadWorkingDirectory("."),
  ).catch(() => undefined);
  return root === input.checkoutRoot && input.pinnedCheckout?.() !== false ? root : undefined;
}

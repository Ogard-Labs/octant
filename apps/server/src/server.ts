import { readToolEnabledChatThread, readToolEnabledChatView } from "./chat/chatToolAuthority";
import { AGENT_OAUTH_ROUTES } from "@octant/contracts/agent-access";
import { createConversationInputRoutes } from "./attachments/conversationInputRoutes";
import type { ConversationInputOwner } from "./attachments/conversationInputTransfer";
import type {
  ConversationInputQuery,
  ConversationInputReceipt,
} from "@octant/contracts/conversation-inputs";
import {
  decideProfileToolConstraint,
  defaultShellSettings,
  importCanvasHtmlPage,
  parseUnifiedDiff,
  isToolAllowedByAllowlist,
} from "@octant/domain";
import { resolveWorktreeSettingsForProject } from "@octant/domain/code-worktree-cleanup-policy";
import type { PlatformToolHostPort } from "@octant/plugin-api/platform-tools";
import {
  composeBuiltinPlatformToolSet,
  platformToolResultTaintsThread,
} from "@octant/plugin-host/platform-tools";
import { taintAppManagedToolResults } from "./providers/appManagedToolTaint";
import { effectiveContributedThemes } from "@octant/plugin-host/themes";
import { commandCredentialPostureAllowed } from "@octant/domain/command-credential-policy";
import { CommandCredentialBindings } from "./secretStores/commandCredentialBindings";
import { commandCredentialContext } from "./secretStores/commandCredentialContext";
import { commandCredentialRoutes } from "./secretStores/commandCredentialRoutes";
import { savedCredentialCommands } from "./secretStores/commandCredentialTools";
import {
  createCommandCredentialExecution,
  commandCredentialRecipientPin,
} from "./secretStores/commandCredentialExecution";
import {
  readCommandCredentialHistory,
  secretStoresJournal,
} from "./secretStores/secretStoresJournal";
import { makeSecretStoreBrokerClient } from "./secretStores/secretStoreBrokerClient";
import {
  type NativeHarnessSlotCandidate,
  decodeBrowserThreadId,
  decodeCanvasId,
  decodeProjectId,
  decodeImageGenerationScopeId,
  decodeWindowId,
  decodeChatThreadId,
  decodeChatTurnId,
  decodeThreadRetentionThreadId,
  decodeWorkTurnRequestId,
  decodeCodeThreadId,
  decodeCodeRelativePath,
  type ProjectHookThread,
  decodeWorkThreadId,
  decodeCodeOperationId,
  MAX_CODE_OPERATION_REPLAY_LIMIT,
} from "@octant/contracts";
import { randomUUID } from "node:crypto";
import { resolveSpeechEndpoint, resolveTranscriptionEndpoint } from "@octant/domain";
import {
  makeOpenAiCompatibleSpeechAdapter,
  transcriptionPreferencesOf,
} from "./speech/speechAdapter";
import { createAppleSpeechEngine } from "./speech/appleSpeechEngine";
import type { NarrationForTurn, NarrationPortForTurn } from "./speech/narrationTool";
import type { TranscriptionForTurn, TranscriptionPortForTurn } from "./speech/transcriptionTool";
import { ExtensionActivationScope } from "@octant/contracts/extensions";
import {
  contributedMediaToolsForTurn,
  type ContributedMediaToolsResolver,
} from "./mediaTools/mediaToolPlugins";
import { CredentialRequests } from "./credentials/credentialRequests";
import { createCredentialRequestRoutes } from "./credentials/credentialRequestRoutes";
import { registeredCredentialOperations } from "./credentials/credentialRequestTools";
import { createCredentialTool } from "./credentials/credentialTool";
import { createCodeToolHostPort } from "./credentials/codeToolHost";
import { wireChildTools } from "./wiring/childTools";
import { CHILD_AUTHORITY_AGGREGATES } from "./agentRun/agentRunChildTools";
import { OCTANT_CREDENTIAL_TOOL } from "@octant/contracts/credential-request";
import {
  startupFailedOutput,
  UNCLASSIFIED_STARTUP_FAILURE,
  withStartupFailureReason,
} from "./startupFailureReason";
import { Effect, Schema, Scope } from "effect";
import { WorkFileListingService } from "./work/workFileListingService";
import { WorkThreadService } from "./work/workThreadService";
import type { ThreadFolderStatusReader } from "./threadFolders/threadFolderService";
import type { SidebarThreadStatusInput } from "@octant/domain/sidebar-thread-status-policy";
import { threadShelf, threadWoke } from "@octant/domain/thread-completion-policy";
import { WorkTurnService } from "./work/workTurnService";
import { workSessionKey } from "./work/workTurnRuntime";
import { CodeService } from "./code/codeService";
import { ProjectHookService } from "./projectHooks/projectHookService";
import { createProjectHookRunner } from "./projectHooks/projectHookRunner";
import { createProjectHookRoutes } from "./projectHooks/projectHookRoutes";
import { threadWorkingDirectoryCurrent } from "./threadWorkingDirectoryAuthority";
import { createProjectHookJournal } from "./projectHooks/projectHookJournal";
import { codeSessionKey } from "./code/codeOperationRuntime";
import { isRoutineHostScope } from "./routineHostScope";
import { lowerScriptedWorkflowLevel } from "@octant/domain/scripted-workflow-policy";
import type { ScriptedWorkflowLevel } from "@octant/contracts/scripted-workflows";
import { platformToolOfferedUnderScope, turnScopeCurrent } from "./turnScope";
import { createThreadWaitsRouteHandler } from "./threadWaits/threadWaitsRoutes";
import { safeParentThreadId, ThreadWaitsService } from "./threadWaits/threadWaitsService";
import { agentRunNameForPerson } from "./sideTasks/threadUnfinishedWork";
import { makePublishedSnapshotSource } from "./publishedSnapshotSource";
import { makeConnectorAppSource } from "./connectorAppSource";
import type { ConnectorAppReadsSlot } from "./extensions/connectorAppToolCalls";
import { readThreadConnectorApp } from "./persistence/threadConnectorAppStore";
import { readChatThreadWindow, readChatAttempt } from "./persistence/chatProjection";
import { hasChatOrCodeThreads } from "./persistence/shellProjection";
import { startPlannerStatisticsRefresh } from "./persistence/plannerStatistics";
import { makeClaudeLibraryPublishes } from "./claudeLibraryPublishes";
import { assertReadableChatThread } from "./chat/chatService";
import { readFullDirectDevices } from "./persistence/remoteAccessProjection";
import { createContinueOnDesktopRoutes } from "./continueOnDesktopRoutes";
import { continuationResolver } from "./continuationDesign";
import { previewHtmlForThread, publishedVisualText } from "./canvas/htmlVisualPreview";
import { activeProjectOfMode } from "./canvasRoutes";
import { createThreadReadAuthority } from "./threadReadAuthority";
import { createThreadNextMessagesRoutes } from "./followUps/threadNextMessagesRoutes";
import {
  CANVAS_DESIGN_FRAME_MAX_HEIGHT,
  CANVAS_DESIGN_FRAME_MIN_HEIGHT,
  CANVAS_SCHEMA_VERSION,
  LOCAL_HOST_ID,
  decodeCanvasActor,
  decodeThreadMessageQueueScope,
  type DiagnosticLanguageServers,
  type ProviderExecutionPolicy,
  type PublishedSnapshotRunRequest,
  type ThreadMessageQueueCommand,
  type ThreadMessageQueueReadResult,
  type ThreadMessageQueueResult,
  type ThreadMessageQueueScope,
  type WindowId,
} from "@octant/contracts";
import type { ConnectorAppRunRequest } from "@octant/contracts/connector-apps";
import { createStructuredOutputHostPort } from "./structuredOutput/structuredOutputService";
import {
  createMidTurnMessageHostPort,
  type MidTurnMessageDeliveryResult,
} from "./midTurnMessage/sendToUserTools";
import { createProjectsHostPort } from "./projects/projectAgentTools";
import { createEnvironmentHostPort } from "./environment/environmentAgentTools";
import { createThemeHostPort } from "./theme/themeAgentTools";
import {
  createHtmlVisualHostPort,
  createHtmlVisualTools,
  type HtmlVisualToolDeps,
} from "./canvas/htmlVisualTools";
import { MAX_CHAT_ATTACHMENT_BYTES } from "./chat/chatAttachmentStore";
import { MAX_CODE_FILE_BODY_SIZE } from "./codeRoutes";
import { existsSync, statSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { resolveScratchRoot } from "@octant/host-runtime/paths";
import {
  keepsThreadRuntimeScratch,
  ThreadRuntimeScratch,
  watchThreadRuntimeScratch,
} from "./providers/providerRuntimeScratch";
import {
  agentShellCommandRunning,
  routineTargetsScratchProject,
  ScratchFolderCleanup,
  scratchFolderCleanupLog,
  scratchThreadFacts,
  scratchThreadHasWork,
  type ScratchThreadWorkPorts,
} from "./scratchFolders";
import { OCTANT_LOCAL_ACTOR_ID } from "./shellService";
import { join } from "node:path";
import { CANVAS_PREVIEW_ASSET_FOLDER, CANVAS_PREVIEW_PAGE } from "./canvas/canvasPreviewRenderer";
import { healthResponse, hostActivity } from "./health";
import {
  buildDesktopAgentWorkSnapshot,
  createDesktopAgentWorkRouteHandler,
  type DesktopAgentWorkRouteOptions,
} from "./desktopAgentWorkRoutes";
import { createHostKeepAwake, serverHoldsKeepAwake } from "./hostKeepAwake";
import {
  Persistence,
  type PersistenceService,
  PersistenceStartupFailed,
} from "./persistence/persistenceService";
import { readThreadPurgeTombstone } from "./persistence/threadRetentionProjection";
import { LatencyStatsProjection } from "./latencyStatsProjection";
import { HostHealthRecorder } from "./metrics/hostHealthRecorder";
import {
  isAllowedRendererOrigin,
  isForeignLoopbackOrigin,
  isLoopbackHostname,
} from "./shellRoutes";
import {
  createCodeThreadMentionDirectory,
  ThreadMentionService,
} from "./chat/threadMentionService";
import { FileMentionService } from "./fileMentionService";
import { listHosts } from "@octant/domain";
import { localHostDisplayName } from "./localHostDisplayName";
import { isPrivateListenerFailureCode, type PrivateListenerFailureCode } from "./privateListener";
import { type ConfiguredProviderDriverOptions, wireProviders } from "./wiring/providers";
import {
  type OctantServer,
  ServerStartupFailed,
  type StartOctantServerOptions,
} from "./wiring/serverShape";
import { wireAuthority } from "./wiring/authority";
import { wireAgentRuns } from "./wiring/agentRuns";
import { wireIntegrations } from "./wiring/integrations";
import { wireUsage } from "./wiring/usage";
import { wireComputerUse } from "./wiring/computerUse";
import { wireWorkspace } from "./wiring/workspace";
import { wireFoundations } from "./wiring/foundations";
import { wireHarnessState } from "./wiring/harnessState";
import { wireWorkRequestState } from "./wiring/workRequestState";
import { wireCode } from "./wiring/code";
import { threadHasWork } from "./code/threadCleanupWork";
import { wireBrowser } from "./wiring/browser";
import { BROWSER_SECRET_CONSUMER } from "./browser/browserToolDefinition";
import { browserSecretOrigin } from "./browser/browserToolOperations";
import { readThreadExternalContentTaintVersion } from "./context/externalContentTaintProjection";
import { WEBHOOK_SECRET_CONSUMER } from "./automation/routineProposalTools";
import { wireCodeRuntime } from "./wiring/codeRuntime";
import { wireShip } from "./wiring/ship";
import { wireDevices } from "./wiring/devices";
import { wireCodeTooling } from "./wiring/codeTooling";
import {
  codeThreadSecrets,
  codeThreadUsesHandle,
  wireThreadSecrets,
  type ThreadSecretTurnFacts,
} from "./wiring/threadSecrets";
import { wireHarness } from "./wiring/harness";
import { wireChat } from "./wiring/chat";
import { wireWork } from "./wiring/work";
import { workAgentTerminalId } from "./work/workAgentTerminal";
import { wireContinuation } from "./wiring/continuation";
import { wireZen } from "./wiring/zen";
import { wireContext } from "./wiring/context";
import { wireWorkFiles } from "./wiring/workFiles";
import { wireCloudDocuments } from "./wiring/cloudDocuments";
import { wireProviderCloudSessions } from "./wiring/providerCloudSessions";
import { wireCanvas } from "./wiring/canvas";
import { wireAutomation } from "./wiring/automation";
import { ROUTINE_HOST_SCOPE_ID } from "./routineHostScope";
import {
  createScriptedWorkflowEngine,
  type ScriptedWorkflowEngine,
} from "./scriptedWorkflows/scriptedWorkflowEngine";
import { openScriptedWorkflowWorkerPort } from "./scriptedWorkflows/scriptedWorkflowWorkerLauncher";
import {
  createScriptedWorkflowCodeReceiver,
  createScriptedWorkflowWorkReceiver,
  type ScriptedWorkflowHost,
} from "./scriptedWorkflows/scriptedWorkflowHost";
import { hasThreadRecord } from "./code/leftoverCreationSweep";
import {
  createScriptedWorkflowsHostPort,
  refuseScriptedWorkflowToolInHostScope,
  scriptedWorkflowLevelOfCodeAccess,
  scriptedWorkflowToolOffered,
  type ScriptedWorkflowToolSource,
} from "./scriptedWorkflows/scriptedWorkflowTools";
import { integrationEventSources } from "./integration/integrationEventSources";
import { wireThreadNotifications } from "./wiring/notifications";
import { wireWorkRequests } from "./wiring/workRequests";
import { wireRoutes } from "./wiring/routes";
import { wireRemote } from "./wiring/remote";
import { createAgentGrantRouteSlot } from "./agentAccess/agentGrantRoutes";
import { createPairedDeviceRouteSlot } from "./remote/pairedDeviceRouteSlot";
import { createHubActScopeSlot } from "./hub/hubActScope";
import { createHostSiblingThreadsSlot } from "./siblingThreads/hostSiblingThreadSource";
import type { ThreadReadToolPort } from "./siblingThreads/threadLifecyclePort";
import type { WorkThreadActionsSlot } from "./siblingThreads/crossProjectLaunch";
import type { NavigatorStopSlot } from "./navigatorAssistant/navigatorTools";
import { createThreadFolderHostPort } from "./threadFolders/threadFolderTools";
import { wireReplica } from "./wiring/replica";
import { createPrefixRouteDispatcher } from "./wiring/routeDispatch";

export { MAX_CHAT_ATTACHMENT_BYTES };

export { MAX_CODE_FILE_BODY_SIZE };

export {
  createRemoteRequestFacts,
  deriveRemoteSourceKey,
  classifyRemoteSourceClass,
  normalizePeerAddress,
  resetProcessRequestFactsSaltForTests,
} from "./remoteRequestFacts";

type InjectedStartOptions = StartOctantServerOptions & {
  readonly acquirePersistence: Effect.Effect<PersistenceService, PersistenceStartupFailed>;
};
export { admittedParentChatContext, createAgentRunControlWorkspace } from "./wiring/agentRuns";
export { sameCanvasSkillScope } from "./wiring/canvas";
export {
  createExistingWorktreeCodeCheckoutObservation,
  createExistingWorktreeCodeFileRootAuthority,
  deriveExistingWorktreeCheckoutId,
  plainFolderCheckoutIdentity,
} from "./wiring/code";
import { resolveWebAssetsPath } from "./webAssetsPath";
export { resolveWebAssetsPath };
export { stableAppleRootId } from "./wiring/devices";
export { makeConfiguredProviderDriver, pathIsProjectConfined } from "./wiring/providers";
export {
  MAX_JSON_REQUEST_BODY_SIZE,
  MAX_REQUEST_BODY_SIZE,
  ServerStartupFailed,
} from "./wiring/serverShape";
export type {
  OctantServer,
  RemoteListenerTrust,
  RemoteSourceClass,
  RequestTransportFacts,
  Serve,
  ServeOptions,
  StartOctantServerOptions,
} from "./wiring/serverShape";

/** How long after the listener binds the sweeps that read every Code thread start. */
const CODE_THREAD_SWEEPS_START_DELAY_MS = 10_000;

export function startOctantServer(
  options: InjectedStartOptions,
): Effect.Effect<OctantServer, PersistenceStartupFailed | ServerStartupFailed, Scope.Scope>;
export function startOctantServer(
  options: StartOctantServerOptions,
): Effect.Effect<
  OctantServer,
  PersistenceStartupFailed | ServerStartupFailed,
  Persistence | Scope.Scope
>;
export function startOctantServer(
  options: StartOctantServerOptions,
): Effect.Effect<
  OctantServer,
  PersistenceStartupFailed | ServerStartupFailed,
  Persistence | Scope.Scope
> {
  if (!isLoopbackHostname(options.hostname)) {
    return Effect.fail(
      new ServerStartupFailed({
        category: "server-unavailable",
        message: "Octant only binds the local server to loopback.",
      }),
    );
  }
  return Effect.gen(function* () {
    const persistence = yield* options.acquirePersistence ?? Persistence;
    const status = persistence.status();
    if (status.state !== "current" || status.integrity !== "ok") {
      return yield* Effect.fail(
        new PersistenceStartupFailed({
          category: "recovery-required",
          message: "Octant storage requires recovery before startup.",
        }),
      );
    }
    const latencyStats = new LatencyStatsProjection();
    for (const fact of persistence.projectionCatchUp) {
      latencyStats.record("projection-catch-up", fact.durationMs);
    }
    const hostHealth = new HostHealthRecorder({
      path: join(persistence.dataDirectory, "host-health.sqlite3"),
      latencyWindow: () => latencyStats.takeWindow(),
      derivedViewLag: () => persistence.journal.derivedViewLag(),
      // The main file's size on disk, not page_count * page_size: in WAL mode
      // the page count includes pages that still live in the write-ahead log.
      databaseBytes: () => {
        const row = persistence.connection
          .prepare("SELECT file FROM pragma_database_list WHERE name = 'main'")
          .get();
        if (typeof row !== "object" || row === null || !("file" in row)) return undefined;
        if (typeof row.file !== "string" || row.file === "") return undefined;
        try {
          return statSync(row.file).size;
        } catch {
          return undefined;
        }
      },
    });
    const stopHostHealth = hostHealth.start();
    yield* Effect.addFinalizer(() => Effect.sync(stopHostHealth));

    const serve = options.serve;
    if (serve === undefined) {
      return yield* Effect.fail(
        new ServerStartupFailed({
          category: "server-unavailable",
          message: "Octant did not select a local server runtime.",
        }),
      );
    }
    const version = options.version ?? "0.0.0-dev";
    const startedAt = Date.now();

    const {
      conversationInputTransfer,
      browserAuthority,
      codeBoardEventStore,
      codeRepository,
      codeSessionConversation,
      codeEvidence,
      externalLinkedWorktrees,
      hostMemoryGuard,
      readResourceMemory,
      isProjectPolicyTargetAllowed,
      personDevices,
      providerRuntimeRegistry,
      selectCodeConversation,
      workArtifactProjection,
      workCoordinatorProjection,
      workThreadProjection,
      workTurnProjection,
      workTurnSnapshots,
      workTurnsCutOffByRestart,
      threadWakeups,
      usageLimitHandoffContinuation,
      hostDrain,
      resolveThreadStrict,
      resolveProjectStrict,
      resolveHostStrict,
    } = wireFoundations({ latencyStats, options, persistence });
    // Closed on every exit, a failed start included: a keeper left subscribed
    // with its timer pending could save this start's memory under a later
    // start's journal head. A clean stop closes it earlier; a second close
    // saves nothing.
    yield* Effect.addFinalizer(() => Effect.sync(() => workTurnSnapshots.close()));
    // The member's Act item, which bounds what a device only the hub
    // introduced may do in a Project here. The routes that read it are built
    // before the hub side, which binds it once its spoke link exists.
    const hubActScopeSlot = createHubActScopeSlot();
    const hostSiblingThreadsSlot = createHostSiblingThreadsSlot();
    const navigatorStopSlot: NavigatorStopSlot = {};
    // A connector app's calls read the thread as its page is found; the
    // Canvas wiring below binds the reads.
    const connectorAppReads: ConnectorAppReadsSlot = {};
    const {
      agentRunParentAuthority,
      agentRunRequestOwner,
      agentRunPersistence,
      agentRunsCutOffByRestart,
      toolEffectLedger,
      androidInputGrants,
      automationEventStore,
      bindingReceiptStore,
      browserCaptureStore,
      browserCaptures,
      browserModelBindings,
      codeActiveTurns,
      codeApprovalStore,
      codeParentActiveTurn,
      codeSessionAuthority,
      extensionToolApprovalService,
      isPairedDeviceScope,
      isRestrictedDeviceScope,
      isPersonPairedDeviceCurrent,
      isPairedDeviceSessionCurrent,
      isAuthenticatedPairedDeviceSessionCurrent,
      liveTurns,
      machineChangeFeed,
      threadReadPositionService,
      onAgentRunExecutionAccepted,
      onThreadArchived,
      onWaitingAsk,
      waitingAskAnnouncement,
      onWindowRevoked,
      personMemory,
      conversationOwnershipSlot,
      personMemoryAccess,
      personMemoryRoutes,
      octantInstructions,
      octantInstructionsRoutes,
      reviewFlows,
      reviewFlowsRoutes,
      modelRoleNamesSlot,
      protectedFilesRoutes,
      sandboxRestrictionsRoutes,
      todoRoutes,
      processAuthorityNow,
      processAuthorityTime,
      routineProposalService,
      imageGenerationOffers,
      videoOffers,
      serviceOffers,
      speechGates,
      threadNarration,
      threadTranscription,
      simulatorInputGrants,
      unsubscribeMachineChanges,
      unsubscribeThreadArchivals,
      windowAuthorityStore,
    } = wireAuthority({
      personDevices,
      workThreadProjection,
      browserAuthority,
      resolveThreadStrict,
      // Deferred: Work's running turns are wired later in this scope.
      runningWorkTurnAccess: (threadId) => runningWorkTurnAccess(threadId),
      runningWorkTurnSandbox: (threadId) => runningWorkTurnSandbox(threadId),
      options,
      persistence,
    });
    // Each thread's durable folder for its runtime's own scratch, removed with
    // the thread.
    const threadRuntimeScratch = new ThreadRuntimeScratch({
      dataDirectory: persistence.dataDirectory,
      platform: process.platform,
      uid: process.getuid?.(),
      home: homedir(),
      leavesNoTrace: (thread) => personMemory.leavesNoTrace(thread),
      onDiagnostic: (message) => Effect.runSync(Effect.logWarning(message)),
    });
    const unsubscribeRuntimeScratch = watchThreadRuntimeScratch(
      persistence.journal,
      threadRuntimeScratch,
    );
    const {
      agentRunInteractions,
      cloudMachineServers,
      serverAttachmentCleanup,
      serverConnection,
      serverProjectStore,
      serverRegistry,
      serverSshKeys,
      shieldHolder,
      nativeHarnessApprovals,
      nativeHarnessQuestions,
      nativeHarnessSessions,
      onHarnessQuestionAsked,
      onHarnessQuestionSettled,
      threadAwaitsHarnessQuestion,
    } = wireHarnessState({
      agentRunParentAuthority,
      agentRunRequestOwner,
      agentRunPersistence,
      onThreadArchived,
      options,
      persistence,
      resolveThreadStrict,
      workThreadProjection,
    });
    // A host the desktop app does not own keeps its own computer awake while
    // agents work; the desktop's hold covers the one it owns.
    const hostKeepAwake = serverHoldsKeepAwake(options.serviceMode)
      ? createHostKeepAwake()
      : undefined;
    yield* Effect.addFinalizer(() => Effect.sync(() => hostKeepAwake?.dispose()));
    const {
      agentRunAdmission,
      agentRunChildWorktree,
      agentRunLiveConversations,
      agentRunOrchestration,
      agentRunProcessSupervisor,
      agentRunRouteDependencies,
      readObservationsForThreads,
      agentRunSessionStore,
      agentRunSettingsRoutes,
      keepAwakePolicy,
      hostResourceBudget,
      agentsManagedToolsFor,
      capacityScheduler,
      childCodeThreads,
      childResources,
      childToolHost,
      contributeChildTools,
      coordinatorWorkersHolder,
      externalContentIngestionStore,
      parentRunsAtFullAccess,
      threadStandingAnswers,
      managedWorktreeReceipts,
      managedWorktreeSetReceipts,
      nativeHarnessRouter,
      nativeHarnessRoutingStore,
      computerLinksHolder,
      readHostCapabilities,
      agentMentionSearch,
      runtimeOutsideContentMarks,
      sideTasks,
      sideTaskAgents,
      sideTaskReports,
      sideTaskReportAdmission,
      helperQuestions,
      threadUnfinishedWork,
      threadUnfinishedWorkHost,
      hostStartedAt,
      finishedReceipts,
      spendCeiling,
      spendCeilingHolder,
      structuredOutputs,
      threadAwaitsHarnessApproval,
      threadFollowUpSuggestions,
      turnMetrics,
    } = wireAgentRuns({
      projectGithubAccounts: () => projectGithubAccounts,
      workCoordinatorProjection,
      threadRuntimeScratch,
      hostDrain,
      isPairedDeviceScope,
      isRestrictedDeviceScope,
      resolveThreadStrict,
      readResourceMemory,
      agentRunParentAuthority,
      agentRunPersistence,
      agentRunRequestOwner,
      toolEffectLedger,
      codeBoardEventStore,
      codeParentActiveTurn,
      codeRepository,
      codeSessionAuthority,
      configuredDriverOptions: (): ConfiguredProviderDriverOptions => configuredDriverOptions,
      externalLinkedWorktrees,
      // Deferred: Work's running turns are wired later in this scope.
      runningWorkTurnAccess: (threadId) => runningWorkTurnAccess(threadId),
      runningWorkTurnSandbox: (threadId) => runningWorkTurnSandbox(threadId),
      onAgentRunWaitStateChanged: () =>
        machineChangeFeed.publish([
          "thread-follow-ups",
          "chat-navigation",
          "work-navigation",
          "code-navigation",
        ]),
      isProjectPolicyTargetAllowed,
      liveTurns,
      modelRoleNamesSlot,
      nativeHarnessSessions,
      nativeHarnessApprovals,
      nativeHarnessQuestions,
      onHarnessQuestionSettled,
      agentRunInteractions,
      onAgentRunExecutionAccepted,
      options,
      persistence,
      personMemoryAccess,
      providerRuntimeRegistry,
      selectCodeConversation,
      shieldHolder,
      windowAuthorityStore,
      workThreadProjection,
      workTurnProjection,
      ...(hostKeepAwake === undefined ? {} : { hostKeepAwakeStatus: () => hostKeepAwake.status() }),
    });
    yield* Effect.addFinalizer(() => Effect.sync(() => hostResourceBudget.dispose()));
    // What a child run started stops when a fact its grant rests on changes,
    // not at its next call: a parent moved to Plan, archived, or relinked.
    const unsubscribeChildAuthority = persistence.journal.subscribeCommitted((append) => {
      if (append.events.some((event) => CHILD_AUTHORITY_AGGREGATES.has(event.aggregateType)))
        setImmediate(() => void childResources.settle()).unref?.();
    });
    onWindowRevoked(() => void childResources.settle());
    yield* Effect.addFinalizer(() => Effect.sync(unsubscribeChildAuthority));
    yield* Effect.addFinalizer(() => Effect.promise(() => childResources.close()));
    const {
      agentMessageProjection,
      agentMessageService,
      cacheStats,
      consumeCreateFromIssueFramed,
      forgeAccounts,
      gistConnection,
      githubAuthenticationPort,
      projectGithubAccounts,
      githubCapabilityService,
      githubCataloguePort,
      githubExtensionSnapshot,
      githubIntegrationIsEffective,
      githubIssueContextService,
      githubReadToolService,
      linearReadToolService,
      linkedIssues,
      linearRoutineEventSources,
      githubRoutes,
      gitlabRoutes,
      integrationRoutes,
      credentialOperations,
      linearConnected,
      linearIssueContextService,
      onGithubPullRequestsUnreadable,
      githubAdmittedHosts,
      forgeRouter,
      gitlabMergeRequestReads,
      peekCreateFromIssueFramed,
      repositoryActivitySource,
      pullRequestMergeSource,
      siblingThreadsService,
      terminalSessionImports,
      terminalSessionRoutes,
      threadOutsideContentMarks,
      trackerMentionTrackers,
      toolEgressRules,
      providerRuntimeNetwork,
      safeNetworkRoutes,
      safeNetworkStore,
    } = yield* wireIntegrations({
      managedWorktreeReceipts,
      managedWorktreeSetReceipts,
      codeActiveTurns,
      codeRepository,
      externalContentIngestionStore,
      externalLinkedWorktrees,
      options,
      persistence,
      shieldHolder,
      windowAuthorityStore,
      workThreadProjection,
    });
    // Language-server tooling is wired later in this scope; both Diagnostics
    // exports and managed-worktree removals reach it through these slots once ready.
    const languageServerCountsSlot: {
      current?: () => DiagnosticLanguageServers | undefined;
    } = {};
    const languageServerCheckoutRemovedSlot: {
      current?: (checkoutId: string) => void;
    } = {};
    const {
      diagnosticsExportRoutes,
      spendCeilingRoutes,
      usageDashboardRoutes,
      usageRoutes,
      validationEventStore,
      zenEventStore,
    } = wireUsage({
      cacheStats,
      hostHealth,
      languageServers: () => languageServerCountsSlot.current?.(),
      latencyStats,
      persistence,
      spendCeilingHolder,
      turnMetrics,
      version,
      windowAuthorityStore,
    });
    const {
      computerToolsFor,
      computerUseProcess,
      computerUseRoutes,
      computerUseRuntime,
      computerUseTools,
      threadDesktopDestination,
      desktopPaneRoutes,
      desktopLeases,
      installDesktopPreviewRequest,
      installRememberComputerUseApp,
      installThreadSecrets,
      desktopRecipeKeys,
      launchSessionRoutes,
      machineChangeRoutes,
      offeredDesktopProviders,
      stopComputerSettingsWatch,
      stopDesktopLeases,
      webAssets,
    } = wireComputerUse({
      childResources,
      childToolHost,
      contributeChildTools,
      isPairedDeviceScope,
      isRestrictedDeviceScope,
      resolveThreadStrict,
      // Deferred: Work's running turns are wired later in this scope.
      runningWorkTurnAccess: (threadId) => runningWorkTurnAccess(threadId),
      // Deferred like the line above: the store is built with Work's request state.
      answeredElsewhere: (threadId) => turnsAnsweredElsewhere.mark(threadId),
      onWindowRevoked,
      browserAuthority,
      codeRepository,
      externalContentIngestionStore,
      externalLinkedWorktrees,
      machineChangeFeed,
      managedWorktreeReceipts,
      managedWorktreeSetReceipts,
      options,
      persistence,
      processAuthorityNow,
      processAuthorityTime,
      providerRuntimeRegistry,
      threadStandingAnswers,
      validationEventStore,
      windowAuthorityStore,
      workThreadProjection,
    });
    const threadFolderStatusReaderSlot: { current?: ThreadFolderStatusReader } = {};
    const {
      authorizeWorkThreadForWindow,
      codeBoardPlanProgressSource,
      contextHarness,
      gitEnvironmentPort,
      gitObservationPort,
      keptImageChoices,
      keptVideoChoices,
      githubCloneRoutes,
      githubRepositoryObservationPort,
      goalRoutes,
      goalService,
      managedCloneProcessPort,
      managedCloneService,
      planRoutes,
      planService,
      playbookRoutes,
      playbookService,
      projectBindingRoutes,
      projectMemoryAccess,
      projectRootPort,
      projectService,
      replyDetailRoutes,
      shellRoutes,
      shellService,
      spendCeilingService,
      themeRoutes,
      themeService,
      threadFolderRoutes,
      threadReadPositionRoutes,
      threadFolderService,
      workProjectStatusFiles,
      workProjectStatusReader,
    } = yield* wireWorkspace({
      threadReadPositionService,
      agentRunPersistence,
      structuredOutputs,
      imageGenerationOffers,
      videoOffers,
      isPairedDeviceScope,
      isRestrictedDeviceScope,
      machineChangeFeed,
      onThreadArchived,
      onWaitingAsk,
      onWindowRevoked,
      serverProjectStore,
      bindingReceiptStore,
      projectGithubAccounts,
      githubCapabilityService,
      githubAdmittedHosts,
      githubExtensionSnapshot,
      githubIntegrationIsEffective,
      desktopRecipeKeys,
      offeredDesktopProviders,
      options,
      persistence,
      providerRuntimeRegistry,
      readThreadStatus: (mode, threadIds, nowIso) =>
        threadFolderStatusReaderSlot.current?.(mode, threadIds, nowIso) ?? new Map(),
      resolveProjectStrict,
      spendCeilingHolder,
      windowAuthorityStore,
      workThreadProjection,
    });
    installRememberComputerUseApp(shellService);
    const {
      decisionAttention,
      runningWorkTurnAccess,
      runningWorkTurnSandbox,
      runningWorkTurns,
      turnsAnsweredElsewhere,
      workRequestRuntime,
      workLevelChangeHolder,
      declineReasonHolder,
      workRequestService,
      workShieldHolder,
    } = wireWorkRequestState({
      persistence,
      workThreadProjection,
      codeActiveTurns,
      planService,
    });
    const {
      agentPluginMcpSessionManager,
      connectorHistory,
      connectorAppNoteOff,
      bindCodeToolHost,
      githubRoutineEventSources,
      chatAttachmentStore,
      chatDataDirectory,
      claudeResumeIdentityStore,
      codeThreadDrivers,
      configuredDriverOptions,
      credentialBroker,
      credentialResolver,
      discoveryRoutes,
      canvasExportWorkerOptions,
      cloudMachineWorkerOptions,
      mediaToolWorkerOptions,
      extensionActivationService,
      extensionApiService,
      extensionLifecycleService,
      extensionPackageStore,
      extensionRoutes,
      providerToolingRoutes,
      generatedImageStore,
      imageJobService,
      videoJobService,
      localUsageHistoryRoutes,
      managedCodeThreadCreation,
      managedWorktreeRefsList,
      managedWorktreeBranchNames,
      worktreePreparation,
      childWorktreeSources,
      resolveChildWorktree,
      managedWorktreeSourcePreview,
      nativeHarnessLeadFallback,
      nativeHarnessProviderSearchGrants,
      nativeHarnessTranscripts,
      probeProviderForThreads,
      verifyModelToolsOnFirstUse,
      localPluginImportReceipts,
      providerDataDirectory,
      providerOAuthRoutes,
      providerRoutes,
      providerService,
      providerFolderDiscoveryPorts,
      providerUsageLimitsRoutes,
      providerUsageLimitsService,
      refreshStandaloneSkills,
      resolveSelectedExtensions,
      effectiveSkills,
      pinnedExtensionIds,
      newThreadOfferIds,
      connectorOff,
      reviewedModelManifest,
      managedWorktreeService,
      managedWorktreeSetService,
      managedWorktreeReclaim,
      bindPullRequestMergedPredicate,
      skillDiscoveryService,
      providerAvailabilityMarks,
    } = yield* wireProviders({
      answeredElsewhere: turnsAnsweredElsewhere.mark,
      runtimeScratch: threadRuntimeScratch,
      connectorAppReads,
      personDevices,
      hubActScopeSlot,
      toolEffectLedger,
      resolveThreadStrict,
      resolveHostStrict,
      hostResourceBudget,
      serverProjectStore,
      serverRegistry,
      providerRuntimeNetwork,
      providerRuntimeRegistry,
      workRequestRuntime,
      agentRunChildWorktree,
      agentRunProcessSupervisor,
      agentRunSessionStore,
      codeRepository,
      computerUseProcess,
      extensionToolApprovalService,
      externalContentIngestionStore,
      externalLinkedWorktrees,
      githubExtensionSnapshot,
      isRestrictedDeviceScope,
      latencyStats,
      managedWorktreeReceipts,
      managedWorktreeSetReceipts,
      capacityScheduler,
      nativeHarnessRouter,
      nativeHarnessSessions,
      options,
      persistence,
      processAuthorityNow,
      processAuthorityTime,
      spendCeilingService,
      version,
      windowAuthorityStore,
      workThreadProjection,
    });
    const narrationPortForTurn: NarrationPortForTurn = (turn) =>
      threadNarration.portForTurn({
        ...turn,
        strict: () => resolveThreadStrict(String(turn.scopeId)),
        offers: serviceOffers,
        gates: speechGates,
        endpoint: () =>
          resolveSpeechEndpoint(
            persistence.readShellSettings()?.settings.voice.synthesis,
            persistence.readProviderInstances(),
          ),
        adapter: ({ instance }) =>
          makeOpenAiCompatibleSpeechAdapter({
            instance,
            ...(credentialResolver === undefined ? {} : { credentialResolver }),
          }),
      });
    const narrationForTurn: NarrationForTurn = (turn) =>
      threadNarration.forTurn({
        ...turn,
        strict: () => resolveThreadStrict(String(turn.scopeId)),
        offers: serviceOffers,
        gates: speechGates,
        endpoint: () =>
          resolveSpeechEndpoint(
            persistence.readShellSettings()?.settings.voice.synthesis,
            persistence.readProviderInstances(),
          ),
        adapter: ({ instance }) =>
          makeOpenAiCompatibleSpeechAdapter({
            instance,
            ...(credentialResolver === undefined ? {} : { credentialResolver }),
          }),
      });
    const transcriptionPortForTurn: TranscriptionPortForTurn = (turn) =>
      threadTranscription.portForTurn({
        ...turn,
        strict: () => resolveThreadStrict(String(turn.scopeId)),
        offers: serviceOffers,
        gates: speechGates,
        endpoint: () =>
          resolveTranscriptionEndpoint(
            persistence.readShellSettings()?.settings.voice ?? {},
            persistence.readProviderInstances(),
          ),
        preferences: () =>
          transcriptionPreferencesOf(persistence.readShellSettings()?.settings.voice ?? {}),
        adapter: ({ instance }, preferences) =>
          makeOpenAiCompatibleSpeechAdapter({
            instance,
            transcriptionPreferences: preferences,
            ...(credentialResolver === undefined ? {} : { credentialResolver }),
          }),
      });
    const transcriptionForTurn: TranscriptionForTurn = (turn) =>
      threadTranscription.forTurn({
        ...turn,
        strict: () => resolveThreadStrict(String(turn.scopeId)),
        offers: serviceOffers,
        gates: speechGates,
        uuid: randomUUID,
        recordExternalContentIngestion: (mark) => externalContentIngestionStore.record(mark),
        endpoint: () =>
          resolveTranscriptionEndpoint(
            persistence.readShellSettings()?.settings.voice ?? {},
            persistence.readProviderInstances(),
          ),
        preferences: () =>
          transcriptionPreferencesOf(persistence.readShellSettings()?.settings.voice ?? {}),
        adapter: ({ instance }, preferences) =>
          makeOpenAiCompatibleSpeechAdapter({
            instance,
            transcriptionPreferences: preferences,
            ...(credentialResolver === undefined ? {} : { credentialResolver }),
          }),
      });
    const decodeMediaToolsScope = Schema.decodeUnknownSync(ExtensionActivationScope);
    const contributedMediaTools: ContributedMediaToolsResolver = (input) =>
      contributedMediaToolsForTurn({
        worker: mediaToolWorkerOptions,
        snapshot: () =>
          extensionActivationService.resolve(extensionApiService.snapshot(), {
            scope: decodeMediaToolsScope({
              hostId: LOCAL_HOST_ID,
              mode: input.port.turn.mode,
              projectId: input.projectId,
              threadId: input.threadId,
              providerFamily: "media-tools",
            }),
          }),
        port: input.port,
        threadId: input.threadId,
        ...(input.toolConstraints === undefined ? {} : { toolConstraints: input.toolConstraints }),
        recordExternalContentIngestion: (mark) => externalContentIngestionStore.record(mark),
        uuid: randomUUID,
      });
    const commandBroker =
      options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
        ? undefined
        : makeSecretStoreBrokerClient({
            url: options.credentialBrokerUrl,
            token: options.credentialBrokerToken,
          });
    const {
      rememberedThreadSecrets,
      threadSecrets,
      threadSecretRoutes,
      pairedThreadSecretRoutes,
      threadSecretScopeCurrent,
    } = wireThreadSecrets({
      answeredElsewhere: turnsAnsweredElsewhere.mark,
      options,
      persistence,
      machineChangeFeed,
      onThreadArchived,
      onWaitingAsk,
      onWindowRevoked,
      processAuthorityTime,
      windowAuthorityStore,
      workThreadProjection,
      browserAuthority,
      isPairedDeviceScope,
      isPairedDeviceSessionCurrent,
      isRestrictedDeviceScope,
      readReference: commandBroker?.requestCardRead,
      browse: commandBroker?.browse,
    });
    yield* Effect.addFinalizer(() => Effect.sync(() => threadSecrets.close()));
    installThreadSecrets(threadSecrets);
    const unregisterBrowserSecretConsumer = threadSecrets.registerConsumer(BROWSER_SECRET_CONSUMER);
    yield* Effect.addFinalizer(() => Effect.sync(() => unregisterBrowserSecretConsumer()));
    const unregisterWebhookSecretConsumer = threadSecrets.registerConsumer(WEBHOOK_SECRET_CONSUMER);
    yield* Effect.addFinalizer(() => Effect.sync(() => unregisterWebhookSecretConsumer()));
    const {
      threadKeepsSandbox,
      isHarnessProvider,
      workflowCommands,
      readHarnessProcessReceipts,
      beginGoogleCliChange,
      recoverGoogleCliCommands,
      credentialCommandProcess,
      prepareCredentialCommand,
      personMemorySweep,
      decisionReviewModelPort,
      completeRepoLesson,
      runtimeForgeChanges,
      followUpCreation,
      worktreeBranchSuggestion,
      restartContinuation,
      liftRestartRecovery,
      followUpSuggestionRoutes,
      nativeHarnessComposition,
      nativeHarnessEgressRoutes,
      nativeHarnessHooks,
      nativeHarnessRoutingRoutes,
      imageDescriber,
      shieldServerRoutes,
      shieldServerStore,
      serverProjectRoutes,
      serverPreviewTunnels,
      nativeHarnessSessionRoutes,
      onHarnessPausedByPerson,
      onHarnessRecoveryLifted,
      researchRouter,
      webSearchSettings,
      sideTaskHost,
      sideTaskRoutes,
      finishedReceiptRoutes,
      hostShield,
      observeTurnEnded,
      observeEveryTurnEnd,
      threadWork,
    } = wireHarness({
      projectGithubAccounts,
      projectForge: (projectId) => projectPullRequestService.projectForge(projectId),
      managedWorktreeReceipts,
      managedWorktreeSetReceipts,
      codeRepository,
      resolveProjectStrict,
      turnsAnsweredElsewhere,
      hostDrain,
      threadSecrets,
      hubActScopeSlot,
      resolveThreadStrict,
      providerAvailabilityMarks,
      isProjectPolicyTargetAllowed,
      isPersonPairedDeviceCurrent,
      toolEffectLedger,
      hostResourceBudget,
      serverAttachmentCleanup,
      serverConnection,
      cloudMachineServers,
      cloudMachineWorkerOptions,
      personMemory,
      conversationOwnershipSlot,
      liveTurns,
      safeNetworkStore,
      projectService,
      agentRunInteractions,
      serverProjectStore,
      serverRegistry,
      serverSshKeys,
      shieldHolder,
      codeEvidence,
      providerRuntimeRegistry,
      providerUsageLimitsService,
      spendCeiling,
      nativeHarnessApprovals,
      nativeHarnessQuestions,
      nativeHarnessSessions,
      agentRunParentAuthority,
      nativeHarnessRouter,
      nativeHarnessRoutingStore,
      codeBoardEventStore,
      codeParentActiveTurn,
      codeSessionAuthority,
      configuredDriverOptions,
      contextHarness,
      contributeChildTools,
      effectiveSkills,
      extensionApiService,
      externalContentIngestionStore,
      externalLinkedWorktrees,
      goalService,
      nativeHarnessLeadFallback,
      nativeHarnessProviderSearchGrants,
      nativeHarnessTranscripts,
      options,
      persistence,
      processAuthorityTime,
      providerDataDirectory,
      runningWorkTurnAccess,
      runningWorkTurnSandbox,
      sideTasks,
      sideTaskAgents,
      sideTaskReports,
      finishedReceipts,
      threadFollowUpSuggestions,
      toolEgressRules,
      turnMetrics,
      windowAuthorityStore,
      workThreadProjection,
      workTurnProjection,
    });
    yield* Effect.promise(recoverGoogleCliCommands);
    const unsubscribeFinishedReceipts = persistence.journal.subscribeCommitted((append) =>
      finishedReceipts.onCommittedEvents(append.events),
    );
    yield* Effect.addFinalizer(() => Effect.sync(unsubscribeFinishedReceipts));
    const {
      agentProfileRoutes,
      archivedWorktreeRoutes,
      worktreeReclaimSweep,
      setThreadWorkCheck,
      buildCodeService,
      diskCleanupRoutes,
      canAccessCodeProject,
      codeAttachments,
      codeFileWatch,
      codeProjectAccess,
      codeTestDiscovery,
      codeWorkingDirectoryProbePath,
      discoverExternalLinkedWorktreesForProject,
      environmentService,
      folderBrowseRoutes,
      folderBrowseService,
      repositoryBootstrapRoutes,
      repositoryBootstrapService,
      isCodeProviderModelAllowed,
      listActivityRepositories,
      onPullRequestSnapshotRefreshed,
      bindPullRequestSwitchReconciler,
      bindGitlabAgentStanding,
      gitlabMergeRequestActions,
      gitlabRoutineEventSources,
      pullRequestLinkService,
      ghPullRequestActions,
      projectPullRequestActionService,
      projectPullRequestStackRebaseService,
      projectPullRequestSummary,
      observeProjectRemotes,
      checkoutFetchCadence,
      projectPullRequestCadence,
      projectPullRequestService,
      projectRoutes,
      resolveThreadExtraFolders,
      roots,
      workAttachments,
    } = yield* wireCode({
      nativeHarnessRoutingStore,
      newThreadOfferIds,
      threadFollowUpSuggestions,
      threadUnfinishedWork,
      hubActScopeSlot,
      isPairedDeviceScope,
      projectMemoryAccess,
      serverConnection,
      serverProjectStore,
      codeBoardEventStore,
      codeEvidence,
      codeRepository,
      externalLinkedWorktrees,
      isProjectPolicyTargetAllowed,
      resolveHostStrict,
      resolveProjectStrict,
      resolveThreadStrict,
      selectCodeConversation,
      worktreeBranchSuggestion,
      managedCodeThreadCreation,
      managedWorktreeRefsList,
      managedWorktreeBranchNames,
      managedWorktreeService,
      managedWorktreeSetService,
      managedWorktreeReclaim,
      bindPullRequestMergedPredicate,
      managedWorktreeSourcePreview,
      probeProviderForThreads,
      providerFolderDiscoveryPorts,
      refreshStandaloneSkills,
      onGithubPullRequestsUnreadable,
      githubAdmittedHosts,
      forgeRouter,
      gitlabMergeRequestReads,
      onCheckoutRemoved: (checkoutId) => languageServerCheckoutRemovedSlot.current?.(checkoutId),
      onWindowRevoked,
      finishedReceipts,
      threadAwaitsHarnessApproval,
      bindingReceiptStore,
      cacheStats,
      codeSessionAuthority,
      externalContentIngestionStore,
      gitEnvironmentPort,
      githubIssueContextService,
      gitObservationPort,
      linearConnected,
      linearIssueContextService,
      linkedIssues,
      terminalSessionImports,
      liveTurns,
      machineChangeFeed,
      managedWorktreeReceipts,
      managedWorktreeSetReceipts,
      options,
      persistence,
      projectRootPort,
      projectService,
      windowAuthorityStore,
    });
    // An Enterprise Project's issues and pull requests are read on its own
    // host; github.com's sign-in never stands in for that host's.
    githubReadToolService.bindProjectHost((projectId) =>
      projectPullRequestService.forgeHost(projectId),
    );
    githubIssueContextService.bindProjectRepository((projectId) =>
      projectPullRequestService.resolveRepository(decodeProjectId(projectId)),
    );
    const threadReadAuthority = createThreadReadAuthority({
      chat: (threadId) => assertReadableChatThread(persistence, threadId),
      work: (scope, threadId) => workThreadService.read(scope, threadId),
      code: async (scope, threadId) => (await routeCodeService.read(scope, threadId)).thread,
    });
    // Work and Code are wired below; a request only arrives after startup.
    const findConnectorApp = (
      windowId: WindowId,
      request: Pick<ConnectorAppRunRequest, "mode" | "threadId" | "turnId" | "toolCallId">,
    ) =>
      makeConnectorAppSource({
        readAuthority: threadReadAuthority,
        chatSteps: (threadId, attemptId) => {
          const attempt = readChatAttempt(persistence.connection, attemptId);
          return attempt === undefined || String(attempt.threadId) !== String(threadId)
            ? undefined
            : (attempt.toolSteps ?? []);
        },
        workTurns: (window, threadId) => workTurnService.turns(window, threadId),
        ...(routeCodeService.conversation === undefined
          ? {}
          : { codeConversation: routeCodeService.conversation }),
        read: (key) => readThreadConnectorApp(persistence.connection, key),
        strict: (threadId) => resolveThreadStrict(threadId),
      })(windowId, request);
    // The host's own person may drive a thread they can open there.
    connectorAppReads.current = {
      mayDrive: async (scopeId, thread) =>
        (await threadReadAuthority(scopeId, thread)).kind === "readable",
      findApp: findConnectorApp,
    };
    let issueVideoClipTicketSlot:
      | import("./video/videoRoutes").VideoRouteHandler["issueClipTicket"]
      | undefined;
    const {
      artifactLibraryRoutes,
      artifactLibraryService,
      artifactMirrorRoutes,
      canvasAgentToolPort,
      canvasPreviewRenderer,
      canvasNetworkProxy,
      canvasKeptImages,
      canvasChoiceAnswerService,
      canvasCommentService,
      canvasNetworkAccess,
      canvasPublicShareService,
      canvasSharePasses,
      canvasRoutes,
      canvasService,
      canvasVersionImages,
      forgetPurgedCanvasImages,
      replicaArtifactSync,
      resolveCanvasWorkspace,
      snapshotCanvas,
      threadProjectAssetRoot,
    } = wireCanvas({
      claudePublishes: makeClaudeLibraryPublishes({
        workThreads: () =>
          workThreadProjection.list().map((thread) => ({
            id: String(thread.id),
            projectId: thread.projectId,
            title: thread.title,
          })),
        workTurns: (threadId) => workTurnProjection.listForThread(decodeWorkThreadId(threadId)),
        codeThreads: () =>
          persistence.readCodeThreads().map((thread) => ({
            id: String(thread.id),
            projectId: thread.projectId,
            title: thread.title,
          })),
        codeSummary: (threadId) => {
          const summary = codeBoardEventStore.summaryForThread(decodeCodeThreadId(threadId));
          return summary.status === "ok" ? summary.frames : undefined;
        },
      }),
      // Work and Code are wired below; a request only arrives after startup.
      findPublishedSnapshot: (windowId: WindowId, request: PublishedSnapshotRunRequest) =>
        makePublishedSnapshotSource({
          workTurns: (window, threadId) => workTurnService.turns(window, threadId),
          ...(routeCodeService.conversation === undefined
            ? {}
            : { codeConversation: routeCodeService.conversation }),
        })(windowId, request),
      // A kept connector app is read under the same Open check as the thread's
      // transcript, and only where the call's step carries the page's digest.
      findConnectorApp: (windowId: WindowId, request: ConnectorAppRunRequest) =>
        findConnectorApp(windowId, request),
      // The remote listener is wired below; a Canvas page's proxy reads its
      // name only when a page asks for a fetch, and never fetches from it.
      canvasNetworkOwnHosts: () => {
        const hostname = privateListenerController.status().hostname;
        return hostname === null ? [] : [hostname];
      },
      // A paired device reads a thread's Canvases under the same Open check
      // its own thread routes run: Chat's read rule, Work's and Code's reads.
      threadReadAuthority,
      agentRunPersistence,
      browserCaptures,
      chatDataDirectory,
      contributeChildTools,
      extensionApiService,
      extensionActivationService,
      canvasExportWorkerOptions,
      folderBrowseService,
      gistConnection,
      githubIntegrationIsEffective,
      imageJobService,
      videoJobService,
      issueVideoClipTicket: (input) => issueVideoClipTicketSlot?.(input),
      codeRepository,
      externalLinkedWorktrees,
      managedWorktreeReceipts,
      managedWorktreeSetReceipts,
      options,
      persistence,
      projectService,
      providerRuntimeRegistry,
      shellService,
      threadOutsideContentMarks,
      windowAuthorityStore,
      workArtifactProjection,
      workThreadProjection,
    });
    let hasUnattendedHostTurn: ((threadId: string) => boolean) | undefined;
    const {
      browserCredentialUseService,
      browserSessionGrants,
      browserUploadPermissions,
      browserDownloadPermissions,
      browserDelegatedChildren,
      bindTerminalBrowserSessions,
      terminalBrowserTools,
      routineBrowserTools,
      browserAutomationService,
      browserPageOffers,
      browserExtensionService,
      browserFlowService,
      browserFlows,
      browserProfileService,
      browserToolApprovalService,
      liveProjectBrowsers,
      pairedBrowserControlService,
      resolvePairedDeviceName,
      productFeedbackRoutes,
      nativeBrowserPresentationRoutes,
      productFeedbackService,
      projectBrowserService,
      resolveFeedbackThread,
      windowHoldsProject,
    } = yield* wireBrowser({
      personDevices,
      browserAuthority,
      providerRuntimeRegistry,
      resolveProjectStrict,
      resolveThreadStrict,
      contributeChildTools,
      agentRunInteractions,
      codeSessionAuthority,
      machineChangeFeed,
      onThreadArchived,
      onWaitingAsk,
      onWindowRevoked,
      isRestrictedDeviceScope,
      browserCaptures,
      codeEvidence,
      externalContentIngestionStore,
      options,
      persistence,
      processAuthorityTime,
      localPluginImportReceipts,
      providerDataDirectory,
      shellService,
      windowAuthorityStore,
      workThreadProjection,
      hasUnattendedHostTurn: (threadId) => hasUnattendedHostTurn?.(threadId) === true,
    });
    const {
      androidToolchainService,
      appleToolchainService,
      bindDeviceApprovals,
      recordAppleEvidence,
    } = yield* wireDevices({
      androidInputGrants,
      codeRepository,
      codeSessionAuthority,
      externalLinkedWorktrees,
      managedWorktreeReceipts,
      managedWorktreeSetReceipts,
      persistence,
      projectService,
      providerDataDirectory,
      roots,
      simulatorInputGrants,
      windowAuthorityStore,
      resolveThreadStrict,
    });
    let threadWaitsService: ThreadWaitsService | undefined;
    const projectHookJournal = createProjectHookJournal(
      persistence.journal,
      persistence.connection,
    );
    const projectHooks = new ProjectHookService(
      createProjectHookRunner({
        root: join(providerDataDirectory, "project-hooks"),
        scriptDirectory: join(providerDataDirectory, "harness", "scripts"),
        receiptDirectory: join(providerDataDirectory, "harness", "receipts"),
      }),
      projectHookJournal.record,
      () => new Date().toISOString(),
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => projectHooks.close()));
    const threadQueueSlot: {
      current?: {
        readonly read: (
          windowId: WindowId,
          scope: ThreadMessageQueueScope,
        ) => Promise<ThreadMessageQueueReadResult>;
        readonly execute: (
          windowId: WindowId,
          command: ThreadMessageQueueCommand,
        ) => Promise<ThreadMessageQueueResult>;
      };
    } = {};
    const workThreadReadsSlot: { current?: ThreadReadToolPort } = {};
    const workThreadActionsSlot: WorkThreadActionsSlot = {};
    // Set once the engine attaches, long after the Work turn builder is wired.
    const scriptedWorkflowToolsSlot: { current?: ScriptedWorkflowToolSource } = {};
    const {
      androidToolchainRoutes,
      appleToolchainRoutes,
      baseRouteCodeService,
      codeThreadActionsFor,
      codePullRequestWaitPort,
      codePullRequestWaitRoutes,
      workflowPullRequestObservation,
      codeSessionRoutes,
      outlivingCodeSessions,
      pullRequestReviewRoutes,
      codeCompletedThreadSource,
      codeInactiveThreadSource,
      codeThreadKeptForOpenPullRequest,
      codeOperationRuntime,
      isCodeThreadFollowUpOpen,
      codeService,
      activeWorkProjects,
      codeActiveWorkForWindow,
      codeSiblingThreadEvidence,
      codeThreadReads,
      codeTurnDecisions,
      mergedThreadPutAway,
      linkedIssueWriteBack,
      contributeCodeTools,
      registerCodeEditDiagnostics,
      contributeServerCodeTools,
      coordinatorService,
      coordinatorWakes,
      codeThreadWakeupPort,
      pullRequestMergeObserver,
      repositoryTestProcessPort,
      routeCodeService,
      onCodeTurnCancelled,
      terminalProcessPort,
      codeThreadsToolsFor,
    } = yield* wireCodeRuntime({
      threadRuntimeScratch,
      planService,
      playbookService,
      projectHooks,
      connectorHistory,
      connectorAppNoteOff,
      threadFollowUpSuggestions,
      isPairedDeviceSessionCurrent,
      narrationForTurn,
      narrationPortForTurn,
      transcriptionForTurn,
      transcriptionPortForTurn,
      contributedMediaTools,
      hostSiblingThreadsSlot,
      imageDescriber,
      resolveHostStrict,
      resolveThreadStrict,
      isPairedDeviceScope,
      isRestrictedDeviceScope,
      structuredOutputs,
      threadQueueSlot,
      workThreadReadsSlot,
      workThreadActionsSlot,
      readStartFromOriginDefault: (projectId) =>
        resolveWorktreeSettingsForProject(
          persistence.readCodeSettings()?.settings.worktrees,
          projectId,
        ).startFromOrigin ?? true,
      threadSecrets,
      threadSecretScopeCurrent,
      threadsWaitingSince: (threadIds) =>
        threadWaitsService?.threadsWaitingSince("code", threadIds) ?? new Map(),
      windowAuthorityStore,
      threadWakeups,
      usageLimitHandoffContinuation,
      workThreadProjection,
      turnMetrics,
      hostResourceBudget,
      managedWorktreeReceipts,
      managedWorktreeSetReceipts,
      providerAvailabilityMarks,
      providerUsageLimitsService,
      nativeHarnessRoutingStore,
      isProjectPolicyTargetAllowed,
      onThreadArchived,
      codeSessionConversation,
      worktreePreparation,
      conversationInputTransfer,
      browserModelBindings,
      personMemoryAccess,
      octantInstructions,
      reviewFlows,
      agentRunAdmission,
      serverAttachmentCleanup,
      serverConnection,
      serverProjectStore,
      shieldServerStore,
      hostShield,
      imageGenerationOffers,
      videoOffers,
      keptImageChoices,
      keptVideoChoices,
      imageJobService,
      videoJobService,
      runtimeForgeChanges,
      onHarnessQuestionAsked,
      onHarnessQuestionSettled,
      onHarnessRecoveryLifted,
      workRequestRuntime,
      declineReasonHolder,
      onPullRequestSnapshotRefreshed,
      onWindowRevoked,
      threadAwaitsHarnessApproval,
      agentMessageService,
      agentRunPersistence,
      agentsManagedToolsFor,
      coordinatorWorkersHolder,
      androidInputGrants,
      androidToolchainService,
      bindDeviceApprovals,
      buildCodeService,
      appleToolchainService,
      browserAuthority,
      browserCaptures,
      canAccessCodeProject,
      canvasAgentToolPort,
      threadProjectAssetRoot,
      codeActiveTurns,
      codeApprovalStore,
      codeAttachments,
      codeBoardEventStore,
      codeBoardPlanProgressSource,
      codeEvidence,
      codeProjectAccess,
      codeSessionAuthority,
      codeTestDiscovery,
      discoverExternalLinkedWorktreesForProject,
      codeThreadDrivers,
      codeThreadMentionDirectory: (): ReturnType<typeof createCodeThreadMentionDirectory> =>
        codeThreadMentionDirectory,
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
      fileMentionService: (): FileMentionService => fileMentionService,
      pullRequestMergeSource,
      projectGithubAccounts,
      githubAdmittedHosts,
      forgeRouter,
      githubExtensionSnapshot,
      githubReadToolService,
      linearReadToolService,
      linkedIssues,
      isCodeProviderModelAllowed,
      liveTurns,
      machineChangeFeed,
      nativeHarnessComposition,
      nativeHarnessHooks,
      nativeHarnessTranscripts,
      options,
      peekCreateFromIssueFramed,
      persistence,
      probeProviderForThreads,
      verifyModelToolsOnFirstUse,
      productFeedbackService,
      resolveFeedbackThread,
      bindPullRequestSwitchReconciler,
      bindGitlabAgentStanding,
      gitlabMergeRequestActions,
      pullRequestLinkService,
      ghPullRequestActions,
      projectPullRequestActionService,
      projectPullRequestStackRebaseService,
      projectPullRequestSummary,
      observeProjectRemotes,
      projectPullRequestCadence,
      projectPullRequestService,
      projectService,
      providerDataDirectory,
      providerRuntimeRegistry,
      recordAppleEvidence,
      bindTerminalBrowserSessions,
      terminalBrowserTools,
      routineBrowserTools,
      browserAutomationService,
      browserFlows,
      browserToolApprovalService,
      resolveSelectedExtensions,
      pinnedExtensionIds,
      resolveThreadExtraFolders,
      roots,
      runtimeOutsideContentMarks,
      selectCodeConversation,
      siblingThreadsService,
      sideTasks,
      sideTaskReportAdmission,
      helperQuestions,
      finishedReceipts,
      gitObservationPort,
      goalService,
      simulatorInputGrants,
      spendCeiling,
      threadMentionService: (): ThreadMentionService => threadMentionService,
      threadOutsideContentMarks,
    });
    hasUnattendedHostTurn = (threadId) =>
      codeOperationRuntime?.hasUnattendedHostTurn?.(threadId) === true;
    // Octant Shield's decisions show on the transcript beside the tool rows:
    // a Code thread's operation, or a Work thread's running turn, which takes
    // a decision only when it carries the call it was for. The runtimes that
    // own the transcripts are built after Shield.
    hostShield.showDecisionsWith((input) => {
      codeOperationRuntime?.recordShieldReview?.(input);
      if (input.requestId !== undefined) {
        workTurnService.recordShieldReview({
          threadId: input.threadId,
          requestId: input.requestId,
          toolName: input.toolName ?? "Approval",
          summary: input.summary,
          decision: input.decision,
        });
      }
    });
    workShieldHolder.port = hostShield;
    const { shipRoutes } = yield* wireShip({
      codeOperationRuntime,
      extensionApiService,
      gitObservationPort,
      isPairedDeviceScope,
      onWindowRevoked,
      options,
      persistence,
      repositoryTestProcessPort,
      resolveThreadStrict,
      roots,
      windowAuthorityStore,
    });
    const {
      codeCheckoutOpenRoutes,
      terminalPathTargetRoutes,
      codeExternalEditorRoutes,
      codeOperationApprovalRoutes,
      codeRoutes,
      debugConfigurationApprovals,
      debugService,
      languageServerApprovals,
      languageService,
      localServerRoutes,
      pairedMergeUnlockSlot,
      projectTerminals,
      remoteServerGrantLocalRoutes,
      remoteServerGrants,
    } = yield* wireCodeTooling({
      forgeAccounts,
      threadReadPositionService,
      answeredElsewhere: turnsAnsweredElsewhere.mark,
      proposeFindingLesson: async (windowId, finding, note, current, signal) => {
        const lesson = await repoLessons.propose(
          { windowId, local: true, current, signal },
          {
            threadKind: "code-thread",
            scopeId: decodeImageGenerationScopeId(String(finding.threadId)),
          },
          finding.summary,
          note,
          String(finding.checkoutId),
        );
        return lesson.kind === "lesson-refused" ? lesson.reason : undefined;
      },
      childCodeThreads,
      configuredDriverOptions,
      hubActScopeSlot,
      providerRuntimeNetwork,
      resolveThreadStrict,
      resolveProjectStrict,
      onWindowRevoked,
      isPairedDeviceScope,
      isRestrictedDeviceScope,
      isPersonPairedDeviceCurrent,
      serverPreviewTunnels,
      desktopLeases,
      installDesktopPreviewRequest,
      workThreadProjection,
      agentRunPersistence,
      worktreePreparation,
      childWorktreeSources,
      resolveChildWorktree,
      browserAuthority,
      serverConnection,
      serverProjectStore,
      canAccessCodeProject,
      codeProjectAccess,
      codeFileWatch,
      codeOperationRuntime,
      codeSessionAuthority,
      contributeCodeTools,
      registerCodeEditDiagnostics,
      codeWorkingDirectoryProbePath,
      extensionLifecycleService,
      extensionPackageStore,
      repositoryActivitySource,
      listActivityRepositories,
      managedWorktreeReceipts,
      managedWorktreeSetReceipts,
      externalContentIngestionStore,
      externalLinkedWorktrees,
      gitObservationPort,
      options,
      persistence,
      projectRootPort,
      projectService,
      resolveThreadExtraFolders,
      roots,
      routeCodeService,
      terminalProcessPort,
      toolEgressRules,
      version,
      windowAuthorityStore,
    });
    languageServerCountsSlot.current = () => languageService.diagnosticsCounts();
    languageServerCheckoutRemovedSlot.current = (checkoutId) => {
      void languageService.removeCheckoutCache(checkoutId).catch(() => undefined);
    };
    const {
      chatAttemptsCutOffByRestart,
      chatHiddenThreadIds,
      chatRoutes,
      chatService,
      codeThreadMentionDirectory,
      contributeChatTools,
      guardChatAttachmentPurge,
      linkedThreadRoutes,
      navigatorAssistantBindings,
      scaffoldRoutes,
      threadCheckpointRoutes,
      threadMentionRoutes,
      threadMentionService,
      threadNotesRoutes,
      workspacePresetRoutes,
    } = yield* wireChat({
      nativeHarnessRoutingStore,
      agentMentionSearch,
      hostDrain,
      newThreadOfferIds,
      connectorOff,
      threadRuntimeScratch,
      threadReadPositionService,
      connectorHistory,
      connectorAppNoteOff,
      gitObservationPort,
      hubActScopeSlot,
      projectService,
      trackerMentionTrackers,
      githubAdmittedHosts,
      threadUnfinishedWork,
      usageLimitHandoffContinuation,
      imageDescriber,
      resolveThreadStrict,
      onWindowRevoked,
      verifyModelToolsOnFirstUse,
      conversationInputTransfer,
      personMemoryAccess,
      octantInstructions,
      projectMemoryAccess,
      workRequestRuntime,
      threadAwaitsHarnessApproval,
      agentMessageProjection,
      agentMessageService,
      agentPluginMcpSessionManager,
      agentRunPersistence,
      agentsManagedToolsFor,
      browserAuthority,
      browserAutomationService,
      browserCaptures,
      browserModelBindings,
      browserToolApprovalService,
      canvasAgentToolPort,
      capacityScheduler,
      chatAttachmentStore,
      chatDataDirectory,
      codeService,
      computerToolsFor,
      computerUseTools,
      configuredDriverOptions,
      contextHarness,
      environmentService,
      extensionActivationService,
      extensionApiService,
      extensionPackageStore,
      externalContentIngestionStore,
      githubIssueContextService,
      imageGenerationOffers,
      videoOffers,
      keptImageChoices,
      keptVideoChoices,
      imageJobService,
      videoJobService,
      linearIssueContextService,
      liveTurns,
      machineChangeFeed,
      nativeHarnessComposition,
      nativeHarnessHooks,
      options,
      persistence,
      providerRuntimeRegistry,
      researchRouter,
      webSearchSettings,
      reviewedModelManifest,
      routeCodeService,
      runtimeOutsideContentMarks,
      shellService,
      sideTasks,
      sideTaskReportAdmission,
      helperQuestions,
      skillDiscoveryService,
      spendCeiling,
      threadOutsideContentMarks,
      threadWork,
      windowAuthorityStore,
      isPairedDeviceScope,
      isRestrictedDeviceScope,
      contributedMediaTools,
      workFileListingService: (): WorkFileListingService => workFileListingService,
      workThreadService: (): WorkThreadService => workThreadService,
      workTurnService: (): WorkTurnService => workTurnService,
    });
    const threadSecretFacts: ThreadSecretTurnFacts = {
      service: threadSecrets,
      composition: nativeHarnessComposition,
      resolveStrict: resolveThreadStrict,
      keepsSandbox: threadKeepsSandbox,
      isHarnessProvider,
      windowCurrent: threadSecretScopeCurrent,
      browserOrigin: (windowId, threadId) => {
        const snapshot = browserAutomationService.inspectThread(
          windowId,
          decodeBrowserThreadId(threadId),
        );
        return snapshot.context?.state === "active"
          ? browserSecretOrigin(snapshot.context, snapshot.observation?.url)
          : undefined;
      },
      readThreadTaint: (threadId) =>
        readThreadExternalContentTaintVersion(persistence.connection, threadId),
    };
    type PreviewLead = Pick<NativeHarnessSlotCandidate, "providerInstanceId" | "modelId">;
    const buildInlineHtmlToolDeps = (input: {
      readonly mode: "code" | "work" | "chat";
      readonly threadId: string;
      readonly projectId: string | null;
      readonly workspaceRoot?: string;
      readonly fullAccess?: () => boolean;
      readonly allowed?: (() => boolean) | undefined;
      readonly previewLead?: PreviewLead | undefined;
    }): HtmlVisualToolDeps => {
      const canReadImages = () =>
        input.fullAccess?.() === true &&
        input.allowed?.() !== false &&
        !resolveThreadStrict(input.threadId) &&
        input.projectId !== null;
      const projectId = input.projectId;
      const lead = input.previewLead;
      return {
        ...(input.workspaceRoot === undefined ? {} : { workspaceRoot: input.workspaceRoot }),
        canReadImages,
        ...(projectId === null
          ? {}
          : { keepImage: (bytes: Uint8Array) => canvasKeptImages.keep(projectId, bytes) }),
        previewHtml: previewHtmlForThread({
          renderer: canvasPreviewRenderer,
          network: canvasNetworkProxy,
          threadId: input.threadId,
          ask:
            lead === undefined
              ? undefined
              : (detail, signal) =>
                  nativeHarnessApprovals.ask({
                    threadId: input.threadId,
                    mode: input.mode,
                    projectId: projectId === null ? undefined : decodeProjectId(projectId),
                    lead: {
                      hostId: LOCAL_HOST_ID,
                      providerInstanceId: lead.providerInstanceId,
                      modelId: lead.modelId,
                    },
                    toolName: "provider-action",
                    approvalClass: "visual.preview-assets",
                    singleUse: true,
                    summary: "Load these public files once for this visual preview?",
                    detail,
                    signal,
                  }),
          allowed: () => input.allowed?.() !== false && !resolveThreadStrict(input.threadId),
        }),
        renderInlineHtml: async ({ title, html, height, assets, pictures, signal }) => {
          const imported = importCanvasHtmlPage(html, {
            title,
            blockId: "inline-visual",
            theme: "workspace",
            ...(assets === undefined || assets.length === 0 ? {} : { assets }),
          });
          if (imported.status === "refused") {
            return { status: "refused", message: imported.message };
          }
          if (
            imported.dropped.some(
              ({ kind }) => kind === "script-file" || kind === "stylesheet" || kind === "file",
            )
          ) {
            return {
              status: "refused",
              message:
                "The published visual needs self-contained assets. Inline the missing images, scripts or styles and preview it again.",
            };
          }
          const firstFrame = imported.block.frames[0];
          const roundedHeight = Math.round(height);
          const block =
            firstFrame === undefined || roundedHeight < CANVAS_DESIGN_FRAME_MIN_HEIGHT
              ? imported.block
              : {
                  ...imported.block,
                  frames: [
                    {
                      ...firstFrame,
                      customSize: {
                        width: 728,
                        height: Math.min(CANVAS_DESIGN_FRAME_MAX_HEIGHT, roundedHeight),
                      },
                    },
                    ...imported.block.frames.slice(1),
                  ],
                };
          const renderedText = await publishedVisualText(
            canvasPreviewRenderer,
            block,
            pictures,
            signal,
          );
          const resolvedWorkspace = await resolveCanvasWorkspace({
            mode: input.mode,
            threadId: input.threadId,
          });
          if (resolvedWorkspace === undefined) {
            return {
              status: "refused",
              message: "Thread workspace is unavailable for inline HTML.",
            };
          }
          const project =
            input.projectId === null
              ? undefined
              : (() => {
                  const found = persistence.readProject(decodeProjectId(input.projectId));
                  return found === undefined
                    ? undefined
                    : { id: String(found.id), type: found.type, lifecycle: found.lifecycle };
                })();
          if (
            input.projectId !== null &&
            (project === undefined || project.lifecycle !== "active" || project.type !== input.mode)
          ) {
            return {
              status: "refused",
              message: "The Canvas Project is unavailable.",
            };
          }
          const workspace =
            input.mode === "chat" && input.projectId !== null
              ? ({ kind: "chat-virtual", projectId: decodeProjectId(input.projectId) } as const)
              : resolvedWorkspace;
          if (
            signal?.aborted ||
            input.allowed?.() === false ||
            (assets?.length && !canReadImages())
          ) {
            return { status: "refused", message: "The thread can no longer publish this visual." };
          }
          const created = canvasService.createInlineVisual(
            {
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "canvas-create",
              requestId: randomUUID(),
              intent: "blank",
              hostId: LOCAL_HOST_ID,
              mode: input.mode,
              workspace,
              originThreadId: input.threadId,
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
            {
              mode: input.mode,
              projectId: input.projectId,
              hostId: String(LOCAL_HOST_ID),
              workspace,
              originThreadId: input.threadId,
            },
            project,
            {
              block,
              authoredBy: decodeCanvasActor({ kind: "agent", actorId: randomUUID() }),
              renderedText,
            },
          );
          if (created.kind !== "accepted") {
            return { status: "refused", message: created.message };
          }
          return {
            status: "rendered",
            canvasId: String(created.card.canvasId),
            versionId: String(created.card.versionId),
          };
        },
      };
    };
    const {
      canOpenWorkOrCodeThread,
      fileMentionRoutes,
      fileMentionService,
      goalLoopRoutes,
      goalLoopService,
      outlivingWorkSessions,
      threadExportRoutes,
      threadExportService,
      threadHandOffProvider,
      threadHandOffRoutes,
      threadMessageQueue,
      threadMessageQueueRoutes,
      threadWakeupRoutes,
      workSessionRoutes,
      workThreadWakeupPort,
      observeWorkThreadRuntime,
      onWorkTurnCancelled,
      workCoordinatorService,
      workThreadService,
      workThreadMentions,
      workThreadReads,
      workThreadsToolsFor,
      workThreadServiceWithWorkflows,
      workTurnService,
      workflowService,
      sendThreadTurn,
      startProjectThread,
    } = yield* wireWork({
      nativeHarnessRoutingStore,
      newThreadOfferIds,
      threadRuntimeScratch,
      workThreadActionsSlot,
      scriptedWorkflowToolsSlot,
      codeThreadActionsFor,
      structuredOutputs,
      htmlVisualToolsFor: (input) =>
        taintAppManagedToolResults({
          tools: createHtmlVisualTools({
            ...buildInlineHtmlToolDeps({
              mode: "work",
              fullAccess: input.fullAccess,
              allowed: input.allowed,
              previewLead: input.previewLead,
              threadId: input.threadId,
              projectId: input.projectId,
              ...(input.workspaceRoot === undefined ? {} : { workspaceRoot: input.workspaceRoot }),
            }),
            mode: "work",
            ...(input.allowed === undefined ? {} : { allowed: input.allowed }),
          }),
          threadId: input.threadId,
          recordExternalContentIngestion: (entry) => externalContentIngestionStore.record(entry),
          uuid: randomUUID,
          resultTaintsThread: platformToolResultTaintsThread,
        }),
      projectHooks,
      connectorHistory,
      connectorAppNoteOff,
      threadFollowUpSuggestions,
      threadUnfinishedWork,
      threadUnfinishedWorkHost,
      codeOperationRuntime,
      providerRuntimeNetwork,
      threadSecretFacts,
      narrationForTurn,
      narrationPortForTurn,
      hubActScopeSlot,
      hostSiblingThreadsSlot,
      codeThreadReads,
      transcriptionForTurn,
      transcriptionPortForTurn,
      contributedMediaTools,
      imageDescriber,
      resolveThreadStrict,
      machineChangeFeed,
      threadWakeups,
      usageLimitHandoffContinuation,
      codeProjectAccess,
      isPairedDeviceScope,
      isRestrictedDeviceScope,
      personDevices,
      conversationInputTransfer,
      codeBoardEventStore,
      personMemoryAccess,
      octantInstructions,
      projectMemoryAccess,
      runtimeForgeChanges,
      nativeHarnessSessions,
      restartContinuation,
      guardChatAttachmentPurge,
      workTurnProjection,
      threadAwaitsHarnessApproval,
      threadAwaitsHarnessQuestion,
      workLevelChangeHolder,
      declineReasonHolder,
      workRequestRuntime,
      workRequestService,
      onWindowRevoked,
      onHarnessPausedByPerson,
      runningWorkTurns,
      agentRunPersistence,
      agentsManagedToolsFor,
      authorizeWorkThreadForWindow,
      automationEventStore,
      browserAuthority,
      browserCaptures,
      browserModelBindings,
      canAccessCodeProject,
      canvasAgentToolPort,
      canvasService,
      chatAttachmentStore,
      chatService,
      codeAttachments,
      codeService,
      codeSessionAuthority,
      codeWorkingDirectoryProbePath,
      computerToolsFor,
      computerUseTools,
      threadDesktopDestination,
      configuredDriverOptions,
      consumeCreateFromIssueFramed,
      contextHarness,
      codeRepository,
      externalContentIngestionStore,
      externalLinkedWorktrees,
      followUpCreation,
      githubIssueContextService,
      goalService,
      planService,
      threadFolderService,
      imageGenerationOffers,
      videoOffers,
      keptImageChoices,
      keptVideoChoices,
      imageJobService,
      videoJobService,
      linearIssueContextService,
      terminalSessionImports,
      liveTurns,
      managedWorktreeReceipts,
      managedWorktreeSetReceipts,
      nativeHarnessComposition,
      nativeHarnessHooks,
      peekCreateFromIssueFramed,
      persistence,
      probeProviderForThreads,
      verifyModelToolsOnFirstUse,
      productFeedbackService,
      projectService,
      providerRuntimeRegistry,
      refreshStandaloneSkills,
      routineBrowserTools,
      browserAutomationService,
      browserFlows,
      browserToolApprovalService,
      resolveFeedbackThread,
      resolveCanvasWorkspace,
      resolveSelectedExtensions,
      pinnedExtensionIds,
      roots,
      routeCodeService,
      runtimeOutsideContentMarks,
      routineProposalService,
      sideTaskHost,
      sideTasks,
      sideTaskReportAdmission,
      helperQuestions,
      finishedReceipts,
      gitObservationPort,
      nativeHarnessApprovals,
      siblingThreadsService,
      agentMessageService,
      spendCeiling,
      threadMentionService,
      threadOutsideContentMarks,
      windowAuthorityStore,
      windowHoldsProject,
      workArtifactProjection,
      workCoordinatorProjection,
      workAttachments,
      workProjectStatusFiles,
      workProjectStatusReader,
      workThreadProjection,
      isProjectPolicyTargetAllowed,
      serverAttachmentCleanup,
      serverConnection,
      serverProjectStore,
      shieldServerStore,
      threadsWaitingSince: (threadIds) =>
        threadWaitsService?.threadsWaitingSince("work", threadIds) ?? new Map(),
    });
    // An app's message is sent as the composer sends it, once the person allowed it.
    connectorAppReads.sendMessage = sendThreadTurn;

    workThreadReadsSlot.current = workThreadReads;
    threadQueueSlot.current = {
      read: (targetWindowId, scope) => threadMessageQueue.read(targetWindowId, scope),
      execute: (targetWindowId, command) => threadMessageQueue.execute(targetWindowId, command),
    };
    threadWaitsService = new ThreadWaitsService({
      hostStartedAt,
      isThreadActive: (mode, threadId) => {
        try {
          if (mode === "code") {
            const thread = persistence.readCodeThread(decodeCodeThreadId(threadId));
            return thread?.lifecycle === "active" && thread.completedAt === undefined;
          }
          const thread = workThreadProjection.read(decodeWorkThreadId(threadId));
          return thread?.lifecycle === "active" && thread.completedAt === undefined;
        } catch {
          return false;
        }
      },
      isTurnRunning: (mode, threadId) => {
        try {
          if (mode === "code") {
            if (liveTurns.read(threadId) !== undefined) return true;
            return codeService instanceof CodeService
              ? codeService.threadActivity(decodeCodeThreadId(threadId)).executing === true
              : false;
          }
          return workTurnService.isTurnActive(decodeWorkThreadId(threadId));
        } catch {
          return false;
        }
      },
      liveTasks: {
        read: (mode, threadId) => {
          try {
            return mode === "code"
              ? outlivingCodeSessions.liveTasks(codeSessionKey(decodeCodeThreadId(threadId)))
              : outlivingWorkSessions.liveTasks(workSessionKey(decodeWorkThreadId(threadId)));
          } catch {
            return undefined;
          }
        },
        stopAll: async (mode, threadId) => {
          try {
            return mode === "code"
              ? await outlivingCodeSessions.stopThread(codeSessionKey(decodeCodeThreadId(threadId)))
              : await outlivingWorkSessions.stopThread(
                  workSessionKey(decodeWorkThreadId(threadId)),
                );
          } catch {
            return false;
          }
        },
        stopOne: async (mode, threadId, taskId) => {
          try {
            return mode === "code"
              ? await outlivingCodeSessions.stopTask(
                  codeSessionKey(decodeCodeThreadId(threadId)),
                  taskId,
                )
              : await outlivingWorkSessions.stopTask(
                  workSessionKey(decodeWorkThreadId(threadId)),
                  taskId,
                );
          } catch {
            return "not-found";
          }
        },
        threadsWaitingSince: (mode) =>
          mode === "code"
            ? outlivingCodeSessions.threadsWaitingSince("code:")
            : outlivingWorkSessions.threadsWaitingSince("work:"),
      },
      pullRequests: codePullRequestWaitPort,
      wakeups: () => threadWakeups.service,
      subagents: {
        managedSummary: (threadId) => {
          const parent = safeParentThreadId(threadId);
          return parent === undefined ? [] : persistence.agentRunProjection.parentSummary(parent);
        },
        getRun: (runId) => agentRunPersistence.getById(runId),
        canStopRun: (windowId, run) =>
          agentRunRouteDependencies.authorizeCancellation({ run, windowId: String(windowId) }),
        stopRun: async (runId) => {
          const results = await agentRunOrchestration.cancelLeafFirst({ runId, scope: "subtree" });
          const failed = results.find((result) => result.kind === "run-command-failed");
          return failed === undefined
            ? { status: "stopped" }
            : { status: "refused", message: failed.reason };
        },
        workingManagedSinceByParent: (mode) =>
          persistence.agentRunProjection.workingChildrenSinceByParent(mode),
        readObservations: (threadId) => {
          const parent = safeParentThreadId(threadId);
          return parent === undefined
            ? []
            : (agentRunRouteDependencies.readObservations?.({
                parentThreadId: parent,
                windowId: "",
              }).observations ?? []);
        },
        readObservationsForThreads: (threadIds) =>
          readObservationsForThreads(
            threadIds.flatMap((threadId) => {
              const parent = safeParentThreadId(threadId);
              return parent === undefined ? [] : [parent];
            }),
          ),
        runName: (entry) => agentRunNameForPerson(sideTasks, entry),
        startedSideTasksOf: (parentThreadId) => sideTasks.startedChildrenOf(parentThreadId),
        allStartedSideTasks: () => sideTasks.allStartedChildren(),
        sideTaskStanding: (child) => threadUnfinishedWorkHost.childStanding?.(child) ?? "quiet",
      },
    });
    const threadWaitsRoutes = createThreadWaitsRouteHandler({
      windowAuthorityStore,
      service: () => threadWaitsService,
      canOpenThread: canOpenWorkOrCodeThread,
      isPerson: (windowId) => !isRoutineHostScope(windowId) && !isRestrictedDeviceScope(windowId),
    });
    threadFolderStatusReaderSlot.current = (mode, threadIds, nowIso) => {
      const statuses = new Map<string, Partial<SidebarThreadStatusInput>>();
      if (threadIds.length === 0) return statuses;
      const requested = new Set(threadIds);
      const nowMs = Date.parse(nowIso);

      if (mode === "code") {
        const waits = threadWaitsService?.threadsWaitingSince("code", threadIds);
        for (const thread of persistence.readCodeThreads()) {
          const threadId = String(thread.id);
          if (!requested.has(threadId)) continue;
          const base =
            codeService instanceof CodeService
              ? codeService.threadStatusFacts(thread, nowIso, waits)
              : {};
          const followUpOpen = isCodeThreadFollowUpOpen(thread.id);
          statuses.set(threadId, {
            ...base,
            attention: base.attention === true || followUpOpen,
          });
        }
        return statuses;
      }

      if (mode === "work") {
        const waits = threadWaitsService?.threadsWaitingSince("work", threadIds);
        for (const thread of workThreadProjection.list()) {
          const threadId = String(thread.id);
          if (!requested.has(threadId)) continue;
          const activity = {
            ...observeWorkThreadRuntime(thread.id),
            ...liveTurns.read(threadId),
          };
          statuses.set(
            threadId,
            workThreadService.threadStatusFacts(thread, activity, nowIso, waits),
          );
        }
      }

      if (mode === "chat" || mode === "work") {
        const chatRows = new Map(
          chatService.navigation().threads.map((row) => [String(row.id), row] as const),
        );
        for (const thread of persistence.readChatThreads()) {
          const threadId = String(thread.id);
          if (!requested.has(threadId)) continue;
          const row = chatRows.get(threadId);
          const working = row?.executing === true;
          const attention = row?.awaitingInput === true;
          const shelf = threadShelf(thread, {
            now: nowIso,
            executing: working,
            awaitingInput: attention,
          });
          const limited =
            row?.limited !== undefined &&
            shelf === "active" &&
            (row.limited.resetsAt === undefined || Date.parse(row.limited.resetsAt) > nowMs);
          const woke = threadWoke(thread, {
            now: nowIso,
            executing: working,
            awaitingInput: attention,
          });
          statuses.set(threadId, {
            working,
            attention,
            limited,
            waiting: false,
            woke,
          });
        }
      }

      return statuses;
    };
    // A Work thread's agent shell ends with the thread.
    onThreadArchived((threadId) => {
      void codeOperationRuntime?.terminals
        ?.terminate(workAgentTerminalId(threadId))
        .catch(() => undefined);
    });
    const continuation = yield* wireContinuation({
      helperQuestions,
      nativeHarnessQuestions,
      onHarnessQuestionAsked,
      onHarnessQuestionSettled,
      threadUnfinishedWorkHost,
      codeService,
      workThreadService,
      hostDrain,
      threadWakeups,
      usageLimitHandoffContinuation,
      workThreadWakeupPort,
      codeThreadWakeupPort,
      pullRequestMergeObserver,
      coordinatorService,
      coordinatorWakes,
      agentRunOrchestration,
      agentRunParentAuthority,
      agentRunPersistence,
      agentRunsCutOffByRestart,
      capacityScheduler,
      chatAttemptsCutOffByRestart,
      chatService,
      codeBoardEventStore,
      codeOperationRuntime,
      contextHarness,
      externalContentIngestionStore,
      goalLoopService,
      liftRestartRecovery,
      toolEffectLedger,
      liveTurns,
      persistence,
      routeCodeService,
      sideTasks,
      sideTaskReports,
      threadMessageQueue,
      workThreadProjection,
      workTurnProjection,
      workTurnsCutOffByRestart,
      workTurnService,
    });
    // Threads archived, deleted or marked while the host was down, and any
    // removal that failed, are caught here.
    void threadRuntimeScratch
      .sweep(
        keepsThreadRuntimeScratch({
          readThread: {
            chat: (threadId) => persistence.readChatThread(decodeChatThreadId(threadId)),
            work: (threadId) => workThreadProjection.read(decodeWorkThreadId(threadId)),
            code: (threadId) => persistence.readCodeThread(decodeCodeThreadId(threadId)),
          },
          leavesNoTrace: (thread) => personMemory.leavesNoTrace(thread),
        }),
      )
      .catch(() => undefined);
    const { restartRecovery } = continuation;
    // The workflow engine recovers its runs after every restart path has
    // decided its cut-off turns, which leave a workflow's own turns to it.
    const scriptedWorkflowHost: ScriptedWorkflowHost = {
      pullRequests: workflowPullRequestObservation,
      journal: persistence.journal,
      projection: persistence.scriptedWorkflowProjection,
      structuredOutputs,
      work: createScriptedWorkflowWorkReceiver({
        threads: workThreadService,
        turns: workTurnService,
        readThread: (threadId) => workThreadProjection.read(threadId),
        purgeRecorded: (threadId) => {
          try {
            return (
              readThreadPurgeTombstone(
                persistence.connection,
                "work",
                decodeThreadRetentionThreadId(threadId),
              ) !== undefined
            );
          } catch {
            return false;
          }
        },
        turnsOnThread: (threadId) => workTurnProjection.listForThread(threadId),
        liftRestartRecovery,
        readProject: (projectId) => persistence.readProject(projectId),
        resetValid: continuation.usageResetValid,
        cutOffHold: continuation.cutOffToolCallHold,
      }),
      // Code steps run on the host's own Code service and runtime; a host
      // given a stand-in Code service has no Code receiver.
      ...(codeService instanceof CodeService && codeOperationRuntime !== undefined
        ? {
            code: createScriptedWorkflowCodeReceiver({
              code: codeService,
              runtime: codeOperationRuntime,
              recoverCheckouts: async () => {
                await routeCodeService.bootstrap(ROUTINE_HOST_SCOPE_ID);
              },
              journal: persistence.journal,
              readThread: (threadId) => persistence.readCodeThread(threadId),
              readCheckout: (checkoutId) => persistence.readCodeCheckout(checkoutId),
              readRuntimeWorks: (threadId) => persistence.readCodeRuntimeWorks(threadId),
              threadOnRecord: (threadId) => hasThreadRecord(persistence.connection, threadId),
              purgeRecorded: (threadId) => {
                try {
                  return (
                    readThreadPurgeTombstone(
                      persistence.connection,
                      "code",
                      decodeThreadRetentionThreadId(threadId),
                    ) !== undefined
                  );
                } catch {
                  return false;
                }
              },
              readEvidence: (reference) => codeEvidence.read(reference),
              replyOf: (threadId, operationId) => codeTurnDecisions.replyOf(threadId, operationId),
              providerSessionForThread: (threadId, operationId) =>
                codeBoardEventStore.providerSessionForThread(threadId, operationId),
              uncertainToolCall: continuation.cutOffToolCallHold,
              liftRestartRecovery,
              threadMessageQueue,
              resetValid: continuation.codeUsageResetValid,
            }),
          }
        : {}),
    };
    // A host that is given no engine builds its own, inert while Workflows is
    // off. A failure to build it leaves Workflows unavailable and nothing else.
    let scriptedWorkflowEngine: ScriptedWorkflowEngine | undefined;
    if (options.scriptedWorkflows === undefined) {
      scriptedWorkflowEngine = yield* Effect.promise(async () => {
        try {
          const processPort = await openScriptedWorkflowWorkerPort(persistence.dataDirectory);
          return createScriptedWorkflowEngine(scriptedWorkflowHost, {
            processPort,
            commands: workflowCommands,
            persistence,
            personDevices,
            windowHoldsProject,
            readSettings: () => persistence.readShellSettings()?.settings ?? defaultShellSettings(),
            recordExternalContentIngestion: (entry) => externalContentIngestionStore.record(entry),
          });
        } catch (error) {
          console.error("[scripted-workflows] Workflows could not start on this host.", error);
          return undefined;
        }
      });
    }
    const scriptedWorkflowAttachment =
      options.scriptedWorkflows?.(scriptedWorkflowHost) ?? scriptedWorkflowEngine?.attachment;
    if (scriptedWorkflowAttachment?.tools !== undefined) {
      scriptedWorkflowToolsSlot.current = scriptedWorkflowAttachment.tools;
    }
    if (scriptedWorkflowAttachment !== undefined) {
      yield* Effect.addFinalizer(() => Effect.sync(() => scriptedWorkflowAttachment.stop?.()));
      // A restart path that failed logged it already; the runs still recover.
      void continuation.restartContinuationSettled
        .catch(() => undefined)
        .then(() => scriptedWorkflowAttachment.recover())
        .catch((error: unknown) => {
          console.error("[scripted-workflows] Recovery did not finish.", error);
        });
    }
    const { navigatorAssistantRoutes, workTurnRoutes, zenBackgroundRoutes, zenRoutes, zenService } =
      wireZen({
        connectorHistory,
        hubActScopeSlot,
        hostSiblingThreadsSlot,
        isPairedDeviceScope,
        isRestrictedDeviceScope,
        machineChangeFeed,
        navigatorStopSlot,
        onWindowRevoked,
        resolveThreadStrict,
        sendThreadTurn,
        siblingThreadsService,
        startProjectThread,
        contributeChatTools,
        chatService,
        githubExtensionSnapshot,
        codeOperationRuntime,
        navigatorAssistantBindings,
        persistence,
        projectService,
        projectTerminals,
        providerDataDirectory,
        providerRuntimeRegistry,
        shellService,
        windowAuthorityStore,
        windowHoldsProject,
        workThreadProjection,
        workTurnService,
        zenEventStore,
      });
    const {
      agentMessageRoutes,
      browserAutomationRoutes,
      contextRoutes,
      idleCompactions,
      unsubscribeFinishedThreads,
      windowCanOpenThread,
      flowRuns,
    } = wireContext({
      threadWakeups,
      answeredElsewhere: turnsAnsweredElsewhere.mark,
      hubActScopeSlot,
      resolveThreadStrict,
      onWindowRevoked,
      browserCredentialUseService,
      browserSessionGrants,
      browserUploadPermissions,
      browserDownloadPermissions,
      agentMessageProjection,
      browserModelBindings,
      browserAuthority,
      browserAutomationService,
      browserPageOffers,
      browserCaptures,
      browserExtensionService,
      browserFlowService,
      browserProfileService,
      canAccessCodeProject,
      capacityScheduler,
      chatService,
      codeOperationRuntime,
      codeSessionAuthority,
      codeSessionConversation,
      configuredDriverOptions,
      contextHarness,
      hostShield,
      liveProjectBrowsers,
      pairedBrowserControlService,
      resolvePairedDeviceName,
      isPairedDeviceSessionCurrent,
      nativeHarnessHooks,
      observeTurnEnded,
      observeEveryTurnEnd,
      persistence,
      projectService,
      providerRuntimeRegistry,
      providerUsageLimitsService,
      browserToolApprovalService,
      routeCodeService,
      serverProjectStore,
      spendCeilingService,
      windowAuthorityStore,
      workThreadProjection,
      workThreadService,
      workTurnProjection,
      workTurnService,
    });
    const localSpeechEngine = createAppleSpeechEngine(
      options.speechHelperPath === undefined ? {} : { helperPath: options.speechHelperPath },
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => localSpeechEngine.dispose()));
    const {
      imageRoutes,
      videoRoutes,
      serviceOfferRoutes,
      repoLessons,
      previewHandoffBridgeRoutes,
      previewRoutes,
      speechRoutes,
      workFileListingRoutes,
      workFileListingService,
      workMutationRoutes,
      workResearchProjection,
      workResearchRoutes,
    } = wireWorkFiles({
      canOpenWorkOrCodeThread,
      codeOperationRuntime,
      codeService,
      codeSessionAuthority,
      completeRepoLesson,
      isAuthenticatedPairedDeviceSessionCurrent,
      localSpeechEngine,
      speechGates,
      credentialResolver,
      imageGenerationOffers,
      serviceOffers,
      keptImageChoices,
      keptVideoChoices,
      imageJobService,
      videoJobService,
      onWindowRevoked,
      options,
      persistence,
      projectService,
      projectTerminals,
      providerDataDirectory,
      resolveHostStrict,
      resolveThreadStrict,
      routeCodeService,
      roots,
      serverConnection,
      serverProjectStore,
      shellService,
      windowAuthorityStore,
      windowCanOpenThread,
      workArtifactProjection,
      workThreadProjection,
      workThreadService,
      workTurnService,
      workTurnProjection,
    });
    issueVideoClipTicketSlot = videoRoutes.issueClipTicket;
    const {
      automationNotificationRoutes,
      automationRoutes,
      automationCommandService,
      automationScheduler,
      completedThreadArchiveSweep,
      inactiveThreadSettleSweep,
      directPushSender,
      hasPushStanding,
      heldSecretValues,
      hubPushHandoffSlot,
      webhookEventSourceSlot,
      webhookEndpointSlot,
      pushComputerLabel,
      pushDeliveryTransport,
      pushNotificationTokenStore,
      pushRateWindows,
      pushReceivingDevicesSlot,
      pushSenderRoutes,
      pushSenderService,
    } = wireAutomation({
      decisionResolved: decisionAttention.resolved,
      workflowEngine: scriptedWorkflowEngine,
      codeRepository,
      windowHoldsProject,
      turnsAnsweredElsewhere,
      personDevices,
      options,
      rememberedThreadSecrets,
      integrationEventSources: integrationEventSources([
        githubRoutineEventSources,
        gitlabRoutineEventSources,
        linearRoutineEventSources,
      ]),
      automationEventStore,
      codeActiveTurns,
      codeEvidence,
      codeBoardEventStore,
      agentRunOrchestration,
      externalContentIngestionStore,
      readHarnessProcessReceipts,
      hostDrain,
      capacityScheduler,
      chatService,
      codeCompletedThreadSource,
      codeInactiveThreadSource,
      codeThreadKeptForOpenPullRequest,
      threadWakeups,
      codeService,
      contributeChatTools,
      contributeCodeTools,
      contributeServerCodeTools,
      liveTurns,
      persistence,
      projectService,
      resolveThreadStrict,
      routeCodeService,
      routineProposalService,
      serverConnection,
      serverProjectStore,
      windowAuthorityStore,
      workThreadProjection,
      workTurnProjection,
      workThreadService,
      workThreadServiceWithWorkflows,
      workTurnService,
      workRequestService,
      codeTurnDecisions,
      threadMessageQueue,
      ...(codeOperationRuntime?.turnAwaitsPerson === undefined
        ? {}
        : {
            codeTurnAwaitsPerson: codeOperationRuntime.turnAwaitsPerson.bind(codeOperationRuntime),
          }),
      threadAwaitsHarnessApproval,
      threadAwaitsHarnessQuestion,
      isCodeThreadFollowUpOpen,
      observeWorkThreadRuntime,
      coordinatorService,
      playbookService,
      hostSiblingThreadsSlot,
      threadSecretFacts,
    });
    shellService.recordUnsavedStoreSettleRules(
      () => workThreadProjection.hasThreads() || hasChatOrCodeThreads(persistence.connection),
    );
    const { threadNotifications, liveStatusNotifications, notifyWaitingAsk } =
      yield* wireThreadNotifications({
        shellService,
        windowAuthorityStore,
        chatService,
        codeOperationRuntime,
        holdCompletion: (threadId, turnId, deliver) =>
          automationScheduler.holdThreadCompletion(threadId, turnId, deliver),
        chatHiddenThreadIds,
        hasPushStanding,
        heldSecretValues,
        liveTurns,
        persistence,
        pushComputerLabel,
        pushDeliveryTransport,
        pushNotificationTokenStore,
        pushRateWindows,
        pushReceivingDevicesSlot,
        workCoordinatorProjection,
        workThreadProjection,
      });
    onPullRequestSnapshotRefreshed((_, freshRows) =>
      threadNotifications.observePullRequests(freshRows),
    );
    waitingAskAnnouncement.notify = notifyWaitingAsk;
    const {
      designSystemRoutes,
      activeWorkRoutes,
      fleetActivityRoutes,
      pendingRequestRoutes,
      routineThreadIds,
      sidebarBackgroundRoutes,
      workActiveWorkForWindow,
      workOverviewRoutes,
      workPromotionRoutes,
      workRequestRoutes,
      threadListRoutes,
      threadSearchRoutes,
      workThreadRoutes,
    } = wireWorkRequests({
      decisionAttention,
      scriptedWorkflowQuestions: (reader) =>
        scriptedWorkflowEngine?.service.questions(reader) ?? [],
      threadReadPositionService,
      threadSecrets,
      hubActScopeSlot,
      agentRunInteractions,
      browserToolApprovalService,
      extensionToolApprovalService,
      serviceOffers,
      windowCanOpenThread,
      projectMemoryAccess,
      routineProposalService,
      decisionReviewModelPort,
      isProjectPolicyTargetAllowed,
      observeWorkThreadRuntime,
      workRequestService,
      agentRunOrchestration,
      agentRunPersistence,
      baseRouteCodeService,
      chatService,
      codeOperationRuntime,
      activeWorkProjects,
      codeActiveWorkForWindow,
      codeTurnDecisions,
      gitObservationPort,
      goalService,
      finishedReceipts,
      nativeHarnessApprovals,
      nativeHarnessQuestions,
      nativeHarnessSessions,
      persistence,
      projectService,
      providerDataDirectory,
      routeCodeService,
      windowAuthorityStore,
      workArtifactProjection,
      workCoordinatorProjection,
      workCoordinatorService,
      workflowService,
      workProjectStatusReader,
      workResearchProjection,
      workThreadProjection,
      workThreadService,
      workThreadServiceWithWorkflows,
      workTurnProjection,
    });
    hostSiblingThreadsSlot.bindHost({
      readProject: (projectId) => persistence.readProject(projectId),
      // The member signature proves the host's identity. Connector sharing needs a provider account.
      canSharePeerTranscript: (threadId) => {
        const history = connectorHistory.capture?.(String(threadId));
        return history !== "unverified" && history?.length === 0;
      },
      isProjectPolicyTargetAllowed,
      windowCanReachProject: (windowId, project) => {
        if (project.lifecycle !== "active") return false;
        if (isRoutineHostScope(windowId)) return true;
        if (isPairedDeviceScope(windowId)) return !isRestrictedDeviceScope(windowId);
        return windowAuthorityStore.listWindowIds().includes(windowId);
      },
      code: codeSiblingThreadEvidence,
      work: {
        threads: () => workThreadProjection.list(),
        thread: (threadId) => workThreadProjection.read(threadId),
        activity: observeWorkThreadRuntime,
        turnUpdates: (threadId) => workTurnProjection.listForThread(threadId),
        mentions: workThreadMentions,
      },
      codeActiveWork: codeActiveWorkForWindow,
      workActiveWork: workActiveWorkForWindow,
      routineThreadIds,
      hasQueuedMessage: (mode, threadId) =>
        threadMessageQueue.hasQueued(decodeThreadMessageQueueScope({ mode, threadId })),
      readCapabilities: readHostCapabilities,
    });
    const {
      artifactSyncService,
      replicaMembershipRoutes,
      replicaMembershipService,
      replicaStoreSettingsRoutes,
      replicaSyncStatusRoutes,
      syncedArtifactRoutes,
    } = wireReplica({
      artifactLibraryService,
      canvasChoiceAnswerService,
      canvasCommentService,
      canvasService,
      externalContentIngestionStore,
      folderBrowseService,
      options,
      persistence,
      replicaArtifactSync,
      resolveCanvasWorkspace,
      windowAuthorityStore,
      workThreadProjection,
    });
    const commandJournal = secretStoresJournal({
      journal: persistence.journal,
      connection: persistence.connection,
      uuid: randomUUID,
      now: () => new Date().toISOString(),
    });
    const credentialScopeCurrent = (scopeId: WindowId): boolean =>
      windowAuthorityStore.listWindowIds().some((id) => String(id) === String(scopeId)) ||
      (isPairedDeviceScope(scopeId) && !isRestrictedDeviceScope(scopeId));
    const commands = new CommandCredentialBindings({
      // A request's three minutes run on the authority clock. The monotonic
      // timer it used before is CLOCK_MONOTONIC on Linux, which does not
      // count a suspend, so a suspended Linux host extended them.
      now: processAuthorityTime,
      uuid: randomUUID,
      canConfigure: (window, project) => {
        try {
          return (
            windowAuthorityStore.listWindowIds().some((id) => String(id) === window) &&
            canAccessCodeProject(decodeWindowId(window), decodeProjectId(project))
          );
        } catch {
          return false;
        }
      },
      canRun: (window, project) => {
        try {
          const scopeId = decodeWindowId(window);
          return (
            credentialScopeCurrent(scopeId) &&
            canAccessCodeProject(scopeId, decodeProjectId(project))
          );
        } catch {
          return false;
        }
      },
      context: commandCredentialContext({
        persistence,
        read: async (window, thread) => (await codeService.read(window, thread)).thread,
        roots,
        session: codeSessionAuthority,
        providerRevision: (thread) => {
          const provider = persistence.readProviderInstance(thread.providerInstanceId);
          return provider?.enabled === true && isCodeProviderModelAllowed(thread)
            ? provider.version
            : undefined;
        },
        windowCurrent: credentialScopeCurrent,
        runtime: codeOperationRuntime,
        canAccess: canAccessCodeProject,
      }),
      pin: commandCredentialRecipientPin(credentialCommandProcess),
      execute: createCommandCredentialExecution({
        process: credentialCommandProcess,
        broker: commandBroker,
        prepare: prepareCredentialCommand,
      }),
      record: (record, actor) => commandJournal.record(record, actor),
      records: readCommandCredentialHistory(persistence.journal),
      onChanged: () => machineChangeFeed.publish(["tool-approvals"]),
    });
    onWindowRevoked((window) => commands.windowRevoked(String(window)));
    yield* Effect.addFinalizer(() => Effect.sync(() => commands.close()));
    const commandRoutes = commandCredentialRoutes(
      commands,
      windowAuthorityStore,
      options.allowedRendererHttpOrigin,
      { sessionCurrent: isPairedDeviceSessionCurrent },
    );
    const credentialRequests = new CredentialRequests({
      ...(commandBroker?.requestCardRead === undefined
        ? {}
        : { resolveLinked: commandBroker.requestCardRead }),
      onChanged: () => machineChangeFeed.publish(["tool-approvals"]),
    });
    yield* Effect.addFinalizer(() => Effect.sync(() => credentialRequests.close()));
    yield* Effect.addFinalizer(() => Effect.sync(() => projectMemoryAccess.proposals.close()));
    // Plan reads Project memory and refuses every write to it.
    contributeCodeTools(({ windowId, thread, readThread }) =>
      projectMemoryAccess.toolsFor({
        windowId,
        mode: "code",
        threadId: String(thread.id),
        projectId: String(thread.projectId),
        writeRefusal: () =>
          (readThread()?.executionPolicy ?? thread.executionPolicy) === "plan"
            ? "Plan access cannot change Project memory. Choose another access level first."
            : undefined,
        fullAccess: () =>
          (readThread()?.executionPolicy ?? thread.executionPolicy) === "full-access",
      }),
    );
    const HUB_UNAVAILABLE = {
      status: "refused",
      error: "unavailable",
      message: "Linking computers is unavailable on this host.",
    } as const;
    const buildPlatformTools = (input: {
      readonly windowId: WindowId;
      readonly mode: "code" | "chat";
      readonly threadId: string;
      readonly projectId: string | null;
      readonly workspaceRoot?: string;
      readonly previewLead: PreviewLead;
      readonly visualAllowed: () => boolean;
      readonly imageAccess?: () => boolean;
      readonly readPosture?: () => ProviderExecutionPolicy | undefined;
      /** Whether the turn's thread runs under Strict; absent reads as Strict. */
      readonly readStrict?: () => boolean;
      readonly askConfirm?: (
        summary: string,
        signal?: AbortSignal,
      ) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">;
      readonly deliverMidTurnMessage?: (
        message: string,
      ) => Promise<MidTurnMessageDeliveryResult> | MidTurnMessageDeliveryResult;
      readonly toolConstraints?: ReadonlyArray<string>;
      readonly profileDisplayName?: string;
      /** The turn the tools serve: a Code turn's operation id, so a claim's output hold reaches only its own turn. */
      readonly turnId?: string;
      /** A Code turn's workflows tool: the turn's live reads, and whether the host runs the turn as itself. */
      readonly workflows?: {
        readonly hostRun: boolean;
        readonly liveLevel: () => ScriptedWorkflowLevel | undefined;
        readonly threadExists: () => boolean;
      };
    }) => {
      const allowlist = input.toolConstraints ?? [];
      const structuredOutput = createStructuredOutputHostPort(
        input.threadId,
        structuredOutputs,
        input.turnId === undefined ? undefined : { turnId: input.turnId },
      );
      // Only a Code thread that coordinates now gets its playbooks.
      const playbooks = playbookService.portForTurn({
        mode: input.mode,
        threadId: input.threadId,
        projectId: input.projectId,
        isCoordinator: (threadId) => coordinatorService.isCoordinator(threadId),
      });
      const workflowsHostRun =
        (input.workflows?.hostRun ?? false) || isRoutineHostScope(input.windowId);
      const workflowTools = scriptedWorkflowAttachment?.tools;
      const workflows =
        input.mode === "code" &&
        input.workflows !== undefined &&
        input.projectId !== null &&
        scriptedWorkflowToolOffered(workflowTools, {
          hostRun: workflowsHostRun,
          restrictedDevice: isRestrictedDeviceScope(input.windowId),
        })
          ? createScriptedWorkflowsHostPort(workflowTools, {
              hostRun: false,
              caller: {
                threadId: input.threadId,
                projectId: input.projectId,
                liveLevel: input.workflows.liveLevel,
                inPlan: () => input.readPosture?.() === "plan",
                fullAccess: () => input.readPosture?.() === "full-access",
                strict: input.readStrict ?? (() => true),
                threadExists: input.workflows.threadExists,
                allowed: () =>
                  turnScopeCurrent(input.windowId, {
                    registeredWindowIds: () => windowAuthorityStore.listWindowIds(),
                    isPairedDeviceScope,
                    isRestrictedDeviceScope,
                  }),
              },
              ...(input.askConfirm === undefined ? {} : { confirm: input.askConfirm }),
            })
          : undefined;
      const port: PlatformToolHostPort = {
        turn: {
          mode: input.mode,
          inPlan: () => input.readPosture?.() === "plan",
          fullAccess: () => input.readPosture?.() === "full-access",
          ...(input.readStrict === undefined ? {} : { strict: input.readStrict }),
          allowed: () =>
            turnScopeCurrent(input.windowId, {
              registeredWindowIds: () => windowAuthorityStore.listWindowIds(),
              isPairedDeviceScope,
              isRestrictedDeviceScope,
            }),
        },
        ...(input.askConfirm === undefined ? {} : { confirm: input.askConfirm }),
        ...(structuredOutput === undefined ? {} : { structuredOutput }),
        ...(input.deliverMidTurnMessage === undefined
          ? {}
          : { midTurnMessage: createMidTurnMessageHostPort(input.deliverMidTurnMessage) }),
        projects: createProjectsHostPort({
          windowId: input.windowId,
          hostId: LOCAL_HOST_ID,
          uuid: randomUUID,
          bootstrap: (targetWindowId) => projectService.bootstrap(targetWindowId),
          readProject: (projectId) => persistence.readProject(projectId),
          executeProject: (targetWindowId, command) =>
            projectService.executeProject(targetWindowId, command),
          prepareFolderBinding: async ({
            windowId: targetWindowId,
            projectType,
            path: folderPath,
          }) => {
            const canonicalBinding = await projectRootPort.validate(projectType, folderPath);
            const receipt = bindingReceiptStore.issue({
              windowId: targetWindowId,
              projectType,
              canonicalBinding,
              now: Date.now(),
            });
            return receipt.receiptId;
          },
          countProjectThreads: (projectId) =>
            persistence
              .readCodeThreads()
              .filter((candidate) => String(candidate.projectId) === String(projectId)).length +
            workThreadProjection
              .list()
              .filter((candidate) => String(candidate.projectId) === String(projectId)).length,
        }),
        environment: createEnvironmentHostPort({
          windowId: input.windowId,
          // A Code turn links and forgets for its own thread; Chat has neither.
          ...(input.mode !== "code"
            ? {}
            : {
                computers: {
                  link: async (request) => {
                    const port = computerLinksHolder.computers;
                    if (port === undefined) return HUB_UNAVAILABLE;
                    const { level, ...rest } = request;
                    return await port.link(
                      { mode: "code", threadId: input.threadId },
                      { ...rest, ...(level === undefined ? {} : { level }) },
                    );
                  },
                  forget: async ({ memberId }) =>
                    (await computerLinksHolder.computers?.forget(
                      { mode: "code", threadId: input.threadId },
                      memberId,
                    )) ?? HUB_UNAVAILABLE,
                },
              }),
          readIdentity: () => ({
            hostId: String(LOCAL_HOST_ID),
            displayName: localHostDisplayName(),
            platform: process.platform,
            version,
          }),
          readSettings: () => persistence.readShellSettings()?.settings ?? defaultShellSettings(),
          readEnvironmentPreferences: () => ({
            newWorktreesStartFromOrigin:
              persistence.readCodeSettings()?.settings.worktrees?.startFromOrigin ?? true,
            enableProviderUpdateChecks: (
              persistence.readShellSettings()?.settings ?? defaultShellSettings()
            ).providerSelfUpdate,
          }),
          readLinkedEnvironments: async () => {
            const linked = (await computerLinksHolder.listLinkedEnvironments?.()) ?? [];
            return linked.map((entry) => ({
              memberId: entry.memberId,
              displayName: entry.name,
              reachable: entry.reachable,
            }));
          },
          updatePreferences: async (patch) => {
            const unsupported: string[] = [];
            if (patch.defaultThreadEnvMode !== undefined) unsupported.push("defaultThreadEnvMode");
            if (patch.backgroundActivityProfile !== undefined) {
              unsupported.push("backgroundActivityProfile");
            }
            if (patch.sourceControlWritingStyle !== undefined) {
              unsupported.push("sourceControlWritingStyle");
            }
            if (unsupported.length > 0) {
              return {
                status: "refused",
                message: `Unsupported host preference field(s): ${unsupported.join(", ")}. Only enableProviderUpdateChecks and newWorktreesStartFromOrigin are persisted host-wide settings (set defaultThreadEnvMode per Project via octant_projects).`,
              };
            }
            try {
              if (patch.enableProviderUpdateChecks !== undefined) {
                const stored = persistence.readShellSettings();
                const current = stored?.settings ?? defaultShellSettings();
                shellService.execute({
                  kind: "replace-settings",
                  windowId: input.windowId,
                  expectedVersion: stored?.aggregateVersion ?? 0,
                  settings: {
                    ...current,
                    providerSelfUpdate: patch.enableProviderUpdateChecks,
                  },
                });
              }
              if (patch.newWorktreesStartFromOrigin !== undefined) {
                const currentCodeSettings =
                  persistence.readCodeSettings()?.settings ??
                  (await codeService.bootstrap(input.windowId)).settings;
                await codeService.execute(input.windowId, {
                  kind: "update-code-settings",
                  expectedVersion: currentCodeSettings.version,
                  defaultExecutionPolicy: currentCodeSettings.defaultExecutionPolicy,
                  defaultPermissionPersistence: currentCodeSettings.defaultPermissionPersistence,
                  ...(currentCodeSettings.externalEditor === undefined
                    ? {}
                    : { externalEditor: currentCodeSettings.externalEditor }),
                  worktrees: {
                    ...currentCodeSettings.worktrees,
                    startFromOrigin: patch.newWorktreesStartFromOrigin,
                  },
                });
              }
            } catch (error) {
              return {
                status: "refused",
                message:
                  error instanceof Error
                    ? error.message
                    : "Could not persist environment preference update.",
              };
            }
            const nextShell = persistence.readShellSettings()?.settings ?? defaultShellSettings();
            const nextCode = persistence.readCodeSettings()?.settings;
            return {
              status: "updated",
              preferences: {
                enableProviderUpdateChecks: nextShell.providerSelfUpdate,
                newWorktreesStartFromOrigin: nextCode?.worktrees?.startFromOrigin ?? true,
              },
            };
          },
        }),
        theme: createThemeHostPort({
          bootstrap: () => themeService.bootstrap(),
          execute: (command) => themeService.execute(command),
          contributedThemes: () =>
            effectiveContributedThemes(extensionApiService.snapshot().packages),
        }),
        html: createHtmlVisualHostPort(
          buildInlineHtmlToolDeps({
            ...input,
            allowed: () =>
              input.visualAllowed() &&
              turnScopeCurrent(input.windowId, {
                registeredWindowIds: () => windowAuthorityStore.listWindowIds(),
                isPairedDeviceScope,
                isRestrictedDeviceScope,
              }),
            fullAccess: () => input.imageAccess?.() === true,
            previewLead: workflowsHostRun ? undefined : input.previewLead,
          }),
        ),
        ...(playbooks === undefined ? {} : { playbooks }),
        ...(workflows === undefined ? {} : { workflows }),
        threadFolders: createThreadFolderHostPort({
          windowId: input.windowId,
          defaultMode: input.mode === "code" ? "code" : "work",
          ...(input.threadId === undefined ? {} : { sourceThreadId: input.threadId }),
          service: threadFolderService,
        }),
      };
      const set = composeBuiltinPlatformToolSet({
        port,
        allowTool: (toolName) =>
          isToolAllowedByAllowlist(allowlist, toolName) &&
          platformToolOfferedUnderScope(toolName, input.windowId),
      });
      const rawTools = {
        definitions: set.definitions,
        close: async () => {
          await set.close();
        },
        execute: async ({
          name,
          inputJson,
          signal,
        }: {
          readonly name: string;
          readonly inputJson: string;
          readonly signal?: AbortSignal;
        }) => {
          const profile = decideProfileToolConstraint({
            toolId: name,
            toolConstraints: allowlist,
            profileDisplayName: input.profileDisplayName ?? "the bound profile",
          });
          if (profile.status === "refused") {
            return {
              result: { error: "profile-tool-refused", message: profile.reason },
              isError: true,
            };
          }
          const outcome = await set.execute({
            name,
            inputJson,
            ...(signal === undefined ? {} : { signal }),
          });
          return {
            result: outcome.result,
            isError: outcome.isError === true,
            ...(outcome.images === undefined ? {} : { images: outcome.images }),
          };
        },
      };
      const tainted = taintAppManagedToolResults({
        tools: rawTools,
        threadId: input.threadId,
        recordExternalContentIngestion: (entry) => externalContentIngestionStore.record(entry),
        uuid: randomUUID,
        resultTaintsThread: platformToolResultTaintsThread,
      });
      // A Code turn the host runs as itself is not offered the tool, and a
      // call that names it anyway is refused by name through every set around this one.
      return input.mode === "code" && input.workflows !== undefined
        ? refuseScriptedWorkflowToolInHostScope(tainted, workflowsHostRun)
        : tainted;
    };
    contributeCodeTools(
      ({
        windowId,
        thread,
        readThread,
        folders,
        askPerson,
        deliverMidTurnMessage,
        operationId,
        routineRun,
      }) =>
        buildPlatformTools({
          windowId,
          mode: "code",
          threadId: String(thread.id),
          previewLead: thread,
          visualAllowed: () => readThread()?.lifecycle === "active",
          imageAccess: () =>
            thread.executionPolicy === "full-access" &&
            readThread()?.executionPolicy === "full-access",
          ...(operationId === undefined ? {} : { turnId: operationId }),
          projectId: String(thread.projectId),
          ...(folders[0] === undefined ? {} : { workspaceRoot: folders[0] }),
          readPosture: () => readThread()?.executionPolicy ?? thread.executionPolicy,
          readStrict: () => resolveThreadStrict(String(thread.id)),
          askConfirm: askPerson,
          workflows: {
            hostRun: routineRun !== undefined || isRoutineHostScope(windowId),
            // The lower of what the turn asked for and what the thread holds now;
            // either one unreadable leaves the turn no level.
            liveLevel: () => {
              const requested = scriptedWorkflowLevelOfCodeAccess(thread);
              const granted = scriptedWorkflowLevelOfCodeAccess(readThread());
              return requested === undefined || granted === undefined
                ? undefined
                : lowerScriptedWorkflowLevel(requested, granted);
            },
            threadExists: () => readThread()?.lifecycle === "active",
          },
          ...(deliverMidTurnMessage === undefined ? {} : { deliverMidTurnMessage }),
          ...(thread.toolConstraints === undefined
            ? {}
            : { toolConstraints: thread.toolConstraints }),
          ...(thread.profileDisplayName === undefined
            ? {}
            : { profileDisplayName: thread.profileDisplayName }),
        }),
    );
    // Chat turns omit askConfirm, so octant_projects, octant_environment, and
    // octant_theme advertise read-only schemas here. buildPlatformTools already
    // wraps every tool with provenance-aware taintAppManagedToolResults (marking
    // content-bearing reads/previews while keeping static help and pure host
    // receipts clean), so { results: "host-answers" } avoids double-tainting in
    // wiring/chat.ts.
    contributeChatTools(
      (windowId, thread) =>
        buildPlatformTools({
          windowId,
          mode: "chat",
          threadId: String(thread.id),
          previewLead: thread,
          visualAllowed: () =>
            readToolEnabledChatThread(persistence, thread.id)?.lifecycle === "active",
          projectId: thread.projectId === undefined ? null : String(thread.projectId),
        }),
      { results: "host-answers" },
    );
    const { settleChildDevices } = wireChildTools({
      agentRunLiveConversations,
      androidToolchainService,
      appleToolchainService,
      browserCaptures,
      childCodeThreads,
      childResources,
      childToolHost,
      codeOperationRuntime,
      codeThreadsToolsFor,
      contributeChildTools,
      credentialOperations,
      credentialRequests,
      credentialScopeCurrent,
      structuredOutputs,
      debugService,
      externalContentIngestionStore,
      githubExtensionSnapshot,
      githubReadToolService,
      imageDescriber,
      imageGenerationOffers,
      imageJobService,
      keptImageChoices,
      languageService,
      persistence,
      projectMemoryAccess,
      providerDataDirectory,
      providerRuntimeRegistry,
      recordAppleEvidence,
      resolveThreadStrict,
      threadSecretFacts,
      windowAuthorityStore,
      workThreadProjection,
      workThreadsToolsFor,
    });
    // Devices a child run had booted when the last host stopped; a boot never
    // waits on a toolchain that may be slow or gone.
    void settleChildDevices().catch(() => undefined);
    const credentialRequestRoutes = createCredentialRequestRoutes(
      credentialRequests,
      windowAuthorityStore,
      { sessionCurrent: isPairedDeviceSessionCurrent },
    );
    bindCodeToolHost(({ windowId, thread, contribution, toolName, current }) => {
      const providerVersion = persistence.readProviderInstance(thread.providerInstanceId)?.version;
      return createCodeToolHostPort({
        windowId: String(windowId),
        thread,
        contribution,
        toolName,
        credentialRequests,
        commands,
        operations: credentialOperations,
        readThread: () => {
          const stored = persistence.readCodeThread(thread.id);
          if (stored === undefined) return undefined;
          const effective = codeSessionAuthority.effectiveThread(windowId, stored);
          return codeOperationRuntime?.threadWithActiveTurnPosture?.(effective) ?? effective;
        },
        current: () =>
          current() &&
          providerVersion !== undefined &&
          persistence.readProviderInstance(thread.providerInstanceId)?.enabled === true &&
          persistence.readProviderInstance(thread.providerInstanceId)?.version ===
            providerVersion &&
          isCodeProviderModelAllowed(thread) &&
          canAccessCodeProject(windowId, thread.projectId) &&
          credentialScopeCurrent(windowId),
      });
    });
    // One credential tool, composed from two sides that each keep their own
    // authority check: registered integration operations and saved commands.
    contributeCodeTools(
      ({ windowId, thread, readThread, folders, operationId, routineRun, coordinatorHostTurn }) => {
        const providerVersion = persistence.readProviderInstance(
          thread.providerInstanceId,
        )?.version;
        const windowCurrent = () => credentialScopeCurrent(windowId);
        return createCredentialTool({
          secrets: codeThreadSecrets(threadSecretFacts, {
            windowId,
            thread,
            readThread,
            folders,
            operationId,
            routineRun: routineRun !== undefined,
            coordinatorHostTurn: coordinatorHostTurn === true,
            hasHandleConsumer: codeThreadUsesHandle({
              service: threadSecretFacts.service,
              toolConstraints: () => readThread()?.toolConstraints ?? thread.toolConstraints ?? [],
              desktopBound: threadDesktopDestination(thread) !== undefined,
              // As the Code routine tool decides whether it may spend a card's handle.
              spendsWebhookHandle:
                routineRun === undefined &&
                !isRoutineHostScope(windowId) &&
                operationId !== undefined,
            }),
          }),
          registered: registeredCredentialOperations({
            service: credentialRequests,
            windowId: String(windowId),
            thread,
            readThread,
            operations: credentialOperations,
            windowCurrent,
          }),
          saved: savedCredentialCommands({
            service: commands,
            windowId: String(windowId),
            threadId: String(thread.id),
            projectId: String(thread.projectId),
            current: () => {
              try {
                const current = readThread();
                return (
                  current !== undefined &&
                  providerVersion !== undefined &&
                  persistence.readProviderInstance(current.providerInstanceId)?.enabled === true &&
                  persistence.readProviderInstance(current.providerInstanceId)?.version ===
                    providerVersion &&
                  isCodeProviderModelAllowed(current) &&
                  windowCurrent() &&
                  isToolAllowedByAllowlist(
                    current.toolConstraints ?? [],
                    OCTANT_CREDENTIAL_TOOL.name,
                  ) &&
                  JSON.stringify([
                    current.checkoutId,
                    current.bindingRevisionId,
                    current.providerInstanceId,
                    current.modelId,
                    current.profileId,
                    current.toolConstraints,
                  ]) ===
                    JSON.stringify([
                      thread.checkoutId,
                      thread.bindingRevisionId,
                      thread.providerInstanceId,
                      thread.modelId,
                      thread.profileId,
                      thread.toolConstraints,
                    ]) &&
                  current.lifecycle === "active" &&
                  commandCredentialPostureAllowed(
                    (
                      codeOperationRuntime?.threadWithActiveTurnPosture?.(
                        codeSessionAuthority.effectiveThread(windowId, current),
                      ) ?? codeSessionAuthority.effectiveThread(windowId, current)
                    ).executionPolicy,
                  ) &&
                  canAccessCodeProject(windowId, current.projectId) &&
                  String(current.projectId) === String(thread.projectId)
                );
              } catch {
                return false;
              }
            },
          }),
        });
      },
    );
    const admittedInputReceipt = async (
      windowId: WindowId,
      query: ConversationInputQuery,
    ): Promise<
      | { readonly owner: ConversationInputOwner; readonly receipt: ConversationInputReceipt }
      | undefined
    > => {
      if (query.mode === "chat") {
        const view = readToolEnabledChatView(
          persistence,
          decodeChatThreadId(query.threadId),
          chatService,
        );
        if (view === undefined) return undefined;
        const attempt = view.turns
          .flatMap((turn) => turn.attempts)
          .find((item) => String(item.id) === query.admissionId);
        return attempt?.inputReceipt?.snapshotId !== query.snapshotId
          ? undefined
          : {
              owner: {
                mode: "chat",
                threadId: query.threadId,
                projectId:
                  view.thread.projectId === undefined ? null : String(view.thread.projectId),
              },
              receipt: attempt.inputReceipt,
            };
      }
      if (query.mode === "work") {
        const result = await workTurnService.lookupFirstTurn(
          windowId,
          String(decodeWorkTurnRequestId(query.admissionId)),
        );
        if (
          result.kind !== "accepted" ||
          String(result.turn.threadId) !== query.threadId ||
          result.turn.inputReceipt?.snapshotId !== query.snapshotId
        )
          return undefined;
        return {
          owner: {
            mode: "work",
            threadId: query.threadId,
            projectId: String(result.turn.projectId),
          },
          receipt: result.turn.inputReceipt,
        };
      }
      if (codeOperationRuntime === undefined) return undefined;
      const threadId = decodeCodeThreadId(query.threadId);
      const frames = await codeOperationRuntime.subscribe(
        windowId,
        threadId,
        decodeCodeOperationId(query.admissionId),
        0,
        MAX_CODE_OPERATION_REPLAY_LIMIT,
      );
      const receipt = frames
        .flatMap((frame) =>
          (frame.event.kind === "context-handoff-attached" ||
            frame.event.kind === "fork-context-delivered") &&
          "inputReceipt" in frame.event &&
          frame.event.inputReceipt !== undefined
            ? [frame.event.inputReceipt]
            : [],
        )
        .find((item) => item.snapshotId === query.snapshotId);
      const thread = persistence.readCodeThread(threadId);
      return receipt === undefined || thread === undefined
        ? undefined
        : {
            owner: { mode: "code", threadId: query.threadId, projectId: String(thread.projectId) },
            receipt,
          };
    };
    const conversationInputRoutes = createConversationInputRoutes({
      windowAuthorityStore,
      read: async (windowId, query) => {
        const admitted = await admittedInputReceipt(windowId, query);
        if (admitted === undefined) return undefined;
        const manifest = await conversationInputTransfer.read(admitted.owner, admitted.receipt);
        const current = await admittedInputReceipt(windowId, query);
        return current === undefined || JSON.stringify(current) !== JSON.stringify(admitted)
          ? undefined
          : manifest;
      },
    });
    const cloudSessions = wireProviderCloudSessions({
      persistence,
      credentialResolver,
      codeProjectAccess,
      codeSessionAuthority,
      windowAuthorityStore,
      spendCeilingService,
      configuredDriverOptions,
      isPersonPairedDeviceCurrent,
      ...(options.allowedRendererHttpOrigin === undefined
        ? {}
        : { allowedRendererHttpOrigin: options.allowedRendererHttpOrigin }),
    });
    yield* Effect.addFinalizer(() => Effect.promise(() => cloudSessions.service.close()));
    const agentGrantRouteSlot = createAgentGrantRouteSlot();
    const pairedDeviceRouteSlot = createPairedDeviceRouteSlot();
    function projectHookThread(windowId: WindowId, input: ProjectHookThread) {
      if (!canOpenWorkOrCodeThread(windowId, input.mode, input.threadId)) return undefined;
      if (input.mode === "work") {
        const thread = workThreadProjection.read(decodeWorkThreadId(input.threadId));
        const project =
          thread === undefined ? undefined : persistence.readProject(thread.projectId);
        return thread?.lifecycle === "active" &&
          project?.type === "work" &&
          project.lifecycle === "active"
          ? { mode: "work" as const, thread, project }
          : undefined;
      }
      const thread = persistence.readCodeThread(decodeCodeThreadId(input.threadId));
      const project = thread === undefined ? undefined : persistence.readProject(thread.projectId);
      return thread?.lifecycle === "active" &&
        project?.type === "code" &&
        project.lifecycle === "active"
        ? { mode: "code" as const, thread, project }
        : undefined;
    }
    const projectHookRoutes = createProjectHookRoutes({
      windows: windowAuthorityStore,
      journal: projectHookJournal,
      service: projectHooks,
      canRead: (window, input) => projectHookThread(window, input) !== undefined,
      manualHooks: (window, input) => {
        const target = projectHookThread(window, input);
        if (target === undefined || target.thread.completedAt !== undefined) return [];
        if (target.mode === "work") {
          if (
            (workTurnService.runningTurnAccess(input.threadId) ?? target.thread.access) === "plan"
          )
            return [];
          if (target.thread.bindingRevisionId !== target.project.bindingHistory.at(-1)?.revisionId)
            return [];
        } else {
          const effective = codeSessionAuthority.effectiveThread(window, target.thread);
          const active =
            codeOperationRuntime?.threadWithActiveTurnPosture?.(effective) ?? effective;
          if (
            active.executionPolicy === "plan" ||
            persistence.readCodeCheckout(target.thread.checkoutId)?.kind === "remote-root"
          )
            return [];
        }
        return (
          target.project.hooks?.filter((hook) => hook.enabled && hook.event === "manual") ?? []
        );
      },
      manualScope: async (window, input) => {
        const target = projectHookThread(window, input);
        if (target === undefined) return undefined;
        const current = () =>
          projectHookThread(window, input)?.thread.version === target.thread.version &&
          persistence.readProject(target.project.id)?.version === target.project.version;
        if (target.mode === "work") {
          const root = target.project.binding.canonicalRoot;
          const physical = threadWorkingDirectoryCurrent(root, root);
          return { root, current: () => current() && physical() };
        }
        const checkout = persistence.readCodeCheckout(target.thread.checkoutId);
        if (checkout?.availability !== "available" || checkout.kind === "remote-root")
          return undefined;
        const verified = await roots.resolve(
          window,
          target.thread,
          checkout,
          decodeCodeRelativePath("package.json"),
        );
        return verified === undefined
          ? undefined
          : {
              root: verified.rootPath,
              current: () => current() && verified.current?.() !== false,
            };
      },
    });
    const continueOnDesktopRoutes = createContinueOnDesktopRoutes({
      leavesNoTrace: (target) => personMemory.leavesNoTrace(target),
      phones: () => readFullDirectDevices(persistence.connection),
      windowAuthorityStore,
      changed: () => machineChangeFeed.publish(["change-notices"]),
      // A design is offered and opened only where the phone can read it: on
      // a Canvas this thread made, while the thread is still filed in the
      // Canvas's Project and that Project is active and of the Canvas's mode.
      resolve: continuationResolver({
        currentVersion: (canvasId) =>
          persistence.canvasProjection.getById(decodeCanvasId(canvasId))?.currentVersion,
        projectOfMode: async (scope, projectId, mode) =>
          (await activeProjectOfMode({ projects: projectService }, scope, projectId, mode)) !==
          undefined,
        thread: async (scope, target) => {
          const { mode, threadId, turnId, diff, message } = target;
          if (mode === "chat") {
            const thread = assertReadableChatThread(persistence, decodeChatThreadId(threadId));
            if (thread.toolsOff === true) return undefined;
            if (turnId !== undefined) {
              const page = readChatThreadWindow(persistence.connection, thread.id, {
                limit: 1,
                anchor: { kind: "through", turnId: decodeChatTurnId(turnId) },
              });
              const turn = page.kind === "window" ? page.window.view.turns[0] : undefined;
              if (!turn || String(turn.id) !== turnId) return undefined;
              if (
                message &&
                (message.role === "user"
                  ? String(turn.userMessageRef.contentId) !== message.contentId
                  : !turn.attempts.some(
                      (attempt) =>
                        attempt.responseRefs.some(
                          (ref) => String(ref.contentId) === message.contentId,
                        ) || String(attempt.researchRef?.contentId) === message.contentId,
                    ))
              )
                return undefined;
            }
            return {
              title: thread.title,
              ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
            };
          }
          if (mode === "work") {
            const thread = await workThreadService.read(scope, decodeWorkThreadId(threadId));
            if (
              !thread ||
              (turnId !== undefined &&
                !workTurnProjection
                  .listForThread(thread.id)
                  .some(
                    (turn) =>
                      String(turn.turnId) === turnId &&
                      (message?.role !== "assistant" || !!turn.response),
                  ))
            )
              return undefined;
            return { title: thread.title, projectId: thread.projectId };
          }
          const { thread } = await routeCodeService.read(scope, decodeCodeThreadId(threadId));
          if (diff && String(thread.checkoutId) !== String(diff.checkoutId)) return undefined;
          if (diff) {
            const checkout = persistence.readCodeCheckout(thread.checkoutId);
            if (checkout?.availability !== "available" || checkout.kind === "remote-root")
              return undefined;
            const root = await roots.resolve(scope, thread, checkout, diff.path);
            if (!root) return undefined;
            const observed = await gitObservationPort.observe(root.rootPath);
            if (
              observed.status !== "ready" ||
              !observed.changedPaths.includes(diff.path) ||
              root.current?.() === false
            )
              return undefined;
            const line = diff.line;
            if (line) {
              if (observed.stateToken !== line.stateToken) return undefined;
              const file = parseUnifiedDiff(observed.diff.text).find(
                (file) => file.path === diff.path && !file.nonUtf8Path,
              );
              if (
                !file?.hunks.some((hunk) =>
                  hunk.lines.some((row) =>
                    line.side === "original"
                      ? row.kind === "removed" && row.oldNumber === line.number
                      : row.kind === "added" && row.newNumber === line.number,
                  ),
                )
              )
                return undefined;
            }
          }
          if (turnId !== undefined) {
            const read = await routeCodeService.conversationWindow?.(scope, thread.id, {
              through: decodeCodeOperationId(turnId),
              limit: 1,
            });
            if (
              read?.status !== "ok" ||
              !read.window.turns.some(
                (turn) =>
                  String(turn.operationId) === turnId &&
                  (message?.role !== "assistant" || turn.assistant.length > 0),
              )
            )
              return undefined;
          }
          return { title: thread.title, projectId: thread.projectId };
        },
      }),
    });
    const { authenticatedProductDispatch, dispatchMeasuredProductRoutes } = wireRoutes({
      continueOnDesktopRoutes,
      scriptedWorkflowService: () => scriptedWorkflowEngine?.service,
      projectHookRoutes,
      agentGrantRoutes: agentGrantRouteSlot.routes,
      pairedDeviceRoutes: pairedDeviceRouteSlot.routes,
      conversationInputRoutes,
      threadNextMessagesRoutes: createThreadNextMessagesRoutes({
        store: threadFollowUpSuggestions,
        authorize: threadReadAuthority,
        settings: () => persistence.readShellSettings()?.settings.nextMessageSuggestions,
      }),
      providerCloudSessionRoutes: cloudSessions.routes,
      cloudDocumentRoutes: wireCloudDocuments({
        options,
        persistence,
        roots,
        codeWorkingDirectoryProbePath,
        windowAuthorityStore,
        isPairedDeviceScope,
        canOpenWorkOrCodeThread,
        workThreadProjection,
        workTurnService,
        codeSessionAuthority,
        codeOperationRuntime,
      }),
      credentialRequestRoutes,
      commandCredentialRoutes: commandRoutes,
      threadSecretRoutes,
      pairedThreadSecretRoutes,
      agentMessageRoutes,
      agentProfileRoutes,
      archivedWorktreeRoutes,
      diskCleanupRoutes,
      agentRunRouteDependencies,
      agentRunSettingsRoutes,
      androidToolchainRoutes,
      codePullRequestWaitRoutes,
      codeSessionRoutes,
      pullRequestReviewRoutes,
      appleToolchainRoutes,
      artifactLibraryRoutes,
      artifactMirrorRoutes,
      automationNotificationRoutes,
      automationRoutes,
      browserAutomationRoutes,
      canvasRoutes,
      chatRoutes,
      codeCheckoutOpenRoutes,
      terminalPathTargetRoutes,
      codeExternalEditorRoutes,
      codeOperationApprovalRoutes,
      codeProjectAccess,
      codeRoutes,
      computerUseRoutes,
      desktopPaneRoutes,
      designSystemRoutes,
      contextRoutes,
      diagnosticsExportRoutes,
      discoveryRoutes,
      extensionRoutes,
      providerToolingRoutes,
      fileMentionRoutes,
      activeWorkRoutes,
      fleetActivityRoutes,
      folderBrowseRoutes,
      repositoryBootstrapRoutes,
      followUpSuggestionRoutes,
      githubCloneRoutes,
      githubRoutes,
      gitlabRoutes,
      goalLoopRoutes,
      goalRoutes,
      imageRoutes,
      videoRoutes,
      serviceOfferRoutes,
      integrationRoutes,
      latencyStats,
      launchSessionRoutes,
      linkedThreadRoutes,
      localServerRoutes,
      localUsageHistoryRoutes,
      machineChangeRoutes,
      terminalSessionRoutes,
      nativeHarnessEgressRoutes,
      nativeHarnessRoutingRoutes,
      shieldServerRoutes,
      serverProjectRoutes,
      nativeHarnessSessionRoutes,
      navigatorAssistantRoutes,
      pendingRequestRoutes,
      planRoutes,
      playbookRoutes,
      previewHandoffBridgeRoutes,
      previewRoutes,
      safeNetworkRoutes,
      productFeedbackRoutes,
      nativeBrowserPresentationRoutes,
      projectBindingRoutes,
      projectRoutes,
      personMemoryRoutes,
      octantInstructionsRoutes,
      reviewFlowsRoutes,
      protectedFilesRoutes,
      sandboxRestrictionsRoutes,
      todoRoutes,
      providerOAuthRoutes,
      providerRoutes,
      providerUsageLimitsRoutes,
      remoteServerGrantLocalRoutes,
      replicaMembershipRoutes,
      replicaStoreSettingsRoutes,
      replicaSyncStatusRoutes,
      scaffoldRoutes,
      replyDetailRoutes,
      shellRoutes,
      shipRoutes,
      sidebarBackgroundRoutes,
      sideTaskRoutes,
      finishedReceiptRoutes,
      snapshotCanvas,
      speechRoutes,
      spendCeilingRoutes,
      syncedArtifactRoutes,
      persistence,
      windowAuthorityStore,
      themeRoutes,
      threadFolderRoutes,
      threadReadPositionRoutes,
      threadCheckpointRoutes,
      threadExportRoutes,
      threadHandOffRoutes,
      threadMentionRoutes,
      threadNotesRoutes,
      threadMessageQueueRoutes,
      threadWakeupRoutes,
      threadWaitsRoutes,
      workSessionRoutes,
      usageDashboardRoutes,
      usageRoutes,
      workFileListingRoutes,
      workMutationRoutes,
      workOverviewRoutes,
      workPromotionRoutes,
      workRequestRoutes,
      workResearchRoutes,
      workspacePresetRoutes,
      threadListRoutes,
      threadSearchRoutes,
      workThreadRoutes,
      workTurnRoutes,
      zenBackgroundRoutes,
      zenRoutes,
    });
    const {
      childWorkGoing,
      composeHostDiagnostics,
      externalContentRoutes,
      hostControlRoutes,
      hostUpdateService,
      hostAutoUpdateScheduler,
      sshHostSessions,
      desktopHostUpdateRoutes,
      personQuitRoutes,
      supportBundleRoutes,
      threadMoveRequestRoutes,
      connectHostRoutes,
      hubAdministrationRoutes,
      newDeviceAlertRoutes,
      accessActivityRoutes,
      localDeviceAdministrationRoutes,
      memberInstallRoutes,
      agentAccessAdministrationRoutes,
      agentAccessLoopbackRoutes,
      privateListenerAdministrationRoutes,
      privateListenerController,
      privateListenerSetting,
      providerCredentialRoutes,
      publicEntrance,
      secretStoresRoutes,
      remoteHost,
      stopBackgroundTimers: stopRemoteBackgroundTimers,
    } = wireRemote({
      observeEveryTurnEnd,
      navigatorThreadId: () => navigatorAssistantBindings.read(),
      personalMoveActivity: (threadId) => {
        const code = persistence.readCodeThread(decodeCodeThreadId(threadId));
        const work = code ? undefined : workThreadProjection.read(decodeWorkThreadId(threadId));
        const projectId = code?.projectId ?? work?.projectId;
        const live = code
          ? outlivingCodeSessions.liveTasks(codeSessionKey(code.id))
          : work
            ? outlivingWorkSessions.liveTasks(workSessionKey(work.id))
            : undefined;
        const threadTerminal = code
          ? codeOperationRuntime?.terminalRunning?.(threadId) === true
          : work &&
            agentShellCommandRunning(
              codeOperationRuntime?.terminals,
              workAgentTerminalId(threadId),
            );
        return {
          projectTerminal:
            projectId !== undefined && projectTerminals?.hasRunning(projectId) === true,
          projectTerminalCount:
            projectId === undefined ? 0 : (projectTerminals?.runningCount(projectId) ?? 0),
          blocking:
            code && debugService.hasSession(code.id)
              ? "debugger"
              : live?.turnRunning || live?.tasks.length
                ? "provider"
                : threadTerminal
                  ? "thread-terminal"
                  : undefined,
        };
      },
      ...(scriptedWorkflowAttachment === undefined
        ? {}
        : { scriptedWorkflows: scriptedWorkflowAttachment }),
      answeredElsewhere: turnsAnsweredElsewhere.mark,
      codeThreadActionsFor,
      workThreadActionsSlot,
      personDevices,
      navigatorStopSlot,
      providerUsageLimitsService,
      hostDrain,
      shieldServerStore,
      serverConnection,
      serverSshKeys,
      routeCodeService,
      onCodeTurnCancelled,
      codeThreadWakeupPort,
      workThreadWakeupPort,
      resolveThreadStrict,
      resolveProjectStrict,
      restartRecovery,
      agentGrantRouteSlot,
      pairedDeviceRouteSlot,
      hostSiblingThreadsSlot,
      workRequestRuntime,
      workRequestService,
      chatService,
      browserCaptures,
      machineChangeFeed,
      canvasService,
      canvasCommentService,
      imageJobService,
      evictGeneratedImageScope: (scopeId) => imageRoutes.evictScope(scopeId),
      liveTurns,
      managedWorktreeReceipts,
      managedWorktreeSetReceipts,
      managedWorktreeReclaim,
      threadNotifications,
      liveStatusNotifications,
      beginGoogleCliChange,
      webSearchSettings,
      workThreadService,
      onSecretStoreLinkChange: () => commands.linkChanged(),
      browserUploadPermissions,
      browserDownloadPermissions,
      browserAutomationService,
      codeService,
      playbookService,
      projectService,
      browserExtensionService,
      browserFlowService,
      browserProfileService,
      canvasNetworkAccess,
      canvasPublicShareService,
      canvasSharePasses,
      canvasVersionImages,
      forgetPurgedCanvasImages,
      threadExportService,
      threadHandOffProvider,
      agentMessageService,
      githubAdmittedHosts,
      authenticatedProductDispatch,
      automationCommandService,
      automationScheduler,
      browserCaptureStore,
      personMemory,
      octantInstructions,
      reviewFlows,
      canvasRoutes,
      chatAttachmentStore,
      codeAttachments,
      hubPushHandoffSlot,
      webhookEventSourceSlot,
      webhookEndpointSlot,
      pairedMergeUnlockSlot,
      hubActScopeSlot,
      directPushSender,
      heldSecretValues,
      pushSenderService,
      codeProjectAccess,
      ghPullRequestActions,
      projectPullRequestService,
      credentialBroker,
      credentialResolver,
      externalContentIngestionStore,
      extensionApiService,
      generatedImageStore,
      videoJobService,
      debugConfigurationApprovals,
      debugService,
      hostMemoryGuard,
      languageServerApprovals,
      languageService,
      nativeHarnessSessions,
      nativeHarnessApprovals,
      nativeHarnessQuestions,
      serverAttachmentCleanup,
      onWorkTurnCancelled,
      computerLinksHolder,
      threadStandingAnswers,
      options,
      persistence,
      providerDataDirectory,
      providerRuntimeRegistry,
      providerService,
      pushNotificationTokenStore,
      remoteServerGrants,
      serve,
      shellService,
      codeOperationRuntime,
      startedAt,
      threadMessageQueue,
      toolEgressRules,
      version,
      webAssets,
      windowAuthorityStore,
      workAttachments,
      workThreadProjection,
      workTurnProjection,
      codeBoardEventStore,
      observeWorkThreadRuntime,
      workThreadServiceWithWorkflows,
      workTurnService,
      agentRunAdmission,
      agentRunOrchestration,
      parentRunsAtFullAccess,
    });
    // The idle check of a restorable worktree cleanup: every kind of work the
    // host tracks for a thread, the same turns and child runs a move waits for.
    setThreadWorkCheck((threadId, options) =>
      threadHasWork(
        {
          projectOf: (id) => persistence.readCodeThread(id)?.projectId,
          turnInProgress: (id) => codeOperationRuntime?.turnInProgress?.(String(id)) !== false,
          liveTurn: (id) => liveTurns.read(String(id)) !== undefined,
          childWorkGoing: (id) => childWorkGoing(String(id)),
          debugSession: (id) => debugService.hasSession(id),
          // Unknown (no operation runtime) counts as running, as an unreadable turn does.
          threadTerminalRunning: (id) =>
            codeOperationRuntime?.terminalRunning?.(String(id)) !== false,
          projectTerminalRunning: (projectId) => projectTerminals?.hasRunning(projectId) === true,
          queuedMessage: (id) =>
            threadMessageQueue.hasQueued(
              decodeThreadMessageQueueScope({ mode: "code", threadId: String(id) }),
            ),
          pendingWakeups: (id) => threadWakeups.service?.list("code", String(id)).length,
        },
        threadId,
        options,
      ),
    );
    // Removes scratch folders nobody uses any more under the person's worktree
    // cleanup choices for inactivity and settled threads; off by default. A
    // thread counts as working on the same facts the worktree cleanup's idle
    // check reads, plus an ask waiting on the person.
    const scratchThreadWork: ScratchThreadWorkPorts = {
      turn: (threadId) =>
        workTurnService.isTurnActive(decodeWorkThreadId(threadId)) ||
        workTurnService.isTurnStarting(decodeWorkThreadId(threadId)),
      liveTurn: (threadId) => liveTurns.read(threadId) !== undefined,
      waitingAsk: (threadId) => {
        const thread = workThreadProjection.read(decodeWorkThreadId(threadId));
        return (
          thread !== undefined &&
          workRequestService
            .listForThread(thread.projectId, thread.id)
            .some((request) => request.status === "pending")
        );
      },
      childWork: (threadId) => childWorkGoing(threadId),
      debugSession: (threadId) => debugService.hasSession(decodeCodeThreadId(threadId)),
      threadTerminal: (threadId) =>
        agentShellCommandRunning(codeOperationRuntime?.terminals, workAgentTerminalId(threadId)),
      projectTerminal: (projectId) => projectTerminals?.hasRunning(projectId) === true,
      queuedMessage: (threadId) =>
        threadMessageQueue.hasQueued(decodeThreadMessageQueueScope({ mode: "work", threadId })),
      pendingWakeups: (threadId) => threadWakeups.service?.list("work", threadId).length,
    };
    const scratchFolderCleanup = new ScratchFolderCleanup({
      readProjects: () => persistence.readProjects(),
      threadsOf: (projectId) =>
        workThreadProjection
          .listByProject(projectId)
          .map((thread) =>
            scratchThreadFacts(
              thread,
              workTurnProjection.latestForThread(thread.id)?.updatedAt,
              scratchThreadHasWork(scratchThreadWork, projectId, String(thread.id)),
            ),
          ),
      choices: () => persistence.readCodeSettings()?.settings.worktrees?.cleanup,
      enabledRoutineTargets: (projectId) =>
        routineTargetsScratchProject(
          persistence.automationProjection.listDefinitions(),
          projectId,
          workThreadProjection.listByProject(projectId).map((thread) => String(thread.id)),
        ),
      scratchRoot: () => {
        const resolved = resolveScratchRoot({
          platform: process.platform,
          home: homedir(),
          env: process.env,
          dataDirectory: persistence.dataDirectory,
        });
        return resolved.status === "available" ? resolved.root : undefined;
      },
      uid: process.getuid?.() ?? 0,
      archive: async (project) => {
        try {
          await projectService.executeProject(
            ROUTINE_HOST_SCOPE_ID,
            {
              kind: "change-project-lifecycle",
              projectId: project.id,
              expectedVersion: project.version,
              lifecycle: "archived",
            },
            { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
          );
          return "archived";
        } catch {
          return "refused";
        }
      },
      // Kept on the host's own log, so a cleanup that never removes anything
      // can be explained; it names Projects by id, never their folders.
      report: (outcomes) => {
        for (const line of scratchFolderCleanupLog(outcomes)) console.info(line);
      },
      restore: async (project) => {
        await projectService.executeProject(
          ROUTINE_HOST_SCOPE_ID,
          {
            kind: "change-project-lifecycle",
            projectId: project.id,
            expectedVersion: project.version,
            lifecycle: "active",
          },
          { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
        );
      },
    });

    const agentWorkSources: Omit<DesktopAgentWorkRouteOptions, "desktopBridgeSecret"> = {
      keepAwakePolicy,
      activeTurns: () => liveTurns.activeEntries(),
      isCoordinatorWorker: (threadId) => {
        try {
          return (
            persistence.readCodeThread(decodeCodeThreadId(threadId))?.coordinatorThreadId !==
            undefined
          );
        } catch {
          return false;
        }
      },
      runningChildRuns: () => persistence.agentRunProjection.runningCount(),
      routines: () =>
        persistence.automationProjection.listDefinitions().map((definition) => ({
          enabled: definition.lifecycle === "enabled",
          nextDueAt: definition.nextDueAt,
        })),
    };
    const desktopAgentWorkRoutes = createDesktopAgentWorkRouteHandler({
      desktopBridgeSecret: options.desktopBridgeSecret,
      ...agentWorkSources,
    });
    hostKeepAwake?.start(() => buildDesktopAgentWorkSnapshot(agentWorkSources));
    let remoteListenerError: PrivateListenerFailureCode | undefined;
    // Retained so shutdown can settle warming before the runtime registry
    // closes: an acquisition that lands after `closeAll()` would leave a warm
    // runtime alive on its idle lease with nothing left to close it.
    let warmingProviders: Promise<void> = Promise.resolve();
    let stopArtifactSync: () => void = () => undefined;
    let stopPlannerStatistics: (() => void) | undefined;
    let stopPublicShareSweep: () => void = () => undefined;
    let codeThreadSweepsStart: ReturnType<typeof setTimeout> | undefined;
    return yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: async () => {
          const dispatchLoopbackAdminRoutes = createPrefixRouteDispatcher(
            [
              { segments: ["desktop"], handle: privateListenerAdministrationRoutes },
              { segments: ["desktop"], handle: hubAdministrationRoutes },
              { segments: ["desktop"], handle: connectHostRoutes },
              { segments: ["desktop"], handle: pushSenderRoutes },
              { segments: ["new-device-alerts"], handle: newDeviceAlertRoutes },
              {
                segments: ["access-activity", "change-notices"],
                handle: accessActivityRoutes,
              },
              { segments: ["thread-move-requests"], handle: threadMoveRequestRoutes },
              { segments: ["desktop", "providers"], handle: providerCredentialRoutes },
              { segments: ["secret-stores"], handle: secretStoresRoutes },
              {
                segments: ["desktop", "remote"],
                handle: localDeviceAdministrationRoutes,
              },
              { segments: ["shield"], handle: memberInstallRoutes },
              { segments: ["desktop"], handle: agentAccessAdministrationRoutes },
              { segments: ["agent-access"], handle: agentAccessLoopbackRoutes },
              // OAuth sign-in for the agent endpoint lives outside `/api`; each
              // path is its own segment.
              { segments: Object.values(AGENT_OAUTH_ROUTES), handle: agentAccessLoopbackRoutes },
              { segments: ["desktop"], handle: personQuitRoutes },
              { segments: ["desktop"], handle: desktopAgentWorkRoutes },
              { segments: ["desktop"], handle: desktopHostUpdateRoutes },
              { segments: ["host-control"], handle: hostControlRoutes },
              { segments: ["diagnostics"], handle: supportBundleRoutes },
              { segments: ["thread-external-content"], handle: externalContentRoutes },
            ],
            { fallbackOnMiss: false },
          );
          const localServer = await serve({
            hostname: options.hostname,
            port: options.port,
            maxRequestBodySize: MAX_CHAT_ATTACHMENT_BYTES,
            fetch: async (request) => {
              const url = new URL(request.url);
              if (url.pathname === "/health") {
                return healthResponse(
                  version,
                  options.instanceId,
                  hostActivity(providerRuntimeRegistry),
                  existsSync(
                    join(
                      options.webAssetsPath ?? resolveWebAssetsPath(),
                      CANVAS_PREVIEW_ASSET_FOLDER,
                      CANVAS_PREVIEW_PAGE,
                    ),
                  ),
                );
              }
              // Every route below trusts a loopback Origin as the renderer, so a
              // page on another loopback port (a dev server a Code thread
              // started, say) is refused here before any route can reflect it
              // into CORS or mint local authority for it.
              if (
                isForeignLoopbackOrigin(
                  request.headers.get("origin"),
                  url,
                  options.allowedRendererHttpOrigin,
                )
              ) {
                return Response.json(
                  { category: "unauthorized", message: "Renderer origin is not allowed." },
                  { status: 403, headers: { vary: "Origin" } },
                );
              }
              // Intentionally pre-auth (like /health): returns static, non-sensitive
              // host identity so the UI can render the selector before capability exchange.
              // Only this loopback listener answers it; the private listener refuses
              // the route, so the host's platform reaches only a window on this host.
              if (url.pathname === "/api/hosts") {
                const origin = request.headers.get("origin");
                const headers = new Headers({ vary: "Origin" });
                if (
                  origin !== null &&
                  isAllowedRendererOrigin(origin, options.allowedRendererHttpOrigin)
                ) {
                  headers.set("access-control-allow-origin", origin);
                }
                return Response.json(
                  { hosts: listHosts(localHostDisplayName(), process.platform, hostname()) },
                  { headers },
                );
              }
              return (
                (await dispatchLoopbackAdminRoutes(request, url.pathname)) ??
                (await dispatchMeasuredProductRoutes(request)) ??
                (await webAssets(request)) ??
                new Response("Not Found", { status: 404 })
              );
            },
          });
          // Warming keeps one idle runtime per enabled provider so the first
          // turn of a new thread does not pay provider startup. It starts only
          // once the listener binds, so a server that never serves leaves no
          // provider process behind, and it is background work: a provider that
          // refuses to start must not delay or fail startup.
          warmingProviders = providerService.warmEnabledProviders().catch(() => undefined);
          // A grant is restored only for a caller that is eligible now, and a
          // routine's eligibility reads what its provider was observed to
          // support. Restoring before warming would lapse every grant.
          void warmingProviders.then(() => browserSessionGrants.restore()).catch(() => undefined);
          // Startup auto-enable: a launch-time private listener config (the
          // test/smoke seam) or else the listener the host last enabled from
          // its local administration channel is enabled through the controller
          // after the loopback listener binds. A failure fails closed with a
          // typed error code, keeps the remembered setting for the next start,
          // and never prevents the loopback listener from serving.
          const givenListenerConfig = options.remoteListener?.config;
          const startupListenerConfig = givenListenerConfig ?? privateListenerSetting.load();
          if (startupListenerConfig !== undefined) {
            try {
              await (givenListenerConfig === undefined
                ? privateListenerController.resume(startupListenerConfig)
                : privateListenerController.enable(startupListenerConfig));
              remoteHost.recordStartupListener();
            } catch (error) {
              remoteListenerError =
                error instanceof Error &&
                "code" in error &&
                isPrivateListenerFailureCode(error.code)
                  ? error.code
                  : "bind-failed";
            }
          }
          inactiveThreadSettleSweep.start();
          // The completed-thread timer starts only once the host is serving,
          // so a host that fails to bind never archives anything on its own,
          // and the stop below is registered before the first pass runs. It
          // and the three beside it select candidates after launch so their
          // first passes leave the host free for the window's first requests.
          codeThreadSweepsStart = setTimeout(() => {
            completedThreadArchiveSweep.start();
            mergedThreadPutAway?.start();
            linkedIssueWriteBack?.start();
            worktreeReclaimSweep.start();
          }, CODE_THREAD_SWEEPS_START_DELAY_MS);
          codeThreadSweepsStart.unref?.();
          scratchFolderCleanup.start();
          idleCompactions.start();
          stopPlannerStatistics = startPlannerStatisticsRefresh({
            connection: persistence.connection,
            busy: () => liveTurns.count() > 0,
          });
          personMemorySweep.start();
          // The memory guard reads the last run's state before it overwrites
          // it, so the next-start notice survives a crash.
          await hostMemoryGuard.start();
          // Artifact sync pulls and drains its queue now and on an interval,
          // only once the host is serving; with sync off each pass returns
          // before any store call.
          stopArtifactSync = artifactSyncService.start();
          // Public links past their expiry give up their owner secrets, and
          // revokes still owed are retried, now and hourly.
          stopPublicShareSweep = canvasPublicShareService.start();
          // A leave the host stopped in the middle of finishes its cleanup:
          // sync off and the device key deleted.
          void replicaMembershipService.finishLeaving().catch(() => undefined);
          const remoteListener = remoteHost.listener();
          return {
            url: localServer.url,
            ...(remoteListener === undefined ? {} : { remoteListener }),
            ...(remoteListenerError === undefined ? {} : { remoteListenerError }),
            diagnostics: composeHostDiagnostics,
            backup: (label = "manual") => persistence.createVerifiedBackup(label),
            stop: (closeActiveConnections = false) => {
              // R4: attempt both remote and local shutdowns even when one
              // throws synchronously. Both calls are wrapped in
              // Promise.resolve().then() so synchronous throws become
              // rejections that are captured and settled together. The first
              // deterministic failure (remote before local) is propagated.
              // The public entrance is a listener of its own; it closes with the
              // others, and a later look cannot reopen it.
              const publicStop = Promise.resolve().then(() => publicEntrance.close());
              if (remoteHost.gateway() === undefined) {
                return Promise.all([
                  publicStop.catch(() => undefined),
                  localServer.stop(closeActiveConnections),
                ]).then(() => undefined);
              }
              const remoteStop = Promise.resolve().then(() =>
                Promise.all([privateListenerController.disable(), publicStop]),
              );
              const localStop = Promise.resolve().then(() =>
                localServer.stop(closeActiveConnections),
              );
              return Promise.all([
                remoteStop.then(
                  () => undefined,
                  (error) => error,
                ),
                localStop.then(
                  () => undefined,
                  (error) => error,
                ),
              ]).then(([remoteError, localError]) => {
                if (remoteError !== undefined) throw remoteError;
                if (localError !== undefined) throw localError;
              });
            },
          } satisfies OctantServer;
        },
        catch: () =>
          new ServerStartupFailed({
            category: "server-unavailable",
            message: "Octant could not bind the local server.",
          }),
      }).pipe(Effect.onError(() => Effect.promise(() => cloudSessions.service.close()))),
      (server) =>
        Effect.promise(async () => {
          hostResourceBudget.dispose();
          hostAutoUpdateScheduler?.dispose();
          await sshHostSessions.dispose();
          hostUpdateService.dispose();
          let shutdownFailure: unknown;
          try {
            windowAuthorityStore.revokeNativeLeases();
          } catch (error) {
            shutdownFailure = error;
          }
          try {
            const previewCleanup = await serverPreviewTunnels.close();
            if (previewCleanup.status === "unsettled") {
              shutdownFailure = new Error("Server Project preview cleanup could not be confirmed.");
            }
          } catch (error) {
            shutdownFailure = error;
          }
          let httpStop: void | Promise<void> = undefined;
          try {
            githubAuthenticationPort.close();
          } catch (error) {
            shutdownFailure = error;
          }
          try {
            githubCataloguePort.close();
          } catch (error) {
            shutdownFailure = error;
          }
          try {
            // Interrupt the Automation scheduler's timer fiber before the
            // journal connection goes away; a pass is one synchronous section,
            // so shutdown can never interrupt a partial occurrence claim.
            await automationScheduler.stop();
          } catch (error) {
            shutdownFailure ??= error;
          }
          try {
            projectPullRequestCadence.stop();
          } catch (error) {
            shutdownFailure ??= error;
          }
          try {
            // Aborts any background fetch or auto-pull still running.
            checkoutFetchCadence.stop();
          } catch (error) {
            shutdownFailure ??= error;
          }
          stopRemoteBackgroundTimers();
          clearTimeout(codeThreadSweepsStart);
          completedThreadArchiveSweep.stop();
          inactiveThreadSettleSweep.stop();
          mergedThreadPutAway?.stop();
          linkedIssueWriteBack?.stop();
          worktreeReclaimSweep.stop();
          scratchFolderCleanup.stop();
          idleCompactions.stop();
          stopPlannerStatistics?.();
          personMemorySweep.stop();
          personMemory.close();
          serverAttachmentCleanup.close();
          try {
            await hostMemoryGuard.stop();
          } catch (error) {
            shutdownFailure ??= error;
          }
          // A clean stop saves the Work turns, so the next start replays only
          // what the rest of the stop journals.
          workTurnSnapshots.close();
          stopArtifactSync();
          stopPublicShareSweep();
          hostKeepAwake?.dispose();
          providerUsageLimitsService.stop();
          try {
            managedCloneService.close();
          } catch (error) {
            shutdownFailure = error;
          }
          try {
            managedCloneProcessPort.close();
          } catch (error) {
            shutdownFailure = error;
          }
          try {
            repositoryBootstrapService.close();
          } catch (error) {
            shutdownFailure = error;
          }
          try {
            githubRepositoryObservationPort.close();
          } catch (error) {
            shutdownFailure = error;
          }
          try {
            // Drop process-local live transcripts before HTTP drain. Open
            // NDJSON subscribers would otherwise keep connections alive, and
            // Git observations must still abort without waiting for that drain.
            agentRunLiveConversations.close();
          } catch (error) {
            shutdownFailure ??= error;
          }
          try {
            httpStop = server.stop(true);
          } catch (error) {
            shutdownFailure = error;
          }
          try {
            // Stop admission first, then request owned cloud cancellation while
            // both the journal and provider transport are still available.
            await cloudSessions.service.close();
          } catch (error) {
            shutdownFailure ??= error;
          }
          try {
            unsubscribeMachineChanges();
            unsubscribeThreadArchivals();
            unsubscribeFinishedThreads();
            unsubscribeRuntimeScratch();
            machineChangeFeed.close();
            workTurnService.closeLiveUpdates();
          } catch (error) {
            shutdownFailure = error;
          }
          try {
            await gitEnvironmentPort.close();
          } catch (error) {
            shutdownFailure ??= error;
          }
          skillDiscoveryService.stopWatching();
          try {
            await httpStop;
          } catch (error) {
            shutdownFailure ??= error;
          }
          try {
            await appleToolchainService.close();
          } catch (error) {
            shutdownFailure ??= error;
          }
          try {
            await androidToolchainService.close();
          } catch (error) {
            shutdownFailure ??= error;
          }
          try {
            await codeOperationRuntime?.close();
          } catch (error) {
            shutdownFailure ??= error;
          }
          try {
            await warmingProviders;
          } catch (error) {
            shutdownFailure ??= error;
          }
          try {
            await providerRuntimeRegistry.closeAll();
          } catch (error) {
            shutdownFailure ??= error;
          }
          try {
            zenService.close();
          } catch (error) {
            shutdownFailure ??= error;
          }
          try {
            flowRuns.close();
            projectBrowserService?.close();
            browserSessionGrants.close();
            browserUploadPermissions.close();
            browserDownloadPermissions.close();
          } catch (error) {
            shutdownFailure ??= error;
          }
          try {
            await browserDelegatedChildren.close();
          } catch (error) {
            shutdownFailure ??= error;
          }
          try {
            await browserAutomationService?.close();
          } catch (error) {
            shutdownFailure ??= error;
          }
          browserToolApprovalService?.close();
          serviceOffers.close();
          imageRoutes.close();
          try {
            stopComputerSettingsWatch();
            stopDesktopLeases();
          } catch (error) {
            shutdownFailure ??= error;
          }
          try {
            if (computerUseTools !== undefined) await computerUseTools.close();
            else await computerUseRuntime.close();
          } catch (error) {
            shutdownFailure ??= error;
          }
          try {
            await claudeResumeIdentityStore.close();
          } catch (error) {
            shutdownFailure ??= error;
          }
          try {
            await agentPluginMcpSessionManager.drainAll();
          } catch (error) {
            shutdownFailure ??= error;
          }
          if (shutdownFailure !== undefined) throw shutdownFailure;
        }),
    );
  });
}

export function fatalStartupOutput(error: unknown): string {
  const failure =
    error instanceof PersistenceStartupFailed || error instanceof ServerStartupFailed
      ? error
      : {
          category: "startup-failed",
          message: withStartupFailureReason(UNCLASSIFIED_STARTUP_FAILURE, error),
        };
  return startupFailedOutput(
    failure.category,
    failure.message,
    failure instanceof PersistenceStartupFailed ? failure.recovery : undefined,
  );
}

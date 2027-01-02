import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  THREAD_PROTOCOL,
  THREAD_WORKSPACE,
  THREAD_ROUTE,
  THREAD_NAVIGATION_TOPIC,
  THREAD_COMMAND,
} from "@octant/contracts/thread-protocol";
import {
  readToolEnabledThreadWithoutFolder,
  readToolEnabledTextView,
} from "./folderless/folderlessToolAuthority";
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
  folderAccessOf,
  importCanvasHtmlPage,
  parseUnifiedDiff,
  isToolAllowedByAllowlist,
} from "@octant/domain";
import { resolveWorktreeSettingsForProject } from "@octant/domain/code-worktree-cleanup-policy";
import type { PlatformToolHostPort } from "@octant/plugin-host/ports/platform-tools";
import {
  composeBuiltinPlatformToolSet,
  platformToolResultTaintsThread,
} from "@octant/plugin-host/platform-tools";
import { taintAppManagedToolResults } from "./providers/appManagedToolTaint";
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
  decodeThreadId,
  decodeFolderlessTurnId,
  decodeThreadRetentionThreadId,
  decodeFolderTurnRequestId,
  decodeCodeRelativePath,
  type ProjectHookThread,
  decodeCodeOperationId,
  MAX_CODE_OPERATION_REPLAY_LIMIT,
} from "@octant/contracts";
import { randomUUID } from "node:crypto";
import {
  isElevenLabsApiBaseUrl,
  resolveSpeechEndpoint,
  resolveTranscriptionEndpoint,
} from "@octant/domain";
import {
  makeOpenAiCompatibleSpeechAdapter,
  transcriptionPreferencesOf,
} from "./speech/speechAdapter";
import { createAppleSpeechEngine } from "./speech/appleSpeechEngine";
import type { NarrationForTurn } from "./speech/narrationTool";
import type { TranscriptionForTurn } from "./speech/transcriptionTool";
import { CredentialRequests } from "./credentials/credentialRequests";
import { createCredentialRequestRoutes } from "./credentials/credentialRequestRoutes";
import { registeredCredentialOperations } from "./credentials/credentialRequestTools";
import { createCredentialTool } from "./credentials/credentialTool";
import { wireChildTools } from "./wiring/childTools";
import { CHILD_AUTHORITY_AGGREGATES } from "./agentRun/agentRunChildTools";
import { OCTANT_CREDENTIAL_TOOL } from "@octant/contracts/credential-request";
import {
  startupFailedOutput,
  UNCLASSIFIED_STARTUP_FAILURE,
  withStartupFailureReason,
} from "./startupFailureReason";
import { Effect, Scope } from "effect";
import { WorkFileListingService } from "./folder/workFileListingService";
import { FolderThreadService } from "./folder/folderThreadService";
import type { ThreadFolderStatusReader } from "./threadFolders/threadFolderService";
import type { SidebarThreadStatusInput } from "@octant/domain/sidebar-thread-status-policy";
import { threadShelf, threadWoke } from "@octant/domain/thread-completion-policy";
import { FolderTurnService } from "./folder/folderTurnService";
import { folderSessionKey } from "./folder/folderTurnRuntime";
import { CheckoutThreadService } from "./checkout/checkoutThreadService";
import { ProjectHookService } from "./projectHooks/projectHookService";
import { createProjectHookRunner } from "./projectHooks/projectHookRunner";
import { createProjectHookRoutes } from "./projectHooks/projectHookRoutes";
import { threadWorkingDirectoryCurrent } from "./threadWorkingDirectoryAuthority";
import { createProjectHookJournal } from "./projectHooks/projectHookJournal";
import { checkoutSessionKey } from "./checkout/codeOperationRuntime";
import { isRoutineHostScope } from "./routineHostScope";
import { lowerScriptedWorkflowLevel } from "@octant/domain/scripted-workflow-policy";
import type { ScriptedWorkflowLevel } from "@octant/contracts/scripted-workflows";
import { HTML_VISUAL_TOOL_NAME } from "@octant/plugin-host/platform-tools";
import { platformToolOfferedUnderScope, turnScopeTools } from "./turnScope";
import { createThreadWaitsRouteHandler } from "./threadWaits/threadWaitsRoutes";
import { safeParentThreadId, ThreadWaitsService } from "./threadWaits/threadWaitsService";
import { agentRunNameForPerson } from "./sideTasks/threadUnfinishedWork";
import { makePublishedSnapshotSource } from "./publishedSnapshotSource";
import { makeConnectorAppSource } from "./connectorAppSource";
import type { ConnectorAppReadsSlot } from "./extensions/connectorAppToolCalls";
import { readThreadConnectorApp } from "./persistence/threadConnectorAppStore";
import {
  readFolderlessThreadWindow,
  readFolderlessAttempt,
} from "./persistence/folderlessThreadProjection";
import { hasProjectedThreads } from "./persistence/shellProjection";
import { startPlannerStatisticsRefresh } from "./persistence/plannerStatistics";
import { makeClaudeLibraryPublishes } from "./claudeLibraryPublishes";
import { assertReadableThreadWithoutFolder } from "./folderless/folderlessThreadService";
import { readFullDirectDevices } from "./persistence/remoteAccessProjection";
import { createContinueOnDesktopRoutes } from "./continueOnDesktopRoutes";
import { continuationResolver } from "./continuationDesign";
import { previewHtmlForThread, publishedVisualText } from "./canvas/htmlVisualPreview";
import { activeProjectOfMode } from "./canvasRoutes";
import { createThreadReadAuthority } from "./threadReadAuthority";
import { threadsMarkedDoneBy } from "./threadArchiveWatch";
import { createThreadNextMessagesRoutes } from "./followUps/threadNextMessagesRoutes";
import {
  CANVAS_DESIGN_FRAME_MAX_HEIGHT,
  CANVAS_DESIGN_FRAME_MIN_HEIGHT,
  LOCAL_HOST_ID,
  decodeThreadMessageQueueScope,
  type DiagnosticLanguageServers,
  type ProviderExecutionPolicy,
  type PublishedSnapshotRunRequest,
  type MessageSender,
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
import { MAX_FOLDERLESS_ATTACHMENT_BYTES } from "./folderless/folderlessAttachmentStore";
import { MAX_CODE_FILE_BODY_SIZE } from "./checkoutThreadRoutes";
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
  createCheckoutThreadMentionDirectory,
  ThreadMentionService,
} from "./folderless/threadMentionService";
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
import { wireCheckoutThreads } from "./wiring/checkoutThreads";
import { threadHasWork } from "./checkout/threadCleanupWork";
import { wireBrowser } from "./wiring/browser";
import { BROWSER_SECRET_CONSUMER } from "./browser/browserToolDefinition";
import { browserSecretOrigin } from "./browser/browserToolOperations";
import { readThreadExternalContentTaintVersion } from "./context/externalContentTaintProjection";
import { WEBHOOK_SECRET_CONSUMER } from "./automation/routineProposalTools";
import { wireCheckoutRuntime } from "./wiring/checkoutRuntime";
import { wireShip } from "./wiring/ship";
import { wireDevices } from "./wiring/devices";
import { wireCheckoutTooling } from "./wiring/checkoutTooling";
import {
  checkoutThreadSecrets,
  checkoutThreadUsesHandle,
  wireThreadSecrets,
  type ThreadSecretTurnFacts,
} from "./wiring/threadSecrets";
import { wireHarness } from "./wiring/harness";
import { wireFolderlessThreads } from "./wiring/folderlessThreads";
import { wireFolderThreads } from "./wiring/folderThreads";
import { workAgentTerminalId } from "./folder/workAgentTerminal";
import { wireContinuation } from "./wiring/continuation";
import { wireZen } from "./wiring/zen";
import { wireContext } from "./wiring/context";
import { wireWorkFiles } from "./wiring/workFiles";
import { StorageService } from "./storage/storageService";
import { wireStorageRoutes, watchStorageAuthority } from "./wiring/storage";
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
import { hasThreadRecord } from "./checkout/leftoverCreationSweep";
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
import { createHostSiblingThreadsSlot } from "./siblingThreads/hostSiblingThreadSource";
import type { ThreadReadToolPort } from "./siblingThreads/threadLifecyclePort";
import type { FolderThreadActionsSlot } from "./siblingThreads/crossProjectLaunch";
import type { NavigatorStopSlot } from "./navigatorAssistant/navigatorTools";
import { createThreadFolderHostPort } from "./threadFolders/threadFolderTools";
import { createConnectorsHostPort } from "./extensions/connectorsAgentTools";
import { wireReplica } from "./wiring/replica";
import { createPrefixRouteDispatcher } from "./wiring/routeDispatch";
import { createWorktreePreviewGateway } from "./worktreePreviewGateway";

export { MAX_FOLDERLESS_ATTACHMENT_BYTES };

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
export {
  admittedParentFolderlessContext,
  createAgentRunControlWorkspace,
} from "./wiring/agentRuns";
export { sameCanvasSkillScope } from "./wiring/canvas";
export {
  createExistingWorktreeCodeCheckoutObservation,
  createExistingWorktreeCodeFileRootAuthority,
  deriveExistingWorktreeCheckoutId,
  plainFolderCheckoutIdentity,
} from "./wiring/checkoutThreads";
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

/** How long after the listener binds the sweeps that read every checkout thread start. */
const CHECKOUT_THREAD_SWEEPS_START_DELAY_MS = 10_000;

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
      readWindowReach,
      zenDeskSlot,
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
      selectCheckoutConversation,
      workArtifactProjection,
      workCoordinatorProjection,
      folderThreadProjection,
      folderTurnProjection,
      folderTurnSnapshots,
      folderTurnsCutOffByRestart,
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
    yield* Effect.addFinalizer(() => Effect.sync(() => folderTurnSnapshots.close()));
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
      folderThreadProjection,
      browserAuthority,
      resolveThreadStrict,
      // Deferred: Work's running turns are wired later in this scope.
      runningFolderTurnAccess: (threadId) => runningFolderTurnAccess(threadId),
      runningFolderTurnSandbox: (threadId) => runningFolderTurnSandbox(threadId),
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
      folderThreadProjection,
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
      agentResultHolds,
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
      childCheckoutThreads,
      childResources,
      childToolHost,
      contributeChildTools,
      coordinatorWorkersHolder,
      externalContentIngestionStore,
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
      readThreadHarnessPendingApproval,
      threadFollowUpSuggestions,
      turnMetrics,
    } = wireAgentRuns({
      readWindowReach,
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
      runningFolderTurnAccess: (threadId) => runningFolderTurnAccess(threadId),
      runningFolderTurnSandbox: (threadId) => runningFolderTurnSandbox(threadId),
      onAgentRunWaitStateChanged: () =>
        machineChangeFeed.publish([
          "thread-follow-ups",
          THREAD_NAVIGATION_TOPIC.text,
          THREAD_NAVIGATION_TOPIC.folder,
          THREAD_NAVIGATION_TOPIC.checkout,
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
      selectCheckoutConversation,
      shieldHolder,
      windowAuthorityStore,
      folderThreadProjection,
      folderTurnProjection,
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
      issueActionRoutes,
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
      sessionOwnership,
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
      runningFolderTurnAccess: (threadId) => runningFolderTurnAccess(threadId),
      // Deferred like the line above: the store is built with Work's request state.
      answeredElsewhere: (threadId, answerer) => turnsAnsweredElsewhere.mark(threadId, answerer),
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
      folderThreadProjection,
    });
    const threadFolderStatusReaderSlot: { current?: ThreadFolderStatusReader } = {};
    const {
      authorizeGoalLoopThread,
      authorizeFolderThreadForWindow,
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
      readWindowReach,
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
      folderThreadProjection,
    });
    installRememberComputerUseApp(shellService);
    const {
      decisionAttention,
      runningFolderTurnAccess,
      runningFolderTurnSandbox,
      runningFolderTurns,
      turnsAnsweredElsewhere,
      workRequestRuntime,
      workLevelChangeHolder,
      declineReasonHolder,
      workRequestService,
      workShieldHolder,
    } = wireWorkRequestState({
      persistence,
      folderThreadProjection,
      codeActiveTurns,
      planService,
    });
    const {
      agentPluginMcpSessionManager,
      connectorHistory,
      connectorAppNoteOff,
      githubRoutineEventSources,
      folderlessAttachmentStore,
      textDataDirectory,
      claudeResumeIdentityStore,
      checkoutThreadDrivers,
      configuredDriverOptions,
      credentialBroker,
      credentialResolver,
      subscriptionOAuth,
      discoveryRoutes,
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
      managedCheckoutThreadCreation,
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
      suppressedExtensionIds,
      readThreadMcpDiagnostics,
      connectorOfferProposals,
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
      sessionOwnership,
      readWindowReach,
      answeredElsewhere: turnsAnsweredElsewhere.mark,
      runtimeScratch: threadRuntimeScratch,
      connectorAppReads,
      personDevices,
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
      isPairedDeviceScope,
      isRestrictedDeviceScope,
      liveTurns,
      machineChangeFeed,
      onWaitingAsk,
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
      folderThreadProjection,
      folderTurnProjection,
    });
    const narrationForTurn: NarrationForTurn = (turn) =>
      threadNarration.forTurn({
        ...turn,
        strict: () => resolveThreadStrict(String(turn.scopeId)),
        offers: serviceOffers,
        gates: speechGates,
        endpoint: () => {
          const resolved = resolveSpeechEndpoint(
            persistence.readShellSettings()?.settings.voice.synthesis,
            persistence.readProviderInstances(),
            { now: Date.now() },
          );
          if (
            resolved.status === "ready" &&
            isElevenLabsApiBaseUrl(resolved.instance.configuration.baseUrl)
          ) {
            return {
              status: "unavailable",
              reason: "ElevenLabs file narration stays off until separately verified.",
            };
          }
          return resolved;
        },
        adapter: ({ instance }) =>
          makeOpenAiCompatibleSpeechAdapter({
            instance,
            now: Date.now,
            ...(credentialResolver === undefined ? {} : { credentialResolver }),
            ...(subscriptionOAuth === undefined
              ? {}
              : { subscriptionOAuthHost: subscriptionOAuth }),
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
            { now: Date.now() },
          ),
        preferences: () =>
          transcriptionPreferencesOf(persistence.readShellSettings()?.settings.voice ?? {}),
        adapter: ({ instance }, preferences) =>
          makeOpenAiCompatibleSpeechAdapter({
            instance,
            transcriptionPreferences: preferences,
            now: Date.now,
            ...(credentialResolver === undefined ? {} : { credentialResolver }),
            ...(subscriptionOAuth === undefined
              ? {}
              : { subscriptionOAuthHost: subscriptionOAuth }),
          }),
      });
    const commandBroker =
      options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
        ? undefined
        : makeSecretStoreBrokerClient({
            url: options.credentialBrokerUrl,
            token: options.credentialBrokerToken,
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
    const credentialRequests = new CredentialRequests({
      ...(commandBroker?.requestCardRead === undefined
        ? {}
        : { resolveLinked: commandBroker.requestCardRead }),
      ...(commandBroker?.managedOnePasswordReadOperation === undefined
        ? {}
        : { resolveManaged: commandBroker.managedOnePasswordReadOperation }),
      ...(commandBroker?.managedOnePasswordVerifyBinding === undefined
        ? {}
        : { verifyManagedBindingCurrent: commandBroker.managedOnePasswordVerifyBinding }),
      ...(commandBroker?.managedOnePasswordBindingsForOperation === undefined
        ? {}
        : { listManagedBindings: commandBroker.managedOnePasswordBindingsForOperation }),
      hostLabel: localHostDisplayName(),
      recordReceipt: (receipt, actor) => commandJournal.record(receipt, actor),
      onChanged: () => machineChangeFeed.publish(["tool-approvals"]),
    });
    yield* Effect.addFinalizer(() => Effect.sync(() => credentialRequests.close()));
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
      folderThreadProjection,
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
      readWindowReach,
      projectGithubAccounts,
      projectForge: (projectId) => projectPullRequestService.projectForge(projectId),
      managedWorktreeReceipts,
      managedWorktreeSetReceipts,
      codeRepository,
      resolveProjectStrict,
      turnsAnsweredElsewhere,
      hostDrain,
      threadSecrets,
      resolveThreadStrict,
      providerAvailabilityMarks,
      isProjectPolicyTargetAllowed,
      isPersonPairedDeviceCurrent,
      toolEffectLedger,
      hostResourceBudget,
      serverAttachmentCleanup,
      serverConnection,
      cloudMachineServers,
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
      runningFolderTurnAccess,
      runningFolderTurnSandbox,
      sideTasks,
      sideTaskAgents,
      sideTaskReports,
      finishedReceipts,
      threadFollowUpSuggestions,
      toolEgressRules,
      turnMetrics,
      windowAuthorityStore,
      folderThreadProjection,
      folderTurnProjection,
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
      buildCheckoutThreadService,
      diskCleanupRoutes,
      canAccessCheckoutProject,
      checkoutAttachments,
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
      folderAttachments,
    } = yield* wireCheckoutThreads({
      readWindowReach,
      nativeHarnessRoutingStore,
      newThreadOfferIds,
      threadFollowUpSuggestions,
      threadUnfinishedWork,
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
      selectCheckoutConversation,
      worktreeBranchSuggestion,
      managedCheckoutThreadCreation,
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
      [THREAD_ROUTE.text]: (threadId) => assertReadableThreadWithoutFolder(persistence, threadId),
      [THREAD_ROUTE.folder]: (scope, threadId) => folderThreadService.read(scope, threadId),
      [THREAD_ROUTE.checkout]: async (scope, threadId) =>
        (await routeCheckoutThreadService.read(scope, threadId)).thread,
    });
    // Work and Code are wired below; a request only arrives after startup.
    const findConnectorApp = (
      windowId: WindowId,
      request: Pick<ConnectorAppRunRequest, "mode" | "threadId" | "turnId" | "toolCallId">,
    ) =>
      makeConnectorAppSource({
        readAuthority: threadReadAuthority,
        folderlessThreadSteps: (threadId, attemptId) => {
          const attempt = readFolderlessAttempt(persistence.connection, attemptId);
          return attempt === undefined || String(attempt.threadId) !== String(threadId)
            ? undefined
            : (attempt.toolSteps ?? []);
        },
        folderTurns: (window, threadId) => folderTurnService.turns(window, threadId),
        ...(routeCheckoutThreadService.conversation === undefined
          ? {}
          : { checkoutConversation: routeCheckoutThreadService.conversation }),
        read: (key) => readThreadConnectorApp(persistence.connection, key),
        strict: (threadId) => resolveThreadStrict(threadId),
      })(windowId, request);
    // The host's own person may drive a thread they can open there.
    connectorAppReads.current = {
      mayDrive: async (scopeId, thread) =>
        (await threadReadAuthority(scopeId, thread)).kind === "readable",
      findApp: findConnectorApp,
    };
    const storage = new StorageService({
      directory: join(persistence.dataDirectory, "storage"),
      journal: persistence.journal,
      credentialBrokerUrl: options.credentialBrokerUrl,
      credentialBrokerToken: options.credentialBrokerToken,
    });
    const stopWatchingStorage = watchStorageAuthority({
      persistence,
      storage,
      resolveThreadStrict,
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        stopWatchingStorage();
        storage.profiles.online.close();
      }),
    );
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
      canvasEnclosureCollector,
      canvasEnclosures,
      canvasEventStore,
      canvasFontCatalog,
      canvasNetworkAccess,
      canvasPublicShareService,
      canvasSharePasses,
      canvasRoutes,
      canvasService,
      canvasVersionImages,
      designRunTickets,
      forgetPurgedCanvasImages,
      replicaArtifactSync,
      resolveCanvasWorkspace,
      snapshotCanvas,
      threadProjectAssetRoot,
    } = wireCanvas({
      storage: storage.profiles,
      claudePublishes: makeClaudeLibraryPublishes({
        folderThreads: () =>
          folderThreadProjection.list().map((thread) => ({
            id: String(thread.id),
            projectId: thread.projectId,
            title: thread.title,
          })),
        folderTurns: (threadId) => folderTurnProjection.listForThread(decodeThreadId(threadId)),
        checkoutThreads: () =>
          persistence.readThreadsWithCheckout().map((thread) => ({
            id: String(thread.id),
            projectId: thread.projectId,
            title: thread.title,
          })),
        codeSummary: (threadId) => {
          const summary = codeBoardEventStore.summaryForThread(decodeThreadId(threadId));
          return summary.status === "ok" ? summary.frames : undefined;
        },
      }),
      // Work and Code are wired below; a request only arrives after startup.
      findPublishedSnapshot: (windowId: WindowId, request: PublishedSnapshotRunRequest) =>
        makePublishedSnapshotSource({
          folderTurns: (window, threadId) => folderTurnService.turns(window, threadId),
          ...(routeCheckoutThreadService.conversation === undefined
            ? {}
            : { checkoutConversation: routeCheckoutThreadService.conversation }),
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
      textDataDirectory,
      contributeChildTools,
      extensionApiService,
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
      folderThreadProjection,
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
      readWindowReach,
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
      folderThreadProjection,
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
      isPairedDeviceScope,
      isRestrictedDeviceScope,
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
          sender?: MessageSender,
        ) => Promise<ThreadMessageQueueResult>;
      };
    } = {};
    const folderThreadReadsSlot: { current?: ThreadReadToolPort } = {};
    const folderThreadActionsSlot: FolderThreadActionsSlot = {};
    // Set once the engine attaches, long after the folder turn builder is wired.
    const scriptedWorkflowToolsSlot: { current?: ScriptedWorkflowToolSource } = {};
    const {
      androidToolchainRoutes,
      appleToolchainRoutes,
      baseRouteCheckoutThreadService,
      checkoutThreadActionsFor,
      codePullRequestWaitPort,
      codePullRequestWaitRoutes,
      workflowPullRequestObservation,
      codeSessionRoutes,
      outlivingCheckoutSessions,
      pullRequestReviewRoutes,
      checkoutCompletedThreadSource,
      checkoutInactiveThreadSource,
      checkoutThreadKeptForOpenPullRequest,
      codeOperationRuntime,
      isCheckoutThreadFollowUpOpen,
      checkoutThreadService,
      activeWorkProjects,
      codeActiveWorkForWindow,
      checkoutSiblingThreadEvidence,
      checkoutThreadReads,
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
      repositoryTestProcessPort,
      routeCheckoutThreadService,
      onCheckoutTurnCancelled,
      terminalProcessPort,
      checkoutThreadsToolsFor,
    } = yield* wireCheckoutRuntime({
      storage,
      threadRuntimeScratch,
      planService,
      playbookService,
      projectHooks,
      connectorHistory,
      connectorAppNoteOff,
      threadFollowUpSuggestions,
      isPairedDeviceSessionCurrent,
      narrationForTurn,
      transcriptionForTurn,
      hostSiblingThreadsSlot,
      imageDescriber,
      resolveHostStrict,
      resolveThreadStrict,
      isPairedDeviceScope,
      isRestrictedDeviceScope,
      structuredOutputs,
      threadQueueSlot,
      folderThreadReadsSlot,
      folderThreadActionsSlot,
      readStartFromOriginDefault: (projectId) =>
        resolveWorktreeSettingsForProject(
          persistence.readCheckoutSettings()?.settings.worktrees,
          projectId,
        ).startFromOrigin ?? true,
      threadSecrets,
      threadSecretScopeCurrent,
      threadsWaitingSince: (threadIds) =>
        threadWaitsService?.threadsWaitingSince(THREAD_ROUTE.checkout, threadIds) ?? new Map(),
      threadsWithAgentsAtWork: (threadIds) =>
        threadWaitsService?.threadsWithAgentsAtWork(THREAD_ROUTE.checkout, threadIds) ?? new Set(),
      windowAuthorityStore,
      threadWakeups,
      usageLimitHandoffContinuation,
      folderThreadProjection,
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
      readThreadHarnessPendingApproval,
      agentMessageService,
      agentRunPersistence,
      agentsManagedToolsFor,
      coordinatorWorkersHolder,
      androidInputGrants,
      androidToolchainService,
      bindDeviceApprovals,
      buildCheckoutThreadService,
      appleToolchainService,
      browserAuthority,
      browserCaptures,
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
      checkoutThreadMentionDirectory: (): ReturnType<typeof createCheckoutThreadMentionDirectory> =>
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
      suppressedExtensionIds,
      resolveThreadExtraFolders,
      roots,
      runtimeOutsideContentMarks,
      selectCheckoutConversation,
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
    // a checkout thread's operation, or a folder thread's running turn, which takes
    // a decision only when it carries the call it was for. The runtimes that
    // own the transcripts are built after Shield.
    hostShield.showDecisionsWith((input) => {
      codeOperationRuntime?.recordShieldReview?.(input);
      if (input.requestId !== undefined) {
        folderTurnService.recordShieldReview({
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
      readWindowReach,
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
      checkoutThreadRoutes,
      debugConfigurationApprovals,
      debugService,
      languageServerApprovals,
      languageService,
      localServerRoutes,
      projectTerminals,
      remoteServerGrantLocalRoutes,
      remoteServerGrants,
    } = yield* wireCheckoutTooling({
      readWindowReach,
      forgeAccounts,
      threadReadPositionService,
      answeredElsewhere: turnsAnsweredElsewhere.mark,
      proposeFindingLesson: async (windowId, finding, note, current, signal) => {
        const lesson = await repoLessons.propose(
          { windowId, local: true, current, signal },
          {
            threadKind: "thread.checkout",
            scopeId: decodeImageGenerationScopeId(String(finding.threadId)),
          },
          finding.summary,
          note,
          String(finding.checkoutId),
        );
        return lesson.kind === "lesson-refused" ? lesson.reason : undefined;
      },
      childCheckoutThreads,
      configuredDriverOptions,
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
      folderThreadProjection,
      agentRunPersistence,
      worktreePreparation,
      childWorktreeSources,
      resolveChildWorktree,
      browserAuthority,
      serverConnection,
      serverProjectStore,
      canAccessCheckoutProject,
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
      routeCheckoutThreadService,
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
      folderlessAttemptsCutOffByRestart,
      folderlessThreadHiddenThreadIds,
      folderlessThreadRoutes,
      folderlessThreadService,
      checkoutThreadMentionDirectory,
      contributeFolderlessTools,
      guardFolderlessAttachmentPurge,
      linkedThreadRoutes,
      navigatorAssistantBindings,
      scaffoldRoutes,
      threadCheckpointRoutes,
      threadMentionRoutes,
      threadMentionService,
      threadNotesRoutes,
      workspacePresetRoutes,
    } = yield* wireFolderlessThreads({
      storage,
      isPairedDeviceScope,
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
      folderlessAttachmentStore,
      textDataDirectory,
      checkoutThreadService,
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
      routeCheckoutThreadService,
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
      workFileListingService: (): WorkFileListingService => workFileListingService,
      folderThreadService: (): FolderThreadService => folderThreadService,
      folderTurnService: (): FolderTurnService => folderTurnService,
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
      readonly turnId?: string;
      readonly mode: ThreadRoute;
      readonly threadId: string;
      readonly projectId: string | null;
      readonly workspaceRoot?: string;
      readonly fullAccess?: () => boolean;
      readonly allowed?: (() => boolean) | undefined;
      /** Whether whoever started the turn is still here; without it no file is read or loaded for a page. */
      readonly attended?: (() => boolean) | undefined;
      readonly previewLead?: PreviewLead | undefined;
    }): HtmlVisualToolDeps => {
      const canReadImages = () =>
        input.fullAccess?.() === true &&
        input.allowed?.() !== false &&
        input.attended?.() !== false &&
        !resolveThreadStrict(input.threadId) &&
        input.projectId !== null;
      const projectId = input.projectId;
      const lead = input.previewLead;
      return {
        ...(input.workspaceRoot === undefined ? {} : { workspaceRoot: input.workspaceRoot }),
        canReadImages,
        // A memory Project has no folder, and its designs name no kept copy.
        ...(projectId === null || input.mode === THREAD_ROUTE.text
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
          allowed: () =>
            input.allowed?.() !== false &&
            input.attended?.() !== false &&
            !resolveThreadStrict(input.threadId),
        }),
        renderInlineHtml: async ({
          title,
          html,
          height,
          assets,
          pictures,
          readsImages,
          signal,
        }) => {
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
              message: "The artifact's Project is unavailable.",
            };
          }
          const workspace =
            input.mode === THREAD_ROUTE.text && input.projectId !== null
              ? ({
                  kind: THREAD_WORKSPACE.text,
                  projectId: decodeProjectId(input.projectId),
                } as const)
              : resolvedWorkspace;
          if (
            signal?.aborted ||
            input.allowed?.() === false ||
            (readsImages === true && !canReadImages())
          ) {
            return { status: "refused", message: "The thread can no longer publish this visual." };
          }
          const created = canvasService.createInlineVisual(
            {
              mode: input.mode,
              projectId: input.projectId,
              hostId: String(LOCAL_HOST_ID),
              workspace,
              originThreadId: input.threadId,
            },
            project,
            { title, block, renderedText, visualTurnId: input.turnId },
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
      canOpenWorkspaceThread,
      fileMentionRoutes,
      fileMentionService,
      goalLoopRoutes,
      goalLoopService,
      outlivingFolderSessions,
      threadExportRoutes,
      threadExportService,
      threadHandOffProvider,
      threadHandOffRoutes,
      threadMessageQueue,
      threadMessageQueueRoutes,
      threadWakeupRoutes,
      workSessionRoutes,
      folderThreadWakeupPort,
      observeFolderThreadRuntime,
      workCoordinatorService,
      folderThreadService,
      folderThreadMentions,
      folderThreadReads,
      folderThreadsToolsFor,
      folderThreadServiceWithWorkflows,
      folderTurnService,
      workflowService,
      sendThreadTurn,
      startProjectThread,
    } = yield* wireFolderThreads({
      storage,
      agentRunOrchestration,
      nativeHarnessRoutingStore,
      newThreadOfferIds,
      threadRuntimeScratch,
      folderThreadActionsSlot,
      scriptedWorkflowToolsSlot,
      checkoutThreadActionsFor,
      structuredOutputs,
      htmlVisualToolsFor: (input) =>
        taintAppManagedToolResults({
          tools: createHtmlVisualTools({
            ...buildInlineHtmlToolDeps({
              mode: THREAD_ROUTE.folder,
              turnId: input.turnId,
              fullAccess: input.fullAccess,
              allowed: input.allowed,
              attended: input.attended,
              previewLead: input.previewLead,
              threadId: input.threadId,
              projectId: input.projectId,
              ...(input.workspaceRoot === undefined ? {} : { workspaceRoot: input.workspaceRoot }),
            }),
            mode: THREAD_ROUTE.folder,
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
      credentialRequests,
      credentialOperations,
      credentialScopeCurrent,
      narrationForTurn,
      hostSiblingThreadsSlot,
      checkoutThreadReads,
      transcriptionForTurn,
      imageDescriber,
      resolveThreadStrict,
      machineChangeFeed,
      threadWakeups,
      usageLimitHandoffContinuation,
      codeProjectAccess,
      isPairedDeviceScope,
      isRestrictedDeviceScope,
      conversationInputTransfer,
      codeBoardEventStore,
      personMemoryAccess,
      octantInstructions,
      projectMemoryAccess,
      runtimeForgeChanges,
      nativeHarnessSessions,
      restartContinuation,
      guardFolderlessAttachmentPurge,
      folderTurnProjection,
      threadAwaitsHarnessApproval,
      threadAwaitsHarnessQuestion,
      workLevelChangeHolder,
      declineReasonHolder,
      workRequestRuntime,
      workRequestService,
      onWindowRevoked,
      onHarnessPausedByPerson,
      runningFolderTurns,
      agentRunPersistence,
      agentsManagedToolsFor,
      authorizeGoalLoopThread,
      authorizeFolderThreadForWindow,
      automationEventStore,
      browserAuthority,
      browserCaptures,
      browserModelBindings,
      canAccessCheckoutProject,
      canvasAgentToolPort,
      canvasService,
      folderlessAttachmentStore,
      folderlessThreadService,
      checkoutAttachments,
      checkoutThreadService,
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
      codeActiveTurns,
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
      suppressedExtensionIds,
      readThreadMcpDiagnostics,
      connectorOfferProposals,
      roots,
      routeCheckoutThreadService,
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
      folderAttachments,
      workProjectStatusFiles,
      workProjectStatusReader,
      folderThreadProjection,
      isProjectPolicyTargetAllowed,
      serverAttachmentCleanup,
      serverConnection,
      serverProjectStore,
      shieldServerStore,
      threadsWaitingSince: (threadIds) =>
        threadWaitsService?.threadsWaitingSince(THREAD_ROUTE.folder, threadIds) ?? new Map(),
    });
    // An app's message is sent as the composer sends it, once the person allowed it.
    connectorAppReads.sendMessage = sendThreadTurn;

    folderThreadReadsSlot.current = folderThreadReads;
    threadQueueSlot.current = {
      read: (targetWindowId, scope) => threadMessageQueue.read(targetWindowId, scope),
      execute: (targetWindowId, command, sender) =>
        threadMessageQueue.execute(targetWindowId, command, sender),
    };
    threadWaitsService = new ThreadWaitsService({
      hostStartedAt,
      isThreadActive: (mode, threadId) => {
        try {
          if (mode === THREAD_ROUTE.checkout) {
            const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
            return thread?.lifecycle === "active" && thread.completedAt === undefined;
          }
          const thread = folderThreadProjection.read(decodeThreadId(threadId));
          return thread?.lifecycle === "active" && thread.completedAt === undefined;
        } catch {
          return false;
        }
      },
      isTurnRunning: (mode, threadId) => {
        try {
          if (mode === THREAD_ROUTE.checkout) {
            if (liveTurns.read(threadId) !== undefined) return true;
            return checkoutThreadService instanceof CheckoutThreadService
              ? checkoutThreadService.threadActivity(decodeThreadId(threadId)).executing === true
              : false;
          }
          return folderTurnService.isTurnActive(decodeThreadId(threadId));
        } catch {
          return false;
        }
      },
      liveTasks: {
        read: (mode, threadId) => {
          try {
            return mode === THREAD_ROUTE.checkout
              ? outlivingCheckoutSessions.liveTasks(checkoutSessionKey(decodeThreadId(threadId)))
              : outlivingFolderSessions.liveTasks(folderSessionKey(decodeThreadId(threadId)));
          } catch {
            return undefined;
          }
        },
        stopAll: async (mode, threadId) => {
          try {
            return mode === THREAD_ROUTE.checkout
              ? await outlivingCheckoutSessions.stopThread(
                  checkoutSessionKey(decodeThreadId(threadId)),
                )
              : await outlivingFolderSessions.stopThread(
                  folderSessionKey(decodeThreadId(threadId)),
                );
          } catch {
            return false;
          }
        },
        stopOne: async (mode, threadId, taskId) => {
          try {
            return mode === THREAD_ROUTE.checkout
              ? await outlivingCheckoutSessions.stopTask(
                  checkoutSessionKey(decodeThreadId(threadId)),
                  taskId,
                )
              : await outlivingFolderSessions.stopTask(
                  folderSessionKey(decodeThreadId(threadId)),
                  taskId,
                );
          } catch {
            return "not-found";
          }
        },
        threadsWaitingSince: (mode) =>
          mode === THREAD_ROUTE.checkout
            ? outlivingCheckoutSessions.threadsWaitingSince(THREAD_PROTOCOL.checkoutSessionPrefix)
            : outlivingFolderSessions.threadsWaitingSince(THREAD_PROTOCOL.folderSessionPrefix),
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
          persistence.agentRunProjection.workingChildrenSinceByParent(
            mode,
            agentRunOrchestration.waitsOnItsOwn(),
          ),
        waitsOnItsOwn: () => agentRunOrchestration.waitsOnItsOwn(),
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
      canOpenThread: canOpenWorkspaceThread,
      isPerson: (windowId) => !isRoutineHostScope(windowId) && !isRestrictedDeviceScope(windowId),
    });
    threadFolderStatusReaderSlot.current = (mode, threadIds, nowIso) => {
      const statuses = new Map<string, Partial<SidebarThreadStatusInput>>();
      if (threadIds.length === 0) return statuses;
      const requested = new Set(threadIds);
      const nowMs = Date.parse(nowIso);

      if (mode === THREAD_ROUTE.checkout) {
        const waits = threadWaitsService?.threadsWaitingSince(THREAD_ROUTE.checkout, threadIds);
        for (const thread of persistence.readThreadsWithCheckout()) {
          const threadId = String(thread.id);
          if (!requested.has(threadId)) continue;
          const base =
            checkoutThreadService instanceof CheckoutThreadService
              ? checkoutThreadService.threadStatusFacts(thread, nowIso, waits)
              : {};
          const followUpOpen = isCheckoutThreadFollowUpOpen(thread.id);
          statuses.set(threadId, {
            ...base,
            attention: base.attention === true || followUpOpen,
          });
        }
        return statuses;
      }

      if (mode === THREAD_ROUTE.folder) {
        const waits = threadWaitsService?.threadsWaitingSince(THREAD_ROUTE.folder, threadIds);
        for (const thread of folderThreadProjection.list()) {
          const threadId = String(thread.id);
          if (!requested.has(threadId)) continue;
          const activity = {
            ...observeFolderThreadRuntime(thread.id, undefined, thread.projectId),
            ...liveTurns.read(threadId),
          };
          statuses.set(
            threadId,
            folderThreadService.threadStatusFacts(thread, activity, nowIso, waits),
          );
        }
      }

      if (mode === THREAD_ROUTE.text || mode === THREAD_ROUTE.folder) {
        const textThreadRows = new Map(
          folderlessThreadService.navigation().threads.map((row) => [String(row.id), row] as const),
        );
        for (const thread of persistence.readThreadsWithoutFolder()) {
          const threadId = String(thread.id);
          if (!requested.has(threadId)) continue;
          const row = textThreadRows.get(threadId);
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
    // A folder thread's agent shell ends with the thread.
    onThreadArchived((threadId) => {
      void codeOperationRuntime?.terminals
        ?.terminate(workAgentTerminalId(threadId))
        .catch(() => undefined);
    });
    const continuation = yield* wireContinuation({
      agentResultHolds,
      helperQuestions,
      nativeHarnessQuestions,
      onHarnessQuestionAsked,
      onHarnessQuestionSettled,
      threadUnfinishedWorkHost,
      checkoutThreadService,
      folderThreadService,
      hostDrain,
      threadWakeups,
      usageLimitHandoffContinuation,
      folderThreadWakeupPort,
      checkoutThreadWakeupPort,
      pullRequestMergeObserver,
      coordinatorService,
      coordinatorWakes,
      agentRunOrchestration,
      agentRunParentAuthority,
      agentRunPersistence,
      agentRunsCutOffByRestart,
      capacityScheduler,
      folderlessAttemptsCutOffByRestart,
      folderlessThreadService,
      codeBoardEventStore,
      codeOperationRuntime,
      contextHarness,
      externalContentIngestionStore,
      goalLoopService,
      liftRestartRecovery,
      toolEffectLedger,
      liveTurns,
      persistence,
      routeCheckoutThreadService,
      sideTasks,
      sideTaskReports,
      threadMessageQueue,
      folderThreadProjection,
      folderTurnProjection,
      folderTurnsCutOffByRestart,
      folderTurnService,
    });
    // Threads archived, deleted or marked while the host was down, and any
    // removal that failed, are caught here.
    void threadRuntimeScratch
      .sweep(
        keepsThreadRuntimeScratch({
          readThread: {
            [THREAD_ROUTE.text]: (threadId) =>
              persistence.readThreadWithoutFolder(decodeThreadId(threadId)),
            [THREAD_ROUTE.folder]: (threadId) =>
              folderThreadProjection.read(decodeThreadId(threadId)),
            [THREAD_ROUTE.checkout]: (threadId) =>
              persistence.readThreadWithCheckout(decodeThreadId(threadId)),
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
        threads: folderThreadService,
        turns: folderTurnService,
        readThread: (threadId) => folderThreadProjection.read(threadId),
        purgeRecorded: (threadId) => {
          try {
            return (
              readThreadPurgeTombstone(
                persistence.connection,
                THREAD_ROUTE.folder,
                decodeThreadRetentionThreadId(threadId),
              ) !== undefined
            );
          } catch {
            return false;
          }
        },
        turnsOnThread: (threadId) => folderTurnProjection.listForThread(threadId),
        liftRestartRecovery,
        readProject: (projectId) => persistence.readProject(projectId),
        resetValid: continuation.usageResetValid,
        cutOffHold: continuation.cutOffToolCallHold,
      }),
      // Code steps run on the host's own Code service and runtime; a host
      // given a stand-in Code service has no Code receiver.
      ...(checkoutThreadService instanceof CheckoutThreadService &&
      codeOperationRuntime !== undefined
        ? {
            code: createScriptedWorkflowCodeReceiver({
              code: checkoutThreadService,
              runtime: codeOperationRuntime,
              recoverCheckouts: async () => {
                await routeCheckoutThreadService.bootstrap(ROUTINE_HOST_SCOPE_ID);
              },
              journal: persistence.journal,
              readThread: (threadId) => persistence.readThreadWithCheckout(threadId),
              readCheckout: (checkoutId) => persistence.readCodeCheckout(checkoutId),
              readRuntimeWorks: (threadId) => persistence.readCheckoutRuntimeWorks(threadId),
              threadOnRecord: (threadId) => hasThreadRecord(persistence.connection, threadId),
              purgeRecorded: (threadId) => {
                try {
                  return (
                    readThreadPurgeTombstone(
                      persistence.connection,
                      THREAD_ROUTE.checkout,
                      decodeThreadRetentionThreadId(threadId),
                    ) !== undefined
                  );
                } catch {
                  return false;
                }
              },
              readEvidence: (reference) => codeEvidence.read(reference),
              replyOf: (threadId, operationId) =>
                checkoutTurnDecisions.replyOf(threadId, operationId),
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
    const {
      navigatorAssistantRoutes,
      folderTurnRoutes,
      zenBackgroundRoutes,
      zenRoutes,
      zenService,
    } = wireZen({
      zenDeskSlot,
      connectorHistory,
      hostSiblingThreadsSlot,
      isPairedDeviceScope,
      isRestrictedDeviceScope,
      liveTurns,
      machineChangeFeed,
      navigatorStopSlot,
      onWindowRevoked,
      resolveThreadStrict,
      sendThreadTurn,
      siblingThreadsService,
      startProjectThread,
      contributeFolderlessTools,
      folderlessThreadService,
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
      folderTurnService,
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
      readWindowReach,
      threadWakeups,
      answeredElsewhere: turnsAnsweredElsewhere.mark,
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
      canAccessCheckoutProject,
      capacityScheduler,
      folderlessThreadService,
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
      routeCheckoutThreadService,
      serverProjectStore,
      spendCeilingService,
      windowAuthorityStore,
      folderThreadProjection,
      folderThreadService,
      folderTurnProjection,
      folderTurnService,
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
      canOpenWorkspaceThread,
      codeOperationRuntime,
      checkoutThreadService,
      coordinatorService,
      codeSessionAuthority,
      completeRepoLesson,
      isAuthenticatedPairedDeviceSessionCurrent,
      localSpeechEngine,
      speechGates,
      credentialResolver,
      subscriptionOAuth,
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
      routeCheckoutThreadService,
      roots,
      serverConnection,
      serverProjectStore,
      shellService,
      windowAuthorityStore,
      windowCanOpenThread,
      workArtifactProjection,
      folderThreadProjection,
      folderThreadService,
      folderTurnService,
      folderTurnProjection,
      workCoordinatorService,
      sendThreadTurn,
      threadMessageQueue,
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
      folderlessThreadService,
      checkoutCompletedThreadSource,
      checkoutInactiveThreadSource,
      checkoutThreadKeptForOpenPullRequest,
      threadWakeups,
      checkoutThreadService,
      contributeFolderlessTools,
      contributeCodeTools,
      contributeServerCodeTools,
      liveTurns,
      persistence,
      projectService,
      resolveThreadStrict,
      routeCheckoutThreadService,
      routineProposalService,
      serverConnection,
      serverProjectStore,
      windowAuthorityStore,
      folderThreadProjection,
      folderTurnProjection,
      folderThreadService,
      folderThreadServiceWithWorkflows,
      folderTurnService,
      workRequestService,
      checkoutTurnDecisions,
      threadMessageQueue,
      ...(codeOperationRuntime?.turnAwaitsPerson === undefined
        ? {}
        : {
            checkoutTurnAwaitsPerson:
              codeOperationRuntime.turnAwaitsPerson.bind(codeOperationRuntime),
          }),
      threadAwaitsHarnessApproval,
      threadAwaitsHarnessQuestion,
      isCheckoutThreadFollowUpOpen,
      observeFolderThreadRuntime,
      coordinatorService,
      playbookService,
      hostSiblingThreadsSlot,
      threadSecretFacts,
    });
    shellService.recordUnsavedStoreSettleRules(() => hasProjectedThreads(persistence.connection));
    const { threadNotifications, liveStatusNotifications, notifyWaitingAsk } =
      yield* wireThreadNotifications({
        shellService,
        windowAuthorityStore,
        folderlessThreadService,
        codeOperationRuntime,
        codeEvidence,
        coordinatorEscalations,
        coordinatorService,
        holdCompletion: (threadId, turnId, deliver) =>
          automationScheduler.holdThreadCompletion(threadId, turnId, deliver),
        folderlessThreadHiddenThreadIds,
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
        folderThreadProjection,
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
      folderThreadRoutes,
    } = wireWorkRequests({
      readWindowReach,
      decisionAttention,
      scriptedWorkflowQuestions: (reader) =>
        scriptedWorkflowEngine?.service.questions(reader) ?? [],
      threadReadPositionService,
      threadSecrets,
      agentRunInteractions,
      browserToolApprovalService,
      extensionToolApprovalService,
      connectorOfferProposals,
      serviceOffers,
      windowCanOpenThread,
      projectMemoryAccess,
      routineProposalService,
      decisionReviewModelPort,
      isProjectPolicyTargetAllowed,
      observeFolderThreadRuntime,
      workRequestService,
      agentRunOrchestration,
      agentRunPersistence,
      baseRouteCheckoutThreadService,
      folderlessThreadService,
      codeOperationRuntime,
      activeWorkProjects,
      codeActiveWorkForWindow,
      checkoutTurnDecisions,
      listCodeWorkerRequests,
      gitObservationPort,
      goalService,
      finishedReceipts,
      nativeHarnessApprovals,
      nativeHarnessQuestions,
      nativeHarnessSessions,
      persistence,
      projectService,
      providerDataDirectory,
      routeCheckoutThreadService,
      windowAuthorityStore,
      workArtifactProjection,
      workCoordinatorProjection,
      workCoordinatorService,
      workflowService,
      workProjectStatusReader,
      workResearchProjection,
      folderThreadProjection,
      folderThreadService,
      folderThreadServiceWithWorkflows,
      folderTurnProjection,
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
      [THREAD_ROUTE.checkout]: checkoutSiblingThreadEvidence,
      [THREAD_ROUTE.folder]: {
        threads: () => folderThreadProjection.list(),
        thread: (threadId) => folderThreadProjection.read(threadId),
        activity: observeFolderThreadRuntime,
        turnUpdates: (threadId) => folderTurnProjection.listForThread(threadId),
        mentions: folderThreadMentions,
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
      connectLibrary,
      connectShared,
      replicaMembershipRoutes,
      replicaMembershipService,
      replicaStoreSettingsRoutes,
      replicaSyncStatusRoutes,
      syncedArtifactRoutes,
    } = wireReplica({
      artifactLibraryService,
      canvasChoiceAnswerService,
      canvasCommentService,
      canvasEnclosureCollector,
      canvasEnclosures,
      canvasEventStore,
      canvasFontCatalog,
      canvasNetworkAccess,
      canvasService,
      designRunTickets,
      externalContentIngestionStore,
      folderBrowseService,
      folderlessThreadService,
      issueVideoClipTicket: (input) => issueVideoClipTicketSlot?.(input),
      options,
      persistence,
      providerDataDirectory,
      replicaArtifactSync,
      resolveCanvasWorkspace,
      windowAuthorityStore,
      folderThreadProjection,
    });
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
            canAccessCheckoutProject(decodeWindowId(window), decodeProjectId(project))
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
            canAccessCheckoutProject(scopeId, decodeProjectId(project))
          );
        } catch {
          return false;
        }
      },
      context: commandCredentialContext({
        persistence,
        read: async (window, thread) => (await checkoutThreadService.read(window, thread)).thread,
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
        canAccess: canAccessCheckoutProject,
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
    onWindowRevoked((window) => connectorOfferProposals.revokeWindow(window));
    projectService.onProjectArchived((project) =>
      connectorOfferProposals.forgetProject(String(project.id)),
    );
    onThreadArchived((threadId) => connectorOfferProposals.forgetThread(threadId));
    const unsubscribeConnectorProposalDone = persistence.journal.subscribeCommitted((append) => {
      for (const threadId of threadsMarkedDoneBy(append)) {
        connectorOfferProposals.forgetThread(threadId);
      }
    });
    yield* Effect.addFinalizer(() => Effect.sync(unsubscribeConnectorProposalDone));
    yield* Effect.addFinalizer(() => Effect.sync(() => commands.close()));
    const commandRoutes = commandCredentialRoutes(
      commands,
      windowAuthorityStore,
      options.allowedRendererHttpOrigin,
      { sessionCurrent: isPairedDeviceSessionCurrent },
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => projectMemoryAccess.proposals.close()));
    // Plan reads Project memory and refuses every write to it.
    contributeCodeTools(({ windowId, thread, readThread }) =>
      projectMemoryAccess.toolsFor({
        windowId,
        mode: THREAD_ROUTE.checkout,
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
      readonly mode: typeof THREAD_ROUTE.checkout | typeof THREAD_ROUTE.text;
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
      /** The folderless turn or Code operation that owns a visual. Only Code uses it for a claim's output hold. */
      readonly turnId?: string;
      /** A checkout turn's workflows tool: the turn's live reads, and whether the host runs the turn as itself. */
      readonly workflows?: {
        readonly hostRun: boolean;
        readonly liveLevel: () => ScriptedWorkflowLevel | undefined;
        readonly threadExists: () => boolean;
      };
    }) => {
      const allowlist = input.toolConstraints ?? [];
      const scopeAllows = turnScopeTools(input.windowId, {
        registeredWindowIds: () => windowAuthorityStore.listWindowIds(),
        isPairedDeviceScope,
        isRestrictedDeviceScope,
      });
      const structuredOutput = createStructuredOutputHostPort(
        input.threadId,
        structuredOutputs,
        input.mode === THREAD_ROUTE.checkout && input.turnId !== undefined
          ? { turnId: input.turnId }
          : undefined,
      );
      // Only a checkout thread that coordinates now gets its playbooks.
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
        input.mode === THREAD_ROUTE.checkout &&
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
                allowed: () => scopeAllows(),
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
          allowed: scopeAllows,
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
              .readThreadsWithCheckout()
              .filter((candidate) => String(candidate.projectId) === String(projectId)).length +
            folderThreadProjection
              .list()
              .filter((candidate) => String(candidate.projectId) === String(projectId)).length,
        }),
        environment: createEnvironmentHostPort({
          windowId: input.windowId,
          // A checkout turn links and forgets for its own thread; Chat has neither.
          ...(input.mode !== THREAD_ROUTE.checkout
            ? {}
            : {
                computers: {
                  link: async (request) => {
                    const port = computerLinksHolder.computers;
                    if (port === undefined) return HUB_UNAVAILABLE;
                    const { level, ...rest } = request;
                    return await port.link(
                      { mode: THREAD_ROUTE.checkout, threadId: input.threadId },
                      { ...rest, ...(level === undefined ? {} : { level }) },
                    );
                  },
                  forget: async ({ memberId }) =>
                    (await computerLinksHolder.computers?.forget(
                      { mode: THREAD_ROUTE.checkout, threadId: input.threadId },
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
              persistence.readCheckoutSettings()?.settings.worktrees?.startFromOrigin ?? true,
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
                const currentCheckoutSettings =
                  persistence.readCheckoutSettings()?.settings ??
                  (await checkoutThreadService.bootstrap(input.windowId)).settings;
                await checkoutThreadService.execute(input.windowId, {
                  kind: THREAD_COMMAND.checkout.updateSettings,
                  expectedVersion: currentCheckoutSettings.version,
                  defaultExecutionPolicy: currentCheckoutSettings.defaultExecutionPolicy,
                  defaultPermissionPersistence:
                    currentCheckoutSettings.defaultPermissionPersistence,
                  ...(currentCheckoutSettings.externalEditor === undefined
                    ? {}
                    : { externalEditor: currentCheckoutSettings.externalEditor }),
                  worktrees: {
                    ...currentCheckoutSettings.worktrees,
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
            const nextCode = persistence.readCheckoutSettings()?.settings;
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
        }),
        html: createHtmlVisualHostPort(
          buildInlineHtmlToolDeps({
            ...input,
            allowed: () => input.visualAllowed() && scopeAllows(HTML_VISUAL_TOOL_NAME),
            attended: () => scopeAllows(),
            fullAccess: () => input.imageAccess?.() === true,
            previewLead: workflowsHostRun ? undefined : input.previewLead,
          }),
        ),
        ...(playbooks === undefined ? {} : { playbooks }),
        ...(workflows === undefined ? {} : { workflows }),
        threadFolders: createThreadFolderHostPort({
          windowId: input.windowId,
          defaultMode:
            input.mode === THREAD_ROUTE.checkout ? THREAD_ROUTE.checkout : THREAD_ROUTE.folder,
          ...(input.threadId === undefined ? {} : { sourceThreadId: input.threadId }),
          service: threadFolderService,
        }),
        ...(() => {
          const connectors = createConnectorsHostPort({
            windowId: input.windowId,
            mode: input.mode,
            threadId: input.threadId,
            projectId: input.projectId,
            isHostRun: workflowsHostRun,
            isRestrictedDevice: isRestrictedDeviceScope(input.windowId),
            inspectThread: () =>
              readThreadMcpDiagnostics(
                { mode: input.mode, threadId: input.threadId },
                { actsAsHostPerson: false },
              ),
            inPlan: () => input.readPosture?.() === "plan",
            fullAccess: () => input.readPosture?.() === "full-access",
            ...(input.mode === THREAD_ROUTE.checkout ? { proposals: connectorOfferProposals } : {}),
            allowed: () => scopeAllows(),
          });
          return connectors === undefined ? {} : { connectors };
        })(),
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
      // A checkout turn the host runs as itself is not offered the tool, and a
      // call that names it anyway is refused by name through every set around this one.
      return input.mode === THREAD_ROUTE.checkout && input.workflows !== undefined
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
          mode: THREAD_ROUTE.checkout,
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
    // Folderless turns omit askConfirm, so octant_projects, octant_environment, and
    // octant_theme advertise read-only schemas here. buildPlatformTools already
    // wraps every tool with provenance-aware taintAppManagedToolResults (marking
    // content-bearing reads/previews while keeping static help and pure host
    // receipts clean), so { results: "host-answers" } avoids double-tainting in
    // wiring/chat.ts.
    contributeFolderlessTools(
      (windowId, thread, turnId) =>
        buildPlatformTools({
          windowId,
          mode: THREAD_ROUTE.text,
          ...(turnId === undefined ? {} : { turnId }),
          threadId: String(thread.id),
          previewLead: thread,
          visualAllowed: () =>
            readToolEnabledThreadWithoutFolder(persistence, thread.id)?.lifecycle === "active",
          projectId: thread.projectId === undefined ? null : String(thread.projectId),
        }),
      { results: "host-answers" },
    );
    const { settleChildDevices } = wireChildTools({
      agentRunLiveConversations,
      androidToolchainService,
      appleToolchainService,
      browserCaptures,
      childCheckoutThreads,
      childResources,
      childToolHost,
      codeOperationRuntime,
      checkoutThreadsToolsFor,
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
      folderThreadProjection,
      folderThreadsToolsFor,
    });
    // Devices a child run had booted when the last host stopped; a boot never
    // waits on a toolchain that may be slow or gone.
    void settleChildDevices().catch(() => undefined);
    // Live Chat (text-thread) registered credential operations: read-only only,
    // honoring Tools off and Side Chat exclusion (withheldFromSideChat wraps
    // folderlessToolContributors) without adding secrets, files, or shell access.
    contributeFolderlessTools(
      (windowId, thread) =>
        createCredentialTool({
          registered: registeredCredentialOperations({
            service: credentialRequests,
            windowId: String(windowId),
            authority: {
              mode: THREAD_ROUTE.text,
              threadId: String(thread.id),
              ...(thread.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
              providerInstanceId: String(thread.providerInstanceId),
              modelId: thread.modelId,
              readThread: () => {
                const currentThread = persistence.readThreadWithoutFolder(thread.id);
                if (currentThread === undefined) return undefined;
                return {
                  lifecycle: currentThread.lifecycle,
                  ...(currentThread.toolsOff === undefined
                    ? {}
                    : { toolsOff: currentThread.toolsOff }),
                  ...(currentThread.projectId === undefined
                    ? {}
                    : { projectId: String(currentThread.projectId) }),
                  providerInstanceId: String(currentThread.providerInstanceId),
                  modelId: currentThread.modelId,
                };
              },
            },
            operations: credentialOperations,
            windowCurrent: () => credentialScopeCurrent(windowId),
            ownerVisible: true,
          }),
        }),
      { results: "host-answers" },
    );
    const resolveThreadCredentialActions = (threadRoute: ThreadRoute, threadId: string) => {
      let decodedId;
      try {
        decodedId = decodeThreadId(threadId);
      } catch {
        return {
          available: false as const,
          unavailableReason: "This thread was not found.",
        };
      }
      if (threadRoute === THREAD_ROUTE.text) {
        const thread = persistence.readThreadWithoutFolder(decodedId);
        if (thread === undefined) {
          return { available: false as const, unavailableReason: "This thread was not found." };
        }
        if (thread.lifecycle !== "active") {
          return {
            available: false as const,
            unavailableReason: "Archived threads cannot run 1Password actions.",
          };
        }
        if (thread.completedAt !== undefined) {
          return {
            available: false as const,
            unavailableReason: "Completed threads cannot run 1Password actions.",
          };
        }
        if (thread.toolsOff === true) {
          return {
            available: false as const,
            unavailableReason: "Tools are off in this thread.",
          };
        }
        const readOnlyOps = credentialOperations().filter((op) => op.readOnly === true);
        return {
          available: true as const,
          operations: readOnlyOps,
          current: () => {
            const latest = persistence.readThreadWithoutFolder(decodedId);
            return (
              latest !== undefined &&
              latest.lifecycle === "active" &&
              latest.completedAt === undefined &&
              latest.toolsOff !== true
            );
          },
        };
      }
      if (threadRoute === THREAD_ROUTE.folder) {
        const thread = folderThreadProjection.read(decodedId);
        if (thread === undefined) {
          return { available: false as const, unavailableReason: "This thread was not found." };
        }
        if (thread.lifecycle !== "active") {
          return {
            available: false as const,
            unavailableReason: "Archived threads cannot run 1Password actions.",
          };
        }
        if (thread.completedAt !== undefined) {
          return {
            available: false as const,
            unavailableReason: "Completed threads cannot run 1Password actions.",
          };
        }
        if (folderAccessOf(thread.access).executionPolicy === "plan") {
          return {
            available: false as const,
            unavailableReason: "Plan mode does not allow 1Password actions.",
          };
        }
        return {
          available: true as const,
          operations: credentialOperations(),
          current: () => {
            const latest = folderThreadProjection.read(decodedId);
            return (
              latest !== undefined &&
              latest.lifecycle === "active" &&
              latest.completedAt === undefined &&
              folderAccessOf(latest.access).executionPolicy !== "plan"
            );
          },
        };
      }
      const thread = persistence.readThreadWithCheckout(decodedId);
      if (thread === undefined) {
        return { available: false as const, unavailableReason: "This thread was not found." };
      }
      if (thread.lifecycle !== "active") {
        return {
          available: false as const,
          unavailableReason: "Archived threads cannot run 1Password actions.",
        };
      }
      if (thread.completedAt !== undefined) {
        return {
          available: false as const,
          unavailableReason: "Completed threads cannot run 1Password actions.",
        };
      }
      if (thread.executionPolicy === "plan") {
        return {
          available: false as const,
          unavailableReason: "Plan mode does not allow 1Password actions.",
        };
      }
      return {
        available: true as const,
        operations: credentialOperations(),
        current: () => {
          const latest = persistence.readThreadWithCheckout(decodedId);
          return (
            latest !== undefined &&
            latest.lifecycle === "active" &&
            latest.completedAt === undefined &&
            latest.executionPolicy !== "plan"
          );
        },
      };
    };
    const credentialRequestRoutes = createCredentialRequestRoutes(
      credentialRequests,
      windowAuthorityStore,
      {
        sessionCurrent: isPairedDeviceSessionCurrent,
        resolveThreadActions: resolveThreadCredentialActions,
      },
    );
    // One credential tool, composed from two sides that each keep their own
    // authority check: registered integration operations and saved commands.
    contributeCodeTools(
      ({ windowId, thread, readThread, folders, operationId, routineRun, coordinatorHostTurn }) => {
        const providerVersion = persistence.readProviderInstance(
          thread.providerInstanceId,
        )?.version;
        const windowCurrent = () => credentialScopeCurrent(windowId);
        return createCredentialTool({
          secrets: checkoutThreadSecrets(threadSecretFacts, {
            windowId,
            thread,
            readThread,
            folders,
            operationId,
            routineRun: routineRun !== undefined,
            coordinatorHostTurn: coordinatorHostTurn === true,
            hasHandleConsumer: checkoutThreadUsesHandle({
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
                  canAccessCheckoutProject(windowId, current.projectId) &&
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
      if (query.mode === THREAD_ROUTE.text) {
        const view = readToolEnabledTextView(
          persistence,
          decodeThreadId(query.threadId),
          folderlessThreadService,
        );
        if (view === undefined) return undefined;
        const attempt = view.turns
          .flatMap((turn) => turn.attempts)
          .find((item) => String(item.id) === query.admissionId);
        return attempt?.inputReceipt?.snapshotId !== query.snapshotId
          ? undefined
          : {
              owner: {
                mode: THREAD_ROUTE.text,
                threadId: query.threadId,
                projectId:
                  view.thread.projectId === undefined ? null : String(view.thread.projectId),
              },
              receipt: attempt.inputReceipt,
            };
      }
      if (query.mode === THREAD_ROUTE.folder) {
        const result = await folderTurnService.lookupFirstTurn(
          windowId,
          String(decodeFolderTurnRequestId(query.admissionId)),
        );
        if (
          result.kind !== "accepted" ||
          String(result.turn.threadId) !== query.threadId ||
          result.turn.inputReceipt?.snapshotId !== query.snapshotId
        )
          return undefined;
        return {
          owner: {
            mode: THREAD_ROUTE.folder,
            threadId: query.threadId,
            projectId: String(result.turn.projectId),
          },
          receipt: result.turn.inputReceipt,
        };
      }
      if (codeOperationRuntime === undefined) return undefined;
      const threadId = decodeThreadId(query.threadId);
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
      const thread = persistence.readThreadWithCheckout(threadId);
      return receipt === undefined || thread === undefined
        ? undefined
        : {
            owner: {
              mode: THREAD_ROUTE.checkout,
              threadId: query.threadId,
              projectId: String(thread.projectId),
            },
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
      if (!canOpenWorkspaceThread(windowId, input.mode, input.threadId)) return undefined;
      if (input.mode === THREAD_ROUTE.folder) {
        const thread = folderThreadProjection.read(decodeThreadId(input.threadId));
        const project =
          thread === undefined ? undefined : persistence.readProject(thread.projectId);
        return thread?.lifecycle === "active" &&
          project?.type === THREAD_ROUTE.folder &&
          project.lifecycle === "active"
          ? { mode: THREAD_ROUTE.folder, thread, project }
          : undefined;
      }
      const thread = persistence.readThreadWithCheckout(decodeThreadId(input.threadId));
      const project = thread === undefined ? undefined : persistence.readProject(thread.projectId);
      return thread?.lifecycle === "active" &&
        project?.type === THREAD_ROUTE.checkout &&
        project.lifecycle === "active"
        ? { mode: THREAD_ROUTE.checkout, thread, project }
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
        if (target.mode === THREAD_ROUTE.folder) {
          if (
            (folderTurnService.runningTurnAccess(input.threadId) ?? target.thread.access) === "plan"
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
        if (target.mode === THREAD_ROUTE.folder) {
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
          if (mode === THREAD_ROUTE.text) {
            const thread = assertReadableThreadWithoutFolder(persistence, decodeThreadId(threadId));
            if (thread.toolsOff === true) return undefined;
            if (turnId !== undefined) {
              const page = readFolderlessThreadWindow(persistence.connection, thread.id, {
                limit: 1,
                anchor: { kind: "through", turnId: decodeFolderlessTurnId(turnId) },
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
          if (mode === THREAD_ROUTE.folder) {
            const thread = await folderThreadService.read(scope, decodeThreadId(threadId));
            if (
              !thread ||
              (turnId !== undefined &&
                !folderTurnProjection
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
          const { thread } = await routeCheckoutThreadService.read(scope, decodeThreadId(threadId));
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
            const read = await routeCheckoutThreadService.conversationWindow?.(scope, thread.id, {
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
      storageRoutes: wireStorageRoutes({
        storage,
        codeBoardEventStore,
        folderTurnProjection,
        options,
        persistence,
        roots,
        codeWorkingDirectoryProbePath,
        windowAuthorityStore,
        isPairedDeviceScope,
        canOpenWorkspaceThread,
        folderThreadProjection,
        folderTurnService,
        codeSessionAuthority,
        codeOperationRuntime,
        folderBrowseService,
        resolveThreadStrict,
      }),
      cloudDocumentRoutes: wireCloudDocuments({
        options,
        persistence,
        roots,
        codeWorkingDirectoryProbePath,
        windowAuthorityStore,
        isPairedDeviceScope,
        canOpenWorkspaceThread,
        folderThreadProjection,
        folderTurnService,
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
      folderlessThreadRoutes,
      codeCheckoutOpenRoutes,
      terminalPathTargetRoutes,
      codeExternalEditorRoutes,
      codeOperationApprovalRoutes,
      codeProjectAccess,
      checkoutThreadRoutes,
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
      issueActionRoutes,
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
      folderThreadRoutes,
      folderTurnRoutes,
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
      threadVisitorLinkRoutes,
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
      codeEvidence,
      purgeStorage: (threadId) => storage.purge(threadId),
      connectLibrary,
      connectShared,
      readWindowReach,
      observeEveryTurnEnd,
      navigatorThreadId: () => navigatorAssistantBindings.read(),
      personalMoveActivity: (threadId) => {
        const checkoutThread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
        const folderThread = checkoutThread
          ? undefined
          : folderThreadProjection.read(decodeThreadId(threadId));
        const projectId = checkoutThread?.projectId ?? folderThread?.projectId;
        const live = checkoutThread
          ? outlivingCheckoutSessions.liveTasks(checkoutSessionKey(checkoutThread.id))
          : folderThread
            ? outlivingFolderSessions.liveTasks(folderSessionKey(folderThread.id))
            : undefined;
        const threadTerminal = checkoutThread
          ? codeOperationRuntime?.terminalRunning?.(threadId) === true
          : folderThread &&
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
            checkoutThread && debugService.hasSession(checkoutThread.id)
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
      checkoutThreadActionsFor,
      folderThreadActionsSlot,
      personDevices,
      navigatorStopSlot,
      providerUsageLimitsService,
      hostDrain,
      shieldServerStore,
      serverConnection,
      serverSshKeys,
      routeCheckoutThreadService,
      onCheckoutTurnCancelled,
      checkoutThreadWakeupPort,
      folderThreadWakeupPort,
      resolveThreadStrict,
      resolveProjectStrict,
      restartRecovery,
      agentGrantRouteSlot,
      pairedDeviceRouteSlot,
      hostSiblingThreadsSlot,
      workRequestRuntime,
      workRequestService,
      folderlessThreadService,
      browserCaptures,
      machineChangeFeed,
      canvasService,
      canvasCommentService,
      imageJobService,
      evictGeneratedImageScope: (scopeId) => imageRoutes.evictScope(scopeId),
      forgetConnectorOfferProposalsForProject: (projectId) =>
        connectorOfferProposals.forgetProject(projectId),
      liveTurns,
      managedWorktreeReceipts,
      managedWorktreeSetReceipts,
      managedWorktreeReclaim,
      threadNotifications,
      liveStatusNotifications,
      beginGoogleCliChange,
      webSearchSettings,
      folderThreadService,
      onSecretStoreLinkChange: () => commands.linkChanged(),
      onManagedOnePasswordChange: ({ accountChanged }) =>
        credentialRequests.notifyManagedAccountChanged(accountChanged),
      availableCredentialOperations: () =>
        credentialOperations().map((operation) => ({
          id: operation.id,
          label: operation.label,
          reason: operation.reason,
          consumer: operation.consumer,
          readOnly: operation.readOnly === true,
        })),
      browserUploadPermissions,
      browserDownloadPermissions,
      checkoutThreadService,
      playbookService,
      projectService,
      browserExtensionService,
      browserFlowService,
      browserProfileService,
      canvasEnclosures,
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
      folderlessAttachmentStore,
      checkoutAttachments,
      hubPushHandoffSlot,
      webhookEventSourceSlot,
      webhookEndpointSlot,
      directPushSender,
      heldSecretValues,
      pushSenderService,
      codeProjectAccess,
      ghPullRequestActions,
      projectPullRequestService,
      credentialBroker,
      credentialResolver,
      externalContentIngestionStore,
      generatedImageStore,
      videoJobService,
      debugConfigurationApprovals,
      debugService,
      hostMemoryGuard,
      languageServerApprovals,
      languageService,
      nativeHarnessApprovals,
      nativeHarnessQuestions,
      serverAttachmentCleanup,
      computerLinksHolder,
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
      folderAttachments,
      folderThreadProjection,
      folderTurnProjection,
      codeBoardEventStore,
      observeFolderThreadRuntime,
      folderTurnService,
      agentRunOrchestration,
    });
    // The idle check of a restorable worktree cleanup: every kind of work the
    // host tracks for a thread, the same turns and child runs a move waits for.
    setThreadWorkCheck((threadId, options) =>
      threadHasWork(
        {
          projectOf: (id) => persistence.readThreadWithCheckout(id)?.projectId,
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
              decodeThreadMessageQueueScope({ mode: THREAD_ROUTE.checkout, threadId: String(id) }),
            ),
          pendingWakeups: (id) =>
            threadWakeups.service?.list(THREAD_ROUTE.checkout, String(id)).length,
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
        folderTurnService.isTurnActive(decodeThreadId(threadId)) ||
        folderTurnService.isTurnStarting(decodeThreadId(threadId)),
      liveTurn: (threadId) => liveTurns.read(threadId) !== undefined,
      waitingAsk: (threadId) => {
        const thread = folderThreadProjection.read(decodeThreadId(threadId));
        return (
          thread !== undefined &&
          workRequestService
            .listForThread(thread.projectId, thread.id)
            .some((request) => request.status === "pending")
        );
      },
      childWork: (threadId) => childWorkGoing(threadId),
      debugSession: (threadId) => debugService.hasSession(decodeThreadId(threadId)),
      threadTerminal: (threadId) =>
        agentShellCommandRunning(codeOperationRuntime?.terminals, workAgentTerminalId(threadId)),
      projectTerminal: (projectId) => projectTerminals?.hasRunning(projectId) === true,
      queuedMessage: (threadId) =>
        threadMessageQueue.hasQueued(
          decodeThreadMessageQueueScope({ mode: THREAD_ROUTE.folder, threadId }),
        ),
      pendingWakeups: (threadId) =>
        threadWakeups.service?.list(THREAD_ROUTE.folder, threadId).length,
    };
    const scratchFolderCleanup = new ScratchFolderCleanup({
      readProjects: () => persistence.readProjects(),
      threadsOf: (projectId) =>
        folderThreadProjection
          .listByProject(projectId)
          .map((thread) =>
            scratchThreadFacts(
              thread,
              folderTurnProjection.latestForThread(thread.id)?.updatedAt,
              scratchThreadHasWork(scratchThreadWork, projectId, String(thread.id)),
            ),
          ),
      choices: () => persistence.readCheckoutSettings()?.settings.worktrees?.cleanup,
      enabledRoutineTargets: (projectId) =>
        routineTargetsScratchProject(
          persistence.automationProjection.listDefinitions(),
          projectId,
          folderThreadProjection.listByProject(projectId).map((thread) => String(thread.id)),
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
            persistence.readThreadWithCheckout(decodeThreadId(threadId))?.coordinatorThreadId !==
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
    let checkoutThreadSweepsStart: ReturnType<typeof setTimeout> | undefined;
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
              { segments: ["thread-visitor-links"], handle: threadVisitorLinkRoutes },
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
          const withWorktreePreview = createWorktreePreviewGateway(
            windowAuthorityStore,
            options.desktopBridgeSecret,
          );
          const localServer = await serve({
            hostname: options.hostname,
            port: options.port,
            maxRequestBodySize: MAX_FOLDERLESS_ATTACHMENT_BYTES,
            fetch: withWorktreePreview(async (request) => {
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
              // page on another loopback port (a dev server a checkout thread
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
            }),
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
          checkoutThreadSweepsStart = setTimeout(() => {
            completedThreadArchiveSweep.start();
            mergedThreadPutAway?.start();
            linkedIssueWriteBack?.start();
            worktreeReclaimSweep.start();
          }, CHECKOUT_THREAD_SWEEPS_START_DELAY_MS);
          checkoutThreadSweepsStart.unref?.();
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
          // First, before anything a running turn needs is closed under it.
          folderTurnService.holdForShutdown();
          folderlessThreadService.holdForShutdown();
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
          clearTimeout(checkoutThreadSweepsStart);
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
          // A clean stop saves the folder turns, so the next start replays only
          // what the rest of the stop journals.
          folderTurnSnapshots.close();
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
            folderTurnService.closeLiveUpdates();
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

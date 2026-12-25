import type { HubActScopeSlot } from "../hub/hubActScope";
import { olderFollowUpSenders } from "../automation/automationMessageSender";
import { connectorAppNotesContext } from "../persistence/threadConnectorAppNoteStore";
import { decodeComputerUseOwner } from "@octant/contracts/computer-use-plugin";
import { randomUUID } from "node:crypto";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import {
  LOCAL_HOST_ID,
  type ChatThread,
  type ChatThreadId,
  decodeAgentRunParentThreadId,
  decodeBrowserThreadId,
  decodeChatThreadId,
  decodeCodeThreadId,
  decodeImageGenerationScopeId,
  decodeLayoutNodeId,
  decodeMentionableThreadId,
  decodePaneId,
  decodeProjectId,
  decodeWorkspaceTabId,
  decodeWorkThreadId,
  type ProjectId,
  ReplayCursor,
  type WindowId,
  type WorkThreadId,
} from "@octant/contracts";
import { ExtensionProviderFamily } from "@octant/contracts/extensions";
import { Effect, Schema } from "effect";
import { ChatService } from "../chat/chatService";
import { readToolEnabledChatThread, readToolEnabledChatView } from "../chat/chatToolAuthority";
import { createToolsOffChatHost } from "../chat/toolsOffChatService";
import { createChatRouteHandler } from "../chatRoutes";
import {
  composerThreadProjectId,
  createComposerPromptAdmission,
} from "../composer/composerPromptAdmission";
import { CitedHostContentStore } from "../fileImagePreview";
import { createScaffoldRouteHandler } from "../scaffoldRoutes";
import { filterSkillCatalogForScope } from "@octant/plugin-host";
import { createWorkspacePresetRouteHandler } from "../workspacePresetRoutes";
import { CURATED_WORKSPACE_PRESETS } from "../workspacePresets/curatedWorkspacePresets";
import { createThreadCheckpointRouteHandler } from "../threadCheckpointRoutes";
import {
  createCheckpointChatPort,
  createCheckpointCodePort,
} from "../checkpoint/threadCheckpointPorts";
import { ThreadCheckpointService } from "../checkpoint/threadCheckpointService";
import { WorkFileListingService } from "../work/workFileListingService";
import { liveWorkFilesystem } from "../work/workFilesystemPort";
import { WorkThreadService } from "../work/workThreadService";
import { WorkTurnService } from "../work/workTurnService";
import { attachWorkRequestRuntime } from "../work/workRequestRuntime";
import { JournalNavigatorAssistantBindingStore } from "../navigatorAssistant/navigatorAssistantBindingStore";
import { MAX_CHAT_ATTACHMENT_BYTES } from "../chat/chatAttachmentStore";
import {
  createThreadImageAgentTools,
  createThreadImageGenerationHostPort,
} from "../image/imageAgentTools";
import { hostAttachmentPicturesUnder } from "../image/attachmentPicture";
import {
  createThreadVideoAgentTools,
  createThreadVideoGenerationHostPort,
} from "../video/videoAgentTools";
import type { ContributedMediaToolsResolver } from "../mediaTools/mediaToolPlugins";
import { attachedImageSources } from "../image/threadImageSourcePorts";
import { createLinkedThreadRouteHandler } from "../linkedThread/linkedThreadRoutes";
import { createLinkedThreadRuntime } from "../linkedThread/linkedThreadRuntime";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { withheldFromSideChat } from "../chat/sideChatToolScope";
import { SideChatSidecarStore } from "../chat/sideChatSidecarStore";
import {
  createChatSideChatThreadFactory,
  createChatThreadMentionDirectory,
  chatMentionWithinReach,
  codeMentionWithinReach,
  createCodeThreadMentionDirectory,
  createWorkThreadMentionDirectory,
  threadMentionContextResolver,
  sideChatReturnContextResolver,
  ThreadMentionService,
} from "../chat/threadMentionService";
import { ThreadDialogueService } from "../chat/threadDialogueService";
import {
  createSideChatSourceStateReader,
  resolveSideChatSourceContext,
} from "../chat/sideChatSource";
import {
  createSideChatSourceTools,
  createSideChatWorkFileReader,
  type SideChatFileSource,
} from "../chat/sideChatSourceTools";
import { createThreadMentionRouteHandler } from "../threadMentionRoutes";
import { createTrackerMentionProjects } from "../trackerMentions/trackerMentionProjects";
import { createTrackerMentionSearch } from "../trackerMentions/trackerMentionSearch";
import { ThreadNoteStore, ThreadNotesService } from "../threadNotes/threadNotes";
import { createThreadNotesRouteHandler } from "../threadNotes/threadNotesRoutes";
import { threadToolCallRecorders } from "../threadToolCallRecorder";
import {
  createExtensionChatResolver,
  createStoredExtensionMaterialLoader,
} from "../extensions/extensionChatResolver";
import { CURATED_SCAFFOLDS, curatedScaffoldTools } from "../scaffold/curatedScaffoldCatalog";
import { resolveAvailableTools } from "../scaffold/scaffoldFilesystem";
import { hydrateAgentMessageProjectionFromJournal } from "../agentMessage/agentMessageProjection";
import { createSideTaskTools } from "../sideTasks/sideTaskTools";
import { defaultShellSettings, findWorkspacePresetTarget } from "@octant/domain";
import { helperModelRolesSetUp } from "@octant/domain/thread-helper-model-policy";
import { createBrowserAppManagedTools } from "../browser/browserAppManagedTools";
import type { BrowserWiring } from "./browser";
import { createCanvasAgentTools } from "../canvas/canvasAgentTools";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import type { AppManagedToolSet } from "../chat/chatTurnRunner";
import { combineAppManagedToolSets } from "../providers/appManagedToolSet";
import { taintAppManagedToolResults } from "../providers/appManagedToolTaint";
import { describeTurnImages, type ImageDescriber } from "../harness/imageDescription";
import { createThreadImageDescriptionHostPort, lookToolForThread } from "../image/lookTool";
import { modelLabelOf } from "./imageDescriber";
import { supportsConversationInput } from "./conversationInputs";
import { providerToolCallPauseLimitMs, stalledTurnLimitMs } from "../providers/turnBudget";
import { requireJournalHydration } from "../persistence/journalHydration";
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
import type { WorkRequestStateWiring } from "./workRequestState";
import type { CodeWiring } from "./code";
import type { CodeRuntimeWiring } from "./codeRuntime";
import type { HarnessWiring } from "./harness";
import type { CanvasWiring } from "./canvas";
import type { ThreadRuntimeScratch } from "../providers/providerRuntimeScratch";

/**
 * Largest Work file a Side Chat will read. The tool returns at most a few
 * hundred lines of it, so anything past this is refused as too large rather
 * than loaded whole to show a sliver.
 */
const SIDE_CHAT_WORK_READ_MAX_BYTES = 2 * 1024 * 1024;

export type ChatDependencies = Pick<ServerStart, "options" | "persistence"> & {
  /** Each thread's durable folder for its runtime's own scratch. */
  readonly threadRuntimeScratch: ThreadRuntimeScratch;
  /** Sees images; absent on a host started without one. */
  readonly imageDescriber?: ImageDescriber;
  readonly hubActScopeSlot: HubActScopeSlot;
  readonly contributedMediaTools: ContributedMediaToolsResolver;
} & Pick<
    AuthorityWiring,
    | "agentRunPersistence"
    | "browserCaptures"
    | "imageGenerationOffers"
    | "videoOffers"
    | "isPairedDeviceScope"
    | "isRestrictedDeviceScope"
    | "liveTurns"
    | "machineChangeFeed"
    | "threadReadPositionService"
    | "onWindowRevoked"
    | "windowAuthorityStore"
    | "personMemoryAccess"
    | "octantInstructions"
  > &
  Pick<
    AgentRunsWiring,
    | "agentsManagedToolsFor"
    | "agentMentionSearch"
    | "capacityScheduler"
    | "externalContentIngestionStore"
    | "runtimeOutsideContentMarks"
    | "sideTasks"
    | "sideTaskReportAdmission"
    | "helperQuestions"
    | "threadUnfinishedWork"
    | "spendCeiling"
    | "threadAwaitsHarnessApproval"
    | "nativeHarnessRoutingStore"
  > &
  Pick<
    IntegrationsWiring,
    | "agentMessageProjection"
    | "agentMessageService"
    | "githubAdmittedHosts"
    | "githubIssueContextService"
    | "linearIssueContextService"
    | "threadOutsideContentMarks"
    | "trackerMentionTrackers"
  > &
  Pick<ComputerUseWiring, "computerToolsFor" | "computerUseTools"> &
  Pick<
    WorkspaceWiring,
    | "contextHarness"
    | "keptImageChoices"
    | "keptVideoChoices"
    | "projectMemoryAccess"
    | "projectService"
    | "gitObservationPort"
    | "shellService"
  > &
  Pick<WorkRequestStateWiring, "workRequestRuntime"> &
  Pick<CodeWiring, "environmentService"> &
  Partial<Pick<FoundationsWiring, "browserAuthority">> &
  Pick<FoundationsWiring, "usageLimitHandoffContinuation" | "hostDrain"> &
  Partial<Pick<AuthorityWiring, "browserModelBindings">> &
  Partial<Pick<BrowserWiring, "browserAutomationService" | "browserToolApprovalService">> &
  Pick<
    ProvidersWiring,
    | "agentPluginMcpSessionManager"
    | "connectorHistory"
    | "connectorAppNoteOff"
    | "chatAttachmentStore"
    | "chatDataDirectory"
    | "configuredDriverOptions"
    | "extensionActivationService"
    | "extensionApiService"
    | "extensionPackageStore"
    | "imageJobService"
    | "videoJobService"
    | "reviewedModelManifest"
    | "skillDiscoveryService"
    | "verifyModelToolsOnFirstUse"
    | "newThreadOfferIds"
    | "connectorOff"
  > &
  Pick<CodeRuntimeWiring, "codeService" | "routeCodeService"> &
  Pick<CanvasWiring, "canvasAgentToolPort"> &
  Pick<
    HarnessWiring,
    | "nativeHarnessComposition"
    | "nativeHarnessHooks"
    | "researchRouter"
    | "threadWork"
    | "webSearchSettings"
  > & {
    /** Wired by wireWorkFiles; read only after startup. */
    readonly workFileListingService: () => WorkFileListingService;
    /** Wired by wireWork; read only after startup. */
    readonly workThreadService: () => WorkThreadService;
    /** Wired by wireWork; read only after startup. */
    readonly workTurnService: () => WorkTurnService;
  } & Pick<
    FoundationsWiring,
    "providerRuntimeRegistry" | "conversationInputTransfer" | "resolveThreadStrict"
  >;

export function wireChat(deps: ChatDependencies) {
  const imageDescriber = deps.imageDescriber;
  const {
    conversationInputTransfer,
    gitObservationPort,
    projectService,
    trackerMentionTrackers,
    githubAdmittedHosts,
    threadAwaitsHarnessApproval,
    agentMessageProjection,
    agentMessageService,
    agentPluginMcpSessionManager,
    agentRunPersistence,
    agentsManagedToolsFor,
    browserCaptures,
    browserAuthority,
    browserModelBindings,
    browserAutomationService,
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
    imageJobService,
    videoJobService,
    linearIssueContextService,
    liveTurns,
    machineChangeFeed,
    threadReadPositionService,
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
    threadUnfinishedWork,
    skillDiscoveryService,
    spendCeiling,
    threadOutsideContentMarks,
    threadWork,
    windowAuthorityStore,
    workFileListingService,
    workThreadService,
    workTurnService,
    workRequestRuntime,
    personMemoryAccess,
    octantInstructions,
    keptImageChoices,
    keptVideoChoices,
    projectMemoryAccess,
  } = deps;
  return Effect.gen(function* () {
    let threadDialogueService: ThreadDialogueService | undefined;
    // Side Chat sidecars are ordinary Chat threads that must not appear in
    // Recents/Unfiled/Project listings; the store is the single source of which
    // ids stay hidden, while read() still opens them for the Side Chat tab.
    const sideChatSidecars = new SideChatSidecarStore(chatDataDirectory);
    yield* Effect.promise(() => sideChatSidecars.hydrate());
    // The host-owned Navigator conversation is an ordinary Chat thread that
    // must stay out of every listing, so it rides the same hidden-thread seam
    // as a Side Chat sidecar rather than a second hiding mechanism. Its
    // binding is journaled, so the conversation survives a restart.
    const navigatorAssistantBindings = new JournalNavigatorAssistantBindingStore({
      journal: persistence.journal,
      uuid: randomUUID,
    });
    // The Work folder a Side Chat's source thread reads from, re-derived on the
    // caller's window each time: the thread must be among the window's Work
    // threads, its Project active, and the thread on the Project's current
    // binding, the same checks an `@file` mention makes before it reads.
    const sideChatWorkFolder = async (windowId: WindowId, threadId: WorkThreadId) => {
      const bootstrap = await workThreadService().bootstrap(windowId);
      const thread = bootstrap.threads.find(
        (candidate) => String(candidate.id) === String(threadId),
      );
      if (thread === undefined) return undefined;
      const project = persistence.readProject(thread.projectId);
      if (project === undefined || project.type !== "work" || project.lifecycle !== "active") {
        return undefined;
      }
      const latest = project.bindingHistory.at(-1);
      if (
        thread.bindingRevisionId === undefined ||
        latest === undefined ||
        String(thread.bindingRevisionId) !== String(latest.revisionId)
      ) {
        return undefined;
      }
      return {
        projectId: project.id,
        projectName: project.name,
        canonicalRoot: approvedWorkingFolderRoot(project, thread.workingFolderId) ?? "",
        ...(thread.workingDirectory === undefined
          ? {}
          : { workingDirectory: String(thread.workingDirectory) }),
      };
    };
    const sideChatSourceState = createSideChatSourceStateReader({
      code: {
        readThread: async (windowId, threadId) =>
          (await routeCodeService.read(windowId, threadId)).thread,
        observeCheckout: (windowId, projectId, threadId) =>
          environmentService.observeThreadChanges(windowId, projectId, threadId),
        conversation: async (windowId, threadId, afterCursor, limit) => {
          const read = routeCodeService.conversation;
          if (read === undefined) throw new Error("Code conversation is unavailable.");
          return await read(windowId, threadId, afterCursor, limit);
        },
      },
      work: { readFolder: sideChatWorkFolder },
      subagents: (parentThreadId) =>
        agentRunPersistence.parentSummary(decodeAgentRunParentThreadId(parentThreadId)),
    });
    /**
     * The read-only file tools for a Side Chat turn, or `undefined` when the
     * thread is not a sidecar or its source has no files (Chat). Which tools
     * exist is fixed by the sidecar's recorded source mode; whether a call may
     * run is decided again at the call.
     */
    const sideChatFileTools = (windowId: WindowId, threadId: ChatThreadId) => {
      const sidecar = sideChatSidecars.findBySidecarThread(threadId);
      if (sidecar === undefined || sidecar.sourceMode === "chat") return undefined;
      const authorize = async () =>
        sideChatSidecars.findBySidecarThread(threadId) !== undefined &&
        (await threadMentionService.openableThread(windowId, sidecar.sourceThreadId)) !== undefined;
      let source: SideChatFileSource;
      if (sidecar.sourceMode === "code") {
        source = {
          mode: "code",
          threadId: decodeCodeThreadId(String(sidecar.sourceThreadId)),
          reads: {
            checkoutOf: async (codeThreadId) => {
              const view = await routeCodeService.read(windowId, codeThreadId);
              return {
                checkoutId: view.thread.checkoutId,
                availability: view.checkout.availability,
              };
            },
            listFiles: async (input) => {
              const list = routeCodeService.listFiles;
              if (list === undefined) {
                return {
                  status: "failed",
                  failure: { category: "unavailable", message: "File listing is unavailable." },
                };
              }
              return await list(windowId, input);
            },
            searchFiles: async (input) => {
              const search = routeCodeService.searchFiles;
              if (search === undefined) {
                return {
                  status: "failed",
                  failure: { category: "unavailable", message: "File search is unavailable." },
                };
              }
              return await search(windowId, input);
            },
            readFile: async (input) => {
              const read = routeCodeService.readFile;
              if (read === undefined) return { status: "unavailable" };
              return await read(windowId, input);
            },
          },
        };
      } else {
        const workThreadId = decodeWorkThreadId(String(sidecar.sourceThreadId));
        source = {
          mode: "work",
          threadId: workThreadId,
          reads: {
            listFiles: async (input) => {
              const folder = await sideChatWorkFolder(windowId, input.threadId);
              if (folder === undefined) {
                return {
                  status: "failed",
                  failure: {
                    category: "unauthorized",
                    message: "This Project's folder is not available.",
                  },
                };
              }
              return await workFileListingService().list({
                threadId: input.threadId,
                projectId: folder.projectId,
                rootPath: folder.canonicalRoot,
                ...(input.directory === undefined ? {} : { directory: input.directory }),
                ...(input.signal === undefined ? {} : { signal: input.signal }),
              });
            },
            readFile: createSideChatWorkFileReader({
              filesystem: liveWorkFilesystem,
              resolveRoot: async (id) => (await sideChatWorkFolder(windowId, id))?.canonicalRoot,
              maximumBytes: SIDE_CHAT_WORK_READ_MAX_BYTES,
            }),
          },
        };
      }
      return createSideChatSourceTools({ source, authorize });
    };
    // Areas built after Chat contribute to it here, so Chat never holds them:
    // a guard that must settle before a thread's attachments are purged, and
    // a source of app-managed tools for a thread's turns.
    const attachmentPurgeGuards: Array<(threadId: ChatThreadId) => Promise<void>> = [];
    const guardChatAttachmentPurge = (guard: (threadId: ChatThreadId) => Promise<void>): void => {
      attachmentPurgeGuards.push(guard);
    };
    type ChatToolContributor = (
      windowId: WindowId,
      thread: ChatThread,
      turnId?: string,
    ) => AppManagedToolSet | undefined;
    const chatToolContributors: Array<ChatToolContributor> = [];
    const chatHostAnsweredToolContributors: Array<ChatToolContributor> = [];
    /**
     * A contributed set's results are outside content unless the area says
     * they are only the host's own answers (a card the person confirms, a
     * receipt); those stay outside the taint wrapper, as the side-task offer
     * does, so offering one does not mark the thread.
     */
    const contributeChatTools = (
      contributor: ChatToolContributor,
      options?: { readonly results: "host-answers" },
    ): void => {
      (options?.results === "host-answers"
        ? chatHostAnsweredToolContributors
        : chatToolContributors
      ).push(contributor);
    };
    // Side Chat lanes and the navigator assistant's own threads, which no
    // thread list shows and no notification names.
    const chatHiddenThreadIds = (): ReadonlySet<string> => {
      const hidden = new Set(sideChatSidecars.hiddenThreadIds());
      for (const threadId of navigatorAssistantBindings.hiddenThreadIds()) hidden.add(threadId);
      return hidden;
    };
    // A thread's latest message images, for a turn's image references; a
    // routine's host-run turn reads them without a window too.
    const chatImageSourcesFor = (thread: { readonly id: ChatThreadId }) => ({
      latestAttachments: () => {
        const view = readToolEnabledChatView(persistence, thread.id);
        const latest = view?.turns.findLast((turn) => turn.delivery === undefined);
        if (view === undefined || latest === undefined) return [];
        return attachedImageSources(
          view.attachments.filter(
            (attachment) =>
              attachment.status === "finalized" && latest.attachmentIds.includes(attachment.id),
          ),
          (attachment) =>
            chatAttachmentStore.read({
              chatThreadId: thread.id,
              chatAttachmentId: attachment.id,
              displayName: attachment.displayName,
              size: attachment.byteLength,
              hash: attachment.digest,
              finalizedAt: attachment.createdAt,
            }),
        );
      },
    });
    const chatService = new ChatService({
      runtimeScratch: deps.threadRuntimeScratch,
      connectorHistory: deps.connectorHistory,
      newThreadOfferIds: deps.newThreadOfferIds,
      olderFollowUpSenders: olderFollowUpSenders(persistence.automationProjection),
      helperModelRolesSetUp: () =>
        helperModelRolesSetUp(deps.nativeHarnessRoutingStore.host().configuration),
      connectorAppNotes: (threadId) =>
        connectorAppNotesContext(
          persistence.connection,
          "chat",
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
      verifyModelToolsOnFirstUse: deps.verifyModelToolsOnFirstUse,
      admitPrompt: createComposerPromptAdmission({
        canvases: persistence.canvasProjection,
        threadProjectId: composerThreadProjectId({
          chat: (threadId) => persistence.readChatThread(decodeChatThreadId(threadId)),
        }),
      }),
      conversationInputTransfer,
      accountSessionCarrier: makeConfiguredAccountSessionCarrier(
        (instanceId) => persistence.readProviderInstance(instanceId),
        configuredDriverOptions,
      ),
      liveTurns,
      runningSubagentCounts: () => persistence.agentRunProjection.runningCountsByParent(),
      toolCallRecorders: threadToolCallRecorders({
        connection: persistence.connection,
        // The host setting, read at each write.
        enabled: () =>
          (persistence.readShellSettings()?.settings ?? defaultShellSettings()).keepToolCallRecords,
        clock: () => new Date().toISOString(),
      }),
      // The host setting, read when each attempt starts.
      toolStepsPerTurn: () =>
        (persistence.readShellSettings()?.settings ?? defaultShellSettings()).toolStepsPerTurn,
      octantInstructionBlocks: ({ thread }) =>
        octantInstructions.contextBlocks({
          projectId: thread.projectId === undefined ? undefined : String(thread.projectId),
        }),
      markTurnTyped: ({ threadId, projectId, turnId }) =>
        personMemoryAccess.markTurnTyped({ mode: "chat", threadId, projectId, turnId }),
      personMemoryBlock: ({ thread, windowId, startsFreshSession }) =>
        personMemoryAccess.blockFor({
          mode: "chat",
          threadId: String(thread.id),
          projectId: thread.projectId === undefined ? undefined : String(thread.projectId),
          createdAt: thread.createdAt,
          providerInstanceId: thread.providerInstanceId,
          startsFreshSession,
          windowId,
        }),
      awaitsHarnessApproval: threadAwaitsHarnessApproval,
      unfinishedWork: threadUnfinishedWork,
      recordExternalContentIngestion: (input) => externalContentIngestionStore.record(input),
      outsideContentMarks: runtimeOutsideContentMarks,
      resolveStrict: deps.resolveThreadStrict,
      attachmentStore: chatAttachmentStore,
      beforeAttachmentPurge: async (threadId) => {
        if (attachmentPurgeGuards.length === 0)
          throw new Error("Queued attachment cleanup is not available.");
        for (const guard of attachmentPurgeGuards) await guard(threadId);
      },
      agentRuns: {
        getById: (runId) => agentRunPersistence.getById(runId),
        resultText: (runId) => agentRunPersistence.resultText(runId),
        startedFromSideTask: (run) => sideTasks.offerOfAgentRun(run) !== undefined,
      },
      sideTaskReports: sideTaskReportAdmission,
      helperQuestions,
      // A routine's or a follow-up's turn runs as the host with no window, so
      // it takes the Canvas, bound to the thread's own Chat Project, the
      // scope a window showing that Project would give, and the video tool a
      // kept Project choice can answer for; without one it is not offered,
      // since nobody could answer its card. Chat has no Browser at all, and
      // the other window tools need the window they are keyed on. The Canvas
      // tool asks the person nothing, so no answer is borrowed.
      resolveHostRunTools: ({ thread }) =>
        withheldFromSideChat({
          sideChat: sideChatSidecars.findBySidecarThread(thread.id) !== undefined,
          tools: () =>
            combineAppManagedToolSets(
              createCanvasAgentTools({
                windowId: ROUTINE_HOST_SCOPE_ID,
                hostRun: true,
                thread,
                port: canvasAgentToolPort,
              }),
              createThreadVideoAgentTools({
                windowId: ROUTINE_HOST_SCOPE_ID,
                threadKind: "chat-thread",
                scopeId: decodeImageGenerationScopeId(String(thread.id)),
                offers: videoOffers,
                kept: keptVideoChoices,
                jobs: videoJobService,
                recordExternalContentIngestion: (input) =>
                  externalContentIngestionStore.record(input),
                imageSources: chatImageSourcesFor(thread),
                imageJobs: imageJobService,
                unattended: true,
              }),
            ),
        }),
      resolveComputerUseTools: ({ windowId, thread }) =>
        withheldFromSideChat({
          sideChat: sideChatSidecars.findBySidecarThread(thread.id) !== undefined,
          tools: () =>
            computerToolsFor(
              decodeComputerUseOwner({
                windowId,
                threadId: thread.id,
                mode: "chat",
                providerInstanceId: thread.providerInstanceId,
                modelId: thread.modelId,
                executionPolicy: "approval-gated",
              }),
            ),
        }),
      spendCeiling,
      onUsageLimitHandedOff: (input) =>
        deps.usageLimitHandoffContinuation.continueAfter?.({
          mode: "chat",
          threadId: String(input.threadId),
          turnId: String(input.turnId),
          stopId: input.stopId,
          toProviderInstanceId: String(input.toProviderInstanceId),
        }),
      persistence,
      issueContext: githubIssueContextService,
      linearIssueContext: linearIssueContextService,
      reviewedModelManifest,
      hiddenThreadIds: chatHiddenThreadIds,
      navigatorThreadId: () => navigatorAssistantBindings.read(),
      // A Side Chat sidecar is a lane *about* one source thread, so that
      // thread rides every one of its turns without the user having to add a
      // `#thread` chip. The host resolves it: the link comes from the sidecar
      // registry, and the transcript and state come back through reads an
      // Open would take, re-derived on this send's own window. The renderer
      // therefore cannot name a different source or widen what the sidecar
      // reads. `threadMentionService` is declared below; this closure only
      // runs at send time.
      resolveSideChatSourceContext: ({ sidecarThreadId, windowId, readToolNames }) =>
        resolveSideChatSourceContext(
          {
            findSidecar: (id) => sideChatSidecars.findBySidecarThread(decodeChatThreadId(id)),
            resolveSource: (sourceWindowId, sourceThreadId) =>
              threadMentionService.resolveSideChatSource(sourceWindowId, sourceThreadId),
            readSourceVersion: async (windowId, sourceThreadId) =>
              (await threadMentionService.openableThread(windowId, sourceThreadId))?.version,
            clock: () => new Date().toISOString(),
            readState: sideChatSourceState,
            marks: threadOutsideContentMarks,
            uuid: randomUUID,
          },
          {
            sidecarThreadId: String(sidecarThreadId),
            ...(windowId === undefined ? {} : { windowId }),
            readToolNames: readToolNames ?? [],
          },
        ),
      resolveSideChatReturns: sideChatReturnContextResolver(
        () => threadMentionService,
        threadOutsideContentMarks,
      ),
      resolveThreadMentionContext: threadMentionContextResolver(
        () => threadMentionService,
        threadOutsideContentMarks,
      ),
      dataDirectory: chatDataDirectory,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      driver: (providerInstanceId) => {
        const instance = persistence.readProviderInstance(providerInstanceId);
        if (instance === undefined) {
          throw new Error("Provider instance is unavailable.");
        }
        return attachWorkRequestRuntime(
          makeConfiguredProviderDriver(instance, configuredDriverOptions),
          () => workRequestRuntime,
        );
      },
      contextHarness,
      capacityScheduler,
      researchRouter,
      webSearchReady: (searxngBaseUrl) => webSearchSettings.readyWithChatAddress(searxngBaseUrl),
      threadWork,
      providerRuntimeRegistry: providerRuntimeRegistry,
      nativeHarness: nativeHarnessHooks,
      ...(imageDescriber === undefined
        ? {}
        : {
            describeImages: ({ thread, images, signal }) =>
              describeTurnImages(imageDescriber, {
                signal,
                scope: { threadId: String(thread.id), threadType: "chat-thread" },
                projectId: thread.projectId,
                threadModel: modelLabelOf(
                  { persistence, providerRuntimeRegistry },
                  thread.providerInstanceId,
                  thread.modelId,
                ),
                images,
              }),
          }),
      resolveAppManagedTools: ({
        windowId,
        thread,
        turnId,
        threadMentionIds,
        coordinationDepth,
      }) => {
        if (thread.toolsOff) return undefined;
        const sideChat = sideChatSidecars.findBySidecarThread(thread.id) !== undefined;
        const chatImageSources = chatImageSourcesFor(thread);
        const chatImagePortInput = {
          windowId,
          threadKind: "chat-thread" as const,
          scopeId: decodeImageGenerationScopeId(String(thread.id)),
          offers: imageGenerationOffers,
          kept: keptImageChoices,
          jobs: imageJobService,
          admitsOutsideImageDriver: (
            instance: Parameters<typeof imageJobService.admitsOutsideDriver>[0],
          ) => imageJobService.admitsOutsideDriver(instance),
          imageSources: chatImageSources,
          listInstances: () => persistence.readProviderInstances(),
          readImageGenerationCustomSources: () =>
            (persistence.readShellSettings()?.settings ?? defaultShellSettings()).imageGeneration
              .customSources,
          readsImages: () =>
            providerRuntimeRegistry
              .observedState(thread.providerInstanceId)
              ?.models.find((candidate) => String(candidate.id) === String(thread.modelId))
              ?.inputModalities.includes("image") === true,
        };
        const chatVideoPortInput = {
          windowId,
          threadKind: "chat-thread" as const,
          scopeId: decodeImageGenerationScopeId(String(thread.id)),
          offers: videoOffers,
          kept: keptVideoChoices,
          jobs: videoJobService,
          imageSources: chatImageSources,
          imageJobs: imageJobService,
        };
        const chatAttachmentReader = async (attachmentId: string) => {
          const attachment = readToolEnabledChatView(persistence, thread.id)?.attachments.find(
            (item) => String(item.id) === attachmentId && item.status === "finalized",
          );
          if (attachment === undefined) return undefined;
          const bytes = await chatAttachmentStore.read({
            chatThreadId: thread.id,
            chatAttachmentId: attachment.id,
            displayName: attachment.displayName,
            size: attachment.byteLength,
            hash: attachment.digest,
            finalizedAt: attachment.createdAt,
          });
          return {
            name: attachment.displayName,
            mediaType: attachment.mediaType,
            bytes,
          };
        };
        const chatImageDescriptionInput =
          imageDescriber === undefined
            ? undefined
            : {
                describer: imageDescriber,
                threadId: String(thread.id),
                threadType: "chat-thread" as const,
                projectId: thread.projectId,
                threadModel: modelLabelOf(
                  { persistence, providerRuntimeRegistry },
                  thread.providerInstanceId,
                  thread.modelId,
                ),
                readsImages: supportsConversationInput(
                  providerRuntimeRegistry.observedState(thread.providerInstanceId),
                  String(thread.modelId),
                  "image/png",
                ),
                attachment: chatAttachmentReader,
              };
        return combineAppManagedToolSets(
          taintAppManagedToolResults({
            tools: combineAppManagedToolSets(
              nativeHarnessComposition?.forChat({
                thread,
                windowId,
                sideChat,
              }),
              sideChatFileTools(windowId, thread.id),
              withheldFromSideChat({
                sideChat,
                tools: () =>
                  combineAppManagedToolSets(
                    ...chatToolContributors.map((contribute) =>
                      contribute(windowId, thread, turnId),
                    ),
                    browserAutomationService === undefined ||
                      browserAuthority === undefined ||
                      browserModelBindings === undefined
                      ? undefined
                      : createBrowserAppManagedTools({
                          windowId,
                          threadId: decodeBrowserThreadId(String(thread.id)),
                          mode: "chat",
                          modelId: String(thread.modelId),
                          resolveModelId: (threadId) => {
                            const current = readToolEnabledChatThread(
                              persistence,
                              decodeChatThreadId(String(threadId)),
                            );
                            return current === undefined ? undefined : String(current.modelId);
                          },
                          resolveAuthority: (threadId, mode) =>
                            browserAuthority.resolve(threadId, mode),
                          modelBindings: browserModelBindings,
                          executionPolicy: "approval-gated",
                          allowProfile: false,
                          ...(browserToolApprovalService === undefined
                            ? {}
                            : { approvals: browserToolApprovalService }),
                          browser: browserAutomationService,
                          uuid: randomUUID,
                        }),
                    threadDialogueService?.forThread({
                      windowId,
                      sourceThreadId: thread.id,
                      sourceTitle: thread.title,
                      targetThreadIds: threadMentionIds ?? [],
                      ...(coordinationDepth === undefined ? {} : { coordinationDepth }),
                    }),
                    createThreadImageAgentTools(chatImagePortInput),
                  ),
              }),
            ),
            threadId: thread.id,
            recordExternalContentIngestion: (input) => externalContentIngestionStore.record(input),
            uuid: randomUUID,
          }),
          withheldFromSideChat({
            sideChat,
            tools: () =>
              combineAppManagedToolSets(
                createThreadVideoAgentTools({
                  ...chatVideoPortInput,
                  recordExternalContentIngestion: (input) =>
                    externalContentIngestionStore.record(input),
                }),
                ...chatHostAnsweredToolContributors.map((contribute) =>
                  contribute(windowId, thread, turnId),
                ),
                // Outside the taint wrapper: a Canvas marks its reader only
                // when a read or preview returns content from a Canvas that
                // carries a mark, the rule Work and Code follow, so describe
                // and a clean read leave the thread unmarked.
                createCanvasAgentTools({
                  windowId,
                  thread,
                  port: canvasAgentToolPort,
                }),
                // Sees images for a model that cannot read images: only the
                // thread's own attachments, since a Chat thread has no folder.
                // It runs its own Watcher wrapper and marks nothing.
                chatImageDescriptionInput === undefined
                  ? undefined
                  : lookToolForThread({
                      ...chatImageDescriptionInput,
                      recordExternalContentIngestion: (input) =>
                        externalContentIngestionStore.record(input),
                      uuid: randomUUID,
                    }),
                // Third-party media tools carry their own fail-closed outside-content
                // tainting and Watcher inspection (including on plugin errors).
                (() => {
                  const contributedImageGeneration =
                    createThreadImageGenerationHostPort(chatImagePortInput);
                  const contributedVideoGeneration =
                    createThreadVideoGenerationHostPort(chatVideoPortInput);
                  const contributedImageDescription =
                    chatImageDescriptionInput === undefined
                      ? undefined
                      : createThreadImageDescriptionHostPort(chatImageDescriptionInput);
                  return deps.contributedMediaTools({
                    projectId: thread.projectId ?? null,
                    threadId: String(thread.id),
                    port: {
                      turn: {
                        mode: "chat",
                        hasFolder: false,
                        unattended: false,
                        inPlan: () => false,
                        allowed: () =>
                          readToolEnabledChatThread(persistence, thread.id)?.lifecycle ===
                            "active" &&
                          (deps.isPairedDeviceScope(windowId)
                            ? !deps.isRestrictedDeviceScope(windowId)
                            : windowAuthorityStore.listWindowIds().includes(windowId)),
                      },
                      ...(contributedImageGeneration === undefined
                        ? {}
                        : { imageGeneration: contributedImageGeneration }),
                      ...(contributedVideoGeneration === undefined
                        ? {}
                        : { videoGeneration: contributedVideoGeneration }),
                      ...(contributedImageDescription === undefined
                        ? {}
                        : { imageDescription: contributedImageDescription }),
                    },
                  });
                })(),
                // Outside the taint wrapper too: what it returns is memory
                // Octant wrote from the person's own messages, not outside
                // content.
                personMemoryAccess.toolsFor({
                  mode: "chat",
                  threadId: String(thread.id),
                  projectId: thread.projectId === undefined ? undefined : String(thread.projectId),
                  createdAt: thread.createdAt,
                  windowId,
                  title: thread.title,
                  providerInstanceId: thread.providerInstanceId,
                  // The message of this turn alone, pinned by its id: what the
                  // model may quote to have it remembered at once, and only
                  // when the host marked it typed.
                  turnMessages: () => {
                    const view = readToolEnabledChatView(persistence, thread.id);
                    const own = view?.turns.find((turn) => String(turn.id) === String(turnId));
                    if (view === undefined || own === undefined) return [];
                    const body = view.contents.find(
                      (content) =>
                        String(content.contentId) === String(own.userMessageRef.contentId),
                    )?.body;
                    return body === undefined ? [] : [{ markId: String(own.id), text: body }];
                  },
                }),
                // Outside the taint wrapper too: it returns Project memory the
                // person approved, and a Chat thread outside a Project gets no
                // tool. Chat has no Plan posture.
                projectMemoryAccess.toolsFor({
                  windowId,
                  mode: "chat",
                  threadId: String(thread.id),
                  projectId: thread.projectId === undefined ? undefined : String(thread.projectId),
                }),
                // Outside the taint wrapper: only a child's reply is outside
                // content, and `wait` marks the thread itself before it hands
                // one back; `delegate` refuses while the thread is marked.
                agentsManagedToolsFor({
                  windowId,
                  parentThreadId: String(thread.id),
                  ...(turnId === undefined ? {} : { parentTurnId: String(turnId) }),
                  mode: "chat",
                  ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
                  // A Side Chat is offered no helpers at all (withheld above).
                  askThroughHost: {
                    lead: {
                      hostId: LOCAL_HOST_ID,
                      providerInstanceId: thread.providerInstanceId,
                      modelId: thread.modelId,
                    },
                  },
                }),
                // Outside the taint wrapper, as in Work and Code: an offer's
                // answer is Octant's own receipt of what the model wrote, and
                // inside the wrapper offering one card marked a Chat thread as
                // having read outside content.
                createSideTaskTools({
                  store: sideTasks,
                  threadId: String(thread.id),
                  mode: "chat",
                  projectId: thread.projectId,
                  turnId: turnId === undefined ? undefined : String(turnId),
                  suggestedBy: thread,
                  uuid: randomUUID,
                  clock: () => new Date().toISOString(),
                }),
              ),
          }),
        );
      },
      resolveExtensionSelectionContext: createExtensionChatResolver({
        snapshot: () => extensionApiService.snapshot(),
        resolveEffectiveState: (snapshot, query) =>
          extensionActivationService.resolve(snapshot, query),
        reconcileEffectiveState: async (effective, placed) => {
          await agentPluginMcpSessionManager.reconcile(effective, placed);
          return agentPluginMcpSessionManager.projectEffectiveState(effective);
        },
        providerFamily: (thread) => {
          const instance = persistence.readProviderInstance(thread.providerInstanceId);
          if (instance === undefined) throw new Error("Provider instance is unavailable.");
          return instance.driverKind as ExtensionProviderFamily;
        },
        materialLoader: createStoredExtensionMaterialLoader(extensionPackageStore, {
          mcpToolsForComponent: ({ packageId, componentId, scope }) =>
            agentPluginMcpSessionManager.toolDefinitionsFor(packageId, componentId, scope),
        }),
        toolExecution:
          options.extensionToolExecution ?? agentPluginMcpSessionManager.createToolExecutionPort(),
        connectorOff: deps.connectorOff,
      }),
    });
    const projectMentionLabel = (projectId: string) =>
      persistence.readProject(projectId as ProjectId)?.name;
    // One Code directory serves both a `#thread` mention and a sibling-threads
    // `read`, so an agent reads exactly what its window could mention.
    const codeThreadMentionDirectory = createCodeThreadMentionDirectory({
      bootstrap: async (windowId) => await routeCodeService.bootstrap(windowId),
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
      projectLabel: projectMentionLabel,
    });
    // These readers need the same aggregate-head version as Open, but none
    // may turn a person's permission to view text into a tool's permission.
    const readOrdinaryChat = (threadId: ChatThreadId) => {
      try {
        return chatService.readForTools(threadId);
      } catch {
        return undefined;
      }
    };
    const threadMentionService = new ThreadMentionService({
      readSidecar: readOrdinaryChat,
      // Every mode contributes its own already-authorized listing, because a
      // mention resolves exactly what the principal can Open —
      // Chat alone would make a Work or Code thread unmentionable from any
      // composer, including its own.
      directories: [
        createChatThreadMentionDirectory({
          bootstrap: () => chatService.bootstrap(),
          read: (threadId) => chatService.readForTools(threadId),
          projectLabel: projectMentionLabel,
        }),
        createWorkThreadMentionDirectory({
          // `workThreadService` and `workTurnService` are composed further
          // down; the directory only calls them per request, never at
          // construction.
          bootstrap: (windowId) => workThreadService().bootstrap(windowId),
          // Every turn, not the transcript route's newest window: the mention
          // bounds its own entries and reports `truncated` from what it saw.
          transcript: async (windowId, threadId) => ({
            turns: await workTurnService().turns(windowId, threadId),
          }),
          projectLabel: projectMentionLabel,
        }),
        codeThreadMentionDirectory,
      ],
      sidecars: sideChatSidecars,
      captureConnectorHistory: deps.connectorHistory.capture,
      sideChatThreads: createChatSideChatThreadFactory({
        execute: (command) => chatService.execute(command),
        // A thread Chat refuses to open — missing, deleting, or deleted — is
        // absent for this purpose, so the claimed id is (re)created rather
        // than adopted as an existing sidecar.
        read: readOrdinaryChat,
      }),
      clock: () => new Date().toISOString(),
      uuid: randomUUID,
      // A Chat or Code transcript reaches a composer only from the Project a
      // window showing that composer alone would reach: the composer's own
      // Project of that mode, any other composer's lead. Another pane's
      // Project never becomes mentionable by sitting beside it (maintainer
      // decision, 2026-11-14). Work threads open in every window, so their
      // reach is unchanged. A paired device holds no workspace and keeps its
      // reach.
      admitsMention: ({ windowId, readerThreadId, thread }) => {
        // Check both ends before the Work and workspace shortcuts. A sidecar
        // also needs the authority of the thread it sits beside.
        let chatReader;
        let chatTarget;
        try {
          if (readerThreadId !== undefined) {
            const readerId = decodeChatThreadId(readerThreadId);
            chatReader = persistence.readChatThread(readerId);
            if (chatReader?.toolsOff) return false;
            const sidecar = sideChatSidecars.findBySidecarThread(readerId);
            if (sidecar?.sourceMode === "chat") {
              chatReader = readToolEnabledChatThread(
                persistence,
                decodeChatThreadId(String(sidecar.sourceThreadId)),
              );
              if (chatReader === undefined) return false;
            } else if (sidecar !== undefined) {
              chatReader = undefined;
            }
          }
          if (thread.mode === "chat") {
            chatTarget = readToolEnabledChatThread(
              persistence,
              decodeChatThreadId(String(thread.threadId)),
            );
            if (chatTarget === undefined) return false;
          }
        } catch {
          return false;
        }
        if (thread.mode === "work") return true;
        const workspace = persistence.readWindowWorkspace(windowId)?.workspace;
        if (workspace === undefined) return true;
        if (thread.mode === "chat") {
          return (
            chatTarget !== undefined &&
            chatMentionWithinReach({
              workspace,
              readerChatProjectId:
                chatReader === undefined ? undefined : (chatReader.projectId ?? null),
              mentionedProjectId: chatTarget.projectId ?? null,
            })
          );
        }
        let target;
        let reader;
        try {
          target = persistence.readCodeThread(decodeCodeThreadId(String(thread.threadId)));
          reader =
            readerThreadId === undefined
              ? undefined
              : persistence.readCodeThread(decodeCodeThreadId(readerThreadId));
        } catch {
          return false;
        }
        return (
          target !== undefined &&
          codeMentionWithinReach({
            workspace,
            readerCodeProjectId: reader?.projectId,
            mentionedProjectId: target.projectId,
          })
        );
      },
    });
    threadDialogueService = new ThreadDialogueService({
      messagesPerTurn: () =>
        (persistence.readShellSettings()?.settings ?? defaultShellSettings()).threadMessagesPerTurn,
      strict: deps.resolveThreadStrict,
      resolveChatTargets: (windowId, threadIds) =>
        threadMentionService.chatDialogueTargets(windowId, threadIds),
      readChatThread: (threadId) => chatService.readForTools(threadId),
      isChatThread: (threadId) =>
        readToolEnabledChatThread(persistence, decodeChatThreadId(threadId)) !== undefined,
      executeChat: (command, context) => chatService.execute(command, context),
      // Unfinished claims count as sidecars too: the thread they name is
      // already a Side Chat, even before its selection is confirmed.
      isSideChat: (threadId) => sideChatSidecars.hiddenThreadIds().has(threadId),
    });
    const trackerMentionSearch = createTrackerMentionSearch({
      ...trackerMentionTrackers,
      threadProject: async (windowId, threadId) => {
        // A Side Chat holds no Project of its own; it searches with the thread
        // it sits beside.
        let sidecar;
        try {
          sidecar = sideChatSidecars.findBySidecarThread(decodeChatThreadId(String(threadId)));
        } catch {
          sidecar = undefined;
        }
        return await threadMentionService.openableThread(
          windowId,
          sidecar?.sourceThreadId ?? threadId,
        );
      },
      windowProject: createTrackerMentionProjects({
        projects: projectService,
        remotes: (root) => gitObservationPort.observeRemotes(root),
        admittedHosts: () => githubAdmittedHosts.current(),
      }),
    });
    const threadMentionRoutes = createThreadMentionRouteHandler({
      service: threadMentionService,
      agents: async (request, context) => {
        if (
          request.mode === "chat" &&
          request.threadId !== undefined &&
          sideChatSidecars.findBySidecarThread(decodeChatThreadId(request.threadId)) !== undefined
        ) {
          return undefined;
        }
        return deps.agentMentionSearch(request, context);
      },
      trackers: trackerMentionSearch,
      windowAuthorityStore,
      maxJsonBodySize: MAX_JSON_REQUEST_BODY_SIZE,
    });
    // A thread's notes and recap reach exactly the threads a mention resolves
    // for this window, read through each mode's own transcript reader.
    const threadNotesRoutes = createThreadNotesRouteHandler({
      service: new ThreadNotesService({
        store: new ThreadNoteStore({
          journal: persistence.journal,
          uuid: randomUUID,
          clock: () => new Date().toISOString(),
        }),
        canOpen: async (windowId, threadId) =>
          (await threadMentionService.openableThread(windowId, threadId)) !== undefined,
        readRecapSource: async (windowId, threadId) => {
          const read = await threadMentionService.resolveSideChatSource(windowId, threadId);
          if (read.kind === "unreadable") return read;
          return {
            kind: "readable",
            mode: read.source.mode,
            title: read.source.title,
            transcript: read.source.transcript,
            truncated: read.source.truncated,
          };
        },
      }),
      windowAuthorityStore,
    });
    // At start every running attempt is one the previous host was giving when
    // it stopped; the host continues those once it is up (wiring/continuation.ts).
    const { cutOff: chatAttemptsCutOffByRestart } = yield* Effect.promise(() =>
      chatService.reapStaleProviderSessions({ staleAfterMs: 0 }),
    );
    yield* Effect.promise(() => browserCaptures.recover());
    const linkedThreadService = createLinkedThreadRuntime({
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      chat: chatService,
      readChatThreadView: readOrdinaryChat,
    });
    const linkedThreadRoutes = createLinkedThreadRouteHandler({
      service: linkedThreadService,
      windowAuthorityStore,
      maxJsonBodySize: MAX_JSON_REQUEST_BODY_SIZE,
    });
    const chatCitedHostContent = new CitedHostContentStore();
    deps.onWindowRevoked((windowId) => chatCitedHostContent.revokeWindow(windowId));
    const chatRoutes = createChatRouteHandler({
      service: chatService,
      toolsOff: createToolsOffChatHost({
        persistence,
        credentialResolver: configuredDriverOptions.credentialResolver,
        admittedDriverKinds: configuredDriverOptions.admittedDriverKinds,
        fetch: configuredDriverOptions.fetch,
        capacityScheduler,
        spendCeiling,
        hostDrain: deps.hostDrain,
        hiddenThreadIds: chatHiddenThreadIds,
        clock: () => new Date().toISOString(),
        uuid: randomUUID,
      }),
      attachmentPictures: hostAttachmentPicturesUnder(persistence.dataDirectory),
      windowAuthorityStore,
      maxJsonBodySize: MAX_JSON_REQUEST_BODY_SIZE,
      maxAttachmentBodySize: MAX_CHAT_ATTACHMENT_BYTES,
      waitForThreadChange: (signal) => machineChangeFeed.waitForOutcome("chat-navigation", signal),
      hubActScope: deps.hubActScopeSlot.current,
      resolveStrict: deps.resolveThreadStrict,
      citedHostContent: chatCitedHostContent,
      readPositions: (mode) => threadReadPositionService.positions(mode),
    });
    // Checkpoints span Chat and Code, so the service owns only the marker and
    // delegates every thread it produces to the mode that owns the authority
    // for it: Chat branches, Code creates a managed-worktree thread.
    const threadCheckpointService = new ThreadCheckpointService({
      journal: persistence.journal,
      readCheckpoint: (checkpointId) => persistence.readThreadCheckpoint(checkpointId),
      readCheckpoints: (threadId) => persistence.readThreadCheckpoints(threadId),
      canAccess: async (_windowId, projectId) => {
        if (projectId === undefined) return true;
        try {
          return persistence.readProject(decodeProjectId(projectId))?.lifecycle === "active";
        } catch {
          return false;
        }
      },
      chat: createCheckpointChatPort({
        readChatThread: (threadId) => readToolEnabledChatThread(persistence, threadId),
        readChatThreadView: (threadId) => readToolEnabledChatView(persistence, threadId),
        readProject: (projectId) => persistence.readProject(projectId),
        execute: (command) => chatService.execute(command),
      }),
      code: createCheckpointCodePort({
        readCodeThread: (threadId) => persistence.readCodeThread(threadId),
        readProject: (projectId) => persistence.readProject(projectId),
        readOperationStart: (operationId) =>
          persistence.journal.replayAggregate({
            aggregateType: "code-operation",
            aggregateId: String(operationId),
            afterVersion: 0,
            limit: 1,
          })[0],
        execute: (windowId, command) => codeService.execute(windowId, command),
        uuid: randomUUID,
        clock: () => new Date().toISOString(),
      }),
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    const threadCheckpointRoutes = createThreadCheckpointRouteHandler({
      checkpoints: threadCheckpointService,
      windowAuthorityStore,
    });
    const scaffoldRoutes = createScaffoldRouteHandler({
      entries: CURATED_SCAFFOLDS,
      availableTools: () => resolveAvailableTools(curatedScaffoldTools()),
      windowAuthorityStore,
    });
    const workspacePresetRoutes = createWorkspacePresetRouteHandler(
      {
        presets: CURATED_WORKSPACE_PRESETS,
        windowAuthorityStore,
        // The thread and the pane both come from the window's own workspace,
        // never from the request, so a preset lands on a thread this window
        // already has open rather than one the caller merely named.
        resolveTarget: async (windowId, threadId) => {
          const found = findWorkspacePresetTarget(
            shellService.bootstrap(windowId).workspace.layouts.code,
            threadId,
          );
          return found === undefined
            ? undefined
            : {
                paneId: found.paneId,
                mentionableThreadId: decodeMentionableThreadId(String(threadId)),
                title: found.title,
              };
        },
        applyOperations: async (windowId, operations) => {
          let version = shellService.bootstrap(windowId).workspaceVersion;
          for (const operation of operations) {
            const result = shellService.execute({
              kind: "apply-workspace-operation",
              windowId,
              expectedVersion: version,
              operation,
            });
            if (result.kind !== "workspace-replaced") break;
            version = result.version;
          }
          return version;
        },
        // What the thread's own catalog leaves it able to use. A preset reads
        // this and reports; it never writes activation.
        resolveSkills: async (windowId, threadId) => {
          const thread = persistence.readCodeThread(threadId);
          const scoped = filterSkillCatalogForScope(skillDiscoveryService.snapshot(), {
            mode: "code",
            projectId: thread === undefined ? null : String(thread.projectId),
            threadRef: String(threadId),
          });
          return scoped.skills.map((record) => ({
            name: String(record.skill.name),
            enabled: record.effectiveState.kind === "effective",
          }));
        },
      },
      {
        mintTabId: () => decodeWorkspaceTabId(randomUUID()),
        mintPaneId: () => decodePaneId(randomUUID()),
        mintNodeId: () => decodeLayoutNodeId(randomUUID()),
      },
    );
    requireJournalHydration(
      hydrateAgentMessageProjectionFromJournal({
        replay: (cursor) =>
          persistence.journal.replayAggregateType({
            ...Schema.decodeUnknownSync(ReplayCursor)({
              afterSequence: cursor.afterSequence,
              limit: cursor.limit,
            }),
            aggregateType: cursor.aggregateType ?? "agent-message",
          }),
        projection: agentMessageProjection,
      }),
      "Agent message",
    );
    // A body lives only while its message waits for a turn. The sweep is a
    // disk bound, not a precondition: a host that cannot read the store still
    // starts.
    yield* Effect.promise(() => agentMessageService.reconcileStoredBodies().catch(() => undefined));
    let expiringMessages = false;
    const messageExpiryTimer = setInterval(() => {
      if (expiringMessages) return;
      expiringMessages = true;
      void agentMessageService
        .expireQueued()
        .catch(() => undefined)
        .finally(() => {
          expiringMessages = false;
        });
    }, 60_000);
    messageExpiryTimer.unref();
    yield* Effect.addFinalizer(() => Effect.sync(() => clearInterval(messageExpiryTimer)));
    return {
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
    };
  });
}

export type ChatWiring = Effect.Success<ReturnType<typeof wireChat>>;

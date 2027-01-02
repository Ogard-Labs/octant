import {
  THREAD_PROTOCOL,
  THREAD_ROUTE,
  THREAD_NAVIGATION_TOPIC,
} from "@octant/contracts/thread-protocol";
import { olderFollowUpSenders } from "../automation/automationMessageSender";
import { connectorAppNotesContext } from "../persistence/threadConnectorAppNoteStore";
import { decodeComputerUseOwner } from "@octant/contracts/computer-use-plugin";
import { randomUUID } from "node:crypto";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import {
  LOCAL_HOST_ID,
  type ThreadWithoutFolder,
  type ThreadId,
  decodeThreadId,
  decodeAgentRunParentThreadId,
  decodeBrowserThreadId,
  decodeImageGenerationScopeId,
  decodeLayoutNodeId,
  decodeMentionableThreadId,
  decodePaneId,
  decodeProjectId,
  decodeWorkspaceTabId,
  type ProjectId,
  ReplayCursor,
  type WindowId,
} from "@octant/contracts";
import { ExtensionProviderFamily } from "@octant/contracts/extensions";
import { Effect, Schema } from "effect";
import { FolderlessThreadService } from "../folderless/folderlessThreadService";
import {
  readToolEnabledThreadWithoutFolder,
  readToolEnabledTextView,
} from "../folderless/folderlessToolAuthority";
import { createToolsOffFolderlessHost } from "../folderless/toolsOffThreadService";
import { createFolderlessThreadRouteHandler } from "../folderlessThreadRoutes";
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
  createCheckpointFolderlessPort,
  createCheckpointCodePort,
} from "../checkpoint/threadCheckpointPorts";
import { ThreadCheckpointService } from "../checkpoint/threadCheckpointService";
import { WorkFileListingService } from "../folder/workFileListingService";
import { liveWorkFilesystem } from "../folder/workFilesystemPort";
import { FolderThreadService } from "../folder/folderThreadService";
import { FolderTurnService } from "../folder/folderTurnService";
import { attachWorkRequestRuntime } from "../folder/workRequestRuntime";
import { JournalNavigatorAssistantBindingStore } from "../navigatorAssistant/navigatorAssistantBindingStore";
import { MAX_FOLDERLESS_ATTACHMENT_BYTES } from "../folderless/folderlessAttachmentStore";
import { createThreadImageAgentTools } from "../image/imageAgentTools";
import { hostAttachmentPicturesUnder } from "../image/attachmentPicture";
import { createThreadVideoAgentTools } from "../video/videoAgentTools";
import { attachedImageSources } from "../image/threadImageSourcePorts";
import { createLinkedThreadRouteHandler } from "../linkedThread/linkedThreadRoutes";
import { createLinkedThreadRuntime } from "../linkedThread/linkedThreadRuntime";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { withheldFromSideChat } from "../folderless/sideChatToolScope";
import { SideChatSidecarStore } from "../folderless/sideChatSidecarStore";
import {
  createFolderlessSideChatFactory,
  createFolderlessThreadMentionDirectory,
  folderlessMentionWithinReach,
  codeMentionWithinReach,
  createCheckoutThreadMentionDirectory,
  createFolderThreadMentionDirectory,
  threadMentionContextResolver,
  sideChatReturnContextResolver,
  ThreadMentionService,
} from "../folderless/threadMentionService";
import { ThreadDialogueService } from "../folderless/threadDialogueService";
import {
  createSideChatSourceStateReader,
  resolveSideChatSourceContext,
} from "../folderless/sideChatSource";
import {
  createSideChatSourceTools,
  createSideChatWorkFileReader,
  type SideChatFileSource,
} from "../folderless/sideChatSourceTools";
import { createThreadMentionRouteHandler } from "../threadMentionRoutes";
import { createTrackerMentionProjects } from "../trackerMentions/trackerMentionProjects";
import { createTrackerMentionSearch } from "../trackerMentions/trackerMentionSearch";
import { ThreadNoteStore, ThreadNotesService } from "../threadNotes/threadNotes";
import { createThreadNotesRouteHandler } from "../threadNotes/threadNotesRoutes";
import { threadToolCallRecorders } from "../threadToolCallRecorder";
import { threadMoveHeld } from "../persistence/threadMoveOwnership";
import { storageToolsForTurn, type StorageToolPort } from "../storage/storageTools";
import {
  createFolderlessExtensionResolver,
  createStoredExtensionMaterialLoader,
} from "../extensions/folderlessExtensionResolver";
import { CURATED_SCAFFOLDS, curatedScaffoldTools } from "../scaffold/curatedScaffoldCatalog";
import { resolveAvailableTools } from "../scaffold/scaffoldFilesystem";
import { hydrateAgentMessageProjectionFromJournal } from "../agentMessage/agentMessageProjection";
import { createSideTaskTools } from "../sideTasks/sideTaskTools";
import { defaultShellSettings, findWorkspacePresetTarget } from "@octant/domain";
import { runsOnOctantHarness } from "../harness/octantHarnessSwitch";
import { helperModelRolesSetUp } from "@octant/domain/thread-helper-model-policy";
import { createBrowserAppManagedTools } from "../browser/browserAppManagedTools";
import type { BrowserWiring } from "./browser";
import { createCanvasAgentTools } from "../canvas/canvasAgentTools";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import type { AppManagedToolSet } from "../folderless/folderlessTurnRunner";
import { combineAppManagedToolSets } from "../providers/appManagedToolSet";
import { taintAppManagedToolResults } from "../providers/appManagedToolTaint";
import { describeTurnImages, type ImageDescriber } from "../harness/imageDescription";
import { lookToolForThread } from "../image/lookTool";
import { modelLabelOf } from "./imageDescriber";
import { supportsConversationInput } from "./conversationInputs";
import { providerToolCallPauseLimitMs, stalledTurnLimitMs } from "../providers/turnBudget";
import { requireJournalHydration } from "../persistence/journalHydration";
import {
  readExtensionInstallInfo,
  readThreadCreatedSequence,
} from "../persistence/extensionProjection";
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
import type { CheckoutThreadWiring } from "./checkoutThreads";
import type { CheckoutRuntimeWiring } from "./checkoutRuntime";
import type { HarnessWiring } from "./harness";
import type { CanvasWiring } from "./canvas";
import type { ThreadRuntimeScratch } from "../providers/providerRuntimeScratch";

/**
 * Largest Work file a Side Chat will read. The tool returns at most a few
 * hundred lines of it, so anything past this is refused as too large rather
 * than loaded whole to show a sliver.
 */
const SIDE_CHAT_WORK_READ_MAX_BYTES = 2 * 1024 * 1024;

export type FolderlessThreadDependencies = Pick<ServerStart, "options" | "persistence"> & {
  readonly storage?: StorageToolPort;
  /** Each thread's durable folder for its runtime's own scratch. */
  readonly threadRuntimeScratch: ThreadRuntimeScratch;
  /** Sees images; absent on a host started without one. */
  readonly imageDescriber?: ImageDescriber;
} & Pick<
    AuthorityWiring,
    | "agentRunPersistence"
    | "isPairedDeviceScope"
    | "browserCaptures"
    | "imageGenerationOffers"
    | "videoOffers"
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
  Pick<CheckoutThreadWiring, "environmentService"> &
  Partial<Pick<FoundationsWiring, "browserAuthority">> &
  Pick<FoundationsWiring, "usageLimitHandoffContinuation" | "hostDrain"> &
  Partial<Pick<AuthorityWiring, "browserModelBindings">> &
  Partial<Pick<BrowserWiring, "browserAutomationService" | "browserToolApprovalService">> &
  Pick<
    ProvidersWiring,
    | "agentPluginMcpSessionManager"
    | "connectorHistory"
    | "connectorAppNoteOff"
    | "folderlessAttachmentStore"
    | "textDataDirectory"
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
  Pick<CheckoutRuntimeWiring, "checkoutThreadService" | "routeCheckoutThreadService"> &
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
    /** Wired by wireFolderThreads; read only after startup. */
    readonly folderThreadService: () => FolderThreadService;
    /** Wired by wireFolderThreads; read only after startup. */
    readonly folderTurnService: () => FolderTurnService;
  } & Pick<
    FoundationsWiring,
    "providerRuntimeRegistry" | "conversationInputTransfer" | "resolveThreadStrict"
  >;

export function wireFolderlessThreads(deps: FolderlessThreadDependencies) {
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
    routeCheckoutThreadService,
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
    folderThreadService,
    folderTurnService,
    workRequestRuntime,
    personMemoryAccess,
    octantInstructions,
    keptImageChoices,
    keptVideoChoices,
    projectMemoryAccess,
  } = deps;
  return Effect.gen(function* () {
    let threadDialogueService: ThreadDialogueService | undefined;
    // Side Chat sidecars are ordinary text threads that must not appear in
    // Recents/Unfiled/Project listings; the store is the single source of which
    // ids stay hidden, while read() still opens them for the Side Chat tab.
    const sideChatSidecars = new SideChatSidecarStore(textDataDirectory);
    yield* Effect.promise(() => sideChatSidecars.hydrate());
    // The host-owned Navigator conversation is an ordinary text thread that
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
    const sideChatWorkFolder = async (windowId: WindowId, threadId: ThreadId) => {
      const bootstrap = await folderThreadService().bootstrap(windowId);
      const thread = bootstrap.threads.find(
        (candidate) => String(candidate.id) === String(threadId),
      );
      if (thread === undefined) return undefined;
      const project = persistence.readProject(thread.projectId);
      if (
        project === undefined ||
        project.type !== THREAD_ROUTE.folder ||
        project.lifecycle !== "active"
      ) {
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
      [THREAD_ROUTE.checkout]: {
        readThread: async (windowId, threadId) =>
          (await routeCheckoutThreadService.read(windowId, threadId)).thread,
        observeCheckout: (windowId, projectId, threadId) =>
          environmentService.observeThreadChanges(windowId, projectId, threadId),
        conversation: async (windowId, threadId, afterCursor, limit) => {
          const read = routeCheckoutThreadService.conversation;
          if (read === undefined) throw new Error("Conversation is unavailable.");
          return await read(windowId, threadId, afterCursor, limit);
        },
      },
      [THREAD_ROUTE.folder]: { readFolder: sideChatWorkFolder },
      subagents: (parentThreadId) =>
        agentRunPersistence.parentSummary(decodeAgentRunParentThreadId(parentThreadId)),
    });
    /**
     * The read-only file tools for a Side Chat turn, or `undefined` when the
     * thread is not a sidecar or its source has no files (Chat). Which tools
     * exist is fixed by the sidecar's recorded source mode; whether a call may
     * run is decided again at the call.
     */
    const sideChatFileTools = (windowId: WindowId, threadId: ThreadId) => {
      const sidecar = sideChatSidecars.findBySidecarThread(threadId);
      if (sidecar === undefined || sidecar.sourceMode === THREAD_ROUTE.text) return undefined;
      const authorize = async () =>
        sideChatSidecars.findBySidecarThread(threadId) !== undefined &&
        (await threadMentionService.openableThread(windowId, sidecar.sourceThreadId)) !== undefined;
      let source: SideChatFileSource;
      if (sidecar.sourceMode === THREAD_ROUTE.checkout) {
        source = {
          mode: THREAD_ROUTE.checkout,
          threadId: decodeThreadId(String(sidecar.sourceThreadId)),
          reads: {
            checkoutOf: async (checkoutThreadId) => {
              const view = await routeCheckoutThreadService.read(windowId, checkoutThreadId);
              return {
                checkoutId: view.thread.checkoutId,
                availability: view.checkout.availability,
              };
            },
            listFiles: async (input) => {
              const list = routeCheckoutThreadService.listFiles;
              if (list === undefined) {
                return {
                  status: "failed",
                  failure: { category: "unavailable", message: "File listing is unavailable." },
                };
              }
              return await list(windowId, input);
            },
            searchFiles: async (input) => {
              const search = routeCheckoutThreadService.searchFiles;
              if (search === undefined) {
                return {
                  status: "failed",
                  failure: { category: "unavailable", message: "File search is unavailable." },
                };
              }
              return await search(windowId, input);
            },
            readFile: async (input) => {
              const read = routeCheckoutThreadService.readFile;
              if (read === undefined) return { status: "unavailable" };
              return await read(windowId, input);
            },
          },
        };
      } else {
        const folderThreadId = decodeThreadId(String(sidecar.sourceThreadId));
        source = {
          mode: THREAD_ROUTE.folder,
          threadId: folderThreadId,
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
    const attachmentPurgeGuards: Array<(threadId: ThreadId) => Promise<void>> = [];
    const guardFolderlessAttachmentPurge = (guard: (threadId: ThreadId) => Promise<void>): void => {
      attachmentPurgeGuards.push(guard);
    };
    type FolderlessToolContributor = (
      windowId: WindowId,
      thread: ThreadWithoutFolder,
      turnId?: string,
    ) => AppManagedToolSet | undefined;
    const folderlessToolContributors: Array<FolderlessToolContributor> = [];
    const folderlessHostAnsweredToolContributors: Array<FolderlessToolContributor> = [];
    /**
     * A contributed set's results are outside content unless the area says
     * they are only the host's own answers (a card the person confirms, a
     * receipt); those stay outside the taint wrapper, as the side-task offer
     * does, so offering one does not mark the thread.
     */
    const contributeFolderlessTools = (
      contributor: FolderlessToolContributor,
      options?: { readonly results: "host-answers" },
    ): void => {
      (options?.results === "host-answers"
        ? folderlessHostAnsweredToolContributors
        : folderlessToolContributors
      ).push(contributor);
    };
    // Side Chat lanes and the navigator assistant's own threads, which no
    // thread list shows and no notification names.
    const folderlessThreadHiddenThreadIds = (): ReadonlySet<string> => {
      const hidden = new Set(sideChatSidecars.hiddenThreadIds());
      for (const threadId of navigatorAssistantBindings.hiddenThreadIds()) hidden.add(threadId);
      return hidden;
    };
    // This contributor runs its own Watcher and withholds unmarked snapshots.
    // Receipts carry no outside content. Host runs never use these contributors.
    if (deps.storage)
      contributeFolderlessTools(
        (windowId, thread, turnId) => {
          if (!turnId || folderlessThreadHiddenThreadIds().has(thread.id)) return;
          return storageToolsForTurn(deps, {
            windowId,
            thread,
            turnId,
            running: () => {
              if (
                folderlessThreadHiddenThreadIds().has(thread.id) ||
                threadMoveHeld(persistence.journal, thread.id)
              )
                return;
              const connection = liveTurns.connection(thread.id);
              if (connection?.providerInstanceId !== thread.providerInstanceId) return;
              const latest = persistence.readFolderlessThreadWindow(thread.id, {
                limit: 1,
                anchor: { kind: "newest" },
              });
              if (latest.kind === "missing" || latest.kind === "stale") return;
              const turn = latest.window.view.turns.at(-1);
              const attempt = turn?.attempts.at(-1);
              // A tool can be the first event, before the first text delta
              // changes queued to streaming. Require its live session too.
              if (
                turn?.id !== turnId ||
                turn.sender ||
                turn.delivery ||
                turn.rewound ||
                attempt?.turnId !== turn.id ||
                attempt.threadId !== thread.id ||
                attempt.providerSessionId !== connection.sessionId ||
                attempt.providerInstanceId !== thread.providerInstanceId ||
                attempt.modelId !== thread.modelId ||
                !["queued", "streaming", "waiting"].includes(attempt.outcome)
              )
                return;
              return "text";
            },
          });
        },
        { results: "host-answers" },
      );
    // A thread's latest message images, for a turn's image references; a
    // routine's host-run turn reads them without a window too.
    const folderlessImageSourcesFor = (thread: { readonly id: ThreadId }) => ({
      latestAttachments: () => {
        const view = readToolEnabledTextView(persistence, thread.id);
        const latest = view?.turns.findLast((turn) => turn.delivery === undefined);
        if (view === undefined || latest === undefined) return [];
        return attachedImageSources(
          view.attachments.filter(
            (attachment) =>
              attachment.status === "finalized" && latest.attachmentIds.includes(attachment.id),
          ),
          (attachment) =>
            folderlessAttachmentStore.read({
              folderlessThreadId: thread.id,
              folderlessAttachmentId: attachment.id,
              displayName: attachment.displayName,
              size: attachment.byteLength,
              hash: attachment.digest,
              finalizedAt: attachment.createdAt,
            }),
        );
      },
    });
    const folderlessThreadService = new FolderlessThreadService({
      runtimeScratch: deps.threadRuntimeScratch,
      connectorHistory: deps.connectorHistory,
      newThreadOfferIds: deps.newThreadOfferIds,
      olderFollowUpSenders: olderFollowUpSenders(persistence.automationProjection),
      helperModelRolesSetUp: () =>
        helperModelRolesSetUp(deps.nativeHarnessRoutingStore.host().configuration),
      connectorAppNotes: (threadId) =>
        connectorAppNotesContext(
          persistence.connection,
          THREAD_ROUTE.text,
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
          [THREAD_ROUTE.text]: (threadId) =>
            persistence.readThreadWithoutFolder(decodeThreadId(threadId)),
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
          harness: runsOnOctantHarness(persistence, thread.providerInstanceId),
        }),
      markTurnTyped: ({ threadId, projectId, turnId }) =>
        personMemoryAccess.markTurnTyped({ mode: THREAD_ROUTE.text, threadId, projectId, turnId }),
      personMemoryBlock: ({ thread, windowId, startsFreshSession }) =>
        personMemoryAccess.blockFor({
          mode: THREAD_ROUTE.text,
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
      attachmentStore: folderlessAttachmentStore,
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
      // it takes the Canvas, bound to the thread's own memory Project, the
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
                threadKind: "thread.text",
                scopeId: decodeImageGenerationScopeId(String(thread.id)),
                offers: videoOffers,
                kept: keptVideoChoices,
                jobs: videoJobService,
                recordExternalContentIngestion: (input) =>
                  externalContentIngestionStore.record(input),
                imageSources: folderlessImageSourcesFor(thread),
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
                mode: THREAD_ROUTE.text,
                providerInstanceId: thread.providerInstanceId,
                modelId: thread.modelId,
                executionPolicy: "approval-gated",
              }),
            ),
        }),
      spendCeiling,
      onUsageLimitHandedOff: (input) =>
        deps.usageLimitHandoffContinuation.continueAfter?.({
          mode: THREAD_ROUTE.text,
          threadId: String(input.threadId),
          turnId: String(input.turnId),
          stopId: input.stopId,
          toProviderInstanceId: String(input.toProviderInstanceId),
        }),
      persistence,
      issueContext: githubIssueContextService,
      linearIssueContext: linearIssueContextService,
      reviewedModelManifest,
      hiddenThreadIds: folderlessThreadHiddenThreadIds,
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
            findSidecar: (id) => sideChatSidecars.findBySidecarThread(decodeThreadId(id)),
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
      dataDirectory: textDataDirectory,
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
      webSearchReady: (searxngBaseUrl) =>
        webSearchSettings.readyWithFolderlessAddress(searxngBaseUrl),
      threadWork,
      providerRuntimeRegistry: providerRuntimeRegistry,
      nativeHarness: nativeHarnessHooks,
      ...(imageDescriber === undefined
        ? {}
        : {
            describeImages: ({ thread, images, signal }) =>
              describeTurnImages(imageDescriber, {
                signal,
                scope: { threadId: String(thread.id), threadType: "thread.text" },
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
        const folderlessImageSources = folderlessImageSourcesFor(thread);
        const folderlessImagePortInput = {
          windowId,
          threadKind: "thread.text" as const,
          scopeId: decodeImageGenerationScopeId(String(thread.id)),
          offers: imageGenerationOffers,
          kept: keptImageChoices,
          jobs: imageJobService,
          imageSources: folderlessImageSources,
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
        const folderlessVideoPortInput = {
          windowId,
          threadKind: "thread.text" as const,
          scopeId: decodeImageGenerationScopeId(String(thread.id)),
          offers: videoOffers,
          kept: keptVideoChoices,
          jobs: videoJobService,
          imageSources: folderlessImageSources,
          imageJobs: imageJobService,
        };
        const folderlessAttachmentReader = async (attachmentId: string) => {
          const attachment = readToolEnabledTextView(persistence, thread.id)?.attachments.find(
            (item) => String(item.id) === attachmentId && item.status === "finalized",
          );
          if (attachment === undefined) return undefined;
          const bytes = await folderlessAttachmentStore.read({
            folderlessThreadId: thread.id,
            folderlessAttachmentId: attachment.id,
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
        const folderlessImageDescriptionInput =
          imageDescriber === undefined
            ? undefined
            : {
                describer: imageDescriber,
                threadId: String(thread.id),
                threadType: "thread.text" as const,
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
                attachment: folderlessAttachmentReader,
              };
        return combineAppManagedToolSets(
          taintAppManagedToolResults({
            tools: combineAppManagedToolSets(
              nativeHarnessComposition?.forFolderlessThread({
                thread,
                windowId,
                sideChat,
              }),
              sideChatFileTools(windowId, thread.id),
              withheldFromSideChat({
                sideChat,
                tools: () =>
                  combineAppManagedToolSets(
                    ...folderlessToolContributors.map((contribute) =>
                      contribute(windowId, thread, turnId),
                    ),
                    browserAutomationService === undefined ||
                      browserAuthority === undefined ||
                      browserModelBindings === undefined
                      ? undefined
                      : createBrowserAppManagedTools({
                          windowId,
                          threadId: decodeBrowserThreadId(String(thread.id)),
                          mode: THREAD_ROUTE.text,
                          modelId: String(thread.modelId),
                          resolveModelId: (threadId) => {
                            const current = readToolEnabledThreadWithoutFolder(
                              persistence,
                              decodeThreadId(String(threadId)),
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
                    createThreadImageAgentTools(folderlessImagePortInput),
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
                  ...folderlessVideoPortInput,
                  recordExternalContentIngestion: (input) =>
                    externalContentIngestionStore.record(input),
                }),
                ...folderlessHostAnsweredToolContributors.map((contribute) =>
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
                // thread's own attachments, since a text thread has no folder.
                // It runs its own Watcher wrapper and marks nothing.
                folderlessImageDescriptionInput === undefined
                  ? undefined
                  : lookToolForThread({
                      ...folderlessImageDescriptionInput,
                      recordExternalContentIngestion: (input) =>
                        externalContentIngestionStore.record(input),
                      uuid: randomUUID,
                    }),
                // Outside the taint wrapper too: what it returns is memory
                // Octant wrote from the person's own messages, not outside
                // content.
                personMemoryAccess.toolsFor({
                  mode: THREAD_ROUTE.text,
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
                    const view = readToolEnabledTextView(persistence, thread.id);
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
                // person approved, and a text thread outside a Project gets no
                // tool. Chat has no Plan posture.
                projectMemoryAccess.toolsFor({
                  windowId,
                  mode: THREAD_ROUTE.text,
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
                  mode: THREAD_ROUTE.text,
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
                // inside the wrapper offering one card marked a text thread as
                // having read outside content.
                createSideTaskTools({
                  store: sideTasks,
                  threadId: String(thread.id),
                  mode: THREAD_ROUTE.text,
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
      resolveExtensionSelectionContext: createFolderlessExtensionResolver({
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
        extensionInstallInfo: (extensionId) =>
          readExtensionInstallInfo(persistence.connection, extensionId),
        threadCreatedSequence: (threadId) =>
          readThreadCreatedSequence(persistence.connection, threadId),
        inspectScope: (scope, targets) => agentPluginMcpSessionManager.inspectScope(scope, targets),
      }),
    });
    const projectMentionLabel = (projectId: string) =>
      persistence.readProject(projectId as ProjectId)?.name;
    // One Code directory serves both a `#thread` mention and a sibling-threads
    // `read`, so an agent reads exactly what its window could mention.
    const checkoutThreadMentionDirectory = createCheckoutThreadMentionDirectory({
      bootstrap: async (windowId) => await routeCheckoutThreadService.bootstrap(windowId),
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
      projectLabel: projectMentionLabel,
    });
    // These readers need the same aggregate-head version as Open, but none
    // may turn a person's permission to view text into a tool's permission.
    const readOrdinaryFolderlessThread = (threadId: ThreadId) => {
      try {
        return folderlessThreadService.readForTools(threadId);
      } catch {
        return undefined;
      }
    };
    const threadMentionService = new ThreadMentionService({
      readSidecar: readOrdinaryFolderlessThread,
      // Every mode contributes its own already-authorized listing, because a
      // mention resolves exactly what the principal can Open —
      // Chat alone would make a folder or checkout thread unmentionable from any
      // composer, including its own.
      directories: [
        createFolderlessThreadMentionDirectory({
          bootstrap: () => folderlessThreadService.bootstrap(),
          read: (threadId) => folderlessThreadService.readForTools(threadId),
          projectLabel: projectMentionLabel,
        }),
        createFolderThreadMentionDirectory({
          // `folderThreadService` and `folderTurnService` are composed further
          // down; the directory only calls them per request, never at
          // construction.
          bootstrap: (windowId) => folderThreadService().bootstrap(windowId),
          // Every turn, not the transcript route's newest window: the mention
          // bounds its own entries and reports `truncated` from what it saw.
          transcript: async (windowId, threadId) => ({
            turns: await folderTurnService().turns(windowId, threadId),
          }),
          projectLabel: projectMentionLabel,
        }),
        checkoutThreadMentionDirectory,
      ],
      sidecars: sideChatSidecars,
      captureConnectorHistory: deps.connectorHistory.capture,
      sideChatThreads: createFolderlessSideChatFactory({
        execute: (command) => folderlessThreadService.execute(command),
        // A thread Chat refuses to open — missing, deleting, or deleted — is
        // absent for this purpose, so the claimed id is (re)created rather
        // than adopted as an existing sidecar.
        read: readOrdinaryFolderlessThread,
      }),
      clock: () => new Date().toISOString(),
      uuid: randomUUID,
      // A folderless or checkout transcript reaches a composer only from the Project a
      // window showing that composer alone would reach: the composer's own
      // Project of that mode, any other composer's lead. Another pane's
      // Project never becomes mentionable by sitting beside it (maintainer
      // decision, 2026-11-14). Folder threads open in every window, so their
      // reach is unchanged. A paired device holds no workspace and keeps its
      // reach.
      admitsMention: ({ windowId, readerThreadId, thread }) => {
        // Check both ends before the Work and workspace shortcuts. A sidecar
        // also needs the authority of the thread it sits beside.
        let folderlessThreadReader;
        let folderlessThreadTarget;
        try {
          if (readerThreadId !== undefined) {
            const readerId = decodeThreadId(readerThreadId);
            folderlessThreadReader = persistence.readThreadWithoutFolder(readerId);
            if (folderlessThreadReader?.toolsOff) return false;
            const sidecar = sideChatSidecars.findBySidecarThread(readerId);
            if (sidecar?.sourceMode === THREAD_ROUTE.text) {
              folderlessThreadReader = readToolEnabledThreadWithoutFolder(
                persistence,
                decodeThreadId(String(sidecar.sourceThreadId)),
              );
              if (folderlessThreadReader === undefined) return false;
            } else if (sidecar !== undefined) {
              folderlessThreadReader = undefined;
            }
          }
          if (thread.mode === THREAD_ROUTE.text) {
            folderlessThreadTarget = readToolEnabledThreadWithoutFolder(
              persistence,
              decodeThreadId(String(thread.threadId)),
            );
            if (folderlessThreadTarget === undefined) return false;
          }
        } catch {
          return false;
        }
        if (thread.mode === THREAD_ROUTE.folder) return true;
        const workspace = persistence.readWindowWorkspace(windowId)?.workspace;
        if (workspace === undefined) return true;
        if (thread.mode === THREAD_ROUTE.text) {
          return (
            folderlessThreadTarget !== undefined &&
            folderlessMentionWithinReach({
              workspace,
              readerMemoryProjectId:
                folderlessThreadReader === undefined
                  ? undefined
                  : (folderlessThreadReader.projectId ?? null),
              mentionedProjectId: folderlessThreadTarget.projectId ?? null,
            })
          );
        }
        let target;
        let reader;
        try {
          target = persistence.readThreadWithCheckout(decodeThreadId(String(thread.threadId)));
          reader =
            readerThreadId === undefined
              ? undefined
              : persistence.readThreadWithCheckout(decodeThreadId(readerThreadId));
        } catch {
          return false;
        }
        return (
          target !== undefined &&
          codeMentionWithinReach({
            workspace,
            readerCheckoutProjectId: reader?.projectId,
            mentionedProjectId: target.projectId,
          })
        );
      },
    });
    threadDialogueService = new ThreadDialogueService({
      messagesPerTurn: () =>
        (persistence.readShellSettings()?.settings ?? defaultShellSettings()).threadMessagesPerTurn,
      strict: deps.resolveThreadStrict,
      resolveFolderlessTargets: (windowId, threadIds) =>
        threadMentionService.folderlessDialogueTargets(windowId, threadIds),
      readThreadWithoutFolder: (threadId) => folderlessThreadService.readForTools(threadId),
      isThreadWithoutFolder: (threadId) =>
        readToolEnabledThreadWithoutFolder(persistence, decodeThreadId(threadId)) !== undefined,
      executeFolderless: (command, context) => folderlessThreadService.execute(command, context),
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
          sidecar = sideChatSidecars.findBySidecarThread(decodeThreadId(String(threadId)));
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
          request.mode === THREAD_ROUTE.text &&
          request.threadId !== undefined &&
          sideChatSidecars.findBySidecarThread(decodeThreadId(request.threadId)) !== undefined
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
    const { cutOff: folderlessAttemptsCutOffByRestart } = yield* Effect.promise(() =>
      folderlessThreadService.reapStaleProviderSessions({ staleAfterMs: 0 }),
    );
    yield* Effect.promise(() => browserCaptures.recover());
    const linkedThreadService = createLinkedThreadRuntime({
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      [THREAD_ROUTE.text]: folderlessThreadService,
      readFolderlessThreadView: readOrdinaryFolderlessThread,
    });
    const linkedThreadRoutes = createLinkedThreadRouteHandler({
      service: linkedThreadService,
      windowAuthorityStore,
      maxJsonBodySize: MAX_JSON_REQUEST_BODY_SIZE,
    });
    const folderlessCitedHostContent = new CitedHostContentStore();
    deps.onWindowRevoked((windowId) => folderlessCitedHostContent.revokeWindow(windowId));
    const folderlessThreadRoutes = createFolderlessThreadRouteHandler({
      service: folderlessThreadService,
      toolsOff: createToolsOffFolderlessHost({
        persistence,
        credentialResolver: configuredDriverOptions.credentialResolver,
        admittedDriverKinds: configuredDriverOptions.admittedDriverKinds,
        fetch: configuredDriverOptions.fetch,
        capacityScheduler,
        spendCeiling,
        hostDrain: deps.hostDrain,
        hiddenThreadIds: folderlessThreadHiddenThreadIds,
        clock: () => new Date().toISOString(),
        uuid: randomUUID,
      }),
      attachmentPictures: hostAttachmentPicturesUnder(persistence.dataDirectory),
      windowAuthorityStore,
      maxJsonBodySize: MAX_JSON_REQUEST_BODY_SIZE,
      maxAttachmentBodySize: MAX_FOLDERLESS_ATTACHMENT_BYTES,
      waitForThreadChange: (signal) =>
        machineChangeFeed.waitForOutcome(THREAD_NAVIGATION_TOPIC.text, signal),
      resolveStrict: deps.resolveThreadStrict,
      citedHostContent: folderlessCitedHostContent,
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
      [THREAD_ROUTE.text]: createCheckpointFolderlessPort({
        readThreadWithoutFolder: (threadId) =>
          readToolEnabledThreadWithoutFolder(persistence, threadId),
        readFolderlessThreadView: (threadId) => readToolEnabledTextView(persistence, threadId),
        readProject: (projectId) => persistence.readProject(projectId),
        execute: (command) => folderlessThreadService.execute(command),
      }),
      [THREAD_ROUTE.checkout]: createCheckpointCodePort({
        readThreadWithCheckout: (threadId) => persistence.readThreadWithCheckout(threadId),
        readProject: (projectId) => persistence.readProject(projectId),
        readOperationStart: (operationId) =>
          persistence.journal.replayAggregate({
            aggregateType: THREAD_PROTOCOL.checkoutOperation,
            aggregateId: String(operationId),
            afterVersion: 0,
            limit: 1,
          })[0],
        execute: (windowId, command) => checkoutThreadService.execute(windowId, command),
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
            shellService.bootstrap(windowId).workspace.layouts[THREAD_ROUTE.checkout],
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
          const thread = persistence.readThreadWithCheckout(threadId);
          const scoped = filterSkillCatalogForScope(skillDiscoveryService.snapshot(), {
            mode: THREAD_ROUTE.checkout,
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
    };
  });
}

export type FolderlessThreadWiring = Effect.Success<ReturnType<typeof wireFolderlessThreads>>;

import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { readAgentThread } from "../threadReadAuthority";
import { decisionKeyFor } from "../turnDecisions/decisionHistory";
import { FolderlessDecisionSuggestions } from "../turnDecisions/folderlessDecisionSuggestions";
import type { HubActScopeSlot } from "../hub/hubActScope";
import { randomUUID } from "node:crypto";
import {
  decodeAgentRunParentThreadId,
  decodeThreadId,
  type ThreadId,
  decodeProjectId,
  decodeWindowId,
  type WindowId,
  type AgentRun,
  type AgentRunId,
  type PendingRequest,
  type ProjectSummary,
  type ServiceOffer,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import type { ClientPrincipal } from "../clientPrincipal";
import { createWorkOverviewRouteHandler } from "../workOverviewRoutes";
import { createDesignSystemRouteHandler } from "../designSystemRoutes";
import { DesignSystemFiles } from "../designSystems/designSystemFiles";
import { joinFolderBoardPullRequests } from "../checkout/threadBoardPullRequestJoin";
import {
  composeWorkBoardEvidence,
  type WorkBoardRuntimeActivity,
  type FolderBoardThread,
  FolderBoardService,
} from "../folder/folderBoardService";
import { WorkPromotionApplicationService } from "../folder/workPromotionApplicationService";
import { createFolderPromotionCheckoutThreadPort } from "../folder/folderPromotionCheckoutThreadPort";
import { WorkPromotionEventStore } from "../folder/workPromotionEventStore";
import { createWorkPromotionProjectPort } from "../folder/workPromotionProjectPort";
import { WorkPromotionProjection } from "../folder/workPromotionProjection";
import { WorkPromotionService } from "../folder/workPromotionService";
import { createWorkPromotionRouteHandler } from "../workPromotionRoutes";
import { WorkRequestApplicationService } from "../folder/workRequestApplicationService";
import { createWorkRequestRouteHandler } from "../workRequestRoutes";
import { createActiveWorkRouteHandler } from "../activeWork/activeWorkRoutes";
import {
  activeWorkProject,
  folderlessActiveWork,
  workActiveWork,
} from "../activeWork/activeWorkRow";
import { ActiveWorkService } from "../activeWork/activeWorkService";
import { createFleetActivityRouteHandler } from "../fleetActivityRoutes";
import { createThreadListRouteHandler } from "../threadListRoutes";
import { ThreadListService } from "../threadList/threadListService";
import {
  FleetActivityService,
  runningThreadsFromNavigation,
  windowsBoundToACodeProject,
  windowsBoundToAProject,
} from "../fleetActivityService";
import { createPendingRequestRouteHandler } from "../pendingRequestRoutes";
import {
  PendingRequestService,
  type PendingRequestReader,
  type PendingRequestSources,
} from "../pendingRequestService";
import { waitingAsksFrom, type WaitingAskThread } from "../waitingAsks";
import type { ContextWiring } from "./context";
import type { BrowserWiring } from "./browser";
import { createThreadSearchRouteHandler } from "../threadSearchRoutes";
import { createFolderThreadRouteHandler } from "../folderThreadRoutes";
import { createSidebarBackgroundRouteHandler } from "../theme/sidebarBackgroundRoutes";
import { SidebarBackgroundStore } from "../theme/backgroundStore";
import {
  listChildPendingRequests,
  windowMayListChildThread,
} from "../agentRun/childPendingRequests";
import { listWorkFolderTopLevel } from "../folder/workProjectStatusReader";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { listFolderTurnDecisions, folderTurnDecision } from "../turnDecisions/folderTurnDecisions";
import { DecisionReviews, type DecisionReviewDependencies } from "../turnDecisions/decisionReviews";
import { replyBeforeTurnDecision } from "@octant/domain/turn-decision-policy";
import {
  defaultShellSettings,
  hasThreadCheckout,
  hasThreadFolder,
  threadRoute,
  workProjectKeepsStatusFile,
} from "@octant/domain";
import {
  authorizeAgentRunCancellation,
  authorizeAgentRunParentThread,
  resolveAgentRunParentThreadTitle,
  resolveHarnessThreadFacts,
  type AgentRunsWiring,
} from "./agentRuns";
import {
  listLeadApprovalRequests,
  listLeadQuestionRequests,
} from "../harness/leadApprovalAttention";
import { MAX_JSON_REQUEST_BODY_SIZE, type ServerStart } from "./serverShape";
import type { WorkRequestStateWiring } from "./workRequestState";
import type { AuthorityWiring } from "./authority";
import type { FoundationsWiring } from "./foundations";
import type { WorkspaceWiring } from "./workspace";
import type { ProvidersWiring } from "./providers";
import type { CheckoutRuntimeWiring } from "./checkoutRuntime";
import type { HarnessStateWiring } from "./harnessState";
import type { FolderlessThreadWiring } from "./folderlessThreads";
import type { FolderThreadWiring } from "./folderThreads";
import type { ThreadSecretService } from "../threadSecrets/threadSecretService";
import type { WorkFilesWiring } from "./workFiles";

export type WorkRequestsDependencies = Pick<ServerStart, "persistence"> & {
  readonly threadSecrets: Pick<ThreadSecretService, "waiting">;
  /** The member's Act item for its hub, bound by the hub side after this is built. */
  readonly hubActScopeSlot: HubActScopeSlot;
  /** The model side of a decision's second opinion, built where the configured drivers are. */
  readonly decisionReviewModelPort: Pick<
    DecisionReviewDependencies,
    | "chosenModel"
    | "accountUnavailable"
    | "keptOutOfMemory"
    | "providerIdentity"
    | "redact"
    | "complete"
    | "recordUsage"
  >;
} & {
  /**
   * The questions scripted workflows have open for a reader. Read for each
   * list, so a host that has not attached the engine yet lists none.
   */
  readonly scriptedWorkflowQuestions?: PendingRequestSources["workflowQuestions"];
} & Pick<FoundationsWiring, "isProjectPolicyTargetAllowed" | "readWindowReach"> &
  Pick<
    AuthorityWiring,
    | "agentRunPersistence"
    | "extensionToolApprovalService"
    | "serviceOffers"
    | "routineProposalService"
    | "windowAuthorityStore"
    | "threadReadPositionService"
  > &
  Pick<BrowserWiring, "browserToolApprovalService"> &
  Pick<WorkRequestStateWiring, "workRequestService" | "decisionAttention"> &
  Pick<
    WorkspaceWiring,
    | "gitObservationPort"
    | "goalService"
    | "projectMemoryAccess"
    | "projectService"
    | "workProjectStatusReader"
  > &
  Pick<ProvidersWiring, "providerDataDirectory"> &
  Partial<Pick<ProvidersWiring, "connectorOfferProposals">> &
  Pick<
    CheckoutRuntimeWiring,
    | "activeWorkProjects"
    | "baseRouteCheckoutThreadService"
    | "codeActiveWorkForWindow"
    | "codeOperationRuntime"
    | "checkoutTurnDecisions"
    | "listCodeWorkerRequests"
    | "routeCheckoutThreadService"
  > &
  Pick<
    HarnessStateWiring,
    | "agentRunInteractions"
    | "nativeHarnessApprovals"
    | "nativeHarnessQuestions"
    | "nativeHarnessSessions"
  > &
  Pick<FolderlessThreadWiring, "folderlessThreadService"> &
  Pick<
    FolderThreadWiring,
    | "observeFolderThreadRuntime"
    | "workflowService"
    | "workCoordinatorService"
    | "folderThreadService"
    | "folderThreadServiceWithWorkflows"
  > &
  Pick<WorkFilesWiring, "workResearchProjection"> &
  Pick<ContextWiring, "windowCanOpenThread"> &
  Pick<AgentRunsWiring, "agentRunOrchestration" | "finishedReceipts"> &
  Pick<
    FoundationsWiring,
    | "workArtifactProjection"
    | "workCoordinatorProjection"
    | "folderThreadProjection"
    | "folderTurnProjection"
  >;

export function wireWorkRequests(deps: WorkRequestsDependencies) {
  const {
    readWindowReach,
    hubActScopeSlot,
    agentRunInteractions,
    agentRunOrchestration,
    agentRunPersistence,
    decisionReviewModelPort,
    isProjectPolicyTargetAllowed,
    baseRouteCheckoutThreadService,
    browserToolApprovalService,
    extensionToolApprovalService,
    connectorOfferProposals,
    serviceOffers,
    windowCanOpenThread,
    projectMemoryAccess,
    routineProposalService,
    activeWorkProjects,
    folderlessThreadService,
    codeActiveWorkForWindow,
    codeOperationRuntime,
    checkoutTurnDecisions,
    listCodeWorkerRequests,
    gitObservationPort,
    goalService,
    finishedReceipts,
    nativeHarnessApprovals,
    nativeHarnessQuestions,
    nativeHarnessSessions,
    observeFolderThreadRuntime,
    persistence,
    projectService,
    providerDataDirectory,
    routeCheckoutThreadService,
    windowAuthorityStore,
    workArtifactProjection,
    workCoordinatorProjection,
    workCoordinatorService,
    workflowService,
    scriptedWorkflowQuestions,
    workProjectStatusReader,
    workRequestService,
    workResearchProjection,
    folderThreadProjection,
    folderThreadService,
    folderThreadServiceWithWorkflows,
    folderTurnProjection,
  } = deps;

  const workPromotionProjection = new WorkPromotionProjection();
  const workPromotionEventStore = new WorkPromotionEventStore({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
  });
  const workPromotionWindowScope: { current: WindowId | undefined } = { current: undefined };
  const workPromotionProjectPort = createWorkPromotionProjectPort({
    persistence,
    projects: projectService,
    artifacts: workArtifactProjection,
    gitObservation: gitObservationPort,
    clock: () => new Date().toISOString(),
  });
  const workPromotionService = new WorkPromotionService({
    projects: workPromotionProjectPort,
    checkoutThreads: createFolderPromotionCheckoutThreadPort({
      checkoutThreadService: routeCheckoutThreadService,
      clock: () => new Date().toISOString(),
    }),
    projection: workPromotionProjection,
    eventStore: workPromotionEventStore,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString(),
    authenticatedWindowId: () => workPromotionWindowScope.current,
  });
  workPromotionService.hydrate();
  const workPromotionApplication = new WorkPromotionApplicationService({
    promotion: workPromotionService,
    projection: workPromotionProjection,
    projects: {
      bootstrap: (windowId) => projectService.bootstrap(windowId),
      listArtifactRefs: workPromotionProjectPort.listArtifactRefs,
      resolveDeliveryTarget: workPromotionProjectPort.resolveDeliveryTarget,
    },
    windowScope: workPromotionWindowScope,
  });
  const workPromotionRoutes = createWorkPromotionRouteHandler({
    service: workPromotionApplication,
    windowAuthorityStore,
    maxJsonBodySize: MAX_JSON_REQUEST_BODY_SIZE,
  });
  projectService.onWorkProjectArchived((project) => {
    workRequestService.interruptProject(project.id);
  });
  projectService.onAccessLimitChanged((project, actor) => {
    if (project.type === THREAD_ROUTE.folder)
      folderThreadService.lowerThreadsToProjectLimit(project.id, actor);
  });
  const workRequestApplication = new WorkRequestApplicationService({
    requests: workRequestService,
    projects: projectService,
    threads: folderThreadService,
  });
  const workRequestRoutes = createWorkRequestRouteHandler({
    service: workRequestApplication,
    windowAuthorityStore,
    maxJsonBodySize: MAX_JSON_REQUEST_BODY_SIZE,
    hubActScope: hubActScopeSlot.current,
    requestProjectId: (requestId) => {
      const projectId = workRequestService.lookup(requestId)?.projectId;
      return projectId === undefined ? undefined : String(projectId);
    },
  });
  // Whether a window may open a Work or Code parent: the project binding, not
  // the harness session route, which also requires the thread to be the open
  // surface and would hide the row everywhere except the thread already open.
  const windowMayOpenWorkspaceThread = (input: {
    readonly threadId: string;
    readonly windowId: string;
  }) =>
    windowMayListChildThread(
      {
        purged: (threadId) =>
          persistence.connection
            .prepare("SELECT 1 FROM thread_purge_tombstone WHERE thread_id = ?")
            .get(threadId) !== undefined,
        thread: (threadId) => {
          const thread = readAgentThread(persistence, threadId);
          if (!thread || !hasThreadFolder(thread)) return undefined;
          return {
            mode: hasThreadCheckout(thread) ? THREAD_ROUTE.checkout : THREAD_ROUTE.folder,
            projectId: thread.projectId,
            lifecycle: thread.lifecycle,
          };
        },
        workspace: (windowId) => readWindowReach(decodeWindowId(windowId)),
        hasActiveProject: (projectId, mode) => projectService.hasActiveProject(projectId, mode),
      },
      input,
    );
  // Rows that find a request a thread's agent or subagent is waiting on: the
  // answer stays on the harness session route, which checks the window and
  // the principal, so these rows carry no way to answer.
  const childRunReads = {
    approvals: nativeHarnessApprovals,
    questions: nativeHarnessQuestions,
    readSession: (threadId: string) => nativeHarnessSessions.read(threadId),
    getRun: (id: AgentRunId) => agentRunPersistence.getById(id),
    parentThreadTitle: (run: AgentRun) =>
      resolveAgentRunParentThreadTitle({
        persistence,
        folderThreadProjection,
        parentThreadId: run.parentThreadId,
        mode: run.routingReceipt.mode,
      }),
  };
  // A paired device lists only the subagent requests it may answer from the
  // harness session route, by that route's own device-ownership rule; it has
  // no window workspace, and it cannot answer a lead's own ask from there.
  const childPendingForReader = async (
    reader: PendingRequestReader,
  ): Promise<ReadonlyArray<PendingRequest>> =>
    reader.kind === "local-window"
      ? childPendingForWindow(reader.scopeId)
      : listChildPendingRequests(
          {
            ...childRunReads,
            authorizeThread: () => false,
            mayAnswerFromDevice: agentRunInteractions.mayAnswerFromDevice,
          },
          { kind: "remote-device", deviceId: String(reader.scopeId) },
        );
  const childPendingForWindow = async (windowId: WindowId) => [
    ...(await listChildPendingRequests(
      {
        ...childRunReads,
        authorizeThread: windowMayOpenWorkspaceThread,
      },
      { kind: "local-window", windowId: String(windowId) },
    )),
    ...(await listLeadApprovalRequests(
      {
        approvals: nativeHarnessApprovals,
        sessions: nativeHarnessSessions,
        threadFacts: ({ threadId, mode }) =>
          resolveHarnessThreadFacts({ persistence, folderThreadProjection, threadId, mode }),
        authorizeThread: ({ threadId, mode, windowId: asking }) =>
          mode === THREAD_ROUTE.text
            ? folderlessThreadService.listsActiveThread(threadId)
            : windowMayOpenWorkspaceThread({ threadId, windowId: asking }),
      },
      String(windowId),
    )),
    ...(await listLeadQuestionRequests(
      {
        questions: nativeHarnessQuestions,
        sessions: nativeHarnessSessions,
        threadFacts: ({ threadId, mode }) =>
          resolveHarnessThreadFacts({ persistence, folderThreadProjection, threadId, mode }),
        // Only a Work lead's question is listed, so the reach is a Work
        // parent's: the window's binding to the thread's project.
        authorizeThread: ({ threadId, windowId: asking }) =>
          windowMayOpenWorkspaceThread({ threadId, windowId: asking }),
      },
      String(windowId),
    )),
  ];
  const attention = deps.decisionAttention;
  const decisionReviews = new DecisionReviews({
    ...decisionReviewModelPort,
    journal: persistence.journal,
    connection: persistence.connection,
    // A Project that limits providers decides whether its decision may go to
    // the reviewer's account, as it does for a child run's target.
    projectAllows: ({ projectId, providerInstanceId, modelId }) => {
      const project = persistence.readProject(decodeProjectId(projectId));
      return (
        project !== undefined &&
        project.type !== THREAD_ROUTE.text &&
        isProjectPolicyTargetAllowed(project, providerInstanceId, modelId)
      );
    },
    readOpen: (decision) => {
      if (attention.resolved(decisionKeyFor(decision))) return undefined;
      if (decision.mode === THREAD_ROUTE.folder) {
        const thread = folderThreadProjection.read(decodeThreadId(decision.threadId));
        if (thread === undefined || thread.lifecycle === "deleted") return undefined;
        const turns = folderTurnProjection.listForThread(thread.id);
        const open = folderTurnDecision(thread, turns);
        if (String(open?.answer.turnId) !== String(decision.answer.turnId)) return undefined;
        return { context: replyBeforeTurnDecision(turns.at(-1)?.response ?? "") };
      }
      const thread = persistence.readThreadWithCheckout(decision.answer.threadId);
      const open = thread === undefined ? undefined : checkoutTurnDecisions.forThread(thread);
      if (thread === undefined || String(open?.operationId) !== String(decision.answer.operationId))
        return undefined;
      return {
        context: replyBeforeTurnDecision(
          checkoutTurnDecisions.replyOf(thread.id, decision.answer.operationId) ?? "",
        ),
      };
    },
  });
  // An ask's thread as a row names it: active threads only, since an archived
  // thread's asks are withdrawn and a deleted one has nothing to open.
  const readWaitingAskThread = (threadId: string): WaitingAskThread | undefined => {
    try {
      const thread = persistence.readThread(decodeThreadId(threadId));
      if (thread?.lifecycle !== "active") return undefined;
      return {
        mode: threadRoute(thread),
        title: thread.title,
        ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
      };
    } catch {
      return undefined;
    }
  };
  const serviceOffersForWindow = async (
    windowId: WindowId,
    principal?: ClientPrincipal,
    imageOffersOnly = false,
  ): Promise<ReadonlyArray<ServiceOffer>> => {
    const waiting = serviceOffers
      .listForWindow(windowId)
      .filter((offer) => offer.kind !== "repo-lesson" || principal?.kind !== "remote-device")
      .filter((offer) => !imageOffersOnly || offer.kind === "generate" || offer.kind === "save");
    if (waiting.length === 0) return [];
    const checked = await Promise.all(
      waiting.map(async (offer) =>
        (await windowCanOpenThread(windowId, offer.threadKind, String(offer.scopeId), principal))
          ? offer
          : undefined,
      ),
    );
    return checked.flatMap((offer) => {
      if (offer === undefined) return [];
      const live = serviceOffers.find(windowId, offer.offerId);
      return live === undefined ? [] : [live];
    });
  };
  const folderlessDecisions = new FolderlessDecisionSuggestions({
    threads: () => folderlessThreadService.navigationRows(),
    listed: (id) => folderlessThreadService.listsActiveThread(id),
    read: (id) => folderlessThreadService.readForTools(id),
  });
  const pendingRequestService = new PendingRequestService({
    reviews: decisionReviews,
    deferrals: attention,
    readSettings: () => persistence.readShellSettings()?.settings ?? defaultShellSettings(),
    [THREAD_ROUTE.folder]: async (windowId, history) => [
      ...(await workRequestApplication.listPendingForWindow(windowId)),
      ...(await listFolderTurnDecisions(
        {
          projects: (id) => projectService.bootstrap(id),
          threads: async (id) =>
            folderThreadServiceWithWorkflows.listActiveThreads !== undefined
              ? { threads: folderThreadServiceWithWorkflows.listActiveThreads(id) }
              : await folderThreadServiceWithWorkflows.navigation(id),
          turns: (threadId) => folderTurnProjection.listForThread(threadId),
        },
        windowId,
        history,
      )),
    ],
    [THREAD_ROUTE.checkout]: async (windowId, history) => [
      ...((await codeOperationRuntime?.pendingRequests?.(windowId)) ?? []),
      ...(await listCodeWorkerRequests(windowId)),
      ...(await checkoutTurnDecisions.listForWindow(windowId, history)),
    ],
    [THREAD_ROUTE.text]: () => folderlessThreadService.listPendingQuestions(),
    folderlessSuggestions: (threadId) => folderlessDecisions.list(threadId),
    children: childPendingForReader,
    ...(scriptedWorkflowQuestions === undefined
      ? {}
      : { workflowQuestions: scriptedWorkflowQuestions }),
    offerHostRun: randomUUID(),
    // Each list is the holding service's own for this reader, so who may
    // answer an ask is decided where it always was.
    asks: async (reader, imageOffersOnly) =>
      waitingAsksFrom(
        {
          toolApprovals: extensionToolApprovalService.list(reader),
          browserApprovals: browserToolApprovalService.list(reader.scopeId),
          memoryProposals: projectMemoryAccess.proposals.list(reader.scopeId),
          routineProposals: routineProposalService.list(reader.scopeId),
          serviceOffers: await serviceOffersForWindow(
            reader.scopeId,
            reader.principal,
            imageOffersOnly,
          ),
          threadSecrets: deps.threadSecrets.waiting(String(reader.scopeId), {
            paired: reader.kind === "person-paired-device",
          }),
          connectorProposals:
            connectorOfferProposals?.list(reader.scopeId, {
              actsAsHostPerson:
                reader.kind === "local-window" || reader.kind === "person-paired-device",
            }) ?? [],
        },
        readWaitingAskThread,
      ),
  });
  const pendingRequestRoutes = createPendingRequestRouteHandler({
    service: pendingRequestService,
    windowAuthorityStore,
  });
  // The menu bar's roster: needs-you is the pending-request read, plus the
  // Code requests, subagent waits, and waiting service offers each persisted
  // local window could already open. The menu bar's own window binds no
  // Project. Nothing here reads a terminal's screen.
  const fleetActivityRoutes = createFleetActivityRouteHandler({
    service: new FleetActivityService({
      readSettings: () => persistence.readShellSettings()?.settings ?? defaultShellSettings(),
      pending: (windowId, reader, principal) =>
        pendingRequestService.list(windowId, reader, principal),
      readWindowWorkspaces: () => persistence.readWindowWorkspaces(),
      boundCodeWindows: (workspaces) =>
        windowsBoundToACodeProject(workspaces ?? persistence.readWindowWorkspaces()),
      codePending: async (windowId) => [
        ...((await codeOperationRuntime?.pendingRequests?.(windowId)) ?? []),
        ...(await listCodeWorkerRequests(windowId)),
        ...(await checkoutTurnDecisions.listForWindow(windowId)).filter(
          (row) => row.kind !== "decision" || !attention.resolved(decisionKeyFor(row)),
        ),
      ],
      boundProjectWindows: (workspaces) =>
        windowsBoundToAProject(workspaces ?? persistence.readWindowWorkspaces()),
      childPending: childPendingForWindow,
      offerWindows: (workspaces) => {
        const activeOfferWindows =
          typeof serviceOffers.pendingWindowIds === "function"
            ? serviceOffers.pendingWindowIds()
            : undefined;
        if (activeOfferWindows !== undefined && activeOfferWindows.size === 0) return [];
        const all = (workspaces ?? persistence.readWindowWorkspaces()).map(
          ({ workspace }) => workspace.windowId,
        );
        return activeOfferWindows === undefined
          ? all
          : all.filter((windowId) => activeOfferWindows.has(String(windowId)));
      },
      offerPending: async (windowId) => {
        const offers = await serviceOffersForWindow(windowId);
        if (offers.length === 0) return [];
        return waitingAsksFrom(
          {
            toolApprovals: [],
            browserApprovals: [],
            memoryProposals: [],
            routineProposals: [],
            serviceOffers: offers,
            threadSecrets: [],
          },
          readWaitingAskThread,
        );
      },
      [THREAD_ROUTE.text]: () =>
        typeof folderlessThreadService.runningThreads === "function"
          ? folderlessThreadService.runningThreads()
          : folderlessThreadService
              .navigation()
              .threads.filter((thread) => thread.executing)
              .map((thread) => ({
                threadId: String(thread.id),
                title: thread.title,
                ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
                ...(thread.turnStartedAt === undefined
                  ? {}
                  : { turnStartedAt: thread.turnStartedAt }),
              })),
      [THREAD_ROUTE.folder]: async (windowId) =>
        folderThreadServiceWithWorkflows.runningThreads !== undefined
          ? await folderThreadServiceWithWorkflows.runningThreads(windowId)
          : runningThreadsFromNavigation(
              await folderThreadServiceWithWorkflows.navigation(windowId),
            ),
      [THREAD_ROUTE.checkout]: async (windowId) =>
        typeof baseRouteCheckoutThreadService.runningThreads === "function"
          ? await baseRouteCheckoutThreadService.runningThreads(windowId)
          : runningThreadsFromNavigation(await baseRouteCheckoutThreadService.navigation(windowId)),
      projectName: (projectId) => persistence.readProject(projectId)?.name,
    }),
    windowAuthorityStore,
  });
  const listThreadsWithCheckout = baseRouteCheckoutThreadService.listSearchableThreads;
  const threadSearchRoutes = createThreadSearchRouteHandler({
    sources: {
      search: (query, visible, limit, order) =>
        persistence.searchThreads(query, visible, limit, order),
      [THREAD_ROUTE.text]: () => folderlessThreadService.listSearchableThreads(),
      [THREAD_ROUTE.folder]: (windowId) => folderThreadService.listSearchableThreads(windowId),
      ...(listThreadsWithCheckout === undefined
        ? {}
        : { code: (windowId) => listThreadsWithCheckout(windowId) }),
    },
    windowAuthorityStore,
  });
  // The phone's one-read list: the modes' own listing reads, composed once.
  const threadListRoutes = createThreadListRouteHandler({
    service: new ThreadListService({
      now: Date.now,
      [THREAD_ROUTE.text]: {
        listSearchableThreads: () => folderlessThreadService.listSearchableThreads(),
        navigation: () => folderlessThreadService.navigation(),
        navigationRows: () => folderlessThreadService.navigationRows(),
      },
      [THREAD_ROUTE.folder]: folderThreadService,
      [THREAD_ROUTE.checkout]: routeCheckoutThreadService,
    }),
    readPositions: (mode) => deps.threadReadPositionService.positions(mode),
    windowAuthorityStore,
  });
  const observeWorkBoardRuntime = (threadId: ThreadId): WorkBoardRuntimeActivity => {
    const activity = observeFolderThreadRuntime(threadId) ?? {
      executing: false,
      awaitingInput: false,
      interrupted: false,
    };
    const thread = folderThreadProjection.read(threadId);
    return thread === undefined
      ? activity
      : {
          ...activity,
          decisionPending:
            folderTurnDecision(thread, folderTurnProjection.listForThread(threadId)) !== undefined,
        };
  };
  const isWorkCoordinator = (thread: ThreadWithFolderGrant): boolean => {
    const designation = workCoordinatorProjection.readDesignation(thread.projectId);
    return (
      designation?.kind === "designated" &&
      String(designation.coordinatorThreadId) === String(thread.id)
    );
  };
  const folderBoardThread = (
    thread: ThreadWithFolderGrant,
    project: ProjectSummary | undefined,
    followUp: boolean,
  ): FolderBoardThread => {
    const currentRevisionId =
      project?.type === THREAD_ROUTE.folder ? project.bindingRevisionId : undefined;
    return {
      thread,
      project: { id: thread.projectId, name: project?.name ?? thread.title },
      projectProjectionPresent: project !== undefined,
      bindingRevisionCurrent:
        thread.bindingRevisionId === undefined ||
        (currentRevisionId !== undefined &&
          String(currentRevisionId) === String(thread.bindingRevisionId)),
      followUp,
      withoutDelivery: isWorkCoordinator(thread),
    };
  };
  const workActiveWorkForWindow = async (windowId: WindowId) => {
    const [navigation, projectById] = await Promise.all([
      folderThreadServiceWithWorkflows.navigation(windowId),
      activeWorkProjects(),
    ]);
    const threads = new Map(
      navigation.threads
        .filter((thread) => thread.completedAt === undefined)
        .map((thread) => [String(thread.id), thread] as const),
    );
    const coordinatorIds = new Set([
      ...(navigation.coordinatorThreadIds ?? []).map(String),
      ...(navigation.projectConversationIds ?? []).map(String),
    ]);
    const runtimeByThread = new Map(
      navigation.runtime.map((entry) => [String(entry.threadId), entry] as const),
    );
    const board = await new FolderBoardService({
      threads: {
        list: () =>
          [...threads.values()].map((thread) =>
            folderBoardThread(thread, projectById.get(String(thread.projectId)), false),
          ),
      },
      evidence: {
        // Turns, requests, the goal and child runs date the card as the
        // board dates it; the rest decides no state, and the rows show none.
        forThread: (entry) =>
          composeWorkBoardEvidence({
            turns: folderTurnProjection.listForThread(entry.thread.id),
            pendingRequests: workRequestService.listForThread(
              entry.thread.projectId,
              entry.thread.id,
            ),
            artifacts: [],
            citations: [],
            goal: goalService.read(String(entry.thread.id)).goal,
            childRuns: persistence.agentRunProjection.parentSummary(
              decodeAgentRunParentThreadId(String(entry.thread.id)),
            ),
          }),
      },
      runtime: { observe: observeWorkBoardRuntime },
      pullRequests: { forThread: joinFolderBoardPullRequests },
    }).query({ version: 1 });
    return board.cards.flatMap((card) => {
      const thread = threads.get(String(card.threadId));
      if (thread === undefined) return [];
      const runtime = runtimeByThread.get(String(card.threadId));
      return [
        workActiveWork({
          card,
          updatedAt: thread.updatedAt,
          quietUpdate: thread.quietUpdate,
          ...(coordinatorIds.has(String(card.threadId)) ? { coordinator: true } : {}),
          ...(runtime?.coordinatorProgress === undefined
            ? {}
            : { coordinatorProgress: runtime.coordinatorProgress }),
          ...activeWorkProject(projectById.get(String(thread.projectId))),
        }),
      ];
    });
  };
  const routineThreadIds = () =>
    new Set(
      persistence.automationProjection.listDefinitions().flatMap((definition) => {
        const run = persistence.automationProjection.activeRun(definition.id);
        return run?.threadId === undefined ? [] : [String(run.threadId)];
      }),
    );
  // Every mode's own sidebar list with the board's own state, for a window or
  // a paired device to see what is going on here.
  const activeWorkRoutes = createActiveWorkRouteHandler({
    service: new ActiveWorkService({
      readSettings: () => persistence.readShellSettings()?.settings ?? defaultShellSettings(),
      [THREAD_ROUTE.checkout]: codeActiveWorkForWindow,
      [THREAD_ROUTE.folder]: workActiveWorkForWindow,
      [THREAD_ROUTE.text]: (visibility) =>
        folderlessThreadService.navigation(visibility).threads.map((thread) => {
          const named =
            thread.projectId === undefined ? undefined : persistence.readProject(thread.projectId);
          const project =
            named === undefined ? {} : { project: { id: String(named.id), name: named.name } };
          return {
            threadId: String(thread.id),
            title: thread.title,
            ...project,
            facts: folderlessActiveWork(thread, project.project),
          };
        }),
      subagents: () => {
        // One judgement per read: siblings share prerequisites and a parent.
        const startsWithoutPerson = agentRunOrchestration.waitsOnItsOwn();
        return agentRunPersistence
          .listCenterCandidates({ status: "active", mode: "all" })
          .map(({ run }) => ({
            runId: String(run.id),
            parentThreadId: String(run.parentThreadId),
            mode: run.routingReceipt.mode,
            task: run.task,
            lifecycleStatus: run.lifecycleStatus,
            startsWithoutPerson: startsWithoutPerson(run),
            updatedAt: run.updatedAt,
            readableBy: (windowId) =>
              authorizeAgentRunCancellation({
                persistence,
                readWindowReach,
                run,
                windowId,
              }) &&
              authorizeAgentRunParentThread({
                persistence,
                readWindowReach,
                parentThreadId: run.parentThreadId,
                windowId,
              }),
          }));
      },
      routineThreadIds,
      hubActScope: hubActScopeSlot.current,
    }),
    windowAuthorityStore,
  });
  const archivedFolderThreads = folderThreadServiceWithWorkflows.archivedThreads?.bind(
    folderThreadServiceWithWorkflows,
  );
  const readThreadWithFolderGrant = folderThreadServiceWithWorkflows.thread?.bind(
    folderThreadServiceWithWorkflows,
  );
  const folderThreadRoutes = createFolderThreadRouteHandler({
    readPositions: (mode) => deps.threadReadPositionService.positions(mode),
    hubActScope: hubActScopeSlot.current,
    service: {
      bootstrap: (windowId) => folderThreadServiceWithWorkflows.bootstrap(windowId),
      navigation: (windowId) => folderThreadServiceWithWorkflows.navigation(windowId),
      settings: () => folderThreadServiceWithWorkflows.settings(),
      // Without this the route answers 503 in the real app: the hook exposes the
      // read, but only a service that names it here reaches the route.
      ...(archivedFolderThreads === undefined ? {} : { archivedThreads: archivedFolderThreads }),
      ...(readThreadWithFolderGrant === undefined ? {} : { thread: readThreadWithFolderGrant }),
      execute: (windowId, command, context) =>
        folderThreadServiceWithWorkflows.execute(windowId, command, context),
      readCoordinator: (windowId, projectId) =>
        workCoordinatorService.readView(windowId, projectId),
      executeCoordinator: (windowId, command, actor) =>
        workCoordinatorService.execute(windowId, command, actor),
      executeCoordinatorProposal: (windowId, command, actor) =>
        workCoordinatorService.resolveProposal(windowId, command, actor),
      searchTranscript: (windowId, query) => folderThreadService.searchTranscript(windowId, query),
      queryBoard: async (windowId, query) => {
        const bootstrap = await folderThreadServiceWithWorkflows.bootstrap(windowId);
        const projects = await projectService.bootstrap(windowId);
        const projectById = new Map(
          projects.active.map((project) => [String(project.id), project] as const),
        );
        const openThreads = bootstrap.threads.filter(
          (thread) => thread.lifecycle !== "archived" && thread.completedAt === undefined,
        );
        // A due date in the STATUS.md of a Project that keeps one raises the
        // follow-up mark on that Project's most recent open thread: the
        // reminder belongs to the work, and that thread is where the person
        // would pick it up.
        const dueByProject = new Map<string, boolean>();
        await Promise.all(
          [...new Set(openThreads.map((thread) => String(thread.projectId)))].map(
            async (projectId) => {
              const project = projectById.get(projectId);
              if (project?.type !== THREAD_ROUTE.folder || !workProjectKeepsStatusFile(project))
                return;
              dueByProject.set(
                projectId,
                await workProjectStatusReader.hasDueItems(
                  project.id,
                  project.binding.canonicalRoot,
                ),
              );
            },
          ),
        );
        const newestByProject = new Map<string, string>();
        for (const thread of openThreads) {
          const key = String(thread.projectId);
          const current = openThreads.find((c) => String(c.id) === newestByProject.get(key));
          if (current === undefined || current.updatedAt < thread.updatedAt) {
            newestByProject.set(key, String(thread.id));
          }
        }
        const boardThreads = openThreads.map((thread) =>
          folderBoardThread(
            thread,
            projectById.get(String(thread.projectId)),
            dueByProject.get(String(thread.projectId)) === true &&
              newestByProject.get(String(thread.projectId)) === String(thread.id),
          ),
        );
        const board = new FolderBoardService({
          threads: { list: () => boardThreads },
          finishedReceipts: {
            read: (threadId) => finishedReceipts.boardMark(String(threadId)),
          },
          evidence: {
            forThread: (entry) =>
              composeWorkBoardEvidence({
                turns: folderTurnProjection.listForThread(entry.thread.id),
                pendingRequests: workRequestService.listForThread(
                  entry.thread.projectId,
                  entry.thread.id,
                ),
                artifacts: [...workArtifactProjection.snapshot().values()].filter(
                  (artifact) =>
                    String(artifact.projectId) === String(entry.thread.projectId) &&
                    !artifact.deleted,
                ),
                citations: [...workResearchProjection.snapshot().values()]
                  .filter(
                    (brief) => String(brief.brief.projectId) === String(entry.thread.projectId),
                  )
                  .flatMap((brief) => [...brief.sources.values()]),
                goal: goalService.read(String(entry.thread.id)).goal,
                childRuns: persistence.agentRunProjection.parentSummary(
                  decodeAgentRunParentThreadId(String(entry.thread.id)),
                ),
              }),
          },
          runtime: { observe: observeWorkBoardRuntime },
          pullRequests: { forThread: joinFolderBoardPullRequests },
          clock: () => new Date().toISOString(),
        });
        return board.query(query);
      },
    },
    windowAuthorityStore,
    maxJsonBodySize: MAX_JSON_REQUEST_BODY_SIZE,
  });
  const workOverviewRoutes = createWorkOverviewRouteHandler({
    artifacts: workArtifactProjection,
    threads: folderThreadService,
    workflows: workflowService,
    projects: projectService,
    requests: workRequestService,
    windowAuthorityStore,
    status: workProjectStatusReader,
    folder: listWorkFolderTopLevel,
  });
  const designSystemRoutes = createDesignSystemRouteHandler({
    files: new DesignSystemFiles(),
    projects: projectService,
    windowAuthorityStore,
  });
  const sidebarBackgroundStore = new SidebarBackgroundStore({
    dataDirectory: providerDataDirectory,
  });
  const sidebarBackgroundRoutes = createSidebarBackgroundRouteHandler({
    store: sidebarBackgroundStore,
    windowAuthorityStore,
    currentSidebarBackground: () =>
      persistence.readShellSettings()?.settings.sidebarBackground ?? null,
    currentAppBackground: () => persistence.readThemeSettings()?.settings.appBackground ?? null,
  });
  return {
    activeWorkRoutes,
    designSystemRoutes,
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
  };
}

export type WorkRequestsWiring = ReturnType<typeof wireWorkRequests>;

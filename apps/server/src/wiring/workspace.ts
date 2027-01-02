import { PROJECT_CREATION, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { threadRouteForStream } from "../persistence/threadIdentity";
import { wireBotFoundation } from "../bots/botFoundation";
import { serverWorkProjectOf } from "../serverProjects/serverFolderThreads";
import { projectAgentsMayWriteMemory } from "@octant/domain/project-policy";
import { randomUUID } from "node:crypto";
import { hostDefaultFolder } from "../defaultFolder";
import { join } from "node:path";
import {
  decodeThreadId,
  decodeProjectId,
  LOCAL_HOST_ID,
  ReplayCursor,
  type ProjectId,
  type WindowId,
} from "@octant/contracts";
import { Effect, Schema } from "effect";
import {
  hydrateFolderProjectConversationsFromJournal,
  hydrateFolderSettingsFromJournal,
} from "../folder/folderThreadProjection";
import { createThemeRouteHandler } from "../theme/themeRoutes";
import { createGoalRouteHandler } from "../goal/goalRoutes";
import {
  authorizeGoalThread,
  type GoalThreadLookup,
  type GoalThreadRequest,
} from "../goal/goalThreadAccess";
import { authorizeThreadPlanAccess, createPlanRouteHandler } from "../plan/planRoutes";
import { createPlaybookRouteHandler } from "../playbook/playbookRoutes";
import { PlanService } from "../plan/planService";
import { JournalPlanStore } from "../plan/journalPlanStore";
import { JournalPlaybookStore } from "../playbook/journalPlaybookStore";
import { createCoordinatorScopeOrigins } from "../coordinator/coordinatorScopeOrigins";
import { PlaybookService } from "../playbook/playbookService";
import { decodeAgentRunId } from "@octant/contracts";
import { redactHostSecrets } from "../process/secretRedaction";
import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import { GoalService } from "../goal/goalService";
import { JournalGoalStore } from "../goal/journalGoalStore";
import { ThemeService } from "../theme/themeService";
import {
  resolveConnectedGitHubRepository,
  unconnectedRemotesHost,
} from "../checkout/connectedRepository";
import { createCodeBoardPlanProgressSource } from "../checkout/codeBoardPlanProgress";
import { ContextHarnessService } from "../context/contextHarnessService";
import { GitEnvironmentPort } from "../gitEnvironmentPort";
import { GitObservationPort } from "../checkout/gitObservationPort";
import { GhRepositoryObservationPort } from "../github/ghRepositoryObservationPort";
import { createOwnedGitContext, ManagedCloneProcessPort } from "../github/managedCloneProcessPort";
import { ManagedCloneService } from "../github/managedCloneService";
import { ManagedRepositoryInventory } from "../github/managedRepositoryInventory";
import { createGithubCloneRouteHandler } from "../githubCloneRoutes";
import { createProjectBindingRouteHandler } from "../projectBindingRoutes";
import { ProjectService } from "../projectService";
import { createScratchFolderPort, localCalendarDate } from "../scratchFolders";
import { resolveScratchRoot } from "@octant/host-runtime/paths";
import { resolveStrict } from "@octant/domain/guardrail-policy";
import { homedir } from "node:os";
import { createProjectMemoryAccess } from "../projectMemory/projectMemoryAccess";
import { readApprovalOutsideContent } from "../context/externalContentTaintProjection";
import { isRoutineHostScope, ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { createKeptImageGenerationChoices } from "../image/keptImageGenerationChoices";
import { ProjectRootPort } from "../projectRootPort";
import { WorkProjectStatusFiles } from "../folder/workProjectStatusFiles";
import { WorkProjectStatusReader } from "../folder/workProjectStatusReader";
import { createShellRouteHandler } from "../shellRoutes";
import { createShellSettingsRouteHandler } from "../shellSettingsRoutes";
import { createReplyDetailRouteHandler } from "../replyDetailRoutes";
import { createThreadReadPositionRouteHandler } from "../threadReads/threadReadPositionRoutes";
import { createThreadFolderRouteHandler } from "../threadFolders/threadFolderRoutes";
import {
  ThreadFolderService,
  type ThreadFolderStatusReader,
} from "../threadFolders/threadFolderService";
import { defaultShellSettings, windowAdmitsProject } from "@octant/domain/shell-policy";
import { OCTANT_LOCAL_ACTOR_ID, ShellService } from "../shellService";
import { notMeasuredProvider, SpendCeilingService } from "../spendCeilingService";
import { acpUsageUnverified } from "../providers/acpProfiles";
import { requireJournalHydration } from "../persistence/journalHydration";
import { MAX_JSON_REQUEST_BODY_SIZE, type ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { AgentRunsWiring } from "./agentRuns";
import type { IntegrationsWiring } from "./integrations";
import type { FoundationsWiring } from "./foundations";
import type { ComputerUseWiring } from "./computerUse";

import type { HarnessStateWiring } from "./harnessState";
import { serverProjectOf } from "../serverProjects/serverProjectThreads";
export type WorkspaceDependencies = Pick<ServerStart, "options" | "persistence"> &
  Pick<
    AuthorityWiring,
    | "bindingReceiptStore"
    | "imageGenerationOffers"
    | "videoOffers"
    | "isPairedDeviceScope"
    | "isRestrictedDeviceScope"
    | "machineChangeFeed"
    | "threadReadPositionService"
    | "onThreadArchived"
    | "onWaitingAsk"
    | "onWindowRevoked"
    | "windowAuthorityStore"
    | "agentRunPersistence"
  > &
  Pick<AgentRunsWiring, "spendCeilingHolder" | "structuredOutputs"> &
  Pick<
    IntegrationsWiring,
    | "githubAdmittedHosts"
    | "githubCapabilityService"
    | "projectGithubAccounts"
    | "githubIntegrationIsEffective"
  > &
  Pick<
    FoundationsWiring,
    | "providerRuntimeRegistry"
    | "readWindowReach"
    | "folderThreadProjection"
    | "resolveProjectStrict"
  > &
  Pick<ComputerUseWiring, "desktopRecipeKeys" | "offeredDesktopProviders"> &
  Pick<HarnessStateWiring, "serverProjectStore"> & {
    readonly readThreadStatus?: ThreadFolderStatusReader;
  };

export function wireWorkspace(deps: WorkspaceDependencies) {
  const {
    readWindowReach,
    bindingReceiptStore,
    serverProjectStore,
    desktopRecipeKeys,
    githubAdmittedHosts,
    githubCapabilityService,
    githubIntegrationIsEffective,
    imageGenerationOffers,
    videoOffers,
    isPairedDeviceScope,
    isRestrictedDeviceScope,
    machineChangeFeed,
    threadReadPositionService,
    offeredDesktopProviders,
    onThreadArchived,
    onWaitingAsk,
    onWindowRevoked,
    options,
    persistence,
    providerRuntimeRegistry,
    readThreadStatus,
    resolveProjectStrict,
    spendCeilingHolder,
    windowAuthorityStore,
    folderThreadProjection,
  } = deps;
  return Effect.gen(function* () {
    const projectRootPort = new ProjectRootPort();
    const managedRepositoryInventory = new ManagedRepositoryInventory({
      inventoryPath: join(hostDefaultFolder(), "Repositories"),
    });
    const managedCloneProcessPort = new ManagedCloneProcessPort({
      ghExecutable: options.ghExecutable ?? "gh",
      gitExecutable: "git",
      context: createOwnedGitContext(),
    });
    const githubRepositoryObservationPort = new GhRepositoryObservationPort(
      options.ghExecutable === undefined ? {} : { ghExecutable: options.ghExecutable },
    );
    // A batch the host runs makes its checkout Projects through the ordinary
    // create path. The Project service is built further down, so the clone
    // service reaches it through this slot, which is filled before any route
    // can confirm a batch.
    const cloneProjects: { service?: ProjectService } = {};
    const managedCloneService = new ManagedCloneService({
      journal: persistence.journal,
      projection: persistence.githubCloneProjection,
      inventory: managedRepositoryInventory,
      process: managedCloneProcessPort,
      observation: githubRepositoryObservationPort,
      snapshot: (signal) => githubCapabilityService.snapshot(signal),
      resolveProfile: (ref, signal) => githubCapabilityService.resolveReadyProfile(ref, signal),
      projectRootPort,
      bindingReceiptStore,
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      isEffective: githubIntegrationIsEffective,
      projects: {
        createCheckoutProject: async ({ windowId, name, receiptId, actor }) => {
          const service = cloneProjects.service;
          if (service === undefined) return { status: "failed" };
          const created = await service.executeProject(
            windowId,
            {
              kind: PROJECT_CREATION.createCheckout,
              projectId: decodeProjectId(randomUUID()),
              expectedVersion: 0,
              name,
              receiptId,
              hostId: LOCAL_HOST_ID,
            },
            actor,
          );
          return created.kind === PROJECT_CREATION.checkoutCreated
            ? { status: "created", projectId: created.project.id }
            : { status: "failed" };
        },
      },
    });
    yield* Effect.promise(() => managedCloneService.recover());
    const githubCloneRoutes = createGithubCloneRouteHandler({
      windowAuthorityStore,
      service: managedCloneService,
      isEffective: githubIntegrationIsEffective,
    });
    const contextHarness = new ContextHarnessService({
      persistence,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    const spendCeilingService = new SpendCeilingService({
      connection: persistence.connection,
      journal: persistence.journal,
      clock: () => new Date().toISOString(),
      uuid: randomUUID,
      agentRuns: persistence.agentRunProjection,
      threadExists: (input) => {
        if (input.threadType === "thread.text") {
          return persistence.readThreadWithoutFolder(input.threadId as never) !== undefined;
        }
        if (input.threadType === "thread.checkout") {
          return persistence.readThreadWithCheckout(input.threadId as never) !== undefined;
        }
        return folderThreadProjection.read(input.threadId as never) !== undefined;
      },
      projectExists: (projectId) => persistence.readProject(projectId as never) !== undefined,
      notMeasuredProvider: (providerInstanceId, keptBelowFullAccess) =>
        notMeasuredProvider(
          {
            readProviderInstances: () => persistence.readProviderInstances(),
            observedState: (instanceId) => providerRuntimeRegistry.observedState(instanceId),
            usageUnverified: (instance, version) =>
              acpUsageUnverified(instance.driverKind, version),
          },
          providerInstanceId,
          keptBelowFullAccess,
        ),
    });
    spendCeilingHolder.service = spendCeilingService;
    requireJournalHydration(
      hydrateFolderSettingsFromJournal({
        replay: (cursor) =>
          persistence.journal.replayAggregateType({
            ...Schema.decodeUnknownSync(ReplayCursor)({
              afterSequence: cursor.afterSequence,
              limit: cursor.limit,
            }),
            aggregateType: cursor.aggregateType ?? "folder-settings",
          }),
        projection: folderThreadProjection,
      }),
      "Folder thread settings",
    );
    requireJournalHydration(
      hydrateFolderProjectConversationsFromJournal({
        replay: (cursor) =>
          persistence.journal.replayAggregateType({
            ...Schema.decodeUnknownSync(ReplayCursor)({
              afterSequence: cursor.afterSequence,
              limit: cursor.limit,
            }),
            aggregateType: cursor.aggregateType ?? "work-project-conversation",
          }),
        projection: folderThreadProjection,
      }),
      "Project conversations",
    );
    const shellService = new ShellService({
      persistence,
      readThreadWithFolderGrant: (threadId) => folderThreadProjection.read(threadId),
      serverCheckoutProjects: {
        has: (projectId) => serverProjectStore.codeProject(String(projectId)) !== undefined,
        holdsThread: (thread) => serverProjectOf(serverProjectStore, thread) !== undefined,
        hasWork: (projectId) => serverProjectStore.workProject(String(projectId)) !== undefined,
        holdsFolderThread: (thread) =>
          serverWorkProjectOf(serverProjectStore, thread) !== undefined,
      },
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    const bots = wireBotFoundation(persistence, shellService);
    onWindowRevoked((windowId) => shellService.revokeWindow(windowId));
    const allowedRendererHttpOrigin = options.allowedRendererHttpOrigin;
    const windowShellRoutes = createShellRouteHandler(shellService, {
      windowAuthorityStore,
      now: Date.now,
      ...(allowedRendererHttpOrigin === undefined ? {} : { allowedRendererHttpOrigin }),
    });
    const shellSettingsRoutes = createShellSettingsRouteHandler(shellService);
    const shellRoutes = async (request: Request) =>
      (await shellSettingsRoutes(request)) ?? windowShellRoutes(request);
    const replyDetailRoutes = createReplyDetailRouteHandler({
      readShellSettings: () => persistence.readShellSettings()?.settings ?? defaultShellSettings(),
      windowAuthorityStore,
      now: Date.now,
    });
    const themeService = new ThemeService({
      persistence,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    const themeRoutes = createThemeRouteHandler({ service: themeService, windowAuthorityStore });
    const threadFolderService = new ThreadFolderService({
      persistence,
      readThreadsWithFolderGrant: () => folderThreadProjection.list(),
      ...(readThreadStatus === undefined ? {} : { readThreadStatus }),
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      onChanged: () => machineChangeFeed.publish(["tool-approvals"]),
    });
    onWindowRevoked((windowId) => threadFolderService.revokeWindow(windowId));
    persistence.journal.subscribeCommitted((committed) => {
      if (!threadFolderService.isAutoFileEnabled()) return;
      for (const event of committed.events) {
        if (event.eventName !== "thread.created@1") continue;
        const mode = threadRouteForStream(event.aggregateType);
        if (mode === undefined) continue;
        const threadId = String(event.aggregateId);
        queueMicrotask(() => {
          if (mode === THREAD_ROUTE.text)
            threadFolderService.autoFileNewThreads(THREAD_ROUTE.folder, [threadId]);
          threadFolderService.autoFileNewThreads(mode, [threadId]);
        });
      }
    });
    const threadFolderRoutes = createThreadFolderRouteHandler({
      service: threadFolderService,
      windowAuthorityStore,
      now: Date.now,
      ...(allowedRendererHttpOrigin === undefined ? {} : { allowedRendererHttpOrigin }),
    });
    const threadReadPositionRoutes = createThreadReadPositionRouteHandler({
      service: threadReadPositionService,
      windowAuthorityStore,
      now: Date.now,
    });
    // Goals persist through the journal, so they survive a restart and
    // rebuild by replay. The in-memory view advances only after the append
    // commits, so a failed write leaves both the journal and the served
    // aggregate on the last durable state.
    // A Goal and its loop both belong to a folder thread, so the window must
    // currently show, in Work, the Project that owns the thread. Read the
    // window's own workspace, never a scope the caller supplied.
    const authorizeFolderThreadForWindow = ({
      threadId,
      windowId,
    }: {
      readonly threadId: string;
      readonly windowId: WindowId;
    }): boolean => {
      const workspace = readWindowReach(windowId);
      if (workspace === undefined) return false;
      const context = workspace.contextByMode[THREAD_ROUTE.folder];
      if (context.mode !== THREAD_ROUTE.folder) return false;
      let thread;
      try {
        thread = folderThreadProjection.read(threadId as never);
      } catch {
        return false;
      }
      if (thread === undefined || thread.lifecycle !== "active") return false;
      return windowAdmitsProject(workspace, THREAD_ROUTE.folder, thread.projectId);
    };
    const goalStore = new JournalGoalStore({ journal: persistence.journal, uuid: randomUUID });
    const stopGoalChanges = persistence.journal.subscribeCommitted(({ events }) =>
      goalStore.onCommittedEvents(events),
    );
    yield* Effect.addFinalizer(() => Effect.sync(stopGoalChanges));
    const goalService = new GoalService({ store: goalStore });
    // A checkout thread's plan or goal is reached only from a window currently in
    // Code on the Project that owns the thread: read the window's own
    // workspace, never a scope the caller supplied.
    // A window in Code holds a Project its lead or one of its panes shows.
    const windowHoldsCodeProject = (windowId: WindowId, projectId: ProjectId): boolean => {
      const workspace = readWindowReach(windowId);
      if (workspace === undefined) return false;
      if (workspace.contextByMode[THREAD_ROUTE.checkout].mode !== THREAD_ROUTE.checkout)
        return false;
      return windowAdmitsProject(workspace, THREAD_ROUTE.checkout, projectId);
    };
    const authorizeCheckoutThreadForWindow = ({
      threadId,
      windowId,
    }: {
      readonly threadId: string;
      readonly windowId: WindowId;
    }): boolean => {
      let thread;
      try {
        thread = persistence.readThreadWithCheckout(threadId as never);
      } catch {
        return false;
      }
      if (thread === undefined || thread.lifecycle !== "active") return false;
      return windowHoldsCodeProject(windowId, thread.projectId);
    };
    // What a paired device's plan, goal and loop requests are judged by: it has
    // no workspace here, so the thread and its Project must both be active.
    const threadPlanLookup: GoalThreadLookup = {
      readThreadWithFolderGrant: (threadId) => {
        try {
          const thread = folderThreadProjection.read(decodeThreadId(threadId));
          return thread === undefined
            ? undefined
            : { projectId: String(thread.projectId), lifecycle: thread.lifecycle };
        } catch {
          return undefined;
        }
      },
      readThreadWithCheckout: (threadId) => {
        try {
          const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
          return thread === undefined
            ? undefined
            : { projectId: String(thread.projectId), lifecycle: thread.lifecycle };
        } catch {
          return undefined;
        }
      },
      projectIsActive: (projectId) => {
        try {
          const project = persistence.readProject(decodeProjectId(projectId));
          return project !== undefined && project.lifecycle === "active";
        } catch {
          return false;
        }
      },
    };
    const goalRoutes = createGoalRouteHandler({
      service: goalService,
      windowAuthorityStore,
      // A Goal belongs to a folder or checkout thread, so the window must currently
      // be in that mode on the Project that owns the thread. A checkout thread's
      // goal is the one a harness lead can verify with goal-check.
      authorizeThread: (input) =>
        authorizeGoalThread(input, {
          lookup: threadPlanLookup,
          modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
          windowReaches: (request) =>
            authorizeFolderThreadForWindow(request) || authorizeCheckoutThreadForWindow(request),
        }),
    });
    // Only a folder thread's goal runs a loop.
    const authorizeGoalLoopThread = (input: GoalThreadRequest): boolean =>
      authorizeGoalThread(input, {
        lookup: threadPlanLookup,
        modes: [THREAD_ROUTE.folder],
        windowReaches: authorizeFolderThreadForWindow,
      });
    // Hoisted so the Code board can read the same durable state instead
    // of standing up a second plan store.
    const planService = new PlanService({
      store: new JournalPlanStore({ journal: persistence.journal, uuid: randomUUID }),
    });
    const codeBoardPlanProgressSource = createCodeBoardPlanProgressSource(planService);
    // A coordinator's playbooks, per Project, and its runs. The service starts
    // no helper or turn; a helper's accepted output becomes its step's result.
    const playbookStore = new JournalPlaybookStore({
      journal: persistence.journal,
      uuid: randomUUID,
    });
    const playbookService = new PlaybookService({
      store: playbookStore,
      // Read on every save and result, so a changed limit applies at once.
      limits: () => playbookStore.limits().limits,
      isOwnHelper: (helperRunId, threadId) => {
        try {
          const run = deps.agentRunPersistence.getById(decodeAgentRunId(helperRunId));
          return run !== undefined && String(run.parentThreadId) === threadId;
        } catch {
          return false;
        }
      },
      helperOutput: (helperRunId) => {
        const entry = deps.structuredOutputs.read(helperRunId);
        if (entry?.delegation === undefined) return undefined;
        return {
          delegation: entry.delegation,
          ...(entry.submittedAt === undefined ? {} : { accepted: { output: entry.output } }),
        };
      },
      redact: (text) => redactSecretsAndPrivateKeys(redactHostSecrets(text)),
      scopeOrigins: createCoordinatorScopeOrigins(persistence),
      helperOrigin: (helperRunId) =>
        deps.agentRunPersistence.scopeOriginOf(decodeAgentRunId(helperRunId)),
      now: () => Date.now(),
      uuid: randomUUID,
    });
    const stopListeningForOutputs = deps.structuredOutputs.onAccepted((targetId, output) =>
      playbookService.onHelperOutputAccepted(targetId, output),
    );
    playbookService.start();
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        // Journals the read moves still held, so a graceful stop loses none.
        threadReadPositionService.close();
        stopListeningForOutputs();
        playbookService.stop();
      }),
    );
    const windowHoldsWorkProject = (windowId: WindowId, projectId: ProjectId): boolean => {
      const workspace = readWindowReach(windowId);
      if (workspace === undefined) return false;
      return windowAdmitsProject(workspace, THREAD_ROUTE.folder, projectId);
    };
    const planRoutes = createPlanRouteHandler({
      service: planService,
      windowAuthorityStore,
      // A ThreadPlan belongs to an active folder or checkout thread in an active
      // Project. Local windows must hold that Project in their workspace;
      // paired devices have no workspace on the host and reach active threads.
      authorizeThread: (input) =>
        authorizeThreadPlanAccess(
          {
            ...threadPlanLookup,
            windowHoldsWorkProject: (windowId, projectId) =>
              windowHoldsWorkProject(windowId, decodeProjectId(projectId)),
            windowHoldsCodeProject: (windowId, projectId) =>
              windowHoldsCodeProject(windowId, decodeProjectId(projectId)),
          },
          input,
        ),
    });
    // A coordinator is a checkout thread, so a window reaches its playbooks by the
    // same rule as its plan: in Code on the Project that owns the thread.
    const playbookRoutes = createPlaybookRouteHandler({
      service: playbookService,
      windowAuthorityStore,
      readThreadWithCheckout: (threadId) => {
        let thread;
        try {
          thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
        } catch {
          return undefined;
        }
        return thread === undefined
          ? undefined
          : { projectId: String(thread.projectId), lifecycle: thread.lifecycle };
      },
      windowHoldsCodeProject: (windowId, projectId) =>
        windowHoldsCodeProject(windowId, decodeProjectId(projectId)),
    });
    const projectBindingRoutes = createProjectBindingRouteHandler({
      desktopBridgeSecret: options.desktopBridgeSecret,
      windowAuthorityStore,
      bindingReceiptStore,
      projectRootPort,
      maxRequestBodySize: MAX_JSON_REQUEST_BODY_SIZE,
    });
    const workProjectStatusFiles = new WorkProjectStatusFiles();
    const workProjectStatusReader = new WorkProjectStatusReader({
      files: workProjectStatusFiles,
      clock: () => new Date().toISOString(),
    });
    const gitEnvironmentPort = options.gitEnvironmentPort ?? new GitEnvironmentPort();
    const gitObservationPort = new GitObservationPort();
    const projectService = new ProjectService({
      githubAccounts: deps.projectGithubAccounts,
      persistence,
      bindingReceiptStore,
      projectRootPort,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      observeCodeProjectRepository: async (canonicalRoot) => {
        const remotes = await gitObservationPort.observeRemotes(canonicalRoot);
        if (remotes === undefined) return undefined;
        const admitted = githubAdmittedHosts.current();
        const connectedRepository = resolveConnectedGitHubRepository(remotes, admitted);
        if (connectedRepository !== undefined) return { connectedRepository };
        // The renderer builds addresses on the host the server would use.
        const placed = unconnectedRemotesHost(remotes, admitted);
        if (placed.status === "unresolved") return undefined;
        return { repositoryHost: placed.status === "resolved" ? placed.host : "github.com" };
      },
      seedWorkProjectStatusFile: async (canonicalRoot, name, today) => {
        await workProjectStatusFiles.seed(canonicalRoot, name, today);
      },
      offeredDesktopProviders,
      desktopRecipeKeys,
      resolveProjectStrict,
      scratchFolders: createScratchFolderPort({
        resolveRoot: () =>
          resolveScratchRoot({
            platform: process.platform,
            home: homedir(),
            env: process.env,
            dataDirectory: persistence.dataDirectory,
          }),
        home: () => homedir(),
        uid: process.getuid?.() ?? 0,
        today: () => localCalendarDate(),
      }),
      resolveWorkStrictDefault: () =>
        resolveStrict({ settings: folderThreadProjection.settings() }),
    });
    cloneProjects.service = projectService;
    // Memory changes a thread's agent asked for wait for the window whose
    // turn raised them, like the routine proposals, so they ride the same
    // change topic.
    const projectMemoryAccess = createProjectMemoryAccess({
      projects: projectService,
      readMemory: (projectId) =>
        persistence.readProject(projectId) === undefined
          ? undefined
          : persistence.readProjectMemory(projectId),
      agentsWriteWithoutAsking: (projectId) =>
        projectAgentsMayWriteMemory(persistence.readProject(projectId)),
      isHostScope: isRoutineHostScope,
      // Only a live local window or a currently paired Full host-person device
      // can render and confirm a Project memory card.
      canConfirmScope: (scopeId) =>
        windowAuthorityStore.listWindowIds().some((id) => String(id) === String(scopeId)) ||
        (isPairedDeviceScope(scopeId) && !isRestrictedDeviceScope(scopeId)),
      outsideContent: (threadId) => readApprovalOutsideContent(persistence.connection, threadId),
      uuid: randomUUID,
      now: Date.now,
      onChanged: () => machineChangeFeed.publish(["tool-approvals"]),
      onAsked: onWaitingAsk,
    });
    onWindowRevoked((windowId) => projectMemoryAccess.proposals.revokeWindow(windowId));
    onThreadArchived((threadId) => {
      projectMemoryAccess.proposals.withdrawThread(threadId);
      // Reap idle parked provider servers (such as warm OpenCode servers)
      // when a thread is archived without touching any active running turn.
      void providerRuntimeRegistry.releaseIdle().catch(() => undefined);
    });
    // The answer route checks thread access before the host's command path
    // journals the choice on the Project with the answering person's actor.
    const keptImageChoices = createKeptImageGenerationChoices({
      threadChoices: imageGenerationOffers,
      projectOf: projectOfThread,
      readProject: (projectId) => persistence.readProject(projectId),
      changeProject: async (command, actor) => {
        await projectService.executeProject(ROUTINE_HOST_SCOPE_ID, command, actor);
      },
    });
    function projectOfThread({
      threadKind,
      scopeId,
    }: {
      readonly threadKind: string;
      readonly scopeId: string;
    }) {
      const threadId = String(scopeId);
      if (threadKind === "thread.text") {
        return persistence.readThreadWithoutFolder(decodeThreadId(threadId))?.projectId;
      }
      if (threadKind === "thread.folder") {
        return folderThreadProjection.read(decodeThreadId(threadId))?.projectId;
      }
      return persistence.readThreadWithCheckout(decodeThreadId(threadId))?.projectId;
    }
    const keptVideoChoices = createKeptImageGenerationChoices({
      media: "video",
      threadChoices: videoOffers,
      projectOf: projectOfThread,
      readProject: (projectId) => persistence.readProject(projectId),
      changeProject: async (command, actor) => {
        await projectService.executeProject(ROUTINE_HOST_SCOPE_ID, command, actor);
      },
    });
    return {
      authorizeGoalLoopThread,
      authorizeFolderThreadForWindow,
      codeBoardPlanProgressSource,
      contextHarness,
      gitEnvironmentPort,
      gitObservationPort,
      githubCloneRoutes,
      githubRepositoryObservationPort,
      goalRoutes,
      goalService,
      keptImageChoices,
      keptVideoChoices,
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
      bots,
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
    };
  });
}

export type WorkspaceWiring = Effect.Success<ReturnType<typeof wireWorkspace>>;

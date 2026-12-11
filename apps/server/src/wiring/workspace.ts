import { serverWorkProjectOf } from "../serverProjects/serverWorkThreads";
import { projectAgentsMayWriteMemory } from "@octant/domain/project-policy";
import { randomUUID } from "node:crypto";
import { hostDefaultFolder } from "../defaultFolder";
import { join } from "node:path";
import {
  decodeChatThreadId,
  decodeCodeThreadId,
  decodeProjectId,
  decodeWorkThreadId,
  ReplayCursor,
  type ProjectId,
  type WindowId,
} from "@octant/contracts";
import { Effect, Schema } from "effect";
import { hydrateWorkSettingsFromJournal } from "../work/workThreadProjection";
import { createThemeRouteHandler } from "../theme/themeRoutes";
import { createGoalRouteHandler } from "../goal/goalRoutes";
import { createShipRouteHandler } from "../ship/shipRoutes";
import { ShipEventStore } from "../ship/shipEventStore";
import { ShipService } from "../ship/shipService";
import { createPlanRouteHandler } from "../plan/planRoutes";
import { createPlaybookRouteHandler } from "../playbook/playbookRoutes";
import { PlanService } from "../plan/planService";
import { JournalPlanStore } from "../plan/journalPlanStore";
import { JournalPlaybookStore } from "../playbook/journalPlaybookStore";
import { PlaybookService } from "../playbook/playbookService";
import { decodeAgentRunId } from "@octant/contracts";
import { redactHostSecrets } from "../process/secretRedaction";
import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import { GoalService } from "../goal/goalService";
import { JournalGoalStore } from "../goal/journalGoalStore";
import { ThemeService } from "../theme/themeService";
import { effectiveContributedThemes } from "@octant/plugin-host/themes";
import {
  resolveConnectedGitHubRepository,
  unconnectedRemotesHost,
} from "../code/connectedRepository";
import { createCodeBoardPlanProgressSource } from "../code/codeBoardPlanProgress";
import { ContextHarnessService } from "../context/contextHarnessService";
import { GitEnvironmentPort } from "../gitEnvironmentPort";
import { GitObservationPort } from "../code/gitObservationPort";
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
import { WorkProjectStatusFiles } from "../work/workProjectStatusFiles";
import { WorkProjectStatusReader } from "../work/workProjectStatusReader";
import { createShellRouteHandler } from "../shellRoutes";
import { createShellSettingsRouteHandler } from "../shellSettingsRoutes";
import { createReplyDetailRouteHandler } from "../replyDetailRoutes";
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
import type { ThreadMoveStatePort } from "../hub/threadMoveStateStore";
export type WorkspaceDependencies = Pick<ServerStart, "options" | "persistence"> &
  Pick<
    AuthorityWiring,
    | "bindingReceiptStore"
    | "imageGenerationOffers"
    | "videoOffers"
    | "isPairedDeviceScope"
    | "isRestrictedDeviceScope"
    | "machineChangeFeed"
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
    | "githubExtensionSnapshot"
    | "githubIntegrationIsEffective"
  > &
  Pick<
    FoundationsWiring,
    "providerRuntimeRegistry" | "workThreadProjection" | "resolveProjectStrict"
  > &
  Pick<ComputerUseWiring, "desktopRecipeKeys" | "offeredDesktopProviders"> &
  Pick<HarnessStateWiring, "serverProjectStore"> & {
    /** The moves this host keeps, whose departures open a moved thread's tombstone. */
    readonly threadMoveState: ThreadMoveStatePort;
  };

export function wireWorkspace(deps: WorkspaceDependencies) {
  const {
    bindingReceiptStore,
    serverProjectStore,
    desktopRecipeKeys,
    githubAdmittedHosts,
    githubCapabilityService,
    githubExtensionSnapshot,
    githubIntegrationIsEffective,
    imageGenerationOffers,
    videoOffers,
    isPairedDeviceScope,
    isRestrictedDeviceScope,
    machineChangeFeed,
    offeredDesktopProviders,
    onThreadArchived,
    onWaitingAsk,
    onWindowRevoked,
    options,
    persistence,
    providerRuntimeRegistry,
    resolveProjectStrict,
    spendCeilingHolder,
    windowAuthorityStore,
    workThreadProjection,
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
        if (input.threadType === "chat-thread") {
          return persistence.readChatThread(input.threadId as never) !== undefined;
        }
        if (input.threadType === "code-thread") {
          return persistence.readCodeThread(input.threadId as never) !== undefined;
        }
        return workThreadProjection.read(input.threadId as never) !== undefined;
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
      hydrateWorkSettingsFromJournal({
        replay: (cursor) =>
          persistence.journal.replayAggregateType({
            ...Schema.decodeUnknownSync(ReplayCursor)({
              afterSequence: cursor.afterSequence,
              limit: cursor.limit,
            }),
            aggregateType: cursor.aggregateType ?? "work-settings",
          }),
        projection: workThreadProjection,
      }),
      "Work settings",
    );
    const shellService = new ShellService({
      persistence,
      readWorkThread: (threadId) => workThreadProjection.read(threadId),
      serverCodeProjects: {
        has: (projectId) => serverProjectStore.codeProject(String(projectId)) !== undefined,
        holdsThread: (thread) => serverProjectOf(serverProjectStore, thread) !== undefined,
        hasWork: (projectId) => serverProjectStore.workProject(String(projectId)) !== undefined,
        holdsWorkThread: (thread) => serverWorkProjectOf(serverProjectStore, thread) !== undefined,
      },
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      departedThread: (thread) =>
        (deps.threadMoveState.load().departures ?? []).some(
          (entry) => entry.thread.mode === thread.mode && entry.thread.threadId === thread.threadId,
        ),
    });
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
      // The extension snapshot the renderer reads its plugin themes from, so
      // the server checks overrides against the theme the person sees.
      contributedThemes: () => effectiveContributedThemes(githubExtensionSnapshot.read().packages),
    });
    // Publishing to a target the person owns. Octant runs no deployment
    // infrastructure and holds no service account: a target names a remote the
    // checkout already has, and the only thing this host can do is push the
    // reviewed revision to it. Targets arrive from extensions rather than being
    // built in; with none installed the list is empty and nothing publishes.
    const shipEvents = new ShipEventStore({
      journal: persistence.journal,
      uuid: randomUUID,
      clock: () => new Date().toISOString() as never,
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    const shipTargets = new Map<string, import("@octant/contracts").ShipTarget>();
    const shipService = new ShipService({
      listTargets: () => [...shipTargets.values()],
      writeTarget: (target) => {
        shipTargets.set(String(target.id), target);
      },
      checkout: (threadId) => {
        let thread;
        try {
          thread = persistence.readCodeThread(threadId as never);
        } catch {
          return undefined;
        }
        if (thread === undefined || thread.lifecycle !== "active") return undefined;
        const checkout = persistence.readCodeCheckout(thread.checkoutId);
        if (checkout === undefined || checkout.availability !== "available") return undefined;
        const head = checkout.head;
        return {
          checkoutRoot: String(thread.checkoutId),
          // A publication is refused on unproven work, so the host states what
          // it can observe rather than assuming: without a live observation the
          // checkout is treated as dirty and the revision as unreviewed, which
          // fails in the safe direction.
          clean: false,
          headRevision: head.kind === "branch" ? head.oid : "",
          reviewedRevision: undefined,
          executionPolicy: thread.executionPolicy,
        };
      },
      // The host has no build it watched being produced yet, so it vouches for
      // nothing. Refusing here is the record's evidence rule doing its job, not
      // a placeholder: a ship claims a build happened only when this host saw
      // it happen.
      observedArtifact: async () => undefined,
      credentialHandle: async () => undefined,
      publish: async () => ({
        outcome: "failed",
        detail: "This host has no publication path bound for that target.",
      }),
      // Publishing is approved one act at a time, against the exact target,
      // revision, and build. Nothing on this host issues such an approval yet,
      // and a standing grant must never stand in for one.
      approval: () => undefined,
      journal: shipEvents,
      uuid: randomUUID,
      clock: () => new Date().toISOString() as never,
    });
    const shipRoutes = createShipRouteHandler({
      service: shipService,
      windowAuthorityStore,
      authorizeThread: ({ threadId, windowId }) => {
        const workspace = persistence.readWindowWorkspace(windowId)?.workspace;
        if (workspace === undefined) return false;
        const context = workspace.contextByMode.code;
        if (context.mode !== "code") return false;
        let thread;
        try {
          thread = persistence.readCodeThread(threadId as never);
        } catch {
          return false;
        }
        if (thread === undefined || thread.lifecycle !== "active") return false;
        return windowAdmitsProject(workspace, "code", thread.projectId);
      },
    });
    const themeRoutes = createThemeRouteHandler({ service: themeService, windowAuthorityStore });
    // Goals persist through the journal, so they survive a restart and
    // rebuild by replay. The in-memory view advances only after the append
    // commits, so a failed write leaves both the journal and the served
    // aggregate on the last durable state.
    // A Goal and its loop both belong to a Work thread, so the window must
    // currently show, in Work, the Project that owns the thread. Read the
    // window's own workspace, never a scope the caller supplied.
    const authorizeWorkThreadForWindow = ({
      threadId,
      windowId,
    }: {
      readonly threadId: string;
      readonly windowId: WindowId;
    }): boolean => {
      const workspace = persistence.readWindowWorkspace(windowId)?.workspace;
      if (workspace === undefined) return false;
      const context = workspace.contextByMode.work;
      if (context.mode !== "work") return false;
      let thread;
      try {
        thread = workThreadProjection.read(threadId as never);
      } catch {
        return false;
      }
      if (thread === undefined || thread.lifecycle !== "active") return false;
      return windowAdmitsProject(workspace, "work", thread.projectId);
    };
    const goalService = new GoalService({
      store: new JournalGoalStore({ journal: persistence.journal, uuid: randomUUID }),
    });
    // A Code thread's plan or goal is reached only from a window currently in
    // Code on the Project that owns the thread: read the window's own
    // workspace, never a scope the caller supplied.
    // A window in Code holds a Project its lead or one of its panes shows.
    const windowHoldsCodeProject = (windowId: WindowId, projectId: ProjectId): boolean => {
      const workspace = persistence.readWindowWorkspace(windowId)?.workspace;
      if (workspace === undefined) return false;
      if (workspace.contextByMode.code.mode !== "code") return false;
      return windowAdmitsProject(workspace, "code", projectId);
    };
    const authorizeCodeThreadForWindow = ({
      threadId,
      windowId,
    }: {
      readonly threadId: string;
      readonly windowId: WindowId;
    }): boolean => {
      let thread;
      try {
        thread = persistence.readCodeThread(threadId as never);
      } catch {
        return false;
      }
      if (thread === undefined || thread.lifecycle !== "active") return false;
      return windowHoldsCodeProject(windowId, thread.projectId);
    };
    const goalRoutes = createGoalRouteHandler({
      service: goalService,
      windowAuthorityStore,
      // A Goal belongs to a Work or Code thread, so the window must currently
      // be in that mode on the Project that owns the thread. A Code thread's
      // goal is the one a harness lead can verify with goal-check.
      authorizeThread: (input) =>
        authorizeWorkThreadForWindow(input) || authorizeCodeThreadForWindow(input),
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
      now: () => Date.now(),
      uuid: randomUUID,
    });
    const stopListeningForOutputs = deps.structuredOutputs.onAccepted((targetId, output) =>
      playbookService.onHelperOutputAccepted(targetId, output),
    );
    playbookService.start();
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        stopListeningForOutputs();
        playbookService.stop();
      }),
    );
    const planRoutes = createPlanRouteHandler({
      service: planService,
      windowAuthorityStore,
      authorizeThread: authorizeCodeThreadForWindow,
    });
    // A coordinator is a Code thread, so a window reaches its playbooks by the
    // same rule as its plan: in Code on the Project that owns the thread.
    const playbookRoutes = createPlaybookRouteHandler({
      service: playbookService,
      windowAuthorityStore,
      readCodeThread: (threadId) => {
        let thread;
        try {
          thread = persistence.readCodeThread(decodeCodeThreadId(threadId));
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
      resolveWorkStrictDefault: () => resolveStrict({ settings: workThreadProjection.settings() }),
    });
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
      if (threadKind === "chat-thread") {
        return persistence.readChatThread(decodeChatThreadId(threadId))?.projectId;
      }
      if (threadKind === "work-thread") {
        return workThreadProjection.read(decodeWorkThreadId(threadId))?.projectId;
      }
      return persistence.readCodeThread(decodeCodeThreadId(threadId))?.projectId;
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
      authorizeWorkThreadForWindow,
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
      playbookRoutes,
      playbookService,
      projectBindingRoutes,
      projectMemoryAccess,
      projectRootPort,
      projectService,
      replyDetailRoutes,
      shellRoutes,
      shellService,
      shipRoutes,
      spendCeilingService,
      themeRoutes,
      themeService,
      workProjectStatusFiles,
      workProjectStatusReader,
    };
  });
}

export type WorkspaceWiring = Effect.Success<ReturnType<typeof wireWorkspace>>;

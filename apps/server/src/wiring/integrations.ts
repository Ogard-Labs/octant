import { projectConversationId } from "../code/projectConversationBinding";
import { eligibleTerminalSessionFolders } from "../terminalSessions/terminalSessionScopes";
import { personalMoveHistory } from "../environment/personalMoveHistory";
import { HistoricalMovedThreadHistory } from "../hub/historicalMovedThreads";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  decodeCodeThreadId,
  decodeProjectId,
  type ProjectId,
  type GithubProfileRef,
  decodeWorkThreadId,
  THREAD_EXTERNAL_CONTENT_AGGREGATE,
  THREAD_RETENTION_EVENT_NAMES,
} from "@octant/contracts";
import type { ExtensionSnapshot } from "@octant/contracts/extension-rpc";
import { Effect } from "effect";
import { classifyGithubAuthentication } from "@octant/domain";
import { GhAuthenticationPort } from "../github/ghAuthenticationPort";
import { GhHomeActivityPort } from "../github/ghHomeActivityPort";
import { GhRepositoryCataloguePort } from "../github/ghRepositoryCataloguePort";
import { ProjectGithubAccounts } from "../github/projectGithubAccounts";
import { GithubCapabilityService } from "../github/githubCapabilityService";
import { GithubAdmittedHosts } from "../github/githubAdmittedHosts";
import { GithubCatalogueService } from "../github/githubCatalogueService";
import { GithubIssueContextService } from "../github/githubIssueContextService";
import { LinearIssueContextService } from "../plugins/linear/linearIssueContextService";
import { LinearReadToolService } from "../plugins/linear/linearReadToolService";
import { linearRoutineEventSources } from "../plugins/linear/linearRoutineEventSources";
import { LINEAR_ISSUE_GET_OPERATION } from "@octant/contracts/linear-issues";
import { GithubReadToolService } from "../github/githubReadToolService";
import { GhIssueWritePort } from "../github/ghIssueWritePort";
import { ThreadLinkedIssueStore } from "../trackerIssues/threadLinkedIssueStore";
import { TrackerIssueWrites } from "../trackerIssues/trackerIssueWrites";
import {
  createTrackerIssuePort,
  resolveLinearIdentifier,
  type LinearOperationRunner,
} from "../trackerIssues/trackerIssuePorts";
import { githubTrackerSource, linearTrackerSource } from "../trackerMentions/trackerMentionSources";
import { TerminalSessionImports } from "../terminalSessions/terminalSessionImports";
import { createTerminalSessionRouteHandler } from "../terminalSessionRoutes";
import {
  isGithubIntegrationEffective,
  isGitlabIntegrationEffective,
  isLinearIntegrationEffective,
  isFirstPartyIntegrationEffective,
} from "../github/githubIntegrationEffective";
import { createGithubRouteHandler } from "../githubRoutes";
import { GhPersonIssuePort } from "../github/ghPersonIssuePort";
import { createIssueActionRouteHandler } from "../issueActionRoutes";
import { IssueActionService } from "../issueActions/issueActionService";
import { LinearPersonIssuePort } from "../issueActions/linearPersonIssuePort";
import { createGitlabRouteHandler } from "../gitlabRoutes";
import { createGitlabForgeHost } from "../forges/gitlabForgeHost";
import type { ForgeAccountSources } from "../forges/forgeAccounts";
import type { GitlabMergeRequestReads } from "../code/gitlabProjectMergeRequests";
import { GitObservationPort } from "../code/gitObservationPort";
import {
  createBrokerSecretVault,
  createUnavailableSecretVault,
} from "../integration/integrationCredentialVault";
import { createFileConnectionStore } from "../integration/integrationConnectionStore";
import { createFileLinearAccountIndexStore } from "../integration/linearAccountIndexStore";
import { createAzureIntegration } from "../plugins/azure/azureIntegration";
import type { IntegrationPullRequestMergeSource } from "@octant/plugin-host/ports/integration";
import { contributeGithubPullRequestMerges } from "../plugins/github/githubPullRequestMergeIntegration";
import type { ForgePullRequestSwitchPort } from "../code/forgePullRequestPorts";
import { ForgeAdapterRegistry } from "../forges/forgeAdapterRegistry";
import { createForgeRouter } from "../forges/forgeRouter";
import { createGithubForgeBridge } from "../forges/githubForgeBridge";
import { contributeGithubActivity } from "../plugins/github/githubActivityIntegration";
import { IntegrationCredentialOperations } from "../integration/integrationCredentialOperations";
import {
  createIntegrationHostPort,
  integrationActivitySourceSlot,
  integrationSourceSlot,
} from "../integration/integrationHostPort";
import { createGhCommandPort, type GhCommandPort } from "../code/ghPullRequestPort";
import { createLinearIntegrationService } from "../integration/integrationService";
import { createIntegrationRouteHandler } from "../integrationRoutes";
import { makeCredentialBrokerClient } from "../providers/credentialBrokerClient";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { createSafeNetworkRouteHandler } from "../network/safeNetworkRoutes";
import { wireRuntimeNetwork } from "./runtimeNetwork";
import { CacheStatsProjection } from "../cacheStatsProjection";
import { GistConnection } from "../canvas/gistExportTarget";
import type { RecordExternalContentIngestionInput } from "../context/externalContentIngestionStore";
import { AgentMessageProjection } from "../agentMessage/agentMessageProjection";
import { AgentMessageBodyStore } from "../agentMessage/agentMessageBodyStore";
import {
  type AgentMessageEndpointResolver,
  AgentMessageService,
} from "../agentMessage/agentMessageService";
import { SiblingThreadsService } from "../siblingThreads/siblingThreadTools";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";
import {
  materializeHarnessToolNetwork,
  resolveDefaultThreadEgressPolicy,
} from "../process/threadEgressPolicy";
import {
  toolEgressLaunchTaintReference,
  ToolEgressRules,
} from "../harness/nativeHarnessEgressRules";
import { isNativeHarnessDriverKind, workThreadAccessOf } from "@octant/domain";
import type { ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { AgentRunsWiring } from "./agentRuns";
import type { FoundationsWiring } from "./foundations";
import type { HarnessStateWiring } from "./harnessState";
import type { SafeNetworkStore } from "../network/safeNetworkStore";
import {
  createShieldRuntimeNetworkReviewer,
  shieldAllowsNetwork,
} from "../shield/shieldNetworkReview";
import { threadOfActiveSession } from "../code/codeOperationRuntime";

export type IntegrationsDependencies = Pick<ServerStart, "options" | "persistence"> &
  Pick<AuthorityWiring, "windowAuthorityStore" | "codeActiveTurns"> &
  Pick<
    AgentRunsWiring,
    "externalContentIngestionStore" | "managedWorktreeReceipts" | "managedWorktreeSetReceipts"
  > &
  Pick<FoundationsWiring, "codeRepository" | "externalLinkedWorktrees" | "workThreadProjection"> &
  Pick<HarnessStateWiring, "shieldHolder">;

export function wireIntegrations(deps: IntegrationsDependencies) {
  const {
    codeActiveTurns,
    codeRepository,
    externalContentIngestionStore,
    externalLinkedWorktrees,
    managedWorktreeReceipts,
    managedWorktreeSetReceipts,
    options,
    persistence,
    shieldHolder,
    windowAuthorityStore,
    workThreadProjection,
  } = deps;
  return Effect.gen(function* () {
    const githubAuthenticationPort =
      options.githubAuthenticationPort ??
      new GhAuthenticationPort(
        options.ghExecutable === undefined ? {} : { ghExecutable: options.ghExecutable },
      );
    const githubCataloguePort = new GhRepositoryCataloguePort(
      options.ghExecutable === undefined ? {} : { ghExecutable: options.ghExecutable },
    );
    // The gist export destination's GitHub state. It is read on demand when an
    // export lists or prepares destinations, never at startup; see
    // `GistConnection`.
    const gistConnection = new GistConnection((signal) => githubCapabilityService.snapshot(signal));
    // Areas that hold GitHub pull-request data register here, so a sign-in that
    // can no longer read pull requests reaches them without this area holding
    // them.
    const pullRequestsUnreadableListeners: Array<() => void> = [];
    const onGithubPullRequestsUnreadable = (listener: () => void): void => {
      pullRequestsUnreadableListeners.push(listener);
    };
    const githubCapabilityService = new GithubCapabilityService(githubAuthenticationPort, {
      probes: githubCataloguePort,
      onAuthenticationChanged: (snapshot) => {
        gistConnection.changed(snapshot);
        const readable = snapshot.capabilities.some(
          (capability) => capability.kind === "pull-requests-read" && capability.available,
        );
        if (!readable) for (const listener of pullRequestsUnreadableListeners) listener();
      },
    });
    // The Enterprise hosts a Project's remote may connect on, read from the
    // person's `gh` profiles; recognised GitHub hosts connect without it.
    const githubAdmittedHosts = new GithubAdmittedHosts({
      profiles: (signal) => githubCapabilityService.profiles(signal),
    });
    // One reading for every cache this host keeps, so the usage dashboard can
    // report them together and a failing external cache paces itself.
    const cacheStats = new CacheStatsProjection();
    const githubExtensionSnapshot = {
      read: (): Pick<ExtensionSnapshot, "packages"> => ({ packages: [] }),
    };
    const githubIntegrationIsEffective = () =>
      isGithubIntegrationEffective(githubExtensionSnapshot.read());
    const linearIntegrationIsEffective = () =>
      isLinearIntegrationEffective(githubExtensionSnapshot.read());
    const githubCommand =
      options.ghExecutable === undefined
        ? undefined
        : createGhCommandPort({ ghPath: options.ghExecutable });
    const projectGithubAccounts = new ProjectGithubAccounts(githubCapabilityService, githubCommand);
    const githubCatalogueService = new GithubCatalogueService({
      port: githubCataloguePort,
      snapshot: (signal) => githubCapabilityService.snapshot(signal),
      resolveProfile: (ref, signal) => githubCapabilityService.resolveReadyProfile(ref, signal),
      resolveProjectProfile: (ref, signal) => projectGithubAccounts.storedProfile(ref, signal),
      hostProfile: (host, signal) => githubCapabilityService.activeProfileOn(host, signal),
      cacheStats,
      isEffective: githubIntegrationIsEffective,
    });
    // Harness tool egress rules, proposals, and launch records. Recovery runs
    // here, before any route admits a turn: a launch the last run never
    // summarized is marked incomplete, and every launch whose bytes taint its
    // thread marks it now.
    // Safe networks are composed with the runtime network below, from these
    // rules; commands read them only while Network limits are on.
    let safeNetworksForCommands: Pick<SafeNetworkStore, "limitsOn" | "placesFor"> | undefined;
    const limitsOn = () => safeNetworksForCommands?.limitsOn() === true;
    const projectRootOf = (projectId: string): string | undefined => {
      try {
        const project = persistence.readProject(decodeProjectId(projectId));
        return project === undefined || project.type === "chat"
          ? undefined
          : project.binding.canonicalRoot;
      } catch {
        return undefined;
      }
    };
    const toolEgressRules = new ToolEgressRules({
      journal: persistence.journal,
      readThread: (threadId) => {
        try {
          const harnessCommandsProxied = (
            providerInstanceId: Parameters<typeof persistence.readProviderInstance>[0],
            executionPolicy: Parameters<
              typeof resolveDefaultThreadEgressPolicy
            >[0]["executionPolicy"],
            mode: "work" | "code",
            fullAccessSandbox?: boolean,
          ) => {
            const instance = persistence.readProviderInstance(providerInstanceId);
            return (
              (process.platform === "darwin" || process.platform === "linux") &&
              instance !== undefined &&
              isNativeHarnessDriverKind(instance.driverKind) &&
              materializeHarnessToolNetwork(
                resolveDefaultThreadEgressPolicy({ mode, executionPolicy, fullAccessSandbox }),
              ) === "proxied"
            );
          };
          const thread = persistence.readCodeThread(decodeCodeThreadId(threadId));
          if (thread !== undefined) {
            return {
              projectId: String(thread.projectId),
              // Mirrors the harness composition: a harness thread's commands on
              // macOS and Linux run on the network its posture resolves now.
              commandsProxied: harnessCommandsProxied(
                thread.providerInstanceId,
                thread.executionPolicy,
                "code",
                thread.fullAccessSandbox,
              ),
            };
          }
          // Work and Code share the shell at the thread's level, so a Work
          // thread's commands follow the same rules at its stored level.
          const work = workThreadProjection.read(decodeWorkThreadId(threadId));
          if (work === undefined) return undefined;
          return {
            projectId: String(work.projectId),
            commandsProxied: harnessCommandsProxied(
              work.providerInstanceId,
              workThreadAccessOf(work.access).executionPolicy,
              "work",
              work.fullAccessSandbox,
            ),
          };
        } catch {
          return undefined;
        }
      },
      readThreadTaint: (threadId) =>
        readThreadExternalContentTaint(persistence.connection, threadId).externalContentIngested,
      recordLaunchTaint: ({ threadId, launchId }) => {
        const marked = externalContentIngestionStore.record({
          threadId,
          provenance: { origin: "external-content", sourceLabel: "tool-egress" },
          contentReference: toolEgressLaunchTaintReference(launchId),
          correlationId: launchId,
          authorized: true,
        });
        return marked.kind === "recorded" || marked.kind === "already-recorded"
          ? "recorded"
          : "unavailable";
      },
      hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
      personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      places: (projectId) =>
        limitsOn() ? (safeNetworksForCommands?.placesFor(projectId) ?? []) : [],
      // Octant Shield answers a command's unlisted host on a thread it
      // reviews, behind the same switch; its allowance is one `call` rule.
      reviewNetwork: async ({ threadId, host, port }) => {
        if (!limitsOn()) return false;
        const projectId = toolEgressRules.threadProject(threadId);
        const boundRoot = projectId === undefined ? undefined : projectRootOf(projectId);
        if (boundRoot === undefined) return false;
        const review = await shieldAllowsNetwork(shieldHolder.port, {
          threadId,
          host,
          port,
          via: "command",
          boundRoot,
        });
        return review.allowed;
      },
    });
    toolEgressRules.recover();
    const unsubscribeToolEgressRules = persistence.journal.subscribeCommitted((append) => {
      for (const event of append.events) {
        if (event.aggregateType === THREAD_EXTERNAL_CONTENT_AGGREGATE) {
          // A thread tainted mid-launch stops its standing rules at once.
          toolEgressRules.recheck();
        } else if (event.eventName === THREAD_RETENTION_EVENT_NAMES.threadPurged) {
          const purged = event.payload as { readonly threadId?: unknown };
          if (typeof purged.threadId === "string") toolEgressRules.forgetThread(purged.threadId);
        }
      }
    });
    yield* Effect.addFinalizer(() => Effect.sync(unsubscribeToolEgressRules));
    const { projectExists, providerRuntimeNetwork, safeNetworkStore } = wireRuntimeNetwork({
      persistence,
      externalLinkedWorktrees,
      toolEgressRules,
      reviewer: createShieldRuntimeNetworkReviewer({
        shield: () => shieldHolder.port,
        threadOfSession: (sessionId) => threadOfActiveSession(codeActiveTurns, sessionId),
      }),
      // A launch's thread is the one it names, or the one whose running turn
      // holds its session; a launch neither names (a probe) has no thread.
      threadTainted: ({ threadId, sessionId }) => {
        const thread =
          threadId ??
          (sessionId === undefined ? undefined : threadOfActiveSession(codeActiveTurns, sessionId));
        return (
          thread !== undefined &&
          readThreadExternalContentTaint(persistence.connection, thread).externalContentIngested
        );
      },
    });
    safeNetworksForCommands = safeNetworkStore;
    // Settings › Permissions › Safe networks; only a local window changes a list.
    const safeNetworkRoutes = createSafeNetworkRouteHandler({
      windowAuthorityStore,
      store: safeNetworkStore,
      network: providerRuntimeNetwork,
      projectExists,
    });
    // Where a mention or a Side Chat reads its source's mark and marks the
    // thread reading that source's transcript.
    const threadOutsideContentMarks = {
      record: (input: RecordExternalContentIngestionInput) =>
        externalContentIngestionStore.record(input),
      isMarked: (threadId: string) =>
        readThreadExternalContentTaint(persistence.connection, threadId).externalContentIngested,
    };
    // Agent-to-agent messaging: the host owns admission,
    // clamping, journaling, and delivery. The endpoint resolver is composed
    // lazily from the thread authorities declared later in this startup; a
    // send runs only inside a live turn, well after they exist.
    const agentMessageProjection = new AgentMessageProjection();
    const agentMessageBodyStore = new AgentMessageBodyStore(
      join(persistence.dataDirectory, "agent-messages"),
    );
    // Only a real thread is addressable. A child run has no turn that would
    // carry a message, so its id resolves to nothing and refuses like any
    // other unreachable one.
    const resolveAgentMessageEndpoint: AgentMessageEndpointResolver = (threadId) => {
      const chat = persistence.readChatThread(threadId as never);
      if (chat !== undefined) {
        if (chat.toolsOff === true) return undefined;
        return {
          mode: "chat",
          projectId: chat.projectId === undefined ? undefined : String(chat.projectId),
          terminal: chat.lifecycle !== "active",
        };
      }
      const code = persistence.readCodeThread(threadId as never);
      if (code !== undefined) {
        const projectConversation =
          code.coordinator === true &&
          projectConversationId(persistence.journal, code.projectId) === code.id;
        return {
          mode: "code",
          projectId: String(code.projectId),
          ...(projectConversation ? { projectConversation: true } : {}),
          ...(code.coordinatorThreadId === undefined
            ? {}
            : { coordinatorThreadId: code.coordinatorThreadId }),
          terminal:
            code.lifecycle !== "active" ||
            (projectConversation &&
              persistence.readProject(code.projectId)?.lifecycle !== "active"),
        };
      }
      const work = workThreadProjection.list().find((thread) => String(thread.id) === threadId);
      if (work !== undefined) {
        return {
          mode: "work",
          projectId: String(work.projectId),
          terminal: work.lifecycle !== "active",
        };
      }
      return undefined;
    };
    const agentMessageService = new AgentMessageService({
      journal: persistence.journal,
      connection: persistence.connection,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
      projection: agentMessageProjection,
      bodyStore: agentMessageBodyStore,
      resolveEndpoint: resolveAgentMessageEndpoint,
      recordExternalContentIngestion: (input) => externalContentIngestionStore.record(input),
      // The admitting principal on a local host is the host user, whose Open
      // scope covers every mode. A remote window's narrower Open scope is a
      // federation concern and stays out of this seam.
      openModes: ["chat", "work", "code"],
    });
    // The threads tool's host side for its reads. It appends only to the reader's
    // own records: its outside-content mark and its observation stream.
    const siblingThreadsService = new SiblingThreadsService({
      journal: persistence.journal,
      connection: persistence.connection,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
      recordExternalContentIngestion: (input) => externalContentIngestionStore.record(input),
    });
    const projectProfile = (id: ProjectId) => {
      const project = persistence.readProject(id);
      return project?.type === "code" ? project.githubProfile : undefined;
    };
    const projectGithubSnapshot = async (signal: AbortSignal, profile?: GithubProfileRef) => {
      if (!profile) return githubCapabilityService.snapshot(signal);
      // Enterprise capabilities are checked against that host's own repository.
      if (profile.host !== "github.com") return classifyGithubAuthentication({ accounts: [] });
      return projectGithubAccounts.snapshot(profile, signal, (inheritedEnvironment) => {
        const config = {
          ...(options.ghExecutable && { ghExecutable: options.ghExecutable }),
          inheritedEnvironment,
        };
        return new GithubCapabilityService(new GhAuthenticationPort(config), {
          probes: new GhRepositoryCataloguePort(config),
        }).snapshot(signal);
      });
    };
    const githubReadToolService = new GithubReadToolService({
      catalogue: githubCatalogueService,
      projectProfile,
      snapshot: projectGithubSnapshot,
      ingestion: externalContentIngestionStore,
      isEffective: githubIntegrationIsEffective,
    });
    const githubIssueContextService = new GithubIssueContextService({
      catalogue: githubCatalogueService,
      projectProfile: (id) => projectProfile(decodeProjectId(id)),
      snapshot: projectGithubSnapshot,
      ingestion: externalContentIngestionStore,
      uuid: randomUUID,
      isEffective: githubIntegrationIsEffective,
    });
    const githubRoutes = createGithubRouteHandler({
      windowAuthorityStore,
      service: githubCapabilityService,
      catalogue: githubCatalogueService,
      isEffective: githubIntegrationIsEffective,
    });
    // The bundled GitHub integration contributes its read-only activity
    // source through the host port's registration slot. The host keeps the
    // window's repository scope and repository selection; the source only
    // answers account and per-repository record requests, and disabling the
    // integration removes it from lookup before any observation. The adapter
    // is created once; its registration is released with the server.
    const githubActivitySlot = integrationActivitySourceSlot(githubIntegrationIsEffective);
    const mergeSource = integrationSourceSlot<IntegrationPullRequestMergeSource>(
      githubIntegrationIsEffective,
    );
    const githubActivityPort =
      githubCommand === undefined
        ? undefined
        : new GhHomeActivityPort({
            command: githubCommand,
            isEffective: githubIntegrationIsEffective,
          });
    // Every pull-request call goes through the forge router, which answers
    // each one with the single forge that claims its host. GitHub is the
    // host-private bridge over `gh`; it is not gated by the GitHub plugin
    // switch. Forge plugins register their adapters here.
    const forgeAdapters = new ForgeAdapterRegistry();
    const githubForgeBridge = createGithubForgeBridge({
      projects: {
        accounts: projectGithubAccounts,
        threadProject: (id) => persistence.readCodeThread(id)?.projectId,
        profile: projectProfile,
      },
      ...(githubCommand === undefined ? {} : { command: githubCommand }),
      admittedHosts: () => githubAdmittedHosts.current(),
      admittedHostsRead: () => githubAdmittedHosts.firstRead(),
    });
    // GitLab is a bundled forge plugin. The host reads the person's glab
    // login for each of its calls and attaches it; the plugin never sees it.
    const gitlabIntegrationIsEffective = () =>
      isGitlabIntegrationEffective(githubExtensionSnapshot.read());
    const gitlabRemotes = new GitObservationPort();
    const gitlabForgeHost = createGitlabForgeHost({
      registry: forgeAdapters,
      isEffective: gitlabIntegrationIsEffective,
      otherForgeClaims: (host) => githubForgeBridge.claims(host),
      otherForgeHostsSettled: () => githubAdmittedHosts.firstRead(),
      projectRemotes: async (signal) => {
        const urls: string[] = [];
        for (const project of persistence.readProjects({ type: "code", lifecycle: "active" })) {
          if (project.type !== "code" || project.binding === undefined) continue;
          const remotes = await gitlabRemotes.observeRemotes(project.binding.canonicalRoot, signal);
          for (const remote of remotes ?? []) urls.push(remote.fetchUrl, remote.pushUrl);
        }
        return urls;
      },
      dataDirectory: persistence.dataDirectory,
      environment: process.env,
      platform: process.platform,
    });
    const forgeRouter = createForgeRouter({
      github: githubForgeBridge,
      adapters: () => forgeAdapters.entries(),
      ...gitlabForgeHost.router,
    });
    // GitLab's merge requests on the Pull requests views: the Projects' GitLab
    // projects, resolved by the GitLab host, read through the router.
    const gitlabMergeRequestReads: GitlabMergeRequestReads = {
      isEffective: gitlabIntegrationIsEffective,
      remoteRepository: (remote, signal) => gitlabForgeHost.remoteRepository(remote, signal),
      summary: forgeRouter.forgeWrites.summary,
      listActive: (request, signal) => forgeRouter.pullRequests.listActive(request, signal),
      observeReviewByIdentity: (request, signal) =>
        forgeRouter.pullRequests.observeReviewByIdentity(request, signal),
    };
    const gitlabRoutes = createGitlabRouteHandler({
      service: gitlabForgeHost.settings,
      windowAuthorityStore,
      isEffective: gitlabIntegrationIsEffective,
    });
    const forgeAccounts: ForgeAccountSources = {
      github: {
        isEffective: githubIntegrationIsEffective,
        profiles: (signal) => githubCapabilityService.profiles(signal),
      },
      gitlab: {
        isEffective: gitlabIntegrationIsEffective,
        snapshot: (signal) => gitlabForgeHost.settings.snapshot(signal),
      },
    };
    const mergePort: ForgePullRequestSwitchPort | undefined = forgeRouter.githubAvailable
      ? forgeRouter.switches
      : undefined;
    const githubHost = createIntegrationHostPort({
      registerActivitySource: githubActivitySlot.registerActivitySource,
      registerPullRequestMergeSource: mergeSource.register,
    });
    const githubMergeRegistration = contributeGithubPullRequestMerges(githubHost, {
      effective: githubIntegrationIsEffective,
      observe:
        mergePort === undefined
          ? undefined
          : ({ projectId, host, owner, name, number, signal }) =>
              mergePort.readPullRequestMerge(
                {
                  ...(projectId && { projectId }),
                  host: host ?? "github.com",
                  owner,
                  name,
                  number,
                },
                signal,
              ),
    });
    const githubActivityRegistration = contributeGithubActivity(githubHost, {
      capabilitySnapshot: (signal) => githubCapabilityService.snapshot(signal),
      effective: githubIntegrationIsEffective,
      observe: githubActivityPort?.observe.bind(githubActivityPort),
      hostProfile: (host, signal) => githubCapabilityService.activeProfileOn(host, signal),
      readyProfile: (host, signal) =>
        githubCapabilityService.activeProfileOn(host, signal, { readyOnly: true }),
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (githubMergeRegistration?.kind === "registered") githubMergeRegistration.release();
        if (gitlabForgeHost.registration?.kind === "registered") {
          gitlabForgeHost.registration.release();
        }
        if (githubActivityRegistration?.kind === "registered") {
          githubActivityRegistration.release();
        }
      }),
    );
    const integrationVault =
      options.integrationSecretVault ??
      (options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
        ? createUnavailableSecretVault()
        : createBrokerSecretVault(
            makeCredentialBrokerClient({
              url: options.credentialBrokerUrl,
              token: options.credentialBrokerToken,
            }),
          ));
    const azureOperations = new IntegrationCredentialOperations();
    const azureRuntime = createAzureIntegration(
      createIntegrationHostPort({
        registerCredentialOperation: (operation) => azureOperations.register(operation),
      }),
    );
    yield* Effect.addFinalizer(() => Effect.promise(() => azureRuntime.close()));
    const linearRedirectUri =
      options.linearOAuthRedirectUri ?? "http://127.0.0.1:52693/oauth/linear/callback";
    const linearConnectionStore = createFileConnectionStore(
      join(persistence.dataDirectory, "integrations", "linear-connection.json"),
    );
    const linearAccountIndexStore = createFileLinearAccountIndexStore(
      join(persistence.dataDirectory, "integrations", "linear-accounts.json"),
    );
    const integrationService = createLinearIntegrationService({
      vault: integrationVault,
      connectionStore: linearConnectionStore,
      accountIndexStore: linearAccountIndexStore,
      config: {
        redirectUri: linearRedirectUri,
        ...(options.linearOAuthClientId === undefined
          ? {}
          : { clientId: options.linearOAuthClientId }),
      },
      isEffective: linearIntegrationIsEffective,
    });
    // Whether Linear is switched on and at least one connection is stored,
    // read from memory: a navigation read asks it for every row and must never
    // reach Linear to answer.
    const linearConnected = () => integrationService.hasConnectedAccount?.("linear") === true;
    const linearIssueContextService = new LinearIssueContextService({
      reader: {
        snapshot: (signal, accountRef) => integrationService.snapshot("linear", signal, accountRef),
        executeGetIssue: async (id, signal, accountRef) =>
          integrationService.executeOperation(
            "linear",
            {
              kind: "operation",
              operationId: LINEAR_ISSUE_GET_OPERATION,
              input: { id },
              ...(accountRef === undefined ? {} : { accountRef }),
            },
            signal,
          ),
      },
      ingestion: externalContentIngestionStore,
      uuid: randomUUID,
      isEffective: linearIntegrationIsEffective,
    });
    const linearReadToolService = new LinearReadToolService({
      reader: {
        snapshot: (signal, accountRef) => integrationService.snapshot("linear", signal, accountRef),
        executeOperation: (operationId, input, signal, accountRef) =>
          integrationService.executeOperation(
            "linear",
            {
              kind: "operation",
              operationId,
              input,
              ...(accountRef === undefined ? {} : { accountRef }),
            },
            signal,
          ),
      },
      ingestion: externalContentIngestionStore,
      uuid: randomUUID,
    });
    // The issues a thread is linked to, and the tracker writes made for them.
    // Linear is reached only through its plugin's operations and GitHub only
    // through the host's `gh` issue port; neither holds a credential here.
    const runLinearOperation: LinearOperationRunner = (operationId, input, signal, accountRef) =>
      linearIntegrationIsEffective()
        ? integrationService.executeOperation(
            "linear",
            {
              kind: "operation",
              operationId,
              input,
              ...(accountRef === undefined ? {} : { accountRef }),
            },
            signal,
          )
        : Promise.resolve({ kind: "refused", reason: "Connect Linear to authorize this host." });
    const linearAccountForThread = (threadId: string): string | undefined => {
      try {
        const thread = persistence.readCodeThread(decodeCodeThreadId(threadId));
        if (thread === undefined) return undefined;
        const project = persistence.readProject(thread.projectId);
        return project?.type === "code" ? project.linearTarget?.accountRef : undefined;
      } catch {
        return undefined;
      }
    };
    const threadLinkedIssueStore = new ThreadLinkedIssueStore({
      journal: persistence.journal,
      connection: persistence.connection,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    const trackerPort = (command?: GhCommandPort) =>
      createTrackerIssuePort({
        linear: runLinearOperation,
        github: command && new GhIssueWritePort({ command }),
        githubIsEffective: githubIntegrationIsEffective,
      });
    const defaultTracker = trackerPort(githubCommand);
    const linkedIssues = {
      store: threadLinkedIssueStore,
      writes: new TrackerIssueWrites({
        store: threadLinkedIssueStore,
        linearAccountForThread,
        port: defaultTracker,
        githubPort: (threadId, host = "github.com") => {
          const thread = persistence.readCodeThread(decodeCodeThreadId(threadId));
          if (!thread || !githubCommand) return trackerPort();
          const readProfile = () => projectProfile(thread.projectId);
          const profile = readProfile();
          if (profile && profile.host !== host) return trackerPort();
          return trackerPort(projectGithubAccounts.commandFor(profile, readProfile));
        },
      }),
      resolveLinear: (identifier: string, signal: AbortSignal, accountRef?: string) =>
        resolveLinearIdentifier(runLinearOperation, identifier, signal, accountRef),
    };
    // The person's own answers to an issue. The account is the one its pages are
    // read with, so what they may do is what they were shown.
    const issueActionRoutes = createIssueActionRouteHandler({
      windowAuthorityStore,
      service: new IssueActionService({
        ports: {
          github: new GhPersonIssuePort({
            command: githubCommand ?? { run: () => Promise.reject(new Error("gh is missing")) },
          }),
          linear: new LinearPersonIssuePort(runLinearOperation),
        },
        githubIsConnected: () => githubCommand !== undefined && githubIntegrationIsEffective(),
        journal: persistence.journal,
        forgetGithubIssues: (repository) => githubCatalogueService.forgetIssues(repository),
        uuid: randomUUID,
        clock: () => new Date().toISOString(),
      }),
    });
    // The person's own command-line homes, where those tools keep sessions.
    const claudeHome = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
    const codexHome = process.env.CODEX_HOME ?? join(homedir(), ".codex");
    const terminalSessionImports = new TerminalSessionImports({
      journal: persistence.journal,
      roots: () => ({
        claudeProjects: join(claudeHome, "projects"),
        codexSessions: join(codexHome, "sessions"),
        codexSessionIndex: join(codexHome, "session_index.jsonl"),
      }),
      eligibleFolders: (folder, projectId) =>
        eligibleTerminalSessionFolders({
          project: projectId === undefined ? undefined : persistence.readProject(projectId),
          projectFolder: folder,
          threads: persistence.readCodeThreads(),
          readCheckout: (threadId) => persistence.readCodeThreadView(threadId)?.checkout,
          loadReceipt: (receiptId) => managedWorktreeReceipts.load(receiptId),
          loadManagedSetForThread: (threadId) =>
            managedWorktreeSetReceipts.loadSetForThread(threadId),
          loadExternalLinkedWorktree: (checkoutId) => externalLinkedWorktrees.load(checkoutId),
          observeRepository: (repositoryRoot, signal) =>
            codeRepository.observe(repositoryRoot, signal),
        }),
      clock: () => new Date().toISOString(),
      uuid: randomUUID,
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    const personalHistory = personalMoveHistory(persistence);
    // Replay-only delivery for moved conversations or handover notes journaled
    // before thread moves were retired and still waiting on their first turn.
    const historicalMovedThreadHistory = new HistoricalMovedThreadHistory({
      journal: persistence.journal,
      clock: () => new Date().toISOString(),
      uuid: randomUUID,
      actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    const terminalSessionRoutes = createTerminalSessionRouteHandler({
      windowAuthorityStore,
      imports: terminalSessionImports,
      readProject: (projectId) => persistence.readProject(projectId),
      ...(options.allowedRendererHttpOrigin === undefined
        ? {}
        : { allowedRendererHttpOrigin: options.allowedRendererHttpOrigin }),
    });
    // A thread starts from at most one outside source: an issue, a terminal
    // session, or a pending historical moved-thread handoff. Its first
    // admitted turn carries it.
    const peekCreateFromIssueFramed = (threadId: string) =>
      githubIssueContextService.peekFramedForFirstTurn(threadId) ??
      linearIssueContextService.peekFramedForFirstTurn(threadId) ??
      terminalSessionImports.peekFramedForFirstTurn(threadId) ??
      personalHistory.peek(threadId) ??
      historicalMovedThreadHistory.peekFramedForFirstTurn(threadId);
    const consumeCreateFromIssueFramed = (threadId: string) => {
      githubIssueContextService.consumeFramedForFirstTurn(threadId);
      linearIssueContextService.consumeFramedForFirstTurn(threadId);
      terminalSessionImports.consumeFramedForFirstTurn(threadId);
      personalHistory.consume(threadId);
      historicalMovedThreadHistory.consumeFramedForFirstTurn(threadId);
    };
    const integrationRoutes = createIntegrationRouteHandler({
      windowAuthorityStore,
      service: integrationService,
      isEffective: (slug) => slug !== "linear" || linearIntegrationIsEffective(),
    });
    // What the composer's `#` list searches: the person's own reads through the
    // connections this host already holds. Without one, nothing is asked.
    const trackerMentionTrackers = {
      github: githubTrackerSource({
        catalogue: githubCatalogueService,
        connected: githubIntegrationIsEffective,
      }),
      linear: linearTrackerSource({ run: runLinearOperation, connected: linearConnected }),
    };
    return {
      agentMessageProjection,
      agentMessageService,
      cacheStats,
      consumeCreateFromIssueFramed,
      gistConnection,
      forgeAccounts,
      forgeRouter,
      gitlabMergeRequestReads,
      githubAdmittedHosts,
      githubAuthenticationPort,
      projectGithubAccounts,
      githubCapabilityService,
      githubCataloguePort,
      githubExtensionSnapshot,
      githubIntegrationIsEffective,
      githubIssueContextService,
      githubReadToolService,
      githubRoutes,
      issueActionRoutes,
      gitlabRoutes,
      integrationRoutes,
      credentialOperations: () => [
        ...(integrationService.credentialOperations?.() ?? []),
        ...(isFirstPartyIntegrationEffective(
          githubExtensionSnapshot.read(),
          "azure-arm-integration",
          { missingRow: "effective" },
        )
          ? azureOperations.list()
          : []),
      ],
      linearConnected,
      linearIssueContextService,
      linearReadToolService,
      linkedIssues,
      linearRoutineEventSources: linearRoutineEventSources(
        integrationService,
        linearIntegrationIsEffective,
      ),
      onGithubPullRequestsUnreadable,
      peekCreateFromIssueFramed,
      repositoryActivitySource: githubActivitySlot.current,
      pullRequestMergeSource: mergeSource.current,
      siblingThreadsService,
      terminalSessionImports,
      terminalSessionRoutes,
      threadOutsideContentMarks,
      toolEgressRules,
      trackerMentionTrackers,
      providerRuntimeNetwork,
      safeNetworkRoutes,
      safeNetworkStore,
    };
  });
}

export type IntegrationsWiring = Effect.Success<ReturnType<typeof wireIntegrations>>;

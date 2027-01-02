import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { THREAD_STREAM_BY_ROUTE } from "@octant/contracts/thread-route";
import { hasThreadFolder } from "@octant/domain/thread-policy";
import { projectGithubLaunch, ProjectGithubLoginUnavailable } from "../github/projectGithubLaunch";
import type { ProjectGithubAccounts } from "../github/projectGithubAccounts";
import { readToolEnabledTextView } from "../folderless/folderlessToolAuthority";
import { createRepoLessonModel } from "../lessons/repoLessonModel";
import type { TurnsAnsweredElsewhere } from "../automation/turnsAnsweredElsewhere";
import type { ThreadSecretService } from "../threadSecrets/threadSecretService";
import { configureSandboxNetworkSnapshot } from "../process/sandboxRuntimePolicy";
import { listServerProjectListeners } from "../serverProjects/serverProjectListeners";
import { proxiedLaunchEnvironment } from "../process/proxiedNetworkEgress";
import { activeSandboxPolicy, configureSandboxToolNetwork } from "../process/sandboxRuntimePolicy";
import { RemoteSetupChecks } from "../serverProjects/remoteSetupChecks";
import { createRemoteSetupCheckRoutes } from "../serverProjects/remoteSetupCheckRoutes";
import { ServerPreviewTunnels } from "../serverProjects/serverPreviewTunnel";
import { createServerPreviewTunnelRoutes } from "../serverProjects/serverPreviewTunnelRoutes";
import { readOwnedProcessReceipts } from "../process/nodeOwnedProcessReceipt";
import { createCommandCredentialPreparation } from "../secretStores/commandCredentialPreparation";
import { serverWorkProjectOf } from "../serverProjects/serverFolderThreads";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { realpath, stat as statFromDisk } from "node:fs/promises";
import { join } from "node:path";
import { withApprovalAnswers } from "../harness/nativeHarnessApprovals";
import { queueSteeringWhereDelivered, withSteerable } from "../harness/nativeHarnessSteerability";
import { createHostShield, shieldRoutesApprovals } from "../shield/hostShield";
import {
  chosenAutoReviewer,
  hostSandboxRefusal,
  defaultFullAccessSandboxFor,
} from "@octant/domain/guardrail-policy";
import { codeProjectAgentsMayMerge } from "@octant/domain/project-policy";
import { readsSecretsThenEgress } from "@octant/domain/shield-judge-policy";
import { createAutomaticModelAccountCheck } from "../automaticModels/automaticModelAccount";
import {
  createThreadTitleGenerator,
  threadTitleSubscriptionCredentials,
} from "../automaticModels/threadTitle";
import {
  codeLastMessageAt,
  codePersonMessages,
  createPersonMemorySweep,
  newestTurnUpdate,
  workLastMessageAt,
  workPersonMessages,
} from "../personMemory/personMemoryWiring";
import { createDecisionReviewModelPort } from "../turnDecisions/decisionReviewWiring";
import { isProtectedSecretPath } from "../process/secretGuard";
import { recordShieldReviewUsage, recordOneShotUsage } from "../shield/shieldUsageLedger";
import { createRuntimeForgeChangeObserver } from "../shield/runtimeForgeChanges";
import {
  AggregateId,
  type ThreadWithCheckout,
  decodeThreadId,
  decodeProjectId,
  decodeNativeHarnessTurnId,
  LOCAL_HOST_ID,
  type ThreadRoute,
  PROMPT_PREDICTION_REQUEST_SHAPE,
  PROMPT_PREDICTION_USAGE_AGGREGATE_TYPE,
  isAcpAgentKind,
  personalSignInRefusals,
  type ProviderInstanceId,
  ToolEgressLaunchId,
  type ProviderRuntimeEvent,
} from "@octant/contracts";
import { Schema } from "effect";
import type { PersistenceService } from "../persistence/persistenceService";
import { ResearchRouter } from "../folderless/research/researchRouter";
import { WebSearchSettingsService } from "../webSearch/webSearchSettingsService";
import {
  makeCloudMachineCredentialBrokerClient,
  makeWebSearchCredentialBrokerClient,
} from "../providers/credentialBrokerClient";
import { ThreadWorkService } from "../folderless/threadWorkService";
import {
  checkoutTurnAutoApproveReader,
  checkoutTurnExecutionPolicyReader,
} from "../checkout/checkoutTurnExecutionPolicy";
import { RepositoryTestProcessPort } from "../checkout/repositoryTestProcessPort";
import { nativeHarnessRecoveryBlockers } from "../harness/nativeHarnessRecovery";
import { newestFolderlessAttemptSession } from "../harness/nativeHarnessJournalLookup";
import {
  readShieldWatcherLabels,
  readThreadExternalContentTaint,
} from "../context/externalContentTaintProjection";
import { createNativeHarnessAuthority } from "../harness/nativeHarnessAuthority";
import {
  createNativeHarnessComposition,
  type HarnessEgressScope,
  type NativeHarnessCompositionOptions,
} from "../harness/nativeHarnessComposition";
import { createNativeHarnessSecondOpinionPort } from "../harness/nativeHarnessSecondOpinion";
import {
  createNativeHarnessShell,
  type NativeHarnessShellOptions,
} from "../harness/nativeHarnessShell";
import {
  resolveCodeCheckoutRoot,
  resolveCodeCheckoutRootPathSync,
} from "../checkout/codeCheckoutRootResolver";
import { managedThreadFolder } from "../checkout/managedCheckoutThreadCreation";
import { createScriptedWorkflowCommandPort } from "../scriptedWorkflows/scriptedWorkflowCommandPort";
import {
  createWindowsFullAccessShellPort,
  windowsScriptFileName,
  windowsScriptText,
} from "../harness/windowsFullAccessShell";
import { terminalShellFor } from "../checkout/terminalShell";
import { createNativeHarnessRoutingRouteHandler } from "../harness/nativeHarnessRoutingRoutes";
import { createHostImageDescriber, modelLabelOf, windowSeesProject } from "./imageDescriber";
import { createHostWorktreeBranchSuggester } from "./worktreeBranchSuggester";
import {
  createFollowUp,
  type FollowUpCreationDependencies,
} from "../followUps/followUpSuggestionCreation";
import {
  createFollowUpSuggestionRouteHandler,
  type FollowUpSuggestionActionDependencies,
} from "../followUps/followUpSuggestionRoutes";
import {
  createSideTaskRouteHandler,
  type SideTaskRouteDependencies,
} from "../sideTasks/sideTaskRoutes";
import { createFinishedReceiptRouteHandler } from "../finishedReceipts/finishedReceiptRoutes";
import type { SideTaskStartDependencies, SideTaskTurnInput } from "../sideTasks/sideTaskStart";
import { createSideTaskReportDetection } from "../sideTasks/sideTaskReports";
import {
  createNativeHarnessSessionRouteHandler,
  type NativeHarnessSessionRouteDependencies,
} from "../harness/nativeHarnessSessionRoutes";
import { createNativeHarnessEgressRouteHandler } from "../harness/nativeHarnessEgressRoutes";
import {
  NativeHarnessTurnObserver,
  type NativeHarnessTurnAdmission,
} from "../harness/nativeHarnessTurnObserver";
import { toTurnMetricsRecord, type TurnEndSummary } from "../metrics/turnEnd";
import { createTurnEndObservers } from "./turnEndObservers";
import { followUpSuggestionInstructionsFor } from "../followUps/followUpSuggestionInstructions";
import { defaultShellSettings, nextMessageSuggestionsOn } from "@octant/domain/shell-policy";
import { octantOrientation } from "../orientation/octantOrientation";
import { turnDecisionInstructions } from "../turnDecisions/turnDecisionInstructions";
import { parseFollowUpSuggestions } from "../followUps/followUpSuggestionParsing";
import { NativePromptPrediction } from "../followUps/nativePromptPrediction";
import { readSpendCeiling } from "../persistence/spendCeilingProjection";
import { fetchPublicUrl, PublicFetchRefused } from "../harness/nativeHarnessWebFetch";
import { harnessWebSearch } from "../harness/nativeHarnessWebSearch";
import { appToolLevelForThread } from "../providers/providerNativeSetup";
import { deriveToolHostId } from "../browser/browserAuthorityResolver";
import {
  browserToolTransport,
  isNativeHarnessDriverKind,
  providerOwnSearchOrigin,
  folderAccessOf,
} from "@octant/domain";
import { type AgentRunsWiring, authorizeAgentRunParentThread } from "./agentRuns";
import { makeConfiguredProviderDriver, type ProvidersWiring } from "./providers";
import type { ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { FoundationsWiring } from "./foundations";
import { createThreadIsListed } from "./windowThreadListing";
import { principalIsDirectlyPaired } from "../clientPrincipal";
import type { IntegrationsWiring } from "./integrations";
import type { WorkspaceWiring } from "./workspace";
import type { HarnessStateWiring } from "./harnessState";
import type { WorkRequestStateWiring } from "./workRequestState";
import { createShieldServerRouteHandler } from "../shield/shieldServerRoutes";
import { createServerResourceRoutes } from "../serverProjects/serverResourceRoutes";
import {
  createServerResourceReader,
  type ServerResourceRead,
} from "../serverProjects/serverResources";
import { createServerProjectRouteHandler } from "../serverProjects/serverProjectRoutes";
import { BUNDLED_BOAT_CLOUD_MACHINE_COMPONENT_ID } from "@octant/plugin-host/first-party-plugins";
import { offeredCloudMachineTargets } from "@octant/plugin-host/cloud-machine-targets";
import {
  BOAT_CLOUD_MACHINE_DISPLAY_NAME,
  BOAT_CLOUD_MACHINE_HOSTS,
  BOAT_CLOUD_MACHINE_TARGET_ID,
  createBoatCloudMachineTarget,
} from "../plugins/boatCloudMachine/boatCloudMachineTarget";
import { isFirstPartyIntegrationEffective } from "../github/githubIntegrationEffective";
import { CloudMachineService } from "../cloudMachines/cloudMachineService";
import { createCloudMachineCredentialHandles } from "../cloudMachines/cloudMachineHttpsPort";
import { createCloudMachineRouteHandler } from "../cloudMachines/cloudMachineRoutes";
import { serverProjectOf } from "../serverProjects/serverProjectThreads";
import { openRuntimeServerAccess } from "../shield/runtimeServerAccess";
import { openServerSshAccessFor } from "../shield/serverSshAccess";
import { resolveRuntimeProject } from "./runtimeNetwork";
import { openKeptKeyAgentForServer } from "../shield/keptKeyServerConnection";
import { RuntimeRemoteCommands } from "../shield/runtimeRemoteCommands";
import { readRunbookFile, ShieldServerStore } from "../shield/shieldServerStore";
import { discoverLocalSshSetup, resolvePersonSshAgent } from "../shield/sshHostDiscovery";
import { createGoogleCliCommandCredentials } from "../secretStores/googleCliCommandCredentials";
import { awsCliEnvironment } from "../secretStores/awsCliEnvironment";
import { makeSecretStoreBrokerClient } from "../secretStores/secretStoreBrokerClient";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type { ToolEffectLedger } from "../toolEffects/toolEffectLedger";
import { harnessOffRefusal, readOctantHarness } from "../harness/octantHarnessSwitch";

export type HarnessDependencies = Pick<ServerStart, "options" | "persistence"> & {
  readonly projectGithubAccounts: Pick<ProjectGithubAccounts, "launch">;
  readonly threadSecrets: Pick<ThreadSecretService, "ownsFile">;
  readonly projectForge: (
    projectId: ThreadWithCheckout["projectId"],
  ) => Promise<"gitlab" | undefined>;
  readonly turnsAnsweredElsewhere: Pick<TurnsAnsweredElsewhere, "mark">;
} & Pick<
    AuthorityWiring,
    | "agentRunParentAuthority"
    | "codeParentActiveTurn"
    | "codeSessionAuthority"
    | "joinsRunningTurn"
    | "scopeOriginOfWindow"
    | "personMemory"
    | "conversationOwnershipSlot"
    | "liveTurns"
    | "processAuthorityTime"
    | "toolEffectLedger"
    | "windowAuthorityStore"
    | "isPersonPairedDeviceCurrent"
  > &
  Pick<
    AgentRunsWiring,
    | "hostResourceBudget"
    | "managedWorktreeReceipts"
    | "managedWorktreeSetReceipts"
    | "nativeHarnessRouter"
    | "nativeHarnessRoutingStore"
    | "contributeChildTools"
    | "externalContentIngestionStore"
    | "sideTasks"
    | "sideTaskAgents"
    | "sideTaskReports"
    | "finishedReceipts"
    | "threadFollowUpSuggestions"
    | "turnMetrics"
  > &
  Pick<IntegrationsWiring, "toolEgressRules" | "safeNetworkStore"> &
  Pick<WorkspaceWiring, "contextHarness" | "goalService"> &
  Pick<
    ProvidersWiring,
    | "configuredDriverOptions"
    | "effectiveSkills"
    | "extensionApiService"
    | "nativeHarnessLeadFallback"
    | "nativeHarnessProviderSearchGrants"
    | "nativeHarnessTranscripts"
    | "providerDataDirectory"
    | "providerUsageLimitsService"
    | "providerAvailabilityMarks"
  > &
  Pick<
    HarnessStateWiring,
    | "agentRunInteractions"
    | "cloudMachineServers"
    | "serverAttachmentCleanup"
    | "serverConnection"
    | "serverProjectStore"
    | "serverRegistry"
    | "serverSshKeys"
    | "shieldHolder"
    | "nativeHarnessApprovals"
    | "nativeHarnessQuestions"
    | "nativeHarnessSessions"
  > &
  Pick<WorkRequestStateWiring, "runningFolderTurnAccess" | "runningFolderTurnSandbox"> &
  Pick<
    FoundationsWiring,
    | "readWindowReach"
    | "externalLinkedWorktrees"
    | "codeRepository"
    | "hostDrain"
    | "resolveThreadStrict"
    | "resolveProjectStrict"
    | "codeBoardEventStore"
    | "codeEvidence"
    | "isProjectPolicyTargetAllowed"
    | "threadModelRule"
    | "providerRuntimeRegistry"
    | "folderThreadProjection"
    | "folderTurnProjection"
  > &
  Pick<AgentRunsWiring, "spendCeiling"> &
  Pick<WorkspaceWiring, "projectService">;

export function wireHarness(deps: HarnessDependencies) {
  const {
    readWindowReach,
    hostDrain,
    threadSecrets,
    resolveThreadStrict,
    resolveProjectStrict,
    safeNetworkStore,
    agentRunInteractions,
    cloudMachineServers,
    serverAttachmentCleanup,
    serverConnection,
    serverProjectStore,
    serverRegistry,
    serverSshKeys,
    codeBoardEventStore,
    codeEvidence,
    codeParentActiveTurn,
    codeSessionAuthority,
    configuredDriverOptions,
    contextHarness,
    contributeChildTools,
    extensionApiService,
    externalContentIngestionStore,
    externalLinkedWorktrees,
    goalService,
    nativeHarnessApprovals,
    providerRuntimeRegistry,
    providerUsageLimitsService,
    shieldHolder,
    spendCeiling,
    nativeHarnessLeadFallback,
    nativeHarnessProviderSearchGrants,
    nativeHarnessQuestions,
    nativeHarnessRouter,
    nativeHarnessRoutingStore,
    nativeHarnessSessions,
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
    isPersonPairedDeviceCurrent,
    folderThreadProjection,
    folderTurnProjection,
    personMemory,
    turnsAnsweredElsewhere,
  } = deps;
  // Read on every turn, so a change in Settings applies to the next turn
  // without a restart.
  const predictsNextMessage = (mode: ThreadRoute): boolean =>
    nextMessageSuggestionsOn(
      persistence.readShellSettings()?.settings ?? defaultShellSettings(),
      mode,
    );

  // Octant Shield's server registry: SSH to these servers is judged by their
  // profiles, and every remote command a harness shell runs is recorded.
  const shieldServerStore = new ShieldServerStore({
    journal: persistence.journal,
    personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    readRunbook: readRunbookFile,
    projectsBoundTo: (serverId) =>
      serverProjectStore
        .projects()
        .filter((project) => String(project.serverId) === serverId)
        .map((project) => project.name),
  });
  shieldServerStore.load();
  const sshAgentSocket = () => resolvePersonSshAgent().socket;
  // The AWS command line's short-lived session, when the person pointed its
  // key pair at a linked secret store; the long-lived pair stays in the broker.
  const secretStoreBroker =
    options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
      ? undefined
      : makeSecretStoreBrokerClient({
          url: options.credentialBrokerUrl,
          token: options.credentialBrokerToken,
        });
  const cloudCliEnvironment = () => awsCliEnvironment(secretStoreBroker);
  const shieldServerRoutes = createShieldServerRouteHandler({
    windowAuthorityStore,
    store: shieldServerStore,
    sshAgentAvailable: () => sshAgentSocket() !== undefined,
    discoverLocalSsh: () => discoverLocalSshSetup(),
    ...(serverSshKeys === undefined ? {} : { sshKeys: serverSshKeys }),
    projectExists: (projectId) => persistence.readProject(projectId as never) !== undefined,
  });
  // Checkout Projects bound to a folder on one of those servers.
  serverRegistry.servers = () => shieldServerStore.servers();
  serverRegistry.serversFor = (projectId) => shieldServerStore.serversFor(projectId);
  const serverPreviewTunnels = new ServerPreviewTunnels({
    now: processAuthorityTime,
    address: (projectId) => {
      const project = serverProjectStore.project(projectId);
      const address = serverProjectStore.addressOf(projectId);
      const registered = serverProjectStore.serverOf(projectId);
      if (project === undefined || address.kind !== "address") return undefined;
      return {
        server: address.server,
        identity: JSON.stringify([
          project.serverId,
          project.folder,
          project.boundAt,
          address.server,
          registered?.signIn ?? "ssh-agent",
        ]),
      };
    },
    ownerCurrent: (owner) =>
      windowAuthorityStore.listWindowIds().some((id) => String(id) === owner),
    agentSocket: sshAgentSocket,
    openKeptKeyAgent: (server) =>
      openKeptKeyAgentForServer({
        server,
        servers: () => shieldServerStore.servers(),
        keys: serverSshKeys,
      }),
    pinnedKnownHosts: (server) => serverConnection.pinnedKnownHostsFile(server),
    refuses: (server) => serverConnection.refusal(server),
    record: (record, principal) => serverProjectStore.recordPreview(record, principal),
    recordForward: (record) => serverProjectStore.recordForward(record),
  });
  const previewRoutes = createServerPreviewTunnelRoutes({
    windows: windowAuthorityStore,
    tunnels: serverPreviewTunnels,
    listeners: async (projectId) => {
      const project = serverProjectStore.project(projectId);
      const address = serverProjectStore.addressOf(projectId);
      if (project === undefined || address.kind !== "address") {
        return {
          status: "unavailable",
          message: "This Project's server is no longer registered.",
        };
      }
      return listServerProjectListeners({
        connection: serverConnection,
        server: address.server,
        folder: project.folder,
      });
    },
    isPersonPairedDeviceCurrent,
  });
  // Boat.dev machines run in the person's own cloud account. Each binds
  // as a server Project, and each act rechecks the bundled integration.
  const cloudMachineCredentials =
    options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
      ? undefined
      : makeCloudMachineCredentialBrokerClient({
          url: options.credentialBrokerUrl,
          token: options.credentialBrokerToken,
        });
  const cloudMachineHandles =
    cloudMachineCredentials === undefined
      ? undefined
      : createCloudMachineCredentialHandles({
          store: cloudMachineCredentials,
          uuid: randomUUID,
        });
  const boatCloudMachineTarget =
    cloudMachineHandles === undefined
      ? undefined
      : createBoatCloudMachineTarget({
          https: cloudMachineHandles.createPort({
            targetId: BOAT_CLOUD_MACHINE_TARGET_ID,
            hosts: () => BOAT_CLOUD_MACHINE_HOSTS,
          }),
        });
  const cloudMachines = new CloudMachineService({
    journal: persistence.journal,
    provisioningEnabled: () =>
      persistence.readShellSettings()?.settings.cloudMachineProvisioningEnabled === true,
    personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    now: Date.now,
    targets: () => {
      if (boatCloudMachineTarget === undefined) return [];
      return offeredCloudMachineTargets([
        {
          targetId: BOAT_CLOUD_MACHINE_TARGET_ID,
          displayName: BOAT_CLOUD_MACHINE_DISPLAY_NAME,
          facts: {
            installed: true,
            trusted: true,
            enabled: isFirstPartyIntegrationEffective(
              extensionApiService.snapshot(),
              BUNDLED_BOAT_CLOUD_MACHINE_COMPONENT_ID,
              { missingRow: "effective" },
            ),
          },
          target: boatCloudMachineTarget,
        },
      ]);
    },
    credentialHandle: async (input) => cloudMachineHandles?.issue(input),
    ...(cloudMachineHandles === undefined
      ? {}
      : { releaseCredentialHandle: (handle) => cloudMachineHandles.release(handle) }),
    ...(cloudMachineCredentials === undefined
      ? {}
      : {
          storeCredential: async (credential) => {
            const reference = randomUUID();
            await cloudMachineCredentials.set(reference, credential);
            return reference;
          },
        }),
    ...(serverSshKeys === undefined ? {} : { sshKeys: serverSshKeys }),
    servers: shieldServerStore,
    projects: serverProjectStore,
  });
  cloudMachines.load();
  cloudMachineServers.pinnedHostKeys = (server) => cloudMachines.pinnedHostKeys(server);
  cloudMachineServers.suspendedRefusal = (server) => cloudMachines.suspendedRefusal(server);
  const cloudMachineRoutes = createCloudMachineRouteHandler({
    windowAuthorityStore,
    service: cloudMachines,
  });
  const catalogRoutes = createServerProjectRouteHandler({
    windowAuthorityStore,
    store: serverProjectStore,
    cloudMachineOf: (projectId) => cloudMachines.machineForProject(projectId),
    stageProjectRemoval: (input) => serverAttachmentCleanup.stageProjectRemoval(input),
    removeProjectAttachments: (input) => serverAttachmentCleanup.removeForProject(input),
  });
  const serverResourceReaders = new Map<string, () => Promise<ServerResourceRead>>();
  const resourceRoutes = createServerResourceRoutes({
    windows: windowAuthorityStore,
    readerFor: (projectId) => {
      if (serverProjectStore.addressOf(projectId).kind !== "address") return undefined;
      let reader = serverResourceReaders.get(projectId);
      if (reader === undefined) {
        reader = createServerResourceReader({
          connection: serverConnection,
          // Read each call, so a server removed mid-session refuses the next read.
          address: () => {
            const address = serverProjectStore.addressOf(projectId);
            return address.kind === "address"
              ? { server: address.server, folder: address.folder }
              : undefined;
          },
        });
        serverResourceReaders.set(projectId, reader);
      }
      return reader;
    },
  });
  const setupCheckRoutes = createRemoteSetupCheckRoutes({
    windows: windowAuthorityStore,
    isPersonPairedDeviceCurrent,
    checks: new RemoteSetupChecks({
      servers: () => shieldServerStore.servers(),
      agentAvailable: () => sshAgentSocket() !== undefined,
      connection: serverConnection,
      supportsKeptKey: serverSshKeys !== undefined,
    }),
  });
  const serverProjectRoutes = async (request: Request) =>
    (await setupCheckRoutes(request)) ??
    (await previewRoutes(request)) ??
    (await resourceRoutes(request)) ??
    (await cloudMachineRoutes(request)) ??
    catalogRoutes(request);
  const runtimeRemoteCommands = new RuntimeRemoteCommands((input) =>
    shieldServerStore.recordRemoteCommand(input),
  );
  /** The Project a checkout or folder thread belongs to, whose own server list applies. */
  const threadProjectId = (threadId: string): string | undefined => {
    const projectId =
      persistence.readThreadWithCheckout(threadId as never)?.projectId ??
      folderThreadProjection.read(threadId as never)?.projectId;
    return projectId === undefined ? undefined : String(projectId);
  };

  const webSearchSettings = new WebSearchSettingsService({
    connection: persistence.connection,
    journal: persistence.journal,
    clock: () => new Date().toISOString(),
    uuid: randomUUID,
    readFolderlessSearxngBaseUrl: () =>
      persistence.readFolderlessSettings()?.settings.searxngBaseUrl,
    // Search keys sit in the broker's own namespace; a host with no broker
    // has none, and keyed vendors read as Needs key.
    ...(options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
      ? {}
      : {
          keys: makeWebSearchCredentialBrokerClient({
            url: options.credentialBrokerUrl,
            token: options.credentialBrokerToken,
          }),
        }),
  });
  const researchRouter = new ResearchRouter({ webSearch: webSearchSettings });
  const threadWork = new ThreadWorkService({
    persistence,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
  });
  // The harness `bash` tool runs through the same owned-process-group,
  // Seatbelt-confined port repository tests use, with its own receipt and
  // work directories so a command's leftovers never mix with a test's.
  const harnessWorkDirectory = join(providerDataDirectory, "harness", "work");
  mkdirSync(harnessWorkDirectory, { recursive: true, mode: 0o700 });
  // Pending command scripts live outside every directory a confined command
  // may write; each launch reads only its own script's subdirectory, so one
  // command cannot swap the script another thread is about to run.
  const harnessScriptDirectory = join(providerDataDirectory, "harness", "scripts");
  mkdirSync(harnessScriptDirectory, { recursive: true, mode: 0o700 });
  const googleCliCommands = createGoogleCliCommandCredentials({
    broker: secretStoreBroker,
    scriptRoot: harnessScriptDirectory,
    configurationRoot: join(providerDataDirectory, "harness", "cloud-cli"),
  });
  const harnessProcessPort = new RepositoryTestProcessPort({
    resourceBudget: deps.hostResourceBudget,
    receiptDirectory: join(providerDataDirectory, "harness", "receipts"),
    temporaryDirectory: harnessWorkDirectory,
    harnessShellScriptDirectory: harnessScriptDirectory,
  });
  // A child admitted without network authority runs its commands here. Its
  // writable temporary root is its own: a shared one would let it leave
  // files a networked command later picks up and acts on with the network
  // open.
  const harnessOfflineWorkDirectory = join(providerDataDirectory, "harness", "work-offline");
  mkdirSync(harnessOfflineWorkDirectory, { recursive: true, mode: 0o700 });
  const harnessOfflineProcessPort = new RepositoryTestProcessPort({
    resourceBudget: deps.hostResourceBudget,
    receiptDirectory: join(providerDataDirectory, "harness", "receipts"),
    temporaryDirectory: harnessOfflineWorkDirectory,
    networkEgress: "none",
    harnessShellScriptDirectory: harnessScriptDirectory,
  });
  // Full access runs a command the way the providers' own apps do: outside
  // Octant's OS sandbox, network open. The owned process group, receipts and
  // output capture stay, so the command is still journaled and stoppable.
  const windowsHarnessShell = () =>
    terminalShellFor({
      platform: "win32",
      windowsShell: persistence.readCheckoutSettings()?.settings.windowsTerminalShell,
    });
  // On Windows harness commands run in the terminal shell Settings › Editor & terminal
  // names; each keeps a receipt beside the other harness commands' so a
  // restart finds and stops what a crash left running.
  const windowsHarnessShellPort =
    process.platform === "win32"
      ? createWindowsFullAccessShellPort({
          shell: windowsHarnessShell,
          scriptDirectory: harnessScriptDirectory,
          receiptDirectory: join(providerDataDirectory, "harness", "receipts"),
        })
      : undefined;
  const harnessFullAccessProcessPort = new RepositoryTestProcessPort({
    resourceBudget: deps.hostResourceBudget,
    receiptDirectory: join(providerDataDirectory, "harness", "receipts"),
    temporaryDirectory: harnessWorkDirectory,
    harnessShellScriptDirectory: harnessScriptDirectory,
    confinement: { prepare: ({ executable, args }) => ({ command: executable, args }) },
  });
  // Approval-gated and auto-accept-edits Code commands run on `proxied`
  // network: each command gets its own egress proxy listener, on loopback
  // on macOS and as a Unix socket in a private directory on Linux, and
  // reaches only the hosts the thread's rules name. Other platforms have no
  // owned process groups, so no command runs there at all.
  const harnessEgressSocketDirectory = join(providerDataDirectory, "harness", "egress");
  const harnessEgressEndpoint =
    process.platform === "darwin"
      ? ({ kind: "loopback" } as const)
      : process.platform === "linux"
        ? ({ kind: "unix-socket", parentDirectory: harnessEgressSocketDirectory } as const)
        : undefined;
  if (harnessEgressEndpoint?.kind === "unix-socket") {
    mkdirSync(harnessEgressSocketDirectory, { recursive: true, mode: 0o700 });
  }
  const decodeEgressAggregateId = Schema.decodeUnknownSync(AggregateId);
  const decodeEgressLaunchId = Schema.decodeUnknownSync(ToolEgressLaunchId);
  configureSandboxNetworkSnapshot((threadId, selection) => ({
    places: structuredClone(safeNetworkStore.placesFor(String(selection.context.projectId))),
    limitsOn: safeNetworkStore.limitsOn(),
    rules: structuredClone(
      toolEgressRules.sandboxRules({
        launchId: decodeEgressLaunchId(randomUUID()),
        threadId: decodeEgressAggregateId(threadId),
        projectId: decodeEgressAggregateId(String(selection.context.projectId)),
      }),
    ),
  }));
  configureSandboxToolNetwork(
    async (threadId, policy) => {
      if (harnessEgressEndpoint === undefined)
        throw new Error("This host cannot mediate the selected network policy.");
      const started = await toolEgressRules.startLaunch({
        launch: {
          launchId: decodeEgressLaunchId(randomUUID()),
          threadId: decodeEgressAggregateId(threadId),
          projectId: decodeEgressAggregateId(String(policy.context.projectId)),
        },
        endpoint: harnessEgressEndpoint,
      });
      if (started.status === "refused")
        throw new Error("The sandbox network broker is unavailable. No command was started.");
      return {
        permitsHostRequest: (host, port) => started.launch.proxy.permitsHostRequest(host, port),
        networkEgress: { kind: "proxied", endpoint: started.launch.proxy.endpoint },
        environment: proxiedLaunchEnvironment(
          started.launch.proxy.endpoint,
          started.launch.proxy.token,
        ),
        close: async () => {
          await started.launch.finish();
        },
      };
    },
    () => safeNetworkStore.limitsOn(),
  );
  // Both model tools and reviewed workflow commands take their credentials,
  // server relays and process confinement from the same launch configuration.
  const shellOptions = {
    scriptDirectory: harnessScriptDirectory,
    sshAgentSocket,
    cloudCliEnvironment,
    googleCliCredentials: googleCliCommands.prepare,
  };
  const fullAccessOptions = (projectId?: string): NativeHarnessShellOptions => ({
    ...shellOptions,
    process: harnessFullAccessProcessPort,
    fullAccessServerAccess: async (cwd) => {
      const id = projectId ?? resolveRuntimeProject(persistence, cwd, externalLinkedWorktrees);
      const opened = await openRuntimeServerAccess(() => shieldServerStore.serversFor(id), {
        mode: "full-access",
        personAgentSocket: sshAgentSocket,
        keys: serverSshKeys,
      });
      if (!opened) return undefined;
      return {
        binDirectory: opened.binDirectory,
        relayPorts: [],
        agentSocket: opened.agentSocket,
        preservePersonAuthSock: true,
        close: opened.close,
      };
    },
  });
  const proxiedOptions = (projectId: string): NativeHarnessShellOptions => ({
    ...shellOptions,
    process: harnessProcessPort,
    // The confined shell reaches a registered server only through the
    // host's relays and agent socket, never through a private key file.
    serverAccess: (command, folder) =>
      openServerSshAccessFor(command, folder, shieldServerStore.serversFor(projectId), {
        personAgentSocket: sshAgentSocket,
        keys: serverSshKeys,
        ...(harnessEgressEndpoint?.kind === "unix-socket"
          ? { relays: "unix-socket" as const }
          : {}),
      }),
  });
  const harnessProxiedShell =
    harnessEgressEndpoint === undefined
      ? undefined
      : (scope: HarnessEgressScope) =>
          createNativeHarnessShell({
            ...proxiedOptions(scope.projectId),
            sandboxPolicy: () => activeSandboxPolicy(scope.threadId),
            egress: {
              scope: {
                threadId: decodeEgressAggregateId(scope.threadId),
                projectId: decodeEgressAggregateId(scope.projectId),
                ...(scope.parentThreadId === undefined
                  ? {}
                  : { parentThreadId: decodeEgressAggregateId(scope.parentThreadId) }),
              },
              startLaunch: (launch, confirmed) =>
                toolEgressRules.startLaunch({
                  launch,
                  endpoint: harnessEgressEndpoint,
                  confirmed,
                }),
              launchId: () => decodeEgressLaunchId(randomUUID()),
            },
          });
  // Sees images: one describer for Code and Work, deciding on the same facts
  // a coordinator worker's choice reads.
  const imageDescriber = createHostImageDescriber({
    persistence,
    providerRuntimeRegistry,
    nativeHarnessRoutingStore,
    providerAvailabilityMarks: deps.providerAvailabilityMarks,
    providerUsageLimitsService,
    isProjectPolicyTargetAllowed: deps.isProjectPolicyTargetAllowed,
    threadModelRule: deps.threadModelRule,
    configuredDriverOptions: () => configuredDriverOptions,
    providerDataDirectory,
    spendCeiling,
  });
  const worktreeBranchSuggestion = createHostWorktreeBranchSuggester({
    persistence,
    providerRuntimeRegistry,
    isProjectPolicyTargetAllowed: deps.isProjectPolicyTargetAllowed,
    configuredDriverOptions: () => configuredDriverOptions,
    providerDataDirectory,
    spendCeiling,
  });
  const nativeHarnessRoutingRoutes = createNativeHarnessRoutingRouteHandler({
    windowAuthorityStore,
    store: nativeHarnessRoutingStore,
    windowSeesProject: (windowId, projectId) =>
      windowSeesProject(
        {
          readProject: (id) => persistence.readProject(id),
          readWorkspace: readWindowReach,
        },
        windowId,
        projectId,
      ),
    seesImages: (input) =>
      imageDescriber.available({
        projectId: input.projectId,
        threadModel: modelLabelOf(
          { persistence, providerRuntimeRegistry },
          input.providerInstanceId,
          input.modelId,
        ),
      }),
  });
  const followUpCreation: { current: FollowUpCreationDependencies | undefined } = {
    current: undefined,
  };
  const createFollowUpOnHost = (input: Parameters<typeof createFollowUp>[1]) =>
    followUpCreation.current === undefined
      ? Promise.resolve({
          kind: "refused" as const,
          message: "Follow-up creation is unavailable on this host.",
        })
      : createFollowUp(followUpCreation.current, input);
  // Bound once the folderless, folder, and checkout turn services and the message queue
  // exist, like the creator.
  const sideTaskHost: {
    current:
      | (Pick<SideTaskStartDependencies, "offeringTurn" | "continueHere"> &
          Pick<SideTaskRouteDependencies, "childStates"> & {
            /** A prompt sent as a thread's next turn, for an activated follow-up. */
            readonly sendTurn: (input: SideTaskTurnInput) => Promise<boolean>;
          })
      | undefined;
  } = { current: undefined };
  const followUpActions: FollowUpSuggestionActionDependencies = {
    store: threadFollowUpSuggestions,
    createFollowUp: createFollowUpOnHost,
    sendTurn: (input) => sideTaskHost.current?.sendTurn(input) ?? Promise.resolve(false),
    continueHere: (input) =>
      sideTaskHost.current?.continueHere(input) ??
      Promise.resolve({ kind: "refused", message: "This thread cannot take a message now." }),
  };
  const authorizeFollowUpThread = ({
    threadId,
    windowId,
  }: {
    readonly threadId: string;
    readonly windowId: string;
  }) =>
    authorizeAgentRunParentThread({
      persistence,
      readWindowReach,
      parentThreadId: threadId as never,
      windowId,
    });
  const threadIsListed = createThreadIsListed({
    persistence,
    folderThreadProjection,
    projectService: deps.projectService,
  });
  const followUpSuggestionRoutes = createFollowUpSuggestionRouteHandler({
    ...followUpActions,
    windowAuthorityStore,
    authorizeThread: authorizeFollowUpThread,
    authorizeListing: threadIsListed,
  });
  const sideTaskRoutes = createSideTaskRouteHandler({
    store: sideTasks,
    windowAuthorityStore,
    authorizeThread: authorizeFollowUpThread,
    // A start is one agent of the offering thread, admitted as that thread's
    // own agent would be; no thread is created for it.
    startAgent: sideTaskAgents.startAgent,
    startedAgent: sideTaskAgents.startedAgent,
    agentState: sideTaskAgents.agentState,
    offeringTurn: (input) => sideTaskHost.current?.offeringTurn(input) ?? "not-found",
    continueHere: (input) =>
      sideTaskHost.current?.continueHere(input) ??
      Promise.resolve({ kind: "refused", message: "This thread cannot take a message now." }),
    childStates: (windowId) =>
      sideTaskHost.current?.childStates?.(windowId) ?? (() => Promise.resolve(undefined)),
    reports: sideTaskReports,
    clock: () => new Date().toISOString(),
  });
  const finishedReceiptRoutes = createFinishedReceiptRouteHandler({
    store: finishedReceipts,
    windowAuthorityStore,
    authorizeThread: authorizeFollowUpThread,
  });
  const nativeHarnessEgressRoutes = createNativeHarnessEgressRouteHandler({
    windowAuthorityStore,
    rules: toolEgressRules,
    authorizeThread: authorizeFollowUpThread,
  });
  // A person's pause of a harness session reaches the areas that keep work
  // going on the thread by themselves (a Work goal loop), which subscribe here.
  const pausedByPersonListeners: Array<(input: { readonly threadId: string }) => void> = [];
  const onHarnessPausedByPerson = (
    listener: (input: { readonly threadId: string }) => void,
  ): void => {
    pausedByPersonListeners.push(listener);
  };
  // Recovery lets the Code runtime settle its orphaned turns. A continuation
  // does this while the session still holds dispatch, before queueing its next turn.
  // A lift that names an operation settles that operation alone: a workflow's
  // continuation of its own turn leaves the thread's other turns as they are.
  type RecoveryLifted = {
    readonly threadId: string;
    readonly mode: ThreadRoute;
    readonly operationId?: string;
  };
  const recoveryLiftedListeners: Array<(input: RecoveryLifted) => void> = [];
  const onHarnessRecoveryLifted = (listener: (input: RecoveryLifted) => void): void => {
    recoveryLiftedListeners.push(listener);
  };
  const restartContinuation: {
    current: NativeHarnessSessionRouteDependencies["continueRecovery"];
  } = { current: undefined };
  const recoveryBlockers = async (threadId: string): Promise<ReadonlyArray<string>> => {
    const view = nativeHarnessSessions.read(threadId);
    if (view === undefined) return [];
    return nativeHarnessRecoveryBlockers(
      {
        providerInstance: (id) => persistence.readProviderInstance(id),
        providerRefusal: (id) =>
          harnessOffRefusal(persistence, persistence.readProviderInstance(id)),
        codeCheckout: (id) => {
          try {
            const thread = persistence.readThreadWithCheckout(decodeThreadId(id));
            return thread === undefined
              ? undefined
              : persistence.readCodeCheckout(thread.checkoutId);
          } catch {
            return undefined;
          }
        },
        project: (id) => persistence.readProject(id),
        directory: async (path) => {
          const isDirectory = await statFromDisk(path)
            .then((entry) => entry.isDirectory())
            .catch(() => false);
          return isDirectory ? await realpath(path).catch(() => undefined) : undefined;
        },
      },
      view,
    );
  };
  /**
   * The host's own Resume of a session a restart left needing recovery, for a
   * turn it continues by itself: the same blockers and the same settlement a
   * person's Resume with Continue takes, in the same order, so the cut-off
   * turn reads settled before the continuation starts.
   */
  const liftRestartRecovery = async (
    threadId: string,
    operationId?: string,
  ): Promise<
    { readonly kind: "none" | "lifted" } | { readonly kind: "held"; readonly detail: string }
  > => {
    const view = nativeHarnessSessions.read(threadId);
    if (view?.session.status !== "recovery-required") return { kind: "none" };
    const blockers = await recoveryBlockers(threadId);
    if (blockers.length > 0)
      return { kind: "held", detail: `Not ready to resume: ${blockers.join(" ")}`.slice(0, 255) };
    for (const listener of recoveryLiftedListeners)
      listener({
        threadId,
        mode: view.session.mode,
        ...(operationId === undefined ? {} : { operationId }),
      });
    return nativeHarnessSessions.resume(threadId)
      ? { kind: "lifted" }
      : { kind: "held", detail: "The thread's harness session could not be resumed." };
  };
  const leadDeliversSteering = (providerInstanceId: ProviderInstanceId): boolean => {
    const instance = persistence.readProviderInstance(providerInstanceId);
    return instance !== undefined && isNativeHarnessDriverKind(instance.driverKind);
  };
  const nativeHarnessSessionRoutes = createNativeHarnessSessionRouteHandler({
    mayAnswerChildFromDevice: agentRunInteractions.mayAnswerFromDevice,
    answeredElsewhere: turnsAnsweredElsewhere.mark,
    onPersonWrote: (threadId) => deps.liveTurns.personWrote(threadId),
    windowAuthorityStore,
    store: {
      read: (threadId) => {
        const read = nativeHarnessSessions.read(threadId);
        const view =
          read === undefined
            ? undefined
            : withApprovalAnswers(
                withSteerable(read, leadDeliversSteering),
                nativeHarnessApprovals.sessionAnswers(threadId),
              );
        const suggestions = threadFollowUpSuggestions.read(threadId);
        return view === undefined || suggestions === undefined
          ? view
          : {
              ...view,
              followUps: suggestions.followUps,
              activatedFollowUpIds: suggestions.activatedFollowUpIds,
            };
      },
      pause: (...args) => nativeHarnessSessions.pause(...args),
      resume: (...args) => nativeHarnessSessions.resume(...args),
      turnInFlight: (threadId) => nativeHarnessSessions.turnInFlight(threadId),
    },
    onPaused: (input) => {
      for (const listener of pausedByPersonListeners) listener(input);
    },
    settleInterruptedTurns: (input) => {
      for (const listener of recoveryLiftedListeners) listener(input);
    },
    continueRecovery: (input) =>
      restartContinuation.current?.(input) ??
      Promise.resolve({
        kind: "refused",
        message: "Restart continuation is unavailable on this host.",
      }),
    recoveryBlockers: ({ threadId }) => recoveryBlockers(threadId),
    followUps: followUpActions,
    answerQuestion: ({ threadId, questionId, answer, secret, actor, attachments }) =>
      nativeHarnessQuestions.answer(threadId, questionId, answer, actor, secret, attachments),
    decideApproval: ({ threadId, approvalId, decision, answer }) =>
      nativeHarnessApprovals.decide(threadId, approvalId, decision, answer),
    steer: ({ threadId, command, actor, windowId, fromAgent }) => {
      if (command.kind === "clear") {
        nativeHarnessSessions.clearSteering(threadId, "all", actor);
        return "cleared";
      }
      if (command.kind === "take") {
        return { taken: nativeHarnessSessions.takeSteering(threadId, actor) };
      }
      if (
        !deps.joinsRunningTurn(
          threadId,
          fromAgent ? undefined : deps.scopeOriginOfWindow(windowId),
          true,
        )
      )
        return "needs-own-turn";
      return queueSteeringWhereDelivered(
        nativeHarnessSessions,
        leadDeliversSteering,
        threadId,
        {
          id: command.noteId ?? randomUUID(),
          text: command.text,
          status: "queued",
          at: new Date().toISOString() as never,
        },
        actor,
      );
    },
    authorizeThread: (input) => {
      const { principal, windowId } = input;
      if (principal.kind === "local-window") return authorizeFollowUpThread(input);
      // A phone has no desktop pane. Only a current Full pairing may reach
      // the session of an active thread in this host's own thread list.
      return (
        principalIsDirectlyPaired(principal) &&
        String(principal.deviceId) === windowId &&
        isPersonPairedDeviceCurrent(
          windowId,
          principal.credentialGeneration,
          String(principal.sessionId),
        ) &&
        threadIsListed(input)
      );
    },
  });
  const nativeHarnessObserver = new NativeHarnessTurnObserver({
    windowsShell: () => persistence.readCheckoutSettings()?.settings.windowsTerminalShell,
    serverContext: (projectId, threadId) =>
      shieldServerStore.context(projectId, {
        strict: threadId === undefined ? false : resolveThreadStrict(threadId),
        discovery: discoverLocalSshSetup(),
      }),
    sessions: nativeHarnessSessions,
    router: nativeHarnessRouter,
    modelRule: deps.threadModelRule,
    isHarnessProvider: (providerInstanceId) => {
      const instance = persistence.readProviderInstance(providerInstanceId);
      return instance !== undefined && isNativeHarnessDriverKind(instance.driverKind);
    },
    resolveDriver: (providerInstanceId) => {
      const instance = persistence.readProviderInstance(providerInstanceId);
      if (instance === undefined || !instance.enabled) return undefined;
      try {
        return makeConfiguredProviderDriver(instance, configuredDriverOptions);
      } catch {
        return undefined;
      }
    },
    hostId: String(LOCAL_HOST_ID),
    scratchRoot: harnessWorkDirectory,
    contextHarness,
    readGoal: (threadId) => goalService.read(threadId).goal ?? undefined,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
  });
  // Every provider's turn passes through these hooks; a harness turn also
  // reaches the observer and the lead fallback.
  // Services wired after the harness (context's compaction rules) hear every
  // settled turn here rather than through a hook of their own in each mode.
  const turnEnds = createTurnEndObservers();
  // A turn in a thread started from a side task owes its offering thread a
  // report of how it ended; the detection keeps the completion a turn's reply
  // already reported from being reported again when the turn ends.
  const sideTaskReportDetection = createSideTaskReportDetection({
    parentOf: (childThreadId) => threadFollowUpSuggestions.sideTaskParentOf(childThreadId),
    offerFor: (childThreadId, parentThreadId) => {
      const offer = sideTasks.startedOfferFor(parentThreadId, childThreadId);
      return offer === undefined ? undefined : { title: offer.title, mode: offer.mode };
    },
    reports: sideTaskReports,
    now: () => new Date().toISOString(),
  });
  const observeTurnEnded = turnEnds.observeSummarizedEnd;
  const observeEveryTurnEnd = turnEnds.observeEveryEnd;
  const { toolEffectLedger } = deps;
  const resolveConfiguredDriver = (
    providerInstanceId: ProviderInstanceId,
    driverOptions = configuredDriverOptions,
  ) => {
    const instance = persistence.readProviderInstance(providerInstanceId);
    if (instance === undefined || !instance.enabled) return undefined;
    try {
      return makeConfiguredProviderDriver(instance, driverOptions);
    } catch {
      return undefined;
    }
  };
  // The refresh point of a thread's person-memory block asks how a provider keeps
  // its conversation: only one that keeps sessions of its own refreshes at a new one.
  deps.conversationOwnershipSlot.current = (providerInstanceId) =>
    resolveConfiguredDriver(providerInstanceId as ProviderInstanceId)?.conversationOwnership;
  // The account the person chose for an automatic call is asked as it is: off,
  // not ready or at its limit, it is reported and no other account is tried.
  const automaticModelAccountUnavailable = createAutomaticModelAccountCheck({
    readProviderInstance: (id) => persistence.readProviderInstance(id),
    readiness: (id) => providerRuntimeRegistry.observedState(id)?.readiness,
    limits: () => providerUsageLimitsService.snapshot(),
  });
  // Title requests use the configured credential broker and endpoint without
  // the agent harness's model fallback, search, or transcript services.
  const {
    nativeHarness: _agentHarness,
    nativeHarnessTranscripts: _transcripts,
    subscriptionOAuth,
    ...titleDriverOptions
  } = configuredDriverOptions;
  const titleCredentials = titleDriverOptions.credentialResolver;
  const subscriptionTitleDriverOptions = {
    ...titleDriverOptions,
    ...(subscriptionOAuth === undefined ? {} : { subscriptionOAuth }),
    ...(titleCredentials === undefined
      ? {}
      : {
          credentialResolver: threadTitleSubscriptionCredentials(titleCredentials),
        }),
  };
  const titleFirstTurn = createThreadTitleGenerator({
    persistence,
    folderThreads: folderThreadProjection,
    ...(titleDriverOptions.fetch === undefined ? {} : { fetch: titleDriverOptions.fetch }),
    resolveDriver: (id, source, fetch) =>
      resolveConfiguredDriver(id, {
        ...(source === "subscription" ? subscriptionTitleDriverOptions : titleDriverOptions),
        fetch,
      }),
    accountUnavailable: automaticModelAccountUnavailable,
    leavesNoTrace: (thread) => personMemory.leavesNoTrace(thread),
    modelRule: deps.threadModelRule,
    spendCeiling,
    scratchRoot: harnessWorkDirectory,
  });
  const nativeHarnessHooks = {
    predictionFor: (
      scope: Parameters<NativeHarnessTurnObserver["turnStarted"]>[0],
      signal: AbortSignal,
    ): NativePromptPrediction | undefined => {
      const allowed = () => {
        const settings = persistence.readShellSettings()?.settings;
        if (
          settings?.nextMessageSuggestions?.native !== true ||
          !nextMessageSuggestionsOn(settings, scope.mode)
        )
          return false;
        const instance = persistence.readProviderInstance(scope.providerInstanceId);
        if (
          instance === undefined ||
          !(
            isNativeHarnessDriverKind(instance.driverKind) ||
            isAcpAgentKind(instance.driverKind) ||
            ["codex", "claude", "opencode", "pi", "oh-my-pi", "acp-agent"].includes(
              instance.driverKind,
            )
          ) ||
          ("nativeSetup" in instance && instance.nativeSetup === false) ||
          persistence.readThreadNativeSetup(scope.threadId) === "off" ||
          personMemory.leavesNoTrace(scope) ||
          deps.threadModelRule(scope.threadId, scope) !== undefined ||
          automaticModelAccountUnavailable(instance.id) !== undefined
        )
          return false;
        // Some providers include the prediction in their usage totals. Never
        // add a call that cannot be reconciled against a spending ceiling.
        return (
          readSpendCeiling(persistence.connection, {
            kind: "thread",
            threadType: THREAD_STREAM_BY_ROUTE[scope.mode],
            threadId: scope.threadId,
          }) === undefined &&
          (scope.projectId === undefined ||
            readSpendCeiling(persistence.connection, {
              kind: "project",
              projectId: scope.projectId,
            }) === undefined)
        );
      };
      try {
        return !signal.aborted && allowed()
          ? new NativePromptPrediction(allowed, signal, (usage) => {
              try {
                recordOneShotUsage(
                  {
                    connection: persistence.connection,
                    journal: persistence.journal,
                    clock: () => new Date().toISOString(),
                    uuid: randomUUID,
                  },
                  {
                    threadId: scope.threadId,
                    providerInstanceId: scope.providerInstanceId,
                    modelId: scope.modelId,
                    aggregateType: PROMPT_PREDICTION_USAGE_AGGREGATE_TYPE,
                    requestShape: PROMPT_PREDICTION_REQUEST_SHAPE,
                    usage,
                  },
                );
              } catch {
                // A usage write may fail during host shutdown. The turn already completed.
              }
            })
          : undefined;
      } catch {
        return undefined;
      }
    },
    hostRequestedInput: (threadId: string) => nativeHarnessSessions.hostRequestedInput(threadId),
    toolEffects: (turn: Parameters<ToolEffectLedger["forTurn"]>[0]) =>
      toolEffectLedger.forTurn(turn),
    titleFirstTurn,
    answerQuestion: (threadId: string, questionId: string, answer: string) => {
      return nativeHarnessQuestions.answer(threadId, questionId, answer);
    },
    observeRemoteCommand: (
      threadId: string,
      projectId: string | undefined,
      event: ProviderRuntimeEvent,
    ) => runtimeRemoteCommands.observe(threadId, projectId, event),
    // Orientation first and the reply formats it introduces next, ahead of
    // each mode's own rules and tool notes, so every mode and provider opens
    // its instructions the same way.
    contextFor: (scope: Parameters<NativeHarnessTurnObserver["contextFor"]>[0]) => [
      octantOrientation(scope.mode),
      ...nativeHarnessObserver.contextFor(scope),
      ...nativeHarnessObserver.runtimeServerNotes(scope),
      ...turnDecisionInstructions(scope.mode),
      followUpSuggestionInstructionsFor(predictsNextMessage(scope.mode)),
    ],
    admitTurn: (
      scope: Parameters<NativeHarnessTurnObserver["admitTurn"]>[0],
    ): NativeHarnessTurnAdmission => {
      const refusal = hostDrain.refusal();
      return refusal === undefined
        ? nativeHarnessObserver.admitTurn(scope)
        : { kind: "draining", detail: refusal };
    },
    acceptTurn: (scope: Parameters<NativeHarnessTurnObserver["turnStarted"]>[0]) =>
      hostDrain.accept(scope),
    turnStarted: (scope: Parameters<NativeHarnessTurnObserver["turnStarted"]>[0]) => {
      sideTaskReportDetection.turnStarted(scope.threadId);
      hostDrain.turnStarted(scope);
      nativeHarnessObserver.turnStarted(scope);
      nativeHarnessLeadFallback.turnStarted(scope);
      try {
        threadFollowUpSuggestions.spendNextMessage(scope.threadId);
      } catch {
        // A spend the journal refused leaves an offer up; the turn still runs.
      }
    },
    // The session view carries the retry notice the terminal footer and the
    // phone panel read; the transcript has its own copy from the turn stream.
    noteRetry: (
      scope: Parameters<NativeHarnessTurnObserver["noteRetry"]>[0],
      notice: Parameters<NativeHarnessTurnObserver["noteRetry"]>[1],
    ) => {
      nativeHarnessObserver.noteRetry(scope, notice);
    },
    clearRetry: (scope: Parameters<NativeHarnessTurnObserver["clearRetry"]>[0]) => {
      nativeHarnessObserver.clearRetry(scope);
    },
    turnEnded: (
      scope: Parameters<NativeHarnessTurnObserver["turnEnded"]>[0],
      turn?: TurnEndSummary,
    ) => {
      hostDrain.turnEnded(scope);
      nativeHarnessObserver.turnEnded(scope, turn);
      nativeHarnessLeadFallback.turnEnded(scope);
      turnEnds.ended(scope, turn, (summary) => {
        try {
          sideTaskReportDetection.turnEnded(String(scope.threadId), {
            stopReason: summary.stopReason,
            endedAt: summary.endedAt,
          });
        } catch {
          // A report the journal refused still leaves the turn ended.
        }
        try {
          turnMetrics.record(toTurnMetricsRecord(scope, summary));
        } catch {
          // A turn whose figures the journal refused still ended for the user.
        }
      });
    },
    turnCompleted: async (input: Parameters<NativeHarnessTurnObserver["turnCompleted"]>[0]) => {
      try {
        const offered = parseFollowUpSuggestions({
          text: input.text,
          turnId: decodeNativeHarnessTurnId(randomUUID()),
          uuid: randomUUID,
        });
        // Keep the reply's own suggestion as the final choice, even when the
        // provider offers a different first choice. One send spends all of them.
        const settings = persistence.readShellSettings()?.settings ?? defaultShellSettings();
        const enabled = nextMessageSuggestionsOn(settings, input.mode);
        const ranked = new Set(
          enabled && settings.nextMessageSuggestions?.native ? input.nativeNextMessages : [],
        );
        if (enabled && offered.nextMessage !== undefined) ranked.add(offered.nextMessage);
        const [nextMessage, ...alternatives] = ranked;
        threadFollowUpSuggestions.recordReply({
          threadId: input.threadId,
          mode: input.mode,
          projectId: input.projectId,
          suggestedBy: { providerInstanceId: input.providerInstanceId, modelId: input.modelId },
          followUps: offered.followUps,
          // A prediction from a turn that began before the setting changed is
          // not kept, so switching a mode off empties its composer at once.
          nextMessage,
          nextMessageAlternatives: alternatives.slice(0, 2),
        });
      } catch {
        // A set the journal refused leaves the reply itself untouched.
      }
      try {
        sideTaskReportDetection.turnCompleted({ threadId: input.threadId, text: input.text });
      } catch {
        // A report the journal refused leaves the reply itself untouched.
      }
      await nativeHarnessObserver.turnCompleted(input);
    },
  };
  const readTurnExecutionPolicy = checkoutTurnExecutionPolicyReader({
    readThreadWithCheckout: (threadId) => persistence.readThreadWithCheckout(threadId),
    codeSessionAuthority,
    codeOperationRuntime: { threadWithActiveTurnPosture: codeParentActiveTurn },
  });
  const hostShield = createHostShield({
    brakeLimits: () => {
      const settings = persistence.readShellSettings()?.settings ?? defaultShellSettings();
      return {
        denialsInARow: settings.shieldDenialsInARow,
        denialsPerThread: settings.shieldDenialsPerThread,
      };
    },
    readThreadWithCheckout: (threadId) => persistence.readThreadWithCheckout(threadId),
    chosenReviewer: (thread) => {
      const project = persistence.readProject(thread.projectId);
      if (project?.type === THREAD_ROUTE.folder) {
        return chosenAutoReviewer({
          project,
          settings: folderThreadProjection.settings(),
        });
      }
      return chosenAutoReviewer({
        project: project?.type === THREAD_ROUTE.checkout ? project : undefined,
        settings: persistence.readCheckoutSettings()?.settings,
      });
    },
    chosenModel: () => persistence.readCheckoutSettings()?.settings.shieldModel,
    modelRule: deps.threadModelRule,
    chosenModelUnavailable: (choice) => automaticModelAccountUnavailable(choice.providerInstanceId),
    backgroundModelUnavailable: (providerInstanceId) =>
      personalSignInRefusals(persistence.readProviderInstance(providerInstanceId))
        ?.refusesBackgroundModelCalls,
    readTurnExecutionPolicy: (threadId) => readTurnExecutionPolicy(threadId),
    readTurnAutoApprove: checkoutTurnAutoApproveReader({
      readThreadWithCheckout: (threadId) => persistence.readThreadWithCheckout(threadId),
      codeOperationRuntime: { threadWithActiveTurnPosture: codeParentActiveTurn },
    }),
    // Folder threads are reviewed at Auto as checkout threads are; a folder turn's
    // level is its running turn's, else the thread's own.
    readThreadWithFolderGrant: (threadId) => folderThreadProjection.read(threadId),
    readFolderTurnAccess: (threadId) => runningFolderTurnAccess(threadId),
    // What the person wrote: each turn's prompt, leaving out the turns the host
    // itself accepted to deliver a subagent's result.
    workPersonMessages: (threadId, limit) =>
      folderTurnProjection
        .listForThread(threadId)
        .filter((turn) => turn.delivery === undefined)
        .map((turn) => turn.prompt)
        .slice(-limit),
    providerCapabilities: (providerInstanceId) =>
      providerRuntimeRegistry.observedState(providerInstanceId)?.capabilities,
    routesApprovals: (providerInstanceId) => {
      const instance = persistence.readProviderInstance(providerInstanceId);
      return instance !== undefined && shieldRoutesApprovals(instance.driverKind);
    },
    catalog: (providerInstanceId) => persistence.readProviderCatalog?.(providerInstanceId)?.models,
    resolveDriver: resolveConfiguredDriver,
    tainted: (threadId) =>
      readThreadExternalContentTaint(persistence.connection, threadId).externalContentIngested,
    strict: (threadId) => resolveThreadStrict(threadId),
    watcherLabels: (threadId) => readShieldWatcherLabels(persistence.connection, threadId),
    personMessages: (threadId, limit) =>
      codeBoardEventStore.personPromptsForThread(threadId, limit).flatMap((prompt) => {
        const text = codeEvidence.read(prompt);
        return text === undefined ? [] : [text];
      }),
    spendCeiling,
    recordUsage: ({ threadId, model, usage }) =>
      recordShieldReviewUsage(
        {
          connection: persistence.connection,
          journal: persistence.journal,
          clock: () => new Date().toISOString(),
          uuid: randomUUID,
        },
        {
          threadId,
          providerInstanceId: model.providerInstanceId,
          modelId: model.modelId,
          usage,
        },
      ),
    servers: (threadId) => shieldServerStore.serversFor(threadProjectId(threadId)),
    // A thread's command that reads the file of a secret the person gave that
    // thread does what it was given for; any other thread's file stays a secret.
    protectedSecretPath: (path, threadId) =>
      isProtectedSecretPath(path) && !threadSecrets.ownsFile(threadId, path),
    // Places count for Shield only while Network limits are on, as they do
    // for the proxies, so turning the switch off returns every call to the
    // thread's and Project's own rules.
    safePlaces: (projectId) =>
      safeNetworkStore.limitsOn() ? safeNetworkStore.placesFor(projectId) : [],
    scratchRoot: harnessWorkDirectory,
  });
  shieldHolder.port = hostShield;
  const personMemorySweep = createPersonMemorySweep({
    persistence,
    store: personMemory,
    folderThreads: {
      list: () =>
        folderThreadProjection.list().map((thread) => ({
          id: String(thread.id),
          title: thread.title,
          projectId: String(thread.projectId),
          providerInstanceId: thread.providerInstanceId,
          modelId: thread.modelId,
          completedAt: thread.completedAt,
        })),
      get: (threadId) => {
        const thread = folderThreadProjection.read(decodeThreadId(threadId));
        return thread === undefined
          ? undefined
          : {
              id: String(thread.id),
              title: thread.title,
              projectId: String(thread.projectId),
              providerInstanceId: thread.providerInstanceId,
              modelId: thread.modelId,
              completedAt: thread.completedAt,
            };
      },
    },
    // What the person wrote: each turn's prompt that the host marked typed (or
    // that began before marks were kept), leaving out the turns the host
    // accepted to deliver a subagent's result.
    workPersonMessages: (threadId, limit) =>
      workPersonMessages(
        folderTurnProjection.listForThread(decodeThreadId(threadId)),
        limit,
        ({ turnId, began }) =>
          personMemory.countsAsPersonWords({ mode: THREAD_ROUTE.folder, threadId, turnId, began }),
        (turnId) => personMemory.isTurnTyped({ mode: THREAD_ROUTE.folder, threadId, turnId }),
      ),
    workLastMessageAt: (threadId) =>
      workLastMessageAt(folderTurnProjection.listForThread(decodeThreadId(threadId))),
    workLastActivityAt: (threadId) =>
      newestTurnUpdate(folderTurnProjection.listForThread(decodeThreadId(threadId))),
    codePersonMessages: (threadId, limit) =>
      codePersonMessages({
        turns: codeBoardEventStore.personPromptTurnsForThread(decodeThreadId(threadId), limit * 4),
        steered: codeBoardEventStore.steeredPersonMessagesForThread(
          decodeThreadId(threadId),
          limit,
        ),
        readPrompt: (prompt) => codeEvidence.read(prompt),
        limit,
        counts: ({ turnId, began }) =>
          personMemory.countsAsPersonWords({
            mode: THREAD_ROUTE.checkout,
            threadId,
            turnId,
            began,
          }),
        typed: (turnId) =>
          personMemory.isTurnTyped({ mode: THREAD_ROUTE.checkout, threadId, turnId }),
      }),
    codeLastMessageAt: (threadId) =>
      codeLastMessageAt(
        codeBoardEventStore.personPromptTurnsForThread(decodeThreadId(threadId), 1),
        codeBoardEventStore.steeredPersonMessagesForThread(decodeThreadId(threadId), 1),
      ),
    turnRunning: (threadId) => deps.liveTurns.read(threadId) !== undefined,
    resolveDriver: resolveConfiguredDriver,
    accountUnavailable: automaticModelAccountUnavailable,
    scratchRoot: harnessWorkDirectory,
    protectedSecretPath: (path) => isProtectedSecretPath(path),
    modelRule: deps.threadModelRule,
    spendCeiling,
  });
  const completeRepoLesson = createRepoLessonModel({
    persistence,
    routing: nativeHarnessRoutingStore,
    accountUnavailable: automaticModelAccountUnavailable,
    modelRule: deps.threadModelRule,
    resolveDriver: resolveConfiguredDriver,
    scratchRoot: harnessWorkDirectory,
    spend: spendCeiling,
  });
  const decisionReviewModelPort = createDecisionReviewModelPort({
    persistence,
    store: personMemory,
    resolveDriver: resolveConfiguredDriver,
    accountUnavailable: automaticModelAccountUnavailable,
    scratchRoot: harnessWorkDirectory,
  });
  // A provider runtime's own shell reports a command only as it starts, so
  // its pushes and pull-request changes are recorded, never stopped.
  // A running turn keeps the sandbox it started with, so turning it off
  // never opens commands the turn has not run yet; turning it on applies
  // at once, since that only narrows.
  const threadKeepsSandbox = (threadId: string): boolean => {
    const code = persistence.readThreadWithCheckout(threadId as never);
    if (code !== undefined) {
      return (codeParentActiveTurn?.(code) ?? code).fullAccessSandbox === true;
    }
    const stored = folderThreadProjection.read(threadId as never)?.fullAccessSandbox === true;
    return stored || runningFolderTurnSandbox(threadId) === true;
  };
  // Windows has no Octant sandbox, so every harness command there runs in the
  // terminal shell Settings › Editor & terminal names, unconfined, at every level outside
  // Strict; the POSIX form runs `/bin/sh` inside a sandbox Windows lacks.
  const windowsHarnessOptions: NativeHarnessShellOptions | undefined =
    windowsHarnessShellPort === undefined
      ? undefined
      : {
          process: windowsHarnessShellPort,
          scriptDirectory: harnessScriptDirectory,
          scriptFileName: () => windowsScriptFileName(windowsHarnessShell()),
          scriptText: (command) => windowsScriptText(windowsHarnessShell(), command),
        };
  const windowsHarnessCommandShell =
    windowsHarnessOptions && createNativeHarnessShell(windowsHarnessOptions);
  const projectForge = async (threadId: string) => {
    const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
    return thread === undefined ? undefined : deps.projectForge(thread.projectId);
  };
  const runtimeForgeChanges = createRuntimeForgeChangeObserver({
    projectForge,
    branches: (threadId) => checkoutThreadBranches(persistence, threadId),
    record: (input) => shieldServerStore.recordForgeChange(input),
  });
  const isHarnessProvider = (
    providerInstanceId: Parameters<typeof persistence.readProviderInstance>[0],
  ): boolean => {
    const instance = persistence.readProviderInstance(providerInstanceId);
    return instance !== undefined && isNativeHarnessDriverKind(instance.driverKind);
  };
  const commandAudit = (
    projectId?: string,
  ): Pick<
    NativeHarnessCompositionOptions,
    "forgeChanges" | "recordRemoteCommand" | "tagSecretEgress"
  > => ({
    forgeChanges: {
      projectForge:
        projectId === undefined
          ? projectForge
          : () => deps.projectForge(decodeProjectId(projectId)),
      branches: (threadId) => {
        if (
          projectId === undefined ||
          persistence.readThreadWithCheckout(decodeThreadId(threadId)) !== undefined
        )
          return checkoutThreadBranches(persistence, threadId);
        const project = persistence.readProject(decodeProjectId(projectId));
        return {
          agentsMayMerge:
            project?.type === THREAD_ROUTE.folder || codeProjectAgentsMayMerge(project),
          otherThreadBranches: persistence
            .readThreadsWithCheckout()
            .filter(
              (other) => String(other.projectId) === projectId && other.lifecycle === "active",
            )
            .map((other) => other.deliveryTarget.branchIntent),
        };
      },
      record: (input) => shieldServerStore.recordForgeChange({ ...input, via: "octant-harness" }),
    },
    recordRemoteCommand: (input) =>
      shieldServerStore.recordRemoteCommand({
        ...input,
        projectId: projectId ?? threadProjectId(input.threadId),
      }),
    tagSecretEgress: ({ threadId, readerThreadIds, command, workingDirectory }) =>
      readsSecretsThenEgress({
        command,
        workingDirectory,
        protectedSecretPath: (path) => isProtectedSecretPath(path),
        threadReadSecret: readerThreadIds.some((reader) =>
          readShieldWatcherLabels(persistence.connection, reader).includes("secret-path-read"),
        ),
      })
        ? shieldServerStore.recordTag({ threadId, tag: "reads-secrets-then-egress", command })
        : "not-tagged",
  });
  const workflowCommands = createScriptedWorkflowCommandPort({
    audit: commandAudit,
    location: (input) => {
      const project = persistence.readProject(decodeProjectId(input.projectId));
      if (
        !project ||
        project.type === THREAD_ROUTE.text ||
        project.lifecycle !== "active" ||
        serverProjectStore.project(input.projectId) !== undefined
      )
        return;
      const common = {
        mode: project.type,
        extraRoots: (project.extraFolders ?? []).map((folder) => folder.canonicalRoot),
        servers: shieldServerStore.serversFor(input.projectId),
      };
      if (input.threadId === undefined) {
        return {
          ...common,
          root: project.binding.canonicalRoot,
          strict: resolveProjectStrict(input.projectId),
          keepSandbox: defaultFullAccessSandboxFor({
            project,
            settings:
              project.type === THREAD_ROUTE.checkout
                ? persistence.readCheckoutSettings()?.settings
                : folderThreadProjection.settings(),
          }),
        };
      }
      const thread = persistence.readThreadWithCheckout(decodeThreadId(input.threadId));
      if (
        project.type !== THREAD_ROUTE.checkout ||
        !thread ||
        thread.lifecycle !== "active" ||
        String(thread.projectId) !== input.projectId
      )
        return;
      const checkout = persistence.readCodeCheckout(thread.checkoutId);
      if (checkout?.availability !== "available") return;
      const root = resolveCodeCheckoutRootPathSync({
        project,
        thread,
        checkout,
        resolveManagedWorktreePathSync: managedThreadFolder,
        loadExternalLinkedWorktreeSync: (id) => externalLinkedWorktrees.loadSync(id),
      });
      if (root === undefined) return;
      return {
        ...common,
        root,
        checkoutId: String(thread.checkoutId),
        verifyCheckout: async (signal) => {
          const verified = await resolveCodeCheckoutRoot({
            thread,
            checkout,
            project,
            loadManagedReceipt: (id) => deps.managedWorktreeReceipts.load(id),
            loadManagedSetForThread: (id) => deps.managedWorktreeSetReceipts.loadSetForThread(id),
            loadExternalLinkedWorktree: (id) => externalLinkedWorktrees.load(id),
            observeRepository: (path, signal) => deps.codeRepository.observe(path, signal),
            ...(signal === undefined ? {} : { signal }),
          });
          return verified?.rootPath === root;
        },
        strict: resolveThreadStrict(input.threadId),
        keepSandbox: threadKeepsSandbox(input.threadId),
      };
    },
    shell: (projectId, network) =>
      network === "allow" ? fullAccessOptions(projectId) : proxiedOptions(projectId),
    egress:
      harnessEgressEndpoint === undefined
        ? undefined
        : {
            rules: toolEgressRules,
            places: (projectId) => safeNetworkStore.placesFor(projectId),
            limitsOn: () => safeNetworkStore.limitsOn(),
            endpoint: harnessEgressEndpoint,
          },
  });
  const nativeHarnessComposition = createNativeHarnessComposition({
    ...commandAudit(),
    protectedSecretPath: (path) => isProtectedSecretPath(path),
    goals: goalService,
    skills: deps.effectiveSkills,
    questions: nativeHarnessQuestions,
    approvals: nativeHarnessApprovals,
    shield: hostShield,
    childInteractions: (run) => agentRunInteractions.toolsFor(run) ?? {},
    isChildAuthorityCurrent: (run) => agentRunInteractions.isCurrent(run) === true,
    activity: nativeHarnessSessions,
    secondOpinion: (scope) =>
      createNativeHarnessSecondOpinionPort(
        {
          router: nativeHarnessRouter,
          modelRule: deps.threadModelRule,
          sessions: nativeHarnessSessions,
          resolveDriver: (providerInstanceId) => {
            const instance = persistence.readProviderInstance(providerInstanceId);
            if (instance === undefined || !instance.enabled) return undefined;
            try {
              return makeConfiguredProviderDriver(instance, configuredDriverOptions);
            } catch {
              return undefined;
            }
          },
          scratchRoot: harnessWorkDirectory,
          uuid: randomUUID,
        },
        scope,
      ),
    authority: createNativeHarnessAuthority({
      hostId: deriveToolHostId(providerDataDirectory),
      persistence,
      folderThreads: folderThreadProjection,
      runningFolderTurnAccess,
      readThreadTaint: (threadId) =>
        readThreadExternalContentTaint(persistence.connection, threadId),
      readStrict: (threadId) => resolveThreadStrict(threadId),
      holdsServerCheckoutThread: (thread) =>
        serverProjectOf(serverProjectStore, thread) !== undefined,
      holdsServerFolderThread: (thread) =>
        serverWorkProjectOf(serverProjectStore, thread) !== undefined,
    }),
    isHarnessProvider,
    commandLimits: () => readOctantHarness(persistence),
    externalQuestionSupport: (thread) => {
      const instance = persistence.readProviderInstance(thread.providerInstanceId);
      if (!instance?.enabled) return undefined;
      const observed = providerRuntimeRegistry.observedState(thread.providerInstanceId);
      const level = hasThreadFolder(thread)
        ? appToolLevelForThread(persistence, thread, resolveThreadStrict(String(thread.id)))
        : undefined;
      if (browserToolTransport(observed, String(thread.modelId), level) !== true) return undefined;
      return {
        readsImages:
          observed?.models
            .find((candidate) => String(candidate.id) === String(thread.modelId))
            ?.inputModalities.includes("image") === true,
        ...(instance.driverKind === "pi" ? { imageMediaTypes: ["image/png", "image/jpeg"] } : {}),
      };
    },
    tasks: nativeHarnessSessions,
    readsImages: ({ providerInstanceId, modelId }) =>
      providerRuntimeRegistry
        .observedState(providerInstanceId)
        ?.models.find((candidate) => String(candidate.id) === modelId)
        ?.inputModalities.includes("image") === true,
    shell:
      windowsHarnessCommandShell ??
      createNativeHarnessShell({
        process: harnessProcessPort,
        scriptDirectory: harnessScriptDirectory,
        sshAgentSocket,
        cloudCliEnvironment,
        googleCliCredentials: googleCliCommands.prepare,
      }),
    // A child without network authority runs its commands where the sandbox
    // closes the network; Windows has no such sandbox, so it runs none there.
    ...(windowsHarnessCommandShell === undefined
      ? {
          offlineShell: createNativeHarnessShell({
            process: harnessOfflineProcessPort,
            scriptDirectory: harnessScriptDirectory,
            sshAgentSocket,
            cloudCliEnvironment,
            googleCliCredentials: googleCliCommands.prepare,
          }),
        }
      : {
          // Under Strict, or with the sandbox kept, a Windows command would
          // need the sandbox it lacks, so it is refused before it is planned.
          hostCommandRefusal: ({ threadId, executionPolicy }) =>
            hostSandboxRefusal({
              platform: "win32",
              access: {
                executionPolicy: executionPolicy ?? "plan",
                fullAccessSandbox: threadKeepsSandbox(threadId),
              },
              strict: resolveThreadStrict(threadId),
            }),
        }),
    fullAccessShell: windowsHarnessCommandShell ?? createNativeHarnessShell(fullAccessOptions()),
    // Without a proxy the normal POSIX fallback remains confined. Windows
    // has its own unconfined command shell and checks Strict before using it.
    ...(windowsHarnessOptions || harnessProxiedShell
      ? {
          fullAccessCodeShell: (id: string) =>
            createNativeHarnessShell({
              ...(windowsHarnessOptions ?? fullAccessOptions()),
              githubLaunch: projectGithubLaunch(() => {
                const project = persistence.readProject(decodeProjectId(id));
                if (project?.type !== THREAD_ROUTE.checkout || project.lifecycle !== "active")
                  throw new ProjectGithubLoginUnavailable();
                return project.githubProfile;
              }, deps.projectGithubAccounts),
            }),
        }
      : {}),
    ...(harnessProxiedShell === undefined
      ? {}
      : {
          proxiedShell: harnessProxiedShell,
          commandHosts: (threadId: string) => toolEgressRules.commandConfirmationHosts(threadId),
        }),
    // The posture a command's network follows is the one its turn may use:
    // the window's session grant, clamped to the running turn's posture, so
    // a thread widened mid-turn keeps that turn's commands on `proxied`.
    readWorkExecutionPolicy: (threadId) => {
      const access = runningFolderTurnAccess(threadId);
      return access === undefined ? undefined : folderAccessOf(access).executionPolicy;
    },
    readCodeExecutionPolicy: checkoutTurnExecutionPolicyReader({
      readThreadWithCheckout: (threadId) => persistence.readThreadWithCheckout(threadId),
      codeSessionAuthority,
      codeOperationRuntime: { threadWithActiveTurnPosture: codeParentActiveTurn },
    }),
    readStrict: (threadId) => resolveThreadStrict(threadId),
    readFullAccessSandbox: threadKeepsSandbox,
    resolveWebSearch: () =>
      harnessWebSearch({
        readEligible: () => webSearchSettings.eligible(),
        search: (input) => webSearchSettings.search(input),
      }),
    webFetch: async (input) => {
      try {
        return await fetchPublicUrl(input);
      } catch (error) {
        if (error instanceof PublicFetchRefused) return { refused: error.reason };
        throw error;
      }
    },
    contextHarness,
    journal: {
      transcripts: nativeHarnessTranscripts,
      latestFolderlessSession: (threadId) =>
        newestFolderlessAttemptSession(readToolEnabledTextView(persistence, threadId)?.turns ?? []),
      latestWorkSession: (threadId) => {
        const latest = folderTurnProjection.latestForThread(threadId);
        return latest === undefined
          ? undefined
          : {
              providerInstanceId: latest.authority.providerInstanceId,
              resumeCursor: latest.resumeCursor,
            };
      },
      latestCodeSession: (threadId) => codeBoardEventStore.latestProviderSession(threadId),
    },
    hostId: deriveToolHostId(providerDataDirectory),
    readThreadTaint: (threadId) =>
      readThreadExternalContentTaint(persistence.connection, threadId).externalContentIngested,
    providerSearchGrants: nativeHarnessProviderSearchGrants,
    providerWebSearchFacts: (providerInstanceId) => {
      const instance = persistence.readProviderInstance(providerInstanceId);
      if (instance === undefined) return undefined;
      return {
        origin: providerOwnSearchOrigin(instance),
        webSearchReady: webSearchSettings.eligible().length > 0,
      };
    },
    recordExternalContentIngestion: (input) => externalContentIngestionStore.record(input),
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
  });
  // A managed child's harness tools come first in its tool set, ahead of
  // what later areas add.
  contributeChildTools((input) => nativeHarnessComposition.forAgentRun(input));
  const prepareCredentialCommand = createCommandCredentialPreparation({
    readThread: (id) => persistence.readThreadWithCheckout(id),
    providerKind: (thread) =>
      persistence.readProviderInstance(thread.providerInstanceId)?.driverKind,
    ordinary: nativeHarnessComposition,
    egress: toolEgressRules,
    endpoint: harnessEgressEndpoint,
    fullAccessProcess: harnessFullAccessProcessPort,
    temporaryDirectory: harnessWorkDirectory,
    receiptDirectory: join(providerDataDirectory, "harness", "receipts"),
    uuid: randomUUID,
  });
  return {
    workflowCommands,
    readHarnessProcessReceipts: async () =>
      (
        await readOwnedProcessReceipts({
          receiptDirectory: join(providerDataDirectory, "harness", "receipts"),
          supervisor: "repository-test-runner",
        })
      ).map((row) => row.receipt),

    beginGoogleCliChange: googleCliCommands.beginChange,
    // Awaited at startup, before any turn can run a command.
    recoverGoogleCliCommands: async () => {
      await windowsHarnessShellPort?.reconcile();
      await googleCliCommands.recover(() => harnessProcessPort.reconcile());
    },
    credentialCommandProcess: harnessFullAccessProcessPort,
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
    threadKeepsSandbox,
    isHarnessProvider,
    nativeHarnessEgressRoutes,
    nativeHarnessRoutingRoutes,
    imageDescriber,
    shieldServerRoutes,
    shieldServerStore,
    serverProjectRoutes,
    serverPreviewTunnels,
    nativeHarnessHooks,
    hostDrain,
    observeTurnEnded,
    observeEveryTurnEnd,
    nativeHarnessSessionRoutes,
    onHarnessPausedByPerson,
    onHarnessRecoveryLifted,
    researchRouter,
    webSearchSettings,
    sideTaskHost,
    sideTaskRoutes,
    finishedReceiptRoutes,
    hostShield,
    threadWork,
  };
}

export type HarnessWiring = ReturnType<typeof wireHarness>;

/**
 * A checkout thread's own delivery branch, the branches the other active threads
 * of its Project work on, which its shell never pushes to, and whether its
 * Project lets agents merge. A folder thread has no branch of its own, no Code
 * threads beside it and no Agents may merge switch the person could have
 * turned off, so a merge from its shell is not refused. A thread that cannot be
 * read may be a checkout thread whose Project turned the switch off, so its merge
 * is refused.
 */
export function checkoutThreadBranches(
  persistence: Pick<
    PersistenceService,
    "readThreadWithCheckout" | "readThreadsWithCheckout" | "readProject"
  >,
  threadId: string,
): {
  readonly ownBranch?: string;
  readonly otherThreadBranches: ReadonlyArray<string>;
  readonly agentsMayMerge: boolean;
  /**
   * Set for a checkout thread alone: a folder thread's merge is let through by Full
   * access, not by a switch it does not have.
   */
  readonly checkoutThread?: true;
} {
  let thread: ThreadWithCheckout | undefined;
  try {
    thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
  } catch {
    return { otherThreadBranches: [], agentsMayMerge: false };
  }
  if (thread === undefined) return { otherThreadBranches: [], agentsMayMerge: true };
  const own = thread;
  return {
    checkoutThread: true,
    ownBranch: own.deliveryTarget.branchIntent,
    // A checkout thread whose Project cannot be read is refused its merge.
    agentsMayMerge: codeProjectAgentsMayMerge(persistence.readProject(own.projectId)),
    otherThreadBranches: persistence
      .readThreadsWithCheckout()
      .filter(
        (other) =>
          String(other.projectId) === String(own.projectId) &&
          String(other.id) !== String(own.id) &&
          other.lifecycle === "active",
      )
      .map((other) => other.deliveryTarget.branchIntent),
  };
}

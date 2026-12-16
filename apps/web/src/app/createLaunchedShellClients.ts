import {
  createThreadReadPositionClient,
  type ThreadReadPositionClient,
} from "@octant/client-runtime/thread-read-position-client";
import { createServiceOfferClient } from "@octant/client-runtime/service-offer-client";
import {
  createNewDeviceAlertsClient,
  type NewDeviceAlertsClient,
} from "@octant/client-runtime/new-device-alerts-client";
import type { AccessActivityPort } from "@octant/client-runtime/access-activity-client";
import type { SandboxRestrictionsClient } from "@octant/client-runtime/sandbox-restrictions-client";
import {
  createAgentProfileClient,
  createRequestCoordinator,
  type AgentProfileClient,
} from "@octant/client-runtime";
import type {
  AgentGrantClient,
  AgentGrantClientOptions,
} from "@octant/client-runtime/agent-grant-client";
import type {
  PullRequestReviewClient,
  PullRequestReviewClientOptions,
} from "@octant/client-runtime/pull-request-review-client";
import type {
  SpendCeilingClient,
  SpendCeilingClientOptions,
} from "@octant/client-runtime/spend-ceiling-client";
import type {
  LocalUsageHistoryClient,
  LocalUsageHistoryClientOptions,
} from "@octant/client-runtime/provider-usage-history-client";
import type {
  BenchmarksClient,
  BenchmarksClientOptions,
} from "@octant/client-runtime/benchmarks-client";
import type {
  AutomationClient,
  AutomationClientOptions,
} from "@octant/client-runtime/automation-client";
import type {
  ScriptedWorkflowClient,
  ScriptedWorkflowClientOptions,
} from "@octant/client-runtime/scripted-workflow-client";
import { createAgentRunClient, type AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type {
  ProtectedFilesClient,
  ProtectedFilesClientOptions,
} from "@octant/client-runtime/protected-files-client";
import type {
  BlockedToolsClient,
  BlockedToolsClientOptions,
} from "@octant/client-runtime/blocked-tools-client";
import type { ArchivedWorktreesClientOptions } from "@octant/client-runtime/archived-worktrees-client";
import type {
  DiskCleanupClient,
  DiskCleanupClientOptions,
} from "@octant/client-runtime/disk-cleanup-client";
import type {
  PersonMemoryClient,
  PersonMemoryClientOptions,
} from "@octant/client-runtime/person-memory-client";
import {
  createTodoClient,
  type TodoClient,
  type TodoListHostClient,
} from "@octant/client-runtime/todo-client";
import type {
  OctantInstructionsClient,
  OctantInstructionsClientOptions,
} from "@octant/client-runtime/octant-instructions-client";
import type {
  AgentMessageClient,
  AgentMessageClientOptions,
} from "@octant/client-runtime/agent-message-client";
import {
  createAgentRunSettingsClient,
  type AgentRunSettingsClient,
} from "@octant/client-runtime/agent-run-settings-client";
import type {
  AppleToolchainClient,
  AppleToolchainClientOptions,
} from "@octant/client-runtime/apple-toolchain-client";
import type {
  AndroidToolchainClient,
  AndroidToolchainClientOptions,
} from "@octant/client-runtime/android-toolchain-client";
import type {
  AutomationNotificationClient,
  AutomationNotificationClientOptions,
} from "@octant/client-runtime/automation-notification-client";
import {
  createBrowserAutomationClient,
  type BrowserAutomationClient,
} from "@octant/client-runtime/browser-automation-client";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import { createLazyCanvasClient } from "./lazyCanvasClient";
import {
  createDesktopPaneClient,
  type DesktopPaneClient,
} from "@octant/client-runtime/desktop-pane-client";
import { createChatClient, type ChatClient } from "@octant/client-runtime/chat-client";
import { createCodeClient, type CodeClient } from "@octant/client-runtime/code-client";
import type {
  ComputerUseClient,
  ComputerUseClientOptions,
} from "@octant/client-runtime/computer-use-client";
import { createContextClient, type ContextClient } from "@octant/client-runtime/context-client";
import type {
  DiagnosticsExportClient,
  DiagnosticsExportClientOptions,
} from "@octant/client-runtime/diagnostics-export-client";
import {
  createExtensionClient,
  type ExtensionClient,
} from "@octant/client-runtime/extension-client";
import type {
  FolderBrowseClient,
  FolderBrowseClientOptions,
} from "@octant/client-runtime/folder-browse-client";
import type {
  ProviderToolingClient,
  ProviderToolingClientOptions,
} from "@octant/client-runtime/provider-tooling-client";
import {
  createShieldServersClient,
  type ShieldServersClient,
} from "@octant/client-runtime/shield-servers-client";
import {
  createServerProjectsClient,
  type ServerProjectsClient,
} from "@octant/client-runtime/server-projects-client";
import {
  createSecretStoresClient,
  type SecretStoresClient,
} from "@octant/client-runtime/secret-stores-client";
import {
  createReplicaStoreSettingsClient,
  type ReplicaStoreSettingsClient,
} from "@octant/client-runtime/replica-store-settings-client";
import {
  createReplicaMembershipClient,
  type ReplicaMembershipClient,
} from "@octant/client-runtime/replica-membership-client";
import type {
  ReplicaSyncStatusClient,
  ReplicaSyncStatusClientOptions,
} from "@octant/client-runtime/replica-sync-status-client";
import { createGithubClient } from "@octant/client-runtime/github-client";
import type {
  GithubCloneClient,
  GithubCloneClientOptions,
} from "@octant/client-runtime/github-clone-client";
import { createGoalClient } from "@octant/client-runtime/goal-client";
import { createProjectBrowserClient } from "@octant/client-runtime/project-browser-client";
import { createProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import { createFollowUpSuggestionClient } from "@octant/client-runtime/follow-up-suggestion-client";
import { createSideTaskClient } from "@octant/client-runtime/side-task-client";
import { createFinishedReceiptClient } from "@octant/client-runtime/finished-receipt-client";
import { createThreadNotesClient } from "@octant/client-runtime/thread-notes-client";
import type {
  GoalLoopClient,
  GoalLoopClientOptions,
} from "@octant/client-runtime/goal-loop-client";
import {
  createNativeHarnessClient,
  type NativeHarnessClient,
} from "@octant/client-runtime/native-harness-client";
import { createHostClient, type HostClient } from "@octant/client-runtime/host-client";
import {
  createHostResourceClient,
  type HostResourceClient,
} from "@octant/client-runtime/host-resource-client";
import {
  createThreadSearchClient,
  type ThreadSearchClient,
} from "@octant/client-runtime/thread-search-client";
import { createHostControlClient } from "@octant/client-runtime/host-control-client";
import type {
  SafeNetworksClient,
  SafeNetworksClientOptions,
} from "@octant/client-runtime/safe-networks-client";
import type {
  ImageGenerationClient,
  ImageGenerationClientOptions,
} from "@octant/client-runtime/image-generation-client";
import type {
  VideoGenerationClient,
  VideoGenerationClientOptions,
} from "@octant/client-runtime/video-generation-client";
import { createSpeechClient } from "@octant/client-runtime/speech-client";
import { createIntegrationClient } from "@octant/client-runtime/integration-client";
import { createMachineChangeClient } from "@octant/client-runtime/machine-change-client";
import {
  createNavigatorAssistantClient,
  type NavigatorAssistantClient,
} from "@octant/client-runtime/navigator-assistant-client";
import { createPlanClient, type PlanClient } from "@octant/client-runtime/plan-client";
import {
  createPendingRequestClient,
  type PendingRequestClient,
} from "@octant/client-runtime/pending-request-client";
import { createPreviewClient } from "@octant/client-runtime/preview-client";
import { createProviderUsageLimitsClient } from "@octant/client-runtime/provider-usage-limits-client";
import { createShipClient, type ShipClient } from "@octant/client-runtime/ship-client";
import type { UsageClient, UsageClientOptions } from "@octant/client-runtime/usage-client";
import type {
  UsageDashboardClient,
  UsageDashboardClientOptions,
} from "@octant/client-runtime/usage-dashboard-client";
import { createWorkMutationClient } from "@octant/client-runtime/work-mutation-client";
import { createWorkOverviewClient } from "@octant/client-runtime/work-overview-client";
import { createWorkRequestClient } from "@octant/client-runtime/work-request-client";
import { createWorkResearchClient } from "@octant/client-runtime/work-research-client";
import {
  createWorkThreadClient,
  type WorkThreadClient,
} from "@octant/client-runtime/work-thread-client";
import { createWorkTurnClient, type WorkTurnClient } from "@octant/client-runtime/work-turn-client";

export interface CreateLaunchedShellClientsOptions {
  readonly serverUrl: string;
  readonly windowCapability: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly onUnauthorized?: () => Promise<void>;
  readonly agentProfileClient: AgentProfileClient | undefined;
  readonly agentRunClient: AgentRunClient | undefined;
  readonly agentRunSettingsClient: AgentRunSettingsClient | undefined;
  readonly nativeHarnessClient: NativeHarnessClient | undefined;
  readonly appleToolchainClient: AppleToolchainClient | undefined;
  readonly androidToolchainClient?: AndroidToolchainClient;
  readonly automationClient: AutomationClient | undefined;
  readonly browserAutomationClient: BrowserAutomationClient | undefined;
  readonly canvasClient: CanvasClient | undefined;
  readonly chatClient: ChatClient | undefined;
  readonly codeClient: CodeClient | undefined;
  readonly computerUseClient: ComputerUseClient | undefined;
  readonly contextClient: ContextClient | undefined;
  readonly extensionClient: ExtensionClient | undefined;
  readonly hostClient: HostClient | undefined;
  readonly navigatorAssistantClient: NavigatorAssistantClient | undefined;
  readonly planClient: PlanClient | undefined;
  readonly shipClient: ShipClient | undefined;
  readonly todoClient?: TodoClient | undefined;
  readonly todoListHostClient?: TodoListHostClient | undefined;
  readonly workThreadClient: WorkThreadClient | undefined;
  readonly threadSearchClient?: ThreadSearchClient | undefined;
  readonly workTurnClient: WorkTurnClient | undefined;
}

export interface LaunchedShellClients {
  readonly agentProfileClient: AgentProfileClient;
  readonly agentRunClient: AgentRunClient;
  readonly agentRunSettingsClient: AgentRunSettingsClient;
  readonly agentMessageClient: AgentMessageClient;
  readonly threadReadPositionClient: ThreadReadPositionClient;
  readonly nativeHarnessClient: NativeHarnessClient;
  readonly appleToolchainClient: AppleToolchainClient;
  readonly androidToolchainClient: AndroidToolchainClient;
  readonly automationClient: AutomationClient;
  readonly automationNotificationClient: AutomationNotificationClient;
  readonly scriptedWorkflowClient: ScriptedWorkflowClient;
  readonly browserAutomationClient: BrowserAutomationClient;
  readonly canvasClient: CanvasClient;
  /** Absent where the base URL is one the client refuses; the spend cap is local-window only. */
  readonly desktopPaneClient: DesktopPaneClient | undefined;
  readonly chatClient: ChatClient;
  readonly codeClient: CodeClient;
  readonly computerUseClient: ComputerUseClient;
  readonly contextClient: ContextClient;
  readonly diagnosticsExportClient: DiagnosticsExportClient;
  readonly extensionClient: ExtensionClient;
  readonly folderBrowseClient: FolderBrowseClient;
  readonly githubCloneClient: GithubCloneClient;
  readonly githubTransport: ReturnType<typeof createGithubClient>;
  readonly goalClient: ReturnType<typeof createGoalClient>;
  readonly projectBrowserClient: ReturnType<typeof createProjectBrowserClient>;
  readonly projectTerminalClient: ReturnType<typeof createProjectTerminalClient>;
  readonly followUpSuggestionClient: ReturnType<typeof createFollowUpSuggestionClient>;
  readonly sideTaskClient: ReturnType<typeof createSideTaskClient>;
  readonly finishedReceiptClient: ReturnType<typeof createFinishedReceiptClient>;
  readonly threadNotesClient: ReturnType<typeof createThreadNotesClient>;
  readonly goalLoopClient: GoalLoopClient;
  readonly hostClient: HostClient;
  readonly hostResourceClient: HostResourceClient;
  readonly threadSearchClient: ThreadSearchClient;
  readonly hostControlClient: ReturnType<typeof createHostControlClient>;
  readonly safeNetworksClient: SafeNetworksClient;
  readonly serviceOfferClient: ReturnType<typeof createServiceOfferClient>;
  readonly imageGenerationClient: ImageGenerationClient;
  readonly videoGenerationClient: VideoGenerationClient;
  readonly speechClient: ReturnType<typeof createSpeechClient>;
  readonly linearTransport: ReturnType<typeof createIntegrationClient>;
  readonly machineChangeClient: ReturnType<typeof createMachineChangeClient>;
  readonly navigatorAssistantClient: NavigatorAssistantClient | undefined;
  /** Absent off a local host: the read spans every Project and is local-window only. */
  readonly pendingRequestClient: PendingRequestClient | undefined;
  readonly planClient: PlanClient;
  readonly previewClient: ReturnType<typeof createPreviewClient>;
  readonly providerUsageLimitsClient:
    | ReturnType<typeof createProviderUsageLimitsClient>
    | undefined;
  /** Absent off a local host: choosing a sync store is host authority. */
  readonly replicaStoreSettingsClient: ReplicaStoreSettingsClient | undefined;
  /** Absent off a local host: linking a secret store is host authority. */
  readonly secretStoresClient: SecretStoresClient | undefined;
  /** Absent when the base URL is one the client refuses; the registry is local-window only. */
  readonly shieldServersClient: ShieldServersClient | undefined;
  /** Settings › Skills & Extensions › Claude and Codex; absent off this computer. */
  readonly providerToolingClient: ProviderToolingClient | undefined;
  /** Absent when the base URL is one the client refuses; the catalog is local-window only. */
  readonly serverProjectsClient: ServerProjectsClient | undefined;
  /** Absent off a local host: creating, joining, and revoking are host authority. */
  readonly replicaMembershipClient: ReplicaMembershipClient | undefined;
  /** Read-only sync status, for a client that is not on the host. */
  readonly replicaSyncStatusClient: ReplicaSyncStatusClient;
  readonly shipClient: ShipClient;
  readonly usageClient: UsageClient;
  readonly benchmarksClient: BenchmarksClient;
  readonly localUsageHistoryClient: LocalUsageHistoryClient | undefined;
  readonly usageDashboardClient: UsageDashboardClient;
  readonly spendCeilingClient: SpendCeilingClient;
  readonly pullRequestReviewClient: PullRequestReviewClient;
  readonly agentGrantClient: AgentGrantClient;
  /** The local server this window talks to, which Agent access gives an app to sign in at. */
  readonly serverUrl?: string;
  readonly protectedFilesClient: ProtectedFilesClient;
  readonly newDeviceAlertsClient: NewDeviceAlertsClient;
  /** Access activity's clients are made where they are shown, in their own chunks. */
  readonly accessActivityPort: AccessActivityPort;
  readonly blockedToolsClient: BlockedToolsClient;
  readonly sandboxRestrictionsClient: SandboxRestrictionsClient;
  /**
   * What Settings builds its worktree client from. The client is made there, in
   * the lazily loaded Settings, so a first load carries none of it.
   */
  readonly archivedWorktreesPort: ArchivedWorktreesClientOptions;
  readonly diskCleanupClient: DiskCleanupClient;
  readonly personMemoryClient: PersonMemoryClient;
  readonly todoClient: TodoClient;
  readonly todoListHostClient: TodoListHostClient;
  readonly octantInstructionsClient: OctantInstructionsClient;
  readonly workMutationClient: ReturnType<typeof createWorkMutationClient>;
  readonly workOverviewClient: ReturnType<typeof createWorkOverviewClient>;
  readonly workRequestClient: ReturnType<typeof createWorkRequestClient>;
  readonly workResearchClient: ReturnType<typeof createWorkResearchClient>;
  readonly workThreadClient: WorkThreadClient;
  readonly workTurnClient: WorkTurnClient;
}

export function createLaunchedShellClients(
  options: CreateLaunchedShellClientsOptions,
): LaunchedShellClients {
  const fetch = createRequestCoordinator({
    fetch: options.fetch ?? globalThis.fetch,
    ...(options.onUnauthorized === undefined ? {} : { onUnauthorized: options.onUnauthorized }),
  });
  const port = {
    baseUrl: options.serverUrl,
    fetch,
    windowCapability: options.windowCapability,
  };

  // Navigator is host-owned and loopback-only. A base URL the client refuses
  // leaves the surface without one, which the panel reports as "not available
  // on this host" rather than pretending to a conversation it cannot reach.
  let navigatorAssistantClient: NavigatorAssistantClient | undefined =
    options.navigatorAssistantClient;
  if (navigatorAssistantClient === undefined) {
    try {
      navigatorAssistantClient = createNavigatorAssistantClient(port);
    } catch {
      navigatorAssistantClient = undefined;
    }
  }

  let providerUsageLimitsClient: ReturnType<typeof createProviderUsageLimitsClient> | undefined;
  try {
    providerUsageLimitsClient = createProviderUsageLimitsClient(port);
  } catch {
    // Provider limit facts are a local-host capability. Remote clients keep
    // the rest of Settings usable and omit this optional panel.
    providerUsageLimitsClient = undefined;
  }

  let pendingRequestClient: PendingRequestClient | undefined;
  try {
    pendingRequestClient = createPendingRequestClient(port);
  } catch {
    // A base URL that names no host leaves Needs you out; a paired device
    // reads the list from its host under its own scope.
    pendingRequestClient = undefined;
  }

  let desktopPaneClient: DesktopPaneClient | undefined;
  try {
    desktopPaneClient = createDesktopPaneClient(port);
  } catch {
    // The host answers the spend cap only to a local window; a base URL the
    // client refuses leaves Settings without the section rather than broken.
    desktopPaneClient = undefined;
  }

  let replicaStoreSettingsClient: ReplicaStoreSettingsClient | undefined;
  try {
    replicaStoreSettingsClient = createReplicaStoreSettingsClient(port);
  } catch {
    // Choosing where artifact versions sync to is host authority; a client on
    // any other host leaves Settings › Sync saying so.
    replicaStoreSettingsClient = undefined;
  }

  let shieldServersClient: ShieldServersClient | undefined;
  try {
    shieldServersClient = createShieldServersClient(port);
  } catch {
    // The registry is host authority; a client the base URL refuses leaves
    // Settings › Servers saying so.
    shieldServersClient = undefined;
  }

  // Changing an account's own tools is host authority: the client holds the
  // window capability, so only the window on this computer has one.
  const providerToolingClient: ProviderToolingClient | undefined =
    createLazyProviderToolingClient(port);

  let serverProjectsClient: ServerProjectsClient | undefined;
  try {
    serverProjectsClient = createServerProjectsClient(port);
  } catch {
    // The catalog is host authority, as the registry is.
    serverProjectsClient = undefined;
  }

  let secretStoresClient: SecretStoresClient | undefined;
  try {
    secretStoresClient = createSecretStoresClient(port);
  } catch {
    // Linking a secret store is host authority; a client on any other host
    // leaves Settings › Secret stores saying so.
    secretStoresClient = undefined;
  }

  let replicaMembershipClient: ReplicaMembershipClient | undefined;
  try {
    replicaMembershipClient = createReplicaMembershipClient(port);
  } catch {
    // Membership is host authority too; off the host, Settings › Sync reads
    // status through the status client and offers nothing to change.
    replicaMembershipClient = undefined;
  }

  const localTodos = createTodoClient(port);
  return {
    agentProfileClient: options.agentProfileClient ?? createAgentProfileClient(port),
    agentRunClient: options.agentRunClient ?? createAgentRunClient(port),
    agentRunSettingsClient: options.agentRunSettingsClient ?? createAgentRunSettingsClient(port),
    agentMessageClient: createLazyAgentMessageClient(port),
    appleToolchainClient: options.appleToolchainClient ?? createLazyAppleToolchainClient(port),
    androidToolchainClient:
      options.androidToolchainClient ?? createLazyAndroidToolchainClient(port),
    automationClient: options.automationClient ?? createLazyAutomationClient(port),
    automationNotificationClient: createLazyAutomationNotificationClient(port),
    scriptedWorkflowClient: createLazyScriptedWorkflowClient(port),
    browserAutomationClient: options.browserAutomationClient ?? createBrowserAutomationClient(port),
    canvasClient: options.canvasClient ?? createLazyCanvasClient(port),
    desktopPaneClient,
    chatClient: options.chatClient ?? createChatClient(port),
    codeClient: options.codeClient ?? createCodeClient(port),
    computerUseClient: options.computerUseClient ?? createLazyComputerUseClient(port),
    contextClient: options.contextClient ?? createContextClient(port),
    diagnosticsExportClient: createLazyDiagnosticsExportClient(port),
    extensionClient: options.extensionClient ?? createExtensionClient(port),
    folderBrowseClient: createLazyFolderBrowseClient(port),
    githubCloneClient: createLazyGithubCloneClient(port),
    githubTransport: createGithubClient(port),
    goalClient: createGoalClient(port),
    projectBrowserClient: createProjectBrowserClient(port),
    projectTerminalClient: createProjectTerminalClient(port),
    followUpSuggestionClient: createFollowUpSuggestionClient(port),
    sideTaskClient: createSideTaskClient(port),
    finishedReceiptClient: createFinishedReceiptClient(port),
    threadNotesClient: createThreadNotesClient(port),
    threadReadPositionClient: createThreadReadPositionClient(port),
    goalLoopClient: createLazyGoalLoopClient(port),
    hostClient: options.hostClient ?? createHostClient({ baseUrl: options.serverUrl, fetch }),
    hostResourceClient: createHostResourceClient({
      baseUrl: options.serverUrl,
      fetch,
      windowCapability: options.windowCapability,
    }),
    threadSearchClient: options.threadSearchClient ?? createThreadSearchClient(port),
    hostControlClient: createHostControlClient(port),
    safeNetworksClient: createLazySafeNetworksClient(port),
    imageGenerationClient: createLazyImageGenerationClient(port),
    videoGenerationClient: createLazyVideoGenerationClient(port),
    serviceOfferClient: createServiceOfferClient(port),
    speechClient: createSpeechClient(port),
    linearTransport: createIntegrationClient({ ...port, slug: "linear" }),
    machineChangeClient: createMachineChangeClient(port),
    nativeHarnessClient: options.nativeHarnessClient ?? createNativeHarnessClient(port),
    navigatorAssistantClient,
    pendingRequestClient,
    planClient: options.planClient ?? createPlanClient(port),
    previewClient: createPreviewClient(port),
    providerUsageLimitsClient,
    replicaStoreSettingsClient,
    secretStoresClient,
    shieldServersClient,
    providerToolingClient,
    serverProjectsClient,
    replicaMembershipClient,
    replicaSyncStatusClient: createLazyReplicaSyncStatusClient(port),
    shipClient: options.shipClient ?? createShipClient(port),
    usageClient: createLazyUsageClient(port),
    benchmarksClient: createLazyBenchmarksClient(port),
    usageDashboardClient: createLazyUsageDashboardClient(port),
    spendCeilingClient: createLazySpendCeilingClient(port),
    pullRequestReviewClient: createLazyPullRequestReviewClient(port),
    agentGrantClient: createLazyAgentGrantClient(port),
    serverUrl: options.serverUrl,
    protectedFilesClient: createLazyProtectedFilesClient(port),
    newDeviceAlertsClient: createNewDeviceAlertsClient(port),
    accessActivityPort: port,
    blockedToolsClient: createLazyBlockedToolsClient(port),
    sandboxRestrictionsClient: createLazySandboxRestrictionsClient(port),
    archivedWorktreesPort: port,
    diskCleanupClient: createLazyDiskCleanupClient(port),
    personMemoryClient: createLazyPersonMemoryClient(port),
    todoClient: options.todoClient ?? localTodos,
    todoListHostClient: options.todoListHostClient ?? localTodos,
    octantInstructionsClient: createLazyOctantInstructionsClient(port),
    localUsageHistoryClient:
      providerUsageLimitsClient === undefined ? undefined : createLazyLocalUsageHistoryClient(port),
    workMutationClient: createWorkMutationClient(port),
    workOverviewClient: createWorkOverviewClient(port),
    workRequestClient: createWorkRequestClient(port),
    workResearchClient: createWorkResearchClient(port),
    workThreadClient: options.workThreadClient ?? createWorkThreadClient(port),
    workTurnClient: options.workTurnClient ?? createWorkTurnClient(port),
  };
}

/**
 * Loads the automation wire client and its schemas on first automation call so
 * the initial shell chunk does not pay for automation codecs until needed.
 */
function createLazyAutomationClient(options: AutomationClientOptions): Required<AutomationClient> {
  let clientPromise: Promise<AutomationClient> | undefined;
  const load = (): Promise<AutomationClient> => {
    clientPromise ??= import("@octant/client-runtime/automation-client")
      .then(({ createAutomationClient }) => createAutomationClient(options))
      .catch((error: unknown) => {
        clientPromise = undefined;
        throw error;
      });
    return clientPromise;
  };
  return {
    eventSources(signal) {
      return load().then((client) => {
        if (client.eventSources === undefined) return [];
        return client.eventSources(signal);
      });
    },
    webhookDeliveries(automationId, deliveryId, signal) {
      return load().then((client) => {
        if (client.webhookDeliveries === undefined) {
          throw new Error("Webhook deliveries are unavailable.");
        }
        return client.webhookDeliveries(automationId, deliveryId, signal);
      });
    },
    listFinishWaitTargets(signal) {
      return load().then((client) => {
        if (client.listFinishWaitTargets === undefined) {
          throw new Error("Finish-wait threads are unavailable.");
        }
        return client.listFinishWaitTargets(signal);
      });
    },
    list(input, signal) {
      return load().then((client) => client.list(input, signal));
    },
    get(automationId, signal, context) {
      return load().then((client) => client.get(automationId, signal, context));
    },
    history(input, signal) {
      return load().then((client) => client.history(input, signal));
    },
    execute(command, signal) {
      return load().then((client) => client.execute(command, signal));
    },
    followUp(request, signal) {
      return load().then((client) => client.followUp(request, signal));
    },
    createThreadRoutine(request, signal) {
      return load().then((client) => client.createThreadRoutine(request, signal));
    },
    listProposals(signal) {
      return load().then((client) => client.listProposals(signal));
    },
    decideProposal(decision, signal) {
      return load().then((client) => client.decideProposal(decision, signal));
    },
  };
}

/**
 * Loads the Apple toolchain client and its schemas on first Apple workbench or
 * Simulator call so initial shell boot does not parse Apple device codecs.
 */
function createLazyAppleToolchainClient(
  options: AppleToolchainClientOptions,
): AppleToolchainClient {
  let clientPromise: Promise<AppleToolchainClient> | undefined;
  const load = (): Promise<AppleToolchainClient> => {
    clientPromise ??= import("@octant/client-runtime/apple-toolchain-client")
      .then(({ createAppleToolchainClient }) => createAppleToolchainClient(options))
      .catch((error: unknown) => {
        clientPromise = undefined;
        throw error;
      });
    return clientPromise;
  };
  return {
    discover: (request, signal) => load().then((client) => client.discover(request, signal)),
    execute: (request, signal) => load().then((client) => client.execute(request, signal)),
    cancel: (request, signal) => load().then((client) => client.cancel(request, signal)),
    snapshot: (request, signal) => load().then((client) => client.snapshot(request, signal)),
    readScreenshot: (request, signal) =>
      load().then((client) => client.readScreenshot(request, signal)),
    watchScreen: (request, signal) => load().then((client) => client.watchScreen(request, signal)),
  };
}

/**
 * Loads the Android toolchain client and its schemas on first emulator call so
 * initial shell boot does not parse Android device codecs.
 */
function createLazyAndroidToolchainClient(
  options: AndroidToolchainClientOptions,
): AndroidToolchainClient {
  let clientPromise: Promise<AndroidToolchainClient> | undefined;
  const load = (): Promise<AndroidToolchainClient> => {
    clientPromise ??= import("@octant/client-runtime/android-toolchain-client")
      .then(({ createAndroidToolchainClient }) => createAndroidToolchainClient(options))
      .catch((error: unknown) => {
        clientPromise = undefined;
        throw error;
      });
    return clientPromise;
  };
  return {
    discover: (request, signal) => load().then((client) => client.discover(request, signal)),
    execute: (request, signal) => load().then((client) => client.execute(request, signal)),
    cancel: (request, signal) => load().then((client) => client.cancel(request, signal)),
    snapshot: (request, signal) => load().then((client) => client.snapshot(request, signal)),
    readScreenshot: (request, signal) =>
      load().then((client) => client.readScreenshot(request, signal)),
    watchScreen: (request, signal) => load().then((client) => client.watchScreen(request, signal)),
  };
}

/**
 * Loads the benchmarks client and its schemas on first benchmark read or run so
 * initial shell boot does not parse benchmark contracts until opened.
 */
function createLazyBenchmarksClient(options: BenchmarksClientOptions): BenchmarksClient {
  let clientPromise: Promise<BenchmarksClient> | undefined;
  const load = (): Promise<BenchmarksClient> => {
    clientPromise ??= import("@octant/client-runtime/benchmarks-client")
      .then(({ createBenchmarksClient }) => createBenchmarksClient(options))
      .catch((error: unknown) => {
        clientPromise = undefined;
        throw error;
      });
    return clientPromise;
  };
  return {
    advice: (request) => load().then((client) => client.advice(request)),
    listSuites: () => load().then((client) => client.listSuites()),
    saveSuite: (request) => load().then((client) => client.saveSuite(request)),
    deleteSuite: (request) => load().then((client) => client.deleteSuite(request)),
    listRuns: (request) => load().then((client) => client.listRuns(request)),
    readRun: (request) => load().then((client) => client.readRun(request)),
    startRun: (request) => load().then((client) => client.startRun(request)),
    cancelRun: (request) => load().then((client) => client.cancelRun(request)),
    purgeRun: (request) => load().then((client) => client.purgeRun(request)),
    rateCell: (request) => load().then((client) => client.rateCell(request)),
    history: (request) => load().then((client) => client.history(request)),
    exportRun: (request) => load().then((client) => client.exportRun(request)),
  };
}

function lazyClientLoader<T>(loadModule: () => Promise<T>): () => Promise<T> {
  let promise: Promise<T> | undefined;
  return () => {
    promise ??= loadModule().catch((error: unknown) => {
      promise = undefined;
      throw error;
    });
    return promise;
  };
}

function createLazySandboxRestrictionsClient(options: {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}): SandboxRestrictionsClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/sandbox-restrictions-client").then(
      ({ createSandboxRestrictionsClient }) => createSandboxRestrictionsClient(options),
    ),
  );
  return {
    settings: (scope, signal) => load().then((client) => client.settings(scope, signal)),
    change: (command, signal) => load().then((client) => client.change(command, signal)),
  };
}

function createLazyBlockedToolsClient(options: BlockedToolsClientOptions): BlockedToolsClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/blocked-tools-client").then(({ createBlockedToolsClient }) =>
      createBlockedToolsClient(options),
    ),
  );
  return {
    settings: (signal) => load().then((client) => client.settings(signal)),
    change: (command, signal) => load().then((client) => client.change(command, signal)),
  };
}

function createLazyOctantInstructionsClient(
  options: OctantInstructionsClientOptions,
): OctantInstructionsClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/octant-instructions-client").then(
      ({ createOctantInstructionsClient }) => createOctantInstructionsClient(options),
    ),
  );
  return {
    read: (signal) => load().then((client) => client.read(signal)),
    readProject: (projectId, signal) =>
      load().then((client) => client.readProject(projectId, signal)),
    change: (command, signal) => load().then((client) => client.change(command, signal)),
  };
}

function createLazyAgentMessageClient(options: AgentMessageClientOptions): AgentMessageClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/agent-message-client").then(({ createAgentMessageClient }) =>
      createAgentMessageClient(options),
    ),
  );
  return {
    facts: () => load().then((client) => client.facts()),
  };
}

function createLazyComputerUseClient(options: ComputerUseClientOptions): ComputerUseClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/computer-use-client").then(({ createComputerUseClient }) =>
      createComputerUseClient(options),
    ),
  );
  return {
    list: (signal) => load().then((client) => client.list(signal)),
    inspect: (request, signal) => load().then((client) => client.inspect(request, signal)),
    decide: (request, signal) => load().then((client) => client.decide(request, signal)),
    stop: (request, signal) => load().then((client) => client.stop(request, signal)),
  };
}

function createLazyDiagnosticsExportClient(
  options: DiagnosticsExportClientOptions,
): DiagnosticsExportClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/diagnostics-export-client").then(
      ({ createDiagnosticsExportClient }) => createDiagnosticsExportClient(options),
    ),
  );
  return {
    exportEvidence: (request) => load().then((client) => client.exportEvidence(request)),
    readJournalGrowth: () => load().then((client) => client.readJournalGrowth()),
    readSupportBundlePreview: () => load().then((client) => client.readSupportBundlePreview()),
    exportSupportBundle: (request) => load().then((client) => client.exportSupportBundle(request)),
  };
}

function createLazyProtectedFilesClient(
  options: ProtectedFilesClientOptions,
): ProtectedFilesClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/protected-files-client").then(({ createProtectedFilesClient }) =>
      createProtectedFilesClient(options),
    ),
  );
  return {
    settings: (signal) => load().then((client) => client.settings(signal)),
    change: (command, signal) => load().then((client) => client.change(command, signal)),
  };
}

function createLazyDiskCleanupClient(options: DiskCleanupClientOptions): DiskCleanupClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/disk-cleanup-client").then(({ createDiskCleanupClient }) =>
      createDiskCleanupClient(options),
    ),
  );
  return {
    worktrees: (signal) => load().then((client) => client.worktrees(signal)),
    scanWorktrees: (signal) => load().then((client) => client.scanWorktrees(signal)),
    removeWorktree: (request, signal) =>
      load().then((client) => client.removeWorktree(request, signal)),
    xcodeBuildData: (signal) => load().then((client) => client.xcodeBuildData(signal)),
    removeXcodeBuildData: (names, signal) =>
      load().then((client) => client.removeXcodeBuildData(names, signal)),
  };
}

/**
 * The workflow client and its schemas load on the first workflow call, so the
 * shell's start-up chunk carries none of them.
 */
function createLazyScriptedWorkflowClient(
  options: ScriptedWorkflowClientOptions,
): ScriptedWorkflowClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/scripted-workflow-client").then(
      ({ createScriptedWorkflowClient }) => createScriptedWorkflowClient(options),
    ),
  );
  return {
    definitions: (input, signal) => load().then((client) => client.definitions(input, signal)),
    definition: (input, signal) => load().then((client) => client.definition(input, signal)),
    runs: (input, signal) => load().then((client) => client.runs(input, signal)),
    run: (input, signal) => load().then((client) => client.run(input, signal)),
    step: (input, signal) => load().then((client) => client.step(input, signal)),
    revision: (input, signal) => load().then((client) => client.revision(input, signal)),
    turnOwner: (input, signal) => load().then((client) => client.turnOwner(input, signal)),
    command: (command, signal) => load().then((client) => client.command(command, signal)),
  };
}

function createLazyPersonMemoryClient(options: PersonMemoryClientOptions): PersonMemoryClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/person-memory-client").then(({ createPersonMemoryClient }) =>
      createPersonMemoryClient(options),
    ),
  );
  return {
    read: (signal) => load().then((client) => client.read(signal)),
    change: (command, signal) => load().then((client) => client.change(command, signal)),
  };
}

function createLazyProviderToolingClient(
  options: ProviderToolingClientOptions,
): ProviderToolingClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/provider-tooling-client").then(
      ({ createProviderToolingClient }) => createProviderToolingClient(options),
    ),
  );
  return {
    list: (providerInstanceId) => load().then((client) => client.list(providerInstanceId)),
    plan: (providerInstanceId, request) =>
      load().then((client) => client.plan(providerInstanceId, request)),
    apply: (request) => load().then((client) => client.apply(request)),
    cancel: (planId) => load().then((client) => client.cancel(planId)),
    planReadOnly: () => load().then((client) => client.planReadOnly()),
    setPlanReadOnly: (command) => load().then((client) => client.setPlanReadOnly(command)),
  };
}

function createLazyReplicaSyncStatusClient(
  options: ReplicaSyncStatusClientOptions,
): ReplicaSyncStatusClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/replica-sync-status-client").then(
      ({ createReplicaSyncStatusClient }) => createReplicaSyncStatusClient(options),
    ),
  );
  return {
    read: (signal) => load().then((client) => client.read(signal)),
  };
}

function createLazyGithubCloneClient(options: GithubCloneClientOptions): GithubCloneClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/github-clone-client").then(({ createGithubCloneClient }) =>
      createGithubCloneClient(options),
    ),
  );
  return {
    execute: (command) => load().then((client) => client.execute(command)),
    listOperations: () => load().then((client) => client.listOperations()),
  };
}

function createLazyGoalLoopClient(options: GoalLoopClientOptions): GoalLoopClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/goal-loop-client").then(({ createGoalLoopClient }) =>
      createGoalLoopClient(options),
    ),
  );
  return {
    read: (threadId, signal) => load().then((client) => client.read(threadId, signal)),
    execute: (command, signal) => load().then((client) => client.execute(command, signal)),
  };
}

function createLazySafeNetworksClient(options: SafeNetworksClientOptions): SafeNetworksClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/safe-networks-client").then(({ createSafeNetworksClient }) =>
      createSafeNetworksClient(options),
    ),
  );
  return {
    read: (projectId, signal) => load().then((client) => client.read(projectId, signal)),
    command: (command, projectId, signal) =>
      load().then((client) => client.command(command, projectId, signal)),
  };
}

function createLazyImageGenerationClient(
  options: ImageGenerationClientOptions,
): ImageGenerationClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/image-generation-client").then(
      ({ createImageGenerationClient }) => createImageGenerationClient(options),
    ),
  );
  return {
    profiles: () => load().then((client) => client.profiles()),
    list: (input) => load().then((client) => client.list(input)),
    enqueue: (request) => load().then((client) => client.enqueue(request)),
    get: (jobId) => load().then((client) => client.get(jobId)),
    cancel: (jobId) => load().then((client) => client.cancel(jobId)),
    artifact: (jobId, attachmentId) =>
      load().then((client) => client.artifact(jobId, attachmentId)),
    save: (input) => load().then((client) => client.save(input)),
  };
}

function createLazyVideoGenerationClient(
  options: VideoGenerationClientOptions,
): VideoGenerationClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/video-generation-client").then(
      ({ createVideoGenerationClient }) => createVideoGenerationClient(options),
    ),
  );
  return {
    list: (input) => load().then((client) => client.list(input)),
    stop: (jobId) => load().then((client) => client.stop(jobId)),
    clipUrl: (jobId, signal) => load().then((client) => client.clipUrl(jobId, signal)),
  };
}

function createLazyFolderBrowseClient(options: FolderBrowseClientOptions): FolderBrowseClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/folder-browse-client").then(({ createFolderBrowseClient }) =>
      createFolderBrowseClient(options),
    ),
  );
  return {
    browse: (request) => load().then((client) => client.browse(request)),
    select: (request) => load().then((client) => client.select(request)),
  };
}

function createLazyAutomationNotificationClient(
  options: AutomationNotificationClientOptions,
): AutomationNotificationClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/automation-notification-client").then(
      ({ createAutomationNotificationClient }) => createAutomationNotificationClient(options),
    ),
  );
  return {
    preferences: () => load().then((client) => client.preferences()),
    status: () => load().then((client) => client.status()),
    deliveries: (input) => load().then((client) => client.deliveries(input)),
    update: (input) => load().then((client) => client.update(input)),
  };
}

function createLazyUsageDashboardClient(
  options: UsageDashboardClientOptions,
): UsageDashboardClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/usage-dashboard-client").then(({ createUsageDashboardClient }) =>
      createUsageDashboardClient(options),
    ),
  );
  return {
    load: (request, signal) => load().then((client) => client.load(request, signal)),
  };
}

function createLazyUsageClient(options: UsageClientOptions): UsageClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/usage-client").then(({ createUsageClient }) =>
      createUsageClient(options),
    ),
  );
  return {
    query: (request) => load().then((client) => client.query(request)),
    diagnostics: (request) => load().then((client) => client.diagnostics(request)),
    hostHealth: (request) => load().then((client) => client.hostHealth(request)),
    export: (request) => load().then((client) => client.export(request)),
    reset: (request) => load().then((client) => client.reset(request)),
    retain: (request) => load().then((client) => client.retain(request)),
  };
}

function createLazyAgentGrantClient(options: AgentGrantClientOptions): AgentGrantClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/agent-grant-client").then(({ createAgentGrantClient }) =>
      createAgentGrantClient(options),
    ),
  );
  return {
    grants: (signal) => load().then((client) => client.grants(signal)),
    revoke: (request) => load().then((client) => client.revoke(request)),
    threads: (signal) => load().then((client) => client.threads(signal)),
    command: (command) => load().then((client) => client.command(command)),
  };
}

function createLazyPullRequestReviewClient(
  options: PullRequestReviewClientOptions,
): PullRequestReviewClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/pull-request-review-client").then(
      ({ createPullRequestReviewClient }) => createPullRequestReviewClient(options),
    ),
  );
  return {
    transport: options,
    queryProject: (projectId, signal) =>
      load().then((client) => client.queryProject(projectId, signal)),
    updateProject: (command, signal) =>
      load().then((client) => client.updateProject(command, signal)),
    queryThread: (threadId, signal) =>
      load().then((client) => client.queryThread(threadId, signal)),
    updateThread: (command, signal) =>
      load().then((client) => client.updateThread(command, signal)),
    queryPullRequest: (input, signal) =>
      load().then((client) => client.queryPullRequest(input, signal)),
    updatePullRequest: (command, signal) =>
      load().then((client) => client.updatePullRequest(command, signal)),
  };
}

function createLazySpendCeilingClient(options: SpendCeilingClientOptions): SpendCeilingClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/spend-ceiling-client").then(({ createSpendCeilingClient }) =>
      createSpendCeilingClient(options),
    ),
  );
  return {
    snapshot: (input) => load().then((client) => client.snapshot(input)),
    execute: (command, signal) => load().then((client) => client.execute(command, signal)),
  };
}

function createLazyLocalUsageHistoryClient(
  options: LocalUsageHistoryClientOptions,
): LocalUsageHistoryClient {
  const load = lazyClientLoader(() =>
    import("@octant/client-runtime/provider-usage-history-client").then(
      ({ createLocalUsageHistoryClient }) => createLocalUsageHistoryClient(options),
    ),
  );
  return {
    load: (request, signal) => load().then((client) => client.load(request, signal)),
  };
}

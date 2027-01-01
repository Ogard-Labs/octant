import { THREAD_ROUTE, THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import { dispatchNativeWindowRequest } from "../nativeWindowRequest";
import { stallAttribution } from "../stallAttribution";
import { observedRpcLatency, slowRequestRoute, withServerTiming } from "../latencyStatsProjection";
import { createAuthenticatedProductDispatch } from "../authenticatedProductRoutes";
import { compareRemoteForwardListToClassifier } from "../remoteForwardListClassifierGate";
import { readHostIdentity } from "../persistence/remoteAccessProjection";
import { createHostResourceRouteHandler } from "../hostResourceRoutes";
import {
  createScriptedWorkflowRouteHandler,
  type ScriptedWorkflowRouteService,
} from "../scriptedWorkflows/scriptedWorkflowRoutes";
import { createAgentRunRouteHandler } from "../agentRun/agentRunRoutes";
import { createPrefixRouteDispatcher } from "./routeDispatch";
import type { ServerStart } from "./serverShape";
import type { ReplicaWiring } from "./replica";
import type { AuthorityWiring } from "./authority";
import type { AgentRunsWiring } from "./agentRuns";
import type { IntegrationsWiring } from "./integrations";
import type { UsageWiring } from "./usage";
import type { ComputerUseWiring } from "./computerUse";
import type { WorkspaceWiring } from "./workspace";
import type { ShipWiring } from "./ship";
import type { CheckoutThreadWiring } from "./checkoutThreads";
import type { ProvidersWiring } from "./providers";
import type { BrowserWiring } from "./browser";
import type { CheckoutRuntimeWiring } from "./checkoutRuntime";
import type { CheckoutToolingWiring } from "./checkoutTooling";
import type { HarnessWiring } from "./harness";
import type { FolderlessThreadWiring } from "./folderlessThreads";
import type { FolderThreadWiring } from "./folderThreads";
import type { ZenWiring } from "./zen";
import type { ContextWiring } from "./context";
import type { WorkFilesWiring } from "./workFiles";
import type { CanvasWiring } from "./canvas";
import type { AutomationWiring } from "./automation";
import type { WorkRequestsWiring } from "./workRequests";

export type RoutesDependencies = {
  readonly continueOnDesktopRoutes: (request: Request) => Promise<Response | undefined>;
  readonly projectHookRoutes: (request: Request) => Promise<Response | undefined>;
  /** Agent grant reads and revoke; answers nothing until the remote wiring binds it. */
  readonly agentGrantRoutes: (request: Request) => Promise<Response | undefined>;
  readonly conversationInputRoutes: (request: Request) => Promise<Response | undefined>;
  readonly threadNextMessagesRoutes: (request: Request) => Promise<Response | undefined>;
  /** The remote wiring's routes a paired device reaches; answers nothing until that wiring binds them. */
  readonly pairedDeviceRoutes: (request: Request) => Promise<Response | undefined>;
  readonly credentialRequestRoutes: (request: Request) => Promise<Response | undefined>;
  readonly commandCredentialRoutes: (request: Request) => Promise<Response | undefined>;
  readonly threadSecretRoutes: (request: Request) => Promise<Response | undefined>;
  readonly pairedThreadSecretRoutes: (request: Request) => Promise<Response | undefined>;
  readonly providerCloudSessionRoutes: (request: Request) => Promise<Response | undefined>;
  readonly storageRoutes: (request: Request) => Promise<Response | undefined>;
  readonly cloudDocumentRoutes: (request: Request) => Promise<Response | undefined>;
  /** The workflow service once the host has attached the engine; routes answer `workflows-unavailable` until then. */
  readonly scriptedWorkflowService?: () => ScriptedWorkflowRouteService | undefined;
} & Pick<ServerStart, "latencyStats" | "persistence"> &
  Pick<AgentRunsWiring, "agentRunRouteDependencies" | "agentRunSettingsRoutes"> &
  Pick<
    IntegrationsWiring,
    | "githubRoutes"
    | "issueActionRoutes"
    | "gitlabRoutes"
    | "integrationRoutes"
    | "safeNetworkRoutes"
    | "terminalSessionRoutes"
  > &
  Pick<
    UsageWiring,
    "diagnosticsExportRoutes" | "spendCeilingRoutes" | "usageDashboardRoutes" | "usageRoutes"
  > &
  Pick<
    ComputerUseWiring,
    "computerUseRoutes" | "desktopPaneRoutes" | "launchSessionRoutes" | "machineChangeRoutes"
  > &
  Pick<
    WorkspaceWiring,
    | "githubCloneRoutes"
    | "goalRoutes"
    | "planRoutes"
    | "playbookRoutes"
    | "projectBindingRoutes"
    | "replyDetailRoutes"
    | "shellRoutes"
    | "themeRoutes"
    | "threadFolderRoutes"
    | "threadReadPositionRoutes"
  > &
  Pick<ShipWiring, "shipRoutes"> &
  Pick<
    CheckoutThreadWiring,
    | "agentProfileRoutes"
    | "archivedWorktreeRoutes"
    | "diskCleanupRoutes"
    | "codeProjectAccess"
    | "folderBrowseRoutes"
    | "repositoryBootstrapRoutes"
    | "projectRoutes"
  > &
  Pick<
    ProvidersWiring,
    | "discoveryRoutes"
    | "extensionRoutes"
    | "providerToolingRoutes"
    | "localUsageHistoryRoutes"
    | "providerOAuthRoutes"
    | "providerRoutes"
    | "providerUsageLimitsRoutes"
  > &
  Pick<BrowserWiring, "productFeedbackRoutes" | "nativeBrowserPresentationRoutes"> &
  Pick<
    CheckoutRuntimeWiring,
    | "androidToolchainRoutes"
    | "appleToolchainRoutes"
    | "codePullRequestWaitRoutes"
    | "codeSessionRoutes"
    | "pullRequestReviewRoutes"
  > &
  Pick<
    CheckoutToolingWiring,
    | "codeCheckoutOpenRoutes"
    | "terminalPathTargetRoutes"
    | "codeExternalEditorRoutes"
    | "codeOperationApprovalRoutes"
    | "checkoutThreadRoutes"
    | "localServerRoutes"
    | "remoteServerGrantLocalRoutes"
  > &
  Pick<
    HarnessWiring,
    | "followUpSuggestionRoutes"
    | "nativeHarnessEgressRoutes"
    | "nativeHarnessRoutingRoutes"
    | "shieldServerRoutes"
    | "serverProjectRoutes"
    | "nativeHarnessSessionRoutes"
    | "sideTaskRoutes"
    | "finishedReceiptRoutes"
  > &
  Pick<
    FolderlessThreadWiring,
    | "folderlessThreadRoutes"
    | "linkedThreadRoutes"
    | "scaffoldRoutes"
    | "threadCheckpointRoutes"
    | "threadMentionRoutes"
    | "threadNotesRoutes"
    | "workspacePresetRoutes"
  > &
  Pick<
    FolderThreadWiring,
    | "fileMentionRoutes"
    | "goalLoopRoutes"
    | "threadExportRoutes"
    | "threadHandOffRoutes"
    | "threadMessageQueueRoutes"
    | "threadWakeupRoutes"
    | "workSessionRoutes"
  > &
  Pick<
    ZenWiring,
    "navigatorAssistantRoutes" | "folderTurnRoutes" | "zenBackgroundRoutes" | "zenRoutes"
  > &
  Pick<ContextWiring, "agentMessageRoutes" | "browserAutomationRoutes" | "contextRoutes"> &
  Pick<
    WorkFilesWiring,
    | "imageRoutes"
    | "videoRoutes"
    | "serviceOfferRoutes"
    | "previewHandoffBridgeRoutes"
    | "previewRoutes"
    | "speechRoutes"
    | "workFileListingRoutes"
    | "workMutationRoutes"
    | "workResearchRoutes"
  > &
  Pick<
    CanvasWiring,
    "artifactLibraryRoutes" | "artifactMirrorRoutes" | "canvasRoutes" | "snapshotCanvas"
  > &
  Pick<AutomationWiring, "automationNotificationRoutes" | "automationRoutes"> &
  Pick<
    WorkRequestsWiring,
    | "activeWorkRoutes"
    | "designSystemRoutes"
    | "fleetActivityRoutes"
    | "pendingRequestRoutes"
    | "sidebarBackgroundRoutes"
    | "workOverviewRoutes"
    | "workPromotionRoutes"
    | "workRequestRoutes"
    | "threadListRoutes"
    | "threadSearchRoutes"
    | "folderThreadRoutes"
  > &
  Pick<
    ReplicaWiring,
    | "replicaMembershipRoutes"
    | "replicaStoreSettingsRoutes"
    | "replicaSyncStatusRoutes"
    | "syncedArtifactRoutes"
  > &
  Pick<
    AuthorityWiring,
    | "personMemoryRoutes"
    | "protectedFilesRoutes"
    | "sandboxRestrictionsRoutes"
    | "windowAuthorityStore"
    | "todoRoutes"
    | "octantInstructionsRoutes"
    | "reviewFlowsRoutes"
  > & {
    readonly threadWaitsRoutes: (request: Request) => Promise<Response | undefined>;
  };

export function wireRoutes(deps: RoutesDependencies) {
  const {
    agentGrantRoutes,
    pairedDeviceRoutes,
    conversationInputRoutes,
    threadNextMessagesRoutes,
    credentialRequestRoutes,
    commandCredentialRoutes,
    threadSecretRoutes,
    pairedThreadSecretRoutes,
    providerCloudSessionRoutes,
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
    safeNetworkRoutes,
    planRoutes,
    playbookRoutes,
    previewHandoffBridgeRoutes,
    previewRoutes,
    productFeedbackRoutes,
    nativeBrowserPresentationRoutes,
    projectBindingRoutes,
    projectRoutes,
    projectHookRoutes,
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
    speechRoutes,
    spendCeilingRoutes,
    syncedArtifactRoutes,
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
    persistence,
    snapshotCanvas,
    windowAuthorityStore,
    scriptedWorkflowService,
  } = deps;
  const scriptedWorkflowRoutes = createScriptedWorkflowRouteHandler({
    windowAuthorityStore,
    service: scriptedWorkflowService ?? (() => undefined),
  });
  const agentRunRoutes = createAgentRunRouteHandler({
    ...agentRunRouteDependencies,
    snapshotCanvas,
  });
  const hostResourceRoutes = createHostResourceRouteHandler({
    windowAuthorityStore,
    dataDirectory: persistence.dataDirectory,
    hostId: () => readHostIdentity(persistence.connection)?.host_id,
  });

  // One route chain is shared by the loopback listener and the authenticated
  // remote gateway. The remote dispatcher binds the verified principal and
  // gives this chain a loopback-shaped internal request; individual handlers
  // resolve the bound context through principalRouteContext before effects.
  const dispatchProductRoutes = createPrefixRouteDispatcher([
    {
      segments: [
        "providers",
        "desktop",
        "remote",
        "host-control",
        "thread-external-content",
        "diagnostics",
        "shield",
        "new-device-alerts",
        "access-activity",
        "change-notices",
        "thread-move-requests",
        "thread-visitor-links",
        "usage",
      ],
      handle: pairedDeviceRoutes,
    },
    { segments: ["browser"], handle: nativeBrowserPresentationRoutes },
    { segments: ["host"], handle: hostResourceRoutes },
    { segments: ["conversation-inputs"], handle: conversationInputRoutes },
    { segments: ["replica-store"], handle: replicaStoreSettingsRoutes },
    { segments: ["replica-membership", "replica-sync"], handle: replicaMembershipRoutes },
    { segments: ["replica-membership", "replica-sync"], handle: replicaSyncStatusRoutes },
    { segments: ["desktop"], handle: projectBindingRoutes },
    { segments: ["desktop", "shell"], handle: launchSessionRoutes },
    { segments: ["machine"], handle: machineChangeRoutes },
    { segments: ["context"], handle: contextRoutes },
    { segments: ["projects"], handle: projectRoutes },
    { segments: ["threads"], handle: projectHookRoutes },
    { segments: ["agent-runs"], handle: agentRunRoutes },
    { segments: ["agent-run-settings"], handle: agentRunSettingsRoutes },
    { segments: ["native-harness"], handle: nativeHarnessRoutingRoutes },
    { segments: ["shield"], handle: shieldServerRoutes },
    {
      segments: [
        "server-projects",
        "server-project-forward",
        "server-project-listeners",
        "server-project-preview",
        "host",
        "cloud-machines",
      ],
      handle: serverProjectRoutes,
    },
    { segments: ["native-harness"], handle: nativeHarnessSessionRoutes },
    { segments: ["native-harness"], handle: nativeHarnessEgressRoutes },
    { segments: ["access"], handle: safeNetworkRoutes },
    { segments: ["follow-up-suggestions"], handle: followUpSuggestionRoutes },
    { segments: ["thread-next-messages"], handle: threadNextMessagesRoutes },
    { segments: ["side-tasks"], handle: sideTaskRoutes },
    { segments: ["finished-receipts"], handle: finishedReceiptRoutes },
    { segments: ["github"], handle: githubRoutes },
    { segments: ["issues"], handle: issueActionRoutes },
    { segments: ["gitlab"], handle: gitlabRoutes },
    { segments: ["integrations"], handle: integrationRoutes },
    { segments: ["credential-requests"], handle: credentialRequestRoutes },
    { segments: ["secret-stores"], handle: commandCredentialRoutes },
    { segments: ["thread-secrets"], handle: threadSecretRoutes },
    { segments: ["thread-secrets"], handle: pairedThreadSecretRoutes },
    { segments: ["github"], handle: githubCloneRoutes },
    { segments: ["agent-profiles"], handle: agentProfileRoutes },
    { segments: ["folders"], handle: folderBrowseRoutes },
    { segments: ["projects"], handle: repositoryBootstrapRoutes },
    { segments: ["linked-threads"], handle: linkedThreadRoutes },
    { segments: [THREAD_ROUTE.checkout, "desktop"], handle: codeOperationApprovalRoutes },
    { segments: ["desktop"], handle: codeCheckoutOpenRoutes },
    { segments: ["desktop"], handle: terminalPathTargetRoutes },
    { segments: ["desktop"], handle: codeExternalEditorRoutes },
    { segments: ["desktop"], handle: previewHandoffBridgeRoutes },
    { segments: [THREAD_ROUTE.checkout], handle: checkoutThreadRoutes },
    { segments: ["apple"], handle: appleToolchainRoutes },
    { segments: ["android"], handle: androidToolchainRoutes },
    { segments: ["providers"], handle: providerRoutes },
    { segments: ["providers", "desktop"], handle: providerOAuthRoutes },
    { segments: ["provider-usage-limits"], handle: providerUsageLimitsRoutes },
    { segments: ["providers"], handle: discoveryRoutes },
    { segments: [THREAD_ROUTE.text], handle: folderlessThreadRoutes },
    { segments: ["thread-message-queue"], handle: threadMessageQueueRoutes },
    { segments: ["thread-wakeups"], handle: threadWakeupRoutes },
    { segments: ["thread-waits"], handle: threadWaitsRoutes },
    {
      segments: ["work-live-tasks", "work-native-sessions"],
      handle: workSessionRoutes,
    },
    {
      segments: ["code-live-tasks", "code-native-sessions"],
      handle: codeSessionRoutes,
    },
    { segments: [THREAD_PROTOCOL.waitsSegment], handle: codePullRequestWaitRoutes },
    { segments: [THREAD_ROUTE.checkout], handle: pullRequestReviewRoutes },
    { segments: ["checkpoints"], handle: threadCheckpointRoutes },
    { segments: ["scaffolds"], handle: scaffoldRoutes },
    { segments: ["workspace-presets"], handle: workspacePresetRoutes },
    { segments: ["feedback"], handle: productFeedbackRoutes },
    { segments: ["search"], handle: threadSearchRoutes },
    { segments: [THREAD_ROUTE.folder], handle: folderThreadRoutes },
    { segments: [THREAD_ROUTE.folder], handle: folderTurnRoutes },
    { segments: [THREAD_ROUTE.folder], handle: workOverviewRoutes },
    { segments: ["design-systems"], handle: designSystemRoutes },
    { segments: [THREAD_ROUTE.folder], handle: workMutationRoutes },
    { segments: [THREAD_ROUTE.folder], handle: workFileListingRoutes },
    { segments: ["preview"], handle: previewRoutes },
    { segments: ["canvas"], handle: canvasRoutes },
    { segments: ["image", "offers"], handle: serviceOfferRoutes },
    { segments: ["image"], handle: imageRoutes },
    { segments: ["video"], handle: videoRoutes },
    { segments: ["provider-cloud"], handle: providerCloudSessionRoutes },
    { segments: ["desktop", "storage-folder-receipts"], handle: deps.storageRoutes },
    { segments: ["storage"], handle: deps.storageRoutes },
    { segments: ["cloud-documents"], handle: deps.cloudDocumentRoutes },
    { segments: ["speech"], handle: speechRoutes },
    { segments: ["reply-detail"], handle: replyDetailRoutes },
    { segments: ["artifacts"], handle: artifactLibraryRoutes },
    { segments: ["artifacts"], handle: artifactMirrorRoutes },
    { segments: ["artifacts"], handle: syncedArtifactRoutes },
    { segments: ["automations"], handle: automationRoutes },
    { segments: ["automation-notifications"], handle: automationNotificationRoutes },
    { segments: [THREAD_ROUTE.folder], handle: workPromotionRoutes },
    { segments: [THREAD_ROUTE.folder], handle: workRequestRoutes },
    { segments: ["pending-requests"], handle: pendingRequestRoutes },
    { segments: ["fleet-activity"], handle: fleetActivityRoutes },
    { segments: ["thread-list"], handle: threadListRoutes },
    { segments: ["active-work"], handle: activeWorkRoutes },
    { segments: ["theme"], handle: sidebarBackgroundRoutes },
    { segments: ["zen"], handle: zenBackgroundRoutes },
    { segments: ["zen"], handle: zenRoutes },
    { segments: ["navigator-assistant"], handle: navigatorAssistantRoutes },
    { segments: [THREAD_ROUTE.checkout], handle: localServerRoutes },
    { segments: [THREAD_ROUTE.checkout], handle: desktopPaneRoutes },
    { segments: ["server-proxy"], handle: remoteServerGrantLocalRoutes },
    { segments: ["thread-mentions"], handle: threadMentionRoutes },
    { segments: ["side-chats"], handle: threadMentionRoutes },
    { segments: ["thread-notes"], handle: threadNotesRoutes },
    { segments: ["file-mentions"], handle: fileMentionRoutes },
    { segments: ["spend-ceilings"], handle: spendCeilingRoutes },
    { segments: ["protected-files"], handle: protectedFilesRoutes },
    { segments: ["sandbox-restrictions"], handle: sandboxRestrictionsRoutes },
    { segments: [THREAD_ROUTE.checkout], handle: archivedWorktreeRoutes },
    { segments: ["apple", THREAD_ROUTE.checkout], handle: diskCleanupRoutes },
    { segments: ["person-memory"], handle: personMemoryRoutes },
    { segments: ["todos"], handle: todoRoutes },
    { segments: ["octant-instructions"], handle: octantInstructionsRoutes },
    { segments: ["review-flows"], handle: reviewFlowsRoutes },
    { segments: ["usage"], handle: usageDashboardRoutes },
    { segments: ["usage"], handle: localUsageHistoryRoutes },
    { segments: ["terminal-sessions"], handle: terminalSessionRoutes },
    { segments: ["usage"], handle: usageRoutes },
    { segments: ["diagnostics"], handle: diagnosticsExportRoutes },
    { segments: ["threads"], handle: threadExportRoutes },
    { segments: ["threads"], handle: threadHandOffRoutes },
    { segments: ["threads"], handle: threadReadPositionRoutes },
    { segments: ["threads"], handle: deps.continueOnDesktopRoutes },
    { segments: ["computer-use"], handle: computerUseRoutes },
    { segments: ["extensions"], handle: extensionRoutes },
    {
      segments: ["mcp-plan-read-only", "blocked-tools", "provider-tooling"],
      handle: providerToolingRoutes,
    },
    { segments: ["browser"], handle: browserAutomationRoutes },
    { segments: ["shell", "/"], handle: shellRoutes },
    { segments: ["ship"], handle: shipRoutes },
    { segments: ["goals"], handle: goalRoutes },
    { segments: ["goal-loops"], handle: goalLoopRoutes },
    { segments: ["plans"], handle: planRoutes },
    { segments: ["playbooks"], handle: playbookRoutes },
    { segments: ["workflows"], handle: scriptedWorkflowRoutes },
    { segments: [THREAD_ROUTE.folder], handle: workResearchRoutes },
    { segments: ["agent-messages"], handle: agentMessageRoutes },
    { segments: ["agent-grants"], handle: agentGrantRoutes },
    { segments: ["theme"], handle: themeRoutes },
    { segments: ["thread-folders"], handle: threadFolderRoutes },
  ]);

  const measureProductRoutes = async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const measurement = observedRpcLatency(url.pathname);
    if (measurement === undefined) return dispatchProductRoutes(request, url.pathname);
    const startedAt = performance.now();
    // Named as in flight from now, so a stall detected while the route waits
    // on I/O lists it; its span is recorded when it answers.
    const routeEnded = stallAttribution.routeStarted(
      startedAt,
      () => `${request.method} ${slowRequestRoute(url.pathname)}`,
    );
    let response: Response | undefined;
    try {
      response = await dispatchProductRoutes(request, url.pathname);
    } finally {
      routeEnded(performance.now());
    }
    if (response === undefined) return undefined;
    // This measures time to produce the response; a streaming route that
    // promptly returns its stream is not considered slow. Round once so the
    // dashboard slowCount and this warning agree on the same millisecond.
    const endedAt = performance.now();
    const durationMs = Math.max(0, Math.round(endedAt - startedAt));
    latencyStats.record(measurement, durationMs);
    const thresholdMs = latencyStats.slowThresholdMs(measurement);
    if (thresholdMs !== undefined && durationMs >= thresholdMs) {
      console.warn(
        `Octant request handling took ${(durationMs / 1_000).toFixed(1)}s for ${request.method} ${slowRequestRoute(url.pathname)}, past ${(thresholdMs / 1_000).toFixed(0)}s slow request threshold.`,
      );
    }
    return withServerTiming(response, measurement, durationMs);
  };

  const dispatchMeasuredProductRoutes = (request: Request): Promise<Response | undefined> =>
    dispatchNativeWindowRequest(request, windowAuthorityStore, Date.now(), measureProductRoutes);

  const forwardListDrift = compareRemoteForwardListToClassifier();
  if (forwardListDrift.length > 0) {
    throw new Error(
      "Remote forward list does not match the product classifier; a paired device would be admitted to a local-only action or denied a classified remote one.",
    );
  }
  const authenticatedProductDispatch = createAuthenticatedProductDispatch({
    dispatch: (request, context) =>
      codeProjectAccess.run(context, () => dispatchMeasuredProductRoutes(request)),
  });
  return { authenticatedProductDispatch, dispatchMeasuredProductRoutes };
}

export type RoutesWiring = ReturnType<typeof wireRoutes>;

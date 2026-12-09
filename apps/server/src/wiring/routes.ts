import { dispatchNativeWindowRequest } from "../nativeWindowRequest";
import { observedRpcLatency, slowRequestRoute, withServerTiming } from "../latencyStatsProjection";
import { createAuthenticatedProductDispatch } from "../authenticatedProductRoutes";
import { compareRemoteForwardListToClassifier } from "../remoteForwardListClassifierGate";
import { readHostIdentity } from "../persistence/remoteAccessProjection";
import { createHostResourceRouteHandler } from "../hostResourceRoutes";
import { createAgentRunRouteHandler } from "../agentRun/agentRunRoutes";
import type { ServerStart } from "./serverShape";
import type { ReplicaWiring } from "./replica";
import type { AuthorityWiring } from "./authority";
import type { AgentRunsWiring } from "./agentRuns";
import type { IntegrationsWiring } from "./integrations";
import type { UsageWiring } from "./usage";
import type { ComputerUseWiring } from "./computerUse";
import type { WorkspaceWiring } from "./workspace";
import type { CodeWiring } from "./code";
import type { ProvidersWiring } from "./providers";
import type { BrowserWiring } from "./browser";
import type { CodeRuntimeWiring } from "./codeRuntime";
import type { CodeToolingWiring } from "./codeTooling";
import type { HarnessWiring } from "./harness";
import type { ChatWiring } from "./chat";
import type { WorkWiring } from "./work";
import type { ZenWiring } from "./zen";
import type { ContextWiring } from "./context";
import type { WorkFilesWiring } from "./workFiles";
import type { CanvasWiring } from "./canvas";
import type { AutomationWiring } from "./automation";
import type { BenchmarksWiring } from "./benchmarks";
import type { WorkRequestsWiring } from "./workRequests";

export type RoutesDependencies = {
  readonly projectHookRoutes: (request: Request) => Promise<Response | undefined>;
  /** Agent grant reads and revoke; answers nothing until the remote wiring binds it. */
  readonly agentGrantRoutes: (request: Request) => Promise<Response | undefined>;
  readonly conversationInputRoutes: (request: Request) => Promise<Response | undefined>;
  /** The remote wiring's routes a paired device reaches; answers nothing until that wiring binds them. */
  readonly pairedDeviceRoutes: (request: Request) => Promise<Response | undefined>;
  readonly credentialRequestRoutes: (request: Request) => Promise<Response | undefined>;
  readonly threadSecretRoutes: (request: Request) => Promise<Response | undefined>;
  readonly pairedThreadSecretRoutes: (request: Request) => Promise<Response | undefined>;
  readonly providerCloudSessionRoutes: (request: Request) => Promise<Response | undefined>;
} & Pick<ServerStart, "latencyStats" | "persistence"> &
  Pick<AgentRunsWiring, "agentRunRouteDependencies" | "agentRunSettingsRoutes"> &
  Pick<
    IntegrationsWiring,
    "githubRoutes" | "integrationRoutes" | "safeNetworkRoutes" | "terminalSessionRoutes"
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
    | "shipRoutes"
    | "themeRoutes"
  > &
  Pick<
    CodeWiring,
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
    CodeRuntimeWiring,
    | "androidToolchainRoutes"
    | "appleToolchainRoutes"
    | "codePullRequestWaitRoutes"
    | "codeSessionRoutes"
    | "pullRequestReviewRoutes"
  > &
  Pick<
    CodeToolingWiring,
    | "codeCheckoutOpenRoutes"
    | "terminalPathTargetRoutes"
    | "codeExternalEditorRoutes"
    | "codeOperationApprovalRoutes"
    | "codeRoutes"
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
    ChatWiring,
    | "chatRoutes"
    | "linkedThreadRoutes"
    | "scaffoldRoutes"
    | "threadCheckpointRoutes"
    | "threadMentionRoutes"
    | "threadNotesRoutes"
    | "workspacePresetRoutes"
  > &
  Pick<
    WorkWiring,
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
    "navigatorAssistantRoutes" | "workTurnRoutes" | "zenBackgroundRoutes" | "zenRoutes"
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
  Pick<BenchmarksWiring, "benchmarkRoutes"> &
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
    | "threadSearchRoutes"
    | "workThreadRoutes"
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
  > & {
    readonly threadWaitsRoutes: (request: Request) => Promise<Response | undefined>;
  };

export function wireRoutes(deps: RoutesDependencies) {
  const {
    agentGrantRoutes,
    pairedDeviceRoutes,
    conversationInputRoutes,
    credentialRequestRoutes,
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
    benchmarkRoutes,
    browserAutomationRoutes,
    canvasRoutes,
    chatRoutes,
    codeCheckoutOpenRoutes,
    terminalPathTargetRoutes,
    codeExternalEditorRoutes,
    codeOperationApprovalRoutes,
    codeProjectAccess,
    codeRoutes,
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
    threadSearchRoutes,
    workThreadRoutes,
    workTurnRoutes,
    zenBackgroundRoutes,
    zenRoutes,
    persistence,
    snapshotCanvas,
    windowAuthorityStore,
  } = deps;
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
  const dispatchProductRoutes = async (request: Request): Promise<Response | undefined> =>
    (await pairedDeviceRoutes(request)) ??
    (await nativeBrowserPresentationRoutes(request)) ??
    (await hostResourceRoutes(request)) ??
    (await conversationInputRoutes(request)) ??
    (await replicaStoreSettingsRoutes(request)) ??
    (await replicaMembershipRoutes(request)) ??
    (await replicaSyncStatusRoutes(request)) ??
    (await projectBindingRoutes(request)) ??
    (await launchSessionRoutes(request)) ??
    (await machineChangeRoutes(request)) ??
    (await contextRoutes(request)) ??
    (await projectRoutes(request)) ??
    (await projectHookRoutes(request)) ??
    (await agentRunRoutes(request)) ??
    (await agentRunSettingsRoutes(request)) ??
    (await nativeHarnessRoutingRoutes(request)) ??
    (await shieldServerRoutes(request)) ??
    (await serverProjectRoutes(request)) ??
    (await nativeHarnessSessionRoutes(request)) ??
    (await nativeHarnessEgressRoutes(request)) ??
    (await safeNetworkRoutes(request)) ??
    (await followUpSuggestionRoutes(request)) ??
    (await sideTaskRoutes(request)) ??
    (await finishedReceiptRoutes(request)) ??
    (await githubRoutes(request)) ??
    (await integrationRoutes(request)) ??
    (await credentialRequestRoutes(request)) ??
    (await threadSecretRoutes(request)) ??
    (await pairedThreadSecretRoutes(request)) ??
    (await githubCloneRoutes(request)) ??
    (await agentProfileRoutes(request)) ??
    (await folderBrowseRoutes(request)) ??
    (await repositoryBootstrapRoutes(request)) ??
    (await linkedThreadRoutes(request)) ??
    (await codeOperationApprovalRoutes(request)) ??
    (await codeCheckoutOpenRoutes(request)) ??
    (await terminalPathTargetRoutes(request)) ??
    (await codeExternalEditorRoutes(request)) ??
    (await previewHandoffBridgeRoutes(request)) ??
    (await codeRoutes(request)) ??
    (await appleToolchainRoutes(request)) ??
    (await androidToolchainRoutes(request)) ??
    (await providerRoutes(request)) ??
    (await providerOAuthRoutes(request)) ??
    (await providerUsageLimitsRoutes(request)) ??
    (await discoveryRoutes(request)) ??
    (await chatRoutes(request)) ??
    (await threadMessageQueueRoutes(request)) ??
    (await threadWakeupRoutes(request)) ??
    (await threadWaitsRoutes(request)) ??
    (await workSessionRoutes(request)) ??
    (await codeSessionRoutes(request)) ??
    (await codePullRequestWaitRoutes(request)) ??
    (await pullRequestReviewRoutes(request)) ??
    (await threadCheckpointRoutes(request)) ??
    (await scaffoldRoutes(request)) ??
    (await workspacePresetRoutes(request)) ??
    (await productFeedbackRoutes(request)) ??
    (await threadSearchRoutes(request)) ??
    (await workThreadRoutes(request)) ??
    (await workTurnRoutes(request)) ??
    (await workOverviewRoutes(request)) ??
    (await designSystemRoutes(request)) ??
    (await workMutationRoutes(request)) ??
    (await workFileListingRoutes(request)) ??
    (await previewRoutes(request)) ??
    (await canvasRoutes(request)) ??
    (await serviceOfferRoutes(request)) ??
    (await imageRoutes(request)) ??
    (await videoRoutes(request)) ??
    (await providerCloudSessionRoutes(request)) ??
    (await speechRoutes(request)) ??
    (await replyDetailRoutes(request)) ??
    (await artifactLibraryRoutes(request)) ??
    (await artifactMirrorRoutes(request)) ??
    (await syncedArtifactRoutes(request)) ??
    (await automationRoutes(request)) ??
    (await benchmarkRoutes(request)) ??
    (await automationNotificationRoutes(request)) ??
    (await workPromotionRoutes(request)) ??
    (await workRequestRoutes(request)) ??
    (await pendingRequestRoutes(request)) ??
    (await fleetActivityRoutes(request)) ??
    (await activeWorkRoutes(request)) ??
    (await sidebarBackgroundRoutes(request)) ??
    (await zenBackgroundRoutes(request)) ??
    (await zenRoutes(request)) ??
    (await navigatorAssistantRoutes(request)) ??
    (await localServerRoutes(request)) ??
    (await desktopPaneRoutes(request)) ??
    (await remoteServerGrantLocalRoutes(request)) ??
    (await threadMentionRoutes(request)) ??
    (await threadNotesRoutes(request)) ??
    (await fileMentionRoutes(request)) ??
    (await spendCeilingRoutes(request)) ??
    (await protectedFilesRoutes(request)) ??
    (await sandboxRestrictionsRoutes(request)) ??
    (await archivedWorktreeRoutes(request)) ??
    (await diskCleanupRoutes(request)) ??
    (await personMemoryRoutes(request)) ??
    (await todoRoutes(request)) ??
    (await octantInstructionsRoutes(request)) ??
    (await usageDashboardRoutes(request)) ??
    (await localUsageHistoryRoutes(request)) ??
    (await terminalSessionRoutes(request)) ??
    (await usageRoutes(request)) ??
    (await diagnosticsExportRoutes(request)) ??
    (await threadExportRoutes(request)) ??
    (await threadHandOffRoutes(request)) ??
    (await computerUseRoutes(request)) ??
    (await extensionRoutes(request)) ??
    (await providerToolingRoutes(request)) ??
    (await browserAutomationRoutes(request)) ??
    (await shellRoutes(request)) ??
    (await shipRoutes(request)) ??
    (await goalRoutes(request)) ??
    (await goalLoopRoutes(request)) ??
    (await planRoutes(request)) ??
    (await playbookRoutes(request)) ??
    (await workResearchRoutes(request)) ??
    (await agentMessageRoutes(request)) ??
    (await agentGrantRoutes(request)) ??
    (await themeRoutes(request));

  const measureProductRoutes = async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const measurement = observedRpcLatency(url.pathname);
    if (measurement === undefined) return dispatchProductRoutes(request);
    const startedAt = performance.now();
    const response = await dispatchProductRoutes(request);
    if (response === undefined) return undefined;
    // This measures time to produce the response; a streaming route that
    // promptly returns its stream is not considered slow. Round once so the
    // dashboard slowCount and this warning agree on the same millisecond.
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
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

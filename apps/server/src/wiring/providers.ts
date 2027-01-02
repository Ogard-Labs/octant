import type { MarkAnsweredElsewhere } from "../automation/turnsAnsweredElsewhere";
import { THREAD_PROTOCOL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { codeProjectAgentsMayMerge } from "@octant/domain/project-policy";
import { windowAdmitsProject, type WindowReach } from "@octant/domain/shell-policy";
import { hostReadsProviderCatalogUnconfined } from "@octant/domain/guardrail-policy";
import { resolveAccountCompactionRules } from "@octant/domain/context-compaction";
import { appToolLevelForThread } from "../providers/providerNativeSetup";
import { openAdmittedSqlite, openSqlite } from "../persistence/sqlitePort";
import { ChildWorktreeSourceService } from "../checkout/childWorktreeSourceService";
import { GitObservationPort } from "../checkout/gitObservationPort";
import {
  WorktreePreparationService,
  readWorktreeSetupReceipt,
} from "../checkout/worktreePreparationService";
import { RepositoryTestProcessPort } from "../checkout/repositoryTestProcessPort";
import { createLocalUsageHistoryCheckpointStore } from "../persistence/localUsageHistoryCheckpointStore";
import { createLocalUsageHistoryLastReadStore } from "../persistence/localUsageHistoryLastReadStore";
import {
  createEffectiveSkillReader,
  createSelectedExtensionResolver,
} from "../extensions/selectedExtensions";
import { createHash, randomUUID } from "node:crypto";
import { bindGeneratedMcpSignInPolicy } from "../extensions/generatedMcpSignInPolicy";
import { lstatSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { acpRegistryAgent } from "@octant/plugin-host/acp-agents";
import {
  hasPendingAcpAgentInstallScripts,
  installAcpAgent,
  makeAcpAgentInstallPorts,
  runAcpAgentInstallScripts,
} from "../providers/acpAgentInstall";
import {
  makeProviderCliInstaller,
  makeProviderCliInstallLivePorts,
} from "../providers/providerCliInstall";
import { resolveHostJsRuntime } from "../process/hostJsRuntime";
import { makeProcessConfinementLive } from "../process/seatbeltProfile";
import { resolvePackagedWindowsConfineLauncher } from "../process/windowsConfinement";
import { WindowsConfinementLeaseStore } from "../process/windowsConfinementRecovery";
import { homedir } from "node:os";
import { claudeChromeInstalled } from "../providers/claudeChrome";
import {
  makeAccountSessionCarrier,
  type AccountSessionCarrier,
} from "../providers/accountSessionCarry";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  decodeThreadId,
  decodeCodeCheckoutId,
  decodeCodeRepositoryId,
  decodeCodeWorktreeRef,
  decodeCodeWorktreeSourcePreview,
  decodeProviderInstanceId,
  decodeWindowId,
  type DiscoveryCandidate,
  type EventActor,
  isOutsideDriverProviderInstance,
  LOCAL_HOST_ID,
  type PermissionPersistence,
  type ProviderDriverKind,
  type ProviderInstance,
  type ProviderModelId,
  type ProviderInstanceId,
  type ProviderProbeResult,
  type ProviderResumeCursor,
  type ProviderRuntimeEvent,
  type ProviderToolDefinition,
  type UtcTimestamp,
  decodeProjectId,
  decodeToolExtensionId,
  type ToolExtensionId,
  decodeUtcTimestamp,
} from "@octant/contracts";
import { decodeCodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import type { McpPlanServerProvider } from "@octant/contracts/mcp-plan-read-only";
import type { BlockableToolProvider } from "@octant/contracts/blocked-tools";
import { ExtensionProviderFamily } from "@octant/contracts/extensions";
import {
  collectProviderProjectFolderDiscoveryPorts,
  type HarnessEndpointDriver,
  type ProviderDriver,
  type ProviderLocalUsageHistorySource,
  type ProviderOwnChannels,
  type ProviderProjectFolderDiscoveryPort,
} from "@octant/provider-sdk";
import { Effect, Schema } from "effect";
import { admittedBundledProviderDriverKinds } from "@octant/plugin-host";
import { resolveBoundThreadWorkingDirectory } from "../threadWorkingDirectoryAuthority";
import { attachWorkRequestRuntime } from "../folder/workRequestRuntime";
import type {
  CodeWorktreeBranchNamesPort,
  CodeWorktreeRefsPort,
  CodeWorktreeSourcePreviewPort,
} from "../checkout/checkoutThreadService";
import { resolveCodeCheckoutRoot } from "../checkout/codeCheckoutRootResolver";
import {
  createManagedWorktreeNodePorts,
  listBranchNames,
  listWorktreeRefs,
  observeManagedWorktreeExecutionIdentity,
} from "../checkout/managedWorktreeNodePorts";
import { resolveWorktreeSettingsForProject } from "@octant/domain/code-worktree-cleanup-policy";
import { createCopyOnWriteClonePort } from "../checkout/copyOnWriteClone";
import { WorktreeDependencyClones } from "../checkout/worktreeDependencyClones";
import { ManagedWorktreeReclaimService } from "../checkout/managedWorktreeReclaim";
import { ManagedWorktreeService } from "../checkout/managedWorktreeService";
import { ManagedWorktreeSetService } from "../checkout/managedWorktreeSetService";
import { ManagedRootGrantStore } from "../checkout/managedRootGrantStore";
import { hasThreadRecord, rollBackLeftoverCreations } from "../checkout/leftoverCreationSweep";
import { createManagedCheckoutThreadCreationPort } from "../checkout/managedCheckoutThreadCreation";
import { threadReachesCheckout } from "@octant/domain";
import { GitMutationPort } from "../checkout/gitMutationPort";
import { createAgentRunChildWorktreePort } from "../agentRun/agentRunChildWorktreePort";
import { isRoutineHostScope } from "../routineHostScope";
import { makeOpenAiCompatibleDriver } from "../providers/openAiCompatibleDriver";
import { openAiCloudSessionDriver } from "../providers/openAiCloudSessions";
import { makeAnthropicCompatibleDriver } from "../providers/anthropicCompatibleDriver";
import { makeAzureFoundryDriver } from "../providers/azureFoundryDriver";
import { runOnNativeHarness } from "../harness/nativeHarnessEndpointDriver";
import {
  makeCredentialBrokerClient,
  makeMcpServerCredentialBrokerClient,
  type ProviderCredentialResolver,
} from "../providers/credentialBrokerClient";
import { makeProviderApiKeyPool } from "../providers/providerApiKeyPool";
import { makeConnectorLinkedSecrets } from "../secretStores/connectorLinkedSecrets";
import { makeSecretStoreBrokerClient } from "../secretStores/secretStoreBrokerClient";
import { secretStoresJournal } from "../secretStores/secretStoresJournal";
import { createHostOAuthService, extAgentHostIdFor } from "../providers/oauth/hostOAuthService";
import { makeHostOAuthBrokerClient } from "../providers/oauth/hostOAuthBrokerClient";
import { hostOAuthEventJournal } from "../providers/oauth/hostOAuthEventJournal";
import { createProviderDeviceSignInRouteHandler } from "../providers/oauth/providerDeviceSignInRoutes";
import {
  createProviderOAuthRouteHandler,
  type ProviderOAuthRouteDependencies,
} from "../providers/oauth/providerOAuthRoutes";
import { retireClaudeHelperTokens } from "../providers/claudeHelperTokenRetirement";
import { subscriptionOAuthHostFromBroker } from "../providers/oauth/subscriptionOAuthHost";
import { directoryOAuthHostFromBroker } from "../providers/oauth/directoryOAuthHost";
import {
  cloudIamHostFromBroker,
  makeCloudIamBrokerClient,
} from "../providers/oauth/cloudIamBroker";
import {
  forgetCloudIamGrant,
  type CloudIamSignInDependencies,
} from "../providers/oauth/providerCloudIamSignIn";
import { makeAmazonBedrockDriver } from "../providers/amazonBedrockDriver";
import { readDirectoryOAuthCredential } from "@octant/provider-sdk/directory-oauth";
import type { ProviderSessionOwnership } from "@octant/provider-sdk/driver";
import type { CompatibleFetch } from "../providers/openAiCompatibleEndpoint";
import { type ClaudeAgentSdkPort, makeClaudeAgentSdkPort } from "../providers/claudeAgentSdkPort";
import type { ClaudeResumeIdentityPort } from "../providers/claudeDriver";
import { type ClaudeProcessPort, makeClaudeProcessLive } from "../providers/claudeProcess";
import type { ThreadRuntimeScratch } from "../providers/providerRuntimeScratch";
import {
  type ProviderRuntimeNetworkPort,
  type ProviderServerAccessPort,
} from "../network/providerRuntimeNetwork";
import { openRuntimeServerAccess } from "../shield/runtimeServerAccess";
import { resolvePersonSshAgent } from "../shield/sshHostDiscovery";
import { makeServerSshKeysBrokerClient } from "../shield/sshKeyBrokerClient";
import { resolveRuntimeProject } from "./runtimeNetwork";
import { ClaudeResumeIdentityJournal } from "../providers/claudeResumeIdentityJournal";
import { ClaudeResumeIdentityStore } from "../providers/claudeResumeIdentityStore";
import { type CodexProcessPort, makeCodexProcessLive } from "../providers/codexProcess";
import { stopAccountSignIns } from "../providers/accountSignIn";
import { type AcpProcessPort, makeAcpProcessLive } from "../providers/acpProcess";
import type { AcpProviderKind } from "../providers/acpProfiles";
import {
  makeProviderDriver,
  ProviderDriverConfigurationError,
} from "../providers/providerDriverFactory";
import {
  JournalNativeHarnessTranscriptStore,
  type NativeHarnessTranscriptStore,
} from "../harness/nativeHarnessTranscriptStore";
import { makeOpenCodeProcessLive, type OpenCodeProcessPort } from "../providers/openCodeProcess";
import { makePiProcessLive, type PiProcessPort } from "../providers/piProcess";
import { createProviderRouteHandler } from "../providers/providerRoutes";
import { ThreadNativeSetupStore } from "../providers/threadNativeSetupStore";
import { readThreadProjectCode } from "../providers/threadProjectCode";
import {
  type ProjectModelSelection,
  createThreadProviderMentionsAccess,
  readThreadProviderMentions,
  withVerifiedProjectModel,
} from "../providers/threadProviderMentions";
import { readCheckoutThreadsWithOwnWorkingDirectory } from "../persistence/checkoutThreadProjection";
import { readDeviceRegistrations } from "../persistence/remoteAccessProjection";
import { createDiscoveryRouteHandler } from "../providers/discoveryRoutes";
import { createProviderFromDiscoveryCandidate } from "../providers/discoveryProviderCreate";
import { makeDiscoveryService } from "../providers/discoveryService";
import { createProviderLatestVersionCheck } from "../providers/providerLatestVersion";
import { isProviderExecutableAvailable, ProviderService } from "../providers/providerService";
import {
  CANONICAL_REVIEWED_MODEL_MANIFEST,
  refreshReviewedModelManifest,
  ReviewedModelManifest,
} from "../providers/reviewedModelManifest";
import { AntigravityStatusLineBridge } from "../providers/antigravityStatusLineUsage";
import { ProviderUsageLimitsService } from "../providers/providerUsageLimitsService";
import { unavailableLimitsReason } from "../providers/providerLimitsReporting";
import { createProviderUsageLimitsRouteHandler } from "../providers/providerUsageLimitsRoutes";
import { ProviderAccountPlanUsageStore } from "../providers/providerAccountPlanUsageStore";
import { ProviderUsageReadingStore } from "../providers/providerUsageReadingStore";
import { HeldTurnContextFile, heldTurnContext } from "../providers/heldTurnContext";
import { ProviderAvailabilityMarks } from "../providers/providerAvailabilityMarks";
import { ProviderRuntimeUsageLimitsStore } from "../providers/providerRuntimeUsageLimitsStore";
import { attachProviderRuntimeUsageLimits } from "../providers/providerRuntimeUsageLimitsDriver";
import {
  compactionPointFor,
  withBackgroundCompaction,
  withCompactionPoint,
} from "../providers/compactionPointDriver";
import { withBlockedTools } from "../providers/blockedToolsDriver";
import { BlockedToolsService } from "../providers/blockedToolsService";
import { createBlockedToolsRouteHandler } from "../blockedToolsRoutes";
import {
  providerOwnChannelsFromSettings,
  withProviderOwnChannels,
} from "../providers/providerOwnChannels";
import { withDeniedCallWords } from "../providers/deniedCallWords";
import { redactProviderRuntimeSecrets } from "../providers/secretRedactingDriver";
import { withRecordedApprovalAnswers } from "../toolEffects/recordedApprovalAnswers";
import type { ToolEffectLedger } from "../toolEffects/toolEffectLedger";
import { createConnectorAppRequests } from "../extensions/connectorAppRequests";
import {
  connectorAppNoteConnectionOn,
  writeThreadConnectorAppNote,
} from "../persistence/threadConnectorAppNoteStore";
import {
  connectorAppCallThread,
  createConnectorAppToolCalls,
  type ConnectorAppReadsSlot,
} from "../extensions/connectorAppToolCalls";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { NativeHarnessLeadFallbackService } from "../harness/nativeHarnessLeadFallback";
import { UnusedBackgroundSummaries } from "../harness/nativeHarnessLoop";
import { GeneratedImageStore } from "../image/generatedImageStore";
import { ImageJobService } from "../image/imageJobService";
import { VideoClipStore } from "../video/videoClipStore";
import { VideoJobService } from "../video/videoJobService";
import { createLocalUsageHistoryRouteHandler } from "../localUsageHistoryRoutes";
import {
  configuredUsageHistorySources,
  createLocalUsageHistorySourceForDriver,
} from "../providers/providerUsageHistorySources";
import { openCodeDataDirectory } from "../providers/openCodeUsageHistory";
import {
  ohMyPiPersonSessionDirectory,
  piPersonSessionDirectory,
} from "../providers/piNativeSessions";
import { BUILTIN_PROVIDER_FOLDER_DISCOVERY_PORTS } from "../providers/providerFolderDiscoveryAdapters";
import { createExtensionRouteHandler } from "../extensionRoutes";
import { createProviderToolingRouteHandler } from "../providerToolingRoutes";
import { createMcpPlanReadOnlyRouteHandler } from "../mcpPlanReadOnlyRoutes";
import { McpPlanReadOnlyService } from "../providers/mcpPlanReadOnlyService";
import { ProviderToolingService } from "../providers/providerToolingService";
import { runProviderToolingProcess } from "../providers/providerToolingRunner";
import { makeProviderToolingJournalRecorder } from "../providers/providerToolingJournal";
import { ExtensionApiService } from "../extensions/extensionApiService";
import { ExtensionActivationService } from "../extensions/extensionActivationService";
import { createPersistedExtensionActivationPolicy } from "../extensions/persistedExtensionActivationPolicy";
import { ExtensionLifecycleService } from "../extensions/extensionLifecycleService";
import {
  type ExtensionRuntimeEvidence,
  ExtensionSupervisor,
} from "../extensions/extensionSupervisor";
import { createNodeExtensionProcessPort } from "../extensions/nodeExtensionProcessPort";
import { ExtensionPackageStore } from "../extensions/extensionPackageStore";
import { createStoredExtensionMaterialLoader } from "../extensions/folderlessExtensionResolver";
import {
  isExtensionCompatibilityCompatible,
  isExtensionPackageCompatible,
} from "../extensions/packageInspector";
import {
  type SkillDiscoveryRootProvider,
  SkillDiscoveryService,
} from "../extensions/skillDiscoveryService";
import { createSkillPackage, SkillCreatorError } from "../extensions/skillCreator";
import { extraSkillRootsFromSettings } from "../extensions/skillFolderRoots";
import { observeSkillFolderSettings } from "../extensions/skillFolderSettingsReconciliation";
import { createThreadSkillDiscoveryRootProvider } from "../extensions/threadSkillDiscoveryRootProvider";
import { StandaloneSkillService } from "../extensions/standaloneSkillService";
import { ShellSettingsStandaloneSkillActivationStore } from "../extensions/standaloneSkillActivationStore";
import { ExtensionPackageResolver } from "../extensions/extensionPackageResolver";
import { AgentPluginMcpSessionManager } from "../extensions/agentPluginMcpSessionManager";
import { LocalPluginFolderRegistry } from "../extensions/localPluginFolderRegistry";
import { createConnectorPackageInstaller } from "../extensions/connectorPackageInstall";
import { UserAddedMcpServerStore } from "../extensions/userAddedMcpServers";
import { AgentToolingDiscovery } from "../extensions/agentToolingDiscovery";
import { snapshotClaudeHostEnvironment } from "../providers/claudeAccountDirectory";
import { claudeSettingsFolders } from "../providers/providerToolingAccount";
import { McpServerSignIn } from "../extensions/mcpServerSignIn";
import { listMcpServerConnections, transportOf } from "../extensions/mcpServerConnections";
import {
  createThreadMcpSignInReader,
  createThreadMcpSignInThreads,
} from "../extensions/threadMcpSignIn";
import type { ThreadRoute, WindowId } from "@octant/contracts";
import {
  createThreadMcpDiagnosticsReader,
  type ThreadMcpDiagnosticsThread,
} from "../extensions/threadMcpDiagnostics";
import { ConnectorOfferProposalService } from "../extensions/connectorOfferProposalService";
import { isInheritedOfferInvalidatedByReinstall } from "../extensions/threadMcpOfferPlanner";
import { folderlessImageScopeAllowedForWindow } from "../image/imageScopeAuthority";
import {
  readExtensionInstallInfo,
  readThreadCreatedSequence,
} from "../persistence/extensionProjection";
import { readFolderlessThreadView } from "../persistence/folderlessThreadProjection";
import {
  isAgentGrantSession,
  principalActsAsHostPerson,
  principalIsDirectlyPaired,
} from "../clientPrincipal";
import type { PrincipalRouteContext } from "../principalRouteContext";
import { toolCatalogContinuation as assessCodexToolCatalogContinuation } from "../providers/codexDriver";
import { githubRoutineEventSources } from "../extensions/githubRoutineEventSources";
import { ExtensionProjectPinStore } from "../extensions/extensionProjectPinStore";
import { ExtensionNewThreadOfferStore } from "../extensions/extensionNewThreadOfferStore";
import { BundledPluginSwitchStore } from "../extensions/bundledPluginSwitchStore";
import type {
  ExtensionProjectPinListing,
  McpServerSignInView,
  ThreadNextTurnConnector,
} from "@octant/contracts/extension-rpc";
import { LocalPluginImportReceiptStore } from "../extensions/localPluginImportReceiptStore";
import { trustedHostStdioLaunchAllowed } from "../extensions/trustedHostStdioLaunch";
import {
  askForGoogleToolApproval,
  createConnectorAppToolCallAuthorizer,
  createExtensionToolCallAuthorizer,
} from "../extensions/extensionToolCallAuthorizer";
import {
  ConnectorAccessStore,
  type ConnectorAccessTarget,
} from "../extensions/connectorAccessStore";
import {
  connectorHistoryAncestor,
  createConnectorHistoryPolicy,
} from "../extensions/connectorHistoryHandoff";
import { ExtensionToolGrantStore } from "../extensions/extensionToolGrantStore";
import {
  readExtensionRecord,
  readUpdateLine,
  readVerifiedPublisherKey,
} from "../persistence/extensionProjection";
import {
  readApprovalOutsideContent,
  readThreadExternalContentTaint,
} from "../context/externalContentTaintProjection";
import {
  modelSilenceMsFrom,
  type NativeHarnessEndpointHooks,
  NativeHarnessEndpointRegistry,
  NativeHarnessProviderSearchGrants,
} from "../harness/nativeHarnessEndpointRegistry";
import {
  accountKeepsOwnMemory,
  browserToolTransport,
  claudeAccountUsesStoredKey,
  claudePlanUsageStateDirectory,
  defaultShellSettings,
  effectiveClaudeAccountConfigDirectory,
  isMediaProfileDriverKind,
  isNativeHarnessDriverKind,
  isKeyProviderDriverKind,
  providerKeepsConversation,
  providerOwnSearchOrigin,
  resolveModelContextWindow,
} from "@octant/domain";
import { textStorageDirectory } from "../attachments/threadAttachmentPaths";
import { FolderlessAttachmentStore } from "../folderless/folderlessAttachmentStore";
import { MAX_JSON_REQUEST_BODY_SIZE, type ServerStart, ServerStartupFailed } from "./serverShape";
import type { HarnessStateWiring } from "./harnessState";
import type { AuthorityWiring } from "./authority";
import type { FoundationsWiring } from "./foundations";
import type { ProviderRuntimeRegistry } from "../providers/providerRuntimeRegistry";
import type { AgentRunsWiring } from "./agentRuns";
import type { IntegrationsWiring } from "./integrations";
import type { ComputerUseWiring } from "./computerUse";
import type { WorkRequestStateWiring } from "./workRequestState";
import type { WorkspaceWiring } from "./workspace";
import { protectedAtLevel, secretGuardEntries } from "../process/secretGuard";
import type { OpenCodeProtectedPaths } from "../providers/openCodeDriver";
import {
  harnessOffRefusal,
  readOctantHarness,
  withOctantHarnessSwitch,
} from "../harness/octantHarnessSwitch";

export interface ConfiguredProviderDriverOptions {
  readonly octantVersion?: string;
  readonly openCodeProcess: OpenCodeProcessPort;
  readonly codexProcess: CodexProcessPort;
  readonly acpProcess?: AcpProcessPort;
  readonly acpHome?: (kind: AcpProviderKind, instanceId: ProviderInstance["id"]) => string;
  readonly antigravityStatusLineBridge?: AntigravityStatusLineBridge;
  readonly hasPendingAcpInstallScripts?: (
    instance: Extract<ProviderInstance, { readonly driverKind: "acp-agent" }>,
  ) => Promise<boolean>;
  readonly piProcess?: PiProcessPort;
  readonly piHome?: (instanceId: ProviderInstance["id"]) => string;
  readonly ohMyPiProcess?: PiProcessPort;
  readonly ohMyPiHome?: (instanceId: ProviderInstance["id"]) => string;
  readonly claudeProcess?: ClaudeProcessPort;
  readonly claudeSdk?: ClaudeAgentSdkPort;
  /** Where Claude's command sandbox sends its network below Full access. */
  readonly claudeRuntimeNetwork?: ProviderRuntimeNetworkPort;
  /** The Project's registered servers, for Claude's own `ssh` below Full access. */
  readonly claudeServerAccess?: ProviderServerAccessPort;
  readonly claudeResumeIdentityPort?: ClaudeResumeIdentityPort;
  /** Which runtime sessions an Octant thread holds, handed to every driver that takes up its own. */
  readonly sessionOwnership?: ProviderSessionOwnership;
  /** The host's process authority clock, which Claude's pre-tool grants expire on. */
  readonly claudeAuthorityNow?: () => number;
  readonly isProjectConfinedPath?: (projectRoot: string, absolutePath: string) => boolean;
  /** The host's protected files and folders in force, as absolute paths at each level. */
  readonly protectedPaths?: () => OpenCodeProtectedPaths;
  /** The provider's own MCP servers the person let into Plan, read at each launch. */
  readonly planMcpServers?: (provider: McpPlanServerProvider) => ReadonlyArray<string>;
  /** The tools the person blocked for a provider in Settings, read at each launch. */
  readonly blockedTools?: (provider: BlockableToolProvider) => ReadonlyArray<string>;
  /** The provider's own MCP servers the person turned off for Octant, read at each launch. */
  readonly ownServersOff?: (provider: BlockableToolProvider) => ReadonlyArray<string>;
  /**
   * Why Octant Harness opens no session on this account now, in words for the
   * person, asked at every start and resume; undefined while it may, and for
   * a session of a turn the host has already taken on.
   */
  readonly harnessRefusal?: (instance: ProviderInstance, sessionId: string) => string | undefined;
  /**
   * The person's provider telemetry and self-update switches, and the host
   * credentials they let through to a provider of this driver kind, read at
   * each launch.
   */
  readonly providerOwnChannels?: (
    driverKind: ProviderInstance["driverKind"],
  ) => ProviderOwnChannels;
  /** Whether the host enforces Strict; read on Claude probes so Bedrock/custom routing works outside Strict. */
  readonly hostStrict?: () => boolean;
  readonly claudeInstances?: ReadonlyArray<ProviderInstance>;
  readonly claudeChromeAvailable?: () => Promise<boolean>;
  readonly codexInstances?: ReadonlyArray<ProviderInstance>;
  readonly runtimeRegistry: ProviderRuntimeRegistry;
  /**
   * The share of a model's window, from Settings, at which the person wants a
   * session compacted: for threads Octant keeps, or for runtimes; `null` for
   * none. Read at every session start and resume.
   */
  readonly compactionShare?: (
    keeper: "octant" | "runtime",
    providerInstanceId: ProviderInstanceId,
  ) => number | null;
  /**
   * The person's Background compaction switch from Settings for this account,
   * read at every session start and resume.
   */
  readonly backgroundCompaction?: (providerInstanceId: ProviderInstanceId) => boolean;
  readonly permissionPersistence: () => PermissionPersistence;
  /** The person's runtime-turn count from Settings, read when a runtime starts a turn itself. */
  readonly runtimeTurnsPerTurn?: () => number;
  readonly credentialResolver?: ProviderCredentialResolver;
  readonly subscriptionOAuth?: import("@octant/provider-sdk/subscription-oauth").SubscriptionOAuthHost;
  readonly directoryOAuth?: import("@octant/provider-sdk/directory-oauth").DirectoryOAuthHost;
  /** The broker's cloud signer; an Amazon Bedrock instance without one reads `unavailable`. */
  readonly cloudIam?: import("@octant/provider-sdk/cloud-iam").CloudIamHost;
  readonly fetch?: CompatibleFetch;
  /** Shared by every harness driver built from these options, so a later turn can resume an earlier one. */
  readonly nativeHarnessTranscripts?: NativeHarnessTranscriptStore;
  /** How every harness driver built from these options retries and where its lead falls back. */
  readonly nativeHarness?: NativeHarnessEndpointHooks;
  readonly onRuntimeEvent?: (event: ProviderRuntimeEvent) => void;
  /**
   * The record of tool calls, told of each answer to a runtime's approval
   * request before the runtime hears it (toolEffects/recordedApprovalAnswers.ts).
   */
  readonly toolEffects?: Pick<ToolEffectLedger, "approvalAnswered">;
  readonly admittedDriverKinds?: ReadonlySet<ProviderDriverKind>;
  readonly localUsageHistorySourceForInstance?: (
    instance: ProviderInstance,
  ) => ProviderLocalUsageHistorySource | undefined;
}

/**
 * What carries a thread's session between accounts of one provider, for every
 * mode's turn path: the instances as configured now, a driver built from the
 * same options the turn's own driver is, which does the carrying itself.
 */
export function makeConfiguredAccountSessionCarrier(
  readProviderInstance: (instanceId: ProviderInstanceId) => ProviderInstance | undefined,
  options: ConfiguredProviderDriverOptions,
): AccountSessionCarrier {
  return makeAccountSessionCarrier({
    readInstance: readProviderInstance,
    resolveDriver: (instanceId) => {
      const instance = readProviderInstance(instanceId);
      if (instance === undefined || !instance.enabled) return undefined;
      try {
        return makeConfiguredProviderDriver(instance, options);
      } catch {
        return undefined;
      }
    },
  });
}

/**
 * The window each runtime last reported for a model, by instance, for the
 * compaction point of a model its catalogue gives no window. Process memory:
 * one figure per model an instance ran, gone with the host.
 */
const REPORTED_MODEL_WINDOWS = new Map<string, number>();

export function makeConfiguredProviderDriver(
  instance: ProviderInstance,
  options: ConfiguredProviderDriverOptions,
): ProviderDriver {
  if (!instance.enabled) {
    throw new Error("Provider instance is disabled.");
  }
  if (isMediaProfileDriverKind(instance.driverKind)) {
    throw new ProviderDriverConfigurationError();
  }
  const admitted = options.admittedDriverKinds ?? admittedBundledProviderDriverKinds();
  if (isOutsideDriverProviderInstance(instance) || !admitted.has(instance.driverKind)) {
    throw new Error("Provider driver plugin is not effective.");
  }
  let driver: ProviderDriver;
  if (instance.driverKind === "openai-compatible") {
    driver = runDirectEndpointOnNativeHarness(
      makeOpenAiCompatibleDriver({
        instanceId: instance.id,
        modelSilenceMs: modelSilenceMsFrom(options.nativeHarness),
        ...(options.octantVersion === undefined ? {} : { octantVersion: options.octantVersion }),
        configuration: instance.configuration,
        runtimeRegistry: options.runtimeRegistry,
        ...(options.credentialResolver === undefined
          ? {}
          : { credentialResolver: options.credentialResolver }),
        ...(options.subscriptionOAuth === undefined
          ? {}
          : { subscriptionOAuth: options.subscriptionOAuth }),
        ...(options.directoryOAuth === undefined ? {} : { directoryOAuth: options.directoryOAuth }),
        ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      }),
      instance,
      options,
    );
  } else if (instance.driverKind === "anthropic-compatible") {
    driver = runDirectEndpointOnNativeHarness(
      makeAnthropicCompatibleDriver({
        instanceId: instance.id,
        modelSilenceMs: modelSilenceMsFrom(options.nativeHarness),
        configuration: instance.configuration,
        runtimeRegistry: options.runtimeRegistry,
        ...(options.credentialResolver === undefined
          ? {}
          : { credentialResolver: options.credentialResolver }),
        ...(options.subscriptionOAuth === undefined
          ? {}
          : { subscriptionOAuth: options.subscriptionOAuth }),
        ...(options.directoryOAuth === undefined ? {} : { directoryOAuth: options.directoryOAuth }),
        ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      }),
      instance,
      options,
    );
  } else if (instance.driverKind === "azure-foundry") {
    driver = runDirectEndpointOnNativeHarness(
      makeAzureFoundryDriver({
        instanceId: instance.id,
        modelSilenceMs: modelSilenceMsFrom(options.nativeHarness),
        configuration: instance.configuration,
        runtimeRegistry: options.runtimeRegistry,
        ...(options.credentialResolver === undefined
          ? {}
          : { credentialResolver: options.credentialResolver }),
        ...(options.directoryOAuth === undefined ? {} : { directoryOAuth: options.directoryOAuth }),
        ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      }),
      instance,
      options,
    );
  } else if (instance.driverKind === "amazon-bedrock") {
    driver = runDirectEndpointOnNativeHarness(
      makeAmazonBedrockDriver({
        instanceId: instance.id,
        modelSilenceMs: modelSilenceMsFrom(options.nativeHarness),
        configuration: instance.configuration,
        runtimeRegistry: options.runtimeRegistry,
        ...(options.credentialResolver === undefined
          ? {}
          : { credentialResolver: options.credentialResolver }),
        ...(options.cloudIam === undefined ? {} : { cloudIam: options.cloudIam }),
        ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      }),
      instance,
      options,
    );
  } else {
    driver = makeProviderDriver(instance, {
      openCodeProcess: options.openCodeProcess,
      codexProcess: options.codexProcess,
      runtimeRegistry: options.runtimeRegistry,
      permissionPersistence: options.permissionPersistence,
      ...(options.acpProcess === undefined ? {} : { acpProcess: options.acpProcess }),
      ...(options.acpHome === undefined ? {} : { acpHome: options.acpHome }),
      ...(options.antigravityStatusLineBridge === undefined
        ? {}
        : { antigravityStatusLineBridge: options.antigravityStatusLineBridge }),
      ...(options.hasPendingAcpInstallScripts === undefined
        ? {}
        : { hasPendingAcpInstallScripts: options.hasPendingAcpInstallScripts }),
      ...(options.piProcess === undefined ? {} : { piProcess: options.piProcess }),
      ...(options.piHome === undefined ? {} : { piHome: options.piHome }),
      ...(options.ohMyPiProcess === undefined ? {} : { ohMyPiProcess: options.ohMyPiProcess }),
      ...(options.ohMyPiHome === undefined ? {} : { ohMyPiHome: options.ohMyPiHome }),
      ...(options.claudeProcess === undefined ? {} : { claudeProcess: options.claudeProcess }),
      ...(options.claudeSdk === undefined ? {} : { claudeSdk: options.claudeSdk }),
      ...(options.claudeRuntimeNetwork === undefined
        ? {}
        : { claudeRuntimeNetwork: options.claudeRuntimeNetwork }),
      ...(options.claudeServerAccess === undefined
        ? {}
        : { claudeServerAccess: options.claudeServerAccess }),
      ...(options.claudeResumeIdentityPort === undefined
        ? {}
        : { claudeResumeIdentityPort: options.claudeResumeIdentityPort }),
      ...(options.sessionOwnership === undefined
        ? {}
        : { sessionOwnership: options.sessionOwnership }),
      ...(options.claudeAuthorityNow === undefined
        ? {}
        : { claudeAuthorityNow: options.claudeAuthorityNow }),
      ...(options.isProjectConfinedPath === undefined
        ? {}
        : { isProjectConfinedPath: options.isProjectConfinedPath }),
      ...(options.protectedPaths === undefined ? {} : { protectedPaths: options.protectedPaths }),
      ...(options.planMcpServers === undefined ? {} : { planMcpServers: options.planMcpServers }),
      ...(options.hostStrict === undefined ? {} : { hostStrict: options.hostStrict }),
      ...(options.claudeInstances === undefined
        ? {}
        : { claudeInstances: options.claudeInstances }),
      // `claudeInstances` is a getter over the journal on the host's options;
      // reading it here at every call keeps a running session on the
      // person's current switch.
      ...(options.runtimeTurnsPerTurn === undefined
        ? {}
        : { runtimeTurnsPerTurn: options.runtimeTurnsPerTurn }),
      claudeArtifactDelivery: (instanceId) =>
        options.claudeInstances?.some(
          (candidate) =>
            String(candidate.id) === String(instanceId) &&
            candidate.driverKind === "claude" &&
            candidate.configuration.artifactDelivery === true,
        ) === true,
      ...(options.claudeChromeAvailable === undefined
        ? {}
        : { claudeChromeAvailable: options.claudeChromeAvailable }),
      claudeCodeMode: (instanceId) =>
        options.claudeInstances?.some(
          (candidate) =>
            String(candidate.id) === String(instanceId) &&
            candidate.driverKind === "claude" &&
            candidate.configuration.codeMode === true,
        ) === true,
      // Read from the journal at every launch, so the next process a Claude
      // Code or Codex account starts follows the person's current switch.
      // The getter the artifact switch reads holds every account, Codex's too.
      providerOwnMemory: (instanceId) =>
        options.claudeInstances?.some(
          (candidate) =>
            String(candidate.id) === String(instanceId) &&
            (candidate.driverKind === "claude" || candidate.driverKind === "codex") &&
            accountKeepsOwnMemory(candidate),
        ) === true,
      ...(options.codexInstances === undefined ? {} : { codexInstances: options.codexInstances }),
      ...(options.credentialResolver === undefined
        ? {}
        : { credentialResolver: options.credentialResolver }),
      ...(options.nativeHarnessTranscripts === undefined
        ? {}
        : { nativeHarnessTranscripts: options.nativeHarnessTranscripts }),
      ...(options.nativeHarness === undefined ? {} : { nativeHarness: options.nativeHarness }),
    });
  }
  const localUsageHistory = options.localUsageHistorySourceForInstance?.(instance);
  if (openAiCloudSessionDriver.supports(instance)) {
    driver = { ...driver, cloudSessions: openAiCloudSessionDriver };
  }
  if (localUsageHistory !== undefined) {
    driver = { ...driver, localUsageHistory };
  }
  if (options.compactionShare !== undefined) {
    const share = options.compactionShare;
    // A runtime that keeps its own conversation takes the runtime share; one
    // that runs on Octant Harness takes the share for threads Octant keeps.
    const keeper = providerKeepsConversation(instance.driverKind) ? "runtime" : "octant";
    const windowKey = (modelId: ProviderModelId) =>
      `${String(instance.id)}\u0000${String(modelId)}`;
    driver = withCompactionPoint(
      driver,
      (modelId) => {
        const model = options.runtimeRegistry
          .observedState(instance.id)
          ?.models.find((candidate) => String(candidate.id) === String(modelId));
        // The window the request-fitting rules settle on (an override, a
        // learned window, the catalogue's, a reviewed profile), else the one
        // the runtime itself last reported for this model: a runtime's
        // catalogue often names none.
        const window =
          (model === undefined ? undefined : resolveModelContextWindow(model)?.contextWindow) ??
          REPORTED_MODEL_WINDOWS.get(windowKey(modelId));
        return compactionPointFor(share(keeper, instance.id), window);
      },
      (modelId, contextWindow) => {
        REPORTED_MODEL_WINDOWS.set(windowKey(modelId), contextWindow);
      },
    );
  }
  if (options.backgroundCompaction !== undefined) {
    const switchedOn = options.backgroundCompaction;
    driver = withBackgroundCompaction(driver, () => switchedOn(instance.id));
  }
  // The person's blocked tools ride on every launch of a provider that can
  // keep them out; a provider not offered in Settings never gets a list.
  const blockedTools = options.blockedTools;
  const blockable = blockableToolProvider(instance.driverKind);
  if (blockedTools !== undefined && blockable !== undefined) {
    driver = withBlockedTools(
      driver,
      () => blockedTools(blockable),
      () => options.ownServersOff?.(blockable) ?? [],
    );
  }
  const harnessRefusal = options.harnessRefusal;
  if (harnessRefusal !== undefined && isNativeHarnessDriverKind(instance.driverKind)) {
    driver = withOctantHarnessSwitch(driver, (sessionId) => harnessRefusal(instance, sessionId));
  }
  // The person's telemetry and self-update switches, and the credentials
  // they let through to this provider, ride on every launch; each driver
  // applies them only outside Strict.
  const ownChannels = options.providerOwnChannels;
  if (ownChannels !== undefined) {
    driver = withProviderOwnChannels(driver, () => ownChannels(instance.driverKind));
  }
  if (options.toolEffects !== undefined) {
    driver = withRecordedApprovalAnswers(driver, options.toolEffects);
  }
  // Redaction comes before every consumer of the stream, the usage tap
  // included, so each reads the redacted events. A denied call's words carry
  // the person's own reason, so they are put in below it.
  const redacted = redactProviderRuntimeSecrets(withDeniedCallWords(driver));
  return options.onRuntimeEvent === undefined
    ? redacted
    : attachProviderRuntimeUsageLimits(redacted, { record: options.onRuntimeEvent });
}

/**
 * A direct endpoint driver on the host's harness. Its sessions are journaled,
 * so a Chat or Work follow-up continues the last one, and the host can always
 * rebuild the history when it cannot.
 */
function runDirectEndpointOnNativeHarness(
  driver: HarnessEndpointDriver,
  instance: ProviderInstance,
  options: ConfiguredProviderDriverOptions,
): ProviderDriver {
  return runOnNativeHarness(driver, {
    instanceId: instance.id,
    runtimeRegistry: options.runtimeRegistry,
    conversationOwnership: "host-resumable",
    ...(options.nativeHarnessTranscripts === undefined
      ? {}
      : { transcripts: options.nativeHarnessTranscripts }),
    ...(options.nativeHarness === undefined ? {} : { harness: options.nativeHarness }),
  });
}

/**
 * The protected files in force on this host at each level, resolved here so a
 * provider driver receives plain lists and never reads the protected-file
 * configuration or its Full access policy itself. A name pattern is given as
 * its whole folder.
 */
function hostProtectedPaths(): OpenCodeProtectedPaths {
  const entries = secretGuardEntries({ platform: process.platform });
  const pathOf = (entry: (typeof entries)[number]) =>
    entry.kind === "path" ? entry.path : entry.directory;
  return {
    belowFullAccess: protectedAtLevel(entries, false).map(pathOf),
    atFullAccess: protectedAtLevel(entries, true).map(pathOf),
  };
}

export function pathIsProjectConfined(projectRoot: string, absolutePath: string): boolean {
  if (
    !isAbsolute(projectRoot) ||
    resolve(projectRoot) !== projectRoot ||
    !isAbsolute(absolutePath) ||
    resolve(absolutePath) !== absolutePath
  ) {
    return false;
  }
  try {
    const canonicalRoot = realpathSync(projectRoot);
    if (canonicalRoot !== projectRoot) return false;
    let nearestExistingPath = absolutePath;
    while (true) {
      try {
        lstatSync(nearestExistingPath);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false;
        const parent = dirname(nearestExistingPath);
        if (parent === nearestExistingPath) return false;
        nearestExistingPath = parent;
      }
    }
    return isPathWithin(canonicalRoot, realpathSync(nearestExistingPath));
  } catch {
    return false;
  }
}

/** The credential store's answer for an instance that holds no credential. */
function isMissingCredential(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "category" in error &&
    error.category === "unauthenticated"
  );
}

function isPathWithin(root: string, candidate: string): boolean {
  const confined = relative(root, candidate);
  return (
    confined === "" ||
    (confined !== ".." && !confined.startsWith(`..${sep}`) && !isAbsolute(confined))
  );
}

export type ProvidersDependencies = Pick<
  ServerStart,
  "latencyStats" | "options" | "persistence" | "version"
> &
  Pick<
    AuthorityWiring,
    | "extensionToolApprovalService"
    | "isPairedDeviceScope"
    | "isRestrictedDeviceScope"
    | "liveTurns"
    | "machineChangeFeed"
    | "onWaitingAsk"
    | "processAuthorityNow"
    | "processAuthorityTime"
    | "windowAuthorityStore"
  > &
  Pick<
    AgentRunsWiring,
    | "hostResourceBudget"
    | "agentRunChildWorktree"
    | "agentRunProcessSupervisor"
    | "agentRunSessionStore"
    | "externalContentIngestionStore"
    | "managedWorktreeReceipts"
    | "managedWorktreeSetReceipts"
    | "nativeHarnessRouter"
    | "capacityScheduler"
  > &
  Pick<HarnessStateWiring, "nativeHarnessSessions" | "serverProjectStore" | "serverRegistry"> &
  Pick<
    IntegrationsWiring,
    "githubExtensionSnapshot" | "providerRuntimeNetwork" | "sessionOwnership"
  > &
  Pick<ComputerUseWiring, "computerUseProcess"> &
  Pick<WorkRequestStateWiring, "workRequestRuntime"> &
  Pick<WorkspaceWiring, "spendCeilingService"> &
  Pick<
    FoundationsWiring,
    | "readWindowReach"
    | "codeRepository"
    | "externalLinkedWorktrees"
    | "hostDrain"
    | "personDevices"
    | "providerRuntimeRegistry"
    | "folderThreadProjection"
    | "resolveThreadStrict"
    | "resolveHostStrict"
    | "threadModelRule"
  > &
  Partial<Pick<FoundationsWiring, "folderTurnProjection">> & {
    readonly toolEffectLedger: Pick<ToolEffectLedger, "approvalAnswered" | "forTurn">;
    /** A connector app's thread reads, bound once the Canvas routes are built. */
    readonly connectorAppReads: ConnectorAppReadsSlot;
    /** Marks a thread's running turn as answered from outside a local window. */
    readonly answeredElsewhere: MarkAnsweredElsewhere;
    /** Told as a runtime given a thread's scratch folder exits. */
    readonly runtimeScratch?: Pick<ThreadRuntimeScratch, "launchExited">;
  };

export function wireProviders(deps: ProvidersDependencies) {
  const {
    readWindowReach,
    answeredElsewhere,
    agentRunChildWorktree,
    capacityScheduler,
    agentRunProcessSupervisor,
    agentRunSessionStore,
    codeRepository,
    computerUseProcess,
    extensionToolApprovalService,
    isPairedDeviceScope,
    externalContentIngestionStore,
    externalLinkedWorktrees,
    githubExtensionSnapshot,
    hostDrain,
    isRestrictedDeviceScope,
    liveTurns,
    machineChangeFeed,
    onWaitingAsk,
    managedWorktreeReceipts,
    managedWorktreeSetReceipts,
    nativeHarnessRouter,
    nativeHarnessSessions,
    options,
    persistence,
    processAuthorityNow,
    processAuthorityTime,
    providerRuntimeNetwork,
    sessionOwnership,
    providerRuntimeRegistry,
    serverProjectStore,
    serverRegistry,
    spendCeilingService,
    version,
    windowAuthorityStore,
    folderThreadProjection,
    workRequestRuntime,
  } = deps;
  return Effect.gen(function* () {
    const checkoutThreadDrivers = new Map<
      string,
      { readonly instanceId: string; readonly version: number; readonly driver: ProviderDriver }
    >();
    const providerDataDirectory = persistence.dataDirectory;
    // The provider MCP servers the person let into Plan. Hydrated before any
    // driver is built, so the first Plan launch already carries the marks.
    const mcpPlanReadOnly = new McpPlanReadOnlyService({
      journal: persistence.journal,
      uuid: randomUUID,
      clock: () => decodeUtcTimestamp(new Date().toISOString()),
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    const planMcpServers = (provider: McpPlanServerProvider) =>
      mcpPlanReadOnly.serversFor(provider);
    // The provider tools the person blocked. Hydrated before any driver is
    // built, so the first launch already carries them.
    const blockedToolsService = new BlockedToolsService({
      journal: persistence.journal,
      uuid: randomUUID,
      clock: () => decodeUtcTimestamp(new Date().toISOString()),
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    const blockedTools = (provider: BlockableToolProvider) =>
      blockedToolsService.toolsFor(provider);
    const ownServersOff = (provider: BlockableToolProvider) =>
      blockedToolsService.serversOffFor(provider);
    const harnessRefusal = (instance: Pick<ProviderInstance, "driverKind">) =>
      harnessOffRefusal(persistence, instance);
    const harnessSessionRefusal = (
      instance: Pick<ProviderInstance, "driverKind">,
      sessionId: string,
    ) => (hostDrain.runsSession(sessionId) ? undefined : harnessRefusal(instance));
    const providerOwnChannels = (driverKind: ProviderInstance["driverKind"]) =>
      providerOwnChannelsFromSettings(
        persistence.readShellSettings()?.settings ?? defaultShellSettings(),
        driverKind,
      );
    // What each provider-owned session already holds outlives this process, as
    // the runtime's own history does, so a resumed session's first turn after
    // a restart is sent only what is new.
    heldTurnContext.persistTo(
      new HeldTurnContextFile(join(providerDataDirectory, "providers", "held-turn-context.json")),
    );
    const providerRuntimeUsageLimitsStore = new ProviderRuntimeUsageLimitsStore();
    // Every driver's runtime events pass the tap below, so a request that
    // failed for availability on any thread marks its provider for the next
    // coordinator worker start (docs/design/coordinator-threads.md).
    const providerAvailabilityMarks = new ProviderAvailabilityMarks({ now: () => Date.now() });
    const providerAccountPlanUsageStore = new ProviderAccountPlanUsageStore(
      join(providerDataDirectory, "providers", "plan-usage.json"),
    );
    void providerAccountPlanUsageStore.load().catch(() => undefined);
    let providerUsageLimitsServiceRef: ProviderUsageLimitsService | undefined;
    const recordProviderRuntimeUsage = (event: ProviderRuntimeEvent): void => {
      providerRuntimeUsageLimitsStore.record(event);
      providerAvailabilityMarks.record(event);
      if (event.kind === "rate-limit-window" || event.kind === "rate-limit-bucket") {
        // Saved as it arrives, so a host that closes before the next poll
        // keeps the reading.
        providerUsageLimitsServiceRef?.noteRuntimeEvidence();
      }
      if (event.kind !== "rate-limit-window") return;
      const instance = persistence
        .readProviderInstances()
        .find((candidate) => String(candidate.id) === String(event.instanceId));
      if (instance === undefined) return;
      const directory = claudePlanUsageStateDirectory(instance, homedir());
      if (directory === undefined) return;
      void providerAccountPlanUsageStore.recordWindow(event, directory).catch(() => undefined);
    };
    // Below Full access each runtime reaches only its provider's endpoints,
    // its Project's egress rules, and the person's safe networks.
    const runtimeNetwork = providerRuntimeNetwork;
    // Below Full access a runtime's own `ssh` reaches the Project's registered
    // servers through a folder of its own, and signs in only to them.
    const serverSshKeys =
      options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
        ? undefined
        : makeServerSshKeysBrokerClient({
            url: options.credentialBrokerUrl,
            token: options.credentialBrokerToken,
          });
    const serverAccess: ProviderServerAccessPort = {
      open: (root, openOptions) => {
        if (process.platform === "win32") return Promise.resolve(undefined);
        const projectId = resolveRuntimeProject(persistence, root, externalLinkedWorktrees);
        return openRuntimeServerAccess(() => serverRegistry.serversFor?.(projectId) ?? [], {
          personAgentSocket: () => resolvePersonSshAgent().socket,
          keys: serverSshKeys,
          ...(openOptions?.mode === undefined ? {} : { mode: openOptions.mode }),
        });
      },
    };
    // On Windows a read that serves no one thread (a version or catalog read)
    // runs unconfined only while the host's new threads run with no Octant
    // sandbox; read as each such read starts.
    const windowsCatalogUnconfined = () =>
      hostReadsProviderCatalogUnconfined({
        [THREAD_ROUTE.checkout]: persistence.readCheckoutSettings()?.settings,
        [THREAD_ROUTE.folder]: folderThreadProjection.settings(),
      });
    const windowsConfinementLeases = new WindowsConfinementLeaseStore({
      leaseDirectory: join(providerDataDirectory, "windows-confinement", "leases"),
    });
    if (process.platform === "win32") {
      yield* Effect.promise(() => windowsConfinementLeases.recoverAll());
    }
    const packagedWindowsLauncher =
      process.platform === "win32" ? resolvePackagedWindowsConfineLauncher() : undefined;
    const openCodeProcess =
      options.openCodeProcess ??
      makeOpenCodeProcessLive({ runtimeNetwork, serverAccess, windowsCatalogUnconfined });
    const codexProcessPort =
      options.codexProcess ??
      makeCodexProcessLive({
        octantVersion: version,
        runtimeNetwork,
        serverAccess,
        windowsCatalogUnconfined,
        ...(packagedWindowsLauncher === undefined
          ? {}
          : {
              windowsConfinement: {
                launcherPath: packagedWindowsLauncher,
                leaseStore: windowsConfinementLeases,
              },
            }),
      });
    const codexProcess: CodexProcessPort = {
      start: (input) =>
        Effect.suspend(() =>
          codexProcessPort.start({
            ...input,
            environment: {
              ...(input.environment ?? process.env),
              ...deps.hostResourceBudget.nativeWorkerEnvironment(),
            },
          }),
        ),
    };
    const acpProcess =
      options.acpProcess ??
      makeAcpProcessLive({ runtimeNetwork, serverAccess, windowsCatalogUnconfined });
    const piProcess = options.piProcess ?? makePiProcessLive({ runtimeNetwork, serverAccess });
    const ohMyPiProcess = options.ohMyPiProcess ?? piProcess;
    const extensionPackageStore = new ExtensionPackageStore({
      hostRuntimePath: resolveHostJsRuntime({
        versions: process.versions,
        execPath: process.execPath,
        type: "type" in process && typeof process.type === "string" ? process.type : undefined,
      })?.path,
      dataDirectory: providerDataDirectory,
      uuid: randomUUID,
    });
    let recordExtensionRuntimeEvidence: ((event: ExtensionRuntimeEvidence) => void) | undefined;
    let allowTrustedHostStdio:
      | ((input: Parameters<ExtensionPackageStore["authorizeRuntimeLaunch"]>[0]) => boolean)
      | undefined;
    const extensionSupervisor =
      options.extensionSupervisor ??
      new ExtensionSupervisor({
        process: createNodeExtensionProcessPort({
          receiptDirectory: join(providerDataDirectory, "extensions", "runtime-receipts"),
          ...(packagedWindowsLauncher === undefined
            ? {}
            : {
                windowsConfinement: {
                  launcherPath: packagedWindowsLauncher,
                  leaseStore: windowsConfinementLeases,
                },
              }),
        }),
        clock: () => new Date().toISOString(),
        authorizeLaunch: (input) => {
          if (
            input.sandbox?.kind === "trusted-host-stdio" &&
            allowTrustedHostStdio?.(input) !== true
          ) {
            return Promise.resolve(false);
          }
          return extensionPackageStore.authorizeRuntimeLaunch(input);
        },
        evidence: (event) => recordExtensionRuntimeEvidence?.(event),
      });
    const extensionLifecycleService = new ExtensionLifecycleService({
      connection: persistence.connection,
      journal: persistence.journal,
      store: extensionPackageStore,
      supervisor: {
        blockNewActivation: (extensionId) => extensionSupervisor.blockNewActivation(extensionId),
        drain: (extensionId) => extensionSupervisor.drain(extensionId),
        unregister: (extensionId) => extensionSupervisor.unregister(extensionId),
        receipts: () => extensionSupervisor.receipts(),
        forgetFailedStarts: (extensionId) => extensionSupervisor.forgetFailedStarts?.(extensionId),
        ...(extensionSupervisor.reconcile === undefined
          ? {}
          : { reconcile: async () => await extensionSupervisor.reconcile?.() }),
      },
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      isCompatible: (manifest) => isExtensionPackageCompatible(manifest, version, process.platform),
    });
    recordExtensionRuntimeEvidence = (event) =>
      extensionLifecycleService.recordRuntimeEvidence(event);
    const userGlobalSkillsRoot = join(homedir(), ".agents", "skills");
    const readExtraSkillRoots = () =>
      extraSkillRootsFromSettings(
        (persistence.readShellSettings()?.settings ?? defaultShellSettings()).skillFolders,
        { home: homedir(), userGlobalSkillsRoot },
      );
    const threadSkillRoots = createThreadSkillDiscoveryRootProvider({
      readExtraSkillRoots,
      readProjects: () =>
        persistence.readProjects({ lifecycle: "active" }).flatMap((project) => {
          if (project.type === THREAD_ROUTE.text) return [];
          const revision = project.bindingHistory.at(-1);
          return revision === undefined
            ? []
            : [
                {
                  id: project.id,
                  mode: project.type,
                  root: project.binding.canonicalRoot,
                  bindingRevisionId: revision.revisionId,
                },
              ];
        }),
      readThreads: () => [
        ...readCheckoutThreadsWithOwnWorkingDirectory(persistence.connection).map((thread) => ({
          ...thread,
          mode: THREAD_ROUTE.checkout,
        })),
        ...folderThreadProjection
          .list()
          .map((thread) => ({ ...thread, mode: THREAD_ROUTE.folder })),
      ],
      resolveWorkingDirectory: resolveBoundThreadWorkingDirectory,
      userGlobalSkillsRoot,
    });
    const extensionSkillRoots: SkillDiscoveryRootProvider = options.extensionSkillRoots ?? {
      resolve: async () => {
        const roots = await threadSkillRoots.resolve();
        return roots.length > 0
          ? roots
          : [
              {
                workingDirectory: process.cwd(),
                projectRoot: process.cwd(),
                projectRef: "server-working-directory",
                userGlobalSkillsRoot,
                extraSkillRoots: readExtraSkillRoots(),
              },
            ];
      },
    };
    const skillDiscoveryService = new SkillDiscoveryService({ roots: extensionSkillRoots });
    const isPackageFetchAllowed = () =>
      (persistence.readShellSettings()?.settings ?? defaultShellSettings())
        .marketplaceFetchesEnabled;
    const standaloneSkillService = new StandaloneSkillService({
      discovery: skillDiscoveryService,
      lifecycle: extensionLifecycleService,
      activationStore: new ShellSettingsStandaloneSkillActivationStore({ persistence }),
    });
    const refreshStandaloneSkills: () => Promise<void> = async () => {
      skillDiscoveryService.stopWatching();
      await standaloneSkillService.reconcile();
    };
    const stopSkillFolderSettings = observeSkillFolderSettings({
      journal: persistence.journal,
      read: () =>
        (persistence.readShellSettings()?.settings ?? defaultShellSettings()).skillFolders,
      reconcile: refreshStandaloneSkills,
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        stopSkillFolderSettings();
        skillDiscoveryService.close();
      }),
    );
    yield* Effect.tryPromise({
      try: async () => {
        await extensionPackageStore.initialize();
        await providerRuntimeRegistry.reconcile();
        await options.codeOperationRuntime?.reconcile?.();
        await computerUseProcess.reconcile?.();
        await agentRunProcessSupervisor.reconcile?.();
        await extensionSupervisor.reconcile?.();
        await extensionLifecycleService.reconcileStartup();
        await standaloneSkillService.reconcile();
      },
      catch: () =>
        new ServerStartupFailed({
          category: "server-unavailable",
          message: "Octant extension storage requires recovery.",
        }),
    });
    const localPluginFolderRegistry =
      options.localPluginFolderRegistry ??
      new LocalPluginFolderRegistry({
        appVersion: version,
        platform: process.platform,
        statePath: join(providerDataDirectory, "extensions", "local-plugin-folders.json"),
      });
    yield* Effect.promise(() => localPluginFolderRegistry.initialize());
    // The packages the host writes for MCP servers a person adds by hand live
    // in the host's own folder, registered under their own source kind, with
    // their secret values in the broker's namespace for them.
    const userAddedPluginRegistry = new LocalPluginFolderRegistry({
      appVersion: version,
      platform: process.platform,
      statePath: join(providerDataDirectory, "extensions", "user-added-servers.json"),
      sourceKind: "user-added",
    });
    yield* Effect.promise(() => userAddedPluginRegistry.initialize());
    // Sign-in to a hosted server needs the host OAuth service, which is made
    // further down once the broker is known; the holder lets the session
    // manager and the routes reach it from here.
    const mcpServerSignInHolder: { current: McpServerSignIn | undefined } = { current: undefined };
    const userAddedMcpServers = new UserAddedMcpServerStore({
      directory: join(providerDataDirectory, "extensions", "user-added"),
      registry: userAddedPluginRegistry,
      installPackage: createConnectorPackageInstaller({
        fetch: globalThis.fetch,
        isFetchAllowed: isPackageFetchAllowed,
      }),
      ...(options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
        ? {}
        : {
            secrets: makeMcpServerCredentialBrokerClient({
              url: options.credentialBrokerUrl,
              token: options.credentialBrokerToken,
            }),
            // A server's secret may name an item in a linked secret store
            // instead of holding a value.
            linkedSecrets: makeConnectorLinkedSecrets({
              broker: makeSecretStoreBrokerClient({
                url: options.credentialBrokerUrl,
                token: options.credentialBrokerToken,
              }),
              journal: secretStoresJournal({
                journal: persistence.journal,
                connection: persistence.connection,
                uuid: randomUUID,
                now: () => new Date().toISOString(),
              }),
            }),
          }),
    });
    allowTrustedHostStdio = (launch) =>
      trustedHostStdioLaunchAllowed({
        launch,
        packages: extensionLifecycleService.snapshot().packages,
        strict: (threadId) =>
          threadId === null ? deps.resolveHostStrict() : deps.resolveThreadStrict(threadId),
        servers: userAddedMcpServers,
      });
    // The address a user-added server's package names, read from the
    // installed package itself so a sign-in can only ever target the server
    // the person added.
    const mcpServerSignInPolicy = async (extensionId: string, componentId: string) => {
      const packageState = extensionLifecycleService
        .snapshot()
        .packages.find((candidate) => String(candidate.extensionId) === extensionId);
      if (packageState === undefined) return undefined;
      const policy = await userAddedMcpServers.signInPolicy(packageState, componentId, () =>
        extensionPackageStore.readVerifiedConfiguration(
          {
            extensionId: packageState.extensionId,
            packageId: packageState.packageId,
            version: packageState.version,
            digest: packageState.digest,
          },
          componentId,
        ),
      );
      if (policy === undefined) return undefined;
      return bindGeneratedMcpSignInPolicy({
        policy,
        packageState,
        componentId,
        readPackage: () =>
          extensionLifecycleService
            .snapshot()
            .packages.find((candidate) => String(candidate.extensionId) === extensionId),
      });
    };
    const mcpServerSignInAddress = async (
      extensionId: string,
      componentId: string,
    ): Promise<string | undefined> => (await mcpServerSignInPolicy(extensionId, componentId))?.url;
    // Settings asks about every MCP server component, so a host without the
    // broker names the missing broker only for a server that could sign in;
    // every other component, a third-party plugin's included, has nothing to
    // show rather than a refusal and a Sign in button that cannot work.
    const signInOrUnavailable = async (
      extensionId: string,
      componentId: string,
      run: (signIn: McpServerSignIn) => Promise<McpServerSignInView>,
    ): Promise<McpServerSignInView> => {
      if (mcpServerSignInHolder.current !== undefined) return run(mcpServerSignInHolder.current);
      return (await mcpServerSignInAddress(extensionId, componentId)) === undefined
        ? { kind: "not-applicable" }
        : {
            kind: "refused",
            reason: "unavailable",
            message: "Signing in needs the Octant app open on this computer.",
          };
    };
    // What Claude Code, Codex, other tools, and local Projects' `.mcp.json`
    // keep on this computer, read for a local window to pick from; Octant never
    // writes to their files.
    const activeLocalProjects = () =>
      persistence
        .readProjects({ lifecycle: "active" })
        .flatMap((project) =>
          (project.type === THREAD_ROUTE.folder || project.type === THREAD_ROUTE.checkout) &&
          "binding" in project &&
          typeof project.binding === "object" &&
          project.binding !== null &&
          "canonicalRoot" in project.binding &&
          typeof project.binding.canonicalRoot === "string"
            ? [{ id: String(project.id), name: project.name, root: project.binding.canonicalRoot }]
            : [],
        );
    const agentToolingDiscovery = new AgentToolingDiscovery({
      home: homedir(),
      projectRoots: () => activeLocalProjects().map((entry) => entry.root),
      projectEntries: activeLocalProjects,
      env: process.env,
      claudeFolders: async () =>
        claudeSettingsFolders(
          persistence.readProviderInstances(),
          await snapshotClaudeHostEnvironment(),
          homedir(),
        ),
    });
    const extensionPackageResolver =
      options.extensionPackageResolver ??
      new ExtensionPackageResolver({
        localFolderRegistry: localPluginFolderRegistry,
        userAddedRegistry: userAddedPluginRegistry,
      });
    // A pin offers a plugin on every folder or checkout turn in one Project. The
    // turn's extension resolver turns each pinned id into a selection against
    // the Project's current catalog, so a pin to a package that is not
    // installed, trusted and switched on is skipped rather than failing the turn.
    const extensionProjectPinStore = new ExtensionProjectPinStore({
      journal: persistence.journal,
      connection: persistence.connection,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    const pinnedExtensionIds = (projectId: string): ReadonlyArray<string> =>
      extensionProjectPinStore.list(projectId);
    const suppressedExtensionIds = (projectId: string): ReadonlyArray<string> =>
      extensionProjectPinStore.listSuppressed(projectId);
    const readInstallInfo = (extensionId: string) =>
      readExtensionInstallInfo(persistence.connection, extensionId);
    const readCreatedSequence = (threadId: string) =>
      readThreadCreatedSequence(persistence.connection, threadId);
    // A connector marked for every new thread is copied into each Chat, Work
    // and checkout thread as it is created; turns read the thread's copy, so a
    // change to the marks never alters a thread that is already running.
    const extensionNewThreadOfferStore = new ExtensionNewThreadOfferStore({
      journal: persistence.journal,
      connection: persistence.connection,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    const newThreadOfferIds = (): ReadonlyArray<ToolExtensionId> =>
      extensionNewThreadOfferStore.list().map((id) => decodeToolExtensionId(id));
    const extensionToolGrantStore = new ExtensionToolGrantStore({
      journal: persistence.journal,
      connection: persistence.connection,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    const readConnectorConnection = async ({ extensionId, componentId }: ConnectorAccessTarget) => {
      const record = readExtensionRecord(persistence.connection, extensionId);
      const manifest = record?.current;
      if (
        record === undefined ||
        record.tombstoned ||
        manifest === undefined ||
        !("sourceRef" in manifest.source) ||
        !manifest.components.some(
          (component) => component.kind === "mcp-server" && String(component.id) === componentId,
        )
      )
        return undefined;
      const sourceRef = manifest.source.sourceRef;
      const connector = userAddedMcpServers.catalogConnector(sourceRef);
      const local = userAddedMcpServers.localSetupId(sourceRef);
      if (connector === undefined && local === undefined) return undefined;
      const consent =
        connector?.auth.kind === "sign-in"
          ? await mcpServerSignInHolder.current?.standingAccessIdentity(extensionId, componentId)
          : undefined;
      if (connector?.auth.kind === "sign-in" && consent === undefined) return {};
      if (
        readExtensionRecord(persistence.connection, extensionId)?.activationVersion !==
        record.activationVersion
      )
        return {};
      const digest = createHash("sha256")
        .update(
          JSON.stringify([
            sourceRef,
            manifest.digest,
            record.grantsEnded?.sequence,
            connector?.id ?? local,
            consent,
          ]),
        )
        .digest("hex");
      return { binding: `sha256:${digest}` };
    };
    const connectorAccess = new ConnectorAccessStore({
      journal: persistence.journal,
      uuid: randomUUID,
      now: () => decodeUtcTimestamp(new Date().toISOString()),
      readConnection: readConnectorConnection,
      offerable: ({ extensionId, componentId }) => {
        const record = readExtensionRecord(persistence.connection, extensionId);
        const manifest = record?.current;
        return (
          record?.tombstoned === false &&
          manifest !== undefined &&
          "sourceRef" in manifest.source &&
          userAddedMcpServers.addedByHand(manifest.source.sourceRef) &&
          manifest.components.some(
            (component) => component.kind === "mcp-server" && String(component.id) === componentId,
          )
        );
      },
      providerDestinations: () =>
        persistence
          .readProviderInstances()
          .filter((instance) => instance.enabled)
          .map((instance) => ({ id: instance.id, label: instance.displayName.slice(0, 256) })),
      newThreadOffers: {
        offered: (extensionId) => extensionNewThreadOfferStore.list().includes(extensionId),
        set: (extensionId, offered, actor) =>
          extensionNewThreadOfferStore.set(extensionId, offered, actor),
      },
    });
    const connectorOff = async (target: ConnectorAccessTarget): Promise<boolean> =>
      (await connectorAccess.modeFor(target)) === "off";
    const connectorHistory = createConnectorHistoryPolicy({
      connection: persistence.connection,
      journal: persistence.journal,
      actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
      access: connectorAccess,
      approvals: extensionToolApprovalService,
      readAncestor: (threadId) =>
        connectorHistoryAncestor(
          {
            [THREAD_ROUTE.text]: (id) => persistence.readThreadWithoutFolder(id),
            [THREAD_ROUTE.checkout]: (id) => persistence.readThreadWithCheckout(id),
            [THREAD_ROUTE.folder]: (id) => folderThreadProjection.read(id),
          },
          threadId,
        ),
      readDestination: (providerInstanceId) => {
        const provider = persistence.readProviderInstance(
          decodeProviderInstanceId(providerInstanceId),
        );
        return provider?.enabled === true
          ? { label: provider.displayName.slice(0, 256).trim(), revision: String(provider.version) }
          : undefined;
      },
    });
    const agentPluginMcpSessionManager =
      options.agentPluginMcpSessionManager ??
      new AgentPluginMcpSessionManager({
        store: extensionPackageStore,
        connectorCallsOff: async (target) => (await connectorAccess.modeFor(target)) === "off",
        connectorResultSource: async (target) => {
          try {
            const connection = await readConnectorConnection(target);
            if (connection !== undefined) return connection.binding ?? "unverified-connector";
            const record = readExtensionRecord(persistence.connection, target.extensionId);
            return record?.tombstoned === false &&
              record.current?.components.some(
                (component) =>
                  component.kind === "mcp-server" && String(component.id) === target.componentId,
              ) === true
              ? "unmanaged-mcp"
              : "unverified-connector";
          } catch {
            return "unverified-connector";
          }
        },
        authorizeGoogleToolCall: (call, approval) =>
          askForGoogleToolApproval(extensionToolApprovalService, call, approval),
        authorizeAppToolCall: createConnectorAppToolCallAuthorizer({
          approvals: extensionToolApprovalService,
          connectorAccess: (call) => connectorAccess.modeFor(call),
        }),
        authorizeToolCall: createExtensionToolCallAuthorizer({
          grants: extensionToolGrantStore,
          approvals: extensionToolApprovalService,
          connectorAccess: (call) => connectorAccess.modeFor(call),
          threadStrict: (threadId) => deps.resolveThreadStrict(threadId),
          isHostScope: isRoutineHostScope,
          isRestrictedDeviceScope,
          // The mark adds a network server's ask only under Strict; outside it
          // the remembered grants decide as they did before the mark.
          threadTainted: (threadId) =>
            readThreadExternalContentTaint(persistence.connection, threadId)
              .externalContentIngested && deps.resolveThreadStrict(threadId),
          outsideContent: (threadId) =>
            readApprovalOutsideContent(persistence.connection, threadId),
          verifiedPublisherKey: (version) =>
            readVerifiedPublisherKey(persistence.connection, version),
          updateLine: (version) => readUpdateLine(persistence.connection, version),
        }),
        // A checkout thread's Project decides, as it does for a merge from the
        // shell; a checkout thread whose Project cannot be read is refused its
        // merge, and a folder or text thread has no such switch.
        agentsMayMerge: (threadId) => {
          try {
            const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
            return (
              thread === undefined ||
              codeProjectAgentsMayMerge(persistence.readProject(thread.projectId))
            );
          } catch {
            return false;
          }
        },
        recordExternalContentIngestion: (input) => externalContentIngestionStore.record(input),
        isUserAddedSource: (sourceRef) => userAddedMcpServers.owns(sourceRef),
        addedByHandSource: (sourceRef) => userAddedMcpServers.addedByHand(sourceRef),
        allowNetworkForSource: (sourceRef) => userAddedMcpServers.allowNetwork(sourceRef),
        strictForScope: (scope) =>
          scope.threadId === null
            ? deps.resolveHostStrict()
            : deps.resolveThreadStrict(String(scope.threadId)),
        checkoutContextForScope: (scope) => {
          if (scope.mode !== THREAD_ROUTE.checkout) return "";
          if (scope.threadId === null) return undefined;
          try {
            const thread = persistence.readThreadWithCheckout(
              decodeThreadId(String(scope.threadId)),
            );
            if (thread === undefined) return undefined;
            return `${String(thread.repositoryId)}\u0000${String(thread.bindingRevisionId)}\u0000${String(thread.checkoutId)}`;
          } catch {
            return undefined;
          }
        },
        egressHostsForSource: (sourceRef) => userAddedMcpServers.egressHosts(sourceRef),
        askEveryCallForSource: (sourceRef) => userAddedMcpServers.askEveryCall(sourceRef),
        exclusiveForSource: (sourceRef) => userAddedMcpServers.exclusive(sourceRef),
        bindUserAddedAuthentication: (launch, target) =>
          mcpServerSignInHolder.current?.bindAuthentication(
            target.extensionId,
            target.componentId,
            launch,
          ) ?? Promise.resolve(undefined),
        resolveUserAddedSecrets: async (launch, target) => {
          const withSecrets = await userAddedMcpServers.resolveLaunchSecrets(launch);
          const signIn = mcpServerSignInHolder.current;
          return signIn === undefined
            ? withSecrets
            : signIn.attachBearer(target.extensionId, target.componentId, withSecrets);
        },
        ...(extensionSupervisor instanceof ExtensionSupervisor
          ? { stdioSupervisor: extensionSupervisor }
          : {}),
      });
    const persistedExtensionActivationPolicy = createPersistedExtensionActivationPolicy({
      readProject: (projectId) => persistence.readProject(projectId),
      readThreadWithoutFolder: (threadId) => persistence.readThreadWithoutFolder(threadId),
      readThreadWithFolderGrant: (threadId) => folderThreadProjection.read(threadId),
      readThreadWithCheckout: (threadId) => persistence.readThreadWithCheckout(threadId),
    });
    const extensionActivationService = new ExtensionActivationService({
      policy: options.extensionActivationPolicy ?? persistedExtensionActivationPolicy,
      compatibility: (packageState) =>
        isExtensionCompatibilityCompatible(packageState.compatibility, version, process.platform),
      catalogStatus: () => "offline",
    });
    const installedExtensionIds = new Set(
      extensionLifecycleService
        .snapshot()
        .packages.filter((pkg) => pkg.activation.installed)
        .map((pkg) => String(pkg.extensionId)),
    );
    const extensionApiService = new ExtensionApiService({
      lifecycle: extensionLifecycleService,
      resolver: extensionPackageResolver,
      skills: standaloneSkillService,
      bundledPlugins: new BundledPluginSwitchStore({
        journal: persistence.journal,
        connection: persistence.connection,
        uuid: randomUUID,
        clock: () => new Date().toISOString(),
        actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      }),
      activation: {
        resolve: (snapshot, query) =>
          agentPluginMcpSessionManager.projectEffectiveState(
            extensionActivationService.resolve(snapshot, query),
          ),
      },
      onStateChanged: async (snapshot, command) => {
        // Uninstall, rollback, and withdrawn trust end the package's remembered
        // tool approvals, so bringing it back restores none of them.
        extensionToolGrantStore.revokeForLifecycleChange(command);
        for (const extensionId of collectUninstalledExtensionIds(
          installedExtensionIds,
          snapshot,
          command,
        )) {
          extensionProjectPinStore.forgetExtension(extensionId);
          extensionNewThreadOfferStore.forgetExtension(extensionId);
          connectorOfferProposals.forgetExtension(extensionId);
        }
        // Settings has no thread authority. Drain only package/components whose
        // lifecycle state changed; unrelated in-flight MCP calls remain intact.
        await agentPluginMcpSessionManager.reconcileLifecycleSnapshot(snapshot);
      },
      userAddedMcpServers: {
        owns: (sourceRef) => userAddedMcpServers.owns(sourceRef),
        localSetupId: (sourceRef) => userAddedMcpServers.localSetupId(sourceRef),
        prepareRemoval: async (extensionId, actor) =>
          (await mcpServerSignInHolder.current?.preparePackageRemoval(extensionId, actor)) ??
          (() => undefined),
        remove: async (sourceRef, extensionId) => {
          await mcpServerSignInHolder.current?.forgetPackage(extensionId);
          // Stop the package's processes first, so nothing rewrites its state,
          // then drop the state it kept (a connector's stored login).
          await agentPluginMcpSessionManager.reconcileLifecycleSnapshot(
            extensionLifecycleService.snapshot(),
          );
          await extensionPackageStore.removePluginData(extensionId);
          await userAddedMcpServers.remove(sourceRef);
        },
      },
    });
    const resolveSelectedExtensions = createSelectedExtensionResolver({
      currentEffectiveState: (query) =>
        extensionActivationService.resolve(extensionApiService.snapshot(), query),
      currentSnapshot: () => extensionApiService.snapshot(),
      snapshot: async () => {
        await standaloneSkillService.reconcile();
        return extensionApiService.snapshot();
      },
      resolveEffectiveState: (snapshot, query) =>
        extensionActivationService.resolve(snapshot, query),
      providerFamily: (thread) => {
        const instance = persistence.readProviderInstance(thread.providerInstanceId);
        return instance === undefined
          ? undefined
          : Schema.decodeUnknownSync(ExtensionProviderFamily)(instance.driverKind);
      },
      reconcileEffectiveState: async (effective, placed) => {
        await agentPluginMcpSessionManager.reconcile(effective, placed);
        return agentPluginMcpSessionManager.projectEffectiveState(effective);
      },
      materialLoader: createStoredExtensionMaterialLoader(extensionPackageStore, {
        mcpToolsForComponent: ({ packageId, componentId, scope }) =>
          agentPluginMcpSessionManager.toolDefinitionsFor(packageId, componentId, scope),
        skillDirectoryContext: (skillId) => skillDiscoveryService.directoryContext(skillId),
      }),
      toolExecution:
        options.extensionToolExecution ?? agentPluginMcpSessionManager.createToolExecutionPort(),
      // Read from the same verified package the session manager launches.
      mcpServerTransport: async ({ componentId, displayName, ...target }) =>
        transportOf(
          await extensionPackageStore.readVerifiedConfiguration(target, componentId),
          displayName,
          componentId,
        ),
      connectorOff,
      extensionInstallInfo: readInstallInfo,
      threadCreatedSequence: readCreatedSequence,
      inspectScope: (scope, targets) => agentPluginMcpSessionManager.inspectScope(scope, targets),
      carriesAppManagedTools: (thread) => {
        const observed = providerRuntimeRegistry.observedState(thread.providerInstanceId);
        return (
          browserToolTransport(
            observed,
            String(thread.modelId),
            appToolLevelForThread(persistence, thread, deps.resolveThreadStrict(String(thread.id))),
          ) === true
        );
      },
    });
    // What the harness `skill` tool reads: the same snapshot, activation,
    // and material a turn's selections resolve through.
    const effectiveSkills = createEffectiveSkillReader({
      snapshot: async () => {
        await standaloneSkillService.reconcile();
        return extensionApiService.snapshot();
      },
      resolveEffectiveState: (snapshot, query) =>
        extensionActivationService.resolve(snapshot, query),
      providerFamily: (providerInstanceId) => {
        const instance = persistence.readProviderInstance(providerInstanceId);
        return instance === undefined
          ? undefined
          : Schema.decodeUnknownSync(ExtensionProviderFamily)(instance.driverKind);
      },
      materialLoader: createStoredExtensionMaterialLoader(extensionPackageStore, {
        skillDirectoryContext: (skillId) => skillDiscoveryService.directoryContext(skillId),
      }),
    });
    githubExtensionSnapshot.read = () => extensionApiService.snapshot();
    // One store for the host: the folder picker issues a receipt through the
    // extension routes, and installing a Browser extension consumes it.
    const localPluginImportReceipts = new LocalPluginImportReceiptStore();
    // Adding or removing a tool on a Claude Code or Codex account runs that
    // provider's own command against the account's folder. The secret an OAuth
    // client needs waits in the broker's namespace for MCP servers until the
    // person confirms the command, then goes to the command through its
    // environment.
    // Marking a provider's MCP server for Plan is answered beside the tooling
    // that adds and removes those servers, under its own authority rule: a
    // paired device may mark one, where only a window may run a command.
    const mcpPlanReadOnlyRoutes = createMcpPlanReadOnlyRouteHandler({
      service: mcpPlanReadOnly,
      windowAuthorityStore,
    });
    const providerToolingCommandRoutes = createProviderToolingRouteHandler({
      windowAuthorityStore,
      service: new ProviderToolingService({
        readInstance: (instanceId) => persistence.readProviderInstance(instanceId),
        runner: runProviderToolingProcess,
        hostEnvironment: () => process.env,
        homeDirectory: homedir(),
        workingDirectory: join(providerDataDirectory, "provider-tooling"),
        confirmMinutes: () =>
          (persistence.readShellSettings()?.settings ?? defaultShellSettings())
            .toolingCommandConfirmMinutes,
        ...(options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
          ? {}
          : {
              secrets: makeMcpServerCredentialBrokerClient({
                url: options.credentialBrokerUrl,
                token: options.credentialBrokerToken,
              }),
            }),
        record: makeProviderToolingJournalRecorder({
          journal: persistence.journal,
          actorId: OCTANT_LOCAL_ACTOR_ID,
          uuid: randomUUID,
          clock: () => new Date().toISOString(),
        }),
      }),
    });
    const blockedToolsRoutes = createBlockedToolsRouteHandler({
      service: blockedToolsService,
      windowAuthorityStore,
    });
    const providerToolingRoutes = async (request: Request): Promise<Response | undefined> =>
      (await mcpPlanReadOnlyRoutes(request)) ??
      (await blockedToolsRoutes(request)) ??
      (await providerToolingCommandRoutes(request));
    const listServerConnections = (only?: (extensionId: string, componentId: string) => boolean) =>
      listMcpServerConnections({
        ...(only === undefined ? {} : { only }),
        snapshot: () => extensionLifecycleService.snapshot(),
        addedInSettings: (sourceRef) => userAddedMcpServers.owns(sourceRef),
        observations: () => agentPluginMcpSessionManager.connectionObservations(),
        // Asked as a reader: a local window's status read polls a pending
        // sign-in and may finish it, which a listing must never do.
        signInStatus: (extensionId, componentId) =>
          signInOrUnavailable(extensionId, componentId, (signIn) =>
            signIn.status(extensionId, componentId, "remote-device"),
          ),
        readConfiguration: (packageState, componentId) =>
          extensionPackageStore.readVerifiedConfiguration(
            {
              extensionId: packageState.extensionId,
              packageId: packageState.packageId,
              version: packageState.version,
              digest: packageState.digest,
            },
            componentId,
          ),
      });
    const threadMcpSignIns = createThreadMcpSignInReader({
      snapshot: () => extensionApiService.snapshot(),
      resolveEffectiveState: (snapshot, query) =>
        extensionActivationService.resolve(snapshot, query),
      connections: (servers) =>
        listServerConnections((extensionId, componentId) =>
          servers.has(`${extensionId}/${componentId}`),
        ),
      thread: createThreadMcpSignInThreads({
        readThread: (threadId) => persistence.readThread(threadId),
        driverKind: (providerInstanceId) =>
          persistence.readProviderInstance(providerInstanceId)?.driverKind,
        onServer: (projectId) => serverProjectStore.project(projectId) !== undefined,
        strict: (threadId) => deps.resolveThreadStrict(threadId),
        carriesAppManagedTools: (thread) =>
          browserToolTransport(
            providerRuntimeRegistry.observedState(thread.providerInstanceId),
            String(thread.modelId),
            appToolLevelForThread(persistence, thread, deps.resolveThreadStrict(String(thread.id))),
          ),
        pinnedExtensionIds,
        suppressedExtensionIds,
        extensionInstallInfo: readInstallInfo,
        threadCreatedSequence: readCreatedSequence,
        platform: process.platform,
      }),
    });
    const canAccessMentionProject = createThreadProviderMentionsAccess({
      listLiveWindowIds: () => windowAuthorityStore.listWindowIds(),
      readWorkspace: readWindowReach,
      readProject: (projectId) => persistence.readProject(projectId),
      readDevices: () => readDeviceRegistrations(persistence.connection),
      approvedByPerson: deps.personDevices.isPersonDevice,
      isRestrictedDeviceScope,
    });
    const passiveSignInStatus = (extensionId: string, componentId: string) =>
      signInOrUnavailable(extensionId, componentId, (signIn) =>
        signIn.status(extensionId, componentId, "remote-device"),
      );
    const readDiagnosticsThread = (
      mode: ThreadRoute,
      threadId: string,
    ): ThreadMcpDiagnosticsThread | undefined => {
      let decodedThreadId: ReturnType<typeof decodeThreadId>;
      try {
        decodedThreadId = decodeThreadId(threadId);
      } catch {
        return undefined;
      }
      const checkoutThread =
        mode === THREAD_ROUTE.checkout
          ? persistence.readThreadWithCheckout(decodedThreadId)
          : undefined;
      const folderThread =
        mode === THREAD_ROUTE.folder ? folderThreadProjection.read(decodedThreadId) : undefined;
      const textThread =
        mode === THREAD_ROUTE.text
          ? persistence.readThreadWithoutFolder(decodedThreadId)
          : undefined;
      const thread = checkoutThread ?? folderThread ?? textThread;
      if (thread === undefined) return undefined;
      const instance = persistence.readProviderInstance(thread.providerInstanceId);
      if (instance === undefined) return undefined;
      const bound = mode !== THREAD_ROUTE.text;
      const projectId = thread.projectId ?? null;
      const project = projectId === null ? undefined : persistence.readProject(projectId);
      const onServer =
        bound && projectId !== null && serverProjectStore.project(String(projectId)) !== undefined;
      const windowsStrict =
        process.platform === "win32" && !onServer && deps.resolveThreadStrict(String(thread.id));
      const observed = providerRuntimeRegistry.observedState(thread.providerInstanceId);
      const rawCarries =
        checkoutThread !== undefined
          ? browserToolTransport(
              observed,
              String(checkoutThread.modelId),
              appToolLevelForThread(
                persistence,
                checkoutThread,
                deps.resolveThreadStrict(String(checkoutThread.id)),
              ),
            )
          : folderThread !== undefined
            ? browserToolTransport(
                observed,
                String(folderThread.modelId),
                appToolLevelForThread(
                  persistence,
                  folderThread,
                  deps.resolveThreadStrict(String(folderThread.id)),
                ),
              )
            : browserToolTransport(observed, String(thread.modelId));
      const carriesTools: boolean | "unknown" = rawCarries === undefined ? "unknown" : rawCarries;
      const projectOverrides = new Map<string, "inherit" | "pin" | "suppress">();
      if (bound && projectId !== null) {
        for (const override of extensionProjectPinStore.listOverrides(String(projectId))) {
          projectOverrides.set(override.extensionId, override.mode);
        }
      }
      const createdSequence = readCreatedSequence(String(thread.id));
      return {
        mode,
        threadId: String(thread.id),
        lifecycle: thread.lifecycle,
        projectId,
        ...(project === undefined ? {} : { projectName: project.name }),
        projectActive: projectId === null ? true : project?.lifecycle === "active",
        version: thread.version,
        createdAt: thread.createdAt,
        ...(createdSequence === undefined ? {} : { createdSequence }),
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
        providerFamily: Schema.decodeUnknownSync(ExtensionProviderFamily)(instance.driverKind),
        carriesTools,
        ...("toolsOff" in thread && thread.toolsOff === true ? { toolsOff: true } : {}),
        ...(windowsStrict ? { windowsStrict: true } : {}),
        ...(onServer ? { onServer: true } : {}),
        offeredExtensionIds: (thread.offeredExtensionIds ?? []).map(String),
        projectOverrides,
      };
    };
    const readSavedCodexResumeCursor = (
      thread: ThreadMcpDiagnosticsThread,
    ): ProviderResumeCursor | undefined => {
      if (thread.providerFamily !== "codex") return undefined;
      try {
        const decodedId = decodeThreadId(thread.threadId);
        if (thread.mode === THREAD_ROUTE.checkout) {
          const latest = persistence.journal.latestThreadEvents({
            aggregateType: THREAD_PROTOCOL.checkoutOperation,
            threadId: thread.threadId,
            kind: "provider-session-ready",
            limit: 1,
          })[0];
          if (latest === undefined) return undefined;
          const frame = decodeCodeOperationEventFrame(latest.payload);
          if (
            frame.event.kind === "provider-session-ready" &&
            String(frame.event.providerInstanceId) === String(thread.providerInstanceId) &&
            frame.event.resumeCursor?.driverKind === "codex"
          ) {
            return frame.event.resumeCursor;
          }
          return undefined;
        }
        if (thread.mode === THREAD_ROUTE.folder) {
          const turns = deps.folderTurnProjection?.listForThread(decodedId) ?? [];
          for (let index = turns.length - 1; index >= 0; index -= 1) {
            const cursor = turns[index]?.resumeCursor;
            if (cursor !== undefined) {
              return cursor.driverKind === "codex" ? cursor : undefined;
            }
          }
          return undefined;
        }
        const chatView = readFolderlessThreadView(persistence.connection, decodedId);
        if (chatView === undefined) return undefined;
        for (let turnIndex = chatView.turns.length - 1; turnIndex >= 0; turnIndex -= 1) {
          const attempts = chatView.turns[turnIndex]?.attempts ?? [];
          for (let attemptIndex = attempts.length - 1; attemptIndex >= 0; attemptIndex -= 1) {
            const cursor = attempts[attemptIndex]?.resumeCursor;
            if (cursor !== undefined) {
              return cursor.driverKind === "codex" ? cursor : undefined;
            }
          }
        }
        return undefined;
      } catch {
        return undefined;
      }
    };
    const readThreadMcpDiagnostics = createThreadMcpDiagnosticsReader({
      snapshot: () => extensionApiService.snapshot(),
      resolveEffectiveState: (snapshot, query) =>
        extensionActivationService.resolve(snapshot, query),
      readThread: readDiagnosticsThread,
      inspectScope: (scope, targets) => agentPluginMcpSessionManager.inspectScope(scope, targets),
      liveTurnMcpSnapshot: (threadId) => liveTurns.mcpSnapshot(threadId),
      signInStatus: passiveSignInStatus,
      addedInSettings: (sourceRef) => userAddedMcpServers.owns(sourceRef),
      readConfiguration: (packageState, componentId) =>
        extensionPackageStore.readVerifiedConfiguration(
          {
            extensionId: packageState.extensionId,
            packageId: packageState.packageId,
            version: packageState.version,
            digest: packageState.digest,
          },
          componentId,
        ),
      connectorOff,
      extensionInstallInfo: readInstallInfo,
      assessFixedToolContinuation: ({ thread, nextTurn, toolDefinitionsByComponent }) =>
        assessCodexFixedToolContinuation({
          providerFamily: thread.providerFamily,
          resumeCursor: readSavedCodexResumeCursor(thread),
          nextTurn,
          toolDefinitionsByComponent,
        }),
    });
    const isConnectorProposalScopeCurrent = (scopeId: WindowId): boolean =>
      windowAuthorityStore.listWindowIds().some((id) => String(id) === String(scopeId)) ||
      (isPairedDeviceScope(scopeId) && !isRestrictedDeviceScope(scopeId));
    const connectorOfferProposals = new ConnectorOfferProposalService({
      projectPins: extensionProjectPinStore,
      readSnapshot: () => extensionApiService.snapshot(),
      extensionInstallInfo: readInstallInfo,
      readSignInStatus: passiveSignInStatus,
      readStandingAccessIdentity: async (extensionId, componentId) => {
        const signIn = mcpServerSignInHolder.current;
        if (signIn === undefined) return undefined;
        return await signIn.standingAccessIdentity(extensionId, componentId);
      },
      readAccountAuthRevision: () => mcpServerSignInHolder.current?.authRevision() ?? 0,
      connectorOff,
      readProject: (projectId) => {
        try {
          const project = persistence.readProject(decodeProjectId(projectId));
          if (project === undefined || project.type === THREAD_ROUTE.text) return undefined;
          return {
            id: project.id,
            name: project.name,
            type: project.type,
            lifecycle: project.lifecycle,
          };
        } catch {
          return undefined;
        }
      },
      threadActiveInProject: (mode, threadId, projectId) =>
        isThreadActiveForConnectorProposal({
          mode,
          threadId,
          projectId,
          readProject: (id) => persistence.readProject(id),
          readCheckoutThread: (id) => persistence.readThreadWithCheckout(id),
          readFolderThread: (id) => folderThreadProjection.read(id),
        }),
      isInheritedInThread: (mode, threadId, extensionId) => {
        const diagThread = readDiagnosticsThread(mode, threadId);
        if (diagThread === undefined) return false;
        if (!diagThread.offeredExtensionIds.includes(extensionId)) return false;
        return !isInheritedOfferInvalidatedByReinstall({
          info: readInstallInfo(extensionId),
          ...(diagThread.createdAt === undefined ? {} : { threadCreatedAt: diagThread.createdAt }),
          ...(diagThread.createdSequence === undefined
            ? {}
            : { threadCreatedSequence: diagThread.createdSequence }),
        });
      },
      isScopeCurrent: isConnectorProposalScopeCurrent,
      uuid: randomUUID,
      onChanged: () => machineChangeFeed.publish(["tool-approvals"]),
      onAsked: onWaitingAsk,
    });
    const canOfferOverrideExtension = (extensionId: string): boolean =>
      extensionApiService
        .snapshot()
        .packages.some(
          (pkg) =>
            String(pkg.extensionId) === extensionId &&
            pkg.activation.installed &&
            pkg.source.kind !== "bundled",
        );
    const isActiveWorkOrCodeProject = (projectId: string): boolean => {
      try {
        const project = persistence.readProject(decodeProjectId(projectId));
        return (
          project !== undefined &&
          project.lifecycle === "active" &&
          project.type !== THREAD_ROUTE.text
        );
      } catch {
        return false;
      }
    };
    const extensionRoutes = createExtensionRouteHandler({
      service: extensionApiService,
      connectorAccess: (request, actor) =>
        connectorAccess.execute(request, actor, (target) =>
          agentPluginMcpSessionManager.invalidateAuthentication(
            target.extensionId,
            target.componentId,
          ),
        ),
      windowAuthorityStore,
      isPrincipalScopeCurrent: (scopeId) =>
        windowAuthorityStore.listWindowIds().some((id) => String(id) === String(scopeId)) ||
        isPairedDeviceScope(scopeId),
      maxRequestBodySize: MAX_JSON_REQUEST_BODY_SIZE,
      ...(options.desktopBridgeSecret === undefined
        ? {}
        : { desktopBridgeSecret: options.desktopBridgeSecret }),
      localPluginFolderRegistry,
      localPluginImportReceipts,
      userAddedMcpServers,
      createSkill: async (createRequest) => {
        try {
          const created = await createSkillPackage(createRequest, {
            userGlobalSkillsRoot,
            resolveProjectRoot: (projectId) =>
              activeLocalProjects().find((entry) => entry.id === projectId)?.root,
          });
          await standaloneSkillService.reconcile();
          return {
            kind: "skill-created",
            skillName: created.skillName,
            snapshot: extensionApiService.snapshot(),
          };
        } catch (error) {
          if (error instanceof SkillCreatorError) {
            return {
              kind: "extension-command-failed",
              failure: {
                category: error.category === "conflict" ? "invalid" : error.category,
                message: error.message,
              },
            };
          }
          return {
            kind: "extension-command-failed",
            failure: { category: "failed", message: "The skill could not be created." },
          };
        }
      },
      agentToolingDiscovery,
      newThreadOffers: newThreadOfferIds,
      extensionProjectPins: {
        list: () => ({
          projects: persistence
            .readProjects({ lifecycle: "active" })
            .flatMap((project) =>
              project.type === THREAD_ROUTE.folder || project.type === THREAD_ROUTE.checkout
                ? [{ projectId: project.id, name: project.name, type: project.type }]
                : [],
            ),
          pins: extensionProjectPinStore.listAll().map((pin) => ({
            projectId: pin.projectId as ExtensionProjectPinListing["pins"][number]["projectId"],
            extensionId:
              pin.extensionId as ExtensionProjectPinListing["pins"][number]["extensionId"],
          })),
          overrides: extensionProjectPinStore.listAllOverrides().map((override) => ({
            projectId:
              override.projectId as ExtensionProjectPinListing["pins"][number]["projectId"],
            extensionId:
              override.extensionId as ExtensionProjectPinListing["pins"][number]["extensionId"],
            mode: override.mode,
          })),
        }),
        set: (projectId, extensionId, pinned, actor) => {
          if (!isActiveWorkOrCodeProject(projectId)) return "refused";
          if (pinned && !canOfferOverrideExtension(extensionId)) return "refused";
          return extensionProjectPinStore.set(projectId, extensionId, pinned, actor);
        },
        setOffer: (projectId, extensionId, mode, actor) => {
          if (!isActiveWorkOrCodeProject(projectId)) return "refused";
          if ((mode === "pin" || mode === "suppress") && !canOfferOverrideExtension(extensionId)) {
            return "refused";
          }
          return extensionProjectPinStore.setMode(projectId, extensionId, mode, actor);
        },
      },
      threadMcpDiagnostics: async ({ request, principalContext }) => {
        const diagThread = readDiagnosticsThread(request.mode, request.threadId);
        if (diagThread === undefined) {
          return { status: "not-found", message: "That thread could not be found." };
        }
        const allowed = authorizeThreadMcpDiagnostics({
          requestMode: request.mode,
          thread: diagThread,
          principalContext,
          isWindowLive: (scopeId) =>
            windowAuthorityStore.listWindowIds().some((id) => String(id) === String(scopeId)),
          readWindowReach,
          isPairedDeviceScope,
        });
        if (!allowed) {
          return {
            status: "unauthorized",
            message: "Connector diagnostics for that thread are unauthorized.",
          };
        }
        const actsAsHostPerson = principalActsAsHostPerson(principalContext.principal);
        const view = await readThreadMcpDiagnostics(request, { actsAsHostPerson });
        if (view === undefined) {
          return { status: "not-found", message: "That thread could not be found." };
        }
        return { status: "ok", view };
      },
      connectorOfferProposals: {
        list: ({ principalContext, threadId }) =>
          connectorOfferProposals.list(principalContext.scopeId, {
            actsAsHostPerson: principalActsAsHostPerson(principalContext.principal),
            ...(threadId === undefined ? {} : { threadId }),
          }),
        decide: ({ principalContext, proposalId, decision, actor }) =>
          connectorOfferProposals.decide(
            {
              scopeId: principalContext.scopeId,
              actsAsHostPerson: principalActsAsHostPerson(principalContext.principal),
              actor,
            },
            { proposalId, decision },
          ),
      },
      mcpServerSignIn: {
        prepareClient: (extensionId, componentId, principalKind) =>
          signInOrUnavailable(extensionId, componentId, (signIn) =>
            signIn.prepareClient(extensionId, componentId, principalKind),
          ),
        saveClient: (extensionId, componentId, setup, principalKind) =>
          signInOrUnavailable(extensionId, componentId, (signIn) =>
            signIn.saveClient(extensionId, componentId, setup, principalKind),
          ),
        configureClient: (extensionId, componentId, registration, principalKind) =>
          signInOrUnavailable(extensionId, componentId, (signIn) =>
            signIn.configureForServer(extensionId, componentId, registration, principalKind),
          ),
        status: (extensionId, componentId, principalKind, device) =>
          signInOrUnavailable(extensionId, componentId, (signIn) =>
            signIn.status(extensionId, componentId, principalKind, device),
          ),
        begin: (extensionId, componentId, principalKind, actor, device, googleAccess) =>
          signInOrUnavailable(extensionId, componentId, (signIn) =>
            signIn.begin(extensionId, componentId, principalKind, actor, device, googleAccess),
          ),
        poll: (extensionId, componentId, attemptId, principalKind, device) =>
          signInOrUnavailable(extensionId, componentId, (signIn) =>
            signIn.poll(extensionId, componentId, attemptId, principalKind, device),
          ),
        relay: async (input) => {
          if (mcpServerSignInHolder.current === undefined) {
            return {
              kind: "refused",
              reason: "unavailable",
              message: "Signing in needs the Octant app open on this computer.",
            };
          }
          return mcpServerSignInHolder.current.relay(input);
        },
        signOut: (extensionId, componentId, principalKind, actor) =>
          signInOrUnavailable(extensionId, componentId, (signIn) =>
            signIn.signOut(extensionId, componentId, principalKind, actor),
          ),
      },
      mcpServerConnections: {
        list: () => listServerConnections(),
        forThread: threadMcpSignIns,
        reconnect: async (extensionId, componentId, actor) => {
          const installed = extensionLifecycleService
            .snapshot()
            .packages.some(
              (packageState) =>
                String(packageState.extensionId) === extensionId &&
                packageState.components.some(
                  (component) =>
                    String(component.component.id) === componentId &&
                    component.component.kind === "mcp-server",
                ),
            );
          if (!installed)
            return {
              kind: "refused",
              reason: "not-found",
              message: "That server is not installed.",
            };
          await agentPluginMcpSessionManager.reconnect(extensionId, componentId);
          await extensionLifecycleService.retryFailedStart(extensionId, actor);
          return { kind: "reconnecting" };
        },
      },
      toolApprovals: extensionToolApprovalService,
      appToolCalls: createConnectorAppToolCalls({
        mayDrive: async (scopeId, thread) =>
          (await deps.connectorAppReads.current?.mayDrive(scopeId, thread)) === true,
        findApp: async (scopeId, request) =>
          await deps.connectorAppReads.current?.findApp(scopeId, request),
        thread: (mode, threadId) =>
          connectorAppCallThread(mode, threadId, {
            readThreadWithoutFolder: (id) =>
              persistence.readThreadWithoutFolder(decodeThreadId(id)),
            readThreadWithFolderGrant: (id) => folderThreadProjection.read(decodeThreadId(id)),
            readThreadWithCheckout: (id) => persistence.readThreadWithCheckout(decodeThreadId(id)),
          }),
        sessions: agentPluginMcpSessionManager,
        ledger: deps.toolEffectLedger,
        uuid: randomUUID,
      }),
      appRequests: createConnectorAppRequests({
        mayDrive: async (scopeId, thread) =>
          (await deps.connectorAppReads.current?.mayDrive(scopeId, thread)) === true,
        findApp: async (scopeId, request) =>
          await deps.connectorAppReads.current?.findApp(scopeId, request),
        thread: (mode, threadId) =>
          connectorAppCallThread(mode, threadId, {
            readThreadWithoutFolder: (id) =>
              persistence.readThreadWithoutFolder(decodeThreadId(id)),
            readThreadWithFolderGrant: (id) => folderThreadProjection.read(decodeThreadId(id)),
            readThreadWithCheckout: (id) => persistence.readThreadWithCheckout(decodeThreadId(id)),
          }),
        sessions: agentPluginMcpSessionManager,
        approvals: extensionToolApprovalService,
        writeNote: (note) =>
          writeThreadConnectorAppNote(persistence.connection, {
            ...note,
            recordedAt: new Date().toISOString(),
          }),
        recordIngestion: (input) => externalContentIngestionStore.record(input),
        sendMessage: () => deps.connectorAppReads.sendMessage,
        uuid: randomUUID,
      }),
      toolGrants: extensionToolGrantStore,
      answeredElsewhere,
    });
    const preparationProcess = new RepositoryTestProcessPort({
      resourceBudget: deps.hostResourceBudget,
      receiptDirectory: join(providerDataDirectory, "worktree-preparation-processes"),
    });
    const preparationRecovered = yield* Effect.promise(() =>
      preparationProcess.reconcile().then(
        () => true,
        () => false,
      ),
    );
    const clones = new WorktreeDependencyClones({
      port: createCopyOnWriteClonePort(),
      clock: () => new Date().toISOString(),
      choices: (projectId) => {
        const settings = persistence.readCheckoutSettings()?.settings;
        return {
          dependencies:
            resolveWorktreeSettingsForProject(settings?.worktrees, projectId).cloneDependencies !==
            false,
          envFiles:
            settings?.cloneEnvFilesProjectIds?.some((id) => String(id) === String(projectId)) ===
            true,
        };
      },
    });
    const worktreePreparation = new WorktreePreparationService({
      readDependencyClone: (id) => clones.read(id),
      processRecovery: preparationRecovered ? "ready" : "uncertain",
      journal: persistence.journal,
      loadReceipt: (id) =>
        readWorktreeSetupReceipt(
          { single: managedWorktreeReceipts, sets: managedWorktreeSetReceipts },
          id,
        ),
      execute: (input, signal) => preparationProcess.executeReviewedAction(input, signal),
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      clock: () => new Date().toISOString(),
      uuid: randomUUID,
      readRecipe: (projectId) => {
        const project = persistence.readProject(decodeProjectId(projectId));
        return project?.type === THREAD_ROUTE.checkout
          ? project.actions?.find((action) => action.preparesWorktrees === true)
          : undefined;
      },
    });
    if (preparationRecovered) worktreePreparation.reconciled();
    yield* Effect.addFinalizer(() => Effect.promise(() => worktreePreparation.close()));
    const childWorktreeSources = new ChildWorktreeSourceService({
      journal: persistence.journal,
      mutation: new GitMutationPort(),
      observation: new GitObservationPort(),
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      clock: () => new Date().toISOString(),
      uuid: randomUUID,
    });
    const managedWorktreePorts = createManagedWorktreeNodePorts();
    // Reclaiming asks the same question cleanup does, whether the thread and
    // checkout the receipt names are still the host's own; it does not need
    // the thread archived, so it does not read `active`.
    const managedWorktreeAuthority = {
      threadOnRecord: (threadId: string) => hasThreadRecord(persistence.connection, threadId),
      observeCleanupEligibility: async ({
        repositoryId,
        threadId,
        checkoutId,
      }: {
        readonly repositoryId: string;
        readonly threadId: string;
        readonly checkoutId: string;
      }) => {
        const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
        const decodedCheckoutId = decodeCodeCheckoutId(checkoutId);
        const checkout = persistence.readCodeCheckout(decodedCheckoutId);
        const reach =
          thread === undefined
            ? { reachable: false as const }
            : threadReachesCheckout(thread, decodedCheckoutId, "git-and-review");
        if (
          thread === undefined ||
          checkout === undefined ||
          !reach.reachable ||
          String(reach.repositoryId) !== repositoryId ||
          String(checkout.repositoryId) !== repositoryId
        ) {
          return { status: "unavailable" as const };
        }
        return {
          status: "eligible" as const,
          active: thread.lifecycle === "active",
          delivered: true,
          checkoutId: decodedCheckoutId,
          repositoryId: decodeCodeRepositoryId(repositoryId),
        };
      },
    };
    const managedRootGrants = new ManagedRootGrantStore(randomUUID, processAuthorityNow);
    const setupRecipeForProject = (projectId: Parameters<typeof persistence.readProject>[0]) => {
      const project = persistence.readProject(projectId);
      return project?.type === THREAD_ROUTE.checkout
        ? project.actions?.find((action) => action.preparesWorktrees === true)
        : undefined;
    };
    const isPullRequestMergedRef: {
      current?: import("../checkout/managedWorktreeService").PullRequestMergedPredicate;
    } = {};
    const isPullRequestMerged: import("../checkout/managedWorktreeService").PullRequestMergedPredicate =
      (input) => isPullRequestMergedRef.current?.(input) ?? false;
    const managedWorktreeReclaim = new ManagedWorktreeReclaimService({
      receipts: managedWorktreeReceipts,
      ...managedWorktreePorts,
      authority: managedWorktreeAuthority,
      isPullRequestMerged,
      isWorktreeSetReceipt: async (receiptId) =>
        (await managedWorktreeSetReceipts.findSetByMemberReceiptId(receiptId)) !== undefined,
    });
    const worktreeBaseDirectory = (projectId: Parameters<typeof persistence.readProject>[0]) =>
      resolveWorktreeSettingsForProject(
        persistence.readCheckoutSettings()?.settings.worktrees,
        projectId,
      ).location;
    const managedWorktreeService = new ManagedWorktreeService({
      cloneDependencies: (input) => clones.cloneInto(input),
      setupRecipe: setupRecipeForProject,
      grants: managedRootGrants,
      receipts: managedWorktreeReceipts,
      ...managedWorktreePorts,
      authority: managedWorktreeAuthority,
      isPullRequestMerged,
      worktreeBaseDirectory,
      now: Date.now,
    });
    const managedWorktreeSetService = new ManagedWorktreeSetService({
      cloneDependencies: (input) => clones.cloneInto(input),
      setupRecipe: setupRecipeForProject,
      grants: managedRootGrants,
      setReceipts: managedWorktreeSetReceipts,
      ...managedWorktreePorts,
      authority: managedWorktreeAuthority,
      isPullRequestMerged,
      worktreeBaseDirectory,
      now: Date.now,
    });
    // Before the listener binds, so no creation is in flight. Bounded, so a
    // folder that will not come off cannot hold the host's start.
    yield* Effect.promise(() =>
      rollBackLeftoverCreations({
        receipts: managedWorktreeReceipts,
        setReceipts: managedWorktreeSetReceipts,
        service: managedWorktreeService,
        setService: managedWorktreeSetService,
        threadOnRecord: managedWorktreeAuthority.threadOnRecord,
        signal: AbortSignal.timeout(30_000),
        log: (message) => console.warn(`[managed-worktrees] ${message}`),
      }),
    );
    agentRunChildWorktree.current = createAgentRunChildWorktreePort({
      sourceSnapshot: async (request) => {
        const parent = persistence.readThreadWithCheckout(decodeThreadId(request.parentThreadId));
        if (parent === undefined)
          return { status: "refused", message: "The parent task is unavailable." };
        return childWorktreeSources.selected({
          threadId: String(parent.id),
          checkoutId: String(parent.checkoutId),
          bindingRevisionId: request.bindingRevisionId,
          root: request.parentCheckoutRoot,
          head: request.startPoint,
          executionPolicy: parent.executionPolicy,
          current: () => {
            const fresh = persistence.readThreadWithCheckout(parent.id);
            return (
              fresh?.lifecycle === "active" &&
              String(fresh.bindingRevisionId) === request.bindingRevisionId &&
              String(fresh.checkoutId) === String(parent.checkoutId)
            );
          },
        });
      },
      applySourceSnapshot: (receipt) => childWorktreeSources.apply(receipt),
      sourceSnapshotApplied: (receipt) => childWorktreeSources.applied(receipt),
      prepareForExecution: async (receipt, request) => {
        const parent = persistence.readThreadWithCheckout(decodeThreadId(request.parentThreadId));
        if (parent === undefined) return "The parent task is unavailable.";
        const context = await worktreePreparation.context({
          receiptId: receipt.receiptId,
          threadId: receipt.threadId,
          checkoutId: receipt.checkoutId,
          projectId: String(parent.projectId),
          root: receipt.canonicalWorktreePath,
          executionPolicy: request.executionPolicy,
          commandAccess: request.commandAccess,
          networkAllowed: request.networkAllowed,
          current: () =>
            !request.signal.aborted &&
            persistence.readThreadWithCheckout(parent.id)?.lifecycle === "active" &&
            String(persistence.readThreadWithCheckout(parent.id)?.bindingRevisionId) ===
              String(parent.bindingRevisionId),
        });
        return context === undefined
          ? "This agent's worktree cannot be set up for it right now."
          : worktreePreparation.ensure(context);
      },
      service: managedWorktreeService,
      repository: managedWorktreePorts.repository,
      observeExecutionIdentity: observeManagedWorktreeExecutionIdentity,
      loadReceipt: (receiptId) => managedWorktreeReceipts.load(receiptId),
      findActive: (lookup) => managedWorktreeReceipts.findActive(lookup),
    });
    const managedWorktreeRefsList: CodeWorktreeRefsPort["list"] = async (input, signal) => {
      const project = persistence.readProject(input.projectId);
      if (project?.type !== THREAD_ROUTE.checkout) return [];
      const entries = await listWorktreeRefs(project.binding.canonicalRoot, signal);
      return entries.map((entry) => decodeCodeWorktreeRef(entry));
    };
    const managedWorktreeBranchNames: CodeWorktreeBranchNamesPort["list"] = async (
      input,
      signal,
    ) => {
      const project = persistence.readProject(input.projectId);
      if (project?.type !== THREAD_ROUTE.checkout) return { names: [], truncated: true };
      const listed = await listBranchNames(project.binding.canonicalRoot, signal);
      return listed.status === "observed"
        ? { names: listed.names, truncated: listed.truncated }
        : { names: [], truncated: true };
    };
    const managedWorktreeSourcePreview: CodeWorktreeSourcePreviewPort["preview"] = async (
      input,
      signal,
    ) => {
      const project = persistence.readProject(input.projectId);
      if (project?.type !== THREAD_ROUTE.checkout) return { kind: "failed", reason: "unavailable" };
      const revision = project.bindingHistory.at(-1);
      if (revision === undefined || revision.revisionId !== input.bindingRevisionId) {
        return { kind: "failed", reason: "unavailable" };
      }
      const result = await managedWorktreeService.previewSource(
        {
          repositoryId: input.repositoryId,
          repositoryRoot: project.binding.canonicalRoot,
          refIntent: input.refIntent,
          startFromOrigin: input.startFromOrigin,
          ...(input.remoteName === undefined ? {} : { remoteName: input.remoteName }),
        },
        signal,
      );
      if (result.status === "origin") {
        return decodeCodeWorktreeSourcePreview({
          kind: "origin",
          remoteName: result.remoteName,
          branch: result.branch,
          resolvedHead: result.resolvedHead,
          fetchedAt: result.fetchedAt,
        });
      }
      if (result.status === "local") {
        return decodeCodeWorktreeSourcePreview(
          result.remoteName === undefined
            ? { kind: "local", branch: result.branch, resolvedHead: result.resolvedHead }
            : {
                kind: "local",
                branch: result.branch,
                resolvedHead: result.resolvedHead,
                remoteName: result.remoteName,
              },
        );
      }
      return { kind: "failed", reason: result.reason };
    };
    // Its own mutation port: laying a fork's files down happens once, in a
    // worktree no thread is bound to yet, so nothing else is serialized on it.
    const forkFileWriter = new GitMutationPort();
    const managedCheckoutThreadCreation = createManagedCheckoutThreadCreationPort({
      readProject: (projectId) => persistence.readProject(projectId),
      runDependencyClone: (id, clone) => worktreePreparation.runDependencyClone(id, clone),
      service: managedWorktreeService,
      setService: managedWorktreeSetService,
      repository: managedWorktreePorts.repository,
      clock: () => new Date().toISOString(),
      applySourceFiles: async ({ worktreeRoot, files }, signal) => {
        const applied = await forkFileWriter.restoreWorkingTree(
          { checkoutRoot: worktreeRoot, snapshot: files, executionPolicy: "approval-gated" },
          signal,
        );
        return applied.status === "applied" ? "applied" : "failed";
      },
    });
    const acpHome =
      options.acpHome ??
      ((kind: AcpProviderKind, instanceId: ProviderInstance["id"]) =>
        join(providerDataDirectory, "providers", kind, instanceId));
    const piHome =
      options.piHome ??
      ((instanceId: ProviderInstance["id"]) =>
        join(providerDataDirectory, "providers", "pi", instanceId));
    const ohMyPiHome =
      options.ohMyPiHome ??
      ((instanceId: ProviderInstance["id"]) =>
        join(providerDataDirectory, "providers", "oh-my-pi", instanceId));
    const claudeProcessPort =
      options.claudeProcess ??
      makeClaudeProcessLive({
        onProcessStarted: (process) => {
          return providerRuntimeRegistry.trackProcess(`claude:${process.pid}`, process);
        },
        onThreadScratchExited: (folder) => deps.runtimeScratch?.launchExited(folder),
      });
    const claudeProcess: ClaudeProcessPort = {
      ...claudeProcessPort,
      spawn: (confinement) => {
        const spawn = claudeProcessPort.spawn(confinement);
        return (input) =>
          spawn({
            ...input,
            env: { ...input.env, ...deps.hostResourceBudget.nativeWorkerEnvironment() },
          });
      },
    };
    const claudeSdk =
      options.claudeSdk ?? makeClaudeAgentSdkPort({ spawnClaudeCodeProcess: claudeProcess.spawn });
    const claudeResumeIdentityStore =
      options.claudeResumeIdentityStore ??
      new ClaudeResumeIdentityStore({
        journal: new ClaudeResumeIdentityJournal({
          persistence,
          uuid: randomUUID,
          clock: () => new Date().toISOString(),
        }),
      });
    const nativeHarnessTranscripts = new JournalNativeHarnessTranscriptStore({
      journal: persistence.journal,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    // Each direct endpoint is registered here as its driver is built, and its lead
    // asks the fallback (built below, from the options these hooks are part
    // of) where to go when its own model stays down.
    const nativeHarnessEndpoints = new NativeHarnessEndpointRegistry();
    // Each harness turn's provider-search grant, tracked by the harness
    // composition (wired later, in the harness area) and asked by the loop.
    const nativeHarnessProviderSearchGrants = new NativeHarnessProviderSearchGrants();
    const nativeHarnessEndpointHooks: NativeHarnessEndpointHooks = {
      endpoints: nativeHarnessEndpoints,
      limits: () => readOctantHarness(persistence),
      // What a request teaches about its model's window is kept with the
      // provider's model catalogue; requests only run once the service exists.
      contextWindows: {
        remember: (instanceId, modelId, lesson) =>
          providerService.rememberModelContextWindow(instanceId, modelId, lesson),
      },
      leadFallback: {
        next: (input) => nativeHarnessLeadFallback.next(input),
      },
      ownSearchOn: (instanceId) => {
        const instance = persistence.readProviderInstance(instanceId);
        return instance !== undefined && providerOwnSearchOrigin(instance) !== undefined;
      },
      providerSearch: nativeHarnessProviderSearchGrants,
      backgroundCompaction: (providerInstanceId) =>
        resolveAccountCompactionRules(
          persistence.readShellSettings()?.settings ?? defaultShellSettings(),
          providerInstanceId,
        ).backgroundCompaction === true,
      unusedBackgroundSummaries: new UnusedBackgroundSummaries(),
    };
    const isProjectConfinedPath = options.isProjectConfinedPath ?? pathIsProjectConfined;
    const credentialBroker =
      options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
        ? undefined
        : makeCredentialBrokerClient({
            url: options.credentialBrokerUrl,
            token: options.credentialBrokerToken,
          });
    const credentialResolver =
      credentialBroker === undefined ? undefined : makeProviderApiKeyPool(credentialBroker);
    // The retirement reads the stored value as it is, so it asks the broker
    // and not the key pool, which answers with one key of a pool.
    void retireClaudeHelperTokens({
      dataDirectory: persistence.dataDirectory,
      broker: credentialBroker,
      instances: persistence.readProviderInstances(),
      removedInstanceIds: persistence.readRemovedProviderInstanceIds?.() ?? [],
    }).catch(() => undefined);
    const oauthBroker =
      options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
        ? undefined
        : makeHostOAuthBrokerClient({
            url: options.credentialBrokerUrl,
            token: options.credentialBrokerToken,
          });
    const oauthJournal =
      oauthBroker === undefined
        ? undefined
        : hostOAuthEventJournal({
            journal: persistence.journal,
            connection: persistence.connection,
            uuid: randomUUID,
            now: () => new Date().toISOString(),
          });
    const hostOAuth =
      oauthBroker === undefined || oauthJournal === undefined
        ? undefined
        : createHostOAuthService({
            journal: oauthJournal,
            broker: oauthBroker,
            // The ChatGPT plan sign-in registers this host under a stable id
            // before the first sign-in.
            extAgentHostId: extAgentHostIdFor(persistence.dataDirectory),
          });
    if (hostOAuth !== undefined && oauthJournal !== undefined) {
      for (const acknowledgment of oauthJournal.acknowledgments()) {
        hostOAuth.restoreAcknowledgment(acknowledgment);
      }
    }
    if (hostOAuth !== undefined && oauthBroker !== undefined) {
      mcpServerSignInHolder.current = new McpServerSignIn({
        statePath: join(providerDataDirectory, "extensions", "mcp-server-sign-ins.json"),
        oauth: hostOAuth,
        access: (credentialRef) => oauthBroker.access(credentialRef),
        refresh: (credentialRef) => oauthBroker.refresh(credentialRef),
        ...(oauthBroker.githubActionsSource === undefined
          ? {}
          : { githubActionsSource: oauthBroker.githubActionsSource }),
        actorId: OCTANT_LOCAL_ACTOR_ID,
        serverUrl: mcpServerSignInAddress,
        serverPolicy: mcpServerSignInPolicy,
        onAuthenticationChanged: (extensionId, componentId, change) => {
          if (change?.grant !== "unchanged") {
            connectorOfferProposals.forgetExtension(extensionId);
          }
          return agentPluginMcpSessionManager.invalidateAuthentication(
            extensionId,
            componentId,
            change,
          );
        },
        ...(options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
          ? {}
          : {
              linkedSecrets: makeConnectorLinkedSecrets({
                broker: makeSecretStoreBrokerClient({
                  url: options.credentialBrokerUrl,
                  token: options.credentialBrokerToken,
                }),
                journal: secretStoresJournal({
                  journal: persistence.journal,
                  connection: persistence.connection,
                  uuid: randomUUID,
                  now: () => new Date().toISOString(),
                }),
              }),
            }),
      });
    }
    const subscriptionOAuth =
      oauthBroker === undefined ? undefined : subscriptionOAuthHostFromBroker(oauthBroker);
    const directoryOAuth =
      oauthBroker === undefined ? undefined : directoryOAuthHostFromBroker(oauthBroker);
    // The cloud signer is reached on its own broker routes; the server only
    // ever receives one request's signature headers from it.
    const cloudIamBroker =
      options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
        ? undefined
        : makeCloudIamBrokerClient({
            url: options.credentialBrokerUrl,
            token: options.credentialBrokerToken,
          });
    const cloudIam =
      cloudIamBroker === undefined ? undefined : cloudIamHostFromBroker(cloudIamBroker);
    // Clearing an instance's credential also forgets an organization
    // sign-in's grant: the pointer is the only reference to it, so deleting
    // the pointer alone would leave a live refresh token in the broker.
    const clearProviderCredential = async (instanceId: string): Promise<void> => {
      if (credentialBroker === undefined || credentialResolver === undefined) return;
      let stored: string | undefined;
      try {
        stored = await credentialBroker.resolve(instanceId);
      } catch (error) {
        // Only a missing credential means there is no pointer. A store that
        // could not be read may still hold one, and deleting it unread would
        // orphan its grant, so the change is refused instead.
        if (!isMissingCredential(error)) throw error;
        stored = undefined;
      }
      const pointer = stored === undefined ? undefined : readDirectoryOAuthCredential(stored);
      if (pointer !== undefined) await oauthBroker?.forget(pointer.credentialRef);
      // A cloud sign-in's grant goes the same way: the broker ends the portal
      // session and deletes the grant before the pointer is deleted.
      if (stored !== undefined && cloudIamBroker !== undefined) {
        await forgetCloudIamGrant(cloudIamBroker, stored);
      }
      await credentialResolver.delete(instanceId);
    };
    const acpAgentRoot = (instanceId: ProviderInstanceId): string =>
      join(providerDataDirectory, "acp-agent-installs", instanceId);
    const hasPendingAcpInstallScripts = (
      instance: Extract<ProviderInstance, { readonly driverKind: "acp-agent" }>,
    ): Promise<boolean> =>
      hasPendingAcpAgentInstallScripts({
        configuration: instance.configuration,
        root: acpAgentRoot(instance.id),
      });
    const acpAgentInstallPorts = makeAcpAgentInstallPorts({
      fetchesAllowed: isPackageFetchAllowed,
      confinement: makeProcessConfinementLive(),
      clock: () => new Date().toISOString(),
    });
    const cliInstaller = makeProviderCliInstaller(
      makeProviderCliInstallLivePorts({
        dataDirectory: providerDataDirectory,
        isFetchAllowed: isPackageFetchAllowed,
        scan: async () => (await discoveryService.scan()).candidates,
        log: (line) => console.info(`[providers] ${line}`),
      }),
    );
    // A host that closes mid-install must not leave the installer running.
    yield* Effect.addFinalizer(() => Effect.promise(() => cliInstaller.stopAll()));
    yield* Effect.addFinalizer(() => Effect.sync(stopAccountSignIns));
    const providerService = new ProviderService({
      acpHome,
      harnessWithholds: (driverKind) => harnessRefusal({ driverKind }) !== undefined,
      ...(acpProcess.prepareAccountSignIn ? { acpSignInPlatform: process.platform } : {}),
      latestNpmVersion: createProviderLatestVersionCheck({ isAllowed: isPackageFetchAllowed }),
      cliInstaller,
      acpAgentInstall: {
        install: (instance) =>
          installAcpAgent(
            {
              configuration: instance.configuration,
              listing:
                instance.configuration.source.kind === "registry"
                  ? acpRegistryAgent(instance.configuration.source.registryId)
                  : undefined,
              root: acpAgentRoot(instance.id),
            },
            acpAgentInstallPorts,
          ),
        runInstallScripts: (instance) =>
          runAcpAgentInstallScripts(
            {
              configuration: instance.configuration,
              root: acpAgentRoot(instance.id),
              strict: deps.resolveHostStrict(),
            },
            acpAgentInstallPorts,
          ),
        hasPendingInstallScripts: hasPendingAcpInstallScripts,
        remove: (instanceId) =>
          rm(acpAgentRoot(instanceId), {
            recursive: true,
            force: true,
          }),
      },
      persistence,
      runtimeRegistry: providerRuntimeRegistry,
      isProviderExecutableAvailable,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      clearResumeIdentities: async (instanceId) => {
        const signal = new AbortController().signal;
        await Promise.all([
          claudeResumeIdentityStore.removeProvider(instanceId, signal),
          agentRunSessionStore.removeProviderIdentities(instanceId, signal),
        ]);
      },
      clearRuntimeUsageLimits: (instanceId) => {
        providerRuntimeUsageLimitsStore.clear(instanceId);
        // This also runs when a provider is reconfigured or probed. The saved
        // plan snapshot outlives those, and goes only with the account.
        if (persistence.readProviderInstance(instanceId) === undefined) {
          void providerAccountPlanUsageStore.forget(instanceId).catch(() => undefined);
        }
      },
      ...(credentialResolver === undefined ? {} : { clearProviderCredential }),
      driver: (instance) =>
        attachWorkRequestRuntime(
          makeConfiguredProviderDriver(instance, {
            hostStrict: () => deps.resolveHostStrict(),
            octantVersion: version,
            openCodeProcess,
            codexProcess,
            acpProcess,
            acpHome,
            hasPendingAcpInstallScripts,
            piProcess,
            piHome,
            ohMyPiProcess,
            ohMyPiHome,
            nativeHarnessTranscripts,
            nativeHarness: nativeHarnessEndpointHooks,
            claudeProcess,
            claudeSdk,
            claudeRuntimeNetwork: runtimeNetwork,
            claudeServerAccess: serverAccess,
            claudeResumeIdentityPort: claudeResumeIdentityStore,
            sessionOwnership,
            claudeAuthorityNow: processAuthorityTime,
            isProjectConfinedPath,
            protectedPaths: hostProtectedPaths,
            planMcpServers,
            blockedTools,
            ownServersOff,
            harnessRefusal: harnessSessionRefusal,
            providerOwnChannels,
            get claudeInstances() {
              return persistence.readProviderInstances();
            },
            codexInstances: persistence.readProviderInstances(),
            runtimeRegistry: providerRuntimeRegistry,
            permissionPersistence: () => persistence.readProviderDefaults().permissionPersistence,
            onRuntimeEvent: recordProviderRuntimeUsage,
            toolEffects: deps.toolEffectLedger,
            ...(credentialResolver === undefined ? {} : { credentialResolver }),
            ...(subscriptionOAuth === undefined ? {} : { subscriptionOAuth }),
            ...(directoryOAuth === undefined ? {} : { directoryOAuth }),
            ...(cloudIam === undefined ? {} : { cloudIam }),
          }),
          () => workRequestRuntime,
        ),
    });
    // Names saved before the defaults dropped "CLI" are shortened here: after
    // the provider projection is read and before any scan can register a new
    // account, so a scan never meets an old name.
    yield* Effect.promise(() =>
      providerService.renameLegacyDefaultNames(LOCAL_HOST_ID as never).catch(() => undefined),
    );
    providerService.reconcileConfiguredProviders();
    const probeProviderForThreads = async (
      providerInstanceId: ProviderInstance["id"],
      selection?: ProjectModelSelection,
    ): Promise<ProviderProbeResult> => {
      const account = await providerService.probe(LOCAL_HOST_ID as never, providerInstanceId);
      if (
        selection === undefined ||
        selection.request.modelsFor !== providerInstanceId ||
        account.models.some((model) => model.id === selection.modelId)
      )
        return account;
      const scoped = await readScopedProviderData(
        selection.windowId,
        selection.request,
        selection.modelId,
        selection.strict,
      );
      if (scoped.status !== "ok" || scoped.models === undefined) return account;
      return withVerifiedProjectModel(account, scoped.models, selection.modelId);
    };
    // Where a turn starts: a direct-endpoint model used for the first time
    // has its tools verified by the host itself. The check updates the
    // endpoint's last observation, so an endpoint the host has not looked at
    // since it started is checked first. Neither step can fail the turn.
    const verifyModelToolsOnFirstUse = async (
      providerInstanceId: ProviderInstance["id"],
      modelId: ProviderModelId,
    ): Promise<void> => {
      const instance = persistence.readProviderInstance(providerInstanceId);
      if (instance === undefined || !isNativeHarnessDriverKind(instance.driverKind)) return;
      if (providerRuntimeRegistry.observedState(providerInstanceId) === undefined) {
        await probeProviderForThreads(providerInstanceId).catch(() => undefined);
      }
      await providerService.verifyModelToolsOnFirstUse(providerInstanceId, modelId);
    };
    const reviewedModelManifest = new ReviewedModelManifest();
    // Model classification tracks the canonical manifest branch by commit
    // rather than by app release. It is opt-in so the local-first default
    // reaches no remote, and background so a refused refresh only leaves the
    // built-in conservative limits in place.
    if (process.env.OCTANT_REVIEWED_MODEL_MANIFEST === "1") {
      void refreshReviewedModelManifest({ reference: CANONICAL_REVIEWED_MODEL_MANIFEST })
        .then((refresh) => reviewedModelManifest.accept(refresh))
        .catch(() => undefined);
    }
    const threadNativeSetupStore = new ThreadNativeSetupStore({
      journal: persistence.journal,
      connection: persistence.connection,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    // A cloud sign-in shares the host's terms record and sign-in journal.
    const cloudIamSignIn: CloudIamSignInDependencies | undefined =
      cloudIamBroker === undefined || hostOAuth === undefined || oauthJournal === undefined
        ? undefined
        : {
            broker: cloudIamBroker,
            terms: hostOAuth,
            journal: oauthJournal,
            ...(credentialResolver === undefined ? {} : { credentials: credentialResolver }),
            readInstance: (instanceId) => persistence.readProviderInstance(instanceId),
          };
    const providerSignInDependencies: ProviderOAuthRouteDependencies | undefined =
      hostOAuth === undefined
        ? undefined
        : {
            service: hostOAuth,
            windowAuthorityStore,
            cloudIam: cloudIamSignIn,
            ...(credentialResolver === undefined ? {} : { credentials: credentialResolver }),
            ...(options.allowedRendererHttpOrigin === undefined
              ? {}
              : { allowedRendererHttpOrigin: options.allowedRendererHttpOrigin }),
            readInstance: (instanceId) => persistence.readProviderInstance(instanceId),
            bindDescriptor: async (instance, descriptorId, windowId) => {
              const authenticatedWindow = decodeWindowId(windowId);
              if (instance.driverKind === "openai-compatible") {
                await providerService.execute(authenticatedWindow, {
                  kind: "change-openai-compatible-configuration",
                  instanceId: instance.id,
                  expectedVersion: instance.version,
                  configuration: {
                    ...instance.configuration,
                    oauthDescriptorId: descriptorId,
                  },
                });
              } else if (instance.driverKind === "anthropic-compatible") {
                await providerService.execute(authenticatedWindow, {
                  kind: "change-anthropic-compatible-configuration",
                  instanceId: instance.id,
                  expectedVersion: instance.version,
                  configuration: {
                    ...instance.configuration,
                    oauthDescriptorId: descriptorId,
                  },
                });
              }
            },
          };
    const browserSignInRoutes =
      providerSignInDependencies === undefined
        ? async () => undefined
        : createProviderOAuthRouteHandler(providerSignInDependencies);
    // The host-local device-code sign-in shares the organization sign-in's
    // dependencies; it answers only the bridge-secret caller `octant provider
    // sign-in` is, and says so even when no broker is running.
    const deviceSignInRoutes = createProviderDeviceSignInRouteHandler({
      desktopBridgeSecret: options.desktopBridgeSecret,
      windowAuthorityStore,
      readProviderInstances: () => persistence.readProviderInstances(),
      signIn: providerSignInDependencies,
      cloudIam: cloudIamSignIn,
    });
    const providerOAuthRoutes = async (request: Request): Promise<Response | undefined> =>
      (await deviceSignInRoutes(request)) ?? (await browserSignInRoutes(request));
    const discoveryService = makeDiscoveryService({ hostId: LOCAL_HOST_ID });
    const createProviderFromDiscovery = async (
      candidate: DiscoveryCandidate,
      windowId: string,
      options: { readonly enabled: boolean },
      actor?: EventActor,
    ) => {
      const { command } = createProviderFromDiscoveryCandidate(candidate, {
        enabled: options.enabled,
      });
      const result = await providerService.execute(windowId as never, command, actor);
      if (result.kind !== "provider-created") {
        throw new Error("Provider discovery auto-register did not create a provider instance.");
      }
      return { instanceId: result.instance.id };
    };
    const discoveryRoutes = createDiscoveryRouteHandler({
      discoveryService,
      windowAuthorityStore,
      maxRequestBodySize: MAX_JSON_REQUEST_BODY_SIZE,
      ...(options.desktopBridgeSecret === undefined
        ? {}
        : { desktopBridgeSecret: options.desktopBridgeSecret }),
      binaryReceipts: new LocalPluginImportReceiptStore(),
      readInstance: (instanceId) => persistence.readProviderInstance(instanceId),
      applyProviderCommand: (windowId, command, actor) =>
        providerService.execute(decodeWindowId(windowId), command, actor),
      listInstances: async () => persistence.readProviderInstances(),
      createFromDiscovery: createProviderFromDiscovery,
      readFirstRunOnboarding: () =>
        persistence.readShellSettings()?.settings.firstRunOnboarding ?? "pending",
      onConnect: async (command, windowId, actor) => {
        // The renderer names the canonical file; the launcher that reaches it
        // comes from the host's own scan, never from the request.
        const scanned = discoveryService
          .getLastScanCandidates()
          .find(
            (candidate) =>
              candidate.driverKind === command.driverKind &&
              candidate.binaryPath === command.binaryPath,
          );
        const { command: providerCommand } = createProviderFromDiscoveryCandidate(
          scanned?.discoveredPath === undefined
            ? command
            : { ...command, discoveredPath: scanned.discoveredPath },
          { enabled: true },
        );
        const result = await providerService.execute(windowId as never, providerCommand, actor);
        if (result.kind !== "provider-created") {
          throw new Error("Provider discovery connect did not create a provider instance.");
        }
        return { instanceId: result.instance.id };
      },
    });
    const textDataDirectory = textStorageDirectory(providerDataDirectory);
    const folderlessAttachmentStore = new FolderlessAttachmentStore(textDataDirectory);
    const openUsageCache: typeof openSqlite = (path) => {
      if (options.usageCacheFile === undefined) {
        if (process.platform === "win32")
          throw new Error("Native Windows usage storage is unavailable.");
        return openSqlite(path);
      }
      const admission = options.usageCacheFile();
      if (admission.status !== "ready")
        throw new Error("Native Windows usage storage is unavailable.");
      if (admission.databasePath !== path) {
        admission.close();
        throw new Error("Native Windows usage storage was refused.");
      }
      return openAdmittedSqlite(admission);
    };
    const antigravityStatusLineBridge = new AntigravityStatusLineBridge({
      dataDirectory: join(providerDataDirectory, "providers"),
    });
    const configuredDriverOptions: ConfiguredProviderDriverOptions = {
      octantVersion: version,
      toolEffects: deps.toolEffectLedger,
      runtimeTurnsPerTurn: () =>
        (persistence.readShellSettings()?.settings ?? defaultShellSettings()).runtimeTurnsPerTurn,
      claudeChromeAvailable: async () =>
        persistence.readShellSettings()?.settings.claudeChrome === true &&
        claudeChromeInstalled(homedir(), process.platform),
      // The rules of the account the session runs on: its own choice, else the default.
      compactionShare: (keeper, providerInstanceId) => {
        const rules = resolveAccountCompactionRules(
          persistence.readShellSettings()?.settings ?? defaultShellSettings(),
          providerInstanceId,
        );
        return keeper === "octant"
          ? rules.autoCompactOctantWindowPercent
          : rules.autoCompactRuntimeWindowPercent;
      },
      backgroundCompaction: (providerInstanceId) =>
        resolveAccountCompactionRules(
          persistence.readShellSettings()?.settings ?? defaultShellSettings(),
          providerInstanceId,
        ).backgroundCompaction,
      openCodeProcess,
      codexProcess,
      acpProcess,
      acpHome,
      antigravityStatusLineBridge,
      hasPendingAcpInstallScripts,
      piProcess,
      piHome,
      ohMyPiProcess,
      ohMyPiHome,
      nativeHarnessTranscripts,
      nativeHarness: nativeHarnessEndpointHooks,
      claudeProcess,
      claudeSdk,
      claudeRuntimeNetwork: runtimeNetwork,
      claudeServerAccess: serverAccess,
      claudeResumeIdentityPort: claudeResumeIdentityStore,
      sessionOwnership,
      claudeAuthorityNow: processAuthorityTime,
      isProjectConfinedPath,
      protectedPaths: hostProtectedPaths,
      planMcpServers,
      blockedTools,
      ownServersOff,
      harnessRefusal: harnessSessionRefusal,
      providerOwnChannels,
      runtimeRegistry: providerRuntimeRegistry,
      permissionPersistence: () => persistence.readProviderDefaults().permissionPersistence,
      onRuntimeEvent: recordProviderRuntimeUsage,
      ...(credentialResolver === undefined ? {} : { credentialResolver }),
      ...(subscriptionOAuth === undefined ? {} : { subscriptionOAuth }),
      ...(directoryOAuth === undefined ? {} : { directoryOAuth }),
      ...(cloudIam === undefined ? {} : { cloudIam }),
      get claudeInstances() {
        return persistence.readProviderInstances();
      },
      get codexInstances() {
        return persistence.readProviderInstances();
      },
    };
    // Only a Usage request needs history readers. Keep normal turns and probes
    // from constructing a reader for a runtime the person turned off.
    const historyDriverOptions = (): ConfiguredProviderDriverOptions => ({
      ...configuredDriverOptions,
      localUsageHistorySourceForInstance: (instance) => {
        const claudeConfigDirectory =
          instance.driverKind === "claude"
            ? effectiveClaudeAccountConfigDirectory(instance, homedir())
            : undefined;
        return createLocalUsageHistorySourceForDriver({
          driverKind: instance.driverKind,
          home: homedir(),
          ...(claudeConfigDirectory === undefined ? {} : { claudeConfigDirectory }),
          ...(instance.driverKind === "codex" && instance.configuration.codexHome !== undefined
            ? { codexHome: instance.configuration.codexHome }
            : {}),
          ...(instance.driverKind === "oh-my-pi"
            ? { piRoots: [ohMyPiPersonSessionDirectory(), dirname(ohMyPiHome(instance.id))] }
            : {}),
          ...(instance.driverKind === "pi"
            ? { piRoots: [piPersonSessionDirectory(), dirname(piHome(instance.id))] }
            : {}),
          ...(instance.driverKind === "opencode"
            ? { openCodeDataDirectory: openCodeDataDirectory() }
            : {}),
          checkpointStore: createLocalUsageHistoryCheckpointStore(
            join(persistence.dataDirectory, "local-usage-cache.sqlite3"),
            openUsageCache,
          ),
        });
      },
    });
    const readScopedProviderData = (
      windowId: ProjectModelSelection["windowId"],
      request: ProjectModelSelection["request"],
      verifyModelId?: ProviderModelId,
      strict?: boolean,
    ) =>
      readThreadProviderMentions(
        {
          canAccessProject: canAccessMentionProject,
          readThreadWithCheckout: (threadId) => persistence.readThreadWithCheckout(threadId),
          readCodeCheckout: (checkoutId) => persistence.readCodeCheckout(checkoutId),
          readThreadWithFolderGrant: (threadId) => folderThreadProjection.read(threadId),
          readProject: (projectId) => persistence.readProject(projectId),
          readProviderInstance: (id) => persistence.readProviderInstance(id),
          readThreadNativeSetup: (threadId) => persistence.readThreadNativeSetup(threadId),
          readStrict: (threadId) => deps.resolveThreadStrict(threadId),
          readDraftStrict: () => strict ?? deps.resolveHostStrict(),
          isServerProject: (projectId) =>
            serverProjectStore.project(String(projectId)) !== undefined,
          resolveCheckoutRoot: async (thread, checkout, project) =>
            (
              await resolveCodeCheckoutRoot({
                project,
                thread,
                checkout,
                loadManagedReceipt: (receiptId) => managedWorktreeReceipts.load(receiptId),
                loadManagedSetForThread: (threadId) =>
                  managedWorktreeSetReceipts.loadSetForThread(threadId),
                loadExternalLinkedWorktree: (checkoutId) =>
                  externalLinkedWorktrees.load(checkoutId),
                observeRepository: (repositoryRoot, signal) =>
                  codeRepository.observe(repositoryRoot, signal),
              })
            )?.rootPath,
          resolveManagedWorktreePath: async (receiptId) => {
            const receipt = await managedWorktreeReceipts.load(receiptId);
            return receipt?.state === "ready" ? receipt.canonicalWorktreePath : undefined;
          },
          observedMentions: (instanceId) =>
            providerRuntimeRegistry.observedState(instanceId)?.mentions,
          observedCommands: (instanceId) => providerRuntimeRegistry.observedCommands(instanceId),
          observedProjectCommands: (instanceId, projectRoot) =>
            providerRuntimeRegistry.observedProjectCommands(instanceId, projectRoot),
          resolveDriver: (instanceId) => {
            const instance = persistence.readProviderInstance(instanceId);
            if (instance === undefined || !instance.enabled) return undefined;
            try {
              return makeConfiguredProviderDriver(instance, configuredDriverOptions);
            } catch {
              return undefined;
            }
          },
        },
        windowId,
        request,
        verifyModelId,
      );
    const providerRoutes = createProviderRouteHandler({
      threadNativeSetup: {
        get: (threadId) => threadNativeSetupStore.get(threadId),
        set: (request, actor) => {
          const instance = persistence.readProviderInstance(request.providerInstanceId);
          if (instance === undefined || !isKeyProviderDriverKind(instance.driverKind)) {
            return "refused";
          }
          return threadNativeSetupStore.set(request.threadId, request.choice, actor);
        },
        projectCode: (request) =>
          readThreadProjectCode(
            {
              readThreadWithFolderGrant: (threadId) => folderThreadProjection.read(threadId),
              readThreadWithCheckout: (threadId) => persistence.readThreadWithCheckout(threadId),
              readProject: (projectId) => persistence.readProject(projectId),
              readProviderInstance: (id) => persistence.readProviderInstance(id),
              readStrict: (threadId) => deps.resolveThreadStrict(threadId),
            },
            request,
          ),
        mentions: (windowId, request) => readScopedProviderData(windowId, request),
      },
      service: providerService,
      windowAuthorityStore,
      maxRequestBodySize: MAX_JSON_REQUEST_BODY_SIZE,
      packagedProviderSmokeControl: options.packagedProviderSmokeControl === true,
    });
    // Where a harness lead goes when its own model stays down. It builds
    // drivers from the options above, whose lead hook asks it in turn; both
    // only run once a turn is under way.
    const nativeHarnessLeadFallback = new NativeHarnessLeadFallbackService({
      router: nativeHarnessRouter,
      modelRule: deps.threadModelRule,
      sessions: nativeHarnessSessions,
      hostId: String(LOCAL_HOST_ID),
      // Building the driver is what registers its endpoint, so a fallback onto an
      // instance no turn has used yet since boot still finds it.
      endpointFor: (providerInstanceId) => {
        const instance = persistence.readProviderInstance(providerInstanceId as never);
        if (instance === undefined || !instance.enabled) return undefined;
        try {
          makeConfiguredProviderDriver(instance, configuredDriverOptions);
        } catch {
          return undefined;
        }
        return nativeHarnessEndpoints.get(instance.id);
      },
    });
    const localUsageHistoryRoutes = createLocalUsageHistoryRouteHandler({
      windowAuthorityStore,
      ...(options.allowedRendererHttpOrigin === undefined
        ? {}
        : { allowedRendererHttpOrigin: options.allowedRendererHttpOrigin }),
      // One file, two rebuildable caches beside each other: the checkpoint the
      // reader resumes from, and the last completed reading a surface paints
      // while it reads again.
      lastReadStore: createLocalUsageHistoryLastReadStore(
        join(persistence.dataDirectory, "local-usage-cache.sqlite3"),
        openUsageCache,
      ),
      sources: () => {
        const options = historyDriverOptions();
        return configuredUsageHistorySources(
          persistence.readProviderInstances(),
          persistence.readShellSettings()?.settings.disabledUsageHistoryDrivers,
          (instance) => makeConfiguredProviderDriver(instance, options).localUsageHistory,
        );
      },
      clock: () => new Date().toISOString(),
    });
    const providerFolderDiscoveryPorts = (): ReadonlyArray<ProviderProjectFolderDiscoveryPort> => {
      const contributed: ProviderProjectFolderDiscoveryPort[] = [
        ...BUILTIN_PROVIDER_FOLDER_DISCOVERY_PORTS,
      ];
      for (const instance of persistence.readProviderInstances()) {
        if (!instance.enabled) continue;
        let driver: ProviderDriver;
        try {
          driver = makeConfiguredProviderDriver(instance, configuredDriverOptions);
        } catch {
          continue;
        }
        if (driver.projectFolderDiscovery !== undefined) {
          contributed.push(driver.projectFolderDiscovery);
        }
      }
      return collectProviderProjectFolderDiscoveryPorts(contributed);
    };
    // The last reading of each instance, so the usage rings have something
    // to show before the first turn of a new run reports. Loading it asks no
    // provider anything.
    const providerUsageReadingStore = new ProviderUsageReadingStore(
      join(providerDataDirectory, "providers", "usage-readings.json"),
    );
    const restoredUsageReadings = yield* Effect.promise(() => providerUsageReadingStore.load());
    let stopAntigravityStatusLineWatch: (() => void) | undefined;
    const providerUsageLimitsService = new ProviderUsageLimitsService({
      restoredEntries: restoredUsageReadings,
      persistEntries: (entries) => providerUsageReadingStore.save(entries),
      // The same reading a folderless turn takes, so routines, managed children and
      // compactions are never held on facts only a folderless turn would refresh.
      observedProviderFacts: (limits) => {
        capacityScheduler.observeProviderFacts({ limits });
      },
      onStop: () => {
        stopAntigravityStatusLineWatch?.();
        stopAntigravityStatusLineWatch = undefined;
      },
      // Image profiles are jobs against a generation endpoint, not runtimes
      // with an account to meter; listing them would promise a report that
      // has no channel to arrive on.
      listInstances: () =>
        persistence
          .readProviderInstances()
          .filter((instance) => !isMediaProfileDriverKind(instance.driverKind)),
      now: () => new Date().toISOString() as UtcTimestamp,
      unavailableReason: (instance) =>
        instance.driverKind === "claude" &&
        claudeAccountUsesStoredKey(instance.configuration.authentication)
          ? "plan-limits-do-not-apply"
          : unavailableLimitsReason(
              instance.driverKind,
              providerRuntimeUsageLimitsStore.lastCompletedTurn(instance.id),
            ),
      observe: async (instance, signal, { onDemand }) => {
        if (
          instance.driverKind === "claude" &&
          claudeAccountUsesStoredKey(instance.configuration.authentication)
        ) {
          return { source: "provider-runtime", unavailableReason: "plan-limits-do-not-apply" };
        }
        let driver: ProviderDriver;
        try {
          driver = makeConfiguredProviderDriver(instance, {
            ...configuredDriverOptions,
          });
        } catch {
          return undefined;
        }
        const facts = driver.contextFacts;
        if (facts === undefined) return undefined;
        const outcome = await Effect.runPromise(
          Effect.scoped(
            Effect.result(
              facts.observeServiceLimits({
                instanceId: instance.id,
                ...(onDemand ? { onDemand: true } : {}),
              }),
            ),
          ),
          { signal },
        );
        if (outcome._tag === "Failure") {
          if (outcome.failure.category === "unsupported") {
            return { source: "provider-runtime", unavailableReason: "plan-limits-do-not-apply" };
          }
          if (outcome.failure.category === "unavailable") return undefined;
          throw outcome.failure;
        }
        const limits = outcome.success;
        const directory = claudePlanUsageStateDirectory(instance, homedir());
        if (directory !== undefined) {
          await providerAccountPlanUsageStore.replace({
            instanceId: instance.id,
            stateDirectory: directory,
            source: "process-refresh",
            observedAt: limits.updatedAt,
            available: true,
            ...(limits.rateLimitWindows === undefined ? {} : { windows: limits.rateLimitWindows }),
          });
        }
        return { source: "provider-runtime", limits };
      },
      runtimeLimits: (instanceId, observedAt) => {
        const live = providerRuntimeUsageLimitsStore.serviceLimits(instanceId, observedAt);
        if (live !== undefined) return live;
        const instance = persistence
          .readProviderInstances()
          .find((candidate) => String(candidate.id) === String(instanceId));
        if (instance === undefined) return undefined;
        const directory = claudePlanUsageStateDirectory(instance, homedir());
        return directory === undefined
          ? undefined
          : providerAccountPlanUsageStore.serviceLimits(instanceId, directory, observedAt);
      },
    });
    providerUsageLimitsServiceRef = providerUsageLimitsService;
    stopAntigravityStatusLineWatch = antigravityStatusLineBridge.watchReading(() => {
      void providerUsageLimitsService.refresh().catch(() => undefined);
    });
    providerUsageLimitsService.start();
    void providerUsageLimitsService.refresh().catch(() => undefined);
    const providerUsageLimitsRoutes = createProviderUsageLimitsRouteHandler({
      service: providerUsageLimitsService,
      limitsCapture: {
        list: () => {
          const captures: Record<
            string,
            ReturnType<
              NonNullable<NonNullable<ProviderDriver["contextFacts"]>["limitsCapture"]>["status"]
            >
          > = {};
          for (const instance of persistence.readProviderInstances()) {
            if (!instance.enabled) continue;
            try {
              const driver = makeConfiguredProviderDriver(instance, configuredDriverOptions);
              const capture = driver.contextFacts?.limitsCapture;
              if (capture !== undefined) {
                captures[String(instance.id)] = capture.status();
              }
            } catch {
              continue;
            }
          }
          return captures;
        },
        resolve: (instanceId) => {
          const instance = persistence.readProviderInstance(instanceId);
          if (instance === undefined || !instance.enabled) return undefined;
          try {
            return makeConfiguredProviderDriver(instance, configuredDriverOptions).contextFacts
              ?.limitsCapture;
          } catch {
            return undefined;
          }
        },
      },
      windowAuthorityStore,
    });
    // Image generation runs through a provider instance and its credentials.
    // Chat, Work, and Canvas all read its jobs, so it is built here, before
    // any of them.
    const generatedImageStore = new GeneratedImageStore(persistence.dataDirectory);
    yield* Effect.promise(() =>
      generatedImageStore.recover({
        isFinalizedAttachmentReferenced: (scopeId, attachmentId) =>
          persistence.imageJobProjection.isFinalizedAttachmentReferenced(scopeId, attachmentId),
      }),
    );
    const imageJobService = new ImageJobService({
      journal: persistence.journal,
      projection: persistence.imageJobProjection,
      attachments: generatedImageStore,
      readProviderInstance: (id) => persistence.readProviderInstance(id),
      readImageGenerationCustomSources: () =>
        (persistence.readShellSettings()?.settings ?? defaultShellSettings()).imageGeneration
          .customSources,
      credentialResolver:
        credentialResolver ??
        ({
          has: async () => false,
          resolve: async () => "",
        } as const),
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
      spendCeiling: spendCeilingService,
      resolveThreadProjectId: ({ threadType, threadId }) => {
        if (threadType === "thread.text") {
          const projectId = persistence.readThreadWithoutFolder(
            decodeThreadId(threadId),
          )?.projectId;
          return projectId === undefined ? undefined : String(projectId);
        }
        if (threadType === "thread.checkout") {
          const projectId = persistence.readThreadWithCheckout(decodeThreadId(threadId))?.projectId;
          return projectId === undefined ? undefined : String(projectId);
        }
        const projectId = folderThreadProjection.read(decodeThreadId(threadId))?.projectId;
        return projectId === undefined ? undefined : String(projectId);
      },
    });
    yield* Effect.promise(() => imageJobService.reconcileInterruptedJobs());
    // Video generation runs on the same provider credentials and spend
    // ceilings; restart recovery resumes sent jobs and retries owed removals.
    const videoJobService = new VideoJobService({
      journal: persistence.journal,
      projection: persistence.videoJobProjection,
      clips: new VideoClipStore(persistence.dataDirectory),
      readProviderInstance: (id) => persistence.readProviderInstance(id),
      listProviderInstances: () => persistence.readProviderInstances(),
      credentialResolver:
        credentialResolver ??
        ({
          has: async () => false,
          resolve: async () => "",
        } as const),
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
      spendCeiling: spendCeilingService,
      resolveThreadProjectId: ({ threadType, threadId }) => {
        if (threadType === "thread.text") {
          const projectId = persistence.readThreadWithoutFolder(
            decodeThreadId(threadId),
          )?.projectId;
          return projectId === undefined ? undefined : String(projectId);
        }
        if (threadType === "thread.checkout") {
          const projectId = persistence.readThreadWithCheckout(decodeThreadId(threadId))?.projectId;
          return projectId === undefined ? undefined : String(projectId);
        }
        const projectId = folderThreadProjection.read(decodeThreadId(threadId))?.projectId;
        return projectId === undefined ? undefined : String(projectId);
      },
    });
    yield* Effect.promise(() => videoJobService.recover());
    yield* Effect.addFinalizer(() => Effect.sync(() => videoJobService.close()));
    return {
      providerAvailabilityMarks,
      agentPluginMcpSessionManager,
      connectorHistory,
      connectorAppNoteOff: (target: ConnectorAccessTarget) =>
        connectorAccess.turnedOff(target) ||
        !connectorAppNoteConnectionOn(
          readExtensionRecord(persistence.connection, target.extensionId),
          target.componentId,
        ),
      githubRoutineEventSources: githubRoutineEventSources(() => mcpServerSignInHolder.current),
      folderlessAttachmentStore,
      textDataDirectory,
      claudeResumeIdentityStore,
      checkoutThreadDrivers,
      configuredDriverOptions,
      credentialBroker,
      credentialResolver,
      subscriptionOAuth,
      discoveryRoutes,
      extensionActivationService,
      extensionApiService,
      extensionLifecycleService,
      extensionPackageStore,
      extensionRoutes,
      providerToolingRoutes,
      generatedImageStore,
      imageJobService,
      videoJobService,
      localPluginImportReceipts,
      localUsageHistoryRoutes,
      managedCheckoutThreadCreation,
      managedWorktreeRefsList,
      managedWorktreeBranchNames,
      managedWorktreeService,
      managedWorktreeSetService,
      managedWorktreeReclaim,
      bindPullRequestMergedPredicate: (
        predicate: import("../checkout/managedWorktreeService").PullRequestMergedPredicate,
      ) => {
        isPullRequestMergedRef.current = predicate;
      },
      worktreePreparation,
      childWorktreeSources,
      resolveChildWorktree: agentRunChildWorktree.current.preparationReceipt,
      managedWorktreeSourcePreview,
      nativeHarnessEndpoints,
      nativeHarnessLeadFallback,
      nativeHarnessProviderSearchGrants,
      nativeHarnessTranscripts,
      probeProviderForThreads,
      verifyModelToolsOnFirstUse,
      providerDataDirectory,
      providerFolderDiscoveryPorts,
      providerOAuthRoutes,
      providerRoutes,
      providerService,
      providerUsageLimitsRoutes,
      providerUsageLimitsService,
      refreshStandaloneSkills,
      resolveSelectedExtensions,
      effectiveSkills,
      pinnedExtensionIds,
      suppressedExtensionIds,
      readThreadMcpDiagnostics,
      connectorOfferProposals,
      newThreadOfferIds,
      connectorOff,
      reviewedModelManifest,
      skillDiscoveryService,
    };
  });
}

export type ProvidersWiring = Effect.Success<ReturnType<typeof wireProviders>>;

/** The Settings key for a driver whose tools a person may block, if it is one. */
function blockableToolProvider(kind: ProviderDriverKind): BlockableToolProvider | undefined {
  return kind === "claude" ||
    kind === "codex" ||
    kind === "opencode" ||
    kind === "pi" ||
    kind === "oh-my-pi"
    ? kind
    : isNativeHarnessDriverKind(kind)
      ? "octant-harness"
      : undefined;
}

/**
 * Tracks installed extension IDs across lifecycle snapshots and returns every
 * extension that transitioned from `installed === true` to `installed === false`
 * (including tombstoned uninstalls) or disappeared on `uninstall-package`.
 */
export function collectUninstalledExtensionIds(
  installedExtensionIds: Set<string>,
  snapshot: Pick<import("@octant/contracts/extension-rpc").ExtensionSnapshot, "packages">,
  command: Pick<import("@octant/contracts/extension-rpc").ExtensionCommand, "kind"> & {
    readonly extensionId?: unknown;
  },
): ReadonlyArray<string> {
  const nowInstalled = new Set(
    snapshot.packages
      .filter((candidate) => candidate.activation.installed)
      .map((candidate) => String(candidate.extensionId)),
  );
  const uninstalled = new Set<string>();
  for (const previousId of installedExtensionIds) {
    if (!nowInstalled.has(previousId)) uninstalled.add(previousId);
  }
  if (
    command.kind === "uninstall-package" &&
    command.extensionId !== undefined &&
    !nowInstalled.has(String(command.extensionId))
  ) {
    uninstalled.add(String(command.extensionId));
  }
  installedExtensionIds.clear();
  for (const id of nowInstalled) installedExtensionIds.add(id);
  return [...uninstalled];
}

/**
 * Production predicate verifying that a Work or Code thread is still active,
 * not marked Done/completed, and bound to an active Project before suggesting
 * or confirming a Project connector override proposal.
 */
export function isThreadActiveForConnectorProposal(input: {
  readonly mode: FolderBoundRoute;
  readonly threadId: string;
  readonly projectId: string;
  readonly readProject: (
    projectId: ReturnType<typeof decodeProjectId>,
  ) => { readonly type: string; readonly lifecycle: string } | undefined;
  readonly readCheckoutThread: (threadId: ReturnType<typeof decodeThreadId>) =>
    | {
        readonly projectId: ReturnType<typeof decodeProjectId>;
        readonly lifecycle: string;
        readonly markedDoneAt?: unknown;
        readonly completedAt?: unknown;
      }
    | undefined;
  readonly readFolderThread: (threadId: ReturnType<typeof decodeThreadId>) =>
    | {
        readonly projectId: ReturnType<typeof decodeProjectId>;
        readonly lifecycle: string;
        readonly completionConfirmed?: boolean | undefined;
        readonly markedDoneAt?: unknown;
        readonly completedAt?: unknown;
      }
    | undefined;
}): boolean {
  try {
    const decodedProjectId = decodeProjectId(input.projectId);
    const decodedThreadId = decodeThreadId(input.threadId);
    const project = input.readProject(decodedProjectId);
    if (project === undefined || project.lifecycle !== "active" || project.type !== input.mode) {
      return false;
    }
    if (input.mode === THREAD_ROUTE.checkout) {
      const thread = input.readCheckoutThread(decodedThreadId);
      return (
        thread !== undefined &&
        thread.lifecycle === "active" &&
        thread.markedDoneAt === undefined &&
        thread.completedAt === undefined &&
        String(thread.projectId) === input.projectId
      );
    }
    const thread = input.readFolderThread(decodedThreadId);
    return (
      thread !== undefined &&
      thread.lifecycle === "active" &&
      thread.completionConfirmed !== true &&
      thread.markedDoneAt === undefined &&
      thread.completedAt === undefined &&
      String(thread.projectId) === input.projectId
    );
  } catch {
    return false;
  }
}

/**
 * Production thread-read authorization policy for passive thread connector
 * diagnostics across Chat, Work, and Code (including archived threads/Projects).
 *
 * - Refuses outside agent grant sessions, hub-introduced devices, and revoked scopes.
 * - Enforces live workspace/window reach (`readWindowReach` + `windowAdmitsProject`)
 *   for local windows across Chat, Work, and Code (never bypassing Chat or archived Projects).
 * - Admits directly paired active devices (read-only, approve-and-steer, and Full)
 *   for threads they may read (Chat threads and active Work/Code Projects).
 */
export function authorizeThreadMcpDiagnostics(input: {
  readonly requestMode: ThreadRoute;
  readonly thread: Pick<
    ThreadMcpDiagnosticsThread,
    "mode" | "lifecycle" | "projectId" | "projectActive" | "onServer"
  >;
  readonly principalContext: PrincipalRouteContext;
  readonly isWindowLive: (scopeId: WindowId) => boolean;
  readonly readWindowReach: (scopeId: WindowId) => WindowReach | undefined;
  readonly isPairedDeviceScope: (scopeId: WindowId) => boolean;
}): boolean {
  const { principalContext, thread, requestMode } = input;
  const { principal, scopeId } = principalContext;
  if (isAgentGrantSession(principal)) return false;
  if (
    principalContext.abortSignal?.aborted === true ||
    principalContext.authorityEnded?.aborted === true
  ) {
    return false;
  }
  if (thread.lifecycle === "deleted" || thread.lifecycle === "deleting") return false;
  if (thread.mode !== requestMode) return false;

  if (principal.kind === "remote-device") {
    if (
      !principalIsDirectlyPaired(principal) ||
      String(principal.deviceId) !== String(scopeId) ||
      !input.isPairedDeviceScope(scopeId)
    ) {
      return false;
    }
    if (requestMode === THREAD_ROUTE.text) return true;
    return thread.projectId !== null && (thread.projectActive || thread.onServer === true);
  }

  if (!input.isWindowLive(scopeId)) return false;
  const workspace = input.readWindowReach(scopeId);
  if (workspace === undefined) return false;
  if (requestMode === THREAD_ROUTE.text) {
    return folderlessImageScopeAllowedForWindow({
      admitsFolderlessThread: (projectId) =>
        windowAdmitsProject(
          workspace,
          THREAD_ROUTE.text,
          projectId === null ? null : decodeProjectId(projectId),
        ),
      thread: {
        ...(thread.projectId === null ? {} : { projectId: String(thread.projectId) }),
        lifecycle: thread.lifecycle ?? "active",
      },
    });
  }
  if (thread.projectId === null) return false;
  if (!thread.projectActive && thread.onServer !== true) return false;
  return windowAdmitsProject(workspace, requestMode, thread.projectId);
}

/**
 * Passive Codex fixed-tool continuation assessment backed by
 * `codexDriver.toolCatalogContinuation`. Reports `"continue"` or
 * `"handoff-required"` whenever the thread's saved Codex session fingerprints
 * and passive tool definitions can decide continuity, falling back to
 * `"unknown"` only when evidence is unavailable and `"not-applicable"` for
 * non-fixed-tool providers.
 */
export function assessCodexFixedToolContinuation(input: {
  readonly providerFamily: ThreadMcpDiagnosticsThread["providerFamily"];
  readonly resumeCursor: ProviderResumeCursor | undefined;
  readonly nextTurn: ReadonlyArray<ThreadNextTurnConnector>;
  readonly toolDefinitionsByComponent: ReadonlyMap<string, ReadonlyArray<ProviderToolDefinition>>;
}): "continue" | "handoff-required" | "not-applicable" | "unknown" {
  if (input.providerFamily !== "codex") return "not-applicable";
  const eligibleItems = input.nextTurn.filter((item) => item.eligible);
  const cursor = input.resumeCursor;
  if (cursor === undefined || cursor.driverKind !== "codex") {
    return eligibleItems.length > 0 ? "unknown" : "not-applicable";
  }
  if (cursor.adopted === true) return "continue";
  if (cursor.toolDefinitions === undefined) {
    return eligibleItems.length > 0 ? "handoff-required" : "unknown";
  }
  if (eligibleItems.length === 0) return "continue";

  const knownTools: ProviderToolDefinition[] = [];
  let hasUncachedEligible = false;
  for (const item of eligibleItems) {
    if (!item.toolsKnown) {
      hasUncachedEligible = true;
      continue;
    }
    const defs = input.toolDefinitionsByComponent.get(`${item.extensionId}/${item.componentId}`);
    if (defs === undefined || (defs.length === 0 && item.toolNames.length > 0)) {
      hasUncachedEligible = true;
      continue;
    }
    knownTools.push(...defs);
  }

  if (
    knownTools.length > 0 &&
    assessCodexToolCatalogContinuation({ resumeCursor: cursor, tools: knownTools }) ===
      "handoff-required"
  ) {
    return "handoff-required";
  }
  if (hasUncachedEligible) return "unknown";
  return assessCodexToolCatalogContinuation({ resumeCursor: cursor, tools: knownTools }) ===
    "unchanged"
    ? "continue"
    : "handoff-required";
}

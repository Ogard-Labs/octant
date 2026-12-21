import { fileURLToPath } from "node:url";
import { codeProjectAgentsMayMerge } from "@octant/domain/project-policy";
import { hostReadsProviderCatalogUnconfined } from "@octant/domain/guardrail-policy";
import { resolveAccountCompactionRules } from "@octant/domain/context-compaction";
import { codeOrWorkThreadProjectId, type HubActScopeSlot } from "../hub/hubActScope";
import { appToolLevelForThread } from "../providers/providerNativeSetup";
import { openAdmittedSqlite, openSqlite } from "../persistence/sqlitePort";
import { ChildWorktreeSourceService } from "../code/childWorktreeSourceService";
import { GitObservationPort } from "../code/gitObservationPort";
import {
  WorktreePreparationService,
  readWorktreeSetupReceipt,
} from "../code/worktreePreparationService";
import { RepositoryTestProcessPort } from "../code/repositoryTestProcessPort";
import { createLocalUsageHistoryCheckpointStore } from "../persistence/localUsageHistoryCheckpointStore";
import { createLocalUsageHistoryLastReadStore } from "../persistence/localUsageHistoryLastReadStore";
import {
  createEffectiveSkillReader,
  createSelectedExtensionResolver,
  type CodeToolHostFactory,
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
import { makeProcessConfinementLive } from "../process/seatbeltProfile";
import { resolvePackagedWindowsConfineLauncher } from "../process/windowsConfinement";
import { WindowsConfinementLeaseStore } from "../process/windowsConfinementRecovery";
import { homedir, tmpdir } from "node:os";
import { claudeChromeInstalled } from "../providers/claudeChrome";
import {
  makeAccountSessionCarrier,
  type AccountSessionCarrier,
} from "../providers/accountSessionCarry";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  decodeChatThreadId,
  decodeCodeCheckoutId,
  decodeCodeRepositoryId,
  decodeCodeThreadId,
  decodeCodeWorktreeRef,
  decodeCodeWorktreeSourcePreview,
  decodeProviderInstanceId,
  decodeWindowId,
  decodeWorkThreadId,
  type DiscoveryCandidate,
  type EventActor,
  LOCAL_HOST_ID,
  type OutsideProviderDriverReference,
  type PermissionPersistence,
  type ProviderDriverKind,
  type ProviderInstance,
  type ProviderModelId,
  type ProviderInstanceId,
  type ProviderProbeResult,
  type ProviderRuntimeEvent,
  type UtcTimestamp,
  decodeProjectId,
  decodeToolExtensionId,
  type ToolExtensionId,
  decodeUtcTimestamp,
  isOutsideDriverProviderInstance,
} from "@octant/contracts";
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
import { attachWorkRequestRuntime } from "../work/workRequestRuntime";
import type {
  CodeWorktreeBranchNamesPort,
  CodeWorktreeRefsPort,
  CodeWorktreeSourcePreviewPort,
} from "../code/codeService";
import { resolveCodeCheckoutRoot } from "../code/codeCheckoutRootResolver";
import {
  createManagedWorktreeNodePorts,
  listBranchNames,
  listWorktreeRefs,
  observeManagedWorktreeExecutionIdentity,
} from "../code/managedWorktreeNodePorts";
import { resolveWorktreeSettingsForProject } from "@octant/domain/code-worktree-cleanup-policy";
import { createCopyOnWriteClonePort } from "../code/copyOnWriteClone";
import { WorktreeDependencyClones } from "../code/worktreeDependencyClones";
import { ManagedWorktreeReclaimService } from "../code/managedWorktreeReclaim";
import { ManagedWorktreeService } from "../code/managedWorktreeService";
import { ManagedWorktreeSetService } from "../code/managedWorktreeSetService";
import { ManagedRootGrantStore } from "../code/managedRootGrantStore";
import { hasThreadRecord, rollBackLeftoverCreations } from "../code/leftoverCreationSweep";
import { createManagedCodeThreadCreationPort } from "../code/managedCodeThreadCreation";
import { threadReachesCheckout } from "@octant/domain";
import { GitMutationPort } from "../code/gitMutationPort";
import { createAgentRunChildWorktreePort } from "../agentRun/agentRunChildWorktreePort";
import { isRoutineHostScope } from "../routineHostScope";
import { makeOpenAiCompatibleDriver } from "../providers/openAiCompatibleDriver";
import { openAiCloudSessionDriver } from "../providers/openAiCloudSessions";
import { makeAnthropicCompatibleDriver } from "../providers/anthropicCompatibleDriver";
import { makeAzureFoundryDriver } from "../providers/azureFoundryDriver";
import { runOnNativeHarness } from "../harness/nativeHarnessEndpointDriver";
import { OutsideDriverAdmission } from "../providers/outsideDriverAdmission";
import {
  OutsideDriverProcesses,
  resolveOutsideDriverRuntime,
  type OutsideDriverProcessesOptions,
} from "../providers/outsideDriverProcess";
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
import { JournalProviderSessionOwnership } from "../providers/providerSessionHolds";
import { ClaudeResumeIdentityStore } from "../providers/claudeResumeIdentityStore";
import { type CodexProcessPort, makeCodexProcessLive } from "../providers/codexProcess";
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
import { readCodeThreadsWithOwnWorkingDirectory } from "../persistence/codeProjection";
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
  createLocalUsageHistorySourceForDriver,
  localUsageHistorySourceKey,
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
import { createStoredExtensionMaterialLoader } from "../extensions/extensionChatResolver";
import {
  isExtensionCompatibilityCompatible,
  isExtensionPackageCompatible,
} from "../extensions/packageInspector";
import {
  type SkillDiscoveryRootProvider,
  SkillDiscoveryService,
} from "../extensions/skillDiscoveryService";
import { extraSkillRootsFromSettings } from "../extensions/skillFolderRoots";
import { observeSkillFolderSettings } from "../extensions/skillFolderSettingsReconciliation";
import { createThreadSkillDiscoveryRootProvider } from "../extensions/threadSkillDiscoveryRootProvider";
import { StandaloneSkillService } from "../extensions/standaloneSkillService";
import { ShellSettingsStandaloneSkillActivationStore } from "../extensions/standaloneSkillActivationStore";
import { createCompositeSkillMarketplace } from "../extensions/compositeSkillMarketplace";
import { CodexPluginPackageResolver } from "../extensions/codexPluginResolver";
import { NpmAgentPluginMarketplace } from "../extensions/npmAgentPluginMarketplace";
import { NpmPackageSource } from "../extensions/npmPackageSource";
import { readUserNpmConfig } from "../extensions/npmRegistryConfig";
import { createDefaultCodexPluginPackageSources } from "../extensions/curatedBuildIosAppsCatalog";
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
import { githubRoutineEventSources } from "../extensions/githubRoutineEventSources";
import { ExtensionProjectPinStore } from "../extensions/extensionProjectPinStore";
import { ExtensionNewThreadOfferStore } from "../extensions/extensionNewThreadOfferStore";
import { BundledPluginSwitchStore } from "../extensions/bundledPluginSwitchStore";
import type {
  ExtensionProjectPinListing,
  McpServerSignInView,
} from "@octant/contracts/extension-rpc";
import { LocalPluginImportReceiptStore } from "../extensions/localPluginImportReceiptStore";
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
  isOutsideDriverQuarantined,
} from "@octant/domain";
import { ChatAttachmentStore } from "../chat/chatAttachmentStore";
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
  /** Admits outside drivers per instance and digest; absent, every outside instance is blocked. */
  readonly outsideDrivers?: Pick<OutsideDriverAdmission, "isAdmitted" | "endpoint">;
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
  // One family kind covers every outside driver, so an outside instance is
  // admitted at the package and digest it binds, never by its kind.
  if (
    instance.driverKind === "outside-harness-endpoint"
      ? options.outsideDrivers?.isAdmitted(instance) !== true
      : !admitted.has(instance.driverKind)
  ) {
    throw new Error("Provider driver plugin is not effective.");
  }
  let driver: ProviderDriver;
  if (instance.driverKind === "outside-harness-endpoint") {
    if (options.outsideDrivers === undefined) {
      throw new Error("Provider driver plugin is not effective.");
    }
    driver = runDirectEndpointOnNativeHarness(
      options.outsideDrivers.endpoint(instance),
      instance,
      options,
    );
  } else if (instance.driverKind === "openai-compatible") {
    driver = runDirectEndpointOnNativeHarness(
      makeOpenAiCompatibleDriver({
        instanceId: instance.id,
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
    driver = withBlockedTools(driver, () => blockedTools(blockable));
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
  // Redaction comes first, so every consumer of the stream, the usage tap
  // included, reads the redacted events.
  const redacted = redactProviderRuntimeSecrets(driver);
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

/**
 * How the host keeps an outside driver's crash-limit hold for the process
 * owner: read from the instance the journal holds, so a start at a held
 * digest is refused after a restart too, and journaled through the provider
 * service. That service is built after the owner it depends on, so the owner
 * asks for it when a driver crosses the limit, not when the owner is built.
 */
export function journaledOutsideDriverHold(input: {
  readonly readProviderInstance: (instanceId: ProviderInstanceId) => ProviderInstance | undefined;
  readonly journalHold: () =>
    | ((
        instanceId: ProviderInstanceId,
        digest: OutsideProviderDriverReference["digest"],
      ) => Promise<void>)
    | undefined;
}): NonNullable<OutsideDriverProcessesOptions["quarantine"]> {
  return {
    holds: (instanceId, digest) => {
      const instance = input.readProviderInstance(instanceId);
      const hold =
        instance !== undefined && isOutsideDriverProviderInstance(instance)
          ? instance.driverQuarantine
          : undefined;
      return hold !== undefined && String(hold.digest) === String(digest);
    },
    // The owner's own hold refuses until this host stops even if the journal
    // write fails.
    record: (instanceId, driver) => {
      void input
        .journalHold()?.(instanceId, driver.digest)
        .catch(() => undefined);
    },
  };
}

export type ProvidersDependencies = Pick<
  ServerStart,
  "latencyStats" | "options" | "persistence" | "version"
> &
  Pick<
    AuthorityWiring,
    | "extensionToolApprovalService"
    | "isRestrictedDeviceScope"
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
  Pick<IntegrationsWiring, "githubExtensionSnapshot" | "providerRuntimeNetwork"> &
  Pick<ComputerUseWiring, "computerUseProcess"> &
  Pick<WorkRequestStateWiring, "workRequestRuntime"> &
  Pick<WorkspaceWiring, "spendCeilingService"> &
  Pick<
    FoundationsWiring,
    | "codeRepository"
    | "externalLinkedWorktrees"
    | "personDevices"
    | "providerRuntimeRegistry"
    | "workThreadProjection"
    | "resolveThreadStrict"
    | "resolveHostStrict"
  > & {
    /** The member's Act item for its hub, bound by the hub side after this is built. */
    readonly hubActScopeSlot: HubActScopeSlot;
    readonly toolEffectLedger: Pick<ToolEffectLedger, "approvalAnswered" | "forTurn">;
    /** A connector app's thread reads, bound once the Canvas routes are built. */
    readonly connectorAppReads: ConnectorAppReadsSlot;
    /** Marks a thread's running turn as answered from outside a local window. */
    readonly answeredElsewhere: (threadId: string) => void;
    /** Told as a runtime given a thread's scratch folder exits. */
    readonly runtimeScratch?: Pick<ThreadRuntimeScratch, "launchExited">;
  };

export function wireProviders(deps: ProvidersDependencies) {
  const {
    answeredElsewhere,
    hubActScopeSlot,
    agentRunChildWorktree,
    capacityScheduler,
    agentRunProcessSupervisor,
    agentRunSessionStore,
    codeRepository,
    computerUseProcess,
    extensionToolApprovalService,
    externalContentIngestionStore,
    externalLinkedWorktrees,
    githubExtensionSnapshot,
    isRestrictedDeviceScope,
    managedWorktreeReceipts,
    managedWorktreeSetReceipts,
    nativeHarnessRouter,
    nativeHarnessSessions,
    options,
    persistence,
    processAuthorityNow,
    processAuthorityTime,
    providerRuntimeNetwork,
    providerRuntimeRegistry,
    serverProjectStore,
    serverRegistry,
    spendCeilingService,
    version,
    windowAuthorityStore,
    workThreadProjection,
    workRequestRuntime,
  } = deps;
  return Effect.gen(function* () {
    const codeThreadDrivers = new Map<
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
        code: persistence.readCodeSettings()?.settings,
        work: workThreadProjection.settings(),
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
    // An outside driver runs on the runtime that runs this server and on
    // nothing else: Bun in development, Electron's Node in the packaged app.
    // A server on any other runtime authorizes and starts no driver.
    const outsideDriverRuntime = resolveOutsideDriverRuntime({
      versions: process.versions,
      execPath: process.execPath,
      type: "type" in process && typeof process.type === "string" ? process.type : undefined,
    });
    const canvasExportWorkerEntryPoint = fileURLToPath(
      new URL(
        import.meta.url.endsWith(".ts")
          ? "../canvas/canvasExportWorker.mjs"
          : "./canvasExportWorker.mjs",
        import.meta.url,
      ),
    );
    const cloudMachineWorkerEntryPoint = fileURLToPath(
      new URL(
        import.meta.url.endsWith(".ts")
          ? "../cloudMachines/cloudMachineWorker.mjs"
          : "./cloudMachineWorker.mjs",
        import.meta.url,
      ),
    );
    const mediaToolWorkerEntryPoint = fileURLToPath(
      new URL(
        import.meta.url.endsWith(".ts")
          ? "../mediaTools/mediaToolWorker.mjs"
          : "./mediaToolWorker.mjs",
        import.meta.url,
      ),
    );
    const extensionPackageStore = new ExtensionPackageStore({
      canvasExportWorkerEntryPoint,
      cloudMachineWorkerEntryPoint,
      mediaToolWorkerEntryPoint,
      dataDirectory: providerDataDirectory,
      uuid: randomUUID,
      ...(outsideDriverRuntime === undefined ? {} : { outsideDriverRuntime }),
    });
    let recordExtensionRuntimeEvidence: ((event: ExtensionRuntimeEvidence) => void) | undefined;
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
        authorizeLaunch: (input) => extensionPackageStore.authorizeRuntimeLaunch(input),
        evidence: (event) => recordExtensionRuntimeEvidence?.(event),
      });
    // Set once the provider service exists. An uninstall stops the package's
    // outside driver processes before the supervisor drains it, so their exits
    // are stops the host asked for and never count toward a crash limit.
    let stopOutsideDriversOf: ((extensionId: string) => Promise<void>) | undefined;
    let reconcileOutsideDrivers: (() => Promise<void>) | undefined;
    let forgetOutsidePublisherVerification: ((extensionId: string) => Promise<void>) | undefined;
    const extensionLifecycleService = new ExtensionLifecycleService({
      connection: persistence.connection,
      journal: persistence.journal,
      store: extensionPackageStore,
      supervisor: {
        blockNewActivation: async (extensionId) => {
          await stopOutsideDriversOf?.(extensionId);
          await extensionSupervisor.blockNewActivation(extensionId);
        },
        drain: (extensionId) => extensionSupervisor.drain(extensionId),
        unregister: (extensionId) => extensionSupervisor.unregister(extensionId),
        receipts: () => extensionSupervisor.receipts(),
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
          if (project.type === "chat") return [];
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
        ...readCodeThreadsWithOwnWorkingDirectory(persistence.connection).map((thread) => ({
          ...thread,
          mode: "code" as const,
        })),
        ...workThreadProjection.list().map((thread) => ({ ...thread, mode: "work" as const })),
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
    const isMarketplaceFetchAllowed = () =>
      (persistence.readShellSettings()?.settings ?? defaultShellSettings())
        .marketplaceFetchesEnabled;
    const skillMarketplace =
      options.skillMarketplace ??
      createCompositeSkillMarketplace({
        appVersion: version,
        platform: process.platform,
        isMarketplaceFetchAllowed,
      });
    const standaloneSkillService = new StandaloneSkillService({
      discovery: skillDiscoveryService,
      lifecycle: extensionLifecycleService,
      marketplace: skillMarketplace,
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
        isFetchAllowed: isMarketplaceFetchAllowed,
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
            message: "Signing in needs the credential broker.",
          };
    };
    // What Claude Code and Codex keep on this computer, read for a local
    // window to pick from; Octant never writes to their files.
    const agentToolingDiscovery = new AgentToolingDiscovery({
      home: homedir(),
      projectRoots: () =>
        persistence
          .readProjects({ lifecycle: "active" })
          .flatMap((project) =>
            "binding" in project &&
            typeof project.binding === "object" &&
            project.binding !== null &&
            "canonicalRoot" in project.binding &&
            typeof project.binding.canonicalRoot === "string"
              ? [project.binding.canonicalRoot]
              : [],
          ),
      env: process.env,
      parseToml: (text) => Bun.TOML.parse(text),
      claudeFolders: async () =>
        claudeSettingsFolders(
          persistence.readProviderInstances(),
          await snapshotClaudeHostEnvironment(),
          homedir(),
        ),
    });
    const extensionPackageResolver =
      options.extensionPackageResolver ??
      new CodexPluginPackageResolver({
        ...(options.codexPluginPackageSources ?? createDefaultCodexPluginPackageSources()),
        localFolderRegistry: localPluginFolderRegistry,
        userAddedRegistry: userAddedPluginRegistry,
        isMarketplaceFetchAllowed,
        agentPluginCatalog: new NpmAgentPluginMarketplace({
          appVersion: version,
          platform: process.platform,
          isMarketplaceFetchAllowed,
        }),
      });
    // A pin offers a plugin on every Work or Code turn in one Project. The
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
    // A connector marked for every new thread is copied into each Chat, Work
    // and Code thread as it is created; turns read the thread's copy, so a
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
            chat: (id) => persistence.readChatThread(id),
            code: (id) => persistence.readCodeThread(id),
            work: (id) => workThreadProjection.read(id),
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
          threadStrict: (threadId) => deps.resolveThreadStrict(threadId),
        }),
        authorizeToolCall: createExtensionToolCallAuthorizer({
          grants: extensionToolGrantStore,
          approvals: extensionToolApprovalService,
          connectorAccess: (call) => connectorAccess.modeFor(call),
          threadStrict: (threadId) => deps.resolveThreadStrict(threadId),
          isHostScope: isRoutineHostScope,
          isPairedDeviceScope: isRestrictedDeviceScope,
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
        // A Code thread's Project decides, as it does for a merge from the
        // shell; a Code thread whose Project cannot be read is refused its
        // merge, and a Work or Chat thread has no such switch.
        agentsMayMerge: (threadId) => {
          try {
            const thread = persistence.readCodeThread(decodeCodeThreadId(threadId));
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
    const persistedExtensionActivationPolicy = createPersistedExtensionActivationPolicy(
      {
        readProject: (projectId) => persistence.readProject(projectId),
        readChatThread: (threadId) => persistence.readChatThread(threadId),
        readWorkThread: (threadId) => workThreadProjection.read(threadId),
        readCodeThread: (threadId) => persistence.readCodeThread(threadId),
      },
      process.platform,
      { windowsConfinementAvailable: packagedWindowsLauncher !== undefined },
    );
    const extensionActivationService = new ExtensionActivationService({
      policy: options.extensionActivationPolicy ?? persistedExtensionActivationPolicy,
      compatibility: (packageState) =>
        isExtensionCompatibilityCompatible(packageState.compatibility, version, process.platform),
      catalogStatus:
        options.extensionCatalogStatus ??
        (() => (extensionPackageResolver.searchCatalog === undefined ? "offline" : "available")),
    });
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
      // Packages from the npm registry the person's own npm settings name.
      // The registry address is read from those settings at each lookup;
      // nothing else in them is read.
      npmSource: new NpmPackageSource({
        appVersion: version,
        platform: process.platform,
        isMarketplaceFetchAllowed,
        readRegistryConfig: async () => ({
          env: process.env,
          ...(await readUserNpmConfig(homedir(), process.env)),
        }),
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
        if (
          command.kind === "uninstall-package" &&
          !snapshot.packages.some((candidate) => candidate.extensionId === command.extensionId)
        ) {
          extensionProjectPinStore.forgetExtension(String(command.extensionId));
          extensionNewThreadOfferStore.forgetExtension(String(command.extensionId));
        }
        // Settings has no thread authority. Drain only package/components whose
        // lifecycle state changed; unrelated in-flight MCP calls remain intact.
        await agentPluginMcpSessionManager.reconcileLifecycleSnapshot(snapshot);
        // Re-trusting a new publisher clears what its instances verified
        // under the old one.
        if (command.kind === "trust-new-publisher") {
          await forgetOutsidePublisherVerification?.(String(command.extensionId));
        }
        // A driver that stopped being effective (uninstall, rollback, withdrawn
        // trust, a switch turned off) stops its processes, and its instances
        // report the block.
        await reconcileOutsideDrivers?.();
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
    let codeToolHost: CodeToolHostFactory | undefined;
    const bindCodeToolHost = (factory: CodeToolHostFactory): void => {
      if (codeToolHost !== undefined) throw new Error("The Code capability host is already bound.");
      codeToolHost = factory;
    };
    const resolveSelectedExtensions = createSelectedExtensionResolver({
      codeToolHost: (input) => codeToolHost?.(input),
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
      materialLoader: createStoredExtensionMaterialLoader(extensionPackageStore),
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
        readChatThread: (threadId) => persistence.readChatThread(threadId),
        readWorkThread: (threadId) => workThreadProjection.read(threadId),
        readCodeThread: (threadId) => persistence.readCodeThread(threadId),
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
        platform: process.platform,
      }),
    });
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
      maxRequestBodySize: MAX_JSON_REQUEST_BODY_SIZE,
      ...(options.desktopBridgeSecret === undefined
        ? {}
        : { desktopBridgeSecret: options.desktopBridgeSecret }),
      localPluginFolderRegistry,
      localPluginImportReceipts,
      userAddedMcpServers,
      agentToolingDiscovery,
      newThreadOffers: newThreadOfferIds,
      extensionProjectPins: {
        list: () => ({
          projects: persistence
            .readProjects({ lifecycle: "active" })
            .flatMap((project) =>
              project.type === "work" || project.type === "code"
                ? [{ projectId: project.id, name: project.name, type: project.type }]
                : [],
            ),
          pins: extensionProjectPinStore.listAll().map((pin) => ({
            projectId: pin.projectId as ExtensionProjectPinListing["pins"][number]["projectId"],
            extensionId:
              pin.extensionId as ExtensionProjectPinListing["pins"][number]["extensionId"],
          })),
        }),
        set: (projectId, extensionId, pinned, actor) => {
          const project = persistence.readProject(decodeProjectId(projectId));
          if (project === undefined || project.lifecycle !== "active" || project.type === "chat") {
            return "refused";
          }
          return extensionProjectPinStore.set(projectId, extensionId, pinned, actor);
        },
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
              message: "Signing in needs the credential broker.",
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
        reconnect: async (extensionId, componentId) => {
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
            readChatThread: (id) => persistence.readChatThread(decodeChatThreadId(id)),
            readWorkThread: (id) => workThreadProjection.read(decodeWorkThreadId(id)),
            readCodeThread: (id) => persistence.readCodeThread(decodeCodeThreadId(id)),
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
            readChatThread: (id) => persistence.readChatThread(decodeChatThreadId(id)),
            readWorkThread: (id) => workThreadProjection.read(decodeWorkThreadId(id)),
            readCodeThread: (id) => persistence.readCodeThread(decodeCodeThreadId(id)),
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
      hubActScope: hubActScopeSlot.current,
      codeOrWorkThreadProjectId: codeOrWorkThreadProjectId({
        readCodeThread: (threadId) => persistence.readCodeThread(threadId),
        readWorkThread: (threadId) => workThreadProjection.read(threadId),
      }),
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
        const settings = persistence.readCodeSettings()?.settings;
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
        return project?.type === "code"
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
        const thread = persistence.readCodeThread(decodeCodeThreadId(threadId));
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
      return project?.type === "code"
        ? project.actions?.find((action) => action.preparesWorktrees === true)
        : undefined;
    };
    const isPullRequestMergedRef: {
      current?: import("../code/managedWorktreeService").PullRequestMergedPredicate;
    } = {};
    const isPullRequestMerged: import("../code/managedWorktreeService").PullRequestMergedPredicate =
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
        persistence.readCodeSettings()?.settings.worktrees,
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
        const parent = persistence.readCodeThread(decodeCodeThreadId(request.parentThreadId));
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
            const fresh = persistence.readCodeThread(parent.id);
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
        const parent = persistence.readCodeThread(decodeCodeThreadId(request.parentThreadId));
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
            persistence.readCodeThread(parent.id)?.lifecycle === "active" &&
            String(persistence.readCodeThread(parent.id)?.bindingRevisionId) ===
              String(parent.bindingRevisionId),
        });
        return context === undefined
          ? "Child preparation ownership is unavailable."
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
      if (project?.type !== "code") return [];
      const entries = await listWorktreeRefs(project.binding.canonicalRoot, signal);
      return entries.map((entry) => decodeCodeWorktreeRef(entry));
    };
    const managedWorktreeBranchNames: CodeWorktreeBranchNamesPort["list"] = async (
      input,
      signal,
    ) => {
      const project = persistence.readProject(input.projectId);
      if (project?.type !== "code") return { names: [], truncated: true };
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
      if (project?.type !== "code") return { kind: "failed", reason: "unavailable" };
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
    const managedCodeThreadCreation = createManagedCodeThreadCreationPort({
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
    const sessionOwnership = new JournalProviderSessionOwnership(persistence.connection);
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
    // Set once the provider service exists, which journals a crash-limit hold.
    let quarantineOutsideDriver:
      | ((
          instanceId: ProviderInstanceId,
          digest: OutsideProviderDriverReference["digest"],
        ) => Promise<void>)
      | undefined;
    // An outside driver runs only under the supervisor this host owns, which
    // builds the driver profile; an injected supervisor starts none.
    const outsideDriverProcesses =
      extensionSupervisor instanceof ExtensionSupervisor
        ? new OutsideDriverProcesses({
            supervisor: extensionSupervisor,
            platform: process.platform,
            ...(packagedWindowsLauncher === undefined ? {} : { windowsConfinementAvailable: true }),
            runtime: outsideDriverRuntime,
            temporaryRoot: tmpdir(),
            quarantine: journaledOutsideDriverHold({
              readProviderInstance: (instanceId) => persistence.readProviderInstance(instanceId),
              journalHold: () => quarantineOutsideDriver,
            }),
          })
        : {
            start: async () => ({ status: "refused" as const, reason: "start-failed" as const }),
            stop: async () => undefined,
          };
    const outsideDriverAdmission = new OutsideDriverAdmission({
      platform: process.platform,
      ...(packagedWindowsLauncher === undefined ? {} : { windowsConfinementAvailable: true }),
      packages: () => extensionLifecycleService.snapshot().packages,
      isCompatible: (packageState) =>
        isExtensionCompatibilityCompatible(packageState.compatibility, version, process.platform),
      entry: (driver) =>
        extensionPackageStore.verifiedDriverEntry(
          {
            extensionId: String(driver.extensionId),
            packageId: String(driver.packageId),
            version: String(driver.version),
            digest: String(driver.digest),
          },
          String(driver.componentId),
        ),
      processes: outsideDriverProcesses,
      runtimeRegistry: providerRuntimeRegistry,
      strict: () => deps.resolveHostStrict(),
      ...(credentialResolver === undefined ? {} : { credentialResolver }),
    });
    stopOutsideDriversOf = (extensionId) => outsideDriverAdmission.stopPackage(extensionId);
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
        onAuthenticationChanged: (extensionId, componentId, change) =>
          agentPluginMcpSessionManager.invalidateAuthentication(extensionId, componentId, change),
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
      fetchesAllowed: isMarketplaceFetchAllowed,
      confinement: makeProcessConfinementLive(),
      clock: () => new Date().toISOString(),
    });
    const cliInstaller = makeProviderCliInstaller(
      makeProviderCliInstallLivePorts({
        dataDirectory: providerDataDirectory,
        isFetchAllowed: isMarketplaceFetchAllowed,
        scan: async () => (await discoveryService.scan()).candidates,
        log: (line) => console.info(`[providers] ${line}`),
      }),
    );
    // A host that closes mid-install must not leave the installer running.
    yield* Effect.addFinalizer(() => Effect.promise(() => cliInstaller.stopAll()));
    const providerService = new ProviderService({
      acpHome,
      latestNpmVersion: createProviderLatestVersionCheck({ isAllowed: isMarketplaceFetchAllowed }),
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
      isOutsideDriverAdmitted: (instance) => outsideDriverAdmission.isAdmitted(instance),
      outsideDriverRebindTarget: (instance) => outsideDriverAdmission.rebindTarget(instance),
      outsideDriverListings: () => outsideDriverAdmission.listings(),
      outsideImageDriverModelIds: (driver) =>
        outsideDriverAdmission.imageDriverModels(driver)?.map((model) => model.modelId),
      outsideVideoDriverModelIds: (driver) =>
        outsideDriverAdmission.videoDriverModels(driver)?.map((model) => String(model.modelId)),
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
            providerOwnChannels,
            get claudeInstances() {
              return persistence.readProviderInstances();
            },
            codexInstances: persistence.readProviderInstances(),
            runtimeRegistry: providerRuntimeRegistry,
            permissionPersistence: () => persistence.readProviderDefaults().permissionPersistence,
            onRuntimeEvent: recordProviderRuntimeUsage,
            toolEffects: deps.toolEffectLedger,
            outsideDrivers: outsideDriverAdmission,
            ...(credentialResolver === undefined ? {} : { credentialResolver }),
            ...(subscriptionOAuth === undefined ? {} : { subscriptionOAuth }),
            ...(directoryOAuth === undefined ? {} : { directoryOAuth }),
            ...(cloudIam === undefined ? {} : { cloudIam }),
          }),
          () => workRequestRuntime,
        ),
    });
    // A newly trusted digest moves its instances first, so the processes
    // still bound to the old one stop next. Processes before the provider
    // service: a stopped driver leaves its own closed observation, which the
    // provider service then replaces with the block it reports.
    const reconcileOutsideDriverState = async () => {
      await providerService.rebindOutsideDrivers();
      await outsideDriverAdmission.reconcile(persistence.readProviderInstances());
      providerService.reconcileConfiguredProviders();
    };
    reconcileOutsideDrivers = reconcileOutsideDriverState;
    forgetOutsidePublisherVerification = (extensionId) =>
      providerService.forgetOutsideDriverVerification(extensionId);
    quarantineOutsideDriver = (instanceId, digest) =>
      providerService.quarantineOutsideDriver(instanceId, digest);
    // Names saved before the defaults dropped "CLI" are shortened here: after
    // the provider projection is read and before any scan can register a new
    // account, so a scan never meets an old name.
    yield* Effect.promise(() =>
      providerService.renameLegacyDefaultNames(LOCAL_HOST_ID as never).catch(() => undefined),
    );
    // A host that stopped between a trust and the move it causes makes the
    // move now; with nothing to move this journals nothing and starts nothing.
    yield* Effect.promise(() => reconcileOutsideDriverState().catch(() => undefined));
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
    const chatDataDirectory = join(providerDataDirectory, "chat");
    const chatAttachmentStore = new ChatAttachmentStore(chatDataDirectory);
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
      providerOwnChannels,
      runtimeRegistry: providerRuntimeRegistry,
      permissionPersistence: () => persistence.readProviderDefaults().permissionPersistence,
      onRuntimeEvent: recordProviderRuntimeUsage,
      outsideDrivers: outsideDriverAdmission,
      ...(credentialResolver === undefined ? {} : { credentialResolver }),
      ...(subscriptionOAuth === undefined ? {} : { subscriptionOAuth }),
      ...(directoryOAuth === undefined ? {} : { directoryOAuth }),
      ...(cloudIam === undefined ? {} : { cloudIam }),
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
      get claudeInstances() {
        return persistence.readProviderInstances();
      },
      get codexInstances() {
        return persistence.readProviderInstances();
      },
    };
    const canAccessMentionProject = createThreadProviderMentionsAccess({
      listLiveWindowIds: () => windowAuthorityStore.listWindowIds(),
      readWorkspace: (windowId) => persistence.readWindowWorkspace(windowId)?.workspace,
      readProject: (projectId) => persistence.readProject(projectId),
      readDevices: () => readDeviceRegistrations(persistence.connection),
      approvedByPerson: deps.personDevices.isPersonDevice,
      isRestrictedDeviceScope,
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
          readCodeThread: (threadId) => persistence.readCodeThread(threadId),
          readCodeCheckout: (checkoutId) => persistence.readCodeCheckout(checkoutId),
          readWorkThread: (threadId) => workThreadProjection.read(threadId),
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
              readWorkThread: (threadId) => workThreadProjection.read(threadId),
              readCodeThread: (threadId) => persistence.readCodeThread(threadId),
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
        const seen = new Set<string>();
        const sources: ProviderLocalUsageHistorySource[] = [];
        for (const instance of persistence.readProviderInstances()) {
          if (!instance.enabled) continue;
          let driver: ProviderDriver;
          try {
            driver = makeConfiguredProviderDriver(instance, configuredDriverOptions);
          } catch {
            continue;
          }
          const source = driver.localUsageHistory;
          if (source === undefined) continue;
          const sourceKey = localUsageHistorySourceKey({
            driverKind: instance.driverKind,
            instanceId: instance.id,
            sourceKind: source.sourceKind,
          });
          if (seen.has(sourceKey)) continue;
          seen.add(sourceKey);
          sources.push(source);
        }
        return sources;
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
      // The same reading a Chat turn takes, so routines, managed children and
      // compactions are never held on facts only a Chat turn would refresh.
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
      outsideImageDrivers: {
        // A crash-limit hold journaled at the bound digest refuses before
        // anything is reserved, and outlives a restart.
        admits: (instance) =>
          !isOutsideDriverQuarantined(instance) && outsideDriverAdmission.isAdmitted(instance),
        declaredModel: (instance, modelId) =>
          outsideDriverAdmission
            .imageDriverModels(instance.configuration.driver)
            ?.find((model) => model.modelId === String(modelId)),
        adapter: (instance, ports, providerAnswered) =>
          outsideDriverAdmission.imageAdapter(instance, ports, providerAnswered),
      },
      resolveThreadProjectId: ({ threadType, threadId }) => {
        if (threadType === "chat-thread") {
          const projectId = persistence.readChatThread(decodeChatThreadId(threadId))?.projectId;
          return projectId === undefined ? undefined : String(projectId);
        }
        if (threadType === "code-thread") {
          const projectId = persistence.readCodeThread(decodeCodeThreadId(threadId))?.projectId;
          return projectId === undefined ? undefined : String(projectId);
        }
        const projectId = workThreadProjection.read(decodeWorkThreadId(threadId))?.projectId;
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
      outsideVideoDrivers: {
        // A crash-limit hold journaled at the bound digest refuses before
        // anything is reserved, and outlives a restart.
        admits: (instance) =>
          !isOutsideDriverQuarantined(instance) && outsideDriverAdmission.isAdmitted(instance),
        adapter: (instance, current, ports, sends) =>
          outsideDriverAdmission.videoAdapter(instance, current, ports, sends),
      },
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
        if (threadType === "chat-thread") {
          const projectId = persistence.readChatThread(decodeChatThreadId(threadId))?.projectId;
          return projectId === undefined ? undefined : String(projectId);
        }
        if (threadType === "code-thread") {
          const projectId = persistence.readCodeThread(decodeCodeThreadId(threadId))?.projectId;
          return projectId === undefined ? undefined : String(projectId);
        }
        const projectId = workThreadProjection.read(decodeWorkThreadId(threadId))?.projectId;
        return projectId === undefined ? undefined : String(projectId);
      },
    });
    yield* Effect.promise(() => videoJobService.recover());
    yield* Effect.addFinalizer(() => Effect.sync(() => videoJobService.close()));
    return {
      providerAvailabilityMarks,
      bindCodeToolHost,
      agentPluginMcpSessionManager,
      connectorHistory,
      connectorAppNoteOff: (target: ConnectorAccessTarget) =>
        connectorAccess.turnedOff(target) ||
        !connectorAppNoteConnectionOn(
          readExtensionRecord(persistence.connection, target.extensionId),
          target.componentId,
        ),
      githubRoutineEventSources: githubRoutineEventSources(() => mcpServerSignInHolder.current),
      chatAttachmentStore,
      chatDataDirectory,
      claudeResumeIdentityStore,
      codeThreadDrivers,
      configuredDriverOptions,
      credentialBroker,
      credentialResolver,
      discoveryRoutes,
      extensionActivationService,
      extensionApiService,
      extensionLifecycleService,
      extensionPackageStore,
      canvasExportWorkerOptions: {
        store: extensionPackageStore,
        supervisor:
          extensionSupervisor instanceof ExtensionSupervisor ? extensionSupervisor : undefined,
        runtime: outsideDriverRuntime,
        workerEntryPoint: canvasExportWorkerEntryPoint,
        platform: process.platform,
        ...(packagedWindowsLauncher === undefined ? {} : { windowsConfinementAvailable: true }),
      },
      cloudMachineWorkerOptions: {
        store: extensionPackageStore,
        supervisor:
          extensionSupervisor instanceof ExtensionSupervisor ? extensionSupervisor : undefined,
        runtime: outsideDriverRuntime,
        workerEntryPoint: cloudMachineWorkerEntryPoint,
        platform: process.platform,
        ...(packagedWindowsLauncher === undefined ? {} : { windowsConfinementAvailable: true }),
      },
      mediaToolWorkerOptions: {
        store: extensionPackageStore,
        supervisor:
          extensionSupervisor instanceof ExtensionSupervisor ? extensionSupervisor : undefined,
        runtime: outsideDriverRuntime,
        workerEntryPoint: mediaToolWorkerEntryPoint,
        platform: process.platform,
      },
      extensionRoutes,
      providerToolingRoutes,
      generatedImageStore,
      imageJobService,
      videoJobService,
      localPluginImportReceipts,
      localUsageHistoryRoutes,
      managedCodeThreadCreation,
      managedWorktreeRefsList,
      managedWorktreeBranchNames,
      managedWorktreeService,
      managedWorktreeSetService,
      managedWorktreeReclaim,
      bindPullRequestMergedPredicate: (
        predicate: import("../code/managedWorktreeService").PullRequestMergedPredicate,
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
    : undefined;
}

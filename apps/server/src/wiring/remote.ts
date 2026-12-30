import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { hasThreadCheckout, hasThreadFolder } from "@octant/domain/thread-policy";
import { readAgentThread } from "../threadReadAuthority";
import { readToolEnabledTextView } from "../folderless/folderlessToolAuthority";
import { directSetup } from "../hub/directSetup";
import { directSignIn } from "../hub/directSignIn";
import type { NavigatorStopSlot } from "../navigatorAssistant/navigatorTools";
import { ownerApprovalContext } from "../hub/ownerApprovalFile";
import { RemotePortForwardService } from "../remote/remotePortForwardService";
import { createOwnerApprovalHost } from "../hub/ownerApprovalHost";
import { createOwnerApprovalJournal } from "../hub/ownerApprovalJournal";
import type { WorkRequestStateWiring } from "./workRequestState";
import type { ScriptedWorkflowAttachment } from "../scriptedWorkflows/scriptedWorkflowHost";
import { CheckoutThreadService } from "../checkout/checkoutThreadService";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir, hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import { createHeadlessBuilds, headlessBuildFeedFor } from "../shield/headlessBuilds";
import { MemberInstallService, MemberServerWork } from "../shield/memberInstall";
import { createMemberInstallRouteHandler } from "../shield/memberInstallRoutes";
import { MemberUpkeepService } from "../shield/memberUpkeep";
import { SshHostSessionService } from "../shield/sshHostSessionService";
import {
  identifyInstalledComputer,
  hubMemberAt,
  readMemberHello,
  rosterListsListener,
} from "../hub/memberHello";
import {
  type AgentRunId,
  AgentRunParentThreadId,
  decodeThreadId,
  decodeAgentAccessCommand,
  decodeImageGenerationScopeId,
  type ImageGenerationScopeId,
  decodeProjectId,
  decodeWindowId,
  decodeThreadMessageQueueCommand,
  decodeThreadMessageQueueScope,
  HubMemberId,
  LOCAL_HOST_ID,
  personalSignInRefusals,
  type HostRestartRecovery,
  type MovedThreadReference,
} from "@octant/contracts";
import { Schema } from "effect";
import { decodeBrowserThreadId } from "@octant/contracts/browser-automation";
import { REMOTE_ACCESS_PROTOCOL_VERSION } from "@octant/contracts/remote-access";
import { recognizedManagedWorktreeRoots } from "../checkout/managedWorktreeService";
import {
  recognizedManagedWorktreeSetRoots,
  type ManagedWorktreeSetReceiptStore,
} from "../checkout/managedWorktreeSetReceiptStore";
import {
  purgeThreadArtifacts,
  removeMirrorFiles,
  type MirrorFileCandidate,
} from "../persistence/threadArtifactPurge";
import {
  readDeviceAccessLevel,
  readHostIdentity,
  readRemoteAccessPaused,
} from "../persistence/remoteAccessProjection";
import { AgentProfileService } from "../agentProfileService";
import { createProvisionHostPorts } from "../hub/provisionHostPorts";
import { ProvisionService } from "../hub/provisionService";
import { SpokeProvisionService } from "../hub/spokeProvisionService";
import { createSignInHostPorts } from "../hub/signInHostPorts";
import { SignInService } from "../hub/signInService";
import { SpokeSignInService } from "../hub/spokeSignInService";
import {
  createProviderCredentialRouteHandler,
  removeProviderApiKey,
  type ProviderCredentialRouteOptions,
} from "../providers/providerCredentialRoutes";
import { createAccessActivityRouteHandler } from "../remote/accessActivityRoutes";
import {
  permissionModeOf,
  permissionModeOfFolderThreadAccess,
  threadAccessOf,
  folderAccessOfMode,
} from "@octant/domain/guardrail-policy";
import {
  makeConnectKeyBrokerClient,
  makeProviderKeyReferenceReader,
} from "../providers/credentialBrokerClient";
import { ProviderServiceError } from "../providers/providerService";
import { providerKeyJournal, reconcileProviderKeyChanges } from "../providers/providerKeyJournal";
import { makeSecretStoreBrokerClient } from "../secretStores/secretStoreBrokerClient";
import { secretStoresJournal } from "../secretStores/secretStoresJournal";
import { createSecretStoresRouteHandler } from "../secretStores/secretStoresRoutes";
import { createSecretStoresService } from "../secretStores/secretStoresService";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import {
  createExternalContentRouteHandler,
  threadStandingFromMessageQueue,
} from "../externalContentRoutes";
import { ExternalContentClearStore } from "../context/externalContentClearStore";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import {
  defaultShellSettings,
  enabledModes,
  isAgentRunActiveStatus,
  privateListenerAddresses,
  remoteListenerOrigin,
  rosterMemberWebOrigin,
  sameConnectProfile,
  connectThreadSettingsOf,
  webhookNumbersKeepSenderText,
} from "@octant/domain";
import {
  createRemoteGateway,
  type RemoteGateway,
  type RemoteGatewayServices,
  type RemoteServerGrantGatewayPort,
} from "../remote/remoteGateway";
import type { PrivateListener } from "../privateListener";
import { resolvePrincipalRouteContext } from "../principalRouteContext";
import type { PairedDeviceRoutes } from "../remote/pairedDeviceRouteSlot";
import {
  createLocalDeviceAdministrationRouteHandler,
  type LocalDeviceAdministrationPort,
} from "../remote/localDeviceAdministrationRoutes";
import { createHostControlRouteHandler } from "../hostControlRoutes";
import { createDesktopHostUpdateRouteHandler } from "../desktopHostUpdateRoutes";
import { resolveHostUpdateEnvironment } from "../hostUpdateRunner";
import { HostUpdateService } from "../hostUpdateService";
import { HostAutoUpdateScheduler } from "../hostAutoUpdateScheduler";
import { createPersonQuitRouteHandler } from "../personQuit";
import {
  createLoopbackSupportBundleRouteHandler,
  createSupportBundleRouteHandler,
} from "../supportBundleRoutes";
import { readEventLoopLagCounters } from "../eventLoopLag";
import { slowStatementTally } from "../persistence/slowStatementLog";
import { newestStoreBackup } from "../persistence/storeBackup";
import type { DatabaseStatus } from "../persistence/recovery";
import { desktopCredentialStore } from "../hostDataMap";
import { appleSpeechOffered } from "../speech/appleSpeechEngine";
import { HostMemoryLimitsService } from "../hostMemoryLimitsService";
import { ThreadRetentionService } from "../threadRetentionService";
import { createLiveHostExportService } from "../hostExportService";
import { plainComputerName } from "../siblingThreads/threadLifecycleService";
import { LinkedWorkers } from "../coordinator/linkedWorkers";
import { MemberLoad } from "../hub/memberLoad";
import type { CheckoutThreadRouteService } from "../checkoutThreadRoutes";
import { connectListener } from "../connect/connectListener";
import { createConnectHostRouteHandler } from "../connect/connectHostRoutes";
import { avatarIsItsDeclaredImage, ConnectHostService } from "../connect/connectHostService";
import { createConnectStateStore } from "../connect/connectState";
import { createHubAdministrationRouteHandler } from "../hub/hubAdministrationRoutes";
import { holdMemberThreadsToGrant as holdThreadsToPeerGrant } from "../hub/peerGrantHold";
import { createHubLinkRouteHandler } from "../hub/hubLinkRoutes";
import { AgentAccessService } from "../agentAccess/agentAccessService";
import { AgentMutationReceiptService } from "../agentAccess/agentMutationReceiptService";
import { createAgentAccessAdministrationRouteHandler } from "../agentAccess/agentAccessAdministrationRoutes";
import {
  createAgentGrantRouteHandler,
  type AgentGrantRoutes,
} from "../agentAccess/agentGrantRoutes";
import { createAgentAccessListenerRouteHandler } from "../agentAccess/agentAccessRoutes";
import { createAgentOAuthRouteHandler } from "../agentAccess/agentOAuthRoutes";
import { AgentOAuthService } from "../agentAccess/agentOAuthService";
import { AgentEventRoutes } from "../agentAccess/agentEventRoutes";
import { AgentEventWebhooks, webhookOrigins } from "../agentAccess/agentEventWebhooks";
import { AgentMilestoneEvents, milestoneCursorKey } from "../agentAccess/agentMilestoneEvents";
import {
  folderlessTurnProviders,
  createAgentSession,
  type AgentSessionDependencies,
} from "../agentAccess/agentAccessSession";
import { stopAgentTurn } from "@octant/cli/agent-tools";
import { createHubOwnerRouteHandler } from "../hub/hubOwnerRoutes";
import { createNewDeviceAlertRouteHandler } from "../hub/newDeviceAlertRoutes";
import { createHubUsageRouteHandler } from "../hub/hubUsageRoutes";
import { PairedDeviceAlerts, type PairedDevice } from "../remote/pairedDeviceAlerts";
import { OwnerCredentialCopyService } from "../hub/ownerCredentialCopy";
import { createProviderCredentialCopyBroker } from "../hub/ownerCredentialBroker";
import { createOwnerPostureHost } from "../hub/ownerPostureHost";
import { createOwnerThreadWakeHost } from "../hub/ownerThreadWakeHost";
import { createPeerCredentialRouteHandler } from "../hub/peerCredentialRoutes";
import type { ManagedWorktreeReceiptStore } from "../checkout/managedWorktreeReceiptStore";
import type { LiveTurnRegistry } from "../liveTurn/liveTurnRegistry";
import { createComputerLinkJournal } from "../environment/computerLinkJournal";
import { MoveCheckpoints, MOVE_CHECKPOINT_INTERVAL } from "../environment/moveCheckpoints";
import { windowCanAccessFolderProject } from "../windowCodeProjectAccess";
import { personalFolderMoves } from "../environment/personalFolderMoves";
import { personalCheckoutMoves } from "../environment/personalCheckoutMoves";
import { MovePhoneApprovals } from "../environment/movePhoneApprovals";
import { readFullDirectDevices } from "../persistence/remoteAccessProjection";
import { personalMoveTransport } from "../hub/personalMoveTransport";
import { PersonalThreadMoves, type PersonalMoveActivity } from "../environment/personalThreadMoves";
import { receivedMoves } from "../environment/receivedMoves";
import { createThreadMoveRequestRouteHandler } from "../hub/threadMoveRequestRoutes";
import { createThreadVisitorLinkRouteHandler } from "../hub/threadVisitorLinkRoutes";
import {
  ACTING_FOR_ANOTHER_COMPUTER,
  actsForAnotherComputer as actsForAnotherComputerHere,
  ComputerLinkRequests,
  NO_SUCH_COMPUTER,
  forgetComputer,
} from "../environment/computerLinkRequests";
import { createHubMemberSenders } from "../hub/memberSenders";
import { installedComputerRoute } from "../hub/computerSshRoute";
import { createDirectComputerLinks } from "../hub/directComputerLinks";
import { createSharedPullRequests } from "../hub/sharedPullRequests";
import { createPersonMemorySyncTransport } from "../personMemory/personMemorySyncTransport";
import { createPeerThreadActionsHost } from "../hub/peerThreadActionsHost";
import type { FolderThreadActionsSlot } from "../siblingThreads/crossProjectLaunch";
import { createPeerThreadActionsJournal } from "../hub/peerThreadActionsJournal";
import { createHistoricalLimitedArrivalReader } from "../hub/historicalMovedThreads";
import { createPeerThreadsJournal } from "../hub/peerThreadsJournal";
import { createPeerThreadsRouteHandler } from "../hub/peerThreadsRoutes";
import { PeerThreadsService } from "../hub/peerThreadsService";
import { createRemoteThreadsClient } from "../hub/remoteThreadsClient";
import {
  createPeerThreadsHostPort,
  type HostSiblingThreadsSlot,
} from "../siblingThreads/hostSiblingThreadSource";
import type { FolderlessThreadService } from "../folderless/folderlessThreadService";
import { OwnerUnlockService } from "../hub/ownerUnlock";
import { PairedMergeUnlockService } from "../hub/pairedMergeUnlock";
import { hubActScopeFromHost, type HubActScopeSlot } from "../hub/hubActScope";
import { OwnerApprovalAnswerUnlock } from "../hub/ownerApprovalAnswerUnlock";
import { createHubMembershipJournal } from "../hub/hubMembershipJournal";
import { FailoverService } from "../hub/failoverService";
import { HubService, type HubPairingPort } from "../hub/hubService";
import { endLeftoverGroup } from "../hub/groupWithdrawal";
import { createHubStateStore, type HubLinkState } from "../hub/hubStateStore";
import { createPinnedHubTransport } from "../hub/pinnedHubTransport";
import { PushService } from "../hub/pushService";
import { createRosterSigningKeyStore } from "../hub/rosterSigningKey";
import { deviceLifecycleAt, SpokeLinkService } from "../hub/spokeLinkService";
import { retimeDeviceRegistrations } from "../remote/deviceRegistrationLifetime";
import { SpokePushService } from "../hub/spokePushService";
import {
  TailscaleCertificateService,
  createTailscaleCertificateSetting,
  createListenerCertificateSink,
} from "../hub/tailscaleCertificate";
import {
  createTailscaleCliDaemon,
  execTailscale,
  readTailscaleAddress,
} from "../hub/tailscaleCliDaemon";
import { PublicEntranceService } from "../hub/publicEntranceService";
import { createForwardRelayToActingHub, forwardToActingHub } from "../hub/publicEntranceForwarding";
import { HubWebhookService } from "../hub/hubWebhookService";
import { SpokeWebhookService } from "../hub/spokeWebhookService";
import { webhookBodyFiles } from "../hub/webhookBodyFiles";
import { sendWebhookDelivery, spokeWebhookHubPort } from "../hub/webhookLinks";
import { HubVisitorService } from "../hub/hubVisitorService";
import { SpokeVisitorService } from "../hub/spokeVisitorService";
import { hubPublicOrigin } from "../hub/hubPublicOrigin";
import { HubRelayService, hubRelayAddress } from "../hub/hubRelayService";
import { SpokeRelayService } from "../hub/spokeRelayService";
import { openRelayTunnel, spokeRelayHubPort } from "../hub/relayLinks";
import { askVisitorSpoke, spokeVisitorHubPort } from "../hub/visitorLinks";
import {
  handBackPublicQueue,
  holdsPublicCopies,
  servesOwnPublicEndpoints,
  publicServiceAccess,
  servingRosterMemberIds,
  setServeWhileStandingIn,
  standbyPublicUrls,
} from "../hub/publicStandIn";
import { visitorThreadSource } from "../hub/visitorThreadSources";
import { visitorViewer } from "../hub/visitorViewer";
import { SpokeWakeService } from "../hub/spokeWakeService";
import { createUdpWakeOnLanPort } from "../hub/wakeOnLan";
import { WakeService } from "../hub/wakeService";
import { createDirectWake, servedWakeAddress } from "../hub/directWake";
import { createDirectPush } from "../hub/directPush";
import { createPrivateListenerLifecycleController } from "../remote/privateListenerLifecycleController";
import {
  resolvePrivateListenerHostIdentity,
  type PrivateListenerHostIdentity,
} from "../remote/privateListenerHostIdentity";
import { createPrivateListenerAdministrationRouteHandler } from "../remote/privateListenerAdministrationRoutes";
import { createPrivateListenerSetting } from "../remote/privateListenerSetting";
import { createSelfMadeListenerCertificateStore } from "../remote/selfMadeListenerCertificate";
import type { ThreadNotificationDeliveryService } from "../remote/threadNotificationDeliveryService";
import type { LiveStatusDeliveryService } from "../remote/liveStatusDeliveryService";
import {
  boundHostRuntimeDiagnostics,
  createReleaseFeedVerifier,
  decodeHeadlessArtifactManifest,
  decodeKeychainServiceFamily,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  hostUpdatePolicyPath,
  HostUpdatePolicyStore,
  hostUpdateStatePath,
  HostUpdateStateStore,
  KEYCHAIN_SERVICE_FAMILY_ENVIRONMENT,
  readHostCrashRecords,
  type HostRuntimeDiagnostics,
} from "@octant/host-runtime";
import { MAX_JSON_REQUEST_BODY_SIZE, type ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { BrowserWiring } from "./browser";
import type { FoundationsWiring } from "./foundations";
import {
  type AgentRunsWiring,
  authorizeAgentRunParentThread,
  devicePartOfAgentRunParent,
} from "./agentRuns";
import type { HarnessWiring } from "./harness";
import type { HarnessStateWiring } from "./harnessState";
import type { IntegrationsWiring } from "./integrations";
import type { ComputerUseWiring } from "./computerUse";
import type { CheckoutThreadWiring } from "./checkoutThreads";
import type { CheckoutRuntimeWiring } from "./checkoutRuntime";
import type { ProvidersWiring } from "./providers";
import type { WorkspaceWiring } from "./workspace";
import type { CheckoutToolingWiring } from "./checkoutTooling";
import type { FolderThreadWiring } from "./folderThreads";
import type { CanvasWiring } from "./canvas";
import type { AutomationWiring } from "./automation";
import type { ReplicaWiring } from "./replica";
import type { RoutesWiring } from "./routes";
import {
  HUB_ACT_WITHDRAWN_REASON,
  HUB_OWNER_STANDING_ENDED_REASON,
} from "../remoteCredentialLifecycleService";

/** How long a thread purge waits for a worktree cleanup or restore before it fails and is tried again. */
const PURGE_RECEIPT_WAIT_MS = 30_000;
/** How often a hub member looks for the hub; the failover time itself is the hub's setting in the roster. */
const FAILOVER_LOOK_MS = 15_000;
/** How often the hub looks for an occurrence to wake a spoke for, and a spoke for a changed routine time to report. */
const WAKE_LOOK_MS = 15_000;
const WAKE_REPORT_MS = 30_000;
/** How often the push sender forgets old rate marks and hands standbys its switch. */
const PUSH_LOOK_MS = 60_000;
/** How soon the public entrance closes after the hub role ends or a join is lost; each request already checks. */
const PUBLIC_ENTRANCE_LOOK_MS = 5_000;
/** How often the hub hands queued webhook deliveries on, and a spoke retries handing the hub its endpoints. */
const WEBHOOK_LOOK_MS = 15_000;
/** How often a spoke lets lapsed sign-in requests end and tells the hub any outcome word still owed. */
const SIGN_IN_LOOK_MS = 30_000;
const CERTIFICATE_CHECK_MS = 24 * 60 * 60 * 1_000;
const STARTUP_CERTIFICATE_CHECK_MS = 60 * 1_000;

export type RemoteDependencies = {
  readonly personalMoveActivity: PersonalMoveActivity;
  readonly onSecretStoreLinkChange?: () => void;
  /** Bound here once the agent access service exists; the product chain asks it. */
  readonly agentGrantRouteSlot: { readonly bind: (routes: AgentGrantRoutes) => void };
  /** Bound here with the routes this wiring builds that a paired device reaches. */
  readonly pairedDeviceRouteSlot: {
    readonly bind: (routes: ReadonlyArray<PairedDeviceRoutes>) => void;
  };
  readonly hostSiblingThreadsSlot?: HostSiblingThreadsSlot;
  /** The workflow engine, when one is attached: a purge quiets its runs before removal. */
  readonly scriptedWorkflows?: Pick<ScriptedWorkflowAttachment, "quiesce">;
} & Pick<ServerStart, "options" | "persistence" | "serve" | "startedAt" | "version"> &
  Pick<ReplicaWiring, "connectLibrary"> &
  Pick<
    HarnessWiring,
    | "observeEveryTurnEnd"
    | "beginGoogleCliChange"
    | "hostDrain"
    | "shieldServerStore"
    | "webSearchSettings"
  > &
  Pick<
    AuthorityWiring,
    | "browserCaptureStore"
    | "browserCaptures"
    | "machineChangeFeed"
    | "personMemory"
    | "octantInstructions"
    | "reviewFlows"
    | "windowAuthorityStore"
  > &
  Pick<
    AgentRunsWiring,
    | "agentRunAdmission"
    | "agentRunOrchestration"
    | "externalContentIngestionStore"
    | "parentRunsAtFullAccess"
    | "computerLinksHolder"
    | "threadStandingAnswers"
  > &
  Pick<
    HarnessStateWiring,
    | "nativeHarnessApprovals"
    | "nativeHarnessQuestions"
    | "nativeHarnessSessions"
    | "serverAttachmentCleanup"
    | "serverConnection"
    | "serverSshKeys"
  > &
  Pick<IntegrationsWiring, "agentMessageService" | "githubAdmittedHosts" | "toolEgressRules"> &
  Pick<ComputerUseWiring, "webAssets"> &
  Pick<
    CheckoutThreadWiring,
    | "checkoutAttachments"
    | "codeProjectAccess"
    | "folderAttachments"
    | "ghPullRequestActions"
    | "projectPullRequestService"
  > &
  Pick<
    ProvidersWiring,
    | "folderlessAttachmentStore"
    | "credentialBroker"
    | "credentialResolver"
    | "generatedImageStore"
    | "videoJobService"
    | "imageJobService"
    | "managedWorktreeReclaim"
    | "providerDataDirectory"
    | "providerUsageLimitsService"
    | "providerService"
  > &
  Pick<WorkspaceWiring, "shellService" | "projectService" | "playbookService"> &
  Pick<
    BrowserWiring,
    | "browserUploadPermissions"
    | "browserDownloadPermissions"
    | "browserAutomationService"
    | "browserExtensionService"
    | "browserFlowService"
    | "browserProfileService"
  > &
  Pick<
    CheckoutToolingWiring,
    | "debugConfigurationApprovals"
    | "debugService"
    | "languageServerApprovals"
    | "languageService"
    | "pairedMergeUnlockSlot"
    | "remoteServerGrants"
  > & {
    /** Where the member's Act item is bound for the routes built before the hub side. */
    readonly hubActScopeSlot: HubActScopeSlot;
    /** Where Navigator's confirmed Stop finds the Stop built here. */
    readonly navigatorStopSlot?: NavigatorStopSlot;
  } & Pick<
    FolderThreadWiring,
    | "folderThreadWakeupPort"
    | "threadExportService"
    | "threadHandOffProvider"
    | "threadMessageQueue"
    | "onFolderTurnCancelled"
    | "folderThreadServiceWithWorkflows"
    | "folderThreadService"
    | "folderTurnService"
    | "observeFolderThreadRuntime"
  > &
  Pick<
    CanvasWiring,
    | "canvasCommentService"
    | "canvasNetworkAccess"
    | "canvasRoutes"
    | "canvasSharePasses"
    | "canvasPublicShareService"
    | "canvasService"
    | "canvasEnclosures"
    | "canvasVersionImages"
    | "forgetPurgedCanvasImages"
  > &
  Pick<
    AutomationWiring,
    | "automationCommandService"
    | "automationScheduler"
    | "directPushSender"
    | "heldSecretValues"
    | "hubPushHandoffSlot"
    | "webhookEventSourceSlot"
    | "webhookEndpointSlot"
    | "pushNotificationTokenStore"
    | "pushSenderService"
  > &
  Pick<RoutesWiring, "authenticatedProductDispatch"> &
  Pick<
    FoundationsWiring,
    | "readWindowReach"
    | "folderThreadProjection"
    | "folderTurnProjection"
    | "resolveThreadStrict"
    | "resolveProjectStrict"
    | "codeBoardEventStore"
  > &
  Pick<FoundationsWiring, "hostMemoryGuard" | "personDevices" | "providerRuntimeRegistry"> &
  Pick<
    CheckoutRuntimeWiring,
    | "codeOperationRuntime"
    | "checkoutThreadService"
    | "onCheckoutTurnCancelled"
    | "checkoutThreadActionsFor"
    | "checkoutThreadWakeupPort"
  > &
  Pick<WorkRequestStateWiring, "workRequestRuntime" | "workRequestService"> & {
    readonly folderlessThreadService: FolderlessThreadService;
    readonly navigatorThreadId: () => string | undefined;
    /** Work's thread actions and launch host, which another member's agent acts through here. */
    readonly folderThreadActionsSlot?: FolderThreadActionsSlot;
    /** The Code route service a delegated checkout thread is created and started through. */
    readonly routeCheckoutThreadService: Pick<
      CheckoutThreadRouteService,
      "execute" | "read" | "stageEvidence" | "executeOperation" | "conversationWindow"
    >;
    readonly liveTurns: LiveTurnRegistry;
    readonly managedWorktreeReceipts: ManagedWorktreeReceiptStore;
    readonly managedWorktreeSetReceipts?: ManagedWorktreeSetReceiptStore;
    /** Tells phones through the phone notification path that a new device joined or paired. */
    readonly threadNotifications: Pick<
      ThreadNotificationDeliveryService,
      "notifyDeviceJoined" | "sendTest" | "threadMode"
    >;
    readonly liveStatusNotifications?: Pick<
      LiveStatusDeliveryService,
      | "endDeviceBestEffort"
      | "refreshDevice"
      | "prepareStartByPush"
      | "endPhoneStartedActivity"
      | "waitsForPerson"
    >;
    /** What this start did with the turns a restart cut off. */
    readonly restartRecovery: () => HostRestartRecovery | undefined;
    /** Drops any short-lived verified image read cached for a thread scope before purge. */
    readonly evictGeneratedImageScope?: (scopeId: ImageGenerationScopeId) => void;
    /** Marks a thread's running turn as answered from outside a local window. */
    readonly answeredElsewhere: (threadId: string) => void;
  };

const decodeAgentRunParentThreadId = Schema.decodeUnknownSync(AgentRunParentThreadId);

/** A paired device is active until revoked or expired; one this host no longer lists is not. */
function deviceIsActive(
  administration: Pick<LocalDeviceAdministrationPort, "listDevices">,
  deviceId: string,
): boolean {
  return administration
    .listDevices()
    .some((device) => device.deviceId === deviceId && device.state === "active");
}

export function wireRemote(deps: RemoteDependencies) {
  let backgroundClosed = false;
  const backgroundIntervals: Array<ReturnType<typeof setInterval>> = [];
  const backgroundTimeouts: Array<ReturnType<typeof setTimeout>> = [];
  const scheduleBackgroundInterval = (callback: () => void, ms: number): void => {
    const handle = setInterval(() => {
      if (backgroundClosed) return;
      try {
        callback();
      } catch {
        // Ignore background tick errors during or after host shutdown.
      }
    }, ms);
    handle.unref?.();
    backgroundIntervals.push(handle);
  };
  const scheduleBackgroundTimeout = (callback: () => void, ms: number): void => {
    const handle = setTimeout(() => {
      if (backgroundClosed) return;
      try {
        callback();
      } catch {
        // Ignore startup check errors during or after host shutdown.
      }
    }, ms);
    handle.unref?.();
    backgroundTimeouts.push(handle);
  };
  /** Background services that hold their own timers or journal subscriptions. */
  const backgroundStops: Array<() => void> = [];
  const stopBackgroundTimers = (): void => {
    backgroundClosed = true;
    for (const handle of backgroundIntervals.splice(0)) clearInterval(handle);
    for (const handle of backgroundTimeouts.splice(0)) clearTimeout(handle);
    for (const stop of backgroundStops.splice(0)) stop();
  };
  const {
    readWindowReach,
    browserUploadPermissions,
    browserDownloadPermissions,
    browserAutomationService,
    browserExtensionService,
    browserFlowService,
    browserProfileService,
    agentMessageService,
    agentRunAdmission,
    agentRunOrchestration,
    parentRunsAtFullAccess,
    authenticatedProductDispatch,
    automationCommandService,
    automationScheduler,
    browserCaptureStore,
    personMemory,
    octantInstructions,
    reviewFlows,
    hubPushHandoffSlot,
    webhookEventSourceSlot,
    webhookEndpointSlot,
    pairedMergeUnlockSlot,
    hubActScopeSlot,
    nativeHarnessSessions,
    serverAttachmentCleanup,
    computerLinksHolder,
    threadStandingAnswers,
    canvasNetworkAccess,
    canvasPublicShareService,
    canvasRoutes,
    canvasSharePasses,
    canvasVersionImages,
    forgetPurgedCanvasImages,
    folderlessAttachmentStore,
    checkoutAttachments,
    codeProjectAccess,
    credentialBroker,
    credentialResolver,
    externalContentIngestionStore,
    evictGeneratedImageScope,
    generatedImageStore,
    videoJobService,
    debugConfigurationApprovals,
    debugService,
    directPushSender,
    heldSecretValues,
    hostMemoryGuard,
    languageServerApprovals,
    languageService,
    onFolderTurnCancelled,
    options,
    persistence,
    providerDataDirectory,
    providerRuntimeRegistry,
    providerService,
    pushNotificationTokenStore,
    pushSenderService,
    remoteServerGrants,
    serve,
    shellService,
    startedAt,
    threadExportService,
    threadHandOffProvider,
    threadMessageQueue,
    toolEgressRules,
    version,
    webAssets,
    windowAuthorityStore,
    folderAttachments,
    folderThreadProjection,
    folderThreadServiceWithWorkflows,
    folderThreadService,
    folderTurnService,
  } = deps;

  // Peers and outside agents name a provider by its id as text, so the
  // instance is found by that text rather than by a branded lookup.
  const providerInstanceNamed = (providerInstanceId: string) =>
    persistence
      .readProviderInstances()
      .find((instance) => String(instance.id) === providerInstanceId);

  // The proxy route's grant requests run under the paired device's own scope,
  // the same remote read rule product requests are judged by.
  const remoteServerGrantGatewayPort: RemoteServerGrantGatewayPort = {
    open: (input) => {
      const context = resolvePrincipalRouteContext({
        request: input.request,
        principal: input.principal,
        abortSignal: input.signal,
      });
      return codeProjectAccess.run(context, () =>
        remoteServerGrants.open({
          principal: {
            kind: "remote-device",
            deviceId: String(input.principal.deviceId),
            credentialGeneration: input.principal.credentialGeneration,
            sessionIdDigest: input.sessionIdDigest,
          },
          scopeId: context.scopeId,
          request: input.grantRequest,
          stillAuthorized: input.stillAuthorized,
          signal: input.signal,
        }),
      );
    },
    observeThreadServer: (input) => {
      const context = resolvePrincipalRouteContext({
        request: input.request,
        principal: input.principal,
        abortSignal: input.signal,
      });
      return codeProjectAccess.run(context, () =>
        remoteServerGrants.observeThreadServer({
          scopeId: context.scopeId,
          source: input.source,
          signal: input.signal,
        }),
      );
    },
    relay: (input) => {
      const context = resolvePrincipalRouteContext({
        request: input.request,
        principal: input.principal,
        abortSignal: input.signal,
      });
      return codeProjectAccess.run(context, () =>
        remoteServerGrants.relay({
          principal: {
            deviceId: String(input.principal.deviceId),
            credentialGeneration: input.principal.credentialGeneration,
            sessionIdDigest: input.sessionIdDigest,
            origin: input.principal.origin,
            ...(input.principal.admittedBy === undefined
              ? {}
              : { admittedBy: input.principal.admittedBy }),
            ...(input.principal.accessLevel === undefined
              ? {}
              : { accessLevel: input.principal.accessLevel }),
          },
          scopeId: context.scopeId,
          grantId: input.grantId,
          method: input.method,
          pathQuery: input.pathQuery,
          headers: input.headers,
          body: input.body,
          stillAuthorized: input.stillAuthorized,
          signal: input.signal,
        }),
      );
    },
    relayUpgrade: (input) => {
      const context = resolvePrincipalRouteContext({
        request: input.request,
        principal: input.principal,
        abortSignal: input.signal,
      });
      return codeProjectAccess.run(context, () =>
        remoteServerGrants.relayUpgrade({
          principal: {
            deviceId: String(input.principal.deviceId),
            credentialGeneration: input.principal.credentialGeneration,
            sessionIdDigest: input.sessionIdDigest,
            origin: input.principal.origin,
            ...(input.principal.admittedBy === undefined
              ? {}
              : { admittedBy: input.principal.admittedBy }),
            ...(input.principal.accessLevel === undefined
              ? {}
              : { accessLevel: input.principal.accessLevel }),
          },
          scopeId: context.scopeId,
          grantId: input.grantId,
          pathQuery: input.pathQuery,
          headers: input.headers,
          stillAuthorized: input.stillAuthorized,
          signal: input.signal,
        }),
      );
    },
    closeSession: (sessionIdDigest, reason) =>
      remoteServerGrants.closeSession(sessionIdDigest, reason),
    holdsOpenSockets: (sessionIdDigest) => remoteServerGrants.holdsOpenSockets(sessionIdDigest),
  };
  // The gateway service graph is either injected (test/smoke seam) or composed
  // from the server's own persistence graph and host identity for the packaged
  // desktop. Composition is lazy — it runs on the first enable, not at startup —
  // so a disabled-by-default server never touches host-identity key material.
  // The controller is always constructed so the packaged host controls reach a
  // real lifecycle authority instead of a 503 from an undefined controller.
  // Ports a paired device reaches on this computer's loopback as raw TCP: any
  // port for a device its own person paired, a thread's running server in a
  // Project the Act item names for one the hub introduced. They live in
  // memory, bound to a proxy session, so a starting host records closed
  // whatever a past run left open.
  const remotePortForwards = new RemotePortForwardService({
    journal: persistence.journal,
    hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    now: Date.now,
    hubActScope: hubActScopeSlot.current,
    threadProjectId: (threadId) => {
      const projectId = persistence.readThreadWithCheckout(threadId)?.projectId;
      return projectId === undefined ? undefined : String(projectId);
    },
  });
  try {
    remotePortForwards.closeLeftOpen();
  } catch {
    console.warn("Octant could not record that a past run's port forwards ended.");
  }
  scheduleBackgroundInterval(() => remotePortForwards.sweep(), 60_000);
  // The public entrance is made with the hub services below; the gateway's pause
  // hook reaches it through this slot, since the gateway can be made first.
  let publicEntranceBound: PublicEntranceService | undefined;
  let relaysBound:
    | {
        readonly hub: HubRelayService;
        readonly spoke: SpokeRelayService;
        readonly closeForwarded?: () => void;
      }
    | undefined;
  /** Octant Connect, made below; what changes a device or the pause is passed on through here. */
  const connectSlot: { current?: ConnectHostService } = {};
  const publicEntranceSlot = {
    bind: (service: PublicEntranceService) => {
      publicEntranceBound = service;
    },
    bindRelays: (relays: {
      readonly hub: HubRelayService;
      readonly spoke: SpokeRelayService;
      readonly closeForwarded?: () => void;
    }) => {
      relaysBound = relays;
    },
    reconcile: () => {
      // A pause ends the relays already carrying, not only the next ones.
      if (readRemoteAccessPaused(persistence.connection)) {
        relaysBound?.hub.closeAll();
        relaysBound?.closeForwarded?.();
      }
      connectSlot.current?.devicesChanged();
      void publicEntranceBound?.reconcile().catch(() => undefined);
    },
    standInFrozen: () => {
      relaysBound?.hub.closeAll();
    },
    deviceRemoved: (deviceId: string) => {
      void relaysBound?.spoke.deviceRemoved(deviceId).catch(() => undefined);
      connectSlot.current?.devicesChanged();
    },
    deviceKeyRotated: () => {
      // Drain rather than immediately destroying so a device rotating its key
      // over the hub relay still receives the rotation receipt before the old
      // tunnel closes.
      relaysBound?.spoke.sweep("after-response");
      void relaysBound?.spoke.publish().catch(() => undefined);
      connectSlot.current?.devicesChanged("after-response");
    },
  };
  const injectedRemoteListenerServices = options.remoteListener?.services;
  const resolveRemoteGatewayServices = (): Omit<RemoteGatewayServices, "config" | "serve"> => {
    if (injectedRemoteListenerServices !== undefined) return injectedRemoteListenerServices;
    const identity = resolvePrivateListenerHostIdentity({
      identityFiles: options.serverIdentityFiles,
      connection: persistence.connection,
      dataDirectory: providerDataDirectory,
    });
    return {
      connection: persistence.connection,
      journal: persistence.journal,
      registrationLifetime: () =>
        (persistence.readShellSettings()?.settings ?? defaultShellSettings()).pairedDeviceLifetime,
      onDevicePaired: (device) => alertNewDevice(device),
      onRemoteAccessPauseChanged: () => publicEntranceSlot.reconcile(),
      onDeviceRemoved: (deviceId) => {
        pairedDeviceAlerts.dropDevice(deviceId);
        publicEntranceSlot.deviceRemoved(deviceId);
      },
      onDeviceKeyRotated: () => {
        publicEntranceSlot.deviceKeyRotated();
      },
      // A host identity rotation voids every agent grant's credentials
      // (docs/design/agent-access.md, Revocation and expiry).
      onHostIdentityRotated: () => agentAccessService.voidEveryGrant(),
      hostId: identity.hostId,
      displayName: identity.displayName,
      serverBuildVersion: version,
      signing: identity.signing,
      webAssets,
      productDispatch: authenticatedProductDispatch,
      // The page's ticket is its only authority, so the request reaches the
      // Canvas route as a loopback load carrying nothing but its address
      // and what the browser said it is loading.
      designPage: async (request) => {
        const source = new URL(request.url);
        const destination = request.headers.get("sec-fetch-dest");
        return await canvasRoutes(
          new Request(`http://127.0.0.1${source.pathname}${source.search}`, {
            method: request.method,
            headers: destination === null ? {} : { "sec-fetch-dest": destination },
            signal: request.signal,
          }),
        );
      },
      pushTokenStore: pushNotificationTokenStore,
      remoteServerGrants: remoteServerGrantGatewayPort,
      remotePortForwards,
    };
  };
  // The private gateway is rebuilt on every enable, so the newest generation
  // is held here for the local device administration routes and the returned
  // server shape. Callers read it through the accessors below.
  let currentRemoteGateway: RemoteGateway | undefined;
  // A new paired-device length moves every still-current registration's
  // deadline, journaled as the person who chose it in the same journal unit
  // as the setting, whether or not the listener is on; a device it already
  // expires loses its sessions once that unit commits.
  shellService.onSettingsReplaced(({ previous, settings, actor }) => {
    if (previous.pairedDeviceLifetime === settings.pairedDeviceLifetime) return undefined;
    const { expiredNow } = retimeDeviceRegistrations({
      journal: persistence.journal,
      connection: persistence.connection,
      lifetime: settings.pairedDeviceLifetime,
      actor,
      now: Date.now(),
      uuid: randomUUID,
    });
    if (expiredNow.length === 0) return undefined;
    return () => {
      currentRemoteGateway?.localDeviceAdministration()?.reconcileExpired();
    };
  });
  let startupRemoteListener: PrivateListener | undefined;
  const remoteHost = {
    gateway: (): RemoteGateway | undefined => currentRemoteGateway,
    listener: (): PrivateListener | undefined => startupRemoteListener,
    /** Called once the startup enable has bound: the listener the host reports. */
    recordStartupListener: (): void => {
      startupRemoteListener = currentRemoteGateway?.listener();
    },
  };
  const listenerCertificates = createSelfMadeListenerCertificateStore({
    dataDirectory: providerDataDirectory,
    tlsFiles: options.listenerTlsFiles,
  });
  const privateListenerController = createPrivateListenerLifecycleController({
    hostId: () => String(resolveRemoteGatewayServices().hostId),
    readAddresses: () =>
      privateListenerAddresses((options.listenerNetworkInterfaces ?? networkInterfaces)()),
    allowKeyActivation: () =>
      !hubService.status().enabled && spokeLinkService.status().membership !== "member",
    createGateway: (config) => {
      const services = resolveRemoteGatewayServices();
      const phonePushStatus: NonNullable<Parameters<typeof createRemoteGateway>[0]["pushStatus"]> =
        pushSenderService.audience.mode === "on"
          ? (services.pushStatus ?? (() => computerPush.status()))
          : (deviceId) => pushSenderService.pushStatusForPhone(false, deviceId);
      const gateway = createRemoteGateway({
        ...services,
        ownerDeviceActsAsPerson: deps.personDevices.ownerDeviceActsAsPerson,
        refusesDevice: groupWithdrawal.refuses,
        listenerKeyTransition: () => listenerCertificates.transition(),
        refreshRoutes: () => privateListenerController.refreshRoutes(),
        productDispatch: services.productDispatch ?? authenticatedProductDispatch,
        hubLink:
          services.hubLink ??
          (async (request, facts) =>
            (await hubLinkRoutes(request, facts)) ??
            (await movesTransport.route(request, personalMoves)) ??
            (await directWake.route(request, facts)) ??
            (await computerPush.route(request, facts)) ??
            (await directSetup(
              request,
              facts,
              directLinks,
              provisionService,
              spokeProvisionService,
            )) ??
            (await directSignIn(request, facts, directLinks, signInService, spokeSignInService)) ??
            (await sharedPullRequests.route(request)) ??
            (await peerThreadsRoutes(request)) ??
            (await personMemorySync.route(request, facts)) ??
            (await peerCredentialRoutes(request)) ??
            hubOwnerRoutes(request)),
        pushAudience: pushSenderService.audience,
        pushStatus: phonePushStatus,
        pushThreadRoute: (id) => deps.threadNotifications.threadMode(id),
        sendPushTest:
          services.sendPushTest ??
          (({ hostId, deviceId }) =>
            deps.threadNotifications.sendTest({ hostId: String(hostId), deviceId })),
        onBeforeClearLiveStatus:
          services.onBeforeClearLiveStatus ??
          ((input) => deps.liveStatusNotifications?.endDeviceBestEffort(input)),
        onPushTokenPreferencesChanged:
          services.onPushTokenPreferencesChanged ??
          ((input) => deps.liveStatusNotifications?.refreshDevice({ ...input, forceRedraw: true })),
        onLiveStatusTokenChanged:
          services.onLiveStatusTokenChanged ??
          ((input) => deps.liveStatusNotifications?.refreshDevice({ ...input, forceRedraw: true })),
        // Starts by push where this host can; otherwise says whether it can
        // at least update the card the phone starts itself. Through a service
        // it does neither before the person has turned notifications on.
        resolveLiveStatusDelivery: async ({ hostId, deviceId, platform }) => {
          const starts = await deps.liveStatusNotifications?.prepareStartByPush({
            hostId: String(hostId),
            deviceId,
          });
          if (starts === true) return "starts";
          if (
            deps.liveStatusNotifications?.waitsForPerson({ hostId: String(hostId), deviceId }) ===
            true
          ) {
            return "none";
          }
          const status = await phonePushStatus(deviceId).catch(() => undefined);
          return status?.status === "available" &&
            (status.platforms === undefined || status.platforms[platform])
            ? "updates"
            : "none";
        },
        onLiveStatusActivityTokenDropped: (input) =>
          deps.liveStatusNotifications?.endPhoneStartedActivity({
            ...input,
            hostId: String(input.hostId),
          }),
        hubWebOrigin: services.hubWebOrigin ?? (() => spokeLinkService.hubWebOrigin()),
        spokeWebOrigins:
          services.spokeWebOrigins ??
          (() =>
            (hubService.status().roster?.roster.members ?? []).flatMap((member) => {
              const webOrigin = rosterMemberWebOrigin(member);
              return webOrigin === undefined ? [] : [webOrigin];
            })),
        remoteServerGrants: services.remoteServerGrants ?? remoteServerGrantGatewayPort,
        remotePortForwards: services.remotePortForwards ?? remotePortForwards,
        agentAccess: async (request, facts, pauseSignal) =>
          (await agentOAuthRoutes(request, facts)) ??
          agentAccessListenerRoutes(request, facts, pauseSignal),
        relayAddressFor:
          services.relayAddressFor ??
          ((deviceId) => relaysBound?.spoke.relayAddressFor(deviceId) ?? { status: "unavailable" }),
        serve: options.remoteServe ?? serve,
        config,
      });
      currentRemoteGateway = gateway;
      // Guest devices a left hub could not revoke while no gateway existed.
      spokeLinkService.settlePendingRevocations();
      return gateway;
    },
    selfMadeCertificate: listenerCertificates,
  });
  // The hub role and this host's hub membership. The private listener is where
  // members reach each other; the routes below are the loopback administration
  // of both and the signed member-to-member routes the gateway serves.
  let hostIdentity: PrivateListenerHostIdentity | undefined;
  const resolveHubIdentity = (): PrivateListenerHostIdentity => {
    hostIdentity ??= resolvePrivateListenerHostIdentity({
      identityFiles: options.serverIdentityFiles,
      connection: persistence.connection,
      dataDirectory: providerDataDirectory,
    });
    return hostIdentity;
  };
  const hubStateStore = createHubStateStore(
    providerDataDirectory,
    options.authorityStateFiles?.hub,
  );
  const hubTransport = createPinnedHubTransport();
  const pairedDeviceAlerts = new PairedDeviceAlerts({
    state: hubStateStore,
    journal: persistence.journal,
    connection: persistence.connection,
    hostId: () => String(resolveHubIdentity().hostId),
    localActorId: OCTANT_LOCAL_ACTOR_ID,
    uuid: randomUUID,
    now: Date.now,
  });
  // Before any listener opens or a service below reads the state: a computer
  // still in a group from before groups were removed ends it here.
  const groupWithdrawal = endLeftoverGroup({
    state: hubStateStore,
    connection: persistence.connection,
    journal: persistence.journal,
    dataDirectory: providerDataDirectory,
    pushTokens: pushNotificationTokenStore,
    dropAlert: (deviceId) => void pairedDeviceAlerts.dropDevice(deviceId),
    hostId: () => String(resolveHubIdentity().hostId),
    actorId: OCTANT_LOCAL_ACTOR_ID,
    uuid: randomUUID,
    now: Date.now,
  });
  // A device this host paired, or a member's window it admitted as the hub:
  // every device connected here is told, and every phone paired here pushed.
  const alertNewDevice = (device: PairedDevice): void => {
    const alert = pairedDeviceAlerts.raise(device);
    deps.threadNotifications.notifyDeviceJoined({
      alertId: String(alert.alertId),
      deviceName: alert.name,
      joined: "host",
      newDeviceId: alert.deviceId,
    });
  };
  // A spoke or stand-in join first approves a pairing ticket (which raises a
  // direct-pairing alert and pushes phones), then immediately promotes that
  // device to a hub-member alert. Tracking cleared devices keeps one alert and
  // one phone push per joining computer while preserving direct-pairing alerts.
  const promotedJoinDevices = new Set<string>();
  const promoteJoinedDeviceAlert = (deviceId: string): void => {
    if (pairedDeviceAlerts.dropDevice(deviceId)) promotedJoinDevices.add(deviceId);
  };
  let ownerBrowserAuthorityChanged: (() => void) | undefined;
  const writeHubMembership = createHubMembershipJournal({
    journal: persistence.journal,
    connection: persistence.connection,
    hostId: () => String(resolveHubIdentity().hostId),
    localActorId: OCTANT_LOCAL_ACTOR_ID,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
  });
  const recordHubMembership = (change: Parameters<typeof writeHubMembership>[0]): void => {
    try {
      writeHubMembership(change);
    } finally {
      ownerBrowserAuthorityChanged?.();
    }
    // A hub or spoke raised an alert for a newly added member; every phone
    // paired here hears of it, except when the direct-pairing step of the same
    // join already pushed that device.
    if (change.change === "new-member-alerted") {
      const promotedDeviceId =
        change.actingPrincipal.kind === "remote-device"
          ? String(change.actingPrincipal.deviceId)
          : undefined;
      const alreadyPushed =
        promotedDeviceId !== undefined && promotedJoinDevices.delete(promotedDeviceId);
      if (!alreadyPushed) {
        const hubStatus = hubService.status();
        const spokeStatus = spokeLinkService.status();
        const alerts = hubStatus.enabled
          ? hubStatus.alerts
          : spokeStatus.membership === "member"
            ? spokeStatus.alerts
            : [];
        const alert = alerts.find((entry) => String(entry.memberId) === String(change.memberId));
        if (alert !== undefined) {
          deps.threadNotifications.notifyDeviceJoined({
            alertId: String(alert.alertId),
            deviceName: alert.name,
            joined: "hub",
            ...(promotedDeviceId === undefined ? {} : { newDeviceId: promotedDeviceId }),
          });
        }
      }
    }
  };
  const hubPairing = (): HubPairingPort | undefined => {
    const gateway = currentRemoteGateway;
    const administration = gateway?.localDeviceAdministration();
    if (gateway === undefined || administration === undefined) return undefined;
    return {
      createTicket: (sourceClass) => {
        const ticket = administration.createPairingTicket({ sourceClass });
        return {
          ticketId: String(ticket.ticketId),
          ticketProof: ticket.ticketProof,
          expiresAt: ticket.expiresAt,
        };
      },
      approvedDeviceFor: (ticket) => gateway.approvedPairingDevice(ticket),
      revokeDevice: (deviceId) => {
        administration.revokeDevice({ deviceId });
      },
      deviceKeyFingerprint: (deviceId) => gateway.pairedDeviceKeyFingerprint(deviceId),
      deviceActive: (deviceId) => deviceIsActive(administration, deviceId),
      admitIntroducedDevice: (input) => gateway.admitIntroducedDevice(input),
      deviceLifecycle: (deviceId, now) =>
        deviceLifecycleAt(administration.listDevices(), deviceId, now),
      deviceOrigin: (deviceId) =>
        administration.listDevices().find((device) => device.deviceId === deviceId)?.origin,
      endOwnerSessions: (deviceIds) => {
        gateway.endDeviceSessions(deviceIds, HUB_OWNER_STANDING_ENDED_REASON);
      },
    };
  };
  const hubService = new HubService({
    usageLinks: () => directLinks,
    state: hubStateStore,
    rosterKey: createRosterSigningKeyStore(providerDataDirectory, options.rosterSigningKeyFile),
    identity: resolveHubIdentity,
    listener: () => privateListenerController.status(),
    pairing: hubPairing,
    transport: hubTransport,
    record: recordHubMembership,
    onWindowAdmitted: alertNewDevice,
    onMemberJoinedDevice: promoteJoinedDeviceAlert,
    now: Date.now,
  });
  // Verify the installed listener independently of any client pairings.
  const headlessFeed = headlessBuildFeedFor({
    environment: process.env,
    chosenRing: () => persistence.readShellSettings()?.settings.releaseRing,
    version,
  });
  const headlessBuilds = createHeadlessBuilds({
    folder: join(providerDataDirectory, "headless-builds"),
    ...(headlessFeed === undefined ? {} : { feed: headlessFeed }),
  });
  const memberServerWork = new MemberServerWork();
  // `deps.serverConnection` already wraps `octant-key` servers with
  // `keptKeyServerConnection`, never falling back to the person's agent.
  const memberInstalls = new MemberInstallService({
    servers: () => deps.shieldServerStore.servers(),
    connection: deps.serverConnection,
    builds: headlessBuilds,
    work: memberServerWork,
    identify: (input) =>
      identifyInstalledComputer({
        ...input,
        transport: hubTransport,
        now: Date.now,
        protocolVersion: REMOTE_ACCESS_PROTOCOL_VERSION,
      }),
    journal: deps.shieldServerStore,
    uuid: randomUUID,
    now: Date.now,
  });
  // Older installs may still need to leave the group when removed.
  const rosterLists = (memberId: HubMemberId): boolean =>
    hubStateStore
      .load()
      .hub?.roster?.roster.members.some(
        (member) => String(member.memberId) === String(memberId),
      ) === true;
  const memberUpkeep = new MemberUpkeepService({
    verifyDirect: async (listener, output, version) => {
      const saved = listener.direct;
      if (!saved) return false;
      const actual = await identifyInstalledComputer({
        address: listener.address,
        port: listener.port,
        output,
        version,
        transport: hubTransport,
        now: Date.now,
        protocolVersion: REMOTE_ACCESS_PROTOCOL_VERSION,
      });
      return (
        actual?.hostId === saved.hostId &&
        actual.fingerprint === saved.fingerprint &&
        actual.pin === saved.pin
      );
    },
    servers: () => deps.shieldServerStore.servers(),
    connection: deps.serverConnection,
    builds: headlessBuilds,
    hub: {
      listed: (listener) => rosterListsListener(hubStateStore, listener),
      hellosFrom: (listener) => hubMemberAt(hubStateStore, listener) !== undefined,
      readHello: async (listener) => {
        const member = listener.direct
          ? {
              memberId: listener.direct.hostId,
              origin: remoteListenerOrigin(listener.address, listener.port),
              pin: listener.direct.pin,
              identityKeyFingerprint: listener.direct.fingerprint,
            }
          : hubMemberAt(hubStateStore, listener);
        return member === undefined
          ? { status: "unreachable" }
          : await readMemberHello({ member, transport: hubTransport, now: Date.now });
      },
      roleOn: () => hubStateStore.load().hub?.enabled === true,
      listsMember: (memberId) => rosterLists(memberId),
      removeMember: async (memberId, actor) => {
        if (!rosterLists(memberId)) return "not-listed";
        const removed = await hubService.removeMember(
          { memberId: String(memberId) },
          actor.kind === "remote-device"
            ? { kind: "remote-device", deviceId: actor.deviceId }
            : { kind: "local-window" },
        );
        return removed.status === "removed" ? "removed" : "refused";
      },
    },
    journal: deps.shieldServerStore,
    work: memberServerWork,
    protocolVersion: REMOTE_ACCESS_PROTOCOL_VERSION,
    uuid: randomUUID,
    now: Date.now,
  });
  const sshHostSessions = new SshHostSessionService({
    hasInterruptedAdoption: (...args) => memberInstalls.hasInterruptedAdoption(...args),
    servers: () => deps.shieldServerStore.servers(),
    controllerPort: options.port,
    ...(options.allowedRendererHttpOrigin === undefined
      ? {}
      : { allowedRendererHttpOrigin: options.allowedRendererHttpOrigin }),
    connection: deps.serverConnection,
    builds: headlessBuilds,
    keys: deps.serverSshKeys,
    work: memberServerWork,
    uuid: randomUUID,
    now: Date.now,
  });
  const memberInstallRoutes = createMemberInstallRouteHandler({
    windowAuthorityStore,
    ...(options.allowedRendererHttpOrigin === undefined
      ? {}
      : { allowedRendererHttpOrigin: options.allowedRendererHttpOrigin }),
    service: memberInstalls,
    upkeep: memberUpkeep,
    sshSessions: sshHostSessions,
  });
  // Read every half minute; a new level shows only once it has held.
  const memberLoad = new MemberLoad({
    read: () => ({
      memoryPressure: hostMemoryGuard.report().pressure,
      liveTurns: deps.liveTurns.count(),
    }),
    now: Date.now,
  });
  scheduleBackgroundInterval(() => memberLoad.sample(), 30_000);
  const spokeLinkService = new SpokeLinkService({
    state: hubStateStore,
    identity: resolveHubIdentity,
    listener: () => privateListenerController.status(),
    transport: hubTransport,
    devices: () => {
      const gateway = currentRemoteGateway;
      const administration = gateway?.localDeviceAdministration();
      if (gateway === undefined || administration === undefined) return undefined;
      return {
        admitIntroducedDevice: (input) => gateway.admitIntroducedDevice(input),
        deviceLifecycle: (deviceId, now) =>
          deviceLifecycleAt(administration.listDevices(), deviceId, now),
        deviceOrigin: (deviceId) =>
          administration.listDevices().find((device) => device.deviceId === deviceId)?.origin,
        revokeDevice: (deviceId) => {
          administration.revokeDevice({ deviceId });
        },
        deviceActive: (deviceId) => deviceIsActive(administration, deviceId),
        endActSessions: (deviceIds) => {
          gateway.endDeviceSessions(deviceIds, HUB_ACT_WITHDRAWN_REASON);
        },
        deviceKeyFingerprint: (deviceId) => gateway.pairedDeviceKeyFingerprint(deviceId),
        endOwnerSessions: (deviceIds) => {
          gateway.endDeviceSessions(deviceIds, HUB_OWNER_STANDING_ENDED_REASON);
        },
      };
    },
    record: recordHubMembership,
    serverBuildVersion: version,
    // Placement advice: the load level the status read reports.
    placement: {
      load: () => memberLoad.level(),
    },
    now: Date.now,
  });
  // An earlier stand-in may still hold pending deliveries. Let it hand them
  // back without electing a new intermediary or following another member.
  let handBackPublic: (link: HubLinkState) => Promise<boolean> = async () => true;
  const failoverService = new FailoverService({
    state: hubStateStore,
    identity: resolveHubIdentity,
    listener: () => privateListenerController.status(),
    pairing: hubPairing,
    transport: hubTransport,
    spoke: spokeLinkService,
    record: recordHubMembership,
    onMemberJoinedDevice: promoteJoinedDeviceAlert,
    now: Date.now,
    noteHubWakeGeneration: (generation) => spokeWakeService.noteHubWakeGeneration(generation),
    // Bound below, once the webhook receipt exists; a step-down before then has nothing queued.
    handBackPublic: (link) => handBackPublic(link),
    onStandInFrozen: () => publicEntranceSlot.standInFrozen(),
  });
  scheduleBackgroundInterval(() => {
    if (failoverService.standingIn()) void failoverService.tick().catch(() => undefined);
  }, FAILOVER_LOOK_MS);
  // The wake service is off until the person turns it on in the hub's window; its
  // looks do nothing while it is off. A spoke reports only if its hub grant ticks Wake.
  const wakeOnLan = createUdpWakeOnLanPort();
  const routineTimes = () =>
    persistence.automationProjection.listDefinitions().map((definition) => ({
      id: String(definition.id),
      enabled: definition.lifecycle === "enabled",
      nextDueAt: definition.nextDueAt,
    }));
  const wakeService = new WakeService({
    state: hubStateStore,
    identity: resolveHubIdentity,
    transport: hubTransport,
    wakeOnLan,
    record: recordHubMembership,
    now: Date.now,
  });
  scheduleBackgroundInterval(() => void wakeService.tick().catch(() => undefined), WAKE_LOOK_MS);
  const spokeWakeService = new SpokeWakeService({
    state: hubStateStore,
    identity: resolveHubIdentity,
    transport: hubTransport,
    spoke: spokeLinkService,
    // Only whether a routine is enabled and when it is next due leaves the automation projection.
    routines: routineTimes,
    scheduler: automationScheduler,
    hubUnreachable: () => failoverService.hubUnreachable(),
    record: recordHubMembership,
    now: Date.now,
  });
  scheduleBackgroundInterval(
    () => void spokeWakeService.tick().catch(() => undefined),
    WAKE_REPORT_MS,
  );
  // The push sender is off until the person turns it on in the hub's window. A
  // spoke whose hub grant ticks Push hands checked v2 messages to the hub; the
  // hub re-checks every free-text field and sends directly to Apple and Google
  // using its own credentials.
  const pushService = new PushService({
    state: hubStateStore,
    identity: resolveHubIdentity,
    transport: hubTransport,
    direct: {
      enabled: () => pushSenderService.allowsForwarding(),
      sender: directPushSender,
    },
    readHeldSecrets: () => heldSecretValues.read(),
    record: recordHubMembership,
    now: Date.now,
  });
  scheduleBackgroundInterval(() => void pushService.tick().catch(() => undefined), PUSH_LOOK_MS);
  const spokePushService = new SpokePushService({
    state: hubStateStore,
    identity: resolveHubIdentity,
    transport: hubTransport,
    spoke: spokeLinkService,
    hubUnreachable: () => failoverService.hubUnreachable(),
    record: recordHubMembership,
    now: Date.now,
  });
  // Provisioning is off until the person turns it on in the hub's window, and a spoke
  // holds an offer only if its hub grant ticks Provision. Each kind applies through the
  // service the person would use themselves; a routine is built here from the Project
  // the person names, through the Automation command service, and left paused.
  const agentProfileService = new AgentProfileService({
    persistence,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
  });
  const provisionService = new ProvisionService({
    links: () => directLinks,
    state: hubStateStore,
    identity: resolveHubIdentity,
    transport: hubTransport,
    record: recordHubMembership,
    now: Date.now,
  });
  const spokeProvisionService = new SpokeProvisionService({
    links: () => directLinks,
    state: hubStateStore,
    identity: resolveHubIdentity,
    transport: hubTransport,
    spoke: spokeLinkService,
    ports: createProvisionHostPorts({
      shell: {
        currentRing: () => persistence.readShellSettings()?.settings.releaseRing,
        setReleaseRing: (ring) => shellService.setReleaseRing(ring),
      },
      profiles: agentProfileService,
      providers: providerService,
      userScopeRef: OCTANT_LOCAL_ACTOR_ID,
      uuid: randomUUID,
      verifyUpdateSignature: createReleaseFeedVerifier().verify,
      routine: {
        hostId: String(LOCAL_HOST_ID),
        actorId: OCTANT_LOCAL_ACTOR_ID,
        authorScopeId: ROUTINE_HOST_SCOPE_ID,
        workProject: (projectId) => {
          const project = persistence
            .readProjects()
            .find((candidate) => String(candidate.id) === projectId);
          if (project?.type !== THREAD_ROUTE.folder || project.lifecycle !== "active")
            return undefined;
          const bindingRevisionId = project.bindingHistory.at(-1)?.revisionId;
          if (bindingRevisionId === undefined) return undefined;
          return {
            projectId: String(project.id),
            name: project.name,
            projectVersion: project.version,
            bindingRevisionId: String(bindingRevisionId),
          };
        },
        profiles: () => agentProfileService.list(),
        workModel: () => {
          const settings = folderThreadProjection.settings();
          return settings?.defaultProviderInstanceId === undefined ||
            settings.defaultModelId === undefined
            ? undefined
            : {
                instanceId: String(settings.defaultProviderInstanceId),
                modelId: String(settings.defaultModelId),
              };
        },
        automations: automationCommandService,
        clock: () => new Date().toISOString(),
      },
    }),
    record: recordHubMembership,
    now: Date.now,
  });
  // Hub-started sign-in: the hub only relays a question and keeps the outcome word. A spoke
  // holds it only if its hub grant ticks Sign-in, starts nothing until its person accepts,
  // and reads only whether the provider's own app is signed in.
  const signInService = new SignInService({
    links: () => directLinks,
    state: hubStateStore,
    identity: resolveHubIdentity,
    transport: hubTransport,
    record: recordHubMembership,
    now: Date.now,
  });
  const spokeSignInService = new SpokeSignInService({
    links: () => directLinks,
    state: hubStateStore,
    identity: resolveHubIdentity,
    transport: hubTransport,
    spoke: spokeLinkService,
    ports: createSignInHostPorts({ providers: providerService }),
    record: recordHubMembership,
    now: Date.now,
  });
  scheduleBackgroundInterval(
    () => void spokeSignInService.tick().catch(() => undefined),
    SIGN_IN_LOOK_MS,
  );
  // The Tailscale certificate the private listener serves is also the one the
  // public entrance serves a front on another machine; it stays in memory only.
  const listenerCertificateSink = createListenerCertificateSink(privateListenerController);
  let tailnetTls:
    | { readonly cert: string; readonly key: string; readonly name: string }
    | undefined;
  const tailscaleCertificate = new TailscaleCertificateService({
    setting: createTailscaleCertificateSetting(
      providerDataDirectory,
      options.authorityStateFiles?.certificate,
    ),
    daemon: createTailscaleCliDaemon({
      dataDirectory: providerDataDirectory,
      exec: execTailscale,
      platform: process.platform,
    }),
    sink: {
      ...listenerCertificateSink,
      install: async (input) => {
        const installed = await listenerCertificateSink.install(input);
        if (installed.status === "installed") {
          tailnetTls = {
            cert: input.certificatePem,
            key: input.privateKeyPem,
            name: input.domain,
          };
        }
        return installed;
      },
      remove: async () => {
        const removed = await listenerCertificateSink.remove();
        if (removed.status === "removed") tailnetTls = undefined;
        return removed;
      },
    },
    listener: () => privateListenerController.status(),
    now: Date.now,
  });
  // Renewal is checked once a day. The service does nothing while the
  // certificate is off, and renews only inside the window the domain policy sets.
  // The listener serves the certificate from memory only, so a host that just
  // started asks once soon, after the listener had time to come up.
  const checkCertificate = () => void tailscaleCertificate.renewIfDue().catch(() => undefined);
  scheduleBackgroundInterval(checkCertificate, CERTIFICATE_CHECK_MS);
  scheduleBackgroundTimeout(checkCertificate, STARTUP_CERTIFICATE_CHECK_MS);
  // One unlock service answers both the owner route's challenges and a paired
  // client's merge, so a challenge issued there is the one the merge consumes.
  const ownerUnlock = new OwnerUnlockService({
    now: Date.now,
    hostMemberId: () => hubService.hubMemberId(),
  });
  const pairedMergeUnlock = new PairedMergeUnlockService({
    state: hubStateStore,
    hub: hubService,
    spoke: spokeLinkService,
    unlock: ownerUnlock,
    record: recordHubMembership,
  });
  pairedMergeUnlockSlot.bind(pairedMergeUnlock);
  hubActScopeSlot.bind(hubActScopeFromHost({ hub: hubService, spoke: spokeLinkService }));
  // A device is tied to one member on one side: a member's window on the hub,
  // a guest on a spoke. Either side's own owner list can make it the person.
  deps.personDevices.honorOwnerDevices(
    (deviceId) =>
      hubService.ownerDeviceActsAsPerson(deviceId) ||
      spokeLinkService.ownerDeviceActsAsPerson(deviceId),
  );
  const ownerApprovalAnswerUnlock = new OwnerApprovalAnswerUnlock({
    state: hubStateStore,
    record: recordHubMembership,
  });
  const newDeviceAlertRoutes = createNewDeviceAlertRouteHandler({
    memberAlerts: () => {
      const hubStatus = hubService.status();
      if (hubStatus.enabled) return hubStatus.alerts;
      const status = spokeLinkService.status();
      return status.membership === "member" ? status.alerts : [];
    },
    pairedAlerts: () => pairedDeviceAlerts.list(),
    dismissPaired: (alertId, actor) => pairedDeviceAlerts.dismiss(alertId, actor),
    windowAuthorityStore,
  });
  const hubUsageRoutes = createHubUsageRouteHandler({
    readMembersUsage: () => hubService.readMembersUsage(),
    windowAuthorityStore,
  });
  const publicAccess = publicServiceAccess(
    hubStateStore,
    resolveHubIdentity,
    (item) => spokeLinkService.hubMayUse(item).status === "allowed",
  );
  const servesPublicNow = publicAccess.serving;
  const standbyGranted = () => spokeLinkService.hubMayUse("standby").status === "allowed";
  const hubWebhooks = new HubWebhookService({
    state: hubStateStore,
    identity: resolveHubIdentity,
    hubMemberId: () => hubService.hubMemberId(),
    serving: servesPublicNow,
    send: (spokeMemberId, envelope) =>
      sendWebhookDelivery(
        {
          state: hubStateStore,
          identity: resolveHubIdentity,
          transport: hubTransport,
          now: Date.now,
          own: () => ownPublic(),
          selfMemberId: () => hubService.hubMemberId(),
        },
        spokeMemberId,
        envelope,
      ),
    wake: async (spokeMemberId) => void (await wakeService.wakeForDelivery(spokeMemberId)),
    // The roster this host serves from: a standby standing in reads the one
    // it holds as a member, not a roster left from a time it was the hub.
    members: () => servingRosterMemberIds(hubStateStore.load()),
    servesOwnEndpoints: () => servesOwnPublicEndpoints(hubStateStore.load()),
    record: recordHubMembership,
    now: Date.now,
  });
  // Every supported runtime keeps a number's text; one that does not still
  // reads deliveries, with plain numbers, so say it once rather than per delivery.
  if (!webhookNumbersKeepSenderText())
    console.warn(
      "This runtime cannot keep a webhook number's exact text; ids past 2^53 lose their last digits in conditions, keys and placeholders.",
    );
  const spokeWebhooks = new SpokeWebhookService({
    state: hubStateStore,
    publicGranted: publicAccess.endpoints,
    remoteAccessPaused: () => readRemoteAccessPaused(persistence.connection),
    hub: spokeWebhookHubPort({
      state: hubStateStore,
      identity: resolveHubIdentity,
      transport: hubTransport,
      now: Date.now,
      own: () => ownPublic(),
      standbyGranted,
    }),
    record: recordHubMembership,
    now: Date.now,
    bodies: webhookBodyFiles(providerDataDirectory),
  });
  webhookEventSourceSlot.bind(spokeWebhooks.eventSources());
  webhookEndpointSlot.bind({
    view: () => spokeWebhooks.view(),
    create: (input) => spokeWebhooks.create(input),
    setSecret: (endpointId, secret, asked) => spokeWebhooks.setSecret(endpointId, secret, asked),
    remove: (endpointId) => spokeWebhooks.remove(endpointId),
    endpointIds: (endpointId) => spokeWebhooks.endpointIds(endpointId),
    deliveryLog: (endpointId) => spokeWebhooks.deliveryLog(endpointId),
    deliveryDetail: (endpointId, deliveryId) =>
      spokeWebhooks.deliveryDetail(endpointId, deliveryId),
    leftOutReasons: (input) => spokeWebhooks.leftOutReasons(input),
    publicOrigin: () =>
      hubService.status().enabled || publicAccess.local()
        ? hubPublicOrigin(
            hubStateStore.load(),
            hubService.hubMemberId(),
            publicEntrance.funnelName(),
          )
        : undefined,
  });
  // Read-only visitor links: the spoke that owns a thread signs each link and
  // decides every fetch; the acting hub checks the grant and the browser's
  // proof, then asks the spoke.
  const spokeVisitors = new SpokeVisitorService({
    state: hubStateStore,
    publicGranted: publicAccess.visitors,
    remoteAccessPaused: () => readRemoteAccessPaused(persistence.connection),
    hub: spokeVisitorHubPort({
      state: hubStateStore,
      identity: resolveHubIdentity,
      transport: hubTransport,
      now: Date.now,
      own: () => ownPublic(),
      standbyGranted,
    }),
    signing: () => {
      const identity = resolveHubIdentity();
      return {
        memberId: publicAccess.signer(),
        publicKey: identity.signing.hostPublicKey,
        sign: (payload) => identity.signing.signHostPayload(payload),
      };
    },
    source: visitorThreadSource(
      () => persistence.connection,
      (threadId) =>
        deps.checkoutThreadService instanceof CheckoutThreadService
          ? deps.checkoutThreadService.threadActivity(threadId)
          : {},
      {
        thread: (threadId) => deps.folderThreadProjection.read(threadId),
        turns: (threadId) => deps.folderTurnProjection.listForThread(threadId),
        liveReplyText: (requestId) => folderTurnService.liveReplyText(requestId),
        activity: (threadId) => deps.observeFolderThreadRuntime(threadId),
      },
    ),
    record: recordHubMembership,
    now: Date.now,
  });
  const ownPublic = () => ({
    webhooks: hubWebhooks,
    visitors: hubVisitors,
    spokeWebhooks,
    spokeVisitors,
    relay: hubRelay,
    spokeRelay,
  });
  const hubVisitors = new HubVisitorService({
    state: hubStateStore,
    serving: servesPublicNow,
    standingIn: () => !publicAccess.local() && !hubService.status().enabled && servesPublicNow(),
    remoteAccessPaused: () => readRemoteAccessPaused(persistence.connection),
    hubMemberId: () => hubService.hubMemberId(),
    rosterFingerprintFor: publicAccess.fingerprint,
    ask: (spokeMemberId, request) =>
      askVisitorSpoke(
        {
          state: hubStateStore,
          identity: resolveHubIdentity,
          transport: hubTransport,
          now: Date.now,
          own: () => ownPublic(),
          selfMemberId: () => hubService.hubMemberId(),
        },
        spokeMemberId,
        request,
      ),
    viewer: visitorViewer(),
    publicOrigin: () =>
      hubService.status().enabled || publicAccess.local()
        ? hubPublicOrigin(
            hubStateStore.load(),
            hubService.hubMemberId(),
            publicEntrance.funnelName(),
          )
        : undefined,
    record: recordHubMembership,
    now: Date.now,
  });
  // The device relay (decision H36): only the acting hub (or a standing-in
  // standby whose person chose to serve) admits devices, by the keys each host
  // listed, and every host serves a tunnel as its own listener.
  const hubRelay = new HubRelayService({
    state: hubStateStore,
    serving: servesPublicNow,
    standingIn: () => !publicAccess.local() && !hubService.status().enabled && servesPublicNow(),
    members: () => servingRosterMemberIds(hubStateStore.load()),
    hubMemberId: () =>
      hubService.status().enabled
        ? hubService.hubMemberId()
        : String(hubStateStore.load().link?.hubMemberId ?? hubService.hubMemberId()),
    openTunnel: (targetMemberId, fingerprint) =>
      openRelayTunnel(
        {
          state: hubStateStore,
          identity: resolveHubIdentity,
          transport: hubTransport,
          now: Date.now,
          own: () => ownPublic(),
          selfMemberId: () => hubService.hubMemberId(),
        },
        targetMemberId,
        fingerprint,
      ),
    record: recordHubMembership,
    address: () =>
      hubService.status().enabled || publicAccess.local()
        ? hubRelayAddress(
            hubStateStore.load(),
            hubService.hubMemberId(),
            publicEntrance.funnelName(),
          )
        : undefined,
  });
  const spokeRelay = new SpokeRelayService({
    state: hubStateStore,
    // A spoke the hub removed keeps its grant on disk, but nothing relays to it
    // any more, so its own sweep ends the tunnels it still holds.
    relayGranted: () => hubStateStore.load().link?.removed !== true && publicAccess.relay(),
    hub: spokeRelayHubPort({
      state: hubStateStore,
      identity: resolveHubIdentity,
      transport: hubTransport,
      now: Date.now,
      own: () => ownPublic(),
      standbyGranted,
    }),
    devices: () =>
      (currentRemoteGateway?.localDeviceAdministration()?.listDevices() ?? []).map((device) => ({
        deviceId: String(device.deviceId),
        fingerprint: device.deviceKeyFingerprint,
        active: device.state === "active",
      })),
    paused: () => readRemoteAccessPaused(persistence.connection),
    serve: (socket, facts) =>
      currentRemoteGateway?.listener()?.serveRelayed(socket, facts) ?? false,
    record: recordHubMembership,
  });
  const privateListenerSetting = createPrivateListenerSetting(providerDataDirectory);
  const connect = new ConnectHostService({
    state: createConnectStateStore(providerDataDirectory),
    keys:
      options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
        ? undefined
        : makeConnectKeyBrokerClient({
            url: options.credentialBrokerUrl,
            token: options.credentialBrokerToken,
          }),
    computer: () => {
      const { hostId, signing } = resolveHubIdentity();
      return {
        hostId,
        identityFingerprint: signing.hostKeyFingerprint,
        publicKey: signing.hostPublicKey,
        sign: (payload) => signing.signHostPayload(payload),
      };
    },
    displayName: hostname,
    library: deps.connectLibrary,
    platform:
      process.platform === "darwin" ? "macos" : process.platform === "win32" ? "windows" : "linux",
    devices: {
      list: () =>
        (currentRemoteGateway?.localDeviceAdministration()?.listDevices() ?? []).map((device) => ({
          deviceId: String(device.deviceId),
          label: device.deviceLabel,
          fingerprint: device.deviceKeyFingerprint,
          origin: device.origin,
          state: device.revokedReason === "self-revoked" ? "left" : device.state,
        })),
      accessLevel: (deviceId) => readDeviceAccessLevel(persistence.connection, deviceId),
      admit: ({ accessLevel, label, publicKeyPem }) => {
        const gateway = currentRemoteGateway;
        if (gateway === undefined) throw new Error("Remote access is off.");
        const { deviceId } = gateway.admitIntroducedDevice({
          devicePublicKey: publicKeyPem,
          deviceLabel: label,
          origin: gateway.facts().origin,
          sourceClass: "lan-private",
          by: "connect-accepted",
          accessLevel,
        });
        return String(deviceId);
      },
      announce: (deviceId) => {
        const device = currentRemoteGateway
          ?.localDeviceAdministration()
          ?.listDevices()
          .find((listed) => String(listed.deviceId) === deviceId);
        if (device === undefined) return;
        alertNewDevice({
          deviceId,
          name: device.deviceLabel,
          deviceKeyFingerprint: device.deviceKeyFingerprint,
        });
      },
      revoke: (deviceId) => {
        currentRemoteGateway?.localDeviceAdministration()?.revokeDevice({ deviceId });
      },
    },
    listener: connectListener({
      controller: privateListenerController,
      setting: privateListenerSetting,
      name: () => resolveHubIdentity().displayName,
      addresses: () =>
        privateListenerAddresses((options.listenerNetworkInterfaces ?? networkInterfaces)()),
    }),
    remoteAccess: () =>
      currentRemoteGateway?.listener() === undefined
        ? "off"
        : readRemoteAccessPaused(persistence.connection)
          ? "paused"
          : "on",
    serve: (socket, facts) =>
      currentRemoteGateway?.listener()?.serveRelayed(socket, facts) ?? false,
    threadSettings: {
      read: () =>
        connectThreadSettingsOf(
          persistence.readShellSettings()?.settings ?? defaultShellSettings(),
        ),
      write: (settings) => shellService.setThreadSettings(settings),
    },
    profile: {
      read: () => (persistence.readShellSettings()?.settings ?? defaultShellSettings()).userProfile,
      write: (profile) => {
        if (!avatarIsItsDeclaredImage(profile)) return false;
        shellService.setUserProfile(profile);
        return true;
      },
    },
  });
  connectSlot.current = connect;
  canvasSharePasses.current = {
    passFor: (link) =>
      connect.sharePassFor({ serviceUrl: link.serviceUrl, shareId: String(link.shareId) }),
    mostDays: (serviceUrl) => connect.mostLinkDays(serviceUrl),
  };
  shellService.onSettingsReplaced(({ previous, settings }) =>
    sameConnectProfile(previous.userProfile, settings.userProfile)
      ? undefined
      : () => connect.profileChanged(),
  );
  shellService.onSettingsReplaced((change) => () => connect.threadSettingsChanged(change));
  scheduleBackgroundTimeout(() => connect.start(), 0);
  scheduleBackgroundInterval(() => void connect.look().catch(() => undefined), WEBHOOK_LOOK_MS);
  backgroundStops.push(() => connect.stop());
  backgroundStops.push(() => deps.connectLibrary.stop());
  backgroundStops.push(() => deps.canvasEnclosures.close());
  const connectHostRoutes = createConnectHostRouteHandler({
    desktopBridgeSecret: options.desktopBridgeSecret,
    windowAuthorityStore,
    connect,
    library: deps.connectLibrary,
  });
  const forwardRelay = createForwardRelayToActingHub({
    state: hubStateStore,
    identity: resolveHubIdentity,
    now: Date.now,
    followingStandby: () => failoverService.status().followingStandby,
  });
  publicEntranceSlot.bindRelays({
    hub: hubRelay,
    spoke: spokeRelay,
    closeForwarded: () => forwardRelay.closeAll(),
  });
  scheduleBackgroundInterval(() => void spokeRelay.look().catch(() => undefined), WEBHOOK_LOOK_MS);
  scheduleBackgroundInterval(
    () => void spokeVisitors.look().catch(() => undefined),
    WEBHOOK_LOOK_MS,
  );
  scheduleBackgroundInterval(() => void hubWebhooks.tick().catch(() => undefined), WEBHOOK_LOOK_MS);
  // A standby the hub took out of the order keeps no copy of a spoke's sealed
  // secrets, visitor grants, or relay device fingerprints; the spokes can no
  // longer reach it to withdraw them.
  scheduleBackgroundInterval(() => {
    if (holdsPublicCopies({ hubEnabled: hubService.status().enabled, state: hubStateStore.load() }))
      return;
    hubWebhooks.forgetCopies();
    hubVisitors.forgetCopies();
    hubRelay.forgetCopies();
  }, WEBHOOK_LOOK_MS);
  scheduleBackgroundInterval(
    () => void spokeWebhooks.look().catch(() => undefined),
    WEBHOOK_LOOK_MS,
  );
  // Asked at most once a minute: the entrance looks every few seconds.
  let tailnetAddress: { readonly at: number; readonly address: string | undefined } | undefined;
  const publicEntrance = new PublicEntranceService({
    hostId: () => String(resolveHubIdentity().hostId),
    state: hubStateStore,
    exec: execTailscale,
    tailnet: async () => {
      if (tailnetAddress === undefined || Date.now() - tailnetAddress.at > 60_000) {
        tailnetAddress = {
          at: Date.now(),
          address: await readTailscaleAddress({ exec: execTailscale, platform: process.platform }),
        };
      }
      return { address: tailnetAddress.address, tls: tailnetTls };
    },
    platform: process.platform,
    record: recordHubMembership,
    remoteAccessPaused: () => readRemoteAccessPaused(persistence.connection),
    privateListenerPort: () => {
      const listener = privateListenerController.status();
      return listener.enabled && typeof listener.port === "number" ? listener.port : undefined;
    },
    role: () => {
      if (servesPublicNow()) return "hub";
      const link = hubStateStore.load().link;
      return link !== undefined && link.removed !== true ? "member" : "none";
    },
    handlers: () => {
      const relay = hubRelay.handler();
      return {
        webhook: hubWebhooks.handle,
        ...hubVisitors.handlers(),
        ...(relay === undefined ? {} : { relay }),
      };
    },
    forward: (envelope) =>
      forwardToActingHub({
        state: hubStateStore,
        identity: resolveHubIdentity,
        transport: hubTransport,
        envelope,
        now: Date.now(),
        followingStandby: failoverService.status().followingStandby,
      }),
    forwardRelay: forwardRelay.handle,
  });
  publicEntranceSlot.bind(publicEntrance);
  handBackPublic = (link) =>
    handBackPublicQueue({
      webhooks: hubWebhooks,
      link,
      identity: resolveHubIdentity(),
      transport: hubTransport,
      now: Date.now,
    });
  // The role and the pause are read on every request; this catches a hub role
  // turned off or a join that ended, and closes the listener itself.
  const reconcilePublicEntrance = () => {
    // Open relays end with the entrance, the hub role, or the relay switch,
    // not only new ones; the upgraded sockets are no longer the listener's.
    // All of it runs inside the look's promise: once the host stopped, the
    // entrance answers closed without reading the database, which a test
    // host has already shut (a synchronous status read here threw there).
    void publicEntrance
      .reconcile()
      .then((open) => {
        if (!open) {
          hubRelay.closeAll();
          forwardRelay.closeAll();
        }
        hubRelay.sweep();
        return publicEntrance.refreshFunnelName();
      })
      .catch(() => undefined);
  };
  scheduleBackgroundInterval(reconcilePublicEntrance, PUBLIC_ENTRANCE_LOOK_MS);
  scheduleBackgroundTimeout(reconcilePublicEntrance, 0);
  // Bound below, once the thread actions journal and the stop exist.
  let holdMemberThreadsToGrant: ((memberId: string) => Promise<void>) | undefined;
  const hubAdministrationRoutes = createHubAdministrationRouteHandler({
    peerGrantChanged: async (memberId) => await holdMemberThreadsToGrant?.(memberId),
    desktopBridgeSecret: options.desktopBridgeSecret,
    windowAuthorityStore,
    hub: hubService,
    spoke: spokeLinkService,
    pairedMergeUnlock,
    ownerApprovalAnswerUnlock,
    failover: failoverService,
    wake: wakeService,
    spokeWake: spokeWakeService,
    push: pushService,
    spokePush: spokePushService,
    provision: provisionService,
    spokeProvision: spokeProvisionService,
    signIn: signInService,
    spokeSignIn: spokeSignInService,
    certificate: tailscaleCertificate,
    publicEntrance,
    publicStandby: {
      set: (enabled, principal) =>
        setServeWhileStandingIn({
          state: hubStateStore,
          enabled,
          principal,
          record: recordHubMembership,
        }),
      standbyUrls: () => {
        const state = hubStateStore.load();
        return standbyPublicUrls(state.link, state.publicEntrance?.funnel?.port);
      },
    },
    webhooks: hubWebhooks,
    spokeWebhooks,
    visitors: hubVisitors,
    spokeVisitors,
    relay: hubRelay,
    spokeRelay,
    maxRequestBodySize: MAX_JSON_REQUEST_BODY_SIZE,
  });
  const hubLinkRoutes = createHubLinkRouteHandler({
    usageLinks: () => directLinks,
    hub: hubService,
    spoke: spokeLinkService,
    failover: failoverService,
    wake: wakeService,
    spokeWake: spokeWakeService,
    push: pushService,
    spokePush: spokePushService,
    provision: provisionService,
    spokeProvision: spokeProvisionService,
    signIn: signInService,
    spokeSignIn: spokeSignInService,
    readUsageLimits: () => deps.providerUsageLimitsService.snapshot(),
    readUsageProviders: () =>
      persistence.readProviderInstances().map((instance) => ({
        id: String(instance.id),
        displayName: instance.displayName,
        driverKind: instance.driverKind,
      })),
    publicEntrance,
    publicState: () => hubStateStore.load(),
    webhooks: hubWebhooks,
    spokeWebhooks,
    visitors: hubVisitors,
    spokeVisitors,
    relay: hubRelay,
    spokeRelay,
  });
  // A host with no credential broker has no sign-in to copy from or to.
  const ownerCredentialCopy = new OwnerCredentialCopyService({
    broker:
      credentialBroker === undefined || credentialResolver === undefined
        ? {
            read: async () => ({ status: "refused", kind: "unavailable" }),
            store: async () => ({ status: "refused", kind: "unavailable" }),
          }
        : createProviderCredentialCopyBroker({
            readProviderInstances: () => persistence.readProviderInstances(),
            credentials: {
              has: (id) => credentialResolver.has(id),
              set: (id, credential) => credentialResolver.set(id, credential),
              delete: (id) => credentialResolver.delete(id),
              readStored: (id) => credentialBroker.resolve(id),
            },
          }),
    identity: resolveHubIdentity,
    target: (memberId) => spokeLinkService.memberTarget(memberId),
    transport: hubTransport,
    authenticate: (request) => spokeLinkService.authenticatePeer(request),
    ownerIsCurrent: (ownerMemberId) => {
      const context = spokeLinkService.ownerContext();
      return (
        context !== undefined &&
        context.owners.some((owner) => String(owner.memberId) === ownerMemberId) &&
        !context.inactiveDeviceMemberIds.includes(ownerMemberId)
      );
    },
    record: recordHubMembership,
    now: Date.now,
  });
  const peerCredentialRoutes = createPeerCredentialRouteHandler({ copy: ownerCredentialCopy });
  const childRunsGoing = (threadId: string): ReadonlyArray<AgentRunId> =>
    agentRunOrchestration
      .parentSummary(decodeAgentRunParentThreadId(threadId))
      .filter((run) => isAgentRunActiveStatus(run.lifecycleStatus))
      .map((run) => run.runId);
  const childWorkGoing = (threadId: string): boolean => childRunsGoing(threadId).length > 0;
  const folderlessAttemptGoing = (attempt: { readonly outcome: string }): boolean =>
    attempt.outcome === "queued" ||
    attempt.outcome === "streaming" ||
    attempt.outcome === "waiting";
  // The host turn a folder or checkout thread takes for a computer-link card's answer.
  const threadWakeupPortOf = (thread: MovedThreadReference) =>
    thread.mode === THREAD_ROUTE.folder
      ? deps.folderThreadWakeupPort
      : thread.mode === THREAD_ROUTE.checkout
        ? deps.checkoutThreadWakeupPort
        : undefined;
  const computerLinkJournal = createComputerLinkJournal({
    journal: persistence.journal,
    connection: persistence.connection,
    localActorId: OCTANT_LOCAL_ACTOR_ID,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
  });
  const legacySenders = createHubMemberSenders({
    spoke: spokeLinkService,
    hub: hubService,
    now: Date.now,
  });
  const movePhones = () => readFullDirectDevices(persistence.connection);
  /** A device this host's own person paired directly, still at Full and not paused. */
  const isPersonDevice = (deviceId: string) =>
    movePhones().some((device) => device.device_id === deviceId);
  const directLinks = createDirectComputerLinks({
    movePhones: () =>
      movePhones().map((device) => ({ id: device.device_id, name: device.device_label })),
    sshRoute: installedComputerRoute({
      store: deps.shieldServerStore,
      connection: deps.serverConnection,
      keys: deps.serverSshKeys,
    }),
    journal: persistence.journal,
    connection: persistence.connection,
    projects: () =>
      persistence
        .readProjects()
        .filter((project) => project.lifecycle === "active")
        .map(({ id, name }) => ({ id, name })),
    identity: resolveHubIdentity,
    listener: () => privateListenerController.status(),
    transport: hubTransport,
    now: Date.now,
    hold: async (memberId) => {
      moveCheckpoints.linkChanged(memberId);
      personalMoves.sweepCheckpoints();
      await holdMemberThreadsToGrant?.(memberId);
    },
  });
  const hubMemberSenders = directLinks.senders;
  const computerPush = createDirectPush({
    links: directLinks,
    identity: resolveHubIdentity,
    transport: hubTransport,
    now: Date.now,
    local: pushSenderService,
    sender: directPushSender,
    legacy: spokePushService,
    readHeldSecrets: () => heldSecretValues.read(),
  });
  hubPushHandoffSlot.bind(computerPush.handoff);
  const directWake = createDirectWake({
    links: directLinks,
    identity: resolveHubIdentity,
    connection: persistence.connection,
    transport: hubTransport,
    routines: routineTimes,
    scheduler: automationScheduler,
    now: Date.now,
    wakeOnLan,
    hardwareAddress: () => {
      const local = directLinks.endpoint();
      return local
        ? servedWakeAddress(
            [local.origin, ...(local.routes ?? [])],
            (options.listenerNetworkInterfaces ?? networkInterfaces)(),
          )
        : undefined;
    },
  });
  scheduleBackgroundInterval(() => void directWake.tick().catch(() => undefined), WAKE_LOOK_MS);
  scheduleBackgroundInterval(() => void directWake.report().catch(() => undefined), WAKE_REPORT_MS);
  const actions = deps.ghPullRequestActions;
  const sharedPullRequests = createSharedPullRequests({
    links: directLinks,
    transport: hubTransport,
    identity: resolveHubIdentity,
    journal: persistence.journal,
    forge:
      actions === undefined
        ? undefined
        : {
            resolveRepository: (id) => deps.projectPullRequestService.resolveRepository(id),
            observeViewerLogin: (id, signal) =>
              deps.projectPullRequestService.observeViewerLogin(id, signal),
            summary: (target, signal) => actions.summary(target, signal),
            review: (target, signal) => actions.review(target, signal),
          },
  });
  const personMemorySync = createPersonMemorySyncTransport({
    senders: legacySenders,
    links: directLinks,
    identity: resolveHubIdentity,
    transport: hubTransport,
    synchronization: personMemory.synchronization,
    now: Date.now,
  });
  personMemory.synchronization.bind(personMemorySync.network);
  scheduleBackgroundInterval(
    () => void personMemory.synchronization.tick().catch(() => undefined),
    10_000,
  );
  const peerThreadsJournal = createPeerThreadsJournal({
    journal: persistence.journal,
    connection: persistence.connection,
    hostId: () => String(resolveHubIdentity().hostId),
    localActorId: OCTANT_LOCAL_ACTOR_ID,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
  });
  const peerThreadActionsJournal = createPeerThreadActionsJournal({
    journal: persistence.journal,
    connection: persistence.connection,
    hostId: () => String(resolveHubIdentity().hostId),
    localActorId: OCTANT_LOCAL_ACTOR_ID,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    limitedArrival: createHistoricalLimitedArrivalReader(persistence.connection),
  });
  const peerThreadsService = new PeerThreadsService({
    authenticate: hubMemberSenders.authenticate,
    host: {
      workerProjects: () => {
        const launch = deps.folderThreadActionsSlot?.current?.launchHost;
        const folderThreadsEnabled = enabledModes(
          persistence.readShellSettings()?.settings ?? defaultShellSettings(),
        ).includes(THREAD_ROUTE.folder);
        return {
          platform:
            process.platform === "darwin" ||
            process.platform === "linux" ||
            process.platform === "win32"
              ? process.platform
              : "other",
          load: memberLoad.level(),
          projects: persistence
            .readProjects()
            .filter(
              (project) =>
                launch !== undefined &&
                project.lifecycle === "active" &&
                (project.type === THREAD_ROUTE.checkout ||
                  (project.type === THREAD_ROUTE.folder && folderThreadsEnabled)) &&
                !deps.resolveProjectStrict(String(project.id)) &&
                launch.newThreadLevel(ROUTINE_HOST_SCOPE_ID, String(project.id)) !== undefined &&
                launch.admitEntry(ROUTINE_HOST_SCOPE_ID, String(project.id), {
                  title: project.name,
                }).status === "admitted",
            )
            .map((project) => ({ projectId: project.id, name: project.name })),
        };
      },
      readProject: (projectId) => {
        const host = deps.hostSiblingThreadsSlot?.currentHost();
        return host === undefined
          ? undefined
          : createPeerThreadsHostPort(host).readProject(projectId);
      },
      listOpenThreads: async (admits) => {
        const host = deps.hostSiblingThreadsSlot?.currentHost();
        return host === undefined
          ? []
          : await createPeerThreadsHostPort(host).listOpenThreads(admits);
      },
      readOpenThread: (projectId, threadId) => {
        const host = deps.hostSiblingThreadsSlot?.currentHost();
        return host === undefined
          ? undefined
          : createPeerThreadsHostPort(host).readOpenThread(projectId, threadId);
      },
      readTranscript: async (projectId, threadId) => {
        const host = deps.hostSiblingThreadsSlot?.currentHost();
        return host === undefined
          ? undefined
          : await createPeerThreadsHostPort(host).readTranscript(projectId, threadId);
      },
      mayShareText: (projectId, threadId) => {
        const host = deps.hostSiblingThreadsSlot?.currentHost();
        return (
          host !== undefined && createPeerThreadsHostPort(host).mayShareText(projectId, threadId)
        );
      },
      readThreadState: (projectId, threadId) => {
        const host = deps.hostSiblingThreadsSlot?.currentHost();
        return host === undefined
          ? undefined
          : createPeerThreadsHostPort(host).readThreadState(projectId, threadId);
      },
      capabilities: (input) => {
        const host = deps.hostSiblingThreadsSlot?.currentHost();
        return host?.readCapabilities === undefined
          ? { targets: [], unavailableTargets: [] }
          : host.readCapabilities(input);
      },
    },
    // Another member's agent starts and steers threads here through the same
    // thread actions a folder turn uses on a thread in another Project.
    actions: createPeerThreadActionsHost({
      readThreadWithCheckout: (threadId) =>
        persistence.readThreadWithCheckout(decodeThreadId(threadId)),
      readThreadWithFolderGrant: (threadId) =>
        folderThreadProjection.read(decodeThreadId(threadId)),
      journal: peerThreadActionsJournal,
      [THREAD_ROUTE.checkout]: () => deps.checkoutThreadActionsFor,
      [THREAD_ROUTE.folder]: () => deps.folderThreadActionsSlot?.current,
      // A launch reads the target Project's own Strict, as a launch from a
      // turn here does; an action on a thread reads that thread's.
      strict: (target) =>
        "threadId" in target
          ? deps.resolveThreadStrict(target.threadId)
          : deps.resolveProjectStrict(target.projectId),
      recordExternalContentIngestion: (mark) => externalContentIngestionStore.record(mark),
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    }),
    record: peerThreadsJournal,
    now: Date.now,
    clock: () => new Date().toISOString(),
    liveThreadActionLevel: hubMemberSenders.threadActionsLevel,
    holdMemberThreads: async (memberId) => await holdMemberThreadsToGrant?.(memberId),
  });
  const movesTransport = personalMoveTransport({
    senders: hubMemberSenders,
    identity: resolveHubIdentity,
    transport: hubTransport,
  });
  const moveApprovals = new MovePhoneApprovals({
    selected: directLinks.movePhone,
    version: directLinks.permissionVersion,
    sourceName: directLinks.moveSourceName,
    destinationName: () => resolveHubIdentity().displayName,
    now: Date.now,
    registration: (id) => {
      const device = movePhones().find((row) => row.device_id === id);
      return device
        ? `${device.device_key_fingerprint}:${device.credential_generation}`
        : undefined;
    },
    onChanged: () => deps.machineChangeFeed.publish(["tool-approvals"]),
  });
  const personalMoves = new PersonalThreadMoves({
    threadHandOffProvider,
    localName: () => resolveHubIdentity().displayName,
    canvases: deps.canvasService,
    sourceName: directLinks.moveSourceName,
    phones: moveApprovals,
    personDevice: isPersonDevice,
    ...movesTransport,
    admitsCheckpoint: (windowId, move) => {
      if (move.checkout)
        return codeProjectAccess.canAccessProject(
          windowId,
          decodeProjectId(move.checkout.project.projectId),
        );
      return (
        !!move.folder &&
        windowCanAccessFolderProject({
          workspace: readWindowReach(windowId),
          projectId: decodeProjectId(move.folder.project.projectId),
        })
      );
    },
    activity: deps.personalMoveActivity,
    permissionVersion: directLinks.permissionVersion,
    folderMoves: personalFolderMoves({
      persistence,
      service: folderThreadService,
      projection: folderThreadProjection,
      turnProjection: deps.folderTurnProjection,
      readAttachment: (windowId, threadId, file) =>
        folderTurnService.readAttachment(windowId, threadId, file),
      exporter: threadExportService,
      busy: (id) =>
        deps.liveTurns.read(id) !== undefined ||
        folderTurnService.busyForMove(id) ||
        peerThreadActionsJournal.startedBy(id) !== undefined,
    }),
    persistence,
    textThreads: deps.folderlessThreadService,
    ...(deps.checkoutThreadService instanceof CheckoutThreadService
      ? {
          checkoutMoves: personalCheckoutMoves({
            ...(deps.codeOperationRuntime
              ? { readRepositoryTestStatus: deps.codeOperationRuntime.readRepositoryTestStatus }
              : {}),
            persistence,
            service: deps.checkoutThreadService,
            exporter: threadExportService,
            busy: (id) =>
              deps.liveTurns.read(id) !== undefined ||
              deps.codeOperationRuntime?.terminalRunning?.(id) === true ||
              peerThreadActionsJournal.startedBy(id) !== undefined,
          }),
        }
      : {}),
    childWorkGoing,
  });
  const moveCheckpoints = new MoveCheckpoints({
    target: () => personalMoves.checkpointDestination(),
    fingerprint: (id) => personalMoves.checkpointFingerprint(id),
    send: (...args) => personalMoves.sendCheckpoint(...args),
  });
  backgroundStops.push(
    deps.observeEveryTurnEnd((scope) => moveCheckpoints.ended(scope)),
    () => moveCheckpoints.close(),
  );
  const reportCheckpoints = () => void personalMoves.reportCheckpoints().catch(() => undefined);
  const sweepCheckpoints = () => personalMoves.sweepCheckpoints();
  scheduleBackgroundTimeout(sweepCheckpoints, 0);
  scheduleBackgroundTimeout(reportCheckpoints, 0);
  scheduleBackgroundInterval(sweepCheckpoints, 3_600_000);
  scheduleBackgroundInterval(reportCheckpoints, MOVE_CHECKPOINT_INTERVAL);
  const peerThreadsRoutes = createPeerThreadsRouteHandler({ peerThreads: peerThreadsService });
  const remoteThreadsClient = createRemoteThreadsClient({
    senders: hubMemberSenders,
    identity: resolveHubIdentity,
    transport: hubTransport,
    now: Date.now,
  });
  deps.hostSiblingThreadsSlot?.bindRemote(remoteThreadsClient, {
    requestMove: (input) =>
      peerThreadActionsJournal.startedBy(input.thread.threadId) === undefined &&
      personalMoves.propose(input),
    linkedWorkers: new LinkedWorkers(remoteThreadsClient, peerThreadActionsJournal),
    recordSent: peerThreadActionsJournal.recordSent,
    startedBy: peerThreadActionsJournal.startedBy,
    threadActionsLevel: hubMemberSenders.threadActionsLevel,
  });
  // Stop a thread's running turn and local subagents: used by grant-lowering
  // holds and Navigator's confirmed Stop.
  const stopThreadWork = async (
    thread: MovedThreadReference,
  ): Promise<{ readonly status: "stopped" | "refused" }> => {
    try {
      if (thread.mode === THREAD_ROUTE.text) {
        const threadId = decodeThreadId(thread.threadId);
        const going = (readToolEnabledTextView(persistence, threadId)?.turns ?? []).flatMap(
          (turn) =>
            turn.attempts.filter(folderlessAttemptGoing).map((attempt) => ({ turn, attempt })),
        );
        for (const { turn, attempt } of going) {
          const version = persistence.readFolderlessThreadView(threadId)?.thread.version;
          if (version === undefined) break;
          await deps.folderlessThreadService.execute({
            kind: THREAD_COMMAND.text.interruptTurn,
            threadId,
            expectedVersion: version,
            turnId: turn.id,
            attemptId: attempt.id,
          });
        }
      } else if (thread.mode === THREAD_ROUTE.checkout) {
        const code = persistence.readThreadWithCheckout(decodeThreadId(thread.threadId));
        if (code !== undefined && deps.liveTurns.read(thread.threadId) !== undefined) {
          const stopped = await deps.codeOperationRuntime?.execute(ROUTINE_HOST_SCOPE_ID, {
            kind: "cancel-provider-turn",
            operationId: randomUUID(),
            threadId: code.id,
            checkoutId: code.checkoutId,
          });
          if (stopped === undefined || stopped.kind === "operation-failed") {
            return { status: "refused" };
          }
        }
      } else {
        const threadId = decodeThreadId(thread.threadId);
        const turns = await folderTurnService.turns(ROUTINE_HOST_SCOPE_ID, threadId);
        for (const turn of turns) {
          if (
            turn.status === "completed" ||
            turn.status === "cancelled" ||
            turn.status === "failed"
          )
            continue;
          await folderTurnService.cancelFirstTurn(ROUTINE_HOST_SCOPE_ID, {
            kind: THREAD_COMMAND.folder.cancelTurn,
            requestId: turn.requestId,
            threadId: turn.threadId,
            turnId: turn.turnId,
          });
        }
      }
      for (const runId of childRunsGoing(thread.threadId)) {
        await agentRunOrchestration.cancelLeafFirst({ runId, scope: "subtree" });
      }
      return { status: "stopped" };
    } catch {
      return { status: "refused" };
    }
  };
  // A lowered grant holds every thread that member's agents started here to it.
  holdMemberThreadsToGrant = async (memberId) => {
    const actor = { kind: "system" as const, actorId: OCTANT_LOCAL_ACTOR_ID };
    await holdThreadsToPeerGrant(
      {
        startedThreads: () => peerThreadActionsJournal.startedThreads(memberId),
        thread: (threadId) => {
          const code = persistence.readThreadWithCheckout(decodeThreadId(threadId));
          if (code !== undefined) {
            return {
              threadId,
              mode: THREAD_ROUTE.checkout,
              projectId: code.projectId,
              level: folderAccessOfMode(permissionModeOf(code)),
            };
          }
          const work = folderThreadProjection.read(decodeThreadId(threadId));
          return work === undefined
            ? undefined
            : {
                threadId,
                mode: THREAD_ROUTE.folder,
                projectId: work.projectId,
                level: work.access,
              };
        },
        grantLevel: hubMemberSenders.threadActionsLevel,
        setLevel: async (thread, level) => {
          if (thread.mode === THREAD_ROUTE.checkout) {
            const code = persistence.readThreadWithCheckout(decodeThreadId(thread.threadId));
            if (code === undefined) return;
            await deps.checkoutThreadService.execute(
              ROUTINE_HOST_SCOPE_ID,
              {
                kind: THREAD_COMMAND.checkout.changeAccess,
                threadId: code.id,
                expectedVersion: code.version,
                permissionPersistence: code.permissionPersistence,
                ...threadAccessOf(permissionModeOfFolderThreadAccess(level)),
              },
              undefined,
              { actor },
            );
            return;
          }
          const work = folderThreadProjection.read(decodeThreadId(thread.threadId));
          if (work === undefined) return;
          await folderThreadService.execute(
            ROUTINE_HOST_SCOPE_ID,
            {
              kind: THREAD_COMMAND.folder.changeAccess,
              threadId: work.id,
              expectedVersion: work.version,
              access: level,
            },
            { actor },
          );
        },
        stop: async (thread) => {
          await stopThreadWork({ mode: thread.mode, threadId: thread.threadId });
        },
        pauseQueue: async (thread) => {
          const scope = decodeThreadMessageQueueScope({
            mode: thread.mode,
            threadId: thread.threadId,
          });
          const queue = await threadMessageQueue.read(ROUTINE_HOST_SCOPE_ID, scope);
          if (queue.status !== "ready" || queue.snapshot.paused) return;
          await threadMessageQueue.execute(
            ROUTINE_HOST_SCOPE_ID,
            decodeThreadMessageQueueCommand({
              kind: "pause",
              scope,
              requestId: randomUUID(),
              expectedVersion: queue.snapshot.version,
            }),
          );
        },
      },
      memberId,
    );
  };
  // Each request checks expiry immediately. Also pause work whose caller
  // stopped sending requests, including expirations while the app was closed.
  const expireComputerLinks = () =>
    void directLinks
      .expire({ kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID })
      .catch(() => undefined);
  expireComputerLinks();
  scheduleBackgroundInterval(expireComputerLinks, 1000);
  if (deps.navigatorStopSlot !== undefined) {
    deps.navigatorStopSlot.current = async (thread) =>
      (await stopThreadWork(thread)).status === "stopped";
  }
  // An agent's request that the person link a computer waits as a card in
  // its thread; the person's answer reaches the thread as one host turn.
  const computerLinks = new ComputerLinkRequests({
    record: computerLinkJournal,
    computers: directLinks.outgoingComputers,
    levelOf: directLinks.level,
    threadOpen: (thread) => threadWakeupPortOf(thread)?.threadOpen(thread.threadId) === true,
    deliver: async ({ thread, prompt, key, outsideText }) => {
      const port = threadWakeupPortOf(thread);
      if (port === undefined || !port.threadOpen(thread.threadId)) return { status: "refused" };
      if (outsideText) {
        const marked = externalContentIngestionStore.record({
          threadId: thread.threadId,
          provenance: { origin: "tool-result", sourceLabel: "linked-computer-name" },
          contentReference: `linked-computer-name-${key}`,
          correlationId: randomUUID(),
          authorized: true,
        });
        if (marked.kind !== "recorded" && marked.kind !== "already-recorded") {
          return { status: "refused" };
        }
      }
      const started = await port.startTurn(thread.threadId, prompt, key);
      return started.status === "busy" ? { status: "busy" } : started;
    },
    now: Date.now,
    onChanged: () => deps.machineChangeFeed.publish(["tool-approvals"]),
  });
  backgroundStops.push(() => computerLinks.close());
  // A thread started by another computer's agent — or one that historically
  // arrived limited before moves were retired and was never adopted — acts
  // under that computer's grant, which never covers who this computer trusts.
  const actsForAnotherComputer = (threadId: string): Promise<boolean> =>
    actsForAnotherComputerHere({
      startedByAnotherComputer: peerThreadActionsJournal.startedBy(threadId) !== undefined,
    });
  computerLinksHolder.computers = {
    link: async (thread, request) => {
      if (await actsForAnotherComputer(thread.threadId)) return ACTING_FOR_ANOTHER_COMPUTER;
      const outcome = computerLinks.request({ thread, ...request });
      return outcome.status === "pending"
        ? { status: "pending", requestId: String(outcome.requestId) }
        : NO_SUCH_COMPUTER;
    },
    forget: forgetComputer({
      revokeDirect(id) {
        if (!directLinks.has(id)) return undefined;
        const target = directLinks.outgoingComputers().find((c) => c.memberId === id);
        if (!target) return Promise.resolve(false);
        return directLinks
          .change(
            { kind: "revoke", id: target.memberId, expectedVersion: target.version },
            { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
            () => directLinks.outgoing(id, target.version),
          )
          .then((result) => result.status === "saved");
      },
      hub: hubService,
      spoke: spokeLinkService,
      state: hubStateStore,
      record: computerLinkJournal,
      actsForAnotherComputer,
    }),
  };
  computerLinksHolder.listLinkedEnvironments = async () => {
    const members = directLinks.outgoingComputers();
    return Promise.all(
      members.map(async (member) => ({
        memberId: String(member.memberId),
        name: member.name,
        reachable: await remoteThreadsClient.reachable(member.memberId),
      })),
    );
  };
  computerLinksHolder.remoteDelegation = {
    remote: remoteThreadsClient,
    journal: peerThreadActionsJournal,
    mayReachMembers: (parentThreadId) =>
      peerThreadActionsJournal.startedBy(parentThreadId)?.fenced !== true,
  };
  const threadMoveRequestRoutes = createThreadMoveRequestRouteHandler({
    transfer: personalMoves,
    proposals: personalMoves,
    requestMove: (thread, id) =>
      isPersonDevice(id) &&
      devicePartOfAgentRunParent({
        persistence,
        parentThreadId: thread.threadId,
      })?.mode === thread.mode &&
      (thread.mode === THREAD_ROUTE.text
        ? deps.folderlessThreadService.listsActiveThread(thread.threadId)
        : peerThreadActionsJournal.startedBy(thread.threadId) === undefined) &&
      personalMoves.propose({
        thread,
        reason: "You requested a move from a paired device.",
        fromDevice: true,
      }),
    phones: moveApprovals,
    received: (windowId) =>
      receivedMoves({
        persistence,
        workspace: readWindowReach(windowId),
        self: movesTransport.self(),
        sourceName: directLinks.moveSourceName,
        listsFolderless: (id) => deps.folderlessThreadService.listsActiveThread(id),
      }),
    windowAuthorityStore,
    links: computerLinks,
    authorizeThread: ({ thread, windowId }) =>
      authorizeAgentRunParentThread({
        persistence,
        readWindowReach,
        parentThreadId: decodeAgentRunParentThreadId(thread.threadId),
        windowId,
      }),
  });
  const threadVisitorLinkRoutes = createThreadVisitorLinkRouteHandler({
    visitors: spokeVisitors,
    personDevice: isPersonDevice,
    windowAuthorityStore,
  });
  const ownerApprovals = createOwnerApprovalHost({
    hostMemberId: String(hubService.hubMemberId()),
    // The hub owner answers away from this host's windows, so the turn the
    // answer feeds keeps its finish-wait card.
    pending: () =>
      [
        ...(deps.codeOperationRuntime?.ownerApprovals?.() ?? []),
        ...deps.workRequestRuntime.ownerApprovals(
          persistence
            .readProjects()
            .filter((project) => project.type === THREAD_ROUTE.folder)
            .flatMap((project) => deps.workRequestService.listPending(project.id)),
          async (request, approved, current) =>
            (
              await deps.workRequestService.resolve(
                {
                  kind: "resolve-work-request",
                  requestId: request.requestId,
                  expectedVersion: request.version,
                  resolution: { kind: "approval", approved },
                },
                current,
              )
            ).status === "ok",
        ),
      ].map((pending) => ({
        ...pending,
        answer: (approved, current, principal) => {
          deps.answeredElsewhere(String(pending.threadId));
          return pending.answer(approved, current, principal);
        },
      })),
    binding: (request) => {
      const file =
        request.action === undefined
          ? undefined
          : ownerApprovalContext(request.action, request.root);
      if (file === undefined) return undefined;
      const thread =
        request.mode === THREAD_ROUTE.checkout
          ? persistence.readThreadWithCheckout(decodeThreadId(request.threadId))
          : folderThreadProjection.read(decodeThreadId(request.threadId));
      if (thread === undefined || thread.lifecycle !== "active") return undefined;
      const project = persistence.readProject(thread.projectId);
      if (
        project === undefined ||
        project.lifecycle !== "active" ||
        project.type !== request.mode ||
        (thread.bindingRevisionId !== undefined &&
          String(thread.bindingRevisionId) !== String(project.bindingHistory.at(-1)?.revisionId))
      )
        return undefined;
      if (
        request.action?.kind === "shell" &&
        (("executionPolicy" in thread &&
          (thread.executionPolicy === "plan" || thread.executionPolicy === "full-access")) ||
          ("access" in thread && thread.access === "full-access"))
      )
        return undefined;
      const provider =
        thread.providerInstanceId === undefined
          ? undefined
          : persistence
              .readProviderInstances()
              .find((instance) => String(instance.id) === String(thread.providerInstanceId));
      if (provider === undefined || !provider.enabled) return undefined;
      const checkout =
        "checkoutId" in thread ? persistence.readCodeCheckout(thread.checkoutId) : undefined;
      if (
        request.mode === THREAD_ROUTE.checkout &&
        (checkout?.availability !== "available" ||
          !("repositoryId" in thread) ||
          String(checkout.repositoryId) !== String(thread.repositoryId))
      )
        return undefined;
      return {
        title: thread.title,
        projectName: project.name,
        projectId: String(project.id),
        version: { thread, project, checkout, provider, file },
      };
    },
    audit: createOwnerApprovalJournal({
      journal: persistence.journal,
      connection: persistence.connection,
      localActorId: OCTANT_LOCAL_ACTOR_ID,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    }),
  });
  const hubOwnerRoutes = createHubOwnerRouteHandler({
    approvals: ownerApprovals,
    approvalAnswerNeedsOwnUnlock: () => ownerApprovalAnswerUnlock.required(),
    hub: hubService,
    spoke: spokeLinkService,
    unlock: ownerUnlock,
    postures: createOwnerPostureHost({
      readThreadsWithCheckout: () => persistence.readThreadsWithCheckout(),
      readProjects: () => persistence.readProjects(),
      readCheckout: (checkoutId) => persistence.readCodeCheckout(checkoutId),
      [THREAD_ROUTE.checkout]:
        deps.checkoutThreadService instanceof CheckoutThreadService
          ? deps.checkoutThreadService
          : undefined,
      projects: deps.projectService,
      readThreadWithCheckout: (threadId) => persistence.readThreadWithCheckout(threadId),
      readProject: (projectId) => persistence.readProject(projectId),
      [THREAD_ROUTE.folder]: {
        readThreads: () => folderThreadProjection.list(),
        readThread: (threadId) => folderThreadProjection.read(threadId),
        changeAccess: (input) => folderThreadService.changeOwnerAccess(input),
      },
    }),
    threadWakes: createOwnerThreadWakeHost({
      readThreadWithCheckout: (threadId) => persistence.readThreadWithCheckout(threadId),
      readProject: (projectId) => persistence.readProject(projectId),
      checkoutThreads:
        deps.checkoutThreadService instanceof CheckoutThreadService
          ? deps.checkoutThreadService
          : undefined,
    }),
    credentials: ownerCredentialCopy,
    provision: spokeProvisionService,
    signIn: signInService,
    spokeSignIn: spokeSignInService,
    record: recordHubMembership,
  });
  // Agent access: an agent on another machine on the person's own network,
  // held to a grant the person makes here (docs/design/agent-access.md).
  const agentAccessService = new AgentAccessService({
    connection: persistence.connection,
    journal: persistence.journal,
    uuid: randomUUID,
    listener: () => {
      const status = privateListenerController.status();
      if (!status.enabled || status.state !== "ready" || status.origin === null) return undefined;
      return {
        origin: status.origin,
        ...(status.tlsPin === null ? {} : { pin: status.tlsPin }),
        hostId: String(resolveRemoteGatewayServices().hostId),
      };
    },
    projectType: (projectId) => {
      try {
        const project = persistence.readProject(decodeProjectId(projectId));
        return project?.lifecycle === "active" ? project.type : undefined;
      } catch {
        return undefined;
      }
    },
  });
  agentAccessService.reconcileExpired();
  scheduleBackgroundInterval(() => agentAccessService.reconcileExpired(), 60 * 60 * 1_000);
  const agentMutationReceiptService = new AgentMutationReceiptService({
    connection: persistence.connection,
    journal: persistence.journal,
    access: agentAccessService,
    uuid: randomUUID,
    isLocalWindowAlive: (windowId) => {
      try {
        return windowAuthorityStore.currentAuthority(decodeWindowId(windowId)) !== undefined;
      } catch {
        return false;
      }
    },
  });
  agentMutationReceiptService.recoverPendingOnStartup();
  const agentSessionDependencies: AgentSessionDependencies = {
    service: agentAccessService,
    dispatch: authenticatedProductDispatch,
    hostId: () => String(resolveRemoteGatewayServices().hostId),
    outsideAgentProviderRefusal: (providerInstanceId) =>
      personalSignInRefusals(providerInstanceNamed(providerInstanceId))?.refusesOutsideAgents,
    threadProject: (threadId) => {
      const thread = readAgentThread(persistence, threadId);
      if (!thread) return undefined;
      return thread.projectId === undefined ? {} : { projectId: thread.projectId };
    },
    threadAccess: (threadId) => {
      const thread = readAgentThread(persistence, threadId);
      if (!thread) return undefined;
      // The running turn's provider is read as well as the thread's own: a
      // Folderless turn a pool or fallback moved takes an answer on that provider.
      const live = deps.liveTurns.connection(threadId)?.providerInstanceId;
      const refusalOf = (...providerInstanceIds: ReadonlyArray<string | undefined>) => {
        for (const providerInstanceId of providerInstanceIds) {
          if (providerInstanceId === undefined) continue;
          const refusal = personalSignInRefusals(
            providerInstanceNamed(providerInstanceId),
          )?.refusesOutsideAgents;
          if (refusal !== undefined) return { outsideAgentRefusal: refusal };
        }
        return {};
      };
      if (!hasThreadFolder(thread)) {
        const fallback =
          persistence.readFolderlessSettings()?.settings.providerFallback?.providerInstanceId;
        return {
          kind: THREAD_ROUTE.text,
          modelId: String(thread.modelId),
          lifecycle: thread.lifecycle,
          ...(thread.completedAt === undefined ? {} : { completedAt: String(thread.completedAt) }),
          ...refusalOf(
            ...folderlessTurnProviders({
              selected: String(thread.providerInstanceId),
              ...(live === undefined ? {} : { live: String(live) }),
              ...(thread.multiModelPool === undefined
                ? {}
                : {
                    pool: thread.multiModelPool.candidates.map((candidate) => ({
                      hostId: String(candidate.hostId),
                      providerInstanceId: String(candidate.providerInstanceId),
                    })),
                  }),
              ...(fallback === undefined ? {} : { fallback: String(fallback) }),
              isEnabled: (providerInstanceId) =>
                persistence
                  .readProviderInstances()
                  .some(
                    (instance) => String(instance.id) === providerInstanceId && instance.enabled,
                  ),
            }),
          ),
        };
      }
      const common = {
        modelId: String(thread.modelId),
        fullAccessSandbox: thread.fullAccessSandbox === true,
        lifecycle: thread.lifecycle,
        ...(thread.completedAt === undefined ? {} : { completedAt: String(thread.completedAt) }),
        ...refusalOf(thread.providerInstanceId, live),
      };
      return hasThreadCheckout(thread)
        ? {
            ...common,
            kind: THREAD_ROUTE.checkout,
            executionPolicy: thread.executionPolicy,
            autoApprove: thread.autoApprove === true,
          }
        : { ...common, kind: THREAD_ROUTE.folder, access: thread.access };
    },
    markOutsideContent: (threadId, grant) => {
      externalContentIngestionStore.record({
        threadId,
        provenance: { origin: "external-content", sourceLabel: "outside-agent" },
        contentReference: `agent-access:${String(grant.grantId)}`,
        correlationId: randomUUID(),
        authorized: true,
      });
    },
  };
  const milestones = new AgentMilestoneEvents(
    persistence.journal,
    milestoneCursorKey(join(providerDataDirectory, "agent-event-cursor.key")),
  );
  const agentEventWebhooks = new AgentEventWebhooks(
    milestones,
    webhookOrigins(process.env.OCTANT_AGENT_MCP_WEBHOOK_ORIGINS),
  );
  const agentAccessListenerRoutes = createAgentAccessListenerRouteHandler({
    events: new AgentEventRoutes(
      milestones,
      agentEventWebhooks,
      process.env.OCTANT_AGENT_MCP_LEGACY_EVENTS === "1",
    ),
    service: agentAccessService,
    session: agentSessionDependencies,
    mutationReceipts: agentMutationReceiptService,
    version,
    remoteAccessPaused: () => readRemoteAccessPaused(persistence.connection),
  });
  // OAuth sign-in for the agent endpoint: on this loopback server, and on
  // the listener only at its Tailscale name with Tailscale's certificate.
  const agentOAuthService = new AgentOAuthService({ access: agentAccessService });
  const agentOAuthRoutes = createAgentOAuthRouteHandler({
    service: agentOAuthService,
    remoteAccessOn: () => agentAccessService.listenerOn(),
    tailscaleOrigin: () => {
      const name = privateListenerController.tailnetCertificateName();
      const status = privateListenerController.status();
      if (name === undefined || status.state !== "ready" || status.origin === null) {
        return undefined;
      }
      const origin = new URL(status.origin);
      return origin.hostname.toLowerCase() === name.toLowerCase() ? origin.origin : undefined;
    },
  });
  // This loopback server serves the agent endpoint to an MCP client on this
  // computer; only a request here is ever judged as coming from loopback.
  const agentAccessLoopbackRoutes = async (request: Request) =>
    (await agentOAuthRoutes(request, { sourceClass: "loopback", sourceKey: "loopback" })) ??
    agentAccessListenerRoutes(request, { sourceClass: "loopback" });
  const stopAgentGrantTurns = async (grantId: string): Promise<void> => {
    const grant = agentAccessService.read(grantId);
    if (grant === undefined) return;
    const session = createAgentSession({
      grant,
      signal: new AbortController().signal,
      deps: agentSessionDependencies,
      stopOnly: true,
    });
    const threadIds = new Set([
      ...agentAccessService.threadsOf(grantId).map((thread) => thread.threadId),
      ...agentAccessService.turnThreadsOf(grantId).map((thread) => thread.threadId),
    ]);
    for (const threadId of threadIds) {
      await stopAgentTurn(session, threadId).catch(() => undefined);
    }
  };
  const agentAccessAdministrationRoutes = createAgentAccessAdministrationRouteHandler({
    desktopBridgeSecret: options.desktopBridgeSecret,
    windowAuthorityStore,
    service: agentAccessService,
    mutationReceipts: agentMutationReceiptService,
    stopRunningTurns: stopAgentGrantTurns,
  });
  deps.agentGrantRouteSlot.bind(
    createAgentGrantRouteHandler({
      service: agentAccessService,
      signIns: agentOAuthService,
      windowAuthorityStore,
      stopRunningTurns: stopAgentGrantTurns,
      memberStartedThreads: () => {
        const names = new Map(
          hubMemberSenders
            .listFullMembers()
            .map((member) => [String(member.memberId), member.name]),
        );
        return peerThreadActionsJournal.startedThreads().flatMap((started) => {
          const name = names.get(started.memberId);
          if (name === undefined) return [];
          // The name fits the attribution label: one line, no slashes, 64
          // characters in all; a name that does not would refuse the whole
          // answer, and every label with it.
          const plain = plainComputerName(name);
          const fitted = plain.length > 52 ? `${plain.slice(0, 51).trimEnd()}…` : plain;
          return fitted === ""
            ? []
            : [{ threadId: started.threadId, agentName: `an agent on ${fitted}` }];
        });
      },
    }),
  );
  const localDeviceAdministrationRoutes = createLocalDeviceAdministrationRouteHandler({
    computerLinks: directLinks,
    peerThreads: remoteThreadsClient,
    sharedPullRequests,
    desktopBridgeSecret: options.desktopBridgeSecret,
    windowAuthorityStore,
    control: () => currentRemoteGateway?.localDeviceAdministration(),
    maxRequestBodySize: MAX_JSON_REQUEST_BODY_SIZE,
  });
  const providerKeyChangeJournal = providerKeyJournal({
    journal: persistence.journal,
    connection: persistence.connection,
    uuid: randomUUID,
    now: () => new Date().toISOString(),
  });
  // A host that stopped between a key request and its outcome settles the
  // request before it serves another key change: the snapshot is taken here,
  // ahead of the routes, so it never contains a change still in flight.
  if (credentialResolver !== undefined) {
    void reconcileProviderKeyChanges({
      journal: providerKeyChangeJournal,
      unsettled: providerKeyChangeJournal.unsettled(),
      readInstances: () => persistence.readProviderInstances(),
      deleteKey: (id) => credentialResolver.delete(id),
    }).catch(() => undefined);
  }
  const providerCredentialOptions: ProviderCredentialRouteOptions = {
    desktopBridgeSecret: options.desktopBridgeSecret,
    windowAuthorityStore,
    readProviderInstances: () => persistence.readProviderInstances(),
    readRemovedProviderInstanceIds: () => persistence.readRemovedProviderInstanceIds?.() ?? [],
    credentials:
      credentialBroker === undefined || credentialResolver === undefined
        ? undefined
        : { store: credentialResolver, readStored: (id) => credentialBroker.resolve(id) },
    journal: providerKeyChangeJournal,
    ...(options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
      ? {}
      : {
          readKeyReference: makeProviderKeyReferenceReader({
            url: options.credentialBrokerUrl,
            token: options.credentialBrokerToken,
          }),
        }),
    reprobe: async (windowId, instance) => {
      await providerService.probe(windowId, instance.id, { fresh: true });
    },
    removeProvider: async (windowId, instance) => {
      try {
        await providerService.execute(windowId, {
          kind: "remove-provider",
          instanceId: instance.id,
          expectedVersion: instance.version,
        });
        return { kind: "removed" };
      } catch (error) {
        if (error instanceof ProviderServiceError) {
          return { kind: "refused", message: error.failure.message };
        }
        throw error;
      }
    },
  };
  const providerCredentialRoutes = createProviderCredentialRouteHandler(providerCredentialOptions);
  // Access activity and change notices. Undo and revoke run each change's own
  // command as the person who pressed it, so its service checks still apply.
  const failed = (error: unknown) => ({
    status: "refused" as const,
    message: error instanceof Error && error.message !== "" ? error.message : "That did not work.",
  });
  const readThread = (surface: FolderBoundRoute, threadId: string) => {
    try {
      return surface === THREAD_ROUTE.checkout
        ? persistence.readThreadWithCheckout(decodeThreadId(threadId))
        : folderThreadProjection.read(decodeThreadId(threadId));
    } catch {
      return undefined;
    }
  };
  const accessActivityRoutes = createAccessActivityRouteHandler({
    connection: persistence.connection,
    journal: persistence.journal,
    windowAuthorityStore,
    desktopBridgeSecret: options.desktopBridgeSecret,
    names: {
      threadTitle: (surface, threadId) => readThread(surface, threadId)?.title,
      providerName: (id) =>
        persistence.readProviderInstances().find((instance) => String(instance.id) === id)
          ?.displayName,
    },
    threadLevel: (surface, threadId) => {
      try {
        if (surface === THREAD_ROUTE.checkout) {
          const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
          return thread === undefined ? undefined : permissionModeOf(thread);
        }
        const thread = folderThreadProjection.read(decodeThreadId(threadId));
        return thread === undefined ? undefined : permissionModeOfFolderThreadAccess(thread.access);
      } catch {
        return undefined;
      }
    },
    setThreadLevel: async ({ surface, threadId, level, scopeId, actor }) => {
      try {
        if (surface === THREAD_ROUTE.checkout) {
          const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
          if (thread === undefined) return failed(undefined);
          await deps.checkoutThreadService.execute(
            scopeId,
            {
              kind: THREAD_COMMAND.checkout.changeAccess,
              threadId: thread.id,
              expectedVersion: thread.version,
              permissionPersistence: thread.permissionPersistence,
              ...threadAccessOf(level),
            },
            undefined,
            { actor },
          );
        } else {
          const thread = folderThreadProjection.read(decodeThreadId(threadId));
          if (thread === undefined) return failed(undefined);
          await folderThreadService.execute(
            scopeId,
            {
              kind: THREAD_COMMAND.folder.changeAccess,
              threadId: thread.id,
              expectedVersion: thread.version,
              access: folderAccessOfMode(level),
            },
            { actor },
          );
        }
        return { status: "done" };
      } catch (error) {
        return failed(error);
      }
    },
    removeKey: ({ instanceId, keyId, scopeId, actor, expected }) =>
      removeProviderApiKey(providerCredentialOptions, {
        instanceId,
        keyId,
        windowId: scopeId,
        actor,
        ...(expected === undefined ? {} : { expected }),
      }),
    revokeDevice: (deviceId, actor) => {
      const administration = currentRemoteGateway?.localDeviceAdministration();
      if (administration === undefined) return failed(undefined);
      try {
        administration.revokeDevice({ deviceId, actor });
        return { status: "done" };
      } catch (error) {
        return failed(error);
      }
    },
    endAgentGrant: (grantId, actor) => {
      const result = agentAccessService.execute(
        decodeAgentAccessCommand({ kind: "revoke", grantId, stopRunningTurns: false }),
        actor,
      );
      return result.kind === "refused"
        ? { status: "refused", message: result.message }
        : { status: "done" };
    },
  });
  // Linked secret stores: the broker holds each pointer and follows it at use;
  // the host journals each link and each change to a key's reference.
  const secretStoresRoutes = createSecretStoresRouteHandler({
    service: createSecretStoresService({
      beginGoogleCliChange: deps.beginGoogleCliChange,
      ...(deps.onSecretStoreLinkChange === undefined
        ? {}
        : { onLinkChange: deps.onSecretStoreLinkChange }),
      broker:
        options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
          ? undefined
          : makeSecretStoreBrokerClient({
              url: options.credentialBrokerUrl,
              token: options.credentialBrokerToken,
            }),
      journal: secretStoresJournal({
        journal: persistence.journal,
        connection: persistence.connection,
        uuid: randomUUID,
        now: () => new Date().toISOString(),
      }),
      readProviderInstances: () => persistence.readProviderInstances(),
      reprobe: async (windowId, instance) => {
        await providerService.probe(windowId, instance.id, { fresh: true });
      },
    }),
    windowAuthorityStore,
    ...(options.allowedRendererHttpOrigin === undefined
      ? {}
      : { allowedRendererHttpOrigin: options.allowedRendererHttpOrigin }),
  });
  const privateListenerAdministrationRoutes = createPrivateListenerAdministrationRouteHandler({
    desktopBridgeSecret: options.desktopBridgeSecret,
    windowAuthorityStore,
    hostIdentityFingerprint: () => readHostIdentity(persistence.connection)?.key_fingerprint,
    control: () => privateListenerController,
    setting: privateListenerSetting,
    // Turning remote access off voids every agent grant's credentials
    // (docs/design/agent-access.md, Revocation and expiry).
    onTurnedOff: () => agentAccessService.voidEveryGrant(),
    maxRequestBodySize: MAX_JSON_REQUEST_BODY_SIZE,
  });
  // One diagnostics composer is shared by the owner control socket (through
  // the returned server shape) and the authenticated local host-control
  // routes, so the web Settings host card and `octant server status`
  // can never disagree about the same host. Routine status/control queries
  // read the cached startup integrity inspection plus the live O(1) journal
  // head instead of stalling the event loop for seconds on PRAGMA
  // integrity_check; support bundle exports still request a fresh check.
  const composeHostDiagnostics = (diagnosticsOptions?: {
    readonly fresh?: boolean;
    /** A fresh inspection the caller already awaited (the support bundle's). */
    readonly status?: DatabaseStatus;
  }): HostRuntimeDiagnostics => {
    const inspected =
      diagnosticsOptions?.status ??
      (diagnosticsOptions?.fresh === true ? persistence.status({ fresh: true }) : undefined);
    const status = inspected ?? persistence.status();
    const journalHead =
      inspected !== undefined ? status.journalHead : persistence.journal.headSequence();
    const capabilities = [
      "local-loopback",
      ...persistence
        .readProviderInstances()
        .filter((provider) => provider.enabled)
        .map((provider) => `provider:${provider.driverKind}`),
      ...(startupRemoteListener === undefined ? [] : ["private-listener"]),
      ...(options.platformCapabilities ?? []),
    ];
    return boundHostRuntimeDiagnostics({
      identity: {
        hostId: options.hostId ?? "unknown",
        instanceId: options.instanceId ?? "unknown",
        endpoint: options.controlEndpoint ?? "unknown",
        serviceMode: options.serviceMode ?? "foreground",
      },
      version: { server: version, wire: "1" },
      store: { state: status.state, integrity: status.integrity },
      replay: {
        journalHead,
        projections: status.projections.length,
      },
      clients: { connected: windowAuthorityStore.size() },
      capabilities,
      work: {
        active: providerRuntimeRegistry.activeSessionTotal(),
        attentionRequired: providerRuntimeRegistry.attentionRequired(),
      },
      uptimeSeconds: Math.max(0, Math.floor((Date.now() - startedAt) / 1_000)),
    });
  };
  // Registered on the loopback chain only — never inside
  // dispatchProductRoutes — so the remote gateway's product dispatch can
  // never reach host lifecycle authority even if route policy regressed.
  const threadRetention = new ThreadRetentionService({
    connection: persistence.connection,
    journal: persistence.journal,
    navigatorThreadId: deps.navigatorThreadId,
    clock: () => new Date().toISOString(),
    uuid: randomUUID,
    forgetFolderThread: (threadId) => {
      folderThreadProjection.forget(threadId as never);
    },
    ...(deps.scriptedWorkflows?.quiesce === undefined
      ? {}
      : { quiesceWorkflows: deps.scriptedWorkflows.quiesce }),
    // Workflow records live only in memory between starts, so the live view
    // forgets what the purge erased; a read then agrees with a rebuild.
    forgetErasedAggregates: (aggregates) => {
      persistence.scriptedWorkflowProjection.forgetAggregates(aggregates);
    },
    // A purged thread's own Reply detail level goes with it. The purge has
    // already happened; a settings write that loses a race is left to the
    // 500-entry bound rather than failing the purge.
    forgetThreadPresentation: (threads) => {
      for (const thread of threads) deps.playbookService.forgetThread(String(thread.threadId));
      try {
        shellService.forgetThreadReplyDetails(
          threads.map((thread) => ({ mode: thread.mode, threadId: String(thread.threadId) })),
        );
      } catch (error) {
        console.warn(
          `Octant could not forget a purged thread's reply detail: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    },
    forgetCanvases: (canvasIds) => {
      persistence.canvasProjection.evict(canvasIds);
      persistence.replicaArtifactProjection.evict(canvasIds);
      deps.connectLibrary.forgetArtifacts(canvasIds);
      deps.canvasEnclosures.forget(canvasIds.map(String));
      // The erase took its comments and the agent's suggestions from the
      // journal; what the services hold of them goes too.
      deps.canvasCommentService.forget(canvasIds);
      deps.canvasService.forgetSuggestions(canvasIds);
      // A purged Canvas's public links are withdrawn at the service too. The
      // owed revoke names only the link, so it survives the erase and is
      // retried until the service confirms the link is gone.
      canvasPublicShareService.revokeForPurge(canvasIds);
      canvasPublicShareService.forget(canvasIds);
      // Its "Allow network" choice and its running pages' tokens go with it.
      canvasNetworkAccess.forget(canvasIds);
      // Drop cached per-version image digests for purged Canvases.
      canvasVersionImages.evict(canvasIds);
      // So do the image bytes its shared snapshots kept, which no revoke can
      // reach once the Canvas is gone, and the screenshots its image blocks
      // kept that no other Canvas names.
      void forgetPurgedCanvasImages(canvasIds);
    },
    purgeCanvasFiles: async (canvasIds) => {
      const kept: MirrorFileCandidate[] = [];
      await removeMirrorFiles(persistence.connection, canvasIds, (file) => kept.push(file));
      return kept;
    },
    forgetProjectData: (projectId) => {
      deps.playbookService.forgetProject(projectId);
      // The erase took the Project's instructions from the journal; turns
      // stop receiving them now.
      octantInstructions.forgetProject(projectId);
      browserUploadPermissions.forgetProject(projectId);
      browserDownloadPermissions.forgetProject(projectId);
      // The Project's Browser profile goes with its other data: its extensions
      // turn off, then its store is cleared.
      const profile = { kind: "project" as const, projectId: decodeProjectId(projectId) };
      void browserExtensionService
        .forgetProfile(profile)
        .then(() => browserProfileService.eraseProject(decodeProjectId(projectId)))
        .catch(() => undefined);
      browserFlowService.forget(decodeProjectId(projectId));
      toolEgressRules.forgetProject(projectId);
      languageServerApprovals.forgetProject(decodeProjectId(projectId));
      void languageService.sweep().catch(() => undefined);
      // The erase removed this Project's confirmations and session records;
      // its running sessions end now rather than at the next sweep.
      debugConfigurationApprovals.forgetProject(decodeProjectId(projectId));
      void debugService.endProject(decodeProjectId(projectId)).catch(() => undefined);
    },
    purgeThreadArtifacts: async ({ mode, threadId, beforeRemoval: quietWorkflows }) => {
      const purgedCheckoutId =
        mode === THREAD_ROUTE.checkout
          ? persistence.readThreadWithCheckout(decodeThreadId(String(threadId)))?.checkoutId
          : undefined;
      // Nothing is deleted or stopped until the thread's worktree receipts are
      // held (see `whileReceiptIdle`), so a wait that gives up leaves the thread
      // whole: its queue, its debug session and its remote children included.
      const kept = await purgeThreadArtifacts({
        beforeRemoval: async () => {
          // Workflow runs go quiet first: nothing they start lands after this.
          await quietWorkflows();
          // A running debug session ends before the purge takes its records and
          // its checkout, so nothing it writes as it ends outlives the purge.
          if (mode === THREAD_ROUTE.checkout)
            await debugService.endThread(decodeThreadId(String(threadId)));
          const released = await threadMessageQueue.purgeThread(
            decodeThreadMessageQueueScope({ mode, threadId }),
          );
          if (released.status !== "released")
            throw new Error("Queued attachments could not be purged.");
        },
        connection: persistence.connection,
        dataDirectory: persistence.dataDirectory,
        mode,
        threadId: String(threadId),
        managedWorktreeRootPaths: recognizedManagedWorktreeRoots,
        managedWorktreeSetRootPaths: recognizedManagedWorktreeSetRoots,
        // A cleanup or restore holds a receipt for as long as one Git call may
        // run; the purge waits a little, then fails the way its other steps do
        // and is retried, and its removal never runs once it has given up.
        whileReceiptIdle: async (receiptId, run) => {
          const ran = await deps.managedWorktreeReclaim.exclusiveWithin(
            receiptId,
            PURGE_RECEIPT_WAIT_MS,
            run,
          );
          if (ran.status === "busy") {
            throw new Error("A worktree cleanup or restore is still running; try the purge again.");
          }
        },
        purgeFolderlessAttachments: (id) =>
          folderlessAttachmentStore.purgeThread(decodeThreadId(id)),
        purgeFolderAttachments: (id) => folderAttachments.purgeThread(decodeThreadId(id)),
        purgeCheckoutAttachments: (id) => checkoutAttachments.purgeThread(decodeThreadId(id)),
        purgeServerAttachments: async (scope) => {
          await serverAttachmentCleanup.removeForThreadScope(scope);
        },
        purgeGeneratedImages: async (id) => {
          let scopeId: ImageGenerationScopeId;
          try {
            scopeId = decodeImageGenerationScopeId(id);
          } catch {
            // A thread id that is not a generated-image scope is not an image basin.
            return;
          }
          evictGeneratedImageScope?.(scopeId);
          try {
            await generatedImageStore.purgeScope(scopeId);
          } catch {
            // Keep prior best-effort cleanup semantics if scope removal throws.
          } finally {
            // Evict again once disk removal completes so any preview read that
            // raced with purgeScope cannot leave purged bytes cached.
            evictGeneratedImageScope?.(scopeId);
          }
        },
        purgeGeneratedVideos: async (id) => {
          let scopeId: ImageGenerationScopeId;
          try {
            scopeId = decodeImageGenerationScopeId(id);
          } catch {
            return;
          }
          await videoJobService.purgeScope(scopeId).catch(() => undefined);
        },
        purgeBrowserCaptures: async (id) => {
          let threadId;
          try {
            threadId = decodeBrowserThreadId(id);
          } catch {
            // A thread id that is not a browser thread has no capture basin.
            return;
          }
          await browserCaptureStore.purgeThread(threadId);
        },
        purgeAgentMessages: (id) => agentMessageService.purgeThread(id),
      });
      if (
        purgedCheckoutId !== undefined &&
        persistence.readCodeCheckout(purgedCheckoutId) === undefined
      ) {
        await languageService.removeCheckoutCache(purgedCheckoutId).catch(() => undefined);
      }
      return kept;
    },
  });
  const hostRuntimePlatform =
    process.platform === "darwin" || process.platform === "linux" ? process.platform : undefined;
  // Loopback chain only, like host control: a person at this machine clears
  // a thread's outside-content mark, and nothing else holds this store.
  const externalContentRoutes = createExternalContentRouteHandler({
    windowAuthorityStore,
    clears: new ExternalContentClearStore({
      journal: persistence.journal,
      connection: persistence.connection,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    }),
    withThreadStanding: threadStandingFromMessageQueue(threadMessageQueue),
  });
  const hostMemoryLimits = new HostMemoryLimitsService({
    connection: persistence.connection,
    journal: persistence.journal,
    clock: () => new Date().toISOString(),
    uuid: randomUUID,
    // The guard reads the saved limits at every sample; this takes one now so
    // a lowered limit acts at once instead of at the next scheduled reading.
    onChanged: () => void hostMemoryGuard.sample().catch(() => undefined),
  });
  // The bundle holds host-wide facts: the loopback chain serves a window and
  // the CLI, and the paired-device slot below serves a device the host's own
  // person paired. The route itself refuses every other device. The desktop
  // save writes to a path on this computer and stays on the loopback chain.
  const supportBundleDependencies = {
    windowAuthorityStore,
    ...(options.desktopBridgeSecret === undefined
      ? {}
      : { desktopBridgeSecret: options.desktopBridgeSecret }),
    sources: () => ({
      connection: persistence.connection,
      journal: persistence.journal,
      octantVersion: version,
      providers: () => ({
        instances: persistence.readProviderInstances(),
        observed: providerRuntimeRegistry.observedStates(),
      }),
      ...(options.hostControl?.readServiceLog === undefined
        ? {}
        : { readHostLog: options.hostControl.readServiceLog }),
      readCrashRecords: () => readHostCrashRecords(persistence.dataDirectory),
      checkoutSettings: () => persistence.readCheckoutSettings()?.settings,
      checkoutThreadPolicies: () =>
        persistence.readThreadsWithCheckout().map((thread) => thread.executionPolicy),
      platformCapabilities: options.platformCapabilities ?? [],
      hostDiagnostics: async () =>
        composeHostDiagnostics({ status: await persistence.inspectStatus() }),
      hostHealth: () => {
        const statements = slowStatementTally.read();
        const lag = readEventLoopLagCounters();
        return {
          slowStatementCount: statements.count,
          slowStatementWorstMs: statements.worstMs,
          eventLoopLagCount: lag.count,
          eventLoopLagWorstMs: lag.worstMs,
        };
      },
      languageServerDiagnostics: () => languageService.diagnostics(),
    }),
  };
  const supportBundleDeviceRoutes = createSupportBundleRouteHandler(supportBundleDependencies);
  const supportBundleRoutes = createLoopbackSupportBundleRouteHandler(supportBundleDependencies);

  const personQuitRoutes = createPersonQuitRouteHandler({
    desktopBridgeSecret: options.desktopBridgeSecret,
    dataDirectory: persistence.dataDirectory,
  });
  const hostUpdateStateDirectory =
    options.hostControl?.stateDirectory ?? join(persistence.dataDirectory, "state");
  const hostUpdateConfigDirectory =
    options.hostControl?.configDirectory ?? join(persistence.dataDirectory, "config");
  const hostUpdateInstallRoot =
    options.hostControl?.installRoot ??
    process.env.OCTANT_INSTALL_ROOT ??
    join(hostUpdateStateDirectory, "install");
  const hostUpdatePolicyStore = new HostUpdatePolicyStore({
    path: hostUpdatePolicyPath({ configDirectory: hostUpdateConfigDirectory }),
  });
  const hostUpdateStateStore = new HostUpdateStateStore({
    path: hostUpdateStatePath({ stateDirectory: hostUpdateStateDirectory }),
  });
  const hostWorkCounts = () => {
    const drainStatus = deps.hostDrain.status();
    const drainRunning =
      drainStatus.state === "draining" || drainStatus.state === "timed-out"
        ? drainStatus.running
        : 0;
    return {
      active: Math.max(providerRuntimeRegistry.activeSessionTotal(), drainRunning),
      pendingApprovals:
        (deps.codeOperationRuntime?.ownerApprovals?.().length ?? 0) +
        persistence
          .readProjects()
          .filter((project) => project.type === THREAD_ROUTE.folder)
          .reduce(
            (sum, project) => sum + deps.workRequestService.listPending(project.id).length,
            0,
          ),
    };
  };
  const hostUpdateService = new HostUpdateService({
    hostKind: options.serviceMode === "desktop" ? "desktop" : "headless",
    ...(options.hostId === undefined ? {} : { hostId: options.hostId }),
    currentVersion: () => version,
    currentRing: () =>
      headlessFeed?.ring() ?? persistence.readShellSettings()?.settings.releaseRing ?? "stable",
    platform: process.platform,
    arch: process.arch,
    uid: process.getuid?.() ?? 0,
    stateDirectory: hostUpdateStateDirectory,
    installRoot: hostUpdateInstallRoot,
    resultPath: join(hostUpdateStateDirectory, "host-update-result.json"),
    pendingPath: join(hostUpdateStateDirectory, "host-update-pending.json"),
    environment: resolveHostUpdateEnvironment({
      platform: process.platform,
      dataDirectory: persistence.dataDirectory,
      stateDirectory: hostUpdateStateDirectory,
      installRoot: hostUpdateInstallRoot,
      env: process.env,
    }),
    builds: headlessBuilds,
    feedBaseUrl: () => headlessFeed?.baseUrl,
    policyStore: hostUpdatePolicyStore,
    stateStore: hostUpdateStateStore,
    workCounts: hostWorkCounts,
    drain: deps.hostDrain,
    connection: persistence.connection,
    journal: persistence.journal,
    clock: () => new Date().toISOString(),
    uuid: randomUUID,
  });
  void hostUpdateService.reconcileStartupResult().catch(() => undefined);
  const hostAutoUpdateScheduler =
    options.serviceMode === "desktop"
      ? undefined
      : new HostAutoUpdateScheduler({
          host: {
            hostId: options.hostId ?? String(LOCAL_HOST_ID),
            installRoot: hostUpdateInstallRoot,
            currentVersion: () => version,
            readInstalledStoreVersion: async () => {
              try {
                const text = await readFile(
                  join(hostUpdateInstallRoot, "current", HEADLESS_ARTIFACT_MANIFEST_FILENAME),
                  "utf8",
                );
                return decodeHeadlessArtifactManifest(text).storeVersion;
              } catch {
                return 0;
              }
            },
            workCounts: hostWorkCounts,
            isUpdateInFlight: () => hostUpdateService.isUpdateInFlight(),
            checkAndDownload: (input) => hostUpdateService.checkForScheduler(input),
            startUnattendedInstall: (input) => hostUpdateService.startUnattended(input),
          },
          policyStore: hostUpdatePolicyStore,
          stateStore: hostUpdateStateStore,
        });
  hostAutoUpdateScheduler?.start();
  const desktopHostUpdateRoutes = createDesktopHostUpdateRouteHandler({
    desktopBridgeSecret: options.desktopBridgeSecret,
    readPending: () => hostUpdateService.readDesktopPending(),
    reportUpdate: (report) => hostUpdateService.reportDesktopUpdate(report),
  });
  const hostControlRoutes = createHostControlRouteHandler({
    windowAuthorityStore,
    drain: deps.hostDrain,
    hostUpdate: hostUpdateService,
    diagnostics: composeHostDiagnostics,
    memory: () => hostMemoryGuard.report(),
    restartRecovery: deps.restartRecovery,
    lastBackup: () => newestStoreBackup(persistence.dataDirectory),
    memoryLimits: hostMemoryLimits,
    webSearch: deps.webSearchSettings,
    threadRetention,
    ...(options.hostControl?.servicePolicy === undefined
      ? {}
      : { servicePolicy: options.hostControl.servicePolicy }),
    ...(options.hostControl?.requestOwnerStop === undefined
      ? {}
      : { requestOwnerStop: options.hostControl.requestOwnerStop }),
    ...(options.hostControl?.requestOwnerRestart === undefined
      ? {}
      : { requestOwnerRestart: options.hostControl.requestOwnerRestart }),
    ...(hostRuntimePlatform === undefined
      ? {}
      : {
          dataMap: {
            dataDirectory: persistence.dataDirectory,
            homeDirectory: homedir(),
            platform: hostRuntimePlatform,
            ...(process.env.OCTANT_BROWSER_PROFILES_DIRECTORY === undefined
              ? {}
              : { browserProfilesDirectory: process.env.OCTANT_BROWSER_PROFILES_DIRECTORY }),
            ...(options.credentialBrokerUrl !== undefined && hostRuntimePlatform === "darwin"
              ? {
                  credentialStore: desktopCredentialStore(
                    decodeKeychainServiceFamily(process.env[KEYCHAIN_SERVICE_FAMILY_ENVIRONMENT]) ??
                      "octant",
                  ),
                }
              : {}),
            // Only where Settings can offer the Download button at all.
            speechModelDownloads: appleSpeechOffered(
              options.speechHelperPath === undefined
                ? {}
                : { helperPath: options.speechHelperPath },
            ),
            autoUpdateMode: () => hostUpdateService.cachedPolicyMode(),
            listProjects: () =>
              persistence.readProjects().map((project) => ({
                id: String(project.id),
                name: project.name,
                type: project.type,
                ...(project.type === THREAD_ROUTE.text
                  ? {}
                  : { boundRoot: project.binding.canonicalRoot }),
              })),
          },
        }),
    backup: async (label) => {
      const receipt = await persistence.createVerifiedBackup(label);
      return {
        label,
        migrationVersion: receipt.migrationVersion,
        journalHead: receipt.journalHead,
        byteLength: receipt.byteLength,
      };
    },
    hostExport: createLiveHostExportService({
      hostId: LOCAL_HOST_ID,
      clock: () => new Date().toISOString(),
      threads: threadExportService,
      connection: persistence.connection,
      listProjects: () =>
        persistence.readProjects().map((project) => ({
          projectId: project.id,
          name: project.name,
          type: project.type,
          lifecycle: project.lifecycle,
          ...(project.type === THREAD_ROUTE.text
            ? {}
            : { canonicalRoot: project.binding.canonicalRoot }),
        })),
      listProjectIds: () => persistence.readProjects().map((project) => String(project.id)),
      readProjectMemory: (projectId) => persistence.readProjectMemory(decodeProjectId(projectId)),
      personMemoryEntries: () => personMemory.view().entries,
      personMemorySync: () => personMemory.synchronization.view(),
      instructions: () => ({
        yours: octantInstructions.view(true).instructions,
        orchestration: octantInstructions.view(true).orchestration,
      }),
      projectInstructions: () =>
        octantInstructions.projectInstructions().map((entry) => ({
          projectId: decodeProjectId(entry.projectId),
          instructions: entry.instructions,
        })),
      reviewFlows: () => reviewFlows.document(),
      listCanvases: () =>
        [...persistence.canvasProjection.snapshot().values()].map((entry) => ({
          canvasId: entry.canvasId,
          projectId: entry.currentVersion.definition.provenance.projectId,
          mode: entry.currentVersion.definition.provenance.mode,
          title: entry.currentVersion.definition.title,
          updatedAt: entry.updatedAt,
          definition: entry.currentVersion.definition,
        })),
      readSettings: () => {
        const shell = persistence.readShellSettings()?.settings ?? defaultShellSettings();
        const themeMode = persistence.readThemeSettings()?.settings.mode;
        return {
          textThreadsEnabled: shell.textThreadsEnabled,
          folderThreadsEnabled: shell.folderThreadsEnabled,
          themeMode: themeMode ?? "unknown",
          ...(shell.streamReplies === undefined ? {} : { streamReplies: shell.streamReplies }),
        };
      },
    }),
  });
  // Each of these judges the device itself; the private listener forwards
  // only the paths among them that a device may ask for.
  deps.pairedDeviceRouteSlot.bind([
    providerCredentialRoutes,
    localDeviceAdministrationRoutes,
    hostControlRoutes,
    externalContentRoutes,
    supportBundleDeviceRoutes,
    memberInstallRoutes,
    // Paired browsers and hub guests reach this chain, not the loopback
    // listener's own handlers, so the alert read must be bound here too.
    newDeviceAlertRoutes,
    hubUsageRoutes,
    accessActivityRoutes,
    threadMoveRequestRoutes,
    threadVisitorLinkRoutes,
  ]);
  return {
    childWorkGoing,
    composeHostDiagnostics,
    threadMoveRequestRoutes,
    threadVisitorLinkRoutes,
    externalContentRoutes,
    hostControlRoutes,
    hostUpdateService,
    hostAutoUpdateScheduler,
    sshHostSessions,
    desktopHostUpdateRoutes,
    personQuitRoutes,
    supportBundleRoutes,
    connectHostRoutes,
    hubAdministrationRoutes,
    hubUsageRoutes,
    newDeviceAlertRoutes,
    accessActivityRoutes,
    localDeviceAdministrationRoutes,
    memberInstallRoutes,
    agentAccessAdministrationRoutes,
    agentAccessLoopbackRoutes,
    privateListenerAdministrationRoutes,
    privateListenerController,
    privateListenerSetting,
    providerCredentialRoutes,
    /** Closed with the host's listeners, so a stopping host leaves no public port open. */
    publicEntrance,
    remoteHost,
    secretStoresRoutes,
    stopBackgroundTimers,
    threadRetention,
  };
}

export type RemoteWiring = ReturnType<typeof wireRemote>;

import type { NavigatorStopSlot } from "../navigatorAssistant/navigatorTools";
import { ownerApprovalContext } from "../hub/ownerApprovalFile";
import { RemotePortForwardService } from "../remote/remotePortForwardService";
import { createOwnerApprovalHost } from "../hub/ownerApprovalHost";
import { createOwnerApprovalJournal } from "../hub/ownerApprovalJournal";
import type { WorkRequestStateWiring } from "./workRequestState";
import { CodeService } from "../code/codeService";
import { randomUUID } from "node:crypto";
import { homedir, networkInterfaces } from "node:os";
import { join } from "node:path";
import { readPrivateListener } from "../hub/privateListenerReading";
import { createHeadlessBuilds, headlessBuildFeedFor } from "../shield/headlessBuilds";
import { MemberInstallService, MemberServerWork } from "../shield/memberInstall";
import { createMemberInstallRouteHandler } from "../shield/memberInstallRoutes";
import { MemberUpkeepService } from "../shield/memberUpkeep";
import { hubMemberAt, readMemberHello, rosterListsListener } from "../hub/memberHello";
import {
  type AgentRunId,
  AgentRunParentThreadId,
  type CodeThreadId,
  decodeChatAttachmentId,
  decodeChatThreadId,
  decodeAgentAccessCommand,
  decodeCodeThreadId,
  decodeImageArtifactId,
  decodeImageGenerationScopeId,
  decodeImageJobId,
  type ImageGenerationScopeId,
  decodeCanvasId,
  decodeCanvasVersionId,
  decodeWindowId,
  decodeProjectId,
  decodeThreadMessageQueueCommand,
  decodeThreadMessageQueueScope,
  decodeWorkThreadId,
  type EventActor,
  LOCAL_HOST_ID,
  HubMemberId,
  ThreadRetentionThreadId,
  decodeCodeCommand,
  personalSignInRefusals,
  type HostRestartRecovery,
  type MovedThreadReference,
} from "@octant/contracts";
import { Effect, Schema } from "effect";
import { StableHostId } from "@octant/contracts/remote-access";
import {
  decodeBrowserCaptureId,
  decodeBrowserThreadId,
} from "@octant/contracts/browser-automation";
import { REMOTE_ACCESS_PROTOCOL_VERSION } from "@octant/contracts/remote-access";
import { canvasOutsideContentWriters } from "../canvas/canvasOutsideContentMark";
import { conversationInputSource } from "./conversationInputs";
import type { ThreadPartsDestination, ThreadPartsSource } from "../hub/movedThreadParts";
import { recognizedManagedWorktreeRoots } from "../code/managedWorktreeService";
import {
  recognizedManagedWorktreeSetRoots,
  type ManagedWorktreeSetReceiptStore,
} from "../code/managedWorktreeSetReceiptStore";
import { resolveCodeCheckoutRoot } from "../code/codeCheckoutRootResolver";
import {
  purgeThreadArtifacts,
  removeMirrorFiles,
  type MirrorFileCandidate,
} from "../persistence/threadArtifactPurge";
import { readHostIdentity, readRemoteAccessPaused } from "../persistence/remoteAccessProjection";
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
  permissionModeOfWorkAccess,
  threadAccessOf,
  workThreadAccessOfMode,
} from "@octant/domain/guardrail-policy";
import { makeProviderKeyReferenceReader } from "../providers/credentialBrokerClient";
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
  buildHandoverSummaryPrompt,
  defaultShellSettings,
  enabledModes,
  isAgentRunActiveStatus,
  privateListenerAddresses,
  readPairingCode,
  rosterMemberWebOrigin,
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
import { createPersonQuitRouteHandler } from "../personQuit";
import {
  createLoopbackSupportBundleRouteHandler,
  createSupportBundleRouteHandler,
} from "../supportBundleRoutes";
import { readEventLoopLagCounters } from "../eventLoopLag";
import { slowStatementTally } from "../persistence/slowStatementLog";
import { desktopCredentialStore } from "../hostDataMap";
import { appleSpeechOffered } from "../speech/appleSpeechEngine";
import { HostMemoryLimitsService } from "../hostMemoryLimitsService";
import { ThreadRetentionService } from "../threadRetentionService";
import { createLiveHostExportService } from "../hostExportService";
import { createAgentRemoteDelegation, heldToStartingMember } from "../hub/agentRemoteDelegation";
import { plainComputerName } from "../siblingThreads/threadLifecycleService";
import { createDelegationJournal } from "../hub/delegationJournal";
import { createDelegationStateStore, delegationAcceptingSwitch } from "../hub/delegationStateStore";
import { DelegatingSpokeService } from "../hub/delegatingSpokeService";
import {
  DelegationResultDeliveryService,
  createCodeDelegationResultDeliveryPort,
  createWorkDelegationResultDeliveryPort,
} from "../hub/delegationResultDeliveryService";
import { PeerDelegationService, peerFollowUpNote } from "../hub/peerDelegationService";
import { createPeerDelegationRouteHandler } from "../hub/peerDelegationRoutes";
import { createWorkDelegationHost } from "../hub/workDelegationHost";
import { LinkedWorkers } from "../coordinator/linkedWorkers";
import { MemberLoad } from "../hub/memberLoad";
import { createCodeDelegationHost, delegationHostByProjectType } from "../hub/codeDelegationHost";
import {
  createCodeDelegationServices,
  providerForDelegatedModel,
} from "../hub/codeDelegationServices";
import { createDelegatedThreadRequests } from "../hub/delegatedThreadRequests";
import { turnTakesHelperQuestion } from "../agentRun/helperQuestionDeliveryService";
import { journalThreadMessageSteered } from "../messageQueue/threadMessageSteeredRecord";
import type { CodeRouteService } from "../codeRoutes";
import { createHubAdministrationRouteHandler } from "../hub/hubAdministrationRoutes";
import { holdMemberThreadsToGrant as holdThreadsToPeerGrant } from "../hub/peerGrantHold";
import { createHubLinkRouteHandler } from "../hub/hubLinkRoutes";
import { AgentAccessService } from "../agentAccess/agentAccessService";
import { createAgentAccessAdministrationRouteHandler } from "../agentAccess/agentAccessAdministrationRoutes";
import {
  createAgentGrantRouteHandler,
  type AgentGrantRoutes,
} from "../agentAccess/agentGrantRoutes";
import { createAgentAccessListenerRouteHandler } from "../agentAccess/agentAccessRoutes";
import { AgentEventRoutes } from "../agentAccess/agentEventRoutes";
import { AgentEventWebhooks, webhookOrigins } from "../agentAccess/agentEventWebhooks";
import { AgentMilestoneEvents, milestoneCursorKey } from "../agentAccess/agentMilestoneEvents";
import {
  chatTurnProviders,
  createAgentSession,
  type AgentSessionDependencies,
} from "../agentAccess/agentAccessSession";
import { stopAgentTurn } from "@octant/cli/agent-tools";
import { createHubOwnerRouteHandler } from "../hub/hubOwnerRoutes";
import { createNewDeviceAlertRouteHandler } from "../hub/newDeviceAlertRoutes";
import { PairedDeviceAlerts, type PairedDevice } from "../remote/pairedDeviceAlerts";
import { OwnerCredentialCopyService } from "../hub/ownerCredentialCopy";
import { createProviderCredentialCopyBroker } from "../hub/ownerCredentialBroker";
import { createOwnerPostureHost } from "../hub/ownerPostureHost";
import { createOwnerThreadWakeHost } from "../hub/ownerThreadWakeHost";
import { createPeerCredentialRouteHandler } from "../hub/peerCredentialRoutes";
import { createChatThreadMoveHost } from "../hub/chatThreadMoveHost";
import { createCodeThreadMoveHost, sharesRepository } from "../hub/codeThreadMoveHost";
import { createWorkThreadMoveHost } from "../hub/workThreadMoveHost";
import { workThreadFolderOf } from "../hub/workThreadMoveFolder";
import { threadMoveHostsByMode } from "../hub/threadMoveHostsByMode";
import type { MovedThreadHistory } from "../hub/movedThreadHistory";
import type { ManagedWorktreeReceiptStore } from "../code/managedWorktreeReceiptStore";
import type { LiveTurnRegistry } from "../liveTurn/liveTurnRegistry";
import type { ThreadMoveHolds } from "../hub/threadMoveHolds";
import { createThreadMoveJournal } from "../hub/threadMoveJournal";
import { KeptWorktreeRemoval } from "../hub/keptWorktreeRemoval";
import { removeMovedOutWorktree } from "../hub/codeThreadMoveGit";
import { windowShowsDepartedThread } from "../hub/departedThreadWindow";
import { createThreadMoveRouteHandler } from "../hub/threadMoveRoutes";
import { createThreadMoveAdministrationRouteHandler } from "../hub/threadMoveAdministrationRoutes";
import { createThreadMoveRequestRouteHandler } from "../hub/threadMoveRequestRoutes";
import { ThreadMoveRequests, movedThreadContinuationPrompt } from "../hub/threadMoveRequests";
import {
  ACTING_FOR_ANOTHER_COMPUTER,
  actsForAnotherComputer as actsForAnotherComputerHere,
  ComputerLinkRequests,
  NO_SUCH_COMPUTER,
  forgetComputer,
} from "../environment/computerLinkRequests";
import { ThreadMoveService } from "../hub/threadMoveService";
import { HandoverClaims, ThreadHandovers } from "../hub/threadHandovers";
import { HandoverExchange } from "../hub/handoverExchange";
import { createHandoverRouteHandler } from "../hub/handoverRoutes";
import {
  findHandoverBranches,
  readHandoverNote,
  remoteNamedFor,
} from "../hub/codeThreadHandoverGit";
import {
  branchExists,
  defaultRemoteBranch,
  remoteFetchUrl,
  repositoryRemotes,
} from "../hub/codeThreadMoveGit";
import { createThreadMoveSenders } from "../hub/threadMoveSenders";
import { createHubMemberSenders } from "../hub/memberSenders";
import { createPersonMemorySyncTransport } from "../personMemory/personMemorySyncTransport";
import { createPeerThreadActionsHost } from "../hub/peerThreadActionsHost";
import type { WorkThreadActionsSlot } from "../siblingThreads/crossProjectLaunch";
import { createPeerThreadActionsJournal } from "../hub/peerThreadActionsJournal";
import { createPeerThreadsJournal } from "../hub/peerThreadsJournal";
import { createPeerThreadsRouteHandler } from "../hub/peerThreadsRoutes";
import { PeerThreadsService } from "../hub/peerThreadsService";
import { createRemoteThreadsClient } from "../hub/remoteThreadsClient";
import {
  createPeerThreadsHostPort,
  type HostSiblingThreadsSlot,
} from "../siblingThreads/hostSiblingThreadSource";
import { createThreadMoveTicketClient } from "../hub/threadMoveTicketClient";
import {
  hostThreads,
  queueSendsNext,
  ThreadMovesFromWindow,
  type ThreadWorkStop,
} from "../hub/threadMovesFromWindow";
import type { ThreadMoveStatePort } from "../hub/threadMoveStateStore";
import type { ChatService } from "../chat/chatService";
import { OwnerUnlockService } from "../hub/ownerUnlock";
import { PairedMergeUnlockService } from "../hub/pairedMergeUnlock";
import { hubActScopeFromHost, type HubActScopeSlot } from "../hub/hubActScope";
import { OwnerApprovalAnswerUnlock } from "../hub/ownerApprovalAnswerUnlock";
import { createHubMembershipJournal } from "../hub/hubMembershipJournal";
import { FailoverService } from "../hub/failoverService";
import { HubService, type HubPairingPort } from "../hub/hubService";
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
  servesPublicEntrance,
  servingRosterMemberIds,
  servingRosterMembers,
  setServeWhileStandingIn,
  standbyPublicUrls,
} from "../hub/publicStandIn";
import { visitorThreadSource } from "../hub/visitorThreadSources";
import { visitorViewer } from "../hub/visitorViewer";
import { ExternalContentIngestionStore } from "../context/externalContentIngestionStore";
import { SpokeWakeService } from "../hub/spokeWakeService";
import { createUdpWakeOnLanPort } from "../hub/wakeOnLan";
import { WakeService } from "../hub/wakeService";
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
  decodeKeychainServiceFamily,
  KEYCHAIN_SERVICE_FAMILY_ENVIRONMENT,
  readHostCrashRecords,
  type HostRuntimeDiagnostics,
} from "@octant/host-runtime";
import { MAX_JSON_REQUEST_BODY_SIZE, type ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { BrowserWiring } from "./browser";
import type { FoundationsWiring } from "./foundations";
import { type AgentRunsWiring, authorizeAgentRunParentThread } from "./agentRuns";
import type { HarnessWiring } from "./harness";
import type { HarnessStateWiring } from "./harnessState";
import { checkDelegationParent } from "../hub/delegationParentCheck";
import type { IntegrationsWiring } from "./integrations";
import type { ComputerUseWiring } from "./computerUse";
import type { CodeWiring } from "./code";
import type { CodeRuntimeWiring } from "./codeRuntime";
import type { ProvidersWiring } from "./providers";
import type { WorkspaceWiring } from "./workspace";
import type { CodeToolingWiring } from "./codeTooling";
import type { WorkWiring } from "./work";
import type { CanvasWiring } from "./canvas";
import type { AutomationWiring } from "./automation";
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
/** How often a continued handover's report is sent again until its source confirms the erase. */
const HANDOVER_REPORT_RETRY_MS = 60_000;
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
  readonly onSecretStoreLinkChange?: () => void;
  /** Bound here once the agent access service exists; the product chain asks it. */
  readonly agentGrantRouteSlot: { readonly bind: (routes: AgentGrantRoutes) => void };
  /** Bound here with the routes this wiring builds that a paired device reaches. */
  readonly pairedDeviceRouteSlot: {
    readonly bind: (routes: ReadonlyArray<PairedDeviceRoutes>) => void;
  };
  readonly hostSiblingThreadsSlot?: HostSiblingThreadsSlot;
} & Pick<ServerStart, "options" | "persistence" | "serve" | "startedAt" | "version"> &
  Pick<
    HarnessWiring,
    "beginGoogleCliChange" | "hostDrain" | "shieldServerStore" | "webSearchSettings"
  > &
  Pick<
    AuthorityWiring,
    | "browserCaptureStore"
    | "browserCaptures"
    | "personMemory"
    | "withholdThreadFromPersonMemory"
    | "octantInstructions"
    | "windowAuthorityStore"
  > &
  Pick<
    AgentRunsWiring,
    | "agentRunAdmission"
    | "agentRunOrchestration"
    | "externalContentIngestionStore"
    | "parentRunsAtFullAccess"
    | "remoteDelegationHolder"
    | "threadStandingAnswers"
  > &
  Pick<
    HarnessStateWiring,
    | "nativeHarnessApprovals"
    | "nativeHarnessQuestions"
    | "nativeHarnessSessions"
    | "serverAttachmentCleanup"
    | "serverConnection"
  > &
  Pick<IntegrationsWiring, "agentMessageService" | "githubAdmittedHosts" | "toolEgressRules"> &
  Pick<ComputerUseWiring, "webAssets"> &
  Pick<CodeWiring, "codeAttachments" | "codeProjectAccess" | "workAttachments"> &
  Pick<
    ProvidersWiring,
    | "chatAttachmentStore"
    | "credentialBroker"
    | "credentialResolver"
    | "extensionApiService"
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
    CodeToolingWiring,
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
    WorkWiring,
    | "workThreadWakeupPort"
    | "threadExportService"
    | "threadHandOffProvider"
    | "threadMessageQueue"
    | "onWorkTurnCancelled"
    | "workThreadServiceWithWorkflows"
    | "workThreadService"
    | "workTurnService"
    | "observeWorkThreadRuntime"
  > &
  Pick<
    CanvasWiring,
    | "canvasNetworkAccess"
    | "canvasRoutes"
    | "canvasPublicShareService"
    | "canvasService"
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
    | "workThreadProjection"
    | "workTurnProjection"
    | "resolveThreadStrict"
    | "resolveProjectStrict"
    | "codeBoardEventStore"
  > &
  Pick<
    FoundationsWiring,
    | "codeRepository"
    | "externalLinkedWorktrees"
    | "hostMemoryGuard"
    | "personDevices"
    | "providerRuntimeRegistry"
  > &
  Pick<
    CodeRuntimeWiring,
    | "codeOperationRuntime"
    | "codeService"
    | "onCodeTurnCancelled"
    | "codeThreadActionsFor"
    | "codeThreadWakeupPort"
  > &
  Pick<WorkRequestStateWiring, "workRequestRuntime" | "workRequestService"> & {
    readonly chatService: ChatService;
    /** Work's thread actions and launch host, which another member's agent acts through here. */
    readonly workThreadActionsSlot?: WorkThreadActionsSlot;
    /** The Code route service a delegated Code thread is created and started through. */
    readonly routeCodeService: Pick<
      CodeRouteService,
      "execute" | "read" | "stageEvidence" | "executeOperation" | "conversationWindow"
    >;
    readonly liveTurns: LiveTurnRegistry;
    readonly managedWorktreeReceipts: ManagedWorktreeReceiptStore;
    readonly managedWorktreeSetReceipts?: ManagedWorktreeSetReceiptStore;
    readonly movedThreadHistory: MovedThreadHistory;
    /** Threads a move holds: frozen here while leaving, or arriving and not yet committed. */
    readonly threadMoveHolds: ThreadMoveHolds;
    readonly threadMoveState: ThreadMoveStatePort;
    /**
     * Tells phones through the phone notification path: owner phones that a
     * move waits, every phone that a new device joined or paired.
     */
    readonly threadNotifications: Pick<
      ThreadNotificationDeliveryService,
      "notifyMoveWaiting" | "notifyDeviceJoined"
    >;
    readonly liveStatusNotifications?: Pick<
      LiveStatusDeliveryService,
      "endDeviceBestEffort" | "refreshDevice"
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
    withholdThreadFromPersonMemory,
    octantInstructions,
    hubPushHandoffSlot,
    webhookEventSourceSlot,
    webhookEndpointSlot,
    pairedMergeUnlockSlot,
    hubActScopeSlot,
    nativeHarnessSessions,
    serverAttachmentCleanup,
    remoteDelegationHolder,
    threadStandingAnswers,
    canvasNetworkAccess,
    canvasPublicShareService,
    canvasRoutes,
    canvasVersionImages,
    forgetPurgedCanvasImages,
    chatAttachmentStore,
    codeAttachments,
    codeProjectAccess,
    credentialBroker,
    credentialResolver,
    externalContentIngestionStore,
    extensionApiService,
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
    onWorkTurnCancelled,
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
    workAttachments,
    workThreadProjection,
    workThreadServiceWithWorkflows,
    workThreadService,
    workTurnService,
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
      const projectId = persistence.readCodeThread(threadId)?.projectId;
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
      void publicEntranceBound?.reconcile().catch(() => undefined);
    },
    standInFrozen: () => {
      relaysBound?.hub.closeAll();
    },
    deviceRemoved: (deviceId: string) =>
      void relaysBound?.spoke.deviceRemoved(deviceId).catch(() => undefined),
    deviceKeyRotated: () => {
      // Drain rather than immediately destroying so a device rotating its key
      // over the hub relay still receives the rotation receipt before the old
      // tunnel closes.
      relaysBound?.spoke.sweep("after-response");
      void relaysBound?.spoke.publish().catch(() => undefined);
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
      const gateway = createRemoteGateway({
        ...services,
        ownerDeviceActsAsPerson: deps.personDevices.ownerDeviceActsAsPerson,
        listenerKeyTransition: () => listenerCertificates.transition(),
        refreshRoutes: () => privateListenerController.refreshRoutes(),
        productDispatch: services.productDispatch ?? authenticatedProductDispatch,
        hubLink:
          services.hubLink ??
          (async (request, facts) =>
            (await hubLinkRoutes(request, facts)) ??
            (await peerDelegationRoutes(request)) ??
            (await peerThreadsRoutes(request)) ??
            (await personMemorySync.route(request, facts)) ??
            (await peerCredentialRoutes(request)) ??
            (await threadMoveRoutes(request)) ??
            (await handoverRoutes(request)) ??
            hubOwnerRoutes(request)),
        pushStatus:
          services.pushStatus ??
          (() => pushSenderService.pushStatusForPhone(spokePushService.granted())),
        onBeforeClearLiveStatus:
          services.onBeforeClearLiveStatus ??
          ((input) => deps.liveStatusNotifications?.endDeviceBestEffort(input)),
        onPushTokenPreferencesChanged:
          services.onPushTokenPreferencesChanged ??
          ((input) => deps.liveStatusNotifications?.refreshDevice({ ...input, forceRedraw: true })),
        onLiveStatusTokenChanged:
          services.onLiveStatusTokenChanged ??
          ((input) => deps.liveStatusNotifications?.refreshDevice({ ...input, forceRedraw: true })),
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
        agentAccess: (request, facts, pauseSignal) =>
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
  // Making a registered server an Octant computer: installed over its SSH
  // connection and joined to this hub, whose pairing decides the one claim
  // whose comparison code the server printed. A build the person placed is
  // used; otherwise one is downloaded from this computer's ring through the
  // updater's own feed, trusted only by its signed listing.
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
    hub: {
      readiness: () => {
        if (hubService.status().enabled) {
          return readPrivateListener(privateListenerController.status()).status === "private"
            ? { status: "ready", hubName: resolveHubIdentity().displayName }
            : {
                status: "refused",
                reason: "hub-unavailable",
                message:
                  "This computer's listener is not running on a Tailscale or private network address, so its hub cannot make a join code. Turn it on in Settings › Remote access.",
              };
        }
        return hubStateStore.load().link === undefined
          ? {
              status: "refused",
              reason: "no-hub",
              message:
                "This computer is not a hub. Turn on the hub role in Settings › Remote access, then try again. Pairing a server with this computer without a hub is not built yet.",
            }
          : {
              status: "refused",
              reason: "not-the-hub",
              message:
                "This computer is a member of a hub, not the hub. Make the server an Octant computer from the hub's own window, where its join is approved.",
            };
      },
      mintJoinCode: () => {
        const minted = hubService.mintJoinCode({ owner: false });
        const reading = minted.status === "minted" ? readPairingCode(minted.code) : undefined;
        if (minted.status === "refused" || reading?.status !== "read") {
          return {
            status: "refused",
            message:
              "This computer's hub could not make a join code. Check its listener in Settings › Remote access, then try again.",
          };
        }
        return { status: "minted", code: minted.code, ticketId: reading.contents.ticketId };
      },
      pendingComparisonCode: (ticketId) =>
        currentRemoteGateway
          ?.localDeviceAdministration()
          ?.listPendingPairings()
          .find((claim) => String(claim.ticketId) === ticketId)?.comparisonCode,
      approve: (ticketId, actor) => {
        const administration = currentRemoteGateway?.localDeviceAdministration();
        if (administration === undefined) return false;
        try {
          // A window's approval is the host's own record, as the pairing
          // route writes it; a paired device's names that device.
          administration.approvePairing({
            ticketId,
            ...(actor.kind === "remote-device" ? { actor } : {}),
          });
          return true;
        } catch {
          return false;
        }
      },
      memberAt: (listener) => {
        const member = hubMemberAt(hubStateStore, listener);
        return member === undefined
          ? undefined
          : Schema.decodeUnknownSync(HubMemberId)(member.memberId);
      },
      deny: (ticketId, actor) => {
        try {
          currentRemoteGateway?.localDeviceAdministration()?.denyPairing({
            ticketId,
            reasonCode: "comparison-mismatch",
            ...(actor.kind === "remote-device" ? { actor } : {}),
          });
        } catch {
          // A claim already decided or gone is not approved either way.
        }
      },
    },
    journal: deps.shieldServerStore,
    uuid: randomUUID,
    now: Date.now,
  });
  // Updating such a member and removing Octant from it, over the same
  // connection; this hub reads the updated member's signed hello and removes
  // a member that could not leave by itself.
  const rosterLists = (memberId: HubMemberId): boolean =>
    hubStateStore
      .load()
      .hub?.roster?.roster.members.some(
        (member) => String(member.memberId) === String(memberId),
      ) === true;
  const memberUpkeep = new MemberUpkeepService({
    servers: () => deps.shieldServerStore.servers(),
    connection: deps.serverConnection,
    builds: headlessBuilds,
    hub: {
      listed: (listener) => rosterListsListener(hubStateStore, listener),
      hellosFrom: (listener) => hubMemberAt(hubStateStore, listener) !== undefined,
      readHello: async (listener) => {
        const member = hubMemberAt(hubStateStore, listener);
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
  const memberInstallRoutes = createMemberInstallRouteHandler({
    windowAuthorityStore,
    service: memberInstalls,
    upkeep: memberUpkeep,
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
    // Placement advice: the load level the status read and the Project list
    // report, and whether this member takes delegated work.
    placement: {
      load: () => memberLoad.level(),
      accepting: () => delegationAcceptingSwitch(delegationState).read(),
    },
    now: Date.now,
  });
  // A member that cannot reach the hub for the failover time tries the standbys,
  // and a named standby that sees no hub starts standing in. Off for a host that
  // is not a hub member: the look does nothing without a link.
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
  scheduleBackgroundInterval(
    () => void failoverService.tick().catch(() => undefined),
    FAILOVER_LOOK_MS,
  );
  // The wake service is off until the person turns it on in the hub's window; its
  // looks do nothing while it is off. A spoke reports only if its hub grant ticks Wake.
  const wakeService = new WakeService({
    state: hubStateStore,
    identity: resolveHubIdentity,
    transport: hubTransport,
    wakeOnLan: createUdpWakeOnLanPort(),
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
    routines: () =>
      persistence.automationProjection.listDefinitions().map((definition) => ({
        id: String(definition.id),
        enabled: definition.lifecycle === "enabled",
        nextDueAt: definition.nextDueAt,
      })),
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
      enabled: () => pushSenderService.enabled(),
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
  hubPushHandoffSlot.bind({
    granted: () => spokePushService.granted(),
    hand: (delivery) => spokePushService.hand(delivery),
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
    state: hubStateStore,
    identity: resolveHubIdentity,
    transport: hubTransport,
    record: recordHubMembership,
    now: Date.now,
  });
  const spokeProvisionService = new SpokeProvisionService({
    state: hubStateStore,
    identity: resolveHubIdentity,
    transport: hubTransport,
    spoke: spokeLinkService,
    ports: createProvisionHostPorts({
      shell: {
        currentRing: () => persistence.readShellSettings()?.settings.releaseRing,
        setReleaseRing: (ring) => shellService.setReleaseRing(ring),
      },
      extensions: { execute: (command) => extensionApiService.execute(command) },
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
          if (project?.type !== "work" || project.lifecycle !== "active") return undefined;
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
          const settings = workThreadProjection.settings();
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
    state: hubStateStore,
    identity: resolveHubIdentity,
    transport: hubTransport,
    record: recordHubMembership,
    now: Date.now,
  });
  const spokeSignInService = new SpokeSignInService({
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
  // This host's public entrance (decisions H29 and H30): off until a window turns
  // it on, closed while remote access is paused, and served only by the acting
  // hub; a member forwards to it. No feature is plugged in yet, so every route
  // but health answers 404.
  // Webhook receipt (decisions H33 to H35): the acting hub checks and queues
  // deliveries; a spoke whose person ticked Public owns each endpoint, checks
  // each delivery again, and its routines read them through the webhook source.
  // The hub serves the entrance; a standby serves it only while it stands in and
  // its own person chose to (decision H30).
  const servesPublicNow = () =>
    servesPublicEntrance({
      hubEnabled: hubService.status().enabled,
      state: hubStateStore.load(),
    });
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
    publicGranted: () => spokeLinkService.hubMayUse("public").status === "allowed",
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
    publicOrigin: () =>
      hubService.status().enabled
        ? hubPublicOrigin(
            hubStateStore.load(),
            hubService.hubMemberId(),
            publicEntrance.funnelName(),
          )
        : undefined,
  });
  // Visitor links (decisions H31 and H32): the spoke that owns a thread signs
  // each link and decides every fetch; the acting hub checks the grant and the
  // browser's proof, then asks the spoke. Send taints the thread as the
  // person's own act before the comment reaches it.
  const visitorTaint = new ExternalContentIngestionStore({
    journal: persistence.journal,
    connection: persistence.connection,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
  });
  const spokeVisitors = new SpokeVisitorService({
    state: hubStateStore,
    publicGranted: () => spokeLinkService.hubMayUse("public").status === "allowed",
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
        memberId: hubStateStore.load().link?.selfMemberId,
        publicKey: identity.signing.hostPublicKey,
        sign: (payload) => identity.signing.signHostPayload(payload),
      };
    },
    source: visitorThreadSource(
      () => persistence.connection,
      (threadId) =>
        deps.codeService instanceof CodeService ? deps.codeService.threadActivity(threadId) : {},
      {
        thread: (threadId) => deps.workThreadProjection.read(threadId),
        turns: (threadId) => deps.workTurnProjection.listForThread(threadId),
        liveReplyText: (requestId) => workTurnService.liveReplyText(requestId),
        activity: (threadId) => deps.observeWorkThreadRuntime(threadId),
      },
    ),
    taint: (input) => {
      const result = visitorTaint.record({
        threadId: input.threadId,
        provenance: { origin: "external-content", sourceLabel: "visitor-comment" },
        contentReference: input.contentReference,
        correlationId: randomUUID(),
        authorized: true,
      });
      return result.kind === "recorded" || result.kind === "already-recorded";
    },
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
    standingIn: () => !hubService.status().enabled && servesPublicNow(),
    remoteAccessPaused: () => readRemoteAccessPaused(persistence.connection),
    hubMemberId: () => hubService.hubMemberId(),
    rosterFingerprintFor: (memberId) =>
      servingRosterMembers(hubStateStore.load()).find(
        (member) => String(member.memberId) === memberId,
      )?.identityKeyFingerprint,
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
      hubService.status().enabled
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
    standingIn: () => !hubService.status().enabled && servesPublicNow(),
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
      hubService.status().enabled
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
    relayGranted: () =>
      hubStateStore.load().link?.removed !== true &&
      spokeLinkService.hubMayUse("relay").status === "allowed",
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
    // Read at each request: the delegation state is opened below.
    delegationAccepting: {
      read: () => delegationAcceptingSwitch(delegationState).read(),
      set: (accepting) => delegationAcceptingSwitch(delegationState).set(accepting),
    },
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
  // Delegation between spokes: the receiving side starts an ordinary Work
  // thread under this host's own scope, and the sending side checks this host's
  // rules for the parent thread before it asks another member.
  const delegationState = createDelegationStateStore(
    providerDataDirectory,
    options.authorityStateFiles?.delegations,
  );
  const recordDelegation = createDelegationJournal({
    journal: persistence.journal,
    connection: persistence.connection,
    hostId: () => String(resolveHubIdentity().hostId),
    localActorId: OCTANT_LOCAL_ACTOR_ID,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
  });
  /**
   * A delegated thread's newest turn: its id, and the key its transcript
   * records steered words under (the Work turn's request, the Code turn).
   */
  const newestDelegatedTurn = (
    mode: "work" | "code",
    threadId: string,
  ): { readonly turnId: string; readonly turnKey: string } | undefined => {
    if (mode === "work") {
      const turn = deps.workTurnProjection.latestForThread(decodeWorkThreadId(threadId));
      return turn === undefined
        ? undefined
        : { turnId: String(turn.turnId), turnKey: String(turn.requestId) };
    }
    const started = persistence.journal.latestThreadEvents({
      aggregateType: "code-operation",
      threadId,
      kind: "conversation-turn-started",
      limit: 1,
    })[0];
    return started === undefined
      ? undefined
      : { turnId: String(started.aggregateId), turnKey: String(started.aggregateId) };
  };
  /**
   * Steers the sender's follow-up into a delegated thread's running turn,
   * framed as host-relayed words apart from the person's, and records it as
   * the sender's agent. A turn under the provider's own reviewer takes none.
   */
  const steerDelegatedTurn =
    (mode: "work" | "code") =>
    async (threadId: string, turnId: string, message: string, sender: EventActor) => {
      // The live turn must still be the delegated one: a person may have
      // started their own since the host checked. The transcript key comes
      // from the same read, so the line lands on the turn that was checked.
      const newest = newestDelegatedTurn(mode, threadId);
      if (newest === undefined || newest.turnId !== turnId) return "not-steered" as const;
      const live = deps.liveTurns.connection(threadId);
      const steer = live?.connection.steer;
      if (live === undefined || steer === undefined || !turnTakesHelperQuestion(live))
        return "not-steered" as const;
      const outcome = await Effect.runPromise(
        steer({
          sessionId: live.sessionId,
          message: peerFollowUpNote(message),
          source: "agent-result",
        }).pipe(Effect.catch(() => Effect.succeed("unsupported" as const))),
      );
      if (outcome !== "steered") return "not-steered" as const;
      try {
        const record = journalThreadMessageSteered(persistence.journal, {
          mode,
          threadId,
          turnKey: newest.turnKey,
          messageId: randomUUID(),
          body: message,
          steeredAt: new Date().toISOString(),
          uuid: randomUUID,
          actor: sender,
        });
        // Work keeps its turns in memory; the journal rebuilds them at start.
        if (mode === "work") workTurnService.showSteeredMessage(record);
      } catch (error) {
        // The runtime already took the message; only the transcript line is lost.
        console.error("[peer-delegation] The steered follow-up was not recorded.", error);
      }
      return "steered" as const;
    };
  // Each Project goes to the host for its type: Work as before, and Code
  // only into a Project its person marked as taking delegated Code work.
  const peerDelegationHost = delegationHostByProjectType({
    readType: (projectId) => persistence.readProject(projectId)?.type,
    work: createWorkDelegationHost({
      readProject: (projectId) => persistence.readProject(projectId),
      isWorkEnabled: () =>
        enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
          "work",
        ),
      threads: {
        execute: async (scope, command) =>
          workThreadServiceWithWorkflows.execute(scope, command as never),
        bootstrap: async (scope) => workThreadServiceWithWorkflows.bootstrap(scope),
      },
      turns: {
        startFirstTurn: async (scope, command, startOptions) =>
          workTurnService.startFirstTurn(scope, command, startOptions),
        turns: async (scope, threadId) => workTurnService.turns(scope, threadId),
        cancelFirstTurn: async (scope, command) => workTurnService.cancelFirstTurn(scope, command),
      },
      scope: ROUTINE_HOST_SCOPE_ID,
      helperRunRefusal: (providerInstanceId) =>
        personalSignInRefusals(providerInstanceNamed(providerInstanceId))?.refusesHelperRuns,
      chooseProvider: (projectId, choice, instanceId) => {
        const project = persistence.readProject(projectId);
        return project === undefined
          ? undefined
          : providerForDelegatedModel({
              project,
              instances: persistence.readProviderInstances(),
              providerOrder: persistence.readProviderDefaults().providerOrder ?? [],
              catalogs: persistence.readProviderCatalogs?.() ?? [],
              choice,
              ...(instanceId === undefined ? {} : { instanceId }),
            });
      },
      strict: (projectId) => deps.resolveProjectStrict(String(projectId)),
      onDelegatedThreadCreated: withholdThreadFromPersonMemory,
      readThread: (threadId) => {
        let thread;
        try {
          thread = deps.workThreadProjection.read(decodeWorkThreadId(threadId));
        } catch {
          return undefined;
        }
        return thread === undefined
          ? undefined
          : {
              projectId: thread.projectId,
              bindingRevisionId: thread.bindingRevisionId,
              workingDirectory: thread.workingDirectory,
              providerInstanceId: String(thread.providerInstanceId),
              modelId: String(thread.modelId),
              done: thread.completionConfirmed === true || thread.completedAt !== undefined,
              archived: thread.lifecycle !== "active",
            };
      },
      steer: steerDelegatedTurn("work"),
    }),
    code: createCodeDelegationHost(
      createCodeDelegationServices({
        scope: ROUTINE_HOST_SCOPE_ID,
        readProject: (projectId) => persistence.readProject(projectId),
        readProviderInstances: () => persistence.readProviderInstances(),
        readProviderDefaults: () => persistence.readProviderDefaults(),
        readProviderCatalogs: () => persistence.readProviderCatalogs?.() ?? [],
        remoteUrl: remoteFetchUrl,
        admittedGithubHosts: () => deps.githubAdmittedHosts.current(),
        defaultRemoteBranch,
        strict: (projectId) => deps.resolveProjectStrict(String(projectId)),
        code: deps.routeCodeService,
        steer: steerDelegatedTurn("code"),
      }),
    ),
    // A delegated thread's reads and stops go back to the host that made it.
    codeThreads: {
      has: (threadId) => {
        try {
          return persistence.readCodeThread(decodeCodeThreadId(threadId)) !== undefined;
        } catch {
          return false;
        }
      },
    },
  });
  const peerDelegationRoutes = createPeerDelegationRouteHandler({
    delegation: new PeerDelegationService({
      authenticate: (input) => spokeLinkService.authenticatePeer(input),
      currentPeer: (memberId) => spokeLinkService.currentPeer(memberId),
      host: peerDelegationHost,
      projects: () =>
        persistence
          .readProjects()
          .filter((project) => project.lifecycle === "active")
          .map((project) => ({ projectId: project.id, name: project.name })),
      sharesRepository: async (projectId, remotes) => {
        const project = persistence.readProject(projectId);
        return project?.type === "code"
          ? sharesRepository(remotes, await repositoryRemotes(project.binding.canonicalRoot))
          : false;
      },
      state: delegationState,
      load: () => memberLoad.level(),
      record: recordDelegation,
      now: Date.now,
      requests: createDelegatedThreadRequests({
        approvals: deps.nativeHarnessApprovals,
        questions: deps.nativeHarnessQuestions,
        readSession: (threadId) => nativeHarnessSessions.read(threadId),
        newestTurn: (threadId) => {
          const view = nativeHarnessSessions.read(threadId);
          if (view === undefined) return undefined;
          return newestDelegatedTurn(view.session.mode === "work" ? "work" : "code", threadId)
            ?.turnId;
        },
      }),
      uuid: randomUUID,
    }),
  });
  const delegatingSpoke = new DelegatingSpokeService({
    state: delegationState,
    identity: resolveHubIdentity,
    target: (memberId) => spokeLinkService.memberTarget(memberId),
    members: () => {
      const status = spokeLinkService.status();
      return status.membership === "member" ? status.acceptedMemberIds : [];
    },
    transport: hubTransport,
    parent: {
      check: (input) =>
        checkDelegationParent(
          {
            creationPosture: () => agentRunAdmission.settings.current().creationPosture,
            authorizeCreation: ({ threadId, windowId }) =>
              agentRunAdmission.authorizeCreation({
                parentThreadId: decodeAgentRunParentThreadId(threadId),
                windowId,
              }),
            externalContentIngested: (threadId) =>
              readThreadExternalContentTaint(persistence.connection, threadId)
                .externalContentIngested,
            runsAtFullAccess: parentRunsAtFullAccess,
            strict: (threadId) => deps.resolveThreadStrict(threadId),
            standingAnswerCovers: (threadId) =>
              threadStandingAnswers.covers(threadId, "delegation", true),
            sessionStatus: (threadId) => nativeHarnessSessions.read(threadId)?.session.status,
          },
          input,
        ),
      ingest: ({ threadId, sourceLabel, contentReference, correlationId }) => {
        const recorded = externalContentIngestionStore.record({
          threadId,
          provenance: { origin: "tool-result", sourceLabel },
          contentReference,
          correlationId,
          authorized: true,
        });
        return recorded.kind === "recorded" || recorded.kind === "already-recorded"
          ? recorded.kind
          : "refused";
      },
    },
    record: recordDelegation,
    onResultOwed: (parentThreadId) => delegationResultDelivery.notify(parentThreadId),
    now: Date.now,
  });
  // A remote helper's recorded result, or a failed helper's notice, starts one
  // turn in the parent that sent it, as a local helper's result does. The turn
  // runs as the host, at the parent's own level, through each mode's ordinary
  // admission, which claims each result just before the turn is journaled.
  const delegationResultDelivery: DelegationResultDeliveryService =
    new DelegationResultDeliveryService({
      results: delegatingSpoke,
      clock: () => new Date(),
      ports: {
        work: createWorkDelegationResultDeliveryPort({
          uuid: randomUUID,
          isEnabled: () =>
            enabledModes(
              persistence.readShellSettings()?.settings ?? defaultShellSettings(),
            ).includes("work"),
          readThread: (threadId) => deps.workThreadProjection.read(threadId),
          listTurns: (threadId) => deps.workTurnProjection.listForThread(threadId),
          startFirstTurn: (windowId, input) => deps.workTurnService.startFirstTurn(windowId, input),
        }),
        code: createCodeDelegationResultDeliveryPort({
          uuid: randomUUID,
          isEnabled: () =>
            enabledModes(
              persistence.readShellSettings()?.settings ?? defaultShellSettings(),
            ).includes("code"),
          readThread: (threadId) => persistence.readCodeThread(threadId),
          busy: (threadId) =>
            deps.codeOperationRuntime?.turnInProgress?.(String(threadId)) === true,
          turnDeliveryMarks: (threadId) => {
            const history = deps.codeBoardEventStore.historyForThread(decodeCodeThreadId(threadId));
            if (history.status !== "ok") return undefined;
            return history.frames.flatMap(({ event }) =>
              event.kind === "conversation-turn-started" && event.delivery !== undefined
                ? [event.delivery]
                : [],
            );
          },
          ...(deps.routeCodeService.stageEvidence === undefined
            ? {}
            : { stageEvidence: deps.routeCodeService.stageEvidence }),
          ...(deps.routeCodeService.executeOperation === undefined
            ? {}
            : (() => {
                const execute = deps.routeCodeService.executeOperation;
                return {
                  executeOperation: (
                    windowId: Parameters<typeof execute>[0],
                    command: Parameters<typeof execute>[1],
                  ) => execute(windowId, command, { coordinatorHostTurn: true }),
                };
              })()),
        }),
      },
      onError: (message, error) => console.error(`[delegation-result] ${message}`, error),
    });
  remoteDelegationHolder.results = {
    owed: (parentThreadId, requestIds) => delegatingSpoke.resultsOwed(parentThreadId, requestIds),
    claim: (parentThreadId, requestIds) =>
      delegatingSpoke.claimResultDelivery(parentThreadId, requestIds),
    delivered: (_parentThreadId, requestIds) => {
      for (const requestId of requestIds)
        delegatingSpoke.settleResultDelivery(requestId, "delivered");
    },
  };
  const unsubscribeDelegationResultDelivery = persistence.journal.subscribeCommitted((append) =>
    delegationResultDelivery.onCommittedAppend(append),
  );
  backgroundStops.push(() => {
    unsubscribeDelegationResultDelivery();
    delegationResultDelivery.stop();
  });
  delegationResultDelivery.start();
  // An agent's helper request that names a member starts the same delegation.
  remoteDelegationHolder.port = heldToStartingMember(
    createAgentRemoteDelegation({
      delegation: delegatingSpoke,
      readProject: (projectId) => persistence.readProject(decodeProjectId(projectId)),
      isWorkEnabled: () =>
        enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
          "work",
        ),
      providerKindOf: (providerInstanceId) => providerInstanceNamed(providerInstanceId)?.driverKind,
      repositoryRemotes: async (projectId) => {
        const project = persistence.readProject(decodeProjectId(projectId));
        return project?.type === "code" ? repositoryRemotes(project.binding.canonicalRoot) : [];
      },
      grantOf: async (memberId) => {
        const id = Schema.decodeUnknownOption(HubMemberId)(memberId);
        if (id._tag === "None") return undefined;
        const answer = await remoteThreadsClient.grant(id.value);
        return answer.status === "granted" ? answer.response : undefined;
      },
    }),
    (threadId) => peerThreadActionsJournal.startedBy(threadId),
  );
  // A result arrives without anyone asking for it: the host reads each open
  // delegation now and then. With none sent, a pass reads nothing.
  scheduleBackgroundInterval(() => void delegatingSpoke.trackOpen().catch(() => undefined), 5_000);
  // A person stopping the parent thread's turn asks each target to stop the
  // children that thread started there, a Work parent's and a Code parent's.
  onWorkTurnCancelled((threadId) => {
    void delegatingSpoke.cancelParent(String(threadId)).catch(() => undefined);
  });
  deps.onCodeTurnCancelled((threadId) => {
    void delegatingSpoke.cancelParent(threadId).catch(() => undefined);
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
  // Moving a thread between the person's computers.
  // A child run still going here, or one the thread delegated to another
  // member and that has not reported back, keeps the thread busy: moving it
  // would leave that child working for a thread this host then erases.
  const childRunsGoing = (threadId: string): ReadonlyArray<AgentRunId> =>
    agentRunOrchestration
      .parentSummary(decodeAgentRunParentThreadId(threadId))
      .filter((run) => isAgentRunActiveStatus(run.lifecycleStatus))
      .map((run) => run.runId);
  const remoteChildrenPending = (threadId: string): boolean =>
    delegatingSpoke
      .listForParent(threadId)
      .some(
        (entry) =>
          entry.resultRecorded !== true && entry.state !== "failed" && entry.state !== "cancelled",
      );
  const childWorkGoing = (threadId: string): boolean =>
    childRunsGoing(threadId).length > 0 || remoteChildrenPending(threadId);
  const chatAttemptGoing = (attempt: { readonly outcome: string }): boolean =>
    attempt.outcome === "queued" ||
    attempt.outcome === "streaming" ||
    attempt.outcome === "waiting";

  // Moving a thread between the person's computers. Every mode carries the
  // same bulk parts beside its conversation: the images the thread generated,
  // the Browser captures it kept, and every Canvas its provenance names (the
  // ones its erase would remove).
  const threadParts: {
    readonly source: ThreadPartsSource;
    readonly destination: ThreadPartsDestination;
  } = {
    source: {
      generatedImages: (threadId) => {
        try {
          return deps.imageJobService.listByScope(decodeImageGenerationScopeId(threadId));
        } catch {
          return [];
        }
      },
      readGeneratedImage: async (job, attachmentId) =>
        (await deps.imageJobService.readArtifact(job.id, attachmentId))?.bytes,
      browserCaptures: (threadId) => {
        try {
          return deps.browserCaptures.list(decodeBrowserThreadId(threadId));
        } catch {
          return [];
        }
      },
      readBrowserCapture: async (capture) =>
        (await deps.browserCaptures.read(capture.threadId, capture.captureId))?.bytes,
      canvases: (thread) =>
        [...persistence.canvasProjection.snapshot().values()]
          .filter(
            (entry) =>
              entry.currentVersion.definition.provenance.mode === thread.mode &&
              String(entry.currentVersion.definition.provenance.threadId) === thread.threadId,
          )
          .map((entry) => ({
            title: entry.currentVersion.definition.title,
            versions: entry.versions,
            carriesOutsideContent:
              canvasOutsideContentWriters(persistence.journal, String(entry.canvasId)).length > 0,
          })),
    },
    destination: {
      carryGeneratedImage: (input) =>
        deps.imageJobService.carryMovedJob({
          jobId: decodeImageJobId(input.jobId),
          threadKind: `${input.mode}-thread`,
          scopeId: decodeImageGenerationScopeId(input.threadId),
          profileInstanceId: input.profileInstanceId,
          modelId: input.modelId,
          promptHash: input.promptHash,
          createdAt: input.createdAt,
          updatedAt: input.updatedAt,
          images: input.images.map((image) => ({
            attachmentId: decodeImageArtifactId(image.attachmentId),
            bytes: image.bytes,
          })),
        }),
      carryBrowserCapture: (input) =>
        deps.browserCaptures.carryMoved({
          threadId: decodeBrowserThreadId(input.threadId),
          captureId: decodeBrowserCaptureId(input.captureId),
          bytes: input.bytes,
          facts: input.facts,
        }),
      carryCanvas: (input) =>
        deps.canvasService.carryMovedCanvas({
          canvasId: decodeCanvasId(input.canvasId),
          versions: input.versions.map((version) => ({
            versionId: decodeCanvasVersionId(version.versionId),
            source: version.source,
          })),
          provenance: {
            hostId: LOCAL_HOST_ID,
            projectId: input.projectId,
            threadId: input.threadId,
          },
          carriesOutsideContent: input.carriesOutsideContent,
        }),
    },
  };
  // A thread limited to another member stays where its grant holds it: one
  // that member's agent started here under a fence or that moved in from it
  // without an owner's unlock (both read through the thread's start record),
  // or one it delegated here below a Full access grant for that Project.
  const threadIsLimited = (threadId: string): boolean => {
    if (peerThreadActionsJournal.startedBy(threadId)?.fenced === true) return true;
    const received = delegationState
      .load()
      .received.find((delegation) => delegation.threadId === threadId);
    return (
      received !== undefined &&
      hubMemberSenders.threadLevelIn(
        String(received.senderMemberId),
        String(received.projectId),
      ) !== "full-access"
    );
  };
  // The reader provider turns use for admitted inputs, so a move carries only
  // what a turn here could still be given.
  const movedInputSource = conversationInputSource(persistence, workThreadProjection);
  const chatThreadMoveHost = createChatThreadMoveHost({
    readView: (threadId) => persistence.readChatThreadView(threadId),
    isBusy: (view) =>
      view.turns.some((turn) => turn.attempts.some(chatAttemptGoing)) ||
      childWorkGoing(String(view.thread.id)),
    externalContentIngested: (threadId) =>
      readThreadExternalContentTaint(persistence.connection, threadId).externalContentIngested,
    importMovedThread: (input) => deps.chatService.importMovedThread(input),
    readOriginalInput: (reference) => movedInputSource.read(reference).catch(() => undefined),
    originalInputSize: (reference) => movedInputSource.size(reference),
    readAttachment: async (threadId, attachmentId) => {
      try {
        return await deps.chatService.readAttachment(
          decodeChatThreadId(threadId),
          decodeChatAttachmentId(attachmentId),
        );
      } catch {
        return undefined;
      }
    },
    parts: threadParts,
    activeChatProject: (projectId) => {
      const project = persistence
        .readProjects()
        .find((candidate) => String(candidate.id) === projectId);
      return project?.type === "chat" && project.lifecycle === "active";
    },
    purge: async (threadId) => {
      await threadRetention.purge(
        {
          scope: { kind: "thread", mode: "chat", threadId: decodeRetentionThreadId(threadId) },
          confirm: true,
        },
        "local-window",
      );
    },
    holds: deps.threadMoveHolds,
  });
  // A moved thread continues on this host's own instance of the provider kind
  // it ran on, with the same model. Another kind cannot be assumed to know the
  // model, so a move to a computer without one is refused with its own reason.
  const resolveMovedProvider = (driverKind: string, modelId: string) => {
    const sameKind = persistence
      .readProviderInstances()
      .find((instance) => instance.enabled && instance.driverKind === driverKind);
    return sameKind === undefined
      ? undefined
      : { providerInstanceId: String(sameKind.id), modelId };
  };
  // Where a Code thread's files are: its managed worktree, external linked
  // worktree, or the Project's own checkout. Fails closed if missing or moved.
  const codeCheckoutRoot = async (threadId: CodeThreadId): Promise<string | undefined> => {
    const thread = persistence.readCodeThread(threadId);
    if (thread === undefined) return undefined;
    const checkout = persistence.readCodeCheckout(thread.checkoutId);
    if (
      checkout === undefined ||
      (checkout.kind !== "managed-worktree" && checkout.kind !== "existing-worktree")
    ) {
      return undefined;
    }
    const project = persistence.readProject(thread.projectId);
    const setReceipts = deps.managedWorktreeSetReceipts;
    const resolved = await resolveCodeCheckoutRoot({
      thread,
      checkout,
      project,
      loadManagedReceipt: (id) => deps.managedWorktreeReceipts.load(id),
      ...(setReceipts === undefined
        ? {}
        : {
            loadManagedSetForThread: (id) => setReceipts.loadSetForThread(id),
          }),
      loadExternalLinkedWorktree: (id) => deps.externalLinkedWorktrees.load(id),
      observeRepository: (root, signal) => deps.codeRepository.observe(root, signal),
    });
    return resolved?.rootPath;
  };
  const codeThreadMoveHost = createCodeThreadMoveHost({
    readThread: (threadId) => persistence.readCodeThread(threadId),
    isLimited: (threadId) => threadIsLimited(String(threadId)),
    isBusy: (threadId) =>
      deps.liveTurns.read(String(threadId)) !== undefined || childWorkGoing(String(threadId)),
    checkoutRoot: codeCheckoutRoot,
    ownsManagedWorktree: (threadId) => {
      const thread = persistence.readCodeThread(threadId);
      return (
        thread !== undefined &&
        persistence.readCodeCheckout(thread.checkoutId)?.kind === "managed-worktree"
      );
    },
    providerDriverKind: (providerInstanceId) =>
      persistence
        .readProviderInstances()
        .find((instance) => String(instance.id) === providerInstanceId)?.driverKind,
    transcript: async (threadId) => {
      const exported = await deps.threadExportService.exportThread(
        ROUTINE_HOST_SCOPE_ID,
        "local-window",
        { mode: "code", threadId: String(threadId) },
      );
      // A thread that already moved here once carries its earlier history on.
      const earlier = deps.movedThreadHistory.history(String(threadId)) ?? [];
      if (exported.kind !== "exported") return earlier;
      return [
        ...earlier,
        ...exported.bundle.transcript.entries.map((entry) => ({
          role: entry.role === "user" ? ("person" as const) : ("assistant" as const),
          text: entry.text,
          occurredAt: entry.occurredAt,
        })),
      ];
    },
    externalContentIngested: (threadId) =>
      readThreadExternalContentTaint(persistence.connection, threadId).externalContentIngested,
    purge: async (threadId) => {
      await threadRetention.purge(
        {
          scope: { kind: "thread", mode: "code", threadId: decodeRetentionThreadId(threadId) },
          confirm: true,
        },
        "local-window",
      );
    },
    codeProject: (projectId) => {
      const project = persistence
        .readProjects()
        .find((candidate) => String(candidate.id) === projectId);
      if (project?.type !== "code" || project.lifecycle !== "active") return undefined;
      return {
        projectId,
        canonicalRoot: project.binding.canonicalRoot,
        repositoryId: projectId,
        // The Project's binding as it stands now: the newest revision it records.
        bindingRevisionId: String(
          project.bindingHistory[project.bindingHistory.length - 1]?.revisionId,
        ),
      };
    },
    resolveProvider: resolveMovedProvider,
    createThread: async (input) => {
      // Decoded by the Code service like any creation; only the files are host-resolved.
      const command = decodeCodeCommand({
        kind: "create-managed-code-thread",
        threadId: input.threadId,
        projectId: input.project.projectId,
        bindingRevisionId: input.project.bindingRevisionId,
        title: input.title,
        providerInstanceId: input.provider.providerInstanceId,
        modelId: input.provider.modelId,
        // A thread that may open no higher than Plan opens in Plan; every other move at asking first.
        executionPolicy: input.opensAt === "plan" ? "plan" : "approval-gated",
        permissionPersistence: "current-session",
        deliveryTarget: {
          branchIntent: input.branchIntent,
          remoteName: "origin",
          proposedBaseRepository: input.project.repositoryId,
          proposedBaseBranch: input.sourceBranch,
          outcomeKind: "local-implementation",
          confirmedAt: new Date().toISOString(),
        },
        sourceBranch: input.sourceBranch,
        startFromOrigin: false,
        sourceRevision: input.head,
      });
      await deps.codeService.execute(ROUTINE_HOST_SCOPE_ID, command, undefined, {
        movedFiles: input.files,
        ...(input.inheritedMark === undefined ? {} : { inheritedMark: input.inheritedMark }),
      });
    },
    journalHistory: (input) => deps.movedThreadHistory.journalImported(input),
    holds: deps.threadMoveHolds,
    parts: threadParts,
  });
  const workThreadMoveHost = createWorkThreadMoveHost({
    readThread: (threadId) => {
      const thread = workThreadProjection.read(threadId);
      return thread === undefined
        ? undefined
        : {
            title: thread.title,
            access: thread.access,
            active: thread.lifecycle === "active",
            providerInstanceId: String(thread.providerInstanceId),
            modelId: String(thread.modelId),
          };
    },
    // A turn still preparing its context has not reached the live registry
    // yet, but it is a turn all the same.
    isBusy: (threadId) =>
      deps.liveTurns.read(String(threadId)) !== undefined ||
      workTurnService.isTurnStarting(threadId) ||
      childWorkGoing(String(threadId)),
    isLimited: (threadId) => threadIsLimited(String(threadId)),
    providerDriverKind: (providerInstanceId) =>
      persistence
        .readProviderInstances()
        .find((instance) => String(instance.id) === providerInstanceId)?.driverKind,
    transcript: async (threadId) => {
      const exported = await deps.threadExportService.exportThread(
        ROUTINE_HOST_SCOPE_ID,
        "local-window",
        { mode: "work", threadId: String(threadId) },
      );
      // A thread that already moved here once carries its earlier history on.
      const earlier = deps.movedThreadHistory.history(String(threadId)) ?? [];
      if (exported.kind !== "exported") return earlier;
      return [
        ...earlier,
        ...exported.bundle.transcript.entries.map((entry) => ({
          role: entry.role === "user" ? ("person" as const) : ("assistant" as const),
          text: entry.text,
          occurredAt: entry.occurredAt,
        })),
      ];
    },
    externalContentIngested: (threadId) =>
      readThreadExternalContentTaint(persistence.connection, threadId).externalContentIngested,
    purge: async (threadId) => {
      await threadRetention.purge(
        {
          scope: { kind: "thread", mode: "work", threadId: decodeRetentionThreadId(threadId) },
          confirm: true,
        },
        "local-window",
      );
    },
    activeWorkProject: (projectId) => {
      const project = persistence
        .readProjects()
        .find((candidate) => String(candidate.id) === projectId);
      return project?.type === "work" && project.lifecycle === "active";
    },
    resolveProvider: resolveMovedProvider,
    createThread: async (input) => {
      const project = persistence
        .readProjects()
        .find((candidate) => String(candidate.id) === input.projectId);
      if (project?.type !== "work") throw new Error("The Work Project is gone.");
      await deps.workThreadServiceWithWorkflows.execute(
        ROUTINE_HOST_SCOPE_ID,
        {
          kind: "create-work-thread",
          threadId: input.threadId,
          projectId: input.projectId,
          title: input.title,
          providerInstanceId: input.provider.providerInstanceId,
          modelId: input.provider.modelId,
          hostId: LOCAL_HOST_ID,
          // The binding the files landed under, so a relink since is refused as stale.
          bindingRevisionId:
            input.bindingRevisionId ??
            String(project.bindingHistory[project.bindingHistory.length - 1]?.revisionId),
          ...(input.workingDirectory === undefined
            ? {}
            : { workingDirectory: input.workingDirectory }),
          // A limited arrival or an agent's move opens no higher than it may:
          // Ask first, or Plan when that is as high as it may go.
          ...(input.opensAt === undefined
            ? {}
            : { access: input.opensAt === "plan" ? ("plan" as const) : ("ask-first" as const) }),
        },
        input.inheritedMark === undefined ? undefined : { inheritedMark: input.inheritedMark },
      );
    },
    ownFolder: (threadId) => {
      const thread = workThreadProjection.read(threadId);
      return thread === undefined
        ? { status: "stays", reason: "unavailable" }
        : workThreadFolderOf({
            thread,
            threads: workThreadProjection.list(),
            projects: persistence.readProjects(),
          });
    },
    partsDirectory: (moveId) => deps.threadMoveState.partsDirectory(moveId),
    landingRoot: (projectId) => {
      const project = persistence
        .readProjects()
        .find((candidate) => String(candidate.id) === projectId);
      if (project?.type !== "work" || project.lifecycle !== "active") return undefined;
      const bindingRevisionId = project.bindingHistory.at(-1)?.revisionId;
      return bindingRevisionId === undefined
        ? undefined
        : { root: project.binding.canonicalRoot, bindingRevisionId: String(bindingRevisionId) };
    },
    journalHistory: (input) => deps.movedThreadHistory.journalImported(input),
    holds: deps.threadMoveHolds,
    parts: threadParts,
  });
  // Each mode's adapter handles its own threads; the move service sees one host.
  const byMode = threadMoveHostsByMode({
    chat: chatThreadMoveHost,
    code: codeThreadMoveHost,
    work: workThreadMoveHost,
  });
  // The host turn a Work or Code thread takes for a move's continuation or a
  // link card's answer; Chat takes neither.
  const threadWakeupPortOf = (thread: MovedThreadReference) =>
    thread.mode === "work"
      ? deps.workThreadWakeupPort
      : thread.mode === "code"
        ? deps.codeThreadWakeupPort
        : undefined;
  const threadMoveJournal = createThreadMoveJournal({
    journal: persistence.journal,
    connection: persistence.connection,
    localActorId: OCTANT_LOCAL_ACTOR_ID,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
  });
  // A spoke and the hub each judge a move's sender and target by their own role.
  const threadMoveSenders = createThreadMoveSenders({
    spoke: spokeLinkService,
    hub: hubService,
    now: Date.now,
  });
  const threadMoves = new ThreadMoveService({
    state: deps.threadMoveState,
    source: byMode.source,
    destination: byMode.destination,
    record: threadMoveJournal,
    identity: resolveHubIdentity,
    target: threadMoveSenders.target,
    transport: hubTransport,
    authenticate: threadMoveSenders.authenticate,
    ownerIsCurrent: threadMoveSenders.ownerIsCurrent,
    projects: (mode) =>
      persistence
        .readProjects()
        .filter((project) => project.type === mode && project.lifecycle === "active")
        .map((project) => ({ projectId: project.id, title: project.name })),
    // A move an agent asked for starts one host turn in the moved thread, at
    // its own level, with what that agent wrote is left to do. The text was
    // written on another computer, so the thread is marked before it reads it.
    // A busy thread is offered it again after its turn; a refusal leaves the
    // note on the thread's card.
    continueMoved: async ({ thread, continuation, origin }) => {
      const port = threadWakeupPortOf(thread);
      // A thread gone since the move (archived, deleted) takes no turn, and
      // is not offered one again.
      if (port === undefined || !port.threadOpen(thread.threadId)) return { status: "refused" };
      const marked = externalContentIngestionStore.record({
        threadId: thread.threadId,
        provenance: { origin: "tool-result", sourceLabel: "moved-thread-continuation" },
        contentReference: `moved-thread-continuation-${String(origin.moveId)}`,
        correlationId: randomUUID(),
        authorized: true,
      });
      if (marked.kind !== "recorded" && marked.kind !== "already-recorded") {
        return { status: "refused" };
      }
      const computer = hubMemberSenders
        .listFullMembers()
        .find((member) => String(member.memberId) === String(origin.memberId))?.name;
      const started = await port.startTurn(
        thread.threadId,
        movedThreadContinuationPrompt({ computer, continuation }),
        `${String(origin.moveId)}`,
      );
      return started.status === "refused" ? { status: "refused" } : started;
    },
    now: Date.now,
  });
  const threadMoveRoutes = createThreadMoveRouteHandler({ moves: threadMoves });
  const hubMemberSenders = createHubMemberSenders({
    spoke: spokeLinkService,
    hub: hubService,
    now: Date.now,
  });
  const personMemorySync = createPersonMemorySyncTransport({
    senders: hubMemberSenders,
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
    limitedArrival: (threadId) => threadMoveJournal.limitedArrival(threadId),
  });
  const peerThreadsService = new PeerThreadsService({
    authenticate: hubMemberSenders.authenticate,
    host: {
      workerProjects: () => {
        const launch = deps.workThreadActionsSlot?.current?.launchHost;
        const workEnabled = enabledModes(
          persistence.readShellSettings()?.settings ?? defaultShellSettings(),
        ).includes("work");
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
                (project.type === "code" || (project.type === "work" && workEnabled)) &&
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
    },
    // Another member's agent starts and steers threads here through the same
    // thread actions a Work turn uses on a thread in another Project.
    actions: createPeerThreadActionsHost({
      readCodeThread: (threadId) => persistence.readCodeThread(decodeCodeThreadId(threadId)),
      readWorkThread: (threadId) => workThreadProjection.read(decodeWorkThreadId(threadId)),
      journal: peerThreadActionsJournal,
      code: () => deps.codeThreadActionsFor,
      work: () => deps.workThreadActionsSlot?.current,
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
  const peerThreadsRoutes = createPeerThreadsRouteHandler({ peerThreads: peerThreadsService });
  const remoteThreadsClient = createRemoteThreadsClient({
    senders: hubMemberSenders,
    identity: resolveHubIdentity,
    transport: hubTransport,
    now: Date.now,
  });
  deps.hostSiblingThreadsSlot?.bindRemote(remoteThreadsClient, {
    linkedWorkers: new LinkedWorkers(remoteThreadsClient, peerThreadActionsJournal),
    recordSent: peerThreadActionsJournal.recordSent,
    startedBy: peerThreadActionsJournal.startedBy,
    threadActionsLevel: hubMemberSenders.threadActionsLevel,
    moveDestinations: () => threadMoveRequests.candidates().length,
    requestMove: (input) => threadMovesFromWindow.requestMove(input),
  });
  // A person at a window starts a move from the thread's Environment tool.
  // Stop and move: the same Stop a person presses in each mode, then every
  // child run the thread started here and every child it delegated elsewhere.
  // Stopping the turn ends the approvals and questions it was waiting on.
  const stopThreadWork = async (thread: MovedThreadReference): Promise<ThreadWorkStop> => {
    try {
      if (thread.mode === "chat") {
        const threadId = decodeChatThreadId(thread.threadId);
        const going = (persistence.readChatThreadView(threadId)?.turns ?? []).flatMap((turn) =>
          turn.attempts.filter(chatAttemptGoing).map((attempt) => ({ turn, attempt })),
        );
        for (const { turn, attempt } of going) {
          const version = persistence.readChatThreadView(threadId)?.thread.version;
          if (version === undefined) break;
          await deps.chatService.execute({
            kind: "interrupt-chat-turn",
            threadId,
            expectedVersion: version,
            turnId: turn.id,
            attemptId: attempt.id,
          });
        }
      } else if (thread.mode === "code") {
        const code = persistence.readCodeThread(decodeCodeThreadId(thread.threadId));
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
        const threadId = decodeWorkThreadId(thread.threadId);
        const turns = await workTurnService.turns(ROUTINE_HOST_SCOPE_ID, threadId);
        for (const turn of turns) {
          if (
            turn.status === "completed" ||
            turn.status === "cancelled" ||
            turn.status === "failed"
          )
            continue;
          await workTurnService.cancelFirstTurn(ROUTINE_HOST_SCOPE_ID, {
            kind: "cancel-work-turn",
            requestId: turn.requestId,
            threadId: turn.threadId,
            turnId: turn.turnId,
          });
        }
      }
      for (const runId of childRunsGoing(thread.threadId)) {
        await agentRunOrchestration.cancelLeafFirst({ runId, scope: "subtree" });
      }
      await delegatingSpoke.cancelParent(thread.threadId);
      return { status: "stopped" };
    } catch {
      // A stop the mode refused leaves the turn as it was; the move does not start.
      return { status: "refused" };
    }
  };
  // A lowered grant holds every thread that member's agents started here to it.
  holdMemberThreadsToGrant = async (memberId) => {
    const actor = { kind: "system" as const, actorId: OCTANT_LOCAL_ACTOR_ID };
    await holdThreadsToPeerGrant(
      {
        startedThreads: peerThreadActionsJournal.startedThreads,
        thread: (threadId) => {
          const code = persistence.readCodeThread(decodeCodeThreadId(threadId));
          if (code !== undefined) {
            return {
              threadId,
              mode: "code",
              projectId: code.projectId,
              level: workThreadAccessOfMode(permissionModeOf(code)),
            };
          }
          const work = workThreadProjection.read(decodeWorkThreadId(threadId));
          return work === undefined
            ? undefined
            : { threadId, mode: "work", projectId: work.projectId, level: work.access };
        },
        grantLevel: hubMemberSenders.threadActionsLevel,
        setLevel: async (thread, level) => {
          if (thread.mode === "code") {
            const code = persistence.readCodeThread(decodeCodeThreadId(thread.threadId));
            if (code === undefined) return;
            await deps.codeService.execute(
              ROUTINE_HOST_SCOPE_ID,
              {
                kind: "change-code-thread-access",
                threadId: code.id,
                expectedVersion: code.version,
                permissionPersistence: code.permissionPersistence,
                ...threadAccessOf(permissionModeOfWorkAccess(level)),
              },
              undefined,
              { actor },
            );
            return;
          }
          const work = workThreadProjection.read(decodeWorkThreadId(thread.threadId));
          if (work === undefined) return;
          await workThreadService.execute(
            ROUTINE_HOST_SCOPE_ID,
            {
              kind: "change-work-thread-access",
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
  if (deps.navigatorStopSlot !== undefined) {
    deps.navigatorStopSlot.current = async (thread) =>
      (await stopThreadWork(thread)).status === "stopped";
  }
  // An agent's request to move its own thread waits here as a card until a
  // person accepts or declines it; nothing moves before then.
  const threadMoveRequests = new ThreadMoveRequests({
    state: deps.threadMoveState,
    record: threadMoveJournal,
    members: () => rosterMembers(),
    selfMemberId: () => hubService.hubMemberId(),
    now: Date.now,
  });
  // An agent's request that the person link a computer waits as a card in
  // its thread; the person's answer reaches the thread as one host turn.
  const computerLinks = new ComputerLinkRequests({
    record: threadMoveJournal,
    computers: () =>
      threadMoveRequests
        .candidates()
        .map((member) => ({ memberId: String(member.memberId), name: member.name })),
    levelOf: (memberId) => spokeLinkService.peerLevel(memberId),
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
  });
  backgroundStops.push(() => computerLinks.close());
  // A thread that works for another computer (one its agent started, a
  // helper it delegated here, or a thread that moved in limited to it) acts
  // under that computer's grant, which never covers who this computer trusts.
  const actsForAnotherComputer = (threadId: string): Promise<boolean> =>
    actsForAnotherComputerHere({
      threadId,
      startedByAnotherComputer: peerThreadActionsJournal.startedBy(threadId) !== undefined,
      arrivedLimited: threadMoveJournal.limitedArrival(threadId) !== undefined,
      received: delegationState.load().received,
      readTurn: (thread, turn) => peerDelegationHost.readThread(thread, turn),
    });
  remoteDelegationHolder.computers = {
    link: async (thread, request) => {
      if (await actsForAnotherComputer(thread.threadId)) return ACTING_FOR_ANOTHER_COMPUTER;
      const outcome = computerLinks.request({ thread, ...request });
      return outcome.status === "pending"
        ? { status: "pending", requestId: String(outcome.requestId) }
        : NO_SUCH_COMPUTER;
    },
    forget: forgetComputer({
      hub: hubService,
      spoke: spokeLinkService,
      state: hubStateStore,
      record: threadMoveJournal,
      actsForAnotherComputer,
    }),
  };
  const threadMovesFromWindow = new ThreadMovesFromWindow({
    moves: threadMoves,
    requests: threadMoveRequests,
    queueRuns: async (thread) => {
      const queue = await threadMessageQueue.read(
        ROUTINE_HOST_SCOPE_ID,
        decodeThreadMessageQueueScope({ mode: thread.mode, threadId: thread.threadId }),
      );
      return queue.status === "ready" && queueSendsNext(queue.snapshot);
    },
    stopWork: stopThreadWork,
    state: deps.threadMoveState,
    tickets: createThreadMoveTicketClient({
      identity: resolveHubIdentity,
      target: threadMoveSenders.target,
      transport: hubTransport,
      now: Date.now,
    }),
    source: byMode.source,
    members: () => {
      const status = spokeLinkService.status();
      return status.membership === "member" ? status.roster.roster.members : [];
    },
    selfMemberId: () => hubService.hubMemberId(),
    tellOwnerPhones: (wait) =>
      deps.threadNotifications.notifyMoveWaiting({
        ...wait,
        confirmsMoves: (deviceId) => spokeLinkService.ownerDeviceIds().includes(deviceId),
      }),
    listThreads: async () => {
      const lastEvent = persistence.connection.prepare(
        `SELECT e.occurred_at AS occurred_at FROM aggregate_heads h
         JOIN event_journal e ON e.global_sequence = h.last_sequence
         WHERE h.aggregate_id = ? ORDER BY h.last_sequence DESC LIMIT 1`,
      );
      const lastActivityAt = (threadId: string): number | undefined => {
        const row = lastEvent.get(threadId) as { readonly occurred_at?: unknown } | undefined;
        return typeof row?.occurred_at === "string" ? Date.parse(row.occurred_at) : undefined;
      };
      const projectNames = new Map(
        persistence.readProjects().map((project) => [String(project.id), project.name]),
      );
      const listed = hostThreads({
        chat: persistence.readChatThreads(),
        code: persistence.readCodeThreads(),
        work: workThreadProjection.list(),
      });
      const facts = await Promise.all(
        listed.map(async (entry) => {
          const reading = await byMode.source.read(entry.thread);
          const projectName =
            entry.projectId === undefined ? undefined : projectNames.get(entry.projectId);
          return {
            thread: entry.thread,
            title: entry.title,
            ...(projectName === undefined ? {} : { projectName }),
            busy: reading.status === "found" && reading.busy,
            limited: reading.status === "found" && reading.limited,
            // A thread its own host cannot read (being deleted) is not offered.
            open: entry.open && reading.status === "found",
            lastActivityAt: lastActivityAt(entry.thread.threadId),
            repositoryRemotes: reading.status === "found" ? reading.repositoryRemotes : [],
          };
        }),
      );
      return facts;
    },
    now: Date.now,
  });
  // Where a handover goes after its push: a notice to the chosen member, and
  // Continue handover there, which tells this host to erase its copy.
  // One set of claims for every step that acts on a handover's thread here.
  const handoverClaims = new HandoverClaims();
  // The members this host knows, as a spoke or as the hub, for naming a found
  // handover's source by the computer name its branch gives.
  const rosterMembers = () => {
    const spoke = spokeLinkService.status();
    if (spoke.membership === "member") return spoke.roster.roster.members;
    const hub = hubService.status();
    return hub.enabled ? (hub.roster?.roster.members ?? []) : [];
  };
  const handoverExchange = new HandoverExchange({
    claims: handoverClaims,
    // A branch whose tip names a handover is offered once this host's Code
    // Projects have fetched it, whoever ran the fetch; nothing fetches here.
    findHandovers: async () => {
      const roots = persistence
        .readProjects()
        .flatMap((project) =>
          project.type === "code" && project.lifecycle === "active"
            ? [project.binding.canonicalRoot]
            : [],
        );
      return (await Promise.all(roots.map((root) => findHandoverBranches(root)))).flat();
    },
    // A found branch names no provider: it continues on this host's own
    // default model, the one delegated Work runs on.
    defaultProvider: () => {
      const settings = workThreadProjection.settings();
      if (
        settings?.defaultProviderInstanceId === undefined ||
        settings.defaultModelId === undefined
      ) {
        return undefined;
      }
      const enabled = persistence
        .readProviderInstances()
        .some(
          (instance) =>
            instance.enabled && String(instance.id) === String(settings.defaultProviderInstanceId),
        );
      return enabled
        ? {
            providerInstanceId: String(settings.defaultProviderInstanceId),
            modelId: String(settings.defaultModelId),
          }
        : undefined;
    },
    memberNamed: (name) => {
      const self = hubService.hubMemberId();
      const named = rosterMembers().filter(
        (member) => member.name === name && String(member.memberId) !== self,
      );
      return named.length === 1 ? String(named[0]?.memberId) : undefined;
    },
    state: deps.threadMoveState,
    authenticate: threadMoveSenders.authenticate,
    send: (targetMemberId, path, body) => threadMoves.sendSigned(targetMemberId, path, body),
    memberName: (memberId) => {
      const target = threadMoveSenders.target(memberId);
      return target.status === "member" ? target.member.name : "another computer";
    },
    codeProjects: () =>
      persistence
        .readProjects()
        .filter((project) => project.type === "code" && project.lifecycle === "active")
        .map((project) => ({ projectId: project.id, title: project.name })),
    acceptsProject: (placement) => byMode.destination.acceptsProject(placement),
    resolveProvider: resolveMovedProvider,
    readNote: async ({ projectId, repositoryRemote, branch, handoverId }) => {
      const project = persistence.readProjects().find((entry) => String(entry.id) === projectId);
      if (project?.type !== "code") return undefined;
      const remote = await remoteNamedFor(project.binding.canonicalRoot, repositoryRemote);
      if (remote === undefined) return undefined;
      return readHandoverNote({
        repositoryRoot: project.binding.canonicalRoot,
        remote,
        branch,
        handoverId,
      });
    },
    branchTaken: async ({ projectId, branch }) => {
      const project = persistence.readProjects().find((entry) => String(entry.id) === projectId);
      return project?.type === "code" && branchExists(project.binding.canonicalRoot, branch);
    },
    createThread: async (input) => {
      const project = persistence
        .readProjects()
        .find((entry) => String(entry.id) === input.projectId);
      if (project?.type !== "code") throw new Error("The Code Project is gone.");
      // The clone may name the handover's repository `upstream` rather than `origin`.
      const remoteName = await remoteNamedFor(
        project.binding.canonicalRoot,
        input.repositoryRemote,
      );
      if (remoteName === undefined) throw new Error("The clone has no remote for this repository.");
      const command = decodeCodeCommand({
        kind: "create-managed-code-thread",
        threadId: input.threadId,
        projectId: input.projectId,
        bindingRevisionId: String(
          project.bindingHistory[project.bindingHistory.length - 1]?.revisionId,
        ),
        title: input.title,
        providerInstanceId: input.provider.providerInstanceId,
        modelId: input.provider.modelId,
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
        deliveryTarget: {
          branchIntent: input.threadBranch,
          remoteName,
          proposedBaseRepository: input.projectId,
          proposedBaseBranch: input.branch,
          outcomeKind: "local-implementation",
          confirmedAt: new Date().toISOString(),
        },
        sourceBranch: input.branch,
        // The commit whose note was checked, already fetched: a revision
        // source never fetches again, so the thread cannot start from a tip
        // pushed after the check.
        startFromOrigin: false,
        sourceRevision: input.commit,
        remoteName,
      });
      // The note came through a branch others may push to: the thread starts marked.
      await deps.codeService.execute(ROUTINE_HOST_SCOPE_ID, command, undefined, {
        inheritedMark: {
          sourceLabel: "handover-note",
          contentReference: `handover-${input.handoverId}`,
        },
      });
    },
    journalNote: ({ threadId, handoverId, note }) =>
      deps.movedThreadHistory.journalImported({
        threadId,
        moveId: handoverId,
        entries: [{ role: "assistant", text: note, occurredAt: new Date().toISOString() as never }],
        origin: "handover-note",
      }),
    source: byMode.source,
    clock: () => new Date().toISOString(),
  });
  const handoverRoutes = createHandoverRouteHandler({ exchange: handoverExchange });
  // A Code thread that cannot move hands over through its branch.
  const threadHandovers = new ThreadHandovers({
    claims: handoverClaims,
    source: byMode.source,
    code: {
      checkoutRoot: async (threadId) => {
        try {
          return await codeCheckoutRoot(decodeCodeThreadId(threadId));
        } catch {
          return undefined;
        }
      },
      provider: (threadId) => {
        let thread;
        try {
          thread = persistence.readCodeThread(decodeCodeThreadId(threadId));
        } catch {
          return undefined;
        }
        const driverKind = persistence
          .readProviderInstances()
          .find(
            (instance) => String(instance.id) === String(thread?.providerInstanceId),
          )?.driverKind;
        return thread === undefined || driverKind === undefined
          ? undefined
          : { driverKind, modelId: String(thread.modelId) };
      },
      latest: async (threadId) => {
        const exported = await deps.threadExportService.exportThread(
          ROUTINE_HOST_SCOPE_ID,
          "local-window",
          { mode: "code", threadId },
        );
        if (exported.kind !== "exported") return {};
        const entries = exported.bundle.transcript.entries;
        const instruction = entries.findLast((entry) => entry.role === "user")?.text;
        const answer = entries.findLast((entry) => entry.role !== "user")?.text;
        return {
          ...(instruction === undefined ? {} : { instruction }),
          ...(answer === undefined ? {} : { answer }),
        };
      },
      // The person's own request in their own thread, sent the way a hand-off
      // document is: a fresh single-use session on the thread's provider and
      // model, in plan mode with no tools and an empty scratch folder, so the
      // agent reads the transcript in the prompt and can change nothing.
      summarize: async (threadId, signal) => {
        const exported = await threadExportService.exportThread(
          ROUTINE_HOST_SCOPE_ID,
          "local-window",
          { mode: "code", threadId },
        );
        if (exported.kind !== "exported") return { status: "failed" };
        const { providerInstanceId, modelId } = exported.bundle.provenance;
        if (threadHandOffProvider.readiness(providerInstanceId) !== "ready") {
          return { status: "unavailable" };
        }
        const text = await threadHandOffProvider.complete({
          providerInstanceId,
          modelId,
          mode: "code",
          threadId,
          prompt: buildHandoverSummaryPrompt(exported.bundle),
          signal,
        });
        return { status: "summarized", text };
      },
    },
    record: threadMoveJournal,
    state: deps.threadMoveState,
    notify: (destinationMemberId, notice) => handoverExchange.notify(destinationMemberId, notice),
    originName: () => resolveHubIdentity().displayName,
    clock: () => new Date().toISOString(),
  });
  // A person's message cancels a move the agent asked for that still waits for the turn.
  deps.threadMoveHolds.onPersonWrote((thread) => threadMovesFromWindow.personWrote(thread));
  const threadMoveRequestRoutes = createThreadMoveRequestRouteHandler({
    windowAuthorityStore,
    requests: threadMoveRequests,
    shownRequests: (thread) => threadMovesFromWindow.shownRequests(thread),
    start: (request, actor) => threadMovesFromWindow.start(request, actor),
    arrivals: threadMoveJournal,
    continuations: {
      continuationOf: (threadId) => threadMoves.continuationOf(threadId),
      dismissContinuation: (threadId) => threadMoves.dismissContinuation(threadId),
    },
    links: computerLinks,
    memberName: (memberId) =>
      hubMemberSenders.listFullMembers().find((member) => String(member.memberId) === memberId)
        ?.name,
    authorizeThread: ({ thread, windowId }) =>
      thread.mode !== "chat" &&
      authorizeAgentRunParentThread({
        persistence,
        workThreadProjection,
        parentThreadId: decodeAgentRunParentThreadId(thread.threadId),
        windowId,
      }),
  });
  const threadMoveAdministrationRoutes = createThreadMoveAdministrationRouteHandler({
    desktopBridgeSecret: options.desktopBridgeSecret,
    windowAuthorityStore,
    moves: threadMovesFromWindow,
    handovers: threadHandovers,
    exchange: handoverExchange,
    state: deps.threadMoveState,
    keptWorktrees: new KeptWorktreeRemoval({
      state: deps.threadMoveState,
      record: threadMoveJournal,
      removeWorktree: removeMovedOutWorktree,
      clock: () => new Date().toISOString(),
    }),
    // The thread was erased here, so only its pane can show this window
    // holds it: the pane naming it, in a mode this window reads on this host.
    authorizeDepartedThread: ({ thread, windowId }) => {
      const workspace = persistence.readWindowWorkspace(decodeWindowId(windowId))?.workspace;
      return workspace !== undefined && windowShowsDepartedThread(workspace, thread);
    },
    authorizeThread: ({ thread, windowId }) =>
      authorizeAgentRunParentThread({
        persistence,
        workThreadProjection,
        parentThreadId: decodeAgentRunParentThreadId(thread.threadId),
        windowId,
      }),
  });
  // A move that was under way when this host stopped resumes from what its
  // destination holds; only a committed move erases the thread here.
  void threadMoves.recover().catch(() => undefined);
  threadMoves.resumeContinuations();
  // A kept first turn is offered again on a timer; shutdown ends the offers,
  // and the next start offers each again.
  backgroundStops.push(() => threadMoves.close());
  // A continued handover's report waits here until its source confirms the
  // erase, so a source that was offline still lets go of its frozen copy.
  void handoverExchange.deliverPendingReports().catch(() => undefined);
  scheduleBackgroundInterval(
    () => void handoverExchange.deliverPendingReports().catch(() => undefined),
    HANDOVER_REPORT_RETRY_MS,
  );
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
            .filter((project) => project.type === "work")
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
        request.mode === "code"
          ? persistence.readCodeThread(decodeCodeThreadId(request.threadId))
          : workThreadProjection.read(decodeWorkThreadId(request.threadId));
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
        request.mode === "code" &&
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
      readCodeThreads: () => persistence.readCodeThreads(),
      readProjects: () => persistence.readProjects(),
      readCheckout: (checkoutId) => persistence.readCodeCheckout(checkoutId),
      code: deps.codeService instanceof CodeService ? deps.codeService : undefined,
      projects: deps.projectService,
      readCodeThread: (threadId) => persistence.readCodeThread(threadId),
      readProject: (projectId) => persistence.readProject(projectId),
      work: {
        readThreads: () => workThreadProjection.list(),
        readThread: (threadId) => workThreadProjection.read(threadId),
        changeAccess: (input) => workThreadService.changeOwnerAccess(input),
      },
    }),
    threadWakes: createOwnerThreadWakeHost({
      readCodeThread: (threadId) => persistence.readCodeThread(threadId),
      readProject: (projectId) => persistence.readProject(projectId),
      code: deps.codeService instanceof CodeService ? deps.codeService : undefined,
    }),
    credentials: ownerCredentialCopy,
    threadMoves,
    phoneMoves: threadMovesFromWindow,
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
  const agentSessionDependencies: AgentSessionDependencies = {
    service: agentAccessService,
    dispatch: authenticatedProductDispatch,
    hostId: () => String(resolveRemoteGatewayServices().hostId),
    threadProject: (threadId) => {
      try {
        const chat = persistence.readChatThread(decodeChatThreadId(threadId));
        if (chat !== undefined) {
          return chat.projectId === undefined ? {} : { projectId: String(chat.projectId) };
        }
      } catch {
        // Not a Chat thread id; try the other modes.
      }
      try {
        const code = persistence.readCodeThread(decodeCodeThreadId(threadId));
        if (code !== undefined) return { projectId: String(code.projectId) };
      } catch {
        // Not a Code thread id either.
      }
      const work = workThreadProjection.list().find((thread) => String(thread.id) === threadId);
      return work === undefined ? undefined : { projectId: String(work.projectId) };
    },
    threadAccess: (threadId) => {
      // The running turn's provider is read as well as the thread's own: a
      // Chat turn a pool or fallback moved takes an answer on that provider.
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
      try {
        const chat = persistence.readChatThread(decodeChatThreadId(threadId));
        if (chat !== undefined) {
          const fallback =
            persistence.readChatSettings()?.settings.providerFallback?.providerInstanceId;
          return {
            kind: "chat",
            modelId: String(chat.modelId),
            ...refusalOf(
              ...chatTurnProviders({
                selected: String(chat.providerInstanceId),
                ...(live === undefined ? {} : { live: String(live) }),
                ...(chat.multiModelPool === undefined
                  ? {}
                  : {
                      pool: chat.multiModelPool.candidates.map((candidate) => ({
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
      } catch {
        // Not a Chat thread id; try the other modes.
      }
      try {
        const code = persistence.readCodeThread(decodeCodeThreadId(threadId));
        if (code !== undefined) {
          return {
            kind: "code",
            modelId: String(code.modelId),
            executionPolicy: code.executionPolicy,
            autoApprove: code.autoApprove === true,
            fullAccessSandbox: code.fullAccessSandbox === true,
            ...refusalOf(
              String(code.providerInstanceId),
              live === undefined ? undefined : String(live),
            ),
          };
        }
      } catch {
        // Not a Code thread id either.
      }
      const work = workThreadProjection.list().find((thread) => String(thread.id) === threadId);
      return work === undefined
        ? undefined
        : {
            kind: "work",
            modelId: String(work.modelId),
            access: work.access,
            fullAccessSandbox: work.fullAccessSandbox === true,
            ...refusalOf(
              String(work.providerInstanceId),
              live === undefined ? undefined : String(live),
            ),
          };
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
    version,
    remoteAccessPaused: () => readRemoteAccessPaused(persistence.connection),
  });
  // This loopback server serves the agent endpoint to an MCP client on this
  // computer; only a request here is ever judged as coming from loopback.
  const agentAccessLoopbackRoutes = (request: Request) =>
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
    stopRunningTurns: stopAgentGrantTurns,
  });
  deps.agentGrantRouteSlot.bind(
    createAgentGrantRouteHandler({
      service: agentAccessService,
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
  const readThread = (surface: "code" | "work", threadId: string) => {
    try {
      return surface === "code"
        ? persistence.readCodeThread(decodeCodeThreadId(threadId))
        : workThreadProjection.read(decodeWorkThreadId(threadId));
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
        if (surface === "code") {
          const thread = persistence.readCodeThread(decodeCodeThreadId(threadId));
          return thread === undefined ? undefined : permissionModeOf(thread);
        }
        const thread = workThreadProjection.read(decodeWorkThreadId(threadId));
        return thread === undefined ? undefined : permissionModeOfWorkAccess(thread.access);
      } catch {
        return undefined;
      }
    },
    setThreadLevel: async ({ surface, threadId, level, scopeId, actor }) => {
      try {
        if (surface === "code") {
          const thread = persistence.readCodeThread(decodeCodeThreadId(threadId));
          if (thread === undefined) return failed(undefined);
          await deps.codeService.execute(
            scopeId,
            {
              kind: "change-code-thread-access",
              threadId: thread.id,
              expectedVersion: thread.version,
              permissionPersistence: thread.permissionPersistence,
              ...threadAccessOf(level),
            },
            undefined,
            { actor },
          );
        } else {
          const thread = workThreadProjection.read(decodeWorkThreadId(threadId));
          if (thread === undefined) return failed(undefined);
          await workThreadService.execute(
            scopeId,
            {
              kind: "change-work-thread-access",
              threadId: thread.id,
              expectedVersion: thread.version,
              access: workThreadAccessOfMode(level),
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
  const privateListenerSetting = createPrivateListenerSetting(providerDataDirectory);
  const privateListenerAdministrationRoutes = createPrivateListenerAdministrationRouteHandler({
    desktopBridgeSecret: options.desktopBridgeSecret,
    windowAuthorityStore,
    hostIdentityFingerprint: () => readHostIdentity(persistence.connection)?.key_fingerprint,
    control: () => privateListenerController,
    setting: privateListenerSetting,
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
  }): HostRuntimeDiagnostics => {
    const status =
      diagnosticsOptions?.fresh === true
        ? persistence.status({ fresh: true })
        : persistence.status();
    const journalHead =
      diagnosticsOptions?.fresh === true ? status.journalHead : persistence.journal.headSequence();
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
    clock: () => new Date().toISOString(),
    uuid: randomUUID,
    listWorkThreads: () =>
      workThreadProjection.list().map((thread) => ({
        id: String(thread.id),
        projectId: thread.projectId,
        updatedAt: thread.updatedAt,
      })),
    forgetWorkThread: (threadId) => {
      workThreadProjection.forget(threadId as never);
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
    purgeThreadArtifacts: async ({ mode, threadId }) => {
      const purgedCheckoutId =
        mode === "code"
          ? persistence.readCodeThread(decodeCodeThreadId(String(threadId)))?.checkoutId
          : undefined;
      // Nothing is deleted or stopped until the thread's worktree receipts are
      // held (see `whileReceiptIdle`), so a wait that gives up leaves the thread
      // whole: its queue, its debug session and its remote children included.
      const kept = await purgeThreadArtifacts({
        beforeRemoval: async () => {
          // A running debug session ends before the purge takes its records and
          // its checkout, so nothing it writes as it ends outlives the purge.
          if (mode === "code") await debugService.endThread(decodeCodeThreadId(String(threadId)));
          // Remote children the thread started are stopped while this host still
          // knows where they run, then what it kept of them (a result included)
          // goes with the thread.
          await delegatingSpoke.cancelParent(String(threadId)).catch(() => undefined);
          delegatingSpoke.forgetParent(String(threadId));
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
        purgeChatAttachments: (id) => chatAttachmentStore.purgeThread(decodeChatThreadId(id)),
        purgeWorkAttachments: (id) => workAttachments.purgeThread(decodeWorkThreadId(id)),
        purgeCodeAttachments: (id) => codeAttachments.purgeThread(decodeCodeThreadId(id)),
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
      codeSettings: () => persistence.readCodeSettings()?.settings,
      codeThreadPolicies: () =>
        persistence.readCodeThreads().map((thread) => thread.executionPolicy),
      platformCapabilities: options.platformCapabilities ?? [],
      hostDiagnostics: () => composeHostDiagnostics({ fresh: true }),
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
  const hostUpdateInstallRoot =
    options.hostControl?.installRoot ??
    process.env.OCTANT_INSTALL_ROOT ??
    join(hostUpdateStateDirectory, "install");
  const hostUpdateService = new HostUpdateService({
    hostKind: options.serviceMode === "desktop" ? "desktop" : "headless",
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
    drain: deps.hostDrain,
    connection: persistence.connection,
    journal: persistence.journal,
    clock: () => new Date().toISOString(),
    uuid: randomUUID,
  });
  void hostUpdateService.reconcileStartupResult().catch(() => undefined);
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
    memoryLimits: hostMemoryLimits,
    webSearch: deps.webSearchSettings,
    threadRetention,
    ...(options.hostControl?.servicePolicy === undefined
      ? {}
      : { servicePolicy: options.hostControl.servicePolicy }),
    ...(options.hostControl?.requestOwnerStop === undefined
      ? {}
      : { requestOwnerStop: options.hostControl.requestOwnerStop }),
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
            listProjects: () =>
              persistence.readProjects().map((project) => ({
                id: String(project.id),
                name: project.name,
                type: project.type,
                ...(project.type === "chat" ? {} : { boundRoot: project.binding.canonicalRoot }),
              })),
          },
        }),
    backup: (label) => {
      const receipt = persistence.createVerifiedBackup(label);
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
      listWorkThreadIds: () => workThreadProjection.list().map((thread) => String(thread.id)),
      listProjects: () =>
        persistence.readProjects().map((project) => ({
          projectId: project.id,
          name: project.name,
          type: project.type,
          lifecycle: project.lifecycle,
          ...(project.type === "chat" ? {} : { canonicalRoot: project.binding.canonicalRoot }),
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
          chatEnabled: shell.chatEnabled,
          workEnabled: shell.workEnabled,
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
    accessActivityRoutes,
    threadMoveRequestRoutes,
  ]);
  return {
    childWorkGoing,
    defaultTodoListHost: () => {
      const status = spokeLinkService.status();
      return status.membership === "member"
        ? {
            kind: "other-host" as const,
            hostId: Schema.decodeUnknownSync(StableHostId)(String(status.hub.memberId)),
            name: status.hub.name,
          }
        : undefined;
    },
    composeHostDiagnostics,
    threadMoveAdministrationRoutes,
    threadMoveRequestRoutes,
    externalContentRoutes,
    hostControlRoutes,
    hostUpdateService,
    desktopHostUpdateRoutes,
    personQuitRoutes,
    supportBundleRoutes,
    hubAdministrationRoutes,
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

const decodeRetentionThreadId = Schema.decodeUnknownSync(ThreadRetentionThreadId);

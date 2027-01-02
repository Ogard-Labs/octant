import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  readToolEnabledThreadWithoutFolder,
  readToolEnabledTextView,
} from "../folderless/folderlessToolAuthority";
import { createBoundFolderLook } from "../automation/automationBoundFolderLook";
import { workBindingReceiptId, codeWorktreeReceiptId } from "../automation/threadRoutineDraft";
import { plainFolderCheckoutIdentity } from "../checkout/codeCheckoutRootResolver";
import { deriveExistingWorktreeCheckoutId } from "../checkout/repositoryIdentity";
import type { ManagedWorktreeRepositoryPort } from "../checkout/managedWorktreeService";
import type { ScriptedWorkflowEngine } from "../scriptedWorkflows/scriptedWorkflowEngine";
import { ScriptedWorkflowBindings } from "../scriptedWorkflows/scriptedWorkflowBindings";
import {
  checkWorkflowTriggerInput,
  workflowHandoffActivity,
  workflowRunTriggerLabel,
  workflowTriggerOrigin,
} from "../scriptedWorkflows/scriptedWorkflowTriggerStart";
import { defaultThreadFinishWaitExpiry } from "@octant/domain";
import {
  readAutomationProfile,
  withHostAutomationProfile,
} from "@octant/domain/automation-profile";
import { PUBLIC_OCTANT_CONNECT } from "@octant/domain/public-octant-connect";
import {
  AutomationBindingReceipt,
  decodeAutomationThreadFinishedTrigger,
  decodeWindowId,
} from "@octant/contracts";
import { secretGuardRefusal } from "../process/secretGuard";
import {
  turnArmsWaitUnasked,
  type TurnsAnsweredElsewhere,
} from "../automation/turnsAnsweredElsewhere";
import {
  integrationEventSources as combineIntegrationEventSources,
  lateIntegrationEventSources,
} from "../integration/integrationEventSources";
import { joinWorkPath } from "../folder/workPathConfinement";
import {
  isPermanentAutomationAuthorityFailure,
  revalidateAutomationAuthority,
} from "../automation/automationAuthorityRevalidation";
import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import { RemoteSessionId } from "@octant/contracts/remote-access";
import { AutomationFileSources } from "../automation/automationFileSources";
import {
  prepareAutomationFileDefinition,
  prepareAutomationFileRunAdmission,
  resolveAutomationFileSourceAuthority,
  workflowRoutineProjectCurrent,
} from "../automation/automationFileSourceAuthority";
import { captureAutomationDefinitionSnapshot } from "../automation/automationRunIdentity";
import { readAutomationFileSourceActivity } from "../automation/automationFileSourceActivity";
import { liveWorkFilesystem } from "../folder/workFilesystemPort";
import { prepareAutomationCodeFileInput } from "../automation/automationCodeFileInput";
import {
  automationFileContext,
  automationRunFileSource,
} from "../automation/automationFileContext";
import { automationRunEventSource } from "../automation/automationFileContext";
import {
  AutomationEventSources,
  prepareAutomationEventDefinition,
} from "../automation/automationEventSources";
import type { IntegrationEventSourceProvider } from "@octant/plugin-host/ports/integration";
import { liveWorkFileWatchPort } from "../folder/workFileWatchPort";
import type { HarnessWiring } from "./harness";
import {
  AUTOMATION_WEBHOOK_ENDPOINT_FILTER,
  AUTOMATION_WEBHOOK_INTEGRATION_ID,
  AUTOMATION_WEBHOOK_SOURCE_ID,
  AutomationDefinitionSnapshot,
  type AutomationThreadRun,
  type AutomationCommand,
  type AutomationDefinition,
  type AutomationFinishWaitTargetCandidate,
  type AutomationMode,
  type AutomationThreadId,
  decodeAutomationCommand,
  decodeAutomationId,
  decodeAutomationRunId,
  decodeAutomationThreadId,
  decodeAgentRunParentThreadId,
  decodeProjectId,
  decodeThreadMessageQueueScope,
  type AutomationRun,
  type ThreadId,
  decodeThreadId,
  decodeFolderTurnRequestId,
  LOCAL_HOST_ID,
  type UtcTimestamp,
  type WebhookSignatureFormat,
  type WebhookSignatureScheme,
  WEBHOOK_PASTED_SECRET_SCHEMES,
  signatureHeaderDroppedMessage,
  type ThreadRoute,
  type ProjectId,
  type FolderThreadAccess,
  type WindowId,
} from "@octant/contracts";
import { createRemoteDevicePrincipal, type ClientPrincipal } from "../clientPrincipal";
import { REMOTE_AUTHENTICATION_ONLY_CAPABILITY_DIGEST } from "../remote/remoteProtocolService";
import { AutomationThreadFinishWatcher } from "../automation/automationThreadFinishWatcher";
import {
  listRemoteFinishWaitTargets,
  mergeFinishWaitTargetCandidates,
  readRemoteFinishWaitTarget,
  REMOTE_FINISH_WAIT_UNREACHABLE_MESSAGE,
} from "../automation/automationThreadFinishRemote";
import type { HostSiblingThreadsSlot } from "../siblingThreads/hostSiblingThreadSource";
import { createCoordinatorCountStore } from "../coordinator/coordinatorCountStore";
import type { CoordinatorService } from "../coordinator/coordinatorService";
import type { PlaybookService } from "../playbook/playbookService";
import type { ThreadMessageQueueService } from "../messageQueue/threadMessageQueueService";
import type { CheckoutTurnDecisions } from "../turnDecisions/checkoutTurnDecisions";
import {
  folderTurnDecision,
  folderTurnDecisionHistory,
} from "../turnDecisions/folderTurnDecisions";
import { DecisionHistory } from "../turnDecisions/decisionHistory";
import type { WorkRequestService } from "../folder/workRequestService";
import type { ThreadRoutineDraftInput } from "../automation/threadRoutineDraft";
import {
  type CompletedThreadArchiveInput,
  CompletedThreadArchiveSweep,
} from "../completedThreadArchiveSweep";
import {
  quietThreadHeld as createQuietThreadHeld,
  routineHoldsThread,
  routineNeedsThread,
} from "../quietThreadHold";
import { InactiveThreadSettleSweep, type InactiveSettleInput } from "../inactiveThreadSettleSweep";
import { readThreadsWithoutFolder } from "../persistence/folderlessThreadProjection";
import {
  readFolderlessThreadActivityTime,
  readFolderlessThreadActivityTimes,
} from "../inactiveThreadActivity";
import { AutomationCommandService } from "../automation/automationCommandService";
import { createAutomationCheckoutDispatchPort } from "../automation/automationCheckoutDispatchPort";
import { latestProviderTurn } from "../turnDecisions/checkoutTurnDecisions";
import {
  automationCodeOperationId,
  automationFolderTurnId,
} from "../automation/automationRunIdentity";
import { createAutomationFolderlessDispatchPort } from "../automation/automationFolderlessDispatchPort";
import { createAutomationFolderDispatchPort } from "../automation/automationFolderDispatchPort";
import { createAutomationCapacityAdmission } from "../automation/automationCapacityAdmission";
import {
  AutomationDispatchService,
  DEFAULT_LAUNCH_CLAIM_LEASE_MS,
} from "../automation/automationDispatchService";
import { hydrateAutomationProjection } from "../automation/automationProjection";
import {
  armFinishWaitAsTurn,
  createAutomationRouteHandler,
  type AutomationRouteDependencies,
} from "../automation/automationRoutes";
import { AutomationSchedulerService } from "../automation/automationSchedulerService";
import {
  createRoutineProposalTools,
  WEBHOOK_ROUTINE_START_LIMIT,
} from "../automation/routineProposalTools";
import {
  createRoutineManagementOperations,
  createRoutineTools,
  readRoutineRunLevels,
  type RoutineManagementOperations,
} from "../automation/routineTools";
import { combineAppManagedToolSets } from "../providers/appManagedToolSet";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";
import { buildThreadRoutineDraft } from "../automation/threadRoutineDraft";
import { isRoutineHostScope, ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { CheckoutThreadService } from "../checkout/checkoutThreadService";
import {
  resolveAutomationAuthorityLiveFacts,
  type ResolveAutomationAuthorityLiveFactsDeps,
} from "../automation/resolveAutomationAuthorityLiveFacts";
import { AutomationNotificationPreferencesStore } from "../automation/automationNotificationPreferencesStore";
import { AutomationNotificationDeliveryStore } from "../automation/automationNotificationDeliveryStore";
import { AutomationNotificationDeliveryService } from "../automation/automationNotificationDeliveryService";
import { createAutomationNotificationRouteHandler } from "../automation/automationNotificationRoutes";
import {
  createPushNotificationTokenStore,
  pushDestinationStands,
} from "../remote/pushNotificationTokenStore";
import { createHubPushDeliveryTransport, createHubPushHandoffSlot } from "../hub/hubPushTransport";
import {
  privateListenerDisplayName,
  privateListenerHostId,
} from "../remote/privateListenerHostIdentity";
import { permitsPush } from "../push/pushAudience";
import { createDirectPushDeliveryTransport } from "../push/directPushDeliveryTransport";
import { createDirectPushSender } from "@octant/push-sender";
import { RemotePushRateWindows } from "../push/remotePushRateWindows";
import { createHeldSecretValuesReader, type StoredSecretNamespace } from "../push/heldSecretValues";
import {
  createPushReceivingDevicesSlot,
  createPushSenderRouteHandler,
} from "../push/pushSenderRoutes";
import { PhoneNotificationServiceClient } from "../push/phoneNotificationServiceClient";
import { DIRECT_PUSH_CREDENTIAL_REFS, PushSenderService } from "../push/pushSenderService";
import { createRoutedPushDeliveryTransport } from "../push/routedPushDeliveryTransport";
import { createServicePushDeliveryTransport } from "../push/servicePushDeliveryTransport";
import {
  makeCredentialBrokerClient,
  makeProviderKeyReferenceReader,
  makePushPlatformCredentialBrokerClient,
} from "../providers/credentialBrokerClient";
import type { RememberedThreadSecrets } from "../threadSecrets/rememberedThreadSecrets";
import { webhookSecretCard, type ThreadSecretTurnFacts } from "./threadSecrets";
import { createHubStateStore } from "../hub/hubStateStore";
import {
  readDeviceAccessLevel,
  readDeviceRegistration,
  readDeviceRegistrations,
} from "../persistence/remoteAccessProjection";
import { createHostPersonScopes } from "../hostPersonScope";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import {
  clampTurnAccessPosture,
  clampFolderThreadAccess,
  coordinatorBoundsFor,
  defaultPermissionModeFor,
  permissionModeOf,
  folderThreadAccessOfPermissionMode,
  folderProjectNewThreadAccess,
  defaultShellSettings,
  effectiveInactiveSettleDays,
  isAutomationRunLifecycleActive,
  isAgentRunActiveStatus,
  isThreadFinishConditionMetNow,
  automationThreadIsDone,
  quietRoutineTargetIsClear,
  type AutomationFollowUpThreadFacts,
  type ThreadFinishTargetFacts,
} from "@octant/domain";
import type { ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { FoundationsWiring } from "./foundations";
import type { AgentRunsWiring } from "./agentRuns";
import type { WorkspaceWiring } from "./workspace";
import type { CheckoutRuntimeWiring } from "./checkoutRuntime";
import type { FolderlessThreadWiring } from "./folderlessThreads";
import type { FolderThreadWiring } from "./folderThreads";
import type { HarnessStateWiring } from "./harnessState";
import {
  reachServerProject,
  serverRoutineBinding,
  serverRoutineSourceBranch,
} from "../serverProjects/serverProjectRoutines";
import { serverCodeCheckout, serverProjectOf } from "../serverProjects/serverProjectThreads";
import { serverWorkBindingRevisionId } from "../serverProjects/serverFolderThreads";
import type { AutomationSourceBranch } from "../automation/automationCheckoutDispatchPort";
import { endsAutomationRunTurn } from "../automation/automationRunTurnEnd";
import { resolveAgentEventTrigger } from "../automation/agentEventTriggers";
import {
  EVENT_SOURCE_TURN_REFUSAL,
  turnMaySetUpEventSource,
  type EventSourceTurn,
} from "../automation/eventSourceTurn";
import {
  harnessOffConversationRefusal,
  harnessOffRefusal,
  recentAccountReports,
} from "../harness/octantHarnessSwitch";

const decodeRemoteSessionId = Schema.decodeUnknownSync(RemoteSessionId);

export type AutomationDependencies = {
  readonly workflowEngine?: ScriptedWorkflowEngine | undefined;
  readonly codeRepository?: Pick<ManagedWorktreeRepositoryPort, "observe">;
  readonly windowHoldsProject?: (
    windowId: WindowId,
    projectId: ProjectId,
    mode: FolderBoundRoute,
  ) => boolean;
  readonly integrationEventSources: IntegrationEventSourceProvider;
  /** Running turns someone answered from a paired device, and whether that was the host's person. */
  readonly turnsAnsweredElsewhere: Pick<
    TurnsAnsweredElsewhere,
    "answeredElsewhere" | "answeredByAnother"
  >;
  readonly workRequestService?: Pick<WorkRequestService, "listForThread">;
  readonly decisionResolved: (key: string) => boolean;
  readonly checkoutTurnDecisions?: Pick<CheckoutTurnDecisions, "forThread" | "historyForThread">;
  readonly isCheckoutThreadFollowUpOpen?: CheckoutRuntimeWiring["isCheckoutThreadFollowUpOpen"];
  readonly observeFolderThreadRuntime?: FolderThreadWiring["observeFolderThreadRuntime"];
  readonly threadAwaitsHarnessQuestion?: (threadId: string) => boolean;
  readonly threadMessageQueue?: Pick<ThreadMessageQueueService, "hasQueued">;
  readonly checkoutTurnAwaitsPerson?: (threadId: string) => boolean;
  readonly threadAwaitsHarnessApproval?: (threadId: string) => boolean;
  readonly coordinatorService?: Pick<CoordinatorService, "isCoordinator">;
  readonly playbookService?: Pick<
    PlaybookService,
    "hasPlaybook" | "startForAutomation" | "startedForAutomation" | "stopForAutomation"
  >;
  readonly rememberedThreadSecrets?: RememberedThreadSecrets | undefined;
  readonly hostSiblingThreadsSlot?: Pick<HostSiblingThreadsSlot, "currentRemote" | "onRemoteBound">;
  /** Lets a checkout turn's routine tool spend a secret-card handle on a webhook endpoint's secret. */
  readonly threadSecretFacts?: Pick<ThreadSecretTurnFacts, "service" | "windowCurrent">;
} & Pick<ServerStart, "persistence" | "options"> &
  Pick<
    AuthorityWiring,
    | "automationEventStore"
    | "codeActiveTurns"
    | "liveTurns"
    | "routineProposalService"
    | "windowAuthorityStore"
  > &
  Pick<
    AgentRunsWiring,
    "capacityScheduler" | "agentRunOrchestration" | "externalContentIngestionStore"
  > &
  Pick<HarnessWiring, "readHarnessProcessReceipts" | "hostDrain"> &
  Pick<HarnessStateWiring, "serverConnection" | "serverProjectStore"> &
  Pick<WorkspaceWiring, "projectService"> &
  Pick<
    CheckoutRuntimeWiring,
    | "checkoutCompletedThreadSource"
    | "checkoutInactiveThreadSource"
    | "checkoutThreadKeptForOpenPullRequest"
    | "checkoutThreadService"
    | "contributeCodeTools"
    | "contributeServerCodeTools"
    | "routeCheckoutThreadService"
  > &
  Pick<FolderlessThreadWiring, "folderlessThreadService" | "contributeFolderlessTools"> &
  Pick<
    FolderThreadWiring,
    "folderThreadService" | "folderThreadServiceWithWorkflows" | "folderTurnService"
  > &
  Pick<
    FoundationsWiring,
    | "folderThreadProjection"
    | "folderTurnProjection"
    | "threadWakeups"
    | "codeEvidence"
    | "codeBoardEventStore"
    | "personDevices"
    | "providerRuntimeRegistry"
    | "resolveThreadStrict"
  >;

const PUBLIC_ENTRANCE_OFF =
  "Turn on the public entrance in Settings › Experimental › Public entrance before creating a webhook routine.";

export interface WebhookEndpointPort {
  /** Whether the person has the public entrance on, which a new endpoint needs. */
  readonly publicGranted: () => boolean;
  readonly view: () => {
    readonly endpoints: ReadonlyArray<{
      readonly endpointId: string;
      readonly scheme: WebhookSignatureScheme;
      readonly path: string;
      readonly awaitingSecret: boolean;
    }>;
    readonly published: boolean;
  };
  readonly create: (input: {
    readonly scheme: WebhookSignatureScheme;
    readonly label: string;
    readonly signature?: WebhookSignatureFormat;
  }) => Promise<
    | {
        readonly status: "created";
        readonly endpointId: string;
        readonly path: string;
        readonly published: boolean;
      }
    | {
        readonly status: "awaiting-secret";
        readonly endpointId: string;
        readonly path: string;
      }
    | {
        readonly status: "refused";
        readonly kind:
          | "public-not-granted"
          | "unknown-endpoint"
          | "full"
          | "missing-signature-format"
          | "signature-header-dropped";
      }
  >;
  readonly setSecret: (
    endpointId: string,
    secret: string,
    asked?: { readonly threadId: string; readonly confirmedOnCard: boolean },
  ) => Promise<
    | { readonly status: "set"; readonly published: boolean }
    | { readonly status: "refused"; readonly kind: string }
  >;
  readonly remove: (endpointId: string) => Promise<unknown>;
  readonly endpointIds: (endpointId: string) => ReadonlyArray<string>;
  readonly publicOrigin: () => string | undefined;
  readonly deliveryLog: NonNullable<AutomationRouteDependencies["webhookDeliveries"]>["log"];
  readonly deliveryDetail: NonNullable<AutomationRouteDependencies["webhookDeliveries"]>["detail"];
  readonly leftOutReasons: NonNullable<
    AutomationRouteDependencies["webhookDeliveries"]
  >["leftOutReasons"];
}

export function wireAutomation(deps: AutomationDependencies) {
  // The webhook source and endpoint creator belong to the public entrance, which is wired later.
  const webhookEventSourceSlot = lateIntegrationEventSources();
  let webhookEndpointPort: WebhookEndpointPort | undefined;
  const webhookEndpointSlot = {
    bind(port: WebhookEndpointPort): void {
      webhookEndpointPort = port;
    },
    current(): WebhookEndpointPort | undefined {
      return webhookEndpointPort;
    },
  };
  const integrationEventSources = combineIntegrationEventSources([
    deps.integrationEventSources,
    webhookEventSourceSlot.provider,
  ]);
  const {
    automationEventStore,
    capacityScheduler,
    agentRunOrchestration,
    externalContentIngestionStore,
    readHarnessProcessReceipts,
    hostDrain,
    folderlessThreadService,
    contributeFolderlessTools,
    checkoutCompletedThreadSource,
    checkoutInactiveThreadSource,
    checkoutThreadKeptForOpenPullRequest,
    threadWakeups,
    checkoutThreadService,
    codeEvidence,
    codeBoardEventStore,
    contributeCodeTools,
    contributeServerCodeTools,
    liveTurns,
    persistence,
    projectService,
    providerRuntimeRegistry,
    resolveThreadStrict,
    routeCheckoutThreadService,
    routineProposalService,
    serverConnection,
    serverProjectStore,
    windowAuthorityStore,
    folderThreadProjection,
    folderTurnProjection,
    folderThreadService,
    folderThreadServiceWithWorkflows,
    folderTurnService,
  } = deps;

  // The Automation projection is in-memory; rebuild it from the
  // authoritative journal on every startup. Hydration fails closed: a
  // hostile or undecodable frame, or history past the scan cap, leaves the
  // projection empty instead of trusting a partial stream. The host still
  // starts; the Automation list reports the degraded state and the
  // scheduler never starts, so nothing fires against history it never read.
  // A live rehydration that fails later revokes the same state.
  let automationHistoryAvailable =
    hydrateAutomationProjection({
      store: automationEventStore,
      projection: persistence.automationProjection,
    }) === "ok";
  // Shared device destinations, the two ways to send (a notification service,
  // or this host's own APNs/FCM credentials), host-side secret floor, and
  // durable delivery receipts. A computer linked to one that offers push hands checked
  // v2 messages to it first and falls back to its own way if available.
  const pushNotificationTokenStore = createPushNotificationTokenStore({
    dataDirectory: persistence.dataDirectory,
    journal: persistence.journal,
    uuid: randomUUID,
    hostActorId: OCTANT_LOCAL_ACTOR_ID,
  });
  const pushPlatformCredentials =
    deps.options.credentialBrokerUrl === undefined ||
    deps.options.credentialBrokerToken === undefined
      ? undefined
      : makePushPlatformCredentialBrokerClient({
          url: deps.options.credentialBrokerUrl,
          token: deps.options.credentialBrokerToken,
        });
  const secretNamespaces: Array<StoredSecretNamespace> = [];
  if (
    deps.options.credentialBrokerUrl !== undefined &&
    deps.options.credentialBrokerToken !== undefined
  ) {
    const brokerOptions = {
      url: deps.options.credentialBrokerUrl,
      token: deps.options.credentialBrokerToken,
    };
    const readProviderReference = makeProviderKeyReferenceReader(brokerOptions);
    secretNamespaces.push({
      listIds: () => persistence.readProviderInstances().map((instance) => String(instance.id)),
      store: makeCredentialBrokerClient(brokerOptions),
      referenceStatus: async (id) => (await readProviderReference(id)).status,
    });
    if (pushPlatformCredentials !== undefined) {
      secretNamespaces.push({
        listIds: () => [DIRECT_PUSH_CREDENTIAL_REFS.apple, DIRECT_PUSH_CREDENTIAL_REFS.google],
        store: pushPlatformCredentials,
      });
    }
  }
  const rememberedThreadSecrets = deps.rememberedThreadSecrets;
  const heldSecretValues = createHeldSecretValuesReader({
    namespaces: secretNamespaces,
    ...(rememberedThreadSecrets === undefined
      ? {}
      : {
          rememberedThreadSecrets: {
            listPasted: () =>
              rememberedThreadSecrets
                .list()
                .filter((entry) => entry.source === "pasted")
                .map(({ id, name }) => ({ id, name })),
            resolvePasted: async (id, name) => {
              const resolved = await rememberedThreadSecrets.resolve(id, name);
              if (resolved === undefined) return { status: "missing" };
              if (resolved.kind === "value") return { status: "found", value: resolved.value };
              return { status: "missing" };
            },
          },
        }),
  });
  const notificationService = new PhoneNotificationServiceClient({
    fetch: (url, init) => globalThis.fetch(url, init),
    now: Date.now,
  });
  const pushSenderService = new PushSenderService({
    dataDirectory: persistence.dataDirectory,
    credentials: pushPlatformCredentials,
    journal: persistence.journal,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    hostActorId: OCTANT_LOCAL_ACTOR_ID,
    legacySetting: () => {
      try {
        return createHubStateStore(persistence.dataDirectory).load().hub?.directPush;
      } catch {
        return undefined;
      }
    },
    onCredentialChanged: () => heldSecretValues.invalidate(),
    builtInService: PUBLIC_OCTANT_CONNECT,
    servicePlatforms: (address) => notificationService.platforms(address),
  });
  void pushSenderService.refreshCredentialPresence().catch(() => undefined);
  const directPushSender = createDirectPushSender({
    credentials: pushSenderService.credentialSource(),
    environment: () => pushSenderService.environment(),
    now: Date.now,
  });
  const ownPushDeliveryTransport = createRoutedPushDeliveryTransport({
    pushSender: pushSenderService,
    ownKey: createDirectPushDeliveryTransport({
      pushSender: pushSenderService,
      sender: directPushSender,
    }),
    service: createServicePushDeliveryTransport({
      pushSender: pushSenderService,
      client: notificationService,
      textKey: ({ token, ...device }) => {
        const registration = pushNotificationTokenStore.get(device);
        return registration?.token === token ? registration.textKey : undefined;
      },
    }),
  });
  const pushReceivingDevicesSlot = createPushReceivingDevicesSlot();
  const pushSenderRoutes = createPushSenderRouteHandler({
    desktopBridgeSecret: deps.options.desktopBridgeSecret,
    windowAuthorityStore,
    pushSender: pushSenderService,
    receivingDevices: pushReceivingDevicesSlot.current,
  });
  // Where this host uses a linked computer's push, checked v2 messages go to
  // it to send, and fall back to this host's own direct sender when it cannot.
  // The remote wiring binds the port once it exists.
  const hubPushHandoffSlot = createHubPushHandoffSlot();
  const pushDeliveryTransport = createHubPushDeliveryTransport({
    audience: pushSenderService.audience,
    showLabels: (deviceId, hostId) =>
      pushNotificationTokenStore.get({ hostId, deviceId })?.preferences.threadTitles === true,
    direct: ownPushDeliveryTransport,
    handoff: hubPushHandoffSlot.current,
  });
  const hasPushStanding = (hostId: string, deviceId: string): boolean =>
    permitsPush(pushSenderService.audience, deviceId) &&
    pushDestinationStands(readDeviceRegistrations(persistence.connection), {
      hostId,
      deviceId,
      now: new Date().toISOString(),
    });
  const pushComputerLabel = (): string => privateListenerDisplayName(persistence.connection);
  const automationNotificationPreferencesStore = new AutomationNotificationPreferencesStore({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString(),
  });
  const automationNotificationDeliveryStore = new AutomationNotificationDeliveryStore({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString(),
  });
  // One set of per-device send windows for thread and automation alerts alike.
  const pushRateWindows = new RemotePushRateWindows();
  const automationNotificationDelivery = new AutomationNotificationDeliveryService({
    rateWindows: pushRateWindows,
    preferences: automationNotificationPreferencesStore,
    deliveries: automationNotificationDeliveryStore,
    tokens: pushNotificationTokenStore,
    hasStanding: hasPushStanding,
    computerLabel: pushComputerLabel,
    readHeldSecrets: () => heldSecretValues.read(),
    transport: pushDeliveryTransport,
    clock: () => new Date().toISOString() as UtcTimestamp,
    uuid: randomUUID,
    journal: persistence.journal,
    hostActorId: OCTANT_LOCAL_ACTOR_ID,
    resolveAutomationProjectId: (automationId) => {
      const definition = persistence.automationProjection.getDefinition(automationId);
      return definition === undefined ? undefined : String(definition.projectId);
    },
    recordRunNotificationRef: ({ run, notificationRef, recordedAt }) => {
      const current = persistence.automationProjection.getRun(run.id);
      if (current === undefined) return;
      if (current.notificationRefs.includes(notificationRef as never)) return;
      try {
        automationEventStore.appendNotificationRefRecorded({
          automationId: current.automationId,
          runId: current.id,
          notificationRef,
          expectedVersion: current.version,
          recordedAt,
        });
      } catch {
        // Notification ref append failure never changes run lifecycle.
      }
    },
  });
  const automationNotificationRoutes = createAutomationNotificationRouteHandler({
    windowAuthorityStore,
    preferences: automationNotificationPreferencesStore,
    delivery: automationNotificationDelivery,
  });
  const quietDecisions = new DecisionHistory();
  const readFinishWaitTarget = (
    input: {
      readonly threadId: string;
      readonly mode: AutomationMode;
      readonly projectId: string;
    },
    checkDecisionHistory = false,
  ): ThreadFinishTargetFacts => {
    const queued =
      deps.threadMessageQueue?.hasQueued(
        decodeThreadMessageQueueScope({ mode: input.mode, threadId: input.threadId }),
      ) === true;
    const harnessWaiting = deps.threadAwaitsHarnessApproval?.(input.threadId) === true;
    if (input.mode === THREAD_ROUTE.text) {
      let view;
      try {
        view = readToolEnabledTextView(
          persistence,
          decodeThreadId(input.threadId),
          folderlessThreadService,
        );
        if (view === undefined) return { kind: "unavailable", reason: "missing" };
      } catch {
        return { kind: "unavailable", reason: "missing" };
      }
      const thread = view.thread;
      if (thread.lifecycle === "deleting" || thread.lifecycle === "deleted") {
        return { kind: "unavailable", reason: "deleted" };
      }
      if (thread.lifecycle === "archived") {
        return { kind: "unavailable", reason: "archived" };
      }
      if (thread.projectId === undefined || String(thread.projectId) !== input.projectId) {
        return { kind: "unavailable", reason: "moved" };
      }
      let latestCompletedTurn:
        | { readonly turnId: string; readonly completedAt: UtcTimestamp }
        | undefined;
      let hasOpenQuestion = false;
      for (const turn of view.turns) {
        const attempt = turn.attempts.at(-1);
        if (attempt === undefined) continue;
        if (attempt.pendingQuestion !== undefined) hasOpenQuestion = true;
        if (attempt.outcome === "completed") {
          if (
            latestCompletedTurn === undefined ||
            attempt.updatedAt >= latestCompletedTurn.completedAt
          ) {
            latestCompletedTurn = {
              turnId: String(attempt.turnId),
              completedAt: attempt.updatedAt,
            };
          }
        }
      }
      return {
        kind: "present",
        threadId: String(thread.id),
        mode: THREAD_ROUTE.text,
        projectId: String(thread.projectId),
        working: folderlessThreadService.isTurnActive(thread.id),
        hasOpenRequest: hasOpenQuestion || harnessWaiting,
        hasPendingDecision: false,
        hasQueuedMessage: queued,
        done: thread.completedAt !== undefined,
        ...(thread.completedAt === undefined ? {} : { doneAt: thread.completedAt }),
        ...(latestCompletedTurn === undefined ? {} : { latestCompletedTurn }),
      };
    }
    if (input.mode === THREAD_ROUTE.folder) {
      const thread = folderThreadProjection.read(decodeThreadId(input.threadId));
      if (thread === undefined) return { kind: "unavailable", reason: "missing" };
      if (thread.lifecycle === "deleting" || thread.lifecycle === "deleted") {
        return { kind: "unavailable", reason: "deleted" };
      }
      if (thread.lifecycle === "archived") {
        return { kind: "unavailable", reason: "archived" };
      }
      if (String(thread.projectId) !== input.projectId) {
        return { kind: "unavailable", reason: "moved" };
      }
      const turns = folderTurnProjection.listForThread(thread.id);
      let latestCompletedTurn:
        | { readonly turnId: string; readonly completedAt: UtcTimestamp }
        | undefined;
      for (const turn of turns) {
        if (turn.status !== "completed") continue;
        if (
          latestCompletedTurn === undefined ||
          turn.updatedAt >= latestCompletedTurn.completedAt
        ) {
          latestCompletedTurn = { turnId: String(turn.turnId), completedAt: turn.updatedAt };
        }
      }
      const pendingRequest =
        deps.workRequestService
          ?.listForThread(thread.projectId, thread.id)
          .some((request) => request.status === "pending") === true;
      const pendingDecision = checkDecisionHistory
        ? !quietDecisions.clearForSettlement(
            (history) => folderTurnDecisionHistory(thread, turns, history),
            deps.decisionResolved,
          )
        : folderTurnDecision(thread, turns) !== undefined;
      const doneAt = thread.markedDoneAt ?? thread.completedAt;
      return {
        kind: "present",
        threadId: String(thread.id),
        mode: THREAD_ROUTE.folder,
        projectId: String(thread.projectId),
        working:
          liveTurns.read(String(thread.id)) !== undefined ||
          folderTurnService.isTurnStarting(thread.id),
        hasOpenRequest: pendingRequest || harnessWaiting,
        hasPendingDecision: pendingDecision,
        hasQueuedMessage: queued,
        done: thread.completionConfirmed === true || thread.completedAt !== undefined,
        ...(doneAt === undefined ? {} : { doneAt }),
        ...(latestCompletedTurn === undefined ? {} : { latestCompletedTurn }),
      };
    }
    const thread = persistence.readThreadWithCheckout(decodeThreadId(input.threadId));
    if (thread === undefined) return { kind: "unavailable", reason: "missing" };
    if (thread.lifecycle === "archived") {
      return { kind: "unavailable", reason: "archived" };
    }
    if (String(thread.projectId) !== input.projectId) {
      return { kind: "unavailable", reason: "moved" };
    }
    const windowRead = codeBoardEventStore.conversationWindow({
      threadId: thread.id,
      limit: 20,
    });
    let latestCompletedTurn:
      | { readonly turnId: string; readonly completedAt: UtcTimestamp }
      | undefined;
    if (windowRead.status === "ok") {
      for (const turn of windowRead.window.turns) {
        if (turn.status !== "completed") continue;
        if (
          latestCompletedTurn === undefined ||
          turn.updatedAt >= latestCompletedTurn.completedAt
        ) {
          latestCompletedTurn = {
            turnId: String(turn.operationId),
            completedAt: turn.updatedAt,
          };
        }
      }
    }
    const doneAt = thread.markedDoneAt ?? thread.completedAt;
    return {
      kind: "present",
      threadId: String(thread.id),
      mode: THREAD_ROUTE.checkout,
      projectId: String(thread.projectId),
      working: liveTurns.read(String(thread.id)) !== undefined,
      hasOpenRequest: deps.checkoutTurnAwaitsPerson?.(String(thread.id)) === true || harnessWaiting,
      hasPendingDecision: checkDecisionHistory
        ? !quietDecisions.clearForSettlement(
            (history) => deps.checkoutTurnDecisions?.historyForThread(thread, history),
            deps.decisionResolved,
          )
        : deps.checkoutTurnDecisions?.forThread(thread) !== undefined,
      hasQueuedMessage: queued,
      done: doneAt !== undefined,
      ...(doneAt === undefined ? {} : { doneAt }),
      ...(latestCompletedTurn === undefined ? {} : { latestCompletedTurn }),
    };
  };

  const listFinishWaitTargets = async (input: {
    readonly accessible: ReadonlyMap<string, ThreadRoute>;
  }) => {
    const candidates: Array<AutomationFinishWaitTargetCandidate> = [];
    const projectName = (projectId: string): string =>
      persistence.readProject(projectId as never)?.name ??
      serverProjectStore.project(projectId)?.name ??
      "Project";
    const statusOf = (
      facts: ThreadFinishTargetFacts,
    ): AutomationFinishWaitTargetCandidate["status"] => {
      if (facts.kind !== "present") return "unavailable";
      if (facts.done) return "done";
      if (facts.working) return "working";
      if (facts.hasOpenRequest || facts.hasPendingDecision) return "waiting";
      return "idle";
    };
    for (const thread of persistence.readThreadsWithCheckout()) {
      if (thread.lifecycle === "archived") continue;
      if (input.accessible.get(String(thread.projectId)) !== THREAD_ROUTE.checkout) continue;
      const facts = readFinishWaitTarget({
        threadId: String(thread.id),
        mode: THREAD_ROUTE.checkout,
        projectId: String(thread.projectId),
      });
      candidates.push({
        threadId: String(thread.id),
        mode: THREAD_ROUTE.checkout,
        projectId: thread.projectId,
        projectName: projectName(String(thread.projectId)),
        title: thread.title,
        status: statusOf(facts),
        alreadyTurnFinished: isThreadFinishConditionMetNow(facts, "turn-finished"),
        alreadyDone: isThreadFinishConditionMetNow(facts, "done"),
        hostId: LOCAL_HOST_ID,
      });
    }
    for (const thread of folderThreadProjection.list()) {
      if (thread.lifecycle !== "active") continue;
      if (input.accessible.get(String(thread.projectId)) !== THREAD_ROUTE.folder) continue;
      const facts = readFinishWaitTarget({
        threadId: String(thread.id),
        mode: THREAD_ROUTE.folder,
        projectId: String(thread.projectId),
      });
      candidates.push({
        threadId: String(thread.id),
        mode: THREAD_ROUTE.folder,
        projectId: thread.projectId,
        projectName: projectName(String(thread.projectId)),
        title: thread.title,
        status: statusOf(facts),
        alreadyTurnFinished: isThreadFinishConditionMetNow(facts, "turn-finished"),
        alreadyDone: isThreadFinishConditionMetNow(facts, "done"),
        hostId: LOCAL_HOST_ID,
      });
    }
    for (const thread of persistence.readThreadsWithoutFolder()) {
      if (thread.lifecycle !== "active" || thread.projectId === undefined) continue;
      if (input.accessible.get(String(thread.projectId)) !== THREAD_ROUTE.text) continue;
      const facts = readFinishWaitTarget({
        threadId: String(thread.id),
        mode: THREAD_ROUTE.text,
        projectId: String(thread.projectId),
      });
      candidates.push({
        threadId: String(thread.id),
        mode: THREAD_ROUTE.text,
        projectId: thread.projectId,
        projectName: projectName(String(thread.projectId)),
        title: thread.title,
        status: statusOf(facts),
        alreadyTurnFinished: isThreadFinishConditionMetNow(facts, "turn-finished"),
        alreadyDone: isThreadFinishConditionMetNow(facts, "done"),
        hostId: LOCAL_HOST_ID,
      });
    }
    const remote = deps.hostSiblingThreadsSlot?.currentRemote();
    const remoteListed =
      remote === undefined
        ? { targets: [], remoteMembers: [] }
        : await listRemoteFinishWaitTargets(remote);
    return {
      targets: mergeFinishWaitTargetCandidates(candidates, remoteListed.targets),
      remoteMembers: remoteListed.remoteMembers,
    };
  };

  const readRemoteTargetForRoute = async (input: {
    readonly memberId: string;
    readonly threadId: string;
    readonly mode: AutomationMode;
    readonly projectId: string;
  }) => {
    const remote = deps.hostSiblingThreadsSlot?.currentRemote();
    if (remote === undefined) {
      return {
        kind: "offline" as const,
        reason: "unreachable" as const,
        message: REMOTE_FINISH_WAIT_UNREACHABLE_MESSAGE,
      };
    }
    return readRemoteFinishWaitTarget(remote, input);
  };

  // Definitions and projection keys stay local. Paired principals carry the
  // stable id of the listener that authenticated them, resolved on demand.
  const automationHost = {
    hostId: String(LOCAL_HOST_ID),
    remoteHostId: () =>
      deps.options.remoteListener?.services.hostId ??
      privateListenerHostId({
        connection: persistence.connection,
        dataDirectory: persistence.dataDirectory,
        identityFiles: deps.options.serverIdentityFiles,
      }),
  };
  function handedOffActivity(run: AutomationRun) {
    return workflowHandoffActivity(
      run,
      (runId) => persistence.scriptedWorkflowProjection.run(runId),
      (runId) => deps.workflowEngine?.activations.processOutstanding(runId) ?? true,
    );
  }
  const automationCommandService = new AutomationCommandService({
    store: automationEventStore,
    projection: persistence.automationProjection,
    ...automationHost,
    clock: () => new Date().toISOString(),
    workflowActivity: handedOffActivity,
    readChildren: (threadId) =>
      agentRunOrchestration.parentSummary(decodeAgentRunParentThreadId(threadId)),
    isTargetThreadAvailable: (target) => readFinishWaitTarget(target).kind === "present",
    coordinatorKeepsPlaybook: (threadId, projectId, name) =>
      deps.coordinatorService?.isCoordinator(threadId) === true &&
      deps.playbookService?.hasPlaybook(projectId, name) === true,
    isChildThreadOf: (parentThreadId, candidateThreadId) => {
      if (
        agentRunOrchestration
          .parentSummary(decodeAgentRunParentThreadId(parentThreadId))
          .some((child) => String(child.runId) === candidateThreadId)
      ) {
        return true;
      }
      try {
        const code = persistence.readThreadWithCheckout(decodeThreadId(candidateThreadId));
        return (
          code?.coordinatorThreadId !== undefined &&
          String(code.coordinatorThreadId) === parentThreadId
        );
      } catch {
        return false;
      }
    },
  });
  // The one host-local durable scheduler (A3) plus the ordinary-thread
  // dispatcher (A4). Claims stay journaled; the dispatcher revalidates
  // authority, creates at most one thread per occurrence, and
  // launches the first turn behind a durable intent/claim. Folder turns use the
  // provider-backed first-turn runtime through the ordinary thread
  // and turn services.
  /** The mode a checkout Project's new threads start in now. */
  const checkoutProjectNewThreadMode = (projectId: ProjectId) => {
    const project = persistence.readProject(projectId);
    const settings = persistence.readCheckoutSettings()?.settings;
    return defaultPermissionModeFor({
      project: project?.type === THREAD_ROUTE.checkout ? project : undefined,
      settings: {
        defaultExecutionPolicy: settings?.defaultExecutionPolicy ?? "approval-gated",
        defaultAutoApprove: settings?.defaultAutoApprove,
      },
    });
  };
  const automationCodeDispatch = createAutomationCheckoutDispatchPort({
    startedPlaybookRun: (input) =>
      deps.playbookService?.startedForAutomation(input.threadId, input.automationRunId),
    // A routine's playbook runs only while its thread still coordinates.
    startPlaybookRun: (input) => {
      const playbooks = deps.playbookService;
      if (
        playbooks === undefined ||
        deps.coordinatorService?.isCoordinator(input.threadId) !== true
      ) {
        return {
          status: "refused",
          message: "This thread no longer coordinates, so its playbook cannot start.",
        };
      }
      return playbooks.startForAutomation(input.threadId, input.projectId, input.name, {
        automationId: input.automationId,
        automationRunId: input.automationRunId,
      });
    },
    stopPlaybookRun: (input) =>
      deps.playbookService?.stopForAutomation(input.threadId, input.automationRunId),
    sourceBranchForRun: async (run): Promise<AutomationSourceBranch> => {
      const binding = run.definitionSnapshot.binding;
      const none = {
        kind: "unavailable",
        message: "The bound Project checkout has no available source branch.",
      } as const;
      if (binding.kind !== THREAD_ROUTE.checkout) return none;
      // A server Project's branch is read on its server, which is also the
      // run's first contact with it: one that cannot be reached runs nothing.
      const onServer = await serverRoutineSourceBranch(
        { store: serverProjectStore, connection: serverConnection },
        String(binding.projectId),
      );
      if (onServer !== undefined) return onServer;
      const checkout = persistence.readCodeCheckout(binding.checkoutId);
      return checkout?.availability === "available" && checkout.head.kind === "branch"
        ? { kind: "branch", name: checkout.head.name }
        : none;
    },
    prepareFileInput: async (run, input) => {
      if (automationRunEventSource(run) !== undefined) {
        const current = await prepareEventRunAdmission(run, input.signal, input.current);
        const context = automationFileContext(run);
        if (current === undefined || context === undefined || !current()) return undefined;
        const marked = externalContentIngestionStore.record({
          threadId: input.threadId,
          provenance: { origin: "external-content", sourceLabel: "routine-integration-event" },
          contentReference: context.referenceId,
          correlationId: randomUUID(),
          authorized: true,
        });
        return marked.kind === "recorded" || marked.kind === "already-recorded"
          ? current
          : undefined;
      }
      const authority = resolveAutomationFileSourceAuthority(
        automationAuthorityDeps,
        run.definitionSnapshot,
        new Date().toISOString() as UtcTimestamp,
      );
      if (authority === undefined) return undefined;
      const current = await prepareAutomationCodeFileInput({
        ...input,
        run,
        filesystem: liveWorkFilesystem,
        authority,
        current: () => input.current() && routineFileInputCurrent(run),
      });
      const context = automationFileContext(run);
      if (current === undefined || context === undefined || !current()) return undefined;
      const marked = externalContentIngestionStore.record({
        threadId: input.threadId,
        provenance: { origin: "external-content", sourceLabel: "file-arrival-routine" },
        contentReference: context.referenceId,
        correlationId: randomUUID(),
        authorized: true,
      });
      return marked.kind === "recorded" || marked.kind === "already-recorded" ? current : undefined;
    },
    checkoutThreadService: {
      execute: async (windowId, command) =>
        routeCheckoutThreadService.execute(windowId, command as never) as Promise<{
          readonly kind: string;
          readonly thread?: { readonly id: ThreadId; readonly checkoutId?: string };
        }>,
      bootstrap: async (windowId) => {
        const bootstrap = await routeCheckoutThreadService.bootstrap(windowId);
        return {
          threads: bootstrap.threads.map((thread) => ({
            id: thread.id,
            checkoutId: String(thread.checkoutId),
            executionPolicy: thread.executionPolicy,
          })),
        };
      },
    },
    operations: {
      execute: async (windowId, command, options) => {
        if (routeCheckoutThreadService.executeOperation === undefined) {
          throw new Error("Code operation runtime is unavailable.");
        }
        return routeCheckoutThreadService.executeOperation(windowId, command as never, options);
      },
    },
    evidence: codeEvidence,
    clock: () => new Date().toISOString() as UtcTimestamp,
    uuid: randomUUID,
    // Read at each run, so a routine opted into its Project's level runs at
    // the level that Project's new threads start at then.
    projectLevel: checkoutProjectNewThreadMode,
  });
  const automationWorkDispatch = createAutomationFolderDispatchPort({
    readTurn: (requestId) => folderTurnProjection.lookup(requestId),
    prepareFileInput: async (run, signal) => {
      if (automationRunEventSource(run) !== undefined)
        return prepareEventRunAdmission(run, signal, () => true);
      const authority = resolveAutomationFileSourceAuthority(
        automationAuthorityDeps,
        run.definitionSnapshot,
        new Date().toISOString() as UtcTimestamp,
      );
      if (authority === undefined) return undefined;
      return prepareAutomationFileRunAdmission({
        run,
        filesystem: liveWorkFilesystem,
        authority,
        current: () => routineFileInputCurrent(run),
        signal,
      });
    },
    markFileInput: ({ run, threadId, contentReference }) => {
      if (!routineFileInputCurrent(run)) return false;
      try {
        const marked = externalContentIngestionStore.record({
          threadId,
          provenance: {
            origin: "external-content",
            sourceLabel:
              automationRunEventSource(run) === undefined
                ? "file-arrival-routine"
                : "routine-integration-event",
          },
          contentReference,
          correlationId: randomUUID(),
          authorized: true,
        });
        return marked.kind === "recorded" || marked.kind === "already-recorded";
      } catch {
        return false;
      }
    },
    threads: {
      execute: async (windowId, command) =>
        folderThreadServiceWithWorkflows.execute(windowId, command as never) as Promise<{
          readonly kind: string;
          readonly thread?: { readonly id: ThreadId };
        }>,
      bootstrap: async (windowId) => {
        const bootstrap = await folderThreadServiceWithWorkflows.bootstrap(windowId);
        return {
          threads: bootstrap.threads.map((thread) => ({
            id: thread.id,
            workingDirectory: thread.workingDirectory,
          })),
        };
      },
    },
    turns: {
      startFirstTurn: async (windowId, command, options) =>
        folderTurnService.startFirstTurn(windowId, command, options),
    },
    reachServer: (run) =>
      reachServerProject(
        { store: serverProjectStore, connection: serverConnection },
        String(run.definitionSnapshot.projectId),
      ),
    clock: () => new Date().toISOString() as UtcTimestamp,
    uuid: randomUUID,
  });
  const automationFolderlessDispatch = createAutomationFolderlessDispatchPort({
    [THREAD_ROUTE.text]: {
      toolsOff: (threadId) => persistence.readThreadWithoutFolder(threadId)?.toolsOff === true,
      read: (threadId) => folderlessThreadService.read(threadId),
      execute: async (command, context) => folderlessThreadService.execute(command, context),
    },
    clock: () => new Date().toISOString() as UtcTimestamp,
  });
  const observeRunStatusChanged = (input: {
    readonly run: AutomationRun;
    readonly previousLifecycle: AutomationRun["lifecycle"];
  }) => {
    try {
      automationNotificationDelivery.observeRunStatusChanged(input);
    } catch {
      /* Notification failure never changes run lifecycle truth. */
    }
  };
  const automationAuthorityDeps: ResolveAutomationAuthorityLiveFactsDeps = {
    hostId: String(LOCAL_HOST_ID),
    readProject: (projectId) => persistence.readProject(projectId as never),
    readServerProject: (projectId) => serverRoutineBinding(serverProjectStore, projectId),
    readProviderInstance: (providerInstanceId) =>
      persistence.readProviderInstance(providerInstanceId as never),
    providerRefusal: (instance) => harnessOffRefusal(persistence, instance),
    conversationRefusal: (threadId, followUp) => {
      const thread = persistence.readThreadWithoutFolder(decodeThreadId(threadId));
      if (thread === undefined) return undefined;
      // A routine's launch checks each account itself and is believed. A
      // follow-up is not launched only to hear that it waits on.
      const reports = followUp
        ? recentAccountReports(providerRuntimeRegistry.observedStates(), Date.now())
        : [];
      return harnessOffConversationRefusal(persistence, thread, reports);
    },
    providerSupportsModel: (providerInstanceId, modelId) => {
      const instance = persistence.readProviderInstance(providerInstanceId as never);
      if (instance === undefined || !instance.enabled) return false;
      const catalog = persistence.readProviderCatalog?.(providerInstanceId as never);
      if (catalog === undefined) return true;
      const models = (catalog as { readonly models?: ReadonlyArray<{ readonly id: string }> })
        .models;
      return models?.some((model) => model.id === modelId) ?? true;
    },
    readExecutionProfileVersion: (profileId) => {
      const profile = readAutomationProfile(
        (id) => persistence.readAgentProfile(id),
        profileId as never,
      );
      if (profile === undefined) return undefined;
      return {
        version: profile.version,
        executionPolicy: profile.defaultExecutionPolicy,
      };
    },
    readCodeCheckoutAvailable: (input) => {
      const project = persistence.readProject(input.projectId as never);
      if (project === undefined || project.type !== THREAD_ROUTE.checkout) return false;
      const latest =
        "bindingHistory" in project ? project.bindingHistory.at(-1)?.revisionId : undefined;
      if (String(latest) !== input.bindingRevisionId) {
        return false;
      }
      const checkout = persistence.readCodeCheckout(input.checkoutId as never);
      return (
        checkout !== undefined &&
        checkout.availability === "available" &&
        String(checkout.repositoryId) === input.repositoryId
      );
    },
    isAuthorDeviceAuthorized: (author) => {
      const devices = readDeviceRegistrations(persistence.connection);
      const matching = devices.find(
        (device) =>
          device.device_id === String(author.deviceId) &&
          device.state === "active" &&
          device.credential_generation === author.credentialGeneration,
      );
      if (matching === undefined) return false;
      return (
        deps.personDevices.isPersonDevice(matching.device_id) &&
        readDeviceAccessLevel(persistence.connection, matching.device_id) === "full"
      );
    },
  };
  function routineSnapshotAuthorityCurrent(snapshot: AutomationDefinitionSnapshot): boolean {
    if (snapshot.targetPolicy === "workflow-run")
      return workflowRoutineProjectCurrent(automationAuthorityDeps, snapshot);
    const definition = { hostId: snapshot.hostId };
    const run = {
      definitionSnapshot: snapshot,
      authoritySnapshot: {
        ...snapshot.authorityProfile,
        capturedAt: new Date().toISOString() as UtcTimestamp,
      },
    };
    const facts = resolveAutomationAuthorityLiveFacts(automationAuthorityDeps, { definition, run });
    return revalidateAutomationAuthority({ definition, run, facts }).kind === "ok";
  }
  function readCodeRoutineTurn(run: AutomationRun) {
    if (run.threadId === undefined) return undefined;
    const threadId = decodeThreadId(String(run.threadId));
    const thread = persistence.readThreadWithCheckout(threadId);
    if (thread === undefined) return undefined;
    const result = codeBoardEventStore.conversationWindow({
      threadId,
      through: automationCodeOperationId(run),
      limit: 1,
    });
    if (result.status !== "ok") return undefined;
    const turn = result.window.turns.find(
      (entry) => String(entry.operationId) === String(automationCodeOperationId(run)),
    );
    if (turn === undefined) return undefined;
    const prompt = codeEvidence.read(turn.prompt);
    if (prompt === undefined) return undefined;
    const runtimeState =
      run.definitionSnapshot.quietWhenNothingToDo === true && turn.status === "completed"
        ? persistence
            .readCheckoutRuntimeWorks(threadId)
            .find(
              ({ work }) =>
                work.kind === "provider-turn" && String(work.id) === String(turn.operationId),
            )?.work.state
        : undefined;
    const runtimeActive = deps.codeActiveTurns.get(threadId)?.operationId === turn.operationId;
    return { thread, turn, prompt, runtimeState, runtimeActive };
  }
  function routineEventActivity(definition: {
    readonly id: AutomationRun["automationId"];
  }): "quiet" | "busy" | "unknown" {
    const history = persistence.automationProjection.listRuns({
      automationId: definition.id,
      limit: 64,
    });
    if (history.nextCursor !== undefined) return "unknown";
    for (const run of history.runs) {
      if (isAutomationRunLifecycleActive(run.lifecycle)) return "busy";
      if (run.definitionSnapshot.targetPolicy === "workflow-run" && run.lifecycle === "completed") {
        const activity = handedOffActivity(run);
        if (activity !== "quiet") return activity;
      }
      if (run.threadId === undefined) continue;
      if (
        liveTurns.read(String(run.threadId)) !== undefined ||
        agentRunOrchestration
          .parentSummary(decodeAgentRunParentThreadId(String(run.threadId)))
          .some((child) => isAgentRunActiveStatus(child.lifecycleStatus))
      )
        return "busy";
      if (run.firstTurnAcceptance === undefined) continue;
      if (run.definitionSnapshot.mode === THREAD_ROUTE.folder) {
        const turn = folderTurnProjection.lookup(
          decodeFolderTurnRequestId(String(run.firstTurnRequestId)),
        );
        if (turn === undefined) return "unknown";
        if (String(turn.threadId) !== String(run.threadId)) return "unknown";
        if (!["completed", "failed", "cancelled"].includes(turn.status)) return "busy";
      } else if (run.definitionSnapshot.mode === THREAD_ROUTE.checkout) {
        const observed = readCodeRoutineTurn(run);
        if (observed === undefined) return "unknown";
        if (String(observed.turn.sessionId) !== String(run.firstTurnRequestId)) return "unknown";
        if (!["completed", "failed", "interrupted"].includes(observed.turn.status)) return "busy";
      }
    }
    return "quiet";
  }
  function routineFileInputCurrent(captured: AutomationThreadRun): boolean {
    const event = automationRunEventSource(captured);
    if (event !== undefined) {
      const definition = persistence.automationProjection.getDefinition(captured.automationId);
      const run = persistence.automationProjection.getThreadRun(captured.id);
      const source = persistence.automationProjection.getEventSource(captured.automationId);
      if (
        definition?.lifecycle !== "enabled" ||
        run === undefined ||
        run.cancellationTombstone !== undefined ||
        !isAutomationRunLifecycleActive(run.lifecycle) ||
        source?.sourceIdentity !== event.checkpoint.sourceIdentity
      )
        return false;
      const facts = resolveAutomationAuthorityLiveFacts(automationAuthorityDeps, {
        definition,
        run,
      });
      return revalidateAutomationAuthority({ definition, run, facts }).kind === "ok";
    }
    const definition = persistence.automationProjection.getDefinition(captured.automationId);
    const run = persistence.automationProjection.getThreadRun(captured.id);
    const receipt = run === undefined ? undefined : automationRunFileSource(run);
    if (
      definition?.lifecycle !== "enabled" ||
      run === undefined ||
      run.cancellationTombstone !== undefined ||
      !isAutomationRunLifecycleActive(run.lifecycle) ||
      receipt === undefined ||
      run.definitionSnapshot.trigger.kind !== "file-arrival"
    )
      return false;
    const source = persistence.automationProjection.getFileSource(definition.id);
    if (
      source?.sourceIdentity !== receipt.checkpoint.sourceIdentity ||
      source.armGeneration !== receipt.checkpoint.armGeneration
    )
      return false;
    const facts = resolveAutomationAuthorityLiveFacts(automationAuthorityDeps, { definition, run });
    if (
      (facts.project?.type !== THREAD_ROUTE.folder &&
        facts.project?.type !== THREAD_ROUTE.checkout) ||
      revalidateAutomationAuthority({ definition, run, facts }).kind !== "ok"
    )
      return false;
    const root = facts.project.binding.canonicalRoot;
    const input =
      run.definitionSnapshot.trigger.directory === "."
        ? root
        : joinWorkPath(root, run.definitionSnapshot.trigger.directory);
    return receipt.files.every(
      (path) => secretGuardRefusal(joinWorkPath(input, path)) === undefined,
    );
  }
  async function prepareEventRunAdmission(
    run: AutomationThreadRun,
    signal: AbortSignal,
    admissionCurrent: () => boolean,
  ) {
    const trigger = run.definitionSnapshot.trigger;
    if (
      trigger.kind !== "integration-event" ||
      !routineFileInputCurrent(run) ||
      !admissionCurrent()
    )
      return undefined;
    const source = await integrationEventSources.bind(trigger, signal);
    if (source === undefined || source.identity !== trigger.sourceIdentity || signal.aborted)
      return undefined;
    const current = () => admissionCurrent() && routineFileInputCurrent(run) && source.current();
    return current() ? current : undefined;
  }
  /**
   * The level a checkout or folder thread runs at now, Auto included; none for a
   * thread that is gone or cannot be read. An agent's change to a routine
   * compares it with the agent's own.
   */
  const readRoutineThreadLevel = ({
    mode,
    threadId,
  }: {
    readonly mode: ThreadRoute;
    readonly threadId: string;
  }): FolderThreadAccess | undefined => {
    try {
      if (mode === THREAD_ROUTE.folder) {
        const thread = folderThreadProjection.read(decodeThreadId(threadId));
        return thread === undefined ||
          thread.lifecycle === "deleting" ||
          thread.lifecycle === "deleted"
          ? undefined
          : thread.access;
      }
      if (mode !== THREAD_ROUTE.checkout) return undefined;
      const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
      return thread === undefined
        ? undefined
        : folderThreadAccessOfPermissionMode(permissionModeOf(thread));
    } catch {
      return undefined;
    }
  };
  /** The level a checkout or folder Project's new threads start at now. */
  const readRoutineProjectLevel = ({
    mode,
    projectId,
  }: {
    readonly mode: ThreadRoute;
    readonly projectId: string;
  }): FolderThreadAccess | undefined => {
    try {
      if (mode === THREAD_ROUTE.checkout)
        return folderThreadAccessOfPermissionMode(
          checkoutProjectNewThreadMode(decodeProjectId(projectId)),
        );
      if (mode !== THREAD_ROUTE.folder) return undefined;
      const project = persistence.readProject(decodeProjectId(projectId));
      return project?.type === THREAD_ROUTE.folder
        ? folderProjectNewThreadAccess(project, folderThreadProjection.settings()?.defaultAccess)
        : undefined;
    } catch {
      return undefined;
    }
  };
  /** What the host knows now of a thread a routine runs in, read in the routine's mode. */
  const readRoutineThread = ({
    mode,
    threadId,
  }: {
    readonly mode: AutomationMode;
    readonly threadId: AutomationThreadId;
  }): AutomationFollowUpThreadFacts => {
    if (mode === THREAD_ROUTE.text) {
      const folderlessThreadId = decodeThreadId(String(threadId));
      let thread;
      try {
        thread = readToolEnabledThreadWithoutFolder(persistence, folderlessThreadId);
      } catch {
        return { kind: "missing" };
      }
      if (
        thread === undefined ||
        thread.projectId === undefined ||
        thread.lifecycle === "deleting" ||
        thread.lifecycle === "deleted"
      )
        return { kind: "missing" };
      return {
        kind: "present",
        projectId: String(thread.projectId),
        archived: thread.lifecycle === "archived",
        done: thread.completedAt !== undefined,
        busy: folderlessThreadService.isTurnActive(folderlessThreadId),
        providerInstanceId: String(thread.providerInstanceId),
        modelId: String(thread.modelId),
      };
    }
    if (mode === THREAD_ROUTE.folder) {
      const thread = folderThreadProjection.read(decodeThreadId(String(threadId)));
      if (thread === undefined || thread.lifecycle === "deleting" || thread.lifecycle === "deleted")
        return { kind: "missing" };
      return {
        kind: "present",
        projectId: String(thread.projectId),
        archived: thread.lifecycle === "archived",
        done: automationThreadIsDone(thread),
        busy:
          liveTurns.read(String(thread.id)) !== undefined ||
          folderTurnService.isTurnStarting(thread.id),
        providerInstanceId: String(thread.providerInstanceId),
        modelId: String(thread.modelId),
      };
    }
    const thread = persistence.readThreadWithCheckout(decodeThreadId(String(threadId)));
    if (thread === undefined) return { kind: "missing" };
    return {
      kind: "present",
      projectId: String(thread.projectId),
      archived: thread.lifecycle === "archived",
      done: automationThreadIsDone(thread),
      busy: liveTurns.read(String(thread.id)) !== undefined,
      providerInstanceId: String(thread.providerInstanceId),
      modelId: String(thread.modelId),
      executionPolicy: thread.executionPolicy,
      ...(persistence.readCodeCheckout(thread.checkoutId)?.availability === "unavailable"
        ? { checkoutUnavailable: true }
        : {}),
    };
  };

  /** Only a checkout thread has a folder that is looked at again; the host looks as itself. */
  const recheckThreadFolder = async ({
    mode,
    threadId,
  }: Parameters<typeof readRoutineThread>[0]) => {
    if (mode !== THREAD_ROUTE.checkout || !(checkoutThreadService instanceof CheckoutThreadService))
      return;
    await checkoutThreadService.recheckUnavailableCheckout(
      ROUTINE_HOST_SCOPE_ID,
      decodeThreadId(String(threadId)),
    );
  };
  /**
   * The checkout a Code automation is bound to. A restart leaves it Waiting
   * until something looks, and an automation may be the first to need it.
   */
  const { recheck: recheckBoundFolder, notLookedAt: boundFolderNotLookedAt } =
    createBoundFolderLook({
      look: async (binding) => {
        if (checkoutThreadService instanceof CheckoutThreadService)
          await checkoutThreadService.recheckBoundCheckout(ROUTINE_HOST_SCOPE_ID, binding);
      },
      isWaiting: (checkoutId) =>
        persistence.readCodeCheckout(checkoutId)?.availability === "waiting",
    });

  const workflowEngine = deps.workflowEngine;
  function workflowRoutineCurrent(
    definition: Extract<AutomationDefinition, { readonly targetPolicy: "workflow-run" }>,
  ) {
    const workflow = persistence.scriptedWorkflowProjection.definition(
      String(definition.workflow.definitionId),
    );
    return (
      definition.lifecycle !== "archived" &&
      workflow?.active === true &&
      String(workflow.enabled?.projectId) === String(definition.projectId) &&
      String(workflow.enabled?.revisionId) === String(definition.workflow.revisionId) &&
      workflow.triggerPlan?.generation === definition.workflow.generation &&
      workflowRoutineProjectCurrent(automationAuthorityDeps, definition) &&
      (definition.updatedBy.kind !== "remote-device" ||
        automationAuthorityDeps.isAuthorDeviceAuthorized?.(definition.updatedBy) === true)
    );
  }
  const automationDispatch = new AutomationDispatchService({
    prepareWorkflow: async (definition, run) => {
      const refused = (
        reason: import("@octant/contracts").AutomationRunFailureReason,
        message: string,
      ) => ({ kind: "refused" as const, reason, message });
      if (workflowEngine === undefined)
        return refused("workflow-not-enabled", "The Workflows engine is unavailable.");
      if (!workflowEngine.triggerPlatformSupported())
        return refused("unsupported-platform", "Workflows are unavailable on this platform.");
      if (!workflowEngine.triggerSwitchOn())
        return refused("workflows-off", "Workflows are turned off.");
      const workflow = persistence.scriptedWorkflowProjection.definition(
        String(definition.workflow.definitionId),
      );
      if (workflow?.active !== true || workflow.enabled === undefined)
        return refused("workflow-not-enabled", "The workflow is disabled.");
      if (workflow.triggerPlan?.generation !== definition.workflow.generation)
        return refused(
          "stale-generation",
          "This occurrence belongs to an older trigger generation.",
        );
      if (!workflowRoutineCurrent(definition))
        return refused(
          "authority-mismatch",
          "The workflow's Project or trigger authority changed.",
        );
      const projectId = String(definition.projectId);
      const name = definition.workflow.name;
      const readable = await workflowEngine.definitions.readTriggerSource(
        projectId,
        name,
        workflow.enabled.sourceDigest,
      );
      if (readable !== "readable")
        return refused("workflow-not-enabled", "The workflow file is missing or unreadable.");
      const origin = workflowTriggerOrigin(run);
      if (origin === undefined)
        return refused("dispatch-failed", "The occurrence has no trigger evidence.");
      const fixed = run.definitionSnapshot.workflow?.input;
      const input = checkWorkflowTriggerInput(
        workflow.enabled.declaration,
        fixed === undefined ? {} : fixed,
      );
      if (input.status !== "valid") return refused("workflow-not-enabled", input.message);
      const current = () => {
        const latest = persistence.automationProjection.getDefinition(definition.id);
        return (
          persistence.automationProjection.getRun(run.id)?.version === run.version &&
          latest?.targetPolicy === "workflow-run" &&
          latest.workflow.generation === definition.workflow.generation &&
          workflowRoutineCurrent(latest) &&
          (run.occurrence.kind !== "thread-finished" ||
            run.occurrence.armedBy?.kind !== "remote-device" ||
            automationAuthorityDeps.isAuthorDeviceAuthorized?.(run.occurrence.armedBy) === true)
        );
      };
      const signal = new AbortController().signal;
      let sourceCurrent: () => boolean = () => true;
      let triggerPullRequest: string | undefined;
      if (origin.trigger === "file-arrival") {
        const authority = resolveAutomationFileSourceAuthority(
          automationAuthorityDeps,
          run.definitionSnapshot,
          run.updatedAt,
        );
        if (authority === undefined)
          return refused("binding-mismatch", "The workflow's file source changed.");
        const prepared = await prepareAutomationFileRunAdmission({
          run,
          filesystem: liveWorkFilesystem,
          authority,
          current,
          signal,
        }).catch(() => undefined);
        if (prepared === undefined)
          return refused(
            "binding-mismatch",
            "The files in the observed batch are no longer current.",
          );
        sourceCurrent = prepared;
      }
      if (
        origin.trigger === "integration-event" &&
        definition.trigger.kind === "integration-event"
      ) {
        const trigger = definition.trigger;
        const receipt = automationRunEventSource(run);
        const source = await integrationEventSources.bind(trigger, signal);
        if (
          source === undefined ||
          source.identity !== trigger.sourceIdentity ||
          receipt === undefined ||
          receipt.checkpoint.sourceIdentity !== source.identity
        )
          return refused("binding-mismatch", "The workflow's event source changed.");
        if (
          definition.mode === THREAD_ROUTE.checkout &&
          trigger.integrationId !== AUTOMATION_WEBHOOK_INTEGRATION_ID
        ) {
          triggerPullRequest = source.approvedPullRequest?.(receipt.event);
        }
        sourceCurrent = () =>
          source.current() &&
          persistence.automationProjection.getEventSource(definition.id)?.sourceIdentity ===
            source.identity;
      }
      if (origin.trigger === "file-arrival" || origin.trigger === "integration-event") {
        const latestRead = await workflowEngine.definitions.currentDigest(projectId, name);
        if (latestRead.status !== "read")
          return refused("workflow-not-enabled", "The workflow file is missing or unreadable.");
      }
      return {
        kind: "ready",
        commit: (complete) => {
          if (!current() || !sourceCurrent()) {
            const latest = persistence.scriptedWorkflowProjection.definition(
              String(definition.workflow.definitionId),
            );
            return latest?.active === true &&
              latest.triggerPlan?.generation !== definition.workflow.generation
              ? "stale-generation"
              : "authority-mismatch";
          }
          return workflowEngine.driver.handoffTrigger({
            occurrenceId: String(run.id),
            projectId,
            definitionId: String(definition.workflow.definitionId),
            revisionId: String(definition.workflow.revisionId),
            input: input.input,
            origin,
            triggerLabel: workflowRunTriggerLabel(run.definitionSnapshot.trigger),
            ...(triggerPullRequest === undefined ? {} : { triggerPullRequest }),
            complete,
          });
        },
      };
    },
    store: automationEventStore,
    refusesNewRuns: () => hostDrain.refusal() !== undefined,
    projection: persistence.automationProjection,
    [THREAD_ROUTE.checkout]: automationCodeDispatch,
    [THREAD_ROUTE.folder]: automationWorkDispatch,
    [THREAD_ROUTE.text]: automationFolderlessDispatch,
    capacity: createAutomationCapacityAdmission({
      scheduler: capacityScheduler,
      newReservationId: randomUUID,
      now: Date.now,
      launchLeaseMs: DEFAULT_LAUNCH_CLAIM_LEASE_MS,
      wake: () => automationScheduler.poke(),
    }),
    followUpLatenessLimitHours: () =>
      (persistence.readShellSettings()?.settings ?? defaultShellSettings())
        .followUpLatenessLimitHours,
    readFollowUpThread: readRoutineThread,
    recheckThreadFolder,
    recheckBoundFolder,
    resolveFacts: (input) => resolveAutomationAuthorityLiveFacts(automationAuthorityDeps, input),
    admitCoordinatorWake: (threadId, nowMs) => {
      if (deps.coordinatorService?.isCoordinator(threadId) !== true) {
        return { allowed: true };
      }
      const counts = createCoordinatorCountStore(persistence.connection);
      const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
      const settings = persistence.readShellSettings()?.settings ?? defaultShellSettings();
      const bounds = coordinatorBoundsFor(thread?.coordinatorBounds, {
        wakesPerHour: settings.messageWakesPerHour,
        rounds: settings.messageWakeRounds,
      });
      if (counts.wakesSince(threadId, nowMs - 60 * 60_000) >= bounds.wakesPerHour) {
        return {
          allowed: false,
          message: "The coordinator reached its hourly wake bound, so the follow-up did not start.",
        };
      }
      counts.recordWake(threadId, nowMs);
      return { allowed: true };
    },
    confirmedScopeShowsProject: (scopeId, { mode, projectId }) =>
      mode === THREAD_ROUTE.text ||
      projectId === undefined ||
      deps.windowHoldsProject?.(scopeId, projectId, mode) === true,
    isConfirmedScopeCurrent: (scopeId) =>
      windowAuthorityStore.listWindowIds().some((id) => String(id) === String(scopeId)) ||
      createHostPersonScopes({
        localWindows: () => windowAuthorityStore.listWindowIds(),
        devices: () => readDeviceRegistrations(persistence.connection),
        approvedByPerson: deps.personDevices.isPersonDevice,
        hasFullAccess: (deviceId) =>
          readDeviceAccessLevel(persistence.connection, deviceId) === "full",
      }).deviceActor(scopeId) !== undefined,
    now: () => new Date().toISOString() as UtcTimestamp,
    onRunStatusChanged: observeRunStatusChanged,
  });
  const currentWorkflowGeneration = (definition: AutomationDefinition) =>
    definition.targetPolicy !== "workflow-run" || workflowRoutineCurrent(definition);
  const automationThreadFinishWatcher = new AutomationThreadFinishWatcher({
    canObserve: currentWorkflowGeneration,
    store: automationEventStore,
    projection: persistence.automationProjection,
    dispatch: automationDispatch,
    readTarget: readFinishWaitTarget,
    readRemoteTarget: async (input) => {
      const remote = deps.hostSiblingThreadsSlot?.currentRemote();
      if (remote === undefined) return { kind: "not-ready" };
      return readRemoteFinishWaitTarget(remote, input);
    },
    now: () => new Date().toISOString() as UtcTimestamp,
    latenessLimitHours: () =>
      (persistence.readShellSettings()?.settings ?? defaultShellSettings())
        .followUpLatenessLimitHours,
    wake: () => automationScheduler.poke(),
  });
  let unsubscribeThreadFinishWatcher: (() => void) | undefined;
  let unsubscribeRemoteThreadsBound: (() => void) | undefined;
  const automationScheduler = new AutomationSchedulerService({
    canClaim: currentWorkflowGeneration,
    reconcileFileSources: () => {
      workflowBindings?.cleanup();
      void automationFileSources.reconcile().catch(() => undefined);
      automationEventSources.reconcile();
      try {
        automationThreadFinishWatcher.reconcile();
        void automationThreadFinishWatcher.reconcileRemote().catch(() => undefined);
      } catch {
        /* Finish-wait failure cannot stop timed routines. */
      }
      const finishDelay = automationThreadFinishWatcher.nextCheckDelayMs();
      const sourceDelay = persistence.automationProjection
        .listDefinitions()
        .some(
          (definition) =>
            definition.lifecycle === "enabled" &&
            (definition.trigger.kind === "file-arrival" ||
              definition.trigger.kind === "integration-event"),
        )
        ? 2_000
        : undefined;
      if (sourceDelay === undefined) return finishDelay;
      if (finishDelay === undefined) return sourceDelay;
      return Math.min(sourceDelay, finishDelay);
    },
    stopFileSources: () => {
      unsubscribeThreadFinishWatcher?.();
      unsubscribeThreadFinishWatcher = undefined;
      unsubscribeRemoteThreadsBound?.();
      unsubscribeRemoteThreadsBound = undefined;
      automationThreadFinishWatcher.close();
      automationFileSources.close();
      automationEventSources.stop();
    },
    settleQuietRun: (run) => {
      const { mode, projectId } = run.definitionSnapshot;
      if (run.threadId === undefined || mode === THREAD_ROUTE.text) return false;
      const threadId = String(run.threadId);
      // Missing request readers are unknown, never permission to hide an ask.
      if (
        !(persistence.readShellSettings()?.settings ?? defaultShellSettings())
          .putAwayThreadsWhenDone ||
        deps.threadMessageQueue === undefined ||
        deps.threadAwaitsHarnessApproval === undefined ||
        deps.threadAwaitsHarnessQuestion?.(threadId) !== false ||
        liveTurns.hasQuestion(threadId)
      )
        return false;
      const facts = readFinishWaitTarget({ threadId, mode, projectId: String(projectId) }, true);
      const turnId =
        mode === THREAD_ROUTE.folder ? automationFolderTurnId(run) : automationCodeOperationId(run);
      const wakeups = threadWakeups.service?.list(mode, threadId);
      if (!quietRoutineTargetIsClear(facts, turnId, wakeups?.length)) return false;
      if (mode === THREAD_ROUTE.folder) {
        const id = decodeThreadId(threadId);
        if (deps.workRequestService === undefined) return false;
        const activity = deps.observeFolderThreadRuntime?.(id);
        if (activity === undefined || activity.executing || activity.awaitingInput) return false;
        return folderThreadService.settleQuietRoutineThread(
          id,
          String(run.firstTurnRequestId),
          run.claimedAt,
        );
      }
      const id = decodeThreadId(threadId);
      const operationId = automationCodeOperationId(run);
      const latest = latestProviderTurn(persistence.readCheckoutRuntimeWorks(id));
      if (
        !(checkoutThreadService instanceof CheckoutThreadService) ||
        deps.checkoutTurnAwaitsPerson === undefined ||
        latest?.work.state !== "completed" ||
        String(latest.work.id) !== String(operationId) ||
        deps.isCheckoutThreadFollowUpOpen?.(id) !== false ||
        checkoutThreadKeptForOpenPullRequest(threadId)
      )
        return false;
      return checkoutThreadService.settleQuietRoutineThread(id, run.claimedAt);
    },
    readFolderTurn: (requestId) => folderTurnProjection.lookup(requestId),
    readCheckoutTurn: readCodeRoutineTurn,
    readThreadWithoutFolder: (threadId) => readToolEnabledTextView(persistence, threadId),
    onRunStatusChanged: observeRunStatusChanged,
    store: automationEventStore,
    projection: persistence.automationProjection,
    dispatch: automationDispatch,
    now: () => new Date().toISOString() as UtcTimestamp,
    onHistoryUnavailable: () => {
      automationHistoryAvailable = false;
      void automationScheduler.stop();
    },
  });
  const automationFileSources = new AutomationFileSources({
    projection: persistence.automationProjection,
    scheduler: automationScheduler,
    filesystem: liveWorkFilesystem,
    watch: liveWorkFileWatchPort,
    recheckBoundFolder,
    authority: (definition) =>
      !currentWorkflowGeneration(definition)
        ? undefined
        : resolveAutomationFileSourceAuthority(
            automationAuthorityDeps,
            captureAutomationDefinitionSnapshot(definition),
            new Date().toISOString() as UtcTimestamp,
          ),
    activity: ({ definition, canonicalRoot, checkpoint }) =>
      readAutomationFileSourceActivity({
        canonicalRoot,
        activityWindow: checkpoint.activityWindow,
        activeRun: persistence.automationProjection.activeRun(definition.id),
        ports: {
          readRun: (id) => persistence.automationProjection.getRun(decodeAutomationRunId(id)),
          workflowActivity: handedOffActivity,
          readChildren: (threadId) =>
            agentRunOrchestration.parentSummary(decodeAgentRunParentThreadId(threadId)),
          readProcessReceipts: readHarnessProcessReceipts,
        },
      }),
    now: () => new Date().toISOString() as UtcTimestamp,
    monotonic: () => performance.now(),
    wake: () => automationScheduler.poke(),
  });
  const evaluateEventSourceAuthority = (definition: AutomationDefinition) => {
    if (definition.targetPolicy === "workflow-run") return undefined;
    const snapshot = captureAutomationDefinitionSnapshot(definition);
    const run = {
      definitionSnapshot: snapshot,
      authoritySnapshot: {
        ...snapshot.authorityProfile,
        capturedAt: new Date().toISOString() as UtcTimestamp,
      },
    };
    const facts = resolveAutomationAuthorityLiveFacts(automationAuthorityDeps, {
      definition,
      run,
    });
    return { facts, result: revalidateAutomationAuthority({ definition, run, facts }) };
  };
  const automationEventSources = new AutomationEventSources({
    projection: persistence.automationProjection,
    scheduler: automationScheduler,
    sources: integrationEventSources,
    activity: routineEventActivity,
    recheckBoundFolder,
    current: (definition) =>
      definition.targetPolicy === "workflow-run"
        ? workflowRoutineCurrent(definition)
        : evaluateEventSourceAuthority(definition)?.result.kind === "ok",
    blocksSharedAcknowledgements: (definition) => {
      if (definition.targetPolicy === "workflow-run") return workflowRoutineCurrent(definition);
      const authority = evaluateEventSourceAuthority(definition);
      return (
        authority !== undefined &&
        (!isPermanentAutomationAuthorityFailure(authority) ||
          boundFolderNotLookedAt(definition.binding))
      );
    },
    now: () => new Date().toISOString() as UtcTimestamp,
    monotonic: () => performance.now(),
    wake: () => automationScheduler.poke(),
  });
  if (automationHistoryAvailable) {
    unsubscribeThreadFinishWatcher = persistence.journal.subscribeCommitted((append) => {
      automationThreadFinishWatcher.onCommittedAppend(append);
      // After the commit's own readers, which the scheduler's pass reads from.
      if (endsAutomationRunTurn(append.events, persistence.automationProjection))
        setImmediate(() => automationScheduler.poke());
    });
    unsubscribeRemoteThreadsBound = deps.hostSiblingThreadsSlot?.onRemoteBound(() =>
      automationThreadFinishWatcher.notifyRemoteReady(),
    );
    automationScheduler.start();
  }
  // The host's own timer for completed threads, fed by every mode's service
  // that can archive on the host's behalf.
  const completedThreadArchiveSweep = new CompletedThreadArchiveSweep({
    sources: [
      checkoutCompletedThreadSource,
      {
        mode: THREAD_ROUTE.text,
        threads: () =>
          readThreadsWithoutFolder(persistence.connection, { settledOnly: true }).filter(
            (thread) => thread.toolsOff !== true,
          ),
        archive: (threadId: string, input: CompletedThreadArchiveInput) =>
          folderlessThreadService.archiveCompletedThread(decodeThreadId(threadId), input),
      },
      {
        mode: THREAD_ROUTE.folder,
        threads: () =>
          folderThreadProjection
            .list()
            .filter(
              (thread) =>
                folderThreadProjection.projectConversationId(thread.projectId) !== thread.id,
            ),
        archive: (threadId: string, input: CompletedThreadArchiveInput) =>
          folderThreadService.archiveCompletedThread(decodeThreadId(threadId), input),
      },
    ].flatMap((source) => (source === undefined ? [] : [source])),
    archiveAfterDays: () =>
      (persistence.readShellSettings()?.settings ?? defaultShellSettings())
        .completedThreadArchiveAfterDays,
    hasSameThreadRoutine: (mode, threadId) =>
      !automationHistoryAvailable ||
      persistence.automationProjection
        .listDefinitions()
        .some((definition) => definition.mode === mode && routineNeedsThread(definition, threadId)),
  });
  // The host's own timer for quiet threads. The sweep reads each mode's
  // projections for the cheap filter; what only the wiring can see (a queued
  // message, a waiting wake-up, a routine aimed at the thread, a pull request
  // the person keeps the thread for) is asked per candidate, after that filter.
  const quietThreadHeld = createQuietThreadHeld({
    hasQueuedMessage: (mode, threadId) =>
      deps.threadMessageQueue?.hasQueued(decodeThreadMessageQueueScope({ mode, threadId })) ===
      true,
    hasWakeup: (mode, threadId) =>
      mode !== THREAD_ROUTE.text && (threadWakeups.service?.list(mode, threadId).length ?? 0) > 0,
    hasRoutine: (threadId) =>
      persistence.automationProjection
        .listDefinitions()
        .some((definition) => routineHoldsThread(definition, threadId)),
    hasPendingDecision: (mode, threadId) => {
      if (mode === THREAD_ROUTE.checkout) {
        const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
        return thread !== undefined && deps.checkoutTurnDecisions?.forThread(thread) !== undefined;
      }
      if (mode === THREAD_ROUTE.folder) {
        const id = decodeThreadId(threadId);
        const thread = folderThreadProjection.read(id);
        return (
          thread !== undefined &&
          folderTurnDecision(thread, folderTurnProjection.listForThread(id)) !== undefined
        );
      }
      return false;
    },
    keptForOpenPullRequest: checkoutThreadKeptForOpenPullRequest,
  });
  const inactiveThreadSettleSweep = new InactiveThreadSettleSweep({
    sources: [
      checkoutInactiveThreadSource === undefined
        ? undefined
        : { ...checkoutInactiveThreadSource, held: quietThreadHeld(THREAD_ROUTE.checkout) },
      {
        mode: THREAD_ROUTE.text,
        threads: () =>
          persistence.readThreadsWithoutFolder().filter((thread) => thread.toolsOff !== true),
        lastActivity: () => readFolderlessThreadActivityTimes(persistence.connection),
        lastActivityOf: (threadId: string) =>
          readFolderlessThreadActivityTime(persistence.connection, threadId),
        held: quietThreadHeld(THREAD_ROUTE.text),
        settle: (threadId: string, input: InactiveSettleInput) =>
          folderlessThreadService.settleInactiveThread(decodeThreadId(threadId), input),
      },
      {
        mode: THREAD_ROUTE.folder,
        threads: () =>
          folderThreadProjection
            .list()
            .filter(
              (thread) =>
                folderThreadProjection.projectConversationId(thread.projectId) !== thread.id,
            ),
        lastActivity: () => {
          const latest = new Map<string, string>();
          for (const thread of folderThreadProjection.list()) {
            const turn = folderTurnProjection.latestForThread(thread.id);
            if (turn !== undefined) latest.set(String(thread.id), turn.updatedAt);
          }
          return latest;
        },
        lastActivityOf: (threadId: string) =>
          folderTurnProjection.latestForThread(decodeThreadId(threadId))?.updatedAt,
        held: quietThreadHeld(THREAD_ROUTE.folder),
        settle: (threadId: string, input: InactiveSettleInput) =>
          folderThreadService.settleInactiveThread(decodeThreadId(threadId), input),
      },
    ].flatMap((source) => (source === undefined ? [] : [source])),
    afterDays: () => effectiveInactiveSettleDays(persistence.readShellSettings()?.settings),
  });
  const prepareEventSource = ({
    command,
    current,
    signal,
  }: {
    readonly command: Extract<
      AutomationCommand,
      { readonly kind: "create-automation" | "update-automation" }
    >;
    readonly current: () => boolean;
    readonly signal: AbortSignal;
  }) => {
    const previous = persistence.automationProjection.getDefinition(command.automationId);
    const checkpoint = persistence.automationProjection.getEventSource(command.automationId);
    const snapshot = Schema.decodeUnknownSync(AutomationDefinitionSnapshot)({
      ...command.definition,
      automationId: command.automationId,
      definitionRevision: previous === undefined ? 1 : previous.definitionRevision + 1,
    });
    return prepareAutomationEventDefinition({
      definition: command.definition,
      sources: integrationEventSources,
      ...(previous === undefined ? {} : { previous }),
      ...(checkpoint === undefined ? {} : { checkpoint }),
      rearm: command.kind === "update-automation" && command.rearmEvents === true,
      current: () =>
        current() &&
        routineSnapshotAuthorityCurrent(snapshot) &&
        (command.kind !== "update-automation" ||
          command.rearmEvents !== true ||
          previous === undefined ||
          routineEventActivity(previous) === "quiet"),
      signal,
      now: () => new Date().toISOString() as UtcTimestamp,
    });
  };
  const prepareFileSource = async ({
    command,
    current,
    signal,
  }: {
    readonly command: Extract<
      AutomationCommand,
      { readonly kind: "create-automation" | "update-automation" }
    >;
    readonly current: () => boolean;
    readonly signal: AbortSignal;
  }) => {
    const previous = persistence.automationProjection.getDefinition(command.automationId);
    const snapshot = Schema.decodeUnknownSync(AutomationDefinitionSnapshot)({
      ...command.definition,
      automationId: command.automationId,
      definitionRevision: previous === undefined ? 1 : previous.definitionRevision + 1,
    });
    const authority = resolveAutomationFileSourceAuthority(
      automationAuthorityDeps,
      snapshot,
      new Date().toISOString() as UtcTimestamp,
    );
    if (authority === undefined) throw new Error("File source authority is unavailable.");
    return prepareAutomationFileDefinition({
      automationId: command.automationId,
      expectedVersion: command.expectedVersion,
      filesystem: liveWorkFilesystem,
      authority,
      definition: command.definition,
      current,
      signal,
      now: () => new Date().toISOString() as UtcTimestamp,
    });
  };
  const workflowBindings =
    workflowEngine === undefined
      ? undefined
      : new ScriptedWorkflowBindings({
          workflows: persistence.scriptedWorkflowProjection,
          historyAvailable: () => automationHistoryAvailable,
          routines: persistence.automationProjection,
          store: automationEventStore,
          execute: (...args) => automationCommandService.executeWorkflowBinding(...args),
          prepareFile: (command, current, signal) =>
            prepareFileSource({ command, current, signal }),
          prepareRearm: (input) => automationFileSources.prepareRearm(input),
          prepareEvent: (command, current, signal) =>
            prepareEventSource({ command, current, signal }),
          prepareFinish: async (trigger, principal, current) => {
            const target = {
              threadId: String(trigger.targetThreadId),
              mode: trigger.targetMode,
              projectId: String(trigger.targetProjectId),
            };
            const armedAt = new Date().toISOString() as UtcTimestamp;
            const dates = { armedAt, expiresAt: defaultThreadFinishWaitExpiry(armedAt) };
            if (trigger.targetMemberId === undefined) {
              const project = persistence.readProject(trigger.targetProjectId);
              if (project?.lifecycle !== "active" || project.type !== trigger.targetMode)
                return undefined;
              if (
                principal.kind === "local-window" &&
                project.type !== THREAD_ROUTE.text &&
                deps.windowHoldsProject?.(
                  decodeWindowId(String(principal.windowId)),
                  project.id,
                  project.type,
                ) !== true
              )
                return undefined;
              if (principal.kind === "local-window" && project.type === THREAD_ROUTE.text) {
                const projects = await projectService.bootstrap(
                  decodeWindowId(String(principal.windowId)),
                );
                if (!projects.active.some(({ id }) => String(id) === target.projectId))
                  return undefined;
              }
              if (!current()) return undefined;
              const facts = readFinishWaitTarget(target);
              if (facts.kind !== "present") return undefined;
              return {
                trigger: decodeAutomationThreadFinishedTrigger({
                  ...trigger,
                  ...dates,
                  baselineDone: facts.done,
                  ...(facts.latestCompletedTurn === undefined
                    ? {}
                    : {
                        baselineTurnId: facts.latestCompletedTurn.turnId,
                        baselineTurnAt: facts.latestCompletedTurn.completedAt,
                      }),
                }),
              };
            }
            const remote = deps.hostSiblingThreadsSlot?.currentRemote();
            if (remote === undefined || !current()) return undefined;
            const memberId = String(trigger.targetMemberId);
            const facts = await readRemoteFinishWaitTarget(remote, { ...target, memberId });
            if (facts.kind !== "present" || !current()) return undefined;
            return {
              trigger: decodeAutomationThreadFinishedTrigger({
                ...trigger,
                ...dates,
                baselineDone: facts.baselineDone,
                ...(facts.memberName === undefined ? {} : { targetMemberName: facts.memberName }),
                ...(facts.baselineTurnId === undefined
                  ? {}
                  : { baselineTurnId: facts.baselineTurnId }),
                ...(facts.baselineTurnAt === undefined
                  ? {}
                  : { baselineTurnAt: facts.baselineTurnAt }),
              }),
              remote: { memberId, projectId: target.projectId, threadId: target.threadId },
            };
          },
          projectBinding: async (projectId) => {
            const project = persistence.readProject(decodeProjectId(projectId));
            if (
              project?.lifecycle !== "active" ||
              (project.type !== THREAD_ROUTE.folder && project.type !== THREAD_ROUTE.checkout)
            )
              return undefined;
            const revision = project.bindingHistory.at(-1);
            if (revision === undefined) return undefined;
            const base = {
              hostId: LOCAL_HOST_ID,
              projectId: project.id,
              projectVersion: project.version,
            };
            if (project.type === THREAD_ROUTE.folder)
              return {
                ...base,
                mode: THREAD_ROUTE.folder,
                binding: Schema.decodeUnknownSync(AutomationBindingReceipt)({
                  ...base,
                  kind: THREAD_ROUTE.folder,
                  bindingRevisionId: revision.revisionId,
                  bindingReceiptId: workBindingReceiptId(projectId, revision.revisionId),
                }),
              };
            const root = project.binding.canonicalRoot;
            const facts = await deps.codeRepository?.observe(root, new AbortController().signal);
            const identity = {
              projectId,
              bindingRevisionId: revision.revisionId,
              canonicalRoot: root,
            };
            const checkout =
              facts?.status === "available" &&
              facts.repositoryRoot === root &&
              facts.checkout.canonicalPath === root
                ? {
                    repositoryId: facts.repositoryId,
                    checkoutId: deriveExistingWorktreeCheckoutId({
                      ...identity,
                      repositoryId: facts.repositoryId,
                    }),
                  }
                : facts?.status === "unavailable" && facts.reason === "not-repository"
                  ? plainFolderCheckoutIdentity(identity)
                  : undefined;
            if (
              checkout === undefined ||
              persistence.readProject(project.id)?.version !== project.version
            )
              return undefined;
            return {
              ...base,
              mode: THREAD_ROUTE.checkout,
              binding: Schema.decodeUnknownSync(AutomationBindingReceipt)({
                ...base,
                ...checkout,
                kind: THREAD_ROUTE.checkout,
                bindingRevisionId: revision.revisionId,
                worktreeReceiptId: codeWorktreeReceiptId({ ...identity, ...checkout }),
              }),
            };
          },
          now: () => new Date().toISOString() as UtcTimestamp,
          wake: () => automationScheduler.poke(),
        });
  if (workflowBindings !== undefined) workflowEngine?.service.bindRoutineTriggers(workflowBindings);

  const routineManagement: RoutineManagementOperations = createRoutineManagementOperations({
    historyAvailable: () => automationHistoryAvailable,
    getDefinition: (id) => persistence.automationProjection.getDefinition(id),
    execute: (command, prepared, threadTarget) =>
      automationCommandService.execute(
        command,
        undefined,
        prepared?.fileSource,
        prepared?.eventSource,
        undefined,
        threadTarget,
      ),
    prepareEventSource,
    prepareFileSource,
    eventSourceChoices: integrationEventSources.choices,
    // Deferred: who stands behind a turn is wired further down.
    maySetUpEventSource: (turn) => turnSetsUpEventSource(turn),
    offerRun: (input) => automationDispatch.offer(input),
    pokeScheduler: () => automationScheduler.poke(),
    uuid: randomUUID,
  });
  routineProposalService.bindManagement(routineManagement);
  // A checkout turn's routine tools ride the seam later areas use to add tools to
  // a checkout turn; the folder turn adds the same tools where it composes its own.
  // Each run's own turn, which acts as the host, is refused proposals and
  // change requests, and is the only turn handed its run to report on. Plan
  // may propose a routine; a change request still reads the turn's posture.
  const routineToolsForCheckoutTurn = ({
    windowId,
    thread,
    readThread,
    routineRun,
    askPerson,
    operationId,
  }: Parameters<Parameters<typeof contributeServerCodeTools>[0]>[0] & {
    readonly operationId?: string;
  }) => {
    const turn = {
      windowId,
      thread: {
        id: String(thread.id),
        mode: THREAD_ROUTE.checkout,
        projectId: String(thread.projectId),
      },
      isAutomationOrigin: routineRun !== undefined || isRoutineHostScope(windowId),
      now: Date.now,
    };
    // The turn's level in full, Auto included, which a bare posture reads as
    // Ask first. The running and the journaled level are both read and the
    // stricter wins, as the posture below does.
    const readTurnLevel = () =>
      clampFolderThreadAccess(
        folderThreadAccessOfPermissionMode(permissionModeOf(readThread() ?? thread)),
        folderThreadAccessOfPermissionMode(
          permissionModeOf(persistence.readThreadWithCheckout(thread.id) ?? thread),
        ),
      );
    // A secret card's handle is the turn's own: only a person's turn on this
    // host, which could have answered the card, may spend one.
    const secretFacts = deps.threadSecretFacts;
    const webhookSecrets =
      turn.isAutomationOrigin || operationId === undefined || secretFacts === undefined
        ? undefined
        : webhookSecretCard(secretFacts.service, {
            windowId: String(windowId),
            threadId: String(thread.id),
            turnId: operationId,
            authority: () => {
              const now = readThread();
              return now === undefined ||
                now.lifecycle !== "active" ||
                now.executionPolicy === "plan" ||
                String(now.projectId) !== String(thread.projectId) ||
                !secretFacts.windowCurrent(windowId)
                ? undefined
                : {
                    mode: THREAD_ROUTE.checkout,
                    strict: resolveThreadStrict(String(thread.id)),
                    commandsConfined: false,
                    fullAccess: now.executionPolicy === "full-access",
                  };
            },
            signal: new AbortController().signal,
          });
    return combineAppManagedToolSets(
      createRoutineProposalTools({
        ...turn,
        proposals: routineProposalService,
        ...(webhookSecrets === undefined ? {} : { webhookSecrets }),
        ...(askPerson === undefined ? {} : { askWebhookConfirm: askPerson }),
        startsActiveAtFullAccess: () =>
          (persistence.readShellSettings()?.settings ?? defaultShellSettings())
            .agentRoutinesStartActiveAtFullAccess,
        inThreadWaitsForCard: () =>
          (persistence.readShellSettings()?.settings ?? defaultShellSettings())
            .agentInThreadRoutinesWaitForCard,
        // The running posture and the journaled level are both read and the
        // stricter wins, so a thread lowered mid-turn stops skipping the card.
        readPosture: () =>
          clampTurnAccessPosture({
            requested: readThread()?.executionPolicy ?? thread.executionPolicy,
            thread:
              persistence.readThreadWithCheckout(thread.id)?.executionPolicy ??
              thread.executionPolicy,
          }),
        readLevel: readTurnLevel,
        readRoutineRun: (routineId) => {
          const routine = persistence.automationProjection.getDefinition(routineId);
          return routine === undefined
            ? undefined
            : {
                projectId: String(routine.projectId),
                levels: readRoutineRunLevels(routine, {
                  readThreadLevel: readRoutineThreadLevel,
                  readProjectLevel: readRoutineProjectLevel,
                }),
              };
        },
        readStrict: () => resolveThreadStrict(String(thread.id)),
        readOutsideContent: () =>
          readThreadExternalContentTaint(persistence.connection, String(thread.id))
            .externalContentIngested,
      }),
      createRoutineTools({
        ...turn,
        readPosture: () => readThread()?.executionPolicy ?? thread.executionPolicy,
        readCallerLevel: readTurnLevel,
        readStrict: () => resolveThreadStrict(String(thread.id)),
        ...(routineRun === undefined ? {} : { routineRun }),
        routines: {
          hostId: LOCAL_HOST_ID,
          projection: persistence.automationProjection,
          store: automationEventStore,
          changes: routineProposalService,
          management: {
            ...routineManagement,
            ...(askPerson === undefined ? {} : { askConfirm: askPerson }),
          },
          readThreadLevel: readRoutineThreadLevel,
          readProjectLevel: readRoutineProjectLevel,
        },
        recordExternalContentIngestion: (mark) => externalContentIngestionStore.record(mark),
        uuid: randomUUID,
      }),
    );
  };
  contributeCodeTools(routineToolsForCheckoutTurn);
  // A server Project's turn holds only its server tools, since every other
  // set acts on this host's folders. The routine tools act on this host's
  // routine records alone, so a server thread is offered the same proposal
  // and routine tools, with the same asks and refusals, as a local one.
  contributeServerCodeTools(routineToolsForCheckoutTurn);
  // A text thread in a memory Project may set up a routine that runs in
  // itself, and nothing else; one outside a Project has nowhere for a routine
  // to live. Chat has no level, so Strict and the person's setting decide the
  // card. Its answer is the host's own receipt, so it does not mark the thread.
  contributeFolderlessTools(
    (windowId, thread) =>
      thread.projectId === undefined
        ? undefined
        : createRoutineProposalTools({
            windowId,
            thread: {
              id: String(thread.id),
              mode: THREAD_ROUTE.text,
              projectId: String(thread.projectId),
            },
            isAutomationOrigin: isRoutineHostScope(windowId),
            proposals: routineProposalService,
            inThreadWaitsForCard: () =>
              (persistence.readShellSettings()?.settings ?? defaultShellSettings())
                .agentInThreadRoutinesWaitForCard,
            readStrict: () => resolveThreadStrict(String(thread.id)),
            now: Date.now,
          }),
    { results: "host-answers" },
  );
  const draftThreadRoutine = (proposal: ThreadRoutineDraftInput) =>
    buildThreadRoutineDraft(
      {
        hostId: String(LOCAL_HOST_ID),
        actorId: OCTANT_LOCAL_ACTOR_ID,
        coordinatorKeepsPlaybook: (threadId, projectId, name) =>
          deps.coordinatorService?.isCoordinator(threadId) === true &&
          deps.playbookService?.hasPlaybook(projectId, name) === true,
        readThread: (mode, threadId) => {
          if (mode === THREAD_ROUTE.text) {
            let thread;
            try {
              thread = readToolEnabledThreadWithoutFolder(persistence, decodeThreadId(threadId));
            } catch {
              return undefined;
            }
            return thread?.projectId === undefined
              ? undefined
              : {
                  projectId: String(thread.projectId),
                  active: thread.lifecycle === "active",
                  providerInstanceId: String(thread.providerInstanceId),
                  modelId: String(thread.modelId),
                };
          }
          if (mode === THREAD_ROUTE.folder) {
            const thread = folderThreadProjection.read(decodeThreadId(threadId));
            return thread === undefined
              ? undefined
              : {
                  projectId: String(thread.projectId),
                  active: thread.lifecycle === "active",
                  providerInstanceId: String(thread.providerInstanceId),
                  modelId: String(thread.modelId),
                };
          }
          const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
          // A routine in a server Project runs in the Project's own folder
          // there, whichever worktree the proposing thread works in.
          const serverProject =
            thread === undefined ? undefined : serverProjectOf(serverProjectStore, thread);
          const serverCheckout =
            serverProject === undefined ? undefined : serverCodeCheckout(serverProject).checkout;
          return thread === undefined
            ? undefined
            : {
                projectId: String(thread.projectId),
                active: thread.lifecycle !== "archived",
                providerInstanceId: String(thread.providerInstanceId),
                modelId: String(thread.modelId),
                permissionPersistence: thread.permissionPersistence,
                ...(thread.profileId === undefined ? {} : { profileId: String(thread.profileId) }),
                checkout:
                  serverCheckout === undefined
                    ? {
                        repositoryId: String(thread.repositoryId),
                        checkoutId: String(thread.checkoutId),
                      }
                    : {
                        repositoryId: String(serverCheckout.repositoryId),
                        checkoutId: String(serverCheckout.id),
                      },
              };
        },
        readProject: (projectId) => {
          const project = persistence.readProject(projectId as never);
          const serverProject =
            project === undefined ? serverProjectStore.project(projectId) : undefined;
          // A server Project has no revisions of its own: its binding is
          // derived from the Project, server, and folder, which never change.
          if (serverProject !== undefined) {
            return {
              name: serverProject.name,
              mode: serverProject.mode ?? THREAD_ROUTE.checkout,
              active: true,
              version: 1,
              bindingRevisionId: String(
                serverProject.mode === THREAD_ROUTE.folder
                  ? serverWorkBindingRevisionId(serverProject)
                  : serverCodeCheckout(serverProject).bindingRevisionId,
              ),
            };
          }
          if (project?.type === THREAD_ROUTE.text) {
            return {
              name: project.name,
              mode: THREAD_ROUTE.text,
              active: project.lifecycle === "active",
              version: project.version,
              bindingRevisionId: undefined,
            };
          }
          if (
            project === undefined ||
            (project.type !== THREAD_ROUTE.folder && project.type !== THREAD_ROUTE.checkout)
          ) {
            return undefined;
          }
          return {
            name: project.name,
            mode: project.type,
            active: project.lifecycle === "active",
            version: project.version,
            bindingRevisionId:
              project.bindingHistory.at(-1)?.revisionId === undefined
                ? undefined
                : String(project.bindingHistory.at(-1)?.revisionId),
          };
        },
        checkoutAvailable: (checkoutId, repositoryId) => {
          const onServer = serverProjectStore.projects().some((project) => {
            if (project.mode === THREAD_ROUTE.folder) return false;
            const derived = serverCodeCheckout(project).checkout;
            return (
              String(derived.id) === checkoutId && String(derived.repositoryId) === repositoryId
            );
          });
          if (onServer) return true;
          const checkout = persistence.readCodeCheckout(checkoutId as never);
          return (
            checkout !== undefined &&
            checkout.availability === "available" &&
            String(checkout.repositoryId) === repositoryId
          );
        },
        profiles: () => withHostAutomationProfile(persistence.readAgentProfiles()),
        uuid: randomUUID,
        clock: () => new Date().toISOString(),
      },
      proposal,
    );
  const automationRouteDependencies: Parameters<typeof createAutomationRouteHandler>[0] = {
    eventSourceChoices: integrationEventSources.choices,
    webhookDeliveries: {
      log: (endpointId) => webhookEndpointSlot.current()?.deliveryLog(endpointId) ?? [],
      detail: (endpointId, deliveryId) =>
        webhookEndpointSlot.current()?.deliveryDetail(endpointId, deliveryId),
      leftOutReasons: async (input) =>
        (await webhookEndpointSlot.current()?.leftOutReasons(input)) ?? new Map(),
    },
    prepareEventSource,
    projection: persistence.automationProjection,
    commands: {
      // Every authenticated command wakes the scheduler so pause/resume/
      // cancel re-arm timers immediately instead of at the next poll.
      // Human-confirmed and Run-now runs offer with the person's window via
      // `onHumanConfirmedRun` first so the scheduler never races unattended.
      execute: (command, provenance, source, eventSource, remoteFinishTarget, threadTarget) => {
        const result = automationCommandService.execute(
          command,
          provenance,
          source,
          eventSource,
          remoteFinishTarget,
          threadTarget,
        );
        if (
          result.kind !== "automation-run-confirmed" &&
          !(command.kind === "run-now-automation" && result.kind === "automation-run-accepted")
        ) {
          automationScheduler.poke();
        }
        return result;
      },
    },
    onHumanConfirmedRun: ({ definition, run, windowId }) => {
      automationDispatch.offer({ definition, run, confirmedByWindowId: windowId });
      automationScheduler.poke();
    },
    windowAuthorityStore,
    projects: projectService,
    serverProjects: () =>
      serverProjectStore.projects().map((project) => ({
        id: String(project.id),
        mode: project.mode ?? THREAD_ROUTE.checkout,
      })),
    ...automationHost,
    historyAvailable: () => automationHistoryAvailable,
    readRoutineThread,
    recheckRoutineThreadFolder: recheckThreadFolder,
    readThreadLevel: readRoutineThreadLevel,
    readProjectLevel: readRoutineProjectLevel,
    personPairedDeviceCurrent: (scopeId) =>
      createHostPersonScopes({
        localWindows: () => [],
        devices: () => readDeviceRegistrations(persistence.connection),
        approvedByPerson: deps.personDevices.isPersonDevice,
        hasFullAccess: (deviceId) =>
          readDeviceAccessLevel(persistence.connection, deviceId) === "full",
      }).actsAsHostPerson(scopeId),
    prepareFileRearm: (input) => automationFileSources.prepareRearm(input),
    prepareFileSource,
    proposals: {
      service: routineProposalService,
      draft: draftThreadRoutine,
    },
    readFinishWaitTarget,
    readRemoteFinishWaitTarget: readRemoteTargetForRoute,
    listFinishWaitTargets,
  };
  const automationRoutes = createAutomationRouteHandler(automationRouteDependencies);
  // A window here, or a device the person paired at Full access.
  const hostPersonScopes = createHostPersonScopes({
    localWindows: () => windowAuthorityStore.listWindowIds(),
    devices: () => readDeviceRegistrations(persistence.connection),
    approvedByPerson: deps.personDevices.isPersonDevice,
    hasFullAccess: (deviceId) => readDeviceAccessLevel(persistence.connection, deviceId) === "full",
  });
  // A wait-on-thread an agent sets up outside Strict is armed as its turn's
  // own principal through the same check and command a confirmed card takes.
  // A tool call carries only its scope, so the principal is the local window
  // that scope names, as its capability authenticates, or the device the person
  // paired at Full access, as its registration stands now. The wait then names
  // the device, and revoking or lowering that device stops its run. Any other
  // scope has no principal here and keeps the card.
  const turnPrincipal = (windowId: WindowId): ClientPrincipal | undefined => {
    const authority = automationRouteDependencies.windowAuthorityStore.currentAuthority(windowId);
    if (authority !== undefined) {
      return {
        kind: "local-window",
        windowId: String(authority.windowId),
        capabilityGeneration: authority.generation ?? 0,
      };
    }
    if (!hostPersonScopes.actsAsHostPerson(windowId)) return undefined;
    const device = readDeviceRegistration(persistence.connection, String(windowId));
    return device === undefined
      ? undefined
      : createRemoteDevicePrincipal({
          hostId: device.hostId,
          deviceId: device.deviceId,
          credentialGeneration: device.credentialGeneration,
          origin: device.origin,
          protocolVersion: device.protocolFloor,
          capabilityDigest: REMOTE_AUTHENTICATION_ONLY_CAPABILITY_DIGEST,
          sessionId: decodeRemoteSessionId(randomUUID()),
          admittedBy: "host-person",
        });
  };
  // An event source is the person's alone to set up, so an agent's turn sets one
  // up only while that person stands behind the whole turn: a live window or a
  // device they paired at Full access started it, and nobody else answered in it.
  // A message sent into the running turn is the person's too: no other device's
  // is taken (`createPersonSteering`).
  const turnSetsUpEventSource = (turn: EventSourceTurn): boolean =>
    turnMaySetUpEventSource(turn, {
      actsAsHostPerson: hostPersonScopes.actsAsHostPerson,
      answeredByAnother: deps.turnsAnsweredElsewhere.answeredByAnother,
    });
  routineProposalService.bindFinishWaitArmer(
    async ({ windowId, ...input }) => {
      const principal = turnPrincipal(windowId);
      if (principal === undefined) {
        return {
          status: "not-created",
          message: "This turn's window or device is no longer connected.",
        };
      }
      const armed = await armFinishWaitAsTurn(automationRouteDependencies, {
        ...input,
        principal,
        scopeId: windowId,
      });
      return armed.kind === "automation-created" || armed.kind === "automation-updated"
        ? { status: "confirmed", automationId: armed.automation.id }
        : {
            status: "not-created",
            message:
              armed.kind === "automation-command-failed"
                ? armed.message
                : "The wait was not set up.",
          };
    },
    ({ windowId, threadId, fullAccess }) =>
      turnArmsWaitUnasked(
        { threadId, fullAccess, principal: turnPrincipal(windowId) },
        {
          answeredElsewhere: deps.turnsAnsweredElsewhere.answeredElsewhere,
          answeredByAnother: deps.turnsAnsweredElsewhere.answeredByAnother,
          heldToDevice: (id) => liveTurns.heldToDevice(id),
        },
      ),
  );
  // A routine the person asked a thread for is created at once, paused, as
  // that window's principal through the same draft and command path a
  // confirmed card takes, so only the card and the pause differ.
  routineProposalService.bindRequestedCreate(({ windowId, proposal, active }) => {
    if (!automationHistoryAvailable) {
      return {
        status: "not-created",
        message: "Automation history could not be loaded, so Automations cannot change.",
      };
    }
    const built = draftThreadRoutine(proposal);
    if (built.status === "refused") return { status: "not-created", message: built.message };
    const created = automationCommandService.execute(
      decodeAutomationCommand({
        kind: "create-automation",
        automationId: decodeAutomationId(randomUUID()),
        expectedVersion: 0,
        principal: { kind: "local-window", windowId: String(windowId), capabilityGeneration: 0 },
        origin: { kind: "interactive" },
        definition: built.draft,
        // Paused in its first journaled event, so nothing runs before the
        // person enables it, unless their Settings let a routine an agent
        // creates at Full access start enabled.
        ...(active === true ? {} : { initialLifecycle: "paused" }),
      }),
      { originThreadId: proposal.threadId },
    );
    automationScheduler.poke();
    return created.kind === "automation-created"
      ? { status: "created", automationId: created.automation.id }
      : {
          status: "not-created",
          message:
            created.kind === "automation-command-failed"
              ? created.message
              : "The routine was not created.",
        };
  });
  // Webhook routines bind to a real webhook endpoint on this host and
  // create an integration-event routine through the authoritative Automation
  // command path. Because the public entrance is wired after Automation,
  // `webhookEndpointSlot` is late-bound alongside `webhookEventSourceSlot`.
  // The card that replaces an endpoint's signing secret says how many routines read it.
  routineProposalService.bindEndpointRoutineCounter((endpointId) => {
    const ids = new Set(webhookEndpointSlot.current()?.endpointIds(endpointId) ?? [endpointId]);
    return persistence.automationProjection
      .listDefinitions()
      .filter(
        (definition) =>
          definition.lifecycle !== "archived" &&
          definition.trigger.kind === "integration-event" &&
          definition.trigger.integrationId === AUTOMATION_WEBHOOK_INTEGRATION_ID &&
          ids.has(definition.trigger.filters[AUTOMATION_WEBHOOK_ENDPOINT_FILTER] ?? ""),
      ).length;
  });
  routineProposalService.bindWebhookSecretSetter(async (endpointId, secret, asked) => {
    const endpoints = webhookEndpointSlot.current();
    return endpoints === undefined
      ? { status: "refused", kind: "unsupported" }
      : endpoints.setSecret(endpointId, secret, asked);
  });
  routineProposalService.bindEventSourceRefusal((input) =>
    !turnSetsUpEventSource(input)
      ? EVENT_SOURCE_TURN_REFUSAL
      : input.newWebhook && webhookEndpointSlot.current()?.publicGranted() !== true
        ? { reason: "public-not-granted", message: PUBLIC_ENTRANCE_OFF }
        : undefined,
  );
  routineProposalService.bindWebhookCreator(async (input) => {
    if (!automationHistoryAvailable) {
      return {
        status: "refused",
        reason: "history-unavailable",
        message: "Automation history could not be loaded, so Automations cannot change.",
      };
    }
    if (!turnSetsUpEventSource(input)) return EVENT_SOURCE_TURN_REFUSAL;
    const endpoints = webhookEndpointSlot.current();
    if (endpoints === undefined) {
      return {
        status: "refused",
        reason: "unsupported",
        message: "Webhook routines need the public entrance on this computer.",
      };
    }
    let endpointId: string;
    let scheme: WebhookSignatureScheme;
    let webhookPath: string;
    let published: boolean;
    let awaitingSecret = false;
    let endpointCreated = false;
    if (input.endpointId !== undefined) {
      const view = endpoints.view();
      const existing = view.endpoints.find((entry) => entry.endpointId === input.endpointId);
      if (existing === undefined) {
        return {
          status: "refused",
          reason: "unknown-endpoint",
          message: `Webhook endpoint "${input.endpointId}" was not found on this host.`,
        };
      }
      if (input.pastesSecret === true && !WEBHOOK_PASTED_SECRET_SCHEMES.includes(existing.scheme)) {
        return {
          status: "refused",
          reason: "scheme-mints-its-own",
          message: `Webhook endpoint "${input.endpointId}" uses "${existing.scheme}", which mints its own secret; only a "stripe" or "hmac-sha256" endpoint takes one from a secret card.`,
        };
      }
      if (input.scheme !== undefined && existing.scheme !== input.scheme) {
        return {
          status: "refused",
          reason: "invalid-routine-input",
          message: `Webhook endpoint "${input.endpointId}" uses "${existing.scheme}", not "${input.scheme}".`,
        };
      }
      endpointId = existing.endpointId;
      scheme = existing.scheme;
      webhookPath = existing.path;
      published = view.published;
      awaitingSecret = existing.awaitingSecret;
    } else {
      const requestedScheme: WebhookSignatureScheme = input.scheme ?? "standard-webhooks";
      const minted = await endpoints.create({
        scheme: requestedScheme,
        label: input.name,
        ...(input.signature === undefined ? {} : { signature: input.signature }),
      });
      if (minted.status === "refused") {
        const message =
          minted.kind === "public-not-granted"
            ? PUBLIC_ENTRANCE_OFF
            : minted.kind === "full"
              ? "This computer already has 64 webhook endpoints. Remove one first."
              : minted.kind === "signature-header-dropped" && input.signature !== undefined
                ? signatureHeaderDroppedMessage(input.signature.header)
                : "Could not create a webhook endpoint on this host.";
        return { status: "refused", reason: minted.kind, message };
      }
      endpointId = minted.endpointId;
      scheme = requestedScheme;
      webhookPath = minted.path;
      published = minted.status === "created" ? minted.published : false;
      awaitingSecret = minted.status === "awaiting-secret";
      endpointCreated = true;
    }
    const cleanupEndpoint = async () => {
      if (endpointCreated) {
        await endpoints.remove(endpointId).catch(() => undefined);
      }
    };
    const built = draftThreadRoutine({
      threadId: decodeAutomationThreadId(input.threadId),
      mode: input.mode,
      projectId: decodeProjectId(input.projectId),
      displayName: input.name,
      taskPrompt: input.prompt,
      trigger: {
        kind: "integration-event",
        integrationId: AUTOMATION_WEBHOOK_INTEGRATION_ID,
        sourceId: AUTOMATION_WEBHOOK_SOURCE_ID,
        filters: { ...input.keys, [AUTOMATION_WEBHOOK_ENDPOINT_FILTER]: endpointId },
        pollMinutes: 1,
        automaticStartLimit: WEBHOOK_ROUTINE_START_LIMIT,
      },
      missedRunPolicy: "skip",
      targetPolicy: input.inThread === true ? "same-thread" : "new-thread",
      ...(input.inThread === true && input.freshSession === true
        ? { sessionPolicy: "fresh-each-run" }
        : {}),
      ...(input.runLevel === undefined ? {} : { runLevel: input.runLevel }),
    });
    if (built.status === "refused") {
      await cleanupEndpoint();
      return { status: "refused", reason: "not-created", message: built.message };
    }
    let preparation;
    try {
      preparation = await prepareAutomationEventDefinition({
        definition: built.draft,
        sources: integrationEventSources,
        rearm: false,
        current: () => !input.signal?.aborted && turnSetsUpEventSource(input),
        signal: input.signal ?? new AbortController().signal,
        now: () => new Date().toISOString() as UtcTimestamp,
      });
    } catch {
      await cleanupEndpoint();
      return {
        status: "refused",
        reason: "webhook-source-unavailable",
        message: "The webhook event source could not be prepared.",
      };
    }
    if (preparation === undefined) {
      await cleanupEndpoint();
      return {
        status: "refused",
        reason: "webhook-source-unavailable",
        message:
          "The webhook event source is unavailable. Turn on the public entrance in Settings › Experimental › Public entrance first.",
      };
    }
    const created = automationCommandService.execute(
      decodeAutomationCommand({
        kind: "create-automation",
        automationId: decodeAutomationId(randomUUID()),
        expectedVersion: 0,
        principal: {
          kind: "local-window",
          windowId: String(input.windowId),
          capabilityGeneration: 0,
        },
        origin: { kind: "interactive" },
        definition: preparation.definition,
        ...(input.active === true ? {} : { initialLifecycle: "paused" }),
      }),
      { originThreadId: decodeAutomationThreadId(input.threadId) },
      undefined,
      preparation,
    );
    if (created.kind !== "automation-created") {
      await cleanupEndpoint();
      return {
        status: "refused",
        reason: "not-created",
        message:
          created.kind === "automation-command-failed"
            ? created.message
            : "The webhook routine was not created.",
      };
    }
    automationScheduler.poke();
    const origin = endpoints.publicOrigin();
    const webhookUrl = origin === undefined ? webhookPath : `${origin}${webhookPath}`;
    return {
      status: "created",
      routineId: String(created.automation.id),
      endpointId,
      scheme,
      webhookPath,
      webhookUrl,
      published,
      ...(awaitingSecret ? { awaitingSecret: true } : {}),
      endpointCreated,
      paused: input.active !== true,
    };
  });
  // An agent's routine on an event source a provider marks agent-settable:
  // the host checks the filter keys against the choice's own fields, the
  // provider's bind proves the values and the connection before anything is
  // created, and the routine is created as the turn's window with the thread
  // as its origin. A disabled plugin offers no choices, so no agent path.
  routineProposalService.bindEventRoutineCreator({
    resolve: async (request) =>
      resolveAgentEventTrigger(await integrationEventSources.choices(), request),
    create: async (input) => {
      if (!automationHistoryAvailable) {
        return {
          status: "refused",
          reason: "history-unavailable",
          message: "Automation history could not be loaded, so Automations cannot change.",
        };
      }
      if (!turnSetsUpEventSource(input)) return EVENT_SOURCE_TURN_REFUSAL;
      const trigger = input.trigger;
      const built = draftThreadRoutine({
        threadId: decodeAutomationThreadId(input.threadId),
        mode: input.mode,
        projectId: decodeProjectId(input.projectId),
        displayName: input.name,
        taskPrompt: input.prompt,
        trigger: {
          kind: "integration-event",
          integrationId: trigger.integrationId,
          sourceId: trigger.sourceId,
          filters: trigger.filters,
          pollMinutes: input.pollMinutes,
          ...(input.automaticStartLimit === undefined
            ? {}
            : { automaticStartLimit: input.automaticStartLimit }),
        },
        missedRunPolicy: "skip",
        targetPolicy: "new-thread",
        ...(input.runLevel === undefined ? {} : { runLevel: input.runLevel }),
      });
      if (built.status === "refused")
        return { status: "refused", reason: "not-created", message: built.message };
      let preparation;
      try {
        preparation = await prepareAutomationEventDefinition({
          definition: built.draft,
          sources: integrationEventSources,
          rearm: false,
          current: () => !input.signal?.aborted && turnSetsUpEventSource(input),
          signal: input.signal ?? new AbortController().signal,
          now: () => new Date().toISOString() as UtcTimestamp,
        });
      } catch {
        preparation = undefined;
      }
      if (preparation === undefined)
        return {
          status: "refused",
          reason: "source-unavailable",
          message:
            "The source refused these filters, or its connection cannot read them now. Check the values against octant_routines sources, and the connection in Settings.",
        };
      const created = automationCommandService.execute(
        decodeAutomationCommand({
          kind: "create-automation",
          automationId: decodeAutomationId(randomUUID()),
          expectedVersion: 0,
          principal: {
            kind: "local-window",
            windowId: String(input.windowId),
            capabilityGeneration: 0,
          },
          origin: { kind: "interactive" },
          definition: preparation.definition,
          ...(input.active ? {} : { initialLifecycle: "paused" }),
        }),
        { originThreadId: decodeAutomationThreadId(input.threadId) },
        undefined,
        preparation,
      );
      if (created.kind !== "automation-created")
        return {
          status: "refused",
          reason: "not-created",
          message:
            created.kind === "automation-command-failed"
              ? created.message
              : "The routine was not created.",
        };
      automationScheduler.poke();
      const prepared = preparation.definition.trigger;
      return {
        status: "created",
        routineId: String(created.automation.id),
        sourceLabel:
          prepared.kind === "integration-event" && prepared.sourceLabel !== undefined
            ? prepared.sourceLabel
            : trigger.label,
        paused: !input.active,
      };
    },
  });
  return {
    automationCommandService,
    automationNotificationRoutes,
    automationRoutes,
    automationScheduler,
    completedThreadArchiveSweep,
    inactiveThreadSettleSweep,
    directPushSender,
    hasPushStanding,
    heldSecretValues,
    hubPushHandoffSlot,
    webhookEventSourceSlot,
    webhookEndpointSlot,
    pushComputerLabel,
    pushDeliveryTransport,
    pushNotificationTokenStore,
    pushRateWindows,
    pushSenderRoutes,
    pushReceivingDevicesSlot,
    pushSenderService,
  };
}

export type AutomationWiring = ReturnType<typeof wireAutomation>;

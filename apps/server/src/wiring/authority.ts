import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { WaitingAskListener } from "../waitingAsk";
import {
  isAuthenticatedPairedDeviceSessionCurrent as checkAuthenticatedPairedDeviceSessionCurrent,
  isPairedDeviceSessionCurrent as checkPairedDeviceSessionCurrent,
} from "../remoteRequestProofService";
import type { ClientPrincipal } from "../clientPrincipal";
import { ThreadNarration } from "../speech/narrationTool";
import { ThreadTranscription } from "../speech/transcriptionTool";
import { createSpeechGates } from "../speech/speechGates";
import {
  accessWithinProjectLimit,
  folderAccessOf,
  threadAccessOf,
} from "@octant/domain/guardrail-policy";
import { decodeThreadId } from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts";
import { notifyWindowRevocations, type WindowRevocation } from "../windowRevocations";
import { createHash, randomUUID } from "node:crypto";
import { defaultShellSettings } from "@octant/domain";
import type { ModelRoleNames } from "@octant/domain/model-role-names";
import {
  type AgentRun,
  decodeProjectId,
  decodeWindowId,
  MAX_PENDING_IMAGE_GENERATION_OFFERS,
  type ServiceOffer,
  type WindowId,
  type FolderThreadAccess,
} from "@octant/contracts";
import {
  boundAgentRunLiveAuthority,
  type CodeParentActiveTurn,
} from "../agentRun/authorizeAgentRunCreation";
import { DurableBindingReceiptStore } from "../bindingReceiptStore";
import { MachineChangeFeed } from "../machineChangeFeed";
import { readRoutesForThreadId } from "../persistence/threadIdentity";
import { ThreadReadPositionService } from "../threadReads/threadReadPositionService";
import { decodeBrowserThreadId } from "@octant/contracts/browser-automation";
import { LiveTurnRegistry } from "../liveTurn/liveTurnRegistry";
import { CodeOperationApprovalStore } from "../checkout/codeOperationApprovalStore";
import { CodeSessionAuthorityStore } from "../checkout/codeSessionAuthorityStore";
import {
  type CodeActiveTurns,
  type CodeOperationRuntime,
  threadWithActiveTurnPosture,
} from "../checkout/codeOperationRuntime";
import { createRestrictedDeviceScope } from "../hostPersonScope";
import { wasInGroup } from "../hub/groupWithdrawal";
import { ProcessAuthorityClock } from "../processAuthorityClock";
import {
  readDeviceAccessLevel,
  readDeviceRegistration,
  readRemoteSessionInvalidation,
  readStoredApprovalByPerson,
  readStoredDeviceRegistrations,
} from "../persistence/remoteAccessProjection";
import { AgentRunEventStore } from "../agentRun/agentRunEventStore";
import {
  loseCoordinatorScopeOrigin,
  readCoordinatorScopeOrigin,
} from "../checkout/codeProviderTurnRecordedState";
import { createCoordinatorScopeOrigins } from "../coordinator/coordinatorScopeOrigins";
import { createScopedSteering } from "../coordinator/scopedSteering";
import { coordinatorScopeOriginOf, turnHoldsCoordinatorScope } from "../turnScope";
import { AgentRunPersistenceService } from "../agentRun/agentRunPersistenceService";
import type { AgentRunControlAdmissionDependencies } from "../agentRun/agentRunControlAdmission";
import { isRoutineHostScope } from "../routineHostScope";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { homedir } from "node:os";
import { decodeUtcTimestamp } from "@octant/contracts";
import {
  applyProtectedFilesChoice,
  configureSecretGuardLocations,
  isProtectedSecretPath,
  secretGuardPlatform,
} from "../process/secretGuard";
import { namesProtectedPath } from "../personMemory/namesProtectedPath";
import { createPersonMemoryAccess } from "../personMemory/personMemoryAccess";
import {
  createPersonMemoryCutOff,
  type ConversationOwnership,
} from "../personMemory/personMemoryRefresh";
import { createPersonMemoryRouteHandler } from "../personMemory/personMemoryRoutes";
import { createTodoRouteHandler } from "../todos/todoRoutes";
import { privateListenerHostId } from "../remote/privateListenerHostIdentity";
import { TodoStore } from "../todos/todoStore";
import { PersonMemoryStore } from "../personMemory/personMemoryStore";
import { SandboxRestrictionsService } from "../sandboxRestrictionsService";
import { createSandboxRestrictionsRoutes } from "../sandboxRestrictionsRoutes";
import { configureSandboxRestrictionsAuthority } from "../process/sandboxRuntimePolicy";
import { OctantInstructionsStore } from "../octantInstructions/octantInstructionsStore";
import { moveTextInstructions } from "../octantInstructions/textInstructionsMove";
import { createOctantInstructionsRouteHandler } from "../octantInstructions/octantInstructionsRoutes";
import { ReviewFlowsStore } from "../reviewFlows/reviewFlowsStore";
import { createReviewFlowsRouteHandler } from "../reviewFlows/reviewFlowsRoutes";
import { ProtectedFilesService } from "../protectedFilesService";
import { createProtectedFilesRouteHandler } from "../protectedFilesRoutes";
import { ExtensionToolApprovalService } from "../extensions/extensionToolApprovalService";
import { AutomationEventStore } from "../automation/automationEventStore";
import { RoutineProposalService } from "../automation/routineProposalService";
import { VideoOfferService } from "../video/videoOfferService";
import { ImageGenerationOfferService } from "../image/imageGenerationOfferService";
import type { ServiceOfferAnswer } from "../offers/serviceOfferDecision";
import { ServiceOfferService } from "../offers/serviceOfferService";
import {
  folderlessThreadStandsInProject,
  isDeviceRegistrationCurrent,
  windowReachesPromptThread,
} from "../extensions/pairedDeviceApprovalAuthority";
import type { BrowserModelBinding } from "../browser/browserAppManagedTools";
import { BrowserCaptureService } from "../browser/browserCaptureService";
import { BrowserCaptureStore } from "../browser/browserCaptureStore";
import {
  HOST_PERSON_INPUT_GRANT_HOLDER,
  SimulatorInputGrants,
} from "../apple/simulatorInputGrants";
import { threadsArchivedBy } from "../threadArchiveWatch";
import type { ServerStart } from "./serverShape";
import type { FoundationsWiring } from "./foundations";
import { ToolEffectLedger } from "../toolEffects/toolEffectLedger";
import type { Journal } from "../persistence/journal";
import { replayAggregateTypesInOrder } from "../persistence/journalHydration";

const RETIRED_HUB_DELEGATION_AGGREGATE = "hub-delegation";
const RETIRED_HUB_DELEGATION_RECORDED = "hub-and-spokes.delegation-recorded@1";

/**
 * Every thread id this host historically created to carry a peer-delegated
 * task, rebuilt from the retired delegation journal aggregate so restart
 * recovery still withholds host-wide person memory from those threads.
 */
export function readHistoricalDelegatedThreadIds(
  journal: Pick<Journal, "replayAggregateType">,
): ReadonlySet<string> {
  const threadIds = new Set<string>();
  for (const envelope of replayAggregateTypesInOrder(journal, [RETIRED_HUB_DELEGATION_AGGREGATE])) {
    if (envelope.eventName !== RETIRED_HUB_DELEGATION_RECORDED) continue;
    const payload = envelope.payload;
    if (typeof payload !== "object" || payload === null) continue;
    const record = payload as Readonly<Record<string, unknown>>;
    if (record.change === "received" && typeof record.threadId === "string") {
      threadIds.add(record.threadId);
    }
  }
  return threadIds;
}

/**
 * Where a checkout thread's running-turn posture is read from. A runtime the host
 * was started with never sees the host's registry, so it answers for its own
 * turns; otherwise the registry is the one the host-built runtime keeps its
 * running turns in. Either way one source answers, so a turn narrowed to Plan
 * stays Plan for every child admitted or resumed under it.
 */
export function codeParentActiveTurnFrom(
  startedRuntime: Pick<CodeOperationRuntime, "threadWithActiveTurnPosture"> | undefined,
  activeTurns: CodeActiveTurns,
): CodeParentActiveTurn {
  if (startedRuntime !== undefined) {
    return (thread) => startedRuntime.threadWithActiveTurnPosture?.(thread) ?? thread;
  }
  return (thread) => threadWithActiveTurnPosture(thread, activeTurns);
}

export type AuthorityDependencies = Pick<ServerStart, "options" | "persistence"> &
  Pick<
    FoundationsWiring,
    "browserAuthority" | "personDevices" | "folderThreadProjection" | "resolveThreadStrict"
  > & {
    /** The level a folder thread's running turn holds; wired later, read per call. */
    readonly runningFolderTurnAccess: (threadId: string) => FolderThreadAccess | undefined;
    /** Whether that turn started with the kept sandbox; wired later, read per call. */
    readonly runningFolderTurnSandbox: (threadId: string) => boolean | undefined;
  };

export function waitingAsksForTurns(codeActiveTurns: CodeActiveTurns) {
  // A child or terminal can ask on its parent's thread outside the turn's
  // tool call. Count the ask when it opens, even without a paired phone.
  const waitingAskAnnouncement: {
    notify?: WaitingAskListener;
  } = {};
  const onWaitingAsk: WaitingAskListener = (ask, isPending) => {
    const turn = codeActiveTurns.get(ask.threadId);
    if (turn !== undefined && !turn.closed) turn.hostAsked = true;
    waitingAskAnnouncement.notify?.(ask, isPending);
  };
  return { onWaitingAsk, waitingAskAnnouncement };
}

/**
 * Whether a scope is the host's own person: one of their windows, or a device
 * they paired at Full. A routine is the host acting for them, and an
 * unproved device or one paired below Full acts as less.
 */
export function scopeActsAsPerson(
  authority: Pick<
    AuthorityWiring,
    "isPairedDeviceScope" | "isRestrictedDeviceScope" | "windowAuthorityStore"
  >,
  scopeId: WindowId,
): boolean {
  return (
    !isRoutineHostScope(scopeId) &&
    !authority.isRestrictedDeviceScope(scopeId) &&
    (authority.isPairedDeviceScope(scopeId) ||
      authority.windowAuthorityStore.listWindowIds().includes(scopeId))
  );
}

export function wireAuthority(deps: AuthorityDependencies) {
  const { browserAuthority, options, persistence, personDevices, folderThreadProjection } = deps;

  const bindingReceiptStore = new DurableBindingReceiptStore(persistence.connection);
  const processAuthorityClock = new ProcessAuthorityClock();
  // The person allows input once, on whichever of their windows or devices
  // they hold; a device held to less than the person keeps a grant of its own.
  const inputGrantHolder = (scopeId: string): string =>
    isRestrictedDeviceScope(decodeWindowId(scopeId)) ? scopeId : HOST_PERSON_INPUT_GRANT_HOLDER;
  const simulatorInputGrants = new SimulatorInputGrants(
    processAuthorityClock.now(),
    Date.now,
    inputGrantHolder,
  );
  const androidInputGrants = new SimulatorInputGrants(
    processAuthorityClock.now(),
    Date.now,
    inputGrantHolder,
  );
  const machineChangeFeed = new MachineChangeFeed();
  // What each running turn is doing, for the Chat, Work, and Code navigation
  // reads. Process-local by design: a restart interrupts every turn. A step
  // is not a journal event, so the registry tells the change feed when one
  // moves, and the navigation reads follow it as they do for any change.
  const liveTurns = new LiveTurnRegistry({
    onChanged: (topic) => machineChangeFeed.publish([topic]),
    onTurnEnded: () => persistence.journal.flushDerivedViewsSoon(),
  });
  // How far the host's person has read each thread. A flush tells the
  // navigation feeds of the modes it touched, so every open window and paired
  // phone re-reads its list rows and sees the position.
  const threadReadPositionService = new ThreadReadPositionService({
    journal: persistence.journal,
    readPositions: (mode) => persistence.readThreadReadPositions(mode),
    threadExists: (mode, threadId) =>
      readRoutesForThreadId(persistence.connection, threadId).includes(mode),
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    onFlushed: (modes) =>
      machineChangeFeed.publish(modes.map((mode) => `${mode}-navigation` as const)),
  });
  const unsubscribeMachineChanges = persistence.journal.subscribeCommitted((append) =>
    machineChangeFeed.publishCommitted(append),
  );
  const processAuthorityNow = (wallClockMs: number) => processAuthorityClock.clamp(wallClockMs);
  // Short-lived, in-process grants expire on this clock, so a wall clock set
  // back or a sleep cannot extend one (see the clock rule in Security and
  // authority). Durable grants, such as a paired device's, stay on wall time.
  const processAuthorityTime = processAuthorityClock.now();
  // The secret guard's list as the person changed it. Hydrated here, before
  // any runtime launches, so the first launch already carries the changes.
  configureSecretGuardLocations({ dataDirectory: persistence.dataDirectory });
  const protectedFiles = new ProtectedFilesService({
    journal: persistence.journal,
    locations: {
      platform: secretGuardPlatform(process.platform),
      home: homedir(),
      dataDirectory: persistence.dataDirectory,
    },
    apply: applyProtectedFilesChoice,
    uuid: randomUUID,
    clock: () => decodeUtcTimestamp(new Date().toISOString()),
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
  });
  const sandboxRestrictions = new SandboxRestrictionsService({
    strictPreferences: (scope) => {
      const code =
        scope.kind === "session"
          ? persistence.readThreadWithCheckout(decodeThreadId(scope.threadId))
          : undefined;
      const work =
        scope.kind === "session" && code === undefined
          ? deps.folderThreadProjection.read(decodeThreadId(scope.threadId))
          : undefined;
      const thread = code ?? work;
      const projectId =
        scope.kind === "project" ? scope.projectId : (code?.projectId ?? work?.projectId);
      const project = projectId === undefined ? undefined : persistence.readProject(projectId);
      const mode =
        scope.kind === "settings"
          ? scope.mode
          : work !== undefined || project?.type === THREAD_ROUTE.folder
            ? THREAD_ROUTE.folder
            : THREAD_ROUTE.checkout;
      const checkoutSettings = persistence.readCheckoutSettings()?.settings;
      const folderSettings = deps.folderThreadProjection.settings();
      const settings = mode === THREAD_ROUTE.folder ? folderSettings : checkoutSettings;
      const defaultExecutionPolicy = accessWithinProjectLimit(
        project?.type !== THREAD_ROUTE.text && project?.defaultPermissionMode !== undefined
          ? threadAccessOf(project.defaultPermissionMode)
          : mode === THREAD_ROUTE.folder
            ? folderAccessOf(folderSettings?.defaultAccess ?? "ask-first")
            : { executionPolicy: checkoutSettings?.defaultExecutionPolicy ?? "approval-gated" },
        project === undefined || project.type === THREAD_ROUTE.text
          ? undefined
          : project.accessLimit,
      ).executionPolicy;
      return {
        executionPolicy:
          code?.executionPolicy ??
          (work === undefined
            ? defaultExecutionPolicy
            : folderAccessOf(work.access).executionPolicy),
        ...(thread === undefined ? {} : { thread }),
        ...(project === undefined || project.type === THREAD_ROUTE.text ? {} : { project }),
        ...(settings === undefined ? {} : { settings }),
      };
    },
    enrollmentEnabled: process.env.OCTANT_SANDBOX_RESTRICTIONS_PREVIEW === "1",
    journal: persistence.journal,
    hostId: String(LOCAL_HOST_ID),
    dataDirectory: persistence.dataDirectory,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    project: (id) => persistence.readProject(decodeProjectId(id)),
    thread: (id) => {
      const code = persistence.readThreadWithCheckout(decodeThreadId(id));
      if (code !== undefined)
        return { projectId: String(code.projectId), mode: THREAD_ROUTE.checkout };
      const work = deps.folderThreadProjection.read(decodeThreadId(id));
      return work === undefined
        ? undefined
        : { projectId: String(work.projectId), mode: THREAD_ROUTE.folder };
    },
  });
  configureSandboxRestrictionsAuthority(sandboxRestrictions);
  // Person memory is hydrated before any turn runs, so the first turn after
  // a start already carries what the person was remembered by.
  const personMemory = new PersonMemoryStore({
    connection: persistence.connection,
    journal: persistence.journal,
    uuid: randomUUID,
    clock: () => decodeUtcTimestamp(new Date().toISOString()),
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    namesProtectedPath: (text) => namesProtectedPath(text, isProtectedSecretPath),
  });
  // How a provider keeps its conversation is known once drivers resolve, which
  // is after this wiring; the refresh point asks through this slot.
  const conversationOwnershipSlot: {
    current?: (providerInstanceId: string) => ConversationOwnership;
  } = {};
  // Journals when this host began marking the turns a person typed, before any
  // turn runs: every turn that begins later is marked or not the person's words.
  personMemory.typedSince();
  const todos = new TodoStore({
    journal: persistence.journal,
    uuid: randomUUID,
    clock: () => decodeUtcTimestamp(new Date().toISOString()),
    // Read when the list is first read, not at start: a host that never opens
    // To-dos provisions nothing for it.
    hostId: () =>
      privateListenerHostId({
        connection: persistence.connection,
        dataDirectory: persistence.dataDirectory,
        identityFiles: options.serverIdentityFiles,
      }),
  });
  // The person's own instructions for Octant, hydrated before any turn runs
  // so the first turn after a start already carries them.
  const octantInstructions = new OctantInstructionsStore({
    journal: persistence.journal,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    projectExists: (projectId) => persistence.readProject(decodeProjectId(projectId)) !== undefined,
  });
  // The model roles' record is built after this wiring. A save of the flows
  // measures its block with the roles' names, read through this slot then.
  const modelRoleNamesSlot: { current?: () => ModelRoleNames } = {};
  // The person's review flows, hydrated with their instructions: a turn reads
  // them from here once threads are sent the block.
  const reviewFlows = new ReviewFlowsStore({
    journal: persistence.journal,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    roleNames: () => modelRoleNamesSlot.current?.(),
  });
  const codeApprovalStore = new CodeOperationApprovalStore({
    uuid: randomUUID,
    now: Date.now,
    clampNow: processAuthorityNow,
  });
  // A paired device's service scope is its device id. Only a device still
  // paired counts: a revoked or expired one's prompts are answered by
  // nobody else and run out.
  const isPairedDeviceScope = (scopeId: WindowId): boolean =>
    isDeviceRegistrationCurrent(
      readDeviceRegistration(persistence.connection, String(scopeId)),
      Date.now(),
    );
  // A device the host's own person paired at Full is that person, so its turns
  // are not held to what an unproved device's turns are: its prompts may
  // be remembered and its turns carry the person's memory, as a local window's
  // do. A device paired below Full is not the person, whatever its approval.
  const isRestrictedDeviceScope = createRestrictedDeviceScope({
    isPairedDeviceScope,
    approvedByPerson: personDevices.isPersonDevice,
    hasFullAccess: (deviceId) => readDeviceAccessLevel(persistence.connection, deviceId) === "full",
  });
  try {
    const textInstructions = moveTextInstructions({
      persistence,
      instructions: octantInstructions,
      isPersonDevice: (deviceId) =>
        isPairedDeviceScope(deviceId as WindowId) && !isRestrictedDeviceScope(deviceId as WindowId),
      hadUnapprovedDevice: () =>
        wasInGroup(persistence.connection) ||
        readStoredDeviceRegistrations(persistence.connection).some(
          (device) => !readStoredApprovalByPerson(persistence.connection, device.device_id),
        ),
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    if (textInstructions === "kept") {
      console.warn(
        "The instructions saved for text threads were not added to Your instructions: they do not fit, or may be someone else's. Settings shows them under Your instructions.",
      );
    }
  } catch {
    console.warn(
      "The instructions saved for text threads could not be moved. The next start tries again.",
    );
  }
  const isPairedDeviceSessionCurrent = (
    principal: {
      readonly deviceId: unknown;
      readonly sessionId: unknown;
      readonly credentialGeneration: number;
    },
    sessionNow?: () => number,
  ): boolean =>
    checkPairedDeviceSessionCurrent(
      persistence.connection,
      principal,
      (sessionNow ?? Date.now)(),
      personDevices.isPersonDevice,
    );
  const isAuthenticatedPairedDeviceSessionCurrent = (
    principal: Extract<ClientPrincipal, { kind: "remote-device" }>,
    sessionNow?: () => number,
  ): boolean =>
    checkAuthenticatedPairedDeviceSessionCurrent(
      persistence.connection,
      principal,
      (sessionNow ?? Date.now)(),
    );
  const isPersonPairedDeviceCurrent = (
    deviceId: string,
    credentialGeneration: number,
    sessionId?: string,
  ): boolean => {
    const registration = readDeviceRegistration(persistence.connection, deviceId);
    if (
      registration === undefined ||
      !isDeviceRegistrationCurrent(registration, Date.now()) ||
      registration.credentialGeneration !== credentialGeneration ||
      !personDevices.isPersonDevice(deviceId) ||
      // Lowered below Full while its request waited: no longer the person.
      readDeviceAccessLevel(persistence.connection, deviceId) !== "full"
    ) {
      return false;
    }
    if (sessionId !== undefined) {
      const digest = createHash("sha256").update(sessionId).digest("hex");
      if (readRemoteSessionInvalidation(persistence.connection, digest) !== undefined) {
        return false;
      }
    }
    return true;
  };
  // Historical peer-delegated folder threads ran under the host scope for a peer
  // granted one Project, so host-wide person memory stays withheld from those
  // threads and any subagent they spawn after restart.
  const peerDelegatedThreads = readHistoricalDelegatedThreadIds(persistence.journal);
  const personMemoryCutOff = createPersonMemoryCutOff({
    connection: persistence.connection,
    ownership: (providerInstanceId) => conversationOwnershipSlot.current?.(providerInstanceId),
    store: personMemory,
  });
  const personMemoryAccess = createPersonMemoryAccess({
    store: personMemory,
    cutOff: personMemoryCutOff,
    isRestrictedDeviceScope,
    isThreadWithheld: (threadId) => peerDelegatedThreads.has(threadId),
    projectLabel: (projectId) => persistence.readProject(decodeProjectId(projectId))?.name,
    save: {
      namesProtectedPath: (text) => namesProtectedPath(text, isProtectedSecretPath),
      isHostScope: isRoutineHostScope,
    },
  });
  const codeActiveTurns: CodeActiveTurns = new Map();
  const { onWaitingAsk, waitingAskAnnouncement } = waitingAsksForTurns(codeActiveTurns);
  const scopeOrigins = createCoordinatorScopeOrigins(persistence);
  const scopeFacts = {
    registeredWindowIds: () => windowAuthorityStore.listWindowIds(),
    isPairedDeviceScope,
    isRestrictedDeviceScope,
  };
  const scopeOriginOfWindow = (windowId: string) =>
    coordinatorScopeOriginOf(decodeWindowId(windowId), scopeFacts);
  // Every path that puts words into a running turn asks this one.
  const joinsRunningTurn = createScopedSteering({
    runningTurn: (threadId) => codeActiveTurns.get(threadId),
    originOfTurn: (operationId) => readCoordinatorScopeOrigin(persistence.journal, operationId),
    loseOrigin: (operationId) =>
      loseCoordinatorScopeOrigin(persistence.journal, scopeOrigins, operationId),
    readThread: (threadId) => persistence.readThreadWithCheckout(decodeThreadId(threadId)),
    originStands: (origin) => turnHoldsCoordinatorScope(origin, scopeFacts),
  });
  const extensionToolApprovalService = new ExtensionToolApprovalService({
    uuid: randomUUID,
    onAsked: onWaitingAsk,
    now: processAuthorityTime,
    isPairedDeviceScope,
    // The thread must still be active and in the Project the prompt
    // recorded, which is what a paired device's turn was admitted under. A
    // prompt with no Project is a text thread's, which must still have none.
    threadAuthorityIsCurrent: (threadId, projectId) => {
      const folderlessThread = () => {
        try {
          return persistence.readThreadWithoutFolder(decodeThreadId(threadId));
        } catch {
          return undefined;
        }
      };
      if (projectId === undefined)
        return folderlessThreadStandsInProject(folderlessThread(), undefined);
      const project = persistence.readProject(decodeProjectId(projectId));
      if (project === undefined || project.lifecycle !== "active") return false;
      if (project.type !== THREAD_ROUTE.folder && project.type !== THREAD_ROUTE.checkout) {
        return folderlessThreadStandsInProject(folderlessThread(), projectId);
      }
      const authority = browserAuthority.resolve(decodeBrowserThreadId(threadId), project.type);
      return authority !== undefined && String(authority.projectId) === String(project.id);
    },
    // A usage-limit resume replays its stopped turn's extension selections as
    // the host, and a folderless turn the host sends with no window runs its tools
    // under this scope, so those prompts go to the windows that may drive the
    // thread, as a routine's browser prompts do.
    isHostScope: isRoutineHostScope,
    windowCanReachThread: (windowId, threadId, projectId) =>
      windowReachesPromptThread(
        { threadId, projectId },
        {
          readThreadWithoutFolder: (id) => {
            try {
              return persistence.readThreadWithoutFolder(decodeThreadId(id));
            } catch {
              return undefined;
            }
          },
          readProject: (id) => persistence.readProject(decodeProjectId(id)),
          windowDrivesProjectThread: (id, type, project) => {
            const thread = decodeBrowserThreadId(id);
            const authority = browserAuthority.resolve(thread, type);
            return (
              authority !== undefined &&
              String(authority.projectId) === project &&
              browserAuthority.canAccessWindow(windowId, thread, type)
            );
          },
        },
      ),
    onChanged: () => machineChangeFeed.publish(["tool-approvals"]),
  });
  // Routines a folder or checkout thread's agent proposed, waiting for the window
  // whose turn raised them. A prompt like the tool approvals above, so it
  // rides the same change topic.
  const routineProposalService = new RoutineProposalService({
    isWorkflowBinding: (id) =>
      persistence.automationProjection.getDefinition(id)?.targetPolicy === "workflow-run",
    onAsked: onWaitingAsk,
    uuid: randomUUID,
    now: processAuthorityTime,
    onChanged: () => machineChangeFeed.publish(["tool-approvals"]),
  });
  const speechGates = createSpeechGates();
  const threadNarration = new ThreadNarration();
  const threadTranscription = new ThreadTranscription();
  const serviceOffers = new ServiceOfferService<ServiceOffer, ServiceOfferAnswer>(
    MAX_PENDING_IMAGE_GENERATION_OFFERS,
    {
      onAsked: onWaitingAsk,
      uuid: randomUUID,
      now: processAuthorityTime,
      onChanged: () => machineChangeFeed.publish(["tool-approvals"]),
    },
  );
  const imageGenerationOffers = new ImageGenerationOfferService(serviceOffers);
  const videoOffers = new VideoOfferService(serviceOffers);
  // An ask waits with no expiry, so a thread archived while its turn is
  // still parked on one must give it up here. Later areas register the asks
  // they hold, as they register window revocations below.
  const threadArchivals: Array<(threadId: string) => void> = [
    (id) => extensionToolApprovalService.withdrawThread(id),
    (id) => routineProposalService.withdrawThread(id),
    (id) => serviceOffers.withdrawThread(id),
    (id) => threadNarration.forget(id),
    (id) => threadTranscription.forget(id),
  ];
  const onThreadArchived = (withdraw: (threadId: string) => void): void => {
    threadArchivals.push(withdraw);
  };
  onThreadArchived((threadId) => sandboxRestrictions.revokeSession(threadId));
  const unsubscribeThreadArchivals = persistence.journal.subscribeCommitted((append) => {
    for (const threadId of threadsArchivedBy(append)) {
      for (const withdraw of threadArchivals) {
        try {
          withdraw(threadId);
        } catch {
          // One area that cannot give up its asks does not keep the others'.
        }
      }
    }
  });
  // One Automation event store for the host: the Automation area writes
  // definitions and runs through it, and a Work or Code run's own turn
  // reports its result through it, so both share one append path.
  const automationEventStore = new AutomationEventStore({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
  });
  const codeSessionAuthority = new CodeSessionAuthorityStore();
  const agentRunExecutionWindows = new Map<
    AgentRun["requestId"],
    {
      readonly windowId: WindowId;
      readonly parentThreadId: AgentRun["parentThreadId"];
    }
  >();
  const onAgentRunExecutionAccepted: NonNullable<
    AgentRunControlAdmissionDependencies["onExecutionAccepted"]
  > = ({ run, windowId, operation }) => {
    const previous = agentRunExecutionWindows.get(run.requestId);
    if (
      previous !== undefined &&
      (operation === "admission" || String(previous.parentThreadId) !== String(run.parentThreadId))
    )
      return;
    agentRunExecutionWindows.set(run.requestId, {
      windowId: decodeWindowId(windowId),
      parentThreadId: run.parentThreadId,
    });
  };
  // A child is admitted under the posture its parent's running turn holds, so
  // a turn narrowed to Plan cannot hand a child the thread's wider grant. The
  // Code runtime, built later, maintains the same registry the asks use.
  const codeParentActiveTurn = codeParentActiveTurnFrom(
    options.codeOperationRuntime,
    codeActiveTurns,
  );
  const agentRunParentAuthority = (run: AgentRun) =>
    boundAgentRunLiveAuthority({
      persistence,
      run,
      activeTurn: codeParentActiveTurn,
      executionWindows: agentRunExecutionWindows,
      codeSessionAuthority,
      windowAuthorityStore,
      readThreadWithFolderGrant: (threadId) => folderThreadProjection.read(threadId),
      strict: deps.resolveThreadStrict,
      runningFolderTurnAccess: deps.runningFolderTurnAccess,
      runningFolderTurnSandbox: deps.runningFolderTurnSandbox,
    });
  const browserCaptureStore = new BrowserCaptureStore(persistence.dataDirectory);
  const browserCaptures = new BrowserCaptureService({
    store: browserCaptureStore,
    journal: persistence.journal,
    connection: persistence.connection,
    personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    capturesPerThread: () =>
      (persistence.readShellSettings()?.settings ?? defaultShellSettings())
        .browserCapturesPerThread,
  });
  const browserModelBindings = new Map<string, BrowserModelBinding>();
  // Each area that holds per-window state registers its revocation here when
  // it builds the service, so the window store never holds a later area's
  // service. A revocation that arrives before an area registers finds nothing
  // to revoke, as before.
  const windowRevocations: Array<(windowId: WindowId, revocation?: WindowRevocation) => void> = [];
  const onWindowRevoked = (
    revoke: (windowId: WindowId, revocation?: WindowRevocation) => void,
  ): void => {
    windowRevocations.push(revoke);
  };
  const windowAuthorityStore = new WindowAuthorityStore(
    (windowId, revocation) => {
      const notified = notifyWindowRevocations(
        windowId,
        [
          (id) => codeApprovalStore.revokeWindow(id),
          (id) => simulatorInputGrants.revokeWindow(String(id)),
          (id) => androidInputGrants.revokeWindow(String(id)),
          (id) => extensionToolApprovalService.revokeWindow(id),
          (id) => routineProposalService.revokeWindow(id),
          (id) => serviceOffers.revokeWindow(id),
          (id) => threadNarration.revokeWindow(id),
          (id) => threadTranscription.revokeWindow(id),
          (id) => codeSessionAuthority.revokeWindow(id),
          (id) => {
            for (const [requestId, binding] of agentRunExecutionWindows) {
              if (String(binding.windowId) === String(id))
                agentRunExecutionWindows.delete(requestId);
            }
          },
          ...windowRevocations,
        ],
        revocation,
      );
      if (notified.kind === "failed")
        throw new Error("Octant could not notify every revoked window owner.");
    },
    {
      clampNow: processAuthorityNow,
      worktreePreviewEnabled:
        options.nightlyWorktreePreview === true &&
        options.serviceMode === "desktop" &&
        options.desktopBridgeSecret !== undefined &&
        options.allowedRendererHttpOrigin === null,
    },
  );
  const personMemoryRoutes = createPersonMemoryRouteHandler({
    store: personMemory,
    windowAuthorityStore,
  });
  const sandboxRestrictionsRoutes = createSandboxRestrictionsRoutes({
    service: sandboxRestrictions,
    windowAuthorityStore,
  });
  const todoRoutes = createTodoRouteHandler({
    store: todos,
    feed: machineChangeFeed,
    windowAuthorityStore,
  });
  const octantInstructionsRoutes = createOctantInstructionsRouteHandler({
    store: octantInstructions,
    windowAuthorityStore,
  });
  const reviewFlowsRoutes = createReviewFlowsRouteHandler({
    store: reviewFlows,
    windowAuthorityStore,
  });
  const protectedFilesRoutes = createProtectedFilesRouteHandler({
    service: protectedFiles,
    windowAuthorityStore,
  });
  const agentRunEventStore = new AgentRunEventStore({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
  });
  const agentRunPersistence = new AgentRunPersistenceService({
    store: agentRunEventStore,
    projection: persistence.agentRunProjection,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    connection: persistence.connection,
    scopeOrigins,
  });
  // Restart continuation decides, once the rest of the host is wired, which
  // of these the host resumes by itself (wiring/continuation.ts).
  const agentRunsCutOffByRestart = agentRunPersistence.reconcileAfterRestart();
  // Every tool call about to take effect, on every provider, so a restart
  // can tell a turn it cut off between calls from one it cut off inside one.
  const toolEffectLedger = new ToolEffectLedger({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString(),
  });
  return {
    joinsRunningTurn,
    scopeOriginOfWindow,
    agentRunParentAuthority,
    agentRunPersistence,
    agentRunsCutOffByRestart,
    toolEffectLedger,
    androidInputGrants,
    automationEventStore,
    bindingReceiptStore,
    browserCaptureStore,
    browserCaptures,
    browserModelBindings,
    codeActiveTurns,
    codeApprovalStore,
    codeParentActiveTurn,
    codeSessionAuthority,
    extensionToolApprovalService,
    routineProposalService,
    imageGenerationOffers,
    videoOffers,
    serviceOffers,
    speechGates,
    threadNarration,
    threadTranscription,
    isPairedDeviceScope,
    isRestrictedDeviceScope,
    isPairedDeviceSessionCurrent,
    isAuthenticatedPairedDeviceSessionCurrent,
    isPersonPairedDeviceCurrent,
    liveTurns,
    machineChangeFeed,
    threadReadPositionService,
    onAgentRunExecutionAccepted,
    agentRunRequestOwner: (run: AgentRun): string | undefined => {
      const binding = agentRunExecutionWindows.get(run.requestId);
      return binding !== undefined && String(binding.parentThreadId) === String(run.parentThreadId)
        ? String(binding.windowId)
        : undefined;
    },
    processAuthorityNow,
    onThreadArchived,
    onWaitingAsk,
    waitingAskAnnouncement,
    processAuthorityTime,
    onWindowRevoked,
    personMemory,
    conversationOwnershipSlot,
    personMemoryAccess,
    personMemoryRoutes,
    octantInstructions,
    octantInstructionsRoutes,
    reviewFlows,
    reviewFlowsRoutes,
    modelRoleNamesSlot,
    protectedFilesRoutes,
    sandboxRestrictions,
    sandboxRestrictionsRoutes,
    simulatorInputGrants,
    todoRoutes,
    unsubscribeMachineChanges,
    unsubscribeThreadArchivals,
    windowAuthorityStore,
  };
}

export type AuthorityWiring = ReturnType<typeof wireAuthority>;

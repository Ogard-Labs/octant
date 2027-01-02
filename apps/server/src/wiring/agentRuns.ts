import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import { THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { readAgentThread } from "../threadReadAuthority";
import { projectGithubLaunch, ProjectGithubLoginUnavailable } from "../github/projectGithubLaunch";
import type { ProjectGithubAccounts } from "../github/projectGithubAccounts";
import {
  readToolEnabledThreadWithoutFolder,
  readToolEnabledTextView,
} from "../folderless/folderlessToolAuthority";
import type { ComputerLinksPort } from "../environment/computerLinkRequests";
import {
  enabledModes,
  threadRoute,
  modelRolesRouteHelpers,
  nativeHarnessApprovalLine,
  readsAsWorkCoordinator,
  resolveOrchestrationModelOptionValues,
  folderAccessOf,
  type CoordinatorReach,
} from "@octant/domain";
import { appToolLevelForThread } from "../providers/providerNativeSetup";
import {
  DEFAULT_HOST_RESOURCE_POLICY,
  decodeAgentRunParentThreadId,
  type AgentObservedChild,
  type Thread,
  type HostKeepAwakeStatus,
  type NativeHarnessSlotCandidate,
  type ProviderExecutionPolicy,
} from "@octant/contracts";
import { effectiveKeepAwakePolicy } from "@octant/domain/host-resource-policy";
import { modelRoleNamesFor, modelRolesForHelpers } from "@octant/domain/model-role-names";
import {
  unnamedHelperModel,
  type UnnamedHelperModel,
} from "@octant/domain/thread-helper-model-policy";
import { HostResourceBudget } from "../process/hostResourceBudget";
import { conversationInputSource, supportsConversationInput } from "./conversationInputs";
import { prepareConversationInputs } from "../attachments/conversationInputs";
import { observedChildren } from "../agentRun/agentObservedChildren";
import type { ThreadSummaryRead } from "../checkout/codeOperationEventStore";
import { StructuredOutputStore } from "../structuredOutput/structuredOutputService";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  type AgentRun,
  type AgentRunId,
  type HelperQuestionRequest,
  type AgentRunParentThreadId,
  type FolderlessThreadView,
  type ThreadId,
  decodeThreadId,
  decodeMultiModelRoutingVendorId,
  decodeProjectId,
  decodeProviderInstanceId,
  type ProviderInstanceId,
  decodeWindowId,
  decodeUtcTimestamp,
  effectiveAgentRunConcurrency,
  agentRunWorkingTimeLimitMinutes,
  DEFAULT_AGENT_RUN_PROVIDER_SLOT_WAIT_MINUTES,
  type HelpersOfStartedThreads,
  LOCAL_HOST_ID,
  MAX_AGENT_RUN_ADMITTED_CONTEXT_BLOCKS,
  MAX_AGENT_RUN_ADMITTED_CONTEXT_CHARACTERS,
  type MultiModelPoolCandidate,
  NATIVE_HARNESS_BUILT_IN_SLOTS,
  type ThreadRoute,
  type ProjectId,
  type ProviderChildObservation,
  type ProviderContextBlock,
  type UtcTimestamp,
  type WindowId,
  type FolderThreadAccess,
} from "@octant/contracts";
import {
  authorizeAgentRunCreation,
  type CodeParentActiveTurn,
  windowShowsAgentRunThread,
  parentRunsAtFullAccess,
} from "../agentRun/authorizeAgentRunCreation";
import { AgentRunChildCheckoutThreads } from "../agentRun/agentRunChildCheckoutThreads";
import {
  AgentRunChildResources,
  createAgentRunChildToolHosts,
} from "../agentRun/agentRunChildTools";
import { isRoutineHostScope } from "../routineHostScope";
import { readCoordinatorScopeOrigin } from "../checkout/codeProviderTurnRecordedState";
import { coordinatorScopeOriginOf } from "../turnScope";
import { stableCodeFileId } from "./checkoutThreads";
import { readFolderlessThreadView } from "../folderless/folderlessThreadService";
import { FolderThreadProjection } from "../folder/folderThreadProjection";
import { awaitsLeadApproval, leadApprovalFor } from "../harness/leadApprovalAttention";
import { ManagedWorktreeReceiptStore } from "../checkout/managedWorktreeReceiptStore";
import { ManagedWorktreeSetReceiptStore } from "../checkout/managedWorktreeSetReceiptStore";
import {
  makeProviderCapacityScheduler,
  makeUnobservedProviderCapacityFacts,
} from "../context/contextRuntime";
import { createAgentRunReviewCapture } from "../agentRun/agentRunReviewCapture";
import type { PersistenceService } from "../persistence/persistenceService";
import {
  readAgentRunAdmittedContext,
  readAgentRunAdmittedInputs,
} from "../persistence/agentRunContentStore";
import {
  AgentRunOrchestrationService,
  createInMemoryCapacityPort,
} from "../agentRun/agentRunOrchestrationService";
import type { AgentRunRouteDependencies } from "../agentRun/agentRunRoutes";
import type { AgentRunControlAdmissionDependencies } from "../agentRun/agentRunControlAdmission";
import {
  admittedParentWorkContext,
  admittedFolderlessConversationContext,
} from "../agentRun/agentRunParentContext";
import {
  createAgentsManagedTools,
  type RemoteAgentRunDelegationPort,
} from "../agentRun/agentRunManagedTools";
import { filterCapabilityTargets } from "../agentRun/agentRunDelegation";
import {
  agentRunDelegationGates,
  type AgentRunDelegationHost,
} from "../agentRun/agentRunDelegationScope";
import { agentMentionTargets, createAgentMentionSearch } from "../agentRun/agentMentionCatalog";
import {
  answerChildQuestionAsAgent,
  childQuestion,
  markHelperQuestionWords,
  childWaitsOnPerson,
} from "../agentRun/childPendingRequests";
import { helperQuestionNote } from "../agentRun/helperQuestionDeliveryService";
import { ChildQuestionReports } from "../agentRun/childQuestionReports";
import {
  agentRunReviewerUnavailable,
  agentRunTargetAvailability,
  helperRunRefusalOf,
  REVIEWER_UNAVAILABLE_MESSAGE,
  recordAgentRunResultIngestion,
} from "../agentRun/agentRunDelegation";
import {
  createAgentRunChildWorktreePort,
  resolveAgentRunChildWorktreeThreadId,
  resolveAgentRunCodeWorkspaceContext,
} from "../agentRun/agentRunChildWorktreePort";
import { AgentRunWorkspaceReceiptStore } from "../agentRun/agentRunWorkspaceReceiptStore";
import { AgentRunWorkspaceService } from "../agentRun/agentRunWorkspaceService";
import { createRepositoryInstructionsReader } from "../harness/repositoryInstructionFiles";
import { AgentRunSettingsStore } from "../agentRun/agentRunSettingsStore";
import { currentParentAuthorityForWaiter } from "../agentRun/agentRunWaiterAuthority";
import { createAgentRunSettingsRouteHandler } from "../agentRun/agentRunSettingsRoutes";
import {
  type AgentRunSessionRuntimeOptions,
  createAgentRunSessionRuntime,
  createRecordedAgentRunContextSnapshotPort,
  clampAgentRunSessionAuthority,
} from "../agentRun/agentRunSessionRuntime";
import { AgentRunSessionSupervisor } from "../agentRun/agentRunSessionSupervisor";
import { recordAgentRunTurnUsage } from "../agentRun/agentRunUsageLedger";
import { AgentRunSessionStore } from "../agentRun/agentRunSessionStore";
import { createAgentRunClaudeResumeIdentityPort } from "../agentRun/agentRunClaudeResumeIdentity";
import { AgentRunLiveConversationStore } from "../agentRun/agentRunLiveConversationStore";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { backgroundSummaryUsageRecorder } from "../context/backgroundSummarySpend";
import { TurnMetricsStore } from "../metrics/turnMetricsStore";
import { SpendCeilingService } from "../spendCeilingService";
import { ExternalContentIngestionStore } from "../context/externalContentIngestionStore";
import { ThreadStandingAnswerStore } from "../context/threadStandingAnswerStore";
import { RuntimeOutsideContentMarks } from "../context/runtimeOutsideContentMark";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";
import { defaultShellSettings, windowAdmitsProject } from "@octant/domain/shell-policy";
import { outsideContentRefusesDelegation } from "@octant/domain/untrusted-content-policy";
import type { NativeHarnessApprovalStore } from "../harness/nativeHarnessApprovals";
import { NativeHarnessRouter } from "../harness/nativeHarnessRouter";
import { NativeHarnessRoutingStore } from "../harness/nativeHarnessRoutingStore";
import { ThreadFollowUpSuggestionStore } from "../followUps/threadFollowUpSuggestionStore";
import { SideTaskStore } from "../sideTasks/sideTaskStore";
import { createSideTaskAgents } from "../sideTasks/sideTaskAgents";
import { SideTaskReportStore } from "../sideTasks/sideTaskReportStore";
import {
  createThreadUnfinishedWork,
  runningManagedRunName,
  type ThreadUnfinishedWorkPorts,
} from "../sideTasks/threadUnfinishedWork";
import { runningProviderChild } from "../checkout/checkoutThreadMetadataService";
import {
  recordSideTaskReportIngestion,
  type SideTaskReportAdmission,
} from "../sideTasks/sideTaskReports";
import { ThreadFinishedReceiptStore } from "../finishedReceipts/finishedReceiptStore";
import { effectiveAgentRunExecutionTarget } from "@octant/domain/agent-run-policy";
import type { MultiModelCandidateRuntimeFacts } from "@octant/domain/multi-model-pool-policy";
import {
  activeFolderlessTurns,
  browserToolTransport,
  clampTurnAccessPosture,
  folderlessTurnAnsweredAttempt,
  modelCanTakeDelegatedWork,
  isNativeHarnessDriverKind,
  isToolAllowedByAllowlist,
  type AppToolThreadLevel,
} from "@octant/domain";
import { type AppManagedToolSet, combineAppManagedToolSets } from "../providers/appManagedToolSet";
import {
  DEFAULT_REFRESH_INTERVAL_MS as PROVIDER_USAGE_READING_INTERVAL_MS,
  DEFAULT_REFRESH_TIMEOUT_MS as PROVIDER_USAGE_READING_TIMEOUT_MS,
} from "../providers/providerUsageLimitsService";
import type { PersonMemoryTurnScope } from "../personMemory/personMemoryAccess";
import { type ConfiguredProviderDriverOptions, makeConfiguredProviderDriver } from "./providers";
import type { ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { WindowReachReader } from "../windowReach";
import type { ExternalLinkedWorktreeStore } from "../checkout/externalLinkedWorktreeStore";
import type { ManagedWorktreeRepositoryPort } from "../checkout/managedWorktreeService";
import type { FoundationsWiring } from "./foundations";
import type { HarnessStateWiring } from "./harnessState";
import type { ThreadRuntimeScratch } from "../providers/providerRuntimeScratch";
import { accountRunsThreads, harnessOffRefusal } from "../harness/octantHarnessSwitch";

/**
 * Whether the child's thread has Full access now. Read for each attempt, so
 * a thread a person narrowed gives its next attempt a working-time limit
 * again. An unreadable thread counts as not at Full access.
 */
function agentRunParentThreadAtFullAccess(persistence: PersistenceService, run: AgentRun): boolean {
  const thread = readAgentRunParentThread(persistence, run);
  return thread?.access === "full-access" || thread?.executionPolicy === "full-access";
}

function readAgentRunParentThread(
  persistence: PersistenceService,
  run: AgentRun,
): Thread | undefined {
  const thread = readAgentThread(persistence, run.parentThreadId);
  return thread && threadRoute(thread) === run.routingReceipt.mode ? thread : undefined;
}

/**
 * The lead thread's person-memory scope for one child run, carrying the
 * originating turn's principal scope so a child spawned from a restricted
 * device or an unknown scope never widens memory reach.
 */
function readAgentRunLeadPersonMemoryScope(
  persistence: PersistenceService,
  run: AgentRun,
  ownerWindowId: string | undefined,
): PersonMemoryTurnScope | undefined {
  try {
    const thread = readAgentRunParentThread(persistence, run);
    if (!thread) return undefined;
    return {
      mode: run.routingReceipt.mode,
      threadId: thread.id,
      projectId: thread.projectId,
      createdAt: thread.createdAt,
      providerInstanceId: thread.providerInstanceId,
      windowId: ownerWindowId === undefined ? undefined : decodeWindowId(ownerWindowId),
    };
  } catch {
    return undefined;
  }
}

export function authorizeAgentRunCancellation(input: {
  readonly persistence: PersistenceService;
  readonly readWindowReach: WindowReachReader;
  readonly run: AgentRun;
  readonly windowId: string;
}): boolean {
  const reach = input.readWindowReach(input.windowId as WindowId);
  if (reach === undefined) return false;
  const mode = input.run.routingReceipt.mode;
  const context = reach.contextByMode[mode];
  if (
    context.mode !== mode ||
    String(context.host) !== String(input.run.routingReceipt.hostId) ||
    input.run.workspaceReceipt.mode !== mode
  ) {
    return false;
  }

  const thread = readAgentRunParentThread(input.persistence, input.run);
  if (!thread) return false;
  const threadProjectId = thread.projectId;
  if (!windowAdmitsProject(reach, mode, threadProjectId ?? null)) return false;
  if (
    input.run.routingReceipt.projectId !== undefined &&
    String(input.run.routingReceipt.projectId) !== String(threadProjectId)
  ) {
    return false;
  }
  if (
    input.run.workspaceReceipt.kind !== THREAD_WORKSPACE.text &&
    String(input.run.workspaceReceipt.projectId) !== String(threadProjectId)
  ) {
    return false;
  }
  return windowShowsAgentRunThread(
    reach,
    mode,
    String(input.run.parentThreadId),
    String(context.host),
  );
}

/** Bare parent IDs can occur in several old histories. Only a unique,
 * unpurged record can identify the parent for a window or paired device. */
function resolveAgentParent(persistence: PersistenceService, id: string): Thread | undefined {
  if (
    persistence.connection
      .prepare("SELECT 1 FROM thread_purge_tombstone WHERE thread_id = ?")
      .get(id) !== undefined
  )
    return undefined;
  return readAgentThread(persistence, id);
}

export function authorizeAgentRunParentThread(input: {
  readonly persistence: PersistenceService;
  readonly readWindowReach: WindowReachReader;
  readonly parentThreadId: AgentRunParentThreadId;
  readonly windowId: string;
}): boolean {
  const reach = input.readWindowReach(input.windowId as WindowId);
  if (reach === undefined) return false;
  const thread = resolveAgentParent(input.persistence, input.parentThreadId);
  if (!thread) return false;
  const mode = threadRoute(thread);
  const context = reach.contextByMode[mode];
  return (
    context.mode === mode &&
    windowAdmitsProject(reach, mode, thread.projectId ?? null) &&
    windowShowsAgentRunThread(reach, mode, thread.id, String(context.host))
  );
}

/** The host's own person reaches unfiled threads and those in an active Project. */
export function devicePartOfAgentRunParent(input: {
  readonly persistence: PersistenceService;
  readonly parentThreadId: string;
}): { readonly mode: ThreadRoute; readonly projectId: ProjectId | null } | undefined {
  const thread = resolveAgentParent(input.persistence, input.parentThreadId);
  if (!thread) return undefined;
  const mode = threadRoute(thread);
  if (thread.projectId === undefined) return { mode, projectId: null };
  try {
    const project = input.persistence.readProject(thread.projectId);
    return project?.lifecycle === "active" && project.type === mode
      ? { mode, projectId: thread.projectId }
      : undefined;
  } catch {
    return undefined;
  }
}

/** Resolve Full devices from host records. A restricted device never falls through to a window. */
export function authorizeScopedAgentRunCreation(
  input: Omit<Parameters<typeof authorizeAgentRunCreation>[0], "deviceParent"> &
    Pick<AuthorityWiring, "isPairedDeviceScope" | "isRestrictedDeviceScope">,
) {
  const scope = decodeWindowId(input.windowId);
  if (!input.isPairedDeviceScope(scope)) return authorizeAgentRunCreation(input);
  if (input.isRestrictedDeviceScope(scope)) return undefined;
  const deviceParent = devicePartOfAgentRunParent(input);
  return deviceParent === undefined
    ? undefined
    : authorizeAgentRunCreation({ ...input, deviceParent });
}

/** Whether a run is this host's own, of a thread its person reaches, and still fits that thread. */
function hostPersonReachesRun(persistence: PersistenceService, run: AgentRun): boolean {
  const parent = devicePartOfAgentRunParent({
    persistence,
    parentThreadId: String(run.parentThreadId),
  });
  const mode = run.routingReceipt.mode;
  return (
    parent !== undefined &&
    parent.mode === mode &&
    run.workspaceReceipt.mode === mode &&
    String(run.routingReceipt.hostId) === String(LOCAL_HOST_ID) &&
    (run.routingReceipt.projectId === undefined ||
      String(run.routingReceipt.projectId) === String(parent.projectId)) &&
    (run.workspaceReceipt.kind === THREAD_WORKSPACE.text ||
      String(run.workspaceReceipt.projectId) === String(parent.projectId))
  );
}

/**
 * Who may read a parent thread's subagents and stop one through the AgentRun
 * routes. A window here is judged by its own workspace, as before. A device
 * the host's own person paired at Full is that person, so it reaches any
 * thread whose Project is active on this host, as it reaches the thread's live
 * tasks. Every other device (a narrower level, an unproved one, an
 * agent grant) is refused here as well as by the remote action catalogue.
 *
 * `hostPersonReachesRun` is asked only once the route knows the request is the
 * person's own, for a list that names runs and opens their threads.
 */
export function createAgentRunRouteAuthority(input: {
  readonly persistence: PersistenceService;
  readonly readWindowReach: WindowReachReader;
  readonly isPairedDeviceScope: (scopeId: WindowId) => boolean;
  readonly isRestrictedDeviceScope: (scopeId: WindowId) => boolean;
}): Pick<
  AgentRunRouteDependencies,
  "authorizeCancellation" | "authorizeParentThread" | "hostPersonReachesRun"
> {
  const { persistence, readWindowReach } = input;
  const fullDevice = (windowId: string): boolean | undefined => {
    const scopeId = windowId as WindowId;
    if (!input.isPairedDeviceScope(scopeId)) return undefined;
    return !input.isRestrictedDeviceScope(scopeId);
  };
  return {
    authorizeCancellation: ({ run, windowId }) => {
      const device = fullDevice(windowId);
      if (device === undefined) {
        return authorizeAgentRunCancellation({
          persistence,
          readWindowReach,
          run,
          windowId,
        });
      }
      return device && hostPersonReachesRun(persistence, run);
    },
    hostPersonReachesRun: (run) => hostPersonReachesRun(persistence, run),
    authorizeParentThread: ({ parentThreadId, windowId }) => {
      const device = fullDevice(windowId);
      if (device === undefined) {
        return authorizeAgentRunParentThread({
          persistence,
          readWindowReach,
          parentThreadId,
          windowId,
        });
      }
      return (
        device &&
        devicePartOfAgentRunParent({
          persistence,
          parentThreadId: String(parentThreadId),
        }) !== undefined
      );
    },
  };
}

function resolveAgentRunCenterContext(input: {
  readonly persistence: PersistenceService;
  readonly folderThreadProjection: FolderThreadProjection;
  readonly parentThreadId: AgentRunParentThreadId;
  readonly mode: ThreadRoute;
  readonly requestId: AgentRun["requestId"];
  readonly workspaceReceipt: AgentRun["workspaceReceipt"];
}): { readonly parentThreadTitle: string; readonly childThreadId?: ThreadId } {
  const threadId = String(input.parentThreadId);
  const title = resolveAgentRunParentThreadTitle(input);
  const thread =
    input.mode === THREAD_ROUTE.checkout
      ? input.persistence.readThreadWithCheckout(decodeThreadId(threadId))
      : undefined;
  const childThreadId =
    thread !== undefined &&
    input.workspaceReceipt.kind === THREAD_WORKSPACE.checkout &&
    String(thread.projectId) === String(input.workspaceReceipt.projectId)
      ? resolveAgentRunChildWorktreeThreadId({
          parentThreadId: threadId,
          requestId: String(input.requestId),
          repositoryId: String(thread.repositoryId),
          workspace: input.workspaceReceipt,
        })
      : undefined;
  return {
    parentThreadTitle: title ?? "Thread",
    ...(childThreadId === undefined ? {} : { childThreadId }),
  };
}

/**
 * A thread's title and Project as its own record holds them now. A harness
 * session keeps the Project it started under, which a moved text thread has
 * left, so anything that names the thread's Project reads it here.
 */
export function resolveHarnessThreadFacts(input: {
  readonly persistence: PersistenceService;
  readonly folderThreadProjection: FolderThreadProjection;
  readonly threadId: string;
  readonly mode: ThreadRoute;
}): { readonly title: string; readonly projectId?: ProjectId } | undefined {
  try {
    const thread =
      input.mode === THREAD_ROUTE.text
        ? readToolEnabledThreadWithoutFolder(input.persistence, decodeThreadId(input.threadId))
        : input.mode === THREAD_ROUTE.folder
          ? input.folderThreadProjection.read(decodeThreadId(input.threadId))
          : input.persistence.readThreadWithCheckout(decodeThreadId(input.threadId));
    if (thread === undefined) return undefined;
    return {
      title: thread.title,
      ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
    };
  } catch {
    // Not a thread id of this mode.
    return undefined;
  }
}

export function resolveAgentRunParentThreadTitle(input: {
  readonly persistence: PersistenceService;
  readonly folderThreadProjection: FolderThreadProjection;
  readonly parentThreadId: AgentRunParentThreadId;
  readonly mode: ThreadRoute;
}): string | undefined {
  const threadId = String(input.parentThreadId);
  if (input.mode === THREAD_ROUTE.text) {
    try {
      return readToolEnabledThreadWithoutFolder(input.persistence, decodeThreadId(threadId))?.title;
    } catch {
      return undefined;
    }
  }
  if (input.mode === THREAD_ROUTE.folder) {
    try {
      return input.folderThreadProjection.read(threadId as never)?.title;
    } catch {
      return undefined;
    }
  }
  try {
    return input.persistence.readThreadWithCheckout(decodeThreadId(threadId))?.title;
  } catch {
    return undefined;
  }
}

/**
 * The bounded parent-thread selection a Chat child is admitted with.
 *
 * Superseded turns stay journaled but are no longer part of the conversation
 * the parent is having, so the selection is folded with `activeFolderlessTurns`: an
 * abandoned branch must never ride along beside its replacement. For the same
 * reason only a `completed` attempt contributes an answer, because an attempt
 * that failed, was interrupted or cancelled, or has not finished arriving left
 * text the parent never accepted. The window is the most recent exchanges,
 * bounded by the contract, because a child is given the question it was created
 * from, not the parent's whole history.
 */
export function admittedParentFolderlessContext(
  view: FolderlessThreadView,
): ReadonlyArray<ProviderContextBlock> {
  if (view.thread?.toolsOff === true) return [];
  const bodies = new Map(view.contents.map((content) => [String(content.contentId), content.body]));
  const blocks: ProviderContextBlock[] = [];
  const admit = (kind: "user-message" | "assistant-message", body: string | undefined) => {
    const text = (body ?? "").trim().slice(0, MAX_AGENT_RUN_ADMITTED_CONTEXT_CHARACTERS).trim();
    if (text.length === 0) return;
    blocks.push({ kind, text });
  };
  for (const turn of activeFolderlessTurns(view.turns)) {
    admit("user-message", bodies.get(String(turn.userMessageRef.contentId)));
    // Admitted before the block budget is spent, not after: an abandoned
    // fragment that reached `blocks` would occupy a slot the cap below then
    // charged for, pushing one of the parent's real exchanges out of the
    // window. A child briefed with a partial reply answers from text the
    // parent never accepted, and after a retry it would see the abandoned
    // fragment and the answer side by side with nothing to tell them apart.
    // No block kind can mark text as partial, so an unfinished attempt
    // contributes nothing, and a regeneration's replaced answer contributes
    // nothing the same way; the turn's prompt is still admitted above.
    const attempt = folderlessTurnAnsweredAttempt(turn);
    if (attempt === undefined) continue;
    for (const reference of attempt.responseRefs) {
      admit("assistant-message", bodies.get(String(reference.contentId)));
    }
  }
  return blocks.slice(-MAX_AGENT_RUN_ADMITTED_CONTEXT_BLOCKS);
}

export function createAgentRunControlWorkspace(
  workspace: AgentRunWorkspaceService,
  resolveParentCheckout: (threadId: string) => ReturnType<typeof resolveAgentRunParentCheckout>,
  resolvePrepareCode: (
    parent: Parameters<typeof resolveAgentRunPrepareCode>[5],
  ) => ReturnType<typeof resolveAgentRunPrepareCode>,
): NonNullable<AgentRunControlAdmissionDependencies["workspace"]> {
  return {
    prepare: async ({ requestId, windowId, parent, code }) =>
      workspace.prepare({
        requestId,
        windowId,
        parent:
          parent.mode === THREAD_ROUTE.checkout
            ? {
                ...parent,
                ...(await resolveParentCheckout(parent.threadId)),
              }
            : parent,
        ...(code === undefined ? await resolvePrepareCode(parent) : { code: code }),
      }),
    confirm: async ({ requestId, windowId, parent, worktreeReceiptId }) =>
      workspace.confirm({
        requestId,
        windowId,
        worktreeReceiptId,
        parent:
          parent.mode === THREAD_ROUTE.checkout
            ? { ...parent, ...(await resolveParentCheckout(parent.threadId)) }
            : parent,
      }),
    admit: async ({ requestId, windowId, requested, role, parent }) =>
      workspace.admit({
        requestId,
        windowId,
        requested,
        role,
        parent:
          parent.mode === THREAD_ROUTE.checkout
            ? {
                ...parent,
                ...(await resolveParentCheckout(parent.threadId)),
              }
            : parent,
      }),
  };
}

/**
 * Whether what a thread read from outside stops it from starting or keeping a
 * helper, judged at the level the thread runs at (`parentRunsAtFullAccess`),
 * so lowering a thread from Full access gates its next delegation.
 */
function outsideContentGatesHelpers(
  persistence: PersistenceService,
  turnLevels: {
    readonly runningFolderTurnAccess: (threadId: string) => FolderThreadAccess | undefined;
    readonly codeParentActiveTurn: CodeParentActiveTurn;
    readonly resolveThreadStrict: (threadId: string) => boolean;
  },
  parentThreadId: string,
): boolean {
  return outsideContentRefusesDelegation({
    externalContentIngested: readThreadExternalContentTaint(persistence.connection, parentThreadId)
      .externalContentIngested,
    fullAccessThread: parentRunsAtFullAccess({ persistence, ...turnLevels }, parentThreadId),
    strict: turnLevels.resolveThreadStrict(parentThreadId),
  });
}

/**
 * Whether model roles route this thread's helper that names no model, read
 * at each helper start. Roles always apply where the person asked for
 * orchestration: a thread that reads as a coordinator (`isCodeCoordinator`,
 * or a folder Project's designated coordinator) and a worker, known by the
 * lineage the host recorded when a coordinator started it. A worker keeps
 * that lineage after its coordinator stops coordinating. Every other thread,
 * a text thread and one a routine started included, is a thread the person
 * starts and follows their choice in Settings.
 */
export function helpersFollowModelRoles(input: {
  readonly persistence: Pick<PersistenceService, "readThreadWithCheckout">;
  readonly folderThreadProjection: Pick<FolderThreadProjection, "read"> & {
    readonly projectConversationId?: FolderThreadProjection["projectConversationId"];
  };
  readonly workCoordinatorProjection: Pick<
    AgentRunsDependencies["workCoordinatorProjection"],
    "readDesignation"
  >;
  /** Absent until the coordinator service is wired, when no thread coordinates yet. */
  readonly isCodeCoordinator: ((threadId: string) => boolean) | undefined;
  readonly helpersOfStartedThreads: HelpersOfStartedThreads | undefined;
  readonly threadId: string;
  readonly mode: ThreadRoute;
}): boolean {
  const coordinatorSide = (): boolean => {
    try {
      switch (input.mode) {
        case THREAD_ROUTE.text:
          return false;
        case THREAD_ROUTE.folder: {
          const thread = input.folderThreadProjection.read(decodeThreadId(input.threadId));
          if (thread === undefined) return false;
          return (
            thread.coordinatorThreadId !== undefined ||
            (thread.lifecycle === "active" &&
              input.folderThreadProjection.projectConversationId?.(thread.projectId) ===
                thread.id) ||
            readsAsWorkCoordinator({
              thread,
              designation: input.workCoordinatorProjection.readDesignation(thread.projectId),
            })
          );
        }
        case THREAD_ROUTE.checkout:
          return (
            input.persistence.readThreadWithCheckout(decodeThreadId(input.threadId))
              ?.coordinatorThreadId !== undefined ||
            input.isCodeCoordinator?.(input.threadId) === true
          );
      }
    } catch {
      return false;
    }
  };
  return modelRolesRouteHelpers({
    coordinatorSide: coordinatorSide(),
    helpersOfStartedThreads: input.helpersOfStartedThreads,
  });
}

/**
 * What this thread's helper that names no model runs on, read at each helper
 * start from the host's own records: the thread's own choice while Settings
 * lets a thread choose and the thread is one the person started, and
 * otherwise what `helpersFollowModelRoles` answers. A coordinator and a
 * worker never read a choice, so one stored before a thread became a
 * coordinator stops applying.
 */
export function unnamedHelperModelOf(
  input: Parameters<typeof helpersFollowModelRoles>[0] & {
    readonly persistence: Pick<
      PersistenceService,
      "readThreadWithoutFolder" | "readThreadWithCheckout"
    >;
    readonly helperModelsPerThread: boolean | undefined;
  },
): UnnamedHelperModel {
  // With the person's choice set to the thread's model, roles apply only on
  // the coordinator side, so this reads the thread's standing alone.
  const coordinatorSide = helpersFollowModelRoles({
    ...input,
    helpersOfStartedThreads: "thread-model",
  });
  const threadChoice = () => {
    try {
      switch (input.mode) {
        case THREAD_ROUTE.text:
          return input.persistence.readThreadWithoutFolder(decodeThreadId(input.threadId))
            ?.helperModel;
        case THREAD_ROUTE.folder:
          return input.folderThreadProjection.read(decodeThreadId(input.threadId))?.helperModel;
        case THREAD_ROUTE.checkout:
          return input.persistence.readThreadWithCheckout(decodeThreadId(input.threadId))
            ?.helperModel;
      }
    } catch {
      return undefined;
    }
  };
  return unnamedHelperModel({
    coordinatorSide,
    helpersOfStartedThreads: input.helpersOfStartedThreads,
    helperModelsPerThread: input.helperModelsPerThread,
    threadChoice: coordinatorSide ? undefined : threadChoice(),
  });
}

async function resolveAgentRunParentCheckout(
  persistence: PersistenceService,
  receipts: ManagedWorktreeReceiptStore,
  setReceipts: ManagedWorktreeSetReceiptStore,
  externalLinkedWorktrees: ExternalLinkedWorktreeStore,
  codeRepository: ManagedWorktreeRepositoryPort,
  parentThreadId: string,
): Promise<{ readonly checkoutRoot: string } | Record<string, never>> {
  try {
    const thread = persistence.readThreadWithCheckout(decodeThreadId(parentThreadId));
    const project = thread === undefined ? undefined : persistence.readProject(thread.projectId);
    if (thread === undefined || project?.type !== THREAD_ROUTE.checkout) return {};
    const checkout = persistence.readCodeCheckout(thread.checkoutId);
    const context = await resolveAgentRunCodeWorkspaceContext({
      thread: {
        id: String(thread.id),
        projectId: String(thread.projectId),
        bindingRevisionId: String(thread.bindingRevisionId),
        repositoryId: String(thread.repositoryId),
        checkoutId: String(thread.checkoutId),
      },
      project,
      repositoryRoot: project.binding.canonicalRoot,
      checkout,
      loadManagedReceipt: (receiptId) => receipts.load(receiptId),
      loadManagedSetForThread: (threadId) => setReceipts.loadSetForThread(threadId),
      loadExternalLinkedWorktree: (checkoutId) => externalLinkedWorktrees.load(checkoutId),
      observeRepository: (root, signal) => codeRepository.observe(root, signal),
    });
    return context === undefined ? {} : { checkoutRoot: context.parentCheckoutRoot };
  } catch {
    return {};
  }
}

async function resolveAgentRunPrepareCode(
  persistence: PersistenceService,
  receipts: ManagedWorktreeReceiptStore,
  setReceipts: ManagedWorktreeSetReceiptStore,
  externalLinkedWorktrees: ExternalLinkedWorktreeStore,
  codeRepository: ManagedWorktreeRepositoryPort,
  parent: { readonly mode: string; readonly threadId: string },
): Promise<
  | { readonly code: NonNullable<Awaited<ReturnType<typeof resolveAgentRunCodeWorkspaceContext>>> }
  | Record<string, never>
> {
  if (parent.mode !== THREAD_ROUTE.checkout) return {};
  try {
    const thread = persistence.readThreadWithCheckout(decodeThreadId(parent.threadId));
    const project = thread === undefined ? undefined : persistence.readProject(thread.projectId);
    if (thread === undefined || project?.type !== THREAD_ROUTE.checkout) return {};
    const checkout = persistence.readCodeCheckout(thread.checkoutId);
    const resolved = await resolveAgentRunCodeWorkspaceContext({
      thread: {
        id: String(thread.id),
        projectId: String(thread.projectId),
        bindingRevisionId: String(thread.bindingRevisionId),
        repositoryId: String(thread.repositoryId),
        checkoutId: String(thread.checkoutId),
      },
      project,
      repositoryRoot: project.binding.canonicalRoot,
      checkout,
      loadManagedReceipt: (receiptId) => receipts.load(receiptId),
      loadManagedSetForThread: (threadId) => setReceipts.loadSetForThread(threadId),
      loadExternalLinkedWorktree: (checkoutId) => externalLinkedWorktrees.load(checkoutId),
      observeRepository: (root, signal) => codeRepository.observe(root, signal),
    });
    return resolved === undefined ? {} : { code: resolved };
  } catch {
    return {};
  }
}

/** What a managed child's session is offering tools for. */
export type AgentRunChildToolsInput = Parameters<
  NonNullable<AgentRunSessionRuntimeOptions["appManagedTools"]>
>[0];

export type AgentRunsDependencies = Pick<ServerStart, "options" | "persistence"> &
  Pick<
    AuthorityWiring,
    | "agentRunParentAuthority"
    | "agentRunPersistence"
    | "agentRunRequestOwner"
    | "isPairedDeviceScope"
    | "isRestrictedDeviceScope"
    | "codeParentActiveTurn"
    | "codeSessionAuthority"
    | "liveTurns"
    | "modelRoleNamesSlot"
    | "onAgentRunExecutionAccepted"
    | "personMemoryAccess"
    | "toolEffectLedger"
    | "windowAuthorityStore"
  > &
  Pick<
    HarnessStateWiring,
    | "agentRunInteractions"
    | "nativeHarnessApprovals"
    | "nativeHarnessQuestions"
    | "nativeHarnessSessions"
    | "onHarnessQuestionSettled"
    | "shieldHolder"
  > &
  Pick<
    FoundationsWiring,
    | "readWindowReach"
    | "codeRepository"
    | "externalLinkedWorktrees"
    | "hostDrain"
    | "readResourceMemory"
    | "codeBoardEventStore"
    | "isProjectPolicyTargetAllowed"
    | "threadModelRule"
    | "providerRuntimeRegistry"
    | "selectCheckoutConversation"
    | "workCoordinatorProjection"
    | "folderThreadProjection"
    | "folderTurnProjection"
    | "resolveThreadStrict"
  > & {
    /** Each thread's durable folder for its runtime's own scratch. */
    readonly threadRuntimeScratch: ThreadRuntimeScratch;
    /** Wired by wireProviders; read only after startup. */
    readonly configuredDriverOptions: () => ConfiguredProviderDriverOptions;
    /** Available once the integration ports are wired, before any child starts. */
    readonly projectGithubAccounts: () => Pick<ProjectGithubAccounts, "launch">;
    /** The level a folder thread's running turn holds; wired later, read per call. */
    readonly runningFolderTurnAccess: (threadId: string) => FolderThreadAccess | undefined;
    /** Whether that turn started with the kept sandbox; wired later, read per call. */
    readonly runningFolderTurnSandbox: (threadId: string) => boolean | undefined;
    /** Emits a live work-list refresh when a subagent's wait state changes without journaling. */
    readonly onAgentRunWaitStateChanged?: () => void;
    /** The host's own keep-awake hold; absent when the desktop app owns the host. */
    readonly hostKeepAwakeStatus?: () => HostKeepAwakeStatus;
  };

/**
 * How a folderless or folder turn asks its person through the host's card on the
 * thread. Each kind of ask names its own class, since starting a marked
 * thread's helper and letting the agent answer a helper's question are
 * different things to allow, and each allows one thing, so no remembered
 * class may answer it.
 */
export function agentsHostAsks(
  approvals: Pick<NativeHarnessApprovalStore, "ask">,
  card: {
    readonly threadId: string;
    readonly mode: ThreadRoute;
    readonly projectId?: ProjectId;
    readonly lead: NativeHarnessSlotCandidate;
  },
): Readonly<
  Record<
    "delegate" | "answer",
    (
      summary: string,
      signal?: AbortSignal,
    ) => Promise<"approved" | "denied" | "cancelled" | "expired">
  >
> {
  const askAs =
    (approvalClass: "agents.delegate" | "agents.answer") =>
    async (summary: string, signal?: AbortSignal) => {
      const outcome = await approvals.ask({
        threadId: card.threadId,
        mode: card.mode,
        ...(card.projectId === undefined ? {} : { projectId: card.projectId }),
        lead: card.lead,
        toolName: "provider-action",
        summary,
        approvalClass,
        singleUse: true,
        signal,
      });
      return outcome === "too-many-waiting" ? ("denied" as const) : outcome;
    };
  return { delegate: askAs("agents.delegate"), answer: askAs("agents.answer") };
}

export function wireAgentRuns(deps: AgentRunsDependencies) {
  const inputSource = conversationInputSource(deps.persistence, deps.folderThreadProjection);
  const {
    readWindowReach,
    hostDrain,
    resolveThreadStrict,
    agentRunInteractions,
    agentRunPersistence,
    agentRunParentAuthority,
    agentRunRequestOwner,
    codeBoardEventStore,
    codeParentActiveTurn,
    codeSessionAuthority,
    configuredDriverOptions,
    isPairedDeviceScope,
    isProjectPolicyTargetAllowed,
    isRestrictedDeviceScope,
    liveTurns,
    nativeHarnessApprovals,
    nativeHarnessQuestions,
    nativeHarnessSessions,
    onAgentRunExecutionAccepted,
    onHarnessQuestionSettled,
    options,
    persistence,
    personMemoryAccess,
    providerRuntimeRegistry,
    selectCheckoutConversation,
    runningFolderTurnAccess,
    runningFolderTurnSandbox,
    windowAuthorityStore,
    folderThreadProjection,
    folderTurnProjection,
  } = deps;

  // The agent's own approval is the same wait a question is: the thread cannot
  // go on until a person decides, so every mode's sidebar, board, and Needs you
  // read treats it as parked on the person. Read per request, long after boot.
  const threadAwaitsHarnessApproval = (threadId: string): boolean =>
    awaitsLeadApproval(
      {
        approvals: nativeHarnessApprovals,
        sessions: nativeHarnessSessions,
      },
      threadId,
    );
  const readThreadHarnessPendingApproval = (
    threadId: string,
  ):
    | {
        readonly approvalId: string;
        readonly requestedAt: string;
        readonly summary: string;
      }
    | undefined => {
    const pending = leadApprovalFor(
      {
        approvals: nativeHarnessApprovals,
        sessions: nativeHarnessSessions,
      },
      threadId,
    );
    if (pending === undefined) return undefined;
    const summary = nativeHarnessApprovalLine(pending.approval);
    return {
      approvalId: String(pending.approval.id),
      requestedAt: pending.approval.askedAt,
      summary,
    };
  };
  // Follow-up suggestions ride the same per-turn hooks as the harness, but
  // on every provider: any model can end a reply with the block, and the
  // chips it becomes are the thread's, not the harness session's.
  const threadFollowUpSuggestions = new ThreadFollowUpSuggestionStore({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString(),
  });
  // Every turn on every provider, so its usage and speed outlive the host.
  const turnMetrics = new TurnMetricsStore({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString(),
  });
  const sideTasks = new SideTaskStore({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString(),
  });
  // What every side-task child owes its offering thread, rebuilt from the
  // journal so a restart loses no report.
  const sideTaskReports = new SideTaskReportStore({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString(),
  });
  // The work a thread started that is not done. Every mode's settle asks it;
  // the thread services and the report delivery it reads are built after this
  // wiring, so they bind their side here.
  const threadUnfinishedWorkHost: {
    childStanding?: ThreadUnfinishedWorkPorts["childStanding"];
    reportsHeld?: ThreadUnfinishedWorkPorts["reportsHeld"];
  } = {};
  const hostStartedAt = new Date().toISOString();
  const threadUnfinishedWork = createThreadUnfinishedWork({
    sideTasks,
    reports: sideTaskReports,
    childStanding: (child) => threadUnfinishedWorkHost.childStanding?.(child) ?? "quiet",
    reportsHeld: (parentThreadId) =>
      threadUnfinishedWorkHost.reportsHeld?.(parentThreadId) ?? false,
    runningChildRun: (parentThreadId) => {
      const managed = runningManagedRunName(
        sideTasks,
        persistence.agentRunProjection.parentSummary(decodeAgentRunParentThreadId(parentThreadId)),
      );
      if (managed !== undefined) return managed;
      // Octant-managed helpers live apart from the provider's own child
      // events, which only a checkout thread's history keeps. The whole history:
      // its summary drops the ends of turns a later completion supersedes.
      const history = codeBoardEventStore.historyForThread(decodeThreadId(parentThreadId));
      return history.status === "ok"
        ? runningProviderChild(history.frames, hostStartedAt)
        : undefined;
    },
  });
  const finishedReceipts = new ThreadFinishedReceiptStore({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString(),
  });
  const agentRunSettingsStore = new AgentRunSettingsStore({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString(),
  });
  const hostResourceBudget = new HostResourceBudget({
    readMemory: deps.readResourceMemory,
    policy: () => agentRunSettingsStore.current().resourcePolicy ?? DEFAULT_HOST_RESOURCE_POLICY,
  });
  // Managed worktree receipts are required to admit Code children with a
  // verified isolated sandbox. Constructed early so AgentRun routes
  // can resolve receipt ids before the broader Code service graph starts.
  const managedWorktreeReceipts = new ManagedWorktreeReceiptStore({
    dataDirectory: persistence.dataDirectory,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
  });
  const managedWorktreeSetReceipts = new ManagedWorktreeSetReceiptStore({
    dataDirectory: persistence.dataDirectory,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
  });
  const agentRunWorkspaceReceipts = new AgentRunWorkspaceReceiptStore({
    dataDirectory: persistence.dataDirectory,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
  });
  const agentRunChildWorktree: {
    current: ReturnType<typeof createAgentRunChildWorktreePort> | undefined;
  } = {
    current: undefined,
  };
  const agentRunWorkspace = new AgentRunWorkspaceService({
    receipts: agentRunWorkspaceReceipts,
    childWorktree: {
      prepare: (input) =>
        agentRunChildWorktree.current?.prepare(input) ??
        Promise.resolve({ status: "refused", reason: "unavailable" }),
      confirm: (input) =>
        agentRunChildWorktree.current?.confirm(input) ??
        Promise.resolve({ status: "refused", reason: "unavailable" }),
    },
  });
  const capacityScheduler = makeProviderCapacityScheduler({
    now: () => Date.now(),
    random: Math.random,
    maxRetryJitterMs: 250,
    ambiguousReservationTtlMs: 60_000,
    // The usage reading's own schedule: a fact with no reset time holds only
    // until the next reading would have arrived, one interval plus its timeout
    // after the scheduler received it.
    nextReadingDueMs: PROVIDER_USAGE_READING_INTERVAL_MS + PROVIDER_USAGE_READING_TIMEOUT_MS,
  });
  const spendCeilingHolder: { service?: SpendCeilingService } = {};
  // The coordinator service is built with the Code runtime, after this wiring.
  // Until it is, the graph read refuses as it does for a thread that is not a
  // coordinator.
  const coordinatorWorkersHolder: {
    read?: NonNullable<AgentRunRouteDependencies["coordinatorWorkers"]>;
    /** Whether a window that holds the coordinator may read facts about this worker of its. */
    readableBy?: (
      coordinatorThreadId: string,
      workerThreadId: string,
      windowId: WindowId,
    ) => boolean;
    /** What joins two threads as coordinator and worker now, for messages between them. */
    reach?: (callerId: string, targetId: string) => CoordinatorReach | undefined;
    /** Whether an origin holds the scope now: a device's does while it stays paired at Full. */
    scopeOriginStands?: (origin: CoordinatorScopeOrigin) => boolean;
    /** Whether a thread is a coordinator; set with the service, read when a helper's tools are composed. */
    isCoordinator?: (threadId: string) => boolean;
    /**
     * The roles a coordinator chose its own models for, as they are in force
     * for a thread: a coordinator's own, or those of the coordinator that
     * started a worker. Set with the service, read at each helper's route.
     */
    modelRolesInForce?: (
      threadId: string,
    ) => Parameters<NativeHarnessRouter["resolve"]>[0]["coordinator"];
  } = {};
  // Result delivery is built after every mode's thread service; until it is,
  // no result is known to be held.
  const agentResultHolds: { read?: (run: AgentRun) => string | undefined } = {};
  // Read per call: the service is built after this wiring, before any child runs.
  const spendService = (): SpendCeilingService => {
    const service = spendCeilingHolder.service;
    if (service === undefined) throw new Error("The spend ceiling service is not wired yet.");
    return service;
  };
  const spendCeiling = {
    admit: ((request: Parameters<SpendCeilingService["admit"]>[0]) =>
      spendService().admit(request)) as SpendCeilingService["admit"],
    settle: ((input: Parameters<SpendCeilingService["settle"]>[0]) =>
      spendService().settle(input)) as SpendCeilingService["settle"],
    abandon: ((input: Parameters<SpendCeilingService["abandon"]>[0]) =>
      spendService().abandon(input)) as SpendCeilingService["abandon"],
    snapshot: ((input: Parameters<SpendCeilingService["snapshot"]>[0]) =>
      spendService().snapshot(input)) as SpendCeilingService["snapshot"],
    // A summary a runtime's driver prepared ahead of time on a second process
    // is the thread's spend, recorded where its ceilings read committed spend.
    recordBackgroundSummaryUsage: backgroundSummaryUsageRecorder({
      connection: persistence.connection,
      journal: persistence.journal,
      clock: () => new Date().toISOString(),
      uuid: randomUUID,
    }),
  };
  const agentRunSessionStore = new AgentRunSessionStore({
    connection: persistence.connection,
    getById: (runId) => agentRunPersistence.getById(runId),
  });
  const agentRunLiveConversations = new AgentRunLiveConversationStore({
    persistence: agentRunSessionStore.conversations,
    persistThrottleMs: 500,
  });
  const externalContentIngestionStore = new ExternalContentIngestionStore({
    journal: persistence.journal,
    connection: persistence.connection,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
  });
  const sideTaskReportAdmission: SideTaskReportAdmission = {
    reportsForParent: (parentThreadId) => sideTaskReports.reportsForParent(parentThreadId),
    recordIngestion: (parentThreadId, reports) =>
      recordSideTaskReportIngestion(
        (input) => externalContentIngestionStore.record(input),
        parentThreadId,
        reports,
        randomUUID,
      ),
  };
  const threadStandingAnswers = new ThreadStandingAnswerStore({
    journal: persistence.journal,
    connection: persistence.connection,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
  });
  const runtimeOutsideContentMarks = new RuntimeOutsideContentMarks((input) =>
    externalContentIngestionStore.record(input),
  );
  // Areas built after this one add tools to a managed child's session (the
  // native harness, then Canvas), the way they add tools to a text thread, so
  // agent runs never hold the service behind them.
  const childToolContributors: Array<
    (input: AgentRunChildToolsInput) => AppManagedToolSet | undefined
  > = [];
  const contributeChildTools = (
    contributor: (input: AgentRunChildToolsInput) => AppManagedToolSet | undefined,
  ): void => {
    childToolContributors.push(contributor);
  };
  contributeChildTools(({ run, authority, ownerWindowId }) => {
    if (!authority.tools) return undefined;
    const target = effectiveAgentRunExecutionTarget(run.routingReceipt);
    const observed = providerRuntimeRegistry.observedState(target.providerInstanceId);
    if (
      browserToolTransport(observed, String(target.modelId), {
        executionPolicy: authority.executionPolicy,
        // A child's session launches with its parent thread's Strict value.
        strict: resolveThreadStrict(String(run.parentThreadId)),
      }) !== true
    ) {
      return undefined;
    }
    const lead = readAgentRunLeadPersonMemoryScope(
      persistence,
      run,
      ownerWindowId ?? agentRunRequestOwner(run),
    );
    return lead === undefined
      ? undefined
      : personMemoryAccess.childToolsFor(lead, authority, () => {
          // Live tool execution reads only the current execution-owner binding
          // (bound synchronously when start/retry/resume is accepted) and never
          // falls back to the captured `ownerWindowId`, so revoking the window
          // immediately refuses subsequent searches on an active child.
          const owner = agentRunRequestOwner(run);
          if (owner === undefined) return undefined;
          try {
            return decodeWindowId(owner);
          } catch {
            return undefined;
          }
        });
  });
  // A child is offered a thread's tool only as itself: the host below reads
  // the child's own run and the parent's grant, window and tools on each call,
  // and every area that contributes an inherited tool builds it from that.
  const parentToolFacts = (
    id: string,
    mode: ThreadRoute,
    forComposer = false,
  ): ReturnType<Parameters<typeof createAgentRunChildToolHosts>[0]["parent"]> => {
    try {
      const carries = (
        thread: { readonly providerInstanceId: ProviderInstanceId; readonly modelId: unknown },
        level?: AppToolThreadLevel,
      ) =>
        browserToolTransport(
          providerRuntimeRegistry.observedState(thread.providerInstanceId),
          String(thread.modelId),
          level,
        ) === true;
      switch (mode) {
        case THREAD_ROUTE.text: {
          const thread = readToolEnabledThreadWithoutFolder(persistence, decodeThreadId(id));
          return thread?.lifecycle === "active"
            ? { toolConstraints: [], inPlan: false, carriesTools: carries(thread) }
            : undefined;
        }
        case THREAD_ROUTE.folder: {
          const thread = folderThreadProjection.read(decodeThreadId(id));
          if (thread?.lifecycle !== "active") return undefined;
          const strict = resolveThreadStrict(id);
          // Before a turn starts its live grant has no running level to
          // clamp to. A Strict coordinator's own next turn runs in Plan.
          const coordinatorPlan =
            forComposer &&
            strict &&
            ((thread.coordinatorThreadId === undefined &&
              folderThreadProjection.projectConversationId(thread.projectId) === thread.id) ||
              readsAsWorkCoordinator({
                thread,
                designation: deps.workCoordinatorProjection.readDesignation(thread.projectId),
              }));
          return {
            toolConstraints: [],
            inPlan: coordinatorPlan || (runningFolderTurnAccess(id) ?? thread.access) === "plan",
            // The level the lead's own gate judges, Strict included.
            carriesTools: carries(
              thread,
              appToolLevelForThread(
                persistence,
                coordinatorPlan ? { ...thread, access: "plan" } : thread,
                strict,
              ),
            ),
          };
        }
        case THREAD_ROUTE.checkout: {
          const thread = persistence.readThreadWithCheckout(decodeThreadId(id));
          if (thread?.lifecycle !== "active") return undefined;
          const strict = resolveThreadStrict(id);
          if (forComposer && strict && process.platform === "win32") return undefined;
          const coordinatorPlan =
            forComposer && strict && coordinatorWorkersHolder.isCoordinator?.(id) === true;
          return {
            toolConstraints: thread.toolConstraints ?? [],
            inPlan: coordinatorPlan || codeParentActiveTurn(thread).executionPolicy === "plan",
            // The level the lead's own gate judges, Strict included.
            carriesTools: carries(
              thread,
              appToolLevelForThread(
                persistence,
                coordinatorPlan ? { ...thread, executionPolicy: "plan" } : thread,
                strict,
              ),
            ),
          };
        }
      }
    } catch {
      return undefined;
    }
  };
  const childToolHost = createAgentRunChildToolHosts({
    isCurrent: (run) => agentRunInteractions.isCurrent(run),
    carriesTools: ({ providerInstanceId, modelId, executionPolicy }) =>
      browserToolTransport(
        providerRuntimeRegistry.observedState(providerInstanceId),
        String(modelId),
        { executionPolicy },
      ) === true,
    parent: (run) => parentToolFacts(String(run.parentThreadId), run.routingReceipt.mode),
    window: (run) => {
      const owner = agentRunRequestOwner(run);
      return owner === undefined ? undefined : decodeWindowId(owner);
    },
    // The question the parent's own turn asks (Work: `workPersonTurn`; Code:
    // `personTurn || coordinatorOwnTurn`), asked of its parent thread.
    parentReadsHub: (run, windowId) => {
      if (isRestrictedDeviceScope(windowId)) return false;
      const parentId = String(run.parentThreadId);
      // A coordinator's own turn reads linked computers on the routine's scope too,
      // so only the person branch leaves that scope out.
      const person =
        !isRoutineHostScope(windowId) &&
        (isPairedDeviceScope(windowId) ||
          windowAuthorityStore.listWindowIds().some((id) => String(id) === String(windowId)));
      const underRoutine = persistence.automationProjection
        .listDefinitions()
        .some(
          (definition) =>
            String(persistence.automationProjection.activeRun(definition.id)?.threadId ?? "") ===
            parentId,
        );
      switch (run.routingReceipt.mode) {
        case THREAD_ROUTE.folder:
          return person && !underRoutine;
        case THREAD_ROUTE.checkout:
          return (
            person || (coordinatorWorkersHolder.isCoordinator?.(parentId) === true && !underRoutine)
          );
        case THREAD_ROUTE.text:
          return false;
      }
    },
    windowCanAnswer: (windowId) =>
      !isRoutineHostScope(windowId) &&
      (deps.isPairedDeviceScope(windowId)
        ? !deps.isRestrictedDeviceScope(windowId)
        : windowAuthorityStore.listWindowIds().some((id) => String(id) === String(windowId))),
    approvals: (run) => agentRunInteractions.toolsFor(run),
    toolAllowed: isToolAllowedByAllowlist,
  });
  const childResources = new AgentRunChildResources();
  const childCheckoutThreads = new AgentRunChildCheckoutThreads({
    readThread: (id) => persistence.readThreadWithCheckout(id),
    readCheckout: (id) => persistence.readCodeCheckout(id),
    fileId: stableCodeFileId,
    verifiedHead: async (host, parent) => {
      const workspace = host.run.workspaceReceipt;
      const project = persistence.readProject(parent.projectId);
      if (
        workspace.kind !== THREAD_WORKSPACE.checkout ||
        project?.type !== THREAD_ROUTE.checkout ||
        project.lifecycle !== "active" ||
        project.binding.canonicalRoot !== workspace.checkoutRoot ||
        String(project.bindingHistory.at(-1)?.revisionId) !== String(parent.bindingRevisionId)
      )
        return undefined;
      return await agentRunChildWorktree.current?.ownedHead({
        requestId: String(host.run.requestId),
        parentThreadId: host.parentThreadId,
        repositoryId: String(parent.repositoryId),
        repositoryRoot: workspace.checkoutRoot,
        worktreeRoot: workspace.worktreeRoot,
        signal: new AbortController().signal,
      });
    },
  });
  const boundCheckoutProject = (run: AgentRun) => {
    const workspace = run.workspaceReceipt;
    if (workspace.kind !== THREAD_WORKSPACE.checkout) return undefined;
    const thread = persistence.readThreadWithCheckout(decodeThreadId(String(run.parentThreadId)));
    const project = thread && persistence.readProject(thread.projectId);
    if (
      thread?.lifecycle !== "active" ||
      project?.type !== THREAD_ROUTE.checkout ||
      project.lifecycle !== "active" ||
      String(project.id) !== String(workspace.projectId) ||
      project.binding.canonicalRoot !== workspace.checkoutRoot ||
      String(project.bindingHistory.at(-1)?.revisionId) !== String(thread.bindingRevisionId)
    )
      return undefined;
    return project;
  };
  // Managed subagent execution. A managed child runs as an in-process
  // provider session, not a spawned process, so authority is re-derived from
  // the run rather than inherited from the parent thread at execution time.
  const agentRunSessionSupervisor = new AgentRunSessionSupervisor({
    port: createAgentRunSessionRuntime({
      githubLaunch: (run) =>
        projectGithubLaunch(() => {
          const project = boundCheckoutProject(run);
          if (
            !project ||
            (run.routingReceipt.projectId !== undefined &&
              String(project.id) !== String(run.routingReceipt.projectId))
          )
            throw new ProjectGithubLoginUnavailable();
          return project.githubProfile;
        }, deps.projectGithubAccounts()),
      githubProviderChannels: (kind) => configuredDriverOptions().providerOwnChannels?.(kind),
      // A helper's session is as Strict as its parent thread: outside Strict
      // it runs as that thread's own provider does.
      strict: (run) => resolveThreadStrict(String(run.parentThreadId)),
      // A child's provider asks a secret question only while its parent
      // thread is outside Strict, the same parent Strict every child policy
      // reads; the answer reaches the child in memory and is kept nowhere.
      asksSecretQuestions: (run) => !resolveThreadStrict(String(run.parentThreadId)),
      // A run keeps one record under its own id, with its parent thread as
      // the thread a purge finds it by. Whatever an earlier execution left
      // open was read by the restart that cut it off, so it is closed here.
      toolEffects: (run) => {
        const record = { threadId: String(run.parentThreadId), turnId: String(run.id) };
        deps.toolEffectLedger.supersede(record);
        return deps.toolEffectLedger.forTurn(record);
      },
      workingTimeLimitMs: (run) => {
        const minutes = agentRunWorkingTimeLimitMinutes(agentRunSettingsStore.current(), {
          threadAtFullAccess: agentRunParentThreadAtFullAccess(persistence, run),
          strict: resolveThreadStrict(String(run.parentThreadId)),
        });
        return minutes === "none" ? "none" : minutes * 60_000;
      },
      reviewCapture: createAgentRunReviewCapture(),
      outsideContentMarks: runtimeOutsideContentMarks,
      canCaptureReview: (run) => {
        const thread = persistence.readThreadWithCheckout(
          decodeThreadId(String(run.parentThreadId)),
        );
        return thread?.lifecycle === "active" && thread.executionPolicy !== "plan";
      },
      capacityScheduler,
      spendCeiling,
      recordUsage: (input) =>
        recordAgentRunTurnUsage(
          {
            connection: persistence.connection,
            journal: persistence.journal,
            clock: () => new Date().toISOString(),
            uuid: randomUUID,
          },
          {
            runId: input.run.id,
            providerInstanceId: input.providerInstanceId,
            modelId: input.modelId,
            ...(input.usage === undefined ? {} : { usage: input.usage }),
          },
        ),
      sessionStore: agentRunSessionStore.sessions,
      repositoryInstructions: createRepositoryInstructionsReader({
        modelsOf: (instanceId) => providerRuntimeRegistry.observedState(instanceId)?.models,
      }),
      verifyCodeWorkspace: async ({ run, signal }) => {
        const workspace = run.workspaceReceipt;
        const refused = {
          status: "refused",
          reason: "The agent’s managed workspace is unavailable or its parent’s folder changed.",
        } as const;
        if (
          workspace.kind !== THREAD_WORKSPACE.checkout ||
          agentRunChildWorktree.current === undefined
        )
          return refused;
        if (!boundCheckoutProject(run)) return refused;
        const { code } = await resolveAgentRunPrepareCode(
          persistence,
          managedWorktreeReceipts,
          managedWorktreeSetReceipts,
          deps.externalLinkedWorktrees,
          deps.codeRepository,
          {
            mode: THREAD_ROUTE.checkout,
            threadId: String(run.parentThreadId),
          },
        );
        if (code === undefined) return refused;
        const preparationAuthority = clampAgentRunSessionAuthority(run);
        return agentRunChildWorktree.current.verifyExecution({
          requestId: String(run.requestId),
          parentThreadId: String(run.parentThreadId),
          repositoryId: code.repositoryId,
          repositoryRoot: code.repositoryRoot,
          parentCheckoutRoot: code.parentCheckoutRoot,
          worktreeRoot: workspace.worktreeRoot,
          executionPolicy: preparationAuthority.executionPolicy,
          commandAccess: preparationAuthority.shell && preparationAuthority.filesystem,
          networkAllowed: preparationAuthority.network,
          signal,
        });
      },
      resolveModelOptionValues: (run) => {
        const target = effectiveAgentRunExecutionTarget(run.routingReceipt);
        const storedOptions = run.routingReceipt.modelOptionValues;
        const reasoning = run.routingReceipt.rawReasoning;
        if (reasoning === undefined && storedOptions === undefined) return undefined;
        const model = providerRuntimeRegistry
          .observedState(target.providerInstanceId)
          ?.models.find((model) => String(model.id) === String(target.modelId));
        if (model === undefined) return undefined;
        const resolved = resolveOrchestrationModelOptionValues({
          declaredOptions: model.options,
          modelId: String(target.modelId),
          reasoning,
          options: storedOptions,
        });
        if (!resolved.ok || resolved.modelOptionValues === undefined) return undefined;
        return Object.keys(resolved.modelOptionValues).length > 0
          ? resolved.modelOptionValues
          : undefined;
      },
      supportsResume: (providerInstanceId) =>
        providerRuntimeRegistry.observedState(providerInstanceId)?.capabilities.resume ===
        "supported",
      appManagedTools: (input) => {
        const contributed = childToolContributors.map((contribute) => contribute(input));
        if (contributed.every((set) => set === undefined)) return undefined;
        return combineAppManagedToolSets(...contributed);
      },
      appManagedToolTransport: ({ providerInstanceId, modelId, executionPolicy }) => {
        const observed = providerRuntimeRegistry.observedState(providerInstanceId);
        const supported =
          browserToolTransport(observed, String(modelId), { executionPolicy }) === true;
        if (supported) return "supported" as const;
        return observed === undefined ? ("unavailable" as const) : ("unsupported" as const);
      },
      interactions: {
        approve: (input) => agentRunInteractions.approve(input),
        askUser: (input) => agentRunInteractions.askUser(input),
        keepsAnswers: (run) => agentRunInteractions.keepsAnswers(run),
      },
      // A Work or Code child answers to the Project its workspace recorded; a
      // missing or retyped Project fails closed rather than lifting the policy.
      isTargetAllowedByProjectPolicy: ({ run, providerInstanceId, modelId }) => {
        if (run.workspaceReceipt.kind === THREAD_WORKSPACE.text) return true;
        const project = persistence.readProject(run.workspaceReceipt.projectId);
        if (project?.type !== run.workspaceReceipt.mode) return false;
        return (
          isProjectPolicyTargetAllowed(project, providerInstanceId, modelId) &&
          deps.threadModelRule(String(run.parentThreadId), { providerInstanceId, modelId }) ===
            undefined
        );
      },
      helperRunRefusal: (providerInstanceId) => {
        const instance = persistence.readProviderInstance(providerInstanceId);
        return harnessOffRefusal(persistence, instance) ?? helperRunRefusalOf(instance);
      },
      reviewerRefusal: (run) =>
        agentRunReviewerUnavailable(
          run,
          (target) =>
            deps.shieldHolder.port?.reviewsAsAuto?.(String(run.parentThreadId), target) === true,
        )
          ? REVIEWER_UNAVAILABLE_MESSAGE
          : undefined,
      // `configuredDriverOptions` is declared later in this scope; the closure
      // only runs when a child starts, long after boot, so the reference is safe.
      resolveDriver: (providerInstanceId, run) => {
        const instance = persistence.readProviderInstance(providerInstanceId);
        if (instance === undefined || !instance.enabled) return undefined;
        try {
          return makeConfiguredProviderDriver(instance, {
            ...configuredDriverOptions(),
            ...(instance.driverKind === "claude"
              ? {
                  claudeResumeIdentityPort: createAgentRunClaudeResumeIdentityPort({
                    run,
                    store: agentRunSessionStore,
                    isProviderAvailable: (id) => {
                      const current = persistence.readProviderInstance(id);
                      return current?.enabled === true && current.driverKind === "claude";
                    },
                  }),
                }
              : {}),
          });
        } catch {
          return undefined;
        }
      },
      // The admitted selection is resolved from the run's own journaled
      // admission and the store that holds the blocks it named. An unknown
      // run, a mismatched snapshot id, or blocks purged with a deleted parent
      // thread fails the start closed instead of executing under a selection
      // nobody admitted.
      context: createRecordedAgentRunContextSnapshotPort({
        getById: (childRunId) => agentRunPersistence.getById(childRunId),
        readAdmittedContext: (input) => readAgentRunAdmittedContext(persistence.connection, input),
        readAdmittedInputs: (input) => readAgentRunAdmittedInputs(persistence.connection, input),
        readResultText: (dependencyId) => agentRunPersistence.resultText(dependencyId),
      }),
      personMemoryBlock: (run, ownerWindowId) => {
        const lead = readAgentRunLeadPersonMemoryScope(
          persistence,
          run,
          ownerWindowId ?? agentRunRequestOwner(run),
        );
        return lead === undefined ? undefined : personMemoryAccess.childBlockFor(lead);
      },
      prepareInputs: async ({ run, manifest, signal }) => {
        const target = effectiveAgentRunExecutionTarget(run.routingReceipt);
        const observed = providerRuntimeRegistry.observedState(target.providerInstanceId);
        const prepared = await prepareConversationInputs({
          purpose: "child-delegation",
          sourceMetadataUnavailable: manifest.sourceMetadataUnavailable === true,
          inputs: manifest.items.map((item) => item.input),
          policy: run.routingReceipt.contextInputPolicy ?? "preserve",
          supports: (mediaType) =>
            supportsConversationInput(observed, String(target.modelId), mediaType),
          current: () =>
            !signal.aborted &&
            (run.routingReceipt.contextInputPolicy === "text-only" ||
              manifest.items.every((item) => inputSource.current(item.input))),
          read: inputSource.read,
        });
        return prepared.status === "ready" ? prepared.attachments : undefined;
      },
      inputsCurrent: (manifest) =>
        manifest.items.every(
          (item) => item.status === "omitted" || inputSource.current(item.input),
        ),
      uuid: randomUUID,
      runtimeScratch: (run) =>
        deps.threadRuntimeScratch.forLaunch({
          mode: run.routingReceipt.mode,
          threadId: String(run.parentThreadId),
        }),
      scratchRoot: (run) => {
        const root = join(persistence.dataDirectory, "agent-run-scratch", String(run.id));
        mkdirSync(root, { recursive: true, mode: 0o700 });
        return root;
      },
      // Starting a child observes no provider limits of its own, so it never
      // replaces limits an ordinary turn observed on the shared scheduler. A
      // known wait therefore applies to the child as it does to any other
      // work, and unrelated turns keep the real limits.
      serviceLimits: makeUnobservedProviderCapacityFacts({
        scheduler: capacityScheduler,
        now: () => new Date().toISOString() as UtcTimestamp,
      }),
      // `agentRunOrchestration` is declared below; this closure runs only
      // once a child's session has started.
      onSessionRunning: ({ runId }) => void agentRunOrchestration.onSessionRunning(runId),
      onSessionStarted: ({ runId, resumed, workingTimeLimitMs }) => {
        agentRunLiveConversations.begin(runId, { resume: resumed });
        agentRunLiveConversations.appendStatus(
          runId,
          workingTimeLimitMs === "none"
            ? "Working-time limit: none for this attempt, because its thread has Full access and No time limit at Full access is on in Settings › Orchestration. It runs until it finishes or is cancelled."
            : `Working-time limit: ${workingTimeLimitMs / 60_000} minutes for this attempt. Waiting for your approval or answer does not count. Retry and Resume start a fresh window.`,
          decodeUtcTimestamp(new Date().toISOString()),
        );
      },
      onUserMessage: ({ runId, kind, text, occurredAt }) =>
        agentRunLiveConversations.appendStatus(runId, `${kind}: ${text}`, occurredAt),
      onChildActivity: ({ run, event }) =>
        agentRunLiveConversations.appendChildActivity(run.id, event, run.generation ?? 1),
      onTextDelta: ({ runId, text, occurredAt }) =>
        agentRunLiveConversations.appendText(runId, text, occurredAt),
      onToolActivity: ({ run, tool, occurredAt }) =>
        agentRunLiveConversations.appendTool(run.id, tool, occurredAt, run.generation ?? 1),
      onSessionSettled: ({ runId, outcome }) => {
        if (outcome.kind === "completed") {
          agentRunLiveConversations.complete(runId);
        } else {
          agentRunLiveConversations.markStale(
            runId,
            outcome.kind === "failed"
              ? outcome.failure.message
              : "This agent stopped before its whole conversation was saved.",
          );
        }
      },
    }),
    // A settled managed session is the only signal that a child finished, so
    // orchestration records its terminal state durably. `agentRunOrchestration`
    // is declared below; this closure runs only when a child settles.
    onSessionSettled: (settled) => agentRunOrchestration.onSessionSettled(settled),
    persistedActiveRunIds: () =>
      [...agentRunPersistence.snapshot().values()]
        .filter((run) => run.lifecycleStatus === "starting" || run.lifecycleStatus === "running")
        .map((run) => run.id),
  });
  const agentRunProcessSupervisor = options.agentRunProcessSupervisor ?? agentRunSessionSupervisor;
  const retryResourceWaiters = () => agentRunOrchestration.retryResourceWaiters();
  const parentPaused = (id: string) => {
    const status = nativeHarnessSessions.read(id)?.session.status;
    return (
      status === "paused-by-user" ||
      status === "paused-by-advisor" ||
      status === "recovery-required"
    );
  };
  const agentRunOrchestration = new AgentRunOrchestrationService({
    persistence: agentRunPersistence,
    capacity: createInMemoryCapacityPort(
      () => {
        const configured = effectiveAgentRunConcurrency(agentRunSettingsStore.current());
        const available = hostResourceBudget.snapshot().agents;
        return {
          perThread: Math.min(configured.perThread, available),
          onHost: Math.min(configured.onHost, available),
        };
      },
      () => hostResourceBudget.recheck(retryResourceWaiters),
    ),
    worktree: {
      isVerifiedIsolation: (workspace) =>
        workspace.verified && workspace.worktreeRoot !== workspace.checkoutRoot,
      isParentCheckout: (workspace) => workspace.worktreeRoot === workspace.checkoutRoot,
    },
    workBinding: {
      isCurrent: (workspace) => {
        const project = persistence.readProject(workspace.projectId);
        if (project?.type !== THREAD_ROUTE.folder || project.lifecycle !== "active") return false;
        const revision = project.bindingHistory.at(-1);
        return (
          revision !== undefined &&
          String(revision.revisionId) === String(workspace.bindingRevisionId) &&
          project.binding.canonicalRoot === workspace.canonicalRoot
        );
      },
    },
    approvals: { isCurrent: () => true },
    processes: agentRunProcessSupervisor,
    providerSlotWaitLimitMs: () =>
      (agentRunSettingsStore.current().providerSlotWaitMinutes ??
        DEFAULT_AGENT_RUN_PROVIDER_SLOT_WAIT_MINUTES) * 60_000,
    ...(deps.onAgentRunWaitStateChanged === undefined
      ? {}
      : { onWaitStateChanged: deps.onAgentRunWaitStateChanged }),
    parentAuthority: {
      current: (run) =>
        currentParentAuthorityForWaiter({
          run,
          startsHelpers: () => agentRunSettingsStore.current().creationPosture === "automatic",
          isTainted: (waiter) =>
            outsideContentGatesHelpers(
              persistence,
              { runningFolderTurnAccess, codeParentActiveTurn, resolveThreadStrict },
              String(waiter.parentThreadId),
            ) && !threadStandingAnswers.covers(String(waiter.parentThreadId), "delegation", true),
          parentThread: (waiter) => readAgentRunParentThread(persistence, waiter),
          parentLiveAuthority: agentRunParentAuthority,
        }),
    },
    parentSessions: {
      // The same rule `octant_agents` refuses by: a draining host, a paused
      // session, or one a restart left needing a check starts no queued child.
      isHeld: (parentThreadId) =>
        hostDrain.refusal() !== undefined || parentPaused(String(parentThreadId)),
    },
  });
  // Admits the subagents a thread's agent delegates through `octant_agents`,
  // and the one agent a person starts by hand: from an open side-task offer
  // of the thread, with the brief that thread's agent wrote, at the thread's
  // level and through this same admission. A child a person started by hand
  // otherwise had no agent to hand its result back to; here the offering
  // thread's agent wrote the task and receives the result. No other route
  // starts a subagent.
  const agentRunAdmission: AgentRunControlAdmissionDependencies = {
    drainRefusal: () => hostDrain.refusal(),
    onExecutionAccepted: onAgentRunExecutionAccepted,
    persistence: agentRunPersistence,
    orchestration: agentRunOrchestration,
    settings: agentRunSettingsStore,
    providerReadiness: {
      supportsInput: ({ providerInstanceId, modelId, mediaType }) =>
        supportsConversationInput(
          providerRuntimeRegistry.observedState(decodeProviderInstanceId(providerInstanceId)),
          modelId,
          mediaType,
        ),
      isReady: ({ providerInstanceId, modelId, executionPolicy }) => {
        const instance = persistence.readProviderInstance(providerInstanceId as never);
        if (instance === undefined || !accountRunsThreads(persistence, instance)) return false;
        const observed = providerRuntimeRegistry.observedState(providerInstanceId as never);
        return (
          observed !== undefined &&
          modelCanTakeDelegatedWork(
            instance.driverKind,
            observed,
            modelId as never,
            executionPolicy === undefined ? undefined : { executionPolicy },
          )
        );
      },
    },
    nativeEvidence: ({ parent }) => {
      const observed = providerRuntimeRegistry.observedState(
        parent.parentRoute.providerInstanceId as never,
      );
      const capabilities = observed?.capabilities;
      return {
        claimedNativeSupport: capabilities?.nativeChildAgents ?? "unavailable",
        // Native execution is an optimization this host only honors when a
        // native child adapter is wired. Workspace and authority still clamp
        // on the managed path; they are not evidenced for provider-native
        // children until that adapter exists.
        workspace: false,
        authority: false,
        observability:
          capabilities?.streaming === "supported" && capabilities?.toolActivity === "supported",
        cancellation: capabilities?.interruption === "supported",
        steering: capabilities?.userQuestions === "supported",
        recovery: capabilities?.resume === "supported",
      };
    },
    authorizeCreation: ({ parentThreadId, windowId }) =>
      authorizeScopedAgentRunCreation({
        persistence,
        readWindowReach,
        parentThreadId,
        windowId,
        isPairedDeviceScope,
        isRestrictedDeviceScope,
        codeSessionAuthority,
        activeTurn: codeParentActiveTurn,
        liveTurnProvider: (threadId) => liveTurns.connection(threadId)?.providerInstanceId,
        strict: resolveThreadStrict,
        runningFolderTurnAccess,
        runningFolderTurnSandbox,
      }),
    poolRouting: ({ request }) => {
      if (request.pool === undefined) return undefined;
      // Only the existing conversation and checkout adapters support a pool.
      const parentThread = readAgentThread(persistence, request.parentThreadId);
      if (!parentThread || threadRoute(parentThread) === THREAD_ROUTE.folder) return undefined;
      const parentCandidate: MultiModelPoolCandidate = {
        hostId: LOCAL_HOST_ID,
        providerInstanceId: parentThread.providerInstanceId,
        modelId: parentThread.modelId,
      } as unknown as MultiModelPoolCandidate;
      const factsByKey = new Map<string, MultiModelCandidateRuntimeFacts>();
      for (const candidate of [...request.pool.candidates, parentCandidate]) {
        const key = `${candidate.hostId}:${candidate.providerInstanceId}:${candidate.modelId}`;
        if (!factsByKey.has(key)) {
          factsByKey.set(key, agentRunPoolCandidateFacts(candidate));
        }
      }
      return { parentCandidate, runtimeFacts: [...factsByKey.values()] };
    },
    workspace: createAgentRunControlWorkspace(
      agentRunWorkspace,
      (threadId) =>
        resolveAgentRunParentCheckout(
          persistence,
          managedWorktreeReceipts,
          managedWorktreeSetReceipts,
          deps.externalLinkedWorktrees,
          deps.codeRepository,
          threadId,
        ),
      (parent) =>
        resolveAgentRunPrepareCode(
          persistence,
          managedWorktreeReceipts,
          managedWorktreeSetReceipts,
          deps.externalLinkedWorktrees,
          deps.codeRepository,
          parent,
        ),
    ),
    parentContext: {
      resolve: ({ parentThreadId, mode }) => {
        try {
          if (mode === THREAD_ROUTE.text) {
            const selected = admittedFolderlessConversationContext({
              threadId: decodeThreadId(String(parentThreadId)),
              purpose: "child-delegation",
              externalContentIngested: readThreadExternalContentTaint(
                persistence.connection,
                String(parentThreadId),
              ).externalContentIngested,
              readThread: (id) => readToolEnabledThreadWithoutFolder(persistence, id),
              readView: (id) => readFolderlessThreadView(persistence, id),
            });
            return selected.status === "available" ? selected : { unavailable: selected.reason };
          }
          const externalContentIngested = readThreadExternalContentTaint(
            persistence.connection,
            String(parentThreadId),
          ).externalContentIngested;
          const selection =
            mode === THREAD_ROUTE.folder
              ? admittedParentWorkContext({
                  threadId: decodeThreadId(String(parentThreadId)),
                  externalContentIngested,
                  readThread: (id) => folderThreadProjection.read(id),
                  readTurns: (id) => folderTurnProjection.listForThread(id),
                })
              : selectCheckoutConversation(decodeThreadId(String(parentThreadId)));
          return selection.status === "available" ? selection : { unavailable: selection.reason };
        } catch {
          return undefined;
        }
      },
    },
    uuid: randomUUID,
  };
  const agentRunTargetsFor = (
    projectId: ProjectId | undefined,
    executionPolicy?: ProviderExecutionPolicy,
  ) =>
    agentRunTargetAvailability({
      ...(executionPolicy === undefined ? {} : { level: { executionPolicy } }),
      project: projectId === undefined ? undefined : persistence.readProject(projectId),
      instances: persistence.readProviderInstances(),
      refusal: (instance) => harnessOffRefusal(persistence, instance),
      observedState: (instanceId) => providerRuntimeRegistry.observedState(instanceId),
      // Deferred: the policy check is declared later in this scope.
      isTargetAllowed: (project, instanceId, modelId) =>
        isProjectPolicyTargetAllowed(project, instanceId, modelId),
    });
  const readHostCapabilities = (input: {
    readonly projectId?: ProjectId;
    readonly search?: string;
    readonly ceiling?: FolderThreadAccess;
    readonly forComposer?: true;
  }) => {
    const executionPolicy =
      input.ceiling === undefined ? undefined : folderAccessOf(input.ceiling).executionPolicy;
    const raw = agentRunTargetsFor(input.projectId, executionPolicy);
    if (input.forComposer) {
      return {
        targets: agentMentionTargets(
          raw.targets,
          input.search,
          persistence.readProviderDefaults().hiddenModels,
        ),
        unavailableTargets: [],
      };
    }
    return filterCapabilityTargets(raw.targets, raw.unavailable, input.search);
  };
  const nativeHarnessRoutingStore = new NativeHarnessRoutingStore({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString(),
  });
  // The review flows were built before the model roles' record: a save reads
  // the roles' names from it through the slot, as they are at that save.
  deps.modelRoleNamesSlot.current = () =>
    modelRoleNamesFor(nativeHarnessRoutingStore.host().configuration);
  const nativeHarnessRouter = new NativeHarnessRouter({
    store: nativeHarnessRoutingStore,
    isReady: (candidate) =>
      agentRunAdmission.providerReadiness.isReady({
        providerInstanceId: String(candidate.providerInstanceId),
        modelId: String(candidate.modelId),
      }),
    canRunInHarness: (candidate) => {
      const instance = persistence.readProviderInstance(candidate.providerInstanceId as never);
      return instance !== undefined && isNativeHarnessDriverKind(instance.driverKind);
    },
  });
  // Computer links are wired after this scope, so computer-link tool calls and
  // linked-computer listings reach it through a holder wireRemote fills.
  const computerLinksHolder: {
    /** An agent's request to link a computer, and its forgetting one; filled with the links. */
    computers?: ComputerLinksPort;
    /** The computers this host is linked to, for Environment Reads. */
    listLinkedEnvironments?: () => Promise<
      ReadonlyArray<{
        readonly memberId: string;
        readonly name: string;
        readonly reachable: boolean;
      }>
    >;
    remoteDelegation?: RemoteAgentRunDelegationPort;
  } = {};
  const agentRunRouteAuthority = createAgentRunRouteAuthority({
    persistence,
    readWindowReach,
    isPairedDeviceScope,
    isRestrictedDeviceScope,
  });
  const agentMentionSearch = createAgentMentionSearch({
    persistence,
    readWindowReach,
    admission: agentRunAdmission,
    isPersonDevice: (scope) => isPairedDeviceScope(scope) && !isRestrictedDeviceScope(scope),
    modeEnabled: (mode) =>
      enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
        mode,
      ),
    parentTools: (id, mode) => (parentPaused(id) ? undefined : parentToolFacts(id, mode, true)),
    localTargets: (input) => readHostCapabilities({ ...input, forComposer: true }).targets,
    linked: () => computerLinksHolder.remoteDelegation,
  });
  const structuredOutputs = new StructuredOutputStore();
  // Which parent turn `wait` told about which helper's pending question; a
  // report ends when its question settles, however it settled.
  const childQuestionReports = new ChildQuestionReports();
  onHarnessQuestionSettled((input) => childQuestionReports.settle(input));
  // The provider the parent thread runs on, which an agent's answer names.
  const resolveAgentRunParentProvider = (run: AgentRun): string | undefined => {
    const provider = readAgentRunLeadPersonMemoryScope(
      persistence,
      run,
      undefined,
    )?.providerInstanceId;
    return provider === undefined ? undefined : String(provider);
  };
  const childWaitReads = {
    approvals: nativeHarnessApprovals,
    questions: nativeHarnessQuestions,
    readSession: (threadId: string) => nativeHarnessSessions.read(threadId),
  };
  // A helper's waiting question, as its parent agent and the turn admissions
  // read it. The parent is marked before it reads the helper's words: just
  // before a wake journals, or before a note is steered into a running turn.
  // The store records a question once until the person clears the mark, and
  // again after that, so nothing here remembers what it marked.
  const markHelperQuestionRead = (run: AgentRun, requestId: string): boolean =>
    markHelperQuestionWords(childWaitReads, run, requestId, {
      strict: () => resolveThreadStrict(String(run.parentThreadId)),
      // A child's own mark is kept under its run id, as Shield reads it.
      childMarked: (child) => {
        try {
          return readThreadExternalContentTaint(persistence.connection, String(child.id))
            .externalContentIngested;
        } catch {
          return true;
        }
      },
      record: (child) =>
        recordAgentRunResultIngestion(
          (record) => externalContentIngestionStore.record(record),
          child,
          randomUUID,
        ),
    });
  const helperQuestionOf = (requestRunId: string): AgentRun | undefined => {
    try {
      return agentRunPersistence.getById(requestRunId as AgentRunId);
    } catch {
      return undefined;
    }
  };
  const helperQuestions = {
    pending: (parentThreadId: string, requests: ReadonlyArray<HelperQuestionRequest>) =>
      requests.every((request) => {
        const run = helperQuestionOf(String(request.runId));
        return (
          run !== undefined &&
          String(run.parentThreadId) === parentThreadId &&
          childQuestion(childWaitReads, run, String(request.requestId)) !== undefined
        );
      }),
    markRead: (parentThreadId: string, requests: ReadonlyArray<HelperQuestionRequest>) =>
      requests.every((request) => {
        const run = helperQuestionOf(String(request.runId));
        return (
          run !== undefined &&
          String(run.parentThreadId) === parentThreadId &&
          markHelperQuestionRead(run, String(request.requestId))
        );
      }),
    // Composes a wake's note; the admission marks the parent before it journals.
    note: (parentThreadId: string, requests: ReadonlyArray<HelperQuestionRequest>) =>
      helperQuestionNote(
        requests.flatMap((request) => {
          const run = helperQuestionOf(String(request.runId));
          if (run === undefined || String(run.parentThreadId) !== parentThreadId) return [];
          const requestId = String(request.requestId);
          return [{ run, requestId, note: childQuestion(childWaitReads, run, requestId) }];
        }),
      ),
    question: (run: AgentRun, requestId: string) => childQuestion(childWaitReads, run, requestId),
    markQuestion: markHelperQuestionRead,
    reportedInTurn: (run: AgentRun, requestId: string, turnKey: string) =>
      childQuestionReports.has({
        parentThreadId: String(run.parentThreadId),
        parentTurnId: turnKey,
        runId: String(run.id),
        requestId,
      }),
  };
  // What any thread that starts an agent is judged by. The thread's own
  // `octant_agents` tool set and a person's start from a side-task offer both
  // take their gates from here, so a click starts nothing the thread's agent
  // would have been refused.
  const agentRunDelegationHost: AgentRunDelegationHost = {
    admission: agentRunAdmission,
    targetsFor: (projectId, executionPolicy) => agentRunTargetsFor(projectId, executionPolicy),
    shieldReviewsAsAuto: (parentThreadId, runtime) =>
      deps.shieldHolder.port?.reviewsAsAuto?.(parentThreadId, runtime) === true,
    router: { resolve: (request) => nativeHarnessRouter.resolve(request) },
    coordinatorModelRoles: (parentThreadId, mode) =>
      mode === THREAD_ROUTE.checkout
        ? coordinatorWorkersHolder.modelRolesInForce?.(parentThreadId)
        : undefined,
    unnamedHelperModel: (parentThreadId, mode) => {
      const settings = nativeHarnessRoutingStore.host();
      return unnamedHelperModelOf({
        persistence,
        folderThreadProjection,
        workCoordinatorProjection: deps.workCoordinatorProjection,
        isCodeCoordinator: coordinatorWorkersHolder.isCoordinator,
        helpersOfStartedThreads: settings.helpersOfStartedThreads,
        helperModelsPerThread: settings.helperModelsPerThread,
        threadId: parentThreadId,
        mode,
      });
    },
    modelRoles: () => modelRolesForHelpers(nativeHarnessRoutingStore.host().configuration),
    recordRouteDecision: (parentThreadId, parent, decision) => {
      nativeHarnessSessions.ensure({
        threadId: parentThreadId,
        mode: parent.parentMode,
        projectId:
          parent.parentRoute.projectId === undefined
            ? undefined
            : decodeProjectId(parent.parentRoute.projectId),
        leadSlotId: NATIVE_HARNESS_BUILT_IN_SLOTS.default,
        lead: {
          hostId: LOCAL_HOST_ID,
          providerInstanceId: parent.parentRoute.providerInstanceId,
          modelId: parent.parentRoute.modelId,
          ...(parent.parentRoute.reasoning === undefined
            ? {}
            : { reasoning: parent.parentRoute.reasoning }),
        },
      });
      nativeHarnessSessions.recordRouteDecision(parentThreadId, decision);
    },
    parentPaused,
    outsideContentGatesHelpers: (parentThreadId) =>
      outsideContentGatesHelpers(
        persistence,
        { runningFolderTurnAccess, codeParentActiveTurn, resolveThreadStrict },
        parentThreadId,
      ),
    standingAnswers: threadStandingAnswers,
  };
  const scopeOriginOfWindow = (windowId: string) =>
    coordinatorScopeOriginOf(decodeWindowId(windowId), {
      registeredWindowIds: () => windowAuthorityStore.listWindowIds(),
      isPairedDeviceScope,
      isRestrictedDeviceScope,
    });
  // The one agent a person starts by hand, from a side-task offer of a
  // thread, through that thread's own gates.
  const sideTaskAgents = createSideTaskAgents({
    admission: agentRunAdmission,
    gatesFor: (scope) => ({
      ...agentRunDelegationGates(agentRunDelegationHost, scope),
      // The person started it, from this window or device.
      coordinatorScopeOrigin: () => scopeOriginOfWindow(scope.windowId),
    }),
    orchestration: agentRunOrchestration,
    runs: agentRunPersistence,
  });
  // Every turn's `octant_agents` tool set binds to the calling thread: the
  // delegation and the cancellation authority it petitions are the same ones
  // the Agents dock uses, so a tool call and a click are the same request.
  const agentsManagedToolsFor = (input: {
    readonly windowId: string;
    readonly parentThreadId: string;
    /** The calling turn, which a `wait` that reports a helper's question is recorded against. */
    readonly parentTurnId?: string;
    readonly mode: ThreadRoute;
    readonly projectId?: ProjectId;
    /**
     * How the calling turn asks its person, in the thread, to allow one thing.
     * A checkout turn asks in its own tool approval; a folderless or folder turn passes
     * `askThroughHost` instead. A thread with neither (a routine run, Plan)
     * still refuses a helper once it has read outside content.
     */
    readonly ask?: (summary: string) => Promise<"approved" | "denied" | "cancelled" | "expired">;
    /**
     * The model a folderless or folder turn runs on, so it can ask its person through
     * the host's approval card (the one every thread's composer shows). Absent
     * where nobody can answer: a routine run, a Side Chat, or Plan.
     */
    readonly askThroughHost?: { readonly lead: NativeHarnessSlotCandidate };
  }): AppManagedToolSet => {
    const hostLead = input.askThroughHost?.lead;
    const hostAsks =
      hostLead === undefined
        ? undefined
        : agentsHostAsks(nativeHarnessApprovals, {
            threadId: input.parentThreadId,
            mode: input.mode,
            ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
            lead: hostLead,
          });
    const ask = input.ask ?? hostAsks?.delegate;
    const askToAnswer = input.ask ?? hostAsks?.answer;
    return createAgentsManagedTools({
      waitLimitMs: () =>
        (persistence.readShellSettings()?.settings ?? defaultShellSettings())
          .childRunWaitLimitSeconds * 1_000,
      ...agentRunDelegationGates(agentRunDelegationHost, {
        windowId: input.windowId,
        parentThreadId: input.parentThreadId,
        mode: input.mode,
        projectId: input.projectId,
        ...(ask === undefined
          ? {}
          : {
              askOutsideContent: async (question, signal) =>
                (await ask(question, signal)) === "approved",
            }),
      }),
      ...(input.mode !== THREAD_ROUTE.checkout || input.parentTurnId === undefined
        ? {}
        : {
            coordinatorScopeOrigin: () =>
              readCoordinatorScopeOrigin(persistence.journal, String(input.parentTurnId)),
          }),
      orchestration: agentRunOrchestration,
      persistence: agentRunPersistence,
      authorizeCancel: (run) =>
        agentRunRouteAuthority.authorizeCancellation({
          run,
          windowId: input.windowId,
        }),
      recordResultIngestion: (run) =>
        recordAgentRunResultIngestion(
          (record) => externalContentIngestionStore.record(record),
          run,
          randomUUID,
        ),
      strict: () => resolveThreadStrict(input.parentThreadId),
      // A child's own mark is kept under its run id, as Shield reads it.
      childMarked: (run) => {
        try {
          return readThreadExternalContentTaint(persistence.connection, String(run.id))
            .externalContentIngested;
        } catch {
          return true;
        }
      },
      structuredOutputs,
      childWaitsOnPerson: (run) => childWaitsOnPerson(childWaitReads, run),
      ...(input.parentTurnId === undefined ? {} : { parentTurnId: input.parentTurnId }),
      childQuestionReports,
      // The agent answers its own helper's question that is not a secret,
      // with no ask outside Strict: an answer changes nothing in the
      // workspace or outside it. An approval's id is not a question here,
      // so the agent never sees or answers one.
      answerChildQuestion: (question, signal) =>
        answerChildQuestionAsAgent(
          {
            ...childWaitReads,
            strict: () => resolveThreadStrict(input.parentThreadId),
            ...(askToAnswer === undefined ? {} : { ask: askToAnswer }),
            providerInstanceId: resolveAgentRunParentProvider,
            uuid: randomUUID,
          },
          question,
          signal,
        ),
      remoteDelegation: () => computerLinksHolder.remoteDelegation,
      recordRemoteResultIngestion: () => {
        const marked = externalContentIngestionStore.record({
          threadId: input.parentThreadId,
          provenance: { origin: "external-content", sourceLabel: "remote-helper" },
          contentReference: `remote-helper-${randomUUID()}`,
          correlationId: randomUUID(),
          authorized: true,
        });
        return marked.kind === "recorded" || marked.kind === "already-recorded";
      },
      ...(askToAnswer === undefined
        ? {}
        : {
            askRemoteQuestionAnswer: async (summary, signal) =>
              (await askToAnswer(summary, signal)) === "approved",
          }),
      uuid: randomUUID,
    });
  };
  // A child can be stopped only through the turn that is running now, by a
  // runtime that stops one child alone, and only a child of that turn's own
  // session.
  const stoppableByLiveTurn =
    (threadId: string) =>
    (child: ProviderChildObservation): boolean => {
      const live = liveTurns.connection(threadId);
      return (
        live?.connection.stopChildAgent !== undefined &&
        String(live.providerInstanceId) === String(child.providerInstanceId) &&
        String(live.sessionId) === String(child.sessionId)
      );
    };
  // The same live turn alone may send one of its children to the background
  // or carry a person's message to it, where its runtime offers either.
  const steeringByLiveTurn =
    (threadId: string) =>
    (child: ProviderChildObservation): ReadonlyArray<"background" | "message"> => {
      const live = liveTurns.connection(threadId);
      if (
        live === undefined ||
        String(live.providerInstanceId) !== String(child.providerInstanceId) ||
        String(live.sessionId) !== String(child.sessionId)
      ) {
        return [];
      }
      return [
        ...(live.connection.backgroundChildAgent === undefined ? [] : (["background"] as const)),
        ...(live.connection.messageChildAgent === undefined ? [] : (["message"] as const)),
      ];
    };
  // A parent can see observations from its own turn history alone.
  const observationsOfParent = (
    parentThreadId: AgentRunParentThreadId,
    route: ThreadRoute | undefined,
    codeHistory: () => ThreadSummaryRead,
  ): {
    readonly observations: ReadonlyArray<AgentObservedChild>;
    readonly observationsTruncated: boolean;
  } => {
    if (route === undefined) {
      return { observations: [], observationsTruncated: false };
    }
    const stoppable = stoppableByLiveTurn(String(parentThreadId));
    const steering = steeringByLiveTurn(String(parentThreadId));
    if (route === THREAD_ROUTE.text) {
      const view = readToolEnabledTextView(persistence, decodeThreadId(String(parentThreadId)));
      return observedChildren({
        parentThreadId,
        stoppable,
        steering,
        mode: THREAD_ROUTE.text,
        states:
          view?.turns
            .slice(-64)
            .flatMap((turn) =>
              turn.attempts.flatMap((attempt) =>
                attempt.childObservations === undefined ? [] : [attempt.childObservations],
              ),
            ) ?? [],
        truncated: (view?.turns.length ?? 0) > 64,
      });
    }
    if (route === THREAD_ROUTE.folder) {
      const turns = folderTurnProjection.listForThread(decodeThreadId(parentThreadId));
      return observedChildren({
        parentThreadId,
        stoppable,
        steering,
        mode: THREAD_ROUTE.folder,
        states: turns
          .slice(-64)
          .flatMap((turn) =>
            turn.childObservations === undefined ? [] : [turn.childObservations],
          ),
        truncated: turns.length > 64,
      });
    }
    const history = codeHistory();
    return observedChildren({
      parentThreadId,
      stoppable,
      steering,
      mode: THREAD_ROUTE.checkout,
      truncated: history.status !== "ok",
      events:
        history.status !== "ok"
          ? []
          : history.frames.flatMap((frame) =>
              frame.event.kind === "child-activity" && frame.event.observation !== undefined
                ? [frame.event.observation]
                : [],
            ),
    });
  };
  /**
   * The observations of many parent threads, for a list read: which mode holds
   * each id and the Code histories' heads are read once for the whole list,
   * where asking per thread cost four statements for each of 1,400 threads.
   */
  const readObservationsForThreads = (
    parentThreadIds: ReadonlyArray<AgentRunParentThreadId>,
  ): ReadonlyMap<string, ReadonlyArray<AgentObservedChild>> => {
    const routes = persistence.readThreadRoutes(parentThreadIds);
    const codeOnly = parentThreadIds.filter((id) => routes.get(id) === THREAD_ROUTE.checkout);
    const histories = codeBoardEventStore.summariesForThreads(
      codeOnly.map((id) => decodeThreadId(String(id))),
    );
    return new Map(
      parentThreadIds.map((id) => [
        String(id),
        observationsOfParent(
          id,
          routes.get(id),
          () =>
            histories.get(String(id)) ??
            codeBoardEventStore.summaryForThread(decodeThreadId(String(id))),
        ).observations,
      ]),
    );
  };
  // The routes are built where they are dispatched, with the Canvas snapshot
  // the Canvas area provides.
  const agentRunRouteDependencies: Omit<AgentRunRouteDependencies, "snapshotCanvas"> = {
    scopeOriginOfWindow,
    liveTurnConnection: (threadId) => liveTurns.connection(threadId),
    readObservations: ({ parentThreadId }) => {
      const thread = readAgentThread(persistence, parentThreadId);
      return observationsOfParent(parentThreadId, thread ? threadRoute(thread) : undefined, () =>
        codeBoardEventStore.summaryForThread(decodeThreadId(String(parentThreadId))),
      );
    },
    // A retried or resumed helper is judged at its own level, never above
    // the parent's live one, as `delegate` judged it.
    listTargets: (parent, executionPolicy) =>
      agentRunTargetsFor(
        parent.parentRoute.projectId === undefined
          ? undefined
          : decodeProjectId(parent.parentRoute.projectId),
        clampTurnAccessPosture({
          ...(executionPolicy === undefined ? {} : { requested: executionPolicy }),
          thread: parent.liveAuthority.executionPolicy,
        }),
      ).targets,
    onExecutionAccepted: onAgentRunExecutionAccepted,
    drainRefusal: () => hostDrain.refusal(),
    shieldReviewsHelper: (parentThreadId, target) =>
      deps.shieldHolder.port?.reviewsAsAuto?.(String(parentThreadId), target) === true,
    windowAuthorityStore,
    persistence: agentRunPersistence,
    liveConversations: agentRunLiveConversations,
    readInputManifest: (run) =>
      readAgentRunAdmittedInputs(persistence.connection, {
        runId: run.id,
        contextSnapshotId: run.routingReceipt.contextSnapshotId,
      }),
    orchestration: agentRunOrchestration,
    authorizeCreation: agentRunAdmission.authorizeCreation,
    // Parent-summary reads and result acknowledgements are gated the same
    // way as cancellation: the parent thread is resolved from this host's
    // own thread stores and the window's own workspace (or, for the person's
    // own paired device, the thread's active Project), never from a scope
    // the caller supplied.
    ...agentRunRouteAuthority,
    resultHeldBecause: (run) => agentResultHolds.read?.(run),
    coordinatorWorkers: (coordinatorThreadId) =>
      coordinatorWorkersHolder.read?.(coordinatorThreadId),
    coordinatorWorkerReadable: ({ coordinatorThreadId, workerThreadId, windowId }) =>
      coordinatorWorkersHolder.readableBy?.(
        coordinatorThreadId,
        workerThreadId,
        decodeWindowId(windowId),
      ) === true,
    resolveCenterContext: ({ parentThreadId, mode, requestId, workspaceReceipt }) =>
      resolveAgentRunCenterContext({
        persistence,
        folderThreadProjection: folderThreadProjection,
        parentThreadId,
        mode,
        requestId,
        workspaceReceipt,
      }),
  };
  /**
   * Synchronous per-candidate runtime facts for child pool routing,
   * mirroring FolderlessThreadService's probe semantics but reading only the already
   * observed provider state (the same source as the readiness gate above):
   * an unconfigured, disabled, foreign-host, or not-yet-observed candidate
   * is honestly ineligible rather than probed at request time.
   */
  function agentRunPoolCandidateFacts(
    candidate: MultiModelPoolCandidate,
  ): MultiModelCandidateRuntimeFacts {
    const ineligible = (
      routingVendorId: string,
      configured: boolean,
    ): MultiModelCandidateRuntimeFacts => ({
      candidate,
      routingVendorId: decodeMultiModelRoutingVendorId(routingVendorId),
      configured,
      readiness: "unavailable",
      modelAvailable: false,
      compatibleModes: [],
      projectAllowed: true,
      profileAllowed: true,
      supportedCapabilities: [],
      authorityAllowed: false,
    });
    if (String(candidate.hostId) !== String(LOCAL_HOST_ID)) {
      return ineligible("foreign-host", false);
    }
    const instance = persistence.readProviderInstance(candidate.providerInstanceId as never);
    if (instance === undefined) return ineligible("unconfigured", false);
    if (!accountRunsThreads(persistence, instance)) return ineligible(instance.driverKind, true);
    const observed = providerRuntimeRegistry.observedState(candidate.providerInstanceId as never);
    return {
      candidate,
      routingVendorId: decodeMultiModelRoutingVendorId(instance.driverKind),
      configured: true,
      readiness: observed?.readiness ?? "unavailable",
      modelAvailable:
        observed?.models.some((model) => String(model.id) === String(candidate.modelId)) ?? false,
      compatibleModes: [THREAD_ROUTE.text],
      projectAllowed: true,
      profileAllowed: true,
      supportedCapabilities: [],
      authorityAllowed: true,
    };
  }
  const agentRunSettingsRoutes = createAgentRunSettingsRouteHandler({
    windowAuthorityStore,
    store: agentRunSettingsStore,
    resources: () => {
      const snapshot = hostResourceBudget.snapshot();
      const keepAwake = deps.hostKeepAwakeStatus?.();
      return keepAwake === undefined ? snapshot : { ...snapshot, keepAwake };
    },
  });
  return {
    hostResourceBudget,
    agentRunAdmission,
    /** The level a parent thread runs at, for the outside-content gate on helpers. */
    parentRunsAtFullAccess: (parentThreadId: string) =>
      parentRunsAtFullAccess(
        { persistence, runningFolderTurnAccess, codeParentActiveTurn },
        parentThreadId,
      ),
    agentRunChildWorktree,
    agentRunLiveConversations,
    agentResultHolds,
    agentRunOrchestration,
    agentRunProcessSupervisor,
    agentRunRouteDependencies,
    readObservationsForThreads,
    agentRunSessionStore,
    agentRunSettingsRoutes,
    keepAwakePolicy: () => effectiveKeepAwakePolicy(agentRunSettingsStore.current().resourcePolicy),
    agentsManagedToolsFor,
    capacityScheduler,
    childCheckoutThreads,
    childResources,
    childToolHost,
    contributeChildTools,
    coordinatorWorkersHolder,
    externalContentIngestionStore,
    threadStandingAnswers,
    managedWorktreeReceipts,
    managedWorktreeSetReceipts,
    nativeHarnessRouter,
    nativeHarnessRoutingStore,
    computerLinksHolder,
    readHostCapabilities,
    agentMentionSearch,
    helperQuestions,
    runtimeOutsideContentMarks,
    sideTasks,
    sideTaskAgents,
    sideTaskReports,
    sideTaskReportAdmission,
    threadUnfinishedWork,
    threadUnfinishedWorkHost,
    hostStartedAt,
    finishedReceipts,
    spendCeiling,
    spendCeilingHolder,
    structuredOutputs,
    threadAwaitsHarnessApproval,
    readThreadHarnessPendingApproval,
    threadFollowUpSuggestions,
    turnMetrics,
  };
}

export type AgentRunsWiring = ReturnType<typeof wireAgentRuns>;

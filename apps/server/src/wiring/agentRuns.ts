import { readToolEnabledChatThread, readToolEnabledChatView } from "../chat/chatToolAuthority";
import type { ComputerLinksPort } from "../environment/computerLinkRequests";
import {
  enabledModes,
  isAgentRunActiveStatus,
  modelRolesRouteHelpers,
  readsAsWorkCoordinator,
  resolveOrchestrationModelOptionValues,
  workThreadAccessOf,
} from "@octant/domain";
import { appToolLevelForThread } from "../providers/providerNativeSetup";
import {
  DEFAULT_HOST_RESOURCE_POLICY,
  decodeAgentRunParentThreadId,
  type AgentObservedChild,
  type HostKeepAwakeStatus,
  type NativeHarnessSlotCandidate,
  type ProviderExecutionPolicy,
  type WorkThread,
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
import type { ThreadSummaryRead } from "../code/codeOperationEventStore";
import { StructuredOutputStore } from "../structuredOutput/structuredOutputService";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  type AgentRun,
  type AgentRunId,
  type HelperQuestionRequest,
  type AgentRunParentThreadId,
  type ChatThreadView,
  type CodeThreadId,
  decodeChatThreadId,
  decodeCodeThreadId,
  decodeMultiModelRoutingVendorId,
  decodeProjectId,
  decodeProviderInstanceId,
  type ProviderInstanceId,
  decodeWindowId,
  decodeWorkThreadId,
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
  type OctantMode,
  type ProjectId,
  type ProviderChildObservation,
  type ProviderContextBlock,
  type UtcTimestamp,
  type WindowId,
  type WorkAccess,
} from "@octant/contracts";
import {
  authorizeAgentRunCreation,
  type CodeParentActiveTurn,
  layoutContainsAgentRunThread,
  parentRunsAtFullAccess,
} from "../agentRun/authorizeAgentRunCreation";
import { AgentRunChildCodeThreads } from "../agentRun/agentRunChildCodeThreads";
import {
  AgentRunChildResources,
  createAgentRunChildToolHosts,
} from "../agentRun/agentRunChildTools";
import { isRoutineHostScope } from "../routineHostScope";
import { stableCodeFileId } from "./code";
import { readChatThreadView } from "../chat/chatService";
import { WorkThreadProjection } from "../work/workThreadProjection";
import { awaitsLeadApproval } from "../harness/leadApprovalAttention";
import { ManagedWorktreeReceiptStore } from "../code/managedWorktreeReceiptStore";
import { ManagedWorktreeSetReceiptStore } from "../code/managedWorktreeSetReceiptStore";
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
  admittedChatConversationContext,
} from "../agentRun/agentRunParentContext";
import {
  createAgentsManagedTools,
  type RemoteAgentRunDelegationPort,
} from "../agentRun/agentRunManagedTools";
import { filterCapabilityTargets } from "../agentRun/agentRunDelegation";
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
import { AgentRunSettingsStore } from "../agentRun/agentRunSettingsStore";
import {
  currentParentAuthorityForWaiter,
  type AgentRunParentThreadFacts,
} from "../agentRun/agentRunWaiterAuthority";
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
import { SideTaskReportStore } from "../sideTasks/sideTaskReportStore";
import {
  createThreadUnfinishedWork,
  type ThreadUnfinishedWorkPorts,
} from "../sideTasks/threadUnfinishedWork";
import { runningProviderChild } from "../code/codeThreadMetadataService";
import {
  recordSideTaskReportIngestion,
  type SideTaskReportAdmission,
} from "../sideTasks/sideTaskReports";
import { ThreadFinishedReceiptStore } from "../finishedReceipts/finishedReceiptStore";
import { effectiveAgentRunExecutionTarget } from "@octant/domain/agent-run-policy";
import type { MultiModelCandidateRuntimeFacts } from "@octant/domain/multi-model-pool-policy";
import {
  activeChatTurns,
  browserToolTransport,
  clampTurnAccessPosture,
  chatTurnAnsweredAttempt,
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
import type { ExternalLinkedWorktreeStore } from "../code/externalLinkedWorktreeStore";
import type { ManagedWorktreeRepositoryPort } from "../code/managedWorktreeService";
import type { FoundationsWiring } from "./foundations";
import type { HarnessStateWiring } from "./harnessState";
import type { ThreadRuntimeScratch } from "../providers/providerRuntimeScratch";

/**
 * Whether the child's thread has Full access now. Read for each attempt, so
 * a thread a person narrowed gives its next attempt a working-time limit
 * again. An unreadable thread counts as not at Full access.
 */
function agentRunParentThreadAtFullAccess(
  persistence: PersistenceService,
  workThreadProjection: WorkThreadProjection,
  run: AgentRun,
): boolean {
  try {
    const threadId = String(run.parentThreadId);
    switch (run.routingReceipt.mode) {
      case "chat":
        return false;
      case "work":
        return workThreadProjection.read(decodeWorkThreadId(threadId))?.access === "full-access";
      case "code":
        return (
          persistence.readCodeThread(decodeCodeThreadId(threadId))?.executionPolicy ===
          "full-access"
        );
    }
  } catch {
    return false;
  }
}

/** The thread a child belongs to as it stands now, in whichever mode started it. */
function readAgentRunParentThread(
  persistence: PersistenceService,
  workThreadProjection: WorkThreadProjection,
  run: AgentRun,
): AgentRunParentThreadFacts | undefined {
  try {
    const threadId = String(run.parentThreadId);
    switch (run.routingReceipt.mode) {
      case "chat":
        return readToolEnabledChatThread(persistence, decodeChatThreadId(threadId));
      case "work":
        return workThreadProjection.read(run.parentThreadId as never);
      case "code":
        return persistence.readCodeThread(decodeCodeThreadId(threadId));
    }
  } catch {
    return undefined;
  }
}

/**
 * The lead thread's person-memory scope for one child run, carrying the
 * originating turn's principal scope so a child spawned from a restricted
 * device or an unknown scope never widens memory reach.
 */
function readAgentRunLeadPersonMemoryScope(
  persistence: PersistenceService,
  workThreadProjection: WorkThreadProjection,
  run: AgentRun,
  ownerWindowId: string | undefined,
): PersonMemoryTurnScope | undefined {
  try {
    const windowId = ownerWindowId === undefined ? undefined : decodeWindowId(ownerWindowId);
    const threadId = String(run.parentThreadId);
    switch (run.routingReceipt.mode) {
      case "chat": {
        const thread = readToolEnabledChatThread(persistence, decodeChatThreadId(threadId));
        if (thread === undefined) return undefined;
        return {
          mode: "chat",
          threadId: String(thread.id),
          projectId: thread.projectId === undefined ? undefined : String(thread.projectId),
          createdAt: thread.createdAt,
          providerInstanceId: thread.providerInstanceId,
          windowId,
        };
      }
      case "work": {
        const thread = workThreadProjection.read(decodeWorkThreadId(threadId));
        if (thread === undefined) return undefined;
        return {
          mode: "work",
          threadId: String(thread.id),
          projectId: String(thread.projectId),
          createdAt: thread.createdAt,
          providerInstanceId: thread.providerInstanceId,
          windowId,
        };
      }
      case "code": {
        const thread = persistence.readCodeThread(decodeCodeThreadId(threadId));
        if (thread === undefined) return undefined;
        return {
          mode: "code",
          threadId: String(thread.id),
          projectId: String(thread.projectId),
          createdAt: thread.createdAt,
          providerInstanceId: thread.providerInstanceId,
          windowId,
        };
      }
    }
  } catch {
    return undefined;
  }
}

export function authorizeAgentRunCancellation(input: {
  readonly persistence: PersistenceService;
  readonly workThreadProjection: WorkThreadProjection;
  readonly run: AgentRun;
  readonly windowId: string;
}): boolean {
  const workspace = input.persistence.readWindowWorkspace(input.windowId as WindowId)?.workspace;
  if (workspace === undefined) return false;
  const mode = input.run.routingReceipt.mode;
  const context = workspace.contextByMode[mode];
  if (
    context.mode !== mode ||
    String(context.host) !== String(input.run.routingReceipt.hostId) ||
    input.run.workspaceReceipt.mode !== mode
  ) {
    return false;
  }

  let threadProjectId: ProjectId | null | undefined;
  try {
    if (mode === "chat") {
      const thread = readToolEnabledChatThread(
        input.persistence,
        decodeChatThreadId(String(input.run.parentThreadId)),
      );
      if (thread === undefined) return false;
      threadProjectId = thread.projectId;
    } else if (mode === "work") {
      const thread = input.workThreadProjection.read(input.run.parentThreadId as never);
      if (thread === undefined) return false;
      threadProjectId = thread.projectId;
    } else {
      const thread = input.persistence.readCodeThread(
        decodeCodeThreadId(String(input.run.parentThreadId)),
      );
      if (thread === undefined) return false;
      threadProjectId = thread.projectId;
    }
  } catch {
    return false;
  }
  if (!windowAdmitsProject(workspace, mode, threadProjectId ?? null)) return false;
  if (
    input.run.routingReceipt.projectId !== undefined &&
    String(input.run.routingReceipt.projectId) !== String(threadProjectId)
  ) {
    return false;
  }
  if (
    input.run.workspaceReceipt.kind !== "chat-virtual" &&
    String(input.run.workspaceReceipt.projectId) !== String(threadProjectId)
  ) {
    return false;
  }
  return layoutContainsAgentRunThread(
    workspace.layouts[mode],
    String(input.run.parentThreadId),
    String(input.run.routingReceipt.hostId),
  );
}

/**
 * Authorizes a window to read a parent thread's AgentRuns (the parent summary,
 * which carries each completed child's reply, and result acknowledgements).
 *
 * Same shape as the cancellation check above, but resolved from a bare parent
 * thread id: the thread is looked up in this host's own stores across all
 * three modes — the parent-summary route serves Chat, Work, and Code — and
 * the window's own workspace must currently contain that thread on the
 * matching Project. Nothing the caller supplied is trusted as scope.
 */
export function authorizeAgentRunParentThread(input: {
  readonly persistence: PersistenceService;
  readonly workThreadProjection: WorkThreadProjection;
  readonly parentThreadId: AgentRunParentThreadId;
  readonly windowId: string;
}): boolean {
  const workspace = input.persistence.readWindowWorkspace(input.windowId as WindowId)?.workspace;
  if (workspace === undefined) return false;
  const threadId = String(input.parentThreadId);
  if (
    input.persistence.connection
      .prepare("SELECT 1 FROM thread_purge_tombstone WHERE thread_id = ?")
      .get(threadId) !== undefined
  )
    return false;

  const chatContext = workspace.contextByMode.chat;
  let chatThread;
  try {
    chatThread = readToolEnabledChatThread(input.persistence, decodeChatThreadId(threadId));
  } catch {
    chatThread = undefined;
  }
  if (
    chatThread !== undefined &&
    chatContext.mode === "chat" &&
    windowAdmitsProject(workspace, "chat", chatThread.projectId ?? null) &&
    layoutContainsAgentRunThread(workspace.layouts.chat, threadId, String(chatContext.host))
  ) {
    return true;
  }

  const workContext = workspace.contextByMode.work;
  let workThread;
  try {
    workThread = input.workThreadProjection.read(threadId as never);
  } catch {
    workThread = undefined;
  }
  if (
    workThread !== undefined &&
    workContext.mode === "work" &&
    windowAdmitsProject(workspace, "work", workThread.projectId) &&
    layoutContainsAgentRunThread(workspace.layouts.work, threadId, String(workContext.host))
  ) {
    return true;
  }

  const codeContext = workspace.contextByMode.code;
  let codeThread;
  try {
    codeThread = input.persistence.readCodeThread(decodeCodeThreadId(threadId));
  } catch {
    codeThread = undefined;
  }
  return (
    codeThread !== undefined &&
    codeContext.mode === "code" &&
    windowAdmitsProject(workspace, "code", codeThread.projectId) &&
    layoutContainsAgentRunThread(workspace.layouts.code, threadId, String(codeContext.host))
  );
}

/**
 * The parent thread a paired device asks about, found in this host's own
 * stores: its mode and Project, when that Project is still active here. A
 * Chat outside any Project counts, as the sidebar lists it.
 */
export function devicePartOfAgentRunParent(input: {
  readonly persistence: PersistenceService;
  readonly workThreadProjection: WorkThreadProjection;
  readonly parentThreadId: string;
}): { readonly mode: OctantMode; readonly projectId: ProjectId | null } | undefined {
  const { persistence, parentThreadId } = input;
  if (
    persistence.connection
      .prepare("SELECT 1 FROM thread_purge_tombstone WHERE thread_id = ?")
      .get(parentThreadId) !== undefined
  ) {
    return undefined;
  }
  const projectActive = (projectId: ProjectId, mode: OctantMode) => {
    const project = persistence.readProject(projectId);
    return project?.lifecycle === "active" && project.type === mode;
  };
  try {
    const code = persistence.readCodeThread(decodeCodeThreadId(parentThreadId));
    if (code !== undefined) {
      return projectActive(code.projectId, "code")
        ? { mode: "code", projectId: code.projectId }
        : undefined;
    }
    const work = input.workThreadProjection.read(decodeWorkThreadId(parentThreadId));
    if (work !== undefined) {
      return projectActive(work.projectId, "work")
        ? { mode: "work", projectId: work.projectId }
        : undefined;
    }
    const chat = readToolEnabledChatThread(persistence, decodeChatThreadId(parentThreadId));
    if (chat === undefined) return undefined;
    const chatProjectId = chat.projectId ?? null;
    return chatProjectId === null || projectActive(chatProjectId, "chat")
      ? { mode: "chat", projectId: chatProjectId }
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

/**
 * Who may read a parent thread's subagents and stop one through the AgentRun
 * routes. A window here is judged by its own workspace, as before. A device
 * the host's own person paired at Full is that person, so it reaches any
 * thread whose Project is active on this host, as it reaches the thread's live
 * tasks. Every other device (a narrower level, one the hub introduced, an
 * agent grant) is refused here as well as by the remote action catalogue.
 */
export function createAgentRunRouteAuthority(input: {
  readonly persistence: PersistenceService;
  readonly workThreadProjection: WorkThreadProjection;
  readonly isPairedDeviceScope: (scopeId: WindowId) => boolean;
  readonly isRestrictedDeviceScope: (scopeId: WindowId) => boolean;
}): Pick<AgentRunRouteDependencies, "authorizeCancellation" | "authorizeParentThread"> {
  const { persistence, workThreadProjection } = input;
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
          workThreadProjection,
          run,
          windowId,
        });
      }
      if (!device) return false;
      const parent = devicePartOfAgentRunParent({
        persistence,
        workThreadProjection,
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
        (run.workspaceReceipt.kind === "chat-virtual" ||
          String(run.workspaceReceipt.projectId) === String(parent.projectId))
      );
    },
    authorizeParentThread: ({ parentThreadId, windowId }) => {
      const device = fullDevice(windowId);
      if (device === undefined) {
        return authorizeAgentRunParentThread({
          persistence,
          workThreadProjection,
          parentThreadId,
          windowId,
        });
      }
      return (
        device &&
        devicePartOfAgentRunParent({
          persistence,
          workThreadProjection,
          parentThreadId: String(parentThreadId),
        }) !== undefined
      );
    },
  };
}

function resolveAgentRunCenterContext(input: {
  readonly persistence: PersistenceService;
  readonly workThreadProjection: WorkThreadProjection;
  readonly parentThreadId: AgentRunParentThreadId;
  readonly mode: OctantMode;
  readonly requestId: AgentRun["requestId"];
  readonly workspaceReceipt: AgentRun["workspaceReceipt"];
}): { readonly parentThreadTitle: string; readonly childThreadId?: CodeThreadId } {
  const threadId = String(input.parentThreadId);
  const title = resolveAgentRunParentThreadTitle(input);
  const thread =
    input.mode === "code"
      ? input.persistence.readCodeThread(decodeCodeThreadId(threadId))
      : undefined;
  const childThreadId =
    thread !== undefined &&
    input.workspaceReceipt.kind === "code-worktree" &&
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
 * session keeps the Project it started under, which a moved Chat thread has
 * left, so anything that names the thread's Project reads it here.
 */
export function resolveHarnessThreadFacts(input: {
  readonly persistence: PersistenceService;
  readonly workThreadProjection: WorkThreadProjection;
  readonly threadId: string;
  readonly mode: OctantMode;
}): { readonly title: string; readonly projectId?: ProjectId } | undefined {
  try {
    const thread =
      input.mode === "chat"
        ? readToolEnabledChatThread(input.persistence, decodeChatThreadId(input.threadId))
        : input.mode === "work"
          ? input.workThreadProjection.read(decodeWorkThreadId(input.threadId))
          : input.persistence.readCodeThread(decodeCodeThreadId(input.threadId));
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
  readonly workThreadProjection: WorkThreadProjection;
  readonly parentThreadId: AgentRunParentThreadId;
  readonly mode: OctantMode;
}): string | undefined {
  const threadId = String(input.parentThreadId);
  if (input.mode === "chat") {
    try {
      return readToolEnabledChatThread(input.persistence, decodeChatThreadId(threadId))?.title;
    } catch {
      return undefined;
    }
  }
  if (input.mode === "work") {
    try {
      return input.workThreadProjection.read(threadId as never)?.title;
    } catch {
      return undefined;
    }
  }
  try {
    return input.persistence.readCodeThread(decodeCodeThreadId(threadId))?.title;
  } catch {
    return undefined;
  }
}

/**
 * The bounded parent-thread selection a Chat child is admitted with.
 *
 * Superseded turns stay journaled but are no longer part of the conversation
 * the parent is having, so the selection is folded with `activeChatTurns`: an
 * abandoned branch must never ride along beside its replacement. For the same
 * reason only a `completed` attempt contributes an answer, because an attempt
 * that failed, was interrupted or cancelled, or has not finished arriving left
 * text the parent never accepted. The window is the most recent exchanges,
 * bounded by the contract, because a child is given the question it was created
 * from, not the parent's whole history.
 */
export function admittedParentChatContext(
  view: ChatThreadView,
): ReadonlyArray<ProviderContextBlock> {
  if (view.thread?.toolsOff === true) return [];
  const bodies = new Map(view.contents.map((content) => [String(content.contentId), content.body]));
  const blocks: ProviderContextBlock[] = [];
  const admit = (kind: "user-message" | "assistant-message", body: string | undefined) => {
    const text = (body ?? "").trim().slice(0, MAX_AGENT_RUN_ADMITTED_CONTEXT_CHARACTERS).trim();
    if (text.length === 0) return;
    blocks.push({ kind, text });
  };
  for (const turn of activeChatTurns(view.turns)) {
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
    const attempt = chatTurnAnsweredAttempt(turn);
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
          parent.mode === "code"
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
          parent.mode === "code"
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
          parent.mode === "code"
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
  workThreadProjection: WorkThreadProjection,
  turnLevels: {
    readonly runningWorkTurnAccess: (threadId: string) => WorkAccess | undefined;
    readonly codeParentActiveTurn: CodeParentActiveTurn;
    readonly resolveThreadStrict: (threadId: string) => boolean;
  },
  parentThreadId: string,
): boolean {
  return outsideContentRefusesDelegation({
    externalContentIngested: readThreadExternalContentTaint(persistence.connection, parentThreadId)
      .externalContentIngested,
    fullAccessThread: parentRunsAtFullAccess(
      { persistence, workThreadProjection, ...turnLevels },
      parentThreadId,
    ),
    strict: turnLevels.resolveThreadStrict(parentThreadId),
  });
}

/**
 * Whether model roles route this thread's helper that names no model, read
 * at each helper start. Roles always apply where the person asked for
 * orchestration: a thread that reads as a coordinator (`isCodeCoordinator`,
 * or a Work Project's designated coordinator) and a worker, known by the
 * lineage the host recorded when a coordinator started it. A worker keeps
 * that lineage after its coordinator stops coordinating. Every other thread,
 * a Chat thread and one a routine started included, is a thread the person
 * starts and follows their choice in Settings.
 */
export function helpersFollowModelRoles(input: {
  readonly persistence: Pick<PersistenceService, "readCodeThread">;
  readonly workThreadProjection: Pick<WorkThreadProjection, "read">;
  readonly workCoordinatorProjection: Pick<
    AgentRunsDependencies["workCoordinatorProjection"],
    "readDesignation"
  >;
  /** Absent until the coordinator service is wired, when no thread coordinates yet. */
  readonly isCodeCoordinator: ((threadId: string) => boolean) | undefined;
  readonly helpersOfStartedThreads: HelpersOfStartedThreads | undefined;
  readonly threadId: string;
  readonly mode: OctantMode;
}): boolean {
  const coordinatorSide = (): boolean => {
    try {
      switch (input.mode) {
        case "chat":
          return false;
        case "work": {
          const thread = input.workThreadProjection.read(decodeWorkThreadId(input.threadId));
          if (thread === undefined) return false;
          return (
            thread.coordinatorThreadId !== undefined ||
            readsAsWorkCoordinator({
              thread,
              designation: input.workCoordinatorProjection.readDesignation(thread.projectId),
            })
          );
        }
        case "code":
          return (
            input.persistence.readCodeThread(decodeCodeThreadId(input.threadId))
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
    readonly persistence: Pick<PersistenceService, "readChatThread" | "readCodeThread">;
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
        case "chat":
          return input.persistence.readChatThread(decodeChatThreadId(input.threadId))?.helperModel;
        case "work":
          return input.workThreadProjection.read(decodeWorkThreadId(input.threadId))?.helperModel;
        case "code":
          return input.persistence.readCodeThread(decodeCodeThreadId(input.threadId))?.helperModel;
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
    const thread = persistence.readCodeThread(decodeCodeThreadId(parentThreadId));
    const project = thread === undefined ? undefined : persistence.readProject(thread.projectId);
    if (thread === undefined || project?.type !== "code") return {};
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
  if (parent.mode !== "code") return {};
  try {
    const thread = persistence.readCodeThread(decodeCodeThreadId(parent.threadId));
    const project = thread === undefined ? undefined : persistence.readProject(thread.projectId);
    if (thread === undefined || project?.type !== "code") return {};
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
    | "codeRepository"
    | "externalLinkedWorktrees"
    | "hostDrain"
    | "readResourceMemory"
    | "codeBoardEventStore"
    | "isProjectPolicyTargetAllowed"
    | "providerRuntimeRegistry"
    | "selectCodeConversation"
    | "workCoordinatorProjection"
    | "workThreadProjection"
    | "workTurnProjection"
    | "resolveThreadStrict"
  > & {
    /** Each thread's durable folder for its runtime's own scratch. */
    readonly threadRuntimeScratch: ThreadRuntimeScratch;
    /** Wired by wireProviders; read only after startup. */
    readonly configuredDriverOptions: () => ConfiguredProviderDriverOptions;
    /** The level a Work thread's running turn holds; wired later, read per call. */
    readonly runningWorkTurnAccess: (threadId: string) => WorkAccess | undefined;
    /** Whether that turn started with the kept sandbox; wired later, read per call. */
    readonly runningWorkTurnSandbox: (threadId: string) => boolean | undefined;
    /** Emits a live work-list refresh when a subagent's wait state changes without journaling. */
    readonly onAgentRunWaitStateChanged?: () => void;
    /** The host's own keep-awake hold; absent when the desktop app owns the host. */
    readonly hostKeepAwakeStatus?: () => HostKeepAwakeStatus;
  };

/**
 * How a Chat or Work turn asks its person through the host's card on the
 * thread. Each kind of ask names its own class, since starting a marked
 * thread's helper and letting the agent answer a helper's question are
 * different things to allow, and each allows one thing, so no remembered
 * class may answer it.
 */
export function agentsHostAsks(
  approvals: Pick<NativeHarnessApprovalStore, "ask">,
  card: {
    readonly threadId: string;
    readonly mode: OctantMode;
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
  const inputSource = conversationInputSource(deps.persistence, deps.workThreadProjection);
  const {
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
    selectCodeConversation,
    runningWorkTurnAccess,
    runningWorkTurnSandbox,
    windowAuthorityStore,
    workThreadProjection,
    workTurnProjection,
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
      const managed = persistence.agentRunProjection
        .parentSummary(decodeAgentRunParentThreadId(parentThreadId))
        .find((run) => isAgentRunActiveStatus(run.lifecycleStatus));
      if (managed !== undefined) return managed.task;
      // Octant-managed helpers live apart from the provider's own child
      // events, which only a Code thread's history keeps. The whole history:
      // its summary drops the ends of turns a later completion supersedes.
      const history = codeBoardEventStore.historyForThread(decodeCodeThreadId(parentThreadId));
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
  // native harness, then Canvas), the way they add tools to a Chat thread, so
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
      workThreadProjection,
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
    mode: OctantMode,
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
        case "chat": {
          const thread = readToolEnabledChatThread(persistence, decodeChatThreadId(id));
          return thread?.lifecycle === "active"
            ? { toolConstraints: [], inPlan: false, carriesTools: carries(thread) }
            : undefined;
        }
        case "work": {
          const thread = workThreadProjection.read(decodeWorkThreadId(id));
          if (thread?.lifecycle !== "active") return undefined;
          const strict = resolveThreadStrict(id);
          // Before a turn starts its live grant has no running level to
          // clamp to. A Strict coordinator's own next turn runs in Plan.
          const coordinatorPlan =
            forComposer &&
            strict &&
            readsAsWorkCoordinator({
              thread,
              designation: deps.workCoordinatorProjection.readDesignation(thread.projectId),
            });
          return {
            toolConstraints: [],
            inPlan: coordinatorPlan || (runningWorkTurnAccess(id) ?? thread.access) === "plan",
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
        case "code": {
          const thread = persistence.readCodeThread(decodeCodeThreadId(id));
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
      // A coordinator's own turn reads hub members on the routine's scope too,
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
        case "work":
          return person && !underRoutine;
        case "code":
          return (
            person || (coordinatorWorkersHolder.isCoordinator?.(parentId) === true && !underRoutine)
          );
        case "chat":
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
  const childCodeThreads = new AgentRunChildCodeThreads({
    readThread: (id) => persistence.readCodeThread(id),
    readCheckout: (id) => persistence.readCodeCheckout(id),
    fileId: stableCodeFileId,
    verifiedHead: async (host, parent) => {
      const workspace = host.run.workspaceReceipt;
      const project = persistence.readProject(parent.projectId);
      if (
        workspace.kind !== "code-worktree" ||
        project?.type !== "code" ||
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
  // Managed subagent execution. A managed child runs as an in-process
  // provider session, not a spawned process, so authority is re-derived from
  // the run rather than inherited from the parent thread at execution time.
  const agentRunSessionSupervisor = new AgentRunSessionSupervisor({
    port: createAgentRunSessionRuntime({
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
          threadAtFullAccess: agentRunParentThreadAtFullAccess(
            persistence,
            workThreadProjection,
            run,
          ),
          strict: resolveThreadStrict(String(run.parentThreadId)),
        });
        return minutes === "none" ? "none" : minutes * 60_000;
      },
      reviewCapture: createAgentRunReviewCapture(),
      outsideContentMarks: runtimeOutsideContentMarks,
      canCaptureReview: (run) => {
        const thread = persistence.readCodeThread(decodeCodeThreadId(String(run.parentThreadId)));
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
      verifyCodeWorkspace: async ({ run, signal }) => {
        const workspace = run.workspaceReceipt;
        const refused = {
          status: "refused",
          reason:
            "The child's managed Code workspace is unavailable or its parent binding changed.",
        } as const;
        if (workspace.kind !== "code-worktree" || agentRunChildWorktree.current === undefined)
          return refused;
        const thread = persistence.readCodeThread(decodeCodeThreadId(String(run.parentThreadId)));
        const project =
          thread === undefined ? undefined : persistence.readProject(thread.projectId);
        if (
          thread?.lifecycle !== "active" ||
          project?.type !== "code" ||
          project.lifecycle !== "active" ||
          String(project.id) !== String(workspace.projectId) ||
          project.binding.canonicalRoot !== workspace.checkoutRoot ||
          String(project.bindingHistory.at(-1)?.revisionId) !== String(thread.bindingRevisionId)
        )
          return refused;
        const { code } = await resolveAgentRunPrepareCode(
          persistence,
          managedWorktreeReceipts,
          managedWorktreeSetReceipts,
          deps.externalLinkedWorktrees,
          deps.codeRepository,
          {
            mode: "code",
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
      },
      // A Work or Code child answers to the Project its workspace recorded; a
      // missing or retyped Project fails closed rather than lifting the policy.
      isTargetAllowedByProjectPolicy: ({ run, providerInstanceId, modelId }) => {
        if (run.workspaceReceipt.kind === "chat-virtual") return true;
        const project = persistence.readProject(run.workspaceReceipt.projectId);
        if (project?.type !== run.workspaceReceipt.mode) return false;
        return isProjectPolicyTargetAllowed(project, providerInstanceId, modelId);
      },
      helperRunRefusal: (providerInstanceId) =>
        helperRunRefusalOf(persistence.readProviderInstance(providerInstanceId)),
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
          workThreadProjection,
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
            ? "Working-time limit: none for this attempt, because its thread has Full access and Helper agents settings lift the limit there. It runs until it finishes or is cancelled."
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
              : "The child session ended before a complete transcript was retained.",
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
        if (project?.type !== "work" || project.lifecycle !== "active") return false;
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
              workThreadProjection,
              { runningWorkTurnAccess, codeParentActiveTurn, resolveThreadStrict },
              String(waiter.parentThreadId),
            ) && !threadStandingAnswers.covers(String(waiter.parentThreadId), "delegation", true),
          parentThread: (waiter) =>
            readAgentRunParentThread(persistence, workThreadProjection, waiter),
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
  // Admits the subagents a thread's agent delegates through
  // `octant_agents`. No HTTP route starts a subagent: a child a
  // person started by hand had no agent to hand its result back to.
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
        if (instance === undefined || !instance.enabled) return false;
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
        workThreadProjection,
        parentThreadId,
        windowId,
        isPairedDeviceScope,
        isRestrictedDeviceScope,
        codeSessionAuthority,
        activeTurn: codeParentActiveTurn,
        liveTurnProvider: (threadId) => liveTurns.connection(threadId)?.providerInstanceId,
        strict: resolveThreadStrict,
        runningWorkTurnAccess,
        runningWorkTurnSandbox,
      }),
    poolRouting: ({ request }) => {
      if (request.pool === undefined) return undefined;
      // Prefer the parent mode's persisted route as the mixed-vendor binding.
      let parentThread:
        | ReturnType<PersistenceService["readChatThread"]>
        | ReturnType<PersistenceService["readCodeThread"]>;
      try {
        parentThread = readToolEnabledChatThread(
          persistence,
          decodeChatThreadId(String(request.parentThreadId)),
        );
      } catch {
        parentThread = undefined;
      }
      if (parentThread === undefined) {
        try {
          parentThread = persistence.readCodeThread(
            decodeCodeThreadId(String(request.parentThreadId)),
          );
        } catch {
          parentThread = undefined;
        }
      }
      if (parentThread === undefined) return undefined;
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
          if (mode === "chat") {
            const selected = admittedChatConversationContext({
              threadId: decodeChatThreadId(String(parentThreadId)),
              purpose: "child-delegation",
              externalContentIngested: readThreadExternalContentTaint(
                persistence.connection,
                String(parentThreadId),
              ).externalContentIngested,
              readThread: (id) => readToolEnabledChatThread(persistence, id),
              readView: (id) => readChatThreadView(persistence, id),
            });
            return selected.status === "available" ? selected : { unavailable: selected.reason };
          }
          const externalContentIngested = readThreadExternalContentTaint(
            persistence.connection,
            String(parentThreadId),
          ).externalContentIngested;
          const selection =
            mode === "work"
              ? admittedParentWorkContext({
                  threadId: decodeWorkThreadId(String(parentThreadId)),
                  externalContentIngested,
                  readThread: (id) => workThreadProjection.read(id),
                  readTurns: (id) => workTurnProjection.listForThread(id),
                })
              : selectCodeConversation(decodeCodeThreadId(String(parentThreadId)));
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
      observedState: (instanceId) => providerRuntimeRegistry.observedState(instanceId),
      // Deferred: the policy check is declared later in this scope.
      isTargetAllowed: (project, instanceId, modelId) =>
        isProjectPolicyTargetAllowed(project, instanceId, modelId),
    });
  const readHostCapabilities = (input: {
    readonly projectId?: ProjectId;
    readonly search?: string;
    readonly ceiling?: WorkAccess;
    readonly forComposer?: true;
  }) => {
    const executionPolicy =
      input.ceiling === undefined ? undefined : workThreadAccessOf(input.ceiling).executionPolicy;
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
  // Hub membership is wired after this scope, so computer-link tool calls and
  // linked-computer listings reach it through a holder wireRemote fills.
  const computerLinksHolder: {
    /** An agent's request to link a computer, and its forgetting one; filled with the hub side. */
    computers?: ComputerLinksPort;
    /** Linked computers on this host's roster, for Environment Reads. */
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
    workThreadProjection,
    isPairedDeviceScope,
    isRestrictedDeviceScope,
  });
  const agentMentionSearch = createAgentMentionSearch({
    persistence,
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
      workThreadProjection,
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
  // Every turn's `octant_agents` tool set binds to the calling thread: the
  // delegation and the cancellation authority it petitions are the same ones
  // the Agents dock uses, so a tool call and a click are the same request.
  const agentsManagedToolsFor = (input: {
    readonly windowId: string;
    readonly parentThreadId: string;
    /** The calling turn, which a `wait` that reports a helper's question is recorded against. */
    readonly parentTurnId?: string;
    readonly mode: OctantMode;
    readonly projectId?: ProjectId;
    /**
     * How the calling turn asks its person, in the thread, to allow one thing.
     * A Code turn asks in its own tool approval; a Chat or Work turn passes
     * `askThroughHost` instead. A thread with neither (a routine run, Plan)
     * still refuses a helper once it has read outside content.
     */
    readonly ask?: (summary: string) => Promise<"approved" | "denied" | "cancelled" | "expired">;
    /**
     * The model a Chat or Work turn runs on, so it can ask its person through
     * the host's approval card (the one every thread's composer shows). Absent
     * where nobody can answer: a routine run, a Side Chat, or Plan.
     */
    readonly askThroughHost?: { readonly lead: NativeHarnessSlotCandidate };
  }): AppManagedToolSet => {
    const parentExecutionPolicy = (): ProviderExecutionPolicy | undefined => {
      try {
        return agentRunAdmission.authorizeCreation({
          parentThreadId: decodeAgentRunParentThreadId(input.parentThreadId),
          windowId: input.windowId,
        })?.liveAuthority.executionPolicy;
      } catch {
        return undefined;
      }
    };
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
    const askMarkedDelegation =
      ask === undefined
        ? undefined
        : async (signal?: AbortSignal): Promise<boolean> => {
            const answer = await ask(
              "Let this thread start helper agents? It has read outside content (a helper's reply counts), which may be steering what it asks a helper to do. Approving covers this thread's later helpers.",
              signal,
            );
            if (answer !== "approved") return false;
            threadStandingAnswers.record(input.parentThreadId, "delegation", true);
            return true;
          };
    const unnamedHelperModelNow = (): UnnamedHelperModel => {
      const settings = nativeHarnessRoutingStore.host();
      return unnamedHelperModelOf({
        persistence,
        workThreadProjection,
        workCoordinatorProjection: deps.workCoordinatorProjection,
        isCodeCoordinator: coordinatorWorkersHolder.isCoordinator,
        helpersOfStartedThreads: settings.helpersOfStartedThreads,
        helperModelsPerThread: settings.helperModelsPerThread,
        threadId: input.parentThreadId,
        mode: input.mode,
      });
    };
    return createAgentsManagedTools({
      waitLimitMs: () =>
        (persistence.readShellSettings()?.settings ?? defaultShellSettings())
          .childRunWaitLimitSeconds * 1_000,
      admission: agentRunAdmission,
      orchestration: agentRunOrchestration,
      persistence: agentRunPersistence,
      mode: input.mode,
      windowId: input.windowId,
      parentThreadId: input.parentThreadId,
      // A child runs at most at its parent's live level, so a runtime whose
      // Octant tools are `mixed` is offered to a Full access parent only.
      // A helper at a chosen level is judged at that level, never above the
      // parent's; a level above it is refused when the helper is admitted.
      listTargets: (executionPolicy) => {
        const parent = parentExecutionPolicy();
        return agentRunTargetsFor(
          input.projectId,
          parent === undefined
            ? executionPolicy
            : clampTurnAccessPosture({
                ...(executionPolicy === undefined ? {} : { requested: executionPolicy }),
                thread: parent,
              }),
        ).targets;
      },
      listUnavailableTargets: (executionPolicy) => {
        const parent = parentExecutionPolicy();
        return agentRunTargetsFor(
          input.projectId,
          parent === undefined
            ? executionPolicy
            : clampTurnAccessPosture({
                ...(executionPolicy === undefined ? {} : { requested: executionPolicy }),
                thread: parent,
              }),
        ).unavailable;
      },
      projectId: input.projectId,
      // Shield reviews a Code helper's prompts in its own worktree; a Work
      // helper's prompts reach its person, so none keeps Shield.
      shieldReviewsHelpers: (target) =>
        input.mode === "code" &&
        deps.shieldHolder.port?.reviewsAsAuto?.(input.parentThreadId, target) === true,
      routing: {
        router: {
          // A coordinator's own choice for a role is read before the
          // Project's, for its helpers and for those of the workers it
          // started. The host's record of the thread answers, read now.
          resolve: (request) =>
            nativeHarnessRouter.resolve({
              ...request,
              coordinator:
                input.mode === "code"
                  ? coordinatorWorkersHolder.modelRolesInForce?.(input.parentThreadId)
                  : undefined,
            }),
        },
        // The host's own records answer, read now: the thread's role and
        // lineage, its own choice, and the person's saved choices. No tool
        // input reaches this.
        modelRolesApply: () => unnamedHelperModelNow().kind === "model-roles",
        pickedModel: () => {
          const unnamed = unnamedHelperModelNow();
          return unnamed.kind === "picked-model" ? unnamed.model : undefined;
        },
        modelRoles: () => modelRolesForHelpers(nativeHarnessRoutingStore.host().configuration),
        recordDecision: (parent, decision) => {
          nativeHarnessSessions.ensure({
            threadId: input.parentThreadId,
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
          nativeHarnessSessions.recordRouteDecision(input.parentThreadId, decision);
        },
      },
      isPaused: () => parentPaused(input.parentThreadId),
      // The person's answer for the thread, journaled, lifts the gate for the
      // rest of the thread; Full access never has one to lift.
      isTainted: () =>
        outsideContentGatesHelpers(
          persistence,
          workThreadProjection,
          { runningWorkTurnAccess, codeParentActiveTurn, resolveThreadStrict },
          input.parentThreadId,
        ) && !threadStandingAnswers.covers(input.parentThreadId, "delegation", true),
      ...(askMarkedDelegation === undefined ? {} : { askMarkedDelegation }),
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
  // What a parent thread's own turns observed of its children, from whichever
  // mode holds the id. An id no mode or more than one mode holds observes none.
  const observationsOfParent = (
    parentThreadId: AgentRunParentThreadId,
    held: { readonly chat: boolean; readonly work: WorkThread | undefined; readonly code: boolean },
    codeHistory: () => ThreadSummaryRead,
  ): {
    readonly observations: ReadonlyArray<AgentObservedChild>;
    readonly observationsTruncated: boolean;
  } => {
    if ([held.chat, held.work !== undefined, held.code].filter(Boolean).length !== 1) {
      return { observations: [], observationsTruncated: false };
    }
    const stoppable = stoppableByLiveTurn(String(parentThreadId));
    const steering = steeringByLiveTurn(String(parentThreadId));
    if (held.chat) {
      const view = readToolEnabledChatView(persistence, decodeChatThreadId(String(parentThreadId)));
      return observedChildren({
        parentThreadId,
        stoppable,
        steering,
        mode: "chat",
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
    if (held.work !== undefined) {
      const turns = workTurnProjection.listForThread(held.work.id);
      return observedChildren({
        parentThreadId,
        stoppable,
        steering,
        mode: "work",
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
      mode: "code",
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
    const held = persistence.readChatAndCodeThreadIdsAmong(parentThreadIds.map(String));
    const works = new Map(
      parentThreadIds.map((id) => [
        String(id),
        workThreadProjection.read(decodeWorkThreadId(String(id))),
      ]),
    );
    const codeOnly = parentThreadIds.filter(
      (id) =>
        held.code.has(String(id)) &&
        !held.chat.has(String(id)) &&
        works.get(String(id)) === undefined,
    );
    const histories = codeBoardEventStore.summariesForThreads(
      codeOnly.map((id) => decodeCodeThreadId(String(id))),
    );
    return new Map(
      parentThreadIds.map((id) => [
        String(id),
        observationsOfParent(
          id,
          {
            chat: held.chat.has(String(id)),
            work: works.get(String(id)),
            code: held.code.has(String(id)),
          },
          () =>
            histories.get(String(id)) ??
            codeBoardEventStore.summaryForThread(decodeCodeThreadId(String(id))),
        ).observations,
      ]),
    );
  };
  // The routes are built where they are dispatched, with the Canvas snapshot
  // the Canvas area provides.
  const agentRunRouteDependencies: Omit<AgentRunRouteDependencies, "snapshotCanvas"> = {
    liveTurnConnection: (threadId) => liveTurns.connection(threadId),
    readObservations: ({ parentThreadId }) => {
      const chat = readToolEnabledChatThread(
        persistence,
        decodeChatThreadId(String(parentThreadId)),
      );
      const work = workThreadProjection.read(decodeWorkThreadId(String(parentThreadId)));
      const code = persistence.readCodeThread(decodeCodeThreadId(String(parentThreadId)));
      return observationsOfParent(
        parentThreadId,
        { chat: chat !== undefined, work, code: code !== undefined },
        () => codeBoardEventStore.summaryForThread(decodeCodeThreadId(String(parentThreadId))),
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
    coordinatorWorkers: (coordinatorThreadId) =>
      coordinatorWorkersHolder.read?.(coordinatorThreadId),
    resolveCenterContext: ({ parentThreadId, mode, requestId, workspaceReceipt }) =>
      resolveAgentRunCenterContext({
        persistence,
        workThreadProjection: workThreadProjection,
        parentThreadId,
        mode,
        requestId,
        workspaceReceipt,
      }),
  };
  /**
   * Synchronous per-candidate runtime facts for child pool routing,
   * mirroring ChatService's probe semantics but reading only the already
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
    if (!instance.enabled) return ineligible(instance.driverKind, true);
    const observed = providerRuntimeRegistry.observedState(candidate.providerInstanceId as never);
    return {
      candidate,
      routingVendorId: decodeMultiModelRoutingVendorId(instance.driverKind),
      configured: true,
      readiness: observed?.readiness ?? "unavailable",
      modelAvailable:
        observed?.models.some((model) => String(model.id) === String(candidate.modelId)) ?? false,
      compatibleModes: ["chat"],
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
        { persistence, workThreadProjection, runningWorkTurnAccess, codeParentActiveTurn },
        parentThreadId,
      ),
    agentRunChildWorktree,
    agentRunLiveConversations,
    agentRunOrchestration,
    agentRunProcessSupervisor,
    agentRunRouteDependencies,
    readObservationsForThreads,
    agentRunSessionStore,
    agentRunSettingsRoutes,
    keepAwakePolicy: () => effectiveKeepAwakePolicy(agentRunSettingsStore.current().resourcePolicy),
    agentsManagedToolsFor,
    capacityScheduler,
    childCodeThreads,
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
    threadFollowUpSuggestions,
    turnMetrics,
  };
}

export type AgentRunsWiring = ReturnType<typeof wireAgentRuns>;

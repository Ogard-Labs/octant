import { readToolEnabledChatThread } from "../chat/chatToolAuthority";
import {
  decodeChatThreadId,
  decodeCodeThreadId,
  decodeWorkThreadId,
  DEFAULT_WORK_ACCESS,
  personalSignInRefusals,
  type AgentRun,
  type AgentRunAuthority,
  type AgentRunParentThreadId,
  type CodeThread,
  type OctantMode,
  type ProjectId,
  type ProviderExecutionPolicy,
  type ProviderInstanceId,
  type WindowId,
  type WorkAccess,
  type WorkThread,
  type WorkThreadId,
  type WorkspaceLayoutNode,
} from "@octant/contracts";
import {
  agentRunHelperCeiling,
  clampTurnAccessPosture,
  defaultAgentRunAuthorityCeilingForMode,
  extractReasoningFromModelOptions,
  isToolAllowedByAllowlist,
  resolveAgentRunLiveParentGrant,
  windowAdmitsProject,
  workThreadAccessOf,
  type WindowReach,
} from "@octant/domain";
import type { CodeSessionAuthorityStore } from "../code/codeSessionAuthorityStore";
import type { PersistenceService } from "../persistence/persistenceService";
import type { WindowAuthorityStore } from "../windowAuthorityStore";
import type { WindowReachReader } from "../windowReach";
import type { WorkThreadProjection } from "../work/workThreadProjection";
import type { AgentRunControlParentFacts } from "./agentRunControlService";

/**
 * The live parent grant a Chat thread gives its children. Chat parents carry
 * no filesystem or shell, so this is a constant — the shape a window-free
 * scheduled resume may claim as well.
 */
const chatParentLiveGrant = (): AgentRunAuthority =>
  resolveAgentRunLiveParentGrant({
    mode: "chat",
    filesystem: false,
    shell: false,
    git: false,
    network: false,
    tools: true,
    subagents: true,
    executionPolicy: "plan",
    permissionPersistence: "current-session",
  });

type WorkThreadReader = (
  threadId: WorkThreadId,
) => Pick<WorkThread, "access" | "fullAccessSandbox"> | undefined;

/**
 * What decides a Work parent's grant beside the thread itself: Strict as the
 * host resolves it for the thread (absent, or unreadable, it is Strict), and
 * the level and sandbox choice the thread's running turn started with, either
 * of which may differ from what the thread stores now.
 */
interface WorkParentGrantReads {
  readonly strict?: (threadId: string) => boolean;
  readonly runningWorkTurnAccess?: (threadId: string) => WorkAccess | undefined;
  /** Whether the running turn started with the kept sandbox; undefined when none runs. */
  readonly runningWorkTurnSandbox?: (threadId: string) => boolean | undefined;
}

/**
 * A Work parent's grant to its helpers. Work and Code share one capability
 * set, so outside Strict the grant follows the thread's own level as a Code
 * parent's does: shell, Git and network outside Plan, read-only in Plan, and
 * Accept edits for a sandboxed Full access thread, whose helper carries a
 * posture and not the sandbox choice. Under Strict it stays approval-gated
 * with no shell, Git or network, or Plan while the parent is in Plan.
 */
const workParentLiveGrant = (
  level: ProviderExecutionPolicy,
  keepsSandbox: boolean,
  strict: boolean,
): AgentRunAuthority => {
  const planOnly = level === "plan";
  const open = !strict && !planOnly;
  return resolveAgentRunLiveParentGrant({
    mode: "work",
    filesystem: true,
    shell: open,
    git: open,
    network: open,
    tools: true,
    subagents: true,
    executionPolicy: planOnly
      ? "plan"
      : strict
        ? "approval-gated"
        : level === "full-access" && keepsSandbox
          ? "auto-accept-edits"
          : level,
    permissionPersistence: "current-session",
  });
};

/**
 * The Work parent's grant, read once: the lower of the level its running turn
 * holds and the level the thread stores now, and sandboxed when either keeps
 * the sandbox, as a Code parent is clamped (`threadWithActiveTurnPosture`).
 * The running turn's level alone would let a helper keep Full access after
 * the person lowered the thread mid-turn, and the thread's sandbox choice
 * alone would open a helper of a turn that started inside the sandbox. A
 * running turn that cannot be read leaves the stored thread under Strict.
 */
const workParentGrantFor = (
  reads: WorkParentGrantReads,
  threadId: string,
  thread: Pick<WorkThread, "access" | "fullAccessSandbox">,
): AgentRunAuthority => {
  const stored = workThreadAccessOf(thread.access).executionPolicy;
  let strict = true;
  let level = stored;
  let keepsSandbox = thread.fullAccessSandbox === true;
  try {
    strict = reads.strict?.(threadId) !== false;
    const running = reads.runningWorkTurnAccess?.(threadId);
    if (running !== undefined) {
      level = clampTurnAccessPosture({
        requested: workThreadAccessOf(running).executionPolicy,
        thread: stored,
      });
    }
    keepsSandbox = keepsSandbox || reads.runningWorkTurnSandbox?.(threadId) === true;
  } catch {
    strict = true;
  }
  return workParentLiveGrant(level, keepsSandbox, strict);
};

/**
 * Whether a Work parent's helpers run under Auto: the thread stores Auto, its
 * running turn (if any) holds no lower level, Strict is off, and the grant is
 * Ask first. Under Strict a Work parent's helpers stay at Ask first, and the
 * Strict grant is always Ask first, so the grant alone cannot tell an Auto
 * thread under Strict from one outside it. A read that fails ranks it as Ask
 * first.
 */
const workParentReviewed = (
  reads: WorkParentGrantReads,
  threadId: string,
  thread: Pick<WorkThread, "access">,
  grant: AgentRunAuthority,
): boolean => {
  if (thread.access !== "auto" || grant.executionPolicy !== "approval-gated") return false;
  try {
    if (reads.strict?.(threadId) !== false) return false;
    const running = reads.runningWorkTurnAccess?.(threadId);
    return running === undefined || running === "auto" || running === "full-access";
  } catch {
    return false;
  }
};

const codeParentLiveGrant = (
  executionPolicy: CodeThread["executionPolicy"],
  permissionPersistence: CodeThread["permissionPersistence"],
): AgentRunAuthority => {
  const planOnly = executionPolicy === "plan";
  return resolveAgentRunLiveParentGrant({
    mode: "code",
    filesystem: true,
    shell: !planOnly,
    git: !planOnly,
    network: !planOnly,
    tools: true,
    subagents: true,
    executionPolicy,
    permissionPersistence,
  });
};

/**
 * A Code parent's grant to its helpers. A helper run carries a posture, not
 * the parent's sandbox choice, so a helper of a sandboxed Full access thread
 * runs at Accept edits: inside the same wall with its commands asking, never
 * at an open Full access the parent did not choose.
 */
const codeThreadLiveGrant = (thread: CodeThread): AgentRunAuthority =>
  thread.executionPolicy === "full-access" && thread.fullAccessSandbox === true
    ? codeParentLiveGrant("auto-accept-edits", "current-session")
    : codeParentLiveGrant(thread.executionPolicy, thread.permissionPersistence);

/**
 * The Code parent as its running turn may use it: a turn narrowed below the
 * thread (to Plan, say) gives its children no more than the turn holds. The
 * host supplies this; without one the thread is judged as it is stored.
 */
export type CodeParentActiveTurn = (thread: CodeThread) => CodeThread;

/**
 * Whether a parent thread runs at Full access: the level its running turn
 * holds, which a routine or a narrowed turn may hold below the thread's own,
 * or with no turn running the thread's own as it stands now. This is not the
 * authority a child is given: under Strict a Work parent's children are capped
 * at approval-gated, so that cap cannot say whether the parent is at Full
 * access.
 */
export function parentRunsAtFullAccess(
  input: {
    readonly persistence: Pick<PersistenceService, "readCodeThread">;
    readonly workThreadProjection: Pick<WorkThreadProjection, "read">;
    readonly runningWorkTurnAccess: (threadId: string) => WorkAccess | undefined;
    readonly codeParentActiveTurn: CodeParentActiveTurn;
  },
  parentThreadId: string,
): boolean {
  try {
    const work = input.workThreadProjection.read(decodeWorkThreadId(parentThreadId));
    if (work !== undefined) {
      return (input.runningWorkTurnAccess(parentThreadId) ?? work.access) === "full-access";
    }
    const code = input.persistence.readCodeThread(decodeCodeThreadId(parentThreadId));
    return code !== undefined && input.codeParentActiveTurn(code).executionPolicy === "full-access";
  } catch {
    // An id neither mode decodes is a Chat thread, which has no Full access.
    return false;
  }
}

type AgentRunCreationInput = {
  readonly persistence: PersistenceService;
  readonly readWindowReach: WindowReachReader;
  readonly workThreadProjection: WorkThreadProjection;
  readonly parentThreadId: AgentRunParentThreadId;
  readonly windowId: string;
  /** A Full device has no desktop layout. Only host-resolved parent facts qualify. */
  readonly deviceParent?: { readonly mode: OctantMode; readonly projectId: ProjectId | null };
  readonly codeSessionAuthority: CodeSessionAuthorityStore;
  readonly activeTurn?: CodeParentActiveTurn;
  /**
   * The provider of the thread's running turn, from the live-turn registry
   * (a turn waiting on a question still holds it); undefined with none.
   */
  readonly liveTurnProvider?: (threadId: string) => ProviderInstanceId | undefined;
} & WorkParentGrantReads;

export function authorizeAgentRunCreation(
  input: AgentRunCreationInput,
): AgentRunControlParentFacts | undefined {
  const parent = authorizeParentThread(input);
  if (parent === undefined) return undefined;
  // The agent asking for a helper is the one on the thread's running turn,
  // which a Chat model pool or provider fallback may have put on another
  // provider than the thread's own; with no turn running, a retry or resume
  // of an earlier helper is judged by the provider the thread has now.
  const provider =
    input.liveTurnProvider?.(String(parent.workspaceParent.threadId)) ??
    parent.parentRoute.providerInstanceId;
  const refusal = personalSignInRefusals(
    input.persistence.readProviderInstance(provider),
  )?.refusesHelperRuns;
  return refusal === undefined ? parent : { ...parent, helperRunRefusal: refusal };
}

function authorizeParentThread(
  input: AgentRunCreationInput,
): AgentRunControlParentFacts | undefined {
  const { deviceParent } = input;
  const reach =
    deviceParent === undefined ? input.readWindowReach(input.windowId as WindowId) : undefined;
  if (reach === undefined && deviceParent === undefined) return undefined;
  const admits = (mode: OctantMode, projectId: ProjectId | null): boolean => {
    if (deviceParent !== undefined) {
      return deviceParent.mode === mode && deviceParent.projectId === projectId;
    }
    if (reach === undefined) return false;
    const context = reach.contextByMode[mode];
    return (
      context.mode === mode &&
      windowAdmitsProject(reach, mode, projectId) &&
      windowShowsAgentRunThread(reach, mode, String(input.parentThreadId), String(context.host))
    );
  };
  let chatThread;
  try {
    chatThread = input.persistence.readChatThread(decodeChatThreadId(String(input.parentThreadId)));
  } catch {
    chatThread = undefined;
  }
  if (
    chatThread !== undefined &&
    chatThread.toolsOff !== true &&
    chatThread.lifecycle === "active" &&
    admits("chat", chatThread.projectId ?? null)
  ) {
    const parentAuthority = defaultAgentRunAuthorityCeilingForMode("chat");
    const liveAuthority = chatParentLiveGrant();
    return {
      parentMode: "chat",
      parentAuthority,
      liveAuthority,
      workspaceParent: { threadId: String(input.parentThreadId), mode: "chat" },
      parentRoute: {
        providerInstanceId: chatThread.providerInstanceId,
        modelId: chatThread.modelId,
        ...(chatThread.projectId === undefined ? {} : { projectId: String(chatThread.projectId) }),
        ...reasoningFromModelOptions(chatThread.modelOptionValues),
        ...(chatThread.modelOptionValues === undefined
          ? {}
          : { modelOptionValues: chatThread.modelOptionValues }),
      },
    };
  }

  let workThread;
  try {
    workThread = input.workThreadProjection.read(input.parentThreadId as never);
  } catch {
    workThread = undefined;
  }
  if (
    workThread !== undefined &&
    workThread.lifecycle === "active" &&
    admits("work", workThread.projectId)
  ) {
    const project = input.persistence.readProject(workThread.projectId);
    if (project?.type !== "work" || project.lifecycle !== "active") return undefined;
    const revision = project.bindingHistory.at(-1);
    if (revision === undefined) return undefined;
    const parentAuthority = defaultAgentRunAuthorityCeilingForMode("work");
    const liveAuthority = workParentGrantFor(input, String(workThread.id), workThread);
    return {
      parentMode: "work",
      parentAuthority,
      liveAuthority,
      ...(workParentReviewed(input, String(workThread.id), workThread, liveAuthority)
        ? { parentReviewed: true }
        : {}),
      workspaceParent: {
        threadId: String(input.parentThreadId),
        mode: "work",
        projectId: String(project.id),
        bindingRevisionId: String(revision.revisionId),
        canonicalRoot: project.binding.canonicalRoot,
      },
      parentRoute: {
        providerInstanceId: workThread.providerInstanceId,
        modelId: workThread.modelId,
        projectId: String(project.id),
        ...reasoningFromModelOptions(workThread.modelOptionValues),
        ...(workThread.modelOptionValues === undefined
          ? {}
          : { modelOptionValues: workThread.modelOptionValues }),
      },
    };
  }

  let codeThread;
  try {
    codeThread = input.persistence.readCodeThread(decodeCodeThreadId(String(input.parentThreadId)));
  } catch {
    codeThread = undefined;
  }
  if (
    codeThread !== undefined &&
    codeThread.lifecycle === "active" &&
    admits("code", codeThread.projectId)
  ) {
    const sessionThread = input.codeSessionAuthority.effectiveThread(
      input.windowId as WindowId,
      codeThread,
    );
    const effectiveThread = input.activeTurn?.(sessionThread) ?? sessionThread;
    const parentAuthority = defaultAgentRunAuthorityCeilingForMode("code");
    const liveAuthority = codeThreadLiveGrant(effectiveThread);
    return {
      parentMode: "code",
      parentAuthority,
      liveAuthority,
      ...(isToolAllowedByAllowlist(codeThread.toolConstraints ?? [], "octant_agents")
        ? {}
        : { newDelegationRefusal: "This thread’s profile does not allow starting helpers." }),
      ...(effectiveThread.autoApprove === true && liveAuthority.executionPolicy === "approval-gated"
        ? { parentReviewed: true }
        : {}),
      workspaceParent: {
        threadId: String(input.parentThreadId),
        mode: "code",
        projectId: String(codeThread.projectId),
        bindingRevisionId: String(codeThread.bindingRevisionId),
      },
      parentRoute: {
        providerInstanceId: codeThread.providerInstanceId,
        modelId: codeThread.modelId,
        projectId: String(codeThread.projectId),
        ...reasoningFromModelOptions(codeThread.modelOptionValues),
        ...(codeThread.modelOptionValues === undefined
          ? {}
          : { modelOptionValues: codeThread.modelOptionValues }),
      },
    };
  }

  return undefined;
}

export function boundAgentRunLiveAuthority(
  input: {
    readonly persistence: Pick<PersistenceService, "readCodeThread" | "readChatThread">;
    readonly run: Pick<AgentRun, "requestId" | "parentThreadId"> & {
      readonly routingReceipt: Pick<AgentRun["routingReceipt"], "mode">;
      readonly authority?: AgentRunAuthority;
    };
    readonly executionWindows: ReadonlyMap<
      AgentRun["requestId"],
      { readonly windowId: WindowId; readonly parentThreadId: AgentRun["parentThreadId"] }
    >;
    readonly codeSessionAuthority: CodeSessionAuthorityStore;
    readonly windowAuthorityStore: Pick<WindowAuthorityStore, "listWindowIds">;
    readonly activeTurn?: CodeParentActiveTurn;
    readonly readWorkThread?: WorkThreadReader;
  } & WorkParentGrantReads,
): AgentRunAuthority | undefined {
  const binding = input.executionWindows.get(input.run.requestId);
  return scheduledAgentRunLiveAuthority({
    persistence: input.persistence,
    run: input.run,
    ...(input.strict === undefined ? {} : { strict: input.strict }),
    ...(input.runningWorkTurnAccess === undefined
      ? {}
      : { runningWorkTurnAccess: input.runningWorkTurnAccess }),
    ...(input.runningWorkTurnSandbox === undefined
      ? {}
      : { runningWorkTurnSandbox: input.runningWorkTurnSandbox }),
    ...(input.readWorkThread === undefined ? {} : { readWorkThread: input.readWorkThread }),
    ...(input.activeTurn === undefined ? {} : { activeTurn: input.activeTurn }),
    // Cached bindings do not extend a window's lifetime. The store's read
    // expires capabilities and revokes their session grants even when no
    // renderer request has authenticated since the child was admitted.
    ...(binding !== undefined &&
    String(binding.parentThreadId) === String(input.run.parentThreadId) &&
    input.windowAuthorityStore.listWindowIds().some((id) => String(id) === String(binding.windowId))
      ? {
          executionWindow: {
            windowId: binding.windowId,
            codeSessionAuthority: input.codeSessionAuthority,
          },
        }
      : {}),
  });
}

/**
 * The live grant a host-scheduled usage resume may claim when no window
 * carries the parent thread. A child admitted by a live window may use only
 * that exact window's grant, even after its parent tab is hidden. Without a
 * host-owned execution binding (including after restart), only the persisted
 * parent posture is available.
 *
 * Returns `undefined` when the parent thread the grant derives from can no
 * longer be read; the dispatch then reports a refusal instead of guessing.
 */
export function scheduledAgentRunLiveAuthority(
  input: {
    readonly persistence: Pick<PersistenceService, "readCodeThread" | "readChatThread">;
    readonly run: Pick<AgentRun, "parentThreadId"> & {
      readonly routingReceipt: Pick<AgentRun["routingReceipt"], "mode">;
      /** The run's own authority; absent, the parent's grant is returned whole. */
      readonly authority?: AgentRunAuthority;
    };
    readonly executionWindow?: {
      readonly windowId: WindowId;
      readonly codeSessionAuthority: CodeSessionAuthorityStore;
    };
    readonly activeTurn?: CodeParentActiveTurn;
    /** A Work parent as it is stored now; absent, or unreadable, it reads as outside Plan. */
    readonly readWorkThread?: WorkThreadReader;
  } & WorkParentGrantReads,
): AgentRunAuthority | undefined {
  // A run's checks compare it with the grant narrowed to its own level, so an
  // Auto parent ranks a helper at Accept edits, and a helper's reviewer counts
  // only while its parent ranks at Auto or above.
  const { authority } = input.run;
  const helperCeiling = (grant: AgentRunAuthority, parentReviewed: boolean) =>
    authority === undefined
      ? grant
      : agentRunHelperCeiling({ grant, parentReviewed, helper: authority });
  switch (input.run.routingReceipt.mode) {
    case "chat": {
      try {
        const thread = readToolEnabledChatThread(
          input.persistence,
          decodeChatThreadId(String(input.run.parentThreadId)),
        );
        return thread?.lifecycle === "active" ? chatParentLiveGrant() : undefined;
      } catch {
        return undefined;
      }
    }
    case "work": {
      let thread: Pick<WorkThread, "access" | "fullAccessSandbox"> = {
        access: DEFAULT_WORK_ACCESS,
      };
      try {
        thread =
          input.readWorkThread?.(decodeWorkThreadId(String(input.run.parentThreadId))) ?? thread;
      } catch {
        thread = { access: DEFAULT_WORK_ACCESS };
      }
      const grant = workParentGrantFor(input, String(input.run.parentThreadId), thread);
      return helperCeiling(
        grant,
        workParentReviewed(input, String(input.run.parentThreadId), thread, grant),
      );
    }
    case "code": {
      let codeThread;
      try {
        codeThread = input.persistence.readCodeThread(
          decodeCodeThreadId(String(input.run.parentThreadId)),
        );
      } catch {
        return undefined;
      }
      if (codeThread === undefined || codeThread.lifecycle !== "active") return undefined;
      const sessionThread =
        input.executionWindow?.codeSessionAuthority.effectiveThread(
          input.executionWindow.windowId,
          codeThread,
        ) ?? codeThread;
      // A resume while the parent is mid-turn is bound by that turn's posture too.
      const thread = input.activeTurn?.(sessionThread) ?? sessionThread;
      const grant = codeThreadLiveGrant(thread);
      return helperCeiling(
        grant,
        thread.autoApprove === true && grant.executionPolicy === "approval-gated",
      );
    }
    default:
      return undefined;
  }
}

/**
 * Whether a window shows a thread: in a pane of that mode's layout, or on the
 * Zen desk in front of it. The threads on a desk are this host's own.
 */
export function windowShowsAgentRunThread(
  reach: WindowReach,
  mode: OctantMode,
  threadId: string,
  hostId: string,
): boolean {
  return (
    layoutContainsAgentRunThread(reach.layouts[mode], threadId, hostId) ||
    (reach.deskThreads?.() ?? []).some(
      (thread) => thread.mode === mode && thread.threadId === threadId,
    )
  );
}

export function layoutContainsAgentRunThread(
  layout: WorkspaceLayoutNode,
  threadId: string,
  hostId: string,
): boolean {
  if (layout.kind === "split") {
    return (
      layoutContainsAgentRunThread(layout.first, threadId, hostId) ||
      layoutContainsAgentRunThread(layout.second, threadId, hostId)
    );
  }
  const surface = layout.surface;
  if (!("threadId" in surface) || String(surface.threadId) !== threadId) return false;
  return (
    !("hostId" in surface) || surface.hostId === undefined || String(surface.hostId) === hostId
  );
}

function reasoningFromModelOptions(
  values: Readonly<Record<string, string>> | undefined,
): { readonly reasoning: string } | Record<string, never> {
  const reasoning = extractReasoningFromModelOptions(values);
  return reasoning === undefined ? {} : { reasoning };
}

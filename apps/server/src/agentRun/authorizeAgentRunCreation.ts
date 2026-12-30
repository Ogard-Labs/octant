import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { readAgentThread } from "../threadReadAuthority";
import { readToolEnabledThreadWithoutFolder } from "../folderless/folderlessToolAuthority";
import {
  decodeThreadId,
  type ThreadId,
  DEFAULT_FOLDER_THREAD_ACCESS,
  personalSignInRefusals,
  type AgentRun,
  type AgentRunAuthority,
  type AgentRunParentThreadId,
  type ThreadWithCheckout,
  type ThreadRoute,
  type ProjectId,
  type ProviderExecutionPolicy,
  type ProviderInstanceId,
  type WindowId,
  type FolderThreadAccess,
  type ThreadWithFolderGrant,
  type WorkspaceLayoutNode,
} from "@octant/contracts";
import {
  agentRunHelperCeiling,
  clampTurnAccessPosture,
  defaultAgentRunAuthorityCeilingForMode,
  extractReasoningFromModelOptions,
  hasThreadCheckout,
  hasThreadFolder,
  threadRoute,
  isToolAllowedByAllowlist,
  resolveAgentRunLiveParentGrant,
  windowAdmitsProject,
  folderAccessOf,
  type WindowReach,
} from "@octant/domain";
import type { CodeSessionAuthorityStore } from "../checkout/codeSessionAuthorityStore";
import type { PersistenceService } from "../persistence/persistenceService";
import type { WindowAuthorityStore } from "../windowAuthorityStore";
import type { WindowReachReader } from "../windowReach";
import type { AgentRunControlParentFacts } from "./agentRunControlService";

/**
 * The live parent grant a text thread gives its children. Chat parents carry
 * no filesystem or shell, so this is a constant — the shape a window-free
 * scheduled resume may claim as well.
 */
const folderlessThreadParentLiveGrant = (): AgentRunAuthority =>
  resolveAgentRunLiveParentGrant({
    mode: THREAD_ROUTE.text,
    filesystem: false,
    shell: false,
    git: false,
    network: false,
    tools: true,
    subagents: true,
    executionPolicy: "plan",
    permissionPersistence: "current-session",
  });

type FolderThreadReader = (
  threadId: ThreadId,
) => Pick<ThreadWithFolderGrant, "access" | "fullAccessSandbox"> | undefined;

/**
 * What decides a Work parent's grant beside the thread itself: Strict as the
 * host resolves it for the thread (absent, or unreadable, it is Strict), and
 * the level and sandbox choice the thread's running turn started with, either
 * of which may differ from what the thread stores now.
 */
interface WorkParentGrantReads {
  readonly strict?: (threadId: string) => boolean;
  readonly runningFolderTurnAccess?: (threadId: string) => FolderThreadAccess | undefined;
  /** Whether the running turn started with the kept sandbox; undefined when none runs. */
  readonly runningFolderTurnSandbox?: (threadId: string) => boolean | undefined;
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
    mode: THREAD_ROUTE.folder,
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
  thread: Pick<ThreadWithFolderGrant, "access" | "fullAccessSandbox">,
): AgentRunAuthority => {
  const stored = folderAccessOf(thread.access).executionPolicy;
  let strict = true;
  let level = stored;
  let keepsSandbox = thread.fullAccessSandbox === true;
  try {
    strict = reads.strict?.(threadId) !== false;
    const running = reads.runningFolderTurnAccess?.(threadId);
    if (running !== undefined) {
      level = clampTurnAccessPosture({
        requested: folderAccessOf(running).executionPolicy,
        thread: stored,
      });
    }
    keepsSandbox = keepsSandbox || reads.runningFolderTurnSandbox?.(threadId) === true;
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
  thread: Pick<ThreadWithFolderGrant, "access">,
  grant: AgentRunAuthority,
): boolean => {
  if (thread.access !== "auto" || grant.executionPolicy !== "approval-gated") return false;
  try {
    if (reads.strict?.(threadId) !== false) return false;
    const running = reads.runningFolderTurnAccess?.(threadId);
    return running === undefined || running === "auto" || running === "full-access";
  } catch {
    return false;
  }
};

/**
 * What a parent's kept approvals cover is never lent to a helper: a grant that
 * named the parent's standing approvals is wider than any helper's ceiling and
 * was refused whole, so a thread at Full access could start no helper at all.
 */
const codeParentLiveGrant = (
  executionPolicy: ThreadWithCheckout["executionPolicy"],
): AgentRunAuthority => {
  const planOnly = executionPolicy === "plan";
  return resolveAgentRunLiveParentGrant({
    mode: THREAD_ROUTE.checkout,
    filesystem: true,
    shell: !planOnly,
    git: !planOnly,
    network: !planOnly,
    tools: true,
    subagents: true,
    executionPolicy,
    permissionPersistence: "current-session",
  });
};

/**
 * A Code parent's grant to its helpers. A helper run carries a posture, not
 * the parent's sandbox choice, so a helper of a sandboxed Full access thread
 * runs at Accept edits: inside the same wall with its commands asking, never
 * at an open Full access the parent did not choose.
 */
const checkoutThreadLiveGrant = (thread: ThreadWithCheckout): AgentRunAuthority =>
  thread.executionPolicy === "full-access" && thread.fullAccessSandbox === true
    ? codeParentLiveGrant("auto-accept-edits")
    : codeParentLiveGrant(thread.executionPolicy);

/**
 * The Code parent as its running turn may use it: a turn narrowed below the
 * thread (to Plan, say) gives its children no more than the turn holds. The
 * host supplies this; without one the thread is judged as it is stored.
 */
export type CodeParentActiveTurn = (thread: ThreadWithCheckout) => ThreadWithCheckout;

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
    readonly persistence: Pick<PersistenceService, "readThread">;
    readonly runningFolderTurnAccess: (threadId: string) => FolderThreadAccess | undefined;
    readonly codeParentActiveTurn: CodeParentActiveTurn;
  },
  parentThreadId: string,
): boolean {
  try {
    const parent = readAgentThread(input.persistence, parentThreadId);
    if (parent === undefined || !hasThreadFolder(parent)) return false;
    if (hasThreadCheckout(parent))
      return input.codeParentActiveTurn(parent).executionPolicy === "full-access";
    return (input.runningFolderTurnAccess(parentThreadId) ?? parent.access) === "full-access";
  } catch {
    return false;
  }
}

type AgentRunCreationInput = {
  readonly persistence: PersistenceService;
  readonly readWindowReach: WindowReachReader;
  readonly parentThreadId: AgentRunParentThreadId;
  readonly windowId: string;
  /** A Full device has no desktop layout. Only host-resolved parent facts qualify. */
  readonly deviceParent?: { readonly mode: ThreadRoute; readonly projectId: ProjectId | null };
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
  const admits = (mode: ThreadRoute, projectId: ProjectId | null): boolean => {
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
  const thread = readAgentThread(input.persistence, input.parentThreadId);
  if (thread?.lifecycle !== "active" || !admits(threadRoute(thread), thread.projectId ?? null))
    return undefined;
  const parentRoute = {
    providerInstanceId: thread.providerInstanceId,
    modelId: thread.modelId,
    ...(thread.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
    ...reasoningFromModelOptions(thread.modelOptionValues),
    ...(thread.modelOptionValues === undefined
      ? {}
      : { modelOptionValues: thread.modelOptionValues }),
  };
  if (!hasThreadFolder(thread)) {
    const parentAuthority = defaultAgentRunAuthorityCeilingForMode(THREAD_ROUTE.text);
    const liveAuthority = folderlessThreadParentLiveGrant();
    return {
      parentMode: THREAD_ROUTE.text,
      parentAuthority,
      liveAuthority,
      workspaceParent: { threadId: String(input.parentThreadId), mode: THREAD_ROUTE.text },
      parentRoute,
    };
  }

  if (!hasThreadCheckout(thread)) {
    const project = input.persistence.readProject(thread.projectId);
    if (project?.type !== THREAD_ROUTE.folder || project.lifecycle !== "active") return undefined;
    const revision = project.bindingHistory.at(-1);
    if (revision === undefined) return undefined;
    const parentAuthority = defaultAgentRunAuthorityCeilingForMode(THREAD_ROUTE.folder);
    const liveAuthority = workParentGrantFor(input, String(thread.id), thread);
    return {
      parentMode: THREAD_ROUTE.folder,
      parentAuthority,
      liveAuthority,
      ...(workParentReviewed(input, String(thread.id), thread, liveAuthority)
        ? { parentReviewed: true }
        : {}),
      workspaceParent: {
        threadId: String(input.parentThreadId),
        mode: THREAD_ROUTE.folder,
        projectId: String(project.id),
        bindingRevisionId: String(revision.revisionId),
        canonicalRoot: project.binding.canonicalRoot,
      },
      parentRoute,
    };
  }

  const sessionThread = input.codeSessionAuthority.effectiveThread(
    input.windowId as WindowId,
    thread,
  );
  const effectiveThread = input.activeTurn?.(sessionThread) ?? sessionThread;
  const parentAuthority = defaultAgentRunAuthorityCeilingForMode(THREAD_ROUTE.checkout);
  const liveAuthority = checkoutThreadLiveGrant(effectiveThread);
  return {
    parentMode: THREAD_ROUTE.checkout,
    parentAuthority,
    liveAuthority,
    ...(isToolAllowedByAllowlist(thread.toolConstraints ?? [], "octant_agents")
      ? {}
      : { newDelegationRefusal: "This thread’s profile does not allow starting agents." }),
    ...(effectiveThread.autoApprove === true && liveAuthority.executionPolicy === "approval-gated"
      ? { parentReviewed: true }
      : {}),
    workspaceParent: {
      threadId: String(input.parentThreadId),
      mode: THREAD_ROUTE.checkout,
      projectId: String(thread.projectId),
      bindingRevisionId: String(thread.bindingRevisionId),
    },
    parentRoute,
  };
}

export function boundAgentRunLiveAuthority(
  input: {
    readonly persistence: Pick<
      PersistenceService,
      "readThreadWithCheckout" | "readThreadWithoutFolder"
    >;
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
    readonly readThreadWithFolderGrant?: FolderThreadReader;
  } & WorkParentGrantReads,
): AgentRunAuthority | undefined {
  const binding = input.executionWindows.get(input.run.requestId);
  return scheduledAgentRunLiveAuthority({
    persistence: input.persistence,
    run: input.run,
    ...(input.strict === undefined ? {} : { strict: input.strict }),
    ...(input.runningFolderTurnAccess === undefined
      ? {}
      : { runningFolderTurnAccess: input.runningFolderTurnAccess }),
    ...(input.runningFolderTurnSandbox === undefined
      ? {}
      : { runningFolderTurnSandbox: input.runningFolderTurnSandbox }),
    ...(input.readThreadWithFolderGrant === undefined
      ? {}
      : { readThreadWithFolderGrant: input.readThreadWithFolderGrant }),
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
    readonly persistence: Pick<
      PersistenceService,
      "readThreadWithCheckout" | "readThreadWithoutFolder"
    >;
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
    readonly readThreadWithFolderGrant?: FolderThreadReader;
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
    case THREAD_ROUTE.text: {
      try {
        const thread = readToolEnabledThreadWithoutFolder(
          input.persistence,
          decodeThreadId(String(input.run.parentThreadId)),
        );
        return thread?.lifecycle === "active" ? folderlessThreadParentLiveGrant() : undefined;
      } catch {
        return undefined;
      }
    }
    case THREAD_ROUTE.folder: {
      let thread: Pick<ThreadWithFolderGrant, "access" | "fullAccessSandbox"> = {
        access: DEFAULT_FOLDER_THREAD_ACCESS,
      };
      try {
        thread =
          input.readThreadWithFolderGrant?.(decodeThreadId(String(input.run.parentThreadId))) ??
          thread;
      } catch {
        thread = { access: DEFAULT_FOLDER_THREAD_ACCESS };
      }
      const grant = workParentGrantFor(input, String(input.run.parentThreadId), thread);
      return helperCeiling(
        grant,
        workParentReviewed(input, String(input.run.parentThreadId), thread, grant),
      );
    }
    case THREAD_ROUTE.checkout: {
      let checkoutThread;
      try {
        checkoutThread = input.persistence.readThreadWithCheckout(
          decodeThreadId(String(input.run.parentThreadId)),
        );
      } catch {
        return undefined;
      }
      if (checkoutThread === undefined || checkoutThread.lifecycle !== "active") return undefined;
      const sessionThread =
        input.executionWindow?.codeSessionAuthority.effectiveThread(
          input.executionWindow.windowId,
          checkoutThread,
        ) ?? checkoutThread;
      // A resume while the parent is mid-turn is bound by that turn's posture too.
      const thread = input.activeTurn?.(sessionThread) ?? sessionThread;
      const grant = checkoutThreadLiveGrant(thread);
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
  mode: ThreadRoute,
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

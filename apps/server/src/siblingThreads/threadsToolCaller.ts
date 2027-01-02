import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import type {
  ThreadWithCheckout,
  ProviderExecutionPolicy,
  ProviderInstanceId,
  ProviderModelId,
  WindowId,
  FolderThreadAccess,
  ThreadWithFolderGrant,
} from "@octant/contracts";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import type { CodePlannerToolPort } from "../checkout/codePlannerTools";
import type { createThreadsTools } from "./siblingThreadTools";

/** Asks the person on the caller's thread; the answers a card ends in. */
export type AskOnCallerThread = (
  summary: string,
  signal?: AbortSignal,
) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">;

/**
 * Who `octant_threads` acts as. A thread's own turn is the caller, and so is
 * the parent thread of a helper, which has no thread of its own: both are
 * judged by the thread's Project, window and Strict, and read with the scope
 * of the turn they stand for.
 */
export interface ThreadsToolCaller<Thread extends ThreadWithCheckout | ThreadWithFolderGrant> {
  readonly windowId: WindowId;
  readonly thread: Thread;
  /** The level the caller acts at now; Plan reads and sends nothing. */
  readonly readPosture: () => ProviderExecutionPolicy;
  /** Where a card shows; absent where nobody can be asked, so what would ask is refused. */
  readonly askApproval?: AskOnCallerThread;
  /** Whether linked computers are read too. */
  readonly hubReads: boolean;
  /**
   * The caller's level now, which a launch names a level against: the
   * thread's running turn's, or a helper's own, never its parent's Auto.
   */
  readonly callerAccess: () => FolderThreadAccess;
  /**
   * The model that receives what the tool returns, which a Project's provider
   * rule and connector history are checked against: the thread's own, or a
   * helper's, which may run on another provider than its parent.
   */
  readonly reader: {
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
  };
  /**
   * A helper standing for its parent thread. Only the thread's own turn asks
   * to move the thread to another computer, so a helper is offered no `move`.
   */
  readonly helper?: true;
}

export type FolderThreadsToolCaller = ThreadsToolCaller<ThreadWithFolderGrant> & {
  readonly operationId?: string;
};

export interface CheckoutThreadsToolCaller extends ThreadsToolCaller<ThreadWithCheckout> {
  /**
   * What only a thread's own turn has: its operation, the planner and
   * worktree move it was composed with, and the coordinator start. A helper
   * has none of them.
   */
  readonly ownTurn?: {
    readonly operationId?: string;
    readonly planner?: CodePlannerToolPort;
    readonly worktreeMove?: Parameters<typeof createThreadsTools>[0]["worktreeMove"];
  };
  /**
   * Where the turn came from, when that lets it hold its coordinator's scope.
   * A helper names none, so it reads by the ordinary rule between Projects.
   */
  readonly coordinatorScopeOrigin?: () => CoordinatorScopeOrigin | undefined;
}

export type FolderThreadsToolsFor = (caller: FolderThreadsToolCaller) => AppManagedToolSet;
export type CheckoutThreadsToolsFor = (caller: CheckoutThreadsToolCaller) => AppManagedToolSet;

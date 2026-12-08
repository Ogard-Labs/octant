import type {
  CodeThread,
  ProviderExecutionPolicy,
  WindowId,
  WorkAccess,
  WorkThread,
} from "@octant/contracts";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import type { CodePlannerToolPort } from "../code/codePlannerTools";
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
export interface ThreadsToolCaller<Thread extends CodeThread | WorkThread> {
  readonly windowId: WindowId;
  readonly thread: Thread;
  /** The level the caller acts at now; Plan reads and sends nothing. */
  readonly readPosture: () => ProviderExecutionPolicy;
  /** Where a card shows; absent where nobody can be asked, so what would ask is refused. */
  readonly askApproval?: AskOnCallerThread;
  /** Whether hub members on other computers are read too. */
  readonly hubReads: boolean;
}

export interface WorkThreadsToolCaller extends ThreadsToolCaller<WorkThread> {
  /** The caller's level now, which a launch names a level against. */
  readonly callerAccess: () => WorkAccess;
}

export interface CodeThreadsToolCaller extends ThreadsToolCaller<CodeThread> {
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
}

export type WorkThreadsToolsFor = (caller: WorkThreadsToolCaller) => AppManagedToolSet;
export type CodeThreadsToolsFor = (caller: CodeThreadsToolCaller) => AppManagedToolSet;

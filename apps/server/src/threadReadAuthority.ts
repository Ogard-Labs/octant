import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeThreadId,
  type ThreadId,
  type Thread,
  type ThreadRoute,
  type ProjectId,
  type WindowId,
} from "@octant/contracts";

/** Resolve one bare ID for an agent. The host still applies the caller's
 * grant, the current binding and provider restrictions after this lookup. */
export function readAgentThread(
  source: { readonly readThread: (id: ThreadId) => Thread | undefined },
  id: string,
): Thread | undefined {
  try {
    const thread = source.readThread(decodeThreadId(id));
    if (
      !thread ||
      thread.toolsOff ||
      thread.lifecycle === "deleted" ||
      thread.lifecycle === "deleting"
    )
      return undefined;
    return thread;
  } catch {
    return undefined;
  }
}

/** Whether a caller may open one thread, and the Project it is filed in. */
export type ThreadReadDecision =
  | { readonly kind: "readable"; readonly projectId: ProjectId | null }
  | { readonly kind: "refused" };

export type ThreadReadAuthority = (
  scopeId: WindowId,
  thread: { readonly mode: ThreadRoute; readonly threadId: string },
) => Promise<ThreadReadDecision>;

/** The same checks as opening a thread. Folder and checkout reads also need
 * the current window's Project binding. A refusal reveals no existence. */
type BoundRead = (
  scopeId: WindowId,
  threadId: ThreadId,
) => Promise<{ readonly projectId: ProjectId } | undefined>;

export interface ThreadReadPorts {
  readonly [THREAD_ROUTE.text]: (threadId: ThreadId) => Pick<Thread, "projectId" | "toolsOff">;
  readonly [THREAD_ROUTE.folder]: BoundRead;
  readonly [THREAD_ROUTE.checkout]: BoundRead;
}

export function createThreadReadAuthority(ports: ThreadReadPorts): ThreadReadAuthority {
  return async (scopeId, thread) => {
    try {
      const id = decodeThreadId(thread.threadId);
      if (thread.mode === THREAD_ROUTE.text) {
        const read = ports[THREAD_ROUTE.text](id);
        if (read.toolsOff === true) return { kind: "refused" };
        return { kind: "readable", projectId: read.projectId ?? null };
      }
      const read = await ports[thread.mode](scopeId, id);
      return read === undefined
        ? { kind: "refused" }
        : { kind: "readable", projectId: read.projectId };
    } catch {
      return { kind: "refused" };
    }
  };
}

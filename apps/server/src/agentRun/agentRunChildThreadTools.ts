import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadWithCheckout, ThreadWithFolderGrant } from "@octant/contracts";
import { folderThreadAccessOfPosture } from "@octant/domain";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import type {
  AskOnCallerThread,
  CheckoutThreadsToolsFor,
  FolderThreadsToolsFor,
} from "../siblingThreads/threadsToolCaller";
import { whileChildHolds, type AgentRunChildToolHost } from "./agentRunChildTools";

/**
 * `octant_threads` for a Work or Code helper. A helper has no thread of its
 * own, so the tool acts as its parent thread: the parent's Project, window and
 * Strict decide what it may reach and when it asks, and it reads with the
 * scope the parent's turn has. What is the helper's own is its level, which a
 * launch is judged against and which leaves Plan with nothing to act on, and
 * its model, which receives what it reads.
 */
export function childThreadsTools(input: {
  readonly host: AgentRunChildToolHost;
  readonly [THREAD_ROUTE.folder]?: {
    readonly build: FolderThreadsToolsFor;
    readonly readThread: (threadId: string) => ThreadWithFolderGrant | undefined;
  };
  readonly [THREAD_ROUTE.checkout]?: {
    readonly build: CheckoutThreadsToolsFor;
    readonly readThread: (threadId: string) => ThreadWithCheckout | undefined;
  };
}): AppManagedToolSet | undefined {
  const { host } = input;
  const windowId = host.window();
  if (windowId === undefined || host.projectId === undefined) return undefined;
  const readPosture = () => host.executionPolicy;
  // Judged at the call: a helper whose window was revoked since it started
  // has nobody to ask, and the action that would ask is refused.
  const askApproval: AskOnCallerThread = async (summary, signal) => {
    if (!host.attended()) return "unavailable";
    return await host.ask({ summary, approvalClass: "threads.manage", signal });
  };
  const hubReads = host.parentReadsHub();
  // A helper has no Auto of its own: an approval-gated helper of an Auto
  // parent launches as Ask first.
  const callerAccess = () => folderThreadAccessOfPosture(host.executionPolicy);
  const reader = host.target;
  switch (host.mode) {
    case THREAD_ROUTE.folder: {
      const tools = input[THREAD_ROUTE.folder];
      const thread = tools?.readThread(host.parentThreadId);
      if (tools === undefined || thread === undefined) return undefined;
      return whileChildHolds(
        host,
        tools.build({
          windowId,
          thread,
          readPosture,
          askApproval,
          hubReads,
          callerAccess,
          reader,
          helper: true,
        }),
      );
    }
    case THREAD_ROUTE.checkout: {
      const tools = input[THREAD_ROUTE.checkout];
      const thread = tools?.readThread(host.parentThreadId);
      if (tools === undefined || thread === undefined) return undefined;
      return whileChildHolds(
        host,
        tools.build({
          windowId,
          thread,
          readPosture,
          askApproval,
          hubReads,
          callerAccess,
          reader,
          helper: true,
        }),
      );
    }
    case THREAD_ROUTE.text:
      return undefined;
  }
}

import {
  decodeChatThreadId,
  decodeCodeThreadId,
  decodeWorkThreadId,
  type ProjectId,
  type WindowId,
} from "@octant/contracts";
import { windowAdmitsProject, type WindowReach } from "@octant/domain/shell-policy";
import { windowCanAccessWorkProject } from "../windowCodeProjectAccess";
import type { CodeHomeActivityServicePorts } from "./codeHomeActivityService";

interface StoredThread {
  readonly projectId?: ProjectId | undefined;
}

export interface ActivityThreadReaderSources {
  /** A projection can still hold a purged thread's row, so its tombstone decides. */
  readonly isPurged: (threadId: string) => boolean;
  readonly readCodeThread: (
    threadId: ReturnType<typeof decodeCodeThreadId>,
  ) => { readonly projectId: ProjectId } | undefined;
  readonly readWorkThread: (
    threadId: ReturnType<typeof decodeWorkThreadId>,
  ) => { readonly projectId: ProjectId } | undefined;
  readonly readChatThread: (
    threadId: ReturnType<typeof decodeChatThreadId>,
  ) => (StoredThread & { readonly lifecycle: string }) | undefined;
  readonly canAccessCodeProject: (windowId: WindowId, projectId: ProjectId) => boolean;
  readonly readWindowReach: (windowId: WindowId) => WindowReach | undefined;
  readonly isPairedDevice: (windowId: WindowId) => boolean;
  /** A paired device that is the host person's own, with nothing held back. */
  readonly isPersonPairedDevice: (windowId: WindowId) => boolean;
}

/**
 * Whether a window may count what a thread did. What reached GitHub is read
 * under the same Project access the Code routes use, so a window sees it only
 * while it holds that Project.
 *
 * A finished run says no more than the row the sidebar of every window on this
 * computer already has for its thread, so such a window counts it whichever
 * Project is open. Home said nothing had happened beside a sidebar of threads
 * that finished the same day. A paired device keeps the narrower rule.
 */
export function createActivityThreadReader(
  sources: ActivityThreadReaderSources,
): CodeHomeActivityServicePorts["canReadThread"] {
  return async ({ windowId, card, mode, threadId, projectId }) => {
    if (sources.isPurged(threadId)) return false;
    const listed = card === "runs" && !sources.isPairedDevice(windowId);
    if (mode === "code") {
      const thread = sources.readCodeThread(decodeCodeThreadId(threadId));
      return (
        thread !== undefined &&
        String(thread.projectId) === projectId &&
        (listed || sources.canAccessCodeProject(windowId, thread.projectId))
      );
    }
    if (mode === "work") {
      const thread = sources.readWorkThread(decodeWorkThreadId(threadId));
      return (
        thread !== undefined &&
        String(thread.projectId) === projectId &&
        (listed ||
          sources.isPersonPairedDevice(windowId) ||
          windowCanAccessWorkProject({
            workspace: sources.readWindowReach(windowId),
            projectId: thread.projectId,
          }))
      );
    }
    const thread = sources.readChatThread(decodeChatThreadId(threadId));
    if (thread === undefined || thread.lifecycle === "deleting" || thread.lifecycle === "deleted") {
      return false;
    }
    // A projectless Chat turn is the person's own; the route already admits
    // only the host person and paired devices acting as them.
    if (thread.projectId === undefined) return projectId === null;
    if (String(thread.projectId) !== projectId) return false;
    if (listed || sources.isPersonPairedDevice(windowId)) return true;
    const reach = sources.readWindowReach(windowId);
    return reach !== undefined && windowAdmitsProject(reach, "chat", thread.projectId);
  };
}

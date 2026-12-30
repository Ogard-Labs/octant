import { decodeThreadId } from "@octant/contracts/thread-id";
import { decodeProjectId } from "@octant/contracts";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  markInteraction,
  markInteractionAfterPaint,
  traceThreadSwitchReady,
} from "../polling/interactionTrace";
import { threadSurface } from "../shell/threadSurface";
import type { useShellController } from "../shell/useShellController";

interface ThreadRow {
  readonly threadId: string;
  readonly title: string;
  readonly projectId?: string | undefined;
}

interface ThreadPaneInput {
  readonly controller: Pick<ReturnType<typeof useShellController>, "pinInPane" | "openThread">;
  readonly rows: Readonly<Record<ThreadRoute, readonly ThreadRow[]>>;
  readonly wakeIfDue: Readonly<Record<ThreadRoute, (threadId: string) => void>>;
  /** Clears a Mark as unread from the thread already in front; any other thread is read as it comes in front. */
  readonly readIfInFront: Readonly<Record<ThreadRoute, (threadId: string) => void>>;
  readonly closeWorkspaceReaders: () => void;
}

/** Sidebar rows, Project overviews and menu actions all target the same pane.
 * Only selecting a listed thread acknowledges an expired snooze. Pinning it
 * must leave both the snooze and the current page alone. */
export function threadPaneActions({
  controller,
  rows,
  wakeIfDue,
  readIfInFront,
  closeWorkspaceReaders,
}: ThreadPaneInput) {
  function visit(mode: ThreadRoute, threadId: string, pin: boolean) {
    const thread = rows[mode].find((candidate) => candidate.threadId === threadId);
    if (thread === undefined) return;
    const projectId =
      thread.projectId === undefined ? undefined : decodeProjectId(thread.projectId);
    const target = { id: decodeThreadId(threadId), title: thread.title, projectId };
    if (pin) {
      void controller.pinInPane(threadSurface(mode, target), projectId);
      return;
    }
    wakeIfDue[mode](threadId);
    readIfInFront[mode](threadId);
    closeWorkspaceReaders();
    markInteraction("renderer", "thread-open-requested", threadId);
    markInteractionAfterPaint("thread-open");
    traceThreadSwitchReady(threadId);
    void controller.openThread(mode, target);
  }
  return {
    pinThreadInPane: (mode: ThreadRoute, id: string) => visit(mode, id, true),
    selectThread: (mode: ThreadRoute, id: string) => visit(mode, id, false),
  };
}

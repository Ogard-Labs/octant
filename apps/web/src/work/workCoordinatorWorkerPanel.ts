import type { ProjectId } from "@octant/contracts";
import type { CoordinatorWorkerRow, CoordinatorWorkerState } from "../code/coordinatorWorkerPanel";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";

/**
 * Live state for a Work coordinator's worker, read from the same projection
 * facts the sidebar status uses and never from agent text.
 */
export function workCoordinatorWorkerState(
  thread: Pick<ChatThreadNavigationItem, "activity" | "completedAt" | "workDone">,
): CoordinatorWorkerState {
  if (thread.activity === "attention") return "needs-you";
  if (thread.workDone === true) return "done";
  if (thread.completedAt !== undefined) return "put-away";
  return thread.activity === "working" ? "working" : "idle";
}

/**
 * The Work coordinator's workers from the window's Work thread list, newest
 * change first. Only workers visible to this window are listed.
 */
export function workCoordinatorWorkerRows(
  threads: ReadonlyArray<ChatThreadNavigationItem>,
  coordinatorThreadId: string,
  modelLabel: (thread: ChatThreadNavigationItem) => string,
): ReadonlyArray<CoordinatorWorkerRow> {
  return threads
    .filter(
      (thread) =>
        thread.coordinatorThreadId !== undefined &&
        thread.coordinatorThreadId === coordinatorThreadId &&
        thread.projectId !== undefined,
    )
    .map(
      (thread): CoordinatorWorkerRow => ({
        threadId: thread.threadId,
        title: thread.title,
        projectId: thread.projectId as ProjectId,
        state: workCoordinatorWorkerState(thread),
        modelLabel: modelLabel(thread),
        ...(thread.updatedAt === undefined ? {} : { updatedAt: thread.updatedAt }),
        ...(thread.createdAt === undefined ? {} : { createdAt: thread.createdAt }),
      }),
    )
    .sort((left, right) => (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""));
}

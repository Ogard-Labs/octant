import type { ProjectId } from "@octant/contracts";
import { listedWorkerStanding } from "../agents/coordinatorWorkers";
import {
  coordinatorWorkerProgress,
  type CoordinatorWorkerRow,
} from "../checkout/coordinatorWorkerPanel";
import type { ThreadNavigationItem } from "../shell/navigationModel";

/**
 * The Work coordinator's workers from the window's folder thread list, newest
 * change first. Only workers visible to this window are listed.
 */
export function workCoordinatorWorkerRows(
  threads: ReadonlyArray<ThreadNavigationItem>,
  coordinatorThreadId: string,
  modelLabel: (thread: ThreadNavigationItem) => string,
): ReadonlyArray<CoordinatorWorkerRow> {
  return threads
    .filter(
      (thread) =>
        thread.coordinatorThreadId !== undefined &&
        thread.coordinatorThreadId === coordinatorThreadId &&
        thread.projectId !== undefined,
    )
    .map((thread): CoordinatorWorkerRow => {
      const state = listedWorkerStanding(thread);
      return {
        threadId: thread.threadId,
        title: thread.title,
        projectId: thread.projectId as ProjectId,
        state,
        modelLabel: modelLabel(thread),
        ...coordinatorWorkerProgress(state, thread),
        ...(thread.updatedAt === undefined ? {} : { updatedAt: thread.updatedAt }),
        ...(thread.createdAt === undefined ? {} : { createdAt: thread.createdAt }),
      };
    })
    .sort((left, right) => (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""));
}

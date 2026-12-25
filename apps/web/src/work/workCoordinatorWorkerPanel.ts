import type { ProjectId } from "@octant/contracts";
import { listedWorkerStanding } from "../agents/coordinatorWorkers";
import type { CoordinatorWorkerRow } from "../code/coordinatorWorkerPanel";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";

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
        state: listedWorkerStanding(thread),
        modelLabel: modelLabel(thread),
        ...(thread.updatedAt === undefined ? {} : { updatedAt: thread.updatedAt }),
        ...(thread.createdAt === undefined ? {} : { createdAt: thread.createdAt }),
      }),
    )
    .sort((left, right) => (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""));
}

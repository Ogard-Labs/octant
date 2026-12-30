import { MAX_COORDINATOR_DIRECTION_THREADS } from "@octant/contracts";
import type { ProjectSummary } from "@octant/contracts/projects";
import { decodeThreadId, type ThreadId } from "@octant/contracts/thread-id";
import { Suspense, useMemo, useState } from "react";
import { directionDestinations } from "../checkout/threadDirection";
import type {
  CheckoutThreadController,
  ThreadsDirectedRefusal,
} from "../checkout/useCheckoutThreadController";
import type { ThreadDirectionChoice } from "../projects/ThreadDirectionDialog";
import { ThreadDirectionDialog } from "../shell/deferredSurfaces";
import { DockModuleBoundary } from "../shell/DockModuleBoundary";

/** What a person asked to review: threads, and the coordinator they were dropped on. */
export interface ThreadDirectionRequest {
  readonly threadIds: ReadonlyArray<ThreadId>;
  readonly coordinatorId?: ThreadId;
}

/**
 * The Coordinate review for threads of this computer. When the last
 * coordinator goes while it is open, it stays and says so.
 */
export function ThreadDirectionHost(props: {
  readonly request: ThreadDirectionRequest;
  readonly controller: Pick<CheckoutThreadController, "bootstrap" | "previewThreadDirection">;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly onCoordinate: (
    choice: ThreadDirectionChoice,
  ) => Promise<ThreadsDirectedRefusal | undefined>;
  readonly onClose: () => void;
}) {
  const { controller, onClose, request } = props;
  const listed = controller.bootstrap;
  // Read as the review opens: a thread that leaves the list meanwhile stays on
  // it, and the host says why it cannot be coordinated any more.
  const [threads] = useState(() =>
    request.threadIds.map((id) => ({
      id,
      title:
        listed?.threads.find((thread) => String(thread.id) === String(id))?.title ?? "A thread",
    })),
  );
  const [projectIds] = useState(
    () =>
      new Set(
        (listed?.threads ?? [])
          .filter((thread) => request.threadIds.some((id) => String(id) === String(thread.id)))
          .map((thread) => String(thread.projectId)),
      ),
  );
  const destinations = useMemo(() => {
    const found = listed === undefined ? [] : directionDestinations(listed, projectIds);
    const several = new Set(found.map(({ projectId }) => projectId)).size > 1;
    return found.map(({ id, projectId, title }) => {
      const project = props.projects.find((candidate) => String(candidate.id) === projectId)?.name;
      return { id, label: several && project !== undefined ? `${title} · ${project}` : title };
    });
  }, [listed, projectIds, props.projects]);
  return (
    <DockModuleBoundary onClose={onClose}>
      <Suspense fallback={null}>
        <ThreadDirectionDialog
          destinations={destinations}
          {...(request.coordinatorId === undefined
            ? {}
            : { destination: String(request.coordinatorId) })}
          onClose={onClose}
          onCoordinate={props.onCoordinate}
          preview={async (coordinatorId) =>
            request.threadIds.length > MAX_COORDINATOR_DIRECTION_THREADS
              ? {
                  status: "refused",
                  message: `Select at most ${String(MAX_COORDINATOR_DIRECTION_THREADS)} threads at a time.`,
                }
              : controller.previewThreadDirection(decodeThreadId(coordinatorId), request.threadIds)
          }
          threads={threads}
        />
      </Suspense>
    </DockModuleBoundary>
  );
}

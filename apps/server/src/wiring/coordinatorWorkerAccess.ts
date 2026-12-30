import {
  decodeThreadId,
  type MessageSender,
  type Project,
  type ProjectId,
  type ProviderInstanceId,
  type ProviderModelId,
  type ThreadId,
  type ThreadWithCheckout,
  type WindowId,
} from "@octant/contracts";
import { crossProjectThreadsOpen, type CoordinatorReach } from "@octant/domain";
import type { CoordinatorService } from "../coordinator/coordinatorService";

/** What the areas built before the coordinator service ask it once it exists. */
export interface CoordinatorWorkerAccess {
  /** Whether this window's person may read a Project a coordinator of theirs works in. */
  readonly personReads: (windowId: WindowId, projectId: ProjectId) => boolean;
  /** Whether a window that holds the coordinator may read facts about this worker of its. */
  readonly readableBy: (
    coordinatorThreadId: string,
    workerThreadId: string,
    windowId: WindowId,
  ) => boolean;
  /** The coordinator's workspace graph as this window may see it; absent when it may not. */
  readonly graph: (
    windowId: WindowId,
    coordinatorThreadId: ThreadId,
  ) => ReturnType<CoordinatorService["workspaceGraphSnapshot"]>;
}

export function createCoordinatorWorkerAccess(deps: {
  readonly coordinator: Pick<CoordinatorService, "scopeCoversWorker" | "workspaceGraphSnapshot">;
  readonly liveWindowIds: () => ReadonlyArray<WindowId>;
  readonly projectActive: (projectId: ProjectId) => boolean;
  readonly canAccessProject: (windowId: WindowId, projectId: ProjectId) => boolean;
  readonly readThread: (threadId: ThreadId) => ThreadWithCheckout | undefined;
}): CoordinatorWorkerAccess {
  // One of this host's live windows is its person. A paired device already
  // reaches every active Project, or none, so it gains nothing here.
  const personReads: CoordinatorWorkerAccess["personReads"] = (windowId, projectId) =>
    deps.liveWindowIds().includes(windowId) && deps.projectActive(projectId);
  return {
    personReads,
    readableBy: (coordinatorThreadId, workerThreadId, windowId) => {
      const worker = deps.readThread(decodeThreadId(workerThreadId));
      return (
        worker !== undefined &&
        deps.coordinator.scopeCoversWorker(coordinatorThreadId, workerThreadId) &&
        (deps.canAccessProject(windowId, worker.projectId) ||
          personReads(windowId, worker.projectId))
      );
    },
    graph: (windowId, coordinatorThreadId) => {
      const coordinator = deps.readThread(coordinatorThreadId);
      return coordinator === undefined || !deps.canAccessProject(windowId, coordinator.projectId)
        ? undefined
        : deps.coordinator.workspaceGraphSnapshot(String(coordinatorThreadId), {
            canViewProject: (projectId) => deps.canAccessProject(windowId, projectId),
            personReads: (projectId) => personReads(windowId, projectId),
          });
    },
  };
}

/**
 * Whether a queued message may still go, asked again as it is delivered. A
 * coordinator and its worker in two Projects that no scope joins any more are
 * two ordinary threads, so what holds for those between Projects decides.
 */
export function queuedSenderStands(
  deps: {
    readonly reach: (senderId: string, targetId: string) => CoordinatorReach | undefined;
    readonly readThread: (threadId: ThreadId) => ThreadWithCheckout | undefined;
    readonly readProject: (projectId: ProjectId) => Project | undefined;
    readonly modelAllowed: (
      project: Exclude<Project, { readonly type: "chat" }>,
      providerInstanceId: ProviderInstanceId,
      modelId: ProviderModelId,
    ) => boolean;
  },
  sender: Pick<MessageSender, "threadId">,
  targetId: string,
): boolean {
  if (sender.threadId === undefined) return true;
  const reach = deps.reach(sender.threadId, targetId);
  if (reach !== undefined) return reach !== "closed";
  const from = deps.readThread(decodeThreadId(sender.threadId));
  const target = deps.readThread(decodeThreadId(targetId));
  if (from === undefined || target === undefined) return true;
  const pair =
    String(target.coordinatorThreadId) === String(from.id) ||
    String(from.coordinatorThreadId) === String(target.id);
  if (!pair || String(from.projectId) === String(target.projectId)) return true;
  const project = deps.readProject(target.projectId);
  return (
    project !== undefined &&
    project.type !== "chat" &&
    project.lifecycle === "active" &&
    crossProjectThreadsOpen(project) &&
    deps.modelAllowed(project, from.providerInstanceId, from.modelId)
  );
}

/** Whether a helper may run on a model for a thread in a coordinator's assignment. */
export function assignmentAdmitsHelper(
  assignment: {
    readonly modelRefusal?: (
      threadId: string,
      model: { readonly providerInstanceId: string; readonly modelId: string },
    ) => string | undefined;
  },
  run: { readonly parentThreadId: unknown },
  model: { readonly providerInstanceId: unknown; readonly modelId: unknown },
): boolean {
  return (
    assignment.modelRefusal?.(String(run.parentThreadId), {
      providerInstanceId: String(model.providerInstanceId),
      modelId: String(model.modelId),
    }) === undefined
  );
}

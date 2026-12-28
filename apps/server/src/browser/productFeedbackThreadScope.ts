import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeThreadId,
  type ThreadWithCheckout,
  type ThreadWithFolderGrant,
  type Project,
  type ProjectId,
  type WindowId,
  type ThreadId,
} from "@octant/contracts";

interface Dependencies {
  readonly readThreadWithCheckout: (id: ThreadId) => ThreadWithCheckout | undefined;
  readonly readThreadWithFolderGrant: (id: ThreadId) => ThreadWithFolderGrant | undefined;
  readonly readProject: (id: ProjectId) => Project | undefined;
  readonly canUseWindow: (windowId: WindowId) => boolean;
  readonly windowHoldsProject: (
    windowId: WindowId,
    projectId: ProjectId,
    mode: FolderBoundRoute,
  ) => boolean;
}

/** Reuses the host's task, Project and local-window ownership; creates no grant. */
export function createProductFeedbackThreadScope(deps: Dependencies) {
  return (windowId: WindowId, threadId: string) => {
    const read = () => {
      try {
        if (!deps.canUseWindow(windowId)) return undefined;
        const code = deps.readThreadWithCheckout(decodeThreadId(threadId));
        const work = deps.readThreadWithFolderGrant(decodeThreadId(threadId));
        if ((code === undefined) === (work === undefined)) return undefined;
        const found =
          code === undefined
            ? work === undefined || work.lifecycle !== "active"
              ? undefined
              : { mode: THREAD_ROUTE.folder, thread: work }
            : code.lifecycle === "archived"
              ? undefined
              : { mode: THREAD_ROUTE.checkout, thread: code };
        if (found === undefined) return undefined;
        const project = deps.readProject(found.thread.projectId);
        if (
          project === undefined ||
          project.type === THREAD_ROUTE.text ||
          project.type !== found.mode ||
          project.lifecycle !== "active" ||
          !deps.windowHoldsProject(windowId, project.id, found.mode)
        )
          return undefined;
        return {
          mode: found.mode,
          proof: JSON.stringify([
            found.thread.id,
            found.thread.projectId,
            found.thread.bindingRevisionId,
            found.mode === THREAD_ROUTE.checkout
              ? [found.thread.checkoutId, found.thread.repositoryId]
              : found.thread.workingDirectory,
            project.binding,
            project.bindingHistory.at(-1)?.revisionId,
          ]),
        };
      } catch {
        return undefined;
      }
    };
    const original = read();
    if (original === undefined) return undefined;
    return {
      mode: original.mode,
      current: () => {
        const latest = read();
        return (
          latest !== undefined && latest.mode === original.mode && latest.proof === original.proof
        );
      },
    };
  };
}

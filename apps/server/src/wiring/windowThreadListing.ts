import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeThreadId } from "@octant/contracts";
import type { PersistenceService } from "../persistence/persistenceService";
import type { FolderThreadProjection } from "../work/folderThreadProjection";
import type { WorkspaceWiring } from "./workspace";

/**
 * Whether a thread is one an authenticated window's sidebar already lists: a
 * live, active text, checkout or folder thread, in an active Project when it has
 * one. A sidebar follow-up and a Full paired device's harness session both
 * need this check without requiring a pane open on the host. Neither can
 * use a Tools off thread, even when the person can see it in the sidebar.
 */
export function createThreadIsListed(deps: {
  readonly persistence: PersistenceService;
  readonly folderThreadProjection: FolderThreadProjection;
  readonly projectService: WorkspaceWiring["projectService"];
}) {
  const { persistence, folderThreadProjection, projectService } = deps;
  const purged = (threadId: string) =>
    persistence.connection
      .prepare("SELECT 1 FROM thread_purge_tombstone WHERE thread_id = ?")
      .get(threadId) !== undefined;
  const read = <T>(load: () => T): T | undefined => {
    try {
      return load();
    } catch {
      // The id belongs to another mode.
      return undefined;
    }
  };
  return (input: { readonly threadId: string; readonly windowId: string }): boolean => {
    const { threadId } = input;
    if (purged(threadId)) return false;
    const code = read(() => persistence.readThreadWithCheckout(decodeThreadId(threadId)));
    if (code !== undefined) {
      return (
        code.lifecycle === "active" &&
        projectService.hasActiveProject(code.projectId, THREAD_ROUTE.checkout)
      );
    }
    const work = read(() => folderThreadProjection.read(decodeThreadId(threadId)));
    if (work !== undefined) {
      return (
        work.lifecycle === "active" &&
        projectService.hasActiveProject(work.projectId, THREAD_ROUTE.folder)
      );
    }
    const chat = read(() => persistence.readThreadWithoutFolder(decodeThreadId(threadId)));
    if (chat === undefined || chat.lifecycle !== "active" || chat.toolsOff) return false;
    // A Chat in an archived Project keeps its own lifecycle, but the sidebar
    // shows an archived Project's name without its threads.
    return (
      chat.projectId === undefined ||
      projectService.hasActiveProject(chat.projectId, THREAD_ROUTE.text)
    );
  };
}

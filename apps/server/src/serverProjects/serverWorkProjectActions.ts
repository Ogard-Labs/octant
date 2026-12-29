import { posix } from "node:path";
import type { ProjectId, WindowId, ThreadId } from "@octant/contracts";
import type { WindowReach } from "@octant/domain/shell-policy";
import type { ThreadWithFolderGrant } from "@octant/contracts/folder-threads";
import { folderAccessOf } from "@octant/domain";
import { windowCanAccessFolderProject } from "../windowCodeProjectAccess";
import { serverWorkProjectOf } from "./serverFolderThreads";
import type { ServerProjectStore } from "./serverProjectStore";
import type { ServerWorkActionTask } from "./serverProjectActions";

/** A person's saved action uses the Work task's real server binding, never a local Project stand-in. */
export function createServerWorkActionTask(options: {
  readonly store: Pick<ServerProjectStore, "workProject">;
  readonly readThread: (id: ThreadId) => ThreadWithFolderGrant | undefined;
  readonly workspace: (id: WindowId) => WindowReach | undefined;
  readonly isWindowLive: (id: WindowId) => boolean;
  readonly isPersonPairedDevice?: (id: WindowId) => boolean;
  readonly folderThreadsEnabled: () => boolean;
}): (
  windowId: WindowId,
  projectId: ProjectId,
  threadId: ThreadId,
) => Promise<ServerWorkActionTask | undefined> {
  const authorityOf = (thread: ThreadWithFolderGrant) =>
    JSON.stringify({
      projectId: thread.projectId,
      binding: thread.bindingRevisionId,
      workingDirectory: thread.workingDirectory,
      workingFolderId: thread.workingFolderId,
      access: thread.access,
      provider: thread.providerInstanceId,
      model: thread.modelId,
      modelOptions: thread.modelOptionValues,
      handoff: thread.providerHandoff,
    });
  return async (windowId, projectId, threadId) => {
    const thread = options.readThread(threadId);
    if (thread === undefined) return undefined;
    const project = serverWorkProjectOf(options.store, thread);
    if (
      project === undefined ||
      String(thread.projectId) !== String(projectId) ||
      thread.workingFolderId !== undefined
    )
      return undefined;
    const authorityRevision = authorityOf(thread);
    const current = () => {
      const fresh = options.readThread(threadId);
      const callerReachesProject =
        options.isPersonPairedDevice?.(windowId) === true
          ? true
          : options.isWindowLive(windowId) &&
            windowCanAccessFolderProject({ workspace: options.workspace(windowId), projectId });
      return (
        fresh !== undefined &&
        fresh.lifecycle === "active" &&
        fresh.completedAt === undefined &&
        fresh.completionConfirmed !== true &&
        serverWorkProjectOf(options.store, fresh)?.folder === project.folder &&
        authorityOf(fresh) === authorityRevision &&
        options.folderThreadsEnabled() &&
        callerReachesProject
      );
    };
    if (!current()) return undefined;
    return {
      folderThreadId: thread.id,
      root: posix.resolve(project.folder, thread.workingDirectory ?? "."),
      executionPolicy: folderAccessOf(thread.access).executionPolicy,
      authorityRevision,
      current,
    };
  };
}

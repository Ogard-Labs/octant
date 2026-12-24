import { basename, join } from "node:path";
import { Schema } from "effect";
import {
  LOCAL_HOST_ID,
  WorkAccess,
  type WindowId,
  type WorkThread,
  type WorkspaceLayoutNode,
  type PaneId,
} from "@octant/contracts";
import { activePaneContext } from "@octant/domain/shell-policy";
import { defaultShellSettings, enabledModes } from "@octant/domain";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import type { PersistenceService } from "../persistence/persistenceService";
import { isRoutineHostScope } from "../routineHostScope";
import { physicalDirectoryIdentity } from "../threadWorkingDirectoryAuthority";
import type { WorkArtifactProjection } from "../work/workArtifactProjection";
import type { PreviewTarget } from "@octant/contracts/previews";

function activeWorkThread(node: WorkspaceLayoutNode, id: PaneId): WorkThread["id"] | undefined {
  if (node.kind === "split")
    return activeWorkThread(node.first, id) ?? activeWorkThread(node.second, id);
  const { surface } = node;
  return node.paneId === id &&
    surface.kind === "work-thread" &&
    (surface.hostId === undefined || surface.hostId === LOCAL_HOST_ID)
    ? surface.threadId
    : undefined;
}

const validAccess = Schema.is(WorkAccess);

/** Re-read the active local thread and its binding at the synchronous publication fence. */
export function createOfficeScope(input: {
  readonly persistence: Pick<
    PersistenceService,
    "readWindowWorkspace" | "readProject" | "readShellSettings"
  >;
  readonly artifacts: Pick<WorkArtifactProjection, "snapshot">;
  readonly readThread: (id: WorkThread["id"]) => WorkThread | undefined;
  readonly runningAccess: (id: string) => WorkAccess | undefined;
}) {
  const { persistence } = input;
  return (windowId: WindowId, target: PreviewTarget, path: string): string | undefined => {
    const workspace = persistence.readWindowWorkspace(windowId)?.workspace;
    if (
      isRoutineHostScope(windowId) ||
      workspace?.windowId !== windowId ||
      workspace.activeMode !== "work" ||
      !enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
        "work",
      )
    )
      return;
    const pane = activePaneContext(workspace, "work");
    const id = activeWorkThread(workspace.layouts.work, workspace.activePaneIds.work);
    if (!id || pane.host !== LOCAL_HOST_ID || pane.projectId !== target.projectId) return;
    const project = persistence.readProject(target.projectId);
    if (
      project?.type !== "work" ||
      project.lifecycle !== "active" ||
      project.binding.canonicalRoot !== pane.boundRoot
    )
      return;
    const revision = project.bindingHistory.at(-1);
    const thread = input.readThread(id);
    const running = input.runningAccess(id);
    if (
      !revision ||
      revision.currentBinding.canonicalRoot !== project.binding.canonicalRoot ||
      thread?.id !== id ||
      thread.lifecycle !== "active" ||
      thread.projectId !== project.id ||
      thread.bindingRevisionId !== revision.revisionId ||
      thread.completionConfirmed ||
      thread.completedAt !== undefined ||
      thread.markedDoneAt !== undefined ||
      !validAccess(thread.access) ||
      thread.access === "plan" ||
      (running !== undefined && (!validAccess(running) || running === "plan"))
    )
      return;
    const main = physicalDirectoryIdentity(project.binding.canonicalRoot);
    const root = approvedWorkingFolderRoot(project, thread.workingFolderId);
    const selected = root && physicalDirectoryIdentity(root);
    if (!main || !selected) return;
    // An ordinary listing and a recorded artifact can refer to the same file.
    // Keep the journaled version on its own mutation path, including across Project aliases.
    for (const entry of input.artifacts.snapshot().values()) {
      if (entry.deleted || basename(entry.relativePath) !== target.displayName) continue;
      const owner =
        entry.projectId === project.id ? project : persistence.readProject(entry.projectId);
      const folder =
        owner?.type === "work" && approvedWorkingFolderRoot(owner, entry.workingFolderId);
      if (folder && join(folder, entry.relativePath) === path) return;
    }
    return JSON.stringify([
      windowId,
      workspace.activePaneIds.work,
      id,
      revision.revisionId,
      main,
      selected,
      thread.workingFolderId,
      thread.workingDirectory,
    ]);
  };
}

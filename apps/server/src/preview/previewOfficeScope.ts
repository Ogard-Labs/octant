import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { closeSync, constants, fstatSync } from "node:fs";
import { basename, join } from "node:path";
import { Schema } from "effect";
import {
  LOCAL_HOST_ID,
  ProviderExecutionPolicy,
  FolderThreadAccess,
  type CodeCheckoutIdentity,
  type ThreadWithCheckout,
  type WorkspaceTab,
  type WindowId,
  type ThreadWithFolderGrant,
  type WorkspaceLayoutNode,
  type PaneId,
  type ThreadId,
} from "@octant/contracts";
import { activePaneContext } from "@octant/domain/shell-policy";
import { authorizeCodeOperation, defaultShellSettings, enabledModes } from "@octant/domain";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import { openConfinedPathSync } from "../confinedPathOpen";
import type { PersistenceService } from "../persistence/persistenceService";
import { isRoutineHostScope } from "../routineHostScope";
import { physicalDirectoryIdentity } from "../threadWorkingDirectoryAuthority";
import type { WorkArtifactProjection } from "../folder/workArtifactProjection";
import type { PreviewTarget } from "@octant/contracts/previews";

function physicalFileIdentity(path: string): string | undefined {
  try {
    const fd = openConfinedPathSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const file = fstatSync(fd, { bigint: true });
      return file.isFile() ? `${file.dev}:${file.ino}` : undefined;
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

function activeThread(
  node: WorkspaceLayoutNode,
  id: PaneId,
): Extract<WorkspaceTab, { kind: "thread"; mode: FolderBoundRoute }> | undefined {
  if (node.kind === "split") return activeThread(node.first, id) ?? activeThread(node.second, id);
  const { surface } = node;
  return node.paneId === id &&
    surface.kind === "thread" &&
    surface.mode !== THREAD_ROUTE.text &&
    (surface.hostId === undefined || surface.hostId === LOCAL_HOST_ID)
    ? surface
    : undefined;
}

const validAccess = Schema.is(FolderThreadAccess);
const validPolicy = Schema.is(ProviderExecutionPolicy);

/** Re-read the active local thread and its binding at the synchronous publication fence. */
export function createOfficeScope(input: {
  readonly persistence: Pick<
    PersistenceService,
    "readWindowWorkspace" | "readProject" | "readShellSettings" | "readThreadWithCheckout"
  >;
  readonly effectiveCode: (
    windowId: WindowId,
    thread: ThreadWithCheckout,
  ) => ProviderExecutionPolicy | undefined;
  readonly artifacts: Pick<WorkArtifactProjection, "snapshot">;
  readonly readThread: (id: ThreadId) => ThreadWithFolderGrant | undefined;
  readonly runningAccess: (id: string) => FolderThreadAccess | undefined;
}) {
  const { persistence } = input;
  return (
    windowId: WindowId,
    target: PreviewTarget,
    path: string,
    checkout?: CodeCheckoutIdentity,
  ): string | undefined => {
    const mode =
      target.checkoutThreadId === undefined ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout;
    const workspace = persistence.readWindowWorkspace(windowId)?.workspace;
    if (
      isRoutineHostScope(windowId) ||
      workspace?.windowId !== windowId ||
      workspace.activeMode !== mode ||
      !enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
        mode,
      )
    )
      return;
    const pane = activePaneContext(workspace, mode);
    const paneId = workspace.activePaneIds[mode];
    const surface = activeThread(workspace.layouts[mode], paneId);
    if (
      surface?.mode !== mode ||
      pane.host !== LOCAL_HOST_ID ||
      pane.projectId !== target.projectId
    )
      return;
    const project = persistence.readProject(target.projectId);
    if (
      project?.type !== mode ||
      project.id !== target.projectId ||
      project.lifecycle !== "active" ||
      project.binding.canonicalRoot !== pane.boundRoot
    )
      return;
    const revision = project.bindingHistory.at(-1);
    const thread =
      surface.mode === THREAD_ROUTE.checkout
        ? persistence.readThreadWithCheckout(surface.threadId)
        : input.readThread(surface.threadId);
    if (
      !revision ||
      revision.currentBinding.canonicalRoot !== project.binding.canonicalRoot ||
      thread?.id !== surface.threadId ||
      thread.lifecycle !== "active" ||
      thread.projectId !== project.id ||
      thread.bindingRevisionId !== revision.revisionId ||
      thread.completedAt !== undefined ||
      thread.markedDoneAt !== undefined
    )
      return;
    if ("checkoutId" in thread) {
      if (
        thread.id !== target.checkoutThreadId ||
        checkout?.id !== thread.checkoutId ||
        checkout.repositoryId !== thread.repositoryId ||
        checkout.kind === "remote-root" ||
        checkout.availability !== "available" ||
        !validPolicy(thread.executionPolicy) ||
        thread.executionPolicy === "plan"
      )
        return;
      const posture = input.effectiveCode(windowId, thread);
      if (
        !validPolicy(posture) ||
        authorizeCodeOperation({
          actor: "local-user",
          initiator: "user",
          operation: "edit",
          posture,
        }).decision !== "allow"
      )
        return;
    } else {
      const running = input.runningAccess(thread.id);
      if (
        mode !== THREAD_ROUTE.folder ||
        thread.completionConfirmed ||
        !validAccess(thread.access) ||
        thread.access === "plan" ||
        (running !== undefined && (!validAccess(running) || running === "plan"))
      )
        return;
    }
    const main = physicalDirectoryIdentity(project.binding.canonicalRoot);
    const root = approvedWorkingFolderRoot(project, thread.workingFolderId);
    const selected = root && physicalDirectoryIdentity(root);
    if (!main || !selected) return;
    // An ordinary listing and a recorded artifact can refer to the same file.
    // Keep the journaled version on its own mutation path, including across Project aliases.
    const name = basename(path).normalize("NFD").toUpperCase();
    let identity: string | undefined;
    for (const entry of input.artifacts.snapshot().values()) {
      if (entry.deleted || basename(entry.relativePath).normalize("NFD").toUpperCase() !== name)
        continue;
      const owner =
        entry.projectId === project.id ? project : persistence.readProject(entry.projectId);
      const folder =
        owner?.type === THREAD_ROUTE.folder &&
        approvedWorkingFolderRoot(owner, entry.workingFolderId);
      if (!folder) continue;
      const recorded = join(folder, entry.relativePath);
      if (recorded === path) return;
      // Case and normalization can differ in any component on the same
      // volume. Open the projection's canonical relative path directly
      // beneath the approved root so a substituted link cannot redirect it.
      identity ??= physicalFileIdentity(path);
      if (!identity || physicalFileIdentity(recorded) === identity) return;
    }
    return JSON.stringify([
      windowId,
      paneId,
      thread.id,
      revision.revisionId,
      main,
      selected,
      thread.workingFolderId,
      thread.workingDirectory,
      ...(checkout
        ? [
            checkout.id,
            checkout.repositoryId,
            checkout.kind,
            checkout.kind === "managed-worktree" ? checkout.ownershipReceiptId : undefined,
            checkout.head,
          ]
        : []),
    ]);
  };
}

import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { basename } from "node:path";
import type { Project, ProjectId, ProjectWorkingFolderId, FolderProject } from "@octant/contracts";
import type { PreviewTarget } from "@octant/contracts/previews";
import { classifyFileMentionExtraFolderPath, projectExtraFolderRoots } from "@octant/domain";
import { approvedWorkingFolderId, approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import { FilePreviewRefs, type FilePreviewTarget } from "../preview/filePreviewRefs";

export type WorkFilePreviewTarget = FilePreviewTarget;

/** Capture the binding from the same snapshot that authorized the listing or citation. */
export class WorkFilePreviewRefs extends FilePreviewRefs<{
  readonly folderId: ProjectWorkingFolderId;
  readonly relativePath: string;
}> {
  mint(projectId: ProjectId, path: string, project: FolderProject): WorkFilePreviewTarget {
    const placed = path.startsWith("/")
      ? classifyFileMentionExtraFolderPath(path, projectExtraFolderRoots(project))
      : { kind: "in-folder" as const, folder: project.binding.canonicalRoot, path };
    const folderId =
      placed.kind === "in-folder" ? approvedWorkingFolderId(project, placed.folder) : undefined;
    if (project.id !== projectId || placed.kind !== "in-folder" || folderId === undefined) {
      throw new Error("The listed file has no bound working folder.");
    }
    return this.remember(projectId, { folderId, relativePath: placed.path });
  }

  resolveFile(project: Project | undefined, target: PreviewTarget) {
    if (
      project?.type !== THREAD_ROUTE.folder ||
      project.lifecycle !== "active" ||
      project.id !== target.projectId ||
      target.kind !== "file" ||
      target.checkoutThreadId !== undefined
    )
      return undefined;
    const record = this.lookup(target);
    if (record === undefined || basename(record.relativePath) !== target.displayName)
      return undefined;
    const folder = approvedWorkingFolderRoot(project, record.folderId);
    if (folder === undefined) return undefined;
    return { folder, relativePath: record.relativePath, displayName: target.displayName };
  }
}

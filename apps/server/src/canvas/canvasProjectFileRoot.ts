import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import type {
  Project,
  ProjectId,
  ProjectWorkingFolderId,
  ThreadWorkingDirectory,
} from "@octant/contracts";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";

/** The Canvas's own thread, as its provenance names it. */
export interface CanvasProjectFileOwner {
  readonly projectId: ProjectId;
  readonly mode: FolderBoundRoute;
  readonly threadId: string;
}

/**
 * The folder `@` in a Canvas document lists: the one a file cited in the
 * Canvas's thread opens from first, so a path the search offers opens the
 * same file. A checkout thread's is its own checkout, a managed worktree
 * included; a folder thread's is its working folder and the sub-folder it
 * works in. A thread of another Project, or one whose checkout is not this
 * thread's now, has none.
 */
export async function canvasProjectFileRoot(
  owner: CanvasProjectFileOwner,
  sources: {
    readonly readProject: (projectId: ProjectId) => Project | undefined;
    readonly readThreadWithFolderGrant: (threadId: string) =>
      | {
          readonly projectId: ProjectId;
          readonly workingFolderId?: ProjectWorkingFolderId | undefined;
          readonly workingDirectory?: ThreadWorkingDirectory | undefined;
        }
      | undefined;
    /** The checkout an active checkout thread is bound to now, or undefined. */
    readonly codeCheckoutRoot: (threadId: string, projectId: string) => Promise<string | undefined>;
  },
): Promise<string | undefined> {
  const project = sources.readProject(owner.projectId);
  if (project === undefined || project.type !== owner.mode || project.lifecycle !== "active") {
    return undefined;
  }
  if (owner.mode === THREAD_ROUTE.checkout) {
    return sources.codeCheckoutRoot(owner.threadId, String(owner.projectId));
  }
  if (project.type !== THREAD_ROUTE.folder) return undefined;
  const thread = sources.readThreadWithFolderGrant(owner.threadId);
  if (thread === undefined || String(thread.projectId) !== String(owner.projectId)) {
    return undefined;
  }
  // As a cited file opens: the thread's working folder when it is still
  // approved, the Project's own folder otherwise, then the sub-folder.
  const base =
    approvedWorkingFolderRoot(project, thread.workingFolderId) ?? project.binding.canonicalRoot;
  const below = thread.workingDirectory;
  if (below === undefined || below === ".") return base;
  const root = resolve(base, below);
  // Where both really lead, so a link in the sub-folder's path cannot take
  // the listing past the folder the thread was given. A sub-folder that is
  // gone, or that leads outside, leaves the folder itself. The listing reads
  // the real path the check approved, never the written one, so a link
  // swapped in after the check cannot move it.
  const [realBase, realRoot] = await Promise.all([
    realpath(base).catch(() => undefined),
    realpath(root).catch(() => undefined),
  ]);
  if (realBase === undefined || realRoot === undefined) return base;
  const inside = relative(realBase, realRoot);
  return inside === "" || inside.startsWith("..") || isAbsolute(inside) ? base : realRoot;
}

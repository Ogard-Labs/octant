import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { DesktopLeaseOwner, DesktopRecipe, Project, ProjectId } from "@octant/contracts";

/**
 * The recipe a lease owner's thread leases from: the one its Code or Work
 * Project stores, read afresh on every call so a person's save or removal
 * applies to the next lease command and the next sweep. An archived Project
 * leases nothing, so its running leases end as `recipe-removed` at the next
 * sweep.
 */
export function readProjectDesktopRecipe(input: {
  readonly owner: DesktopLeaseOwner;
  readonly checkoutThreadProject: (threadId: string) => ProjectId | undefined;
  readonly folderThreadProject?: (threadId: string) => ProjectId | undefined;
  readonly readProject: (projectId: ProjectId) => Project | undefined;
}): DesktopRecipe | undefined {
  const projectId =
    input.owner.mode === THREAD_ROUTE.checkout
      ? input.checkoutThreadProject(input.owner.threadId)
      : input.folderThreadProject?.(input.owner.threadId);
  if (projectId === undefined) return undefined;
  const project = input.readProject(projectId);
  if (project === undefined || project.lifecycle !== "active") return undefined;
  if (input.owner.mode === THREAD_ROUTE.checkout && project.type === THREAD_ROUTE.checkout)
    return project.desktopRecipe;
  if (input.owner.mode === THREAD_ROUTE.folder && project.type === THREAD_ROUTE.folder)
    return project.desktopRecipe;
  return undefined;
}

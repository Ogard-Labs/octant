import type { WindowWorkspace } from "@octant/contracts";
import { THREAD_ROUTES } from "@octant/contracts/thread-protocol";
import { admissionSet } from "@octant/domain/shell-policy";

/**
 * Whether this window may read the usage of one Project, or of what is in none.
 * It is the host's own rule for these reads: the Projects the window is in, or,
 * for a window in none, only what belongs to no Project. A filter that offered
 * more would be refused, or answered with nothing.
 */
export function usageReach(
  workspace: WindowWorkspace | undefined,
): (projectId: string | null | undefined) => boolean {
  const projects = new Set(
    workspace === undefined
      ? []
      : THREAD_ROUTES.flatMap((mode) => admissionSet(workspace, mode).map(String)),
  );
  return (projectId) =>
    projects.size === 0
      ? projectId === undefined || projectId === null
      : projectId !== undefined && projectId !== null && projects.has(String(projectId));
}

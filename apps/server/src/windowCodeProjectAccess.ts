import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ProjectId } from "@octant/contracts";
import { windowAdmitsProject, type WindowReach } from "@octant/domain/shell-policy";

/**
 * Decide whether an authenticated window may reach a checkout Project.
 *
 * Binding is taken from the window's own persisted workspace, never from a
 * caller-supplied scope: the window's lead Project, the Projects of the panes
 * it shows, and those of the threads on the Zen desk in front of it. A window showing only Project A must not drive Project B's
 * terminals or turns even when B is an active checkout Project on this host. An unbound window — the default workspace, and any window that has not
 * persisted a checkout Project — cannot list or drive those terminals and turns
 * either. First-run still binds a Project through the Project catalog and
 * shell context switch; that bind is the authority transition, not Code
 * bootstrap listing every active Project.
 */
export function windowCanAccessCheckoutProject(input: {
  readonly workspace: WindowReach | undefined;
  readonly projectId: ProjectId;
  readonly hasActiveCheckoutProject: (projectId: ProjectId) => boolean;
}): boolean {
  const workspace = input.workspace;
  if (workspace === undefined) return false;
  return (
    windowAdmitsProject(workspace, THREAD_ROUTE.checkout, input.projectId) &&
    input.hasActiveCheckoutProject(input.projectId)
  );
}

/**
 * Decide whether an authenticated window may reach a folder Project's terminal:
 * the folder Project its own persisted workspace binds, never one a caller
 * names, exactly as {@link windowCanAccessCheckoutProject} decides for Code.
 */
export function windowCanAccessFolderProject(input: {
  readonly workspace: WindowReach | undefined;
  readonly projectId: ProjectId;
}): boolean {
  return (
    input.workspace !== undefined &&
    windowAdmitsProject(input.workspace, THREAD_ROUTE.folder, input.projectId)
  );
}

import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ProjectId } from "@octant/contracts";

/**
 * Whether a window can open a Project, judged by the rule that decides which
 * of the Project's threads it can open, so the two never disagree. A Chat
 * Project is the window's own Chat context; a folder Project is any active one,
 * since every window lists every active folder Project's threads; a checkout Project
 * is what the checkout Project access rule admits. A paired device is judged under
 * its own scope: it holds no Chat context, and the Code rule gives it the
 * active checkout Projects its overview reads cover.
 */
export function windowCanOpenProject(input: {
  readonly project:
    | {
        readonly id: ProjectId;
        readonly type: ThreadRoute;
        readonly lifecycle: string;
      }
    | undefined;
  /** Whether the window's Chat layout reaches a Project; absent for a principal with no window. */
  readonly admitsFolderlessThread: ((projectId: ProjectId) => boolean) | undefined;
  readonly canAccessCheckoutProject: (projectId: ProjectId) => boolean;
}): boolean {
  const { project, admitsFolderlessThread } = input;
  if (project === undefined) return false;
  switch (project.type) {
    case THREAD_ROUTE.text:
      return admitsFolderlessThread !== undefined && admitsFolderlessThread(project.id);
    case THREAD_ROUTE.folder:
      return project.lifecycle === "active";
    case THREAD_ROUTE.checkout:
      return input.canAccessCheckoutProject(project.id);
  }
}

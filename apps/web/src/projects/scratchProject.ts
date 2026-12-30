import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ProjectOrigin, ProjectSummary } from "@octant/contracts/projects";

export const SCRATCH_PROJECT_GROUP_LABEL = "No Project";

/**
 * A Project the host made in a new scratch folder for one thread started
 * with No Project. Lists group these threads under the single No Project row
 * rather than offering their folders where real Projects appear.
 */
export function isScratchProject(
  project:
    | { readonly type: ProjectSummary["type"]; readonly origin?: ProjectOrigin | undefined }
    | undefined,
): boolean {
  return (
    project !== undefined && project.type !== THREAD_ROUTE.text && project.origin === "scratch"
  );
}

/** Filters scratch Projects out of real-Project pickers, switchers, and lists. */
export function listedProjects<T extends ProjectSummary>(
  projects: ReadonlyArray<T>,
): ReadonlyArray<T> {
  return projects.filter((project) => !isScratchProject(project));
}

/**
 * Project id -> display name map for surfaces that fall back to "No Project"
 * when an id is absent (Inbox, Review, sidebar, search). Scratch Projects are
 * omitted so their threads join the single No Project group.
 */
export function listedProjectNames(
  projects: ReadonlyArray<ProjectSummary>,
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const project of projects) {
    if (isScratchProject(project)) continue;
    names.set(String(project.id), project.name);
  }
  return names;
}

/**
 * Project id -> display name map for surfaces that expect an explicit name for
 * every known Project id (Agents, Usage). Scratch Projects map to "No Project".
 */
export function projectNamesWithNoProject(
  projects: ReadonlyArray<ProjectSummary>,
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const project of projects) {
    names.set(
      String(project.id),
      isScratchProject(project) ? SCRATCH_PROJECT_GROUP_LABEL : project.name,
    );
  }
  return names;
}

/** What No Project does, one line wherever a thread's Project is picked. */
export const START_WITHOUT_PROJECT = "Start without a Project";

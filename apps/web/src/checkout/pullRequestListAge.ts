import type {
  CodeProjectPullRequestConnection,
  CodeProjectPullRequestFreshness,
  CodeProjectPullRequestView,
} from "@octant/contracts";
import { pullRequestReadDueWhenOpened } from "@octant/domain/code-project-pull-request-cadence-policy";

/** How current one Project's part of the list is; the list's own word where the host says no more. */
export function projectFreshnessFor(
  view: CodeProjectPullRequestView,
  projectId: CodeProjectPullRequestConnection["projectId"],
): CodeProjectPullRequestFreshness {
  const entry = view.projectFreshness?.find(
    (candidate) => String(candidate.projectId) === String(projectId),
  );
  return entry?.freshness ?? view.freshness;
}

/**
 * Whether a window may have every listed Project read unasked. Without GitHub
 * it may not while a Project is on GitHub: the refusal would empty the list.
 */
export function mayReadListedProjects(
  view: CodeProjectPullRequestView,
  githubReadable: boolean,
): boolean {
  return (
    githubReadable ||
    view.projects.every((project) => project.kind !== "connected" || project.forge !== undefined)
  );
}

/**
 * Whether opening the list has anything to ask for. The host decides again,
 * Project by Project; this only saves asking about a list read a moment ago.
 */
export function pullRequestListReadDue(view: CodeProjectPullRequestView, nowMs: number): boolean {
  return view.projects.some(
    (project) =>
      project.kind === "connected" &&
      pullRequestReadDueWhenOpened({
        freshness: projectFreshnessFor(view, project.projectId),
        nowMs,
      }),
  );
}

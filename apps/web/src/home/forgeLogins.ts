import type { CodeProjectPullRequestRow, CodeProjectPullRequestView } from "@octant/contracts";

/**
 * Who the person is on each forge: GitHub's login for GitHub rows, and for a
 * merge request the login glab holds on that Project's GitLab address.
 */
export interface ViewerLogins {
  /** Absent while GitHub's pull requests cannot be read here. */
  readonly github: string | undefined;
  /**
   * Login by GitLab address, from the GitLab connection's reading on
   * Settings › Integrations.
   */
  readonly gitlabByHost?: ReadonlyMap<string, string>;
  /** Each GitLab Project's address, from the snapshot's connections. */
  readonly gitlabHostByProject?: ReadonlyMap<string, string>;
}

/** Each connected GitLab Project's address, which its merge requests are read on. */
export function gitlabHostsByProject(
  view: Pick<CodeProjectPullRequestView, "projects">,
): ReadonlyMap<string, string> {
  const hosts = new Map<string, string>();
  for (const project of view.projects) {
    if (project.kind === "connected" && project.forge !== undefined && project.host) {
      hosts.set(String(project.projectId), project.host);
    }
  }
  return hosts;
}

/** The login a row counts as the person's by, or undefined when none is known. */
export function viewerLoginOf(
  row: Pick<CodeProjectPullRequestRow, "projectId" | "forge">,
  logins: ViewerLogins,
): string | undefined {
  if (row.forge === undefined) return logins.github;
  const host = logins.gitlabHostByProject?.get(String(row.projectId));
  return host === undefined ? undefined : logins.gitlabByHost?.get(host);
}

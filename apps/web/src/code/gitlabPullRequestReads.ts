import { createGitlabClient, type GitlabClientOptions } from "@octant/client-runtime/gitlab-client";
import type { CodeProjectPullRequestForge } from "@octant/contracts";
import type { GitlabConnectionSnapshot } from "@octant/contracts/gitlab-connection";

/** What the Pull requests views need to show GitLab merge requests. */
export interface GitlabPullRequestReads {
  /** Sent with each pull-request read and refresh, so the host includes GitLab. */
  readonly forges: ReadonlyArray<CodeProjectPullRequestForge>;
  /**
   * The GitLab connection's reading (Settings › Integrations): each address's
   * sign-in line and login.
   */
  readonly readConnection: () => Promise<GitlabConnectionSnapshot>;
}

/**
 * GitLab for a window on this computer only. Its host is the same build, so it
 * knows the `forges` field; an older host strictly refuses a read that names
 * it. The GitLab routes refuse every other window, and a base URL that is not
 * this computer's leaves the views GitHub's alone.
 */
export function gitlabPullRequestReads(
  port: GitlabClientOptions,
): GitlabPullRequestReads | undefined {
  try {
    const client = createGitlabClient(port);
    return { forges: ["gitlab"], readConnection: () => client.connection() };
  } catch {
    return undefined;
  }
}

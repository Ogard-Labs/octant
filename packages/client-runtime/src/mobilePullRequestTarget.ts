import type { MobilePullRequestSwitchTarget } from "./mobilePullRequestsClient";

/** A host predating GitLab may ignore the forge field and answer for a GitHub repository. */
export function sameMobilePullRequest(
  a: MobilePullRequestSwitchTarget,
  b: MobilePullRequestSwitchTarget,
): boolean {
  return (
    a.forge === b.forge &&
    a.projectId === b.projectId &&
    a.number === b.number &&
    a.repositoryOwner.toLowerCase() === b.repositoryOwner.toLowerCase() &&
    a.repositoryName.toLowerCase() === b.repositoryName.toLowerCase()
  );
}

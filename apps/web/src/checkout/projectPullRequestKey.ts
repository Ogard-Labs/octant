import type { CodeProjectPullRequestForgeTarget } from "@octant/contracts";

/** How a row's number is written: `!12` for a GitLab merge request, `#12` otherwise. */
export function pullRequestReference(
  row: Pick<CodeProjectPullRequestForgeTarget, "forge" | "number">,
): string {
  return `${row.forge === "gitlab" ? "!" : "#"}${String(row.number)}`;
}

/** A row as labels name it: "merge request !12" on GitLab, "pull request #12" otherwise. */
export function pullRequestLabel(
  row: Pick<CodeProjectPullRequestForgeTarget, "forge" | "number">,
): string {
  return `${row.forge === "gitlab" ? "merge request" : "pull request"} ${pullRequestReference(row)}`;
}

export function pullRequestRef(target: CodeProjectPullRequestForgeTarget): string {
  return `${target.repositoryOwner}/${target.repositoryName}${pullRequestReference(target)}`;
}

/**
 * The one key a Project pull-request row and the shell's selected pull request
 * share, so a row can mark itself selected wherever the selection was made.
 */
export function projectPullRequestKey(identity: CodeProjectPullRequestForgeTarget): string {
  return `${String(identity.projectId)}:${pullRequestRef(identity)}`;
}

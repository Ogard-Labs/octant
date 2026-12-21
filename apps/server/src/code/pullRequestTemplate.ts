import type { CodeDeliveryTarget } from "@octant/contracts";
import { parseGithubRemote } from "@octant/domain/github-remote-identity";
import type { GitObservation } from "./gitObservationPort";
import type { GitService } from "./gitService";

export const PULL_REQUEST_TEMPLATE_MAX_BYTES = 16_384;
export const GITHUB_PULL_REQUEST_TEMPLATE_PATHS = [
  ".github/pull_request_template.md",
  "pull_request_template.md",
  "docs/pull_request_template.md",
] as const;

export type PullRequestTemplateRead =
  | {
      readonly status: "found";
      readonly path: string;
      readonly baseRef: string;
      readonly text: string;
    }
  | { readonly status: "none"; readonly baseRef: string }
  | { readonly status: "unavailable"; readonly reason: "base-not-fetched" | "unreadable" };

type TemplateTarget = Pick<
  CodeDeliveryTarget,
  "proposedBaseRepository" | "proposedBaseBranch" | "remoteName"
>;

export function templateBaseRefs(
  target: TemplateTarget,
  remotes: GitObservation["remotes"],
  admittedHosts: ReadonlySet<string>,
): readonly string[] {
  const { remoteName, proposedBaseRepository, proposedBaseBranch } = target;
  const matching = remotes.flatMap(({ name, fetchUrl }) => {
    const remote = parseGithubRemote(fetchUrl, admittedHosts);
    if (remote.status !== "resolved") return [];
    const { owner, name: repository } = remote.identity;
    return `${owner}/${repository}`.toLowerCase() === proposedBaseRepository.toLowerCase()
      ? [name]
      : [];
  });
  const names =
    matching.length === 0 || matching.includes(remoteName)
      ? [remoteName, ...matching.filter((name) => name !== remoteName)]
      : matching;
  return [
    ...names.map((name) => `refs/remotes/${name}/${proposedBaseBranch}`),
    `refs/heads/${proposedBaseBranch}`,
  ];
}

/** Only a missing ref permits a fallback. Once a tree resolves it owns the answer. */
export async function readPullRequestTemplate(
  git: Pick<GitService, "observeRemotes" | "readCommittedTextFile">,
  {
    checkoutRoot,
    target,
    admittedHosts,
    paths = GITHUB_PULL_REQUEST_TEMPLATE_PATHS,
  }: {
    readonly checkoutRoot: string;
    readonly target: TemplateTarget;
    readonly admittedHosts: ReadonlySet<string>;
    readonly paths?: readonly string[];
  },
  signal?: AbortSignal,
): Promise<PullRequestTemplateRead> {
  const remotes = await git.observeRemotes(checkoutRoot, signal);
  if (remotes === undefined) return { status: "unavailable", reason: "unreadable" };
  for (const baseRef of templateBaseRefs(target, remotes, admittedHosts)) {
    const result = await git.readCommittedTextFile(
      { checkoutRoot, ref: baseRef, paths, maxBytes: PULL_REQUEST_TEMPLATE_MAX_BYTES },
      signal,
    );
    if (result?.status === "no-ref") continue;
    if (result?.status === "found") return { ...result, baseRef };
    if (result?.status === "absent") return { status: "none", baseRef };
    return { status: "unavailable", reason: "unreadable" };
  }
  return { status: "unavailable", reason: "base-not-fetched" };
}

import type { CodeCheckoutHead, CodeDeliveryTarget, UtcTimestamp } from "@octant/contracts";

/**
 * Where a thread the host starts in a Project delivers by default: the branch
 * that Project's own checkout stands on. The host reads it, so no client and
 * no other Project's thread chooses it.
 */
export function projectDeliveryTarget(
  project: { readonly name: string },
  head: CodeCheckoutHead,
  confirmedAt: UtcTimestamp,
): CodeDeliveryTarget {
  const base = head.kind === "branch" ? head.name : head.kind === "detached" ? head.oid : "HEAD";
  return {
    branchIntent: head.kind === "detached" ? "HEAD" : base,
    proposedBaseBranch: base,
    remoteName: "origin",
    proposedBaseRepository: `local/${project.name}`,
    outcomeKind: "local-implementation",
    confirmedAt,
  };
}

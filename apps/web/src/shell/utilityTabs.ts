import {
  RIGHT_UTILITY_DOCK_SURFACES,
  type RightUtilityDockSurfaceId,
  type RightUtilityDockTabDescriptor,
} from "./rightUtilityDockModel";
import type { PullRequestIdentity } from "../checkout/PullRequestActionsMenu";
import type { ThreadUtilityDockTab } from "./rightUtilityDockSelection";

export function describeUtilityTabs(
  tabs: ReadonlyArray<ThreadUtilityDockTab>,
): ReadonlyArray<RightUtilityDockTabDescriptor> {
  const totals = new Map<RightUtilityDockSurfaceId, number>();
  // GitLab writes a merge request as !12 (#12 is an issue there), so a GitHub
  // #12 and a GitLab !12 are told apart without the repository name.
  const reference = (pullRequest: PullRequestIdentity) =>
    `${pullRequest.forge === "gitlab" ? "!" : "#"}${String(pullRequest.number)}`;
  const pullRequestNumbers = new Map<string, number>();
  for (const tab of tabs) {
    totals.set(tab.surface, (totals.get(tab.surface) ?? 0) + 1);
    if (tab.surface === "pull-request" && tab.pullRequest !== undefined) {
      const n = reference(tab.pullRequest);
      pullRequestNumbers.set(n, (pullRequestNumbers.get(n) ?? 0) + 1);
    }
  }
  const seen = new Map<RightUtilityDockSurfaceId, number>();
  return tabs.flatMap((tab) => {
    const surface = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === tab.surface);
    if (surface === undefined) return [];
    const index = (seen.get(tab.surface) ?? 0) + 1;
    seen.set(tab.surface, index);
    if (tab.surface === "pull-request" && tab.pullRequest !== undefined) {
      const number = reference(tab.pullRequest);
      return [
        {
          id: tab.id,
          label:
            (pullRequestNumbers.get(number) ?? 0) > 1
              ? `${tab.pullRequest.repositoryName}${number}`
              : number,
          surface,
        },
      ];
    }
    return [
      {
        id: tab.id,
        label: (totals.get(tab.surface) ?? 0) > 1 ? `${surface.label} ${index}` : surface.label,
        surface,
      },
    ];
  });
}

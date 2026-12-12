import {
  RIGHT_UTILITY_DOCK_SURFACES,
  type RightUtilityDockSurfaceId,
  type RightUtilityDockTabDescriptor,
} from "./rightUtilityDockModel";
import type { ThreadUtilityDockTab } from "./rightUtilityDockSelection";

export function describeUtilityTabs(
  tabs: ReadonlyArray<ThreadUtilityDockTab>,
): ReadonlyArray<RightUtilityDockTabDescriptor> {
  const totals = new Map<RightUtilityDockSurfaceId, number>();
  const pullRequestNumbers = new Map<number, number>();
  for (const tab of tabs) {
    totals.set(tab.surface, (totals.get(tab.surface) ?? 0) + 1);
    if (tab.surface === "pull-request" && tab.pullRequest !== undefined) {
      const n = tab.pullRequest.number;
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
      const duplicateNumber = (pullRequestNumbers.get(tab.pullRequest.number) ?? 0) > 1;
      return [
        {
          id: tab.id,
          label: duplicateNumber
            ? `${tab.pullRequest.repositoryName}#${String(tab.pullRequest.number)}`
            : `#${String(tab.pullRequest.number)}`,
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

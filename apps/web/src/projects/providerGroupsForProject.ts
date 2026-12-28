import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import type { ProjectSummary } from "@octant/contracts/projects";
import {
  effectiveProjectProviderPolicy,
  isProviderAllowedByProjectPolicy,
  type PickerGroup,
} from "@octant/domain";

type BoundProjectSummary = Extract<ProjectSummary, { readonly type: FolderBoundRoute }>;

/** Keep project composers from offering choices the server will refuse. */
export function providerGroupsForProject(
  project: BoundProjectSummary,
  groups: ReadonlyArray<PickerGroup>,
): ReadonlyArray<PickerGroup> {
  const policy = effectiveProjectProviderPolicy(project);
  if (policy.mode === "all") return groups;
  return groups
    .filter((group) =>
      policy.mode === "whitelist"
        ? policy.providerInstanceIds.some((id) => String(id) === String(group.instance.id))
        : true,
    )
    .map((group) => {
      if (policy.mode !== "eu-zdr") return group;
      const sections = group.sections
        .map((section) => ({
          ...section,
          models: section.models.filter((model) =>
            isProviderAllowedByProjectPolicy(project, group.instance, model.model),
          ),
        }))
        .filter((section) => section.models.length > 0);
      return { ...group, sections };
    })
    .filter((group) => group.sections.some((section) => section.models.length > 0));
}

import type { ProjectAccessLimit, ProjectId, ProjectSummary } from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { CoordinatorProposalEntry } from "@octant/client-runtime/coordinator-proposal-approval";

/** The Project a list of proposals stands in: the coordinator's own, or the one an overview shows. */
export interface ProposalHome {
  readonly projectId: ProjectId;
  readonly projectName?: string | undefined;
  readonly accessLimit?: ProjectAccessLimit | undefined;
}

export interface ProposalDestination {
  /** The work goes to another Project than the list stands in. */
  readonly away: boolean;
  readonly name: string;
  /** The host decides where it starts, so the person approves it as it was proposed. */
  readonly asProposed: boolean;
  readonly accessLimit?: ProjectAccessLimit;
}

/** Where a proposed worker would start, and that Project's own access limit. */
export function proposalDestination(
  entry: Pick<CoordinatorProposalEntry, "placedByHost"> & {
    readonly proposal: Pick<CoordinatorProposalEntry["proposal"], "projectId">;
  },
  home: ProposalHome,
  projects: ReadonlyArray<ProjectSummary> | undefined,
): ProposalDestination {
  const { proposal } = entry;
  const asProposed = entry.placedByHost === true;
  if (String(proposal.projectId) === String(home.projectId)) {
    return {
      away: false,
      asProposed,
      name: home.projectName ?? "Project",
      ...(home.accessLimit === undefined ? {} : { accessLimit: home.accessLimit }),
    };
  }
  const project = projects?.find(({ id }) => String(id) === String(proposal.projectId));
  const limit = project?.type === THREAD_ROUTE.checkout ? project.accessLimit : undefined;
  return {
    away: true,
    asProposed: true,
    name: project?.name ?? "another Project",
    ...(limit === undefined ? {} : { accessLimit: limit }),
  };
}

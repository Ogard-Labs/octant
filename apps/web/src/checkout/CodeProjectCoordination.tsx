import type { ProjectId } from "@octant/contracts";
import { useContext, useEffect, useState } from "react";
import {
  ProjectDecisionsWaitingContext,
  ProjectOverviewInspector,
} from "../projects/ProjectOverviewInspector";
import type { CodeOverviewProps } from "./CodeOverview";
import { CodeProjectCoordinatorStarting } from "./CodeProjectCoordinatorStarting";
import { CodeProjectCoordinatorWorkerListing } from "./CodeProjectCoordinatorWorkerListing";
import { CodeProjectPlannerSection } from "./CodeProjectPlanner";
import { usePlannerState } from "./plannerProposalReview";

/**
 * The Project page's one row for how a checkout Project's work is coordinated: its
 * board survey, how workers start, how they are reviewed and where they are
 * listed. They are settings, set once and seldom read, so they wait behind a
 * row among the page's other settings. Until 2026-12-08 they were a card of
 * sections beside the thread list, as tall as the list itself (maintainer
 * request).
 *
 * A proposal waits on the person's decision, so the row says how many wait and
 * opens by itself while one does.
 */
export function CodeProjectCoordination(
  props: Extract<CodeOverviewProps, { readonly projectId: ProjectId }>,
) {
  const planner = usePlannerState({
    controller: props.controller,
    projectId: props.projectId,
  });
  const waiting =
    planner.view?.proposals.filter((entry) => entry.proposal.status === "pending").length ?? 0;
  const [open, setOpen] = useState(false);
  const anyWaiting = waiting > 0;
  useEffect(() => {
    if (anyWaiting) setOpen(true);
  }, [anyWaiting]);

  const sayWaiting = useContext(ProjectDecisionsWaitingContext);
  useEffect(() => {
    sayWaiting(waiting);
    return () => sayWaiting(0);
  }, [sayWaiting, waiting]);

  const settingsRead = props.controller.bootstrap?.settings !== undefined;
  if (!planner.supported && !settingsRead) return null;

  const plannerThreadId =
    planner.view?.designation.kind === "designated"
      ? planner.view.designation.plannerThreadId
      : undefined;
  const plannerTitle =
    plannerThreadId === undefined
      ? undefined
      : props.controller.bootstrap?.threads.find(
          (thread) => String(thread.id) === String(plannerThreadId),
        )?.title;
  const summary = !planner.supported
    ? "How workers start, how they are reviewed and where they are listed"
    : anyWaiting
      ? `${waiting} ${waiting === 1 ? "proposal awaits" : "proposals await"} your decision`
      : plannerThreadId !== undefined
        ? `Board survey · ${plannerTitle ?? "The chosen thread"} · Always proposes`
        : "Board survey, how workers start, how they are reviewed and where they are listed";

  return (
    <ProjectOverviewInspector
      label={planner.supported ? "Coordinator and workers" : "Workers"}
      onOpenChange={setOpen}
      open={open}
      summary={summary}
    >
      {planner.supported ? (
        <CodeProjectPlannerSection {...props} headingLevel={4} planner={planner} />
      ) : null}
      <CodeProjectCoordinatorStarting
        controller={props.controller}
        headingLevel={4}
        onOpenModelRoles={props.onOpenModelRoles}
        projectRolesClient={props.projectRolesClient}
        projectId={props.projectId}
      />
      <CodeProjectCoordinatorWorkerListing
        controller={props.controller}
        headingLevel={4}
        projectId={props.projectId}
      />
    </ProjectOverviewInspector>
  );
}

import "../../styles/workflow-runs.css";
import type { ScriptedWorkflowRouteRunSummary } from "@octant/contracts/scripted-workflow-routes";
import type { RefCallback } from "react";
import { AgeCell, EmptyCell, StateCell } from "../../surface/SurfaceTableCells";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton, octantButtonClassName } from "../../ui/base/OctantButton";
import { ExternalLink } from "../../ui/icons";
import { workflowRunLabel, workflowRunOrigin, workflowSubjectLabel } from "./workflowRunLabel";
import { workflowRunDuration, workflowRunState } from "./workflowPresentation";

export interface WorkflowRunListProps {
  readonly runs: ReadonlyArray<ScriptedWorkflowRouteRunSummary>;
  readonly now: number;
  readonly selectedRunId?: string;
  readonly hasMore: boolean;
  readonly threadsAwaitingPerson: ReadonlySet<string>;
  readonly onSelect: (runId: string) => void;
  readonly rowRef?: RefCallback<HTMLLIElement>;
  readonly onLoadMore: () => void;
  /** True from a Show more until the read it started settles. */
  readonly loadingMore?: boolean;
  /** Why the last Show more could not read further. */
  readonly loadMoreFailure?: string | undefined;
  /** Says how many runs are left out as too large to show. */
  readonly leftOut?: string | undefined;
}

/**
 * What a run is about, under its title: its workflow when the title is its
 * own, its subject, and what started it when that was not the person. A run
 * its script gave neither title nor subject says the end of its id, which is
 * all that tells two of them apart.
 */
export function workflowRunFacts(run: ScriptedWorkflowRouteRunSummary): ReadonlyArray<string> {
  const { title, subject } = workflowRunLabel(run);
  const origin = workflowRunOrigin(run);
  return [
    ...(title === run.workflow ? [] : [run.workflow]),
    ...(subject === undefined ? [] : [workflowSubjectLabel(subject)]),
    ...(title === run.workflow && subject === undefined ? [`#${run.runId.slice(-6)}`] : []),
    ...(origin === undefined ? [] : [origin]),
  ];
}

/** The runs of the chosen Project, one table row each. */
export function WorkflowRunList(props: WorkflowRunListProps) {
  return (
    <div className="workflow-runs">
      {props.runs.length === 0 ? null : (
        <div aria-hidden="true" className="surface-table__head workflow-runs__head">
          <span>Run</span>
          <span>State</span>
          <span>Started</span>
          <span>Duration</span>
          <span />
        </div>
      )}
      <ul aria-label="Workflow runs" className="surface-table__rows">
        {props.runs.map((run) => {
          const { title, subject } = workflowRunLabel(run);
          const { state, note } = workflowRunState(run, props.threadsAwaitingPerson);
          const duration = workflowRunDuration(run, props.now);
          return (
            <li
              className="surface-table__row workflow-runs__row"
              data-selected={run.runId === props.selectedRunId ? "true" : undefined}
              key={run.runId}
              ref={props.rowRef}
            >
              <OctantButton
                className="surface-table__open surface-table__open--cells workflow-runs__open"
                data-workflow-run={run.runId}
                onClick={() => props.onSelect(run.runId)}
                type="button"
                variant="bare"
              >
                <span className="surface-table__text">
                  <span className="oct-row-label surface-table__label">{title}</span>
                  <span className="oct-meta surface-table__meta">
                    {workflowRunFacts(run).join(" · ")}
                  </span>
                </span>
                <StateCell note={note} state={state} />
                <AgeCell at={run.startedAt} className="workflow-runs__started" now={props.now} />
                <span className="surface-table__figure workflow-runs__duration">
                  {duration ?? <EmptyCell spoken="Duration unknown" />}
                </span>
              </OctantButton>
              {subject === undefined ? (
                <span />
              ) : (
                <a
                  aria-label={`Open ${workflowSubjectLabel(subject)}`}
                  className={octantButtonClassName({ variant: "ghost", size: "icon-sm" })}
                  href={subject}
                  rel="noopener noreferrer"
                  target="_blank"
                  title={`Open ${workflowSubjectLabel(subject)}`}
                >
                  <ExternalLink aria-hidden="true" size={16} />
                </a>
              )}
            </li>
          );
        })}
      </ul>
      {props.leftOut === undefined ? null : <OctantAlert>{props.leftOut}</OctantAlert>}
      {props.loadMoreFailure === undefined ? null : (
        <OctantAlert tone="warning">{props.loadMoreFailure}</OctantAlert>
      )}
      {props.hasMore ? (
        <OctantButton
          className="workflow-list__more"
          disabled={props.loadingMore === true}
          onClick={props.onLoadMore}
          type="button"
          variant="secondary"
        >
          {props.loadingMore === true ? "Loading more…" : "Show more"}
        </OctantButton>
      ) : null}
    </div>
  );
}

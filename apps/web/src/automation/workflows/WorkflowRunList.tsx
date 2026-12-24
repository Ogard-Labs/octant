import "../../styles/surface-table.css";
import "../../styles/workflow-runs.css";
import type { ScriptedWorkflowRouteRunSummary } from "@octant/contracts/scripted-workflow-routes";
import type { RefCallback } from "react";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantStatusDot } from "../../ui/base/OctantStatusDot";
import { formatAutomationInstant } from "../automationCenterModel";
import { workflowRunLabel } from "./workflowRunLabel";
import { workflowRunStatusLabel, workflowRunStatusTone } from "./workflowPresentation";

export interface WorkflowRunListProps {
  readonly runs: ReadonlyArray<ScriptedWorkflowRouteRunSummary>;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly selectedRunId?: string;
  readonly hasMore: boolean;
  readonly now: number;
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

const TRIGGER_WORDS = {
  once: "One-time schedule",
  interval: "Interval schedule",
  "weekly-local": "Weekly schedule",
  "file-arrival": "File arrival",
  "integration-event": "Integration event",
  "thread-finished": "Thread condition",
} as const;

const ORIGIN_WORDS: Readonly<Record<string, string>> = {
  person: "Person",
  agent: "Agent",
  parent: "Parent workflow",
};

/** The runs of the chosen Project, one table row each. */
export function WorkflowRunList(props: WorkflowRunListProps) {
  return (
    <div className="workflow-runs">
      <div aria-hidden="true" className="surface-table__head workflow-runs__head">
        <span>Run</span>
        <span>Status</span>
        <span>Started</span>
        <span>Origin</span>
      </div>
      <ul aria-label="Workflow runs" className="surface-table__rows">
        {props.runs.map((run) => {
          const { title, subject } = workflowRunLabel(run);
          const projectName =
            run.projectId === undefined ? undefined : props.projectNames.get(run.projectId);
          const status = workflowRunStatusLabel(run, props.now, props.threadsAwaitingPerson);
          const origin = `${run.trigger === undefined ? (ORIGIN_WORDS[run.origin] ?? run.origin) : (run.triggerLabel ?? TRIGGER_WORDS[run.trigger])}${
            run.by === undefined ? "" : " (agent)"
          }`;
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
                <span className="workflow-runs__text">
                  <span className="oct-row-label surface-table__label">{title}</span>
                  <span className="oct-meta surface-table__meta">
                    {[
                      ...(title === run.workflow ? [] : [run.workflow]),
                      run.revisionId.slice(0, 8),
                      ...(projectName === undefined ? [] : [projectName]),
                      ...(run.agentTurns === undefined
                        ? []
                        : [`${run.agentTurns} agent ${run.agentTurns === 1 ? "turn" : "turns"}`]),
                    ].join(" · ")}
                  </span>
                </span>
                <span className="workflow-runs__status">
                  <OctantStatusDot
                    small
                    tone={workflowRunStatusTone(run, props.now, props.threadsAwaitingPerson)}
                  />
                  <span>{status}</span>
                </span>
                <span className="workflow-runs__started oct-meta">
                  <time dateTime={run.startedAt}>{formatAutomationInstant(run.startedAt)}</time>
                  <span title={run.runId}>#{run.runId.slice(-6)}</span>
                </span>
                <span className="workflow-runs__origin oct-meta">{origin}</span>
              </OctantButton>
              {subject === undefined ? null : (
                <a
                  className="workflow-runs__subject oct-meta"
                  href={subject}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  {subject.replace(/^https?:\/\//, "")}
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
          variant="outline"
        >
          {props.loadingMore === true ? "Loading more…" : "Show more"}
        </OctantButton>
      ) : null}
    </div>
  );
}

import { DiffStat } from "../ui/DiffStat";
import "../styles/thread-plan.css";
import type { ThreadPlanStepId, ThreadPlanStepStatus } from "@octant/contracts";
import { Check, CircleCheck, ListChecks, StateWorking } from "../ui/icons";
import { useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantPopover } from "../ui/base/OctantPopover";
import { useThreadPlan } from "./ThreadPlanContext";
import type { PlanController } from "./usePlanController";

export interface ThreadTaskViewerProps {
  /** Injected in tests; ordinary thread surfaces use their shared controller. */
  readonly controller?: PlanController;
  /**
   * Server-derived checkout evidence for this thread. The viewer deliberately
   * accepts this as an optional projection: when the host has not observed a
   * checkout it omits the summary instead of deriving a count in the browser.
   */
  readonly changedFiles?: ThreadTaskChangedFiles;
  /** Whether an agent is working in the thread now, which alone draws an open step as under way. */
  readonly turnRunning: boolean;
}

export interface ThreadTaskChangedFiles {
  readonly kind: "observed";
  readonly changedPathCount: number;
  readonly freshness: "fresh" | "stale";
  /** Host-authored diffstat. Omitted rather than invented when the observation has none. */
  readonly insertions?: number;
  readonly deletions?: number;
}

const STEP_LABELS: Record<ThreadPlanStepStatus, string> = {
  pending: "Not started",
  "in-progress": "In progress",
  done: "Done",
  dropped: "Dropped",
};

/** Compact task progress for the active thread, backed by its durable plan. */
export function ThreadTaskViewer(props: ThreadTaskViewerProps) {
  const shared = useThreadPlan();
  const controller = props.controller ?? shared;
  const [open, setOpen] = useState(false);

  if (controller === undefined || controller.status !== "ready") {
    return null;
  }
  const plan = controller.plan;
  if (plan === null || plan.status === "withdrawn") return null;

  const counted = plan.steps.filter((step) => step.status !== "dropped");
  const done = counted.filter((step) => step.status === "done").length;
  const activeIndex = counted.findIndex(
    (step) => step.status === "in-progress" || step.status === "pending",
  );
  const currentStep = activeIndex === -1 ? counted.length : activeIndex + 1;
  const progressLabel =
    plan.status === "proposed"
      ? `Review ${String(counted.length)}-step plan`
      : `Step ${String(currentStep)} / ${String(counted.length)}`;
  const ProgressIcon =
    plan.status !== "proposed" && activeIndex === -1
      ? CircleCheck
      : plan.status !== "proposed" && props.turnRunning
        ? StateWorking
        : ListChecks;
  const changedFilesLabel =
    props.changedFiles === undefined ? undefined : formatChangedFilesLabel(props.changedFiles);

  return (
    <div className="thread-task-viewer">
      <OctantPopover
        align="center"
        className="thread-task-viewer__popover window-no-drag"
        onOpenChange={setOpen}
        open={open}
        side="top"
        title="Task progress"
        trigger={
          <>
            <ProgressIcon aria-hidden="true" size={16} />
            {progressLabel}
            {changedFilesLabel === undefined ? null : (
              <span className="thread-task-viewer__evidence">{changedFilesLabel.content}</span>
            )}
          </>
        }
        triggerClassName="octant-chip thread-task-viewer__trigger"
        // The label replaces the visible content rather than adding to it, so a
        // reader who cannot see the chip only hears that progress exists unless
        // the progress itself is spelled out here.
        triggerLabel={`${open ? "Hide" : "Show"} task progress · ${progressLabel}${
          changedFilesLabel === undefined ? "" : ` · ${changedFilesLabel.label}`
        }`}
        triggerVariant="ghost"
      >
        <header className="thread-task-viewer__header">
          <strong>{plan.title}</strong>
          <span>
            {plan.status === "proposed"
              ? "Awaiting approval"
              : `${String(done)} of ${String(counted.length)} done`}
          </span>
        </header>
        <ol className="thread-task-viewer__steps">
          {plan.steps.map((step) => (
            <li data-step-status={step.status} key={step.stepId}>
              <span aria-hidden="true" className="thread-task-viewer__mark">
                {step.status === "done" ? <Check size={12} /> : null}
              </span>
              <span className="thread-task-viewer__body">
                <span className="thread-task-viewer__title">{step.title}</span>
                {step.rationale === undefined ? null : (
                  <span className="thread-task-viewer__rationale">{step.rationale}</span>
                )}
                <span className="thread-task-viewer__state">{STEP_LABELS[step.status]}</span>
              </span>
              {plan.status !== "approved" ? null : (
                <TaskActions
                  busy={controller.pending}
                  onSetStepStatus={(status) => void controller.setStepStatus(step.stepId, status)}
                  status={step.status}
                  stepId={step.stepId}
                  title={step.title}
                />
              )}
            </li>
          ))}
        </ol>
        <p className="thread-task-viewer__footer" role="status">
          <span className="thread-task-viewer__footer-progress">{progressLabel}</span>
          {changedFilesLabel === undefined ? null : (
            <>
              <span aria-hidden="true">·</span>
              <span>{changedFilesLabel.content}</span>
            </>
          )}
        </p>
        {plan.status !== "proposed" ? null : (
          <OctantButton
            disabled={controller.pending}
            onClick={() => void controller.approve()}
            type="button"
            variant="default"
          >
            Approve plan
          </OctantButton>
        )}
      </OctantPopover>
    </div>
  );
}

function formatChangedFilesLabel(files: ThreadTaskChangedFiles) {
  const count = `${String(files.changedPathCount)} ${
    files.changedPathCount === 1 ? "file" : "files"
  } changed`;
  const stale = files.freshness === "stale" ? " · stale" : "";
  if (files.insertions === undefined || files.deletions === undefined) {
    return { label: count + stale, content: count + stale };
  }
  return {
    label: `${count} +${files.insertions.toLocaleString("en")} −${files.deletions.toLocaleString("en")}${stale}`,
    content: (
      <>
        {count} <DiffStat additions={files.insertions} deletions={files.deletions} />
        {stale}
      </>
    ),
  };
}

function TaskActions(props: {
  readonly busy: boolean;
  readonly onSetStepStatus: (status: ThreadPlanStepStatus) => void;
  readonly status: ThreadPlanStepStatus;
  readonly stepId: ThreadPlanStepId;
  readonly title: string;
}) {
  return (
    <span className="thread-task-viewer__actions" data-step-id={props.stepId}>
      {props.status === "pending" ? (
        <Action
          busy={props.busy}
          label={`Start ${props.title}`}
          onClick={() => props.onSetStepStatus("in-progress")}
        >
          Start
        </Action>
      ) : null}
      {props.status === "in-progress" ? (
        <Action
          busy={props.busy}
          label={`Finish ${props.title}`}
          onClick={() => props.onSetStepStatus("done")}
        >
          Finish
        </Action>
      ) : null}
      {props.status === "done" || props.status === "dropped" ? (
        <Action
          busy={props.busy}
          label={`Reopen ${props.title}`}
          onClick={() => props.onSetStepStatus("pending")}
        >
          Reopen
        </Action>
      ) : (
        <Action
          busy={props.busy}
          label={`Drop ${props.title}`}
          onClick={() => props.onSetStepStatus("dropped")}
        >
          Drop
        </Action>
      )}
    </span>
  );
}

function Action(props: {
  readonly busy: boolean;
  readonly children: string;
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <OctantButton
      aria-label={props.label}
      disabled={props.busy}
      onClick={props.onClick}
      size="sm"
      type="button"
      variant="ghost"
    >
      {props.children}
    </OctantButton>
  );
}

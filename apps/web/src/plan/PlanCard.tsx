import "../styles/thread-plan.css";
import type { ThreadPlan, ThreadPlanStepId, ThreadPlanStepStatus } from "@octant/contracts";
import { ToolHead } from "../surface/ToolParts";
import { StatusMark } from "../ui/StatusMark";
import { Circle, CircleSlash } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";

export interface PlanCardProps {
  readonly plan: ThreadPlan;
  readonly busy?: boolean;
  /**
   * The approval gesture. Absent when this surface may only read the plan;
   * the card then shows the plan and offers nothing, rather than a control the
   * host would refuse.
   */
  readonly onApprove?: () => void;
  readonly onWithdraw?: () => void;
  readonly onRevise?: () => void;
  readonly onSetStepStatus?: (stepId: ThreadPlanStepId, status: ThreadPlanStepStatus) => void;
}

const STATUS_WORDS: Record<ThreadPlan["status"], string> = {
  proposed: "Proposed · not approved",
  approved: "Approved",
  withdrawn: "Withdrawn",
};

const STEP_WORDS: Record<ThreadPlanStepStatus, string> = {
  pending: "Not started",
  "in-progress": "In progress",
  done: "Done",
  dropped: "Dropped",
};

/**
 * One thread's plan, as its steps.
 *
 * The bar names the plan and says in words whether it is approved: until then
 * its steps are a proposal, not work, and the host refuses to move them.
 */
export function PlanCard(props: PlanCardProps) {
  const { plan } = props;
  const approved = plan.status === "approved";
  const done = plan.steps.filter((step) => step.status === "done").length;
  const counted = plan.steps.filter((step) => step.status !== "dropped").length;
  return (
    <section aria-label={`Plan: ${plan.title}`} className="plan-card" data-status={plan.status}>
      <ToolHead
        note={approved ? `${String(done)} of ${String(counted)} done` : STATUS_WORDS[plan.status]}
        {...(plan.status === "proposed" ? { noteTone: "held" as const } : {})}
        title={plan.title}
      />
      <ol className="plan-card__steps">
        {plan.steps.map((step) => (
          <li className="plan-card__step" data-step-status={step.status} key={step.stepId}>
            <span className="plan-card__step-mark">
              <StepIcon status={step.status} />
            </span>
            <span className="plan-card__step-body">
              <span className="plan-card__step-title">{step.title}</span>
              {step.rationale === undefined ? null : (
                <span className="plan-card__step-rationale">{step.rationale}</span>
              )}
              {/* The mark says these two; the words are there to be read aloud. */}
              <span
                className={
                  step.status === "pending" || step.status === "done"
                    ? "sr-only"
                    : "plan-card__step-state"
                }
              >
                {STEP_WORDS[step.status]}
              </span>
            </span>
            {!approved || props.onSetStepStatus === undefined ? null : (
              <StepActions
                busy={props.busy === true}
                onSetStepStatus={props.onSetStepStatus}
                step={step}
              />
            )}
          </li>
        ))}
      </ol>
      {props.onApprove === undefined &&
      props.onWithdraw === undefined &&
      props.onRevise === undefined ? null : (
        <footer className="plan-card__actions">
          {plan.status === "withdrawn" || props.onWithdraw === undefined ? null : (
            <OctantButton
              disabled={props.busy === true}
              onClick={props.onWithdraw}
              type="button"
              variant="ghost"
            >
              Withdraw
            </OctantButton>
          )}
          {props.onRevise === undefined ? null : (
            <OctantButton onClick={props.onRevise} type="button" variant="secondary">
              Revise plan
            </OctantButton>
          )}
          {plan.status !== "proposed" || props.onApprove === undefined ? null : (
            <OctantButton
              disabled={props.busy === true}
              onClick={props.onApprove}
              type="button"
              variant="default"
            >
              Approve plan
            </OctantButton>
          )}
        </footer>
      )}
    </section>
  );
}

function StepActions(props: {
  readonly busy: boolean;
  readonly onSetStepStatus: (stepId: ThreadPlanStepId, status: ThreadPlanStepStatus) => void;
  readonly step: ThreadPlan["steps"][number];
}) {
  const { step } = props;
  return (
    <span className="plan-card__step-actions">
      {step.status === "pending" ? (
        <OctantButton
          aria-label={`Start ${step.title}`}
          disabled={props.busy}
          onClick={() => props.onSetStepStatus(step.stepId, "in-progress")}
          size="sm"
          type="button"
          variant="ghost"
        >
          Start
        </OctantButton>
      ) : null}
      {step.status === "in-progress" ? (
        <OctantButton
          aria-label={`Finish ${step.title}`}
          disabled={props.busy}
          onClick={() => props.onSetStepStatus(step.stepId, "done")}
          size="sm"
          type="button"
          variant="ghost"
        >
          Finish
        </OctantButton>
      ) : null}
      {step.status === "done" || step.status === "dropped" ? (
        <OctantButton
          aria-label={`Reopen ${step.title}`}
          disabled={props.busy}
          onClick={() => props.onSetStepStatus(step.stepId, "pending")}
          size="sm"
          type="button"
          variant="ghost"
        >
          Reopen
        </OctantButton>
      ) : (
        <OctantButton
          aria-label={`Drop ${step.title}`}
          disabled={props.busy}
          onClick={() => props.onSetStepStatus(step.stepId, "dropped")}
          size="sm"
          type="button"
          variant="ghost"
        >
          Drop
        </OctantButton>
      )}
    </span>
  );
}

function StepIcon(props: { readonly status: ThreadPlanStepStatus }) {
  switch (props.status) {
    case "done":
      return <StatusMark state={{ glyph: "check-circle", tone: "positive" }} />;
    case "in-progress":
      return <StatusMark state={{ glyph: "spinner", tone: "progress" }} />;
    case "dropped":
      return <CircleSlash aria-hidden="true" size={16} />;
    case "pending":
      return <Circle aria-hidden="true" size={16} />;
  }
}

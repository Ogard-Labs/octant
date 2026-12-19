import "../styles/thread-plan.css";
import { useId, useState, type ReactNode } from "react";
import { PaneBar } from "../shell/PaneBar";
import { TriangleAlert, CloudOff, ListChecks, LoaderCircle, ShieldAlert } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogFooter } from "../ui/base/OctantDialogParts";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { PlanCard } from "./PlanCard";
import { useThreadPlan } from "./ThreadPlanContext";
import { type PlanController, type PlanStatus } from "./usePlanController";

export interface ThreadPlanPanelProps {
  /** Injected in tests; otherwise the thread's own plan controller is used. */
  readonly controller?: PlanController;
  /**
   * A read-only thread may still hold a plan — that is the whole point of Plan
   * mode — but a window that cannot command the thread offers no controls.
   */
  readonly readOnly?: boolean;
  /**
   * Dock Plan shows the current artifact, never an empty Propose plan form.
   * Proposal stays the thread's planning workflow.
   */
  readonly artifactOnly?: boolean;
  /** Set by the New plan sheet, which names itself and closes on Cancel. */
  readonly onCancelProposal?: () => void;
}

/**
 * Thread-scoped mount for the authoritative plan.
 *
 * Every transition is a host command and nothing renders as changed before the
 * host accepted it. Writing a plan here is deliberately plain: one step per
 * line, in the order they should happen, because that is the shape the host
 * stores and the shape a reader approves.
 */
export function ThreadPlanPanel(props: ThreadPlanPanelProps) {
  const provided = useThreadPlan();
  const controller = props.controller ?? provided;
  const [title, setTitle] = useState("");
  const [stepText, setStepText] = useState("");
  const [revising, setRevising] = useState(false);
  const reasonId = useId();

  // Outside a thread there is no plan to show, and a panel that invented an
  // empty one would read as "this thread has no plan".
  if (controller === undefined) return null;
  const plan = controller.plan;
  const commandable = props.readOnly !== true;

  if (controller.status !== "ready") {
    return (
      <section aria-label="Plan" className="thread-plan">
        <h3 className="thread-plan__title">Plan</h3>
        <StatusNote status={controller.status} />
        {controller.status === "loading" || controller.status === "idle" ? null : (
          <OctantButton onClick={controller.reload} type="button" variant="secondary">
            Retry
          </OctantButton>
        )}
      </section>
    );
  }

  const artifactOnly = props.artifactOnly === true;
  // In the composer's New plan sheet the sheet names itself and owns Cancel.
  const inSheet = props.onCancelProposal !== undefined;
  const stepCount = parseSteps(stepText).length;
  // Why Propose plan waits, said once at the sheet footer's leading edge.
  const heldReason = controller.pending
    ? undefined
    : title.trim() === ""
      ? stepCount === 0
        ? "Add a title and at least one step."
        : "Add a title to propose the plan."
      : stepCount === 0
        ? "Add at least one step to propose the plan."
        : undefined;
  if (artifactOnly && (plan === null || plan.status === "withdrawn")) {
    return (
      <section aria-label="Plan" className="thread-plan">
        <p className="thread-plan__empty" role="note">
          <ListChecks aria-hidden="true" size={16} />
          <span>This thread has no current plan artifact.</span>
        </p>
      </section>
    );
  }
  const writing = artifactOnly
    ? revising
    : plan === null || plan.status === "withdrawn" || revising;

  return (
    <section aria-label="Plan" className="thread-plan">
      {artifactOnly || inSheet ? null : (
        <PaneBar title="Plan">
          {plan === null || plan.status === "withdrawn" ? null : (
            <span>
              {controller.history.length} revision
              {controller.history.length === 1 ? "" : "s"}
            </span>
          )}
        </PaneBar>
      )}
      {plan === null || plan.status === "withdrawn" ? null : (
        <>
          <PlanCard
            busy={controller.pending}
            plan={plan}
            {...(commandable ? { onApprove: () => void controller.approve() } : {})}
            {...(commandable ? { onWithdraw: () => void controller.withdraw() } : {})}
            {...(commandable
              ? {
                  onSetStepStatus: (stepId, status) =>
                    void controller.setStepStatus(stepId, status),
                }
              : {})}
          />
          {!commandable || revising ? null : (
            <OctantButton
              onClick={() => {
                setTitle(plan.title);
                setStepText(
                  plan.steps
                    .map((step) =>
                      step.rationale === undefined
                        ? step.title
                        : `${step.title} — ${step.rationale}`,
                    )
                    .join("\n"),
                );
                setRevising(true);
              }}
              type="button"
              variant="secondary"
            >
              Revise plan
            </OctantButton>
          )}
        </>
      )}
      {!commandable || !writing ? null : (
        <form
          className="thread-plan__compose"
          noValidate
          onKeyDown={(event) => {
            if (event.key === "Enter" && event.metaKey) {
              event.preventDefault();
              event.currentTarget.requestSubmit();
            }
          }}
          onSubmit={(event) => {
            event.preventDefault();
            // Cmd+Return submits past the disabled button, so the guard lives here.
            if (controller.pending) return;
            const steps = parseSteps(stepText);
            if (title.trim() === "" || steps.length === 0) return;
            const submit = revising ? controller.revise : controller.propose;
            void submit(title, steps).then((accepted) => {
              if (!accepted) return;
              setRevising(false);
              setTitle("");
              setStepText("");
            });
          }}
        >
          <label className="thread-plan__field">
            <span>Title</span>
            <OctantInput
              aria-label="Plan title"
              onChange={(event) => setTitle(event.target.value)}
              placeholder="What is this plan for?"
              value={title}
            />
          </label>
          <label className="thread-plan__field">
            <span>Steps</span>
            <OctantTextarea
              aria-label="Plan steps"
              onChange={(event) => setStepText(event.target.value)}
              placeholder={"One step per line.\nAdd a reason after an em dash."}
              rows={5}
              value={stepText}
            />
          </label>
          <PlanActions
            inSheet={inSheet && !revising}
            reason={inSheet && !revising ? heldReason : undefined}
            reasonId={reasonId}
          >
            {inSheet || revising ? (
              <OctantButton
                onClick={() => {
                  if (revising) setRevising(false);
                  else props.onCancelProposal?.();
                }}
                type="button"
                // The sheet's Cancel is the shared dialogs' outlined one; a
                // revision in the panel keeps the quiet one.
                variant={inSheet && !revising ? "outline" : "ghost"}
              >
                Cancel
              </OctantButton>
            ) : null}
            <OctantButton
              {...(inSheet && !revising && heldReason !== undefined
                ? { "aria-describedby": reasonId }
                : {})}
              disabled={controller.pending || title.trim() === "" || stepCount === 0}
              type="submit"
              variant="default"
            >
              {revising ? "Save revision" : "Propose plan"}
            </OctantButton>
          </PlanActions>
        </form>
      )}
      {controller.commandMessage === undefined ? null : (
        /* ui-boundary-exception: inline-field-error */
        <p className="thread-plan__command-error" role="alert">
          <TriangleAlert aria-hidden="true" size={16} />
          <span>{controller.commandMessage}</span>
        </p>
      )}
    </section>
  );
}

/**
 * The form's answers. In the New plan sheet they are the dialog's footer,
 * with the reason Propose plan waits at its leading edge; a revision in the
 * panel keeps its own row.
 */
function PlanActions(props: {
  readonly inSheet: boolean;
  readonly reason: string | undefined;
  readonly reasonId: string;
  readonly children: ReactNode;
}) {
  if (!props.inSheet) return <div className="thread-plan__actions">{props.children}</div>;
  return (
    <OctantDialogFooter
      className="thread-plan__actions"
      reason={props.reason}
      reasonId={props.reasonId}
    >
      {props.children}
    </OctantDialogFooter>
  );
}

/**
 * One step per line, with an optional reason after an em dash.
 *
 * Deliberately not markdown: the steps are a stored, ordered list the host
 * versions and a reader approves, so what is typed has to map onto that list
 * exactly rather than onto a rendering of it.
 */
export function parseSteps(
  value: string,
): ReadonlyArray<{ readonly title: string; readonly rationale?: string }> {
  return value
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, "").trim())
    .filter((line) => line !== "")
    .map((line) => {
      const [title, ...rest] = line.split(" — ");
      const rationale = rest.join(" — ").trim();
      return {
        title: (title ?? line).trim(),
        ...(rationale === "" ? {} : { rationale }),
      };
    })
    .filter((step) => step.title !== "");
}

const STATUS_COPY: Record<Exclude<PlanStatus, "ready">, string> = {
  idle: "Plans are unavailable in this window.",
  loading: "Loading the plan…",
  unauthorized: "This window is not authorized to read the plan.",
  unavailable: "The plan service on this computer is unavailable.",
  failure: "The plan could not be loaded.",
};

function StatusNote(props: { readonly status: Exclude<PlanStatus, "ready"> }) {
  const Icon =
    props.status === "loading"
      ? LoaderCircle
      : props.status === "unauthorized"
        ? ShieldAlert
        : props.status === "unavailable"
          ? CloudOff
          : props.status === "failure"
            ? TriangleAlert
            : ListChecks;
  return (
    <p className="thread-plan__status" data-status={props.status} role="status">
      <Icon aria-hidden="true" size={16} />
      <span>{STATUS_COPY[props.status]}</span>
    </p>
  );
}

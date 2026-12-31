import type { ComputerUseSessionView } from "@octant/contracts/computer-use";
import type { StatusPresentation } from "@octant/theme/status-presentation";
import { ApprovalOutsideContentNote } from "../composer/ApprovalOutsideContentNote";
import { AskAnswer } from "../ui/base/AskAnswer";
import { OctantButton } from "../ui/base/OctantButton";
import { StateWord } from "../ui/StatusMark";
import { computerUseApprovalPrompt, computerUseApproveLabel } from "./computerUseApprovalCopy";
import { formatClockTime } from "../theme/timestampFormat";

export interface ComputerUseLifecyclePaneProps {
  readonly view: ComputerUseSessionView;
  readonly busy?: boolean;
  readonly onApprove: () => void;
  readonly onRememberForProject?: () => void;
  readonly onDeny: () => void;
  readonly onStop: () => void;
}

export function ComputerUseLifecyclePane(props: ComputerUseLifecyclePaneProps) {
  const active =
    props.view.state === "waiting-for-approval" ||
    props.view.state === "running" ||
    props.view.state === "stopping";
  const approval = props.view.pendingApproval;
  return (
    <section aria-label="Computer use" className="computer-use-lifecycle">
      <header>
        <h3>Computer use</h3>
        <span aria-live="polite" role="status">
          <StateWord state={statePresentation(props.view.state)} />
        </span>
        {active ? (
          <OctantButton
            aria-label="Stop computer use"
            className="computer-use-lifecycle__stop"
            disabled={props.busy || props.view.state === "stopping"}
            onClick={props.onStop}
            size="sm"
            type="button"
            variant="secondary"
          >
            Stop
          </OctantButton>
        ) : null}
      </header>

      {approval !== undefined ? (
        <div aria-label="Computer-use approval" role="group">
          <p>{computerUseApprovalPrompt(approval)}</p>
          <strong>{approval.summary}</strong>
          {approval.outsideContent === undefined ? null : (
            <ApprovalOutsideContentNote outsideContent={approval.outsideContent} />
          )}
          <p>
            This approval is bound to this computer, Project, thread, provider, action, and client.
          </p>
          <div className="computer-use-lifecycle__answers">
            <AskAnswer disabled={props.busy} onClick={props.onDeny} tone="way-out">
              Deny
            </AskAnswer>
            {approval.canRememberForProject === true && props.onRememberForProject !== undefined ? (
              <AskAnswer disabled={props.busy} onClick={props.onRememberForProject} tone="quiet">
                Remember for this Project
              </AskAnswer>
            ) : null}
            <AskAnswer disabled={props.busy} onClick={props.onApprove} tone="proceed">
              {computerUseApproveLabel(approval)}
            </AskAnswer>
          </div>
        </div>
      ) : null}

      <ol aria-label="Computer-use lifecycle evidence">
        {props.view.events.map((event) => (
          <li key={event.sequence}>
            <span>{event.detail}</span>
            <time dateTime={event.occurredAt}>
              {formatClockTime(event.occurredAt, { timeStyle: "medium" })}
            </time>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The state's word in the marks every other state is drawn with. */
function statePresentation(state: ComputerUseSessionView["state"]): StatusPresentation {
  switch (state) {
    case "requesting-approval":
    case "waiting-for-approval":
      return { glyph: "needs-you", tone: "held", label: "Waiting for approval" };
    case "active":
    case "running":
      return { glyph: "spinner", tone: "progress", label: "Running" };
    case "stopping":
      return { glyph: "spinner", tone: "progress", label: "Stopping" };
    case "stopped":
      return { glyph: "dot", tone: "neutral", label: "Stopped" };
    case "expired":
      return { glyph: "clock", tone: "neutral", label: "Expired" };
    case "interrupted":
      return { glyph: "alert", tone: "held", label: "Interrupted" };
    case "failed":
      return { glyph: "x-circle", tone: "negative", label: "Failed" };
    case "completed":
      return { glyph: "check-circle", tone: "positive", label: "Completed" };
  }
}

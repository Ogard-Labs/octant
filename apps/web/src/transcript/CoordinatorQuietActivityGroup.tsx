import { createContext, useContext, useEffect, useId, useState, type ReactNode } from "react";
import type { UnansweredUserTurnNotice as UnansweredNotice } from "@octant/domain/coordinator-quiet-policy";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSpinner } from "../ui/base/OctantSpinner";
import { ChevronRight } from "../ui/icons";
import { RevealHiddenStepsContext } from "./revealHiddenSteps";
import "./turn-activity-quiet.css";

/**
 * True inside a named coordinator or permanent Project conversation transcript,
 * allowing quiet Reply detail levels to fold routine worker receipts without
 * changing ordinary threads.
 */
export const CoordinatorTranscriptContext = createContext<boolean>(false);

/**
 * Compact expandable summary for consecutive routine worker wakes,
 * acknowledgements, repeated progress and successful worker exchanges in a
 * quiet coordinator transcript. Expanding reveals every retained entry in place
 * with original edit/rewind boundaries and evidence links; Find automatically
 * expands it so transcript search reaches all entries.
 */
export function CoordinatorQuietActivityGroup(props: {
  readonly label: string;
  readonly runningCount: number;
  /** True when the transcript is revealing a search hit or link inside this group. */
  readonly revealed?: boolean | undefined;
  readonly children: ReactNode;
}) {
  const panelId = useId();
  const [expanded, setExpanded] = useState(props.revealed === true);
  const findOpen = useContext(RevealHiddenStepsContext);
  useEffect(() => {
    if (props.revealed === true) setExpanded(true);
  }, [props.revealed]);
  const open = findOpen || expanded || props.revealed === true;

  return (
    <div
      className="coordinator-quiet-group"
      data-open={open ? "true" : "false"}
      data-running={props.runningCount > 0 ? "true" : undefined}
    >
      <OctantButton
        aria-controls={panelId}
        aria-expanded={open}
        className="coordinator-quiet-group__toggle"
        onClick={() => setExpanded((current) => !current)}
        size="sm"
        type="button"
        variant="ghost"
      >
        <ChevronRight
          aria-hidden="true"
          className="coordinator-quiet-group__chevron"
          data-open={open ? "true" : "false"}
          size={12}
        />
        {props.runningCount > 0 ? <OctantSpinner aria-hidden="true" size={16} /> : null}
        <span className="coordinator-quiet-group__label">{props.label}</span>
      </OctantButton>
      {open ? (
        <div className="coordinator-quiet-group__items" id={panelId}>
          {props.children}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Non-silent fallback shown when a user-initiated coordinator turn ends with
 * no visible reply and no pending work, explaining what happened and how to
 * follow up without silently restarting a stopped or interrupted turn.
 */
export function UnansweredTurnNotice(props: { readonly notice: UnansweredNotice }) {
  return (
    <div className="coordinator-unanswered-notice" role="status">
      <p className="coordinator-unanswered-notice__headline">{props.notice.headline}</p>
      <p className="coordinator-unanswered-notice__detail oct-meta">{props.notice.detail}</p>
    </div>
  );
}

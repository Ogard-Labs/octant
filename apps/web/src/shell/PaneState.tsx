import { useContext } from "react";
import {
  ASK_PRESENTATION,
  NEEDS_YOU_PRESENTATION,
  type StatusPresentation,
} from "@octant/theme/status-presentation";
import { Signpost } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { StateWord } from "../ui/StatusMark";
import { PaneDockToolsContext } from "./PaneDockTools";

/**
 * What a pane says of its thread at the right end of its header, in the
 * sidebar row's own mark and word. In the pane in use, what waits on the person
 * is a button that opens the thread's decisions, and it counts them from two. A
 * thread with the window to itself has said it already, in the card over its
 * message box and on its last line; only a decision that no card asks is left.
 * One Octant read out of a finished reply holds nothing up, so it is counted in
 * the header's own ink.
 */
export function PaneState(props: {
  readonly active: boolean;
  /** No other pane stands beside it. */
  readonly alone: boolean;
  readonly state: StatusPresentation | undefined;
}) {
  const tools = useContext(PaneDockToolsContext);
  const { alone, state } = props;
  const held = state?.tone === "held";
  const decisions = props.active && !(alone && held) ? tools?.decisions : undefined;
  return (
    <>
      {state === undefined || alone || (decisions !== undefined && held) ? null : (
        <span className="workspace-pane__status" title={state.label}>
          <StateWord state={state} />
        </span>
      )}
      {decisions === undefined ? null : (
        <OctantTooltip label="Decisions">
          <OctantButton
            aria-label={
              decisions.suggested === true
                ? `Decisions, ${decisions.count} suggested`
                : `Decisions, ${decisions.count} waiting${
                    decisions.asks
                      ? `: ${ASK_PRESENTATION[decisions.asks].label.toLowerCase()}`
                      : ""
                  }`
            }
            className="workspace-pane__status window-no-drag"
            onClick={decisions.onOpen}
            size="sm"
            type="button"
            variant="ghost"
          >
            {decisions.suggested === true ? (
              <span className="state-word">
                <Signpost aria-hidden="true" size={16} />
                <span className="state-word__label">
                  {decisions.count} {decisions.count === 1 ? "decision" : "decisions"}
                </span>
              </span>
            ) : (
              <>
                <StateWord state={NEEDS_YOU_PRESENTATION} />
                {decisions.count > 1 ? (
                  <span className="workspace-pane__status-count">{decisions.count}</span>
                ) : null}
              </>
            )}
          </OctantButton>
        </OctantTooltip>
      )}
    </>
  );
}

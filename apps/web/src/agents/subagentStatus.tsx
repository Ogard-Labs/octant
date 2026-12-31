import {
  RUN_STATUS_PRESENTATION,
  type RunPresentationState,
} from "@octant/theme/work-presentation";
import { NEEDS_YOU_PRESENTATION, type StatusPresentation } from "@octant/theme/status-presentation";
import { StatusMark } from "../ui/StatusMark";
import { isActiveAgentHierarchyStatus } from "./buildAgentHierarchyModel";

export { subagentRoleWord, subagentStatusWord } from "@octant/domain/subagent-words";

/** The four edges a subagent's card takes in the graph; its mark and word say the state. */
export type SubagentPhase = "working" | "waiting" | "done" | "stopped";

export function subagentPhase(lifecycleStatus: string): SubagentPhase {
  if (lifecycleStatus === "waiting") return "waiting";
  if (isActiveAgentHierarchyStatus(lifecycleStatus)) return "working";
  if (lifecycleStatus === "completed") return "done";
  return "stopped";
}

/**
 * How long a subagent has been in its current state, compactly: "12s",
 * "4m", "2h". The summary carries no start time, only `updatedAt`, which the
 * host moves on each status change — so this is time in the present state,
 * not total run time.
 */
export function subagentElapsedLabel(since: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1_000));
  if (!Number.isFinite(seconds)) return "";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h`;
}

function isRunPresentationState(status: string): status is RunPresentationState {
  return Object.hasOwn(RUN_STATUS_PRESENTATION, status);
}

/** A status this build does not know still gets a mark, beside the host's own word. */
const UNKNOWN_RUN: Pick<StatusPresentation, "glyph" | "tone"> = { glyph: "dot", tone: "neutral" };

/** A subagent's state from the shared table, always drawn beside its word. */
export function SubagentStatusIcon(props: {
  readonly lifecycleStatus: string;
  /** It waits until the person acts, so it wears the mark of everything that needs them. */
  readonly asksPerson?: boolean;
}) {
  const { lifecycleStatus } = props;
  return (
    <StatusMark
      className="subagent-status-icon"
      state={
        props.asksPerson === true
          ? NEEDS_YOU_PRESENTATION
          : isRunPresentationState(lifecycleStatus)
            ? RUN_STATUS_PRESENTATION[lifecycleStatus]
            : UNKNOWN_RUN
      }
    />
  );
}

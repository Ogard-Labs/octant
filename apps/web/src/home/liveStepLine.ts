import type { ThreadLiveStep } from "@octant/contracts";
import { NEEDS_YOU_PRESENTATION } from "@octant/theme/status-presentation";

/**
 * A running turn's own step, in words a row can show. A turn that asks the
 * person says so in the shared table's words: Needs you.
 */
export function liveStepLine(step: ThreadLiveStep): {
  readonly text: string;
  readonly kind: "tool" | "status";
} {
  if (step.kind === "waiting") {
    return {
      kind: "status",
      text: NEEDS_YOU_PRESENTATION.label,
    };
  }
  return {
    kind: "tool",
    text: step.argument === undefined ? step.tool : `${step.tool}: ${step.argument}`,
  };
}

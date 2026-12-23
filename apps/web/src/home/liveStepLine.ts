import type { ThreadLiveStep } from "@octant/contracts";
import { ASK_PRESENTATION } from "@octant/theme/status-presentation";

/**
 * A running turn's own step, in words a row can show. A turn that asks the
 * person says what it asks for in the shared table's word: Input or Permission.
 */
export function liveStepLine(step: ThreadLiveStep): {
  readonly text: string;
  readonly kind: "tool" | "status";
} {
  if (step.kind === "waiting") {
    return {
      kind: "status",
      text: ASK_PRESENTATION[step.reason === "approval" ? "approval" : "user-input"].label,
    };
  }
  return {
    kind: "tool",
    text: step.argument === undefined ? step.tool : `${step.tool}: ${step.argument}`,
  };
}

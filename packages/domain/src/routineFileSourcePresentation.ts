import type { AutomationFileSourceSummary } from "@octant/contracts";

/**
 * Whether the person can look at this input now and turn the automation on
 * again. These are the only two states the host takes that review in: files
 * are held, or the automation has started as many runs as it may.
 */
export function routineFileSourceAwaitsReview(
  source: Pick<AutomationFileSourceSummary, "phase" | "reason">,
): boolean {
  return (
    source.phase === "held" ||
    (source.phase === "needs-rearm" && source.reason === "automatic-start-limit")
  );
}

/** Where a file automation's folder stands, in the words both apps' buttons use. */
export function routineFileSourceLabel(source: AutomationFileSourceSummary | undefined): string {
  if (source === undefined) return "Input status unknown";
  if (source.phase === "paused") return "Paused";
  if (source.reason === "known-activity") return "Waiting for Project activity";
  if (source.reason === "activity-history-limit") return "Owned activity history incomplete";
  if (source.reason === "activity-unknown") return "Project activity unconfirmed";
  if (source.reason === "source-changed" || source.reason === "authority-changed")
    return "Setup changed; edit to review";
  if (source.phase === "arming") return "Noting what is there";
  if (source.phase === "unavailable") return "Input unavailable";
  if (source.phase === "held") return "Input held for review";
  if (source.phase === "needs-rearm") return "Stopped until you turn it on again";
  return "Watching";
}

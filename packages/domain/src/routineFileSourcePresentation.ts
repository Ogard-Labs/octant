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

/**
 * Whether this folder could not be read at the last look, or held too much.
 * Until its first good look after a Resume such a folder still stands as arming.
 */
export function routineFileSourceUnreadable(
  source: Pick<AutomationFileSourceSummary, "phase" | "reason">,
): boolean {
  return (
    source.phase === "unavailable" ||
    (source.phase === "arming" &&
      (source.reason === "source-unavailable" || source.reason === "source-limit"))
  );
}

/**
 * Why this folder is not simply watched, where its page has something to say
 * about it. Nobody looks at a paused automation's folder, so work that was going
 * on when it was paused says nothing about it now.
 */
export function routineFileSourceReason(
  source: AutomationFileSourceSummary | undefined,
): AutomationFileSourceSummary["reason"] {
  if (
    source?.phase === "paused" &&
    (source.reason === "known-activity" || source.reason === "activity-unknown")
  )
    return undefined;
  return source?.reason;
}

/**
 * What follows once the person clears this automation's activity history. That
 * gives no review: held files, an edit, a changed folder and a used-up count of
 * runs still wait for one. For an edit behind a full history the held digest is
 * what tells. A paused automation is looked at when it is resumed.
 */
export function routineFileSourceAfterClear(
  source: AutomationFileSourceSummary,
): "watches" | "needs-review" | "paused" {
  if (source.phase === "paused") return "paused";
  return source.phase === "held" ||
    source.heldDigest !== undefined ||
    source.remainingStarts === 0 ||
    source.reason === "definition-changed" ||
    source.reason === "source-changed" ||
    source.reason === "authority-changed"
    ? "needs-review"
    : "watches";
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
  if (routineFileSourceUnreadable(source)) return "Input unavailable";
  if (source.phase === "arming") return "Noting what is there";
  if (source.phase === "held") return "Input held for review";
  if (source.phase === "needs-rearm") return "Stopped until you turn it on again";
  return "Watching";
}

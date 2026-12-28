import type { AutomationFileSourceSummary } from "@octant/contracts";
import { routineFileSourceLabel } from "@octant/domain/routine-file-source-presentation";

/**
 * Where a file automation's folder stands, in the words the page's own button
 * uses: one that has stopped is turned on again, as an event automation is.
 */
export function fileSourceLabel(source: AutomationFileSourceSummary | undefined): string {
  const label = routineFileSourceLabel(source);
  return label === "Review and re-arm" ? "Stopped until you turn it on again" : label;
}

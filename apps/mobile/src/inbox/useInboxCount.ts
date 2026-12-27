import { useMemo } from "react";
import { inboxStatusCounts } from "./inboxWorkPresentation";
import { useMinute } from "./useMinute";
import { useThreadViews } from "./useThreadViews";

/**
 * How many threads wait for the person, counted as the Inbox itself counts
 * them. Its place wears the number in the phone's bar and on the workbench.
 */
export function useInboxCount(): number {
  const { rows } = useThreadViews().focus;
  const now = useMinute();
  return useMemo(() => inboxStatusCounts(rows, now).needsAttention, [now, rows]);
}

import { useEffect, useState } from "react";
import { scheduleVisibleInterval } from "../polling/documentVisibility";

/**
 * Current epoch milliseconds, ticking once a second while `ticking` is true
 * and the document is visible. Stops ticking when no running subagent is on
 * screen so idle threads incur zero timer wakeups.
 */
export function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    return scheduleVisibleInterval(() => setNow(Date.now()), 1_000);
  }, [ticking]);
  return now;
}

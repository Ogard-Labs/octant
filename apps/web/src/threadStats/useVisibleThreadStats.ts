import type { TurnMetricsSummary } from "@octant/contracts";
import { threadStats, threadStatsInputOf } from "@octant/domain";
import { useMemo } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";

/** Keep the figures, their accessible labels and their hints together in both composer views. */
export function useVisibleThreadStats(summary: TurnMetricsSummary | undefined) {
  const { enabled } = useSettingsDisplay();
  return useMemo(() => {
    const stats = threadStats(threadStatsInputOf(summary));
    return enabled ? stats.filter((stat) => stat.key !== "cost") : stats;
  }, [enabled, summary]);
}

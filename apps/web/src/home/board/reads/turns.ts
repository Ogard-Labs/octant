import type { HomeWidgetSeries } from "@octant/contracts/home-widgets";
import type { TurnDiagnosticsReport } from "@octant/contracts";
import { useMemo } from "react";
import { LOADING, type HomeChart, type HomeWidgetReading } from "../reading";
import { useLoaded, type HomeBoardSources, type HomeSharedReads } from "./sources";

const HOURS_IN_A_DAY = 24;

/**
 * The host's hour buckets laid over the person's own hours from midnight.
 * The host keys each bucket by its UTC hour, so in a zone a whole number of
 * hours from UTC each bucket is one local hour; in a zone with a half-hour
 * offset a bucket straddles two, and it counts in the hour it starts in (the
 * first bucket, which starts before midnight, counts in the first hour).
 */
export function turnsByLocalHour(report: TurnDiagnosticsReport, from: number): HomeChart {
  const hours: { [Series in HomeWidgetSeries]: number[] } = {
    turns: Array.from({ length: HOURS_IN_A_DAY }, () => 0),
    finished: Array.from({ length: HOURS_IN_A_DAY }, () => 0),
    failed: Array.from({ length: HOURS_IN_A_DAY }, () => 0),
  };
  const midnight = new Date(from);
  for (const bucket of report.trend) {
    const at = new Date(bucket.key);
    if (Number.isNaN(at.getTime())) continue;
    const sameDay = at.toDateString() === midnight.toDateString();
    // A turn after the next midnight belongs to tomorrow's tile.
    if (!sameDay && at.getTime() > from) continue;
    const hour = sameDay ? at.getHours() : 0;
    hours.turns[hour] = (hours.turns[hour] ?? 0) + bucket.turns;
    hours.finished[hour] = (hours.finished[hour] ?? 0) + bucket.finished;
    hours.failed[hour] = (hours.failed[hour] ?? 0) + bucket.failed;
  }
  return { hours };
}

/** Today's turns by hour, read once per Refresh from the host's turn diagnostics. */
export function useTurnsByHourReading(
  sources: HomeBoardSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const loaded = useLoaded(shared.turns);
  const readable = sources.turns !== undefined;
  return useMemo((): HomeWidgetReading => {
    if (!readable) {
      return { status: "unavailable", sentence: "This window cannot read today's turns." };
    }
    if (loaded.status === "loading") return LOADING;
    if (loaded.status === "failed") {
      return { status: "failed", sentence: "Octant could not read today's turns." };
    }
    return {
      status: "ready",
      rows: [],
      chart: turnsByLocalHour(loaded.value.report, loaded.value.from),
    };
  }, [loaded, readable]);
}

import type { UsageClient } from "@octant/client-runtime/usage-client";
import type { TurnMetricsSummary } from "@octant/contracts";
import { useEffect, useRef, useState } from "react";

/**
 * How long the thread's own movement must settle before its figures are read
 * again. A running checkout turn moves the revision on every event; the figures
 * only change when a turn ends, so one read after the burst is enough.
 */
const SETTLE_MS = 800;

export interface UseThreadTurnMetricsOptions {
  readonly client: Pick<UsageClient, "query">;
  readonly threadId: string | undefined;
  /** Changes whenever the thread's own turns have moved on. */
  readonly revision?: number | undefined;
  readonly paused?: boolean;
}

/**
 * The turns of one thread, on any provider, as the host recorded them. Absent
 * until the host answers and whenever it has no turn for the thread; a read
 * that fails keeps the last answer, because a quiet line that blinks out on a
 * dropped request would say more than the failure deserves.
 */
export function useThreadTurnMetrics(
  options: UseThreadTurnMetricsOptions,
): TurnMetricsSummary | undefined {
  const { client, threadId, revision, paused = false } = options;
  const [summary, setSummary] = useState<TurnMetricsSummary | undefined>(undefined);
  const scheduledFor = useRef<string | undefined>(undefined);

  useEffect(() => {
    setSummary(undefined);
  }, [threadId]);

  useEffect(() => {
    if (paused || threadId === undefined) {
      scheduledFor.current = undefined;
      return;
    }
    let cancelled = false;
    // A thread just opened is read at once; only its later movement is settled.
    const delay = scheduledFor.current === threadId ? SETTLE_MS : 0;
    scheduledFor.current = threadId;
    const timer = setTimeout(() => {
      void client
        .query({ filter: { subjectAggregateId: threadId }, limit: 1 })
        .then((response) => {
          if (!cancelled) setSummary(response.turnMetrics);
        })
        .catch(() => undefined);
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client, paused, revision, threadId]);

  return summary;
}

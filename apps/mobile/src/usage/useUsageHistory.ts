import { useEffect, useMemo, useRef, useState } from "react";
import {
  createLocalUsageHistoryClient,
  createMobileProductFetch,
  LocalUsageHistoryClientFailure,
  MOBILE_PRODUCT_BASE_URL,
  readUsageHistoryToEnd,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type {
  UsageHistoryRange,
  UsageHistoryReading,
} from "@octant/domain/usage-history-presentation";
import { USAGE_HISTORY_COPY } from "./usageHistoryCopy";

export type UsageHistoryFailure = keyof typeof USAGE_HISTORY_COPY.failures;

/** What stopped a read, as far as the computer's answer says. */
export function usageHistoryFailure(error: unknown): UsageHistoryFailure {
  if (!(error instanceof LocalUsageHistoryClientFailure)) return "failed";
  switch (error.status) {
    case 0:
      return "unreachable";
    case 401:
    case 403:
      return "refused";
    // A computer from before the route, or before the way this phone asks.
    case 400:
    case 404:
    case 405:
      return "outdated";
    default:
      return "failed";
  }
}

/**
 * One computer's usage history for one period, read to its end. The read stops
 * when the page closes, or when the computer or the period changes.
 */
export function useUsageHistory(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly range: UsageHistoryRange;
  /** Reads again when it changes. */
  readonly revision: number;
}): { readonly reading: UsageHistoryReading | undefined; readonly failure?: UsageHistoryFailure } {
  const { transport, range, revision } = input;
  const client = useMemo(
    () =>
      transport === undefined
        ? undefined
        : createLocalUsageHistoryClient({
            baseUrl: MOBILE_PRODUCT_BASE_URL,
            fetch: createMobileProductFetch(transport),
            windowCapability: "",
          }),
    [transport],
  );
  const [held, setHeld] = useState<{
    readonly client: typeof client;
    readonly range: UsageHistoryRange;
    readonly reading: UsageHistoryReading;
    readonly failure?: UsageHistoryFailure;
  }>();
  const latest = useRef(held);
  useEffect(() => {
    latest.current = held;
  }, [held]);
  useEffect(() => {
    if (client === undefined) return;
    const abort = new AbortController();
    const kept = latest.current;
    const previous =
      kept?.client === client && kept.range === range ? kept.reading.data : undefined;
    void readUsageHistoryToEnd({
      client,
      range,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      signal: abort.signal,
      ...(previous === undefined ? {} : { previous }),
      onReading: (reading) => setHeld({ client, range, reading }),
    }).then((error) => {
      if (error === undefined || abort.signal.aborted) return;
      setHeld((now) => (now === undefined ? now : { ...now, failure: usageHistoryFailure(error) }));
    });
    return () => abort.abort();
  }, [client, range, revision]);
  if (client === undefined) {
    return { reading: { busy: false, failed: true }, failure: "unreachable" };
  }
  if (held?.client !== client || held.range !== range) return { reading: undefined };
  return {
    reading: held.reading,
    ...(held.failure === undefined ? {} : { failure: held.failure }),
  };
}

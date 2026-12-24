import { useContext, useMemo } from "react";
import type { UsageDashboardResponse, UsageQueryFilter } from "@octant/contracts";
import type { UsageDashboardClient } from "@octant/client-runtime";
import { compactTokenCount } from "../context/contextInspectorModel";
import { ThreadUsageClientContext } from "./threadUsageClient";
import { useUsageDashboardController } from "./useUsageDashboardController";

/**
 * One thread's usage, read one way wherever it is shown: the composer's
 * context popover, the Environment panel and the Agents tool. Two figures,
 * each with one name:
 *
 * - **In context now**: what the last request held. Only a runtime that
 *   reports it has one; with nothing reported no place claims a current
 *   context.
 * - **Used by this thread**: the sum over every request the host recorded for
 *   the thread, input and output, as the Usage dashboard counts it.
 *
 * Three places once showed three numbers for one thread (the provider's sum
 * of turns, the host's record of requests and an agent session's own count)
 * under three names, with nothing saying how they related.
 */
export const IN_CONTEXT_NOW = "In context now";
export const USED_BY_THIS_THREAD = "Used by this thread";

export type ThreadUsedReading =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "incomplete" }
  | { readonly kind: "unreported" }
  | { readonly kind: "none" }
  | {
      readonly kind: "used";
      readonly inputTokens: number;
      readonly outputTokens: number;
      readonly requests: number;
    };

export function threadUsageFilter(subjectType: string, subjectId: string): UsageQueryFilter {
  return { subjectAggregateType: subjectType, subjectAggregateId: subjectId } as UsageQueryFilter;
}

/**
 * The thread's "Used by this thread" figure, from the host's record of its
 * requests. `client` defaults to the pane's.
 */
export function useThreadUsed(input: {
  readonly subjectType: string | undefined;
  readonly subjectId: string | undefined;
  readonly client?: UsageDashboardClient | undefined;
}): ThreadUsedReading {
  const paneClient = useContext(ThreadUsageClientContext);
  const client = input.client ?? paneClient;
  const filter = useMemo(
    () =>
      input.subjectType === undefined || input.subjectId === undefined
        ? undefined
        : threadUsageFilter(input.subjectType, input.subjectId),
    [input.subjectType, input.subjectId],
  );
  const controller = useUsageDashboardController({
    client,
    enabled: filter !== undefined,
    request: useMemo(
      () => ({ filter: filter ?? ({} as UsageQueryFilter), detailLimit: 1, breakdownLimit: 5 }),
      [filter],
    ),
  });
  return threadUsedReading(controller.status, controller.dashboard);
}

export function threadUsedReading(
  status: string,
  dashboard: UsageDashboardResponse | undefined,
): ThreadUsedReading {
  const summary = dashboard?.summary;
  if (summary === undefined)
    return status === "loading" ? { kind: "loading" } : { kind: "unavailable" };
  // A truncated scan cannot give a complete total, and neither can a request
  // whose runtime reported no usage: that one says no total rather than a low one.
  if (dashboard?.scanTruncated === true || (summary.excludedRecordCount ?? 0) > 0)
    return { kind: "incomplete" };
  if (summary.totals.totalRequests === 0) return { kind: "none" };
  if (summary.requestsWithUnavailableUsage > 0) return { kind: "unreported" };
  return {
    kind: "used",
    inputTokens: summary.totals.totalInputTokens,
    outputTokens: summary.totals.totalOutputTokens,
    requests: summary.totals.totalRequests,
  };
}

/** The figure itself: "57.1K tokens", or what stands in for it. */
export function threadUsedTotal(reading: ThreadUsedReading): string | undefined {
  switch (reading.kind) {
    case "used":
      return `${compactTokenCount(reading.inputTokens + reading.outputTokens)} tokens`;
    case "none":
      return "No usage yet";
    case "incomplete":
      return "Incomplete";
    default:
      return undefined;
  }
}

/**
 * What a row that is always drawn shows at its end: the figure, or in a word
 * why there is none. A name with nothing after it read as a broken row.
 */
export function threadUsedValue(reading: ThreadUsedReading): string {
  switch (reading.kind) {
    case "loading":
      return "Reading";
    case "unavailable":
      return "Not available";
    case "unreported":
      return "Not reported";
    default:
      return threadUsedTotal(reading) ?? "Not reported";
  }
}

/** Its split, in one form everywhere: "55.2K in · 1.9K out". */
export function threadUsedSplit(reading: ThreadUsedReading): string | undefined {
  if (reading.kind !== "used") return undefined;
  return `${compactTokenCount(reading.inputTokens)} in · ${compactTokenCount(reading.outputTokens)} out`;
}

/** The split and how many requests it sums: "55.2K in · 1.9K out · 12 requests". */
export function threadUsedDetail(reading: ThreadUsedReading): string | undefined {
  const split = threadUsedSplit(reading);
  if (split === undefined || reading.kind !== "used") return undefined;
  return `${split} · ${reading.requests.toLocaleString("en")} ${reading.requests === 1 ? "request" : "requests"}`;
}

/** The figure with its split, as the Agents tool writes it on one row. */
export function threadUsedText(reading: ThreadUsedReading): string | undefined {
  const total = threadUsedTotal(reading);
  const split = threadUsedSplit(reading);
  return total === undefined || split === undefined ? total : `${total} (${split})`;
}

/**
 * "Used by this thread" as a row of a fact list, read with the pane's client.
 * Nothing renders until there is a figure to give.
 */
export function ThreadUsedFact(props: {
  readonly subjectType: string;
  readonly subjectId: string;
}) {
  const reading = useThreadUsed({ subjectType: props.subjectType, subjectId: props.subjectId });
  const total = threadUsedTotal(reading);
  const split = threadUsedSplit(reading);
  if (total === undefined) return null;
  // The words are threadUsedText's; the split is its own span so a narrow
  // panel can leave it to the tooltip rather than wrap "out)" onto a line.
  return (
    <>
      <dt>{USED_BY_THIS_THREAD}</dt>
      {split === undefined ? (
        <dd>{total}</dd>
      ) : (
        <dd title={split}>
          {total}
          <span className="thread-used-split"> ({split})</span>
        </dd>
      )}
    </>
  );
}

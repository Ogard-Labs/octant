import {
  readMobileAutomation,
  readMobileAutomationHistory,
} from "@octant/client-runtime/mobile-automations-client";
import type { AutomationDetailResponse, AutomationRun } from "@octant/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePolledResource } from "../runtime/usePolledResource";
import { useMobileSession } from "../session/MobileSessionContext";
import type { AutomationTarget } from "./automationsPresentation";
import {
  automationReadProblem,
  mergeAutomationRuns,
  type AutomationReadProblem,
} from "./automationReads";

const REREAD_MS = 10_000;

/** A read that only failed is thrown, so the poll keeps what it last showed. */
class AutomationReadFailed extends Error {
  readonly problem: AutomationReadProblem;
  constructor(problem: AutomationReadProblem) {
    super(problem);
    this.problem = problem;
  }
}

interface DetailRead {
  readonly detail: AutomationDetailResponse;
  readonly runs: ReadonlyArray<AutomationRun>;
  readonly nextCursor: string | undefined;
}

type Answer =
  | ({ readonly kind: "read" } & DetailRead)
  | { readonly kind: "stopped"; readonly problem: AutomationReadProblem };

/** One automation with its runs, read while it is on screen. */
export function useAutomationDetail(target: AutomationTarget) {
  const { hostId, automationId } = target;
  const { transportForHost } = useMobileSession();
  // A reconnect hands over a new transport for the same computer; what is on
  // screen belongs to the computer and stays.
  const transports = useRef(transportForHost);
  transports.current = transportForHost;
  const connected = transportForHost(hostId) !== undefined;

  const load = useCallback(async (): Promise<Answer> => {
    const transport = transports.current(hostId);
    if (transport === undefined) throw new AutomationReadFailed("unreachable");
    const [detail, history] = await Promise.all([
      readMobileAutomation(transport, automationId),
      readMobileAutomationHistory(transport, automationId),
    ]);
    if (detail.status !== "loaded") {
      const problem = automationReadProblem(detail);
      if (detail.status === "failed") throw new AutomationReadFailed(problem);
      return { kind: "stopped", problem };
    }
    return {
      kind: "read",
      detail: detail.value,
      // The detail names its latest runs too, should only the history fail.
      runs: history.status === "loaded" ? history.value.runs : detail.value.runs,
      nextCursor: history.status === "loaded" ? history.value.nextCursor : undefined,
    };
  }, [automationId, hostId]);
  const { error, reload, value } = usePolledResource(load, { intervalMs: REREAD_MS });
  useEffect(() => {
    if (connected) void reload();
  }, [connected, reload]);

  const [older, setOlder] = useState<{
    readonly runs: ReadonlyArray<AutomationRun>;
    /** Absent until a page was read; undefined inside once there are no more. */
    readonly cursor?: { readonly next: string | undefined };
  }>({ runs: [] });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const read = value?.kind === "read" ? value : undefined;
  // New runs push older ones off the first page, so what was read is kept.
  useEffect(() => {
    if (read === undefined) return;
    setOlder((previous) => ({ ...previous, runs: mergeAutomationRuns(previous.runs, read.runs) }));
  }, [read]);

  const nextCursor = older.cursor === undefined ? read?.nextCursor : older.cursor.next;
  const loadMore = useCallback(async () => {
    const transport = transports.current(hostId);
    if (transport === undefined || nextCursor === undefined) return;
    setLoadingMore(true);
    setMoreFailed(false);
    const page = await readMobileAutomationHistory(transport, automationId, nextCursor);
    setLoadingMore(false);
    if (page.status !== "loaded") {
      setMoreFailed(true);
      return;
    }
    setOlder((previous) => ({
      runs: mergeAutomationRuns(page.value.runs, previous.runs),
      cursor: { next: page.value.nextCursor },
    }));
  }, [automationId, hostId, nextCursor]);

  const runs = useMemo(
    () => mergeAutomationRuns(older.runs, read?.runs ?? []),
    [older.runs, read?.runs],
  );
  const problem =
    value?.kind === "stopped"
      ? value.problem
      : error instanceof AutomationReadFailed
        ? error.problem
        : error === undefined
          ? undefined
          : ("unavailable" as const);
  return {
    detail: read?.detail,
    runs,
    problem,
    reload,
    more:
      nextCursor === undefined
        ? undefined
        : { load: loadMore, loading: loadingMore, failed: moreFailed },
  };
}

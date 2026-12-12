import type { HostResourceSnapshot } from "@octant/contracts/host-resources";
import { useEffect, useMemo, useRef, useState } from "react";
import { relativeTimeLabel } from "../../../lib/relativeTime";
import { scheduleVisibleInterval } from "../../../polling/documentVisibility";
import { useMinuteNow } from "../../../polling/useMinuteTick";
import {
  agentCountLabel,
  capacityLabel,
  computerBars,
  connectionLabel,
  type ComputersCardHost,
} from "../../computers";
import { useActiveAgentRuns } from "../../useActiveAgentRuns";
import { readyReading, type HomeBoardRow, type HomeWidgetReading } from "../reading";
import type { HomeBoardSources, HomeSharedReads, HostResourceRead } from "./sources";

const RESOURCE_POLL_MS = 10_000;
/**
 * Shorter than the poll, so a host that stopped answering loses its figures
 * before the next read is due.
 */
const RESOURCE_READ_TIMEOUT_MS = 5_000;

const TONE = { connected: "positive", reconnecting: "progress", offline: "neutral" } as const;

/**
 * The computers this window is connected to, each on one row: how it is
 * connected, its load where this window may read it, and how many agents run
 * there. A row opens Running filtered to that computer.
 */
export function useComputersReading(
  sources: HomeBoardSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const source = sources.computers;
  const now = useMinuteNow(sources.now);
  const runs = useActiveAgentRuns(source.agentRunClient, source.runRevision);
  const hosts = useMemo(
    () =>
      source.hosts.map((host) =>
        host.hostId === source.launchHostId && runs !== undefined
          ? { ...host, runningAgents: runs.length }
          : host,
      ),
    [runs, source.hosts, source.launchHostId],
  );
  const launchHost = hosts.find((host) => host.hostId === source.launchHostId);
  const quiet = isQuietLaunchHost(
    hosts,
    source.launchHostId,
    runs !== undefined ? runs.length : launchHost?.runningAgents,
  );
  // A quiet tile shows no figures, so it polls none.
  const snapshots = useVisibleResourceReads(
    quiet ? [] : hosts,
    source.readResources,
    source.pollMs ?? RESOURCE_POLL_MS,
    shared.generation,
  );
  if (quiet) return readyReading([]);
  return readyReading(
    hosts.map((host): HomeBoardRow => {
      const snapshot = snapshots.get(host.hostId);
      const bars =
        host.connection !== "offline" && snapshot !== undefined
          ? computerBars(snapshot)
          : undefined;
      return {
        id: `computer:${host.hostId}`,
        glyph: "computer",
        tone: TONE[host.connection],
        label: connectionLabel(host.connection),
        title: host.name,
        meta: [
          connectionLabel(host.connection),
          ...(host.connection === "offline"
            ? [
                host.lastSeenAt === undefined
                  ? "Not seen yet"
                  : `Last seen ${relativeTimeLabel(host.lastSeenAt, now)}`,
              ]
            : bars === undefined
              ? []
              : [
                  capacityLabel(bars.cores, bars.totalMemoryBytes),
                  `CPU ${String(bars.cpuPercent)}%`,
                  `Memory ${String(bars.memoryPercent)}%`,
                  ...(bars.diskPercent === undefined ? [] : [`Disk ${String(bars.diskPercent)}%`]),
                ]),
        ],
        ...(host.lastSeenAt === undefined ? {} : { at: host.lastSeenAt }),
        ...(host.runningAgents === undefined ? {} : { chip: agentCountLabel(host.runningAgents) }),
        onOpen: () => source.onOpenRunning(host.hostId),
      };
    }),
  );
}

/**
 * True when Home has nothing to show about computers: this computer alone,
 * and no agent running on it. An unknown launch-host count is treated as
 * quiet so gauges do not flash while the shared run read is still landing.
 */
function isQuietLaunchHost(
  hosts: ReadonlyArray<ComputersCardHost>,
  launchHostId: string,
  runningAgents: number | undefined,
): boolean {
  if (hosts.length !== 1) return false;
  const only = hosts[0];
  if (only === undefined || only.hostId !== launchHostId) return false;
  return runningAgents === undefined || runningAgents === 0;
}

/**
 * Reads while the tile is on the page and the window is visible. Hiding the
 * window clears the timer; it does not keep sampling in the background.
 *
 * A host that has not answered its last read is not asked again, so a slow
 * computer never collects a queue of reads. A read that takes longer than
 * `RESOURCE_READ_TIMEOUT_MS` is given up on (its request is aborted) and
 * leaves that host without figures until the next read answers. Closing the
 * page aborts every read still in flight.
 */
function useVisibleResourceReads(
  hosts: ReadonlyArray<ComputersCardHost>,
  readResources: (hostId: string, signal: AbortSignal) => Promise<HostResourceRead>,
  pollMs: number,
  /** Counts the page's Refreshes: each one reads every host now. */
  refresh = 0,
): ReadonlyMap<string, HostResourceSnapshot> {
  const [snapshots, setSnapshots] = useState<ReadonlyMap<string, HostResourceSnapshot>>(
    () => new Map(),
  );
  const readRef = useRef(readResources);
  readRef.current = readResources;
  const allowedKey = hosts
    .filter((host) => host.figuresAllowed && host.connection !== "offline")
    .map((host) => host.hostId)
    .join("\0");

  useEffect(() => {
    const ids = allowedKey.length === 0 ? [] : allowedKey.split("\0");
    const allowed = new Set(ids);
    const inFlight = new Map<
      string,
      { readonly controller: AbortController; readonly timer: ReturnType<typeof setTimeout> }
    >();
    let stopped = false;

    const apply = (hostId: string, result: HostResourceRead) => {
      if (stopped) return;
      // A read that fails leaves no figures rather than the last ones: kept,
      // they read as the host's current load with nothing to say they are old.
      setSnapshots((current) => {
        const next = new Map(current);
        if (result.status === "ready") next.set(hostId, result.snapshot);
        else next.delete(hostId);
        return next;
      });
    };

    const readOne = (hostId: string) => {
      if (inFlight.has(hostId)) return;
      const controller = new AbortController();
      const settle = (result: HostResourceRead) => {
        const pending = inFlight.get(hostId);
        if (pending?.controller !== controller) return;
        clearTimeout(pending.timer);
        inFlight.delete(hostId);
        apply(hostId, result);
      };
      const timer = setTimeout(() => {
        controller.abort();
        settle({ status: "unavailable" });
      }, RESOURCE_READ_TIMEOUT_MS);
      inFlight.set(hostId, { controller, timer });
      void readRef
        .current(hostId, controller.signal)
        .then(settle, () => settle({ status: "unavailable" }));
    };

    setSnapshots((current) => {
      const next = new Map<string, HostResourceSnapshot>();
      for (const [hostId, snapshot] of current) {
        if (allowed.has(hostId)) next.set(hostId, snapshot);
      }
      return next;
    });

    const readAll = () => {
      for (const hostId of ids) readOne(hostId);
    };
    const stopTimer = scheduleVisibleInterval(readAll, pollMs, { runImmediately: true });
    return () => {
      stopped = true;
      stopTimer();
      for (const pending of inFlight.values()) {
        clearTimeout(pending.timer);
        pending.controller.abort();
      }
      inFlight.clear();
    };
  }, [allowedKey, pollMs, refresh]);

  return snapshots;
}

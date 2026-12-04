import { useMemo } from "react";
import { relativeTimeLabel } from "../../../lib/relativeTime";
import { useMinuteNow } from "../../../polling/useMinuteTick";
import { isQuietLaunchHost, RESOURCE_POLL_MS, useVisibleResourceReads } from "../../ComputersCard";
import { agentCountLabel, capacityLabel, computerBars, connectionLabel } from "../../computers";
import { useActiveAgentRuns } from "../../useActiveAgentRuns";
import { readyReading, type HomeBoardRow, type HomeWidgetReading } from "../reading";
import type { HomeBoardSources, HomeSharedReads } from "./sources";

const TONE = { connected: "positive", reconnecting: "warning", offline: "neutral" } as const;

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

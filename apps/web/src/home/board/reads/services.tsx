import { runningServiceHealthLabel, runningServiceName } from "../../runningServices";
import { RunningServiceListItem } from "../../RunningServicesCard";
import { useRunningServices } from "../../useRunningServices";
import { LOADING, readyReading, type HomeWidgetReading } from "../reading";
import type { HomeBoardSources, HomeSharedReads } from "./sources";

/**
 * The servers listening in the host's Code Projects, each with Open and Stop
 * (confirmed where Octant does not own it), read on the Local servers
 * cadence while the page is visible.
 */
export function useLocalServersReading(
  sources: HomeBoardSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const source = sources.services;
  const controller = useRunningServices({ client: source.client, refresh: shared.generation });
  if (source.client === undefined) {
    return { status: "unavailable", sentence: "This window cannot list local servers." };
  }
  if (controller.status === "loading") return LOADING;
  if (controller.status === "unavailable") {
    return {
      status: "failed",
      sentence: controller.unavailableMessage ?? "Octant could not check for local servers.",
    };
  }
  return readyReading(
    controller.services.map((service) => ({
      id: `service:${String(service.listenerId)}`,
      glyph: "service" as const,
      tone: "running" as const,
      label: runningServiceHealthLabel(service.health),
      title: runningServiceName(service),
      meta: [],
      custom: () => (
        <RunningServiceListItem controller={controller} service={service} slot source={source} />
      ),
    })),
  );
}

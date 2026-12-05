import type { AutomationRunLifecycle } from "@octant/contracts";
import { useMemo } from "react";
import {
  automationNextRunLabel,
  automationRunStatusLabel,
} from "../../../automation/automationCenterModel";
import type { HomeListTone } from "../../homeListModel";
import { LOADING, readyReading, type HomeBoardRow, type HomeWidgetReading } from "../reading";
import { useLoaded, type HomeBoardSources, type HomeSharedReads } from "./sources";

function toneOf(lifecycle: AutomationRunLifecycle | undefined): HomeListTone {
  switch (lifecycle) {
    case "failed":
    case "interrupted":
      return "negative";
    case "running":
    case "dispatching":
    case "queued":
      return "running";
    case "waiting":
    case "awaiting-confirmation":
      return "warning";
    case "completed":
      return "positive";
    default:
      return "neutral";
  }
}

/** The automations on this host: when each runs next and how its last run went. */
export function useAutomationsReading(
  sources: HomeBoardSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const source = sources.automations;
  const loaded = useLoaded(shared.automations);
  return useMemo(() => {
    if (source === undefined) {
      return { status: "unavailable", sentence: "This window cannot list automations." };
    }
    if (loaded.status === "loading") return LOADING;
    if (loaded.status === "failed") {
      return { status: "failed", sentence: "Octant could not read automations." };
    }
    return readyReading(
      loaded.value.map((automation): HomeBoardRow => {
        const last = automation.latestRunLifecycle;
        return {
          id: `automation:${String(automation.id)}`,
          glyph: "automation",
          tone: toneOf(last),
          label: last === undefined ? "Not run yet" : automationRunStatusLabel(last),
          title: automation.displayName,
          meta: [
            `Next ${automationNextRunLabel(automation.nextDueAt)}`,
            last === undefined ? "" : `Last ${automationRunStatusLabel(last).toLowerCase()}`,
          ],
          onOpen: () => source.onOpen(String(automation.id)),
        };
      }),
    );
  }, [loaded, source]);
}

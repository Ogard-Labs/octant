import type { AutomationRunLifecycle } from "@octant/contracts";
import { useMemo } from "react";
import {
  automationNextRunLabel,
  automationRunStatusLabel,
} from "../../../automation/automationCenterModel";
import { clockInZone, isoDateInZone } from "../../../automation/routineCalendarModel";
import { useMinuteNow } from "../../../polling/useMinuteTick";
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
      return "progress";
    // Confirming a run waits on the person; a run that waits on anything else does not.
    case "awaiting-confirmation":
      return "held";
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

/**
 * Enabled routines whose next run falls on today's local calendar day, from
 * the same shared automations read. Scoped to the active Project when one is
 * open, or across all Projects (naming each Project) when none is active.
 */
export function useRoutinesDueTodayReading(
  sources: HomeBoardSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const source = sources.automations;
  const activeProjectId = sources.activeProjectId;
  const now = useMinuteNow(sources.now);
  const loaded = useLoaded(shared.automations);
  return useMemo(() => {
    if (source === undefined) {
      return { status: "unavailable", sentence: "This window cannot list automations." };
    }
    if (loaded.status === "loading") return LOADING;
    if (loaded.status === "failed") {
      return { status: "failed", sentence: "Octant could not read automations." };
    }
    const timeZone = source.timeZone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    const today = isoDateInZone(now, timeZone);
    const due = loaded.value
      .flatMap((routine) => {
        if (routine.lifecycle !== "enabled" || routine.nextDueAt === null) return [];
        if (
          activeProjectId !== undefined &&
          String(routine.projectId) !== String(activeProjectId)
        ) {
          return [];
        }
        const dueMs = Date.parse(routine.nextDueAt);
        if (!Number.isFinite(dueMs) || isoDateInZone(dueMs, timeZone) !== today) return [];
        return [{ routine, dueMs, nextDueAt: routine.nextDueAt }];
      })
      .toSorted(
        (left, right) =>
          left.dueMs - right.dueMs ||
          left.routine.displayName.localeCompare(right.routine.displayName),
      );
    return readyReading(
      due.map(({ routine, dueMs, nextDueAt }): HomeBoardRow => {
        const last = routine.latestRunLifecycle;
        const projectName =
          activeProjectId === undefined
            ? (source.projectNames?.get(String(routine.projectId)) ?? "")
            : "";
        return {
          id: `routine-due:${String(routine.id)}`,
          glyph: "automation",
          tone: toneOf(last),
          label: last === undefined ? "Scheduled today" : automationRunStatusLabel(last),
          title: routine.displayName,
          meta: [
            clockInZone(dueMs, timeZone),
            projectName,
            last === undefined ? "" : `Last ${automationRunStatusLabel(last).toLowerCase()}`,
          ],
          at: nextDueAt,
          onOpen: () => source.onOpen(String(routine.id)),
        };
      }),
    );
  }, [activeProjectId, loaded, now, source]);
}

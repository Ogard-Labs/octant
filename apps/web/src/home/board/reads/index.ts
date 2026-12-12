import type { HomeWidgetRead } from "@octant/contracts/home-widgets";
import { DEFAULT_HOME_ACTIVITY } from "@octant/domain/activity-range-policy";
import { activityRangeLabel } from "../../ActivityRangeField";
import { useHomeActivityReading } from "../../CodeHomeActivity";
import type { HomeTileAction, HomeWidgetReading } from "../reading";
import { useAutomationsReading, useRoutinesDueTodayReading } from "./automations";
import { useBranchesToPushReading } from "./branchesToPush";
import { useComputersReading } from "./computers";
import { useNewIssuesReading, useOpenIssuesReading } from "./issues";
import { useFailingChecksReading, usePullRequestsReading } from "./pullRequests";
import { useYourRepositoriesReading } from "./repositories";
import { useWaitingRequestsReading } from "./requests";
import { useLocalServersReading } from "./services";
import type { HomeBoardSources, HomeSharedReads } from "./sources";
import {
  usePinnedThreadsReading,
  useRecentThreadsReading,
  useWorkingThreadsReading,
} from "./threads";
import { useTurnsByHourReading } from "./turns";
import { usePlanWindowsReading } from "./usage";

export type HomeReadHook = (
  sources: HomeBoardSources,
  shared: HomeSharedReads,
) => HomeWidgetReading;

const RETIRED_HANDOVERS_READING: HomeWidgetReading = {
  status: "unavailable",
  sentence: "Handovers are no longer available.",
};

function useRetiredHandoversReading(): HomeWidgetReading {
  return RETIRED_HANDOVERS_READING;
}

/** How each read is made, called as a hook by one component per read on the board. */
export const HOME_READS: { readonly [Read in HomeWidgetRead]: HomeReadHook } = {
  "waiting-requests": useWaitingRequestsReading,
  "working-threads": useWorkingThreadsReading,
  "plan-usage": usePlanWindowsReading,
  "pull-requests": usePullRequestsReading,
  "turns-by-hour": useTurnsByHourReading,
  "recent-threads": useRecentThreadsReading,
  "open-issues": useOpenIssuesReading,
  "new-issues": useNewIssuesReading,
  activity: useHomeActivityReading,
  "local-servers": useLocalServersReading,
  computers: useComputersReading,
  automations: useAutomationsReading,
  handovers: useRetiredHandoversReading,
  "failing-checks": useFailingChecksReading,
  "your-repositories": useYourRepositoriesReading,
  "branches-to-push": useBranchesToPushReading,
  "routines-due-today": useRoutinesDueTodayReading,
  "pinned-threads": usePinnedThreadsReading,
};

/**
 * The place that owns a read's whole list, which See all opens. It is known
 * before the read answers, so See all is drawn from the first frame and never
 * appears late; a read with no such place has none. Handovers have no page:
 * Home is the only place one is continued, so their whole list opens over
 * Home (`openOnHome`), or one past the tile's slots could never be reached.
 */
export function homeReadSeeAll(
  read: HomeWidgetRead,
  sources: HomeBoardSources,
  openOnHome: () => void,
): HomeTileAction | undefined {
  const open = ((): (() => void) | undefined => {
    switch (read) {
      case "waiting-requests":
        return sources.needsYou?.onOpenInbox;
      case "working-threads":
        return sources.workingNow.onOpenRunning;
      case "pull-requests":
      case "failing-checks":
        return sources.pullRequests.onOpenAll;
      case "recent-threads":
        return sources.recentWork.onOpenList;
      case "open-issues":
      case "new-issues":
        return sources.issues?.onOpenAll;
      case "computers":
        return sources.computers.onOpenAll;
      case "automations":
      case "routines-due-today":
        return sources.automations?.onOpenAll;
      case "your-repositories":
        return sources.repositories.onOpenAll;
      case "branches-to-push":
        return sources.branchesToPush.availability.status === "available" &&
          sources.branchesToPush.read !== undefined
          ? openOnHome
          : undefined;
      case "pinned-threads":
        return sources.pinnedThreads.onOpenList;
      case "plan-usage":
      case "turns-by-hour":
        return sources.onOpenUsage;
      case "handovers":
      case "activity":
      case "local-servers":
        return undefined;
    }
  })();
  return open === undefined ? undefined : { label: "See all", onSelect: open };
}

/**
 * What Octant's widget for a read is called while the board is open, where
 * that follows the person's choice: This week names the board's timeframe,
 * so its head reads "Today" once the person picks today. Known before the
 * read answers, like See all.
 */
export function homeReadName(read: HomeWidgetRead, sources: HomeBoardSources): string | undefined {
  if (read !== "activity") return undefined;
  return activityRangeLabel((sources.activity?.choice ?? DEFAULT_HOME_ACTIVITY).sharedRange);
}

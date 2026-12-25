import type { HomeWidgetRead } from "@octant/contracts/home-widgets";
import { useHomeActivityReading } from "../../CodeHomeActivity";
import type { HomeAction, HomeWidgetReading } from "../reading";
import { useAutomationsReading, useRoutinesDueTodayReading } from "./automations";
import { useBranchesToPushReading } from "./branchesToPush";
import { useComputersReading } from "./computers";
import { useFinishedThreadsReading } from "./finished";
import { useHandoversReading } from "./handovers";
import { useNewIssuesReading, useOpenIssuesReading } from "./issues";
import { useFailingChecksReading, usePullRequestsReading } from "./pullRequests";
import { useYourRepositoriesReading } from "./repositories";
import { useWaitingRequestsReading } from "./requests";
import { useLocalServersReading } from "./services";
import type { HomeReadSources, HomeSharedReads } from "./sources";
import {
  usePinnedThreadsReading,
  useRecentThreadsReading,
  useWorkingThreadsReading,
} from "./threads";
import { useTurnsByHourReading } from "./turns";
import { usePlanWindowsReading } from "./usage";

export type HomeReadHook = (sources: HomeReadSources, shared: HomeSharedReads) => HomeWidgetReading;

/** How each read is made, called as a hook by one component per read on Home. */
export const HOME_READS: { readonly [Read in HomeWidgetRead]: HomeReadHook } = {
  "waiting-requests": useWaitingRequestsReading,
  "working-threads": useWorkingThreadsReading,
  "finished-threads": useFinishedThreadsReading,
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
  handovers: useHandoversReading,
  "failing-checks": useFailingChecksReading,
  "your-repositories": useYourRepositoriesReading,
  "branches-to-push": useBranchesToPushReading,
  "routines-due-today": useRoutinesDueTodayReading,
  "pinned-threads": usePinnedThreadsReading,
};

/**
 * The destination a section offers once its list has rows. Branches have no
 * page, so their whole list opens over Home to reach any past the section's.
 */
export function homeReadSeeAll(
  read: HomeWidgetRead,
  sources: HomeReadSources,
  openOnHome: () => void,
): HomeAction | undefined {
  const open = ((): (() => void) | undefined => {
    switch (read) {
      case "waiting-requests":
        return sources.needsYou?.onOpenInbox;
      case "working-threads":
        return sources.workingNow.onOpenRunning;
      case "finished-threads":
        return sources.finished.onOpenAll;
      case "pull-requests":
      case "failing-checks":
        return sources.pullRequests.onOpenAll;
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
      case "plan-usage":
      case "turns-by-hour":
        return sources.onOpenUsage;
      case "handovers":
        return sources.handovers ? openOnHome : undefined;
      case "activity":
      case "local-servers":
      // No page lists what these two list. Closing Home, as their headings once
      // did, left the person on whatever was open under it.
      case "recent-threads":
      case "pinned-threads":
        return undefined;
    }
  })();
  return open === undefined ? undefined : { label: "See all", onSelect: open };
}

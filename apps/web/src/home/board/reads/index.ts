import type { HomeWidgetRead } from "@octant/contracts/home-widgets";
import type { HomeTileAction, HomeWidgetReading } from "../reading";
import { useAutomationsReading } from "./automations";
import { useComputersReading } from "./computers";
import { useHandoversReading } from "./handovers";
import { useNewIssuesReading, useOpenIssuesReading } from "./issues";
import { useFailingChecksReading, usePullRequestsReading } from "./pullRequests";
import { useWaitingRequestsReading } from "./requests";
import { useLocalServersReading } from "./services";
import type { HomeBoardSources, HomeSharedReads } from "./sources";
import { useRecentThreadsReading, useWorkingThreadsReading } from "./threads";

export type HomeReadHook = (
  sources: HomeBoardSources,
  shared: HomeSharedReads,
) => HomeWidgetReading;

/**
 * How each read is made, called as a hook by one component per read on the
 * board. The figures and the chart (plan usage, today's turns, the week's
 * activity) are not read yet: their tiles hold their placeholders.
 */
export const HOME_READS: { readonly [Read in HomeWidgetRead]: HomeReadHook | undefined } = {
  "waiting-requests": useWaitingRequestsReading,
  "working-threads": useWorkingThreadsReading,
  "plan-usage": undefined,
  "pull-requests": usePullRequestsReading,
  "turns-by-hour": undefined,
  "recent-threads": useRecentThreadsReading,
  "open-issues": useOpenIssuesReading,
  "new-issues": useNewIssuesReading,
  activity: undefined,
  "local-servers": useLocalServersReading,
  computers: useComputersReading,
  automations: useAutomationsReading,
  handovers: useHandoversReading,
  "failing-checks": useFailingChecksReading,
};

/**
 * The place that owns a read's whole list, which See all opens. It is known
 * before the read answers, so See all is drawn from the first frame and never
 * appears late; a read with no such place has none.
 */
export function homeReadSeeAll(
  read: HomeWidgetRead,
  sources: HomeBoardSources,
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
        return sources.automations?.onOpenAll;
      case "plan-usage":
      case "turns-by-hour":
      case "activity":
      case "local-servers":
      case "handovers":
        return undefined;
    }
  })();
  return open === undefined ? undefined : { label: "See all", onSelect: open };
}

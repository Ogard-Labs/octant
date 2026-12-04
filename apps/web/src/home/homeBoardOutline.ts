import type { HomeCardCustomization } from "@octant/contracts/shell";
import { homeBoardOf } from "@octant/domain/home-board";
import type { HomeSources } from "../app/homeStart";
import type { HomeBoardOutlineProps } from "../surface/SurfaceLoading";

const NO_HOME_CHOICES: HomeCardCustomization = { order: [], visibility: [] };

/** The person's Home choices, or none before the window has its settings. */
export function homeChoicesOf(sources: Pick<HomeSources, "settings">): HomeCardCustomization {
  return sources.settings?.homeCards ?? NO_HOME_CHOICES;
}

/** Whether this window can continue a handover: it holds the move routes. */
export function continuesHandoversIn(sources: Pick<HomeSources, "threadMoveClient">): boolean {
  return sources.threadMoveClient !== undefined;
}

/**
 * Home's outline as its page will draw it, from what the window already
 * holds: the stored board at its sizes, the status line's parts and the
 * header's controls. Every fallback on the way to Home and the page itself
 * derive it here, so the shape never changes when the page arrives.
 */
export function homeBoardOutline(
  sources: Pick<
    HomeSources,
    | "activeMode"
    | "codeClient"
    | "counts"
    | "githubPluginEffective"
    | "settings"
    | "threadMoveClient"
  >,
): HomeBoardOutlineProps {
  return {
    placements: homeBoardOf(homeChoicesOf(sources), {
      continuesHandovers: continuesHandoversIn(sources),
    }),
    counts: sources.counts,
    pullRequests: sources.githubPluginEffective,
    timeframe: sources.activeMode === "code" && sources.codeClient.readHomeActivity !== undefined,
  };
}

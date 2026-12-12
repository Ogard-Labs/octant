import type { HomeCardCustomization } from "@octant/contracts/shell";
import { homeBoardOf, isDefaultHomeBoard } from "@octant/domain/home-board";
import type { HomeSources } from "../app/homeStart";
import type { HomeBoardOutlineProps } from "../surface/SurfaceLoading";

const NO_HOME_CHOICES: HomeCardCustomization = { order: [], visibility: [] };

/** The person's Home choices, or none before the window has its settings. */
export function homeChoicesOf(sources: Pick<HomeSources, "settings">): HomeCardCustomization {
  return sources.settings?.homeCards ?? NO_HOME_CHOICES;
}

/** Keep the layout and placements together until this window rearranges them. */
export function homeBoardLayout(choices: HomeCardCustomization) {
  return { placements: homeBoardOf(choices), overview: isDefaultHomeBoard(choices) };
}

/**
 * Home's outline as its page will draw it, from what the window already
 * holds: the stored board at its sizes, the status line's parts and the
 * header's controls. Every fallback on the way to Home and the page itself
 * derive it here, so the shape never changes when the page arrives.
 */
export function homeBoardOutline(
  sources: Pick<HomeSources, "codeClient" | "counts" | "githubPluginEffective" | "settings">,
): HomeBoardOutlineProps {
  return {
    ...homeBoardLayout(homeChoicesOf(sources)),
    counts: sources.counts,
    pullRequests: sources.githubPluginEffective,
    timeframe: sources.codeClient.readHomeActivity !== undefined,
  };
}

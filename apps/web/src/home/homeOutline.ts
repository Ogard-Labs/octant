import type { HomeCardCustomization } from "@octant/contracts/shell";
import { homeSectionsOf } from "@octant/domain/home-sections";
import type { HomeSources } from "../app/homeStart";
import type { SharedPendingRequestRead } from "../pendingRequests/usePendingRequests";
import type { HomeOutlineProps } from "../surface/SurfaceLoading";
import { promisedRequests } from "./homeCounts";

const NO_HOME_CHOICES: HomeCardCustomization = { order: [], visibility: [] };

/** The most rows a section holds a place for before its own read answers. */
export const PROMISED_ROWS = 3;

/** The person's Home choices, or none before the window has its settings. */
export function homeChoicesOf(sources: Pick<HomeSources, "settings">): HomeCardCustomization {
  return sources.settings?.homeCards ?? NO_HOME_CHOICES;
}

/**
 * How many requests Needs you will list, from the window's own read of them
 * and what the person's other computers hold; undefined while that read has
 * not answered, or was refused.
 */
export function waitingRequestCount(
  shared: SharedPendingRequestRead | undefined,
  otherComputerAsks: HomeSources["otherComputerAsks"] = [],
): number | undefined {
  // A window with nothing to read them through has none to list.
  if (shared === undefined) return otherComputerAsks.length;
  if (shared.read.status !== "ready" || shared.read.unavailable === true) return undefined;
  const { asks, requests, workflowQuestions } = shared.read;
  return requests.length + workflowQuestions.length + asks.length + otherComputerAsks.length;
}

/**
 * Home's outline as its page will draw it, from what the window already
 * holds. What waits, what works and what finished is known before the page
 * asks, so those have a place held, at as many rows as there are; a section
 * the window cannot promise is left out rather than drawn and taken away. What
 * waits comes from the window's own list of requests once it has one: the
 * count of threads can say nobody needs an answer while a decision waits.
 */
export function homeOutline(
  sources: Pick<HomeSources, "counts" | "otherComputerAsks" | "pendingRequestRead" | "settings">,
): HomeOutlineProps {
  const { counts } = sources;
  const requests = waitingRequestCount(sources.pendingRequestRead, sources.otherComputerAsks);
  const waiting = requests ?? promisedRequests(counts);
  const shown = homeSectionsOf(homeChoicesOf(sources)).filter(({ column }) => column === "main");
  return {
    counts,
    requests,
    sections: shown.flatMap(({ id }) => {
      const rows =
        id === "needs-you"
          ? waiting
          : id === "working-now"
            ? counts.working
            : id === "finished"
              ? counts.finished
              : 0;
      return rows === 0 ? [] : [{ id, rows: Math.min(rows, PROMISED_ROWS) }];
    }),
  };
}

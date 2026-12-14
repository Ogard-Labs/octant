import type { OctantMode } from "@octant/contracts";

/** What only the host wiring can see about a thread, asked per candidate. */
export interface QuietThreadHoldSources {
  /** A follow-up that was sent but has not started a turn yet. */
  readonly hasQueuedMessage: (mode: OctantMode, threadId: string) => boolean;
  readonly hasWakeup: (mode: OctantMode, threadId: string) => boolean;
  /** A routine aimed at the thread, or waiting for it to finish. */
  readonly hasRoutine: (threadId: string) => boolean;
  /** A finished turn that closed with an ask still waiting on the person. */
  readonly hasPendingDecision: (mode: OctantMode, threadId: string) => boolean;
  readonly keptForOpenPullRequest: (threadId: string) => boolean;
}

/**
 * Whether the settle-after-inactivity rule must leave a thread alone for a
 * reason its projections do not show. A thread whose last turn asked the
 * person to choose is not quiet: settling it would drop the ask from the list
 * after the window with nobody having answered.
 */
export function quietThreadHeld(sources: QuietThreadHoldSources) {
  return (mode: OctantMode) =>
    (threadId: string): boolean => {
      if (sources.hasQueuedMessage(mode, threadId)) return true;
      // Chat threads have no wake-ups.
      if (mode !== "chat" && sources.hasWakeup(mode, threadId)) return true;
      if (sources.hasRoutine(threadId)) return true;
      if (sources.hasPendingDecision(mode, threadId)) return true;
      return mode === "code" && sources.keptForOpenPullRequest(threadId);
    };
}

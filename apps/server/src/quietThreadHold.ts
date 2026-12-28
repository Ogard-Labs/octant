import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts";
import type { AutomationDefinition } from "@octant/contracts/automation";

/** What only the host wiring can see about a thread, asked per candidate. */
export interface QuietThreadHoldSources {
  /** A follow-up that was sent but has not started a turn yet. */
  readonly hasQueuedMessage: (mode: ThreadRoute, threadId: string) => boolean;
  readonly hasWakeup: (mode: ThreadRoute, threadId: string) => boolean;
  /** A routine aimed at the thread, or waiting for it to finish. */
  readonly hasRoutine: (threadId: string) => boolean;
  /** A finished turn that closed with an ask still waiting on the person. */
  readonly hasPendingDecision: (mode: ThreadRoute, threadId: string) => boolean;
  readonly keptForOpenPullRequest: (threadId: string) => boolean;
}

/**
 * Whether the settle-after-inactivity rule must leave a thread alone for a
 * reason its projections do not show. A thread whose last turn asked the
 * person to choose is not quiet: settling it would drop the ask from the list
 * after the window with nobody having answered.
 */
export function quietThreadHeld(sources: QuietThreadHoldSources) {
  return (mode: ThreadRoute) =>
    (threadId: string): boolean => {
      if (sources.hasQueuedMessage(mode, threadId)) return true;
      // Text threads have no wake-ups.
      if (mode !== THREAD_ROUTE.text && sources.hasWakeup(mode, threadId)) return true;
      if (sources.hasRoutine(threadId)) return true;
      if (sources.hasPendingDecision(mode, threadId)) return true;
      return mode === THREAD_ROUTE.checkout && sources.keptForOpenPullRequest(threadId);
    };
}

/**
 * Whether a routine keeps a thread from settling while it is quiet: one that
 * runs its turns in the thread or waits for it to finish. A routine that only
 * came from the thread runs elsewhere, and an archived or used-up one runs no
 * more, so neither holds the thread; a paused one may resume, so it does.
 */
export function routineHoldsThread(
  definition: Pick<
    AutomationDefinition,
    "lifecycle" | "originThreadId" | "targetPolicy" | "trigger"
  >,
  threadId: string,
): boolean {
  if (definition.lifecycle === "archived" || definition.lifecycle === "exhausted") return false;
  const waitsOnThread =
    definition.trigger.kind === "thread-finished" &&
    String(definition.trigger.targetThreadId) === threadId;
  return waitsOnThread || routineNeedsThread(definition, threadId);
}

/** An archived thread cannot take the routine's next turn, even after a pause. */
export function routineNeedsThread(
  definition: Pick<AutomationDefinition, "lifecycle" | "originThreadId" | "targetPolicy">,
  threadId: string,
): boolean {
  return (
    definition.lifecycle !== "archived" &&
    definition.lifecycle !== "exhausted" &&
    definition.targetPolicy === "same-thread" &&
    definition.originThreadId === threadId
  );
}

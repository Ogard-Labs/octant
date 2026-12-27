import type { GoalLoop, ThreadGoal } from "@octant/contracts";
import { goalCriteriaSummary, goalLoopBurnDown } from "@octant/domain";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { GOAL_COPY } from "./goalCopy";
import { tShared } from "../language/translate";

const MS_PER_MINUTE = 60_000;

/** The Goal in one line, for the panes row: how it stands, then what it is. */
export function goalRowDetail(goal: ThreadGoal | null): string {
  if (goal === null) return GOAL_COPY.none;
  return `${goalStanding(goal)} · ${formatScreenshotSafeLabel(goal.objective)}`;
}

/** "Active · 1 of 3 met"; the count is left out where nothing is asked for. */
export function goalStanding(goal: ThreadGoal): string {
  const criteria = goal.criteria ?? [];
  const status = GOAL_COPY.status[goal.status];
  return criteria.length === 0 ? status : `${status} · ${tShared(goalCriteriaSummary(criteria))}`;
}

/**
 * The line under the conversation, for a Goal that is worked on or has spent
 * its budget. A paused or finished one says nothing there.
 */
export function goalLine(goal: ThreadGoal): string | undefined {
  const objective = formatScreenshotSafeLabel(goal.objective);
  if (goal.status === "budget-limited")
    return `${GOAL_COPY.title} · ${GOAL_COPY.status["budget-limited"]} · ${objective}`;
  if (goal.status !== "active") return undefined;
  const criteria = goal.criteria ?? [];
  return criteria.length === 0
    ? `${GOAL_COPY.title} · ${objective}`
    : `${GOAL_COPY.title} · ${tShared(goalCriteriaSummary(criteria))} · ${objective}`;
}

export function goalUsed(goal: ThreadGoal): string {
  const { turnsUsed, elapsedMs, tokensUsed } = goal.usage;
  return GOAL_COPY.usedReading(turnsUsed, Math.ceil(elapsedMs / MS_PER_MINUTE), tokensUsed);
}

/** How much of the tightest limit is gone; no fraction where the Goal has no budget. */
export function goalSpent(goal: ThreadGoal): {
  readonly text: string;
  readonly fraction: number | undefined;
} {
  const burn = goalLoopBurnDown(goal.budget, goal.usage);
  return burn.limiting === "none"
    ? { text: GOAL_COPY.loopNoBudget, fraction: undefined }
    : {
        text: GOAL_COPY.loopSpent(
          Math.round(burn.fractionSpent * 100),
          GOAL_COPY.loopLimit[burn.limiting],
        ),
        fraction: burn.fractionSpent,
      };
}

export type LoopAction = "start" | "pause" | "resume" | "stop" | "withhold-tools";

/** What the person can do with the loop as it stands, in the computer's order. */
export function loopActions(loop: GoalLoop | null): ReadonlyArray<LoopAction> {
  if (loop === null || loop.status === "stopped" || loop.status === "complete") return ["start"];
  return [loop.status === "running" ? "pause" : "resume", "stop", "withhold-tools"];
}

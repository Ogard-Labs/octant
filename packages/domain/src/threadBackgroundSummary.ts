import type { ThreadWakeup } from "@octant/contracts";
import { inEnglish, type Say } from "./say";

/**
 * The lead words for what an idle thread still runs or waits on, counted when
 * there is more than one: "Running 2 tasks", "Waiting on 1 wake-up, 1 agent",
 * or "Waiting" alone when the one entry beside it says the rest. An agent's
 * entry is only its task, and "Waiting" before it would say that the agent
 * waits, so one agent is counted too. A caller with
 * nothing to list draws nothing and does not ask.
 */
export function threadBackgroundSummary(
  listed: {
    readonly tasks: number;
    readonly pullRequests: ReadonlyArray<{
      readonly paused: boolean;
      readonly target: { readonly forge?: "gitlab" | undefined };
    }>;
    readonly wakeups: ReadonlyArray<Pick<ThreadWakeup, "status">>;
    readonly agents: number;
  },
  say: Say = inEnglish,
): string {
  const { tasks, pullRequests, wakeups, agents } = listed;
  const pausedPullRequests =
    pullRequests.length > 0 &&
    wakeups.length === 0 &&
    agents === 0 &&
    pullRequests.every((wait) => wait.paused);
  const waitingParts: string[] = [];
  const merges = pullRequests.filter((wait) => wait.target.forge === "gitlab").length;
  const pulls = pullRequests.length - merges;
  if (pulls > 0)
    waitingParts.push(pulls === 1 ? say`${pulls} pull request` : say`${pulls} pull requests`);
  if (merges > 0)
    waitingParts.push(merges === 1 ? say`${merges} merge request` : say`${merges} merge requests`);
  if (wakeups.length > 0)
    waitingParts.push(
      wakeups.length === 1 ? say`${wakeups.length} wake-up` : say`${wakeups.length} wake-ups`,
    );
  if (agents > 0) waitingParts.push(agents === 1 ? say`${agents} agent` : say`${agents} agents`);

  const running = tasks === 1 ? say`${tasks} task` : say`${tasks} tasks`;
  const waitedOn = waitingParts.join(", ");
  if (waitingParts.length === 0) return tasks === 1 ? say`Running` : say`Running ${running}`;
  if (tasks > 0) {
    return pausedPullRequests
      ? say`Running ${running}, paused on ${waitedOn}`
      : say`Running ${running}, waiting on ${waitedOn}`;
  }
  const waitingCount = pullRequests.length + wakeups.length + agents;
  if (waitingCount === 1 && agents === 0) {
    if (pausedPullRequests) return say`Paused`;
    if (wakeups.length === 1 && wakeups[0]?.status === "missed") return say`Missed wake-up`;
    return say`Waiting`;
  }
  return pausedPullRequests ? say`Paused on ${waitedOn}` : say`Waiting on ${waitedOn}`;
}

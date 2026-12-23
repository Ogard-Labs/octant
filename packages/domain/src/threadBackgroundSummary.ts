import type { ThreadWakeup } from "@octant/contracts";

function count(n: number, one: string, many: string): string {
  return n === 1 ? `1 ${one}` : `${String(n)} ${many}`;
}

/**
 * The lead words for what an idle thread still runs or waits on, counted when
 * there is more than one: "Running 2 tasks", "Waiting on 1 wake-up, 1 agent",
 * or "Waiting" alone when the one entry beside it says the rest. A caller with
 * nothing to list draws nothing and does not ask.
 */
export function threadBackgroundSummary(listed: {
  readonly tasks: number;
  readonly pullRequests: ReadonlyArray<{
    readonly paused: boolean;
    readonly target: { readonly forge?: "gitlab" | undefined };
  }>;
  readonly wakeups: ReadonlyArray<Pick<ThreadWakeup, "status">>;
  readonly agents: number;
}): string {
  const { tasks, pullRequests, wakeups, agents } = listed;
  const pausedPullRequests =
    pullRequests.length > 0 &&
    wakeups.length === 0 &&
    agents === 0 &&
    pullRequests.every((wait) => wait.paused);
  const waitingParts: string[] = [];
  const merges = pullRequests.filter((wait) => wait.target.forge === "gitlab").length;
  const pulls = pullRequests.length - merges;
  if (pulls > 0) waitingParts.push(count(pulls, "pull request", "pull requests"));
  if (merges > 0) waitingParts.push(count(merges, "merge request", "merge requests"));
  if (wakeups.length > 0) waitingParts.push(count(wakeups.length, "wake-up", "wake-ups"));
  if (agents > 0) waitingParts.push(count(agents, "agent", "agents"));

  if (waitingParts.length === 0) {
    return tasks === 1 ? "Running" : `Running ${count(tasks, "task", "tasks")}`;
  }
  if (tasks > 0) {
    return `Running ${count(tasks, "task", "tasks")}, ${pausedPullRequests ? "paused" : "waiting"} on ${waitingParts.join(", ")}`;
  }
  const waitingCount = pullRequests.length + wakeups.length + agents;
  if (waitingCount === 1) {
    if (pausedPullRequests) return "Paused";
    if (wakeups.length === 1 && wakeups[0]?.status === "missed") return "Missed wake-up";
    return "Waiting";
  }
  return `${pausedPullRequests ? "Paused" : "Waiting"} on ${waitingParts.join(", ")}`;
}

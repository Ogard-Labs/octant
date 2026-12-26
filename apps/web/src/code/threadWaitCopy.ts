import type { ThreadWakeup } from "@octant/contracts/thread-wakeups";
import type { CodeThreadPullRequestWait } from "@octant/contracts/code-project-pull-request-switches";
import { projectPullRequestKey, pullRequestLabel } from "./projectPullRequestKey";
import { interfaceLocale } from "../theme/interfaceLocale";

const DOING = {
  watch: "Watching",
  babysit: "Babysitting",
  "auto-fix": "Auto-fixing",
} as const satisfies Record<CodeThreadPullRequestWait["kind"], string>;

export function waitKey(wait: CodeThreadPullRequestWait): string {
  return `${wait.kind}:${projectPullRequestKey(wait.target)}`;
}

export function waitLabel(wait: CodeThreadPullRequestWait): string {
  return `${DOING[wait.kind]} ${pullRequestLabel(wait.target)}`;
}

export function waitRepository(wait: CodeThreadPullRequestWait): string {
  return `${wait.target.repositoryOwner}/${wait.target.repositoryName}`;
}

export function isMergeWatch(wakeup: ThreadWakeup): boolean {
  return wakeup.schedule.kind !== "delay" && wakeup.schedule.kind !== "cron";
}

export function wakeupLabel(wakeup: ThreadWakeup): string {
  if (isMergeWatch(wakeup)) return wakeup.humanSchedule;
  const time = new Date(wakeup.nextFireAt).toLocaleString(interfaceLocale, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  return wakeup.status === "missed" ? `Missed ${time}` : `Wakes ${time}`;
}

export function firstLineText(raw: string): string {
  return (
    raw
      .split("\n")
      .map((part) => part.trim())
      .find((part) => part !== "") ?? raw
  );
}

const endTime = (iso: string) =>
  new Date(iso).toLocaleString(interfaceLocale, {
    // A watch may run past a week, so a weekday alone could name the wrong day.
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

/** Why a paused wait reads nothing, or how the person resumes it. */
function pausedBecause(wait: CodeThreadPullRequestWait): string {
  if (wait.pausedBy === "github-disconnected") return "GitHub is disconnected";
  if (wait.pausedBy === "gitlab-disconnected") return "GitLab is disconnected";
  const noun = wait.target.forge === "gitlab" ? "merge request" : "pull request";
  // Babysitting finds a window again by itself, so there is nothing to open.
  if (wait.pausedBy === "unreachable" || wait.kind === "babysit")
    return `Octant can’t reach this ${noun}`;
  return `Open the ${noun} to resume`;
}

/** The second line of a wait's entry: where it is, and what bounds or holds it. */
export function waitDetail(wait: CodeThreadPullRequestWait): string {
  const parts = [waitRepository(wait)];
  if (wait.paused) parts.push(pausedBecause(wait));
  if (wait.wakes !== undefined && wait.wakeLimit !== undefined) {
    parts.push(`${String(wait.wakes)} of ${String(wait.wakeLimit)} wakes used`);
  }
  if (wait.endsAt !== undefined) parts.push(`Ends ${endTime(wait.endsAt)}`);
  return parts.join(" · ");
}

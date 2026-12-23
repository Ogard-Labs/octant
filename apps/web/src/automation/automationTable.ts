import type { AutomationRunLifecycle, AutomationSummary } from "@octant/contracts";
import type { StatusPresentation, StatusTone } from "@octant/theme/status-presentation";
import { WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import { AUTOMATION_RUN_PRESENTATION, type AutomationFormatOptions } from "./automationCenterModel";

/** How many recent runs a row draws, oldest on the left. */
export const RUN_STRIP_LENGTH = 7;

export interface RunStripCell {
  readonly tone: StatusTone;
  readonly lifecycle?: AutomationRunLifecycle;
  readonly at?: string;
}

type RecentRun = { readonly lifecycle: AutomationRunLifecycle; readonly at: string };

/**
 * The last runs, oldest first, at most seven, each in its state's tone. Only
 * runs that happened are drawn: a routine that never ran says "No runs yet"
 * instead of seven outlined cells, which read as a loading skeleton on every
 * row (maintainer request, 2026-11-29). The strip starts under its column's
 * name, as the words do.
 */
export function runStripCells(
  recentRuns: ReadonlyArray<RecentRun> | undefined,
): ReadonlyArray<RunStripCell> {
  return (recentRuns ?? []).slice(-RUN_STRIP_LENGTH).map((run) => ({
    tone: AUTOMATION_RUN_PRESENTATION[run.lifecycle].tone,
    lifecycle: run.lifecycle,
    at: run.at,
  }));
}

/** The strip in words, for its accessible name: "Last 7 runs: 5 finished, 2 failed". */
export function runStripSummary(recentRuns: ReadonlyArray<RecentRun> | undefined): string {
  if (recentRuns === undefined) return "Run history unavailable";
  const runs = recentRuns.slice(-RUN_STRIP_LENGTH);
  if (runs.length === 0) return "No runs yet";
  // In the table's order, so the outcomes lead whichever run was last.
  const parts = Object.entries(AUTOMATION_RUN_PRESENTATION).flatMap(([lifecycle, { label }]) => {
    const count = runs.filter((run) => run.lifecycle === lifecycle).length;
    return count === 0 ? [] : [`${String(count)} ${label.toLowerCase()}`];
  });
  return `Last ${String(runs.length)} ${runs.length === 1 ? "run" : "runs"}: ${parts.join(", ")}`;
}

/** "21h 55m", "2d 8h", "12m", "now": a span short enough for a table cell. */
export function compactSpan(milliseconds: number): string {
  const minutes = Math.floor(Math.abs(milliseconds) / 60_000);
  if (minutes < 1) return "now";
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return hours === 0 ? `${String(days)}d` : `${String(days)}d ${String(hours)}h`;
  if (hours > 0) return `${String(hours)}h ${String(minutes % 60)}m`;
  return `${String(minutes)}m`;
}

export interface NextRunCell {
  readonly state: string;
  /** Only a scheduled run has a time. */
  readonly time?: string;
  /** The quiet second line: how far off, or how long since the last run. */
  readonly secondary?: string;
  readonly tone: "default" | "paused" | "quiet";
  /** Drawn before the word when the schedule is stopped or waits on the person. */
  readonly mark?: StatusPresentation;
}

/** Keep the schedule separate from the reason a routine has no next time. */
export function nextRunCell(
  summary: Pick<
    AutomationSummary,
    "lifecycle" | "trigger" | "nextDueAt" | "recentRuns" | "latestRunLifecycle" | "finishWait"
  >,
  now: string,
  options: AutomationFormatOptions = {},
): NextRunCell {
  const lastRunAt = summary.recentRuns?.at(-1)?.at;
  const sinceSpan =
    lastRunAt === undefined ? undefined : compactSpan(Date.parse(now) - Date.parse(lastRunAt));
  const since =
    sinceSpan === undefined
      ? undefined
      : sinceSpan === "now"
        ? "last just now"
        : `last ${sinceSpan} ago`;
  if (summary.lifecycle === "paused") {
    return {
      state: WORK_GROUP_PRESENTATION.paused.label,
      ...(since === undefined ? {} : { secondary: since }),
      tone: "paused",
      mark: WORK_GROUP_PRESENTATION.paused,
    };
  }
  if (summary.lifecycle === "archived") {
    return {
      state: "Archived",
      ...(since === undefined ? {} : { secondary: since }),
      tone: "quiet",
    };
  }
  if (summary.trigger.kind === "integration-event") {
    return {
      state: "On event",
      ...(since === undefined ? {} : { secondary: since }),
      tone: "default",
    };
  }
  if (summary.trigger.kind === "file-arrival") {
    return {
      state: "On new files",
      ...(since === undefined ? {} : { secondary: since }),
      tone: "default",
    };
  }
  if (summary.finishWait !== undefined) {
    const remoteComputer =
      summary.finishWait.targetMemberId === undefined
        ? undefined
        : (summary.finishWait.targetMemberName ??
          String(summary.finishWait.targetMemberId).slice(0, 8));
    const secondary = remoteComputer ?? since;
    switch (summary.finishWait.state) {
      case "armed":
        return {
          state:
            remoteComputer === undefined ? "Waiting on thread" : `Waiting on ${remoteComputer}`,
          ...(since === undefined ? {} : { secondary: since }),
          tone: "default",
        };
      case "missed":
        return {
          state: "Missed",
          secondary:
            remoteComputer === undefined ? "needs decision" : `${remoteComputer} · needs decision`,
          tone: "paused",
          mark: WORK_GROUP_PRESENTATION["needs-you"],
        };
      case "unavailable":
        return {
          state: "Cannot be checked",
          ...(secondary === undefined ? {} : { secondary }),
          tone: "quiet",
        };
      case "expired":
        return {
          state: "Expired",
          ...(secondary === undefined ? {} : { secondary }),
          tone: "quiet",
        };
      case "fired":
      case "cancelled":
        if (summary.trigger.kind === "thread-finished") {
          return {
            state: summary.finishWait.state === "fired" ? "Done" : "Cancelled",
            ...(since === undefined ? {} : { secondary: since }),
            tone: "quiet",
          };
        }
        break;
    }
  }
  if (summary.trigger.kind === "thread-finished") {
    const remoteComputer =
      summary.trigger.targetMemberId === undefined
        ? undefined
        : (summary.trigger.targetMemberName ?? String(summary.trigger.targetMemberId).slice(0, 8));
    return {
      state: remoteComputer === undefined ? "Waiting on thread" : `Waiting on ${remoteComputer}`,
      ...(since === undefined ? {} : { secondary: since }),
      tone: "default",
    };
  }
  if (summary.nextDueAt === null) {
    return {
      state: summary.trigger.kind === "once" ? "Done" : "Not scheduled",
      ...(since === undefined ? {} : { secondary: since }),
      tone: "quiet",
    };
  }
  const due = Date.parse(summary.nextDueAt);
  const span = due - Date.parse(now);
  return {
    state: "Enabled",
    time: new Intl.DateTimeFormat("en-GB", {
      ...(options.timeZone === undefined ? {} : { timeZone: options.timeZone }),
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(due)),
    secondary: span <= 60_000 ? "due now" : `in ${compactSpan(span)}`,
    tone: "default",
  };
}

/** "25 of 100 enabled · 299 runs in 30 days · 49.8% succeeded". */
export function automationTotalsLine(totals: {
  readonly automations: number;
  readonly enabled: number;
  readonly windowDays: number;
  readonly runs: number;
  readonly succeeded: number;
}): string {
  const parts = [`${String(totals.enabled)} of ${String(totals.automations)} enabled`];
  parts.push(
    `${String(totals.runs)} ${totals.runs === 1 ? "run" : "runs"} in ${String(totals.windowDays)} days`,
  );
  if (totals.runs > 0) {
    const share = Math.round((totals.succeeded / totals.runs) * 1000) / 10;
    parts.push(`${String(share)}% succeeded`);
  }
  return parts.join(" · ");
}

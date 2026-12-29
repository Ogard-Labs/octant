import type { AutomationRunLifecycle, AutomationSummary } from "@octant/contracts";
import type { StatusPresentation, StatusTone } from "@octant/theme/status-presentation";
import {
  RUN_STATUS_PRESENTATION,
  WORK_GROUP_PRESENTATION,
  WORKER_STATE_PRESENTATION,
} from "@octant/theme/work-presentation";
import { AUTOMATION_RUN_PRESENTATION, type AutomationFormatOptions } from "./automationCenterModel";
import { routineFileSourceUnreadable } from "./routineFileSourcePresentation";
import { routineClockTime } from "./routineSchedule";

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
  const rest = minutes % 60;
  if (hours > 0) return rest === 0 ? `${String(hours)}h` : `${String(hours)}h ${String(rest)}m`;
  return `${String(minutes)}m`;
}

export interface NextRunCell {
  /** "Wed 9:55". */
  readonly time: string;
  /** "in 21h 55m", or "due now". */
  readonly due: string;
}

/** When a scheduled routine runs next; absent when it is off, waits for something else or has no time. */
export function nextRunCell(
  summary: Pick<AutomationSummary, "lifecycle" | "trigger" | "nextDueAt" | "finishWait">,
  now: string,
  options: AutomationFormatOptions = {},
): NextRunCell | undefined {
  if (summary.lifecycle !== "enabled" || summary.nextDueAt === null) return undefined;
  if (waitsForSomethingElse(summary)) return undefined;
  const due = Date.parse(summary.nextDueAt);
  const span = due - Date.parse(now);
  return {
    // The clock the row's own schedule line reads: "Weekly on Mon at 9:00" stood
    // beside "Mon 09:00".
    time: `${new Intl.DateTimeFormat("en-GB", {
      ...(options.timeZone === undefined ? {} : { timeZone: options.timeZone }),
      weekday: "short",
    }).format(new Date(due))} ${routineClockTime(summary.nextDueAt, options)}`,
    due: span <= 60_000 ? "due now" : `in ${compactSpan(span)}`,
  };
}

function waitsForSomethingElse(
  summary: Pick<AutomationSummary, "trigger" | "finishWait">,
): boolean {
  if (
    summary.trigger.kind === "integration-event" ||
    summary.trigger.kind === "file-arrival" ||
    summary.trigger.kind === "thread-finished"
  ) {
    return true;
  }
  const wait = summary.finishWait?.state;
  return wait !== undefined && wait !== "fired" && wait !== "cancelled";
}

export interface RoutineStateCell {
  /** Absent for a routine with nothing to say yet: it is on or off, and has not run. */
  readonly state?: StatusPresentation;
  /** The quiet second line: how long since the last run, or where it waits. */
  readonly note?: string;
}

const NOT_SCHEDULED: StatusPresentation = {
  ...RUN_STATUS_PRESENTATION.skipped,
  label: "Not scheduled",
};

/**
 * What a routine has to say beyond its switch: what it waits for, what stands
 * in its way, or else how its last run went. On and off are the switch's to
 * say, so the cell never repeats them.
 */
export function routineStateCell(
  summary: Pick<
    AutomationSummary,
    "lifecycle" | "trigger" | "nextDueAt" | "recentRuns" | "latestRunLifecycle" | "finishWait"
  >,
  now: string,
): RoutineStateCell {
  const lastRun = summary.recentRuns?.at(-1);
  const span =
    lastRun === undefined ? undefined : compactSpan(Date.parse(now) - Date.parse(lastRun.at));
  const age = span === undefined ? undefined : span === "now" ? "just now" : `${span} ago`;
  const lastLifecycle = lastRun?.lifecycle ?? summary.latestRunLifecycle;
  const result: RoutineStateCell =
    lastLifecycle === undefined
      ? {}
      : {
          state: AUTOMATION_RUN_PRESENTATION[lastLifecycle],
          ...(age === undefined ? {} : { note: age }),
        };
  const says = (state: StatusPresentation, note?: string): RoutineStateCell => {
    const second = note ?? (age === undefined ? undefined : `last run ${age}`);
    return { state, ...(second === undefined ? {} : { note: second }) };
  };
  const waits = (label: string): StatusPresentation => ({
    ...RUN_STATUS_PRESENTATION.waiting,
    label,
  });
  if (summary.lifecycle === "paused") return result;
  if (summary.lifecycle === "archived") {
    return says({ ...WORKER_STATE_PRESENTATION.settled, label: "Archived" });
  }
  if (summary.trigger.kind === "integration-event") return says(waits("On event"));
  if (summary.trigger.kind === "file-arrival") return says(waits("On new files"));
  const { finishWait, trigger } = summary;
  if (finishWait !== undefined) {
    const computer =
      finishWait.targetMemberId === undefined
        ? undefined
        : (finishWait.targetMemberName ?? String(finishWait.targetMemberId).slice(0, 8));
    switch (finishWait.state) {
      case "armed":
        return says(waits(computer === undefined ? "Waiting on thread" : `Waiting on ${computer}`));
      case "missed":
        return says(
          { ...WORK_GROUP_PRESENTATION["needs-you"], label: "Missed" },
          computer === undefined ? "needs decision" : `${computer} · needs decision`,
        );
      case "unavailable":
        return says({ ...NOT_SCHEDULED, label: "Cannot be checked" }, computer);
      case "expired":
        return says({ ...NOT_SCHEDULED, label: "Expired" }, computer);
      case "fired":
        if (trigger.kind === "thread-finished") {
          return result.state === undefined ? says(RUN_STATUS_PRESENTATION.completed) : result;
        }
        break;
      case "cancelled":
        if (trigger.kind === "thread-finished") return says(RUN_STATUS_PRESENTATION.cancelled);
        break;
    }
  }
  if (trigger.kind === "thread-finished") {
    const computer =
      trigger.targetMemberId === undefined
        ? undefined
        : (trigger.targetMemberName ?? String(trigger.targetMemberId).slice(0, 8));
    return says(waits(computer === undefined ? "Waiting on thread" : `Waiting on ${computer}`));
  }
  if (summary.nextDueAt === null && (trigger.kind !== "once" || result.state === undefined)) {
    return says(NOT_SCHEDULED);
  }
  return result;
}

/**
 * "25 of 100 enabled · 299 runs in 30 days · 49.8% succeeded". The share is of
 * the runs that ended: one still going has not failed.
 */
export function automationTotalsLine(totals: {
  readonly automations: number;
  readonly enabled: number;
  readonly windowDays: number;
  readonly runs: number;
  readonly succeeded: number;
  readonly ended?: number | undefined;
}): string {
  const parts = [`${String(totals.enabled)} of ${String(totals.automations)} enabled`];
  parts.push(
    `${String(totals.runs)} ${totals.runs === 1 ? "run" : "runs"} in ${String(totals.windowDays)} days`,
  );
  const ended = totals.ended ?? totals.runs;
  if (ended > 0) {
    const share = Math.round((totals.succeeded / ended) * 1000) / 10;
    parts.push(`${String(share)}% succeeded`);
  }
  return parts.join(" · ");
}

/**
 * What a routine's row says about how it is doing.
 *
 * A failed last run outranks being enabled: "this is on" is not the useful
 * sentence when the last thing it did went wrong.
 */
export function routineListStatus(
  summary: Pick<AutomationSummary, "trigger" | "fileSource" | "latestRunLifecycle" | "lifecycle">,
): "active" | "needs-attention" | "finished" {
  if (
    summary.trigger.kind === "file-arrival" &&
    summary.fileSource !== undefined &&
    (summary.fileSource.phase === "held" ||
      routineFileSourceUnreadable(summary.fileSource) ||
      (summary.fileSource.phase === "needs-rearm" &&
        summary.fileSource.reason !== "known-activity"))
  )
    return "needs-attention";
  if (
    summary.latestRunLifecycle === "awaiting-confirmation" ||
    summary.latestRunLifecycle === "failed" ||
    summary.latestRunLifecycle === "interrupted"
  ) {
    return "needs-attention";
  }
  return summary.lifecycle === "enabled" ? "active" : "finished";
}

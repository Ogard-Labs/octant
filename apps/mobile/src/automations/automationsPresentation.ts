import type {
  AutomationRun,
  AutomationSummary,
  AutomationThreadDefinition,
} from "@octant/contracts";
import {
  AUTOMATION_FOLLOW_THREAD_OPTION,
  AUTOMATION_RUN_LEVEL_OPTIONS,
  AUTOMATION_RUN_PRESENTATION,
  automationRunIsActive,
} from "@octant/domain/automation-center-model";
import { automationStoredRunLevel } from "@octant/domain/automation-editor-form";
import { compactSpan, routineListStatus } from "@octant/domain/automation-table";
import {
  routineHasCompleted,
  routineNextRunLabel,
  routineScheduleLabel,
} from "@octant/domain/routine-presentation";
import type { StatusPresentation } from "@octant/theme/status-presentation";
import { AUTOMATIONS_COPY } from "./automationsCopy";
import { spokenLabels, t, tShared, tSpan } from "../language/translate";

export const AUTOMATION_GROUPS = [
  "needs-you",
  "running",
  "scheduled",
  "paused",
  "finished",
  "archived",
] as const;
export type AutomationGroupId = (typeof AUTOMATION_GROUPS)[number];

/** Folded until the person opens them: nothing in these groups is still to come. */
export const RESTING_GROUPS: ReadonlySet<AutomationGroupId> = new Set(["finished", "archived"]);

/** Which automation, on which computer. */
export interface AutomationTarget {
  readonly hostId: string;
  readonly automationId: string;
}

/** One automation with the computer it lives on. */
export interface MobileAutomation {
  readonly hostId: string;
  readonly summary: AutomationSummary;
}

export function automationKey(automation: MobileAutomation): string {
  return `${automation.hostId}:${String(automation.summary.id)}`;
}

/** The group an automation belongs to; what waits for the person outranks everything else. */
export function automationGroup(summary: AutomationSummary): AutomationGroupId {
  if (summary.lifecycle === "archived") return "archived";
  const latest = summary.latestRunLifecycle;
  if (
    summary.blockedReason !== undefined ||
    latest === "awaiting-confirmation" ||
    latest === "waiting" ||
    summary.finishWait?.state === "missed"
  ) {
    return "needs-you";
  }
  if (latest !== undefined && automationRunIsActive(latest)) return "running";
  // Paused by the person: its last failure is not waiting for anything.
  if (summary.lifecycle === "paused") return "paused";
  if (
    routineListStatus(summary) === "needs-attention" ||
    summary.eventSource?.phase === "held" ||
    summary.eventSource?.phase === "needs-rearm"
  ) {
    return "needs-you";
  }
  const wait = summary.finishWait?.state;
  if (
    routineHasCompleted(summary.trigger, summary.nextDueAt) ||
    wait === "fired" ||
    wait === "cancelled" ||
    wait === "expired"
  ) {
    return "finished";
  }
  return "scheduled";
}

const STOPPED: StatusPresentation = {
  tone: "held",
  glyph: "alert",
  label: AUTOMATIONS_COPY.blocked,
};
const PAUSED: StatusPresentation = {
  tone: "neutral",
  glyph: "pause",
  label: AUTOMATIONS_COPY.paused,
};

export interface AutomationRowText {
  readonly title: string;
  /** "Weekdays at 9:00". */
  readonly schedule: string;
  /** What it does now, or how its last run went; absent when it has not run. */
  readonly state: StatusPresentation | undefined;
  /** The rest of the line: when it runs next and how the last run went. */
  readonly notes: ReadonlyArray<string>;
}

/** What one row says: its schedule, whether it is paused, stopped or running, the next run and the last result. */
export function automationRowText(summary: AutomationSummary, now: string): AutomationRowText {
  const lastRun = summary.recentRuns?.at(-1);
  const latest = lastRun?.lifecycle ?? summary.latestRunLifecycle;
  const span =
    lastRun === undefined ? undefined : compactSpan(Date.parse(now) - Date.parse(lastRun.at));
  const age =
    span === undefined ? undefined : span === "now" ? t("just now") : t`${tSpan(span)} ago`;
  const last = latest === undefined ? undefined : AUTOMATION_RUN_PRESENTATION[latest];
  const active = latest !== undefined && automationRunIsActive(latest);
  const state =
    summary.blockedReason !== undefined
      ? STOPPED
      : active
        ? last
        : summary.lifecycle === "paused"
          ? PAUSED
          : last;
  const lastWords =
    last === undefined
      ? AUTOMATIONS_COPY.neverRan
      : state === last
        ? age
        : age === undefined
          ? tShared(last.label)
          : `${tShared(last.label)} ${age}`;
  const next =
    summary.lifecycle === "enabled" && summary.nextDueAt !== null
      ? routineNextRunLabel(summary.nextDueAt, now, spokenLabels())
      : undefined;
  const schedule = routineScheduleLabel(summary.trigger, spokenLabels());
  const zone = summary.trigger.kind === "weekly-local" ? summary.trigger.timeZone : undefined;
  return {
    title: summary.displayName,
    schedule:
      zone && zone !== new Intl.DateTimeFormat().resolvedOptions().timeZone
        ? `${schedule} · ${zone}`
        : schedule,
    state,
    // An age belongs beside the result it dates.
    notes: (state === last ? [lastWords, next] : [next, lastWords]).filter(
      (note): note is string => note !== undefined,
    ),
  };
}

export interface AutomationFilter {
  readonly query: string;
  readonly group: AutomationGroupId | "any";
  readonly hostId: string;
}

export const EVERY_AUTOMATION: AutomationFilter = { query: "", group: "any", hostId: "all" };

export interface AutomationGroup {
  readonly id: AutomationGroupId;
  readonly items: ReadonlyArray<MobileAutomation>;
}

const dueOrder = ({ summary }: MobileAutomation): number =>
  summary.nextDueAt === null ? Number.POSITIVE_INFINITY : Date.parse(summary.nextDueAt);

/** Every matching automation in its group: the soonest first, then the newest change. */
export function groupMobileAutomations(
  automations: ReadonlyArray<MobileAutomation>,
  filter: AutomationFilter,
  projectName: (automation: MobileAutomation) => string | undefined,
): ReadonlyArray<AutomationGroup> {
  const query = filter.query.trim().toLowerCase();
  const matching = automations.filter(
    (automation) =>
      (filter.hostId === "all" || automation.hostId === filter.hostId) &&
      (query === "" ||
        [
          automation.summary.displayName,
          routineScheduleLabel(automation.summary.trigger, spokenLabels()),
          projectName(automation) ?? "",
        ].some((text) => text.toLowerCase().includes(query))),
  );
  return AUTOMATION_GROUPS.flatMap((id) => {
    if (filter.group !== "any" && filter.group !== id) return [];
    const items = matching.filter(({ summary }) => automationGroup(summary) === id);
    if (items.length === 0) return [];
    items.sort((left, right) => {
      const leftDue = dueOrder(left);
      const rightDue = dueOrder(right);
      if (leftDue !== rightDue) return leftDue < rightDue ? -1 : 1;
      return Date.parse(right.summary.updatedAt) - Date.parse(left.summary.updatedAt);
    });
    return [{ id, items }];
  });
}

export function automationRunKindLabel(run: AutomationRun): string {
  switch (run.occurrence.kind) {
    case "manual":
      return run.occurrence.retryOfRunId === undefined
        ? AUTOMATIONS_COPY.runKinds.manual
        : AUTOMATIONS_COPY.runKinds.retry;
    case "file-arrival":
      return AUTOMATIONS_COPY.runKinds.file;
    case "integration-event":
      return AUTOMATIONS_COPY.runKinds.event;
    case "scheduled":
    case "thread-finished":
      return AUTOMATIONS_COPY.runKinds.scheduled;
  }
}

/** A run that did not finish may be retried while the automation still means what it meant then. */
export function automationRunCanRetry(
  automation: AutomationThreadDefinition,
  run: AutomationRun,
): boolean {
  return (
    automation.lifecycle === "enabled" &&
    automation.targetPolicy === "new-thread" &&
    (run.lifecycle === "failed" ||
      run.lifecycle === "interrupted" ||
      run.lifecycle === "cancelled") &&
    run.definitionSnapshot.definitionRevision === automation.definitionRevision
  );
}

/** The access each run takes, by the name its editor gives it. */
export function automationAccessLabel(automation: AutomationThreadDefinition): string {
  const stored =
    automationStoredRunLevel(automation) ??
    (automation.targetPolicy === "same-thread" ? "thread" : "ask-first");
  if (stored === AUTOMATION_FOLLOW_THREAD_OPTION.id)
    return tShared(AUTOMATION_FOLLOW_THREAD_OPTION.label);
  return tShared(
    AUTOMATION_RUN_LEVEL_OPTIONS.find((option) => option.id === stored)?.label ?? stored,
  );
}

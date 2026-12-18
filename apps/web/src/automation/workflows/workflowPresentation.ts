import type { ScriptedWorkflowPauseReason } from "@octant/contracts/scripted-workflows";
import type {
  ScriptedWorkflowRouteButton,
  ScriptedWorkflowRouteRunSummary,
} from "@octant/contracts/scripted-workflow-routes";
import { elapsedLabel } from "../../lib/relativeTime";
import { formatAutomationInstant } from "../automationCenterModel";

export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The words the Workflows page uses for a run: why it is paused, what each
 * button does and where it stands. The host decides which buttons a run
 * admits; this file only names them.
 */

export const WORKFLOW_PAUSE_WORDS: Readonly<
  Record<ScriptedWorkflowPauseReason, { readonly label: string; readonly explanation: string }>
> = {
  "step-failed": {
    label: "Step failed",
    explanation: "A step failed. Retry starts it over, or cancel the run.",
  },
  "unknown-outcome": {
    label: "Outcome unknown",
    explanation:
      "Octant lost track of a step and cannot tell whether it ran. Check its effects before you run it again.",
  },
  "cut-off": {
    label: "Cut off",
    explanation: "Octant stopped while a turn was running, so the turn was cut off.",
  },
  "usage-limited": {
    label: "Usage limit",
    explanation: "A turn stopped because the plan's usage limit was reached.",
  },
  diverged: {
    label: "Run no longer matches its file",
    explanation:
      "The workflow no longer does what its history recorded, so the run cannot go on. Cancel it and start a new one.",
  },
  "authority-changed": {
    label: "Authority changed",
    explanation:
      "What this run may do changed after you approved it. Continue under the new rules, or reauthorize it.",
  },
  "thread-changed": {
    label: "Thread changed",
    explanation: "A thread this run works in was changed by someone else.",
  },
  "plan-mode": {
    label: "Thread in plan mode",
    explanation: "A thread this run works in is in plan mode, so it cannot act.",
  },
  "spend-ceiling": {
    label: "Spend ceiling reached",
    explanation: "The run reached the spend ceiling you set.",
  },
  limit: {
    label: "Run limit reached",
    explanation: "The run reached one of the limits in Settings.",
  },
  "harness-paused": {
    label: "Agent paused",
    explanation: "The agent this run uses is paused.",
  },
  "turn-refused": {
    label: "Turn refused",
    explanation: "The provider refused the turn.",
  },
  "checkout-pending": {
    label: "Checkout pending",
    explanation: "A checkout this run needs is not ready yet.",
  },
  "continuation-superseded": {
    label: "Continuation replaced",
    explanation: "Something else took over the turn this run was going to continue.",
  },
  "worker-failed": {
    label: "Worker failed",
    explanation: "The program that runs this workflow stopped unexpectedly.",
  },
};

export const WORKFLOW_BUTTON_WORDS: Readonly<
  Record<ScriptedWorkflowRouteButton, { readonly label: string; readonly effect: string }>
> = {
  continue: { label: "Continue", effect: "Goes on from where the run stopped." },
  "continue-at-reset": {
    label: "Continue at reset",
    effect: "Goes on when the plan's usage limit resets.",
  },
  retry: { label: "Retry", effect: "Starts the step over as a new attempt." },
  "run-again": {
    label: "Run again",
    effect: "Runs the step again. The earlier launch may have run, so the step may repeat.",
  },
  reauthorize: {
    label: "Reauthorize",
    effect: "Review this run's own revision and approve it again.",
  },
  cancel: { label: "Cancel", effect: "Ends the run. Nothing more of it runs." },
};

/** What a button does for this pause, which can add to its plain effect. */
export function workflowButtonEffect(
  button: ScriptedWorkflowRouteButton,
  pause: ScriptedWorkflowRouteRunSummary["pause"],
): string {
  const effect = WORKFLOW_BUTTON_WORDS[button].effect;
  if (button === "retry" && pause?.reason === "cut-off") {
    return `${effect} The earlier turn may have done part of the work.`;
  }
  if (button === "continue-at-reset" && pause?.resetAt !== undefined) {
    return `Goes on at ${formatAutomationInstant(pause.resetAt)}, when the plan's usage limit resets.`;
  }
  return effect;
}

/**
 * What the run's page says under its buttons: only what a button's name does
 * not already say. A line per button ("Cancel: Ends the run.") repeated each
 * label and buried the one warning that mattered, that Run again may repeat.
 */
export function workflowButtonNote(
  button: ScriptedWorkflowRouteButton,
  pause: ScriptedWorkflowRouteRunSummary["pause"],
): string | undefined {
  if (button === "run-again" || button === "continue-at-reset") {
    return workflowButtonEffect(button, pause);
  }
  if (button === "retry" && pause?.reason === "cut-off") {
    return "Retry starts the step over. The earlier turn may have done part of the work.";
  }
  return undefined;
}

const OUTCOME_LABELS: Readonly<Record<string, string>> = {
  completed: "Completed",
  stopped: "Stopped",
  skipped: "Skipped",
  failed: "Failed",
  cancelled: "Cancelled",
};

export function workflowWaitingLabel(
  waiting: NonNullable<ScriptedWorkflowRouteRunSummary["waiting"]>,
  _now: number,
  threadsAwaitingPerson: ReadonlySet<string>,
): string {
  switch (waiting.on) {
    case "time":
      return waiting.until === undefined
        ? "Waiting for a time"
        : `Waiting until ${formatAutomationInstant(waiting.until)}`;
    case "signal":
      return "Waiting for a signal";
    case "thread":
      return "Waiting for a thread";
    case "pull-request":
      return "Waiting for a pull request";
    case "child":
      return "Waiting for a child workflow";
    case "command":
      return "Running a command";
    case "question":
      return "Needs you";
    case "evidence":
      return waiting.since === undefined
        ? "Checking on its turn"
        : `Checking on its turn since ${formatAutomationInstant(waiting.since)}`;
    case "turn":
      return waiting.threadId !== undefined &&
        threadsAwaitingPerson.has(`${waiting.mode ?? "work"}:${waiting.threadId}`)
        ? "Waiting for you in its thread"
        : "Running";
  }
}

export function workflowRunStatusLabel(
  run: ScriptedWorkflowRouteRunSummary,
  now: number,
  threadsAwaitingPerson: ReadonlySet<string>,
): string {
  if (run.overlay === "revoked") return "Revoked";
  if (run.overlay === "suspended") return "Suspended";
  switch (run.status) {
    case "queued":
      return "Queued";
    case "running":
      return run.waiting === undefined
        ? "Running"
        : workflowWaitingLabel(run.waiting, now, threadsAwaitingPerson);
    case "paused":
      return run.pause === undefined
        ? "Paused"
        : `Paused: ${WORKFLOW_PAUSE_WORDS[run.pause.reason].label}`;
    case "cancelling":
      return "Cancelling";
    case "ended":
      return OUTCOME_LABELS[run.outcome ?? ""] ?? "Ended";
  }
}

/** The tone of the dot beside a status: what needs the person, what went wrong, what is fine. */
export function workflowRunStatusTone(
  run: ScriptedWorkflowRouteRunSummary,
  now: number,
  threadsAwaitingPerson: ReadonlySet<string>,
): "neutral" | "active" | "success" | "warning" | "danger" {
  if (run.overlay !== "none") return "warning";
  if (run.status === "paused") return "warning";
  if (run.status === "ended") {
    if (run.outcome === "completed") return "success";
    return run.outcome === "failed" ? "danger" : "neutral";
  }
  if (run.waiting?.on === "question") return "warning";
  if (workflowRunStatusLabel(run, now, threadsAwaitingPerson) === "Waiting for you in its thread") {
    return "warning";
  }
  return run.status === "running" ? "active" : "neutral";
}

export function workflowStepDuration(
  step: { readonly requestedAt?: string | undefined; readonly settledAt?: string | undefined },
  now: number,
): string | undefined {
  if (step.requestedAt === undefined) return undefined;
  return elapsedLabel(
    step.requestedAt,
    step.settledAt === undefined ? now : Date.parse(step.settledAt),
  );
}

/** The words for a refusal of a command, from the host's reason. */
export function workflowRefusalWords(reason: string, message?: string): string {
  const known: Readonly<Record<string, string>> = {
    "invalid-input": "The input does not match what this workflow takes.",
    "changed-since-review": "This workflow changed since you reviewed it. Review it again first.",
    "file-missing": "The workflow's file is gone.",
    "workflows-off": "Workflows are turned off in Settings.",
    "stale-pause": "The run moved on before your answer arrived. Reload and look again.",
  };
  return known[reason] ?? message ?? "Octant refused this.";
}

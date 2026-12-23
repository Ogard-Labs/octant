import type { ScriptedWorkflowPauseReason } from "@octant/contracts/scripted-workflows";
import type {
  ScriptedWorkflowRouteButton,
  ScriptedWorkflowRouteRunSummary,
} from "@octant/contracts/scripted-workflow-routes";
import { ASK_PRESENTATION, type StatusPresentation } from "@octant/theme/status-presentation";
import { RUN_STATUS_PRESENTATION, WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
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
    explanation: "A step failed. Retry starts it over, or stop the run.",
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
      "The workflow no longer does what its history recorded, so the run cannot go on. Stop it and start a new one.",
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
  cancel: { label: "Stop run", effect: "Ends the run. Nothing more of it runs." },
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

/** What a run or a step says while the thread it works in asks the person something. */
export const WORKFLOW_THREAD_ASKS: StatusPresentation = {
  ...WORK_GROUP_PRESENTATION["needs-you"],
  label: "Needs you in its thread",
};

const ENDED_RUN: Readonly<Record<string, StatusPresentation>> = {
  completed: RUN_STATUS_PRESENTATION.completed,
  stopped: RUN_STATUS_PRESENTATION.stopped,
  skipped: RUN_STATUS_PRESENTATION.skipped,
  failed: RUN_STATUS_PRESENTATION.failed,
  cancelled: RUN_STATUS_PRESENTATION.cancelled,
};

function waitingRunState(
  waiting: NonNullable<ScriptedWorkflowRouteRunSummary["waiting"]>,
  threadsAwaitingPerson: ReadonlySet<string>,
): StatusPresentation {
  const waitsFor = (label: string): StatusPresentation => ({
    ...RUN_STATUS_PRESENTATION.waiting,
    label,
  });
  switch (waiting.on) {
    case "time":
      return waitsFor(
        waiting.until === undefined
          ? "Waiting for a time"
          : `Waiting until ${formatAutomationInstant(waiting.until)}`,
      );
    case "signal":
      return waitsFor("Waiting for a signal");
    case "thread":
      return waitsFor("Waiting for a thread");
    case "pull-request":
      return waitsFor("Waiting for a pull request");
    case "child":
      return waitsFor("Waiting for a child workflow");
    case "command":
      return { ...RUN_STATUS_PRESENTATION.running, label: "Running a command" };
    case "question":
      return ASK_PRESENTATION["user-input"];
    case "evidence":
      return waitsFor(
        waiting.since === undefined
          ? "Checking on its turn"
          : `Checking on its turn since ${formatAutomationInstant(waiting.since)}`,
      );
    case "turn":
      return waiting.threadId !== undefined &&
        threadsAwaitingPerson.has(`${waiting.mode ?? "work"}:${waiting.threadId}`)
        ? WORKFLOW_THREAD_ASKS
        : RUN_STATUS_PRESENTATION.running;
  }
}

/**
 * Where a run stands, from the shared state table: its mark, its tone and the
 * word, which adds what a waiting or paused run is held on.
 */
export function workflowRunState(
  run: ScriptedWorkflowRouteRunSummary,
  threadsAwaitingPerson: ReadonlySet<string>,
): StatusPresentation {
  // A revoked run goes on only once the person reauthorizes it; a suspended
  // one goes on when Workflows is on again.
  if (run.overlay === "revoked") return { ...RUN_STATUS_PRESENTATION.held, label: "Revoked" };
  if (run.overlay === "suspended") return { ...RUN_STATUS_PRESENTATION.paused, label: "Suspended" };
  switch (run.status) {
    case "queued":
      return RUN_STATUS_PRESENTATION.queued;
    case "running":
      return run.waiting === undefined
        ? RUN_STATUS_PRESENTATION.running
        : waitingRunState(run.waiting, threadsAwaitingPerson);
    case "paused": {
      const { pause } = run;
      if (pause === undefined) return RUN_STATUS_PRESENTATION.held;
      return {
        // A run the host continues by itself waits for its time, not for the person.
        ...(pause.scheduledAt === undefined
          ? RUN_STATUS_PRESENTATION.held
          : RUN_STATUS_PRESENTATION.paused),
        label: `Paused: ${WORKFLOW_PAUSE_WORDS[pause.reason].label}`,
      };
    }
    case "cancelling":
      return { ...RUN_STATUS_PRESENTATION.cancelled, label: "Cancelling" };
    case "ended":
      return ENDED_RUN[run.outcome ?? ""] ?? { ...RUN_STATUS_PRESENTATION.stopped, label: "Ended" };
  }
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

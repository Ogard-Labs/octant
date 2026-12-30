import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ScriptedWorkflowPauseReason } from "@octant/contracts/scripted-workflows";
import type {
  ScriptedWorkflowRouteButton,
  ScriptedWorkflowRouteRunSummary,
  ScriptedWorkflowRouteStepSummary,
  ScriptedWorkflowRouteWait,
} from "@octant/contracts/scripted-workflow-routes";
import type { StatusPresentation } from "@octant/theme/status-presentation";
import { RUN_STATUS_PRESENTATION, WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import { elapsedLabel } from "../../lib/relativeTime";
import { formatAutomationInstant } from "@octant/domain/automation-center-model";

export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The words the Workflows page uses for a run: why it is paused, what each
 * button does and where it stands. The host decides which buttons a run
 * admits; this file only names them.
 */

/** Every pause reads under one of these; the sentence below says exactly what happened. */
const PAUSE_HEADINGS = {
  answer: "Needs your answer",
  permission: "Needs permission again",
  limit: "Hit a limit",
  interrupted: "Interrupted",
  failed: "A step failed",
} as const;

export const WORKFLOW_PAUSE_WORDS: Readonly<
  Record<ScriptedWorkflowPauseReason, { readonly heading: string; readonly explanation: string }>
> = {
  "step-failed": {
    heading: PAUSE_HEADINGS.failed,
    explanation: "Retry starts the step over, or stop the run.",
  },
  "turn-refused": {
    heading: PAUSE_HEADINGS.failed,
    explanation: "The provider refused the turn.",
  },
  "unknown-outcome": {
    heading: PAUSE_HEADINGS.answer,
    explanation:
      "Octant lost track of a step and cannot tell whether it ran. Check its effects before you run it again.",
  },
  "thread-changed": {
    heading: PAUSE_HEADINGS.answer,
    explanation: "A thread this run works in was changed by someone else.",
  },
  "plan-mode": {
    heading: PAUSE_HEADINGS.answer,
    explanation: "A thread this run works in has Plan access, so it cannot act.",
  },
  "authority-changed": {
    heading: PAUSE_HEADINGS.permission,
    explanation:
      "What this run may do changed after you approved it. Continue under the new rules, or reauthorize it.",
  },
  "usage-limited": {
    heading: PAUSE_HEADINGS.limit,
    explanation: "A turn stopped because the plan's usage limit was reached.",
  },
  "spend-ceiling": {
    heading: PAUSE_HEADINGS.limit,
    explanation: "The run reached the spend ceiling you set.",
  },
  limit: {
    heading: PAUSE_HEADINGS.limit,
    explanation: "The run reached one of the limits in Settings.",
  },
  "cut-off": {
    heading: PAUSE_HEADINGS.interrupted,
    explanation: "Octant stopped while a turn was running, so the turn was cut off.",
  },
  diverged: {
    heading: PAUSE_HEADINGS.interrupted,
    explanation:
      "The workflow no longer does what its history recorded, so the run cannot go on. Stop it and start a new one.",
  },
  "harness-paused": {
    heading: PAUSE_HEADINGS.interrupted,
    explanation: "The agent this run uses is paused.",
  },
  "checkout-pending": {
    heading: PAUSE_HEADINGS.interrupted,
    explanation: "A checkout this run needs is not ready yet.",
  },
  "continuation-superseded": {
    heading: PAUSE_HEADINGS.interrupted,
    explanation: "Something else took over the turn this run was going to continue.",
  },
  "worker-failed": {
    heading: PAUSE_HEADINGS.interrupted,
    explanation: "The program that runs this workflow stopped unexpectedly.",
  },
};

type RunPause = NonNullable<ScriptedWorkflowRouteRunSummary["pause"]>;

const LIMIT_WORDS = {
  steps: "the steps per run limit",
  "agent-turns": "the agent turns per run limit",
} as const;

function limitReached(limit: keyof typeof LIMIT_WORDS): string {
  return `The run reached ${LIMIT_WORDS[limit]}.`;
}

/** What happened to a paused run, and what is left to do where the host admits less than usual. */
export function workflowPauseExplanation(
  pause: RunPause,
  /** The host admits nothing but Stop run. */
  onlyStop: boolean,
): string {
  if (pause.limit !== undefined) {
    const limit = LIMIT_WORDS[pause.limit];
    return onlyStop
      ? `The run is at ${limit}, which is at its maximum. Only Stop run is left.`
      : `${limitReached(pause.limit)} Raise it to let the run go on.`;
  }
  // A step that waited for a thread since erased has no Retry.
  if (onlyStop && pause.reason === "step-failed") {
    return "It cannot be tried again. Only Stop run is left.";
  }
  return WORKFLOW_PAUSE_WORDS[pause.reason].explanation;
}

const OVERLAY_HEADINGS = {
  revoked: PAUSE_HEADINGS.permission,
  suspended: "Workflows is off",
} as const;

/**
 * What holds a run back whatever its own pause says: its workflow was
 * disabled, or Workflows is off. The host names it for every run, and one that
 * has ended or is being stopped waits for neither.
 */
export function workflowRunOverlay(
  run: Pick<ScriptedWorkflowRouteRunSummary, "overlay" | "status">,
): ScriptedWorkflowRouteRunSummary["overlay"] {
  return run.status === "ended" || run.status === "cancelling" ? "none" : run.overlay;
}

/**
 * The buttons a run's page offers: what the host admits, less a Continue that
 * cannot help. The host keeps one given at a limit while Workflows is off, and
 * the run then stops at the same limit once it is on.
 */
export function workflowRunButtons(
  run: Pick<ScriptedWorkflowRouteRunSummary, "admits" | "overlay" | "pause" | "status">,
): ReadonlyArray<ScriptedWorkflowRouteButton> {
  const { admits = [], pause } = run;
  return pause?.reason === "limit" && workflowRunOverlay(run) === "suspended"
    ? admits.filter((button) => button === "cancel")
    : admits;
}

/** A signal wait takes a signal until its deadline; after it the host refuses one. */
export function workflowSignalOpen(wait: ScriptedWorkflowRouteWait, now: number): boolean {
  return wait.kind === "signal" && (wait.deadline === undefined || Date.parse(wait.deadline) > now);
}

export interface WorkflowOverlayWords {
  readonly heading: string;
  /** Why the run is paused as well, where its pause can be answered under the overlay. */
  readonly cause?: string | undefined;
  /** What the host added to that pause. */
  readonly message?: string | undefined;
  readonly explanation?: string | undefined;
}

/**
 * Why a run stands still under an overlay. A child revoked only through the
 * run that started it cannot be reauthorized itself, so the host offers no
 * such button.
 */
export function workflowOverlayWords(
  run: Pick<ScriptedWorkflowRouteRunSummary, "overlay" | "status" | "admits" | "pause">,
  /** The run holds a question or a signal wait open for the person. */
  asks: boolean,
): WorkflowOverlayWords | undefined {
  switch (workflowRunOverlay(run)) {
    case "none":
      return undefined;
    case "revoked":
      return {
        heading: OVERLAY_HEADINGS.revoked,
        explanation: `Its workflow was disabled after this run started, so nothing new starts in it. ${
          run.admits?.includes("reauthorize") === true
            ? "Reauthorize it to let it go on."
            : "Reauthorize the run that started it to let this one go on."
        }`,
      };
    case "suspended":
      return { heading: OVERLAY_HEADINGS.suspended, ...suspendedWords(run, asks) };
  }
}

/**
 * The host takes the answer to a suspended run's pause, question or signal
 * wait while Workflows is off. It is kept and starts nothing, but the time
 * limit of a step it answers counts from then. A run at a limit has no such
 * answer: the limit can be raised only once Workflows is on.
 */
function suspendedWords(
  run: Pick<ScriptedWorkflowRouteRunSummary, "admits" | "pause">,
  asks: boolean,
): Omit<WorkflowOverlayWords, "heading"> {
  const { admits = [], pause } = run;
  const answerable = asks || admits.some((button) => button !== "cancel");
  // "Answer" is for a question on the page. A pause takes a button, so it names them.
  const choices = admits
    .filter((button) => button !== "cancel")
    .map((button) => WORKFLOW_BUTTON_WORDS[button].label);
  const answer = `${
    asks || choices.length === 0
      ? "You can answer now. Octant keeps your answer"
      : `You can press ${choices.join(", ").replace(/, ([^,]*)$/, " or $1")} now. Octant keeps your choice`
  }, and nothing starts until you turn Workflows on again in Settings.`;
  if (pause === undefined) {
    // Turning Workflows on does not end a sleep or a wait, so this promises no more.
    return {
      explanation: answerable
        ? answer
        : "Nothing new starts in the run until you turn Workflows on again in Settings.",
    };
  }
  const { heading, explanation } = WORKFLOW_PAUSE_WORDS[pause.reason];
  const onlyStop = admits.length > 0 && !answerable;
  if (pause.reason === "limit" && !onlyStop) {
    return {
      cause: pause.limit === undefined ? explanation : limitReached(pause.limit),
      explanation:
        "Turn Workflows on again in Settings, then raise the limit to let the run go on.",
    };
  }
  const cause = workflowPauseExplanation(pause, onlyStop);
  return {
    // This one heading is itself what happened, so it goes along under another.
    cause: heading === PAUSE_HEADINGS.failed ? `${heading}. ${cause}` : cause,
    message: workflowPauseMessage(pause),
    explanation:
      pause.scheduledAt !== undefined
        ? `The run goes on at ${formatAutomationInstant(pause.scheduledAt)}, or when you turn Workflows on again in Settings if that is later.`
        : !answerable
          ? undefined
          : pause.seq === undefined
            ? answer
            : `${answer} The step's time limit counts from ${asks ? "your answer" : "when you press"}.`,
  };
}

/** What the host records for every cut-off or usage-limited turn that says nothing of its own. */
const STOCK_MESSAGES: ReadonlySet<string> = new Set([
  "A host restart cut off the step's turn; it may have done part of its work.",
  "The step's turn stopped at a usage limit.",
]);

/**
 * What the host added to a pause, when it says more than the explanation above
 * it does. "The step failed." under "A step failed" said one thing twice.
 */
export function workflowPauseMessage(pause: RunPause): string | undefined {
  const { message, reason } = pause;
  if (message === undefined || reason === "limit" || STOCK_MESSAGES.has(message)) return undefined;
  const { heading, explanation } = WORKFLOW_PAUSE_WORDS[reason];
  const said = significantWords(`${heading} ${explanation}`);
  return [...significantWords(message)].every((word) => said.has(word)) ? undefined : message;
}

/** What stands over the reason a run ended with; a completed run has nothing to explain. */
const RUN_END_HEADINGS: Readonly<Record<string, string>> = {
  failed: "Why it failed",
  stopped: "Why it stopped",
  skipped: "Why it was skipped",
  cancelled: "Why it was cancelled",
};

export interface WorkflowRunEndWords {
  readonly heading: string;
  readonly reason: string;
  readonly next?: string;
}

/** Why an ended run ended so, or nothing when it completed or its host gave no reason. */
export function workflowRunEndWords(
  run: Pick<ScriptedWorkflowRouteRunSummary, "outcome" | "reason">,
  /** The script itself failed: every step is read and none of them did. */
  scriptFailed: boolean,
): WorkflowRunEndWords | undefined {
  const heading = RUN_END_HEADINGS[run.outcome ?? ""];
  if (heading === undefined) return undefined;
  if (run.outcome !== "failed") {
    return run.reason === undefined ? undefined : { heading, reason: run.reason };
  }
  return {
    heading,
    reason: run.reason ?? "Octant has no reason recorded for this run.",
    next: scriptFailed
      ? "This run can't go on. Fix the workflow's file, review the change, then start a new run."
      : "This run can't go on. Fix what stopped it, then start a new run.",
  };
}

const FILLER = new Set(["the", "a", "an", "is", "was", "were", "it", "its", "this", "that", "s"]);

function significantWords(text: string): ReadonlySet<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word !== "" && !FILLER.has(word)),
  );
}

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

/**
 * Buttons that ask first: Stop run, because an ended run cannot go on, and the
 * two whose work may repeat.
 */
export function workflowButtonAsks(
  button: ScriptedWorkflowRouteButton,
  pause: ScriptedWorkflowRouteRunSummary["pause"],
): boolean {
  return (
    button === "cancel" ||
    button === "run-again" ||
    (button === "retry" && pause?.reason === "cut-off")
  );
}

/** A button's words on the run's page, where an ellipsis says that it asks first. */
export function workflowButtonLabel(
  button: ScriptedWorkflowRouteButton,
  pause: ScriptedWorkflowRouteRunSummary["pause"],
): string {
  const { label } = WORKFLOW_BUTTON_WORDS[button];
  return workflowButtonAsks(button, pause) ? `${label}…` : label;
}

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

const NEEDS_YOU = WORK_GROUP_PRESENTATION["needs-you"];

/** What a run or a step says while the thread it works in asks the person something. */
export const WORKFLOW_THREAD_ASKS: StatusPresentation = {
  ...NEEDS_YOU,
  label: `${NEEDS_YOU.label} in its thread`,
};

/** Where a run stands: its state from the shared table, and beside it what it is held on. */
export interface WorkflowRunStanding {
  readonly state: StatusPresentation;
  readonly note?: string;
}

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
): WorkflowRunStanding {
  const waits = (note: string): WorkflowRunStanding => ({
    state: RUN_STATUS_PRESENTATION.waiting,
    note,
  });
  switch (waiting.on) {
    case "time":
      return waits(
        waiting.until === undefined
          ? "for a time"
          : `until ${formatAutomationInstant(waiting.until)}`,
      );
    case "signal":
      return waits("for a signal");
    case "thread":
      return waits("for a thread");
    case "pull-request":
      return waits("for a pull request");
    case "child":
      return waits("for another workflow");
    case "command":
      return { state: RUN_STATUS_PRESENTATION.running, note: "on a command" };
    case "question":
      return { state: NEEDS_YOU };
    case "evidence":
      return waits(
        waiting.since === undefined
          ? "while it checks on its turn"
          : `while it checks on its turn, since ${formatAutomationInstant(waiting.since)}`,
      );
    case "turn":
      return waiting.threadId !== undefined &&
        threadsAwaitingPerson.has(`${waiting.mode ?? THREAD_ROUTE.folder}:${waiting.threadId}`)
        ? { state: NEEDS_YOU, note: "in its thread" }
        : { state: RUN_STATUS_PRESENTATION.running };
  }
}

/**
 * Where a run stands, from the shared state table: its mark, its tone and its
 * word, and in the note what a waiting or paused run is held on.
 */
export function workflowRunState(
  run: ScriptedWorkflowRouteRunSummary,
  threadsAwaitingPerson: ReadonlySet<string>,
): WorkflowRunStanding {
  // A revoked run goes on only once the person reauthorizes it; a suspended
  // one goes on when Workflows is on again.
  const overlay = workflowRunOverlay(run);
  if (overlay === "revoked") {
    return {
      state: { ...RUN_STATUS_PRESENTATION.held, label: "Revoked" },
      note: OVERLAY_HEADINGS.revoked,
    };
  }
  if (overlay === "suspended") {
    return {
      state: { ...RUN_STATUS_PRESENTATION.paused, label: "Suspended" },
      note: OVERLAY_HEADINGS.suspended,
    };
  }
  switch (run.status) {
    case "queued":
      return { state: RUN_STATUS_PRESENTATION.queued };
    case "running":
      return run.waiting === undefined
        ? { state: RUN_STATUS_PRESENTATION.running }
        : waitingRunState(run.waiting, threadsAwaitingPerson);
    case "paused": {
      const { pause } = run;
      if (pause === undefined) return { state: RUN_STATUS_PRESENTATION.held };
      // A run the host continues by itself waits for its time, not for the person.
      return pause.scheduledAt === undefined
        ? {
            state: RUN_STATUS_PRESENTATION.held,
            note: WORKFLOW_PAUSE_WORDS[pause.reason].heading,
          }
        : {
            state: RUN_STATUS_PRESENTATION.paused,
            note: `until ${formatAutomationInstant(pause.scheduledAt)}`,
          };
    }
    case "cancelling":
      return { state: { ...RUN_STATUS_PRESENTATION.cancelled, label: "Cancelling" } };
    case "ended":
      return {
        state: ENDED_RUN[run.outcome ?? ""] ?? {
          ...RUN_STATUS_PRESENTATION.stopped,
          label: "Ended",
        },
      };
  }
}

/**
 * How a step ended, or where it stands, in the same marks and words as a run.
 * A run takes one step at a time, so its open step stands where the run does.
 */
export function workflowStepState(
  step: Pick<ScriptedWorkflowRouteStepSummary, "agent" | "outcome">,
  run: ScriptedWorkflowRouteRunSummary,
  threadsAwaitingPerson: ReadonlySet<string>,
): StatusPresentation {
  switch (step.outcome) {
    case undefined: {
      if (run.status === "ended") {
        return { ...RUN_STATUS_PRESENTATION.stopped, label: "Not finished" };
      }
      const turnRuns = step.agent?.position === "running";
      const thread = step.agent?.thread;
      if (
        turnRuns &&
        thread !== undefined &&
        threadsAwaitingPerson.has(`${thread.mode}:${thread.threadId}`)
      ) {
        return WORKFLOW_THREAD_ASKS;
      }
      // Revoked or suspended, a run starts nothing new, and a turn it already
      // started goes on.
      if (turnRuns && run.status === "running" && run.overlay !== "none") {
        return RUN_STATUS_PRESENTATION.running;
      }
      return workflowRunState(run, threadsAwaitingPerson).state;
    }
    case "done":
      return RUN_STATUS_PRESENTATION.completed;
    case "failed":
      return RUN_STATUS_PRESENTATION.failed;
    case "timed-out":
      return { ...RUN_STATUS_PRESENTATION.failed, label: "Timed out" };
    case "cancelled":
      return RUN_STATUS_PRESENTATION.cancelled;
    case "unknown":
      return { ...RUN_STATUS_PRESENTATION.held, label: "Outcome unknown" };
    default:
      // An outcome a newer host added: said as it says it, claiming nothing.
      return { ...RUN_STATUS_PRESENTATION.stopped, label: step.outcome };
  }
}

/** How long a run took, or has been going; absent for an ended run of a host that sends no end. */
export function workflowRunDuration(
  run: Pick<ScriptedWorkflowRouteRunSummary, "startedAt" | "endedAt" | "status">,
  now: number,
): string | undefined {
  if (run.endedAt !== undefined) return elapsedLabel(run.startedAt, Date.parse(run.endedAt));
  return run.status === "ended" ? undefined : elapsedLabel(run.startedAt, now);
}

/** How long a step took, or has been going; one its run ended on stops there. */
export function workflowStepDuration(
  step: Pick<ScriptedWorkflowRouteStepSummary, "requestedAt" | "settledAt">,
  run: Pick<ScriptedWorkflowRouteRunSummary, "endedAt" | "status">,
  now: number,
): string | undefined {
  if (step.requestedAt === undefined) return undefined;
  const end = step.settledAt ?? run.endedAt;
  if (end !== undefined) return elapsedLabel(step.requestedAt, Date.parse(end));
  return run.status === "ended" ? undefined : elapsedLabel(step.requestedAt, now);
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

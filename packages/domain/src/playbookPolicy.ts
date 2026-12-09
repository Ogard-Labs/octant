import type { AgentRunId, CodeThreadId, ProjectId, UtcTimestamp } from "@octant/contracts";
import {
  MAX_PLAYBOOK_ANSWER_REASON_LENGTH,
  MAX_PLAYBOOK_FAILURE_ERROR_LENGTH,
  MAX_PLAYBOOK_FAILURE_ERRORS,
  type Playbook,
  type PlaybookId,
  type PlaybookResultSource,
  type PlaybookRevisionId,
  type PlaybookRun,
  type PlaybookRunId,
  type PlaybookRunSettled,
  type PlaybookRunStarted,
  type PlaybookRunStepChanged,
  type PlaybookRunStepState,
  type PlaybookSavedBy,
  type PlaybookStep,
  type PlaybookStepFailure,
  type PlaybookLimits,
} from "@octant/contracts/playbook";
import { unsupportedSchemaKeywords, validateJsonAgainstSchema } from "./jsonSchemaValidation";

/**
 * Pure transitions for coordinator playbooks and their runs. The server checks
 * who may call; this decides what a call may change, against the person's
 * current limits, and names the events to journal.
 */

export type PlaybookRefusalReason =
  | "name-taken"
  | "too-many-steps"
  | "too-many-playbooks"
  | "invalid-step"
  | "unsupported-schema-keywords"
  | "unknown-playbook";

export type PlaybookCommand =
  | {
      readonly kind: "save";
      readonly projectId: ProjectId;
      /** The id a new playbook takes; a playbook saved again keeps its own. */
      readonly newPlaybookId: PlaybookId;
      readonly revisionId: PlaybookRevisionId;
      readonly name: string;
      readonly steps: ReadonlyArray<PlaybookStep>;
      readonly savedBy: PlaybookSavedBy;
      /** Saving over a playbook of the same name must say so. */
      readonly replace: boolean;
      readonly at: UtcTimestamp;
    }
  | { readonly kind: "delete"; readonly name: string };

export type PlaybookCommandOutcome =
  | { readonly status: "saved"; readonly playbook: Playbook; readonly replaced: boolean }
  | { readonly status: "deleted"; readonly playbookId: PlaybookId }
  | {
      readonly status: "refused";
      readonly reason: PlaybookRefusalReason;
      readonly message: string;
      readonly keywords?: ReadonlyArray<string>;
    };

/** Applies a save or delete to the Project's playbooks. */
export function applyPlaybookCommand(
  playbooks: ReadonlyArray<Playbook>,
  command: PlaybookCommand,
  limits: PlaybookLimits,
): PlaybookCommandOutcome {
  const existing = playbooks.find((playbook) => playbook.name === command.name);
  if (command.kind === "delete") {
    if (existing === undefined) {
      return refused("unknown-playbook", `No playbook is named "${command.name}".`);
    }
    return { status: "deleted", playbookId: existing.id };
  }
  if (existing !== undefined && !command.replace) {
    return refused(
      "name-taken",
      `A playbook named "${command.name}" exists. Save with replace to make a new revision of it.`,
    );
  }
  if (existing === undefined && playbooks.length >= limits.playbooksPerProject) {
    return refused(
      "too-many-playbooks",
      `This Project holds ${limits.playbooksPerProject} playbooks, the person's limit.`,
    );
  }
  if (command.steps.length > limits.stepsPerPlaybook) {
    return refused(
      "too-many-steps",
      `A playbook may have ${limits.stepsPerPlaybook} steps under the person's limit; this one has ${command.steps.length}.`,
    );
  }
  const stepProblem = firstStepProblem(command.steps);
  if (stepProblem !== undefined) return refused("invalid-step", stepProblem);
  const keywords = [
    ...new Set(
      command.steps.flatMap((step) =>
        step.resultSchema === undefined ? [] : unsupportedSchemaKeywords(step.resultSchema),
      ),
    ),
  ].toSorted();
  if (keywords.length > 0) {
    return {
      ...refused(
        "unsupported-schema-keywords",
        `The host cannot check these schema keywords: ${keywords.join(", ")}.`,
      ),
      keywords,
    };
  }
  return {
    status: "saved",
    replaced: existing !== undefined,
    playbook: {
      id: existing?.id ?? command.newPlaybookId,
      projectId: command.projectId,
      name: command.name,
      revisionId: command.revisionId,
      steps: command.steps,
      savedBy: command.savedBy,
      savedAt: command.at,
    },
  };
}

function firstStepProblem(steps: ReadonlyArray<PlaybookStep>): string | undefined {
  for (const [index, step] of steps.entries()) {
    const number = index + 1;
    if (step.kind === "work" && step.question !== undefined) {
      return `Step ${number} is a work step and cannot carry a question.`;
    }
    if (step.kind === "ask" && step.question === undefined) {
      return `Step ${number} is an ask step and needs a question.`;
    }
    if (step.kind === "ask" && step.resultSchema !== undefined) {
      return `Step ${number} is an ask step; its result is the choice, so it takes no result schema.`;
    }
    if (step.kind === "ask" && (step.timeoutSeconds !== undefined || step.retries !== undefined)) {
      return `Step ${number} is an ask step; its timeout is its question's, and it is not retried.`;
    }
    const after = step.after ?? [];
    if (new Set(after).size !== after.length) {
      return `Step ${number} names a step in after more than once.`;
    }
    if (after.some((earlier) => earlier >= number)) {
      return `Step ${number} may only wait for earlier steps.`;
    }
    if (step.question !== undefined) {
      const choices = step.question.choices;
      if (new Set(choices).size !== choices.length) {
        return `Step ${number} offers the same choice twice.`;
      }
    }
  }
  return undefined;
}

function refused(
  reason: PlaybookRefusalReason,
  message: string,
): {
  readonly status: "refused";
  readonly reason: PlaybookRefusalReason;
  readonly message: string;
} {
  return { status: "refused", reason, message };
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

export type PlaybookRunEvent =
  | { readonly name: "run-started"; readonly payload: PlaybookRunStarted }
  | { readonly name: "run-step-changed"; readonly payload: PlaybookRunStepChanged }
  | { readonly name: "run-settled"; readonly payload: PlaybookRunSettled };

/** Builds a run's view from its journaled events, in order. */
export function reducePlaybookRun(
  run: PlaybookRun | undefined,
  event: PlaybookRunEvent,
): PlaybookRun | undefined {
  switch (event.name) {
    case "run-started":
      if (run !== undefined) return run;
      return {
        ...event.payload,
        stepStates: event.payload.steps.map((_, index) => ({
          step: index + 1,
          status: "pending",
          attempt: 0,
        })),
      };
    case "run-step-changed": {
      if (run === undefined) return run;
      const state = stepStateOf(event.payload);
      return {
        ...run,
        stepStates: run.stepStates.map((current) =>
          current.step === state.step ? state : current,
        ),
      };
    }
    case "run-settled":
      if (run === undefined) return run;
      return {
        ...run,
        settled: {
          status: event.payload.status,
          reason: event.payload.reason,
          at: event.payload.at,
        },
      };
  }
}

function stepStateOf(changed: PlaybookRunStepChanged): PlaybookRunStepState {
  return {
    step: changed.step,
    status: changed.status,
    attempt: changed.attempt,
    ...(changed.helperRunId === undefined ? {} : { helperRunId: changed.helperRunId }),
    ...(changed.result === undefined ? {} : { result: changed.result }),
    ...(changed.resultSource === undefined ? {} : { resultSource: changed.resultSource }),
    ...(changed.failure === undefined ? {} : { failure: changed.failure }),
    ...(changed.unanswered === undefined ? {} : { unanswered: changed.unanswered }),
    ...(changed.deadline === undefined ? {} : { deadline: changed.deadline }),
    ...(changed.extraAttempts === undefined ? {} : { extraAttempts: changed.extraAttempts }),
    at: changed.at,
  };
}

export type PlaybookRunRefusalReason =
  | "run-exists"
  | "run-not-live"
  | "unknown-step"
  | "wrong-kind"
  | "step-not-ready"
  | "after-not-done"
  | "result-mismatch"
  | "result-too-large"
  | "unknown-choice"
  | "reason-not-allowed"
  | "person-only-step"
  | "deadline-not-passed"
  | "retries-used";

export type PlaybookRunCommand =
  | {
      readonly kind: "start";
      readonly playbookRunId: PlaybookRunId;
      readonly threadId: CodeThreadId;
      readonly playbook: Playbook;
      readonly at: UtcTimestamp;
      /** The automation that started it; absent when the coordinator did. */
      readonly startedBy?: { readonly automationId: string; readonly automationRunId: string };
    }
  | {
      readonly kind: "begin";
      readonly step: number;
      readonly helperRunId?: AgentRunId;
      readonly at: UtcTimestamp;
    }
  | {
      readonly kind: "complete";
      readonly step: number;
      readonly result: unknown;
      readonly source: Extract<PlaybookResultSource, "helper" | "coordinator">;
      readonly at: UtcTimestamp;
    }
  | {
      readonly kind: "fail";
      readonly step: number;
      readonly failure: PlaybookStepFailure;
      readonly at: UtcTimestamp;
    }
  | {
      readonly kind: "ask";
      readonly step: number;
      readonly at: UtcTimestamp;
    }
  | {
      readonly kind: "answer";
      readonly step: number;
      readonly choice: string;
      readonly reason?: string;
      readonly source: Extract<PlaybookResultSource, "person" | "agent">;
      readonly at: UtcTimestamp;
    }
  | {
      readonly kind: "withdraw";
      readonly step: number;
      readonly source: Extract<PlaybookResultSource, "person" | "agent">;
      readonly at: UtcTimestamp;
    }
  | { readonly kind: "time-out"; readonly step: number; readonly at: UtcTimestamp }
  /** The person grants a failed step one more attempt past its retries. */
  | { readonly kind: "retry"; readonly step: number; readonly at: UtcTimestamp }
  | {
      readonly kind: "stop";
      readonly by: "person" | "agent" | "automation-turn-not-accepted";
      readonly at: UtcTimestamp;
    };

export type PlaybookRunOutcome =
  | { readonly status: "accepted"; readonly events: ReadonlyArray<PlaybookRunEvent> }
  | {
      readonly status: "refused";
      readonly reason: PlaybookRunRefusalReason;
      readonly message: string;
      /** The schema check's field errors, for `result-mismatch`. */
      readonly errors?: ReadonlyArray<string>;
    };

/** A step is settled once it is done or its question went unanswered. */
export function isPlaybookStepSettled(state: PlaybookRunStepState): boolean {
  return state.status === "done" || state.status === "unanswered";
}

export function isPlaybookRunLive(run: PlaybookRun): boolean {
  return run.settled === undefined;
}

/** Applies one command to a run, or starts one. */
export function applyPlaybookRunCommand(
  run: PlaybookRun | undefined,
  command: PlaybookRunCommand,
  limits: PlaybookLimits,
): PlaybookRunOutcome {
  if (command.kind === "start") {
    if (run !== undefined) return runRefused("run-exists", "That run id is already used.");
    return {
      status: "accepted",
      events: [
        {
          name: "run-started",
          payload: {
            playbookRunId: command.playbookRunId,
            threadId: command.threadId,
            projectId: command.playbook.projectId,
            playbookId: command.playbook.id,
            revisionId: command.playbook.revisionId,
            name: command.playbook.name,
            steps: command.playbook.steps,
            startedAt: command.at,
            ...(command.startedBy === undefined ? {} : { startedBy: command.startedBy }),
          },
        },
      ],
    };
  }
  if (run === undefined || !isPlaybookRunLive(run)) {
    return runRefused("run-not-live", "That run is not live.");
  }
  if (command.kind === "stop") {
    return {
      status: "accepted",
      events: [
        settledEvent(
          run,
          "stopped",
          command.by === "person"
            ? "stopped-by-person"
            : command.by === "agent"
              ? "stopped-by-agent"
              : "stopped-automation-turn-not-accepted",
          command.at,
        ),
      ],
    };
  }

  const step = run.steps[command.step - 1];
  const state = run.stepStates[command.step - 1];
  if (step === undefined || state === undefined) {
    return runRefused("unknown-step", `This run has no step ${command.step}.`);
  }
  const change = decideStepChange(run, step, state, command, limits);
  if (change.status === "refused") return change;
  // A granted attempt stays with the step through every later change.
  const extraAttempts = change.state.extraAttempts ?? state.extraAttempts;
  const changed: PlaybookRunStepChanged = {
    playbookRunId: run.playbookRunId,
    threadId: run.threadId,
    step: command.step,
    at: command.at,
    ...change.state,
    ...(extraAttempts === undefined ? {} : { extraAttempts }),
  };
  const stepEvent: PlaybookRunEvent = { name: "run-step-changed", payload: changed };
  const events: Array<PlaybookRunEvent> = [stepEvent];
  const after = reducePlaybookRun(run, stepEvent);
  if (after !== undefined && after.stepStates.every(isPlaybookStepSettled)) {
    events.push(settledEvent(run, "completed", "all-steps-done", command.at));
  }
  return { status: "accepted", events };
}

type StepChange =
  | {
      readonly status: "changed";
      readonly state: Omit<PlaybookRunStepChanged, "playbookRunId" | "threadId" | "step" | "at">;
    }
  | Extract<PlaybookRunOutcome, { readonly status: "refused" }>;

function decideStepChange(
  run: PlaybookRun,
  step: PlaybookStep,
  state: PlaybookRunStepState,
  command: Exclude<PlaybookRunCommand, { readonly kind: "start" | "stop" }>,
  limits: PlaybookLimits,
): StepChange {
  const number = command.step;
  switch (command.kind) {
    case "begin": {
      if (step.kind !== "work") {
        return runRefused("wrong-kind", `Step ${number} is an ask step; use ask.`);
      }
      // A failed step may be begun again: otherwise nothing could settle it,
      // no step after it could start, and its run would stay live until stopped.
      if (state.status !== "pending" && state.status !== "failed") {
        return runRefused(
          "step-not-ready",
          `Step ${number} is ${state.status}, not pending or failed.`,
        );
      }
      const allowed = playbookStepAttemptsAllowed(step, state);
      if (state.status === "failed" && state.attempt >= allowed) {
        return runRefused(
          "retries-used",
          `Step ${number} has used its ${allowed} attempts; the person may grant one more.`,
        );
      }
      const waiting = unsettledAfter(run, step);
      if (waiting !== undefined) return waiting;
      return {
        status: "changed",
        state: {
          status: "running",
          attempt: state.attempt + 1,
          ...(command.helperRunId === undefined ? {} : { helperRunId: command.helperRunId }),
          ...(step.timeoutSeconds === undefined
            ? {}
            : { deadline: secondsAfter(command.at, step.timeoutSeconds) }),
        },
      };
    }
    case "retry": {
      if (state.status !== "failed") {
        return runRefused("step-not-ready", `Step ${number} has not failed.`);
      }
      return {
        status: "changed",
        state: {
          status: "failed",
          attempt: state.attempt,
          ...(state.helperRunId === undefined ? {} : { helperRunId: state.helperRunId }),
          ...(state.failure === undefined ? {} : { failure: state.failure }),
          extraAttempts: (state.extraAttempts ?? 0) + 1,
        },
      };
    }
    case "complete": {
      if (step.kind !== "work") {
        return runRefused(
          "wrong-kind",
          `Step ${number} is an ask step; it is answered, not completed.`,
        );
      }
      // A failed step may still take a result: a helper's corrected output,
      // or one the coordinator produced itself.
      if (state.status !== "pending" && state.status !== "running" && state.status !== "failed") {
        return runRefused("step-not-ready", `Step ${number} is ${state.status}.`);
      }
      const waiting = unsettledAfter(run, step);
      if (waiting !== undefined) return waiting;
      const bytes = jsonBytes(command.result);
      if (bytes > limits.resultBytes) {
        return runRefused(
          "result-too-large",
          `The result is ${bytes} bytes; the person's limit is ${limits.resultBytes}.`,
        );
      }
      if (step.resultSchema !== undefined) {
        const check = validateJsonAgainstSchema(command.result, step.resultSchema);
        if (!check.ok) {
          return {
            status: "refused",
            reason: "result-mismatch",
            message: `The result does not match step ${number}'s schema.`,
            errors: boundedErrors(check.errors),
          };
        }
      }
      return {
        status: "changed",
        state: {
          status: "done",
          attempt: Math.max(state.attempt, 1),
          ...(state.helperRunId === undefined ? {} : { helperRunId: state.helperRunId }),
          result: command.result,
          resultSource: command.source,
        },
      };
    }
    case "fail": {
      if (step.kind !== "work") {
        return runRefused("wrong-kind", `Step ${number} is an ask step; withdraw it instead.`);
      }
      // A failed step may be failed again: a helper's second misfit replaces the
      // first one's field errors, so the coordinator never corrects stale ones.
      if (state.status !== "pending" && state.status !== "running" && state.status !== "failed") {
        return runRefused("step-not-ready", `Step ${number} is ${state.status}.`);
      }
      return {
        status: "changed",
        state: {
          status: "failed",
          attempt: state.attempt,
          ...(state.helperRunId === undefined ? {} : { helperRunId: state.helperRunId }),
          failure: {
            ...command.failure,
            ...(command.failure.errors === undefined
              ? {}
              : { errors: boundedErrors(command.failure.errors) }),
          },
        },
      };
    }
    case "ask": {
      if (step.kind !== "ask" || step.question === undefined) {
        return runRefused("wrong-kind", `Step ${number} is a work step; begin it instead.`);
      }
      if (state.status !== "pending") {
        return runRefused("step-not-ready", `Step ${number} is ${state.status}, not pending.`);
      }
      const waiting = unsettledAfter(run, step);
      if (waiting !== undefined) return waiting;
      const timeout = step.question.timeoutSeconds;
      return {
        status: "changed",
        state: {
          status: "waiting-for-person",
          attempt: state.attempt + 1,
          ...(timeout === undefined ? {} : { deadline: secondsAfter(command.at, timeout) }),
        },
      };
    }
    case "answer":
    case "withdraw":
    case "time-out": {
      if (command.kind === "time-out" && step.kind === "work") {
        if (state.status !== "running") {
          return runRefused("step-not-ready", `Step ${number} is not running.`);
        }
        if (state.deadline === undefined || Date.parse(state.deadline) > Date.parse(command.at)) {
          return runRefused("deadline-not-passed", `Step ${number} has not timed out.`);
        }
        // The helper stays named for the record, but a failed step takes no
        // more output from it: only a running step binds its helper.
        return {
          status: "changed",
          state: {
            status: "failed",
            attempt: state.attempt,
            ...(state.helperRunId === undefined ? {} : { helperRunId: state.helperRunId }),
            failure: { reason: "timed-out" },
          },
        };
      }
      if (step.kind !== "ask" || step.question === undefined) {
        return runRefused("wrong-kind", `Step ${number} is not an ask step.`);
      }
      if (state.status !== "waiting-for-person") {
        return runRefused("step-not-ready", `Step ${number} is not waiting for an answer.`);
      }
      if (command.kind === "time-out") {
        if (state.deadline === undefined || Date.parse(state.deadline) > Date.parse(command.at)) {
          return runRefused("deadline-not-passed", `Step ${number}'s question has not timed out.`);
        }
        return {
          status: "changed",
          state: { status: "unanswered", attempt: state.attempt, unanswered: "timed-out" },
        };
      }
      if (command.source === "agent" && step.question.agentsMayAnswer !== true) {
        return runRefused(
          "person-only-step",
          `Only the person answers step ${number}; its author did not allow agents.`,
        );
      }
      if (command.kind === "withdraw") {
        return {
          status: "changed",
          state: { status: "unanswered", attempt: state.attempt, unanswered: "withdrawn" },
        };
      }
      if (!step.question.choices.includes(command.choice)) {
        return runRefused(
          "unknown-choice",
          `"${command.choice}" is not one of step ${number}'s choices.`,
        );
      }
      const reason = command.reason?.trim();
      if (reason !== undefined && reason.length > 0) {
        if (step.question.reasonAllowed === false) {
          return runRefused("reason-not-allowed", `Step ${number} takes a choice with no reason.`);
        }
        if (reason.length > MAX_PLAYBOOK_ANSWER_REASON_LENGTH) {
          return runRefused(
            "reason-not-allowed",
            `A reason is at most ${MAX_PLAYBOOK_ANSWER_REASON_LENGTH} characters.`,
          );
        }
      }
      return {
        status: "changed",
        state: {
          status: "done",
          attempt: state.attempt,
          result: {
            choice: command.choice,
            ...(reason === undefined || reason.length === 0 ? {} : { reason }),
          },
          resultSource: command.source,
        },
      };
    }
  }
}

/** How many attempts a step may have: its first, its retries, and any the person granted. */
export function playbookStepAttemptsAllowed(
  step: PlaybookStep,
  state: PlaybookRunStepState,
): number {
  return 1 + (step.retries ?? 0) + (state.extraAttempts ?? 0);
}

function secondsAfter(at: UtcTimestamp, seconds: number): UtcTimestamp {
  return new Date(Date.parse(at) + seconds * 1_000).toISOString() as UtcTimestamp;
}

function unsettledAfter(
  run: PlaybookRun,
  step: PlaybookStep,
): Extract<PlaybookRunOutcome, { readonly status: "refused" }> | undefined {
  const open = (step.after ?? []).filter((earlier) => {
    const state = run.stepStates[earlier - 1];
    return state === undefined || !isPlaybookStepSettled(state);
  });
  if (open.length === 0) return undefined;
  return runRefused("after-not-done", `Steps ${open.join(", ")} are not settled yet.`);
}

function settledEvent(
  run: PlaybookRun,
  status: PlaybookRunSettled["status"],
  reason: PlaybookRunSettled["reason"],
  at: UtcTimestamp,
): PlaybookRunEvent {
  return {
    name: "run-settled",
    payload: { playbookRunId: run.playbookRunId, threadId: run.threadId, status, reason, at },
  };
}

function runRefused(
  reason: PlaybookRunRefusalReason,
  message: string,
): Extract<PlaybookRunOutcome, { readonly status: "refused" }> {
  return { status: "refused", reason, message };
}

function boundedErrors(errors: ReadonlyArray<string>): ReadonlyArray<string> {
  return errors
    .slice(0, MAX_PLAYBOOK_FAILURE_ERRORS)
    .map((error) => error.slice(0, MAX_PLAYBOOK_FAILURE_ERROR_LENGTH).trim())
    .filter((error) => error.length > 0);
}

function jsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value) ?? "").length;
}

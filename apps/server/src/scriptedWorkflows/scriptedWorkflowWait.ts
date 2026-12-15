import {
  decodeScriptedWorkflowAskRequest,
  type ScriptedWorkflowAskRequest,
} from "@octant/contracts/scripted-workflows";
import {
  hasScriptedWorkflowDeadlinePassed,
  openScriptedWorkflowStep,
  readScriptedWorkflowDuration,
  type ScriptedWorkflowFoldedAttempt,
  type ScriptedWorkflowFoldedRun,
  type ScriptedWorkflowFoldedStep,
} from "@octant/domain/scripted-workflow-policy";

/*
 * What a step that waits on the person is, apart from the driver that journals
 * it: the arguments a question takes, the id it is listed and answered under,
 * and which question a run holds open.
 */

/** The id a question is listed and answered under, one per attempt of its step. */
export function scriptedWorkflowQuestionRequestId(
  runId: string,
  seq: number,
  attempt: number,
): string {
  return `scripted-workflow-question:${runId}:${String(seq)}:${String(attempt)}`;
}

export type ScriptedWorkflowAskArguments =
  | { readonly status: "read"; readonly request: ScriptedWorkflowAskRequest }
  | { readonly status: "refused"; readonly message: string };

/**
 * `w.ask`'s options as the script wrote them, normalized into the journaled
 * request: plain-string choices expand, `timeout` becomes milliseconds, and
 * choice values stay unique so an answer names exactly one of them. A
 * question has no `.try` form: one that goes unanswered returns null already,
 * so a call in that form is refused by the caller before this is read.
 */
export function normalizeScriptedWorkflowAsk(args: unknown): ScriptedWorkflowAskArguments {
  const refused = (message: string): ScriptedWorkflowAskArguments => ({
    status: "refused",
    message,
  });
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    return refused("w.ask needs an options object with a title and choices.");
  }
  const { timeout, choices, timeoutMs: own, ...rest } = args as Readonly<Record<string, unknown>>;
  // `timeoutMs` is the journaled form of `timeout`; a script names only the latter.
  if (own !== undefined) return refused("w.ask takes a timeout, not timeoutMs.");
  let timeoutMs: number | undefined;
  if (timeout !== undefined) {
    const duration =
      typeof timeout === "string" ? readScriptedWorkflowDuration(timeout) : undefined;
    if (duration?.status !== "read") return refused("w.ask's timeout is not a duration.");
    timeoutMs = duration.ms;
  }
  if (!Array.isArray(choices)) return refused("w.ask needs a list of choices.");
  const expanded = choices.map((choice: unknown) =>
    typeof choice === "string" ? { value: choice } : choice,
  );
  let request: ScriptedWorkflowAskRequest;
  try {
    request = decodeScriptedWorkflowAskRequest({
      ...rest,
      choices: expanded,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    });
  } catch {
    return refused("w.ask's options are not valid.");
  }
  if (new Set(request.choices.map((choice) => choice.value)).size !== request.choices.length) {
    return refused("w.ask's choices must have unique values.");
  }
  if (request.links?.some((link) => !/^https?:\/\//i.test(link.url)) === true) {
    return refused("w.ask's links must be http(s) links.");
  }
  return { status: "read", request };
}

/** Whether a choice and reason answer the question: a known choice, and a reason where one is required. */
export function isValidScriptedWorkflowAnswer(
  request: ScriptedWorkflowAskRequest,
  answer: { readonly choice: string; readonly reason?: string | undefined },
): boolean {
  const choice = request.choices.find((candidate) => candidate.value === answer.choice);
  if (choice === undefined) return false;
  return choice.requireReason !== true || (answer.reason ?? "").trim().length > 0;
}

export interface ScriptedWorkflowOpenQuestion {
  readonly step: ScriptedWorkflowFoldedStep;
  readonly attempt: ScriptedWorkflowFoldedAttempt;
  readonly requestId: string;
  readonly request: ScriptedWorkflowAskRequest;
}

/**
 * The question a run holds open at `now`: the run's open step is an `ask`,
 * the run is neither cancelling nor ended, and its deadline has not passed (an
 * answer at the deadline itself is still in time). Whether the run is
 * Suspended or Revoked does not matter: a person's answer journals either way.
 */
export function openScriptedWorkflowQuestion(
  run: ScriptedWorkflowFoldedRun,
  now: string,
): ScriptedWorkflowOpenQuestion | undefined {
  if (run.ended !== undefined || run.cancel !== undefined) return undefined;
  const open = openScriptedWorkflowStep(run);
  if (open === undefined || open.step.kind !== "ask") return undefined;
  if (hasScriptedWorkflowDeadlinePassed(now, open.attempt.deadline)) return undefined;
  let request: ScriptedWorkflowAskRequest;
  try {
    request = decodeScriptedWorkflowAskRequest(open.step.request);
  } catch {
    return undefined;
  }
  return {
    step: open.step,
    attempt: open.attempt,
    requestId: scriptedWorkflowQuestionRequestId(run.runId, open.step.seq, open.attempt.attempt),
    request,
  };
}

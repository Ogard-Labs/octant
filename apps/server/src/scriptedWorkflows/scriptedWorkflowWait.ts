import type { ScriptedWorkflowRouteWait } from "@octant/contracts/scripted-workflow-routes";
import {
  decodeScriptedWorkflowAskRequest,
  decodeScriptedWorkflowPullRequestWaitRequest,
  decodeScriptedWorkflowSignalWaitRequest,
  decodeScriptedWorkflowThreadWaitRequest,
  type ScriptedWorkflowAskRequest,
  type ScriptedWorkflowPullRequestWaitRequest,
  type ScriptedWorkflowSignalWaitRequest,
  type ScriptedWorkflowThreadWaitRequest,
} from "@octant/contracts/scripted-workflows";
import {
  hasScriptedWorkflowDeadlinePassed,
  openScriptedWorkflowStep,
  readScriptedWorkflowDuration,
  scriptedWorkflowWaitId,
  type ScriptedWorkflowFoldedAttempt,
  type ScriptedWorkflowFoldedRun,
  type ScriptedWorkflowFoldedStep,
} from "@octant/domain/scripted-workflow-policy";

/*
 * What a step that waits is, apart from the driver that journals it: the
 * arguments a question or a wait takes, the ids a question and a signal are
 * answered under, and which question or wait a run holds open.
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
  if (open?.step.kind === "command") {
    const record = open.attempt.command;
    if (record?.progress.stage !== "confirmation") return undefined;
    return {
      ...open,
      requestId: `scripted-workflow-command:${record.operationId}`,
      request: {
        title:
          typeof open.step.request === "object" &&
          open.step.request !== null &&
          "key" in open.step.request &&
          typeof open.step.request.key === "string"
            ? `Run command ${open.step.request.key}?`
            : "Run this reviewed command?",
        detail: record.progress.detail,
        choices: [{ value: "Run" }, { value: "Skip" }],
      },
    };
  }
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

export type ScriptedWorkflowWaitRequest =
  | ScriptedWorkflowSignalWaitRequest
  | ScriptedWorkflowPullRequestWaitRequest
  | ScriptedWorkflowThreadWaitRequest;

export type ScriptedWorkflowWaitArguments =
  | { readonly status: "read"; readonly request: ScriptedWorkflowWaitRequest }
  | { readonly status: "refused"; readonly message: string };

/**
 * `w.wait`'s options as the script wrote them, normalized into the journaled
 * request: a signal, a thread or a pull request, with `timeout`
 * as milliseconds. A signal wait has no `.try` form, because one nobody
 * signals returns null already; the caller passes the form it was called in.
 */
export function normalizeScriptedWorkflowWait(
  args: unknown,
  form: "call" | "try",
): ScriptedWorkflowWaitArguments {
  const refused = (message: string): ScriptedWorkflowWaitArguments => ({
    status: "refused",
    message,
  });
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    return refused("w.wait needs an options object with signal, thread or pullRequest.");
  }
  const {
    timeout,
    timeoutMs: own,
    signal,
    thread,
    pullRequest,
    until,
    ...rest
  } = args as Readonly<Record<string, unknown>>;
  // `timeoutMs` is the journaled form of `timeout`; a script names only the latter.
  if (own !== undefined) return refused("w.wait takes a timeout, not timeoutMs.");
  if (Object.keys(rest).length > 0) {
    return refused("w.wait takes only signal, thread, pullRequest, until and timeout.");
  }
  let timeoutMs: number | undefined;
  if (timeout !== undefined) {
    const duration =
      typeof timeout === "string" ? readScriptedWorkflowDuration(timeout) : undefined;
    if (duration?.status !== "read") return refused("w.wait's timeout is not a duration.");
    timeoutMs = duration.ms;
  }
  const bound = timeoutMs === undefined ? {} : { timeoutMs };
  if (signal !== undefined) {
    if (
      thread !== undefined ||
      pullRequest !== undefined ||
      until !== undefined ||
      signal !== true
    ) {
      return refused("w.wait accepts one target for each wait.");
    }
    if (form === "try") {
      return refused("A signal wait has no try form: one nobody signals returns null.");
    }
    return {
      status: "read",
      request: decodeScriptedWorkflowSignalWaitRequest({ signal, ...bound }),
    };
  }
  if (pullRequest !== undefined) {
    if (thread !== undefined) return refused("w.wait accepts one target for each wait.");
    try {
      return {
        status: "read",
        request: decodeScriptedWorkflowPullRequestWaitRequest({ pullRequest, until, ...bound }),
      };
    } catch {
      return refused("w.wait needs a pull-request target and a supported condition.");
    }
  }
  if (thread === undefined) return refused("w.wait needs signal: true, a thread or a pullRequest.");
  try {
    return {
      status: "read",
      request: decodeScriptedWorkflowThreadWaitRequest({ thread, until, ...bound }),
    };
  } catch {
    return refused(
      "w.wait needs a thread ref from an agent step and until: turn-finished or done.",
    );
  }
}

/** A wait step's journaled request, or undefined when it cannot be read. */
export function readScriptedWorkflowWaitRequest(
  request: unknown,
): ScriptedWorkflowWaitRequest | undefined {
  try {
    return decodeScriptedWorkflowSignalWaitRequest(request);
  } catch {
    // Not a signal wait: a thread wait's request names its thread.
  }
  try {
    return decodeScriptedWorkflowThreadWaitRequest(request);
  } catch {
    try {
      return decodeScriptedWorkflowPullRequestWaitRequest(request);
    } catch {
      return undefined;
    }
  }
}

export interface ScriptedWorkflowOpenWait {
  readonly step: ScriptedWorkflowFoldedStep;
  readonly attempt: ScriptedWorkflowFoldedAttempt;
  readonly waitId: string;
  readonly request: ScriptedWorkflowWaitRequest;
}

/**
 * The wait a run holds open: the run's open step is a wait and the run is
 * neither cancelling nor ended. Whether its deadline has passed, or the run
 * is Suspended or Revoked, is for the caller: a signal journals either way
 * until the deadline, and a thread wait settles only when it can run.
 */
export function openScriptedWorkflowWait(
  run: ScriptedWorkflowFoldedRun,
): ScriptedWorkflowOpenWait | undefined {
  if (run.ended !== undefined || run.cancel !== undefined) return undefined;
  const open = openScriptedWorkflowStep(run);
  if (open === undefined || open.step.kind !== "wait") return undefined;
  const request = readScriptedWorkflowWaitRequest(open.step.request);
  if (request === undefined) return undefined;
  return {
    step: open.step,
    attempt: open.attempt,
    waitId: scriptedWorkflowWaitId(open.step.seq, open.attempt.attempt),
    request,
  };
}

/**
 * The signal wait a signal can reach at `now`: open, and its deadline not
 * passed. A signal at the deadline itself is still in time; one after it
 * never beats a deadline it missed, whether or not the wait has settled yet.
 */
export function openScriptedWorkflowSignalWait(
  run: ScriptedWorkflowFoldedRun,
  now: string,
): ScriptedWorkflowOpenWait | undefined {
  const open = openScriptedWorkflowWait(run);
  if (open === undefined || !("signal" in open.request)) return undefined;
  return hasScriptedWorkflowDeadlinePassed(now, open.attempt.deadline) ? undefined : open;
}

/** The open wait as a run answer lists it, with the `waitId` a signal names. */
export function scriptedWorkflowRouteWait(
  open: ScriptedWorkflowOpenWait,
): ScriptedWorkflowRouteWait {
  const base = {
    waitId: open.waitId,
    seq: open.step.seq,
    attempt: open.attempt.attempt,
    name: open.step.name,
    ...(open.attempt.deadline === undefined ? {} : { deadline: open.attempt.deadline }),
  };
  if ("signal" in open.request) return { ...base, kind: "signal" };
  if ("pullRequest" in open.request) {
    const pin = open.attempt.pullRequestPin;
    return {
      ...base,
      kind: "pull-request",
      until: open.request.until,
      ...(pin === undefined
        ? {}
        : {
            pullRequest: { host: pin.host, owner: pin.owner, name: pin.name, number: pin.number },
          }),
    };
  }
  return {
    ...base,
    kind: "thread",
    thread: open.request.thread.octantWorkflowThread,
    until: open.request.until,
  };
}

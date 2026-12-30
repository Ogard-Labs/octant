import {
  MAX_THREAD_TOOL_STEP_SUMMARY_BYTES,
  RUNTIME_EVENTS_PER_TOOL_STEP,
  type ProviderRuntimeEvent,
  type ShieldDecision,
  type ThreadCallTiming,
  type ThreadCanvasPreviewReceipt,
  type ThreadConnectorAppReceipt,
  type ThreadRoutineReceipt,
  type ThreadSentMessageReceipts,
  type ToolOutsideContentMark,
  type ThreadToolStep,
  type ThreadToolStepList,
} from "@octant/contracts";
import { redactDiagnosticText } from "./diagnosticsPolicy";

/** The tool calls a turn made, and whether it made more than the record keeps. */
export interface ThreadToolSteps {
  readonly steps: ThreadToolStepList;
  readonly truncated: boolean;
  /**
   * How many calls past the limit got no row, counted as each call starts. A
   * call whose start was never seen is not counted, so this is a floor.
   * Absent when none was counted, and on a record kept before the host
   * counted them.
   */
  readonly skipped?: number;
}

/**
 * How many tool calls a turn keeps: the person's number for the level the
 * turn runs at. At Full access it is off (`undefined`) until they set one,
 * since the spend ceiling bounds the turn there; `0` is how the setting says
 * off. The caller passes the level the turn runs at, never only the thread's
 * stored level. Chat has no Full access.
 */
export function threadToolStepLimit(input: {
  readonly fullAccess: boolean;
  readonly settings: {
    readonly toolStepsPerTurn: number;
    readonly fullAccessToolStepsPerTurn: number;
  };
}): number | undefined {
  if (!input.fullAccess) return input.settings.toolStepsPerTurn;
  return input.settings.fullAccessToolStepsPerTurn === 0
    ? undefined
    : input.settings.fullAccessToolStepsPerTurn;
}

/**
 * The discrete runtime events a turn handles before the host stops it, read
 * from the same tool-step limit: `undefined`, no stop, when the limit is off,
 * so no fixed ceiling ends a turn the person did not choose to bound.
 */
export function turnRuntimeEventBudget(stepLimit: number | undefined): number | undefined {
  return stepLimit === undefined ? undefined : stepLimit * RUNTIME_EVENTS_PER_TOOL_STEP;
}

/**
 * The list once a call finds no room under the limit. `startsCall` is true for
 * the one event that opens a call, so a call's later progress and result do not
 * count it again.
 */
function cut(
  current: ThreadToolSteps | undefined,
  steps: ThreadToolStepList,
  startsCall: boolean,
): ThreadToolSteps {
  if (!startsCall && current?.truncated === true) return current;
  const skipped = (current?.skipped ?? 0) + (startsCall ? 1 : 0);
  return { steps, truncated: true, ...(skipped === 0 ? {} : { skipped }) };
}

/** Whether a call with no step yet has no room under the turn's limit. */
function full(steps: ThreadToolStepList, limit: number | undefined): boolean {
  return limit !== undefined && steps.length >= limit;
}

/**
 * The one step that differs between two readings of a turn's steps, so a
 * change is journaled and streamed as that step and never as the whole list:
 * restating the list at every tool event cost bytes that grew with the square
 * of the limit. Every fold here changes at most one step and keeps the others
 * by reference, and the newest calls change most, so this reads from the end.
 * `undefined` when no step changed (the list only became truncated).
 */
export function changedThreadToolStep(
  before: ThreadToolSteps | undefined,
  after: ThreadToolSteps | undefined,
): ThreadToolStep | undefined {
  if (after === undefined || after === before) return undefined;
  for (let index = after.steps.length - 1; index >= 0; index -= 1) {
    const step = after.steps[index];
    if (step !== undefined && step !== before?.steps[index]) return step;
  }
  return undefined;
}

/**
 * Notes on each step `after` adds how much of the reply stood before it, so the
 * transcript draws the call between the words it came between. A fold only adds
 * steps at the end and changes earlier ones in place, and a step keeps the place
 * it began at however late it settles.
 */
export function placeThreadToolSteps(
  before: ThreadToolSteps | undefined,
  after: ThreadToolSteps,
  replyBytes: number,
): ThreadToolSteps {
  const known = before?.steps.length ?? 0;
  if (replyBytes === 0 || after.steps.length <= known) return after;
  return {
    ...after,
    steps: after.steps.map((step, index) => (index < known ? step : { ...step, replyBytes })),
  };
}

const TRUNCATED_SUFFIX = " [truncated]";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** The head of a provider message that fits the record, redacted first; absent when nothing is left. */
function boundedSummary(text: string): string | undefined {
  const trimmed = redactDiagnosticText(text).text.trim();
  if (trimmed === "") return undefined;
  const bytes = encoder.encode(trimmed);
  if (bytes.byteLength <= MAX_THREAD_TOOL_STEP_SUMMARY_BYTES) return trimmed;
  const room = MAX_THREAD_TOOL_STEP_SUMMARY_BYTES - encoder.encode(TRUNCATED_SUFFIX).byteLength;
  // Slicing bytes can cut a multi-byte character; the decoder leaves a
  // replacement character that is wider than the bytes it replaced.
  const head = decoder.decode(bytes.slice(0, room)).replace(/�+$/, "").trimEnd();
  return head === "" ? undefined : `${head}${TRUNCATED_SUFFIX}`;
}

const MAX_IDENTIFIER_BYTES = 255;

/** A provider's tool call id or name cut to what the contract holds; it never fails the turn. */
function boundedIdentifier(text: string): string {
  const trimmed = text.trim();
  const bytes = encoder.encode(trimmed);
  if (bytes.byteLength <= MAX_IDENTIFIER_BYTES) return trimmed;
  return decoder
    .decode(bytes.slice(0, MAX_IDENTIFIER_BYTES))
    .replace(/\uFFFD+$/, "")
    .trimEnd();
}

/**
 * Folds one normalized runtime event into a turn's tool steps, keyed by the
 * provider's own tool call id so a repeated event updates a step instead of
 * adding one. Returns the same value when the event changes nothing, so a
 * caller persists only on a real change. A tool that already ended is never
 * reopened by a late progress message.
 */
export function recordThreadToolStep(
  current: ThreadToolSteps | undefined,
  event: ProviderRuntimeEvent,
  limit: number | undefined,
  timing?: ThreadCallTiming | undefined,
): ThreadToolSteps | undefined {
  if (
    event.kind !== "tool-start" &&
    event.kind !== "tool-progress" &&
    event.kind !== "tool-success" &&
    event.kind !== "tool-failure"
  ) {
    return current;
  }
  const steps = current?.steps ?? [];
  const toolCallId = boundedIdentifier(event.toolCallId);
  const index = steps.findIndex((step) => step.toolCallId === toolCallId);
  const previous = index === -1 ? undefined : steps[index];
  if (previous === undefined && full(steps, limit)) {
    return cut(current, steps, event.kind === "tool-start");
  }
  const ended = previous?.state === "completed" || previous?.state === "failed";
  let next: ThreadToolStep;
  switch (event.kind) {
    case "tool-start":
      if (previous !== undefined) return current;
      next = { toolCallId, toolName: boundedIdentifier(event.toolName), state: "started" };
      break;
    case "tool-progress": {
      if (ended) return current;
      const summary = boundedSummary(event.message) ?? previous?.summary;
      next = {
        toolCallId,
        toolName: previous?.toolName ?? "Tool",
        state: "running",
        ...(summary === undefined ? {} : { summary }),
        ...(previous?.outsideContent === undefined
          ? {}
          : { outsideContent: previous.outsideContent }),
        ...(previous?.routine === undefined ? {} : { routine: previous.routine }),
        ...(previous?.sentMessages === undefined ? {} : { sentMessages: previous.sentMessages }),
        ...(previous?.canvasPreview === undefined ? {} : { canvasPreview: previous.canvasPreview }),
        ...(previous?.connectorApp === undefined ? {} : { connectorApp: previous.connectorApp }),
        ...(previous?.replyBytes === undefined ? {} : { replyBytes: previous.replyBytes }),
      };
      break;
    }
    case "tool-success":
    case "tool-failure": {
      const summary = boundedSummary(event.kind === "tool-success" ? event.summary : event.message);
      const kept = summary ?? previous?.summary;
      const published = event.kind === "tool-success" ? event.published : undefined;
      next = {
        toolCallId,
        toolName: previous?.toolName ?? "Tool",
        state: event.kind === "tool-success" ? "completed" : "failed",
        ...(kept === undefined ? {} : { summary: kept }),
        ...(published === undefined ? {} : { published }),
        ...(timing === undefined ? {} : { timing }),
        ...(previous?.outsideContent === undefined
          ? {}
          : { outsideContent: previous.outsideContent }),
        ...(previous?.routine === undefined ? {} : { routine: previous.routine }),
        ...(previous?.sentMessages === undefined ? {} : { sentMessages: previous.sentMessages }),
        ...(previous?.canvasPreview === undefined ? {} : { canvasPreview: previous.canvasPreview }),
        ...(previous?.connectorApp === undefined ? {} : { connectorApp: previous.connectorApp }),
        ...(previous?.replyBytes === undefined ? {} : { replyBytes: previous.replyBytes }),
      };
      break;
    }
  }
  const nextSteps = steps.slice();
  if (index === -1) nextSteps.push(next);
  else nextSteps[index] = next;
  return { ...current, steps: nextSteps, truncated: current?.truncated === true };
}

/**
 * Puts the Watcher's mark on one tool call's step, keeping the strongest
 * reading: labels already found stay when a later result adds none. A call
 * with no step yet gets a completed one, so a tool Octant ran for the turn
 * (it announces no start) still has a row to carry the tag. Returns the same
 * value when the mark changes nothing.
 */
export function markThreadToolStepOutsideContent(
  current: ThreadToolSteps | undefined,
  call: {
    readonly toolCallId: string;
    readonly toolName: string;
    readonly mark: ToolOutsideContentMark;
  },
  limit: number | undefined,
): ThreadToolSteps | undefined {
  const steps = current?.steps ?? [];
  const toolCallId = boundedIdentifier(call.toolCallId);
  const index = steps.findIndex((step) => step.toolCallId === toolCallId);
  const previous = index === -1 ? undefined : steps[index];
  if (previous === undefined && full(steps, limit)) {
    return cut(current, steps, false);
  }
  const labels = [...new Set([...(previous?.outsideContent?.labels ?? []), ...call.mark.labels])];
  const sameLabels =
    previous?.outsideContent !== undefined &&
    labels.length === previous.outsideContent.labels.length;
  if (sameLabels) return current;
  const outsideContent: ToolOutsideContentMark = {
    labels,
    ...(call.mark.recordedOnly === true ? { recordedOnly: true } : {}),
  };
  const next: ThreadToolStep =
    previous === undefined
      ? {
          toolCallId,
          toolName: boundedIdentifier(call.toolName),
          state: "completed",
          outsideContent,
        }
      : { ...previous, outsideContent };
  const nextSteps = steps.slice();
  if (index === -1) nextSteps.push(next);
  else nextSteps[index] = next;
  return { ...current, steps: nextSteps, truncated: current?.truncated === true };
}

/**
 * Puts the routine a tool call created on that call's step, so the transcript
 * can show what was set up. A call with no step yet gets a completed one, since
 * a tool Octant ran for the turn announces no start. A later progress or
 * success event keeps the receipt. Returns the same value when the step
 * already carries it.
 */
export function markThreadToolStepRoutine(
  current: ThreadToolSteps | undefined,
  call: {
    readonly toolCallId: string;
    readonly toolName: string;
    readonly routine: ThreadRoutineReceipt;
  },
  limit: number | undefined,
): ThreadToolSteps | undefined {
  return markThreadToolStepReceipt(
    current,
    call,
    limit,
    { routine: call.routine },
    (previous) => previous.routine?.routineId === call.routine.routineId,
  );
}

/**
 * Puts what became of the messages a call sent to other threads on that call's
 * step, refused ones too, by the same rule as a routine receipt.
 */
export function markThreadToolStepSentMessages(
  current: ThreadToolSteps | undefined,
  call: {
    readonly toolCallId: string;
    readonly toolName: string;
    readonly sentMessages: ThreadSentMessageReceipts;
  },
  limit: number | undefined,
): ThreadToolSteps | undefined {
  return markThreadToolStepReceipt(
    current,
    call,
    limit,
    { sentMessages: call.sentMessages },
    (previous) => previous.sentMessages !== undefined,
  );
}

/**
 * Puts the Canvas version a `preview` call drew on that call's step, so the
 * transcript can show what the agent checked, by the same rule as a routine
 * receipt. Returns the same value when the step already carries it.
 */
export function markThreadToolStepCanvasPreview(
  current: ThreadToolSteps | undefined,
  call: {
    readonly toolCallId: string;
    readonly toolName: string;
    readonly canvasPreview: ThreadCanvasPreviewReceipt;
  },
  limit: number | undefined,
): ThreadToolSteps | undefined {
  return markThreadToolStepReceipt(
    current,
    call,
    limit,
    { canvasPreview: call.canvasPreview },
    (previous) => previous.canvasPreview?.versionId === call.canvasPreview.versionId,
  );
}

/**
 * Puts the connector app a call's tool named on that call's step, by the same
 * rule as a Canvas preview. Only the page digest is kept: the address, page,
 * input and result stay in the host's store, never in the journal.
 */
export function markThreadToolStepConnectorApp(
  current: ThreadToolSteps | undefined,
  call: {
    readonly toolCallId: string;
    readonly toolName: string;
    readonly connectorApp: ThreadConnectorAppReceipt;
  },
  limit: number | undefined,
): ThreadToolSteps | undefined {
  return markThreadToolStepReceipt(
    current,
    call,
    limit,
    { connectorApp: { pageDigest: call.connectorApp.pageDigest } },
    (previous) => previous.connectorApp?.pageDigest === call.connectorApp.pageDigest,
  );
}

function markThreadToolStepReceipt(
  current: ThreadToolSteps | undefined,
  call: { readonly toolCallId: string; readonly toolName: string },
  limit: number | undefined,
  receipt:
    | { readonly routine: ThreadRoutineReceipt }
    | { readonly sentMessages: ThreadSentMessageReceipts }
    | { readonly canvasPreview: ThreadCanvasPreviewReceipt }
    | { readonly connectorApp: ThreadConnectorAppReceipt },
  alreadyCarries: (previous: ThreadToolStep) => boolean,
): ThreadToolSteps | undefined {
  const steps = current?.steps ?? [];
  const toolCallId = boundedIdentifier(call.toolCallId);
  const index = steps.findIndex((step) => step.toolCallId === toolCallId);
  const previous = index === -1 ? undefined : steps[index];
  if (previous === undefined && full(steps, limit)) {
    return cut(current, steps, false);
  }
  if (previous !== undefined && alreadyCarries(previous)) return current;
  const next: ThreadToolStep =
    previous === undefined
      ? {
          toolCallId,
          toolName: boundedIdentifier(call.toolName),
          state: "completed",
          ...receipt,
        }
      : { ...previous, ...receipt };
  const nextSteps = steps.slice();
  if (index === -1) nextSteps.push(next);
  else nextSteps[index] = next;
  return { ...current, steps: nextSteps, truncated: current?.truncated === true };
}

/**
 * The row of a tool Octant ran for a turn whose runtime announces no call of
 * its own (an Octant Harness turn): started when the host takes the request,
 * completed or failed when it answers. The step is keyed by the request id
 * the call's record is kept under, so the row opens that record like any
 * other. A tag or a routine the row already carries stays. Returns the same
 * value when nothing changes.
 */
export function recordThreadAppToolStep(
  current: ThreadToolSteps | undefined,
  call: {
    readonly toolCallId: string;
    readonly toolName: string;
    readonly state: "started" | "completed" | "failed";
    readonly summary?: string;
  },
  limit: number | undefined,
  timing?: ThreadCallTiming | undefined,
): ThreadToolSteps | undefined {
  const steps = current?.steps ?? [];
  const toolCallId = boundedIdentifier(call.toolCallId);
  const index = steps.findIndex((step) => step.toolCallId === toolCallId);
  const previous = index === -1 ? undefined : steps[index];
  if (previous === undefined && full(steps, limit)) {
    return cut(current, steps, call.state === "started");
  }
  if (previous?.state === call.state) return current;
  const terminal = call.state === "completed" || call.state === "failed";
  const summary = call.summary === undefined ? undefined : boundedSummary(call.summary);
  const next: ThreadToolStep =
    previous === undefined
      ? {
          toolCallId,
          toolName: boundedIdentifier(call.toolName),
          state: call.state,
          ...(summary === undefined ? {} : { summary }),
          ...(terminal && timing !== undefined ? { timing } : {}),
        }
      : {
          ...previous,
          state: call.state,
          ...(summary === undefined ? {} : { summary }),
          ...(terminal && timing !== undefined ? { timing } : {}),
        };
  const nextSteps = steps.slice();
  if (index === -1) nextSteps.push(next);
  else nextSteps[index] = next;
  return { ...current, steps: nextSteps, truncated: current?.truncated === true };
}

/**
 * Adds Octant Shield's decision on one approval to a turn's tool steps, as a
 * completed step of its own keyed by the approval's request id. A repeated
 * review of the same request replaces its step. Past the step limit the
 * decision is dropped and the list is marked truncated; the approval journal
 * still holds it.
 */
export function recordThreadShieldReview(
  current: ThreadToolSteps | undefined,
  review: {
    readonly requestId: string;
    readonly toolName: string;
    readonly summary: string;
    readonly decision: ShieldDecision;
  },
  limit: number | undefined,
): ThreadToolSteps {
  const steps = current?.steps ?? [];
  const toolCallId = boundedIdentifier(`shield:${review.requestId}`);
  const summary = boundedSummary(review.summary);
  const next: ThreadToolStep = {
    toolCallId,
    toolName: boundedIdentifier(review.toolName) || "Approval",
    state: "completed",
    ...(summary === undefined ? {} : { summary }),
    shield: review.decision,
  };
  const index = steps.findIndex((step) => step.toolCallId === toolCallId);
  if (index === -1 && full(steps, limit)) {
    return cut(current, steps, true);
  }
  const nextSteps = steps.slice();
  if (index === -1) nextSteps.push(next);
  else nextSteps[index] = next;
  return { ...current, steps: nextSteps, truncated: current?.truncated === true };
}

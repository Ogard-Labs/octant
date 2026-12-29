import { Schema } from "effect";
import { NonNegativeInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { UtcTimestamp } from "./events";
import { ThreadSentMessageReceipts } from "./messageSender";
import { ShieldDecision } from "./shield";
import { ToolOutsideContentMark } from "./shieldWatcherMark";
import { ThreadRoutineReceipt } from "./threadRoutineReceipt";
import {
  MAX_THREAD_TOOL_STEP_SUMMARY_BYTES,
  ThreadCanvasPreviewReceipt,
  ThreadConnectorAppReceipt,
  ThreadPublishedPage,
} from "./threadToolSteps";

const encoder = new TextEncoder();
const boundedNonEmptyText = (maximumBytes: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.makeFilter((value) => encoder.encode(value).byteLength <= maximumBytes),
  );

// Kept apart from `threadToolSteps` because a step may carry Octant Shield's
// decision, and the Shield schema reads the provider schema, which reads the
// published page defined there.
export const ThreadToolStepState = Schema.Literals(["started", "running", "completed", "failed"]);
export type ThreadToolStepState = typeof ThreadToolStepState.Type;

/**
 * One completed tool call's timing: the provider's own start and terminal
 * stamps, minus the person-facing approval wait clipped to that span. Absent
 * when the bounds are missing, malformed, out of order, or distorted by a
 * wait that could not be attributed — never an invented duration. Shared by
 * every mode: a checkout turn's tool event and a Chat or Work step carry the
 * same record.
 */
export const ThreadCallTiming = Schema.Struct({
  startedAt: UtcTimestamp,
  endedAt: UtcTimestamp,
  approvalWaitMs: Schema.optional(NonNegativeInt),
});
export type ThreadCallTiming = typeof ThreadCallTiming.Type;

/**
 * How many UTF-8 bytes of its reply the turn had written when a step began, so
 * a reader draws the step between the words it came between. Absent when nothing
 * was written yet, and on a step recorded before hosts counted it: a reader
 * draws both above the reply.
 */
export const ReplyBytes = NonNegativeInt;

/**
 * One tool call a folderless or folder turn made: its id, its name, how it stands, and
 * the provider's latest progress or result message. The same fields a Code
 * turn's tool step carries, and nothing more: the step holds no tool input
 * and no tool output beyond a page the call published. Those are kept apart
 * from it, as the call's tool-call record.
 */
export const ThreadToolStep = Schema.Struct({
  toolCallId: boundedNonEmptyText(255),
  toolName: boundedNonEmptyText(255),
  state: ThreadToolStepState,
  summary: Schema.optional(boundedNonEmptyText(MAX_THREAD_TOOL_STEP_SUMMARY_BYTES)),
  published: Schema.optional(ThreadPublishedPage),
  /**
   * Octant Shield's decision on an approval it answered or handed to the
   * person: the row is Shield's, not the provider's tool call.
   */
  shield: Schema.optional(ShieldDecision),
  /** The call's result brought outside content into the thread, and what the Watcher found in it. */
  outsideContent: Schema.optional(ToolOutsideContentMark),
  /** The routine the call set up, when it was the call that created one. */
  routine: Schema.optional(ThreadRoutineReceipt),
  /** The messages the call sent to other threads, and what became of each. */
  sentMessages: Schema.optional(ThreadSentMessageReceipts),
  /** The Canvas version the call previewed, when it was a Canvas preview. */
  canvasPreview: Schema.optional(ThreadCanvasPreviewReceipt),
  /** The connector app the call's tool named, kept in the host's app store. */
  connectorApp: Schema.optional(ThreadConnectorAppReceipt),
  /** Present only on a terminal state of a call whose bounds were trusted. */
  timing: Schema.optional(ThreadCallTiming),
  /** Where the call stands in the reply; see `ReplyBytes`. */
  replyBytes: Schema.optional(ReplyBytes),
});
export type ThreadToolStep = typeof ThreadToolStep.Type;

/**
 * In arrival order. The first steps are kept when a turn calls more tools
 * than its limit, which is a person's setting the host applies as the turn
 * runs (`threadToolStepLimit`), and off at Full access unless they set one.
 * The list has no length of its own for that reason.
 */
export const ThreadToolStepList = Schema.Array(ThreadToolStep);
export type ThreadToolStepList = typeof ThreadToolStepList.Type;

export const decodeThreadToolStep = Schema.decodeUnknownSync(ThreadToolStep, STRICT_DECODE_OPTIONS);
export const decodeThreadToolStepList = Schema.decodeUnknownSync(
  ThreadToolStepList,
  STRICT_DECODE_OPTIONS,
);

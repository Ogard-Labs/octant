import { Schema } from "effect";
import { GlobalSequence } from "./events";
import { ThreadRoute } from "./threadRoute";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const THREAD_READ_POSITION_AGGREGATE_TYPE = "thread-read-position";

export const THREAD_READ_POSITION_EVENT_NAMES = {
  readThrough: "thread.read-through@1",
  markedUnread: "thread.marked-unread@1",
} as const;

export const THREAD_READ_POSITIONS_PATH = "/api/threads/read-positions";
export const MAX_THREAD_READ_POSITIONS_PER_REQUEST = 200;

/** How far the host's person has read one thread, as a journal position. */
export const ThreadReadThrough = Schema.Struct({
  mode: ThreadRoute,
  threadId: GuidString,
  sequence: GlobalSequence,
});
export type ThreadReadThrough = typeof ThreadReadThrough.Type;

/** The person asked to see the thread as unread again. */
export const ThreadMarkedUnread = Schema.Struct({
  mode: ThreadRoute,
  threadId: GuidString,
});
export type ThreadMarkedUnread = typeof ThreadMarkedUnread.Type;

export const ThreadReadPositionRequest = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("read-through"),
    positions: Schema.Array(ThreadReadThrough).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_THREAD_READ_POSITIONS_PER_REQUEST),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("mark-unread"),
    mode: ThreadRoute,
    threadId: GuidString,
  }),
]);
export type ThreadReadPositionRequest = typeof ThreadReadPositionRequest.Type;

export const ThreadReadPositionResult = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("recorded"), accepted: NonNegativeInt }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    reason: Schema.Literals(["not-shared", "unavailable"]),
    message: Schema.String,
  }),
]);
export type ThreadReadPositionResult = typeof ThreadReadPositionResult.Type;

/**
 * Read state a host adds to the list rows it serves its own person (a local
 * window or a device the person paired). Absent from an older host, and for a
 * guest. `readThrough` 0 means the host has no position for the thread yet.
 */
export const ThreadReadStateFields = {
  readThrough: Schema.optional(NonNegativeInt),
  markedUnread: Schema.optional(Schema.Literal(true)),
} as const;

export const decodeThreadReadThrough = Schema.decodeUnknownSync(
  ThreadReadThrough,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMarkedUnread = Schema.decodeUnknownSync(
  ThreadMarkedUnread,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadReadPositionRequest = Schema.decodeUnknownSync(
  ThreadReadPositionRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadReadPositionResult = Schema.decodeUnknownSync(
  ThreadReadPositionResult,
  STRICT_DECODE_OPTIONS,
);

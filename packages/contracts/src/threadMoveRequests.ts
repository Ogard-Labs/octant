/**
 * A thread's move cards and how a move arrived: the move a thread's agent
 * asks for and what became of it, and a thread that moved in limited to the
 * member that sent it until a person here adopts it. Its own entry point, so
 * a window loads these only with the card that reads them.
 */

import { Schema } from "effect";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { UtcTimestamp } from "./events";
import { HubMemberId } from "./hubAndSpokes";
import {
  MovedThreadReference,
  ThreadMoveContinuation,
  ThreadMoveFailureReason,
  ThreadMoveId,
  ThreadMoveRequestId,
} from "./hubThreadMove";
import { ProjectId } from "./projects";
import { WorkAccess } from "./workThreads";

const bounded = (maxLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));

/**
 * Who a move arrived as: `own`, signed by an owner device's unlock as the
 * person's own thread; `member`, on the sending member's Move in grant alone,
 * at most at that grant's level and, below Full access, limited to that
 * member until a person here adopts it.
 */
export const ThreadMoveArrival = Schema.Literals(["own", "member"]);
export type ThreadMoveArrival = typeof ThreadMoveArrival.Type;

/** `thread.moved-in` version 2: as the first version, with how the move arrived. */
export const ThreadMovedInV2 = Schema.Struct({
  moveId: ThreadMoveId,
  thread: MovedThreadReference,
  origin: Schema.Struct({
    memberId: HubMemberId,
    thread: MovedThreadReference,
  }),
  /** The owner device whose unlock signed the move; absent for a member arrival. */
  ownerMemberId: Schema.optional(HubMemberId),
  arrival: ThreadMoveArrival,
  /** For a limited arrival: the sending member's grant level here, which the thread runs at most at. */
  level: Schema.optional(WorkAccess),
  arrivedAt: UtcTimestamp,
});
export type ThreadMovedInV2 = typeof ThreadMovedInV2.Type;

/** A person here took a limited arrival as their own thread, lifting its fence. */
export const ThreadMoveArrivalAdopted = Schema.Struct({
  moveId: ThreadMoveId,
  thread: MovedThreadReference,
  adoptedAt: UtcTimestamp,
});
export type ThreadMoveArrivalAdopted = typeof ThreadMoveArrivalAdopted.Type;

/**
 * The one turn an agent's move asked for, started here once the move
 * committed: `started` names the turn, caused by the sending member's move;
 * `refused` means this host would not start it, so the agent's note stays on
 * the thread's card for the person.
 */
export const ThreadMoveContinued = Schema.Struct({
  moveId: ThreadMoveId,
  thread: MovedThreadReference,
  memberId: HubMemberId,
  outcome: Schema.Literals(["started", "refused"]),
  turnId: Schema.optional(bounded(128)),
  continuedAt: UtcTimestamp,
});
export type ThreadMoveContinued = typeof ThreadMoveContinued.Type;

export const ThreadMoveRequestChange = Schema.Literals([
  "requested",
  "accepted",
  "declined",
  "cancelled",
]);
export type ThreadMoveRequestChange = typeof ThreadMoveRequestChange.Type;

export const ThreadMoveRequested = Schema.Struct({
  requestId: ThreadMoveRequestId,
  thread: MovedThreadReference,
  change: ThreadMoveRequestChange,
  /** The computer the agent suggested; the person may pick another. */
  memberId: Schema.optional(HubMemberId),
  /** That computer's own id for the Project the agent suggested. */
  projectId: Schema.optional(ProjectId),
  /** Only on `requested`: what the agent wrote is left to do. */
  continuation: Schema.optional(ThreadMoveContinuation),
  occurredAt: UtcTimestamp,
});
export type ThreadMoveRequested = typeof ThreadMoveRequested.Type;

/** A move request still waiting on the person, as a window or a phone reads it. */
export const PendingThreadMoveRequest = Schema.Struct({
  requestId: ThreadMoveRequestId,
  thread: MovedThreadReference,
  memberId: Schema.optional(HubMemberId),
  memberName: Schema.optional(bounded(256)),
  projectId: Schema.optional(ProjectId),
  /** That Project's name, as the computer answered when the agent asked; absent when it did not. */
  projectName: Schema.optional(bounded(256)),
  /**
   * What the agent wrote is left to do on arrival, word for word, so the
   * person reads what they accept on the card itself, a phone included.
   */
  continuation: Schema.optional(ThreadMoveContinuation),
  requestedAt: UtcTimestamp,
});
export type PendingThreadMoveRequest = typeof PendingThreadMoveRequest.Type;

/**
 * What a window or a paired device reads for one thread's move cards: the
 * agent's requests still waiting on the person, and, for a thread that moved
 * in limited, the member it is limited to until a person here adopts it.
 */
export const ThreadMoveRequestsRead = Schema.Struct({
  status: Schema.Literal("read"),
  requests: Schema.Array(PendingThreadMoveRequest).check(Schema.isMaxLength(1)),
  limited: Schema.optional(
    Schema.Struct({
      memberName: bounded(256),
      level: WorkAccess,
    }),
  ),
  /**
   * The agent's note from the computer the thread moved from, while the turn
   * it asked for waits for the thread here to be free, or after this host
   * refused to start it.
   */
  continuation: Schema.optional(
    Schema.Struct({
      memberName: bounded(256),
      status: Schema.Literals(["waiting", "refused"]),
      text: Schema.optional(ThreadMoveContinuation),
    }),
  ),
});
export type ThreadMoveRequestsRead = typeof ThreadMoveRequestsRead.Type;

/**
 * A person's answer on a move card: accept the agent's suggestion (the
 * computer and Project it named; the move sheet chooses any other), decline
 * it, adopt a thread that moved in limited, or put away the agent's note
 * whose turn this host refused to start.
 */
export const ThreadMoveRequestCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literals(["accept", "decline"]),
    thread: MovedThreadReference,
    requestId: ThreadMoveRequestId,
  }),
  Schema.Struct({ kind: Schema.Literal("adopt"), thread: MovedThreadReference }),
  Schema.Struct({ kind: Schema.Literal("dismiss-continuation"), thread: MovedThreadReference }),
]);
export type ThreadMoveRequestCommand = typeof ThreadMoveRequestCommand.Type;

export const ThreadMoveRequestOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literals(["started", "waiting-for-turn", "declined", "adopted", "dismissed"]),
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: Schema.Union([
      ThreadMoveFailureReason,
      Schema.Literals(["no-such-request", "no-suggestion"]),
    ]),
  }),
]);
export type ThreadMoveRequestOutcome = typeof ThreadMoveRequestOutcome.Type;

export const decodeThreadMoveRequestsRead = Schema.decodeUnknownSync(
  ThreadMoveRequestsRead,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveRequestCommand = Schema.decodeUnknownSync(
  ThreadMoveRequestCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMoveRequestOutcome = Schema.decodeUnknownSync(
  ThreadMoveRequestOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeMovedThreadReference = Schema.decodeUnknownSync(
  MovedThreadReference,
  STRICT_DECODE_OPTIONS,
);

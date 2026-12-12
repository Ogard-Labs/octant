/**
 * A thread's cards about the person's computers and how a move arrived: the
 * move a thread's agent asks for and what became of it, a thread that moved
 * in limited to the member that sent it until a person here adopts it, and
 * the agent's request that the person link a computer. Its own entry point,
 * so a window loads these only with the card that reads them.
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

/** An agent's request that the person link a computer; the card's id. */
export const ComputerLinkRequestId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("ComputerLinkRequestId"),
);
export type ComputerLinkRequestId = typeof ComputerLinkRequestId.Type;

export const ENVIRONMENT_LINK_EVENT_NAMES = {
  linkRequested: "environment.link-requested@1",
  linkAnswered: "environment.link-answered@1",
  computerForgotten: "environment.computer-forgotten@1",
} as const;

/**
 * An agent asked the person to link a computer. Neither the address nor the
 * reason is kept: the card shows them while it waits, and the journal keeps
 * only that the thread asked and which listed computer it named.
 */
export const EnvironmentLinkRequested = Schema.Struct({
  requestId: ComputerLinkRequestId,
  thread: MovedThreadReference,
  memberId: Schema.optional(HubMemberId),
  occurredAt: UtcTimestamp,
});
export type EnvironmentLinkRequested = typeof EnvironmentLinkRequested.Type;

export const ComputerLinkAnswer = Schema.Literals(["linked", "declined", "cancelled", "failed"]);
export type ComputerLinkAnswer = typeof ComputerLinkAnswer.Type;

/** The person's answer to a link card, or its close when the thread went away or asked again. */
export const EnvironmentLinkAnswered = Schema.Struct({
  requestId: ComputerLinkRequestId,
  thread: MovedThreadReference,
  outcome: ComputerLinkAnswer,
  /** Only when linked: the computer the person linked. */
  memberId: Schema.optional(HubMemberId),
  /** Only when linked: the level this computer gives it, where it keeps one. */
  level: Schema.optional(WorkAccess),
  occurredAt: UtcTimestamp,
});
export type EnvironmentLinkAnswered = typeof EnvironmentLinkAnswered.Type;

/**
 * An agent forgot a computer. The removal itself is journaled by the hub's
 * Remove, the spoke's Leave or its own grant change; this names the thread
 * whose agent did it.
 */
export const EnvironmentComputerForgotten = Schema.Struct({
  thread: MovedThreadReference,
  memberId: HubMemberId,
  how: Schema.Literals(["removed-from-hub", "left-hub", "grants-ended"]),
  occurredAt: UtcTimestamp,
});
export type EnvironmentComputerForgotten = typeof EnvironmentComputerForgotten.Type;

/** A link card while it waits, as a window or a phone reads it. */
export const PendingComputerLinkRequest = Schema.Struct({
  requestId: ComputerLinkRequestId,
  /** The person's own words for the computer, as the agent passed them on. */
  name: bounded(256),
  reason: bounded(500),
  address: Schema.optional(bounded(256)),
  /** A listed computer the agent named. */
  memberName: Schema.optional(bounded(256)),
  level: Schema.optional(WorkAccess),
  /** Computers listed now that were not when the agent asked: the ones the person may have just linked. */
  joined: Schema.Array(Schema.Struct({ memberId: HubMemberId, name: bounded(256) })).check(
    Schema.isMaxLength(16),
  ),
  requestedAt: UtcTimestamp,
});
export type PendingComputerLinkRequest = typeof PendingComputerLinkRequest.Type;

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
  /** The agent's request that the person link a computer, while it waits. */
  link: Schema.optional(PendingComputerLinkRequest),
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
  /**
   * The person's answer to a link card: the computer they linked (one listed
   * since the agent asked), that they declined, or that linking failed.
   */
  Schema.Struct({
    kind: Schema.Literal("link-answer"),
    thread: MovedThreadReference,
    requestId: ComputerLinkRequestId,
    answer: Schema.Literals(["linked", "declined", "failed"]),
    memberId: Schema.optional(HubMemberId),
  }),
]);
export type ThreadMoveRequestCommand = typeof ThreadMoveRequestCommand.Type;

export const ThreadMoveRequestOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literals([
      "started",
      "waiting-for-turn",
      "declined",
      "adopted",
      "dismissed",
      "answered",
    ]),
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: Schema.Union([
      ThreadMoveFailureReason,
      Schema.Literals(["no-such-request", "no-suggestion", "not-joined"]),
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

/**
 * A thread's cards about the person's linked computers: the agent's request
 * that the person link a computer, and the person's answer to it. Its own
 * entry point, so a window loads these only with the card that reads them.
 */

import { Schema } from "effect";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { UtcTimestamp } from "./events";
import { HubMemberId } from "./hubAndSpokes";
import { OctantMode } from "./modes";
import { WorkAccess } from "./workThreads";

const bounded = (maxLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));

/** A thread named by its mode and its id; each mode brands its own id. */
export const MovedThreadReference = Schema.Struct({
  mode: OctantMode,
  threadId: GuidString,
});
export type MovedThreadReference = typeof MovedThreadReference.Type;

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
 * What a window or a paired device reads for one thread's computer-link card:
 * the agent's request that the person link a computer, while it waits.
 */
export const ThreadMoveRequestsRead = Schema.Struct({
  status: Schema.Literal("read"),
  /** The agent's request that the person link a computer, while it waits. */
  link: Schema.optional(PendingComputerLinkRequest),
});
export type ThreadMoveRequestsRead = typeof ThreadMoveRequestsRead.Type;

/**
 * The person's answer to a link card: the computer they linked (one listed
 * since the agent asked), that they declined, or that linking failed.
 */
export const ThreadMoveRequestCommand = Schema.Struct({
  kind: Schema.Literal("link-answer"),
  thread: MovedThreadReference,
  requestId: ComputerLinkRequestId,
  answer: Schema.Literals(["linked", "declined", "failed"]),
  memberId: Schema.optional(HubMemberId),
});
export type ThreadMoveRequestCommand = typeof ThreadMoveRequestCommand.Type;

export const ThreadMoveRequestOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("answered"),
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: Schema.Literals(["no-such-request", "not-joined", "refused"]),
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

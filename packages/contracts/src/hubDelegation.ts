import { Schema } from "effect";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { AuditActingPrincipal } from "./auditEvents";
import {
  DelegatedAuthority,
  DelegatingThreadReference,
  DelegationRequestId,
  DelegationResult,
  HubMemberId,
  PeerDelegationMode,
} from "./hubAndSpokes";
import { ProjectId } from "./projects";

const bounded = (maxLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));

/**
 * Every delegation a host sends or receives is journaled as one of these, with
 * the principal that petitioned. It keeps who, what changed, and which request
 * it concerned; the task text, the result, and keys stay out.
 */
export const HUB_DELEGATION_RECORDED = "hub-and-spokes.delegation-recorded@1" as const;

export const HubDelegationChange = Schema.Literals([
  "received",
  "cancel-requested",
  "sent",
  "result-recorded",
  "cancel-sent",
  /** A recorded result, or a failed helper's notice, went into the parent as a delivery turn. */
  "result-delivered",
  /** The parent's agent took a recorded result through `wait`, so no turn carries it. */
  "result-collected",
]);
export type HubDelegationChange = typeof HubDelegationChange.Type;

export const HubDelegationRecordedPayload = Schema.Struct({
  change: HubDelegationChange,
  actingPrincipal: AuditActingPrincipal,
  requestId: DelegationRequestId,
  /** The other member: the sender on the receiver, the target on the sender. */
  memberId: HubMemberId,
  projectId: Schema.optional(ProjectId),
  delegatedFrom: Schema.optional(DelegatingThreadReference),
  /** The thread the delegation runs as on the receiving spoke. */
  threadId: Schema.optional(bounded(64)),
});
export type HubDelegationRecordedPayload = typeof HubDelegationRecordedPayload.Type;
export const decodeHubDelegationRecordedPayload = Schema.decodeUnknownSync(
  HubDelegationRecordedPayload,
  STRICT_DECODE_OPTIONS,
);

/** A delegation the receiving spoke accepted, with the authority it clamped the request to. */
export const DelegationAccepted = Schema.Struct({
  status: Schema.Literal("accepted"),
  requestId: DelegationRequestId,
  authority: DelegatedAuthority,
});
export type DelegationAccepted = typeof DelegationAccepted.Type;

/** The status read and the cancel name one delegation and nothing else. */
export const DelegationReference = Schema.Struct({
  requestId: DelegationRequestId,
});
export type DelegationReference = typeof DelegationReference.Type;

export const DelegationChildState = Schema.Literals([
  "running",
  "waiting-for-approval",
  "completed",
  "failed",
  "cancelled",
]);
export type DelegationChildState = typeof DelegationChildState.Type;

/**
 * The remote child's state as its spoke reads it. `result` is present only once
 * the child completed, and it is data for the delegating thread. `starting`
 * answers the sender of a request the spoke has accepted for processing but not
 * yet started: a pending answer, not a refusal, so the sender keeps its record.
 */
export const DelegationStatus = Schema.Struct({
  requestId: DelegationRequestId,
  state: Schema.Union([DelegationChildState, Schema.Literal("starting")]),
  result: Schema.optional(DelegationResult),
});
export type DelegationStatus = typeof DelegationStatus.Type;

export const DelegationCancelAnswer = Schema.Struct({
  status: Schema.Literals(["cancelled", "already-finished"]),
  requestId: DelegationRequestId,
});
export type DelegationCancelAnswer = typeof DelegationCancelAnswer.Type;

/** What a person at a window on the delegating spoke asks for: a remote child run for a parent thread. */
export const DelegationStartCommand = Schema.Struct({
  parent: Schema.Struct({
    mode: PeerDelegationMode,
    threadId: GuidString,
  }),
  targetMemberId: HubMemberId,
  projectId: ProjectId,
  task: bounded(32_768),
  authority: DelegatedAuthority,
});
export type DelegationStartCommand = typeof DelegationStartCommand.Type;

export const decodeDelegationAccepted = Schema.decodeUnknownSync(
  DelegationAccepted,
  STRICT_DECODE_OPTIONS,
);
export const decodeDelegationReference = Schema.decodeUnknownSync(
  DelegationReference,
  STRICT_DECODE_OPTIONS,
);
export const decodeDelegationStatus = Schema.decodeUnknownSync(
  DelegationStatus,
  STRICT_DECODE_OPTIONS,
);
export const decodeDelegationCancelAnswer = Schema.decodeUnknownSync(
  DelegationCancelAnswer,
  STRICT_DECODE_OPTIONS,
);
export const decodeDelegationStartCommand = Schema.decodeUnknownSync(
  DelegationStartCommand,
  STRICT_DECODE_OPTIONS,
);

/**
 * The Projects a member may delegate to on another member, as that member
 * lists them: open for delegated work there and inside the grant it gave the
 * asker. Names only, never a path.
 */
export const DelegationProjectListing = Schema.Struct({
  projects: Schema.Array(
    Schema.Struct({
      projectId: ProjectId,
      name: Schema.String.check(Schema.isMaxLength(200)),
      modes: Schema.Array(PeerDelegationMode).check(Schema.isMinLength(1)),
    }),
  ).check(Schema.isMaxLength(500)),
  /** False once the member's person stopped accepting delegated work; it then lists no Projects. */
  accepting: Schema.optional(Schema.Boolean),
  /** How busy the member is, changed only once a new level has held, for placing work. */
  load: Schema.optional(Schema.Literals(["light", "busy", "heavy"])),
});
export type DelegationProjectListing = typeof DelegationProjectListing.Type;
export const decodeDelegationProjectListing = Schema.decodeUnknownSync(
  DelegationProjectListing,
  STRICT_DECODE_OPTIONS,
);

/** A window's switch for whether this member takes delegated work from other members. */
export const DelegationAcceptingRequest = Schema.Struct({ accepting: Schema.Boolean });
export type DelegationAcceptingRequest = typeof DelegationAcceptingRequest.Type;
export const decodeDelegationAcceptingRequest = Schema.decodeUnknownSync(
  DelegationAcceptingRequest,
  STRICT_DECODE_OPTIONS,
);

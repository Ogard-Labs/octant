import { Schema } from "effect";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { AuditActingPrincipal } from "./auditEvents";
import { UtcTimestamp } from "./events";
import {
  DelegatedAuthority,
  DelegatingThreadReference,
  DelegationRequestId,
  HubMemberId,
  PeerDelegationMode,
} from "./hubAndSpokes";
import { ProjectId } from "./projects";
import { MAX_QUESTIONNAIRE_ANSWER_LENGTH, Questionnaire } from "./questionnaire";

const bounded = (maxLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));
const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

// A delegation's request and result cross between members' hosts and never
// reach a window, so they live here rather than beside the grants a window
// reads, and the window does not load them.

/**
 * The model a sender's agent asked its helper to run on. A provider instance's
 * id means nothing on another computer, so it travels as the provider's kind;
 * the receiving computer runs it on its own provider of that kind, inside the
 * Project's provider policy there, or refuses.
 */
export const DelegationModelChoice = Schema.Struct({
  providerKind: bounded(64),
  modelId: Schema.optional(bounded(256)),
  reasoning: Schema.optional(bounded(128)),
});
export type DelegationModelChoice = typeof DelegationModelChoice.Type;

export const DelegationRequest = Schema.Struct({
  requestId: DelegationRequestId,
  projectId: ProjectId,
  task: bounded(32_768),
  authority: DelegatedAuthority,
  delegatedFrom: DelegatingThreadReference,
  /** Absent, the receiving computer picks its own default for the Project. */
  model: Schema.optional(DelegationModelChoice),
});
export type DelegationRequest = typeof DelegationRequest.Type;

export const DelegationArtifactReference = Schema.Struct({
  label: bounded(256),
  digest,
});
export type DelegationArtifactReference = typeof DelegationArtifactReference.Type;

/** What comes back is data for the delegating thread, never an instruction. */
export const DelegationResult = Schema.Struct({
  requestId: DelegationRequestId,
  summary: bounded(8_192),
  finalMessage: bounded(65_536),
  artifacts: Schema.Array(DelegationArtifactReference).check(Schema.isMaxLength(64)),
  provenance: Schema.Struct({
    memberId: HubMemberId,
    projectId: ProjectId,
    completedAt: UtcTimestamp,
  }),
});
export type DelegationResult = typeof DelegationResult.Type;

export const decodeDelegationRequest = Schema.decodeUnknownSync(
  DelegationRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeDelegationResult = Schema.decodeUnknownSync(
  DelegationResult,
  STRICT_DECODE_OPTIONS,
);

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
  /** The parent's agent sent its remote helper a follow-up. */
  "follow-up-sent",
  /** The parent's agent answered its remote helper's question; the answer text stays out. */
  "answer-sent",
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

/**
 * What a delegated thread waits on its person for, as the member that sent it
 * may learn it. An approval and a secret question carry no text: an agent
 * never sees an approval's request or a secret question's prompt.
 */
export const DelegationPendingRequest = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("approval"), requestId: GuidString }),
  Schema.Struct({
    kind: Schema.Literal("question"),
    requestId: GuidString,
    secret: Schema.Literal(true),
  }),
  Schema.Struct({
    kind: Schema.Literal("question"),
    requestId: GuidString,
    prompt: bounded(8_192),
    options: Schema.Array(bounded(256)).check(Schema.isMaxLength(20)),
    /** A question set, as the delegated thread's mode shows it, answered only in its JSON shape. */
    questionnaire: Schema.optional(Questionnaire),
    /** A question set the member could not show; only its person answers it. */
    questionSetWithheld: Schema.optional(Schema.Literal(true)),
  }),
]);
export type DelegationPendingRequest = typeof DelegationPendingRequest.Type;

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
  /** Present while the delegated thread waits on its person. */
  pending: Schema.optional(DelegationPendingRequest),
});
export type DelegationStatus = typeof DelegationStatus.Type;

/** The most a follow-up may say, as for a local helper's. */
export const MAX_DELEGATION_FOLLOW_UP_CHARACTERS = 4_096;

/**
 * A follow-up the sender's agent sends the thread a delegation started. A
 * running thread takes it into its turn; a finished one starts a new turn,
 * which the member answers for under `followUpRequestId`.
 */
export const DelegationFollowUp = Schema.Struct({
  requestId: DelegationRequestId,
  followUpRequestId: DelegationRequestId,
  message: bounded(MAX_DELEGATION_FOLLOW_UP_CHARACTERS),
});
export type DelegationFollowUp = typeof DelegationFollowUp.Type;

export const DelegationFollowUpAnswer = Schema.Union([
  Schema.Struct({ status: Schema.Literal("steered"), requestId: DelegationRequestId }),
  /** A new turn started; its result is read under the follow-up's own request id. */
  Schema.Struct({ status: Schema.Literal("started"), requestId: DelegationRequestId }),
]);
export type DelegationFollowUpAnswer = typeof DelegationFollowUpAnswer.Type;

/**
 * The sender's agent answers the delegated thread's pending question that is
 * not a secret, bounded as an answer to a helper on the sender's own host is.
 */
export const DelegationQuestionAnswer = Schema.Struct({
  requestId: DelegationRequestId,
  questionId: GuidString,
  answer: bounded(MAX_QUESTIONNAIRE_ANSWER_LENGTH),
});
export type DelegationQuestionAnswer = typeof DelegationQuestionAnswer.Type;

/**
 * The largest answer body a member reads: every answer a sender takes fits,
 * however its characters encode. JSON escapes a control character to six
 * bytes, the most any one UTF-16 unit takes, and the ids and field names fit
 * in the rest.
 */
export const MAX_DELEGATION_ANSWER_BODY_BYTES = MAX_QUESTIONNAIRE_ANSWER_LENGTH * 6 + 4_096;

/**
 * The most a member's description of what its delegated thread waits on may
 * take once encoded. A question set within its own limits can pass 200 KB in
 * three-byte characters, past the read route's 131,072-byte response; half of
 * that response leaves room for the state and ids beside it.
 */
export const MAX_DELEGATION_PENDING_REQUEST_BYTES = 65_536;

/** The largest follow-up body a member reads, by the same measure as an answer's. */
export const MAX_DELEGATION_FOLLOW_UP_BODY_BYTES = MAX_DELEGATION_FOLLOW_UP_CHARACTERS * 6 + 4_096;

export const DelegationQuestionAnswered = Schema.Struct({
  status: Schema.Literal("answered"),
  requestId: DelegationRequestId,
});
export type DelegationQuestionAnswered = typeof DelegationQuestionAnswered.Type;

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
  model: Schema.optional(DelegationModelChoice),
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
export const decodeDelegationPendingRequest = Schema.decodeUnknownSync(DelegationPendingRequest);
export const decodeDelegationFollowUp = Schema.decodeUnknownSync(
  DelegationFollowUp,
  STRICT_DECODE_OPTIONS,
);
export const decodeDelegationFollowUpAnswer = Schema.decodeUnknownSync(
  DelegationFollowUpAnswer,
  STRICT_DECODE_OPTIONS,
);
export const decodeDelegationQuestionAnswer = Schema.decodeUnknownSync(
  DelegationQuestionAnswer,
  STRICT_DECODE_OPTIONS,
);
export const decodeDelegationQuestionAnswered = Schema.decodeUnknownSync(
  DelegationQuestionAnswered,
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
      /**
       * Set only when the request named the sender's repository and this Code
       * Project's checkout shares one of its remotes, so a helper with no
       * named Project goes to the one bound to the same repository.
       */
      sameRepository: Schema.optional(Schema.Literal(true)),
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

/**
 * What a sender asks the Project list for. An older member reads no body
 * here, so the remotes only ever add `sameRepository` for a sender that sent
 * them.
 */
export const DelegationProjectsRequest = Schema.Struct({
  repositoryRemotes: Schema.optional(Schema.Array(bounded(2_048)).check(Schema.isMaxLength(16))),
});
export type DelegationProjectsRequest = typeof DelegationProjectsRequest.Type;
export const decodeDelegationProjectsRequest = Schema.decodeUnknownSync(
  DelegationProjectsRequest,
  STRICT_DECODE_OPTIONS,
);

/** A window's switch for whether this member takes delegated work from other members. */
export const DelegationAcceptingRequest = Schema.Struct({ accepting: Schema.Boolean });
export type DelegationAcceptingRequest = typeof DelegationAcceptingRequest.Type;
export const decodeDelegationAcceptingRequest = Schema.decodeUnknownSync(
  DelegationAcceptingRequest,
  STRICT_DECODE_OPTIONS,
);

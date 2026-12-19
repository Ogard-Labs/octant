import { Schema } from "effect";
import { decodeHostAnswer } from "./hostAnswer";
import { GuidString, NonNegativeInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { AuditActingPrincipal } from "./auditEvents";
import { AggregateId, UtcTimestamp } from "./events";
import { HubMemberId } from "./hubAndSpokes";
import { ProjectId } from "./projects";
import {
  MAX_SIBLING_THREAD_LIST_ROWS,
  RemoteSiblingThreadReference,
  SiblingThreadId,
  SiblingThreadRow,
  SiblingThreadState,
  SiblingThreadMemberMayDo,
} from "./siblingThreads";
import {
  MAX_THREAD_MENTION_TRANSCRIPT_ENTRIES,
  ThreadMentionTranscriptEntry,
} from "./threadMention";
import { WorkAccess } from "./workThreads";

/**
 * The asked host's journal record of one answered cross-computer thread read,
 * list, or state check. Records who asked, which action, the Project/thread
 * (when a single thread was asked), and the response size — never transcript
 * text or thread titles.
 */
export const HUB_THREADS_READ_AGGREGATE = "hub-threads-read";
export const HUB_THREADS_READ = "hub-and-spokes.threads-read@1" as const;

export const HubThreadsReadAction = Schema.Literals(["list", "read", "state", "capabilities"]);
export type HubThreadsReadAction = typeof HubThreadsReadAction.Type;

export const HubThreadsReadPayload = Schema.Struct({
  action: HubThreadsReadAction,
  actingPrincipal: AuditActingPrincipal,
  memberId: HubMemberId,
  projectId: Schema.optional(ProjectId),
  targetThreadId: Schema.optional(AggregateId),
  rowCount: Schema.optional(NonNegativeInt),
  returnedBytes: NonNegativeInt,
  occurredAt: UtcTimestamp,
});
export type HubThreadsReadPayload = typeof HubThreadsReadPayload.Type;

export const decodeHubThreadsReadPayload = Schema.decodeUnknownSync(
  HubThreadsReadPayload,
  STRICT_DECODE_OPTIONS,
);

/**
 * Closed status summary returned by `POST /api/computers/threads/state`, used
 * both by cross-host `octant_threads wait` and cross-host finish-wait polling.
 */
export const PeerThreadState = Schema.Literals(["working", "waiting", "idle", "done"]);
export type PeerThreadState = typeof PeerThreadState.Type;

export const PeerThreadsListRequest = Schema.Struct({});
export type PeerThreadsListRequest = typeof PeerThreadsListRequest.Type;

export const PeerThreadsListResponse = Schema.Struct({
  threads: Schema.Array(SiblingThreadRow).check(Schema.isMaxLength(MAX_SIBLING_THREAD_LIST_ROWS)),
  truncated: Schema.Boolean,
});
export type PeerThreadsListResponse = typeof PeerThreadsListResponse.Type;

export const MAX_PEER_THREAD_HELPER_REPLY_CHARS = 65_536;

export const PeerThreadReadRequest = Schema.Struct({
  threadId: SiblingThreadId,
  projectId: ProjectId,
  /**
   * True when collecting a delegated helper's reply: admits a settled/Done
   * non-archived thread started by the asking member and includes `latestReply`
   * up to {@link MAX_PEER_THREAD_HELPER_REPLY_CHARS} characters.
   */
  includeDoneForHelper: Schema.optional(Schema.Boolean),
  /**
   * When present with `includeDoneForHelper`, returns `latestReply` only if the
   * remote thread's latest completed turn still matches this identifier and no
   * newer turn is running.
   */
  expectedCompletedTurnId: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  ),
});
export type PeerThreadReadRequest = typeof PeerThreadReadRequest.Type;

const PeerThreadTitle = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(400));

export const PeerThreadReadResponse = Schema.Struct({
  reference: RemoteSiblingThreadReference,
  title: PeerThreadTitle,
  state: SiblingThreadState,
  transcript: Schema.Array(ThreadMentionTranscriptEntry).check(
    Schema.isMaxLength(MAX_THREAD_MENTION_TRANSCRIPT_ENTRIES),
  ),
  truncated: Schema.Boolean,
  latestReply: Schema.optional(
    Schema.String.check(Schema.isMaxLength(MAX_PEER_THREAD_HELPER_REPLY_CHARS)),
  ),
  latestReplyTruncated: Schema.optional(Schema.Boolean),
  latestReplyTurnId: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  ),
  latestReplyTurnMismatch: Schema.optional(Schema.Boolean),
});
export type PeerThreadReadResponse = typeof PeerThreadReadResponse.Type;

export const PeerThreadStateRequest = Schema.Struct({
  threadId: SiblingThreadId,
  projectId: ProjectId,
});
export type PeerThreadStateRequest = typeof PeerThreadStateRequest.Type;

export const PeerThreadStateResponse = Schema.Struct({
  state: PeerThreadState,
  lastCompletedTurnId: Schema.optional(GuidString),
  lastCompletedTurnAt: Schema.optional(UtcTimestamp),
  /** Authoritative timestamp when the thread was marked done/settled, when `state === "done"`. */
  doneAt: Schema.optional(UtcTimestamp),
});
export type PeerThreadStateResponse = typeof PeerThreadStateResponse.Type;

export const decodePeerThreadsListRequest = Schema.decodeUnknownSync(
  PeerThreadsListRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodePeerThreadsListResponse = decodeHostAnswer(PeerThreadsListResponse);
export const decodePeerThreadReadRequest = Schema.decodeUnknownSync(
  PeerThreadReadRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodePeerThreadReadResponse = decodeHostAnswer(PeerThreadReadResponse);
export const decodePeerThreadStateRequest = Schema.decodeUnknownSync(
  PeerThreadStateRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodePeerThreadStateResponse = decodeHostAnswer(PeerThreadStateResponse);

export const PeerCapabilityModelOption = Schema.Union([
  Schema.Struct({
    id: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
    label: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
    kind: Schema.Literal("selection"),
    values: Schema.Array(Schema.String.check(Schema.isMaxLength(256))).check(
      Schema.isMaxLength(64),
    ),
    defaultValue: Schema.optional(Schema.String.check(Schema.isMaxLength(256))),
  }),
  Schema.Struct({
    id: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
    label: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
    kind: Schema.Literal("boolean"),
    values: Schema.Array(Schema.Boolean).check(Schema.isMaxLength(4)),
    defaultValue: Schema.optional(Schema.Boolean),
  }),
]);
export type PeerCapabilityModelOption = typeof PeerCapabilityModelOption.Type;

export const PeerCapabilityModel = Schema.Struct({
  id: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  label: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  options: Schema.optional(Schema.Array(PeerCapabilityModelOption).check(Schema.isMaxLength(32))),
});
export type PeerCapabilityModel = typeof PeerCapabilityModel.Type;

export const PeerCapabilityTarget = Schema.Struct({
  providerInstanceId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  displayName: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  driverKind: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  modelIds: Schema.Array(Schema.String.check(Schema.isMaxLength(256))).check(
    Schema.isMaxLength(512),
  ),
  reasoningByModel: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Array(Schema.String.check(Schema.isMaxLength(64))).check(Schema.isMaxLength(32)),
    ),
  ),
  models: Schema.optional(Schema.Array(PeerCapabilityModel).check(Schema.isMaxLength(512))),
  omittedModels: Schema.optional(NonNegativeInt),
});
export type PeerCapabilityTarget = typeof PeerCapabilityTarget.Type;

export const PeerCapabilityUnavailableTarget = Schema.Struct({
  providerInstanceId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  displayName: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  driverKind: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  reason: Schema.Literals([
    "disabled",
    "not-ready",
    "tools-unsupported",
    "project-policy",
    "helper-runs-refused",
  ]),
  message: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512))),
});
export type PeerCapabilityUnavailableTarget = typeof PeerCapabilityUnavailableTarget.Type;

export const PeerThreadsCapabilitiesRequest = Schema.Struct({
  projectId: Schema.optional(ProjectId),
  search: Schema.optional(Schema.String.check(Schema.isMaxLength(128))),
  callerLevel: Schema.optional(WorkAccess),
});
export type PeerThreadsCapabilitiesRequest = typeof PeerThreadsCapabilitiesRequest.Type;

export const PeerThreadsCapabilitiesResponse = Schema.Struct({
  platform: Schema.Literals(["darwin", "linux", "win32", "other"]),
  load: Schema.Literals(["light", "busy", "heavy"]),
  ceiling: Schema.optional(WorkAccess),
  projects: Schema.Array(
    Schema.Struct({
      projectId: ProjectId,
      name: PeerThreadTitle,
      mode: Schema.Literals(["work", "code"]),
    }),
  ).check(Schema.isMaxLength(256)),
  targets: Schema.Array(PeerCapabilityTarget).check(Schema.isMaxLength(256)),
  unavailableTargets: Schema.Array(PeerCapabilityUnavailableTarget).check(Schema.isMaxLength(256)),
});
export type PeerThreadsCapabilitiesResponse = typeof PeerThreadsCapabilitiesResponse.Type;

export const decodePeerThreadsCapabilitiesRequest = Schema.decodeUnknownSync(
  PeerThreadsCapabilitiesRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodePeerThreadsCapabilitiesResponse = decodeHostAnswer(
  PeerThreadsCapabilitiesResponse,
);

/**
 * The largest act request a member accepts: room for a message of 120,000
 * characters in any script, at up to four bytes each, plus the request's
 * other fields.
 */
export const MAX_PEER_THREAD_ACT_BODY_BYTES = 512 * 1024;

/**
 * The thread actions an agent on one computer may take on a thread on
 * another: every action it has on its own computer, except those that name
 * the caller's own files or own thread (`attach`, `transfer`, the worktree
 * reads, `board`, `start`, `move-to-worktree`).
 */
export const PEER_THREAD_ACT_OPERATIONS = [
  "launch",
  "send",
  "interrupt",
  "organize",
  "update",
  "configure",
  "queue",
  "pending-requests",
] as const;
export const PeerThreadActOperation = Schema.Literals(PEER_THREAD_ACT_OPERATIONS);
export type PeerThreadActOperation = typeof PeerThreadActOperation.Type;

/**
 * `POST /api/computers/threads/act`: one thread action from an agent on the
 * sending computer. `fields` are the tool call's own fields for the operation,
 * without the remote reference; `threadId` names the target for every
 * operation but `launch`. `callerLevel` is the calling turn's level, which the
 * receiving computer lowers to its grant and never raises.
 */
export const PeerThreadActRequest = Schema.Struct({
  /** A coordinator launch must still reach the selected kind of Project. */
  workerMode: Schema.optional(Schema.Literals(["work", "code"])),
  operation: PeerThreadActOperation,
  projectId: ProjectId,
  threadId: Schema.optional(SiblingThreadId),
  callerThreadId: SiblingThreadId,
  callerLevel: WorkAccess,
  fields: Schema.Record(Schema.String, Schema.Unknown),
});
export type PeerThreadActRequest = typeof PeerThreadActRequest.Type;

/** What the receiving computer's own action port answered, launches with references the sender can use. */
export const PeerThreadActResponse = Schema.Struct({
  result: Schema.Unknown,
  isError: Schema.Boolean,
});
export type PeerThreadActResponse = typeof PeerThreadActResponse.Type;

/**
 * `POST /api/computers/threads/grant`: what the asking member's agents may do
 * on the answering computer, under the grant it gives the asker. `readThreads`
 * and `threadActions` are absent when off. `threadActions.level` is the level
 * below Full access, and `fullAccess` the Projects where it is Full access;
 * `providerProfiles` names the agent profiles a helper there may run, absent
 * when the grant gives no helpers. Project ids are the answering computer's.
 */
export const PeerThreadsGrantResponse = SiblingThreadMemberMayDo;
export type PeerThreadsGrantResponse = typeof PeerThreadsGrantResponse.Type;
export const decodePeerThreadsGrantResponse = decodeHostAnswer(PeerThreadsGrantResponse);

export const decodePeerThreadActRequest = Schema.decodeUnknownSync(
  PeerThreadActRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodePeerThreadActResponse = decodeHostAnswer(PeerThreadActResponse);

/**
 * The receiving computer's record of one thread action another member's agent
 * asked for: who, which action, which Project and thread, and how it ended.
 * Never the message, title or any other text. A launch records whether the
 * thread it started is limited to that member (`fenced`), which is how later
 * actions below Full access are held to threads that member started. Its
 * aggregate is the target thread, so a thread's own record answers that.
 */
export const HUB_THREAD_ACTION_AGGREGATE = "hub-thread-action";
export const HUB_THREAD_ACTION = "hub-and-spokes.thread-action@1" as const;

export const HubThreadActionPayload = Schema.Struct({
  action: PeerThreadActOperation,
  actingPrincipal: AuditActingPrincipal,
  memberId: HubMemberId,
  projectId: ProjectId,
  targetThreadId: Schema.optional(AggregateId),
  outcome: Schema.Literals(["done", "refused", "failed"]),
  fenced: Schema.optional(Schema.Boolean),
  occurredAt: UtcTimestamp,
});
export type HubThreadActionPayload = typeof HubThreadActionPayload.Type;
export const decodeHubThreadActionPayload = Schema.decodeUnknownSync(
  HubThreadActionPayload,
  STRICT_DECODE_OPTIONS,
);

/**
 * The sending computer's record, on the calling thread, of one thread action
 * it asked another member for and how that member answered. Never the text.
 */
export const THREAD_MEMBER_ACTIONS_AGGREGATE = "thread-member-actions";
export const THREAD_MEMBER_ACTION_SENT = "thread.member-action-sent@1" as const;

export const ThreadMemberActionSentPayload = Schema.Struct({
  memberId: HubMemberId,
  projectId: ProjectId,
  targetThreadId: Schema.optional(AggregateId),
  action: Schema.Literals([...PEER_THREAD_ACT_OPERATIONS, "worker-state", "helper-state"]),
  outcome: Schema.Literals(["done", "refused", "unreachable", "unsupported", "failed", "pending"]),
  worker: Schema.optional(
    Schema.Struct({
      assignmentId: GuidString,
      state: Schema.Literals([
        "unconfirmed",
        "created",
        "working",
        "waiting-for-person",
        "idle",
        "done",
        "unavailable",
      ]),
    }),
  ),
  helper: Schema.optional(
    Schema.Struct({
      runId: GuidString,
      role: Schema.Literals(["research", "implementation", "review", "custom"]),
      state: Schema.Literals([
        "unconfirmed",
        "working",
        "waiting-for-person",
        "completed",
        "cancelled",
        "failed",
      ]),
      generation: Schema.optional(NonNegativeInt),
      providerInstanceId: Schema.optional(
        Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
      ),
      modelId: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256))),
      reasoning: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64))),
      compareGroup: Schema.optional(
        Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64)),
      ),
      priorCompletedTurnId: Schema.optional(
        Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
      ),
      completedTurnId: Schema.optional(
        Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
      ),
    }),
  ),
  occurredAt: UtcTimestamp,
});
export type ThreadMemberActionSentPayload = typeof ThreadMemberActionSentPayload.Type;
export const decodeThreadMemberActionSentPayload = Schema.decodeUnknownSync(
  ThreadMemberActionSentPayload,
  STRICT_DECODE_OPTIONS,
);

/**
 * A change to what members' agents may do on this computer: the hub's own
 * switch for its members, or one member's Start and steer threads Projects or
 * level here. It is kept with the hub membership changes, under its own name.
 */
export const HUB_THREAD_ACTIONS_GRANT_CHANGED =
  "hub-and-spokes.thread-actions-grant-changed@1" as const;

export const HubThreadActionsGrantChange = Schema.Literals([
  "accept-thread-actions-changed",
  "peer-thread-actions-changed",
  "peer-grant-level-changed",
]);
export type HubThreadActionsGrantChange = typeof HubThreadActionsGrantChange.Type;

export const HubThreadActionsGrantChangedPayload = Schema.Struct({
  change: HubThreadActionsGrantChange,
  actingPrincipal: AuditActingPrincipal,
  memberId: Schema.optional(HubMemberId),
});
export type HubThreadActionsGrantChangedPayload = typeof HubThreadActionsGrantChangedPayload.Type;
export const decodeHubThreadActionsGrantChangedPayload = Schema.decodeUnknownSync(
  HubThreadActionsGrantChangedPayload,
  STRICT_DECODE_OPTIONS,
);

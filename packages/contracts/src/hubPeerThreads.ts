import { Schema } from "effect";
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
} from "./siblingThreads";
import {
  MAX_THREAD_MENTION_TRANSCRIPT_ENTRIES,
  ThreadMentionTranscriptEntry,
} from "./threadMention";

/**
 * The asked host's journal record of one answered cross-computer thread read,
 * list, or state check. Records who asked, which action, the Project/thread
 * (when a single thread was asked), and the response size — never transcript
 * text or thread titles.
 */
export const HUB_THREADS_READ_AGGREGATE = "hub-threads-read";
export const HUB_THREADS_READ = "hub-and-spokes.threads-read@1" as const;

export const HubThreadsReadAction = Schema.Literals(["list", "read", "state"]);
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
 * Closed status summary returned by `POST /api/hub/peer/threads/state`, used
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

export const PeerThreadReadRequest = Schema.Struct({
  threadId: SiblingThreadId,
  projectId: ProjectId,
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
export const decodePeerThreadsListResponse = Schema.decodeUnknownSync(
  PeerThreadsListResponse,
  STRICT_DECODE_OPTIONS,
);
export const decodePeerThreadReadRequest = Schema.decodeUnknownSync(
  PeerThreadReadRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodePeerThreadReadResponse = Schema.decodeUnknownSync(
  PeerThreadReadResponse,
  STRICT_DECODE_OPTIONS,
);
export const decodePeerThreadStateRequest = Schema.decodeUnknownSync(
  PeerThreadStateRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodePeerThreadStateResponse = Schema.decodeUnknownSync(
  PeerThreadStateResponse,
  STRICT_DECODE_OPTIONS,
);

import { ThreadRoute } from "./threadRoute";
import { Schema } from "effect";
import { ThreadLinkedPullRequest, ThreadReviewState } from "./codeOperations";
import { UtcTimestamp, GlobalSequence } from "./events";
import { NonEmptyTrimmedString, NonNegativeInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ThreadBoardPullRequestSummaries } from "./threadBoardPullRequests";
import { ThreadReadStateFields } from "./threadReadPositions";
import { CoordinatorProgressFields, ThreadTurnProgressFields } from "./threadLiveTurn";
import {
  ThreadActivityFields,
  ThreadLimitedFields,
  ThreadRestFields,
  ThreadTurnFailedFields,
} from "./threadRest";

export const THREAD_LIST_PATH = "/api/thread-list";

/** The newest settled threads every current answer holds, however old they are. */
export const THREAD_LIST_SETTLED_NEWEST = 300;
/** Every thread settled this recently is also held, so a busy day is never cut. */
export const THREAD_LIST_SETTLED_RECENT_MS = 48 * 60 * 60 * 1_000;
/** One older settled or archived page. */
export const THREAD_LIST_PAGE_SIZE = 300;
/** A computer holding more current rows answers the newest and says it was cut. */
export const MAX_THREAD_LIST_ROWS = 20_000;

/**
 * Which part of a computer's threads an answer holds: `current` is every
 * active and snoozed thread plus the newest settled ones; `settled` and
 * `archived` page the rest on request.
 */
export const ThreadListShelf = Schema.Literals(["current", "settled", "archived"]);
export type ThreadListShelf = typeof ThreadListShelf.Type;

/** Opaque to a client: only the host decodes where a page resumes. */
export const ThreadListCursor = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(400),
  Schema.isPattern(/^[A-Za-z0-9_-]+$/),
);
export type ThreadListCursor = typeof ThreadListCursor.Type;

export const ThreadListRow = Schema.Struct({
  mode: ThreadRoute,
  threadId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  title: Schema.String,
  lifecycle: Schema.Literals(["active", "archived"]),
  updatedAt: UtcTimestamp,
  version: NonNegativeInt,
  providerInstanceId: Schema.optional(Schema.String),
  projectId: Schema.optional(Schema.String),
  /** A Chat the phone can only read. Absent on ordinary threads and older hosts. */
  toolsOff: Schema.optional(Schema.Literal(true)),
  ...ThreadRestFields,
  /** A manual mark on an older folder or checkout thread that still needs Reopen. */
  legacyDone: Schema.optional(Schema.Literal(true)),
  ...ThreadActivityFields,
  pinned: Schema.optional(Schema.Literal(true)),
  coordinator: Schema.optional(Schema.Literal(true)),
  coordinatorThreadId: Schema.optional(Schema.String),
  /** The coordinator a person put this thread under. Absent on a worker. */
  directorThreadId: Schema.optional(Schema.String),
  executing: Schema.optional(Schema.Literal(true)),
  awaitingInput: Schema.optional(Schema.Literal(true)),
  awaitingKind: Schema.optional(Schema.Literals(["approval", "user-input"])),
  ...ThreadTurnProgressFields,
  ...CoordinatorProgressFields,
  lastSequence: Schema.optional(GlobalSequence),
  /**
   * A checkout or folder thread's last turn, which its record's `updatedAt` does not
   * follow; a reader ages and orders the row by the later of the two. Absent
   * for a thread that never ran a turn, for Chat, and from an older host.
   */
  lastTurnAt: Schema.optional(UtcTimestamp),
  waitingSince: Schema.optional(UtcTimestamp),
  ...ThreadLimitedFields,
  ...ThreadTurnFailedFields,
  /**
   * Present only for the host's own person (a local window or a device they
   * paired); absent from an older host, and for a guest. 0 means the host has
   * no position for the thread.
   */
  ...ThreadReadStateFields,
  /** Checkout threads of the current shelf only. */
  reviewState: Schema.optional(ThreadReviewState.fields.state),
  branch: Schema.optional(Schema.String),
  pullRequestSummaries: Schema.optional(ThreadBoardPullRequestSummaries),
  linkedPullRequest: Schema.optional(ThreadLinkedPullRequest),
});
export type ThreadListRow = typeof ThreadListRow.Type;

export const ThreadListPage = Schema.Struct({
  version: Schema.Literal(1),
  shelf: ThreadListShelf,
  rows: Schema.Array(ThreadListRow).check(Schema.isMaxLength(MAX_THREAD_LIST_ROWS)),
  /** The settled threads the current shelf holds back, and where they resume. */
  olderSettled: Schema.optional(Schema.Struct({ count: NonNegativeInt, before: ThreadListCursor })),
  /** More of this settled or archived shelf follows from this cursor. */
  next: Schema.optional(Schema.Struct({ before: ThreadListCursor })),
  /** The computer held more current rows than one answer carries. */
  truncated: Schema.optional(Schema.Literal(true)),
});
export type ThreadListPage = typeof ThreadListPage.Type;

export const ThreadListFailure = Schema.Struct({
  code: Schema.Literals(["invalid", "unauthorized", "unavailable"]),
  message: NonEmptyTrimmedString,
});
export type ThreadListFailure = typeof ThreadListFailure.Type;

export const decodeThreadListPage = Schema.decodeUnknownSync(ThreadListPage, STRICT_DECODE_OPTIONS);
export const decodeThreadListFailure = Schema.decodeUnknownSync(
  ThreadListFailure,
  STRICT_DECODE_OPTIONS,
);

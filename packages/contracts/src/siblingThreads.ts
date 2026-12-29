import { FolderBoundRoute } from "./threadRoute";
import { THREAD_ROUTE } from "./threadProtocol";
import { Schema } from "effect";
import { NonNegativeInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { AggregateId, CorrelationId, UtcTimestamp } from "./events";
import { ActiveWorkIssue, ActiveWorkPullRequest, MAX_ACTIVE_WORK_LINKS } from "./activeWork";
import { HubMemberId } from "./hubAndSpokes";
import { ProjectId } from "./projects";
import {
  DEFAULT_SIBLING_THREAD_READS_PER_TURN,
  DEFAULT_SIBLING_THREAD_WAIT_LIMIT_SECONDS,
  DEFAULT_SIBLING_THREAD_WAITS_PER_TURN,
  MAX_SIBLING_THREAD_WAIT_LIMIT_SECONDS_SETTING,
} from "./octantLimits";
import { ThreadBoardDerivation } from "./threadBoard";
import {
  MAX_THREAD_MENTION_TRANSCRIPT_ENTRIES,
  ThreadMentionTranscriptEntry,
} from "./threadMention";

/**
 * The threads tool: a folder or checkout turn's view of the other open threads of
 * its own Project, and in Code its messaging channel and the planner's board.
 * `list` names the threads, `read` returns the bounded window a `#thread`
 * mention resolves, `wait` blocks until one stops working, `send` leaves one a
 * message its next turn reads as data, `acknowledge` and `receipts` report on
 * delivered and sent messages, and `board` reads the Project board for its
 * designated planner. No operation creates, steers, completes, archives, or
 * stops a thread; the host decides the reachable set from the caller's own
 * thread on every call, and the model supplies no Project, path, or window.
 */
export const SIBLING_THREADS_TOOL_NAME = "octant_threads";

/**
 * What a turn may ask of the threads tool. A turn is offered only the
 * operations its mode, access posture, profile, and planner designation allow,
 * and the enum it sees lists only those.
 */
export const ThreadsToolOperation = Schema.Literals([
  "help",
  "list",
  "read",
  "wait",
  "capabilities",
  "search",
  "send",
  "acknowledge",
  "receipts",
  "board",
  "start",
  "escalate",
  "launch",
  "interrupt",
  "organize",
  "update",
  "configure",
  "transfer",
  "queue",
  "pending-requests",
  "attach",
  "worktree-status",
  "worktree-list",
  "move",
  "move-to-worktree",
]);
export type ThreadsToolOperation = typeof ThreadsToolOperation.Type;

/** The read-only operations that journal or bound per turn. */
export const SiblingThreadAction = Schema.Literals(["list", "read", "wait"]);
export type SiblingThreadAction = typeof SiblingThreadAction.Type;

/**
 * The profile allowlist entries for the threads tool's operation groups. A
 * non-empty allowlist names `octant_threads` for `list`, `read`, and `wait`,
 * `octant_threads.send` for `send`, `acknowledge`, and `receipts`, and
 * `octant_threads.board` for the planner's `board`; an empty allowlist permits
 * all of them. They are separate entries because messaging and the board were
 * separate tools a profile could leave out, and folding them into one tool
 * must not hand an existing allowlist an operation it did not name.
 */
export const THREADS_TOOL_SEND_ALLOWLIST_ENTRY = "octant_threads.send";
export const THREADS_TOOL_BOARD_ALLOWLIST_ENTRY = "octant_threads.board";

/**
 * What a sibling is doing, as a closed set: a turn running, a turn stopped on
 * a question, approval, or limit only a person can clear, or nothing running.
 * `wait` returns only this, so it carries no text another thread wrote.
 */
export const SiblingThreadState = Schema.Literals(["working", "waiting-for-person", "idle"]);
export type SiblingThreadState = typeof SiblingThreadState.Type;

/** A folder or checkout thread the threads tool names; a Project holds threads of one mode. */
export const SiblingThreadId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("SiblingThreadId"),
);
export type SiblingThreadId = typeof SiblingThreadId.Type;

const uuidPattern = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

/**
 * How every operation names a thread: `<thread id>@<project id>`, as `list`
 * hands it back. It names the thread, so a stale reference can never resolve
 * to a different one, and the Project the thread was listed in, so the same
 * text cannot be read as a thread of another Project and a thread that has
 * left that Project refuses. It grants nothing: the host re-decides the
 * reachable set on every call, and a well-formed reference to a thread outside
 * it refuses exactly as a malformed one does.
 */
export const SiblingThreadReference = Schema.String.pipe(
  Schema.check(Schema.isPattern(new RegExp(`^${uuidPattern}@${uuidPattern}$`))),
  Schema.brand("SiblingThreadReference"),
);
export type SiblingThreadReference = typeof SiblingThreadReference.Type;

/**
 * How a read or wait names a thread on another hub member:
 * `<thread id>@<project id>@<member id>`, as a remote `list` hands it back.
 */
export const RemoteSiblingThreadReference = Schema.String.pipe(
  Schema.check(Schema.isPattern(new RegExp(`^${uuidPattern}@${uuidPattern}@${uuidPattern}$`))),
  Schema.brand("RemoteSiblingThreadReference"),
);
export type RemoteSiblingThreadReference = typeof RemoteSiblingThreadReference.Type;

/** Either a local `<thread>@<project>` or remote `<thread>@<project>@<member>` reference. */
export const AnySiblingThreadReference = Schema.Union([
  SiblingThreadReference,
  RemoteSiblingThreadReference,
]);
export type AnySiblingThreadReference = typeof AnySiblingThreadReference.Type;

/** What kind of open folder or checkout thread a `list` row names. Child runs are never listed. */
export const SiblingThreadKind = Schema.Literals([
  "thread",
  "coordinator",
  "worker",
  "routine-run",
]);
export type SiblingThreadKind = typeof SiblingThreadKind.Type;

/** Rows one `list` returns, most recently changed first. */
export const MAX_SIBLING_THREAD_LIST_ROWS = 32;
/** Default `read` calls one turn may make under Strict before the tool refuses `rate-limited`. */
export const MAX_SIBLING_THREAD_READS_PER_TURN = DEFAULT_SIBLING_THREAD_READS_PER_TURN;
/** Default `wait` calls one turn may make under Strict before the tool refuses `rate-limited`. */
export const MAX_SIBLING_THREAD_WAITS_PER_TURN = DEFAULT_SIBLING_THREAD_WAITS_PER_TURN;
/** How long `wait` blocks when the caller names no timeout; the child-run `wait` default. */
export const DEFAULT_SIBLING_THREAD_WAIT_MS = 30_000;
/** What the person's wait limit is until they change it; the same default a child-run `wait` has. */
export const DEFAULT_SIBLING_THREAD_WAIT_LIMIT_MS =
  DEFAULT_SIBLING_THREAD_WAIT_LIMIT_SECONDS * 1_000;
/**
 * The most the wait limit setting allows. The input schema accepts up to here
 * so the person's current limit, not the schema, decides what a call gets.
 */
export const MAX_SIBLING_THREAD_WAIT_MS = MAX_SIBLING_THREAD_WAIT_LIMIT_SECONDS_SETTING * 1_000;

const SiblingThreadTitle = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(400));

export const SiblingThreadsToolInput = Schema.Union([
  Schema.Struct({
    operation: Schema.Literal("list"),
    member: Schema.optional(Schema.String.check(Schema.isMaxLength(128))),
  }),
  Schema.Struct({
    operation: Schema.Literal("read"),
    reference: Schema.String.check(Schema.isMaxLength(128)),
  }),
  Schema.Struct({
    operation: Schema.Literal("wait"),
    reference: Schema.String.check(Schema.isMaxLength(128)),
    timeoutMs: Schema.optional(
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX_SIBLING_THREAD_WAIT_MS })),
    ),
  }),
]);
export type SiblingThreadsToolInput = typeof SiblingThreadsToolInput.Type;

/**
 * Why a call was refused. `unauthorized` covers every reference outside the
 * readable set in one sentence, including reference text that does not parse
 * as `<thread id>@<project id>`; `rate-limited` is a spent per-turn bound;
 * `unavailable` is a call the host could not complete (mark as outside
 * content, journal, or read its own facts for), so it returned nothing;
 * `policy` is a call whose input fails
 * `SiblingThreadsToolInput` (an unknown operation, an extra field, a timeout out
 * of range, a reference over 128 characters), a cancelled turn, a profile
 * that does not permit the tool, or a caller that is not an open thread the
 * host knows. No `policy` case depends on another thread, so it confirms nothing
 * about one.
 */
export const SiblingThreadRefuseReason = Schema.Literals([
  "unauthorized",
  "rate-limited",
  "unavailable",
  "policy",
]);
export type SiblingThreadRefuseReason = typeof SiblingThreadRefuseReason.Type;

const MayDoProjects = Schema.Union([
  Schema.Literal("all"),
  Schema.Array(ProjectId).check(Schema.isMaxLength(1_024)),
]);

/**
 * What a caller's agents may do on another computer, as that computer's
 * grant to this one says: Read threads with its depth, Start and steer
 * threads with its Projects and level (`fullAccess` names the Projects where
 * it is Full access), and the provider profiles a helper there may run. Each
 * is absent when off. Project ids are that computer's.
 */
export const SiblingThreadMemberMayDo = Schema.Struct({
  /** Only Projects where a coordinator can both start a worker and read its reply. */
  workerProjects: Schema.optional(
    Schema.Struct({
      platform: Schema.Literals(["darwin", "linux", "win32", "other"]),
      load: Schema.Literals(["light", "busy", "heavy"]),
      projects: Schema.Array(
        Schema.Struct({
          projectId: ProjectId,
          name: SiblingThreadTitle,
          mode: FolderBoundRoute,
        }),
      ).check(Schema.isMaxLength(256)),
      truncated: Schema.optional(Schema.Literal(true)),
    }),
  ),
  readThreads: Schema.optional(
    Schema.Struct({
      projects: MayDoProjects,
      depth: Schema.Literals(["status", "status-and-text"]),
    }),
  ),
  threadActions: Schema.optional(
    Schema.Struct({
      projects: MayDoProjects,
      level: Schema.Literals(["plan", "ask-first", "auto-accept-edits", "auto", "full-access"]),
      fullAccess: Schema.optional(MayDoProjects),
    }),
  ),
  providerProfiles: Schema.optional(
    Schema.Struct({
      allowDefault: Schema.Boolean,
      profileIds: Schema.Array(Schema.String.check(Schema.isMaxLength(128))).check(
        Schema.isMaxLength(256),
      ),
    }),
  ),
});
export type SiblingThreadMemberMayDo = typeof SiblingThreadMemberMayDo.Type;

/** A connected hub member a caller may pass to `list` with `member`. */
export const SiblingThreadMemberSummary = Schema.Struct({
  memberId: HubMemberId,
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  /** Whether that computer answered just now; one that did not stays listed, and nothing is queued for it. */
  reachable: Schema.Boolean,
  /** What this computer's agents may do there; absent when it did not say. */
  mayDo: Schema.optional(SiblingThreadMemberMayDo),
});
export type SiblingThreadMemberSummary = typeof SiblingThreadMemberSummary.Type;

/**
 * One open folder or checkout thread returned by `list`. The optional facts come
 * from the host's shared `activeWorkRow` builder; linked pull requests and
 * issues carry identifiers alone, never titles (which outsiders write).
 */
export const SiblingThreadRow = Schema.Struct({
  reference: AnySiblingThreadReference,
  title: SiblingThreadTitle,
  state: SiblingThreadState,
  stateChangedAt: UtcTimestamp,
  /** Authoritative thread mode when the peer reports it; avoids misclassifying plain-folder checkout threads. */
  mode: Schema.optional(Schema.Literals([THREAD_ROUTE.checkout, THREAD_ROUTE.folder])),
  /** True when the thread has at least one completed turn; distinguishes idle new threads from finished ones. */
  hasCompletedTurn: Schema.optional(Schema.Boolean),
  kind: Schema.optional(SiblingThreadKind),
  projectTitle: Schema.optional(SiblingThreadTitle),
  board: Schema.optional(ThreadBoardDerivation),
  repository: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200))),
  branch: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255))),
  ownWorktree: Schema.optional(Schema.Literal(true)),
  pullRequests: Schema.optional(
    Schema.Array(ActiveWorkPullRequest).check(Schema.isMaxLength(MAX_ACTIVE_WORK_LINKS)),
  ),
  issues: Schema.optional(
    Schema.Array(ActiveWorkIssue).check(Schema.isMaxLength(MAX_ACTIVE_WORK_LINKS)),
  ),
});
export type SiblingThreadRow = typeof SiblingThreadRow.Type;

export const SiblingThreadsToolResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("listed"),
    threads: Schema.Array(SiblingThreadRow).check(Schema.isMaxLength(MAX_SIBLING_THREAD_LIST_ROWS)),
    truncated: Schema.Boolean,
    /** Present on a remote `list` when that computer could not be reached; nothing is cached. */
    unreachable: Schema.optional(Schema.Literal(true)),
    /** Other hub members in this host's roster when the turn may ask them. */
    members: Schema.optional(
      Schema.Array(SiblingThreadMemberSummary).check(Schema.isMaxLength(256)),
    ),
  }),
  Schema.Struct({
    status: Schema.Literal("read"),
    reference: AnySiblingThreadReference,
    title: SiblingThreadTitle,
    state: SiblingThreadState,
    transcript: Schema.Array(ThreadMentionTranscriptEntry).check(
      Schema.isMaxLength(MAX_THREAD_MENTION_TRANSCRIPT_ENTRIES),
    ),
    truncated: Schema.Boolean,
  }),
  Schema.Struct({
    status: Schema.Literal("waited"),
    reference: AnySiblingThreadReference,
    state: SiblingThreadState,
    /** Set when the wait ended because the person wrote to the waiting thread. */
    endedBy: Schema.optional(Schema.Literal("person-message")),
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: SiblingThreadRefuseReason,
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
]);
export type SiblingThreadsToolResult = typeof SiblingThreadsToolResult.Type;

/**
 * The journal record of one answered `read` or `wait`, on the reader's own
 * stream: the `sibling-thread-observation` aggregate keyed by the reader's
 * thread id. It names the reader, the target, the action, and how many bytes
 * the answer carried, never the text, so a person can see what a thread looked
 * at without the journal holding another conversation. `threadId` is the
 * reader, so purging the reader takes its records with it. `list` is not
 * journaled: it reads no transcript, and its taint mark is its record.
 *
 * Local reads and waits keep `thread.sibling-observed@1` strictly unchanged;
 * remote reads and waits on another hub member journal `thread.sibling-observed@2`
 * with `targetMemberId`.
 */
export const SIBLING_THREAD_OBSERVATION_AGGREGATE = "sibling-thread-observation";
export const SIBLING_THREAD_EVENT_NAMES = {
  observed: "thread.sibling-observed@1",
  observedRemote: "thread.sibling-observed@2",
} as const;

export const SiblingThreadObserved = Schema.Struct({
  kind: Schema.Literal("sibling-observed"),
  threadId: AggregateId,
  targetThreadId: AggregateId,
  action: Schema.Literals(["read", "wait"]),
  correlationId: CorrelationId,
  returnedBytes: NonNegativeInt,
  occurredAt: UtcTimestamp,
});
export type SiblingThreadObserved = typeof SiblingThreadObserved.Type;

export const SiblingThreadObservedRemote = Schema.Struct({
  kind: Schema.Literal("sibling-observed"),
  threadId: AggregateId,
  targetThreadId: AggregateId,
  targetMemberId: HubMemberId,
  action: Schema.Literals(["read", "wait"]),
  correlationId: CorrelationId,
  returnedBytes: NonNegativeInt,
  occurredAt: UtcTimestamp,
});
export type SiblingThreadObservedRemote = typeof SiblingThreadObservedRemote.Type;

export const decodeSiblingThreadObserved = Schema.decodeUnknownSync(
  SiblingThreadObserved,
  STRICT_DECODE_OPTIONS,
);
export const decodeSiblingThreadObservedRemote = Schema.decodeUnknownSync(
  SiblingThreadObservedRemote,
  STRICT_DECODE_OPTIONS,
);
export const decodeSiblingThreadId = Schema.decodeUnknownSync(
  SiblingThreadId,
  STRICT_DECODE_OPTIONS,
);
export const decodeSiblingThreadReference = Schema.decodeUnknownSync(
  SiblingThreadReference,
  STRICT_DECODE_OPTIONS,
);
export const decodeRemoteSiblingThreadReference = Schema.decodeUnknownSync(
  RemoteSiblingThreadReference,
  STRICT_DECODE_OPTIONS,
);
export const decodeAnySiblingThreadReference = Schema.decodeUnknownSync(
  AnySiblingThreadReference,
  STRICT_DECODE_OPTIONS,
);
export const decodeSiblingThreadsToolInput = Schema.decodeUnknownSync(
  SiblingThreadsToolInput,
  STRICT_DECODE_OPTIONS,
);
export const decodeSiblingThreadsToolResult = Schema.decodeUnknownSync(
  SiblingThreadsToolResult,
  STRICT_DECODE_OPTIONS,
);

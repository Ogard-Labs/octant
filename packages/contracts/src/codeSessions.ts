import { Schema } from "effect";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { CodeThreadId } from "./code";
import { CodeNativeSessionId } from "./codeOperations";
import { UtcTimestamp } from "./events";
import { ImportedSessionHistory } from "./importedSessionHistory";
import { ProjectId } from "./projects";
import { ProviderInstanceId } from "./providers";

/**
 * Why the host opened a turn the runtime started by itself in a thread's kept
 * session. It is recorded as the turn's prompt and never sent to the runtime,
 * which is already running that turn.
 */
export const RUNTIME_STARTED_TURN_PROMPT =
  "The agent started this turn by itself after background work it was running reported.";

/**
 * What the host sends, as itself, to start the turn after the person approved
 * a plan. Fixed text: it tells the agent to go on and records in the thread
 * why a turn nobody typed exists. A Code and a Work thread send the same one.
 */
export const PLAN_APPROVED_TURN_PROMPT =
  "Octant started this turn: the person approved your plan and the thread has left Plan. Carry the plan out now.";

/** One background task a thread's kept session still runs. */
export const CodeLiveTask = Schema.Struct({
  taskId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  description: Schema.optional(Schema.String.check(Schema.isMaxLength(512))),
  startedAt: Schema.optional(UtcTimestamp),
  /** True only where the driver reports it can stop this task alone. */
  stoppable: Schema.optional(Schema.Boolean),
});
export type CodeLiveTask = typeof CodeLiveTask.Type;

/**
 * The background tasks a Code thread's provider session still runs after the
 * turn that started them completed. Empty when no session is kept. Not
 * journaled: the tasks are processes on this host, and a restart ends them.
 */
export const CodeLiveTasks = Schema.Struct({
  threadId: CodeThreadId,
  tasks: Schema.Array(CodeLiveTask).check(Schema.isMaxLength(64)),
  /** A turn holds the session now: the person's, or one the runtime started. */
  turnRunning: Schema.Boolean,
});
export type CodeLiveTasks = typeof CodeLiveTasks.Type;

/** The person stops a thread's live tasks, and the session that runs them. */
export const StopCodeLiveTasks = Schema.Struct({
  kind: Schema.Literal("stop-code-live-tasks"),
  threadId: CodeThreadId,
});
export type StopCodeLiveTasks = typeof StopCodeLiveTasks.Type;
export const decodeStopCodeLiveTasks = Schema.decodeUnknownSync(
  StopCodeLiveTasks,
  STRICT_DECODE_OPTIONS,
);

export const StopCodeLiveTasksResult = Schema.Struct({
  kind: Schema.Literal("code-live-tasks-stopped"),
  /** Whether a kept session was running; false when there was nothing to stop. */
  stopped: Schema.Boolean,
});
export type StopCodeLiveTasksResult = typeof StopCodeLiveTasksResult.Type;

/**
 * A session the thread's provider keeps for the same account and folder,
 * begun outside Octant, that the person may continue in this thread. Its
 * title is the runtime's own (a name the person gave it, or its summary).
 * Adopting it into the open thread shows it only; importing it makes it the
 * new thread's title.
 */
export const CodeNativeSession = Schema.Struct({
  nativeSessionId: CodeNativeSessionId,
  title: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  /** When the runtime last wrote the session, in milliseconds since the epoch. */
  lastModified: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)),
  gitBranch: Schema.optional(Schema.String.check(Schema.isMaxLength(256))),
  /** The session's size on disk in bytes, when its provider's list reports it. */
  sizeBytes: Schema.optional(Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))),
  /**
   * Branch (or detached HEAD label) of the user-created linked Git worktree
   * this session ran in when discovered outside the Project's main folder.
   * Absent for sessions in the Project's own folder.
   */
  worktreeBranch: Schema.optional(Schema.String.check(Schema.isMaxLength(256))),
});
export type CodeNativeSession = typeof CodeNativeSession.Type;

/**
 * What a Code thread offers of its provider's own sessions. `adopted` names
 * the session the thread continues, when it was started from one, with the
 * earlier conversation its adoption imported; `sessions`
 * lists those it may still start from, and is empty once the thread has a
 * message or a session of its own.
 */
export const CodeNativeSessions = Schema.Struct({
  threadId: CodeThreadId,
  adopted: Schema.optional(
    Schema.Struct({
      nativeSessionId: CodeNativeSessionId,
      /**
       * The session's earlier conversation as the adoption imported it.
       * Absent on a thread adopted before Octant imported any.
       */
      history: Schema.optional(ImportedSessionHistory),
    }),
  ),
  sessions: Schema.Array(CodeNativeSession).check(Schema.isMaxLength(50)),
  /**
   * The provider may hold older sessions than this page: ask again with the
   * last listed session as `before`. Fifty per page bound one answer, not
   * what the person can reach.
   */
  more: Schema.optional(Schema.Boolean),
  /** Why the thread cannot start from a session, when it cannot. */
  unavailable: Schema.optional(Schema.String.check(Schema.isMaxLength(512))),
});
export type CodeNativeSessions = typeof CodeNativeSessions.Type;

/** The last session of the page before, as `GET /api/code-native-sessions` takes it. */
export const CodeNativeSessionsBefore = Schema.Struct({
  lastModified: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0), Schema.isFinite()),
  nativeSessionId: CodeNativeSessionId,
});
export type CodeNativeSessionsBefore = typeof CodeNativeSessionsBefore.Type;
export const decodeCodeNativeSessionsBefore = Schema.decodeUnknownSync(
  CodeNativeSessionsBefore,
  STRICT_DECODE_OPTIONS,
);

/**
 * The person starts an empty Code thread from a provider session begun
 * outside Octant: the thread's next turn resumes that session.
 */
export const AdoptCodeNativeSession = Schema.Struct({
  kind: Schema.Literal("adopt-code-native-session"),
  threadId: CodeThreadId,
  nativeSessionId: CodeNativeSessionId,
});
export type AdoptCodeNativeSession = typeof AdoptCodeNativeSession.Type;
export const decodeAdoptCodeNativeSession = Schema.decodeUnknownSync(
  AdoptCodeNativeSession,
  STRICT_DECODE_OPTIONS,
);

export const AdoptCodeNativeSessionResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("code-native-session-adopted"),
    threadId: CodeThreadId,
    nativeSessionId: CodeNativeSessionId,
  }),
  Schema.Struct({
    kind: Schema.Literal("code-native-session-refused"),
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
]);
export type AdoptCodeNativeSessionResult = typeof AdoptCodeNativeSessionResult.Type;

/**
 * The person imports one of a Code Project's outside sessions as a thread of
 * its own, asked from an empty thread on the Project's folder. The host
 * finds the session by listing again; no folder comes from the client.
 * `before` is the session listed just before it, where the host looks first
 * so an import lists one page; a wrong hint costs a longer look, never a
 * different session.
 */
export const ImportCodeNativeSession = Schema.Struct({
  kind: Schema.Literal("import-code-native-session"),
  threadId: CodeThreadId,
  nativeSessionId: CodeNativeSessionId,
  before: Schema.optional(CodeNativeSessionsBefore),
});
export type ImportCodeNativeSession = typeof ImportCodeNativeSession.Type;
export const decodeImportCodeNativeSession = Schema.decodeUnknownSync(
  ImportCodeNativeSession,
  STRICT_DECODE_OPTIONS,
);

/**
 * `imported` names the new thread. `skipped` means a thread already holds the
 * session, which is not a failure: Import all passes over it.
 */
export const ImportCodeNativeSessionResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("code-native-session-imported"),
    threadId: CodeThreadId,
    nativeSessionId: CodeNativeSessionId,
  }),
  Schema.Struct({
    kind: Schema.Literal("code-native-session-skipped"),
    nativeSessionId: CodeNativeSessionId,
  }),
  Schema.Struct({
    kind: Schema.Literal("code-native-session-refused"),
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
]);
export type ImportCodeNativeSessionResult = typeof ImportCodeNativeSessionResult.Type;

/** The time ranges first run offers; absent means every session the provider holds. */
export const FIRST_RUN_SESSION_WINDOW_DAYS = [7, 30, 90] as const;
export const FirstRunSessionWindowDays = Schema.Literals(FIRST_RUN_SESSION_WINDOW_DAYS);
export type FirstRunSessionWindowDays = typeof FirstRunSessionWindowDays.Type;

const MAX_FIRST_RUN_SESSION_PROJECTS = 64;
const MAX_FIRST_RUN_SESSION_INSTANCES = 16;
export const MAX_FIRST_RUN_SESSIONS_PER_IMPORT = 20;

/**
 * First run lists the outside sessions of the Projects it just added, within
 * the scope the person chose: which Projects, which provider accounts, and how
 * far back. The host reads each Project's own folder (and its linked
 * worktrees) through each account's provider; no folder comes from the client.
 */
export const ListFirstRunSessions = Schema.Struct({
  kind: Schema.Literal("list-first-run-sessions"),
  projectIds: Schema.NonEmptyArray(ProjectId).check(
    Schema.makeFilter(
      (ids) =>
        ids.length <= MAX_FIRST_RUN_SESSION_PROJECTS &&
        new Set(ids.map(String)).size === ids.length,
    ),
  ),
  /** Absent means every account whose provider keeps sessions. */
  providerInstanceIds: Schema.optional(
    Schema.NonEmptyArray(ProviderInstanceId).check(
      Schema.makeFilter(
        (ids) =>
          ids.length <= MAX_FIRST_RUN_SESSION_INSTANCES &&
          new Set(ids.map(String)).size === ids.length,
      ),
    ),
  ),
  withinDays: Schema.optional(FirstRunSessionWindowDays),
});
export type ListFirstRunSessions = typeof ListFirstRunSessions.Type;
export const decodeListFirstRunSessions = Schema.decodeUnknownSync(
  ListFirstRunSessions,
  STRICT_DECODE_OPTIONS,
);

/** One outside session, on the account whose provider home holds it. */
export const FirstRunSession = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  nativeSessionId: CodeNativeSessionId,
  title: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  lastModified: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)),
  gitBranch: Schema.optional(Schema.String.check(Schema.isMaxLength(256))),
  worktreeBranch: Schema.optional(Schema.String.check(Schema.isMaxLength(256))),
  /** The session's size on disk in bytes, when its provider's list reports it. */
  sizeBytes: Schema.optional(Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))),
});
export type FirstRunSession = typeof FirstRunSession.Type;

export const FirstRunSessionProject = Schema.Struct({
  projectId: ProjectId,
  sessions: Schema.Array(FirstRunSession).check(Schema.isMaxLength(200)),
  /** The account holds more sessions in range than the host read; narrow the scope to reach them. */
  more: Schema.optional(Schema.Boolean),
});
export type FirstRunSessionProject = typeof FirstRunSessionProject.Type;

/** A provider account first run may bring sessions in from, and why it cannot when it cannot. */
export const FirstRunSessionAccount = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  displayName: Schema.String.check(Schema.isMaxLength(200)),
  driverKind: Schema.String.check(Schema.isMaxLength(64)),
  unavailable: Schema.optional(Schema.String.check(Schema.isMaxLength(512))),
});
export type FirstRunSessionAccount = typeof FirstRunSessionAccount.Type;

export const FirstRunSessionList = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("first-run-sessions-listed"),
    accounts: Schema.Array(FirstRunSessionAccount).check(Schema.isMaxLength(64)),
    projects: Schema.Array(FirstRunSessionProject).check(
      Schema.isMaxLength(MAX_FIRST_RUN_SESSION_PROJECTS),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("first-run-sessions-refused"),
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
]);
export type FirstRunSessionList = typeof FirstRunSessionList.Type;

/**
 * The person imports exactly the sessions they ticked for one Project on one
 * account. The host lists the Project's folder again and refuses any id it did
 * not list, so a client cannot name a session by a path or a guess.
 */
export const ImportFirstRunSessions = Schema.Struct({
  kind: Schema.Literal("import-first-run-sessions"),
  projectId: ProjectId,
  providerInstanceId: ProviderInstanceId,
  nativeSessionIds: Schema.NonEmptyArray(CodeNativeSessionId).check(
    Schema.makeFilter(
      (ids) => ids.length <= MAX_FIRST_RUN_SESSIONS_PER_IMPORT && new Set(ids).size === ids.length,
    ),
  ),
});
export type ImportFirstRunSessions = typeof ImportFirstRunSessions.Type;
export const decodeImportFirstRunSessions = Schema.decodeUnknownSync(
  ImportFirstRunSessions,
  STRICT_DECODE_OPTIONS,
);

export const ImportFirstRunSessionsResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("first-run-sessions-imported"),
    /** One answer per requested id, in the order asked. */
    results: Schema.Array(ImportCodeNativeSessionResult).check(
      Schema.isMaxLength(MAX_FIRST_RUN_SESSIONS_PER_IMPORT),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("first-run-sessions-refused"),
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
]);
export type ImportFirstRunSessionsResult = typeof ImportFirstRunSessionsResult.Type;

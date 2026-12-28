import { THREAD_ROUTE } from "./threadProtocol";
import { Schema } from "effect";
import { AgentRunId } from "./agentRun";
import { ThreadId } from "./threadId";
import { CodeProjectPullRequestForgeTarget } from "./codeProjectPullRequests";
import {
  ThreadPullRequestWait,
  MAX_CHECKOUT_THREAD_PULL_REQUEST_WAITS,
} from "./codeProjectPullRequestSwitches";
import { UtcTimestamp } from "./events";
import { ThreadRoute } from "./threadRoute";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ThreadWakeup, ThreadWakeupId, ThreadWakeupMode } from "./threadWakeups";

export const MAX_THREAD_LIVE_TASK_WAITS = 64;
export const MAX_THREAD_WAKEUP_WAITS = 64;
export const MAX_THREAD_SUBAGENT_WAITS = 64;

/** One background task a thread's kept provider session still runs between turns. */
export const ThreadLiveTaskWait = Schema.Struct({
  taskId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  description: Schema.optional(Schema.String.check(Schema.isMaxLength(512))),
  startedAt: Schema.optional(UtcTimestamp),
  /** True only when the driver reports it can stop this task alone. */
  stoppable: Schema.optional(Schema.Boolean),
});
export type ThreadLiveTaskWait = typeof ThreadLiveTaskWait.Type;

/** What kind of working child a thread waits on between turns. */
export const ThreadWorkingSubagentKind = Schema.Literals(["managed", "provider", "side-task"]);
export type ThreadWorkingSubagentKind = typeof ThreadWorkingSubagentKind.Type;

/** One working child a thread waits on: a managed run, a provider-started child, or a side-task thread. */
export const ThreadWorkingSubagentWait = Schema.Struct({
  kind: ThreadWorkingSubagentKind,
  /** Run id for managed runs, observation id for provider children, child thread id for side tasks. */
  id: Schema.NonEmptyString.check(Schema.isMaxLength(2048)),
  /** The child thread's mode for side-task children, so Open navigates straight there. */
  childMode: Schema.optional(ThreadRoute),
  task: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  status: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64)),
  startedAt: UtcTimestamp,
  /** True only for managed runs the caller may stop from this thread. */
  stoppable: Schema.Boolean,
});
export type ThreadWorkingSubagentWait = typeof ThreadWorkingSubagentWait.Type;

/**
 * Everything an idle folder or checkout thread still waits on: live tasks, pull
 * requests (Code), pending or missed wake-ups, and working subagents. Read from
 * local host state only — never calls the forge or starts a turn.
 */
export const ThreadWaits = Schema.Struct({
  mode: ThreadWakeupMode,
  threadId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255)),
  /** True while a turn holds the thread; nothing shows in the waiting row then. */
  turnRunning: Schema.Boolean,
  tasks: Schema.Array(ThreadLiveTaskWait).check(Schema.isMaxLength(MAX_THREAD_LIVE_TASK_WAITS)),
  pullRequests: Schema.Array(ThreadPullRequestWait).check(
    Schema.isMaxLength(MAX_CHECKOUT_THREAD_PULL_REQUEST_WAITS),
  ),
  wakeups: Schema.Array(ThreadWakeup).check(Schema.isMaxLength(MAX_THREAD_WAKEUP_WAITS)),
  subagents: Schema.Array(ThreadWorkingSubagentWait).check(
    Schema.isMaxLength(MAX_THREAD_SUBAGENT_WAITS),
  ),
});
export type ThreadWaits = typeof ThreadWaits.Type;

const ThreadIdField = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255));

/** One person-initiated action on an item a thread waits on. */
export const ThreadWaitCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("stop-live-tasks"),
    mode: ThreadWakeupMode,
    threadId: ThreadIdField,
  }),
  Schema.Struct({
    kind: Schema.Literal("stop-live-task"),
    mode: ThreadWakeupMode,
    threadId: ThreadIdField,
    taskId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  }),
  Schema.Struct({
    kind: Schema.Literal("stop-pull-request-wait"),
    mode: Schema.Literal(THREAD_ROUTE.checkout),
    threadId: ThreadId,
    wait: Schema.Literals(["watch", "auto-fix"]),
    target: CodeProjectPullRequestForgeTarget,
    since: UtcTimestamp,
  }),
  Schema.Struct({
    kind: Schema.Literal("cancel-wakeup"),
    mode: ThreadWakeupMode,
    threadId: ThreadIdField,
    wakeupId: ThreadWakeupId,
  }),
  Schema.Struct({
    kind: Schema.Literal("run-missed-wakeup"),
    mode: ThreadWakeupMode,
    threadId: ThreadIdField,
    wakeupId: ThreadWakeupId,
  }),
  Schema.Struct({
    kind: Schema.Literal("stop-subagent"),
    mode: ThreadWakeupMode,
    threadId: ThreadIdField,
    runId: AgentRunId,
  }),
]);
export type ThreadWaitCommand = typeof ThreadWaitCommand.Type;

export const ThreadWaitCommandResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("thread-wait-updated"),
    changed: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("thread-wait-refused"),
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
]);
export type ThreadWaitCommandResult = typeof ThreadWaitCommandResult.Type;

export const decodeThreadWaits = Schema.decodeUnknownSync(ThreadWaits, STRICT_DECODE_OPTIONS);
export const decodeThreadWaitCommand = Schema.decodeUnknownSync(
  ThreadWaitCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadWaitCommandResult = Schema.decodeUnknownSync(
  ThreadWaitCommandResult,
  STRICT_DECODE_OPTIONS,
);

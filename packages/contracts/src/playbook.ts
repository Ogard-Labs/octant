import { Schema } from "effect";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { UtcTimestamp } from "./events";
import { MAX_QUESTION_OPTIONS } from "./questionnaire";
import { ProjectId } from "./projects";
import { CodeThreadId } from "./code";

/**
 * The agent run brand, declared here rather than imported: the panel loads
 * this module on first press, and importing `./agentRun` made the bundler
 * split a chunk of the window's first load in two (855 B more gzip). The brand
 * name is the same, so the type is `AgentRunId` itself.
 */
const AgentRunId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand<"AgentRunId">("AgentRunId"),
);

/**
 * Coordinator playbooks: a saved multi-step plan with typed results that a
 * coordinator's agent runs with helpers. The host records each playbook per
 * Project and each run per coordinator thread; it never starts a helper or a
 * turn for one. The rules live in `docs/design/coordinator-threads.md`
 * ("Playbooks").
 */

const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.String.pipe(Schema.check(Schema.isGUID()), Schema.brand<B>(brand));
const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const boundedText = (max: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(max));

export const PlaybookId = brandedUuid("PlaybookId");
export type PlaybookId = typeof PlaybookId.Type;
/** One saved wording of a playbook. A run copies the steps of the revision it started from. */
export const PlaybookRevisionId = brandedUuid("PlaybookRevisionId");
export type PlaybookRevisionId = typeof PlaybookRevisionId.Type;
export const PlaybookRunId = brandedUuid("PlaybookRunId");
export type PlaybookRunId = typeof PlaybookRunId.Type;

/**
 * Fixed field sizes. Each protects stored data or the coordinator's context
 * line, not the person's freedom to write a long playbook: the number of steps
 * and playbooks and the size of a result are the person's settings
 * (`PlaybookLimits`).
 */
export const MAX_PLAYBOOK_NAME_LENGTH = 60;
export const MAX_PLAYBOOK_STEP_TITLE_LENGTH = 60;
export const MAX_PLAYBOOK_STEP_INSTRUCTIONS_LENGTH = 4_000;
/** A step's result schema, as JSON text. Every run copies it into its journal. */
export const MAX_PLAYBOOK_RESULT_SCHEMA_BYTES = 8 * 1_024;
export const MAX_PLAYBOOK_CHOICE_LENGTH = 256;
export const MAX_PLAYBOOK_ANSWER_REASON_LENGTH = 1_000;
export const MAX_PLAYBOOK_FAILURE_DETAIL_LENGTH = 240;
/**
 * A hundred years. Not a limit on the author: it keeps a journaled deadline a
 * four-digit-year timestamp, which a larger timeout would overflow.
 */
export const MAX_PLAYBOOK_TIMEOUT_SECONDS = 100 * 365 * 24 * 60 * 60;
/** Field errors kept with a failed step; the schema check stops at sixteen. */
export const MAX_PLAYBOOK_FAILURE_ERRORS = 16;
export const MAX_PLAYBOOK_FAILURE_ERROR_LENGTH = 512;

const jsonByteLength = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value)).length;

export const PlaybookResultSchema = Schema.Record(Schema.String, Schema.Unknown).check(
  Schema.makeFilter((value) => jsonByteLength(value) <= MAX_PLAYBOOK_RESULT_SCHEMA_BYTES, {
    message: `A result schema is at most ${MAX_PLAYBOOK_RESULT_SCHEMA_BYTES} bytes of JSON.`,
  }),
);
export type PlaybookResultSchema = typeof PlaybookResultSchema.Type;

export const PlaybookStepKind = Schema.Literals(["work", "ask"]);
export type PlaybookStepKind = typeof PlaybookStepKind.Type;

/**
 * The question an ask step puts to the person. It waits at every level, Full
 * access included: it is the playbook author's own question, not a host ask.
 */
export const PlaybookQuestion = Schema.Struct({
  choices: Schema.Array(boundedText(MAX_PLAYBOOK_CHOICE_LENGTH)).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_QUESTION_OPTIONS),
  ),
  /** Whether an answer may carry a reason. Absent is true. */
  reasonAllowed: Schema.optional(Schema.Boolean),
  /** Seconds the question waits before it is recorded unanswered. Absent waits for ever. */
  timeoutSeconds: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_PLAYBOOK_TIMEOUT_SECONDS })),
  ),
  /** Whether an agent at Full access may answer or withdraw it. Absent is false. */
  agentsMayAnswer: Schema.optional(Schema.Boolean),
});
export type PlaybookQuestion = typeof PlaybookQuestion.Type;

export const PlaybookStep = Schema.Struct({
  title: boundedText(MAX_PLAYBOOK_STEP_TITLE_LENGTH),
  instructions: boundedText(MAX_PLAYBOOK_STEP_INSTRUCTIONS_LENGTH),
  kind: PlaybookStepKind,
  /** The shape a `work` step's result must have. */
  resultSchema: Schema.optional(PlaybookResultSchema),
  /** Required on an `ask` step, and only there. */
  question: Schema.optional(PlaybookQuestion),
  /** Earlier steps, counted from 1, that must be settled before this one starts. */
  after: Schema.optional(Schema.Array(PositiveInt)),
  /**
   * Seconds a `work` step may run once begun before it is recorded failed,
   * timed out. An ask step's timeout is its question's. Absent runs for ever.
   */
  timeoutSeconds: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_PLAYBOOK_TIMEOUT_SECONDS })),
  ),
  /** How many times a failed `work` step may be begun again. Absent is 0; no ceiling. */
  retries: Schema.optional(NonNegativeInt),
});
export type PlaybookStep = typeof PlaybookStep.Type;

export const PlaybookSavedBy = Schema.Literals(["agent", "person"]);
export type PlaybookSavedBy = typeof PlaybookSavedBy.Type;

export const Playbook = Schema.Struct({
  id: PlaybookId,
  projectId: ProjectId,
  name: boundedText(MAX_PLAYBOOK_NAME_LENGTH),
  revisionId: PlaybookRevisionId,
  steps: Schema.Array(PlaybookStep).check(Schema.isMinLength(1)),
  savedBy: PlaybookSavedBy,
  savedAt: UtcTimestamp,
});
export type Playbook = typeof Playbook.Type;

export const PlaybookRunStepStatus = Schema.Literals([
  "running",
  "waiting-for-person",
  "done",
  "unanswered",
  "failed",
]);
export type PlaybookRunStepStatus = typeof PlaybookRunStepStatus.Type;

export const PlaybookResultSource = Schema.Literals(["helper", "coordinator", "person", "agent"]);
export type PlaybookResultSource = typeof PlaybookResultSource.Type;

export const PlaybookUnansweredReason = Schema.Literals(["timed-out", "withdrawn"]);
export type PlaybookUnansweredReason = typeof PlaybookUnansweredReason.Type;

export const PlaybookStepFailure = Schema.Struct({
  /**
   * `result-mismatch`: a helper's output did not fit the step. `reported`: the
   * coordinator said so. `timed-out`: the step ran past its timeout.
   */
  reason: Schema.Literals(["result-mismatch", "reported", "timed-out"]),
  detail: Schema.optional(boundedText(MAX_PLAYBOOK_FAILURE_DETAIL_LENGTH)),
  errors: Schema.optional(
    Schema.Array(boundedText(MAX_PLAYBOOK_FAILURE_ERROR_LENGTH)).check(
      Schema.isMaxLength(MAX_PLAYBOOK_FAILURE_ERRORS),
    ),
  ),
});
export type PlaybookStepFailure = typeof PlaybookStepFailure.Type;

export const PlaybookRunSettledStatus = Schema.Literals(["completed", "stopped"]);
export type PlaybookRunSettledStatus = typeof PlaybookRunSettledStatus.Type;
export const PlaybookRunSettledReason = Schema.Literals([
  "all-steps-done",
  "stopped-by-person",
  "stopped-by-agent",
  // The host stopped a run an automation started when the provider did not
  // accept the automation's turn, so no one was left to drive it.
  "stopped-automation-turn-not-accepted",
]);
export type PlaybookRunSettledReason = typeof PlaybookRunSettledReason.Type;

export const PlaybookSaved = Schema.Struct({ playbook: Playbook });
export type PlaybookSaved = typeof PlaybookSaved.Type;

export const PlaybookDeleted = Schema.Struct({ playbookId: PlaybookId });
export type PlaybookDeleted = typeof PlaybookDeleted.Type;

export const PlaybookRunStarted = Schema.Struct({
  playbookRunId: PlaybookRunId,
  threadId: CodeThreadId,
  projectId: ProjectId,
  playbookId: PlaybookId,
  revisionId: PlaybookRevisionId,
  name: boundedText(MAX_PLAYBOOK_NAME_LENGTH),
  /** Copied, so saving the playbook again never changes a run under way. */
  steps: Schema.Array(PlaybookStep).check(Schema.isMinLength(1)),
  startedAt: UtcTimestamp,
  /** The automation that started the run; absent when the coordinator did. */
  startedBy: Schema.optional(
    Schema.Struct({ automationId: GuidString, automationRunId: GuidString }),
  ),
});
export type PlaybookRunStarted = typeof PlaybookRunStarted.Type;

export const PlaybookRunStepChanged = Schema.Struct({
  playbookRunId: PlaybookRunId,
  threadId: CodeThreadId,
  /** Counted from 1. */
  step: PositiveInt,
  status: PlaybookRunStepStatus,
  attempt: NonNegativeInt,
  helperRunId: Schema.optional(AgentRunId),
  result: Schema.optional(Schema.Unknown),
  resultSource: Schema.optional(PlaybookResultSource),
  failure: Schema.optional(PlaybookStepFailure),
  unanswered: Schema.optional(PlaybookUnansweredReason),
  /** When a waiting question or a running step times out. Journaled so a restart keeps it. */
  deadline: Schema.optional(UtcTimestamp),
  /** Attempts the person granted past the step's retries. */
  extraAttempts: Schema.optional(PositiveInt),
  at: UtcTimestamp,
});
export type PlaybookRunStepChanged = typeof PlaybookRunStepChanged.Type;

export const PlaybookRunSettled = Schema.Struct({
  playbookRunId: PlaybookRunId,
  threadId: CodeThreadId,
  status: PlaybookRunSettledStatus,
  reason: PlaybookRunSettledReason,
  at: UtcTimestamp,
});
export type PlaybookRunSettled = typeof PlaybookRunSettled.Type;

/**
 * The person's limits on coordinator playbooks: each has a default and no
 * ceiling. They are a settings document of their own rather than a field of
 * the agent run settings, because the window decodes those when it starts and
 * nothing there needs these; the server reads them on every save and result.
 */
const PlaybookLimit = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
export const PlaybookLimits = Schema.Struct({
  stepsPerPlaybook: PlaybookLimit,
  playbooksPerProject: PlaybookLimit,
  /** Bytes of one step's result as JSON. */
  resultBytes: PlaybookLimit,
});
export type PlaybookLimits = typeof PlaybookLimits.Type;

/** What the limits read as until the person sets them. */
export const DEFAULT_PLAYBOOK_LIMITS: PlaybookLimits = {
  stepsPerPlaybook: 16,
  playbooksPerProject: 32,
  resultBytes: 32_768,
};

/** The person set the limits; the newest event wins. Lowering one keeps what is stored. */
export const PlaybookLimitsSet = Schema.Struct({ limits: PlaybookLimits, at: UtcTimestamp });
export type PlaybookLimitsSet = typeof PlaybookLimitsSet.Type;

/** One aggregate per Project, keyed by the Project id; a Project erase takes it. */
export const PROJECT_PLAYBOOKS_AGGREGATE_TYPE = "project-playbooks";
/** One aggregate per run. Its events name the thread, so a thread purge takes them. */
export const PLAYBOOK_RUN_AGGREGATE_TYPE = "playbook-run";
/** One aggregate for the host, keyed by `PLAYBOOK_LIMITS_AGGREGATE_ID`. */
export const PLAYBOOK_LIMITS_AGGREGATE_TYPE = "playbook-limits";
export const PLAYBOOK_LIMITS_AGGREGATE_ID = "00000000-0000-4000-8000-000000000881";

export const PLAYBOOK_EVENT_NAMES = {
  saved: "playbook.saved@1",
  deleted: "playbook.deleted@1",
  runStarted: "playbook.run-started@1",
  runStepChanged: "playbook.run-step-changed@1",
  runSettled: "playbook.run-settled@1",
  limitsSet: "playbook.limits-set@1",
} as const;

/** A step of a run as replay builds it. `pending` is a step nothing has touched yet. */
export const PlaybookRunStepState = Schema.Struct({
  step: PositiveInt,
  status: Schema.Literals(["pending", ...PlaybookRunStepStatus.literals]),
  attempt: NonNegativeInt,
  helperRunId: Schema.optional(AgentRunId),
  result: Schema.optional(Schema.Unknown),
  resultSource: Schema.optional(PlaybookResultSource),
  failure: Schema.optional(PlaybookStepFailure),
  unanswered: Schema.optional(PlaybookUnansweredReason),
  deadline: Schema.optional(UtcTimestamp),
  extraAttempts: Schema.optional(PositiveInt),
  at: Schema.optional(UtcTimestamp),
});
export type PlaybookRunStepState = typeof PlaybookRunStepState.Type;

export const PlaybookRun = Schema.Struct({
  ...PlaybookRunStarted.fields,
  stepStates: Schema.Array(PlaybookRunStepState),
  settled: Schema.optional(
    Schema.Struct({
      status: PlaybookRunSettledStatus,
      reason: PlaybookRunSettledReason,
      at: UtcTimestamp,
    }),
  ),
});
export type PlaybookRun = typeof PlaybookRun.Type;

export const decodePlaybookStep = Schema.decodeUnknownSync(PlaybookStep, STRICT_DECODE_OPTIONS);
export const decodePlaybookSaved = Schema.decodeUnknownSync(PlaybookSaved, STRICT_DECODE_OPTIONS);
export const decodePlaybookDeleted = Schema.decodeUnknownSync(
  PlaybookDeleted,
  STRICT_DECODE_OPTIONS,
);
export const decodePlaybookRunStarted = Schema.decodeUnknownSync(
  PlaybookRunStarted,
  STRICT_DECODE_OPTIONS,
);
export const decodePlaybookRunStepChanged = Schema.decodeUnknownSync(
  PlaybookRunStepChanged,
  STRICT_DECODE_OPTIONS,
);
export const decodePlaybookRunSettled = Schema.decodeUnknownSync(
  PlaybookRunSettled,
  STRICT_DECODE_OPTIONS,
);
export const decodePlaybookLimits = Schema.decodeUnknownSync(PlaybookLimits, STRICT_DECODE_OPTIONS);
export const decodePlaybookLimitsSet = Schema.decodeUnknownSync(
  PlaybookLimitsSet,
  STRICT_DECODE_OPTIONS,
);

/** The person's commands from the coordinator's Playbooks panel and Settings. */
export const PlaybookPersonCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("delete-playbook"),
    threadId: CodeThreadId,
    name: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("stop-playbook-run"),
    threadId: CodeThreadId,
    playbookRunId: PlaybookRunId,
  }),
  Schema.Struct({
    kind: Schema.Literal("answer-step"),
    threadId: CodeThreadId,
    playbookRunId: PlaybookRunId,
    step: PositiveInt,
    choice: Schema.String,
    reason: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("withdraw-step"),
    threadId: CodeThreadId,
    playbookRunId: PlaybookRunId,
    step: PositiveInt,
  }),
  Schema.Struct({
    kind: Schema.Literal("retry-step"),
    threadId: CodeThreadId,
    playbookRunId: PlaybookRunId,
    step: PositiveInt,
  }),
  Schema.Struct({
    kind: Schema.Literal("set-playbook-limits"),
    limits: PlaybookLimits,
    expectedVersion: NonNegativeInt,
  }),
]);
export type PlaybookPersonCommand = typeof PlaybookPersonCommand.Type;
export const decodePlaybookPersonCommand = Schema.decodeUnknownSync(
  PlaybookPersonCommand,
  STRICT_DECODE_OPTIONS,
);

/** A coordinator's runs and its Project's playbooks, as the panel reads them. */
export const PlaybooksView = Schema.Struct({
  runs: Schema.Array(PlaybookRun),
  playbooks: Schema.Array(Playbook),
});
export type PlaybooksView = typeof PlaybooksView.Type;
export const decodePlaybooksView = Schema.decodeUnknownSync(PlaybooksView, STRICT_DECODE_OPTIONS);

export const PlaybookLimitsView = Schema.Struct({
  limits: PlaybookLimits,
  version: NonNegativeInt,
});
export type PlaybookLimitsView = typeof PlaybookLimitsView.Type;
export const decodePlaybookLimitsView = Schema.decodeUnknownSync(
  PlaybookLimitsView,
  STRICT_DECODE_OPTIONS,
);

/** What a person's command answers: done, or refused with a reason to show. */
export const PlaybookCommandResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("ok") }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    error: Schema.String,
    message: Schema.String,
  }),
]);
export type PlaybookCommandResult = typeof PlaybookCommandResult.Type;
export const decodePlaybookCommandResult = Schema.decodeUnknownSync(
  PlaybookCommandResult,
  STRICT_DECODE_OPTIONS,
);

import { FolderBoundRoute } from "./threadRoute";
import { THREAD_ROUTE } from "./threadProtocol";
import {
  ScriptedWorkflowTriggerChoices,
  ScriptedWorkflowTriggerControl,
  ScriptedWorkflowTriggerView,
} from "./scriptedWorkflowTriggers";
import { AutomationTriggerKind } from "./automation";
import { Schema } from "effect";
import { ProjectId } from "./projects";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { WorkflowQuestionPendingRequest } from "./pendingRequests";
import {
  MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES,
  SCRIPTED_WORKFLOW_BUTTONS,
  ScriptedWorkflowAnswer,
  ScriptedWorkflowApprovalSnapshot,
  ScriptedWorkflowDigest,
  ScriptedWorkflowIdText,
  ScriptedWorkflowKey,
  ScriptedWorkflowLevel,
  ScriptedWorkflowName,
  ScriptedWorkflowPauseReason,
  ScriptedWorkflowPullRequestCondition,
  ScriptedWorkflowPullRequestPin,
  ScriptedWorkflowRevisionId,
  ScriptedWorkflowRunId,
  scriptedWorkflowJsonBytes,
} from "./scriptedWorkflows";

/**
 * The `/api/workflows/*` routes: what a window or a device the host's person
 * paired sends and reads. The rules live in `docs/design/workflows.md`
 * ("Routes"). A command's fields carry what the person's sheet showed, so the
 * host can refuse one that is stale. A run's answer carries the buttons the
 * host admits for it and the question it waits on, so a page never works them
 * out itself. Fields added to an answer are optional: a newer client reads an
 * older host. Schema-only: the host answers from `ScriptedWorkflowService`.
 */

export const SCRIPTED_WORKFLOW_RUN_STATUSES = [
  "queued",
  "running",
  "paused",
  "cancelling",
  "ended",
] as const;
export const ScriptedWorkflowRouteRunStatus = Schema.Literals(SCRIPTED_WORKFLOW_RUN_STATUSES);
export type ScriptedWorkflowRouteRunStatus = typeof ScriptedWorkflowRouteRunStatus.Type;

/** A button the host can admit for a run: the commands that answer a pause, and Cancel. */
export const ScriptedWorkflowRouteButton = Schema.Literals(SCRIPTED_WORKFLOW_BUTTONS);
export type ScriptedWorkflowRouteButton = typeof ScriptedWorkflowRouteButton.Type;

/** What a run that is neither running nor ended is held up by. */
export const SCRIPTED_WORKFLOW_ROUTE_WAITING_ON = [
  "time",
  "signal",
  "thread",
  "pull-request",
  "child",
  "command",
  "question",
  "turn",
  "evidence",
] as const;

/** Revoked and Suspended are states over a run, not pauses. */
export const ScriptedWorkflowRouteOverlay = Schema.Literals(["none", "revoked", "suspended"]);

/** A route answer is at most this many encoded bytes: the remote route policy's cap. */
export const SCRIPTED_WORKFLOW_ROUTE_ANSWER_BYTES = 2 * 1_048_576;
/** A command with a start input at its longest, JSON-escaped, with room to spare. */
export const SCRIPTED_WORKFLOW_ROUTE_BODY_BYTES = 256 * 1_024;

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
const Cursor = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(2_048));
const Reason = Schema.String.check(
  Schema.makeFilter(
    (value: string) => scriptedWorkflowJsonBytes(value) <= MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES,
    { message: `A reason is at most ${MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES} bytes of JSON.` },
  ),
);

// ---------------------------------------------------------------------------
// Commands

const ModelChoice = ScriptedWorkflowApprovalSnapshot.fields.defaultModel;
/** What the person chose on the sheet. */
export const ScriptedWorkflowRouteChoices = Schema.Struct({
  level: ScriptedWorkflowLevel,
  defaultModel: ModelChoice,
  models: Schema.Record(Schema.String, ModelChoice),
});
export type ScriptedWorkflowRouteChoices = typeof ScriptedWorkflowRouteChoices.Type;
export const decodeScriptedWorkflowRouteChoices = Schema.decodeUnknownSync(
  ScriptedWorkflowRouteChoices,
  STRICT_DECODE_OPTIONS,
);

const projectAndName = { projectId: ProjectId, name: ScriptedWorkflowName } as const;

/** One command of the person's, strictly decoded: an unknown field is refused. */
export const ScriptedWorkflowRouteCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("enable"),
    ...projectAndName,
    commandId: ScriptedWorkflowKey,
    /** The file, declaration, facts and trigger generation the person reviewed. */
    sourceDigest: ScriptedWorkflowDigest,
    declarationDigest: ScriptedWorkflowDigest,
    commandsReviewed: Schema.optional(Schema.Literal(true)),
    factsDigest: ScriptedWorkflowDigest,
    choices: ScriptedWorkflowRouteChoices,
    expectedGeneration: Schema.optionalKey(NonNegativeInt),
    triggers: Schema.optionalKey(ScriptedWorkflowTriggerChoices),
  }),
  Schema.Struct({
    kind: Schema.Literal("disable"),
    ...projectAndName,
    commandId: ScriptedWorkflowKey,
  }),
  Schema.Struct({
    kind: Schema.Literal("change-triggers"),
    ...projectAndName,
    expectedRevisionId: ScriptedWorkflowRevisionId,
    expectedGeneration: NonNegativeInt,
    triggers: ScriptedWorkflowTriggerChoices,
  }),
  Schema.Struct({
    kind: Schema.Literal("repair-triggers"),
    ...projectAndName,
    expectedGeneration: NonNegativeInt,
  }),
  Schema.Struct({
    kind: Schema.Literal("control-trigger"),
    ...projectAndName,
    control: ScriptedWorkflowTriggerControl,
  }),
  /** Measures what Enable would journal. A read, and the only command with no command id. */
  Schema.Struct({
    kind: Schema.Literal("validate"),
    ...projectAndName,
    choices: ScriptedWorkflowRouteChoices,
  }),
  Schema.Struct({
    kind: Schema.Literal("start"),
    ...projectAndName,
    commandId: ScriptedWorkflowKey,
    input: Schema.Unknown,
  }),
  Schema.Struct({
    kind: Schema.Literals(["continue", "continue-at-reset", "retry", "run-again"]),
    runId: ScriptedWorkflowRunId,
    commandId: ScriptedWorkflowKey,
    /** The pause the person answers, as the page showed it. */
    pausedAt: NonNegativeInt,
  }),
  Schema.Struct({
    kind: Schema.Literal("reauthorize"),
    runId: ScriptedWorkflowRunId,
    commandId: ScriptedWorkflowKey,
    pausedAt: Schema.optional(NonNegativeInt),
    revisionId: ScriptedWorkflowRevisionId,
    factsDigest: ScriptedWorkflowDigest,
  }),
  Schema.Struct({
    kind: Schema.Literal("cancel"),
    runId: ScriptedWorkflowRunId,
    commandId: ScriptedWorkflowKey,
    reason: Schema.optional(Reason),
  }),
  /** Answers one question of one attempt; the host checks the choice and its reason. */
  Schema.Struct({
    kind: Schema.Literal("answer"),
    runId: ScriptedWorkflowRunId,
    requestId: ScriptedWorkflowIdText,
    attempt: PositiveInt,
    choice: ScriptedWorkflowAnswer.fields.choice,
    commandConfirmation: Schema.optional(Schema.Literal(true)),
    reason: Schema.optional(ScriptedWorkflowAnswer.fields.reason),
    commandId: ScriptedWorkflowKey,
  }),
  /** Settles the question unanswered. */
  Schema.Struct({
    kind: Schema.Literal("withdraw"),
    runId: ScriptedWorkflowRunId,
    requestId: ScriptedWorkflowIdText,
    attempt: PositiveInt,
    commandId: ScriptedWorkflowKey,
  }),
  /**
   * Wakes one signal wait. `signalId` is the signal's only receipt key, so a
   * signal carries no command id; `waitId` names the wait it is meant for.
   */
  Schema.Struct({
    kind: Schema.Literal("signal"),
    runId: ScriptedWorkflowRunId,
    waitId: ScriptedWorkflowIdText,
    signalId: ScriptedWorkflowKey,
    value: Schema.Unknown,
  }),
]);
export type ScriptedWorkflowRouteCommand = typeof ScriptedWorkflowRouteCommand.Type;
export const decodeScriptedWorkflowRouteCommand = Schema.decodeUnknownSync(
  ScriptedWorkflowRouteCommand,
  STRICT_DECODE_OPTIONS,
);

const TurnIdText = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(128));

/** Asks whether a workflow run owns one turn: a folder thread's turn, or a checkout thread's operation. */
export const ScriptedWorkflowRouteTurnOwnerQuery = Schema.Union([
  Schema.Struct({
    mode: Schema.Literal(THREAD_ROUTE.folder),
    threadId: TurnIdText,
    turnId: TurnIdText,
  }),
  Schema.Struct({
    mode: Schema.Literal(THREAD_ROUTE.checkout),
    threadId: TurnIdText,
    operationId: TurnIdText,
  }),
]);
export type ScriptedWorkflowRouteTurnOwnerQuery = typeof ScriptedWorkflowRouteTurnOwnerQuery.Type;

const ScriptedWorkflowRouteQueries = {
  definitions: Schema.Struct({ projectId: ProjectId, cursor: Schema.optional(Cursor) }),
  /** `choices` is the sheet's choices as JSON; without it the enabled revision's own are read. */
  definition: Schema.Struct({
    ...projectAndName,
    choices: Schema.optional(Schema.String.check(Schema.isMaxLength(16 * 1_024))),
  }),
  runs: Schema.Struct({
    projectId: ProjectId,
    workflow: Schema.optional(ScriptedWorkflowName),
    status: Schema.optional(ScriptedWorkflowRouteRunStatus),
    cursor: Schema.optional(Cursor),
    limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
  }),
  run: Schema.Struct({ runId: ScriptedWorkflowRunId, cursor: Schema.optional(Cursor) }),
  step: Schema.Struct({
    runId: ScriptedWorkflowRunId,
    seq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  }),
  revision: Schema.Struct({ runId: ScriptedWorkflowRunId }),
  turnOwner: ScriptedWorkflowRouteTurnOwnerQuery,
} as const;

/** The reads' query strings, strictly decoded: a missing or unknown key is refused. */
export const decodeScriptedWorkflowRouteQuery = {
  definitions: Schema.decodeUnknownSync(
    ScriptedWorkflowRouteQueries.definitions,
    STRICT_DECODE_OPTIONS,
  ),
  definition: Schema.decodeUnknownSync(
    ScriptedWorkflowRouteQueries.definition,
    STRICT_DECODE_OPTIONS,
  ),
  runs: Schema.decodeUnknownSync(ScriptedWorkflowRouteQueries.runs, STRICT_DECODE_OPTIONS),
  run: Schema.decodeUnknownSync(ScriptedWorkflowRouteQueries.run, STRICT_DECODE_OPTIONS),
  step: Schema.decodeUnknownSync(ScriptedWorkflowRouteQueries.step, STRICT_DECODE_OPTIONS),
  revision: Schema.decodeUnknownSync(ScriptedWorkflowRouteQueries.revision, STRICT_DECODE_OPTIONS),
  turnOwner: Schema.decodeUnknownSync(
    ScriptedWorkflowRouteQueries.turnOwner,
    STRICT_DECODE_OPTIONS,
  ),
} as const;

// ---------------------------------------------------------------------------
// Answers

/** Any refusal: the reason is the service's, and the optional fields are what one reason adds. */
export const ScriptedWorkflowRouteRefusal = Schema.Struct({
  status: Schema.Literal("refused"),
  reason: Schema.String,
  message: Schema.optional(Schema.String),
  /** `facts-changed`: the facts now, so the sheet shows them. */
  facts: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  factsDigest: Schema.optional(ScriptedWorkflowDigest),
  changed: Schema.optional(Schema.Literals(["source", "declaration"])),
  part: Schema.optional(Schema.String),
});
export type ScriptedWorkflowRouteRefusal = typeof ScriptedWorkflowRouteRefusal.Type;

/** An item that cannot fit an answer by itself; `skip` is the cursor that goes on after it. */
export const ScriptedWorkflowRouteItemTooLarge = Schema.Struct({
  status: Schema.Literal("item-too-large"),
  item: Schema.String,
  bytes: NonNegativeInt,
  skip: Schema.optional(Cursor),
});

const FileStatus = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("present"),
    digest: ScriptedWorkflowDigest,
    bytes: NonNegativeInt,
  }),
  /** `invalid-text`: the file holds a control character other than tab, line feed or carriage return. */
  Schema.Struct({
    status: Schema.Literals(["missing", "link", "too-large", "unreadable", "invalid-text"]),
  }),
]);

export const ScriptedWorkflowRouteDefinitionSummary = Schema.Struct({
  name: Schema.String,
  file: FileStatus,
  state: Schema.optional(Schema.String),
  triggersIncomplete: Schema.optionalKey(Schema.Boolean),
  enabled: Schema.optional(
    Schema.Struct({
      definitionId: Schema.String,
      revisionId: Schema.String,
      level: ScriptedWorkflowLevel,
      epoch: NonNegativeInt,
      active: Schema.Boolean,
    }),
  ),
});

export const ScriptedWorkflowRouteDefinitionsAnswer = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("page"),
    items: Schema.Array(ScriptedWorkflowRouteDefinitionSummary),
    next: Schema.optional(Cursor),
  }),
  /** The Project's folder says why no file is listed. */
  Schema.Struct({
    status: Schema.Literals([
      "project-unavailable",
      "no-folder",
      "folder-link",
      "folder-unreadable",
    ]),
  }),
  ScriptedWorkflowRouteItemTooLarge,
]);
export type ScriptedWorkflowRouteDefinitionsAnswer =
  typeof ScriptedWorkflowRouteDefinitionsAnswer.Type;

/** What the page of one file shows: its source, what it declares, the facts now, and the enabled revision. */
export const ScriptedWorkflowRouteDefinitionAnswer = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("found"),
    name: Schema.String,
    triggers: Schema.optionalKey(ScriptedWorkflowTriggerView),
    /** The providers that refuse an unattended turn, by name, so the sheet can say which steps would stop. */
    refusesUnattended: Schema.optional(Schema.Array(Schema.String)),
    file: Schema.Struct({ digest: ScriptedWorkflowDigest, bytes: NonNegativeInt }),
    /** Redacted by the narrow rule. */
    source: Schema.String,
    redactionChanged: Schema.Boolean,
    callSites: Schema.Unknown,
    state: Schema.String,
    /** A file never described has no declaration of its own: it says why instead. */
    declaration: Schema.Union([
      Schema.Struct({
        status: Schema.Literal("described"),
        declaration: Schema.Unknown,
        digest: ScriptedWorkflowDigest,
      }),
      Schema.Struct({ status: Schema.Literal("invalid"), message: Schema.String }),
      /** The narrow rule found a secret, so the file was never handed to a worker. */
      Schema.Struct({
        status: Schema.Literal("withheld"),
        reason: Schema.Literal("source-contains-secret"),
      }),
      Schema.Struct({
        status: Schema.Literal("not-described"),
        reason: Schema.Literals(["workflows-off", "unsupported-platform", "runtime-unavailable"]),
      }),
    ]),
    facts: Schema.Union([
      Schema.Struct({
        status: Schema.Literal("read"),
        facts: Schema.Record(Schema.String, Schema.Unknown),
        factsDigest: ScriptedWorkflowDigest,
      }),
      Schema.Struct({ status: Schema.Literal("unreadable"), source: Schema.String }),
      Schema.Struct({ status: Schema.Literal("choices-needed") }),
    ]),
    enabled: Schema.optional(
      Schema.Struct({
        definitionId: Schema.String,
        revisionId: Schema.String,
        sourceDigest: ScriptedWorkflowDigest,
        declarationDigest: ScriptedWorkflowDigest,
        epoch: NonNegativeInt,
        active: Schema.Boolean,
        source: Schema.String,
        declaration: Schema.Unknown,
        /** The level, the models and the facts the person approved. */
        snapshot: ScriptedWorkflowApprovalSnapshot,
      }),
    ),
    /** The file against the enabled revision, as one changed region. */
    diff: Schema.Union([
      Schema.Struct({ status: Schema.Literals(["same", "not-enabled"]) }),
      Schema.Struct({
        status: Schema.Literal("changed"),
        /** The first changed line, 1-based, in both. */
        firstLine: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
        removed: Schema.Array(Schema.String),
        added: Schema.Array(Schema.String),
      }),
    ]),
  }),
  /** The file cannot be shown: missing, a link, too large, unreadable or not text. */
  Schema.Struct({
    status: Schema.Literals([
      "project-unavailable",
      "no-folder",
      "folder-link",
      "folder-unreadable",
      "file-missing",
      "file-link",
      "file-too-large",
      "file-unreadable",
      "file-invalid-text",
    ]),
  }),
]);
export type ScriptedWorkflowRouteDefinitionAnswer =
  typeof ScriptedWorkflowRouteDefinitionAnswer.Type;

export const ScriptedWorkflowRouteRunSummary = Schema.Struct({
  runId: Schema.String,
  workflow: Schema.String,
  definitionId: Schema.String,
  revisionId: Schema.String,
  status: ScriptedWorkflowRouteRunStatus,
  overlay: ScriptedWorkflowRouteOverlay,
  level: ScriptedWorkflowLevel,
  origin: Schema.String,
  trigger: Schema.optionalKey(AutomationTriggerKind),
  triggerLabel: Schema.optionalKey(Schema.String),
  by: Schema.optional(Schema.Struct({ kind: Schema.Literal("agent") })),
  projectId: Schema.optional(Schema.String),
  startedAt: Schema.String,
  steps: NonNegativeInt,
  agentTurns: Schema.optional(NonNegativeInt),
  pause: Schema.optional(
    Schema.Struct({
      reason: ScriptedWorkflowPauseReason,
      /** The pause's version: the `pausedAt` a button's command carries. */
      version: NonNegativeInt,
      seq: Schema.optional(PositiveInt),
      message: Schema.optional(Schema.String),
      occurredAt: Schema.optional(Schema.String),
      /** A usage-limited turn's reset, and when a scheduled continue is due. */
      resetAt: Schema.optional(Schema.String),
      scheduledAt: Schema.optional(Schema.String),
      limit: Schema.optional(Schema.Literals(["steps", "agent-turns"])),
    }),
  ),
  outcome: Schema.optional(Schema.String),
  /** Why an ended run ended so, when it was given a reason. Only `GET run` sends it. */
  reason: Schema.optional(Schema.String),
  /** When the run ended; an older host sends none. */
  endedAt: Schema.optional(Schema.String),
  /** What a run that is not ended waits on. */
  waiting: Schema.optional(
    Schema.Struct({
      on: Schema.Literals(SCRIPTED_WORKFLOW_ROUTE_WAITING_ON),
      since: Schema.optional(Schema.String),
      until: Schema.optional(Schema.String),
      threadId: Schema.optional(Schema.String),
      /** The mode of `threadId`; an older host sends none and ran only Work steps. */
      mode: Schema.optional(FolderBoundRoute),
    }),
  ),
  /** The buttons the host's command rule admits now. A missing list means none. */
  admits: Schema.optional(Schema.Array(ScriptedWorkflowRouteButton)),
  label: Schema.Unknown,
});
export type ScriptedWorkflowRouteRunSummary = typeof ScriptedWorkflowRouteRunSummary.Type;

export const ScriptedWorkflowRouteRunsAnswer = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("page"),
    items: Schema.Array(ScriptedWorkflowRouteRunSummary),
    next: Schema.optional(Cursor),
  }),
  ScriptedWorkflowRouteItemTooLarge,
]);
export type ScriptedWorkflowRouteRunsAnswer = typeof ScriptedWorkflowRouteRunsAnswer.Type;

/** A wait the run holds open: its id is `<seq>:<attempt>`, immutable for that attempt. */
export const ScriptedWorkflowRouteWait = Schema.Struct({
  waitId: Schema.String,
  seq: PositiveInt,
  attempt: PositiveInt,
  name: Schema.String,
  kind: Schema.Literals(["signal", "thread", "pull-request"]),
  deadline: Schema.optional(Schema.String),
  /** A thread wait: the thread ref it watches and what it waits for. */
  thread: Schema.optional(Schema.String),
  until: Schema.optional(
    Schema.Union([
      Schema.Literals(["turn-finished", "done"]),
      ScriptedWorkflowPullRequestCondition,
    ]),
  ),
  pullRequest: Schema.optional(
    ScriptedWorkflowPullRequestPin.mapFields(({ nodeId: _nodeId, ...fields }) => fields),
  ),
});
export type ScriptedWorkflowRouteWait = typeof ScriptedWorkflowRouteWait.Type;

export const ScriptedWorkflowRouteStepSummary = Schema.Struct({
  cleanupUncertain: Schema.optional(Schema.Literal(true)),
  seq: Schema.Int,
  kind: Schema.String,
  form: Schema.String,
  name: Schema.String,
  attempts: NonNegativeInt,
  outcome: Schema.optional(Schema.String),
  requestedAt: Schema.optional(Schema.String),
  settledAt: Schema.optional(Schema.String),
  /** An agent step: where its turn stands, and the thread it runs in. */
  agent: Schema.optional(
    Schema.Struct({
      position: Schema.Literals(["created", "sent", "running", "ended"]),
      since: Schema.optional(Schema.String),
      thread: Schema.optional(
        Schema.Struct({
          mode: FolderBoundRoute,
          threadId: Schema.String,
        }),
      ),
    }),
  ),
});
export type ScriptedWorkflowRouteStepSummary = typeof ScriptedWorkflowRouteStepSummary.Type;

/** The question a run waits on, with the choices the person answers from. */
export const ScriptedWorkflowRouteQuestion = Schema.Struct({
  requestId: ScriptedWorkflowIdText,
  attempt: PositiveInt,
  step: Schema.String,
  title: WorkflowQuestionPendingRequest.fields.title,
  detail: WorkflowQuestionPendingRequest.fields.detail,
  choices: WorkflowQuestionPendingRequest.fields.choices,
  links: WorkflowQuestionPendingRequest.fields.links,
  deadline: Schema.optional(Schema.String),
});
export type ScriptedWorkflowRouteQuestion = typeof ScriptedWorkflowRouteQuestion.Type;

export const ScriptedWorkflowRouteRunAnswer = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("found"),
    run: ScriptedWorkflowRouteRunSummary,
    steps: Schema.Struct({
      items: Schema.Array(ScriptedWorkflowRouteStepSummary),
      next: Schema.optional(Cursor),
    }),
    /** The run's open signal and thread waits, each with the `waitId` a signal names. */
    waits: Schema.Array(ScriptedWorkflowRouteWait),
    /** The open question, when the run waits on one. */
    question: Schema.optional(ScriptedWorkflowRouteQuestion),
    log: Schema.Array(Schema.String),
  }),
  ScriptedWorkflowRouteItemTooLarge,
]);
export type ScriptedWorkflowRouteRunAnswer = typeof ScriptedWorkflowRouteRunAnswer.Type;

export const ScriptedWorkflowRouteStepAnswer = Schema.Union([
  Schema.Struct({ status: Schema.Literal("found"), step: Schema.Unknown }),
  ScriptedWorkflowRouteItemTooLarge,
]);
export type ScriptedWorkflowRouteStepAnswer = typeof ScriptedWorkflowRouteStepAnswer.Type;

export const ScriptedWorkflowRouteRevisionAnswer = Schema.Struct({
  status: Schema.Literal("found"),
  revisionId: Schema.String,
  name: Schema.String,
  source: Schema.String,
  declaration: Schema.Unknown,
  approved: Schema.Struct({
    snapshot: ScriptedWorkflowApprovalSnapshot,
    principal: Schema.optional(Schema.Unknown),
  }),
  /** The facts as they are now, with the digest a Reauthorize carries. */
  current: Schema.Union([
    Schema.Struct({
      status: Schema.Literal("read"),
      facts: Schema.Record(Schema.String, Schema.Unknown),
      factsDigest: ScriptedWorkflowDigest,
    }),
    Schema.Struct({ status: Schema.Literal("unreadable"), source: Schema.String }),
  ]),
  /** The definition's current revision when it is not the run's own. */
  currentRevision: Schema.optional(
    Schema.Struct({
      revisionId: Schema.String,
      source: Schema.String,
      declaration: Schema.Unknown,
      snapshot: ScriptedWorkflowApprovalSnapshot,
    }),
  ),
  definitionActive: Schema.Boolean,
});
export type ScriptedWorkflowRouteRevisionAnswer = typeof ScriptedWorkflowRouteRevisionAnswer.Type;

/** What a command that succeeded answers: the first four are Enable, Disable, start and the rest. */
export const ScriptedWorkflowRouteCommandAnswer = Schema.Union([
  Schema.Struct({ status: Schema.Literal("changed"), triggers: ScriptedWorkflowTriggerView }),
  Schema.Struct({
    status: Schema.Literal("enabled"),
    definitionId: Schema.String,
    revisionId: Schema.String,
    version: NonNegativeInt,
    repeated: Schema.Boolean,
  }),
  Schema.Struct({
    status: Schema.Literal("disabled"),
    epoch: NonNegativeInt,
    repeated: Schema.Boolean,
  }),
  Schema.Struct({
    status: Schema.Literal("started"),
    runId: Schema.String,
    repeated: Schema.Boolean,
  }),
  Schema.Struct({
    status: Schema.Literal("done"),
    repeated: Schema.Boolean,
    outcome: Schema.Struct({
      aggregateType: Schema.String,
      aggregateId: Schema.String,
      aggregateVersion: NonNegativeInt,
    }),
  }),
  Schema.Struct({ status: Schema.Literal("valid"), eventBytes: NonNegativeInt }),
]);
export type ScriptedWorkflowRouteCommandAnswer = typeof ScriptedWorkflowRouteCommandAnswer.Type;

/** Whether a run owns one turn. A released turn answers `not-owned`. */
export const ScriptedWorkflowRouteTurnOwnerAnswer = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("owned"),
    runId: Schema.String,
    workflow: Schema.String,
    projectId: Schema.String,
  }),
  Schema.Struct({ status: Schema.Literal("not-owned") }),
]);
export type ScriptedWorkflowRouteTurnOwnerAnswer = typeof ScriptedWorkflowRouteTurnOwnerAnswer.Type;

export const decodeScriptedWorkflowRouteAnswer = {
  refusal: Schema.decodeUnknownSync(ScriptedWorkflowRouteRefusal, STRICT_DECODE_OPTIONS),
  definitions: Schema.decodeUnknownSync(
    ScriptedWorkflowRouteDefinitionsAnswer,
    STRICT_DECODE_OPTIONS,
  ),
  definition: Schema.decodeUnknownSync(
    ScriptedWorkflowRouteDefinitionAnswer,
    STRICT_DECODE_OPTIONS,
  ),
  runs: Schema.decodeUnknownSync(ScriptedWorkflowRouteRunsAnswer, STRICT_DECODE_OPTIONS),
  run: Schema.decodeUnknownSync(ScriptedWorkflowRouteRunAnswer, STRICT_DECODE_OPTIONS),
  step: Schema.decodeUnknownSync(ScriptedWorkflowRouteStepAnswer, STRICT_DECODE_OPTIONS),
  revision: Schema.decodeUnknownSync(ScriptedWorkflowRouteRevisionAnswer, STRICT_DECODE_OPTIONS),
  command: Schema.decodeUnknownSync(ScriptedWorkflowRouteCommandAnswer, STRICT_DECODE_OPTIONS),
  turnOwner: Schema.decodeUnknownSync(ScriptedWorkflowRouteTurnOwnerAnswer, STRICT_DECODE_OPTIONS),
} as const;

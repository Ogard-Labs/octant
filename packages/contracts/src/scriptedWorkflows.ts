import { THREAD_ROUTE } from "./threadProtocol";
import { Schema } from "effect";
import { AutomationIntegrationEvent } from "./automationEvents";
import { ScriptedWorkflowTriggerPlan } from "./scriptedWorkflowTriggers";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { UtcTimestamp } from "./events";
import { ProjectId } from "./projects";
import {
  KIB,
  MAX_SCRIPTED_WORKFLOW_CHOICE_BYTES,
  MAX_SCRIPTED_WORKFLOW_DURATION_MS,
  MAX_SCRIPTED_WORKFLOW_KEY_BYTES,
  MAX_SCRIPTED_WORKFLOW_TITLE_BYTES,
  MAX_SCRIPTED_WORKFLOW_URL_BYTES,
  PositiveInt,
  ScriptedWorkflowAskChoice,
  ScriptedWorkflowDefinitionId,
  ScriptedWorkflowRevisionId,
  ScriptedWorkflowAskRequest,
  ScriptedWorkflowIdText,
  ScriptedWorkflowName,
  ScriptedWorkflowRunId,
  ScriptedWorkflowStepName,
  ScriptedWorkflowTimeoutMs,
  boundedNonEmptyText,
  boundedText,
  brandedUuid,
  scriptedWorkflowJsonBytes,
  withinJsonBytes,
} from "./scriptedWorkflowAsk";
export {
  MAX_SCRIPTED_WORKFLOW_CHOICE_BYTES,
  MAX_SCRIPTED_WORKFLOW_DURATION_MS,
  MAX_SCRIPTED_WORKFLOW_KEY_BYTES,
  MAX_SCRIPTED_WORKFLOW_TITLE_BYTES,
  MAX_SCRIPTED_WORKFLOW_URL_BYTES,
  ScriptedWorkflowAskChoice,
  ScriptedWorkflowAskRequest,
  ScriptedWorkflowIdText,
  ScriptedWorkflowName,
  ScriptedWorkflowRunId,
  ScriptedWorkflowStepName,
  scriptedWorkflowJsonBytes,
};

/**
 * Workflows: a host-run script of steps whose state lives in the event
 * journal. The product calls them Workflows; the code says "scripted
 * workflow", because `workflows.ts` already holds the folder thread's internal
 * workflow. The rules live in `docs/design/workflows.md`.
 *
 * Every size here is in UTF-8 bytes of the value's JSON encoding, never in
 * characters: a value is journaled as JSON, and the journal's limit is bytes.
 */

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const boundedJson = (max: number, what: string) => Schema.Unknown.check(withinJsonBytes(max, what));

/**
 * Fixed bounds. Each protects stored data or a transport, never the author's
 * freedom: every value lands whole in one journal event, and an event is at
 * most 192 KiB (`MAX_SCRIPTED_WORKFLOW_EVENT_BYTES`).
 */
export { ScriptedWorkflowDefinitionId, ScriptedWorkflowRevisionId } from "./scriptedWorkflowAsk";
export const MAX_SCRIPTED_WORKFLOW_VALUE_BYTES = 64 * KIB;
export const MAX_SCRIPTED_WORKFLOW_AGENT_OUTPUT_BYTES = 60 * KIB;
export const MAX_SCRIPTED_WORKFLOW_REPLY_BYTES = 16 * KIB;
export const MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES = 2 * KIB;
export const MAX_SCRIPTED_WORKFLOW_OUTPUT_ERRORS_BYTES = 4 * KIB;
export const MAX_SCRIPTED_WORKFLOW_HOLD_DETAIL_BYTES = 1 * KIB;
export const MAX_SCRIPTED_WORKFLOW_REQUEST_BYTES = 96 * KIB;
export const MAX_SCRIPTED_WORKFLOW_BRIEF_BYTES = 32 * KIB;
export const MAX_SCRIPTED_WORKFLOW_SOURCE_BYTES = 128 * KIB;
export const MAX_SCRIPTED_WORKFLOW_DECLARATION_BYTES = 32 * KIB;
export const MAX_SCRIPTED_WORKFLOW_SNAPSHOT_BYTES = 8 * KIB;
export const MAX_SCRIPTED_WORKFLOW_TAG_BYTES = 64;
export const MAX_SCRIPTED_WORKFLOW_TAGS = 8;
/** `ancestors` lands in `run-started`; a deeper chain is refused as `depth`. */
export const MAX_SCRIPTED_WORKFLOW_ANCESTORS = 16;
/** A purge's `turn-released` lists one entry per turn (about 115 bytes each), so 1,000 stay near 112 KiB. */
export const MAX_SCRIPTED_WORKFLOW_RELEASED_TURNS = 1_000;
/** The largest event above plus its envelope. */
export const MAX_SCRIPTED_WORKFLOW_EVENT_BYTES = 192 * KIB;

export const ScriptedWorkflowThreadLinkId = brandedUuid("ScriptedWorkflowThreadLinkId");
export type ScriptedWorkflowThreadLinkId = typeof ScriptedWorkflowThreadLinkId.Type;

export const ScriptedWorkflowDigest = Schema.String.check(
  Schema.isPattern(/^sha256:[0-9a-f]{64}$/),
);
export type ScriptedWorkflowDigest = typeof ScriptedWorkflowDigest.Type;

/**
 * A person's command id, an agent's start key or a signal id. Callers choose
 * these, so their limit counts the id's own UTF-8 bytes, not its JSON quotes.
 */
export const ScriptedWorkflowKey = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.makeFilter(
    (value: string) =>
      new TextEncoder().encode(value).byteLength <= MAX_SCRIPTED_WORKFLOW_KEY_BYTES,
    {
      message: `A command id, key or signal id is at most ${MAX_SCRIPTED_WORKFLOW_KEY_BYTES} bytes.`,
    },
  ),
);
export type ScriptedWorkflowKey = typeof ScriptedWorkflowKey.Type;

/** Levels in order, ask first to full access. A run's level is fixed when it starts. */
export const SCRIPTED_WORKFLOW_LEVELS = [
  "ask-first",
  "auto-accept-edits",
  "auto",
  "full-access",
] as const;
export const ScriptedWorkflowLevel = Schema.Literals(SCRIPTED_WORKFLOW_LEVELS);
export type ScriptedWorkflowLevel = typeof ScriptedWorkflowLevel.Type;

export const ScriptedWorkflowStepKind = Schema.Literals([
  "step",
  "agent",
  "command",
  "ask",
  "wait",
  "sleep",
  "start",
]);
export type ScriptedWorkflowStepKind = typeof ScriptedWorkflowStepKind.Type;

/** `try` is the `.try` form; it is part of the step's identity for replay. */
export const ScriptedWorkflowCallForm = Schema.Literals(["call", "try"]);
export type ScriptedWorkflowCallForm = typeof ScriptedWorkflowCallForm.Type;

/**
 * `first`, `correction-<n>` or `continuation-<n>`. `n` starts at 1 and
 * advances only when a claim in the previous slot of that kind was accepted.
 */
export const ScriptedWorkflowSlot = Schema.String.check(
  Schema.isPattern(/^(first|correction-[1-9][0-9]{0,5}|continuation-[1-9][0-9]{0,5})$/),
);
export type ScriptedWorkflowSlot = typeof ScriptedWorkflowSlot.Type;

/** The first condition the fence found false, in the order it checks them. */
export const SCRIPTED_WORKFLOW_FENCE_CAUSES = [
  "cancelled",
  "superseded",
  "continuation-superseded",
  "expired",
  "revoked",
  "suspended",
  "erasing",
  "ingestion",
  "plan-mode",
  "thread-changed",
  "authority",
] as const;
export const ScriptedWorkflowFenceCause = Schema.Literals(SCRIPTED_WORKFLOW_FENCE_CAUSES);
export type ScriptedWorkflowFenceCause = typeof ScriptedWorkflowFenceCause.Type;

/** What `launch-refused` records: a fence cause, or the spend ceiling's refusal. */
export const ScriptedWorkflowRefusedCause = Schema.Literals([
  ...SCRIPTED_WORKFLOW_FENCE_CAUSES,
  "spend-ceiling",
]);
export type ScriptedWorkflowRefusedCause = typeof ScriptedWorkflowRefusedCause.Type;

/**
 * `creation`: a new checkout thread, before its creation and at its creation
 * boundary. `admission`: before the receiver's acceptance record.
 * `preparation`: an accepted turn, before its provider request.
 */
export const ScriptedWorkflowRefusalPhase = Schema.Literals([
  "creation",
  "admission",
  "preparation",
]);
export type ScriptedWorkflowRefusalPhase = typeof ScriptedWorkflowRefusalPhase.Type;

/** The reasons of the refusal map. Every refusal has exactly one, and one next action. */
export const SCRIPTED_WORKFLOW_REFUSAL_REASONS = [
  "cancelled",
  "superseded",
  "continuation-superseded",
  "expired",
  "revoked",
  "suspended",
  "ingestion-unrecorded",
  "plan-mode",
  "thread-changed",
  "authority",
  "capacity",
  "thread-busy",
  "output-busy",
  "spend-ceiling",
  "harness-paused",
  "unattended-refused",
  "cannot-resume",
  "unknown",
  "turn-refused",
  "stopped",
] as const;
export const ScriptedWorkflowRefusalReason = Schema.Literals(SCRIPTED_WORKFLOW_REFUSAL_REASONS);
export type ScriptedWorkflowRefusalReason = typeof ScriptedWorkflowRefusalReason.Type;

/**
 * The buttons a paused or revoked run can show. The host's command rule picks
 * which of them a run admits; this list is the one place their names live.
 */
export const SCRIPTED_WORKFLOW_BUTTONS = [
  "continue",
  "continue-at-reset",
  "retry",
  "run-again",
  "reauthorize",
  "cancel",
] as const;

export const SCRIPTED_WORKFLOW_PAUSE_REASONS = [
  "step-failed",
  "unknown-outcome",
  "cut-off",
  "usage-limited",
  "diverged",
  "authority-changed",
  "thread-changed",
  "plan-mode",
  "spend-ceiling",
  "limit",
  "harness-paused",
  "turn-refused",
  "checkout-pending",
  "continuation-superseded",
  "worker-failed",
] as const;
export const ScriptedWorkflowPauseReason = Schema.Literals(SCRIPTED_WORKFLOW_PAUSE_REASONS);
export type ScriptedWorkflowPauseReason = typeof ScriptedWorkflowPauseReason.Type;

/** How an accepted turn ended, read from the receiver's own record of that exact turn. */
export const ScriptedWorkflowTurnOutcome = Schema.Literals([
  "refused",
  "stopped",
  "usage-limited",
  "completed",
  "failed",
  "cut-off",
]);
export type ScriptedWorkflowTurnOutcome = typeof ScriptedWorkflowTurnOutcome.Type;

export const ScriptedWorkflowStepOutcome = Schema.Literals([
  "done",
  "failed",
  "timed-out",
  "cancelled",
  "unknown",
]);
export type ScriptedWorkflowStepOutcome = typeof ScriptedWorkflowStepOutcome.Type;

/** The `outcome` a `.try` form returns for a failed step. */
export const ScriptedWorkflowTryOutcome = Schema.Literals([
  "failed",
  "timed-out",
  "stopped",
  "no-output",
  "output-busy",
  "thread-purged",
  "unattended-refused",
  "declined",
]);
export type ScriptedWorkflowTryOutcome = typeof ScriptedWorkflowTryOutcome.Type;

export const ScriptedWorkflowRunOutcome = Schema.Literals([
  "completed",
  "stopped",
  "skipped",
  "cancelled",
  "failed",
]);
export type ScriptedWorkflowRunOutcome = typeof ScriptedWorkflowRunOutcome.Type;

export const ScriptedWorkflowCancelCause = Schema.Literals([
  "person",
  "agent",
  "parent",
  "erasure",
  "run-failed",
]);
export type ScriptedWorkflowCancelCause = typeof ScriptedWorkflowCancelCause.Type;

/** What ends a run Failed in both forms. It is journaled before the open step drains. */
export const ScriptedWorkflowRunFailureKind = Schema.Literals([
  "unsettled-step",
  "parallel-step",
  "stalled",
  "foreign-ref",
  "script-error",
  "invalid-arguments",
  "value-too-large",
  "secret-in-key",
  "secret-in-control-value",
  "output-mismatch",
]);
export type ScriptedWorkflowRunFailureKind = typeof ScriptedWorkflowRunFailureKind.Type;

export const ScriptedWorkflowRunFailure = Schema.Struct({
  kind: ScriptedWorkflowRunFailureKind,
  message: boundedText(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES, "A failure message"),
  /** The step the failure names, for `stalled` and `unsettled-step`. */
  seq: Schema.optional(PositiveInt),
});
export type ScriptedWorkflowRunFailure = typeof ScriptedWorkflowRunFailure.Type;

/** Who started or acted, when an agent did. It never names a thread. */
export const ScriptedWorkflowBy = Schema.Struct({ kind: Schema.Literal("agent") });
export type ScriptedWorkflowBy = typeof ScriptedWorkflowBy.Type;

/** The person behind a command: a window on this host, or a device paired at Full. */
export const ScriptedWorkflowPrincipal = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("local-user") }),
  Schema.Struct({
    kind: Schema.Literal("remote-device"),
    deviceId: Schema.String.check(Schema.isGUID()),
  }),
]);
export type ScriptedWorkflowPrincipal = typeof ScriptedWorkflowPrincipal.Type;

export const ScriptedWorkflowOrigin = Schema.Literals(["person", "agent", "parent", "trigger"]);
export type ScriptedWorkflowOrigin = typeof ScriptedWorkflowOrigin.Type;

export const MAX_SCRIPTED_WORKFLOW_TRIGGER_ORIGIN_BYTES = 112 * KIB;
export const ScriptedWorkflowTriggerOrigin = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("trigger"),
    trigger: Schema.Literals(["once", "interval", "weekly-local"]),
    scheduledAt: UtcTimestamp,
  }),
  Schema.Struct({
    kind: Schema.Literal("trigger"),
    trigger: Schema.Literal("file-arrival"),
    files: Schema.Array(
      Schema.Struct({ path: Schema.String, size: NonNegativeInt, digest: Schema.String }),
    ),
    omittedFiles: NonNegativeInt,
  }),
  Schema.Struct({
    kind: Schema.Literal("trigger"),
    trigger: Schema.Literal("integration-event"),
    event: AutomationIntegrationEvent,
    omittedDataCharacters: NonNegativeInt,
  }),
  Schema.Struct({
    kind: Schema.Literal("trigger"),
    trigger: Schema.Literal("thread-finished"),
    thread: Schema.Struct({
      id: Schema.String,
      finishedAt: UtcTimestamp,
      projectId: Schema.optional(ProjectId),
      hostId: Schema.optional(Schema.String),
    }),
  }),
]).check(withinJsonBytes(MAX_SCRIPTED_WORKFLOW_TRIGGER_ORIGIN_BYTES, "A trigger's origin"));
export type ScriptedWorkflowTriggerOrigin = typeof ScriptedWorkflowTriggerOrigin.Type;

export const ScriptedWorkflowOutsideContentSource = Schema.Literals([
  "command-output",
  "agent-output",
  "agent-settlement",
  "signal",
  "child-result",
  "start-input",
  "trigger-input",
  "inherited",
]);
export type ScriptedWorkflowOutsideContentSource = typeof ScriptedWorkflowOutsideContentSource.Type;

/**
 * The full identity of a launch, derived from its seed, so a lookup finds it
 * after a crash. Run events never hold the thread id; the thread link does.
 */
export const ScriptedWorkflowLaunchIdentity = Schema.Union([
  Schema.Struct({
    mode: Schema.Literal(THREAD_ROUTE.folder),
    requestId: Schema.String.check(Schema.isGUID()),
    turnId: Schema.String.check(Schema.isGUID()),
  }),
  Schema.Struct({
    mode: Schema.Literal(THREAD_ROUTE.checkout),
    operationId: Schema.String.check(Schema.isGUID()),
    sessionId: Schema.String.check(Schema.isGUID()),
  }),
  Schema.Struct({ mode: Schema.Literal("child"), childRunId: ScriptedWorkflowRunId }),
]);
export type ScriptedWorkflowLaunchIdentity = typeof ScriptedWorkflowLaunchIdentity.Type;

/** What the receiver accepted: Work's turn id, or Code's operation and the session it was asked to use. */
export const ScriptedWorkflowLaunchReceipt = Schema.Union([
  Schema.Struct({
    mode: Schema.Literal(THREAD_ROUTE.folder),
    turnId: Schema.String.check(Schema.isGUID()),
  }),
  Schema.Struct({
    mode: Schema.Literal(THREAD_ROUTE.checkout),
    operationId: Schema.String.check(Schema.isGUID()),
    requestedSessionId: Schema.String.check(Schema.isGUID()),
  }),
  Schema.Struct({ mode: Schema.Literal("child"), childRunId: ScriptedWorkflowRunId }),
]);
export type ScriptedWorkflowLaunchReceipt = typeof ScriptedWorkflowLaunchReceipt.Type;

const ModelChoice = Schema.Struct({
  providerInstanceId: Schema.String,
  model: Schema.String,
  effort: Schema.optional(Schema.String),
});

/** The facts the person approved at Enable or Reauthorize. Each claim and the fence re-check them. */
export const ScriptedWorkflowApprovalSnapshot = Schema.Struct({
  level: ScriptedWorkflowLevel,
  defaultModel: ModelChoice,
  models: Schema.Record(Schema.String, ModelChoice),
  facts: Schema.Record(Schema.String, Schema.Unknown),
}).check(withinJsonBytes(MAX_SCRIPTED_WORKFLOW_SNAPSHOT_BYTES, "A snapshot"));
export type ScriptedWorkflowApprovalSnapshot = typeof ScriptedWorkflowApprovalSnapshot.Type;

export const SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE = "scripted-workflow-definition";
export const SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE = "scripted-workflow-run";
export const SCRIPTED_WORKFLOW_THREAD_LINK_AGGREGATE_TYPE = "scripted-workflow-thread-link";
export const SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE = "scripted-workflow-receipt";
export const SCRIPTED_WORKFLOW_RELEASED_TURN_AGGREGATE_TYPE = "scripted-workflow-released-turn";

export const SCRIPTED_WORKFLOW_AGGREGATE_TYPES = [
  SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_THREAD_LINK_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_RELEASED_TURN_AGGREGATE_TYPE,
] as const;

export const SCRIPTED_WORKFLOW_EVENT_NAMES = {
  definitionEnabled: "scripted-workflow-definition-enabled@1",
  triggersChanged: "scripted-workflow-triggers-changed@1",
  definitionDisabled: "scripted-workflow-definition-disabled@1",
  runStarted: "scripted-workflow-run-started@1",
  runAdmitted: "scripted-workflow-run-admitted@1",
  stepRequested: "scripted-workflow-run-step-requested@1",
  commandProgress: "scripted-workflow-run-command-progress@1",
  pullRequestWaitArmed: "scripted-workflow-run-pull-request-wait-armed@1",
  pullRequestWaitObserved: "scripted-workflow-run-pull-request-wait-observed@1",
  launchClaimed: "scripted-workflow-run-launch-claimed@1",
  launchRefused: "scripted-workflow-run-launch-refused@1",
  launchAccepted: "scripted-workflow-run-launch-accepted@1",
  launchUnsent: "scripted-workflow-run-launch-unsent@1",
  launchUncertain: "scripted-workflow-run-launch-uncertain@1",
  outputAccepted: "scripted-workflow-run-output-accepted@1",
  turnEnded: "scripted-workflow-run-turn-ended@1",
  stepSettled: "scripted-workflow-run-step-settled@1",
  outsideContent: "scripted-workflow-run-outside-content@1",
  labelled: "scripted-workflow-run-labelled@1",
  paused: "scripted-workflow-run-paused@1",
  continueScheduled: "scripted-workflow-run-continue-scheduled@1",
  continued: "scripted-workflow-run-continued@1",
  reauthorized: "scripted-workflow-run-reauthorized@1",
  attemptAuthorized: "scripted-workflow-run-attempt-authorized@1",
  cancelRequested: "scripted-workflow-run-cancel-requested@1",
  runEnded: "scripted-workflow-run-ended@1",
  threadLinkRecorded: "scripted-workflow-thread-link-recorded@1",
  receiptRecorded: "scripted-workflow-receipt-recorded@1",
  turnReleased: "scripted-workflow-turn-released@1",
} as const;

export const ScriptedWorkflowDefinitionEnabled = Schema.Struct({
  definitionId: ScriptedWorkflowDefinitionId,
  projectId: ProjectId,
  name: ScriptedWorkflowName,
  revisionId: ScriptedWorkflowRevisionId,
  sourceDigest: ScriptedWorkflowDigest,
  source: boundedText(MAX_SCRIPTED_WORKFLOW_SOURCE_BYTES, "A workflow's source"),
  declaration: boundedJson(MAX_SCRIPTED_WORKFLOW_DECLARATION_BYTES, "A declaration"),
  declarationDigest: ScriptedWorkflowDigest,
  /** Older revisions could contain inert metadata named commands. */
  commandsReviewed: Schema.optional(Schema.Literal(true)),
  snapshot: ScriptedWorkflowApprovalSnapshot,
  factsDigest: ScriptedWorkflowDigest,
  approvalDigest: ScriptedWorkflowDigest,
  authorizationEpoch: NonNegativeInt,
  principal: ScriptedWorkflowPrincipal,
});
export type ScriptedWorkflowDefinitionEnabled = typeof ScriptedWorkflowDefinitionEnabled.Type;

export const ScriptedWorkflowTriggersChanged = Schema.Struct({
  triggerPlan: ScriptedWorkflowTriggerPlan,
}).check(withinJsonBytes(MAX_SCRIPTED_WORKFLOW_EVENT_BYTES, "A trigger plan"));
export const decodeScriptedWorkflowTriggersChanged = Schema.decodeUnknownSync(
  ScriptedWorkflowTriggersChanged,
  STRICT_DECODE_OPTIONS,
);

export const ScriptedWorkflowDefinitionDisabled = Schema.Struct({
  definitionId: ScriptedWorkflowDefinitionId,
  /** The new epoch. Every run whose own epoch is older is Revoked from this moment. */
  authorizationEpoch: NonNegativeInt,
});
export type ScriptedWorkflowDefinitionDisabled = typeof ScriptedWorkflowDefinitionDisabled.Type;

export const ScriptedWorkflowRunStarted = Schema.Struct({
  runId: ScriptedWorkflowRunId,
  projectId: ProjectId,
  definitionId: ScriptedWorkflowDefinitionId,
  revisionId: ScriptedWorkflowRevisionId,
  authorizationEpoch: NonNegativeInt,
  approvalDigest: ScriptedWorkflowDigest,
  workflow: ScriptedWorkflowName,
  runLevel: ScriptedWorkflowLevel,
  /** The one thread id a run event holds: purge removes the run tree with its owner. */
  ownerThreadId: Schema.optional(Schema.String.check(Schema.isGUID())),
  rootRunId: ScriptedWorkflowRunId,
  parentRunId: Schema.optional(ScriptedWorkflowRunId),
  parentSeq: Schema.optional(PositiveInt),
  parentAttempt: Schema.optional(PositiveInt),
  ancestors: Schema.Array(ScriptedWorkflowDefinitionId).check(
    Schema.isMaxLength(MAX_SCRIPTED_WORKFLOW_ANCESTORS),
  ),
  origin: ScriptedWorkflowOrigin,
  triggerOrigin: Schema.optional(ScriptedWorkflowTriggerOrigin),
  triggerLabel: Schema.optional(boundedText(MAX_SCRIPTED_WORKFLOW_TITLE_BYTES, "A trigger label")),
  /** Only the host's trigger admission may vouch for a pull request. */
  triggerPullRequest: Schema.optional(
    boundedNonEmptyText(MAX_SCRIPTED_WORKFLOW_URL_BYTES, "A trigger pull-request URL"),
  ),
  by: Schema.optional(ScriptedWorkflowBy),
  key: Schema.optional(ScriptedWorkflowKey),
  input: boundedJson(MAX_SCRIPTED_WORKFLOW_VALUE_BYTES, "A run's input"),
  requestDigest: ScriptedWorkflowDigest,
  outsideContent: Schema.optional(ScriptedWorkflowOutsideContentSource),
  /**
   * A child run only: the approval it runs under when its level is below its
   * reviewed maximum. It is stored apart from the revision, so the fence
   * compares the child with the level it actually runs at.
   */
  attenuated: Schema.optional(
    Schema.Struct({
      snapshot: ScriptedWorkflowApprovalSnapshot,
      factsDigest: ScriptedWorkflowDigest,
    }),
  ),
}).check(
  Schema.makeFilter((start) => {
    if (start.origin !== "trigger")
      return (
        start.triggerOrigin === undefined &&
        start.triggerLabel === undefined &&
        start.triggerPullRequest === undefined
      );
    const kind = start.triggerOrigin?.trigger;
    return (
      kind !== undefined &&
      (start.triggerPullRequest === undefined || kind === "integration-event") &&
      start.ownerThreadId === undefined &&
      start.parentRunId === undefined &&
      start.parentSeq === undefined &&
      start.parentAttempt === undefined &&
      start.by === undefined &&
      start.key === undefined &&
      (kind === "file-arrival" || kind === "integration-event"
        ? start.outsideContent === "trigger-input"
        : start.outsideContent === undefined)
    );
  }),
);
export type ScriptedWorkflowRunStarted = typeof ScriptedWorkflowRunStarted.Type;

export const ScriptedWorkflowRunAdmitted = Schema.Struct({ runId: ScriptedWorkflowRunId });
export type ScriptedWorkflowRunAdmitted = typeof ScriptedWorkflowRunAdmitted.Type;

/** A thread wait's baseline: the thread's latest finished turn and the arming time. */
export const ScriptedWorkflowWaitBaseline = Schema.Struct({
  latestFinishedTurnId: Schema.optional(ScriptedWorkflowIdText),
  armedAt: UtcTimestamp,
});
export type ScriptedWorkflowWaitBaseline = typeof ScriptedWorkflowWaitBaseline.Type;

/**
 * A thread ref as the script holds it. The host issues one from a committed
 * agent step result, by run, `seq` and attempt, and resolves it through the
 * thread link; the script can copy it but never build one for another run.
 */
export const ScriptedWorkflowThreadRef = Schema.Struct({
  octantWorkflowThread: Schema.String.check(
    Schema.isPattern(/^[0-9a-f-]{36}:[1-9][0-9]{0,5}:[1-9][0-9]{0,5}$/),
  ),
});
export type ScriptedWorkflowThreadRef = typeof ScriptedWorkflowThreadRef.Type;

/** An agent step's journaled request, after redaction. Every claim launches from it. */
export const ScriptedWorkflowAgentRequest = Schema.Struct({
  brief: boundedNonEmptyText(MAX_SCRIPTED_WORKFLOW_BRIEF_BYTES, "A brief"),
  thread: Schema.optional(ScriptedWorkflowThreadRef),
  output: Schema.optional(boundedJson(8 * KIB, "An output schema")),
  corrections: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(8)),
  model: Schema.optional(Schema.String),
  title: Schema.optional(boundedText(MAX_SCRIPTED_WORKFLOW_TITLE_BYTES, "A title")),
  timeoutMs: PositiveInt.check(Schema.isLessThanOrEqualTo(MAX_SCRIPTED_WORKFLOW_DURATION_MS)),
});
export type ScriptedWorkflowAgentRequest = typeof ScriptedWorkflowAgentRequest.Type;

/** A signal wait's journaled request. */
export const ScriptedWorkflowSignalWaitRequest = Schema.Struct({
  signal: Schema.Literal(true),
  timeoutMs: Schema.optional(ScriptedWorkflowTimeoutMs),
});
export type ScriptedWorkflowSignalWaitRequest = typeof ScriptedWorkflowSignalWaitRequest.Type;

/** A thread wait's journaled request. Its baseline lives in `step-requested`, not here. */
export const ScriptedWorkflowThreadWaitRequest = Schema.Struct({
  thread: ScriptedWorkflowThreadRef,
  until: Schema.Literals(["turn-finished", "done"]),
  timeoutMs: Schema.optional(ScriptedWorkflowTimeoutMs),
});
export type ScriptedWorkflowThreadWaitRequest = typeof ScriptedWorkflowThreadWaitRequest.Type;

const HistoryCondition = Schema.Literals(["review", "merge-queue-removed"]);
export const ScriptedWorkflowPullRequestCondition = Schema.Literals([
  "merged",
  "closed",
  "checks-passed",
  "checks-failed",
  "checks-settled",
  "behind",
  "conflict",
  "review",
  "merge-queue-removed",
  "workflow-approval",
]);
export type ScriptedWorkflowPullRequestCondition = typeof ScriptedWorkflowPullRequestCondition.Type;

const MAX_HISTORY_IDS = 50;
const MAX_APPROVAL_NAMES = 10;
const HistoryIds = Schema.Array(ScriptedWorkflowDigest).check(Schema.isMaxLength(MAX_HISTORY_IDS));

const HistoryEvidence = Schema.Struct({
  kind: Schema.Literal("history"),
  until: HistoryCondition,
  observedAt: UtcTimestamp,
  totalCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  ids: HistoryIds,
  eligibleIds: HistoryIds,
}).check(
  Schema.makeFilter(({ ids, eligibleIds, totalCount }) => {
    const rawIds = new Set(ids);
    return (
      totalCount >= ids.length &&
      rawIds.size === ids.length &&
      new Set(eligibleIds).size === eligibleIds.length &&
      eligibleIds.every((id) => rawIds.has(id))
    );
  }),
);

export const ScriptedWorkflowPullRequestWaitEvidence = Schema.Union([
  HistoryEvidence,
  Schema.Struct({
    kind: Schema.Literal("approvals"),
    until: Schema.Literal("workflow-approval"),
    observedAt: UtcTimestamp,
    head: ScriptedWorkflowDigest,
    names: Schema.Array(ScriptedWorkflowDigest).check(Schema.isMaxLength(MAX_APPROVAL_NAMES)),
  }),
  Schema.Struct({
    kind: Schema.Literal("matched"),
    until: ScriptedWorkflowPullRequestCondition,
    observedAt: UtcTimestamp,
    at: UtcTimestamp,
  }),
  Schema.Struct({
    kind: Schema.Literal("observation-gap"),
    until: HistoryCondition,
    observedAt: UtcTimestamp,
  }),
]);
export type ScriptedWorkflowPullRequestWaitEvidence =
  typeof ScriptedWorkflowPullRequestWaitEvidence.Type;

export const ScriptedWorkflowPullRequestWaitRequest = Schema.Struct({
  pullRequest: Schema.Union([
    ScriptedWorkflowThreadRef,
    PositiveInt.check(Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
    boundedNonEmptyText(MAX_SCRIPTED_WORKFLOW_URL_BYTES, "A pull-request URL"),
  ]),
  until: ScriptedWorkflowPullRequestCondition,
  timeoutMs: Schema.optional(ScriptedWorkflowTimeoutMs),
});
export type ScriptedWorkflowPullRequestWaitRequest =
  typeof ScriptedWorkflowPullRequestWaitRequest.Type;

export const ScriptedWorkflowPullRequestPin = Schema.Struct({
  host: Schema.String.check(
    Schema.isPattern(/^[a-zA-Z0-9.-]+(?::[0-9]+)?$/),
    Schema.isMaxLength(260),
  ),
  owner: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9-]{1,39}$/)),
  name: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_.-]{1,100}$/)),
  number: PositiveInt.check(Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
  nodeId: Schema.optional(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9+/=_-]{1,256}$/))),
});
export type ScriptedWorkflowPullRequestPin = typeof ScriptedWorkflowPullRequestPin.Type;

export const ScriptedWorkflowPullRequestWaitArmed = Schema.Struct({
  runId: ScriptedWorkflowRunId,
  seq: PositiveInt,
  attempt: PositiveInt,
  pin: ScriptedWorkflowPullRequestPin,
});
export type ScriptedWorkflowPullRequestWaitArmed = typeof ScriptedWorkflowPullRequestWaitArmed.Type;

export const ScriptedWorkflowPullRequestWaitObserved = Schema.Struct({
  runId: ScriptedWorkflowRunId,
  seq: PositiveInt,
  attempt: PositiveInt,
  observedAt: UtcTimestamp,
  nodeId: ScriptedWorkflowPullRequestPin.fields.nodeId,
  evidence: Schema.optional(ScriptedWorkflowPullRequestWaitEvidence),
}).check(
  Schema.makeFilter(
    ({ observedAt, evidence }) => evidence === undefined || evidence.observedAt === observedAt,
  ),
);
export type ScriptedWorkflowPullRequestWaitObserved =
  typeof ScriptedWorkflowPullRequestWaitObserved.Type;

/** A start step's journaled request: the child's name and its input. */
export const ScriptedWorkflowStartRequest = Schema.Struct({
  workflow: ScriptedWorkflowName,
  input: boundedJson(MAX_SCRIPTED_WORKFLOW_VALUE_BYTES, "A child's input"),
});
export type ScriptedWorkflowStartRequest = typeof ScriptedWorkflowStartRequest.Type;

export const ScriptedWorkflowStepRequested = Schema.Struct({
  runId: ScriptedWorkflowRunId,
  seq: PositiveInt,
  attempt: PositiveInt,
  kind: ScriptedWorkflowStepKind,
  form: ScriptedWorkflowCallForm,
  name: ScriptedWorkflowStepName,
  argsDigest: ScriptedWorkflowDigest,
  /** The whole redacted request. Every launch uses it, never live arguments, so recovery needs no worker. */
  request: boundedJson(MAX_SCRIPTED_WORKFLOW_REQUEST_BYTES, "A step's request"),
  deadline: Schema.optional(UtcTimestamp),
  baseline: Schema.optional(ScriptedWorkflowWaitBaseline),
});
export type ScriptedWorkflowStepRequested = typeof ScriptedWorkflowStepRequested.Type;

export const ScriptedWorkflowCommandResult = Schema.Struct({
  termination: Schema.Literals(["exited", "timed-out", "cancelled"]),
  exitCode: Schema.NullOr(Schema.Int),
  output: boundedText(16 * KIB, "Command output"),
  truncated: Schema.Boolean,
  durationMs: NonNegativeInt,
  cleanupUncertain: Schema.Boolean,
});
export type ScriptedWorkflowCommandResult = typeof ScriptedWorkflowCommandResult.Type;

/** A command has one send per attempt and never occupies an agent turn slot. */
export const ScriptedWorkflowCommandProgress = Schema.Struct({
  runId: ScriptedWorkflowRunId,
  seq: PositiveInt,
  attempt: PositiveInt,
  operationId: Schema.String.check(Schema.isGUID()),
  progress: Schema.Union([
    Schema.Struct({
      stage: Schema.Literal("confirmation"),
      bindingDigest: ScriptedWorkflowDigest,
      detail: boundedText(48 * KIB, "A command confirmation"),
    }),
    Schema.Struct({
      stage: Schema.Literal("answered"),
      choice: Schema.Literals(["Run", "Skip"]),
      answeredAt: UtcTimestamp,
      by: ScriptedWorkflowPrincipal,
    }),
    Schema.Struct({ stage: Schema.Literal("claimed"), bindingDigest: ScriptedWorkflowDigest }),
    Schema.Struct({ stage: Schema.Literal("spawned") }),
    Schema.Struct({
      stage: Schema.Literal("ended"),
      result: ScriptedWorkflowCommandResult,
      outsideContent: Schema.Boolean,
    }),
    Schema.Struct({
      stage: Schema.Literals(["unsent", "uncertain"]),
      message: boundedText(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES, "A command launch failure"),
    }),
  ]),
});
export type ScriptedWorkflowCommandProgress = typeof ScriptedWorkflowCommandProgress.Type;

const ClaimFields = {
  runId: ScriptedWorkflowRunId,
  seq: PositiveInt,
  attempt: PositiveInt,
  slot: ScriptedWorkflowSlot,
  claim: PositiveInt,
} as const;

export const ScriptedWorkflowLaunchClaimed = Schema.Struct({
  ...ClaimFields,
  identity: ScriptedWorkflowLaunchIdentity,
});
export type ScriptedWorkflowLaunchClaimed = typeof ScriptedWorkflowLaunchClaimed.Type;

/** Journaled before the refusal takes effect. At most one per claim. */
export const ScriptedWorkflowLaunchRefused = Schema.Struct({
  ...ClaimFields,
  cause: ScriptedWorkflowRefusedCause,
  phase: ScriptedWorkflowRefusalPhase,
  by: Schema.Literals(["fence", "receiver"]),
});
export type ScriptedWorkflowLaunchRefused = typeof ScriptedWorkflowLaunchRefused.Type;

export const ScriptedWorkflowLaunchAccepted = Schema.Struct({
  ...ClaimFields,
  receipt: ScriptedWorkflowLaunchReceipt,
  acceptedAt: UtcTimestamp,
});
export type ScriptedWorkflowLaunchAccepted = typeof ScriptedWorkflowLaunchAccepted.Type;

// The reason list grows in place, with no version bump, because no run journal has been released.
export const ScriptedWorkflowLaunchUnsent = Schema.Struct({
  ...ClaimFields,
  /** `answer`: the receiver refused. `absent`: a complete read with no send in flight found nothing. */
  proof: Schema.Literals(["answer", "absent"]),
  reason: ScriptedWorkflowRefusalReason,
  message: Schema.optional(boundedText(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES, "A message")),
});
export type ScriptedWorkflowLaunchUnsent = typeof ScriptedWorkflowLaunchUnsent.Type;

export const ScriptedWorkflowLaunchUncertain = Schema.Struct({
  ...ClaimFields,
  message: boundedText(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES, "A message"),
});
export type ScriptedWorkflowLaunchUncertain = typeof ScriptedWorkflowLaunchUncertain.Type;

export const ScriptedWorkflowOutputAccepted = Schema.Struct({
  ...ClaimFields,
  value: boundedJson(MAX_SCRIPTED_WORKFLOW_AGENT_OUTPUT_BYTES, "Agent output"),
  /** The thread's outside-content mark, read when the output was accepted. */
  outsideContent: Schema.Boolean,
});
export type ScriptedWorkflowOutputAccepted = typeof ScriptedWorkflowOutputAccepted.Type;

export const ScriptedWorkflowTurnEnded = Schema.Struct({
  ...ClaimFields,
  outcome: ScriptedWorkflowTurnOutcome,
  refusedBecause: Schema.optional(ScriptedWorkflowRefusedCause),
  /** The receiver's own end time, which the time rule compares with the deadline. */
  endedAt: UtcTimestamp,
  resetAt: Schema.optional(UtcTimestamp),
  resetValid: Schema.optional(Schema.Boolean),
  outputErrors: Schema.optional(
    boundedText(MAX_SCRIPTED_WORKFLOW_OUTPUT_ERRORS_BYTES, "Output errors"),
  ),
  holdDetail: Schema.optional(
    boundedText(MAX_SCRIPTED_WORKFLOW_HOLD_DETAIL_BYTES, "A hold detail"),
  ),
});
export type ScriptedWorkflowTurnEnded = typeof ScriptedWorkflowTurnEnded.Type;

export const ScriptedWorkflowAnswer = Schema.Struct({
  requestId: ScriptedWorkflowIdText,
  choice: boundedNonEmptyText(MAX_SCRIPTED_WORKFLOW_CHOICE_BYTES, "A choice"),
  reason: Schema.optional(boundedText(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES, "A reason")),
  answeredAt: UtcTimestamp,
  by: ScriptedWorkflowPrincipal,
});
export type ScriptedWorkflowAnswer = typeof ScriptedWorkflowAnswer.Type;

export const ScriptedWorkflowSignal = Schema.Struct({
  signalId: ScriptedWorkflowKey,
  waitId: ScriptedWorkflowIdText,
  valueDigest: ScriptedWorkflowDigest,
  receivedAt: UtcTimestamp,
  by: Schema.optional(ScriptedWorkflowBy),
});
export type ScriptedWorkflowSignal = typeof ScriptedWorkflowSignal.Type;

export const ScriptedWorkflowStepSettled = Schema.Struct({
  runId: ScriptedWorkflowRunId,
  seq: PositiveInt,
  attempt: PositiveInt,
  outcome: ScriptedWorkflowStepOutcome,
  failure: Schema.optional(ScriptedWorkflowTryOutcome),
  /** Raw. An agent step's value lives in its `output-accepted`. */
  value: Schema.optional(boundedJson(MAX_SCRIPTED_WORKFLOW_VALUE_BYTES, "A step's value")),
  reply: Schema.optional(boundedText(MAX_SCRIPTED_WORKFLOW_REPLY_BYTES, "A reply")),
  truncated: Schema.optional(Schema.Boolean),
  reason: Schema.optional(boundedText(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES, "A reason")),
  answer: Schema.optional(ScriptedWorkflowAnswer),
  closedBy: Schema.optional(Schema.Literals(["answer", "withdraw", "deadline"])),
  signal: Schema.optional(ScriptedWorkflowSignal),
  finishedAt: Schema.optional(UtcTimestamp),
});
export type ScriptedWorkflowStepSettled = typeof ScriptedWorkflowStepSettled.Type;

export const ScriptedWorkflowOutsideContentMarked = Schema.Struct({
  runId: ScriptedWorkflowRunId,
  source: ScriptedWorkflowOutsideContentSource,
});
export type ScriptedWorkflowOutsideContentMarked = typeof ScriptedWorkflowOutsideContentMarked.Type;

export const ScriptedWorkflowLabelled = Schema.Struct({
  runId: ScriptedWorkflowRunId,
  title: Schema.optional(boundedText(MAX_SCRIPTED_WORKFLOW_TITLE_BYTES, "A title")),
  subject: Schema.optional(boundedText(MAX_SCRIPTED_WORKFLOW_URL_BYTES, "A subject link")),
  tags: Schema.optional(
    Schema.Array(boundedText(MAX_SCRIPTED_WORKFLOW_TAG_BYTES, "A tag")).check(
      Schema.isMaxLength(MAX_SCRIPTED_WORKFLOW_TAGS),
    ),
  ),
});
export type ScriptedWorkflowLabelled = typeof ScriptedWorkflowLabelled.Type;

export const ScriptedWorkflowRunPaused = Schema.Struct({
  runId: ScriptedWorkflowRunId,
  reason: ScriptedWorkflowPauseReason,
  seq: Schema.optional(PositiveInt),
  attempt: Schema.optional(PositiveInt),
  slot: Schema.optional(ScriptedWorkflowSlot),
  message: boundedText(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES, "A message"),
  resetAt: Schema.optional(UtcTimestamp),
  /** An agent step's time left, measured from the record that caused the pause. */
  remainingMs: Schema.optional(NonNegativeInt),
});
export type ScriptedWorkflowRunPaused = typeof ScriptedWorkflowRunPaused.Type;

export const ScriptedWorkflowContinueScheduled = Schema.Struct({
  runId: ScriptedWorkflowRunId,
  /** The version of the `run-paused` this answers. */
  pausedAt: PositiveInt,
  commandId: Schema.optional(ScriptedWorkflowKey),
  at: UtcTimestamp,
  cause: Schema.Literals(["person", "default"]),
});
export type ScriptedWorkflowContinueScheduled = typeof ScriptedWorkflowContinueScheduled.Type;

export const ScriptedWorkflowContinued = Schema.Struct({
  runId: ScriptedWorkflowRunId,
  pausedAt: PositiveInt,
  commandId: Schema.optional(ScriptedWorkflowKey),
  cause: Schema.Literals(["person", "usage-reset"]),
  action: Schema.Literals(["resume", "continuation-turn"]),
  seq: Schema.optional(PositiveInt),
  attempt: Schema.optional(PositiveInt),
  slot: Schema.optional(ScriptedWorkflowSlot),
  deadline: Schema.optional(UtcTimestamp),
});
export type ScriptedWorkflowContinued = typeof ScriptedWorkflowContinued.Type;

export const ScriptedWorkflowReauthorized = Schema.Struct({
  runId: ScriptedWorkflowRunId,
  answers: Schema.Union([
    Schema.Struct({ pausedAt: PositiveInt }),
    Schema.Struct({ definitionEpoch: NonNegativeInt }),
  ]),
  commandId: ScriptedWorkflowKey,
  principal: ScriptedWorkflowPrincipal,
  revisionId: ScriptedWorkflowRevisionId,
  authorizationEpoch: NonNegativeInt,
  snapshot: ScriptedWorkflowApprovalSnapshot,
  factsDigest: ScriptedWorkflowDigest,
  approvalDigest: ScriptedWorkflowDigest,
  deadline: Schema.optional(UtcTimestamp),
});
export type ScriptedWorkflowReauthorized = typeof ScriptedWorkflowReauthorized.Type;

export const ScriptedWorkflowAttemptAuthorized = Schema.Struct({
  runId: ScriptedWorkflowRunId,
  pausedAt: PositiveInt,
  commandId: ScriptedWorkflowKey,
  /** The `seq` of the request this attempt starts again; recovery joins the two by it. */
  seq: PositiveInt,
  attempt: PositiveInt,
  kind: Schema.Literals(["retry", "run-again"]),
  deadline: Schema.optional(UtcTimestamp),
  /** A thread wait's fresh baseline: every newly armed attempt counts finishes from its own arming. */
  baseline: Schema.optional(ScriptedWorkflowWaitBaseline),
});
export type ScriptedWorkflowAttemptAuthorized = typeof ScriptedWorkflowAttemptAuthorized.Type;

export const ScriptedWorkflowCancelRequested = Schema.Struct({
  runId: ScriptedWorkflowRunId,
  by: Schema.optional(ScriptedWorkflowBy),
  commandId: Schema.optional(ScriptedWorkflowKey),
  cause: ScriptedWorkflowCancelCause,
  failure: Schema.optional(ScriptedWorkflowRunFailure),
  reason: Schema.optional(boundedText(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES, "A reason")),
});
export type ScriptedWorkflowCancelRequested = typeof ScriptedWorkflowCancelRequested.Type;

export const ScriptedWorkflowRunEnded = Schema.Struct({
  runId: ScriptedWorkflowRunId,
  outcome: ScriptedWorkflowRunOutcome,
  value: Schema.optional(boundedJson(MAX_SCRIPTED_WORKFLOW_VALUE_BYTES, "A run's result")),
  reason: Schema.optional(boundedText(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES, "A reason")),
});
export type ScriptedWorkflowRunEnded = typeof ScriptedWorkflowRunEnded.Type;

export const ScriptedWorkflowThreadLinkRecorded = Schema.Struct({
  workflowLinkedThreadId: Schema.String.check(Schema.isGUID()),
  runId: ScriptedWorkflowRunId,
  projectId: ProjectId,
  seq: PositiveInt,
  attempt: PositiveInt,
});
export type ScriptedWorkflowThreadLinkRecorded = typeof ScriptedWorkflowThreadLinkRecorded.Type;

export const ScriptedWorkflowReceiptTarget = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("definition"), definitionId: ScriptedWorkflowDefinitionId }),
  Schema.Struct({ kind: Schema.Literal("run"), runId: ScriptedWorkflowRunId }),
  Schema.Struct({
    kind: Schema.Literal("wait"),
    runId: ScriptedWorkflowRunId,
    waitId: ScriptedWorkflowIdText,
  }),
]);
export type ScriptedWorkflowReceiptTarget = typeof ScriptedWorkflowReceiptTarget.Type;

export const ScriptedWorkflowReceiptRecorded = Schema.Struct({
  /** `command` for a person's command id, `signal:<runId>` for a signal. */
  scope: ScriptedWorkflowIdText,
  id: ScriptedWorkflowKey,
  kind: ScriptedWorkflowIdText,
  /** An agent's signal has no person behind it. */
  principal: Schema.Union([ScriptedWorkflowPrincipal, ScriptedWorkflowBy]),
  target: ScriptedWorkflowReceiptTarget,
  valueDigest: ScriptedWorkflowDigest,
  projectId: ProjectId,
  runId: Schema.optional(ScriptedWorkflowRunId),
  definitionId: Schema.optional(ScriptedWorkflowDefinitionId),
  /** The event the command produced. */
  outcome: Schema.Struct({
    aggregateType: ScriptedWorkflowIdText,
    aggregateId: ScriptedWorkflowIdText,
    aggregateVersion: PositiveInt,
  }),
});
export type ScriptedWorkflowReceiptRecorded = typeof ScriptedWorkflowReceiptRecorded.Type;

/** A turn identity a purge released on a surviving thread. */
export const ScriptedWorkflowReleasedTurn = Schema.Union([
  Schema.Struct({
    mode: Schema.Literal(THREAD_ROUTE.folder),
    requestId: Schema.String.check(Schema.isGUID()),
    turnId: Schema.String.check(Schema.isGUID()),
  }),
  Schema.Struct({
    mode: Schema.Literal(THREAD_ROUTE.checkout),
    operationId: Schema.String.check(Schema.isGUID()),
  }),
]);
export type ScriptedWorkflowReleasedTurn = typeof ScriptedWorkflowReleasedTurn.Type;

export const ScriptedWorkflowTurnReleased = Schema.Struct({
  threadId: Schema.String.check(Schema.isGUID()),
  released: Schema.Array(ScriptedWorkflowReleasedTurn).check(
    Schema.isMaxLength(MAX_SCRIPTED_WORKFLOW_RELEASED_TURNS),
  ),
});
export type ScriptedWorkflowTurnReleased = typeof ScriptedWorkflowTurnReleased.Type;

const strict = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  Schema.decodeUnknownSync(schema, STRICT_DECODE_OPTIONS);

export const decodeScriptedWorkflowDefinitionEnabled = strict(ScriptedWorkflowDefinitionEnabled);
export const decodeScriptedWorkflowDefinitionDisabled = strict(ScriptedWorkflowDefinitionDisabled);
export const decodeScriptedWorkflowRunStarted = strict(ScriptedWorkflowRunStarted);
export const decodeScriptedWorkflowThreadLinkRecorded = strict(ScriptedWorkflowThreadLinkRecorded);
export const decodeScriptedWorkflowReceiptRecorded = strict(ScriptedWorkflowReceiptRecorded);
export const decodeScriptedWorkflowTurnReleased = strict(ScriptedWorkflowTurnReleased);
export const decodeScriptedWorkflowAgentRequest = strict(ScriptedWorkflowAgentRequest);
export const decodeScriptedWorkflowAskRequest = strict(ScriptedWorkflowAskRequest);
export const decodeScriptedWorkflowSignalWaitRequest = strict(ScriptedWorkflowSignalWaitRequest);
export const decodeScriptedWorkflowPullRequestWaitRequest = strict(
  ScriptedWorkflowPullRequestWaitRequest,
);
export const decodeScriptedWorkflowPullRequestPin = strict(ScriptedWorkflowPullRequestPin);
export const decodeScriptedWorkflowPullRequestWaitEvidence = strict(
  ScriptedWorkflowPullRequestWaitEvidence,
);
export const decodeScriptedWorkflowThreadWaitRequest = strict(ScriptedWorkflowThreadWaitRequest);
export const decodeScriptedWorkflowStartRequest = strict(ScriptedWorkflowStartRequest);

/** Every run event, by its journal name, with its payload schema. */
export const SCRIPTED_WORKFLOW_RUN_EVENTS = {
  [SCRIPTED_WORKFLOW_EVENT_NAMES.runStarted]: ScriptedWorkflowRunStarted,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.runAdmitted]: ScriptedWorkflowRunAdmitted,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.stepRequested]: ScriptedWorkflowStepRequested,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.commandProgress]: ScriptedWorkflowCommandProgress,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.pullRequestWaitArmed]: ScriptedWorkflowPullRequestWaitArmed,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.pullRequestWaitObserved]: ScriptedWorkflowPullRequestWaitObserved,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.launchClaimed]: ScriptedWorkflowLaunchClaimed,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.launchRefused]: ScriptedWorkflowLaunchRefused,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.launchAccepted]: ScriptedWorkflowLaunchAccepted,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.launchUnsent]: ScriptedWorkflowLaunchUnsent,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.launchUncertain]: ScriptedWorkflowLaunchUncertain,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.outputAccepted]: ScriptedWorkflowOutputAccepted,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.turnEnded]: ScriptedWorkflowTurnEnded,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.stepSettled]: ScriptedWorkflowStepSettled,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.outsideContent]: ScriptedWorkflowOutsideContentMarked,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.labelled]: ScriptedWorkflowLabelled,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.paused]: ScriptedWorkflowRunPaused,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.continueScheduled]: ScriptedWorkflowContinueScheduled,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.continued]: ScriptedWorkflowContinued,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.reauthorized]: ScriptedWorkflowReauthorized,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.attemptAuthorized]: ScriptedWorkflowAttemptAuthorized,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.cancelRequested]: ScriptedWorkflowCancelRequested,
  [SCRIPTED_WORKFLOW_EVENT_NAMES.runEnded]: ScriptedWorkflowRunEnded,
} as const;

/**
 * A run event as the domain folds it: its name without the prefix and
 * version, its payload, the aggregate version it landed at, and its durable
 * time, which the time rule compares with deadlines.
 */
export type ScriptedWorkflowRunEvent =
  | ScriptedWorkflowRunEventOf<"run-started", ScriptedWorkflowRunStarted>
  | ScriptedWorkflowRunEventOf<"run-admitted", ScriptedWorkflowRunAdmitted>
  | ScriptedWorkflowRunEventOf<"step-requested", ScriptedWorkflowStepRequested>
  | ScriptedWorkflowRunEventOf<"command-progress", ScriptedWorkflowCommandProgress>
  | ScriptedWorkflowRunEventOf<"pull-request-wait-armed", ScriptedWorkflowPullRequestWaitArmed>
  | ScriptedWorkflowRunEventOf<
      "pull-request-wait-observed",
      ScriptedWorkflowPullRequestWaitObserved
    >
  | ScriptedWorkflowRunEventOf<"launch-claimed", ScriptedWorkflowLaunchClaimed>
  | ScriptedWorkflowRunEventOf<"launch-refused", ScriptedWorkflowLaunchRefused>
  | ScriptedWorkflowRunEventOf<"launch-accepted", ScriptedWorkflowLaunchAccepted>
  | ScriptedWorkflowRunEventOf<"launch-unsent", ScriptedWorkflowLaunchUnsent>
  | ScriptedWorkflowRunEventOf<"launch-uncertain", ScriptedWorkflowLaunchUncertain>
  | ScriptedWorkflowRunEventOf<"output-accepted", ScriptedWorkflowOutputAccepted>
  | ScriptedWorkflowRunEventOf<"turn-ended", ScriptedWorkflowTurnEnded>
  | ScriptedWorkflowRunEventOf<"step-settled", ScriptedWorkflowStepSettled>
  | ScriptedWorkflowRunEventOf<"outside-content", ScriptedWorkflowOutsideContentMarked>
  | ScriptedWorkflowRunEventOf<"labelled", ScriptedWorkflowLabelled>
  | ScriptedWorkflowRunEventOf<"paused", ScriptedWorkflowRunPaused>
  | ScriptedWorkflowRunEventOf<"continue-scheduled", ScriptedWorkflowContinueScheduled>
  | ScriptedWorkflowRunEventOf<"continued", ScriptedWorkflowContinued>
  | ScriptedWorkflowRunEventOf<"reauthorized", ScriptedWorkflowReauthorized>
  | ScriptedWorkflowRunEventOf<"attempt-authorized", ScriptedWorkflowAttemptAuthorized>
  | ScriptedWorkflowRunEventOf<"cancel-requested", ScriptedWorkflowCancelRequested>
  | ScriptedWorkflowRunEventOf<"run-ended", ScriptedWorkflowRunEnded>;

export interface ScriptedWorkflowRunEventOf<N extends string, P> {
  readonly name: N;
  readonly payload: P;
  readonly version: number;
  readonly occurredAt: UtcTimestamp;
}

export const SCRIPTED_WORKFLOW_RUN_EVENT_SHORT_NAMES: Readonly<
  Record<keyof typeof SCRIPTED_WORKFLOW_RUN_EVENTS, ScriptedWorkflowRunEvent["name"]>
> = {
  [SCRIPTED_WORKFLOW_EVENT_NAMES.runStarted]: "run-started",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.runAdmitted]: "run-admitted",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.stepRequested]: "step-requested",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.commandProgress]: "command-progress",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.pullRequestWaitArmed]: "pull-request-wait-armed",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.pullRequestWaitObserved]: "pull-request-wait-observed",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.launchClaimed]: "launch-claimed",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.launchRefused]: "launch-refused",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.launchAccepted]: "launch-accepted",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.launchUnsent]: "launch-unsent",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.launchUncertain]: "launch-uncertain",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.outputAccepted]: "output-accepted",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.turnEnded]: "turn-ended",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.stepSettled]: "step-settled",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.outsideContent]: "outside-content",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.labelled]: "labelled",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.paused]: "paused",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.continueScheduled]: "continue-scheduled",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.continued]: "continued",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.reauthorized]: "reauthorized",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.attemptAuthorized]: "attempt-authorized",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.cancelRequested]: "cancel-requested",
  [SCRIPTED_WORKFLOW_EVENT_NAMES.runEnded]: "run-ended",
};

// ---------------------------------------------------------------------------
// Worker IPC. JSON lines over stdin and stdout, decoded on both sides.

/** A call as the worker reports it; the host compares it with the journaled step at `seq`. */
export const ScriptedWorkflowCall = Schema.Struct({
  seq: PositiveInt,
  kind: ScriptedWorkflowStepKind,
  form: ScriptedWorkflowCallForm,
  name: Schema.String,
  argsDigest: ScriptedWorkflowDigest,
});
export type ScriptedWorkflowCall = typeof ScriptedWorkflowCall.Type;

export const ScriptedWorkflowHostMessage = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("load"),
    mode: Schema.Literals(["describe", "execute"]),
    source: Schema.String,
    input: Schema.optional(Schema.Unknown),
    origin: Schema.optional(
      Schema.Union([
        Schema.Struct({ kind: Schema.Literals(["person", "agent", "parent"]) }),
        ScriptedWorkflowTriggerOrigin,
      ]),
    ),
  }),
  Schema.Struct({ type: Schema.Literal("begin") }),
  Schema.Struct({ type: Schema.Literal("recorded"), seq: PositiveInt, result: Schema.Unknown }),
  Schema.Struct({ type: Schema.Literal("run-callback"), seq: PositiveInt, attempt: PositiveInt }),
  Schema.Struct({ type: Schema.Literal("open"), seq: PositiveInt }),
  Schema.Struct({ type: Schema.Literal("new"), seq: PositiveInt }),
  Schema.Struct({ type: Schema.Literal("diverged") }),
  Schema.Struct({ type: Schema.Literal("stop") }),
  Schema.Struct({ type: Schema.Literal("result"), seq: PositiveInt, result: Schema.Unknown }),
]);
export type ScriptedWorkflowHostMessage = typeof ScriptedWorkflowHostMessage.Type;

export const ScriptedWorkflowWorkerMessage = Schema.Union([
  Schema.Struct({ type: Schema.Literal("ready") }),
  Schema.Struct({ type: Schema.Literal("described"), declaration: Schema.Unknown }),
  Schema.Struct({ type: Schema.Literal("call"), call: ScriptedWorkflowCall }),
  Schema.Struct({ type: Schema.Literal("args"), seq: PositiveInt, args: Schema.Unknown }),
  Schema.Struct({
    type: Schema.Literal("callback-result"),
    seq: PositiveInt,
    outcome: Schema.Literals(["done", "failed"]),
    value: Schema.optional(Schema.Unknown),
    reason: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("idle"),
    openSeq: Schema.optional(PositiveInt),
    callback: Schema.optional(Schema.Boolean),
    /** The sequence of the last host answer the worker received; an older idle is ignored. */
    answered: NonNegativeInt,
  }),
  Schema.Struct({
    type: Schema.Literal("log"),
    // Four times the line the host keeps: it redacts with its own secrets, then cuts.
    line: boundedText(4 * KIB, "A log line"),
  }),
  Schema.Struct({
    type: Schema.Literal("label"),
    title: Schema.optional(Schema.String),
    subject: Schema.optional(Schema.String),
    tags: Schema.optional(Schema.Array(Schema.String)),
  }),
  Schema.Struct({
    type: Schema.Literal("finished"),
    outcome: Schema.Literals(["completed", "stopped", "skipped"]),
    value: Schema.optional(Schema.Unknown),
    reason: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("script-error"),
    kind: ScriptedWorkflowRunFailureKind,
    message: Schema.String,
  }),
]);
export type ScriptedWorkflowWorkerMessage = typeof ScriptedWorkflowWorkerMessage.Type;

export const decodeScriptedWorkflowHostMessage = strict(ScriptedWorkflowHostMessage);
export const decodeScriptedWorkflowWorkerMessage = strict(ScriptedWorkflowWorkerMessage);

const RUN_EVENT_DECODERS = new Map(
  Object.entries(SCRIPTED_WORKFLOW_RUN_EVENTS).map(([eventName, schema]) => [
    eventName,
    Schema.decodeUnknownSync(schema as Schema.Codec<unknown>, STRICT_DECODE_OPTIONS),
  ]),
);

/** A journaled run event in the form the domain folds; undefined for a name this module does not own. */
export function decodeScriptedWorkflowRunEvent(input: {
  readonly eventName: string;
  readonly payload: unknown;
  readonly aggregateVersion: number;
  readonly occurredAt: UtcTimestamp;
}): ScriptedWorkflowRunEvent | undefined {
  const decode = RUN_EVENT_DECODERS.get(input.eventName);
  const name = (SCRIPTED_WORKFLOW_RUN_EVENT_SHORT_NAMES as Readonly<Record<string, string>>)[
    input.eventName
  ];
  if (decode === undefined || name === undefined) return undefined;
  return {
    name,
    payload: decode(input.payload),
    version: input.aggregateVersion,
    occurredAt: input.occurredAt,
  } as ScriptedWorkflowRunEvent;
}

import { Schema } from "effect";
import {
  AutomationIntervalMinutes,
  AutomationId,
  AutomationFinishWaitRecord,
  AutomationLifecycle,
  AutomationRunNowRequestId,
  AutomationTrigger,
  AutomationLocalTime,
  AutomationWeekdays,
  AutomationMissedRunPolicy,
  AutomationThreadFinishedTrigger,
} from "./automation";
import {
  AutomationEventSourceCheckpoint,
  AutomationIntegrationEventTrigger,
} from "./automationEvents";
import {
  AutomationFileActivityWindowLimit,
  AutomationFileArrivalTrigger,
  AutomationFileSourceSummary,
  AutomationSourceDigest,
} from "./automationFileArrival";
import { AggregateVersion, UtcTimestamp } from "./events";
import { AutomationFinishWaitId } from "./automationThreadFinished";
import { NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

export const ScriptedWorkflowProposedSchedule = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("once"),
    at: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)),
  }),
  Schema.Struct({ kind: Schema.Literal("interval"), minutes: AutomationIntervalMinutes }),
  Schema.Struct({
    kind: Schema.Literal("weekly-local"),
    weekdays: AutomationWeekdays,
    localTime: AutomationLocalTime,
  }),
]);
export const ScriptedWorkflowProposedSchedules = Schema.Array(
  ScriptedWorkflowProposedSchedule,
).check(Schema.isMaxLength(16));

const ThreadFinished = Schema.Struct({
  kind: Schema.Literal("thread-finished"),
  targetThreadId: AutomationThreadFinishedTrigger.fields.targetThreadId,
  targetMode: AutomationThreadFinishedTrigger.fields.targetMode,
  targetProjectId: AutomationThreadFinishedTrigger.fields.targetProjectId,
  targetMemberId: AutomationThreadFinishedTrigger.fields.targetMemberId,
  condition: AutomationThreadFinishedTrigger.fields.condition,
});

export const ScriptedWorkflowTriggerChoices = Schema.Array(
  Schema.Struct({
    trigger: Schema.Union([
      ScriptedWorkflowProposedSchedule,
      AutomationFileArrivalTrigger,
      AutomationIntegrationEventTrigger,
      ThreadFinished,
    ]),
    missedRunPolicy: Schema.optionalKey(AutomationMissedRunPolicy),
    input: Schema.optionalKey(Schema.Json),
  }),
).check(Schema.isMaxLength(16));
export type ScriptedWorkflowTriggerChoices = typeof ScriptedWorkflowTriggerChoices.Type;

export const ScriptedWorkflowTriggerPlan = Schema.Struct({
  generation: PositiveInt,
  timeZone: Schema.String,
  anchorAt: UtcTimestamp,
  items: ScriptedWorkflowTriggerChoices,
});
export type ScriptedWorkflowTriggerPlan = typeof ScriptedWorkflowTriggerPlan.Type;
export const decodeScriptedWorkflowTriggerChoices = Schema.decodeUnknownSync(
  ScriptedWorkflowTriggerChoices,
  STRICT_DECODE_OPTIONS,
);
export const decodeScriptedWorkflowProposedSchedules = Schema.decodeUnknownSync(
  ScriptedWorkflowProposedSchedules,
  STRICT_DECODE_OPTIONS,
);

const ControlFields = {
  automationId: AutomationId,
  expectedVersion: AggregateVersion,
} as const;

export const ScriptedWorkflowTriggerControl = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("repair-trigger-source"),
    ...ControlFields,
    sourceIdentity: AutomationSourceDigest,
    observationRevision: NonNegativeInt,
  }),
  Schema.Struct({
    kind: Schema.Literal("rearm-file-automation"),
    ...ControlFields,
    sourceIdentity: AutomationSourceDigest,
    observationRevision: PositiveInt,
    batchDigest: AutomationSourceDigest,
    disposition: Schema.Literals(["skip", "run-once"]),
  }),
  Schema.Struct({
    kind: Schema.Literal("change-file-automation-activity-window"),
    ...ControlFields,
    change: Schema.Union([
      Schema.Struct({
        kind: Schema.Literal("raise"),
        activityWindowLimit: AutomationFileActivityWindowLimit,
      }),
      Schema.Struct({ kind: Schema.Literal("clear") }),
    ]),
  }),
  Schema.Struct({ kind: Schema.Literal("arm-finish-wait"), ...ControlFields }),
  Schema.Struct({
    kind: Schema.Literal("cancel-finish-wait"),
    ...ControlFields,
    waitId: AutomationFinishWaitId,
  }),
  Schema.Struct({
    kind: Schema.Literal("run-missed-finish-wait"),
    ...ControlFields,
    waitId: AutomationFinishWaitId,
    runNowRequestId: AutomationRunNowRequestId,
  }),
]);
export type ScriptedWorkflowTriggerControl = typeof ScriptedWorkflowTriggerControl.Type;

export const ScriptedWorkflowTriggerView = Schema.Struct({
  generation: NonNegativeInt,
  timeZone: Schema.optionalKey(Schema.String),
  anchorAt: Schema.optionalKey(Schema.String),
  items: ScriptedWorkflowTriggerChoices,
  incomplete: Schema.Boolean,
  bindings: Schema.Array(
    Schema.Struct({
      id: AutomationId,
      version: AggregateVersion,
      trigger: AutomationTrigger,
      lifecycle: AutomationLifecycle,
      fileSource: Schema.optional(AutomationFileSourceSummary),
      omittedHeldFiles: Schema.optionalKey(PositiveInt),
      eventSource: Schema.optional(
        Schema.Struct({
          sourceIdentity: AutomationSourceDigest,
          observationRevision: NonNegativeInt,
          pendingCount: NonNegativeInt,
          phase: AutomationEventSourceCheckpoint.fields.phase,
          reason: AutomationEventSourceCheckpoint.fields.reason,
        }),
      ),
      finishWait: Schema.optional(AutomationFinishWaitRecord),
    }),
  ),
});
export type ScriptedWorkflowTriggerView = typeof ScriptedWorkflowTriggerView.Type;

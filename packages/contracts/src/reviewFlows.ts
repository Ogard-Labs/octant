import { Schema } from "effect";
import { NATIVE_HARNESS_BUILT_IN_SLOTS, NativeHarnessSlotId } from "./nativeHarnessRouting";
import { ProjectId } from "./projects";
import {
  NonEmptyTrimmedString,
  NonNegativeInt,
  PositiveInt,
  STRICT_DECODE_OPTIONS,
} from "./schemaPrimitives";

/**
 * Review flows: the stages a person wants a kind of change to go through, and
 * the model role that does each. They are one settings record on this host and
 * reach a thread only as guidance. The rules (what a flow is, who changes it,
 * what a thread is told) are in the Review flows design.
 */

/**
 * Fixed field sizes. Each protects stored data or the turn's context, not a
 * hard line. A name is shown in a stage box and a row label, and a flow's name
 * is journaled on every worker started with it. A "when" line and a note are
 * journaled with every save and carried in the block of every session that
 * reads it. How many flows, steps, stages and checks there may be is the
 * person's setting (`ReviewFlowsBounds`).
 */
export const MAX_REVIEW_FLOW_NAME_LENGTH = 40;
export const MAX_REVIEW_FLOW_WHEN_LENGTH = 120;
export const MAX_REVIEW_FLOW_NOTE_LENGTH = 160;

/** The worker roles a Build stage may name: Quick edit, Builder and Hard problems. */
export const REVIEW_FLOW_BUILD_MODEL_ROLES: ReadonlyArray<NativeHarnessSlotId> = [
  NATIVE_HARNESS_BUILT_IN_SLOTS.quick,
  NATIVE_HARNESS_BUILT_IN_SLOTS.default,
  NATIVE_HARNESS_BUILT_IN_SLOTS.deep,
];

export const ReviewFlowsBoundName = Schema.Literals([
  "flows",
  "stepsPerFlow",
  "stagesPerStep",
  "otherChecks",
  "blockCharacters",
  "fixesAfterFailedCheck",
]);
export type ReviewFlowsBoundName = typeof ReviewFlowsBoundName.Type;

/**
 * The person's bounds: each has a default and no ceiling. The first five
 * bound what is saved and are at least 1. The sixth is how many times the
 * block tells a builder to fix and rerun a failed check, and may be 0.
 */
export const ReviewFlowsBounds = Schema.Struct({
  flows: Schema.optional(PositiveInt),
  stepsPerFlow: Schema.optional(PositiveInt),
  stagesPerStep: Schema.optional(PositiveInt),
  otherChecks: Schema.optional(PositiveInt),
  /** The whole block as a thread receives it, in characters. */
  blockCharacters: Schema.optional(PositiveInt),
  fixesAfterFailedCheck: Schema.optional(NonNegativeInt),
});
export type ReviewFlowsBounds = typeof ReviewFlowsBounds.Type;

/** What each bound reads as until the person sets it. */
export const DEFAULT_REVIEW_FLOWS_BOUNDS: Readonly<Record<ReviewFlowsBoundName, number>> = {
  flows: 12,
  stepsPerFlow: 8,
  stagesPerStep: 3,
  otherChecks: 8,
  blockCharacters: 6_000,
  fixesAfterFailedCheck: 1,
};

/** Which threads read flows: a coordinator and its workers, or every Code thread as well. */
export const ReviewFlowsUseIn = Schema.Literals(["coordinator-threads", "every-code-thread"]);
export type ReviewFlowsUseIn = typeof ReviewFlowsUseIn.Type;
export const DEFAULT_REVIEW_FLOWS_USE_IN: ReviewFlowsUseIn = "coordinator-threads";

/**
 * How the person's own text and the Build role are checked. A stored document
 * holds them to the fixed sizes. A save carries them unchecked, so the server
 * can say which field is wrong where a decoder could only say "malformed".
 */
interface DocumentFields {
  readonly name: Schema.String;
  readonly when: Schema.String;
  readonly note: Schema.String;
  readonly buildModelRole: typeof NativeHarnessSlotId;
}

function documentSchemas(fields: DocumentFields) {
  const stage = Schema.Union([
    /** The work itself. A flow has exactly one, alone in its step. */
    Schema.Struct({
      kind: Schema.Literal("build"),
      modelRole: fields.buildModelRole,
    }),
    /** A check a helper does on the model role named. */
    Schema.Struct({
      kind: Schema.Literal("role-check"),
      name: fields.name,
      /** The role's id in model roles. The role may be removed while the stage names it. */
      modelRole: NativeHarnessSlotId,
      /** What to check. */
      note: Schema.optional(fields.note),
    }),
    /** A check the thread the person talks to does itself. */
    Schema.Struct({
      kind: Schema.Literal("lead-check"),
      name: fields.name,
      note: Schema.optional(fields.note),
    }),
  ]);
  const flow = Schema.Struct({
    name: fields.name,
    /** One line saying when the flow applies. */
    when: fields.when,
    /** Marks the default flow, used when no other clearly fits. Absent on every other flow. */
    default: Schema.optional(Schema.Literal(true)),
    /** Steps in order. The stages of one step run side by side. */
    steps: Schema.Array(Schema.Array(stage)),
  });
  /** A check outside the flows, used when its line applies, whatever the flow. */
  const otherCheck = Schema.Struct({
    name: fields.name,
    when: fields.when,
    modelRole: NativeHarnessSlotId,
  });
  const document = Schema.Struct({
    flows: Schema.Array(flow),
    otherChecks: Schema.Array(otherCheck),
    /** An absent bound reads as its default. */
    bounds: Schema.optional(ReviewFlowsBounds),
    /** Absent reads as coordinator threads. */
    useFlowsIn: Schema.optional(ReviewFlowsUseIn),
  });
  return { stage, flow, otherCheck, document };
}

const oneLine = Schema.isPattern(/^[^\n\r]*$/);

/**
 * A name as the record stores it. A worker's thread record and a proposal
 * carry a flow's name in this shape, copied from the record by the host.
 */
export const ReviewFlowName = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(MAX_REVIEW_FLOW_NAME_LENGTH),
  oneLine,
);
export type ReviewFlowName = typeof ReviewFlowName.Type;

const stored = documentSchemas({
  name: ReviewFlowName,
  when: Schema.String.check(Schema.isMaxLength(MAX_REVIEW_FLOW_WHEN_LENGTH), oneLine),
  note: Schema.String.check(Schema.isMaxLength(MAX_REVIEW_FLOW_NOTE_LENGTH), oneLine),
  buildModelRole: NativeHarnessSlotId.check(
    Schema.makeFilter((modelRole) => REVIEW_FLOW_BUILD_MODEL_ROLES.includes(modelRole)),
  ),
});

const sent = documentSchemas({
  name: Schema.String,
  when: Schema.String,
  note: Schema.String,
  buildModelRole: NativeHarnessSlotId,
});

export const ReviewFlowStage = stored.stage;
export type ReviewFlowStage = typeof ReviewFlowStage.Type;
export const ReviewFlow = stored.flow;
export type ReviewFlow = typeof ReviewFlow.Type;
export const ReviewFlowOtherCheck = stored.otherCheck;
export type ReviewFlowOtherCheck = typeof ReviewFlowOtherCheck.Type;

/** The whole record: the flows, the other checks, the six bounds and Use flows in. */
export const ReviewFlowsDocument = stored.document;
export type ReviewFlowsDocument = typeof ReviewFlowsDocument.Type;

/** What a host with nothing stored reads as, at version 0. */
export const EMPTY_REVIEW_FLOWS_DOCUMENT: ReviewFlowsDocument = { flows: [], otherChecks: [] };

/**
 * A Code Project's own Review flows choice. Off is the only stored value: a
 * Project not listed uses Settings. Off sends no block to any thread of the
 * Project and refuses `flow` on a `start` there.
 */
export const ProjectReviewFlowsChoice = Schema.Literal("off");
export type ProjectReviewFlowsChoice = typeof ProjectReviewFlowsChoice.Type;

/** At most this many Projects may carry their own Review flows choice. */
export const MAX_REVIEW_FLOWS_PROJECT_CHOICES = 256;

/** Per-Project choices, keyed by Project id. */
export const ReviewFlowsByProject = Schema.Record(ProjectId, ProjectReviewFlowsChoice).check(
  Schema.makeFilter((entries) => Object.keys(entries).length <= MAX_REVIEW_FLOWS_PROJECT_CHOICES, {
    message: "Too many Project choices.",
  }),
);
export type ReviewFlowsByProject = typeof ReviewFlowsByProject.Type;

export const REVIEW_FLOWS_AGGREGATE_TYPE = "review-flows";
export const REVIEW_FLOWS_CHANGED = "review-flows.changed@1";

/** The record as changed: every change carries the whole new document. */
export const ReviewFlowsChanged = Schema.Struct({ document: ReviewFlowsDocument });
export type ReviewFlowsChanged = typeof ReviewFlowsChanged.Type;

const RecordVersion = NonNegativeInt;

/** What Settings shows. `canChange` is false where the principal may read but not change. */
export const ReviewFlowsView = Schema.Struct({
  kind: Schema.Literal("review-flows"),
  document: ReviewFlowsDocument,
  /** The record's version; a change names the one it read. */
  version: RecordVersion,
  canChange: Schema.Boolean,
});
export type ReviewFlowsView = typeof ReviewFlowsView.Type;

/** The one command: replace the whole document, bounds and Use flows in included. */
export const ChangeReviewFlows = Schema.Struct({
  expectedVersion: RecordVersion,
  document: sent.document,
});
export type ChangeReviewFlows = typeof ChangeReviewFlows.Type;

export const ReviewFlowsRefusalReason = Schema.Literals([
  "malformed",
  "stale-version",
  "not-the-person",
  "name-empty",
  "text-too-long",
  "name-taken",
  "step-empty",
  "build-missing",
  "build-repeated",
  "build-shares-step",
  "build-role-not-allowed",
  "role-not-offered",
  "bound-exceeded",
]);
export type ReviewFlowsRefusalReason = typeof ReviewFlowsRefusalReason.Type;

const Position = NonNegativeInt;

/**
 * Where in the document that was sent a problem is, so Settings can say it
 * under that field. Positions count from 0.
 */
export const ReviewFlowsPlace = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("flow"),
    flow: Position,
    field: Schema.optional(Schema.Literals(["name", "when"])),
  }),
  Schema.Struct({ kind: Schema.Literal("step"), flow: Position, step: Position }),
  Schema.Struct({
    kind: Schema.Literal("stage"),
    flow: Position,
    step: Position,
    stage: Position,
    field: Schema.optional(Schema.Literals(["name", "note", "modelRole"])),
  }),
  Schema.Struct({
    kind: Schema.Literal("other-check"),
    otherCheck: Position,
    field: Schema.optional(Schema.Literals(["name", "when", "modelRole"])),
  }),
]);
export type ReviewFlowsPlace = typeof ReviewFlowsPlace.Type;

export const ReviewFlowsRefusal = Schema.Struct({
  kind: Schema.Literal("review-flows-refused"),
  reason: ReviewFlowsRefusalReason,
  message: NonEmptyTrimmedString,
  at: Schema.optional(ReviewFlowsPlace),
  /** The bound a save grew past, with `bound-exceeded`. */
  bound: Schema.optional(ReviewFlowsBoundName),
});
export type ReviewFlowsRefusal = typeof ReviewFlowsRefusal.Type;

export const ReviewFlowsResult = Schema.Union([ReviewFlowsView, ReviewFlowsRefusal]);
export type ReviewFlowsResult = typeof ReviewFlowsResult.Type;

export const decodeReviewFlowsDocument = Schema.decodeUnknownSync(
  ReviewFlowsDocument,
  STRICT_DECODE_OPTIONS,
);
export const decodeReviewFlowsChanged = Schema.decodeUnknownSync(
  ReviewFlowsChanged,
  STRICT_DECODE_OPTIONS,
);
export const decodeChangeReviewFlows = Schema.decodeUnknownSync(
  ChangeReviewFlows,
  STRICT_DECODE_OPTIONS,
);
export const decodeReviewFlowsResult = Schema.decodeUnknownSync(
  ReviewFlowsResult,
  STRICT_DECODE_OPTIONS,
);

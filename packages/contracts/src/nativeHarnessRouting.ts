/**
 * Where a native-harness model call goes.
 *
 * Routing is configured by slot, not by job. A slot is an ordered list of
 * candidates, primary first, and every job the harness performs names one
 * slot. One configuration change therefore fixes every job on that slot, and
 * the slot vocabulary stays small while jobs multiply.
 *
 * Nothing here grants anything. A slot entry is a preference the server
 * filters through the same clamps as any other routing — mixed-vendor policy,
 * spend ceilings, parent and mode authority — before a call or a fallback, so
 * a list entry never widens what routing policy allows. Every decision the
 * resolver makes is journaled as a `NativeHarnessRouteDecision`; a model switch
 * is never silent.
 */

import { Schema } from "effect";
import { PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { AggregateVersion, UtcTimestamp } from "./events";
import { HostId } from "./host";
import { MultiModelCandidateRejectionReason } from "./multiModelPool";
import { ProjectId } from "./projects";
import { ProviderInstanceId, ProviderModelId } from "./providers";

/** Same ceiling as a multi-model pool: these are the same candidate lists. */
export const MAX_NATIVE_HARNESS_SLOT_CANDIDATES = 16;
export const MAX_NATIVE_HARNESS_SLOTS = 32;
/**
 * A role's name is shown in a table row, a select and a stage box, and is
 * carried in the review flows block of every session that reads a flow naming
 * the role, so it is one short line.
 */
export const MAX_NATIVE_HARNESS_SLOT_LABEL_LENGTH = 40;

/**
 * Built-in routing slot ids. `plan` and `smol` stay in the wire schema so
 * saved routing configurations and journaled decisions carrying them continue
 * to decode cleanly, even though Settings hides them while no server caller
 * resolves them.
 */
export const NATIVE_HARNESS_BUILT_IN_SLOT_IDS = [
  "default",
  "plan",
  "slow",
  "task",
  "smol",
  "vision",
  "advisor",
  "quick",
  "deep",
] as const;

export const NativeHarnessSlotId = Schema.Trimmed.pipe(
  Schema.check(Schema.isNonEmpty(), Schema.isPattern(/^[a-z][a-z0-9-]{0,63}$/)),
  Schema.brand("NativeHarnessSlotId"),
);
export type NativeHarnessSlotId = typeof NativeHarnessSlotId.Type;

const slotId = Schema.decodeSync(NativeHarnessSlotId, STRICT_DECODE_OPTIONS);

export const NATIVE_HARNESS_BUILT_IN_SLOTS = {
  default: slotId("default"),
  plan: slotId("plan"),
  slow: slotId("slow"),
  task: slotId("task"),
  smol: slotId("smol"),
  vision: slotId("vision"),
  advisor: slotId("advisor"),
  quick: slotId("quick"),
  deep: slotId("deep"),
} as const satisfies Record<(typeof NATIVE_HARNESS_BUILT_IN_SLOT_IDS)[number], NativeHarnessSlotId>;

/**
 * The kinds of model call the harness makes. Jobs resolve to slots through an
 * editable mapping; a new job reuses an existing slot rather than growing the
 * configuration. `planner`, `explorer`, `title`, `summary`, and `compaction`
 * remain in the schema so saved routing bindings continue to decode cleanly,
 * while Settings hides them until the server resolves them.
 */
export const NativeHarnessJob = Schema.Literals([
  "lead",
  "planner",
  "explorer",
  "researcher",
  "implementer",
  "reviewer",
  "title",
  "summary",
  "compaction",
  "image-understanding",
  "advisor",
  "custom",
]);
export type NativeHarnessJob = typeof NativeHarnessJob.Type;

export const NativeHarnessSlotCandidate = Schema.Struct({
  hostId: HostId,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  reasoning: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128))),
});
export type NativeHarnessSlotCandidate = typeof NativeHarnessSlotCandidate.Type;

export function nativeHarnessSlotCandidateKey(candidate: NativeHarnessSlotCandidate): string {
  return `${candidate.hostId}:${candidate.providerInstanceId}:${candidate.modelId}`;
}

function uniqueCandidates(candidates: ReadonlyArray<NativeHarnessSlotCandidate>): boolean {
  return new Set(candidates.map(nativeHarnessSlotCandidateKey)).size === candidates.length;
}

/**
 * An ordered candidate list. The first entry is the primary; the rest are
 * failure fallbacks. `overflowPromotion` is the one explicitly configured
 * larger-context model an oversized request promotes to; it is never walked by
 * the failure chain, because same-sized siblings fail an overflow identically.
 *
 * Two person-set flags ride with the role. `askBeforeUsing` (absent = off)
 * requires confirmation before starting or routing into this role.
 * `continueOnFallback` (absent = on) lets a thread or harness route carry on
 * with the next model when its own stops. Coordinator workers and the harness
 * resolver both read these flags. Absent means the default, so settings
 * stored before the flags existed decode unchanged.
 *
 * `label` is the name the person gave a role of their own, so "Live QA" does
 * not read as `live-qa`. Absent reads as the id. A built-in role keeps its
 * built-in name whatever this holds. The id never changes: renaming a role
 * changes only its label.
 */
export const NativeHarnessSlot = Schema.Struct({
  id: NativeHarnessSlotId,
  label: Schema.optional(
    Schema.Trimmed.check(
      Schema.isNonEmpty(),
      Schema.isMaxLength(MAX_NATIVE_HARNESS_SLOT_LABEL_LENGTH),
      Schema.isPattern(/^[^\n\r]*$/),
    ),
  ),
  candidates: Schema.Array(NativeHarnessSlotCandidate).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_NATIVE_HARNESS_SLOT_CANDIDATES),
    Schema.makeFilter(uniqueCandidates),
  ),
  overflowPromotion: Schema.optional(NativeHarnessSlotCandidate),
  askBeforeUsing: Schema.optional(Schema.Boolean),
  continueOnFallback: Schema.optional(Schema.Boolean),
})
  // A promotion target that already sits in the chain has the same window as
  // the entry that overflowed, so it cannot be the answer to an overflow.
  .check(
    Schema.makeFilter(
      (slot) =>
        slot.overflowPromotion === undefined ||
        !slot.candidates.some(
          (candidate) =>
            nativeHarnessSlotCandidateKey(candidate) ===
            nativeHarnessSlotCandidateKey(slot.overflowPromotion!),
        ),
    ),
  );
export type NativeHarnessSlot = typeof NativeHarnessSlot.Type;

export const NativeHarnessSlotTable = Schema.Array(NativeHarnessSlot).check(
  Schema.isMaxLength(MAX_NATIVE_HARNESS_SLOTS),
  Schema.makeFilter((slots) => new Set(slots.map((slot) => slot.id)).size === slots.length),
);
export type NativeHarnessSlotTable = typeof NativeHarnessSlotTable.Type;

export const NativeHarnessJobSlotBinding = Schema.Struct({
  job: NativeHarnessJob,
  slotId: NativeHarnessSlotId,
});
export type NativeHarnessJobSlotBinding = typeof NativeHarnessJobSlotBinding.Type;

export const NativeHarnessJobSlotMap = Schema.Array(NativeHarnessJobSlotBinding).check(
  Schema.makeFilter(
    (bindings) => new Set(bindings.map((binding) => binding.job)).size === bindings.length,
  ),
);
export type NativeHarnessJobSlotMap = typeof NativeHarnessJobSlotMap.Type;

/**
 * A binding may name a slot the table does not configure. That is not a
 * configuration error: resolution routes the job to `default` and journals an
 * `unconfigured-slot` decision so the warning is visible where it matters.
 */
export const NativeHarnessRoutingConfiguration = Schema.Struct({
  slots: NativeHarnessSlotTable,
  jobSlots: NativeHarnessJobSlotMap,
});
export type NativeHarnessRoutingConfiguration = typeof NativeHarnessRoutingConfiguration.Type;

export const DEFAULT_NATIVE_HARNESS_JOB_SLOTS: ReadonlyArray<NativeHarnessJobSlotBinding> = [
  { job: "lead", slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.default },
  { job: "planner", slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.plan },
  { job: "explorer", slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.task },
  { job: "researcher", slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.task },
  { job: "implementer", slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.default },
  { job: "reviewer", slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.slow },
  { job: "title", slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.smol },
  { job: "summary", slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.smol },
  { job: "compaction", slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.smol },
  { job: "image-understanding", slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.vision },
  { job: "advisor", slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.advisor },
  { job: "custom", slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.default },
];

/**
 * Which model runs a helper started with no named model, in a thread a person
 * starts. A coordinator's helpers and its workers' helpers are routed by model
 * roles whatever this says. A person who asked one thread for a change did
 * not ask Octant to pick other models for it, so the default keeps the helper
 * on the thread's own provider, model and options.
 */
export const HelpersOfStartedThreads = Schema.Literals(["thread-model", "model-roles"]);
export type HelpersOfStartedThreads = typeof HelpersOfStartedThreads.Type;

export const DEFAULT_HELPERS_OF_STARTED_THREADS: HelpersOfStartedThreads = "thread-model";

/**
 * The host default. A Project override may narrow it but never exceed it.
 *
 * A Project override is per role: a slot the override lists replaces the
 * host's slot for that role, and a role it does not list uses the host's.
 *
 * `helpersOfStartedThreads` is the person's choice for every thread they
 * start. Absent means `DEFAULT_HELPERS_OF_STARTED_THREADS`, so settings stored
 * before it existed decode unchanged.
 *
 * `helperModelsPerThread` is the switch that lets one such thread differ: on,
 * a thread's own choice (`ThreadHelperModel`) is read before
 * `helpersOfStartedThreads`. Absent means off, so settings stored before it
 * existed decode unchanged, and a choice kept on a thread is not read.
 */
export const NativeHarnessRoutingSettings = Schema.Struct({
  configuration: NativeHarnessRoutingConfiguration,
  helpersOfStartedThreads: Schema.optional(HelpersOfStartedThreads),
  helperModelsPerThread: Schema.optional(Schema.Boolean),
  version: AggregateVersion,
  updatedAt: UtcTimestamp,
});
export type NativeHarnessRoutingSettings = typeof NativeHarnessRoutingSettings.Type;

/**
 * A fresh host configures no slots. Every job still has a binding, so the
 * first resolution reports `unconfigured-slot` rather than failing silently
 * or inventing a vendor list.
 */
export const DEFAULT_NATIVE_HARNESS_ROUTING_SETTINGS: Omit<
  NativeHarnessRoutingSettings,
  "updatedAt"
> = {
  configuration: { slots: [], jobSlots: DEFAULT_NATIVE_HARNESS_JOB_SLOTS },
  version: 0 as AggregateVersion,
};

export const NativeHarnessProjectRoutingOverride = Schema.Struct({
  projectId: ProjectId,
  configuration: NativeHarnessRoutingConfiguration,
  version: AggregateVersion,
  updatedAt: UtcTimestamp,
});
export type NativeHarnessProjectRoutingOverride = typeof NativeHarnessProjectRoutingOverride.Type;

/**
 * One change to the host's roles. `helpersOfStartedThreads` and
 * `helperModelsPerThread` absent each keep the stored choice, so a change to
 * a role never resets either.
 */
export const UpdateNativeHarnessRoutingSettings = Schema.Struct({
  configuration: NativeHarnessRoutingConfiguration,
  helpersOfStartedThreads: Schema.optional(HelpersOfStartedThreads),
  helperModelsPerThread: Schema.optional(Schema.Boolean),
  expectedVersion: AggregateVersion,
});
export type UpdateNativeHarnessRoutingSettings = typeof UpdateNativeHarnessRoutingSettings.Type;

export const NativeHarnessProjectRoutingCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("set-project-routing-override"),
    projectId: ProjectId,
    configuration: NativeHarnessRoutingConfiguration,
    expectedVersion: AggregateVersion,
  }),
  Schema.Struct({
    kind: Schema.Literal("clear-project-routing-override"),
    projectId: ProjectId,
    expectedVersion: AggregateVersion,
  }),
]);
export type NativeHarnessProjectRoutingCommand = typeof NativeHarnessProjectRoutingCommand.Type;

export const NativeHarnessRoutingCommandResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("routing-settings"),
    settings: NativeHarnessRoutingSettings,
  }),
  Schema.Struct({
    kind: Schema.Literal("project-routing-override"),
    override: NativeHarnessProjectRoutingOverride,
  }),
  Schema.Struct({
    kind: Schema.Literal("project-routing-override-cleared"),
    projectId: ProjectId,
    version: AggregateVersion,
  }),
  Schema.Struct({
    kind: Schema.Literal("routing-refused"),
    reason: Schema.Literals([
      "stale-version",
      "not-authorized",
      "project-not-found",
      "not-a-subset",
    ]),
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
]);
export type NativeHarnessRoutingCommandResult = typeof NativeHarnessRoutingCommandResult.Type;

/** What makes the failure chain step to the next candidate. */
export const NativeHarnessRouteFailureReason = Schema.Literals([
  "rate-limited",
  "endpoint-unavailable",
  "authentication-failed",
  "server-error",
  "timeout",
]);
export type NativeHarnessRouteFailureReason = typeof NativeHarnessRouteFailureReason.Type;

/**
 * Why a walk of a role's models stepped past a candidate. A role may hold any
 * connected provider's model, because coordinator workers run as ordinary Code
 * threads and a helper runs on its own provider's runtime; the harness runs
 * only its own endpoints, so in its own model calls it steps past the rest
 * with `not-harness-runnable` and never runs them itself. A helper's route
 * never carries that reason.
 */
export const NativeHarnessCandidateRejectionReason = Schema.Union([
  MultiModelCandidateRejectionReason,
  Schema.Literal("not-harness-runnable"),
]);
export type NativeHarnessCandidateRejectionReason =
  typeof NativeHarnessCandidateRejectionReason.Type;

export const NativeHarnessRejectedCandidate = Schema.Struct({
  candidate: NativeHarnessSlotCandidate,
  reasons: Schema.Array(NativeHarnessCandidateRejectionReason).check(Schema.isMinLength(1)),
});
export type NativeHarnessRejectedCandidate = typeof NativeHarnessRejectedCandidate.Type;

const RouteDecisionFields = {
  job: NativeHarnessJob,
  decidedAt: UtcTimestamp,
  /** Every candidate the clamps refused before this decision, with why. */
  rejected: Schema.Array(NativeHarnessRejectedCandidate),
} as const;

const PositiveTokens = PositiveInt;

function differentCandidates(decision: {
  readonly candidate: NativeHarnessSlotCandidate;
  readonly from: NativeHarnessSlotCandidate;
}): boolean {
  return (
    nativeHarnessSlotCandidateKey(decision.candidate) !==
    nativeHarnessSlotCandidateKey(decision.from)
  );
}

/**
 * One journaled routing decision. The failure chain and overflow promotion
 * are separate kinds on purpose: an oversized request that walked the failure
 * chain would fail at full price on every same-sized entry.
 */
export const NativeHarnessRouteDecision = Schema.Union([
  Schema.Struct({
    ...RouteDecisionFields,
    kind: Schema.Literal("inherited-parent"),
    /**
     * The job's role slot, which chose nothing: it is unconfigured, or model
     * roles do not apply to the thread. This does not claim a configured
     * selection.
     */
    requestedSlotId: NativeHarnessSlotId,
    candidate: NativeHarnessSlotCandidate,
  }),
  Schema.Struct({
    ...RouteDecisionFields,
    kind: Schema.Literal("primary"),
    slotId: NativeHarnessSlotId,
    candidate: NativeHarnessSlotCandidate,
  }),
  Schema.Struct({
    ...RouteDecisionFields,
    kind: Schema.Literal("failure-fallback"),
    slotId: NativeHarnessSlotId,
    candidate: NativeHarnessSlotCandidate,
    from: NativeHarnessSlotCandidate,
    reason: NativeHarnessRouteFailureReason,
    /** When `from` may be tried again; the chain reverts to the primary then. */
    cooldownUntil: UtcTimestamp,
  }).check(Schema.makeFilter(differentCandidates)),
  Schema.Struct({
    ...RouteDecisionFields,
    kind: Schema.Literal("reverted-to-primary"),
    slotId: NativeHarnessSlotId,
    candidate: NativeHarnessSlotCandidate,
    from: NativeHarnessSlotCandidate,
  }).check(Schema.makeFilter(differentCandidates)),
  Schema.Struct({
    ...RouteDecisionFields,
    kind: Schema.Literal("overflow-promotion"),
    slotId: NativeHarnessSlotId,
    candidate: NativeHarnessSlotCandidate,
    from: NativeHarnessSlotCandidate,
    requiredTokens: PositiveTokens,
    windowTokens: PositiveTokens,
  })
    // Promotion is only honest when the request really did not fit.
    .check(
      Schema.makeFilter(
        (decision) =>
          differentCandidates(decision) && decision.requiredTokens > decision.windowTokens,
      ),
    ),
  Schema.Struct({
    ...RouteDecisionFields,
    kind: Schema.Literal("unconfigured-slot"),
    requestedSlotId: NativeHarnessSlotId,
    slotId: NativeHarnessSlotId,
    candidate: NativeHarnessSlotCandidate,
  })
    // The only sanctioned fallback for a slot nobody configured is `default`;
    // a `default` with no ready candidate is an `unroutable` decision instead.
    .check(
      Schema.makeFilter(
        (decision) =>
          decision.requestedSlotId !== decision.slotId && String(decision.slotId) === "default",
      ),
    ),
  Schema.Struct({
    ...RouteDecisionFields,
    kind: Schema.Literal("unroutable"),
    slotId: NativeHarnessSlotId,
    reason: Schema.Literals([
      "no-eligible-candidate",
      "slot-empty",
      "circuit-open",
      "approval-required",
      "fallback-disabled",
    ]),
  })
    // "No eligible candidate" is a claim about candidates that were seen.
    .check(
      Schema.makeFilter(
        (decision) => decision.reason !== "no-eligible-candidate" || decision.rejected.length > 0,
      ),
    ),
]);
export type NativeHarnessRouteDecision = typeof NativeHarnessRouteDecision.Type;

export const NATIVE_HARNESS_ROUTING_AGGREGATE_TYPE = "native-harness-routing";
export const NATIVE_HARNESS_ROUTING_EVENT_NAMES = {
  settingsUpdated: "native-harness-routing-settings-updated@1",
  projectOverrideSet: "native-harness-routing-project-override-set@1",
  projectOverrideCleared: "native-harness-routing-project-override-cleared@1",
} as const;

export const decodeNativeHarnessSlotId = Schema.decodeUnknownSync(
  NativeHarnessSlotId,
  STRICT_DECODE_OPTIONS,
);
export const decodeNativeHarnessJob = Schema.decodeUnknownSync(
  NativeHarnessJob,
  STRICT_DECODE_OPTIONS,
);
export const decodeNativeHarnessSlotCandidate = Schema.decodeUnknownSync(
  NativeHarnessSlotCandidate,
  STRICT_DECODE_OPTIONS,
);
export const decodeNativeHarnessSlot = Schema.decodeUnknownSync(
  NativeHarnessSlot,
  STRICT_DECODE_OPTIONS,
);
export const decodeNativeHarnessRoutingConfiguration = Schema.decodeUnknownSync(
  NativeHarnessRoutingConfiguration,
  STRICT_DECODE_OPTIONS,
);
export const decodeNativeHarnessRoutingSettings = Schema.decodeUnknownSync(
  NativeHarnessRoutingSettings,
  STRICT_DECODE_OPTIONS,
);
export const decodeNativeHarnessProjectRoutingOverride = Schema.decodeUnknownSync(
  NativeHarnessProjectRoutingOverride,
  STRICT_DECODE_OPTIONS,
);
export const decodeUpdateNativeHarnessRoutingSettings = Schema.decodeUnknownSync(
  UpdateNativeHarnessRoutingSettings,
  STRICT_DECODE_OPTIONS,
);
export const decodeNativeHarnessProjectRoutingCommand = Schema.decodeUnknownSync(
  NativeHarnessProjectRoutingCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeNativeHarnessRoutingCommandResult = Schema.decodeUnknownSync(
  NativeHarnessRoutingCommandResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeNativeHarnessRouteDecision = Schema.decodeUnknownSync(
  NativeHarnessRouteDecision,
  STRICT_DECODE_OPTIONS,
);

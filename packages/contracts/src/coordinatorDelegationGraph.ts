import { Schema } from "effect";
import { AggregateVersion, UtcTimestamp } from "./events";
import { GuidString, NonEmptyTrimmedString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { MAX_CHECKOUT_THREAD_TITLE_LENGTH } from "./checkoutThreads";
import {
  CoordinatorStartingChoice,
  CoordinatorWorkerChoice,
  CoordinatorWorkerRole,
  MAX_COORDINATOR_START_AFTER,
} from "./coordinator";
import { ProjectId } from "./projects";
import { ProviderExecutionPolicy, ProviderInstanceId, ProviderModelId } from "./providers";
import { ThreadId } from "./threadId";

/**
 * Contracts for Coordinator Delegation Preview, first-turn fallback reviews,
 * automatic-start read-only routing records, and the live Worker Dependency
 * Graph (docs/design/coordinator-threads.md).
 *
 * Schema-only: no runtime logic, I/O, or pricing lookup lives here.
 */

const BoundedText = (max: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(max));

const NonNegativeUsd = Schema.Number.check(Schema.isFinite(), Schema.isGreaterThanOrEqualTo(0));
const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/**
 * Estimated additional cost for one proposed assignment. An unknown or
 * unsupported model price stays `unavailable` and is never represented as `$0`.
 */
export const CoordinatorDelegationCostEstimate = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("estimated"),
    amountUsd: NonNegativeUsd,
    lowUsd: NonNegativeUsd,
    highUsd: NonNegativeUsd,
    currency: Schema.Literal("USD"),
    basis: BoundedText(240),
    pricingRevision: BoundedText(32),
    uncertainty: BoundedText(240),
  }),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    reason: BoundedText(240),
  }),
]);
export type CoordinatorDelegationCostEstimate = typeof CoordinatorDelegationCostEstimate.Type;

/**
 * Aggregated additional estimate across proposed assignments. Partial coverage
 * stays explicit so missing model rates are never folded in as zero.
 */
export const CoordinatorPlanCostSummary = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("estimated"),
    totalUsd: NonNegativeUsd,
    lowUsd: NonNegativeUsd,
    highUsd: NonNegativeUsd,
    currency: Schema.Literal("USD"),
    pricedCount: NonNegativeInt,
    totalCount: NonNegativeInt,
    basis: BoundedText(240),
    pricingRevision: BoundedText(32),
    uncertainty: BoundedText(240),
  }),
  Schema.Struct({
    kind: Schema.Literal("partial"),
    totalUsd: NonNegativeUsd,
    lowUsd: NonNegativeUsd,
    highUsd: NonNegativeUsd,
    currency: Schema.Literal("USD"),
    pricedCount: NonNegativeInt,
    unpricedCount: NonNegativeInt,
    totalCount: NonNegativeInt,
    basis: BoundedText(240),
    pricingRevision: BoundedText(32),
    uncertainty: BoundedText(240),
  }),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    unpricedCount: NonNegativeInt,
    totalCount: NonNegativeInt,
    reason: BoundedText(240),
  }),
]);
export type CoordinatorPlanCostSummary = typeof CoordinatorPlanCostSummary.Type;

/**
 * Earlier spend already incurred by completed or running workers, kept separate
 * from proposed work and distinguishing provider-reported charges from
 * API-equivalent estimates and unpriced usage.
 */
export const CoordinatorRecordedSpend = Schema.Struct({
  reportedUsd: Schema.optional(NonNegativeUsd),
  reportedWorkerCount: NonNegativeInt,
  apiEquivalentUsd: Schema.optional(NonNegativeUsd),
  apiEquivalentWorkerCount: NonNegativeInt,
  unpricedWorkerCount: NonNegativeInt,
  currency: Schema.Literal("USD"),
  periodLabel: Schema.optional(BoundedText(120)),
  pricingRevision: Schema.optional(BoundedText(32)),
});
export type CoordinatorRecordedSpend = typeof CoordinatorRecordedSpend.Type;

/**
 * Host-tracked review for replacing an unavailable model on a worker's failed
 * first turn before any output or edits (docs/design/coordinator-threads.md).
 */
export const CoordinatorFallbackReviewStatus = Schema.Literals([
  "pending",
  "running",
  "completed",
  "declined",
  "superseded",
]);
export type CoordinatorFallbackReviewStatus = typeof CoordinatorFallbackReviewStatus.Type;

export const CoordinatorFallbackReview = Schema.Struct({
  fallbackId: GuidString,
  coordinatorThreadId: ThreadId,
  projectId: ProjectId,
  workerThreadId: ThreadId,
  workerTitle: BoundedText(MAX_CHECKOUT_THREAD_TITLE_LENGTH),
  failedOperationId: BoundedText(128),
  failedProviderInstanceId: ProviderInstanceId,
  failedModelId: ProviderModelId,
  failedModelName: BoundedText(256),
  proposedProviderInstanceId: ProviderInstanceId,
  proposedModelId: ProviderModelId,
  proposedModelName: BoundedText(256),
  role: CoordinatorWorkerRole,
  choice: CoordinatorWorkerChoice,
  reasonForConsent: BoundedText(400),
  requiresApproval: Schema.Boolean,
  costEstimate: CoordinatorDelegationCostEstimate,
  status: CoordinatorFallbackReviewStatus,
  version: AggregateVersion,
  createdAt: UtcTimestamp,
  updatedAt: UtcTimestamp,
  startedOperationId: Schema.optional(BoundedText(128)),
  resultNote: Schema.optional(BoundedText(400)),
});
export type CoordinatorFallbackReview = typeof CoordinatorFallbackReview.Type;

export const CoordinatorFallbackCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("approve-first-turn-fallback"),
    coordinatorThreadId: ThreadId,
    fallbackId: GuidString,
    expectedVersion: AggregateVersion,
  }),
  Schema.Struct({
    kind: Schema.Literal("decline-first-turn-fallback"),
    coordinatorThreadId: ThreadId,
    fallbackId: GuidString,
    expectedVersion: AggregateVersion,
  }),
]);
export type CoordinatorFallbackCommand = typeof CoordinatorFallbackCommand.Type;

export const CoordinatorFallbackRefusalReason = Schema.Literals([
  "fallback-not-found",
  "fallback-changed",
  "fallback-already-running",
  "fallback-not-eligible",
  "model-unavailable",
  "worker-changed",
  "turn-not-started",
]);
export type CoordinatorFallbackRefusalReason = typeof CoordinatorFallbackRefusalReason.Type;

export const CoordinatorFallbackOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("started"),
    review: CoordinatorFallbackReview,
  }),
  Schema.Struct({
    status: Schema.Literal("already-running"),
    review: CoordinatorFallbackReview,
    message: NonEmptyTrimmedString,
  }),
  Schema.Struct({
    status: Schema.Literal("declined"),
    review: CoordinatorFallbackReview,
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: CoordinatorFallbackRefusalReason,
    message: NonEmptyTrimmedString,
  }),
]);
export type CoordinatorFallbackOutcome = typeof CoordinatorFallbackOutcome.Type;

/**
 * Read-only record of an automatically started worker's recorded routing and
 * starting choices, shown without pausing work or allowing retroactive edits.
 */
export const CoordinatorAutomaticRoutingRecord = Schema.Struct({
  dispatchMode: Schema.optional(Schema.Literal("automatic")),
  assignmentId: BoundedText(128),
  workerThreadId: ThreadId,
  title: BoundedText(MAX_CHECKOUT_THREAD_TITLE_LENGTH),
  destinationProjectId: ProjectId,
  destinationProjectName: BoundedText(160),
  restricted: Schema.optional(Schema.Literal(true)),
  checkoutKind: Schema.optional(BoundedText(64)),
  branchBase: Schema.optional(BoundedText(256)),
  providerInstanceId: ProviderInstanceId,
  providerName: BoundedText(160),
  modelId: ProviderModelId,
  modelName: BoundedText(256),
  role: Schema.optional(CoordinatorWorkerRole),
  selectionReason: Schema.optional(BoundedText(400)),
  accessLevel: ProviderExecutionPolicy,
  strict: Schema.optional(Schema.Boolean),
  prerequisites: Schema.Array(BoundedText(128)).check(
    Schema.isMaxLength(MAX_COORDINATOR_START_AFTER),
  ),
  recordedAt: UtcTimestamp,
});
export type CoordinatorAutomaticRoutingRecord = typeof CoordinatorAutomaticRoutingRecord.Type;

/**
 * Exact host-known reason why a node has not started or is currently waiting.
 * Explicitly distinguishes missing/failed/archived prerequisites from capacity
 * waits, holds, pending approvals, and pending input requests.
 */
export const CoordinatorWaitingReason = Schema.Struct({
  kind: Schema.Literals([
    "missing-prerequisites",
    "prerequisite-failed",
    "prerequisite-archived",
    "capacity-wait",
    "held",
    "awaiting-approval",
    "pending-request",
  ]),
  message: BoundedText(400),
  prerequisiteIds: Schema.optional(
    Schema.Array(BoundedText(128)).check(Schema.isMaxLength(MAX_COORDINATOR_START_AFTER)),
  ),
});
export type CoordinatorWaitingReason = typeof CoordinatorWaitingReason.Type;

export const CoordinatorDependencyNodeKind = Schema.Literals(["proposal", "queued", "worker"]);
export type CoordinatorDependencyNodeKind = typeof CoordinatorDependencyNodeKind.Type;

export const CoordinatorDependencyNodeStatus = Schema.Literals([
  "proposed",
  "held",
  "queued",
  "working",
  "needs-you",
  "blocked",
  "failed",
  "cancelled",
  "finished",
  "in-review",
  "settled",
]);
export type CoordinatorDependencyNodeStatus = typeof CoordinatorDependencyNodeStatus.Type;

export const CoordinatorNodeDestination = Schema.Struct({
  projectId: ProjectId,
  projectName: BoundedText(160),
  restricted: Schema.optional(Schema.Literal(true)),
  folder: Schema.optional(BoundedText(512)),
  checkout: Schema.optional(BoundedText(128)),
  branchBase: Schema.optional(BoundedText(256)),
});
export type CoordinatorNodeDestination = typeof CoordinatorNodeDestination.Type;

export const CoordinatorNodePullRequestEvidence = Schema.Struct({
  repositoryOwner: BoundedText(128),
  repositoryName: BoundedText(128),
  number: Schema.Int.check(Schema.isGreaterThan(0)),
  state: Schema.Literals(["open", "draft", "merged", "closed"]),
  checks: Schema.optional(Schema.Literals(["passing", "pending", "failing", "unknown"])),
  headSha: Schema.optional(BoundedText(64)),
  checksHeadSha: Schema.optional(BoundedText(64)),
  staleChecksRevision: Schema.optional(Schema.Literal(true)),
});
export type CoordinatorNodePullRequestEvidence = typeof CoordinatorNodePullRequestEvidence.Type;

export const CoordinatorNodePendingRequest = Schema.Struct({
  requestKey: BoundedText(256),
  kind: Schema.Literals(["permission", "question", "escalation"]),
  summary: BoundedText(400),
});
export type CoordinatorNodePendingRequest = typeof CoordinatorNodePendingRequest.Type;

/**
 * One assignment node in the coordinator's live dependency graph.
 * `assignmentId` stays stable as an assignment moves from proposed or queued
 * to dispatched worker. Queued starts and proposals carry no `threadId`.
 */
export const CoordinatorDependencyNode = Schema.Struct({
  assignmentId: BoundedText(128),
  kind: CoordinatorDependencyNodeKind,
  status: CoordinatorDependencyNodeStatus,
  title: BoundedText(MAX_CHECKOUT_THREAD_TITLE_LENGTH),
  summary: Schema.optional(BoundedText(4_000)),
  restricted: Schema.optional(Schema.Literal(true)),
  threadId: Schema.optional(ThreadId),
  proposalId: Schema.optional(GuidString),
  stagedStartId: Schema.optional(GuidString),
  destination: CoordinatorNodeDestination,
  providerInstanceId: Schema.optional(ProviderInstanceId),
  providerName: Schema.optional(BoundedText(160)),
  modelId: Schema.optional(ProviderModelId),
  modelName: Schema.optional(BoundedText(256)),
  role: Schema.optional(CoordinatorWorkerRole),
  selectionReason: Schema.optional(BoundedText(400)),
  accessLevel: Schema.optional(ProviderExecutionPolicy),
  strict: Schema.optional(Schema.Boolean),
  waitingReason: Schema.optional(CoordinatorWaitingReason),
  pendingRequest: Schema.optional(CoordinatorNodePendingRequest),
  hasPartialEdits: Schema.optional(Schema.Boolean),
  changedFilesCount: Schema.optional(NonNegativeInt),
  fallbackReviewId: Schema.optional(GuidString),
  pullRequest: Schema.optional(CoordinatorNodePullRequestEvidence),
  createdAt: Schema.optional(UtcTimestamp),
  updatedAt: Schema.optional(UtcTimestamp),
});
export type CoordinatorDependencyNode = typeof CoordinatorDependencyNode.Type;

/**
 * Directed prerequisite edge from host-recorded assignment facts only:
 * `fromId` (prerequisite) -> `toId` (dependent).
 */
export const CoordinatorDependencyEdge = Schema.Struct({
  fromId: BoundedText(128),
  toId: BoundedText(128),
  kind: Schema.Literal("prerequisite"),
  baseFromDependency: Schema.optional(Schema.Literal(true)),
});
export type CoordinatorDependencyEdge = typeof CoordinatorDependencyEdge.Type;

/**
 * One host-checked `Done when` completion condition with its evidence link.
 * Kept strictly separate from recorded worker prerequisite edges.
 */
export const CoordinatorDoneWhenConditionEvidence = Schema.Struct({
  itemKey: BoundedText(256),
  kind: Schema.Literals(["pull-request-merged", "pull-request-checks-green", "thread-done"]),
  label: BoundedText(256),
  met: Schema.Boolean,
  statusReason: BoundedText(400),
  workerThreadId: Schema.optional(ThreadId),
  repositoryOwner: Schema.optional(BoundedText(128)),
  repositoryName: Schema.optional(BoundedText(128)),
  pullRequestNumber: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  expectedHeadSha: Schema.optional(BoundedText(64)),
  observedHeadSha: Schema.optional(BoundedText(64)),
  staleRevision: Schema.optional(Schema.Literal(true)),
  pendingRequestKey: Schema.optional(BoundedText(256)),
  settled: Schema.optional(Schema.Boolean),
});
export type CoordinatorDoneWhenConditionEvidence = typeof CoordinatorDoneWhenConditionEvidence.Type;

/**
 * Read-only snapshot of a coordinator's live dependency graph, fallback
 * reviews, automatic routing records, recorded spend, and `Done when` evidence.
 */
export const CoordinatorWorkspaceGraphSnapshot = Schema.Struct({
  coordinatorThreadId: ThreadId,
  projectId: ProjectId,
  startingMode: CoordinatorStartingChoice,
  observedAt: UtcTimestamp,
  earlierSpend: CoordinatorRecordedSpend,
  nodes: Schema.Array(CoordinatorDependencyNode),
  edges: Schema.Array(CoordinatorDependencyEdge),
  fallbackReviews: Schema.Array(CoordinatorFallbackReview),
  doneWhen: Schema.Array(CoordinatorDoneWhenConditionEvidence),
  automaticRecords: Schema.Array(CoordinatorAutomaticRoutingRecord),
  stale: Schema.optional(Schema.Literal(true)),
  staleReason: Schema.optional(BoundedText(240)),
});
export type CoordinatorWorkspaceGraphSnapshot = typeof CoordinatorWorkspaceGraphSnapshot.Type;

export const decodeCoordinatorFallbackCommand = Schema.decodeUnknownSync(
  CoordinatorFallbackCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCoordinatorFallbackOutcome = Schema.decodeUnknownSync(
  CoordinatorFallbackOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeCoordinatorWorkspaceGraphSnapshot = Schema.decodeUnknownSync(
  CoordinatorWorkspaceGraphSnapshot,
  STRICT_DECODE_OPTIONS,
);

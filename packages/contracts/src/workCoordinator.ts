import { threadCommandDecoder } from "./threadCommandSchema";
import { Schema } from "effect";
import { personDecides } from "./hostAnswer";
import { NonEmptyTrimmedString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { CoordinatorModelOptions } from "./coordinator";
import { AggregateVersion, UtcTimestamp } from "./events";
import { ProjectId } from "./projects";
import { ProviderInstanceId, ProviderModelId, ProviderModelOptionValues } from "./providers";
import { ProjectWorkingFolderId, ThreadWorkingDirectory } from "./workingDirectory";
import { ThreadId } from "./threadId";
import { CreateFolderThreadCommand, FolderThreadCommandResult } from "./folderThreads";

export const WorkCoordinatorProposalId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("WorkCoordinatorProposalId"),
);
export type WorkCoordinatorProposalId = typeof WorkCoordinatorProposalId.Type;

export const MAX_WORK_COORDINATOR_WORKER_TITLE_LENGTH = 80;
export const MAX_WORK_COORDINATOR_PROPOSAL_INTENT_LENGTH = 4_000;
export const MAX_WORK_COORDINATOR_PROPOSAL_RATIONALE_LENGTH = 1_024;
export const MAX_PENDING_WORK_COORDINATOR_PROPOSALS = 10;

export const WORK_COORDINATOR_AGGREGATE_TYPE = "work-coordinator";
export const WORK_COORDINATOR_PROPOSAL_AGGREGATE_TYPE = "work-coordinator-proposal";

export const WORK_COORDINATOR_EVENT_NAMES = {
  designationUpdated: "folder.coordinator-designation-updated@1",
  proposalUpdated: "folder.coordinator-proposal-updated@1",
} as const;

/** Work guardrail levels a Work coordinator worker may start at (never Plan). */
export const WorkCoordinatorWorkerLevel = Schema.Literals([
  "ask-first",
  "auto-accept-edits",
  "auto",
  "full-access",
]);
export type WorkCoordinatorWorkerLevel = typeof WorkCoordinatorWorkerLevel.Type;

/**
 * Which folder thread, if any, a folder Project has designated as its coordinator.
 * At most one active folder thread per folder Project holds the designation, and it
 * is the only thread in that Project whose agent may propose or start sibling
 * Work worker threads.
 */
export const WorkCoordinatorDesignation = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("designated"),
    projectId: ProjectId,
    coordinatorThreadId: ThreadId,
    designatedAt: UtcTimestamp,
    /** Optional fixed level chosen by the person when designating the coordinator. */
    workerLevel: Schema.optional(WorkCoordinatorWorkerLevel),
  }),
  Schema.Struct({
    kind: Schema.Literal("none"),
    projectId: ProjectId,
    updatedAt: UtcTimestamp,
  }),
]);
export type WorkCoordinatorDesignation = typeof WorkCoordinatorDesignation.Type;

export const WorkCoordinatorWorkerOptions = Schema.Struct({
  providerInstanceId: Schema.optional(ProviderInstanceId),
  modelId: Schema.optional(ProviderModelId),
  modelOptionValues: Schema.optional(ProviderModelOptionValues),
  access: WorkCoordinatorWorkerLevel,
  workingDirectory: Schema.optional(ThreadWorkingDirectory),
  workingFolderId: Schema.optional(ProjectWorkingFolderId),
});
export type WorkCoordinatorWorkerOptions = typeof WorkCoordinatorWorkerOptions.Type;

const WorkCoordinatorProposalFields = {
  id: WorkCoordinatorProposalId,
  projectId: ProjectId,
  coordinatorThreadId: ThreadId,
  title: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(MAX_WORK_COORDINATOR_WORKER_TITLE_LENGTH),
  ),
  intent: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(MAX_WORK_COORDINATOR_PROPOSAL_INTENT_LENGTH),
  ),
  rationale: Schema.optional(
    Schema.Trimmed.check(
      Schema.isNonEmpty(),
      Schema.isMaxLength(MAX_WORK_COORDINATOR_PROPOSAL_RATIONALE_LENGTH),
    ),
  ),
  proposedAt: UtcTimestamp,
  workerOptions: Schema.optional(WorkCoordinatorWorkerOptions),
  /** Host-authored admission; a draft cannot assert that creation did not start. */
  creationAttempt: Schema.optional(
    Schema.Struct({
      threadId: ThreadId,
      status: Schema.Literals(["creating", "failed"]),
      admittedAt: UtcTimestamp,
      message: Schema.optional(
        Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1_024)),
      ),
    }),
  ),
} as const;

/**
 * A coordinator-authored, approval-gated proposal to start one new sibling
 * Work worker thread in the same folder Project. It executes nothing until a
 * person confirms it, and confirming routes creation through the ordinary Work
 * thread creation command.
 */
export const WorkCoordinatorProposal = Schema.Union([
  Schema.Struct({
    ...WorkCoordinatorProposalFields,
    status: Schema.Literal("pending"),
  }),
  Schema.Struct({
    ...WorkCoordinatorProposalFields,
    status: Schema.Literal("confirmed"),
    resolvedAt: UtcTimestamp,
    createdThreadId: ThreadId,
  }),
  Schema.Struct({
    ...WorkCoordinatorProposalFields,
    status: Schema.Literal("declined"),
    resolvedAt: UtcTimestamp,
  }),
]).annotate(personDecides);
export type WorkCoordinatorProposal = typeof WorkCoordinatorProposal.Type;

/** What a Work coordinator's agent passes to `octant_threads` `start`. */
export const WorkCoordinatorStartInput = Schema.Struct({
  operation: Schema.Literal("start"),
  title: WorkCoordinatorProposalFields.title,
  prompt: WorkCoordinatorProposalFields.intent,
  rationale: WorkCoordinatorProposalFields.rationale,
  workingDirectory: Schema.optional(ThreadWorkingDirectory),
  workingFolderId: Schema.optional(ProjectWorkingFolderId),
  providerInstanceId: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  ),
  modelId: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256))),
  reasoning: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64))),
  options: Schema.optional(CoordinatorModelOptions),
  /**
   * Accepts Work levels and Code's `approval-gated` alias (normalized to
   * `ask-first` by policy); `plan` is never valid for a worker.
   */
  level: Schema.optional(
    Schema.Literals(["ask-first", "approval-gated", "auto-accept-edits", "auto", "full-access"]),
  ),
});
export type WorkCoordinatorStartInput = typeof WorkCoordinatorStartInput.Type;

export const WorkCoordinatorCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("designate-work-coordinator-thread"),
    projectId: ProjectId,
    threadId: ThreadId,
    expectedVersion: AggregateVersion,
    workerLevel: Schema.optional(WorkCoordinatorWorkerLevel),
  }),
  Schema.Struct({
    kind: Schema.Literal("undesignate-work-coordinator-thread"),
    projectId: ProjectId,
    expectedVersion: AggregateVersion,
  }),
]);
export type WorkCoordinatorCommand = typeof WorkCoordinatorCommand.Type;

export const WorkCoordinatorDesignationRefusalReason = Schema.Literals([
  "project-unavailable",
  "thread-not-found",
  "thread-in-another-project",
  "thread-archived",
  "thread-is-worker",
  "coordinator-already-designated",
  "no-coordinator-designated",
  "designation-changed",
]);
export type WorkCoordinatorDesignationRefusalReason =
  typeof WorkCoordinatorDesignationRefusalReason.Type;

export const WorkCoordinatorCommandOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("designated"),
    designation: WorkCoordinatorDesignation,
    designationVersion: AggregateVersion,
  }),
  Schema.Struct({
    status: Schema.Literal("undesignated"),
    designation: WorkCoordinatorDesignation,
    designationVersion: AggregateVersion,
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: WorkCoordinatorDesignationRefusalReason,
    message: NonEmptyTrimmedString,
  }),
]);
export type WorkCoordinatorCommandOutcome = typeof WorkCoordinatorCommandOutcome.Type;

export const WorkCoordinatorProposalCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("confirm-work-coordinator-proposal"),
    proposalId: WorkCoordinatorProposalId,
    expectedVersion: AggregateVersion,
    creation: CreateFolderThreadCommand,
  }),
  Schema.Struct({
    kind: Schema.Literal("decline-work-coordinator-proposal"),
    proposalId: WorkCoordinatorProposalId,
    expectedVersion: AggregateVersion,
  }),
]);
export type WorkCoordinatorProposalCommand = typeof WorkCoordinatorProposalCommand.Type;

export const WorkCoordinatorProposalRefusalReason = Schema.Literals([
  "proposal-not-found",
  "proposal-not-pending",
  "creation-project-mismatch",
  "creation-above-proposed-level",
  "proposal-changed",
  "creation-not-started",
]);
export type WorkCoordinatorProposalRefusalReason = typeof WorkCoordinatorProposalRefusalReason.Type;

export const WorkCoordinatorProposalOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("confirmed"),
    proposal: WorkCoordinatorProposal,
    creation: FolderThreadCommandResult,
  }),
  Schema.Struct({
    status: Schema.Literal("declined"),
    proposal: WorkCoordinatorProposal,
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: WorkCoordinatorProposalRefusalReason,
    message: NonEmptyTrimmedString,
  }),
]);
export type WorkCoordinatorProposalOutcome = typeof WorkCoordinatorProposalOutcome.Type;

export const WorkCoordinatorView = Schema.Struct({
  designation: WorkCoordinatorDesignation,
  designationVersion: AggregateVersion,
  proposals: Schema.Array(
    Schema.Struct({
      proposal: WorkCoordinatorProposal,
      proposalVersion: AggregateVersion,
    }),
  ),
});
export type WorkCoordinatorView = typeof WorkCoordinatorView.Type;

export const WorkCoordinatorDesignationUpdated = Schema.Struct({
  kind: Schema.Literal("coordinator-designation-updated"),
  designation: WorkCoordinatorDesignation,
});
export type WorkCoordinatorDesignationUpdated = typeof WorkCoordinatorDesignationUpdated.Type;

export const WorkCoordinatorProposalUpdated = Schema.Struct({
  kind: Schema.Literal("coordinator-proposal-updated"),
  proposal: WorkCoordinatorProposal,
});
export type WorkCoordinatorProposalUpdated = typeof WorkCoordinatorProposalUpdated.Type;

export const decodeWorkCoordinatorProposalId = Schema.decodeUnknownSync(
  WorkCoordinatorProposalId,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkCoordinatorDesignation = Schema.decodeUnknownSync(
  WorkCoordinatorDesignation,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkCoordinatorProposal = Schema.decodeUnknownSync(
  WorkCoordinatorProposal,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkCoordinatorStartInput = Schema.decodeUnknownSync(
  WorkCoordinatorStartInput,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkCoordinatorCommand = Schema.decodeUnknownSync(
  WorkCoordinatorCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkCoordinatorCommandOutcome = Schema.decodeUnknownSync(
  WorkCoordinatorCommandOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkCoordinatorProposalCommand = threadCommandDecoder(
  WorkCoordinatorProposalCommand,
);
export const decodeWorkCoordinatorProposalOutcome = Schema.decodeUnknownSync(
  WorkCoordinatorProposalOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkCoordinatorView = Schema.decodeUnknownSync(
  WorkCoordinatorView,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkCoordinatorDesignationUpdated = Schema.decodeUnknownSync(
  WorkCoordinatorDesignationUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkCoordinatorProposalUpdated = Schema.decodeUnknownSync(
  WorkCoordinatorProposalUpdated,
  STRICT_DECODE_OPTIONS,
);

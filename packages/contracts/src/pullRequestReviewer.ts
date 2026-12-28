/**
 * Pull request reviewer plugin contribution contracts.
 *
 * A pull request reviewer inspects one pushed head of a checkout thread's pull
 * request through narrow, host-mediated ports and produces findings for the
 * host's existing `CodeReviewFinding` contract. Reviewers receive no raw
 * filesystem path, shell handle, or forge token, and the seam never exposes
 * formal forge reviews (approve or request changes).
 */

import { Schema } from "effect";
import { NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { AgentRunId } from "./agentRun";
import { ThreadId } from "./threadId";
import {
  CodeCheckoutId,
  CodeDigest,
  CodeFileId,
  CodeRelativePath,
  CodeReviewFindingId,
} from "./checkoutThreads";
import { CodeOperationId, CodeReviewLocation } from "./codeOperations";
import { AggregateVersion, UtcTimestamp } from "./events";
import { GithubRepositoryName, GithubRepositoryOwner } from "./githubCatalogue";
import { ProjectId } from "./projects";
import { ProviderInstanceId, ProviderModelId } from "./providers";
import { GithubPullRequestNodeId } from "./pullRequestIdentity";

const encoder = new TextEncoder();

const boundedNonEmptyText = (maximumBytes: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.makeFilter(
      (value) => encoder.encode(value).byteLength <= maximumBytes && !value.includes("\u0000"),
    ),
  );

const boundedText = (maximumBytes: number) =>
  Schema.String.check(
    Schema.makeFilter(
      (value) => encoder.encode(value).byteLength <= maximumBytes && !value.includes("\u0000"),
    ),
  );

const GitObjectId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/));

/** Maximum findings one pull request review run may submit. */
export const MAX_PULL_REQUEST_REVIEW_FINDINGS_PER_RUN = 64;
/** Maximum UTF-8 bytes a review prompt handed to a host-mediated review turn may carry. */
export const MAX_PULL_REQUEST_REVIEW_PROMPT_BYTES = 128 * 1024;
/** Maximum UTF-8 bytes a single summary comment posted to a pull request may carry. */
export const MAX_PULL_REQUEST_REVIEW_COMMENT_BYTES = 32 * 1024;
/** Maximum changed files included in one host-verified diff snapshot. */
export const MAX_PULL_REQUEST_REVIEW_DIFF_FILES = 512;
/** Maximum UTF-8 bytes of patch text per changed file in a diff snapshot. */
export const MAX_PULL_REQUEST_REVIEW_FILE_PATCH_BYTES = 256 * 1024;

/** A reviewer as the plugin host names it: the plugin and its component. */
export const PullRequestReviewerId = Schema.String.pipe(
  Schema.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(128),
    Schema.isPattern(/^[a-z0-9][a-z0-9._/-]*$/),
  ),
  Schema.brand("PullRequestReviewerId"),
);
export type PullRequestReviewerId = typeof PullRequestReviewerId.Type;

/** One host-admitted invocation of a pull request reviewer on a specific head. */
export const PullRequestReviewId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("PullRequestReviewId"),
);
export type PullRequestReviewId = typeof PullRequestReviewId.Type;

/** The pull request under review. */
export const PullRequestReviewTarget = Schema.Struct({
  projectId: ProjectId,
  repositoryOwner: GithubRepositoryOwner,
  repositoryName: GithubRepositoryName,
  number: PositiveInt,
  pullRequestNodeId: Schema.optional(GithubPullRequestNodeId),
});
export type PullRequestReviewTarget = typeof PullRequestReviewTarget.Type;

/** The worker thread's route, given as a read-only fact so a reviewer knows what authored the diff. */
export const PullRequestReviewWorkerRoute = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
});
export type PullRequestReviewWorkerRoute = typeof PullRequestReviewWorkerRoute.Type;

/**
 * The model route the person picked for a model-backed reviewer, when one is
 * configured. There is no implicit fallback route: when absent or unusable, a
 * host-mediated review turn refuses honestly.
 */
export const PullRequestReviewRoute = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  effort: Schema.optional(boundedNonEmptyText(64)),
});
export type PullRequestReviewRoute = typeof PullRequestReviewRoute.Type;

/**
 * Host-owned opt-in switches as currently observed for this review. Advisory to
 * the reviewer; the host re-enforces both switches independently on every call.
 */
export const PullRequestReviewOptIns = Schema.Struct({
  postSummaryComment: Schema.Boolean,
  sendBlockingFindingsToWorker: Schema.Boolean,
});
export type PullRequestReviewOptIns = typeof PullRequestReviewOptIns.Type;

/** Immutable host-assembled request describing the exact PR head to review. */
export const PullRequestReviewRequest = Schema.Struct({
  reviewId: PullRequestReviewId,
  target: PullRequestReviewTarget,
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  headSha: GitObjectId,
  baseRef: boundedNonEmptyText(512),
  baseSha: Schema.optional(GitObjectId),
  workerRoute: PullRequestReviewWorkerRoute,
  configuredRoute: Schema.optional(PullRequestReviewRoute),
  optIns: PullRequestReviewOptIns,
});
export type PullRequestReviewRequest = typeof PullRequestReviewRequest.Type;

/** One changed file in a host-verified PR diff snapshot; carries no host filesystem path. */
export const PullRequestReviewDiffFile = Schema.Struct({
  fileId: CodeFileId,
  path: CodeRelativePath,
  fileDigest: CodeDigest,
  status: Schema.Literals(["added", "modified", "deleted", "renamed"]),
  previousPath: Schema.optional(CodeRelativePath),
  patch: Schema.optional(boundedText(MAX_PULL_REQUEST_REVIEW_FILE_PATCH_BYTES)),
  truncated: Schema.optional(Schema.Boolean),
});
export type PullRequestReviewDiffFile = typeof PullRequestReviewDiffFile.Type;

/** Host-verified read-only diff snapshot bound to one exact pull request head. */
export const PullRequestReviewDiffSnapshot = Schema.Struct({
  headSha: GitObjectId,
  baseRef: boundedNonEmptyText(512),
  baseSha: Schema.optional(GitObjectId),
  reviewOperationId: CodeOperationId,
  files: Schema.Array(PullRequestReviewDiffFile).check(
    Schema.isMaxLength(MAX_PULL_REQUEST_REVIEW_DIFF_FILES),
  ),
  truncated: Schema.optional(Schema.Boolean),
});
export type PullRequestReviewDiffSnapshot = typeof PullRequestReviewDiffSnapshot.Type;

/**
 * One finding proposed by a reviewer plugin. The host verifies the path,
 * location, file digest, and diff anchor against the captured PR head before
 * writing a `CodeReviewFinding`, and stamps authorship and provenance itself.
 */
export const PullRequestReviewFindingProposal = Schema.Struct({
  path: CodeRelativePath,
  location: CodeReviewLocation,
  side: Schema.optional(Schema.Literals(["original", "modified"])),
  severity: Schema.Literals(["note", "warning", "error"]),
  summary: boundedNonEmptyText(4_096),
});
export type PullRequestReviewFindingProposal = typeof PullRequestReviewFindingProposal.Type;

/**
 * Why a host-mediated review turn or reviewer invocation was refused. Every
 * reason is explicit so the review pane can tell the person why nothing ran
 * without falling back silently to another model.
 */
export const PullRequestReviewTurnRefusalReason = Schema.Literals([
  "no-route-configured",
  "no-account",
  "route-refused",
  "capacity",
  "spend-ceiling",
  "head-stale",
  "not-effective",
  "unsupported",
]);
export type PullRequestReviewTurnRefusalReason = typeof PullRequestReviewTurnRefusalReason.Type;

/** The settled outcome of one pull request reviewer invocation. */
export const PullRequestReviewOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("completed"),
    findingIds: Schema.Array(CodeReviewFindingId).check(
      Schema.isMaxLength(MAX_PULL_REQUEST_REVIEW_FINDINGS_PER_RUN),
    ),
    runId: Schema.optional(AgentRunId),
    summaryCommentPosted: Schema.optional(Schema.Boolean),
    handedBackToWorker: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    status: Schema.Literal("stale"),
    currentHeadSha: Schema.optional(GitObjectId),
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: PullRequestReviewTurnRefusalReason,
    detail: boundedNonEmptyText(2_048),
  }),
  Schema.Struct({
    status: Schema.Literal("cancelled"),
  }),
  Schema.Struct({
    status: Schema.Literal("failed"),
    detail: boundedNonEmptyText(2_048),
  }),
]);
export type PullRequestReviewOutcome = typeof PullRequestReviewOutcome.Type;

/** Summary of one currently offered pull request reviewer plugin contribution. */
export const OfferedPullRequestReviewerSummary = Schema.Struct({
  reviewerId: PullRequestReviewerId,
  displayName: boundedNonEmptyText(128),
});
export type OfferedPullRequestReviewerSummary = typeof OfferedPullRequestReviewerSummary.Type;

/**
 * Per-Code-Project pull request reviewer settings. Off by default and carries
 * no default model: stays off until a provider and model are explicitly picked.
 */
export const PullRequestReviewProjectSettings = Schema.Struct({
  projectId: ProjectId,
  enabled: Schema.Boolean,
  reviewerId: Schema.optional(PullRequestReviewerId),
  route: Schema.optional(PullRequestReviewRoute),
  postSummaryComment: Schema.Boolean,
  /** The model review guides run on. No default: absent, no guide runs. */
  guideRoute: Schema.optional(PullRequestReviewRoute),
  version: AggregateVersion,
  updatedAt: Schema.optional(UtcTimestamp),
});
export type PullRequestReviewProjectSettings = typeof PullRequestReviewProjectSettings.Type;

/**
 * Per-thread override for pull request review. `inherit` follows the
 * owning checkout Project's setting; `enabled` or `disabled` overrides it for this
 * thread only.
 */
export const PullRequestReviewThreadOverrideMode = Schema.Literals([
  "inherit",
  "enabled",
  "disabled",
]);
export type PullRequestReviewThreadOverrideMode = typeof PullRequestReviewThreadOverrideMode.Type;

export const PullRequestReviewThreadOverride = Schema.Struct({
  threadId: ThreadId,
  mode: PullRequestReviewThreadOverrideMode,
  route: Schema.optional(PullRequestReviewRoute),
  version: AggregateVersion,
  updatedAt: Schema.optional(UtcTimestamp),
});
export type PullRequestReviewThreadOverride = typeof PullRequestReviewThreadOverride.Type;

/** Per-PR opt-in for handing blocking reviewer findings back to the worker thread. */
export const PullRequestReviewPullRequestSettings = Schema.Struct({
  target: PullRequestReviewTarget,
  sendBlockingFindingsToWorker: Schema.Boolean,
  version: AggregateVersion,
  updatedAt: Schema.optional(UtcTimestamp),
});
export type PullRequestReviewPullRequestSettings = typeof PullRequestReviewPullRequestSettings.Type;

/** Journaled state of one pull request reviewer invocation on a specific PR head. */
export const PullRequestReviewRunRecord = Schema.Struct({
  reviewId: PullRequestReviewId,
  reviewerId: PullRequestReviewerId,
  target: PullRequestReviewTarget,
  threadId: ThreadId,
  headSha: GitObjectId,
  currentHeadSha: Schema.optional(GitObjectId),
  status: Schema.Literals(["running", "completed", "stale", "refused", "cancelled", "failed"]),
  route: Schema.optional(PullRequestReviewRoute),
  runId: Schema.optional(AgentRunId),
  findingIds: Schema.Array(CodeReviewFindingId).check(
    Schema.isMaxLength(MAX_PULL_REQUEST_REVIEW_FINDINGS_PER_RUN),
  ),
  summaryCommentPosted: Schema.Boolean,
  handedBackToWorker: Schema.Boolean,
  handBackAttempt: Schema.optional(PositiveInt),
  reason: Schema.optional(PullRequestReviewTurnRefusalReason),
  detail: Schema.optional(boundedNonEmptyText(2_048)),
  startedAt: UtcTimestamp,
  completedAt: Schema.optional(UtcTimestamp),
});
export type PullRequestReviewRunRecord = typeof PullRequestReviewRunRecord.Type;

/** Host-resolved effective reviewer posture for a thread or pull request. */
export const PullRequestReviewEffectiveConfig = Schema.Struct({
  enabled: Schema.Boolean,
  reviewerId: Schema.optional(PullRequestReviewerId),
  route: Schema.optional(PullRequestReviewRoute),
  postSummaryComment: Schema.Boolean,
  sendBlockingFindingsToWorker: Schema.Boolean,
  unavailableReason: Schema.optional(PullRequestReviewTurnRefusalReason),
  unavailableDetail: Schema.optional(boundedNonEmptyText(2_048)),
});
export type PullRequestReviewEffectiveConfig = typeof PullRequestReviewEffectiveConfig.Type;

export const PullRequestReviewProjectQuery = Schema.Struct({
  projectId: ProjectId,
});
export type PullRequestReviewProjectQuery = typeof PullRequestReviewProjectQuery.Type;

export const PullRequestReviewProjectSettingsCommand = Schema.Struct({
  projectId: ProjectId,
  enabled: Schema.Boolean,
  reviewerId: Schema.optional(PullRequestReviewerId),
  route: Schema.optional(Schema.NullOr(PullRequestReviewRoute)),
  postSummaryComment: Schema.Boolean,
  /** Absent keeps the guide model; null clears it. */
  guideRoute: Schema.optional(Schema.NullOr(PullRequestReviewRoute)),
});
export type PullRequestReviewProjectSettingsCommand =
  typeof PullRequestReviewProjectSettingsCommand.Type;

export const PullRequestReviewProjectView = Schema.Struct({
  settings: PullRequestReviewProjectSettings,
  offeredReviewers: Schema.Array(OfferedPullRequestReviewerSummary).check(Schema.isMaxLength(32)),
});
export type PullRequestReviewProjectView = typeof PullRequestReviewProjectView.Type;

export const PullRequestReviewThreadQuery = Schema.Struct({
  threadId: ThreadId,
});
export type PullRequestReviewThreadQuery = typeof PullRequestReviewThreadQuery.Type;

export const PullRequestReviewThreadOverrideCommand = Schema.Struct({
  threadId: ThreadId,
  mode: PullRequestReviewThreadOverrideMode,
  route: Schema.optional(Schema.NullOr(PullRequestReviewRoute)),
});
export type PullRequestReviewThreadOverrideCommand =
  typeof PullRequestReviewThreadOverrideCommand.Type;

export const PullRequestReviewThreadView = Schema.Struct({
  override: PullRequestReviewThreadOverride,
  projectSettings: PullRequestReviewProjectSettings,
  effective: PullRequestReviewEffectiveConfig,
  latestReview: Schema.optional(PullRequestReviewRunRecord),
  offeredReviewers: Schema.Array(OfferedPullRequestReviewerSummary).check(Schema.isMaxLength(32)),
});
export type PullRequestReviewThreadView = typeof PullRequestReviewThreadView.Type;

export const PullRequestReviewPullRequestQuery = Schema.Struct({
  target: PullRequestReviewTarget,
  threadId: Schema.optional(ThreadId),
});
export type PullRequestReviewPullRequestQuery = typeof PullRequestReviewPullRequestQuery.Type;

export const PullRequestReviewPullRequestSettingsCommand = Schema.Struct({
  target: PullRequestReviewTarget,
  sendBlockingFindingsToWorker: Schema.Boolean,
});
export type PullRequestReviewPullRequestSettingsCommand =
  typeof PullRequestReviewPullRequestSettingsCommand.Type;

export const PullRequestReviewPullRequestView = Schema.Struct({
  settings: PullRequestReviewPullRequestSettings,
  effective: PullRequestReviewEffectiveConfig,
  latestReview: Schema.optional(PullRequestReviewRunRecord),
  handBackAttempts: NonNegativeInt,
});
export type PullRequestReviewPullRequestView = typeof PullRequestReviewPullRequestView.Type;

/** Journal aggregate types and event names for pull request reviewer settings and runs. */
export const PULL_REQUEST_REVIEW_AGGREGATE_TYPES = {
  projectSettings: "pull-request-review-project-settings",
  threadOverride: "pull-request-review-thread-override",
  pullRequestSettings: "pull-request-review-pr-settings",
  run: "pull-request-review-run",
} as const;

export const PULL_REQUEST_REVIEW_EVENT_NAMES = {
  projectSettingsUpdated: "pull-request-review.project-settings-updated@1",
  threadOverrideUpdated: "pull-request-review.thread-override-updated@1",
  pullRequestSettingsUpdated: "pull-request-review.pr-settings-updated@1",
  runStarted: "pull-request-review.run-started@1",
  publicationRecorded: "pull-request-review.publication-recorded@1",
  runRecorded: "pull-request-review.run-recorded@1",
} as const;

export const PullRequestReviewProjectSettingsEvent = Schema.Struct({
  kind: Schema.Literal("pull-request-review-project-settings-updated"),
  projectId: ProjectId,
  enabled: Schema.Boolean,
  reviewerId: Schema.optional(PullRequestReviewerId),
  route: Schema.optional(PullRequestReviewRoute),
  postSummaryComment: Schema.Boolean,
  guideRoute: Schema.optional(PullRequestReviewRoute),
});
export type PullRequestReviewProjectSettingsEvent =
  typeof PullRequestReviewProjectSettingsEvent.Type;

export const PullRequestReviewThreadOverrideEvent = Schema.Struct({
  kind: Schema.Literal("pull-request-review-thread-override-updated"),
  threadId: ThreadId,
  mode: PullRequestReviewThreadOverrideMode,
  route: Schema.optional(PullRequestReviewRoute),
});
export type PullRequestReviewThreadOverrideEvent = typeof PullRequestReviewThreadOverrideEvent.Type;

export const PullRequestReviewPullRequestSettingsEvent = Schema.Struct({
  kind: Schema.Literal("pull-request-review-pr-settings-updated"),
  target: PullRequestReviewTarget,
  sendBlockingFindingsToWorker: Schema.Boolean,
});
export type PullRequestReviewPullRequestSettingsEvent =
  typeof PullRequestReviewPullRequestSettingsEvent.Type;

export const PullRequestReviewRunStartedEvent = Schema.Struct({
  kind: Schema.Literal("pull-request-review-run-started"),
  reviewId: PullRequestReviewId,
  reviewerId: PullRequestReviewerId,
  target: PullRequestReviewTarget,
  threadId: ThreadId,
  headSha: GitObjectId,
  route: Schema.optional(PullRequestReviewRoute),
  startedAt: UtcTimestamp,
});
export type PullRequestReviewRunStartedEvent = typeof PullRequestReviewRunStartedEvent.Type;

export const PullRequestReviewPublicationRecordedEvent = Schema.Struct({
  kind: Schema.Literal("pull-request-review-publication-recorded"),
  reviewId: PullRequestReviewId,
  target: PullRequestReviewTarget,
  threadId: ThreadId,
  headSha: GitObjectId,
  action: Schema.Literals(["summary-comment", "worker-hand-back"]),
  phase: Schema.Literals(["intent", "completed", "failed"]),
  attempt: Schema.optional(PositiveInt),
  occurredAt: UtcTimestamp,
});
export type PullRequestReviewPublicationRecordedEvent =
  typeof PullRequestReviewPublicationRecordedEvent.Type;

export const PullRequestReviewRunRecordedEvent = Schema.Struct({
  kind: Schema.Literal("pull-request-review-run-recorded"),
  record: PullRequestReviewRunRecord,
});
export type PullRequestReviewRunRecordedEvent = typeof PullRequestReviewRunRecordedEvent.Type;

export const decodePullRequestReviewerId = Schema.decodeUnknownSync(
  PullRequestReviewerId,
  STRICT_DECODE_OPTIONS,
);
export const decodePullRequestReviewId = Schema.decodeUnknownSync(
  PullRequestReviewId,
  STRICT_DECODE_OPTIONS,
);
export const decodePullRequestReviewRequest = Schema.decodeUnknownSync(
  PullRequestReviewRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodePullRequestReviewDiffSnapshot = Schema.decodeUnknownSync(
  PullRequestReviewDiffSnapshot,
  STRICT_DECODE_OPTIONS,
);
export const decodePullRequestReviewFindingProposal = Schema.decodeUnknownSync(
  PullRequestReviewFindingProposal,
  STRICT_DECODE_OPTIONS,
);
export const decodePullRequestReviewOutcome = Schema.decodeUnknownSync(
  PullRequestReviewOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodePullRequestReviewProjectQuery = Schema.decodeUnknownSync(
  PullRequestReviewProjectQuery,
  STRICT_DECODE_OPTIONS,
);
export const decodePullRequestReviewProjectSettingsCommand = Schema.decodeUnknownSync(
  PullRequestReviewProjectSettingsCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodePullRequestReviewProjectView = Schema.decodeUnknownSync(
  PullRequestReviewProjectView,
  STRICT_DECODE_OPTIONS,
);
export const decodePullRequestReviewThreadQuery = Schema.decodeUnknownSync(
  PullRequestReviewThreadQuery,
  STRICT_DECODE_OPTIONS,
);
export const decodePullRequestReviewThreadOverrideCommand = Schema.decodeUnknownSync(
  PullRequestReviewThreadOverrideCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodePullRequestReviewThreadView = Schema.decodeUnknownSync(
  PullRequestReviewThreadView,
  STRICT_DECODE_OPTIONS,
);
export const decodePullRequestReviewPullRequestQuery = Schema.decodeUnknownSync(
  PullRequestReviewPullRequestQuery,
  STRICT_DECODE_OPTIONS,
);
export const decodePullRequestReviewPullRequestSettingsCommand = Schema.decodeUnknownSync(
  PullRequestReviewPullRequestSettingsCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodePullRequestReviewPullRequestView = Schema.decodeUnknownSync(
  PullRequestReviewPullRequestView,
  STRICT_DECODE_OPTIONS,
);
export const decodePullRequestReviewRunRecord = Schema.decodeUnknownSync(
  PullRequestReviewRunRecord,
  STRICT_DECODE_OPTIONS,
);

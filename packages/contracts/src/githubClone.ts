import { THREAD_ROUTE } from "./threadProtocol";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { Schema } from "effect";
import {
  GithubRepositoryName,
  GithubRepositoryNodeId,
  GithubRepositoryOwner,
  GithubRepositoryVisibility,
} from "./githubCatalogue";
import { GithubHostname, GithubProfileLogin, GithubProfileRef } from "./githubOnboarding";
import { BindingReceiptId, ProjectId } from "./projects";

export const MAX_GITHUB_CLONE_BATCH_ITEMS = 50;

const SECRETISH =
  /(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,}|bearer\s+|token=|authorization)/i;
const safeText = (limit: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(limit),
    Schema.makeFilter((value) => !SECRETISH.test(value) && !value.includes("\0")),
  );
const isoTimestamp = Schema.String.check(
  Schema.makeFilter((value) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value)),
);
const branchName = safeText(255).check(
  Schema.makeFilter((value) => !/\s/.test(value) && !value.includes("..")),
);

export const GithubCloneRequestId = Schema.String.check(
  Schema.makeFilter((value) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value),
  ),
);
export type GithubCloneRequestId = typeof GithubCloneRequestId.Type;

/**
 * The durable managed-clone lifecycle. `requested` collapses directly into
 * `awaiting-confirmation`: no filesystem or network side effect exists before
 * the user confirms, so the first journaled state is already confirmable.
 * `queued` is a confirmed operation waiting for one of the host's clone slots:
 * a batch confirmation hands every repository to the host at once, and the
 * host, not the window that confirmed, works through them.
 */
export const GithubCloneState = Schema.Literals([
  "awaiting-confirmation",
  "queued",
  "reserved",
  "cloning",
  "verifying",
  "attaching",
  "completed",
  "failed",
  "cancelled",
  "recovery-required",
]);
export type GithubCloneState = typeof GithubCloneState.Type;

export const GithubCloneFailureCode = Schema.Literals([
  "unauthorized",
  "capability-unavailable",
  "stale-read",
  "non-https-git-protocol",
  "invalid-repository-identity",
  "inventory-unavailable",
  "destination-collision",
  "case-fold-collision",
  "path-confinement",
  "reservation-conflict",
  "clone-failed",
  "clone-timeout",
  "wrong-origin",
  "node-identity-mismatch",
  "default-branch-mismatch",
  "bare-repository",
  "submodule-root",
  "worktree-conflict",
  "verification-failed",
  "checkout-failed",
  "promotion-failed",
  "revalidation-failed",
  "binding-unavailable",
  "restart-interrupted",
  "unavailable",
]);
export type GithubCloneFailureCode = typeof GithubCloneFailureCode.Type;

/**
 * A server-derived absolute POSIX path inside the managed inventory. Paths
 * never carry traversal segments, NUL bytes, or credential-shaped material.
 */
const managedPath = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(1024),
  Schema.makeFilter(
    (value) =>
      value.startsWith("/") &&
      !value.includes("\0") &&
      !SECRETISH.test(value) &&
      !value.split("/").some((segment) => segment === "." || segment === ".."),
  ),
);

const destinationDigest = Schema.String.check(
  Schema.makeFilter((value) => /^[a-f0-9]{64}$/.test(value)),
);

export const GithubCloneDestination = Schema.Struct({
  inventoryPath: managedPath,
  destinationPath: managedPath,
  digest: destinationDigest,
});
export type GithubCloneDestination = typeof GithubCloneDestination.Type;

export const GithubCloneRepositoryFacts = Schema.Struct({
  nodeId: GithubRepositoryNodeId,
  owner: GithubRepositoryOwner,
  name: GithubRepositoryName,
  visibility: GithubRepositoryVisibility,
  defaultBranch: Schema.optional(branchName),
  /** An explicitly verified empty repository; there is no object to check out. */
  empty: Schema.optional(Schema.Boolean),
  /** Connected GitHub host for this clone; absent implies github.com. */
  host: Schema.optional(GithubHostname),
  /** Connected `gh` login used for this clone; absent implies the host's active account. */
  accountLogin: Schema.optional(GithubProfileLogin),
});
export type GithubCloneRepositoryFacts = typeof GithubCloneRepositoryFacts.Type;

export const GithubCloneFailure = Schema.Struct({
  code: GithubCloneFailureCode,
  remediation: Schema.optional(safeText(256)),
});
export type GithubCloneFailure = typeof GithubCloneFailure.Type;

/** Bounded, redacted in-flight progress; never journaled and never raw CLI output. */
export const GithubCloneProgress = Schema.Struct({
  phase: Schema.Literals(["cloning", "verifying", "attaching"]),
  message: Schema.optional(safeText(160)),
});
export type GithubCloneProgress = typeof GithubCloneProgress.Type;

export const GithubCloneMode = Schema.Literals(["clone", "attach-existing"]);
export type GithubCloneMode = typeof GithubCloneMode.Type;

/**
 * One durable managed-clone operation. The binding receipt itself is a
 * one-time capability and deliberately absent: journaled state records only
 * the `bindingIssued` fact.
 */
export const GithubCloneOperation = Schema.Struct({
  requestId: GithubCloneRequestId,
  state: GithubCloneState,
  mode: GithubCloneMode,
  repository: GithubCloneRepositoryFacts,
  destination: GithubCloneDestination,
  failure: Schema.optional(GithubCloneFailure),
  bindingIssued: Schema.optional(Schema.Boolean),
  /** The checkout Project the host made from this clone itself, after a batch confirmation. */
  projectId: Schema.optional(ProjectId),
  version: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  requestedAt: isoTimestamp,
  updatedAt: isoTimestamp,
});
export type GithubCloneOperation = typeof GithubCloneOperation.Type;

export const GITHUB_CLONE_AGGREGATE_TYPE = "github-clone";
export const GITHUB_CLONE_REQUESTED = "github.clone-requested@1";
export const GITHUB_CLONE_TRANSITIONED = "github.clone-transitioned@1";

export const GithubCloneRequested = Schema.Struct({
  operation: GithubCloneOperation,
});
export type GithubCloneRequested = typeof GithubCloneRequested.Type;

export const GithubCloneTransitioned = Schema.Struct({
  requestId: GithubCloneRequestId,
  fromState: GithubCloneState,
  toState: GithubCloneState,
  version: Schema.Int.check(Schema.isGreaterThanOrEqualTo(2)),
  failure: Schema.optional(GithubCloneFailure),
  /** Updated verification facts (for example the observed default branch). */
  repository: Schema.optional(GithubCloneRepositoryFacts),
  bindingIssued: Schema.optional(Schema.Boolean),
  projectId: Schema.optional(ProjectId),
});
export type GithubCloneTransitioned = typeof GithubCloneTransitioned.Type;

const RESERVED_CLONE_FOLDER_NAMES = new Set([".octant-incoming", ".octant-quarantine", ".git"]);

export const GithubCloneFolderName = GithubRepositoryName.check(
  Schema.makeFilter((value) => {
    const lower = value.toLowerCase();
    return (
      !RESERVED_CLONE_FOLDER_NAMES.has(lower) && !lower.endsWith(".git") && !lower.endsWith(".")
    );
  }),
);

/**
 * A user-chosen clone destination. The parent folder is named by a one-time
 * host-issued binding receipt (native picker or host folder browser), so the
 * client never sends a path; `folderName` is one strict segment the server
 * validates again before it derives the final destination.
 */
export const GithubCloneDestinationSelection = Schema.Struct({
  parentReceiptId: BindingReceiptId,
  folderName: GithubCloneFolderName,
});
export type GithubCloneDestinationSelection = typeof GithubCloneDestinationSelection.Type;

export const GithubCloneBatchItem = Schema.Struct({
  requestId: GithubCloneRequestId,
  nodeId: GithubRepositoryNodeId,
  expectedOwner: GithubRepositoryOwner,
  expectedName: GithubRepositoryName,
  profile: Schema.optional(GithubProfileRef),
  destination: Schema.optional(GithubCloneDestinationSelection),
});
export type GithubCloneBatchItem = typeof GithubCloneBatchItem.Type;

/**
 * One repository of a confirmed batch, bound to the plan the person saw: the
 * same node identity, the exact previewed destination, and whether it clones
 * or attaches the verified checkout already there.
 */
export const GithubCloneBatchConfirmationItem = Schema.Struct({
  requestId: GithubCloneRequestId,
  nodeId: GithubRepositoryNodeId,
  destinationDigest,
  mode: GithubCloneMode,
  /** The checkout Project's name; absent uses the repository name. */
  projectName: Schema.optional(safeText(255)),
});
export type GithubCloneBatchConfirmationItem = typeof GithubCloneBatchConfirmationItem.Type;

export const GithubCloneCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("request-clone"),
    requestId: GithubCloneRequestId,
    nodeId: GithubRepositoryNodeId,
    expectedOwner: GithubRepositoryOwner,
    expectedName: GithubRepositoryName,
    profile: Schema.optional(GithubProfileRef),
    /**
     * Absent means the host's managed repository inventory derives the
     * destination; present means the person chose the parent folder and name.
     */
    destination: Schema.optional(GithubCloneDestinationSelection),
  }) /**
   * Prepare multiple repositories in one batch. Distinct parent-folder binding
   * receipts are each consumed once for all items in this batch targeting that
   * parent folder, while every repository is still individually observed,
   * checked for collisions, and journaled for confirmation.
   */,
  Schema.Struct({
    kind: Schema.Literal("request-clone-batch"),
    items: Schema.Array(GithubCloneBatchItem).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_GITHUB_CLONE_BATCH_ITEMS),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("confirm-clone"),
    requestId: GithubCloneRequestId,
    nodeId: GithubRepositoryNodeId,
    confirmation: Schema.Literal("confirm-github-managed-clone"),
    destinationDigest,
    /** Defaults to true; false completes the verified clone without issuing a Project binding receipt. */
    issueBinding: Schema.optional(Schema.Boolean),
  }),
  /**
   * Hand a whole confirmed batch to the host. The host queues every item,
   * runs a few at a time, and makes each verified checkout a checkout Project
   * itself, so closing the window that confirmed stops nothing.
   */
  Schema.Struct({
    kind: Schema.Literal("confirm-clone-batch"),
    confirmation: Schema.Literal("confirm-github-managed-clone-batch"),
    items: Schema.Array(GithubCloneBatchConfirmationItem).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_GITHUB_CLONE_BATCH_ITEMS),
    ),
    /** Defaults to true; false keeps every verified clone on disk without a Project. */
    addAsCodeProjects: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    kind: Schema.Literal("cancel-clone"),
    requestId: GithubCloneRequestId,
  }),
  Schema.Struct({
    kind: Schema.Literal("attach-existing"),
    requestId: GithubCloneRequestId,
    nodeId: GithubRepositoryNodeId,
    confirmation: Schema.Literal("confirm-github-attach-existing"),
    destinationDigest,
    issueBinding: Schema.optional(Schema.Boolean),
  }),
]);
export type GithubCloneCommand = typeof GithubCloneCommand.Type;

/** One ordinary checkout Project binding receipt reference, live-response only. */
export const GithubCloneBindingReceipt = Schema.Struct({
  receiptId: Schema.String.check(Schema.makeFilter((value) => /^[A-Za-z0-9_-]{43}$/.test(value))),
  projectType: Schema.Literal(THREAD_ROUTE.checkout),
  expiresAt: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type GithubCloneBindingReceipt = typeof GithubCloneBindingReceipt.Type;

export const GithubCloneRefusalReason = Schema.Literals([
  "unauthorized",
  "capability-unavailable",
  "stale-read",
  "non-https-git-protocol",
  "invalid",
  "conflict",
  "not-found",
  "collision",
  "unavailable",
]);
export type GithubCloneRefusalReason = typeof GithubCloneRefusalReason.Type;

export const GithubCloneBatchItemOutcome = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("operation"),
    operation: GithubCloneOperation,
  }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    reason: GithubCloneRefusalReason,
    remediation: Schema.optional(safeText(256)),
  }),
]);
export type GithubCloneBatchItemOutcome = typeof GithubCloneBatchItemOutcome.Type;

export const GithubCloneBatchItemResult = Schema.Struct({
  requestId: GithubCloneRequestId,
  outcome: GithubCloneBatchItemOutcome,
});
export type GithubCloneBatchItemResult = typeof GithubCloneBatchItemResult.Type;

export const GithubCloneCommandResponse = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("operation"),
    operation: GithubCloneOperation,
    progress: Schema.optional(GithubCloneProgress),
    binding: Schema.optional(GithubCloneBindingReceipt),
  }),
  Schema.Struct({
    kind: Schema.Literal("batch"),
    results: Schema.Array(GithubCloneBatchItemResult).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_GITHUB_CLONE_BATCH_ITEMS),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    reason: GithubCloneRefusalReason,
    remediation: Schema.optional(safeText(256)),
  }),
]);
export type GithubCloneCommandResponse = typeof GithubCloneCommandResponse.Type;

export const GithubCloneOperationList = Schema.Struct({
  operations: Schema.Array(
    Schema.Struct({
      operation: GithubCloneOperation,
      progress: Schema.optional(GithubCloneProgress),
    }),
  ).check(Schema.isMaxLength(100)),
});
export type GithubCloneOperationList = typeof GithubCloneOperationList.Type;

export const decodeGithubCloneCommand = Schema.decodeUnknownSync(
  GithubCloneCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeGithubCloneCommandResponse = Schema.decodeUnknownSync(
  GithubCloneCommandResponse,
  STRICT_DECODE_OPTIONS,
);
export const decodeGithubCloneOperation = Schema.decodeUnknownSync(
  GithubCloneOperation,
  STRICT_DECODE_OPTIONS,
);
export const decodeGithubCloneOperationList = Schema.decodeUnknownSync(
  GithubCloneOperationList,
  STRICT_DECODE_OPTIONS,
);
export const decodeGithubCloneRequested = Schema.decodeUnknownSync(
  GithubCloneRequested,
  STRICT_DECODE_OPTIONS,
);
export const decodeGithubCloneTransitioned = Schema.decodeUnknownSync(
  GithubCloneTransitioned,
  STRICT_DECODE_OPTIONS,
);

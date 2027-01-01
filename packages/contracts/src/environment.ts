import { Schema } from "effect";
import { NonEmptyTrimmedString, NonNegativeInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ThreadId } from "./threadId";
import { CodeCheckoutId } from "./checkoutThreads";
import { AggregateVersion, UtcTimestamp } from "./events";
import { ProjectId } from "./projects";
import { ThreadWorkingDirectory, ApprovedWorkingFolder } from "./workingDirectory";
export {
  MAX_THREAD_WORKING_DIRECTORY_BYTES,
  ThreadWorkingDirectory,
  decodeThreadWorkingDirectory,
} from "./workingDirectory";

const BaseFields = {
  projectId: ProjectId,
  projectName: NonEmptyTrimmedString,
  observedAt: UtcTimestamp,
  threadId: Schema.optional(ThreadId),
  checkoutId: Schema.optional(CodeCheckoutId),
  workingDirectory: Schema.optional(ThreadWorkingDirectory),
  workingFolder: Schema.optional(ApprovedWorkingFolder),
  workingFolderUnavailable: Schema.optional(Schema.Boolean),
  threadVersion: Schema.optional(AggregateVersion),
} as const;

export const GitBranchIdentity = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("named"),
    name: NonEmptyTrimmedString,
  }),
  Schema.Struct({
    kind: Schema.Literal("detached"),
    oid: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/)),
  }),
]);
export type GitBranchIdentity = typeof GitBranchIdentity.Type;

/** How many uncommitted files a checkout's reading names; `changedFileCount` has them all. */
export const MAX_ENVIRONMENT_CHANGED_FILES = 12;

/** One uncommitted file, by its path in the checkout. */
export const EnvironmentChangedFile = Schema.Struct({
  // Git's own path, which may start or end in a space.
  path: Schema.String.check(Schema.isMinLength(1)),
  change: Schema.Literals(["modified", "added", "deleted", "renamed", "untracked", "conflicted"]),
  /** Absent for a file whose lines were not counted: a binary one, or a new one past the bound. */
  insertions: Schema.optional(NonNegativeInt),
  deletions: Schema.optional(NonNegativeInt),
});
export type EnvironmentChangedFile = typeof EnvironmentChangedFile.Type;

export const CheckoutEnvironmentReady = Schema.Struct({
  ...BaseFields,
  status: Schema.Literal("ready"),
  repositoryRoot: NonEmptyTrimmedString,
  worktreeRoot: NonEmptyTrimmedString,
  branch: GitBranchIdentity,
  changes: Schema.Literals(["clean", "dirty"]),
  /**
   * Lines the working tree adds and removes against its own HEAD, the lines of
   * files nobody has added to Git yet included. Absent when
   * the host could not count them, which is not the same as none: a reader is
   * told the tree is dirty either way, and only sees totals that were measured.
   */
  insertions: Schema.optional(NonNegativeInt),
  deletions: Schema.optional(NonNegativeInt),
  /**
   * Set when `insertions` leaves out the lines of some new files: they were
   * past what the host reads for a status, or it could not read them.
   */
  newFilesUncounted: Schema.optional(Schema.Literal(true)),
  /** Uncommitted paths in the working tree; absent when status could not be parsed. */
  changedFileCount: Schema.optional(NonNegativeInt),
  /**
   * The first of those files, for a reader that names what a commit would
   * take. Only a thread's own reading has them, and an older host sends none.
   */
  changedFiles: Schema.optional(
    Schema.Array(EnvironmentChangedFile).check(Schema.isMaxLength(MAX_ENVIRONMENT_CHANGED_FILES)),
  ),
  /**
   * Everything the checkout changes against the branch the thread delivers to,
   * from where the two parted: commits and uncommitted work together, new files
   * included. Absent when that branch is not known here or could not be read.
   */
  branchChanges: Schema.optional(
    Schema.Struct({
      /** The branch as Git names it here: "origin/main", or "main" with no remote copy. */
      baseRef: NonEmptyTrimmedString,
      insertions: NonNegativeInt,
      deletions: NonNegativeInt,
      changedFileCount: NonNegativeInt,
    }),
  ),
  /**
   * Commits on HEAD not yet on its configured upstream branch. Absent when the
   * branch has no upstream or could not be counted, never invented as zero.
   */
  commitsAhead: Schema.optional(NonNegativeInt),
  /**
   * Commits on the delivery remote's branch of the same name that HEAD does
   * not have, counted against the remote-tracking ref the last fetch wrote.
   * Absent when that ref does not exist or could not be counted.
   */
  commitsBehind: Schema.optional(NonNegativeInt),
  /**
   * Why background fetch is not keeping that count current for this
   * checkout's repository. Absent while it runs as set.
   */
  backgroundFetchStopped: Schema.optional(
    Schema.Literals(["off", "no-remote-branch", "auth-failed", "timeout", "backoff"]),
  ),
});
export type CheckoutEnvironmentReady = typeof CheckoutEnvironmentReady.Type;

const EnvironmentFailureFields = {
  ...BaseFields,
  reason: NonEmptyTrimmedString,
} as const;

export const CheckoutEnvironmentObservation = Schema.Union([
  CheckoutEnvironmentReady,
  Schema.Struct({
    ...EnvironmentFailureFields,
    status: Schema.Literal("unavailable"),
    // Git is unavailable, but the host verified this thread's plain folder.
    // Older clients can still read the reason without knowing this field.
    verifiedPlainFolder: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({
    ...EnvironmentFailureFields,
    status: Schema.Literal("failed"),
  }),
]);
export type CheckoutEnvironmentObservation = typeof CheckoutEnvironmentObservation.Type;

export const decodeCheckoutEnvironmentObservation = Schema.decodeUnknownSync(
  CheckoutEnvironmentObservation,
  STRICT_DECODE_OPTIONS,
);

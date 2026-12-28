import { Schema } from "effect";
import { ThreadId } from "./threadId";
import { CodeCheckoutId } from "./checkoutThreads";
import { UtcTimestamp } from "./events";
import { ProjectId } from "./projects";
import { NonEmptyTrimmedString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

const branchRefText = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(255),
  Schema.makeFilter((value) => !/\s/.test(value) && !value.includes("..") && !value.includes("\0")),
);

/** Ceiling on unpushed local branches returned by one host read. */
export const MAX_CODE_BRANCHES_TO_PUSH = 100;

/**
 * One local Git checkout on a named branch whose tracked upstream trails HEAD.
 * Raw host paths never cross this wire contract; callers navigate by `threadId`
 * (opening that thread's Commit/push pane) or `projectId` (opening the Project).
 */
export const CodeBranchToPush = Schema.Struct({
  checkoutId: CodeCheckoutId,
  projectId: ProjectId,
  projectName: NonEmptyTrimmedString,
  branch: branchRefText,
  upstream: branchRefText,
  commitsAhead: Schema.Int.check(Schema.isGreaterThan(0)),
  threadId: Schema.optional(ThreadId),
  threadTitle: Schema.optional(NonEmptyTrimmedString),
  observedAt: UtcTimestamp,
});
export type CodeBranchToPush = typeof CodeBranchToPush.Type;

export const CodeBranchesToPushView = Schema.Struct({
  branches: Schema.Array(CodeBranchToPush).check(Schema.isMaxLength(MAX_CODE_BRANCHES_TO_PUSH)),
  observedAt: UtcTimestamp,
  /**
   * True when the host hit its read bound, timed out, or could not inspect
   * every authorized checkout; an empty `branches` list with `incomplete: true`
   * never means zero local branches have work to push.
   */
  incomplete: Schema.optional(Schema.Boolean),
  failedCount: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
});
export type CodeBranchesToPushView = typeof CodeBranchesToPushView.Type;

export const decodeCodeBranchToPush = Schema.decodeUnknownSync(
  CodeBranchToPush,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeBranchesToPushView = Schema.decodeUnknownSync(
  CodeBranchesToPushView,
  STRICT_DECODE_OPTIONS,
);

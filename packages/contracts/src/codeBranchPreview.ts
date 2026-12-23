import { Schema } from "effect";
import { CodeCheckoutId, CodeDigest, CodeRepositoryId, CodeThreadId } from "./code";
import { boundedNonEmptyText, GitBranchName, GitObjectId } from "./codeOperations";
import { BindingRevisionId, ProjectId } from "./projects";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

/** Ordered local branch choices. Only the host resolves refs, roots and commit IDs. */
const BranchChoice = Schema.Struct({
  threadId: CodeThreadId,
  checkoutId: CodeCheckoutId,
  branch: GitBranchName,
});

const BranchStep = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }));
const BranchCriteria = boundedNonEmptyText(4096);

export const CodeBranchPreviewQuery = Schema.Struct({
  projectId: ProjectId,
  baseBranch: GitBranchName,
  acceptanceCriteria: BranchCriteria,
  sources: Schema.Array(BranchChoice).check(Schema.isMinLength(2), Schema.isMaxLength(6)),
  /** Recheck the exact snapshot the person saw. Never an authorization. */
  expectedRevision: Schema.optional(CodeDigest),
});
export type CodeBranchPreviewQuery = typeof CodeBranchPreviewQuery.Type;

export const CodeBranchPreview = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("preview"),
    revision: CodeDigest,
    projectId: ProjectId,
    bindingRevisionId: BindingRevisionId,
    repositoryId: CodeRepositoryId,
    base: Schema.Struct({ branch: GitBranchName, commit: GitObjectId }),
    acceptanceCriteria: BranchCriteria,
    sources: Schema.Array(
      Schema.Struct({
        ...BranchChoice.fields,
        commit: GitObjectId,
        state: Schema.Literals(["clean", "included"]),
        dependsOn: Schema.Array(BranchStep).check(Schema.isMaxLength(5)),
      }),
    ).check(Schema.isMinLength(2), Schema.isMaxLength(6)),
  }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    message: boundedNonEmptyText(512),
    step: Schema.optional(BranchStep),
  }),
]);
export type CodeBranchPreview = typeof CodeBranchPreview.Type;
export const decodeCodeBranchPreviewQuery = Schema.decodeUnknownSync(
  CodeBranchPreviewQuery,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeBranchPreview = Schema.decodeUnknownSync(
  CodeBranchPreview,
  STRICT_DECODE_OPTIONS,
);

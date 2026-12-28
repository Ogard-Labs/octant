import { Schema } from "effect";
import { UtcTimestamp } from "./events";
import { ImageGenerationScopeId } from "./imageGeneration";
import { ServiceOfferId } from "./serviceOfferEnvelope";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

export const REPO_LESSON_USAGE_AGGREGATE_TYPE = "repo-lesson-usage";
export const REPO_LESSON_PATH = "/api/offers/repo-lesson";
export const MAX_REPO_LESSON_RULE = 200;
export const MAX_REPO_LESSON_CORRECTION = 500;
export const MAX_REPO_LESSON_EXCERPT = 2_000;

const FileName = Schema.Literals(["AGENTS.md", "CLAUDE.md"]);
export type RepoLessonFileName = typeof FileName.Type;
const WorkspaceThreadStream = Schema.Literals(["thread.folder", "thread.checkout"]);
const Rule = Schema.String.check(Schema.isMaxLength(MAX_REPO_LESSON_RULE));
const Correction = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(MAX_REPO_LESSON_CORRECTION),
);
const Excerpt = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(MAX_REPO_LESSON_EXCERPT),
);
const Section = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200));

const Target = {
  path: FileName,
  section: Section,
  branch: Schema.optional(Schema.String),
  reading: Schema.String,
};

export const RepoLessonOffer = Schema.Struct({
  kind: Schema.Literal("repo-lesson"),
  offerId: ServiceOfferId,
  requestedAt: UtcTimestamp,
  threadKind: WorkspaceThreadStream,
  scopeId: ImageGenerationScopeId,
  ...Target,
  rule: Schema.optional(Rule),
});
export type RepoLessonOffer = typeof RepoLessonOffer.Type;
export const decodeRepoLessonOffer = Schema.decodeUnknownSync(
  RepoLessonOffer,
  STRICT_DECODE_OPTIONS,
);

const PreviewId = Schema.String.check(Schema.isGUID());

const RepoLessonRequest = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("teach"),
    threadKind: WorkspaceThreadStream,
    scopeId: ImageGenerationScopeId,
    correction: Correction,
    excerpt: Excerpt,
  }),
  Schema.Struct({ kind: Schema.Literal("preview"), offerId: ServiceOfferId, rule: Rule }),
  Schema.Struct({ kind: Schema.Literal("apply"), offerId: ServiceOfferId, previewId: PreviewId }),
  Schema.Struct({ kind: Schema.Literal("dismiss"), offerId: ServiceOfferId }),
]);
export type RepoLessonRequest = typeof RepoLessonRequest.Type;
export const decodeRepoLessonRequest = Schema.decodeUnknownSync(
  RepoLessonRequest,
  STRICT_DECODE_OPTIONS,
);

export const RepoLessonPreview = Schema.Struct({
  kind: Schema.Literal("lesson-preview"),
  previewId: PreviewId,
  diff: Schema.String,
  ...Target,
});
export type RepoLessonPreview = typeof RepoLessonPreview.Type;

export const RepoLessonResult = Schema.Union([
  RepoLessonPreview,
  Schema.Struct({ kind: Schema.Literal("lesson-proposed") }),
  Schema.Struct({ kind: Schema.Literal("lesson-applied") }),
  Schema.Struct({ kind: Schema.Literal("lesson-dismissed") }),
  Schema.Struct({ kind: Schema.Literal("lesson-refused"), reason: Schema.String }),
]);
export type RepoLessonResult = typeof RepoLessonResult.Type;

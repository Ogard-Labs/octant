import { Schema } from "effect";
import { GuidString } from "./schemaPrimitives";
import { MAX_HARNESS_QUESTION_FILES, MAX_HARNESS_QUESTION_IMAGE_BYTES } from "./providers";

/** Older clients strictly decode questions, so the host advertises files only on opt-in reads. */
export const HARNESS_QUESTION_FILES_MEDIA_TYPE = "application/vnd.octant.question-files+json";

const questionFileDetails = {
  questionId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64)),
  displayName: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255)),
  mediaType: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
};

/** One inline upload. requestId identifies the outer ask, questionId the written answer. */
export const HarnessQuestionFile = Schema.Struct({
  ...questionFileDetails,
  threadId: GuidString,
  // A managed Chat question keeps the provider's bounded tool request id.
  requestId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  data: Schema.String.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(Math.ceil(MAX_HARNESS_QUESTION_IMAGE_BYTES / 3) * 4),
  ),
});
export type HarnessQuestionFile = typeof HarnessQuestionFile.Type;

/** Only these host-issued details survive the call. They cannot be submitted as file handles. */
export const HarnessQuestionFileReceipt = Schema.Struct({
  ...questionFileDetails,
  attachmentId: GuidString,
  byteLength: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type HarnessQuestionFileReceipt = typeof HarnessQuestionFileReceipt.Type;
export const HarnessQuestionFileReceipts = Schema.Array(HarnessQuestionFileReceipt).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_HARNESS_QUESTION_FILES),
);

export const QuestionFileOfferFields = {
  attachmentKinds: Schema.optional(
    Schema.Array(Schema.Literals(["text", "image"])).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(2),
    ),
  ),
  /** An adapter can accept a subset of the four image formats. */
  imageMediaTypes: Schema.optional(
    Schema.Array(Schema.Literals(["image/png", "image/jpeg", "image/gif", "image/webp"])).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(4),
    ),
  ),
};

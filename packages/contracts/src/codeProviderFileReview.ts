import { Schema } from "effect";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ThreadId } from "./threadId";
import { CodeCheckoutId, CodeRelativePath } from "./checkoutThreads";
import {
  ProviderFileReviewDecision,
  ProviderFileReviewRefusalReason,
  ProviderFileReviewScopeId,
  ProviderFileReviewSnapshot,
} from "./providerFileReview";

const scope = { threadId: ThreadId, checkoutId: CodeCheckoutId };
export const CodeProviderFileReviewRequest = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("availability"), ...scope }),
  Schema.Struct({
    kind: Schema.Literal("file"),
    ...scope,
    path: CodeRelativePath,
    scopeId: Schema.optional(ProviderFileReviewScopeId),
  }),
]);
export type CodeProviderFileReviewRequest = typeof CodeProviderFileReviewRequest.Type;
const reviewRevision = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
export const CodeProviderFileReviewDecisionRequest = Schema.Struct({
  kind: Schema.Literal("decide"),
  ...scope,
  path: CodeRelativePath,
  scopeId: ProviderFileReviewScopeId,
  revision: reviewRevision,
  decision: Schema.Literals(["approve", "revert"]),
});
export type CodeProviderFileReviewDecisionRequest =
  typeof CodeProviderFileReviewDecisionRequest.Type;
export const CodeProviderFileReviewRead = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("ready"),
    file: ProviderFileReviewSnapshot,
    revision: Schema.optional(reviewRevision),
    reviewed: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({ status: Schema.Literal("refused"), reason: ProviderFileReviewRefusalReason }),
  Schema.Struct({ status: Schema.Literal("available") }),
]);
export type CodeProviderFileReviewRead = typeof CodeProviderFileReviewRead.Type;
export const decodeCodeProviderFileReviewRequest = Schema.decodeUnknownSync(
  CodeProviderFileReviewRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProviderFileReviewRead = Schema.decodeUnknownSync(
  CodeProviderFileReviewRead,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProviderFileReviewDecisionRequest = Schema.decodeUnknownSync(
  CodeProviderFileReviewDecisionRequest,
  STRICT_DECODE_OPTIONS,
);
export type CodeProviderFileReviewCall =
  | CodeProviderFileReviewRequest
  | CodeProviderFileReviewDecisionRequest;
export type CodeProviderFileReviewResult = CodeProviderFileReviewRead | ProviderFileReviewDecision;
export const decodeCodeProviderFileReviewCall = Schema.decodeUnknownSync(
  Schema.Union([CodeProviderFileReviewRequest, CodeProviderFileReviewDecisionRequest]),
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProviderFileReviewResult = Schema.decodeUnknownSync(
  Schema.Union([CodeProviderFileReviewRead, ProviderFileReviewDecision]),
  STRICT_DECODE_OPTIONS,
);

import { Schema } from "effect";
import { ThreadId } from "./threadId";
import { CodeCheckoutId } from "./checkoutThreads";
import {
  CodeOperationId,
  CheckoutTurnChangedFiles,
  GitObjectId,
  boundedNonEmptyText,
  boundedText,
} from "./codeOperations";
import { UtcTimestamp } from "./events";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

/** The host looks up the starting tree in the thread's own turn history. */
export const CodeChangesSinceMessageQuery = Schema.Struct({
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  turnOperationId: CodeOperationId,
});
export type CodeChangesSinceMessageQuery = typeof CodeChangesSinceMessageQuery.Type;
export const decodeCodeChangesSinceMessageQuery = Schema.decodeUnknownSync(
  CodeChangesSinceMessageQuery,
  STRICT_DECODE_OPTIONS,
);

/** The comparison travels with the read. Neither tree is a restore or review handle. */
export const MAX_CHANGES_SINCE_MESSAGE_BYTES = 256 * 1024;
export const CodeChangesSinceMessageResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("ready"),
    baseline: GitObjectId,
    tree: GitObjectId,
    capturedAt: UtcTimestamp,
    changedFiles: CheckoutTurnChangedFiles,
    diff: Schema.Struct({
      text: boundedText(MAX_CHANGES_SINCE_MESSAGE_BYTES),
      truncated: Schema.Boolean,
    }),
  }),
  Schema.Struct({ status: Schema.Literal("unavailable"), explanation: boundedNonEmptyText(512) }),
]);
export type CodeChangesSinceMessageResult = typeof CodeChangesSinceMessageResult.Type;
export const decodeCodeChangesSinceMessageResult = Schema.decodeUnknownSync(
  CodeChangesSinceMessageResult,
  STRICT_DECODE_OPTIONS,
);

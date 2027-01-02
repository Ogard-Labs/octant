import { THREAD_ROUTE } from "./threadProtocol";
import { ConversationInputPolicy } from "./conversationInputs";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { CodeOperationId, CodeReviewFindingReferences } from "./codeOperations";
import { SideChatDraftReturnReferences } from "./sideChatReturn";
import { Schema } from "effect";
import { OptionalQuestions } from "./questionnaire";
import { CanvasContextSelection, MAX_FOLDERLESS_TURN_CANVAS_SELECTIONS } from "./canvasContext";
import { SendFolderlessTurnCommand } from "./folderlessThreads";
import { CheckoutAttachmentId, MAX_CHECKOUT_TURN_ATTACHMENTS } from "./checkoutThreads";
import { ComputerUseDestinationSelection } from "./desktopLease";
import { AggregateVersion, UtcTimestamp } from "./events";
import { ExtensionSelection } from "./extensions";
import { FileMentionPathInput, MAX_FILE_MENTIONS_PER_TURN } from "./fileMention";
import { MessageSender } from "./messageSender";
import { ThreadRoute } from "./threadRoute";
import { ProviderExecutionPolicy } from "./providers";
import { MentionableThreadId, MAX_THREAD_MENTIONS_PER_TURN } from "./threadMentionIdentity";
import { StartFolderThreadTurnCommand } from "./folderTurns";

export const MAX_THREAD_MESSAGE_QUEUE_ITEMS = 32;
export const MAX_THREAD_MESSAGE_QUEUE_PROMPT_CHARACTERS = 200_000;
export const MAX_THREAD_MESSAGE_QUEUE_ITEM_BYTES = 1024 * 1024;
export const MAX_THREAD_MESSAGE_QUEUE_BYTES = 4 * 1024 * 1024;
export const ThreadQueueMessageId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("ThreadQueueMessageId"),
);
export type ThreadQueueMessageId = typeof ThreadQueueMessageId.Type;
export const ThreadMessageQueueRequestId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("ThreadMessageQueueRequestId"),
);
export type ThreadMessageQueueRequestId = typeof ThreadMessageQueueRequestId.Type;
export const ThreadMessageQueueScope = Schema.Struct({
  mode: ThreadRoute,
  threadId: MentionableThreadId,
});
export type ThreadMessageQueueScope = typeof ThreadMessageQueueScope.Type;
export const ThreadMessageQueuePrompt = Schema.String.check(
  Schema.isMaxLength(MAX_THREAD_MESSAGE_QUEUE_PROMPT_CHARACTERS),
);
const textFields = SendFolderlessTurnCommand.fields;
const folderFields = StartFolderThreadTurnCommand.fields;
export const ThreadMessageQueuePayload = Schema.Union([
  Schema.Struct({
    mode: Schema.Literal(THREAD_ROUTE.text),
    contextInputPolicy: textFields.contextInputPolicy,
    prompt: ThreadMessageQueuePrompt,
    typedByPerson: Schema.optional(Schema.Literal(true)),
    attachmentIds: textFields.attachmentIds,
    previewSelections: textFields.previewSelections,
    canvasSelections: textFields.canvasSelections,
    extensionSelections: textFields.extensionSelections,
    threadMentionIds: textFields.threadMentionIds,
    sideChatReturns: textFields.sideChatReturns,
  }),
  Schema.Struct({
    mode: Schema.Literal(THREAD_ROUTE.folder),
    contextInputPolicy: folderFields.contextInputPolicy,
    prompt: ThreadMessageQueuePrompt,
    typedByPerson: Schema.optional(Schema.Literal(true)),
    attachmentIds: folderFields.attachmentIds,
    extensionSelections: folderFields.extensionSelections,
    computerUseSelection: folderFields.computerUseSelection,
    computerUseDestination: folderFields.computerUseDestination,
    threadMentionIds: folderFields.threadMentionIds,
    sideChatReturns: folderFields.sideChatReturns,
    fileMentionPaths: folderFields.fileMentionPaths,
    canvasSelections: folderFields.canvasSelections,
  }),
  Schema.Struct({
    mode: Schema.Literal(THREAD_ROUTE.checkout),
    contextInputPolicy: Schema.optional(ConversationInputPolicy),
    reviewFindingReferences: Schema.optional(CodeReviewFindingReferences),
    sideChatReturns: Schema.optional(SideChatDraftReturnReferences),
    prompt: ThreadMessageQueuePrompt,
    typedByPerson: Schema.optional(Schema.Literal(true)),
    attachmentIds: Schema.optional(
      Schema.Array(CheckoutAttachmentId).check(Schema.isMaxLength(MAX_CHECKOUT_TURN_ATTACHMENTS)),
    ),
    canvasSelections: Schema.optional(
      Schema.Array(CanvasContextSelection).check(
        Schema.isMaxLength(MAX_FOLDERLESS_TURN_CANVAS_SELECTIONS),
      ),
    ),
    extensionSelections: Schema.optional(
      Schema.Array(ExtensionSelection).check(Schema.isMaxLength(32)),
    ),
    computerUseSelection: Schema.optional(ExtensionSelection),
    computerUseDestination: Schema.optional(ComputerUseDestinationSelection),
    threadMentionIds: Schema.optional(
      Schema.Array(MentionableThreadId).check(Schema.isMaxLength(MAX_THREAD_MENTIONS_PER_TURN)),
    ),
    fileMentionPaths: Schema.optional(
      Schema.Array(FileMentionPathInput).check(Schema.isMaxLength(MAX_FILE_MENTIONS_PER_TURN)),
    ),
    executionPolicy: Schema.optional(ProviderExecutionPolicy),
  }),
]).check(
  Schema.makeFilter(
    (value) =>
      value.prompt.trim().length > 0 ||
      (value.mode === THREAD_ROUTE.text && (value.attachmentIds?.length ?? 0) > 0),
  ),
  Schema.makeFilter(
    (value) =>
      new TextEncoder().encode(JSON.stringify(value)).byteLength <=
      MAX_THREAD_MESSAGE_QUEUE_ITEM_BYTES,
  ),
);
export type ThreadMessageQueuePayload = typeof ThreadMessageQueuePayload.Type;
export const ThreadMessageQueueHoldReason = Schema.Literals([
  "paused",
  "host-restart",
  "delivery-unknown",
  "binding-changed",
  "authority-revoked",
  "cancelled",
  "failed",
  "thread-unavailable",
  "content-unavailable",
  "admission-refused",
]);
export type ThreadMessageQueueHoldReason = typeof ThreadMessageQueueHoldReason.Type;
export const ThreadMessageQueueRefusalReason = Schema.Union([
  ThreadMessageQueueHoldReason,
  Schema.Literals([
    "unauthorized",
    "not-found",
    "not-editable",
    "invalid-order",
    "queue-full",
    "invalid-payload",
    "storage-unavailable",
    /**
     * The message starts with one of Octant's artifact commands, which no
     * provider receives: a bare one opens an artifact the thread holds, named
     * in the refusal's message.
     */
    "artifact-command",
  ]),
]);
export type ThreadMessageQueueRefusalReason = typeof ThreadMessageQueueRefusalReason.Type;
export const ThreadMessageQueueItem = Schema.Struct({
  messageId: ThreadQueueMessageId,
  status: Schema.Literals(["queued", "dispatching", "accepted"]),
  revision: AggregateVersion,
  createdAt: UtcTimestamp,
  /** Missing private content is explicit; metadata cannot recreate it. */
  payload: Schema.optional(ThreadMessageQueuePayload),
  /** Who sent the message when it was not the person here; kept with its content. */
  sender: Schema.optional(MessageSender),
  /**
   * The message is offered to the thread's running turn and its runtime has
   * not answered yet, so it cannot be edited, removed or moved until it either
   * leaves the queue or waits again. Host memory only; never journaled.
   */
  steering: Schema.optional(Schema.Literal(true)),
  /**
   * The person chose Queue for this message: it is never offered to the turn
   * that is running and waits for the next one, until they choose Send now.
   */
  waitsForNextTurn: Schema.optional(Schema.Literal(true)),
});
export type ThreadMessageQueueItem = typeof ThreadMessageQueueItem.Type;
const QuestionId = Schema.String.check(Schema.isGUID());
export const ThreadMessageQueueSnapshot = Schema.Struct({
  /** The live provider's latest optional ask, including after the turn finished. */
  question: Schema.optional(Schema.Struct({ id: QuestionId, questions: OptionalQuestions })),
  scope: ThreadMessageQueueScope,
  version: AggregateVersion,
  paused: Schema.Boolean,
  holdReason: Schema.optional(ThreadMessageQueueHoldReason),
  items: Schema.Array(ThreadMessageQueueItem).check(
    Schema.isMaxLength(MAX_THREAD_MESSAGE_QUEUE_ITEMS),
  ),
  /**
   * The newest messages that turns have taken since the host started, oldest
   * first, each with the operation of the Code turn it began. Every other turn
   * names its messages itself. A message neither here nor among `items` gets
   * no answer: it was removed. Host memory only; never journaled.
   */
  taken: Schema.optional(
    Schema.Array(
      Schema.Struct({
        messageId: ThreadQueueMessageId,
        operationId: Schema.optional(CodeOperationId),
      }),
    ).check(Schema.isMaxLength(MAX_THREAD_MESSAGE_QUEUE_ITEMS)),
  ),
});
export type ThreadMessageQueueSnapshot = typeof ThreadMessageQueueSnapshot.Type;
const command = {
  scope: ThreadMessageQueueScope,
  requestId: ThreadMessageQueueRequestId,
  expectedVersion: AggregateVersion,
};
export const ThreadMessageQueueCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("dismiss-question"),
    ...command,
    questionId: QuestionId,
  }),
  Schema.Struct({
    kind: Schema.Literal("enqueue"),
    questionId: Schema.optional(QuestionId),
    ...command,
    messageId: ThreadQueueMessageId,
    payload: ThreadMessageQueuePayload,
    /** Absent: steer where the running turn's runtime steers. */
    timing: Schema.optional(Schema.Literal("next-turn")),
  }),
  Schema.Struct({
    kind: Schema.Literal("edit"),
    ...command,
    messageId: ThreadQueueMessageId,
    prompt: ThreadMessageQueuePrompt,
    typedByPerson: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({
    kind: Schema.Literal("reorder"),
    ...command,
    messageIds: Schema.Array(ThreadQueueMessageId).check(
      Schema.isMaxLength(MAX_THREAD_MESSAGE_QUEUE_ITEMS),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("remove"),
    ...command,
    messageId: ThreadQueueMessageId,
  }),
  Schema.Struct({
    kind: Schema.Literal("send-now"),
    ...command,
    messageId: ThreadQueueMessageId,
  }),
  Schema.Struct({ kind: Schema.Literals(["pause", "resume"]), ...command }),
]).check(
  Schema.makeFilter((value) => value.kind !== "enqueue" || value.scope.mode === value.payload.mode),
);
export type ThreadMessageQueueCommand = typeof ThreadMessageQueueCommand.Type;
export const ThreadMessageQueueResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literals(["applied", "duplicate", "conflict"]),
    requestId: ThreadMessageQueueRequestId,
    snapshot: ThreadMessageQueueSnapshot,
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    requestId: ThreadMessageQueueRequestId,
    reason: ThreadMessageQueueRefusalReason,
    /** What the host tells the person when the reason alone would not: the thread's worktree was cleaned up. */
    message: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512))),
  }),
]);
export type ThreadMessageQueueResult = typeof ThreadMessageQueueResult.Type;
export const ThreadMessageQueueReadResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("ready"),
    snapshot: ThreadMessageQueueSnapshot,
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: ThreadMessageQueueRefusalReason,
  }),
]);
export type ThreadMessageQueueReadResult = typeof ThreadMessageQueueReadResult.Type;
export const decodeThreadQueueMessageId = Schema.decodeUnknownSync(
  ThreadQueueMessageId,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMessageQueueScope = Schema.decodeUnknownSync(
  ThreadMessageQueueScope,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMessageQueuePayload = Schema.decodeUnknownSync(
  ThreadMessageQueuePayload,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMessageQueueCommand = Schema.decodeUnknownSync(
  ThreadMessageQueueCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMessageQueueSnapshot = Schema.decodeUnknownSync(
  ThreadMessageQueueSnapshot,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMessageQueueResult = Schema.decodeUnknownSync(
  ThreadMessageQueueResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadMessageQueueReadResult = Schema.decodeUnknownSync(
  ThreadMessageQueueReadResult,
  STRICT_DECODE_OPTIONS,
);

import { Schema } from "effect";
import { GuidString, NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

/** As long as a message's prompt may be, so its plain words are shown whole. */
export const MAX_MESSAGE_SENDER_TEXT_CHARACTERS = 200_000;
export const MAX_MESSAGE_SENDER_NAME_CHARACTERS = 200;

const SenderName = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(MAX_MESSAGE_SENDER_NAME_CHARACTERS),
);

/**
 * Who put a message into a thread when it was not the person here:
 *
 * - `thread`: another thread on this computer
 * - `coordinator`: the coordinator whose worker the thread is
 * - `worker`: a worker of the coordinator the thread is
 * - `navigator`: Navigator
 * - `automation`: a routine, a scheduled follow-up or a workflow's step
 * - `computer`: an agent on another of the person's computers
 * - `outside-agent`: an agent the person gave access to
 * - `wake`: Octant itself, to tell the thread something happened
 */
export const MessageSenderKind = Schema.Literals([
  "thread",
  "coordinator",
  "worker",
  "navigator",
  "automation",
  "computer",
  "outside-agent",
  "wake",
]);
export type MessageSenderKind = typeof MessageSenderKind.Type;

/**
 * Where the sender's own words stand in the stored prompt, in UTF-16 code
 * units. The host writes it when it frames the words, so the journal keeps no
 * second copy of them and removing the prompt removes them too.
 */
export const MessageSenderTextRange = Schema.Struct({
  start: NonNegativeInt,
  end: NonNegativeInt,
}).check(Schema.makeFilter((range) => range.end > range.start));
export type MessageSenderTextRange = typeof MessageSenderTextRange.Type;

/**
 * What a worker did that its coordinator was woken for. The host reads it from
 * the worker's own state, never from what the worker wrote:
 *
 * - `finished`: its turn ended
 * - `failed`: its last turn failed
 * - `needs-person`: it waits for the person
 * - `settled`: it was put away as done
 * - `asked`: it asked its coordinator something only another can settle
 * - `changed-model`: its model stopped and Octant moved it to another one
 */
export const WorkerWakeChange = Schema.Literals([
  "finished",
  "failed",
  "needs-person",
  "settled",
  "asked",
  "changed-model",
]);
export type WorkerWakeChange = typeof WorkerWakeChange.Type;

export const WorkerWake = Schema.Struct({
  threadId: GuidString,
  change: WorkerWakeChange,
  /** The other computer the worker runs on; absent when it runs on this one. */
  computer: Schema.optional(SenderName),
  /** How many more workers changed before this wake; absent when none did. */
  others: Schema.optional(PositiveInt),
});
export type WorkerWake = typeof WorkerWake.Type;

/**
 * The host's record of who sent a turn, a steered message or a queued one.
 * Absent, the person here sent it, or a host from before the record did.
 *
 * It names and never grants: no authority, approval or trust decision reads
 * it, and what a runtime is told about the message does not depend on it. The
 * host writes it from what it already knows about the caller; no command
 * carries it, so no client can claim or change one. Clients read answers with
 * decodeHostAnswer, which drops unknown fields, so older phones and browsers
 * keep decoding and show the message as they always did. An older phone reads
 * a running checkout turn's stream strictly, so the stream carries no sender.
 */
export const MessageSender = Schema.Struct({
  kind: MessageSenderKind,
  /**
   * The thread that wrote the message, or whose message a wake is about. Its
   * title is not kept: a reader names it by the title it has now, and a thread
   * the reader cannot open has none.
   */
  threadId: Schema.optional(GuidString),
  projectId: Schema.optional(GuidString),
  /** The other computer, as this host's list named it. */
  computer: Schema.optional(SenderName),
  /** What a sender that is no thread here was called: a routine, an outside agent. */
  name: Schema.optional(SenderName),
  /** The person confirmed this very message before it was sent. */
  confirmedByPerson: Schema.optional(Schema.Literal(true)),
  /** The message came through the mailbox, whose text Octant deletes at delivery. */
  textNotKept: Schema.optional(Schema.Literal(true)),
  /**
   * The direction the message was sent under (docs/design/coordinator-threads.md,
   * Directing an existing thread). The host asks at delivery whether it still
   * joins the two threads, so this only ever holds a message back.
   */
  directionId: Schema.optional(GuidString),
  /** Only on a wake: the worker of the coordinator this thread is, and what it did. */
  worker: Schema.optional(WorkerWake),
  /** Journal only; absent when the prompt is the sender's words and nothing more. */
  textAt: Schema.optional(MessageSenderTextRange),
  /** Host answers only: the sender's words, apart from any frame around them. */
  text: Schema.optional(
    Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_MESSAGE_SENDER_TEXT_CHARACTERS),
    ),
  ),
});
export type MessageSender = typeof MessageSender.Type;

/** The most of a sent message its own thread's tool row keeps. */
export const MAX_THREAD_SENT_MESSAGE_FIRST_WORDS_CHARACTERS = 280;

/**
 * What became of a message a thread's tool call sent to another thread, kept
 * on that call's step so the transcript shows it as sent, as a routine's
 * receipt shows what the call created. It says what the host did at the call
 * and is never brought up to date, so each state stays true: `delivered` when
 * the thread's turn has it, `sent` when it was handed on and the host cannot
 * say which turn takes it, `next-turn` when it was left for the turn that
 * thread runs next, `refused` when nothing was sent.
 */
export const ThreadSentMessageReceipt = Schema.Struct({
  threadId: GuidString,
  /** The other computer the thread is on; absent when it is on this one. */
  computer: Schema.optional(SenderName),
  state: Schema.Literals(["delivered", "sent", "next-turn", "refused"]),
  /** Why nothing was sent; only on `refused`. */
  reason: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512))),
  /** One line of the message; absent for a mailbox message, whose text Octant does not keep. */
  firstWords: Schema.optional(
    Schema.Trimmed.check(
      Schema.isNonEmpty(),
      Schema.isMaxLength(MAX_THREAD_SENT_MESSAGE_FIRST_WORDS_CHARACTERS),
    ),
  ),
  /** The message went through the mailbox, whose text Octant deletes at delivery. */
  textNotKept: Schema.optional(Schema.Literal(true)),
}).check(
  Schema.makeFilter((receipt) => receipt.reason === undefined || receipt.state === "refused"),
  Schema.makeFilter((receipt) => receipt.textNotKept !== true || receipt.firstWords === undefined),
);
export type ThreadSentMessageReceipt = typeof ThreadSentMessageReceipt.Type;

/** One call can send to several threads at once; past this many the step keeps the first ones. */
export const MAX_THREAD_SENT_MESSAGES_PER_STEP = 8;

export const ThreadSentMessageReceipts = Schema.Array(ThreadSentMessageReceipt).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_THREAD_SENT_MESSAGES_PER_STEP),
);
export type ThreadSentMessageReceipts = typeof ThreadSentMessageReceipts.Type;

export const decodeMessageSender = Schema.decodeUnknownSync(MessageSender, STRICT_DECODE_OPTIONS);
export const decodeThreadSentMessageReceipts = Schema.decodeUnknownSync(
  ThreadSentMessageReceipts,
  STRICT_DECODE_OPTIONS,
);

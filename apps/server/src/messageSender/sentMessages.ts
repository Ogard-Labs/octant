import {
  MAX_THREAD_SENT_MESSAGES_PER_STEP,
  type ThreadSentMessageReceipt,
  type ThreadSentMessageReceipts,
} from "@octant/contracts";
import { parseAnySiblingThreadReference } from "@octant/domain";
import { sentMessageReceipt } from "./messageSender";

/**
 * What a call of the threads tool sent to other threads, for the calling
 * thread's own transcript. It is read off the call and the host's answer to
 * it after both are settled, so it decides nothing: a call that named no
 * thread, or carried no message, sent nothing and leaves no line.
 */
export function sentMessagesOfThreadsCall(input: {
  readonly fields: Readonly<Record<string, unknown>>;
  readonly result: unknown;
  readonly isError: boolean;
  /** The other computer's name, as this host's list has it. */
  readonly computerName: (memberId: string) => string | undefined;
}): ThreadSentMessageReceipts | undefined {
  const { fields, result } = input;
  const answer = record(result);
  const receiptFor = (
    reference: unknown,
    rest: {
      readonly state: ThreadSentMessageReceipt["state"];
      readonly reason?: string | undefined;
      readonly message: string | undefined;
    },
  ): ReadonlyArray<ThreadSentMessageReceipt> => {
    const target =
      typeof reference === "string" ? parseAnySiblingThreadReference(reference) : undefined;
    if (target === undefined) return [];
    return [
      sentMessageReceipt({
        threadId: String(target.threadId),
        ...(target.kind === "remote"
          ? { computer: input.computerName(String(target.memberId)) ?? OTHER_COMPUTER }
          : {}),
        ...rest,
      }),
    ];
  };
  switch (fields.operation) {
    case "send": {
      if (typeof fields.message !== "string" || fields.message.trim().length === 0)
        return undefined;
      if (Array.isArray(fields.recipients)) return bounded(mailboxReceipts(input, receiptFor));
      return bounded(
        receiptFor(fields.reference, {
          state: input.isError ? "refused" : stateOf(answer?.status),
          reason: text(answer?.message),
          message: fields.message,
        }),
      );
    }
    case "attach": {
      if (typeof fields.message !== "string" || fields.message.trim().length === 0)
        return undefined;
      return bounded(
        receiptFor(fields.reference, {
          state: input.isError ? "refused" : "delivered",
          reason: text(answer?.message),
          message: fields.message,
        }),
      );
    }
    case "launch": {
      const asked = Array.isArray(fields.threads) ? fields.threads.map(record) : [record(fields)];
      const threads = Array.isArray(answer?.threads) ? answer.threads.map(record) : [];
      return bounded(
        threads.flatMap((thread, index) => {
          const message = asked[index]?.message;
          return typeof message !== "string" || message.trim().length === 0
            ? []
            : receiptFor(thread?.reference, {
                state: thread?.status === "started" ? "delivered" : "refused",
                reason: text(thread?.message) ?? text(thread?.error),
                message,
              });
        }),
      );
    }
    case "start":
      return typeof fields.prompt !== "string"
        ? undefined
        : bounded(
            receiptFor(answer?.reference, {
              state: answer?.firstTurn === "started" ? "delivered" : "refused",
              reason: text(answer?.firstTurnNote),
              message: fields.prompt,
            }),
          );
    default:
      return undefined;
  }
}

const OTHER_COMPUTER = "another computer";

/** One line per recipient; the mailbox keeps no text, so neither does the line. */
function mailboxReceipts(
  input: {
    readonly fields: Readonly<Record<string, unknown>>;
    readonly result: unknown;
    readonly isError: boolean;
  },
  receiptFor: (
    reference: unknown,
    rest: {
      readonly state: ThreadSentMessageReceipt["state"];
      readonly reason?: string | undefined;
      readonly message: undefined;
    },
  ) => ReadonlyArray<ThreadSentMessageReceipt>,
): ReadonlyArray<ThreadSentMessageReceipt> {
  if (Array.isArray(input.result)) {
    return input.result.map(record).flatMap((outcome) =>
      receiptFor(outcome?.recipient, {
        state: outcome?.status === "refused" ? "refused" : "next-turn",
        reason: text(outcome?.message),
        message: undefined,
      }),
    );
  }
  const recipients = Array.isArray(input.fields.recipients) ? input.fields.recipients : [];
  const reason = text(record(input.result)?.message);
  return recipients.flatMap((recipient) =>
    receiptFor(recipient, { state: "refused", reason, message: undefined }),
  );
}

/** What the thread action's own answer says happened; a remote one says only that it went. */
function stateOf(status: unknown): ThreadSentMessageReceipt["state"] {
  if (status === "sent") return "delivered";
  return status === "queued" ? "next-turn" : "sent";
}

function bounded(
  receipts: ReadonlyArray<ThreadSentMessageReceipt>,
): ThreadSentMessageReceipts | undefined {
  return receipts.length === 0 ? undefined : receipts.slice(0, MAX_THREAD_SENT_MESSAGES_PER_STEP);
}

function record(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

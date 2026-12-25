import {
  decodeMessageSender,
  type MessageSender,
  type ThreadSentMessageReceipt,
} from "@octant/contracts";
import {
  messageFirstWords,
  messageSenderName,
  messageSenderTextRange,
} from "@octant/domain/message-sender-policy";

/** Why a message is not sent when the host cannot say who wrote it. */
export const MESSAGE_SENDER_UNRECORDED =
  "Octant could not record who sent this message, so nothing was sent. Try again.";

/**
 * The record as the journal keeps it, or `unrecordable` when it cannot be
 * kept. A message whose sender the host knows and cannot write down is
 * refused before anything is sent: shown without one it would read as the
 * person's own.
 */
export function recordableSender(
  sender: MessageSender | undefined,
):
  | { readonly kind: "recordable"; readonly sender: MessageSender | undefined }
  | { readonly kind: "unrecordable" } {
  if (sender === undefined) return { kind: "recordable", sender: undefined };
  try {
    const { text: _text, ...kept } = sender;
    return { kind: "recordable", sender: decodeMessageSender(kept) };
  } catch {
    return { kind: "unrecordable" };
  }
}

/**
 * The record for a message the host composed around someone's words: where
 * those words stand in the prompt, or nothing when they are all of it.
 */
export function senderOfWords(
  sender: Omit<MessageSender, "text" | "textAt">,
  prompt: string,
  words: string,
): MessageSender {
  const textAt = messageSenderTextRange(prompt, words);
  return textAt === undefined ? sender : { ...sender, textAt };
}

/** The coordinator that wrote its worker's opening message. */
export function coordinatorSender(coordinator: {
  readonly id: string;
  readonly projectId: string;
}): MessageSender {
  return {
    kind: "coordinator",
    threadId: String(coordinator.id),
    projectId: String(coordinator.projectId),
  };
}

/** The other computer's name as the record keeps it; a nameless one is still another computer. */
export function senderComputer(name: string | undefined): { readonly computer?: string } {
  const computer = messageSenderName(name);
  return computer === undefined ? {} : { computer };
}

/** The sender's name as the record keeps it, for one that is no thread here. */
export function senderName(name: string | undefined): { readonly name?: string } {
  const kept = messageSenderName(name);
  return kept === undefined ? {} : { name: kept };
}

/** What a thread's own row keeps of a message its tool call sent. */
export function sentMessageReceipt(input: {
  readonly threadId: string;
  readonly computer?: string | undefined;
  readonly state: ThreadSentMessageReceipt["state"];
  readonly reason?: string | undefined;
  /** The message; absent when it went through the mailbox, which keeps none. */
  readonly message?: string | undefined;
}): ThreadSentMessageReceipt {
  const reason = input.reason?.replace(/\s+/gu, " ").trim().slice(0, 512).trim();
  const firstWords = input.message === undefined ? undefined : messageFirstWords(input.message);
  return {
    threadId: input.threadId,
    ...senderComputer(input.computer),
    state: input.state,
    ...(input.state !== "refused" || reason === undefined || reason.length === 0 ? {} : { reason }),
    ...(firstWords === undefined ? {} : { firstWords }),
    ...(input.message === undefined ? { textNotKept: true as const } : {}),
  };
}

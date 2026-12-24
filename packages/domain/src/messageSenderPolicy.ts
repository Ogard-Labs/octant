import type { ThreadMessageSteeredIntoTurn } from "@octant/contracts";
import {
  MAX_MESSAGE_SENDER_NAME_CHARACTERS,
  MAX_MESSAGE_SENDER_TEXT_CHARACTERS,
  MAX_THREAD_SENT_MESSAGE_FIRST_WORDS_CHARACTERS,
  type MessageSender,
  type MessageSenderKind,
  type MessageSenderTextRange,
} from "@octant/contracts/message-sender";

/**
 * The record of who sent a message, as a transcript may show it. It names and
 * never grants: nothing here is read by an authority, approval or trust
 * decision. Canonical: docs/design/thread-messaging.md § Who sent a message
 */

/** A copy made to leave this computer names no thread, computer or routine, only the kind. */
export const MESSAGE_SENDER_KIND_LABELS: Readonly<Record<MessageSenderKind, string>> = {
  thread: "Another thread",
  coordinator: "Coordinator thread",
  worker: "Worker thread",
  navigator: "Navigator",
  automation: "Automation",
  computer: "An agent on another computer",
  "outside-agent": "Outside agent",
  wake: "Octant",
};

/** Where the sender's words stand in the prompt the host framed them into. */
export function messageSenderTextRange(
  prompt: string,
  words: string,
): MessageSenderTextRange | undefined {
  if (words.length === 0 || words === prompt) return undefined;
  const start = prompt.indexOf(words);
  return start < 0 ? undefined : { start, end: start + words.length };
}

/**
 * The record as a reader gets it: the sender's own words beside the prompt,
 * never the range they were cut from. One already read stays as it is. A prompt
 * the host no longer holds, one shorter than the range says, and a message
 * whose text Octant never kept give no words.
 */
export function readableMessageSender(
  sender: MessageSender,
  prompt: string | undefined,
): MessageSender {
  const { textAt, text, ...named } = sender;
  if (text !== undefined) return { ...named, text };
  if (prompt === undefined || sender.textNotKept === true) return named;
  if (textAt !== undefined && textAt.end > prompt.length) return named;
  const words = (textAt === undefined ? prompt : prompt.slice(textAt.start, textAt.end)).slice(
    0,
    MAX_MESSAGE_SENDER_TEXT_CHARACTERS,
  );
  return words.trim().length === 0 ? named : { ...named, text: words };
}

/**
 * The record a copy of the turn journals, from one a reader was given: the
 * words go back to being a range of the copied prompt.
 */
export function copiedMessageSender(sender: MessageSender, prompt: string): MessageSender {
  const { text, textAt, ...named } = sender;
  const range = textAt ?? (text === undefined ? undefined : messageSenderTextRange(prompt, text));
  return range === undefined ? named : { ...named, textAt: range };
}

/**
 * The record once the prompt it was written for changed: the range no longer
 * holds, so the whole prompt is the sender's words from here on.
 */
export function messageSenderAfterEdit(sender: MessageSender): MessageSender {
  const { textAt: _textAt, text: _text, ...named } = sender;
  return named;
}

/**
 * Whether another agent wrote the words, which the transcript marks as outside
 * content. A routine carries the instructions the person set up. A wake is
 * Octant's own sentence, or a note the thread's agent left itself, unless it
 * brought a message from the mailbox.
 */
export function messageSenderIsAgent(sender: Pick<MessageSender, "kind" | "textNotKept">): boolean {
  if (sender.kind === "automation") return false;
  return sender.kind !== "wake" || sender.textNotKept === true;
}

/**
 * Who a message taken into a running turn is from. A record from before the
 * host kept senders says only that the agent that started the thread wrote it,
 * which was always one on another computer.
 */
export function steeredMessageSender(
  entry: Pick<ThreadMessageSteeredIntoTurn, "sender" | "sentBy">,
): MessageSender | undefined {
  return entry.sender ?? (entry.sentBy === "peer-agent" ? { kind: "computer" } : undefined);
}

/** A name as the record may keep it, or nothing when it says nothing. */
export function messageSenderName(name: string | undefined): string | undefined {
  const kept = name?.replace(/\s+/gu, " ").trim().slice(0, MAX_MESSAGE_SENDER_NAME_CHARACTERS);
  return kept === undefined || kept.trim().length === 0 ? undefined : kept.trim();
}

/** One line of a message, for a row that shows how it begins. */
export function messageFirstWords(message: string): string | undefined {
  // Cut before folding, so a very long message costs no more than its start.
  const line = message
    .slice(0, MAX_THREAD_SENT_MESSAGE_FIRST_WORDS_CHARACTERS * 4)
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, MAX_THREAD_SENT_MESSAGE_FIRST_WORDS_CHARACTERS)
    .trim();
  return line.length === 0 ? undefined : line;
}

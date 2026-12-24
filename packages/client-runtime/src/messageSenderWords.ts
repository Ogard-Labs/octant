// What a person reads where a message was not theirs: who sent it, and that an
// agent wrote it. The window and the phone say it in the same words.

import type { ThreadMessageSteeredIntoTurn } from "@octant/contracts";
import type {
  MessageSender,
  MessageSenderKind,
  ThreadSentMessageReceipt,
} from "@octant/contracts/message-sender";
import { messageFirstWords, messageSenderIsAgent } from "@octant/domain/message-sender-policy";

export { messageSenderIsAgent };

/** A thread as this client lists it now; a renamed thread reads by its new title. */
export interface SenderThread {
  readonly title: string;
  readonly projectId?: string | undefined;
  readonly projectName?: string | undefined;
}

/** What a sender's name is read against: the thread that wrote, and the one being read. */
export interface SenderPlace {
  /** The sending thread; absent when this client cannot open it, or it is gone. */
  readonly thread?: SenderThread | undefined;
  /** The Project of the thread the message is in, which its own Project's threads do not repeat. */
  readonly projectId?: string | undefined;
}

/** The sentence every message an agent wrote carries on its closed line. */
export const OUTSIDE_CONTENT_SENTENCE = "Outside content: written by an agent, not by you";
/** What the opened line says of a mailbox message, whose text goes at delivery. */
export const SENDER_TEXT_NOT_KEPT = "The agent received this text. Octant no longer keeps it.";
export const SENDER_THREAD_UNAVAILABLE = "A thread you cannot open here";

/** The words the names below are made of, and the dot that parts them. */
const READS_AS_OCTANTS_OWN =
  /[·•‧∙⋅]|you confirmed|^\s*(?:(?:navigator|octant woke|an (?:outside )?agent|a thread you cannot)\b|(?:coordinator|worker|automation)\s*$)/iu;

/**
 * The sending thread's title, with its Project where that differs from the
 * reader's. An agent can name its own thread, so a title that would read as
 * one of Octant's own names stands in quotation marks.
 */
function threadName(place: SenderPlace): string | undefined {
  const { thread } = place;
  if (thread === undefined) return undefined;
  const title = READS_AS_OCTANTS_OWN.test(thread.title) ? `“${thread.title}”` : thread.title;
  return thread.projectName === undefined || thread.projectId === place.projectId
    ? title
    : `${title} · ${thread.projectName}`;
}

function after(kind: string, name: string | undefined): string {
  return name === undefined ? kind : `${kind} · ${name}`;
}

/** The name at the start of the line. */
export function messageSenderTitle(sender: MessageSender, place: SenderPlace): string {
  const thread = threadName(place);
  switch (sender.kind) {
    case "thread":
      return thread ?? SENDER_THREAD_UNAVAILABLE;
    case "coordinator":
      return after("Coordinator", thread);
    case "worker":
      return after("Worker", thread);
    case "navigator":
      return sender.confirmedByPerson === true ? "Navigator · you confirmed this" : "Navigator";
    case "automation":
      return after("Automation", sender.name);
    case "computer":
      // The thread id is the other computer's own word for its thread, so it
      // never names a thread of this one.
      return sender.computer === undefined
        ? "An agent on another computer"
        : `An agent on ${sender.computer}`;
    case "outside-agent":
      return sender.name === undefined ? "An outside agent" : `${sender.name} · outside agent`;
    case "wake":
      return sender.textNotKept === true
        ? `Octant woke this thread · ${thread ?? "another thread"} left a message`
        : sender.threadId !== undefined
          ? "Octant woke this thread · it asked to be woken"
          : "Octant woke this thread";
  }
}

/** The line over the opened text: who wrote it, that the person did not, and the time. */
export function messageSenderMeta(sender: MessageSender, time?: string | undefined): string {
  const parts: string[] = [];
  if (messageSenderIsAgent(sender)) {
    parts.push(
      sender.confirmedByPerson === true
        ? "Written by an agent, and you confirmed it"
        : "Written by an agent, not by you",
      "Outside content",
    );
  } else {
    parts.push(
      sender.kind === "automation"
        ? "Sent by an automation, not by you"
        : "Sent by Octant, not by you",
    );
  }
  if (time !== undefined && time !== "") parts.push(time);
  return parts.join(" · ");
}

/** The message, named by who sent it. A wake's title already says what happened. */
export function messageSenderFrom(sender: MessageSender, title: string): string {
  return sender.kind === "wake" ? title : `Message from ${title}`;
}

/** What a screen reader hears for the closed line: who, that an agent wrote it, then how it begins. */
export function messageSenderLabel(
  sender: MessageSender,
  title: string,
  firstWords: string | undefined,
): string {
  const from = messageSenderFrom(sender, title);
  const who = messageSenderIsAgent(sender)
    ? `${from}, written by an agent. Outside content.`
    : `${from}, not written by you.`;
  return firstWords === undefined ? who : `${who} ${firstWords}`;
}

/** How the closed line's message begins, from the sender's words or the prompt that held them. */
export function messageSenderFirstWords(
  sender: MessageSender,
  text: string | undefined,
): string | undefined {
  return sender.textNotKept === true || text === undefined ? undefined : messageFirstWords(text);
}

/** The words the sender wrote: apart from any frame when the host gave them, else the whole prompt. */
export function messageSenderText(
  sender: MessageSender,
  prompt: string | undefined,
): string | undefined {
  return sender.textNotKept === true ? undefined : (sender.text ?? prompt);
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

/**
 * Whether two messages in a row are from the same sender, so a run of them
 * folds into one line. One the person confirmed never lends that to the rest.
 */
export function sameMessageSender(left: MessageSender, right: MessageSender): boolean {
  return (
    left.kind === right.kind &&
    left.threadId === right.threadId &&
    left.computer === right.computer &&
    left.name === right.name &&
    left.confirmedByPerson === right.confirmedByPerson
  );
}

/** The thread here that wrote the message, for its mark and Open thread; another computer's has none. */
export function messageSenderThreadId(sender: MessageSender): string | undefined {
  const opens: ReadonlyArray<MessageSenderKind> = ["thread", "coordinator", "worker", "wake"];
  return opens.includes(sender.kind) ? sender.threadId : undefined;
}

/** "Sent to <thread>", for a message this thread's own tool call sent. */
export function sentMessageTitle(receipt: ThreadSentMessageReceipt, place: SenderPlace): string {
  const verb = receipt.state === "refused" ? "Not sent to" : "Sent to";
  return receipt.computer === undefined
    ? `${verb} ${threadName(place) ?? "a thread you cannot open here"}`
    : `${verb} a thread on ${receipt.computer}`;
}

/** What became of the message, as the host said at the call. */
export function sentMessageState(receipt: ThreadSentMessageReceipt): string {
  switch (receipt.state) {
    case "delivered":
      return "Delivered";
    case "sent":
      return "Sent";
    case "next-turn":
      return "Left for its next turn";
    case "refused":
      return "Refused";
  }
}

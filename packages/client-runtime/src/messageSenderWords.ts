// What a person reads where a message was not theirs: who sent it, and that an
// agent wrote it. The window and the phone say it in the same words.

import type { ThreadMessageSteeredIntoTurn } from "@octant/contracts";
import type {
  MessageSender,
  MessageSenderKind,
  ThreadSentMessageReceipt,
  WorkerWake,
} from "@octant/contracts/message-sender";
import { parseAgentThreadMessage } from "@octant/domain/agent-thread-message";
import {
  messageFirstWords,
  messageSenderIsAgent,
  steeredMessageSender as recordedSteeredSender,
} from "@octant/domain/message-sender-policy";
import { inEnglish, type Say } from "@octant/domain/say";

export { messageSenderIsAgent };

/**
 * Who sent a message: the host's record, which always wins, else what the
 * host's own words round a message say. Those words stand in the prompt of
 * every message another thread sent before the host kept senders. A prompt
 * that is not exactly in the host's form has no sender here and reads as what
 * was typed. A routine's heading is one line anyone can type, so it names no
 * sender: the host matches an older follow-up to the run that started it.
 */
export function messageSenderOf(
  recorded: MessageSender | undefined,
  prompt: string | undefined,
): MessageSender | undefined {
  if (recorded !== undefined || prompt === undefined) return recorded;
  const message = parseAgentThreadMessage(prompt);
  if (message === undefined) return undefined;
  const { senderThreadId: threadId } = message;
  if (message.kind === "wake") return { kind: "wake", threadId, textNotKept: true };
  return message.fromComputer === undefined
    ? { kind: "thread", threadId, text: message.text }
    : { kind: "computer", threadId, computer: message.fromComputer, text: message.text };
}

/** Who a message taken into a running turn is from, read as messageSenderOf reads one. */
export function steeredMessageSender(
  entry: Pick<ThreadMessageSteeredIntoTurn, "body" | "sender" | "sentBy">,
): MessageSender | undefined {
  return messageSenderOf(entry.sender, entry.body) ?? recordedSteeredSender(entry);
}

/**
 * What the host asked the agent for after the sender's words, such as a
 * structured result. It is the host's only where the sender's words end inside
 * the frame: an agent can write text in the host's form, and such a message is
 * its own words from end to end.
 */
export function messageHostNote(
  sender: MessageSender,
  prompt: string | undefined,
): string | undefined {
  if (prompt === undefined || !messageSenderIsAgent(sender)) return undefined;
  const message = parseAgentThreadMessage(prompt);
  return message?.kind === "message" && message.text === sender.text ? message.hostNote : undefined;
}

/** A thread as this client lists it now; a renamed thread reads by its new title. */
export interface SenderThread {
  readonly title: string;
  readonly projectId?: string | undefined;
  readonly projectName?: string | undefined;
}

/** What a sender's name is read against: the thread that wrote, and the one being read. */
export interface SenderPlace {
  /**
   * The sending thread; absent when this client does not list it. An agent on
   * another computer sends its thread's id as its own word, so for one this is
   * only ever a thread that another computer lists, never one of this one's.
   */
  readonly thread?: SenderThread | undefined;
  /** The Project of the thread the message is in, which its own Project's threads do not repeat. */
  readonly projectId?: string | undefined;
}

/** The sentence every message an agent wrote carries on its closed line. */
export const OUTSIDE_CONTENT_SENTENCE = "Outside content: written by an agent, not by you";
/** What the opened line says of a mailbox message, whose text goes at delivery. */
export const SENDER_TEXT_NOT_KEPT = "The agent received this text. Octant no longer keeps it.";

/** The words the names below are made of, and the dot that parts them. */
const READS_AS_OCTANTS_OWN =
  /[·•‧∙⋅]|you confirmed|^\s*(?:(?:navigator|octant woke|an (?:outside )?agent|another thread|a thread on)\b|(?:coordinator|worker|automation)\s*$)/iu;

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

/** What a coordinator was woken for: which worker, what it did, and how many more changed. */
function workerWakeTitle(worker: WorkerWake, thread: string | undefined, say: Say): string {
  const { change, computer, others } = worker;
  const name =
    computer === undefined
      ? (thread ?? say`a worker`)
      : thread === undefined
        ? say`a worker on ${computer}`
        : say`${thread} on ${computer}`;
  const changes: Readonly<Record<WorkerWake["change"], () => string>> = {
    finished: () => say`Octant woke this thread · ${name} finished its turn`,
    failed: () => say`Octant woke this thread · ${name} stopped with an error`,
    "needs-person": () => say`Octant woke this thread · ${name} needs you`,
    settled: () => say`Octant woke this thread · ${name} was settled`,
    asked: () => say`Octant woke this thread · ${name} asked a question`,
    "changed-model": () => say`Octant woke this thread · ${name} moved to another model`,
  };
  const title = changes[change]();
  return others === undefined ? title : say`${title} · ${String(others)} more`;
}

/** The name at the start of the line. */
export function messageSenderTitle(
  sender: MessageSender,
  place: SenderPlace,
  say: Say = inEnglish,
): string {
  const thread = threadName(place);
  switch (sender.kind) {
    case "thread":
      return thread ?? say`Another thread`;
    case "coordinator":
      return after(say`Coordinator`, thread);
    case "worker":
      return after(say`Worker`, thread);
    case "navigator":
      return sender.confirmedByPerson === true
        ? say`Navigator · you confirmed this`
        : say`Navigator`;
    case "automation":
      return after(say`Automation`, sender.name);
    case "computer":
      if (sender.computer === undefined) return say`An agent on another computer`;
      if (sender.threadId === undefined) return say`An agent on ${sender.computer}`;
      return thread === undefined
        ? say`A thread on ${sender.computer}`
        : say`${thread} on ${sender.computer}`;
    case "outside-agent":
      return sender.name === undefined
        ? say`An outside agent`
        : say`${sender.name} · outside agent`;
    case "wake":
      if (sender.worker !== undefined) return workerWakeTitle(sender.worker, thread, say);
      return sender.textNotKept === true
        ? thread === undefined
          ? say`Octant woke this thread · another thread left a message`
          : say`Octant woke this thread · ${thread} left a message`
        : sender.threadId !== undefined
          ? say`Octant woke this thread · it asked to be woken`
          : say`Octant woke this thread`;
  }
}

/** The line over the opened text: who wrote it, that the person did not, and the time. */
export function messageSenderMeta(
  sender: MessageSender,
  time?: string | undefined,
  say: Say = inEnglish,
): string {
  const parts: string[] = [];
  if (messageSenderIsAgent(sender)) {
    parts.push(
      sender.confirmedByPerson === true
        ? say`Written by an agent, and you confirmed it`
        : say`Written by an agent, not by you`,
      say`Outside content`,
    );
  } else {
    parts.push(
      sender.kind === "automation"
        ? say`Sent by an automation, not by you`
        : say`Sent by Octant, not by you`,
    );
  }
  if (time !== undefined && time !== "") parts.push(time);
  return parts.join(" · ");
}

/** The article one of Octant's own names starts with, which inside a sentence is no capital. */
const OWN_NAME_ARTICLE = /^(?:An?|Another) (?=(?:outside )?(?:agent|thread)\b)/u;

/** The message, named by who sent it. A wake's title already says what happened. */
export function messageSenderFrom(
  sender: MessageSender,
  title: string,
  say: Say = inEnglish,
): string {
  return sender.kind === "wake"
    ? title
    : say`Message from ${title.replace(OWN_NAME_ARTICLE, (article) => article.toLowerCase())}`;
}

/** What a screen reader hears for the closed line: who, that an agent wrote it, then how it begins. */
export function messageSenderLabel(
  sender: MessageSender,
  title: string,
  firstWords: string | undefined,
  say: Say = inEnglish,
): string {
  const from = messageSenderFrom(sender, title, say);
  const who = messageSenderIsAgent(sender)
    ? say`${from}, written by an agent. Outside content.`
    : say`${from}, not written by you.`;
  return firstWords === undefined ? who : `${who} ${firstWords}`;
}

/**
 * How the closed line's message begins, from the sender's words or the prompt
 * that held them. A worker's wake has none: its title says what Octant's
 * sentence to the coordinator would only repeat.
 */
export function messageSenderFirstWords(
  sender: MessageSender,
  text: string | undefined,
): string | undefined {
  return sender.textNotKept === true || sender.worker !== undefined || text === undefined
    ? undefined
    : messageFirstWords(text);
}

/**
 * The words the sender wrote, as the record gives them, else the whole stored
 * prompt. A record without them never has them read out of the prompt: what
 * stands after a frame the sender wrote itself would then go unseen.
 */
export function messageSenderText(
  sender: MessageSender,
  prompt: string | undefined,
): string | undefined {
  if (sender.textNotKept === true) return undefined;
  return sender.text ?? prompt;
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
    left.confirmedByPerson === right.confirmedByPerson &&
    left.worker?.threadId === right.worker?.threadId &&
    left.worker?.change === right.worker?.change
  );
}

/** The thread at the other end of a message: its id, and whose word that id is. */
export type MessageThread = Pick<MessageSender, "kind" | "threadId">;

/**
 * The thread that wrote the message, or the one a wake is about: the one to
 * name in it and to open from it. A routine, an outside agent and Navigator
 * are no threads.
 */
export function messageSenderThread(sender: MessageSender): MessageThread {
  const { kind, worker } = sender;
  if (worker !== undefined) {
    return {
      kind: worker.computer === undefined ? "worker" : "computer",
      threadId: worker.threadId,
    };
  }
  const threads: ReadonlyArray<MessageSenderKind> = [
    "thread",
    "coordinator",
    "worker",
    "computer",
    "wake",
  ];
  return { kind, threadId: threads.includes(kind) ? sender.threadId : undefined };
}

/** "Sent to <thread>", for a message this thread's own tool call sent. */
export function sentMessageTitle(
  receipt: ThreadSentMessageReceipt,
  place: SenderPlace,
  say: Say = inEnglish,
): string {
  const refused = receipt.state === "refused";
  if (receipt.computer !== undefined) {
    return refused
      ? say`Not sent to a thread on ${receipt.computer}`
      : say`Sent to a thread on ${receipt.computer}`;
  }
  const thread = threadName(place);
  if (thread === undefined) {
    return refused
      ? say`Not sent to a thread you cannot open here`
      : say`Sent to a thread you cannot open here`;
  }
  return refused ? say`Not sent to ${thread}` : say`Sent to ${thread}`;
}

/** What became of the message, as the host said at the call. */
export function sentMessageState(receipt: ThreadSentMessageReceipt, say: Say = inEnglish): string {
  switch (receipt.state) {
    case "delivered":
      return say`Delivered`;
    case "sent":
      return say`Sent`;
    case "next-turn":
      return say`Left for its next turn`;
    case "refused":
      return say`Refused`;
  }
}

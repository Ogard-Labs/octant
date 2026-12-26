import {
  messageSenderFrom,
  messageSenderIsAgent,
  messageSenderText,
  OUTSIDE_CONTENT_SENTENCE,
  sentMessageState,
  sentMessageTitle,
} from "@octant/client-runtime/message-sender-words";
import type { MessageSender, ThreadSentMessageReceipt } from "@octant/contracts/message-sender";
import { useContext, type ReactNode } from "react";
import { lazyOr } from "../lib/lazyOr";
import { useThreadReferences } from "../threadReferences/useThreadReferences";
import { useTranscriptDisplayMask } from "./displayMask";
import { senderPlace, useMessageSenderTitle } from "./messageSenders";
import { RevealHiddenStepsContext } from "./revealHiddenSteps";
import "./sender-message.css";

export interface SenderMessageProps {
  readonly sender: MessageSender;
  /** The stored prompt, read where the record gives no words of its own. */
  readonly prompt: string | undefined;
  readonly at?: string | undefined;
  /** How it arrived when it was not a turn of its own: "sent while the turn ran". */
  readonly arrived?: string | undefined;
  /** What the message carried beside its words: files. */
  readonly children?: ReactNode;
}

/**
 * One message somebody else wrote, as a line in the pill shape at the
 * transcript's left edge, which opens to its text. It loads with the first
 * transcript that holds one. Until then the same height says who wrote it, and
 * while Find is open the words too, because Find reads a row only once.
 */
export const SenderMessage = lazyOr<SenderMessageProps>(
  async () => (await import("./SenderLine")).SenderLine,
  function SenderMessageLoading(props: SenderMessageProps) {
    const title = useMessageSenderTitle();
    const mask = useTranscriptDisplayMask(
      messageSenderIsAgent(props.sender) ? "markdown" : "literal",
    );
    const find = useContext(RevealHiddenStepsContext);
    const text = messageSenderText(props.sender, props.prompt);
    return (
      <div className="turn-sender__loading">
        <p>
          {title(props.sender)}
          {messageSenderIsAgent(props.sender) ? ` · ${OUTSIDE_CONTENT_SENTENCE}` : null}
        </p>
        {find && text !== undefined ? <p>{mask?.(text) ?? text}</p> : null}
      </div>
    );
  },
);

export interface SentMessageLinesProps {
  readonly receipts: ReadonlyArray<{
    readonly key: string;
    readonly receipt: ThreadSentMessageReceipt;
  }>;
}

/** What a turn's tool calls sent to other threads, one line each at the left edge. */
export const SentMessageLines = lazyOr<SentMessageLinesProps>(
  async () => (await import("./SenderLine")).SentMessageLines,
  function SentMessageLinesLoading(props: SentMessageLinesProps) {
    const references = useThreadReferences();
    const mask = useTranscriptDisplayMask();
    return props.receipts.map(({ key, receipt }) => {
      const line = [
        sentMessageTitle(
          receipt,
          senderPlace(references, { kind: "thread", threadId: receipt.threadId }, undefined),
        ),
        sentMessageState(receipt),
        receipt.reason ?? receipt.firstWords ?? "",
      ].join(" · ");
      return (
        <p className="turn-sender__loading" key={key}>
          {mask?.(line) ?? line}
        </p>
      );
    });
  },
);

/**
 * The article one message stands in. A message somebody else wrote is named by
 * who that was and takes the sender line's place, never the person's bubble.
 */
export function MessageArticle(props: {
  readonly sender: MessageSender | undefined;
  /** The name of a message the record does not say someone else wrote. */
  readonly label: string;
  readonly className: string;
  readonly children: ReactNode;
}) {
  const title = useMessageSenderTitle();
  return (
    <article
      aria-label={
        props.sender === undefined
          ? props.label
          : messageSenderFrom(props.sender, title(props.sender))
      }
      className={props.className}
    >
      {props.children}
    </article>
  );
}

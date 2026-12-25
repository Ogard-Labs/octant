import {
  sameMessageSender,
  steeredMessageSender,
} from "@octant/client-runtime/message-sender-words";
import type { ThreadMessageSteeredIntoTurn } from "@octant/contracts";
import type { MessageSender } from "@octant/contracts/message-sender";
import { lazyOr } from "../lib/lazyOr";
import { MessageArticle, SenderMessage } from "../transcript/SenderMessage";
import { SentMessageText } from "../transcript/SentMessageText";
import { TurnTime } from "../transcript/TurnHeader";
import "./thread-message-queue.css";

type SteeredRun = {
  readonly sender: MessageSender | undefined;
  readonly entries: ReadonlyArray<ThreadMessageSteeredIntoTurn>;
};

/** More than this many in a row from one sender fold into one line. */
const LINES_BEFORE_FOLD = 3;

/** The messages in order, each run from one sender together; the person's stand alone. */
function steeredRuns(
  steered: ReadonlyArray<ThreadMessageSteeredIntoTurn>,
): ReadonlyArray<SteeredRun> {
  const runs: Array<{
    sender: MessageSender | undefined;
    entries: ThreadMessageSteeredIntoTurn[];
  }> = [];
  for (const entry of steered) {
    const sender = steeredMessageSender(entry);
    const last = runs.at(-1);
    if (
      sender !== undefined &&
      last?.sender !== undefined &&
      sameMessageSender(sender, last.sender)
    ) {
      last.entries.push(entry);
    } else {
      runs.push({ sender, entries: [entry] });
    }
  }
  return runs;
}

function SteeredLines(props: {
  readonly sender: MessageSender;
  readonly entries: ReadonlyArray<ThreadMessageSteeredIntoTurn>;
}) {
  return props.entries.map((entry) => (
    <SenderMessage
      arrived="while the turn ran"
      at={entry.steeredAt}
      key={entry.messageId}
      prompt={entry.body}
      sender={steeredMessageSender(entry) ?? props.sender}
    />
  ));
}

const SenderRun = lazyOr<Parameters<typeof SteeredLines>[0]>(
  async () => (await import("../transcript/SenderLine")).SenderRun,
  SteeredLines,
);

/**
 * The messages the runtime took into a turn while it ran: the person's, or
 * another thread's or agent's. The agent read them mid-turn rather than in a
 * turn of their own, so they sit inside that turn, after its reply, and say so
 * and who wrote them.
 */
export function SteeredMessages(props: {
  readonly steered: ReadonlyArray<ThreadMessageSteeredIntoTurn> | undefined;
  readonly className?: string;
}) {
  if (props.steered === undefined || props.steered.length === 0) return null;
  const className = props.className === undefined ? "" : `${props.className} `;
  return steeredRuns(props.steered).map(({ sender, entries }) => {
    const first = entries[0];
    if (first === undefined) return null;
    return (
      <MessageArticle
        className={`${className}${sender === undefined ? "turn-user" : "turn-sender"}`}
        key={first.messageId}
        label="Your message, sent while the turn ran"
        sender={sender}
      >
        {sender === undefined ? (
          <>
            <p className="oct-meta turn-user__steered">Sent while the turn ran</p>
            <div className="bubble">
              <SentMessageText text={first.body} trackerMentions={first.trackerMentions} />
            </div>
            <TurnTime at={first.steeredAt} copyValue={first.body} />
          </>
        ) : entries.length > LINES_BEFORE_FOLD ? (
          <SenderRun entries={entries} sender={sender} />
        ) : (
          <SteeredLines entries={entries} sender={sender} />
        )}
      </MessageArticle>
    );
  });
}

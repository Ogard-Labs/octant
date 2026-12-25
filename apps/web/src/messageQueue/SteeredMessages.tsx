import type { ThreadMessageSteeredIntoTurn } from "@octant/contracts";
import { parseAgentThreadMessage } from "@octant/domain/agent-thread-message";
import { SteeredAgentThreadMessage } from "../agents/AgentThreadMessageCard";
import { SentMessageText } from "../transcript/SentMessageText";
import { TurnTime } from "../transcript/TurnHeader";
import "./thread-message-queue.css";

/**
 * The messages the runtime took into a turn while it ran: the person's, one
 * from another thread's agent, or a follow-up from the agent on another
 * computer that started the thread. The
 * agent read them mid-turn rather than in a turn of their own, so they sit
 * inside that turn, after its reply, and say so and who wrote them.
 */
export function SteeredMessages(props: {
  readonly steered: ReadonlyArray<ThreadMessageSteeredIntoTurn> | undefined;
  readonly className?: string;
}) {
  if (props.steered === undefined || props.steered.length === 0) return null;
  return (
    <>
      {props.steered.map((entry) => {
        const threadMessage = parseAgentThreadMessage(entry.body);
        return threadMessage !== undefined ? (
          <SteeredAgentThreadMessage key={entry.messageId} message={threadMessage} />
        ) : (
          <article
            aria-label={
              entry.sentBy === "peer-agent"
                ? "A follow-up from the agent that started this thread, sent while the turn ran"
                : "Your message, sent while the turn ran"
            }
            className={props.className === undefined ? "turn-user" : `${props.className} turn-user`}
            data-steered="true"
            key={entry.messageId}
          >
            <p className="oct-meta turn-user__steered">
              {entry.sentBy === "peer-agent"
                ? "Sent by the agent that started this thread, while the turn ran"
                : "Sent while the turn ran"}
            </p>
            <div className="bubble">
              <SentMessageText text={entry.body} trackerMentions={entry.trackerMentions} />
            </div>
            <TurnTime at={entry.steeredAt} copyValue={entry.body} />
          </article>
        );
      })}
    </>
  );
}

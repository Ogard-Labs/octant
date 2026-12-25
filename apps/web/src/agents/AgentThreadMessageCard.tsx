import type { AgentThreadMessage } from "@octant/domain/agent-thread-message";
import { LazyThreadReferenceChip } from "../threadReferences/LazyThreadReferenceChip";
import { useThreadReferences } from "../threadReferences/useThreadReferences";
import { ResultDisclosure } from "./AgentRunResults";
import { FoldedText } from "./ChildResultCards";
import "./agent-hierarchy.css";

/**
 * A message another thread's agent sent into this one. The host delivers it as
 * a turn, but the person did not write it: it is attributed to the thread it
 * came from, by the name this window lists it under, and left-aligned like any
 * other reply. The host's sentence to the agent, that the message is data and
 * grants nothing, is not repeated to the person.
 */
export function AgentThreadMessageCard(props: { readonly message: AgentThreadMessage }) {
  const { message } = props;
  if (message.kind === "wake") {
    return (
      <p className="child-result__note">
        Octant started this turn because <SendingThread message={message} /> left a message.
      </p>
    );
  }
  return (
    <div className="child-result">
      <header className="child-result__head">
        <span className="child-result__title">
          Message from <SendingThread message={message} />
        </span>
      </header>
      <FoldedText markdown moreLabel="Show full message" text={message.text} />
      {message.hostNote === undefined ? null : (
        <ResultDisclosure label="Added by Octant">
          <p>{message.hostNote}</p>
        </ResultDisclosure>
      )}
    </div>
  );
}

/** One the runtime took into a turn while it ran: it sits inside that turn and says so. */
export function SteeredAgentThreadMessage(props: { readonly message: AgentThreadMessage }) {
  return (
    <article
      aria-label="Message from another thread, sent while the turn ran"
      className="turn-child-result"
      data-steered="true"
    >
      <p className="oct-meta child-result__steered">Sent while the turn ran</p>
      <AgentThreadMessageCard message={props.message} />
    </article>
  );
}

/** The sending thread as this window knows it, or in plain words when it lists none. */
function SendingThread(props: { readonly message: AgentThreadMessage }) {
  const { message } = props;
  const threads = useThreadReferences();
  const title =
    threads.find(message.senderThreadId)?.thread.title ??
    threads.findElsewhere(message.senderThreadId)?.title;
  const computer = message.kind === "message" ? message.fromComputer : undefined;
  if (title === undefined)
    return computer === undefined ? <>another thread</> : <>a thread on {computer}</>;
  return (
    <>
      <LazyThreadReferenceChip look="link" threadId={message.senderThreadId} title={title} />
      {computer === undefined ? null : ` on ${computer}`}
    </>
  );
}

/** A waiting message in one line of text: who sent it, then what it says. */
export function QueuedAgentThreadMessage(props: { readonly message: AgentThreadMessage }) {
  const { message } = props;
  return (
    <>
      Message from <SendingThread message={message} />
      {message.kind === "message" ? `: ${message.text}` : null}
    </>
  );
}

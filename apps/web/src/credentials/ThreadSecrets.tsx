import type { ThreadSecretAnswer } from "@octant/contracts/thread-secrets";
import { isWaitingSecret, ThreadSecretCard, ThreadSecretResult } from "./ThreadSecretCard";
import { useThreadSecrets, type ThreadSecretsInput } from "./threadSecretsFeed";

/**
 * The cards an agent's requests wait in, in the stack above the composer. A
 * device that acts as the host's person answers them there with `paired`; it
 * is offered no linked store, which stays with its computer.
 */
export function ThreadSecrets(props: ThreadSecretsInput) {
  const { threadId } = props;
  const { view, unavailable, send, browse } = useThreadSecrets(props);
  const waiting = view.requests.filter(isWaitingSecret);
  if (waiting.length === 0) return null;
  const answer = (value: ThreadSecretAnswer) => send({ kind: "answer", threadId, answer: value });
  // The cards stand in the stack themselves, with no wrapper, so each takes
  // its own place there ("1 of 2") beside the other cards that ask.
  return (
    <>
      {waiting.map((card) => (
        <ThreadSecretCard
          key={card.id}
          card={card}
          answer={answer}
          browse={
            browse === undefined ? undefined : (step, signal) => browse(card.id, step, signal)
          }
          reconnecting={unavailable ? reconnectingTo(props) : undefined}
        />
      ))}
    </>
  );
}

/**
 * What became of the requests answered in this turn, at the end of the
 * conversation, where the host keeps them until the turn ends. Read from the
 * same feed as the cards, so the thread is asked once for both.
 */
export function ThreadSecretResults(props: ThreadSecretsInput) {
  const { view, unavailable } = useThreadSecrets(props);
  const answered = view.requests.filter((card) => !isWaitingSecret(card));
  if (answered.length === 0) return null;
  // A waiting card says it in its own body; the line is said once.
  const waiting = answered.length < view.requests.length;
  return (
    <div className="thread-column thread-secrets" aria-label="Secret requests">
      {unavailable && !waiting ? <p role="status">{reconnectingTo(props)}</p> : null}
      {answered.map((card) => (
        <ThreadSecretResult key={card.id} card={card} />
      ))}
    </div>
  );
}

function reconnectingTo(props: ThreadSecretsInput): string {
  return `Octant is reconnecting to ${props.paired === undefined ? "this" : "that"} computer.`;
}

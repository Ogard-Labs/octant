import type { ThreadSecretAnswer } from "@octant/contracts/thread-secrets";
import { ThreadSecretCard } from "./ThreadSecretCard";
import { useThreadSecrets, type ThreadSecretsInput } from "./threadSecretsFeed";

/**
 * The cards an agent's requests wait in, at the end of the conversation. A
 * device that acts as the host's person answers them there with `paired`; it
 * is offered no linked store, which stays with its computer.
 */
export function ThreadSecrets(props: ThreadSecretsInput) {
  const { threadId } = props;
  const { view, unavailable, send, browse } = useThreadSecrets(props);
  if (view.requests.length === 0) return null;
  const answer = (value: ThreadSecretAnswer) => send({ kind: "answer", threadId, answer: value });
  return (
    <div className="thread-column thread-secrets" aria-label="Secret requests">
      {unavailable ? (
        <p role="status">
          Octant is reconnecting to {props.paired === undefined ? "this" : "that"} computer.
        </p>
      ) : null}
      {view.requests.map((card) => (
        <ThreadSecretCard
          key={card.id}
          card={card}
          answer={answer}
          browse={
            browse === undefined ? undefined : (step, signal) => browse(card.id, step, signal)
          }
        />
      ))}
    </div>
  );
}

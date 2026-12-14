import "../../styles/thread-move-computer.css";
import type { PersonalMoveControl } from "./usePersonalMove";

export function PersonalMoveHistory({
  history,
}: {
  readonly history: PersonalMoveControl["history"];
}) {
  return history?.length ? (
    <details className="personal-move-history">
      <summary>Earlier conversation on another computer</summary>
      {history.map((entry, index) => (
        <section key={index}>
          <strong>{entry.role === "user" ? "You" : "Assistant"}</strong>
          <p>{entry.text}</p>
        </section>
      ))}
    </details>
  ) : null;
}

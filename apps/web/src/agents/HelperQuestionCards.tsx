import type { HelperQuestionSteeredIntoTurn } from "@octant/contracts";
import { FoldedText } from "./ChildResultCards";
import "./agent-hierarchy.css";

/**
 * The note the host woke this thread with because its agents wait on
 * questions. The person did not write the turn, so it reads as a reply; the
 * questions themselves stay on their cards above the composer. Callers render
 * this only for a turn whose journaled delivery mark says `helper-question`.
 */
export function HelperQuestionCards(props: { readonly text: string }) {
  return (
    <div className="child-results">
      <article aria-label="Questions from agents" className="child-result">
        <header className="child-result__head">
          <span className="child-result__title">Your agents wait on questions</span>
        </header>
        <FoldedText text={props.text} />
      </article>
    </div>
  );
}

/**
 * One quiet line inside a running turn for each agent's question the host
 * passed to it while it ran. The text was already on the question's card.
 */
export function SteeredHelperQuestions(props: {
  readonly steered: ReadonlyArray<HelperQuestionSteeredIntoTurn> | undefined;
}) {
  if (props.steered === undefined || props.steered.length === 0) return null;
  return (
    <p className="oct-meta child-result__steered" data-steered="true">
      {props.steered.length === 1
        ? "An agent's question was passed to the running turn"
        : `${props.steered.length} agents' questions were passed to the running turn`}
    </p>
  );
}

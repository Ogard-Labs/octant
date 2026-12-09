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
        <FoldedText text={helperWordsAsWritten(props.text)} />
      </article>
    </div>
  );
}

/**
 * The note with each helper's framed words and task shown as written. The
 * host escapes `&`, `<` and `>` inside a `<helper-question>` frame, and in
 * the task on its `Its task:` line, so neither can close the frame for the
 * agent; that escape is undone here, there only, so the person reads
 * `Array<string>` rather than its escape. Frames and task lines are undone in
 * one pass, so a helper's words that look like a task line are undone once.
 */
function helperWordsAsWritten(text: string): string {
  const asWritten = (words: string) =>
    words.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return text.replace(
    /<helper-question>\n([\s\S]*?)\n<\/helper-question>|^(Helper runId [^\n]*?\. Its task: )(.*)$/gm,
    (match, words: string | undefined, named: string | undefined, task: string | undefined) =>
      words !== undefined
        ? `<helper-question>\n${asWritten(words)}\n</helper-question>`
        : named !== undefined && task !== undefined
          ? `${named}${asWritten(task)}`
          : match,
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

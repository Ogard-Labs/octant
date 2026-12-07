import { FoldedText } from "./ChildResultCards";
import "./agent-hierarchy.css";

/**
 * The results of helpers this thread started on other members, as the host
 * delivered them in one turn. The person did not write the turn, so it reads
 * as a reply, never as their own message. The text is the member's, framed as
 * outside content, so it is shown as written rather than as Markdown. Callers
 * render this only for a turn whose journaled delivery mark says
 * `delegation-result`.
 */
export function RemoteHelperResultCards(props: { readonly text: string }) {
  return (
    <div className="child-results">
      <article aria-label="Reported by another member" className="child-result">
        <header className="child-result__head">
          <span className="child-result__title">From helpers on other members</span>
        </header>
        <FoldedText text={props.text} />
      </article>
    </div>
  );
}

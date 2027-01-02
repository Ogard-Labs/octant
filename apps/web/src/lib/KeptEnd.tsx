import "../styles/kept-end.css";

/**
 * Text that keeps its end: with room it is one run, and without it the start
 * gives way to an ellipsis that stands right against the end. The line itself
 * chooses between the two (kept-end.css), so nothing is measured while a
 * list scrolls. Cut by `text-overflow`, the start left up to a letter's room
 * between its dots and the end ("list…  .ts").
 */
export function KeptEnd(props: {
  readonly className?: string | undefined;
  readonly head: string;
  readonly tail: string;
  readonly title?: string | undefined;
}) {
  const { head, tail } = props;
  return (
    <span
      className={props.className === undefined ? "kept-end" : `kept-end ${props.className}`}
      title={props.title}
    >
      {/* Drawn from attributes, so the text is in the page, read and copied once. */}
      {tail === "" ? null : (
        <span aria-hidden="true" className="kept-end__short">
          <span className="kept-end__head" data-text={head} />
          <span className="kept-end__tail" data-text={tail} />
        </span>
      )}
      <span className="kept-end__whole">
        {head}
        {tail}
      </span>
    </span>
  );
}

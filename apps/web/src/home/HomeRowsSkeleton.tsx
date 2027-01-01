/** Sections whose rows carry something to press, so what they are about is on a second line. */
const TWO_LINE_SECTIONS: ReadonlySet<string> = new Set(["needs-you", "finished"]);

/**
 * A section's rows while they are read: in each, a square for the mark, a bar
 * for the title and, where the section's rows have one, a bar for the line
 * under it, as tall as what they stand for. Home's outline and the page draw
 * this one shape, so a section does not change when the page's code arrives.
 */
export function HomeRowsSkeleton(props: {
  /** The section the rows are of; a block that is no list of rows has none. */
  readonly section?: string;
  readonly rows: number;
}) {
  const twoLines = props.section !== undefined && TWO_LINE_SECTIONS.has(props.section);
  return (
    <ul aria-hidden="true" className="home-section__rows">
      {Array.from({ length: props.rows }, (_unused, row) => (
        <li className="home-section__row" data-lines={twoLines ? "two" : "one"} key={row}>
          <span className="skeleton home-section__bar-mark" />
          <span className="home-section__text home-section__bars">
            <span className="skeleton home-section__bar-title" />
            {twoLines ? <span className="skeleton home-section__bar-meta" /> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

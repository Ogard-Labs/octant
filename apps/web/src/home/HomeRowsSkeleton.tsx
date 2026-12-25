/**
 * A section's rows while they are read: in each, a 20px square for the mark
 * and bars for the title and the line under it, at the size of what they
 * stand for. Home's outline and the page draw this one shape, so a section
 * does not change when the page's code arrives.
 */
export function HomeRowsSkeleton(props: { readonly rows: number }) {
  return (
    <ul aria-hidden="true" className="home-section__rows">
      {Array.from({ length: props.rows }, (_unused, row) => (
        <li className="home-section__row" key={row}>
          <span className="skeleton home-section__bar-mark" />
          <span className="home-section__text">
            <span className="skeleton home-section__bar-title" />
            <span className="skeleton home-section__bar-meta" />
          </span>
        </li>
      ))}
    </ul>
  );
}

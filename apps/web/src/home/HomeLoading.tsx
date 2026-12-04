import { OctantCard } from "../ui/base/OctantCard";
import "./home-list.css";

const dateFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  month: "long",
  day: "numeric",
});

/** Today as Home's header names it: "Friday, December 4". */
export function homeDateLabel(now: number): string {
  return dateFormat.format(new Date(now));
}

const SECTIONS = ["first", "second", "third"] as const;
const ROWS = ["first", "second", "third", "fourth"] as const;

/**
 * Home while its page loads: the header as the page draws it, title and date
 * in their places, and the list's sections as skeleton rows of the list's own
 * height. A generic loading page put a bar where the title arrives and five
 * thin lines where the sections arrive, and everything moved when Home
 * replaced it. The bars hold still: a placeholder does not shimmer. The words
 * stay for assistive technology, which cannot see the shape.
 */
export function HomeLoading() {
  return (
    <div aria-label="Opening Home" className="surface surface--wide surface--headed" role="status">
      <span className="sr-only">Opening Home…</span>
      <div aria-hidden="true" className="surface__head">
        <div className="surface__inner">
          <div className="surface-header">
            {/* Back's place, so the title starts where the page puts it. */}
            <span className="surface-header__back" />
            <div className="surface-header__copy">
              <p className="oct-page-title">Home</p>
              <p className="oct-meta surface-header__detail">{homeDateLabel(Date.now())}</p>
            </div>
          </div>
        </div>
      </div>
      <div aria-hidden="true" className="surface__body">
        <div className="surface__inner">
          <div className="home-list">
            {SECTIONS.map((section) => (
              <div className="home-list__section" key={section}>
                <div className="home-list__head">
                  <span className="skeleton skeleton--still surface-loading__title" />
                </div>
                <OctantCard className="home-list__card">
                  <div className="home-list__rows">
                    {ROWS.map((row) => (
                      <div className="home-list__row home-list__row--skeleton" key={row}>
                        <span className="skeleton skeleton--still home-list__skeleton-glyph" />
                        <span className="skeleton skeleton--still home-list__skeleton-title" />
                        <span className="skeleton skeleton--still home-list__skeleton-meta" />
                      </div>
                    ))}
                  </div>
                </OctantCard>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

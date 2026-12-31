import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";

const ROOTS: Readonly<Record<ThreadRoute, string>> = {
  [THREAD_ROUTE.text]: "draft-thread",
  [THREAD_ROUTE.folder]: "folder-composer-adapter",
  [THREAD_ROUTE.checkout]: "checkout-composer-adapter",
};

/**
 * New thread's own shape while its composer loads: a bar where the question
 * stands, the box's outline at its size, and the line under it. A page's
 * loading shape (a title bar and rows) stood here before, and the column
 * jumped when the composer replaced it. The line is drawn in the real one's
 * two parts, so where a narrow composer wraps it onto two lines the outline
 * wraps with it. Only start-up styles draw it, since the question's own type
 * loads with the composer; the words stay for assistive technology, which
 * cannot see the shape. The bars hold still: a placeholder does not shimmer.
 */
export function NewThreadLoading(props: {
  readonly mode: ThreadRoute;
  /** What is opening, as assistive technology hears it. */
  readonly label?: string;
  /** The root of the screen on its way, where it is not the mode's New thread (Chat's start). */
  readonly className?: string;
}) {
  const label = props.label ?? "Opening composer";
  return (
    <section aria-label={label} className={props.className ?? ROOTS[props.mode]} role="status">
      <span className="sr-only">{label}…</span>
      <div aria-hidden="true" className="welcome">
        <div className="welcome__heading">
          <span className="skeleton skeleton--still new-thread-loading__question" />
        </div>
        <div className="composer-stack">
          <div className="composer composer--carded">
            <div className="composer-frame">
              <div className="thread-composer__surface">
                <div className="composer-field">
                  <div className="composer-field__prompt">
                    <div className="composer-input" />
                  </div>
                </div>
                <div className="composer-row" />
              </div>
              <div className="composer-row" data-start="true">
                <div className="composer-row__where">
                  <span className="skeleton skeleton--still new-thread-loading__chip" />
                </div>
                {/* Only Code's line has a second half: what else it can start. */}
                {props.mode === THREAD_ROUTE.checkout ? (
                  <div className="composer-row__how">
                    <span className="skeleton skeleton--still new-thread-loading__chip" />
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

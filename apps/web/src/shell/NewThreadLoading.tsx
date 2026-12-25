import type { OctantMode } from "@octant/contracts/modes";
import { useContext } from "react";
import { ComposerOnHomeContext } from "../home/homeComposerSlot";
import { NewThreadFoot, type NewThreadFootProps } from "./NewThreadFoot";

const ROOTS: Readonly<Record<OctantMode, string>> = {
  chat: "draft-thread",
  work: "work-composer-adapter",
  code: "code-composer-adapter",
};

const PILLS = ["first", "second", "third", "fourth"] as const;

/**
 * New thread's own shape while its composer loads: a bar where the question
 * stands, the box's outline at its size with the scope row under it, the
 * suggestions' row where the mode has one, and the foot line itself. A page's
 * loading shape (a title bar and rows) stood here before, and the column
 * jumped when the composer replaced it. The scope row is drawn in the real
 * row's two parts, so where a narrow composer wraps the row onto two lines the
 * outline wraps with it; with two bare bars it stayed 12px tall against the
 * row's 56px, and the suggestions dropped 44px when the composer came. Only
 * start-up styles draw it, since the question's own type loads with the
 * composer; the words stay for assistive technology, which cannot see the
 * shape. The bars hold still: a placeholder does not shimmer. On Home only the
 * box is on its way.
 */
export function NewThreadLoading(props: {
  readonly mode: OctantMode;
  /** What is opening, as assistive technology hears it. */
  readonly label?: string;
  /** The root of the screen on its way, where it is not the mode's New thread (Chat's start). */
  readonly className?: string;
  readonly foot?: NewThreadFootProps;
}) {
  const onHome = useContext(ComposerOnHomeContext);
  const label = props.label ?? "Opening composer";
  return (
    <section aria-label={label} className={props.className ?? ROOTS[props.mode]} role="status">
      <span className="sr-only">{label}…</span>
      <div className="welcome">
        {onHome ? null : (
          <div aria-hidden="true" className="welcome__heading">
            <span className="skeleton skeleton--still new-thread-loading__question" />
          </div>
        )}
        <ComposerOutline />
        {props.mode === "work" || onHome ? null : (
          <div aria-hidden="true" className="start-suggestions">
            {PILLS.map((pill) => (
              <span className="skeleton skeleton--still new-thread-loading__pill" key={pill} />
            ))}
          </div>
        )}
        {props.mode === "work" || onHome ? null : (
          <div aria-hidden="true" className="composer-start" />
        )}
        {props.foot === undefined ? null : <NewThreadFoot {...props.foot} />}
      </div>
    </section>
  );
}

/** The empty composer's box at its size. Home's outline draws it too, where the composer will stand. */
export function ComposerOutline() {
  return (
    <div aria-hidden="true" className="composer-stack">
      <div className="composer composer--carded">
        <div className="composer-frame">
          <div className="thread-composer__surface" data-shape="box">
            <div className="composer-field">
              <div className="composer-field__prompt">
                <div className="composer-input" />
              </div>
            </div>
            <div className="composer-row" data-start="true">
              <div className="composer-row__leading">
                <span className="composer-tray composer-tray--start">
                  <span className="skeleton skeleton--still new-thread-loading__chip" />
                </span>
              </div>
              <div className="composer-actions">
                <span className="skeleton skeleton--still new-thread-loading__chip" />
              </div>
            </div>
          </div>
          <div className="composer-under" />
        </div>
      </div>
    </div>
  );
}

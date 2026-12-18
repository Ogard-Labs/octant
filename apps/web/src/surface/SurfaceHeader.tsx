import { ArrowLeft } from "../ui/icons";
import type { ReactNode, Ref } from "react";
import { OctantIconButton } from "../ui/base/OctantButton";

export interface SurfaceProps {
  /** Names the landmark; surfaces use a labelled `<section>` by default. */
  readonly ariaLabel: string;
  readonly className?: string;
  readonly landmark?: "section" | "nav";
  /** Boards and canvases use the full width; lists keep the reading measure. */
  readonly measure?: "reading" | "wide";
  /**
   * The page's `SurfaceHeader`, for a page that scrolls. It stands over what
   * scrolls, not in it: a header pinned inside the scroller had to paint over
   * the rows passing under it, and on a see-through window that paint was a
   * dark bar across the page.
   */
  readonly header?: ReactNode;
  readonly children: ReactNode;
}

/**
 * The one page shell for lists, boards, readers, and preference pages. It
 * owns the reading measure and the ground, and with a `header` the scrolling
 * too; the header, toolbar, and sections inside it come from `SurfaceHeader`
 * and the `surface-*` recipes.
 */
export function Surface(props: SurfaceProps) {
  const classes = ["surface"];
  if (props.measure === "wide") classes.push("surface--wide");
  if (props.header !== undefined) classes.push("surface--headed");
  if (props.className !== undefined) classes.push(props.className);
  const Landmark = props.landmark ?? "section";
  return (
    <Landmark aria-label={props.ariaLabel} className={classes.join(" ")}>
      {props.header === undefined ? (
        <div className="surface__inner">{props.children}</div>
      ) : (
        <>
          <div className="surface__head">
            <div className="surface__inner">{props.header}</div>
          </div>
          <div className="surface__body">
            <div className="surface__inner">{props.children}</div>
          </div>
        </>
      )}
    </Landmark>
  );
}

export interface SurfaceHeaderProps {
  readonly title: string;
  /**
   * A fact that changes and that a person needs: a count, a time zone. It is
   * not a description of the page; the sidebar row already named it.
   */
  readonly detail?: string;
  readonly titleId?: string;
  /**
   * For a page that lands focus on its title when it opens. The title then
   * takes focus from script only (tabindex -1), so Tab never stops on it.
   */
  readonly titleRef?: Ref<HTMLHeadingElement>;
  /** Primary actions for the whole surface, at the trailing edge. */
  readonly actions?: ReactNode;
  /**
   * The one way to leave a reader route. Every surface that replaces the
   * workspace offers the same icon control at the leading edge; Close, ×, and
   * raised variants are not part of the language.
   */
  readonly onBack?: () => void;
}

/**
 * The page's toolbar: one row, at the size of the Settings page title, so a
 * destination opens on its content rather than on a heading about it.
 */
export function SurfaceHeader(props: SurfaceHeaderProps) {
  return (
    <header className="surface-header">
      {props.onBack === undefined ? null : (
        <OctantIconButton
          className="surface-header__back"
          label="Back to workspace"
          onClick={props.onBack}
          type="button"
        >
          <ArrowLeft aria-hidden="true" size={16} />
        </OctantIconButton>
      )}
      <div className="surface-header__copy">
        <h1
          className="oct-page-title"
          {...(props.titleId === undefined ? {} : { id: props.titleId })}
          {...(props.titleRef === undefined ? {} : { ref: props.titleRef, tabIndex: -1 })}
        >
          {props.title}
        </h1>
        {props.detail === undefined ? null : (
          <p className="oct-meta surface-header__detail">{props.detail}</p>
        )}
      </div>
      {props.actions === undefined ? null : (
        <div className="surface-header__actions">{props.actions}</div>
      )}
    </header>
  );
}

export interface SurfaceSectionProps {
  readonly label: string;
  readonly note?: ReactNode;
  /** Ghost actions that act on the whole section, on the label's line. */
  readonly actions?: ReactNode;
  readonly children?: ReactNode;
  readonly className?: string;
  /**
   * The hairline under the label, on by default for a section of rows; a
   * section of cards passes `false`, since the cards' edges already divide it.
   */
  readonly rule?: boolean;
}

/** A labelled group with the shared hairline rule under its label. */
export function SurfaceSection(props: SurfaceSectionProps) {
  return (
    <section
      aria-label={props.label}
      {...(props.rule === false ? { "data-rule": "none" } : {})}
      className={
        props.className === undefined ? "surface-section" : `surface-section ${props.className}`
      }
    >
      {props.actions === undefined ? (
        <h2 className="oct-section-label">{props.label}</h2>
      ) : (
        <div className="surface-section__head">
          <h2 className="oct-section-label">{props.label}</h2>
          <div className="surface-section__actions">{props.actions}</div>
        </div>
      )}
      {props.note === undefined ? null : <p className="surface-section__note">{props.note}</p>}
      {props.children}
    </section>
  );
}

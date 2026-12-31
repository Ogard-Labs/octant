import { createContext, use, useEffect, useMemo, useState, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { absoluteTimeFormatter, relativeTimeLabel } from "../lib/relativeTime";
import { useMinuteTick } from "../polling/useMinuteTick";
import { pageGround } from "../theme/pageGround";
import { OctantIconButton } from "../ui/base/OctantButton";
import { OctantSpinner } from "../ui/base/OctantSpinner";
import { ArrowLeft, RefreshCw } from "../ui/icons";

export interface SurfaceProps {
  /** Names the landmark; surfaces use a labelled `<section>` by default. */
  readonly ariaLabel: string;
  readonly className?: string;
  readonly landmark?: "section" | "nav";
  /**
   * Lists end at one right edge, the list measure. Boards and pages with a
   * reader beside their list use the full width.
   */
  readonly measure?: "list" | "wide";
  /**
   * The page's `SurfaceHeader`, for a page that scrolls. It stands over what
   * scrolls, not in it: a header pinned inside the scroller had to paint over
   * the rows passing under it, and on a see-through window that paint was a
   * dark bar across the page.
   */
  readonly header?: ReactNode;
  /**
   * One line that is true of the whole page, such as which Projects its numbers
   * cover. It stays in view under what scrolls.
   */
  readonly foot?: ReactNode;
  readonly bodyRef?: Ref<HTMLDivElement>;
  readonly children: ReactNode;
}

/** Where the page's bar holds its search and filters; null until the bar is drawn. */
const SurfaceToolsPlace = createContext<
  | {
      readonly place: HTMLElement | null;
      readonly setPlace: (place: HTMLElement | null) => void;
    }
  | undefined
>(undefined);

/**
 * The one page shell for lists, boards, readers, and preference pages. It
 * owns the list measure and the ground, and with a `header` the scrolling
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
        <SurfaceToolsFrame>
          <SurfaceHead>{props.header}</SurfaceHead>
          <div className="surface__body" ref={props.bodyRef}>
            <div className="surface__inner" ref={pageGround}>
              {props.children}
            </div>
          </div>
        </SurfaceToolsFrame>
      )}
      {props.foot === undefined ? null : <div className="surface__foot oct-meta">{props.foot}</div>}
    </Landmark>
  );
}

/**
 * Lets the page inside it put its search and filters in its bar. `Surface` has
 * one already; a page that lays out its own columns under a `SurfaceHead`
 * stands in one of these.
 */
export function SurfaceToolsFrame(props: { readonly children: ReactNode }) {
  const [place, setPlace] = useState<HTMLElement | null>(null);
  const value = useMemo(() => ({ place, setPlace }), [place]);
  return <SurfaceToolsPlace value={value}>{props.children}</SurfaceToolsPlace>;
}

/**
 * A page's search, filters and view switch. They stand in the page's bar beside
 * its title, wherever in the page the code that owns them is; in a narrow pane
 * they take a line of their own under it. On a page with no bar they are a
 * strip where they are drawn.
 */
export function SurfaceTools(props: {
  /** Names the group: "Board controls". */
  readonly label: string;
  /** One button or picker and nothing else: it keeps the title's line in a narrow pane too. */
  readonly single?: boolean;
  readonly children: ReactNode;
}) {
  const bar = use(SurfaceToolsPlace);
  const tools = (
    <div
      aria-label={props.label}
      className="surface-tools"
      data-single={props.single === true ? "true" : undefined}
      role="group"
    >
      {props.children}
    </div>
  );
  if (bar === undefined) return tools;
  return bar.place === null ? null : createPortal(tools, bar.place);
}

/** The row a page's header stands in, for a page that lays out its own columns under it. */
export function SurfaceHead(props: { readonly children: ReactNode }) {
  return (
    <div className="surface__head">
      <div className="surface__inner">{props.children}</div>
    </div>
  );
}

/** How fresh a page's content is, and the one control that reads it again. */
export interface SurfaceRefresh {
  /** Names the button, and is its tooltip: "Refresh board". */
  readonly label: string;
  /** When the page last read its content; absent before the first answer. */
  readonly updatedAt?: number | undefined;
  readonly busy?: boolean;
  /** The last read failed, so what the page shows is from the one before. */
  readonly failed?: boolean;
  /** Absent while there is nothing the page could read again. */
  readonly onRefresh?: (() => void) | undefined;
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
  /** What the page shows, picked beside its title: a repository, a workspace. */
  readonly scope?: ReactNode;
  readonly refresh?: SurfaceRefresh | undefined;
  /** Primary actions for the whole surface, at the trailing edge. */
  readonly actions?: ReactNode;
  /**
   * The way out of a page opened from another page. A page the rail opens has
   * none: the rail says where the person is, and the window's own Back steps
   * through the pages they came by. Close, ×, and raised variants are not part
   * of the language.
   */
  readonly onBack?: (() => void) | undefined;
  /** Where Back leads, when that is not the workspace: "Back to Artifacts". */
  readonly backLabel?: string;
}

/**
 * The page's bar, in the window's own top row, so a destination opens on its
 * content rather than on a heading about it. It reads in one order on every
 * page: the title, its line of state, what the page shows, its search and
 * filters (`SurfaceTools`), how fresh it is with Refresh, then its actions.
 */
export function SurfaceHeader(props: SurfaceHeaderProps) {
  const bar = use(SurfaceToolsPlace);
  return (
    <header className="surface-header">
      {props.onBack === undefined ? null : (
        <OctantIconButton
          className="surface-header__back"
          label={props.backLabel ?? "Back to workspace"}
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
        {props.scope === undefined ? null : (
          <div className="surface-header__scope">{props.scope}</div>
        )}
      </div>
      {bar === undefined ? null : <div className="surface-header__tools" ref={bar.setPlace} />}
      {props.actions === undefined && props.refresh === undefined ? null : (
        <div className="surface-header__actions">
          {props.refresh === undefined ? null : <HeaderRefresh {...props.refresh} />}
          {props.actions}
        </div>
      )}
    </header>
  );
}

/**
 * Refresh, whose tooltip says how old the page is. The bar says it in words only
 * when the last read failed, since the rows on screen are then older than a
 * person would think.
 */
function HeaderRefresh(props: SurfaceRefresh) {
  const now = useMinuteTick();
  const { busy = false, failed = false, onRefresh, updatedAt } = props;
  const at = updatedAt === undefined ? undefined : new Date(updatedAt);
  const age =
    at === undefined ? undefined : `Updated ${relativeTimeLabel(at.toISOString(), now.getTime())}`;
  return (
    <>
      <span className="oct-meta surface-header__freshness" role="status">
        {!failed ? null : busy ? (
          "Checking…"
        ) : (
          <>
            Couldn't refresh
            {at === undefined ? null : (
              <>
                {" · "}
                <time dateTime={at.toISOString()} title={absoluteTimeFormatter.format(at)}>
                  {age}
                </time>
              </>
            )}
          </>
        )}
      </span>
      {onRefresh === undefined ? null : (
        // Pressed again while it reads it does nothing, rather than turning
        // off: a disabled button drops the focus the press put on it.
        <OctantIconButton
          aria-busy={busy}
          aria-disabled={busy}
          label={props.label}
          onClick={() => {
            if (!busy) onRefresh();
          }}
          title={age === undefined ? props.label : `${props.label} · ${age}`}
          type="button"
        >
          {busy ? <OctantSpinner /> : <RefreshCw aria-hidden="true" size={16} />}
        </OctantIconButton>
      )}
    </>
  );
}

/**
 * When one of `answers` last changed on a page that has `settled`: the moment
 * its "Updated" counts from. Every read that lands counts, the page's own
 * polling as much as a press on Refresh.
 */
export function useAnsweredAt(
  settled: boolean,
  answers: ReadonlyArray<unknown>,
): number | undefined {
  const [at, setAt] = useState<number>();
  useEffect(() => {
    if (settled) setAt(Date.now());
  }, [settled, ...answers]);
  return at;
}

export interface SurfaceSectionProps {
  readonly label: string;
  readonly note?: ReactNode;
  /** Ghost actions that act on the whole section, on the label's line. */
  readonly actions?: ReactNode;
  readonly children?: ReactNode;
  readonly className?: string;
}

/** A labelled group with the shared hairline rule under its label. */
export function SurfaceSection(props: SurfaceSectionProps) {
  return (
    <section
      aria-label={props.label}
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

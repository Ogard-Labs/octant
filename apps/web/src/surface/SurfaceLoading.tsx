import { homeDetail, homeGreeting, type HomeThreadCounts } from "../home/homeCounts";
import { HomeColumns } from "../home/HomeColumns";
import { HomeRowsSkeleton } from "../home/HomeRowsSkeleton";
import { ComposerOutline } from "../shell/NewThreadLoading";

export type SurfaceLoadingProps =
  | {
      readonly variant?: "page";
      /** What is opening, as assistive technology hears it: "Opening Inbox". */
      readonly label: string;
      /** The measure of the page that is on its way; most destinations are wide. */
      readonly measure?: "list" | "wide";
    }
  | ({ readonly variant: "home" } & HomeOutlineProps);

const ROWS = ["first", "second", "third", "fourth", "fifth"] as const;

/**
 * The shape of a destination page while it loads: its title bar and a few
 * rows, in the frame the page itself draws in. A line of text in the middle of
 * the pane was replaced by a title in the corner when the page arrived, and
 * the whole pane jumped. The words stay for assistive technology, which cannot
 * see the shape.
 */
export function SurfaceLoading(props: SurfaceLoadingProps) {
  if (props.variant === "home") return <HomeOutline {...props} />;
  return (
    <div
      aria-label={props.label}
      className={
        props.measure === "list"
          ? "surface surface-loading"
          : "surface surface--wide surface-loading"
      }
      role="status"
    >
      <span className="sr-only">{props.label}…</span>
      <div aria-hidden="true" className="surface__inner">
        <div className="surface-header">
          <span className="skeleton surface-loading__title" />
        </div>
        <div className="surface-loading__rows">
          {ROWS.map((row) => (
            <span className="skeleton surface-loading__row" key={row} />
          ))}
        </div>
      </div>
    </div>
  );
}

export interface HomeOutlineProps {
  readonly counts: HomeThreadCounts;
  readonly displayName?: string | undefined;
  /** How many requests the window lists; undefined before its read of them has answered. */
  readonly requests: number | undefined;
  /** The sections the window can promise before the page asks, at as many rows as it can promise. */
  readonly sections: ReadonlyArray<{ readonly id: string; readonly rows: number }>;
}

/**
 * Home while its code loads: the title and its line of counts as the page
 * draws them, the composer's box, and a section only for what the window
 * already counts. A place held for a section that then has nothing in it is a
 * page that empties as it arrives. Its rules are start-up CSS, so it is the
 * first thing seen even before the reader pages' code arrives.
 */
function HomeOutline(props: HomeOutlineProps) {
  return (
    <div aria-label="Opening Home" className="surface surface--headed home-page" role="status">
      <span className="sr-only">Opening Home…</span>
      <div aria-hidden="true" className="surface__head">
        <div className="surface__inner">
          <div className="surface-header">
            <div className="surface-header__copy">
              <p className="oct-page-title">{homeGreeting(Date.now(), props.displayName)}</p>
              <p className="oct-meta surface-header__detail">
                {homeDetail(Date.now(), props.counts, props.requests)}
              </p>
            </div>
          </div>
        </div>
      </div>
      <div aria-hidden="true" className="surface__body">
        <div className="surface__inner">
          <div className="home-composer">
            <div className="welcome">
              <ComposerOutline />
            </div>
          </div>
          <HomeColumns
            main={props.sections.map(({ id, rows }) => (
              <div className="home-section" data-widget={id} key={id}>
                <div className="home-section__head">
                  <span className="skeleton home-section__bar-name" />
                </div>
                <HomeRowsSkeleton rows={rows} />
              </div>
            ))}
            side={[]}
          />
        </div>
      </div>
    </div>
  );
}

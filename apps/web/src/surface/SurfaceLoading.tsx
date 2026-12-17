import type { HomeBoardPlacements } from "@octant/contracts/shell";
import { homeDateLabel } from "../home/homeDate";
import { HomeBoardGrid } from "../home/HomeBoardGrid";
import { HomeStatusLine, type HomeThreadCounts } from "../home/HomeStatusLine";
import { HomeTileSkeletonSlots } from "../home/HomeTileSkeleton";

export type SurfaceLoadingProps =
  | {
      readonly variant?: "page";
      /** What is opening, as assistive technology hears it: "Opening Inbox". */
      readonly label: string;
      /** The measure of the page that is on its way; most destinations are wide. */
      readonly measure?: "reading" | "wide";
    }
  | ({ readonly variant: "board" } & HomeBoardOutlineProps);

const ROWS = ["first", "second", "third", "fourth", "fifth"] as const;

/**
 * The shape of a destination page while it loads: its title bar and a few
 * rows, in the frame the page itself draws in. A line of text in the middle of
 * the pane was replaced by a title in the corner when the page arrived, and
 * the whole pane jumped. The words stay for assistive technology, which cannot
 * see the shape.
 */
export function SurfaceLoading(props: SurfaceLoadingProps) {
  if (props.variant === "board") return <HomeBoardOutline {...props} />;
  return (
    <div
      aria-label={props.label}
      className={
        props.measure === "reading"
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

export interface HomeBoardOutlineProps {
  readonly overview?: boolean;
  /** The board's tiles in reading order, at their stored sizes. */
  readonly placements: HomeBoardPlacements;
  readonly counts: HomeThreadCounts;
  /** Whether the status line has its pull requests part, as the page will draw it. */
  readonly pullRequests: boolean;
  /** Whether the host offers the activity timeframe. The grid keeps it in the header. */
  readonly timeframe: boolean;
}

/**
 * Home while its code loads: the header and any status line as the page
 * draws them, and one placeholder per placement in the matching layout.
 * Its rules are start-up CSS, so it is the first
 * thing seen even before the reader pages' code arrives. A generic page
 * outline stood there first, then Home's list outline, then the page: three
 * shapes in a row on Home's first open (review, 2026-12-04).
 */
function HomeBoardOutline(props: HomeBoardOutlineProps) {
  return (
    <div
      aria-label="Opening Home"
      className={`surface surface--wide surface--headed home-page${props.overview ? " home-page--overview" : ""}`}
      role="status"
    >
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
            <div className="surface-header__actions">
              {props.timeframe && !props.overview ? (
                <span className="home-page__timeframe" />
              ) : null}
              {/* Refresh, Customize and New thread. */}
              <span className="home-page__control" />
              <span className="home-page__action home-page__customize" />
              <span className="home-page__action" />
            </div>
          </div>
        </div>
      </div>
      <div aria-hidden="true" className="surface__body">
        <div className="surface__inner">
          {props.overview ? null : (
            <HomeStatusLine
              counts={props.counts}
              {...(props.pullRequests ? { pullRequests: { total: undefined } } : {})}
            />
          )}
          <div className="home-board">
            <HomeBoardGrid overview={props.overview} placements={props.placements}>
              {props.placements.map((placement) => (
                <div
                  className="home-tile"
                  data-size={placement.size}
                  data-widget={placement.id}
                  key={placement.id}
                >
                  <div className="home-tile__head">
                    <span className="skeleton home-tile__bar-glyph" />
                    <span className="skeleton home-tile__bar-name" />
                  </div>
                  <HomeTileSkeletonSlots size={placement.size} />
                </div>
              ))}
            </HomeBoardGrid>
          </div>
        </div>
      </div>
    </div>
  );
}

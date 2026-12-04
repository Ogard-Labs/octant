import type {
  HomeWidgetGlyph,
  HomeWidgetPiece,
  HomeWidgetSize,
} from "@octant/contracts/home-widgets";
import { HOME_TILE_GEOMETRY } from "@octant/domain/home-board";
import { useId, useLayoutEffect, useRef, useState, type FocusEvent } from "react";
import { absoluteTimeFormatter } from "../../lib/relativeTime";
import { OctantBadge, type OctantBadgeProps } from "../../ui/base/OctantBadge";
import { OctantButton } from "../../ui/base/OctantButton";
import {
  Activity,
  BellRing,
  CalendarClock,
  ChartNoAxesColumn,
  CircleDot,
  CircleX,
  Clock,
  Gauge,
  GitBranchPlus,
  GitPullRequest,
  GitPullRequestDraft,
  History,
  List,
  MessageSquare,
  Monitor,
  Server,
  type IconComponent,
} from "../../ui/icons";
import type { HomeListTone } from "../homeListModel";
import { homeListMetaLine } from "../homeListModel";
import { HomeTileSkeletonSlots } from "../HomeTileSkeleton";
import {
  holdRows,
  type HeldRow,
  type HomeBoardRow,
  type HomeBoardRowGlyph,
  type HomeTileAction,
  type HomeWidgetReading,
} from "./reading";

const HEAD_GLYPHS: { readonly [Glyph in HomeWidgetGlyph]: IconComponent } = {
  request: BellRing,
  running: Activity,
  gauge: Gauge,
  "pull-request": GitPullRequest,
  clock: Clock,
  history: History,
  issue: CircleDot,
  chart: ChartNoAxesColumn,
  server: Server,
  computer: Monitor,
  automation: CalendarClock,
  handover: GitBranchPlus,
  "check-failed": CircleX,
  list: List,
};

const ROW_GLYPHS: { readonly [Glyph in HomeBoardRowGlyph]: IconComponent } = {
  ask: BellRing,
  running: Activity,
  thread: MessageSquare,
  "pull-request": GitPullRequest,
  "pull-request-draft": GitPullRequestDraft,
  issue: CircleDot,
  service: Server,
  computer: Monitor,
  automation: CalendarClock,
  handover: GitBranchPlus,
  "check-failed": CircleX,
};

/**
 * The chip a row's state wears at its end, in the tones the Pull requests
 * page's chips use. Running and a state with no tone of its own take the
 * quiet chip: the row's glyph already carries running in the accent.
 */
const CHIPS: { readonly [Tone in HomeListTone]: NonNullable<OctantBadgeProps["variant"]> } = {
  positive: "success",
  warning: "warning",
  negative: "destructive",
  running: "secondary",
  neutral: "secondary",
};

export interface HomeTileProps {
  /** The placement's widget id: kept on the tile, so a test or a scene can find it. */
  readonly id: string;
  readonly size: HomeWidgetSize;
  /** Absent while a plugin's widget is not known yet: its name's place holds a bar. */
  readonly name?: string;
  /** The plugin a widget comes from, said after its name so its controls never pass as Octant's. */
  readonly pluginName?: string;
  readonly glyph?: HomeWidgetGlyph;
  /** Absent while the widget is not known yet. */
  readonly piece?: HomeWidgetPiece;
  readonly reading: HomeWidgetReading;
  /** The read's own sentence for a list with nothing in it. */
  readonly emptySentence: string;
  readonly seeAll?: HomeTileAction | undefined;
}

function tileState(props: HomeTileProps): "loading" | "ready" | "empty" | "unavailable" | "failed" {
  const { reading } = props;
  if (props.piece !== "list" || reading.status === "loading") return "loading";
  if (reading.status === "ready") return reading.rows.length === 0 ? "empty" : "ready";
  return reading.status;
}

/**
 * One tile of the board. Its box is its size's, whatever it holds: a head of
 * glyph, name, count and See all, then the size's fixed number of 48px
 * slots. Loading puts still bars in every slot; empty says the read's one
 * sentence in the first slot and leaves the rest blank; rows fill slots from
 * the top and blank slots follow; a read that could not be made says why in
 * one sentence. The count is the read's whole total, so a list longer than
 * the slots says how much See all holds.
 */
export function HomeTile(props: HomeTileProps) {
  const nameId = useId();
  const state = tileState(props);
  const { reading } = props;
  const slots = HOME_TILE_GEOMETRY[props.size].slots;
  const Glyph = props.glyph === undefined ? undefined : HEAD_GLYPHS[props.glyph];
  return (
    <section
      aria-busy={state === "loading" ? "true" : undefined}
      aria-labelledby={nameId}
      className="home-tile"
      data-size={props.size}
      data-state={state}
      data-widget={props.id}
    >
      <header className="home-tile__head">
        {Glyph === undefined ? (
          <span aria-hidden="true" className="skeleton skeleton--still home-tile__bar-glyph" />
        ) : (
          <Glyph aria-hidden="true" className="home-tile__glyph" size={16} />
        )}
        <h2 className="home-tile__name" id={nameId}>
          {props.name === undefined ? (
            <>
              <span className="sr-only">A plugin's widget</span>
              <span aria-hidden="true" className="skeleton skeleton--still home-tile__bar-name" />
            </>
          ) : (
            <>
              <span className="home-tile__title">{props.name}</span>
              {props.pluginName === undefined ? null : (
                <span className="home-tile__plugin">{` · ${props.pluginName}`}</span>
              )}
            </>
          )}
        </h2>
        <span className="home-tile__count">
          {reading.status === "ready" && props.piece === "list" ? String(reading.rows.length) : ""}
        </span>
        {props.seeAll === undefined ? null : (
          <OctantButton
            aria-label={`See all of ${props.name ?? "this widget"}`}
            className="home-tile__see-all window-no-drag"
            onClick={props.seeAll.onSelect}
            size="sm"
            type="button"
            variant="link"
          >
            {props.seeAll.label}
          </OctantButton>
        )}
      </header>
      {state === "loading" ? (
        <HomeTileSkeletonSlots size={props.size} />
      ) : reading.status === "ready" && reading.rows.length > 0 ? (
        <HomeListPiece rows={reading.rows} slots={slots} title={props.name ?? ""} />
      ) : (
        <ul className="home-tile__slots">
          <li className="home-tile__slot home-tile__sentence">
            <HomeTileSentence
              {...(reading.status === "ready"
                ? (reading.empty ?? { sentence: props.emptySentence })
                : reading.status === "loading"
                  ? { sentence: "" }
                  : reading)}
            />
          </li>
          <BlankSlots count={slots - 1} />
        </ul>
      )}
    </section>
  );
}

const BLANK_KEYS = Array.from(
  { length: HOME_TILE_GEOMETRY.large.slots },
  (_, index) => `blank-${String(index)}`,
);

/**
 * The slots a tile has no row for, drawn rather than left out, so every
 * state of a tile holds its size's number of slots.
 */
function BlankSlots(props: { readonly count: number }) {
  return BLANK_KEYS.slice(0, Math.max(0, props.count)).map((key) => (
    <li aria-hidden="true" className="home-tile__slot" data-blank="" key={key} />
  ));
}

function HomeTileSentence(props: { readonly sentence: string; readonly action?: HomeTileAction }) {
  return (
    <>
      <span className="home-tile__quiet">{props.sentence}</span>
      {props.action === undefined ? null : (
        <OctantButton
          className="window-no-drag"
          onClick={props.action.onSelect}
          size="sm"
          type="button"
          variant="outline"
        >
          {props.action.label}
        </OctantButton>
      )}
    </>
  );
}

/**
 * A list's rows in the tile's slots. While the pointer is over the tile or
 * focus is in it, each drawn row keeps its slot (see {@link holdRows}).
 */
function HomeListPiece(props: {
  readonly rows: ReadonlyArray<HomeBoardRow>;
  readonly slots: number;
  readonly title: string;
}) {
  const [pointerIn, setPointerIn] = useState(false);
  const [focusIn, setFocusIn] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const drawn = useRef<ReadonlyArray<HeldRow>>([]);
  const held = holdRows(drawn.current, props.rows, pointerIn || focusIn, props.slots);
  useLayoutEffect(() => {
    drawn.current = held;
    // An answered request's buttons leave the row once it settles, and the
    // focus they held goes to the page with no blur: the tile kept holding
    // its rows after the pointer had left.
    if (focusIn && !(list.current?.contains(document.activeElement) ?? false)) setFocusIn(false);
  });
  const leaveFocus = (event: FocusEvent<HTMLUListElement>) => {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !event.currentTarget.contains(next)) setFocusIn(false);
  };
  return (
    <ul
      aria-label={props.title}
      className="home-tile__slots"
      onBlur={leaveFocus}
      onFocus={() => setFocusIn(true)}
      onPointerEnter={() => setPointerIn(true)}
      onPointerLeave={() => setPointerIn(false)}
      ref={list}
    >
      {held.map(({ row, settled }) => (
        <li
          className="home-tile__slot"
          data-row-id={row.id}
          key={row.id}
          {...(settled ? { "data-settled": "" } : {})}
        >
          {row.custom === undefined ? (
            <HomeTileRow row={row} />
          ) : (
            <div className="home-tile__custom">{row.custom(settled)}</div>
          )}
        </li>
      ))}
      <BlankSlots count={props.slots - held.length} />
    </ul>
  );
}

function HomeTileRow(props: { readonly row: HomeBoardRow }) {
  const { row } = props;
  const Glyph = ROW_GLYPHS[row.glyph];
  const meta = homeListMetaLine(row.meta);
  const face = (
    <>
      <span aria-label={row.label} className="home-tile__row-glyph" data-tone={row.tone} role="img">
        <Glyph aria-hidden="true" size={16} />
      </span>
      <span className="home-tile__text">
        <span className="home-tile__row-title" title={row.title}>
          {row.title}
        </span>
        <span
          className="oct-meta home-tile__row-meta"
          {...(row.at === undefined
            ? {}
            : { title: absoluteTimeFormatter.format(new Date(row.at)) })}
        >
          {meta}
        </span>
      </span>
    </>
  );
  return (
    <>
      {row.onOpen === undefined ? (
        <span className="home-tile__face">{face}</span>
      ) : (
        <OctantButton
          className="home-tile__face window-no-drag"
          onClick={row.onOpen}
          type="button"
          variant="bare"
        >
          {face}
        </OctantButton>
      )}
      <span className="home-tile__end">
        {row.chip === undefined ? null : (
          <OctantBadge data-tone={row.tone} variant={CHIPS[row.tone]}>
            {row.chip}
          </OctantBadge>
        )}
        {row.controls}
      </span>
    </>
  );
}

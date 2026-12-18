import type {
  HomeWidgetFigure,
  HomeWidgetGlyph,
  HomeWidgetSeries,
  HomeWidgetSize,
  HomeWidgetView,
} from "@octant/contracts/home-widgets";
import { HOME_TILE_GEOMETRY } from "@octant/domain/home-board";
import { PULL_REQUEST_PRESENTATION } from "@octant/theme/status-presentation";
import {
  Fragment,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from "react";
import { pullRequestLabel } from "../../code/pullRequestListView";
import { absoluteTimeFormatter } from "../../lib/relativeTime";
import { useMinuteTick } from "../../polling/useMinuteTick";
import { OctantTooltip } from "../../ui/base/OctantTooltip";
import { ProviderGlyph } from "../../providers/ProviderGlyph";
import { OctantStatusChip } from "../../ui/base/OctantStatusChip";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantDialog } from "../../ui/base/OctantDialog";
import { StatusGlyph } from "../../ui/StatusGlyph";
import {
  PullRequestContextMenu,
  PullRequestMoreMenu,
  usePullRequestActions,
} from "../../code/PullRequestActionsMenu";
import {
  Activity,
  ArrowRight,
  BellRing,
  CalendarClock,
  ChartNoAxesColumn,
  ChevronRight,
  CircleDot,
  CircleHelp,
  CircleX,
  Clock,
  Folder,
  Forward,
  Gauge,
  GitBranch,
  GitPullRequest,
  History,
  List,
  MessageSquare,
  Pin,
  HostTower,
  Radio,
  Ticket,
  X,
  type IconComponent,
} from "../../ui/icons";
import { homeListMetaLine } from "../homeListModel";
import { HomeTileSkeletonSlots } from "../HomeTileSkeleton";
import { HomeTileArrangeEnd, HomeTileGrip, type HomeTileArrange } from "./HomeTileArrange";
import {
  HOME_COUNT_CAPTIONS,
  holdRows,
  type HeldRow,
  type HomeBoardKindGlyph,
  type HomeBoardRow,
  type HomeBoardRowGlyph,
  type HomeChart,
  type HomeCount as HomeCountFact,
  type HomeFigure,
  type HomeMeterFigure,
  type HomeTileAction,
  type HomeWidgetReading,
} from "./reading";

export const HEAD_GLYPHS: { readonly [Glyph in HomeWidgetGlyph]: IconComponent } = {
  request: BellRing,
  running: Activity,
  gauge: Gauge,
  "pull-request": GitPullRequest,
  clock: Clock,
  history: History,
  issue: Ticket,
  chart: ChartNoAxesColumn,
  server: Radio,
  computer: HostTower,
  automation: CalendarClock,
  handover: Forward,
  "check-failed": CircleX,
  list: List,
  repository: Folder,
  branch: GitBranch,
  pin: Pin,
};

const KIND_GLYPHS: { readonly [Glyph in HomeBoardKindGlyph]: IconComponent } = {
  ask: BellRing,
  thread: MessageSquare,
  issue: CircleDot,
  service: Radio,
  computer: HostTower,
  automation: CalendarClock,
  handover: Forward,
  "check-failed": CircleX,
  repository: Folder,
  branch: GitBranch,
  pin: Pin,
};

function isKindGlyph(glyph: HomeBoardRowGlyph): glyph is HomeBoardKindGlyph {
  return Object.hasOwn(KIND_GLYPHS, glyph);
}

export interface HomeTileProps {
  readonly overview?: boolean;
  readonly timeframe?: ReactNode;
  /** The placement's widget id: kept on the tile, so a test or a scene can find it. */
  readonly id: string;
  readonly size: HomeWidgetSize;
  /** Absent while a plugin's widget is not known yet: its name's place holds a bar. */
  readonly name?: string;
  /** The plugin a widget comes from, said after its name so its controls never pass as Octant's. */
  readonly pluginName?: string;
  readonly glyph?: HomeWidgetGlyph;
  /** The piece the widget draws and, for figures and a chart, which facts; absent while the widget is not known yet. */
  readonly view?: HomeWidgetView;
  /** Optional read-only body (e.g. a pinned Canvas block) drawn in place of the standard piece when ready. */
  readonly body?: ReactNode | undefined;
  readonly reading: HomeWidgetReading;
  /** The read's own sentence for a tile with nothing in it. */
  readonly emptySentence: string;
  readonly seeAll?: HomeTileAction | undefined;
  /**
   * Present while the person arranges the board: the head holds the grip,
   * the sizes and Remove in place of the link, and what the tile holds stays
   * in view but out of reach, so a press or a drag never opens a row.
   */
  readonly arrange?: HomeTileArrange | undefined;
}

/** How many facts a figures tile shows: two side by side in a Small tile, four in a Wide or Large one. */
const FIGURES_PER_SIZE: { readonly [Size in HomeWidgetSize]: number } = {
  small: 2,
  wide: 4,
  large: 4,
};

/** The facts a figures tile shows: those its widget names, in the widget's order, as many as fit. */
function shownFigures(
  named: ReadonlyArray<HomeWidgetFigure>,
  figures: ReadonlyArray<HomeFigure>,
  size: HomeWidgetSize,
): ReadonlyArray<HomeFigure> {
  return named
    .flatMap((name) => figures.filter((figure) => figure.figure === name))
    .slice(0, FIGURES_PER_SIZE[size]);
}

function seriesTotal(chart: HomeChart, series: HomeWidgetSeries): number {
  return chart.hours[series].reduce((total, value) => total + value, 0);
}

type TileState = "loading" | "ready" | "empty" | "unavailable" | "failed";

function tileState(props: HomeTileProps): TileState {
  const { reading, view } = props;
  if (reading.status === "loading") return "loading";
  if (reading.status !== "ready") return reading.status;
  if (props.body !== undefined) return "ready";
  if (view === undefined) return "loading";
  switch (view.piece) {
    case "list":
      return reading.rows.length === 0 ? "empty" : "ready";
    case "figures":
      return shownFigures(view.figures, reading.figures ?? [], props.size).length === 0
        ? "empty"
        : "ready";
    case "chart":
      return reading.chart === undefined || seriesTotal(reading.chart, view.series) === 0
        ? "empty"
        : "ready";
  }
}

/**
 * One tile of the board. Its box is its size's, whatever it holds: a head of
 * glyph, linked name and count, then the widget's piece. A list has the
 * size's fixed number of 40px slots: loading puts placeholder bars in every slot,
 * empty says the read's one sentence in the first slot and leaves the rest
 * blank, and rows fill slots from the top with blank slots after. Figures
 * and a chart draw their places from the first frame and only their values
 * arrive. A read that could not be made says why in one sentence. A list's
 * count is the read's whole total, so a list longer than the slots says how
 * many it shows of how many the full list holds ("3 of 24").
 */
export function HomeTile(props: HomeTileProps) {
  const nameId = useId();
  const state = tileState(props);
  const { reading } = props;
  const Glyph = props.glyph === undefined ? undefined : HEAD_GLYPHS[props.glyph];
  const { arrange } = props;
  const arrangeName = props.name ?? props.id;
  // Settings and the source Canvas remain useful without any list rows.
  const seeAll = props.view?.piece === "list" && state !== "ready" ? undefined : props.seeAll;
  const count =
    reading.status === "ready" &&
    props.view?.piece === "list" &&
    (reading.rows.length > 0 || reading.empty === undefined)
      ? reading.rows.length
      : undefined;
  // A list longer than its slots says how many it shows of how many: "24"
  // over three rows read as a miscount (review, 2026-12-18).
  const shownSlots = HOME_TILE_GEOMETRY[props.size].slots;
  const countLabel =
    count !== undefined && count > shownSlots ? `${shownSlots} of ${count}` : count;
  const singleDecision =
    props.overview &&
    reading.status === "ready" &&
    count === 1 &&
    reading.rows[0]?.decision !== undefined;
  const heading = (
    <>
      <span className="home-tile__label" id={nameId}>
        {props.name === undefined ? (
          <>
            <span className="sr-only">A plugin's widget</span>
            <span aria-hidden="true" className="skeleton home-tile__bar-name" />
          </>
        ) : (
          <>
            <span className="home-tile__title">{props.name}</span>
            {props.pluginName === undefined ? null : (
              <span className="home-tile__plugin">{` · ${props.pluginName}`}</span>
            )}
          </>
        )}
      </span>
      {arrange === undefined && count !== undefined && !singleDecision ? (
        <span
          className="home-tile__count"
          id={`${nameId}-count`}
          data-has-count={count > 0 ? "true" : undefined}
        >
          {countLabel}
        </span>
      ) : null}
    </>
  );
  return (
    <section
      aria-busy={state === "loading" ? "true" : undefined}
      aria-labelledby={nameId}
      className="home-tile octant-card"
      data-size={props.size}
      data-state={state}
      data-widget={props.id}
      {...(arrange === undefined
        ? {}
        : {
            draggable: true,
            "data-dragging": arrange.drag.dragging ? "true" : undefined,
            "data-drop-target": arrange.drag.target ? "true" : undefined,
            onDragStart: arrange.drag.onDragStart,
            onDragOver: arrange.drag.onDragOver,
            onDrop: arrange.drag.onDrop,
            onDragEnd: arrange.drag.onDragEnd,
          })}
    >
      <header className={singleDecision ? "sr-only" : "home-tile__head"}>
        {arrange === undefined ? null : <HomeTileGrip arrange={arrange} name={arrangeName} />}
        {Glyph === undefined ? (
          <span aria-hidden="true" className="skeleton home-tile__bar-glyph" />
        ) : (
          <Glyph aria-hidden="true" className="home-tile__glyph" size={16} />
        )}
        <h2
          aria-labelledby={nameId}
          className={props.timeframe ? "sr-only" : "home-tile__name"}
          title={props.name}
        >
          {arrange !== undefined || seeAll === undefined || singleDecision ? (
            heading
          ) : (
            <OctantButton
              aria-label={`See all of ${arrangeName}${props.pluginName === undefined ? "" : ` · ${props.pluginName}`}`}
              aria-describedby={count === undefined ? undefined : `${nameId}-count`}
              className="home-tile__destination"
              onClick={seeAll.onSelect}
              type="button"
              variant="bare"
            >
              {heading}
              <ChevronRight aria-hidden="true" size={16} />
            </OctantButton>
          )}
        </h2>
        {props.timeframe}
        {arrange === undefined ? null : (
          <HomeTileArrangeEnd arrange={arrange} name={arrangeName} size={props.size} />
        )}
      </header>
      <div className="home-tile__body" inert={arrange !== undefined}>
        <HomeTileBody {...props} state={state} />
      </div>
    </section>
  );
}

function HomeTileBody(props: HomeTileProps & { readonly state: TileState }) {
  const { reading, state, view } = props;
  const slots = HOME_TILE_GEOMETRY[props.size].slots;
  const sentence = (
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
  );
  if (reading.status === "unavailable" || reading.status === "failed") return sentence;
  if (reading.status === "ready" && props.body !== undefined) return props.body;
  if (view?.piece === "figures") {
    if (state === "empty") return sentence;
    const figures: ReadonlyArray<HomeWidgetFigure> =
      props.overview && props.id === "activity"
        ? ["runs", "prs-merged", "issues-closed", "releases-published"]
        : view.figures;
    return (
      <HomeFiguresPiece
        overview={props.overview === true}
        figures={
          reading.status === "ready"
            ? shownFigures(figures, reading.figures ?? [], props.size)
            : placeholderFigures(figures, props.size)
        }
      />
    );
  }
  if (view?.piece === "chart") {
    const chart = reading.status === "ready" ? reading.chart : undefined;
    if (props.overview && chart !== undefined) {
      const total = seriesTotal(chart, view.series);
      return (
        <div className="home-today">
          <dl>
            <div>
              <dt>Turns</dt>
              <dd>{total}</dd>
            </div>
          </dl>
          {total > 1 ? (
            <HomeChartPiece chart={chart} series={view.series} size={props.size} overview />
          ) : null}
        </div>
      );
    }
    return (
      <HomeChartPiece
        chart={chart}
        series={view.series}
        size={props.size}
        {...(state === "empty" ? { empty: props.emptySentence } : {})}
      />
    );
  }
  if (state === "loading") return <HomeTileSkeletonSlots size={props.size} />;
  if (reading.status === "ready" && reading.rows.length > 0) {
    return (
      <HomeListPiece
        rows={reading.rows}
        slots={slots}
        title={props.name ?? ""}
        overview={props.overview === true}
        onOpenAll={props.seeAll?.onSelect}
      />
    );
  }
  return sentence;
}

/** A tile's facts before its read answers: each count with its caption and bars, or a meter's bars. */
type DrawnFigure = HomeFigure | { readonly kind: "meter-bars"; readonly id: string };

function placeholderFigures(
  named: ReadonlyArray<HomeWidgetFigure>,
  size: HomeWidgetSize,
): ReadonlyArray<DrawnFigure> {
  return named
    .flatMap(
      (name): ReadonlyArray<DrawnFigure> =>
        name === "plan-windows"
          ? Array.from({ length: FIGURES_PER_SIZE[size] }, (_, index) => ({
              kind: "meter-bars",
              id: String(index),
            }))
          : [{ kind: "count", figure: name }],
    )
    .slice(0, FIGURES_PER_SIZE[size]);
}

/**
 * One to four facts in the tile's body, two to a row where the tile is
 * narrow and side by side where it is wide (a container query on the tile,
 * never its size's name).
 */
function HomeFiguresPiece(props: {
  readonly figures: ReadonlyArray<DrawnFigure>;
  readonly overview: boolean;
}) {
  const noteId = useId();
  // The overview can grow to hold one full explanation. Fixed board tiles
  // need the compact notes to keep their two rows of figures in bounds.
  const missing = props.figures.flatMap((figure) =>
    figure.kind === "count" && figure.value === "—" && figure.note ? [figure.note] : [],
  );
  // Where any figure counts something, a note saying there are no records reads
  // against that value: the missing figures then keep their dash alone, with
  // the reason on hover and for assistive technology.
  const anyValue = props.figures.some(
    (figure) =>
      figure.kind === "count" &&
      figure.value !== undefined &&
      figure.value !== "—" &&
      figure.value !== "0",
  );
  const quietMissing = props.overview && anyValue;
  const shared =
    props.overview && !anyValue
      ? missing.find((note, index) => missing.indexOf(note) !== index)
      : undefined;
  const counts = props.figures.every((figure) => figure.kind === "count");
  return (
    <div
      className="home-figures"
      data-count={String(props.figures.length)}
      data-piece={counts ? "counts" : "meters"}
    >
      {shared === undefined ? null : (
        <span className="home-figures__note oct-meta" id={noteId}>
          {shared}
        </span>
      )}
      {props.figures.map((figure) => {
        switch (figure.kind) {
          case "count":
            return (
              <HomeCount
                count={figure}
                key={figure.figure}
                overview={props.overview}
                quietMissing={quietMissing}
                sharedNoteId={
                  shared !== undefined && figure.value === "—" && figure.note === shared
                    ? noteId
                    : undefined
                }
              />
            );
          case "meter":
            return <HomeMeter key={figure.id} meter={figure} overview={props.overview} />;
          case "meter-bars":
            return (
              <div aria-hidden="true" className="home-meter" key={figure.id}>
                <span className="skeleton home-meter__bar-caption" />
                <span className="skeleton home-meter__track" />
              </div>
            );
        }
      })}
    </div>
  );
}

/**
 * A count: its caption, its value in tabular digits, and one line under it.
 * A value not yet known, and its line, are placeholder bars at their size. A value
 * with records behind it opens them.
 */
function HomeCount(props: {
  readonly count: HomeCountFact;
  readonly overview: boolean;
  /** The overview shows other values, so a missing figure is its dash alone. */
  readonly quietMissing?: boolean;
  readonly sharedNoteId: string | undefined;
}) {
  const { count } = props;
  const caption = HOME_COUNT_CAPTIONS[count.figure];
  const quietNote =
    (props.overview && count.value !== "—" && count.shortNote === undefined) ||
    (props.quietMissing === true && count.value === "—");
  const title = [
    caption,
    count.source,
    quietNote && count.note !== count.source ? count.note : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      aria-label={caption}
      aria-describedby={props.sharedNoteId}
      className="home-figure"
      role="group"
      {...(count.source === undefined ? {} : { title })}
    >
      <span className="oct-meta home-figure__caption">{caption}</span>
      <span className="home-figure__value">
        {count.value === undefined ? (
          <span aria-hidden="true" className="skeleton home-figure__bar-value" />
        ) : count.onOpen === undefined ? (
          count.value
        ) : (
          <OctantButton
            aria-label={`${caption}: ${count.value}. Show records`}
            className="home-figure__open window-no-drag"
            onClick={count.onOpen}
            type="button"
            variant="bare"
          >
            {count.value}
            <ChevronRight aria-hidden="true" className="home-figure__chevron" size={16} />
          </OctantButton>
        )}
      </span>
      {props.sharedNoteId !== undefined ? null : (
        <span className={quietNote ? "sr-only" : "oct-meta home-figure__note"} title={count.note}>
          {count.note === undefined ? (
            <span aria-hidden="true" className="skeleton home-figure__bar-note" />
          ) : count.shortNote !== undefined ? (
            <>
              <span aria-hidden="true">{count.shortNote}</span>
              <span className="sr-only">{count.note}</span>
            </>
          ) : (
            count.note
          )}
        </span>
      )}
    </div>
  );
}

/**
 * How much of a plan's window is left, as the rail's account card draws it:
 * the window and what is left, one track, and when it resets. The words
 * carry the standing, so the track's warning ink is never the only sign.
 */
function HomeMeter(props: { readonly meter: HomeMeterFigure; readonly overview: boolean }) {
  const { meter } = props;
  const noteId = useId();
  const percent = meter.level === "spent" ? 0 : Math.round(meter.left * 100);
  return (
    <div
      aria-describedby={meter.note === undefined ? undefined : noteId}
      aria-label={meter.caption}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={percent}
      aria-valuetext={meter.standing}
      className="home-meter"
      data-level={meter.level}
      role="meter"
    >
      <span className="home-meter__head">
        {props.overview ? (
          <ProviderGlyph driverKind={meter.driverKind} displayName={meter.caption} size={16} />
        ) : null}
        <span className="home-meter__caption" title={meter.caption}>
          {meter.caption}
        </span>
        {meter.level === "near" ? (
          <OctantStatusChip className="home-meter__standing" tone="neutral">
            {meter.standing}
          </OctantStatusChip>
        ) : (
          <span className="home-meter__standing">{meter.standing}</span>
        )}
      </span>
      <span className="home-meter__track">
        <span className="home-meter__fill" style={{ width: `${String(percent)}%` }} />
        {meter.pace === undefined || meter.pace <= 0.02 || meter.pace >= 0.98 ? null : (
          <span
            aria-hidden="true"
            className="home-meter__pace"
            style={{ insetInlineStart: `${String(Math.round(meter.pace * 100))}%` }}
          />
        )}
      </span>
      {meter.note === undefined ? null : (
        <span className="oct-meta home-meter__note" id={noteId}>
          {meter.note}
        </span>
      )}
    </div>
  );
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const TICKS = [0, 6, 12, 18];

const SERIES: ReadonlyArray<HomeWidgetSeries> = ["turns", "finished", "failed"];

/** What each series counts, after the headline figure and in a Large tile's facts. */
const SERIES_WORDS: { readonly [Series in HomeWidgetSeries]: string } = {
  turns: "turns",
  finished: "finished",
  failed: "failed",
};

const SERIES_COLUMNS: { readonly [Series in HomeWidgetSeries]: string } = {
  turns: "Turns",
  finished: "Finished",
  failed: "Failed",
};

const SERIES_TABLE_CAPTIONS: { readonly [Series in HomeWidgetSeries]: string } = {
  turns: "Turns today by hour",
  finished: "Finished turns today by hour",
  failed: "Failed turns today by hour",
};

function todayAt(hour: number): Date {
  const at = new Date();
  at.setHours(hour, 0, 0, 0);
  return at;
}

/**
 * Bars over today's 24 hours under the day's total. The axis is drawn from
 * the first frame and only the bars' heights arrive, so the chart never
 * changes shape. A Large tile adds the other series as facts. The values are
 * also in a table only a screen reader reads.
 */
function HomeChartPiece(props: {
  readonly chart: HomeChart | undefined;
  readonly overview?: boolean;
  readonly series: HomeWidgetSeries;
  readonly size: HomeWidgetSize;
  /** Said in the headline's place, over an axis that stays drawn. */
  readonly empty?: string;
}) {
  const { chart, series } = props;
  const hourLabel = useMemo(() => new Intl.DateTimeFormat(undefined, { hour: "numeric" }), []);
  const currentHour = useMinuteTick().getHours();
  const [focusedHour, setFocusedHour] = useState<number>();
  const values = chart?.hours[series];
  const highest = Math.max(1, ...(values ?? []));
  const total = chart === undefined ? undefined : seriesTotal(chart, series);
  const label = series === "turns" && total === 1 ? "turn" : SERIES_WORDS[series];
  const others = SERIES.filter((other) => other !== series);
  return (
    <div className="home-chart" data-size={props.size}>
      {props.overview ? null : (
        <p className="home-chart__headline">
          {props.empty !== undefined ? (
            <span className="home-tile__quiet">{props.empty}</span>
          ) : chart === undefined ? (
            <span aria-hidden="true" className="skeleton home-chart__bar-total" />
          ) : (
            <>
              <span className="home-chart__total">{total}</span>
              <span className="oct-meta">{`${label} today`}</span>
            </>
          )}
        </p>
      )}
      {props.size === "large" ? (
        <p className="oct-meta home-chart__facts">
          {chart === undefined
            ? null
            : others
                .map((other) => `${String(seriesTotal(chart, other))} ${SERIES_WORDS[other]}`)
                .join(" · ")}
        </p>
      ) : null}
      <div
        className="home-chart__plot"
        onBlur={() => setFocusedHour(undefined)}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey || focusedHour === undefined) return;
          const next = {
            ArrowRight: Math.min(23, focusedHour + 1),
            ArrowLeft: Math.max(0, focusedHour - 1),
            Home: 0,
            End: 23,
          }[event.key];
          if (next === undefined) return;
          event.preventDefault();
          event.currentTarget.querySelector<HTMLElement>(`[data-hour="${next}"]`)?.focus();
        }}
      >
        {HOURS.map((hour) => {
          const value = values?.[hour] ?? 0;
          const unit = series === "turns" && value === 1 ? "turn" : SERIES_WORDS[series];
          const detail = `${hourLabel.format(todayAt(hour))} · ${value} ${unit}`;
          return (
            <OctantTooltip
              disabled={values === undefined}
              key={hour}
              label={hour === currentHour ? `Now · ${detail}` : detail}
              side="top"
            >
              <span
                aria-current={hour === currentHour ? "time" : undefined}
                aria-hidden={values === undefined || undefined}
                aria-label={detail}
                className="home-chart__hour"
                data-hour={hour}
                onFocus={() => setFocusedHour(hour)}
                role="img"
                tabIndex={
                  values === undefined ? undefined : hour === (focusedHour ?? currentHour) ? 0 : -1
                }
              >
                <span
                  className="home-chart__bar"
                  style={{ height: `${String((value / highest) * 100)}%` }}
                />
              </span>
            </OctantTooltip>
          );
        })}
      </div>
      <div aria-hidden="true" className="home-chart__axis">
        {TICKS.map((hour) => (
          <span className="home-chart__tick" key={hour}>
            {hourLabel.format(todayAt(hour))}
          </span>
        ))}
      </div>
      {values === undefined ? null : (
        <table className="sr-only">
          <caption>{SERIES_TABLE_CAPTIONS[series]}</caption>
          <thead>
            <tr>
              <th scope="col">Hour</th>
              <th scope="col">{SERIES_COLUMNS[series]}</th>
            </tr>
          </thead>
          <tbody>
            {HOURS.map((hour) => (
              <tr key={hour}>
                <th scope="row">{hourLabel.format(todayAt(hour))}</th>
                <td>{values[hour] ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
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

export function HomeTileSentence(props: {
  readonly sentence: string;
  readonly action?: HomeTileAction;
}) {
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
  readonly overview: boolean;
  readonly onOpenAll: (() => void) | undefined;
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
      {held.map(({ row, settled }) => {
        const slotContent =
          props.overview && row.decision !== undefined && !settled ? (
            <HomeDecision
              decision={row.decision}
              title={row.title}
              onOpenInbox={props.rows.length === 1 ? props.onOpenAll : undefined}
            />
          ) : row.custom === undefined ? (
            <HomeTileRow row={row} />
          ) : (
            <div className="home-tile__custom">{row.custom(settled)}</div>
          );
        const liProps = {
          className: "home-tile__slot",
          "data-row-id": row.id,
          ...(settled ? { "data-settled": "" } : {}),
        };
        if (row.pullRequest !== undefined) {
          return (
            <PullRequestContextMenu
              key={row.id}
              pullRequest={row.pullRequest.identity}
              render={<li {...liProps} />}
              title={row.pullRequest.title}
            >
              {slotContent}
            </PullRequestContextMenu>
          );
        }
        return (
          <li {...liProps} key={row.id}>
            {slotContent}
          </li>
        );
      })}
      <BlankSlots count={props.slots - held.length} />
    </ul>
  );
}

/** Inbox shows a lone decision's options. With several requests, target the specific thread. */
function HomeDecision(props: {
  readonly decision: NonNullable<HomeBoardRow["decision"]>;
  readonly title: string;
  readonly onOpenInbox: (() => void) | undefined;
}) {
  const { decision } = props;
  return (
    <div className="home-decision">
      <div className="home-decision__copy">
        <div className="home-decision__context oct-meta">
          <CircleHelp aria-hidden="true" size={16} />
          {props.onOpenInbox === undefined ? null : <strong>Needs you · </strong>}
          {decision.context}
        </div>
        <OctantButton
          className="home-decision__question window-no-drag"
          onClick={decision.openThread}
          title={props.title}
          type="button"
          variant="bare"
        >
          {decision.question}
        </OctantButton>
      </div>
      <OctantButton
        className="window-no-drag"
        onClick={props.onOpenInbox ?? decision.openThread}
        type="button"
      >
        Answer <ArrowRight aria-hidden="true" size={16} />
      </OctantButton>
    </div>
  );
}

/**
 * See all for a list with no page of its own (Handovers): every row the read
 * has, drawn as it is in a slot, in a dialog over Home. The tile shows only
 * as many rows as its slots hold, and the rest had nowhere else to be acted on.
 */
export function HomeWholeList(props: {
  readonly name: string;
  readonly reading: HomeWidgetReading;
  readonly emptySentence: string;
  readonly onClose: () => void;
}) {
  const titleId = useId();
  const { reading } = props;
  const sentence =
    reading.status === "loading"
      ? "Loading…"
      : reading.status === "ready"
        ? (reading.empty?.sentence ?? props.emptySentence)
        : reading.sentence;
  return (
    <OctantDialog
      className="home-whole-list"
      label={props.name}
      labelledBy={titleId}
      onClose={props.onClose}
      open
    >
      <div className="octant-dialog__head">
        <h2 className="octant-dialog__title" id={titleId}>
          {props.name}
        </h2>
        <OctantButton
          aria-label={`Close ${props.name}`}
          onClick={props.onClose}
          size="icon"
          type="button"
          variant="ghost"
        >
          <X aria-hidden="true" size={16} />
        </OctantButton>
      </div>
      {reading.status !== "ready" || reading.rows.length === 0 ? (
        <p className="oct-row-detail home-whole-list__sentence">{sentence}</p>
      ) : (
        <ul aria-label={props.name} className="home-tile__slots home-whole-list__rows">
          {reading.rows.map((row) => {
            const slotContent =
              row.custom === undefined ? (
                <HomeTileRow row={row} />
              ) : (
                <div className="home-tile__custom">{row.custom(false)}</div>
              );
            if (row.pullRequest !== undefined) {
              return (
                <PullRequestContextMenu
                  key={row.id}
                  pullRequest={row.pullRequest.identity}
                  render={<li className="home-tile__slot" data-row-id={row.id} />}
                  title={row.pullRequest.title}
                >
                  {slotContent}
                </PullRequestContextMenu>
              );
            }
            return (
              <li className="home-tile__slot" data-row-id={row.id} key={row.id}>
                {slotContent}
              </li>
            );
          })}
        </ul>
      )}
    </OctantDialog>
  );
}

function HomeTileRow(props: { readonly row: HomeBoardRow }) {
  const { row } = props;
  const pullRequestActions = usePullRequestActions();
  const reference = row.meta.find((fact) => typeof fact !== "string");
  const forgeState = row.glyph === "issue" ? reference?.state : row.pullRequestState;
  // A pull request's glyph is coloured by its own state alone; its checks and
  // review are in the row's word.
  const glyphTone =
    row.pullRequestState === undefined
      ? row.tone
      : PULL_REQUEST_PRESENTATION[row.pullRequestState].tone;
  // The glyph draws a pull request's own state, so it names that state: it
  // was named by the checks' word, and "Failing" was read from a green open
  // mark. The word follows unless the chip beside it says the same word.
  const stateLabel =
    row.pullRequestState === undefined
      ? undefined
      : PULL_REQUEST_PRESENTATION[row.pullRequestState].label;
  const glyphLabel =
    stateLabel === undefined
      ? row.label
      : row.chip === row.label || row.label === stateLabel
        ? stateLabel
        : `${stateLabel}, ${row.label}`;
  let glyph: ReactNode;
  if (isKindGlyph(row.glyph)) {
    const KindGlyph = KIND_GLYPHS[row.glyph];
    glyph = <KindGlyph aria-hidden="true" size={16} />;
  } else {
    glyph = <StatusGlyph glyph={row.glyph} size={16} />;
  }
  const face = (
    <>
      <span
        aria-label={glyphLabel}
        className="home-tile__row-glyph"
        data-forge-state={forgeState}
        data-glyph={row.glyph}
        data-pr-state={row.pullRequestState}
        data-tone={glyphTone}
        role="img"
      >
        {glyph}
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
          {reference === undefined
            ? homeListMetaLine(row.meta)
            : row.meta
                .filter((fact) => fact !== "")
                .map((fact, index) => {
                  const separator = index === 0 ? "" : " · ";
                  if (typeof fact === "string") return separator + fact;
                  return (
                    <Fragment key={fact.reference}>
                      {separator}
                      {fact.prefix}
                      <span data-forge-state={fact.state}>{fact.reference}</span>
                    </Fragment>
                  );
                })}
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
          // Only a pass or a failure inks its chip; a running or waiting word
          // is a quiet chip, so amber and blue stay on the glyphs that mean
          // them and a row of chips does not shout.
          <OctantStatusChip tone={row.tone}>{row.chip}</OctantStatusChip>
        )}
        {row.controls}
        {row.pullRequest === undefined || pullRequestActions === undefined ? null : (
          <PullRequestMoreMenu
            pullRequest={row.pullRequest.identity}
            title={row.pullRequest.title}
            triggerClassName="home-tile__more"
            triggerLabel={`More for ${pullRequestLabel(row.pullRequest.identity)}`}
          />
        )}
      </span>
    </>
  );
}

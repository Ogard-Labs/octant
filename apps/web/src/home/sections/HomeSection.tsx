import type {
  HomeWidgetFigure,
  HomeWidgetSeries,
  HomeWidgetView,
} from "@octant/contracts/home-widgets";
import {
  PULL_REQUEST_PRESENTATION,
  type StatusPresentation,
} from "@octant/theme/status-presentation";
import {
  Fragment,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  PullRequestContextMenu,
  PullRequestMoreMenu,
  usePullRequestActions,
} from "../../code/PullRequestActionsMenu";
import { pullRequestLabel } from "../../code/pullRequestListView";
import { absoluteTimeFormatter } from "../../lib/relativeTime";
import { useMinuteTick } from "../../polling/useMinuteTick";
import { ProjectMark } from "../../projects/ProjectMark";
import { ProviderGlyph } from "../../providers/ProviderGlyph";
import { OctantButton } from "../../ui/base/OctantButton";
import {
  OctantContextMenuContent,
  OctantContextMenuItem,
  OctantContextMenuRoot,
  OctantContextMenuTrigger,
} from "../../ui/base/OctantContextMenu";
import { OctantDialog } from "../../ui/base/OctantDialog";
import { OctantDialogHeader } from "../../ui/base/OctantDialogParts";
import {
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuTrigger,
} from "../../ui/base/OctantMenu";
import { OctantStatusChip } from "../../ui/base/OctantStatusChip";
import { OctantTooltip } from "../../ui/base/OctantTooltip";
import {
  BellRing,
  CalendarClock,
  ChevronRight,
  CircleDot,
  CircleX,
  Ellipsis,
  Folder,
  Forward,
  GitBranch,
  HostTower,
  MessageSquare,
  Pin,
  Radio,
  type IconComponent,
} from "../../ui/icons";
import { StatusGlyph } from "../../ui/StatusGlyph";
import { StatusMark } from "../../ui/StatusMark";
import { homeListMetaLine, type HomeListFact } from "../homeListModel";
import { HomeRowsSkeleton } from "../HomeRowsSkeleton";
import { HomeSectionEnd, HomeSectionGrip, type HomeSectionArrange } from "./HomeSectionArrange";
import {
  holdRows,
  homeCountWords,
  type HeldRow,
  type HomeAction,
  type HomeChart,
  type HomeCount,
  type HomeFigure,
  type HomeMeterFigure,
  type HomeRow,
  type HomeRowGlyph,
  type HomeRowKindGlyph,
  type HomeRowMenuItem,
  type HomeWidgetReading,
} from "./reading";

/** Rows a section draws. More are on the page its heading opens. */
export const HOME_SECTION_ROWS = 5;

/** Plan windows a section draws, tightest first. */
const HOME_SECTION_METERS = 4;

const KIND_GLYPHS: { readonly [Glyph in HomeRowKindGlyph]: IconComponent } = {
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

function isKindGlyph(glyph: HomeRowGlyph): glyph is HomeRowKindGlyph {
  return Object.hasOwn(KIND_GLYPHS, glyph);
}

/** Today's turns as the strip says them, from the host's turn diagnostics. */
export interface HomeToday {
  readonly turns: number;
  readonly failed: number;
}

export interface HomeSectionProps {
  /** The section's widget id: kept on it, so a test or a scene can find it. */
  readonly id: string;
  /** Absent while a plugin's widget is not known yet: its name's place holds a bar. */
  readonly name?: string;
  /** Nothing can fill the section again, so Customize offers to remove it rather than hide it. */
  readonly gone?: boolean;
  /** The plugin a widget comes from, said after its name so its controls never pass as Octant's. */
  readonly pluginName?: string;
  /** The state every row in the section is in, for the sections that are one: its mark leads the heading. */
  readonly state?: StatusPresentation | undefined;
  /** The piece the widget draws and, for figures and a chart, which facts; absent while the widget is not known yet. */
  readonly view?: HomeWidgetView | undefined;
  /** A read-only body (a pinned Canvas block) drawn in place of the standard piece when ready. */
  readonly body?: ReactNode | undefined;
  readonly reading: HomeWidgetReading;
  /** Today's turns, in the strip that says them beside the period's counts. */
  readonly today?: HomeToday | undefined;
  /** The read's own sentence for a section with nothing in it. */
  readonly emptySentence: string;
  readonly seeAll?: HomeAction | undefined;
  /** A control that belongs to the section, after its heading. */
  readonly headEnd?: ReactNode;
  /**
   * The heading's words on screen where that control says the rest of the
   * name. A screen reader hears the whole name.
   */
  readonly lead?: string;
  /** Rows to hold a place for while the read has not answered. */
  readonly loadingRows?: number;
  /**
   * Present while the person arranges Home: the heading gains the grip and
   * Hide and drops its link, and what the section holds stays in view but out
   * of reach, so a press or a drag never opens a row.
   */
  readonly arrange?: HomeSectionArrange | undefined;
}

/** The facts a figures section shows: those its widget names, in its order. */
function shownFigures(
  named: ReadonlyArray<HomeWidgetFigure>,
  figures: ReadonlyArray<HomeFigure>,
): ReadonlyArray<HomeFigure> {
  const shown = named.flatMap((name) => figures.filter((figure) => figure.figure === name));
  const meters = shown.filter((figure) => figure.kind === "meter").slice(0, HOME_SECTION_METERS);
  return [...shown.filter((figure) => figure.kind === "count"), ...meters];
}

function seriesTotal(chart: HomeChart, series: HomeWidgetSeries): number {
  return chart.hours[series].reduce((total, value) => total + value, 0);
}

export type HomeSectionState = "loading" | "ready" | "empty" | "unavailable" | "failed";

/** Whether a section has something to show, from its reading and what its widget draws of it. */
export function homeSectionState(
  props: Pick<HomeSectionProps, "body" | "reading" | "today" | "view">,
): HomeSectionState {
  const { reading, view } = props;
  const today = props.today !== undefined && props.today.turns > 0;
  if (reading.status === "loading") return today ? "ready" : "loading";
  if (reading.status !== "ready") return today ? "ready" : reading.status;
  if (props.body !== undefined) return "ready";
  if (view === undefined) return "loading";
  switch (view.piece) {
    case "list":
      return reading.rows.length === 0 ? "empty" : "ready";
    case "figures":
      return today || shownFigures(view.figures, reading.figures ?? []).length > 0
        ? "ready"
        : "empty";
    case "chart":
      return reading.chart === undefined || seriesTotal(reading.chart, view.series) === 0
        ? "empty"
        : "ready";
  }
}

/**
 * One section of Home: a heading of its name and count, linked to the page
 * that lists it all, over what its read has. It looks the same while the
 * person arranges Home, with the grip and Hide in the heading's own room. Home
 * draws a section only when it has something in it; in Customize an empty one
 * stands too and says so in one line.
 */
export function HomeSection(props: HomeSectionProps) {
  const nameId = useId();
  const state = homeSectionState(props);
  const { arrange, reading } = props;
  // Its controls say "this widget" where there is no name to say.
  const spokenName = props.gone === true ? undefined : props.name;
  const list = props.view?.piece === "list" && props.body === undefined;
  // A list with no rows has nothing to see all of.
  const seeAll = list && state !== "ready" ? undefined : props.seeAll;
  const total =
    list && reading.status === "ready" && reading.uncounted !== true && reading.rows.length > 0
      ? reading.rows.length
      : undefined;
  // A list longer than its section says how many it shows of how many: "24"
  // over five rows read as a miscount.
  const count =
    total === undefined
      ? undefined
      : total > HOME_SECTION_ROWS
        ? `${String(HOME_SECTION_ROWS)} of ${String(total)}`
        : String(total);
  const label = (
    <span className="home-section__label" id={nameId}>
      {props.name === undefined ? (
        <>
          <span className="sr-only">A plugin's widget</span>
          <span aria-hidden="true" className="skeleton home-section__bar-name" />
        </>
      ) : (
        <>
          {props.lead === undefined ? (
            <span className="home-section__title">{props.name}</span>
          ) : (
            <>
              <span className="sr-only">{props.name}</span>
              {props.lead === "" ? null : (
                <span aria-hidden="true" className="home-section__title">
                  {props.lead}
                </span>
              )}
            </>
          )}
          {props.pluginName === undefined ? null : (
            <span className="home-section__plugin">{` · ${props.pluginName}`}</span>
          )}
        </>
      )}
    </span>
  );
  return (
    <section
      aria-busy={state === "loading" ? "true" : undefined}
      aria-labelledby={nameId}
      className="home-section"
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
      <header className="home-section__head">
        {arrange === undefined ? null : <HomeSectionGrip arrange={arrange} name={spokenName} />}
        {props.state === undefined ? null : <StatusMark state={props.state} still />}
        <h2 aria-labelledby={nameId} className="home-section__name" title={props.name}>
          {arrange !== undefined || seeAll === undefined ? (
            label
          ) : (
            <OctantButton
              aria-describedby={count === undefined ? undefined : `${nameId}-count`}
              aria-label={`See all of ${props.name ?? "this widget"}${props.pluginName === undefined ? "" : ` · ${props.pluginName}`}`}
              className="home-section__destination window-no-drag"
              onClick={seeAll.onSelect}
              type="button"
              variant="bare"
            >
              {label}
              <ChevronRight aria-hidden="true" size={16} />
            </OctantButton>
          )}
        </h2>
        {count === undefined ? null : (
          <span className="oct-meta home-section__count" id={`${nameId}-count`}>
            {count}
          </span>
        )}
        {props.headEnd}
        {arrange === undefined ? null : (
          <HomeSectionEnd arrange={arrange} gone={props.gone === true} name={spokenName} />
        )}
      </header>
      <div className="home-section__body" inert={arrange !== undefined}>
        <HomeSectionBody {...props} state={state} />
      </div>
    </section>
  );
}

function HomeSectionBody(
  props: Omit<HomeSectionProps, "state"> & { readonly state: HomeSectionState },
) {
  const { reading, state, today, view } = props;
  if (state === "loading") return <HomeRowsSkeleton rows={props.loadingRows ?? 2} />;
  if (state !== "ready") {
    return (
      <p className="home-section__quiet">
        {reading.status === "ready" ? (reading.empty?.sentence ?? props.emptySentence) : null}
        {reading.status === "failed" || reading.status === "unavailable" ? reading.sentence : null}
      </p>
    );
  }
  if (props.body !== undefined) return props.body;
  if (view?.piece === "figures") {
    return (
      <HomeFigures
        figures={
          reading.status === "ready" ? shownFigures(view.figures, reading.figures ?? []) : []
        }
        today={today}
      />
    );
  }
  if (reading.status !== "ready") return null;
  if (view?.piece === "chart") {
    return reading.chart === undefined ? null : (
      <HomeChartPiece chart={reading.chart} series={view.series} />
    );
  }
  return <HomeListPiece rows={reading.rows} title={props.name ?? ""} />;
}

/**
 * The facts of a figures section: counts as one short line each, and a plan's
 * windows as meters. A count with records behind it is one button, the whole
 * line.
 */
function HomeFigures(props: {
  readonly figures: ReadonlyArray<HomeFigure>;
  readonly today: HomeToday | undefined;
}) {
  const { today } = props;
  const counts = props.figures.filter((figure) => figure.kind === "count");
  const meters = props.figures.filter((figure) => figure.kind === "meter");
  return (
    <>
      {counts.length === 0 && (today === undefined || today.turns === 0) ? null : (
        <ul className="home-figures">
          {today === undefined || today.turns === 0 ? null : (
            <li className="home-figure">
              <span>
                <strong className="home-figure__value">{String(today.turns)}</strong>
                {today.turns === 1 ? " turn today" : " turns today"}
                {today.failed === 0 ? null : `, ${String(today.failed)} failed`}
              </span>
            </li>
          )}
          {counts.map((count) => (
            <HomeCountLine count={count} key={count.figure} />
          ))}
        </ul>
      )}
      {meters.map((meter) => (
        <HomeMeter key={meter.id} meter={meter} />
      ))}
    </>
  );
}

function HomeCountLine(props: { readonly count: HomeCount }) {
  const { count } = props;
  const { value } = count;
  const words = homeCountWords(count.figure, value);
  const title = [count.source, count.note !== count.source ? count.note : undefined]
    .filter(Boolean)
    .join(" · ");
  const line = (
    <span>
      <strong className="home-figure__value">{value}</strong>
      {` ${words}`}
    </span>
  );
  return (
    <li className="home-figure" {...(title === "" ? {} : { title })}>
      {count.onOpen === undefined ? (
        line
      ) : (
        <OctantButton
          aria-label={`${value} ${words}. Show records`}
          className="home-figure__open window-no-drag"
          onClick={count.onOpen}
          type="button"
          variant="bare"
        >
          {line}
        </OctantButton>
      )}
      {count.note === undefined ? null : <span className="sr-only">{count.note}</span>}
    </li>
  );
}

/**
 * How much of a plan's window is left, as the rail's account card draws it:
 * the window and what is left, one track, and when it resets. The words
 * carry the standing, so the track's warning ink is never the only sign.
 */
function HomeMeter(props: { readonly meter: HomeMeterFigure }) {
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
        <ProviderGlyph driverKind={meter.driverKind} displayName={meter.caption} size={16} />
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

/** What each series counts, after the headline figure. */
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
 * Bars over today's 24 hours under the day's total, for a widget that asks
 * for a chart. The values are also in a table only a screen reader reads.
 */
function HomeChartPiece(props: { readonly chart: HomeChart; readonly series: HomeWidgetSeries }) {
  const { chart, series } = props;
  const hourLabel = useMemo(() => new Intl.DateTimeFormat(undefined, { hour: "numeric" }), []);
  const currentHour = useMinuteTick().getHours();
  const [focusedHour, setFocusedHour] = useState<number>();
  const values = chart.hours[series];
  const highest = Math.max(1, ...values);
  const total = seriesTotal(chart, series);
  const label = series === "turns" && total === 1 ? "turn" : SERIES_WORDS[series];
  return (
    <div className="home-chart">
      <p className="home-chart__headline">
        <span className="home-chart__total">{total}</span>
        <span className="oct-meta">{`${label} today`}</span>
      </p>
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
          const value = values[hour] ?? 0;
          const unit = series === "turns" && value === 1 ? "turn" : SERIES_WORDS[series];
          const detail = `${hourLabel.format(todayAt(hour))} · ${value} ${unit}`;
          return (
            <OctantTooltip
              key={hour}
              label={hour === currentHour ? `Now · ${detail}` : detail}
              side="top"
            >
              <span
                aria-current={hour === currentHour ? "time" : undefined}
                aria-label={detail}
                className="home-chart__hour"
                data-hour={hour}
                onFocus={() => setFocusedHour(hour)}
                role="img"
                tabIndex={hour === (focusedHour ?? currentHour) ? 0 : -1}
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
    </div>
  );
}

/** A section's reason and its one next step, as the one line that stands in the section's place. */
export function HomeNote(props: { readonly sentence: string; readonly action: HomeAction }) {
  return (
    <p className="home-note">
      <span>{props.sentence}</span>
      <OctantButton
        className="window-no-drag"
        onClick={props.action.onSelect}
        size="sm"
        type="button"
        variant="outline"
      >
        {props.action.label}
      </OctantButton>
    </p>
  );
}

/**
 * A list's rows. While the pointer is over the list or focus is in it, each
 * drawn row keeps its place (see {@link holdRows}).
 */
function HomeListPiece(props: { readonly rows: ReadonlyArray<HomeRow>; readonly title: string }) {
  const [pointerIn, setPointerIn] = useState(false);
  const [focusIn, setFocusIn] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const drawn = useRef<ReadonlyArray<HeldRow>>([]);
  const held = holdRows(drawn.current, props.rows, pointerIn || focusIn, HOME_SECTION_ROWS);
  useLayoutEffect(() => {
    drawn.current = held;
    // An answered request's buttons leave the row once it settles, and the
    // focus they held goes to the page with no blur: the list kept holding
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
      className="home-section__rows"
      onBlur={leaveFocus}
      onFocus={() => setFocusIn(true)}
      onPointerEnter={() => setPointerIn(true)}
      onPointerLeave={() => setPointerIn(false)}
      ref={list}
    >
      {held.map(({ row, settled }) => (
        <HomeListRow key={row.id} row={row} settled={settled} />
      ))}
    </ul>
  );
}

/** One row in its list item, with its right-click menu where it has one. */
function HomeListRow(props: { readonly row: HomeRow; readonly settled: boolean }) {
  const { row, settled } = props;
  const face =
    row.custom === undefined ? (
      <HomeRowFace row={row} />
    ) : (
      <div className="home-section__custom">{row.custom(settled)}</div>
    );
  const item = (
    <li
      className="home-section__row"
      data-row-id={row.id}
      {...(settled ? { "data-settled": "" } : {})}
    />
  );
  if (row.pullRequest !== undefined) {
    return (
      <PullRequestContextMenu
        pullRequest={row.pullRequest.identity}
        render={item}
        title={row.pullRequest.title}
      >
        {face}
      </PullRequestContextMenu>
    );
  }
  if (row.menu !== undefined && row.menu.length > 0) {
    return (
      <HomeRowContextMenu items={row.menu} render={item}>
        {face}
      </HomeRowContextMenu>
    );
  }
  return (
    <li
      className="home-section__row"
      data-row-id={row.id}
      {...(settled ? { "data-settled": "" } : {})}
    >
      {face}
    </li>
  );
}

function HomeRowContextMenu(props: {
  readonly items: ReadonlyArray<HomeRowMenuItem>;
  readonly render: ReactElement;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <OctantContextMenuRoot onOpenChange={setOpen}>
      <OctantContextMenuTrigger aria-expanded={open} render={props.render}>
        {props.children}
      </OctantContextMenuTrigger>
      <OctantContextMenuContent>
        {props.items.map((item) => (
          <OctantContextMenuItem closeOnClick key={item.label} onClick={item.onSelect}>
            {item.label}
          </OctantContextMenuItem>
        ))}
      </OctantContextMenuContent>
    </OctantContextMenuRoot>
  );
}

/** The same menu on the row's More button, for a keyboard and a touch. */
function HomeRowMore(props: {
  readonly title: string;
  readonly items: ReadonlyArray<HomeRowMenuItem>;
}) {
  const label = `More for ${props.title}`;
  return (
    <OctantMenuRoot>
      <OctantMenuTrigger aria-label={label} className="home-section__more window-no-drag">
        <Ellipsis aria-hidden="true" size={16} />
      </OctantMenuTrigger>
      <OctantMenuPortal>
        <OctantMenuPositioner align="end">
          <OctantMenuPopup aria-label={label}>
            {props.items.map((item) => (
              <OctantMenuItem key={item.label} onClick={item.onSelect}>
                {item.label}
              </OctantMenuItem>
            ))}
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}

/**
 * See all for a list with no page of its own (Handovers): every row the read
 * has, drawn as it is in its section, in a dialog over Home. The section shows
 * only the first of them, and the rest had nowhere else to be acted on.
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
      <OctantDialogHeader onClose={props.onClose} title={props.name} titleId={titleId} />
      {reading.status !== "ready" || reading.rows.length === 0 ? (
        <p className="oct-row-detail home-whole-list__sentence">{sentence}</p>
      ) : (
        <ul aria-label={props.name} className="home-section__rows home-whole-list__rows">
          {reading.rows.map((row) => (
            <HomeListRow key={row.id} row={row} settled={false} />
          ))}
        </ul>
      )}
    </OctantDialog>
  );
}

/**
 * A row's facts. One that asks for it keeps its age, the last fact, whole: the
 * facts before it give way first, so a chip or a button beside a narrow row
 * cuts a branch name rather than reading "22m" as "2…".
 */
function rowMeta(row: HomeRow): ReactNode {
  const facts = row.meta.filter((fact) => fact !== "");
  const age = facts.at(-1);
  if (row.wholeAge !== true || typeof age !== "string" || facts.length < 2) {
    return factLine(facts);
  }
  return (
    <>
      <span className="home-section__row-meta-lead">{factLine(facts.slice(0, -1))}</span>
      <span className="home-section__row-meta-age">{` · ${age}`}</span>
    </>
  );
}

/** Facts joined by a middle dot, a number in the ink of what it names. */
function factLine(facts: ReadonlyArray<HomeListFact>): ReactNode {
  if (facts.every((fact) => typeof fact === "string")) return homeListMetaLine(facts);
  return facts.map((fact, index) => {
    const separator = index === 0 ? "" : " · ";
    if (typeof fact === "string") return separator + fact;
    return (
      <Fragment key={fact.reference}>
        {separator}
        {fact.prefix}
        <span data-forge-state={fact.state}>{fact.reference}</span>
      </Fragment>
    );
  });
}

function HomeRowFace(props: { readonly row: HomeRow }) {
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
  const glyph = (
    <span
      aria-label={glyphLabel}
      className="home-section__row-glyph"
      data-forge-state={forgeState}
      data-glyph={row.glyph}
      data-pr-state={row.pullRequestState}
      data-tone={glyphTone}
      role="img"
    >
      {isKindGlyph(row.glyph) ? kindGlyph(row.glyph) : <StatusGlyph glyph={row.glyph} size={16} />}
    </span>
  );
  // A row of a Project is found by its Project's mark, and the state's glyph
  // stands beside the facts it is one of. A thread's own glyph says nothing
  // its title does not, so there it is left out.
  const mark =
    row.project === undefined ? (
      glyph
    ) : (
      <span
        className="home-section__row-mark"
        {...(row.glyph === "thread" ? { "aria-label": glyphLabel, role: "img" } : {})}
      >
        <ProjectMark name={row.project.name} projectId={row.project.id} size={20} />
      </span>
    );
  const face = (
    <>
      {mark}
      <span className="home-section__text">
        <span className="home-section__row-title" title={row.title}>
          {row.title}
        </span>
        <span
          className="oct-meta home-section__row-meta"
          {...(row.at === undefined
            ? {}
            : { title: absoluteTimeFormatter.format(new Date(row.at)) })}
        >
          {row.project === undefined || row.glyph === "thread" ? null : glyph}
          {rowMeta(row)}
        </span>
      </span>
    </>
  );
  return (
    <>
      {row.onOpen === undefined ? (
        <span className="home-section__face">{face}</span>
      ) : (
        <OctantButton
          className="home-section__face window-no-drag"
          onClick={row.onOpen}
          type="button"
          variant="bare"
        >
          {face}
        </OctantButton>
      )}
      <span className="home-section__end">
        {row.chip === undefined ? null : (
          <OctantStatusChip
            tone={row.tone}
            {...(row.chipGlyph === undefined ? {} : { glyph: row.chipGlyph })}
          >
            {row.chip}
          </OctantStatusChip>
        )}
        {row.since === undefined ? null : (
          <span className="oct-meta home-section__since" title={row.since.spoken}>
            <span aria-hidden="true">{row.since.shown}</span>
            <span className="sr-only">{row.since.spoken}</span>
          </span>
        )}
        {row.controls}
        {row.menu === undefined || row.menu.length === 0 ? null : (
          <HomeRowMore items={row.menu} title={row.title} />
        )}
        {row.pullRequest === undefined || pullRequestActions === undefined ? null : (
          <PullRequestMoreMenu
            pullRequest={row.pullRequest.identity}
            title={row.pullRequest.title}
            triggerClassName="home-section__more"
            triggerLabel={`More for ${pullRequestLabel(row.pullRequest.identity)}`}
          />
        )}
      </span>
    </>
  );
}

function kindGlyph(glyph: HomeRowKindGlyph): ReactNode {
  const Glyph = KIND_GLYPHS[glyph];
  return <Glyph aria-hidden="true" size={16} />;
}

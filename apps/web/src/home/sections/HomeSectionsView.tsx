import {
  defaultHomeWidgetViewForRead,
  isPersonalHomeWidgetId,
  type HomeCustomCanvasBlockWidget,
  type HomeCustomReadWidget,
  type HomeCustomWidget,
  type HomeWidgetRead,
} from "@octant/contracts/home-widgets";
import type { HomeSectionColumn, HomeSections } from "@octant/contracts/shell";
import { DEFAULT_HOME_ACTIVITY } from "@octant/domain/activity-range-policy";
import {
  dropHomeSection,
  dropHomeSectionAtEnd,
  hideHomeSection,
  moveHomeSection,
  setHomeSectionWidth,
  type HomeDropMark,
  type HomeDropPart,
  type HomeNarrowestWidth,
  type HomeSectionDrop,
} from "@octant/domain";
import { octantHomeWidgets, type HomeWidget } from "@octant/plugin-host/octant-home-widgets";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { OctantDialogPresence } from "../../ui/base/OctantDialogPresence";
import { OctantEmpty } from "../../ui/base/OctantEmpty";
import { activityRangeLabel } from "../ActivityRangeField";
import { promisedRequests, type HomeThreadCounts } from "../homeCounts";
import { HomeColumns, type HomeColumnsDrag, type HomeMainPart } from "../HomeColumns";
import { watchHomeGround } from "../homeGround";
import { PROMISED_ROWS } from "../homeOutline";
import { HomeCanvasBlockSection } from "./HomeCanvasBlockSection";
import {
  HomeNote,
  HomeSection,
  homeSectionState,
  HomeWholeList,
  type HomeToday,
} from "./HomeSection";
import {
  homeLineHolds,
  type HomeActivitySourceChoice,
  type HomeSectionArrange,
} from "./HomeSectionArrange";
import {
  HOME_READ_EMPTY_SENTENCES,
  LOADING,
  type HomeAction,
  type HomeWidgetReading,
} from "./reading";
import { HOME_READS, homeReadSeeAll, type HomeReadHook } from "./reads";
import { useHomeSharedReads, type HomeReadSources, type HomeSharedReads } from "./reads/sources";
import "./home-sections.css";

/** How old what Home shows is. */
export interface HomeAge {
  /** When the oldest answer it shows came; undefined until every fetch has come back. */
  readonly at: number | undefined;
  /** Whether it shows anything a later read could not bring up to date. */
  readonly stale: boolean;
}

export interface HomeSectionsProps {
  /** The sections in reading order within their columns. */
  readonly sections: HomeSections;
  /** The person's saved personal widgets (custom reads and pinned Canvas blocks). */
  readonly customWidgets?: ReadonlyArray<HomeCustomWidget>;
  readonly sources: HomeReadSources;
  readonly counts: HomeThreadCounts;
  /** Counts the person's Refreshes: each one makes every read on Home look again. */
  readonly generation: number;
  /** Makes every read look again: what Try again does. */
  readonly onRefresh: () => void;
  /** Told whenever Home's fetches have all come back, on opening and after a Refresh. */
  readonly onAnswered?: () => void;
  readonly onAge?: (age: HomeAge) => void;
  /** The activity counts' timeframe, at their section's heading. */
  readonly timeframe?: ReactNode;
  /** Present while the person arranges Home. */
  readonly arranging?: HomeArranging | undefined;
}

/** What arranging Home changes; the page keeps the sections and stores them. */
export interface HomeArranging {
  /** The sections after a move, another width or a Hide; the same ones when nothing changed. */
  readonly onArrange: (next: HomeSections) => void;
  /** Focus returns to the page's header after the last section leaves. */
  readonly addRef: RefObject<HTMLButtonElement | null>;
  /** Where the activity counts come from, offered in their section's menu where the host reads them. */
  readonly activitySource?: HomeActivitySourceChoice | undefined;
}

/** The reads that say whether anything waits, runs or has finished. */
const WORK_READS = ["waiting-requests", "working-threads", "finished-threads"] as const;

/** The reads whose rows say something the host's board answered. */
const BOARD_READS: ReadonlySet<HomeWidgetRead> = new Set([
  "finished-threads",
  "recent-threads",
  "pinned-threads",
]);

/**
 * A Home with nothing on it: what it shows, in one line in the page's middle. The
 * line is the same on a first day as on any other: settled threads move to
 * Archive by themselves, so a window that lists none does not tell a newcomer
 * from someone who has been here for a year.
 */
function HomeNothing() {
  return (
    <div className="surface-page-empty">
      <OctantEmpty
        layout="line"
        title="Threads that need you, work or finish show here, from every Project."
      />
    </div>
  );
}

/** What a stored section turned out to be in this window. */
type PlacedSection =
  | { readonly kind: "widget"; readonly widget: HomeWidget }
  | { readonly kind: "custom-read"; readonly widget: HomeCustomReadWidget }
  | { readonly kind: "canvas-block"; readonly widget: HomeCustomCanvasBlockWidget }
  | { readonly kind: "gone"; readonly sentence: string };

/** What stands for the name of a widget nothing on this host can name. */
const GONE_NAME = "A widget that is no longer installed";

function placedSection(
  id: string,
  octant: ReadonlyMap<string, HomeWidget>,
  customById: ReadonlyMap<string, HomeCustomWidget>,
): PlacedSection {
  if (isPersonalHomeWidgetId(id)) {
    const widget = customById.get(id);
    if (widget === undefined) {
      return { kind: "gone", sentence: "This personal widget was removed." };
    }
    return widget.kind === "read"
      ? { kind: "custom-read", widget }
      : { kind: "canvas-block", widget };
  }
  const widget = octant.get(id);
  return widget === undefined
    ? { kind: "gone", sentence: "This widget is no longer part of Octant." }
    : { kind: "widget", widget };
}

function ReadingChain(props: {
  readonly reads: ReadonlyArray<HomeWidgetRead>;
  readonly sources: HomeReadSources;
  readonly shared: HomeSharedReads;
  readonly readings: ReadonlyMap<HomeWidgetRead, HomeWidgetReading>;
  readonly children: (readings: ReadonlyMap<HomeWidgetRead, HomeWidgetReading>) => ReactNode;
}) {
  const [head, ...rest] = props.reads;
  if (head === undefined) return <>{props.children(props.readings)}</>;
  return (
    <ReadingStep
      hook={HOME_READS[head]}
      key={head}
      read={head}
      readings={props.readings}
      rest={rest}
      shared={props.shared}
      sources={props.sources}
    >
      {props.children}
    </ReadingStep>
  );
}

/** One read, made by its own component, so each read's hooks keep their place whatever else is shown. */
function ReadingStep(props: {
  readonly read: HomeWidgetRead;
  readonly hook: HomeReadHook;
  readonly rest: ReadonlyArray<HomeWidgetRead>;
  readonly sources: HomeReadSources;
  readonly shared: HomeSharedReads;
  readonly readings: ReadonlyMap<HomeWidgetRead, HomeWidgetReading>;
  readonly children: (readings: ReadonlyMap<HomeWidgetRead, HomeWidgetReading>) => ReactNode;
}) {
  const reading = props.hook(props.sources, props.shared);
  const readings = new Map(props.readings);
  readings.set(props.read, reading);
  return (
    <>
      <ReadingChain
        readings={readings}
        reads={props.rest}
        shared={props.shared}
        sources={props.sources}
      >
        {props.children}
      </ReadingChain>
      {reading.status === "ready" ? reading.layer : null}
    </>
  );
}

const NO_READINGS: ReadonlyMap<HomeWidgetRead, HomeWidgetReading> = new Map();

/** Recent work while something else on the page or the window says it already. */
const NOTHING_RECENT: HomeWidgetReading = { status: "ready", rows: [] };

/** Nothing to show and nothing left to wait for: read and empty, or not readable in this window. */
function saysNothing(reading: HomeWidgetReading | undefined): boolean {
  if (reading === undefined || reading.status === "unavailable") return true;
  return reading.status === "ready" && reading.rows.length === 0;
}

/**
 * The strip's heading for the period its counts are of. The period is the
 * control beside it, so the heading's own words stop where the control's
 * begin: "Today and", then "this week".
 */
function stripHeading(sources: HomeReadSources): { readonly name: string; readonly lead?: string } {
  if (sources.activity === undefined) return { name: "Today" };
  const range = sources.activity.choice.sharedRange;
  switch (range.kind) {
    case "today":
      return { name: "Today", lead: "" };
    case "total":
      return { name: "Today and in total", lead: "Today and in" };
    case "custom":
      return { name: "Today and the dates you chose", lead: "Today and" };
    default:
      return { name: `Today and ${activityRangeLabel(range).toLowerCase()}`, lead: "Today and" };
  }
}

function todayOf(reading: HomeWidgetReading | undefined): HomeToday | undefined {
  if (reading?.status !== "ready" || reading.chart === undefined) return undefined;
  const { turns, failed } = reading.chart.hours;
  const sum = (hours: ReadonlyArray<number>) => hours.reduce((total, value) => total + value, 0);
  return { turns: sum(turns), failed: sum(failed) };
}

/**
 * Home's sections in the person's order. A section stands on Home only while
 * its read has something in it. A read that failed says why in one line with
 * one button, where its section would stand, and one the window cannot make
 * is left to Customize, where every section stands and says why it is empty.
 * Each read is made once however many sections show it, and a section the
 * person hid reads nothing.
 */
export function HomeSectionsView(props: HomeSectionsProps) {
  const octant = useMemo(
    () => new Map(octantHomeWidgets().map((widget) => [widget.id, widget])),
    [],
  );
  const customById = useMemo(
    () => new Map((props.customWidgets ?? []).map((widget) => [widget.id, widget])),
    [props.customWidgets],
  );
  const placed = useMemo(
    () =>
      props.sections.map((section) => ({
        section,
        placed: placedSection(section.id, octant, customById),
      })),
    [customById, octant, props.sections],
  );
  const reads = useMemo(() => {
    const named = new Set<HomeWidgetRead>(
      placed.flatMap(({ placed: found }): ReadonlyArray<HomeWidgetRead> => {
        if (found.kind === "custom-read") return [found.widget.read];
        if (found.kind !== "widget") return [];
        const { read } = found.widget.declaration;
        // Octant's own strip says today's turns beside the period's counts.
        return found.widget.id === "activity" ? [read, "turns-by-hour"] : [read];
      }),
    );
    return [...named];
  }, [placed]);
  const shared = useHomeSharedReads(props.sources, props.generation);
  const readsItself =
    reads.includes("activity") || placed.some(({ placed: found }) => found.kind === "canvas-block");
  const fetched = useAnswered(shared, reads, readsItself, props.onAnswered);
  const arrangeOf = useSectionArrange(props.sections, props.arranging);
  // The read whose whole list is open over Home, for a list with no page.
  const [wholeList, setWholeList] = useState<
    { readonly read: HomeWidgetRead; readonly name: string } | undefined
  >(undefined);
  return (
    <ReadingChain readings={NO_READINGS} reads={reads} shared={shared} sources={props.sources}>
      {(readings) => {
        const work = WORK_READS.map((read) => readings.get(read));
        const settledEmpty = work.every(saysNothing);
        const quiet =
          props.arranging === undefined &&
          settledEmpty &&
          props.counts.needYou === 0 &&
          props.counts.working === 0;
        const waiting = readings.get("waiting-requests");
        // A finished turn can leave a decision after its navigation row has gone idle.
        const waitingIds = new Set(
          waiting?.status === "ready" ? waiting.rows.map((row) => row.waitingThreadRowId) : [],
        );
        const readingOf = (read: HomeWidgetRead): HomeWidgetReading => {
          const reading = readings.get(read) ?? LOADING;
          return read === "recent-threads" && reading.status === "ready"
            ? { ...reading, rows: reading.rows.filter((row) => !waitingIds.has(row.id)) }
            : reading;
        };
        const noteAction = (reading: HomeWidgetReading): HomeAction | undefined => {
          if (reading.status === "failed") {
            return reading.action ?? { label: "Try again", onSelect: props.onRefresh };
          }
          if (quiet) return undefined;
          if (reading.status === "unavailable") return reading.action;
          return reading.status === "ready" && reading.rows.length === 0
            ? reading.empty?.action
            : undefined;
        };
        // One reason stands once however many sections it leaves empty.
        const said = new Set<string>();
        // A source to connect is no news, so it stands under all there is to read.
        const toConnect: Array<HomeMainPart> = [];
        // Whether a section drawn here has rows the host's board answered.
        let showsBoard = false;
        const note = (id: string, reading: HomeWidgetReading): ReactNode => {
          const partial = reading.status === "ready" ? reading.partial : undefined;
          const action = partial?.action ?? noteAction(reading);
          const sentence =
            reading.status === "ready"
              ? (partial ?? reading.empty)?.sentence
              : reading.status === "loading"
                ? undefined
                : reading.sentence;
          if (action === undefined || sentence === undefined || said.has(sentence)) return null;
          said.add(sentence);
          return <HomeNote action={action} key={id} sentence={sentence} />;
        };
        const drawRead = (input: {
          readonly id: string;
          readonly read: HomeWidgetRead;
          readonly name: string;
          readonly view: Parameters<typeof homeSectionState>[0]["view"];
          readonly octants: boolean;
          readonly index: number;
        }): ReactNode => {
          const { id, read, octants } = input;
          // The sidebar already lists the person's threads, and what waits,
          // works or finished comes before what did not.
          const recentStandsAside =
            octants &&
            read === "recent-threads" &&
            (!settledEmpty || props.sources.recentWork.listedInSidebar);
          const reading = recentStandsAside ? NOTHING_RECENT : readingOf(read);
          showsBoard ||=
            BOARD_READS.has(read) && reading.status === "ready" && reading.rows.length > 0;
          const strip = octants && id === "activity";
          const { name, lead } = strip
            ? stripHeading(props.sources)
            : { name: input.name, lead: undefined };
          const turns = strip ? readings.get("turns-by-hour") : undefined;
          const today = todayOf(turns);
          // The strip draws two reads, and either can be the one that failed.
          const told = reading.status !== "failed" && turns?.status === "failed" ? turns : reading;
          const state = homeSectionState({ reading, today, view: input.view });
          const arrange = arrangeOf(
            input.index,
            read === "activity" ? props.arranging?.activitySource : undefined,
          );
          const promised =
            read === "waiting-requests"
              ? Math.min(promisedRequests(props.counts), PROMISED_ROWS)
              : 0;
          if (arrange === undefined) {
            if (state === "loading" && promised === 0) return null;
            if (recentStandsAside) return null;
            if (state !== "ready" && state !== "loading") {
              const chosenPeriod =
                strip &&
                state === "empty" &&
                (props.sources.activity?.choice ?? DEFAULT_HOME_ACTIVITY).sharedRange.kind !==
                  DEFAULT_HOME_ACTIVITY.sharedRange.kind;
              if (!chosenPeriod) {
                const line = note(id, told);
                if (line === null || told.status === "failed") return line;
                toConnect.push({ id, node: line });
                return null;
              }
            }
          }
          const section = (
            <HomeSection
              arrange={arrange}
              emptySentence={
                octants && read === "recent-threads"
                  ? "Your latest threads show here when Home is empty and the sidebar is hidden."
                  : HOME_READ_EMPTY_SENTENCES[read]
              }
              {...(strip && props.timeframe !== undefined
                ? { headEnd: props.timeframe, ...(lead === undefined ? {} : { lead }) }
                : {})}
              id={id}
              key={id}
              loadingRows={promised === 0 ? 2 : promised}
              name={name}
              reading={reading}
              seeAll={homeReadSeeAll(read, props.sources, () => setWholeList({ read, name }))}
              today={today}
              {...(input.view === undefined ? {} : { view: input.view })}
            />
          );
          const shortfall =
            told.status === "failed" || (told.status === "ready" && told.partial !== undefined);
          const under = arrange === undefined && shortfall ? note(id, told) : null;
          return under === null ? (
            section
          ) : (
            <Fragment key={id}>
              {section}
              {under}
            </Fragment>
          );
        };
        const draw = (index: number): ReactNode => {
          const entry = placed[index];
          if (entry === undefined) return null;
          const { section, placed: found } = entry;
          const { id } = section;
          switch (found.kind) {
            case "canvas-block":
              return (
                <HomeCanvasBlockSection
                  arrange={arrangeOf(index)}
                  key={id}
                  onRefresh={props.onRefresh}
                  shared={shared}
                  sources={props.sources}
                  widget={found.widget}
                />
              );
            case "custom-read": {
              const { read, title, view } = found.widget;
              return drawRead({
                id,
                read,
                name: title,
                view: view ?? defaultHomeWidgetViewForRead(read),
                octants: false,
                index,
              });
            }
            case "widget": {
              const { widget } = found;
              return drawRead({
                id,
                read: widget.declaration.read,
                name: widget.displayName,
                view: widget.declaration.view,
                octants: true,
                index,
              });
            }
            case "gone": {
              const arrange = arrangeOf(index);
              if (arrange === undefined) return null;
              return (
                <HomeSection
                  arrange={arrange}
                  emptySentence=""
                  id={id}
                  gone
                  key={id}
                  name={GONE_NAME}
                  reading={{ status: "unavailable", sentence: found.sentence }}
                  view={{ piece: "list" }}
                />
              );
            }
          }
        };
        const columnOf = (column: HomeSectionColumn): ReadonlyArray<HomeMainPart> => {
          const drawn = props.sections.flatMap((section, index): ReadonlyArray<HomeMainPart> => {
            if (section.column !== column) return [];
            const node = draw(index);
            return node === null ? [] : [{ id: section.id, width: section.width, node }];
          });
          const id = `end-${column}`;
          return props.arranging === undefined
            ? drawn
            : [
                ...drawn,
                {
                  id,
                  node: (
                    <HomeColumnEnd
                      column={column}
                      empty={drawn.length === 0}
                      key={id}
                      target={arrangeOf.marksEnd(column)}
                    />
                  ),
                },
              ];
        };
        const main = columnOf("main");
        const side = columnOf("side");
        const last = side.length === 0 ? main : side;
        // Said once every read has answered, so nothing arrives in its place.
        const answered = [...readings.values()].every(({ status }) => status !== "loading");
        const kept = keptSince(readings, showsBoard ? props.sources.board : undefined);
        return (
          <>
            <AgeReport
              at={fetched.at === undefined ? undefined : Math.min(fetched.at, ...kept)}
              onAge={props.onAge}
              stale={fetched.stale || kept.length > 0}
            />
            <HomeColumns
              empty={answered ? <HomeNothing /> : undefined}
              main={last === main ? [...main, ...toConnect] : main}
              side={(last === side ? [...side, ...toConnect] : side).map(({ node }) => node)}
              drag={arrangeOf.drag}
              watchGround={quiet ? watchHomeGround : undefined}
            />
            <OctantDialogPresence>
              {wholeList === undefined ? null : (
                <HomeWholeList
                  emptySentence={HOME_READ_EMPTY_SENTENCES[wholeList.read]}
                  name={wholeList.name}
                  onClose={() => setWholeList(undefined)}
                  reading={readings.get(wholeList.read) ?? LOADING}
                />
              )}
            </OctantDialogPresence>
          </>
        );
      }}
    </ReadingChain>
  );
}

/** The room under a column's last section, where one dropped goes to its end. */
function HomeColumnEnd(props: {
  readonly column: HomeSectionColumn;
  readonly empty: boolean;
  readonly target: boolean;
}) {
  return (
    <div
      className="home-columns__end"
      data-drop-target={props.target ? "true" : undefined}
      data-empty={props.empty ? "" : undefined}
    >
      {props.empty
        ? props.column === "main"
          ? "The main column is empty. Move a section here."
          : "The side column is empty. Move a section here."
        : null}
    </div>
  );
}

interface SectionArranger {
  (index: number, source?: HomeActivitySourceChoice): HomeSectionArrange | undefined;
  /** Whether the section in hand would land at this column's end. */
  readonly marksEnd: (column: HomeSectionColumn) => boolean;
  readonly drag?: HomeColumnsDrag;
}

const NOT_ARRANGING: SectionArranger = Object.assign(() => undefined, { marksEnd: () => false });

/** What is being dragged, and where across the page it was picked up. */
interface SectionInHand {
  readonly id: string;
  readonly from: number;
}

/**
 * How far to the side a drag goes before a section's left or right part means
 * beside it. The grip hangs before a section's left edge, so a drag straight down
 * by it, which only changes the order, would stand every section beside another.
 */
const STRAIGHT = 24;

/**
 * How far past a section's right edge the room its line leaves begins. The page's
 * margins and half the space between two sections are narrower.
 */
const LINE_ROOM = 24;

/** The one the pointer is over or least outside of, by what `far` makes of its box. */
function nearest(
  elements: ReadonlyArray<HTMLElement>,
  far: (box: DOMRect) => number,
): HTMLElement | undefined {
  const measured = elements.map((element) => far(element.getBoundingClientRect()));
  return elements[measured.indexOf(Math.min(...measured))];
}

/**
 * What the pointer is by over Home's columns: a section, or the end of a column,
 * which stands after its last one. It is the nearest on the line the pointer is
 * on, so the page's margins, the room a line leaves and the space over a line
 * all count to one of them. Under the last line the column ends.
 */
function heldBy(event: DragEvent<HTMLElement>): HTMLElement | undefined {
  const { clientX: x, clientY: y, currentTarget } = event;
  const along = (box: DOMRect) => Math.max(box.left - x, x - box.right, 0);
  const within = (element: HTMLElement | undefined, selector: string) => [
    ...(element?.querySelectorAll<HTMLElement>(selector) ?? []),
  ];
  const column = nearest(
    within(currentTarget, ".home-columns__main, .home-columns__side"),
    (box) => along(box) + Math.max(box.top - y, y - box.bottom, 0),
  );
  const places = within(column, ".home-section[data-widget], .home-columns__end");
  const ahead = places.filter((place) => place.getBoundingClientRect().bottom >= y);
  const foot = ahead[0]?.getBoundingClientRect().bottom ?? 0;
  const line = ahead.filter((place) => place.getBoundingClientRect().top < foot);
  return nearest(line, along) ?? places.at(-1);
}

/**
 * The part of a section the pointer is over: its two outer thirds are its sides,
 * with the margin or the space beside them, and further past its right edge is the
 * room its line leaves. A drag straight up or down means the section as a whole.
 */
function partUnder(
  { clientX }: DragEvent<HTMLElement>,
  section: HTMLElement,
  hand: SectionInHand,
): HomeDropPart {
  const { left, right, width } = section.getBoundingClientRect();
  if (clientX - right > LINE_ROOM) return "room";
  if (Math.abs(clientX - hand.from) < STRAIGHT) return "middle";
  const along = (clientX - left) / width;
  return along < 1 / 3 ? "start" : along > 2 / 3 ? "end" : "middle";
}

/** The narrowest a line of so many sections draws. */
function narrowestOf(holds: number): HomeNarrowestWidth {
  return holds === 1 ? "full" : holds === 2 ? "half" : "quarter";
}

/**
 * Each section's arrange controls: its width, its moves by the grip's menu or
 * a drag onto another section or beside it, and Hide. After a Hide, focus goes
 * to the section that took its place (or the one before it, or Add), and after
 * a move it stays with the section that moved.
 */
function useSectionArrange(
  sections: HomeSections,
  arranging: HomeArranging | undefined,
): SectionArranger {
  const [dragging, setDragging] = useState<SectionInHand | undefined>(undefined);
  const [target, setTarget] = useState<HomeDropMark | undefined>(undefined);
  const focusNext = useRef<string | null | undefined>(undefined);
  useLayoutEffect(() => {
    const next = focusNext.current;
    if (next === undefined) return;
    focusNext.current = undefined;
    const into =
      next === null
        ? arranging?.addRef.current
        : [...document.querySelectorAll<HTMLElement>(".home-section[data-widget]")]
            .find((section) => section.dataset.widget === next)
            ?.querySelector<HTMLElement>("[data-home-section-grip]");
    into?.focus({ preventScroll: true });
  }, [sections, arranging?.addRef]);
  if (arranging === undefined) return NOT_ARRANGING;
  const settle = () => {
    setDragging(undefined);
    setTarget(undefined);
  };
  const inColumn = (column: HomeSectionColumn) =>
    sections.filter((section) => section.column === column);
  const landing = (
    event: DragEvent<HTMLElement>,
    hand: SectionInHand,
  ): HomeSectionDrop | undefined => {
    const place = heldBy(event);
    if (place === undefined) return undefined;
    // What stands in a line says how many it holds: the column around it does not know.
    const now = homeLineHolds(place);
    // The last one out of the side column leaves its room to the main one.
    const alone = inColumn("side").every(({ id }) => id === hand.id);
    const after = alone ? homeLineHolds(place, true) : now;
    const id = place.dataset.widget;
    if (id === undefined) {
      const column = place.closest(".home-columns__side") === null ? "main" : "side";
      return dropHomeSectionAtEnd(sections, hand.id, column, narrowestOf(after));
    }
    // A page that draws one section to a line has nowhere to stand beside.
    const part = after === 1 ? "middle" : partUnder(event, place, hand);
    return dropHomeSection(sections, hand.id, { id, part }, narrowestOf(after), narrowestOf(now));
  };
  /** Marks where the section in hand would land, or drops it there. */
  const held = (event: DragEvent<HTMLElement>) => {
    // Only a section of this page is taken here; text or a file dragged over
    // Home is not a move.
    if (dragging === undefined) return;
    event.preventDefault();
    const found = landing(event, dragging);
    if (event.type === "drop") {
      settle();
      if (found !== undefined) arranging.onArrange(found.sections);
      return;
    }
    event.dataTransfer.dropEffect = "move";
    const mark = found?.mark;
    setTarget((marked) => (marked?.by === mark?.by && marked?.at === mark?.at ? marked : mark));
  };
  return Object.assign(
    (index: number, source?: HomeActivitySourceChoice): HomeSectionArrange | undefined => {
      const section = sections[index];
      if (section === undefined) return undefined;
      const { id, column } = section;
      const siblings = inColumn(column);
      const place = siblings.findIndex((sibling) => sibling.id === id);
      const move = (to: { readonly column: HomeSectionColumn; readonly index: number }) => {
        focusNext.current = id;
        arranging.onArrange(moveHomeSection(sections, id, to));
      };
      return {
        column,
        width:
          column === "side"
            ? undefined
            : {
                value: section.width ?? "full",
                onChange: (width) => arranging.onArrange(setHomeSectionWidth(sections, id, width)),
              },
        onHide: () => {
          focusNext.current = siblings[place + 1]?.id ?? siblings[place - 1]?.id ?? null;
          arranging.onArrange(hideHomeSection(sections, id));
        },
        onMoveEarlier: place === 0 ? undefined : () => move({ column, index: place - 1 }),
        onMoveLater:
          place === siblings.length - 1 ? undefined : () => move({ column, index: place + 1 }),
        onMoveAcross: () => {
          const other = column === "main" ? "side" : "main";
          move({ column: other, index: inColumn(other).length });
        },
        source,
        drag: {
          dragging: dragging?.id === id,
          target: target?.by === id && target.at !== "end" ? target.at : undefined,
          onDragStart: (event: DragEvent<HTMLElement>) => {
            setDragging({ id, from: event.clientX });
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", id);
          },
          onDragEnd: settle,
        },
      };
    },
    {
      marksEnd: (column: HomeSectionColumn) => target?.at === "end" && target.by === column,
      drag: {
        onDragOver: held,
        onDrop: held,
        // Outside the columns letting go does nothing, so nothing is marked there.
        onDragLeave: (event: DragEvent<HTMLElement>) => {
          const into = event.relatedTarget as Node | null;
          if (!event.currentTarget.contains(into)) setTarget(undefined);
        },
      },
    },
  );
}

/**
 * When each answer came that a failed read has left standing, for the reads that
 * are no fetch of the page's: the period's counts, and the host's board where rows
 * of it are drawn, which is read again as threads change. A board that never
 * answered has filled nothing in.
 */
function keptSince(
  readings: ReadonlyMap<HomeWidgetRead, HomeWidgetReading>,
  board: HomeReadSources["board"] | undefined,
): ReadonlyArray<number> {
  const kept = [...readings.values()].flatMap((reading) =>
    reading.status === "ready" ? (reading.keptFrom ?? []) : [],
  );
  return board?.status === "failed" ? [...kept, board.readAt ?? Infinity] : kept;
}

/**
 * Says when Home's fetches have all answered, and how old the oldest of those
 * answers is: coming back to the window reads the pull requests again and nothing
 * else. Reads that live in the window's memory (what waits, what works) are
 * current already. A section that reads for itself (the period's counts, a block
 * of an artifact) does so with the page and on Refresh. A fetch that fails after
 * it once answered leaves its old rows drawn, so the page is no newer than they
 * are. One that fails the first time says so where its section stands.
 */
function useAnswered(
  shared: HomeSharedReads,
  reads: ReadonlyArray<HomeWidgetRead>,
  readsItself: boolean,
  onAnswered: HomeSectionsProps["onAnswered"],
): HomeAge {
  const told = useRef(onAnswered);
  told.current = onAnswered;
  const answers = useRef(new Map<string, { readonly fetch: unknown; readonly at: number }>());
  const [age, setAge] = useState<HomeAge>({ at: undefined, stale: false });
  const { generation } = shared;
  const withThePage = useMemo(() => async () => generation, [generation]);
  const shown = new Set(reads);
  const fetches = Object.entries({
    sectionsOwn: readsItself ? withThePage : undefined,
    pullRequests:
      shown.has("pull-requests") || shown.has("failing-checks") ? shared.pullRequests : undefined,
    automations:
      shown.has("automations") || shown.has("routines-due-today") || shown.has("failing-checks")
        ? shared.automations
        : undefined,
    issues: shown.has("open-issues") || shown.has("new-issues") ? shared.issues : undefined,
    turns: shown.has("turns-by-hour") ? shared.turns : undefined,
    repositories: shown.has("your-repositories") ? shared.repositories : undefined,
    branchesToPush: shown.has("branches-to-push") ? shared.branchesToPush : undefined,
  }).filter(([, fetch]) => fetch !== undefined);
  const key = fetches.length;
  const latest = useRef(fetches);
  latest.current = fetches;
  useEffect(() => {
    let active = true;
    const keepsOld = async ([name, fetch]: (typeof fetches)[number]) => {
      try {
        await fetch?.();
        // One that had answered before is as old as that answer.
        if (answers.current.get(name)?.fetch !== fetch) {
          answers.current.set(name, { fetch, at: Date.now() });
        }
        return false;
      } catch {
        return answers.current.has(name);
      }
    };
    void Promise.all(latest.current.map(keepsOld)).then((kept) => {
      if (!active) return;
      const times = latest.current.flatMap(([name]) => answers.current.get(name)?.at ?? []);
      setAge({ at: Math.min(Date.now(), ...times), stale: kept.includes(true) });
      told.current?.();
    });
    return () => {
      active = false;
    };
  }, [shared, key]);
  return age;
}

/** Tells the page's head, which stands above the reads, how old they are. */
function AgeReport(props: HomeAge & { readonly onAge: HomeSectionsProps["onAge"] }) {
  const { at, onAge, stale } = props;
  useEffect(() => onAge?.({ at, stale }), [at, onAge, stale]);
  return null;
}

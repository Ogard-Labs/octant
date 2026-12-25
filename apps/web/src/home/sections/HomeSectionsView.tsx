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
import type { HomeWidget } from "@octant/plugin-host/home-widgets";
import { octantHomeWidgets } from "@octant/plugin-host/octant-home-widgets";
import type { StatusPresentation } from "@octant/theme/status-presentation";
import { WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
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
import { usePluginHomeWidgets } from "../../theme/pluginGrounds";
import { OctantDialogPresence } from "../../ui/base/OctantDialogPresence";
import { activityRangeLabel } from "../ActivityRangeField";
import { promisedRequests, type HomeThreadCounts } from "../homeCounts";
import { HomeColumns } from "../HomeColumns";
import { PROMISED_ROWS } from "../homeOutline";
import { HomeCanvasBlockSection } from "./HomeCanvasBlockSection";
import {
  HomeNote,
  HomeSection,
  homeSectionState,
  HomeWholeList,
  type HomeToday,
} from "./HomeSection";
import type { HomeActivitySourceChoice, HomeSectionArrange } from "./HomeSectionArrange";
import {
  HOME_READ_EMPTY_SENTENCES,
  LOADING,
  type HomeAction,
  type HomeWidgetReading,
} from "./reading";
import { HOME_READS, homeReadSeeAll, type HomeReadHook } from "./reads";
import { useHomeSharedReads, type HomeReadSources, type HomeSharedReads } from "./reads/sources";
import "./home-sections.css";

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
  /**
   * Told whenever Home's fetches have all come back, on opening and after a
   * Refresh: the time, or nothing when a list still shows an answer from before.
   */
  readonly onAnswered?: (at: number | undefined) => void;
  /** Told whether Home shows anything a later read could not bring up to date. */
  readonly onStale?: (stale: boolean) => void;
  /** The activity counts' timeframe, at their section's heading. */
  readonly timeframe?: ReactNode;
  /** Present while the person arranges Home. */
  readonly arranging?: HomeArranging | undefined;
}

/** What arranging Home changes; the page keeps the sections and stores them. */
export interface HomeArranging {
  /** Put a section at a place in a column, counted after it leaves its own. */
  readonly onMove: (
    id: string,
    to: { readonly column: HomeSectionColumn; readonly index: number },
  ) => void;
  readonly onHide: (id: string) => void;
  /** Focus returns to the page's header after the last section leaves. */
  readonly addRef: RefObject<HTMLButtonElement | null>;
  /** Where the activity counts come from, offered in their section's menu where the host reads them. */
  readonly activitySource?: HomeActivitySourceChoice | undefined;
}

/** The mark of the sections whose rows are all in one state, from the shared table. */
const SECTION_STATES: { readonly [Read in HomeWidgetRead]?: StatusPresentation } = {
  "waiting-requests": WORK_GROUP_PRESENTATION["needs-you"],
  "working-threads": WORK_GROUP_PRESENTATION.working,
  "finished-threads": WORK_GROUP_PRESENTATION.finished,
};

/** The reads that say whether anything waits, runs or has finished. */
const WORK_READS = ["waiting-requests", "working-threads", "finished-threads"] as const;

/** The reads whose rows say something the host's board answered. */
const BOARD_READS = ["finished-threads", "recent-threads", "pinned-threads"] as const;

/** What a stored section turned out to be in this window. */
type PlacedSection =
  | { readonly kind: "widget"; readonly widget: HomeWidget }
  | { readonly kind: "custom-read"; readonly widget: HomeCustomReadWidget }
  | { readonly kind: "canvas-block"; readonly widget: HomeCustomCanvasBlockWidget }
  /** A plugin's widget while the host has not said which plugins are on. */
  | { readonly kind: "waiting" }
  | { readonly kind: "off"; readonly widget: HomeWidget }
  | { readonly kind: "gone"; readonly sentence: string };

/** What stands for the name of a widget nothing on this host can name. */
const GONE_NAME = "A widget that is no longer installed";

const PLUGIN_PREFIX = "plugin:";

function placedSection(
  id: string,
  octant: ReadonlyMap<string, HomeWidget>,
  plugins: ReturnType<typeof usePluginHomeWidgets>,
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
  if (!id.startsWith(PLUGIN_PREFIX)) {
    const widget = octant.get(id);
    return widget === undefined
      ? { kind: "gone", sentence: "This widget is no longer part of Octant." }
      : { kind: "widget", widget };
  }
  if (plugins.status === "unread") return { kind: "waiting" };
  const named = (candidate: HomeWidget) => candidate.id === id;
  const widget = plugins.widgets.find(named);
  if (widget !== undefined) return { kind: "widget", widget };
  const off = plugins.off?.find(named);
  return off === undefined
    ? { kind: "gone", sentence: "Install its plugin again to bring it back." }
    : { kind: "off", widget: off };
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
  const plugins = usePluginHomeWidgets();
  const placed = useMemo(
    () =>
      props.sections.map((section) => ({
        section,
        placed: placedSection(section.id, octant, plugins, customById),
      })),
    [customById, octant, plugins, props.sections],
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
  const staleFetch = useAnswered(shared, reads, props.onAnswered);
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
          readonly pluginName?: string;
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
              if (!chosenPeriod) return note(id, told);
            }
          }
          const section = (
            <HomeSection
              arrange={arrange}
              emptySentence={
                octants && read === "recent-threads"
                  ? "Shown when the sidebar is hidden and nothing above it has a thread."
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
              state={octants ? SECTION_STATES[read] : undefined}
              today={today}
              {...(input.view === undefined ? {} : { view: input.view })}
              {...(input.pluginName === undefined ? {} : { pluginName: input.pluginName })}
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
                octants: widget.section !== "plugins",
                index,
                ...(widget.section === "plugins" ? { pluginName: widget.pluginName } : {}),
              });
            }
            case "waiting":
            case "off":
            case "gone": {
              const arrange = arrangeOf(index);
              if (arrange === undefined) return null;
              const stands = { arrange, emptySentence: "", id };
              if (found.kind === "waiting") {
                return <HomeSection {...stands} key={id} reading={LOADING} />;
              }
              const off = found.kind === "off" ? found.widget : undefined;
              return (
                <HomeSection
                  {...stands}
                  {...(off?.section === "plugins" ? { pluginName: off.pluginName } : {})}
                  gone={off === undefined}
                  key={id}
                  name={off?.displayName ?? GONE_NAME}
                  reading={{
                    status: "unavailable",
                    sentence:
                      found.kind === "gone"
                        ? found.sentence
                        : "This widget is off. Settings → Skills & Extensions says why.",
                  }}
                  view={{ piece: "list" }}
                />
              );
            }
          }
        };
        const columnOf = (column: HomeSectionColumn): ReadonlyArray<ReactNode> => {
          const drawn = props.sections.flatMap((section, index) => {
            if (section.column !== column) return [];
            const node = draw(index);
            return node === null ? [] : [node];
          });
          return props.arranging === undefined
            ? drawn
            : [
                ...drawn,
                <HomeColumnEnd
                  column={column}
                  empty={drawn.length === 0}
                  key={`end-${column}`}
                  {...arrangeOf.columnEnd(column)}
                />,
              ];
        };
        const stale =
          staleFetch ||
          [...readings.values()].some((reading) => reading.status === "ready" && reading.stale) ||
          (props.sources.board.status === "failed" &&
            BOARD_READS.some((read) => {
              const reading = readings.get(read);
              return reading?.status === "ready" && reading.rows.length > 0;
            }));
        return (
          <>
            <StaleReport onStale={props.onStale} stale={stale} />
            <HomeColumns main={columnOf("main")} quiet={quiet} side={columnOf("side")} />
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

interface ColumnEndDrop {
  readonly target: boolean;
  readonly onDragOver: (event: DragEvent<HTMLElement>) => void;
  readonly onDrop: (event: DragEvent<HTMLElement>) => void;
}

/** The room under a column's last section, where one dropped goes to its end. */
function HomeColumnEnd(
  props: ColumnEndDrop & { readonly column: HomeSectionColumn; readonly empty: boolean },
) {
  return (
    <div
      className="home-columns__end"
      data-drop-target={props.target ? "true" : undefined}
      data-empty={props.empty ? "" : undefined}
      onDragOver={props.onDragOver}
      onDrop={props.onDrop}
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
  readonly columnEnd: (column: HomeSectionColumn) => ColumnEndDrop;
}

const NOT_ARRANGING: SectionArranger = Object.assign(() => undefined, {
  columnEnd: () => ({ target: false, onDragOver: () => undefined, onDrop: () => undefined }),
});

/**
 * Each section's arrange controls: moves by the grip's menu or a drag onto
 * another section's place, in either column, and Hide. After a Hide, focus
 * goes to the section that took its place (or the one before it, or Add), and
 * after a move to the other column it stays with the section that moved.
 */
function useSectionArrange(
  sections: HomeSections,
  arranging: HomeArranging | undefined,
): SectionArranger {
  const [dragging, setDragging] = useState<string | undefined>(undefined);
  const [target, setTarget] = useState<string | undefined>(undefined);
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
  const over = (place: string) => (event: DragEvent<HTMLElement>) => {
    // Only a section of this page is taken here; text or a file dragged over
    // Home is not a move.
    if (dragging === undefined) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (target !== place) setTarget(place);
  };
  const dropAt =
    (column: HomeSectionColumn, index: number, onto?: string) =>
    (event: DragEvent<HTMLElement>) => {
      if (dragging === undefined) return;
      event.preventDefault();
      settle();
      if (dragging !== onto) arranging.onMove(dragging, { column, index });
    };
  const inColumn = (column: HomeSectionColumn) =>
    sections.filter((section) => section.column === column);
  return Object.assign(
    (index: number, source?: HomeActivitySourceChoice): HomeSectionArrange | undefined => {
      const section = sections[index];
      if (section === undefined) return undefined;
      const { id, column } = section;
      const siblings = inColumn(column);
      const place = siblings.findIndex((sibling) => sibling.id === id);
      const move = (to: { readonly column: HomeSectionColumn; readonly index: number }) => {
        focusNext.current = id;
        arranging.onMove(id, to);
      };
      return {
        column,
        onHide: () => {
          focusNext.current = siblings[place + 1]?.id ?? siblings[place - 1]?.id ?? null;
          arranging.onHide(id);
        },
        onMoveUp: place === 0 ? undefined : () => move({ column, index: place - 1 }),
        onMoveDown:
          place === siblings.length - 1 ? undefined : () => move({ column, index: place + 1 }),
        onMoveAcross: () => {
          const other = column === "main" ? "side" : "main";
          move({ column: other, index: inColumn(other).length });
        },
        source,
        drag: {
          dragging: dragging === id,
          target: target === id && dragging !== id,
          onDragStart: (event: DragEvent<HTMLElement>) => {
            setDragging(id);
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", id);
          },
          onDragOver: over(id),
          onDrop: dropAt(column, place, id),
          onDragEnd: settle,
        },
      };
    },
    {
      columnEnd: (column: HomeSectionColumn): ColumnEndDrop => ({
        target: target === `end:${column}`,
        onDragOver: over(`end:${column}`),
        onDrop: dropAt(column, inColumn(column).length),
      }),
    },
  );
}

/**
 * Says when Home's fetches have all answered, so the page can say when it was
 * last brought up to date. Reads that live in the window's memory (what waits,
 * what works) are current already. A fetch that fails after it once answered
 * leaves its old rows drawn: then the page is no newer than it was, and this
 * returns true. One that fails the first time says so where its section stands.
 */
function useAnswered(
  shared: HomeSharedReads,
  reads: ReadonlyArray<HomeWidgetRead>,
  onAnswered: HomeSectionsProps["onAnswered"],
): boolean {
  const told = useRef(onAnswered);
  told.current = onAnswered;
  const answered = useRef(new Set<string>());
  const [stale, setStale] = useState(false);
  const shown = new Set(reads);
  const fetches = Object.entries({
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
        answered.current.add(name);
        return false;
      } catch {
        return answered.current.has(name);
      }
    };
    void Promise.all(latest.current.map(keepsOld)).then((kept) => {
      if (!active) return;
      const old = kept.includes(true);
      setStale(old);
      told.current?.(old ? undefined : Date.now());
    });
    return () => {
      active = false;
    };
  }, [shared, key]);
  return stale;
}

/** Tells the page's head, which stands above the reads, what they found. */
function StaleReport(props: {
  readonly stale: boolean;
  readonly onStale: HomeSectionsProps["onStale"];
}) {
  const { onStale, stale } = props;
  useEffect(() => onStale?.(stale), [onStale, stale]);
  return null;
}

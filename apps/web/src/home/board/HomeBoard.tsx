import {
  defaultHomeWidgetViewForRead,
  isPersonalHomeWidgetId,
  type HomeCustomCanvasBlockWidget,
  type HomeCustomReadWidget,
  type HomeCustomWidget,
  type HomeWidgetRead,
  type HomeWidgetSize,
} from "@octant/contracts/home-widgets";
import type { HomeBoardPlacements } from "@octant/contracts/shell";
import type { HomeWidget } from "@octant/plugin-host/home-widgets";
import { octantHomeWidgets } from "@octant/plugin-host/octant-home-widgets";
import {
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
import { HomeBoardGrid } from "../HomeBoardGrid";
import { OctantButton } from "../../ui/base/OctantButton";
import { HomeStatusLine, type HomeThreadCounts } from "../HomeStatusLine";
import { OctantDialogPresence } from "../../ui/base/OctantDialogPresence";
import { HomeCanvasBlockTile } from "./HomeCanvasBlockTile";
import { HomeTile, HomeTileSentence, HomeWholeList } from "./HomeTile";
import type { HomeActivitySourceChoice, HomeTileArrange } from "./HomeTileArrange";
import {
  HOME_READ_EMPTY_SENTENCES,
  LOADING,
  type HomeFigure,
  type HomeTileAction,
  type HomeWidgetReading,
} from "./reading";
import { HOME_READS, homeReadName, homeReadSeeAll, type HomeReadHook } from "./reads";
import { useHomeSharedReads, type HomeBoardSources, type HomeSharedReads } from "./reads/sources";
import "./home-board.css";

export interface HomeBoardProps {
  /** The tiles in reading order at their sizes, as the page took them when it opened. */
  readonly placements: HomeBoardPlacements;
  /** The person's saved personal widgets (custom reads and pinned Canvas blocks). */
  readonly customWidgets?: ReadonlyArray<HomeCustomWidget>;
  readonly sources: HomeBoardSources;
  /** Counts the person's Refreshes: each one makes every read on the board look again. */
  readonly generation: number;
  readonly overview?: boolean;
  readonly overviewTimeframe?: ReactNode;
  readonly onNewThread?: (() => void) | undefined;
  readonly counts: HomeThreadCounts;
  /** Whether the status line says how many pull requests are open (GitHub is on). */
  readonly pullRequestsPart: boolean;
  /** Told the time whenever the board's fetches have all answered, on opening and after a Refresh. */
  readonly onAnswered?: (at: number) => void;
  /** Present while the person arranges the board. */
  readonly arranging?: HomeBoardArranging | undefined;
}

/** What arranging the board changes; the page keeps the placements and stores them. */
export interface HomeBoardArranging {
  /** Put a placed widget at a place in reading order, counted after it leaves its own. */
  readonly onMove: (id: string, toIndex: number) => void;
  readonly onResize: (id: string, size: HomeWidgetSize) => void;
  readonly onRemove: (id: string) => void;
  /** Focus returns to the header after the last widget leaves. */
  readonly addRef: RefObject<HTMLButtonElement | null>;
  /** Where This week's figures come from, offered in its tile's menu where the host reads activity. */
  readonly activitySource?: HomeActivitySourceChoice | undefined;
}

/** The name a widget's tile shows: This week names its timeframe, a plugin's widget its own name. */
export function homeWidgetName(widget: HomeWidget, sources: HomeBoardSources): string {
  const octantName =
    widget.section === "plugins" ? undefined : homeReadName(widget.declaration.read, sources);
  return octantName ?? widget.displayName;
}

/** What a placement turned out to be in this window. */
type PlacedTile =
  | { readonly kind: "widget"; readonly widget: HomeWidget }
  | { readonly kind: "custom-read"; readonly widget: HomeCustomReadWidget }
  | { readonly kind: "canvas-block"; readonly widget: HomeCustomCanvasBlockWidget }
  /** A plugin's widget while the host has not said which plugins are on. */
  | { readonly kind: "waiting" }
  | { readonly kind: "gone"; readonly sentence: string };

const PLUGIN_PREFIX = "plugin:";

function placedTile(
  id: string,
  octant: ReadonlyMap<string, HomeWidget>,
  plugins: ReturnType<typeof usePluginHomeWidgets>,
  customById: ReadonlyMap<string, HomeCustomWidget>,
): PlacedTile {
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
  const widget = plugins.widgets.find((candidate) => candidate.id === id);
  return widget === undefined
    ? { kind: "gone", sentence: "Its plugin is off or no longer installed." }
    : { kind: "widget", widget };
}

function ReadingChain(props: {
  readonly reads: ReadonlyArray<HomeWidgetRead>;
  readonly sources: HomeBoardSources;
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

/** One read, made by its own component, so each read's hooks keep their place whatever else is placed. */
function ReadingStep(props: {
  readonly read: HomeWidgetRead;
  readonly hook: HomeReadHook;
  readonly rest: ReadonlyArray<HomeWidgetRead>;
  readonly sources: HomeBoardSources;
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

function emptyOverviewAction(
  readings: ReadonlyMap<HomeWidgetRead, HomeWidgetReading>,
  props: HomeBoardProps,
): HomeTileAction | undefined {
  if (!props.overview) return undefined;
  const issues = readings.get("new-issues");
  const pulls = readings.get("pull-requests");
  // Leave a partial or stale result's own explanation and recovery action intact.
  for (const list of [
    readings.get("waiting-requests"),
    readings.get("working-threads"),
    readings.get("recent-threads"),
    issues,
    pulls,
  ]) {
    if (list?.status === "unavailable" || list?.status === "failed") continue;
    if (list?.status !== "ready" || list.rows.length > 0 || list.empty !== undefined)
      return undefined;
  }
  if (issues?.status === "ready" && props.sources.issues?.onOpenAll !== undefined)
    return { label: "Browse issues", onSelect: props.sources.issues.onOpenAll };
  if (pulls?.status === "ready")
    return { label: "Open pull requests", onSelect: props.sources.pullRequests.onOpenAll };
  if (props.onNewThread !== undefined)
    return { label: "Start a thread", onSelect: props.onNewThread };
  return undefined;
}

/**
 * The overview groups the placements by purpose. A saved board keeps its
 * status line, order and sizes. Each read a placed widget names is made once
 * however many tiles show it, and a widget not on the board reads nothing.
 */
export function HomeBoard(props: HomeBoardProps) {
  const octant = useMemo(
    () => new Map(octantHomeWidgets().map((widget) => [widget.id, widget])),
    [],
  );
  const customById = useMemo(
    () => new Map((props.customWidgets ?? []).map((widget) => [widget.id, widget])),
    [props.customWidgets],
  );
  const plugins = usePluginHomeWidgets();
  const tiles = useMemo(
    () =>
      props.placements.map((placement) => ({
        placement,
        tile: placedTile(placement.id, octant, plugins, customById),
      })),
    [customById, octant, plugins, props.placements],
  );
  const reads = useMemo(() => {
    const named = new Set<HomeWidgetRead>(
      tiles.flatMap(({ tile }) => {
        if (tile.kind === "widget") return [tile.widget.declaration.read];
        if (tile.kind === "custom-read") return [tile.widget.read];
        return [];
      }),
    );
    if (props.pullRequestsPart) named.add("pull-requests");
    return [...named];
  }, [props.pullRequestsPart, tiles]);
  const shared = useHomeSharedReads(props.sources, props.generation);
  useAnswered(shared, reads, props.onAnswered);
  const arrangeOf = useTileArrange(props.placements, props.arranging);
  // The read whose whole list is open over Home, for a list with no page.
  const [wholeList, setWholeList] = useState<
    { readonly read: HomeWidgetRead; readonly name: string } | undefined
  >(undefined);
  return (
    <ReadingChain readings={NO_READINGS} reads={reads} shared={shared} sources={props.sources}>
      {(readings) => {
        const pullRequests = readings.get("pull-requests");
        const issues = readings.get("new-issues");
        const groupNotices =
          props.overview &&
          pullRequests &&
          "sentence" in pullRequests &&
          issues &&
          "sentence" in issues;
        // While GitHub is not set up, the overview says so once, with its one
        // action, in the pull requests and issues group. The issues line ("could
        // not read", which cannot say which source failed and so read as a
        // second fault) and This week's "GitHub is not connected" note were two
        // more lines saying it again.
        const githubNotice =
          groupNotices === true &&
          pullRequests?.status === "unavailable" &&
          pullRequests.action !== undefined;
        // Pull requests the page shows were read from GitHub, so This week
        // does not say GitHub is not connected beside them: its figures keep
        // what Octant recorded and drop the lead that contradicted the list.
        const githubShown = pullRequests?.status === "ready" && pullRequests.rows.length > 0;
        const emptyAction = emptyOverviewAction(readings, props);
        // The first placed tile that needs GitHub offers setup. The status
        // line also reads pull requests, even on a board with only checks.
        let offeredSetup = false;
        function tileReading(read: HomeWidgetRead): HomeWidgetReading {
          const reading = readings.get(read) ?? LOADING;
          if ((githubNotice || githubShown) && read === "activity" && reading.status === "ready") {
            return reading.figures === undefined
              ? reading
              : { ...reading, figures: reading.figures.map(withoutGithubNotice) };
          }
          // A finished turn can leave a decision after its navigation row has gone idle.
          if (props.overview && read === "recent-threads" && reading.status === "ready") {
            const pending = readings.get("waiting-requests");
            if (pending?.status === "ready") {
              const waiting = new Set(pending.rows.map((row) => row.waitingThreadRowId));
              return { ...reading, rows: reading.rows.filter((row) => !waiting.has(row.id)) };
            }
          }
          if (
            (read !== "pull-requests" && read !== "failing-checks") ||
            reading.status !== "unavailable" ||
            reading.action === undefined
          )
            return reading;
          if (offeredSetup)
            return { status: "unavailable", sentence: "GitHub access is required." };
          offeredSetup = true;
          return reading;
        }
        // The part is the line's last, so leaving it out when the pull
        // requests cannot be read moves no other word; a placeholder bar stood
        // there for good while GitHub was on but signed out.
        const pullRequestsKnown =
          pullRequests === undefined ||
          pullRequests.status === "loading" ||
          (pullRequests.status === "ready" &&
            (pullRequests.rows.length > 0 || pullRequests.empty === undefined));
        return (
          <>
            {props.overview ? null : (
              <HomeStatusLine
                counts={props.counts}
                {...(props.pullRequestsPart && pullRequestsKnown
                  ? {
                      pullRequests: {
                        total:
                          pullRequests?.status === "ready" ? pullRequests.rows.length : undefined,
                      },
                    }
                  : {})}
              />
            )}
            <section aria-label="Home board" className="home-board">
              <HomeBoardGrid
                overview={props.overview}
                placements={props.placements}
                nextStep={
                  emptyAction === undefined ? null : (
                    <div className="home-overview__empty">
                      {readings.get("recent-threads")?.status === "ready" ? (
                        <h2>No recent work</h2>
                      ) : null}
                      <OctantButton type="button" onClick={emptyAction.onSelect}>
                        {emptyAction.label}
                      </OctantButton>
                    </div>
                  )
                }
              >
                {tiles.map(({ placement, tile }, index) => {
                  if (tile.kind === "canvas-block") {
                    return (
                      <HomeCanvasBlockTile
                        arrange={arrangeOf(index, tile.widget.sizes)}
                        key={placement.id}
                        shared={shared}
                        size={placement.size}
                        sources={props.sources}
                        widget={tile.widget}
                      />
                    );
                  }
                  if (tile.kind === "custom-read") {
                    const { widget } = tile;
                    const view = widget.view ?? defaultHomeWidgetViewForRead(widget.read);
                    return (
                      <HomeTile
                        arrange={arrangeOf(
                          index,
                          widget.sizes,
                          widget.read === "activity" ? props.arranging?.activitySource : undefined,
                        )}
                        emptySentence={HOME_READ_EMPTY_SENTENCES[widget.read]}
                        glyph={widget.icon}
                        id={placement.id}
                        key={placement.id}
                        name={widget.title}
                        reading={tileReading(widget.read)}
                        seeAll={homeReadSeeAll(widget.read, props.sources, () =>
                          setWholeList({ read: widget.read, name: widget.title }),
                        )}
                        size={placement.size}
                        view={view}
                      />
                    );
                  }
                  if (tile.kind !== "widget") {
                    return (
                      <HomeTile
                        arrange={arrangeOf(index, [placement.size])}
                        emptySentence=""
                        id={placement.id}
                        key={placement.id}
                        reading={tile.kind === "waiting" ? LOADING : unavailable(tile.sentence)}
                        size={placement.size}
                        {...(tile.kind === "waiting"
                          ? {}
                          : { name: placement.id, view: { piece: "list" } })}
                      />
                    );
                  }
                  const { widget } = tile;
                  const { read, view, glyph } = widget.declaration;
                  const reading = tileReading(read);
                  if (groupNotices && (read === "pull-requests" || read === "new-issues")) {
                    // With both plugins off the issues notice names both. A failed
                    // read can involve Linear even while GitHub is signed out.
                    const bothOff =
                      !props.pullRequestsPart &&
                      pullRequests.status === "unavailable" &&
                      pullRequests.action === undefined &&
                      issues.status === "unavailable";
                    return read === "new-issues" ? null : (
                      <section
                        key={placement.id}
                        aria-label="Pull requests and issues"
                        className="home-overview__notices"
                      >
                        <h2 className="home-tile__name">Pull requests and issues</h2>
                        {bothOff ? null : (
                          <div className="home-tile__sentence">
                            <HomeTileSentence {...pullRequests} />
                          </div>
                        )}
                        {githubNotice && !bothOff ? null : (
                          <div className="home-tile__sentence">
                            <HomeTileSentence {...issues} />
                          </div>
                        )}
                      </section>
                    );
                  }
                  if (
                    props.overview &&
                    view.piece === "list" &&
                    reading.status === "ready" &&
                    reading.rows.length === 0 &&
                    reading.empty === undefined
                  ) {
                    return null;
                  }
                  const name =
                    props.overview && read === "pull-requests"
                      ? "Pull requests"
                      : props.overview && read === "new-issues"
                        ? "Issues"
                        : homeWidgetName(widget, props.sources);
                  return (
                    <HomeTile
                      arrange={arrangeOf(
                        index,
                        widget.declaration.sizes,
                        read === "activity" ? props.arranging?.activitySource : undefined,
                      )}
                      emptySentence={HOME_READ_EMPTY_SENTENCES[read]}
                      glyph={glyph}
                      id={placement.id}
                      key={placement.id}
                      name={name}
                      overview={props.overview === true}
                      timeframe={read === "activity" ? props.overviewTimeframe : undefined}
                      view={view}
                      reading={reading}
                      seeAll={homeReadSeeAll(read, props.sources, () =>
                        setWholeList({ read, name }),
                      )}
                      size={placement.size}
                      {...(widget.section === "plugins" ? { pluginName: widget.pluginName } : {})}
                    />
                  );
                })}
              </HomeBoardGrid>
            </section>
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

/**
 * Each tile's arrange controls while the board is arranged: moves by the
 * grip's menu or a drag onto another tile's place, its sizes and Remove.
 * After a Remove, focus goes to the tile that took its place (or the one
 * before it, or Add), rather than falling to the page.
 */
function useTileArrange(
  placements: HomeBoardPlacements,
  arranging: HomeBoardArranging | undefined,
): (
  index: number,
  sizes: ReadonlyArray<HomeWidgetSize>,
  source?: HomeActivitySourceChoice,
) => HomeTileArrange | undefined {
  const [dragging, setDragging] = useState<string | undefined>(undefined);
  const [target, setTarget] = useState<string | undefined>(undefined);
  const focusAfterRemove = useRef<string | null | undefined>(undefined);
  useLayoutEffect(() => {
    const next = focusAfterRemove.current;
    if (next === undefined) return;
    focusAfterRemove.current = undefined;
    const into =
      next === null
        ? arranging?.addRef.current
        : [...document.querySelectorAll<HTMLElement>(".home-tile[data-widget]")]
            .find((tile) => tile.dataset.widget === next)
            ?.querySelector<HTMLElement>("[data-home-tile-grip]");
    into?.focus({ preventScroll: true });
  }, [placements, arranging?.addRef]);
  if (arranging === undefined) return () => undefined;
  const settle = () => {
    setDragging(undefined);
    setTarget(undefined);
  };
  return (index, sizes, source) => {
    const placement = placements[index];
    if (placement === undefined) return undefined;
    const { id } = placement;
    return {
      sizes,
      onResize: (size) => arranging.onResize(id, size),
      onRemove: () => {
        focusAfterRemove.current = placements[index + 1]?.id ?? placements[index - 1]?.id ?? null;
        arranging.onRemove(id);
      },
      onMoveEarlier: index === 0 ? undefined : () => arranging.onMove(id, index - 1),
      onMoveLater:
        index === placements.length - 1 ? undefined : () => arranging.onMove(id, index + 1),
      source,
      drag: {
        dragging: dragging === id,
        target: target === id && dragging !== id,
        onDragStart: (event: DragEvent<HTMLElement>) => {
          setDragging(id);
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", id);
        },
        onDragOver: (event: DragEvent<HTMLElement>) => {
          // Only a tile of this board is taken here; text or a file dragged
          // over Home is not a move.
          if (dragging === undefined) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          if (target !== id) setTarget(id);
        },
        onDrop: (event: DragEvent<HTMLElement>) => {
          if (dragging === undefined) return;
          event.preventDefault();
          settle();
          if (dragging !== id) arranging.onMove(dragging, index);
        },
        onDragEnd: settle,
      },
    };
  };
}

function unavailable(sentence: string): HomeWidgetReading {
  return { status: "unavailable", sentence };
}

/**
 * Says when the board's fetches have all answered, so the page can say when
 * it was last brought up to date. Reads that live in the window's memory
 * (what waits, what works) are current already.
 */
function useAnswered(
  shared: HomeSharedReads,
  reads: ReadonlyArray<HomeWidgetRead>,
  onAnswered: ((at: number) => void) | undefined,
) {
  const told = useRef(onAnswered);
  told.current = onAnswered;
  const placed = new Set(reads);
  const fetches = [
    placed.has("pull-requests") || placed.has("failing-checks") ? shared.pullRequests : undefined,
    placed.has("automations") || placed.has("routines-due-today") || placed.has("failing-checks")
      ? shared.automations
      : undefined,
    placed.has("open-issues") || placed.has("new-issues") ? shared.issues : undefined,
    placed.has("turns-by-hour") ? shared.turns : undefined,
    placed.has("your-repositories") ? shared.repositories : undefined,
    placed.has("branches-to-push") ? shared.branchesToPush : undefined,
  ].filter((fetch) => fetch !== undefined);
  const key = fetches.length;
  const latest = useRef(fetches);
  latest.current = fetches;
  useEffect(() => {
    let active = true;
    void Promise.allSettled(latest.current.map((fetch) => fetch())).then(() => {
      if (active) told.current?.(Date.now());
    });
    return () => {
      active = false;
    };
  }, [shared, key]);
}

/**
 * A This week figure's note without its "GitHub is not connected" lead, for
 * the overview that already says so once above it.
 */
function withoutGithubNotice(figure: HomeFigure): HomeFigure {
  if (figure.kind !== "count" || figure.note === undefined) return figure;
  const rest = /^GitHub is not connected(?:\. | — )(.+)$/.exec(figure.note)?.[1];
  if (rest === undefined) return figure;
  return { ...figure, note: `${rest.charAt(0).toUpperCase()}${rest.slice(1)}` };
}

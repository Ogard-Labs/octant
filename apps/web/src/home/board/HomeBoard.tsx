import type { HomeWidgetRead } from "@octant/contracts/home-widgets";
import type { HomeBoardPlacements } from "@octant/contracts/shell";
import type { HomeWidget } from "@octant/plugin-host/home-widgets";
import { octantHomeWidgets } from "@octant/plugin-host/octant-home-widgets";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { usePluginHomeWidgets } from "../../theme/pluginGrounds";
import { HomeStatusLine, type HomeThreadCounts } from "../HomeStatusLine";
import { HomeTile } from "./HomeTile";
import { HOME_READ_EMPTY_SENTENCES, LOADING, type HomeWidgetReading } from "./reading";
import { HOME_READS, homeReadSeeAll, type HomeReadHook } from "./reads";
import { useHomeSharedReads, type HomeBoardSources, type HomeSharedReads } from "./reads/sources";
import "./home-board.css";

export interface HomeBoardProps {
  /** The tiles in reading order at their sizes, as the page took them when it opened. */
  readonly placements: HomeBoardPlacements;
  readonly sources: HomeBoardSources;
  /** Counts the person's Refreshes: each one makes every read on the board look again. */
  readonly generation: number;
  readonly counts: HomeThreadCounts;
  /** Whether the status line says how many pull requests are open (GitHub is on). */
  readonly pullRequestsPart: boolean;
  /** Told the time whenever the board's fetches have all answered, on opening and after a Refresh. */
  readonly onAnswered?: (at: number) => void;
}

/** What a placement turned out to be in this window. */
type PlacedTile =
  | { readonly kind: "widget"; readonly widget: HomeWidget }
  /** A plugin's widget while the host has not said which plugins are on. */
  | { readonly kind: "waiting" }
  | { readonly kind: "gone"; readonly sentence: string };

const PLUGIN_PREFIX = "plugin:";

function placedTile(
  id: string,
  octant: ReadonlyMap<string, HomeWidget>,
  plugins: ReturnType<typeof usePluginHomeWidgets>,
): PlacedTile {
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
  const hook = HOME_READS[head];
  // A read not made yet leaves its tile's placeholders; the reads after it
  // still run. Ending the chain there left every later tile loading.
  if (hook === undefined) {
    return (
      <ReadingChain
        readings={props.readings}
        reads={rest}
        shared={props.shared}
        sources={props.sources}
      >
        {props.children}
      </ReadingChain>
    );
  }
  return (
    <ReadingStep
      hook={hook}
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
    <ReadingChain
      readings={readings}
      reads={props.rest}
      shared={props.shared}
      sources={props.sources}
    >
      {props.children}
    </ReadingChain>
  );
}

const NO_READINGS: ReadonlyMap<HomeWidgetRead, HomeWidgetReading> = new Map();

/**
 * Home's board: the status line, then one tile per placement in reading
 * order, each at its stored size. Every tile is drawn on the first frame;
 * its box follows from its placement and the board's width and never from
 * what it holds, so a read that answers, fails or turns out to be off
 * changes only what a tile says. Each read a placed widget names is made once
 * however many tiles show it, and a widget not on the board reads nothing.
 */
export function HomeBoard(props: HomeBoardProps) {
  const octant = useMemo(
    () => new Map(octantHomeWidgets().map((widget) => [widget.id, widget])),
    [],
  );
  const plugins = usePluginHomeWidgets();
  const tiles = useMemo(
    () =>
      props.placements.map((placement) => ({
        placement,
        tile: placedTile(placement.id, octant, plugins),
      })),
    [octant, plugins, props.placements],
  );
  const reads = useMemo(() => {
    const named = new Set<HomeWidgetRead>(
      tiles.flatMap(({ tile }) => (tile.kind === "widget" ? [tile.widget.declaration.read] : [])),
    );
    if (props.pullRequestsPart) named.add("pull-requests");
    return [...named];
  }, [props.pullRequestsPart, tiles]);
  const shared = useHomeSharedReads(props.sources, props.generation);
  useAnswered(shared, reads, props.onAnswered);
  return (
    <ReadingChain readings={NO_READINGS} reads={reads} shared={shared} sources={props.sources}>
      {(readings) => {
        const pullRequests = readings.get("pull-requests");
        // The part is the line's last, so leaving it out when the pull
        // requests cannot be read moves no other word; a still bar stood
        // there for good while GitHub was on but signed out.
        const pullRequestsKnown =
          pullRequests === undefined ||
          pullRequests.status === "loading" ||
          pullRequests.status === "ready";
        return (
          <>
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
            <section aria-label="Home board" className="home-board">
              <div className="home-board__grid">
                {tiles.map(({ placement, tile }) => {
                  if (tile.kind !== "widget") {
                    return (
                      <HomeTile
                        emptySentence=""
                        id={placement.id}
                        key={placement.id}
                        reading={tile.kind === "waiting" ? LOADING : unavailable(tile.sentence)}
                        size={placement.size}
                        {...(tile.kind === "waiting" ? {} : { name: placement.id, piece: "list" })}
                      />
                    );
                  }
                  const { widget } = tile;
                  const { read, view, glyph } = widget.declaration;
                  return (
                    <HomeTile
                      emptySentence={HOME_READ_EMPTY_SENTENCES[read]}
                      glyph={glyph}
                      id={placement.id}
                      key={placement.id}
                      name={widget.displayName}
                      piece={view.piece}
                      reading={readings.get(read) ?? LOADING}
                      seeAll={homeReadSeeAll(read, props.sources)}
                      size={placement.size}
                      {...(widget.section === "plugins" ? { pluginName: widget.pluginName } : {})}
                    />
                  );
                })}
              </div>
            </section>
          </>
        );
      }}
    </ReadingChain>
  );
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
    placed.has("automations") || placed.has("failing-checks") ? shared.automations : undefined,
    placed.has("open-issues") || placed.has("new-issues") ? shared.issues : undefined,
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

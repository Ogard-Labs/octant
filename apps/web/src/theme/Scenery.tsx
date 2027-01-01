import type { WorkspaceLayoutNode, WorkspaceTab } from "@octant/contracts/shell";
import type { ResolvedAppBackground } from "@octant/domain";
import type { LandscapePrint } from "@octant/theme/landscape";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { SomethingWaitsContext } from "./somethingWaits";
import { useReadingPage } from "./ThemeSettingsProvider";
import { useLightScheme } from "./useLightScheme";
import "./scenery.css";

/** The landscape a person chose, the dots it is printed in, and whether it may move. */
export interface Scenery {
  readonly landscape: NonNullable<ResolvedAppBackground["landscape"]>;
  readonly effect: ResolvedAppBackground["effect"];
  readonly moves: boolean;
}

/** What the threads in this window stand on; undefined draws nothing. */
export const SceneryContext = createContext<Scenery | undefined>(undefined);

/** The height each pose is composed for, in pixels. */
const LOW = 150;
const RISEN = 452;
/** A box grows in these steps before its picture is printed again. */
const WIDTH_STEP = 240;
const HEIGHT_STEP = 60;
/** What a picture is composed around moves in these. */
const PLACE_STEP = 40;

/** The ones composed for where the frame ends: things stand at their sides, or a ribbon runs from one to the other. */
const WITH_SIDES: ReadonlySet<string> = new Set<LandscapePrint["kind"]>([
  "lighthouse",
  "undersea",
  "signal",
]);

const stepped = (value: number, step: number): number => Math.ceil(value / step) * step;

interface Room {
  readonly width: number;
  readonly height: number;
  /** How far the box reaches to the right of the light. */
  readonly aside: number;
  /** Where words stand, from the light and the box's top edge: left, right, top and bottom. */
  readonly words: string;
}

const NO_ROOM: Room = { width: 0, height: 0, aside: 0, words: "" };

/** Where the stylesheet says a filled frame's words stand (scenery.css). */
function wordsIn(box: HTMLElement, light: number): string {
  const words = box.querySelector<HTMLElement>(":scope > .scenery__words");
  if (words === null) return "";
  const left = words.offsetLeft - light * box.clientWidth;
  const top = words.offsetTop;
  return [
    Math.floor(left / PLACE_STEP) * PLACE_STEP,
    stepped(left + words.offsetWidth, PLACE_STEP),
    Math.round(top / PLACE_STEP) * PLACE_STEP,
    stepped(top + words.offsetHeight, PLACE_STEP),
  ].join(" ");
}

function quietPlace(words: string, width: number): LandscapePrint["quiet"] {
  const [left = 0, right = 0, top = 0, bottom = 0] = words.split(" ").map(Number);
  if (right <= left || bottom <= top) return undefined;
  return {
    x: width / 2 + (left + right) / 2,
    y: (top + bottom) / 2,
    across: (right - left) / 2,
    down: (bottom - top) / 2,
  };
}

/**
 * One landscape in its own box: points of light on the page the box stands on
 * (landscapePrint.ts). It is printed when the box outgrows the print it has, and when
 * the scheme or the person's choice changes; never while a thread runs, scrolls
 * or is typed in. `light` is where its light stands, as a share of the box.
 *
 * `low` and `risen` stand at a thread's foot and are still. `whole` fills a
 * start screen: it is composed for that frame and around its words, a lamp in
 * it is lit while something waits, and it moves where the person lets it.
 */
function Landscape(props: {
  readonly scenery: Scenery;
  readonly pose: LandscapePrint["pose"];
  readonly light?: number;
}) {
  const { light = 0.5, pose } = props;
  const { effect, landscape } = props.scenery;
  const whole = pose === "whole";
  const canvas = useRef<HTMLCanvasElement>(null);
  const dark = !useLightScheme();
  const { page } = useReadingPage();
  const waits = useContext(SomethingWaitsContext) && whole;
  const [room, setRoom] = useState(NO_ROOM);
  // A page that is kept while another one covers it has no box, and draws nothing.
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    const box = canvas.current?.parentElement;
    if (!box) return;
    const measure = () => {
      const { clientHeight, clientWidth } = box;
      const seen = clientWidth > 0 && clientHeight > 0;
      setShown(seen);
      if (!seen) return;
      const wide = 2 * Math.max(light, 1 - light) * clientWidth;
      const words = whole ? wordsIn(box, light) : "";
      const aside = Math.floor(((1 - light) * clientWidth) / PLACE_STEP) * PLACE_STEP;
      setRoom((held) => {
        const width = Math.max(held.width, stepped(wide, WIDTH_STEP));
        const height = whole
          ? stepped(clientHeight, HEIGHT_STEP)
          : Math.max(held.height, stepped(clientHeight, HEIGHT_STEP));
        const same =
          held.width === width &&
          held.height === height &&
          held.aside === aside &&
          held.words === words;
        return same ? held : { width, height, aside, words };
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    for (const words of box.querySelectorAll(":scope > .scenery__words")) observer.observe(words);
    return () => observer.disconnect();
  }, [light, whole]);
  const height = pose === "low" ? LOW : Math.max(whole ? 0 : RISEN, room.height);
  const aside = WITH_SIDES.has(landscape.kind) ? Math.max(PLACE_STEP, room.aside) : 0;
  const words = whole ? room.words : "";
  const moves = whole && props.scenery.moves;
  useEffect(() => {
    const target = canvas.current;
    if (target === null || !shown || room.width === 0) return;
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import("./landscapePrint")
      .then(({ fillingWindow, keepLandscape }) => {
        if (cancelled) return;
        const compose = (dot: number): LandscapePrint => {
          // As many dots on each side of the light, so half the picture is whole pixels.
          const width = 2 * Math.ceil(room.width / dot / 2) * dot;
          const quiet = quietPlace(words, width);
          return {
            kind: landscape.kind,
            dark,
            page,
            grey: landscape.grey,
            width,
            cell: dot,
            levels: effect.levels,
            ...(whole
              ? { ...fillingWindow(height), waits, ...(quiet === undefined ? {} : { quiet }) }
              : { pose, height, composed: pose === "low" ? LOW : RISEN }),
            ...(aside === 0 ? {} : { aside }),
          };
        };
        stop = keepLandscape(target, effect.cell, compose, moves);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [
    aside,
    dark,
    effect.cell,
    effect.levels,
    height,
    landscape.grey,
    landscape.kind,
    moves,
    page,
    pose,
    room.width,
    shown,
    waits,
    whole,
    words,
  ]);
  return (
    <canvas
      className="landscape-dots"
      ref={canvas}
      style={
        {
          "--oct-scenery-strength": landscape.strength,
          left: `calc(round(down, ${String(100 * light)}%, 1px) - var(--oct-scenery-half, 0px))`,
        } as CSSProperties
      }
    />
  );
}

/** The panes a person reads and writes in. A tool's pane keeps the plain stage. */
const CONVERSATIONS: ReadonlySet<WorkspaceTab["kind"]> = new Set([
  "thread",
  "side-chat",
  "agent-run",
  "welcome",
  "draft-thread",
]);

interface FootPane {
  /** Where it stands along the stage's foot, as shares of the stage's width. */
  readonly left: number;
  readonly width: number;
  readonly surface: WorkspaceTab;
}

/** The panes that stand on the stage's foot, from left to right. */
function footPanes(node: WorkspaceLayoutNode, left = 0, width = 1): ReadonlyArray<FootPane> {
  if (node.kind === "pane") return [{ left, width, surface: node.surface }];
  if (node.orientation === "vertical") return footPanes(node.second, left, width);
  const first = width * node.ratio;
  return [
    ...footPanes(node.first, left, first),
    ...footPanes(node.second, left + first, width - first),
  ];
}

/** Whether every pane is a start screen, which share one picture. */
export function onlyStartScreens(layout: WorkspaceLayoutNode): boolean {
  if (layout.kind === "split") {
    return onlyStartScreens(layout.first) && onlyStartScreens(layout.second);
  }
  return layout.surface.kind === "welcome" || layout.surface.kind === "draft-thread";
}

/**
 * The landscape along the stage's foot, behind the message boxes that stand
 * there. Threads side by side share one, with its light over the first, and a
 * tool among them keeps the plain stage. While only start screens are open one
 * picture fills the stage from edge to edge, and is quiet where their words are.
 */
export function StageScenery(props: { readonly layout: WorkspaceLayoutNode }) {
  const scenery = useContext(SceneryContext);
  const panes = footPanes(props.layout);
  const read = panes.filter(({ surface }) => CONVERSATIONS.has(surface.kind));
  const lit = read[0];
  if (scenery === undefined || lit === undefined) return null;
  const light = lit.left + lit.width / 2;
  const at = (share: number) => `${String(Number((100 * share).toFixed(4)))}%`;
  if (onlyStartScreens(props.layout)) {
    const last = read.at(-1) ?? lit;
    const span = last.left + last.width / 2 - light;
    return (
      <div aria-hidden="true" className="scenery scenery--start" key="start">
        <i
          className="scenery__words"
          style={
            {
              "--oct-words-at": at(light + span / 2),
              "--oct-words-span": at(span),
            } as CSSProperties
          }
        />
        <Landscape light={light} pose="whole" scenery={scenery} />
      </div>
    );
  }
  const edges = read.flatMap(({ left, width }) => [
    `${at(left)} 0`,
    `${at(left)} 100%`,
    `${at(left + width)} 100%`,
    `${at(left + width)} 0`,
  ]);
  return (
    <div
      aria-hidden="true"
      className="scenery scenery--foot"
      key="foot"
      style={
        read.length === panes.length ? undefined : { clipPath: `polygon(${edges.join(", ")})` }
      }
    >
      <Landscape light={light} pose="low" scenery={scenery} />
    </div>
  );
}

/**
 * The picture behind a Home with nothing waiting, working or finished. The page
 * shows it and says where its words stand (home/homeGround.ts).
 */
export function HomeScenery() {
  const scenery = useContext(SceneryContext);
  return scenery === undefined ? null : (
    <div aria-hidden="true" className="scenery scenery--home" hidden>
      <i className="scenery__words" />
      <Landscape pose="whole" scenery={scenery} />
    </div>
  );
}

/**
 * The same landscape with its light up, behind the card that asks: it rises
 * with the card and sets when the card is answered, so a thread that waits is
 * the one place in the window where the sun is up. It reaches from a little
 * over the card to the pane's foot, and from one of the pane's edges to the
 * other, also where a narrow window sets the thread in from them.
 */
export function AskScenery() {
  const scenery = useContext(SceneryContext);
  const box = useRef<HTMLDivElement>(null);
  const shown = scenery !== undefined;
  useLayoutEffect(() => {
    const element = box.current;
    const stack = element?.parentElement;
    const pane = element?.offsetParent;
    if (!element || !stack || !(pane instanceof HTMLElement)) return;
    const whole = pane.closest(".workspace-pane") ?? pane;
    const measure = () => {
      const from = pane.getBoundingClientRect();
      const to = whole.getBoundingClientRect();
      const tall = to.bottom - stack.getBoundingClientRect().top;
      element.style.setProperty("--oct-ask-h", `${String(Math.max(0, Math.round(tall)))}px`);
      const edges = [to.right - from.right, to.bottom - from.bottom, from.left - to.left];
      const out = edges.map((edge) => `${String(-Math.max(0, Math.round(edge)))}px`);
      element.style.setProperty("--oct-ask-out", out.join(" "));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return () => setLight(element, pane);
    const observer = new ResizeObserver(measure);
    // The stack moves when what stands under it grows, with no change of its own.
    for (const part of [whole, pane, ...(stack.parentElement?.children ?? [])])
      observer.observe(part);
    return () => {
      observer.disconnect();
      setLight(element, pane);
    };
  }, [shown]);
  if (scenery === undefined) return null;
  return (
    <div aria-hidden="true" className="scenery scenery--ask" ref={box}>
      <Landscape pose="risen" scenery={scenery} />
    </div>
  );
}

/**
 * Lets the light go down when its card is answered. The card's own box has left
 * the page by then, so a copy with the same picture sets in the pane and is
 * taken away. A thread that left with its card takes its light with it.
 */
function setLight(box: HTMLElement, pane: HTMLElement): void {
  const picture = box.firstElementChild;
  if (picture === null || box.clientHeight === 0) return;
  const copy = box.cloneNode() as HTMLElement;
  copy.dataset["sets"] = "true";
  queueMicrotask(() => {
    if (!pane.isConnected || box.isConnected) return;
    copy.append(picture);
    pane.append(copy);
    const setting = copy.getAnimations?.({ subtree: true })[0];
    if (setting === undefined) copy.remove();
    else void setting.finished.catch(() => undefined).then(() => copy.remove());
  });
}

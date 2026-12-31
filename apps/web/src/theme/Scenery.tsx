import type { WorkspaceLayoutNode, WorkspaceTab } from "@octant/contracts/shell";
import type { ResolvedAppBackground } from "@octant/domain";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { LandscapePrint } from "./landscape";
import { useLightScheme } from "./useLightScheme";
import "./scenery.css";

/** The landscape a person chose, and the dots it is printed in. */
export interface Scenery {
  readonly landscape: NonNullable<ResolvedAppBackground["landscape"]>;
  readonly effect: ResolvedAppBackground["effect"];
}

/** What the threads in this window stand on; undefined draws nothing. */
export const SceneryContext = createContext<Scenery | undefined>(undefined);

/** The height each pose is composed for, in pixels. */
const LOW = 150;
const RISEN = 452;
/** A tall window's start has a larger picture, not a longer one. */
const RISEN_SHARE = 0.72;
/** A box grows in these steps before its picture is printed again. */
const WIDTH_STEP = 240;
const HEIGHT_STEP = 60;

const stepped = (value: number, step: number): number => Math.ceil(value / step) * step;

/**
 * One landscape in its own box: a canvas pixel for each dot, scaled up with
 * hard edges. It is printed when the box outgrows the print it has, and when
 * the scheme or the person's choice changes; never while a thread runs, scrolls
 * or is typed in. `light` is where its light stands, as a share of the box.
 */
function Landscape(props: {
  readonly scenery: Scenery;
  readonly pose: "low" | "risen";
  readonly light?: number;
  /** Composed for its box's height, where the box is the whole foot of a page. */
  readonly scales?: boolean;
}) {
  const { light = 0.5, pose, scales = false } = props;
  const { effect, landscape } = props.scenery;
  const canvas = useRef<HTMLCanvasElement>(null);
  const dark = !useLightScheme();
  const [room, setRoom] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const box = canvas.current?.parentElement;
    if (!box) return;
    const measure = () => {
      const { clientHeight, clientWidth } = box;
      if (clientWidth === 0 || clientHeight === 0) return;
      const wide = 2 * Math.max(light, 1 - light) * clientWidth;
      setRoom((held) => {
        const width = Math.max(held.width, stepped(wide, WIDTH_STEP));
        const height = scales
          ? stepped(clientHeight, HEIGHT_STEP)
          : Math.max(held.height, stepped(clientHeight, HEIGHT_STEP));
        return held.width === width && held.height === height ? held : { width, height };
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [light, scales]);
  // As many dots on each side of the light, so half the picture is whole pixels.
  const width = 2 * Math.ceil(room.width / effect.cell / 2) * effect.cell;
  const height = pose === "low" ? LOW : Math.max(RISEN, room.height);
  const drawn = room.width > 0;
  useEffect(() => {
    const target = canvas.current;
    if (target === null || !drawn) return;
    const print: LandscapePrint = {
      kind: landscape.kind,
      pose,
      dark,
      grey: landscape.grey,
      width,
      height,
      composed: pose === "low" ? LOW : scales ? Math.max(RISEN, height * RISEN_SHARE) : RISEN,
      cell: effect.cell,
      levels: effect.levels,
    };
    let cancelled = false;
    void import("./landscapePrint")
      .then(({ drawLandscape }) => {
        if (!cancelled && drawLandscape(target, print)) target.dataset["ready"] = "true";
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [
    dark,
    drawn,
    effect.cell,
    effect.levels,
    height,
    landscape.grey,
    landscape.kind,
    pose,
    scales,
    width,
  ]);
  return (
    <canvas
      ref={canvas}
      style={
        {
          "--oct-scenery-strength": landscape.strength,
          width: `${String(width)}px`,
          left: `calc(round(down, ${String(100 * light)}%, 1px) - ${String(width / 2)}px)`,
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

/** Whether every pane is a start screen, which shares one tall picture. */
export function onlyStartScreens(layout: WorkspaceLayoutNode): boolean {
  if (layout.kind === "split") {
    return onlyStartScreens(layout.first) && onlyStartScreens(layout.second);
  }
  return layout.surface.kind === "welcome" || layout.surface.kind === "draft-thread";
}

/**
 * The landscape along the stage's foot, behind the message boxes that stand
 * there. Threads side by side share one, with its light over the first, and a
 * tool among them keeps the plain stage. While only start screens are open the
 * picture is tall and stands under their words.
 */
export function StageScenery(props: { readonly layout: WorkspaceLayoutNode }) {
  const scenery = useContext(SceneryContext);
  const panes = footPanes(props.layout);
  const read = panes.filter(({ surface }) => CONVERSATIONS.has(surface.kind));
  const lit = read[0];
  if (scenery === undefined || lit === undefined) return null;
  const light = lit.left + lit.width / 2;
  if (onlyStartScreens(props.layout)) {
    return (
      <div aria-hidden="true" className="scenery scenery--start" key="start">
        <Landscape light={light} pose="risen" scales scenery={scenery} />
      </div>
    );
  }
  const at = (share: number) => `${String(Number((100 * share).toFixed(4)))}%`;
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
 * The picture at the foot of a Home with nothing waiting, working or finished.
 * The page shows it and says where its last words end (home/homeGround.ts).
 */
export function HomeScenery() {
  const scenery = useContext(SceneryContext);
  return scenery === undefined ? null : (
    <div aria-hidden="true" className="scenery scenery--home" hidden>
      <Landscape pose="risen" scales scenery={scenery} />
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

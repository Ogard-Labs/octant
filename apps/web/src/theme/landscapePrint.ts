import type { ResolvedAppBackground } from "@octant/domain";
import { isGroundSample } from "./appBackdropColumn";
import { groundClock } from "./appBackdropClock";
import { displayPixelRatio, watchDisplayPixelRatio } from "./appBackdropPhoto";
import { frosted, type Frosted } from "./frost";
import {
  openLandscape,
  printLandscape,
  type LandscapePrint,
  type LivingLandscape,
  type PrintedLandscape,
} from "./landscape";
import { BEATS_A_SECOND } from "./landscapeField";

/** The prints a window has in use at once: its foot, a start and a card or two, in one scheme. */
const KEPT = 6;
const prints = new Map<string, PrintedLandscape>();

/** A landscape's print, worked out once: every pane that shows the same one shares it. */
function printed(print: LandscapePrint): PrintedLandscape {
  const key = JSON.stringify(print);
  const known = prints.get(key);
  prints.delete(key);
  const made = known ?? printLandscape(print);
  prints.set(key, made);
  for (const oldest of prints.keys()) {
    if (prints.size <= KEPT) break;
    prints.delete(oldest);
  }
  return made;
}

/**
 * Draws a landscape on a canvas, one canvas pixel for each dot; the stylesheet
 * scales it up with hard edges. False where the browser gives no canvas to draw
 * on.
 */
export function drawLandscape(canvas: HTMLCanvasElement, print: LandscapePrint): boolean {
  const context = canvas.getContext("2d");
  if (!context) return false;
  const { columns, rows, rgba } = printed(print);
  canvas.width = columns;
  canvas.height = rows;
  context.putImageData(new ImageData(rgba, columns, rows), 0, 0);
  return true;
}

/**
 * The beat the living pictures are at, and the last of them. One that is shown
 * again goes on from where it stood, and is not worked out a second time.
 */
let beat = 0;
let last: { readonly key: string; readonly picture: LivingLandscape } | undefined;

/**
 * Draws a landscape and lets the small things in it move, a beat at a time,
 * while a person uses the window. Only what a beat changed is drawn. Returns
 * what stops it, after which nothing is left running, or undefined where the
 * browser gives no canvas to draw on.
 */
export function runLandscape(
  canvas: HTMLCanvasElement,
  print: LandscapePrint,
): (() => void) | undefined {
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const key = JSON.stringify(print);
  const picture = last?.key === key ? last.picture : openLandscape(print, beat);
  last = { key, picture };
  const image = new ImageData(picture.rgba, picture.columns, picture.rows);
  canvas.width = picture.columns;
  canvas.height = picture.rows;
  context.putImageData(image, 0, 0);

  const draw = (places: ReturnType<LivingLandscape["step"]>) => {
    for (const { bottom, left, right, top } of places)
      context.putImageData(image, 0, 0, left, top, right - left, bottom - top);
  };
  let next: ReturnType<typeof setTimeout> | undefined;
  const goOn = () => {
    next ??= setTimeout(() => {
      next = undefined;
      // Left alone, it waits for one of the events below, with no timer set.
      if (document.hidden || !document.hasFocus() || clock.resting()) {
        draw(picture.rest());
        return;
      }
      beat += 1;
      draw(picture.step(beat));
      goOn();
    }, 1000 / BEATS_A_SECOND);
  };
  const clock = groundClock(goOn);
  window.addEventListener("focus", goOn);
  document.addEventListener("visibilitychange", goOn);
  goOn();
  return () => {
    clearTimeout(next);
    clock.stop();
    window.removeEventListener("focus", goOn);
    document.removeEventListener("visibilitychange", goOn);
    draw(picture.rest());
  };
}

/**
 * A dot on whole pixels of the screen, with the hairline of page that parts it
 * from the next. The stylesheet cuts the hairline (ground.css).
 */
export interface Dot {
  /** From one dot to the next, and how much of that is the hairline, in CSS pixels. */
  readonly size: number;
  readonly gap: number;
}

export function dotOf(cell: number, ratio = displayPixelRatio()): Dot {
  return {
    size: Math.max(1, Math.round(cell * ratio)) / ratio,
    // Dots of two pixels stand close: parted, they were a grey haze.
    gap: cell < 3 ? 0 : Math.max(1, Math.round(ratio)) / ratio,
  };
}

/** Tells the stylesheet how large a canvas's dots are. */
export function sizeDots(canvas: HTMLCanvasElement, { gap, size }: Dot): void {
  canvas.style.setProperty("--oct-dot", `${String(size)}px`);
  canvas.style.setProperty("--oct-dot-gap", `${String(gap)}px`);
}

/**
 * Keeps a landscape on a canvas that stands where the stylesheet puts it, still
 * or moving, and prints it again on a screen of another density. `compose` says
 * what is printed with dots of a size. Returns what stops it.
 */
export function keepLandscape(
  canvas: HTMLCanvasElement,
  cell: number,
  compose: (dot: number) => LandscapePrint,
  moves: boolean,
): () => void {
  let rest: (() => void) | undefined;
  const paint = () => {
    const dot = dotOf(cell);
    const print = compose(dot.size);
    rest?.();
    rest = moves ? runLandscape(canvas, print) : undefined;
    if (rest === undefined && !drawLandscape(canvas, print)) return;
    canvas.style.width = `${String(print.width)}px`;
    canvas.style.setProperty("--oct-scenery-half", `${String(print.width / 2)}px`);
    sizeDots(canvas, dot);
    canvas.dataset["ready"] = "true";
  };
  paint();
  const stopPixelRatio = watchDisplayPixelRatio(paint);
  return () => {
    stopPixelRatio();
    rest?.();
  };
}

/**
 * The largest dot in a sample. A tile is a tenth of the window it stands for,
 * and tells its picture from the next only in finer ones.
 */
const SAMPLE_CELL = { tile: 2, window: 3 } as const;
/** A sample this wide is a small window, and a narrower one a tile. */
const WINDOW_SAMPLE = 200;

/**
 * How much of a window the land and its light take. The rest is sky, where a
 * start screen has its question and its box, so the sun stands clear of both.
 */
const WINDOW_LAND = 0.55;
/** A sample has no words on it, so the land takes more of it. Signal stands taller than its land. */
const SAMPLE_LAND = { others: 0.76, signal: 0.62 } as const;

/**
 * Where a landscape's light stands in the window, as a share of its width, and
 * for the two with things at their sides how far out those stand: beside what is
 * written, where a thread leaves the most room.
 */
const IN_WINDOW: Readonly<
  Record<LandscapePrint["kind"], { readonly light: number; readonly aside?: number }>
> = {
  ridges: { light: 0.9 },
  dunes: { light: 0.9 },
  aurora: { light: 0.5 },
  fjord: { light: 0.9 },
  lighthouse: { light: 0.5, aside: 0.57 },
  undersea: { light: 0.5, aside: 0.57 },
  signal: { light: 0.5 },
};

/** How a picture that fills a frame this tall is composed for it. */
export function filling(
  height: number,
  land = WINDOW_LAND,
): Pick<LandscapePrint, "pose" | "height" | "composed" | "sky"> {
  const composed = Math.round(height * land);
  return { pose: "whole", height, composed, sky: height - composed };
}

/** A landscape that fills its box, for as long as it is not stopped. */
export interface FilledLandscape {
  readonly stop: () => void;
  /** Lets the small things in it move, or stand where they are. */
  readonly move: (on: boolean) => void;
}

/**
 * Fills a ground's canvas with a landscape from edge to edge, behind everything
 * and in Settings' samples, and prints it again when its box changes.
 */
export function fillWithLandscape(
  canvas: HTMLCanvasElement,
  landscape: NonNullable<ResolvedAppBackground["landscape"]>,
  effect: ResolvedAppBackground["effect"],
  over: {
    readonly dark: boolean;
    /** The page it is printed on, where that is not Octant's own. */
    readonly page?: string;
    readonly waits?: boolean;
    /** Takes the frost of the picture each time it is printed. */
    readonly onFrost?: (frost: Frosted | undefined) => void;
  },
): FilledLandscape {
  const ground = canvas.parentElement ?? canvas;
  const sample = isGroundSample(canvas);
  // What a small window shows: itself, or its foot alone.
  const part = canvas.closest<HTMLElement>("[data-sample-of]")?.dataset["sampleOf"];
  let shown: LandscapePrint | undefined;
  let moves = false;
  let stand: (() => void) | undefined;
  const move = (on: boolean) => {
    moves = on;
    stand?.();
    stand = on && shown !== undefined ? runLandscape(canvas, shown) : undefined;
  };
  const paint = () => {
    const { clientHeight, clientWidth } = ground;
    if (clientWidth === 0 || clientHeight === 0) return;
    const dot = dotOf(
      sample
        ? Math.min(SAMPLE_CELL[clientWidth < WINDOW_SAMPLE ? "tile" : "window"], effect.cell)
        : effect.cell,
    );
    const width = Math.ceil(clientWidth / dot.size) * dot.size;
    const height = Math.ceil(clientHeight / dot.size) * dot.size;
    const { aside, light } = IN_WINDOW[landscape.kind];
    const inWindow = !sample || part === "window";
    const print: LandscapePrint = {
      ...(part === "foot"
        ? { pose: "low", height, composed: height }
        : filling(
            height,
            inWindow ? WINDOW_LAND : SAMPLE_LAND[landscape.kind === "signal" ? "signal" : "others"],
          )),
      kind: landscape.kind,
      dark: over.dark,
      grey: landscape.grey,
      width,
      waits: over.waits === true,
      cell: dot.size,
      levels: effect.levels,
      ...(over.page === undefined ? {} : { page: over.page }),
      ...(inWindow ? { light } : {}),
      ...(inWindow && aside !== undefined ? { aside: width * aside } : {}),
    };
    if (!drawLandscape(canvas, print)) return;
    // Whole dots, a part of one past the box's edge, and never a dot stretched to fit.
    canvas.style.width = `${String(width)}px`;
    canvas.style.height = `${String(height)}px`;
    canvas.style.setProperty("--oct-scenery-strength", String(landscape.strength));
    sizeDots(canvas, dot);
    const mode = over.dark ? "dark" : "light";
    over.onFrost?.(frosted(printed(print), dot.size, { mode, page: over.page }));
    canvas.dataset["ready"] = "true";
    shown = print;
    move(moves);
  };
  paint();
  const stopPixelRatio = watchDisplayPixelRatio(paint);
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const observer =
    typeof ResizeObserver === "undefined"
      ? undefined
      : new ResizeObserver(() => {
          clearTimeout(waiting);
          waiting = setTimeout(paint, 120);
        });
  observer?.observe(ground);
  return {
    move,
    stop: () => {
      clearTimeout(waiting);
      observer?.disconnect();
      stopPixelRatio();
      stand?.();
    },
  };
}

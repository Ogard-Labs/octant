import type { ResolvedAppBackground } from "@octant/domain";
import { isGroundSample } from "./appBackdropColumn";
import { groundClock } from "./appBackdropClock";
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

  let next: ReturnType<typeof setTimeout> | undefined;
  const goOn = () => {
    next ??= setTimeout(() => {
      next = undefined;
      // Left alone, it waits for one of the events below, with no timer set.
      if (document.hidden || !document.hasFocus() || clock.resting()) return;
      beat += 1;
      for (const { bottom, left, right, top } of picture.step(beat))
        context.putImageData(image, 0, 0, left, top, right - left, bottom - top);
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
  };
}

/** The largest dot in a sample, which is a tenth of the window it stands for. */
const SAMPLE_CELL = 2;

/**
 * How much of a window the land and its light take. The rest is sky, where a
 * start screen has its question and its box, so the sun stands clear of both.
 */
const WINDOW_LAND = 0.55;
/** A sample has no words on it, so the land takes more of it. */
const SAMPLE_LAND = 0.76;

/** How a picture that fills a frame this tall is composed for it. */
export function filling(
  height: number,
  land = WINDOW_LAND,
): Pick<LandscapePrint, "pose" | "height" | "composed" | "sky"> {
  const composed = Math.round(height * land);
  return { pose: "whole", height, composed, sky: height - composed };
}

/**
 * Fills a ground's canvas with a landscape from edge to edge, behind everything
 * and in Settings' samples, and prints it again when its box changes. Returns
 * what stops that.
 */
export function fillWithLandscape(
  canvas: HTMLCanvasElement,
  landscape: NonNullable<ResolvedAppBackground["landscape"]>,
  effect: ResolvedAppBackground["effect"],
  dark: boolean,
  waits = false,
): () => void {
  const ground = canvas.parentElement ?? canvas;
  const sample = isGroundSample(canvas);
  const cell = sample ? Math.min(SAMPLE_CELL, effect.cell) : effect.cell;
  const paint = () => {
    const { clientHeight, clientWidth } = ground;
    if (clientWidth === 0 || clientHeight === 0) return;
    const width = Math.ceil(clientWidth / cell) * cell;
    const height = Math.ceil(clientHeight / cell) * cell;
    const drawn = drawLandscape(canvas, {
      ...filling(height, sample ? SAMPLE_LAND : WINDOW_LAND),
      kind: landscape.kind,
      dark,
      grey: landscape.grey,
      width,
      waits,
      cell,
      levels: effect.levels,
    });
    if (!drawn) return;
    // Whole dots, a part of one past the box's edge, and never a dot stretched to fit.
    canvas.style.width = `${String(width)}px`;
    canvas.style.height = `${String(height)}px`;
    canvas.style.setProperty("--oct-scenery-strength", String(landscape.strength));
    canvas.dataset["ready"] = "true";
  };
  paint();
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const observer =
    typeof ResizeObserver === "undefined"
      ? undefined
      : new ResizeObserver(() => {
          clearTimeout(waiting);
          waiting = setTimeout(paint, 120);
        });
  observer?.observe(ground);
  return () => {
    clearTimeout(waiting);
    observer?.disconnect();
    canvas.removeAttribute("style");
    delete canvas.dataset["ready"];
  };
}

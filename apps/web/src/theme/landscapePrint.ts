import type { ResolvedAppBackground } from "@octant/domain";
import { isGroundSample } from "./appBackdropColumn";
import { printLandscape, type LandscapePrint, type PrintedLandscape } from "./landscape";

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

/** The largest dot in a sample, which is a tenth of the window it stands for. */
const SAMPLE_CELL = 2;

/**
 * How much of a window the land and its light take. The rest is sky, where a
 * start screen has its question and its box, so the sun stands clear of both.
 */
const WINDOW_LAND = 0.55;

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
): () => void {
  const ground = canvas.parentElement ?? canvas;
  const sample = isGroundSample(canvas);
  const cell = sample ? Math.min(SAMPLE_CELL, effect.cell) : effect.cell;
  const paint = () => {
    const { clientHeight, clientWidth } = ground;
    if (clientWidth === 0 || clientHeight === 0) return;
    const width = Math.ceil(clientWidth / cell) * cell;
    const height = Math.ceil(clientHeight / cell) * cell;
    const composed = sample ? height : Math.round(height * WINDOW_LAND);
    const drawn = drawLandscape(canvas, {
      kind: landscape.kind,
      pose: "whole",
      dark,
      grey: landscape.grey,
      width,
      height,
      composed,
      sky: height - composed,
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

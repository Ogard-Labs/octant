/**
 * Where a drawn ground keeps calm: behind the start screen's content column.
 * Text, cards, chips and the composer all sit in that one column, so the ground
 * is dimmed across its full width and height, with a soft margin, and stays
 * livelier at the edges and in the empty areas beside it.
 */

/**
 * Behind the column a drawn ground keeps a fifth of its strength: the start
 * screen's list of rows sits on it, and at a third its characters ran through
 * the row text.
 */
export const COLUMN_SHARE = 1 / 5;
/**
 * On a light page the ground's dark ink reads louder against small text than
 * light ink on a dark page does, so behind the column it keeps a sixth.
 */
export const LIGHT_PAGE_COLUMN_SHARE = 1 / 6;
/** Past the column's edge the ground is back at full strength after this many pixels. */
export const COLUMN_MARGIN = 140;
/** A page whose column cannot be measured is taken to have one this wide, centred. */
const FALLBACK_COLUMN_WIDTH = 720;

/** The content column's left and right edges, in the ground's own CSS pixels. */
export interface ContentColumn {
  readonly left: number;
  readonly right: number;
}

/**
 * A computed colour as numbers: `rgb(…)`/`rgba(…)`, which computed styles
 * return, or `#rgb`/`#rrggbb`, which the theme's accent property holds.
 */
export function parseColor(value: string): readonly [number, number, number] | undefined {
  const rgb = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(value);
  if (rgb !== null) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (hex === null || hex[1] === undefined) return undefined;
  const digits =
    hex[1].length === 3
      ? hex[1]
          .split("")
          .map((digit) => digit + digit)
          .join("")
      : hex[1];
  const channel = (at: number) => Number.parseInt(digits.slice(at, at + 2), 16);
  return [channel(0), channel(2), channel(4)];
}

/** Whether the ink is light, which is how a ground tells a dark page from a pale one. */
export function isDarkPage(ink: readonly [number, number, number]): boolean {
  return 0.2126 * ink[0] + 0.7152 * ink[1] + 0.0722 * ink[2] > 140;
}

/** How much of its strength a ground keeps behind the content column, by the page it sits on. */
export function columnFloor(darkPage: boolean): number {
  return darkPage ? COLUMN_SHARE : LIGHT_PAGE_COLUMN_SHARE;
}

function smoothstep(low: number, high: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

/**
 * The share of a ground's strength that survives at horizontal position `x`:
 * `floor` inside any column, rising to full over the margin outside them all.
 */
export function columnShare(
  x: number,
  columns: ReadonlyArray<ContentColumn>,
  floor: number = COLUMN_SHARE,
) {
  let share = 1;
  for (const column of columns) {
    const outside = Math.max(column.left - x, x - column.right, 0);
    share = Math.min(share, floor + (1 - floor) * smoothstep(0, COLUMN_MARGIN, outside));
  }
  return share;
}

/**
 * Whether the ground at `canvas` is drawn in a sample (a tile or the Appearance
 * preview in Settings). A sample is composed for itself: the start screen and
 * the sidebar of the window under Settings say nothing about it.
 */
export function isGroundSample(canvas: HTMLElement): boolean {
  return canvas.closest("[data-octant-ground-sample]") !== null;
}

/**
 * Whether what lies over the ground at `canvas` calms it, so the ground draws
 * every part at full strength. A sample has nothing to clear. Behind everything
 * each surface brings its own calm: a thread's and a page's veil, a start
 * screen's wash and the sidebar's colour. Calmed here as well, a ground kept a
 * thirtieth of its ink down the middle of a thread and seemed to be missing. In
 * a Zen space the cards carry a fill of their own, and nothing else is written
 * on the ground.
 */
function isCalmedElsewhere(canvas: HTMLElement): boolean {
  const placement = groundOf(canvas)?.dataset["placement"];
  return isGroundSample(canvas) || placement === "shell" || placement === "zen";
}

function groundOf(canvas: HTMLElement): HTMLElement | null {
  return canvas.closest<HTMLElement>(".app-backdrop");
}

/** Whether a quiet Home, which has no box and no heading in its middle, is over the ground. */
export function liesUnderHome(canvas: HTMLElement): boolean {
  return groundOf(canvas)?.dataset["over"] !== undefined;
}

/**
 * Calls `onChange` when the screen over a drawn ground changes to or from a
 * quiet Home. The ground keeps its size then, and with it kept the calm of the
 * screen before. Returns what stops it.
 */
export function watchScreenOver(canvas: HTMLElement, onChange: () => void): () => void {
  const ground = groundOf(canvas);
  if (ground === null || typeof MutationObserver === "undefined") return () => undefined;
  const observer = new MutationObserver(onChange);
  observer.observe(ground, { attributes: true, attributeFilter: ["data-over"] });
  return () => observer.disconnect();
}

/**
 * The part of the window beside the sidebar, which New thread and Home both
 * fill, for a ground shown behind them; null for a ground that is composed for
 * its own whole width. With the window opaque such a ground runs on under the
 * sidebar, so it keeps its size when the sidebar moves the stage.
 */
export function stageOver(canvas: HTMLElement): HTMLElement | null {
  const ground = groundOf(canvas);
  if (ground?.dataset["placement"] !== "welcome") return null;
  return ground.parentElement?.querySelector<HTMLElement>(":scope > .workspace-layer") ?? null;
}

/** The start screen's content column, which the ground at `canvas` lies behind. */
export function readContentColumns(
  canvas: HTMLElement,
  width: number,
): ReadonlyArray<ContentColumn> {
  // A quiet Home says where its words are and the stylesheet keeps the ground
  // clear of them, so it needs no column down the whole page.
  if (isCalmedElsewhere(canvas) || liesUnderHome(canvas)) return [];
  const origin = canvas.getBoundingClientRect();
  const stage = groundOf(canvas)?.parentElement;
  const content = stage?.querySelector(".welcome");
  if (content instanceof HTMLElement) {
    const rect = content.getBoundingClientRect();
    if (rect.width > 0) return [{ left: rect.left - origin.left, right: rect.right - origin.left }];
  }
  const half = Math.min(width, FALLBACK_COLUMN_WIDTH) / 2;
  return [{ left: width / 2 - half, right: width / 2 + half }];
}

/**
 * The sidebar, when the ground runs under it. Its rows are text, so a scene
 * calms there too, to a third.
 */
export function readSidebarColumns(canvas: HTMLElement): ReadonlyArray<ContentColumn> {
  if (isCalmedElsewhere(canvas)) return [];
  const origin = canvas.getBoundingClientRect();
  const sidebar = document.querySelector("[data-octant-sidebar]");
  if (!(sidebar instanceof HTMLElement)) return [];
  const rect = sidebar.getBoundingClientRect();
  if (rect.width <= 0 || rect.right <= origin.left || rect.left >= origin.right) return [];
  return [{ left: rect.left - origin.left, right: rect.right - origin.left }];
}

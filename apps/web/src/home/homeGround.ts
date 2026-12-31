import { openStage } from "../theme/openStage";
import "./home-ground.css";

/**
 * A quiet Home is open to the ground, and the ground keeps clear of what is
 * written on it: one shape from the stage's top edge down past the last section,
 * and one around the sentence an empty Home says in its middle
 * (docs/design/application-ground.md). A landscape stands under the last words
 * instead, and a ground behind the whole window is open from there on down. The
 * stylesheets draw them all; only the page knows where its words end, so the
 * ground is told here.
 *
 * Returns what takes the mark off again.
 */
export function watchHomeGround(columns: HTMLElement): () => void {
  const page = columns.closest<HTMLElement>(".home-page");
  const frame = columns.closest<HTMLElement>(".shell-frame");
  if (page === null || frame === null) return () => undefined;
  const picture = () => page.parentElement?.querySelector<HTMLElement>(":scope > .scenery--home");
  const stage = frame.querySelector<HTMLElement>(":scope > .workspace-layer");
  const shut = openStage();
  let marked: HTMLElement | null = null;
  let sizes: ResizeObserver | undefined;
  const unmark = () => {
    if (marked === null) return;
    delete marked.dataset["over"];
    sizes?.unobserve(marked);
    for (const name of EDGES) marked.style.removeProperty(name);
    marked = null;
  };
  const measure = () => {
    const note = columns.querySelector(".surface-empty");
    const written = columns.getBoundingClientRect();
    const landscape = picture();
    const last = lastWords(columns);
    const end = note === null ? last : note.getBoundingClientRect().bottom;
    const from = page.getBoundingClientRect().top;
    const down = `${String(Math.round(end - from))}px`;
    if (landscape) {
      landscape.style.setProperty("--oct-home-end", down);
      landscape.hidden = false;
    }
    if (stage !== null) {
      stage.style.setProperty("--oct-home-end", down);
      stage.dataset["groundOpen"] = "true";
    }
    const ground = frame.querySelector<HTMLElement>(":scope > .app-backdrop");
    if (ground !== marked) unmark();
    if (ground === null) return;
    if (marked === null) {
      marked = ground;
      // Glass moves the ground's own edge to the stage's while the page stays where it is.
      sizes?.observe(ground);
    }
    const origin = ground.getBoundingClientRect();
    // Written once: a drawn ground draws itself again for each change of it.
    const over = note === null ? "home" : "home-note";
    if (ground.dataset["over"] !== over) ground.dataset["over"] = over;
    const edges: ReadonlyArray<number> = [
      written.left - origin.left - CLEAR,
      written.right - origin.left + CLEAR,
      // An empty Home's columns hold the sentence alone, and that has its own shape.
      (note === null ? last : written.top) - origin.top,
      ...(note === null ? [] : noteEdges(note, origin)),
    ];
    EDGES.forEach((name, index) => {
      const at = edges[index];
      if (at === undefined) ground.style.removeProperty(name);
      else ground.style.setProperty(name, `${String(Math.round(at))}px`);
    });
  };
  if (typeof ResizeObserver !== "undefined") sizes = new ResizeObserver(measure);
  measure();
  sizes?.observe(page);
  sizes?.observe(columns);
  // The columns fill the page, so a part that grows does not change their size.
  const watchParts = () => {
    for (const part of columns.children) sizes?.observe(part);
  };
  watchParts();
  // A ground chosen in Settings, and the sentence once every read has answered.
  const parts = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(measure);
  parts?.observe(frame, { childList: true });
  if (page.parentElement !== null) parts?.observe(page.parentElement, { childList: true });
  const written =
    typeof MutationObserver === "undefined"
      ? undefined
      : new MutationObserver(() => {
          watchParts();
          measure();
        });
  written?.observe(columns, { childList: true });
  const scroller = columns.closest(".surface__body");
  scroller?.addEventListener("scroll", measure, { passive: true });
  return () => {
    parts?.disconnect();
    written?.disconnect();
    scroller?.removeEventListener("scroll", measure);
    picture()?.setAttribute("hidden", "");
    shut();
    stage?.style.removeProperty("--oct-home-end");
    delete stage?.dataset["groundOpen"];
    unmark();
    sizes?.disconnect();
  };
}

/** Where the last part written in the columns ends: they themselves fill the page. */
function lastWords(columns: HTMLElement): number {
  const ends = [...columns.children].map((part) => part.getBoundingClientRect().bottom);
  return ends.length === 0 ? columns.getBoundingClientRect().bottom : Math.max(...ends);
}

/** The room a word keeps before the ground begins to come in, in pixels. */
const CLEAR = 24;

const EDGES = [
  "--oct-home-left",
  "--oct-home-right",
  "--oct-home-end",
  "--oct-home-note-x",
  "--oct-home-note-y",
  "--oct-home-note-w",
  "--oct-home-note-h",
] as const;

/** The middle of the mark and its words, and half their size: their box is as wide as the page. */
function noteEdges(note: Element, origin: DOMRect): ReadonlyArray<number> {
  const lines = [...note.children].map((line) => line.getBoundingClientRect());
  const left = Math.min(...lines.map((line) => line.left));
  const right = Math.max(...lines.map((line) => line.right));
  const top = Math.min(...lines.map((line) => line.top));
  const bottom = Math.max(...lines.map((line) => line.bottom));
  return [
    (left + right) / 2 - origin.left,
    (top + bottom) / 2 - origin.top,
    (right - left) / 2,
    (bottom - top) / 2,
  ];
}

import "./home-ground.css";

/**
 * A quiet Home is open to the ground, and the ground keeps clear of what is
 * written on it: one shape from the stage's top edge down past the last section,
 * and one around the sentence an empty Home says in its middle
 * (docs/design/application-ground.md). A landscape stands under the last words
 * instead. The stylesheet draws them all; only the page knows where its words
 * end, so the ground is told here.
 *
 * Returns what takes the mark off again.
 */
export function watchHomeGround(columns: HTMLElement): () => void {
  const page = columns.closest<HTMLElement>(".home-page");
  const frame = columns.closest<HTMLElement>(".shell-frame");
  if (page === null || frame === null) return () => undefined;
  const picture = () => page.parentElement?.querySelector<HTMLElement>(":scope > .scenery--home");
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
    if (landscape) {
      const end = note === null ? written.bottom : note.getBoundingClientRect().bottom;
      const from = page.getBoundingClientRect().top;
      landscape.style.setProperty("--oct-home-end", `${String(Math.round(end - from))}px`);
      landscape.hidden = false;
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
      (note === null ? written.bottom : written.top) - origin.top,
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
  // A ground chosen in Settings, and the sentence once every read has answered.
  const parts = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(measure);
  parts?.observe(frame, { childList: true });
  if (page.parentElement !== null) parts?.observe(page.parentElement, { childList: true });
  parts?.observe(columns, { childList: true });
  const scroller = columns.closest(".surface__body");
  scroller?.addEventListener("scroll", measure, { passive: true });
  return () => {
    parts?.disconnect();
    scroller?.removeEventListener("scroll", measure);
    picture()?.setAttribute("hidden", "");
    unmark();
    sizes?.disconnect();
  };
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

/** The least empty room under a thread's text, in pixels, worth drawing a ground in. */
const ROOM = 160;
/** The text's end is read in steps, so a reply that streams does not repaint the ground per line. */
const STEP = 24;

/**
 * While a thread is shorter than its pane, the start screen's ground keeps the
 * empty room under the text (docs/design/application-ground.md). The stage is
 * marked, and the ground learns where the text ends; the stylesheet does the
 * rest, and the room closes as the text grows into it. Only a thread alone in
 * the stage has that room: in a split the ground lies behind both panes.
 *
 * Returns what takes the mark off again.
 */
export function watchShortThread(
  scroll: HTMLElement,
  parts: ReadonlyArray<HTMLElement | null>,
): () => void {
  const stage = scroll.closest<HTMLElement>("main.workspace");
  if (stage === null || scroll.closest(".workspace-pane") === null) return () => undefined;
  const measure = () => {
    const ground = document.querySelector<HTMLElement>('.app-backdrop[data-placement="welcome"]');
    const box = scroll.getBoundingClientRect();
    const end = Math.max(...parts.map((part) => part?.getBoundingClientRect().bottom ?? 0));
    const short =
      ground !== null &&
      scroll.scrollHeight <= scroll.clientHeight &&
      box.bottom - end >= ROOM &&
      stage.querySelectorAll(".workspace-pane").length === 1;
    stage.toggleAttribute("data-octant-short-thread", short);
    if (short) {
      const start = `${String(Math.ceil(end / STEP) * STEP)}px`;
      if (ground.style.getPropertyValue("--oct-thread-end") !== start)
        ground.style.setProperty("--oct-thread-end", start);
    }
  };
  measure();
  const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
  for (const part of [scroll, ...parts]) if (part !== null) observer?.observe(part);
  // A ground chosen in Settings lies behind a thread that did not change size.
  const frame = scroll.closest(".shell-frame");
  const grounds =
    frame === null || typeof MutationObserver === "undefined"
      ? undefined
      : new MutationObserver(measure);
  if (frame !== null) grounds?.observe(frame, { childList: true });
  return () => {
    observer?.disconnect();
    grounds?.disconnect();
    stage.removeAttribute("data-octant-short-thread");
  };
}

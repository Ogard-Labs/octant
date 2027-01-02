/** The least empty room between a thread's text and what stands under it, in pixels, worth drawing a ground in. */
const ROOM = 160;
/** The room the light over a card that asks can use, and what the last line keeps of it. */
const LIGHT_ROOM = 156;
const LINE_ROOM = 24;
const LIGHT_STEP = 12;
/** The text's end is read in steps, so a reply that streams does not repaint the ground per line. */
const STEP = 24;

/**
 * While a thread is shorter than its pane, the start screen's ground keeps the
 * empty room under the text (docs/design/application-ground.md). The stage is
 * marked, and the ground learns where the text ends and where the frame's own
 * room does: its foot padding clears whatever stands under the transcript, a
 * composer it runs behind as well as a card, a note field or a queue that
 * shortens it. The stylesheet does the rest, and the room closes as the text
 * grows into it. Only a thread alone in the stage has that room: in a split the
 * ground lies behind both panes.
 *
 * The landscape's light over a card that asks is told the same thing: how much
 * of the room over the card the thread leaves empty.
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
    const foot =
      scroll.getBoundingClientRect().bottom -
      (Number.parseFloat(getComputedStyle(scroll).paddingBottom) || 0);
    const end = Math.max(...parts.map((part) => part?.getBoundingClientRect().bottom ?? 0));
    const light = scroll.parentElement?.querySelector<HTMLElement>(
      ":scope > .ask-stack > .scenery",
    );
    if (light) {
      const free = scroll.getBoundingClientRect().bottom - end - LINE_ROOM;
      const room = Math.floor(Math.min(LIGHT_ROOM, Math.max(0, free)) / LIGHT_STEP) * LIGHT_STEP;
      light.style.setProperty("--oct-light-room", `${String(room)}px`);
    }
    const short =
      ground !== null &&
      scroll.scrollHeight <= scroll.clientHeight &&
      foot - end >= ROOM &&
      stage.querySelectorAll(".workspace-pane").length === 1;
    stage.toggleAttribute("data-octant-short-thread", short);
    if (short) {
      const room = { end: Math.ceil(end / STEP) * STEP, foot: Math.floor(foot) };
      for (const [edge, at] of Object.entries(room)) {
        const name = `--oct-thread-${edge}`;
        if (ground.style.getPropertyValue(name) !== `${String(at)}px`)
          ground.style.setProperty(name, `${String(at)}px`);
      }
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

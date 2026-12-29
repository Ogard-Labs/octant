import "../styles/scroll-fade.css";

type ScrollFadeAxis = "block" | "inline";

/**
 * What a scrollbar takes from the box, and nothing where the system floats it
 * over the content. A pixel or two is the rounding of a box's size.
 */
export function strip(outer: number, inner: number, border: number): string {
  const taken = outer - inner - border * 2;
  return taken > 2 ? `${String(taken)}px` : "0px";
}

/**
 * Keeps `data-more` on a scroll box: the edges its content continues past,
 * `start`, `end` or `both`, and nothing where it fits, so the box fades there
 * (`styles/scroll-fade.css`). Give it as the box's ref; the answer it returns
 * is the ref's clean-up.
 */
function markScrollFade(box: HTMLElement, axis: ScrollFadeAxis, measured?: () => void): () => void {
  const measure = () => {
    const [at, view, whole] =
      axis === "block"
        ? [box.scrollTop, box.clientHeight, box.scrollHeight]
        : [Math.abs(box.scrollLeft), box.clientWidth, box.scrollWidth];
    const start = at > 1;
    const end = at + view < whole - 1;
    if (start || end) box.dataset.more = start && end ? "both" : start ? "start" : "end";
    else delete box.dataset.more;
    // The fade ends before a scrollbar that takes a strip of the box.
    const { style, clientLeft, clientTop } = box;
    style.setProperty("--scroll-fade-bar-x", strip(box.offsetWidth, box.clientWidth, clientLeft));
    style.setProperty("--scroll-fade-bar-y", strip(box.offsetHeight, box.clientHeight, clientTop));
    measured?.();
  };
  measure();
  // The box can change size, be scrolled, be typed in, or get other content.
  const resized = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : undefined;
  resized?.observe(box);
  const changed = new MutationObserver(measure);
  changed.observe(box, { characterData: true, childList: true, subtree: true });
  box.addEventListener("scroll", measure, { passive: true });
  box.addEventListener("input", measure);
  return () => {
    resized?.disconnect();
    changed.disconnect();
    box.removeEventListener("scroll", measure);
    box.removeEventListener("input", measure);
  };
}

/** The ref of a list that scrolls down: it takes the class `scroll-fade`. */
export function scrollFadeRef(box: HTMLElement | null): (() => void) | undefined {
  return box === null ? undefined : markScrollFade(box, "block");
}

/** As `scrollFadeRef`, for a list that also says what lies below: `measured` runs each time. */
export function watchScrollFade(box: HTMLElement, measured: () => void): () => void {
  return markScrollFade(box, "block", measured);
}

/** The ref of a sheet or lines that scroll sideways: `scroll-fade scroll-fade--inline`. */
export function scrollFadeInlineRef(box: HTMLElement | null): (() => void) | undefined {
  return box === null ? undefined : markScrollFade(box, "inline");
}

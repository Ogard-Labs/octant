/**
 * What follows the title in a pane header's handle and does not shrink (the
 * environment mark, the pull request chip, the status chip) is shown whole or
 * not at all, and so is the Project's mark once its name has dropped (it then
 * keeps its width, so a handle narrower than the mark, at 760 wide beside the
 * compact Project actions menu, cut it). The handle clips what it cannot hold, so in a squeezed header
 * (760 wide with the sidebar hidden, a 42px handle) the mark was cut to a
 * sliver at the handle's end, and later a 1px sliver of "Needs you" stood
 * there. The handle is measured as it resizes and each part it would cut, or
 * has pushed past its end, is marked; the stylesheet then hides that part
 * without taking its room, so hiding one never changes what fits.
 *
 * The state chip has a step before that: where the handle would cut it, its
 * word goes and its glyph stays. That is read with the word shown each time,
 * and the title has then already given up its room down to its floor, so the
 * word is the last thing to fold and the first back.
 *
 * A ref callback for the handle; returns the cleanup React runs on detach.
 */
const WHOLE_PARTS =
  ".workspace-pane__context, .environment-mark, .workspace-pane__pull-request, .workspace-pane__pull-request-checks, .workspace-pane__status";

export function holdHandleMarksWhole(grip: HTMLElement | null): (() => void) | undefined {
  if (grip === null) return undefined;
  const measure = () => {
    const isCut = (part: Element) => {
      const style = getComputedStyle(grip);
      const end =
        grip.getBoundingClientRect().right -
        (Number.parseFloat(style.paddingRight) || 0) -
        (Number.parseFloat(style.borderRightWidth) || 0);
      // Half a pixel for subpixel layout: a part that ends on the edge fits.
      return part.getBoundingClientRect().right > end + 0.5;
    };
    const state = grip.querySelector(".workspace-pane__status");
    state?.removeAttribute("data-word-folded");
    if (state && isCut(state)) state.setAttribute("data-word-folded", "");
    // Batch all geometry reads before toggling attributes so the loop never
    // triggers read/write layout thrashing across sibling header chips.
    const updates: Array<readonly [Element, boolean]> = [];
    for (const part of grip.children) {
      if (!part.matches(WHOLE_PARTS) && part.querySelector(WHOLE_PARTS) === null) continue;
      const cut = isCut(part);
      if (part.hasAttribute("data-handle-cut") !== cut) {
        updates.push([part, cut]);
      }
    }
    // Only a clipped breadcrumb needs a tab stop for its full name.
    const title = grip.querySelector<HTMLElement>(".workspace-pane__title");
    if (title !== null) {
      if (title.scrollWidth > title.clientWidth) title.tabIndex = 0;
      else title.removeAttribute("tabindex");
    }
    for (const [part, cut] of updates) {
      part.toggleAttribute("data-handle-cut", cut);
    }
  };
  measure();
  if (typeof ResizeObserver === "undefined") return undefined;
  // The handle keeps its box when a part mounts after it or the title before
  // a part changes, so its own size alone left a stale cut. Each child is
  // observed too, and a change to the children re-observes them. Hiding a
  // part changes only an attribute and its visibility, neither of which is
  // observed, so a measurement never sets off another.
  const resized = new ResizeObserver(measure);
  const observeChildren = () => {
    resized.disconnect();
    resized.observe(grip);
    for (const child of grip.children) resized.observe(child);
  };
  observeChildren();
  const changed =
    typeof MutationObserver === "undefined"
      ? undefined
      : new MutationObserver(() => {
          observeChildren();
          measure();
        });
  changed?.observe(grip, { childList: true, subtree: true, characterData: true });
  return () => {
    changed?.disconnect();
    resized.disconnect();
  };
}

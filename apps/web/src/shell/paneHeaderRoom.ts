/**
 * What a pane header's two folds read from it. The Project actions and the
 * Project's name both give way when the header runs out of room and return
 * when it has room again, so they share one reading of "out of room" and one
 * margin that keeps a returning part from squeezing the header again at once.
 */

/**
 * Room a folded part needs beyond its own width before it comes back. Without
 * a margin a part that fits to the pixel returns, the header is squeezed by a
 * sub-pixel, and it folds again in a loop.
 */
export const RETURN_MARGIN = 8;

/** Less of the Project's name than this says nothing: a letter and its ellipsis. */
const LEAST_NAME = 24;

/**
 * Whether the title is cut off or the lead's content overflows it. A short title
 * keeps its width, so there it is the handle that would cut it, or the Project
 * before it that gives way until only a sliver of its mark is drawn.
 */
export function headerIsSqueezed(lead: HTMLElement): boolean {
  const name = lead.querySelector(".workspace-pane__context-name");
  if (name !== null && name.clientWidth < LEAST_NAME && name.scrollWidth > name.clientWidth)
    return true;
  return [
    lead.querySelector(".workspace-pane__title"),
    lead.querySelector(".workspace-pane__grip"),
    lead,
  ].some((part) => part !== null && part.scrollWidth > part.clientWidth);
}

/** The room the header leaves free between its controls and its tools. */
export function headerSpareRoom(lead: HTMLElement): number {
  const space = lead.querySelector(".workspace-pane__window-drag-space");
  if (space === null) return 0;
  return space.clientWidth - (Number.parseFloat(getComputedStyle(space).minWidth) || 0);
}

/**
 * How much wider the handle may get before the free run the header keeps
 * (`--pane-free-run`, styles.css) stops it. Without a stylesheet nothing does.
 */
export function handleSpareRoom(lead: HTMLElement): number {
  const grip = lead.querySelector<HTMLElement>(".workspace-pane__grip");
  const run = Number.parseFloat(getComputedStyle(lead).getPropertyValue("--pane-free-run"));
  if (grip === null || !Number.isFinite(run)) return Number.POSITIVE_INFINITY;
  const width = lead.clientWidth;
  return Math.max(width * 0.8, width - run) - grip.offsetWidth;
}

/** The elements whose size changes when something in the header gains or frees room. */
export function headerRoomWatchers(lead: HTMLElement): ReadonlyArray<Element> {
  return [
    lead,
    ...lead.querySelectorAll(
      ".workspace-pane__title, .workspace-pane__context-name, .workspace-pane__actions, .workspace-pane__window-drag-space",
    ),
  ];
}

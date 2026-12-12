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

/** Whether the title is cut off or the lead's content overflows it. */
export function headerIsSqueezed(lead: HTMLElement): boolean {
  const title = lead.querySelector(".workspace-pane__title");
  return (
    (title !== null && title.scrollWidth > title.clientWidth) || lead.scrollWidth > lead.clientWidth
  );
}

/**
 * Whether the title is cut under the floor its stylesheet gives it. The floor
 * is the smaller of six characters and the handle's own room, so the title goes
 * under six characters only where the handle is squeezed narrower than that,
 * with nothing crossing the pane's edge. A browser reports the six characters
 * resolved to pixels, first in the `min()`.
 */
export function titleIsUnderItsFloor(lead: HTMLElement): boolean {
  const title = lead.querySelector(".workspace-pane__title");
  if (title === null || title.scrollWidth <= title.clientWidth) return false;
  const floor = /([\d.]+)px/.exec(getComputedStyle(title).minWidth)?.[1];
  return floor !== undefined && title.clientWidth < Number.parseFloat(floor) - 0.5;
}

/** The room the header leaves free between its controls and its tools. */
export function headerSpareRoom(lead: HTMLElement): number {
  const space = lead.querySelector(".workspace-pane__window-drag-space");
  if (space === null) return 0;
  return space.clientWidth - (Number.parseFloat(getComputedStyle(space).minWidth) || 0);
}

/** The elements whose size changes when something in the header gains or frees room. */
export function headerRoomWatchers(lead: HTMLElement): ReadonlyArray<Element> {
  return [
    lead,
    ...lead.querySelectorAll(
      ".workspace-pane__title, .workspace-pane__actions, .workspace-pane__window-drag-space",
    ),
  ];
}

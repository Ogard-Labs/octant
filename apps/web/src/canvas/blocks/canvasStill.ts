import { createContext, useContext } from "react";

/**
 * Whether a block is drawn as a still picture of itself: a deck's typed
 * slide, in the document's thumbnails, in Present, in the presenter's next
 * slide, and on the audience display. A still block draws what it shows and
 * none of the controls that change or open it: no filter, grouping, sorting,
 * columns, zoom, view switch, legend toggle, or disclosed data, and no mark,
 * figure, or region that takes focus. Scaled to a thumbnail a control's
 * padding falls below a pixel, and on a slide it is a control nobody uses.
 */
export const CanvasStillContext = createContext(false);

export function useCanvasStill(): boolean {
  return useContext(CanvasStillContext);
}

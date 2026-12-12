import { createContext } from "react";

/**
 * The end of a focused draft pane's header, where the draft's Environment
 * button stands as a thread's does. The pane only offers the place; the draft
 * draws the button and its card, since it alone knows where the thread will
 * start. Null where a draft is drawn with no pane around it, which keeps the
 * button at the draft's own top corner.
 */
export const DraftHeaderToolsContext = createContext<HTMLElement | null>(null);

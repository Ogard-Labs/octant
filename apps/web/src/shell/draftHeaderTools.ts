import { createContext } from "react";

/**
 * The end of a focused draft pane's header, where the draft's Environment
 * button stands as a thread's does. The pane only offers the place; the draft
 * draws the button and its card, since it alone knows where the thread will
 * start. Null where a draft is drawn with no pane around it, which keeps the
 * button at the draft's own top corner.
 */
export const DraftHeaderToolsContext = createContext<HTMLElement | null>(null);

/**
 * A place in a Chat thread pane's header for the thread's own menu, standing
 * just before the panel toggles. The pane only offers the place; the thread
 * draws its menu there, since it alone knows its actions. Undefined where a
 * thread is drawn with no pane header around it (a side chat in the dock, the
 * paired web client), which keeps the menu on the thread's own row; null while
 * the header's place has not mounted yet. The menu had a row of its own under
 * the header, 36px of every Chat thread held for one button.
 */
export const ThreadHeaderActionsContext = createContext<HTMLElement | null | undefined>(undefined);

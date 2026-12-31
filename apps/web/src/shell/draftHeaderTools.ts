import type { ThreadRoute } from "@octant/contracts/thread-route";
import { createContext } from "react";
import type { ThreadRestRow, ThreadRestRowActions } from "../app/threadRestRowActions";

/**
 * The end of a focused draft pane's header, where the draft's Environment
 * button stands as a thread's does. The pane only offers the place; the draft
 * draws the button and its card, since it alone knows where the thread will
 * start. Null where a draft is drawn with no pane around it, which keeps the
 * button at the draft's own top corner.
 */
export const DraftHeaderToolsContext = createContext<HTMLElement | null>(null);

/**
 * A place in a text thread pane's header for the thread's own menu, standing
 * just before the panel toggles. The pane only offers the place; the thread
 * draws its menu there, since it alone knows its actions. Undefined where a
 * thread is drawn with no pane header around it (a side chat in the dock, the
 * paired web client), which keeps the menu on the thread's own row; null while
 * the header's place has not mounted yet. The menu had a row of its own under
 * the header, 36px of every text thread held for one button.
 */
export const ThreadHeaderActionsContext = createContext<HTMLElement | null | undefined>(undefined);

/** The two places a Project page's pane header offers it; null until they are drawn. */
export interface ProjectPageHeader {
  /** After the Project's name and the switch between its views. */
  readonly tabs: HTMLElement | null;
  /** At the header's end, before the panel toggles. */
  readonly actions: HTMLElement | null;
}

/**
 * Where a Project's own page draws its tabs and its actions: the header of its
 * pane, which names the Project, so the page needs no title row of its own.
 * Undefined where no header names the page (its pane holds tabs, or it stands
 * alone), and the page then draws a bar itself.
 */
export const ProjectPageHeaderContext = createContext<ProjectPageHeader | undefined>(undefined);

/** What a thread's own header menu needs to offer the row's Pin, Settle, Snooze and Archive. */
export interface ThreadRestMenu {
  readonly actions: Readonly<Record<ThreadRoute, ThreadRestRowActions>>;
  /** The thread's row in this window's lists; undefined where it has none, such as a side chat. */
  readonly row: (mode: ThreadRoute, threadId: string) => ThreadRestRow | undefined;
}

/** Provided where this window's own threads are drawn; absent in the paired web client. */
export const ThreadRestMenuContext = createContext<ThreadRestMenu | undefined>(undefined);

import { createContext } from "react";

/**
 * The element a sidebar keeps for what a list says over its rows (its saved
 * Project views, or that it shows archived Projects), or `null` for a list
 * drawn outside a sidebar. Carried by context rather than found in the page,
 * because the sidebar moves the slot: under the destination rows when the rail
 * is folded into it, so it stands over the threads it is about, and in its
 * head beside a rail.
 */
export const SidebarScopeSlotContext = createContext<Element | null>(null);

/** The element a sidebar keeps at the end of its search row for the list's one menu. */
export const SidebarListMenuSlotContext = createContext<Element | null>(null);

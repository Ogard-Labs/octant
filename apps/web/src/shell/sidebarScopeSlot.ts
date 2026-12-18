import { createContext } from "react";

/**
 * The element a sidebar keeps for its list's own header (the view, filter and
 * new-thread controls), or `null` for a list drawn outside a sidebar. Carried
 * by context rather than found in the page, because the sidebar moves the
 * slot: under the destination rows when the rail is folded into it, so the
 * header stands over the threads it names, and in its head beside a rail.
 */
export const SidebarScopeSlotContext = createContext<Element | null>(null);

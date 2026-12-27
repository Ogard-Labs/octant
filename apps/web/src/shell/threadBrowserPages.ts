import type { ThreadBrowserPage } from "../threadActivity/ThreadActivityPictureInPicture";
import { browserPageOf, type ThreadUtilityDockStates } from "./rightUtilityDockSelection";

/** The pages of each thread's Browser in the side panel, by the panel's key for the thread. */
export type ThreadBrowserPages = ReadonlyMap<string, ReadonlyArray<ThreadBrowserPage>>;

/**
 * What the picture-in-picture cards need of every thread's side panel: the
 * Browser's pages in the order of its page row, each with the context its page
 * lives in. A thread is listed only when one of its pages has a context of its
 * own: the thread's own tab alone is the thread's session, which its pane
 * already reads, and a tab still waiting for an address has nothing to show.
 * Among several, the page the panel showed last is marked as `viewed`.
 * The thread whose panel is on screen, named by `shown`, is left out: its pages
 * are in view or a press away there.
 *
 * `previous` is handed back when no page changed, so choosing another tab or
 * dragging a split re-renders no thread pane.
 */
export function threadBrowserPagesOf(
  states: ThreadUtilityDockStates,
  shown?: string,
  previous?: ThreadBrowserPages,
): ThreadBrowserPages {
  const next = new Map<string, ReadonlyArray<ThreadBrowserPage>>();
  for (const [key, state] of states) {
    if (key === shown) continue;
    const viewed = browserPageOf(state);
    const browsers = state.tabs.filter((tab) => tab.surface === "browser");
    const pages = browsers.map(
      (tab): ThreadBrowserPage => ({
        tabId: tab.id,
        contextId: tab.browserContextId,
        ...(browsers.length > 1 && tab.id === viewed ? { viewed: true } : {}),
      }),
    );
    if (pages.some((page) => page.contextId !== undefined)) next.set(key, pages);
  }
  return previous !== undefined && JSON.stringify([...previous]) === JSON.stringify([...next])
    ? previous
    : next;
}

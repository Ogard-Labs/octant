import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  decodeBrowserContextId,
  decodeThreadBoardPullRequestIdentity,
  decodeWorkspaceTabId,
} from "@octant/contracts";
import { pullRequestRef } from "../checkout/projectPullRequestKey";
import type { PullRequestIdentity } from "../checkout/PullRequestActionsMenu";
import {
  RIGHT_UTILITY_DOCK_SURFACES,
  type RightUtilityDockSurfaceId,
} from "./rightUtilityDockModel";

export type ThreadUtilityDockKey = `${ThreadRoute}:${string}`;

export interface ThreadUtilityDockTab {
  /**
   * A window-local presentation identity. Singleton tools use their surface id;
   * repeatable Browser and Terminal tools use a UUID so their process/context
   * state cannot collapse into the first tab.
   */
  readonly id: string;
  readonly surface: RightUtilityDockSurfaceId;
  readonly browserContextId?: string;
  readonly pullRequest?: PullRequestIdentity;
  readonly pullRequestTitle?: string;
}

/**
 * The side panel split in two: one tab on each side. `start` stands on the
 * panel's leading side and `share` is its fraction of the width. The tab in
 * front is always one of the two, so the bar's selected tab is always on screen.
 */
export interface DockSplit {
  readonly start: string;
  readonly end: string;
  readonly share: number;
}

/**
 * One thread's side panel: its open tools as tabs, in the bar's order, and the
 * tab in front. Every open tool is a tab of its own, each Terminal too; the
 * Browser is one bar tab whose pages stand together in `tabs` and are chosen in
 * the row under its address bar, so nothing open is ever out of the panel.
 */
export interface ThreadUtilityDockState {
  readonly tabs: ReadonlyArray<ThreadUtilityDockTab>;
  /** The tab in front. Absent only while no tab is open. */
  readonly active?: string;
  /** Two tabs side by side; absent, the panel shows the tab in front alone. */
  readonly split?: DockSplit;
  /**
   * Two of the Browser's own pages side by side, under one toolbar. It is the
   * Browser's, not the panel's: while another tool is in front, or the Browser
   * is one side of the panel's own split, the pair waits, and it is shown
   * again when the Browser has the panel to itself.
   */
  readonly pagePair?: DockSplit;
  /**
   * The Browser page that comes back when the Browser returns to the front.
   * Kept only while it says something the rest of the state does not: with a
   * page in front or on a side that page is the one, and by default it is the
   * last page. Read it through `browserPageOf`.
   */
  readonly browserPage?: string;
}

/** The smallest fraction of the width either side of a split keeps. */
export const MIN_DOCK_SPLIT_SHARE = 0.15;

export type ThreadUtilityDockStates = ReadonlyMap<ThreadUtilityDockKey, ThreadUtilityDockState>;

const EMPTY_DOCK_STATE: ThreadUtilityDockState = { tabs: [] };

export function threadUtilityDockKey(mode: ThreadRoute, threadId: string): ThreadUtilityDockKey {
  return `${mode}:${threadId}`;
}

export function threadUtilityDockState(
  states: ThreadUtilityDockStates,
  key: ThreadUtilityDockKey,
): ThreadUtilityDockState {
  return states.get(key) ?? EMPTY_DOCK_STATE;
}

export function openThreadUtilityTab(
  states: ThreadUtilityDockStates,
  key: ThreadUtilityDockKey,
  surface: RightUtilityDockSurfaceId,
): ThreadUtilityDockStates {
  const current = threadUtilityDockState(states, key);
  return replace(states, key, openUtilityTabState(current, surface));
}

export function pullRequestUtilityTabId(identity: PullRequestIdentity): string {
  return `pull-request:${String(identity.projectId)}:${pullRequestRef(identity).toLowerCase()}`;
}

export function openPullRequestUtilityTabState(
  state: ThreadUtilityDockState,
  pullRequest: PullRequestIdentity,
  title?: string,
): ThreadUtilityDockState {
  const id = pullRequestUtilityTabId(pullRequest);
  const existing = state.tabs.find((tab) => tab.id === id);
  if (existing !== undefined) {
    if (title !== undefined && existing.pullRequestTitle !== title) {
      const tabs = state.tabs.map((tab) =>
        tab.id === id ? { ...tab, pullRequestTitle: title } : tab,
      );
      return focusTab({ ...state, tabs }, id);
    }
    return focusTab(state, id);
  }
  const tab: ThreadUtilityDockTab = {
    id,
    surface: "pull-request",
    pullRequest,
    ...(title === undefined ? {} : { pullRequestTitle: title }),
  };
  return focusTab({ ...state, tabs: [...state.tabs, tab] }, id);
}

export function openThreadPullRequestUtilityTab(
  states: ThreadUtilityDockStates,
  key: ThreadUtilityDockKey,
  pullRequest: PullRequestIdentity,
  title?: string,
): ThreadUtilityDockStates {
  const current = threadUtilityDockState(states, key);
  return replace(states, key, openPullRequestUtilityTabState(current, pullRequest, title));
}

export function addThreadUtilityTab(
  states: ThreadUtilityDockStates,
  key: ThreadUtilityDockKey,
  surface: RightUtilityDockSurfaceId,
  instanceId: string,
  browserContextId?: string,
): ThreadUtilityDockStates {
  const current = threadUtilityDockState(states, key);
  return replace(states, key, addUtilityTabState(current, surface, instanceId, browserContextId));
}

export function selectThreadUtilityTab(
  states: ThreadUtilityDockStates,
  key: ThreadUtilityDockKey,
  tabId: string,
): ThreadUtilityDockStates {
  const current = threadUtilityDockState(states, key);
  const next = selectUtilityTabState(current, tabId);
  return next === current ? states : replace(states, key, next);
}

export function closeThreadUtilityTab(
  states: ThreadUtilityDockStates,
  key: ThreadUtilityDockKey,
  tabId: string,
): ThreadUtilityDockStates {
  const current = threadUtilityDockState(states, key);
  const nextState = closeUtilityTabState(current, tabId);
  if (nextState === current) return states;
  if (nextState.tabs.length === 0) {
    const next = new Map(states);
    next.delete(key);
    return next;
  }
  return replace(states, key, nextState);
}

export function updateThreadUtilityTabBrowserContext(
  states: ThreadUtilityDockStates,
  key: ThreadUtilityDockKey,
  tabId: string,
  browserContextId: string,
): ThreadUtilityDockStates {
  const current = threadUtilityDockState(states, key);
  const next = updateUtilityTabBrowserContext(current, tabId, browserContextId);
  return next === current ? states : replace(states, key, next);
}

export function openUtilityTabState(
  state: ThreadUtilityDockState,
  surface: RightUtilityDockSurfaceId,
): ThreadUtilityDockState {
  if (surface === "pull-request") return state;
  // Repeatable surfaces keep every instance, so "open" names the singleton
  // identity rather than whichever instance happens to be first: an agent
  // session announced for the thread must land on the shared Browser tab,
  // not on a dedicated context a link open created.
  const existing = state.tabs.find((tab) => tab.id === surface);
  if (existing !== undefined) return focusTab(state, existing.id);
  const tab = singletonUtilityTab(surface);
  return focusTab({ ...state, tabs: insertTab(state.tabs, tab) }, tab.id);
}

export function addUtilityTabState(
  state: ThreadUtilityDockState,
  surface: RightUtilityDockSurfaceId,
  instanceId: string,
  browserContextId?: string,
): ThreadUtilityDockState {
  if (surface !== "browser" && surface !== "terminal") {
    return openUtilityTabState(state, surface);
  }
  const tab: ThreadUtilityDockTab = {
    id: instanceId,
    surface,
    ...(surface === "browser" && browserContextId !== undefined ? { browserContextId } : {}),
  };
  return focusTab(
    {
      ...state,
      tabs: insertTab(
        state.tabs.filter((candidate) => candidate.id !== instanceId),
        tab,
      ),
    },
    tab.id,
  );
}

export function selectUtilityTabState(
  state: ThreadUtilityDockState,
  tabId: string,
): ThreadUtilityDockState {
  return focusTab(state, tabId);
}

/**
 * Closes one tab. The tab in front gives way to the tab that takes its place in
 * the bar, else the one before it; a closed side of a split takes its nearest
 * neighbour that is not on the other side, and with none the other side is
 * shown alone.
 */
export function closeUtilityTabState(
  state: ThreadUtilityDockState,
  tabId: string,
): ThreadUtilityDockState {
  const index = state.tabs.findIndex((tab) => tab.id === tabId);
  const closed = state.tabs[index];
  if (closed === undefined) return state;
  const tabs = state.tabs.filter((candidate) => candidate.id !== tabId);
  const split = state.split;
  if (split !== undefined && (split.start === tabId || split.end === tabId)) {
    const other = split.start === tabId ? split.end : split.start;
    const otherIsPage = tabs.some((tab) => tab.id === other && isBrowserPage(tab));
    const fits = (tab: ThreadUtilityDockTab) =>
      tab.id !== other && tab.surface !== "environment" && !(otherIsPage && isBrowserPage(tab));
    // A closed Browser page keeps the Browser on its side while any page
    // remains, ahead of whichever tool sits nearest.
    const pages = tabs.filter(isBrowserPage);
    const remembered = pages.find((tab) => tab.id === state.browserPage);
    const sibling = isBrowserPage(closed)
      ? (remembered ??
        tabs.slice(index).find(isBrowserPage) ??
        tabs.slice(0, index).findLast(isBrowserPage))
      : undefined;
    const nearest = sibling ?? tabs.slice(index).find(fits) ?? tabs.slice(0, index).findLast(fits);
    const pair = state.pagePair === undefined ? {} : { pagePair: state.pagePair };
    if (nearest === undefined) return settle({ tabs, active: other, ...pair });
    // The Browser's one tab stands for the page that was in front, not for
    // whichever page happens to sit nearest.
    const replacementId = isBrowserPage(nearest)
      ? (browserPageOf({
          tabs,
          ...(state.browserPage === undefined ? {} : { browserPage: state.browserPage }),
        }) ?? nearest.id)
      : nearest.id;
    return settle({
      tabs,
      ...pair,
      active: state.active === tabId ? replacementId : (state.active ?? replacementId),
      split:
        split.start === tabId
          ? { ...split, start: replacementId }
          : { ...split, end: replacementId },
    });
  }
  if (state.active !== tabId) return settle({ ...state, tabs });
  // A Browser page that closes in front gives way to the page shown beside it,
  // else to its neighbour in the row, so the person stays in the Browser while
  // it has pages.
  const pair = state.pagePair;
  const beside = pair?.start === tabId ? pair.end : pair?.end === tabId ? pair.start : undefined;
  const sibling = [tabs.find((tab) => tab.id === beside), tabs[index], tabs[index - 1]].find(
    (tab) => tab !== undefined && isBrowserPage(tab) && isBrowserPage(closed),
  );
  const next = (sibling ?? tabs[Math.min(index, tabs.length - 1)])?.id;
  return settle({
    tabs,
    ...(next === undefined ? {} : { active: next }),
    ...(pair === undefined ? {} : { pagePair: pair }),
    ...(state.browserPage === undefined ? {} : { browserPage: state.browserPage }),
  });
}

/**
 * Removes tools presented in another shell region while preserving the
 * remaining region's order and selected tool. A tool can only be rendered in
 * one region at a time, so callers use this when the bottom panel is open.
 */
export function removeUtilityTabs(
  state: ThreadUtilityDockState,
  surfaces: ReadonlySet<RightUtilityDockSurfaceId>,
): ThreadUtilityDockState {
  const tabs = state.tabs.filter((tab) => !surfaces.has(tab.surface));
  if (tabs.length === state.tabs.length) return state;
  return settle({ ...state, tabs });
}

export function retainAvailableUtilityTabs(
  state: ThreadUtilityDockState,
  available: ReadonlySet<RightUtilityDockSurfaceId>,
): ThreadUtilityDockState {
  const tabs = state.tabs.filter((tab) => available.has(tab.surface));
  if (tabs.length === state.tabs.length) {
    if (state.active === undefined || tabs.some((tab) => tab.id === state.active)) return state;
  }
  return settle({ ...state, tabs });
}

/**
 * The Browser's pair while it is on screen: the Browser has the panel to itself
 * and one of the two pages is in front.
 */
export function shownPagePair(state: ThreadUtilityDockState): DockSplit | undefined {
  const pair = state.pagePair;
  if (pair === undefined || state.split !== undefined) return undefined;
  return state.active === pair.start || state.active === pair.end ? pair : undefined;
}

/**
 * The tabs the panel's body shows: both sides of a split, both pages of the
 * Browser's pair, else the tab in front.
 */
export function shownUtilityTabIds(state: ThreadUtilityDockState): ReadonlyArray<string> {
  const two = state.split ?? shownPagePair(state);
  if (two !== undefined) return [two.start, two.end];
  return state.active === undefined || !state.tabs.some((tab) => tab.id === state.active)
    ? []
    : [state.active];
}

/** Takes a tab to another place in the bar; what is in front stays in front. */
export function moveUtilityTab(
  state: ThreadUtilityDockState,
  tabId: string,
  toIndex: number,
): ThreadUtilityDockState {
  const from = state.tabs.findIndex((tab) => tab.id === tabId);
  const tab = state.tabs[from];
  if (tab === undefined) return state;
  const rest = state.tabs.filter((candidate) => candidate.id !== tabId);
  const to = Math.max(0, Math.min(Math.trunc(toIndex), rest.length));
  if (to === from) return state;
  return { ...state, tabs: [...rest.slice(0, to), tab, ...rest.slice(to)] };
}

/**
 * Takes a bar entry next to another one, before or after it. The Browser is
 * one entry whatever its pages: naming any page moves all of them, as one
 * block, and what is in front stays in front.
 */
export function moveBarEntry(
  state: ThreadUtilityDockState,
  entryId: string,
  neighbourId: string,
  after: boolean,
): ThreadUtilityDockState {
  const block = (id: string): ReadonlyArray<ThreadUtilityDockTab> => {
    const tab = state.tabs.find((candidate) => candidate.id === id);
    if (tab === undefined) return [];
    return isBrowserPage(tab) ? state.tabs.filter(isBrowserPage) : [tab];
  };
  const moving = block(entryId);
  const beside = block(neighbourId);
  const anchor = beside[0];
  if (moving.length === 0 || anchor === undefined) return state;
  if (moving.some((tab) => beside.includes(tab))) return state;
  const rest = state.tabs.filter((tab) => !moving.includes(tab));
  const first = rest.indexOf(anchor);
  const at = after ? first + beside.length : first;
  const tabs = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
  return tabs.every((tab, index) => tab === state.tabs[index]) ? state : { ...state, tabs };
}

/**
 * Splits the panel in two and shows a tab on the side not in front, which then
 * comes to the front. Unsplit, the tab in front keeps the leading side; a tab
 * that was itself in front goes to the other side and the tab before it takes
 * its place. A panel with one tool tab has nothing to show beside it, and
 * Environment, a card over the thread, never stands on a side. The Browser is
 * one tool whatever its pages, so this never puts a page beside another page:
 * `showPagesSideBySide` does that, inside the Browser.
 */
export function showUtilityTabBeside(
  state: ThreadUtilityDockState,
  tabId: string,
): ThreadUtilityDockState {
  const tab = state.tabs.find((candidate) => candidate.id === tabId);
  if (tab === undefined || tab.surface === "environment") return state;
  const split = state.split;
  if (split !== undefined) {
    if (split.start === tabId || split.end === tabId) return focusTab(state, tabId);
    const sideHoldsPage = state.tabs.some(
      (candidate) =>
        (candidate.id === split.start || candidate.id === split.end) && isBrowserPage(candidate),
    );
    if (isBrowserPage(tab) && sideHoldsPage) return state;
    return carryBrowserPage(state, {
      active: tabId,
      split: state.active === split.start ? { ...split, end: tabId } : { ...split, start: tabId },
    });
  }
  const isTool = (candidate: ThreadUtilityDockTab | undefined) =>
    candidate !== undefined &&
    candidate.id !== tabId &&
    candidate.surface !== "environment" &&
    !(isBrowserPage(tab) && isBrowserPage(candidate));
  const index = state.tabs.indexOf(tab);
  const front = state.tabs.find((candidate) => candidate.id === state.active);
  const start = isTool(front)
    ? front
    : (state.tabs.slice(0, index).findLast(isTool) ?? state.tabs.slice(index).find(isTool));
  if (start === undefined) return state;
  return carryBrowserPage(state, {
    active: tabId,
    split: { start: start.id, end: tabId, share: 0.5 },
  });
}

/** Shows one tab alone again; every tab stays open. */
export function showUtilityTabAlone(
  state: ThreadUtilityDockState,
  tabId: string,
): ThreadUtilityDockState {
  if (!state.tabs.some((tab) => tab.id === tabId)) return state;
  if (state.split === undefined && state.active === tabId) return state;
  const page = browserPageOf(state);
  return withBrowserPage({
    tabs: state.tabs,
    active: tabId,
    ...(state.pagePair === undefined ? {} : { pagePair: state.pagePair }),
    ...(page === undefined ? {} : { browserPage: page }),
  });
}

/**
 * Shows the Browser's page in front beside another of its pages. The two keep
 * the row's order, and the page in front stays in front. Refused while the
 * Browser is itself a side of the panel's split, which holds two tools at most.
 */
export function showPagesSideBySide(
  state: ThreadUtilityDockState,
  pageId: string,
): ThreadUtilityDockState {
  if (state.split !== undefined || pageId === state.active) return state;
  const [start, end] = state.tabs.filter(
    (tab) => isBrowserPage(tab) && (tab.id === state.active || tab.id === pageId),
  );
  if (start === undefined || end === undefined) return state;
  return { ...state, pagePair: { start: start.id, end: end.id, share: 0.5 } };
}

/** Shows the page in front alone again; both pages stay open. */
export function showPageAlone(state: ThreadUtilityDockState): ThreadUtilityDockState {
  if (state.pagePair === undefined) return state;
  const { pagePair: _ended, ...rest } = state;
  return withBrowserPage(rest);
}

/**
 * Moves the line between what stands side by side, the split's two tools or
 * the Browser's two pages; each keeps its floor.
 */
export function resizeUtilityTabSplit(
  state: ThreadUtilityDockState,
  share: number,
): ThreadUtilityDockState {
  if (!Number.isFinite(share)) return state;
  const next = clampShare(share);
  const { split } = state;
  if (split !== undefined) {
    return next === split.share ? state : { ...state, split: { ...split, share: next } };
  }
  const pagePair = shownPagePair(state);
  return pagePair === undefined || next === pagePair.share
    ? state
    : { ...state, pagePair: { ...pagePair, share: next } };
}

/**
 * Applies a change to the tabs the person can see and keeps the stored ones. A
 * tool the bottom panel holds is dropped from the displayed panel, and the
 * change must not lose it: its tab stays where it was.
 */
export function changeDisplayedUtilityState(
  stored: ThreadUtilityDockState,
  displayed: ThreadUtilityDockState,
  change: (state: ThreadUtilityDockState) => ThreadUtilityDockState,
): ThreadUtilityDockState {
  const next = change(displayed);
  if (next === displayed) return stored;
  const kept = new Set(next.tabs.map((tab) => tab.id));
  const gone = new Set(displayed.tabs.filter((tab) => !kept.has(tab.id)).map((tab) => tab.id));
  const known = new Set(stored.tabs.map((tab) => tab.id));
  const shown = new Set(displayed.tabs.map((tab) => tab.id));
  // The displayed order decides where the displayed tabs stand; a tab only the
  // stored state has keeps its place among them.
  const ordered = next.tabs.filter((tab) => shown.has(tab.id) || !known.has(tab.id));
  const tabs: ThreadUtilityDockTab[] = [];
  let cursor = 0;
  for (const tab of stored.tabs) {
    if (gone.has(tab.id)) continue;
    if (shown.has(tab.id)) {
      const placed = ordered[cursor];
      if (placed !== undefined) tabs.push(placed);
      cursor += 1;
    } else {
      tabs.push(tab);
    }
  }
  tabs.push(...ordered.slice(cursor));
  return {
    tabs,
    ...(next.active === undefined ? {} : { active: next.active }),
    ...(next.split === undefined ? {} : { split: next.split }),
    ...(next.pagePair === undefined ? {} : { pagePair: next.pagePair }),
    ...(next.browserPage === undefined ? {} : { browserPage: next.browserPage }),
  };
}

/**
 * One tool and one page, as the bottom panel and a narrow window's sheet show
 * them: neither a split nor a pair of pages belongs there.
 */
export function withoutSplit(state: ThreadUtilityDockState): ThreadUtilityDockState {
  if (state.split === undefined && state.pagePair === undefined) return state;
  return withBrowserPage({
    tabs: state.tabs,
    ...(state.active === undefined ? {} : { active: state.active }),
    ...(state.browserPage === undefined ? {} : { browserPage: state.browserPage }),
  });
}

/**
 * Whether every Browser session an offer announces is already a page of this
 * panel's Browser: each one is the context some Browser tab is bound to. A page
 * the person opens from a Browser tab is announced like an agent's session,
 * about two seconds later, and opening the thread's shared Browser tab for it
 * left an empty "New tab" beside the page it had just been used to open.
 */
export function announcedBrowserSessionsHeld(
  state: ThreadUtilityDockState,
  sessionIds: ReadonlyArray<string> | undefined,
): boolean {
  if (sessionIds === undefined || sessionIds.length === 0) return false;
  const bound = new Set(
    state.tabs.flatMap((tab) =>
      tab.surface === "browser" && tab.browserContextId !== undefined ? [tab.browserContextId] : [],
    ),
  );
  return sessionIds.every((id) => bound.has(id));
}

export function updateUtilityTabBrowserContext(
  state: ThreadUtilityDockState,
  tabId: string,
  browserContextId: string,
): ThreadUtilityDockState {
  let changed = false;
  const tabs = state.tabs.map((tab) => {
    if (
      tab.id !== tabId ||
      tab.surface !== "browser" ||
      tab.browserContextId === browserContextId
    ) {
      return tab;
    }
    changed = true;
    return { ...tab, browserContextId };
  });
  return changed ? { ...state, tabs } : state;
}

/**
 * Brings a tab to the front. Split, a tab on either side comes to the front
 * where it stands, and any other tab takes the place of the side in front.
 * Environment never stands on a side: choosing it (the narrow window's sheet
 * shows it as a tab) shows it alone.
 */
function focusTab(state: ThreadUtilityDockState, tabId: string): ThreadUtilityDockState {
  const tab = state.tabs.find((candidate) => candidate.id === tabId);
  if (tab === undefined) return state;
  const split = state.split;
  if (split === undefined) {
    if (state.active === tabId) return state;
    const pagePair = isBrowserPage(tab) ? pairWith(state, tabId) : state.pagePair;
    return carryBrowserPage(state, {
      active: tabId,
      ...(pagePair === undefined ? {} : { pagePair }),
    });
  }
  if (split.start === tabId || split.end === tabId) {
    return state.active === tabId ? state : carryBrowserPage(state, { active: tabId });
  }
  if (tab.surface === "environment") {
    const page = browserPageOf(state);
    return withBrowserPage({
      tabs: state.tabs,
      active: tabId,
      ...(state.pagePair === undefined ? {} : { pagePair: state.pagePair }),
      ...(page === undefined ? {} : { browserPage: page }),
    });
  }
  // The Browser holds one side with one page at a time: choosing another page
  // takes that page's place, wherever the front is.
  const pageSide = isBrowserPage(tab)
    ? state.tabs.find(
        (candidate) =>
          isBrowserPage(candidate) && (candidate.id === split.start || candidate.id === split.end),
      )
    : undefined;
  const replaced = pageSide === undefined ? state.active : pageSide.id;
  const pagePair = isBrowserPage(tab) ? pairWith(state, tabId) : state.pagePair;
  return carryBrowserPage(state, {
    active: tabId,
    ...(pagePair === undefined ? {} : { pagePair }),
    split: replaced === split.start ? { ...split, start: tabId } : { ...split, end: tabId },
  });
}

/**
 * The Browser's pair with a page in it: a page already there stays where it
 * stands, and any other page takes the place of the one in front, or of the
 * one the Browser would come back to.
 */
function pairWith(state: ThreadUtilityDockState, tabId: string): DockSplit | undefined {
  const pair = state.pagePair;
  if (pair === undefined || pair.start === tabId || pair.end === tabId) return pair;
  return browserPageOf(state) === pair.start ? { ...pair, start: tabId } : { ...pair, end: tabId };
}

/**
 * A change of front that remembers which page the Browser had, so leaving the
 * Browser and coming back finds the same page.
 */
function carryBrowserPage(
  state: ThreadUtilityDockState,
  change: Pick<ThreadUtilityDockState, "active" | "split" | "pagePair">,
): ThreadUtilityDockState {
  const page = browserPageOf(state);
  return withBrowserPage({
    ...state,
    ...change,
    ...(page === undefined ? {} : { browserPage: page }),
  });
}

function isBrowserPage(tab: ThreadUtilityDockTab): boolean {
  return tab.surface === "browser";
}

/** Where a new tab goes: a Browser page after the last page, any other tab last. */
function insertTab(
  tabs: ReadonlyArray<ThreadUtilityDockTab>,
  tab: ThreadUtilityDockTab,
): ReadonlyArray<ThreadUtilityDockTab> {
  const last = isBrowserPage(tab) ? tabs.findLastIndex(isBrowserPage) : -1;
  return last < 0 ? [...tabs, tab] : [...tabs.slice(0, last + 1), tab, ...tabs.slice(last + 1)];
}

/** The Browser's pages standing together, at the first page's place in the bar. */
function gatherBrowserPages(
  tabs: ReadonlyArray<ThreadUtilityDockTab>,
): ReadonlyArray<ThreadUtilityDockTab> {
  const first = tabs.findIndex(isBrowserPage);
  const last = tabs.findLastIndex(isBrowserPage);
  if (first < 0 || tabs.slice(first, last + 1).every(isBrowserPage)) return tabs;
  const pages = tabs.filter(isBrowserPage);
  const before = tabs.slice(0, first);
  const after = tabs.slice(first).filter((tab) => !isBrowserPage(tab));
  return [...before, ...pages, ...after];
}

/**
 * The Browser page the Browser's one tab stands for: the page in front or on a
 * side of the split, else the one the panel remembers, else the last page.
 * Absent while no page is open.
 */
export function browserPageOf(state: ThreadUtilityDockState): string | undefined {
  const pages = state.tabs.filter(isBrowserPage);
  const shown = pages.find(
    (tab) =>
      tab.id === state.active || tab.id === state.split?.start || tab.id === state.split?.end,
  );
  if (shown !== undefined) return shown.id;
  const back = pages.find((tab) => tab.id === state.browserPage) ?? pages.at(-1);
  return back?.id;
}

/** Keeps `browserPage` only where the rest of the state does not already say it. */
function withBrowserPage(state: ThreadUtilityDockState): ThreadUtilityDockState {
  const pages = state.tabs.filter(isBrowserPage);
  const inFront = pages.some(
    (tab) =>
      tab.id === state.active || tab.id === state.split?.start || tab.id === state.split?.end,
  );
  const page = browserPageOf(state);
  const wanted = inFront || page === undefined || page === pages.at(-1)?.id ? undefined : page;
  if (state.browserPage === wanted) return state;
  const { browserPage: _said, ...rest } = state;
  return { ...rest, ...(wanted === undefined ? {} : { browserPage: wanted }) };
}

/**
 * Brings a state back to its invariants after tabs left: the tab in front is
 * an open tab whenever one is open, and a split keeps two different open tool
 * tabs with the tab in front on one of them. A split that lost a side shows
 * the side that is left, and the Browser's pair keeps two different open pages.
 */
function settle(state: ThreadUtilityDockState): ThreadUtilityDockState {
  const { split, pagePair: pair } = state;
  const tabs = gatherBrowserPages(state.tabs);
  const open = (id: string) => tabs.some((tab) => tab.id === id && tab.surface !== "environment");
  const page = (id: string) => tabs.some((tab) => tab.id === id && isBrowserPage(tab));
  let active =
    state.active !== undefined && tabs.some((tab) => tab.id === state.active)
      ? state.active
      : undefined;
  let kept: DockSplit | undefined;
  if (split !== undefined) {
    const whole =
      open(split.start) &&
      open(split.end) &&
      split.start !== split.end &&
      !(page(split.start) && page(split.end));
    if (whole && (active === undefined || active === split.start || active === split.end)) {
      kept = split;
      active ??= split.end;
    } else if (active === undefined) {
      active = open(split.start) ? split.start : open(split.end) ? split.end : undefined;
    }
  }
  active ??= tabs.at(-1)?.id;
  return withBrowserPage({
    tabs,
    ...(active === undefined ? {} : { active }),
    ...(kept === undefined ? {} : { split: kept }),
    ...(pair !== undefined && pair.start !== pair.end && page(pair.start) && page(pair.end)
      ? { pagePair: pair }
      : {}),
    ...(state.browserPage === undefined ? {} : { browserPage: state.browserPage }),
  });
}

function clampShare(share: number): number {
  return Math.min(1 - MIN_DOCK_SPLIT_SHARE, Math.max(MIN_DOCK_SPLIT_SHARE, share));
}

function singletonUtilityTab(surface: RightUtilityDockSurfaceId): ThreadUtilityDockTab {
  return { id: surface, surface };
}

function replace(
  states: ThreadUtilityDockStates,
  key: ThreadUtilityDockKey,
  state: ThreadUtilityDockState,
): ThreadUtilityDockStates {
  const next = new Map(states);
  next.set(key, state);
  return next;
}

export interface UtilityDockPresentation {
  readonly open: boolean;
  readonly threads: ThreadUtilityDockStates;
}

function utilityDockStorageKey(windowId: string): string {
  return `octant.shell.utility-dock.${windowId}.v1`;
}

function bottomPanelToolsStorageKey(windowId: string): string {
  return `octant.shell.bottom-panel-tools.${windowId}.v1`;
}

/**
 * Per-window side panel state. Authority and processes stay on the server;
 * this is only which tools this window last showed for each thread.
 */
export function readUtilityDockPresentation(
  scope: { readonly localStorage?: Storage },
  windowId: string,
  /**
   * What an unset window shows. A new window starts with the workspace as the
   * only primary region. Opening a tool or restoring an explicit prior choice
   * reveals the panel; an empty third column is not useful state.
   */
  defaultOpen = false,
): UtilityDockPresentation {
  return readDockPresentationRecord(scope, utilityDockStorageKey(windowId), true, defaultOpen);
}

/**
 * Whether this window has ever been told to show or hide the panel. `undefined`
 * means it has not, so the caller decides from the window it is actually in
 * rather than from a value frozen before the viewport was measured.
 */
export function readUtilityDockOpen(
  scope: { readonly localStorage?: Storage },
  windowId: string,
): boolean | undefined {
  try {
    const raw = scope.localStorage?.getItem(utilityDockStorageKey(windowId));
    if (raw === undefined || raw === null) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return undefined;
    return typeof parsed.open === "boolean" ? parsed.open : undefined;
  } catch {
    return undefined;
  }
}

export function writeUtilityDockPresentation(
  scope: { readonly localStorage?: Storage },
  windowId: string,
  presentation: UtilityDockPresentation,
): void {
  writeJson(scope, utilityDockStorageKey(windowId), {
    open: presentation.open === true,
    threads: encodeDockStates(presentation.threads, true),
  });
}

export function readBottomPanelToolPresentation(
  scope: { readonly localStorage?: Storage },
  windowId: string,
): ThreadUtilityDockStates {
  return readDockPresentationRecord(
    scope,
    bottomPanelToolsStorageKey(windowId),
    false,
    false,
    false,
  ).threads;
}

export function writeBottomPanelToolPresentation(
  scope: { readonly localStorage?: Storage },
  windowId: string,
  threads: ThreadUtilityDockStates,
): void {
  writeJson(scope, bottomPanelToolsStorageKey(windowId), {
    threads: encodeDockStates(threads, false),
  });
}

function readDockPresentationRecord(
  scope: { readonly localStorage?: Storage },
  storageKey: string,
  readOpen: boolean,
  defaultOpen = false,
  sidePanel = true,
): UtilityDockPresentation {
  // A window that has never been told otherwise follows the caller's default.
  // The panel and bottom panel both start closed; a tool selection or an
  // explicit restored preference is what earns another workspace region.
  const unset = { open: readOpen && defaultOpen, threads: new Map() };
  try {
    const raw = scope.localStorage?.getItem(storageKey);
    if (raw === undefined || raw === null) return unset;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return unset;
    return {
      open: readOpen && (typeof parsed.open === "boolean" ? parsed.open : defaultOpen),
      threads: decodeDockStates(parsed.threads, sidePanel),
    };
  } catch {
    return unset;
  }
}

function writeJson(
  scope: { readonly localStorage?: Storage },
  storageKey: string,
  value: unknown,
): void {
  try {
    scope.localStorage?.setItem(storageKey, JSON.stringify(value));
  } catch {
    // Presentation persistence is best-effort.
  }
}

interface StoredDockState {
  readonly tabs: ReadonlyArray<ThreadUtilityDockTab>;
  readonly active?: string;
  readonly split?: DockSplit;
  readonly pagePair?: DockSplit;
  readonly browserPage?: string;
}

function encodeDockStates(
  states: ThreadUtilityDockStates,
  sidePanel: boolean,
): Record<string, StoredDockState> {
  const encoded: Record<string, StoredDockState> = {};
  for (const [key, state] of states) {
    if (state.tabs.length === 0) continue;
    encoded[key] = {
      tabs: [...state.tabs],
      ...(state.active === undefined ? {} : { active: state.active }),
      ...(sidePanel && state.split !== undefined ? { split: state.split } : {}),
      ...(sidePanel && state.pagePair !== undefined ? { pagePair: state.pagePair } : {}),
      ...(sidePanel && state.browserPage !== undefined ? { browserPage: state.browserPage } : {}),
    };
  }
  return encoded;
}

function decodeDockStates(value: unknown, sidePanel: boolean): ThreadUtilityDockStates {
  if (!isRecord(value)) return new Map();
  const next = new Map<ThreadUtilityDockKey, ThreadUtilityDockState>();
  for (const [key, state] of Object.entries(value)) {
    if (!isThreadUtilityDockKey(key)) continue;
    const decoded = decodeDockState(state, sidePanel);
    if (decoded === undefined) continue;
    next.set(key, decoded);
  }
  return next;
}

/**
 * A stored record is read as untrusted: one from an older build, another
 * window or a hand edit must still open to a panel that shows only open
 * tools. Records from before the panel had tabs open as tabs with nothing
 * lost: every tool a tile or a card showed was already one of the record's
 * open tabs, and two columns side by side become a split. A record from when
 * every Browser page was a tab of its own gathers its pages into the one
 * Browser, at the first page's place, with every page kept.
 */
function decodeDockState(value: unknown, sidePanel: boolean): ThreadUtilityDockState | undefined {
  if (!isRecord(value) || !Array.isArray(value.tabs)) return undefined;
  const tabs: ThreadUtilityDockTab[] = [];
  let active =
    typeof value.active === "string" ? canonicalizePersistedTabId(value.active) : undefined;
  let split = sidePanel ? decodeSplit(value.split) : undefined;
  for (const item of value.tabs) {
    const tab = decodeDockTab(item);
    if (tab === undefined || tabs.some((candidate) => candidate.id === tab.id)) continue;
    tabs.push(tab);
    // Older GitLab tabs used # as well. Move the layout's references only
    // when the saved tab itself names that old id and identifies GitLab.
    if (tab.pullRequest?.forge === "gitlab" && isRecord(item)) {
      const legacy = pullRequestUtilityTabId({ ...tab.pullRequest, forge: undefined });
      if (item.id !== legacy) continue;
      if (active === legacy) active = tab.id;
      if (split?.start === legacy) split = { ...split, start: tab.id };
      if (split?.end === legacy) split = { ...split, end: tab.id };
    }
  }
  if (tabs.length === 0) return undefined;
  if (sidePanel) split ??= splitFromColumns(value.layout, tabs, active);
  const pagePair = sidePanel ? decodeSplit(value.pagePair) : undefined;
  const browserPage =
    sidePanel && typeof value.browserPage === "string" ? value.browserPage : undefined;
  return settle({
    tabs,
    ...(active === undefined ? {} : { active }),
    ...(split === undefined ? {} : { split }),
    ...(pagePair === undefined ? {} : { pagePair }),
    ...(browserPage === undefined ? {} : { browserPage }),
  });
}

function decodeSplit(value: unknown): DockSplit | undefined {
  if (!isRecord(value) || typeof value.start !== "string" || typeof value.end !== "string") {
    return undefined;
  }
  const share =
    typeof value.share === "number" && Number.isFinite(value.share) ? clampShare(value.share) : 0.5;
  return {
    start: canonicalizePersistedTabId(value.start),
    end: canonicalizePersistedTabId(value.end),
    share,
  };
}

/**
 * The first two columns of a layout from before the panel had tabs, as a
 * split: each side shows the column's tool that was in front, else its top
 * tool, at the columns' stored proportion. Rows had no place to go but the
 * bar, where every tool already is.
 */
function splitFromColumns(
  value: unknown,
  tabs: ReadonlyArray<ThreadUtilityDockTab>,
  active: string | undefined,
): DockSplit | undefined {
  if (!isRecord(value) || !Array.isArray(value.columns)) return undefined;
  const columns = value.columns.flatMap((column: unknown) => {
    if (!isRecord(column) || !Array.isArray(column.tiles)) return [];
    const ids = column.tiles.flatMap((tile: unknown) => {
      if (!isRecord(tile) || typeof tile.tabId !== "string") return [];
      const id = canonicalizePersistedTabId(tile.tabId);
      return tabs.some((tab) => tab.id === id) ? [id] : [];
    });
    return ids.length === 0 ? [] : [{ share: column.share, ids }];
  });
  const [first, second] = columns;
  if (first === undefined || second === undefined) return undefined;
  const side = (column: { readonly ids: ReadonlyArray<string> }) =>
    active !== undefined && column.ids.includes(active) ? active : column.ids[0];
  const start = side(first);
  const end = side(second);
  if (start === undefined || end === undefined) return undefined;
  const shares = [first.share, second.share];
  const valid = shares.every(
    (share) => typeof share === "number" && Number.isFinite(share) && share > 0,
  );
  const share =
    valid && typeof first.share === "number" && typeof second.share === "number"
      ? clampShare(first.share / (first.share + second.share))
      : 0.5;
  return { start, end, share };
}

function decodeDockTab(value: unknown): ThreadUtilityDockTab | undefined {
  // v1 stored only surface ids. Preserve them as stable singleton identities.
  const legacySurface = decodeDockSurfaceId(value);
  if (legacySurface !== undefined && legacySurface !== "pull-request") {
    return singletonUtilityTab(legacySurface);
  }
  if (!isRecord(value) || typeof value.id !== "string") return undefined;
  const surface = decodeDockSurfaceId(value.surface);
  if (surface === undefined) return undefined;
  if ((surface === "browser" || surface === "terminal") && value.id !== surface) {
    try {
      decodeWorkspaceTabId(value.id);
    } catch {
      return undefined;
    }
  }
  let browserContextId: string | undefined;
  if (surface === "browser" && typeof value.browserContextId === "string") {
    try {
      browserContextId = String(decodeBrowserContextId(value.browserContextId));
    } catch {
      browserContextId = undefined;
    }
  }
  if (surface === "pull-request") {
    let pullRequest: PullRequestIdentity;
    try {
      pullRequest = decodeDockPullRequest(value.pullRequest);
    } catch {
      return undefined;
    }
    const pullRequestTitle =
      typeof value.pullRequestTitle === "string" && value.pullRequestTitle.trim().length > 0
        ? value.pullRequestTitle.trim()
        : undefined;
    return {
      id: pullRequestUtilityTabId(pullRequest),
      surface,
      pullRequest,
      ...(pullRequestTitle === undefined ? {} : { pullRequestTitle }),
    };
  }
  const canonicalId = canonicalizePersistedTabId(value.id);
  return {
    id: canonicalId,
    surface,
    ...(browserContextId === undefined ? {} : { browserContextId }),
  };
}

/**
 * A GitLab merge request's owner is its namespace, which GitHub's identity
 * refuses, so only its Project and number are checked here; the detail read
 * checks the whole path again before anything is fetched.
 */
function decodeDockPullRequest(value: unknown): PullRequestIdentity {
  if (!isRecord(value) || value.forge !== "gitlab") {
    return decodeThreadBoardPullRequestIdentity(value);
  }
  const { forge, repositoryOwner, repositoryName, ...rest } = value;
  if (typeof repositoryOwner !== "string" || typeof repositoryName !== "string") {
    throw new TypeError();
  }
  // "gitlab" stands in for the namespace, which GitHub's owner rule refuses.
  const checked = decodeThreadBoardPullRequestIdentity({
    ...rest,
    repositoryOwner: forge,
    repositoryName: forge,
  });
  return { ...checked, repositoryOwner, repositoryName, forge };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function canonicalizePersistedTabId(id: string): string {
  if (id === "changes") return "review";
  if (id === "canvas") return "artifacts";
  return id;
}

function decodeDockSurfaceId(value: unknown): RightUtilityDockSurfaceId | undefined {
  const canonical = value === "changes" ? "review" : value === "canvas" ? "artifacts" : value;
  if (typeof canonical !== "string") return undefined;
  return RIGHT_UTILITY_DOCK_SURFACES.find((surface) => surface.id === canonical)?.id;
}

function isThreadUtilityDockKey(value: string): value is ThreadUtilityDockKey {
  const separator = value.indexOf(":");
  if (separator <= 0) return false;
  const mode = value.slice(0, separator);
  return (
    (mode === THREAD_ROUTE.text ||
      mode === THREAD_ROUTE.folder ||
      mode === THREAD_ROUTE.checkout) &&
    value.length > separator + 1
  );
}

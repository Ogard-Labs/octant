import type { OctantMode } from "@octant/contracts/modes";
import {
  decodeBrowserContextId,
  decodeThreadBoardPullRequestIdentity,
  decodeWorkspaceTabId,
  type ThreadBoardPullRequestIdentity,
} from "@octant/contracts";
import {
  RIGHT_UTILITY_DOCK_SURFACES,
  type RightUtilityDockSurfaceId,
} from "./rightUtilityDockModel";

export type ThreadUtilityDockKey = `${OctantMode}:${string}`;

export interface ThreadUtilityDockTab {
  /**
   * A window-local presentation identity. Singleton tools use their surface id;
   * repeatable Browser and Terminal tools use a UUID so their process/context
   * state cannot collapse into the first tab.
   */
  readonly id: string;
  readonly surface: RightUtilityDockSurfaceId;
  readonly browserContextId?: string;
  readonly pullRequest?: ThreadBoardPullRequestIdentity;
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
 * tab in front. Every open tool is a tab of its own (each Browser page and each
 * Terminal too), so nothing open is ever out of the bar.
 */
export interface ThreadUtilityDockState {
  readonly tabs: ReadonlyArray<ThreadUtilityDockTab>;
  /** The tab in front. Absent only while no tab is open. */
  readonly active?: string;
  /** Two tabs side by side; absent, the panel shows the tab in front alone. */
  readonly split?: DockSplit;
}

/** The smallest fraction of the width either side of a split keeps. */
export const MIN_DOCK_SPLIT_SHARE = 0.15;

export type ThreadUtilityDockStates = ReadonlyMap<ThreadUtilityDockKey, ThreadUtilityDockState>;

const EMPTY_DOCK_STATE: ThreadUtilityDockState = { tabs: [] };

export function threadUtilityDockKey(mode: OctantMode, threadId: string): ThreadUtilityDockKey {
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

export function pullRequestUtilityTabId(identity: ThreadBoardPullRequestIdentity): string {
  return `pull-request:${String(identity.projectId)}:${identity.repositoryOwner.toLowerCase()}/${identity.repositoryName.toLowerCase()}#${String(identity.number)}`;
}

export function openPullRequestUtilityTabState(
  state: ThreadUtilityDockState,
  pullRequest: ThreadBoardPullRequestIdentity,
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
  pullRequest: ThreadBoardPullRequestIdentity,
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
  return focusTab({ ...state, tabs: [...state.tabs, tab] }, tab.id);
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
    { ...state, tabs: [...state.tabs.filter((candidate) => candidate.id !== instanceId), tab] },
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
  if (index < 0) return state;
  const tabs = state.tabs.filter((candidate) => candidate.id !== tabId);
  const split = state.split;
  if (split !== undefined && (split.start === tabId || split.end === tabId)) {
    const other = split.start === tabId ? split.end : split.start;
    const fits = (tab: ThreadUtilityDockTab) => tab.id !== other && tab.surface !== "environment";
    const replacement = tabs.slice(index).find(fits) ?? tabs.slice(0, index).findLast(fits);
    if (replacement === undefined) return settle({ tabs, active: other });
    return settle({
      tabs,
      active: state.active === tabId ? replacement.id : (state.active ?? replacement.id),
      split:
        split.start === tabId
          ? { ...split, start: replacement.id }
          : { ...split, end: replacement.id },
    });
  }
  if (state.active !== tabId) return settle({ ...state, tabs });
  const next = tabs[Math.min(index, tabs.length - 1)]?.id;
  return settle({ tabs, ...(next === undefined ? {} : { active: next }) });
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

/** The tabs the panel's body shows: both sides of a split, else the tab in front. */
export function shownUtilityTabIds(state: ThreadUtilityDockState): ReadonlyArray<string> {
  if (state.split !== undefined) return [state.split.start, state.split.end];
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
 * Splits the panel in two and shows a tab on the side not in front, which then
 * comes to the front. Unsplit, the tab in front keeps the leading side; a tab
 * that was itself in front goes to the other side and the tab before it takes
 * its place. A panel with one tool tab has nothing to show beside it, and
 * Environment, a card over the thread, never stands on a side.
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
    return {
      ...state,
      active: tabId,
      split: state.active === split.start ? { ...split, end: tabId } : { ...split, start: tabId },
    };
  }
  const isTool = (candidate: ThreadUtilityDockTab | undefined) =>
    candidate !== undefined && candidate.id !== tabId && candidate.surface !== "environment";
  const index = state.tabs.indexOf(tab);
  const front = state.tabs.find((candidate) => candidate.id === state.active);
  const start = isTool(front)
    ? front
    : (state.tabs.slice(0, index).findLast(isTool) ?? state.tabs.slice(index).find(isTool));
  if (start === undefined) return state;
  return { ...state, active: tabId, split: { start: start.id, end: tabId, share: 0.5 } };
}

/** Shows one tab alone again; every tab stays open. */
export function showUtilityTabAlone(
  state: ThreadUtilityDockState,
  tabId: string,
): ThreadUtilityDockState {
  if (!state.tabs.some((tab) => tab.id === tabId)) return state;
  if (state.split === undefined && state.active === tabId) return state;
  return { tabs: state.tabs, active: tabId };
}

/** Moves the line between the two sides; each keeps its floor. */
export function resizeUtilityTabSplit(
  state: ThreadUtilityDockState,
  share: number,
): ThreadUtilityDockState {
  const split = state.split;
  if (split === undefined || !Number.isFinite(share)) return state;
  const next = clampShare(share);
  return next === split.share ? state : { ...state, split: { ...split, share: next } };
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
  };
}

/** The bottom panel shows one tool at a time, so a split never belongs to it. */
export function withoutSplit(state: ThreadUtilityDockState): ThreadUtilityDockState {
  if (state.split === undefined) return state;
  return { tabs: state.tabs, ...(state.active === undefined ? {} : { active: state.active }) };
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
  if (split === undefined) return state.active === tabId ? state : { ...state, active: tabId };
  if (split.start === tabId || split.end === tabId) {
    return state.active === tabId ? state : { ...state, active: tabId };
  }
  if (tab.surface === "environment") return { tabs: state.tabs, active: tabId };
  return {
    ...state,
    active: tabId,
    split: state.active === split.start ? { ...split, start: tabId } : { ...split, end: tabId },
  };
}

/**
 * Brings a state back to its invariants after tabs left: the tab in front is
 * an open tab whenever one is open, and a split keeps two different open tool
 * tabs with the tab in front on one of them. A split that lost a side shows
 * the side that is left.
 */
function settle(state: ThreadUtilityDockState): ThreadUtilityDockState {
  const { tabs, split } = state;
  const open = (id: string) => tabs.some((tab) => tab.id === id && tab.surface !== "environment");
  let active =
    state.active !== undefined && tabs.some((tab) => tab.id === state.active)
      ? state.active
      : undefined;
  let kept: DockSplit | undefined;
  if (split !== undefined) {
    const whole = open(split.start) && open(split.end) && split.start !== split.end;
    if (whole && (active === undefined || active === split.start || active === split.end)) {
      kept = split;
      active ??= split.end;
    } else if (active === undefined) {
      active = open(split.start) ? split.start : open(split.end) ? split.end : undefined;
    }
  }
  active ??= tabs.at(-1)?.id;
  return {
    tabs,
    ...(active === undefined ? {} : { active }),
    ...(kept === undefined ? {} : { split: kept }),
  };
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
 * open tabs, and two columns side by side become a split.
 */
function decodeDockState(value: unknown, sidePanel: boolean): ThreadUtilityDockState | undefined {
  if (!isRecord(value) || !Array.isArray(value.tabs)) return undefined;
  const tabs: ThreadUtilityDockTab[] = [];
  for (const item of value.tabs) {
    const tab = decodeDockTab(item);
    if (tab !== undefined && !tabs.some((candidate) => candidate.id === tab.id)) tabs.push(tab);
  }
  if (tabs.length === 0) return undefined;
  const active =
    typeof value.active === "string" ? canonicalizePersistedTabId(value.active) : undefined;
  const split = sidePanel
    ? (decodeSplit(value.split) ?? splitFromColumns(value.layout, tabs, active))
    : undefined;
  return settle({
    tabs,
    ...(active === undefined ? {} : { active }),
    ...(split === undefined ? {} : { split }),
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
    let pullRequest: ThreadBoardPullRequestIdentity;
    try {
      pullRequest = decodeThreadBoardPullRequestIdentity(value.pullRequest);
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
  return (mode === "chat" || mode === "work" || mode === "code") && value.length > separator + 1;
}

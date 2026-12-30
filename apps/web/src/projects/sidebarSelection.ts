import { createContext, type KeyboardEvent } from "react";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import type { ThreadRowActions } from "./ThreadRowMenu";
import { sidebarThreadKey } from "./projectThreadGrouping";
import type { ThreadRowGrouping } from "./threadGroupStore";
import { threadRowRestState } from "./threadRowRest";

/** What the selection needs from a drawn row: its thread, commands and position. */
export interface SidebarSelectionRow {
  readonly thread: ThreadNavigationItem;
  readonly actions: ThreadRowActions;
  readonly element: () => HTMLElement | null;
}

export interface SidebarSelectionEntry extends SidebarSelectionRow {
  readonly id: string;
}

/**
 * The rows selected in one drawn sidebar list. Selection is per list as drawn,
 * not per mode, so a list that mixes kinds selects across them; each selected
 * thread keeps its own row's commands, so the host decides per thread.
 */
export interface SidebarSelectionStore {
  readonly register: (id: string, row: SidebarSelectionRow) => () => void;
  readonly isSelected: (id: string) => boolean;
  readonly count: () => number;
  /** Cmd or Ctrl-click: adds the row, or removes it when it was selected. */
  readonly toggle: (id: string) => void;
  /** Shift-click or Shift+Arrow: selects the run of drawn rows from the anchor to this row. */
  readonly extendTo: (id: string) => void;
  /** The row a later run starts from: the last one the keyboard reached or a click chose. */
  readonly setAnchor: (id: string) => void;
  readonly clear: () => void;
  /** Selected rows in the order the sidebar draws them. */
  readonly selected: () => ReadonlyArray<SidebarSelectionEntry>;
  /** Moves keyboard focus to the row's button. */
  readonly focus: (id: string) => void;
  /** Every drawn row's id, top to bottom. */
  readonly drawn: () => ReadonlyArray<string>;
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => number;
}

export const SidebarSelectionContext = createContext<SidebarSelectionStore | null>(null);

export function createSidebarSelectionStore(): SidebarSelectionStore {
  const rows = new Map<string, SidebarSelectionRow>();
  let chosen = new Set<string>();
  let anchor: string | undefined;
  let version = 0;
  const listeners = new Set<() => void>();
  const changed = () => {
    version += 1;
    for (const listener of listeners) listener();
  };
  const drawn = (): ReadonlyArray<string> =>
    [...rows.entries()]
      .map(([id, row]) => ({ id, element: row.element() }))
      .filter(
        (entry): entry is { id: string; element: HTMLElement } =>
          entry.element !== null && entry.element.isConnected,
      )
      .sort((left, right) =>
        left.element.compareDocumentPosition(right.element) & Node.DOCUMENT_POSITION_FOLLOWING
          ? -1
          : 1,
      )
      .map((entry) => entry.id);
  return {
    register(id, row) {
      rows.set(id, row);
      return () => {
        if (rows.get(id) !== row) return;
        rows.delete(id);
        if (chosen.delete(id)) {
          chosen = new Set(chosen);
          changed();
        }
      };
    },
    isSelected: (id) => chosen.has(id),
    count: () => chosen.size,
    toggle(id) {
      const next = new Set(chosen);
      if (!next.delete(id)) next.add(id);
      chosen = next;
      anchor = id;
      changed();
    },
    extendTo(id) {
      const order = drawn();
      const from = anchor === undefined ? -1 : order.indexOf(anchor);
      const to = order.indexOf(id);
      if (to === -1) return;
      if (from === -1) {
        chosen = new Set([...chosen, id]);
      } else {
        const [low, high] = from < to ? [from, to] : [to, from];
        chosen = new Set([...chosen, ...order.slice(low, high + 1)]);
      }
      anchor ??= id;
      changed();
    },
    setAnchor(id) {
      anchor = id;
    },
    clear() {
      anchor = undefined;
      if (chosen.size === 0) return;
      chosen = new Set();
      changed();
    },
    selected() {
      return drawn().flatMap((id) => {
        const row = rows.get(id);
        return chosen.has(id) && row !== undefined ? [{ id, ...row }] : [];
      });
    },
    drawn,
    focus(id) {
      rows.get(id)?.element()?.querySelector<HTMLElement>("button[data-thread-id]")?.focus();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => version,
  };
}

/** What the menu on a selection can offer: only what every selected thread allows. */
export interface SidebarSelectionOffers {
  readonly settle: boolean;
  readonly reopen: boolean;
  readonly reopenLabel: "Un-settle" | "Reopen";
  readonly snooze: boolean;
  readonly wake: boolean;
  readonly pin: boolean;
  readonly unpin: boolean;
  readonly markRead: boolean;
  readonly markUnread: boolean;
  /** Every selected thread can go under a coordinator of its Project. */
  readonly coordinate: boolean;
  /** Every selected thread is under a coordinator a person chose. */
  readonly handBack: boolean;
  readonly archive: boolean;
  /** What each selected thread can be grouped with; absent while groups are off. */
  readonly grouping: ReadonlyArray<ThreadRowGrouping> | undefined;
}

export function sidebarSelectionOffers(
  entries: ReadonlyArray<Pick<SidebarSelectionEntry, "thread" | "actions">>,
): SidebarSelectionOffers {
  const every = (test: (entry: Pick<SidebarSelectionEntry, "thread" | "actions">) => boolean) =>
    entries.length > 0 && entries.every(test);
  const closed = (entry: Pick<SidebarSelectionEntry, "thread">) =>
    threadRowRestState(entry.thread).closed;
  const snoozed = (entry: Pick<SidebarSelectionEntry, "thread">) =>
    threadRowRestState(entry.thread).snoozed;
  const pinned = (entry: Pick<SidebarSelectionEntry, "thread">) => entry.thread.pinned === true;
  const unread = (entry: Pick<SidebarSelectionEntry, "thread">) => entry.thread.unread === true;
  const allSettled = every((entry) => entry.thread.completedAt !== undefined);
  const groupings = entries.flatMap((entry) => entry.actions.grouping ?? []);
  return {
    settle: every((entry) => !closed(entry) && entry.actions.onCompleteThread !== undefined),
    reopen: every((entry) => closed(entry) && entry.actions.onReopenThread !== undefined),
    reopenLabel: allSettled ? "Un-settle" : "Reopen",
    snooze: every((entry) => !snoozed(entry) && entry.actions.onSnoozeThread !== undefined),
    wake: every((entry) => snoozed(entry) && entry.actions.onWakeThread !== undefined),
    pin: every((entry) => !pinned(entry) && entry.actions.onPinThread !== undefined),
    unpin: every((entry) => pinned(entry) && entry.actions.onPinThread !== undefined),
    markRead: every((entry) => unread(entry) && entry.actions.onMarkThreadRead !== undefined),
    markUnread: every((entry) => !unread(entry) && entry.actions.onMarkThreadUnread !== undefined),
    coordinate: every(
      (entry) =>
        entry.thread.coordinatable === true && entry.actions.onCoordinateThreads !== undefined,
    ),
    handBack: every(
      (entry) =>
        entry.thread.directorThreadId !== undefined &&
        entry.actions.onHandBackThreads !== undefined,
    ),
    archive: every((entry) => entry.actions.onArchiveThread !== undefined),
    grouping: groupings.length > 0 && groupings.length === entries.length ? groupings : undefined,
  };
}

/**
 * Shift+Arrow extends the selection one drawn row from the focused one, and
 * Escape clears it. Anything else is left to the list.
 */
export function sidebarSelectionKeyDown(
  store: SidebarSelectionStore,
  event: KeyboardEvent<HTMLElement>,
): void {
  if (event.defaultPrevented) return;
  if (event.key === "Escape" && store.count() > 0) {
    event.preventDefault();
    store.clear();
    return;
  }
  if (!event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  const target = event.target instanceof HTMLElement ? event.target : null;
  const row = target?.closest<HTMLElement>("button[data-thread-id]")?.dataset;
  if (row?.threadId === undefined) return;
  const rowId = sidebarThreadKey(row.threadMode, row.threadId);
  const order = store.drawn();
  const next = order[order.indexOf(rowId) + (event.key === "ArrowUp" ? -1 : 1)];
  if (next === undefined || !order.includes(rowId)) return;
  event.preventDefault();
  store.setAnchor(rowId);
  store.extendTo(rowId);
  store.extendTo(next);
  store.focus(next);
}

import { useCallback, useRef, useSyncExternalStore } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import type { LegendListRef } from "@legendapp/list/react-native";
import type { MobileInboxFilter } from "../inbox/inboxFilters";
import type { MobileThreadFilter } from "../inbox/threadFilters";

/**
 * How far down a list was: the row at its top and how far that row's top had
 * scrolled past, with the plain offset for a list whose row is gone. A
 * windowed list knows only the rows near the screen, so an offset alone lands
 * on a different row once the rows above it are drawn taller or shorter than
 * estimated (on iPad, Threads came back ten rows off after a visit to Inbox).
 */
export interface KeptListScroll {
  readonly offset: number;
  readonly anchor?: { readonly key: string; readonly offset: number } | undefined;
}

/** What the person set on Threads: its search, its Project, its folds and how far down it was. */
export interface ThreadsListState {
  readonly search: string;
  readonly project: MobileThreadFilter["project"];
  readonly collectionId?: string | undefined;
  readonly saved?:
    | { readonly id?: string; readonly name: string; readonly hostId: string }
    | undefined;
  /** The groups folded: Working is open and the shelves folded until the person says otherwise. */
  readonly folded: ReadonlySet<string>;
  readonly scroll: KeptListScroll;
}

/** What the person set on Inbox: its search, its filter and how far down it was. */
export interface InboxListState {
  readonly search: string;
  readonly filter: MobileInboxFilter;
  readonly scroll: KeptListScroll;
}

export interface PlaceList<State> {
  readonly read: () => State;
  readonly keep: (change: Partial<State>) => void;
  /**
   * Tells `listener` whenever something but the scroll changes, so two
   * screens showing one place's list agree: the iPad sidebar's search field
   * and the list it filters are separate screens.
   */
  readonly subscribe: (listener: () => void) => () => void;
}

export interface PlaceListState {
  readonly threads: PlaceList<ThreadsListState>;
  readonly shelves: PlaceList<{ readonly scroll: KeptListScroll }>;
  readonly inbox: PlaceList<InboxListState>;
}

function placeList<State extends object>(initial: State): PlaceList<State> {
  let held = initial;
  const listeners = new Set<() => void>();
  return {
    read: () => held,
    keep: (change) => {
      held = { ...held, ...change };
      // The scroll is written on every scrolled frame and draws nothing.
      if (Object.keys(change).some((key) => key !== "scroll")) {
        for (const listener of listeners) listener();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** In memory alone, as what is being written is: nothing here is written to the phone's storage. */
export function createPlaceListState(): PlaceListState {
  return {
    threads: placeList<ThreadsListState>({
      search: "",
      project: "all",
      folded: new Set(["snoozed", "settled"]),
      scroll: { offset: 0 },
    }),
    shelves: placeList({ scroll: { offset: 0 } }),
    inbox: placeList<InboxListState>({ search: "", filter: "all", scroll: { offset: 0 } }),
  };
}

/**
 * A list place's screen is replaced whenever the window crosses the column
 * width: one column holds the list on the place's own stack, two hold it in a
 * column of its own (`PlaceColumns`). Folding a foldable or resizing an iPad
 * window lost the search, the filters, the folds and the scroll with it, so
 * the place keeps them here and the next screen starts from them.
 */
export const livePlaceListState = createPlaceListState();

/**
 * A place's list as a screen shows it, written through on every change so the
 * screen that replaces it mid-change still finds it, and redrawn whenever
 * another screen changes it. A screen read the list once as it opened, so the
 * iPad sidebar's search field filtered nothing. The scroll is written
 * straight to `list.keep`: it changes on every frame and draws nothing.
 */
export function usePlaceList<State>(
  list: PlaceList<State>,
): readonly [State, (change: Partial<State>) => void] {
  const state = useSyncExternalStore(list.subscribe, list.read, list.read);
  const keep = useCallback((change: Partial<State>) => list.keep(change), [list]);
  return [state, keep];
}

/**
 * Where a list that opens on `keys` starts from what was kept: at the kept top
 * row, as far past its top as it was, or at the plain offset when that row is
 * no longer in the list.
 */
export function keptListStart(
  kept: KeptListScroll,
  keys: ReadonlyArray<string>,
):
  | { readonly initialScrollIndex: { readonly index: number; readonly viewOffset: number } }
  | { readonly initialScrollOffset: number }
  | Record<string, never> {
  const index = kept.anchor === undefined ? -1 : keys.indexOf(kept.anchor.key);
  if (kept.anchor !== undefined && index >= 0) {
    return { initialScrollIndex: { index, viewOffset: -kept.anchor.offset } };
  }
  return kept.offset > 0 ? { initialScrollOffset: kept.offset } : {};
}

/**
 * Keeps where a virtualized list is, and starts it there. The list lays out
 * only the rows near the screen, so it is given the row to open at rather than
 * scrolled to it once its rows are all measured.
 */
export function useKeptListScroll(
  list: PlaceList<{ readonly scroll: KeptListScroll }> | undefined,
  keys: () => ReadonlyArray<string>,
) {
  const ref = useRef<LegendListRef>(null);
  const start = useRef<ReturnType<typeof keptListStart> | undefined>(undefined);
  start.current ??= list === undefined ? {} : keptListStart(list.read().scroll, keys());
  // The list names no top row until it has placed its first rows. Before that
  // the kept row still holds; after it, no row means the list is above its first.
  const placed = useRef(false);
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (list === undefined) return;
      const found = ref.current?.anchorVisibleContent({ hold: false });
      if (found !== undefined) placed.current = true;
      const anchor = found ?? (placed.current ? undefined : list.read().scroll.anchor);
      list.keep({ scroll: { offset: event.nativeEvent.contentOffset.y, anchor } });
    },
    [list],
  );
  return { ref, ...start.current, scrollEventThrottle: 16, onScroll };
}

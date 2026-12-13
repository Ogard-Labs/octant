import { useCallback, useRef, useSyncExternalStore } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import type { MobileInboxFilter } from "../inbox/inboxFilters";
import type { MobileThreadFilter } from "../inbox/threadFilters";

/** What the person set on Threads: its search, its Project, its folds and how far down it was. */
export interface ThreadsListState {
  readonly search: string;
  readonly project: MobileThreadFilter["project"];
  /** The groups folded: Working is open and the shelves folded until the person says otherwise. */
  readonly folded: ReadonlySet<string>;
  readonly scrollOffset: number;
}

/** What the person set on Inbox: its search, its filter and how far down it was. */
export interface InboxListState {
  readonly search: string;
  readonly filter: MobileInboxFilter;
  readonly scrollOffset: number;
}

export interface PlaceList<State> {
  readonly read: () => State;
  readonly keep: (change: Partial<State>) => void;
  /**
   * Tells `listener` whenever something but the scroll offset changes, so two
   * screens showing one place's list agree: the iPad sidebar's search field
   * and the list it filters are separate screens.
   */
  readonly subscribe: (listener: () => void) => () => void;
}

export interface PlaceListState {
  readonly threads: PlaceList<ThreadsListState>;
  readonly inbox: PlaceList<InboxListState>;
}

function placeList<State extends object>(initial: State): PlaceList<State> {
  let held = initial;
  const listeners = new Set<() => void>();
  return {
    read: () => held,
    keep: (change) => {
      held = { ...held, ...change };
      // The offset is written on every scrolled frame and draws nothing.
      if (Object.keys(change).some((key) => key !== "scrollOffset")) {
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
      scrollOffset: 0,
    }),
    inbox: placeList<InboxListState>({ search: "", filter: "all", scrollOffset: 0 }),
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
 * iPad sidebar's search field filtered nothing. The scroll offset is written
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
 * Keeps where a virtualized list is, and starts it there. The list lays out
 * only the rows near the screen, so it is given the offset to open at rather
 * than scrolled to it once its rows are all measured.
 */
export function useKeptListScroll(list: PlaceList<{ readonly scrollOffset: number }>) {
  const opened = useRef(list.read().scrollOffset);
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) =>
      list.keep({ scrollOffset: event.nativeEvent.contentOffset.y }),
    [list],
  );
  return {
    ...(opened.current > 0 ? { initialScrollOffset: opened.current } : {}),
    scrollEventThrottle: 16,
    onScroll,
  };
}

import { useCallback, useRef, useState } from "react";
import type {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollViewInstance,
} from "react-native";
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
}

export interface PlaceListState {
  readonly threads: PlaceList<ThreadsListState>;
  readonly inbox: PlaceList<InboxListState>;
}

function placeList<State extends object>(initial: State): PlaceList<State> {
  let held = initial;
  return {
    read: () => held,
    keep: (change) => {
      held = { ...held, ...change };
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
 * A screen's copy of its place's list, read once as the screen opens and
 * written through on every change, so the screen that replaces it mid-change
 * still finds it. The scroll offset is written straight to `list.keep`: it
 * changes on every frame and draws nothing.
 */
export function usePlaceList<State>(
  list: PlaceList<State>,
): readonly [State, (change: Partial<State>) => void] {
  const [state, setState] = useState(list.read);
  const keep = useCallback(
    (change: Partial<State>) => {
      list.keep(change);
      setState(list.read());
    },
    [list],
  );
  return [state, keep];
}

/**
 * Puts a list's ScrollView back where the person left it and keeps where it
 * is now. It moves once, when the rows are laid out, and never after the
 * person starts scrolling. The offset is the view's own, so on iOS releases
 * before Liquid Glass, whose one-column list sits under a large title the
 * column's list lacks, it lands a title's height off.
 */
export function useKeptScroll(list: PlaceList<{ readonly scrollOffset: number }>) {
  const ref = useRef<ScrollViewInstance>(null);
  // Read as the screen opens, so an offset the view reports before its rows
  // are laid out does not replace the one it is to go back to.
  const pending = useRef<number | undefined>(
    list.read().scrollOffset > 0 ? list.read().scrollOffset : undefined,
  );
  const viewport = useRef<number | undefined>(undefined);
  const content = useRef<number | undefined>(undefined);
  const restore = useCallback(() => {
    const target = pending.current;
    if (target === undefined || viewport.current === undefined || content.current === undefined)
      return;
    pending.current = undefined;
    const deepest = Math.max(0, content.current - viewport.current);
    ref.current?.scrollTo({ y: Math.min(target, deepest), animated: false });
  }, []);
  return {
    ref,
    scrollEventThrottle: 16,
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) =>
      list.keep({ scrollOffset: event.nativeEvent.contentOffset.y }),
    onScrollBeginDrag: () => {
      pending.current = undefined;
    },
    onLayout: (event: LayoutChangeEvent) => {
      viewport.current = event.nativeEvent.layout.height;
      restore();
    },
    onContentSizeChange: (_width: number, height: number) => {
      content.current = height;
      restore();
    },
  };
}

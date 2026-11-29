import { useCallback, useRef, useSyncExternalStore } from "react";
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
 * How long a list may still grow into its kept offset. Search results and
 * recent notifications are read again after the replacing screen opens, so its
 * first layout can be shorter than where the person was.
 */
export const KEPT_SCROLL_CONTENT_WAIT_MS = 4000;

/**
 * Where a kept offset puts the list now, and whether it is settled: a list too
 * short to reach it goes as deep as it can and waits for its rows, until the
 * wait runs out.
 */
export function keptScrollStep(input: {
  readonly target: number;
  readonly viewport: number;
  readonly content: number;
  readonly waitedMs: number;
}): { readonly y: number; readonly settled: boolean } {
  const deepest = Math.max(0, input.content - input.viewport);
  return {
    y: Math.min(input.target, deepest),
    settled: deepest >= input.target || input.waitedMs >= KEPT_SCROLL_CONTENT_WAIT_MS,
  };
}

/**
 * Puts a list's ScrollView back where the person left it and keeps where it
 * is now. It moves when the rows are laid out, again as late rows make the
 * list tall enough, and never after the person starts scrolling. The offset is the view's own, so on iOS releases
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
  const opened = useRef(Date.now());
  const restore = useCallback(() => {
    const target = pending.current;
    if (target === undefined || viewport.current === undefined || content.current === undefined)
      return;
    const step = keptScrollStep({
      target,
      viewport: viewport.current,
      content: content.current,
      waitedMs: Date.now() - opened.current,
    });
    if (step.settled) pending.current = undefined;
    ref.current?.scrollTo({ y: step.y, animated: false });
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

import { createContext, use, useCallback, useEffect, useRef, type ComponentProps } from "react";
import { ScrollView, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";

/** What the bar and the list on a page tell the page they are on. */
export interface Page {
  readonly runsUnderBar: (runs: boolean) => void;
  /** How far the list has scrolled; undefined once it is gone. */
  readonly scrolled: (offset: number | undefined) => void;
}

export const PageContext = createContext<Page | undefined>(undefined);

/**
 * For the screen's bar: whether the page runs under it. The system lays a page
 * out below a clear bar, except one whose bar holds a search field.
 */
export function useRunsUnderBar(runs: boolean): void {
  const page = use(PageContext);
  useEffect(() => {
    page?.runsUnderBar(runs);
  }, [page, runs]);
}

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

/** For the list that fills a page: what to give it as `onScroll`. */
export function usePageScroll(onScroll?: (event: ScrollEvent) => void) {
  const page = use(PageContext);
  const own = useRef(onScroll);
  own.current = onScroll;
  useEffect(() => {
    page?.scrolled(Number.NEGATIVE_INFINITY);
    return () => page?.scrolled(undefined);
  }, [page]);
  return useCallback(
    (event: ScrollEvent) => {
      page?.scrolled(event.nativeEvent.contentOffset.y);
      own.current?.(event);
    },
    [page],
  );
}

/** A page that scrolls under the screen's bar, and to the bottom of the screen. */
export function PageScroll({ onScroll, ...props }: ComponentProps<typeof ScrollView>) {
  const notePage = usePageScroll(onScroll ?? undefined);
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      scrollEventThrottle={32}
      {...props}
      onScroll={notePage}
    />
  );
}

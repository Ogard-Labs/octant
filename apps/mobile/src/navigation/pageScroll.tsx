import { createContext, use, useCallback, useEffect, useRef, type ComponentProps } from "react";
import { ScrollView, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { PageFootContext } from "./pageFoot";
import { useListScenery } from "./pageScenery";

/** What the bar and the list on a page tell the page they are on. */
export interface Page {
  readonly fadesBehindBar: (fades: boolean) => void;
  /** How far the list has scrolled; undefined once it is gone. */
  readonly scrolled: (offset: number | undefined) => void;
}

export const PageContext = createContext<Page | undefined>(undefined);

/**
 * For the screen's bar: whether the page fades its rows out behind it. Behind
 * a large title the system does that, since the title goes up with the rows.
 */
export function useFadesBehindBar(fades: boolean): void {
  const page = use(PageContext);
  useEffect(() => {
    page?.fadesBehindBar(fades);
  }, [fades, page]);
}

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

/** Only the visible root list can enable the phone's shrinking tab bar. */
export const RootListScrolled = createContext<((awayFromTop: boolean) => void) | undefined>(
  undefined,
);

export function canMinimizeTabs(
  event: Pick<
    NativeScrollEvent,
    "layoutMeasurement" | "contentSize" | "contentOffset" | "contentInset"
  >,
): boolean {
  const viewport = event.layoutMeasurement.height;
  const top = event.contentInset.top;
  return (
    viewport > 0 &&
    event.contentSize.height + top + event.contentInset.bottom > viewport + 44 &&
    event.contentOffset.y + top > 4
  );
}

/** For the list that fills a page: what to give it as `onScroll`. */
export function usePageScroll(onScroll?: (event: ScrollEvent) => void) {
  const page = use(PageContext);
  const noteRoot = use(RootListScrolled);
  const awayFromTop = useRef(false);
  useEffect(() => {
    if (!noteRoot) return;
    awayFromTop.current = false;
    return () => noteRoot(false);
  }, [noteRoot]);
  const own = useRef(onScroll);
  own.current = onScroll;
  useEffect(() => {
    page?.scrolled(Number.NEGATIVE_INFINITY);
    return () => page?.scrolled(undefined);
  }, [page]);
  return useCallback(
    (event: ScrollEvent) => {
      page?.scrolled(event.nativeEvent.contentOffset.y);
      if (noteRoot) {
        const next = canMinimizeTabs(event.nativeEvent);
        if (next !== awayFromTop.current) {
          awayFromTop.current = next;
          noteRoot(next);
        }
      }
      own.current?.(event);
    },
    [page, noteRoot],
  );
}

/** A page that scrolls under the screen's bar, and to the bottom of the screen. */
export function PageScroll({ children, onScroll, ...props }: ComponentProps<typeof ScrollView>) {
  const notePage = usePageScroll(onScroll ?? undefined);
  const landscape = useListScenery(props);
  return (
    <>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        scrollEventThrottle={32}
        {...props}
        {...landscape?.list}
        onScroll={notePage}
      >
        <PageFootContext value={landscape?.foot}>{children}</PageFootContext>
        {landscape?.mark}
      </ScrollView>
      {landscape?.scenery}
    </>
  );
}

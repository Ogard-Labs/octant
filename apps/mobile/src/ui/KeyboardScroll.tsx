import { useState, type ComponentProps } from "react";
import { ScrollView } from "react-native";
import { PageFootContext } from "../navigation/pageFoot";
import { useListScenery } from "../navigation/pageScenery";
import { usePageScroll } from "../navigation/pageScroll";

/**
 * A page of fields under the screen's bar, which the keyboard makes room on.
 *
 * iOS moves the page as the keyboard opens and holds it to its own limits,
 * which leave out the room under the bar. A page still at its top so jumped up
 * by the bar's height, and the words over the field went behind it (iOS 27.2).
 * The limits are lifted while the page rests at its top. Once it is scrolled
 * they stay, since they also bring a page back from its end when the keyboard
 * closes.
 */
export function KeyboardScroll({
  children,
  onScroll,
  ...props
}: ComponentProps<typeof ScrollView>) {
  const [atTop, setAtTop] = useState(true);
  const notePage = usePageScroll(onScroll ?? undefined);
  const landscape = useListScenery(props);
  return (
    <>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        scrollToOverflowEnabled={atTop}
        {...props}
        {...landscape?.list}
        onScroll={(event) => {
          setAtTop(event.nativeEvent.contentOffset.y < 0);
          notePage(event);
        }}
      >
        <PageFootContext value={landscape?.foot}>{children}</PageFootContext>
        {landscape?.mark}
      </ScrollView>
      {landscape?.scenery}
    </>
  );
}

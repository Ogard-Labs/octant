import { useSyncExternalStore } from "react";
import { openGuidedTour, readGuidedTourRecord, subscribeGuidedTour } from "../tour/guidedTourState";
import { OctantButton } from "../ui/base/OctantButton";

/**
 * The way to the tour, under New thread's composer until the person has taken
 * it or put it away. The page is otherwise the question and the box: what is
 * waiting and what is running is the sidebar's and Home's to say.
 */
export function NewThreadFoot() {
  const tour = useSyncExternalStore(subscribeGuidedTour, readGuidedTourRecord, () => undefined);
  return tour !== "due" ? null : (
    <p className="new-thread-foot">
      <OctantButton onClick={openGuidedTour} type="button" variant="link">
        Take the tour
      </OctantButton>
    </p>
  );
}

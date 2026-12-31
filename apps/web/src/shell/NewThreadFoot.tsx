import { useContext, useSyncExternalStore } from "react";
import { SceneryContext } from "../theme/Scenery";
import { openGuidedTour, readGuidedTourRecord, subscribeGuidedTour } from "../tour/guidedTourState";
import { OctantButton } from "../ui/base/OctantButton";

/**
 * The way to the tour, under New thread's composer until the person has taken
 * it or put it away. The page is otherwise the question and the box: what is
 * waiting and what is running is the sidebar's and Home's to say. Over a
 * landscape it is a pill of the same glass as the box.
 */
export function NewThreadFoot() {
  const tour = useSyncExternalStore(subscribeGuidedTour, readGuidedTourRecord, () => undefined);
  const overPicture = useContext(SceneryContext) !== undefined;
  if (tour !== "due") return null;
  const open = (
    <OctantButton
      className="new-thread-foot__open"
      onClick={openGuidedTour}
      type="button"
      variant="link"
    >
      Take the tour
    </OctantButton>
  );
  return (
    <p className="new-thread-foot">
      {overPicture ? <span className="thread-pill">{open}</span> : open}
    </p>
  );
}

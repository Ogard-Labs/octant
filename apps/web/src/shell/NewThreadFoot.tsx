import { Fragment, useSyncExternalStore } from "react";
import { openGuidedTour, readGuidedTourRecord, subscribeGuidedTour } from "../tour/guidedTourState";
import { OctantButton } from "../ui/base/OctantButton";

export interface NewThreadFootProps {
  /** Threads waiting on the person: the rail Inbox's own count of them. */
  readonly needYou: number;
  /** Every working thread that is not snoozed or settled, wherever the sidebar lists it. */
  readonly working: number;
  /** The newest thread that finished and has not been opened since; absent when there is none. */
  readonly finished?: { readonly title: string; readonly onOpen: () => void };
  /** Opens Home, as the rail's Home does. */
  readonly onOpenHome: () => void;
}

/**
 * One line at the foot of New thread: how many threads need the person, how
 * many are working, the newest one that finished, to go on with instead of
 * starting over, and the way to Home, where those threads are listed. A
 * part whose count is none is left out. The line keeps its one height whatever
 * it says so nothing above it moves, centres the whole run symmetrically under
 * the composer, and sets count figures in strong ink so they scan at a glance.
 * The counts repeat the rail's own numbers; nothing is read for them here.
 */
export function NewThreadFoot(props: NewThreadFootProps) {
  const tour = useSyncExternalStore(subscribeGuidedTour, readGuidedTourRecord, () => undefined);
  const parts: ReadonlyArray<{
    readonly key: string;
    readonly count: number;
    readonly label: string;
  }> = [
    ...(props.needYou === 0
      ? []
      : [
          {
            key: "need-you",
            count: props.needYou,
            label: props.needYou === 1 ? "thread needs you" : "threads need you",
          },
        ]),
    ...(props.working === 0 ? [] : [{ key: "working", count: props.working, label: "working" }]),
  ];
  return (
    <p className="new-thread-foot">
      <span className="new-thread-foot__counts">
        {parts.map((part) => (
          <Fragment key={part.key}>
            <span className="new-thread-foot__count">{part.count}</span> {part.label}
            <span aria-hidden="true"> · </span>
          </Fragment>
        ))}
      </span>
      {/* With nothing to count and no tour to offer, the line still says
          something before Home: alone, "Home" read as a stray label. The dot
          stands inside the run, as a count's does: as a cell of its own the
          line dropped the space before it, and it read "Nothing needs you·". */}
      {tour !== "due" && parts.length === 0 && props.finished === undefined ? (
        <span className="new-thread-foot__counts">
          Nothing needs you<span aria-hidden="true"> · </span>
        </span>
      ) : null}
      {tour === "due" && parts.length === 0 ? (
        <>
          <OctantButton
            className="new-thread-foot__home"
            onClick={openGuidedTour}
            type="button"
            variant="link"
          >
            Take the tour
          </OctantButton>
          <span aria-hidden="true"> · </span>
        </>
      ) : null}
      {props.finished === undefined ? null : (
        <>
          <OctantButton
            className="new-thread-foot__home new-thread-foot__finished"
            onClick={props.finished.onOpen}
            title={props.finished.title}
            type="button"
            variant="link"
          >
            <span>Continue {props.finished.title}</span>
          </OctantButton>
          <span aria-hidden="true"> · </span>
        </>
      )}
      <OctantButton
        aria-label="Open Home"
        className="new-thread-foot__home"
        onClick={props.onOpenHome}
        type="button"
        variant="link"
      >
        Home
      </OctantButton>
    </p>
  );
}

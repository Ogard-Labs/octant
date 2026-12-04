import { Fragment } from "react";
import { OctantButton } from "../ui/base/OctantButton";

export interface NewThreadFootProps {
  /** Threads waiting on the person: the rail Inbox's own count of them. */
  readonly needYou: number;
  /** Threads working now: the count on the sidebar's Running tile. */
  readonly working: number;
  /** Opens Home, as the rail's Home does. */
  readonly onOpenHome: () => void;
}

/**
 * One line at the foot of New thread: how many threads need the person, how
 * many are working, and the way to Home, where those threads are listed. A
 * part whose count is none is left out. The line keeps its one height
 * whatever it says, so nothing above it moves when a count comes or goes, and
 * Home keeps its one place in it, with the counts growing leftward from it.
 * The counts repeat the rail's own numbers; nothing is read for them here.
 */
export function NewThreadFoot(props: NewThreadFootProps) {
  const parts = [
    ...(props.needYou === 0
      ? []
      : [`${String(props.needYou)} ${props.needYou === 1 ? "thread needs" : "threads need"} you`]),
    ...(props.working === 0 ? [] : [`${String(props.working)} working`]),
  ];
  return (
    <p className="new-thread-foot">
      <span className="new-thread-foot__counts">
        {parts.map((part) => (
          <Fragment key={part}>
            {part}
            <span aria-hidden="true"> · </span>
          </Fragment>
        ))}
      </span>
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

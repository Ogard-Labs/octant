import type { ThreadRoutineReceipt } from "@octant/contracts";
import { CalendarClock } from "../ui/icons";
import { useContext } from "react";
import { routineScheduleLabel } from "@octant/domain/routine-presentation";
import { OctantButton } from "../ui/base/OctantButton";

export { RoutineOpenContext } from "./routineOpenContext";
import { RoutineOpenContext } from "./routineOpenContext";

/**
 * What a thread's tool call set up, as a card under the turn: the routine's
 * name, when it runs, and whether it waits for the person. A routine made
 * because the person asked is paused, and the card says it was created paused,
 * because nothing runs until they resume it. The card is a receipt of what was
 * created, so it never claims the routine's current state: the thread's
 * Environment lists the live one.
 */
export function RoutineReceiptCard(props: { readonly routine: ThreadRoutineReceipt }) {
  const open = useContext(RoutineOpenContext);
  const { routine } = props;
  return (
    <div className="made-row">
      <CalendarClock aria-hidden="true" size={16} />
      <span className="made-row__text">
        <span className="made-row__name">{routine.name}</span>
        <span className="made-row__about">
          <span>Created automation</span>
          {" · "}
          <span>
            {routineScheduleLabel(routine.trigger)}
            {routine.inThread === true
              ? routine.freshSession === true
                ? " · Each run is a new turn in this thread on a fresh session"
                : " · Each run is a new turn in this thread"
              : ""}
            {routine.paused ? " · created paused" : ""}
          </span>
        </span>
      </span>
      {open === undefined ? null : (
        <OctantButton
          onClick={() => open(routine.routineId)}
          size="sm"
          type="button"
          variant="secondary"
        >
          Open
        </OctantButton>
      )}
    </div>
  );
}

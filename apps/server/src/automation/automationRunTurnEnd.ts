import { isAutomationRunLifecycleActive } from "@octant/domain";
import {
  threadNotificationFactOf,
  type CommittedFact,
} from "../remote/threadNotificationDeliveryService";
import type { AutomationProjection } from "./automationProjection";

/**
 * The events a turn's end is written in, one per turn and mode. A turn also
 * journals every step it takes; those are left out so a busy turn costs
 * nothing here.
 */
const TURN_STATE_EVENTS: ReadonlySet<string> = new Set([
  "thread.text.attempt-updated@1",
  "thread.folder.turn-updated@1",
  "thread.checkout.runtime-work-updated@1",
]);

/**
 * Whether a commit ends or holds a turn in the thread of a run that still
 * reads as active, so the scheduler looks at that run now. Without it the run
 * says Working until the next timed pass, up to a minute after its thread is
 * finished.
 */
export function endsAutomationRunTurn(
  events: ReadonlyArray<CommittedFact>,
  projection: Pick<AutomationProjection, "runForThread">,
): boolean {
  return events.some((event) => {
    if (!TURN_STATE_EVENTS.has(event.eventName)) return false;
    const fact = threadNotificationFactOf(event);
    return (
      fact !== undefined &&
      projection.runForThread(fact.threadId, (run) =>
        isAutomationRunLifecycleActive(run.lifecycle),
      ) !== undefined
    );
  });
}

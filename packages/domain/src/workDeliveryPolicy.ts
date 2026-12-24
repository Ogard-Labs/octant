/**
 * Historical manual marks remain readable and reversible. A thread whose latest
 * turn ran to its end is `waiting`, which every list says as Finished. One that
 * never ran, that failed, or that was stopped or cut off stays pending.
 */
export type WorkDeliverySatisfaction = "pending" | "waiting" | "done";

export interface WorkDeliverySatisfactionInput {
  /** The thread carries an old manual completion mark. */
  readonly completionConfirmed: boolean;
  /** The thread's own latest turn ran to its end; a turn a fork copied is its source's. */
  readonly latestTurnEnded: boolean;
}

export function evaluateWorkDeliverySatisfaction(
  input: WorkDeliverySatisfactionInput,
): WorkDeliverySatisfaction {
  if (input.completionConfirmed) return "done";
  return input.latestTurnEnded ? "waiting" : "pending";
}

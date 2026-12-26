/**
 * Which journaled event ends the operation it was recorded under.
 *
 * A provider turn's start answers with a `running` result, journaled right
 * after the message that started it, and the turn's real end is a later
 * `operation-state`. A follower that took the first result for the end would
 * stop following at the turn's second event.
 */

import type { CodeOperationEvent } from "@octant/contracts/code-operation-events";

export function codeOperationEventEndsOperation(event: CodeOperationEvent): boolean {
  if (event.kind === "operation-state") return event.state !== "running";
  if (event.kind !== "operation-result") return false;
  switch (event.result.kind) {
    // A turn that waits on the person has ended here: the reply starts another operation.
    case "provider-turn-state":
      return event.result.state !== "running";
    case "operation-accepted":
      return false;
    default:
      return true;
  }
}

import { decodePersonalMoveRecord } from "@octant/contracts/thread-move-requests";
import type { Journal } from "./journal";

export const OUTGOING_MOVE = "personal-thread-move-out";
export const INCOMING_MOVE = "personal-thread-move-in";

/** The last event is the projection. A restart cannot forget an outstanding release. */
export function moveHead(journal: Journal, aggregateType: string, aggregateId: string) {
  const event = journal.latestAggregateEvent({ aggregateType, aggregateId });
  return event === undefined
    ? undefined
    : {
        version: event.aggregateVersion,
        record: decodePersonalMoveRecord(event.payload),
      };
}

export function threadMoveHeld(journal: Journal, threadId: string): boolean {
  const last = moveHead(journal, OUTGOING_MOVE, threadId);
  return last !== undefined && last.record.phase !== "cancelled";
}

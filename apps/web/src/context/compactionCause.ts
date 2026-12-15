import type { ContextCompactionRecord } from "@octant/contracts/context";

// Kept apart from the compaction wording: the composer's scope asks this at
// start-up, and importing it from the wording module loaded all of that
// wording into the first window.

/**
 * Whether a rule the person set started this compaction. One they chose when
 * they returned is theirs, not a rule's.
 */
export function compactionStartedByRule(record: ContextCompactionRecord): boolean {
  return (
    record.status !== "completed" && record.cause !== undefined && record.cause.kind !== "returned"
  );
}

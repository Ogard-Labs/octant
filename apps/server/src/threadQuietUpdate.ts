import type { ThreadQuietUpdate, UtcTimestamp } from "@octant/contracts";
import {
  settleUndoActivityTime,
  threadActivityTime,
  threadSettledFrom,
} from "@octant/domain/thread-completion-policy";

interface ThreadStamps {
  readonly updatedAt: UtcTimestamp;
  readonly quietUpdate?: ThreadQuietUpdate | undefined;
}

/**
 * What a pin, a rename or a snooze writes beside the `updatedAt` it stamps, so
 * lists keep ordering and ageing the thread by when it last moved. `at` is the
 * time being stamped. Nothing clears the record: the next command that stamps a
 * new time leaves it naming an old one, which is what makes it lapse.
 */
export function quietUpdate(
  current: ThreadStamps,
  at: UtcTimestamp,
): { readonly quietUpdate: ThreadQuietUpdate } {
  return { quietUpdate: { at, activityAt: threadActivityTime(current) } };
}

/**
 * What a Settle writes beside the `updatedAt` it stamps: the activity time it
 * replaced, kept for an Undo of that Settle. The Settle itself is activity.
 */
export function settledFrom(
  current: ThreadStamps,
  at: UtcTimestamp,
): { readonly settledFrom: ThreadQuietUpdate } {
  return { settledFrom: threadSettledFrom(current, at) };
}

/**
 * What a reopen writes beside the `updatedAt` it stamps. The Undo of the
 * Settle just made, with nothing moved since, puts back the activity time
 * from before that Settle as a pin would keep it; every other reopen is
 * activity and writes nothing. The command only says it is an Undo: the host
 * decides from its own record whether the time may come back.
 */
export function reopenUpdate(
  current: ThreadStamps & {
    readonly completedAt?: UtcTimestamp | undefined;
    readonly settledFrom?: ThreadQuietUpdate | undefined;
  },
  at: UtcTimestamp,
  input: {
    readonly undoesSettle: true | undefined;
    readonly lastActivityAt: UtcTimestamp | undefined;
  },
): { readonly quietUpdate?: ThreadQuietUpdate } {
  const activityAt = settleUndoActivityTime(current, {
    undoesSettle: input.undoesSettle === true,
    lastActivityAt: input.lastActivityAt,
  });
  return activityAt === undefined ? {} : { quietUpdate: { at, activityAt } };
}

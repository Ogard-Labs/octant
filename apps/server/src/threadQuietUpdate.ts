import type { ThreadQuietUpdate, UtcTimestamp } from "@octant/contracts";
import { threadActivityTime } from "@octant/domain/thread-completion-policy";

/**
 * What a pin, a rename or a snooze writes beside the `updatedAt` it stamps, so
 * lists keep ordering and ageing the thread by when it last moved. `at` is the
 * time being stamped. Nothing clears the record: the next command that stamps a
 * new time leaves it naming an old one, which is what makes it lapse.
 */
export function quietUpdate(
  current: {
    readonly updatedAt: UtcTimestamp;
    readonly quietUpdate?: ThreadQuietUpdate | undefined;
  },
  at: UtcTimestamp,
): { readonly quietUpdate: ThreadQuietUpdate } {
  return { quietUpdate: { at, activityAt: threadActivityTime(current) } };
}

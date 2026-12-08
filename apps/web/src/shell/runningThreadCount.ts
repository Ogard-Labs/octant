import { threadRowActivity, type ChatThreadNavigationItem } from "./navigationModel";

/**
 * How many of the current mode's threads are working now: the figure Home's
 * status line and New thread's foot line say. It reads the same facts the
 * rows' status marks read, so the number never claims a state the list would
 * contradict. A rested thread (snoozed or settled) is not counted: it left the
 * list on purpose.
 */
export function countRunningThreads(threads: ReadonlyArray<ChatThreadNavigationItem>): number {
  let running = 0;
  for (const thread of threads) {
    if (thread.shelf !== undefined) continue;
    if (threadRowActivity(thread) === "working") running += 1;
  }
  return running;
}

import type { ThreadWithCheckout } from "@octant/contracts/checkout-threads";

/**
 * The window's thread list with the archived threads it already knows.
 *
 * Navigation and bootstrap no longer list archived threads, so a list read
 * would drop a thread the window still shows: one just archived, one opened
 * from the Archive page, or one a restored tab names. Each of those carries
 * its title, Project and checkout through a lookup in this list, so a thread
 * the window has seen archived stays until a read lists it again (restored).
 */
export function keepArchivedThreads(
  known: ReadonlyArray<ThreadWithCheckout> | undefined,
  listed: ReadonlyArray<ThreadWithCheckout>,
): ReadonlyArray<ThreadWithCheckout> {
  if (known === undefined) return listed;
  const listedIds = new Set(listed.map((thread) => String(thread.id)));
  const kept = known.filter(
    (thread) => thread.lifecycle === "archived" && !listedIds.has(String(thread.id)),
  );
  return kept.length === 0 ? listed : [...listed, ...kept];
}

/** Adds the threads the list does not hold yet; one it holds is left as it is. */
export function rememberThreads(
  known: ReadonlyArray<ThreadWithCheckout>,
  threads: ReadonlyArray<ThreadWithCheckout>,
): ReadonlyArray<ThreadWithCheckout> {
  const knownIds = new Set(known.map((thread) => String(thread.id)));
  const added = threads.filter((thread) => !knownIds.has(String(thread.id)));
  return added.length === 0 ? known : [...known, ...added];
}

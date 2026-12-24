const local = new Set<string>();

function lockName(threadId: string) {
  return `octant.composer.first-send.${threadId}`;
}

/** A send can finish while its window remains open. Hold only until finish,
 * or until the browser releases the renderer's locks on a crash or reload. */
export async function holdFirstSend(threadId: string): Promise<(() => void) | undefined> {
  const locks = globalThis.navigator?.locks;
  if (locks === undefined) {
    if (local.has(threadId)) return undefined;
    local.add(threadId);
    return () => {
      local.delete(threadId);
    };
  }
  return new Promise((ready, reject) => {
    void locks
      .request(lockName(threadId), { ifAvailable: true }, (lock) => {
        if (lock === null) {
          ready(undefined);
          return;
        }
        return new Promise<void>((release) => ready(release));
      })
      .catch(reject);
  });
}

/** Simultaneous readers can check the same receipt without blocking each other.
 * Failure to inspect the lock is never evidence that the send stopped. */
export async function canRecoverFirstSend(threadId: string): Promise<boolean> {
  if (local.has(threadId)) return false;
  const locks = globalThis.navigator?.locks;
  if (locks === undefined) return true;
  return locks.request(
    lockName(threadId),
    { mode: "shared", ifAvailable: true },
    (lock) => lock !== null,
  );
}

import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { MobileThreadFocus } from "./deepLinks";

interface ThreadKey {
  readonly hostId: string;
  readonly mode: ThreadRoute;
  readonly threadId: string;
}

/** A notification the person never opened must not steer a thread opened much later. */
const REQUEST_LIFETIME_MS = 60_000;

/**
 * Carries what a notification action asked of a thread (look at its card, or
 * focus its composer) from the link that arrived to the thread screen that
 * opens, which may already be open. It moves attention only: nothing is
 * answered or sent through it.
 */
export function createThreadEntryFocus(now: () => number) {
  const keyOf = (key: ThreadKey) => `${key.hostId}\0${key.mode}\0${key.threadId}`;
  const pending = new Map<
    string,
    { readonly focus: MobileThreadFocus | "review"; readonly at: number }
  >();
  const listeners = new Map<string, Set<(focus: MobileThreadFocus | "review") => void>>();
  return {
    note(key: ThreadKey, focus: MobileThreadFocus | "review"): void {
      const id = keyOf(key);
      const open = listeners.get(id);
      if (open !== undefined && open.size > 0) {
        for (const listener of [...open]) listener(focus);
        return;
      }
      pending.set(id, { focus, at: now() });
    },
    subscribe(key: ThreadKey, listener: (focus: MobileThreadFocus | "review") => void): () => void {
      const id = keyOf(key);
      const waiting = pending.get(id);
      pending.delete(id);
      if (waiting !== undefined && now() - waiting.at <= REQUEST_LIFETIME_MS) {
        listener(waiting.focus);
      }
      const set = listeners.get(id) ?? new Set();
      set.add(listener);
      listeners.set(id, set);
      return () => {
        set.delete(listener);
      };
    },
  };
}

export const threadEntryFocus = createThreadEntryFocus(Date.now);

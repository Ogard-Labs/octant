import {
  MAX_NAVIGATOR_FOLLOWED_THREADS,
  decodeNavigatorFollowedThread,
  type NavigatorFollowedThread,
  type WindowId,
} from "@octant/contracts";

export interface NavigatorFollowedThreadsOptions {
  readonly now: () => number;
  /** A window's list changed. Wired at composition to the change feed. */
  readonly onChanged?: () => void;
}

/**
 * The threads Navigator started or messaged through a card the person
 * confirmed, newest first, so Navigator's panel can show how they are doing
 * and offer to ask for a report. Only the window that confirmed the card sees
 * them: another window asked for none of it. The list grants nothing; opening
 * or messaging a thread from it goes through the window's own paths.
 *
 * Held in memory, like the cards themselves: a host restart forgets the list,
 * which costs the person a glance and nothing else, since every thread is
 * still in its own Project.
 */
export class NavigatorFollowedThreads {
  readonly #byWindow = new Map<string, ReadonlyArray<NavigatorFollowedThread>>();
  readonly #options: NavigatorFollowedThreadsOptions;

  constructor(options: NavigatorFollowedThreadsOptions) {
    this.#options = options;
  }

  /**
   * Called after the host has already acted, so it never throws: a record it
   * cannot describe is left out rather than turning a done act into a failure.
   * A thread followed again moves to the top with what was done last.
   */
  follow(
    windowId: WindowId,
    input: Omit<NavigatorFollowedThread, "actedAt" | "title"> & { readonly title: string },
  ): void {
    let entry: NavigatorFollowedThread;
    try {
      entry = decodeNavigatorFollowedThread({
        ...input,
        title: input.title.trim().length === 0 ? "Untitled thread" : input.title.trim(),
        actedAt: new Date(this.#options.now()).toISOString(),
      });
    } catch {
      return;
    }
    const key = String(windowId);
    const kept = (this.#byWindow.get(key) ?? []).filter(
      (followed) =>
        followed.mode !== entry.mode || String(followed.threadId) !== String(entry.threadId),
    );
    this.#byWindow.set(key, [entry, ...kept].slice(0, MAX_NAVIGATOR_FOLLOWED_THREADS));
    this.#options.onChanged?.();
  }

  list(windowId: WindowId): ReadonlyArray<NavigatorFollowedThread> {
    return this.#byWindow.get(String(windowId)) ?? [];
  }

  clear(windowId: WindowId): void {
    if (this.#byWindow.delete(String(windowId))) this.#options.onChanged?.();
  }

  revokeWindow(windowId: WindowId): void {
    this.#byWindow.delete(String(windowId));
  }
}

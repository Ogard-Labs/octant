import {
  decodeThreadWithCheckout,
  type ThreadWithCheckout,
  type WindowId,
  type ThreadId,
} from "@octant/contracts";

export class CodeSessionAuthorityStore {
  readonly #threadsByWindow = new Map<WindowId, Set<string>>();

  grantFullAccess(windowId: WindowId, threadId: ThreadId): void {
    const threads = this.#threadsByWindow.get(windowId) ?? new Set<string>();
    threads.add(threadId);
    this.#threadsByWindow.set(windowId, threads);
  }

  revokeThread(windowId: WindowId, threadId: ThreadId): void {
    const threads = this.#threadsByWindow.get(windowId);
    threads?.delete(threadId);
    if (threads?.size === 0) this.#threadsByWindow.delete(windowId);
  }

  revokeWindow(windowId: WindowId): void {
    this.#threadsByWindow.delete(windowId);
  }

  // A recovery act discards every capability the thread held, not only
  // the acting window's. A Full-access grant is a window-scoped session grant,
  // but nothing stops a second window from independently holding one for the
  // same thread; recovery must clear all of them or the discarded grant simply
  // survives in whichever window did not initiate the recovery.
  revokeThreadEverywhere(threadId: ThreadId): void {
    for (const [windowId, threads] of this.#threadsByWindow) {
      threads.delete(threadId);
      if (threads.size === 0) this.#threadsByWindow.delete(windowId);
    }
  }

  effectiveThread(windowId: WindowId, thread: ThreadWithCheckout): ThreadWithCheckout {
    return this.#threadsByWindow.get(windowId)?.has(thread.id) === true
      ? decodeThreadWithCheckout({ ...thread, executionPolicy: "full-access" })
      : thread;
  }
}

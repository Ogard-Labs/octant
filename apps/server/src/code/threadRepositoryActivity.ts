import { randomUUID } from "node:crypto";
import type { CodeThreadId, WindowId } from "@octant/contracts";
import { forReceipt, waitForSurvivingGit } from "./boundedGit";

interface Request {
  readonly windowId: WindowId;
  readonly controller: AbortController;
  readonly finished: Promise<void>;
}

/** Only short-lived owner requests enter here. No session can retain a root. */
export class ThreadRepositoryActivity {
  readonly #active = new Map<CodeThreadId, Set<Request>>();

  stopping(id: CodeThreadId): boolean {
    for (const request of this.#active.get(id) ?? []) {
      if (request.controller.signal.aborted) return true;
    }
    return false;
  }

  async run<T>(
    id: CodeThreadId,
    windowId: WindowId,
    signal: AbortSignal,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const group = this.#active.get(id) ?? new Set<Request>();
    const controller = new AbortController();
    const done = Promise.withResolvers<void>();
    const request = { windowId, controller, finished: done.promise };
    group.add(request);
    this.#active.set(id, group);
    const receipt = randomUUID();
    try {
      return await forReceipt(receipt, () => work(AbortSignal.any([controller.signal, signal])));
    } finally {
      await waitForSurvivingGit(receipt);
      group.delete(request);
      if (group.size === 0) this.#active.delete(id);
      done.resolve();
    }
  }

  revokeWindow(windowId: WindowId): void {
    for (const group of this.#active.values())
      for (const request of group) if (request.windowId === windowId) request.controller.abort();
  }

  /** The new selection is durable before aborting. A timeout never reopens access. */
  async stop(id: CodeThreadId): Promise<void> {
    const group = this.#active.get(id);
    if (!group) return;
    const pending = [...group];
    for (const request of pending) request.controller.abort();
    const deadline = Promise.withResolvers<void>();
    const timer = setTimeout(deadline.resolve, 2_000);
    try {
      await Promise.race([
        Promise.all(pending.map((request) => request.finished)),
        deadline.promise,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}

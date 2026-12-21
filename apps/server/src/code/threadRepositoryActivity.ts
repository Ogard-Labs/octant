import { randomBytes, randomUUID } from "node:crypto";
import {
  decodeBindingReceiptId,
  type BindingReceiptId,
  type CodeCheckoutId,
  type CodeThreadId,
  type WindowId,
} from "@octant/contracts";
import { forReceipt, waitForSurvivingGit } from "./boundedGit";

interface Request {
  readonly windowId: WindowId;
  readonly controller: AbortController;
  readonly finished: Promise<void>;
}

interface Review {
  readonly windowId: WindowId;
  readonly threadId: CodeThreadId;
  readonly checkoutId: CodeCheckoutId;
  readonly threadVersion: number;
  readonly selectionVersion: number;
  readonly scope: "staged" | "unstaged";
}

/** Short-lived host requests only. No session can retain a root. */
export class ThreadRepositoryActivity {
  readonly #active = new Map<CodeThreadId, Set<Request>>();

  readonly #reviews = new Map<BindingReceiptId, Review & { digest: string; expires: number }>();

  issueReview(review: Review, digest: string, now: number): BindingReceiptId {
    for (const [id, entry] of this.#reviews) {
      if (entry.expires <= now || this.#reviews.size >= 128) this.#reviews.delete(id);
    }
    const id = decodeBindingReceiptId(randomBytes(32).toString("base64url"));
    this.#reviews.set(id, { ...review, digest, expires: now + 120_000 });
    return id;
  }

  consumeReview(id: BindingReceiptId, request: Review, now: number): string | undefined {
    const review = this.#reviews.get(id);
    if (!review || review.windowId !== request.windowId) return undefined;
    this.#reviews.delete(id);
    if (
      !(now < review.expires) ||
      review.threadId !== request.threadId ||
      review.threadVersion !== request.threadVersion ||
      review.checkoutId !== request.checkoutId ||
      review.selectionVersion !== request.selectionVersion ||
      review.scope !== request.scope
    )
      return undefined;
    return review.digest;
  }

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
    for (const [id, review] of this.#reviews)
      if (review.windowId === windowId) this.#reviews.delete(id);
    for (const group of this.#active.values())
      for (const request of group) if (request.windowId === windowId) request.controller.abort();
  }

  /** The new selection is durable before aborting. A timeout never reopens access. */
  async stop(id: CodeThreadId): Promise<void> {
    for (const [key, review] of this.#reviews)
      if (review.threadId === id) this.#reviews.delete(key);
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

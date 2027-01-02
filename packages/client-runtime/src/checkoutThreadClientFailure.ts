import type { CheckoutThreadFailure } from "@octant/contracts";
import { threadFailureWords } from "@octant/contracts/thread-responses";

/** The host turned a request about a thread away, with its reason and what it answered. */
export class CheckoutThreadClientFailure extends Error {
  readonly category: CheckoutThreadFailure["category"];
  /** The HTTP status when the host answered one the client reads as more than a category. */
  readonly status: number | undefined;

  /** The threads a save of several was refused for. */
  readonly threadIds: CheckoutThreadFailure["threadIds"];

  constructor(failure: CheckoutThreadFailure, status?: number) {
    super(threadFailureWords(failure.message));
    this.name = "CheckoutThreadClientFailure";
    this.category = failure.category;
    this.status = status;
    this.threadIds = failure.threadIds;
  }
}

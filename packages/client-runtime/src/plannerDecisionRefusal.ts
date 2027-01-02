import { CheckoutThreadClientFailure } from "./checkoutThreadClientFailure";

/** Answers the host gives before it writes anything: a malformed, signed-out or unauthorized request. */
const REFUSED_BEFORE_WRITING: ReadonlySet<number> = new Set([400, 401, 403]);

/**
 * The host's reason when it turned a proposal decision away before it wrote
 * anything, so the person may decide again. Nothing for a lost reply, a timeout
 * or a failure of the host, whose outcome nobody knows from here.
 */
export function plannerDecisionRefusal(error: unknown): string | undefined {
  return error instanceof CheckoutThreadClientFailure &&
    error.status !== undefined &&
    REFUSED_BEFORE_WRITING.has(error.status)
    ? error.message
    : undefined;
}

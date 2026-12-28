import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import {
  decodeCodeRelativePath,
  decodeThreadId,
  type ThreadId,
  type CodeCheckoutIdentity,
  type ThreadWithCheckout,
  type WindowId,
} from "@octant/contracts";
import { decodeCodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import type { GitObservationPort } from "../checkout/gitObservationPort";
import type { Journal } from "../persistence/journal";
import type { ShipCheckoutFacts } from "./shipService";

const REVISION_PATTERN = /^[0-9a-f]{40}$/;
const REVIEW_LOOKBACK_LIMIT = 32;
const PROBE_PATH = decodeCodeRelativePath("README.md");

export interface ShipCheckoutObserverOptions {
  readonly readThreadWithCheckout: (threadId: ThreadId) => ThreadWithCheckout | undefined;
  readonly readCodeCheckout: (
    checkoutId: ThreadWithCheckout["checkoutId"],
  ) => CodeCheckoutIdentity | undefined;
  readonly resolveCheckoutRoot: (input: {
    readonly windowId?: WindowId;
    readonly thread: ThreadWithCheckout;
    readonly checkout: CodeCheckoutIdentity;
  }) => Promise<string | undefined>;
  readonly gitObservationPort: Pick<GitObservationPort, "observe">;
  readonly journal: Pick<Journal, "latestThreadResults">;
}

/**
 * Observes real, live Git working-tree cleanliness, current 40-char HEAD OID,
 * configured remotes, and the most recent clean `run-reviewed` revision for a
 * checkout thread. Never fakes cleanliness or review state: any missing, unborn,
 * remote, or unreadable checkout returns `undefined` (fail closed).
 */
export function createShipCheckoutObserver(options: ShipCheckoutObserverOptions) {
  return async (threadId: string, windowId?: WindowId): Promise<ShipCheckoutFacts | undefined> => {
    let parsedThreadId: ThreadId;
    try {
      parsedThreadId = decodeThreadId(threadId);
    } catch {
      return undefined;
    }

    const thread = options.readThreadWithCheckout(parsedThreadId);
    if (thread === undefined || thread.lifecycle !== "active") return undefined;

    const checkout = options.readCodeCheckout(thread.checkoutId);
    if (
      checkout === undefined ||
      checkout.availability !== "available" ||
      checkout.kind === "remote-root" ||
      checkout.kind === "plain-folder"
    ) {
      return undefined;
    }

    const checkoutRoot = await options.resolveCheckoutRoot({
      ...(windowId === undefined ? {} : { windowId }),
      thread,
      checkout,
    });
    if (checkoutRoot === undefined) return undefined;

    const observed = await options.gitObservationPort.observe(checkoutRoot);
    if (observed.status !== "ready") return undefined;

    if (observed.head.kind !== "branch" || !REVISION_PATTERN.test(observed.head.oid)) {
      return undefined;
    }
    const headRevision = observed.head.oid;

    const reviewedRevision = readLatestReviewedRevision(
      options.journal,
      thread.id,
      thread.checkoutId,
    );

    return {
      checkoutRoot: observed.checkoutRoot,
      clean: observed.statusEntries.length === 0,
      headRevision,
      reviewedRevision,
      executionPolicy: thread.executionPolicy,
      projectId: String(thread.projectId),
      remotes: observed.remotes.map((remote) => remote.name),
    };
  };
}

/**
 * Reads the most recent `run-reviewed` operation result for this thread and
 * checkout whose working tree was clean (`uncommittedPaths.length === 0`).
 * Never trusts an automatic `git-observed` poll as a human review.
 */
export function readLatestReviewedRevision(
  journal: Pick<Journal, "latestThreadResults">,
  threadId: ThreadId,
  checkoutId: ThreadWithCheckout["checkoutId"],
): string | undefined {
  const envelopes = journal.latestThreadResults({
    aggregateType: THREAD_PROTOCOL.checkoutOperation,
    threadId: String(threadId),
    resultKind: "run-reviewed",
    limit: REVIEW_LOOKBACK_LIMIT,
  });
  for (const envelope of envelopes) {
    let frame;
    try {
      frame = decodeCodeOperationEventFrame(envelope.payload);
    } catch {
      continue;
    }
    if (frame.event.kind !== "operation-result" || frame.event.result.kind !== "run-reviewed") {
      continue;
    }
    const result = frame.event.result;
    if (
      result.reviewScope === undefined ||
      String(result.reviewScope.checkoutId) !== String(checkoutId)
    ) {
      continue;
    }
    if (result.outcome.uncommittedPaths.length > 0) continue;
    if (REVISION_PATTERN.test(result.outcome.head)) return result.outcome.head;
  }
  return undefined;
}

export const SHIP_CHECKOUT_PROBE_PATH = PROBE_PATH;

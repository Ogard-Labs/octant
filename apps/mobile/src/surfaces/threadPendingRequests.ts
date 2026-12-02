import type { MobileRemoteTransport } from "@octant/client-runtime";
import { decodeHostAnswer } from "@octant/contracts";
import {
  PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE,
  PendingRequest,
} from "@octant/contracts/pending-requests";

const decodePendingRequest = decodeHostAnswer(PendingRequest);

export interface ThreadPendingRequestsSnapshot {
  readonly requests: ReadonlyArray<PendingRequest>;
  readonly incomplete: boolean;
}

const inFlightByTransport = new WeakMap<
  MobileRemoteTransport,
  Map<string, Promise<ThreadPendingRequestsSnapshot>>
>();

async function fetchThreadPendingRequests(
  transport: MobileRemoteTransport,
  threadId: string,
): Promise<ThreadPendingRequestsSnapshot> {
  const read = (path: string) =>
    transport.authenticatedFetch({
      method: "GET",
      path,
      headers: { accept: PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE },
    });
  let response = await read(`/api/pending-requests?threadId=${encodeURIComponent(threadId)}`);
  // An older host refuses the query: its route with 400, and its remote
  // listener, which forwards no query on this read, with 404.
  if (response.status === 400 || response.status === 404) {
    response = await read("/api/pending-requests");
  }
  if (!response.ok) throw new Error("The host's waiting requests could not be read.");
  const body: unknown = await response.json();
  const items =
    typeof body === "object" && body !== null && "requests" in body && Array.isArray(body.requests)
      ? (body.requests as ReadonlyArray<unknown>)
      : [];
  const incomplete =
    typeof body !== "object" || body === null || !("truncated" in body) || body.truncated !== false;
  const requests: PendingRequest[] = [];
  for (const item of items) {
    try {
      requests.push(decodePendingRequest(item));
    } catch {
      // Each item is decoded on its own so a newer host kind never hides the rest.
    }
  }
  return { requests, incomplete };
}

/**
 * Reads `/api/pending-requests?threadId=...` once per concurrent `(transport, threadId)`
 * tick so `CodeApprovalCards` and `PendingQuestionCards` share a single in-flight request.
 */
export function readThreadPendingRequests(
  transport: MobileRemoteTransport,
  threadId: string,
): Promise<ThreadPendingRequestsSnapshot> {
  let byThread = inFlightByTransport.get(transport);
  if (byThread === undefined) {
    byThread = new Map();
    inFlightByTransport.set(transport, byThread);
  }
  const existing = byThread.get(threadId);
  if (existing !== undefined) return existing;
  const pending = fetchThreadPendingRequests(transport, threadId).finally(() => {
    if (byThread.get(threadId) === pending) byThread.delete(threadId);
  });
  byThread.set(threadId, pending);
  return pending;
}

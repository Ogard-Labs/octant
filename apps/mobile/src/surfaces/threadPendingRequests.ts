import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { APPROVAL_ANSWERS_READ, decodeHostAnswer } from "@octant/contracts";
import {
  PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE,
  PENDING_REQUEST_QUESTION_FILES_MEDIA_TYPE,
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
  mode: typeof THREAD_ROUTE.text | typeof THREAD_ROUTE.checkout,
): Promise<ThreadPendingRequestsSnapshot> {
  // Code gets its file capabilities from the harness session. Keep asking
  // older hosts for the approval subjects they know how to serve.
  const accept =
    mode === THREAD_ROUTE.text
      ? PENDING_REQUEST_QUESTION_FILES_MEDIA_TYPE
      : PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE;
  const read = (path: string) =>
    transport.authenticatedFetch({
      method: "GET",
      path,
      headers: { accept },
    });
  const thread = `threadId=${encodeURIComponent(threadId)}`;
  // The phone shows Allow for this session, so it asks for what each
  // approval can be answered with (`answers`).
  let response = await read(`/api/pending-requests?${thread}&reads=${APPROVAL_ANSWERS_READ}`);
  // An older host refuses a query it does not know: its route with 400, and
  // its remote listener, which forwards no query on this read, with 404.
  if (response.status === 400) {
    response = await read(`/api/pending-requests?${thread}`);
  }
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
  mode: typeof THREAD_ROUTE.text | typeof THREAD_ROUTE.checkout = THREAD_ROUTE.checkout,
): Promise<ThreadPendingRequestsSnapshot> {
  let byThread = inFlightByTransport.get(transport);
  if (byThread === undefined) {
    byThread = new Map();
    inFlightByTransport.set(transport, byThread);
  }
  const key = `${mode}:${threadId}`;
  const existing = byThread.get(key);
  if (existing !== undefined) return existing;
  const pending = fetchThreadPendingRequests(transport, threadId, mode).finally(() => {
    if (byThread.get(key) === pending) byThread.delete(key);
  });
  byThread.set(key, pending);
  return pending;
}

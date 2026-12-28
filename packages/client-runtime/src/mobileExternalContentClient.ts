import {
  ThreadExternalContentClearOutcome,
  ThreadExternalContentState,
  decodeHostAnswer,
  type ThreadRoute,
} from "@octant/contracts";
import type { MobileRemoteTransport } from "./mobileInboxClient";

export type { ThreadExternalContentClearOutcome, ThreadExternalContentState };

/**
 * Reads the thread's outside-content taint state (`POST /api/thread-external-content`,
 * `kind: "read"`). Returns `undefined` when an older host does not expose the
 * route or refuses the session, so the phone never blocks the thread view.
 */
export async function readMobileThreadExternalContent(input: {
  readonly transport: MobileRemoteTransport;
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<ThreadExternalContentState | undefined> {
  try {
    const response = await input.transport.authenticatedFetch({
      method: "POST",
      path: "/api/thread-external-content",
      contentType: "application/json",
      body: JSON.stringify({
        kind: "read",
        mode: input.mode,
        threadId: input.threadId,
      }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    if (!response.ok) return undefined;
    return decodeHostAnswer(ThreadExternalContentState)(await response.json());
  } catch {
    return undefined;
  }
}

/**
 * Clears the thread's outside-content mark against the exact `expectedVersion`
 * the person reviewed (`POST /api/thread-external-content`, `kind: "clear"`).
 * The host enforces host-person authority, idle-turn checks, and version match.
 */
export async function clearMobileThreadExternalContent(input: {
  readonly transport: MobileRemoteTransport;
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly expectedVersion: number;
  readonly signal?: AbortSignal | undefined;
}): Promise<ThreadExternalContentClearOutcome> {
  try {
    const response = await input.transport.authenticatedFetch({
      method: "POST",
      path: "/api/thread-external-content",
      contentType: "application/json",
      body: JSON.stringify({
        kind: "clear",
        mode: input.mode,
        threadId: input.threadId,
        expectedVersion: input.expectedVersion,
      }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    if (response.status === 401 || response.status === 403) {
      return { kind: "refused", reason: "unauthorized" };
    }
    if (!response.ok) {
      return { kind: "refused", reason: "thread-unavailable" };
    }
    return decodeHostAnswer(ThreadExternalContentClearOutcome)(await response.json());
  } catch {
    return { kind: "refused", reason: "thread-unavailable" };
  }
}

import {
  AdoptCodeNativeSessionResult,
  AdoptWorkNativeSessionResult,
  CodeNativeSessions,
  WorkNativeSessions,
  decodeHostAnswer,
} from "@octant/contracts";
import type { MobileRemoteTransport } from "./mobileInboxClient";

export type {
  AdoptCodeNativeSessionResult,
  AdoptWorkNativeSessionResult,
  CodeNativeSessions,
  WorkNativeSessions,
};

/**
 * Lists adoptable provider-native sessions and any adopted session history for
 * a checkout thread (`GET /api/code-native-sessions?threadId=...`).
 */
export async function loadMobileCodeNativeSessions(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<CodeNativeSessions | undefined> {
  try {
    const response = await input.transport.authenticatedFetch({
      method: "GET",
      path: "/api/code-native-sessions",
      query: `?${new URLSearchParams({ threadId: input.threadId }).toString()}`,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    if (!response.ok) return undefined;
    return decodeHostAnswer(CodeNativeSessions)(await response.json());
  } catch {
    return undefined;
  }
}

/** Adopts a provider-native session into an empty checkout thread. */
export async function adoptMobileCodeNativeSession(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly nativeSessionId: string;
}): Promise<AdoptCodeNativeSessionResult> {
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: "/api/code-native-sessions/adopt",
    contentType: "application/json",
    body: JSON.stringify({
      kind: "adopt-code-native-session",
      threadId: input.threadId,
      nativeSessionId: input.nativeSessionId,
    }),
  });
  if (!response.ok) {
    return {
      kind: "code-native-session-refused",
      message:
        response.status === 403
          ? "Only the computer's own person can adopt a session."
          : "The session could not be adopted.",
    };
  }
  return decodeHostAnswer(AdoptCodeNativeSessionResult)(await response.json());
}

/**
 * Lists adoptable provider-native sessions and any adopted session history for
 * a folder thread (`GET /api/work-native-sessions?threadId=...`).
 */
export async function loadMobileWorkNativeSessions(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<WorkNativeSessions | undefined> {
  try {
    const response = await input.transport.authenticatedFetch({
      method: "GET",
      path: "/api/work-native-sessions",
      query: `?${new URLSearchParams({ threadId: input.threadId }).toString()}`,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    if (!response.ok) return undefined;
    return decodeHostAnswer(WorkNativeSessions)(await response.json());
  } catch {
    return undefined;
  }
}

/** Adopts a provider-native session into an empty folder thread. */
export async function adoptMobileWorkNativeSession(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly nativeSessionId: string;
}): Promise<AdoptWorkNativeSessionResult> {
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: "/api/work-native-sessions/adopt",
    contentType: "application/json",
    body: JSON.stringify({
      kind: "adopt-work-native-session",
      threadId: input.threadId,
      nativeSessionId: input.nativeSessionId,
    }),
  });
  if (!response.ok) {
    return {
      kind: "work-native-session-refused",
      message:
        response.status === 403
          ? "Only the computer's own person can adopt a session."
          : "The session could not be adopted.",
    };
  }
  return decodeHostAnswer(AdoptWorkNativeSessionResult)(await response.json());
}

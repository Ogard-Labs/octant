import { decodeHostAnswer } from "@octant/contracts";
import {
  THREAD_VISITOR_LINK_SHARE_PATH,
  THREAD_VISITOR_LINK_STOP_PATH,
  THREAD_VISITOR_LINKS_PATH,
  ThreadVisitorLinks,
  ThreadVisitorShareResult,
  ThreadVisitorStopResult,
  type ThreadVisitorLinksTarget,
  type ThreadVisitorShareCommand,
  type ThreadVisitorStopCommand,
} from "@octant/contracts/thread-visitor-links";
import type { MobileRemoteTransport } from "./mobileInboxClient";

/**
 * Why a host gave no answer about a thread's visitor links. `unconfirmed` is a
 * lost or unreadable reply: a link may have been made or stopped, so the
 * caller reads the list again rather than repeating the change.
 */
export type ThreadVisitorLinksFailure = "update-host" | "not-allowed" | "unconfirmed";

/** One thread's live, read-only links, for a phone the host's person paired at Full. */
export interface ThreadVisitorLinksClient {
  read(
    thread: ThreadVisitorLinksTarget,
    signal?: AbortSignal,
  ): Promise<ThreadVisitorLinks | ThreadVisitorLinksFailure>;
  share(
    command: ThreadVisitorShareCommand,
  ): Promise<ThreadVisitorShareResult | ThreadVisitorLinksFailure>;
  stop(
    command: ThreadVisitorStopCommand,
  ): Promise<ThreadVisitorStopResult | ThreadVisitorLinksFailure>;
}

export function createMobileThreadVisitorLinksClient(
  transport: MobileRemoteTransport,
): ThreadVisitorLinksClient {
  const ask = async <T>(
    input: Parameters<MobileRemoteTransport["authenticatedFetch"]>[0],
    decode: (body: unknown) => T,
  ): Promise<T | ThreadVisitorLinksFailure> => {
    try {
      const response = await transport.authenticatedFetch(input);
      if (response.status === 404) return "update-host";
      if (response.status === 401 || response.status === 403) return "not-allowed";
      return response.ok ? decode(await response.json()) : "unconfirmed";
    } catch {
      return "unconfirmed";
    }
  };
  const post = <T>(path: string, command: object, decode: (body: unknown) => T) =>
    ask(
      { method: "POST", path, body: JSON.stringify(command), contentType: "application/json" },
      decode,
    );
  return {
    read: ({ mode, threadId }, signal) =>
      ask(
        {
          method: "GET",
          path: THREAD_VISITOR_LINKS_PATH,
          query: `?${new URLSearchParams({ mode, threadId }).toString()}`,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeHostAnswer(ThreadVisitorLinks),
      ),
    share: (command) =>
      post(THREAD_VISITOR_LINK_SHARE_PATH, command, decodeHostAnswer(ThreadVisitorShareResult)),
    stop: (command) =>
      post(THREAD_VISITOR_LINK_STOP_PATH, command, decodeHostAnswer(ThreadVisitorStopResult)),
  };
}

import {
  decodeThreadReadPositionRequest,
  THREAD_READ_POSITIONS_PATH,
} from "@octant/contracts/thread-read-positions";
import { bindFetchPort } from "./bindFetchPort";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import type { ThreadReadSendOutcome, ThreadReadSendRequest } from "./threadReadOutbox";

export interface ThreadReadPositionClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface ThreadReadPositionClient {
  send(request: ThreadReadSendRequest): Promise<ThreadReadSendOutcome>;
}

/**
 * Reads the host's answer to a read-position post. A 404 or 405 is an older
 * host; a 403 `not-shared` is a host where this device is a guest. Either
 * leaves the device's own read state in charge.
 */
function outcomeOf(response: Response): ThreadReadSendOutcome {
  if (response.ok) return { kind: "recorded" };
  if (response.status === 404 || response.status === 405) return { kind: "unsupported" };
  if (response.status === 403) return { kind: "not-shared" };
  return { kind: "failed" };
}

export function createThreadReadPositionClient(
  options: ThreadReadPositionClientOptions,
): ThreadReadPositionClient {
  const fetch = bindFetchPort(options.fetch);
  return {
    async send(request) {
      try {
        const response = await fetch(new URL(THREAD_READ_POSITIONS_PATH, options.baseUrl), {
          method: "POST",
          headers: {
            "x-octant-window-capability": options.windowCapability,
            "content-type": "application/json",
          },
          body: JSON.stringify(decodeThreadReadPositionRequest(request)),
        });
        return outcomeOf(response);
      } catch {
        return { kind: "failed" };
      }
    },
  };
}

export async function postMobileThreadReadPositions(
  transport: MobileRemoteTransport,
  request: ThreadReadSendRequest,
): Promise<ThreadReadSendOutcome> {
  try {
    return outcomeOf(
      await transport.authenticatedFetch({
        method: "POST",
        path: THREAD_READ_POSITIONS_PATH,
        body: JSON.stringify(decodeThreadReadPositionRequest(request)),
        contentType: "application/json",
      }),
    );
  } catch {
    return { kind: "failed" };
  }
}

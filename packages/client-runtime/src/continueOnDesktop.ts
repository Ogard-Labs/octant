import {
  CONTINUE_ON_DESKTOP_PATH,
  CONTINUE_ON_PHONE_PATH,
  ContinuationPhones,
  decodeDesktopContinuationCommand,
  DESKTOP_CONTINUATION_WINDOW_PATH,
  DesktopContinuation,
  DesktopContinuationOffer,
  DesktopContinuationReceipt,
  decodeDesktopContinuationTarget,
} from "@octant/contracts/continue-on-desktop";
import { decodeHostAnswer } from "@octant/contracts";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { bindFetchPort } from "./bindFetchPort";

export type DesktopContinuationResult = "offered" | "invalid" | "no-window" | "unavailable";

/** A single live request, without an outbox or retry on another computer. */
export async function requestDesktopContinuation(
  transport: MobileRemoteTransport,
  hostId: string,
  target: unknown,
): Promise<DesktopContinuationResult> {
  if (transport.hostId !== hostId) return "unavailable";
  let location;
  try {
    location = decodeDesktopContinuationTarget(target);
  } catch {
    return "invalid";
  }
  try {
    const response = await transport.authenticatedFetch({
      path: CONTINUE_ON_DESKTOP_PATH,
      method: "POST",
      contentType: "application/json",
      body: JSON.stringify(location),
    });
    if (response.status === 503) return "no-window";
    if (!response.ok) return "unavailable";
    return decodeHostAnswer(DesktopContinuationReceipt)(await response.json()).status;
  } catch {
    return "unavailable";
  }
}

export function createDesktopContinuationClient(port: {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}) {
  const fetch = bindFetchPort(port.fetch);
  async function post<T>(
    command: ReturnType<typeof decodeDesktopContinuationCommand>,
    decode: (value: unknown) => T,
  ) {
    try {
      const response = await fetch(new URL(DESKTOP_CONTINUATION_WINDOW_PATH, port.baseUrl), {
        method: "POST",
        headers: {
          "x-octant-window-capability": port.windowCapability,
          "content-type": "application/json",
        },
        body: JSON.stringify(command),
      });
      if (!response.ok || response.status === 204) return undefined;
      return decode(await response.json());
    } catch {
      return undefined;
    }
  }
  return {
    phones: () => post({ kind: "phones" }, decodeHostAnswer(ContinuationPhones)),
    async offer(deviceId: string, target: unknown) {
      try {
        const command = decodeDesktopContinuationCommand({ kind: "offer", deviceId, target });
        return post(command, decodeHostAnswer(DesktopContinuationReceipt));
      } catch {
        return undefined;
      }
    },
    take: () => post({ kind: "take" }, decodeHostAnswer(DesktopContinuationOffer)),
    open: (requestId: string) =>
      post({ kind: "open", requestId }, decodeHostAnswer(DesktopContinuation)),
  };
}

export async function readPhoneContinuation(transport: MobileRemoteTransport) {
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: CONTINUE_ON_PHONE_PATH,
  });
  if (!response.ok || response.status === 204) return undefined;
  return decodeHostAnswer(DesktopContinuationOffer)(await response.json());
}

export async function answerPhoneContinuation(
  transport: MobileRemoteTransport,
  hostId: string,
  kind: "open" | "dismiss",
  requestId: string,
) {
  if (transport.hostId !== hostId) return undefined;
  try {
    const response = await transport.authenticatedFetch({
      method: "POST",
      path: CONTINUE_ON_PHONE_PATH,
      contentType: "application/json",
      body: JSON.stringify({ kind, requestId }),
    });
    if (kind !== "open" || !response.ok) return undefined;
    return decodeHostAnswer(DesktopContinuation)(await response.json());
  } catch {
    return undefined;
  }
}

import {
  type RemoteLiveStatusTokenReceiptV1,
  RemoteLiveStatusTokenReceiptV1 as RemoteLiveStatusTokenReceiptSchema,
  type RemotePushDeliveryItemV1,
  RemotePushDeliveryListV1,
  type RemotePushPlatform,
  type RemotePushPreferencesV1,
  type RemotePushStatusV1,
  type RemotePushViewProfiles,
  type TaskFollowCondition,
  RemotePushStatusV1 as RemotePushStatusSchema,
  RemotePushTestResultV1,
  RemotePushTokenReceiptV1,
  decodeHostAnswer,
} from "@octant/contracts";
import { MobileInboxFailure, type MobileRemoteTransport } from "./mobileInboxClient";

export type MobilePushStatusResult =
  | { readonly status: "ready"; readonly push: RemotePushStatusV1 }
  | { readonly status: "update-host" }
  | { readonly status: "rejected" }
  | { readonly status: "unavailable" };

/**
 * Asks a paired host whether it can send v2 phone notifications directly (or
 * through its hub). A 404 or 405 means an older host that predates direct
 * push and must be updated before this phone can register.
 */
export async function readMobilePushStatus(
  transport: MobileRemoteTransport,
): Promise<MobilePushStatusResult> {
  let response: Response;
  try {
    response = await transport.authenticatedFetch({
      method: "GET",
      path: "/api/remote/auth/push-token",
    });
  } catch {
    return { status: "unavailable" };
  }
  if (response.status === 404 || response.status === 405) {
    return { status: "update-host" };
  }
  if (response.status === 403 || response.status === 401) {
    return { status: "rejected" };
  }
  if (!response.ok) {
    return { status: "unavailable" };
  }
  try {
    return {
      status: "ready",
      push: decodeHostAnswer(RemotePushStatusSchema)(await response.json()),
    };
  } catch {
    return { status: "unavailable" };
  }
}

/** A profile edit never asks for permission, sends a token or enables a kind. */
export async function saveMobilePushViewProfiles(
  transport: MobileRemoteTransport,
  expectedUpdatedAt: string,
  viewProfiles: RemotePushViewProfiles,
): Promise<void> {
  return saveMobilePushChoices(transport, { expectedUpdatedAt, viewProfiles });
}

export function saveMobileTaskFollow(
  transport: MobileRemoteTransport,
  expectedUpdatedAt: string,
  threadId: string,
  condition: TaskFollowCondition | null,
): Promise<void> {
  return saveMobilePushChoices(transport, {
    expectedUpdatedAt,
    taskFollow: { threadId, condition },
  });
}

async function saveMobilePushChoices(
  transport: MobileRemoteTransport,
  change: object,
): Promise<void> {
  const response = await transport.authenticatedFetch({
    method: "PUT",
    path: "/api/remote/auth/push-token",
    body: JSON.stringify(change),
  });
  if (response.status === 409)
    throw new MobileInboxFailure("stale", "Review the latest notification choices.");
  if (!response.ok)
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      "Couldn’t save notification choices.",
    );
  const receipt = decodeHostAnswer(RemotePushTokenReceiptV1)(await response.json());
  if (receipt.result !== "registered" && receipt.result !== "already-registered") {
    throw new MobileInboxFailure(
      "incompatible",
      "This computer did not confirm the notification choices.",
    );
  }
}

export async function registerMobilePushToken(input: {
  readonly transport: MobileRemoteTransport;
  readonly platform: RemotePushPlatform;
  readonly token: string;
  readonly preferences: RemotePushPreferencesV1;
  /**
   * The public key this phone made for the host to seal alert text to. Only for
   * a host whose status said `takesTextKey`: an older one refuses the field.
   */
  readonly textKey?: string | undefined;
}): Promise<RemotePushTokenReceiptV1> {
  const response = await input.transport.authenticatedFetch({
    method: "PUT",
    path: "/api/remote/auth/push-token",
    body: JSON.stringify({
      version: 2,
      platform: input.platform,
      token: input.token,
      preferences: input.preferences,
      ...(input.textKey === undefined ? {} : { textKey: input.textKey }),
    }),
  });
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      "Push token registration failed on the host.",
    );
  }
  try {
    return decodeHostAnswer(RemotePushTokenReceiptV1)(await response.json());
  } catch {
    throw new MobileInboxFailure(
      "unavailable",
      "Push token registration returned an invalid response.",
    );
  }
}

export async function clearMobilePushToken(
  transport: MobileRemoteTransport,
): Promise<RemotePushTokenReceiptV1> {
  const response = await transport.authenticatedFetch({
    method: "DELETE",
    path: "/api/remote/auth/push-token",
    body: "{}",
  });
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      "Push token clear failed on the host.",
    );
  }
  try {
    return decodeHostAnswer(RemotePushTokenReceiptV1)(await response.json());
  } catch {
    throw new MobileInboxFailure("unavailable", "Push token clear returned an invalid response.");
  }
}

export type MobilePushDeliveriesResult =
  | {
      readonly status: "loaded";
      readonly hostId: string;
      readonly deliveries: ReadonlyArray<RemotePushDeliveryItemV1>;
    }
  | { readonly status: "update-host" }
  | { readonly status: "rejected" }
  | { readonly status: "unavailable" };

/**
 * Fetches this device's own recent push delivery receipts (newest first, up to
 * 100 in the last 7 days) from a paired host. The host derives host and device
 * identities strictly from the authenticated session; no query params are sent.
 */
export async function fetchMobilePushDeliveries(
  transport: MobileRemoteTransport,
): Promise<MobilePushDeliveriesResult> {
  let response: Response;
  try {
    response = await transport.authenticatedFetch({
      method: "GET",
      path: "/api/remote/auth/push-deliveries",
    });
  } catch {
    return { status: "unavailable" };
  }
  if (response.status === 404 || response.status === 405) {
    return { status: "update-host" };
  }
  if (response.status === 401 || response.status === 403) {
    return { status: "rejected" };
  }
  if (!response.ok) {
    return { status: "unavailable" };
  }
  try {
    const decoded = decodeHostAnswer(RemotePushDeliveryListV1)(await response.json());
    return {
      status: "loaded",
      hostId: String(decoded.hostId),
      deliveries: decoded.deliveries,
    };
  } catch {
    return { status: "unavailable" };
  }
}

export async function registerMobileLiveStatusToken(input: {
  readonly transport: MobileRemoteTransport;
  readonly platform: RemotePushPlatform;
  readonly activityToken?: string;
  readonly pushToStartToken?: string;
  readonly channelId?: string;
  readonly threadTitles?: boolean;
}): Promise<RemoteLiveStatusTokenReceiptV1> {
  const response = await input.transport.authenticatedFetch({
    method: "PUT",
    path: "/api/remote/auth/live-status-token",
    body: JSON.stringify({
      version: 1,
      platform: input.platform,
      ...(input.activityToken === undefined ? {} : { activityToken: input.activityToken }),
      ...(input.pushToStartToken === undefined ? {} : { pushToStartToken: input.pushToStartToken }),
      ...(input.channelId === undefined ? {} : { channelId: input.channelId }),
      ...(input.threadTitles === undefined ? {} : { threadTitles: input.threadTitles }),
    }),
  });
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      "Live status token registration failed on the host.",
    );
  }
  try {
    return decodeHostAnswer(RemoteLiveStatusTokenReceiptSchema)(await response.json());
  } catch {
    throw new MobileInboxFailure(
      "unavailable",
      "Live status token registration returned an invalid response.",
    );
  }
}

export async function clearMobileLiveStatusToken(
  transport: MobileRemoteTransport,
): Promise<RemoteLiveStatusTokenReceiptV1> {
  const response = await transport.authenticatedFetch({
    method: "DELETE",
    path: "/api/remote/auth/live-status-token",
    body: "{}",
  });
  if (!response.ok) {
    throw new MobileInboxFailure(
      // An older computer has no live registration endpoint. Retry only
      // transient failures on this connection.
      [403, 404, 405].includes(response.status) ? "rejected" : "unavailable",
      "Live status token clear failed on the host.",
    );
  }
  try {
    return decodeHostAnswer(RemoteLiveStatusTokenReceiptSchema)(await response.json());
  } catch {
    throw new MobileInboxFailure(
      "unavailable",
      "Live status token clear returned an invalid response.",
    );
  }
}

export type MobilePushTestResult =
  | { readonly status: "sent"; readonly result: RemotePushTestResultV1 }
  | { readonly status: "update-host" }
  | { readonly status: "rejected" }
  | { readonly status: "unavailable" };

/**
 * Asks the host to send this phone a test notification. The host takes the
 * device from the authenticated session, so a phone can test only its own
 * registration; the body names nothing.
 */
export async function sendMobilePushTest(
  transport: MobileRemoteTransport,
): Promise<MobilePushTestResult> {
  let response: Response;
  try {
    response = await transport.authenticatedFetch({
      method: "POST",
      path: "/api/remote/auth/push-token/test",
      body: "{}",
    });
  } catch {
    return { status: "unavailable" };
  }
  if (response.status === 404 || response.status === 405) return { status: "update-host" };
  if (response.status === 401 || response.status === 403) return { status: "rejected" };
  if (!response.ok) return { status: "unavailable" };
  try {
    return {
      status: "sent",
      result: decodeHostAnswer(RemotePushTestResultV1)(await response.json()),
    };
  } catch {
    return { status: "unavailable" };
  }
}
